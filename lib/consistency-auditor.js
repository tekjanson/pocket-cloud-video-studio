"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { normalizeEmotion, parseVoiceScript, stripVoiceMarkup } = require("./voice-markup");
const { findBin } = require("./voice-client");

const STOP_WORDS = new Set([
  "about", "across", "after", "again", "against", "almost", "alone", "along", "already", "also",
  "always", "among", "another", "around", "because", "before", "being", "below", "between", "both",
  "could", "does", "doing", "done", "down", "during", "each", "either", "enough", "even", "every",
  "first", "from", "gets", "going", "have", "having", "here", "instead", "into", "just", "keep",
  "keeps", "keeping", "like", "little", "made", "make", "makes", "many", "more", "most", "much",
  "need", "never", "once", "only", "other", "over", "own", "paying", "really", "right", "same",
  "runs", "running", "should", "since", "some", "still", "such", "than", "that", "their", "them",
  "then", "there", "these", "they", "thing", "things", "this", "those", "through", "turns", "turning",
  "under", "until", "very", "wait", "want", "watching", "what", "when", "where", "which", "while",
  "will", "with", "without", "would", "your", "yourself",
]);

function extractKeywords(text) {
  const words = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  return Array.from(new Set(words));
}

function collectVisualDescriptors(visual = {}, storyBeat = null) {
  const bag = [];
  const pushStr = (s) => {
    if (typeof s === "string" && s.trim()) bag.push(s);
  };
  if (storyBeat && storyBeat.visualSubject) pushStr(storyBeat.visualSubject);
  if (storyBeat && Array.isArray(storyBeat.keyTerms)) storyBeat.keyTerms.forEach(pushStr);

  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    pushStr(v.title);
    pushStr(v.subtitle);
    pushStr(v.kicker);
    pushStr(v.label);
    pushStr(v.body);
    pushStr(v.src);
    pushStr(v.image);
    pushStr(v.url);
    pushStr(v.preset);
    pushStr(v.bgImage);
    if (Array.isArray(v.items)) v.items.forEach((it) => pushStr(typeof it === "string" ? it : `${it.title || ""} ${it.text || ""}`));
    if (Array.isArray(v.nodes)) v.nodes.forEach((n) => pushStr(typeof n === "string" ? n : `${n.label || ""} ${n.sub || ""}`));
    if (Array.isArray(v.steps)) v.steps.forEach((st) => pushStr(st && st.label));
    if (Array.isArray(v.shots)) v.shots.forEach((sh) => walk(sh && sh.visual));
  };
  walk(visual);
  return extractKeywords(bag.join(" "));
}

function collectVisualTypes(visual = {}) {
  if (!visual || typeof visual !== "object") return [];
  if (visual.type === "broll-sequence" && Array.isArray(visual.shots)) {
    return ["broll-sequence", ...visual.shots.flatMap((sh) => collectVisualTypes(sh && sh.visual))];
  }
  return visual.type ? [visual.type] : [];
}

function estimateAppStageStepSec(visual = {}) {
  const steps = Array.isArray(visual.steps) ? visual.steps : [];
  let ms = 0;
  for (const st of steps) {
    if (!st || typeof st !== "object") continue;
    if (st.action === "wait") ms += Number(st.ms) || 1000;
    else if (st.action === "callout") ms += Number(st.durationMs) || 2000;
    else if (st.action === "zoom") ms += (Number(st.durationMs) || 850) + (Number(st.waitMs) || 900);
    else if (st.action === "click") ms += 640 + (Number(st.waitMs) || 900);
    else if (st.action === "highlight") ms += (Number(st.durationMs) || 1400) + (Number(st.waitMs) || 300);
    else ms += (Number(st.durationMs) || 1000) + (Number(st.waitMs) || 400);
  }
  return Number((ms / 1000).toFixed(2));
}

/**
 * Validate storyboard-level voice continuity, story-to-emotion intent, story-to-visual topical alignment,
 * visual style lock adherence, and app-stage step pacing.
 */
function auditStoryboard(storyboard = {}) {
  const sb = storyboard && typeof storyboard === "object" ? storyboard : {};
  const scenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter((s) => s && !s.skipped);
  const voiceLock = sb.voiceLock && typeof sb.voiceLock === "object" ? sb.voiceLock : {
    enforce: true,
    maxExagDelta: 0.28,
    maxSpeedDelta: 0.06,
    maxEmotionChangesPerScene: 2,
    allowPitchShift: false,
  };
  const styleLock = sb.styleLock && typeof sb.styleLock === "object" ? sb.styleLock : null;
  const checks = [];
  const sceneReports = [];

  if (styleLock && sb.thumbnail && sb.thumbnail.bgSceneId && !sb.thumbnail.bgImage) {
    checks.push({
      id: "thumb-clean-bg",
      scope: "global",
      severity: "warn",
      category: "visual-style-lock",
      message: "Thumbnail uses bgSceneId instead of a textless bgImage; risk of HUD text overlap behind title.",
    });
  }

  let prevSceneVisualType = null;
  let visualTypeSwitches = 0;

  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    const baseEmo = sc.emotion || (sb.voice && sb.voice.emotion) || "neutral";
    const parsed = parseVoiceScript(sc.narration, { emotion: baseEmo, speed: sc.speed });
    const cleanText = parsed.cleanText;
    const segments = parsed.segments;
    const speechSegs = segments.filter((s) => s.kind === "speech");

    // 1. Voice chunk continuity inside scene
    let emotionChanges = 0;
    let maxExagJump = 0;
    let maxSpeedJump = 0;
    let unpausedSwitches = 0;
    let disallowedPitchCount = 0;
    const sceneEmotions = [];

    for (let k = 0; k < segments.length; k++) {
      const seg = segments[k];
      if (seg.kind !== "speech") continue;
      if (!sceneEmotions.includes(seg.emotion)) sceneEmotions.push(seg.emotion);
      if (!voiceLock.allowPitchShift && Math.abs(seg.pitchSemitones || 0) > 0.05) {
        disallowedPitchCount++;
      }
    }

    for (let k = 1; k < speechSegs.length; k++) {
      const a = speechSegs[k - 1];
      const b = speechSegs[k];
      if (a.emotion !== b.emotion) emotionChanges++;
      maxExagJump = Math.max(maxExagJump, Math.abs(b.exaggeration - a.exaggeration));
      maxSpeedJump = Math.max(maxSpeedJump, Math.abs(b.speed - a.speed));
    }

    for (let k = 1; k < segments.length; k++) {
      if (segments[k - 1].kind === "speech" && segments[k].kind === "speech" && segments[k - 1].emotion !== segments[k].emotion) {
        unpausedSwitches++;
      }
    }

    const maxAllowedChanges = Number(voiceLock.maxEmotionChangesPerScene || 2);
    if (emotionChanges > maxAllowedChanges) {
      checks.push({
        id: `voice-changes-${sc.id}`,
        scope: sc.id,
        severity: "warn",
        category: "voice-chunk-continuity",
        message: `Scene '${sc.id}' has ${emotionChanges} mid-scene emotion shifts (limit ${maxAllowedChanges}); split or smooth beats.`,
      });
    }
    const exagLimit = Number(voiceLock.maxExagDelta || 0.28);
    if (maxExagJump > exagLimit + 0.02) {
      checks.push({
        id: `voice-exag-${sc.id}`,
        scope: sc.id,
        severity: voiceLock.enforce === false ? "warn" : "fail",
        category: "voice-chunk-continuity",
        message: `Scene '${sc.id}' exaggeration jumps Δ${maxExagJump.toFixed(2)} between chunks (limit ${exagLimit.toFixed(2)}).`,
      });
    }
    const speedLimit = Number(voiceLock.maxSpeedDelta || 0.06);
    if (maxSpeedJump > speedLimit + 0.01) {
      checks.push({
        id: `voice-speed-${sc.id}`,
        scope: sc.id,
        severity: voiceLock.enforce === false ? "warn" : "fail",
        category: "voice-chunk-continuity",
        message: `Scene '${sc.id}' speed jumps Δ${maxSpeedJump.toFixed(2)}x between chunks (limit ${speedLimit.toFixed(2)}x).`,
      });
    }
    if (unpausedSwitches > 0 && voiceLock.enforce === false) {
      checks.push({
        id: `voice-pause-${sc.id}`,
        scope: sc.id,
        severity: "warn",
        category: "voice-chunk-continuity",
        message: `Scene '${sc.id}' switches emotion mid-speech without a [pause].`,
      });
    }
    if (disallowedPitchCount > 0 && !voiceLock.allowPitchShift) {
      checks.push({
        id: `voice-pitch-${sc.id}`,
        scope: sc.id,
        severity: "fail",
        category: "voice-chunk-continuity",
        message: `Scene '${sc.id}' uses manual [pitch ...] shift while voiceLock.allowPitchShift is false (warps vocal identity).`,
      });
    }

    // 2. Story-to-emotion alignment
    const sbBeat = sc.storyBeat && typeof sc.storyBeat === "object" ? sc.storyBeat : null;
    if (sbBeat) {
      if (sbBeat.intent === "problem" && (sceneEmotions.includes("hype") || sceneEmotions.includes("excited"))) {
        checks.push({
          id: `mood-intent-${sc.id}`,
          scope: sc.id,
          severity: "fail",
          category: "emotion-story-alignment",
          message: `Scene '${sc.id}' has 'problem' beat intent paired with hype/excited delivery.`,
        });
      }
      if ((sbBeat.intent === "payoff" || sbBeat.intent === "cta") && sceneEmotions.includes("sad")) {
        checks.push({
          id: `mood-intent-${sc.id}`,
          scope: sc.id,
          severity: "fail",
          category: "emotion-story-alignment",
          message: `Scene '${sc.id}' has '${sbBeat.intent}' beat intent paired with 'sad' delivery.`,
        });
      }
      if (sbBeat.expectedMood) {
        const normExp = normalizeEmotion(sbBeat.expectedMood);
        if (normExp && !sceneEmotions.includes(normExp)) {
          checks.push({
            id: `mood-expected-${sc.id}`,
            scope: sc.id,
            severity: "warn",
            category: "emotion-story-alignment",
            message: `Scene '${sc.id}' storyBeat expects mood '${normExp}' but script uses [${sceneEmotions.join(", ")}].`,
          });
        }
      }
    }

    // 3. Story-to-visual topical alignment (compare spoken narration against ACTUAL visual descriptors, not just declared visualSubject)
    const spokenKeys = extractKeywords(`${cleanText} ${sc.chapter || ""}`);
    const actualVisualKeys = collectVisualDescriptors(sc.visual, null);
    const beatKeys = extractKeywords(`${(sbBeat && sbBeat.visualSubject) || ""} ${(sbBeat && Array.isArray(sbBeat.keyTerms) ? sbBeat.keyTerms.join(" ") : "")}`);
    const visSet = new Set(actualVisualKeys);
    const overlapKeys = spokenKeys.filter((k) => visSet.has(k) || actualVisualKeys.some((vk) => vk.includes(k) || k.includes(vk)));
    const overlapRatio = spokenKeys.length ? overlapKeys.length / Math.min(spokenKeys.length, 6) : 1;

    if (styleLock && (!sbBeat || !sbBeat.visualSubject)) {
      checks.push({
        id: `beat-subject-${sc.id}`,
        scope: sc.id,
        severity: "warn",
        category: "story-visual-alignment",
        message: `Scene '${sc.id}' is missing storyBeat.visualSubject declaration under styleLock.`,
      });
    }
    if (spokenKeys.length >= 3 && actualVisualKeys.length >= 1 && overlapKeys.length === 0) {
      checks.push({
        id: `story-visual-${sc.id}`,
        scope: sc.id,
        severity: "fail",
        category: "story-visual-alignment",
        message: `Scene '${sc.id}' spoken topic (${spokenKeys.slice(0, 4).join(", ")}) has zero topical match in rendered visual descriptors (${actualVisualKeys.slice(0, 4).join(", ")}).`,
      });
    } else if (spokenKeys.length >= 4 && overlapRatio < 0.16) {
      checks.push({
        id: `story-visual-low-${sc.id}`,
        scope: sc.id,
        severity: "warn",
        category: "story-visual-alignment",
        message: `Scene '${sc.id}' has weak story-to-visual keyword alignment (${overlapKeys.length}/${spokenKeys.length}).`,
      });
    }
    if (beatKeys.length >= 2 && actualVisualKeys.length >= 1 && !beatKeys.some((bk) => visSet.has(bk) || actualVisualKeys.some((vk) => vk.includes(bk) || bk.includes(vk)))) {
      checks.push({
        id: `beat-visual-drift-${sc.id}`,
        scope: sc.id,
        severity: "warn",
        category: "story-visual-alignment",
        message: `Scene '${sc.id}' visual does not reflect declared storyBeat.visualSubject (${sbBeat.visualSubject}).`,
      });
    }

    // 4. Visual style lock
    const vTypes = collectVisualTypes(sc.visual);
    if (styleLock && Array.isArray(styleLock.allowedVisualTypes) && styleLock.allowedVisualTypes.length) {
      const badTypes = vTypes.filter((t) => !styleLock.allowedVisualTypes.includes(t));
      if (badTypes.length) {
        checks.push({
          id: `style-type-${sc.id}`,
          scope: sc.id,
          severity: "fail",
          category: "visual-style-lock",
          message: `Scene '${sc.id}' uses visual type '${badTypes.join(", ")}' outside styleLock [${styleLock.allowedVisualTypes.join(", ")}].`,
        });
      }
    }
    const rootType = sc.visual && sc.visual.type ? sc.visual.type : "motion-html";
    if (prevSceneVisualType && prevSceneVisualType !== rootType) visualTypeSwitches++;
    prevSceneVisualType = rootType;

    // 5. App-stage timing budget
    if (rootType === "app-stage") {
      const wordsCount = cleanText.split(/\s+/).filter(Boolean).length;
      const estSpeechSec = Math.max(2.0, wordsCount / 2.6);
      const stepSec = estimateAppStageStepSec(sc.visual);
      if (stepSec > estSpeechSec + 3.0) {
        checks.push({
          id: `timing-app-${sc.id}`,
          scope: sc.id,
          severity: "warn",
          category: "beat-timing-budget",
          message: `Scene '${sc.id}' app-stage steps sum to ${stepSec}s vs ~${estSpeechSec.toFixed(1)}s speech; steps may get cut off.`,
        });
      }
    }

    sceneReports.push({
      sceneId: sc.id,
      visualType: rootType,
      emotions: sceneEmotions,
      cleanText,
      overlapCount: overlapKeys.length,
      overlapRatio: Number(overlapRatio.toFixed(2)),
    });
  }

  if (scenes.length >= 4 && visualTypeSwitches >= scenes.length - 1 && styleLock) {
    checks.push({
      id: "style-whiplash",
      scope: "global",
      severity: "warn",
      category: "visual-style-lock",
      message: `Visual style switches on ${visualTypeSwitches}/${scenes.length - 1} scene boundaries; group consecutive beats cleanly.`,
    });
  }

  const failCount = checks.filter((c) => c.severity === "fail").length;
  const warnCount = checks.filter((c) => c.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - failCount * 16 - warnCount * 6));
  return {
    passed: failCount === 0 && score >= 80,
    score,
    failCount,
    warnCount,
    checks,
    sceneReports,
  };
}

/**
 * Pure-JS 16-bit PCM WAV reader + fast DSP analyzer (~8kHz downsampled).
 * Returns loudness (median RMS dBFS + half delta), median F0 pitch Hz, intra-scene half F0 delta,
 * pitch span in semitones, and zero-crossing rate.
 */
function analyzeWavSignals(wavPath) {
  const buf = fs.readFileSync(wavPath);
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF") {
    throw new Error(`Invalid WAV file: ${wavPath}`);
  }
  let pos = 12;
  let sampleRate = 24000;
  let channels = 1;
  let bitsPerSample = 16;
  let dataStart = 44;
  let dataSize = buf.length - 44;

  while (pos + 8 <= buf.length) {
    const id = buf.toString("ascii", pos, pos + 4);
    const sz = buf.readUInt32LE(pos + 4);
    if (id === "fmt " && pos + 24 <= buf.length) {
      channels = buf.readUInt16LE(pos + 10) || 1;
      sampleRate = buf.readUInt32LE(pos + 12) || 24000;
      bitsPerSample = buf.readUInt16LE(pos + 22) || 16;
    } else if (id === "data") {
      dataStart = pos + 8;
      dataSize = Math.min(sz, buf.length - dataStart);
      break;
    }
    pos += 8 + sz + (sz % 2);
  }

  if (bitsPerSample !== 16) {
    throw new Error(`Unsupported WAV bit depth ${bitsPerSample}`);
  }

  const totalFrames = Math.floor(dataSize / (channels * 2));
  const durationSec = Number((totalFrames / sampleRate).toFixed(3));
  const stride = Math.max(1, Math.round(sampleRate / 8000));
  const srEff = sampleRate / stride;
  const dsLen = Math.floor(totalFrames / stride);
  const samples = new Float32Array(dsLen);

  for (let i = 0; i < dsLen; i++) {
    const frameOff = dataStart + i * stride * channels * 2;
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      sum += buf.readInt16LE(frameOff + ch * 2) / 32768.0;
    }
    samples[i] = sum / channels;
  }

  const win = Math.max(64, Math.round(srEff * 0.036));
  const hop = Math.max(32, Math.round(srEff * 0.018));
  const minLag = Math.max(4, Math.floor(srEff / 280));
  const maxLag = Math.min(win - 2, Math.ceil(srEff / 75));

  const rmsDbAll = [];
  const f0All = [];
  const zcrAll = [];
  const f0FirstHalf = [];
  const f0SecondHalf = [];
  const dbFirstHalf = [];
  const dbSecondHalf = [];
  const midIdx = Math.floor(dsLen / 2);

  for (let start = 0; start + win <= dsLen; start += hop) {
    let e0 = 0;
    let zc = 0;
    for (let k = 0; k < win; k++) {
      const v = samples[start + k];
      e0 += v * v;
      if (k > 0 && (samples[start + k - 1] >= 0) !== (v >= 0)) zc++;
    }
    const rms = Math.sqrt(e0 / win);
    if (rms < 0.018) continue;

    const db = 20 * Math.log10(Math.max(rms, 1e-6));
    const zcrHz = (zc / win) * srEff;
    rmsDbAll.push(db);
    zcrAll.push(zcrHz);
    if (start < midIdx) dbFirstHalf.push(db);
    else dbSecondHalf.push(db);

    // Zero-mean autocorrelation for F0
    let mean = 0;
    for (let k = 0; k < win; k++) mean += samples[start + k];
    mean /= win;
    let varE = 0;
    for (let k = 0; k < win; k++) {
      const d = samples[start + k] - mean;
      varE += d * d;
    }
    if (varE <= 1e-9) continue;

    let bestLag = 0;
    let bestR = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let c = 0;
      const limit = win - lag;
      for (let k = 0; k < limit; k++) {
        c += (samples[start + k] - mean) * (samples[start + k + lag] - mean);
      }
      const r = c / varE;
      if (r > bestR) {
        bestR = r;
        bestLag = lag;
      }
    }
    if (bestR > 0.55 && bestLag > 0) {
      const f0 = srEff / bestLag;
      f0All.push(f0);
      if (start < midIdx) f0FirstHalf.push(f0);
      else f0SecondHalf.push(f0);
    }
  }

  const median = (arr, fb = 0) => {
    if (!arr.length) return fb;
    const s = arr.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };

  const f0Sorted = f0All.slice().sort((a, b) => a - b);
  const medF0 = median(f0Sorted, 0);
  const p10 = f0Sorted.length >= 6 ? f0Sorted[Math.floor(f0Sorted.length * 0.1)] : medF0;
  const p90 = f0Sorted.length >= 6 ? f0Sorted[Math.floor(f0Sorted.length * 0.9)] : medF0;
  const f0SpanSt = p10 > 0 && p90 > 0 ? Number((12 * Math.log2(p90 / p10)).toFixed(2)) : 0;

  const m1F0 = median(f0FirstHalf, medF0);
  const m2F0 = median(f0SecondHalf, medF0);
  const halfF0DeltaSt = m1F0 > 0 && m2F0 > 0 ? Number((12 * Math.log2(m2F0 / m1F0)).toFixed(2)) : 0;

  const medDb = Number(median(rmsDbAll, -60).toFixed(2));
  const halfRmsDeltaDb = dbFirstHalf.length && dbSecondHalf.length
    ? Number((median(dbSecondHalf, medDb) - median(dbFirstHalf, medDb)).toFixed(2))
    : 0;

  return {
    durationSec,
    voicedFrames: rmsDbAll.length,
    medianRmsDb: medDb,
    halfRmsDeltaDb,
    medianF0Hz: Number(medF0.toFixed(1)),
    halfF0DeltaSt,
    f0SpanSt,
    medianZcrHz: Math.round(median(zcrAll, 0)),
  };
}

function parseSrtTimeSec(ts) {
  const m = String(ts || "").trim().match(/^(\d+):(\d+):(\d+)[,.](\d+)$/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

function parseSrtFile(srtPath) {
  if (!srtPath || !fs.existsSync(srtPath)) return [];
  const raw = fs.readFileSync(srtPath, "utf8");
  const blocks = raw.trim().split(/\r?\n\r?\n+/);
  const out = [];
  for (const b of blocks) {
    const lines = b.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const timeLineIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIdx < 0) continue;
    const [a, c] = lines[timeLineIdx].split("-->").map((x) => x.trim());
    const text = lines.slice(timeLineIdx + 1).join(" ").trim();
    out.push({ start: parseSrtTimeSec(a), end: parseSrtTimeSec(c), text });
  }
  return out;
}

function normalizeAsrWords(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/\bg\s*p\s*u\b/g, "gpu")
    .replace(/\ba\s*g\s*y\b/g, "agy")
    .replace(/\bthree\.?js\b|\b3\s*js\b/g, "threejs")
    .replace(/\bway\s*-?\s*mark\b/g, "waymark")
    .replace(/\bpocket\s*cloud\.local\b/g, "pocket cloud local")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

function auditTranscriptFidelity(cleanNarration, startSec, endSec, srtCues = []) {
  if (!srtCues.length) return { checked: false, recall: 1.0, missing: [] };
  const cuesInWin = srtCues.filter((c) => c.end > startSec + 0.08 && c.start < endSec - 0.08);
  const asrWords = normalizeAsrWords(cuesInWin.map((c) => c.text).join(" "));
  const asrJoined = asrWords.join(" ");
  const expWords = normalizeAsrWords(cleanNarration);
  if (!expWords.length) return { checked: false, recall: 1.0, missing: [] };

  let hits = 0;
  const missing = [];
  for (const w of expWords) {
    if (asrWords.includes(w) || asrJoined.includes(w.slice(0, Math.max(4, w.length - 1)))) {
      hits++;
    } else {
      missing.push(w);
    }
  }
  return {
    checked: true,
    recall: Number((hits / expWords.length).toFixed(2)),
    missing: missing.slice(0, 6),
  };
}

function analyzeSceneFrames({ videoPath, startSec, durationSec, ffmpegBin }) {
  if (!videoPath || !fs.existsSync(videoPath) || durationSec < 0.4) {
    return { checked: false, meanLuma: 0, motionDelta: 0 };
  }
  const w = 128;
  const h = 72;
  const frameBytes = w * h * 3;
  const times = [0.22, 0.5, 0.78].map((r) => Math.max(0.05, Number(startSec || 0) + durationSec * r));
  const frames = [];

  for (const ts of times) {
    const proc = spawnSync(
      ffmpegBin,
      ["-v", "error", "-ss", ts.toFixed(3), "-i", videoPath, "-frames:v", "1", "-vf", `scale=${w}:${h}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      { encoding: null, timeout: 15000 }
    );
    if (proc.status === 0 && Buffer.isBuffer(proc.stdout) && proc.stdout.length >= frameBytes) {
      frames.push(proc.stdout.subarray(0, frameBytes));
    }
  }

  if (!frames.length) return { checked: false, meanLuma: 0, motionDelta: 0 };
  let totalLuma = 0;
  for (const buf of frames) {
    let fSum = 0;
    for (let i = 0; i < frameBytes; i += 3) {
      fSum += 0.299 * buf[i] + 0.587 * buf[i + 1] + 0.114 * buf[i + 2];
    }
    totalLuma += fSum / (w * h);
  }
  const meanLuma = Number((totalLuma / frames.length).toFixed(1));

  let motionSum = 0;
  let pairs = 0;
  for (let p = 1; p < frames.length; p++) {
    const a = frames[p - 1];
    const b = frames[p];
    let d = 0;
    for (let i = 0; i < frameBytes; i++) d += Math.abs(a[i] - b[i]);
    motionSum += d / frameBytes;
    pairs++;
  }
  const motionDelta = pairs ? Number((motionSum / pairs).toFixed(2)) : 0;
  return { checked: true, meanLuma, motionDelta };
}

/**
 * Run full post-render audio + story + ASR + visual consistency audit on a built revision.
 */
function auditBuild({ project, revision = "", ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN"), skipVisualFrames = false } = {}) {
  if (!project || !project.storyboard) {
    throw Object.assign(new Error("Project or storyboard missing for audit"), { statusCode: 404 });
  }
  const sb = project.storyboard;
  const rev = revision || (project.latestBuild && project.latestBuild.revision) || "";
  const buildDir = rev ? path.join(project.buildsDir, rev) : "";
  const manifestPath = buildDir ? path.join(buildDir, "build.json") : "";
  const manifest = manifestPath && fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
    : null;

  const sbResult = auditStoryboard(sb);
  const checks = [...sbResult.checks];
  const voiceLock = sb.voiceLock && typeof sb.voiceLock === "object" ? sb.voiceLock : {
    maxF0DriftSt: 2.5,
    maxLoudnessDriftDb: 2.8,
  };
  const styleLock = sb.styleLock && typeof sb.styleLock === "object" ? sb.styleLock : null;

  if (!manifest || !Array.isArray(manifest.timeline)) {
    const grade = sbResult.score >= 90 ? "A" : sbResult.score >= 80 ? "B" : sbResult.score >= 65 ? "C" : "F";
    return {
      ok: true,
      projectId: project.id,
      revision: rev || null,
      mode: "preflight-only",
      passed: sbResult.passed,
      score: sbResult.score,
      grade,
      failCount: sbResult.failCount,
      warnCount: sbResult.warnCount,
      summaryMetrics: {},
      checks,
      sceneMatrix: sbResult.sceneReports,
      auditedAt: new Date().toISOString(),
    };
  }

  const videoPath = path.join(buildDir, "video.mp4");
  const srtPath = path.join(buildDir, "captions.srt");
  const srtCues = parseSrtFile(srtPath);
  const activeScenes = (sb.scenes || []).filter((s) => s && !s.skipped);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-audit-"));

  const sceneMatrix = [];
  let maxAdjF0DriftSt = 0;
  let maxIntraF0DriftSt = 0;
  let maxAdjRmsDriftDb = 0;
  let minAsrRecall = 1.0;
  let maxAdjLumaJump = 0;

  try {
    let prevAudio = null;
    let prevCps = null;
    let prevLuma = null;

    for (let i = 0; i < manifest.timeline.length; i++) {
      const tl = manifest.timeline[i];
      const sc = activeScenes.find((s) => s.id === tl.sceneId) || activeScenes[i] || {};
      const sbRep = sbResult.sceneReports.find((r) => r.sceneId === tl.sceneId) || {};
      const cleanText = sbRep.cleanText || stripVoiceMarkup(sc.narration || "");

      // Locate isolated vocal WAV (cached per-scene WAV avoids music bed contamination; fall back to slicing video.mp4)
      let wavFile = tl.audioHash ? path.join(project.audioCacheDir, `${tl.audioHash}.wav`) : "";
      if (!wavFile || !fs.existsSync(wavFile)) {
        if (fs.existsSync(videoPath) && tl.speechDurSec > 0.2) {
          wavFile = path.join(tmpDir, `slice-${i}.wav`);
          spawnSync(
            ffmpegBin,
            ["-y", "-v", "error", "-ss", String(tl.startSec || 0), "-t", String(tl.speechDurSec || tl.durationSec || 2), "-i", videoPath, "-vn", "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", wavFile],
            { encoding: "utf8", timeout: 20000 }
          );
        }
      }

      let dsp = { durationSec: tl.speechDurSec || 0, voicedFrames: 0, medianRmsDb: -60, halfRmsDeltaDb: 0, medianF0Hz: 0, halfF0DeltaSt: 0, f0SpanSt: 0, medianZcrHz: 0 };
      if (wavFile && fs.existsSync(wavFile)) {
        try {
          dsp = analyzeWavSignals(wavFile);
        } catch {}
      }

      // Check voice acoustic continuity
      const maxF0St = Number(voiceLock.maxF0DriftSt || 2.5);
      const maxDbDrift = Number(voiceLock.maxLoudnessDriftDb || 2.8);

      if (Math.abs(dsp.halfF0DeltaSt) > maxF0St + 0.8) {
        checks.push({
          id: `audio-intra-f0-${tl.sceneId}`,
          scope: tl.sceneId,
          severity: Math.abs(dsp.halfF0DeltaSt) > maxF0St + 1.5 ? "fail" : "warn",
          category: "voice-chunk-continuity",
          message: `Scene '${tl.sceneId}' shifts pitch by ${dsp.halfF0DeltaSt > 0 ? "+" : ""}${dsp.halfF0DeltaSt} st between first & second half.`,
        });
      }
      maxIntraF0DriftSt = Math.max(maxIntraF0DriftSt, Math.abs(dsp.halfF0DeltaSt));

      if (dsp.f0SpanSt > 0 && dsp.f0SpanSt < 1.3 && dsp.voicedFrames > 15) {
        checks.push({
          id: `audio-monotone-${tl.sceneId}`,
          scope: tl.sceneId,
          severity: "warn",
          category: "voice-expressiveness",
          message: `Scene '${tl.sceneId}' F0 span is very flat (${dsp.f0SpanSt} st); voice may sound monotone.`,
        });
      }

      if (prevAudio && prevAudio.medianF0Hz > 0 && dsp.medianF0Hz > 0) {
        const adjF0St = Number((12 * Math.log2(dsp.medianF0Hz / prevAudio.medianF0Hz)).toFixed(2));
        maxAdjF0DriftSt = Math.max(maxAdjF0DriftSt, Math.abs(adjF0St));
        if (Math.abs(adjF0St) > maxF0St) {
          checks.push({
            id: `audio-adj-f0-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: Math.abs(adjF0St) > maxF0St + 0.6 ? "fail" : "warn",
            category: "inter-scene-voice-drift",
            message: `Voice pitch jumps ${adjF0St > 0 ? "+" : ""}${adjF0St} st (${prevAudio.medianF0Hz} Hz -> ${dsp.medianF0Hz} Hz) entering '${tl.sceneId}'.`,
          });
        }
      }

      if (prevAudio && prevAudio.medianRmsDb > -55 && dsp.medianRmsDb > -55) {
        const adjDb = Number(Math.abs(dsp.medianRmsDb - prevAudio.medianRmsDb).toFixed(2));
        maxAdjRmsDriftDb = Math.max(maxAdjRmsDriftDb, adjDb);
        if (adjDb > maxDbDrift) {
          checks.push({
            id: `audio-adj-db-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: adjDb > maxDbDrift + 1.0 ? "fail" : "warn",
            category: "inter-scene-voice-drift",
            message: `Voice loudness shifts ${adjDb} dB entering '${tl.sceneId}' (${prevAudio.medianRmsDb} -> ${dsp.medianRmsDb} dBFS).`,
          });
        }
      }

      const cps = tl.speechDurSec > 0.3 ? Number((cleanText.length / tl.speechDurSec).toFixed(1)) : 0;
      if (prevCps && cps && Math.abs(cps - prevCps) > 5.0) {
        checks.push({
          id: `audio-adj-cps-${tl.sceneId}`,
          scope: tl.sceneId,
          severity: "warn",
          category: "inter-scene-voice-drift",
          message: `Speaking rate shifts from ${prevCps} to ${cps} chars/sec entering '${tl.sceneId}'.`,
        });
      }

      // Check ASR transcript fidelity
      const asr = auditTranscriptFidelity(cleanText, tl.startSec, tl.endSec, srtCues);
      if (asr.checked) {
        minAsrRecall = Math.min(minAsrRecall, asr.recall);
        if (asr.recall < 0.58) {
          checks.push({
            id: `asr-slur-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: "fail",
            category: "speech-clarity",
            message: `Scene '${tl.sceneId}' ASR word match is only ${Math.round(asr.recall * 100)}% (missing: ${asr.missing.join(", ")}); voice likely slurred.`,
          });
        } else if (asr.recall < 0.78) {
          checks.push({
            id: `asr-warn-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: "warn",
            category: "speech-clarity",
            message: `Scene '${tl.sceneId}' ASR word match is ${Math.round(asr.recall * 100)}% (missing: ${asr.missing.join(", ")}).`,
          });
        }
      }

      // Check visual frame exposure & motion consistency
      const frames = skipVisualFrames
        ? { checked: false, meanLuma: 0, motionDelta: 0 }
        : analyzeSceneFrames({ videoPath, startSec: tl.startSec, durationSec: tl.durationSec, ffmpegBin });

      if (frames.checked) {
        if (frames.meanLuma < 6.0) {
          checks.push({
            id: `vis-black-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: "fail",
            category: "visual-consistency",
            message: `Scene '${tl.sceneId}' rendered nearly black (mean luma ${frames.meanLuma}).`,
          });
        } else if (styleLock && styleLock.theme === "dark-studio" && frames.meanLuma > 165) {
          checks.push({
            id: `vis-bright-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: "fail",
            category: "visual-style-lock",
            message: `Scene '${tl.sceneId}' breaks dark-studio aesthetic (mean luma ${frames.meanLuma} > 165).`,
          });
        }
        if (frames.motionDelta < 1.1) {
          checks.push({
            id: `vis-frozen-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: "warn",
            category: "visual-consistency",
            message: `Scene '${tl.sceneId}' appears static/frozen across frames (motion delta ${frames.motionDelta}).`,
          });
        }
        if (prevLuma !== null) {
          const jump = Math.abs(frames.meanLuma - prevLuma);
          maxAdjLumaJump = Math.max(maxAdjLumaJump, jump);
          if (jump > 80) {
            checks.push({
              id: `vis-luma-jump-${tl.sceneId}`,
              scope: tl.sceneId,
              severity: "warn",
              category: "visual-style-lock",
              message: `Visual brightness jumps ${jump.toFixed(0)} luma units entering '${tl.sceneId}'.`,
            });
          }
        }
        prevLuma = frames.meanLuma;
      }

      sceneMatrix.push({
        sceneId: tl.sceneId,
        startSec: tl.startSec,
        durationSec: tl.durationSec,
        visualType: tl.visualType,
        emotions: sbRep.emotions || [],
        medianF0Hz: dsp.medianF0Hz,
        halfF0DeltaSt: dsp.halfF0DeltaSt,
        f0SpanSt: dsp.f0SpanSt,
        medianRmsDb: dsp.medianRmsDb,
        cps,
        asrRecall: asr.checked ? asr.recall : null,
        meanLuma: frames.checked ? frames.meanLuma : null,
        motionDelta: frames.checked ? frames.motionDelta : null,
        storyOverlapCount: sbRep.overlapCount || 0,
      });

      prevAudio = dsp;
      prevCps = cps;
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  const failCount = checks.filter((c) => c.severity === "fail").length;
  const warnCount = checks.filter((c) => c.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - failCount * 16 - warnCount * 6));
  const grade = score >= 90 && failCount === 0 ? "A" : score >= 80 && failCount === 0 ? "B" : score >= 68 ? "C" : score >= 50 ? "D" : "F";
  const passed = failCount === 0 && score >= 80;

  return {
    ok: true,
    projectId: project.id,
    revision: rev,
    mode: "full-build",
    passed,
    score,
    grade,
    failCount,
    warnCount,
    summaryMetrics: {
      maxAdjF0DriftSt: Number(maxAdjF0DriftSt.toFixed(2)),
      maxIntraF0DriftSt: Number(maxIntraF0DriftSt.toFixed(2)),
      maxAdjRmsDriftDb: Number(maxAdjRmsDriftDb.toFixed(2)),
      minAsrRecall: Number(minAsrRecall.toFixed(2)),
      maxAdjLumaJump: Number(maxAdjLumaJump.toFixed(1)),
    },
    checks,
    sceneMatrix,
    auditedAt: new Date().toISOString(),
  };
}

module.exports = {
  extractKeywords,
  auditStoryboard,
  analyzeWavSignals,
  parseSrtFile,
  auditTranscriptFidelity,
  analyzeSceneFrames,
  auditBuild,
};
