#!/usr/bin/env node
"use strict";

/**
 * Builds the 16-clip curated multi-species MotionSkeletonClip v2 library under:
 *   apps/video-studio/assets/motion-clips/*.motion.json
 *
 * Covers 5 anatomical families:
 *   - Human (6): human-idle, human-walk, human-sprint, human-jump-glide, human-slash-combo, human-blink-dash
 *   - Mech (2): mech-walk, mech-heavy-stomp
 *   - Hexapod/Bug (3): bug-tripod-scurry, bug-cautious-creep, bug-alert-rear
 *   - Quadruped (3): quadruped-walk, quadruped-trot, quadruped-gallop
 *   - Flyer/Hopper (2): raptor-wingbeat-glide, hopper-crouch-leap
 *
 * Incorporates real MediaPipe Pose Landmarker stats when cached in ~/.cluster/data/video-studio/motion-clips/.
 */

import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  getBundledClipsDir,
  makeLoopSeamless,
  saveMotionClip,
} = require("../lib/motion-skeleton-clip");

const TAU = Math.PI * 2;
const DEG = (x) => Math.round(x * 100) / 100;
const N = 37; // 36 intervals + closing seam sample

function _smooth(u) {
  const t = Math.max(0, Math.min(1, u));
  return t * t * (3 - 2 * t);
}

function _cyc(fn, n = N) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(fn(i / (n - 1)));
  return out;
}

/**
 * Asymmetric leg stride curve with realistic contact stance sweep and fast swing fold.
 * Convention: +upperDeg = thigh forward (+X), lowerDeg = negative knee flexion (shin folds back).
 */
function _humanLeg(phase, opts = {}) {
  const p = ((phase % 1) + 1) % 1;
  const duty = opts.duty || 0.50;
  const fwdDeg = opts.fwdDeg ?? 32;
  const backDeg = opts.backDeg ?? -28;
  const stanceKneeDeg = opts.stanceKneeDeg ?? -12;
  const swingKneeDeg = opts.swingKneeDeg ?? -68;
  const hydraulic = Boolean(opts.hydraulic);

  if (p < duty) {
    // Stance: foot planted, thigh sweeps smoothly from fwdDeg to backDeg
    const s = p / duty;
    const ease = hydraulic ? (s < 0.12 ? s / 0.12 * 0.12 : s) : s;
    const upper = fwdDeg + (backDeg - fwdDeg) * ease;
    // Slight absorption flex peaking at s=0.32, straighter at contact/pushoff
    const absorb = Math.sin(s * Math.PI);
    const knee = stanceKneeDeg * (0.45 + 0.85 * absorb);
    return { upper: DEG(upper), lower: DEG(Math.min(-3, knee)), contact: true };
  }
  // Swing: thigh drives forward quickly, knee bends deeply to clear ground, extends near touch-down
  const s = (p - duty) / (1 - duty);
  const eased = hydraulic ? _smooth(s) : _smooth(s * 0.96 + 0.04 * Math.sin(s * Math.PI));
  const upper = backDeg + (fwdDeg - backDeg) * eased;
  const fold = Math.sin(Math.pow(s, 0.72) * Math.PI);
  const knee = -8 + (swingKneeDeg + 8) * fold;
  return { upper: DEG(upper), lower: DEG(Math.min(-3, knee)), contact: false };
}

function _humanArm(phase, opts = {}) {
  const p = ((phase % 1) + 1) % 1;
  const fwd = opts.fwdDeg ?? 36;
  const back = opts.backDeg ?? -32;
  const elbowBase = opts.elbowBaseDeg ?? 28; // positive = forearm bends forward (+X)
  const elbowAmp = opts.elbowAmpDeg ?? 24;
  const wave = Math.sin(p * TAU);
  const upper = (fwd + back) * 0.5 + (fwd - back) * 0.5 * wave;
  const elbow = elbowBase + elbowAmp * (0.5 + 0.5 * wave);
  return { upper: DEG(upper), lower: DEG(elbow) };
}

function _loadMpRefInfo(clipId) {
  const p = path.join(os.homedir(), ".cluster", "data", "video-studio", "motion-clips", `${clipId}.motion.json`);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

function buildHumanSprint() {
  const mp = _loadMpRefInfo("real-mp-human-run");
  const refNote = mp
    ? ` Calibrated to MediaPipe real-human-run extraction (upperRange ~${Math.round(mp.summary.boneRanges["near-leg"].upperRangeDeg)}°, lowerRange ~${Math.round(mp.summary.boneRanges["near-leg"].lowerRangeDeg)}°).`
    : "";
  const dur = 0.66;
  const legN = _cyc((u) => _humanLeg(u, { duty: 0.42, fwdDeg: 44, backDeg: -40, stanceKneeDeg: -16, swingKneeDeg: -96 }));
  const legF = _cyc((u) => _humanLeg(u + 0.5, { duty: 0.42, fwdDeg: 44, backDeg: -40, stanceKneeDeg: -16, swingKneeDeg: -96 }));
  const armN = _cyc((u) => _humanArm(u + 0.5, { fwdDeg: 48, backDeg: -42, elbowBaseDeg: 38, elbowAmpDeg: 42 }));
  const armF = _cyc((u) => _humanArm(u, { fwdDeg: 48, backDeg: -42, elbowBaseDeg: 38, elbowAmpDeg: 42 }));
  const bob = _cyc((u) => DEG(-0.032 * Math.cos(u * TAU * 2) - 0.008)); // double-freq flight/absorb
  return makeLoopSeamless({
    clipId: "human-sprint",
    label: "Human Athletic Sprint",
    family: "hero_humanoid_25d",
    action: "run",
    source: mp ? "mediapipe-calibrated" : "procedural-biomech",
    sourceRefId: mp ? mp.sourceRefId : null,
    fps: 54,
    durationSec: dur,
    cycleHz: 1 / dur,
    dutyRatio: 0.42,
    stridePxNorm: 1.05,
    bounceMode: "double-frequency-absorption",
    torso: {
      pitchDeg: _cyc((u) => DEG(11.5 + 2.8 * Math.sin(u * TAU * 2))),
      bobNorm: bob,
      spineArchDeg: _cyc((u) => DEG(8.0 + 4.5 * Math.sin(u * TAU * 2))),
      headCounterPitchDeg: _cyc((u) => DEG(-7.5 - 1.5 * Math.sin(u * TAU * 2))),
      squashX: _cyc((u) => DEG(1 + 0.045 * Math.cos(u * TAU * 2))),
      squashY: _cyc((u) => DEG(1 - 0.045 * Math.cos(u * TAU * 2))),
    },
    bones: {
      "near-leg": { role: "ik-leg", bendDir: -1, upperDeg: legN.map((x) => x.upper), lowerDeg: legN.map((x) => x.lower) },
      "far-leg": { role: "ik-leg", bendDir: -1, upperDeg: legF.map((x) => x.upper), lowerDeg: legF.map((x) => x.lower) },
      "near-arm": { role: "ik-leg", bendDir: -1, upperDeg: armN.map((x) => x.upper), lowerDeg: armN.map((x) => x.lower) },
      "far-arm": { role: "ik-leg", bendDir: -1, upperDeg: armF.map((x) => x.upper), lowerDeg: armF.map((x) => x.lower) },
    },
    contacts: {
      "near-leg": legN.map((x) => x.contact),
      "far-leg": legF.map((x) => x.contact),
    },
    notes: "High-energy athletic sprint with brief flight phase, double-freq absorption dip, forward lean, counter-pitched head, and bent-elbow arm pump." + refNote,
  });
}

function buildHumanWalk() {
  const dur = 1.04;
  const legN = _cyc((u) => _humanLeg(u, { duty: 0.62, fwdDeg: 26, backDeg: -24, stanceKneeDeg: -8, swingKneeDeg: -52 }));
  const legF = _cyc((u) => _humanLeg(u + 0.5, { duty: 0.62, fwdDeg: 26, backDeg: -24, stanceKneeDeg: -8, swingKneeDeg: -52 }));
  const armN = _cyc((u) => _humanArm(u + 0.5, { fwdDeg: 24, backDeg: -22, elbowBaseDeg: 14, elbowAmpDeg: 18 }));
  const armF = _cyc((u) => _humanArm(u, { fwdDeg: 24, backDeg: -22, elbowBaseDeg: 14, elbowAmpDeg: 18 }));
  return makeLoopSeamless({
    clipId: "human-walk",
    label: "Human Natural Walk (Inverted Pendulum)",
    family: "hero_humanoid_25d",
    action: "walk",
    source: "procedural-biomech",
    fps: 35,
    durationSec: dur,
    cycleHz: 1 / dur,
    dutyRatio: 0.62,
    stridePxNorm: 0.72,
    bounceMode: "inverted-pendulum",
    torso: {
      pitchDeg: _cyc((u) => DEG(3.8 + 4.8 * Math.sin(u * TAU * 2))),
      bobNorm: _cyc((u) => DEG(0.018 * Math.cos(u * TAU * 2))), // highest at mid-stance passing
      spineArchDeg: _cyc((u) => DEG(2.5 + 5.8 * Math.sin(u * TAU * 2))),
      headCounterPitchDeg: _cyc((u) => DEG(-3.2 - 3.6 * Math.sin(u * TAU * 2))),
      squashX: _cyc((u) => DEG(1 - 0.018 * Math.cos(u * TAU * 2))),
      squashY: _cyc((u) => DEG(1 + 0.018 * Math.cos(u * TAU * 2))),
    },
    bones: {
      "near-leg": { role: "ik-leg", bendDir: -1, upperDeg: legN.map((x) => x.upper), lowerDeg: legN.map((x) => x.lower) },
      "far-leg": { role: "ik-leg", bendDir: -1, upperDeg: legF.map((x) => x.upper), lowerDeg: legF.map((x) => x.lower) },
      "near-arm": { role: "ik-leg", bendDir: -1, upperDeg: armN.map((x) => x.upper), lowerDeg: armN.map((x) => x.lower) },
      "far-arm": { role: "ik-leg", bendDir: -1, upperDeg: armF.map((x) => x.upper), lowerDeg: armF.map((x) => x.lower) },
    },
    contacts: {
      "near-leg": legN.map((x) => x.contact),
      "far-leg": legF.map((x) => x.contact),
    },
    notes: "Classic Muybridge inverted-pendulum walk with double-support overlap (0.62 duty) and relaxed arm counter-swing.",
  });
}

function buildHumanIdle() {
  const dur = 2.4;
  return makeLoopSeamless({
    clipId: "human-idle",
    label: "Human Breathing Idle",
    family: "hero_humanoid_25d",
    action: "idle",
    source: "procedural-biomech",
    fps: 15,
    durationSec: dur,
    cycleHz: 1 / dur,
    dutyRatio: 1.0,
    stridePxNorm: 0,
    bounceMode: "breathing",
    torso: {
      pitchDeg: _cyc((u) => DEG(1.6 + 1.5 * Math.sin(u * TAU))),
      bobNorm: _cyc((u) => DEG(0.006 * Math.sin(u * TAU))),
      spineArchDeg: _cyc((u) => DEG(1.5 + 2.4 * Math.sin(u * TAU))),
      headCounterPitchDeg: _cyc((u) => DEG(-1.2 - 1.0 * Math.sin(u * TAU - 0.35))),
      squashX: _cyc((u) => DEG(1 + 0.012 * Math.sin(u * TAU))),
      squashY: _cyc((u) => DEG(1 - 0.012 * Math.sin(u * TAU))),
    },
    bones: {
      "near-leg": {
        role: "ik-leg",
        bendDir: -1,
        upperDeg: _cyc((u) => DEG(7 + 1.2 * Math.sin(u * TAU))),
        lowerDeg: _cyc((u) => DEG(-9 - 1.6 * Math.sin(u * TAU))),
      },
      "far-leg": {
        role: "ik-leg",
        bendDir: -1,
        upperDeg: _cyc((u) => DEG(-6 + 1.0 * Math.sin(u * TAU))),
        lowerDeg: _cyc((u) => DEG(-7 - 1.2 * Math.sin(u * TAU))),
      },
      "near-arm": {
        role: "ik-leg",
        bendDir: -1,
        upperDeg: _cyc((u) => DEG(6 + 2.8 * Math.sin(u * TAU - 0.2))),
        lowerDeg: _cyc((u) => DEG(18 + 3.5 * Math.sin(u * TAU - 0.4))),
      },
      "far-arm": {
        role: "ik-leg",
        bendDir: -1,
        upperDeg: _cyc((u) => DEG(-4 - 2.4 * Math.sin(u * TAU - 0.2))),
        lowerDeg: _cyc((u) => DEG(14 + 3.0 * Math.sin(u * TAU - 0.4))),
      },
    },
    contacts: {
      "near-leg": _cyc(() => true),
      "far-leg": _cyc(() => true),
    },
    notes: "Grounded athletic breathing idle with subtle weight sway and relaxed bent knees/elbows.",
  });
}

function buildHumanJumpGlide() {
  const dur = 1.6;
  return {
    clipId: "human-jump-glide",
    label: "Human Jump & Glider Harness",
    family: "hero_humanoid_25d",
    action: "glide",
    source: "procedural-biomech",
    fps: 24,
    durationSec: dur,
    cycleHz: 1 / dur,
    loop: true,
    airborne: true,
    dutyRatio: 0,
    stridePxNorm: 0,
    bounceMode: "airborne-glide",
    torso: {
      pitchDeg: _cyc((u) => DEG(16 + 4.5 * Math.sin(u * TAU))),
      bobNorm: _cyc((u) => DEG(-0.04 + 0.025 * Math.sin(u * TAU))),
      spineArchDeg: _cyc((u) => DEG(9 + 4 * Math.sin(u * TAU))),
      headCounterPitchDeg: _cyc((u) => DEG(-12 - 2 * Math.sin(u * TAU))),
      squashX: _cyc((u) => DEG(1 - 0.02 * Math.sin(u * TAU))),
      squashY: _cyc((u) => DEG(1 + 0.02 * Math.sin(u * TAU))),
    },
    bones: {
      "near-leg": {
        role: "ik-leg", bendDir: -1,
        upperDeg: _cyc((u) => DEG(18 + 6 * Math.sin(u * TAU))),
        lowerDeg: _cyc((u) => DEG(-46 - 10 * Math.sin(u * TAU + 0.4))),
      },
      "far-leg": {
        role: "ik-leg", bendDir: -1,
        upperDeg: _cyc((u) => DEG(-14 + 5 * Math.sin(u * TAU + 0.6))),
        lowerDeg: _cyc((u) => DEG(-34 - 8 * Math.sin(u * TAU + 1.0))),
      },
      "near-arm": {
        role: "ik-leg", bendDir: -1,
        upperDeg: _cyc((u) => DEG(62 + 8 * Math.sin(u * TAU))),
        lowerDeg: _cyc((u) => DEG(28 + 5 * Math.sin(u * TAU))),
      },
      "far-arm": {
        role: "ik-leg", bendDir: -1,
        upperDeg: _cyc((u) => DEG(48 - 7 * Math.sin(u * TAU))),
        lowerDeg: _cyc((u) => DEG(22 + 5 * Math.sin(u * TAU))),
      },
    },
    contacts: {
      "near-leg": _cyc(() => false),
      "far-leg": _cyc(() => false),
    },
    notes: "Airborne jump-into-glider posture with wind-drag trailing legs and braced overhead arms.",
  };
}

function buildHumanSlashCombo() {
  const dur = 0.9;
  const _armSlash = (u) => {
    if (u < 0.28) {
      const s = _smooth(u / 0.28);
      return { upper: DEG(15 - 88 * s), lower: DEG(18 + 58 * s) }; // windup
    }
    if (u < 0.50) {
      const s = _smooth((u - 0.28) / 0.22);
      return { upper: DEG(-73 + 172 * s), lower: DEG(76 - 68 * s) }; // explosive slash
    }
    const s = _smooth((u - 0.50) / 0.50);
    return { upper: DEG(99 - 84 * s), lower: DEG(8 + 10 * s) }; // follow-through settle
  };
  const armN = _cyc(_armSlash);
  return makeLoopSeamless({
    clipId: "human-slash-combo",
    label: "Human 3-Stage Melee Slash",
    family: "hero_humanoid_25d",
    action: "slash",
    source: "procedural-biomech",
    fps: 40,
    durationSec: dur,
    cycleHz: 1 / dur,
    dutyRatio: 0.9,
    stridePxNorm: 0.15,
    bounceMode: "anticipation-strike",
    torso: {
      pitchDeg: _cyc((u) => (u < 0.28 ? DEG(-10 * _smooth(u / 0.28)) : u < 0.50 ? DEG(-10 + 34 * _smooth((u - 0.28) / 0.22)) : DEG(24 * (1 - _smooth((u - 0.5) / 0.5))))),
      bobNorm: _cyc((u) => DEG(0.025 * Math.sin(u * Math.PI))),
      spineArchDeg: _cyc((u) => (u < 0.28 ? DEG(-12 * _smooth(u / 0.28)) : u < 0.50 ? DEG(-12 + 30 * _smooth((u - 0.28) / 0.22)) : DEG(18 * (1 - _smooth((u - 0.5) / 0.5))))),
      headCounterPitchDeg: _cyc((u) => DEG(-5 * Math.sin(u * Math.PI))),
      squashX: _cyc((u) => DEG(u >= 0.28 && u < 0.5 ? 1.07 : 0.99)),
      squashY: _cyc((u) => DEG(u >= 0.28 && u < 0.5 ? 0.93 : 1.01)),
    },
    bones: {
      "near-leg": {
        role: "ik-leg", bendDir: -1,
        upperDeg: _cyc((u) => DEG(22 + 12 * Math.sin(u * Math.PI))),
        lowerDeg: _cyc((u) => DEG(-28 - 10 * Math.sin(u * Math.PI))),
      },
      "far-leg": {
        role: "ik-leg", bendDir: -1,
        upperDeg: _cyc((u) => DEG(-20 - 10 * Math.sin(u * Math.PI))),
        lowerDeg: _cyc((u) => DEG(-18 - 8 * Math.sin(u * Math.PI))),
      },
      "near-arm": { role: "ik-leg", bendDir: -1, upperDeg: armN.map((x) => x.upper), lowerDeg: armN.map((x) => x.lower) },
      "far-arm": {
        role: "ik-leg", bendDir: -1,
        upperDeg: _cyc((u) => DEG(-18 - 22 * Math.sin(u * Math.PI))),
        lowerDeg: _cyc((u) => DEG(34 + 20 * Math.sin(u * Math.PI))),
      },
    },
    contacts: {
      "near-leg": _cyc(() => true),
      "far-leg": _cyc((u) => u < 0.26 || u > 0.58),
    },
    notes: "3-stage anticipation -> explosive strike -> follow-through melee slash curve shared with Blink the End.",
  });
}

function buildHumanBlinkDash() {
  const dur = 0.55;
  return makeLoopSeamless({
    clipId: "human-blink-dash",
    label: "Human Blink Dash Surge",
    family: "hero_humanoid_25d",
    action: "blink",
    source: "procedural-biomech",
    fps: 48,
    durationSec: dur,
    cycleHz: 1 / dur,
    dutyRatio: 0.2,
    airborne: false,
    stridePxNorm: 1.4,
    bounceMode: "dash-surge",
    torso: {
      pitchDeg: _cyc((u) => DEG(28 + 10 * Math.sin(u * Math.PI))),
      bobNorm: _cyc((u) => DEG(-0.015 * Math.sin(u * Math.PI))),
      spineArchDeg: _cyc((u) => DEG(18 + 6 * Math.sin(u * Math.PI))),
      headCounterPitchDeg: _cyc((u) => DEG(-22 - 4 * Math.sin(u * Math.PI))),
      squashX: _cyc((u) => DEG(1.08 + 0.05 * Math.sin(u * Math.PI))),
      squashY: _cyc((u) => DEG(0.92 - 0.04 * Math.sin(u * Math.PI))),
    },
    bones: {
      "near-leg": {
        role: "ik-leg", bendDir: -1,
        upperDeg: _cyc((u) => DEG(38 - 18 * Math.sin(u * Math.PI))),
        lowerDeg: _cyc((u) => DEG(-72 + 12 * Math.sin(u * Math.PI))),
      },
      "far-leg": {
        role: "ik-leg", bendDir: -1,
        upperDeg: _cyc((u) => DEG(-48 - 12 * Math.sin(u * Math.PI))),
        lowerDeg: _cyc((u) => DEG(-34 - 14 * Math.sin(u * Math.PI))),
      },
      "near-arm": {
        role: "ik-leg", bendDir: -1,
        upperDeg: _cyc((u) => DEG(-58 - 14 * Math.sin(u * Math.PI))),
        lowerDeg: _cyc((u) => DEG(22 + 8 * Math.sin(u * Math.PI))),
      },
      "far-arm": {
        role: "ik-leg", bendDir: -1,
        upperDeg: _cyc((u) => DEG(-46 + 10 * Math.sin(u * Math.PI))),
        lowerDeg: _cyc((u) => DEG(30 + 6 * Math.sin(u * Math.PI))),
      },
    },
    contacts: {
      "near-leg": _cyc((u) => u < 0.14 || u > 0.86),
      "far-leg": _cyc(() => false),
    },
    notes: "High-lean horizontal teleport dash pose with tucked drive leg and swept arms.",
  });
}

function buildMechWalk() {
  const dur = 1.38;
  const legN = _cyc((u) => _humanLeg(u, { duty: 0.68, fwdDeg: 25, backDeg: -22, stanceKneeDeg: -10, swingKneeDeg: -50, hydraulic: true }));
  const legF = _cyc((u) => _humanLeg(u + 0.5, { duty: 0.68, fwdDeg: 25, backDeg: -22, stanceKneeDeg: -10, swingKneeDeg: -50, hydraulic: true }));
  const armN = _cyc((u) => _humanArm(u + 0.5, { fwdDeg: 18, backDeg: -14, elbowBaseDeg: 32, elbowAmpDeg: 12 }));
  const armF = _cyc((u) => _humanArm(u, { fwdDeg: 18, backDeg: -14, elbowBaseDeg: 32, elbowAmpDeg: 12 }));
  return makeLoopSeamless({
    clipId: "mech-walk",
    label: "Heavy Mech Hydraulic Walk",
    family: "mech",
    action: "walk",
    source: "procedural-biomech",
    fps: 26,
    durationSec: dur,
    cycleHz: 1 / dur,
    dutyRatio: 0.68,
    stridePxNorm: 0.66,
    bounceMode: "hydraulic-recoil",
    torso: {
      pitchDeg: _cyc((u) => DEG(4.5 + 4.8 * Math.cos(u * TAU * 2))),
      bobNorm: _cyc((u) => DEG(0.012 * Math.sin(u * TAU * 2 - 0.5))),
      spineArchDeg: _cyc((u) => DEG(2.5 + 5.8 * Math.sin(u * TAU * 2))),
      headCounterPitchDeg: _cyc((u) => DEG(-4.2 - 3.8 * Math.cos(u * TAU * 2))),
      squashX: _cyc((u) => DEG(1 + 0.025 * Math.max(0, Math.sin(u * TAU * 2)))),
      squashY: _cyc((u) => DEG(1 - 0.025 * Math.max(0, Math.sin(u * TAU * 2)))),
    },
    bones: {
      "near-leg": { role: "ik-leg", bendDir: -1, upperDeg: legN.map((x) => x.upper), lowerDeg: legN.map((x) => x.lower) },
      "far-leg": { role: "ik-leg", bendDir: -1, upperDeg: legF.map((x) => x.upper), lowerDeg: legF.map((x) => x.lower) },
      "near-arm": { role: "ik-leg", bendDir: -1, upperDeg: armN.map((x) => x.upper), lowerDeg: armN.map((x) => x.lower) },
      "far-arm": { role: "ik-leg", bendDir: -1, upperDeg: armF.map((x) => x.upper), lowerDeg: armF.map((x) => x.lower) },
    },
    contacts: {
      "near-leg": legN.map((x) => x.contact),
      "far-leg": legF.map((x) => x.contact),
    },
    notes: "Heavy armored bipedal mech walk with level stabilized chassis, 0.68 duty ratio, and hydraulic overshoot recoil.",
  });
}

function buildMechHeavyStomp() {
  const dur = 1.8;
  const legN = _cyc((u) => _humanLeg(u, { duty: 0.72, fwdDeg: 28, backDeg: -22, stanceKneeDeg: -16, swingKneeDeg: -68, hydraulic: true }));
  const legF = _cyc((u) => _humanLeg(u + 0.5, { duty: 0.72, fwdDeg: 28, backDeg: -22, stanceKneeDeg: -16, swingKneeDeg: -68, hydraulic: true }));
  return makeLoopSeamless({
    clipId: "mech-heavy-stomp",
    label: "Heavy Mech Ground Stomp",
    family: "mech",
    action: "stomp",
    source: "procedural-biomech",
    fps: 20,
    durationSec: dur,
    cycleHz: 1 / dur,
    dutyRatio: 0.72,
    stridePxNorm: 0.58,
    bounceMode: "heavy-stomp",
    torso: {
      pitchDeg: _cyc((u) => DEG(5.5 + 3.2 * Math.cos(u * TAU * 2))),
      bobNorm: _cyc((u) => DEG(0.022 * Math.sin(u * TAU * 2))),
      spineArchDeg: _cyc((u) => DEG(3.5 + 3.2 * Math.sin(u * TAU * 2))),
      headCounterPitchDeg: _cyc((u) => DEG(-5.0)),
      squashX: _cyc((u) => DEG(1 + 0.045 * Math.pow(Math.max(0, Math.sin(u * TAU * 2)), 2))),
      squashY: _cyc((u) => DEG(1 - 0.045 * Math.pow(Math.max(0, Math.sin(u * TAU * 2)), 2))),
    },
    bones: {
      "near-leg": { role: "ik-leg", bendDir: -1, upperDeg: legN.map((x) => x.upper), lowerDeg: legN.map((x) => x.lower) },
      "far-leg": { role: "ik-leg", bendDir: -1, upperDeg: legF.map((x) => x.upper), lowerDeg: legF.map((x) => x.lower) },
      "near-arm": { role: "ik-leg", bendDir: -1, upperDeg: _cyc((u) => DEG(20 - 14 * Math.sin(u * TAU))), lowerDeg: _cyc(() => DEG(42)) },
      "far-arm": { role: "ik-leg", bendDir: -1, upperDeg: _cyc((u) => DEG(20 + 14 * Math.sin(u * TAU))), lowerDeg: _cyc(() => DEG(42)) },
    },
    contacts: {
      "near-leg": legN.map((x) => x.contact),
      "far-leg": legF.map((x) => x.contact),
    },
    notes: "High-mass mech stomp with high knee lift and pronounced landing compression.",
  });
}

function _bugTripodClip(clipId, label, action, dur, ampDeg, duty) {
  // Alternating tripod A = (near-front, far-mid, near-hind), B = (far-front, near-mid, far-hind)
  const _leg = (phase, baseOff, bendDir) => {
    const p = ((phase % 1) + 1) % 1;
    const contact = p < duty;
    const sweep = contact
      ? 1 - 2 * (p / duty)
      : -1 + 2 * _smooth((p - duty) / (1 - duty));
    const lift = contact ? 0 : Math.sin(((p - duty) / (1 - duty)) * Math.PI);
    return {
      upper: DEG(baseOff + sweep * ampDeg),
      lower: DEG(bendDir * (18 + lift * 36)),
      contact,
    };
  };
  const tracks = {
    "near-leg-front": { p: 0.0, off: 46, bd: -1 },
    "far-leg-mid": { p: 0.0, off: 6, bd: 1 },
    "near-leg-hind": { p: 0.0, off: -42, bd: 1 },
    "far-leg-front": { p: 0.5, off: 46, bd: -1 },
    "near-leg-mid": { p: 0.5, off: 6, bd: 1 },
    "far-leg-hind": { p: 0.5, off: -42, bd: 1 },
  };
  const bones = {};
  const contacts = {};
  for (const [id, cfg] of Object.entries(tracks)) {
    const arr = _cyc((u) => _leg(u + cfg.p, cfg.off, cfg.bd));
    bones[id] = { role: "ik-leg", bendDir: cfg.bd, upperDeg: arr.map((x) => x.upper), lowerDeg: arr.map((x) => x.lower) };
    contacts[id] = arr.map((x) => x.contact);
  }
  return makeLoopSeamless({
    clipId,
    label,
    family: "hexapod",
    action,
    source: "procedural-biomech",
    fps: 36,
    durationSec: dur,
    cycleHz: 1 / dur,
    dutyRatio: duty,
    stridePxNorm: action === "scurry" ? 0.44 : 0.28,
    bounceMode: "flat-tripod",
    torso: {
      pitchDeg: _cyc((u) => DEG(2.5 + 2.2 * Math.sin(u * TAU * 2))),
      bobNorm: _cyc((u) => DEG(0.008 * Math.sin(u * TAU * 2))),
      spineArchDeg: _cyc((u) => DEG(3.2 * Math.sin(u * TAU * 2))),
      headCounterPitchDeg: _cyc((u) => DEG(-1.5 * Math.sin(u * TAU * 2))),
      squashX: _cyc((u) => DEG(1 + 0.015 * Math.sin(u * TAU * 2))),
      squashY: _cyc((u) => DEG(1 - 0.015 * Math.sin(u * TAU * 2))),
    },
    bones,
    contacts,
    notes: "Alternating hexapod tripod gait keeping thorax flat and low with snappy swing recovery.",
  });
}

function buildBugAlertRear() {
  const dur = 1.2;
  const rear = _cyc((u) => Math.sin(u * Math.PI));
  return makeLoopSeamless({
    clipId: "bug-alert-rear",
    label: "Beetle Alert Rear-Up",
    family: "hexapod",
    action: "alert",
    source: "procedural-biomech",
    fps: 30,
    durationSec: dur,
    cycleHz: 1 / dur,
    dutyRatio: 0.67,
    stridePxNorm: 0,
    bounceMode: "alert-rear",
    torso: {
      pitchDeg: rear.map((r) => DEG(-18 * r)),
      bobNorm: rear.map((r) => DEG(-0.025 * r)),
      spineArchDeg: rear.map((r) => DEG(-14 * r)),
      headCounterPitchDeg: rear.map((r) => DEG(8 * r)),
      squashX: rear.map((r) => DEG(1 - 0.02 * r)),
      squashY: rear.map((r) => DEG(1 + 0.02 * r)),
    },
    bones: {
      "near-leg-front": { role: "ik-leg", bendDir: -1, upperDeg: rear.map((r) => DEG(18 + 38 * r)), lowerDeg: rear.map((r) => DEG(-22 - 36 * r)) },
      "far-leg-front": { role: "ik-leg", bendDir: -1, upperDeg: rear.map((r) => DEG(14 + 34 * r)), lowerDeg: rear.map((r) => DEG(-20 - 30 * r)) },
      "near-leg-mid": { role: "ik-leg", bendDir: 1, upperDeg: rear.map((r) => DEG(-6 * r)), lowerDeg: rear.map((r) => DEG(18 + 8 * r)) },
      "far-leg-mid": { role: "ik-leg", bendDir: 1, upperDeg: rear.map((r) => DEG(-6 * r)), lowerDeg: rear.map((r) => DEG(18 + 8 * r)) },
      "near-leg-hind": { role: "ik-leg", bendDir: 1, upperDeg: rear.map((r) => DEG(-22 - 10 * r)), lowerDeg: rear.map((r) => DEG(20 + 16 * r)) },
      "far-leg-hind": { role: "ik-leg", bendDir: 1, upperDeg: rear.map((r) => DEG(-22 - 10 * r)), lowerDeg: rear.map((r) => DEG(20 + 16 * r)) },
    },
    contacts: {
      "near-leg-front": rear.map((r) => r < 0.2),
      "far-leg-front": rear.map((r) => r < 0.2),
      "near-leg-mid": _cyc(() => true),
      "far-leg-mid": _cyc(() => true),
      "near-leg-hind": _cyc(() => true),
      "far-leg-hind": _cyc(() => true),
    },
    notes: "Defensive hexapod threat posture raising front legs off the floor while hind/mid legs brace.",
  });
}

function _quadClip(clipId, label, action, dur, phaseOffsets, ampDeg, duty, bobAmp, spineAmp) {
  const _leg = (phase) => {
    const p = ((phase % 1) + 1) % 1;
    const contact = p < duty;
    const sweep = contact ? 1 - 2 * (p / duty) : -1 + 2 * _smooth((p - duty) / (1 - duty));
    const lift = contact ? 0 : Math.sin(((p - duty) / (1 - duty)) * Math.PI);
    return {
      upper: DEG(sweep * ampDeg),
      lower: DEG(-12 - lift * (ampDeg * 1.45)),
      contact,
    };
  };
  const bones = {};
  const contacts = {};
  for (const [id, off] of Object.entries(phaseOffsets)) {
    const arr = _cyc((u) => _leg(u + off));
    bones[id] = { role: "ik-leg", bendDir: 1, upperDeg: arr.map((x) => x.upper), lowerDeg: arr.map((x) => x.lower) };
    contacts[id] = arr.map((x) => x.contact);
  }
  return makeLoopSeamless({
    clipId,
    label,
    family: "quadruped",
    action,
    source: "procedural-biomech",
    fps: 36,
    durationSec: dur,
    cycleHz: 1 / dur,
    dutyRatio: duty,
    stridePxNorm: action === "gallop" ? 1.15 : action === "trot" ? 0.85 : 0.62,
    bounceMode: action === "gallop" ? "spine-flex-gallop" : "diagonal-pair",
    torso: {
      pitchDeg: _cyc((u) => DEG(bobAmp * 160 * Math.sin(u * TAU))),
      bobNorm: _cyc((u) => DEG(-bobAmp * Math.cos(u * TAU * (action === "gallop" ? 1 : 2)))),
      spineArchDeg: _cyc((u) => DEG(spineAmp * Math.sin(u * TAU))),
      headCounterPitchDeg: _cyc((u) => DEG(-bobAmp * 90 * Math.sin(u * TAU))),
      squashX: _cyc((u) => DEG(1 + 0.035 * Math.sin(u * TAU))),
      squashY: _cyc((u) => DEG(1 - 0.035 * Math.sin(u * TAU))),
    },
    bones,
    contacts,
    notes: `Quadruped ${action} gait with authentic footfall phase offsets and spinal flexion.`,
  });
}

function buildRaptorWingbeatGlide() {
  const dur = 1.15;
  return makeLoopSeamless({
    clipId: "raptor-wingbeat-glide",
    label: "Raptor Wingbeat & Glide",
    family: "raptor",
    action: "fly",
    source: "procedural-biomech",
    fps: 32,
    durationSec: dur,
    cycleHz: 1 / dur,
    airborne: true,
    dutyRatio: 0,
    stridePxNorm: 0,
    bounceMode: "wingbeat-lift",
    torso: {
      pitchDeg: _cyc((u) => DEG(6 + 8 * Math.sin(u * TAU - 0.5))),
      bobNorm: _cyc((u) => DEG(-0.04 * Math.sin(u * TAU - 0.7))),
      spineArchDeg: _cyc((u) => DEG(6 * Math.sin(u * TAU))),
      headCounterPitchDeg: _cyc((u) => DEG(-6 * Math.sin(u * TAU - 0.5))),
      squashX: _cyc((u) => DEG(1 + 0.025 * Math.sin(u * TAU))),
      squashY: _cyc((u) => DEG(1 - 0.025 * Math.sin(u * TAU))),
    },
    bones: {
      "near-wing": {
        role: "fk-wing", bendDir: 1,
        upperDeg: _cyc((u) => DEG(68 * Math.sin(u * TAU))),
        lowerDeg: _cyc((u) => DEG(32 * Math.sin(u * TAU - 0.8))),
      },
      "far-wing": {
        role: "fk-wing", bendDir: -1,
        upperDeg: _cyc((u) => DEG(64 * Math.sin(u * TAU))),
        lowerDeg: _cyc((u) => DEG(28 * Math.sin(u * TAU - 0.8))),
      },
      "near-talon": { role: "ik-leg", bendDir: -1, upperDeg: _cyc((u) => DEG(-28 + 6 * Math.sin(u * TAU))), lowerDeg: _cyc(() => DEG(-24)) },
      "far-talon": { role: "ik-leg", bendDir: -1, upperDeg: _cyc((u) => DEG(-24 + 5 * Math.sin(u * TAU))), lowerDeg: _cyc(() => DEG(-20)) },
    },
    contacts: {
      "near-talon": _cyc(() => false),
      "far-talon": _cyc(() => false),
    },
    notes: "Downstroke-delayed feathered wingbeat cycle with tucked trailing talons.",
  });
}

function buildHopperCrouchLeap() {
  const dur = 1.25;
  const leap = (u) => {
    if (u < 0.30) return { mode: "crouch", s: _smooth(u / 0.30) };
    if (u < 0.72) return { mode: "air", s: (u - 0.30) / 0.42 };
    return { mode: "land", s: (u - 0.72) / 0.28 };
  };
  return makeLoopSeamless({
    clipId: "hopper-crouch-leap",
    label: "Toad/Hopper Crouch & Leap",
    family: "hopper",
    action: "hop",
    source: "procedural-biomech",
    fps: 30,
    durationSec: dur,
    cycleHz: 1 / dur,
    dutyRatio: 0.58,
    stridePxNorm: 0.9,
    bounceMode: "ballistic-hop",
    torso: {
      pitchDeg: _cyc((u) => {
        const st = leap(u);
        if (st.mode === "crouch") return DEG(-6 + 18 * st.s);
        if (st.mode === "air") return DEG(12 - 36 * st.s);
        return DEG(-18 + 14 * _smooth(st.s));
      }),
      bobNorm: _cyc((u) => {
        const st = leap(u);
        if (st.mode === "crouch") return DEG(0.03 * st.s);
        if (st.mode === "air") return DEG(-0.14 * Math.sin(st.s * Math.PI));
        return DEG(0.035 * Math.sin(st.s * Math.PI));
      }),
      spineArchDeg: _cyc((u) => {
        const st = leap(u);
        return DEG(st.mode === "air" ? 12 * Math.sin(st.s * Math.PI) : -6);
      }),
      headCounterPitchDeg: _cyc(() => DEG(-4)),
      squashX: _cyc((u) => {
        const st = leap(u);
        if (st.mode === "crouch") return DEG(1 + 0.08 * st.s);
        if (st.mode === "air") return DEG(0.92);
        return DEG(1 + 0.09 * Math.sin(st.s * Math.PI));
      }),
      squashY: _cyc((u) => {
        const st = leap(u);
        if (st.mode === "crouch") return DEG(1 - 0.08 * st.s);
        if (st.mode === "air") return DEG(1.08);
        return DEG(1 - 0.09 * Math.sin(st.s * Math.PI));
      }),
    },
    bones: {
      "near-hind-leg": {
        role: "ik-leg", bendDir: 1,
        upperDeg: _cyc((u) => { const st = leap(u); return DEG(st.mode === "crouch" ? 32 * st.s : st.mode === "air" ? -52 * Math.sin(st.s * Math.PI) : 18 * (1 - st.s)); }),
        lowerDeg: _cyc((u) => { const st = leap(u); return DEG(st.mode === "crouch" ? -85 * st.s : st.mode === "air" ? -12 : -54 * Math.sin(st.s * Math.PI)); }),
      },
      "far-hind-leg": {
        role: "ik-leg", bendDir: 1,
        upperDeg: _cyc((u) => { const st = leap(u); return DEG(st.mode === "crouch" ? 30 * st.s : st.mode === "air" ? -48 * Math.sin(st.s * Math.PI) : 16 * (1 - st.s)); }),
        lowerDeg: _cyc((u) => { const st = leap(u); return DEG(st.mode === "crouch" ? -80 * st.s : st.mode === "air" ? -10 : -50 * Math.sin(st.s * Math.PI)); }),
      },
      "near-front-arm": {
        role: "ik-leg", bendDir: 1,
        upperDeg: _cyc((u) => { const st = leap(u); return DEG(st.mode === "air" ? 42 * st.s : 8); }),
        lowerDeg: _cyc(() => DEG(-18)),
      },
      "far-front-arm": {
        role: "ik-leg", bendDir: 1,
        upperDeg: _cyc((u) => { const st = leap(u); return DEG(st.mode === "air" ? 36 * st.s : 6); }),
        lowerDeg: _cyc(() => DEG(-16)),
      },
    },
    contacts: {
      "near-hind-leg": _cyc((u) => leap(u).mode !== "air"),
      "far-hind-leg": _cyc((u) => leap(u).mode !== "air"),
      "near-front-arm": _cyc((u) => leap(u).mode !== "air"),
      "far-front-arm": _cyc((u) => leap(u).mode !== "air"),
    },
    notes: "Amphibian crouch-load, explosive hind extension leap, parabolic tuck, and landing squash absorb.",
  });
}

function main() {
  const outDir = getBundledClipsDir();
  fs.mkdirSync(outDir, { recursive: true });
  const builders = [
    buildHumanIdle,
    buildHumanWalk,
    buildHumanSprint,
    buildHumanJumpGlide,
    buildHumanSlashCombo,
    buildHumanBlinkDash,
    buildMechWalk,
    buildMechHeavyStomp,
    () => _bugTripodClip("bug-tripod-scurry", "Insect Tripod Scurry", "scurry", 0.42, 26, 0.56),
    () => _bugTripodClip("bug-cautious-creep", "Insect Cautious Creep", "creep", 0.92, 16, 0.68),
    buildBugAlertRear,
    () => _quadClip("quadruped-walk", "Quadruped Lateral Walk", "walk", 0.96, { "near-hind-leg": 0.0, "near-front-leg": 0.25, "far-hind-leg": 0.5, "far-front-leg": 0.75 }, 24, 0.68, 0.012, 3.0),
    () => _quadClip("quadruped-trot", "Quadruped Diagonal Trot", "trot", 0.68, { "near-hind-leg": 0.0, "far-front-leg": 0.0, "far-hind-leg": 0.5, "near-front-leg": 0.5 }, 32, 0.54, 0.024, 5.5),
    () => _quadClip("quadruped-gallop", "Quadruped Asymmetric Gallop", "gallop", 0.58, { "far-hind-leg": 0.0, "near-hind-leg": 0.14, "far-front-leg": 0.52, "near-front-leg": 0.68 }, 42, 0.44, 0.042, 11.5),
    buildRaptorWingbeatGlide,
    buildHopperCrouchLeap,
  ];
  const created = [];
  const publicMirrorDir = path.join(outDir, "..", "..", "public", "assets", "motion-clips");
  fs.mkdirSync(publicMirrorDir, { recursive: true });
  for (const fn of builders) {
    const raw = fn();
    const { clip, filePath, warnings } = saveMotionClip(raw, { targetDir: outDir, bundled: true });
    fs.copyFileSync(filePath, path.join(publicMirrorDir, path.basename(filePath)));
    created.push({ clipId: clip.clipId, family: clip.family, action: clip.action, source: clip.source, duty: clip.dutyRatio, warnings: warnings.length });
    console.log(`Saved ${clip.clipId.padEnd(24)} [${clip.family.padEnd(18)}] ${path.basename(filePath)} (${Object.keys(clip.bones).length} bones, duty=${clip.dutyRatio}, hz=${clip.cycleHz})`);
  }
  console.log(`\nTotal curated motion clips built: ${created.length}`);
}

main();
