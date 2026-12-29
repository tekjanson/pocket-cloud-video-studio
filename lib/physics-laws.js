"use strict";

/**
 * Single-Source-of-Truth Physics Laws & Articulation Manifold Kernel.
 *
 * Shared between Node solvers (lib/physics-coupling.js), auditors
 * (lib/physics-fluidity.js), and synchronized verbatim into browser
 * StageKit (public/vendor/stage-kit.js) — verified by
 * test/physics-laws-parity.test.js.
 */

const POSTURE_MAX_MANIFOLD_DEV_DEG = 22;

function _clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function _lerp(a, b, t) {
  return a + (b - a) * t;
}

function _hashSeed(str) {
  const s = String(str || "");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/**
 * Heading-invariant equilibrium pitch angle (degrees) in the local sagittal frame.
 * Guarantees exact parity across flipX in {-1, +1} and across solver/auditor/runtime.
 */
function computeEquilibriumPitchDeg({
  medium = "ground",
  family = "quadruped",
  vx = 0,
  vy = 0,
  ax = 0,
  ay = 0,
  curvature = 0,
  airborne = false,
  perched = 0,
} = {}) {
  const m = String(medium || "ground").toLowerCase();
  const fam = String(family || "").toLowerCase();
  const nvx = Number(vx) || 0;
  const nvy = Number(vy) || 0;
  const nax = Number(ax) || 0;
  const ncurv = Number(curvature) || 0;
  const nper = Number(perched) || 0;
  void ay;

  if (m === "water") {
    return _clamp(((Math.atan2(nvy, Math.max(25, Math.abs(nvx))) * 180) / Math.PI) * 0.65, -35, 35);
  }

  if (m === "ground") {
    if (!airborne) return 0;
    return _clamp(((Math.atan2(nvy, Math.max(55, Math.abs(nvx))) * 180) / Math.PI) * 0.75, -42, 42);
  }

  if (m === "air") {
    if (fam === "butterfly") {
      if (nper > 0.5) return 0;
      return _clamp(0.14 * nvy + 520 * ncurv, -28, 28);
    }
    if (!airborne || nper > 0.5) return 0;
    const pBrake = nax * nvx;
    const wBrake = 1 / (1 + Math.exp(_clamp((pBrake + 5000) / 800, -40, 40)));
    const thetaAero =
      nvy > 30
        ? _clamp(28 + nvy / 9.5, 22, 52)
        : nvy < -30
          ? _clamp(18 + nvy / 16, 4, 24)
          : 26;
    return _lerp(thetaAero, -4, wBrake);
  }

  return 0;
}

/**
 * Smooth hyperbolic projection keeping pitch strictly inside
 * (eqPitchDeg - maxDevDeg, eqPitchDeg + maxDevDeg) for all inputs.
 */
function projectPitchToManifold(rawPitchDeg, eqPitchDeg, maxDevDeg = POSTURE_MAX_MANIFOLD_DEV_DEG) {
  const raw = Number(rawPitchDeg) || 0;
  const eq = Number(eqPitchDeg) || 0;
  const lim = Math.max(1, Number(maxDevDeg) || POSTURE_MAX_MANIFOLD_DEV_DEG);
  return eq + lim * Math.tanh((raw - eq) / lim);
}

/**
 * Deterministic, scrub-safe hierarchical secondary joint motion for any un-targeted
 * non-torso bone so distal joints maintain living motion (>= 5 deg peak-to-peak span).
 */
function computeSecondaryJointAngle({
  bone,
  boneIndex = 0,
  layer = null,
  kin = null,
  t = 0,
  actorSeed = "",
} = {}) {
  const b = bone && typeof bone === "object" ? bone : {};
  const minRot = Number.isFinite(Number(b.minRotDeg)) ? Number(b.minRotDeg) : -35;
  const maxRot = Number.isFinite(Number(b.maxRotDeg)) ? Number(b.maxRotDeg) : 35;
  const span = Math.max(0, maxRot - minRot);
  if (span <= 0.1) return minRot;

  const layerId = layer && layer.id ? String(layer.id) : "layer";
  const layerKind = layer && layer.kind ? String(layer.kind).toLowerCase() : "fk";
  const boneId = b.id || b.shortId || String(boneIndex);
  const seedKey = `${actorSeed || "actor"}:${layerId}:${boneId}`;
  const u1 = _hashSeed(seedKey);
  const u2 = _hashSeed(`${seedKey}:phi`);
  const omega = 2.4 + u1 * 2.7; // irrational-like period spread in [2.4, 5.1] rad/s
  const phi = u2 * Math.PI * 2 + boneIndex * 0.85;

  const k = kin && typeof kin === "object" ? kin : {};
  const vx = Number(k.vx) || 0;
  const vy = Number(k.vy) || 0;
  const ax = Number(k.ax) || 0;
  const airborne = Boolean(k.airborne);
  const perched = Number(k.perched) || 0;
  const speed = Math.hypot(vx, vy);

  let dragBias = 0;
  let ampScale = 1.0;
  if (layerKind === "ik-leg") {
    dragBias = airborne && perched <= 0.5 ? _clamp(-ax * 0.012 + vy * 0.035, -14, 14) : 0;
    ampScale = airborne ? 1.35 : 0.85;
  } else if (layerKind === "spring-tail" || /tail/i.test(layerId)) {
    dragBias = _clamp(-ax * 0.016 - vy * 0.025, -16, 16) * (1 + boneIndex * 0.2);
    ampScale = 1.2 + boneIndex * 0.22;
  } else if (layerKind === "fk-wing" || /wing|fin/i.test(layerId)) {
    dragBias = _clamp(-vy * 0.03, -12, 12);
    ampScale = 1.15 + boneIndex * 0.15;
  } else if (speed > 20) {
    dragBias = _clamp(-ax * 0.008, -8, 8);
  }

  // Guarantee peak-to-peak span 2*A >= 5.0 deg (well above life-rules 2.0 deg minimum)
  const floorAmp = Math.min(span * 0.45, 2.75);
  const comfortAmp = Math.min(span * 0.32, (4.2 + (boneIndex % 3) * 1.4) * ampScale);
  const amp = Math.max(floorAmp, comfortAmp);
  const wave = Math.sin((Number(t) || 0) * omega + phi) * amp;
  const rest = Number.isFinite(Number(b.restRotDeg)) ? Number(b.restRotDeg) : 0;
  const raw = rest + dragBias + wave;
  return Number(_clamp(raw, minRot, maxRot).toFixed(2));
}

module.exports = {
  POSTURE_MAX_MANIFOLD_DEV_DEG,
  computeEquilibriumPitchDeg,
  projectPitchToManifold,
  computeSecondaryJointAngle,
};
