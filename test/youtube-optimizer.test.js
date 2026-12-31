"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const {
  canonicalizePublicLink,
  buildOptimizedHashtags,
  parseChaptersSummary,
  classifyTitlePattern,
  auditTitleDiversity,
  auditOpeningHook,
  auditYouTubePackaging,
} = require("../lib/youtube-optimizer");
const { buildThumbnailDocument } = require("../lib/scene-renderers");
const { ART_TEMPLATE_STYLES, buildArtTemplateHtml } = require("../lib/art-templates");
const { buildKineticStageHtml } = require("../lib/motion-engine");
const { applyPronunciation, mapDisplayTextToTimings } = require("../lib/voice-client");
const { buildVideoDescription, createYouTubePublisher } = require("../lib/youtube-publisher");
const { createProjectStore } = require("../lib/project-store");
const { auditStoryboard } = require("../lib/consistency-auditor");
const { createVideoStudioApp } = require("../server");

test("auditYouTubePackaging flags brand-prefix titles, manual framing, wordy thumbnails, and unsafe links", () => {
  const bad = auditYouTubePackaging({
    meta: {
      title: "Riddle's Diary: How to Use an Enchanted E-Ink AI Notebook",
      description: "A genuinely magical thinking partner with mobile active visual data collection.",
      blogUrl: "https://docs.google.com/document/d/abc123/preview",
      links: [{ label: "Local", url: "http://192.0.2.50:4300/" }],
      tags: ["One", "Two"],
    },
    storyboard: {
      format: "16:9",
      thumbnail: {
        title: "Riddle's Diary: How to Use an Enchanted E-Ink AI Notebook",
        subtitle: "This subtitle has way too many words to ever remain readable on a mobile YouTube card",
        bgSceneId: "scene-1",
        bgImage: "",
      },
    },
    chaptersTxt: "00:10 Late Start\n00:15 Too Close",
    durationSec: 85,
  });

  assert.equal(bad.passed, false);
  const ids = new Set(bad.checks.map((c) => c.id));
  assert.ok(ids.has("yt-title-brand-prefix"));
  assert.ok(ids.has("yt-title-manual-framing"));
  assert.ok(ids.has("yt-thumb-wordy"));
  assert.ok(ids.has("yt-thumb-repeats-title"));
  assert.ok(ids.has("yt-thumb-subtitle-clutter"));
  assert.ok(ids.has("yt-thumb-bg-scene"));
  assert.ok(ids.has("yt-link-unsafe-blogUrl"));
  assert.ok(ids.has("yt-link-unsafe-links[0]"));
  assert.ok(ids.has("yt-links-missing-repo"));
  assert.ok(ids.has("yt-chapters-zero"));
  assert.ok(ids.has("yt-chapters-count"));
  assert.ok(ids.has("yt-chapters-spacing"));
  assert.ok(ids.has("yt-format-funnel"));

  const good = auditYouTubePackaging({
    meta: {
      title: "I Built Tom Riddle's Diary for Real on an E-Ink Tablet",
      description:
        "We built alien intelligence and stuffed it into a 1998 chat box. So I turned my Onyx Boox e-ink tablet into Tom Riddle's Diary.",
      repoUrl: "https://github.com/example/pocket-cloud-riddles-diary",
      blogUrl: "https://example.com/waymark/public/sheet1/post/doc1",
      relatedVideoUrl: "https://youtu.be/MaW2QLNuyao",
      tags: ["RiddlesDiary", "EInk", "OnyxBoox", "OpenSource", "LocalAI", "SmartHome", "3DPrinting", "Homelab"],
      hashtags: ["#EInk", "#OpenSourceAI", "#Homelab"],
    },
    storyboard: {
      format: "16:9",
      thumbnail: {
        badge: "E-INK AI",
        title: "IT WRITES BACK.",
        subtitle: "",
        bgImage: "hero-diary.jpg",
      },
    },
    chaptersTxt: "00:00 The Idea\n00:16 How It Feels\n00:35 Live Walkthrough\n01:05 3D Parts",
    durationSec: 210,
  });

  assert.equal(good.passed, true, JSON.stringify(good.checks));
  assert.ok(good.score >= 95, `Expected score >= 95, got ${good.score}`);
  assert.equal(canonicalizePublicLink("https://example.com/waymark/#/sheet/abc").issue, "waymark-hash-url");
  assert.deepEqual(buildOptimizedHashtags({ meta: { format: "9:16", tags: ["ESP32", "DIY Tech", "100% Agentic"] } }), [
    "#Shorts",
    "#ESP32",
    "#DIYTech",
  ]);
  assert.equal(parseChaptersSummary("00:00 A\n00:15 B\n00:30 C").count, 3);
});

test("buildThumbnailDocument omits empty badge, brightens bg, and scales short titles", () => {
  const html = buildThumbnailDocument(
    {
      badge: "",
      title: "IT WRITES BACK.",
      subtitle: "",
      accent: "#f59e0b",
    },
    "data:image/png;base64,AA=="
  );
  assert.equal(html.includes('<div class="badge">'), false);
  assert.match(html, /brightness\(0\.92\)/);
  assert.match(html, /font-size:\s*112px/);
  assert.match(html, /border-left:\s*8px solid #f59e0b/);
});

test("buildVideoDescription puts links above the fold before Chapters and appends hashtags", () => {
  const desc = buildVideoDescription({
    meta: {
      description: "I wired 6 old Android phones into a self-healing cluster.",
      repoUrl: "https://github.com/example/pocket-cloud-public",
      blogUrl: "https://example.com/waymark/public/sheet1/post/doc1",
      relatedVideoUrl: "https://youtu.be/YCNhRPBXEKE",
      hashtags: ["#Homelab", "#SelfHosted", "#LocalAI"],
    },
    chaptersTxt: "00:00 Intro\n00:20 Architecture\n00:45 Proof",
  });

  const linksIdx = desc.indexOf("Links & Resources:");
  const chaptersIdx = desc.indexOf("Chapters:");
  const disclosureIdx = desc.indexOf("Production: 100% Agentic");
  const hashtagIdx = desc.indexOf("#Homelab #SelfHosted #LocalAI");
  assert.ok(linksIdx > 0 && chaptersIdx > linksIdx && disclosureIdx > chaptersIdx && hashtagIdx > disclosureIdx);
});

test("buildVideoDescription and buildVideoTags keep 9:16 Shorts clean and niche-pure", () => {
  const { buildVideoTags } = require("../lib/youtube-publisher");
  const desc = buildVideoDescription({
    meta: {
      format: "9:16",
      description: "This octopus disappears by shrinking its own shadow.",
      repoUrl: "https://github.com/example/pocket-cloud-public",
      blogUrl: "https://example.com/waymark/public/sheet1/post/doc1",
      hashtags: ["#DeepSea", "#GlassOctopus", "#Shorts"],
    },
    chaptersTxt: "00:00 Hook\n00:10 Shadow",
  });
  assert.ok(!desc.includes("Links & Resources:"));
  assert.ok(!desc.includes("Chapters:"));
  assert.ok(!desc.includes("100% Agentic"));
  assert.ok(desc.includes("This octopus disappears by shrinking its own shadow."));
  assert.ok(desc.includes("#Shorts #DeepSea #GlassOctopus"));

  const shortTags = buildVideoTags({ format: "9:16", tags: ["DeepSea", "GlassOctopus", "Shorts"] });
  assert.ok(!shortTags.includes("100% Agentic"));
  assert.ok(!shortTags.includes("AgenticAI"));

  const longTags = buildVideoTags({ format: "16:9", tags: ["PocketCloud"] });
  assert.ok(longTags.includes("100% Agentic"));
});

test("updateVideoMetadata uploads thumbnail.png, handles containsSyntheticMedia fallback, and clears warnings", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-yt-thumb-"));
  const oauthPath = path.join(tmp, "oauth.json");
  const buildDir = path.join(tmp, "build");
  fs.mkdirSync(buildDir, { recursive: true });
  fs.writeFileSync(path.join(buildDir, "thumbnail.png"), Buffer.from("png-bytes"));
  fs.writeFileSync(path.join(buildDir, "chapters.txt"), "00:00 Hook\n00:20 Build\n00:45 Proof\n");
  fs.writeFileSync(
    oauthPath,
    JSON.stringify({ clientId: "cid", clientSecret: "csec", refreshToken: "rtok" })
  );

  let putCount = 0;
  let thumbUploaded = false;
  let lastPutBody = null;
  const mockFetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith("https://oauth2.googleapis.com/token")) {
      return { ok: true, async json() { return { access_token: "atok", expires_in: 3600 }; } };
    }
    if (u.includes("youtube/v3/videos?part=snippet,status&id=")) {
      return {
        ok: true,
        async json() {
          return {
            items: [{
              id: "vid999",
              snippet: { title: "Old Title", categoryId: "28", tags: ["Old"] },
              status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
            }],
          };
        },
      };
    }
    if (u.includes("youtube/v3/videos?part=snippet,status") && opts && opts.method === "PUT") {
      putCount++;
      lastPutBody = JSON.parse(opts.body);
      if (putCount === 1 && lastPutBody.status.containsSyntheticMedia === true) {
        return {
          ok: false,
          status: 400,
          async text() { return "Unknown field containsSyntheticMedia"; },
          async json() { return { error: { message: "Unknown field containsSyntheticMedia" } }; },
        };
      }
      return { ok: true, async json() { return { id: "vid999" }; } };
    }
    if (u.includes("youtube/v3/thumbnails/set?videoId=vid999") && opts && opts.method === "POST") {
      thumbUploaded = true;
      return { ok: true, async json() { return { items: [{ default: { url: "https://img/thumb.png" } }] }; } };
    }
    return { ok: false, status: 404, async text() { return "not found"; }, async json() { return {}; } };
  };

  try {
    const pub = createYouTubePublisher({ oauthPath, fetchFn: mockFetch });
    const res = await pub.updateVideoMetadata({
      videoId: "vid999",
      buildDir,
      meta: {
        title: "I Built Tom Riddle's Diary for Real",
        description: "Live e-ink demo.",
        repoUrl: "https://github.com/example/pocket-cloud-riddles-diary",
      },
    });
    assert.equal(res.ok, true);
    assert.equal(putCount, 2);
    assert.equal(lastPutBody.status.containsSyntheticMedia, undefined);
    assert.equal(thumbUploaded, true);
    assert.equal(res.thumbnailUpdated, true);
    assert.equal(res.warnings.length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("video-studio server exposes GET /packaging and POST /thumbnail endpoints", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-pkg-api-"));
  const store = createProjectStore({ dataDir: tmp });
  const proj = store.createProject({
    id: "pkg-demo",
    title: "I Wired 6 Old Phones Into a Self-Healing Cluster",
    topic: "Old phones cluster",
    repoUrl: "https://github.com/example/pocket-cloud-public",
    blogUrl: "https://example.com/waymark/public/sheet1/post/doc1",
    tags: ["Homelab", "AndroidCluster", "SelfHosted", "OpenSource", "LocalAI", "PocketCloud"],
  });
  const revDir = path.join(proj.buildsDir, "v1");
  fs.mkdirSync(revDir, { recursive: true });
  fs.writeFileSync(path.join(revDir, "build.json"), JSON.stringify({ revision: "v1", durationSec: 75 }), "utf8");
  fs.writeFileSync(path.join(revDir, "chapters.txt"), "00:00 Hook\n00:25 Mesh\n00:50 Proof\n", "utf8");

  let renderedThumbCfg = null;
  const stubRenderer = {
    ffmpegBin: "ffmpeg",
    async closeBrowser() {},
    async renderThumbnail({ thumbnail, outPng }) {
      renderedThumbCfg = thumbnail;
      fs.writeFileSync(outPng, Buffer.from("fake-png"));
      return outPng;
    },
  };
  const app = createVideoStudioApp({
    port: 0,
    disableMqtt: true,
    store,
    renderer: stubRenderer,
    videoConfigPath: path.join(tmp, "video-config.json"),
  });

  try {
    const { port, basePath } = await app.start();
    const base = `http://127.0.0.1:${port}${basePath}`;

    const patchRes = await fetch(`${base}/api/projects/pkg-demo`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "I Turned 6 Old Phones Into an AI Cluster" }),
    });
    assert.equal(patchRes.status, 200);

    const thumbRes = await fetch(`${base}/api/projects/pkg-demo/thumbnail`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ thumbnail: { badge: "$0 / MO", title: "6 OLD PHONES.", subtitle: "" } }),
    });
    assert.equal(thumbRes.status, 200);
    const thumbJson = await thumbRes.json();
    assert.equal(thumbJson.ok, true);
    assert.equal(renderedThumbCfg.title, "6 OLD PHONES.");
    assert.equal(fs.existsSync(path.join(revDir, "thumbnail.png")), true);

    const projAfter = await (await fetch(`${base}/api/projects/pkg-demo`)).json();
    assert.equal(projAfter.project.title, "I Turned 6 Old Phones Into an AI Cluster");
    assert.equal(projAfter.project.storyboard.title, "I Turned 6 Old Phones Into an AI Cluster");

    const pkgRes = await fetch(`${base}/api/projects/pkg-demo/packaging`);
    assert.equal(pkgRes.status, 200);
    const pkgJson = await pkgRes.json();
    assert.equal(pkgJson.ok, true);
    assert.equal(pkgJson.packaging.summary.thumbTitle, "6 OLD PHONES.");
    assert.match(pkgJson.preview.description, /github\.com\/example\/pocket-cloud-public/);

    // Sibling project with another "I <verb>..." title triggers diversity failure automatically
    store.createProject({
      id: "pkg-sibling",
      title: "I Built an E-Ink Tablet That Writes Back",
      topic: "E-Ink tablet",
      repoUrl: "https://github.com/example/pocket-cloud-riddles-diary",
      blogUrl: "https://example.com/waymark/public/sheet1/post/doc2",
      tags: ["EInk", "OnyxBoox", "OpenSource", "LocalAI", "SmartHome", "Homelab"],
    });
    const sibPkgRes = await fetch(`${base}/api/projects/pkg-sibling/packaging`);
    assert.equal(sibPkgRes.status, 200);
    const sibPkgJson = await sibPkgRes.json();
    assert.equal(sibPkgJson.packaging.passed, false);
    assert.ok(sibPkgJson.packaging.checks.some((c) => c.id === "yt-title-repeat-i-opener"));
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("auditTitleDiversity prevents repetitive I-statements, repeated archetypes, and repeated scaffolds", () => {
  const iRepeat = auditTitleDiversity("I Wired Two $13 ESP32s Into a Hands-Free Rig", [
    "I Built Tom Riddle's Diary on an E-Ink Tablet",
    "Old Android Phones + 1 Home GPU = Zero Cloud Bills",
  ]);
  assert.equal(iRepeat.passed, false);
  const iIds = new Set(iRepeat.checks.map((c) => c.id));
  assert.ok(iIds.has("yt-title-repeat-i-opener"));
  assert.ok(iIds.has("yt-title-repeat-archetype"));
  assert.ok(iRepeat.suggestedArchetypes.includes("imperative-outcome"));
  assert.equal(iRepeat.suggestedArchetypes.includes("first-person-build"), false);

  const scaffoldRepeat = auditTitleDiversity("Old Phones + 1 GPU = My AI Cloud", [
    "Two ESP32s + 1 Button = Instant Photo Reports",
  ]);
  assert.equal(scaffoldRepeat.passed, false);
  assert.ok(scaffoldRepeat.checks.some((c) => c.id === "yt-title-repeat-archetype"));
  assert.ok(scaffoldRepeat.checks.some((c) => c.id === "yt-title-repeat-scaffold"));

  const overlapCheck = auditTitleDiversity("E-Ink Tablet Writes Back Like Riddle's Diary", [
    "This E-Ink Notebook Writes Back Like Tom Riddle's Diary",
  ]);
  assert.ok(overlapCheck.checks.some((c) => c.id === "yt-title-lexical-overlap"));
  assert.equal(classifyTitlePattern("Press One $5 Pocket Button, Get Instant AI Photo Reports").archetype, "imperative-outcome");
});

test("auditYouTubePackaging passes 100/100 across all 3 distinct non-I title structures", () => {
  const candidates = [
    {
      title: "Old Android Phones + 1 Home GPU = Zero Cloud Bills",
      thumb: "OLD PHONES. MY AI CLOUD.",
      tags: ["AndroidCluster", "Homelab", "SelfHosted", "OldPhones", "LocalAI", "OpenSource"],
    },
    {
      title: "This E-Ink Notebook Writes Back Like Tom Riddle's Diary",
      thumb: "IT WRITES BACK.",
      tags: ["RiddlesDiary", "EInk", "OnyxBoox", "OpenSource", "LocalAI", "SmartHome"],
    },
    {
      title: "Press One $5 Pocket Button, Get Instant AI Photo Reports",
      thumb: "1 CLICK. AI REPORT.",
      tags: ["ESP32", "SmartGlasses", "EvenRealities", "WearableAI", "OpenSource", "DIYTech"],
    },
  ];

  for (let i = 0; i < candidates.length; i++) {
    const cur = candidates[i];
    const recentTitles = candidates.filter((_, idx) => idx !== i).map((c) => c.title);
    const pkg = auditYouTubePackaging({
      meta: {
        title: cur.title,
        description: "Concrete builder demo with real hardware and zero monthly subscriptions.",
        repoUrl: "https://github.com/example/pocket-cloud-public",
        blogUrl: "https://example.com/waymark/public/sheet1/post/doc1",
        relatedVideoUrl: "https://youtu.be/YCNhRPBXEKE",
        tags: cur.tags,
      },
      storyboard: {
        format: "16:9",
        thumbnail: { badge: "LIVE", title: cur.thumb, subtitle: "", bgImage: "hero.jpg" },
      },
      chaptersTxt: "00:00 Hook\n00:25 Build\n00:50 Proof",
      durationSec: 210,
      recentTitles,
    });
    assert.equal(pkg.passed, true, `${cur.title}: ${JSON.stringify(pkg.checks)}`);
    assert.equal(pkg.score, 100, `${cur.title}: ${JSON.stringify(pkg.checks)}`);
  }
});

test("auditYouTubePackaging enforces format duration bands and opening hook pacing", () => {
  const baseMeta = {
    title: "Can Two $8 ESP32-CAMs Hack Into a Solar Shed?",
    description: "Chaining two ESP32-CAMs over BLE to scout a locked solar dongle.",
    repoUrl: "https://github.com/example/pocket-cloud-public",
    blogUrl: "https://example.com/waymark/public/sheet1/post/doc1",
    relatedVideoUrl: "https://youtu.be/MaW2QLNuyao",
    tags: ["ESP32", "Solar", "Homelab", "Bluetooth", "OpenSource", "DIYTech"],
  };
  const baseSb = (format) => ({
    format,
    thumbnail: { badge: "BLE", title: "TWO $8 CHIPS.", subtitle: "", bgImage: "hero.jpg" },
    scenes: [{ id: "hook", narration: "This $8 ESP32 just flashed itself over Bluetooth.", pauseAfterSec: 0.3 }],
  });

  // 9:16 Short checks
  assert.equal(auditYouTubePackaging({ meta: baseMeta, storyboard: baseSb("9:16"), durationSec: 42 }).score, 100);
  const shortLong = auditYouTubePackaging({ meta: baseMeta, storyboard: baseSb("9:16"), durationSec: 75 });
  assert.ok(shortLong.checks.some((c) => c.id === "yt-duration-short-too-long"));
  const shortOver = auditYouTubePackaging({ meta: baseMeta, storyboard: baseSb("9:16"), durationSec: 195 });
  assert.equal(shortOver.passed, false);
  assert.ok(shortOver.checks.some((c) => c.id === "yt-duration-short-over-limit"));
  const shortTiny = auditYouTubePackaging({ meta: baseMeta, storyboard: baseSb("9:16"), durationSec: 12 });
  assert.ok(shortTiny.checks.some((c) => c.id === "yt-duration-short-too-short"));

  // 16:9 dead zone vs optimal
  const deadZone = auditYouTubePackaging({ meta: baseMeta, storyboard: baseSb("16:9"), durationSec: 90 });
  assert.equal(deadZone.passed, true);
  assert.equal(deadZone.score, 92);
  assert.ok(deadZone.checks.some((c) => c.id === "yt-duration-dead-zone"));
  assert.equal(auditYouTubePackaging({ meta: baseMeta, storyboard: baseSb("16:9"), durationSec: 210 }).score, 100);

  // Opening hook checks
  const fillerHook = auditOpeningHook(
    { scenes: [{ id: "intro", narration: "Hey guys, welcome back to the channel! Today we look at solar." }] },
    { format: "9:16", firstSceneDurationSec: 9 }
  );
  const hookIds = new Set(fillerHook.checks.map((c) => c.id));
  assert.ok(hookIds.has("yt-hook-throat-clearing"));
  assert.ok(hookIds.has("yt-hook-slow"));
});

test("POST /publish/youtube hard-blocks packaging failures unless force: true is passed", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-pub-gate-"));
  const store = createProjectStore({ dataDir: tmp });
  store.createProject({
    id: "first-proj",
    title: "I Wired 6 Old Android Phones Into a Cluster",
    topic: "Old phones",
  });
  const second = store.createProject({
    id: "bad-proj",
    title: "I Built Another Thing With Repeated Opener",
    topic: "Repeat I-opener",
    repoUrl: "https://github.com/example/pocket-cloud-public",
    blogUrl: "https://example.com/waymark/public/sheet1/post/doc1",
    tags: ["Homelab", "SelfHosted", "OpenSource", "LocalAI", "ESP32", "DIYTech"],
  });
  const revDir = path.join(second.buildsDir, "v1");
  fs.mkdirSync(revDir, { recursive: true });
  fs.writeFileSync(path.join(revDir, "video.mp4"), Buffer.alloc(2048));
  fs.writeFileSync(path.join(revDir, "build.json"), JSON.stringify({ revision: "v1", durationSec: 200 }), "utf8");

  let publishCalls = 0;
  const stubYoutube = {
    getStatus() { return { connected: true, accounts: [] }; },
    async publishDraft() {
      publishCalls++;
      return { ok: true, videoId: "vid_ok", accountId: "slop", privacyStatus: "unlisted", url: "https://youtu.be/vid_ok", studioUrl: "https://studio/vid_ok", warnings: [] };
    },
  };
  const app = createVideoStudioApp({
    port: 0,
    disableMqtt: true,
    store,
    youtube: stubYoutube,
    videoConfigPath: path.join(tmp, "video-config.json"),
  });

  try {
    const { port, basePath } = await app.start();
    const base = `http://127.0.0.1:${port}${basePath}`;

    const blocked = await fetch(`${base}/api/projects/bad-proj/publish/youtube`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ privacyStatus: "unlisted" }),
    });
    assert.equal(blocked.status, 400);
    const blockedJson = await blocked.json();
    assert.equal(blockedJson.ok, false);
    assert.ok(blockedJson.packaging.failCount > 0);
    assert.equal(publishCalls, 0);

    const forced = await fetch(`${base}/api/projects/bad-proj/publish/youtube`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ privacyStatus: "unlisted", force: true }),
    });
    assert.equal(forced.status, 200);
    assert.equal(publishCalls, 1);
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("artistic trial templates render deterministic motion HTML without keyframes and support styled thumbnails", () => {
  assert.deepEqual(ART_TEMPLATE_STYLES, ["art-watercolor", "art-risograph", "art-anime", "art-papercut"]);
  const diagrams = ["none", "ble-ota", "rf-signal", "local-vs-cloud"];

  ART_TEMPLATE_STYLES.forEach((template, idx) => {
    const html = buildKineticStageHtml(
      {
        template,
        diagram: idx === 0 ? "outro" : diagrams[idx],
        trialLabel: `TRIAL · ${template}`,
        title: "Solar Shed Test",
        bgImage: "hero.png",
        repoUrl: "https://github.com/example/pocket-cloud-public",
      },
      { width: 720, height: 1280, durationSec: 10, brand: { githubHandle: "example" } }
    );
    assert.match(html, /window\.__init\s*=/);
    assert.match(html, /window\.__seek\s*=/);
    assert.equal(/@keyframes/i.test(html), false, `${template} must not use CSS @keyframes`);
    assert.equal(/requestAnimationFrame/i.test(html), false, `${template} must not use requestAnimationFrame`);
    assert.match(html, /\/bg\.img/);
    if (idx === 0) {
      assert.match(html, /github\.com\/example\/pocket-cloud-public/);
      assert.match(html, /@example/);
    }
  });

  const direct = buildArtTemplateHtml({ template: "art-papercut", diagram: "solar-chain" });
  assert.equal(/a\s*\*\s*0\.015/.test(direct), false, "Must never couple background zoom to voice envelope");

  for (const aScene of ["wake-shed", "pass-notes", "workshop-loop", "outro-wave"]) {
    const aHtml = buildArtTemplateHtml({ template: "art-watercolor", actorScene: aScene, bgImage: "wc-1-shed.jpg" }, { width: 720, height: 1280, durationSec: 8 });
    assert.match(aHtml, /data-actor="proxy"/);
    assert.match(aHtml, /data-actor="scout"/);
    assert.match(aHtml, /data-part="/);
    assert.equal(/@keyframes/i.test(aHtml), false);
  }

  const scaled = buildArtTemplateHtml(
    { template: "art-watercolor", diagram: "telemetry-live", title: "1080p Check" },
    { width: 1080, height: 1920, durationSec: 9 }
  );
  assert.match(scaled, /transform:\s*scale\(1\.500000\)/);
  assert.match(scaled, /buildPhrases\(window\.__WORDS__\)/);

  for (const d of ["telemetry-live", "ble-rollback", "scout-bridge", "epaper-door"]) {
    const html = buildArtTemplateHtml({ template: "art-risograph", diagram: d }, { width: 1080, height: 1920 });
    assert.equal(/@keyframes/i.test(html), false);
    assert.equal(/requestAnimationFrame/i.test(html), false);
    assert.match(html, /artDiagramSvg/);
  }

  const wcThumb = buildThumbnailDocument({ style: "watercolor", badge: "TRIAL", title: "TWO $8 CHIPS.", accent: "#1d4ed8" }, "data:image/png;base64,AA==");
  assert.match(wcThumb, /#faf4e6/);
  const risoThumb = buildThumbnailDocument({ style: "risograph", badge: "TRIAL", title: "BLE OTA.", accent: "#ff4848" }, "data:image/png;base64,AA==");
  assert.match(risoThumb, /#152266/);
});

test("anti-preachy tone linter blocks scolding titles and hooks while warm journey Shorts score 100/100", () => {
  const preachyTitles = [
    "Stop Trenching Cable to Your Backyard Shed [Anime Trial]",
    "Why $0 Solar Shed Hacks Beat Cloud Apps [Papercut Trial]",
    "Ever Tried Flashing Firmware Over Bluetooth? [Riso Trial]",
  ];
  for (const pt of preachyTitles) {
    const res = auditYouTubePackaging({
      meta: {
        title: pt,
        description: "Experimenting with spare hardware in the backyard.",
        repoUrl: "https://github.com/example/pocket-cloud-public",
        blogUrl: "https://example.com/waymark/public/sheet1",
        tags: ["ESP32", "SolarShed", "Bluetooth", "Homelab", "OpenSource", "DIYTech"],
      },
      storyboard: {
        format: "9:16",
        thumbnail: { badge: "TRIAL", title: "SOLAR TEST", bgImage: "hero.jpg" },
        scenes: [{ id: "hook", narration: "Come see this neat backyard test.", pauseAfterSec: 0.25 }],
      },
      durationSec: 42,
    });
    assert.equal(res.passed, false, `Expected preachy title to fail: ${pt}`);
    assert.ok(res.checks.some((c) => c.id === "yt-title-preachy"), `Missing yt-title-preachy for: ${pt}`);
  }

  const preachyHook = auditOpeningHook(
    { scenes: [{ id: "hook-1", narration: "Stop digging trenches across your backyard today." }] },
    { format: "9:16", firstSceneDurationSec: 4.5 }
  );
  assert.ok(preachyHook.checks.some((c) => c.id === "yt-hook-preachy"));

  const preachySceneAudit = auditStoryboard({
    title: "Cozy Solar Shed Test",
    scenes: [
      {
        id: "s1",
        narration: "Why pay a cloud app for your solar panels? Check @example on GitHub.",
        visual: { type: "motion-html", template: "art-watercolor", diagram: "outro", title: "Solar Panels Cloud App", repoUrl: "https://github.com/example/pocket-cloud-public" },
        storyBeat: { intent: "cta", expectedMood: "neutral", visualSubject: "Solar panels cloud app GitHub" },
      },
    ],
  }, { brand: { githubHandle: "example", repoUrl: "https://github.com/example/pocket-cloud-public" } });
  assert.ok(preachySceneAudit.checks.some((c) => c.id === "voice-preachy-tone-s1"));

  const existingTitles = [
    "Old Android Phones + 1 Home GPU = Zero Cloud Bills",
    "This E-Ink Notebook Writes Back Like Tom Riddle's Diary",
    "Press One $5 Pocket Button, Get Instant AI Photo Reports",
  ];
  const warmTrials = [
    {
      title: "Waking Up Our Solar Shed With Two $8 Chips [Watercolor Trial]",
      thumb: "SOLAR SHED JOURNEY",
      hook: "Come along with us to wake up our solar shed using two eight-dollar chips.",
    },
    {
      title: "1.4MB Over Bluetooth to a Backyard Shed [Riso Trial]",
      thumb: "BLUETOOTH UPDATE.",
      hook: "Come see a neat experiment sending a 1.4MB update over Bluetooth to our shed.",
    },
    {
      title: "Inside Our 10x10 Backyard Shed Radio Test [Anime Trial]",
      thumb: "SHED RADIO TEST",
      hook: "Come take a walk into our backyard as we test how far two tiny radios reach.",
    },
    {
      title: "Cozy Local Solar Shed: Paper Craft Prototype [Papercut Trial]",
      thumb: "COZY SOLAR HUB",
      hook: "Come peek inside a cozy local solar shed prototype we are tinkering on.",
    },
  ];

  for (let i = 0; i < warmTrials.length; i++) {
    const cur = warmTrials[i];
    const recentTitles = [
      ...warmTrials.filter((_, idx) => idx !== i).map((t) => t.title),
      ...existingTitles,
    ].slice(0, 5);
    const pkg = auditYouTubePackaging({
      meta: {
        title: cur.title,
        description: "Come along on a warm backyard workshop experiment with open-source ESP32 hardware.",
        repoUrl: "https://github.com/example/pocket-cloud-public",
        blogUrl: "https://example.com/waymark/public/sheet1",
        relatedVideoUrl: "https://youtu.be/MaW2QLNuyao",
        tags: ["ESP32", "SolarShed", "Bluetooth", "Homelab", "OpenSource", "DIYTech"],
      },
      storyboard: {
        format: "9:16",
        thumbnail: { badge: "TRIAL", title: cur.thumb, subtitle: "", bgImage: "hero.jpg" },
        scenes: [{ id: "hook", narration: cur.hook, pauseAfterSec: 0.25 }],
      },
      chaptersTxt: "00:00 Hook\n00:05 Bridge\n00:20 Proof\n00:35 Pick",
      durationSec: 42,
      recentTitles,
    });
    assert.equal(pkg.passed, true, `${cur.title}: ${JSON.stringify(pkg.checks)}`);
    assert.equal(pkg.score, 100, `${cur.title}: ${JSON.stringify(pkg.checks)}`);
  }
});

test("art-templates VM runtime preserves every letter 's' in captions and applyPronunciation normalizes @handles", async () => {
  const html = buildArtTemplateHtml({ template: "art-risograph", diagram: "ble-ota", title: "Risograph Test" });
  const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(scriptMatch, "Expected inline <script> in art-templates HTML");

  const fakeCap = {
    style: {},
    innerHTML: "",
    spans: [],
    querySelectorAll() {
      return this.spans;
    },
  };
  const makeEl = () => ({
    style: {},
    setAttribute() {},
    getTotalLength: () => 200,
    querySelectorAll: () => [],
  });
  const byId = { captionBox: fakeCap };
  const fakeWin = {
    __WORDS__: [{ start: 0, end: 4, text: "Solar shed sensors stream smoothly across systems." }],
    __DURATION__: 4,
  };
  const sandbox = {
    window: fakeWin,
    document: {
      getElementById: (id) => byId[id] || makeEl(),
      querySelectorAll: () => [],
    },
  };
  vm.runInNewContext(scriptMatch[1], sandbox);
  await fakeWin.__init();
  fakeWin.__seek(1.5, 0.375, 0.3);

  assert.equal(fakeCap.style.display, "block");
  assert.match(fakeCap.innerHTML, />Solar</);
  assert.match(fakeCap.innerHTML, />sensors</);
  assert.match(fakeCap.innerHTML, />systems\.</);

  const spoken = applyPronunciation("Check @example and Risograph on NimBLE — live!", {
    example: "example user",
    Risograph: "Ree-so-graph",
    NimBLE: "Nimble",
  });
  assert.equal(spoken, "Check at example user and Ree-so-graph on Nimble, live!");

  // Execute living actor choreography across 20% / 55% / 85% beats in VM and confirm real actor + part updates
  const livingHtml = buildArtTemplateHtml({ template: "art-watercolor", actorScene: "wake-shed", bgImage: "wc-1-shed.jpg" }, { durationSec: 6 });
  const livingScript = /<script>([\s\S]*?)<\/script>/.exec(livingHtml)[1];
  const actorEls = {};
  const makeActorEl = (id) => {
    if (!actorEls[id]) {
      actorEls[id] = { id, attrs: {}, style: {}, setAttribute(k, v) { this.attrs[k] = v; }, getTotalLength: () => 120 };
    }
    return actorEls[id];
  };
  const lw = { __WORDS__: [], __DURATION__: 6 };
  vm.runInNewContext(livingScript, {
    window: lw,
    document: { getElementById: (id) => makeActorEl(id), querySelectorAll: () => [] },
  });
  await lw.__init();
  lw.__seek(1.2, 0.2, 0.3);
  const scout20 = actorEls["actor-scout"].attrs.transform;
  const ant20 = actorEls["scout-antenna"].attrs.transform;
  lw.__seek(3.3, 0.55, 0.4);
  const scout55 = actorEls["actor-scout"].attrs.transform;
  const ant55 = actorEls["scout-antenna"].attrs.transform;
  lw.__seek(5.1, 0.85, 0.2);
  const lantern85 = actorEls["lantern-glow"].attrs.opacity;
  assert.notEqual(scout20, scout55, "Scout actor should hop across yard between 20% and 55%");
  assert.notEqual(ant20, ant55, "Scout antenna should articulate with follow-through");
  assert.ok(Number(lantern85) > 0.3, "Lantern glow should light up by 85%");

  const segs = mapDisplayTextToTimings(
    "All notes live at github.com/example/pocket-cloud-public — tell us if watercolor feels right today.",
    [
      { start: 0, end: 3.5, text: "All notes live at github dot com slash tech janson slash pocket cloud public" },
      { start: 3.5, end: 6.0, text: "tell us if watercolor feels right today." },
    ],
    6.0
  );
  assert.ok(segs.every((s) => s.text.trim() !== "—" && s.text.trim().split(/\s+/).length >= 2), JSON.stringify(segs));
});

test("RETENTION_PACING_RULES, auditRetentionPacing, and agy-bridge prompts enforce 4-6s visual cadence, 2-3m re-hooks, and 140-160 WPM", () => {
  const { RETENTION_PACING_RULES, auditRetentionPacing, CHANNEL_VOICE_GUIDE } = require("../lib/youtube-optimizer");
  const { createAgyBridge } = require("../lib/agy-bridge");
  assert.equal(RETENTION_PACING_RULES.visualChangeMinSec, 4);
  assert.equal(RETENTION_PACING_RULES.visualChangeMaxSec, 6);
  assert.equal(RETENTION_PACING_RULES.targetMinWpm, 140);
  assert.equal(RETENTION_PACING_RULES.targetMaxWpm, 160);
  assert.equal(RETENTION_PACING_RULES.maxSilenceGapSec, 0.4);
  assert.ok(Array.isArray(CHANNEL_VOICE_GUIDE.pacingRules) && CHANNEL_VOICE_GUIDE.pacingRules.length >= 4);

  const pacing = auditRetentionPacing({
    scenes: [
      { id: "s1", narration: "This backyard remote lights up stars.", pauseAfterSec: 0.25, visual: { type: "motion-html" } },
      { id: "s2", narration: "Every button plays a tiny rainbow burst.", pauseAfterSec: 0.55, visual: { type: "motion-html" } },
    ],
  });
  assert.ok(pacing.checks.some((c) => c.id === "pacing-pause-after-s2"));

  // Check agy-bridge prompt instructions include word-to-motion sync and retention pacing rules
  let capturedPrompt = "";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("/api/agy/chat")) {
      capturedPrompt = JSON.parse(init.body).prompt;
      return { ok: true, json: async () => ({ ok: true, runId: "r1", sessionId: "s1" }) };
    }
    return { ok: false, json: async () => ({}) };
  };
  const bridge = createAgyBridge({});
  return bridge
    .startDraftFromRamble({
      project: { id: "demo-p", title: "Demo P", storyboardPath: "/tmp/sb.json", inputPath: "/tmp/in.md", assetsDir: "/tmp/assets" },
      topic: "Demo",
      format: "16:9",
    })
    .then(() => {
      assert.match(capturedPrompt, /4-6 Seconds/i);
      assert.match(capturedPrompt, /140-160 WPM/i);
      assert.match(capturedPrompt, /120-180s/i);
      assert.match(capturedPrompt, /StageKit\.cuePhase/);
    })
    .finally(() => {
      globalThis.fetch = originalFetch;
    });
});

test("10-min long-form targets, Shorts internal bridge line, YouTube playlist APIs, and linkCompanionProjects", async () => {
  const { FORMAT_DURATION_TARGETS, auditYouTubePackaging } = require("../lib/youtube-optimizer");
  const {
    buildVideoDescription,
    createYouTubePublisher,
    linkCompanionProjects,
  } = require("../lib/youtube-publisher");
  const { createProjectStore } = require("../lib/project-store");

  assert.equal(FORMAT_DURATION_TARGETS["16:9"].midRollMinSec, 480);
  assert.equal(FORMAT_DURATION_TARGETS["16:9"].idealMaxSec, 720);

  const pkg = auditYouTubePackaging({
    meta: {
      title: "Inside 5 Deep-Sea Creatures That Shouldn't Exist",
      format: "16:9",
      description: "From 2,000 feet to 13,000 feet down, these five creatures survive crushing darkness and boiling vents.",
      repoUrl: "https://github.com/example/pocket-cloud-public",
      blogUrl: "https://example.com/waymark/public/deep-sea-hub",
      relatedVideoUrl: "https://youtu.be/AHTGyGCe5a0",
      tags: ["DeepSea", "MarineBiology", "WeirdAnimals", "Ocean", "Science", "Barreleye", "Siphonophore", "Nature"],
      hashtags: ["#DeepSea", "#MarineBiology", "#WeirdAnimals"],
    },
    storyboard: {
      format: "16:9",
      title: "Inside 5 Deep-Sea Creatures That Shouldn't Exist",
      thumbnail: { title: "5 IMPOSSIBLE FISH", bgImage: "thumb-hero.jpg" },
      scenes: [
        { id: "s1", narration: "This fish wears a clear glass dome over its brain.", storyBeat: { intent: "hook" }, visual: { type: "veo-video" } },
      ],
    },
    chaptersTxt: "00:00 Hook\n02:00 Barreleye\n04:30 Glass Octopus\n07:00 Iron Snail\n09:00 Tube Worms",
    durationSec: 600,
    firstSceneDurationSec: 8,
  });
  assert.equal(pkg.summary.midRollEligible, true);
  assert.equal(pkg.summary.isTenMinSweetSpot, true);
  assert.equal(pkg.summary.hasCompanionLink, true);
  assert.equal(pkg.failCount, 0);

  // 9:16 Short WITH internal YouTube relatedVideoUrl gets single bridge line & stays clean
  const shortDesc = buildVideoDescription({
    meta: {
      format: "9:16",
      description: "Two emerald eyes swivel straight through a glass skull.",
      repoUrl: "https://github.com/example/pocket-cloud-public",
      relatedVideoUrl: "https://youtu.be/hubVideo123",
      relatedVideoLabel: "Full 10-min deep dive",
      hashtags: ["#DeepSea", "#Barreleye", "#Shorts"],
    },
    chaptersTxt: "00:00 Hook\n00:10 Eyes",
  });
  assert.ok(shortDesc.includes("Full 10-min deep dive: https://youtu.be/hubVideo123"));
  assert.ok(!shortDesc.includes("Links & Resources:"));
  assert.ok(!shortDesc.includes("Chapters:"));
  assert.ok(!shortDesc.includes("100% Agentic"));
  assert.ok(!shortDesc.includes("github.com"));

  // 9:16 Short ignores non-YouTube relatedVideoUrl
  const shortNonYt = buildVideoDescription({
    meta: {
      format: "9:16",
      description: "Quick ocean fact.",
      relatedVideoUrl: "https://example.com/blog",
      hashtags: ["#DeepSea", "#Shorts"],
    },
  });
  assert.ok(!shortNonYt.includes("example.com"));

  // 16:9 long-form description includes playlist + up to 3 companion Shorts
  const longDesc = buildVideoDescription({
    meta: {
      format: "16:9",
      description: "Five deep-sea survivors from 2,000 to 13,000 feet.",
      repoUrl: "https://github.com/example/pocket-cloud-public",
      playlistUrl: "https://www.youtube.com/playlist?list=PLdeepsea123",
      playlistTitle: "Weird Nature Deep Dives & Shorts",
      companionShortUrls: [
        { title: "Barreleye Clear Skull", url: "https://youtu.be/s1" },
        { title: "Glass Octopus Shadow", url: "https://youtu.be/s2" },
        { title: "Iron Snail Armor", url: "https://youtu.be/s3" },
        { title: "Fourth Short Ignored", url: "https://youtu.be/s4" },
      ],
      hashtags: ["#DeepSea", "#MarineBiology", "#Shorts"],
    },
  });
  assert.ok(longDesc.includes("Full Series Playlist (Weird Nature Deep Dives & Shorts): https://www.youtube.com/playlist?list=PLdeepsea123"));
  assert.ok(longDesc.includes("Related Short: Barreleye Clear Skull: https://youtu.be/s1"));
  assert.ok(longDesc.includes("https://youtu.be/s3"));
  assert.ok(!longDesc.includes("https://youtu.be/s4"));

  // Mocked playlist APIs & linkCompanionProjects
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-link-hub-"));
  const oauthPath = path.join(tmp, "oauth.json");
  fs.writeFileSync(
    oauthPath,
    JSON.stringify({
      version: 2,
      defaultAccountId: "slopaioftheday",
      accounts: {
        slopaioftheday: {
          id: "slopaioftheday",
          label: "Slop Day",
          clientId: "cid",
          clientSecret: "csec",
          refreshToken: "rtok",
          accessToken: "atok",
          expiresAt: Date.now() + 3600 * 1000,
          channelId: "ch1",
          channelTitle: "Slop Day",
        },
      },
    })
  );

  const calls = [];
  const yt = createYouTubePublisher({
    oauthPath,
    fetchFn: async (url, init = {}) => {
      const u = String(url);
      const m = init.method || "GET";
      if (u.includes("oauth2.googleapis.com/token")) {
        return { ok: true, status: 200, json: async () => ({ access_token: "atok", expires_in: 3600 }) };
      }
      calls.push({ m, u, body: init.body ? JSON.parse(init.body) : null });
      if (u.includes("/youtube/v3/playlists") && m === "GET") {
        return { ok: true, status: 200, json: async () => ({ items: [] }) };
      }
      if (u.includes("/youtube/v3/playlists") && m === "POST") {
        return { ok: true, status: 200, json: async () => ({ id: "PLcreated99", snippet: { title: "Weird Nature Deep Dives & Shorts" } }) };
      }
      if (u.includes("/youtube/v3/playlistItems") && m === "GET") {
        return { ok: true, status: 200, json: async () => ({ items: [] }) };
      }
      if (u.includes("/youtube/v3/playlistItems") && m === "POST") {
        return { ok: true, status: 200, json: async () => ({ id: "pli_1" }) };
      }
      if (u.includes("/youtube/v3/videos?") && m === "GET") {
        return { ok: true, status: 200, json: async () => ({ items: [{ snippet: { title: "T", tags: [], categoryId: "28" }, status: { privacyStatus: "public" } }] }) };
      }
      if (u.includes("/youtube/v3/videos?") && m === "PUT") {
        const b = JSON.parse(init.body);
        return { ok: true, status: 200, json: async () => ({ id: b.id, snippet: b.snippet, status: b.status }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
  });

  const store = createProjectStore({ dataDir: path.join(tmp, "projects") });
  store.createProject({ id: "hub-1", title: "5 Deep-Sea Creatures", format: "16:9" });
  store.updateMeta("hub-1", { youtube: { videoId: "HUBVID1", accountId: "slopaioftheday" } });
  store.createProject({ id: "short-1", title: "Barreleye Clear Skull", format: "9:16" });
  store.updateMeta("short-1", { youtube: { videoId: "SHVID1", accountId: "slopaioftheday" } });

  try {
    const res = await linkCompanionProjects({
      store,
      youtube: yt,
      longProjectId: "hub-1",
      shortProjectIds: ["short-1"],
      playlistTitle: "Weird Nature Deep Dives & Shorts",
      accountId: "slopaioftheday",
    });
    assert.equal(res.ok, true);
    assert.equal(res.playlist.playlistId, "PLcreated99");
    assert.equal(res.studioChecklist.length, 1);
    assert.equal(res.studioChecklist[0].studioEditUrl, "https://studio.youtube.com/video/SHVID1/edit");
    assert.equal(res.updatedDescriptions.length, 2);
    assert.equal(store.getProject("short-1").relatedVideoUrl, "https://youtu.be/HUBVID1");
    assert.equal(store.getProject("short-1").studioRelatedVideoPending, true);
    assert.equal(store.getProject("hub-1").playlistUrl, "https://www.youtube.com/playlist?list=PLcreated99");
    assert.ok(calls.some((c) => c.m === "POST" && c.u.includes("/playlistItems") && c.body.snippet.resourceId.videoId === "HUBVID1"));
    assert.ok(calls.some((c) => c.m === "POST" && c.u.includes("/playlistItems") && c.body.snippet.resourceId.videoId === "SHVID1"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Slop Day quality gate allows local GPU + articulated 2D paper motion-html and hard-blocks legacy static visuals", async () => {
  const { validateSlopChannelVisualGate } = require("../lib/youtube-publisher");
  const sbPaper2d = {
    format: "9:16",
    scenes: [{ id: "s1", visual: { type: "motion-html", htmlSrc: "scene1.html" } }],
  };
  const sbHybridLocal = {
    format: "9:16",
    scenes: [
      { id: "s1", visual: { type: "motion-html", htmlSrc: "scene1.html" } },
      { id: "s2", visual: { type: "local-video", src: "clip-02.mp4" } },
    ],
  };
  const sbLegacyStatic = {
    format: "9:16",
    scenes: [{ id: "s1", visual: { type: "image", src: "still.jpg" } }],
  };
  const sbParallax = {
    format: "9:16",
    scenes: [{ id: "s1", visual: { type: "parallax-art", src: "bg.png" } }],
  };
  const sbVeo = {
    format: "9:16",
    scenes: [{ id: "s1", visual: { type: "veo-video", src: "c1.mp4" } }],
  };
  const sbColab = {
    format: "16:9",
    scenes: [{ id: "s1", visual: { type: "colab-video", src: "c1.mp4" } }],
  };

  // Legacy static/parallax types remain blocked on slopaioftheday public or scheduled
  const b1 = validateSlopChannelVisualGate({ storyboard: sbLegacyStatic, accountId: "slopaioftheday", privacyStatus: "public" });
  assert.equal(b1.ok, false);
  assert.equal(b1.code, "SLOP_NON_GPU_VISUAL_BLOCKED");
  const b2 = validateSlopChannelVisualGate({
    storyboard: sbParallax,
    accountId: "slopaioftheday",
    privacyStatus: "private",
    publishAt: "2027-01-01T16:30:00.000Z",
  });
  assert.equal(b2.ok, false);
  assert.equal(b2.code, "SLOP_NON_GPU_VISUAL_BLOCKED");

  // 9:16 Shorts with GitHub/subscribe outro are blocked even when 100% Omni/paper
  const sbPromo = {
    format: "9:16",
    scenes: [
      { id: "s1", narration: "Great fact.", visual: { type: "veo-video", src: "c1.mp4" } },
      { id: "s2", narration: "Find me on github at example and subscribe.", visual: { type: "veo-video", src: "c2.mp4" } },
    ],
  };
  const bp = validateSlopChannelVisualGate({ storyboard: sbPromo, accountId: "slopaioftheday", privacyStatus: "public" });
  assert.equal(bp.ok, false);
  assert.equal(bp.code, "SLOP_SHORT_PROMO_OUTRO_BLOCKED");
  const bp2 = validateSlopChannelVisualGate({
    storyboard: { format: "9:16", closingLoop: { enabled: true }, scenes: sbVeo.scenes },
    accountId: "slopaioftheday",
    privacyStatus: "public",
  });
  assert.equal(bp2.code, "SLOP_SHORT_PROMO_OUTRO_BLOCKED");
  // 16:9 long-form keeps its closing loop
  assert.equal(
    validateSlopChannelVisualGate({ storyboard: { format: "16:9", closingLoop: { enabled: true }, scenes: sbColab.scenes }, accountId: "slopaioftheday", privacyStatus: "public" }).ok,
    true
  );

  // Allowed: motion-html (2D paper), local-video, hybrid motion-html + local-video, Omni, Colab, unlisted, primary
  assert.equal(validateSlopChannelVisualGate({ storyboard: sbPaper2d, accountId: "slopaioftheday", privacyStatus: "public" }).ok, true);
  assert.equal(validateSlopChannelVisualGate({ storyboard: sbHybridLocal, accountId: "slopaioftheday", privacyStatus: "public" }).ok, true);
  assert.equal(validateSlopChannelVisualGate({ storyboard: sbVeo, accountId: "slopaioftheday", privacyStatus: "public" }).ok, true);
  assert.equal(validateSlopChannelVisualGate({ storyboard: sbColab, accountId: "slopaioftheday", privacyStatus: "public" }).ok, true);
  assert.equal(validateSlopChannelVisualGate({ storyboard: sbLegacyStatic, accountId: "slopaioftheday", privacyStatus: "unlisted" }).ok, true);
  assert.equal(validateSlopChannelVisualGate({ storyboard: sbLegacyStatic, accountId: "primary", privacyStatus: "public" }).ok, true);

  // HTTP POST /publish/youtube MUST return 400 on legacy static visual even with force: true
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-slop-gate-"));
  const app = createVideoStudioApp({
    port: 0,
    dataDir: path.join(tmp, "data"),
    videoConfigPath: path.join(tmp, "cfg.json"),
    youtubeOAuthPath: path.join(tmp, "oauth.json"),
    disableBurnerLoop: true,
    disablePipelineRunner: true,
  });
  const { port } = await app.start();
  try {
    const base = `http://127.0.0.1:${port}/video-studio`;
    await fetch(`${base}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "slop-static-block", title: "Bad Static Short", format: "9:16" }),
    });
    const proj = app.store.getProject("slop-static-block");
    const v1Dir = path.join(proj.buildsDir, "v1");
    fs.mkdirSync(v1Dir, { recursive: true });
    fs.writeFileSync(path.join(v1Dir, "video.mp4"), Buffer.alloc(2048, 1));
    fs.writeFileSync(path.join(v1Dir, "build.json"), JSON.stringify({ revision: "v1", quality: "final", durationSec: 30, timeline: [] }));
    app.store.saveStoryboard("slop-static-block", {
      version: 1,
      title: "Bad Static Short",
      format: "9:16",
      scenes: [{ id: "s1", narration: "Test narration.", visual: { type: "image", src: "still.jpg" } }],
    });

    const res = await fetch(`${base}/api/projects/slop-static-block/publish/youtube`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: "slopaioftheday", privacyStatus: "public", allowPublic: true, force: true }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.code, "SLOP_NON_GPU_VISUAL_BLOCKED");
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
