"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { enforceVoiceLock, parseVoiceScript } = require("../lib/voice-markup");
const { auditStoryboard, analyzeWavSignals, auditBuild } = require("../lib/consistency-auditor");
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
