"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  ANIMATION_OVERRIDES_VERSION,
  normalizeAnimationOverrides,
  hasEffectiveOverrides,
  resolveEffectiveSceneOverrides,
  diffOverrideSession,
} = require("../lib/manual-overrides");
const { findBin, proportionalSegments } = require("../lib/voice-client");
const StageKit = require("../public/vendor/stage-kit");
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

test("manual-overrides normalizes, clamps, merges defaults, and diffs sessions", () => {
  const empty = normalizeAnimationOverrides({});
  assert.equal(empty.version, ANIMATION_OVERRIDES_VERSION);
  assert.deepEqual(empty.projectDefaults, {});
  assert.deepEqual(empty.scenes, {});
  assert.equal(hasEffectiveOverrides(resolveEffectiveSceneOverrides(empty, "s1")), false);
  assert.equal(resolveEffectiveSceneOverrides(empty, "s1"), null);

  const normalized = normalizeAnimationOverrides({
    projectDefaults: {
      cadence: { fps: 99, timeScale: 0.01 },
      craft: { boilStrength: 0.55, paperRimStrength: 3.5 },
    },
    scenes: {
      s1: {
        cadence: { fps: 12, hitStops: [{ atSec: 2.0, durSec: 0.12 }, { atSec: 0.5, durSec: 0.08 }] },
        camera: { mode: "replace", shots: [{ id: "cu", atSec: 1.0, scale: 1.4, x: 20 }] },
        actors: {
          cat: {
            family: "quadruped",
            physics: { maxSquash: 0.9, pitchOffsetDeg: 100, medium: "ground" },
            gait: { stridePx: 500, liftPx: 28, duty: 0.95, legBendDirs: { "near-front-leg": -1, bad: 4 } },
            life: { boneOffsetsDeg: { head: 15, neck: -300 } },
            expression: {
              paintedEyes: true,
              clips: [
                { startSec: 1.0, endSec: 3.0, state: "shocked", intensity: 1.2 },
                { startSec: 0.0, endSec: 1.0, state: "invalid-state" },
              ],
            },
            keyframes: [
              { atSec: 2.0, x: 0.7, flipX: -1, ease: "linear" },
              { atSec: 0.0, x: 0.2, flipX: 1, ease: "easeInOut" },
            ],
          },
        },
      },
    },
  });

  assert.equal(normalized.projectDefaults.cadence.fps, 30);
  assert.equal(normalized.projectDefaults.cadence.timeScale, 0.25);
  assert.equal(normalized.projectDefaults.craft.paperRimStrength, 2);

  const eff = resolveEffectiveSceneOverrides(normalized, "s1");
  assert.ok(eff);
  assert.equal(eff.cadence.fps, 12);
  assert.equal(eff.cadence.timeScale, 0.25);
  assert.equal(eff.cadence.hitStops[0].atSec, 0.5);
  assert.equal(eff.craft.boilStrength, 0.55);
  assert.equal(eff.actors.cat.physics.maxSquash, 0.35);
  assert.equal(eff.actors.cat.physics.pitchOffsetDeg, 45);
  assert.equal(eff.actors.cat.gait.stridePx, 260);
  assert.equal(eff.actors.cat.gait.duty, 0.82);
  assert.deepEqual(eff.actors.cat.gait.legBendDirs, { "near-front-leg": -1 });
  assert.equal(eff.actors.cat.life.boneOffsetsDeg.neck, -120);
  assert.equal(eff.actors.cat.expression.clips.length, 1);
  assert.equal(eff.actors.cat.keyframes[0].atSec, 0);
  assert.equal(eff.actors.cat.keyframes[1].flipX, -1);

  const diff = diffOverrideSession({
    beforeSnapshot: { cadence: { fps: 15 }, actors: { cat: { physics: { maxSquash: 0.14 } } } },
    afterOverrides: { cadence: { fps: 12 }, actors: { cat: { physics: { maxSquash: 0.2 } } } },
    projectMeta: { id: "demo" },
    sceneId: "s1",
    reasonTags: ["Snappier timing"],
  });
  assert.equal(diff.changeCount, 2);
  assert.equal(diff.changes.find((c) => c.path === "cadence.fps").delta, -3);
  assert.equal(diff.changes.find((c) => c.path === "actors.cat.physics.maxSquash").delta, 0.06);
});

test("StageKit override hooks preserve baseline behavior and apply non-destructive overrides", () => {
  StageKit.resetStageTelemetry();
  StageKit.setAnimationOverrides(null);

  const baseCad = StageKit.stepPaperCadence(1.13, { fps: 15, hitStops: [] });
  assert.equal(baseCad.fps, 15);
  assert.equal(baseCad.inHitStop, false);

  const basePosFn = (t) => ({ x: 0.2 + t * 0.1, z: 0.5, hop: 0, flipX: 1 });
  const basePhys = StageKit.stepWholeBodyPhysics(basePosFn, 1.0, { actorId: "cat", family: "quadruped", durationSec: 4 });
  const baseRig = {
    creatureId: "cat",
    family: "quadruped",
    torsoWidthNorm: 0.5,
    canvasAspect: 0.8,
    sockets: { shoulder: { boneId: "chest", uv: [0.6, 0.6] } },
    parts: {
      torso: { width: 200, height: 160, aspect: 0.8, bones: [{ id: "chest", head: [0.5, 0.5], tail: [0.8, 0.5], restRotDeg: 0, minRotDeg: -60, maxRotDeg: 60 }] },
      leg: { width: 80, height: 120, aspect: 1.5, scaleToTorso: 0.4, totalLenNorm: 0.8, bones: [{ id: "u", head: [0.5, 0.1], tail: [0.5, 0.5] }, { id: "l", head: [0.5, 0.5], tail: [0.5, 0.9], parentId: "u" }] },
    },
    layers: [
      { id: "torso", part: "torso", kind: "torso", zOrder: 1 },
      { id: "near-front-leg", part: "leg", kind: "ik-leg", socket: "shoulder", zOrder: 2, phaseOffset: 0 },
    ],
  };
  const solver = StageKit.createGaitSolver(baseRig, { actorId: "cat", stridePx: 80, liftPx: 20, duty: 0.55 });
  const baseGait = StageKit.stepArticulatedGait(solver, 0.5, { actorId: "cat", worldX: 300, speedPxPerSec: 120, flipX: 1 }, { logicalSize: [720, 1280] });

  const creature = StageKit.createArticulatedCreature(null, baseRig, { actorId: "cat", width: 240, height: 200 });
  StageKit.stepArticulatedCreature(creature, 1.0, { torsoAngles: { chest: 4 }, craft: { boilStrength: 0.2 } });
  const baseExpr = StageKit.stepExpression(null, creature, 1.0, { actorId: "cat", state: "calm", paintedEyes: false });
  assert.equal(baseExpr.state, "calm");

  // Apply non-destructive overrides
  StageKit.setAnimationOverrides({
    version: 1,
    cadence: { fps: 10, hitStops: [{ atSec: 1.0, durSec: 0.25 }] },
    camera: { mode: "replace", scaleMult: 1.1, offsetX: 15, offsetY: -10, shots: [{ id: "hero-cu", atSec: 0.0, scale: 1.5, x: 10, y: 5 }] },
    craft: { boilStrength: 0.75, paperRimStrength: 0.9 },
    blending: { satMult: 1.15 },
    actors: {
      cat: {
        physics: { pitchOffsetDeg: 14, bobOffsetPx: -9, bodyScaleX: 1.1, bodyScaleY: 0.92 },
        gait: { stridePx: 140, liftPx: 45, duty: 0.65, footPlantBiasY: 4 },
        life: { boneOffsetsDeg: { chest: 18 } },
        expression: { paintedEyes: true, clips: [{ startSec: 0.5, endSec: 2.0, state: "excited" }] },
        keyframes: [{ atSec: 0.0, x: 0.1, flipX: 1 }, { atSec: 2.0, x: 0.9, flipX: -1 }],
      },
    },
  });

  const ovCad = StageKit.stepPaperCadence(1.13, { fps: 15, hitStops: [] });
  assert.equal(ovCad.fps, 10);
  assert.equal(ovCad.inHitStop, true);

  const ovPhys = StageKit.stepWholeBodyPhysics(basePosFn, 1.0, { actorId: "cat", family: "quadruped", durationSec: 4 });
  assert.notEqual(ovPhys.torsoPitchDeg, basePhys.torsoPitchDeg);
  assert.ok(ovPhys.torsoBobPx < basePhys.torsoBobPx);

  const ovGait = StageKit.stepArticulatedGait(solver, 0.5, { actorId: "cat", worldX: 300, speedPxPerSec: 120, flipX: 1 }, { logicalSize: [720, 1280] });
  assert.notEqual(ovGait.footTargets["near-front-leg"].worldX, baseGait.footTargets["near-front-leg"].worldX);

  const ovShot = StageKit.stepShotCut(null, 1.0, [{ id: "wide", atSec: 0, scale: 1.0 }], { durationSec: 4, cutSettle: false });
  assert.equal(ovShot.shotId, "hero-cu");
  assert.ok(Math.abs(ovShot.scale - 1.65) < 0.01);
  assert.equal(ovShot.x, 25);

  StageKit.stepArticulatedCreature(creature, 1.0, { torsoAngles: { chest: 4 }, craft: { boilStrength: 0.2 } });
  const ovExpr = StageKit.stepExpression(null, creature, 1.0, { actorId: "cat", state: "calm", paintedEyes: false });
  assert.equal(ovExpr.state, "excited");

  const snap = StageKit.getStageInspectorState();
  assert.ok(snap.actors.cat);
  assert.equal(snap.actors.cat.lastTorsoAngles.chest, 22);
  assert.equal(snap.actors.cat.lastCraft.boilStrength, 0.75);
  assert.equal(snap.actors.cat.lastBlending.satMult, 1.15);
  assert.equal(snap.actors.cat.lastExpression.paintedEyes, true);
  assert.equal(snap.camera.activeShotId, "hero-cu");

  const kfMid = StageKit.evalOverrideKeyframes(
    [{ atSec: 0, x: 0.1, flipX: 1, ease: "linear" }, { atSec: 2, x: 0.9, flipX: -1, ease: "linear" }],
    1.0
  );
  assert.ok(Math.abs(kfMid.x - 0.5) < 0.01);

  StageKit.setAnimationOverrides(null);
});

test("nested asset serving, override API, stage-preview route, cache invalidation, and UI contract", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-ms-p1-"));
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  let visualCalls = 0;

  const mockVoiceClient = {
    async getHealth() { return { clone: { ok: false }, kokoro: { ok: true }, whisper: { ok: false } }; },
    async listVoices() { return { ok: true, cloneOk: false, kokoroOk: true, cloned: [], kokoro: [{ id: "am_michael", name: "am_michael" }] }; },
    async synthesize() { return { wavBuffer: makeSilentWavBuffer(0.5), mode: "kokoro", voiceId: "am_michael", durationSec: 0.5 }; },
    probeWavDurationSec() { return 0.5; },
    async alignCaptions(_wav, text, dur) { return proportionalSegments(text, dur); },
  };
  const mockRenderer = {
    async renderSceneVisual({ durationSec, width, height, fps, outMp4 }) {
      visualCalls += 1;
      fs.mkdirSync(path.dirname(outMp4), { recursive: true });
      const res = spawnSync(
        ffmpegBin,
        ["-y", "-f", "lavfi", "-i", `color=c=#0f172a:s=${width}x${height}:r=${fps}:d=${durationSec.toFixed(2)}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", outMp4],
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

    await fetch(`${base}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "ms-demo", title: "Manual Studio Demo", format: "9:16" }),
    });

    const projDir = path.join(tmp, "projects", "ms-demo");
    const rigsDir = path.join(projDir, "assets", "rigs");
    fs.mkdirSync(rigsDir, { recursive: true });
    fs.writeFileSync(path.join(rigsDir, "cat-rig.json"), JSON.stringify({ creatureId: "cat" }));
    fs.writeFileSync(path.join(rigsDir, "cat-part-torso.png"), Buffer.from("89504e470d0a1a0a", "hex"));
    fs.writeFileSync(
      path.join(projDir, "assets", "scene1.html"),
      `<!doctype html><html><head><meta charset="utf-8"></head><body><img src="/assets/rigs/cat-part-torso.png" /><script src="/vendor/stage-kit.js"></script><script>window.__init=function(){};window.__seek=function(){};</script></body></html>`
    );

    await fetch(`${base}/api/projects/ms-demo/storyboard`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Manual Studio Demo",
        format: "9:16",
        scenes: [
          { id: "s1", chapter: "One", narration: "First cat scene.", visual: { type: "motion-html", htmlSrc: "scene1.html" } },
          { id: "s2", chapter: "Two", narration: "Second cat scene.", visual: { type: "motion-html", template: "callout", title: "Two" } },
        ],
      }),
    });

    // 1. Nested asset serving + traversal blocking
    const rigRes = await fetch(`${base}/api/projects/ms-demo/assets/rigs/cat-rig.json`);
    assert.equal(rigRes.status, 200);
    assert.match(rigRes.headers.get("content-type") || "", /application\/json/);
    assert.equal((await rigRes.json()).creatureId, "cat");

    const pngRes = await fetch(`${base}/api/projects/ms-demo/assets/rigs/cat-part-torso.png`);
    assert.equal(pngRes.status, 200);
    assert.match(pngRes.headers.get("content-type") || "", /image\/png/);

    const trav1 = await fetch(`${base}/api/projects/ms-demo/assets/%2e%2e/meta.json`);
    assert.ok(trav1.status === 400 || trav1.status === 404);
    const trav2 = await fetch(`${base}/api/projects/ms-demo/assets/rigs/%2e%2e/%2e%2e/meta.json`);
    assert.ok(trav2.status === 400 || trav2.status === 404);

    // 2. Recursive asset listing
    const treeRes = await fetch(`${base}/api/projects/ms-demo/assets?recursive=1`);
    const treeJson = await treeRes.json();
    assert.equal(treeJson.ok, true);
    assert.ok(treeJson.categorized.rigs.some((f) => f.relPath === "rigs/cat-rig.json"));
    assert.ok(treeJson.categorized.stages.some((f) => f.relPath === "scene1.html"));

    // 3. Stage preview route headers, rewrite, and bootstrap
    const redirRes = await fetch(`${base}/stage-preview/ms-demo/s1`, { redirect: "manual" });
    assert.equal(redirRes.status, 302);
    assert.equal(redirRes.headers.get("location"), `${basePath}/stage-preview/ms-demo/s1/`);

    const prevRes = await fetch(`${base}/stage-preview/ms-demo/s1/?t=1.2`);
    assert.equal(prevRes.status, 200);
    assert.equal(prevRes.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.match(prevRes.headers.get("content-security-policy") || "", /frame-ancestors 'self'/);
    const prevHtml = await prevRes.text();
    assert.match(prevHtml, /id="__vsPreviewBootstrap"/);
    assert.match(prevHtml, /manual-preview-bridge\.js/);
    assert.match(prevHtml, /\/video-studio\/api\/projects\/ms-demo\/assets\/rigs\/cat-part-torso\.png/);
    assert.match(prevHtml, /\/video-studio\/vendor\/stage-kit\.js/);

    // 4. Override API + selective scene cache invalidation
    const b1 = await (await fetch(`${base}/api/projects/ms-demo/build`, { method: "POST", body: "{}" })).json();
    assert.equal(b1.ok, true);
    assert.equal(visualCalls, 2);

    const putOv = await fetch(`${base}/api/projects/ms-demo/animation-overrides/s2`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sceneOverrides: { cadence: { fps: 12 } } }),
    });
    assert.equal(putOv.status, 200);
    const ovJson = await putOv.json();
    assert.equal(ovJson.sceneOverrides.cadence.fps, 12);
    assert.equal(fs.existsSync(path.join(projDir, "animation-overrides.json")), true);

    const b2 = await (await fetch(`${base}/api/projects/ms-demo/build`, { method: "POST", body: "{}" })).json();
    assert.equal(b2.ok, true);
    assert.equal(b2.build.cachedVideoCount, 1);
    assert.equal(visualCalls, 3);

    const delOv = await fetch(`${base}/api/projects/ms-demo/animation-overrides/s2`, { method: "DELETE" });
    assert.equal(delOv.status, 200);
    assert.equal((await delOv.json()).sceneOverrides, null);

    // 5. Static UI contract verification
    const indexHtml = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
    assert.match(indexHtml, /id="mode-auto-btn"/);
    assert.match(indexHtml, /id="mode-manual-btn"/);
    assert.match(indexHtml, /id="edit-animation-btn"/);
    assert.match(indexHtml, /id="manual-workspace"/);
    assert.match(indexHtml, /id="manual-stage-iframe"[^>]*sandbox="allow-scripts allow-same-origin"/);
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
