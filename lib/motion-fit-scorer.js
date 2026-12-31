"use strict";

const { resampleCurves } = require("./motion-curve-extractor");
const { evaluateActorPhysicsFluidity } = require("./physics-fluidity");
const { sampleMotionClip } = require("./motion-skeleton-clip");

const HARD_VIOLATION_IDS = new Set([
  "vis-foot-skating",
  "vis-floating-crouch",
  "vis-rigid-torso-puppet",
  "vis-limb-reverse-bend",
  "vis-limb-overextended",
  "vis-disconnected-body-part",
]);

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function mean(arr) {
  if (!arr || !arr.length) return 0;
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s / arr.length;
}

function stdDev(arr) {
  if (!arr || arr.length < 2) return 0;
  const m = mean(arr);
  let v = 0;
  for (let i = 0; i < arr.length; i++) {
    const d = arr[i] - m;
    v += d * d;
  }
  return Math.sqrt(v / arr.length);
}

function pearson(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 4) return 0;
  const ma = mean(a.slice(0, n));
  const mb = mean(b.slice(0, n));
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  if (da < 1e-8 || db < 1e-8) return 0;
  return clamp(num / Math.sqrt(da * db), -1, 1);
}

function cosineSim(a, b) {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na < 1e-10 || nb < 1e-10) return 0;
  return clamp(dot / Math.sqrt(na * nb), 0, 1);
}

function zScore(arr) {
  const m = mean(arr);
  const s = stdDev(arr);
  if (s < 1e-6) return arr.map(() => 0);
  return arr.map((v) => (v - m) / s);
}

function dtwSimilarity(aRaw, bRaw) {
  const a = zScore(aRaw);
  const b = zScore(bRaw);
  const n = Math.min(a.length, b.length);
  if (n < 4) return 0.5;
  const win = Math.max(3, Math.floor(n * 0.25));
  const INF = 1e9;
  const dp = new Array(n + 1).fill(0).map(() => new Float64Array(n + 1).fill(INF));
  dp[0][0] = 0;
  for (let i = 1; i <= n; i++) {
    const j0 = Math.max(1, i - win);
    const j1 = Math.min(n, i + win);
    for (let j = j0; j <= j1; j++) {
      const cost = Math.abs(a[i - 1] - b[j - 1]);
      dp[i][j] = cost + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  const dist = dp[n][n] / (n * 2);
  return clamp(Math.exp(-dist * 1.1), 0, 1);
}

function bestCircularLagSamples(a, b, maxLag) {
  const n = Math.min(a.length, b.length);
  if (n < 6) return { lag: 0, corr: 0 };
  const za = zScore(a.slice(0, n));
  const zb = zScore(b.slice(0, n));
  let bestLag = 0;
  let bestCorr = -Infinity;
  const lim = Math.min(Math.floor(n / 2), Math.max(1, maxLag));
  for (let lag = -lim; lag <= lim; lag++) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + lag + n * 4) % n;
      s += za[i] * zb[j];
    }
    const c = s / n;
    if (c > bestCorr) {
      bestCorr = c;
      bestLag = lag;
    }
  }
  return { lag: bestLag, corr: clamp(bestCorr, -1, 1) };
}

function relativeMatchScore(refVal, rigVal, floor = 0.02) {
  const r = Math.max(0, Number(refVal) || 0);
  const g = Math.max(0, Number(rigVal) || 0);
  if (r < floor && g < floor) return 100;
  const denom = Math.max(floor, r, g);
  const relErr = Math.abs(r - g) / denom;
  return clamp(Math.round((1 - relErr) * 100), 0, 100);
}

function curveRmseScore(refArr, rigArr) {
  const n = Math.min(refArr.length, rigArr.length);
  if (n < 2) return 50;
  const rScale = Math.max(0.08, stdDev(refArr) * 1.6, stdDev(rigArr) * 1.2);
  let se = 0;
  for (let i = 0; i < n; i++) {
    const d = (refArr[i] - rigArr[i]) / rScale;
    se += d * d;
  }
  const rmse = Math.sqrt(se / n);
  return clamp(Math.round(Math.exp(-rmse * 0.72) * 100), 0, 100);
}

function scoreMotionFit(refCurves, rigCurves, opts = {}) {
  if (refCurves && Number(refCurves.schemaVersion) === 2 && refCurves.bones && Array.isArray(rigCurves)) {
    return scoreSkeletonMotionFit(refCurves, rigCurves, opts);
  }
  const {
    physicsSamples = [],
    actorMeta = null,
    targetN = 48,
    allowPhaseShift = false,
  } = opts;

  if (!refCurves || !refCurves.channels || !rigCurves || !rigCurves.channels) {
    return {
      fitScore: 0,
      subScores: { rhythm: 0, phase: 0, amplitude: 0, trajectory: 0, fluidity: 0 },
      bestLagSec: 0,
      hardViolations: [],
      fluidityReport: null,
      deltaHints: ["Missing reference or rig motion curves."],
    };
  }

  const ref = resampleCurves(refCurves, targetN);
  const rig = resampleCurves(rigCurves, targetN);
  const rSum = refCurves.summary || {};
  const gSum = rigCurves.summary || {};
  const rSpec = refCurves.spectral || {};
  const gSpec = rigCurves.spectral || {};
  const durRef = Math.max(0.2, Number(refCurves.durationSec) || 1);

  // 1. Rhythm / Frequency Match (20%)
  const refHz = Number(rSum.dominantHz || rSpec.dominantHz) || 0;
  const rigHz = Number(gSum.dominantHz || gSpec.dominantHz) || 0;
  let hzScore = 70;
  if (refHz > 0.2 && rigHz > 0.2) {
    const logRatio = Math.abs(Math.log2(rigHz / refHz));
    hzScore = clamp(Math.round(Math.exp(-logRatio * 1.55) * 100), 0, 100);
  } else if (refHz <= 0.2 && rigHz <= 0.2) {
    hzScore = 90;
  }
  const specCos =
    Array.isArray(rSpec.magnitudes) && rSpec.magnitudes.length && Array.isArray(gSpec.magnitudes) && gSpec.magnitudes.length
      ? cosineSim(rSpec.magnitudes, gSpec.magnitudes)
      : 0.6;
  const rhythm = Math.round(hzScore * 0.65 + specCos * 100 * 0.35);

  // 2. Phase & Temporal Shape Alignment (25%)
  const bobLag = bestCircularLagSamples(ref.channels.bobNorm, rig.channels.bobNorm, Math.floor(targetN / 2));
  const bestLagSec = Number(((bobLag.lag / Math.max(1, targetN - 1)) * durRef).toFixed(3));
  const cBob = allowPhaseShift ? Math.max(0, bobLag.corr) : pearson(ref.channels.bobNorm, rig.channels.bobNorm);
  const cFoot = pearson(ref.channels.footLiftNorm, rig.channels.footLiftNorm);
  const cPitch = pearson(ref.channels.pitchDeg, rig.channels.pitchDeg);
  const cSwing = pearson(ref.channels.lowerSwing, rig.channels.lowerSwing);

  const mapCorr = (c) => clamp(((c + 1) * 0.5) * 100, 0, 100);
  const zeroLagScore = mapCorr(cBob) * 0.35 + mapCorr(cFoot) * 0.25 + mapCorr(cPitch) * 0.2 + mapCorr(cSwing) * 0.2;
  const dtwBob = dtwSimilarity(ref.channels.bobNorm, rig.channels.bobNorm) * 100;
  const dtwSwing = dtwSimilarity(ref.channels.lowerSwing, rig.channels.lowerSwing) * 100;
  const shapeDtw = dtwBob * 0.6 + dtwSwing * 0.4;
  const phase = Math.round(zeroLagScore * 0.62 + shapeDtw * 0.38);

  // 3. Amplitude & Dynamics Match (25%)
  const ampBob = relativeMatchScore(rSum.bobAmpNorm, gSum.bobAmpNorm, 0.015);
  const ampSquash = relativeMatchScore(rSum.squashAmp, gSum.squashAmp, 0.015);
  const ampPitch = relativeMatchScore(rSum.pitchAmpDeg, gSum.pitchAmpDeg, 2.0);
  const ampLower = relativeMatchScore(rSum.lowerSwingAmp, gSum.lowerSwingAmp, 0.02);
  const ampUpper = relativeMatchScore(rSum.upperSwingAmp, gSum.upperSwingAmp, 0.02);
  const ampDuty = relativeMatchScore(rSum.dutyRatio, gSum.dutyRatio, 0.05);
  const amplitude = Math.round(
    ampBob * 0.28 + ampSquash * 0.22 + ampPitch * 0.18 + ampLower * 0.14 + ampUpper * 0.08 + ampDuty * 0.1
  );

  // 4. Trajectory & Velocity Profile Match (15%)
  const speedScore = curveRmseScore(ref.channels.speedNorm, rig.channels.speedNorm);
  const vyScore = curveRmseScore(ref.channels.vyNorm, rig.channels.vyNorm);
  const trajectory = Math.round(speedScore * 0.45 + vyScore * 0.55);

  // 5. Physics Fluidity Regularizer (15% + hard guard)
  let fluidity = 85;
  let fluidityReport = null;
  let hardViolations = [];
  if (Array.isArray(physicsSamples) && physicsSamples.length >= 3) {
    fluidityReport = evaluateActorPhysicsFluidity(physicsSamples, actorMeta || {});
    fluidity = Number.isFinite(Number(fluidityReport.overallScore)) ? Math.round(fluidityReport.overallScore) : 80;
    hardViolations = (fluidityReport.issues || []).filter(
      (iss) => iss && iss.severity === "fail" && HARD_VIOLATION_IDS.has(iss.id)
    );
  }

  const weighted =
    rhythm * 0.20 +
    phase * 0.25 +
    amplitude * 0.25 +
    trajectory * 0.15 +
    fluidity * 0.15;
  const penalty = Math.min(45, hardViolations.length * 15);
  const fitScore = Math.round(clamp(weighted - penalty, 0, 100));

  const deltaHints = [];
  if (refHz > 0.2 && rigHz > 0.2) {
    const ratio = refHz / rigHz;
    if (ratio > 1.18) deltaHints.push(`Cadence is ${Math.round((1 - 1 / ratio) * 100)}% slower than reference (increase timeScale or gaitSpeedMult)`);
    else if (ratio < 0.84) deltaHints.push(`Cadence is ${Math.round((1 / ratio - 1) * 100)}% faster than reference (decrease timeScale or gaitSpeedMult)`);
  }
  if (Math.abs(bestLagSec) > 0.08 && bobLag.corr > 0.35) {
    deltaHints.push(`Cycle offset by ${bestLagSec > 0 ? "+" : ""}${bestLagSec.toFixed(2)}s vs reference (adjust phaseOffsetSec)`);
  }
  if ((rSum.bobAmpNorm || 0) > (gSum.bobAmpNorm || 0) * 1.3 + 0.01) {
    deltaHints.push("Bounce amplitude is lower than reference (increase bobGain or hopAmp)");
  } else if ((gSum.bobAmpNorm || 0) > (rSum.bobAmpNorm || 0) * 1.35 + 0.015) {
    deltaHints.push("Bounce amplitude is higher than reference (decrease bobGain)");
  }
  if ((rSum.squashAmp || 0) > (gSum.squashAmp || 0) * 1.35 + 0.015) {
    deltaHints.push("Squash & stretch is subtle vs reference (increase maxSquash)");
  }
  if ((rSum.pitchAmpDeg || 0) > (gSum.pitchAmpDeg || 0) * 1.35 + 2.5) {
    deltaHints.push("Torso pitch swing is smaller than reference (increase pitchGain or spineFlexGain)");
  }
  if (hardViolations.length) {
    deltaHints.push(`Physics guard flagged ${hardViolations.length} issue(s): ${hardViolations.map((v) => v.id).join(", ")}`);
  }

  return {
    fitScore,
    subScores: { rhythm, phase, amplitude, trajectory, fluidity },
    bestLagSec,
    hardViolations,
    fluidityReport,
    deltaHints,
  };
}

/**
 * MotionFit v2 — Joint-for-Joint Skeleton Comparison Scorer.
 *
 * Compares a target MotionSkeletonClip v2 against live per-frame StageKit `lastSkeleton` samples:
 *   - 40% Joint Angle Fidelity (per-bone upperDeg + lowerDeg RMSE in degrees & Pearson correlation)
 *   - 25% Per-Foot Contact & Grounding (contact F1/accuracy + planted footGap px error)
 *   - 20% CoM Pitch / Bob / Rhythm Consistency
 *   - 15% Physics Fluidity Regularizer + Hard Guards (incl. `vis-floating-crouch`)
 */
function scoreSkeletonMotionFit(refClip, rigSkeletonSamples, opts = {}) {
  const samples = Array.isArray(rigSkeletonSamples) ? rigSkeletonSamples.filter((s) => s && s.joints) : [];
  if (!refClip || !refClip.bones || samples.length < 4) {
    return {
      version: 2,
      fitScore: 0,
      subScores: { jointMatch: 0, footContact: 0, comRhythm: 0, fluidity: 0 },
      meanJointRmseDeg: 999,
      meanJointCorr: 0,
      meanFootGapPx: 999,
      contactAccuracy: 0,
      perBone: {},
      hardViolations: [],
      deltaHints: ["Insufficient reference clip or skeleton telemetry samples."],
    };
  }

  const speed = Number.isFinite(Number(opts.speed)) ? Number(opts.speed) : 1;
  const phaseOffsetSec = Number.isFinite(Number(opts.phaseOffsetSec)) ? Number(opts.phaseOffsetSec) : 0;
  const boneIds = Object.keys(refClip.bones);
  const perBone = {};
  const rmseVals = [];
  const corrVals = [];
  const refPitch = [];
  const livePitch = [];
  const refBob = [];
  const liveBob = [];
  let contactMatch = 0;
  let contactTotal = 0;
  const plantedGaps = [];

  for (const s of samples) {
    const rs = sampleMotionClip(refClip, Number(s.t) || 0, { speed, phaseOffsetSec, loop: refClip.loop !== false });
    refPitch.push(rs.torso.pitchDeg);
    livePitch.push(Number(s.torsoPitchDeg) || 0);
    refBob.push(rs.torso.bobNorm);
    liveBob.push(Number(s.torsoBobPx) || 0);

    for (const bid of boneIds) {
      const rb = rs.bones[bid];
      const lb = s.joints[bid];
      if (!rb || !lb) continue;
      if (!perBone[bid]) {
        perBone[bid] = { refU: [], liveU: [], refL: [], liveL: [], errSqU: 0, errSqL: 0, n: 0 };
      }
      const b = perBone[bid];
      const uErr = (Number(lb.upperDeg) || 0) - rb.upperDeg;
      const lErr = (Number(lb.lowerDeg) || 0) - rb.lowerDeg;
      b.refU.push(rb.upperDeg);
      b.liveU.push(Number(lb.upperDeg) || 0);
      b.refL.push(rb.lowerDeg);
      b.liveL.push(Number(lb.lowerDeg) || 0);
      b.errSqU += uErr * uErr;
      b.errSqL += lErr * lErr;
      b.n++;

      if (refClip.contacts && Array.isArray(refClip.contacts[bid])) {
        const refC = Boolean(rs.contacts[bid]);
        const liveC = Boolean(lb.inContact);
        if (refC === liveC) contactMatch++;
        contactTotal++;
      }
    }
    if (!rs.airborne && Number.isFinite(Number(s.minFootGapPx))) {
      plantedGaps.push(Math.abs(Number(s.minFootGapPx)));
    }
  }

  const boneReport = {};
  for (const [bid, b] of Object.entries(perBone)) {
    const rmseU = Math.sqrt(b.errSqU / Math.max(1, b.n));
    const rmseL = Math.sqrt(b.errSqL / Math.max(1, b.n));
    const corrU = stdDev(b.refU) < 1.5 && stdDev(b.liveU) < 1.5 ? 1 : pearson(b.refU, b.liveU);
    const corrL = stdDev(b.refL) < 1.5 && stdDev(b.liveL) < 1.5 ? 1 : pearson(b.refL, b.liveL);
    const boneRmse = (rmseU + rmseL) * 0.5;
    const boneCorr = (corrU + corrL) * 0.5;
    rmseVals.push(boneRmse);
    corrVals.push(boneCorr);
    boneReport[bid] = {
      samples: b.n,
      upperRmseDeg: Number(rmseU.toFixed(2)),
      lowerRmseDeg: Number(rmseL.toFixed(2)),
      rmseDeg: Number(boneRmse.toFixed(2)),
      corr: Number(boneCorr.toFixed(3)),
    };
  }

  const meanJointRmseDeg = rmseVals.length ? mean(rmseVals) : 999;
  const meanJointCorr = corrVals.length ? mean(corrVals) : 0;
  const rmseScore = clamp(Math.round(Math.exp(-meanJointRmseDeg / 22) * 100), 0, 100);
  const corrScore = clamp(Math.round(((meanJointCorr + 1) * 0.5) * 100), 0, 100);
  const jointMatch = Math.round(rmseScore * 0.62 + corrScore * 0.38);

  const contactAccuracy = contactTotal > 0 ? contactMatch / contactTotal : 1;
  const meanFootGapPx = plantedGaps.length ? mean(plantedGaps) : 0;
  const gapScore = clamp(Math.round(100 - Math.max(0, meanFootGapPx - 2) * 4.5), 0, 100);
  const footContact = Math.round(contactAccuracy * 100 * 0.45 + gapScore * 0.55);

  const pitchRmse = Math.sqrt(mean(refPitch.map((v, i) => (v - livePitch[i]) ** 2)));
  const pitchCorr = stdDev(refPitch) < 1.2 && stdDev(livePitch) < 1.2 ? 1 : pearson(refPitch, livePitch);
  const bobCorr = stdDev(refBob) < 0.004 && stdDev(liveBob) < 2 ? 1 : pearson(refBob, liveBob);
  const comRhythm = Math.round(
    clamp(Math.exp(-pitchRmse / 16) * 100, 0, 100) * 0.45 +
    clamp(((pitchCorr + 1) * 0.5) * 100, 0, 100) * 0.25 +
    clamp(((bobCorr + 1) * 0.5) * 100, 0, 100) * 0.30
  );

  let fluidity = 90;
  let fluidityReport = null;
  let hardViolations = [];
  if (Array.isArray(opts.physicsSamples) && opts.physicsSamples.length >= 3) {
    fluidityReport = evaluateActorPhysicsFluidity(opts.physicsSamples, opts.actorMeta || {});
    fluidity = Number.isFinite(Number(fluidityReport.overallScore)) ? Math.round(fluidityReport.overallScore) : 85;
    hardViolations = (fluidityReport.issues || []).filter(
      (iss) => iss && iss.severity === "fail" && HARD_VIOLATION_IDS.has(iss.id)
    );
  } else if (meanFootGapPx > 16) {
    hardViolations.push({
      id: "vis-floating-crouch",
      severity: "fail",
      message: `Lowest grounded foot hovers ${meanFootGapPx.toFixed(1)}px above floorY.`,
    });
  }

  const weighted = jointMatch * 0.40 + footContact * 0.25 + comRhythm * 0.20 + fluidity * 0.15;
  const penalty = Math.min(50, hardViolations.length * 15);
  const fitScore = Math.round(clamp(weighted - penalty, 0, 100));

  const deltaHints = [];
  if (meanJointRmseDeg > 10) deltaHints.push(`Mean joint RMSE is ${meanJointRmseDeg.toFixed(1)}° (target < 10°).`);
  if (meanJointCorr < 0.85) deltaHints.push(`Mean joint correlation is ${meanJointCorr.toFixed(2)} (target > 0.85).`);
  if (meanFootGapPx > 5) deltaHints.push(`Grounded foot gap averages ${meanFootGapPx.toFixed(1)}px (target <= 5px).`);
  if (hardViolations.length) deltaHints.push(`Hard guards failed: ${hardViolations.map((v) => v.id).join(", ")}`);

  return {
    version: 2,
    fitScore,
    subScores: { jointMatch, footContact, comRhythm, fluidity },
    meanJointRmseDeg: Number(meanJointRmseDeg.toFixed(2)),
    meanJointCorr: Number(meanJointCorr.toFixed(3)),
    meanFootGapPx: Number(meanFootGapPx.toFixed(2)),
    contactAccuracy: Number(contactAccuracy.toFixed(3)),
    perBone: boneReport,
    hardViolations,
    fluidityReport,
    deltaHints,
  };
}

module.exports = {
  scoreMotionFit,
  scoreSkeletonMotionFit,
  pearson,
  dtwSimilarity,
  HARD_VIOLATION_IDS,
};
