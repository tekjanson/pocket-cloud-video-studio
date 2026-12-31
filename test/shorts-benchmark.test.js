"use strict";

const assert = require("assert/strict");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const { createProjectStore } = require("../lib/project-store");
const { createDailyPipeline } = require("../lib/daily-pipeline");
const { createVideoStudioApp } = require("../server");
const {
  parseIsoDurationSec,
  isNonEnglishOrHinglishTitle,
  isKidsOrSpamBenchmarkCandidate,
  classifyTitlePattern,
  classifyTopicCluster,
  classifyNarrativeArchetype,
  classifyHookTechnique,
  extractAudienceTopicRequests,
  computeMovementScore,
  analyzeShortFeatures,
  analyzeOwnShorts,
  compareBenchmarkToOurs,
  aggregateRunsAndExtractRules,
  createShortsBenchmark,
} = require("../lib/shorts-benchmark");

const VISUALS_SCRIPT = path.resolve(__dirname, "..", "scripts", "benchmark-visuals.py");

test("7D taxonomy classifiers, movement score, and audience topic extraction classify Shorts across all dimensions", () => {
  assert.equal(parseIsoDurationSec("PT42S"), 42);
  assert.equal(parseIsoDurationSec("PT1M15S"), 75);
  assert.equal(classifyTitlePattern("Why Deep Sea Fish Have Transparent Heads"), "why-how-curiosity");
  assert.equal(classifyTitlePattern("Can a Crab Farm Its Own Food?"), "question-hook");
  assert.equal(classifyTitlePattern("Ranking Weirdest Sea Creatures #shorts"), "number-ranking");
  assert.equal(classifyTopicCluster({ title: "Why Yeti Crabs Farm Vent Bacteria" }), "deep-sea-biology");
  assert.equal(classifyTopicCluster({ title: "Why Saturn Rings Vanish Soon" }), "space-cosmos");
  assert.equal(classifyNarrativeArchetype({ title: "Glass Eyes vs Hairy Claws" }), "versus-contrast");
  assert.equal(classifyNarrativeArchetype({ title: "Ranking 5 Craziest Animals #shorts" }), "countdown-list");
  assert.equal(classifyHookTechnique({ openingHookText: "Look closely at its transparent skull!" }), "visual-command");
  assert.equal(classifyHookTechnique({ openingHookText: "Can this fish actually see through its head?" }), "direct-question");

  const reqs = extractAudienceTopicRequests([
    "Do a video on the mantis shrimp next please!",
    "Make one about goblin sharks!",
  ]);
  assert.ok(reqs.some((r) => /mantis shrimp/i.test(r)));

  const lowMove = computeMovementScore({ meanFrameDiff: 0.4, meanChangedAreaPct: 3, cutsPerMin: 2, localizedCelMotionPct: 5, frameProgressionDelta: 4 });
  const highMove = computeMovementScore({ meanFrameDiff: 4.2, meanChangedAreaPct: 24, cutsPerMin: 16, localizedCelMotionPct: 40, heroDof: 5 });
  assert.ok(highMove > lowMove + 40, `Expected highMove(${highMove}) >> lowMove(${lowMove})`);

  const feat = analyzeShortFeatures({
    videoId: "abc123",
    title: "Why Deep Sea Fish Have Transparent Heads #shorts",
    description: "Wait for the twist #ocean #science",
    isoDuration: "PT34S",
    views: 2500000,
    likes: 120000,
    comments: 4200,
    publishedAt: new Date(Date.now() - 20 * 86400000).toISOString(),
    opening3sHookText: "Look at the glowing emerald eyes inside its skull!",
    spokenWpm: 162,
    mediaMetrics: { meanFrameDiff: 3.8, meanChangedAreaPct: 19, cutsPerMin: 14, avgShotSec: 4.3, localizedCelMotionPct: 36, audioCrestRatio: 3.4 },
    visualDna: { artStyleClass: "3d-cgi-vibrant", meanLuma: 128, contrastStd: 52, meanSaturation: 0.48, captionBandScore: 0.22, frameProgressionDelta: 34 },
    topComments: ["Wait how does it see upwards?!", "Do a video about abyssal anglerfish next!"],
  });
  assert.equal(feat.durationSec, 34);
  assert.equal(feat.topicCluster, "deep-sea-biology");
  assert.equal(feat.hookTechnique, "visual-command");
  assert.equal(feat.artStyleClass, "3d-cgi-vibrant");
  assert.ok(feat.movementScore >= 60);
  assert.equal(feat.commentSignals.hasTopicRequest, true);
});

test("compareBenchmarkToOurs detects 7-dimension gaps and aggregateRunsAndExtractRules retains fresh rules + vision critiques", () => {
  const high = [
    analyzeShortFeatures({
      videoId: "h1",
      title: "Why Crabs Dance On Vents #shorts",
      durationSec: 28,
      views: 3000000,
      likes: 150000,
      comments: 5000,
      mediaMetrics: { meanFrameDiff: 4.1, meanChangedAreaPct: 22, cutsPerMin: 15, localizedCelMotionPct: 40, audioCrestRatio: 3.8 },
      visualDna: { artStyleClass: "3d-cgi-vibrant", meanLuma: 135, contrastStd: 54, meanSaturation: 0.52, captionBandScore: 0.24 },
      topComments: ["How does it survive the heat?", "Make a video on tube worms next!"],
    }),
    analyzeShortFeatures({
      videoId: "h2",
      title: "How Siphonophores Hunt In Darkness",
      durationSec: 36,
      views: 1800000,
      likes: 90000,
      comments: 3200,
      mediaMetrics: { meanFrameDiff: 3.6, meanChangedAreaPct: 18, cutsPerMin: 13, localizedCelMotionPct: 35, audioCrestRatio: 3.5 },
      visualDna: { artStyleClass: "painterly-storybook", meanLuma: 120, contrastStd: 48, meanSaturation: 0.44, captionBandScore: 0.20 },
      topComments: ["Insane biology!"],
    }),
  ];
  const ours = [
    {
      ...analyzeShortFeatures({
        videoId: "o1",
        title: "Here Is A Very Long Detailed Look At An Underwater Waffles And Owl Story Part One",
        durationSec: 58,
        views: 12,
        likes: 1,
        comments: 0,
        mediaMetrics: { meanFrameDiff: 0.9, meanChangedAreaPct: 4, cutsPerMin: 4, localizedCelMotionPct: 12, audioCrestRatio: 2.1 },
        visualDna: { artStyleClass: "dark-cinematic-moody", meanLuma: 42, contrastStd: 22, meanSaturation: 0.25, captionBandScore: 0.02 },
      }),
      lifeRulesEnforced: false,
    },
  ];
  const comp = compareBenchmarkToOurs(high, ours);
  const gapIds = comp.gaps.map((g) => g.id);
  assert.ok(gapIds.includes("gap-duration-pacing"));
  assert.ok(gapIds.includes("gap-title-brevity"));
  assert.ok(gapIds.includes("gap-living-motion-rig"));
  assert.ok(gapIds.includes("gap-movement-score-deficit"));
  assert.ok(gapIds.includes("gap-cut-cadence-slow"));
  assert.ok(gapIds.includes("gap-visual-brightness-contrast"));
  assert.ok(gapIds.includes("gap-visual-caption-pop"));
  assert.ok(gapIds.includes("gap-audio-punch"));
  assert.ok(gapIds.includes("gap-topic-archetype-opportunity"));
  assert.ok(comp.dimensions.movementAndCuts);
  assert.ok(comp.dimensions.artStyleAndVisuals);
  assert.ok(comp.dimensions.contentAndTopics);

  const nowMs = Date.now();
  const staleRun = {
    id: "bench-old",
    ranAt: new Date(nowMs - 30 * 86400000).toISOString(),
    highPerformers: [analyzeShortFeatures({ videoId: "old1", title: "Old Viral Clip", durationSec: 60, views: 9999999 }, nowMs)],
    comparison: { gaps: [{ id: "gap-stale" }] },
  };
  const freshRun = {
    id: "bench-fresh",
    ranAt: new Date(nowMs - 2 * 86400000).toISOString(),
    highPerformers: high,
    comparison: comp,
  };
  const rules = aggregateRunsAndExtractRules([staleRun, freshRun], {
    staleAfterDays: 14,
    nowMs,
    visionCritiques: [{ recordedAt: new Date(nowMs).toISOString(), directives: ["Boost foreground rim highlight +30%"] }],
  });
  assert.equal(rules.freshRunCount, 1);
  assert.equal(rules.staleRunCount, 1);
  assert.equal(rules.uniqueVideosAnalyzed, 2);
  assert.ok(rules.targets.minMovementScore >= 45);
  assert.ok(rules.audienceTopicIdeas.length >= 1);
  assert.ok(rules.promptDirectives.some((d) => d.includes("Vision Critique:")));
  assert.ok(!rules.recurringGaps["gap-stale"]);
});

test("benchmark-visuals.py analyzes sampled frames and builds side-by-side compare-sheet.png", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-vispy-"));
  try {
    // Generate two distinct PNG frames using Python PIL so script analyzes real pixels
    const f1 = path.join(tmpDir, "f1.png");
    const f2 = path.join(tmpDir, "f2.png");
    const f3 = path.join(tmpDir, "f3.png");
    execFileSync("python3", [
      "-c",
      `from PIL import Image, ImageDraw
for i, p in enumerate(${JSON.stringify([f1, f2, f3])}):
    im = Image.new('RGB', (180, 320), (30 + i*20, 90, 180))
    d = ImageDraw.Draw(im)
    d.ellipse([20+i*20, 80, 120+i*20, 200], fill=(245, 160, 40))
    d.rectangle([15, 220, 165, 265], fill=(250, 250, 250))
    im.save(p)`,
    ]);

    const mf = path.join(tmpDir, "mf.json");
    const out = path.join(tmpDir, "out.json");
    const sheet = path.join(tmpDir, "compare-sheet.png");
    fs.writeFileSync(
      mf,
      JSON.stringify({
        items: [
          { id: "bench:v1", group: "benchmark", title: "Viral Short #1", durationSec: 32, views: 5000000, movementScore: 76, cutsPerMin: 14, topicCluster: "weird-animals", hookTechnique: "direct-question", frames: [f1, f2, f3] },
          { id: "ours:p1", group: "ours", title: "Our Short #1", durationSec: 36, views: 0, movementScore: 68, cutsPerMin: 7, topicCluster: "deep-sea-biology", hookTechnique: "visual-command", frames: [f1, f3] },
        ],
      })
    );
    execFileSync("python3", [VISUALS_SCRIPT, "--manifest", mf, "--out", out, "--sheet", sheet]);
    const parsed = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(parsed.ok, true);
    assert.equal(parsed.items.length, 2);
    assert.ok(parsed.items[0].visualAnalyzed);
    assert.ok(parsed.items[0].frameProgressionDelta > 0);
    assert.ok(fs.existsSync(sheet) && fs.statSync(sheet).size > 2000);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("createShortsBenchmark pulls mocked YouTube Shorts, integrates into daily-pipeline, and serves 7D /api/benchmark/* routes", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-bench-"));
  try {
    const store = createProjectStore({ dataDir: path.join(tmpDir, "data") });
    store.createProject({ id: "our-short-1", title: "Inside Our Long Overly Explained Deep Sea Short Demo Video", format: "9:16" });

    const mockFetch = async (url) => {
      const s = String(url);
      if (s.includes("youtube/v3/search")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [{ id: { videoId: "ytShort1" } }, { id: { videoId: "ytShort2" } }],
          }),
        };
      }
      if (s.includes("youtube/v3/videos")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: "ytShort1",
                snippet: { title: "Why Yeti Crabs Farm Bacteria? #shorts", description: "#ocean #shorts", channelTitle: "OceanLab", publishedAt: new Date().toISOString() },
                contentDetails: { duration: "PT32S" },
                statistics: { viewCount: "2400000", likeCount: "140000", commentCount: "3800" },
                topicDetails: { topicCategories: ["https://en.wikipedia.org/wiki/Nature"] },
              },
              {
                id: "ytShort2",
                snippet: { title: "How Transparent Fish See Upward", description: "#nature", channelTitle: "DeepBio", publishedAt: new Date().toISOString() },
                contentDetails: { duration: "PT41S" },
                statistics: { viewCount: "1200000", likeCount: "65000", commentCount: "1900" },
                topicDetails: { topicCategories: ["https://en.wikipedia.org/wiki/Science"] },
              },
            ],
          }),
        };
      }
      if (s.includes("youtube/v3/commentThreads")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [{ snippet: { topLevelComment: { snippet: { textDisplay: "Wait how do their eyes rotate? Do abyssal squid next!" } } } }],
          }),
        };
      }
      if (s.includes("news.google.com/rss")) {
        return {
          ok: true,
          status: 200,
          text: async () => `<rss><channel><item><title>MBARI Films Rare Vent Octopus</title><link>https://example.org/mbari-octo</link><pubDate>${new Date().toUTCString()}</pubDate><source>OceanNews</source></item></channel></rss>`,
        };
      }
      if (s.includes("hn.algolia.com")) {
        return { ok: true, status: 200, json: async () => ({ hits: [] }) };
      }
      return { ok: false, status: 404, text: async () => "not found", json: async () => ({}) };
    };

    const mockYoutube = {
      getStatus: () => ({ connected: true, defaultAccountId: "slopaioftheday" }),
      getAccessToken: async () => "mock-token",
      fetchVideoStats: async () => ({}),
    };

    const videoConfigPath = path.join(tmpDir, "video-config.json");
    const benchmarksDir = path.join(tmpDir, "benchmarks");
    const benchmark = createShortsBenchmark({
      store,
      youtube: mockYoutube,
      videoConfigPath,
      benchmarksDir,
      fetchFn: mockFetch,
    });

    assert.equal(benchmark.getStatus().isStale, true);

    let capturedPrompt = "";
    const daily = createDailyPipeline({
      store,
      voiceClient: { listVoices: async () => ({ cloned: [{ id: "narrator" }] }) },
      agy: {
        startDailyResearchVideo: async (args) => {
          capturedPrompt = `${args.benchmarkDirectives || ""}\n${args.project.id}`;
          return { runId: "run-daily-1", sessionId: "sess-1" };
        },
      },
      youtube: mockYoutube,
      shortsBenchmark: benchmark,
      videoConfigPath,
      fetchFn: mockFetch,
    });

    const dailyRes = await daily.triggerRun({
      topic: "ocean biology",
      formats: ["9:16"],
      includeHackerNews: false,
    });
    assert.equal(dailyRes.ok, true);
    assert.equal(dailyRes.benchmarkAutoRefreshed, true);
    assert.equal(dailyRes.benchmarkApplied, true);
    assert.match(capturedPrompt, /7 dimensions/i);
    assert.equal(benchmark.getStatus().isStale, false);

    // HTTP endpoints check including /api/benchmark/critique
    const app = createVideoStudioApp({
      port: 0,
      dataDir: path.join(tmpDir, "data"),
      videoConfigPath,
      benchmarksDir,
      youtube: mockYoutube,
      shortsBenchmark: benchmark,
      fetchFn: mockFetch,
      agy: { startChat: async () => ({ runId: "r1" }) },
    });
    const started = await app.start();
    try {
      const base = `http://127.0.0.1:${started.port}/video-studio`;
      const critRes = await fetch(`${base}/api/benchmark/critique`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ directives: ["Use warmer contrast on underwater foregrounds"] }),
      });
      assert.equal(critRes.status, 200);

      const rulesRes = await fetch(`${base}/api/benchmark/rules`);
      const rulesJson = await rulesRes.json();
      assert.ok(rulesJson.rules.uniqueVideosAnalyzed >= 2);
      assert.ok(rulesJson.rules.promptDirectives.some((d) => d.includes("Vision Critique:")));
      assert.match(rulesJson.directives, /Content & Hooks:/);
    } finally {
      await app.stop();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("analyzeOwnShorts hydrates live views from p.youtube.videoId and records privacyStatus", async () => {
  const { analyzeOwnShorts } = require("../lib/shorts-benchmark");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-ownviews-"));
  try {
    const store = createProjectStore({ dataDir: path.join(tmpDir, "data") });
    store.createProject({ id: "pub-short", title: "Mantis Shrimp Punch Hits 50 MPH", format: "9:16" });
    store.updateMeta("pub-short", {
      youtube: { videoId: "vidPub1", accountId: "slopaioftheday", privacyStatus: "public", publishedAt: new Date().toISOString() },
    });
    store.createProject({ id: "unl-short", title: "Old Trial Short", format: "9:16" });
    store.updateMeta("unl-short", {
      youtube: { videoId: "vidUnl1", accountId: "slopaioftheday", privacyStatus: "unlisted", publishedAt: new Date().toISOString() },
    });

    const calls = [];
    const mockYoutube = {
      fetchVideoStats: async (ids, acct) => {
        calls.push({ ids, acct });
        return {
          vidPub1: { views: "185", likes: "4", comments: "1" },
          vidUnl1: { views: "41", likes: "0", comments: "0" },
        };
      },
    };
    const ours = await analyzeOwnShorts(store, mockYoutube, Date.now());
    assert.equal(calls.length, 1);
    assert.equal(calls[0].acct, "slopaioftheday");
    const pubItem = ours.find((x) => x.projectId === "pub-short");
    const unlItem = ours.find((x) => x.projectId === "unl-short");
    assert.equal(pubItem.views, 185);
    assert.equal(pubItem.privacyStatus, "public");
    assert.equal(unlItem.views, 41);
    assert.equal(unlItem.privacyStatus, "unlisted");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("isKidsOrSpamBenchmarkCandidate rejects Made-for-Kids, #kids, Animal Fact Time, and 50k+/0-comment videos", () => {
  const { isKidsOrSpamBenchmarkCandidate } = require("../lib/shorts-benchmark");
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "Cool Deep Sea Squid", views: 250000, comments: 420 }), false);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "Cool Deep Sea Squid", views: 250000, comments: 420, madeForKids: true }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "Animal Fact Time! #shorts #kids #learn", views: 75000000, comments: 0 }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "Deep Sea Hunter", views: 80000, comments: 0 }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "Learn Colors", tags: ["kidslearning"], views: 12000, comments: 5 }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "Tiny Glass Octopus", views: 12000, comments: 0 }), false);
  // Gaming / fictional monster / hydraulic press / mating clickbait rejections
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "EL GRAN MAJA VS DEEP SCREAMER! SEA MONSTERS BATTLE GMOD 3D ANIMATION", views: 900000, comments: 200 }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "How Does Godzilla Stand in the Middle of the Ocean?! #shorts", views: 1200000, comments: 500 }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "HYDRAULIC PRESS VS SEA MONSTERS! Garry's Mod", views: 500000, comments: 100 }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "Why Do Dogs Get Stuck Together After Mating? #Shorts", views: 2000000, comments: 400 }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "How This Deep-Sea Tube Worm Lives With No Mouth", views: 450000, comments: 310 }), false);
  // Non-English / Hinglish / fictional dinosaur rejections when relevanceLanguage='en'
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "माँ के पेट में बच्चा आखिर बनता कैसे है? #shorts", views: 100000, comments: 100 }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "Kangaroo apni pregnancy ko pause kaise kar leti hai?", views: 260000, comments: 150 }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "Raising an INDORAPTOR Jurassic World Hybrid #shorts", views: 7000000, comments: 900 }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "How This Deep-Sea Tube Worm Lives With No Mouth", views: 450000, comments: 310 }, { relevanceLanguage: "en" }), false);
});

test("breakout radar enforces English/US params, computes outlierRatio & breakoutScore, and exposes /api/benchmark/breakouts with driftAlerts", async () => {
  const { createShortsBenchmark, computeBreakoutScore } = require("../lib/shorts-benchmark");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-breakout-"));
  try {
    assert.ok(
      computeBreakoutScore({ viewsPerDay: 50000, ageDays: 5, outlierRatio: 8 }) >
      computeBreakoutScore({ viewsPerDay: 20000, ageDays: 120, outlierRatio: 0.2 })
    );
    const seenSearchUrls = [];
    const now = Date.now();
    const freshDate = new Date(now - 3 * 86400000).toISOString();
    const oldDate = new Date(now - 75 * 86400000).toISOString();

    const mockFetch = async (url) => {
      const s = String(url);
      if (s.includes("youtube/v3/search")) {
        seenSearchUrls.push(s);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              { id: { videoId: "vidFreshOutlier" } },
              { id: { videoId: "vidOldMega" } },
              { id: { videoId: "vidHindiSpam" } },
            ],
          }),
        };
      }
      if (s.includes("youtube/v3/videos")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: "vidFreshOutlier",
                snippet: { title: "How Sharks Freeze Mid-Swim?", description: "#Shorts #Animals", channelId: "chSmall", channelTitle: "SmallLab", publishedAt: freshDate },
                contentDetails: { duration: "PT34S" },
                statistics: { viewCount: "300000", likeCount: "18000", commentCount: "520" },
              },
              {
                id: "vidOldMega",
                snippet: { title: "Deep Sea Octopus Facts", description: "#Shorts", channelId: "chMega", channelTitle: "MegaNet", publishedAt: oldDate },
                contentDetails: { duration: "PT40S" },
                statistics: { viewCount: "2000000", likeCount: "60000", commentCount: "900" },
              },
              {
                id: "vidHindiSpam",
                snippet: { title: "Murgi Ke Andar Anda Kaise Banta Hai?", description: "#Shorts", channelId: "chHi", channelTitle: "HindiCh", publishedAt: freshDate },
                contentDetails: { duration: "PT36S" },
                statistics: { viewCount: "900000", likeCount: "40000", commentCount: "800" },
              },
            ],
          }),
        };
      }
      if (s.includes("youtube/v3/channels")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              { id: "chSmall", statistics: { subscriberCount: "20000" } },
              { id: "chMega", statistics: { subscriberCount: "5000000" } },
            ],
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const store = createProjectStore({ dataDir: path.join(tmpDir, "data") });
    store.createProject({ id: "own-short-a", title: "Short A", format: "9:16" });
    store.updateMeta("own-short-a", {
      youtube: { videoId: "ownVid1", accountId: "slopaioftheday", privacyStatus: "public", publishedAt: freshDate },
    });

    const bench = createShortsBenchmark({
      benchmarksDir: path.join(tmpDir, "benchmarks"),
      videoConfigPath: path.join(tmpDir, "video-config.json"),
      store,
      youtube: {
        getAccessToken: async () => "fake-tok",
        fetchVideoStats: async () => ({ ownVid1: { views: "120", likes: "3", comments: "0" } }),
      },
      fetchFn: mockFetch,
    });
    bench.updateConfig({ deepMedia: false, includeComments: false });
    const runRes = await bench.runBenchmark({ reason: "unit-test-breakouts", skipEngage: true });
    assert.equal(runRes.ok, true);
    assert.ok(seenSearchUrls.length >= 2);
    assert.ok(seenSearchUrls.every((u) => u.includes("relevanceLanguage=en") && u.includes("regionCode=US")));

    const winners = runRes.report.highPerformers;
    assert.equal(winners.length, 2, "Hindi/Hinglish candidate must be filtered out");
    assert.equal(winners[0].videoId, "vidFreshOutlier", "Fresh high-outlier Short should rank ahead of old mega-channel video");
    assert.equal(winners[0].outlierRatio, 15);
    assert.equal(winners[0].isFreshBreakout, true);
    assert.ok(winners[0].breakoutScore > winners[1].breakoutScore);

    const brief = bench.getBreakoutBrief({
      limit: 5,
      analyticsByVideoId: { ownVid1: { averageViewPercentage: 42.5, averageViewDuration: 11, subscribersGained: 0, shares: 0 } },
    });
    assert.equal(brief.ok, true);
    assert.equal(brief.freshBreakoutCount, 1);
    assert.equal(brief.topBreakouts[0].videoId, "vidFreshOutlier");
    assert.equal(brief.ownChannelAudit.recentSummary.avgViewPercentage, 42.5);
    const alertCodes = brief.driftAlerts.map((a) => a.code);
    assert.ok(alertCodes.includes("stale-or-missing-fresh-breakouts"));
    assert.ok(alertCodes.includes("low-own-retention-avp"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("language filter rejects Czech/Latin-extended and non-English snippet languages while keeping English Shorts", () => {
  assert.equal(isNonEnglishOrHinglishTitle("Co kdybys mohl dýchat pod vodou?"), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "Co kdybys mohl dýchat pod vodou?", views: 120000, comments: 50 }, { relevanceLanguage: "en" }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "Deep Sea Wonder", defaultAudioLanguage: "cs", views: 120000, comments: 50 }, { relevanceLanguage: "en" }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "Amazing Crab Facts", defaultLanguage: "es", views: 120000, comments: 50 }, { relevanceLanguage: "en" }), true);
  assert.equal(isKidsOrSpamBenchmarkCandidate({ title: "How This Crab Survives Boiling Vents", defaultAudioLanguage: "en-US", views: 120000, comments: 50 }, { relevanceLanguage: "en" }), false);
});

test("analyzeOwnShorts reads description/tags from full project and getBreakoutBrief computes recent10 from published Shorts", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-bench-own-"));
  try {
    const store = createProjectStore({ dataDir: path.join(tmpDir, "data") });
    store.createProject({ id: "pub-short-1", title: "Published Deep-Sea Short", format: "9:16" });
    store.updateMeta("pub-short-1", {
      description: "An anglerfish glow #Shorts #OceanScience #DeepSea",
      tags: ["Shorts", "DeepSea", "Anglerfish"],
      youtube: { videoId: "pubVid1", accountId: "slopaioftheday", privacyStatus: "public", publishedAt: "2026-12-25T16:30:00.000Z" },
    });
    store.saveStoryboard("pub-short-1", {
      title: "Published Deep-Sea Short",
      format: "9:16",
      scenes: [
        { id: "s1", narration: "This deep-sea fish carries a glowing fishing pole right on its forehead in total pitch-black darkness far below the surface where sunlight never reaches and hungry predators drift past silently waiting for the slightest flicker of blue light.", durationSec: 15 },
        { id: "s2", narration: "Tiny glowing bacteria pack the bulb like a living lantern so curious prey swim straight toward those needle-sharp jaws every single time without ever realizing the lure belongs to an ambush hunter hiding right behind it.", durationSec: 16 },
      ],
    });

    store.createProject({ id: "demo-5s-draft", title: "Tiny 5s Tech Demo", format: "9:16" });
    store.saveStoryboard("demo-5s-draft", {
      title: "Tiny 5s Tech Demo",
      format: "9:16",
      scenes: [{ id: "s1", narration: "Quick test.", durationSec: 5 }],
    });

    const analyzed = await analyzeOwnShorts(store, null, Date.parse("2026-12-27T12:00:00.000Z"));
    const pubItem = analyzed.find((x) => x.projectId === "pub-short-1");
    assert.ok(pubItem);
    assert.ok(pubItem.hashtagCount > 0, `expected hashtagCount > 0, got ${pubItem.hashtagCount}`);
    assert.equal(pubItem.isPublished, true);
    const demoItem = analyzed.find((x) => x.projectId === "demo-5s-draft");
    assert.ok(demoItem);
    assert.equal(demoItem.isPublished, false);

    const bench = createShortsBenchmark({
      benchmarksDir: path.join(tmpDir, "benchmarks"),
      videoConfigPath: path.join(tmpDir, "video-config.json"),
      store,
      youtube: {
        getAccessToken: async () => "fake-tok",
        fetchVideoStats: async () => ({ pubVid1: { views: "500", likes: "12", comments: "1" } }),
      },
      fetchFn: async (url) => {
        const s = String(url);
        if (s.includes("youtube/v3/search")) {
          return { ok: true, status: 200, json: async () => ({ items: [{ id: { videoId: "extEn1" } }] }) };
        }
        if (s.includes("youtube/v3/videos")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: [{
                id: "extEn1",
                snippet: {
                  title: "Weird Deep-Sea Fish Fact #shorts",
                  description: "Ocean science #deepsea #nature",
                  channelId: "chEn1",
                  channelTitle: "Science Lab",
                  publishedAt: "2026-12-24T10:00:00.000Z",
                  defaultAudioLanguage: "en-US",
                  tags: ["shorts", "science"],
                },
                contentDetails: { duration: "PT35S" },
                statistics: { viewCount: "250000", likeCount: "4000", commentCount: "120" },
                status: { madeForKids: false },
              }],
            }),
          };
        }
        if (s.includes("youtube/v3/channels")) {
          return { ok: true, status: 200, json: async () => ({ items: [{ id: "chEn1", statistics: { subscriberCount: "10000" } }] }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      },
    });
    bench.updateConfig({ deepMedia: false, includeComments: false });
    const runRes = await bench.runBenchmark({ reason: "test-own-and-recent", skipEngage: true });
    assert.equal(runRes.ok, true);

    const brief = bench.getBreakoutBrief({ limit: 5 });
    const alertCodes = brief.driftAlerts.map((a) => a.code);
    assert.equal(alertCodes.includes("zero-hashtag-packaging"), false, `unexpected zero-hashtag-packaging in ${alertCodes.join(",")}`);
    assert.equal(alertCodes.includes("recent-duration-below-floor"), false, `unpublished 5s demo should not drag recentDuration (${brief.ownChannelAudit.recentSummary.medianDurationSec}s)`);
    assert.ok(brief.ownChannelAudit.recentSummary.medianDurationSec >= 26);
    assert.ok(brief.ownChannelAudit.topVideos.length > 0);
    assert.ok(brief.ownChannelAudit.topVideos.every((v) => v.isPublished), "topVideos should only include published Shorts");
    assert.ok(brief.ownChannelAudit.bottomVideos.length > 0);
    assert.ok(brief.ownChannelAudit.bottomVideos.every((v) => v.isPublished), "bottomVideos should only include published Shorts");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
