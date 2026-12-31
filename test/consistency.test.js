"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { enforceVoiceLock, parseVoiceScript } = require("../lib/voice-markup");
const { auditStoryboard, analyzeWavSignals, auditTranscriptFidelity, auditBuild } = require("../lib/consistency-auditor");
const { findBin } = require("../lib/voice-client");

function writeToneWav(filePath, { freqHz = 120, amp = 0.25, durationSec = 1.2, sampleRate = 24000, splitFreqHz = null } = {}) {
  const n = Math.max(2400, Math.round(durationSec * sampleRate));
  const dataBytes = n * 2;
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

  let phase = 0;
  for (let i = 0; i < n; i++) {
    const f = splitFreqHz && i >= n / 2 ? splitFreqHz : freqHz;
    // Slight harmonic vibrato gives realistic non-flat F0 span while preserving median F0
    const instF = f * (1 + 0.06 * Math.sin(2 * Math.PI * 3.0 * (i / sampleRate)));
    phase += (2 * Math.PI * instF) / sampleRate;
    const wave = 0.7 * Math.sin(phase) + 0.3 * Math.sin(2 * phase);
    const val = Math.max(-32767, Math.min(32767, Math.round(wave * amp * 32767)));
    buf.writeInt16LE(val, 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

test("enforceVoiceLock clamps jumps, zeroes unauthorized pitch shifts, and inserts transition pauses", () => {
  const parsed = parseVoiceScript("[sad] Paying rent sucks. [hype pitch +2.5 speed 1.25] Wait until you see this!");
  const locked = enforceVoiceLock(parsed.segments, { enforce: true, maxExagDelta: 0.25, maxSpeedDelta: 0.05, allowPitchShift: false });

  // Should inject a 0.22s pause between adjacent sad -> hype chunks
  assert.equal(locked.length, 3);
  assert.equal(locked[1].kind, "pause");
  assert.equal(locked[1].durationSec, 0.22);

  // Should zero pitch shift and smoothly clamp exaggeration & speed deltas
  assert.equal(locked[0].pitchSemitones, 0);
  assert.equal(locked[2].pitchSemitones, 0);
  assert.ok(Math.abs(locked[2].exaggeration - locked[0].exaggeration) <= 0.251);
  assert.ok(Math.abs(locked[2].speed - locked[0].speed) <= 0.051);
});

test("auditStoryboard catches emotion-story contradiction, pitch lock violation, and story-visual mismatch", () => {
  const broken = {
    styleLock: { theme: "dark-studio", allowedVisualTypes: ["parallax-art", "app-stage"] },
    voiceLock: { enforce: true, maxExagDelta: 0.25, maxSpeedDelta: 0.06, maxEmotionChangesPerScene: 1, allowPitchShift: false },
    thumbnail: { title: "Demo", bgSceneId: "s1", bgImage: "" },
    scenes: [
      {
        id: "s1",
        chapter: "Problem",
        storyBeat: { intent: "problem", expectedMood: "serious", visualSubject: "Cloud server rack" },
        narration: "[hype pitch +1.8] Monthly server bills drain your wallet while dolphins swim in the ocean!",
        visual: { type: "godot-3d", title: "Random Spinning Cubes" },
      },
    ],
  };

  const rep = auditStoryboard(broken);
  assert.equal(rep.passed, false);
  const categories = new Set(rep.checks.map((c) => c.category));
  assert.ok(categories.has("voice-chunk-continuity"), "Expected voice pitch lock violation");
  assert.ok(categories.has("emotion-story-alignment"), "Expected hype-on-problem beat violation");
  assert.ok(categories.has("story-visual-alignment"), "Expected story-visual mismatch violation");
  assert.ok(categories.has("visual-style-lock"), "Expected disallowed visual type godot-3d violation");
});

test("auditBuild measures real WAV F0 pitch drift, loudness jumps, ASR slurs, and visual frame consistency", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-audit-"));
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  try {
    const projDir = path.join(tmp, "proj");
    const audioDir = path.join(projDir, "cache", "audio");
    const buildBad = path.join(projDir, "builds", "v1");
    const buildGood = path.join(projDir, "builds", "v2");
    fs.mkdirSync(audioDir, { recursive: true });
    fs.mkdirSync(buildBad, { recursive: true });
    fs.mkdirSync(buildGood, { recursive: true });

    const wav1 = path.join(audioDir, "h1.wav");
    const wavBad2 = path.join(audioDir, "h2bad.wav");
    const wavGood2 = path.join(audioDir, "h2good.wav");
    // 112 Hz vs 156 Hz (+5.7 st jump + 2x louder) vs consistent 118 Hz (+0.9 st)
    writeToneWav(wav1, { freqHz: 112, amp: 0.22, durationSec: 1.4 });
    writeToneWav(wavBad2, { freqHz: 156, amp: 0.55, durationSec: 1.4, splitFreqHz: 205 });
    writeToneWav(wavGood2, { freqHz: 118, amp: 0.23, durationSec: 1.4 });

    const s1 = analyzeWavSignals(wav1);
    const s2 = analyzeWavSignals(wavBad2);
    assert.ok(Math.abs(s1.medianF0Hz - 112) < 8, `Expected ~112 Hz, got ${s1.medianF0Hz}`);
    assert.ok(s2.medianF0Hz > 145, `Expected shifted F0 >145 Hz, got ${s2.medianF0Hz}`);

    const sb = {
      title: "Consistency Test",
      styleLock: { theme: "dark-studio", allowedVisualTypes: ["parallax-art"] },
      voiceLock: { enforce: true, anchorSeed: 42, maxF0DriftSt: 2.5, maxLoudnessDriftDb: 2.8, allowPitchShift: false },
      thumbnail: { title: "Demo", bgImage: "hero.jpg" },
      scenes: [
        {
          id: "scene-1",
          chapter: "Intro",
          emotion: "curious",
          storyBeat: { intent: "hook", expectedMood: "curious", visualSubject: "Android cluster hardware", keyTerms: ["android", "phones", "cluster"] },
          narration: "[curious] Android phones and one GPU power this personal cluster.",
          visual: { type: "parallax-art", src: "hero.jpg", title: "Android Phones Personal Cluster" },
        },
        {
          id: "scene-2",
          chapter: "Payoff",
          emotion: "excited",
          storyBeat: { intent: "cta", expectedMood: "excited", visualSubject: "YouTube publishing workflow", keyTerms: ["youtube", "publish", "workflow"] },
          narration: "[excited] Edit the storyboard and ship straight to YouTube.",
          visual: { type: "parallax-art", src: "studio.jpg", title: "Publish Straight to YouTube Workflow" },
        },
      ],
    };

    // Build test video (dark studio scene 1 + bright white flash scene 2 for bad, both dark studio for good)
    const badVid = path.join(buildBad, "video.mp4");
    spawnSync(ffmpegBin, [
      "-y",
      "-f", "lavfi", "-i", "color=c=#080c18:s=320x180:r=10:d=1.5",
      "-f", "lavfi", "-i", "color=c=#ffffff:s=320x180:r=10:d=1.5",
      "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0,format=yuv420p[v]",
      "-map", "[v]", "-c:v", "libx264", badVid,
    ], { stdio: "pipe" });

    fs.writeFileSync(path.join(buildBad, "captions.srt"), [
      "1\n00:00:00,000 --> 00:00:01,400\nAndroid phones and one GPU power this personal cluster.\n",
      "2\n00:00:01,500 --> 00:00:02,900\nEdit something unrelated completely garbled.\n",
    ].join("\n"), "utf8");

    fs.writeFileSync(path.join(buildBad, "build.json"), JSON.stringify({
      revision: "v1",
      timeline: [
        { sceneId: "scene-1", startSec: 0, endSec: 1.5, durationSec: 1.5, speechDurSec: 1.4, visualType: "parallax-art", audioHash: "h1" },
        { sceneId: "scene-2", startSec: 1.5, endSec: 3.0, durationSec: 1.5, speechDurSec: 1.4, visualType: "parallax-art", audioHash: "h2bad" },
      ],
    }), "utf8");

    const badAudit = auditBuild({
      project: { id: "t1", audioCacheDir: audioDir, buildsDir: path.join(projDir, "builds"), storyboard: sb },
      revision: "v1",
      ffmpegBin,
    });
    assert.equal(badAudit.passed, false);
    assert.ok(badAudit.summaryMetrics.maxAdjF0DriftSt > 3.5, "Expected large F0 jump detected");
    assert.ok(badAudit.summaryMetrics.maxAdjRmsDriftDb > 5.0, "Expected loudness jump detected");
    assert.ok(badAudit.checks.some((c) => c.category === "speech-clarity"), "Expected ASR slur detected");
    assert.ok(badAudit.checks.some((c) => c.id === "vis-bright-scene-2"), "Expected bright flash vs dark-studio lock detected");

    // Good build: dark moving tint + matching pitch/loudness + faithful captions
    const goodVid = path.join(buildGood, "video.mp4");
    spawnSync(ffmpegBin, [
      "-y",
      "-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=3.0",
      "-vf", "eq=brightness=-0.35:contrast=0.65,format=yuv420p",
      "-c:v", "libx264", goodVid,
    ], { stdio: "pipe" });

    fs.writeFileSync(path.join(buildGood, "captions.srt"), [
      "1\n00:00:00,000 --> 00:00:01,400\nAndroid phones and one GPU power this personal cluster.\n",
      "2\n00:00:01,500 --> 00:00:02,900\nEdit the storyboard and ship straight to YouTube.\n",
    ].join("\n"), "utf8");

    fs.writeFileSync(path.join(buildGood, "build.json"), JSON.stringify({
      revision: "v2",
      timeline: [
        { sceneId: "scene-1", startSec: 0, endSec: 1.5, durationSec: 1.5, speechDurSec: 1.4, visualType: "parallax-art", audioHash: "h1" },
        { sceneId: "scene-2", startSec: 1.5, endSec: 3.0, durationSec: 1.5, speechDurSec: 1.4, visualType: "parallax-art", audioHash: "h2good" },
      ],
    }), "utf8");

    const goodAudit = auditBuild({
      project: { id: "t1", audioCacheDir: audioDir, buildsDir: path.join(projDir, "builds"), storyboard: sb },
      revision: "v2",
      ffmpegBin,
    });
    assert.equal(goodAudit.passed, true, JSON.stringify(goodAudit.checks));
    assert.ok(goodAudit.score >= 85, `Expected score >= 85, got ${goodAudit.score}`);
    assert.ok(goodAudit.summaryMetrics.maxAdjF0DriftSt < 2.0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("auditStoryboard flags passive slideshow overload and AI-commercial voice clichés", () => {
  const makeStillScene = (id, text) => ({
    id,
    chapter: id,
    emotion: "warm",
    storyBeat: { intent: "solution", expectedMood: "warm", visualSubject: "Tablet notebook workflow", keyTerms: ["tablet", "notebook"] },
    narration: text,
    visual: { type: "parallax-art", src: "hero.jpg", title: "Tablet Notebook" },
  });

  const slideshowSb = {
    styleLock: { theme: "dark-studio", allowedVisualTypes: ["parallax-art", "motion-html", "app-stage"] },
    scenes: [
      makeStillScene("s1", "[warm] Look at this tablet notebook that feels genuinely magical in daily use."),
      makeStillScene("s2", "[warm] Ordinary sterile chat boxes slow down your tablet notebook."),
      makeStillScene("s3", "[warm] Watching your tablet notebook write back is truly wild."),
      makeStillScene("s4", "[warm] Every tablet notebook page saves locally."),
    ],
  };

  const repBad = auditStoryboard(slideshowSb);
  assert.ok(repBad.checks.some((c) => c.id === "visual-slideshow-heavy"), "Expected slideshow warning when >50% scenes are stills");
  assert.ok(repBad.checks.some((c) => c.id === "voice-ai-cliche-s1"), "Expected cliché warning for 'genuinely magical'");
  assert.ok(repBad.checks.some((c) => c.id === "voice-ai-cliche-s2"), "Expected cliché warning for 'sterile chat boxes'");
  assert.ok(repBad.checks.some((c) => c.id === "voice-ai-cliche-s3"), "Expected cliché warning for 'truly wild'");

  const livelySb = {
    styleLock: { theme: "dark-studio", allowedVisualTypes: ["parallax-art", "motion-html", "app-stage"] },
    scenes: [
      { ...makeStillScene("s1", "[warm] I built this tablet notebook so the page writes back."), visual: { type: "motion-html", template: "custom", htmlSrc: "s1.html", title: "Tablet Notebook" } },
      { ...makeStillScene("s2", "[warm] You scribble a note on the tablet notebook and pause."), visual: { type: "motion-html", template: "custom", htmlSrc: "s2.html", title: "Tablet Notebook" } },
      { ...makeStillScene("s3", "[warm] Open the tablet notebook right in your browser."), visual: { type: "app-stage", url: "http://127.0.0.1:4300/", label: "Tablet Notebook" } },
      makeStillScene("s4", "[warm] Grab the tablet notebook repo link below."),
    ],
  };

  const repGood = auditStoryboard(livelySb);
  assert.equal(repGood.checks.some((c) => c.id === "visual-slideshow-heavy"), false, "Should not warn when >=50% scenes are active");
  assert.equal(repGood.checks.some((c) => c.category === "voice-authenticity"), false, "Natural narration should have zero cliché warnings");
});

test("auditStoryboard enforces say-and-show GitHub closing loop and matches spoken handle via pronunciationMap", () => {
  const brand = {
    githubHandle: "alexbuilder",
    spokenHandle: "alex builder",
    repoUrl: "https://github.com/alexbuilder/pocket-demo",
  };
  const baseSb = {
    styleLock: { theme: "dark-studio", allowedVisualTypes: ["motion-html", "app-stage"] },
    scenes: [
      {
        id: "hook",
        chapter: "Hook",
        emotion: "warm",
        storyBeat: { intent: "hook", expectedMood: "warm", visualSubject: "Local terminal workflow", keyTerms: ["local", "terminal"] },
        narration: "[warm] Here is a local terminal workflow.",
        visual: { type: "motion-html", template: "custom", htmlSrc: "s1.html", title: "Local Terminal" },
      },
      {
        id: "cta-outro",
        chapter: "Get Started",
        emotion: "warm",
        storyBeat: { intent: "cta", expectedMood: "warm", visualSubject: "Open source closing card", keyTerms: ["open", "source", "github"] },
        narration: "[warm] Everything is open source — check the GitHub repo in the description.",
        visual: { type: "motion-html", template: "custom", htmlSrc: "outro.html", title: "Open Source Project" },
      },
    ],
  };

  // Vague "check the GitHub repo in the description" without handle/URL fails both spoken and shown checks
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-loop-"));
  try {
    fs.writeFileSync(path.join(tmp, "outro.html"), "<html><body><h1>Open Source</h1></body></html>", "utf8");
    const repMissing = auditStoryboard(baseSb, { assetsDir: tmp, brand });
    assert.equal(repMissing.passed, false);
    assert.ok(repMissing.checks.some((c) => c.id === "cta-github-spoken" && c.severity === "fail"));
    assert.ok(repMissing.checks.some((c) => c.id === "cta-github-shown" && c.severity === "fail"));

    // Opt-out via storyboard.closingLoop.enabled = false passes cleanly
    const repOptOut = auditStoryboard({ ...baseSb, closingLoop: { enabled: false } }, { assetsDir: tmp, brand });
    assert.equal(repOptOut.checks.some((c) => c.category === "closing-loop"), false);

    // Passing via htmlSrc containing StageKit.outroStripHtml() or literal repo URL + spoken handle/URL
    fs.writeFileSync(
      path.join(tmp, "outro.html"),
      "<html><body><div id='cta'>github.com/alexbuilder/pocket-demo</div></body></html>",
      "utf8"
    );
    const passingSb = {
      ...baseSb,
      scenes: [
        baseSb.scenes[0],
        {
          ...baseSb.scenes[1],
          narration: "[warm] Grab the open source code at github.com/alexbuilder/pocket-demo and check the description.",
        },
      ],
    };
    const repHtmlPass = auditStoryboard(passingSb, { assetsDir: tmp, brand });
    assert.equal(repHtmlPass.checks.some((c) => c.category === "closing-loop"), false, JSON.stringify(repHtmlPass.checks));

    // Passing via built-in template: "outro" + visual.repoUrl
    const builtinOutroSb = {
      ...baseSb,
      scenes: [
        baseSb.scenes[0],
        {
          ...baseSb.scenes[1],
          narration: "[warm] Find me at alexbuilder on GitHub and grab the open source code.",
          visual: { type: "motion-html", template: "outro", title: "Open Source GitHub", repoUrl: "https://github.com/alexbuilder/pocket-demo" },
        },
      ],
    };
    const repBuiltinPass = auditStoryboard(builtinOutroSb, { brand });
    assert.equal(repBuiltinPass.checks.some((c) => c.category === "closing-loop"), false, JSON.stringify(repBuiltinPass.checks));

    // Whisper ASR fidelity matches spoken handle through pronunciationMap
    const asr = auditTranscriptFidelity(
      "Grab the code at github.com/alexbuilder/pocket-demo today.",
      0,
      5,
      [{ start: 0.1, end: 4.5, text: "Grab the code at github dot com slash alex builder slash pocket demo today." }],
      { alexbuilder: "alex builder", "github.com": "github dot com" }
    );
    assert.equal(asr.checked, true);
    assert.equal(asr.recall, 1);

    // Subscribe callout, slop-idea/improvement prompt, and factCheck gate enforcement
    const strictEngagementSb = {
      ...passingSb,
      closingLoop: {
        enabled: true,
        requireSubscribeCta: true,
        requireIdeaPrompt: true,
      },
      factCheck: {
        required: true,
        verified: false,
        sources: [],
      },
    };
    const repStrictFail = auditStoryboard(strictEngagementSb, { assetsDir: tmp, brand });
    assert.equal(repStrictFail.passed, false);
    assert.ok(repStrictFail.checks.some((c) => c.id === "cta-subscribe-callout" && c.severity === "fail"));
    assert.ok(repStrictFail.checks.some((c) => c.id === "cta-feedback-idea-prompt" && c.severity === "fail"));
    assert.ok(repStrictFail.checks.some((c) => c.id === "fact-check-verified" && c.severity === "fail"));

    const strictEngagementPassSb = {
      ...strictEngagementSb,
      factCheck: {
        required: true,
        verified: true,
        verifiedAt: "2026-12-18",
        sources: ["MBARI — Macropinna microstoma"],
      },
      scenes: [
        passingSb.scenes[0],
        {
          ...passingSb.scenes[1],
          narration:
            "[warm] Subscribe for more, and comment your ideas or ways to improve our slop! Code lives at github.com/alexbuilder/pocket-demo.",
        },
      ],
    };
    const repStrictPass = auditStoryboard(strictEngagementPassSb, { assetsDir: tmp, brand });
    assert.equal(repStrictPass.checks.some((c) => c.id === "cta-subscribe-callout"), false);
    assert.equal(repStrictPass.checks.some((c) => c.id === "cta-feedback-idea-prompt"), false);
    assert.equal(repStrictPass.checks.some((c) => c.id === "fact-check-verified"), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("auditBuild fails on incomplete builds, voice fallback, DOM corruption, and ASR hallucination", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-plat-audit-"));
  try {
    const projDir = path.join(tmp, "proj");
    const audioDir = path.join(projDir, "cache", "audio");
    const sceneDir = path.join(projDir, "cache", "scene");
    const buildsDir = path.join(projDir, "builds");
    fs.mkdirSync(audioDir, { recursive: true });
    fs.mkdirSync(sceneDir, { recursive: true });
    fs.mkdirSync(path.join(buildsDir, "v1"), { recursive: true });

    const sb = {
      title: "Platinum Test",
      voice: { mode: "cloned", voiceId: "narrator" },
      scenes: [
        {
          id: "s1",
          chapter: "Intro",
          emotion: "warm",
          storyBeat: { intent: "cta", expectedMood: "warm", visualSubject: "Solar shed open source code", keyTerms: ["solar", "shed"] },
          narration: "[warm] Come check our solar shed repo at @alexbuilder on GitHub.",
          visual: { type: "motion-html", template: "outro", title: "Solar Shed", repoUrl: "https://github.com/alexbuilder/solar-shed" },
        },
      ],
    };

    // 1. Missing video.mp4 fails with build-missing-video
    const missingRes = auditBuild({
      project: { id: "p1", audioCacheDir: audioDir, sceneCacheDir: sceneDir, buildsDir, storyboard: sb },
      revision: "v1",
      skipVisualFrames: true,
    });
    assert.equal(missingRes.passed, false);
    assert.equal(missingRes.score, 0);
    assert.ok(missingRes.checks.some((c) => c.id === "build-missing-video"));

    // 2. Populated v2 with fallback + corrupted DOM + hallucinated Whisper transcript
    const v2 = path.join(buildsDir, "v2");
    fs.mkdirSync(v2, { recursive: true });
    fs.writeFileSync(path.join(v2, "video.mp4"), Buffer.alloc(4096));
    fs.writeFileSync(path.join(v2, "captions.srt"), "1\n00:00:00,000 --> 00:00:03,000\nCome check our solar shed repo.\n");
    writeToneWav(path.join(audioDir, "a1.wav"), { freqHz: 120, amp: 0.25, durationSec: 3.0 });
    fs.writeFileSync(
      path.join(audioDir, "a1.align.json"),
      JSON.stringify({
        durationSec: 3.0,
        usedWhisper: true,
        asrText: "purple elephant banana spaceship toaster waffle kangaroo octopus",
        segments: [],
      })
    );
    fs.writeFileSync(
      path.join(sceneDir, "vhash1.dom.json"),
      JSON.stringify({
        domErrors: [],
        captionText: "Come check our olar hed",
        expectedCaptionText: "Come check our solar shed",
        captionCorrupt: true,
        viewportOverflows: [],
        layoutOverlaps: [],
      })
    );
    fs.writeFileSync(
      path.join(v2, "build.json"),
      JSON.stringify({
        revision: "v2",
        fallbacks: [{ sceneId: "s1", reason: "clone-down" }],
        timeline: [{ sceneId: "s1", startSec: 0, endSec: 3.0, durationSec: 3.0, speechDurSec: 2.8, visualType: "motion-html", audioHash: "a1", visualHash: "vhash1" }],
      })
    );

    const badRes = auditBuild({
      project: { id: "p1", audioCacheDir: audioDir, sceneCacheDir: sceneDir, buildsDir, storyboard: sb },
      revision: "v2",
      skipVisualFrames: true,
      brand: { githubHandle: "alexbuilder", repoUrl: "https://github.com/alexbuilder/solar-shed" },
    });
    assert.equal(badRes.passed, false);
    const ids = new Set(badRes.checks.map((c) => c.id));
    assert.ok(ids.has("voice-fallback"), `Expected voice-fallback in ${JSON.stringify(badRes.checks)}`);
    assert.ok(ids.has("dom-caption-corrupt-s1"), `Expected dom-caption-corrupt-s1 in ${JSON.stringify(badRes.checks)}`);
    assert.ok(ids.has("asr-hallucination-s1"), `Expected asr-hallucination-s1 in ${JSON.stringify(badRes.checks)}`);

    // 3. Static painted background + leaves without articulated living actors fails with vis-no-living-actors-*
    fs.writeFileSync(
      path.join(sceneDir, "vhash_static.dom.json"),
      JSON.stringify({
        domErrors: [],
        captionCorrupt: false,
        viewportOverflows: [],
        layoutOverlaps: [],
        actorCount: 0,
        movingActorCount: 0,
        articulatedPartChanges: 0,
        canvasCount: 0,
        hasLivingMotion: false,
      })
    );
    fs.writeFileSync(
      path.join(v2, "build.json"),
      JSON.stringify({
        revision: "v2",
        fallbacks: [],
        timeline: [{ sceneId: "s1", startSec: 0, endSec: 3.0, durationSec: 3.0, speechDurSec: 2.8, visualType: "motion-html", audioHash: "a1", visualHash: "vhash_static" }],
      })
    );
    const staticArtSb = {
      ...sb,
      scenes: [{
        ...sb.scenes[0],
        visual: { type: "motion-html", template: "art-watercolor", bgImage: "wc-1.jpg", title: "Solar Shed", repoUrl: "https://github.com/alexbuilder/solar-shed" },
      }],
    };
    const noActorRes = auditBuild({
      project: { id: "p1", audioCacheDir: audioDir, sceneCacheDir: sceneDir, buildsDir, storyboard: staticArtSb },
      revision: "v2",
      skipVisualFrames: true,
      brand: { githubHandle: "alexbuilder", repoUrl: "https://github.com/alexbuilder/solar-shed" },
    });
    assert.equal(noActorRes.passed, false);
    assert.ok(noActorRes.checks.some((c) => c.id === "vis-no-living-actors-s1"), `Expected vis-no-living-actors-s1 in ${JSON.stringify(noActorRes.checks)}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("auditTranscriptFidelity matches Whisper numeric/decimal tokens against spoken words", () => {
  const spoken = "At five hundred twelve byte MTU it sent one point four three megabytes at minus ninety-five dBm.";
  const whisperDigits = "At 512 byte MTU it sent 1.43 megabytes at -95 dBm.";
  const out = auditTranscriptFidelity(spoken, 0, 6, [], null, whisperDigits);
  assert.equal(out.checked, true);
  assert.equal(out.recall, 1.0, `Missing words: ${JSON.stringify(out.missing)}`);
  assert.equal(out.precision, 1.0, `Extra words: ${JSON.stringify(out.extra)}`);
});

test("auditBuild enforces styleCohesion checks (opaque floor bar and grounded shadows)", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-cohesion-"));
  try {
    const projDir = path.join(tmp, "proj");
    const audioDir = path.join(projDir, "cache", "audio");
    const sceneDir = path.join(projDir, "cache", "scene");
    const buildsDir = path.join(projDir, "builds");
    fs.mkdirSync(audioDir, { recursive: true });
    fs.mkdirSync(sceneDir, { recursive: true });
    fs.mkdirSync(path.join(buildsDir, "v1"), { recursive: true });
    writeToneWav(path.join(audioDir, "a1.wav"), { freqHz: 140, durationSec: 3.0 });
    fs.writeFileSync(path.join(buildsDir, "v1", "video.mp4"), Buffer.alloc(4096));
    fs.writeFileSync(path.join(buildsDir, "v1", "thumbnail.png"), Buffer.from("png"));
    fs.writeFileSync(path.join(buildsDir, "v1", "contact-sheet.png"), Buffer.from("png"));
    fs.writeFileSync(path.join(buildsDir, "v1", "captions.srt"), "1\n00:00:00,000 --> 00:00:03,000\nWalking out to the solar shed with Proxy at github dot com slash alexbuilder slash solar shed.\n");

    const sb = {
      title: "Cohesion Test",
      scenes: [
        {
          id: "s1",
          emotion: "warm",
          narration: "[warm] Walking out to the solar shed with Proxy at github.com/alexbuilder/solar-shed.",
          visual: { type: "motion-html", template: "art-watercolor", bgImage: "wc-1.jpg", actorScene: "wake-shed", title: "Solar Shed", repoUrl: "https://github.com/alexbuilder/solar-shed" },
          storyBeat: { intent: "cta", expectedMood: "warm", visualSubject: "Solar shed Proxy Scout", keyTerms: ["solar", "shed"] },
        },
      ],
    };

    fs.writeFileSync(
      path.join(sceneDir, "vh_bad.dom.json"),
      JSON.stringify({
        domErrors: [],
        captionText: "Walking out to the solar shed with Proxy.",
        expectedCaptionText: "Walking out to the solar shed with Proxy.",
        captionCorrupt: false,
        viewportOverflows: [],
        layoutOverlaps: [],
        actorCount: 2,
        movingActorCount: 2,
        articulatedPartChanges: 4,
        hasLivingMotion: true,
        styleCohesion: { styleName: "art-watercolor", hasGroundedShadows: false, hasOpaqueFloorBar: true },
      })
    );
    fs.writeFileSync(
      path.join(buildsDir, "v1", "build.json"),
      JSON.stringify({
        revision: "v1",
        fallbacks: [],
        timeline: [{ sceneId: "s1", startSec: 0, endSec: 3.0, durationSec: 3.0, speechDurSec: 2.8, visualType: "motion-html", audioHash: "a1", visualHash: "vh_bad" }],
      })
    );

    const badRes = auditBuild({
      project: { id: "p1", audioCacheDir: audioDir, sceneCacheDir: sceneDir, buildsDir, storyboard: sb },
      revision: "v1",
      skipVisualFrames: true,
      brand: { githubHandle: "alexbuilder", repoUrl: "https://github.com/alexbuilder/solar-shed" },
    });
    assert.equal(badRes.passed, false);
    assert.ok(badRes.checks.some((c) => c.id === "vis-opaque-floor-bar-s1"));
    assert.ok(badRes.checks.some((c) => c.id === "vis-ungrounded-actors-s1"));

    fs.writeFileSync(
      path.join(sceneDir, "vh_bad.dom.json"),
      JSON.stringify({
        domErrors: [],
        captionText: "Walking out to the solar shed with Proxy.",
        expectedCaptionText: "Walking out to the solar shed with Proxy.",
        captionCorrupt: false,
        viewportOverflows: [],
        layoutOverlaps: [],
        actorCount: 2,
        movingActorCount: 2,
        articulatedPartChanges: 4,
        hasLivingMotion: true,
        styleCohesion: { styleName: "art-watercolor", hasGroundedShadows: true, hasOpaqueFloorBar: false },
      })
    );
    const goodRes = auditBuild({
      project: { id: "p1", audioCacheDir: audioDir, sceneCacheDir: sceneDir, buildsDir, storyboard: sb },
      revision: "v1",
      skipVisualFrames: true,
      brand: { githubHandle: "alexbuilder", repoUrl: "https://github.com/alexbuilder/solar-shed" },
    });
    assert.equal(goodRes.passed, true, JSON.stringify(goodRes.checks));
    assert.equal(goodRes.summaryMetrics.styleCohesionPassCount, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("StageKit word-sync and multi-beat camera helpers lock motion to spoken timestamps", () => {
  const StageKit = require("../public/vendor/stage-kit");
  const words = [
    { start: 0.4, end: 2.8, text: "First we check the solar shed" },
    { start: 3.1, end: 6.2, text: "and then the lantern lights up bright" },
  ];
  const hit = StageKit.findWordTime("lantern", { words, durationSec: 8.0 });
  assert.equal(hit.matched, true);
  assert.equal(hit.source, "words");
  assert.ok(hit.sec >= 3.8 && hit.sec <= 5.2, `Expected lantern onset ~4.3s, got ${hit.sec}`);

  const beforeCue = StageKit.cuePhase(hit.sec - 0.5, "lantern", { words, durationSec: 0.5 });
  const afterCue = StageKit.cuePhase(hit.sec + 0.6, "lantern", { words, durationSec: 0.5 });
  assert.equal(beforeCue, 0);
  assert.equal(afterCue, 1);

  const pulseMid = StageKit.cuePulse(hit.sec + 0.35, "lantern", { words, durationSec: 0.7 });
  assert.ok(pulseMid > 0.9, `Expected peak cuePulse near 1.0, got ${pulseMid}`);

  const fromEl = { style: {} };
  const toEl = { style: {} };
  StageKit.stepSyncedPoseSwap(fromEl, toEl, hit.sec - 0.5, "lantern", { words, durationSec: 0.45 });
  assert.equal(Number(fromEl.style.opacity), 1);
  assert.equal(Number(toEl.style.opacity), 0);
  StageKit.stepSyncedPoseSwap(fromEl, toEl, hit.sec + 0.5, "lantern", { words, durationSec: 0.45 });
  assert.equal(Number(fromEl.style.opacity), 0);
  assert.equal(Number(toEl.style.opacity), 1);

  const bgEl = { style: {} };
  const beatState = StageKit.stepCameraBeats(
    bgEl,
    hit.sec + 0.8,
    [
      { atSec: 0, scale: 1.02, x: 0, y: 0 },
      { keyword: "lantern", scale: 1.1, x: -24, y: -8 },
    ],
    { words, durationSec: 8.0 }
  );
  assert.equal(beatState.activeIndex, 1);
  assert.ok(beatState.scale >= 1.08 && beatState.x <= -18, JSON.stringify(beatState));
  assert.match(bgEl.style.transform, /translate3d\(/);
});

test("auditStoryboard enforces word-to-motion sync, 4-6s visual cadence, 2-3m re-hooks, and <0.4s silence", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-pacing-"));
  try {
    fs.writeFileSync(
      path.join(tmp, "unsynced.html"),
      `<script>window.__seek = function (sec, prog) { bg.style.transform = "scale(" + (1 + prog * 0.03) + ")"; };</script>`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmp, "synced.html"),
      `<script>
        window.__seek = function (sec, prog) {
          StageKit.stepCameraBeats(bg, sec, [{ atSec: 0, scale: 1.02 }, { keyword: "lantern", scale: 1.08 }, { keyword: "button", scale: 1.12 }]);
          StageKit.stepSyncedPoseSwap(a, b, sec, "lantern");
        };
      </script>`,
      "utf8"
    );

    // 1. Unsynced 10s layered scene with 0.7s pause + long inline pause fails word-sync & cadence & pause gates
    const badSb = {
      styleLock: { theme: "dark-studio", visualFamily: "layered-2d-sprites", allowedVisualTypes: ["motion-html"] },
      scenes: [
        {
          id: "s1",
          chapter: "Slow Scene",
          emotion: "warm",
          pauseAfterSec: 0.7,
          storyBeat: { intent: "problem", expectedMood: "warm", visualSubject: "Living room lantern button", keyTerms: ["lantern", "button"] },
          narration: "[warm] Watch the lantern button glow in the living room [pause 0.6s] while nothing moves on screen for twenty five words straight in this slow take.",
          visual: { type: "motion-html", template: "custom", htmlSrc: "unsynced.html", title: "Living Room Lantern Button" },
        },
      ],
    };
    const badRep = auditStoryboard(badSb, { assetsDir: tmp });
    const badIds = new Set(badRep.checks.map((c) => c.id));
    assert.ok(badIds.has("motion-word-sync-s1"), `Expected motion-word-sync-s1 in ${JSON.stringify(badRep.checks)}`);
    assert.ok(badIds.has("pacing-visual-cadence-s1"), `Expected pacing-visual-cadence-s1 in ${JSON.stringify(badRep.checks)}`);
    assert.ok(badIds.has("pacing-pause-after-s1"), `Expected pacing-pause-after-s1 in ${JSON.stringify(badRep.checks)}`);
    assert.ok(badIds.has("pacing-inline-pause-s1"), `Expected pacing-inline-pause-s1 in ${JSON.stringify(badRep.checks)}`);

    // 2. Synced scene with multiple camera beats & <0.4s pauses passes cleanly
    const goodSb = {
      styleLock: { theme: "dark-studio", visualFamily: "layered-2d-sprites", allowedVisualTypes: ["motion-html"] },
      scenes: [
        {
          id: "s1",
          chapter: "Fast Scene",
          emotion: "warm",
          pauseAfterSec: 0.25,
          storyBeat: { intent: "solution", expectedMood: "warm", visualSubject: "Living room lantern button", keyTerms: ["lantern", "button"] },
          narration: "[warm] Watch the lantern glow [pause 0.25s] when she taps the button on the desk today.",
          visual: {
            type: "motion-html",
            template: "custom",
            htmlSrc: "synced.html",
            title: "Living Room Lantern Button",
            motionCues: [{ id: "glow", keyword: "lantern", target: "lantern", action: "glow" }],
          },
        },
      ],
    };
    const goodRep = auditStoryboard(goodSb, { assetsDir: tmp });
    assert.equal(goodRep.checks.some((c) => c.category === "motion-word-sync" || c.category === "retention-pacing"), false, JSON.stringify(goodRep.checks));

    // 3. Long-form >=180s storyboard without a re-hook triggers pacing-rehook-gap; adding isRehook clears it
    const longWords = Array.from({ length: 125 }, () => "lantern").join(" ");
    const makeLongScene = (id, isRehook = false) => ({
      id,
      chapter: id,
      emotion: "warm",
      pauseAfterSec: 0.25,
      storyBeat: { intent: "solution", expectedMood: "warm", visualSubject: "Lantern studio", keyTerms: ["lantern"], ...(isRehook ? { isRehook: true } : {}) },
      narration: `[warm] ${longWords}`,
      visual: {
        type: "motion-html",
        template: "custom",
        htmlSrc: "synced.html",
        title: "Lantern Studio",
        visualBeats: [{ atSec: 4 }, { atSec: 8 }, { atSec: 12 }, { atSec: 16 }, { atSec: 20 }, { atSec: 24 }, { atSec: 28 }, { atSec: 32 }, { atSec: 36 }, { atSec: 40 }, { atSec: 44 }],
      },
    });
    const noRehookSb = {
      scenes: [makeLongScene("s1"), makeLongScene("s2"), makeLongScene("s3"), makeLongScene("s4"), makeLongScene("s5")],
    };
    const noRehookRep = auditStoryboard(noRehookSb, { assetsDir: tmp });
    assert.ok(noRehookRep.checks.some((c) => c.id === "pacing-rehook-gap"), JSON.stringify(noRehookRep.checks));

    const withRehookSb = {
      scenes: [makeLongScene("s1"), makeLongScene("s2"), makeLongScene("s3", true), makeLongScene("s4"), makeLongScene("s5")],
    };
    const withRehookRep = auditStoryboard(withRehookSb, { assetsDir: tmp });
    assert.equal(withRehookRep.checks.some((c) => c.id === "pacing-rehook-gap"), false, JSON.stringify(withRehookRep.checks));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("auditBuild flags >=0.4s dead air, off-target WPM, runtime cue desync, and trimSilenceGaps preserves voiced audio while trimming long gaps", () => {
  const { createVoiceClient } = require("../lib/voice-client");
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-trim-build-"));
  try {
    // Build a WAV with 0.5s tone + 0.9s silence + 0.5s tone and confirm trimSilenceGaps cuts internal silence <0.4s
    const sr = 24000;
    const totalN = Math.round(1.9 * sr);
    const gapBuf = Buffer.alloc(44 + totalN * 2);
    gapBuf.write("RIFF", 0, "ascii");
    gapBuf.writeUInt32LE(36 + totalN * 2, 4);
    gapBuf.write("WAVE", 8, "ascii");
    gapBuf.write("fmt ", 12, "ascii");
    gapBuf.writeUInt32LE(16, 16);
    gapBuf.writeUInt16LE(1, 20);
    gapBuf.writeUInt16LE(1, 22);
    gapBuf.writeUInt32LE(sr, 24);
    gapBuf.writeUInt32LE(sr * 2, 28);
    gapBuf.writeUInt16LE(2, 32);
    gapBuf.writeUInt16LE(16, 34);
    gapBuf.write("data", 36, "ascii");
    gapBuf.writeUInt32LE(totalN * 2, 40);
    for (let i = 0; i < totalN; i++) {
      const t = i / sr;
      const inTone = t < 0.5 || t >= 1.4;
      const v = inTone ? Math.round(Math.sin(2 * Math.PI * 160 * t) * 0.35 * 32767) : 0;
      gapBuf.writeInt16LE(v, 44 + i * 2);
    }

    const vc = createVoiceClient({ ffprobeBin: findBin("ffprobe", "FFPROBE_BIN") });
    const trimmed = vc.trimSilenceGaps(gapBuf, { maxSilenceSec: 0.25, ffmpegBin });
    const trimmedPath = path.join(tmp, "trimmed.wav");
    fs.writeFileSync(trimmedPath, trimmed);
    const trimmedSig = analyzeWavSignals(trimmedPath);
    assert.ok(trimmedSig.maxInternalSilenceSec < 0.4, `Expected trimmed internal silence <0.4s, got ${trimmedSig.maxInternalSilenceSec}s`);

    // Verify all-zero silent test buffer is safely untouched
    const silentBuf = Buffer.alloc(44 + sr * 2);
    gapBuf.copy(silentBuf, 0, 0, 44);
    silentBuf.writeUInt32LE(36 + sr * 2, 4);
    silentBuf.writeUInt32LE(sr * 2, 40);
    const untouched = vc.trimSilenceGaps(silentBuf, { ffmpegBin });
    assert.equal(untouched.length, silentBuf.length);

    // auditBuild catches dead-air, WPM, runtime usesWordSync=false, cue desync, and stagnant visual gap
    const projDir = path.join(tmp, "proj");
    const audioDir = path.join(projDir, "cache", "audio");
    const sceneDir = path.join(projDir, "cache", "scene");
    const buildsDir = path.join(projDir, "builds");
    fs.mkdirSync(audioDir, { recursive: true });
    fs.mkdirSync(sceneDir, { recursive: true });
    fs.mkdirSync(path.join(buildsDir, "v1"), { recursive: true });

    const gapWav = path.join(audioDir, "gap1.wav");
    fs.writeFileSync(gapWav, gapBuf);
    fs.writeFileSync(path.join(buildsDir, "v1", "video.mp4"), Buffer.alloc(4096));
    fs.writeFileSync(path.join(buildsDir, "v1", "thumbnail.png"), Buffer.from("png"));
    fs.writeFileSync(path.join(buildsDir, "v1", "contact-sheet.png"), Buffer.from("png"));
    fs.writeFileSync(path.join(buildsDir, "v1", "captions.srt"), "1\n00:00:00,000 --> 00:00:09,000\nOne two three four five six seven eight nine ten.\n");
    fs.writeFileSync(
      path.join(sceneDir, "vh_sync.dom.json"),
      JSON.stringify({
        domErrors: [],
        captionCorrupt: false,
        viewportOverflows: [],
        layoutOverlaps: [],
        actorCount: 1,
        movingActorCount: 1,
        articulatedPartChanges: 2,
        hasLivingMotion: true,
        usesWordSync: false,
        maxVisualStaticGapSec: 9.2,
        cueMotionAlignment: { checked: true, totalCues: 2, alignedCount: 0, maxDeltaSec: 3.4 },
      })
    );
    fs.writeFileSync(
      path.join(buildsDir, "v1", "build.json"),
      JSON.stringify({
        revision: "v1",
        quality: "draft",
        builtAt: new Date().toISOString(),
        fallbacks: [],
        timeline: [{ sceneId: "s1", startSec: 0, endSec: 9.5, durationSec: 9.5, speechDurSec: 9.2, visualType: "motion-html", audioHash: "gap1", visualHash: "vh_sync" }],
      })
    );
    const sb = {
      title: "Runtime Sync Audit",
      pacing: { enforce: true },
      scenes: [
        {
          id: "s1",
          emotion: "warm",
          pauseAfterSec: 0.25,
          storyBeat: { intent: "solution", expectedMood: "warm", visualSubject: "One two three", keyTerms: ["three"] },
          narration: "[warm] One two three four five six seven eight nine ten.",
          visual: { type: "motion-html", template: "custom", htmlSrc: "s1.html", title: "One Two Three" },
        },
      ],
    };

    const res = auditBuild({
      project: { id: "p-sync", audioCacheDir: audioDir, sceneCacheDir: sceneDir, buildsDir, storyboard: sb },
      revision: "v1",
      skipVisualFrames: true,
    });
    const ids = new Set(res.checks.map((c) => c.id));
    assert.ok(ids.has("audio-dead-air-s1"), `Expected audio-dead-air-s1 in ${JSON.stringify(res.checks)}`);
    assert.ok(ids.has("pacing-wpm-s1"), `Expected pacing-wpm-s1 in ${JSON.stringify(res.checks)}`);
    assert.ok(ids.has("motion-word-sync-runtime-s1"), `Expected motion-word-sync-runtime-s1 in ${JSON.stringify(res.checks)}`);
    assert.ok(ids.has("motion-cue-desync-s1"), `Expected motion-cue-desync-s1 in ${JSON.stringify(res.checks)}`);
    assert.ok(ids.has("pacing-visual-stagnant-s1"), `Expected pacing-visual-stagnant-s1 in ${JSON.stringify(res.checks)}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("auditBuild flags staticLineupCheat (>=10s) as vis-paper-doll-cheat and passes when narrativeStateTransitions >= 1", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-cheat-"));
  try {
    const audioDir = path.join(tmp, "audio");
    const sceneDir = path.join(tmp, "scene");
    const buildsDir = path.join(tmp, "builds");
    fs.mkdirSync(audioDir, { recursive: true });
    fs.mkdirSync(sceneDir, { recursive: true });
    fs.mkdirSync(path.join(buildsDir, "v1"), { recursive: true });

    const words = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" ");
    writeToneWav(path.join(audioDir, "a1.wav"), { durationSec: 12.0, freqHz: 145, amp: 0.25 });
    fs.writeFileSync(path.join(buildsDir, "v1", "video.mp4"), Buffer.alloc(4096));
    fs.writeFileSync(path.join(buildsDir, "v1", "thumbnail.png"), Buffer.from("png"));
    fs.writeFileSync(path.join(buildsDir, "v1", "contact-sheet.png"), Buffer.from("png"));
    fs.writeFileSync(path.join(buildsDir, "v1", "captions.srt"), `1\n00:00:00,000 --> 00:00:12,000\n${words}\n`);
    fs.writeFileSync(
      path.join(sceneDir, "vh_cheat.dom.json"),
      JSON.stringify({
        domErrors: [],
        captionCorrupt: false,
        viewportOverflows: [],
        layoutOverlaps: [],
        actorCount: 3,
        movingActorCount: 3,
        articulatedPartChanges: 6,
        hasLivingMotion: true,
        usesWordSync: true,
        maxVisualStaticGapSec: 4.0,
        maxActorTravelPx: 28,
        narrativeStateTransitions: 0,
        staticLineupCheat: true,
      })
    );
    fs.writeFileSync(
      path.join(sceneDir, "vh_good.dom.json"),
      JSON.stringify({
        domErrors: [],
        captionCorrupt: false,
        viewportOverflows: [],
        layoutOverlaps: [],
        actorCount: 3,
        movingActorCount: 3,
        articulatedPartChanges: 6,
        hasLivingMotion: true,
        usesWordSync: true,
        maxVisualStaticGapSec: 4.0,
        maxActorTravelPx: 140,
        narrativeStateTransitions: 3,
        staticLineupCheat: false,
      })
    );
    fs.writeFileSync(
      path.join(buildsDir, "v1", "build.json"),
      JSON.stringify({
        revision: "v1",
        quality: "draft",
        builtAt: new Date().toISOString(),
        fallbacks: [],
        timeline: [
          { sceneId: "s-cheat", startSec: 0, endSec: 12.2, durationSec: 12.2, speechDurSec: 12.0, visualType: "motion-html", audioHash: "a1", visualHash: "vh_cheat" },
          { sceneId: "s-good", startSec: 12.2, endSec: 24.4, durationSec: 12.2, speechDurSec: 12.0, visualType: "motion-html", audioHash: "a1", visualHash: "vh_good" },
        ],
      })
    );
    const sb = {
      title: "Silent Reversibility Test",
      pacing: { enforce: true },
      scenes: [
        {
          id: "s-cheat",
          emotion: "warm",
          pauseAfterSec: 0.25,
          storyBeat: { intent: "problem", expectedMood: "warm", visualSubject: "word0 word1", keyTerms: ["word0"] },
          narration: `[warm] ${words}`,
          visual: { type: "motion-html", template: "custom", htmlSrc: "s-cheat.html", title: "word0 word1", motionCues: [{ id: "c1", keyword: "word0" }, { id: "c2", keyword: "word15" }] },
        },
        {
          id: "s-good",
          emotion: "warm",
          pauseAfterSec: 0.25,
          storyBeat: { intent: "solution", expectedMood: "warm", visualSubject: "word0 word1", keyTerms: ["word0"] },
          narration: `[warm] ${words}`,
          visual: { type: "motion-html", template: "custom", htmlSrc: "s-good.html", title: "word0 word1", motionCues: [{ id: "c1", keyword: "word0" }, { id: "c2", keyword: "word15" }] },
        },
      ],
    };

    const res = auditBuild({
      project: { id: "p-cheat", audioCacheDir: audioDir, sceneCacheDir: sceneDir, buildsDir, storyboard: sb },
      revision: "v1",
      skipVisualFrames: true,
    });
    const ids = new Set(res.checks.map((c) => c.id));
    assert.ok(ids.has("vis-paper-doll-cheat-s-cheat"), `Expected vis-paper-doll-cheat-s-cheat in ${JSON.stringify(res.checks)}`);
    assert.ok(!ids.has("vis-paper-doll-cheat-s-good"), `Did not expect vis-paper-doll-cheat-s-good`);
    assert.equal(res.summaryMetrics.staticLineupCheatCount, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("9:16 Shorts skip mandatory GitHub closing loop by default while 16:9 still enforces it", () => {
  const brand = {
    githubHandle: "alexbuilder",
    displayHandle: "@alexbuilder",
    repoUrl: "https://github.com/alexbuilder/pocket-demo",
    displayRepoUrl: "github.com/alexbuilder/pocket-demo",
    repoSlug: "alexbuilder/pocket-demo",
    enforceClosingLoop: true,
  };
  const shortSb = {
    title: "Glass Octopus Vanishes Underwater",
    format: "9:16",
    scenes: [
      {
        id: "s01-hook",
        emotion: "curious",
        narration: "This octopus turns almost invisible.",
        visual: { type: "veo-video", src: "clip-01.mp4" },
      },
      {
        id: "s02-loop",
        emotion: "curious",
        narration: "Only its glowing eyes stay visible, which is how",
        visual: { type: "veo-video", src: "clip-02.mp4" },
      },
    ],
  };
  const shortRep = auditStoryboard(shortSb, { brand });
  assert.equal(shortRep.checks.some((c) => c.category === "closing-loop"), false);

  const longSb = { ...shortSb, format: "16:9" };
  const longRep = auditStoryboard(longSb, { brand });
  assert.equal(longRep.checks.some((c) => c.id === "cta-github-spoken" && c.severity === "fail"), true);
});

test("auditBuild skips inter-speaker F0 drift on multi-voice casts while still catching same-speaker F0 drift", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-multivoice-"));
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  try {
    const projDir = path.join(tmp, "proj");
    const audioDir = path.join(projDir, "cache", "audio");
    const buildsDir = path.join(projDir, "builds");
    const b1 = path.join(buildsDir, "v1");
    fs.mkdirSync(audioDir, { recursive: true });
    fs.mkdirSync(b1, { recursive: true });

    // Distinct character voices: 215 Hz (female) -> 115 Hz (male) -> 215 Hz (same male expected, jumps!)
    writeToneWav(path.join(audioDir, "a1.wav"), { freqHz: 215, amp: 0.22, durationSec: 1.2 });
    writeToneWav(path.join(audioDir, "a2.wav"), { freqHz: 115, amp: 0.22, durationSec: 1.2 });
    writeToneWav(path.join(audioDir, "a3.wav"), { freqHz: 185, amp: 0.22, durationSec: 1.2 });

    const manifest = {
      revision: "v1",
      timeline: [
        { sceneId: "s1", visualType: "veo-video", startSec: 0, endSec: 1.2, durationSec: 1.2, speechDurSec: 1.2, audioHash: "a1", voiceMode: "kokoro", voiceId: "af_heart" },
        { sceneId: "s2", visualType: "veo-video", startSec: 1.2, endSec: 2.4, durationSec: 1.2, speechDurSec: 1.2, audioHash: "a2", voiceMode: "kokoro", voiceId: "bm_george" },
        { sceneId: "s3", visualType: "veo-video", startSec: 2.4, endSec: 3.6, durationSec: 1.2, speechDurSec: 1.2, audioHash: "a3", voiceMode: "kokoro", voiceId: "bm_george" },
      ],
    };
    fs.writeFileSync(path.join(b1, "build.json"), JSON.stringify(manifest, null, 2));
    // Create a valid >=1KB dummy video.mp4 (visual frames are skipped in this unit test)
    fs.writeFileSync(path.join(b1, "video.mp4"), Buffer.alloc(2048, 1));
    if (ffmpegBin) {
      spawnSync(ffmpegBin, ["-y", "-f", "lavfi", "-i", "color=c=#1e293b:s=320x180:d=3.6", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(b1, "video.mp4")], { stdio: "ignore" });
      if (!fs.existsSync(path.join(b1, "video.mp4")) || fs.statSync(path.join(b1, "video.mp4")).size < 1024) {
        fs.writeFileSync(path.join(b1, "video.mp4"), Buffer.alloc(2048, 1));
      }
    }
    const sb = {
      title: "Multi-Voice Cast Test",
      format: "16:9",
      closingLoop: { enabled: false },
      voiceLock: { enforce: true, anchorSeed: 42, maxF0DriftSt: 2.5, maxLoudnessDriftDb: 2.8, allowPitchShift: false },
      scenes: [
        { id: "s1", emotion: "calm", narration: "Marcy line one.", voice: { mode: "kokoro", voiceId: "af_heart" }, visual: { type: "veo-video", src: "c1.mp4" } },
        { id: "s2", emotion: "serious", narration: "Steward line two.", voice: { mode: "kokoro", voiceId: "bm_george" }, visual: { type: "veo-video", src: "c2.mp4" } },
        { id: "s3", emotion: "serious", narration: "Steward line three.", voice: { mode: "kokoro", voiceId: "bm_george" }, visual: { type: "veo-video", src: "c3.mp4" } },
      ],
    };
    const res = auditBuild({
      project: { id: "mv", audioCacheDir: audioDir, sceneCacheDir: path.join(projDir, "cache", "scenes"), buildsDir, storyboard: sb },
      revision: "v1",
      skipVisualFrames: true,
    });
    const ids = new Set(res.checks.map((c) => c.id));
    assert.equal(ids.has("audio-adj-f0-s2"), false, "Different voiceId (af_heart -> bm_george) must NOT trigger inter-speaker F0 drift");
    assert.equal(ids.has("audio-adj-f0-s3"), true, "Same voiceId (bm_george -> bm_george) jumping +8 st MUST still trigger F0 drift");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("auditBuild calibrates vis-motion-jitter for deliberate paper-craft cadence while still catching extreme strobe", () => {
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  if (!ffmpegBin) return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-paper-jitter-"));
  try {
    const projDir = path.join(tmp, "proj");
    const audioDir = path.join(projDir, "cache", "audio");
    const sceneDir = path.join(projDir, "cache", "scenes");
    const buildsDir = path.join(projDir, "builds");
    const b1 = path.join(buildsDir, "v1");
    fs.mkdirSync(audioDir, { recursive: true });
    fs.mkdirSync(sceneDir, { recursive: true });
    fs.mkdirSync(b1, { recursive: true });

    writeToneWav(path.join(audioDir, "a1.wav"), { freqHz: 140, amp: 0.22, durationSec: 3.0 });
    fs.writeFileSync(
      path.join(sceneDir, "vh1.dom.json"),
      JSON.stringify({ domErrors: [], craftSoul: { metrics: { cadenceFps: 15 } } })
    );

    // 1. Deliberate 15fps on-2s stepped motion (smooth directional slide held 2 frames @ 30fps) MUST pass cadence-aligned jitter audit
    const steppedVid = path.join(b1, "video.mp4");
    const r1 = spawnSync(
      ffmpegBin,
      [
        "-y",
        "-f", "lavfi", "-i", "color=c=#336688:s=320x320:r=30:d=3.0",
        "-f", "lavfi", "-i", "color=c=#f5e6c8:s=120x120:r=30:d=3.0",
        "-filter_complex", "[0:v][1:v]overlay=x='40+4*trunc(n/2)':y=100:eval=frame",
        "-c:v", "libx264", "-pix_fmt", "yuv420p",
        steppedVid,
      ],
      { stdio: "ignore" }
    );
    assert.equal(r1.status, 0);
    const manifest = {
      revision: "v1",
      quality: "final",
      builtAt: new Date().toISOString(),
      timeline: [
        { sceneId: "s1", visualType: "motion-html", startSec: 0, endSec: 3.0, durationSec: 3.0, speechDurSec: 3.0, audioHash: "a1", visualHash: "vh1", voiceMode: "kokoro", voiceId: "am_michael" },
      ],
    };
    fs.writeFileSync(path.join(b1, "thumbnail.png"), Buffer.alloc(16, 1));
    fs.writeFileSync(path.join(b1, "contact-sheet.png"), Buffer.alloc(16, 1));
    fs.writeFileSync(path.join(b1, "captions.srt"), "1\n00:00:00,000 --> 00:00:03,000\nPaper test line.\n");
    fs.writeFileSync(path.join(b1, "build.json"), JSON.stringify(manifest, null, 2));
    const sbPaper = {
      title: "Paper Cadence Test",
      format: "9:16",
      closingLoop: { enabled: false },
      styleLock: { theme: "paper-craft", visualFamily: "hybrid-local-paper" },
      scenes: [{ id: "s1", narration: "Paper test line.", visual: { type: "motion-html", htmlSrc: "s1.html" } }],
    };
    const paperRes = auditBuild({
      project: { id: "pc", audioCacheDir: audioDir, sceneCacheDir: sceneDir, buildsDir, storyboard: sbPaper },
      revision: "v1",
      ffmpegBin,
      skipVisualFrames: false,
    });
    assert.equal(
      paperRes.checks.some((c) => c.id === "vis-motion-jitter-s1" && c.severity === "fail"),
      false,
      `paper-craft cadence should not hard-fail vis-motion-jitter: ${JSON.stringify(paperRes.checks)}`
    );

    // 2. Extreme erratic strobe (4-frame white burst every 10 frames @ 30fps -> jitterRatio ~1.89, reversals >= 14) MUST still fail
    const r2 = spawnSync(
      ffmpegBin,
      [
        "-y",
        "-f", "lavfi", "-i", "color=c=#182028:s=320x320:r=30:d=3.0",
        "-f", "lavfi", "-i", "color=c=#ffffff:s=320x320:r=30:d=3.0",
        "-filter_complex", "[0:v][1:v]overlay=0:0:enable='lt(mod(n\\,10)\\,4)'",
        "-c:v", "libx264", "-pix_fmt", "yuv420p",
        steppedVid,
      ],
      { stdio: "ignore" }
    );
    assert.equal(r2.status, 0);
    const strobeRes = auditBuild({
      project: { id: "pc", audioCacheDir: audioDir, sceneCacheDir: sceneDir, buildsDir, storyboard: sbPaper },
      revision: "v1",
      ffmpegBin,
      skipVisualFrames: false,
    });
    assert.equal(
      strobeRes.checks.some((c) => c.id === "vis-motion-jitter-s1" && c.severity === "fail"),
      true,
      `extreme strobe MUST still fail vis-motion-jitter: ${JSON.stringify(strobeRes.checks)}`
    );

    // 3. Paper-craft with subharmonic tactile boil (7.5fps inside 15fps cadence) + dom.craft shot cuts passes mild boil while still catching extreme strobe
    fs.writeFileSync(
      path.join(sceneDir, "vh1.dom.json"),
      JSON.stringify({
        domErrors: [],
        craft: {
          cadence: { fps: 15 },
          boil: { fps: 7.5, strength: 0.42 },
          shots: [{ shotId: "cu", atSec: 1.4 }],
          hitStops: [],
        },
        craftSoul: { metrics: { cadenceFps: 15, boilFps: 7.5 } },
      })
    );
    const boilRes = auditBuild({
      project: { id: "pc", audioCacheDir: audioDir, sceneCacheDir: sceneDir, buildsDir, storyboard: sbPaper },
      revision: "v1",
      ffmpegBin,
      skipVisualFrames: false,
    });
    assert.equal(
      boilRes.checks.some((c) => c.id === "vis-motion-jitter-s1" && c.severity === "fail"),
      true,
      `extreme strobe with boil telemetry MUST still fail vis-motion-jitter: ${JSON.stringify(boilRes.checks)}`
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("auditStoryboard stem matching aligns morphological variants like survive <-> survivor", () => {
  const { auditStoryboard } = require("../lib/consistency-auditor");
  const res = auditStoryboard({
    title: "Lizard Survives",
    format: "9:16",
    closingLoop: { enabled: false },
    scenes: [
      {
        id: "s06-loop-payoff",
        chapter: "Loop Payoff",
        narration: "That's a huge price to survive—pretty neat trick, right? Watch.",
        visual: { type: "local-video", title: "Desert Survivor", src: "clip-06.mp4", keyframe: "kf-06.jpg" },
      },
    ],
  });
  assert.equal(
    res.checks.some((c) => c.id === "story-visual-s06-loop-payoff" && c.severity === "fail"),
    false,
    `Expected survive <-> survivor stem match to avoid story-visual hard fail: ${JSON.stringify(res.checks)}`
  );
});
