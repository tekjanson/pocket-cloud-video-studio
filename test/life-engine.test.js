"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  RIG_ARCHETYPES,
  TEMPERAMENTS,
  BIOME_PRESETS,
  getArchetype,
  getTemperament,
  getBiomePreset,
} = require("../lib/rig-archetypes");
const StageKit = require("../public/vendor/stage-kit.js");
const lifeRules = require("../lib/life-rules");
const { STORY_TEMPLATES, getStoryTemplate, validateCharacterArcs } = require("../lib/story-agents");

const SCENE_SLICER = path.resolve(__dirname, "..", "scripts", "scene-slicer.py");

function detrend(arr) {
  const n = arr.length;
  const xMean = (n - 1) * 0.5;
  let yMean = 0;
  for (let i = 0; i < n; i++) yMean += arr[i];
  yMean /= n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - xMean;
    sxx += dx * dx;
    sxy += dx * (arr[i] - yMean);
  }
  const slope = sxx > 1e-9 ? sxy / sxx : 0;
  return arr.map((y, i) => y - (yMean + slope * (i - xMean)));
}

function detrendedAbsCorr(a, b) {
  const da = detrend(a);
  const db = detrend(b);
  let num = 0;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < da.length; i++) {
    num += da[i] * db[i];
    sa += da[i] * da[i];
    sb += db[i] * db[i];
  }
  if (sa <= 1e-9 || sb <= 1e-9) return 0;
  return Math.abs(num / Math.sqrt(sa * sb));
}

describe("Universal Biome-Agnostic Life Engine", () => {
  it("exposes all core RIG_ARCHETYPES, TEMPERAMENTS, and BIOME_PRESETS with safe fallback getters", () => {
    for (const id of ["armored-insect", "amphibian-hopper", "raptor-bird", "butterfly-moth", "predator-quadruped", "serpent-chain", "crustacean", "swimmer"]) {
      const arch = getArchetype(id);
      assert.equal(arch.id, id);
      assert.ok(Array.isArray(arch.bones) && arch.bones.length >= 5);
    }
    assert.ok(getArchetype("armored-insect").bones.some((b) => b.id === "legs-front"));
    assert.ok(getArchetype("armored-insect").bones.some((b) => b.id === "legs-mid"));
    assert.ok(getArchetype("armored-insect").bones.some((b) => b.id === "legs-hind"));
    assert.ok(getArchetype("amphibian-hopper").bones.some((b) => b.id === "hind-thigh"));
    assert.ok(getArchetype("amphibian-hopper").bones.some((b) => b.id === "hind-foot"));
    assert.ok(getArchetype("raptor-bird").bones.some((b) => b.id === "wing-l-inner"));
    assert.ok(getArchetype("raptor-bird").bones.some((b) => b.id === "wing-l-tip"));
    assert.ok(getArchetype("predator-quadruped").bones.some((b) => b.id === "front-legs"));
    assert.ok(getArchetype("predator-quadruped").bones.some((b) => b.id === "hind-legs"));
    for (const id of ["wired", "heavy", "stalker", "calm"]) {
      const temp = getTemperament(id);
      assert.equal(temp.id, id);
      assert.equal(temp.basePeriods.length, 3);
    }
    for (const id of ["forest-floor", "desert-canyon", "arctic-tundra", "cozy-indoor", "volcanic-vent", "underwater-reef"]) {
      const biome = getBiomePreset(id);
      assert.equal(biome.id, id);
      assert.equal(biome.rimColor.length, 3);
    }
    assert.equal(getArchetype("unknown").id, "crustacean");
    assert.equal(getTemperament("unknown").id, "calm");
    assert.equal(getBiomePreset("unknown").id, "forest-floor");
  });

  it("produces uncoupled detrended motion across distinct actors while honoring bone angle bounds", () => {
    const cast = [
      ["beetle", "armored-insect", "wired", 11.3],
      ["toad", "amphibian-hopper", "heavy", 29.7],
      ["squirrel", "predator-quadruped", "wired", 53.1],
      ["owl", "raptor-bird", "stalker", 79.9],
      ["moth", "raptor-bird", "calm", 113.4],
    ];
    const sigs = {};
    for (const [id, archId, tempId, seed] of cast) {
      const arch = RIG_ARCHETYPES[archId];
      const ctrl = StageKit.createLifeController({
        actorId: id,
        seed,
        temperament: TEMPERAMENTS[tempId],
        bones: arch.bones,
      });
      sigs[id] = [];
      for (let t = 0; t <= 4.0; t += 0.145) {
        const res = StageKit.stepLifeController(ctrl, t);
        let sum = 0;
        for (const b of arch.bones) {
          const val = res.boneAngles[b.id];
          assert.ok(val >= b.minRotDeg && val <= b.maxRotDeg, `${id}.${b.id}=${val} outside [${b.minRotDeg}, ${b.maxRotDeg}]`);
          sum += val;
        }
        sigs[id].push(sum / arch.bones.length);
      }
    }
    const ids = Object.keys(sigs);
    let maxCorr = 0;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const r = detrendedAbsCorr(sigs[ids[i]], sigs[ids[j]]);
        if (r > maxCorr) maxCorr = r;
      }
    }
    assert.ok(maxCorr < 0.85, `expected uncoupled detrended correlation < 0.85, got ${maxCorr.toFixed(3)}`);
  });

  it("grounds actors onto multi-surface sloped floorCurves, tilts rotation along slope, and fades flier shadows", () => {
    const map = {
      logicalSize: [720, 1280],
      surfaces: {
        floor: { yMinNorm: 0.60, yMaxNorm: 0.72, xMinNorm: 0.08, xMaxNorm: 0.92 },
        "log-perch": {
          yMinNorm: 0.42,
          yMaxNorm: 0.50,
          xMinNorm: 0.14,
          xMaxNorm: 0.84,
          floorCurve: [
            [0.14, 0.42],
            [0.84, 0.52],
          ],
        },
        "branch-high": {
          yMinNorm: 0.14,
          yMaxNorm: 0.20,
          xMinNorm: 0.18,
          xMaxNorm: 0.74,
          floorCurve: [
            [0.18, 0.17],
            [0.74, 0.20],
          ],
        },
      },
      walls: { leftXNorm: 0.06, rightXNorm: 0.94 },
    };
    const sqEl = { style: {} };
    const sqSh = { style: {} };
    const sq = StageKit.placeOnStage(sqEl, sqSh, {
      actorId: "squirrel",
      surface: "log-perch",
      locomotion: "ground-walker",
      arenaXNorm: 0.49,
      arenaZNorm: 0.5,
      baseWidthPx: 220,
      aspect: 0.7,
    }, map);
    assert.equal(sq.surface, "log-perch");
    assert.equal(sq.footGroundErrorPx, 0);
    // Midpoint yNorm on sloped log = 0.47 -> 0.47 * 1280 = 601.6
    assert.ok(Math.abs(sq.floorY - 601.6) < 0.5, `expected floorY near 601.6, got ${sq.floorY}`);
    // Slope angle atan2(0.10*1280, 0.70*720) ≈ 14.2° -> clamped to 14°
    assert.match(sqEl.style.transform, /rotate\(14\.00deg\)/);

    const mothEl = { style: {} };
    const mothSh = { style: {} };
    StageKit.placeOnStage(mothEl, mothSh, {
      actorId: "moth",
      surface: "floor",
      locomotion: "flier",
      arenaXNorm: 0.6,
      arenaZNorm: 0.5,
      hopPx: 500,
      airborne: true,
    }, map);
    assert.equal(Number(mothSh.style.opacity), 0);

    const owlEl = { style: {} };
    const owlSh = { style: {} };
    const owl = StageKit.placeOnStage(owlEl, owlSh, {
      actorId: "owl",
      surface: "branch-high",
      locomotion: "flier",
      arenaXNorm: 0.45,
      arenaZNorm: 0.5,
    }, map);
    assert.equal(owl.surface, "branch-high");
    assert.equal(owl.footGroundErrorPx, 0);
  });

  it("enforces vis-metronome-sync thresholds (FAIL > 0.94, WARN > 0.85, PASS <= 0.85)", () => {
    const sb = {
      lifeRules: {
        enforce: true,
        minLivingActors: 2,
        minEcosystemCount: 0,
        minInteractions: 1,
        minDepthPlanes: 1,
        minArticulatedParts: 1,
      },
    };
    const makeDom = (sync) => ({
      actorCount: 2,
      livingEntityCount: 2,
      ecosystemCount: 0,
      interactionCount: 1,
      depthPlanes: ["fg"],
      trueArticulatedBoneCount: 4,
      activeMeshCount: 2,
      maxMeshDisplacementPx: 12,
      maxPairwiseActorSync: sync,
    });
    const failRes = lifeRules.evaluateSceneLifeRules({ scene: { id: "s1" }, storyboard: sb, dom: makeDom(0.98) });
    assert.ok(failRes.checks.some((c) => c.id === "vis-metronome-sync-s1" && c.severity === "fail"));

    const warnRes = lifeRules.evaluateSceneLifeRules({ scene: { id: "s1" }, storyboard: sb, dom: makeDom(0.88) });
    assert.ok(warnRes.checks.some((c) => c.id === "vis-metronome-sync-s1" && c.severity === "warn"));

    const passRes = lifeRules.evaluateSceneLifeRules({ scene: { id: "s1" }, storyboard: sb, dom: makeDom(0.45) });
    assert.ok(!passRes.checks.some((c) => c.id === "vis-metronome-sync-s1"));
  });

  it("supports affine boneTransforms foreshortening, turnScaleX smooth pivots, stepDualPoseActor, and multi-limb gaitBones", () => {
    const actor = StageKit.createSkinnedActor(null, null, {
      actorId: "moth-test",
      width: 320,
      height: 240,
      bones: getArchetype("butterfly-moth").bones,
    });
    const stats = StageKit.stepSkinnedActor(actor, 0.5, {
      boneAngles: {},
      boneTransforms: {
        "forewing-l": { rot: 18, scaleX: 0.35 },
        "forewing-r": { rot: -18, scaleX: 0.35 },
      },
    });
    assert.ok(stats.maxDisplacementPx > 15, `expected strong affine foreshortening disp > 15px, got ${stats.maxDisplacementPx}`);

    const hex = StageKit.stepLocomotion("ground-hexapod", { speedNormPerSec: 0.1 }, 0.4);
    assert.ok(hex.gaitBones["legs-front"] && hex.gaitBones["legs-mid"] && hex.gaitBones["legs-hind"]);
    const quad = StageKit.stepLocomotion("ground-quadruped", { speedNormPerSec: 0.12 }, 0.4);
    assert.ok(quad.gaitBones["front-legs"] && quad.gaitBones["hind-legs"]);
    const flutter = StageKit.stepLocomotion("flutter-wing", { airborne: true }, 0.4);
    assert.ok(flutter.gaitBones["forewing-l"].scaleX < 1.0 || flutter.gaitBones["forewing-r"].scaleX < 1.0);

    assert.equal(StageKit.turnScaleX(0.0, 1.0, 0.2, 1, -1), 1);
    const midTurn = StageKit.turnScaleX(1.1, 1.0, 0.2, 1, -1);
    assert.ok(Math.abs(midTurn) >= 0.08, `midTurn should avoid zero collapse, got ${midTurn}`);
    assert.equal(StageKit.turnScaleX(1.3, 1.0, 0.2, 1, -1), -1);

    const elA = { style: {} };
    const elB = { style: {} };
    StageKit.stepDualPoseActor(elA, elB, 1.0);
    assert.equal(elA.style.visibility, "hidden");
    assert.equal(elB.style.visibility, "visible");
    assert.equal(Number(elB.style.opacity), 1);
  });

  it("enforces vis-underanimated-cast when enforceAllCastFullMotion is true", () => {
    const sb = {
      lifeRules: {
        enforce: true,
        enforceAllCastFullMotion: true,
        minCastMeshDispPx: 14,
        minCastMovingBones: 4,
        minLivingActors: 2,
        minEcosystemCount: 0,
        minInteractions: 0,
        minDepthPlanes: 1,
        minArticulatedParts: 1,
      },
    };
    const badDom = {
      actorCount: 2,
      livingEntityCount: 2,
      ecosystemCount: 0,
      interactionCount: 0,
      depthPlanes: ["fg"],
      trueArticulatedBoneCount: 8,
      activeMeshCount: 2,
      maxMeshDisplacementPx: 30,
      actorLifeProfiles: [
        { id: "beetle", movingBoneCount: 6, meshModes: ["skeletal-skinning"], meshMaxDisplacementPx: 28, effectiveDof: 7 },
        { id: "owl", movingBoneCount: 2, meshModes: ["skeletal-skinning"], meshMaxDisplacementPx: 6, effectiveDof: 3 },
      ],
    };
    const failRes = lifeRules.evaluateSceneLifeRules({ scene: { id: "s1" }, storyboard: sb, dom: badDom });
    assert.ok(failRes.checks.some((c) => c.id === "vis-underanimated-cast-s1-owl" && c.severity === "fail"));
    assert.ok(!failRes.checks.some((c) => c.id === "vis-underanimated-cast-s1-beetle"));

    const goodDom = {
      ...badDom,
      actorLifeProfiles: [
        { id: "beetle", movingBoneCount: 6, meshModes: ["skeletal-skinning"], meshMaxDisplacementPx: 28, effectiveDof: 7 },
        { id: "owl", movingBoneCount: 6, meshModes: ["skeletal-skinning"], meshMaxDisplacementPx: 26, effectiveDof: 7 },
      ],
    };
    const passRes = lifeRules.evaluateSceneLifeRules({ scene: { id: "s1" }, storyboard: sb, dom: goodDom });
    assert.ok(!passRes.checks.some((c) => c.id.startsWith("vis-underanimated-cast-")));
  });

  it("validates protagonist micro-stories, gaze aiming, world props, and vis-aimless-character gate", () => {
    for (const id of ["forager-stash", "pollinator-graze", "apex-stalker", "defensive-standoff", "ambush-predator"]) {
      const tpl = getStoryTemplate(id);
      assert.ok(tpl && STORY_TEMPLATES[id]);
      assert.ok(tpl.beatIntents.length >= 4);
    }

    const validCheck = validateCharacterArcs([
      {
        actorId: "squirrel",
        goal: "Grab and stash acorn",
        motivation: "Foraging",
        beats: [
          { id: "b1", intent: "spot-acorn", startU: 0, endU: 0.5, targetId: "acorn" },
          { id: "b2", intent: "stash-acorn", startU: 0.5, endU: 1.0, targetId: "acorn" },
        ],
      },
    ]);
    assert.equal(validCheck.ok, true);
    assert.equal(validCheck.validCount, 1);

    const invalidCheck = validateCharacterArcs([{ actorId: "bg-bird", goal: "", motivation: "", beats: [] }]);
    assert.equal(invalidCheck.ok, false);
    assert.ok(invalidCheck.issues.length >= 3);

    // aimHeadAt points head rotation & eye offset toward target
    const gazeDownRight = StageKit.aimHeadAt({ x: 200, y: 200 }, { x: 400, y: 380 }, 1, 22);
    assert.ok(gazeDownRight.headDeg > 0 && gazeDownRight.lookOffsetX > 0 && gazeDownRight.lookOffsetY > 0);

    // createStoryAgent + stepStoryAgent + stepWorldProp
    if (StageKit.resetStageTelemetry) StageKit.resetStageTelemetry();
    const agent = StageKit.createStoryAgent({
      actorId: "squirrel",
      role: "forager",
      goal: "Stash the golden acorn",
      motivation: "Winter food storage",
      beats: [
        { id: "spot", intent: "spot-acorn", startU: 0, endU: 0.45, targetId: "acorn", gazeTargetId: "acorn" },
        { id: "carry", intent: "carry-acorn", startU: 0.45, endU: 1.0, targetId: "acorn", gazeTargetId: "beetle" },
      ],
    });
    const r1 = StageKit.stepStoryAgent(agent, 1.0, {
      durationSec: 5.0,
      positions: { squirrel: { x: 180, y: 580, flipX: 1 }, acorn: { x: 310, y: 580 }, beetle: { x: 200, y: 860 } },
    });
    const r2 = StageKit.stepStoryAgent(agent, 3.5, {
      durationSec: 5.0,
      positions: { squirrel: { x: 380, y: 590, flipX: 1 }, acorn: { x: 390, y: 560 }, beetle: { x: 200, y: 860 } },
    });
    assert.equal(r1.intent, "spot-acorn");
    assert.equal(r2.intent, "carry-acorn");
    assert.ok(r2.gaze.lookOffsetY > 0);

    const propEl = { style: {} };
    const wp = StageKit.stepWorldProp(propEl, {
      propId: "acorn",
      attachedTo: { actorId: "squirrel", worldX: 380, worldY: 590, offsetX: 18, offsetY: -22 },
      stateLabel: "carried",
    }, { logicalSize: [720, 1280] });
    assert.equal(wp.worldX, 398);
    assert.equal(wp.worldY, 568);
    assert.equal(wp.carriedBy, "squirrel");

    const tel = StageKit.getStageTelemetry();
    assert.equal(tel.storyArcs.squirrel.beatsVisited.length, 2);
    assert.equal(tel.worldProps.acorn.carriedBy, "squirrel");

    // vis-aimless-character gate fails background actor missing a micro-story
    const sb = {
      lifeRules: {
        enforce: true,
        enforceCharacterArcs: true,
        minStoryBeatsPerActor: 2,
        minLivingActors: 2,
        minEcosystemCount: 0,
        minInteractions: 0,
        minDepthPlanes: 1,
        minArticulatedParts: 1,
      },
    };
    const badDom = {
      actorCount: 2,
      livingEntityCount: 2,
      ecosystemCount: 0,
      interactionCount: 0,
      depthPlanes: ["fg"],
      trueArticulatedBoneCount: 8,
      activeMeshCount: 2,
      maxMeshDisplacementPx: 25,
      actorLifeProfiles: [
        { id: "squirrel", movingBoneCount: 6, meshModes: ["skeletal-skinning"], meshMaxDisplacementPx: 25, effectiveDof: 7 },
        { id: "owl", movingBoneCount: 6, meshModes: ["skeletal-skinning"], meshMaxDisplacementPx: 22, effectiveDof: 7 },
      ],
      storyArcProfiles: [
        { actorId: "squirrel", goal: "Stash acorn", beatsVisited: ["spot", "carry"], targetsInteracted: ["acorn"] },
      ],
    };
    const failRes = lifeRules.evaluateSceneLifeRules({ scene: { id: "s1" }, storyboard: sb, dom: badDom });
    assert.ok(failRes.checks.some((c) => c.id === "vis-aimless-character-s1-owl" && c.severity === "fail"));
    assert.ok(!failRes.checks.some((c) => c.id === "vis-aimless-character-s1-squirrel"));

    const goodDom = {
      ...badDom,
      storyArcProfiles: [
        { actorId: "squirrel", goal: "Stash acorn", beatsVisited: ["spot", "carry"], targetsInteracted: ["acorn"] },
        { actorId: "owl", goal: "Intercept moth", beatsVisited: ["track", "dive"], targetsInteracted: ["moth"] },
      ],
    };
    const passRes = lifeRules.evaluateSceneLifeRules({ scene: { id: "s1" }, storyboard: sb, dom: goodDom });
    assert.ok(!passRes.checks.some((c) => c.id.startsWith("vis-aimless-character-")));
  });

  it("scene-slicer.py preserves multi-surface floorCurve maps and biome lighting metadata", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "life-slice-"));
    try {
      const bg = path.join(tmp, "bg.jpg");
      const spec = path.join(tmp, "spec.json");
      const mk = spawnSync("python3", [
        "-c",
        `from PIL import Image; Image.new("RGB", (720, 1280), (40, 80, 48)).save(${JSON.stringify(bg)})`,
      ], { encoding: "utf8" });
      assert.equal(mk.status, 0, mk.stderr);

      fs.writeFileSync(spec, JSON.stringify({
        logicalSize: [720, 1280],
        biome: "forest-floor",
        lighting: BIOME_PRESETS["forest-floor"],
        walkableFloor: {
          yMinNorm: 0.60,
          yMaxNorm: 0.72,
          defaultFootYNorm: 0.68,
          xMinNorm: 0.08,
          xMaxNorm: 0.92,
          floorCurve: [[0.08, 0.70], [0.50, 0.66], [0.92, 0.70]],
        },
        surfaces: {
          floor: {
            yMinNorm: 0.60,
            yMaxNorm: 0.72,
            defaultFootYNorm: 0.68,
            xMinNorm: 0.08,
            xMaxNorm: 0.92,
            floorCurve: [[0.08, 0.70], [0.50, 0.66], [0.92, 0.70]],
          },
          "log-perch": {
            yMinNorm: 0.42,
            yMaxNorm: 0.50,
            defaultFootYNorm: 0.46,
            xMinNorm: 0.14,
            xMaxNorm: 0.84,
            floorCurve: [[0.14, 0.43], [0.84, 0.50]],
          },
        },
        walls: { leftXNorm: 0.06, rightXNorm: 0.94 },
        captionLane: { yMinNorm: 0.78, yMaxNorm: 0.92 },
        occluders: [],
        anchors: { testStart: { xNorm: 0.3, yNorm: 0.68 } },
      }));

      const res = spawnSync("python3", [SCENE_SLICER, "--input", bg, "--spec", spec, "--out-dir", tmp, "--name", "test"], {
        encoding: "utf8",
        timeout: 30000,
      });
      assert.equal(res.status, 0, res.stderr + res.stdout);
      const outMap = JSON.parse(fs.readFileSync(path.join(tmp, "test-map.json"), "utf8"));
      assert.equal(outMap.biome, "forest-floor");
      assert.ok(outMap.surfaces["log-perch"]);
      assert.equal(outMap.surfaces["log-perch"].floorCurve.length, 2);
      assert.ok(fs.existsSync(path.join(tmp, "test-map-qa.png")));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
