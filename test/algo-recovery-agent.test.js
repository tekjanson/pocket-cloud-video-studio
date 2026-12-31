"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const {
  classifyVideoPerformance,
  createAlgoRecoveryAgent,
} = require("../lib/algo-recovery-agent");
const { createYouTubeChannelGuard } = require("../lib/youtube-channel-guard");
const { createDailyPipeline } = require("../lib/daily-pipeline");
const { createCommunityEngager } = require("../lib/community-engager");
const { createProjectStore } = require("../lib/project-store");
const { createVideoStudioApp } = require("../server");

function makeTmpEnv(startIso = "2026-12-30T21:00:00.000Z") {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-algo-rec-"));
  const videoConfigPath = path.join(tmpDir, "video-config.json");
  const ledgerPath = path.join(tmpDir, "youtube-channel-ledger.json");
  const statePath = path.join(tmpDir, "algo-recovery.json");
  let nowMs = Date.parse(startIso);
  const store = createProjectStore({ dataDir: path.join(tmpDir, "data") });
  const channelGuard = createYouTubeChannelGuard({ videoConfigPath, ledgerPath, store, nowFn: () => nowMs });
  const dailyPipeline = createDailyPipeline({ videoConfigPath, store });
  const communityEngager = createCommunityEngager({ videoConfigPath, ledgerPath: path.join(tmpDir, "eng.json") });
  const statsById = {};
  const analyticsRows = [];
  const youtube = {
    fetchVideoStats: async (ids) => {
      const out = {};
      for (const id of ids) {
        if (statsById[id]) out[id] = statsById[id];
      }
      return out;
    },
    fetchChannelAnalytics: async () => ({ ok: true, rows: analyticsRows }),
  };
  const agent = createAlgoRecoveryAgent({
    store,
    youtube,
    channelGuard,
    dailyPipeline,
    communityEngager,
    statePath,
    nowFn: () => nowMs,
  });

  function addPublicVideo({ projectId, videoId, title, publishedAt, views, avp = null }) {
    store.createProject({ id: projectId, title, format: "9:16" });
    store.updateMeta(projectId, {
      youtube: {
        videoId,
        accountId: "slopaioftheday",
        privacyStatus: "public",
        uploadedAt: publishedAt,
      },
    });
    statsById[videoId] = { views, likes: 0, comments: 0, privacyStatus: "public" };
    if (avp !== null) analyticsRows.push({ video: videoId, averageViewPercentage: avp });
  }

  return {
    tmpDir,
    videoConfigPath,
    ledgerPath,
    statePath,
    store,
    channelGuard,
    dailyPipeline,
    communityEngager,
    youtube,
    agent,
    statsById,
    analyticsRows,
    addPublicVideo,
    setNow: (iso) => { nowMs = Date.parse(iso); },
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
  };
}

test("classifyVideoPerformance classifies all lifecycle buckets cleanly", () => {
  const nowMs = Date.parse("2026-12-30T21:00:00.000Z");
  assert.equal(classifyVideoPerformance({ publishedAt: "2026-12-30T19:00:00.000Z", views: 0, nowMs }).classification, "too_early");
  assert.equal(classifyVideoPerformance({ publishedAt: "2026-12-30T13:00:00.000Z", views: 1, nowMs }).classification, "zero_seeded");
  assert.equal(classifyVideoPerformance({ publishedAt: "2026-12-29T16:30:00.000Z", views: 2, nowMs }).classification, "zero_seeded");
  assert.equal(classifyVideoPerformance({ publishedAt: "2026-12-29T16:30:00.000Z", views: 28, avp: 75, baselineMedianViews: 400, nowMs }).classification, "soft_throttled");
  assert.equal(classifyVideoPerformance({ publishedAt: "2026-12-29T16:30:00.000Z", views: 45, avp: 31, baselineMedianViews: 400, nowMs }).classification, "retention_drop");
  assert.equal(classifyVideoPerformance({ publishedAt: "2026-12-28T16:30:00.000Z", views: 280, baselineMedianViews: 400, nowMs }).classification, "healthy");
  assert.equal(classifyVideoPerformance({ publishedAt: "2026-12-28T16:30:00.000Z", views: 1069, baselineMedianViews: 400, nowMs }).classification, "breakout");
});

test("algo-recovery-agent enters Tier 1 on spike, holds while waiting, escalates Tier 1->2->3->4, and preserves longer cooldown", async () => {
  const env = makeTmpEnv("2026-12-30T21:00:00.000Z");
  try {
    // Seed a healthy baseline + 2 suppressed recent videos
    env.addPublicVideo({ projectId: "h1", videoId: "vH1", title: "Hit One", publishedAt: "2026-12-26T16:00:00.000Z", views: 1000 });
    env.addPublicVideo({ projectId: "h2", videoId: "vH2", title: "Hit Two", publishedAt: "2026-12-27T16:00:00.000Z", views: 600 });
    env.addPublicVideo({ projectId: "s1", videoId: "vS1", title: "Dead One", publishedAt: "2026-12-29T16:30:00.000Z", views: 2 });
    env.addPublicVideo({ projectId: "s2", videoId: "vS2", title: "Dead Two", publishedAt: "2026-12-30T14:00:00.000Z", views: 0 });

    // Set an existing longer cooldown that Tier 1 MUST NOT shorten
    env.channelGuard.updateConfig({ cooldownUntil: "2027-01-03T16:00:00.000Z" });
    env.dailyPipeline.updateConfig({ shortVisualEngine: "cel-2d", schedulePublishing: true });
    env.communityEngager.updateConfig({ enabled: true });

    const r1 = await env.agent.evaluateAndAdapt({ accountId: "slopaioftheday" });
    assert.equal(r1.state, "recovering");
    assert.equal(r1.tier, 1);
    assert.equal(r1.transition, "entered_recovery_tier_1");
    assert.equal(r1.needsAiIntervention, true);
    assert.equal(env.channelGuard.getConfig().publishWindowStart, "13:00");
    assert.equal(env.channelGuard.getConfig().publishWindowEnd, "16:00");
    assert.equal(env.channelGuard.getConfig().cooldownUntil, "2027-01-03T16:00:00.000Z"); // NEVER shortened!
    assert.equal(env.dailyPipeline.getConfig().schedulePublishing, false);
    assert.equal(env.communityEngager.getConfig().enabled, false);
    assert.match(env.agent.formatPromptDirectives(), /TIER 1/);

    // Re-running before any post-intervention video must HOLD without escalating
    env.setNow("2026-12-31T01:00:00.000Z");
    const hold = await env.agent.evaluateAndAdapt({ accountId: "slopaioftheday" });
    assert.equal(hold.tier, 1);
    assert.equal(hold.transition, "holding_for_test_video");
    assert.equal(hold.needsAiIntervention, false);

    // Post-intervention video #1 still zero-seeded -> escalate to Tier 2 & flip engine cel-2d -> layered-2d
    env.addPublicVideo({ projectId: "t1", videoId: "vT1", title: "Tier 1 Test", publishedAt: "2027-01-03T18:00:00.000Z", views: 1 });
    env.setNow("2027-01-04T08:00:00.000Z");
    const r2 = await env.agent.evaluateAndAdapt({ accountId: "slopaioftheday" });
    assert.equal(r2.tier, 2);
    assert.equal(r2.transition, "escalated_tier");
    assert.equal(r2.needsAiIntervention, true);
    assert.equal(env.channelGuard.getConfig().publishWindowStart, "08:00");
    assert.equal(env.dailyPipeline.getConfig().shortVisualEngine, "layered-2d");

    // Post-intervention video #2 still zero-seeded -> escalate to Tier 3
    env.addPublicVideo({ projectId: "t2", videoId: "vT2", title: "Tier 2 Test", publishedAt: "2027-01-07T14:00:00.000Z", views: 0 });
    env.setNow("2027-01-08T04:00:00.000Z");
    const r3 = await env.agent.evaluateAndAdapt({ accountId: "slopaioftheday" });
    assert.equal(r3.tier, 3);
    assert.equal(r3.transition, "escalated_tier");
    assert.equal(env.channelGuard.getConfig().publishWindowStart, "17:00");

    // Post-intervention video #3 still zero-seeded -> escalate to Tier 4 protective pause
    env.addPublicVideo({ projectId: "t3", videoId: "vT3", title: "Tier 3 Test", publishedAt: "2027-01-12T22:00:00.000Z", views: 2 });
    env.setNow("2027-01-13T12:00:00.000Z");
    const r4 = await env.agent.evaluateAndAdapt({ accountId: "slopaioftheday" });
    assert.equal(r4.tier, 4);
    assert.equal(r4.state, "escalated");
    assert.equal(r4.transition, "escalated_pause");
    assert.equal(env.channelGuard.getConfig().maxUploadsPerRolling7d, 1);
  } finally {
    env.cleanup();
  }
});

test("algo-recovery-agent graduates back to healthy when post-intervention video breaks out", async () => {
  const env = makeTmpEnv("2026-12-30T21:00:00.000Z");
  try {
    env.addPublicVideo({ projectId: "h1", videoId: "vH1", title: "Hit One", publishedAt: "2026-12-26T16:00:00.000Z", views: 800 });
    env.addPublicVideo({ projectId: "s1", videoId: "vS1", title: "Dead One", publishedAt: "2026-12-29T16:30:00.000Z", views: 1 });
    env.addPublicVideo({ projectId: "s2", videoId: "vS2", title: "Dead Two", publishedAt: "2026-12-30T14:00:00.000Z", views: 0 });

    const entered = await env.agent.evaluateAndAdapt({ accountId: "slopaioftheday" });
    assert.equal(entered.tier, 1);
    assert.equal(entered.state, "recovering");

    // Post-intervention video breaks out!
    env.addPublicVideo({ projectId: "win1", videoId: "vWin", title: "Breakout Short", publishedAt: "2027-01-02T18:30:00.000Z", views: 920 });
    env.setNow("2027-01-03T06:00:00.000Z");
    const grad = await env.agent.evaluateAndAdapt({ accountId: "slopaioftheday" });
    assert.equal(grad.state, "healthy");
    assert.equal(grad.tier, 0);
    assert.equal(grad.transition, "graduated_healthy");
    assert.equal(grad.needsAiIntervention, false);
    assert.equal(env.channelGuard.getConfig().publishWindowStart, "11:00");
    assert.equal(env.channelGuard.getConfig().blockNonPublicUploads, true); // permanent locks remain ON!
    assert.equal(env.channelGuard.getConfig().cooldownUntil, "");
    assert.ok(grad.recoveryHistory.some((e) => e.event === "graduated_healthy" && e.winningTier === 1));
  } finally {
    env.cleanup();
  }
});

test("algo-recovery-agent flags retention_drop without applying spam cooldown", async () => {
  const env = makeTmpEnv("2026-12-30T21:00:00.000Z");
  try {
    env.addPublicVideo({ projectId: "h1", videoId: "vH1", title: "Hit One", publishedAt: "2026-12-26T16:00:00.000Z", views: 1000, avp: 72 });
    env.addPublicVideo({ projectId: "r1", videoId: "vR1", title: "Low Retention", publishedAt: "2026-12-29T16:00:00.000Z", views: 55, avp: 28 });

    const out = await env.agent.evaluateAndAdapt({ accountId: "slopaioftheday" });
    assert.equal(out.state, "healthy");
    assert.equal(out.tier, 0);
    assert.equal(out.transition, "retention_pivot");
    assert.equal(out.needsAiIntervention, true);
    assert.equal(env.channelGuard.getConfig().cooldownUntil, "");
    assert.match(env.agent.formatPromptDirectives(), /RETENTION PIVOT/);
  } finally {
    env.cleanup();
  }
});

test("video-studio HTTP endpoints expose /api/youtube/recovery, /check, and /reset", async () => {
  const env = makeTmpEnv("2026-12-30T21:00:00.000Z");
  const app = createVideoStudioApp({
    port: 0,
    disableMqtt: true,
    store: env.store,
    youtube: { getStatus: () => ({ connected: true }), ...env.youtube },
    channelGuard: env.channelGuard,
    algoRecoveryAgent: env.agent,
    videoConfigPath: env.videoConfigPath,
  });
  try {
    const { port, basePath } = await app.start();
    const base = `http://127.0.0.1:${port}${basePath}`;

    const gRes = await fetch(`${base}/api/youtube/recovery`);
    assert.equal(gRes.status, 200);
    const gJson = await gRes.json();
    assert.equal(gJson.state, "healthy");

    const cRes = await fetch(`${base}/api/youtube/recovery/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: "slopaioftheday", dryRun: true }),
    });
    assert.equal(cRes.status, 200);
    const cJson = await cRes.json();
    assert.equal(cJson.ok, true);

    const rRes = await fetch(`${base}/api/youtube/recovery/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "unit_test" }),
    });
    assert.equal(rRes.status, 200);
    const rJson = await rRes.json();
    assert.equal(rJson.state, "healthy");
  } finally {
    await app.stop();
    env.cleanup();
  }
});
