"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { createProjectStore } = require("../lib/project-store");
const { findBin } = require("../lib/voice-client");
const {
  createSeededRng,
  pickRandomSampleTimestamps,
  runRandomQaSample,
  pipeQaFindingsToFeedback,
  recordAgentQaVerdict,
} = require("../lib/qa-sampler");
const { createAgyBridge } = require("../lib/agy-bridge");
const { createVideoStudioApp } = require("../server");

const FFMPEG = findBin("ffmpeg", "FFMPEG_BIN");

function makeToneWavBuffer(durationSec = 1.6, sampleRate = 24000, freq = 440) {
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
    const sample = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * 7000);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

function renderTestVideo({ videoSource, audioSource, outMp4, durationSec }) {
  const proc = spawnSync(
    FFMPEG,
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      videoSource,
      "-f",
      "lavfi",
      "-i",
      audioSource,
      "-t",
      String(durationSec),
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      outMp4,
    ],
    { encoding: "utf8", timeout: 25000 }
  );
  if (proc.status !== 0) {
    throw new Error(`ffmpeg test video render failed: ${proc.stderr || proc.stdout}`);
  }
}

test("pickRandomSampleTimestamps produces stratified coverage, deterministic seeds, and spoken context", () => {
  const timeline = [
    { sceneId: "s1", chapter: "Hook", visualType: "motion-html", startSec: 0, endSec: 10, durationSec: 10, speechDurSec: 9.5 },
    { sceneId: "s2", chapter: "Body", visualType: "motion-html", startSec: 10, endSec: 25, durationSec: 15, speechDurSec: 14.5 },
    { sceneId: "s3", chapter: "Outro", visualType: "motion-html", startSec: 25, endSec: 36, durationSec: 11, speechDurSec: 10.5 },
  ];
  const storyboard = {
    scenes: [
      { id: "s1", narration: "First scene hooks the viewer quickly.", visual: { type: "motion-html" } },
      { id: "s2", narration: "Second scene walks through the hardware build.", visual: { type: "motion-html" } },
      { id: "s3", narration: "Third scene closes with the repo link.", visual: { type: "motion-html" } },
    ],
  };
  const srtCues = [
    { start: 1, end: 5, text: "First scene hooks" },
    { start: 12, end: 18, text: "walks through the hardware build" },
    { start: 26, end: 32, text: "closes with the repo link" },
  ];

  const a1 = pickRandomSampleTimestamps({ durationSec: 36, timeline, storyboard, srtCues, sampleCount: 6, seed: 1337 });
  const a2 = pickRandomSampleTimestamps({ durationSec: 36, timeline, storyboard, srtCues, sampleCount: 6, seed: 1337 });
  const b1 = pickRandomSampleTimestamps({ durationSec: 36, timeline, storyboard, srtCues, sampleCount: 6, seed: 9001 });

  assert.equal(a1.sampleCount, 6);
  assert.deepEqual(
    a1.samples.map((s) => s.timestampSec),
    a2.samples.map((s) => s.timestampSec)
  );
  assert.notDeepEqual(
    a1.samples.map((s) => s.timestampSec),
    b1.samples.map((s) => s.timestampSec)
  );

  // Stratified across beginning, middle, end
  assert.ok(a1.samples[0].timestampSec < 7);
  assert.ok(a1.samples[5].timestampSec > 29);
  assert.equal(a1.samples[0].sceneId, "s1");
  assert.equal(a1.samples[5].sceneId, "s3");
  assert.ok(a1.samples.some((s) => s.spokenContext.length > 0));

  // Short-video edge case
  const shortOut = pickRandomSampleTimestamps({ durationSec: 1.4, timeline: [], seed: "short-seed" });
  assert.equal(shortOut.sampleCount, 2);
  assert.ok(shortOut.samples.every((s) => s.timestampSec > 0 && s.timestampSec < 1.4));

  // PRNG produces bounded floats
  const rng = createSeededRng("abc");
  for (let i = 0; i < 10; i++) {
    const v = rng();
    assert.ok(v >= 0 && v < 1);
  }
});

test("runRandomQaSample passes clean animated video and writes sample PNGs, contact sheet, and qa-report.json", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-qa-clean-"));
  try {
    const store = createProjectStore({ dataDir: tmp });
    store.createProject({ id: "clean-vid", title: "Clean QA Video" });
    store.saveStoryboard("clean-vid", {
      title: "Clean QA Video",
      scenes: [
        {
          id: "s1",
          chapter: "Intro",
          narration: "Here we watch a smooth pattern with clean audio.",
          visual: { type: "motion-html", template: "custom", htmlSrc: "s1.html" },
        },
      ],
    });
    const proj = store.getProject("clean-vid");
    const buildDir = path.join(proj.buildsDir, "v1");
    fs.mkdirSync(buildDir, { recursive: true });
    const videoPath = path.join(buildDir, "video.mp4");
    renderTestVideo({
      videoSource: "color=c=#1e293b:s=640x360:r=30,geq=r='128+60*sin(2*PI*(X/120+T))':g='96+40*cos(2*PI*(Y/90+T))':b='160+50*sin(2*PI*(T*1.3))'",
      audioSource: "sine=frequency=440:sample_rate=48000",
      outMp4: videoPath,
      durationSec: 4.5,
    });
    fs.writeFileSync(
      path.join(buildDir, "build.json"),
      JSON.stringify({
        revision: "v1",
        durationSec: 4.5,
        timeline: [
          {
            sceneId: "s1",
            chapter: "Intro",
            visualType: "motion-html",
            startSec: 0,
            endSec: 4.5,
            durationSec: 4.5,
            speechDurSec: 4.2,
          },
        ],
      }),
      "utf8"
    );
    fs.writeFileSync(path.join(buildDir, "captions.srt"), "1\n00:00:00,200 --> 00:00:04,200\nHere we watch a smooth pattern.\n", "utf8");

    const refreshed = store.getProject("clean-vid");
    const report = runRandomQaSample({
      project: refreshed,
      revision: "v1",
      sampleCount: 4,
      seed: 4242,
      ffmpegBin: FFMPEG,
    });

    assert.equal(report.passed, true, JSON.stringify(report.findings));
    assert.equal(report.verdict, "pass");
    assert.equal(report.failCount, 0);
    assert.equal(report.sampleCount, 4);
    assert.ok(fs.existsSync(path.join(buildDir, "qa-report.json")));
    assert.ok(fs.existsSync(path.join(buildDir, "qa-samples-sheet.png")));
    for (const s of report.samples) {
      assert.ok(fs.existsSync(s.framePath), `missing ${s.framePath}`);
      assert.ok(s.meanLuma > 10);
      assert.ok(s.motionMeanDiff > 0.2);
      assert.ok(s.rmsDb > -25);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runRandomQaSample catches black/dead-air, unkeyed #00FF00 chroma spill, and frozen stagnant frames, and pipes deduplicated feedback", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-qa-bad-"));
  try {
    const store = createProjectStore({ dataDir: tmp });

    // 1. Blank black screen + dead-air silence during expected speech
    store.createProject({ id: "black-deadair", title: "Black Dead Air" });
    store.saveStoryboard("black-deadair", {
      title: "Black Dead Air",
      scenes: [
        {
          id: "s1",
          chapter: "Intro",
          narration: "This narration should be audible and showing lively animation.",
          visual: { type: "motion-html", template: "custom", htmlSrc: "s1.html" },
        },
      ],
    });
    const p1 = store.getProject("black-deadair");
    const b1 = path.join(p1.buildsDir, "v1");
    fs.mkdirSync(b1, { recursive: true });
    renderTestVideo({
      videoSource: "color=c=black:s=640x360:r=30",
      audioSource: "anullsrc=r=48000:cl=stereo",
      outMp4: path.join(b1, "video.mp4"),
      durationSec: 3.5,
    });
    fs.writeFileSync(
      path.join(b1, "build.json"),
      JSON.stringify({
        revision: "v1",
        durationSec: 3.5,
        timeline: [{ sceneId: "s1", visualType: "motion-html", startSec: 0, endSec: 3.5, durationSec: 3.5, speechDurSec: 3.2 }],
      }),
      "utf8"
    );
    fs.writeFileSync(path.join(b1, "captions.srt"), "1\n00:00:00,100 --> 00:00:03,200\nThis narration should be audible.\n", "utf8");

    const r1 = runRandomQaSample({ project: store.getProject("black-deadair"), revision: "v1", sampleCount: 3, seed: 11, ffmpegBin: FFMPEG });
    assert.equal(r1.passed, false);
    assert.equal(r1.verdict, "fail");
    assert.ok(r1.findings.some((f) => f.checkId === "qa-black-or-blank-frame"));
    assert.ok(r1.findings.some((f) => f.checkId === "qa-dead-air"));

    // Pipe feedback and verify deduplication
    const piped1 = pipeQaFindingsToFeedback({ store, projectId: "black-deadair", qaReport: r1 });
    assert.ok(piped1.pipedNotes.length >= 2);
    assert.ok(piped1.pipedNotes.every((n) => n.source === "qa-agent" && n.severity === "fail" && n.sampleFrame));

    const pipedAgain = pipeQaFindingsToFeedback({ store, projectId: "black-deadair", qaReport: r1 });
    assert.equal(pipedAgain.pipedNotes.length, 0);
    assert.equal(pipedAgain.skippedDuplicates, r1.findings.filter((f) => f.severity === "fail").length);

    // 2. Unkeyed #00FF00 chroma-green screen
    store.createProject({ id: "chroma-spill", title: "Chroma Spill" });
    store.saveStoryboard("chroma-spill", {
      title: "Chroma Spill",
      scenes: [{ id: "s1", narration: "Testing chroma backdrop.", visual: { type: "motion-html" } }],
    });
    const p2 = store.getProject("chroma-spill");
    const b2 = path.join(p2.buildsDir, "v1");
    fs.mkdirSync(b2, { recursive: true });
    renderTestVideo({
      videoSource: "color=c=0x00FF00:s=640x360:r=30",
      audioSource: "sine=frequency=440:sample_rate=48000",
      outMp4: path.join(b2, "video.mp4"),
      durationSec: 3.0,
    });
    fs.writeFileSync(
      path.join(b2, "build.json"),
      JSON.stringify({
        revision: "v1",
        durationSec: 3.0,
        timeline: [{ sceneId: "s1", visualType: "motion-html", startSec: 0, endSec: 3.0, durationSec: 3.0, speechDurSec: 2.7 }],
      }),
      "utf8"
    );
    const r2 = runRandomQaSample({ project: store.getProject("chroma-spill"), revision: "v1", sampleCount: 3, seed: 22, ffmpegBin: FFMPEG });
    assert.equal(r2.passed, false);
    assert.ok(r2.findings.some((f) => f.checkId === "qa-chroma-spill" && f.severity === "fail"));

    // 3. Static frozen patterned frame across >7s -> frozen + visual stagnation
    store.createProject({ id: "frozen-stagnant", title: "Frozen Stagnant" });
    store.saveStoryboard("frozen-stagnant", {
      title: "Frozen Stagnant",
      scenes: [
        {
          id: "s1",
          narration: "A very long static visual that never changes at all while someone talks for eight seconds straight.",
          visual: { type: "motion-html" },
        },
      ],
    });
    const p3 = store.getProject("frozen-stagnant");
    const b3 = path.join(p3.buildsDir, "v1");
    fs.mkdirSync(b3, { recursive: true });
    // Draw a rich non-blank static frame (smptebars with 0 motion by using -vf loop / trim or smptebars static)
    renderTestVideo({
      videoSource: "smptebars=size=640x360:rate=30",
      audioSource: "sine=frequency=440:sample_rate=48000",
      outMp4: path.join(b3, "video.mp4"),
      durationSec: 16.0,
    });
    fs.writeFileSync(
      path.join(b3, "build.json"),
      JSON.stringify({
        revision: "v1",
        durationSec: 16.0,
        timeline: [{ sceneId: "s1", visualType: "motion-html", startSec: 0, endSec: 16.0, durationSec: 16.0, speechDurSec: 15.5 }],
      }),
      "utf8"
    );
    const r3 = runRandomQaSample({ project: store.getProject("frozen-stagnant"), revision: "v1", sampleCount: 2, seed: 101, ffmpegBin: FFMPEG });
    assert.ok(r3.findings.some((f) => f.checkId === "qa-frozen-frame"));
    assert.ok(r3.findings.some((f) => f.checkId === "qa-visual-stagnation"));

    // Warning piping toggle
    const pWarnOnly = pipeQaFindingsToFeedback({
      store,
      projectId: "frozen-stagnant",
      qaReport: { ...r3, findings: r3.findings.filter((f) => f.severity === "warn") },
      includeWarnings: false,
    });
    assert.equal(pWarnOnly.pipedNotes.length, 0);
    const pWithWarn = pipeQaFindingsToFeedback({
      store,
      projectId: "frozen-stagnant",
      qaReport: { ...r3, findings: r3.findings.filter((f) => f.severity === "warn") },
      includeWarnings: true,
    });
    assert.ok(pWithWarn.pipedNotes.length >= 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("end-to-end assembler build runs post-render QA, serves sample PNGs, and supports /qa, /qa/verdict, and AGY spot-check prompts", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-qa-http-"));
  const agyCalls = [];
  const fakeAgy = {
    startDraftFromRamble: async () => ({ ok: true, runId: "draft-1" }),
    startFeedbackRevision: async ({ project }) => {
      agyCalls.push({ type: "revise", projectId: project.id });
      return { ok: true, projectId: project.id, noteCount: 1, runId: "rev-run-1" };
    },
    startQaSpotCheck: async ({ project, qaReport, revision, autoRevise }) => {
      agyCalls.push({ type: "qa", projectId: project.id, revision, autoRevise, sampleCount: qaReport.sampleCount });
      return { ok: true, projectId: project.id, revision, runId: "qa-run-1" };
    },
    startDailyResearchVideo: async () => ({ ok: true, runId: "daily-1" }),
    startGitHubRepoVideo: async () => ({ ok: true, runId: "gh-1" }),
    proxyAgyRunStream: (_id, _req, res) => {
      res.writeHead(200);
      res.end();
    },
  };

  const fakeVoice = {
    getHealth: async () => ({ ok: true }),
    listVoices: async () => ({ cloned: [], kokoro: [{ id: "am_michael" }] }),
    synthesize: async () => ({ wavBuffer: makeToneWavBuffer(1.8), mode: "kokoro", voiceId: "am_michael" }),
    probeWavDurationSec: () => 1.8,
    alignCaptionsDetailed: async () => ({
      segments: [{ start: 0.1, end: 1.6, text: "Moving test pattern running cleanly." }],
      asrSegments: [],
      asrText: "Moving test pattern running cleanly.",
      usedWhisper: false,
    }),
    alignCaptions: async () => [{ start: 0.1, end: 1.6, text: "Moving test pattern running cleanly." }],
  };

  const fakeRenderer = {
    ffmpegBin: FFMPEG,
    closeBrowser: async () => {},
    getRendererHealth: async () => ({ threeJsVendored: true, godot: { ok: false } }),
    renderSceneVisual: async ({ durationSec, outMp4 }) => {
      const proc = spawnSync(
        FFMPEG,
        [
          "-y",
          "-f",
          "lavfi",
          "-i",
          "color=c=#1e293b:s=640x360:r=30,geq=r='128+60*sin(2*PI*(X/120+T))':g='96+40*cos(2*PI*(Y/90+T))':b='160+50*sin(2*PI*(T*1.3))'",
          "-t",
          String(durationSec),
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-pix_fmt",
          "yuv420p",
          outMp4,
        ],
        { encoding: "utf8", timeout: 20000 }
      );
      if (proc.status !== 0) throw new Error(proc.stderr);
    },
    renderThumbnail: async ({ outPng }) => {
      fs.writeFileSync(outPng, Buffer.from("PNG"));
    },
    renderContactSheet: async ({ outPng }) => {
      fs.writeFileSync(outPng, Buffer.from("PNG"));
    },
  };

  const app = createVideoStudioApp({
    port: 0,
    dataDir: tmp,
    disableMqtt: true,
    voiceClient: fakeVoice,
    renderer: fakeRenderer,
    agy: fakeAgy,
  });

  try {
    const { port, basePath } = await app.start();
    const base = `http://127.0.0.1:${port}${basePath}`;

    await fetch(`${base}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "qa-e2e", title: "QA E2E" }),
    });
    await fetch(`${base}/api/projects/qa-e2e/storyboard`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "QA E2E",
        scenes: [
          {
            id: "s1",
            chapter: "Intro",
            narration: "Moving test pattern running cleanly.",
            visual: { type: "motion-html", template: "custom", htmlSrc: "s1.html" },
          },
        ],
      }),
    });

    // Build automatically runs post-render QA
    const buildRes = await fetch(`${base}/api/projects/qa-e2e/build`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ qaSampleCount: 3, qaSeed: 777 }),
    });
    const buildJson = await buildRes.json();
    assert.equal(buildRes.status, 200, JSON.stringify(buildJson));
    assert.ok(buildJson.build.qa);
    assert.equal(buildJson.build.qa.sampleCount, 3);
    assert.equal(buildJson.build.qa.passed, true);

    // GET /qa returns stored report
    const getQaRes = await fetch(`${base}/api/projects/qa-e2e/qa?revision=v1`);
    const getQaJson = await getQaRes.json();
    assert.equal(getQaRes.status, 200);
    assert.equal(getQaJson.qa.seed, 777);
    assert.equal(getQaJson.qa.samples.length, 3);

    // Sample PNG is served over HTTP
    const imgRes = await fetch(`${base}/api/projects/qa-e2e/builds/v1/qa-samples/sample-01.png`);
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get("content-type"), "image/png");
    const imgBuf = Buffer.from(await imgRes.arrayBuffer());
    assert.ok(imgBuf.length > 500);

    // POST /qa with launchAgent: true calls fakeAgy.startQaSpotCheck
    const postQaRes = await fetch(`${base}/api/projects/qa-e2e/qa`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: "v1", sampleCount: 3, seed: 888, launchAgent: true, autoRevise: true }),
    });
    const postQaJson = await postQaRes.json();
    assert.equal(postQaRes.status, 200);
    assert.equal(postQaJson.agyQaRun.runId, "qa-run-1");
    assert.equal(agyCalls.length, 1);
    assert.equal(agyCalls[0].type, "qa");
    assert.equal(agyCalls[0].autoRevise, true);

    // POST /qa/verdict records multimodal agent verdict
    const verdictRes = await fetch(`${base}/api/projects/qa-e2e/qa/verdict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        revision: "v1",
        verdict: "needs-revision",
        summary: "Sprite shadow clipped slightly at edge.",
        checkedSamples: 3,
        issuesFound: 1,
      }),
    });
    const verdictJson = await verdictRes.json();
    assert.equal(verdictRes.status, 200);
    assert.equal(verdictJson.qa.verdict, "needs-revision");
    assert.equal(verdictJson.qa.passed, false);
    assert.equal(verdictJson.qa.agentReview.issuesFound, 1);

    // recordAgentQaVerdict direct check
    const directVerdict = recordAgentQaVerdict({
      project: app.store.getProject("qa-e2e"),
      revision: "v1",
      verdict: "fail",
      summary: "Confirmed visual defect.",
      checkedSamples: 3,
      issuesFound: 1,
    });
    assert.equal(directVerdict.verdict, "fail");
    assert.equal(directVerdict.passed, false);

    // Verify real createAgyBridge prompt generation includes QA sample frame paths
    const realBridge = createAgyBridge({ localPort: port, basePath });
    const sampleProj = app.store.getProject("qa-e2e");
    app.store.addFeedback("qa-e2e", {
      timestampSec: 0.9,
      sceneId: "s1",
      source: "qa-agent",
      severity: "fail",
      category: "visual",
      revision: "v1",
      sampleFrame: "sample-01.png",
      text: "[QA FAIL · visual] Clipped edge",
    });
    // Patch global fetch temporarily to inspect startChat prompt payload
    const origFetch = globalThis.fetch;
    const sentPrompts = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("/api/agy/chat")) {
        sentPrompts.push(JSON.parse(init.body));
        return { ok: true, status: 200, json: async () => ({ runId: "mock-run-id" }) };
      }
      return origFetch(url, init);
    };
    try {
      await realBridge.startQaSpotCheck({ project: sampleProj, qaReport: getQaJson.qa, revision: "v1", autoRevise: true });
      await realBridge.startFeedbackRevision({ project: app.store.getProject("qa-e2e") });
      assert.equal(sentPrompts.length, 2);
      assert.match(sentPrompts[0].prompt, /qa-samples-sheet\.png/);
      assert.match(sentPrompts[0].prompt, /sample-01\.png/);
      assert.match(sentPrompts[0].prompt, /Bullshit Detector/);
      assert.match(sentPrompts[0].prompt, /Silent-Watch Reversibility/);
      assert.match(sentPrompts[1].prompt, /\[QA\]/);
      assert.match(sentPrompts[1].prompt, /sample-01\.png/);
    } finally {
      globalThis.fetch = origFetch;
    }
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runRandomQaSample flags stagnant >=12s motion-html scene as qa-static-paper-doll and passes changing scenes", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-qa-pd-"));
  try {
    const buildsDir = path.join(tmp, "builds");
    const v1Dir = path.join(buildsDir, "v1");
    fs.mkdirSync(v1Dir, { recursive: true });
    const outMp4 = path.join(v1Dir, "video.mp4");
    // Render 13s static color video (20% and 80% are identical)
    renderTestVideo({
      videoSource: "color=c=#1e293b:s=320x180:r=10",
      audioSource: "sine=f=440:r=24000",
      outMp4,
      durationSec: 13,
    });
    fs.writeFileSync(
      path.join(v1Dir, "build.json"),
      JSON.stringify({
        revision: "v1",
        durationSec: 13,
        timeline: [{ sceneId: "s-stagnant", chapter: "Static", visualType: "motion-html", startSec: 0, endSec: 13, durationSec: 13, speechDurSec: 12.5 }],
      })
    );
    const project = {
      id: "qa-pd",
      buildsDir,
      latestBuild: { revision: "v1" },
      storyboard: {
        scenes: [{ id: "s-stagnant", chapter: "Static", narration: "A long static scene with no real progression.", visual: { type: "motion-html" } }],
      },
    };
    const rep = runRandomQaSample({ project, revision: "v1", sampleCount: 3, seed: 7, extractFrames: false });
    assert.ok(
      rep.findings.some((f) => f.checkId === "qa-static-paper-doll" && f.severity === "fail"),
      `Expected qa-static-paper-doll finding, got: ${JSON.stringify(rep.findings)}`
    );

    // Now render a 13s scene that changes composition from dark blue to bright amber
    const v2Dir = path.join(buildsDir, "v2");
    fs.mkdirSync(v2Dir, { recursive: true });
    const outMp4V2 = path.join(v2Dir, "video.mp4");
    const proc = spawnSync(
      FFMPEG,
      [
        "-y",
        "-f", "lavfi", "-t", "6.5", "-i", "color=c=#0f172a:s=320x180:r=10",
        "-f", "lavfi", "-t", "6.5", "-i", "color=c=#f59e0b:s=320x180:r=10",
        "-f", "lavfi", "-t", "13", "-i", "sine=f=440:r=24000",
        "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
        "-map", "[v]", "-map", "2:a",
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
        outMp4V2,
      ],
      { encoding: "utf8", timeout: 25000 }
    );
    assert.equal(proc.status, 0, proc.stderr);
    fs.writeFileSync(
      path.join(v2Dir, "build.json"),
      JSON.stringify({
        revision: "v2",
        durationSec: 13,
        timeline: [{ sceneId: "s-dynamic", chapter: "Dynamic", visualType: "motion-html", startSec: 0, endSec: 13, durationSec: 13, speechDurSec: 12.5 }],
      })
    );
    const rep2 = runRandomQaSample({
      project: {
        ...project,
        latestBuild: { revision: "v2" },
        storyboard: { scenes: [{ id: "s-dynamic", chapter: "Dynamic", narration: "Dynamic scene changes clearly.", visual: { type: "motion-html" } }] },
      },
      revision: "v2",
      sampleCount: 3,
      seed: 7,
      extractFrames: false,
    });
    assert.ok(
      !rep2.findings.some((f) => f.checkId === "qa-static-paper-doll"),
      `Did not expect qa-static-paper-doll on changing scene, got: ${JSON.stringify(rep2.findings)}`
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
