"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { createProjectStore, normalizeStoryboard } = require("../lib/project-store");
const { applyPronunciation, proportionalSegments, createVoiceClient } = require("../lib/voice-client");
const { parseVoiceScript, stripVoiceMarkup, extractEmotions } = require("../lib/voice-markup");
const { ensureSfxPack, buildSfxMixPlan } = require("../lib/sfx-engine");
const { createAssembler, formatSrtTime, formatChapterTime, getDimensions } = require("../lib/assembler");
const { buildVideoDescription, createYouTubePublisher } = require("../lib/youtube-publisher");
const { buildMotionHtmlDocument } = require("../lib/scene-renderers");
const { computeAudioEnvelope } = require("../lib/audio-envelope");
const { buildKineticStageHtml, buildThreeStageHtml, buildParallaxArtHtml } = require("../lib/motion-engine");
const { createVideoStudioApp } = require("../server");

function makeSilentWavBuffer(durationSec = 0.6, sampleRate = 24000) {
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
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 4000);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

test("project-store CRUD, storyboard validation, and timestamp-to-scene feedback mapping", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-store-"));
  try {
    const store = createProjectStore({ dataDir: tmp });
    const proj = store.createProject({
      id: "demo-1",
      title: "My First Demo",
      topic: "Pocket Cloud",
      ramble: "Talk about Waymark and AGY.",
      format: "16:9",
    });
    assert.equal(proj.id, "demo-1");
    assert.equal(proj.storyboard.scenes.length, 1);

    const updated = store.saveStoryboard("demo-1", {
      title: "My First Demo",
      format: "16:9",
      scenes: [
        { id: "hook", chapter: "Hook", narration: "Hello world.", visual: { type: "motion-html", template: "title", title: "Hook" } },
        { id: "demo", chapter: "Live Demo", narration: "Watch Waymark run.", visual: { type: "web-capture", url: "http://127.0.0.1:8080/" } },
      ],
    });
    assert.equal(updated.scenes.length, 2);
    assert.equal(updated.scenes[1].visual.type, "web-capture");

    // Seed reroll changes only target scene
    const beforeSeed = updated.scenes[0].seed;
    const rerolled = store.rerollSceneSeed("demo-1", "hook");
    assert.notEqual(rerolled.seed, beforeSeed);

    // Feedback queueing
    const note = store.addFeedback("demo-1", { timestampSec: 12.5, sceneId: "demo", text: "Zoom in on the button" });
    assert.equal(note.status, "open");
    assert.equal(note.sceneId, "demo");
    store.updateFeedback("demo-1", note.id, { status: "applied" });
    assert.equal(store.getProject("demo-1").feedback[0].status, "applied");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("pronunciation mapping, SRT/chapter formatting, and YouTube description builder", () => {
  const spoken = applyPronunciation("AGY updates Waymark and Zigbee2MQTT", {
    AGY: "A G Y",
    Waymark: "Way-mark",
    Zigbee2MQTT: "Zigbee to M Q T T",
  });
  assert.equal(spoken, "A G Y updates Way-mark and Zigbee to M Q T T");

  assert.equal(formatSrtTime(65.432), "00:01:05,432");
  assert.equal(formatChapterTime(125), "02:05");
  assert.deepEqual(getDimensions("9:16", "final"), { width: 1080, height: 1920 });

  const desc = buildVideoDescription({
    meta: { topic: "Cluster Overview", blogUrl: "https://example.com/post/1" },
    chaptersTxt: "00:00 Intro\n00:35 Demo",
  });
  assert.match(desc, /Chapters:/);
  assert.match(desc, /00:35 Demo/);
  assert.match(desc, /example\.com/);

  const segs = proportionalSegments("One two three four. Five six seven eight.", 4.0);
  assert.equal(segs.length, 2);

  const html = buildMotionHtmlDocument(
    { template: "diagram", title: "Pipeline", nodes: [{ label: "Ramble" }, { label: "Video" }] },
    { durationSec: 8.5 }
  );
  assert.match(html, /Pipeline/);
  assert.match(html, /Ramble/);
  assert.match(html, /vs-bg-canvas/);
  assert.match(html, /@keyframes/);
  assert.match(html, /__vsStart/);
  assert.match(html, /--dur:\s*8\.50s/);

  const normSb = normalizeStoryboard({
    title: "Transitions",
    scenes: [
      { id: "a", narration: "First.", transition: "dissolve", visual: { type: "motion-html", template: "title", title: "A" } },
      { id: "b", narration: "Second.", transition: "smoothleft", visual: { type: "motion-html", template: "callout", title: "B" } },
      { id: "c", narration: "Third.", transition: "slideleft", visual: { type: "motion-html", template: "outro", title: "C" } },
    ],
  });
  assert.equal(normSb.scenes[0].transition, "dissolve");
  assert.equal(normSb.scenes[1].transition, "smoothleft");
  assert.equal(normSb.scenes[2].transition, "slideleft");
});

test("incremental build caches unchanged scenes and serves HTTP Range requests", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-build-"));
  let synthCalls = 0;
  let visualCalls = 0;

  const mockVoiceClient = {
    async getHealth() {
      return { clone: { ok: false }, kokoro: { ok: true }, whisper: { ok: false } };
    },
    async listVoices() {
      return { ok: true, cloneOk: false, kokoroOk: true, cloned: [], kokoro: [{ id: "am_michael", name: "am_michael" }] };
    },
    async synthesize({ text }) {
      synthCalls++;
      return { wavBuffer: makeSilentWavBuffer(0.6), mode: "kokoro", voiceId: "am_michael", durationSec: 0.6 };
    },
    probeWavDurationSec() {
      return 0.6;
    },
    async alignCaptions(_wav, text, dur) {
      return proportionalSegments(text, dur);
    },
  };

  // Use ffmpeg directly to produce tiny valid mp4 without needing Chromium in unit test
  const { findBin } = require("../lib/voice-client");
  const { spawnSync } = require("node:child_process");
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");

  const mockRenderer = {
    async renderSceneVisual({ durationSec, width, height, fps, outMp4 }) {
      visualCalls++;
      fs.mkdirSync(path.dirname(outMp4), { recursive: true });
      const res = spawnSync(
        ffmpegBin,
        ["-y", "-f", "lavfi", "-i", `color=c=#0f172a:s=${width}x${height}:r=${fps}:d=${durationSec.toFixed(2)}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", outMp4],
        { encoding: "utf8" }
      );
      if (res.status !== 0) throw new Error(res.stderr);
      return outMp4;
    },
    async renderThumbnail({ outPng }) {
      fs.writeFileSync(outPng, Buffer.from("89504e470d0a1a0a", "hex"));
      return outPng;
    },
    async renderContactSheet({ outPng }) {
      fs.writeFileSync(outPng, Buffer.from("89504e470d0a1a0a", "hex"));
      return outPng;
    },
    async closeBrowser() {},
  };

  const app = createVideoStudioApp({
    port: 0,
    disableMqtt: true,
    dataDir: tmp,
    voiceClient: mockVoiceClient,
    renderer: mockRenderer,
  });

  try {
    const { port, basePath } = await app.start();
    const base = `http://127.0.0.1:${port}${basePath}`;

    // Health
    const hRes = await fetch(`${base}/api/health`);
    assert.equal(hRes.status, 200);
    const hJson = await hRes.json();
    assert.equal(hJson.ok, true);

    // Create 2-scene project
    await fetch(`${base}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "cache-test", title: "Cache Test" }),
    });
    await fetch(`${base}/api/projects/cache-test/storyboard`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Cache Test",
        scenes: [
          { id: "s1", chapter: "Intro", narration: "Scene one narration.", visual: { type: "motion-html", template: "title", title: "One" } },
          { id: "s2", chapter: "Body", narration: "Scene two narration.", visual: { type: "motion-html", template: "callout", title: "Two" } },
        ],
      }),
    });

    // Build v1 -> renders 2 scenes
    const b1Res = await fetch(`${base}/api/projects/cache-test/build`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const b1 = await b1Res.json();
    assert.equal(b1Res.status, 200, JSON.stringify(b1));
    assert.equal(b1.build.revision, "v1");
    assert.equal(synthCalls, 2);
    assert.equal(visualCalls, 2);

    // Edit only scene 2 narration -> build v2 should hit cache for scene 1!
    const sb = (await (await fetch(`${base}/api/projects/cache-test/storyboard`)).json()).storyboard;
    sb.scenes[1].narration = "Scene two updated narration.";
    await fetch(`${base}/api/projects/cache-test/storyboard`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ storyboard: sb }),
    });

    const b2Res = await fetch(`${base}/api/projects/cache-test/build`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const b2 = await b2Res.json();
    assert.equal(b2Res.status, 200, JSON.stringify(b2));
    assert.equal(b2.build.revision, "v2");
    assert.equal(b2.build.cachedAudioCount, 1);
    assert.equal(b2.build.cachedVideoCount, 2); // same duration/visual -> visual cache hits too!
    assert.equal(synthCalls, 3);

    // Range request on video.mp4
    const rangeRes = await fetch(`${base}/api/projects/cache-test/builds/v2/video.mp4`, {
      headers: { Range: "bytes=0-127" },
    });
    assert.equal(rangeRes.status, 206);
    const chunk = await rangeRes.arrayBuffer();
    assert.equal(chunk.byteLength, 128);
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("youtube publisher refuses direct public upload without allowPublic", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-yt-"));
  try {
    const pub = createYouTubePublisher({ oauthPath: path.join(tmp, "oauth.json") });
    assert.equal(pub.getStatus().connected, false);
    await assert.rejects(
      () => pub.publishDraft({ buildDir: tmp, privacyStatus: "public", allowPublic: false }),
      /allowPublic/
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("voice-client falls back to Kokoro cleanly when no cloned voice exists", async () => {
  let calledKokoro = false;
  const mockFetch = async (url) => {
    if (url.endsWith("/v1/voices")) {
      return { ok: true, async json() { return { voices: [] }; } };
    }
    if (url.endsWith("/v1/audio/speech")) {
      calledKokoro = true;
      return { ok: true, async arrayBuffer() { return makeSilentWavBuffer(0.4); } };
    }
    return { ok: false, status: 404, async text() { return "not found"; } };
  };
  const vc = createVoiceClient({
    voiceCloneUrl: "http://127.0.0.1:8881",
    kokoroUrl: "http://127.0.0.1:8880",
    whisperUrl: "http://127.0.0.1:8787",
    fetchFn: mockFetch,
  });
  const res = await vc.synthesize({ text: "Test line", mode: "cloned" });
  assert.equal(calledKokoro, true);
  assert.equal(res.mode, "kokoro");
  assert.equal(res.fallbackReason, "no-cloned-voice-enrolled");
});

test("audio-envelope, 3D/kinetic storyboard types, and motion HTML generators", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-env-"));
  try {
    const wavPath = path.join(tmp, "tone.wav");
    fs.writeFileSync(wavPath, makeSilentWavBuffer(0.8));
    const env = computeAudioEnvelope(wavPath, 30, 0.8);
    assert.equal(env.length, 24);
    assert.ok(env.some((v) => v > 0.1), "Expected non-zero audio envelope values");

    const sb = normalizeStoryboard({
      title: "Game Engine Demo",
      scenes: [
        { id: "g1", narration: "Godot intro.", transition: "smoothleft", visual: { type: "godot-3d", preset: "cluster-orbit" } },
        { id: "s1", narration: "ThreeJS orbit.", transition: "dissolve", visual: { type: "scene-3d", preset: "cluster-mesh" } },
        { id: "a1", narration: "App stage.", transition: "wipeleft", visual: { type: "app-stage", url: "http://127.0.0.1:8080/" } },
        { id: "k1", narration: "Kinetic bullets.", visual: { type: "kinetic-stage", template: "bullets", items: ["One", "Two"] } },
      ],
    });
    assert.equal(sb.scenes[0].visual.type, "godot-3d");
    assert.equal(sb.scenes[1].visual.type, "scene-3d");
    assert.equal(sb.scenes[2].visual.type, "app-stage");
    assert.equal(sb.scenes[3].visual.type, "kinetic-stage");
    assert.equal(sb.scenes[0].transition, "smoothleft");

    const kHtml = buildKineticStageHtml({ template: "bullets", title: "Fast", items: ["A", "B"] }, { durationSec: 4 });
    assert.match(kHtml, /window\.__seek/);
    assert.match(kHtml, /wf-bar/);

    const tHtml = buildThreeStageHtml({ preset: "cluster-mesh", title: "3D" });
    assert.match(tHtml, /THREE\.WebGLRenderer/);
    assert.match(tHtml, /createGpuMonolith/);
    assert.match(tHtml, /createDetailedPhone/);
    assert.match(tHtml, /window\.__seek/);

    const pHtml = buildParallaxArtHtml({ src: "hero.jpg", kicker: "2.5D", title: "Parallax" });
    assert.match(pHtml, /ShaderMaterial/);
    assert.match(pHtml, /uHasDepth/);
    assert.match(pHtml, /window\.__seek/);

    const normParallax = normalizeStoryboard({
      title: "Art Test",
      voice: { mode: "cloned", voiceId: "narrator", engine: "chatterbox", emotion: "passionate" },
      scenes: [{ id: "p1", emotion: "excited", narration: "[excited] Wow!", visual: { type: "parallax-art", src: "hero.jpg" } }],
    });
    assert.equal(normParallax.voice.engine, "chatterbox");
    assert.equal(normParallax.scenes[0].emotion, "excited");
    assert.equal(normParallax.scenes[0].visual.type, "parallax-art");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("assembler builds sync-exact xfade transitions across multiple scenes", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-xfade-"));
  const { findBin } = require("../lib/voice-client");
  const { spawnSync } = require("node:child_process");
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  const ffprobeBin = findBin("ffprobe", "FFPROBE_BIN");

  const store = createProjectStore({ dataDir: tmp });
  store.createProject({ id: "xfade-demo", title: "Xfade Demo" });
  store.saveStoryboard("xfade-demo", {
    title: "Xfade Demo",
    fps: 30,
    scenes: [
      { id: "s1", chapter: "One", narration: "First scene line.", pauseAfterSec: 0.4, transition: "dissolve", visual: { type: "motion-html", template: "title", title: "One" } },
      { id: "s2", chapter: "Two", narration: "Second scene line.", pauseAfterSec: 0.4, transition: "fade", visual: { type: "motion-html", template: "callout", title: "Two" } },
    ],
  });

  const mockVoiceClient = {
    async synthesize() {
      return { wavBuffer: makeSilentWavBuffer(1.2), mode: "kokoro", voiceId: "am_michael", durationSec: 1.2 };
    },
    probeWavDurationSec() {
      return 1.2;
    },
    async alignCaptions(_wav, text, dur) {
      return proportionalSegments(text, dur);
    },
  };

  const mockRenderer = {
    async renderSceneVisual({ durationSec, width, height, fps, outMp4 }) {
      fs.mkdirSync(path.dirname(outMp4), { recursive: true });
      const res = spawnSync(
        ffmpegBin,
        ["-y", "-f", "lavfi", "-i", `color=c=#0f172a:s=${width}x${height}:r=${fps}:d=${durationSec.toFixed(3)}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", outMp4],
        { encoding: "utf8" }
      );
      if (res.status !== 0) throw new Error(res.stderr);
      return outMp4;
    },
    async renderThumbnail({ outPng }) {
      fs.writeFileSync(outPng, Buffer.from("89504e470d0a1a0a", "hex"));
      return outPng;
    },
    async renderContactSheet({ outPng }) {
      fs.writeFileSync(outPng, Buffer.from("89504e470d0a1a0a", "hex"));
      return outPng;
    },
    async closeBrowser() {},
  };

  try {
    const assembler = createAssembler({ store, voiceClient: mockVoiceClient, renderer: mockRenderer, ffmpegBin });
    const manifest = await assembler.buildProject("xfade-demo", { quality: "draft" });
    assert.equal(manifest.rendererVersion, 6);
    assert.equal(manifest.sceneCount, 2);
    const outMp4 = path.join(tmp, "projects", "xfade-demo", "builds", manifest.revision, "video.mp4");
    assert.equal(fs.existsSync(outMp4), true);

    const probe = spawnSync(
      ffprobeBin,
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", outMp4],
      { encoding: "utf8" }
    );
    const actualDur = parseFloat(String(probe.stdout || "").trim());
    assert.ok(Math.abs(actualDur - manifest.durationSec) < 0.25, `Expected duration ~${manifest.durationSec}, got ${actualDur}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("voice-markup parser, expressive synthesis forwarding, and SFX engine", async () => {
  const script = "[curious] Wait — can old phones do this? [pause 0.35s] [excited pitch +1.2 speed 1.08] Yes they can!";
  assert.equal(stripVoiceMarkup(script), "Wait — can old phones do this? Yes they can!");
  assert.deepEqual(extractEmotions(script), ["curious", "excited"]);

  const parsed = parseVoiceScript(script, { emotion: "neutral" });
  assert.equal(parsed.segments.length, 3);
  assert.equal(parsed.segments[0].kind, "speech");
  assert.equal(parsed.segments[0].emotion, "curious");
  assert.equal(parsed.segments[1].kind, "pause");
  assert.equal(parsed.segments[1].durationSec, 0.35);
  assert.equal(parsed.segments[2].kind, "speech");
  assert.equal(parsed.segments[2].emotion, "excited");
  assert.equal(parsed.segments[2].pitchSemitones, 1.2);
  assert.equal(parsed.segments[2].speed, 1.08);

  const calls = [];
  const mockFetch = async (url, opts) => {
    if (url.endsWith("/v1/synthesize")) {
      calls.push(JSON.parse(opts.body));
      return {
        ok: true,
        headers: { get: (k) => (k === "x-voice-engine" ? "chatterbox" : null) },
        async arrayBuffer() { return makeSilentWavBuffer(0.45); },
      };
    }
    return { ok: false, status: 404, async text() { return "not found"; } };
  };

  const vc = createVoiceClient({
    voiceCloneUrl: "http://127.0.0.1:8881",
    kokoroUrl: "http://127.0.0.1:8880",
    whisperUrl: "http://127.0.0.1:8787",
    fetchFn: mockFetch,
  });
  const outLocked = await vc.synthesize({ text: script, mode: "cloned", voiceId: "narrator", engine: "chatterbox" });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].emotion, "curious");
  assert.equal(calls[1].emotion, "excited");
  assert.equal(calls[1].pitchSemitones, 0);
  assert.equal(outLocked.engine, "chatterbox");

  calls.length = 0;
  const outAllowedPitch = await vc.synthesize({
    text: script,
    mode: "cloned",
    voiceId: "narrator",
    engine: "chatterbox",
    voiceLock: { enforce: true, allowPitchShift: true },
  });
  assert.equal(calls[1].pitchSemitones, 1.2);
  assert.ok(outAllowedPitch.wavBuffer.length > 44);

  const tmpSfx = fs.mkdtempSync(path.join(os.tmpdir(), "vs-sfx-"));
  try {
    const { findBin } = require("../lib/voice-client");
    const sfx = ensureSfxPack(tmpSfx, findBin("ffmpeg", "FFMPEG_BIN"));
    assert.ok(sfx.whoosh && fs.existsSync(sfx.whoosh));
    assert.ok(sfx.impact && fs.existsSync(sfx.impact));
    const mix = buildSfxMixPlan([{ type: "impact", atSec: 0.05 }, { type: "whoosh", atSec: 2.5 }], sfx, 2);
    assert.equal(mix.extraInputs.length, 4);
    assert.equal(mix.outputLabel, "[sfxbus]");
  } finally {
    fs.rmSync(tmpSfx, { recursive: true, force: true });
  }
});

test("youtube publisher discovers local Waymark client credentials without leaking secrets", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-yt-disc-"));
  try {
    const tokenJson = path.join(tmp, "waymark-oauth-token.json");
    const envFile = path.join(tmp, ".env");
    fs.writeFileSync(tokenJson, JSON.stringify({ client_id: "test-client-json", client_secret: "test-sec-json" }));
    fs.writeFileSync(envFile, 'GOOGLE_CLIENT_ID="test-client-env"\nGOOGLE_CLIENT_SECRET="test-sec-env"\n');

    const pubJson = createYouTubePublisher({ oauthPath: path.join(tmp, "oauth-a.json"), discoveryPaths: [tokenJson, envFile] });
    const stJson = pubJson.getStatus();
    assert.equal(stJson.connected, false);
    assert.equal(stJson.hasClientCredentials, true);
    assert.equal(stJson.discoveredSource, "waymark-gcloud");
    assert.equal(stJson.recommendedRedirectUri, "http://localhost:3000/auth/callback");
    assert.equal(JSON.stringify(stJson).includes("test-sec-json"), false);

    const pubEnv = createYouTubePublisher({ oauthPath: path.join(tmp, "oauth-b.json"), discoveryPaths: [envFile] });
    const stEnv = pubEnv.getStatus();
    assert.equal(stEnv.hasClientCredentials, true);
    assert.equal(stEnv.discoveredSource, "waymark-env");
    assert.equal(stEnv.recommendedRedirectUri, "http://localhost:3000/auth/callback");
    assert.equal(JSON.stringify(stEnv).includes("test-sec-env"), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("youtube publisher startOAuthConnect + completeManualOAuth exchanges callback URL cleanly", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-yt-manual-"));
  const oauthPath = path.join(tmp, "oauth.json");
  const tokenJson = path.join(tmp, "waymark-oauth-token.json");
  fs.writeFileSync(tokenJson, JSON.stringify({ client_id: "test-client-id", client_secret: "test-client-secret" }));

  const mockFetch = async (url) => {
    if (String(url).startsWith("https://oauth2.googleapis.com/token")) {
      return {
        ok: true,
        async json() {
          return { access_token: "mock-access", refresh_token: "mock-refresh", expires_in: 3600 };
        },
      };
    }
    if (String(url).includes("youtube/v3/channels")) {
      return {
        ok: true,
        async json() {
          return { items: [{ id: "UC_TEST_123", snippet: { title: "Example Test Channel" } }] };
        },
      };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  };

  const pub = createYouTubePublisher({ oauthPath, discoveryPaths: [tokenJson], fetchFn: mockFetch });
  try {
    // Use ephemeral port 0 so test never collides with live port 3000
    const flow = await pub.startOAuthConnect({ redirectUri: "http://127.0.0.1:0/auth/callback" });
    flow.waitForCallback.catch(() => {});
    assert.equal(flow.source, "waymark-gcloud");
    assert.equal(flow.listenerActive, true);
    const authUrlObj = new URL(flow.authUrl);
    const state = authUrlObj.searchParams.get("state");
    assert.ok(state && state.length >= 16);

    const statusBefore = pub.getStatus();
    assert.equal(Boolean(statusBefore.pendingAuth && statusBefore.pendingAuth.active), true);

    const exchanged = await pub.completeManualOAuth({
      codeOrUrl: `http://127.0.0.1:0/auth/callback?state=${encodeURIComponent(state)}&code=mock-auth-code`,
    });
    assert.equal(exchanged.ok, true);
    assert.equal(exchanged.connected, true);
    assert.equal(exchanged.channelTitle, "Example Test Channel");

    const statusAfter = pub.getStatus();
    assert.equal(statusAfter.connected, true);
    assert.equal(statusAfter.channelTitle, "Example Test Channel");
    assert.equal(statusAfter.pendingAuth, null);
    assert.equal(fs.existsSync(oauthPath), true);
  } finally {
    pub.closeActiveFlow();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("buildVideoDescription deduplicates promo links and updateVideoMetadata updates snippet safely", async () => {
  const desc = buildVideoDescription({
    meta: {
      description: "Cluster demo overview.",
      blogUrl: "https://example.com/blog/",
      repoUrl: "https://github.com/example/repo",
      links: [
        { label: "Extra Tool", url: "https://example.com/tool" },
        { label: "Duplicate Blog", url: "https://example.com/blog" },
      ],
    },
    chaptersTxt: "00:00 Intro",
    defaultLinks: [
      { label: "Default Community", url: "https://example.com/community" },
      { label: "Default Repo Duplicate", url: "https://github.com/example/repo/" },
    ],
  });
  assert.match(desc, /Chapters:\n00:00 Intro/);
  assert.match(desc, /Links & Resources:/);
  assert.match(desc, /- Full Companion Article: https:\/\/example\.com\/blog\//);
  assert.match(desc, /- Project Repository: https:\/\/github\.com\/example\/repo/);
  assert.match(desc, /- Extra Tool: https:\/\/example\.com\/tool/);
  assert.match(desc, /- Default Community: https:\/\/example\.com\/community/);
  assert.equal((desc.match(/example\.com\/blog/g) || []).length, 1);
  assert.equal((desc.match(/github\.com\/example\/repo/g) || []).length, 1);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-yt-upd-"));
  const oauthPath = path.join(tmp, "oauth.json");
  fs.writeFileSync(
    oauthPath,
    JSON.stringify({ clientId: "cid", clientSecret: "csec", refreshToken: "rtok" })
  );
  let putPayload = null;
  const mockFetch = async (url, opts) => {
    if (String(url).startsWith("https://oauth2.googleapis.com/token")) {
      return { ok: true, async json() { return { access_token: "atok", expires_in: 3600 }; } };
    }
    if (String(url).includes("youtube/v3/videos?part=snippet,status&id=")) {
      return {
        ok: true,
        async json() {
          return {
            items: [{
              id: "vid123",
              snippet: { title: "Old Title", categoryId: "28", tags: ["Old"] },
              status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
            }],
          };
        },
      };
    }
    if (String(url).includes("youtube/v3/videos?part=snippet,status") && opts && opts.method === "PUT") {
      putPayload = JSON.parse(opts.body);
      return { ok: true, async json() { return { id: "vid123", snippet: putPayload.snippet, status: putPayload.status }; } };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  };

  try {
    const pub = createYouTubePublisher({ oauthPath, fetchFn: mockFetch });
    const res = await pub.updateVideoMetadata({
      videoId: "vid123",
      meta: { title: "New Title", description: "Updated desc", blogUrl: "https://example.com/blog" },
      defaultLinks: [{ label: "Repo", url: "https://github.com/example/repo" }],
    });
    assert.equal(res.ok, true);
    assert.equal(res.videoId, "vid123");
    assert.equal(res.privacyStatus, "public");
    assert.equal(putPayload.snippet.categoryId, "28");
    assert.equal(putPayload.status.privacyStatus, "public");
    assert.match(putPayload.snippet.description, /Repo: https:\/\/github\.com\/example\/repo/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
