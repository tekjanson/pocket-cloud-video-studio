"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { createProjectStore, normalizeStoryboard, DEFAULT_STYLE_LOCK, DEFAULT_VOICE_LOCK } = require("../lib/project-store");
const { applyPronunciation, proportionalSegments, createVoiceClient } = require("../lib/voice-client");
const { parseVoiceScript, stripVoiceMarkup, extractEmotions } = require("../lib/voice-markup");
const { ensureSfxPack, buildSfxMixPlan } = require("../lib/sfx-engine");
const { createAssembler, collectHtmlSrcHashes, formatSrtTime, formatChapterTime, getDimensions } = require("../lib/assembler");
const { createColabClient } = require("../lib/colab-client");
const { createVeoClient } = require("../lib/veo-client");
const { auditStoryboard } = require("../lib/consistency-auditor");
const { createAgyBridge } = require("../lib/agy-bridge");
const {
  buildVideoDescription,
  buildVideoTags,
  AGENTIC_DISCLOSURE_LINE,
  createYouTubePublisher,
  sanitizeAccountId,
  normalizeOAuthStore,
} = require("../lib/youtube-publisher");
const { DEFAULT_DAILY_CONFIG, parseFeedXml, normalizeFormats, createDailyPipeline } = require("../lib/daily-pipeline");
const {
  createWaymarkWorkbench,
  DEFAULT_WAYMARK_BASE_URL,
  WORKBENCH_HEADERS,
  isMarketingHeaderRow,
} = require("../lib/waymark-workbench");
const { buildMotionHtmlDocument } = require("../lib/scene-renderers");
const { computeAudioEnvelope } = require("../lib/audio-envelope");
const { mimeForFile, buildKineticStageHtml, buildThreeStageHtml, buildParallaxArtHtml } = require("../lib/motion-engine");
const { extractGitHubInfo, sanitizeCreatorBrand, resolveCreatorBrand, expandSpokenGitHubUrls } = require("../lib/brand-kit");
const StageKit = require("../public/vendor/stage-kit");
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

test("cloned-voice fallback takes are not pinned by the audio cache", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-fallback-"));
  let synthCalls = 0;
  const mockVoiceClient = {
    async getHealth() {
      return { clone: { ok: true }, kokoro: { ok: true }, whisper: { ok: false } };
    },
    async listVoices() {
      return { ok: true, cloneOk: true, kokoroOk: true, cloned: [{ id: "narrator", name: "narrator" }], kokoro: [] };
    },
    async synthesize() {
      synthCalls++;
      // First build: clone GPU is out of memory -> degraded fallback take. Later builds: clone works.
      return synthCalls === 1
        ? { wavBuffer: makeSilentWavBuffer(0.6), mode: "kokoro", voiceId: "am_michael", durationSec: 0.6, fallbackReason: "Voice clone HTTP 500" }
        : { wavBuffer: makeSilentWavBuffer(0.6), mode: "cloned", voiceId: "narrator", engine: "chatterbox", durationSec: 0.6 };
    },
    probeWavDurationSec() {
      return 0.6;
    },
    async alignCaptions(_wav, text, dur) {
      return proportionalSegments(text, dur);
    },
  };
  const { findBin } = require("../lib/voice-client");
  const { spawnSync } = require("node:child_process");
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  const mockRenderer = {
    async renderSceneVisual({ durationSec, width, height, fps, outMp4 }) {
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
  const app = createVideoStudioApp({ port: 0, disableMqtt: true, dataDir: tmp, voiceClient: mockVoiceClient, renderer: mockRenderer });
  try {
    const { port, basePath } = await app.start();
    const base = `http://127.0.0.1:${port}${basePath}`;
    await fetch(`${base}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "fallback-test", title: "Fallback Test" }),
    });
    await fetch(`${base}/api/projects/fallback-test/storyboard`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Fallback Test",
        voice: { mode: "cloned", voiceId: "narrator", engine: "chatterbox" },
        scenes: [{ id: "s1", chapter: "Intro", narration: "Scene one narration.", visual: { type: "motion-html", template: "title", title: "One" } }],
      }),
    });
    const b1 = await (await fetch(`${base}/api/projects/fallback-test/build`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json();
    assert.equal(b1.build.fallbacks.length, 1, JSON.stringify(b1.build.fallbacks));
    const callsAfterB1 = synthCalls;
    const b2 = await (await fetch(`${base}/api/projects/fallback-test/build`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json();
    assert.ok(synthCalls > callsAfterB1, "fallback take must be re-synthesized instead of served from cache");
    assert.equal(b2.build.cachedAudioCount, 0);
    assert.equal(b2.build.fallbacks.length, 0, JSON.stringify(b2.build.fallbacks));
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
    assert.equal(manifest.rendererVersion, 12);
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

test("motion-engine mimeForFile and custom template pass-through", () => {
  assert.equal(mimeForFile("cursive.otf"), "font/otf");
  assert.equal(mimeForFile("font.ttf"), "font/ttf");
  assert.equal(mimeForFile("icon.svg"), "image/svg+xml");
  assert.equal(mimeForFile("model.glb"), "model/gltf-binary");
  assert.equal(mimeForFile("app.mjs"), "application/javascript; charset=utf-8");

  const customHtml = "<!doctype html><html><body>custom stage</body></html>";
  assert.equal(buildKineticStageHtml({ template: "custom", html: customHtml }), customHtml);

  assert.ok(Math.abs(StageKit.phase(0.25, 0.2, 0.4) - 0.25) < 1e-9);
  assert.equal(StageKit.phase(0.5, 0.2, 0.4), 1);
  assert.ok(StageKit.easeOutCubic(0.5) > 0.8);
  assert.ok(Array.isArray(StageKit.GLYPHS.A.s) && StageKit.GLYPHS.A.s.length >= 2);
  assert.match(StageKit.stylusDefsSvg(), /skPenBrass/);
  assert.match(StageKit.stylusGroupSvg("pen1"), /id="pen1Shadow"/);

  const quad = [[684, 114], [1078, 250], [640, 558], [221, 370]];
  const H = StageKit.solveHomography(500, 640, quad);
  const cssM = StageKit.homographyToCssMatrix3d(H);
  assert.match(cssM, /^matrix3d\(/);
  const p0 = StageKit.projectPoint(H, 0, 0);
  const p1 = StageKit.projectPoint(H, 500, 0);
  const p2 = StageKit.projectPoint(H, 500, 640);
  const p3 = StageKit.projectPoint(H, 0, 640);
  assert.ok(Math.hypot(p0.x - quad[0][0], p0.y - quad[0][1]) < 1e-5);
  assert.ok(Math.hypot(p1.x - quad[1][0], p1.y - quad[1][1]) < 1e-5);
  assert.ok(Math.hypot(p2.x - quad[2][0], p2.y - quad[2][1]) < 1e-5);
  assert.ok(Math.hypot(p3.x - quad[3][0], p3.y - quad[3][1]) < 1e-5);

  const tags = buildVideoTags({ tags: ["RiddlesDiary", "100% agentic"] });
  assert.equal(tags.filter((t) => t.toLowerCase() === "100% agentic").length, 1);
  assert.ok(tags.includes("AgenticAI"));

  const descDefault = buildVideoDescription({ meta: { description: "Demo overview" } });
  assert.ok(descDefault.includes(AGENTIC_DISCLOSURE_LINE));
  const descOptOut = buildVideoDescription({ meta: { description: "Demo overview", agenticDisclosure: false } });
  assert.equal(descOptOut.includes("100% Agentic"), false);
});

test("youtube publisher multi-account migration, pending default, login_hint, and per-account publishing", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-yt-multi-"));
  const oauthPath = path.join(tmp, "oauth.json");
  fs.writeFileSync(
    oauthPath,
    JSON.stringify({
      clientId: "cid-1",
      clientSecret: "csec-1",
      refreshToken: "rtok-primary",
      channelId: "UC_PRIMARY",
      channelTitle: "Primary Channel",
    })
  );

  const buildDir = path.join(tmp, "build-v1");
  fs.mkdirSync(buildDir, { recursive: true });
  fs.writeFileSync(path.join(buildDir, "video.mp4"), Buffer.from("mock-mp4"));

  const usedRefreshTokens = [];
  const mockFetch = async (url, opts) => {
    const s = String(url);
    if (s.startsWith("https://oauth2.googleapis.com/token")) {
      const bodyStr = String(opts && opts.body);
      if (bodyStr.includes("grant_type=authorization_code")) {
        return {
          ok: true,
          async json() {
            return { access_token: "atok-slop", refresh_token: "rtok-slop", expires_in: 3600 };
          },
        };
      }
      const m = /refresh_token=([^&]+)/.exec(bodyStr);
      usedRefreshTokens.push(m ? decodeURIComponent(m[1]) : "");
      return {
        ok: true,
        async json() {
          return { access_token: "atok-refreshed", expires_in: 3600 };
        },
      };
    }
    if (s.includes("youtube/v3/channels")) {
      return {
        ok: true,
        async json() {
          return { items: [{ id: "UC_SLOP", snippet: { title: "AI Slop of the Day" } }] };
        },
      };
    }
    if (s.includes("upload/youtube/v3/videos?uploadType=resumable")) {
      return {
        ok: true,
        headers: { get: (h) => (String(h).toLowerCase() === "location" ? "https://upload.example.com/session-1" : null) },
      };
    }
    if (s === "https://upload.example.com/session-1") {
      return { ok: true, async json() { return { id: "vid-slop-1" }; } };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  };

  try {
    assert.equal(sanitizeAccountId("creator@example.com"), "creator-example-com");
    const migrated = normalizeOAuthStore(JSON.parse(fs.readFileSync(oauthPath, "utf8")));
    assert.equal(migrated.defaultAccountId, "primary");
    assert.equal(migrated.accounts.primary.channelId, "UC_PRIMARY");

    const pub = createYouTubePublisher({ oauthPath, fetchFn: mockFetch });
    const stPending = pub.setDefaultAccount({
      accountId: "slopaioftheday",
      email: "creator@example.com",
      label: "AI Slop of the Day",
    });
    assert.equal(stPending.defaultAccountId, "slopaioftheday");
    assert.equal(stPending.connected, false);
    assert.equal(stPending.accounts.length, 2);

    // Pending account cannot publish before OAuth completion
    await assert.rejects(
      () => pub.publishDraft({ buildDir, meta: { title: "Test" }, privacyStatus: "unlisted" }),
      /not authorized/i
    );

    const flow = await pub.startOAuthConnect({
      accountId: "slopaioftheday",
      email: "creator@example.com",
      label: "AI Slop of the Day",
      redirectUri: "http://127.0.0.1:0/auth/callback",
    });
    flow.waitForCallback.catch(() => {});
    const authUrl = new URL(flow.authUrl);
    assert.equal(authUrl.searchParams.get("login_hint"), "creator@example.com");
    assert.equal(authUrl.searchParams.get("prompt"), "select_account consent");

    const exchanged = await pub.completeManualOAuth({
      codeOrUrl: `http://127.0.0.1:0/auth/callback?state=${encodeURIComponent(authUrl.searchParams.get("state"))}&code=auth-code-slop`,
    });
    assert.equal(exchanged.ok, true);
    assert.equal(exchanged.accountId, "slopaioftheday");
    assert.equal(exchanged.channelId, "UC_SLOP");
    assert.equal(exchanged.defaultAccountId, "slopaioftheday");

    // Primary account must still be preserved intact
    const primaryStatus = pub.getStatus("primary");
    assert.equal(primaryStatus.connected, true);
    assert.equal(primaryStatus.channelId, "UC_PRIMARY");

    // Refuses public without allowPublic
    await assert.rejects(
      () => pub.publishDraft({ buildDir, meta: { title: "Test" }, privacyStatus: "public" }),
      /allowPublic/i
    );

    // Default publish uses slopaioftheday, explicit publish uses primary
    const pubDefault = await pub.publishDraft({ buildDir, meta: { title: "Slop Video" }, privacyStatus: "unlisted" });
    assert.equal(pubDefault.accountId, "slopaioftheday");
    const pubPrimary = await pub.publishDraft({ buildDir, meta: { title: "Primary Video" }, privacyStatus: "unlisted", accountId: "primary" });
    assert.equal(pubPrimary.accountId, "primary");
    assert.deepEqual(usedRefreshTokens, ["rtok-slop", "rtok-primary"]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("daily-pipeline parses RSS/Atom, researches HN+Reddit+News, deduplicates, and triggers 9:16 + 16:9", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-daily-"));
  const dataDir = path.join(tmp, "data");
  const configPath = path.join(tmp, "video-config.json");

  const rssXml = `<rss><channel>
    <item><title>Local Robotics Breakthrough</title><link>https://example.com/robotics?utm_source=gn</link><pubDate>Mon, 14 Dec 2026 08:00:00 GMT</pubDate><description>Open robotics stack ships</description><source>TechWire</source></item>
    <item><title>Already Covered Story</title><link>https://example.com/old-story</link><pubDate>Mon, 14 Dec 2026 07:00:00 GMT</pubDate></item>
  </channel></rss>`;
  const atomXml = `<feed xmlns="http://www.w3.org/2005/Atom">
    <entry><title>Atom AI Post</title><link href="https://example.com/atom-ai"/><updated>2026-12-14T09:00:00Z</updated><summary>New model benchmarks</summary></entry>
  </feed>`;
  assert.equal(parseFeedXml(rssXml, "RSS").length, 2);
  assert.equal(parseFeedXml(atomXml, "Atom").length, 1);
  assert.deepEqual(normalizeFormats("short,long"), ["9:16", "16:9"]);

  const mockFetch = async (url) => {
    const s = String(url);
    if (s.startsWith("https://news.google.com/rss/search")) {
      return { ok: true, async text() { return rssXml; } };
    }
    if (s.includes("hacker-news.firebaseio.com/v0/topstories.json")) {
      return { ok: true, async json() { return [101]; } };
    }
    if (s.includes("hacker-news.firebaseio.com/v0/item/101.json")) {
      return {
        ok: true,
        async json() {
          return { id: 101, title: "Self-Hosted AI Agents on Old Phones", url: "https://example.com/hn-ai", score: 250, descendants: 40, time: 1797240000 };
        },
      };
    }
    if (s.includes("reddit.com/r/LocalLLaMA/hot.json")) {
      return {
        ok: true,
        async json() {
          return {
            data: {
              children: [
                { data: { title: "Quantized 7B AI Model Runs Fast", url: "https://example.com/reddit-ai", score: 410, selftext: "Runs locally", created_utc: 1797241000 } },
              ],
            },
          };
        },
      };
    }
    return { ok: false, status: 404, async text() { return ""; }, async json() { return {}; } };
  };

  const startedCalls = [];
  const store = createProjectStore({ dataDir });
  const pipeline = createDailyPipeline({
    store,
    voiceClient: { listVoices: async () => ({ cloned: [{ id: "tek-voice" }], kokoro: [] }) },
    agy: {
      startDailyResearchVideo: async (payload) => {
        startedCalls.push(payload);
        return { ok: true, projectId: payload.project.id, format: payload.format, runId: `run-${payload.format}` };
      },
    },
    youtube: { getStatus: () => ({ defaultAccountId: "slopaioftheday" }) },
    videoConfigPath: configPath,
    fetchFn: mockFetch,
  });

  try {
    const updated = pipeline.updateConfig({
      topic: "AI & Robotics",
      formats: ["9:16", "16:9"],
      sources: ["r/LocalLLaMA"],
      coveredUrls: ["https://example.com/old-story"],
    });
    assert.equal(updated.topic, "AI & Robotics");
    assert.deepEqual(pipeline.getConfig().formats, ["9:16", "16:9"]);

    const dry = await pipeline.triggerRun({ dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.research.items.some((i) => i.url.includes("old-story")), false);
    assert.equal(dry.research.items.length, 3);

    const runRes = await pipeline.triggerRun({});
    assert.equal(runRes.ok, true);
    assert.equal(runRes.run.runs.length, 2);
    assert.equal(startedCalls.length, 2);
    assert.deepEqual(
      startedCalls.map((c) => c.format),
      ["9:16", "16:9"]
    );
    assert.equal(startedCalls[0].accountId, "slopaioftheday");
    assert.equal(store.listProjects().length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("video-studio server exposes multi-account YouTube default and daily slop endpoints", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-srv-daily-"));
  const dataDir = path.join(tmp, "data");
  const oauthPath = path.join(tmp, "oauth.json");
  const videoConfigPath = path.join(tmp, "video-config.json");
  const startedCalls = [];

  const mockFetch = async (url) => {
    const s = String(url);
    if (s.startsWith("https://news.google.com/rss/search")) {
      return {
        ok: true,
        async text() {
          return `<rss><channel><item><title>AI News Item</title><link>https://example.com/ai-item</link><source>News</source></item></channel></rss>`;
        },
      };
    }
    if (s.includes("hacker-news.firebaseio.com/v0/topstories.json")) {
      return { ok: true, async json() { return []; } };
    }
    return { ok: false, status: 404, async text() { return ""; }, async json() { return {}; } };
  };

  const app = createVideoStudioApp({
    port: 0,
    disableMqtt: true,
    dataDir,
    youtubeOauthPath: oauthPath,
    videoConfigPath,
    fetchFn: mockFetch,
    voiceClient: {
      getHealth: async () => ({ ok: true }),
      listVoices: async () => ({ cloned: [], kokoro: [{ id: "am_michael" }] }),
    },
    agy: {
      startDraftFromRamble: async () => ({ ok: true, runId: "r0" }),
      startFeedbackRevision: async () => ({ ok: true, runId: "r1" }),
      startDailyResearchVideo: async (payload) => {
        startedCalls.push(payload);
        return { ok: true, projectId: payload.project.id, format: payload.format, runId: `run-${payload.format}` };
      },
      proxyAgyRunStream: () => {},
    },
  });

  try {
    const { port } = await app.start();
    const base = `http://127.0.0.1:${port}/video-studio`;

    const defRes = await fetch(`${base}/api/youtube/accounts/default`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: "slopaioftheday", email: "creator@example.com", label: "AI Slop of the Day" }),
    });
    assert.equal(defRes.status, 200);
    const defData = await defRes.json();
    assert.equal(defData.youtube.defaultAccountId, "slopaioftheday");

    const cfgPut = await fetch(`${base}/api/daily/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: "Weird Robotics", formats: ["9:16", "16:9"], accountId: "slopaioftheday" }),
    });
    assert.equal(cfgPut.status, 200);
    const cfgData = await cfgPut.json();
    assert.equal(cfgData.config.topic, "Weird Robotics");

    const resRes = await fetch(`${base}/api/daily/research`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: "Weird Robotics" }),
    });
    assert.equal(resRes.status, 200);
    const resData = await resRes.json();
    assert.equal(resData.research.items.length, 1);

    const runRes = await fetch(`${base}/api/daily/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(runRes.status, 202);
    const runData = await runRes.json();
    assert.equal(runData.run.runs.length, 2);
    assert.equal(startedCalls.length, 2);
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("daily pipeline defaults to public and workbench sync returns example.com URL", async () => {
  assert.equal(DEFAULT_DAILY_CONFIG.privacyStatus, "public");
  assert.equal(DEFAULT_DAILY_CONFIG.allowPublic, true);
  assert.equal(DEFAULT_WAYMARK_BASE_URL, "https://example.com/waymark");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-wb-"));
  const configPath = path.join(tmp, "video-config.json");
  const tokenPath = path.join(tmp, "token.json");
  fs.writeFileSync(tokenPath, JSON.stringify({ access_token: "tok-123", expiry_date: Date.now() + 3600000 }));
  const prevEnv = process.env.GOOGLE_OAUTH_TOKEN_FILE;
  process.env.GOOGLE_OAUTH_TOKEN_FILE = tokenPath;

  const mockFetch = async (url, opts = {}) => {
    const s = String(url);
    if (s === "https://sheets.googleapis.com/v4/spreadsheets" && opts.method === "POST") {
      return { ok: true, async json() { return { spreadsheetId: "sheet-swift-123" }; } };
    }
    if (s.includes("sheets.googleapis.com/v4/spreadsheets/sheet-swift-123/values/")) {
      return { ok: true, async json() { return { updatedRows: 2 }; } };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  };

  try {
    const wb = createWaymarkWorkbench({ configPath, fetchFn: mockFetch });
    const out = await wb.syncProjects([{ id: "demo-1", title: "Demo 1", format: "9:16" }]);
    assert.equal(out.ok, true);
    assert.equal(out.waymarkUrl, "https://example.com/waymark/#/sheet/sheet-swift-123");
  } finally {
    if (prevEnv === undefined) delete process.env.GOOGLE_OAUTH_TOKEN_FILE;
    else process.env.GOOGLE_OAUTH_TOKEN_FILE = prevEnv;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("waymark workbench prefers active pocket-cloud-drive-indexer token over fallback waymark-oauth-token", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-wb-prec-"));
  const gcloudDir = path.join(tmp, "gcloud");
  const configPath = path.join(tmp, "video-config.json");
  fs.mkdirSync(gcloudDir, { recursive: true });
  fs.writeFileSync(
    path.join(gcloudDir, "waymark-active-requester.json"),
    JSON.stringify({ sender: "owner@example.com" })
  );
  fs.writeFileSync(
    path.join(gcloudDir, "waymark-oauth-token.json"),
    JSON.stringify({ access_token: "tok-guest", expiry_date: Date.now() + 3600000 })
  );
  fs.writeFileSync(
    path.join(gcloudDir, "pocket-cloud-drive-indexer-owner@example.com.json"),
    JSON.stringify({
      access_token: "tok-owner",
      account_email: "owner@example.com",
      expiry_date: Date.now() + 3600000,
    })
  );

  const seenAuth = [];
  const mockFetch = async (url, opts = {}) => {
    seenAuth.push(opts && opts.headers && opts.headers.Authorization);
    const s = String(url);
    if (s.includes("drive/v3/files")) {
      return { ok: true, async json() { return { files: [] }; } };
    }
    if (s === "https://sheets.googleapis.com/v4/spreadsheets" && opts.method === "POST") {
      return { ok: true, async json() { return { spreadsheetId: "sheet-owner-456" }; } };
    }
    if (s.includes("sheets.googleapis.com/v4/spreadsheets/sheet-owner-456/values/")) {
      return { ok: true, async json() { return { updatedRows: 2 }; } };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  };

  try {
    const wb = createWaymarkWorkbench({ configPath, gcloudDir, fetchFn: mockFetch });
    const out = await wb.syncProjects([{ id: "demo-1", title: "Demo 1", format: "9:16" }]);
    assert.equal(out.ok, true);
    assert.equal(out.accountEmail, "owner@example.com");
    assert.equal(out.waymarkUrl, "https://example.com/waymark/#/sheet/sheet-owner-456");
    assert.ok(seenAuth.every((a) => a === "Bearer tok-owner"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("waymark workbench uses marketing Content Workbench headers, migrates checklist sheets, preserves manual ideas, and syncs live YouTube stats", async () => {
  assert.deepEqual(WORKBENCH_HEADERS, [
    "Post",
    "Platform",
    "Status",
    "Topic",
    "Posted Date",
    "Likes",
    "Shares",
    "Comments",
    "Views",
    "Link",
    "Takeaway",
  ]);
  assert.equal(isMarketingHeaderRow(WORKBENCH_HEADERS), true);
  assert.equal(isMarketingHeaderRow(["Title", "Status", "Format", "Project ID"]), false);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-wb-mkt-"));
  const gcloudDir = path.join(tmp, "gcloud");
  const configPath = path.join(tmp, "video-config.json");
  fs.mkdirSync(gcloudDir, { recursive: true });
  fs.writeFileSync(
    path.join(gcloudDir, "pocket-cloud-drive-indexer-owner@example.com.json"),
    JSON.stringify({ access_token: "tok-owner", account_email: "owner@example.com", expiry_date: Date.now() + 3600000 })
  );
  fs.writeFileSync(
    configPath,
    JSON.stringify({ workbenchSheetId: "sheet-mkt-1", workbenchAccount: "owner@example.com" })
  );

  let sheetValues = [
    ["Title", "Status", "Format", "Project ID", "Voice", "Revision", "Linked Blog", "YouTube URL", "Notes"],
    ["Old Row", "Rendered", "16:9", "demo-1"],
  ];
  let clearedCount = 0;

  const mockFetch = async (url, opts = {}) => {
    const s = String(url);
    if (s.includes("spreadsheets/sheet-mkt-1?fields=")) {
      return { ok: true, async json() { return { spreadsheetId: "sheet-mkt-1" }; } };
    }
    if (s.includes("values/A1:K200:clear") && opts.method === "POST") {
      clearedCount += 1;
      sheetValues = [];
      return { ok: true, async json() { return {}; } };
    }
    if (s.includes("values/A1:K200") && (!opts.method || opts.method === "GET")) {
      return { ok: true, async json() { return { values: sheetValues }; } };
    }
    if (s.includes("values/A1:K") && opts.method === "PUT") {
      const parsed = JSON.parse(opts.body);
      sheetValues = parsed.values;
      return { ok: true, async json() { return { updatedRows: sheetValues.length }; } };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  };

  try {
    const wb = createWaymarkWorkbench({ configPath, gcloudDir, fetchFn: mockFetch });
    const projects = [
      {
        id: "pocket-cloud-projects-demo",
        title: "Pocket Cloud & Waymark",
        format: "16:9",
        latestRevision: "v16",
        topic: "Personal AI Cloud",
        youtube: { videoId: "vid1", url: "https://youtu.be/vid1", uploadedAt: "2026-12-14T10:00:00Z" },
      },
      {
        id: "slop-short-1",
        title: "Daily Slop Short",
        format: "9:16",
        sceneCount: 4,
        topic: "Weird Robotics",
      },
    ];

    // 1st sync: migrates old checklist header (clears sheet first) & writes marketing headers + stats
    const first = await wb.syncProjects(projects, {
      statsByVideoId: { vid1: { views: "142", likes: "19", comments: "4" } },
    });
    assert.equal(first.ok, true);
    assert.equal(first.template, "marketing");
    assert.equal(clearedCount, 1);
    assert.deepEqual(sheetValues[0], WORKBENCH_HEADERS);
    assert.equal(sheetValues[1][1], "YouTube");
    assert.equal(sheetValues[1][2], "Posted");
    assert.equal(sheetValues[1][5], "19");
    assert.equal(sheetValues[1][7], "4");
    assert.equal(sheetValues[1][8], "142");
    assert.equal(sheetValues[2][1], "YouTube Shorts");
    assert.equal(sheetValues[2][2], "Drafting");

    // Simulate user editing sheet directly in Waymark (adding manual Idea, setting Analyzing, setting Shares & Takeaway)
    sheetValues[1][2] = "Analyzing";
    sheetValues[1][6] = "7";
    sheetValues[1][10] = "Strong hook in first 5s [project:pocket-cloud-projects-demo]";
    sheetValues.push([
      "Manual Idea: Home Server Tour",
      "YouTube",
      "Idea",
      "Homelab",
      "",
      "0",
      "0",
      "0",
      "0",
      "",
      "Film rack closeup",
    ]);

    // 2nd sync: no clear, preserves Analyzing + Shares + custom Takeaway + manual Idea row
    const second = await wb.syncProjects(projects, {
      statsByVideoId: { vid1: { views: "205", likes: "24", comments: "5" } },
    });
    assert.equal(second.ok, true);
    assert.equal(clearedCount, 1);
    assert.equal(second.rowCount, 3);
    assert.equal(sheetValues[1][2], "Analyzing");
    assert.equal(sheetValues[1][6], "7");
    assert.equal(sheetValues[1][8], "205");
    assert.match(sheetValues[1][10], /^Strong hook in first 5s/);
    assert.equal(sheetValues[3][0], "Manual Idea: Home Server Tour");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("brand-kit resolves GitHub handles, expands spoken URLs, renders StageKit outro strip, and persists /api/config/brand", async () => {
  const infoRepo = extractGitHubInfo("https://github.com/alexbuilder/pocket-demo.git");
  assert.equal(infoRepo.handle, "alexbuilder");
  assert.equal(infoRepo.displayHandle, "@alexbuilder");
  assert.equal(infoRepo.repoSlug, "alexbuilder/pocket-demo");
  assert.equal(infoRepo.displayUrl, "github.com/alexbuilder/pocket-demo");

  const infoAt = extractGitHubInfo("@alexbuilder");
  assert.equal(infoAt.handle, "alexbuilder");
  assert.equal(infoAt.displayProfileUrl, "github.com/alexbuilder");

  const resolved = resolveCreatorBrand({
    meta: { repoUrl: "https://github.com/alexbuilder/custom-app" },
    config: { creatorBrand: { githubHandle: "@alexbuilder", spokenHandle: "alex builder", defaultRepoUrl: "https://github.com/alexbuilder/default-repo" } },
  });
  assert.equal(resolved.githubHandle, "alexbuilder");
  assert.equal(resolved.repoUrl, "https://github.com/alexbuilder/custom-app");
  assert.equal(resolved.displayRepoUrl, "github.com/alexbuilder/custom-app");
  assert.equal(resolved.spokenHandle, "alex builder");

  const spoken = applyPronunciation(
    "Check out https://github.com/alexbuilder/pocket-cloud-public for all the code.",
    { alexbuilder: "alex builder" }
  );
  assert.equal(spoken, "Check out github dot com slash alex builder slash pocket cloud public for all the code.");
  assert.equal(expandSpokenGitHubUrls("github.com/alexbuilder"), "github dot com slash alexbuilder");

  const stripHtml = StageKit.outroStripHtml({
    repoUrl: "https://github.com/alexbuilder/pocket-cloud-public",
    handle: "@alexbuilder",
  });
  assert.match(stripHtml, /github\.com\/alexbuilder\/pocket-cloud-public/);
  assert.match(stripHtml, /@alexbuilder/);
  assert.match(stripHtml, /sk-outro-strip/);

  const outroHtml = buildKineticStageHtml(
    { template: "outro", title: "Build It Yourself", subtitle: "Open source" },
    { brand: resolved }
  );
  assert.match(outroHtml, /github\.com\/alexbuilder\/custom-app/);
  assert.match(outroHtml, /@alexbuilder/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-brand-api-"));
  const videoConfigPath = path.join(tmp, "video-config.json");
  const app = createVideoStudioApp({
    port: 0,
    disableMqtt: true,
    dataDir: tmp,
    videoConfigPath,
  });
  try {
    const { port, basePath } = await app.start();
    const base = `http://127.0.0.1:${port}${basePath}`;

    const putRes = await fetch(`${base}/api/config/brand`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        githubHandle: "@alexbuilder",
        defaultRepoUrl: "https://github.com/alexbuilder/pocket-cloud-public",
        spokenHandle: "alex builder",
      }),
    });
    assert.equal(putRes.status, 200);
    const putJson = await putRes.json();
    assert.equal(putJson.ok, true);
    assert.equal(putJson.brand.githubHandle, "alexbuilder");
    assert.equal(putJson.brand.displayRepoUrl, "github.com/alexbuilder/pocket-cloud-public");

    const linksRes = await fetch(`${base}/api/config/links`);
    assert.equal(linksRes.status, 200);
    const linksJson = await linksRes.json();
    assert.equal(linksJson.brand.githubHandle, "alexbuilder");
    assert.equal(sanitizeCreatorBrand({ githubHandle: "https://github.com/alexbuilder" }).githubHandle, "alexbuilder");
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("youtube publisher deleteVideo and upload-first replaceOriginal behavior", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-yt-replace-"));
  const oauthPath = path.join(tmp, "yt-oauth.json");
  fs.writeFileSync(
    oauthPath,
    JSON.stringify({
      version: 2,
      defaultAccountId: "slop",
      accounts: {
        slop: {
          id: "slop",
          label: "Slop Day",
          clientId: "cid",
          clientSecret: "csec",
          refreshToken: "rtok",
          accessToken: "atok",
          expiresAt: Date.now() + 3600_000,
          channelId: "UCtest",
          channelTitle: "Slop Day",
        },
      },
    })
  );

  const calls = [];
  let nextDelStatus = 204;
  const mockFetch = async (url, init = {}) => {
    calls.push({ method: init.method || "GET", url });
    if (String(url).includes("/videos?id=")) {
      return {
        ok: nextDelStatus >= 200 && nextDelStatus < 300,
        status: nextDelStatus,
        text: async () => (nextDelStatus === 404 ? "Not Found" : ""),
      };
    }
    return { ok: true, status: 200, json: async () => ({ access_token: "atok", expires_in: 3600 }) };
  };

  const yt = createYouTubePublisher({ oauthPath, fetchFn: mockFetch });
  const delOk = await yt.deleteVideo({ videoId: "oldVid123", accountId: "slop" });
  assert.equal(delOk.ok, true);
  assert.equal(delOk.deleted, true);
  assert.ok(calls.some((c) => c.method === "DELETE" && c.url.includes("oldVid123")));

  nextDelStatus = 404;
  const delGone = await yt.deleteVideo({ videoId: "missing999", accountId: "slop" });
  assert.equal(delGone.ok, true);
  assert.equal(delGone.deleted, false);
  assert.equal(delGone.alreadyGone, true);

  // Server route: replaceOriginal uploads first, then deletes oldVideoId; never deletes if upload fails
  const dataDir = path.join(tmp, "data");
  const store = createProjectStore({ dataDir });
  const proj = store.createProject({
    id: "replace-proj",
    title: "Solar Shed Replace Check",
    format: "9:16",
    storyboard: {
      title: "Solar Shed Replace Check",
      format: "9:16",
      scenes: [{ id: "s1", narration: "Walk into the backyard solar shed.", visual: { type: "motion-html", template: "outro", repoUrl: "https://github.com/example/pocket-cloud-public" } }],
    },
  });
  const revDir = path.join(proj.buildsDir, "v2");
  fs.mkdirSync(revDir, { recursive: true });
  fs.writeFileSync(path.join(revDir, "video.mp4"), Buffer.alloc(2048));
  fs.writeFileSync(path.join(revDir, "chapters.txt"), "00:00 Intro\n");
  fs.writeFileSync(
    path.join(revDir, "build.json"),
    JSON.stringify({ revision: "v2", durationSec: 42, timeline: [{ sceneId: "s1", durationSec: 42 }] })
  );
  store.updateMeta(proj.id, {
    latestBuild: { revision: "v2", durationSec: 42, quality: "final" },
    youtube: { videoId: "oldOrigId", accountId: "slop", privacyStatus: "public" },
    youtubeAccounts: { slop: { videoId: "oldOrigId", accountId: "slop", privacyStatus: "public" } },
  });

  const order = [];
  let shouldFailUpload = false;
  const stubYoutube = {
    getStatus: () => ({ connected: true }),
    async publishDraft({ accountId }) {
      order.push("publishDraft");
      if (shouldFailUpload) throw Object.assign(new Error("upload quotaExceeded"), { statusCode: 403 });
      return { ok: true, videoId: "newReplId", accountId: accountId || "slop", url: "https://youtu.be/newReplId", warnings: [] };
    },
    async deleteVideo({ videoId }) {
      order.push(`deleteVideo:${videoId}`);
      return { ok: true, deleted: true, videoId };
    },
  };

  const app = createVideoStudioApp({ port: 0, disableMqtt: true, store, youtube: stubYoutube });
  try {
    const { port, basePath } = await app.start();
    const base = `http://127.0.0.1:${port}${basePath}`;

    shouldFailUpload = true;
    const failRes = await fetch(`${base}/api/projects/${proj.id}/publish/youtube`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ privacyStatus: "public", allowPublic: true, accountId: "slop", replaceOriginal: true, force: true }),
    });
    assert.equal(failRes.status, 403);
    assert.deepEqual(order, ["publishDraft"]);

    order.length = 0;
    shouldFailUpload = false;
    const okRes = await fetch(`${base}/api/projects/${proj.id}/publish/youtube`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ privacyStatus: "public", allowPublic: true, accountId: "slop", replaceOriginal: true, force: true }),
    });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.videoId, "newReplId");
    assert.equal(okJson.replacedVideoId, "oldOrigId");
    assert.equal(okJson.previousDeleted, true);
    assert.deepEqual(order, ["publishDraft", "deleteVideo:oldOrigId"]);

    const refreshed = store.getProject(proj.id);
    assert.equal(refreshed.youtube.videoId, "newReplId");
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("createProject sets layered-2d-sprites styleLock and voiceLock defaults", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-layered-defaults-"));
  try {
    const store = createProjectStore({ dataDir: tmp });
    const proj = store.createProject({
      id: "layered-defaults",
      title: "Layered Defaults Check",
      topic: "Storybook sprites",
    });
    assert.equal(proj.storyboard.styleLock.visualFamily, "layered-2d-sprites");
    assert.equal(proj.storyboard.styleLock.theme, DEFAULT_STYLE_LOCK.theme);
    assert.deepEqual(proj.storyboard.styleLock.allowedVisualTypes, ["motion-html", "app-stage"]);
    assert.equal(proj.storyboard.styleLock.accent, "#f59e0b");
    assert.equal(proj.storyboard.voiceLock.enforce, true);
    assert.equal(proj.storyboard.voiceLock.anchorSeed, DEFAULT_VOICE_LOCK.anchorSeed);
    assert.equal(proj.storyboard.voiceLock.allowPitchShift, false);
    assert.equal(proj.storyboard.voice.emotion, "warm");
    assert.equal(proj.storyboard.thumbnail.badge, "LAYERED STORYBOARD");
    assert.equal(proj.storyboard.thumbnail.accent, "#f59e0b");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("StageKit layered sprite helpers render clean CSS and drive deterministic transforms & pose swaps", async () => {
  const css = StageKit.layeredStageCss({ accent: "#f59e0b", width: 1280, height: 720 });
  assert.match(css, /\.sk-bg-layer/);
  assert.match(css, /\.sk-contact-shadow/);
  assert.match(css, /\.sk-sprite/);
  assert.equal(css.includes("style="), false);

  const bgEl = { style: {} };
  StageKit.stepCameraLayer(bgEl, 0.5, { scaleFrom: 1.0, scaleTo: 1.1, xFrom: 0, xTo: -20 });
  assert.equal(bgEl.style.transform, "translate3d(-10.00px, 0.00px, 0) scale(1.0500)");

  const actorEl = { style: {} };
  const spriteEl = { style: {} };
  const shadowEl = { style: {} };
  StageKit.stepSpriteActor({
    actorEl,
    spriteEl,
    shadowEl,
    prog: 0.25,
    dx: 24,
    dy: -4,
    tiltDeg: 3,
    bouncePx: 10,
    bounceCycles: 2,
    flipX: true,
  });
  assert.equal(actorEl.style.transform, "translate3d(24.00px, -14.00px, 0)");
  assert.match(spriteEl.style.transform, /^scaleX\(-1\) rotate\(-3\.00deg\) scale\(/);
  assert.equal(shadowEl.style.transform, "translateX(-50%) scale(0.832)");

  const poseA = { style: {} };
  const poseB = { style: {} };
  const swapOut = StageKit.stepPoseSwap(poseA, poseB, 0.5);
  assert.equal(swapOut, 0.5);
  assert.equal(poseA.style.opacity, "0.500");
  assert.equal(poseB.style.opacity, "0.500");

  await StageKit.awaitStageImages({
    querySelectorAll: () => [{ complete: true, decode: () => Promise.resolve() }],
  });
});

test("collectHtmlSrcHashes hashes referenced /assets/* files inside htmlSrc and invalidates on sprite change", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-html-asset-hash-"));
  try {
    const assetsDir = path.join(tmp, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(path.join(assetsDir, "bg-room.jpg"), "bg-v1", "utf8");
    fs.writeFileSync(path.join(assetsDir, "char-dad.png"), "sprite-v1", "utf8");
    fs.writeFileSync(
      path.join(assetsDir, "scene1.html"),
      '<html><body><img src="/assets/bg-room.jpg" /><img src="/assets/char-dad.png" /></body></html>',
      "utf8"
    );

    const visual = { type: "motion-html", template: "custom", htmlSrc: "scene1.html" };
    const first = collectHtmlSrcHashes(visual, assetsDir);
    assert.ok(first["scene1.html"]);
    assert.ok(first["asset:bg-room.jpg"]);
    assert.ok(first["asset:char-dad.png"]);

    fs.writeFileSync(path.join(assetsDir, "char-dad.png"), "sprite-v2", "utf8");
    const second = collectHtmlSrcHashes(visual, assetsDir);
    assert.equal(second["asset:bg-room.jpg"], first["asset:bg-room.jpg"]);
    assert.notEqual(second["asset:char-dad.png"], first["asset:char-dad.png"]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("chroma-cutout.py extracts transparent RGBA sprites, preserves --border-only green details, and writes contact sheet", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-chroma-cutout-"));
  try {
    const rawDir = path.join(tmp, "raw");
    const outDir = path.join(tmp, "out");
    const sheetPath = path.join(tmp, "cutouts-check.png");
    fs.mkdirSync(rawDir, { recursive: true });

    // Create two synthetic 120x120 #00FF00 chroma-key PNGs:
    // 1) raw-char-hero.png: red square with an interior neon-green hole (should be cleared)
    // 2) raw-prop-remote.png: dark square with an interior green button (preserved via --border-only-match remote)
    const genRes = spawnSync(
      "python3",
      [
        "-c",
        `
import os, sys
from PIL import Image, ImageDraw
raw_dir = sys.argv[1]
im1 = Image.new("RGB", (120, 120), (0, 255, 0))
d1 = ImageDraw.Draw(im1)
d1.rectangle([30, 30, 90, 90], fill=(220, 80, 60))
d1.rectangle([52, 52, 68, 68], fill=(0, 255, 0))
im1.save(os.path.join(raw_dir, "raw-char-hero.png"))

im2 = Image.new("RGB", (120, 120), (0, 255, 0))
d2 = ImageDraw.Draw(im2)
d2.rectangle([30, 30, 90, 90], fill=(40, 45, 65))
d2.rectangle([50, 50, 70, 70], fill=(0, 240, 0))
im2.save(os.path.join(raw_dir, "raw-prop-remote.png"))
`,
        rawDir,
      ],
      { encoding: "utf8" }
    );
    assert.equal(genRes.status, 0, genRes.stderr);

    const scriptPath = path.resolve(__dirname, "..", "scripts", "chroma-cutout.py");
    const run = spawnSync(
      "python3",
      [
        scriptPath,
        "--input-dir",
        rawDir,
        "--output-dir",
        outDir,
        "--border-only-match",
        "remote",
        "--contact-sheet",
        sheetPath,
      ],
      { encoding: "utf8" }
    );
    assert.equal(run.status, 0, run.stderr);
    assert.ok(fs.existsSync(path.join(outDir, "char-hero.png")));
    assert.ok(fs.existsSync(path.join(outDir, "prop-remote.png")));
    assert.ok(fs.existsSync(sheetPath));

    const inspectRes = spawnSync(
      "python3",
      [
        "-c",
        `
import json, os, sys
from PIL import Image
out_dir = sys.argv[1]
hero = Image.open(os.path.join(out_dir, "char-hero.png"))
remote = Image.open(os.path.join(out_dir, "prop-remote.png"))
hw, hh = hero.size
rw, rh = remote.size
payload = {
  "heroSize": [hw, hh],
  "heroMode": hero.mode,
  "heroCornerAlpha": hero.getpixel((0, 0))[3],
  "heroSubjectAlpha": hero.getpixel((12, 12))[3],
  "heroHoleAlpha": hero.getpixel((hw // 2, hh // 2))[3],
  "remoteSize": [rw, rh],
  "remoteCornerAlpha": remote.getpixel((0, 0))[3],
  "remoteGreenBtnAlpha": remote.getpixel((rw // 2, rh // 2))[3],
}
print(json.dumps(payload))
`,
        outDir,
      ],
      { encoding: "utf8" }
    );
    assert.equal(inspectRes.status, 0, inspectRes.stderr);
    const info = JSON.parse(inspectRes.stdout.trim());
    assert.equal(info.heroMode, "RGBA");
    assert.ok(info.heroSize[0] < 120 && info.heroSize[1] < 120);
    assert.equal(info.heroCornerAlpha, 0);
    assert.equal(info.heroSubjectAlpha, 255);
    assert.equal(info.heroHoleAlpha, 0);
    assert.equal(info.remoteCornerAlpha, 0);
    assert.equal(info.remoteGreenBtnAlpha, 255);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("createAgyBridge startDraftFromRamble defaults to layered-2d style and layered sprite pipeline prompt", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-agy-layered-"));
  let capturedBody = null;
  const stubAgyServer = http.createServer((req, res) => {
    if (req.url === "/api/agy/chat" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        capturedBody = JSON.parse(raw);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ runId: "run-layered-1", sessionId: "sess-layered-1" }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    await new Promise((resolve) => stubAgyServer.listen(0, "127.0.0.1", resolve));
    const port = stubAgyServer.address().port;
    const store = createProjectStore({ dataDir: tmp });
    const proj = store.createProject({ id: "layered-agy", title: "Layered AGY Check", ramble: "Test layered flow" });
    const bridge = createAgyBridge({ clusterAgentUrl: `http://127.0.0.1:${port}` });
    const out = await bridge.startDraftFromRamble({ project: proj, topic: "Storybook demo" });
    assert.equal(out.ok, true);
    assert.equal(out.runId, "run-layered-1");
    assert.ok(capturedBody && capturedBody.prompt);
    assert.match(capturedBody.prompt, /Style: layered-2d/);
    assert.match(capturedBody.prompt, /layered-2d-sprites/);
    assert.match(capturedBody.prompt, /chroma-cutout\.py/);
  } finally {
    await new Promise((resolve) => stubAgyServer.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("colab-client orchestrates batch I2V render, streams PC_PROGRESS, and guarantees VM teardown on failure", async () => {
  const { EventEmitter } = require("node:events");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-colab-client-"));
  const assetsDir = path.join(tmp, "assets");
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.writeFileSync(path.join(assetsDir, "kf-01.jpg"), Buffer.from("fake-jpg"));

  const calls = [];
  const fakeAuthHelper = path.join(tmp, "auth-helper.py");
  const fakeWorker = path.join(tmp, "worker.py");
  fs.writeFileSync(fakeAuthHelper, "#!/usr/bin/env python3\n");
  fs.writeFileSync(fakeWorker, "#!/usr/bin/env python3\n");

  const execFileFn = async (bin, args) => {
    calls.push({ bin, args });
    if (args.includes("status") && args[0] === fakeAuthHelper) {
      return {
        stdout: JSON.stringify({ ok: true, installed: true, authenticated: true, tokenSource: "keyring" }),
        stderr: "",
      };
    }
    if (args.includes("start-auth")) {
      return { stdout: JSON.stringify({ ok: true, authUrl: "https://accounts.google.com/o/oauth2/auth?mock=1" }), stderr: "" };
    }
    if (args.includes("finish-auth")) {
      return { stdout: JSON.stringify({ ok: true, authenticated: true, storage: "keyring" }), stderr: "" };
    }
    if (args[0] === "version") return { stdout: "Version: 0.8.1\n", stderr: "" };
    if (args[0] === "usage") return { stdout: "Balance: 200 CCU\n", stderr: "" };
    if (args[0] === "sessions") return { stdout: "pocket-cloud-video\n", stderr: "" };
    if (args[0] === "download") {
      const remotePath = args[3];
      const localPath = args[4];
      if (remotePath.endsWith(".mp4")) {
        fs.writeFileSync(localPath, Buffer.alloc(2048, 7));
      } else if (remotePath.endsWith("results.json")) {
        fs.writeFileSync(localPath, JSON.stringify({ ok: true, gpuName: "NVIDIA L4" }), "utf8");
      }
    }
    return { stdout: "ok\n", stderr: "" };
  };

  let failWorker = false;
  const spawnFn = (_bin, args) => {
    calls.push({ bin: "spawn", args });
    let stdinCaptured = "";
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = {
      write: (d) => { stdinCaptured += String(d || ""); },
      end: () => {
        if (stdinCaptured.includes("worker.py")) {
          child.stdout.emit("data", Buffer.from('PC_PROGRESS {"stage":"generating","clipIndex":1,"clipTotal":1,"clipId":"s01"}\n'));
          if (failWorker) {
            child.stderr.emit("data", Buffer.from("CUDA OOM simulated"));
            child.emit("close", 1);
            return;
          }
          child.stdout.emit("data", Buffer.from('PC_PROGRESS {"stage":"done","clipIndex":1,"clipTotal":1,"clipId":"s01","elapsedSec":4.2}\n'));
        }
        child.emit("close", 0);
      },
    };
    child.kill = () => {};
    return child;
  };

  try {
    const client = createColabClient({
      dataDir: tmp,
      colabBin: "colab",
      pythonBin: "python3",
      authHelperPath: fakeAuthHelper,
      workerScriptPath: fakeWorker,
      execFileFn,
      spawnFn,
    });

    const st = await client.getStatus();
    assert.equal(st.installed, true);
    assert.equal(st.authenticated, true);
    assert.equal(st.version, "0.8.1");
    assert.equal(st.activeSessions[0].name, "pocket-cloud-video");

    const authStart = await client.startAuth();
    assert.match(authStart.authUrl, /accounts\.google\.com/);
    const authFin = await client.completeAuth("4/0A-mock-code");
    assert.equal(authFin.authenticated, true);

    const progress = [];
    const batch = await client.renderBatch({
      assetsDir,
      gpu: "L4",
      engine: "ltx-i2v",
      clips: [{ id: "s01", keyframe: "kf-01.jpg", prompt: "Warm camera push", outputFile: "s01.mp4", durationSec: 5 }],
      onProgress: (ev) => progress.push(ev),
    });
    assert.equal(batch.ok, true);
    assert.equal(batch.renderedCount, 1);
    assert.equal(batch.stopped, true);
    assert.ok(progress.some((p) => p.stage === "generating" && p.clipId === "s01"));
    assert.ok(calls.some((c) => c.args && c.args[0] === "stop"));
    assert.ok(calls.some((c) => c.bin === "spawn" && c.args.includes("--timeout") && c.args.includes("0")));

    // Cached clip skips re-rendering unless force=true
    const cachedRes = await client.renderBatch({
      assetsDir,
      clips: [{ id: "s01", keyframe: "kf-01.jpg", outputFile: "s01.mp4" }],
    });
    assert.equal(cachedRes.skipped, true);
    assert.equal(cachedRes.cachedCount, 1);

    // Guaranteed VM stop even when worker fails
    calls.length = 0;
    failWorker = true;
    await assert.rejects(
      () =>
        client.renderBatch({
          assetsDir,
          force: true,
          clips: [{ id: "s01", keyframe: "kf-01.jpg", outputFile: "s01.mp4" }],
        }),
      /Colab render worker failed/
    );
    assert.ok(calls.some((c) => c.args && c.args[0] === "stop"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("colab-video normalization, asset cache invalidation, auditor closing-loop, and server routes", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-colab-srv-"));
  try {
    const store = createProjectStore({ dataDir: tmp });
    const proj = store.createProject({ id: "colab-demo", title: "Colab GPU Demo", format: "16:9" });
    fs.writeFileSync(path.join(proj.assetsDir, "kf1.jpg"), Buffer.from("kf-v1"));
    fs.writeFileSync(path.join(proj.assetsDir, "clip1.mp4"), Buffer.from("mp4-v1"));

    const sb = store.saveStoryboard("colab-demo", {
      title: "Inside Our First Colab GPU Render",
      format: "16:9",
      styleLock: {
        visualFamily: "colab-ai-video",
        allowedVisualTypes: ["colab-video"],
      },
      scenes: [
        {
          id: "s01-hook",
          chapter: "Hook",
          emotion: "curious",
          narration: "Come see what happens when our workbench phones burst a shot onto a cloud GPU.",
          storyBeat: { intent: "hook", expectedMood: "curious", visualSubject: "workbench phones", keyTerms: ["workbench", "phones", "cloud"] },
          visual: { type: "colab-video", gpu: "L4", engine: "ltx-i2v", keyframe: "kf1.jpg", src: "clip1.mp4", title: "Workbench Phones" },
        },
        {
          id: "s02-outro",
          chapter: "Next",
          emotion: "warm",
          narration: "Grab the code from tech janson at github.com/example/pocket-cloud-public and build along.",
          storyBeat: { intent: "cta", expectedMood: "warm", visualSubject: "github repo", keyTerms: ["github", "code"] },
          visual: {
            type: "colab-video",
            gpu: "L4",
            engine: "ltx-i2v",
            keyframe: "kf1.jpg",
            src: "clip1.mp4",
            prompt: "Cozy workshop monitor showing Pocket Cloud GitHub repo code",
            showOutroStrip: true,
            repoUrl: "https://github.com/example/pocket-cloud-public",
          },
        },
      ],
    });
    assert.equal(sb.scenes[0].visual.type, "colab-video");
    assert.equal(sb.scenes[0].visual.gpu, "L4");

    const h1 = collectHtmlSrcHashes(sb.scenes[0].visual, proj.assetsDir);
    fs.writeFileSync(path.join(proj.assetsDir, "clip1.mp4"), Buffer.from("mp4-v2"));
    const h2 = collectHtmlSrcHashes(sb.scenes[0].visual, proj.assetsDir);
    assert.notEqual(h1["media:clip1.mp4"], h2["media:clip1.mp4"]);

    const audit = auditStoryboard(sb, {
      assetsDir: proj.assetsDir,
      brand: { githubHandle: "example", spokenHandle: "tech janson", repoUrl: "https://github.com/example/pocket-cloud-public" },
    });
    assert.equal(audit.failCount, 0, JSON.stringify(audit.checks));

    let lastBatch = null;
    const mockColabClient = {
      getStatus: async () => ({ ok: true, installed: true, version: "0.8.1", authenticated: true, activeSessions: [] }),
      startAuth: async () => ({ ok: true, authUrl: "https://accounts.google.com/o/oauth2/auth?mock=2" }),
      completeAuth: async (code) => ({ ok: true, authenticated: true, code }),
      stopSession: async () => ({ ok: true }),
      renderBatch: async (opts) => {
        lastBatch = opts;
        return { ok: true, skipped: false, gpu: opts.gpu, engine: opts.engine, renderedCount: opts.clips.length, stopped: true, clips: opts.clips };
      },
    };

    const app = createVideoStudioApp({
      port: 0,
      dataDir: tmp,
      disableMqtt: true,
      colabClient: mockColabClient,
    });
    const started = await app.start();
    try {
      const base = `http://127.0.0.1:${started.port}/video-studio`;
      const stRes = await fetch(`${base}/api/colab/status`).then((r) => r.json());
      assert.equal(stRes.authenticated, true);

      const connRes = await fetch(`${base}/api/colab/connect`, { method: "POST", body: "{}" }).then((r) => r.json());
      assert.match(connRes.authUrl, /accounts\.google\.com/);

      const exRes = await fetch(`${base}/api/colab/exchange-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codeOrUrl: "4/0A-test" }),
      }).then((r) => r.json());
      assert.equal(exRes.authenticated, true);

      const renRes = await fetch(`${base}/api/projects/colab-demo/colab/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gpu: "A100", engine: "wan-i2v", quality: "final" }),
      }).then((r) => r.json());
      assert.equal(renRes.ok, true);
      assert.equal(renRes.gpu, "A100");
      assert.equal(renRes.engine, "wan-i2v");
      assert.equal(lastBatch.clips.length, 2);
      assert.equal(lastBatch.clips[0].width, 1920);
      assert.equal(lastBatch.clips[0].height, 1080);
    } finally {
      await app.stop();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("ltx2-i2v / wan22-i2v Colab dependency stack and nativeAudio extraction in assembler", async () => {
  const { EventEmitter } = require("node:events");
  const { findBin } = require("../lib/voice-client");
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-ltx2-native-"));
  try {
    // 1. Verify ltx2-i2v dependency stack and A100 --high-mem provisioning
    const store = createProjectStore({ dataDir: tmp });
    const proj = store.createProject({ id: "ltx2-native", title: "LTX2 Native Test", format: "16:9" });
    fs.writeFileSync(path.join(proj.assetsDir, "kf-01.jpg"), Buffer.from("fake-jpg"));

    const spawnedInputs = [];
    const execCalls = [];
    const client = createColabClient({
      dataDir: tmp,
      colabBin: "colab",
      pythonBin: "python3",
      authHelperPath: path.join(__dirname, "..", "scripts", "colab-auth-helper.py"),
      workerScriptPath: path.join(__dirname, "..", "scripts", "colab-render-worker.py"),
      execFileFn: async (_bin, args) => {
        execCalls.push(args);
        if (args[0] === "download" && args[3].endsWith(".mp4")) {
          fs.writeFileSync(args[4], Buffer.alloc(2048, 3));
        }
        return { stdout: "ok\n", stderr: "" };
      },
      spawnFn: (_bin, args) => {
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        let buf = "";
        child.stdin = {
          write: (d) => { buf += String(d || ""); },
          end: () => {
            spawnedInputs.push({ args, buf });
            child.emit("close", 0);
          },
        };
        child.kill = () => {};
        return child;
      },
    });

    const batchRes = await client.renderBatch({
      assetsDir: proj.assetsDir,
      gpu: "A100",
      highMem: true,
      engine: "ltx2-i2v",
      clips: [{ id: "s01", keyframe: "kf-01.jpg", prompt: "Shopkeeper speaks", outputFile: "s01.mp4", durationSec: 5 }],
    });
    assert.equal(batchRes.ok, true);
    assert.ok(execCalls.some((a) => a[0] === "new" && a.includes("A100") && a.includes("--high-mem")));
    assert.ok(spawnedInputs.some((s) => s.buf.includes("diffusers>=0.38.0") && s.buf.includes("scipy")));

    // Verify automatic GPU fallback cascade when preferred GPU fails provisioning
    let failFirstNew = true;
    const fbCalls = [];
    const fbEvents = [];
    const fbClient = createColabClient({
      dataDir: tmp,
      colabBin: "colab",
      pythonBin: "python3",
      authHelperPath: path.join(__dirname, "..", "scripts", "colab-auth-helper.py"),
      workerScriptPath: path.join(__dirname, "..", "scripts", "colab-render-worker.py"),
      execFileFn: async (_bin, args) => {
        fbCalls.push(args);
        if (args[0] === "new" && failFirstNew) {
          failFirstNew = false;
          throw new Error("capacity unavailable");
        }
        if (args[0] === "download" && args[3].endsWith(".mp4")) {
          fs.writeFileSync(args[4], Buffer.alloc(2048, 4));
        }
        return { stdout: "ok\n", stderr: "" };
      },
      spawnFn: (_bin, _args) => {
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.stdin = { write: () => {}, end: () => { child.emit("close", 0); } };
        child.kill = () => {};
        return child;
      },
    });
    const fbRes = await fbClient.renderBatch({
      assetsDir: proj.assetsDir,
      gpu: "G4",
      force: true,
      clips: [{ id: "s01", keyframe: "kf-01.jpg", prompt: "Fallback test", outputFile: "s01-fb.mp4", durationSec: 5 }],
      onProgress: (ev) => fbEvents.push(ev),
    });
    assert.equal(fbRes.gpu, "H100");
    assert.ok(fbEvents.some((e) => e.stage === "gpu_fallback" && e.fromGpu === "G4" && e.toGpu === "H100"));

    // 2. Verify nativeAudio clip extraction bypasses TTS and yields voiceMode='native'
    const clipMp4 = path.join(proj.assetsDir, "s01.mp4");
    const ffRes = spawnSync(
      ffmpegBin,
      [
        "-y",
        "-f", "lavfi", "-i", "color=c=#1e293b:s=320x180:r=24:d=1.5",
        "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000:duration=1.5",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", clipMp4,
      ],
      { encoding: "utf8" }
    );
    assert.equal(ffRes.status, 0, ffRes.stderr);

    const sb = store.saveStoryboard("ltx2-native", {
      title: "Pawn Shop Native Test",
      format: "16:9",
      fps: 24,
      scenes: [
        {
          id: "s01-shot",
          chapter: "Shot 1",
          narration: "Best I can do is fifty bucks.",
          useNativeAudio: true,
          visual: {
            type: "colab-video",
            gpu: "H100",
            engine: "ltx2-i2v",
            keyframe: "kf-01.jpg",
            src: "s01.mp4",
            nativeAudio: true,
            prompt: "Shopkeeper says 'Best I can do is fifty bucks.'",
          },
        },
      ],
    });
    assert.equal(sb.scenes[0].useNativeAudio, true);
    assert.equal(sb.scenes[0].visual.nativeAudio, true);

    let synthesizeCalled = 0;
    let alignCalled = 0;
    const mockVoiceClient = {
      probeWavDurationSec: () => 1.5,
      synthesize: async () => {
        synthesizeCalled++;
        throw new Error("TTS synthesize should not be called for nativeAudio scenes");
      },
      alignCaptionsDetailed: async (_buf, text, dur) => {
        alignCalled++;
        return {
          segments: [{ start: 0, end: dur, text }],
          asrText: text,
          asrSegments: [{ start: 0, end: dur, word: text }],
          usedWhisper: true,
        };
      },
    };
    const mockRenderer = {
      renderSceneVisual: async ({ outMp4 }) => {
        fs.mkdirSync(path.dirname(outMp4), { recursive: true });
        fs.copyFileSync(clipMp4, outMp4);
        return outMp4;
      },
      renderThumbnail: async ({ outPng }) => {
        fs.writeFileSync(outPng, Buffer.from("png"));
      },
      renderContactSheet: async ({ outPng }) => {
        fs.writeFileSync(outPng, Buffer.from("png"));
      },
    };
    const assembler = createAssembler({ store, voiceClient: mockVoiceClient, renderer: mockRenderer });
    const build = await assembler.buildProject("ltx2-native", { quality: "draft", skipQa: true });
    assert.equal(synthesizeCalled, 0);
    assert.equal(alignCalled, 1);
    assert.equal(build.timeline[0].voiceMode, "native");
    assert.equal(build.timeline[0].voiceId, "ltx2-native");
    assert.equal(build.timeline[0].pauseAfterSec, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("veo-client submits predictLongRunning with image bytesBase64Encoded, polls LRO, downloads mp4, and redacts API key", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-veo-client-"));
  const origGemKey = process.env.GEMINI_API_KEY;
  const origGoogKey = process.env.GOOGLE_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  try {
    const assetsDir = path.join(tmp, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    const kfPath = path.join(assetsDir, "kf-01.jpg");
    fs.writeFileSync(kfPath, Buffer.from("fake-jpeg-bytes"));

    const calls = [];
    let pollCount = 0;
    const fakeMp4 = Buffer.alloc(4096, 9);
    const mockFetch = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || "GET", headers: init.headers || {}, body: init.body || null });
      if (String(url).includes(":predictLongRunning")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ name: "operations/veo-op-123", done: false }),
        };
      }
      if (String(url).endsWith("/operations/veo-op-123")) {
        pollCount += 1;
        return {
          ok: true,
          status: 200,
          json: async () =>
            pollCount < 2
              ? { name: "operations/veo-op-123", done: false }
              : {
                  name: "operations/veo-op-123",
                  done: true,
                  response: {
                    generateVideoResponse: {
                      generatedSamples: [{ video: { uri: "https://generativelanguage.googleapis.com/v1beta/files/veo-out.mp4" } }],
                    },
                  },
                },
        };
      }
      if (String(url).includes("/files/veo-out.mp4")) {
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => fakeMp4,
        };
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const veo = createVeoClient({ dataDir: tmp, fetchFn: mockFetch });
    const st0 = veo.getStatus();
    assert.equal(st0.configured, false);
    assert.equal(st0.flowUrl, "https://labs.google/flow");

    const saved = veo.saveConfig({ apiKey: "TEST_VEO_API_KEY_1234567890", defaultModel: "veo-3.1-fast-generate-preview" });
    assert.equal(saved.configured, true);
    assert.equal(saved.source, "config");
    assert.equal(saved.keyHint, "TEST...7890");
    assert.equal(saved.defaultModel, "veo-3.1-fast-generate-preview");
    const cfgMode = fs.statSync(path.join(tmp, ".veo-config.json")).mode & 0o777;
    assert.equal(cfgMode, 0o600);

    const events = [];
    const batch = await veo.renderBatch({
      assetsDir,
      model: "veo-3.1-generate-preview",
      resolution: "720p",
      pollIntervalMs: 1,
      clips: [{ id: "s01", keyframe: "kf-01.jpg", prompt: "Pawn shop owner laughs warmly", outputFile: "s01-veo.mp4", durationSec: 6 }],
      onProgress: (ev) => events.push(ev),
    });
    assert.equal(batch.ok, true);
    assert.equal(batch.renderedCount, 1);
    const outPath = path.join(assetsDir, "s01-veo.mp4");
    assert.ok(fs.existsSync(outPath));
    assert.equal(fs.readFileSync(outPath).length, fakeMp4.length);

    const subCall = calls.find((c) => c.url.includes(":predictLongRunning"));
    assert.ok(subCall);
    assert.equal(subCall.headers["x-goog-api-key"], "TEST_VEO_API_KEY_1234567890");
    const payload = JSON.parse(subCall.body);
    assert.equal(payload.instances[0].image.mimeType, "image/jpeg");
    assert.equal(payload.instances[0].image.bytesBase64Encoded, Buffer.from("fake-jpeg-bytes").toString("base64"));
    assert.equal(payload.parameters.durationSeconds, 6);

    const dlCall = calls.find((c) => c.url.includes("/files/veo-out.mp4"));
    assert.ok(dlCall);
    assert.equal(dlCall.headers["x-goog-api-key"], "TEST_VEO_API_KEY_1234567890");
    assert.ok(events.some((e) => e.stage === "polling"));
    assert.ok(events.some((e) => e.stage === "clip_done" && e.clipId === "s01"));
  } finally {
    if (origGemKey !== undefined) process.env.GEMINI_API_KEY = origGemKey;
    if (origGoogKey !== undefined) process.env.GOOGLE_API_KEY = origGoogKey;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("server async Colab/Veo jobs return 202, handle failure cleanly, serve assets, and normalize veo-video", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-async-veo-"));
  const origGemKey = process.env.GEMINI_API_KEY;
  const origGoogKey = process.env.GOOGLE_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  try {
    const store = createProjectStore({ dataDir: tmp });
    const proj = store.createProject({ id: "veo-async-demo", title: "Veo Async Demo", format: "16:9" });
    fs.writeFileSync(path.join(proj.assetsDir, "kf-01.jpg"), Buffer.from("kf-asset-bytes"));

    const sb = store.saveStoryboard("veo-async-demo", {
      title: "Pawn Shop Veo Test",
      format: "16:9",
      scenes: [
        {
          id: "s01-shot",
          chapter: "Shot 1",
          narration: "What do we got here?",
          useNativeAudio: true,
          visual: {
            type: "veo-video",
            model: "veo-3.1-generate-preview",
            keyframe: "kf-01.jpg",
            src: "clip-01.mp4",
            nativeAudio: true,
            prompt: "Shopkeeper examines vintage CRT TV on counter",
            showOutroStrip: true,
          },
        },
        {
          id: "s02-colab",
          chapter: "Shot 2",
          narration: "Let us fire it up.",
          visual: {
            type: "colab-video",
            gpu: "H100",
            engine: "ltx2-i2v",
            keyframe: "kf-01.jpg",
            src: "clip-02.mp4",
            prompt: "Tinkerer smiles",
          },
        },
      ],
    });
    assert.equal(sb.scenes[0].visual.type, "veo-video");

    let failColab = false;
    const mockColabClient = {
      getStatus: async () => ({ ok: true, installed: true, version: "0.8.1", authenticated: true, activeSessions: [] }),
      renderBatch: async ({ onProgress }) => {
        if (onProgress) onProgress({ stage: "provisioning", gpu: "H100" });
        await new Promise((r) => setTimeout(r, 20));
        if (failColab) {
          throw new Error("Simulated Colab 503");
        }
        return { ok: true, skipped: false, gpu: "H100", engine: "ltx2-i2v", renderedCount: 1, cachedCount: 0, clips: [] };
      },
    };

    const app = createVideoStudioApp({
      port: 0,
      dataDir: tmp,
      disableMqtt: true,
      colabClient: mockColabClient,
      veoPollIntervalMs: 1,
      fetchFn: async (url) => {
        if (String(url).includes(":predictLongRunning")) {
          return { ok: true, status: 200, json: async () => ({ name: "operations/v-async-1", done: false }) };
        }
        if (String(url).includes("/operations/v-async-1")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              name: "operations/v-async-1",
              done: true,
              response: { generateVideoResponse: { generatedSamples: [{ video: { bytesBase64Encoded: Buffer.alloc(2048, 5).toString("base64") } }] } },
            }),
          };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      },
    });

    const started = await app.start();
    try {
      const base = `http://127.0.0.1:${started.port}/video-studio`;

      const kfResp = await fetch(`${base}/api/projects/veo-async-demo/assets/kf-01.jpg`);
      assert.equal(kfResp.status, 200);
      assert.equal(await kfResp.text(), "kf-asset-bytes");

      const colabStart = await fetch(`${base}/api/projects/veo-async-demo/colab/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ async: true, gpu: "H100", engine: "ltx2-i2v" }),
      });
      assert.equal(colabStart.status, 202);
      const colabStartBody = await colabStart.json();
      assert.equal(colabStartBody.async, true);
      assert.ok(colabStartBody.jobId);

      let job = null;
      for (let i = 0; i < 30; i++) {
        const jRes = await fetch(`${base}/api/colab/jobs/${colabStartBody.jobId}`).then((r) => r.json());
        if (jRes.job.status !== "running") {
          job = jRes.job;
          break;
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(job.status, "done");

      failColab = true;
      const colabFailStart = await fetch(`${base}/api/projects/veo-async-demo/colab/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ async: true, gpu: "H100" }),
      }).then((r) => r.json());
      let failJob = null;
      for (let i = 0; i < 30; i++) {
        const jRes = await fetch(`${base}/api/colab/jobs/${colabFailStart.jobId}`).then((r) => r.json());
        if (jRes.job.status !== "running") {
          failJob = jRes.job;
          break;
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(failJob.status, "failed");
      assert.match(failJob.error, /Simulated Colab 503/);

      const veoSt0 = await fetch(`${base}/api/veo/status`).then((r) => r.json());
      assert.equal(veoSt0.configured, false);
      const veoCfg = await fetch(`${base}/api/veo/config`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: "TEST_VEO_ASYNC_KEY_999999", defaultModel: "veo-3.1-generate-preview" }),
      }).then((r) => r.json());
      assert.equal(veoCfg.configured, true);

      const veoStart = await fetch(`${base}/api/projects/veo-async-demo/veo/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ async: true, model: "veo-3.1-generate-preview", resolution: "720p" }),
      });
      assert.equal(veoStart.status, 202);
      const veoStartBody = await veoStart.json();
      let veoJob = null;
      for (let i = 0; i < 40; i++) {
        const jRes = await fetch(`${base}/api/veo/jobs/${veoStartBody.jobId}`).then((r) => r.json());
        if (jRes.job.status !== "running") {
          veoJob = jRes.job;
          break;
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(veoJob.status, "done");
      assert.ok(fs.existsSync(path.join(proj.assetsDir, "clip-01.mp4")));
    } finally {
      await app.stop();
    }
  } finally {
    if (origGemKey !== undefined) process.env.GEMINI_API_KEY = origGemKey;
    if (origGoogKey !== undefined) process.env.GOOGLE_API_KEY = origGoogKey;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("veo-client runs gemini-omni-1.2-flash via /v1beta/interactions with image+text and inline/URI output", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-omni-client-"));
  const origGemKey = process.env.GEMINI_API_KEY;
  const origGoogKey = process.env.GOOGLE_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  try {
    const assetsDir = path.join(tmp, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(path.join(assetsDir, "kf-01.jpg"), Buffer.from("omni-kf"));

    const calls = [];
    let pollStep = 0;
    const fakeMp4 = Buffer.alloc(3072, 11);
    const mockFetch = async (url, init = {}) => {
      const u = String(url);
      calls.push({ url: u, method: init.method || "GET", headers: init.headers || {}, body: init.body || null });
      if (u.endsWith("/v1beta/interactions") && (init.method || "GET") === "POST") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: "v1_omni_test", status: "in_progress", model: "gemini-omni-1.2-flash" }),
        };
      }
      if (u.endsWith("/v1beta/interactions/v1_omni_test")) {
        pollStep += 1;
        return {
          ok: true,
          status: 200,
          json: async () =>
            pollStep < 2
              ? { id: "v1_omni_test", status: "in_progress" }
              : {
                  id: "v1_omni_test",
                  status: "completed",
                  steps: [
                    { type: "user_input", content: [] },
                    {
                      type: "model_output",
                      content: [{ type: "video", mime_type: "video/mp4", uri: "https://generativelanguage.googleapis.com/v1beta/files/omni-out.mp4" }],
                    },
                  ],
                },
        };
      }
      if (u.endsWith("/files/omni-out.mp4")) {
        return { ok: true, status: 200, arrayBuffer: async () => fakeMp4 };
      }
      throw new Error(`Unexpected URL: ${u}`);
    };

    const veo = createVeoClient({ dataDir: tmp, fetchFn: mockFetch, pollIntervalMs: 1 });
    veo.saveConfig({ apiKey: "AQ.Ab8RN6TestKey1234567890" });
    const st = veo.getStatus();
    assert.equal(st.defaultModel, "gemini-omni-1.2-flash");
    assert.equal(st.keyHint, "AQ.A...7890");

    const batch = await veo.renderBatch({
      assetsDir,
      resolution: "720p",
      clips: [{ id: "s01", keyframe: "kf-01.jpg", prompt: "Retro shop demo", outputFile: "s01-omni.mp4", durationSec: 5 }],
    });
    assert.equal(batch.ok, true);
    assert.equal(batch.renderedCount, 1);
    assert.equal(fs.readFileSync(path.join(assetsDir, "s01-omni.mp4")).length, fakeMp4.length);

    const submit = calls.find((c) => c.url.endsWith("/v1beta/interactions") && c.method === "POST");
    assert.ok(submit);
    assert.equal(submit.headers["x-goog-api-key"], "AQ.Ab8RN6TestKey1234567890");
    const body = JSON.parse(submit.body);
    assert.equal(body.model, "gemini-omni-1.2-flash");
    assert.equal(body.background, true);
    assert.equal(body.input[0].type, "image");
    assert.equal(body.input[0].mime_type, "image/jpeg");
    assert.equal(body.input[1].text, "Retro shop demo");
    assert.equal(body.response_format.duration, "5s");

    const dl = calls.find((c) => c.url.endsWith("/files/omni-out.mp4"));
    assert.ok(dl);
    assert.equal(dl.headers["x-goog-api-key"], "AQ.Ab8RN6TestKey1234567890");
  } finally {
    if (origGemKey !== undefined) process.env.GEMINI_API_KEY = origGemKey;
    if (origGoogKey !== undefined) process.env.GOOGLE_API_KEY = origGoogKey;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("video-studio /api/youtube/comments and /api/youtube/comments/reply validation and dryRun", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-yt-comments-"));
  const app = createVideoStudioApp({
    port: 0,
    disableMqtt: true,
    dataDir: tmp,
    configPath: path.join(tmp, "video-config.json"),
    oauthPath: path.join(tmp, "youtube-oauth.json"),
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ items: [] }),
      text: async () => "{}",
    }),
  });
  try {
    const info = await app.start();
    const base = `http://127.0.0.1:${info.port}${info.basePath}`;

    const listRes = await fetch(`${base}/api/youtube/comments?unrepliedOnly=1&limit=10`).then((r) => r.json());
    assert.equal(listRes.ok, true);
    assert.equal(listRes.count, 0);
    assert.deepEqual(listRes.items, []);

    const badReq = await fetch(`${base}/api/youtube/comments/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId: "", text: "" }),
    });
    assert.equal(badReq.status, 400);

    const spamReq = await fetch(`${base}/api/youtube/comments/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId: "c123", text: "Check out my channel at https://spam.example.com please subscribe to me!" }),
    });
    assert.equal(spamReq.status, 400);
    const spamBody = await spamReq.json();
    assert.match(spamBody.error, /safety check/i);

    const dryRes = await fetch(`${base}/api/youtube/comments/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        parentId: "c123",
        text: "Thanks so much for watching and sharing that cool observation about tardigrades!",
        dryRun: true,
      }),
    }).then((r) => r.json());
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.parentId, "c123");

    const statsRes = await fetch(`${base}/api/youtube/stats`).then((r) => r.json());
    assert.equal(statsRes.ok, true);
    assert.equal(typeof statsRes.channel.subscribers, "number");
    assert.equal(typeof statsRes.videos.publishedPublic, "number");
    assert.equal(typeof statsRes.studio.totalProjects, "number");
    assert.equal(typeof statsRes.learningGraph.ruleCount, "number");

    const disabledTick = await fetch(`${base}/api/burner/tick`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ allowWhenDisabled: false }),
    }).then((r) => r.json());
    assert.equal(disabledTick.reason, "disabled");
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("veo-client monthly budget ledger tracks spend and enforces BUDGET_EXCEEDED cap", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-veo-budget-"));
  const origGemKey = process.env.GEMINI_API_KEY;
  const origGoogKey = process.env.GOOGLE_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  try {
    const assetsDir = path.join(tmp, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    const fakeMp4 = Buffer.alloc(2048, 3);
    const veo = createVeoClient({
      dataDir: tmp,
      pollIntervalMs: 1,
      fetchFn: async (url, init = {}) => {
        if (String(url).endsWith("/v1beta/interactions") && (init.method || "GET") === "POST") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: "v1_budget_1",
              status: "completed",
              usage: { total_input_tokens: 1000, total_output_tokens: 100000 },
              steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: fakeMp4.toString("base64") }] }],
            }),
          };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      },
    });
    veo.saveConfig({ apiKey: "AQ.Ab8RN6BudgetTestKey123456", monthlyBudgetUsd: 1.0 });
    assert.equal(veo.getStatus().budget.monthlyBudgetUsd, 1.0);
    assert.equal(veo.getStatus().budget.spentUsd, 0);

    // 1000 * 1.50/1M + 100000 * 9.0/1M = $0.9015 spent
    const first = await veo.renderBatch({
      assetsDir,
      resolution: "720p",
      clips: [{ id: "c1", prompt: "First clip", outputFile: "c1.mp4", durationSec: 5 }],
    });
    assert.equal(first.renderedCount, 1);
    assert.equal(first.budget.clipCount, 1);
    assert.ok(first.budget.spentUsd > 0.9 && first.budget.spentUsd < 0.91);

    // Second 5s 720p clip ($0.35 est) pushes $0.9015 + $0.35 > $1.00 cap -> 402 BUDGET_EXCEEDED
    await assert.rejects(
      () =>
        veo.renderBatch({
          assetsDir,
          resolution: "720p",
          clips: [{ id: "c2", prompt: "Second clip", outputFile: "c2.mp4", durationSec: 5 }],
        }),
      (err) => err && err.statusCode === 402 && err.code === "BUDGET_EXCEEDED"
    );
  } finally {
    if (origGemKey !== undefined) process.env.GEMINI_API_KEY = origGemKey;
    if (origGoogKey !== undefined) process.env.GOOGLE_API_KEY = origGoogKey;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("daily-pipeline routes 9:16 Shorts to omni-video within budget and falls back to layered-2d when over cap", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-daily-omni-"));
  try {
    const store = createProjectStore({ dataDir: tmp });
    const cfgPath = path.join(tmp, "video-config.json");
    const agyCalls = [];
    let mockWithinBudget = true;
    const mockVeoClient = {
      getStatus: () => ({ ok: true, configured: true, defaultModel: "gemini-omni-1.2-flash" }),
      getBudgetStatus: () => ({
        month: "2026-12",
        monthlyBudgetUsd: 35,
        spentUsd: mockWithinBudget ? 5 : 34.5,
        remainingUsd: mockWithinBudget ? 30 : 0.5,
        withinBudget: mockWithinBudget,
      }),
    };
    const mockAgy = {
      startDailyResearchVideo: async (opts) => {
        agyCalls.push(opts);
        return { ok: true, runId: `run-${opts.format}-${agyCalls.length}`, agySessionId: "sess-1" };
      },
    };
    const mockFeed = `<?xml version="1.0"?><rss version="2.0"><channel><item><title>Deep sea jellyfish glows neon blue</title><link>https://example.com/jelly-1</link><description>Bioluminescent discovery</description></item></channel></rss>`;
    const daily = createDailyPipeline({
      store,
      voiceClient: { listVoices: async () => ({ cloned: [{ id: "narrator" }] }) },
      agy: mockAgy,
      youtube: { getStatus: () => ({ defaultAccountId: "slopaioftheday" }) },
      veoClient: mockVeoClient,
      videoConfigPath: cfgPath,
      fetchFn: async () => ({ ok: true, status: 200, text: async () => mockFeed, json: async () => ({ hits: [] }) }),
    });

    // 1. Within budget (unpaired, explicit experimental omni-video): 9:16 -> omni-video, 16:9 -> layered-2d
    const r1 = await daily.triggerRun({
      topic: "deep sea biology",
      formats: ["9:16", "16:9"],
      shortVisualEngine: "omni-video",
      allowExperimental: true,
      includeHackerNews: false,
      pairedTrainingLoop: false,
      autoPublish: false,
    });
    assert.equal(r1.run.runs[0].format, "9:16");
    assert.equal(r1.run.runs[0].visualEngine, "omni-video");
    assert.equal(r1.run.runs[1].format, "16:9");
    assert.equal(r1.run.runs[1].visualEngine, "cel-2d");

    // 2. Over budget: 9:16 falls back cleanly to layered-2d with reason
    mockWithinBudget = false;
    const mockFeed2 = `<?xml version="1.0"?><rss version="2.0"><channel><item><title>Giant squid spotted near canyon</title><link>https://example.com/squid-2</link><description>Rare sighting</description></item></channel></rss>`;
    const daily2 = createDailyPipeline({
      store,
      voiceClient: { listVoices: async () => ({ cloned: [{ id: "narrator" }] }) },
      agy: mockAgy,
      youtube: { getStatus: () => ({ defaultAccountId: "slopaioftheday" }) },
      veoClient: mockVeoClient,
      videoConfigPath: cfgPath,
      fetchFn: async () => ({ ok: true, status: 200, text: async () => mockFeed2, json: async () => ({ hits: [] }) }),
    });
    const r2 = await daily2.triggerRun({
      topic: "deep sea biology",
      formats: ["9:16"],
      shortVisualEngine: "omni-video",
      allowExperimental: true,
      includeHackerNews: false,
      autoPublish: false,
    });
    assert.equal(r2.run.runs[0].visualEngine, "layered-2d");
    assert.match(r2.run.runs[0].visualFallbackReason, /budget cap/i);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("consistency-auditor skips 2D shake/spike false positives on veo-video scenes", () => {
  const { auditBuild } = require("../lib/consistency-auditor");
  const { findBin } = require("../lib/voice-client");
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-audit-omni-"));
  try {
    const buildsDir = path.join(tmp, "builds");
    const v1Dir = path.join(buildsDir, "v1");
    const assetsDir = path.join(tmp, "assets");
    fs.mkdirSync(v1Dir, { recursive: true });
    fs.mkdirSync(assetsDir, { recursive: true });
    const vidPath = path.join(v1Dir, "video.mp4");
    const r1 = spawnSync(
      ffmpegBin,
      [
        "-y",
        "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24:duration=2",
        "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000:duration=2",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", vidPath,
      ],
      { encoding: "utf8" }
    );
    assert.equal(r1.status, 0, r1.stderr);
    const timeline = [
      {
        sceneId: "s01-omni",
        visualType: "veo-video",
        startSec: 0,
        endSec: 2,
        durationSec: 2,
        speechDurSec: 2,
        voiceMode: "native",
      },
    ];
    fs.writeFileSync(path.join(v1Dir, "build.json"), JSON.stringify({ revision: "v1", durationSec: 2, timeline }), "utf8");

    const report = auditBuild({
      project: {
        id: "omni-audit-check",
        title: "Omni Audit Check",
        assetsDir,
        buildsDir,
        latestBuild: { revision: "v1" },
        storyboard: {
          title: "Omni Audit Check",
          format: "9:16",
          scenes: [
            {
              id: "s01-omni",
              narration: "A quick look at deep sea creatures glowing brightly.",
              visual: { type: "veo-video", model: "gemini-omni-1.2-flash", src: "c1.mp4", nativeAudio: true },
            },
          ],
        },
      },
      revision: "v1",
    });
    const jitterFails = (report.checks || []).filter((c) => c.id.startsWith("vis-motion-jitter-") && c.severity === "fail");
    assert.equal(jitterFails.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("daily-pipeline pairedTrainingLoop supports both dual-upload (default) and private challenger modes with dailyExperiment", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-paired-loop-"));
  try {
    const store = createProjectStore({ dataDir: tmp });
    const cfgPath = path.join(tmp, "video-config.json");
    const agyCalls = [];
    let feedSeq = 0;
    const mockExperiment = {
      id: "exp-two-chunk-cap-sharpness",
      title: "2-Chunk Cap Sharpness Guard",
      targetMetric: "edgeDensity",
      hypothesis: "Cap ltx-i2v to <=2 chunks.",
      params: { maxChunks: 2 },
      promptDirectives: ["Keep <=2 chunks per scene."],
    };
    const daily = createDailyPipeline({
      store,
      voiceClient: { listVoices: async () => ({ cloned: [{ id: "narrator" }] }) },
      agy: {
        startDailyResearchVideo: async (opts) => {
          agyCalls.push(opts);
          return { ok: true, runId: `run-${agyCalls.length}`, agySessionId: `sess-${agyCalls.length}` };
        },
      },
      youtube: { getStatus: () => ({ defaultAccountId: "slopaioftheday" }) },
      shortsBenchmark: {
        pickNextDailyExperiment: () => mockExperiment,
      },
      veoClient: {
        getStatus: () => ({ ok: true, configured: true, defaultModel: "gemini-omni-1.2-flash" }),
        getBudgetStatus: () => ({ month: "2026-12", monthlyBudgetUsd: 35, spentUsd: 2, remainingUsd: 33, withinBudget: true }),
      },
      videoConfigPath: cfgPath,
      fetchFn: async () => {
        feedSeq += 1;
        const xml = `<?xml version="1.0"?><rss version="2.0"><channel><item><title>Deep sea creature ${feedSeq}</title><link>https://example.com/creature-${feedSeq}</link><description>Unusual deep sea biology</description></item></channel></rss>`;
        return { ok: true, status: 200, text: async () => xml, json: async () => ({ hits: [] }) };
      },
    });

    // Mode 1: Private challenger (default publishChallenger: false, explicit experimental opt-in)
    const privRes = await daily.triggerRun({
      topic: "deep sea biology",
      formats: ["9:16"],
      shortVisualEngine: "omni-video",
      allowExperimental: true,
      includeHackerNews: false,
      pairedTrainingLoop: true,
      autoPublish: true,
      privacyStatus: "public",
      allowPublic: true,
    });
    assert.equal(privRes.run.runs.length, 2);
    assert.equal(agyCalls[0].autoPublish, true);
    assert.equal(agyCalls[0].burnInCaptions, true);
    assert.equal(agyCalls[1].autoPublish, false);
    assert.equal(agyCalls[1].privacyStatus, "private");
    assert.equal(agyCalls[1].isTrainingChallenger, true);
    assert.equal(agyCalls[1].pairedOmniProjectId, privRes.run.runs[0].projectId);
    assert.equal(agyCalls[1].dailyExperiment.id, mockExperiment.id);

    // Mode 2: Dual-upload challenger (opt-in publishChallenger: true, explicit experimental opt-in)
    const dualRes = await daily.triggerRun({
      topic: "goblin shark anatomy",
      formats: ["9:16"],
      shortVisualEngine: "omni-video",
      allowExperimental: true,
      includeHackerNews: false,
      pairedTrainingLoop: true,
      publishChallenger: true,
      autoPublish: true,
      privacyStatus: "public",
      allowPublic: true,
    });
    assert.equal(dualRes.run.runs.length, 2);
    const [gold, challenger] = dualRes.run.runs;
    assert.equal(gold.role, "omni-gold");
    assert.equal(challenger.role, "local-challenger");
    assert.equal(challenger.publishChallenger, true);
    assert.equal(challenger.privacyStatus, "public");
    assert.match(challenger.title, /^\[Local GPU AI\]/);
    assert.equal(challenger.experiment.id, mockExperiment.id);
    assert.equal(agyCalls[2].burnInCaptions, true);
    assert.equal(agyCalls[3].autoPublish, true);
    assert.equal(agyCalls[3].privacyStatus, "public");
    assert.equal(agyCalls[3].allowPublic, true);
    assert.equal(agyCalls[3].dailyExperiment.id, mockExperiment.id);

    const savedChallengerProj = store.getProject(challenger.projectId);
    assert.equal(savedChallengerProj.storyboard.captions.burnIn, true);
    assert.equal(savedChallengerProj.storyboard.captions.style, "shorts-pop");
    const longProj = store.createProject({ id: "long-cap-check", title: "Long Cap", format: "16:9" });
    assert.equal(longProj.storyboard.captions.burnIn, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("shorts-benchmark runPairedDuel compares two builds, calls vision judge, writes compare sheet, and records critique rules", async () => {
  const { createShortsBenchmark } = require("../lib/shorts-benchmark");
  const { findBin } = require("../lib/voice-client");
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-duel-bench-"));
  try {
    const store = createProjectStore({ dataDir: tmp });
    const omni = store.createProject({ id: "omni-gold-test", title: "Omni Gold Test", format: "9:16" });
    const local = store.createProject({ id: "local-slop-test", title: "Local Slop Test", format: "9:16" });

    for (const [proj, src] of [
      [omni, "testsrc=size=180x320:rate=24:duration=2"],
      [local, "color=c=#1e293b:size=180x320:rate=24:duration=2"],
    ]) {
      const bDir = path.join(proj.buildsDir, "v1");
      fs.mkdirSync(bDir, { recursive: true });
      const vid = path.join(bDir, "video.mp4");
      const ff = spawnSync(
        ffmpegBin,
        ["-y", "-f", "lavfi", "-i", src, "-f", "lavfi", "-i", "sine=frequency=300:sample_rate=48000:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", vid],
        { encoding: "utf8" }
      );
      assert.equal(ff.status, 0, ff.stderr);
      fs.writeFileSync(path.join(bDir, "build.json"), JSON.stringify({ revision: "v1", durationSec: 2, timeline: [] }), "utf8");
      store.updateMeta(proj.id, { latestBuild: { revision: "v1", durationSec: 2 } });
    }

    let judgeCalled = false;
    const mockFetch = async (url, init = {}) => {
      if (String(url).includes(":generateContent")) {
        judgeCalled = true;
        assert.match(String(url), /\/models\/gemini-4-/);
        assert.ok(!/flash/i.test(String(url)), "Must never use legacy Gemini Flash for duel judge");
        const body = JSON.parse(init.body || "{}");
        const imageParts = body.contents[0].parts.filter((p) => p.inline_data);
        assert.equal(imageParts.length, 1, "Should send 1 compact duel-compare-sheet.png payload");
        assert.equal(imageParts[0].inline_data.mime_type, "image/png");
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        omniScore: 74,
                        localScore: 8,
                        omniSubScores: { visualRealismAndDepth: 20, organicNonRigidMotion: 18, literalScriptDemonstration: 18, shotDiversityAndCinematography: 18 },
                        localSubScores: { visualRealismAndDepth: 3, organicNonRigidMotion: 1, literalScriptDemonstration: 2, shotDiversityAndCinematography: 2 },
                        scoreGap: 66,
                        verdictSummary: "Local challenger slides a flat PNG cutout over one static background with zero organic motion.",
                        perSceneGaps: [{ sceneIndex: 1, narration: "Hook", whatOmniShows: "3D macro fish", whatLocalShows: "Flat cutout", whyLocalFails: "No depth or angle shift" }],
                        engineeringFixes: ["Replace single-plate PNG slide with chunked video generation or multi-angle keyframes"],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        };
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const bench = createShortsBenchmark({
      store,
      benchmarksDir: path.join(tmp, "benchmarks"),
      veoClient: { getApiKey: () => "AQ.mock-judge-key" },
      fetchFn: mockFetch,
    });
    const out = await bench.runPairedDuel({ omniProjectId: omni.id, localProjectId: local.id, autoRecordCritique: true });
    assert.equal(out.ok, true);
    assert.equal(judgeCalled, true);
    assert.equal(out.duel.scoringMode, "gemini-4-helium-vision-judge");
    assert.equal(out.duel.omniAbsoluteScore, 74);
    assert.equal(out.duel.localAbsoluteScore, 8);
    assert.equal(out.duel.competitivenessScore, 11);
    assert.equal(out.duel.visionJudge.perSceneGaps.length, 1);
    assert.equal(out.recordedCritique, true);
    assert.ok(fs.existsSync(out.duel.compareSheetPath));
    assert.ok(fs.existsSync(out.duel.reportPath));
    assert.ok(out.duel.gaps.length >= 1);
    assert.ok(bench.listDuels(5).length === 1);
    const rules = bench.getActiveRules();
    assert.ok(Array.isArray(rules.promptDirectives) && rules.promptDirectives.some((d) => /Vision Judge/i.test(d)));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("shorts-benchmark offline rigid-cutout scoring penalizes reused plates and recordDuelVerdict updates rules", async () => {
  const { createShortsBenchmark } = require("../lib/shorts-benchmark");
  const { findBin } = require("../lib/voice-client");
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-duel-cutout-"));
  try {
    const store = createProjectStore({ dataDir: tmp });
    const omni = store.createProject({ id: "omni-cutout-test", title: "Omni Gold Cutout Test", format: "9:16" });
    const local = store.createProject({ id: "local-cutout-test", title: "Local Rigid Cutout Test", format: "9:16" });

    for (const [proj, src] of [
      [omni, "testsrc=size=180x320:rate=24:duration=2"],
      [local, "color=c=#1e293b:size=180x320:rate=24:duration=2"],
    ]) {
      const bDir = path.join(proj.buildsDir, "v1");
      fs.mkdirSync(bDir, { recursive: true });
      const vid = path.join(bDir, "video.mp4");
      const ff = spawnSync(
        ffmpegBin,
        ["-y", "-f", "lavfi", "-i", src, "-f", "lavfi", "-i", "sine=frequency=300:sample_rate=48000:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", vid],
        { encoding: "utf8" }
      );
      assert.equal(ff.status, 0, ff.stderr);
      fs.writeFileSync(path.join(bDir, "build.json"), JSON.stringify({ revision: "v1", durationSec: 2, timeline: [] }), "utf8");
      store.updateMeta(proj.id, { latestBuild: { revision: "v1", durationSec: 2 } });
    }

    // Write 4 motion-html scenes all reusing 1 bg-abyss.jpg and 1 fish.png
    const scenes = [];
    for (let i = 1; i <= 4; i++) {
      const htmlName = `scene${i}.html`;
      fs.writeFileSync(
        path.join(local.assetsDir, htmlName),
        `<html><body><img src="/assets/bg-abyss.jpg" /><img src="/assets/fish.png" /></body></html>`,
        "utf8"
      );
      scenes.push({
        id: `s0${i}`,
        narration: `Scene ${i} narration`,
        visual: { type: "motion-html", template: "custom", htmlSrc: htmlName },
      });
    }
    store.saveStoryboard(local.id, { version: 1, title: local.title, format: "9:16", scenes });

    const bench = createShortsBenchmark({
      store,
      benchmarksDir: path.join(tmp, "benchmarks"),
      veoClient: { getApiKey: () => "" },
    });
    const out = await bench.runPairedDuel({
      omniProjectId: omni.id,
      localProjectId: local.id,
      useVisionJudge: false,
      autoRecordCritique: false,
    });
    assert.equal(out.ok, true);
    assert.equal(out.duel.assetAudit.rigidCutoutDetected, true);
    assert.equal(out.duel.assetAudit.uniqueBackgrounds, 1);
    assert.equal(out.duel.assetAudit.uniqueSprites, 1);
    assert.equal(out.duel.cutoutMultiplier, 0.25);
    assert.ok(out.duel.structuralCompetitiveness <= 20, `Expected <=20, got ${out.duel.structuralCompetitiveness}`);
    assert.ok(out.duel.gaps.some((g) => g.metric === "rigidCutoutReuse"));

    const verdictRes = bench.recordDuelVerdict({
      duelId: out.duel.id,
      omniScore: 74,
      localScore: 7,
      verdictSummary: "Rigid 2D cutout vs photoreal 3D",
      engineeringFixes: ["Switch to chunked local I2V on game-host-1"],
    });
    assert.equal(verdictRes.ok, true);
    assert.equal(verdictRes.duel.scoringMode, "agy-multimodal-director-vision-judge");
    assert.equal(verdictRes.duel.omniAbsoluteScore, 74);
    assert.equal(verdictRes.duel.localAbsoluteScore, 7);
    assert.equal(verdictRes.duel.competitivenessScore, 9);
    assert.equal(verdictRes.recordedCritique, true);
    const rules = bench.getActiveRules();
    assert.ok(
      Array.isArray(rules.promptDirectives) &&
        rules.promptDirectives.some((d) => /Switch to chunked local I2V on game-host-1/i.test(d))
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("createLocalVideoClient submits chunked I2V jobs, polls to completion, downloads mp4, and caches batches", async () => {
  const { createLocalVideoClient } = require("../lib/local-video-client");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-lv-client-"));
  try {
    const kfPath = path.join(tmp, "kf.jpg");
    fs.writeFileSync(kfPath, Buffer.from("fake-jpeg-bytes"));
    const mp4Buf = Buffer.alloc(2048, 0x2a);
    let pollCount = 0;
    let submitCount = 0;

    const mockFetch = async (url, init = {}) => {
      const u = String(url);
      if (u.endsWith("/health")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, gpu: "NVIDIA GeForce GTX 1070", computeCap: "6.1", engines: ["ltx-i2v", "wan-t2v"] }),
        };
      }
      if (u.endsWith("/api/jobs") && init.method === "POST") {
        submitCount += 1;
        const body = JSON.parse(init.body || "{}");
        assert.equal(body.engine, "ltx-i2v");
        assert.equal(body.max_chunks, 2);
        assert.equal(body.target_fps, 24);
        assert.equal(body.super_res, "realesrgan-x2");
        assert.ok(body.image_b64 && body.image_b64.length > 0);
        return {
          ok: true,
          status: 202,
          json: async () => ({ ok: true, jobId: "lv-test-1", job: { id: "lv-test-1", status: "queued" } }),
        };
      }
      if (u.endsWith("/api/jobs/lv-test-1")) {
        pollCount += 1;
        if (pollCount === 1) throw new TypeError("fetch failed");
        const st = pollCount >= 3 ? "completed" : "running";
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            job: {
              id: "lv-test-1",
              status: st,
              progressPct: st === "completed" ? 100 : 50,
              chunkIndex: 1,
              totalChunks: 2,
              metrics: st === "completed" ? { meanLuma: 48.2, peakVramMB: 4100 } : null,
            },
          }),
        };
      }
      if (u.endsWith("/api/jobs/lv-test-1/video.mp4")) {
        return { ok: true, status: 200, arrayBuffer: async () => mp4Buf };
      }
      if (u.endsWith("/api/unload")) {
        return { ok: true, status: 200, json: async () => ({ ok: true, unloaded: true }) };
      }
      throw new Error(`Unexpected local-video fetch: ${u}`);
    };

    const client = createLocalVideoClient({ baseUrl: "http://127.0.0.1:8883", fetchFn: mockFetch, pollIntervalMs: 10 });
    const st = await client.getStatus();
    assert.equal(st.ok, true);
    assert.equal(st.gpu, "NVIDIA GeForce GTX 1070");

    const assetsDir = path.join(tmp, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.copyFileSync(kfPath, path.join(assetsDir, "kf-01.jpg"));
    const progressEvents = [];
    const batch1 = await client.renderBatch({
      assetsDir,
      clips: [{ id: "s01", keyframe: "kf-01.jpg", prompt: "Barreleye swimming slowly", outputFile: "clip-01.mp4", durationSec: 4, fps: 16, targetFps: 24, superRes: "realesrgan-x2" }],
      onProgress: (ev) => progressEvents.push(ev),
    });
    assert.equal(batch1.ok, true);
    assert.equal(batch1.renderedCount, 1);
    assert.equal(batch1.cachedCount, 0);
    assert.equal(submitCount, 1);
    assert.ok(fs.existsSync(path.join(assetsDir, "clip-01.mp4")));
    assert.ok(progressEvents.some((e) => e.stage === "completed"));

    const batch2 = await client.renderBatch({
      assetsDir,
      clips: [{ id: "s01", keyframe: "kf-01.jpg", prompt: "Barreleye swimming slowly", outputFile: "clip-01.mp4", durationSec: 4 }],
    });
    assert.equal(batch2.renderedCount, 0);
    assert.equal(batch2.cachedCount, 1);
    assert.equal(submitCount, 1);

    const ul = await client.unload();
    assert.equal(ul.ok, true);
    assert.equal(ul.unloaded, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("local-video visual type normalizes in project-store, hashes assets, exempts 2D jitter, and exposes async server routes", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-lv-wire-"));
  try {
    const store = createProjectStore({ dataDir: tmp });
    const proj = store.createProject({ id: "lv-wire-proj", title: "Local Video Wire Test", format: "9:16" });
    fs.writeFileSync(path.join(proj.assetsDir, "kf-01.jpg"), "kf-v1", "utf8");
    fs.writeFileSync(path.join(proj.assetsDir, "clip-01.mp4"), Buffer.alloc(2048, 1));
    const sb = store.saveStoryboard(proj.id, {
      version: 1,
      title: proj.title,
      format: "9:16",
      scenes: [
        {
          id: "s01-lv",
          narration: "Testing local chunked video generation on gpu-host-1.",
          visual: {
            type: "local-video",
            engine: "ltx-i2v",
            keyframe: "kf-01.jpg",
            src: "clip-01.mp4",
            prompt: "Deep sea fish drifting",
            chunkSec: 2.0,
            steps: 18,
            guidanceScale: 3.5,
          },
        },
      ],
    });
    assert.equal(sb.scenes[0].visual.type, "local-video");
    assert.equal(sb.scenes[0].visual.engine, "ltx-i2v");
    assert.equal(sb.scenes[0].visual.chunkSec, 2);
    assert.equal(sb.scenes[0].visual.steps, 18);

    const hashes1 = collectHtmlSrcHashes(sb.scenes[0].visual, proj.assetsDir);
    assert.ok(hashes1["kf:kf-01.jpg"]);
    assert.ok(hashes1["media:clip-01.mp4"]);
    fs.writeFileSync(path.join(proj.assetsDir, "kf-01.jpg"), "kf-v2", "utf8");
    const hashes2 = collectHtmlSrcHashes(sb.scenes[0].visual, proj.assetsDir);
    assert.notEqual(hashes2["kf:kf-01.jpg"], hashes1["kf:kf-01.jpg"]);

    const mockLvClient = {
      getStatus: async () => ({ ok: true, configured: true, gpu: "GTX 1070", url: "http://127.0.0.1:8883" }),
      unload: async () => ({ ok: true, unloaded: true }),
      renderBatch: async ({ clips }) => ({ ok: true, renderedCount: clips.length, cachedCount: 0, clips }),
    };
    const app = createVideoStudioApp({
      dataDir: tmp,
      disableMqtt: true,
      localVideoClient: mockLvClient,
    });
    const port = await new Promise((resolve) => {
      app.server.listen(0, "127.0.0.1", () => resolve(app.server.address().port));
    });
    const base = `http://127.0.0.1:${port}/video-studio`;
    try {
      const stRes = await fetch(`${base}/api/local-video/status`);
      assert.equal(stRes.status, 200);
      const stJson = await stRes.json();
      assert.equal(stJson.ok, true);
      assert.equal(stJson.gpu, "GTX 1070");

      const rRes = await fetch(`${base}/api/projects/${proj.id}/local-video/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ async: true }),
      });
      assert.equal(rRes.status, 202);
      const rJson = await rRes.json();
      assert.equal(rJson.ok, true);
      assert.equal(rJson.async, true);
      assert.ok(rJson.jobId);
    } finally {
      app.server.close();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("pickNextDailyExperiment selects gap-targeted experiments and rotates away from recently tested IDs", () => {
  const { pickNextDailyExperiment, DAILY_EXPERIMENT_CATALOG } = require("../lib/shorts-benchmark");
  assert.ok(DAILY_EXPERIMENT_CATALOG.length >= 6);

  const first = pickNextDailyExperiment([
    { gaps: [{ metric: "edgeDensity" }] },
  ]);
  assert.equal(first.targetMetric, "edgeDensity");

  const second = pickNextDailyExperiment([
    { experiment: { id: first.id }, gaps: [{ metric: "edgeDensity" }] },
  ]);
  assert.notEqual(second.id, first.id);
  assert.equal(second.targetMetric, "edgeDensity");

  const third = pickNextDailyExperiment([
    { experiment: { id: second.id }, gaps: [{ metric: "motion" }] },
    { experiment: { id: first.id }, gaps: [{ metric: "edgeDensity" }] },
  ]);
  assert.equal(third.targetMetric, "motion");
});

test("youtube publisher persists granted scope and exposes hasAnalyticsScope", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-yt-scope-"));
  const oauthPath = path.join(tmp, "oauth.json");
  const tokenJson = path.join(tmp, "waymark-oauth-token.json");
  fs.writeFileSync(tokenJson, JSON.stringify({ client_id: "cid", client_secret: "csec" }));

  const mockFetch = async (url) => {
    const s = String(url);
    if (s.startsWith("https://oauth2.googleapis.com/token")) {
      return {
        ok: true,
        async json() {
          return {
            access_token: "acc-1",
            refresh_token: "ref-1",
            expires_in: 3600,
            scope: "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly",
          };
        },
      };
    }
    if (s.includes("youtube/v3/channels")) {
      return {
        ok: true,
        async json() {
          return { items: [{ id: "UC_SCOPE_1", snippet: { title: "Scope Channel" } }] };
        },
      };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  };

  const pub = createYouTubePublisher({ oauthPath, discoveryPaths: [tokenJson], fetchFn: mockFetch });
  try {
    const flow = await pub.startOAuthConnect({ redirectUri: "http://127.0.0.1:0/auth/callback" });
    flow.waitForCallback.catch(() => {});
    const state = new URL(flow.authUrl).searchParams.get("state");
    await pub.completeManualOAuth({
      codeOrUrl: `http://127.0.0.1:0/auth/callback?state=${encodeURIComponent(state)}&code=abc`,
    });
    const status = pub.getStatus();
    assert.match(status.scope, /yt-analytics\.readonly/);
    assert.equal(status.hasAnalyticsScope, true);
  } finally {
    pub.closeActiveFlow();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("fetchChannelAnalytics enriches per-video rows with dailyRows, trafficSources, and channelTotals", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-yt-analytics-"));
  const oauthPath = path.join(tmp, "oauth.json");
  fs.writeFileSync(oauthPath, JSON.stringify({
    version: 2,
    defaultAccountId: "slop",
    accounts: {
      slop: {
        id: "slop",
        clientId: "cid",
        clientSecret: "csec",
        refreshToken: "ref",
        accessToken: "acc",
        expiryDate: Date.now() + 600000,
      },
    },
  }));

  const seenUrls = [];
  const mockFetch = async (url) => {
    const s = String(url);
    seenUrls.push(s);
    if (s.startsWith("https://oauth2.googleapis.com/token")) {
      return { ok: true, async json() { return { access_token: "acc-fresh", expires_in: 3600 }; } };
    }
    if (s.includes("youtubeanalytics.googleapis.com/v2/reports")) {
      const u = new URL(s);
      const dims = u.searchParams.get("dimensions");
      if (dims === "video") {
        assert.match(u.searchParams.get("metrics"), /subscribersLost/);
        assert.match(u.searchParams.get("metrics"), /shares/);
        return {
          ok: true,
          async json() {
            return {
              columnHeaders: [
                { name: "video" },
                { name: "views" },
                { name: "estimatedMinutesWatched" },
                { name: "averageViewDuration" },
                { name: "averageViewPercentage" },
                { name: "subscribersGained" },
                { name: "subscribersLost" },
                { name: "likes" },
                { name: "comments" },
                { name: "shares" },
              ],
              rows: [
                ["vid1", 500, 12.5, 22, 85.2, 3, 1, 10, 2, 4],
                ["vid2", 200, 4.1, 18, 65.0, 1, 0, 5, 1, 1],
              ],
            };
          },
        };
      }
      if (dims === "day") {
        return {
          ok: true,
          async json() {
            return {
              columnHeaders: [
                { name: "day" },
                { name: "views" },
                { name: "estimatedMinutesWatched" },
                { name: "averageViewDuration" },
                { name: "averageViewPercentage" },
                { name: "subscribersGained" },
                { name: "subscribersLost" },
                { name: "likes" },
                { name: "comments" },
                { name: "shares" },
              ],
              rows: [
                ["2026-12-19", 300, 7.2, 20, 75, 1, 0, 6, 1, 2],
                ["2026-12-20", 400, 9.4, 21, 80, 3, 1, 9, 2, 3],
              ],
            };
          },
        };
      }
      if (dims === "insightTrafficSourceType") {
        // Simulate non-fatal failure on one supplementary query
        return { ok: false, status: 500, async json() { return { error: { message: "boom" } }; } };
      }
    }
    return { ok: false, status: 404, async json() { return {}; } };
  };

  const pub = createYouTubePublisher({ oauthPath, fetchFn: mockFetch });
  try {
    const res = await pub.fetchChannelAnalytics({ accountId: "slop" });
    assert.equal(res.ok, true);
    assert.equal(res.rows.length, 2);
    assert.equal(res.byVideoId.vid1.subscribersLost, 1);
    assert.equal(res.byVideoId.vid1.shares, 4);
    assert.equal(res.dailyRows.length, 2);
    assert.deepEqual(res.trafficSources, []);
    assert.deepEqual(res.channelTotals, {
      views: 700,
      estimatedMinutesWatched: 16.6,
      subscribersGained: 4,
      subscribersLost: 1,
      netSubscribers: 3,
      likes: 15,
      comments: 3,
      shares: 5,
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("fetchVideoRetention and GET /api/youtube/retention validate videoId and return points", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-yt-retention-"));
  const oauthPath = path.join(tmp, "oauth.json");
  fs.writeFileSync(oauthPath, JSON.stringify({
    version: 2,
    defaultAccountId: "slop",
    accounts: {
      slop: {
        id: "slop",
        clientId: "cid",
        clientSecret: "csec",
        refreshToken: "ref",
        accessToken: "acc",
        expiryDate: Date.now() + 600000,
      },
    },
  }));

  const mockFetch = async (url) => {
    const s = String(url);
    if (s.startsWith("https://oauth2.googleapis.com/token")) {
      return { ok: true, async json() { return { access_token: "acc-fresh", expires_in: 3600 }; } };
    }
    if (s.includes("youtubeanalytics.googleapis.com/v2/reports")) {
      const u = new URL(s);
      assert.equal(u.searchParams.get("dimensions"), "elapsedVideoTimeRatio");
      assert.equal(u.searchParams.get("metrics"), "audienceWatchRatio,relativeRetentionPerformance");
      assert.equal(u.searchParams.get("filters"), "video==AHTGyGCe5a0");
      return {
        ok: true,
        async json() {
          return {
            columnHeaders: [
              { name: "elapsedVideoTimeRatio" },
              { name: "audienceWatchRatio" },
              { name: "relativeRetentionPerformance" },
            ],
            rows: [
              [0.0, 1.0, 0.5],
              [0.5, 0.72, 0.64],
              [1.0, 0.45, 0.58],
            ],
          };
        },
      };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  };

  const pub = createYouTubePublisher({ oauthPath, fetchFn: mockFetch });
  const app = createVideoStudioApp({
    port: 0,
    disableMqtt: true,
    dataDir: tmp,
    configPath: path.join(tmp, "video-config.json"),
    oauthPath,
    youtube: pub,
  });
  try {
    const missing = await pub.fetchVideoRetention({});
    assert.equal(missing.ok, false);
    assert.match(missing.error, /videoId/i);
    assert.deepEqual(missing.points, []);

    const info = await app.start();
    const base = `http://127.0.0.1:${info.port}${info.basePath}`;

    const bad = await fetch(`${base}/api/youtube/retention`);
    assert.equal(bad.status, 400);

    const okRes = await fetch(`${base}/api/youtube/retention?videoId=AHTGyGCe5a0`);
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.ok, true);
    assert.equal(body.videoId, "AHTGyGCe5a0");
    assert.equal(body.points.length, 3);
    assert.deepEqual(body.points[1], {
      elapsedVideoTimeRatio: 0.5,
      audienceWatchRatio: 0.72,
      relativeRetentionPerformance: 0.64,
    });
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("veo-client renderBatch falls back from gemini-omni-1.2-flash to 1.1-flash on HTTP 429 and remembers rate-limited model", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-veo-fallback-"));
  const origGemKey = process.env.GEMINI_API_KEY;
  const origGoogKey = process.env.GOOGLE_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  try {
    const assetsDir = path.join(tmp, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    const fakeMp4 = Buffer.alloc(2048, 5);
    const requestedModels = [];
    const events = [];
    const veo = createVeoClient({
      dataDir: tmp,
      pollIntervalMs: 1,
      fetchFn: async (url, init = {}) => {
        if (String(url).endsWith("/v1beta/interactions") && (init.method || "GET") === "POST") {
          const payload = JSON.parse(init.body);
          requestedModels.push(payload.model);
          if (payload.model === "gemini-omni-1.2-flash") {
            return {
              ok: false,
              status: 429,
              text: async () =>
                JSON.stringify({
                  error: { message: "Rate limit exceeded for model gemini-omni-1.2-flash (limit: 40 requests per day on Tier 1)." },
                }),
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: `v1_fb_${requestedModels.length}`,
              status: "completed",
              steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: fakeMp4.toString("base64") }] }],
            }),
          };
        }
        throw new Error(`Unexpected fetch: ${url}`);
      },
    });
    veo.saveConfig({ apiKey: "AQ.Ab8RN6FallbackTestKey123456", monthlyBudgetUsd: 35 });

    const res = await veo.renderBatch({
      assetsDir,
      resolution: "720p",
      clips: [
        { id: "c1", prompt: "Clip 1", outputFile: "c1.mp4", durationSec: 4, model: "gemini-omni-1.2-flash" },
        { id: "c2", prompt: "Clip 2", outputFile: "c2.mp4", durationSec: 4, model: "gemini-omni-1.2-flash" },
      ],
      onProgress: (ev) => events.push(ev),
    });

    assert.equal(res.renderedCount, 2);
    assert.deepEqual(requestedModels, ["gemini-omni-1.2-flash", "gemini-omni-1.1-flash", "gemini-omni-1.1-flash"]);
    assert.equal(res.clips[0].model, "gemini-omni-1.1-flash");
    assert.equal(res.clips[1].model, "gemini-omni-1.1-flash");
    const fbEv = events.find((e) => e.stage === "model_fallback");
    assert.ok(fbEv, "expected model_fallback progress event");
    assert.equal(fbEv.fromModel, "gemini-omni-1.2-flash");
    assert.equal(fbEv.toModel, "gemini-omni-1.1-flash");
  } finally {
    if (origGemKey !== undefined) process.env.GEMINI_API_KEY = origGemKey;
    if (origGoogKey !== undefined) process.env.GOOGLE_API_KEY = origGoogKey;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("algorithm-first idea scoring, 2000-char untruncated ramble, priority sorting, optimize endpoint, and triggerRun concept preservation", async () => {
  const { createDailyPipeline, scoreIdeaConcept } = require("../lib/daily-pipeline");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-algo-ideas-"));
  try {
    const goodIdea = {
      title: "How This Shark Freezes Mid-Swim?",
      hookLine: "This 14-foot shark literally pauses mid-swim in 0.4s.",
      visualBeat1: "Close-up of shark flipping upside down and going completely motionless.",
      formatArchetype: "single-mystery-reveal",
      referenceOutlierTitle: "How Elephants Drink Water!",
      commentTrigger: "Would you dare flip a shark like this?",
      visualStyle: "painterly watercolor-storybook",
      ramble:
        "35s 9:16 Short (~25 cuts/min, beat every 2.2s, loop end, no outro). HOOK: \"This 14-foot shark literally pauses mid-swim in 0.4s.\" " +
        "DETAIL: tonic immobility with seamlessly joined articulated fins, zero detached parts, rim-lit luma 80, no magic dust, shorts-pop captions, #Shorts #Sharks #AnimalFacts. " +
        "Notes: " + "x".repeat(650),
      source: "strategy",
    };
    const badIdea = {
      title: "Closed-loop in situ isolation of benthic biodiversity transcriptomic insights",
      ramble: "Did you know scientists discovered something interesting in Communications Biology?",
      source: "strategy",
    };

    const goodScore = scoreIdeaConcept(goodIdea);
    const badScore = scoreIdeaConcept(badIdea);
    assert.ok(goodScore.score >= 80, `Expected good idea >= 80, got ${goodScore.score}`);
    assert.ok(badScore.score < 45, `Expected academic jargon idea < 45, got ${badScore.score}`);
    assert.ok(badScore.warnings.some((w) => /academic|jargon/i.test(w)));

    const store = createProjectStore({ dataDir: path.join(tmp, "data") });
    const cfgPath = path.join(tmp, "video-config.json");
    let capturedAuthorArgs = null;
    const mockAgy = {
      startDailyResearchVideo: async (args) => {
        capturedAuthorArgs = args;
        return { ok: true, runId: "r1" };
      },
    };
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      text: async () =>
        `<rss><channel><item><title>Shark research update</title><link>https://example.com/shark</link><description>Marine biology note.</description></item></channel></rss>`,
    });

    const daily = createDailyPipeline({
      store,
      voiceClient: { listVoices: async () => ({ voices: [] }) },
      agy: mockAgy,
      youtube: { getStatus: () => ({ defaultAccountId: "slopaioftheday" }) },
      videoConfigPath: cfgPath,
      fetchFn: mockFetch,
    });
    daily.updateConfig({
      formats: ["9:16"],
      shortVisualEngine: "layered-2d",
      pairedTrainingLoop: false,
      schedulePublishing: false,
      includeHackerNews: false,
      includeGoogleNews: true,
    });

    // Enqueue bad first, good second, viewer request third
    const enqBad = daily.enqueueIdea(badIdea);
    const enqGood = daily.enqueueIdea(goodIdea);
    assert.equal(enqGood.ok, true);
    assert.ok(enqGood.item.ramble.length > 750, "Ramble must NOT truncate at 600 chars");
    assert.equal(enqGood.item.hookLine, goodIdea.hookLine);
    assert.equal(enqGood.item.formatArchetype, "single-mystery-reveal");
    assert.equal(enqGood.item.referenceOutlierTitle, "How Elephants Drink Water!");

    const listed = daily.listIdeas();
    assert.equal(listed[0].id, enqGood.item.id, "Higher algoScore idea must sort ahead of weak FIFO idea");

    const pruned = daily.rescoreAndPruneIdeas({ minScore: 60, maxQueueSize: 10 });
    assert.equal(pruned.ok, true);
    assert.equal(pruned.beforeCount, 2);
    assert.equal(pruned.afterCount, 1);
    assert.equal(pruned.pruned[0].id, enqBad.item.id);

    // Run triggerRun and verify pickedIdea brief is preserved in input AND passed to agy
    const runOut = await daily.triggerRun({ ignoreCooldown: true });
    assert.equal(runOut.ok, true);
    assert.ok(capturedAuthorArgs && capturedAuthorArgs.pickedIdea, "triggerRun must pass pickedIdea to agy");
    assert.equal(capturedAuthorArgs.pickedIdea.title, goodIdea.title);
    assert.ok(capturedAuthorArgs.pickedIdea.ramble.length > 750);
    const createdProj = store.getProject(runOut.run.runs[0].projectId);
    const inputText = fs.readFileSync(createdProj.inputPath, "utf8");
    assert.match(inputText, /SELECTED ALGORITHM-SCORED CONCEPT BRIEF/);
    assert.match(inputText, /This 14-foot shark literally pauses mid-swim/);

    // Verify HTTP routes on server.js
    const app = createVideoStudioApp({
      dataDir: path.join(tmp, "srv-data"),
      videoConfigPath: cfgPath,
      disableMqtt: true,
    });
    const port = await new Promise((resolve) => {
      app.server.listen(0, "127.0.0.1", () => resolve(app.server.address().port));
    });
    const base = `http://127.0.0.1:${port}/video-studio`;
    try {
      const scoreRes = await fetch(`${base}/api/daily/ideas/score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ideas: [badIdea, goodIdea] }),
      }).then((r) => r.json());
      assert.equal(scoreRes.ok, true);
      assert.equal(scoreRes.results.length, 2);
      assert.equal(scoreRes.results[0].title, goodIdea.title);

      const optRes = await fetch(`${base}/api/daily/ideas/optimize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ minScore: 60, maxQueueSize: 10 }),
      }).then((r) => r.json());
      assert.equal(optRes.ok, true);

      const brkRes = await fetch(`${base}/api/benchmark/breakouts?includeAnalytics=false`).then((r) => r.json());
      assert.equal(brkRes.ok, true);
      assert.ok(Array.isArray(brkRes.topBreakouts));
      assert.ok(Array.isArray(brkRes.driftAlerts));
    } finally {
      app.server.close();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
