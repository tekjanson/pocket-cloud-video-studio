"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const versusSeries = require("../lib/versus-series");
const lifeRules = require("../lib/life-rules");
const { auditStoryboardTruth } = require("../lib/truth-engine");
const { createProjectStore } = require("../lib/project-store");

const STUDIO_ROOT = path.resolve(__dirname, "..");
const SLICER = path.join(STUDIO_ROOT, "scripts", "rig-chunk-slicer.py");
const VERIFIER = path.join(STUDIO_ROOT, "scripts", "rig-verify.py");
const SCENE_SLICER = path.join(STUDIO_ROOT, "scripts", "scene-slicer.py");

function runPy(args) {
  return spawnSync("python3", args, { encoding: "utf8", timeout: 30000 });
}

describe("Pin-Locked Multi-Chunk Rigging & Paper-Cut Animal Arena", () => {
  it("slices a synthetic multi-limb sprite and passes rig-verify.py when pinned & overlapped", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-rig-pass-"));
    try {
      const src = path.join(tmp, "bot.png");
      const spec = path.join(tmp, "bot-spec.json");
      const mk = runPy([
        "-c",
        `from PIL import Image, ImageDraw
im = Image.new("RGBA", (320, 240), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
d.rounded_rectangle([80, 60, 240, 180], radius=24, fill=(220, 90, 50, 255))
d.rounded_rectangle([20, 95, 110, 145], radius=18, fill=(60, 140, 220, 255))
d.rounded_rectangle([210, 95, 300, 145], radius=18, fill=(240, 180, 40, 255))
im.save(${JSON.stringify(src)})`,
      ]);
      assert.equal(mk.status, 0, mk.stderr);

      fs.writeFileSync(
        spec,
        JSON.stringify({
          paperRimPx: 2,
          overlapPx: 14,
          chunks: [
            { id: "torso", parentId: null, shape: "rect", box: [0.25, 0.22, 0.75, 0.78], pin: [0.5, 0.5], minRotDeg: -6, maxRotDeg: 6, zOrder: 2 },
            { id: "left-arm", parentId: "torso", shape: "rect", box: [0.02, 0.35, 0.36, 0.65], pin: [0.30, 0.5], minRotDeg: -22, maxRotDeg: 22, zOrder: 1 },
            { id: "right-arm", parentId: "torso", shape: "rect", box: [0.64, 0.35, 0.98, 0.65], pin: [0.70, 0.5], minRotDeg: -22, maxRotDeg: 22, zOrder: 3 },
          ],
        })
      );

      const sl = runPy([SLICER, "--input", src, "--out-dir", tmp, "--name", "bot", "--spec", spec]);
      assert.equal(sl.status, 0, sl.stderr + sl.stdout);
      assert.ok(fs.existsSync(path.join(tmp, "bot-chunks.json")));
      assert.ok(fs.existsSync(path.join(tmp, "bot-chunks-qa.png")));

      const vf = runPy([VERIFIER, "--manifest", path.join(tmp, "bot-chunks.json"), "--json"]);
      assert.equal(vf.status, 0, vf.stdout + vf.stderr);
      const report = JSON.parse(vf.stdout);
      assert.equal(report.ok, true);
      assert.equal(report.failures.length, 0);
      assert.equal(report.restIslands, 1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rig-verify.py FAILS when a child limb floats detached from its parent", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-rig-fail-"));
    try {
      const mk = runPy([
        "-c",
        `from PIL import Image, ImageDraw
body = Image.new("RGBA", (320, 240), (0, 0, 0, 0))
ImageDraw.Draw(body).rounded_rectangle([40, 70, 140, 170], radius=16, fill=(200, 70, 50, 255))
body.save(${JSON.stringify(path.join(tmp, "bad-body.png"))})
limb = Image.new("RGBA", (320, 240), (0, 0, 0, 0))
ImageDraw.Draw(limb).rounded_rectangle([220, 90, 300, 150], radius=12, fill=(70, 150, 220, 255))
limb.save(${JSON.stringify(path.join(tmp, "bad-limb.png"))})`,
      ]);
      assert.equal(mk.status, 0, mk.stderr);

      const manifest = {
        version: 1,
        name: "bad",
        size: [320, 240],
        chunks: [
          { id: "body", parentId: null, file: "bad-body.png", pin: [0.3, 0.5], pinPx: [96, 120], minRotDeg: -5, maxRotDeg: 5, depthIndex: 0, zOrder: 1 },
          { id: "limb", parentId: "body", file: "bad-limb.png", pin: [0.55, 0.5], pinPx: [176, 120], minRotDeg: -20, maxRotDeg: 20, depthIndex: 1, zOrder: 2 },
        ],
      };
      const mp = path.join(tmp, "bad-chunks.json");
      fs.writeFileSync(mp, JSON.stringify(manifest));

      const vf = runPy([VERIFIER, "--manifest", mp, "--json"]);
      assert.equal(vf.status, 1, "detached rig must exit non-zero");
      const report = JSON.parse(vf.stdout);
      assert.equal(report.ok, false);
      assert.ok(report.failures.length > 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("enforces vis-rig-pin-detached in life-rules.js when pinLocked rig drifts or detaches", () => {
    const baseScene = { id: "s01-vs" };
    const sb = { lifeRules: { enforce: true, enforceJointArticulation: true, enforcePinLock: true, minHeroDof: 2, minArticulatedParts: 2, minLivingActors: 1, minEcosystemCount: 0, minInteractions: 0, minDepthPlanes: 1 } };
    const badDom = {
      actorCount: 1,
      ecosystemCount: 0,
      livingEntityCount: 1,
      interactionCount: 0,
      depthPlanes: ["fg"],
      trueArticulatedBoneCount: 3,
      activeMeshCount: 0,
      maxMeshDisplacementPx: 0,
      actorLifeProfiles: [
        {
          id: "mantis",
          anatomy: "crustacean",
          role: "spotlight",
          boneCount: 3,
          movingBoneCount: 3,
          boneIds: ["torso", "tail", "club"],
          movingBoneIds: ["torso", "tail", "club"],
          staticBoneIds: [],
          effectiveDof: 4,
          hasFollowThrough: true,
          pinLocked: true,
          pinnedBoneCount: 2,
          detachedPinCount: 1,
          maxPinDriftPx: 99,
        },
      ],
    };
    const badRep = lifeRules.evaluateSceneLifeRules({ scene: baseScene, dom: badDom, storyboard: sb });
    assert.ok(badRep.checks.some((c) => c.id.startsWith("vis-rig-pin-detached-") && c.severity === "fail"));

    const goodDom = JSON.parse(JSON.stringify(badDom));
    goodDom.actorLifeProfiles[0].detachedPinCount = 0;
    goodDom.actorLifeProfiles[0].maxPinDriftPx = 0;
    const goodRep = lifeRules.evaluateSceneLifeRules({ scene: baseScene, dom: goodDom, storyboard: sb });
    assert.ok(!goodRep.checks.some((c) => c.id.startsWith("vis-rig-pin-detached-")));
  });

  it("scaffolds Paper-Cut Animal Arena Ep1 with zero outro/promo and passing truth check", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-series-"));
    try {
      const store = createProjectStore({ dataDir: path.join(tmp, "data") });
      const seriesDir = path.join(tmp, "series");
      fs.mkdirSync(path.join(seriesDir, "assets"), { recursive: true });
      const res = versusSeries.scaffoldVersusEpisode({
        store,
        seriesDir,
        matchupId: "mantis-vs-crab",
        episodeNumber: 1,
      });
      assert.equal(res.ok, true);
      const sb = res.storyboard;
      assert.equal(sb.format, "9:16");
      assert.equal(sb.closingLoop.enabled, false);
      assert.equal(sb.music.track, "paper-battle.wav");
      assert.equal(sb.lifeRules.enforcePinLock, true);
      assert.equal(sb.scenes.length, 6);
      const promoRe = /\b(github|subscribe|example|comment|outro)\b/i;
      for (const sc of sb.scenes) {
        assert.ok(!promoRe.test(sc.narration), `unexpected promo word in ${sc.id}: ${sc.narration}`);
        assert.ok(sc.showOutroStrip !== true);
      }
      const proj = store.getProject(res.episode.projectId);
      const truth = auditStoryboardTruth(sb, { assetsDir: proj.assetsDir });
      assert.equal(truth.failCount, 0, JSON.stringify(truth.checks));
      assert.ok(truth.score >= 80, `expected truth score >= 80, got ${truth.score}`);
      const s01Html = fs.readFileSync(path.join(proj.assetsDir, "s01-vs-intro.html"), "utf8");
      assert.ok(s01Html.includes("createSkinnedActor"), "versus-series must use fluid skeletal skinning");
      assert.ok(s01Html.includes("placeOnStage"), "versus-series must use 2.5D spatial grounding");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("scene-slicer.py emits shifted far plate, occluder PNG, map.json, and QA sheet", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-scene-slice-"));
    try {
      const bg = path.join(tmp, "bg.jpg");
      const spec = path.join(tmp, "spec.json");
      const mk = runPy(["-c", `from PIL import Image; Image.new("RGB", (360, 640), (24, 48, 72)).save(${JSON.stringify(bg)})`]);
      assert.equal(mk.status, 0, mk.stderr);
      fs.writeFileSync(
        spec,
        JSON.stringify({
          logicalSize: [360, 640],
          bgShiftYNorm: -0.05,
          walkableFloor: { yMinNorm: 0.56, yMaxNorm: 0.67, defaultFootYNorm: 0.63, xMinNorm: 0.08, xMaxNorm: 0.92 },
          walls: { leftXNorm: 0.07, rightXNorm: 0.93 },
          occluders: [{ id: "rock", featherPx: 4, polygon: [[0, 0.55], [0.2, 0.65], [0.2, 0.78], [0, 0.78]] }],
          anchors: { leftStart: { xNorm: 0.25, yNorm: 0.63 } },
        })
      );
      const sl = runPy([SCENE_SLICER, "--input", bg, "--spec", spec, "--out-dir", tmp, "--name", "test-arena"]);
      assert.equal(sl.status, 0, sl.stderr + sl.stdout);
      for (const f of ["test-arena-far.jpg", "test-arena-occluder-fg.png", "test-arena-map.json", "test-arena-map-qa.png"]) {
        assert.ok(fs.existsSync(path.join(tmp, f)), `missing ${f}`);
      }
      const sm = JSON.parse(fs.readFileSync(path.join(tmp, "test-arena-map.json"), "utf8"));
      assert.equal(sm.farPlate, "test-arena-far.jpg");
      assert.equal(sm.occluderPlate, "test-arena-occluder-fg.png");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("enforces vis-actor-floating in life-rules.js when ground-walker floats >14px", () => {
    const sb = { lifeRules: { enforce: false, enforceJointArticulation: false, enforceSpatialGrounding: true } };
    const bad = lifeRules.evaluateSceneLifeRules({
      scene: { id: "s02" },
      dom: { spatialProfiles: [{ actorId: "crab", locomotion: "ground-walker", alwaysGroundErrorPx: 42, airborne: false }] },
      storyboard: sb,
    });
    assert.ok(bad.checks.some((c) => c.id.startsWith("vis-actor-floating-") && c.severity === "fail"));
    const good = lifeRules.evaluateSceneLifeRules({
      scene: { id: "s02" },
      dom: { spatialProfiles: [{ actorId: "crab", locomotion: "ground-walker", alwaysGroundErrorPx: 0, airborne: false }] },
      storyboard: sb,
    });
    assert.ok(!good.checks.some((c) => c.id.startsWith("vis-actor-floating-")));
  });
});
