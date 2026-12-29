"use strict";

/**
 * Outcome-Focused "Soul & Craft" Quantitative Scorer for Stylized 2D Animation.
 *
 * Measures 6 Goldilocks deviations from sterile 30fps math interpolation:
 *   1. snappyTiming     — velocity kurtosis Kv + hold/snap ratio + on-2s cadence + hit-stops
 *   2. tactileBoil      — bounded 6-8fps handmade paper boil without shimmer
 *   3. facialActing     — head-pinned expression transitions (catches deadpan pokerfaces)
 *   4. overshootSettle  — damped spring overshoot ratio O in [0.06, 0.28]
 *   5. shotRhythm       — cuts/min + tight phone-screen close-up presence (>= 40% fill)
 *   6. focalReadability — figure-to-ground saliency contrast ratio (when measured)
 */

function _clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function _excessKurtosis(values) {
  const n = values.length;
  if (n < 6) return 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += values[i];
  mean /= n;
  let m2 = 0;
  let m4 = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    const d2 = d * d;
    m2 += d2;
    m4 += d2 * d2;
  }
  m2 /= n;
  m4 /= n;
  if (m2 <= 1e-8) return -1.5;
  return m4 / (m2 * m2) - 3.0;
}

function _hasImpactBeat(interactionsInput) {
  const list = Array.isArray(interactionsInput)
    ? interactionsInput
    : Object.values(interactionsInput || {});
  return list.some((it) => it && /impact|hit|blast|strike|recoil|clash|knock/i.test(String(it.type || it.id || "")));
}

function evaluateSceneCraftSoul(craftInput, contextInput) {
  const craft = craftInput && typeof craftInput === "object" ? craftInput : {};
  const ctx = contextInput && typeof contextInput === "object" ? contextInput : {};
  const dur = Math.max(0.5, Number(ctx.durationSec) || 6.0);
  const issues = [];

  // 1. Snappy Timing (0-100): kurtosis + hold/snap ratio + stepped on-2s cadence + hit-stops
  const physicsEntries = Array.isArray(ctx.physics)
    ? ctx.physics
    : Object.values(ctx.physics || {});
  const speeds = [];
  for (const p of physicsEntries) {
    const samples = Array.isArray(p && p.samples) ? p.samples : [];
    for (const s of samples) {
      const sp = Math.hypot(Number(s.vx) || 0, Number(s.vy) || 0);
      speeds.push(sp);
    }
  }
  const peakSpeed = speeds.length ? Math.max(...speeds) : 0;
  const velKurtosis = speeds.length >= 6 ? Number(_excessKurtosis(speeds).toFixed(2)) : 0;
  const holdFrac =
    peakSpeed > 5
      ? Number((speeds.filter((v) => v <= peakSpeed * 0.22).length / Math.max(1, speeds.length)).toFixed(3))
      : 0;
  const snapFrac =
    peakSpeed > 5
      ? Number((speeds.filter((v) => v >= peakSpeed * 0.65).length / Math.max(1, speeds.length)).toFixed(3))
      : 0;

  const cadence = craft.cadence && typeof craft.cadence === "object" ? craft.cadence : null;
  const cadenceFps = cadence && Number.isFinite(Number(cadence.fps)) ? Number(cadence.fps) : 0;
  const hitStops = Array.isArray(craft.hitStops) ? craft.hitStops : [];
  const hitStopCount = Math.max(hitStops.length, cadence ? Number(cadence.hitStopCount || 0) : 0);
  const hasImpact = _hasImpactBeat(ctx.interactions);

  let snappyTiming = 42;
  if (cadenceFps >= 10 && cadenceFps <= 18) snappyTiming += 28;
  else if (cadenceFps > 0 && cadenceFps <= 24) snappyTiming += 12;
  if (velKurtosis >= 0.8 && velKurtosis <= 10.0) snappyTiming += 14;
  else if (velKurtosis >= 0.0) snappyTiming += 7;
  if (holdFrac >= 0.20 && holdFrac <= 0.78) snappyTiming += 10;
  if (snapFrac >= 0.05 && snapFrac <= 0.35) snappyTiming += 6;

  if (hasImpact) {
    if (hitStopCount >= 1) snappyTiming += 8;
    else {
      snappyTiming = Math.max(10, snappyTiming - 18);
      issues.push({
        id: "vis-missing-hitstop",
        severity: "warn",
        category: "craft-soul",
        message: "Impact/blast scene lacks a 2-4 frame hit-stop freeze via StageKit.stepPaperCadence(..., { hitStops }).",
      });
    }
  }
  snappyTiming = Math.round(_clamp(snappyTiming, 0, 100));

  // 2. Tactile Paper Boil (0-100)
  const boilCfg = craft.boil && typeof craft.boil === "object" ? craft.boil : null;
  const boilStrength = boilCfg && Number.isFinite(Number(boilCfg.strength)) ? Number(boilCfg.strength) : 0;
  const boilFps = boilCfg && Number.isFinite(Number(boilCfg.fps)) ? Number(boilCfg.fps) : 0;
  const paperRimStrength = boilCfg && Number.isFinite(Number(boilCfg.paperRimStrength)) ? Number(boilCfg.paperRimStrength) : 0;
  let tactileBoil = 35;
  if (boilStrength > 1.5 || boilFps > 14) {
    tactileBoil = 18;
    issues.push({
      id: "vis-excessive-boil",
      severity: "fail",
      category: "craft-soul",
      message: `Paper boil exceeds Goldilocks bound (strength=${boilStrength.toFixed(2)}, fps=${boilFps}); keep strength<=1.2 and fps<=10.`,
    });
  } else if (boilStrength >= 0.22 && boilStrength <= 1.2) {
    tactileBoil = 78;
    if (boilFps >= 5 && boilFps <= 10) tactileBoil += 14;
    if (paperRimStrength >= 0.2) tactileBoil += 8;
  } else if (boilStrength > 0) {
    tactileBoil = 55;
  }
  tactileBoil = Math.round(_clamp(tactileBoil, 0, 100));

  // 3. Facial Acting & Reaction Variety (0-100)
  const exprMap = craft.expressions && typeof craft.expressions === "object" ? craft.expressions : {};
  const exprActors = Object.keys(exprMap);
  let maxStates = 0;
  let totalDistinctStates = 0;
  let actorsWithMultiState = 0;
  for (const aid of exprActors) {
    const rec = exprMap[aid] || {};
    const states = Array.isArray(rec.states) ? rec.states.filter(Boolean) : [];
    const uniq = new Set(states);
    totalDistinctStates += uniq.size;
    if (uniq.size > maxStates) maxStates = uniq.size;
    if (uniq.size >= 2) actorsWithMultiState++;
  }
  let facialActing = 20;
  if (exprActors.length === 0) {
    facialActing = 15;
    if (hasImpact || physicsEntries.length > 0) {
      issues.push({
        id: "vis-deadpan-pokerface",
        severity: "fail",
        category: "craft-soul",
        message: "Active characters show zero animated facial expression states (wire StageKit.stepExpression pinned to head bone).",
      });
    }
  } else if (actorsWithMultiState === 0 && maxStates <= 1) {
    facialActing = 32;
    issues.push({
      id: "vis-deadpan-pokerface",
      severity: "fail",
      category: "craft-soul",
      message: "Characters hold a single blank facial expression all scene (>=2 distinct states expected on action/impact beats).",
    });
  } else {
    facialActing = Math.round(_clamp(58 + actorsWithMultiState * 16 + Math.min(20, maxStates * 6), 55, 100));
  }

  // 4. Damped Overshoot & Settle (0-100)
  const overshoots = Array.isArray(craft.overshoots) ? craft.overshoots : [];
  const oVals = overshoots
    .map((o) => Number(o && o.overshootRatio))
    .filter((v) => Number.isFinite(v) && v >= 0);
  const meanOvershoot = oVals.length ? oVals.reduce((a, b) => a + b, 0) / oVals.length : 0;
  let overshootSettle = 35;
  if (!oVals.length) {
    issues.push({
      id: "vis-flat-robotic-stops",
      severity: "warn",
      category: "craft-soul",
      message: "No damped overshoot/settle springs recorded (use StageKit.stepOvershootSpring with overshoot in [0.08, 0.24]).",
    });
  } else if (meanOvershoot >= 0.06 && meanOvershoot <= 0.28) {
    overshootSettle = 94;
  } else if (meanOvershoot > 0.45) {
    overshootSettle = 28;
    issues.push({
      id: "vis-excessive-overshoot",
      severity: "warn",
      category: "craft-soul",
      message: `Overshoot ratio ${meanOvershoot.toFixed(2)} feels overly rubbery (Goldilocks [0.06, 0.28]).`,
    });
  } else {
    overshootSettle = 70;
  }

  // 5. Shot Rhythm & Phone-Screen Close-Ups (0-100)
  const craftShots = Array.isArray(craft.shots) ? craft.shots : [];
  const shotSeq = Array.isArray(ctx.shotSequence) ? ctx.shotSequence : [];
  const distinctShotCount = Math.max(
    new Set(craftShots.map((s) => s && s.shotId).filter(Boolean)).size,
    new Set(shotSeq.filter(Boolean)).size
  );
  const cutCount = Math.max(0, distinctShotCount - 1);
  const cutsPerMin = Number(((cutCount / dur) * 60).toFixed(1));
  const maxSubjectFillPct = craftShots.length
    ? Math.max(...craftShots.map((s) => Number(s && s.subjectFillPct) || 0))
    : 0;
  let shotRhythm = 30;
  if (distinctShotCount >= 2) shotRhythm += 28;
  if (cutsPerMin >= 10 && cutsPerMin <= 36) shotRhythm += 22;
  else if (cutsPerMin >= 5) shotRhythm += 10;
  if (maxSubjectFillPct >= 40) shotRhythm += 20;
  else if (maxSubjectFillPct >= 32) shotRhythm += 10;
  shotRhythm = Math.round(_clamp(shotRhythm, 0, 100));

  if (dur >= 5.0 && (distinctShotCount <= 1 || (craftShots.length > 0 && maxSubjectFillPct < 36))) {
    issues.push({
      id: "vis-wide-shot-monotony",
      severity: "fail",
      category: "craft-soul",
      message: `Scene holds wide framing without punchy close-up cuts (shots=${distinctShotCount}, cutsPerMin=${cutsPerMin}, maxFill=${maxSubjectFillPct}%).`,
    });
  }

  // 6. Focal Readability (0-100)
  const saliency = Number(ctx.fgBgSaliencyRatio);
  let focalReadability = 85;
  if (Number.isFinite(saliency) && saliency > 0) {
    if (saliency >= 1.45 && saliency <= 3.4) focalReadability = 95;
    else if (saliency < 1.2) {
      focalReadability = 42;
      issues.push({
        id: "vis-cluttered-bg-competition",
        severity: "warn",
        category: "craft-soul",
        message: `Background detail competes with hero (fg/bg saliency=${saliency.toFixed(2)}, target [1.55, 3.20]).`,
      });
    } else {
      focalReadability = 72;
    }
  }

  const overallScore = Math.round(
    snappyTiming * 0.22 +
    tactileBoil * 0.14 +
    facialActing * 0.24 +
    overshootSettle * 0.12 +
    shotRhythm * 0.18 +
    focalReadability * 0.10
  );

  return {
    overallScore,
    pillars: {
      snappyTiming,
      tactileBoil,
      facialActing,
      overshootSettle,
      shotRhythm,
      focalReadability,
    },
    metrics: {
      velKurtosis,
      holdFrac,
      snapFrac,
      cadenceFps,
      hitStopCount,
      boilStrength: Number(boilStrength.toFixed(3)),
      boilFps,
      exprActorCount: exprActors.length,
      actorsWithMultiState,
      maxExpressionStates: maxStates,
      meanOvershoot: Number(meanOvershoot.toFixed(3)),
      distinctShotCount,
      cutsPerMin,
      maxSubjectFillPct,
    },
    issues,
  };
}

module.exports = {
  evaluateSceneCraftSoul,
};
