"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { getAnatomyBlueprint, validateRigManifest } = require("../lib/articulation-engine");
const { MEDIUM_PROFILES, deriveKinematics, stepWholeBodyPhysics } = require("../lib/physics-coupling");
const { evaluateActorPhysicsFluidity, evaluateScenePhysicsFluidity } = require("../lib/physics-fluidity");
const lifeRules = require("../lib/life-rules");
const StageKit = require("../public/vendor/stage-kit.js");

const TEST_MAP = {
  logicalSize: [720, 1280],
  surfaces: {
    floor: { yMinNorm: 0.58, yMaxNorm: 0.70, xMinNorm: 0.06, xMaxNorm: 0.94, floorCurve: [[0.06, 0.70], [0.5, 0.65], [0.94, 0.70]] },
    "log-perch": { yMinNorm: 0.42, yMaxNorm: 0.50, xMinNorm: 0.14, xMaxNorm: 0.84, floorCurve: [[0.14, 0.43], [0.84, 0.50]] },
  },
  walls: { leftXNorm: 0.05, rightXNorm: 0.95 },
};

describe("Coupled Whole-Body Physics & Movement Fluidity Engine", () => {
  it("upgrades all core anatomy blueprints to flexible multi-segment spines with explicit media", () => {
    const q = getAnatomyBlueprint("quadruped");
    const r = getAnatomyBlueprint("raptor");
    const h = getAnatomyBlueprint("hopper");
    const x = getAnatomyBlueprint("hexapod");
    const b = getAnatomyBlueprint("butterfly");
    const s = getAnatomyBlueprint("serpent");
    assert.equal(q.medium, "ground");
    assert.equal(r.medium, "air");
    assert.equal(h.medium, "ground");
    assert.equal(x.medium, "ground");
    assert.equal(b.medium, "air");
    assert.equal(s.medium, "water");
    assert.ok(q.torsoBones.length >= 6, "quadruped should have >= 6 curved spine bones");
    assert.ok(r.torsoBones.length >= 6, "raptor should have >= 6 spine/shoulder/neck/head bones");
    assert.ok(h.torsoBones.length >= 5, "hopper should have >= 5 torso bones");
    assert.ok(x.torsoBones.length >= 6, "hexapod should have mesothorax + abdomen");
    assert.ok(b.torsoBones.length >= 4, "butterfly should have abdomen-1/2");
    assert.ok(MEDIUM_PROFILES.ground && MEDIUM_PROFILES.air && MEDIUM_PROFILES.water);
  });

  it("FAILS v13-style rigid cylinder owl and rigid triangle squirrel via fluidity rules gate", () => {
    // Synthetic rigid cylinder owl diving diagonally downward while torso stays bolted upright at 0 deg
    const rigidOwlSamples = [];
    for (let i = 0; i < 16; i++) {
      const t = i * 0.12;
      rigidOwlSamples.push({
        t,
        worldX: 300 + t * 130,
        worldY: 220 + t * 180,
        vx: 130,
        vy: 180,
        ax: 0,
        ay: 0,
        medium: "air",
        airborne: true,
        spineArchDeg: 1.5,
        torsoPitchDeg: 0.0,
        headWorldDeg: 0.0,
        limbDispPx: 34 + Math.sin(t * 11) * 14,
        wingVelDeg: 220,
        tipLagDeg: 0,
        plantedSlipPx: 0,
        squashArea: 1.0,
        parentRotInherited: false,
      });
    }
    const owlRes = evaluateActorPhysicsFluidity(rigidOwlSamples, { actorId: "owl", medium: "air" });
    assert.ok(owlRes.overallScore < 60, `expected rigid cylinder owl score < 60, got ${owlRes.overallScore}`);
    const owlIds = owlRes.issues.map((i) => i.id);
    assert.ok(owlIds.includes("vis-rigid-torso-puppet"), `expected vis-rigid-torso-puppet, got ${owlIds}`);
    assert.ok(owlIds.includes("vis-unphysical-posture"), `expected vis-unphysical-posture, got ${owlIds}`);
    assert.ok(owlIds.includes("vis-disconnected-body-part"), `expected vis-disconnected-body-part, got ${owlIds}`);

    // Synthetic rigid triangle squirrel: legs moving 32px while spine barely moves
    const rigidSqSamples = Array.from({ length: 14 }, (_, i) => ({
      t: i * 0.12,
      worldX: 180 + i * 18,
      worldY: 590,
      vx: 150,
      vy: 0,
      ax: 0,
      ay: 0,
      medium: "ground",
      airborne: false,
      spineArchDeg: 2.0,
      torsoPitchDeg: 2.0,
      headWorldDeg: 2.0,
      limbDispPx: 32,
      tipLagDeg: 0,
      plantedSlipPx: 9.5,
      squashArea: 1.0,
      parentRotInherited: true,
    }));
    const sqRes = evaluateActorPhysicsFluidity(rigidSqSamples, { actorId: "squirrel", medium: "ground" });
    assert.ok(sqRes.overallScore < 65, `expected rigid triangle squirrel score < 65, got ${sqRes.overallScore}`);
    assert.ok(sqRes.issues.some((i) => i.id === "vis-rigid-torso-puppet"));
    assert.ok(sqRes.issues.some((i) => i.id === "vis-foot-skating"));
  });

  it("PASSES (>=82/100) coupled ground quadruped, air raptor dive, and water serpent with volume preservation", () => {
    // 1. Air Raptor dive + wingbeat heave + head gimbal stabilization
    const owlPos = (t) => ({
      x: 0.42 + (t / 3.0) * 0.24,
      z: 0.5,
      surface: "floor",
      hop: 620 - (t / 3.0) * 240,
      airborne: true,
      perched: 0,
      flipX: 1,
    });
    const owlSamples = [];
    for (let i = 0; i <= 20; i++) {
      const t = i * 0.12;
      const ph = StageKit.stepWholeBodyPhysics(owlPos, t, { family: "raptor", medium: "air", durationSec: 3.0, flapHz: 11.5 }, TEST_MAP);
      assert.ok(ph.bodyScaleX * ph.bodyScaleY > 0.96 && ph.bodyScaleX * ph.bodyScaleY < 1.04, "volume must be preserved");
      owlSamples.push({ ...ph.physicsTelemetry, limbDispPx: 26 + Math.abs(Math.sin(t * 11.5)) * 22 });
    }
    const owlEval = evaluateActorPhysicsFluidity(owlSamples, { actorId: "owl", medium: "air" });
    assert.ok(owlEval.overallScore >= 82, `expected coupled owl score >= 82, got ${owlEval.overallScore} (${JSON.stringify(owlEval)})`);
    assert.equal(owlEval.issues.filter((i) => i.severity === "fail").length, 0);
    // Confirm aerodynamic forward dive pitch (>28 deg)
    assert.ok(owlSamples.some((s) => s.torsoPitchDeg >= 28), "diving owl must pitch forward into velocity");
    // Confirm bird head counter-stabilizes relative to body pitch
    const midOwl = owlSamples[10];
    assert.ok(Math.abs(midOwl.headWorldDeg) < Math.abs(midOwl.torsoPitchDeg), "owl head should counter-stabilize");

    // 2. Ground Quadruped bounding with foot-span -> dorsal C-curve spine arch
    const sqPos = (t) => ({
      x: 0.22 + (t / 2.5) * 0.45,
      z: 0.48,
      surface: "log-perch",
      hop: 0,
      airborne: false,
      upright: 0,
      flipX: 1,
    });
    const sqBp = getAnatomyBlueprint("quadruped");
    const sqSolver = StageKit.createGaitSolver(sqBp, { stridePx: 82, liftPx: 24, duty: 0.52, baseWidthPx: 238 });
    const sqSamples = [];
    for (let i = 0; i <= 20; i++) {
      const t = i * 0.12;
      const pn = sqPos(t);
      const gait = StageKit.stepArticulatedGait(sqSolver, t, {
        surface: "log-perch", arenaZNorm: 0.48, worldX: pn.x * 720, originWorldX: 0.22 * 720,
        distancePx: Math.abs(pn.x - 0.22) * 720, speedPxPerSec: 130, flipX: 1, travelDir: 1,
      }, TEST_MAP);
      const ph = StageKit.stepWholeBodyPhysics(sqPos, t, { family: "quadruped", medium: "ground", durationSec: 2.5, gait, restSpanPx: 48 }, TEST_MAP);
      sqSamples.push({ ...ph.physicsTelemetry, limbDispPx: 18 + Math.abs(ph.physicsTelemetry.spineArchDeg) * 0.9, plantedSlipPx: 0 });
    }
    const sqEval = evaluateActorPhysicsFluidity(sqSamples, { actorId: "squirrel", medium: "ground" });
    assert.ok(sqEval.overallScore >= 82, `expected coupled squirrel score >= 82, got ${sqEval.overallScore} (${JSON.stringify(sqEval)})`);
    assert.ok(sqEval.metrics.spineArchRangeDeg >= 14, `expected rich spine arch range, got ${sqEval.metrics.spineArchRangeDeg}`);

    // 3. Water Serpent/Fish swimming with traveling hydrodynamic wave + turn curvature
    const fishPos = (t) => ({
      x: 0.2 + (t / 3.0) * 0.6,
      z: 0.5,
      surface: "floor",
      hop: 200 + Math.sin(t * 2.1) * 75,
      airborne: false,
      flipX: 1,
    });
    const fishSamples = [];
    for (let i = 0; i <= 20; i++) {
      const t = i * 0.12;
      const ph = stepWholeBodyPhysics(fishPos, t, { family: "serpent", medium: "water", durationSec: 3.0 }, TEST_MAP);
      assert.equal(ph.medium, "water");
      fishSamples.push({ ...ph.physicsTelemetry, limbDispPx: 18 + Math.abs(ph.torsoAngles["seg-3"] || 0) * 0.8 });
    }
    const fishEval = evaluateActorPhysicsFluidity(fishSamples, { actorId: "fish", medium: "water" });
    assert.ok(fishEval.overallScore >= 82, `expected coupled water swimmer score >= 82, got ${fishEval.overallScore} (${JSON.stringify(fishEval)})`);

    // 4. Ground Hopper parabolic ballistic jump + landing squash impulse
    const toadPos = (t) => {
      const hop = t >= 0.4 && t <= 1.2 ? Math.sin(((t - 0.4) / 0.8) * Math.PI) * 90 : 0;
      const crouch01 = t < 0.4 ? t / 0.4 : 0;
      return { x: 0.6 - Math.max(0, Math.min(1, (t - 0.4) / 0.8)) * 0.2, z: 0.55, surface: "floor", hop, airborne: hop > 6, crouch01, flipX: -1 };
    };
    const landKin = deriveKinematics(toadPos, 1.28, { durationSec: 2.0, sceneMap: TEST_MAP });
    assert.equal(landKin.verticalPhase, "landing-impact");
    assert.ok(Math.abs(landKin.landingPulse01) > 0.05);
    const scrubKin = deriveKinematics(toadPos, 1.28, { durationSec: 2.0, sceneMap: TEST_MAP });
    assert.deepEqual(scrubKin, landKin, "deriveKinematics must be 100% scrub-deterministic");
  });

  it("enforces enforcePhysicsFluidity in life-rules.js and inherits parent rotation in StageKit", () => {
    StageKit.resetStageTelemetry();
    const bp = getAnatomyBlueprint("raptor");
    const manifest = {
      version: 2,
      creatureId: "test-owl",
      family: "raptor",
      medium: "air",
      gaitType: "flier-glider",
      canvasAspect: 0.86,
      torsoWidthNorm: 0.30,
      torsoCenterNorm: [0.5, 0.5],
      footBaselineNorm: 0.88,
      sockets: bp.sockets,
      parts: {
        torso: { id: "torso", src: "t.png", kind: "torso", width: 300, height: 320, aspect: 1.07, scaleToTorso: 1.0, socketUV: [0.5, 0.5], bones: bp.torsoBones },
        wing: { id: "wing", src: "w.png", kind: "fk-wing", width: 360, height: 220, aspect: 0.61, scaleToTorso: 1.4, socketUV: [0.1, 0.5], midUV: [0.5, 0.4], tipUV: [0.95, 0.3], bones: [
          { id: "wing-inner", parentId: null, head: [0.1, 0.5], tail: [0.5, 0.4], minRotDeg: -115, maxRotDeg: 115, blendRadius: 0.28 },
          { id: "wing-tip", parentId: "wing-inner", head: [0.5, 0.4], tail: [0.95, 0.3], minRotDeg: -115, maxRotDeg: 115, blendRadius: 0.26 },
        ] },
      },
      layers: bp.layers.filter((l) => l.part === "torso" || l.part === "wing"),
    };
    assert.equal(validateRigManifest(manifest).ok, true);
    const creature = StageKit.createArticulatedCreature(null, manifest, { actorId: "owl-rig", width: 420, height: 360 });
    const owlPos = (t) => ({ x: 0.4 + t * 0.12, z: 0.5, surface: "floor", hop: 580 - t * 120, airborne: true, perched: 0, flipX: 1 });
    for (let i = 0; i < 8; i++) {
      const t = i * 0.15;
      const ph = StageKit.stepWholeBodyPhysics(owlPos, t, { family: "raptor", medium: "air", durationSec: 2.0 }, TEST_MAP);
      StageKit.stepArticulatedCreature(creature, t, {
        torsoAngles: ph.torsoAngles,
        torsoPitchDeg: ph.torsoPitchDeg,
        torsoBobPx: ph.torsoBobPx,
        bodyScaleX: ph.bodyScaleX,
        bodyScaleY: ph.bodyScaleY,
        layerAngles: ph.layerAngles,
        physics: ph.physicsTelemetry,
      });
    }
    const tel = StageKit.getStageTelemetry();
    const pf = evaluateScenePhysicsFluidity(tel.physics, { rigMap: tel.rigs });
    assert.equal(pf.actorCount, 1);
    assert.ok(pf.overallScore >= 80, `expected >= 80, got ${pf.overallScore}`);
    assert.equal(tel.physics["owl-rig"].samples[0].parentRotInherited, true);

    // Life rules gate fails low-score rigid scene
    const badReport = lifeRules.evaluateSceneLifeRules({
      scene: { id: "s-bad" },
      dom: {
        actorCount: 1,
        ecosystemCount: 0,
        interactionCount: 1,
        depthPlanes: ["bg-far", "mid", "fg"],
        physicsFluidity: {
          actorCount: 1,
          overallScore: 34,
          minActorScore: 34,
          actors: [{ actorId: "owl", overallScore: 34 }],
          issues: [{ id: "vis-rigid-torso-puppet", severity: "fail", actorId: "owl", message: "rigid torso" }],
        },
      },
      lifeRules: { enforce: false, enforceJointArticulation: false, enforcePhysicsFluidity: true, minFluidityScore: 75 },
    });
    assert.ok(badReport.checks.some((c) => c.id.includes("vis-low-fluidity-score")));
    assert.ok(badReport.checks.some((c) => c.id.includes("vis-rigid-torso-puppet")));
  });

  it("aligns left-swimming water pitch with |vx| and animates airborne raptor talons", () => {
    // 1. Left-swimming water creature (vx < 0, flipX: -1) must stay within [-35, 35] deg and pass trajectory alignment
    const leftFishPos = (t) => ({
      x: 0.78 - (t / 3.0) * 0.50,
      z: 0.5,
      surface: "floor",
      hop: 180 + Math.cos(t * 2.9) * 38,
      airborne: false,
      flipX: -1,
    });
    const libSamples = [];
    const skSamples = [];
    for (let i = 0; i <= 20; i++) {
      const t = i * 0.12;
      const pLib = stepWholeBodyPhysics(leftFishPos, t, { family: "serpent", medium: "water", durationSec: 3.0 }, TEST_MAP);
      const pSk = StageKit.stepWholeBodyPhysics(leftFishPos, t, { family: "serpent", medium: "water", durationSec: 3.0 }, TEST_MAP);
      assert.ok(pLib.kinematics.vx < -50, "test fish must swim left");
      assert.ok(Math.abs(pLib.torsoPitchDeg) <= 35, `water pitch wrapped: ${pLib.torsoPitchDeg}`);
      assert.equal(pLib.torsoPitchDeg, pSk.torsoPitchDeg, "stage-kit.js and physics-coupling.js must match");
      libSamples.push({ ...pLib.physicsTelemetry, limbDispPx: 18 + Math.abs(pLib.torsoAngles["seg-3"] || 0) * 0.8 });
      skSamples.push({ ...pSk.physicsTelemetry, limbDispPx: 18 + Math.abs(pSk.torsoAngles["seg-3"] || 0) * 0.8 });
    }
    const evalLib = evaluateActorPhysicsFluidity(libSamples, { actorId: "cleanerfish", medium: "water" });
    const evalSk = evaluateActorPhysicsFluidity(skSamples, { actorId: "cleanerfish", medium: "water" });
    assert.equal(evalLib.issues.some((i) => i.id === "vis-unphysical-posture"), false, JSON.stringify(evalLib.issues));
    assert.equal(evalSk.issues.some((i) => i.id === "vis-unphysical-posture"), false, JSON.stringify(evalSk.issues));

    // 2. Airborne raptor drives both near-talon and far-talon upper/lower bones when footTargets absent
    const birdPos = (t) => ({
      x: 0.82 - (t / 3.0) * 0.35,
      z: 0.46,
      surface: "floor",
      hop: 360 - (t / 3.0) * 140,
      airborne: true,
      perched: 0,
      flipX: -1,
    });
    const b0Lib = stepWholeBodyPhysics(birdPos, 0.2, { family: "raptor", medium: "air", durationSec: 3.0 }, TEST_MAP);
    const b1Lib = stepWholeBodyPhysics(birdPos, 1.0, { family: "raptor", medium: "air", durationSec: 3.0 }, TEST_MAP);
    const b0Sk = StageKit.stepWholeBodyPhysics(birdPos, 0.2, { family: "raptor", medium: "air", durationSec: 3.0 }, TEST_MAP);
    const b1Sk = StageKit.stepWholeBodyPhysics(birdPos, 1.0, { family: "raptor", medium: "air", durationSec: 3.0 }, TEST_MAP);
    for (const [label, b0, b1] of [["lib", b0Lib, b1Lib], ["stageKit", b0Sk, b1Sk]]) {
      for (const side of ["near-talon", "far-talon"]) {
        assert.ok(b0.layerAngles[side] && b1.layerAngles[side], `${label} missing ${side}`);
        assert.notEqual(
          b0.layerAngles[side]["leg-talon-upper"],
          b1.layerAngles[side]["leg-talon-upper"],
          `${label} ${side} upper talon must animate`
        );
        assert.notEqual(
          b0.layerAngles[side]["leg-talon-lower"],
          b1.layerAngles[side]["leg-talon-lower"],
          `${label} ${side} lower talon must animate`
        );
      }
    }
  });
});
