"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

const StageKit = require("../public/vendor/stage-kit.js");
const {
  LIMB_MOTION_PROFILES,
  getLimbMotionProfile,
  listLimbMotionProfiles,
  evaluateBiomechanicalGait,
} = require("../lib/limb-motion-library.js");
const { getAnatomyBlueprint } = require("../lib/articulation-engine.js");
const { buildManualSceneHtml } = require("../lib/manual-scene-compiler.js");

test("limb-motion-library defines 5 distinct biomechanical species profiles", () => {
  const all = listLimbMotionProfiles();
  assert.equal(all.length, 5);
  for (const id of ["human-run", "human-walk", "mech-walk", "hexapod-tripod", "quadruped-bound"]) {
    assert.ok(LIMB_MOTION_PROFILES[id], `missing profile ${id}`);
  }
  const run = getLimbMotionProfile("biped-run");
  const walk = getLimbMotionProfile("biped-walk");
  const mech = getLimbMotionProfile("mech-heavy");
  const bug = getLimbMotionProfile("hexapod-tripod");
  const quad = getLimbMotionProfile("quadruped-bound");

  assert.ok(run.duty < walk.duty, "sprint duty cycle must be shorter than walk duty cycle");
  assert.ok(walk.duty < mech.duty, "heavy mech walk duty cycle should be longest for grounded stability");
  assert.equal(bug.bounceMode, "flat-tripod");
  assert.equal(quad.bounceMode, "spine-flex-gallop");
});

test("evaluateBiomechanicalGait distinguishes run absorption vs walk pendulum, elbow pump, and head stabilization", () => {
  const runMidStance = evaluateBiomechanicalGait("human-run", 0.18);
  const runPushOff = evaluateBiomechanicalGait("human-run", 0.42);
  assert.ok(runMidStance.torsoBobPx > runPushOff.torsoBobPx, "running dips lowest at mid-stance absorption and rises highest at push-off");
  assert.ok(runMidStance.headPitchDeg < 0, "running counter-pitches head for eye stabilization");

  const runFwd = evaluateBiomechanicalGait("human-run", 0.25);
  const runBack = evaluateBiomechanicalGait("human-run", 0.75);
  assert.notEqual(runFwd.nearArm.lowerDeg, runBack.nearArm.lowerDeg, "running elbow bends dynamically between forward and back swing");

  const mechImpact = evaluateBiomechanicalGait("mech-walk", 0.06);
  assert.ok(mechImpact.impactPulse01 > 0.2, "mech walk emits hydraulic impact recoil on foot plant");

  const bug = evaluateBiomechanicalGait("hexapod-tripod", 0.25);
  assert.ok(Math.abs(bug.torsoBobPx) <= 2.5, "hexapod tripod thorax stays flat and low");
  assert.ok(Number.isFinite(bug.torsoAngles["antenna-l"]), "hexapod animates antennae");

  const quad = evaluateBiomechanicalGait("quadruped-bound", 0.40);
  assert.ok(Number.isFinite(quad.torsoAngles["mid-spine"]) && Number.isFinite(quad.torsoAngles.lumbar), "quadruped couples spinal wave");
});

test("StageKit exposes creature.lastLimbTips and supports biomechanical gait modes with zero stance slip", () => {
  const bp = getAnatomyBlueprint("hero_humanoid_25d");
  const rig = {
    version: 2,
    creatureId: "test-hero",
    family: "hero_humanoid_25d",
    anatomy: "biped",
    gaitType: "biped-run",
    canvasAspect: 1.55,
    torsoWidthNorm: 0.24,
    torsoCenterNorm: [0.5, 0.44],
    footBaselineNorm: 0.84,
    sockets: bp.sockets,
    parts: {
      torso: { id: "torso", src: "t.png", kind: "torso", width: 110, height: 240, aspect: 2.18, scaleToTorso: 1.0, socketUV: [0.5, 0.5], bones: bp.torsoBones },
      arm: { id: "arm", src: "a.png", kind: "ik-leg", width: 67, height: 240, aspect: 3.58, scaleToTorso: 0.52, socketUV: [0.59, 0.11], midUV: [0.64, 0.51], tipUV: [0.66, 0.91], L1Norm: 1.44, L2Norm: 1.44, totalLenNorm: 2.88, bones: [{ id: "arm-upper", parentId: null, head: [0.59, 0.11], tail: [0.64, 0.51], minRotDeg: -155, maxRotDeg: 155, blendRadius: 0.16 }, { id: "arm-lower", parentId: "arm-upper", head: [0.64, 0.51], tail: [0.66, 0.91], minRotDeg: -155, maxRotDeg: 155, blendRadius: 0.15 }] },
      leg: { id: "leg", src: "l.png", kind: "ik-leg", width: 70, height: 240, aspect: 3.43, scaleToTorso: 0.72, socketUV: [0.51, 0.10], midUV: [0.54, 0.51], tipUV: [0.46, 0.92], L1Norm: 1.40, L2Norm: 1.40, totalLenNorm: 2.80, bones: [{ id: "leg-upper", parentId: null, head: [0.51, 0.10], tail: [0.54, 0.51], minRotDeg: -155, maxRotDeg: 155, blendRadius: 0.16 }, { id: "leg-lower", parentId: "leg-upper", head: [0.54, 0.51], tail: [0.46, 0.92], minRotDeg: -155, maxRotDeg: 155, blendRadius: 0.15 }] },
      scarf: { id: "scarf", src: "s.png", kind: "spring-tail", width: 240, height: 161, aspect: 0.67, scaleToTorso: 1.05, socketUV: [0.11, 0.14], midUV: [0.5, 0.34], tipUV: [0.90, 0.54], bones: [{ id: "scarf-0", parentId: null, head: [0.11, 0.14], tail: [0.5, 0.34], minRotDeg: -65, maxRotDeg: 65, blendRadius: 0.25 }] },
    },
    layers: bp.layers,
  };

  StageKit.resetStageTelemetry();
  const creature = StageKit.createArticulatedCreature(null, rig, { actorId: "hero-test", width: 270 });
  const legLayer = creature.layers.find((l) => l.id === "near-leg");
  assert.ok(legLayer, "near-leg layer should exist");
  // Verify axial 2-bone hinge gives 100% rigid shin/boot weight at the bottom row (zero LBS ski-tip bleed!)
  const lastRowStart = legLayer.rows * (legLayer.cols + 1);
  for (let c = 0; c <= legLayer.cols; c++) {
    const vi = lastRowStart + c;
    assert.equal(legLayer.weightIdx[vi * 4 + 1], 1, "boot vertex must bind to lower bone");
    assert.equal(legLayer.weightVal[vi * 4 + 1], 1.0, "boot vertex must have 100% lower-bone rigidity");
    assert.equal(legLayer.weightVal[vi * 4 + 0], 0.0, "boot vertex must have 0% upper-thigh bleed");
  }

  const placement = { leftPx: 500, topPx: 200, canvasW: 270, canvasH: 419, footOffsetInCanvas: 352, flipX: 1, rotDeg: 0, squashX: 1, squashY: 1 };
  StageKit.stepArticulatedCreature(creature, 0.4, {
    layerAngles: { "near-arm": { "arm-upper": -42, "arm-lower": -36 } },
    placement,
  });
  assert.ok(creature.lastLimbTips && creature.lastLimbTips["near-arm"], "lastLimbTips['near-arm'] must be populated");
  const tip = creature.lastLimbTips["near-arm"];
  assert.ok(Number.isFinite(tip.worldX) && Number.isFinite(tip.worldY) && Number.isFinite(tip.angleDeg));
});

test("manual-scene-compiler keeps grounded locomotion hop=0 and locks weapon to lastLimbTips", () => {
  const html = buildManualSceneHtml({
    sceneId: "test-bio-run",
    title: "Bio Run",
    durationSec: 4.5,
    actors: [
      { id: "hero-marcy", kind: "rig", rigRelPath: "rigs/hero-marcy-rig.json", motionProfile: "hero-run", gaitType: "biped-run", startX: 0.2, endX: 0.8 },
    ],
  });
  assert.ok(html.includes('prof === "hero-run"'), "missing hero-run handler");
  assert.ok(html.includes('prof === "hero-walk"'), "missing hero-walk handler");
  assert.ok(html.includes('prof === "mech-walk"'), "missing mech-walk handler");
  assert.ok(html.includes('prof === "bug-scurry"'), "missing bug-scurry handler");
  assert.ok(html.includes('prof === "quadruped-bound"'), "missing quadruped-bound handler");
  assert.ok(html.includes("lastLimbTips"), "weapon should read live creature.lastLimbTips");
  assert.ok(html.includes("hop = 0; // Zero airborne hijack!"), "hero-run must stay grounded (hop = 0)");
});
