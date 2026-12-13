"use strict";

const EMOTION_PRESETS = {
  neutral: { exaggeration: 0.56, cfgWeight: 0.48, temperature: 0.74, speed: 1.00, pitchSemitones: 0.0, eq: "studio" },
  warm: { exaggeration: 0.64, cfgWeight: 0.46, temperature: 0.75, speed: 1.00, pitchSemitones: 0.0, eq: "studio" },
  curious: { exaggeration: 0.70, cfgWeight: 0.44, temperature: 0.76, speed: 1.01, pitchSemitones: 0.0, eq: "studio" },
  passionate: { exaggeration: 0.76, cfgWeight: 0.42, temperature: 0.76, speed: 1.01, pitchSemitones: 0.0, eq: "studio" },
  excited: { exaggeration: 0.80, cfgWeight: 0.40, temperature: 0.78, speed: 1.02, pitchSemitones: 0.0, eq: "studio" },
  hype: { exaggeration: 0.84, cfgWeight: 0.38, temperature: 0.78, speed: 1.03, pitchSemitones: 0.0, eq: "studio" },
  serious: { exaggeration: 0.50, cfgWeight: 0.54, temperature: 0.70, speed: 0.97, pitchSemitones: 0.0, eq: "studio" },
  sad: { exaggeration: 0.54, cfgWeight: 0.56, temperature: 0.72, speed: 0.96, pitchSemitones: 0.0, eq: "studio" },
  calm: { exaggeration: 0.46, cfgWeight: 0.54, temperature: 0.70, speed: 0.97, pitchSemitones: 0.0, eq: "studio" },
  whisper: { exaggeration: 0.44, cfgWeight: 0.56, temperature: 0.70, speed: 0.96, pitchSemitones: 0.0, eq: "studio" },
  skeptical: { exaggeration: 0.52, cfgWeight: 0.52, temperature: 0.72, speed: 0.98, pitchSemitones: 0.0, eq: "studio" },
};

const EMOTION_ALIASES = {
  happy: "excited",
  upbeat: "excited",
  fire: "hype",
  energetic: "hype",
  inspired: "passionate",
  proud: "passionate",
  friendly: "warm",
  playful: "curious",
  intrigued: "curious",
  dramatic: "serious",
  intense: "serious",
  somber: "sad",
  frustrated: "sad",
  disappointed: "sad",
  thoughtful: "calm",
  intimate: "whisper",
  quiet: "whisper",
  dry: "skeptical",
};

function clamp(n, lo, hi, fallback) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(lo, Math.min(hi, num));
}

function normalizeEmotion(raw) {
  const key = String(raw || "").trim().toLowerCase();
  if (!key) return null;
  if (EMOTION_PRESETS[key]) return key;
  if (EMOTION_ALIASES[key]) return EMOTION_ALIASES[key];
  return null;
}

function parseDirectiveToken(tagBody) {
  const raw = String(tagBody || "").trim().toLowerCase();
  if (!raw) return null;

  if (raw === "beat") {
    return { kind: "pause", durationSec: 0.32 };
  }
  const pauseMatch = raw.match(/^pause(?:\s+|=|:)?(\d+(?:\.\d+)?)\s*(ms|s)?$/);
  if (pauseMatch) {
    const val = parseFloat(pauseMatch[1]);
    const unit = pauseMatch[2] || "s";
    const sec = unit === "ms" ? val / 1000 : val;
    if (Number.isFinite(sec) && sec > 0) {
      return { kind: "pause", durationSec: Number(clamp(sec, 0.08, 4.0, 0.35).toFixed(3)) };
    }
  }

  // Compound or parameter directive e.g. [excited pitch +1.2 speed 1.08 exag 0.95 cfg 0.35]
  const statePatch = {};
  let recognized = false;
  const words = raw.split(/\s+/);
  for (let i = 0; i < words.length; i++) {
    const w = words[i].replace(/[,:;]/g, "");
    if (!w) continue;
    const emo = normalizeEmotion(w);
    if (emo) {
      statePatch.emotion = emo;
      recognized = true;
      continue;
    }
    if (w === "faster") {
      statePatch.speedMul = 1.08;
      recognized = true;
      continue;
    }
    if (w === "slower") {
      statePatch.speedMul = 0.92;
      recognized = true;
      continue;
    }
    if (w === "pitch" && i + 1 < words.length) {
      const val = parseFloat(words[i + 1]);
      if (Number.isFinite(val)) {
        statePatch.pitchSemitones = clamp(val, -4.0, 4.0, 0.0);
        recognized = true;
        i++;
      }
      continue;
    }
    if (w === "speed" && i + 1 < words.length) {
      const val = parseFloat(words[i + 1].replace(/x$/i, ""));
      if (Number.isFinite(val)) {
        statePatch.speed = clamp(val, 0.7, 1.4, 1.0);
        recognized = true;
        i++;
      }
      continue;
    }
    if ((w === "exag" || w === "exaggeration") && i + 1 < words.length) {
      const val = parseFloat(words[i + 1]);
      if (Number.isFinite(val)) {
        statePatch.exaggeration = clamp(val, 0.15, 1.6, 0.58);
        recognized = true;
        i++;
      }
      continue;
    }
    if (w === "cfg" && i + 1 < words.length) {
      const val = parseFloat(words[i + 1]);
      if (Number.isFinite(val)) {
        statePatch.cfgWeight = clamp(val, 0.15, 0.85, 0.45);
        recognized = true;
        i++;
      }
      continue;
    }
    if ((w === "temp" || w === "temperature") && i + 1 < words.length) {
      const val = parseFloat(words[i + 1]);
      if (Number.isFinite(val)) {
        statePatch.temperature = clamp(val, 0.35, 1.25, 0.80);
        recognized = true;
        i++;
      }
      continue;
    }
  }

  return recognized ? { kind: "state", patch: statePatch } : null;
}

function buildState(baseOpts = {}) {
  const emo = normalizeEmotion(baseOpts.emotion) || "neutral";
  const preset = EMOTION_PRESETS[emo];
  const baseSpeed = baseOpts.speed !== undefined && baseOpts.speed !== null
    ? clamp(baseOpts.speed, 0.7, 1.4, preset.speed)
    : preset.speed;
  return {
    emotion: emo,
    exaggeration: baseOpts.exaggeration !== undefined && baseOpts.exaggeration !== null
      ? clamp(baseOpts.exaggeration, 0.15, 1.6, preset.exaggeration)
      : preset.exaggeration,
    cfgWeight: baseOpts.cfgWeight !== undefined && baseOpts.cfgWeight !== null
      ? clamp(baseOpts.cfgWeight, 0.15, 0.85, preset.cfgWeight)
      : preset.cfgWeight,
    temperature: baseOpts.temperature !== undefined && baseOpts.temperature !== null
      ? clamp(baseOpts.temperature, 0.35, 1.25, preset.temperature)
      : preset.temperature,
    speed: baseSpeed,
    pitchSemitones: baseOpts.pitchSemitones !== undefined && baseOpts.pitchSemitones !== null
      ? clamp(baseOpts.pitchSemitones, -4.0, 4.0, preset.pitchSemitones)
      : preset.pitchSemitones,
    eq: preset.eq || "studio",
  };
}

function applyPatchToState(prev, patch, userSpeedOverride = null) {
  const next = { ...prev };
  if (patch.emotion) {
    const preset = EMOTION_PRESETS[patch.emotion] || EMOTION_PRESETS.neutral;
    const speedScale = userSpeedOverride ? clamp(userSpeedOverride, 0.7, 1.4, 1.0) : 1.0;
    next.emotion = patch.emotion;
    next.exaggeration = preset.exaggeration;
    next.cfgWeight = preset.cfgWeight;
    next.temperature = preset.temperature;
    next.speed = Number(clamp(preset.speed * speedScale, 0.7, 1.4, preset.speed).toFixed(3));
    next.pitchSemitones = preset.pitchSemitones;
    next.eq = preset.eq || "studio";
  }
  if (patch.exaggeration !== undefined) next.exaggeration = patch.exaggeration;
  if (patch.cfgWeight !== undefined) next.cfgWeight = patch.cfgWeight;
  if (patch.temperature !== undefined) next.temperature = patch.temperature;
  if (patch.pitchSemitones !== undefined) next.pitchSemitones = patch.pitchSemitones;
  if (patch.speed !== undefined) next.speed = patch.speed;
  if (patch.speedMul !== undefined) {
    next.speed = Number(clamp(next.speed * patch.speedMul, 0.7, 1.4, next.speed).toFixed(3));
  }
  return next;
}

function stripVoiceMarkup(text) {
  const src = String(text || "");
  return src
    .replace(/\[([^\]]+)\]/g, (full, inner) => (parseDirectiveToken(inner) ? " " : full))
    .replace(/\s+/g, " ")
    .trim();
}

function extractEmotions(text) {
  const found = [];
  const re = /\[([^\]]+)\]/g;
  let m;
  while ((m = re.exec(String(text || ""))) !== null) {
    const dir = parseDirectiveToken(m[1]);
    if (dir && dir.kind === "state" && dir.patch.emotion && !found.includes(dir.patch.emotion)) {
      found.push(dir.patch.emotion);
    }
  }
  return found;
}

function parseVoiceScript(text, baseOpts = {}) {
  const src = String(text || "");
  const cleanText = stripVoiceMarkup(src);
  const re = /\[([^\]]+)\]/g;
  const userSpeedOverride = baseOpts.speed !== undefined && baseOpts.speed !== null && Number(baseOpts.speed) !== 1.0
    ? Number(baseOpts.speed)
    : null;

  let curState = buildState(baseOpts);
  if (userSpeedOverride && !baseOpts.emotion) {
    curState.speed = clamp(userSpeedOverride, 0.7, 1.4, curState.speed);
  }

  const segments = [];
  let lastIdx = 0;
  let m;

  while ((m = re.exec(src)) !== null) {
    const parsed = parseDirectiveToken(m[1]);
    if (!parsed) continue;

    const before = src.slice(lastIdx, m.index).replace(/\s+/g, " ").trim();
    if (before) {
      segments.push({ kind: "speech", text: before, ...curState });
    }
    if (parsed.kind === "pause") {
      segments.push({ kind: "pause", durationSec: parsed.durationSec });
    } else if (parsed.kind === "state") {
      curState = applyPatchToState(curState, parsed.patch, userSpeedOverride);
    }
    lastIdx = m.index + m[0].length;
  }

  const tail = src.slice(lastIdx).replace(/\s+/g, " ").trim();
  if (tail) {
    segments.push({ kind: "speech", text: tail, ...curState });
  }

  return { cleanText, segments };
}

/**
 * Enforce timbre & prosody continuity across adjacent chunks inside a scene or take:
 * - Zeroes formant-warping pitch shifts unless allowPitchShift is explicitly true
 * - Clamps step-to-step exaggeration & speed deltas
 * - Inserts a natural 0.22s breath pause whenever emotion switches directly across chunks
 */
function enforceVoiceLock(segments = [], voiceLock = {}) {
  const cfg = voiceLock && typeof voiceLock === "object" ? voiceLock : {};
  if (cfg.enforce === false) return segments.map((s) => ({ ...s }));

  const allowPitch = Boolean(cfg.allowPitchShift);
  const maxExagDelta = clamp(cfg.maxExagDelta !== undefined ? cfg.maxExagDelta : 0.26, 0.05, 0.8, 0.26);
  const maxSpeedDelta = clamp(cfg.maxSpeedDelta !== undefined ? cfg.maxSpeedDelta : 0.06, 0.01, 0.3, 0.06);

  const out = [];
  let prevSpeech = null;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg || seg.kind !== "speech") {
      out.push({ ...seg });
      continue;
    }

    const next = { ...seg, eq: "studio" };
    next.pitchSemitones = allowPitch ? Number(clamp(next.pitchSemitones, -1.2, 1.2, 0.0).toFixed(2)) : 0.0;

    if (prevSpeech) {
      // Insert natural breath pause if mood shifts without an explicit pause immediately before
      const lastOut = out[out.length - 1];
      if (lastOut && lastOut.kind === "speech" && prevSpeech.emotion !== next.emotion) {
        out.push({ kind: "pause", durationSec: 0.22, autoInserted: true });
      }
      const dEx = next.exaggeration - prevSpeech.exaggeration;
      if (Math.abs(dEx) > maxExagDelta) {
        next.exaggeration = Number((prevSpeech.exaggeration + Math.sign(dEx) * maxExagDelta).toFixed(3));
      }
      const dSp = next.speed - prevSpeech.speed;
      if (Math.abs(dSp) > maxSpeedDelta) {
        next.speed = Number((prevSpeech.speed + Math.sign(dSp) * maxSpeedDelta).toFixed(3));
      }
    }

    out.push(next);
    prevSpeech = next;
  }

  return out;
}

module.exports = {
  EMOTION_PRESETS,
  EMOTION_ALIASES,
  normalizeEmotion,
  parseDirectiveToken,
  stripVoiceMarkup,
  extractEmotions,
  parseVoiceScript,
  enforceVoiceLock,
};
