"use strict";

/**
 * Universal Medium-Aware Whole-Body Physics & Bidirectional Body-Limb Coupling Solver.
 * Deterministic and 100% scrub-safe: derives world kinematics via finite differences
 * from posFn(t), applies ground/air/water medium physics, couples limb span / wingbeat /
 * crouch recoil into multi-segment spine curvature & volume-preserving squash-and-stretch,
 * and emits compact per-frame physics telemetry for the Movement Fluidity Rules Engine.
 */

const {
  computeEquilibriumPitchDeg,
  projectPitchToManifold,
  computeSecondaryJointAngle,
} = require("./physics-laws");

const MEDIUM_PROFILES = Object.freeze({
  ground: Object.freeze({
    id: "ground",
    gravityPxPerSec2: 980,
    friction: 0.92,
    drag: 0.08,
    buoyancy: 0.0,
    maxSquash: 0.16,
  }),
  air: Object.freeze({
    id: "air",
    gravityPxPerSec2: 980,
    friction: 0.04,
    drag: 0.36,
    liftGain: 1.0,
    buoyancy: 0.0,
    maxSquash: 0.12,
  }),
  water: Object.freeze({
    id: "water",
    gravityPxPerSec2: 60,
    friction: 0.10,
    drag: 0.82,
    buoyancy: 0.94,
    maxSquash: 0.10,
  }),
});

function _clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function _lerp(a, b, t) {
  return a + (b - a) * t;
}

function _evalSurfaceYNorm(surface, xNorm, zNorm) {
  if (surface && Array.isArray(surface.floorCurve) && surface.floorCurve.length >= 2) {
    const pts = surface.floorCurve.slice().sort((a, b) => Number(a[0]) - Number(b[0]));
    if (xNorm <= Number(pts[0][0])) return Number(pts[0][1]);
    if (xNorm >= Number(pts[pts.length - 1][0])) return Number(pts[pts.length - 1][1]);
    for (let i = 0; i < pts.length - 1; i++) {
      const x0 = Number(pts[i][0]);
      const y0 = Number(pts[i][1]);
      const x1 = Number(pts[i + 1][0]);
      const y1 = Number(pts[i + 1][1]);
      if (xNorm >= x0 && xNorm <= x1 && x1 - x0 > 1e-6) {
        return _lerp(y0, y1, (xNorm - x0) / (x1 - x0));
      }
    }
  }
  const yMin = surface && Number.isFinite(Number(surface.yMinNorm)) ? Number(surface.yMinNorm) : 0.58;
  const yMax = surface && Number.isFinite(Number(surface.yMaxNorm)) ? Number(surface.yMaxNorm) : 0.70;
  return _lerp(yMin, yMax, zNorm);
}

function _evalSurfaceSlopeDeg(surface, xNorm, stageW, stageH) {
  if (!surface || !Array.isArray(surface.floorCurve) || surface.floorCurve.length < 2) return 0;
  const pts = surface.floorCurve.slice().sort((a, b) => Number(a[0]) - Number(b[0]));
  for (let i = 0; i < pts.length - 1; i++) {
    const x0 = Number(pts[i][0]);
    const y0 = Number(pts[i][1]);
    const x1 = Number(pts[i + 1][0]);
    const y1 = Number(pts[i + 1][1]);
    if (xNorm >= x0 && xNorm <= x1 && x1 - x0 > 1e-6) {
      return _clamp((Math.atan2((y1 - y0) * stageH, (x1 - x0) * stageW) * 180) / Math.PI, -22, 22);
    }
  }
  return 0;
}

function _posToWorld(pos, sceneMap) {
  const sm = sceneMap && typeof sceneMap === "object" ? sceneMap : {};
  const size = Array.isArray(sm.logicalSize) ? sm.logicalSize : [720, 1280];
  const stageW = Number(size[0]) || 720;
  const stageH = Number(size[1]) || 1280;
  const p = pos || {};
  const xNorm = _clamp(Number.isFinite(Number(p.x)) ? Number(p.x) : (Number(p.worldX) || 0) / stageW, 0.0, 1.0);
  const zNorm = _clamp(Number.isFinite(Number(p.z)) ? Number(p.z) : 0.5, 0, 1);
  const surfName = String(p.surface || "floor");
  const wf = (sm.surfaces && sm.surfaces[surfName]) || sm.walkableFloor || { yMinNorm: 0.58, yMaxNorm: 0.70 };
  const useCurve = Array.isArray(wf.floorCurve) && wf.floorCurve.length >= 2;
  const floorYNorm = useCurve ? _evalSurfaceYNorm(wf, xNorm, zNorm) + (zNorm - 0.5) * 0.025 : _evalSurfaceYNorm(wf, xNorm, zNorm);
  const floorY = floorYNorm * stageH;
  const hop = Number(p.hop) || 0;
  const wx = Number.isFinite(Number(p.worldX)) ? Number(p.worldX) : xNorm * stageW;
  const wy = Number.isFinite(Number(p.worldY)) ? Number(p.worldY) : floorY - hop;
  const slopeDeg = useCurve && !p.airborne ? _evalSurfaceSlopeDeg(wf, xNorm, stageW, stageH) : 0;
  return { wx, wy, floorY, slopeDeg, hop, airborne: Boolean(p.airborne || hop > 6), crouch01: _clamp(Number(p.crouch01) || 0, 0, 1), flipX: Number(p.flipX) < 0 ? -1 : 1, perched: Number(p.perched) || 0, upright: Number(p.upright) || 0 };
}

function deriveKinematics(posFn, sec, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const dur = Math.max(0.1, Number(o.durationSec) || 6.0);
  const dt = Math.max(0.015, Math.min(0.08, Number(o.dt) || 0.04));
  const t = _clamp(Number(sec) || 0, 0, dur);
  const sm = o.sceneMap || null;

  const evalAt = (ts) => {
    const tc = _clamp(ts, 0, dur);
    return _posToWorld(posFn(tc), sm);
  };
  const pPrev = evalAt(t - dt);
  const pNow = evalAt(t);
  const pNext = evalAt(t + dt);
  const spanPrev = Math.max(1e-4, Math.min(t, dt));
  const spanNext = Math.max(1e-4, Math.min(dur - t, dt));
  const spanTot = spanPrev + spanNext;

  const vxPrev = (pNow.wx - pPrev.wx) / spanPrev;
  const vyPrev = (pNow.wy - pPrev.wy) / spanPrev;
  const vxNext = (pNext.wx - pNow.wx) / spanNext;
  const vyNext = (pNext.wy - pNow.wy) / spanNext;
  const vx = (pNext.wx - pPrev.wx) / spanTot;
  const vy = (pNext.wy - pPrev.wy) / spanTot;
  const speed = Math.hypot(vx, vy);

  const ax = (vxNext - vxPrev) / (0.5 * spanTot);
  const ay = (vyNext - vyPrev) / (0.5 * spanTot);
  const headingDeg = speed > 5 ? (Math.atan2(vy, vx) * 180) / Math.PI : 0;
  // Signed planar curvature kappa = (v x a) / |v|^3
  const cross = vx * ay - vy * ax;
  const curvature = speed > 12 ? _clamp(cross / Math.pow(speed, 3), -0.05, 0.05) : 0;

  // Deterministic vertical phase & landing impact pulse (scan back <= 0.36s, zero mutable history!)
  let verticalPhase = "grounded";
  if (pNow.airborne) {
    if (vy < -65 && pNow.hop < 55) verticalPhase = "launch";
    else if (vy < -28) verticalPhase = "ascending";
    else if (Math.abs(vy) <= 28) verticalPhase = "apex";
    else verticalPhase = "descending";
  } else if (pNow.crouch01 > 0.15) {
    verticalPhase = "crouch-anticipation";
  }

  let landingAgeSec = -1;
  let landingPulse01 = 0;
  if (!pNow.airborne) {
    let wasAir = false;
    const step = 0.03;
    for (let back = step; back <= 0.36; back += step) {
      const tb = t - back;
      if (tb < 0) break;
      const pb = evalAt(tb);
      if (pb.airborne) {
        wasAir = true;
        landingAgeSec = back;
        break;
      }
    }
    if (wasAir && landingAgeSec >= 0) {
      verticalPhase = "landing-impact";
      landingPulse01 = Number((Math.exp(-landingAgeSec * 7.5) * Math.cos(landingAgeSec * 20.0)).toFixed(4));
    }
  }

  return {
    wx: Number(pNow.wx.toFixed(2)),
    wy: Number(pNow.wy.toFixed(2)),
    floorY: Number(pNow.floorY.toFixed(2)),
    slopeDeg: Number(pNow.slopeDeg.toFixed(2)),
    hop: pNow.hop,
    vx: Number(vx.toFixed(2)),
    vy: Number(vy.toFixed(2)),
    speed: Number(speed.toFixed(2)),
    ax: Number(ax.toFixed(2)),
    ay: Number(ay.toFixed(2)),
    headingDeg: Number(headingDeg.toFixed(2)),
    curvature: Number(curvature.toFixed(6)),
    airborne: pNow.airborne,
    crouch01: pNow.crouch01,
    perched: pNow.perched,
    upright: pNow.upright,
    flipX: pNow.flipX,
    verticalPhase,
    landingAgeSec,
    landingPulse01,
  };
}

function _volumePair(stretchX, maxSquash) {
  const lim = Number.isFinite(Number(maxSquash)) ? Number(maxSquash) : 0.16;
  const sx = _clamp(stretchX, 1 - lim, 1 + lim);
  const sy = 1.0 / sx;
  return { sx: Number(sx.toFixed(4)), sy: Number(sy.toFixed(4)) };
}

function _populateFallbackLayerAngles(rigSpec, layerAngles, footTargets, kin, t, actorSeed) {
  if (!rigSpec || !Array.isArray(rigSpec.layers)) return;
  for (const layer of rigSpec.layers) {
    if (!layer || !layer.id || layer.role === "torso" || layer.id === "torso") continue;
    if (layerAngles[layer.id] && Object.keys(layerAngles[layer.id]).length > 0) continue;
    if (footTargets && footTargets[layer.id]) continue;
    const bones = Array.isArray(layer.bones) ? layer.bones : [];
    if (!bones.length) continue;
    const out = {};
    for (let bi = 0; bi < bones.length; bi++) {
      const b = bones[bi];
      if (!b || !b.id) continue;
      const ang = computeSecondaryJointAngle({ bone: b, boneIndex: bi, layer, kin, t, actorSeed });
      out[b.id] = ang;
      if (b.shortId && b.shortId !== b.id) out[b.shortId] = ang;
    }
    layerAngles[layer.id] = out;
  }
}

function stepWholeBodyPhysics(posFn, sec, spec, sceneMap) {
  const s = spec && typeof spec === "object" ? spec : {};
  const family = String(s.family || "quadruped").toLowerCase();
  const mediumId = String(
    s.medium ||
      (family === "raptor" || family === "butterfly"
        ? "air"
        : family === "serpent" || family === "swimmer"
          ? "water"
          : "ground")
  ).toLowerCase();
  const medium = MEDIUM_PROFILES[mediumId] || MEDIUM_PROFILES.ground;
  const dur = Math.max(0.1, Number(s.durationSec) || 6.0);
  const t = _clamp(Number(sec) || 0, 0, dur);
  const kin = deriveKinematics(posFn, t, { durationSec: dur, sceneMap, dt: s.dt || 0.04 });
  const fSign = kin.flipX < 0 ? -1 : 1;
  const fwdSpeed = kin.vx * fSign;
  const fwdAccel = kin.ax * fSign;
  const gait = s.gait && typeof s.gait === "object" ? s.gait : {};
  const footTargets = gait.footTargets || s.footTargets || {};
  const flapHz = Number(s.flapHz) || (family === "butterfly" ? 15.5 : 11.5);
  const wingPhase = t * flapHz;

  const torsoAngles = {};
  const layerAngles = {};
  let torsoPitchDeg = 0;
  let torsoBobPx = Number(gait.torsoBobPx) || 0;
  let bodyScaleX = 1.0;
  let bodyScaleY = 1.0;
  let spineArchDeg = 0;
  let headWorldDeg = 0;
  let wingVelDeg = 0;
  let tipLagDeg = 0;
  let parentRotDegApplied = 0;

  if (family === "quadruped") {
    // Foot-span -> dorsal spine C-curve & volume-preserving stretch!
    const fFront = footTargets["near-front-leg"] || footTargets["far-front-leg"] || null;
    const fHind = footTargets["near-hind-leg"] || footTargets["far-hind-leg"] || null;
    let spanNorm = 0;
    if (fFront && fHind) {
      const actualSpan = (Number(fFront.worldX) - Number(fHind.worldX)) * fSign;
      const restSpan = Number(s.restSpanPx) || 52;
      spanNorm = _clamp((actualSpan - restSpan) / Math.max(18, restSpan * 0.42), -1.0, 1.0);
    }
    const moveEnv = _clamp(kin.speed / 75, 0, 1);
    const up = kin.upright || 0;
    // Blend real foot-span compression with rhythmic gallop spinal wave so EVERY bound visibly arches & extends
    const boundFlex = _clamp((Number(gait.spineFlexDeg) || 0) / 9.0, -1, 1);
    const combinedSpan = _clamp(spanNorm * 0.65 + boundFlex * 0.55 + (kin.speed > 12 ? Math.sin(t * 9.8) * 0.35 : 0), -1.0, 1.0);
    // Negative combinedSpan = gathered under belly -> deep dorsal arch (+spineArchDeg)
    // Positive combinedSpan = fully extended gallop -> stretched concave spine (-spineArchDeg)
    const archFactor = -combinedSpan * moveEnv * (1 - up * 0.55);
    const slopeDist = _clamp(kin.slopeDeg * 0.35, -8, 8);
    const thrustPitch = _clamp(fwdAccel / 110, -10, 10) * (1 - up * 0.5);
    const landSquash = kin.landingPulse01 * 0.14;

    spineArchDeg = Number((archFactor * 26 + Math.sin(t * 2.6 + 0.5) * 6.0 * (1 - moveEnv)).toFixed(2));
    torsoPitchDeg = -up * 12 + _clamp(gait.torsoPitchDeg || 0, -14, 14) * moveEnv + thrustPitch * 0.45 + (kin.airborne ? computeEquilibriumPitchDeg({ medium: medium.id, family, vx: kin.vx, vy: kin.vy, ax: kin.ax, ay: kin.ay, curvature: kin.curvature, airborne: true, perched: 0 }) : 0);

    // Distribute curve across multi-segment spine (and populate legacy chest/hip keys too)
    torsoAngles["mid-spine"] = Number((archFactor * 8 + slopeDist * 0.4).toFixed(2));
    torsoAngles.chest = Number((-archFactor * 16 + thrustPitch * 0.4 + slopeDist * 0.3).toFixed(2));
    torsoAngles.neck = Number((archFactor * 12 + up * 10 - thrustPitch * 0.25).toFixed(2));
    torsoAngles.head = Number((archFactor * 6 + up * 6 + (Number(s.gazeHeadDeg) || 0) * 0.65).toFixed(2));
    torsoAngles.lumbar = Number((archFactor * 18 - slopeDist * 0.3).toFixed(2));
    torsoAngles.pelvis = Number((archFactor * 20 - slopeDist * 0.4).toFixed(2));
    torsoAngles.hip = torsoAngles.pelvis;
    torsoAngles.ear = Number((Math.sin(t * 7.2 + 1.1) * 11 - fwdAccel / 140).toFixed(2));

    const vol = _volumePair(1.0 + combinedSpan * 0.12 * moveEnv + landSquash - Math.abs(archFactor) * 0.06, medium.maxSquash);
    bodyScaleX = vol.sx;
    bodyScaleY = vol.sy;
    torsoBobPx += -Math.max(0, archFactor) * 8 + kin.landingPulse01 * 7;
    headWorldDeg = torsoPitchDeg + torsoAngles["mid-spine"] + torsoAngles.chest + torsoAngles.neck + torsoAngles.head;
    tipLagDeg = Number((-(fwdAccel / 24) - archFactor * 22 + Math.sin(t * 3.8) * 6).toFixed(2));
  } else if (family === "raptor") {
    const per = kin.perched || 0;
    const fly = 1 - per;
    const downCos = Math.cos(wingPhase); // derivative of sin(wingPhase): >0 downstroke-to-up? align with flap vel
    const wIn = Math.sin(wingPhase);
    const wVel = downCos * flapHz * 42; // deg/s proxy
    wingVelDeg = Number((wVel * fly).toFixed(2));
    // Aerodynamic velocity alignment via canonical C1 sigmoid braking law:
    const braking = kin.ax * kin.vx < -5000;
    let aeroPitch = 0;
    if (fly > 0.05) {
      aeroPitch = computeEquilibriumPitchDeg({
        medium: "air",
        family: "raptor",
        vx: kin.vx,
        vy: kin.vy,
        ax: kin.ax,
        ay: kin.ay,
        curvature: kin.curvature,
        airborne: true,
        perched: per,
      });
      // Subtle wingbeat pitch heave reaction
      aeroPitch += -downCos * 7.5;
    }
    torsoPitchDeg = Number((aeroPitch * fly + Math.sin(t * 1.9) * 2.5 * per).toFixed(2));
    // Downstroke generates upward lift (phase-lagged heave!)
    const liftHeave = -Math.sin(wingPhase - 0.65) * 14.0 * fly;
    torsoBobPx = Number((liftHeave + kin.landingPulse01 * 5).toFixed(2));

    const shoulderPump = -downCos * 11.5 * fly;
    const bellyTrail = Math.sin(wingPhase - 0.85) * 13.0 * fly;
    spineArchDeg = Number((shoulderPump - bellyTrail) * 1.1);

    // Subtle living breathing keeps perched/resting birds & amphibians visibly alive too
    const breathB = Math.sin(t * 2.4 + 0.6) * 4.5 * per;
    torsoAngles["mid-chest"] = Number((downCos * 5.0 * fly + Math.sin(t * 2.4) * 3.5 * per).toFixed(2));
    torsoAngles["upper-shoulders"] = Number((shoulderPump + Math.sin(t * 2.1) * 3.0 * per).toFixed(2));
    torsoAngles["lower-belly"] = Number((bellyTrail * 0.7 + breathB).toFixed(2));
    torsoAngles.pelvis = Number((bellyTrail + (braking ? 14 : 0) * fly + breathB * 0.8).toFixed(2));
    torsoAngles.torso = torsoAngles["mid-chest"];

    // Bird head gimbal stabilization: counter-rotate neck & head so eyes lock straight onto prey!
    const bodySum = torsoPitchDeg + torsoAngles["mid-chest"] + torsoAngles["upper-shoulders"];
    const counter = -bodySum * 0.82 * fly;
    const gaze = Number(s.gazeHeadDeg) || 0;
    torsoAngles.neck = Number((counter * 0.58 + gaze * 0.35).toFixed(2));
    torsoAngles.head = Number((counter * 0.42 + gaze * 0.65 + Math.sin(t * 1.7 + 2.3) * 4.5).toFixed(2));
    headWorldDeg = Number((bodySum + torsoAngles.neck + torsoAngles.head).toFixed(2));

    // Aerodynamic wingtip flex opposite wing angular velocity!
    tipLagDeg = Number(_clamp(-wVel * 0.085, -38, 38) * fly);
    const vol = _volumePair(1.0 + Math.sin(wingPhase) * 0.065 * fly + kin.landingPulse01 * 0.09, medium.maxSquash);
    bodyScaleX = vol.sx;
    bodyScaleY = vol.sy;

    const foldInner = 64 * per;
    const foldTip = -42 * per;
    const wingScaleX = _lerp(1.0, 0.36, per);
    const wBreath = Math.sin(t * 2.9 + 0.5) * 6.0 * per;
    const wingSy = _lerp(0.56 + 0.44 * (0.5 + 0.5 * wIn), 0.94, per);
    const innerSweep = wIn * 44 * fly;
    const tipSweep = tipLagDeg + wIn * 14 * fly;
    layerAngles["near-wing"] = {
      "wing-inner": Number((-innerSweep - foldInner - wBreath).toFixed(2)),
      "wing-tip": Number((-tipSweep - foldTip - wBreath * 1.4).toFixed(2)),
      scaleX: Number(wingScaleX.toFixed(3)),
      scaleY: Number(wingSy.toFixed(3)),
    };
    layerAngles["far-wing"] = {
      "wing-inner": Number((innerSweep + foldInner + wBreath).toFixed(2)),
      "wing-tip": Number((tipSweep + foldTip + wBreath * 1.4).toFixed(2)),
      scaleX: Number(wingScaleX.toFixed(3)),
      scaleY: Number(wingSy.toFixed(3)),
    };
    const tailFlare = (braking ? 24 : 8) * fly + Math.sin(t * 3.1) * (fly ? 12 : 6);
    layerAngles["tail-fan"] = {
      "tail-fan-0": Number((tailFlare * 0.45 - bellyTrail * 0.5).toFixed(2)),
      "tail-fan-1": Number((tailFlare * 0.75 - bellyTrail * 0.8).toFixed(2)),
      "tail-fan-2": Number((tailFlare - bellyTrail * 1.1).toFixed(2)),
    };
    if (!footTargets["near-talon"] && !footTargets["far-talon"]) {
      const talonSwing = Math.sin(t * 3.8 + 0.4) * (fly ? 14 : 6);
      const talonReach = (braking ? -26 : 22) * fly + (per ? -6 : 0);
      const lowerFlex = (braking ? 28 : -18) * fly + Math.sin(t * 4.4 - 0.5) * (fly ? 16 : 8);
      layerAngles["near-talon"] = {
        "leg-talon-upper": Number((talonReach + talonSwing).toFixed(2)),
        "leg-talon-lower": Number((lowerFlex - talonSwing * 0.85).toFixed(2)),
      };
      layerAngles["far-talon"] = {
        "leg-talon-upper": Number((talonReach - talonSwing * 0.9).toFixed(2)),
        "leg-talon-lower": Number((lowerFlex + talonSwing * 0.85).toFixed(2)),
      };
    }
    parentRotDegApplied = torsoAngles["upper-shoulders"];
  } else if (family === "hopper") {
    const c01 = kin.crouch01 || 0;
    const air = kin.airborne;
    const gulp = 0.5 + 0.5 * Math.sin(t * 2.13 + 1.4);
    let pitch = 0;
    let arch = 0;
    let sx = 1.0;
    if (air) {
      pitch = _clamp((Math.atan2(kin.vy, Math.max(55, Math.abs(kin.vx))) * 180) / Math.PI * 0.75, -42, 42);
      arch = -16 - Math.abs(kin.vy) / 36;
      sx = 1.0 + _clamp(Math.hypot(kin.vx, kin.vy) / 900, 0.05, 0.14);
    } else if (c01 > 0.05) {
      pitch = 16 * c01;
      arch = 22 * c01;
      sx = 1.0 + 0.14 * c01; // coil wide!
    } else if (Math.abs(kin.landingPulse01) > 0.01) {
      pitch = kin.landingPulse01 * 12;
      arch = kin.landingPulse01 * 24;
      sx = 1.0 + kin.landingPulse01 * 0.15;
    } else {
      arch = gulp * 5;
      sx = 1.0 - gulp * 0.03;
    }
    const vol = _volumePair(sx, medium.maxSquash);
    bodyScaleX = vol.sx;
    bodyScaleY = vol.sy;
    torsoPitchDeg = Number(pitch.toFixed(2));
    torsoBobPx = Number((c01 * 12 + Math.max(0, kin.landingPulse01) * 10).toFixed(2));
    spineArchDeg = Number(arch.toFixed(2));
    torsoAngles["mid-back"] = Number((arch * 0.55).toFixed(2));
    torsoAngles.chest = Number((-arch * 0.45 + gulp * 4).toFixed(2));
    torsoAngles.pelvis = Number((arch * 0.75 - (air ? 12 : 0)).toFixed(2));
    torsoAngles.body = torsoAngles["mid-back"];
    torsoAngles["throat-sac"] = Number((gulp * 16).toFixed(2));
    torsoAngles["head-jaw"] = Number(((Number(s.gazeHeadDeg) || 0) * 0.55 + (air ? -14 : 0)).toFixed(2));
    headWorldDeg = torsoPitchDeg + torsoAngles["mid-back"] + torsoAngles.chest + torsoAngles["head-jaw"];
    tipLagDeg = Number((air ? -kin.vy * 0.06 : kin.landingPulse01 * 18 + gulp * 9).toFixed(2));
    spineArchDeg = Number((arch + gulp * 7.5).toFixed(2));
  } else if (family === "hexapod") {
    const moveEnv = _clamp(kin.speed / 40, 0, 1);
    const surge = Math.sin(t * 14.5) * 6.5 * moveEnv;
    const slopeDist = _clamp(kin.slopeDeg * 0.4, -10, 10);
    const thrustPitch = _clamp(fwdAccel / 150, -8, 8);
    torsoPitchDeg = Number((surge * 0.4 + thrustPitch + slopeDist * 0.5).toFixed(2));
    spineArchDeg = Number((Math.sin(t * 7.25) * 11 * moveEnv + Math.abs(surge) * 1.1).toFixed(2));
    torsoAngles.thorax = Number((surge * 0.45 + slopeDist * 0.35).toFixed(2));
    torsoAngles.mesothorax = Number((-surge * 0.65 + Math.sin(t * 4.8) * 6).toFixed(2));
    torsoAngles.abdomen = Number((Math.sin(t * 4.8 + 0.6) * 8 - surge * 0.75).toFixed(2));
    torsoAngles.head = Number(((Number(s.gazeHeadDeg) || 0) * 0.55 + Math.cos(t * 5.3) * 5).toFixed(2));
    torsoAngles["antenna-l"] = Number((Math.sin(t * 11.5) * 22 - fwdAccel / 20).toFixed(2));
    torsoAngles["antenna-r"] = Number((Math.cos(t * 10.3) * 22 - fwdAccel / 20).toFixed(2));
    const vol = _volumePair(1.0 + Math.sin(t * 14.5) * 0.03 * moveEnv, 0.08);
    bodyScaleX = vol.sx;
    bodyScaleY = vol.sy;
    headWorldDeg = torsoPitchDeg + torsoAngles.thorax + torsoAngles.head;
    tipLagDeg = Number((torsoAngles["antenna-l"] * 0.8).toFixed(2));
  } else if (family === "butterfly") {
    const onF = s.onFlower ? 1 : 0;
    const fly = 1 - onF;
    const wf = Math.sin(wingPhase);
    const wh = Math.sin(wingPhase - 0.65);
    const bankDeg = _clamp(kin.vy * 0.14 + kin.curvature * 520, -28, 28) * fly;
    const pump = -Math.sin(wingPhase - 0.7) * 16.0 * fly;
    wingVelDeg = Number((Math.cos(wingPhase) * flapHz * 38 * fly).toFixed(2));
    tipLagDeg = Number((_clamp(-wingVelDeg * 0.06, -28, 28) + pump * 0.4).toFixed(2));
    torsoPitchDeg = Number((bankDeg + Math.sin(t * 3.2) * 5.5).toFixed(2));
    torsoBobPx = Number((Math.sin(wingPhase - 0.5) * 6.0 * fly).toFixed(2));
    spineArchDeg = Number((pump * 1.15).toFixed(2));
    torsoAngles.thorax = Number((pump * 0.45).toFixed(2));
    torsoAngles.head = Number((Math.sin(t * 2.7) * 8 - pump * 0.3).toFixed(2));
    torsoAngles["abdomen-1"] = Number((pump * 0.85).toFixed(2));
    torsoAngles["abdomen-2"] = Number((pump * 1.25).toFixed(2));
    const vol = _volumePair(1.0 + wf * 0.05 * fly, 0.10);
    bodyScaleX = vol.sx;
    bodyScaleY = vol.sy;
    headWorldDeg = torsoPitchDeg + torsoAngles.thorax + torsoAngles.head;
    const foreDeg = _lerp(wf * 40, Math.sin(t * 5.2) * 16, onF);
    const hindDeg = _lerp(wh * 32, Math.sin(t * 5.2 - 0.5) * 12, onF);
    const scX = _lerp(0.28 + 0.72 * (0.5 + 0.5 * wf), 0.62 + 0.30 * (0.5 + 0.5 * Math.sin(t * 5.2)), onF);
    layerAngles["near-forewing"] = { "forewing-inner": Number(foreDeg.toFixed(2)), "forewing-tip": Number((foreDeg * 0.65 + tipLagDeg * 0.5).toFixed(2)), scaleX: Number(scX.toFixed(3)) };
    layerAngles["near-hindwing"] = { "hindwing-inner": Number(hindDeg.toFixed(2)), "hindwing-tip": Number((hindDeg * 0.58 + tipLagDeg * 0.4).toFixed(2)), scaleX: Number(Math.min(1, scX + 0.08).toFixed(3)) };
    layerAngles["far-forewing"] = { "forewing-inner": Number((-foreDeg * 0.85 - 12).toFixed(2)), "forewing-tip": Number((-foreDeg * 0.55 - tipLagDeg * 0.4).toFixed(2)), scaleX: Number((scX * 0.94).toFixed(3)) };
    layerAngles["far-hindwing"] = { "hindwing-inner": Number((-hindDeg * 0.85 - 10).toFixed(2)), "hindwing-tip": Number((-hindDeg * 0.5 - tipLagDeg * 0.3).toFixed(2)), scaleX: Number(Math.min(1, scX + 0.04).toFixed(3)) };
  } else {
    // water / serpent / swimmer: traveling hydrodynamic propulsion wave + curvature steering
    const thrust = _clamp(kin.speed / 95, 0.25, 1.4);
    const wHz = 1.6 + thrust * 2.2;
    const curveBend = _clamp(kin.curvature * 1400, -28, 28);
    const pitchDegRaw = kin.speed > 5
      ? (Math.atan2(kin.vy, Math.max(25, Math.abs(kin.vx))) * 180) / Math.PI
      : 0;
    torsoPitchDeg = Number(
      _clamp(pitchDegRaw * (medium.id === "water" ? 0.65 : 0.25), -35, 35).toFixed(2)
    );
    torsoBobPx = Number((Math.sin(t * 1.4) * (medium.id === "water" ? 4.5 : 1.0)).toFixed(2));
    const amp = 14 * thrust;
    torsoAngles["seg-0"] = Number((Math.sin(t * Math.PI * 2 * wHz) * amp * 0.6 + curveBend * 0.4).toFixed(2));
    torsoAngles["head-fangs"] = Number((-torsoAngles["seg-0"] * 0.55 + curveBend * 0.35).toFixed(2));
    torsoAngles["seg-1"] = Number((Math.sin(t * Math.PI * 2 * wHz - 1.1) * amp * 0.9 + curveBend * 0.55).toFixed(2));
    torsoAngles["seg-2"] = Number((Math.sin(t * Math.PI * 2 * wHz - 2.2) * amp * 1.2 + curveBend * 0.7).toFixed(2));
    torsoAngles["seg-3"] = Number((Math.sin(t * Math.PI * 2 * wHz - 3.3) * amp * 1.5 + curveBend * 0.85).toFixed(2));
    spineArchDeg = Number((Math.abs(torsoAngles["seg-1"] - torsoAngles["seg-2"]) + Math.abs(curveBend)).toFixed(2));
    const vol = _volumePair(1.0 + Math.sin(t * Math.PI * 2 * wHz) * 0.03, medium.maxSquash);
    bodyScaleX = vol.sx;
    bodyScaleY = vol.sy;
    headWorldDeg = torsoPitchDeg + torsoAngles["seg-0"] + torsoAngles["head-fangs"];
    tipLagDeg = Number((torsoAngles["seg-3"] - torsoAngles["seg-0"]).toFixed(2));
  }

  // Universal manifold projection guarantees |torsoPitchDeg - eqPitchDeg| < 22 deg for ALL families
  const postureActive =
    (medium.id === "water" && kin.speed > 25) ||
    (medium.id === "air" && kin.airborne && (kin.perched || 0) <= 0.5 && kin.speed > 45) ||
    (medium.id === "ground" && kin.airborne && kin.speed > 55);
  if (postureActive) {
    const eqPitch = computeEquilibriumPitchDeg({
      medium: medium.id,
      family,
      vx: kin.vx,
      vy: kin.vy,
      ax: kin.ax,
      ay: kin.ay,
      curvature: kin.curvature,
      airborne: kin.airborne,
      perched: kin.perched,
    });
    torsoPitchDeg = projectPitchToManifold(torsoPitchDeg, eqPitch, 22);
  }

  // Generic secondary joint motion for all un-targeted non-torso layers when rigSpec is provided
  if (s.rigSpec) {
    _populateFallbackLayerAngles(s.rigSpec, layerAngles, footTargets, kin, t, String(s.actorId || family));
  }

  return {
    medium: medium.id,
    family,
    kinematics: kin,
    torsoPitchDeg: Number(torsoPitchDeg.toFixed(2)),
    torsoBobPx: Number(torsoBobPx.toFixed(2)),
    bodyScaleX,
    bodyScaleY,
    torsoAngles,
    layerAngles,
    physicsTelemetry: {
      t: Number(t.toFixed(3)),
      worldX: kin.wx,
      worldY: kin.wy,
      vx: kin.vx,
      vy: kin.vy,
      ax: kin.ax,
      ay: kin.ay,
      curvature: kin.curvature,
      medium: medium.id,
      family,
      airborne: kin.airborne,
      perched: kin.perched,
      upright: kin.upright,
      spineArchDeg: Number(spineArchDeg.toFixed(2)),
      torsoPitchDeg: Number(torsoPitchDeg.toFixed(2)),
      headWorldDeg: Number(headWorldDeg.toFixed(2)),
      wingVelDeg,
      tipLagDeg: Number(tipLagDeg.toFixed(2)),
      landingPulse01: kin.landingPulse01,
      squashArea: Number((bodyScaleX * bodyScaleY).toFixed(4)),
      parentRotDegApplied: Number(parentRotDegApplied.toFixed(2)),
      parentRotInherited: true,
    },
  };
}

module.exports = {
  MEDIUM_PROFILES,
  deriveKinematics,
  stepWholeBodyPhysics,
};
