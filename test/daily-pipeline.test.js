"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  computeOptimalPublishSlots,
  createDailyPipeline,
} = require("../lib/daily-pipeline");
const { createYouTubePublisher } = require("../lib/youtube-publisher");

function makeTmpDir(prefix = "daily-pipeline-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("computeOptimalPublishSlots computes staggered America/New_York EST slots in UTC", () => {
  const morning = new Date("2026-12-21T11:00:00Z"); // 06:00 AM EST
  const slots = computeOptimalPublishSlots({
    now: morning,
    timeZone: "America/New_York",
    omniPublishTime: "11:30",
    challengerPublishTime: "17:30",
    minLeadMinutes: 45,
  });
  assert.equal(slots.localDate, "2026-12-21");
  assert.equal(slots.omniPublishAt, "2026-12-21T16:30:00.000Z");
  assert.equal(slots.challengerPublishAt, "2026-12-21T22:30:00.000Z");
});

test("computeOptimalPublishSlots rolls forward to next day when within minLeadMinutes", () => {
  const afternoon = new Date("2026-12-20T21:30:00Z"); // 04:30 PM EST
  const slots = computeOptimalPublishSlots({
    now: afternoon,
    timeZone: "America/New_York",
    omniPublishTime: "11:30",
    challengerPublishTime: "17:30",
    minLeadMinutes: 45,
  });
  assert.equal(slots.localDate, "2026-12-21");
  assert.equal(slots.omniPublishAt, "2026-12-21T16:30:00.000Z");
  assert.equal(slots.challengerPublishAt, "2026-12-21T22:30:00.000Z");
});

test("computeOptimalPublishSlots skips occupiedDates automatically", () => {
  const morning = new Date("2026-12-21T11:00:00Z"); // 06:00 AM EST
  const slots = computeOptimalPublishSlots({
    now: morning,
    timeZone: "America/New_York",
    omniPublishTime: "11:30",
    challengerPublishTime: "17:30",
    minLeadMinutes: 45,
    occupiedDates: ["2026-12-21"],
  });
  assert.equal(slots.localDate, "2026-12-22");
  assert.equal(slots.omniPublishAt, "2026-12-22T16:30:00.000Z");
  assert.equal(slots.challengerPublishAt, "2026-12-22T22:30:00.000Z");
});

test("dailyPipeline prioritizes viewer requests in ideaQueue and never downgrades challenger to 2D", async () => {
  const tmp = makeTmpDir();
  const cfgPath = path.join(tmp, "video-config.json");
  const created = [];
  const metaUpdates = {};
  const agyCalls = [];
  const marked = [];

  const store = {
    getProject: (id) => created.find((p) => p.id === id) || null,
    listProjects: () => created,
    createProject: (opts) => {
      const p = { ...opts, storyboardPath: path.join(tmp, `${opts.id}.json`), assetsDir: path.join(tmp, `${opts.id}-assets`) };
      created.push(p);
      return p;
    },
    updateMeta: (id, patch) => {
      metaUpdates[id] = { ...(metaUpdates[id] || {}), ...patch };
    },
  };

  const communityEngager = {
    getViewerFeedback: () => ({
      topicRequests: [
        {
          id: "vr-1",
          commentId: "c-1",
          author: "@viewer1",
          topicTitle: "Glass Octopus",
          viewerAngle: "Show a see-through deep-sea octopus",
          status: "queued",
          createdAt: "2026-12-20T12:00:00.000Z",
        },
      ],
    }),
    markViewerRequestStatus: (payload) => marked.push(payload),
    formatViewerFeedbackDirectives: () => "",
  };

  const pipeline = createDailyPipeline({
    store,
    voiceClient: { listVoices: async () => ({ cloned: [{ id: "narrator" }] }) },
    agy: {
      startDailyResearchVideo: async (args) => {
        agyCalls.push(args);
        return { runId: `run-${agyCalls.length}`, agySessionId: `agy-${agyCalls.length}` };
      },
    },
    youtube: { getStatus: () => ({ defaultAccountId: "slopaioftheday" }) },
    veoClient: {
      getStatus: () => ({ configured: true, defaultModel: "gemini-omni-1.2-flash" }),
      getBudgetStatus: () => ({ withinBudget: true, spentUsd: 1, monthlyBudgetUsd: 35, month: "2026-12" }),
    },
    localVideoClient: { getStatus: async () => ({ ok: false }) }, // offline should still keep local-video!
    communityEngager,
    videoConfigPath: cfgPath,
    fetchFn: async () => ({ ok: true, text: async () => "<rss></rss>", json: async () => [] }),
  });

  pipeline.updateConfig({
    enabled: true,
    formats: ["9:16"],
    experimentalEnginesEnabled: true,
    shortVisualEngine: "omni-video",
    challengerVisualEngine: "local-video",
    pairedTrainingLoop: true,
    publishChallenger: true,
    schedulePublishing: true,
    includeGoogleNews: false,
    includeHackerNews: false,
  });

  const out = await pipeline.triggerRun({});
  assert.equal(out.ok, true);
  assert.equal(out.run.selectionSource, "viewer-comment");
  assert.equal(out.run.runs.length, 2);
  assert.equal(out.run.runs[0].visualEngine, "omni-video");
  assert.equal(out.run.runs[1].visualEngine, "local-video");
  assert.ok(out.run.runs[1].warning && out.run.runs[1].warning.includes("no 2D downgrade"));
  assert.ok(out.run.runs[0].publishAt);
  assert.ok(out.run.runs[1].publishAt);
  assert.ok(Date.parse(out.run.runs[1].publishAt) > Date.parse(out.run.runs[0].publishAt));
  assert.equal(marked.length, 1);
  assert.equal(marked[0].status, "in_progress");
  assert.equal(agyCalls[0].viewerRequest.requestedBy, "@viewer1");
});

test("dailyPipeline falls back to trending Shorts benchmark when ideaQueue is empty", async () => {
  const tmp = makeTmpDir();
  const cfgPath = path.join(tmp, "video-config.json");
  const created = [];
  const agyCalls = [];

  const pipeline = createDailyPipeline({
    store: {
      getProject: (id) => created.find((p) => p.id === id) || null,
      listProjects: () => created,
      createProject: (opts) => {
        const p = { ...opts, storyboardPath: path.join(tmp, `${opts.id}.json`), assetsDir: path.join(tmp, `${opts.id}-assets`) };
        created.push(p);
        return p;
      },
      updateMeta: () => {},
    },
    voiceClient: { listVoices: async () => ({ cloned: [{ id: "narrator" }] }) },
    agy: {
      startDailyResearchVideo: async (args) => {
        agyCalls.push(args);
        return { runId: `run-${agyCalls.length}` };
      },
    },
    youtube: { getStatus: () => ({ defaultAccountId: "slopaioftheday" }) },
    veoClient: {
      getStatus: () => ({ configured: true, defaultModel: "gemini-omni-1.2-flash" }),
      getBudgetStatus: () => ({ withinBudget: true, spentUsd: 1, monthlyBudgetUsd: 35, month: "2026-12" }),
    },
    localVideoClient: { getStatus: async () => ({ ok: true }) },
    shortsBenchmark: {
      getStatus: () => ({ enabled: true, isStale: false }),
      getLatestReport: () => ({
        highPerformers: [
          {
            title: "Why Immortal Jellyfish Reset Their Age",
            videoId: "abc123",
            views: 9500000,
            durationSec: 27,
            topicCluster: "deep-sea-biology",
            narrativeArchetype: "rapid-facts",
            hookTranscript: "This jellyfish literally hits rewind.",
          },
        ],
        comparison: { benchmark: { audienceTopicRequests: ["immortal jellyfish"] } },
      }),
      formatPromptDirectives: () => "",
    },
    videoConfigPath: cfgPath,
    fetchFn: async () => ({ ok: true, text: async () => "<rss></rss>", json: async () => [] }),
  });

  pipeline.updateConfig({
    enabled: true,
    formats: ["9:16"],
    shortVisualEngine: "omni-video",
    challengerVisualEngine: "local-video",
    includeGoogleNews: false,
    includeHackerNews: false,
  });

  const out = await pipeline.triggerRun({});
  assert.equal(out.ok, true);
  assert.equal(out.run.selectionSource, "trending-benchmark");
  assert.equal(out.run.topic, "Why Immortal Jellyfish Reset Their Age");
  assert.equal(agyCalls[0].trendBlueprint.referenceVideoId, "abc123");
});

test("dailyPipeline skips generic hashtag trend titles and falls back to cfg.topic when none are substantive", async () => {
  const tmp = makeTmpDir();
  const cfgPath = path.join(tmp, "video-config.json");
  const created = [];
  const agyCalls = [];
  let highPerformers = [
    {
      title: "Animal Fact Time! 🪲 #shorts #kids #learn #animals",
      videoId: "spam1",
      views: 99000000,
      durationSec: 25,
    },
    {
      title: "How Pistol Shrimp Boil Water With One Snap #shorts",
      videoId: "good1",
      views: 5000000,
      durationSec: 27,
    },
  ];

  const pipeline = createDailyPipeline({
    store: {
      getProject: (id) => created.find((p) => p.id === id) || null,
      listProjects: () => created,
      createProject: (opts) => {
        const p = { ...opts, storyboardPath: path.join(tmp, `${opts.id}.json`), assetsDir: path.join(tmp, `${opts.id}-assets`) };
        created.push(p);
        return p;
      },
      updateMeta: () => {},
    },
    voiceClient: { listVoices: async () => ({ cloned: [{ id: "narrator" }] }) },
    agy: {
      startDailyResearchVideo: async (args) => {
        agyCalls.push(args);
        return { runId: `run-${agyCalls.length}` };
      },
    },
    youtube: { getStatus: () => ({ defaultAccountId: "slopaioftheday" }) },
    veoClient: {
      getStatus: () => ({ configured: true, defaultModel: "gemini-omni-1.2-flash" }),
      getBudgetStatus: () => ({ withinBudget: true, spentUsd: 1, monthlyBudgetUsd: 35, month: "2026-12" }),
    },
    localVideoClient: { getStatus: async () => ({ ok: true }) },
    shortsBenchmark: {
      getStatus: () => ({ enabled: true, isStale: false }),
      getLatestReport: () => ({ highPerformers, comparison: { benchmark: {} } }),
      formatPromptDirectives: () => "",
    },
    videoConfigPath: cfgPath,
    fetchFn: async () => ({ ok: true, text: async () => "<rss></rss>", json: async () => [] }),
  });

  pipeline.updateConfig({
    enabled: true,
    topic: "deep sea biology & extremophiles",
    formats: ["9:16"],
    shortVisualEngine: "omni-video",
    challengerVisualEngine: "local-video",
    includeGoogleNews: false,
    includeHackerNews: false,
  });

  const out1 = await pipeline.triggerRun({});
  assert.equal(out1.ok, true);
  assert.equal(out1.run.selectionSource, "trending-benchmark");
  assert.equal(out1.run.topic, "How Pistol Shrimp Boil Water With One Snap");
  assert.equal(agyCalls[0].trendBlueprint.referenceVideoId, "good1");

  highPerformers = [
    {
      title: "Animal Fact Time! 🪲 #shorts #kids #learn #animals",
      videoId: "spam1",
      views: 99000000,
      durationSec: 25,
    },
  ];
  const out2 = await pipeline.triggerRun({});
  assert.equal(out2.ok, true);
  assert.equal(out2.run.selectionSource, "topic-config");
  assert.equal(out2.run.topic, "deep sea biology & extremophiles");

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("youtube-publisher publishDraft enforces private+publishAt and allowPublic for scheduled releases", async () => {
  const tmp = makeTmpDir("yt-sched-test-");
  const buildDir = path.join(tmp, "build");
  fs.mkdirSync(buildDir, { recursive: true });
  fs.writeFileSync(path.join(buildDir, "video.mp4"), Buffer.from("fake-mp4-bytes"));
  const oauthPath = path.join(tmp, "oauth.json");
  fs.writeFileSync(
    oauthPath,
    JSON.stringify({
      clientId: "cid",
      clientSecret: "csec",
      defaultAccountId: "slopaioftheday",
      accounts: {
        slopaioftheday: {
          label: "AI Slop",
          clientId: "cid",
          clientSecret: "csec",
          refreshToken: "rtok",
          channelId: "ch1",
          channelTitle: "Slop Day",
        },
      },
    })
  );

  const capturedBodies = [];
  const fetchFn = async (url, opts = {}) => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return { ok: true, status: 200, json: async () => ({ access_token: "atok" }) };
    }
    if (String(url).includes("uploadType=resumable")) {
      capturedBodies.push(JSON.parse(opts.body));
      return {
        ok: true,
        status: 200,
        headers: { get: (h) => (String(h).toLowerCase() === "location" ? "https://upload.example/res" : null) },
        text: async () => "",
      };
    }
    if (String(url) === "https://upload.example/res") {
      return { ok: true, status: 200, json: async () => ({ id: "vidScheduled1" }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  const yt = createYouTubePublisher({ oauthPath, fetchFn });
  const futureIso = new Date(Date.now() + 2 * 3600 * 1000).toISOString();

  // Rejects without allowPublic
  await assert.rejects(
    () => yt.publishDraft({ buildDir, meta: { title: "Test" }, privacyStatus: "public", allowPublic: false, publishAt: futureIso }),
    /allowPublic/i
  );

  // Rejects past timestamps
  await assert.rejects(
    () => yt.publishDraft({ buildDir, meta: { title: "Test" }, privacyStatus: "private", allowPublic: true, publishAt: "2020-01-01T00:00:00Z" }),
    /future/i
  );

  // Sends privacyStatus=private + publishAt (with valid GPU/Omni storyboard for Slop Day gate)
  const res = await yt.publishDraft({
    buildDir,
    meta: { title: "Scheduled Short" },
    storyboard: { format: "9:16", scenes: [{ id: "s1", visual: { type: "veo-video", src: "c1.mp4" } }] },
    privacyStatus: "public",
    allowPublic: true,
    publishAt: futureIso,
    accountId: "slopaioftheday",
  });
  assert.equal(res.ok, true);
  assert.equal(res.scheduled, true);
  assert.equal(res.privacyStatus, "private");
  assert.equal(res.publishAt, futureIso);
  assert.equal(capturedBodies[0].status.privacyStatus, "private");
  assert.equal(capturedBodies[0].status.publishAt, futureIso);
});

test("video-studio server GET /api/pipeline/dashboard returns schedule, engines, scheduledVideos, and ideas", async () => {
  const { createVideoStudioApp } = require("../server");
  const tmp = makeTmpDir("vs-dashboard-test-");
  const dataDir = path.join(tmp, "data");
  const cfgPath = path.join(tmp, "video-config.json");
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      dailyPipeline: {
        enabled: true,
        formats: ["9:16"],
        experimentalEnginesEnabled: true,
        shortVisualEngine: "omni-video",
        challengerVisualEngine: "local-video",
        schedulePublishing: true,
        scheduleTimezone: "America/New_York",
        omniPublishTime: "11:30",
        challengerPublishTime: "17:30",
        ideaQueue: [{ id: "di-test1", title: "Immortal Jellyfish", source: "manual", priority: "normal" }],
      },
      tokenBurner: { enabled: false },
    })
  );

  const app = createVideoStudioApp({
    port: 0,
    dataDir,
    videoConfigPath: cfgPath,
    disableBurnerLoop: true,
    localVideoClient: {
      getStatus: async () => ({
        ok: true,
        gpu: "NVIDIA GeForce GTX 1070",
        vramTotalMB: 8099,
        vramFreeMB: 4200,
        gpuTempC: 62,
        cpuTempC: 58,
        activeJobId: "lv-test-99",
      }),
      getRemoteJob: async (id) => ({
        id,
        status: "upscaling",
        progressPct: 87,
        chunkIndex: 2,
        totalChunks: 2,
        step: 28,
        totalSteps: 28,
        message: "RealESRGAN x2 upscaling frame 12/81...",
      }),
    },
    veoClient: {
      getStatus: () => ({
        ok: true,
        configured: true,
        defaultModel: "gemini-omni-1.2-flash",
        budget: { month: "2026-12", monthlyBudgetUsd: 35, spentUsd: 3.93, remainingUsd: 31.07, percentUsed: 11.2, clipCount: 15 },
      }),
    },
    voiceClient: {
      listVoices: async () => ({ cloneOk: true, kokoroOk: true, cloned: [{ id: "narrator" }] }),
    },
  });

  const info = await app.start();
  try {
    const base = `http://127.0.0.1:${info.port}/video-studio`;
    const futureIso = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const createRes = await fetch(`${base}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "sched-omni-test", title: "Scheduled Test Omni", format: "9:16" }),
    });
    assert.equal(createRes.status, 201);
    await fetch(`${base}/api/projects/sched-omni-test`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ youtube: { videoId: "vid1", privacyStatus: "private", publishAt: futureIso, url: "https://youtu.be/vid1" } }),
    });

    const dashRes = await fetch(`${base}/api/pipeline/dashboard`);
    assert.equal(dashRes.status, 200);
    const dash = await dashRes.json();
    assert.equal(dash.ok, true);
    assert.equal(dash.schedule.burnerEnabled, false);
    assert.equal(dash.schedule.shortVisualEngine, "omni-video");
    assert.equal(dash.schedule.challengerVisualEngine, "local-video");
    assert.equal(dash.engines.localGpu.remoteJob.progressPct, 87);
    assert.equal(dash.scheduledVideos.length, 1);
    assert.equal(dash.ideas.length, 1);
    assert.equal(dash.activeJobs.some((j) => j.id === "lv-test-99"), true);
    assert.ok(dash.animation2d && typeof dash.animation2d.totalAssets === "number");
    assert.equal(dash.engines.omni.experimental, true);
    assert.equal(dash.engines.localGpu.experimental, true);

    const libRes = await fetch(`${base}/api/2d-library`);
    assert.equal(libRes.status, 200);
    const lib = await libRes.json();
    assert.equal(lib.ok, true);
    assert.ok(lib.counts && typeof lib.counts.total === "number");
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("cooldownUntil skips triggerRun when active and computeOptimalPublishSlots respects notBefore", async () => {
  const futureIso = new Date(Date.now() + 72 * 3600 * 1000).toISOString();
  const slots = computeOptimalPublishSlots({
    now: new Date("2026-12-22T17:00:00.000Z"),
    timeZone: "America/New_York",
    omniPublishTime: "11:30",
    challengerPublishTime: "17:30",
    notBefore: "2026-12-26T10:30:00.000Z",
  });
  assert.equal(slots.localDate, "2026-12-26");
  assert.equal(slots.omniPublishAt, "2026-12-26T16:30:00.000Z");

  const tmp = makeTmpDir("vs-cooldown-");
  try {
    const cfgPath = path.join(tmp, "video-config.json");
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        dailyPipeline: {
          enabled: true,
          formats: ["9:16"],
          cooldownUntil: futureIso,
        },
      })
    );
    const dp = createDailyPipeline({
      videoConfigPath: cfgPath,
      store: { listProjects: () => [] },
      agy: { startDailyResearchVideo: async () => { throw new Error("should not run during cooldown"); } },
      fetchFn: async () => { throw new Error("should not fetch during cooldown"); },
    });
    const res = await dp.triggerRun({});
    assert.equal(res.ok, true);
    assert.equal(res.skipped, true);
    assert.equal(res.reason, "channel_cooldown");
    assert.equal(res.cooldownUntil, futureIso);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("triggerLongFormHub creates 16:9 Hub, wires companions & activeHubProjectId, and links daily Shorts", async () => {
  const { createProjectStore } = require("../lib/project-store");
  const tmp = makeTmpDir("vs-hub-");
  try {
    const cfgPath = path.join(tmp, "video-config.json");
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        dailyPipeline: {
          enabled: true,
          formats: ["9:16"],
          longFormEnabled: true,
          longFormDays: ["wed", "sat"],
          longFormTargetMinSec: 540,
          longFormTargetMaxSec: 660,
          longFormPrivacyStatus: "unlisted",
          longFormVisualEngine: "hybrid-2d-omni",
          seriesPlaylistTitle: "Weird Nature Deep Dives & Shorts",
          shortVisualEngine: "omni-video",
          pairedTrainingLoop: false,
          includeGoogleNews: false,
          includeHackerNews: false,
        },
      })
    );
    const store = createProjectStore({ dataDir: path.join(tmp, "data") });
    store.createProject({ id: "short-barreleye", title: "Barreleye Clear Skull", format: "9:16" });
    store.updateMeta("short-barreleye", {
      youtube: { videoId: "AHTGyGCe5a0", privacyStatus: "public", url: "https://youtu.be/AHTGyGCe5a0" },
    });

    let hubArg = null;
    let shortArg = null;
    const dp = createDailyPipeline({
      videoConfigPath: cfgPath,
      store,
      veoClient: {
        getStatus: () => ({ configured: true, defaultModel: "gemini-omni-1.2-flash" }),
        getBudgetStatus: () => ({ withinBudget: true, spentUsd: 5, monthlyBudgetUsd: 35 }),
      },
      agy: {
        startLongFormHubAuthoring: async (args) => {
          hubArg = args;
          return { ok: true, runId: "hub-run-1", agySessionId: "hub-sess-1" };
        },
        startDailyResearchVideo: async (args) => {
          shortArg = args;
          return { ok: true, runId: "short-run-1", agySessionId: "short-sess-1" };
        },
      },
      fetchFn: async () => ({ ok: true, text: async () => "<rss></rss>", json: async () => [] }),
    });

    const hubRes = await dp.triggerLongFormHub({
      topic: "5 Deep-Sea Creatures (Barreleye Fish, Giant Siphonophore, Giant Tube Worm)",
      companionShortIds: ["short-barreleye"],
      spawnCompanionShorts: 2,
    });
    assert.equal(hubRes.ok, true);
    assert.equal(hubRes.companionShorts.length, 1);
    assert.equal(hubRes.queuedSpokeIdeas.length, 2);
    // Legacy hybrid-2d-omni auto-migrates to cel-2d (2D-only daily default; experimental engines off)
    assert.equal(hubArg.visualEngine, "cel-2d");
    assert.equal(dp.getConfig().longFormVisualEngine, "cel-2d");
    assert.equal(hubArg.targetMinSec, 540);
    assert.equal(hubArg.targetMaxSec, 660);

    const savedHub = store.getProject(hubRes.projectId);
    assert.equal(savedHub.isLongFormHub, true);
    assert.deepEqual(savedHub.companionShortIds, ["short-barreleye"]);
    assert.equal(savedHub.relatedVideoUrl, "https://youtu.be/AHTGyGCe5a0");
    assert.equal(store.getProject("short-barreleye").hubProjectId, hubRes.projectId);
    assert.equal(dp.getConfig().activeHubProjectId, hubRes.projectId);

    // Simulate Hub uploaded so next daily Short automatically wires relatedVideoUrl back to the Hub
    store.updateMeta(hubRes.projectId, {
      youtube: { videoId: "HUBLIVE99", privacyStatus: "unlisted", url: "https://youtu.be/HUBLIVE99" },
    });
    const shortRes = await dp.triggerRun({});
    assert.equal(shortRes.ok, true);
    assert.equal(shortRes.activeHub.id, hubRes.projectId);
    assert.equal(shortArg.project.format, "9:16");
    const createdShort = store.getProject(shortRes.run.runs[0].projectId);
    assert.equal(createdShort.hubProjectId, hubRes.projectId);
    assert.equal(createdShort.relatedVideoUrl, "https://youtu.be/HUBLIVE99");

    // Verify includeLongForm respects longFormDueToday (recent hub <48h prevents duplicate trigger)
    const notDueRes = await dp.triggerRun({ includeLongForm: true });
    assert.equal(notDueRes.longFormDueToday, false);
    assert.equal(notDueRes.longFormRun, undefined);

    // Clear history & set longFormDays to all 7 days -> includeLongForm triggers triggerLongFormHub
    dp.updateConfig({
      history: [],
      longFormDays: ["sun", "mon", "tue", "wed", "thu", "fri", "sat"],
    });
    const dueRes = await dp.triggerRun({ includeLongForm: true });
    assert.equal(dueRes.longFormDueToday, true);
    assert.ok(dueRes.longFormRun && dueRes.longFormRun.ok === true);
    assert.ok(dueRes.longFormRun.projectId);

    // Older (>6h) draft longform-hub entry should NOT suppress longFormDueToday
    const staleDraftId = "slop-stale-draft-hub";
    store.createProject({ id: staleDraftId, title: "Stale Draft Hub", format: "16:9", status: "draft" });
    dp.updateConfig({
      history: [
        {
          id: "hub-stale-draft",
          kind: "longform-hub",
          projectId: staleDraftId,
          startedAt: new Date(Date.now() - 8 * 3600 * 1000).toISOString(),
        },
      ],
      longFormDays: ["sun", "mon", "tue", "wed", "thu", "fri", "sat"],
    });
    const staleDraftRes = await dp.triggerRun({ topic: "Stale Draft LongForm Check", includeLongForm: true });
    assert.equal(staleDraftRes.longFormDueToday, true);

    // Older (>6h) rendered longform-hub entry SHOULD still suppress longFormDueToday
    const renderedId = "slop-rendered-hub";
    store.createProject({ id: renderedId, title: "Rendered Hub", format: "16:9" });
    store.updateMeta(renderedId, { status: "rendered" });
    dp.updateConfig({
      history: [
        {
          id: "hub-rendered",
          kind: "longform-hub",
          projectId: renderedId,
          startedAt: new Date(Date.now() - 8 * 3600 * 1000).toISOString(),
        },
      ],
      longFormDays: ["sun", "mon", "tue", "wed", "thu", "fri", "sat"],
    });
    const renderedRes = await dp.triggerRun({ topic: "Rendered Hub LongForm Check", includeLongForm: true });
    assert.equal(renderedRes.longFormDueToday, false);

    // Recent (<6h) draft longform-hub entry SHOULD still suppress duplicate trigger
    const activeDraftId = "slop-active-draft-hub";
    store.createProject({ id: activeDraftId, title: "Active Draft Hub", format: "16:9", status: "draft" });
    dp.updateConfig({
      history: [
        {
          id: "hub-active-draft",
          kind: "longform-hub",
          projectId: activeDraftId,
          startedAt: new Date(Date.now() - 1 * 3600 * 1000).toISOString(),
        },
      ],
      longFormDays: ["sun", "mon", "tue", "wed", "thu", "fri", "sat"],
    });
    const activeDraftRes = await dp.triggerRun({ topic: "Active Draft LongForm Check", includeLongForm: true });
    assert.equal(activeDraftRes.longFormDueToday, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("DEFAULT_DAILY_CONFIG defaults to cel-2d with Omni Reference Director on and experimental engines off", async () => {
  const { createProjectStore } = require("../lib/project-store");
  const { DEFAULT_DAILY_CONFIG } = require("../lib/daily-pipeline");
  assert.equal(DEFAULT_DAILY_CONFIG.shortVisualEngine, "cel-2d");
  assert.equal(DEFAULT_DAILY_CONFIG.longFormVisualEngine, "cel-2d");
  assert.equal(DEFAULT_DAILY_CONFIG.experimentalEnginesEnabled, false);
  assert.equal(DEFAULT_DAILY_CONFIG.omniRefDirectorEnabled, true);
  assert.equal(DEFAULT_DAILY_CONFIG.pairedTrainingLoop, false);
  assert.equal(DEFAULT_DAILY_CONFIG.publishChallenger, false);
  assert.equal(DEFAULT_DAILY_CONFIG.sharedAssetLibrarySync, true);

  const tmp = makeTmpDir("vs-local-default-");
  try {
    const cfgPath = path.join(tmp, "video-config.json");
    const store = createProjectStore({ dataDir: path.join(tmp, "data") });
    const calls = [];
    const dp = createDailyPipeline({
      videoConfigPath: cfgPath,
      store,
      agy: {
        startDailyResearchVideo: async (args) => {
          calls.push(args);
          return { ok: true, runId: "local-run-1", agySessionId: "local-sess-1" };
        },
        startDailyPairedAuthoring: async () => {
          throw new Error("Should not spawn Omni pair when defaulting to cel-2d");
        },
      },
      fetchFn: async () => ({ ok: true, text: async () => "<rss></rss>", json: async () => [] }),
    });
    const cfg = dp.getConfig();
    assert.equal(cfg.shortVisualEngine, "cel-2d");
    assert.equal(cfg.longFormVisualEngine, "cel-2d");
    assert.equal(cfg.experimentalEnginesEnabled, false);
    assert.equal(cfg.omniRefDirectorEnabled, true);
    assert.equal(cfg.pairedTrainingLoop, false);

    // Non-2D daily config coerced back to cel-2d when experimentalEnginesEnabled is false
    const coerced = dp.updateConfig({
      shortVisualEngine: "omni-video",
      longFormVisualEngine: "local-video",
      pairedTrainingLoop: true,
      publishChallenger: true,
    });
    assert.equal(coerced.shortVisualEngine, "cel-2d");
    assert.equal(coerced.longFormVisualEngine, "cel-2d");
    assert.equal(coerced.pairedTrainingLoop, false);
    assert.equal(coerced.publishChallenger, false);

    const out = await dp.triggerRun({ topic: "Why Axolotls Regrow Limbs", formats: ["9:16"], ignoreCooldown: true });
    assert.equal(out.ok, true);
    assert.equal(out.run.runs.length, 1);
    assert.equal(out.run.runs[0].visualEngine, "cel-2d");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].visualEngine, "cel-2d");

    // layered-2d daily engine is still first-class and allowed without experimental opt-in
    const l2Out = await dp.triggerRun({ topic: "Blink Dash Physics", formats: ["9:16"], shortVisualEngine: "layered-2d", ignoreCooldown: true });
    assert.equal(l2Out.ok, true);
    assert.equal(l2Out.run.runs[0].visualEngine, "layered-2d");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("DEFAULT_DAILY_CONFIG exposes auto-repair & cadence failover defaults and clamps bounds", () => {
  const { DEFAULT_DAILY_CONFIG } = require("../lib/daily-pipeline");
  assert.equal(DEFAULT_DAILY_CONFIG.autoRepairEnabled, true);
  assert.equal(DEFAULT_DAILY_CONFIG.cadenceFailoverEnabled, true);
  assert.equal(DEFAULT_DAILY_CONFIG.cadenceMaxFailoversPerDay, 1);
  assert.equal(DEFAULT_DAILY_CONFIG.cadenceGracefulMinAuditScore, 68);

  const tmp = makeTmpDir("vs-cadence-cfg-");
  try {
    const dp = createDailyPipeline({ videoConfigPath: path.join(tmp, "video-config.json") });
    const cfg = dp.getConfig();
    assert.equal(cfg.autoRepairEnabled, true);
    assert.equal(cfg.cadenceFailoverEnabled, true);
    assert.equal(cfg.cadenceMaxFailoversPerDay, 1);
    assert.equal(cfg.cadenceGracefulMinAuditScore, 68);

    const updatedHigh = dp.updateConfig({
      autoRepairEnabled: false,
      cadenceFailoverEnabled: true,
      cadenceMaxFailoversPerDay: 99,
      cadenceGracefulMinAuditScore: 120,
    });
    assert.equal(updatedHigh.autoRepairEnabled, false);
    assert.equal(updatedHigh.cadenceMaxFailoversPerDay, 5);
    assert.equal(updatedHigh.cadenceGracefulMinAuditScore, 95);

    const updatedLow = dp.updateConfig({
      cadenceMaxFailoversPerDay: -3,
      cadenceGracefulMinAuditScore: 10,
    });
    assert.equal(updatedLow.cadenceMaxFailoversPerDay, 0);
    assert.equal(updatedLow.cadenceGracefulMinAuditScore, 50);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
