"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const {
  createYouTubeChannelGuard,
  OVERRIDE_PHRASE,
} = require("../lib/youtube-channel-guard");
const {
  createYouTubePublisher,
  buildVideoDescription,
} = require("../lib/youtube-publisher");
const {
  createCommunityEngager,
  generateUniqueComment,
} = require("../lib/community-engager");
const { createProjectStore } = require("../lib/project-store");
const { createPipelineRunner } = require("../lib/pipeline-runner");
const { createVideoStudioApp } = require("../server");

function makeTmpGuardEnv(initialNowIso = "2026-12-30T17:00:00.000Z") {
  // 2026-12-30T17:00:00.000Z == 12:00 PM EST (inside 11:00–15:00 America/New_York window)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-yt-guard-"));
  const videoConfigPath = path.join(tmpDir, "video-config.json");
  const ledgerPath = path.join(tmpDir, "youtube-channel-ledger.json");
  let nowMs = Date.parse(initialNowIso);
  const store = createProjectStore({ dataDir: path.join(tmpDir, "data") });
  const guard = createYouTubeChannelGuard({
    videoConfigPath,
    ledgerPath,
    store,
    nowFn: () => nowMs,
  });
  return {
    tmpDir,
    videoConfigPath,
    ledgerPath,
    store,
    guard,
    setNow: (iso) => { nowMs = Date.parse(iso); },
    getNow: () => nowMs,
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
  };
}

function makeFakeBuildDir(tmpDir, name, mp4Bytes = "fake-mp4-video-1") {
  const dir = path.join(tmpDir, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "video.mp4"), Buffer.from(mp4Bytes));
  fs.writeFileSync(path.join(dir, "chapters.txt"), "00:00 Hook\n");
  return dir;
}

test("youtube-channel-guard blocks cooldown, non-public, scheduled, replaceOriginal, and out-of-window uploads", () => {
  const env = makeTmpGuardEnv("2026-12-30T17:00:00.000Z"); // 12:00 PM EST
  try {
    // 1. Cooldown active
    env.guard.updateConfig({ cooldownUntil: "2027-01-01T16:00:00.000Z" });
    const cool = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "proj-1",
      privacyStatus: "public",
    });
    assert.equal(cool.ok, false);
    assert.equal(cool.code, "YT_GUARD_COOLDOWN_ACTIVE");
    assert.equal(cool.retryableWindow, true);
    assert.equal(cool.nextAllowedPublishAt, "2027-01-01T16:00:00.000Z");

    // Clear cooldown
    env.guard.updateConfig({ cooldownUntil: "" });

    // 2. replaceOriginal blocked
    const rep = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "proj-1",
      privacyStatus: "public",
      replaceOriginal: true,
    });
    assert.equal(rep.ok, false);
    assert.equal(rep.code, "YT_GUARD_REPLACE_BLOCKED");
    assert.equal(rep.retryableWindow, false);

    // 3. Scheduled publishAt blocked
    const sched = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "proj-1",
      privacyStatus: "private",
      publishAt: "2026-12-31T16:30:00.000Z",
    });
    assert.equal(sched.ok, false);
    assert.equal(sched.code, "YT_GUARD_SCHEDULED_BLOCKED");
    assert.equal(sched.retryableWindow, false);

    // 4. Non-public (unlisted/private) blocked
    for (const priv of ["unlisted", "private"]) {
      const r = env.guard.checkPublishAllowed({
        accountId: "slopaioftheday",
        projectId: "proj-1",
        privacyStatus: priv,
      });
      assert.equal(r.ok, false);
      assert.equal(r.code, "YT_GUARD_NON_PUBLIC_UPLOAD_BLOCKED");
      assert.equal(r.retryableWindow, false);
    }

    // 5. Outside publish window (09:00 AM EST = 14:00Z)
    env.setNow("2026-12-30T14:00:00.000Z");
    const early = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "proj-1",
      privacyStatus: "public",
    });
    assert.equal(early.ok, false);
    assert.equal(early.code, "YT_GUARD_OUTSIDE_PUBLISH_WINDOW");
    assert.equal(early.retryableWindow, true);
    assert.equal(early.nextAllowedPublishAt, "2026-12-30T16:00:00.000Z"); // 11:00 AM EST

    // 6. After publish window (16:00 PM EST = 21:00Z) -> next day 11:00 AM EST
    env.setNow("2026-12-30T21:00:00.000Z");
    const late = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "proj-1",
      privacyStatus: "public",
    });
    assert.equal(late.ok, false);
    assert.equal(late.code, "YT_GUARD_OUTSIDE_PUBLISH_WINDOW");
    assert.equal(late.nextAllowedPublishAt, "2026-12-31T16:00:00.000Z");

    // 7. Inside window (12:00 PM EST = 17:00Z) -> allowed!
    env.setNow("2026-12-30T17:00:00.000Z");
    const ok = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "proj-1",
      privacyStatus: "public",
    });
    assert.equal(ok.ok, true);

    // 8. Unguarded account bypasses locks
    env.setNow("2026-12-30T03:00:00.000Z");
    const other = env.guard.checkPublishAllowed({
      accountId: "primary",
      projectId: "proj-primary",
      privacyStatus: "unlisted",
    });
    assert.equal(other.ok, true);
    assert.equal(other.guarded, false);

    // 9. Explicit override phrase bypasses
    const ov = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "proj-1",
      privacyStatus: "unlisted",
      confirmSpamGuardOverride: OVERRIDE_PHRASE,
    });
    assert.equal(ov.ok, true);
    assert.equal(ov.overridden, true);
  } finally {
    env.cleanup();
  }
});

test("youtube-channel-guard enforces daily cap, 22h gap, weekly cap, and duplicate fingerprints", () => {
  const env = makeTmpGuardEnv("2026-12-30T17:00:00.000Z"); // 12:00 PM EST
  try {
    const buildA = makeFakeBuildDir(env.tmpDir, "bA", "video-bytes-alpha");
    const buildB = makeFakeBuildDir(env.tmpDir, "bB", "video-bytes-alpha"); // identical MP4
    const buildC = makeFakeBuildDir(env.tmpDir, "bC", "video-bytes-charlie");

    const scriptA = {
      title: "Why Grasshopper Mice Eat Deadly Scorpions",
      scenes: [{ id: "s1", narration: "This desert mouse takes a bark scorpion sting straight to the face and howls." }],
    };
    const metaA = {
      id: "mouse-1",
      title: "Why Grasshopper Mice Eat Deadly Scorpions",
      description: "Desert grasshopper mouse flips lethal bark scorpion venom into a natural painkiller inside its nerves.",
      format: "9:16",
    };

    env.guard.recordUpload({
      accountId: "slopaioftheday",
      projectId: "mouse-1",
      videoId: "vidA",
      privacyStatus: "public",
      title: metaA.title,
      format: "9:16",
      buildDir: buildA,
      meta: metaA,
      storyboard: scriptA,
      uploadedAt: "2026-12-30T17:00:00.000Z",
    });

    // Same local day (14:00 EST) -> blocked by daily cap (cross-format 16:9 too!)
    env.setNow("2026-12-30T19:00:00.000Z");
    const sameDay = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "longform-1",
      privacyStatus: "public",
      meta: { format: "16:9", title: "Completely Different Deep Sea Documentary" },
    });
    assert.equal(sameDay.ok, false);
    assert.equal(sameDay.code, "YT_GUARD_DAILY_CAP_REACHED");

    // Next day 11:00 EST = 16:00Z -> only 23h elapsed (wait: 23 >= 22 so allowed).
    // Test 11:00 EST if yesterday uploaded at 14:30 EST (only 20.5h elapsed) -> MIN_GAP_ACTIVE
    env.guard.recordUpload({
      accountId: "slopaioftheday",
      projectId: "mouse-late",
      videoId: "vidLate",
      privacyStatus: "public",
      title: "Separate Lizard Blood Shot Story",
      format: "9:16",
      uploadedAt: "2026-12-30T19:30:00.000Z", // 2:30 PM EST
    });
    env.setNow("2026-12-31T16:00:00.000Z"); // 11:00 AM EST (20.5h later)
    const tooSoon = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "fresh-proj",
      privacyStatus: "public",
      meta: { title: "Fresh Octopus Camouflage Breakdown" },
    });
    assert.equal(tooSoon.ok, false);
    assert.equal(tooSoon.code, "YT_GUARD_MIN_GAP_ACTIVE");

    // Advance to Jan 1 12:00 EST (45.5h later) and test duplicate guards
    env.setNow("2027-01-01T17:00:00.000Z");

    // Duplicate projectId
    const dupProj = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "mouse-1",
      privacyStatus: "public",
      buildDir: buildC,
      meta: { title: "Totally Unique Title Here" },
    });
    assert.equal(dupProj.ok, false);
    assert.equal(dupProj.code, "YT_GUARD_DUPLICATE_CONTENT_BLOCKED");

    // Duplicate MP4 SHA-256
    const dupMp4 = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "mouse-2",
      privacyStatus: "public",
      buildDir: buildB,
      meta: { title: "Totally Unique Title Here" },
    });
    assert.equal(dupMp4.ok, false);
    assert.equal(dupMp4.code, "YT_GUARD_DUPLICATE_CONTENT_BLOCKED");

    // Duplicate narration script hash
    const dupScript = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "mouse-3",
      privacyStatus: "public",
      buildDir: buildC,
      meta: { title: "Totally Unique Title Here" },
      storyboard: scriptA,
    });
    assert.equal(dupScript.ok, false);
    assert.equal(dupScript.code, "YT_GUARD_DUPLICATE_CONTENT_BLOCKED");

    // Duplicate description hash
    const dupDesc = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "mouse-4",
      privacyStatus: "public",
      buildDir: buildC,
      meta: { title: "Totally Unique Title Here", description: metaA.description },
      storyboard: { scenes: [{ id: "s1", narration: "A completely different narration script about ocean trenches." }] },
    });
    assert.equal(dupDesc.ok, false);
    assert.equal(dupDesc.code, "YT_GUARD_DUPLICATE_CONTENT_BLOCKED");

    // High title similarity (Jaccard >= 0.65)
    const dupTitle = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "mouse-5",
      privacyStatus: "public",
      buildDir: buildC,
      meta: { title: "Grasshopper Mice Eat Scorpions" },
      storyboard: { scenes: [{ id: "s1", narration: "Brand new narration script about something else entirely." }] },
    });
    assert.equal(dupTitle.ok, false);
    assert.equal(dupTitle.code, "YT_GUARD_DUPLICATE_CONTENT_BLOCKED");

    // Truly unique content passes!
    const unique = env.guard.checkPublishAllowed({
      accountId: "slopaioftheday",
      projectId: "archerfish-unique",
      privacyStatus: "public",
      buildDir: buildC,
      meta: { title: "How Archerfish Calculate Water Refraction", description: "Archerfish shoot liquid bullets using optics inside their eyes to snipe beetles." },
      storyboard: { scenes: [{ id: "s1", narration: "Beneath mangrove roots an archerfish aims straight through refracted light." }] },
    });
    assert.equal(unique.ok, true);
  } finally {
    env.cleanup();
  }
});

test("youtube-channel-guard blocks privacy churn within 48h and metadata update churn (>1/24h)", () => {
  const env = makeTmpGuardEnv("2026-12-30T17:00:00.000Z");
  try {
    env.guard.recordUpload({
      accountId: "slopaioftheday",
      projectId: "proj-1",
      videoId: "vid123",
      privacyStatus: "public",
      title: "Unique Video One",
      uploadedAt: "2026-12-30T17:00:00.000Z",
    });

    // Privacy flip 2h later -> blocked
    env.setNow("2026-12-30T19:00:00.000Z");
    const churn = env.guard.checkMetadataUpdateAllowed({
      accountId: "slopaioftheday",
      videoId: "vid123",
      existingPrivacy: "public",
      targetPrivacy: "private",
    });
    assert.equal(churn.ok, false);
    assert.equal(churn.code, "YT_GUARD_PRIVACY_CHURN_BLOCKED");

    // First same-privacy metadata update -> allowed, second within 24h -> blocked
    const first = env.guard.checkMetadataUpdateAllowed({
      accountId: "slopaioftheday",
      videoId: "vid123",
      existingPrivacy: "public",
      targetPrivacy: "public",
    });
    assert.equal(first.ok, true);
    env.guard.recordMetadataUpdate({
      accountId: "slopaioftheday",
      videoId: "vid123",
      previousPrivacy: "public",
      privacyStatus: "public",
      updatedAt: "2026-12-30T19:00:00.000Z",
    });
    const second = env.guard.checkMetadataUpdateAllowed({
      accountId: "slopaioftheday",
      videoId: "vid123",
      existingPrivacy: "public",
      targetPrivacy: "public",
    });
    assert.equal(second.ok, false);
    assert.equal(second.code, "YT_GUARD_METADATA_CHURN_BLOCKED");

    // Scheduled publishAt via metadata update -> blocked
    const sched = env.guard.checkMetadataUpdateAllowed({
      accountId: "slopaioftheday",
      videoId: "vid123",
      existingPrivacy: "private",
      targetPrivacy: "private",
      publishAt: "2027-01-02T16:00:00.000Z",
    });
    assert.equal(sched.ok, false);
    assert.equal(sched.code, "YT_GUARD_SCHEDULED_BLOCKED");
  } finally {
    env.cleanup();
  }
});

test("POST /api/projects/:id/publish/youtube enforces guard with HTTP 409 even when force: true", async () => {
  const env = makeTmpGuardEnv("2026-12-30T17:00:00.000Z");
  env.guard.updateConfig({ cooldownUntil: "2027-01-01T16:00:00.000Z" });
  const proj = env.store.createProject({ title: "Cool Deep Sea Squid", format: "9:16" });
  const revDir = path.join(proj.buildsDir, "v1");
  fs.mkdirSync(revDir, { recursive: true });
  fs.writeFileSync(path.join(revDir, "video.mp4"), Buffer.alloc(2048, 1));
  fs.writeFileSync(path.join(revDir, "build.json"), JSON.stringify({ revision: "v1", quality: "final", durationSec: 30, timeline: [] }));
  env.store.saveStoryboard(proj.id, {
    version: 1,
    title: "Cool Deep Sea Squid",
    format: "9:16",
    scenes: [{ id: "s1", narration: "Deep sea squid flash bright bioluminescent light.", visual: { type: "motion-html", htmlSrc: "s1.html" } }],
  });
  env.store.updateMeta(proj.id, { latestBuild: { revision: "v1", durationSec: 30, quality: "final" } });

  let uploadCalled = false;
  const stubYoutube = {
    getStatus: () => ({ connected: true, accountId: "slopaioftheday", defaultAccountId: "slopaioftheday" }),
    async publishDraft() {
      uploadCalled = true;
      return { ok: true, videoId: "shouldNotHappen", accountId: "slopaioftheday", url: "https://youtu.be/x" };
    },
  };

  const app = createVideoStudioApp({
    port: 0,
    disableMqtt: true,
    store: env.store,
    youtube: stubYoutube,
    channelGuard: env.guard,
    videoConfigPath: env.videoConfigPath,
  });
  try {
    const { port, basePath } = await app.start();
    const base = `http://127.0.0.1:${port}${basePath}`;

    // Verify GET /api/youtube/guard
    const gRes = await fetch(`${base}/api/youtube/guard?accountId=slopaioftheday`);
    assert.equal(gRes.status, 200);
    const gJson = await gRes.json();
    assert.equal(gJson.cooldownActive, true);
    assert.equal(gJson.canPublishNow, false);

    // Attempt publish with force: true -> MUST still return HTTP 409!
    const pRes = await fetch(`${base}/api/projects/${proj.id}/publish/youtube`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accountId: "slopaioftheday",
        privacyStatus: "public",
        allowPublic: true,
        force: true,
      }),
    });
    assert.equal(pRes.status, 409);
    const pJson = await pRes.json();
    assert.equal(pJson.code, "YT_GUARD_COOLDOWN_ACTIVE");
    assert.equal(uploadCalled, false);
  } finally {
    await app.stop();
    env.cleanup();
  }
});

test("pipeline-runner holds locally in waiting_publish_window and publishes directly as public inside window", async () => {
  const env = makeTmpGuardEnv("2026-12-30T14:00:00.000Z"); // 09:00 AM EST (outside window)
  try {
    const proj = env.store.createProject({ title: "Electric Eel Shock Mechanics", format: "9:16" });
    const revDir = path.join(proj.buildsDir, "v1");
    fs.mkdirSync(revDir, { recursive: true });
    fs.writeFileSync(path.join(revDir, "video.mp4"), Buffer.from("eel-mp4"));
    fs.writeFileSync(path.join(revDir, "build.json"), JSON.stringify({ revision: "v1", durationSec: 30, timeline: [{ sceneId: "s1", durationSec: 30 }] }));
    const storyboard = {
      title: "Electric Eel Shock Mechanics",
      format: "9:16",
      scenes: [{ id: "s1", narration: "This river fish fires 860 volts without hurting itself.", visual: { type: "motion-html", htmlSrc: "s1.html" } }],
    };
    env.store.saveStoryboard(proj.id, storyboard);
    env.store.updateMeta(proj.id, { latestBuild: { revision: "v1", durationSec: 30, quality: "final" } });

    const uploads = [];
    const comments = [];
    const runner = createPipelineRunner({
      store: env.store,
      channelGuard: env.guard,
      youtube: {
        publishDraft: async (args) => {
          uploads.push(args);
          return { ok: true, videoId: "eelVid1", accountId: "slopaioftheday", privacyStatus: args.privacyStatus, publishAt: args.publishAt, url: "https://youtu.be/eelVid1" };
        },
        postComment: async (args) => {
          comments.push(args);
          return { ok: true };
        },
      },
      dailyPipeline: {
        getConfig: () => ({
          schedulePublishing: false,
          scheduleTimezone: "America/New_York",
          accountId: "slopaioftheday",
          autoPostCuriosityComment: false,
        }),
      },
      statePath: path.join(env.tmpDir, "pipeline-runs.json"),
      autoTickOnEnqueue: false,
    });

    const { run } = runner.enqueueProject({
      projectId: proj.id,
      engine: "layered-2d",
      autoPublish: true,
      allowPublic: true,
      privacyStatus: "public",
      accountId: "slopaioftheday",
    });
    // Jump directly to scheduling_youtube (build already exists)
    run.stage = "scheduling_youtube";

    await runner.tick();
    assert.equal(run.stage, "waiting_publish_window");
    assert.equal(run.nextPublishCheckAt, "2026-12-30T16:00:00.000Z"); // 11:00 AM EST
    assert.equal(uploads.length, 0);

    // Move clock to 11:05 AM EST and force wakeup
    env.setNow("2026-12-30T16:05:00.000Z");
    run.nextPublishCheckAt = "2026-12-30T16:00:00.000Z";
    await runner.tick();
    assert.equal(run.stage, "completed");
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].privacyStatus, "public");
    assert.equal(uploads[0].publishAt, "");
    assert.equal(comments.length, 0); // autoPostCuriosityComment is false!
  } finally {
    env.cleanup();
  }
});

test("buildVideoDescription strips duplicate trailing hashtags on Shorts", () => {
  const desc = buildVideoDescription({
    meta: {
      format: "9:16",
      description:
        "This tiny desert mouse flips lethal venom into a painkiller. #shorts #animals #wildlife #scorpion #animalfacts",
      tags: ["Shorts", "Animals", "Wildlife", "Scorpion"],
    },
    storyboard: { format: "9:16", title: "Mouse vs Scorpion" },
  });
  const tagMatches = desc.match(/#[a-zA-Z0-9_]+/g) || [];
  const lower = tagMatches.map((t) => t.toLowerCase());
  assert.equal(new Set(lower).size, lower.length, `Duplicate hashtags found in description: ${desc}`);
  assert.ok(tagMatches.length <= 4, `Expected <= 4 hashtags on Short, got ${tagMatches.length}`);
  assert.equal(lower[0], "#shorts");
});

test("community-engager defaults are fail-closed OFF and disable fallback templates", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-eng-off-"));
  try {
    const cfgPath = path.join(tmpDir, "video-config.json");
    const ledgerPath = path.join(tmpDir, "eng.json");
    const eng = createCommunityEngager({
      videoConfigPath: cfgPath,
      ledgerPath,
      youtube: {
        postComment: async () => { throw new Error("should never post"); },
        likeVideo: async () => { throw new Error("should never like"); },
      },
    });
    const cfg = eng.getConfig();
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.autoEngageOnBenchmark, false);
    assert.equal(cfg.likeInspiringVideos, false);
    assert.equal(cfg.allowFallbackTemplates, false);

    const out = await eng.engageFromBenchmark({
      report: { highPerformers: [{ videoId: "abc", title: "Wild Mantis Shrimp", views: 500000, comments: 100 }] },
    });
    assert.equal(out.skipped, true);
    assert.equal(out.reason, "community_engager_disabled");

    const gen = await generateUniqueComment(
      { videoId: "abc", title: "Wild Mantis Shrimp" },
      { generateFn: async () => null, allowFallbackTemplates: false }
    );
    assert.equal(gen.skipped, true);
    assert.equal(gen.reason, "fallback_templates_disabled");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
