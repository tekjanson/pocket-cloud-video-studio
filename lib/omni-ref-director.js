"use strict";

/**
 * Omni Reference Director (apps/video-studio/lib/omni-ref-director.js).
 *
 * Uses a single optional 5s Gemini Omni 1.2 Flash clip (~$0.26, strictly gated by
 * .veo-usage.json budget cap) — OR any free real-world reference clip — as an
 * automated camera & inter-sprite choreography director for HD 512px Cel-2D Shorts.
 *
 * Outputs:
 *   - director-profile.json: deterministic `cameraProfile` (parallaxKeyframes, shotCuts),
 *     `interactionProfile` (approachEndProg, contactAtSec, clashWindow, recoilAtSec),
 *     and `motionProfile` priors
 *   - omni-ref-poses.png: 3x2 (6-frame) pose & camera reference sheet for Nano Banana
 *     conditioning of paired `clash-4` and `stalk-6` sheets
 *   - Graceful fallback `{ ok: false, fallbackReason }` when API key missing / over cap
 */

const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { calibrateCelSheetFromReference } = require("./cel-motion-trainer");

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function percentile(arr, p) {
  const s = arr.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!s.length) return 0;
  const idx = clamp(p, 0, 1) * (s.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(s.length - 1, lo + 1);
  return s[lo] * (1 - (idx - lo)) + s[hi] * (idx - lo);
}

function extractCameraAndInteractionTrack(curves, meta = {}) {
  const ch = (curves && curves.channels) || {};
  const sum = (curves && curves.summary) || {};
  const dur = Math.max(1.5, Number((curves && curves.durationSec) || meta.durationSec || 5.0));
  const fps = Math.max(5, Number((curves && curves.sampleFps) || 15));
  const cx = Array.isArray(ch.cxNorm) ? ch.cxNorm : [];
  const vx = Array.isArray(ch.vxNorm) ? ch.vxNorm : [];
  const energy = Array.isArray(ch.motionEnergy)
    ? ch.motionEnergy
    : vx.map((v) => Math.abs(Number(v) || 0));

  // Locate peak interaction / contact frame from motion energy
  let peakIdx = Math.floor(energy.length * 0.48);
  let peakVal = -1;
  for (let i = Math.floor(energy.length * 0.15); i < Math.floor(energy.length * 0.85); i++) {
    const val = Math.abs(Number(energy[i]) || 0);
    if (val > peakVal) {
      peakVal = val;
      peakIdx = i;
    }
  }
  const contactAtSec = Number(clamp(energy.length ? peakIdx / fps : dur * 0.45, dur * 0.2, dur * 0.72).toFixed(2));
  const contactProg = clamp(contactAtSec / dur, 0.22, 0.70);
  const approachEndProg = Number(clamp(contactProg - 0.12, 0.16, 0.56).toFixed(3));
  const clashStart = Number(clamp(contactProg - 0.10, 0.20, 0.60).toFixed(3));
  const clashEnd = Number(clamp(clashStart + 0.36, clashStart + 0.20, 0.90).toFixed(3));
  const recoilAtSec = Number(clamp(contactAtSec + 0.55, contactAtSec + 0.25, dur * 0.92).toFixed(2));

  // Estimate horizontal camera drift for parallax keyframes (clamped to smooth 2D range)
  const panSpan = cx.length >= 4 ? clamp((percentile(cx, 0.9) - percentile(cx, 0.1)) * 120, 12, 34) : 22;
  const parallaxKeyframes = [
    { atSec: 0, x: -Math.round(panSpan * 0.45), y: 0 },
    { atSec: Number((dur * 0.5).toFixed(2)), x: Math.round(panSpan * 0.35), y: -4 },
    { atSec: Number(dur.toFixed(2)), x: Math.round(panSpan * 0.55), y: 0 },
  ];

  // Camera shot cuts aligned to establish -> push -> reaction close-up
  const pushScale = clamp(1.09 + (Number(sum.pitchAmpDeg) || 0) * 0.002, 1.09, 1.14);
  const shotCuts = [
    { id: "wide-establish", atSec: 0, scale: 1.0, x: 0, y: 0, originX: 50, originY: 56 },
    { id: "action-push", atSec: Number(clamp(contactAtSec - 0.4, 0.8, dur * 0.55).toFixed(2)), scale: Number(pushScale.toFixed(2)), x: 0, y: -8, originX: 50, originY: 56 },
    { id: "reaction-cut", atSec: Number(clamp(recoilAtSec, dur * 0.55, dur * 0.78).toFixed(2)), scale: 1.12, x: 0, y: -10, originX: 50, originY: 54 },
  ];

  return {
    sourceDurationSec: Number(dur.toFixed(2)),
    cameraProfile: {
      parallaxKeyframes,
      shotCuts,
      panSpanPx: Math.round(panSpan),
    },
    interactionProfile: {
      approachEndProg,
      contactAtSec,
      clashWindow: [clashStart, clashEnd],
      recoilAtSec,
      separationNorm: Number(clamp(0.28 + (Number(sum.meanSpeedNorm) || 0.25) * 0.15, 0.26, 0.42).toFixed(3)),
      burstPeaksSec: Array.isArray(sum.burstPeaksSec) ? sum.burstPeaksSec.slice(0, 4) : [],
    },
  };
}

function extractPoseStripFromClip(clipPath, outPngPath, opts = {}) {
  if (!clipPath || !fs.existsSync(clipPath)) {
    throw new Error(`Reference clip not found: ${clipPath}`);
  }
  const cols = Number(opts.cols) || 3;
  const rows = Number(opts.rows) || 2;
  const count = cols * rows;
  const tileW = Number(opts.tileW) || 320;
  const tileH = Number(opts.tileH) || 320;
  const durRaw = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", clipPath],
    { encoding: "utf8", timeout: 10000 }
  ).trim();
  const dur = Math.max(0.5, Number(durRaw) || 4.0);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omni-dir-poses-"));
  try {
    for (let i = 0; i < count; i++) {
      const ts = Math.min(dur - 0.08, ((i + 0.5) / count) * dur);
      execFileSync("ffmpeg", [
        "-y", "-v", "error",
        "-ss", ts.toFixed(3),
        "-i", clipPath,
        "-frames:v", "1",
        "-vf", `scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2:color=#0f172a`,
        path.join(tmp, `p_${i}.png`),
      ]);
    }
    const py = `
import json, sys
from PIL import Image, ImageDraw
cfg = json.loads(sys.stdin.read())
cols, rows, tw, th = cfg["cols"], cfg["rows"], cfg["tw"], cfg["th"]
canvas = Image.new("RGB", (cols * tw, rows * th + 40), (15, 23, 42))
d = ImageDraw.Draw(canvas)
d.text((12, 11), cfg["title"][:92], fill=(250, 230, 140))
for i in range(cols * rows):
    im = Image.open(f"{cfg['tmp']}/p_{i}.png").convert("RGB")
    ox = (i % cols) * tw
    oy = 40 + (i // cols) * th
    canvas.paste(im, (ox, oy))
    d.rectangle([ox + 4, oy + 4, ox + 100, oy + 24], fill=(10, 12, 18))
    d.text((ox + 10, oy + 7), f"F{i} {cfg['times'][i]}s", fill=(140, 255, 190))
canvas.save(cfg["outPng"], optimize=True)
`;
    fs.mkdirSync(path.dirname(outPngPath), { recursive: true });
    const times = Array.from({ length: count }, (_, i) => Math.min(dur - 0.08, ((i + 0.5) / count) * dur).toFixed(2));
    execFileSync("python3", ["-c", py], {
      input: JSON.stringify({
        cols, rows, tw: tileW, th: tileH, tmp, outPng: outPngPath, times,
        title: String(opts.title || "Omni Reference Director — 6-Frame Camera & Pose Sheet"),
      }),
      stdio: ["pipe", "inherit", "inherit"],
    });
    return outPngPath;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function generateOmniDirectorReference({
  prompt = "",
  creatureA = "",
  creatureB = "",
  action = "clash",
  durationSeconds = 5,
  aspectRatio = "9:16",
  resolution = "720p",
  celAId = "",
  celBId = "",
  speciesA = "quadruped",
  speciesB = "arachnid",
  celRoot = path.join(os.homedir(), ".cluster", "data", "cel-sheets"),
  outDir = "",
  veoClient = null,
  motionRefLib = null,
} = {}) {
  const cleanPrompt = String(prompt || "").trim();
  if (!cleanPrompt) {
    return { ok: false, fallbackReason: "missing_prompt" };
  }
  if (!veoClient || typeof veoClient.generateClip !== "function") {
    return { ok: false, fallbackReason: "omni_client_unavailable" };
  }
  const dur = Math.round(clamp(Number(durationSeconds) || 5, 4, 6));
  const workDir = outDir ? path.resolve(outDir) : fs.mkdtempSync(path.join(os.tmpdir(), "omni-dir-"));
  fs.mkdirSync(workDir, { recursive: true });
  const rawMp4 = path.join(workDir, "omni-director-ref.mp4");

  let genRes;
  try {
    genRes = await veoClient.generateClip({
      prompt: cleanPrompt,
      outputPath: rawMp4,
      model: "gemini-omni-1.2-flash",
      aspectRatio,
      resolution,
      durationSeconds: dur,
      allowModelFallback: true,
    });
  } catch (err) {
    const code = err && (err.code || err.statusCode);
    const msg = String((err && err.message) || err);
    return {
      ok: false,
      fallbackReason: code === "BUDGET_EXCEEDED" || code === 402 ? "budget_exceeded" : `omni_error:${msg.slice(0, 120)}`,
    };
  }

  const clipPath = (genRes && genRes.outputPath) || rawMp4;
  if (!fs.existsSync(clipPath)) {
    return { ok: false, fallbackReason: "omni_no_output_file" };
  }

  let refMeta = { id: `omni-dir-${Date.now()}`, durationSec: dur, sourceUrl: "gemini-omni-1.2-flash" };
  let refCurves = null;
  let refDir = "";
  if (motionRefLib && typeof motionRefLib.importMotionReference === "function") {
    const imported = await motionRefLib.importMotionReference({
      sourceType: "local-project",
      localPath: clipPath,
      label: `Omni Director — ${creatureA || "Hero"} vs ${creatureB || "Foe"} (${action})`.slice(0, 110),
      creature: creatureA || "hero",
      action,
      family: speciesA,
      license: "Internal choreography study (Gemini Omni 1.2 Flash)",
      trimStartSec: 0,
      trimEndSec: dur,
      tags: ["omni-ref-director", "choreography", "cel-2d"],
      sampleFps: 15,
    });
    refMeta = imported.meta;
    refCurves = imported.curves;
    refDir = path.join(path.dirname(path.dirname(motionRefLib.getClipPath(refMeta.id))), refMeta.id);
  }

  const track = extractCameraAndInteractionTrack(refCurves, refMeta);
  const posesPng = extractPoseStripFromClip(clipPath, path.join(workDir, "omni-ref-poses.png"), {
    title: `Omni Director Poses — ${creatureA || "A"} vs ${creatureB || "B"} (${dur}s)`,
  });

  const calibrated = [];
  if (refDir && celAId) {
    const dA = path.join(celRoot, celAId);
    if (fs.existsSync(dA)) calibrated.push(calibrateCelSheetFromReference({ celDir: dA, refDir, species: speciesA }));
  }
  if (refDir && celBId) {
    const dB = path.join(celRoot, celBId);
    if (fs.existsSync(dB)) calibrated.push(calibrateCelSheetFromReference({ celDir: dB, refDir, species: speciesB }));
  }

  const profile = {
    version: 1,
    source: "gemini-omni-1.2-flash",
    refId: refMeta.id,
    clipPath,
    posesPng,
    prompt: cleanPrompt,
    costUsd: (genRes && genRes.costUsd) || null,
    ...track,
    calibratedSheets: calibrated.map((c) => c.id),
    createdAt: new Date().toISOString(),
  };
  const profilePath = path.join(workDir, "director-profile.json");
  fs.writeFileSync(profilePath, JSON.stringify(profile, null, 2) + "\n", "utf8");
  return { ok: true, profilePath, posesPng, clipPath, profile };
}

module.exports = {
  extractCameraAndInteractionTrack,
  extractPoseStripFromClip,
  generateOmniDirectorReference,
};
