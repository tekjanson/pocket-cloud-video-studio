"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { findBin } = require("./voice-client");

/**
 * Empirically measured 1969 "Scooby-Doo, Where Are You!" benchmarks
 * pulled from Internet Archive archival clips at 12fps (96x54 rgb24) + 16kHz PCM audio:
 *   - TOONS-12242025-0330PM.mp4 (S1E17 "That's Snow Ghost", seg 180-270s)
 *   - Videoshop_2024-09-13_14-06-47-002.mp4 (1969 Unmasking scenes, seg 10-70s)
 *   - Scooby Doo (original 1969 intro).mp4 (0-60s)
 */
const SCOOBY_BENCHMARK_REFERENCE = {
  snowGhostS1E17: {
    durSec: 90,
    shotCuts: 19,
    cutsPerMin: 12.67,
    avgShotSec: 4.5,
    celActivePct: 40.6,
    localizedCelMotionPct: 38.1,
    fullFramePanPct: 0.0,
    meanFrameDiff: 2.83,
    meanChangedAreaPct: 5.07,
    saturation: 0.345,
    audioQuietPausePct: 5.6,
    audioCrestRatio: 2.06,
    audioBurstsPerMin: 18.7,
    powerpointChromeCount: 0,
  },
  unmaskingDialogue1969: {
    durSec: 60,
    shotCuts: 20,
    cutsPerMin: 20.0,
    avgShotSec: 2.86,
    celActivePct: 21.7,
    localizedCelMotionPct: 21.7,
    fullFramePanPct: 0.3,
    meanFrameDiff: 2.17,
    meanChangedAreaPct: 2.91,
    saturation: 0.633,
    audioCrestRatio: 3.33,
    powerpointChromeCount: 0,
  },
  intro1969: {
    durSec: 60,
    shotCuts: 142,
    avgShotSec: 0.42,
    celActivePct: 63.4,
    localizedCelMotionPct: 59.5,
    meanFrameDiff: 11.79,
    meanChangedAreaPct: 21.49,
  },
  targets: {
    maxPowerpointChromeScenes: 0,
    maxChromeAreaPct: 2.5,
    maxOverlayTextWords: 8,
    minCutsPerMin: 5.0,
    maxCutsPerMin: 20.0,
    maxAvgShotSec: 10.5,
    minLocalizedCelMotionPct: 10.0,
    maxLocalizedCelMotionPct: 48.0,
    minMeanFrameDiff: 1.0,
    maxMeanFrameDiff: 4.5,
    minCelActivePct: 12.0,
    minMeanChangedAreaPct: 1.2,
    minCelRigSceneRatio: 0.75,
    minCelStateTransitionsPerScene: 2,
    minFoleyEventsPerMin: 4.0,
    minUniqueFoleyTypes: 3,
    minAudioCrestRatio: 1.9,
    minSaturation: 0.24,
  },
};

function probeDurationSec(videoPath, ffprobeBin) {
  const proc = spawnSync(
    ffprobeBin,
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", videoPath],
    { encoding: "utf8", timeout: 15000 }
  );
  const val = Number(String(proc.stdout || "").trim());
  return Number.isFinite(val) && val > 0 ? val : 0;
}

/**
 * Analyze one time window of a video/stream at 12fps (96x54 rgb24) + 16kHz PCM audio.
 */
function analyzeWindow(mediaPath, ss, dur, ffmpegBin) {
  const w = 96;
  const h = 54;
  const px = w * h;
  const fSize = px * 3;
  const vProc = spawnSync(
    ffmpegBin,
    [
      "-v", "error",
      "-ss", String(Math.max(0, ss).toFixed(3)),
      "-t", String(Math.max(1, dur).toFixed(3)),
      "-i", mediaPath,
      "-vf", `fps=12,scale=${w}:${h}:flags=area`,
      "-f", "rawvideo",
      "-pix_fmt", "rgb24",
      "-",
    ],
    { encoding: null, timeout: 60000, maxBuffer: 60 * 1024 * 1024 }
  );

  const buf = Buffer.isBuffer(vProc.stdout) ? vProc.stdout : Buffer.alloc(0);
  const nFrames = Math.floor(buf.length / fSize);
  let cuts = 0;
  let activeFrames = 0;
  let localizedCelFrames = 0;
  let fullFramePanFrames = 0;
  let totalDiff = 0;
  let changedAreaSum = 0;
  let warmSum = 0;
  let satSum = 0;
  let lumaSum = 0;
  let pairs = 0;

  for (let i = 0; i < nFrames; i++) {
    const off = i * fSize;
    let rS = 0;
    let gS = 0;
    let bS = 0;
    let sS = 0;
    for (let p = 0; p < fSize; p += 3) {
      const r = buf[off + p];
      const g = buf[off + p + 1];
      const b = buf[off + p + 2];
      rS += r;
      gS += g;
      bS += b;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      sS += mx > 0 ? (mx - mn) / mx : 0;
    }
    warmSum += (rS - bS) / px;
    satSum += sS / px;
    lumaSum += (0.299 * rS + 0.587 * gS + 0.114 * bS) / px;

    if (i > 0) {
      const prev = (i - 1) * fSize;
      let d = 0;
      let changedPx = 0;
      let strongPx = 0;
      for (let p = 0; p < fSize; p += 3) {
        const pd =
          (Math.abs(buf[off + p] - buf[prev + p]) +
            Math.abs(buf[off + p + 1] - buf[prev + p + 1]) +
            Math.abs(buf[off + p + 2] - buf[prev + p + 2])) /
          3;
        d += pd;
        if (pd > 12) changedPx++;
        if (pd > 24) strongPx++;
      }
      const meanD = d / px;
      const changedPct = (changedPx / px) * 100;
      const strongPct = (strongPx / px) * 100;
      pairs++;
      totalDiff += meanD;
      changedAreaSum += changedPct;
      if (meanD > 16.5) {
        cuts++;
      } else {
        if (changedPct >= 1.2) activeFrames++;
        if (strongPct >= 0.75 && changedPct < 45) localizedCelFrames++;
        if (changedPct >= 45) fullFramePanFrames++;
      }
    }
  }

  const aProc = spawnSync(
    ffmpegBin,
    [
      "-v", "error",
      "-ss", String(Math.max(0, ss).toFixed(3)),
      "-t", String(Math.max(1, dur).toFixed(3)),
      "-i", mediaPath,
      "-vn",
      "-ac", "1",
      "-ar", "16000",
      "-f", "s16le",
      "-",
    ],
    { encoding: null, timeout: 60000, maxBuffer: 40 * 1024 * 1024 }
  );
  const abuf = Buffer.isBuffer(aProc.stdout) ? aProc.stdout : Buffer.alloc(0);
  const nSamp = Math.floor(abuf.length / 2);
  const win = 800; // 50ms windows
  const rmsArr = [];
  for (let i = 0; i + win <= nSamp; i += win) {
    let sq = 0;
    for (let j = 0; j < win; j++) {
      const s = abuf.readInt16LE((i + j) * 2) / 32768;
      sq += s * s;
    }
    rmsArr.push(Math.sqrt(sq / win));
  }
  const avgRms = rmsArr.length ? rmsArr.reduce((a, b) => a + b, 0) / rmsArr.length : 0;
  const peakRms = rmsArr.length ? Math.max(...rmsArr) : 0;
  const quietPct = rmsArr.length ? (rmsArr.filter((x) => x < avgRms * 0.35).length / rmsArr.length) * 100 : 0;
  let burstPeaks = 0;
  for (let i = 1; i < rmsArr.length; i++) {
    if (rmsArr[i] > Math.max(avgRms * 1.4, rmsArr[i - 1] * 2.0)) burstPeaks++;
  }

  const effDur = nFrames > 1 ? Math.max(1, nFrames / 12) : Math.max(1, dur);
  return {
    durSec: Number(effDur.toFixed(2)),
    nFrames,
    pairs,
    cuts,
    activeFrames,
    localizedCelFrames,
    fullFramePanFrames,
    totalDiff,
    changedAreaSum,
    warmSum,
    satSum,
    lumaSum,
    avgRms,
    peakRms,
    quietPct,
    burstPeaks,
  };
}

/**
 * Empirically measure Scooby-Doo animation, cutting, warmth & sound metrics across a video.
 */
function analyzeVideoScoobyMetrics(mediaPath, opts = {}) {
  const ffmpegBin = opts.ffmpegBin || findBin("ffmpeg") || "ffmpeg";
  const ffprobeBin = opts.ffprobeBin || findBin("ffprobe") || "ffprobe";
  const windows = [];

  if (Number.isFinite(Number(opts.ss)) && Number.isFinite(Number(opts.dur))) {
    windows.push({ ss: Number(opts.ss), dur: Number(opts.dur) });
  } else {
    const totalDur = /^https?:\/\//i.test(String(mediaPath || "")) ? 0 : probeDurationSec(mediaPath, ffprobeBin);
    if (totalDur > 0 && totalDur <= 145) {
      windows.push({ ss: 0, dur: totalDur });
    } else if (totalDur > 145) {
      const segDur = Math.min(45, totalDur / 4);
      const starts = [
        Math.max(0, totalDur * 0.06),
        Math.max(0, totalDur * 0.34),
        Math.max(0, totalDur * 0.62),
        Math.max(0, totalDur * 0.84),
      ];
      for (const s of starts) {
        if (s + segDur <= totalDur + 1) windows.push({ ss: s, dur: Math.min(segDur, totalDur - s) });
      }
    } else {
      windows.push({ ss: 0, dur: Number(opts.dur) || 60 });
    }
  }

  let totalDur = 0;
  let totalFrames = 0;
  let totalPairs = 0;
  let totalCuts = 0;
  let totalActive = 0;
  let totalLoc = 0;
  let totalPan = 0;
  let sumDiff = 0;
  let sumChangedArea = 0;
  let sumWarm = 0;
  let sumSat = 0;
  let sumLuma = 0;
  let sumBurst = 0;
  let maxCrest = 0;
  let sumAvgRms = 0;
  let sumQuietPct = 0;

  for (const w of windows) {
    const r = analyzeWindow(mediaPath, w.ss, w.dur, ffmpegBin);
    if (r.nFrames < 6) continue;
    totalDur += r.durSec;
    totalFrames += r.nFrames;
    totalPairs += r.pairs;
    totalCuts += r.cuts;
    totalActive += r.activeFrames;
    totalLoc += r.localizedCelFrames;
    totalPan += r.fullFramePanFrames;
    sumDiff += r.totalDiff;
    sumChangedArea += r.changedAreaSum;
    sumWarm += r.warmSum;
    sumSat += r.satSum;
    sumLuma += r.lumaSum;
    sumBurst += r.burstPeaks;
    sumAvgRms += r.avgRms;
    sumQuietPct += r.quietPct;
    const crest = r.avgRms > 0.0005 ? r.peakRms / r.avgRms : 0;
    if (crest > maxCrest) maxCrest = crest;
  }

  const denomPairs = Math.max(1, totalPairs);
  const denomFrames = Math.max(1, totalFrames);
  const denomDur = Math.max(1, totalDur);
  const wCount = Math.max(1, windows.length);

  return {
    sampledSec: Number(totalDur.toFixed(1)),
    windowCount: windows.length,
    shotCuts: totalCuts,
    cutsPerMin: Number(((totalCuts / denomDur) * 60).toFixed(2)),
    avgShotSec: Number((denomDur / Math.max(1, totalCuts + wCount)).toFixed(2)),
    celActivePct: Number(((totalActive / denomPairs) * 100).toFixed(1)),
    localizedCelMotionPct: Number(((totalLoc / denomPairs) * 100).toFixed(1)),
    fullFramePanPct: Number(((totalPan / denomPairs) * 100).toFixed(1)),
    meanFrameDiff: Number((sumDiff / denomPairs).toFixed(2)),
    meanChangedAreaPct: Number((sumChangedArea / denomPairs).toFixed(2)),
    warmthRMinusB: Number((sumWarm / denomFrames).toFixed(1)),
    saturation: Number((sumSat / denomFrames).toFixed(3)),
    meanLuma: Number((sumLuma / denomFrames).toFixed(1)),
    audioQuietPausePct: Number((sumQuietPct / wCount).toFixed(1)),
    audioCrestRatio: Number(maxCrest.toFixed(2)),
    audioBurstsPerMin: Number(((sumBurst / denomDur) * 60).toFixed(1)),
  };
}

function loadDomSummariesFromBuild(project, buildManifest) {
  const out = [];
  const cacheDir =
    (project && (project.sceneCacheDir || project.videoCacheDir)) ||
    (project && project.buildsDir ? path.join(path.dirname(project.buildsDir), "cache", "scene") : "");
  const sb = (project && project.storyboard) || {};
  const scenesById = new Map((sb.scenes || []).map((s) => [s.id, s]));
  for (const tl of (buildManifest && buildManifest.timeline) || []) {
    const domPath = cacheDir && tl.visualHash ? path.join(cacheDir, `${tl.visualHash}.dom.json`) : "";
    let dom = null;
    if (domPath && fs.existsSync(domPath)) {
      try {
        dom = JSON.parse(fs.readFileSync(domPath, "utf8"));
      } catch {}
    }
    const sc = scenesById.get(tl.sceneId) || {};
    const v = sc.visual || {};
    const isOutro = Boolean(v.isOutro || /outro/i.test(String(tl.sceneId || "")));
    out.push({
      sceneId: tl.sceneId,
      durationSec: Number(tl.durationSec || (dom && dom.durationSec) || 0),
      visualType: tl.visualType || v.type || "",
      isOutro,
      dom,
    });
  }
  return out;
}

/**
 * Run the Scooby-Doo Cozy Story & Animation Sniff Test on a rendered build.
 */
function runScoobySniffTest({ project, build = null, revision = "", domSummaries = null, videoMetricsOverride = null, ffmpegBin = null } = {}) {
  if (!project || !project.storyboard) {
    throw new Error("Project storyboard is required for Scooby-Doo Sniff Test");
  }
  const ff = ffmpegBin || findBin("ffmpeg") || "ffmpeg";
  const ffprobe = findBin("ffprobe") || "ffprobe";
  const sb = project.storyboard || {};
  const builds = Array.isArray(project.builds) ? project.builds : [];
  const resolvedBuild =
    build ||
    (revision ? builds.find((b) => b.revision === revision) : null) ||
    project.latestBuild ||
    null;
  if (!resolvedBuild || !resolvedBuild.dir) {
    throw new Error("No rendered build found to run Scooby-Doo Sniff Test");
  }
  const rev = resolvedBuild.revision || revision || "latest";
  let manifest = resolvedBuild;
  const buildJsonPath = path.join(resolvedBuild.dir, "build.json");
  if (!manifest.timeline && fs.existsSync(buildJsonPath)) {
    try {
      manifest = JSON.parse(fs.readFileSync(buildJsonPath, "utf8"));
    } catch {}
  }

  const videoPath = path.join(resolvedBuild.dir, "video.mp4");
  const metrics =
    videoMetricsOverride ||
    (fs.existsSync(videoPath) ? analyzeVideoScoobyMetrics(videoPath, { ffmpegBin: ff, ffprobeBin: ffprobe }) : null);
  const domList = Array.isArray(domSummaries) ? domSummaries : loadDomSummariesFromBuild(project, manifest);
  const T = SCOOBY_BENCHMARK_REFERENCE.targets;
  const checks = [];

  // 1. Zero PowerPoint UI Chrome in story scenes
  const storyDom = domList.filter((d) => !d.isOutro && d.dom);
  const ppScenes = [];
  let maxChromeAreaPct = 0;
  let maxOverlayWords = 0;
  for (const d of storyDom) {
    const cnt = Number(d.dom.powerpointChromeCount) || 0;
    const area = Number(d.dom.chromeAreaPct) || 0;
    const words = Number(d.dom.overlayTextWords) || 0;
    if (area > maxChromeAreaPct) maxChromeAreaPct = area;
    if (words > maxOverlayWords) maxOverlayWords = words;
    if (cnt > 0 || area > T.maxChromeAreaPct || words > T.maxOverlayTextWords) {
      ppScenes.push({ sceneId: d.sceneId, chromeCount: cnt, areaPct: area, words });
    }
  }
  if (ppScenes.length > 0) {
    checks.push({
      id: "scooby-powerpoint-chrome",
      severity: "fail",
      category: "scooby-sniff",
      message: `${ppScenes.length} story scene(s) still show PowerPoint slide headers/boxes/tickers (${ppScenes.slice(0, 4).map((x) => `${x.sceneId}:${x.areaPct}%/${x.words}w`).join(", ")}).`,
      suggestion: "Remove .header-card, .story-panel bullets, and .beat-pill tickers from story scenes; let full-bleed animation tell the story.",
      scenes: ppScenes,
    });
  } else if (storyDom.length > 0) {
    checks.push({
      id: "scooby-powerpoint-chrome",
      severity: "pass",
      category: "scooby-sniff",
      message: `Zero PowerPoint chrome across ${storyDom.length} story scenes (max area=${maxChromeAreaPct}%, max words=${maxOverlayWords}).`,
    });
  }

  // 2. Hard Shot-Reverse-Shot Cadence (target ~3-6s shots, real pixel cuts + DOM shot cuts)
  const domShotScenes = storyDom.filter((d) => d.durationSec >= 12);
  const scenesWithShots = domShotScenes.filter((d) => (Number(d.dom.shotCutCount) || 0) >= 2).length;
  const totalDomShots = domShotScenes.reduce((s, d) => s + Math.max(1, Number(d.dom.shotCutCount) || 0), 0);
  const totalDomDur = domShotScenes.reduce((s, d) => s + d.durationSec, 0);
  const domAvgShotSec = totalDomDur > 0 ? Number((totalDomDur / Math.max(1, totalDomShots)).toFixed(2)) : null;

  const pixelAvgShotSec = metrics ? metrics.avgShotSec : null;
  const pixelCutsPerMin = metrics ? metrics.cutsPerMin : 0;
  const shotPassPixel = metrics ? pixelCutsPerMin >= T.minCutsPerMin && pixelAvgShotSec <= T.maxAvgShotSec : true;
  const shotPassDom = domShotScenes.length === 0 || (scenesWithShots / domShotScenes.length >= 0.75 && domAvgShotSec <= 10.5);

  if (!shotPassPixel || !shotPassDom) {
    checks.push({
      id: "scooby-shot-cadence",
      severity: "fail",
      category: "scooby-sniff",
      message: `Feels like slow slides, not Scooby-Doo cutting: pixel avgShot=${pixelAvgShotSec}s (${pixelCutsPerMin} cuts/min; target <=${T.maxAvgShotSec}s & >=${T.minCutsPerMin}/min), DOM shot scenes=${scenesWithShots}/${domShotScenes.length} (DOM avg=${domAvgShotSec}s).`,
      suggestion: "Use StageKit.stepShotCut to hard-cut between Wide, Medium Two-Shot, Close-Up, and Cutaway framings every 4.5-6.5 seconds.",
    });
  } else {
    checks.push({
      id: "scooby-shot-cadence",
      severity: "pass",
      category: "scooby-sniff",
      message: `Scooby-Doo shot cadence passed (pixel avgShot=${pixelAvgShotSec}s, ${pixelCutsPerMin} cuts/min; DOM shot scenes=${scenesWithShots}/${domShotScenes.length}).`,
    });
  }

  // Detect continuous 24fps AI/generative video builds (local-video, veo-video, colab-video, video-clip)
  // vs 12fps discrete-cel 2D animation builds so smooth optical flow isn't graded on cel-snap thresholds.
  const activeScenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter((s) => s && !s.skipped);
  const aiVideoTypes = new Set(["local-video", "veo-video", "colab-video", "video-clip"]);
  const aiVideoSceneCount = activeScenes.filter((s) => aiVideoTypes.has(String((s.visual && s.visual.type) || "").toLowerCase())).length;
  const declaredFamily = String((sb.styleLock && sb.styleLock.visualFamily) || "").toLowerCase();
  const isContinuousCinema =
    (activeScenes.length > 0 && aiVideoSceneCount / activeScenes.length >= 0.6) ||
    declaredFamily === "local-ai-video" ||
    declaredFamily === "local-video" ||
    declaredFamily === "omni-video" ||
    declaredFamily === "veo-video" ||
    declaredFamily === "colab-video";

  // 3. Localized Character Cel Motion / Continuous Cinema Motion (Goldilocks band)
  if (metrics) {
    if (isContinuousCinema) {
      const cinemaFloorOk =
        metrics.meanFrameDiff >= 0.75 &&
        metrics.meanChangedAreaPct >= 1.0 &&
        (metrics.celActivePct >= T.minCelActivePct || metrics.localizedCelMotionPct >= 4.0);
      if (!cinemaFloorOk) {
        checks.push({
          id: "scooby-localized-cel-motion",
          severity: "fail",
          category: "scooby-sniff",
          message: `Generative cinema motion is too static (meanFrameDiff=${metrics.meanFrameDiff}, active=${metrics.celActivePct}%, changedArea=${metrics.meanChangedAreaPct}%, localizedCel=${metrics.localizedCelMotionPct}%).`,
          suggestion: "Add genuine subject motion, dynamic ROV/camera push-in (`cameraMotion`), or re-render low-motion clips so frames visibly progress.",
        });
      } else {
        checks.push({
          id: "scooby-localized-cel-motion",
          severity: "pass",
          category: "scooby-sniff",
          message: `Continuous AI cinema motion passed (meanFrameDiff=${metrics.meanFrameDiff}, active=${metrics.celActivePct}%, changedArea=${metrics.meanChangedAreaPct}%, localizedCel=${metrics.localizedCelMotionPct}%).`,
        });
      }

      if (metrics.meanFrameDiff > 7.5 || metrics.cutsPerMin > 24.0) {
        checks.push({
          id: "scooby-spaz-strobe",
          severity: "fail",
          category: "scooby-sniff",
          message: `Generative cinema feels frantic/strobing (meanFrameDiff=${metrics.meanFrameDiff} > 7.5, cuts=${metrics.cutsPerMin}/min > 24).`,
          suggestion: "Smooth AI clip motion or lower guidance/cut frequency so shots stay cinematically readable.",
        });
      } else {
        checks.push({
          id: "scooby-spaz-strobe",
          severity: "pass",
          category: "scooby-sniff",
          message: `Smooth AI cinema readability ceiling passed (meanDiff=${metrics.meanFrameDiff}, cuts=${metrics.cutsPerMin}/min).`,
        });
      }
    } else {
      if (metrics.localizedCelMotionPct < T.minLocalizedCelMotionPct || metrics.meanChangedAreaPct < T.minMeanChangedAreaPct) {
        checks.push({
          id: "scooby-localized-cel-motion",
          severity: "fail",
          category: "scooby-sniff",
          message: `Localized character cel motion is only ${metrics.localizedCelMotionPct}% (target >=${T.minLocalizedCelMotionPct}%; meanChangedArea=${metrics.meanChangedAreaPct}%, fullFramePan=${metrics.fullFramePanPct}%).`,
          suggestion: "Replace subtle Ken Burns drift on frozen sprites with Disney Pose-to-Pose acting holds, natural walks, and breathing glow.",
        });
      } else {
        checks.push({
          id: "scooby-localized-cel-motion",
          severity: "pass",
          category: "scooby-sniff",
          message: `Localized cel motion ${metrics.localizedCelMotionPct}% & active area ${metrics.meanChangedAreaPct}% meet 1969 Scooby-Doo range.`,
        });
      }

      const isShort916 = String((sb && sb.format) || (project && project.format) || "").trim() === "9:16";
      const strictScooby = Boolean(sb && sb.scoobyStandard === true);
      const maxLocalized = isShort916 && !strictScooby ? 68.0 : T.maxLocalizedCelMotionPct;
      const maxDiff = isShort916 && !strictScooby ? 6.0 : T.maxMeanFrameDiff;
      const maxCuts = isShort916 && !strictScooby ? 56.0 : T.maxCutsPerMin;
      if (
        metrics.localizedCelMotionPct > maxLocalized ||
        metrics.meanFrameDiff > maxDiff ||
        metrics.cutsPerMin > maxCuts
      ) {
        checks.push({
          id: "scooby-spaz-strobe",
          severity: "fail",
          category: "scooby-sniff",
          message: `Chaotic strobing / frantic cuts fail ${isShort916 && !strictScooby ? "9:16 Shorts" : "Disney 12-Laws"} readability (localizedCel=${metrics.localizedCelMotionPct}% > ${maxLocalized}%, meanFrameDiff=${metrics.meanFrameDiff} > ${maxDiff}, cuts=${metrics.cutsPerMin}/min > ${maxCuts}).`,
          suggestion: "Hold each illustrated acting pose cleanly for 2.5-6s with StageKit.stepDisneyPose instead of strobing full-body sprites at 6-8fps.",
        });
      } else {
        checks.push({
          id: "scooby-spaz-strobe",
          severity: "pass",
          category: "scooby-sniff",
          message: `${isShort916 && !strictScooby ? "9:16 Shorts" : "Calm Disney 12-Laws"} motion ceiling passed (localizedCel=${metrics.localizedCelMotionPct}%, meanDiff=${metrics.meanFrameDiff}, cuts=${metrics.cutsPerMin}/min).`,
        });
      }
    }
  }

  // 4. Multi-Cel Character Rig Cycling (talking, walking, blinking, reacting)
  const actorScenes = storyDom.filter((d) => d.durationSec >= 10 && Number(d.dom.actorCount) >= 1);
  const animatedRigScenes = actorScenes.filter((d) => (Number(d.dom.celStateTransitions) || 0) >= T.minCelStateTransitionsPerScene);
  const rigRatio = actorScenes.length ? animatedRigScenes.length / actorScenes.length : 1;
  if (actorScenes.length > 0 && rigRatio < T.minCelRigSceneRatio) {
    const lacking = actorScenes
      .filter((d) => (Number(d.dom.celStateTransitions) || 0) < T.minCelStateTransitionsPerScene)
      .slice(0, 6)
      .map((d) => d.sceneId);
    checks.push({
      id: "scooby-cel-rig-animation",
      severity: "fail",
      category: "scooby-sniff",
      message: `Only ${animatedRigScenes.length}/${actorScenes.length} character scenes swap multi-pose cel frames (lacking: ${lacking.join(", ")}).`,
      suggestion: "Drive character actors with StageKit.stepCartoonLipSync, stepCartoonWalk, and stepCelCycle so characters truly talk, walk, and react.",
    });
  } else if (actorScenes.length > 0) {
    checks.push({
      id: "scooby-cel-rig-animation",
      severity: "pass",
      category: "scooby-sniff",
      message: `${animatedRigScenes.length}/${actorScenes.length} character scenes animate across multi-pose cel rigs.`,
    });
  }

  // 5. Cozy Cartoon Soundscape & Foley Density
  const musicTrack = path.basename(String((sb.music && sb.music.track) || (manifest.sfxSummary && manifest.sfxSummary.musicTrack) || ""));
  const sfxSum = manifest.sfxSummary || {};
  const durMin = Math.max(0.25, (Number(manifest.durationSec) || (metrics && metrics.sampledSec) || 60) / 60);
  const evPerMin = Number.isFinite(Number(sfxSum.eventsPerMin)) ? Number(sfxSum.eventsPerMin) : 0;
  const uniqueSfxCount = Array.isArray(sfxSum.uniqueTypes) ? sfxSum.uniqueTypes.length : 0;
  const crest = metrics ? metrics.audioCrestRatio : 2.2;
  const isColdTechMusic = musicTrack === "ambient-tech.wav";

  if (isColdTechMusic || evPerMin < T.minFoleyEventsPerMin || (sfxSum.uniqueTypes && uniqueSfxCount < T.minUniqueFoleyTypes) || crest < T.minAudioCrestRatio) {
    checks.push({
      id: "scooby-foley-and-cozy-sound",
      severity: "fail",
      category: "scooby-sniff",
      message: `Soundtrack/Foley fails Scooby cozy feel: music='${musicTrack || "none"}', Foley=${evPerMin}/min (${uniqueSfxCount} types, need >=${T.minFoleyEventsPerMin}/min & >=${T.minUniqueFoleyTypes} types), crest=${crest}.`,
      suggestion: "Set music.track='cozy-mystery.wav' and schedule story Foley cues (tiptoe, footstep, door_creak, disc_slide, button_press, sparkle, giggle_chime, page_turn).",
    });
  } else {
    checks.push({
      id: "scooby-foley-and-cozy-sound",
      severity: "pass",
      category: "scooby-sniff",
      message: `Cozy audio & Foley passed: music='${musicTrack || "custom"}', ${evPerMin} Foley/min across ${uniqueSfxCount} SFX types, crest=${crest}.`,
    });
  }

  // 6. Warm Storybook Saturation / Lighting
  if (metrics) {
    if (metrics.saturation < T.minSaturation || metrics.meanLuma < 14) {
      checks.push({
        id: "scooby-cozy-visual-warmth",
        severity: metrics.saturation < 0.16 ? "fail" : "warn",
        category: "scooby-sniff",
        message: `Visual palette feels washed/cold (saturation=${metrics.saturation}, target >=${T.minSaturation}; luma=${metrics.meanLuma}).`,
        suggestion: "Use rich painted storybook backgrounds and warm amber/hearth lighting without desaturated dark slides.",
      });
    } else {
      checks.push({
        id: "scooby-cozy-visual-warmth",
        severity: "pass",
        category: "scooby-sniff",
        message: `Rich cozy painted warmth verified (saturation=${metrics.saturation}, luma=${metrics.meanLuma}, warmth R-B=${metrics.warmthRMinusB}).`,
      });
    }
  }

  const failCount = checks.filter((c) => c.severity === "fail").length;
  const warnCount = checks.filter((c) => c.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - failCount * 18 - warnCount * 6));
  const grade = score >= 90 && failCount === 0 ? "A" : score >= 80 && failCount === 0 ? "B" : score >= 68 ? "C" : score >= 50 ? "D" : "F";
  const passed = failCount === 0 && score >= 80;
  const verdict = passed ? "pass" : failCount === 0 ? "warn" : "fail";

  const report = {
    ok: true,
    projectId: project.id,
    revision: rev,
    passed,
    verdict,
    score,
    grade,
    failCount,
    warnCount,
    benchmarks: SCOOBY_BENCHMARK_REFERENCE,
    metrics: {
      ...(metrics || {}),
      powerpointChromeScenes: ppScenes.length,
      maxChromeAreaPct,
      maxOverlayWords,
      domShotScenesTotal: domShotScenes.length,
      domShotScenesPassing: scenesWithShots,
      domAvgShotSec,
      celRigScenesTotal: actorScenes.length,
      celRigScenesPassing: animatedRigScenes.length,
      musicTrack: musicTrack || null,
      foleyEventsPerMin: evPerMin,
      uniqueFoleyTypes: uniqueSfxCount,
      durationMin: Number(durMin.toFixed(2)),
    },
    checks,
    checkedAt: new Date().toISOString(),
  };

  try {
    fs.writeFileSync(path.join(resolvedBuild.dir, "scooby-sniff.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  } catch {}

  return report;
}

module.exports = {
  SCOOBY_BENCHMARK_REFERENCE,
  analyzeVideoScoobyMetrics,
  loadDomSummariesFromBuild,
  runScoobySniffTest,
};
