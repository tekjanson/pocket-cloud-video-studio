"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const celSlop = require("../lib/cel-slop-engine");
const celSeries = require("../lib/cel-series-engine");
const lifeRules = require("../lib/life-rules");
const { listBlinkAssets, importBlinkAssetToProject } = require("../lib/blink-asset-bridge");
const { createProjectStore } = require("../lib/project-store");
const { auditStoryboardTruth } = require("../lib/truth-engine");
const celSdk = require("../../../shared/cel-sheet/index.js");
const SK = require("../public/vendor/stage-kit");

test("cel-slop-engine builds 9:16 12fps storyboard with zero promo outro and shorts-pop captions", () => {
  const sb = celSlop.buildCelSlopStoryboard({
    id: "test-cel-short",
    title: "Test Cel Arcade",
    format: "9:16",
    actors: ["hero-marcy", "hero-arthur"],
    fxIds: ["fx-slash-arc", "fx-blink-burst"],
  });
  assert.equal(sb.format, "9:16");
  assert.equal(sb.style, "cel-slop-12fps");
  assert.equal(sb.captions.burnIn, true);
  assert.equal(sb.captions.style, "shorts-pop");
  assert.equal(sb.closingLoop.enabled, false);
  assert.equal(sb.voiceLock.enforce, true);
  assert.ok(sb.scenes.length >= 4);
  assert.equal(sb.scenes[0].visual.type, "motion-html");
  assert.equal(sb.scenes[0].visual.htmlSrc, sb.scenes[0].htmlSrc);
  assert.equal(sb.scenes[0].showOutroStrip, false);
  assert.match(sb.scenes[0]._stageHtml, /stepCelActor/);
  assert.match(sb.scenes[0]._stageHtml, /spawnCelFx/);
  assert.match(sb.scenes[0]._stageHtml, /stepParallaxCamera/);
  assert.match(sb.scenes[0]._stageHtml, /stepShotCut/);
  assert.match(sb.scenes[0]._stageHtml, /findWordTime/);
  assert.match(sb.scenes[0]._stageHtml, /computeHitImpact/);
});

test("StageKit exports createCelActor, stepCelActor, spawnCelFx and steps cel frames at 12fps", () => {
  assert.equal(typeof SK.createCelActor, "function");
  assert.equal(typeof SK.stepCelActor, "function");
  assert.equal(typeof SK.spawnCelFx, "function");
  const drawn = [];
  const fakeCtx = {
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    drawImage(_img, sx, sy, sw, sh, dx, dy, dw, dh) { drawn.push({ sx, sy, sw, sh, dx, dy, dw, dh }); },
  };
  const actor = SK.createCelActor({
    id: "hero-marcy",
    img: {},
    meta: { frameW: 256, frameH: 256, anchor: { x: 0.5, y: 0.92 }, clips: { run: { frames: [2, 3, 4, 5], fps: 12, loop: true } } },
    clip: "run",
    drawH: 256,
  });
  const r0 = SK.stepCelActor(fakeCtx, actor, 0.0);
  const r1 = SK.stepCelActor(fakeCtx, actor, 0.09);
  assert.equal(r0.frame, 2);
  assert.equal(r1.frame, 3);
  assert.equal(drawn.length, 2);
  assert.equal(drawn[0].sx, 512);
  assert.equal(drawn[1].sx, 768);
});

test("listCelSheets reads compiled cel packs from store directory", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cel-slop-list-"));
  const pdir = path.join(tmp, "hero-demo");
  fs.mkdirSync(pdir, { recursive: true });
  fs.writeFileSync(path.join(pdir, "hero-demo-cel12.png"), "png");
  fs.writeFileSync(path.join(pdir, "hero-demo-cel12.json"), JSON.stringify({ id: "hero-demo", label: "Demo", template: "hero-12", image: "hero-demo-cel12.png", frameW: 256, frameH: 256, frameCount: 12, clips: { idle: { frames: [0, 1], fps: 4, loop: true } } }));
  const items = celSlop.listCelSheets(tmp);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, "hero-demo");
  assert.equal(items[0].isVfx, false);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("StageKit stepCelActor reads multi-row 2D grid atlases (schemaVersion 2) and matches PocketCelPlayer rects", () => {
  const meta = {
    schemaVersion: 2,
    id: "hero-dyn",
    image: "hero-dyn-cel12.png",
    frameCount: 28,
    cols: 8,
    rows: 4,
    frameW: 224,
    frameH: 224,
    anchor: { x: 0.5, y: 0.92 },
    clips: { walk: { frames: [12, 13, 14, 15, 16, 17, 18, 19], fps: 12, loop: true } },
  };
  const skDrawn = [];
  const plDrawn = [];
  const makeCtx = (arr) => ({
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    drawImage(_img, sx, sy, sw, sh, dx, dy, dw, dh) { arr.push({ sx, sy, sw, sh, dx, dy, dw, dh }); },
  });
  const actor = SK.createCelActor({ id: "hero-dyn", img: {}, meta, clip: "walk", drawH: 224 });
  const player = celSdk.createCelPlayer();
  const sheet = player.registerSheet("hero-dyn", meta, {});

  for (let fi = 0; fi < meta.frameCount; fi += 1) {
    skDrawn.length = 0;
    plDrawn.length = 0;
    const singleMeta = { ...meta, clips: { probe: { frames: [fi], fps: 12, loop: true } } };
    const singleActor = SK.createCelActor({ id: "probe", img: {}, meta: singleMeta, clip: "probe", drawH: 224, recordTelemetry: false });
    SK.stepCelActor(makeCtx(skDrawn), singleActor, 0);
    player.drawCelFrame(makeCtx(plDrawn), sheet, fi, 0, 0, 224);
    assert.deepEqual(
      { sx: skDrawn[0].sx, sy: skDrawn[0].sy, sw: skDrawn[0].sw, sh: skDrawn[0].sh },
      { sx: plDrawn[0].sx, sy: plDrawn[0].sy, sw: plDrawn[0].sw, sh: plDrawn[0].sh },
      `mismatch at frame ${fi}`
    );
  }
  const r = SK.stepCelActor(makeCtx(skDrawn), actor, 5 / 12 + 0.001);
  assert.equal(r.frame, 17);
});

test("StageKit stepCelActor emits celActors telemetry and detects clip mismatches", () => {
  SK.resetStageTelemetry();
  const fakeEl = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
  const fakeCtx = { save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, drawImage() {} };
  const meta = {
    schemaVersion: 2,
    id: "hero-marcy",
    frameCount: 12,
    cols: 4,
    rows: 3,
    frameW: 256,
    frameH: 256,
    anchor: { x: 0.5, y: 0.92 },
    clips: {
      idle: { frames: [0, 1], fps: 4, loop: true },
      run: { frames: [2, 3, 4, 5], fps: 12, loop: true },
    },
  };
  const actor = SK.createCelActor({ id: "marcy", sheetId: "hero-marcy", img: {}, meta, clip: "run", drawH: 256, groundY: 600, qaPass: true, el: fakeEl });
  SK.stepCelActor(fakeCtx, actor, 0.0, { x: 200, y: 602, clip: "run" });
  SK.stepCelActor(fakeCtx, actor, 0.1, { x: 220, y: 600, clip: "run" });
  SK.stepCelActor(fakeCtx, actor, 0.2, { x: 240, y: 600, clip: "run" });
  const mm = SK.stepCelActor(fakeCtx, actor, 0.3, { x: 240, y: 600, clip: "talk" });
  assert.equal(mm.clipMismatch, true);
  assert.equal(mm.clipName, "idle");
  assert.match(fakeEl.attrs["data-cel-state"], /^idle:\d+$/);

  const tel = SK.getStageTelemetry();
  const entry = tel.celActors.marcy;
  assert.equal(entry.sheetId, "hero-marcy");
  assert.equal(entry.frameCount, 12);
  assert.equal(entry.qaPass, true);
  assert.ok(entry.distinctFramesPlayed >= 3);
  assert.equal(entry.clipTransitionCount, 1);
  assert.equal(entry.clipMismatches.length, 1);
  assert.equal(entry.clipMismatches[0].requested, "talk");
  assert.equal(entry.clipMismatches[0].resolved, "idle");
  assert.equal(entry.footY, 600);
  assert.equal(entry.footGroundDeltaPx, 2);
  assert.ok(entry.screenBounds && entry.screenBounds.w > 0);
  assert.equal(globalThis.__MOTION_TELEMETRY__.celActors.marcy, entry);
});

test("life-rules recognizes verified multi-frame cel actors and catches frozen, missing-QA, mismatch, and 1-frame cutouts", () => {
  const sb = {
    lifeRules: {
      enforce: true,
      minDepthPlanes: 3,
      minLivingActors: 1,
      minEcosystemCount: 0,
      minInteractions: 0,
      minHeroDof: 4,
      minArticulatedParts: 2,
    },
  };
  const good = lifeRules.evaluateSceneLifeRules({
    scene: { id: "s01", durationSec: 4.5, visual: { engine: "cel-series", celActors: ["hero-marcy"] } },
    storyboard: sb,
    dom: {
      durationSec: 4.5,
      actorCount: 1,
      livingEntityCount: 1,
      ecosystemCount: 0,
      interactionCount: 0,
      depthPlanes: ["bg-far", "mid", "fg", "fg-frame"],
      trueArticulatedBoneCount: 0,
      activeMeshCount: 0,
      celActors: [{ id: "hero-marcy", sheetId: "hero-marcy", frameCount: 12, distinctFramesPlayed: 4, footGroundDeltaPx: 2, qaPass: true, clipMismatches: [] }],
    },
  });
  assert.equal(good.checks.filter((c) => c.severity === "fail").length, 0, JSON.stringify(good.checks));
  assert.equal(good.metrics.verifiedCelActorCount, 1);

  // 1-frame static cutout MUST still fail vis-cardboard-flat-sprite
  const oneFrame = lifeRules.evaluateSceneLifeRules({
    scene: { id: "s02", durationSec: 4.5 },
    storyboard: sb,
    dom: {
      durationSec: 4.5,
      actorCount: 1,
      livingEntityCount: 1,
      depthPlanes: ["bg-far", "mid", "fg"],
      trueArticulatedBoneCount: 0,
      activeMeshCount: 0,
      celActors: [{ id: "flat", sheetId: "flat", frameCount: 1, distinctFramesPlayed: 1, footGroundDeltaPx: 0, qaPass: true, clipMismatches: [] }],
    },
  });
  assert.ok(oneFrame.checks.some((c) => c.id.startsWith("vis-cardboard-flat-sprite-")));

  // Frozen loop + missing QA + clip mismatch
  const bad = lifeRules.evaluateSceneLifeRules({
    scene: { id: "s03", durationSec: 4.0, visual: { engine: "cel-series", celActors: ["hero-ghost"] } },
    storyboard: sb,
    celRoot: os.tmpdir(),
    dom: {
      durationSec: 4.0,
      actorCount: 1,
      livingEntityCount: 1,
      depthPlanes: ["bg-far", "mid", "fg"],
      celActors: [{
        id: "hero-ghost",
        sheetId: "hero-ghost",
        frameCount: 12,
        distinctFramesPlayed: 2,
        footGroundDeltaPx: 0,
        qaPass: false,
        clipMismatches: [{ requested: "talk", resolved: "idle" }],
      }],
    },
  });
  assert.ok(bad.checks.some((c) => c.id.startsWith("vis-cel-frozen-loop-")));
  assert.ok(bad.checks.some((c) => c.id.startsWith("vis-cel-missing-qa-")));
  assert.ok(bad.checks.some((c) => c.id.startsWith("vis-cel-clip-mismatch-")));
});

test("blink-asset-bridge lists and imports celSheet into project assetsDir", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cel-bridge-"));
  const blinkDir = path.join(tmp, "blink-assets");
  const celStore = path.join(tmp, "cel-store");
  const projAssets = path.join(tmp, "proj-assets");
  fs.mkdirSync(path.join(blinkDir, "cel-sheets"), { recursive: true });
  fs.mkdirSync(path.join(celStore, "hero-demo"), { recursive: true });

  const meta = {
    schemaVersion: 2, id: "hero-demo", label: "Hero Demo", template: "hero-12", image: "hero-demo-cel12.png",
    frameCount: 12, cols: 4, rows: 3, frameW: 256, frameH: 256, anchor: { x: 0.5, y: 0.92 },
    clips: { idle: { frames: [0, 1], fps: 4, loop: true } },
  };
  fs.writeFileSync(path.join(blinkDir, "cel-sheets", "hero-demo-cel12.json"), JSON.stringify(meta));
  fs.writeFileSync(path.join(blinkDir, "cel-sheets", "hero-demo-cel12.png"), "png");
  fs.writeFileSync(path.join(celStore, "hero-demo", "hero-demo-cel12-qa.json"), JSON.stringify({ pass: true, score: 98 }));

  const listed = listBlinkAssets({ blinkAssetsDir: blinkDir, celRoot: celStore });
  assert.equal(listed.counts.celSheets, 1);
  assert.equal(listed.celSheets[0].id, "hero-demo");

  const imp = importBlinkAssetToProject({
    projectAssetsDir: projAssets,
    assetType: "celSheet",
    celId: "hero-demo",
    blinkAssetsDir: blinkDir,
    celRoot: celStore,
  });
  assert.equal(imp.ok, true);
  assert.equal(imp.qaPass, true);
  assert.ok(fs.existsSync(path.join(projAssets, "cel-sheets", "hero-demo-cel12.json")));
  assert.ok(fs.existsSync(path.join(projAssets, "cel-sheets", "hero-demo-cel12.png")));
  assert.ok(fs.existsSync(path.join(projAssets, "cel-sheets", "hero-demo-cel12-qa.json")));
  assert.ok(fs.existsSync(path.join(projAssets, "cel-sheets", "cast-registry.json")));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("cel-series-engine scaffolds 6-beat 9:16 episode with game-cutaway, snapshots, truth pass, and single-beat reroll", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cel-series-"));
  const store = createProjectStore({ dataDir: path.join(tmp, "data") });
  const seriesDir = path.join(tmp, "series");
  const celRoot = path.join(tmp, "cel-store");
  const makePack = (id, clips) => {
    const d = path.join(celRoot, id);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, `${id}-cel12.png`), "png");
    fs.writeFileSync(path.join(d, `${id}-cel12.json`), JSON.stringify({
      schemaVersion: 2, id, label: id, template: id.startsWith("fx-") ? "vfx-burst-12" : "hero-12",
      image: `${id}-cel12.png`, frameCount: 12, cols: 4, rows: 3, frameW: 256, frameH: 256,
      anchor: { x: 0.5, y: 0.92 }, clips,
    }));
    fs.writeFileSync(path.join(d, `${id}-cel12-qa.json`), JSON.stringify({ pass: true, score: 100 }));
  };
  const heroClips = {
    idle: { frames: [0, 1], fps: 4, loop: true },
    run: { frames: [2, 3, 4, 5], fps: 12, loop: true },
    jump: { frames: [6], fps: 1, loop: false },
    blink: { frames: [7, 6, 1], fps: 12, loop: false },
    slash: { frames: [8, 9, 1], fps: 12, loop: false },
    victory: { frames: [11, 1], fps: 4, loop: true },
  };
  makePack("hero-marcy", heroClips);
  makePack("hero-arthur", heroClips);
  makePack("enemy-charger", { idle: { frames: [0, 1], fps: 4, loop: true }, run: { frames: [2, 3, 4, 5], fps: 10, loop: true }, charge: { frames: [7, 2, 4, 6], fps: 12, loop: true }, hit: { frames: [10], fps: 1, loop: false } });
  makePack("fx-blink-burst", { play: { frames: [0, 1, 2, 3, 4, 5], fps: 24, loop: false } });
  makePack("fx-slash-arc", { play: { frames: [0, 1, 2, 3, 4, 5], fps: 24, loop: false } });

  const res = celSeries.scaffoldCelSeriesEpisode({
    store,
    seriesDir,
    premiseId: "blink-too-far",
    celRoot,
    blinkAssetsDir: path.join(tmp, "no-blink"),
  });
  assert.equal(res.ok, true);
  assert.equal(res.storyboard.format, "9:16");
  assert.equal(res.storyboard.closingLoop.enabled, false);
  assert.equal(res.storyboard.captions.burnIn, true);
  assert.equal(res.storyboard.captions.style, "shorts-pop");
  assert.ok(res.storyboard.scenes.length >= 6 && res.storyboard.scenes.length <= 8);
  assert.ok(res.episode.durationSec >= 25 && res.episode.durationSec <= 38);
  assert.ok(res.episode.backdropCount >= 3);
  const hookWords = res.storyboard.scenes[0].narration.trim().split(/\s+/).length;
  assert.ok(hookWords <= 12, `Beat 1 hook too long: ${hookWords}`);
  const promoRe = /\b(github|subscribe|example|comment|outro)\b/i;
  for (const sc of res.storyboard.scenes) {
    assert.ok(!promoRe.test(sc.narration), `unexpected promo word in ${sc.id}`);
    assert.equal(sc.showOutroStrip, false);
  }
  const proj = store.getProject(res.projectId);
  const s01Html = fs.readFileSync(path.join(proj.assetsDir, res.storyboard.scenes[0].visual.htmlSrc), "utf8");
  const s03Html = fs.readFileSync(path.join(proj.assetsDir, res.storyboard.scenes[2].visual.htmlSrc), "utf8");
  assert.match(s01Html, /stepParallaxCamera/);
  assert.match(s01Html, /stepShotCut/);
  assert.match(s01Html, /findWordTime/);
  assert.match(s01Html, /computeHitImpact/);
  assert.match(s03Html, /ArenaForgeEngine/);
  assert.ok(fs.existsSync(path.join(proj.assetsDir, "cel-sheets", "hero-marcy-cel12.json")));
  assert.ok(fs.existsSync(path.join(proj.assetsDir, "cel-sheets", "cast-registry.json")));

  const truth = auditStoryboardTruth(res.storyboard, { assetsDir: proj.assetsDir });
  assert.equal(truth.failCount, 0, JSON.stringify(truth.checks));

  // Single-beat reroll must update only s02-escalate
  const s01Before = fs.readFileSync(path.join(proj.assetsDir, res.storyboard.scenes[0].visual.htmlSrc), "utf8");
  const rr = celSeries.rerollCelSeriesBeat({
    store,
    projectId: res.projectId,
    sceneId: "s02-escalate",
    beatPatch: { headline: "HOLD ON!", narration: "Whoa, that Charger moved way faster than I expected!" },
    celRoot,
    blinkAssetsDir: path.join(tmp, "no-blink"),
  });
  assert.equal(rr.ok, true);
  assert.equal(fs.readFileSync(path.join(proj.assetsDir, res.storyboard.scenes[0].visual.htmlSrc), "utf8"), s01Before);
  assert.match(fs.readFileSync(path.join(proj.assetsDir, rr.htmlSrc), "utf8"), /HOLD ON!/);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("life-rules does not emit vis-unarticulated-actor for QA-verified multi-frame cel actors", () => {
  const res = lifeRules.evaluateSceneLifeRules({
    storyboard: { lifeRules: { enforce: true, minLivingActors: 2, minInteractions: 1, minDepthPlanes: 3 } },
    scene: { id: "s01", durationSec: 5, visual: { engine: "cel-slop-12fps", celActors: ["cat-milo", "bad-cutout"] } },
    dom: {
      durationSec: 5,
      actorCount: 2,
      livingEntityCount: 2,
      interactionCount: 1,
      depthPlanes: ["bg-far", "mid", "fg", "fg-frame"],
      actorLifeProfiles: [
        { id: "cat-milo", anatomy: "creature", boneCount: 0, movingBoneCount: 0, meshModes: [] },
        { id: "bad-cutout", anatomy: "creature", boneCount: 0, movingBoneCount: 0, meshModes: [] },
      ],
      celActors: [
        { id: "cat-milo", sheetId: "cat-milo", frameCount: 12, distinctFramesPlayed: 4, footGroundDeltaPx: 0, qaPass: true },
        { id: "bad-cutout", sheetId: "bad-cutout", frameCount: 1, distinctFramesPlayed: 1, footGroundDeltaPx: 0, qaPass: true },
      ],
    },
  });
  const unart = res.checks.filter((c) => c.id.startsWith("vis-unarticulated-actor-"));
  assert.equal(unart.some((c) => c.id.includes("cat-milo")), false, "verified multi-frame cel actor must not fail vis-unarticulated-actor");
  assert.equal(unart.some((c) => c.id.includes("bad-cutout")), true, "1-frame cutout must still fail vis-unarticulated-actor");
});

test("blink-asset-bridge exports project 2D assets to shared library and syncs cel sheets back to Blink", () => {
  const {
    listShared2dLibrary,
    exportProjectAssetsToSharedLibrary,
  } = require("../lib/blink-asset-bridge");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-shared-2d-"));
  try {
    const projectAssets = path.join(tmp, "proj-assets");
    const celRoot = path.join(tmp, "cel-store");
    const blinkAssets = path.join(tmp, "blink-assets");
    const sharedDir = path.join(tmp, "shared-lib");
    fs.mkdirSync(path.join(projectAssets, "cel-sheets"), { recursive: true });
    fs.mkdirSync(path.join(projectAssets, "props"), { recursive: true });
    fs.mkdirSync(blinkAssets, { recursive: true });

    const manifest = {
      schemaVersion: 2,
      id: "hero-test",
      label: "Hero Test",
      template: "hero-12",
      stylePack: "paper-craft-cel",
      image: "hero-test-cel12.png",
      frameCount: 12,
      cols: 12,
      rows: 1,
      frameW: 64,
      frameH: 64,
      anchor: { x: 0.5, y: 0.92 },
      anchorMode: "bottom-center",
      clips: { idle: { frames: [0, 1, 2, 3], fps: 6, loop: true } },
    };
    fs.writeFileSync(path.join(projectAssets, "cel-sheets", "hero-test-cel12.json"), JSON.stringify(manifest));
    fs.writeFileSync(path.join(projectAssets, "cel-sheets", "hero-test-cel12.png"), Buffer.from("fake-png"));
    fs.writeFileSync(path.join(projectAssets, "bg-twilight-reef.png"), Buffer.from("fake-bg"));
    fs.writeFileSync(path.join(projectAssets, "props", "lantern.png"), Buffer.from("fake-prop"));

    const exp = exportProjectAssetsToSharedLibrary({
      projectAssetsDir: projectAssets,
      projectId: "slop-test-short",
      celRoot,
      blinkAssetsDir: blinkAssets,
      sharedLibraryDir: sharedDir,
      syncToBlink: true,
    });
    assert.equal(exp.ok, true);
    assert.equal(exp.exported.celSheets.length, 1);
    assert.equal(exp.exported.celSheets[0].syncedToBlink, true);
    assert.equal(exp.exported.backdrops.length, 1);
    assert.equal(exp.exported.props.length, 1);
    assert.ok(fs.existsSync(path.join(blinkAssets, "cel-sheets", "hero-test-cel12.json")));
    assert.ok(fs.existsSync(path.join(blinkAssets, "cel-sheets", "hero-test-cel12.png")));

    const lib = listShared2dLibrary({ blinkAssetsDir: blinkAssets, celRoot, sharedLibraryDir: sharedDir });
    assert.equal(lib.ok, true);
    assert.equal(lib.counts.celSheets, 1);
    assert.equal(lib.counts.backdrops, 1);
    assert.equal(lib.counts.props, 1);
    assert.equal(lib.celSheets[0].id, "hero-test");
    assert.equal(lib.celSheets[0].syncedToBlink, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("shorts-benchmark Shorts directive omits subscribe/GitHub outro contradiction", () => {
  const { aggregateRunsAndExtractRules } = require("../lib/shorts-benchmark");
  const rules = aggregateRunsAndExtractRules([
    {
      ranAt: new Date().toISOString(),
      highPerformers: [
        {
          videoId: "abc123",
          title: "Why Octopuses Have Three Hearts?",
          durationSec: 32,
          views: 500000,
          titlePattern: "why-how-curiosity",
          topicCluster: "deep-sea-biology",
          artStyleClass: "2d-flat-vector",
          commentSignals: { topicRequests: ["hi", "to help him", "giant squid ink defense"] },
        },
      ],
      comparison: { gaps: [] },
    },
  ]);
  const retentionLine = rules.promptDirectives.find((d) => d.startsWith("Retention & Loop:"));
  assert.ok(retentionLine, "expected Retention & Loop directive");
  assert.match(retentionLine, /zero subscribe\/GitHub outro commercial/i);
  assert.ok(!rules.audienceTopicIdeas.includes("hi"));
  assert.ok(!rules.audienceTopicIdeas.includes("to help him"));
  assert.ok(rules.audienceTopicIdeas.includes("giant squid ink defense"));
});
