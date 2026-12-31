"use strict";

/**
 * Biomechanical Limb Motion Library for Pocket Cloud Video Studio & Blink the End.
 *
 * Provides species-authentic, scrub-safe gait & secondary-motion profiles across:
 *   - human-run      (biped-run: double-freq absorption/flight bounce, elbow pump, head stabilization)
 *   - human-walk     (biped-walk: inverted-pendulum pelvic arc, double-support overlap)
 *   - mech-walk      (mech-heavy: hydraulic servo swing, impact recoil settle, level chassis)
 *   - hexapod-tripod (hexapod-tripod: alternating tripod A/B groups, flat low-bob thorax, active antennae)
 *   - quadruped-bound (quadruped-bound: asymmetric gathered/extended gallop, spinal flexion wave)
 */

const TAU = Math.PI * 2;

function _clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function _lerp(a, b, t) {
  return a + (b - a) * t;
}

const LIMB_MOTION_PROFILES = Object.freeze({
  "human-run": Object.freeze({
    id: "human-run",
    gaitType: "biped-run",
    label: "Human Athletic Sprint",
    family: "hero_humanoid_25d",
    duty: 0.42,
    stridePx: 118,
    liftFrac: 0.28,
    defaultCycleHz: 1.52,
    forwardLeanDeg: 8.5,
    headCounterPitchDeg: -5.8,
    pelvicBobAmpPx: 8.2,
    bounceMode: "double-frequency-absorption",
    armUpperAmpDeg: 46,
    armElbowForwardDeg: -52,
    armElbowBackDeg: -18,
    torsoTwistDeg: 6.2,
    impactRecoilPx: 3.5,
    description: "Sprint gait with brief flight phase, absorption dip at mid-stance, forward lean with counter-pitched stabilized head, and bent-elbow arm pump.",
  }),
  "human-walk": Object.freeze({
    id: "human-walk",
    gaitType: "biped-walk",
    label: "Human Natural Walk",
    family: "hero_humanoid_25d",
    duty: 0.62,
    stridePx: 82,
    liftFrac: 0.14,
    defaultCycleHz: 0.96,
    forwardLeanDeg: 2.2,
    headCounterPitchDeg: -1.5,
    pelvicBobAmpPx: 4.8,
    bounceMode: "inverted-pendulum",
    armUpperAmpDeg: 22,
    armElbowForwardDeg: -26,
    armElbowBackDeg: -12,
    torsoTwistDeg: 3.2,
    impactRecoilPx: 1.2,
    description: "Inverted-pendulum walk with double-support overlap (one foot always planted), peak height at mid-stance passing, and relaxed arm swing.",
  }),
  "mech-walk": Object.freeze({
    id: "mech-walk",
    gaitType: "mech-heavy",
    label: "Heavy Mech / Robot Walk",
    family: "hero_humanoid_25d",
    duty: 0.68,
    stridePx: 92,
    liftFrac: 0.18,
    defaultCycleHz: 0.72,
    forwardLeanDeg: 3.5,
    headCounterPitchDeg: -3.5,
    pelvicBobAmpPx: 1.8,
    bounceMode: "hydraulic-recoil",
    armUpperAmpDeg: 18,
    armElbowForwardDeg: -34,
    armElbowBackDeg: -24,
    torsoTwistDeg: 2.0,
    impactRecoilPx: 6.5,
    description: "Trapezoidal hydraulic servo stride with near-zero float bob, damped overshoot impact settle on foot plant, and stabilized level chassis.",
  }),
  "hexapod-tripod": Object.freeze({
    id: "hexapod-tripod",
    gaitType: "hexapod-tripod",
    label: "Insect Hexapod Tripod Scurry",
    family: "hexapod",
    duty: 0.56,
    stridePx: 46,
    liftFrac: 0.22,
    defaultCycleHz: 2.4,
    forwardLeanDeg: 1.2,
    headCounterPitchDeg: 0.0,
    pelvicBobAmpPx: 2.1,
    bounceMode: "flat-tripod",
    armUpperAmpDeg: 0,
    armElbowForwardDeg: 0,
    armElbowBackDeg: 0,
    torsoTwistDeg: 1.8,
    impactRecoilPx: 0.4,
    antennaFreqHz: 5.8,
    description: "Alternating tripod gait (A/B groups 0.5 phase offset) keeping the thorax flat and low with rapid snappy swing recovery and active antennae.",
  }),
  "quadruped-bound": Object.freeze({
    id: "quadruped-bound",
    gaitType: "quadruped-bound",
    label: "Quadruped Gallop / Bound",
    family: "quadruped",
    duty: 0.48,
    stridePx: 96,
    liftFrac: 0.34,
    defaultCycleHz: 1.65,
    forwardLeanDeg: 6.0,
    headCounterPitchDeg: -4.2,
    pelvicBobAmpPx: 9.5,
    bounceMode: "spine-flex-gallop",
    armUpperAmpDeg: 0,
    armElbowForwardDeg: 0,
    armElbowBackDeg: 0,
    torsoTwistDeg: 0,
    impactRecoilPx: 3.0,
    spineFlexAmpDeg: 13.5,
    description: "Asymmetric gathered/extended gallop pairing hind push-off and front reach with a traveling spinal flexion wave across pelvis, lumbar, mid-spine, and chest.",
  }),
});

const PROFILE_ALIASES = Object.freeze({
  "biped-run": "human-run",
  "hero-run": "human-run",
  "biped-walk": "human-walk",
  "hero-walk": "human-walk",
  "mech-heavy": "mech-walk",
  "robot-walk": "mech-walk",
  "bug-scurry": "hexapod-tripod",
  "insect-tripod": "hexapod-tripod",
  "gallop": "quadruped-bound",
});

function getLimbMotionProfile(id) {
  const key = String(id || "").trim().toLowerCase();
  const resolved = PROFILE_ALIASES[key] || key;
  return LIMB_MOTION_PROFILES[resolved] || LIMB_MOTION_PROFILES["human-walk"];
}

function listLimbMotionProfiles() {
  return Object.values(LIMB_MOTION_PROFILES);
}

/**
 * Servo-style trapezoidal ease with crisp acceleration, steady cruise, and damped settle.
 */
function hydraulicSwingEase(u) {
  const x = _clamp(u, 0, 1);
  if (x < 0.22) {
    const k = x / 0.22;
    return 0.14 * k * k;
  }
  if (x < 0.78) {
    return 0.14 + ((x - 0.22) / 0.56) * 0.74;
  }
  const k = (x - 0.78) / 0.22;
  const s = 1 - Math.pow(1 - k, 3);
  return 0.88 + s * 0.12 + Math.sin(k * Math.PI) * 0.025;
}

/**
 * Evaluate a single cycle phase (0..1, wraps cleanly) for any biomechanical profile.
 * Returns normalized pelvis bob, pitch, head stabilization, arm/elbow poses, spine angles, and impact pulse.
 */
function evaluateBiomechanicalGait(profileId, rawPhase, opts = {}) {
  const p = getLimbMotionProfile(profileId);
  const phase = ((Number(rawPhase) || 0) % 1 + 1) % 1;
  const theta = phase * TAU;
  const speedScale = _clamp(Number(opts.speedScale) || 1.0, 0.2, 2.0);
  const bobScale = _clamp(Number(opts.bobScale) || 1.0, 0.0, 2.5);

  let torsoBobPx = 0;
  let torsoPitchDeg = p.forwardLeanDeg;
  let headPitchDeg = p.headCounterPitchDeg;
  let impactPulse01 = 0;
  let spineFlexDeg = 0;
  let nearArm = { upperDeg: 0, lowerDeg: 0 };
  let farArm = { upperDeg: 0, lowerDeg: 0 };
  const torsoAngles = {};

  if (p.id === "human-run") {
    // Double-frequency absorption/flight bounce:
    //   phase 0.00 / 0.50 = foot strike
    //   phase 0.16 / 0.66 = mid-stance weight absorption (LOWEST bob, +downward Y)
    //   phase 0.42 / 0.92 = toe-off push / flight apex (HIGHEST bob, -upward Y)
    const halfU = (phase * 2) % 1;
    const absorbDip = halfU < 0.36
      ? Math.sin((halfU / 0.36) * Math.PI) * p.pelvicBobAmpPx
      : -Math.sin(((halfU - 0.36) / 0.64) * Math.PI) * p.pelvicBobAmpPx * 0.92;
    torsoBobPx = absorbDip * bobScale;
    impactPulse01 = halfU < 0.22 ? Math.sin((halfU / 0.22) * Math.PI) : 0;

    // Slight forward surge on push-off, stable counter-pitched head
    torsoPitchDeg = p.forwardLeanDeg + Math.cos(theta * 2) * 2.4;
    headPitchDeg = p.headCounterPitchDeg - Math.cos(theta * 2) * 1.9;

    const armWave = Math.sin(theta);
    const armBackWave = -armWave;
    const nearFwd01 = _clamp((armWave + 1) * 0.5, 0, 1);
    const farFwd01 = _clamp((armBackWave + 1) * 0.5, 0, 1);
    nearArm = {
      upperDeg: -8 - armWave * p.armUpperAmpDeg,
      lowerDeg: _lerp(p.armElbowBackDeg, p.armElbowForwardDeg, nearFwd01),
    };
    farArm = {
      upperDeg: -8 - armBackWave * p.armUpperAmpDeg,
      lowerDeg: _lerp(p.armElbowBackDeg, p.armElbowForwardDeg, farFwd01),
    };
    torsoAngles.pelvis = Math.sin(theta) * (p.torsoTwistDeg * 0.68);
    torsoAngles.chest = p.forwardLeanDeg * 0.72 + Math.sin(theta - 0.35) * p.torsoTwistDeg;
    torsoAngles.head = headPitchDeg + Math.sin(theta - 0.75) * 2.2;
  } else if (p.id === "human-walk") {
    // Inverted-pendulum pelvic arc (OPPOSITE phase to running!):
    //   phase 0.00 / 0.50 = heel-strike double-support (LOWEST point, +Y drop)
    //   phase 0.25 / 0.75 = mid-stance passing (HIGHEST point, -Y lift)
    const halfU = (phase * 2) % 1;
    torsoBobPx = Math.cos(halfU * TAU) * p.pelvicBobAmpPx * bobScale;
    impactPulse01 = halfU < 0.16 ? Math.sin((halfU / 0.16) * Math.PI) * 0.4 : 0;

    torsoPitchDeg = p.forwardLeanDeg + Math.sin(theta * 2) * 1.1;
    headPitchDeg = p.headCounterPitchDeg - Math.sin(theta * 2) * 0.8;

    const armWave = Math.sin(theta);
    nearArm = {
      upperDeg: -armWave * p.armUpperAmpDeg,
      lowerDeg: _lerp(p.armElbowBackDeg, p.armElbowForwardDeg, _clamp((armWave + 1) * 0.5, 0, 1)),
    };
    farArm = {
      upperDeg: armWave * p.armUpperAmpDeg,
      lowerDeg: _lerp(p.armElbowBackDeg, p.armElbowForwardDeg, _clamp((-armWave + 1) * 0.5, 0, 1)),
    };
    torsoAngles.pelvis = Math.sin(theta) * (p.torsoTwistDeg * 0.6);
    torsoAngles.chest = p.forwardLeanDeg * 0.5 + Math.sin(theta - 0.25) * p.torsoTwistDeg;
    torsoAngles.head = headPitchDeg;
  } else if (p.id === "mech-walk") {
    // Hydraulic servo walk: minimal float bob, crisp damped recoil spike on foot plant
    const halfU = (phase * 2) % 1;
    if (halfU < 0.24) {
      const k = halfU / 0.24;
      impactPulse01 = Math.sin(k * Math.PI) * Math.exp(-k * 1.8);
      torsoBobPx = (impactPulse01 * p.impactRecoilPx + Math.sin(theta * 2) * p.pelvicBobAmpPx * 0.4) * bobScale;
    } else {
      torsoBobPx = -Math.sin(((halfU - 0.24) / 0.76) * Math.PI) * p.pelvicBobAmpPx * 0.65 * bobScale;
    }
    torsoPitchDeg = p.forwardLeanDeg + impactPulse01 * 2.8;
    headPitchDeg = p.headCounterPitchDeg - impactPulse01 * 2.4;

    const servo = hydraulicSwingEase((phase + 0.25) % 1) * 2 - 1;
    const servoOpp = hydraulicSwingEase((phase + 0.75) % 1) * 2 - 1;
    nearArm = {
      upperDeg: -6 - servo * p.armUpperAmpDeg,
      lowerDeg: p.armElbowForwardDeg + Math.abs(servo) * 8,
    };
    farArm = {
      upperDeg: -6 - servoOpp * p.armUpperAmpDeg,
      lowerDeg: p.armElbowForwardDeg + Math.abs(servoOpp) * 8,
    };
    torsoAngles.pelvis = Math.sin(theta) * 1.4;
    torsoAngles.chest = p.forwardLeanDeg * 0.5 + impactPulse01 * 2.2;
    torsoAngles.head = headPitchDeg;
  } else if (p.id === "hexapod-tripod") {
    // Flat, low-profile insect chassis with crisp micro-oscillation & active antennae
    torsoBobPx = Math.abs(Math.sin(theta)) * p.pelvicBobAmpPx * bobScale;
    torsoPitchDeg = Math.sin(theta) * 1.4;
    spineFlexDeg = Math.sin(theta - 0.4) * 3.0;
    torsoAngles.thorax = Math.sin(theta) * 1.4;
    torsoAngles.mesothorax = Math.sin(theta - 0.45) * 2.6;
    torsoAngles.abdomen = Math.sin(theta - 0.9) * 4.2;
    torsoAngles.head = Math.cos(theta * 1.5) * 3.8;
    torsoAngles["antenna-l"] = Math.sin(theta * 2.5) * 16 + Math.cos(theta * 4.1) * 6;
    torsoAngles["antenna-r"] = -Math.sin(theta * 2.5 + 0.8) * 14 + Math.sin(theta * 3.7) * 5;
  } else {
    // quadruped-bound: asymmetric gathered/extended gallop with traveling spinal wave
    const gather = Math.sin(theta);
    const extend = Math.sin(theta - 0.55);
    torsoBobPx = (Math.max(0, gather) * p.pelvicBobAmpPx - Math.max(0, -gather) * p.pelvicBobAmpPx * 0.45) * bobScale;
    torsoPitchDeg = Math.cos(theta) * 8.2 + p.forwardLeanDeg * 0.4;
    spineFlexDeg = extend * (p.spineFlexAmpDeg || 13.5);
    impactPulse01 = phase > 0.78 || phase < 0.12 ? 0.65 : 0;
    torsoAngles["mid-spine"] = spineFlexDeg * 0.55;
    torsoAngles.chest = spineFlexDeg * 0.45 - Math.cos(theta) * 3.0;
    torsoAngles.lumbar = -spineFlexDeg * 0.65;
    torsoAngles.pelvis = -spineFlexDeg * 0.55;
    torsoAngles.neck = -Math.cos(theta - 0.3) * 5.2;
    torsoAngles.head = p.headCounterPitchDeg - Math.cos(theta - 0.6) * 4.5;
  }

  return {
    profileId: p.id,
    gaitType: p.gaitType,
    phase: Number(phase.toFixed(4)),
    duty: p.duty,
    stridePx: p.stridePx,
    liftFrac: p.liftFrac,
    torsoBobPx: Number((torsoBobPx * speedScale).toFixed(3)),
    torsoPitchDeg: Number(torsoPitchDeg.toFixed(3)),
    headPitchDeg: Number(headPitchDeg.toFixed(3)),
    spineFlexDeg: Number(spineFlexDeg.toFixed(3)),
    impactPulse01: Number(impactPulse01.toFixed(3)),
    nearArm,
    farArm,
    torsoAngles,
  };
}

module.exports = {
  LIMB_MOTION_PROFILES,
  getLimbMotionProfile,
  listLimbMotionProfiles,
  hydraulicSwingEase,
  evaluateBiomechanicalGait,
};
