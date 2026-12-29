"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const StageKit = require("../public/vendor/stage-kit.js");
const { validateRigManifest, getAnatomyBlueprint } = require("../lib/articulation-engine.js");
const { evaluateActorPhysicsFluidity } = require("../lib/physics-fluidity.js");

test("validateRigManifest enforces anatomical Z-order (quadruped tail between torso and near-hind-leg)", () => {
  const bp = getAnatomyBlueprint("quadruped");
  const tailLayer = bp.layers.find((l) => l.id === "tail");
  assert.ok(tailLayer && tailLayer.zOrder === 5, `quadruped tail blueprint should be zOrder 5, got ${tailLayer && tailLayer.zOrder}`);

  const baseManifest = {
    creatureId: "sq",
    family: "quadruped",
    gaitType: "quadruped-bound",
    sockets: bp.sockets,
    parts: {
      torso: { src: "t.png", width: 200, height: 120, bones: [{ id: "mid-spine", head: [0.4, 0.5], tail: [0.6, 0.5] }] },
      tail: { src: "tl.png", width: 140, height: 140, bones: [{ id: "tail-0", head: [0.2, 0.8], tail: [0.5, 0.5] }] },
      "front-leg": { src: "fl.png", width: 80, height: 120, bones: [{ id: "u", head: [0.4, 0.2], tail: [0.6, 0.8] }] },
      "hind-leg": { src: "hl.png", width: 80, height: 120, bones: [{ id: "u", head: [0.4, 0.2], tail: [0.6, 0.8] }] },
    },
    layers: bp.layers.map((l) => ({ ...l })),
  };
  assert.equal(validateRigManifest(baseManifest).ok, true, "canonical blueprint manifest should pass");

  // Put tail behind torso (-8) -> MUST FAIL vis-layer-z-inversion
  const inverted = {
    ...baseManifest,
    layers: baseManifest.layers.map((l) => (l.id === "tail" ? { ...l, zOrder: -8 } : l)),
  };
  const invRes = validateRigManifest(inverted);
  assert.equal(invRes.ok, false);
  assert.ok(invRes.errors.some((e) => e.includes("vis-layer-z-inversion")), `Expected vis-layer-z-inversion, got ${invRes.errors}`);

  // Put far limb in front of torso -> MUST FAIL vis-layer-z-inversion
  const badFar = {
    ...baseManifest,
    layers: baseManifest.layers.map((l) => (l.id === "far-front-leg" ? { ...l, zOrder: 12 } : l)),
  };
  assert.ok(validateRigManifest(badFar).errors.some((e) => e.includes("vis-layer-z-inversion")));
});

test("anatomy-slicer.py detects true peak-curvature corner on an L-shaped bent leg and emits restBendDir", () => {
  const py = `
import importlib.util, json
from PIL import Image, ImageDraw
spec = importlib.util.spec_from_file_location("slicer", "apps/video-studio/scripts/anatomy-slicer.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
im = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
# Draw an L-shaped bent leg: hip (120,25) -> elbow (40,85) -> paw (170,175) (sharp bend at ~35%!)
d.line([(120, 25), (40, 85), (170, 175)], fill=(180, 95, 45, 255), width=26)
for p in [(120, 25), (40, 85), (170, 175)]:
    d.ellipse([p[0]-13, p[1]-13, p[0]+13, p[1]+13], fill=(180, 95, 45, 255))
res = mod.fit_geodesic_limb_bones(im, kind="ik-leg", bone_prefix="leg", root_side="top")
print(json.dumps(res))
`;
  const out = execFileSync("python3", ["-c", py], { encoding: "utf8" });
  const res = JSON.parse(out);
  assert.ok(res.midUV[0] < 0.38, `Expected elbow corner near left (x<0.38), got midUV=${JSON.stringify(res.midUV)}`);
  assert.ok(Math.abs(res.midUV[1] - 0.425) < 0.08, `Expected elbow y near 0.425, got midUV=${JSON.stringify(res.midUV)}`);
  assert.equal(res.restBendDir, 1, "elbow pointing left with paw right => lowerRelDeg < 0 => restBendDir = 1");
  assert.ok(res.restKneeDeg > 60, `Expected sharp painted knee > 60°, got ${res.restKneeDeg}`);
  assert.ok(res.bones[0].blendRadius <= 0.16, `Expected crisp hinge blendRadius <= 0.16, got ${res.bones[0].blendRadius}`);
});

test("solveIK2Bone respects minBendDeg and prevents straight-stick lock-out", () => {
  const over = StageKit.solveIK2Bone(0, 0, 200, 0, 50, 50, 1, { minBendDeg: 18 });
  assert.equal(over.clamped, true);
  assert.ok(over.reachRatio > 1.9, "reachRatio should report raw distance / sumL");
  assert.ok(over.kneeBendDeg >= 17.5, `kneeBendDeg should stay >= minBendDeg (18°), got ${over.kneeBendDeg}`);
  assert.ok(over.lowerRelDeg < 0, "bendDir=1 should produce negative lowerRelDeg");

  const bent = StageKit.solveIK2Bone(0, 0, 0, 70, 50, 50, 1, { minBendDeg: 14 });
  assert.equal(bent.clamped, false);
  assert.ok(bent.kneeBendDeg > 80 && bent.kneeBendDeg < 100, `70% reach should bend ~91°, got ${bent.kneeBendDeg}`);
});

test("stepArticulatedGait produces natural >=25° elbow/knee bend across 4-phase stride with zero stance slip", () => {
  const bp = getAnatomyBlueprint("quadruped");
  const rig = {
    family: "quadruped",
    gaitType: "quadruped-bound",
    torsoWidthNorm: 0.48,
    canvasAspect: 0.88,
    footBaselineNorm: 0.72,
    sockets: bp.sockets,
    parts: {
      "front-leg": { totalLenNorm: 1.15, scaleToTorso: 0.42 },
      "hind-leg": { totalLenNorm: 1.10, scaleToTorso: 0.46 },
    },
    layers: bp.layers.filter((l) => l.kind === "ik-leg"),
  };
  const sceneMap = {
    logicalSize: [720, 1280],
    walkableFloor: { yMinNorm: 0.62, yMaxNorm: 0.68, xMinNorm: 0.05, xMaxNorm: 0.95 },
    surfaces: { floor: { yMinNorm: 0.62, yMaxNorm: 0.68, xMinNorm: 0.05, xMaxNorm: 0.95 } },
  };
  const solver = StageKit.createGaitSolver(rig, { stridePx: 82, liftPx: 14, duty: 0.52, baseWidthPx: 240 });
  const bends = [];
  let maxSwingLift = 0;
  let lastPlantedX = null;
  let maxSlip = 0;
  const floorY = 0.65 * 1280;
  for (let i = 0; i <= 30; i++) {
    const t = i * 0.05;
    const wx = 180 + t * 80;
    const g = StageKit.stepArticulatedGait(solver, t, {
      surface: "floor",
      arenaZNorm: 0.5,
      worldX: wx,
      originWorldX: 180,
      distancePx: t * 80,
      speedPxPerSec: 80,
      baseWidthPx: 240,
      flipX: 1,
      travelDir: 1,
    }, sceneMap);
    const f = g.footTargets["near-front-leg"];
    if (f.planted) {
      if (lastPlantedX !== null && Math.abs(f.worldX - lastPlantedX) < 10) {
        maxSlip = Math.max(maxSlip, Math.abs(f.worldX - lastPlantedX));
      }
      lastPlantedX = f.worldX;
    } else {
      lastPlantedX = null;
      maxSwingLift = Math.max(maxSwingLift, floorY - f.worldY);
    }
    const sx = wx + (bp.sockets["front-shoulder"].uv[0] - 0.5) * 240 * 0.48;
    const sy = floorY - 72 + g.torsoBobPx;
    const ik = StageKit.solveIK2Bone(sx, sy, f.worldX, f.worldY, 27, 29, 1);
    bends.push(ik.kneeBendDeg);
  }
  const bendRange = Math.max(...bends) - Math.min(...bends);
  assert.ok(maxSwingLift >= 18, `Expected passing-pose tuck lift >= 18px, got ${maxSwingLift.toFixed(1)}px`);
  assert.ok(bendRange >= 25, `Expected knee/elbow bend range >= 25°, got ${bendRange.toFixed(1)}°`);
  assert.ok(maxSlip <= 0.1, `Expected zero stance slip, got ${maxSlip}`);
});

test("physics-fluidity flags vis-stiff-limb-stick, vis-limb-overextended, and vis-limb-reverse-bend", () => {
  const mkSamples = (legFn) =>
    Array.from({ length: 10 }, (_, i) => ({
      actorId: "test-quad",
      t: i * 0.1,
      worldX: 100 + i * 18,
      worldY: 600,
      vx: 180,
      vy: 0,
      ax: 0,
      ay: 0,
      medium: "ground",
      airborne: false,
      spineArchDeg: Math.sin(i * 0.9) * 14,
      torsoPitchDeg: Math.cos(i * 0.9) * 6,
      headWorldDeg: 0,
      limbDispPx: 26,
      tipLagDeg: Math.sin(i * 0.8) * 12,
      squashArea: 1.0,
      parentRotInherited: true,
      ikLegs: { "near-front-leg": legFn(i) },
    }));

  const stiff = evaluateActorPhysicsFluidity(
    mkSamples(() => ({ kneeBendDeg: 22, reachRatio: 0.84, clamped: false, reverseBend: false }))
  );
  assert.ok(stiff.issues.some((i) => i.id === "vis-stiff-limb-stick"), "stiff stick should fail");

  const over = evaluateActorPhysicsFluidity(
    mkSamples((i) => ({ kneeBendDeg: 14 + (i % 2) * 18, reachRatio: 1.12, clamped: true, reverseBend: false }))
  );
  assert.ok(over.issues.some((i) => i.id === "vis-limb-overextended" && i.severity === "fail"), "overextended leg should fail");

  const rev = evaluateActorPhysicsFluidity(
    mkSamples((i) => ({ kneeBendDeg: 35 + i * 4, reachRatio: 0.78, clamped: false, reverseBend: i === 4 }))
  );
  assert.ok(rev.issues.some((i) => i.id === "vis-limb-reverse-bend" && i.severity === "fail"), "reverse bend should fail");

  const good = evaluateActorPhysicsFluidity(
    mkSamples((i) => ({ kneeBendDeg: 32 + Math.sin(i * 0.8) * 28, reachRatio: 0.74 + Math.cos(i * 0.8) * 0.14, clamped: false, reverseBend: false }))
  );
  assert.equal(good.issues.filter((i) => i.severity === "fail").length, 0, `good legs should pass: ${JSON.stringify(good.issues)}`);
  assert.ok(good.metrics.limbArticulation.minKneeBendRangeDeg >= 40);
});
