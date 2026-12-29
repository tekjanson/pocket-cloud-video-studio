"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  ANATOMY_BLUEPRINTS,
  getAnatomyBlueprint,
  buildAnatomySheetPrompt,
  validateRigManifest,
} = require("../lib/articulation-engine");
const rigArchetypes = require("../lib/rig-archetypes");
const StageKit = require("../public/vendor/stage-kit.js");

const ANATOMY_SLICER = path.resolve(__dirname, "..", "scripts", "anatomy-slicer.py");

function makeSyntheticSheetPy(outPath, family) {
  const code = `
from PIL import Image, ImageDraw
img = Image.new("RGB", (800, 800), (0, 255, 0))
d = ImageDraw.Draw(img)
# TL: torso
d.ellipse([80, 120, 320, 280], fill=(180, 90, 40), outline=(40, 20, 10), width=4)
# TR: tail / front-leg
if "${family}" == "quadruped":
    d.polygon([(460, 260), (540, 160), (700, 110), (730, 190), (580, 260)], fill=(190, 100, 45), outline=(40, 20, 10))
else:
    d.polygon([(560, 90), (610, 90), (630, 210), (680, 310), (650, 320), (590, 220)], fill=(120, 60, 30))
# BL: front-leg / mid-leg
d.polygon([(160, 470), (220, 470), (240, 590), (275, 705), (240, 715), (200, 600)], fill=(155, 75, 35))
# BR: hind-leg
d.polygon([(540, 470), (615, 470), (645, 590), (610, 715), (575, 710), (600, 595)], fill=(140, 65, 30))
img.save(${JSON.stringify(outPath)})
`;
  const res = spawnSync("python3", ["-c", code], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr || res.stdout);
}

describe("Generic 2D Creature Articulation Engine", () => {
  it("exposes all universal ANATOMY_BLUEPRINTS and re-exports them from rig-archetypes.js", () => {
    for (const fam of ["quadruped", "hexapod", "hopper", "raptor", "butterfly", "biped", "crustacean", "serpent"]) {
      const bp = getAnatomyBlueprint(fam);
      assert.equal(bp.id, fam);
      assert.ok(Array.isArray(bp.slots) && bp.slots.length >= 1);
      assert.ok(Array.isArray(bp.layers) && bp.layers.some((l) => l.kind === "torso"));
      const prompt = buildAnatomySheetPrompt({ species: `test-${fam}`, family: fam });
      assert.match(prompt, /#00FF00/);
      assert.match(prompt, /ZERO text/i);
    }
    assert.equal(getAnatomyBlueprint("unknown").id, "quadruped");
    assert.equal(rigArchetypes.ANATOMY_BLUEPRINTS, ANATOMY_BLUEPRINTS);
    assert.equal(rigArchetypes.validateRigManifest, validateRigManifest);
  });

  it("auto-slices synthetic 2x2 quadruped & hexapod sheets into valid rig manifests and QA sheets", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pc-anat-"));
    try {
      for (const fam of ["quadruped", "hexapod"]) {
        const sheetPath = path.join(tmp, `${fam}-sheet.png`);
        const outDir = path.join(tmp, fam);
        makeSyntheticSheetPy(sheetPath, fam);
        const res = spawnSync("python3", [ANATOMY_SLICER, "--input", sheetPath, "--family", fam, "--out-dir", outDir, "--name", `test-${fam}`], { encoding: "utf8" });
        assert.equal(res.status, 0, res.stderr || res.stdout);
        const rigPath = path.join(outDir, `test-${fam}-rig.json`);
        const qaPath = path.join(outDir, `test-${fam}-rig-qa.png`);
        assert.ok(fs.existsSync(rigPath), `missing ${rigPath}`);
        assert.ok(fs.existsSync(qaPath), `missing ${qaPath}`);
        const manifest = JSON.parse(fs.readFileSync(rigPath, "utf8"));
        const val = validateRigManifest(manifest);
        assert.equal(val.ok, true, `manifest errors for ${fam}: ${val.errors.join("; ")}`);
        assert.equal(val.summary.partCount, 4);
        assert.ok(val.summary.layerCount >= 6);
        assert.ok(val.summary.boneCountTotal >= 10);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("solves analytical 2-bone IK accurately, handles over-extension softly, and respects bendDir", () => {
    const rPos = StageKit.solveIK2Bone(100, 100, 145, 210, 75, 75, 1);
    assert.ok(Math.hypot(rPos.endX - 145, rPos.endY - 210) < 0.8, `end miss: (${rPos.endX}, ${rPos.endY})`);
    const rNeg = StageKit.solveIK2Bone(100, 100, 145, 210, 75, 75, -1);
    assert.ok(Math.hypot(rNeg.endX - 145, rNeg.endY - 210) < 0.8);
    // Opposite bendDir must flip the knee to the opposite side of root->target line
    assert.ok(Math.hypot(rPos.kneeX - rNeg.kneeX, rPos.kneeY - rNeg.kneeY) > 25);

    const over = StageKit.solveIK2Bone(0, 0, 500, 0, 50, 50, 1);
    assert.equal(over.clamped, true);
    assert.ok(Number.isFinite(over.upperDeg) && Number.isFinite(over.lowerRelDeg));
    assert.ok(Math.hypot(over.endX, over.endY) <= 100.1);
  });

  it("guarantees zero horizontal foot slip during stance and deterministic scrub invariance", () => {
    const map = {
      logicalSize: [720, 1280],
      surfaces: {
        log: {
          yMinNorm: 0.42,
          yMaxNorm: 0.50,
          xMinNorm: 0.08,
          xMaxNorm: 0.92,
          floorCurve: [[0.08, 0.42], [0.92, 0.52]],
        },
      },
      walls: { leftXNorm: 0.05, rightXNorm: 0.95 },
    };
    const bp = getAnatomyBlueprint("hexapod");
    const solver = StageKit.createGaitSolver(bp, { stridePx: 60, liftPx: 14, duty: 0.58, baseWidthPx: 200 });

    const speed = 90;
    const originX = 180;
    const sample = (t) => StageKit.stepArticulatedGait(solver, t, {
      surface: "log",
      arenaZNorm: 0.5,
      worldX: originX + speed * t,
      originWorldX: originX,
      distancePx: speed * t,
      speedPxPerSec: speed,
      flipX: 1,
      travelDir: 1,
    }, map);

    // Check stance invariance on near-leg-front during [0.02s .. 0.30s] (inside first stance interval)
    const a = sample(0.02);
    const b = sample(0.16);
    const c = sample(0.28);
    assert.equal(a.footTargets["near-leg-front"].planted, true);
    assert.equal(b.footTargets["near-leg-front"].planted, true);
    assert.equal(c.footTargets["near-leg-front"].planted, true);
    assert.ok(Math.abs(a.footTargets["near-leg-front"].worldX - c.footTargets["near-leg-front"].worldX) < 0.01);
    assert.ok(Math.abs(a.footTargets["near-leg-front"].worldY - c.footTargets["near-leg-front"].worldY) < 0.01);

    // Verify deterministic random scrub matches sequential sampling
    const scrub = sample(0.16);
    assert.deepEqual(scrub.footTargets, b.footTargets);

    // Tripod phase separation: near-front & far-mid in Group A, far-front & near-mid in Group B
    assert.equal(a.footTargets["near-leg-front"].planted, a.footTargets["far-leg-mid"].planted);
    assert.equal(a.footTargets["near-leg-front"].planted, a.footTargets["near-leg-hind"].planted);
    const midSwing = sample(0.48); // u ≈ 0.72 -> Group A swinging, Group B planted
    assert.equal(midSwing.footTargets["near-leg-front"].planted, false);
    assert.equal(midSwing.footTargets["far-leg-front"].planted, true);
    assert.equal(midSwing.footTargets["near-leg-mid"].planted, true);
  });

  it("steps a headless multi-layer articulated creature with pin-locked sockets and full limb motion", () => {
    StageKit.resetStageTelemetry();
    const manifest = {
      version: 2,
      creatureId: "demo-squirrel",
      family: "quadruped",
      gaitType: "quadruped-bound",
      canvasAspect: 0.88,
      torsoWidthNorm: 0.46,
      torsoCenterNorm: [0.5, 0.46],
      footBaselineNorm: 0.88,
      sockets: {
        "front-shoulder": { boneId: "chest", uv: [0.62, 0.66] },
        "hind-hip": { boneId: "hip", uv: [0.24, 0.66] },
        "tail-root": { boneId: "hip", uv: [0.14, 0.54] },
      },
      parts: {
        torso: { id: "torso", src: "t.png", kind: "torso", width: 300, height: 180, aspect: 0.6, scaleToTorso: 1.0, socketUV: [0.5, 0.5], bones: getAnatomyBlueprint("quadruped").torsoBones },
        tail: { id: "tail", src: "tail.png", kind: "spring-tail", width: 220, height: 160, aspect: 0.72, scaleToTorso: 0.7, socketUV: [0.1, 0.8], midUV: [0.5, 0.45], tipUV: [0.9, 0.15], bones: [
          { id: "tail-0", parentId: null, head: [0.1, 0.8], tail: [0.4, 0.55], minRotDeg: -65, maxRotDeg: 65, blendRadius: 0.28 },
          { id: "tail-1", parentId: "tail-0", head: [0.4, 0.55], tail: [0.9, 0.15], minRotDeg: -75, maxRotDeg: 75, blendRadius: 0.28 },
        ] },
        "front-leg": { id: "front-leg", src: "fl.png", kind: "ik-leg", width: 120, height: 220, aspect: 1.83, scaleToTorso: 0.35, socketUV: [0.45, 0.12], midUV: [0.55, 0.5], tipUV: [0.62, 0.9], bones: [
          { id: "fl-u", parentId: null, head: [0.45, 0.12], tail: [0.55, 0.5], minRotDeg: -120, maxRotDeg: 120, blendRadius: 0.26 },
          { id: "fl-l", parentId: "fl-u", head: [0.55, 0.5], tail: [0.62, 0.9], minRotDeg: -130, maxRotDeg: 130, blendRadius: 0.24 },
        ] },
        "hind-leg": { id: "hind-leg", src: "hl.png", kind: "ik-leg", width: 130, height: 230, aspect: 1.77, scaleToTorso: 0.38, socketUV: [0.45, 0.12], midUV: [0.65, 0.5], tipUV: [0.45, 0.92], bones: [
          { id: "hl-u", parentId: null, head: [0.45, 0.12], tail: [0.65, 0.5], minRotDeg: -120, maxRotDeg: 120, blendRadius: 0.26 },
          { id: "hl-l", parentId: "hl-u", head: [0.65, 0.5], tail: [0.45, 0.92], minRotDeg: -130, maxRotDeg: 130, blendRadius: 0.24 },
        ] },
      },
      layers: getAnatomyBlueprint("quadruped").layers,
    };

    const creature = StageKit.createArticulatedCreature(null, manifest, { actorId: "sq-test", width: 420, height: 370 });
    const solver = StageKit.createGaitSolver(manifest, { stridePx: 80, liftPx: 22, duty: 0.52, baseWidthPx: 260 });
    const tailSpring = StageKit.createSpringChain(["tail-0", "tail-1"], { seed: 31.4, baseAmpDeg: 22 });
    const map = { logicalSize: [720, 1280], surfaces: { floor: { yMinNorm: 0.55, yMaxNorm: 0.65, xMinNorm: 0.08, xMaxNorm: 0.92 } }, walls: { leftXNorm: 0.05, rightXNorm: 0.95 } };

    let maxDisp = 0;
    for (let t = 0; t <= 1.2; t += 0.1) {
      const worldX = 220 + t * 140;
      const placement = StageKit.placeOnStage(null, null, {
        actorId: "sq-test",
        surface: "floor",
        locomotion: "ground-walker",
        arenaXNorm: worldX / 720,
        arenaZNorm: 0.5,
        baseWidthPx: 260,
        aspect: 0.88,
        flipX: 1,
      }, map);
      const gait = StageKit.stepArticulatedGait(solver, t, {
        surface: "floor",
        arenaZNorm: 0.5,
        worldX,
        originWorldX: 220,
        distancePx: t * 140,
        speedPxPerSec: 140,
        flipX: 1,
        travelDir: 1,
      }, map);
      const st = StageKit.stepArticulatedCreature(creature, t, {
        placement,
        torsoAngles: { chest: Math.sin(t * 7) * 8, hip: Math.cos(t * 7) * 10, head: Math.sin(t * 5) * 12, ear: Math.cos(t * 9) * 14 },
        torsoBobPx: gait.torsoBobPx,
        torsoPitchDeg: gait.torsoPitchDeg,
        footTargets: gait.footTargets,
        layerAngles: { tail: StageKit.stepSpringChain(tailSpring, t, gait.tailDrive) },
      });
      if (st.maxDisplacementPx > maxDisp) maxDisp = st.maxDisplacementPx;
    }

    const tel = StageKit.getStageTelemetry();
    const rig = tel.rigs["sq-test"];
    assert.equal(rig.pinLocked, true);
    assert.equal(rig.maxPinDriftPx, 0);
    assert.equal(rig.detachedPinCount, 0);
    assert.equal(rig.articulatedLayerCount, 6);
    assert.ok(maxDisp > 20, `expected generous limb displacement > 20px, got ${maxDisp}`);
    const frontUpper = rig.bones["near-front-leg:fl-u"];
    assert.ok(frontUpper && (frontUpper.maxRot - frontUpper.minRot) > 25, `expected wide 2-bone IK swing > 25 deg, got ${JSON.stringify(frontUpper)}`);
  });
});
