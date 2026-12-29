"use strict";

/**
 * Canonical Pipeline Invariant Contract.
 *
 * Shared between acoustic pacing controllers, StageKit camera planner,
 * physics solvers, quality auditors, and pipeline preflight ordering.
 */

const PACING_CONTRACT = Object.freeze({
  targetWpm: 152,
  interiorBand: Object.freeze([136, 170]),
  warnBand: Object.freeze([130, 175]),
  failBand: Object.freeze([110, 200]),
  atempoBounds: Object.freeze([0.82, 1.18]),
  maxProsodicPauseSec: 0.34,
  minBreathPauseSec: 0.2,
});

const ARTICULATION_CONTRACT = Object.freeze({
  auditMinSpanDeg: 2.0,
  solverFloorSpanDeg: 5.0,
  maxPinDriftPx: 0.5,
});

const POSTURE_CONTRACT = Object.freeze({
  maxManifoldDevDeg: 22.0,
  auditFailDeg: 34.0,
});

const CAMERA_CONTRACT = Object.freeze({
  minShotsForLongScene: 2,
  cutRateRange: Object.freeze([12, 34]),
  minCloseUpFillPct: 44,
  cutOvershootRange: Object.freeze([0.1, 0.22]),
});

const CADENCE_CONTRACT = Object.freeze({
  maxBoilStrength: 1.0,
  maxBoilFps: 8.5,
});

function _clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function _stripMarkup(narration) {
  return String(narration || "")
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function countSpokenWords(narration) {
  const clean = _stripMarkup(narration);
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

function countClauses(narration) {
  const clean = _stripMarkup(narration);
  if (!clean) return 0;
  const parts = clean.split(/[.;:!?\u2014\u2013,]+/).map((p) => p.trim()).filter(Boolean);
  return Math.max(1, parts.length);
}

/**
 * Find the strongest syntactic split character index inside rawNarration near midpoint,
 * preferring em-dashes, semicolons, colons, commas, and coordinating conjunctions.
 */
function findSyntacticSplitIndex(rawNarration) {
  const raw = String(rawNarration || "").trim();
  if (raw.length < 16) return -1;
  const mid = raw.length / 2;
  const candidates = [];

  // Avoid splitting inside [...] markup tags
  let inTag = false;
  for (let i = 4; i < raw.length - 4; i++) {
    const ch = raw[i];
    if (ch === "[") {
      inTag = true;
      continue;
    }
    if (ch === "]") {
      inTag = false;
      continue;
    }
    if (inTag) continue;

    if (ch === "\u2014" || ch === "\u2013" || ch === ";" || ch === ":") {
      candidates.push({ idx: i + 1, score: 100 - Math.abs(i - mid) * 0.8 });
    } else if (ch === ",") {
      candidates.push({ idx: i + 1, score: 85 - Math.abs(i - mid) * 0.8 });
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (best.idx >= 6 && best.idx <= raw.length - 6) return best.idx;
  }

  const conjRe = /\s+(?:and|but|so|because|while|when|then|that|which|yet|or)\s+/gi;
  let m;
  while ((m = conjRe.exec(raw)) !== null) {
    const idx = m.index;
    const before = raw.slice(0, idx);
    const opens = (before.match(/\[/g) || []).length;
    const closes = (before.match(/\]/g) || []).length;
    if (opens !== closes) continue;
    if (idx >= 6 && idx <= raw.length - 6) {
      candidates.push({ idx, score: 70 - Math.abs(idx - mid) * 0.9 });
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0].idx;
  }

  // Fallback to closest safe whitespace near midpoint
  let bestIdx = -1;
  let bestDist = Infinity;
  inTag = false;
  for (let i = 6; i < raw.length - 6; i++) {
    const ch = raw[i];
    if (ch === "[") inTag = true;
    else if (ch === "]") inTag = false;
    else if (!inTag && /\s/.test(ch)) {
      const d = Math.abs(i - mid);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
  }
  return bestIdx;
}

/**
 * Compute target/feasible duration and calibrated synthesis speed prior to Stage 1 synthesis.
 */
function computePacingBudget(narration, pacingCfg = {}, voicePrior = null) {
  const wordCount = countSpokenWords(narration);
  const clauseCount = countClauses(narration);
  const targetWpm = Number(pacingCfg.targetWpm) || PACING_CONTRACT.targetWpm;
  const bandLow = Number(pacingCfg.wpmWarnLow) || PACING_CONTRACT.interiorBand[0];
  const bandHigh = Number(pacingCfg.wpmWarnHigh) || PACING_CONTRACT.interiorBand[1];
  const targetDurSec = wordCount > 0 ? Number(((60 * wordCount) / targetWpm).toFixed(3)) : 0;
  const minDurSec = wordCount > 0 ? Number(((60 * wordCount) / bandHigh).toFixed(3)) : 0;
  const maxDurSec = wordCount > 0 ? Number(((60 * wordCount) / bandLow).toFixed(3)) : 0;

  let recommendedSpeed = 0.96;
  if (voicePrior && Number.isFinite(Number(voicePrior.wpm)) && Number(voicePrior.wpm) > 60) {
    const priorSpeed = Number.isFinite(Number(voicePrior.speed)) ? Number(voicePrior.speed) : 0.96;
    const ratio = targetWpm / Number(voicePrior.wpm);
    recommendedSpeed = _clamp(priorSpeed * ratio, 0.78, 1.15);
  } else if (clauseCount <= 1 && wordCount >= 8 && wordCount <= 18) {
    // Fast single-clause hooks tend to rush on Chatterbox/Kokoro
    recommendedSpeed = 0.9;
  }

  return {
    wordCount,
    clauseCount,
    targetDurSec,
    feasibleDurRange: [minDurSec, maxDurSec],
    recommendedSpeed: Number(recommendedSpeed.toFixed(3)),
  };
}

/**
 * Solve closed-loop post-synthesis acoustic pacing plan so every scene lands inside
 * the interior WPM band before Local GPU Worker visual rendering begins.
 */
function solveClosedLoopAudioPlan({
  wordCount = 0,
  measuredDurSec = 0,
  pacingCfg = {},
  rawNarration = "",
} = {}) {
  const wc = Math.max(0, Math.round(Number(wordCount) || countSpokenWords(rawNarration)));
  const dur = Math.max(0.1, Number(measuredDurSec) || 0.1);
  const measuredWpm = Number(((60 * wc) / dur).toFixed(1));

  if (wc < 6) {
    return {
      ok: true,
      action: "accept",
      measuredWpm,
      predictedWpm: measuredWpm,
      atempoFactor: 1.0,
      insertPauseSec: 0,
      splitCharIndex: -1,
    };
  }

  const low = Math.max(
    PACING_CONTRACT.interiorBand[0],
    Number.isFinite(Number(pacingCfg.wpmWarnLow)) ? Number(pacingCfg.wpmWarnLow) + 4 : PACING_CONTRACT.interiorBand[0]
  );
  const high = Math.min(
    PACING_CONTRACT.interiorBand[1],
    Number.isFinite(Number(pacingCfg.wpmWarnHigh)) ? Number(pacingCfg.wpmWarnHigh) - 4 : PACING_CONTRACT.interiorBand[1]
  );
  const target = _clamp(Number(pacingCfg.targetWpm) || PACING_CONTRACT.targetWpm, low, high);
  const [minAtempo, maxAtempo] = PACING_CONTRACT.atempoBounds;

  if (measuredWpm >= low && measuredWpm <= high) {
    return {
      ok: true,
      action: "accept",
      measuredWpm,
      predictedWpm: measuredWpm,
      atempoFactor: 1.0,
      insertPauseSec: 0,
      splitCharIndex: -1,
    };
  }

  const alpha = target / Math.max(1, measuredWpm);

  // Tier A: pure WSOLA pitch-preserving atempo within naturalness bounds [0.82, 1.18]
  if (alpha >= minAtempo && alpha <= maxAtempo) {
    const atempoFactor = Number(alpha.toFixed(3));
    return {
      ok: true,
      action: "atempo",
      measuredWpm,
      predictedWpm: Number((measuredWpm * atempoFactor).toFixed(1)),
      atempoFactor,
      insertPauseSec: 0,
      splitCharIndex: -1,
    };
  }

  // Tier B: extreme rush (e.g. 242 WPM single-clause hook) -> bounded breath pause (<0.40s) + mild atempo
  if (alpha < minAtempo && wc >= 8) {
    const targetDur = (60 * wc) / target;
    const mildFloor = 0.84;
    const rawNeededPause = targetDur - dur / mildFloor;
    const insertPauseSec = Number(
      _clamp(rawNeededPause > 0 ? rawNeededPause : PACING_CONTRACT.minBreathPauseSec, PACING_CONTRACT.minBreathPauseSec, PACING_CONTRACT.maxProsodicPauseSec).toFixed(2)
    );
    const neededAtempo = dur / Math.max(0.25, targetDur - insertPauseSec);
    const atempoFactor = Number(_clamp(neededAtempo, minAtempo, 1.0).toFixed(3));
    const predictedDur = dur / atempoFactor + insertPauseSec;
    const predictedWpm = Number(((60 * wc) / predictedDur).toFixed(1));
    const splitCharIndex = findSyntacticSplitIndex(rawNarration);
    if (splitCharIndex > 0) {
      return {
        ok: true,
        action: "pause_and_atempo",
        measuredWpm,
        predictedWpm,
        atempoFactor,
        insertPauseSec,
        splitCharIndex,
      };
    }
    return {
      ok: true,
      action: "atempo",
      measuredWpm,
      predictedWpm: Number((measuredWpm * minAtempo).toFixed(1)),
      atempoFactor: minAtempo,
      insertPauseSec: 0,
      splitCharIndex: -1,
    };
  }

  // Too slow beyond maxAtempo: clamp to upper naturalness bound
  const clamped = alpha > maxAtempo ? maxAtempo : minAtempo;
  return {
    ok: true,
    action: "atempo",
    measuredWpm,
    predictedWpm: Number((measuredWpm * clamped).toFixed(1)),
    atempoFactor: Number(clamped.toFixed(3)),
    insertPauseSec: 0,
    splitCharIndex: -1,
  };
}

module.exports = {
  PACING_CONTRACT,
  ARTICULATION_CONTRACT,
  POSTURE_CONTRACT,
  CAMERA_CONTRACT,
  CADENCE_CONTRACT,
  countSpokenWords,
  countClauses,
  findSyntacticSplitIndex,
  computePacingBudget,
  solveClosedLoopAudioPlan,
};
