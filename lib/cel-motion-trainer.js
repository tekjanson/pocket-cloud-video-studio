"use strict";

/**
 * Cel Sheet Real-Video Motion Trainer & Silhouette Landmark Extractor.
 *
 * Calibrates compiled schemaVersion 2 cel sheets against real-world reference
 * videos ingested by motion-reference-library.js (zero npm dependencies; uses
 * pure Node + Python3 Pillow).
 *
 * Outputs:
 *   - Per-frame anatomical contact landmarks (normalized [u, v], facing +X right)
 *     plus species semantic aliases (nose/mouth/headTop or stingerTip/pincerTip/tailGrab)
 *   - Calibrated `motionProfile` (strideBodyLengths, moveBurstDuty, burstHz,
 *     cycleHz, bobBodyHeights, strikeDurSec, recoilDurSec)
 *   - Labeled `<id>-cel12-landmarks-qa.png` contact-point verification sheet
 *   - Quantitative cel-vs-reference scoring (`scoreCelMotionAgainstRef`)
 */

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { pearson, dtwSimilarity } = require("./motion-fit-scorer");

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function median(arr) {
  const s = arr.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) * 0.5;
}

function percentile(arr, p) {
  const s = arr.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!s.length) return 0;
  const idx = clamp(p, 0, 1) * (s.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(s.length - 1, lo + 1);
  const f = idx - lo;
  return s[lo] * (1 - f) + s[hi] * f;
}

const SPECIES_PRIORS = Object.freeze({
  mouse: {
    gaitType: "quadruped-bound",
    cycleHz: [2.0, 4.6, 3.1],
    strideBodyLengths: [0.72, 1.25, 0.92],
    moveBurstDuty: [0.35, 0.85, 0.56],
    burstHz: [0.45, 1.5, 0.85],
    bobBodyHeights: [0.02, 0.14, 0.065],
    strikeDurSec: [0.22, 0.48, 0.33],
    recoilDurSec: [0.25, 0.55, 0.42],
  },
  quadruped: {
    gaitType: "quadruped-walk",
    cycleHz: [1.6, 4.2, 2.6],
    strideBodyLengths: [0.65, 1.2, 0.88],
    moveBurstDuty: [0.4, 0.9, 0.65],
    burstHz: [0.4, 1.3, 0.75],
    bobBodyHeights: [0.015, 0.1, 0.045],
    strikeDurSec: [0.24, 0.5, 0.35],
    recoilDurSec: [0.26, 0.55, 0.4],
  },
  scorpion: {
    gaitType: "arachnid-scurry",
    cycleHz: [2.4, 5.5, 3.8],
    strideBodyLengths: [0.36, 0.65, 0.48],
    moveBurstDuty: [0.42, 0.9, 0.76],
    burstHz: [0.35, 1.4, 0.72],
    bobBodyHeights: [0.005, 0.032, 0.014],
    strikeDurSec: [0.22, 0.45, 0.31],
    recoilDurSec: [0.24, 0.52, 0.36],
  },
  arachnid: {
    gaitType: "arachnid-scurry",
    cycleHz: [2.2, 5.5, 3.6],
    strideBodyLengths: [0.35, 0.65, 0.46],
    moveBurstDuty: [0.4, 0.9, 0.74],
    burstHz: [0.35, 1.4, 0.7],
    bobBodyHeights: [0.005, 0.03, 0.014],
    strikeDurSec: [0.22, 0.45, 0.32],
    recoilDurSec: [0.24, 0.52, 0.36],
  },
});

const PY_LANDMARK_SCRIPT = String.raw`
import json, math, sys
from PIL import Image, ImageDraw

cfg = json.loads(sys.stdin.read())
png_path = cfg["pngPath"]
manifest = cfg["manifest"]
species = (cfg.get("species") or "generic").lower()
overrides = cfg.get("overrides") or {}
qa_out = cfg.get("qaOut") or ""

im = Image.open(png_path).convert("RGBA")
fw = int(manifest.get("frameW") or 256)
fh = int(manifest.get("frameH") or 256)
count = int(manifest.get("frameCount") or 12)
cols = int(manifest.get("cols") or count)

def extract_one(cell, idx):
    pix = cell.load()
    pts = []
    min_x, min_y = fw, fh
    max_x, max_y = -1, -1
    for y in range(fh):
        for x in range(fw):
            if pix[x, y][3] >= 24:
                pts.append((x, y))
                if x < min_x: min_x = x
                if x > max_x: max_x = x
                if y < min_y: min_y = y
                if y > max_y: max_y = y
    if not pts:
        return None
    bw = max(1, max_x - min_x + 1)
    bh = max(1, max_y - min_y + 1)

    def avg(sel, fx, fy):
        if not sel:
            return [round(fx / fw, 4), round(fy / fh, 4)]
        return [
            round(sum(p[0] for p in sel) / len(sel) / fw, 4),
            round(sum(p[1] for p in sel) / len(sel) / fh, 4),
        ]

    # Front tip: rightmost opaque cluster in upper-middle 72%
    front_band = [p for p in pts if p[1] <= min_y + bh * 0.72]
    fmx = max((p[0] for p in front_band), default=max_x)
    front_edge = [p for p in front_band if p[0] >= fmx - max(3, bw * 0.04)]
    front_tip = avg(front_edge, fmx, min_y + bh * 0.40)

    # Rear tip: leftmost opaque cluster in upper-middle 78%
    rear_band = [p for p in pts if p[1] <= min_y + bh * 0.78]
    rmx = min((p[0] for p in rear_band), default=min_x)
    rear_edge = [p for p in rear_band if p[0] <= rmx + max(3, bw * 0.04)]
    rear_tip = avg(rear_edge, rmx, min_y + bh * 0.45)

    # Top tip: highest opaque pixel cluster
    top_edge = [p for p in pts if p[1] <= min_y + max(3, bh * 0.06)]
    top_tip = avg(top_edge, (min_x + max_x) * 0.5, min_y)

    # Head center: front-most 30% opaque pixels in upper 68%
    head_pts = [p for p in pts if p[0] >= min_x + bw * 0.70 and p[1] <= min_y + bh * 0.68]
    head_center = avg(head_pts, min_x + bw * 0.80, min_y + bh * 0.36)

    # Feet: bottom 12%
    foot_pts = [p for p in pts if p[1] >= max_y - max(3, bh * 0.12)]
    if foot_pts:
        fl_x = min(p[0] for p in foot_pts)
        fr_x = max(p[0] for p in foot_pts)
        fl_s = [p for p in foot_pts if p[0] <= fl_x + 6]
        fr_s = [p for p in foot_pts if p[0] >= fr_x - 6]
        foot_left = avg(fl_s, fl_x, max_y)
        foot_right = avg(fr_s, fr_x, max_y)
    else:
        foot_left = [round((min_x + bw * 0.25) / fw, 4), round(max_y / fh, 4)]
        foot_right = [round((min_x + bw * 0.75) / fw, 4), round(max_y / fh, 4)]

    lm = {
        "bodyLengthNorm": round(bw / fw, 4),
        "bodyHeightNorm": round(bh / fh, 4),
        "frontTip": front_tip,
        "rearTip": rear_tip,
        "topTip": top_tip,
        "headCenter": head_center,
        "footLeft": foot_left,
        "footRight": foot_right,
        "footSpanNorm": round(max(0.05, foot_right[0] - foot_left[0]), 4),
    }

    if species in ("mouse", "rodent", "quadruped"):
        # Mouse snout tip is usually front-most point; mouth slightly below & behind snout
        nose_band = [p for p in pts if p[1] <= min_y + bh * 0.68]
        nmx = max((p[0] for p in nose_band), default=max_x)
        nose_edge = [p for p in nose_band if p[0] >= nmx - max(3, bw * 0.03)]
        nose = avg(nose_edge, nmx, min_y + bh * 0.35)
        mouth = [round(max(0.0, nose[0] - 0.04), 4), round(min(1.0, nose[1] + 0.055), 4)]
        # Head top: highest opaque pixel in front 48% of body (avoids high rear tail)
        front_top_pts = [p for p in pts if p[0] >= min_x + bw * 0.52]
        if front_top_pts:
            ft_min_y = min(p[1] for p in front_top_pts)
            ft_edge = [p for p in front_top_pts if p[1] <= ft_min_y + max(3, bh * 0.06)]
            head_top = avg(ft_edge, min_x + bw * 0.75, ft_min_y)
        else:
            head_top = top_tip
        lm["nose"] = nose
        lm["mouth"] = mouth
        lm["headTop"] = head_top
    elif species in ("scorpion", "arachnid"):
        # Scorpion faces +X right in sheet:
        # pincerTip = front-most point in lower-middle 45%..90% (below raised stinger!)
        pincer_band = [p for p in pts if p[1] >= min_y + bh * 0.38 and p[1] <= min_y + bh * 0.88]
        if pincer_band:
            pmx = max(p[0] for p in pincer_band)
            p_edge = [p for p in pincer_band if p[0] >= pmx - max(3, bw * 0.04)]
            pincer_tip = avg(p_edge, pmx, min_y + bh * 0.62)
        else:
            pincer_tip = front_tip
        # stingerTip = highest arched tail point in upper 48% of bbox, biased to rear/mid-arch (x <= 72% width)
        # so raised front pincers (e.g. attack_windup / recoil) are not mistaken for the stinger
        upper_pts = [p for p in pts if p[1] <= min_y + bh * 0.45 and p[0] <= min_x + bw * 0.74]
        if not upper_pts:
            upper_pts = [p for p in pts if p[1] <= min_y + bh * 0.45]
        if upper_pts:
            u_min_y = min(p[1] for p in upper_pts)
            top_cluster = [p for p in upper_pts if p[1] <= u_min_y + max(5, bh * 0.10)]
            # Pick the forward-most edge of the arched tail crest (scorpion telson curves forward)
            t_max_x = max(p[0] for p in top_cluster)
            t_tip_pts = [p for p in top_cluster if p[0] >= t_max_x - max(4, bw * 0.06)]
            stinger_tip = avg(t_tip_pts, t_max_x, u_min_y)
        else:
            stinger_tip = top_tip
        # tailGrab = upper-mid tail arch (rear/middle dorsal curve)
        arch_pts = [p for p in pts if p[1] <= min_y + bh * 0.42 and p[0] <= min_x + bw * 0.68]
        tail_grab = avg(arch_pts, min_x + bw * 0.40, min_y + bh * 0.25)
        # headTop = front cephalothorax top (front 35% of body, mid height)
        ceph_pts = [p for p in pts if p[0] >= min_x + bw * 0.58 and p[1] >= min_y + bh * 0.35 and p[1] <= min_y + bh * 0.72]
        if ceph_pts:
            c_min_y = min(p[1] for p in ceph_pts)
            c_edge = [p for p in ceph_pts if p[1] <= c_min_y + max(4, bh * 0.08)]
            head_top = avg(c_edge, min_x + bw * 0.72, c_min_y)
        else:
            head_top = head_center
        lm["stingerTip"] = stinger_tip
        lm["pincerTip"] = pincer_tip
        lm["tailGrab"] = tail_grab
        lm["headTop"] = head_top

    # Apply explicit per-frame or global overrides
    for k, v in (overrides.get("*") or {}).items():
        lm[k] = v
    for k, v in (overrides.get(str(idx)) or {}).items():
        lm[k] = v
    return lm

results = []
cells = []
for i in range(count):
    cx = (i % cols) * fw
    cy = (i // cols) * fh
    cell = im.crop((cx, cy, cx + fw, cy + fh))
    cells.append(cell)
    results.append(extract_one(cell, i))

if qa_out:
    qcols = 6 if count > 16 else 4
    qrows = max(1, math.ceil(count / qcols))
    tw = 256 if fw > 256 else fw
    th = 256 if fh > 256 else fh
    qa = Image.new("RGBA", (qcols * tw, qrows * th), (22, 26, 36, 255))
    d = ImageDraw.Draw(qa)
    colors = {
        "nose": (255, 100, 100, 255),
        "mouth": (255, 180, 60, 255),
        "stingerTip": (255, 70, 70, 255),
        "pincerTip": (255, 210, 60, 255),
        "tailGrab": (80, 255, 140, 255),
        "headTop": (120, 200, 255, 255),
        "footLeft": (180, 130, 255, 255),
        "footRight": (180, 130, 255, 255),
        "frontTip": (255, 120, 120, 255),
        "topTip": (120, 220, 255, 255),
    }
    show_keys = ["nose", "mouth", "headTop", "footLeft", "footRight"] if species in ("mouse", "rodent", "quadruped") else (
        ["stingerTip", "pincerTip", "tailGrab", "headTop", "footLeft", "footRight"] if species in ("scorpion", "arachnid") else ["frontTip", "topTip", "footLeft", "footRight"]
    )
    for i, cell in enumerate(cells):
        ox = (i % qcols) * tw
        oy = (i // qcols) * th
        for ty in range(0, th, 16):
            for tx in range(0, tw, 16):
                c = (40, 45, 56, 255) if ((tx // 16 + ty // 16) % 2 == 0) else (56, 62, 74, 255)
                d.rectangle([ox + tx, oy + ty, ox + tx + 15, oy + ty + 15], fill=c)
        disp = cell.resize((tw, th), Image.Resampling.LANCZOS) if (tw != fw or th != fh) else cell
        qa.alpha_composite(disp, (ox, oy))
        d.rectangle([ox, oy, ox + tw - 1, oy + th - 1], outline=(100, 112, 135, 180), width=1)
        slot = ""
        if isinstance(manifest.get("frames"), list) and i < len(manifest["frames"]):
            slot = manifest["frames"][i].get("slot") or ""
        d.rectangle([ox + 3, oy + 3, ox + min(tw - 6, 170), oy + 20], fill=(10, 12, 18, 210))
        d.text((ox + 7, oy + 5), f"F{i}: {slot[:18]}", fill=(255, 235, 140, 255))
        lm = results[i] or {}
        for k in show_keys:
            pt = lm.get(k)
            if not isinstance(pt, list) or len(pt) != 2:
                continue
            px = ox + int(round(pt[0] * tw))
            py = oy + int(round(pt[1] * th))
            col = colors.get(k, (255, 255, 255, 255))
            d.line([(px - 7, py), (px + 7, py)], fill=col, width=2)
            d.line([(px, py - 7), (px, py + 7)], fill=col, width=2)
            d.ellipse([px - 3, py - 3, px + 3, py + 3], fill=col)
            lx = min(ox + tw - 56, max(ox + 4, px + 6))
            ly = min(oy + th - 14, max(oy + 22, py - 12))
            d.text((lx, ly), k[:5], fill=col)
    # Legend bar
    qa.convert("RGB").save(qa_out, optimize=True)

print(json.dumps({"ok": True, "count": len(results), "landmarks": results}))
`;

function extractSheetLandmarksFromPng(pngPath, manifest, opts = {}) {
  const species = String(opts.species || "generic").toLowerCase();
  const overrides = opts.landmarkOverrides || {};
  const qaOut = opts.qaOut || "";
  const payload = JSON.stringify({ pngPath, manifest, species, overrides, qaOut });
  const raw = execFileSync("python3", ["-c", PY_LANDMARK_SCRIPT], {
    input: payload,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 45000,
  });
  const parsed = JSON.parse(raw);
  if (!parsed || !parsed.ok || !Array.isArray(parsed.landmarks)) {
    throw new Error("Failed extracting cel sheet landmarks");
  }
  return parsed.landmarks;
}

function deriveMotionProfileFromRef(refCurves, refMeta, celManifest, opts = {}) {
  const spKey = String(opts.species || (refMeta && refMeta.family) || "quadruped").toLowerCase();
  const prior = SPECIES_PRIORS[spKey] || SPECIES_PRIORS.quadruped;
  const ch = (refCurves && refCurves.channels) || {};
  const sum = (refCurves && refCurves.summary) || {};
  const fps = Math.max(5, Number((refCurves && refCurves.sampleFps) || 15));
  const vx = Array.isArray(ch.vxNorm) ? ch.vxNorm : [];
  const cx = Array.isArray(ch.cxNorm) ? ch.cxNorm : [];
  const speed = vx.map((v) => Math.abs(Number(v) || 0));

  // Cycle frequency: trust dominantHz only if cleanly in periodic range, otherwise blend toward species prior
  const rawHz = Number(sum.dominantHz) || 0;
  const cycleHz = rawHz >= 0.9
    ? clamp(rawHz, prior.cycleHz[0], prior.cycleHz[1])
    : prior.cycleHz[2];

  // Move burst duty: fraction of frames where |vx| > 25% of p90 speed
  let moveBurstDuty = Number(sum.dutyRatio);
  if (speed.length >= 6) {
    const p90 = Math.max(0.01, percentile(speed, 0.9));
    const thr = p90 * 0.25;
    const active = speed.filter((s) => s >= thr).length;
    const measuredDuty = active / speed.length;
    moveBurstDuty = Number.isFinite(moveBurstDuty) && moveBurstDuty > 0
      ? measuredDuty * 0.65 + moveBurstDuty * 0.35
      : measuredDuty;
  }
  moveBurstDuty = clamp(Number.isFinite(moveBurstDuty) ? moveBurstDuty : prior.moveBurstDuty[2], prior.moveBurstDuty[0], prior.moveBurstDuty[1]);

  // Burst Hz: count transitions across 30% speed threshold
  let burstHz = prior.burstHz[2];
  if (speed.length >= 8) {
    const p90 = Math.max(0.01, percentile(speed, 0.9));
    const thr = p90 * 0.30;
    let transitions = 0;
    let prev = speed[0] >= thr;
    for (let i = 1; i < speed.length; i++) {
      const cur = speed[i] >= thr;
      if (cur && !prev) transitions++;
      prev = cur;
    }
    const durSec = Math.max(0.5, speed.length / fps);
    if (transitions > 0) {
      burstHz = clamp(transitions / durSec, prior.burstHz[0], prior.burstHz[1]);
    }
  }

  // Stride distance in body lengths per cycle
  let strideBodyLengths = prior.strideBodyLengths[2];
  if (cx.length >= 8) {
    const span = percentile(cx, 0.95) - percentile(cx, 0.05);
    if (span > 0.05) {
      const durSec = Math.max(0.5, cx.length / fps);
      const speedBodyPerSec = (span * 3.0) / durSec;
      const rawStride = speedBodyPerSec / Math.max(1.2, cycleHz);
      strideBodyLengths = clamp(rawStride * 0.55 + prior.strideBodyLengths[2] * 0.45, prior.strideBodyLengths[0], prior.strideBodyLengths[1]);
    }
  }

  // Bob amplitude normalized to body height
  const rawBob = Number(sum.bobAmpNorm);
  const bobBodyHeights = Number.isFinite(rawBob) && rawBob > 0
    ? clamp(rawBob * 0.65, prior.bobBodyHeights[0], prior.bobBodyHeights[1])
    : prior.bobBodyHeights[2];

  // Action burst durations from peak energy spacing
  const peaks = Array.isArray(sum.burstPeaksSec) ? sum.burstPeaksSec : [];
  let strikeDurSec = prior.strikeDurSec[2];
  if (peaks.length >= 2) {
    const gap = Math.abs(Number(peaks[1]) - Number(peaks[0]));
    if (gap > 0.15 && gap < 1.2) {
      strikeDurSec = clamp(gap * 0.72, prior.strikeDurSec[0], prior.strikeDurSec[1]);
    }
  }
  const recoilDurSec = clamp(prior.recoilDurSec[2] * (moveBurstDuty < 0.55 ? 1.05 : 0.95), prior.recoilDurSec[0], prior.recoilDurSec[1]);

  // Also compute median body height across frames for pose-scale normalization
  const frames = (celManifest && Array.isArray(celManifest.frames)) ? celManifest.frames : [];
  const locoClip = celManifest && celManifest.clips && (celManifest.clips.walk || celManifest.clips.run);
  const locoHeights = (locoClip && Array.isArray(locoClip.frames) ? locoClip.frames : [])
    .map((idx) => frames[idx] && frames[idx].h)
    .filter((h) => Number.isFinite(h) && h > 10);
  const refBodyHeightPx = locoHeights.length ? Math.round(median(locoHeights)) : Math.round(median(frames.map((f) => f && f.h).filter(Boolean)) || 160);

  return {
    version: 1,
    refId: String((refMeta && refMeta.id) || opts.refId || ""),
    refLabel: String((refMeta && refMeta.label) || ""),
    refUrl: String((refMeta && refMeta.sourceUrl) || ""),
    species: spKey,
    gaitType: prior.gaitType,
    cycleHz: Number(cycleHz.toFixed(3)),
    strideBodyLengths: Number(strideBodyLengths.toFixed(3)),
    moveBurstDuty: Number(moveBurstDuty.toFixed(3)),
    burstHz: Number(burstHz.toFixed(3)),
    bobBodyHeights: Number(bobBodyHeights.toFixed(4)),
    strikeDurSec: Number(strikeDurSec.toFixed(3)),
    recoilDurSec: Number(recoilDurSec.toFixed(3)),
    refBodyHeightPx,
    calibratedFromSummary: {
      dutyRatio: sum.dutyRatio ?? null,
      bobAmpNorm: sum.bobAmpNorm ?? null,
      footLiftAmpNorm: sum.footLiftAmpNorm ?? null,
      pitchAmpDeg: sum.pitchAmpDeg ?? null,
      meanSpeedNorm: sum.meanSpeedNorm ?? null,
    },
    calibratedAt: new Date().toISOString(),
  };
}

function scoreCelMotionAgainstRef(refCurves, celSamples, opts = {}) {
  const samples = Array.isArray(celSamples) ? celSamples : [];
  if (!samples.length) {
    return { overallScore: 0, footSlideScore: 0, rhythmMatchScore: 0, bobMatchScore: 0, contactScore: 0, footSlideRatio: 1, contactErrorPx: null };
  }

  // 1) Foot-slide score: compare implied stride distance vs actual ground distance traveled
  let footSlideRatio = Number(opts.footSlideRatio);
  if (!Number.isFinite(footSlideRatio)) {
    const implied = samples.reduce((s, x) => s + (Number(x.impliedDistPx) || 0), 0);
    const actual = samples.reduce((s, x) => s + (Number(x.actualDistPx) || 0), 0);
    if (actual >= 1) {
      footSlideRatio = Math.abs(implied - actual) / actual;
    } else {
      footSlideRatio = implied > 10 ? 1 : 0;
    }
  }
  const footSlideScore = Math.round(clamp(100 - footSlideRatio * 140, 0, 100));

  // 2) Rhythm match score vs reference |vxNorm|
  let rhythmMatchScore = 72;
  const refVx = (refCurves && refCurves.channels && Array.isArray(refCurves.channels.vxNorm)) ? refCurves.channels.vxNorm.map((v) => Math.abs(Number(v) || 0)) : [];
  const celVx = samples.map((s) => Math.abs(Number(s.vxPxPerSec) || 0));
  if (refVx.length >= 6 && celVx.length >= 6) {
    const n = Math.min(refVx.length, celVx.length);
    const rRes = [];
    const cRes = [];
    for (let i = 0; i < n; i++) {
      rRes.push(refVx[Math.floor((i / n) * refVx.length)]);
      cRes.push(celVx[Math.floor((i / n) * celVx.length)]);
    }
    const corr = Math.max(0, pearson(rRes, cRes));
    const dtw = dtwSimilarity(rRes, cRes);
    const refP90 = Math.max(0.01, percentile(refVx, 0.9));
    const celP90 = Math.max(1, percentile(celVx, 0.9));
    const refDuty = refVx.filter((v) => v >= refP90 * 0.25).length / refVx.length;
    const celDuty = celVx.filter((v) => v >= celP90 * 0.25).length / celVx.length;
    const dutyMatch = clamp(1 - Math.abs(refDuty - celDuty) * 1.4, 0, 1);
    rhythmMatchScore = Math.round(clamp((dutyMatch * 0.5 + dtw * 0.35 + corr * 0.15) * 100, 0, 100));
  }

  // 3) Bob match score
  let bobMatchScore = 80;
  const refBob = Number((refCurves && refCurves.summary && refCurves.summary.bobAmpNorm) || 0);
  const celBobs = samples.map((s) => Math.abs(Number(s.bobNorm) || 0));
  if (refBob > 0 && celBobs.length) {
    const celBobAmp = percentile(celBobs, 0.95);
    const targetBob = Math.min(0.14, refBob * 0.65);
    const relErr = Math.abs(celBobAmp - targetBob) / Math.max(0.015, targetBob);
    bobMatchScore = Math.round(clamp(100 - relErr * 65, 0, 100));
  }

  // 4) Contact alignment score
  const errVals = samples.map((s) => s.contactErrorPx).filter((e) => Number.isFinite(e));
  const avgErr = errVals.length ? errVals.reduce((a, b) => a + b, 0) / errVals.length : (Number.isFinite(opts.contactErrorPx) ? Number(opts.contactErrorPx) : 0);
  const contactScore = Math.round(clamp(100 - Math.max(0, avgErr - 4) * 2.5, 0, 100));

  const overallScore = Math.round(footSlideScore * 0.38 + contactScore * 0.32 + rhythmMatchScore * 0.18 + bobMatchScore * 0.12);
  return {
    overallScore,
    footSlideScore,
    rhythmMatchScore,
    bobMatchScore,
    contactScore,
    footSlideRatio: Number(footSlideRatio.toFixed(3)),
    contactErrorPx: Number(avgErr.toFixed(1)),
  };
}

function calibrateCelSheetFromReference({
  celDir,
  refDir,
  species = "quadruped",
  landmarkOverrides = {},
  writeManifest = true,
  renderQaPng = true,
} = {}) {
  if (!celDir || !fs.existsSync(celDir)) throw new Error(`celDir not found: ${celDir}`);
  const id = path.basename(celDir);
  const manifestPath = path.join(celDir, `${id}-cel12.json`);
  const pngPath = path.join(celDir, `${id}-cel12.png`);
  if (!fs.existsSync(manifestPath) || !fs.existsSync(pngPath)) {
    throw new Error(`Missing ${id}-cel12.{json,png} in ${celDir}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const qaOut = renderQaPng ? path.join(celDir, `${id}-cel12-landmarks-qa.png`) : "";
  const landmarks = extractSheetLandmarksFromPng(pngPath, manifest, {
    species,
    landmarkOverrides,
    qaOut,
  });

  if (Array.isArray(manifest.frames)) {
    for (let i = 0; i < manifest.frames.length && i < landmarks.length; i++) {
      if (landmarks[i]) manifest.frames[i].landmarks = landmarks[i];
    }
  }

  let refCurves = null;
  let refMeta = null;
  if (refDir && fs.existsSync(refDir)) {
    const mp = path.join(refDir, "meta.json");
    const cp = path.join(refDir, "curves.json");
    if (fs.existsSync(mp)) refMeta = JSON.parse(fs.readFileSync(mp, "utf8"));
    if (fs.existsSync(cp)) refCurves = JSON.parse(fs.readFileSync(cp, "utf8"));
  }

  const motionProfile = deriveMotionProfileFromRef(refCurves, refMeta, manifest, { species });
  manifest.motionProfile = motionProfile;

  // Store canonical default landmarks (from frame 0) for fast fallback lookup
  if (landmarks[0]) {
    manifest.landmarks = { ...landmarks[0] };
  }

  if (writeManifest) {
    const tmp = `${manifestPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, manifestPath);
  }

  return {
    ok: true,
    id,
    manifestPath,
    landmarksQaPath: qaOut || null,
    motionProfile,
    frameLandmarkCount: landmarks.filter(Boolean).length,
    sampleFrame0Landmarks: landmarks[0] || null,
  };
}

module.exports = {
  SPECIES_PRIORS,
  extractSheetLandmarksFromPng,
  deriveMotionProfileFromRef,
  scoreCelMotionAgainstRef,
  calibrateCelSheetFromReference,
};
