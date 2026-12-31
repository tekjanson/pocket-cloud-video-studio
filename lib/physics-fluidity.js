"use strict";

/**
 * Quantitative 6-Pillar Movement Fluidity & Physical Coherence Scorer.
 * Evaluates time-series physics telemetry recorded per actor in StageKit to catch:
 *   - vis-rigid-torso-puppet       (limbs animating wildly on a rigid cylinder/triangle torso)
 *   - vis-unphysical-posture       (upright body during steep dives/launches)
 *   - vis-foot-skating             (horizontal slip on planted ground feet)
 *   - vis-unphysical-ballistics    (non-parabolic snaps or zero landing absorption)
 *   - vis-missing-secondary-physics(rigid distal tips with zero lag/aerodynamic flex)
 *   - vis-disconnected-body-part   (broken parent rotation inheritance, drift, or volume collapse)
 */

const { computeEquilibriumPitchDeg } = require("./physics-laws");

function _clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function _pearsonAbs(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 4) return 0;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  return da > 1e-6 && db > 1e-6 ? Math.abs(num / Math.sqrt(da * db)) : 0;
}

function evaluateActorPhysicsFluidity(samplesInput, metaInput) {
  const samples = Array.isArray(samplesInput)
    ? samplesInput.slice().filter((s) => s && typeof s === "object").sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0))
    : [];
  const meta = metaInput && typeof metaInput === "object" ? metaInput : {};
  const actorId = String(meta.actorId || (samples[0] && samples[0].actorId) || "actor");
  const issues = [];

  if (samples.length < 3) {
    return {
      actorId,
      sampleCount: samples.length,
      overallScore: 0,
      pillars: {
        bodyLimbCoupling: 0,
        trajectoryAlignment: 0,
        contactFriction: 100,
        gravityBallistics: 100,
        secondaryDrag: 0,
        connectivityContinuity: 0,
      },
      metrics: { spineArchRangeDeg: 0, pitchRangeDeg: 0, maxLimbDispPx: 0, meanStanceSlipPx: 0, meanAlignErrDeg: 0, tipLagRangeDeg: 0 },
      issues: [{ id: "vis-physics-telemetry-missing", severity: "warn", actorId, message: `Actor '${actorId}' has insufficient physics telemetry samples (${samples.length}).` }],
    };
  }

  const medium = String(meta.medium || samples[0].medium || "ground");
  const archVals = samples.map((s) => Number(s.spineArchDeg) || 0);
  const pitchVals = samples.map((s) => Number(s.torsoPitchDeg) || 0);
  const limbVals = samples.map((s) => Number(s.limbDispPx) || 0);
  const tipVals = samples.map((s) => Number(s.tipLagDeg) || 0);
  const headVals = samples.map((s) => Number(s.headWorldDeg) || 0);
  const spineArchRangeDeg = Math.max(...archVals) - Math.min(...archVals);
  const pitchRangeDeg = Math.max(...pitchVals) - Math.min(...pitchVals);
  const totalBodyFlexDeg = Math.max(spineArchRangeDeg, pitchRangeDeg * 1.15);
  const maxLimbDispPx = Math.max(...limbVals);
  const tipLagRangeDeg = Math.max(...tipVals) - Math.min(...tipVals);

  // 1. Body-Limb Coupling (0-100)
  // Measure how strongly the torso spine flexes/pumps relative to active limb travel (no false fail on calm rest beats!)
  let bodyLimbCoupling = 100;
  const corrArchLimb = _pearsonAbs(archVals.map(Math.abs), limbVals);
  const corrPitchLimb = _pearsonAbs(pitchVals.map(Math.abs), limbVals);
  const couplingCorr = Math.max(corrArchLimb, corrPitchLimb);
  const isArmored = /beetle|crab|lobster|crustacean|hexapod|ant|roach|isopod/i.test(actorId) || meta.anatomy === "crustacean";
  const minFlexDeg = isArmored ? 5.5 : 8.5;
  const meanArchMag = archVals.reduce((a, b) => a + Math.abs(b), 0) / Math.max(1, archVals.length);
  const hasRealBodyMovement = totalBodyFlexDeg >= minFlexDeg || meanArchMag >= (isArmored ? 3.5 : 5.0);
  if (maxLimbDispPx > 14 && !hasRealBodyMovement) {
    bodyLimbCoupling = Math.round(_clamp((totalBodyFlexDeg / minFlexDeg) * 45, 5, 45));
    issues.push({
      id: "vis-rigid-torso-puppet",
      severity: "fail",
      actorId,
      message: `Actor '${actorId}' limbs move ${maxLimbDispPx.toFixed(1)}px while torso spine flex is only ${totalBodyFlexDeg.toFixed(1)}° (rigid cylinder/triangle feel).`,
    });
  } else {
    const flexScore = _clamp((Math.max(totalBodyFlexDeg, meanArchMag * 2.1) / (isArmored ? 12 : 20)) * 100, 50, 100);
    const syncBonus = _clamp(Math.max(couplingCorr, hasRealBodyMovement ? 0.50 : 0) * 100, 48, 100);
    bodyLimbCoupling = Math.round(flexScore * 0.68 + syncBonus * 0.32);
    if (maxLimbDispPx > 16 && bodyLimbCoupling < 52) {
      issues.push({
        id: "vis-rigid-torso-puppet",
        severity: "fail",
        actorId,
        message: `Actor '${actorId}' shows weak body-limb coupling (score=${bodyLimbCoupling}, flex=${totalBodyFlexDeg.toFixed(1)}°, corr=${couplingCorr.toFixed(2)}).`,
      });
    }
  }

  // 2. Trajectory Alignment (0-100) — uses canonical family-aware law from lib/physics-laws.js
  let alignErrSum = 0;
  let alignCount = 0;
  for (const s of samples) {
    const vx = Number(s.vx) || 0;
    const vy = Number(s.vy) || 0;
    const ax = Number(s.ax) || 0;
    const ay = Number(s.ay) || 0;
    const speed = Math.hypot(vx, vy);
    const pitch = Number(s.torsoPitchDeg) || 0;
    const fam = String(meta.family || s.family || "");
    const activeAlign =
      (medium === "air" && s.airborne && (Number(s.perched) || 0) <= 0.5 && speed > 45) ||
      (medium === "ground" && s.airborne && speed > 55) ||
      (medium === "water" && speed > 25);
    if (activeAlign) {
      const expectedPitch = computeEquilibriumPitchDeg({
        medium,
        family: fam,
        vx,
        vy,
        ax,
        ay,
        curvature: Number(s.curvature) || 0,
        airborne: Boolean(s.airborne),
        perched: Number(s.perched) || 0,
      });
      alignErrSum += Math.abs(pitch - expectedPitch);
      alignCount++;
    }
  }
  const meanAlignErrDeg = alignCount > 0 ? alignErrSum / alignCount : 0;
  const trajectoryAlignment = alignCount > 0 ? Math.round(_clamp(100 - Math.max(0, meanAlignErrDeg - 10) * 2.2, 10, 100)) : 92;
  if (alignCount >= 2 && meanAlignErrDeg > 34) {
    issues.push({
      id: "vis-unphysical-posture",
      severity: "fail",
      actorId,
      message: `Actor '${actorId}' (${medium}) torso pitch diverges ${meanAlignErrDeg.toFixed(1)}° from its velocity/braking trajectory.`,
    });
  }

  // 3. Contact Friction / Anti-Skating & Grounding (0-100)
  const slipVals = samples.map((s) => Number(s.plantedSlipPx) || 0).filter((v) => v >= 0);
  const meanStanceSlipPx = slipVals.length > 0 ? slipVals.reduce((a, b) => a + b, 0) / slipVals.length : 0;
  let contactFriction = Math.round(_clamp(100 - meanStanceSlipPx * 11, 0, 100));
  if (medium === "ground" && meanStanceSlipPx > 6.0) {
    issues.push({
      id: "vis-foot-skating",
      severity: "fail",
      actorId,
      message: `Actor '${actorId}' planted feet slip ${meanStanceSlipPx.toFixed(1)}px on average (max 6px).`,
    });
  }
  const groundedGapSamples = samples.filter((s) => !s.airborne && Number.isFinite(Number(s.minFootGapPx)));
  const floatingGapSamples = groundedGapSamples.filter((s) => Number(s.minFootGapPx) > 16);
  const floatingFrac = groundedGapSamples.length > 0 ? floatingGapSamples.length / groundedGapSamples.length : 0;
  const meanFootGapPx = groundedGapSamples.length > 0
    ? groundedGapSamples.reduce((a, s) => a + Math.max(0, Number(s.minFootGapPx)), 0) / groundedGapSamples.length
    : 0;
  if (medium === "ground" && groundedGapSamples.length >= 3 && floatingFrac >= 0.40) {
    contactFriction = Math.max(0, contactFriction - Math.round(floatingFrac * 45));
    issues.push({
      id: "vis-floating-crouch",
      severity: "fail",
      actorId,
      message: `Actor '${actorId}' hovers ${meanFootGapPx.toFixed(1)}px above floorY on ${Math.round(floatingFrac * 100)}% of grounded frames (floating crouch).`,
    });
  }

  // 4. Gravity & Ballistics (0-100)
  let airSamples = samples.filter((s) => s.airborne);
  let gravityBallistics = 95;
  if (medium === "ground" && airSamples.length >= 3) {
    const ays = airSamples.map((s) => Number(s.ay) || 0);
    const meanAy = ays.reduce((a, b) => a + b, 0) / ays.length;
    const hasLandingSquash = samples.some((s) => Math.abs(Number(s.landingPulse01) || 0) > 0.05);
    gravityBallistics = Math.round(_clamp((meanAy > 10 ? 78 : 48) + (hasLandingSquash ? 22 : 6), 30, 100));
    if (meanAy <= 0 && !hasLandingSquash) {
      issues.push({
        id: "vis-unphysical-ballistics",
        severity: "warn",
        actorId,
        message: `Actor '${actorId}' airborne jump lacks curved downward gravity acceleration and landing squash.`,
      });
    }
  } else if (medium === "water") {
    const maxAy = Math.max(...samples.map((s) => Math.abs(Number(s.ay) || 0)));
    gravityBallistics = maxAy < 500 ? 96 : 72;
  }

  // 5. Secondary Drag / Tip Flex / Head Stabilization (0-100)
  let secondaryDrag = 90;
  const headRange = Math.max(...headVals) - Math.min(...headVals);
  if (tipLagRangeDeg >= 6 || headRange >= 12) {
    secondaryDrag = Math.round(_clamp(65 + Math.min(35, tipLagRangeDeg * 1.1 + headRange * 0.4), 65, 100));
  } else if (maxLimbDispPx > 14) {
    secondaryDrag = Math.round(_clamp(25 + tipLagRangeDeg * 5, 25, 65));
    issues.push({
      id: "vis-missing-secondary-physics",
      severity: "warn",
      actorId,
      message: `Actor '${actorId}' distal appendages show minimal lag/flex (tipLagRange=${tipLagRangeDeg.toFixed(1)}°).`,
    });
  }

  // 6. Connectivity & Volume Continuity (0-100)
  const inheritedAll = samples.every((s) => s.parentRotInherited !== false);
  const badVolumes = samples.filter((s) => {
    const area = Number.isFinite(Number(s.squashArea)) ? Number(s.squashArea) : 1.0;
    return area < 0.84 || area > 1.16;
  }).length;
  const maxPinDrift = Number(meta.maxPinDriftPx) || 0;
  let connectivityContinuity = 100;
  if (!inheritedAll) connectivityContinuity -= 45;
  if (badVolumes > 0) connectivityContinuity -= Math.min(35, badVolumes * 8);
  if (maxPinDrift > 0.5) connectivityContinuity -= Math.min(40, maxPinDrift * 15);
  connectivityContinuity = Math.max(0, Math.round(connectivityContinuity));
  if (!inheritedAll || badVolumes > 0 || maxPinDrift > 0.5) {
    issues.push({
      id: "vis-disconnected-body-part",
      severity: "fail",
      actorId,
      message: `Actor '${actorId}' connectivity check failed (parentRotInherited=${inheritedAll}, badVolumes=${badVolumes}, maxPinDrift=${maxPinDrift}px).`,
    });
  }

  // 7. Biomechanical IK Limb Bending Checks (elbow/knee bend, over-extension, reverse-bend)
  const legStats = {};
  let worldXMin = Infinity;
  let worldXMax = -Infinity;
  for (const s of samples) {
    const wx = Number(s.worldX);
    if (Number.isFinite(wx)) {
      if (wx < worldXMin) worldXMin = wx;
      if (wx > worldXMax) worldXMax = wx;
    }
    if (!s.ikLegs || typeof s.ikLegs !== "object") continue;
    for (const [lid, ld] of Object.entries(s.ikLegs)) {
      if (!ld || typeof ld !== "object") continue;
      if (!legStats[lid]) legStats[lid] = { bends: [], reaches: [], clampedCount: 0, reverseCount: 0, count: 0 };
      const st = legStats[lid];
      st.count++;
      if (Number.isFinite(Number(ld.kneeBendDeg))) st.bends.push(Number(ld.kneeBendDeg));
      if (Number.isFinite(Number(ld.reachRatio))) st.reaches.push(Number(ld.reachRatio));
      if (ld.clamped || Number(ld.reachRatio) >= 0.97) st.clampedCount++;
      if (ld.reverseBend) st.reverseCount++;
    }
  }
  const worldTravelX = Number.isFinite(worldXMin) && Number.isFinite(worldXMax) ? worldXMax - worldXMin : 0;
  let minKneeBendRangeDeg = null;
  let maxReachRatio = 0;
  const overextendedLegs = [];
  const reverseBendLegs = [];
  const legIds = Object.keys(legStats);
  if (legIds.length > 0) {
    for (const lid of legIds) {
      const st = legStats[lid];
      const bendRange = st.bends.length >= 2 ? Math.max(...st.bends) - Math.min(...st.bends) : 0;
      const meanReach = st.reaches.length ? st.reaches.reduce((a, b) => a + b, 0) / st.reaches.length : 0;
      const peakReach = st.reaches.length ? Math.max(...st.reaches) : 0;
      const clampedFrac = st.count > 0 ? st.clampedCount / st.count : 0;
      if (minKneeBendRangeDeg === null || bendRange < minKneeBendRangeDeg) minKneeBendRangeDeg = bendRange;
      if (peakReach > maxReachRatio) maxReachRatio = peakReach;

      if (st.reverseCount > 0) {
        reverseBendLegs.push(lid);
        issues.push({
          id: "vis-limb-reverse-bend",
          severity: "fail",
          actorId,
          message: `Actor '${actorId}' leg '${lid}' inverted/reverse-bent opposite its restBendDir on ${st.reverseCount} frame(s).`,
        });
      }
      if (st.count >= 3 && clampedFrac > 0.50) {
        overextendedLegs.push(lid);
        issues.push({
          id: "vis-limb-overextended",
          severity: clampedFrac > 0.80 ? "fail" : "warn",
          actorId,
          message: `Actor '${actorId}' leg '${lid}' is overextended/clamped (reachRatio>=0.97 on ${Math.round(clampedFrac * 100)}% of frames, mean=${meanReach.toFixed(2)}). Increase leg scaleToTorso or lower footBaselineNorm.`,
        });
      }
      if (medium === "ground" && st.count >= 4 && maxLimbDispPx > 14 && worldTravelX > 20 && bendRange < 12.0) {
        issues.push({
          id: "vis-stiff-limb-stick",
          severity: "fail",
          actorId,
          message: `Actor '${actorId}' moving leg '${lid}' bends only ${bendRange.toFixed(1)}° across stride (minimum 12° required for natural elbow/knee bend).`,
        });
      }
    }
  }
  const limbArticulation = legIds.length > 0
    ? {
        legCount: legIds.length,
        minKneeBendRangeDeg: Number((minKneeBendRangeDeg ?? 0).toFixed(1)),
        maxReachRatio: Number(maxReachRatio.toFixed(3)),
        overextendedLegs,
        reverseBendLegs,
      }
    : null;

  const overallScore = Math.round(
    bodyLimbCoupling * 0.28 +
    trajectoryAlignment * 0.20 +
    contactFriction * 0.14 +
    gravityBallistics * 0.12 +
    secondaryDrag * 0.12 +
    connectivityContinuity * 0.14
  );

  return {
    actorId,
    medium,
    sampleCount: samples.length,
    overallScore,
    pillars: {
      bodyLimbCoupling,
      trajectoryAlignment,
      contactFriction,
      gravityBallistics,
      secondaryDrag,
      connectivityContinuity,
    },
    metrics: {
      spineArchRangeDeg: Number(spineArchRangeDeg.toFixed(1)),
      pitchRangeDeg: Number(pitchRangeDeg.toFixed(1)),
      totalBodyFlexDeg: Number(totalBodyFlexDeg.toFixed(1)),
      maxLimbDispPx: Number(maxLimbDispPx.toFixed(1)),
      meanStanceSlipPx: Number(meanStanceSlipPx.toFixed(2)),
      meanFootGapPx: Number(meanFootGapPx.toFixed(2)),
      floatingFrac: Number(floatingFrac.toFixed(3)),
      meanAlignErrDeg: Number(meanAlignErrDeg.toFixed(1)),
      tipLagRangeDeg: Number(tipLagRangeDeg.toFixed(1)),
      ...(limbArticulation ? { limbArticulation } : {}),
    },
    issues,
  };
}

function evaluateScenePhysicsFluidity(physicsProfilesInput, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const entries = Array.isArray(physicsProfilesInput)
    ? physicsProfilesInput
    : Object.entries(physicsProfilesInput || {}).map(([actorId, rec]) => ({ actorId, ...(rec || {}) }));
  if (!entries.length) {
    return { overallScore: null, minActorScore: null, actorCount: 0, actors: [], issues: [] };
  }
  const actors = entries.map((e) =>
    evaluateActorPhysicsFluidity(e.samples || e, {
      actorId: e.actorId,
      medium: e.medium,
      maxPinDriftPx: e.maxPinDriftPx || (o.rigMap && o.rigMap[e.actorId] ? o.rigMap[e.actorId].maxPinDriftPx : 0),
    })
  );
  const scores = actors.map((a) => a.overallScore);
  const overallScore = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  const minActorScore = Math.min(...scores);
  const issues = actors.flatMap((a) => a.issues);
  return { overallScore, minActorScore, actorCount: actors.length, actors, issues };
}

module.exports = {
  evaluateActorPhysicsFluidity,
  evaluateScenePhysicsFluidity,
};
