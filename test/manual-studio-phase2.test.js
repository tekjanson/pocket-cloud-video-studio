"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const {
  listBlinkAssets,
  resolveSafeBlinkAssetPath,
  importBlinkAssetToProject,
} = require("../lib/blink-asset-bridge");
const {
  MANUAL_SCENE_PRESETS,
  normalizeManualSceneSpec,
  buildManualSceneHtml,
} = require("../lib/manual-scene-compiler");
const { validateRigManifest } = require("../lib/articulation-engine");
const { findBin, proportionalSegments } = require("../lib/voice-client");
const { createVideoStudioApp } = require("../server");

function makeSilentWavBuffer(durationSec = 0.5, sampleRate = 24000) {
  const numSamples = Math.max(1000, Math.round(durationSec * sampleRate));
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

function makeSynthetic2x2SheetPng(outPath) {
  const py = [
    "from PIL import Image, ImageDraw",
    "im = Image.new('RGB', (512, 512), (0, 255, 0))",
    "d = ImageDraw.Draw(im)",
    "d.ellipse([48, 56, 208, 196], fill=(180, 90, 50))", // TL torso
    "d.rounded_rectangle([320, 60, 390, 210], radius=16, fill=(140, 60, 40))", // TR tail
    "d.rounded_rectangle([96, 288, 156, 460], radius=16, fill=(120, 50, 35))", // BL front leg
    "d.rounded_rectangle([332, 288, 396, 464], radius=16, fill=(110, 45, 30))", // BR hind leg
    `im.save(${JSON.stringify(outPath)})`,
  ].join("\n");
  const r = spawnSync("python3", ["-c", py], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
}

function makeSyntheticBackdropJpg(outPath) {
  const py = [
    "from PIL import Image, ImageDraw",
    "im = Image.new('RGB', (640, 360), (20, 32, 54))",
    "d = ImageDraw.Draw(im)",
    "d.rectangle([0, 220, 640, 360], fill=(42, 58, 72))",
    `im.save(${JSON.stringify(outPath)}, quality=90)`,
  ].join("\n");
  const r = spawnSync("python3", ["-c", py], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
}

test("blink-asset-bridge catalogs real Blink the End assets and blocks traversal", () => {
  const cat = listBlinkAssets({ basePath: "/video-studio" });
  assert.equal(cat.available, true);
  assert.ok(cat.counts.rigs >= 6);
  assert.ok(cat.counts.animatedSprites >= 10);
  assert.ok(cat.counts.biomes >= 5);
  assert.ok(cat.counts.backdrops >= 5);
  assert.ok(cat.counts.props >= 5);
  assert.ok(cat.counts.weapons >= 5);
  assert.ok(cat.counts.music >= 2);
  assert.ok(cat.rigs.some((r) => r.id === "hero-arthur"));
  assert.ok(cat.rigs.some((r) => r.id === "boss-steward"));
  assert.ok(cat.animatedSprites.some((s) => s.id === "hero-glass-phantom"));
  assert.equal(resolveSafeBlinkAssetPath("../package.json"), null);
  assert.equal(resolveSafeBlinkAssetPath("rigs/%2e%2e/%2e%2e/package.json"), null);
  assert.ok(resolveSafeBlinkAssetPath("rigs/hero-arthur-rig.json"));
});

test("importBlinkAssetToProject converts Blink 2.5D rigs into valid StageKit v2 rigs", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-blink-rig-"));
  try {
    for (const rigId of ["hero-arthur", "boss-steward"]) {
      const res = importBlinkAssetToProject({
        projectAssetsDir: tmp,
        assetType: "rig",
        rigId,
      });
      assert.equal(res.ok, true);
      assert.equal(res.validation.ok, true, `Expected ${rigId} valid: ${JSON.stringify(res.validation.errors)}`);
      assert.equal(res.manifest.version, 2);
      assert.equal(fs.existsSync(path.join(tmp, res.rigRelPath)), true);
      assert.equal(fs.existsSync(path.join(tmp, res.qaRelPath)), true);
      for (const pm of Object.values(res.manifest.parts)) {
        assert.equal(fs.existsSync(path.join(tmp, "rigs", pm.src)), true);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("manual-scene-compiler generates syntax-valid Standard 2D HTML with rigs + Blink sprites", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-compiler-"));
  try {
    const arthur = importBlinkAssetToProject({ projectAssetsDir: tmp, assetType: "rig", rigId: "hero-arthur" });
    assert.equal(MANUAL_SCENE_PRESETS.length >= 6, true);
    const spec = normalizeManualSceneSpec({
      sceneId: "combo-test",
      title: "Combo Stage",
      durationSec: 6,
      backdrop: { mode: "image", imageRelPath: "blink/cutscene-intro.jpg" },
      cadence: { fps: 12, hitStops: [{ atSec: 2.0, durSec: 0.12 }] },
      camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0 }, { id: "cu", atSec: 3.0, scale: 1.2 }] },
      fx: { snowfall: true, speedLines: true, moodWash: "twilight" },
      actors: [
        { id: "arthur", kind: "rig", rigRelPath: arthur.rigRelPath, startX: 0.25, endX: 0.35, startZ: 0.64 },
        { id: "phantom", kind: "blink-sprite", spriteRelPath: "blink/hero-glass-phantom-anim.png", startX: 0.72, endX: 0.62, startZ: 0.64, flipX: -1 },
      ],
      props: [{ id: "bench", srcRelPath: "props/prop-arthur-bench.png", xNorm: 0.15, yNorm: 0.72, widthPx: 120 }],
    });
    const html = buildManualSceneHtml(spec, { rigsByRelPath: { [arthur.rigRelPath]: arthur.manifest } });
    assert.match(html, /\/vendor\/stage-kit\.js/);
    assert.match(html, /\/assets\/blink\/cutscene-intro\.jpg/);
    assert.match(html, /"spriteRelPath":"blink\/hero-glass-phantom-anim\.png"/);
    assert.match(html, /\/assets\/props\/prop-arthur-bench\.png/);
    assert.match(html, /window\.__init/);
    assert.match(html, /window\.__seek/);
    assert.match(html, /registerSpriteActorForInspector/);

    // Verify embedded JS parses cleanly
    const scripts = [...html.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)].filter((m) => m[1].trim().length > 0);
    assert.equal(scripts.length, 1);
    new vm.Script(scripts[0][1]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Manual Studio Phase 2 HTTP APIs, slicers, Blink import, scene compilation, and render cache", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-ms-p2-"));
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  let renderCalls = 0;

  const mockVoiceClient = {
    async getHealth() { return { clone: { ok: false }, kokoro: { ok: true }, whisper: { ok: false } }; },
    async listVoices() { return { ok: true, cloneOk: false, kokoroOk: true, cloned: [], kokoro: [{ id: "am_michael", name: "am_michael" }] }; },
    async synthesize() { return { wavBuffer: makeSilentWavBuffer(0.5), mode: "kokoro", voiceId: "am_michael", durationSec: 0.5 }; },
    probeWavDurationSec() { return 0.5; },
    async alignCaptions(_wav, text, dur) { return proportionalSegments(text, dur); },
  };
  const mockRenderer = {
    async renderSceneVisual({ durationSec, width, height, fps, outMp4 }) {
      renderCalls += 1;
      fs.mkdirSync(path.dirname(outMp4), { recursive: true });
      const res = spawnSync(
        ffmpegBin,
        ["-y", "-f", "lavfi", "-i", `color=c=#0f172a:s=${width}x${height}:r=${fps}:d=${Math.min(1, durationSec).toFixed(2)}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", outMp4],
        { encoding: "utf8" }
      );
      if (res.status !== 0) throw new Error(res.stderr);
      return outMp4;
    },
    async renderThumbnail({ outPng }) { fs.writeFileSync(outPng, Buffer.from("89504e470d0a1a0a", "hex")); return outPng; },
    async renderContactSheet({ outPng }) { fs.writeFileSync(outPng, Buffer.from("89504e470d0a1a0a", "hex")); return outPng; },
    async closeBrowser() {},
  };

  const app = createVideoStudioApp({
    port: 0,
    disableMqtt: true,
    disablePipelineRunner: true,
    dataDir: tmp,
    voiceClient: mockVoiceClient,
    renderer: mockRenderer,
  });

  try {
    const { port, basePath } = await app.start();
    const base = `http://127.0.0.1:${port}${basePath}`;

    // 1. Blueprints & Blink catalog
    const bpRes = await (await fetch(`${base}/api/manual/blueprints`)).json();
    assert.equal(bpRes.ok, true);
    assert.ok(bpRes.anatomyBlueprints.hero_humanoid_25d);
    assert.ok(bpRes.scenePresets.some((p) => p.id === "blink-boston-courtyard"));

    const blinkCat = await (await fetch(`${base}/api/manual/blink-assets`)).json();
    assert.equal(blinkCat.ok, true);
    assert.equal(blinkCat.available, true);
    assert.ok(blinkCat.rigs.length >= 6);

    const fileOk = await fetch(`${base}/api/manual/blink-assets/file/rigs/hero-arthur-rig.json`);
    assert.equal(fileOk.status, 200);
    const fileTrav = await fetch(`${base}/api/manual/blink-assets/file/%2e%2e/package.json`);
    assert.ok(fileTrav.status === 400 || fileTrav.status === 404);

    // 2. Create project & import Blink assets
    await fetch(`${base}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "ms-p2", title: "Phase 2 Demo", format: "16:9" }),
    });

    const impRig = await fetch(`${base}/api/projects/ms-p2/manual/import-blink-asset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assetType: "rig", rigId: "hero-arthur" }),
    });
    assert.equal(impRig.status, 201);
    const impRigJson = await impRig.json();
    assert.equal(impRigJson.imported.validation.ok, true);

    const impSprite = await fetch(`${base}/api/projects/ms-p2/manual/import-blink-asset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assetType: "animatedSprite", relPath: "hero-glass-phantom-anim.png" }),
    });
    assert.equal(impSprite.status, 201);

    const impBg = await fetch(`${base}/api/projects/ms-p2/manual/import-blink-asset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assetType: "backdrop", relPath: "cutscene-intro.jpg", createSceneMap: true }),
    });
    assert.equal(impBg.status, 201);
    const impBgJson = await impBg.json();
    assert.ok(impBgJson.imported.mapRelPath);

    const impProp = await fetch(`${base}/api/projects/ms-p2/manual/import-blink-asset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assetType: "prop", relPath: "props/prop-arthur-bench.png" }),
    });
    assert.equal(impProp.status, 201);

    // 3. Rig & Map CRUD
    const rigsList = await (await fetch(`${base}/api/projects/ms-p2/manual/rigs`)).json();
    assert.ok(rigsList.rigs.some((r) => r.relPath === "rigs/hero-arthur-rig.json"));

    const rigGet = await (await fetch(`${base}/api/projects/ms-p2/manual/rigs/rigs/hero-arthur-rig.json`)).json();
    assert.equal(rigGet.ok, true);
    const rigPut = await fetch(`${base}/api/projects/ms-p2/manual/rigs/rigs/hero-arthur-rig.json`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ manifest: { ...rigGet.manifest, footBaselineNorm: 0.9 } }),
    });
    assert.equal(rigPut.status, 200);
    assert.equal((await rigPut.json()).manifest.footBaselineNorm, 0.9);

    const mapsList = await (await fetch(`${base}/api/projects/ms-p2/manual/maps`)).json();
    assert.equal(mapsList.maps.length >= 1, true);
    const mapRel = mapsList.maps[0].relPath;
    const mapGet = await (await fetch(`${base}/api/projects/ms-p2/manual/maps/${mapRel}`)).json();
    const mapPut = await fetch(`${base}/api/projects/ms-p2/manual/maps/${mapRel}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ map: { ...mapGet.map, biome: "boston-test" } }),
    });
    assert.equal(mapPut.status, 200);
    assert.equal((await mapPut.json()).map.biome, "boston-test");

    // 4. Slice rig & slice scene on synthetic fixtures
    const fixtureDir = path.join(tmp, "fixtures");
    fs.mkdirSync(fixtureDir, { recursive: true });
    const sheetPath = path.join(fixtureDir, "quad-sheet.png");
    const bgPath = path.join(fixtureDir, "stage-bg.jpg");
    makeSynthetic2x2SheetPng(sheetPath);
    makeSyntheticBackdropJpg(bgPath);

    const sliceRig = await fetch(`${base}/api/projects/ms-p2/manual/slice-rig`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageBase64: fs.readFileSync(sheetPath).toString("base64"),
        filename: "quad-sheet.png",
        family: "quadruped",
        name: "synth-fox",
      }),
    });
    assert.equal(sliceRig.status, 201);
    const sliceRigJson = await sliceRig.json();
    assert.equal(sliceRigJson.ok, true);
    assert.equal(sliceRigJson.rigRelPath, "rigs/synth-fox-rig.json");
    assert.ok(sliceRigJson.manifest.parts.torso);

    const sliceScene = await fetch(`${base}/api/projects/ms-p2/manual/slice-scene`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageBase64: fs.readFileSync(bgPath).toString("base64"),
        filename: "stage-bg.jpg",
        name: "synth-stage",
        biome: "boston-courtyard",
      }),
    });
    assert.equal(sliceScene.status, 201);
    const sliceSceneJson = await sliceScene.json();
    assert.equal(sliceSceneJson.mapRelPath, "scene-maps/synth-stage-map.json");
    assert.equal(sliceSceneJson.map.biome, "boston-courtyard");

    // 5. Compile a manual scene from Blink preset + inspect context + preview + single-scene render
    const compRes = await fetch(`${base}/api/projects/ms-p2/manual/scenes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        presetId: "blink-boston-courtyard",
        spec: { sceneId: "courtyard-1", title: "Courtyard Opening" },
      }),
    });
    assert.equal(compRes.status, 201);
    const compJson = await compRes.json();
    assert.equal(compJson.sceneId, "courtyard-1");
    assert.equal(compJson.htmlSrc, "manual-courtyard-1.html");

    const ctxRes = await (await fetch(`${base}/api/projects/ms-p2/manual/scene-context/courtyard-1`)).json();
    assert.equal(ctxRes.ok, true);
    assert.equal(ctxRes.sceneId, "courtyard-1");
    assert.ok(ctxRes.rigs.length >= 3);
    assert.ok(ctxRes.manualSpec);

    const prevRes = await fetch(`${base}/stage-preview/ms-p2/courtyard-1/`);
    assert.equal(prevRes.status, 200);
    const prevHtml = await prevRes.text();
    assert.match(prevHtml, /\/video-studio\/api\/projects\/ms-p2\/assets\/blink\/cutscene-intro\.jpg/);
    assert.match(prevHtml, /manual-preview-bridge\.js/);

    const r1 = await (await fetch(`${base}/api/projects/ms-p2/manual/scenes/courtyard-1/render`, { method: "POST", body: "{}" })).json();
    assert.equal(r1.ok, true);
    assert.equal(r1.cached, false);
    assert.equal(renderCalls, 1);

    const mp4Res = await fetch(`http://127.0.0.1:${port}${r1.videoUrl}`);
    assert.equal(mp4Res.status, 200);
    assert.match(mp4Res.headers.get("content-type") || "", /video\/mp4/);

    const r2 = await (await fetch(`${base}/api/projects/ms-p2/manual/scenes/courtyard-1/render`, { method: "POST", body: "{}" })).json();
    assert.equal(r2.cached, true);
    assert.equal(renderCalls, 1);

    // 6. UI contract check
    const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
    for (const id of [
      "manual-tab-animate",
      "manual-tab-compose",
      "manual-tab-tools",
      "manual-ov-safe",
      "manual-render-scene-btn",
      "blink-assets-grid",
      "composer-compile-btn",
      "tools-slice-rig-btn",
      "tools-slice-map-btn",
    ]) {
      assert.match(html, new RegExp(`id="${id}"`), `Missing #${id} in index.html`);
    }
    assert.match(html, /manual-composer\.js/);
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
