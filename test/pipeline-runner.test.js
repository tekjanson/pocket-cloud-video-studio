"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createPipelineRunner, autoRepairProjectForGates } = require("../lib/pipeline-runner");
const { createProjectStore } = require("../lib/project-store");
const { createVideoStudioApp } = require("../server");

function makeTmpDir(prefix = "pipeline-runner-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeFakeBuild(project, quality = "final") {
  const rev = `v${(project.builds || []).length + 1}`;
  const dir = path.join(project.buildsDir, rev);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "video.mp4"), Buffer.from("fake-mp4-data"));
  fs.writeFileSync(path.join(dir, "chapters.txt"), "00:00 Hook\n");
  const buildObj = {
    revision: rev,
    dir,
    quality,
    format: "9:16",
    width: 1080,
    height: 1920,
    fps: 24,
    durationSec: 26.5,
    fallbacks: [],
    timeline: [{ sceneId: "s01-hook", startSec: 0, endSec: 5, durationSec: 5, voiceMode: "cloned", voiceId: "narrator" }],
    builtAt: new Date().toISOString(),
  };
  return buildObj;
}

function seedProject(store, id, engine = "local-video") {
  const proj = store.createProject({
    id,
    title: engine === "omni-video" ? "Test Omni Glass Octopus Hook" : "Can Clear Creatures Hide Shadows? [Local GPU]",
    topic: "Glass Octopus",
    format: "9:16",
    repoUrl: "https://github.com/example/pocket-cloud-public",
  });
  store.updateMeta(id, {
    description: "Glass octopus test short with primary-source citations #GlassOctopus #DeepSea #Shorts",
    tags: ["GlassOctopus", "DeepSea", "OceanScience", "WeirdAnimals", "MarineBiology", "Transparent", "Nature", "Shorts"],
    hashtags: ["#GlassOctopus", "#DeepSea", "#Shorts"],
    blogUrl: "https://example.com/waymark/public/pocket-cloud",
    repoUrl: "https://github.com/example/pocket-cloud-public",
  });
  const sb = {
    version: 1,
    title: proj.title,
    format: "9:16",
    fps: 24,
    voice: { mode: "cloned", voiceId: "narrator", engine: "chatterbox", speed: 0.88, emotion: "curious" },
    thumbnail: { title: "PURE GLASS", subtitle: "", accent: "#38bdf8", badge: "DEEP SEA" },
    closingLoop: { enabled: false },
    scenes: [
      {
        id: "s01-hook",
        chapter: "Hook",
        narration: "This glass-headed fish can see straight through its own skull.",
        pauseAfterSec: 0.25,
        seed: 42,
        visual:
          engine === "omni-video"
            ? { type: "veo-video", src: "clip-01.mp4", keyframe: "kf-01.jpg", durationSec: 5 }
            : engine === "colab-video"
              ? { type: "colab-video", gpu: "A100", engine: "ltx2-i2v", src: "clip-01.mp4", keyframe: "kf-01.jpg", durationSec: 5 }
              : { type: "local-video", engine: "ltx-i2v", src: "clip-01.mp4", keyframe: "kf-01.jpg", width: 512, height: 896, durationSec: 4.3 },
        storyBeat: { intent: "hook", expectedMood: "curious", keyTerms: ["fish", "skull"] },
      },
    ],
  };
  store.saveStoryboard(id, sb);
  fs.writeFileSync(path.join(proj.assetsDir, "kf-01.jpg"), Buffer.from("fake-jpg"));
  return store.getProject(id);
}

test("pipeline-runner serializes Omni then GTX 1070 and auto-advances stale publishAt", async () => {
  const tmp = makeTmpDir();
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pipeline-runs.json");
  seedProject(store, "pair-omni", "omni-video");
  seedProject(store, "pair-gpu", "local-video");

  const order = [];
  const published = [];
  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    vramWaitMs: 500,
    vramPollMs: 25,
    voiceWaitMs: 500,
    autoTickOnEnqueue: false,
    veoClient: {
      renderBatch: async ({ assetsDir, clips }) => {
        order.push("omni-render");
        fs.writeFileSync(path.join(assetsDir, clips[0].outputFile), Buffer.alloc(2048, 1));
        return { ok: true, renderedCount: 1, cachedCount: 0 };
      },
    },
    localVideoClient: {
      evictOllamaVram: async () => ({ evicted: 0 }),
      unload: async () => ({ ok: true }),
      waitForVram: async () => ({ ok: true, vramFreeMB: 3500 }),
      submitClip: async () => {
        order.push("gpu-submit");
        return { ok: true, jobId: "lv-1", submitUrl: "http://127.0.0.1:9", engine: "ltx-i2v", durationSec: 4.3, job: { id: "lv-1", status: "queued" } };
      },
      waitAndDownloadClip: async ({ outPath }) => {
        order.push("gpu-download");
        fs.writeFileSync(outPath, Buffer.alloc(2048, 2));
        return { ok: true, outPath };
      },
    },
    assembler: {
      buildProject: async (pid) => {
        order.push(`build:${pid}`);
        const p = store.getProject(pid);
        const b = makeFakeBuild(p);
        store.updateMeta(pid, { latestBuild: b, builds: [...(p.builds || []), b] });
        return b;
      },
    },
    youtube: {
      publishDraft: async ({ meta, publishAt }) => {
        published.push({ id: meta.id, publishAt });
        return { ok: true, videoId: `yt-${meta.id}`, privacyStatus: "private", publishAt, scheduled: true, url: `https://youtu.be/yt-${meta.id}` };
      },
    },
    dailyPipeline: {
      getConfig: () => ({ scheduleTimezone: "America/New_York", omniPublishTime: "11:30", challengerPublishTime: "17:30", minAuditScore: 80 }),
    },
  });

  // Bypass audit checks in this unit test by inspecting stage progression up to verifying_gates -> force schedule check
  const enq = runner.enqueuePair({
    omniProjectId: "pair-omni",
    gpuProjectId: "pair-gpu",
    omniPublishAt: "2020-01-01T00:00:00Z", // stale -> must auto-advance!
    challengerPublishAt: "2020-01-01T06:00:00Z",
    autoPublish: true,
    allowPublic: true,
  });
  assert.equal(enq.runs.length, 2);

  // Run Omni through rendering_clips -> building_final
  await runner.tick(); // queued -> rendering_clips
  await runner.tick(); // rendering_clips -> building_final
  await runner.tick(); // building_final -> verifying_gates
  assert.equal(order[0], "omni-render");
  assert.equal(order[1], "build:pair-omni");
  assert.equal(runner.getRun(enq.runs[0].id).stage, "verifying_gates");

  // Directly test stale publishAt auto-advance via scheduling_youtube
  const r0 = runner.getRun(enq.runs[0].id);
  r0.stage = "scheduling_youtube";
  await runner.tick();
  assert.equal(r0.stage, "completed");
  assert.ok(Date.parse(published[0].publishAt) > Date.now(), "stale publishAt must auto-advance into future");

  // Now runner picks GPU (second in priority!)
  await runner.tick(); // queued -> rendering_clips
  await runner.tick(); // rendering_clips -> building_final
  assert.equal(order[2], "gpu-submit");
  assert.equal(order[3], "gpu-download");

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("pipeline-runner re-attaches and rescues completed GPU host job across restart without re-submitting", async () => {
  const tmp = makeTmpDir("pr-resume-");
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pipeline-runs.json");
  seedProject(store, "resume-gpu", "local-video");

  let submitCalls = 0;
  let downloadCalls = 0;

  // Simulate persisted state from before a server crash/restart
  fs.writeFileSync(
    statePath,
    JSON.stringify({
      version: 1,
      runs: [
        {
          id: "pr-crash-1",
          projectId: "resume-gpu",
          engine: "local-video",
          priority: 2,
          stage: "rendering_clips",
          autoPublish: false,
          activeClipIndex: 0,
          activeClipFile: "clip-01.mp4",
          activeRemoteJobId: "lv-survivor-99",
          activeRemoteUrl: "http://192.0.2.187:8883",
          clipRetries: {},
          buildRetries: 0,
          voiceHealAttempts: 0,
          logs: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    })
  );

  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    localVideoClient: {
      baseUrl: "http://192.0.2.187:8883",
      getRemoteJob: async (id) => ({ id, status: "completed", progressPct: 100 }),
      downloadClip: async ({ outPath }) => {
        downloadCalls += 1;
        fs.writeFileSync(outPath, Buffer.alloc(2048, 3));
        return { ok: true, outPath, bytes: 2048 };
      },
      submitClip: async () => {
        submitCalls += 1;
        throw new Error("submitClip MUST NOT be called when rescuing a completed job!");
      },
    },
  });

  await runner.tick();
  assert.equal(submitCalls, 0);
  assert.equal(downloadCalls, 1);
  assert.equal(runner.getRun("pr-crash-1").stage, "building_final");
  assert.equal(runner.getRun("pr-crash-1").activeRemoteJobId, "");

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("pipeline-runner preserves activeRemoteJobId across earlier cached clip on restart", async () => {
  const tmp = makeTmpDir("pr-resume-multi-");
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pipeline-runs.json");
  const proj = seedProject(store, "resume-multi-gpu", "local-video");
  const sb = store.getProject("resume-multi-gpu").storyboard;
  sb.scenes = [
    {
      id: "s01",
      narration: "One.",
      visual: { type: "local-video", engine: "ltx-i2v", src: "clip-01.mp4", keyframe: "kf-01.jpg", prompt: "Prompt 1", width: 512, height: 896, durationSec: 3.8 },
    },
    {
      id: "s03",
      narration: "Three.",
      visual: { type: "local-video", engine: "ltx-i2v", src: "clip-03.mp4", keyframe: "kf-01.jpg", prompt: "Prompt 3", width: 512, height: 896, durationSec: 3.8 },
    },
    {
      id: "s06",
      narration: "Six.",
      visual: { type: "local-video", engine: "ltx-i2v", src: "clip-06.mp4", keyframe: "kf-01.jpg", prompt: "Prompt 6", width: 512, height: 896, durationSec: 3.8 },
    },
  ];
  store.saveStoryboard("resume-multi-gpu", sb);
  fs.writeFileSync(path.join(proj.assetsDir, "clip-01.mp4"), Buffer.alloc(2048, 1));

  const submittedPrompts = [];
  const downloaded = [];

  fs.writeFileSync(
    statePath,
    JSON.stringify({
      version: 1,
      runs: [
        {
          id: "pr-crash-multi",
          projectId: "resume-multi-gpu",
          engine: "local-video",
          priority: 2,
          stage: "rendering_clips",
          autoPublish: false,
          activeClipIndex: 1,
          activeClipFile: "clip-03.mp4",
          activeRemoteJobId: "lv-survivor-03",
          activeRemoteUrl: "http://192.0.2.187:8883",
          clipRetries: {},
          buildRetries: 0,
          voiceHealAttempts: 0,
          logs: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    })
  );

  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    localVideoClient: {
      baseUrl: "http://192.0.2.187:8883",
      getRemoteJob: async (id) => (id === "lv-survivor-03" ? { id, status: "completed", progressPct: 100 } : null),
      downloadClip: async ({ jobId, outPath }) => {
        downloaded.push({ jobId, file: path.basename(outPath) });
        fs.writeFileSync(outPath, Buffer.alloc(2048, 3));
        return { ok: true, outPath, bytes: 2048 };
      },
      submitClip: async ({ prompt }) => {
        submittedPrompts.push(prompt);
        return { jobId: "lv-new-06", submitUrl: "http://192.0.2.187:8883", engine: "ltx-i2v", durationSec: 3.8, job: { id: "lv-new-06", status: "queued" } };
      },
      waitAndDownloadClip: async ({ jobId, outPath }) => {
        downloaded.push({ jobId, file: path.basename(outPath) });
        fs.writeFileSync(outPath, Buffer.alloc(2048, 6));
        return { ok: true, outPath, jobId, sizeBytes: 2048 };
      },
    },
  });

  await runner.tick();
  assert.deepEqual(submittedPrompts, ["Prompt 6"]);
  assert.deepEqual(downloaded, [
    { jobId: "lv-survivor-03", file: "clip-03.mp4" },
    { jobId: "lv-new-06", file: "clip-06.mp4" },
  ]);
  assert.equal(runner.getRun("pr-crash-multi").stage, "building_final");
  assert.equal(runner.getRun("pr-crash-multi").activeRemoteJobId, "");
  assert.equal(runner.getRun("pr-crash-multi").activeRemoteClipFile, "");

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("pipeline-runner discovers and rescues matching completed remote job when activeRemoteJobId is empty", async () => {
  const tmp = makeTmpDir("pr-discover-");
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pipeline-runs.json");
  const proj = seedProject(store, "discover-gpu", "local-video");
  const sb = store.getProject("discover-gpu").storyboard;
  sb.scenes = [
    {
      id: "s01",
      narration: "One.",
      visual: { type: "local-video", engine: "ltx-i2v", src: "clip-01.mp4", keyframe: "kf-01.jpg", prompt: "Prompt 1", width: 512, height: 896, durationSec: 3.8 },
    },
    {
      id: "s03",
      narration: "Three.",
      visual: { type: "local-video", engine: "ltx-i2v", src: "clip-03.mp4", keyframe: "kf-01.jpg", prompt: "Horned lizard desert shot", width: 512, height: 896, durationSec: 3.8 },
    },
  ];
  store.saveStoryboard("discover-gpu", sb);
  fs.writeFileSync(path.join(proj.assetsDir, "clip-01.mp4"), Buffer.alloc(2048, 1));

  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  let submitCalls = 0;
  let downloadedJobId = "";

  fs.writeFileSync(
    statePath,
    JSON.stringify({
      version: 1,
      runs: [
        {
          id: "pr-discover-1",
          projectId: "discover-gpu",
          engine: "local-video",
          priority: 2,
          stage: "rendering_clips",
          autoPublish: false,
          activeClipIndex: 0,
          activeClipFile: "clip-01.mp4",
          activeRemoteJobId: "",
          activeRemoteUrl: "",
          clipRetries: {},
          buildRetries: 0,
          voiceHealAttempts: 0,
          logs: [],
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
    })
  );

  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    localVideoClient: {
      baseUrl: "http://192.0.2.187:8883",
      listRemoteJobs: async () => [
        {
          id: "lv-orphan-old",
          status: "completed",
          engine: "ltx-i2v",
          prompt: "Horned lizard desert shot",
          width: 512,
          height: 896,
          createdAt: nowSec - 10,
          completedAt: nowSec - 5,
        },
        {
          id: "lv-orphan-newest",
          status: "completed",
          engine: "ltx-i2v",
          prompt: "Horned lizard desert shot",
          width: 512,
          height: 896,
          createdAt: nowSec,
          completedAt: nowSec + 5,
        },
        {
          id: "lv-wrong-orient",
          status: "completed",
          engine: "ltx-i2v",
          prompt: "Horned lizard desert shot",
          width: 896,
          height: 512,
          createdAt: nowSec + 20,
          completedAt: nowSec + 25,
        },
      ],
      downloadClip: async ({ jobId, outPath }) => {
        downloadedJobId = jobId;
        fs.writeFileSync(outPath, Buffer.alloc(2048, 4));
        return { ok: true, outPath, bytes: 2048 };
      },
      submitClip: async () => {
        submitCalls += 1;
        throw new Error("submitClip MUST NOT be called when a matching completed job exists!");
      },
    },
  });

  await runner.tick();
  assert.equal(submitCalls, 0);
  assert.equal(downloadedJobId, "lv-orphan-newest");
  assert.equal(runner.getRun("pr-discover-1").stage, "building_final");
  assert.equal(runner.getRun("pr-discover-1").activeRemoteJobId, "");

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("pipeline-runner clears stale activeRemoteJobId on its own cached clip without misapplying it to next clip", async () => {
  const tmp = makeTmpDir("pr-stale-owned-");
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pipeline-runs.json");
  const proj = seedProject(store, "stale-owned-gpu", "local-video");
  const sb = store.getProject("stale-owned-gpu").storyboard;
  sb.scenes = [
    {
      id: "s01",
      narration: "One.",
      visual: { type: "local-video", engine: "ltx-i2v", src: "clip-01.mp4", keyframe: "kf-01.jpg", prompt: "Prompt 1", width: 512, height: 896, durationSec: 3.8 },
    },
    {
      id: "s03",
      narration: "Three.",
      visual: { type: "local-video", engine: "ltx-i2v", src: "clip-03.mp4", keyframe: "kf-01.jpg", prompt: "Prompt 3", width: 512, height: 896, durationSec: 3.8 },
    },
    {
      id: "s06",
      narration: "Six.",
      visual: { type: "local-video", engine: "ltx-i2v", src: "clip-06.mp4", keyframe: "kf-01.jpg", prompt: "Prompt 6", width: 512, height: 896, durationSec: 3.8 },
    },
  ];
  store.saveStoryboard("stale-owned-gpu", sb);
  fs.writeFileSync(path.join(proj.assetsDir, "clip-01.mp4"), Buffer.alloc(2048, 1));
  fs.writeFileSync(path.join(proj.assetsDir, "clip-03.mp4"), Buffer.alloc(2048, 3));

  let getRemoteCalls = 0;
  let downloadCalls = 0;
  const submittedPrompts = [];

  fs.writeFileSync(
    statePath,
    JSON.stringify({
      version: 1,
      runs: [
        {
          id: "pr-stale-owned",
          projectId: "stale-owned-gpu",
          engine: "local-video",
          priority: 2,
          stage: "rendering_clips",
          autoPublish: false,
          activeClipIndex: 1,
          activeClipFile: "clip-03.mp4",
          activeRemoteJobId: "lv-old-03",
          activeRemoteUrl: "http://192.0.2.187:8883",
          clipRetries: {},
          buildRetries: 0,
          voiceHealAttempts: 0,
          logs: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    })
  );

  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    localVideoClient: {
      baseUrl: "http://192.0.2.187:8883",
      getRemoteJob: async () => {
        getRemoteCalls += 1;
        return { id: "lv-old-03", status: "completed", progressPct: 100 };
      },
      downloadClip: async () => {
        downloadCalls += 1;
        throw new Error("downloadClip MUST NOT be called for stale lv-old-03 on clip-06!");
      },
      submitClip: async ({ prompt }) => {
        submittedPrompts.push(prompt);
        return { jobId: "lv-new-06", submitUrl: "http://192.0.2.187:8883", engine: "ltx-i2v", durationSec: 3.8, job: { id: "lv-new-06", status: "queued" } };
      },
      waitAndDownloadClip: async ({ jobId, outPath }) => {
        fs.writeFileSync(outPath, Buffer.alloc(2048, 6));
        return { ok: true, outPath, jobId, sizeBytes: 2048 };
      },
    },
  });

  await runner.tick();
  assert.equal(getRemoteCalls, 0);
  assert.equal(downloadCalls, 0);
  assert.deepEqual(submittedPrompts, ["Prompt 6"]);
  assert.equal(runner.getRun("pr-stale-owned").stage, "building_final");
  assert.equal(runner.getRun("pr-stale-owned").activeRemoteJobId, "");
  assert.equal(runner.getRun("pr-stale-owned").activeRemoteClipFile, "");

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("pipeline-runner auto-steps down resolution on CUDA OOM and retries cleanly", async () => {
  const tmp = makeTmpDir("pr-oom-");
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pipeline-runs.json");
  seedProject(store, "oom-gpu", "local-video");

  const widths = [];
  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    vramWaitMs: 200,
    vramPollMs: 20,
    autoTickOnEnqueue: false,
    localVideoClient: {
      evictOllamaVram: async () => ({ evicted: 1 }),
      waitForVram: async () => ({ ok: true, vramFreeMB: 2500 }),
      submitClip: async ({ width }) => {
        widths.push(width);
        return { ok: true, jobId: `lv-oom-${widths.length}`, submitUrl: "http://127.0.0.1:9", engine: "ltx-i2v", durationSec: 4.3, job: { id: `lv-oom-${widths.length}`, status: "queued" } };
      },
      waitAndDownloadClip: async ({ outPath }) => {
        if (widths.length === 1) throw new Error("OutOfMemoryError: CUDA out of memory");
        fs.writeFileSync(outPath, Buffer.alloc(2048, 4));
        return { ok: true, outPath };
      },
    },
  });

  const { run } = runner.enqueueProject({ projectId: "oom-gpu", engine: "local-video", autoPublish: false });
  await runner.tick(); // queued -> rendering_clips
  await runner.tick(); // OOM at 512 -> step down -> retry at 448 -> success!
  assert.deepEqual(widths, [512, 448]);
  assert.equal(runner.getRun(run.id).stage, "building_final");
  assert.equal(store.getProject("oom-gpu").storyboard.scenes[0].visual.width, 448);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("video-studio HTTP routes expose /api/pipeline/runs, enqueue-pair, retry, cancel, and dashboard pipelineRuns", async () => {
  const tmp = makeTmpDir("pr-http-");
  const app = createVideoStudioApp({
    port: 0,
    dataDir: path.join(tmp, "data"),
    videoConfigPath: path.join(tmp, "video-config.json"),
    pipelineRunsPath: path.join(tmp, "pipeline-runs.json"),
    disableBurnerLoop: true,
    disablePipelineRunner: true,
    localVideoClient: { getStatus: async () => ({ ok: false }) },
    veoClient: { getStatus: () => ({ ok: true, configured: true, budget: {} }) },
    voiceClient: { listVoices: async () => ({ cloneOk: true, kokoroOk: true, cloned: [] }) },
  });
  const info = await app.start();
  try {
    const base = `http://127.0.0.1:${info.port}/video-studio`;
    await fetch(`${base}/api/projects`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "p-o", title: "O", format: "9:16" }) });
    await fetch(`${base}/api/projects`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "p-g", title: "G", format: "9:16" }) });

    const pairRes = await fetch(`${base}/api/pipeline/runs/enqueue-pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ omniProjectId: "p-o", gpuProjectId: "p-g" }),
    });
    assert.equal(pairRes.status, 201);
    const pair = await pairRes.json();
    assert.equal(pair.runs.length, 2);

    const cancelRes = await fetch(`${base}/api/pipeline/runs/${pair.runs[0].id}/cancel`, { method: "POST", body: "{}" });
    assert.equal(cancelRes.status, 200);
    assert.equal((await cancelRes.json()).run.stage, "cancelled");

    const retryRes = await fetch(`${base}/api/pipeline/runs/${pair.runs[0].id}/retry`, { method: "POST", body: "{}" });
    assert.equal(retryRes.status, 200);
    assert.equal((await retryRes.json()).run.stage, "rendering_clips");

    const dash = await (await fetch(`${base}/api/pipeline/dashboard`)).json();
    assert.equal(dash.pipelineRuns.length, 2);
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("pipeline-runner detects severity=fail/scope checks and auto-heals slow pacing-wpm", async () => {
  const tmp = makeTmpDir("pr-pace-");
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pipeline-runs.json");
  const proj = seedProject(store, "pace-omni", "omni-video");
  const b = makeFakeBuild(proj);
  store.updateMeta("pace-omni", { latestBuild: b, builds: [b] });

  let auditCall = 0;
  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    autoTickOnEnqueue: false,
    auditBuildFn: () => {
      auditCall += 1;
      if (auditCall === 1) {
        return {
          passed: false,
          score: 72,
          grade: "C",
          summaryMetrics: { avgWpm: 120 },
          sceneMatrix: [{ sceneId: "s01-hook", wpm: 90 }],
          checks: [
            {
              id: "pacing-wpm-s01-hook",
              scope: "s01-hook",
              severity: "fail",
              category: "retention-pacing",
              message: "Scene 's01-hook' narration pace is 90 WPM (target 140-160 WPM).",
            },
          ],
        };
      }
      return {
        passed: true,
        score: 96,
        grade: "A",
        summaryMetrics: { avgWpm: 146 },
        sceneMatrix: [{ sceneId: "s01-hook", wpm: 142 }],
        checks: [],
      };
    },
    auditTruthFn: () => ({ passed: true, score: 100 }),
    auditPackagingFn: () => ({ score: 100, failCount: 0 }),
  });

  const { run } = runner.enqueueProject({ projectId: "pace-omni", engine: "omni-video", autoPublish: false });
  run.stage = "verifying_gates";
  await runner.tick();

  assert.deepEqual(run.gateSummary.auditFails, ["pacing-wpm-s01-hook(s01-hook)"]);
  assert.equal(run.voiceHealAttempts, 1);
  assert.equal(run.stage, "building_final");
  const healedSb = store.getProject("pace-omni").storyboard;
  assert.ok(healedSb.voice.speed > 1.0, `expected voice.speed > 1.0, got ${healedSb.voice.speed}`);
  assert.ok(healedSb.scenes[0].speed > 1.0, `expected scene.speed > 1.0, got ${healedSb.scenes[0].speed}`);

  // Simulate rebuild completed and verify next gate pass advances to scheduling_youtube
  run.stage = "verifying_gates";
  await runner.tick();
  assert.equal(run.stage, "scheduling_youtube");
  assert.equal(run.gateSummary.auditScore, 96);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("pipeline-runner keeps GPU challenger local-only when publishChallenger is false", async () => {
  const tmp = makeTmpDir("pr-no-pub-chal-");
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pipeline-runs.json");
  const omniProj = seedProject(store, "solo-omni", "omni-video");
  const gpuProj = seedProject(store, "solo-gpu", "local-video");
  const ob = makeFakeBuild(omniProj);
  const gb = makeFakeBuild(gpuProj);
  store.updateMeta("solo-omni", { latestBuild: ob, builds: [ob] });
  store.updateMeta("solo-gpu", { latestBuild: gb, builds: [gb] });

  const published = [];
  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    autoTickOnEnqueue: false,
    dailyPipeline: {
      getConfig: () => ({
        publishChallenger: false,
        challengerPrivacyStatus: "",
        scheduleTimezone: "America/New_York",
        omniPublishTime: "11:30",
        challengerPublishTime: "17:30",
      }),
    },
    youtube: {
      publishDraft: async ({ meta, privacyStatus, publishAt, allowPublic }) => {
        published.push({ id: meta.id, privacyStatus, publishAt, allowPublic });
        return { ok: true, videoId: `yt-${meta.id}`, privacyStatus, publishAt, scheduled: Boolean(publishAt), url: `https://youtu.be/yt-${meta.id}` };
      },
    },
  });

  const enq = runner.enqueuePair({
    omniProjectId: "solo-omni",
    gpuProjectId: "solo-gpu",
    omniPublishAt: "2099-01-01T16:30:00.000Z",
    challengerPublishAt: "2099-01-01T22:30:00.000Z",
    autoPublish: true,
    allowPublic: true,
  });
  const [omniRun, gpuRun] = enq.runs;
  assert.equal(omniRun.autoPublish, true);
  assert.equal(gpuRun.autoPublish, false);
  assert.equal(gpuRun.allowPublic, false);
  assert.equal(gpuRun.publishAt, "");

  // Simulate both reaching scheduling_youtube (also exercises belt-and-suspenders guard on GPU)
  omniRun.stage = "scheduling_youtube";
  await runner.tick();
  gpuRun.stage = "scheduling_youtube";
  gpuRun.autoPublish = true; // even if an older handoff set autoPublish: true
  await runner.tick();

  assert.equal(omniRun.stage, "completed");
  assert.equal(gpuRun.stage, "completed");
  assert.match(gpuRun.lastMessage, /publishChallenger disabled/);
  assert.equal(published.length, 1);
  assert.equal(published[0].id, "solo-omni");

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("pipeline-runner uploads GPU challenger unlisted without publishAt when challengerPrivacyStatus is unlisted", async () => {
  const tmp = makeTmpDir("pr-unlisted-chal-");
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pipeline-runs.json");
  const gpuProj = seedProject(store, "unlisted-gpu", "local-video");
  const gb = makeFakeBuild(gpuProj);
  store.updateMeta("unlisted-gpu", { latestBuild: gb, builds: [gb] });

  const published = [];
  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    autoTickOnEnqueue: false,
    dailyPipeline: {
      getConfig: () => ({
        publishChallenger: true,
        challengerPrivacyStatus: "unlisted",
        scheduleTimezone: "America/New_York",
        omniPublishTime: "11:30",
        challengerPublishTime: "17:30",
      }),
    },
    youtube: {
      publishDraft: async ({ meta, privacyStatus, publishAt, allowPublic }) => {
        published.push({ id: meta.id, privacyStatus, publishAt, allowPublic });
        return { ok: true, videoId: `yt-${meta.id}`, privacyStatus, publishAt: publishAt || null, scheduled: false, url: `https://youtu.be/yt-${meta.id}` };
      },
    },
  });

  const enq = runner.enqueuePair({
    gpuProjectId: "unlisted-gpu",
    challengerPublishAt: "2099-01-01T22:30:00.000Z",
    autoPublish: true,
    allowPublic: true,
  });
  const gpuRun = enq.runs[0];
  assert.equal(gpuRun.autoPublish, true);
  assert.equal(gpuRun.privacyStatus, "unlisted");
  assert.equal(gpuRun.publishAt, "");
  assert.equal(gpuRun.allowPublic, false);

  gpuRun.stage = "scheduling_youtube";
  await runner.tick();
  assert.equal(gpuRun.stage, "completed");
  assert.match(gpuRun.lastMessage, /Uploaded to YouTube \(unlisted\)/);
  assert.equal(published.length, 1);
  assert.equal(published[0].privacyStatus, "unlisted");
  assert.equal(published[0].publishAt, "");
  assert.equal(published[0].allowPublic, false);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("pipeline-runner auto-heals combined inter-scene pitch drift and fast pacing-wpm in one pass", async () => {
  const tmp = makeTmpDir("pr-combo-voice-");
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pipeline-runs.json");
  const proj = seedProject(store, "combo-omni", "omni-video");
  const sb = proj.storyboard;
  sb.voice.speed = 1.0;
  sb.voiceLock = { enforce: true, anchorSeed: 42, allowPitchShift: false };
  sb.scenes[0].seed = 42;
  sb.scenes[0].speed = 1.0;
  store.saveStoryboard("combo-omni", sb);
  const b = makeFakeBuild(proj);
  store.updateMeta("combo-omni", { latestBuild: b, builds: [b] });

  let auditCall = 0;
  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    autoTickOnEnqueue: false,
    auditBuildFn: () => {
      auditCall += 1;
      if (auditCall === 1) {
        return {
          passed: false,
          score: 62,
          grade: "D",
          summaryMetrics: { avgWpm: 172 },
          sceneMatrix: [{ sceneId: "s01-hook", wpm: 217 }],
          checks: [
            {
              id: "audio-adj-f0-s01-hook",
              scope: "s01-hook",
              severity: "fail",
              category: "inter-scene-voice-drift",
              message: "Voice pitch jumps -3.67 st entering 's01-hook'.",
            },
            {
              id: "pacing-wpm-s01-hook",
              scope: "s01-hook",
              severity: "fail",
              category: "retention-pacing",
              message: "Scene 's01-hook' narration pace is 217 WPM (target 140-160 WPM).",
            },
          ],
        };
      }
      return {
        passed: true,
        score: 94,
        grade: "A",
        summaryMetrics: { avgWpm: 152 },
        sceneMatrix: [{ sceneId: "s01-hook", wpm: 155 }],
        checks: [],
      };
    },
    auditTruthFn: () => ({ passed: true, score: 100 }),
    auditPackagingFn: () => ({ score: 92, failCount: 0 }),
  });

  const { run } = runner.enqueueProject({ projectId: "combo-omni", engine: "omni-video", autoPublish: false });
  run.stage = "verifying_gates";
  await runner.tick();

  assert.equal(run.voiceHealAttempts, 1);
  assert.equal(run.stage, "building_final");
  const healedSb = store.getProject("combo-omni").storyboard;
  assert.equal(healedSb.scenes[0].seed, 45, "expected sc.seed bumped from 42 to 45");
  assert.ok(healedSb.scenes[0].speed < 1.0, `expected sc.speed < 1.0, got ${healedSb.scenes[0].speed}`);

  run.stage = "verifying_gates";
  await runner.tick();
  assert.equal(run.stage, "scheduling_youtube");
  assert.equal(run.gateSummary.auditScore, 94);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("/api/youtube/stats reconciles stale scheduled privacyStatus to live YouTube public status", async () => {
  const tmp = makeTmpDir("yt-reconcile-");
  const dataDir = path.join(tmp, "data");
  const store = createProjectStore({ dataDir });
  seedProject(store, "sched-pub", "omni-video");
  store.updateMeta("sched-pub", {
    status: "published-youtube",
    youtube: {
      ok: true,
      videoId: "W2yqjD8NsI0",
      accountId: "slopaioftheday",
      privacyStatus: "private",
      publishAt: "2026-12-21T16:30:00.000Z",
      scheduled: true,
      url: "https://youtu.be/W2yqjD8NsI0",
    },
    youtubeAccounts: {
      slopaioftheday: {
        ok: true,
        videoId: "W2yqjD8NsI0",
        accountId: "slopaioftheday",
        privacyStatus: "private",
        publishAt: "2026-12-21T16:30:00.000Z",
        scheduled: true,
        url: "https://youtu.be/W2yqjD8NsI0",
      },
    },
  });

  const app = createVideoStudioApp({
    port: 0,
    dataDir,
    videoConfigPath: path.join(tmp, "video-config.json"),
    pipelineRunsPath: path.join(tmp, "pipeline-runs.json"),
    disableBurnerLoop: true,
    disablePipelineRunner: true,
    localVideoClient: { getStatus: async () => ({ ok: false }) },
    veoClient: { getStatus: () => ({ ok: true, configured: true, budget: {} }) },
    voiceClient: { listVoices: async () => ({ cloneOk: true, kokoroOk: true, cloned: [] }) },
    youtube: {
      fetchChannelStats: async () => ({
        ok: true,
        accountId: "slopaioftheday",
        channelId: "UCKtVFGcd5kkb5igSX7B-TXw",
        channelTitle: "Slop Day",
        subscribers: 4,
        views: 3680,
        videoCount: 1,
      }),
      fetchVideoStats: async () => ({
        W2yqjD8NsI0: {
          views: "123",
          likes: "5",
          comments: "0",
          privacyStatus: "public",
          publishAt: null,
        },
      }),
    },
  });
  const info = await app.start();
  try {
    const base = `http://127.0.0.1:${info.port}/video-studio`;
    const stats = await (await fetch(`${base}/api/youtube/stats?accountId=slopaioftheday`)).json();
    assert.equal(stats.ok, true);
    assert.equal(stats.videos.publishedPublic, 1);

    const updated = store.getProject("sched-pub");
    assert.equal(updated.youtube.privacyStatus, "public");
    assert.equal(updated.youtube.scheduled, false);
    assert.equal(updated.youtube.url, "https://youtu.be/W2yqjD8NsI0");
    assert.equal(updated.youtubeAccounts.slopaioftheday.privacyStatus, "public");
    assert.equal(updated.youtubeAccounts.slopaioftheday.scheduled, false);
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("pipeline-runner defaults 16:9 local-video to 768x448 and steps down landscape on OOM", async () => {
  const tmp = makeTmpDir("pr-oom-16x9-");
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pipeline-runs.json");
  const proj = store.createProject({
    id: "oom-16x9",
    title: "Landscape OOM Test",
    topic: "Barreleye",
    format: "16:9",
  });
  store.saveStoryboard("oom-16x9", {
    version: 1,
    title: "Landscape OOM Test",
    format: "16:9",
    fps: 24,
    scenes: [
      {
        id: "s01-hook",
        chapter: "Hook",
        narration: "Test landscape clip.",
        pauseAfterSec: 0.25,
        visual: { type: "local-video", engine: "ltx-i2v", src: "clip-01.mp4", keyframe: "kf-01.jpg", durationSec: 5.0 },
      },
    ],
  });
  fs.writeFileSync(path.join(proj.assetsDir, "kf-01.jpg"), Buffer.from("fake-jpg"));

  const dims = [];
  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    vramWaitMs: 200,
    vramPollMs: 20,
    autoTickOnEnqueue: false,
    localVideoClient: {
      evictOllamaVram: async () => ({ evicted: 1 }),
      waitForVram: async () => ({ ok: true, vramFreeMB: 2500 }),
      submitClip: async ({ aspectRatio, width, height }) => {
        dims.push([aspectRatio, width, height]);
        return { ok: true, jobId: `lv-16x9-${dims.length}`, submitUrl: "http://127.0.0.1:9", engine: "ltx-i2v", durationSec: 5.0, job: { id: `lv-16x9-${dims.length}`, status: "queued" } };
      },
      waitAndDownloadClip: async ({ outPath }) => {
        if (dims.length === 1) throw new Error("OutOfMemoryError: CUDA out of memory");
        fs.writeFileSync(outPath, Buffer.alloc(2048, 5));
        return { ok: true, outPath };
      },
    },
  });

  const { run } = runner.enqueueProject({ projectId: "oom-16x9", engine: "local-video", autoPublish: false });
  await runner.tick();
  await runner.tick();
  assert.deepEqual(dims, [["16:9", 768, 448], ["16:9", 640, 384]]);
  assert.equal(runner.getRun(run.id).stage, "building_final");
  const savedV = store.getProject("oom-16x9").storyboard.scenes[0].visual;
  assert.equal(savedV.width, 640);
  assert.equal(savedV.height, 384);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("pipeline-runner supports layered-2d bypass, hybrid-longform Omni clips, and 16:9 longFormPublishTime", async () => {
  const tmp = makeTmpDir("pr-hybrid-");
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pipeline-runs.json");

  // 1. Pure layered-2d skips clip rendering straight to building_final
  store.createProject({ id: "pure-2d", title: "Pure 2D Hub", format: "16:9" });
  store.saveStoryboard("pure-2d", {
    version: 1,
    title: "Pure 2D Hub",
    format: "16:9",
    scenes: [{ id: "s1", narration: "Hello.", visual: { type: "motion-html", htmlSrc: "scene1.html" } }],
  });

  // 2. Hybrid long-form renders ONLY veo-video scenes with 16:9 aspectRatio
  const hybridProj = store.createProject({ id: "hybrid-hub", title: "Hybrid 10m Hub", format: "16:9" });
  store.saveStoryboard("hybrid-hub", {
    version: 1,
    title: "Hybrid 10m Hub",
    format: "16:9",
    scenes: [
      { id: "s1", narration: "Hook.", visual: { type: "veo-video", src: "hook.mp4", durationSec: 5, prompt: "Deep sea" } },
      { id: "s2", narration: "Body.", visual: { type: "motion-html", htmlSrc: "scene2.html" } },
    ],
  });
  fs.writeFileSync(path.join(hybridProj.assetsDir, "hook.mp4"), Buffer.alloc(2048, 1));

  let veoCalls = [];
  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    autoTickOnEnqueue: false,
    dailyPipeline: { getConfig: () => ({ omniResolution: "720p", longFormPublishTime: "14:00", scheduleTimezone: "America/New_York" }) },
    veoClient: {
      renderBatch: async (args) => {
        veoCalls.push(args);
        return { renderedCount: 0, cachedCount: args.clips.length };
      },
    },
  });

  const r1 = runner.enqueueProject({ projectId: "pure-2d", autoPublish: false });
  assert.equal(r1.run.engine, "layered-2d");
  await runner.tick();
  await runner.tick();
  assert.equal(runner.getRun(r1.run.id).stage, "building_final");

  // Cancel r1 so tick picks up r2
  runner.cancelRun(r1.run.id);
  const r2 = runner.enqueueProject({ projectId: "hybrid-hub", autoPublish: false });
  assert.equal(r2.run.engine, "hybrid-longform");
  await runner.tick();
  await runner.tick();
  assert.equal(veoCalls.length, 1);
  assert.equal(veoCalls[0].aspectRatio, "16:9");
  assert.equal(veoCalls[0].clips.length, 1);
  assert.equal(runner.getRun(r2.run.id).stage, "building_final");

  // 3. Hybrid long-form auto-falls back unrendered veo-video hook clips to Local GPU Worker on Omni HTTP 429
  const fbProj = store.createProject({ id: "hybrid-429", title: "Hybrid 429 Fallback", format: "16:9" });
  store.saveStoryboard("hybrid-429", {
    version: 1,
    title: "Hybrid 429 Fallback",
    format: "16:9",
    styleLock: { allowedVisualTypes: ["motion-html", "veo-video"] },
    thumbnail: { bgImage: "thumb-hero.jpg" },
    scenes: [
      { id: "s1", narration: "Hook.", visual: { type: "veo-video", src: "hook-429.mp4", durationSec: 5, prompt: "Abyssal vent" } },
      { id: "s2", narration: "Body.", visual: { type: "motion-html", htmlSrc: "scene2.html" } },
    ],
  });
  fs.writeFileSync(path.join(fbProj.assetsDir, "thumb-hero.jpg"), Buffer.from("fake-jpg"));

  let localSubmitted = null;
  const runner429 = createPipelineRunner({
    store,
    statePath: path.join(tmp, "pr-429.json"),
    pollIntervalMs: 60000,
    vramWaitMs: 200,
    vramPollMs: 20,
    autoTickOnEnqueue: false,
    dailyPipeline: { getConfig: () => ({ omniResolution: "720p", longFormPublishTime: "14:00", scheduleTimezone: "America/New_York" }) },
    veoClient: {
      renderBatch: async () => {
        throw new Error("Gemini Omni submit failed: HTTP 429 — Rate limit exceeded (40 requests per day)");
      },
    },
    localVideoClient: {
      evictOllamaVram: async () => ({ evicted: 1 }),
      waitForVram: async () => ({ ok: true, vramFreeMB: 3000 }),
      submitClip: async (args) => {
        localSubmitted = args;
        return { ok: true, jobId: "lv-429-1", submitUrl: "http://127.0.0.1:9", engine: "ltx-i2v", durationSec: 5, job: { id: "lv-429-1", status: "queued" } };
      },
      waitAndDownloadClip: async ({ outPath }) => {
        fs.writeFileSync(outPath, Buffer.alloc(2048, 7));
        return { ok: true, outPath };
      },
    },
  });
  const r3 = runner429.enqueueProject({ projectId: "hybrid-429", autoPublish: false });
  assert.equal(r3.run.engine, "hybrid-longform");
  await runner429.tick();
  await runner429.tick();
  assert.ok(localSubmitted, "expected local GTX 1070 fallback clip submission");
  assert.equal(localSubmitted.width, 768);
  assert.equal(localSubmitted.height, 448);
  assert.equal(localSubmitted.aspectRatio, "16:9");
  assert.equal(runner429.getRun(r3.run.id).stage, "building_final");
  const updatedSb = store.getProject("hybrid-429").storyboard;
  assert.equal(updatedSb.scenes[0].visual.type, "local-video");
  assert.ok(updatedSb.styleLock.allowedVisualTypes.includes("local-video"));

  // 4. Verify enqueuePair deprioritizes non-publishing local challengers behind publishing hubs (priority 5 vs 2)
  const pLocalOnly = runner.enqueuePair({
    gpuProjectId: "hybrid-hub",
    publishChallenger: false,
  });
  assert.equal(pLocalOnly.runs[0].priority, 5);
  const pPub = runner.enqueuePair({
    gpuProjectId: "pure-2d",
    publishChallenger: true,
    challengerPrivacyStatus: "public",
  });
  assert.equal(pPub.runs[0].priority, 2);

  // 5. Verify omni-video HTTP 429 seamlessly falls back unrendered clips to Colab GPU (ltx2-i2v)
  const omniProj = store.createProject({ id: "omni-429-colab", title: "Tube Worm", format: "9:16" });
  store.saveStoryboard("omni-429-colab", {
    version: 1,
    title: "Tube Worm",
    format: "9:16",
    styleLock: { allowedVisualTypes: ["veo-video"] },
    scenes: [
      { id: "s1", narration: "Cached.", visual: { type: "veo-video", src: "c1.mp4", durationSec: 4, prompt: "A" } },
      { id: "s2", narration: "Fallback.", visual: { type: "veo-video", src: "c2.mp4", keyframe: "kf2.jpg", durationSec: 4, prompt: "B" } },
    ],
  });
  fs.writeFileSync(path.join(omniProj.assetsDir, "c1.mp4"), Buffer.alloc(2048, 2));
  fs.writeFileSync(path.join(omniProj.assetsDir, "kf2.jpg"), Buffer.from("jpg"));

  let colabCall = null;
  const runnerColab = createPipelineRunner({
    store,
    statePath: path.join(tmp, "pr-colab.json"),
    pollIntervalMs: 60000,
    autoTickOnEnqueue: false,
    veoClient: {
      renderBatch: async () => {
        throw new Error("HTTP 429 — Rate limit exceeded (40 requests per day)");
      },
    },
    colabClient: {
      renderBatch: async (args) => {
        colabCall = args;
        fs.writeFileSync(path.join(args.assetsDir, "c2.mp4"), Buffer.alloc(2048, 3));
        return { renderedCount: 1, cachedCount: 0 };
      },
    },
  });
  const rColab = runnerColab.enqueueProject({ projectId: "omni-429-colab", autoPublish: false });
  assert.equal(rColab.run.engine, "omni-video");
  await runnerColab.tick();
  await runnerColab.tick();
  assert.ok(colabCall, "expected Colab GPU fallback call");
  assert.equal(colabCall.engine, "ltx2-i2v");
  assert.equal(colabCall.clips.length, 1);
  assert.equal(colabCall.clips[0].outputFile, "c2.mp4");
  assert.equal(runnerColab.getRun(rColab.run.id).stage, "building_final");
  assert.equal(store.getProject("omni-429-colab").storyboard.scenes[1].visual.type, "colab-video");

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("pipeline-runner retryRun resumes at rendering_clips without build, pickNextRun favors higher priority, and scheduling calls syncProjects", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-pr-fixes-"));
  const store = createProjectStore({ dataDir: tmp });

  // Project A (priority 2, active rendering_clips)
  store.createProject({ id: "p-local-p2", title: "Local Challenger P2", format: "9:16" });
  store.saveStoryboard("p-local-p2", {
    version: 1,
    title: "Local Challenger P2",
    format: "9:16",
    scenes: [{ id: "s1", narration: "Local.", visual: { type: "local-video", src: "c1.mp4", durationSec: 4 } }],
  });

  // Project B (priority 1, Omni 429 before any build exists)
  store.createProject({ id: "p-omni-p1", title: "Omni Primary P1", format: "9:16" });
  store.saveStoryboard("p-omni-p1", {
    version: 1,
    title: "Omni Primary P1",
    format: "9:16",
    scenes: [{ id: "s1", narration: "Omni.", visual: { type: "veo-video", src: "c1.mp4", durationSec: 4 } }],
  });

  let omniCalls = 0;
  let localCalls = 0;
  let syncProjectsCalledWith = null;
  const runner = createPipelineRunner({
    store,
    statePath: path.join(tmp, "pr-fixes.json"),
    pollIntervalMs: 60000,
    vramWaitMs: 100,
    vramPollMs: 10,
    autoTickOnEnqueue: false,
    dailyPipeline: { getConfig: () => ({ omniResolution: "720p", scheduleTimezone: "America/New_York" }) },
    veoClient: {
      renderBatch: async ({ assetsDir }) => {
        omniCalls += 1;
        if (omniCalls === 1) throw new Error("HTTP 429 rate limit exceeded");
        fs.writeFileSync(path.join(assetsDir, "c1.mp4"), Buffer.alloc(2048, 2));
        return { ok: true, renderedCount: 1, cachedCount: 0 };
      },
    },
    localVideoClient: {
      evictOllamaVram: async () => ({}),
      waitForVram: async () => ({ ok: true, vramFreeMB: 3000 }),
      submitClip: async () => {
        localCalls += 1;
        return { ok: true, jobId: "lv-p2", submitUrl: "http://127.0.0.1:9", engine: "ltx-i2v", durationSec: 4, job: { id: "lv-p2", status: "queued" } };
      },
      waitAndDownloadClip: async ({ outPath }) => {
        fs.writeFileSync(outPath, Buffer.alloc(2048, 3));
        return { ok: true, outPath };
      },
    },
    assembler: {
      buildProject: async (pid) => {
        const p = store.getProject(pid);
        const b = makeFakeBuild(p);
        store.updateMeta(pid, { latestBuild: b, builds: [...(p.builds || []), b] });
        return b;
      },
    },
    auditBuildFn: () => ({ ok: true, score: 95, grade: "A", passed: true, checks: [] }),
    auditTruthFn: () => ({ ok: true, score: 100, passed: true, checks: [] }),
    auditPackagingFn: () => ({ ok: true, score: 95, failCount: 0, checks: [] }),
    youtube: {
      publishDraft: async ({ meta, publishAt }) => {
        store.updateMeta(meta.id, { youtube: { videoId: "vid123", url: "https://youtu.be/vid123", privacyStatus: "private", publishAt } });
        return { ok: true, videoId: "vid123", url: "https://youtu.be/vid123", privacyStatus: "private", publishAt, scheduled: true };
      },
      fetchVideoStats: async () => ({ vid123: { views: 42 } }),
    },
    workbench: {
      syncProjects: async (projects, opts) => {
        syncProjectsCalledWith = { count: projects.length, stats: opts.statsByVideoId };
        return { ok: true, rowCount: projects.length };
      },
    },
  });

  // Enqueue p-local-p2 (priority 2) first, and put it into rendering_clips by failing p-omni-p1 first
  const rOmni = runner.enqueueProject({ projectId: "p-omni-p1", engine: "omni-video", priority: 1, autoPublish: true, allowPublic: true });
  const rLocal = runner.enqueueProject({ projectId: "p-local-p2", engine: "local-video", priority: 2, autoPublish: false });

  // Tick 1: rOmni queued -> rendering_clips; Tick 2: rOmni hits 429 -> needs_attention (no builds)
  await runner.tick();
  await runner.tick();
  assert.equal(runner.getRun(rOmni.run.id).stage, "needs_attention");

  // Tick 3: rLocal starts (queued -> rendering_clips)
  await runner.tick();
  assert.equal(runner.getRun(rLocal.run.id).stage, "rendering_clips");

  // Retry rOmni: must resume at rendering_clips (NOT verifying_gates) because there is no build yet
  const retried = runner.retryRun(rOmni.run.id);
  assert.equal(retried.run.stage, "rendering_clips");

  // Next tick MUST pick priority 1 rOmni over active priority 2 rLocal
  await runner.tick();
  assert.equal(omniCalls, 2);
  assert.equal(localCalls, 0);
  assert.equal(runner.getRun(rOmni.run.id).stage, "building_final");

  // Advance rOmni through build -> verify -> schedule -> verify workbench.syncProjects called
  await runner.tick(); // building_final -> verifying_gates
  await runner.tick(); // verifying_gates -> scheduling_youtube
  await runner.tick(); // scheduling_youtube -> completed
  assert.equal(runner.getRun(rOmni.run.id).stage, "completed");
  assert.ok(syncProjectsCalledWith, "expected workbench.syncProjects to be called");
  assert.equal(syncProjectsCalledWith.count, 2);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("omni 403 billing alert auto-promotes local-video fallback and salvages missed same-day slot", async () => {
  const tmp = makeTmpDir();
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pr-promote.json");
  seedProject(store, "pair-omni-403", "omni-video");
  seedProject(store, "pair-local-403", "local-video");

  const alerts = [];
  const published = [];
  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    vramWaitMs: 100,
    vramPollMs: 10,
    autoTickOnEnqueue: false,
    onAlert: (a) => alerts.push(a),
    dailyPipeline: {
      getConfig: () => ({
        scheduleTimezone: "America/New_York",
        omniPublishTime: "11:30",
        challengerPublishTime: "17:30",
        publishChallenger: false,
      }),
    },
    veoClient: {
      renderBatch: async () => {
        throw new Error(
          "Gemini Omni submit failed: HTTP 403 — Your billing account has a payment or verification issue."
        );
      },
    },
    localVideoClient: {
      evictOllamaVram: async () => ({}),
      unload: async () => ({ ok: true }),
      waitForVram: async () => ({ ok: true, vramFreeMB: 3000 }),
      submitClip: async () => ({
        ok: true,
        jobId: "lv-403",
        submitUrl: "http://127.0.0.1:9",
        engine: "ltx-i2v",
        durationSec: 4.3,
        job: { id: "lv-403", status: "queued" },
      }),
      waitAndDownloadClip: async ({ outPath }) => {
        fs.writeFileSync(outPath, Buffer.alloc(2048, 4));
        return { ok: true, outPath };
      },
    },
    assembler: {
      buildProject: async (pid) => {
        const p = store.getProject(pid);
        const b = makeFakeBuild(p);
        store.updateMeta(pid, { latestBuild: b, builds: [...(p.builds || []), b] });
        return b;
      },
    },
    auditBuildFn: () => ({ ok: true, score: 92, grade: "A", passed: true, checks: [] }),
    auditTruthFn: () => ({ ok: true, score: 100, passed: true, checks: [] }),
    auditPackagingFn: () => ({ ok: true, score: 95, failCount: 0, checks: [] }),
    youtube: {
      publishDraft: async ({ meta, publishAt }) => {
        published.push({ id: meta.id, publishAt });
        return {
          ok: true,
          videoId: "yt-fallback-1",
          url: "https://youtu.be/yt-fallback-1",
          privacyStatus: "private",
          publishAt,
          scheduled: true,
        };
      },
    },
  });

  // Missed same-day publishAt (2 hours ago in UTC — still same day in America/New_York if early,
  // or compute 1 minute into local today to be timezone-safe across midnight boundaries)
  const nowMs = Date.now();
  const tz = "America/New_York";
  const fmtLocal = (ms) => {
    const parts = {};
    for (const part of new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(ms))) {
      if (part.type !== "literal") parts[part.type] = part.value;
    }
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const todayLocal = fmtLocal(nowMs);
  const candidatePast = nowMs - 2 * 60 * 60 * 1000;
  const missedSameDayIso =
    fmtLocal(candidatePast) === todayLocal
      ? new Date(candidatePast).toISOString()
      : new Date(nowMs - 1000).toISOString();

  const enq = runner.enqueuePair({
    omniProjectId: "pair-omni-403",
    gpuProjectId: "pair-local-403",
    pairId: "pair-403-test",
    omniPublishAt: missedSameDayIso,
    publishChallenger: false,
    autoPublish: true,
    allowPublic: true,
  });
  const omniRun = enq.runs.find((r) => r.engine === "omni-video");
  const localRun = enq.runs.find((r) => r.engine === "local-video");
  assert.equal(localRun.autoPublish, false);

  // Tick 1: omni queued -> rendering_clips; Tick 2: omni hits 403 -> needs_attention + alert + auto-promote local
  await runner.tick();
  await runner.tick();

  assert.equal(runner.getRun(omniRun.id).stage, "needs_attention");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].code, "omni_billing_blocked");
  assert.ok(alerts[0].actionHint.includes("https://aistudio.google.com/billing"));
  assert.equal(alerts[0].fallbackPromoted, true);
  assert.equal(alerts[0].fallbackRunId, localRun.id);
  assert.equal(runner.listAlerts().length, 1);

  const promoted = runner.getRun(localRun.id);
  assert.equal(promoted.autoPublish, true);
  assert.equal(promoted.promotedFromPrimaryId, omniRun.id);
  assert.equal(promoted.publishAt, missedSameDayIso);

  // Advance promoted local run to completion (must bypass publishChallenger: false)
  for (let i = 0; i < 6; i++) await runner.tick();
  const doneLocal = runner.getRun(localRun.id);
  assert.equal(doneLocal.stage, "completed");
  assert.equal(published.length, 1);
  assert.equal(published[0].id, "pair-local-403");
  const pubMs = Date.parse(published[0].publishAt);
  assert.equal(fmtLocal(pubMs), todayLocal, "must salvage same-day slot instead of pushing to tomorrow");
  assert.ok(pubMs >= nowMs + 14 * 60 * 1000 && pubMs <= nowMs + 20 * 60 * 1000, `expected ~now+16m, got ${published[0].publishAt}`);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("startup load() reconciliation auto-promotes in-flight local-video fallback when primary already failed", async () => {
  const tmp = makeTmpDir();
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pr-reconcile.json");
  seedProject(store, "rec-omni", "omni-video");
  seedProject(store, "rec-local", "local-video");

  const seededState = {
    version: 1,
    runs: [
      {
        id: "pr-primary-dead",
        projectId: "rec-omni",
        pairId: "pair-rec",
        engine: "colab-video",
        priority: 1,
        stage: "needs_attention",
        autoPublish: true,
        allowPublic: true,
        publishAt: "2026-12-27T16:30:00.000Z",
        lastError: "HTTP 503",
        logs: [],
        createdAt: "2026-12-27T12:00:00.000Z",
        updatedAt: "2026-12-27T12:10:00.000Z",
      },
      {
        id: "pr-local-live",
        projectId: "rec-local",
        pairId: "pair-rec",
        engine: "local-video",
        priority: 5,
        stage: "rendering_clips",
        autoPublish: false,
        allowPublic: false,
        publishAt: "",
        logs: [],
        createdAt: "2026-12-27T12:00:00.000Z",
        updatedAt: "2026-12-27T12:15:00.000Z",
      },
    ],
  };
  fs.writeFileSync(statePath, JSON.stringify(seededState, null, 2));

  const runner = createPipelineRunner({
    store,
    statePath,
    autoTickOnEnqueue: false,
  });
  const local = runner.getRun("pr-local-live");
  assert.equal(local.autoPublish, true);
  assert.equal(local.allowPublic, true);
  assert.equal(local.promotedFromPrimaryId, "pr-primary-dead");
  assert.equal(local.publishAt, "2026-12-27T16:30:00.000Z");
  assert.equal(local.priority, 2);

  // Verify reconciliation was persisted to disk
  const disk = JSON.parse(fs.readFileSync(statePath, "utf8"));
  const diskLocal = disk.runs.find((r) => r.id === "pr-local-live");
  assert.equal(diskLocal.autoPublish, true);
  assert.equal(diskLocal.promotedFromPrimaryId, "pr-primary-dead");

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("thermal safety abort alerts, unloads GPU, cools down, preserves cached clips, and retries", async () => {
  const tmp = makeTmpDir();
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pr-thermal.json");
  const proj = seedProject(store, "thermal-local", "local-video");

  // Add a second scene and pre-cache clip-01.mp4 so we prove clip 1 is preserved
  const sb = store.getProject("thermal-local").storyboard;
  sb.scenes.push({
    id: "s02-thermal",
    chapter: "Body",
    narration: "Second clip hits thermal spike once then recovers.",
    pauseAfterSec: 0.2,
    seed: 43,
    visual: { type: "local-video", engine: "ltx-i2v", src: "clip-02.mp4", keyframe: "kf-01.jpg", width: 512, height: 896, durationSec: 4 },
  });
  store.saveStoryboard("thermal-local", sb);
  fs.writeFileSync(path.join(proj.assetsDir, "clip-01.mp4"), Buffer.alloc(2048, 7));

  const alerts = [];
  let submitCount = 0;
  let unloadCount = 0;
  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    vramWaitMs: 100,
    vramPollMs: 10,
    thermalCooldownMs: 10,
    autoTickOnEnqueue: false,
    onAlert: (a) => alerts.push(a),
    localVideoClient: {
      evictOllamaVram: async () => ({}),
      unload: async () => {
        unloadCount += 1;
        return { ok: true };
      },
      waitForVram: async () => ({ ok: true, vramFreeMB: 3000 }),
      submitClip: async () => {
        submitCount += 1;
        return {
          ok: true,
          jobId: `lv-th-${submitCount}`,
          submitUrl: "http://127.0.0.1:9",
          engine: "ltx-i2v",
          durationSec: 4,
          job: { id: `lv-th-${submitCount}`, status: "queued" },
        };
      },
      waitAndDownloadClip: async ({ outPath }) => {
        if (submitCount === 1) {
          throw new Error("RuntimeError: Thermal safety abort during upscale 68/81: GPU=85C CPU=84C");
        }
        fs.writeFileSync(outPath, Buffer.alloc(2048, 9));
        return { ok: true, outPath };
      },
    },
  });

  const enq = runner.enqueueProject({ projectId: "thermal-local", engine: "local-video", autoPublish: false });
  await runner.tick(); // queued -> rendering_clips
  await runner.tick(); // clip-01 cached, clip-02 thermal abort -> unload + cooldown + retry -> success

  const run = runner.getRun(enq.run.id);
  assert.equal(run.stage, "building_final");
  assert.equal(submitCount, 2, "must only submit clip-02 (twice), never re-render cached clip-01");
  assert.ok(unloadCount >= 1, "must unload GPU on thermal abort");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].severity, "warn");
  assert.equal(alerts[0].code, "thermal_abort");
  assert.ok(fs.existsSync(path.join(proj.assetsDir, "clip-01.mp4")));
  assert.ok(fs.existsSync(path.join(proj.assetsDir, "clip-02.mp4")));
  assert.ok(run.logs.some((l) => /Thermal spike on clip-02\.mp4/.test(l)));

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("detectEngineFromProject returns hybrid-local-paper and renders only local-video clips", async () => {
  const tmp = makeTmpDir();
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pr-hybrid-paper.json");
  const proj = seedProject(store, "hybrid-paper-short", "local-video");

  const sb = store.getProject("hybrid-paper-short").storyboard;
  sb.styleLock = { theme: "paper-craft", visualFamily: "hybrid-local-paper", allowedVisualTypes: ["motion-html", "local-video"] };
  sb.scenes = [
    {
      id: "s01-paper",
      chapter: "Hook",
      narration: "Articulated cardstock hook scene.",
      pauseAfterSec: 0.2,
      visual: { type: "motion-html", htmlSrc: "s01.html", durationSec: 3.5 },
    },
    {
      id: "s02-gpu",
      chapter: "Hero",
      narration: "Atmospheric GTX 1070 hero clip.",
      pauseAfterSec: 0.2,
      visual: { type: "local-video", engine: "ltx-i2v", src: "clip-02.mp4", keyframe: "kf-01.jpg", width: 512, height: 896, durationSec: 3.8 },
    },
  ];
  store.saveStoryboard("hybrid-paper-short", sb);

  let submitted = 0;
  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    vramWaitMs: 100,
    vramPollMs: 10,
    autoTickOnEnqueue: false,
    localVideoClient: {
      evictOllamaVram: async () => ({}),
      unload: async () => ({ ok: true }),
      waitForVram: async () => ({ ok: true, vramFreeMB: 3000 }),
      submitClip: async () => {
        submitted += 1;
        return {
          ok: true,
          jobId: "lv-hp-1",
          submitUrl: "http://127.0.0.1:9",
          engine: "ltx-i2v",
          durationSec: 3.8,
          job: { id: "lv-hp-1", status: "queued" },
        };
      },
      waitAndDownloadClip: async ({ outPath }) => {
        fs.writeFileSync(outPath, Buffer.alloc(2048, 5));
        return { ok: true, outPath };
      },
    },
  });

  const detected = runner.detectEngineFromProject(store.getProject("hybrid-paper-short"));
  assert.equal(detected, "hybrid-local-paper");

  const enq = runner.enqueueProject({ projectId: "hybrid-paper-short", autoPublish: false });
  assert.equal(enq.run.engine, "hybrid-local-paper");
  await runner.tick(); // queued -> rendering_clips
  await runner.tick(); // renders only clip-02.mp4 -> building_final
  const run = runner.getRun(enq.run.id);
  assert.equal(submitted, 1);
  assert.equal(run.stage, "building_final");
  assert.ok(fs.existsSync(path.join(proj.assetsDir, "clip-02.mp4")));

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("pipeline-runner auto-heals warn-only voice pitch and pacing checks when audit score < minAuditScore", async () => {
  const tmp = makeTmpDir();
  const store = createProjectStore({ dataDir: tmp });
  const statePath = path.join(tmp, "pr-warn-heal.json");
  const proj = seedProject(store, "warn-heal-short", "local-video");

  const sb = store.getProject("warn-heal-short").storyboard;
  sb.scenes = [
    {
      id: "s01-hook",
      chapter: "Hook",
      narration: "Hook scene with intra pitch shift.",
      seed: 42,
      speed: 1,
      visual: { type: "local-video", engine: "ltx-i2v", src: "clip-01.mp4", keyframe: "kf-01.jpg", durationSec: 3.5 },
    },
    {
      id: "s02-slow",
      chapter: "Slow",
      narration: "Slow scene with adjacent jump.",
      seed: 48,
      speed: 1,
      visual: { type: "local-video", engine: "ltx-i2v", src: "clip-02.mp4", keyframe: "kf-01.jpg", durationSec: 4 },
    },
    {
      id: "s03-fast",
      chapter: "Fast",
      narration: "Fast scene needing slowdown.",
      seed: 49,
      speed: 1,
      visual: { type: "local-video", engine: "ltx-i2v", src: "clip-03.mp4", keyframe: "kf-01.jpg", durationSec: 3.5 },
    },
  ];
  store.saveStoryboard("warn-heal-short", sb);
  for (const f of ["clip-01.mp4", "clip-02.mp4", "clip-03.mp4"]) {
    fs.writeFileSync(path.join(proj.assetsDir, f), Buffer.alloc(2048, 1));
  }

  let auditCall = 0;
  let published = null;
  const runner = createPipelineRunner({
    store,
    statePath,
    pollIntervalMs: 60000,
    vramWaitMs: 100,
    vramPollMs: 10,
    autoTickOnEnqueue: false,
    localVideoClient: {
      evictOllamaVram: async () => ({}),
      unload: async () => ({ ok: true }),
      waitForVram: async () => ({ ok: true, vramFreeMB: 3000 }),
    },
    assembler: {
      buildProject: async (pid) => {
        const p = store.getProject(pid);
        const b = makeFakeBuild(p);
        store.updateMeta(pid, { latestBuild: b, builds: [...(p.builds || []), b] });
        return b;
      },
    },
    auditBuildFn: () => {
      auditCall += 1;
      if (auditCall === 1) {
        return {
          ok: false,
          score: 64,
          grade: "D",
          passed: false,
          checks: [
            { id: "audio-intra-f0-s01-hook", category: "voice-chunk-continuity", scope: "s01-hook", severity: "warn", message: "+3.71 st shift" },
            { id: "audio-adj-f0-s02-slow", category: "inter-scene-voice-drift", scope: "s02-slow", severity: "warn", message: "+2.57 st jump" },
            { id: "pacing-wpm-s02-slow", category: "retention-pacing", scope: "s02-slow", severity: "warn", message: "129 WPM" },
            { id: "pacing-wpm-s03-fast", category: "retention-pacing", scope: "s03-fast", severity: "warn", message: "191 WPM" },
          ],
          sceneMatrix: [
            { sceneId: "s02-slow", wpm: 129 },
            { sceneId: "s03-fast", wpm: 191 },
          ],
        };
      }
      return { ok: true, score: 92, grade: "A", passed: true, checks: [] };
    },
    auditTruthFn: () => ({ ok: true, score: 100, passed: true, checks: [] }),
    auditPackagingFn: () => ({ ok: true, score: 100, failCount: 0, checks: [] }),
    youtube: {
      publishDraft: async ({ meta, publishAt }) => {
        published = { id: meta.id, publishAt };
        return { ok: true, videoId: "yt-warn-healed", url: "https://youtu.be/yt-warn-healed", privacyStatus: "private", publishAt, scheduled: true };
      },
    },
  });

  const enq = runner.enqueueProject({ projectId: "warn-heal-short", engine: "local-video", autoPublish: true, allowPublic: true, minAuditScore: 80 });
  for (let i = 0; i < 8; i++) await runner.tick();

  const healedSb = store.getProject("warn-heal-short").storyboard;
  const s1 = healedSb.scenes.find((s) => s.id === "s01-hook");
  const s2 = healedSb.scenes.find((s) => s.id === "s02-slow");
  const s3 = healedSb.scenes.find((s) => s.id === "s03-fast");
  assert.equal(s1.seed, 45);
  assert.equal(s2.seed, 51);
  assert.ok(s2.speed > 1.0, `expected slow scene speed > 1.0, got ${s2.speed}`);
  assert.ok(s3.speed < 1.0, `expected fast scene speed < 1.0, got ${s3.speed}`);

  const done = runner.getRun(enq.run.id);
  assert.equal(done.stage, "completed");
  assert.equal(done.voiceHealAttempts, 1);
  assert.ok(published && published.id === "warn-heal-short");

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("autoRepairProjectForGates fixes motionCues, audio-adj-cps/db, unsafe links, long title, and Slop promo outro", async () => {
  const tmp = makeTmpDir("vs-autorepair-");
  const store = createProjectStore({ dataDir: tmp });
  const pid = "autorepair-all-in-one";
  store.createProject({
    id: pid,
    title: "This Extremely Long And Rambling Deep Sea Creature Title Exceeds Mobile Limits By A Lot?",
    topic: "Deep-Sea Anglerfish",
    format: "9:16",
  });
  store.updateMeta(pid, {
    repoUrl: "http://192.0.2.50:8080/internal-repo",
    links: [
      { label: "LAN", url: "http://localhost:8080/secret" },
      { label: "Public", url: "https://github.com/example/pocket-cloud" },
    ],
  });
  const sb = {
    version: 1,
    title: "This Extremely Long And Rambling Deep Sea Creature Title Exceeds Mobile Limits By A Lot?",
    format: "9:16",
    voice: { speed: 1.0 },
    voiceLock: { anchorSeed: 42 },
    closingLoop: { enabled: true },
    factCheck: { verified: true, scriptFingerprint: "stale-fp" },
    scenes: [
      {
        id: "s01-hook",
        narration: "Lantern sharks glow deep beneath freezing Arctic currents.",
        seed: 42,
        speed: 1.0,
        visual: {
          type: "local-video",
          src: "c1.mp4",
          motionCues: [{ id: "cue-1", keyword: "volcano", target: "shark", action: "glow" }],
        },
      },
      {
        id: "s02-outro",
        narration: "Follow on GitHub and subscribe for more weird fish.",
        seed: 42,
        speed: 1.0,
        showOutroStrip: true,
        visual: { type: "local-video", src: "c2.mp4", template: "outro", showOutroStrip: true, repoUrl: "https://github.com/x/y" },
      },
    ],
  };
  store.saveStoryboard(pid, sb);
  const project = store.getProject(pid);

  const res = autoRepairProjectForGates({
    project,
    store,
    audit: {
      checks: [
        { id: "motion-cue-missing-word-s01-hook", category: "motion-word-sync", scope: "s01-hook", severity: "warn", message: "missing volcano" },
        { id: "audio-adj-cps-s02-outro", category: "inter-scene-voice-drift", scope: "s02-outro", severity: "warn", message: "Speaking rate shifts from 13.0 to 20.0 chars/sec entering 's02-outro'." },
        { id: "audio-adj-db-s02-outro", category: "inter-scene-voice-drift", scope: "s02-outro", severity: "fail", message: "Voice loudness shifts 6.1 dB entering 's02-outro'." },
      ],
    },
    truth: { passed: true },
    packaging: {
      failCount: 3,
      checks: [
        { id: "yt-title-too-long", scope: "title", severity: "fail", message: "too long" },
        { id: "yt-link-unsafe-repoUrl", scope: "repoUrl", severity: "fail", message: "unsafe" },
        { id: "yt-link-unsafe-links[0]", scope: "links[0]", severity: "fail", message: "unsafe" },
      ],
    },
    slopGate: {
      ok: false,
      code: "SLOP_SHORT_PROMO_OUTRO_BLOCKED",
      blockedSceneIds: ["s02-outro"],
    },
  });

  assert.equal(res.repaired, true);
  assert.equal(res.storyboardChanged, true);
  assert.equal(res.metaChanged, true);
  assert.equal(res.voiceChanged, true);

  const fresh = store.getProject(pid);
  assert.ok(fresh.title.length <= 68, `expected <= 68 chars, got ${fresh.title.length}`);
  assert.ok(fresh.title.endsWith("?"), "should preserve trailing question mark");
  assert.equal(fresh.repoUrl, "");
  assert.equal(fresh.links.length, 1);
  assert.equal(fresh.links[0].url, "https://github.com/example/pocket-cloud");
  assert.equal(fresh.storyboard.closingLoop.enabled, false);
  assert.equal(fresh.storyboard.voiceLock.enforce, true);
  assert.notEqual(fresh.storyboard.factCheck.scriptFingerprint, "stale-fp");
  assert.equal(fresh.storyboard.scenes[0].visual.motionCues[0].keyword, "lantern");
  assert.equal(fresh.storyboard.scenes[1].showOutroStrip, undefined);
  assert.equal(fresh.storyboard.scenes[1].visual.template, undefined);
  assert.equal(fresh.storyboard.scenes[1].visual.repoUrl, undefined);
  assert.ok(!/github|subscribe/i.test(fresh.storyboard.scenes[1].narration));
  assert.equal(fresh.storyboard.scenes[1].seed, 45);
  assert.ok(fresh.storyboard.scenes[1].speed < 1.0, `expected slowed speed for cps jump, got ${fresh.storyboard.scenes[1].speed}`);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("graceful best-effort cadence publish ships warn-only Short >= floor after repairs exhausted", async () => {
  const tmp = makeTmpDir("vs-graceful-");
  const store = createProjectStore({ dataDir: tmp });
  seedProject(store, "graceful-short", "local-video");

  const alerts = [];
  let published = null;
  const runner = createPipelineRunner({
    store,
    statePath: path.join(tmp, "pr-graceful.json"),
    pollIntervalMs: 60000,
    vramWaitMs: 100,
    vramPollMs: 10,
    autoTickOnEnqueue: false,
    onAlert: (a) => alerts.push(a),
    dailyPipeline: {
      getConfig: () => ({
        scheduleTimezone: "America/New_York",
        autoRepairEnabled: true,
        cadenceFailoverEnabled: true,
        cadenceGracefulMinAuditScore: 68,
        cadenceMaxFailoversPerDay: 2,
      }),
    },
    localVideoClient: {
      evictOllamaVram: async () => ({}),
      unload: async () => ({ ok: true }),
      waitForVram: async () => ({ ok: true, vramFreeMB: 3000 }),
      submitClip: async () => ({ ok: true, jobId: "lv-g1", submitUrl: "http://127.0.0.1:9", engine: "ltx-i2v", durationSec: 4, job: { id: "lv-g1", status: "queued" } }),
      waitAndDownloadClip: async ({ outPath }) => {
        fs.writeFileSync(outPath, Buffer.alloc(2048, 5));
        return { ok: true, outPath };
      },
    },
    assembler: {
      buildProject: async (pid) => {
        const p = store.getProject(pid);
        const b = makeFakeBuild(p);
        store.updateMeta(pid, { latestBuild: b, builds: [...(p.builds || []), b] });
        return b;
      },
    },
    auditBuildFn: () => ({
      ok: false,
      score: 72,
      grade: "C",
      passed: false,
      checks: [{ id: "audio-monotone-s01-hook", category: "voice-expressiveness", scope: "s01-hook", severity: "warn", message: "slightly flat" }],
    }),
    auditTruthFn: () => ({ ok: true, score: 100, passed: true, checks: [] }),
    auditPackagingFn: () => ({ ok: true, score: 92, failCount: 0, checks: [] }),
    youtube: {
      publishDraft: async ({ meta, publishAt }) => {
        published = { id: meta.id, publishAt };
        return { ok: true, videoId: "yt-graceful", url: "https://youtu.be/yt-graceful", privacyStatus: "private", publishAt, scheduled: true };
      },
    },
  });

  const enq = runner.enqueueProject({ projectId: "graceful-short", engine: "local-video", autoPublish: true, allowPublic: true, minAuditScore: 80 });
  for (let i = 0; i < 6; i++) await runner.tick();

  const done = runner.getRun(enq.run.id);
  assert.equal(done.stage, "completed");
  assert.equal(done.gracefulPublish, true);
  assert.ok(published && published.id === "graceful-short");
  assert.ok(alerts.some((a) => a.code === "graceful_cadence_publish" && a.severity === "warn"));

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("hard unrepairable failure triggers next-topic cadence failover (failed_over) and respects circuit breaker", async () => {
  const tmp = makeTmpDir("vs-failover-");
  const store = createProjectStore({ dataDir: tmp });
  seedProject(store, "fail-topic-1", "local-video");
  seedProject(store, "fail-topic-2", "local-video");
  seedProject(store, "fail-topic-3", "local-video");

  const triggered = [];
  const alerts = [];
  const runner = createPipelineRunner({
    store,
    statePath: path.join(tmp, "pr-failover.json"),
    pollIntervalMs: 60000,
    vramWaitMs: 100,
    vramPollMs: 10,
    autoTickOnEnqueue: false,
    onAlert: (a) => alerts.push(a),
    dailyPipeline: {
      getConfig: () => ({
        scheduleTimezone: "America/New_York",
        autoRepairEnabled: true,
        cadenceFailoverEnabled: true,
        cadenceMaxFailoversPerDay: 2,
        cadenceGracefulMinAuditScore: 68,
      }),
      triggerRun: async (opts) => {
        triggered.push(opts);
        return {
          ok: true,
          skipped: false,
          run: { topic: `Replacement #${triggered.length}`, runs: [{ projectId: `rep-proj-${triggered.length}` }] },
        };
      },
    },
    auditBuildFn: () => ({
      ok: false,
      score: 40,
      grade: "F",
      passed: false,
      checks: [{ id: "truth-hard-fail", category: "truth", scope: "global", severity: "fail", message: "unfixable fact error" }],
    }),
    auditTruthFn: () => ({ ok: false, score: 40, passed: false, checks: [] }),
    auditPackagingFn: () => ({ ok: true, score: 90, failCount: 0, checks: [] }),
  });

  const makeBuiltRun = (pid) => {
    const p = store.getProject(pid);
    const b = makeFakeBuild(p);
    store.updateMeta(pid, { latestBuild: b, builds: [b] });
    const enq = runner.enqueueProject({ projectId: pid, engine: "local-video", autoPublish: true, allowPublic: true });
    runner.getRun(enq.run.id).stage = "verifying_gates";
    return enq.run;
  };

  const r1 = makeBuiltRun("fail-topic-1");
  await runner.tick();
  assert.equal(runner.getRun(r1.id).stage, "failed_over");
  assert.equal(runner.getRun(r1.id).failoverReplacementProjectId, "rep-proj-1");
  assert.equal(triggered.length, 1);
  assert.equal(triggered[0].reason, "cadence-failover");
  assert.equal(triggered[0].cadenceFailoverFromRunId, r1.id);

  const r2 = makeBuiltRun("fail-topic-2");
  await runner.tick();
  assert.equal(runner.getRun(r2.id).stage, "failed_over");
  assert.equal(triggered.length, 2);

  // 3rd failure on same day must hit circuit breaker (max 2 failovers/day)
  const r3 = makeBuiltRun("fail-topic-3");
  await runner.tick();
  assert.equal(runner.getRun(r3.id).stage, "needs_attention");
  assert.ok(/circuit breaker/i.test(runner.getRun(r3.id).lastMessage));
  assert.equal(triggered.length, 2);

  const cs = runner.getCadenceStatus();
  assert.equal(cs.todayFailovers, 2);
  assert.equal(cs.maxFailoversPerDay, 2);
  assert.equal(cs.enabled, true);
  assert.ok(alerts.some((a) => a.code === "cadence_failover_triggered" && a.fallbackPromoted === true));

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("colab 503 auto-fails over to local-video on GPU host and salvages same-day slot", async () => {
  const tmp = makeTmpDir("vs-colab-local-");
  const store = createProjectStore({ dataDir: tmp });
  seedProject(store, "colab-salvage", "colab-video");

  let localSubmits = 0;
  let published = null;
  const tz = "America/New_York";
  const fmtLocal = (ms) => {
    const parts = {};
    for (const part of new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(ms))) {
      if (part.type !== "literal") parts[part.type] = part.value;
    }
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const nowMs = Date.now();
  const todayLocal = fmtLocal(nowMs);
  const candidatePast = nowMs - 2 * 60 * 60 * 1000;
  const missedSameDayIso =
    fmtLocal(candidatePast) === todayLocal ? new Date(candidatePast).toISOString() : new Date(nowMs - 1000).toISOString();

  const runner = createPipelineRunner({
    store,
    statePath: path.join(tmp, "pr-colab-local.json"),
    pollIntervalMs: 60000,
    vramWaitMs: 100,
    vramPollMs: 10,
    autoTickOnEnqueue: false,
    dailyPipeline: {
      getConfig: () => ({
        scheduleTimezone: tz,
        omniPublishTime: "11:30",
        autoRepairEnabled: true,
        cadenceFailoverEnabled: true,
        experimentalEnginesEnabled: true,
      }),
    },
    colabClient: {
      renderBatch: async () => {
        throw new Error("Google Colab HTTP 503 Service Unavailable");
      },
    },
    localVideoClient: {
      evictOllamaVram: async () => ({}),
      unload: async () => ({ ok: true }),
      waitForVram: async () => ({ ok: true, vramFreeMB: 3500 }),
      submitClip: async () => {
        localSubmits += 1;
        return { ok: true, jobId: "lv-c503", submitUrl: "http://127.0.0.1:9", engine: "ltx-i2v", durationSec: 4, job: { id: "lv-c503", status: "queued" } };
      },
      waitAndDownloadClip: async ({ outPath }) => {
        fs.writeFileSync(outPath, Buffer.alloc(2048, 7));
        return { ok: true, outPath };
      },
    },
    assembler: {
      buildProject: async (pid) => {
        const p = store.getProject(pid);
        const b = makeFakeBuild(p);
        store.updateMeta(pid, { latestBuild: b, builds: [...(p.builds || []), b] });
        return b;
      },
    },
    auditBuildFn: () => ({ ok: true, score: 94, grade: "A", passed: true, checks: [] }),
    auditTruthFn: () => ({ ok: true, score: 100, passed: true, checks: [] }),
    auditPackagingFn: () => ({ ok: true, score: 95, failCount: 0, checks: [] }),
    youtube: {
      publishDraft: async ({ meta, publishAt }) => {
        published = { id: meta.id, publishAt };
        return { ok: true, videoId: "yt-colab-fb", url: "https://youtu.be/yt-colab-fb", privacyStatus: "private", publishAt, scheduled: true };
      },
    },
  });

  const enq = runner.enqueueProject({
    projectId: "colab-salvage",
    engine: "colab-video",
    publishAt: missedSameDayIso,
    autoPublish: true,
    allowPublic: true,
  });
  for (let i = 0; i < 6; i++) await runner.tick();

  const done = runner.getRun(enq.run.id);
  assert.equal(done.stage, "completed");
  assert.equal(done.engine, "local-video");
  assert.equal(localSubmits, 1);
  assert.ok(published && published.id === "colab-salvage");
  const pubMs = Date.parse(published.publishAt);
  assert.equal(fmtLocal(pubMs), todayLocal, "must salvage same-day slot instead of pushing to tomorrow");
  assert.ok(pubMs >= nowMs + 14 * 60 * 1000 && pubMs <= nowMs + 20 * 60 * 1000);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("local-video-client waitAndDownloadClip aborts after consecutive HTTP 404s and resets on transient 404", async () => {
  const { createLocalVideoClient } = require("../lib/local-video-client");
  const tmp = makeTmpDir("local-video-404-");
  const outPath = path.join(tmp, "clip.mp4");

  try {
    // 1) Consecutive HTTP 404s fail fast instead of stalling until timeoutMs
    let notFoundCalls = 0;
    const clientFail = createLocalVideoClient({
      baseUrl: "http://127.0.0.1:8883",
      pollIntervalMs: 10,
      fetchFn: async () => {
        notFoundCalls += 1;
        return new Response(JSON.stringify({ detail: "Job not found" }), { status: 404 });
      },
    });
    await assert.rejects(
      () =>
        clientFail.waitAndDownloadClip({
          jobId: "lv-gone-1",
          outPath,
          timeoutMs: 60000,
        }),
      /disappeared|404/i
    );
    assert.equal(notFoundCalls, 3);

    // 2) Transient 404 followed by 200 resets counter and downloads cleanly
    let seq = 0;
    const fakeMp4 = Buffer.alloc(2048, 9);
    const clientRecover = createLocalVideoClient({
      baseUrl: "http://127.0.0.1:8883",
      pollIntervalMs: 10,
      fetchFn: async (url) => {
        if (String(url).endsWith("/video.mp4")) {
          return new Response(fakeMp4, { status: 200 });
        }
        seq += 1;
        if (seq === 1 || seq === 2) {
          return new Response(JSON.stringify({ detail: "Job not found" }), { status: 404 });
        }
        if (seq === 3) {
          return new Response(JSON.stringify({ job: { id: "lv-rec-1", status: "running", progressPct: 50 } }), {
            status: 200,
          });
        }
        if (seq === 4 || seq === 5) {
          return new Response(JSON.stringify({ detail: "Job not found" }), { status: 404 });
        }
        return new Response(JSON.stringify({ job: { id: "lv-rec-1", status: "completed", progressPct: 100 } }), {
          status: 200,
        });
      },
    });
    const res = await clientRecover.waitAndDownloadClip({
      jobId: "lv-rec-1",
      outPath,
      timeoutMs: 60000,
    });
    assert.equal(res.ok, true);
    assert.equal(seq, 6);
    assert.equal(fs.statSync(outPath).size, 2048);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("pipeline-runner lowers high-WPM speed down to 0.88 floor and inserts pause break when still >185 WPM", async () => {
  const { createPipelineRunner } = require("../lib/pipeline-runner");
  const { createProjectStore } = require("../lib/project-store");
  const tmp = makeTmpDir("vs-wpm-repair-");
  try {
    const store = createProjectStore({ dataDir: path.join(tmp, "data") });
    const proj = store.createProject({ id: "wpm-test", title: "WPM Test", format: "9:16" });
    store.saveStoryboard(proj.id, {
      version: 1,
      title: "WPM Test",
      format: "9:16",
      voice: { mode: "cloned", voiceId: "narrator", speed: 0.96 },
      scenes: [
        {
          id: "s1",
          narration: "This fish is so unlucky—it loses half its body and survives.",
          speed: 0.8,
          visual: { type: "local-video", src: "clip-01.mp4" },
        },
      ],
      factCheck: { required: false, verified: true, scriptFingerprint: "old" },
    });
    const fakeBuild = makeFakeBuild(store.getProject(proj.id));
    fs.writeFileSync(path.join(proj.assetsDir, "clip-01.mp4"), Buffer.alloc(2048, 2));
    store.updateMeta(proj.id, { latestBuild: fakeBuild, builds: [fakeBuild] });

    let auditCalls = 0;
    const runner = createPipelineRunner({
      store,
      localVideoClient: { async submitClip() { throw new Error("should not call"); } },
      assembler: {
        async buildProject() {
          return { ...fakeBuild, fallbacks: [] };
        },
      },
      auditBuildFn: () => {
        auditCalls += 1;
        if (auditCalls <= 2) {
          return {
            passed: false,
            score: 60,
            grade: "D",
            checks: [
              {
                id: "pacing-wpm-s1",
                scope: "s1",
                severity: "fail",
                category: "retention-pacing",
                message: "Scene 's1' narration pace is 201 WPM (YouTube retention target 140-160 WPM).",
              },
            ],
            sceneMatrix: [{ sceneId: "s1", wpm: 201 }],
            summaryMetrics: { avgWpm: 201 },
          };
        }
        return { passed: true, score: 92, grade: "A", checks: [], sceneMatrix: [{ sceneId: "s1", wpm: 155 }], summaryMetrics: { avgWpm: 155 } };
      },
      auditTruthFn: () => ({ passed: true, score: 100 }),
      auditPackagingFn: () => ({ passed: true, score: 100, failCount: 0, checks: [] }),
      statePath: path.join(tmp, "runs.json"),
      autoTickOnEnqueue: false,
    });
    const enq = runner.enqueueProject({ projectId: proj.id, engine: "local-video", autoPublish: false });
    await runner.tick(); // queued -> rendering_clips
    await runner.tick(); // rendering_clips -> cached -> building_final
    await runner.tick(); // building_final -> verifying_gates
    await runner.tick(); // verifying_gates #1 -> lowers speed 0.8 -> 0.88 floor? (clamped >= 0.88)
    const afterSpeed = store.getProject(proj.id).storyboard.scenes[0];
    assert.equal(afterSpeed.speed, 0.88, "first repair must respect natural 0.88 speed floor");

    await runner.tick(); // building_final
    await runner.tick(); // verifying_gates #2 -> inserts [pause 0.35s]
    const afterPause = store.getProject(proj.id).storyboard.scenes[0];
    assert.ok(/\[pause 0\.35s\]/.test(afterPause.narration), `expected pause break in narration, got: ${afterPause.narration}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("pipeline-runner aborts hybrid-local-paper BEFORE calling localVideoClient when auditStagesFn fails", async () => {
  const { createPipelineRunner } = require("../lib/pipeline-runner");
  const { createProjectStore } = require("../lib/project-store");
  const tmp = makeTmpDir("vs-stage-preflight-");
  try {
    const store = createProjectStore({ dataDir: path.join(tmp, "data") });
    const proj = store.createProject({ id: "preflight-test", title: "Preflight Test", format: "9:16" });
    store.saveStoryboard(proj.id, {
      version: 1,
      title: "Preflight Test",
      format: "9:16",
      scenes: [
        { id: "s1", narration: "Hook line.", visual: { type: "local-video", src: "clip-01.mp4", keyframe: "kf-01.jpg" } },
        { id: "s2", narration: "Paper stage.", visual: { type: "motion-html", htmlSrc: "s2.html" } },
      ],
    });
    fs.writeFileSync(path.join(proj.assetsDir, "kf-01.jpg"), Buffer.alloc(1024, 1));
    fs.writeFileSync(path.join(proj.assetsDir, "s2.html"), "<html></html>");

    let localCalled = false;
    let preflightCalled = 0;
    const runner = createPipelineRunner({
      store,
      localVideoClient: {
        async submitClip() {
          localCalled = true;
          throw new Error("MUST NOT BE CALLED");
        },
        async getStatus() {
          localCalled = true;
          return { online: true };
        },
      },
      auditStagesFn: async () => {
        preflightCalled += 1;
        return {
          ok: true,
          passed: false,
          sceneCount: 1,
          failCount: 1,
          warnCount: 0,
          scenes: [
            {
              sceneId: "s2",
              passed: false,
              failCount: 1,
              warnCount: 0,
              domErrors: [],
              checks: [{ id: "vis-frozen-joints-s2-seagull", severity: "fail", message: "frozen talon" }],
            },
          ],
        };
      },
      statePath: path.join(tmp, "runs.json"),
      autoTickOnEnqueue: false,
    });

    const enq = runner.enqueueProject({ projectId: proj.id, engine: "hybrid-local-paper", autoPublish: false });
    await runner.tick(); // queued -> rendering_clips
    await runner.tick(); // rendering_clips -> preflight fails immediately
    const run = runner.getRun(enq.run.id);
    assert.equal(preflightCalled, 1);
    assert.equal(localCalled, false, "localVideoClient must never be invoked when 2D stage preflight fails");
    assert.equal(run.stage, "needs_attention");
    assert.match(run.lastMessage, /preflight failed before GPU render/i);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("autoRepairProjectForGates enforces >= 0.92 speed floor on hook scenes", () => {
  const { autoRepairProjectForGates } = require("../lib/pipeline-runner");
  const { createProjectStore } = require("../lib/project-store");
  const tmp = makeTmpDir("vs-hook-floor-");
  try {
    const store = createProjectStore({ dataDir: path.join(tmp, "data") });
    const proj = store.createProject({ id: "hook-floor", title: "Hook Floor", format: "9:16" });
    store.saveStoryboard(proj.id, {
      version: 1,
      title: "Hook Floor",
      format: "9:16",
      voice: { mode: "cloned", voiceId: "narrator", speed: 0.92 },
      scenes: [
        {
          id: "s01-hook",
          narration: "One ocean giant opens its mouth wide enough for a whole school bus.",
          speed: 0.92,
          storyBeat: { intent: "hook" },
          visual: { type: "local-video", src: "clip-01.mp4" },
        },
      ],
    });
    const res = autoRepairProjectForGates({
      project: store.getProject(proj.id),
      store,
      audit: {
        checks: [{ id: "pacing-wpm-s01-hook", scope: "s01-hook", severity: "warn", category: "retention-pacing", message: "Scene 's01-hook' narration pace is 190 WPM." }],
        sceneMatrix: [{ sceneId: "s01-hook", wpm: 190 }],
        summaryMetrics: { avgWpm: 190 },
      },
    });
    assert.equal(res.repaired, true);
    assert.equal(store.getProject(proj.id).storyboard.scenes[0].speed, 0.92);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("pipeline-runner passes skipVisualFrames=false and prevents same-day failover pileup when original published", async () => {
  const { createPipelineRunner } = require("../lib/pipeline-runner");
  const { createProjectStore } = require("../lib/project-store");
  const tmp = makeTmpDir("vs-anticannibal-");
  try {
    const store = createProjectStore({ dataDir: path.join(tmp, "data") });
    const nowIso = new Date().toISOString();
    const orig = store.createProject({ id: "orig-short", title: "Original Short", format: "9:16" });
    store.updateMeta(orig.id, {
      status: "published-youtube",
      youtube: { videoId: "orig123", privacyStatus: "public", uploadedAt: nowIso },
    });

    const fo = store.createProject({ id: "failover-short", title: "Failover Short", format: "9:16" });
    store.updateMeta(fo.id, { cadenceFailoverFromProjectId: orig.id, cadenceFailoverFromRunId: "pr-orig" });
    store.saveStoryboard(fo.id, {
      version: 1,
      title: "Failover Short",
      format: "9:16",
      scenes: [{ id: "s1", narration: "Short line.", visual: { type: "local-video", src: "clip-01.mp4" } }],
      factCheck: { required: false, verified: true, scriptFingerprint: "old" },
    });
    const fakeBuild = makeFakeBuild(store.getProject(fo.id));
    fs.writeFileSync(path.join(fo.assetsDir, "clip-01.mp4"), Buffer.alloc(2048, 2));
    store.updateMeta(fo.id, { latestBuild: fakeBuild, builds: [fakeBuild] });

    let seenSkipVisualFrames = null;
    let scheduledPublishAt = "";
    const runner = createPipelineRunner({
      store,
      localVideoClient: { async submitClip() { throw new Error("should not call"); } },
      assembler: { async buildProject() { return { ...fakeBuild, fallbacks: [] }; } },
      youtube: {
        async publishDraft(args) {
          scheduledPublishAt = args.publishAt;
          return { ok: true, videoId: "fo123", privacyStatus: "private", publishAt: args.publishAt, url: "https://youtu.be/fo123" };
        },
      },
      auditBuildFn: (args) => {
        seenSkipVisualFrames = args.skipVisualFrames;
        return { passed: true, score: 96, grade: "A", checks: [], sceneMatrix: [], summaryMetrics: {} };
      },
      auditTruthFn: () => ({ passed: true, score: 100 }),
      auditPackagingFn: () => ({ passed: true, score: 100, failCount: 0, checks: [] }),
      statePath: path.join(tmp, "runs.json"),
      autoTickOnEnqueue: false,
    });

    const enq = runner.enqueueProject({
      projectId: fo.id,
      engine: "local-video",
      autoPublish: true,
      allowPublic: true,
      publishAt: nowIso,
      cadenceFailoverFromRunId: "pr-orig",
    });
    await runner.tick(); // queued -> rendering_clips
    await runner.tick(); // rendering_clips -> building_final
    await runner.tick(); // building_final -> verifying_gates
    await runner.tick(); // verifying_gates -> scheduling_youtube
    await runner.tick(); // scheduling_youtube -> completed

    assert.equal(seenSkipVisualFrames, false, "runVerifyingGates must NOT skip visual frame audits");
    const run = runner.getRun(enq.run.id);
    assert.equal(run.stage, "completed");
    assert.ok(Date.parse(scheduledPublishAt) - Date.now() >= 18 * 60 * 60 * 1000 - 60000, `expected failover pushed to next day (>=18h gap), got ${scheduledPublishAt}`);
    assert.ok(run.logs.some((l) => /already published\/scheduled/i.test(l)));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("autoRepairProjectForGates fails fast on unrepairable vis- or story-visual- hard failures", () => {
  const { autoRepairProjectForGates } = require("../lib/pipeline-runner");
  const { createProjectStore } = require("../lib/project-store");
  const tmp = makeTmpDir("vs-fastfail-vis-");
  try {
    const store = createProjectStore({ dataDir: path.join(tmp, "data") });
    const proj = store.createProject({ id: "fastfail-vis", title: "Fast Fail Vis", format: "9:16" });
    store.saveStoryboard(proj.id, {
      version: 1,
      title: "Fast Fail Vis",
      format: "9:16",
      voice: { mode: "cloned", voiceId: "narrator", speed: 0.96 },
      scenes: [{ id: "s01-hook", narration: "Fast test line.", speed: 0.96, visual: { type: "motion-html", htmlSrc: "s1.html" } }],
    });
    const res = autoRepairProjectForGates({
      project: store.getProject(proj.id),
      store,
      audit: {
        checks: [
          { id: "vis-motion-jitter-s01-hook", scope: "s01-hook", severity: "fail", message: "jitterRatio=0.72" },
          { id: "audio-adj-f0-s01-hook", scope: "s01-hook", severity: "warn", message: "pitch shift" },
        ],
      },
    });
    assert.equal(res.repaired, false);
    assert.equal(res.storyboardChanged, false);
    assert.equal(res.notes[0], "skip-auto-repair:unrepairable-visual-fail");
    assert.equal(store.getProject(proj.id).storyboard.scenes[0].seed, 42);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("pipeline-runner skips blocking waitForVram for layered-2d and cel-2d runs", async () => {
  const { createPipelineRunner } = require("../lib/pipeline-runner");
  const { createProjectStore } = require("../lib/project-store");
  const tmp = makeTmpDir("vs-2d-no-vram-wait-");
  try {
    const store = createProjectStore({ dataDir: path.join(tmp, "data") });
    const proj = store.createProject({ id: "fast-2d", title: "Fast 2D", format: "9:16" });
    store.saveStoryboard(proj.id, {
      version: 1,
      title: "Fast 2D",
      format: "9:16",
      scenes: [{ id: "s01", narration: "Quick 2D line.", visual: { type: "motion-html", engine: "cel-slop-12fps", htmlSrc: "s1.html" } }],
    });
    const fakeBuild = makeFakeBuild(store.getProject(proj.id));
    let waitForVramCalled = false;
    const runner = createPipelineRunner({
      store,
      statePath: path.join(tmp, "runs.json"),
      autoTickOnEnqueue: false,
      localVideoClient: {
        waitForVram: async () => {
          waitForVramCalled = true;
          throw new Error("2D runs must never block on waitForVram");
        },
        evictOllamaVram: async () => ({ ok: true }),
      },
      assembler: {
        buildProject: async (pid) => {
          const p = store.getProject(pid);
          store.updateMeta(pid, { latestBuild: fakeBuild, builds: [fakeBuild] });
          return { ...fakeBuild, fallbacks: [] };
        },
      },
      auditBuildFn: () => ({ passed: true, score: 95, grade: "A", checks: [] }),
      auditTruthFn: () => ({ passed: true, score: 100 }),
      auditPackagingFn: () => ({ passed: true, score: 100, failCount: 0, checks: [] }),
    });
    const enq = runner.enqueueProject({ projectId: proj.id, autoPublish: false });
    assert.equal(enq.run.engine, "cel-2d");
    await runner.tick(); // queued -> rendering_clips
    await runner.tick(); // rendering_clips -> building_final
    await runner.tick(); // building_final -> verifying_gates
    await runner.tick(); // verifying_gates -> scheduling_youtube
    await runner.tick(); // scheduling_youtube -> completed
    assert.equal(waitForVramCalled, false);
    assert.equal(runner.getRun(enq.run.id).stage, "completed");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
