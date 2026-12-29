"use strict";

const { spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { findBin } = require("./voice-client");
const { stripVoiceMarkup } = require("./voice-markup");
const { parseSrtFile, probeMediaStreams } = require("./consistency-auditor");

function hashSeedToUint32(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) {
    return (Math.floor(seed) >>> 0) || 1;
  }
  const s = String(seed || "").trim();
  if (/^\d+$/.test(s)) {
    return (parseInt(s, 10) >>> 0) || 1;
  }
  const digest = crypto.createHash("sha256").update(s).digest();
  return digest.readUInt32BE(0) || 1;
}

/**
 * Deterministic Mulberry32 PRNG returning floats in [0, 1).
 */
function createSeededRng(seed) {
  let state = hashSeedToUint32(seed);
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function countSpokenWords(text) {
  const clean = stripVoiceMarkup(String(text || "")).replace(/\s+/g, " ").trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

/**
 * Pick stratified random timestamps across the full video duration and bind each
 * sample to its timeline scene, storyboard metadata, and SRT spoken context.
 */
function pickRandomSampleTimestamps({
  durationSec,
  timeline = [],
  storyboard = null,
  srtCues = [],
  sampleCount = null,
  seed = null,
} = {}) {
  const dur = Math.max(0.5, Number(durationSec) || 0);
  const resolvedSeed =
    seed !== null && seed !== undefined && String(seed).trim() !== ""
      ? hashSeedToUint32(seed)
      : (crypto.randomBytes(4).readUInt32BE(0) || 1);
  const rng = createSeededRng(resolvedSeed);

  let count;
  if (sampleCount !== null && sampleCount !== undefined && Number.isFinite(Number(sampleCount))) {
    count = Math.max(1, Math.min(24, Math.round(Number(sampleCount))));
  } else if (dur < 2.5) {
    count = Math.max(2, Math.floor(dur / 0.6));
  } else {
    count = Math.max(4, Math.min(12, Math.round(dur / 18) + 4));
  }

  const margin = Math.min(0.25, dur * 0.08);
  const span = Math.max(0.1, dur - margin * 2);
  const stratumSize = span / count;

  const scenesById = new Map();
  const sbScenes = storyboard && Array.isArray(storyboard.scenes) ? storyboard.scenes : [];
  for (let i = 0; i < sbScenes.length; i++) {
    const sc = sbScenes[i];
    if (sc && sc.id) scenesById.set(sc.id, { scene: sc, index: i });
  }

  const samples = [];
  for (let i = 0; i < count; i++) {
    const lo = margin + i * stratumSize;
    const rawT = lo + rng() * stratumSize;
    const timestampSec = Number(Math.max(0.05, Math.min(dur - 0.05, rawT)).toFixed(3));

    let seg = null;
    let segIdx = -1;
    if (Array.isArray(timeline) && timeline.length > 0) {
      segIdx = timeline.findIndex((s) => timestampSec >= Number(s.startSec || 0) && timestampSec < Number(s.endSec || 0));
      if (segIdx < 0) {
        segIdx = timestampSec < Number(timeline[0].startSec || 0) ? 0 : timeline.length - 1;
      }
      seg = timeline[segIdx] || null;
    }

    const sceneId = seg && seg.sceneId ? seg.sceneId : "";
    const sbEntry = sceneId && scenesById.has(sceneId) ? scenesById.get(sceneId) : null;
    const sbScene = sbEntry ? sbEntry.scene : null;
    const sceneIndex = segIdx >= 0 ? segIdx : sbEntry ? sbEntry.index : -1;
    const startSec = seg ? Number(seg.startSec || 0) : 0;
    const sceneOffsetSec = seg ? Number(Math.max(0, timestampSec - startSec).toFixed(3)) : timestampSec;
    const speechDurSec = seg ? Number(seg.speechDurSec || 0) : 0;
    const sceneDurationSec = seg ? Number(seg.durationSec || 0) : dur;

    const overlappingCues = (Array.isArray(srtCues) ? srtCues : []).filter(
      (c) => c && Number(c.end) >= timestampSec - 1.5 && Number(c.start) <= timestampSec + 1.5
    );
    const spokenContext = overlappingCues
      .map((c) => String(c.text || "").trim())
      .filter(Boolean)
      .join(" ")
      .trim();

    const narrationText = sbScene && sbScene.narration ? sbScene.narration : "";
    const wordCount = countSpokenWords(narrationText);
    const speechWin = speechDurSec > 0 ? speechDurSec : sceneDurationSec;
    const sceneWpm = wordCount > 0 && speechWin > 0.5 ? Math.round((wordCount / speechWin) * 60) : 0;

    samples.push({
      id: `sample-${String(i + 1).padStart(2, "0")}`,
      index: i + 1,
      timestampSec,
      stratumStartSec: Number(lo.toFixed(3)),
      stratumEndSec: Number((lo + stratumSize).toFixed(3)),
      sceneId,
      sceneIndex,
      sceneOffsetSec,
      chapter: (seg && seg.chapter) || (sbScene && sbScene.chapter) || "",
      visualType: (seg && seg.visualType) || (sbScene && sbScene.visual && sbScene.visual.type) || "",
      speechDurSec,
      sceneDurationSec,
      sceneWpm,
      narration: stripVoiceMarkup(narrationText),
      spokenContext,
      storyBeat: sbScene && sbScene.storyBeat ? sbScene.storyBeat : null,
    });
  }

  return {
    seed: resolvedSeed,
    sampleCount: samples.length,
    samples,
  };
}

function compute8x8Fingerprint(rgbBuf, width, height) {
  const fp = [];
  const cellW = Math.max(1, Math.floor(width / 8));
  const cellH = Math.max(1, Math.floor(height / 8));
  for (let cy = 0; cy < 8; cy++) {
    for (let cx = 0; cx < 8; cx++) {
      let sum = 0;
      let cnt = 0;
      const y0 = cy * cellH;
      const x0 = cx * cellW;
      for (let y = y0; y < Math.min(height, y0 + cellH); y++) {
        for (let x = x0; x < Math.min(width, x0 + cellW); x++) {
          const idx = (y * width + x) * 3;
          sum += 0.299 * rgbBuf[idx] + 0.587 * rgbBuf[idx + 1] + 0.114 * rgbBuf[idx + 2];
          cnt++;
        }
      }
      fp.push(cnt > 0 ? Number((sum / cnt).toFixed(2)) : 0);
    }
  }
  return fp;
}

function fingerprintDiff(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return null;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return Number((sum / a.length).toFixed(2));
}

function measureSceneMacroDelta({ videoPath, startSec, durationSec, ffmpegBin }) {
  const dur = Number(durationSec) || 0;
  if (!videoPath || !fs.existsSync(videoPath) || dur < 2) return null;
  const vw = 96;
  const vh = 54;
  const frameBytes = vw * vh * 3;
  const grab = (ts) => {
    const proc = spawnSync(
      ffmpegBin,
      ["-v", "error", "-ss", Math.max(0.05, ts).toFixed(3), "-i", videoPath, "-frames:v", "1", "-vf", `scale=${vw}:${vh}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      { encoding: null, timeout: 15000 }
    );
    if (proc.status === 0 && Buffer.isBuffer(proc.stdout) && proc.stdout.length >= frameBytes) {
      return compute8x8Fingerprint(proc.stdout.subarray(0, frameBytes), vw, vh);
    }
    return null;
  };
  const fpStart = grab(Number(startSec || 0) + dur * 0.2);
  const fpEnd = grab(Number(startSec || 0) + dur * 0.8);
  return fpStart && fpEnd ? fingerprintDiff(fpStart, fpEnd) : null;
}

/**
 * Extract a crisp inspection frame PNG and inspect short video motion burst + audio window
 * centered around sample.timestampSec.
 */
function inspectSampleWindow({
  videoPath,
  sample,
  durationSec,
  outFramePath = "",
  ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN"),
} = {}) {
  const dur = Math.max(0.5, Number(durationSec) || 0);
  const ts = Math.max(0.05, Math.min(dur - 0.05, Number(sample && sample.timestampSec) || 0.05));

  let framePath = "";
  if (outFramePath) {
    fs.mkdirSync(path.dirname(outFramePath), { recursive: true });
    const pngProc = spawnSync(
      ffmpegBin,
      [
        "-v",
        "error",
        "-y",
        "-ss",
        ts.toFixed(3),
        "-i",
        videoPath,
        "-frames:v",
        "1",
        "-vf",
        "scale=640:-2",
        outFramePath,
      ],
      { encoding: "utf8", timeout: 15000 }
    );
    if (pngProc.status === 0 && fs.existsSync(outFramePath) && fs.statSync(outFramePath).size > 0) {
      framePath = outFramePath;
    }
  }

  // Video motion burst inspection (fps=12, 96x54 rgb24) — clamped inside the sampled scene so hard cuts don't trigger fake motion jitter
  const vw = 96;
  const vh = 54;
  const vFrameBytes = vw * vh * 3;
  const vPixels = vw * vh;
  const scDur = Number(sample && sample.sceneDurationSec) || 0;
  const scStart =
    scDur > 0 && Number.isFinite(Number(sample && sample.sceneOffsetSec))
      ? Math.max(0, ts - Number(sample.sceneOffsetSec))
      : 0;
  const scEnd = scDur > 0 ? Math.min(dur, scStart + scDur) : dur;
  const cutGuard = scEnd - scStart >= 0.9 ? 0.12 : 0;
  const winLo = Math.min(scEnd, scStart + cutGuard);
  const winHi = Math.max(winLo, scEnd - cutGuard);
  const winSpan = winHi - winLo;
  const vWinSec = Math.min(1.2, Math.max(0.4, winSpan > 0.4 ? winSpan : dur * 0.5));
  const vStart =
    winSpan >= vWinSec
      ? Math.max(winLo, Math.min(winHi - vWinSec, ts - vWinSec * 0.5))
      : Math.max(0, Math.min(Math.max(0, dur - vWinSec), ts - vWinSec * 0.5));

  const vProc = spawnSync(
    ffmpegBin,
    [
      "-v",
      "error",
      "-ss",
      vStart.toFixed(3),
      "-t",
      vWinSec.toFixed(3),
      "-i",
      videoPath,
      "-vf",
      `fps=12,scale=${vw}:${vh}`,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ],
    { encoding: null, timeout: 20000, maxBuffer: 20 * 1024 * 1024 }
  );

  let videoChecked = false;
  let burstFrames = 0;
  let meanLuma = 0;
  let lumaStd = 0;
  let chromaGreenRatio = 0;
  let lowerBlackBoxRatio = 0;
  let motionMeanDiff = 0;
  let stalledRatio = 0;
  let jitterRatio = 0;
  let directionReversals = 0;
  let frozen = false;
  let fingerprint = null;

  if (vProc.status === 0 && Buffer.isBuffer(vProc.stdout) && vProc.stdout.length >= vFrameBytes) {
    burstFrames = Math.floor(vProc.stdout.length / vFrameBytes);
    videoChecked = burstFrames >= 1;
    const midIdx = Math.floor(burstFrames / 2);
    const midOff = midIdx * vFrameBytes;
    const midFrame = vProc.stdout.subarray(midOff, midOff + vFrameBytes);

    let lumaSum = 0;
    let lumaSqSum = 0;
    let chromaHits = 0;
    for (let p = 0; p < vFrameBytes; p += 3) {
      const r = midFrame[p];
      const g = midFrame[p + 1];
      const b = midFrame[p + 2];
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      lumaSum += y;
      lumaSqSum += y * y;
      if (g >= 165 && g - r >= 75 && g - b >= 75 && r <= 115 && b <= 115) {
        chromaHits++;
      }
    }
    const meanY = lumaSum / vPixels;
    const variance = Math.max(0, lumaSqSum / vPixels - meanY * meanY);
    meanLuma = Number(meanY.toFixed(1));
    lumaStd = Number(Math.sqrt(variance).toFixed(2));
    chromaGreenRatio = Number((chromaHits / vPixels).toFixed(4));
    fingerprint = compute8x8Fingerprint(midFrame, vw, vh);

    // Measure solid black-box subtitle blowout in lower frame [50%..95%]
    const yStart = Math.floor(vh * 0.5);
    const yEnd = Math.floor(vh * 0.95);
    let boxBlackPixels = 0;
    let lowerPixels = 0;
    for (let y = yStart; y < yEnd; y++) {
      let rowBlack = 0;
      for (let x = 0; x < vw; x++) {
        const idx = (y * vw + x) * 3;
        if (midFrame[idx] <= 5 && midFrame[idx + 1] <= 5 && midFrame[idx + 2] <= 5) {
          rowBlack++;
        }
      }
      lowerPixels += vw;
      if (rowBlack / vw >= 0.35) {
        boxBlackPixels += rowBlack;
      }
    }
    lowerBlackBoxRatio = lowerPixels > 0 ? Number((boxBlackPixels / lowerPixels).toFixed(4)) : 0;

    if (burstFrames >= 2) {
      const diffs = [];
      for (let f = 1; f < burstFrames; f++) {
        const o1 = (f - 1) * vFrameBytes;
        const o2 = f * vFrameBytes;
        let diffSum = 0;
        for (let i = 0; i < vFrameBytes; i++) {
          diffSum += Math.abs(vProc.stdout[o2 + i] - vProc.stdout[o1 + i]);
        }
        diffs.push(diffSum / vFrameBytes);
      }
      motionMeanDiff = Number((diffs.reduce((a, b) => a + b, 0) / diffs.length).toFixed(3));
      let stalled = 0;
      let jitSum = 0;
      for (let i = 0; i < diffs.length; i++) {
        if (diffs[i] < 0.08) stalled++;
        if (i > 0) jitSum += Math.abs(diffs[i] - diffs[i - 1]);
        if (i > 1 && (diffs[i] - diffs[i - 1]) * (diffs[i - 1] - diffs[i - 2]) < -0.15) {
          directionReversals++;
        }
      }
      stalledRatio = Number((stalled / diffs.length).toFixed(3));
      const meanJit = jitSum / Math.max(1, diffs.length - 1);
      jitterRatio = Number((meanJit / Math.max(0.25, motionMeanDiff)).toFixed(3));
      frozen = burstFrames >= 5 && motionMeanDiff < 0.12 && stalledRatio >= 0.85;
    }
  }

  // Audio window inspection (mono 16kHz signed 16-bit PCM)
  const aWinSec = Math.min(1.4, Math.max(0.4, dur * 0.5));
  const aStart = Math.max(0, Math.min(Math.max(0, dur - aWinSec), ts - aWinSec * 0.5));
  const aProc = spawnSync(
    ffmpegBin,
    [
      "-v",
      "error",
      "-ss",
      aStart.toFixed(3),
      "-t",
      aWinSec.toFixed(3),
      "-i",
      videoPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-f",
      "s16le",
      "pipe:1",
    ],
    { encoding: null, timeout: 15000, maxBuffer: 10 * 1024 * 1024 }
  );

  let audioChecked = false;
  let rmsDb = -90;
  let peakAbs = 0;
  let clipRatio = 0;
  let silenceRatio = 1;
  let maxSilenceRunSec = 0;

  if (aProc.status === 0 && Buffer.isBuffer(aProc.stdout) && aProc.stdout.length >= 640) {
    const sampleCount = Math.floor(aProc.stdout.length / 2);
    audioChecked = sampleCount >= 320;
    let sumSq = 0;
    let clipCount = 0;
    for (let i = 0; i < sampleCount; i++) {
      const s = aProc.stdout.readInt16LE(i * 2) / 32768;
      const abs = Math.abs(s);
      if (abs > peakAbs) peakAbs = abs;
      if (abs >= 0.98) clipCount++;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / sampleCount);
    rmsDb = Number((20 * Math.log10(Math.max(rms, 1e-6))).toFixed(2));
    peakAbs = Number(peakAbs.toFixed(4));
    clipRatio = Number((clipCount / sampleCount).toFixed(5));

    // 20ms frames at 16kHz -> 320 samples per frame
    const frameSamples = 320;
    const totalFrames = Math.floor(sampleCount / frameSamples);
    let silentFrames = 0;
    let curSilentRun = 0;
    let maxSilentRun = 0;
    for (let f = 0; f < totalFrames; f++) {
      let fSumSq = 0;
      const base = f * frameSamples;
      for (let k = 0; k < frameSamples; k++) {
        const s = aProc.stdout.readInt16LE((base + k) * 2) / 32768;
        fSumSq += s * s;
      }
      const fRms = Math.sqrt(fSumSq / frameSamples);
      const fDb = 20 * Math.log10(Math.max(fRms, 1e-6));
      if (fDb < -46) {
        silentFrames++;
        curSilentRun++;
        if (curSilentRun > maxSilentRun) maxSilentRun = curSilentRun;
      } else {
        curSilentRun = 0;
      }
    }
    silenceRatio = totalFrames > 0 ? Number((silentFrames / totalFrames).toFixed(3)) : 1;
    maxSilenceRunSec = Number((maxSilentRun * 0.02).toFixed(3));
  }

  const hasExpectedSpeech = Boolean(
    (sample && sample.spokenContext) ||
      (sample &&
        Number(sample.speechDurSec) > 0 &&
        Number(sample.sceneOffsetSec) >= 0.15 &&
        Number(sample.sceneOffsetSec) <= Number(sample.speechDurSec) - 0.25)
  );
  const deadAirDuringSpeech = Boolean(audioChecked && hasExpectedSpeech && rmsDb < -42 && silenceRatio > 0.75);

  return {
    ...sample,
    framePath,
    frameFile: framePath ? path.basename(framePath) : "",
    videoChecked,
    burstFrames,
    meanLuma,
    lumaStd,
    chromaGreenRatio,
    lowerBlackBoxRatio,
    motionMeanDiff,
    stalledRatio,
    jitterRatio,
    directionReversals,
    frozen,
    fingerprint,
    audioChecked,
    rmsDb,
    peakAbs,
    clipRatio,
    silenceRatio,
    maxSilenceRunSec,
    hasExpectedSpeech,
    deadAirDuringSpeech,
  };
}

/**
 * Stitch sampled frame PNGs into a single review contact sheet (best-effort).
 */
function buildQaSamplesSheet({ framePaths = [], outPng, ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN") } = {}) {
  const valid = (Array.isArray(framePaths) ? framePaths : []).filter((p) => p && fs.existsSync(p));
  if (!valid.length || !outPng) return false;
  try {
    fs.mkdirSync(path.dirname(outPng), { recursive: true });
    const cols = Math.min(3, valid.length);
    const rows = Math.ceil(valid.length / cols);
    const inputArgs = [];
    const scaleParts = [];
    const labels = [];
    for (let i = 0; i < valid.length; i++) {
      inputArgs.push("-i", valid[i]);
      scaleParts.push(
        `[${i}:v]scale=426:240:force_original_aspect_ratio=decrease,pad=426:240:(ow-iw)/2:(oh-ih)/2:color=#0b1220,setsar=1[s${i}]`
      );
      labels.push(`[s${i}]`);
    }
    const filter = [
      ...scaleParts,
      `${labels.join("")}concat=n=${valid.length}:v=1:a=0,tile=${cols}x${rows}:padding=6:color=#050811[sheet]`,
    ].join(";");
    const proc = spawnSync(
      ffmpegBin,
      ["-v", "error", "-y", ...inputArgs, "-filter_complex", filter, "-map", "[sheet]", "-frames:v", "1", outPng],
      { encoding: "utf8", timeout: 25000 }
    );
    return proc.status === 0 && fs.existsSync(outPng) && fs.statSync(outPng).size > 0;
  } catch {
    return false;
  }
}

/**
 * Run post-render random-sampling QA across the finished video.mp4.
 */
function runRandomQaSample({
  project,
  revision = "",
  sampleCount = null,
  seed = null,
  ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN"),
  extractFrames = true,
} = {}) {
  if (!project) {
    throw Object.assign(new Error("Project missing for QA sampling"), { statusCode: 404 });
  }
  const rev = String(revision || (project.latestBuild && project.latestBuild.revision) || "").trim();
  if (!rev) {
    throw Object.assign(new Error("No rendered build revision found for QA sampling"), { statusCode: 400 });
  }
  const buildDir = path.join(project.buildsDir, rev);
  const videoPath = path.join(buildDir, "video.mp4");
  if (!fs.existsSync(videoPath) || fs.statSync(videoPath).size < 1024) {
    throw Object.assign(new Error(`Rendered video.mp4 missing for revision '${rev}'`), { statusCode: 400 });
  }

  let manifest = null;
  const manifestPath = path.join(buildDir, "build.json");
  if (fs.existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch {}
  }

  const streamProbe = probeMediaStreams(videoPath, ffmpegBin);
  const durationSec =
    (manifest && Number(manifest.durationSec)) ||
    (streamProbe.checked && Math.max(streamProbe.videoDur || 0, streamProbe.audioDur || 0)) ||
    2.0;

  const timeline = manifest && Array.isArray(manifest.timeline) ? manifest.timeline : [];
  const srtCues = parseSrtFile(path.join(buildDir, "captions.srt"));

  const picked = pickRandomSampleTimestamps({
    durationSec,
    timeline,
    storyboard: project.storyboard || null,
    srtCues,
    sampleCount,
    seed,
  });

  const samplesDir = path.join(buildDir, "qa-samples");
  if (extractFrames) {
    fs.mkdirSync(samplesDir, { recursive: true });
  }

  const styleLock = (project.storyboard && project.storyboard.styleLock) || {};
  const scoobyEnforced = Boolean(styleLock.scoobyStandard === true || styleLock.storyStyle === "scooby-cozy");
  const sceneCacheDir = project.sceneCacheDir || (project.buildsDir ? path.join(path.dirname(project.buildsDir), "cache", "scene") : "");
  const tlById = new Map(timeline.map((t) => [t.sceneId, t]));
  const sceneMacroDeltaCache = new Map();
  const sceneDomCache = new Map();
  const inspected = picked.samples.map((sample) => {
    const outFramePath = extractFrames ? path.join(samplesDir, `${sample.id}.png`) : "";
    const row = inspectSampleWindow({
      videoPath,
      sample,
      durationSec,
      outFramePath,
      ffmpegBin,
    });
    const tl = sample.sceneId ? tlById.get(sample.sceneId) : null;
    if (sample.sceneId && !sceneDomCache.has(sample.sceneId)) {
      let dom = null;
      if (tl && tl.visualHash && sceneCacheDir) {
        const dp = path.join(sceneCacheDir, `${tl.visualHash}.dom.json`);
        if (fs.existsSync(dp)) {
          try {
            dom = JSON.parse(fs.readFileSync(dp, "utf8"));
          } catch {}
        }
      }
      sceneDomCache.set(sample.sceneId, dom);
    }
    row.domSummary = sample.sceneId ? sceneDomCache.get(sample.sceneId) : null;
    if (sample.sceneId && sample.sceneDurationSec >= 12 && sample.visualType === "motion-html") {
      if (!sceneMacroDeltaCache.has(sample.sceneId)) {
        const scStart = tl ? Number(tl.startSec || 0) : Math.max(0, sample.timestampSec - sample.sceneOffsetSec);
        const scDur = tl ? Number(tl.durationSec || sample.sceneDurationSec) : sample.sceneDurationSec;
        sceneMacroDeltaCache.set(
          sample.sceneId,
          measureSceneMacroDelta({ videoPath, startSec: scStart, durationSec: scDur, ffmpegBin })
        );
      }
      row.sceneProgressionDelta = sceneMacroDeltaCache.get(sample.sceneId);
    } else {
      row.sceneProgressionDelta = null;
    }
    return row;
  });

  const qaSheetPath = path.join(buildDir, "qa-samples-sheet.png");
  const hasSheet = extractFrames
    ? buildQaSamplesSheet({
        framePaths: inspected.map((s) => s.framePath).filter(Boolean),
        outPng: qaSheetPath,
        ffmpegBin,
      })
    : false;

  const findings = [];
  const addFinding = (f) => {
    findings.push({
      id: `qaf_${String(findings.length + 1).padStart(2, "0")}`,
      ...f,
    });
  };

  if (streamProbe.checked && streamProbe.hasVideo && streamProbe.hasAudio) {
    const avDrift = Math.abs((streamProbe.videoDur || 0) - (streamProbe.audioDur || 0));
    if (avDrift > 0.5) {
      addFinding({
        checkId: "qa-av-desync",
        severity: "fail",
        category: "sync",
        sampleId: inspected[0] ? inspected[0].id : "",
        sampleFrame: inspected[0] ? inspected[0].frameFile : "",
        timestampSec: 0,
        sceneId: inspected[0] ? inspected[0].sceneId : "",
        sceneOffsetSec: 0,
        message: `Audio/video stream duration mismatch (${streamProbe.videoDur}s video vs ${streamProbe.audioDur}s audio).`,
        suggestion: "Rebuild affected scenes or verify xfade/audio concat offsets.",
      });
    }
  }

  const wpmWarnedScenes = new Set();
  const paperDollFailedScenes = new Set();
  const ppChromeFailedScenes = new Set();
  for (let i = 0; i < inspected.length; i++) {
    const s = inspected[i];
    const isOutroScene = Boolean(s.sceneId && /outro/i.test(String(s.sceneId)));
    if (
      scoobyEnforced &&
      s.sceneId &&
      !isOutroScene &&
      !ppChromeFailedScenes.has(s.sceneId) &&
      s.domSummary &&
      (Number(s.domSummary.powerpointChromeCount) > 0 || Number(s.domSummary.chromeAreaPct) > 2.5)
    ) {
      ppChromeFailedScenes.add(s.sceneId);
      addFinding({
        checkId: "qa-powerpoint-chrome",
        severity: "fail",
        category: "scooby-sniff",
        sampleId: s.id,
        sampleFrame: s.frameFile,
        timestampSec: s.timestampSec,
        sceneId: s.sceneId,
        sceneOffsetSec: s.sceneOffsetSec,
        message: `Scene '${s.sceneId}' rendered PowerPoint slide headers/boxes/tickers (chromeCount=${s.domSummary.powerpointChromeCount}, area=${s.domSummary.chromeAreaPct}%); fails Scooby cozy story standard.`,
        suggestion: "Remove .header-card, .story-panel bullets, and .beat-pill tickers; show clean full-bleed animation with StageKit.stepShotCut.",
      });
    }
    if (
      s.sceneId &&
      !paperDollFailedScenes.has(s.sceneId) &&
      s.sceneDurationSec >= 12 &&
      s.visualType === "motion-html" &&
      s.sceneProgressionDelta !== null &&
      s.sceneProgressionDelta < 4.5
    ) {
      paperDollFailedScenes.add(s.sceneId);
      addFinding({
        checkId: "qa-static-paper-doll",
        severity: "fail",
        category: "silent-reversibility",
        sampleId: s.id,
        sampleFrame: s.frameFile,
        timestampSec: s.timestampSec,
        sceneId: s.sceneId,
        sceneOffsetSec: s.sceneOffsetSec,
        message: `Scene '${s.sceneId}' stayed visually stagnant from 20% to 80% (macro progression delta=${s.sceneProgressionDelta}); sprites wobbling in a static lineup fail silent-watch storytelling.`,
        suggestion: "Replace static lineup wobble with multi-beat cause-and-effect visual transitions (prop reveals, close-ups, transformations, scene cuts) readable with sound off.",
      });
    }
    if (s.videoChecked && (s.meanLuma < 8 || s.meanLuma > 248 || s.lumaStd < 3.5)) {
      addFinding({
        checkId: "qa-black-or-blank-frame",
        severity: "fail",
        category: "visual",
        sampleId: s.id,
        sampleFrame: s.frameFile,
        timestampSec: s.timestampSec,
        sceneId: s.sceneId,
        sceneOffsetSec: s.sceneOffsetSec,
        message: `Blank or blown-out frame at ${s.timestampSec.toFixed(1)}s (luma=${s.meanLuma}, contrast=${s.lumaStd}).`,
        suggestion: "Verify scene HTML/asset rendering and ensure background + actors load cleanly before capture.",
      });
    }

    if (s.videoChecked && s.chromaGreenRatio > 0.025) {
      addFinding({
        checkId: "qa-chroma-spill",
        severity: s.chromaGreenRatio > 0.06 ? "fail" : "warn",
        category: "visual",
        sampleId: s.id,
        sampleFrame: s.frameFile,
        timestampSec: s.timestampSec,
        sceneId: s.sceneId,
        sceneOffsetSec: s.sceneOffsetSec,
        message: `Unkeyed #00FF00 chroma-green spill (${(s.chromaGreenRatio * 100).toFixed(1)}% of frame) at ${s.timestampSec.toFixed(1)}s.`,
        suggestion: "Re-extract sprite with chroma-cutout.py or remove unkeyed chroma backdrop.",
      });
    }

    const celBurst = Boolean(scoobyEnforced && s.domSummary && (Number(s.domSummary.celStateTransitions) >= 4 || Number(s.domSummary.shotCutCount) >= 2));
    if (s.videoChecked && s.frozen && (!celBurst || (s.stalledRatio >= 0.94 && s.motionMeanDiff < 0.08))) {
      const sev = s.visualType === "motion-html" || s.hasExpectedSpeech ? "fail" : "warn";
      addFinding({
        checkId: "qa-frozen-frame",
        severity: sev,
        category: "motion",
        sampleId: s.id,
        sampleFrame: s.frameFile,
        timestampSec: s.timestampSec,
        sceneId: s.sceneId,
        sceneOffsetSec: s.sceneOffsetSec,
        message: `Frozen visual burst (${s.burstFrames} frames, motion=${s.motionMeanDiff}) at ${s.timestampSec.toFixed(1)}s in '${s.sceneId || "video"}'.`,
        suggestion: "Add living StageKit motion, camera beats, or pose swaps so frames visibly animate.",
      });
    }

    if (s.videoChecked && project.storyboard && project.storyboard.captions && project.storyboard.captions.burnIn && s.lowerBlackBoxRatio >= 0.08) {
      addFinding({
        checkId: "qa-subtitle-black-box-blowout",
        severity: "fail",
        category: "visual",
        sampleId: s.id,
        sampleFrame: s.frameFile,
        timestampSec: s.timestampSec,
        sceneId: s.sceneId,
        sceneOffsetSec: s.sceneOffsetSec,
        message: `Massive opaque black subtitle box covers ${(s.lowerBlackBoxRatio * 100).toFixed(1)}% of lower frame at ${s.timestampSec.toFixed(1)}s.`,
        suggestion: "Burn PlayRes-locked captions.ass with BorderStyle=1 outlined text and short 2-4 word cues via subtitle-engine.js.",
      });
    }

    if (s.videoChecked && s.jitterRatio > 1.35 && s.directionReversals >= 4 && s.motionMeanDiff > 1.2) {
      addFinding({
        checkId: "qa-motion-jitter",
        severity: s.jitterRatio > 1.8 && s.directionReversals >= 6 ? "fail" : "warn",
        category: "motion",
        sampleId: s.id,
        sampleFrame: s.frameFile,
        timestampSec: s.timestampSec,
        sceneId: s.sceneId,
        sceneOffsetSec: s.sceneOffsetSec,
        message: `High motion jitter/oscillation (jitter=${s.jitterRatio}, reversals=${s.directionReversals}) at ${s.timestampSec.toFixed(1)}s.`,
        suggestion: "Replace raw voice-envelope transform jitter with eased StageKit.stepCameraBeats.",
      });
    }

    if (i > 0) {
      const prev = inspected[i - 1];
      const gap = s.timestampSec - prev.timestampSec;
      const fpDiff = fingerprintDiff(prev.fingerprint, s.fingerprint);
      if (s.sceneId && prev.sceneId === s.sceneId && gap >= 6.5 && fpDiff !== null && fpDiff < 1.8) {
        addFinding({
          checkId: "qa-visual-stagnation",
          severity: gap >= 10 ? "fail" : "warn",
          category: "pacing",
          sampleId: s.id,
          sampleFrame: s.frameFile,
          timestampSec: s.timestampSec,
          sceneId: s.sceneId,
          sceneOffsetSec: s.sceneOffsetSec,
          message: `Visual scene '${s.sceneId}' stayed virtually unchanged for ${gap.toFixed(1)}s (frame delta=${fpDiff}).`,
          suggestion: "Inject a 4-6s visual pattern interrupt (camera beat, pose swap, or prop reveal).",
        });
      }
    }

    if (s.audioChecked && (s.deadAirDuringSpeech || (s.hasExpectedSpeech && s.maxSilenceRunSec >= 0.85))) {
      addFinding({
        checkId: "qa-dead-air",
        severity: "fail",
        category: "audio",
        sampleId: s.id,
        sampleFrame: s.frameFile,
        timestampSec: s.timestampSec,
        sceneId: s.sceneId,
        sceneOffsetSec: s.sceneOffsetSec,
        message: `Dead air / missing speech at ${s.timestampSec.toFixed(1)}s (rms=${s.rmsDb} dB, maxSilence=${s.maxSilenceRunSec}s) despite expected narration.`,
        suggestion: "Re-roll voice take or inspect TTS synthesis/alignment for this scene.",
      });
    }

    if (s.audioChecked && s.clipRatio > 0.005) {
      addFinding({
        checkId: "qa-audio-clipping",
        severity: s.clipRatio > 0.02 ? "fail" : "warn",
        category: "audio",
        sampleId: s.id,
        sampleFrame: s.frameFile,
        timestampSec: s.timestampSec,
        sceneId: s.sceneId,
        sceneOffsetSec: s.sceneOffsetSec,
        message: `Audio clipping detected (${(s.clipRatio * 100).toFixed(2)}% clipped samples) at ${s.timestampSec.toFixed(1)}s.`,
        suggestion: "Lower voice/music gain or re-roll scene voice take.",
      });
    }

    if (s.sceneId && !wpmWarnedScenes.has(s.sceneId) && s.sceneDurationSec >= 4 && s.sceneWpm > 0 && (s.sceneWpm < 105 || s.sceneWpm > 205)) {
      wpmWarnedScenes.add(s.sceneId);
      addFinding({
        checkId: "qa-pacing-wpm",
        severity: "warn",
        category: "pacing",
        sampleId: s.id,
        sampleFrame: s.frameFile,
        timestampSec: s.timestampSec,
        sceneId: s.sceneId,
        sceneOffsetSec: s.sceneOffsetSec,
        message: `Scene '${s.sceneId}' narration pacing is ${s.sceneWpm} WPM (target ~140-160 WPM).`,
        suggestion: "Tighten script wording or adjust scene voice speed toward 140-160 WPM.",
      });
    }
  }

  const failCount = findings.filter((f) => f.severity === "fail").length;
  const warnCount = findings.filter((f) => f.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - failCount * 18 - warnCount * 6));
  const grade =
    score >= 90 && failCount === 0
      ? "A"
      : score >= 80 && failCount === 0
        ? "B"
        : score >= 68
          ? "C"
          : score >= 50
            ? "D"
            : "F";
  const passed = failCount === 0 && score >= 75;
  const verdict = failCount > 0 ? "fail" : score < 80 ? "needs-revision" : "pass";

  const serializedSamples = inspected.map((s) => {
    const { fingerprint: _fp, ...rest } = s;
    return rest;
  });

  const report = {
    ok: true,
    projectId: project.id,
    revision: rev,
    seed: picked.seed,
    durationSec: Number(durationSec.toFixed(2)),
    sampleCount: serializedSamples.length,
    passed,
    verdict,
    score,
    grade,
    failCount,
    warnCount,
    streamProbe,
    samplesSheetPath: hasSheet ? qaSheetPath : "",
    samplesDir: extractFrames ? samplesDir : "",
    samples: serializedSamples,
    findings,
    pipedFeedbackIds: [],
    sampledAt: new Date().toISOString(),
  };

  fs.writeFileSync(path.join(buildDir, "qa-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  return report;
}

/**
 * Automatically pipe QA findings into Video Studio's timestamped Watch Feedback Queue,
 * deduplicating against open QA notes already queued for the same revision/timestamp/check.
 */
function pipeQaFindingsToFeedback({ store, projectId, qaReport, includeWarnings = false } = {}) {
  if (!store || !projectId || !qaReport) {
    return { pipedNotes: [], skippedDuplicates: 0 };
  }
  const findings = Array.isArray(qaReport.findings) ? qaReport.findings : [];
  const selected = findings.filter((f) => f && (f.severity === "fail" || (includeWarnings && f.severity === "warn")));
  if (!selected.length) {
    return { pipedNotes: [], skippedDuplicates: 0 };
  }

  const proj = store.getProject(projectId);
  const existingOpen = (proj && Array.isArray(proj.feedback) ? proj.feedback : []).filter((n) => n && n.status === "open");

  const pipedNotes = [];
  let skippedDuplicates = 0;

  for (const f of selected) {
    const qaKey = `${qaReport.revision}:${f.id}`;
    const isDup = existingOpen.some(
      (n) =>
        n.qaKey === qaKey ||
        (n.source === "qa-agent" &&
          n.checkId === f.checkId &&
          String(n.sceneId || "") === String(f.sceneId || "") &&
          Math.abs(Number(n.timestampSec || 0) - Number(f.timestampSec || 0)) < 1.5)
    );
    if (isDup) {
      skippedDuplicates++;
      continue;
    }

    const sevLabel = String(f.severity || "warn").toUpperCase();
    const catLabel = String(f.category || "qa");
    const text = `[QA ${sevLabel} · ${catLabel}] ${f.message}${f.suggestion ? ` Fix: ${f.suggestion}` : ""}`;
    const note = store.addFeedback(projectId, {
      timestampSec: f.timestampSec || 0,
      sceneId: f.sceneId || "",
      sceneOffsetSec: f.sceneOffsetSec || 0,
      text,
      source: "qa-agent",
      severity: f.severity || "warn",
      category: f.category || "qa",
      checkId: f.checkId || "",
      revision: qaReport.revision || "",
      sampleId: f.sampleId || "",
      sampleFrame: f.sampleFrame || "",
      qaKey,
    });
    pipedNotes.push(note);
    existingOpen.push(note);
  }

  if (pipedNotes.length > 0) {
    qaReport.pipedFeedbackIds = [...new Set([...(qaReport.pipedFeedbackIds || []), ...pipedNotes.map((n) => n.id)])];
    if (proj && proj.buildsDir && qaReport.revision) {
      const reportPath = path.join(proj.buildsDir, qaReport.revision, "qa-report.json");
      if (fs.existsSync(path.dirname(reportPath))) {
        fs.writeFileSync(reportPath, JSON.stringify(qaReport, null, 2) + "\n", "utf8");
      }
    }
  }

  return { pipedNotes, skippedDuplicates };
}

/**
 * Record the multimodal AGY QA agent's verdict onto builds/<rev>/qa-report.json.
 */
function recordAgentQaVerdict({
  project,
  revision = "",
  verdict = "pass",
  summary = "",
  checkedSamples = 0,
  issuesFound = 0,
} = {}) {
  if (!project) {
    throw Object.assign(new Error("Project missing for QA verdict"), { statusCode: 404 });
  }
  const rev = String(revision || (project.latestBuild && project.latestBuild.revision) || "").trim();
  if (!rev) {
    throw Object.assign(new Error("No build revision specified for QA verdict"), { statusCode: 400 });
  }
  const buildDir = path.join(project.buildsDir, rev);
  if (!fs.existsSync(buildDir)) {
    throw Object.assign(new Error(`Build directory missing for revision '${rev}'`), { statusCode: 404 });
  }

  const reportPath = path.join(buildDir, "qa-report.json");
  let report = null;
  if (fs.existsSync(reportPath)) {
    try {
      report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    } catch {}
  }
  if (!report || typeof report !== "object") {
    report = {
      ok: true,
      projectId: project.id,
      revision: rev,
      seed: null,
      sampleCount: 0,
      passed: true,
      verdict: "pass",
      score: 100,
      grade: "A",
      failCount: 0,
      warnCount: 0,
      samples: [],
      findings: [],
      pipedFeedbackIds: [],
      sampledAt: new Date().toISOString(),
    };
  }

  const normVerdict = ["pass", "needs-revision", "fail"].includes(String(verdict || "").trim().toLowerCase())
    ? String(verdict).trim().toLowerCase()
    : "needs-revision";

  report.agentReview = {
    verdict: normVerdict,
    summary: String(summary || "").trim(),
    checkedSamples: Number(checkedSamples) || 0,
    issuesFound: Number(issuesFound) || 0,
    reviewedAt: new Date().toISOString(),
  };

  if (normVerdict === "fail") {
    report.verdict = "fail";
    report.passed = false;
  } else if (normVerdict === "needs-revision" && report.verdict === "pass") {
    report.verdict = "needs-revision";
    report.passed = false;
  }

  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  return report;
}

module.exports = {
  createSeededRng,
  pickRandomSampleTimestamps,
  inspectSampleWindow,
  buildQaSamplesSheet,
  runRandomQaSample,
  pipeQaFindingsToFeedback,
  recordAgentQaVerdict,
};
