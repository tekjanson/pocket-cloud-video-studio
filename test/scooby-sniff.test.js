"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { ensureSfxPack, ensureCozyMusicTrack, buildSfxMixPlan } = require("../lib/sfx-engine");
const { runScoobySniffTest } = require("../lib/scooby-sniff-test");
const StageKit = require("../public/vendor/stage-kit");
const { findBin } = require("../lib/voice-client");

describe("Scooby-Doo Sniff Test, Cozy Foley & Hanna-Barbera Cel Helpers", () => {
  it("synthesizes the full 18-sound cartoon Foley pack, cozy-mystery.wav, and batches >40 SFX events", () => {
    const ffmpegBin = findBin("ffmpeg") || "ffmpeg";
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scooby-sfx-test-"));
    try {
      const sfxDir = path.join(tmpDir, "sfx");
      const musicDir = path.join(tmpDir, "music");
      const pack = ensureSfxPack(sfxDir, ffmpegBin);
      const expectedKeys = [
        "whoosh", "impact", "pop", "click", "hop", "chime",
        "tiptoe", "footstep", "boing", "slide_up", "slide_down",
        "door_creak", "sparkle", "page_turn", "disc_slide",
        "button_press", "giggle_chime", "hearth",
      ];
      for (const k of expectedKeys) {
        assert.ok(pack[k] && fs.existsSync(pack[k]), `Expected SFX '${k}' WAV to exist`);
      }

      const cozyMusic = ensureCozyMusicTrack(musicDir, ffmpegBin);
      assert.ok(fs.existsSync(cozyMusic), "Expected cozy-mystery.wav to be created");
      assert.ok(fs.statSync(cozyMusic).size > 100000, "Expected cozy-mystery.wav to be non-empty audio");

      const events = [];
      for (let i = 0; i < 55; i++) {
        events.push({ type: expectedKeys[i % expectedKeys.length], atSec: i * 1.1 });
      }
      const plan = buildSfxMixPlan(events, pack, 2);
      assert.equal(plan.mixedCount, 55);
      assert.equal(plan.extraInputs.length, 55 * 2);
      assert.equal(plan.outputLabel, "[sfxbus]");
      assert.ok(plan.filterParts.some((f) => f.includes("[sfxg0]")), "Expected hierarchical intermediate batching");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("animates StageKit cel cycles, audio lip-sync, walk strides, eye blinks, and hard shot cuts", () => {
    const makeEl = () => ({
      style: {},
      attrs: {},
      setAttribute(k, v) {
        this.attrs[k] = String(v);
      },
    });
    const f0 = makeEl();
    const f1 = makeEl();
    const f2 = makeEl();
    const actor = makeEl();
    const shadow = makeEl();
    const stage = makeEl();

    // stepCelCycle quantizes on 2s and updates cel-state attribute
    const idx0 = StageKit.stepCelCycle([f0, f1, f2], 0.0, { celFps: 8, actorEl: actor });
    const idx1 = StageKit.stepCelCycle([f0, f1, f2], 0.13, { celFps: 8, actorEl: actor });
    assert.notEqual(idx0, idx1);
    assert.ok(actor.attrs["data-cel-state"].startsWith("cel-"));

    // stepCartoonLipSync settles when quiet and cycles mouth poses when speaking
    StageKit.stepCartoonLipSync([f0, f1], 0.5, 0.05, { actorEl: actor });
    assert.equal(f0.style.opacity, "1");
    assert.equal(f1.style.opacity, "0");
    StageKit.stepCartoonLipSync([f0, f1], 0.52, 0.65, { actorEl: actor, threshold: 0.14 });
    assert.equal(f1.style.opacity, "1");
    assert.ok(actor.attrs["data-cel-state"].startsWith("talk-"));

    // stepCartoonWalk moves horizontally while alternating stride cels
    const wRes = StageKit.stepCartoonWalk({
      actorEl: actor,
      frameEls: [f0, f1],
      shadowEl: shadow,
      sec: 1.5,
      startSec: 0,
      endSec: 3,
      startX: -100,
      endX: 120,
      celFps: 8,
    });
    assert.equal(wRes.walking, true);
    assert.equal(wRes.x, 10);
    assert.ok(actor.attrs["data-cel-state"].startsWith("walk-"));

    // stepCartoonBlink closes briefly and opens cleanly
    assert.equal(StageKit.stepCartoonBlink(f0, f1, 0.05, { intervalSec: 3.4, blinkDurSec: 0.14 }), true);
    assert.equal(StageKit.stepCartoonBlink(f0, f1, 1.2, { intervalSec: 3.4, blinkDurSec: 0.14 }), false);

    // stepShotCut performs crisp hard cuts across shots
    const sRes = StageKit.stepShotCut(stage, 4.5, [
      { id: "wide-establish", atSec: 0, scale: 1.0, x: 0, y: 0 },
      { id: "cu-hands", atSec: 3.8, scale: 1.45, x: -120, y: -60 },
    ], { durationSec: 10 });
    assert.equal(sRes.shotId, "cu-hands");
    assert.equal(stage.attrs["data-shot-id"], "cu-hands");

    // stepDisneyPose holds acting poses cleanly with anticipation/settle without strobing
    const pA = makeEl();
    const pB = makeEl();
    const hold0 = StageKit.stepDisneyPose({
      actorEl: actor,
      shadowEl: shadow,
      sec: 1.2,
      durationSec: 12,
      amp: 0.4,
      poses: [
        { el: pA, atSec: 0, name: "listen", dx: 0, dy: 0 },
        { el: pB, atSec: 4.0, name: "talk", dx: 18, dy: 0 },
      ],
    });
    assert.equal(hold0.state, "listen");
    assert.equal(pA.style.opacity, "1.000");
    assert.equal(pB.style.opacity, "0.000");

    const hold1 = StageKit.stepDisneyPose({
      actorEl: actor,
      shadowEl: shadow,
      sec: 5.5,
      durationSec: 12,
      amp: 0.4,
      poses: [
        { el: pA, atSec: 0, name: "listen", dx: 0, dy: 0 },
        { el: pB, atSec: 4.0, name: "talk", dx: 18, dy: 0 },
      ],
    });
    assert.equal(hold1.state, "talk");
    assert.ok(Math.abs(hold1.dx - 18) <= 4.0);
    assert.equal(pB.style.opacity, "1.000");
    assert.equal(actor.attrs["data-cel-state"], "talk");
  });

  it("rejects PowerPoint slide builds and passes authentic Scooby-style builds", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scooby-gate-test-"));
    try {
      const buildDir = path.join(tmpDir, "builds", "v1");
      const cacheDir = path.join(tmpDir, "cache", "scene");
      fs.mkdirSync(buildDir, { recursive: true });
      fs.mkdirSync(cacheDir, { recursive: true });

      const baseProject = {
        id: "test-scooby-proj",
        buildsDir: path.join(tmpDir, "builds"),
        sceneCacheDir: cacheDir,
        storyboard: {
          title: "Cozy Story",
          music: { track: "ambient-tech.wav" },
          scenes: [
            { id: "s01-intro", visual: { type: "motion-html" } },
            { id: "s02-story", visual: { type: "motion-html" } },
          ],
        },
        latestBuild: { revision: "v1", dir: buildDir },
      };

      const failReport = runScoobySniffTest({
        project: baseProject,
        build: {
          revision: "v1",
          dir: buildDir,
          durationSec: 60,
          sfxSummary: { totalEvents: 2, eventsPerMin: 2.0, uniqueTypes: ["impact"], musicTrack: "ambient-tech.wav" },
          timeline: [
            { sceneId: "s01-intro", durationSec: 30, visualHash: "h1" },
            { sceneId: "s02-story", durationSec: 30, visualHash: "h2" },
          ],
        },
        domSummaries: [
          { sceneId: "s01-intro", durationSec: 30, isOutro: false, dom: { powerpointChromeCount: 3, chromeAreaPct: 18.5, overlayTextWords: 22, shotCutCount: 0, actorCount: 2, celStateTransitions: 0 } },
          { sceneId: "s02-story", durationSec: 30, isOutro: false, dom: { powerpointChromeCount: 3, chromeAreaPct: 19.2, overlayTextWords: 24, shotCutCount: 0, actorCount: 2, celStateTransitions: 0 } },
        ],
        videoMetricsOverride: {
          sampledSec: 60, shotCuts: 0, cutsPerMin: 0, avgShotSec: 60,
          celActivePct: 6.0, localizedCelMotionPct: 2.5, fullFramePanPct: 10.0,
          meanFrameDiff: 0.7, meanChangedAreaPct: 0.6, warmthRMinusB: 4, saturation: 0.29, meanLuma: 62,
          audioQuietPausePct: 10, audioCrestRatio: 2.2, audioBurstsPerMin: 20,
        },
      });
      assert.equal(failReport.passed, false);
      assert.ok(failReport.failCount >= 4);
      const failIds = new Set(failReport.checks.filter((c) => c.severity === "fail").map((c) => c.id));
      assert.ok(failIds.has("scooby-powerpoint-chrome"));
      assert.ok(failIds.has("scooby-shot-cadence"));
      assert.ok(failIds.has("scooby-localized-cel-motion"));
      assert.ok(failIds.has("scooby-cel-rig-animation"));
      assert.ok(failIds.has("scooby-foley-and-cozy-sound"));

      // Now verify a genuine Scooby-style build passes with Grade A
      baseProject.storyboard.music.track = "cozy-mystery.wav";
      const passReport = runScoobySniffTest({
        project: baseProject,
        build: {
          revision: "v1",
          dir: buildDir,
          durationSec: 60,
          sfxSummary: { totalEvents: 9, eventsPerMin: 9.0, uniqueTypes: ["tiptoe", "door_creak", "disc_slide", "button_press", "sparkle"], musicTrack: "cozy-mystery.wav" },
          timeline: [
            { sceneId: "s01-intro", durationSec: 30, visualHash: "h1" },
            { sceneId: "s02-story", durationSec: 30, visualHash: "h2" },
          ],
        },
        domSummaries: [
          { sceneId: "s01-intro", durationSec: 30, isOutro: false, dom: { powerpointChromeCount: 0, chromeAreaPct: 0, overlayTextWords: 0, shotCutCount: 6, actorCount: 2, celStateTransitions: 28 } },
          { sceneId: "s02-story", durationSec: 30, isOutro: false, dom: { powerpointChromeCount: 0, chromeAreaPct: 0, overlayTextWords: 0, shotCutCount: 7, actorCount: 2, celStateTransitions: 34 } },
        ],
        videoMetricsOverride: {
          sampledSec: 60, shotCuts: 13, cutsPerMin: 13.0, avgShotSec: 4.29,
          celActivePct: 36.5, localizedCelMotionPct: 31.2, fullFramePanPct: 0.4,
          meanFrameDiff: 2.65, meanChangedAreaPct: 4.35, warmthRMinusB: 12, saturation: 0.36, meanLuma: 78,
          audioQuietPausePct: 8, audioCrestRatio: 2.85, audioBurstsPerMin: 19,
        },
      });
      assert.equal(passReport.passed, true);
      assert.equal(passReport.failCount, 0);
      assert.equal(passReport.score, 100);
      assert.equal(passReport.grade, "A");

      // Also verify high-frequency strobing spaz (like 8fps full-body flipping) FAILS scooby-spaz-strobe
      const spazReport = runScoobySniffTest({
        project: baseProject,
        build: {
          revision: "v1",
          dir: buildDir,
          durationSec: 60,
          sfxSummary: { totalEvents: 9, eventsPerMin: 9.0, uniqueTypes: ["tiptoe", "door_creak", "disc_slide"], musicTrack: "cozy-mystery.wav" },
          timeline: [
            { sceneId: "s01-intro", durationSec: 30, visualHash: "h1" },
            { sceneId: "s02-story", durationSec: 30, visualHash: "h2" },
          ],
        },
        domSummaries: [
          { sceneId: "s01-intro", durationSec: 30, isOutro: false, dom: { powerpointChromeCount: 0, chromeAreaPct: 0, overlayTextWords: 0, shotCutCount: 6, actorCount: 2, celStateTransitions: 18 } },
          { sceneId: "s02-story", durationSec: 30, isOutro: false, dom: { powerpointChromeCount: 0, chromeAreaPct: 0, overlayTextWords: 0, shotCutCount: 7, actorCount: 2, celStateTransitions: 20 } },
        ],
        videoMetricsOverride: {
          sampledSec: 60, shotCuts: 22, cutsPerMin: 22.0, avgShotSec: 2.5,
          celActivePct: 78.0, localizedCelMotionPct: 73.8, fullFramePanPct: 0.4,
          meanFrameDiff: 5.26, meanChangedAreaPct: 10.45, warmthRMinusB: 20, saturation: 0.36, meanLuma: 88,
          audioQuietPausePct: 12, audioCrestRatio: 2.44, audioBurstsPerMin: 55,
        },
      });
      assert.equal(spazReport.passed, false);
      assert.ok(spazReport.checks.some((c) => c.id === "scooby-spaz-strobe" && c.severity === "fail"));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("grades continuous AI cinema (local-video/veo-video) on optical flow without false cel-snap failures, while still rejecting static or frantic clips", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "scooby-cinema-test-"));
    try {
      const buildDir = path.join(tmpDir, "builds", "v1");
      fs.mkdirSync(buildDir, { recursive: true });
      const aiProject = {
        id: "test-local-video-proj",
        buildsDir: path.join(tmpDir, "builds"),
        storyboard: {
          title: "Deep Sea Short",
          music: { track: "cozy-mystery.wav" },
          styleLock: { visualFamily: "local-ai-video" },
          scenes: [
            { id: "s01", visual: { type: "local-video" } },
            { id: "s02", visual: { type: "local-video" } },
            { id: "s03", visual: { type: "local-video" } },
          ],
        },
        latestBuild: { revision: "v1", dir: buildDir },
      };
      const baseBuild = {
        revision: "v1",
        dir: buildDir,
        durationSec: 25,
        sfxSummary: { totalEvents: 6, eventsPerMin: 14.4, uniqueTypes: ["impact", "bubbles", "sparkle", "whoosh"], musicTrack: "cozy-mystery.wav" },
        timeline: [
          { sceneId: "s01", durationSec: 8, visualType: "local-video" },
          { sceneId: "s02", durationSec: 8, visualType: "local-video" },
          { sceneId: "s03", durationSec: 9, visualType: "local-video" },
        ],
      };

      // Smooth flowing 24fps underwater AI video passes cleanly
      const smoothOk = runScoobySniffTest({
        project: aiProject,
        build: baseBuild,
        domSummaries: [],
        videoMetricsOverride: {
          sampledSec: 25, shotCuts: 4, cutsPerMin: 9.6, avgShotSec: 5.0,
          celActivePct: 22.0, localizedCelMotionPct: 6.2, fullFramePanPct: 0,
          meanFrameDiff: 1.55, meanChangedAreaPct: 2.1, warmthRMinusB: -28, saturation: 0.72, meanLuma: 38,
          audioQuietPausePct: 18, audioCrestRatio: 2.4, audioBurstsPerMin: 90,
        },
      });
      assert.equal(smoothOk.passed, true);
      assert.equal(smoothOk.failCount, 0);

      // High-motion Omni-style cinema also passes without false cartoon-strobe failure
      const omniOk = runScoobySniffTest({
        project: aiProject,
        build: baseBuild,
        domSummaries: [],
        videoMetricsOverride: {
          sampledSec: 25, shotCuts: 4, cutsPerMin: 9.6, avgShotSec: 5.0,
          celActivePct: 86.0, localizedCelMotionPct: 67.6, fullFramePanPct: 0,
          meanFrameDiff: 4.3, meanChangedAreaPct: 8.9, warmthRMinusB: -30, saturation: 0.65, meanLuma: 39,
          audioQuietPausePct: 20, audioCrestRatio: 2.3, audioBurstsPerMin: 95,
        },
      });
      assert.equal(omniOk.passed, true);

      // Frozen/static AI clip STILL fails
      const frozenFail = runScoobySniffTest({
        project: aiProject,
        build: baseBuild,
        domSummaries: [],
        videoMetricsOverride: {
          sampledSec: 25, shotCuts: 4, cutsPerMin: 9.6, avgShotSec: 5.0,
          celActivePct: 2.0, localizedCelMotionPct: 0.2, fullFramePanPct: 0,
          meanFrameDiff: 0.25, meanChangedAreaPct: 0.2, warmthRMinusB: -30, saturation: 0.65, meanLuma: 35,
          audioQuietPausePct: 20, audioCrestRatio: 2.3, audioBurstsPerMin: 95,
        },
      });
      assert.equal(frozenFail.passed, false);
      assert.ok(frozenFail.checks.some((c) => c.id === "scooby-localized-cel-motion" && c.severity === "fail"));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("builds video-clip filter plans with non-destructive endSec trimming, subpixel cameraMotion, and filmic grade", () => {
    const { createSceneRenderer } = require("../lib/scene-renderers");
    const renderer = createSceneRenderer();
    const plan = renderer.buildVideoClipFilterPlan({
      visual: {
        endSec: 3.7,
        cameraMotion: { zoomStart: 1.24, zoomEnd: 1.44, focusX: 0.52, focusY: 0.85, panY: -0.05 },
        grade: { gamma: 1.12, contrast: 1.06, saturation: 1.08, vignette: 0.22 },
      },
      rawDur: 4.96,
      durationSec: 4.9,
      width: 1080,
      height: 1920,
      fps: 24,
    });
    assert.equal(plan.effectiveEndSec, 3.7);
    assert.equal(plan.useStretch, true);
    assert.equal(plan.needsLoop, false);
    assert.equal(plan.hasCamMotion, true);
    assert.match(plan.filterChain, /trim=duration=3\.700/);
    assert.match(plan.filterChain, /setpts=1\.3243\*PTS/);
    assert.match(plan.filterChain, /scale=2160:3840/);
    assert.match(plan.filterChain, /zoompan=z='1\.2400\+\(0\.2000\)\*min\(1,on\/118\)'/);
    assert.match(plan.filterChain, /eq=gamma=1\.120:contrast=1\.060:saturation=1\.080/);
    assert.match(plan.filterChain, /vignette=angle=0\.220/);
  });
});
