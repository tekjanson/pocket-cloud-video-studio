"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { scoreVoiceTake } = require("../lib/consistency-auditor");
const {
  findBin,
  timeStretchWav,
  getVoicePacingPrior,
  recordVoicePacingPrior,
  probeWavDurationSec,
} = require("../lib/voice-client");
const {
  PACING_CONTRACT,
  countSpokenWords,
  computePacingBudget,
  solveClosedLoopAudioPlan,
} = require("../lib/pipeline-invariants");

function makeSyntheticToneWav(outPath, durationSec, ffmpegBin) {
  const res = spawnSync(
    ffmpegBin,
    [
      "-y",
      "-f", "lavfi",
      "-i", `sine=frequency=195:duration=${durationSec.toFixed(3)}`,
      "-af", "volume=0.35,tremolo=f=4.5:d=0.6",
      "-ac", "1",
      "-ar", "24000",
      "-c:a", "pcm_s16le",
      outPath,
    ],
    { stdio: "pipe", timeout: 15000 }
  );
  assert.equal(res.status, 0, `ffmpeg failed: ${res.stderr}`);
  return fs.readFileSync(outPath);
}

test("scoreVoiceTake rejects out-of-band WPM takes when pacing is enabled", () => {
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-score-wpm-"));
  try {
    const fastWav = path.join(tmp, "fast.wav");
    makeSyntheticToneWav(fastWav, 3.225, ffmpegBin);
    const hookText = "This ocean fish gets bitten in half and somehow still wins at evolution";
    assert.equal(countSpokenWords(hookText), 13);

    const outOfBand = scoreVoiceTake({
      wavPath: fastWav,
      cleanText: hookText,
      usedWhisper: false,
      pacing: { enforce: true, wpmWarnLow: 130, wpmWarnHigh: 175 },
    });
    assert.equal(outOfBand.wpmOutOfBand, true);
    assert.equal(outOfBand.acceptable, false);
    assert.ok(outOfBand.wpm > 230, `Expected rushed WPM > 230, got ${outOfBand.wpm}`);

    const goodWav = path.join(tmp, "good.wav");
    makeSyntheticToneWav(goodWav, 5.15, ffmpegBin);
    const inBand = scoreVoiceTake({
      wavPath: goodWav,
      cleanText: hookText,
      usedWhisper: false,
      pacing: { enforce: true, wpmWarnLow: 130, wpmWarnHigh: 175 },
    });
    assert.equal(inBand.wpmOutOfBand, false);
    assert.ok(inBand.wpm >= 140 && inBand.wpm <= 165, `Expected in-band WPM, got ${inBand.wpm}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("solveClosedLoopAudioPlan and timeStretchWav converge fast takes into [136, 170] WPM", () => {
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-atempo-"));
  try {
    // 1. Extreme 242 WPM hook triggers Tier B pause_and_atempo with bounded breath pause < 0.40s
    const extremeText = "This giant clumsy fish gets chewed on constantly, yet outlives almost every predator.";
    const extremePlan = solveClosedLoopAudioPlan({
      wordCount: countSpokenWords(extremeText),
      measuredDurSec: 3.225,
      rawNarration: extremeText,
    });
    assert.equal(extremePlan.action, "pause_and_atempo");
    assert.ok(extremePlan.insertPauseSec >= PACING_CONTRACT.minBreathPauseSec);
    assert.ok(extremePlan.insertPauseSec <= PACING_CONTRACT.maxProsodicPauseSec);
    assert.ok(extremePlan.splitCharIndex > 0);
    assert.ok(extremePlan.atempoFactor >= 0.82 && extremePlan.atempoFactor <= 1.0);
    assert.ok(extremePlan.predictedWpm < 190, `Extreme 242 WPM take should drop well below 200 fail cap, got ${extremePlan.predictedWpm}`);

    // 1b. Observed v4 201 WPM hook (3.877s) lands squarely inside [136, 170] via Tier B
    const v4Plan = solveClosedLoopAudioPlan({
      wordCount: countSpokenWords(extremeText),
      measuredDurSec: 3.877,
      rawNarration: extremeText,
    });
    assert.equal(v4Plan.action, "pause_and_atempo");
    assert.ok(v4Plan.predictedWpm >= 136 && v4Plan.predictedWpm <= 170, `v4 predicted WPM out of band: ${v4Plan.predictedWpm}`);

    // 2. Moderate 178 WPM take converges via pure WSOLA timeStretchWav
    const modText = "These deep ocean creatures drift silently through cold dark water for decades at a time";
    const wc = countSpokenWords(modText);
    const modDur = (60 * wc) / 178;
    const modWavPath = path.join(tmp, "mod.wav");
    const modWavBuf = makeSyntheticToneWav(modWavPath, modDur, ffmpegBin);
    const modPlan = solveClosedLoopAudioPlan({ wordCount: wc, measuredDurSec: modDur, rawNarration: modText });
    assert.equal(modPlan.action, "atempo");
    const stretchedBuf = timeStretchWav(modWavBuf, modPlan.atempoFactor, { ffmpegBin });
    const outPath = path.join(tmp, "mod-stretched.wav");
    fs.writeFileSync(outPath, stretchedBuf);
    const finalDur = probeWavDurationSec(outPath);
    const finalWpm = (60 * wc) / finalDur;
    assert.ok(finalWpm >= 136 && finalWpm <= 170, `Stretched WPM=${finalWpm.toFixed(1)} not in [136, 170]`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("voice pacing EMA priors persist and inform computePacingBudget", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-priors-"));
  const priorsPath = path.join(tmp, "voice-pacing-priors.json");
  try {
    assert.equal(getVoicePacingPrior({ voiceId: "narrator", engine: "chatterbox", clauseBucket: "single" }, priorsPath), null);
    recordVoicePacingPrior({ voiceId: "narrator", engine: "chatterbox", clauseBucket: "single", measuredWpm: 210, speed: 0.96 }, priorsPath);
    const p1 = getVoicePacingPrior({ voiceId: "narrator", engine: "chatterbox", clauseBucket: "single" }, priorsPath);
    assert.equal(p1.wpm, 210);
    assert.equal(p1.samples, 1);

    recordVoicePacingPrior({ voiceId: "narrator", engine: "chatterbox", clauseBucket: "single", measuredWpm: 170, speed: 0.9 }, priorsPath);
    const p2 = getVoicePacingPrior({ voiceId: "narrator", engine: "chatterbox", clauseBucket: "single" }, priorsPath);
    assert.equal(p2.samples, 2);
    assert.equal(p2.wpm, 200); // EMA: 210*0.75 + 170*0.25 = 200

    const budget = computePacingBudget("One quick hook sentence with eleven total words right here today", {}, p2);
    assert.ok(budget.recommendedSpeed < 0.85, `Expected slower recommended speed for fast prior, got ${budget.recommendedSpeed}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
