"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const physicsLaws = require("../lib/physics-laws");
const physicsCoupling = require("../lib/physics-coupling");
const { evaluateActorPhysicsFluidity } = require("../lib/physics-fluidity");
const StageKit = require("../public/vendor/stage-kit");

const FAMILIES = [
  { family: "quadruped", medium: "ground" },
  { family: "raptor", medium: "air" },
  { family: "hopper", medium: "ground" },
  { family: "hexapod", medium: "ground" },
  { family: "butterfly", medium: "air" },
  { family: "biped", medium: "ground" },
  { family: "serpent", medium: "water" },
];

test("physics-laws exact parity between lib/physics-laws.js and browser StageKit", () => {
  const cases = [
    { medium: "water", family: "serpent", vx: 120, vy: 45, ax: 10, ay: -5, airborne: false, perched: 0, curvature: 0.004 },
    { medium: "water", family: "serpent", vx: -120, vy: 45, ax: -10, ay: -5, airborne: false, perched: 0, curvature: -0.004 },
    { medium: "ground", family: "quadruped", vx: 180, vy: -140, ax: 0, ay: 600, airborne: true, perched: 0, curvature: 0 },
    { medium: "ground", family: "quadruped", vx: -180, vy: -140, ax: 0, ay: 600, airborne: true, perched: 0, curvature: 0 },
    { medium: "ground", family: "hopper", vx: 90, vy: 200, ax: 0, ay: 800, airborne: true, perched: 0, curvature: 0 },
    { medium: "air", family: "raptor", vx: 160, vy: 110, ax: 20, ay: 40, airborne: true, perched: 0, curvature: 0 },
    { medium: "air", family: "raptor", vx: 140, vy: 10, ax: -45, ay: 0, airborne: true, perched: 0, curvature: 0 },
    { medium: "air", family: "raptor", vx: -140, vy: 10, ax: 45, ay: 0, airborne: true, perched: 0, curvature: 0 },
    { medium: "air", family: "raptor", vx: 140, vy: -90, ax: 0, ay: 0, airborne: true, perched: 0, curvature: 0 },
    { medium: "air", family: "butterfly", vx: 80, vy: 25, ax: 0, ay: 0, airborne: true, perched: 0, curvature: 0.01 },
  ];

  for (const c of cases) {
    const eqNode = physicsLaws.computeEquilibriumPitchDeg(c);
    const eqKit = StageKit.computeEquilibriumPitchDeg(c);
    assert.ok(
      Math.abs(eqNode - eqKit) < 1e-6,
      `Equilibrium parity mismatch for ${c.medium}/${c.family}: node=${eqNode}, stageKit=${eqKit}`
    );

    const projNode = physicsLaws.projectPitchToManifold(eqNode + 95, eqNode, 22);
    const projKit = StageKit.projectPitchToManifold(eqNode + 95, eqNode, 22);
    assert.ok(Math.abs(projNode - projKit) < 1e-6, "projectPitchToManifold parity mismatch");
    assert.ok(Math.abs(projNode - eqNode) < 22.0, `Manifold bound violated: ${projNode} vs ${eqNode}`);
  }
});

test("all 7 families x flipX in {+1, -1} satisfy posture manifold and zero vis-unphysical-posture fails", () => {
  const sceneMap = {
    logicalSize: [720, 1280],
    walkableFloor: { yMinNorm: 0.62, yMaxNorm: 0.62 },
  };

  for (const { family, medium } of FAMILIES) {
    for (const flipX of [1, -1]) {
      const posFn = (t) => {
        const u = t / 4.0;
        const x = flipX > 0 ? 0.18 + u * 0.62 : 0.82 - u * 0.62;
        const hop = medium === "ground" ? Math.max(0, Math.sin(u * Math.PI * 2) * 140) : 0;
        const yPx = medium === "water" ? 640 + Math.sin(u * Math.PI * 2) * 110 : medium === "air" ? 420 + Math.cos(u * Math.PI * 2) * 140 : undefined;
        return {
          x,
          z: 0.5,
          hop,
          airborne: medium === "air" || hop > 8,
          perched: 0,
          flipX,
          ...(yPx !== undefined ? { worldY: yPx } : {}),
        };
      };

      const samples = [];
      for (let i = 0; i <= 20; i++) {
        const t = (i / 20) * 4.0;
        const nodeOut = physicsCoupling.stepWholeBodyPhysics(posFn, t, { family, medium, durationSec: 4.0 }, sceneMap);
        const kitOut = StageKit.stepWholeBodyPhysics(posFn, t, { family, medium, durationSec: 4.0 }, sceneMap);

        assert.ok(
          Math.abs(nodeOut.torsoPitchDeg - kitOut.torsoPitchDeg) < 0.05,
          `stepWholeBodyPhysics pitch mismatch ${family} flipX=${flipX} t=${t}: node=${nodeOut.torsoPitchDeg}, kit=${kitOut.torsoPitchDeg}`
        );

        const eq = physicsLaws.computeEquilibriumPitchDeg({
          medium,
          family,
          vx: nodeOut.kinematics.vx,
          vy: nodeOut.kinematics.vy,
          ax: nodeOut.kinematics.ax,
          ay: nodeOut.kinematics.ay,
          curvature: nodeOut.kinematics.curvature,
          airborne: nodeOut.kinematics.airborne,
          perched: nodeOut.kinematics.perched,
        });
        const speed = Math.hypot(nodeOut.kinematics.vx, nodeOut.kinematics.vy);
        const active =
          (medium === "water" && speed > 25) ||
          (medium === "air" && nodeOut.kinematics.airborne && speed > 45) ||
          (medium === "ground" && nodeOut.kinematics.airborne && speed > 55);
        if (active) {
          assert.ok(
            Math.abs(nodeOut.torsoPitchDeg - eq) <= 22.05,
            `${family} flipX=${flipX} diverged from manifold: pitch=${nodeOut.torsoPitchDeg}, eq=${eq}`
          );
        }
        samples.push(nodeOut.physicsTelemetry);
      }

      const report = evaluateActorPhysicsFluidity(samples, { actorId: `${family}_${flipX}`, medium, family });
      const postureFails = report.issues.filter((it) => it.id === "vis-unphysical-posture" && it.severity === "fail");
      assert.equal(postureFails.length, 0, `${family} flipX=${flipX} failed posture: ${JSON.stringify(postureFails)}`);
    }
  }
});

test("computeSecondaryJointAngle guarantees >= 4.5 deg span across all un-targeted rig bones", () => {
  const layers = [
    { id: "near-talon", kind: "ik-leg", bones: [{ id: "leg-talon-upper", minRotDeg: -45, maxRotDeg: 45 }, { id: "leg-talon-lower", minRotDeg: -40, maxRotDeg: 40 }] },
    { id: "tail", kind: "spring-tail", bones: [{ id: "tail-0", minRotDeg: -35, maxRotDeg: 35 }, { id: "tail-1", minRotDeg: -35, maxRotDeg: 35 }] },
    { id: "near-wing", kind: "fk-wing", bones: [{ id: "wing-inner", minRotDeg: -50, maxRotDeg: 50 }, { id: "wing-tip", minRotDeg: -40, maxRotDeg: 40 }] },
  ];

  const rigSpec = { layers };
  const byBone = {};
  for (let i = 0; i <= 40; i++) {
    const t = (i / 40) * 4.0;
    const out = physicsCoupling.stepWholeBodyPhysics(
      (sec) => ({ x: 0.2 + sec * 0.15, z: 0.5, airborne: true, flipX: 1 }),
      t,
      { family: "raptor", medium: "air", durationSec: 4.0, actorId: "gull-test", rigSpec },
      { logicalSize: [720, 1280], walkableFloor: { yMinNorm: 0.6, yMaxNorm: 0.6 } }
    );
    for (const layer of layers) {
      for (let bi = 0; bi < layer.bones.length; bi++) {
        const b = layer.bones[bi];
        const ang = out.layerAngles[layer.id][b.id];
        const kitAng = StageKit.computeSecondaryJointAngle({
          bone: b,
          boneIndex: bi,
          layer,
          kin: out.kinematics,
          t,
          actorSeed: "gull-test",
        });
        assert.ok(Number.isFinite(ang), `Expected finite angle for ${layer.id}:${b.id}`);
        assert.ok(Number.isFinite(kitAng), `Expected finite StageKit angle for ${layer.id}:${b.id}`);
        const key = `${layer.id}:${b.id}`;
        if (!byBone[key]) byBone[key] = [];
        byBone[key].push(kitAng);
      }
    }
  }

  for (const [key, vals] of Object.entries(byBone)) {
    const span = Math.max(...vals) - Math.min(...vals);
    assert.ok(span >= 4.5, `Expected ${key} span >= 4.5 deg, got ${span.toFixed(2)} deg`);
  }
});
