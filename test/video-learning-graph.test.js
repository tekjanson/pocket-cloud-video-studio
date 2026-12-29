"use strict";

const assert = require("assert/strict");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const { createProjectStore } = require("../lib/project-store");
const { createVideoStudioApp } = require("../server");
const { analyzeShortFeatures, createShortsBenchmark } = require("../lib/shorts-benchmark");
const {
  buildVideoLearningGraph,
  computeFeatureCorrelations,
  deriveNextVideoBlueprint,
} = require("../lib/video-learning-graph");

const VIZ_SCRIPT = path.resolve(__dirname, "..", "scripts", "learning-graph-viz.py");

test("buildVideoLearningGraph connects viral benchmarks and own trajectory with correlations and blueprint", () => {
  const nowMs = Date.now();
  const bench1 = analyzeShortFeatures({
    videoId: "b1",
    title: "Fast Bright Animal #shorts",
    durationSec: 28,
    views: 50000000,
    movementScore: 80,
    cutsPerMin: 45,
    visualDna: { meanLuma: 92, contrastStd: 58, meanSaturation: 0.54, artStyleClass: "2d-flat-vector", captionBandScore: 0.14 },
  }, nowMs);
  const bench2 = analyzeShortFeatures({
    videoId: "b2",
    title: "Medium Animal Fact",
    durationSec: 36,
    views: 8000000,
    movementScore: 68,
    cutsPerMin: 24,
    visualDna: { meanLuma: 76, contrastStd: 48, meanSaturation: 0.45, artStyleClass: "painterly-storybook", captionBandScore: 0.08 },
  }, nowMs);
  const bench3 = analyzeShortFeatures({
    videoId: "b3",
    title: "Slower Animal Clip",
    durationSec: 54,
    views: 900000,
    movementScore: 52,
    cutsPerMin: 12,
    visualDna: { meanLuma: 52, contrastStd: 35, meanSaturation: 0.30, artStyleClass: "dark-cinematic-moody", captionBandScore: 0.02 },
  }, nowMs);

  const own1 = {
    ...analyzeShortFeatures({
      videoId: "s1",
      title: "Old Dark Sea Clip",
      durationSec: 47,
      views: 0,
      movementScore: 21,
      cutsPerMin: 8,
      publishedAt: new Date(nowMs - 2 * 86400000).toISOString(),
      visualDna: { meanLuma: 39, contrastStd: 42, meanSaturation: 0.55, artStyleClass: "2d-flat-vector" },
    }, nowMs),
    projectId: "old-sea-short",
    lifeRulesEnforced: false,
  };
  const own2 = {
    ...analyzeShortFeatures({
      videoId: "s2",
      title: "Glass-Head Fish vs Blind Vent Crabs",
      durationSec: 36.4,
      views: 0,
      movementScore: 45,
      cutsPerMin: 12,
      publishedAt: new Date(nowMs - 1 * 86400000).toISOString(),
      visualDna: { meanLuma: 39, contrastStd: 49, meanSaturation: 0.51, artStyleClass: "2d-flat-vector" },
    }, nowMs),
    projectId: "living-abyss-ecosystem-v2",
    lifeRulesEnforced: true,
    heroDof: 4,
  };

  const graph = buildVideoLearningGraph({
    runs: [{ id: "r1", ranAt: new Date(nowMs).toISOString(), highPerformers: [bench1, bench2, bench3], ourShorts: [own1, own2] }],
    ourShorts: [own1, own2],
    activeRules: { targets: { targetDurationSec: 34, minMovementScore: 70, targetCutsPerMin: 24, targetMeanLuma: 86 }, promptDirectives: ["Move faster"] },
    nowMs,
  });

  assert.equal(graph.summary.benchmarkVideoCount, 3);
  assert.equal(graph.summary.ownVideoCount, 2);
  assert.ok(graph.edges.some((e) => e.from === "video:living-abyss-ecosystem-v2" && e.type === "IMPROVED_OVER" && e.to === "video:old-sea-short"));
  assert.ok(graph.edges.some((e) => e.from === "video:living-abyss-ecosystem-v2" && e.type === "BENCHMARKED_AGAINST"));
  const moveCorr = graph.correlations.find((c) => c.feature === "movementScore");
  assert.ok(moveCorr && moveCorr.pearsonR > 0.8, `Expected positive movement correlation, got ${JSON.stringify(moveCorr)}`);
  assert.ok(graph.nextVideoBlueprint.minMovementScore >= 70);
  assert.equal(graph.ourProgress.length, 2);

  // Also test learning-graph-viz.py renders a crisp 1600x960 PNG dashboard
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-lgviz-"));
  try {
    const inJson = path.join(tmpDir, "graph.json");
    const outPng = path.join(tmpDir, "dashboard.png");
    fs.writeFileSync(inJson, JSON.stringify(graph, null, 2));
    execFileSync("python3", [VIZ_SCRIPT, "--input", inJson, "--out", outPng]);
    assert.ok(fs.existsSync(outPng) && fs.statSync(outPng).size > 10000);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("HTTP /api/benchmark/graph, /rebuild, and /learning-dashboard.png work cleanly", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-lgraph-http-"));
  try {
    const store = createProjectStore({ dataDir: path.join(tmpDir, "data") });
    store.createProject({ id: "short-a", title: "Why Mantis Shrimp Boils Water", format: "9:16" });

    const videoConfigPath = path.join(tmpDir, "video-config.json");
    const benchmarksDir = path.join(tmpDir, "benchmarks");
    const benchmark = createShortsBenchmark({ store, videoConfigPath, benchmarksDir });

    const app = createVideoStudioApp({
      port: 0,
      dataDir: path.join(tmpDir, "data"),
      videoConfigPath,
      benchmarksDir,
      shortsBenchmark: benchmark,
      agy: { startChat: async () => ({ runId: "r1" }) },
    });
    const started = await app.start();
    try {
      const base = `http://127.0.0.1:${started.port}/video-studio`;
      const rbRes = await fetch(`${base}/api/benchmark/graph/rebuild`, { method: "POST", body: "{}" });
      const rbJson = await rbRes.json();
      assert.equal(rbRes.status, 200);
      assert.equal(rbJson.ok, true);
      assert.ok(rbJson.graph.summary.ownVideoCount >= 1);

      const gRes = await fetch(`${base}/api/benchmark/graph`);
      const gJson = await gRes.json();
      assert.equal(gRes.status, 200);
      assert.equal(gJson.graph.summary.ownVideoCount >= 1, true);

      const pngRes = await fetch(`${base}/api/benchmark/learning-dashboard.png`);
      assert.equal(pngRes.status, 200);
      const buf = Buffer.from(await pngRes.arrayBuffer());
      assert.ok(buf.length > 5000);
    } finally {
      await app.stop();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
