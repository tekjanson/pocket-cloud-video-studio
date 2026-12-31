"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { findBin } = require("./voice-client");

const MOTION_CURVE_VERSION = 1;
const GPU_EXTRACT_SCRIPT = path.resolve(__dirname, "..", "scripts", "gpu-motion-extract.py");

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function median(arr) {
  if (!arr || !arr.length) return 0;
  const sorted = arr.slice().filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

function percentile(arr, p) {
  if (!arr || !arr.length) return 0;
  const sorted = arr.slice().filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const idx = clamp(p, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(sorted.length - 1, lo + 1);
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function medianFilter3(arr) {
  const n = arr.length;
  if (n < 3) return arr.slice();
  const out = new Array(n);
  out[0] = arr[0];
  out[n - 1] = arr[n - 1];
  for (let i = 1; i < n - 1; i++) {
    const a = arr[i - 1];
    const b = arr[i];
    const c = arr[i + 1];
    out[i] = a > b ? (b > c ? b : a > c ? c : a) : (a > c ? a : b > c ? c : b);
  }
  return out;
}

function smooth3(arr) {
  const n = arr.length;
  if (n < 3) return arr.slice();
  const out = new Array(n);
  out[0] = arr[0] * 0.75 + arr[1] * 0.25;
  out[n - 1] = arr[n - 1] * 0.75 + arr[n - 2] * 0.25;
  for (let i = 1; i < n - 1; i++) {
    out[i] = arr[i - 1] * 0.25 + arr[i] * 0.5 + arr[i + 1] * 0.25;
  }
  return out;
}

function smoothSeries(arr) {
  return smooth3(medianFilter3(arr));
}

function detrendLinear(arr) {
  const n = arr.length;
  if (n < 2) return arr.map(() => 0);
  const mx = (n - 1) * 0.5;
  let my = 0;
  for (let i = 0; i < n; i++) my += arr[i];
  my /= n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - mx;
    num += dx * (arr[i] - my);
    den += dx * dx;
  }
  const slope = den > 1e-9 ? num / den : 0;
  const intercept = my - slope * mx;
  return arr.map((v, i) => v - (intercept + slope * i));
}

function unwrapAnglesDeg(arr) {
  if (!arr.length) return [];
  const out = [arr[0]];
  for (let i = 1; i < arr.length; i++) {
    let d = arr[i] - arr[i - 1];
    while (d > 90) d -= 180;
    while (d < -90) d += 180;
    out.push(out[i - 1] + d);
  }
  return out;
}

function zScore(arr) {
  const n = arr.length;
  if (!n) return [];
  let sum = 0;
  for (let i = 0; i < n; i++) sum += arr[i];
  const mean = sum / n;
  let v = 0;
  for (let i = 0; i < n; i++) v += (arr[i] - mean) * (arr[i] - mean);
  const std = Math.sqrt(v / n);
  if (std < 1e-6) return arr.map(() => 0);
  return arr.map((x) => (x - mean) / std);
}

function roundArr(arr, digits = 4) {
  const f = Math.pow(10, digits);
  return arr.map((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n * f) / f : 0;
  });
}

function amplitudeOf(arr) {
  if (!arr || arr.length < 2) return 0;
  return Math.max(0, (percentile(arr, 0.95) - percentile(arr, 0.05)) * 0.5);
}

function computeSpectralFeatures(series, sampleFps = 15) {
  const n = Array.isArray(series) ? series.length : 0;
  const fps = Math.max(2, Number(sampleFps) || 15);
  const maxHz = Math.min(6.5, fps / 2.2);
  const minHz = 0.35;
  const bins = 24;
  const freqs = [];
  const magnitudes = [];
  if (n < 6) {
    return {
      dominantHz: 0,
      cyclePeriodSec: 0,
      phaseRad: 0,
      freqsHz: [],
      magnitudes: [],
    };
  }
  const x = zScore(series);
  let bestMag = -1;
  let bestHz = 0;
  let bestPhase = 0;
  for (let b = 0; b < bins; b++) {
    const f = minHz + (b / Math.max(1, bins - 1)) * (maxHz - minHz);
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      // Hann window suppresses spectral leakage on short clips
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / Math.max(1, n - 1)));
      const ang = (2 * Math.PI * f * i) / fps;
      re += x[i] * w * Math.cos(ang);
      im -= x[i] * w * Math.sin(ang);
    }
    const mag = Math.hypot(re, im) / n;
    freqs.push(Number(f.toFixed(3)));
    magnitudes.push(Number(mag.toFixed(5)));
    if (mag > bestMag) {
      bestMag = mag;
      bestHz = f;
      bestPhase = Math.atan2(im, re);
    }
  }
  return {
    dominantHz: Number(bestHz.toFixed(3)),
    cyclePeriodSec: bestHz > 0.05 ? Number((1 / bestHz).toFixed(3)) : 0,
    phaseRad: Number(bestPhase.toFixed(4)),
    freqsHz: freqs,
    magnitudes,
  };
}

function detectBurstPeaksSec(series, tArr) {
  const n = Math.min(series.length, tArr.length);
  if (n < 5) return [];
  let sum = 0;
  for (let i = 0; i < n; i++) sum += series[i];
  const mean = sum / n;
  let v = 0;
  for (let i = 0; i < n; i++) v += (series[i] - mean) * (series[i] - mean);
  const std = Math.sqrt(v / n);
  const thresh = mean + Math.max(1e-4, std * 1.15);
  const peaks = [];
  for (let i = 1; i < n - 1; i++) {
    if (series[i] > thresh && series[i] >= series[i - 1] && series[i] >= series[i + 1]) {
      const ts = Number(tArr[i]);
      if (!peaks.length || ts - peaks[peaks.length - 1] >= 0.16) {
        peaks.push(Number(ts.toFixed(3)));
      }
    }
  }
  return peaks;
}

function resampleArray(arr, targetN) {
  const src = Array.isArray(arr) ? arr : [];
  if (!src.length || targetN <= 0) return new Array(Math.max(0, targetN)).fill(0);
  if (src.length === 1) return new Array(targetN).fill(Number(src[0]) || 0);
  const out = new Array(targetN);
  for (let i = 0; i < targetN; i++) {
    const pos = (i / Math.max(1, targetN - 1)) * (src.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(src.length - 1, lo + 1);
    const f = pos - lo;
    out[i] = (Number(src[lo]) || 0) * (1 - f) + (Number(src[hi]) || 0) * f;
  }
  return out;
}

function resampleCurves(bundle, targetN = 48) {
  if (!bundle || !bundle.channels) return null;
  const ch = bundle.channels;
  const n = Math.max(8, Math.min(256, Math.round(Number(targetN) || 48)));
  const outCh = {};
  for (const key of [
    "cxNorm",
    "cyNorm",
    "vxNorm",
    "vyNorm",
    "speedNorm",
    "bobNorm",
    "footLiftNorm",
    "squashIndex",
    "pitchDeg",
    "upperSwing",
    "lowerSwing",
    "motionEnergy",
  ]) {
    outCh[key] = resampleArray(ch[key] || [], n);
  }
  const dur = Math.max(0.2, Number(bundle.durationSec) || 1);
  const t = new Array(n);
  for (let i = 0; i < n; i++) t[i] = (i / Math.max(1, n - 1)) * dur;
  return {
    ...bundle,
    sampleCount: n,
    t,
    channels: outCh,
  };
}

function finalizeBundle({
  t,
  cxNorm,
  cyNorm,
  bobNorm,
  footLiftNorm,
  squashIndex,
  pitchDeg,
  upperSwing,
  lowerSwing,
  motionEnergy,
  bboxTrack = [],
  sampleFps = 15,
  durationSec = 1,
  extractorTier = "local-tier1",
  flipRefX = false,
  roi = null,
  fallbackReason = "",
  sourceMeta = {},
}) {
  const n = t.length;
  const vxNorm = new Array(n).fill(0);
  const vyNorm = new Array(n).fill(0);
  const speedNorm = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(n - 1, i + 1);
    const dt = Math.max(1e-4, t[i1] - t[i0]);
    vxNorm[i] = (cxNorm[i1] - cxNorm[i0]) / dt;
    vyNorm[i] = (cyNorm[i1] - cyNorm[i0]) / dt;
    speedNorm[i] = Math.hypot(vxNorm[i], vyNorm[i]);
  }

  // Combine key periodic channels for robust dominant frequency estimation
  const zb = zScore(bobNorm);
  const zs = zScore(lowerSwing);
  const zq = zScore(squashIndex);
  const combined = new Array(n);
  for (let i = 0; i < n; i++) {
    combined[i] = zb[i] * 0.45 + zs[i] * 0.3 + zq[i] * 0.25;
  }
  const specBob = computeSpectralFeatures(bobNorm, sampleFps);
  const specCombined = computeSpectralFeatures(combined, sampleFps);
  const bobAmp = amplitudeOf(bobNorm);
  const lowerAmp = amplitudeOf(lowerSwing);
  const spectral = bobAmp >= 0.025 && specBob.dominantHz >= 0.35 ? specBob : specCombined;

  // Compute duty ratio (fraction of frames with foot near baseline)
  let plantedCount = 0;
  for (let i = 0; i < n; i++) {
    if (footLiftNorm[i] < 0.08) plantedCount++;
  }
  const dutyRatio = Number(clamp(n > 0 ? plantedCount / n : 0.56, 0.35, 0.82).toFixed(3));
  const meanSpeedNorm = n > 0 ? speedNorm.reduce((a, b) => a + b, 0) / n : 0;

  return {
    version: MOTION_CURVE_VERSION,
    extractorTier,
    fallbackReason: fallbackReason || undefined,
    sampleFps: Number(sampleFps.toFixed(2)),
    durationSec: Number(durationSec.toFixed(3)),
    sampleCount: n,
    flipRefX: Boolean(flipRefX),
    roi: roi || [0, 0, 1, 1],
    t: roundArr(t, 3),
    channels: {
      cxNorm: roundArr(cxNorm, 4),
      cyNorm: roundArr(cyNorm, 4),
      vxNorm: roundArr(vxNorm, 4),
      vyNorm: roundArr(vyNorm, 4),
      speedNorm: roundArr(speedNorm, 4),
      bobNorm: roundArr(bobNorm, 4),
      footLiftNorm: roundArr(footLiftNorm, 4),
      squashIndex: roundArr(squashIndex, 4),
      pitchDeg: roundArr(pitchDeg, 2),
      upperSwing: roundArr(upperSwing, 4),
      lowerSwing: roundArr(lowerSwing, 4),
      motionEnergy: roundArr(motionEnergy, 4),
    },
    spectral,
    summary: {
      dominantHz: spectral.dominantHz,
      cyclePeriodSec: spectral.cyclePeriodSec,
      phaseRad: spectral.phaseRad,
      dutyRatio,
      bobAmpNorm: Number(bobAmp.toFixed(4)),
      footLiftAmpNorm: Number(amplitudeOf(footLiftNorm).toFixed(4)),
      squashAmp: Number(amplitudeOf(squashIndex).toFixed(4)),
      pitchAmpDeg: Number(amplitudeOf(pitchDeg).toFixed(2)),
      upperSwingAmp: Number(amplitudeOf(upperSwing).toFixed(4)),
      lowerSwingAmp: Number(lowerAmp.toFixed(4)),
      meanSpeedNorm: Number(meanSpeedNorm.toFixed(4)),
      burstPeaksSec: detectBurstPeaksSec(motionEnergy, t),
    },
    bboxTrack,
    sourceMeta,
  };
}

/**
 * Convert per-frame StageKit motion samples (from StageKit.getActorMotionSample)
 * into the canonical MotionCurveBundle v1 schema for 1-to-1 comparison.
 */
function buildCurvesFromSamples(rawSamples, meta = {}) {
  const samples = Array.isArray(rawSamples) ? rawSamples.filter((s) => s && typeof s === "object") : [];
  if (!samples.length) {
    return finalizeBundle({
      t: [0],
      cxNorm: [0],
      cyNorm: [0],
      bobNorm: [0],
      footLiftNorm: [0],
      squashIndex: [0],
      pitchDeg: [0],
      upperSwing: [0],
      lowerSwing: [0],
      motionEnergy: [0],
      sampleFps: Number(meta.sampleFps) || 15,
      durationSec: Number(meta.durationSec) || 1,
      extractorTier: "stagekit-rig",
      sourceMeta: meta,
    });
  }
  const n = samples.length;
  const t = samples.map((s, i) => (Number.isFinite(Number(s.t)) ? Number(s.t) : i / Math.max(1, Number(meta.sampleFps) || 15)));
  const dur = Math.max(0.2, Number(meta.durationSec) || (t[n - 1] - t[0]) || 1);
  const sampleFps = n > 1 ? Math.max(2, (n - 1) / Math.max(0.1, t[n - 1] - t[0])) : Number(meta.sampleFps) || 15;

  const heights = samples.map((s) => Math.max(24, Number(s.bbox && s.bbox.h) || 180));
  const hMed = Math.max(24, median(heights));

  const wx = samples.map((s) => Number(s.worldX) || (s.bbox ? s.bbox.x + s.bbox.w * 0.5 : 0));
  const wyRaw = samples.map((s) => {
    const footY = Number(s.worldY) || (s.bbox ? s.bbox.y + s.bbox.h : 0);
    const bob = Number(s.torsoBobPx) || 0;
    return footY + bob;
  });
  const cxNorm = smoothSeries(wx.map((x) => (x - wx[0]) / hMed));
  const cyNorm = smoothSeries(wyRaw.map((y) => (y - wyRaw[0]) / hMed));

  // Sign convention: positive bobNorm = UPWARD bounce
  const bobRaw = samples.map((s) => {
    const tb = Number(s.torsoBobPx) || 0;
    const hop = Number(s.footLiftPx) || 0;
    return (-tb + hop * 0.35) / hMed;
  });
  const bobNorm = smoothSeries(detrendLinear(bobRaw));

  const footLiftNorm = smoothSeries(samples.map((s) => Math.max(0, Number(s.footLiftPx) || 0) / hMed));

  const aspects = samples.map((s) => {
    const ar = Number(s.aspectRatio);
    if (Number.isFinite(ar) && ar > 0.05) return ar;
    const bx = Number(s.bodyScaleX) || 1;
    const by = Math.max(0.1, Number(s.bodyScaleY) || 1);
    return bx / by;
  });
  const arMed = Math.max(0.1, median(aspects));
  const squashIndex = smoothSeries(aspects.map((a) => clamp(a / arMed - 1, -0.6, 0.6)));

  const pitchUnwrapped = unwrapAnglesDeg(samples.map((s) => Number(s.torsoPitchDeg) || 0));
  const pitchMed = median(pitchUnwrapped);
  const pitchDeg = smoothSeries(pitchUnwrapped.map((p) => clamp(p - pitchMed, -65, 65)));

  const upperSwing = smoothSeries(samples.map((s) => (Number(s.upperSwingPx) || 0) / hMed));
  const lowerSwing = smoothSeries(samples.map((s) => (Number(s.lowerSwingPx) || 0) / hMed));

  const motionEnergy = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const db = Math.abs(bobNorm[i] - bobNorm[i - 1]);
    const dp = Math.abs(pitchDeg[i] - pitchDeg[i - 1]) / 30;
    const dl = Math.abs(lowerSwing[i] - lowerSwing[i - 1]);
    const ds = Math.abs(squashIndex[i] - squashIndex[i - 1]);
    motionEnergy[i] = clamp(db * 2.5 + dp + dl * 2.0 + ds * 2.0, 0, 2.0);
  }

  return finalizeBundle({
    t,
    cxNorm,
    cyNorm,
    bobNorm,
    footLiftNorm,
    squashIndex,
    pitchDeg,
    upperSwing,
    lowerSwing,
    motionEnergy,
    sampleFps,
    durationSec: dur,
    extractorTier: "stagekit-rig",
    sourceMeta: meta,
  });
}

function probeVideo(clipPath, ffprobeBin) {
  const proc = spawnSync(
    ffprobeBin,
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height,r_frame_rate:format=duration",
      "-of",
      "json",
      clipPath,
    ],
    { encoding: "utf8", timeout: 10000 }
  );
  if (proc.status !== 0) {
    throw new Error(`ffprobe failed on ${clipPath}: ${String(proc.stderr || "").slice(-240)}`);
  }
  const info = JSON.parse(proc.stdout || "{}");
  const st = (info.streams && info.streams[0]) || {};
  const fmt = info.format || {};
  let fps = 30;
  if (st.r_frame_rate && String(st.r_frame_rate).includes("/")) {
    const [a, b] = String(st.r_frame_rate).split("/").map(Number);
    if (a > 0 && b > 0) fps = a / b;
  }
  return {
    width: Math.max(1, Number(st.width) || 320),
    height: Math.max(1, Number(st.height) || 240),
    durationSec: Math.max(0.2, Number(fmt.duration) || 1),
    fps,
  };
}

function toLuma(rgb, w, h) {
  const luma = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 3) {
    luma[i] = Math.round(0.299 * rgb[p] + 0.587 * rgb[p + 1] + 0.114 * rgb[p + 2]);
  }
  return luma;
}

function estimateBorderShift(prevLuma, currLuma, w, h, maxShift = 5) {
  const step = 3;
  const bandX = Math.max(4, Math.floor(w * 0.12));
  const bandY = Math.max(4, Math.floor(h * 0.12));
  let bestDx = 0;
  let bestDy = 0;
  let bestSad = Infinity;
  for (let dy = -maxShift; dy <= maxShift; dy++) {
    for (let dx = -maxShift; dx <= maxShift; dx++) {
      let sad = 0;
      let cnt = 0;
      for (let y = Math.max(0, -dy); y < Math.min(h, h - dy); y += step) {
        const isBorderY = y < bandY || y >= h - bandY;
        for (let x = Math.max(0, -dx); x < Math.min(w, w - dx); x += step) {
          if (!isBorderY && x >= bandX && x < w - bandX) continue;
          const idx1 = y * w + x;
          const idx2 = (y + dy) * w + (x + dx);
          sad += Math.abs(currLuma[idx1] - prevLuma[idx2]);
          cnt++;
        }
      }
      const score = cnt > 0 ? sad / cnt : Infinity;
      if (score < bestSad) {
        bestSad = score;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }
  return { dx: bestDx, dy: bestDy, sad: bestSad };
}

function computeBorderBgRgb(framesRgb, w, h) {
  const rs = [];
  const gs = [];
  const bs = [];
  const sampleFrames = Math.min(framesRgb.length, 7);
  const fStep = Math.max(1, Math.floor(framesRgb.length / sampleFrames));
  for (let fi = 0; fi < framesRgb.length; fi += fStep) {
    const rgb = framesRgb[fi];
    for (let x = 0; x < w; x += 4) {
      const top = x * 3;
      const bot = ((h - 1) * w + x) * 3;
      rs.push(rgb[top], rgb[bot]);
      gs.push(rgb[top + 1], rgb[bot + 1]);
      bs.push(rgb[top + 2], rgb[bot + 2]);
    }
    for (let y = 0; y < h; y += 4) {
      const l = (y * w) * 3;
      const r = (y * w + (w - 1)) * 3;
      rs.push(rgb[l], rgb[r]);
      gs.push(rgb[l + 1], rgb[r + 1]);
      bs.push(rgb[l + 2], rgb[r + 2]);
    }
  }
  return [median(rs), median(gs), median(bs)];
}

function computeMedianBgLuma(lumas, w, h) {
  const total = w * h;
  const n = lumas.length;
  const bg = new Uint8Array(total);
  const sampleIdx = [];
  const stride = Math.max(1, Math.floor(n / 9));
  for (let i = 0; i < n; i += stride) sampleIdx.push(i);
  const m = sampleIdx.length;
  const tmp = new Uint8Array(m);
  for (let px = 0; px < total; px++) {
    for (let k = 0; k < m; k++) tmp[k] = lumas[sampleIdx[k]][px];
    tmp.sort();
    bg[px] = tmp[m >> 1];
  }
  return bg;
}

function morphClose3x3(mask, w, h) {
  const dil = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let on = 0;
      for (let dy = -1; dy <= 1 && !on; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          if (mask[ny * w + nx]) {
            on = 1;
            break;
          }
        }
      }
      dil[y * w + x] = on;
    }
  }
  const ero = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let ok = 1;
      for (let dy = -1; dy <= 1 && ok; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) { ok = 0; break; }
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w || !dil[ny * w + nx]) {
            ok = 0;
            break;
          }
        }
      }
      ero[y * w + x] = ok;
    }
  }
  return ero;
}

function extractLargestComponentStats(mask, w, h, prevCenter) {
  const total = w * h;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let bestScore = -1;
  let bestPixels = null;

  for (let i = 0; i < total; i++) {
    if (!mask[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    let sumX = 0;
    let sumY = 0;
    while (head < tail) {
      const idx = queue[head++];
      const y = (idx / w) | 0;
      const x = idx - y * w;
      sumX += x;
      sumY += y;
      if (x > 0 && mask[idx - 1] && !visited[idx - 1]) { visited[idx - 1] = 1; queue[tail++] = idx - 1; }
      if (x + 1 < w && mask[idx + 1] && !visited[idx + 1]) { visited[idx + 1] = 1; queue[tail++] = idx + 1; }
      if (y > 0 && mask[idx - w] && !visited[idx - w]) { visited[idx - w] = 1; queue[tail++] = idx - w; }
      if (y + 1 < h && mask[idx + w] && !visited[idx + w]) { visited[idx + w] = 1; queue[tail++] = idx + w; }
    }
    if (tail < 8) continue;
    const cx = sumX / tail;
    const cy = sumY / tail;
    let score = tail;
    if (prevCenter) {
      const dist = Math.hypot(cx - prevCenter.x, cy - prevCenter.y);
      const normDist = dist / Math.hypot(w, h);
      score = tail * Math.exp(-normDist * 2.2);
    }
    if (score > bestScore) {
      bestScore = score;
      bestPixels = queue.slice(0, tail);
    }
  }

  if (!bestPixels || bestPixels.length < 8) {
    // Fallback to all foreground pixels
    const all = [];
    for (let i = 0; i < total; i++) if (mask[i]) all.push(i);
    if (all.length < 4) return null;
    bestPixels = all;
  }

  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;
  let sx = 0;
  let sy = 0;
  const count = bestPixels.length;
  for (let k = 0; k < count; k++) {
    const idx = bestPixels[k];
    const y = (idx / w) | 0;
    const x = idx - y * w;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    sx += x;
    sy += y;
  }
  const cx = sx / count;
  const cy = sy / count;

  let mu20 = 0;
  let mu02 = 0;
  let mu11 = 0;
  let upperSx = 0;
  let upperCnt = 0;
  let lowerSx = 0;
  let lowerCnt = 0;
  for (let k = 0; k < count; k++) {
    const idx = bestPixels[k];
    const y = (idx / w) | 0;
    const x = idx - y * w;
    const dx = x - cx;
    const dy = y - cy;
    mu20 += dx * dx;
    mu02 += dy * dy;
    mu11 += dx * dy;
    if (y < cy) { upperSx += dx; upperCnt++; }
    else { lowerSx += dx; lowerCnt++; }
  }
  // Principal axis angle relative to vertical/horizontal orientation
  const rawAngleDeg = (0.5 * Math.atan2(2 * mu11, mu20 - mu02) * 180) / Math.PI;
  return {
    area: count,
    x0: minX,
    y0: minY,
    x1: maxX,
    y1: maxY,
    w: Math.max(1, maxX - minX + 1),
    h: Math.max(1, maxY - minY + 1),
    cx,
    cy,
    pitchDeg: rawAngleDeg,
    upperDx: upperCnt > 0 ? upperSx / upperCnt : 0,
    lowerDx: lowerCnt > 0 ? lowerSx / lowerCnt : 0,
  };
}

function tryTier2GpuExtract(clipPath, { roi = null, sampleFps = 15, flipRefX = false, pythonBin = findBin("python3", "PYTHON_BIN") || "python3", gpuHost = "" } = {}) {
  if (!fs.existsSync(GPU_EXTRACT_SCRIPT)) {
    return { ok: false, reason: "gpu_script_missing" };
  }
  const tmpOut = `${clipPath}.gpu-curves-${process.pid}-${Date.now()}.json`;
  const args = [GPU_EXTRACT_SCRIPT, "--clip", clipPath, "--out", tmpOut, "--fps", String(sampleFps)];
  if (Array.isArray(roi) && roi.length === 4) {
    args.push("--roi", roi.map((n) => Number(n).toFixed(4)).join(","));
  }
  if (flipRefX) args.push("--flip-x");
  if (gpuHost) args.push("--gpu-host", gpuHost);
  try {
    const proc = spawnSync(pythonBin, args, { encoding: "utf8", timeout: 90000 });
    if (proc.status !== 0) {
      return { ok: false, reason: String(proc.stderr || proc.stdout || `exit ${proc.status}`).trim().slice(0, 240) };
    }
    if (!fs.existsSync(tmpOut)) return { ok: false, reason: "gpu_output_missing" };
    const data = JSON.parse(fs.readFileSync(tmpOut, "utf8"));
    return { ok: true, bundle: data };
  } catch (err) {
    return { ok: false, reason: err.message };
  } finally {
    try { fs.rmSync(tmpOut, { force: true }); } catch {}
  }
}

/**
 * Extract scale-invariant motion, timing, bounce, squash/stretch, pitch, and limb-swing curves
 * from a short reference video clip.
 * Tier-1 uses pure Node.js + ffmpeg rawvideo (zero Python ML deps).
 * Optional Tier-2 (`tier: "gpu"` or `"auto"` when gpuAuto=true) delegates to gpu-motion-extract.py
 * and degrades cleanly back to Tier-1 if unreachable.
 */
function extractMotionCurvesFromVideo(clipPath, opts = {}) {
  const {
    roi = null,
    sampleFps = 15,
    workWidth = 160,
    maxFrames = 150,
    flipRefX = false,
    tier = "local",
    gpuAuto = false,
    gpuHost = "",
    ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN") || "ffmpeg",
    ffprobeBin = findBin("ffprobe", "FFPROBE_BIN") || "ffprobe",
    pythonBin = findBin("python3", "PYTHON_BIN") || "python3",
  } = opts;

  if (!clipPath || !fs.existsSync(clipPath)) {
    throw Object.assign(new Error("Reference clip file not found"), { statusCode: 404 });
  }

  let fallbackReason = "";
  if (tier === "gpu" || (tier === "auto" && gpuAuto)) {
    const gpuRes = tryTier2GpuExtract(clipPath, { roi, sampleFps, flipRefX, pythonBin, gpuHost });
    if (gpuRes.ok && gpuRes.bundle && gpuRes.bundle.channels) {
      return gpuRes.bundle;
    }
    fallbackReason = gpuRes.reason || "gpu_unavailable";
  }

  const probe = probeVideo(clipPath, ffprobeBin);
  const fps = clamp(Number(sampleFps) || 15, 6, 30);
  const cleanRoi =
    Array.isArray(roi) && roi.length === 4
      ? [
          clamp(Number(roi[0]) || 0, 0, 0.9),
          clamp(Number(roi[1]) || 0, 0, 0.9),
          clamp(Number(roi[2]) || 1, 0.1, 1),
          clamp(Number(roi[3]) || 1, 0.1, 1),
        ]
      : [0, 0, 1, 1];
  const rx0 = Math.min(cleanRoi[0], cleanRoi[2] - 0.08);
  const ry0 = Math.min(cleanRoi[1], cleanRoi[3] - 0.08);
  const rx1 = Math.max(cleanRoi[2], rx0 + 0.08);
  const ry1 = Math.max(cleanRoi[3], ry0 + 0.08);

  const cropW = Math.max(16, Math.round((rx1 - rx0) * probe.width));
  const cropH = Math.max(16, Math.round((ry1 - ry0) * probe.height));
  const cropX = Math.max(0, Math.min(probe.width - cropW, Math.round(rx0 * probe.width)));
  const cropY = Math.max(0, Math.min(probe.height - cropH, Math.round(ry0 * probe.height)));

  const targetW = Math.max(64, Math.min(240, Math.round((Number(workWidth) || 160) / 2) * 2));
  const targetH = Math.max(48, Math.round(((cropH / Math.max(1, cropW)) * targetW) / 2) * 2);

  const vfParts = [];
  if (rx0 > 0.005 || ry0 > 0.005 || rx1 < 0.995 || ry1 < 0.995) {
    vfParts.push(`crop=${cropW}:${cropH}:${cropX}:${cropY}`);
  }
  vfParts.push(`fps=${fps}`);
  vfParts.push(`scale=${targetW}:${targetH}:flags=area`);

  const proc = spawnSync(
    ffmpegBin,
    [
      "-v",
      "error",
      "-i",
      clipPath,
      "-frames:v",
      String(Math.max(6, Math.min(240, Math.round(maxFrames)))),
      "-vf",
      vfParts.join(","),
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ],
    { maxBuffer: 64 * 1024 * 1024, timeout: 30000 }
  );
  if (proc.status !== 0 || !proc.stdout || proc.stdout.length === 0) {
    throw new Error(`ffmpeg rawvideo decode failed: ${String(proc.stderr || "").slice(-240)}`);
  }

  const frameSize = targetW * targetH * 3;
  const frameCount = Math.floor(proc.stdout.length / frameSize);
  if (frameCount < 2) {
    throw new Error("Reference clip produced fewer than 2 decodable frames");
  }

  const framesRgb = new Array(frameCount);
  const lumas = new Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    const slice = proc.stdout.subarray(i * frameSize, (i + 1) * frameSize);
    framesRgb[i] = slice;
    lumas[i] = toLuma(slice, targetW, targetH);
  }

  // Camera pan compensation via border-strip SAD block matching
  const camX = new Array(frameCount).fill(0);
  const camY = new Array(frameCount).fill(0);
  let totalCamDrift = 0;
  for (let i = 1; i < frameCount; i++) {
    const sh = estimateBorderShift(lumas[i - 1], lumas[i], targetW, targetH, 5);
    camX[i] = camX[i - 1] - sh.dx;
    camY[i] = camY[i - 1] - sh.dy;
    totalCamDrift += Math.hypot(sh.dx, sh.dy);
  }
  const cameraStatic = totalCamDrift / Math.max(1, frameCount - 1) < 1.3;
  const bgLuma = cameraStatic ? computeMedianBgLuma(lumas, targetW, targetH) : null;
  const bgRgb = computeBorderBgRgb(framesRgb, targetW, targetH);

  // Foreground mask extraction + connected component tracking
  const stats = new Array(frameCount);
  const motionEnergy = new Array(frameCount).fill(0);
  let prevCenter = { x: targetW * 0.5, y: targetH * 0.5 };
  let prevMask = null;
  const totalPx = targetW * targetH;

  for (let i = 0; i < frameCount; i++) {
    const rgb = framesRgb[i];
    const lum = lumas[i];
    const prevLum = i > 0 ? lumas[i - 1] : lum;
    const rawMask = new Uint8Array(totalPx);
    let fgCount = 0;
    let diffCount = 0;

    for (let p = 0; p < totalPx; p++) {
      const rp = p * 3;
      const colorDist = Math.abs(rgb[rp] - bgRgb[0]) + Math.abs(rgb[rp + 1] - bgRgb[1]) + Math.abs(rgb[rp + 2] - bgRgb[2]);
      const frameDiff = Math.abs(lum[p] - prevLum[p]);
      const bgDiff = bgLuma ? Math.abs(lum[p] - bgLuma[p]) : 0;
      const isFg =
        (bgLuma && bgDiff > 22) ||
        colorDist > 72 ||
        frameDiff > 24;
      if (isFg) {
        rawMask[p] = 1;
        fgCount++;
      }
      if (frameDiff > 18) diffCount++;
    }

    // If mask is nearly empty or full frame, adaptively relax/tighten via border color distance
    if (fgCount < totalPx * 0.004 || fgCount > totalPx * 0.85) {
      const dists = new Float32Array(totalPx);
      for (let p = 0; p < totalPx; p++) {
        const rp = p * 3;
        dists[p] = Math.abs(rgb[rp] - bgRgb[0]) + Math.abs(rgb[rp + 1] - bgRgb[1]) + Math.abs(rgb[rp + 2] - bgRgb[2]);
      }
      const sample = [];
      for (let p = 0; p < totalPx; p += 8) sample.push(dists[p]);
      const hi = percentile(sample, 0.82);
      const thr = Math.max(20, hi);
      fgCount = 0;
      for (let p = 0; p < totalPx; p++) {
        const on = dists[p] >= thr ? 1 : 0;
        rawMask[p] = on;
        fgCount += on;
      }
    }

    const mask = morphClose3x3(rawMask, targetW, targetH);
    const st = extractLargestComponentStats(mask, targetW, targetH, i > 0 ? prevCenter : null);
    if (st) {
      prevCenter = { x: prevCenter.x * 0.35 + st.cx * 0.65, y: prevCenter.y * 0.35 + st.cy * 0.65 };
      stats[i] = st;
    } else {
      stats[i] = {
        area: 0,
        x0: Math.round(prevCenter.x - 10),
        y0: Math.round(prevCenter.y - 10),
        x1: Math.round(prevCenter.x + 10),
        y1: Math.round(prevCenter.y + 10),
        w: 20,
        h: 20,
        cx: prevCenter.x,
        cy: prevCenter.y,
        pitchDeg: 0,
        upperDx: 0,
        lowerDx: 0,
      };
    }

    if (prevMask) {
      let xorCnt = 0;
      let unionCnt = 0;
      for (let p = 0; p < totalPx; p++) {
        if (mask[p] || prevMask[p]) unionCnt++;
        if (mask[p] !== prevMask[p]) xorCnt++;
      }
      motionEnergy[i] = unionCnt > 0 ? clamp(xorCnt / unionCnt, 0, 1.5) : clamp(diffCount / totalPx, 0, 1.5);
    } else {
      motionEnergy[i] = clamp(diffCount / totalPx, 0, 1.5);
    }
    prevMask = mask;
  }

  const hMed = Math.max(8, median(stats.map((s) => s.h)));
  const arMed = Math.max(0.1, median(stats.map((s) => s.w / Math.max(1, s.h))));
  const footYArr = stats.map((s) => s.y1);
  const groundBaselineY = percentile(footYArr, 0.85);
  const facingSign = flipRefX ? -1 : 1;

  const t = new Array(frameCount);
  const cxRaw = new Array(frameCount);
  const cyRaw = new Array(frameCount);
  const bobRaw = new Array(frameCount);
  const footLiftRaw = new Array(frameCount);
  const squashRaw = new Array(frameCount);
  const pitchRaw = new Array(frameCount);
  const upperRaw = new Array(frameCount);
  const lowerRaw = new Array(frameCount);
  const bboxTrack = new Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    const s = stats[i];
    t[i] = i / fps;
    const compX = s.cx + camX[i];
    const compY = s.cy + camY[i];
    cxRaw[i] = (compX * facingSign) / hMed;
    cyRaw[i] = compY / hMed;
    // Positive bob = upward motion (smaller Y)
    bobRaw[i] = -compY / hMed;
    footLiftRaw[i] = Math.max(0, groundBaselineY - s.y1) / hMed;
    squashRaw[i] = clamp((s.w / Math.max(1, s.h)) / arMed - 1, -0.6, 0.6);
    pitchRaw[i] = s.pitchDeg * facingSign;
    upperRaw[i] = (s.upperDx * facingSign) / hMed;
    lowerRaw[i] = (s.lowerDx * facingSign) / hMed;
    bboxTrack[i] = [
      Number((rx0 + (s.x0 / targetW) * (rx1 - rx0)).toFixed(4)),
      Number((ry0 + (s.y0 / targetH) * (ry1 - ry0)).toFixed(4)),
      Number((rx0 + ((s.x1 + 1) / targetW) * (rx1 - rx0)).toFixed(4)),
      Number((ry0 + ((s.y1 + 1) / targetH) * (ry1 - ry0)).toFixed(4)),
      Number((s.pitchDeg * facingSign).toFixed(2)),
    ];
  }

  const pitchUnwrapped = unwrapAnglesDeg(pitchRaw);
  const pitchMed = median(pitchUnwrapped);
  const cxNorm = smoothSeries(cxRaw.map((v) => v - cxRaw[0]));
  const cyNorm = smoothSeries(cyRaw.map((v) => v - cyRaw[0]));
  const bobNorm = smoothSeries(detrendLinear(bobRaw));
  const footLiftNorm = smoothSeries(footLiftRaw);
  const squashIndex = smoothSeries(squashRaw);
  const pitchDeg = smoothSeries(pitchUnwrapped.map((v) => clamp(v - pitchMed, -65, 65)));
  const upperSwing = smoothSeries(upperRaw);
  const lowerSwing = smoothSeries(lowerRaw);
  const smoothEnergy = smoothSeries(motionEnergy);

  return finalizeBundle({
    t,
    cxNorm,
    cyNorm,
    bobNorm,
    footLiftNorm,
    squashIndex,
    pitchDeg,
    upperSwing,
    lowerSwing,
    motionEnergy: smoothEnergy,
    bboxTrack,
    sampleFps: fps,
    durationSec: probe.durationSec,
    extractorTier: "local-tier1",
    flipRefX,
    roi: [rx0, ry0, rx1, ry1],
    fallbackReason,
    sourceMeta: {
      clipWidth: probe.width,
      clipHeight: probe.height,
      workWidth: targetW,
      workHeight: targetH,
      cameraStatic,
      medianSubjectHeightPx: Number(hMed.toFixed(1)),
      medianAspectRatio: Number(arMed.toFixed(3)),
    },
  });
}

module.exports = {
  MOTION_CURVE_VERSION,
  extractMotionCurvesFromVideo,
  buildCurvesFromSamples,
  resampleCurves,
  computeSpectralFeatures,
  amplitudeOf,
  median,
};
