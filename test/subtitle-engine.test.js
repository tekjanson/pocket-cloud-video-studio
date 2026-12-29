"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  SUBTITLE_RULES,
  hexToAssColor,
  applyCaptionDisplayMap,
  chunkCaptionSegments,
  buildAssSubtitles,
  parseAssFile,
  auditSubtitleConfig,
  auditSubtitles,
} = require("../lib/subtitle-engine");
const { findBin } = require("../lib/voice-client");
const { inspectSampleWindow, runRandomQaSample } = require("../lib/qa-sampler");

test("chunkCaptionSegments breaks long clauses into balanced 2-4 word mobile cues preserving 100% of words", () => {
  const raw = [
    { start: 0.0, end: 3.76, text: "It locks an exoskeleton spring, snapping its club out" },
    { start: 3.76, end: 5.08, text: "at fifty miles per hour." },
    { start: 5.3, end: 7.9, text: "One two three four five" },
  ];
  const chunks = chunkCaptionSegments(raw, { format: "9:16", width: 1080, height: 1920 });
  assert.ok(chunks.length >= 4, `expected >=4 chunks, got ${chunks.length}`);

  let prevEnd = 0;
  for (const c of chunks) {
    assert.ok(c.start >= prevEnd - 0.001, `non-monotonic start ${c.start} < ${prevEnd}`);
    assert.ok(c.end > c.start, `invalid cue span ${c.start} -> ${c.end}`);
    const words = c.text.split(/\s+/).filter(Boolean);
    assert.ok(words.length <= 4, `cue "${c.text}" exceeded 4 words`);
    assert.ok(c.text.length <= 26, `cue "${c.text}" exceeded 26 chars (${c.text.length})`);
    prevEnd = c.end;
  }

  // Trailing 5-word segment rebalances 3 + 2 instead of leaving a 1-word orphan
  const tailChunks = chunks.filter((c) => c.start >= 5.29);
  assert.equal(tailChunks.length, 2);
  assert.equal(tailChunks[0].text, "One two three");
  assert.equal(tailChunks[1].text, "four five");

  const inWords = raw.map((r) => r.text).join(" ").trim().split(/\s+/);
  const outWords = chunks.map((c) => c.text).join(" ").trim().split(/\s+/);
  assert.deepEqual(outWords, inWords);
});

test("buildAssSubtitles sets exact PlayRes, BorderStyle=1, safe margins, and active-word highlights", () => {
  const chunks = [
    { start: 0.0, end: 1.4, text: "See those eyes?" },
    { start: 1.5, end: 3.1, text: "Water starts boiling!" },
  ];
  const ass = buildAssSubtitles(chunks, {
    prechunked: true,
    format: "9:16",
    width: 1080,
    height: 1920,
    style: "bottom",
    accent: "#fbbf24",
  });
  const parsed = parseAssFile(ass);
  assert.equal(parsed.playResX, 1080);
  assert.equal(parsed.playResY, 1920);
  assert.equal(parsed.wrapStyle, 2);
  assert.equal(parsed.styles.length, 1);

  const st = parsed.styles[0];
  assert.equal(st.borderStyle, 1);
  assert.equal(st.fontName, "Noto Sans");
  assert.ok(
    st.fontSize >= 1920 * SUBTITLE_RULES["9:16"].minFontSizeRatio &&
      st.fontSize <= 1920 * SUBTITLE_RULES["9:16"].maxFontSizeRatio,
    `fontSize=${st.fontSize} out of range`
  );
  assert.ok(st.marginV >= 1920 * 0.2 && st.marginV <= 1920 * 0.3, `marginV=${st.marginV}`);
  assert.equal(hexToAssColor("#fbbf24"), "&H0024BFFB");
  assert.equal(parsed.dialogues.length, 6);
  assert.ok(parsed.dialogues.some((d) => d.rawText.includes("{\\c&H0024BFFB&}")));
  assert.equal(parsed.dialogues[0].plainText, "See those eyes?");

  // Glass pill style uses translucent BackColour (alpha >= 0x55)
  const glassAss = buildAssSubtitles(chunks, {
    prechunked: true,
    format: "9:16",
    width: 1080,
    height: 1920,
    style: "glass-pill",
  });
  const glassParsed = parseAssFile(glassAss);
  assert.equal(glassParsed.styles[0].borderStyle, 3);
  assert.equal(glassParsed.styles[0].backColour, "&H9A080D16");
});

test("auditSubtitleConfig and auditSubtitles pass clean builds and catch all 7 failure modes", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-sub-audit-"));
  const cleanSb = {
    format: "9:16",
    captions: { burnIn: true, style: "shorts-pop" },
  };
  assert.equal(auditSubtitleConfig(cleanSb).length, 0);
  assert.ok(
    auditSubtitleConfig({ format: "9:16", captions: { burnIn: true, fontSize: 160 } }).some(
      (c) => c.id === "sub-font-blown-out" && c.severity === "fail"
    )
  );

  const chunks = [
    { start: 0.0, end: 1.4, text: "See spinning eyes?" },
    { start: 1.4, end: 3.1, text: "Water boils fast." },
  ];
  fs.writeFileSync(
    path.join(tmp, "captions.srt"),
    chunks.map((c, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i + 1},000\n${c.text}\n`).join("\n"),
    "utf8"
  );
  const validAss = buildAssSubtitles(chunks, { prechunked: true, format: "9:16", width: 1080, height: 1920 });
  fs.writeFileSync(path.join(tmp, "captions.ass"), validAss, "utf8");

  const okRes = auditSubtitles({ buildDir: tmp, storyboard: cleanSb, width: 1080, height: 1920, format: "9:16" });
  assert.equal(okRes.passed, true, JSON.stringify(okRes.checks));

  // 1. sub-missing-ass
  const noAssDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-sub-noass-"));
  const miss = auditSubtitles({ buildDir: noAssDir, storyboard: cleanSb, width: 1080, height: 1920, format: "9:16" });
  assert.equal(miss.checks[0].id, "sub-missing-ass");

  // 2. sub-playres-mismatch
  fs.writeFileSync(path.join(tmp, "captions.ass"), validAss.replace("PlayResX: 1080", "PlayResX: 384").replace("PlayResY: 1920", "PlayResY: 288"));
  let bad = auditSubtitles({ buildDir: tmp, storyboard: cleanSb, width: 1080, height: 1920, format: "9:16" });
  assert.ok(bad.checks.some((c) => c.id === "sub-playres-mismatch"));

  // 3. sub-font-blown-out
  fs.writeFileSync(path.join(tmp, "captions.ass"), validAss.replace(/^(Style: Default,[^,]+,)\d+,/m, "$1145,"));
  bad = auditSubtitles({ buildDir: tmp, storyboard: cleanSb, width: 1080, height: 1920, format: "9:16" });
  assert.ok(bad.checks.some((c) => c.id === "sub-font-blown-out"));

  // 4. sub-opaque-black-box
  fs.writeFileSync(
    path.join(tmp, "captions.ass"),
    validAss
      .replace("&H88000000", "&H00000000")
      .replace(/^(Style: Default,[^,]+,\d+,[^,]+,[^,]+,[^,]+,[^,]+,-?\d+,-?\d+,-?\d+,-?\d+,\d+,\d+,\d+,\d+,)1,/m, "$13,")
  );
  bad = auditSubtitles({ buildDir: tmp, storyboard: cleanSb, width: 1080, height: 1920, format: "9:16" });
  assert.ok(bad.checks.some((c) => c.id === "sub-opaque-black-box"));

  // 5. sub-cue-overflow
  const hugeAss = validAss.replace(
    /Dialogue:.*$/m,
    "Dialogue: 0,0:00:00.00,0:00:01.40,Default,,0,0,0,,This enormously long subtitle cue definitely wraps across way too many lines on mobile"
  );
  fs.writeFileSync(path.join(tmp, "captions.ass"), hugeAss);
  bad = auditSubtitles({ buildDir: tmp, storyboard: cleanSb, width: 1080, height: 1920, format: "9:16" });
  assert.ok(bad.checks.some((c) => c.id === "sub-cue-overflow"));

  // 6. sub-safe-zone
  fs.writeFileSync(path.join(tmp, "captions.ass"), validAss.replace(/,\d+,\d+,\d+,1$/m, ",10,10,20,1"));
  bad = auditSubtitles({ buildDir: tmp, storyboard: cleanSb, width: 1080, height: 1920, format: "9:16" });
  assert.ok(bad.checks.some((c) => c.id === "sub-safe-zone"));

  // 7. sub-word-coverage
  fs.writeFileSync(
    path.join(tmp, "captions.srt"),
    "1\n00:00:00,000 --> 00:00:03,000\nCompletely different spoken transcript words missing everywhere.\n"
  );
  fs.writeFileSync(path.join(tmp, "captions.ass"), validAss);
  bad = auditSubtitles({ buildDir: tmp, storyboard: cleanSb, width: 1080, height: 1920, format: "9:16" });
  assert.ok(bad.checks.some((c) => c.id === "sub-word-coverage"));

  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(noAssDir, { recursive: true, force: true });
});

test("real 1080x1920 FFmpeg burn-in: new ASS passes QA while legacy force_style BorderStyle=3 triggers blowout", () => {
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-sub-ff-"));
  const baseMp4 = path.join(tmp, "base.mp4");
  const legacyMp4 = path.join(tmp, "legacy.mp4");
  const goodMp4 = path.join(tmp, "good.mp4");
  const srtPath = path.join(tmp, "captions.srt");
  const assPath = path.join(tmp, "captions.ass");

  // Create a teal-blue 2s 1080x1920 clip + silent audio
  let p = spawnSync(ffmpegBin, [
    "-y",
    "-f", "lavfi", "-i", "color=c=#1e5670:s=1080x1920:d=2:r=30",
    "-f", "lavfi", "-i", "sine=frequency=220:duration=2",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    baseMp4,
  ], { encoding: "utf8" });
  assert.equal(p.status, 0, p.stderr);

  const rawCues = [
    { start: 0.0, end: 2.0, text: "It locks an exoskeleton spring, snapping its club out hard." },
  ];
  fs.writeFileSync(srtPath, "1\n00:00:00,000 --> 00:00:02,000\nIt locks an exoskeleton spring, snapping its club out hard.\n", "utf8");
  const assText = buildAssSubtitles(rawCues, { format: "9:16", width: 1080, height: 1920, style: "shorts-pop" });
  fs.writeFileSync(assPath, assText, "utf8");

  const escSrt = srtPath.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
  const escAss = assPath.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");

  // Legacy broken burn-in (raw .srt + FontSize=22 BorderStyle=3 on 1080x1920 -> 147px black brick)
  p = spawnSync(ffmpegBin, [
    "-y", "-i", baseMp4,
    "-vf", `subtitles='${escSrt}':force_style='FontSize=22,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=3,Outline=1,MarginV=36'`,
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "copy",
    legacyMp4,
  ], { encoding: "utf8" });
  assert.equal(p.status, 0, p.stderr);

  const legacyWin = inspectSampleWindow({
    videoPath: legacyMp4,
    sample: { id: "s1", timestampSec: 1.0, sceneId: "s1", sceneOffsetSec: 1.0, speechDurSec: 2.0 },
    durationSec: 2.0,
    ffmpegBin,
  });
  assert.ok(
    legacyWin.lowerBlackBoxRatio >= 0.08,
    `Expected legacy blowout lowerBlackBoxRatio >= 0.08, got ${legacyWin.lowerBlackBoxRatio}`
  );

  // New PlayRes-locked ASS burn-in
  p = spawnSync(ffmpegBin, [
    "-y", "-i", baseMp4,
    "-vf", `ass='${escAss}'`,
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "copy",
    goodMp4,
  ], { encoding: "utf8" });
  assert.equal(p.status, 0, p.stderr);

  const buildGoodDir = path.join(tmp, "proj", "builds", "v1");
  fs.mkdirSync(buildGoodDir, { recursive: true });
  fs.copyFileSync(goodMp4, path.join(buildGoodDir, "video.mp4"));
  fs.copyFileSync(srtPath, path.join(buildGoodDir, "captions.srt"));
  fs.copyFileSync(assPath, path.join(buildGoodDir, "captions.ass"));
  fs.writeFileSync(
    path.join(buildGoodDir, "build.json"),
    JSON.stringify({
      revision: "v1",
      quality: "final",
      width: 1080,
      height: 1920,
      durationSec: 2.0,
      timeline: [{ sceneId: "s1", startSec: 0, endSec: 2.0, durationSec: 2.0, speechDurSec: 2.0 }],
    })
  );

  const qaGood = runRandomQaSample({
    project: {
      id: "sub-test",
      buildsDir: path.join(tmp, "proj", "builds"),
      latestBuild: { revision: "v1" },
      storyboard: { format: "9:16", captions: { burnIn: true, style: "shorts-pop" }, scenes: [] },
    },
    revision: "v1",
    sampleCount: 3,
    extractFrames: false,
    ffmpegBin,
  });
  assert.ok(
    !qaGood.findings.some((f) => f.checkId === "qa-subtitle-black-box-blowout"),
    `Unexpected blowout finding on crisp ASS build: ${JSON.stringify(qaGood.findings)}`
  );
  const qaWin = inspectSampleWindow({
    videoPath: goodMp4,
    sample: { id: "s1", timestampSec: 1.0, sceneId: "s1", sceneOffsetSec: 1.0, speechDurSec: 2.0 },
    durationSec: 2.0,
    ffmpegBin,
  });
  assert.ok(
    qaWin.lowerBlackBoxRatio < 0.02,
    `Expected crisp ASS lowerBlackBoxRatio < 0.02, got ${qaWin.lowerBlackBoxRatio}`
  );

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("subtitle craft upgrades: displayMap replaces phonetic handles, merges 1-word orphans, highlights 1-word cues, and scales marginVRatio", () => {
  assert.equal(
    applyCaptionDisplayMap("Subscribe, and find tech janson on GitHub.", { "tech janson": "@example" }),
    "Subscribe, and find @example on GitHub."
  );

  // Cross-segment 1-word orphan ("huge") merges forward cleanly into "huge flat fins."
  const raw = [
    { start: 0.0, end: 2.14, text: "Down at two thousand feet, it" },
    { start: 2.14, end: 4.28, text: "hovers almost motionless using huge" },
    { start: 4.28, end: 4.88, text: "flat fins." },
    { start: 5.0, end: 7.5, text: "and find tech janson on GitHub." },
  ];
  const chunks = chunkCaptionSegments(raw, {
    format: "9:16",
    width: 720,
    height: 1280,
    maxWordsPerCue: 3,
    maxCharsPerCue: 20,
    displayMap: { "tech janson": "@example" },
  });
  assert.ok(!chunks.some((c) => c.text.trim() === "huge"), `Expected 'huge' orphan to merge forward: ${JSON.stringify(chunks)}`);
  assert.ok(chunks.some((c) => c.text === "huge flat fins."), `Expected 'huge flat fins.' cue: ${JSON.stringify(chunks)}`);
  assert.ok(chunks.some((c) => c.text.includes("@example")), `Expected @example in cues: ${JSON.stringify(chunks)}`);
  assert.ok(!chunks.some((c) => /tech janson/i.test(c.text)));

  // Single-word cue keeps active-word highlight + marginVRatio scales cleanly across 720p/1080p
  const ass720 = buildAssSubtitles([{ start: 0, end: 0.8, text: "Whoa!" }], {
    prechunked: true,
    format: "9:16",
    width: 720,
    height: 1280,
    style: "shorts-pop",
    accent: "#34d399",
    marginVRatio: 0.21,
  });
  const parsed720 = parseAssFile(ass720);
  assert.equal(parsed720.styles[0].marginV, Math.round(1280 * 0.21));
  assert.ok(parsed720.dialogues[0].rawText.includes("{\\c&H0099D334&}Whoa!{\\r}"));

  const ass1080 = buildAssSubtitles([{ start: 0, end: 0.8, text: "Whoa!" }], {
    prechunked: true,
    format: "9:16",
    width: 1080,
    height: 1920,
    style: "shorts-pop",
    marginVRatio: 0.21,
  });
  assert.equal(parseAssFile(ass1080).styles[0].marginV, Math.round(1920 * 0.21));
});

test("subtitle cross-segment displayMap stitching, clause rebalancing, fontSizeRatio, and voice leading-click strip", () => {
  // Multi-word displayMap key split across Whisper segment boundary ("...find tech" | "janson on GitHub.")
  const splitHandle = [
    { start: 0.0, end: 4.07, text: "Subscribe, comment your next slop idea, and find tech" },
    { start: 4.07, end: 5.11, text: "janson on GitHub." },
  ];
  const stitched = chunkCaptionSegments(splitHandle, {
    format: "9:16",
    width: 720,
    height: 1280,
    maxWordsPerCue: 3,
    maxCharsPerCue: 21,
    displayMap: { "tech janson": "@example" },
  });
  assert.ok(stitched.some((c) => c.text.includes("@example")), `Expected stitched @example: ${JSON.stringify(stitched)}`);
  assert.ok(!stitched.some((c) => /\btech\b|\bjanson\b/i.test(c.text)), `Unexpected split phonetic handle: ${JSON.stringify(stitched)}`);

  // Post-comma trailing single connector word rebalances cleanly into next segment ("...feet, it" | "hovers...")
  const splitClause = [
    { start: 0.0, end: 2.14, text: "Down at two thousand feet, it" },
    { start: 2.14, end: 4.28, text: "hovers almost motionless." },
  ];
  const clauseCues = chunkCaptionSegments(splitClause, {
    format: "9:16",
    width: 720,
    height: 1280,
    maxWordsPerCue: 3,
    maxCharsPerCue: 20,
  });
  assert.ok(!clauseCues.some((c) => /feet,\s+it$/i.test(c.text)), `Expected 'it' pulled to next cue: ${JSON.stringify(clauseCues)}`);

  // buildAssSubtitles forwards displayMap when prechunked=false and scales fontSizeRatio cleanly
  const assAuto = buildAssSubtitles(splitHandle, {
    format: "9:16",
    width: 720,
    height: 1280,
    style: "shorts-pop",
    fontSizeRatio: 0.046,
    displayMap: { "tech janson": "@example" },
  });
  const parsedAuto = parseAssFile(assAuto);
  assert.equal(parsedAuto.styles[0].fontSize, Math.round(1280 * 0.046));
  assert.ok(parsedAuto.dialogues.some((d) => d.plainText.includes("@example")));

  // Voice leading-click artifact stripping removes short 50ms low-energy click + 280ms silence before speech
  const { createVoiceClient } = require("../lib/voice-client");
  const vc = createVoiceClient();
  const sr = 24000;
  const totalSamples = sr * 2;
  const pcm = Buffer.alloc(44 + totalSamples * 2);
  pcm.write("RIFF", 0);
  pcm.writeUInt32LE(36 + totalSamples * 2, 4);
  pcm.write("WAVEfmt ", 8);
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(sr, 24);
  pcm.writeUInt32LE(sr * 2, 28);
  pcm.writeUInt16LE(2, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write("data", 36);
  pcm.writeUInt32LE(totalSamples * 2, 40);
  // 0..50ms: -38dB click; 50..350ms: silence; 350..2000ms: -16dB speech tone
  for (let i = 0; i < totalSamples; i++) {
    let amp = 0;
    if (i < sr * 0.05) amp = 0.018 * Math.sin((2 * Math.PI * 600 * i) / sr);
    else if (i >= sr * 0.35) amp = 0.22 * Math.sin((2 * Math.PI * 180 * i) / sr);
    pcm.writeInt16LE(Math.round(amp * 32767), 44 + i * 2);
  }
  const cleaned = vc.stripLeadingClickArtifact(pcm);
  assert.ok(cleaned.length < pcm.length - sr * 0.2 * 2, `Expected leading click+gap stripped (${cleaned.length} vs ${pcm.length})`);
});

test("9:16 shorts-pop defaults are enlarged & HUD-safe and buildVideoClipFilterPlan adds punchCut", () => {
  const assDefault = buildAssSubtitles(
    [{ start: 0, end: 1.5, text: "Hidden glass eyes" }],
    { format: "9:16", width: 1080, height: 1920, style: "shorts-pop" }
  );
  const parsed = parseAssFile(assDefault);
  assert.equal(parsed.styles[0].fontSize, Math.round(1920 * 0.056));
  assert.equal(parsed.styles[0].marginV, Math.round(1920 * 0.30));

  const { createSceneRenderer } = require("../lib/scene-renderers");
  const sr = createSceneRenderer({});
  const plan = sr.buildVideoClipFilterPlan({
    visual: { type: "veo-video", src: "clip-01.mp4" },
    rawDur: 4.5,
    durationSec: 4.5,
    width: 1080,
    height: 1920,
    fps: 24,
  });
  assert.equal(plan.hasPunchCut, true);
  assert.ok(plan.filterChain.includes("zoompan=z='if(gte(on,"));

  const planDisabled = sr.buildVideoClipFilterPlan({
    visual: { type: "veo-video", src: "clip-01.mp4", punchCut: false },
    rawDur: 4.5,
    durationSec: 4.5,
    width: 1080,
    height: 1920,
    fps: 24,
  });
  assert.equal(planDisabled.hasPunchCut, false);
});
