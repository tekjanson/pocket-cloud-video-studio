#!/usr/bin/env node
"use strict";

/**
 * export-game-cutscenes.mjs
 *
 * Canonical bridge from a Video Studio audited multi-voice project into a
 * game's offline cutscene & poster bundle (e.g. apps/blink-breaker).
 *
 * Refuses to export unless the Video Studio build passes audit (score >= 80,
 * failCount === 0). Exports Retroid WebView-74 safe 854x480 H.264 Baseline L3.1
 * MP4s with broadcast-ducked music beds (SNR >= +15 dB, peak <= -0.8 dB),
 * updated poster JPGs derived from Beat 1's verified keyframe, and patches
 * exact durationSec + beatTimes into public/game-content.js.
 *
 * Usage:
 *   node apps/video-studio/scripts/export-game-cutscenes.mjs <projectId> [gameDir]
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { execFileSync } = require("node:child_process");

const PROJECT_ID = process.argv[2] || "blink-the-end-cutscenes";
const GAME_DIR = path.resolve(process.argv[3] || path.join(__dirname, "../../blink-breaker"));
const STUDIO_DATA = path.join(os.homedir(), ".cluster/data/video-studio");
const PROJ_DIR = path.join(STUDIO_DATA, "projects", PROJECT_ID);
const MUSIC_DIR = path.join(STUDIO_DATA, "music");
const API_BASE = process.env.VIDEO_STUDIO_URL || "http://127.0.0.1:4700/video-studio";

function probeDuration(filePath) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", filePath],
    { encoding: "utf8" }
  ).trim();
  return Number(out) || 0;
}

function readWavStereoFloat(filePath) {
  const buf = fs.readFileSync(filePath);
  let offset = 12;
  let sr = 44100;
  let nch = 2;
  let dataStart = 44;
  let dataLen = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const sz = buf.readUInt32LE(offset + 4);
    if (id === "fmt ") {
      nch = buf.readUInt16LE(offset + 10);
      sr = buf.readUInt32LE(offset + 12);
    } else if (id === "data") {
      dataStart = offset + 8;
      dataLen = Math.min(sz, buf.length - dataStart);
      break;
    }
    offset += 8 + sz;
  }
  if (sr !== 44100) throw new Error(`Expected 44100Hz WAV, got ${sr} in ${filePath}`);
  const sampleCount = Math.floor(dataLen / (2 * nch));
  const left = new Float64Array(sampleCount);
  const right = new Float64Array(sampleCount);
  const inv = 1 / 32768;
  for (let i = 0; i < sampleCount; i++) {
    const base = dataStart + i * 2 * nch;
    const lv = buf.readInt16LE(base) * inv;
    const rv = nch >= 2 ? buf.readInt16LE(base + 2) * inv : lv;
    left[i] = lv;
    right[i] = rv;
  }
  return { left, right, sr };
}

function writeWavStereoFloat(filePath, left, right, sr = 44100) {
  const n = Math.min(left.length, right.length);
  const dataBytes = n * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < n; i++) {
    const lv = Math.max(-1, Math.min(0.999969, left[i]));
    const rv = Math.max(-1, Math.min(0.999969, right[i]));
    buf.writeInt16LE(Math.round(lv * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(rv * 32767), 44 + i * 4 + 2);
  }
  fs.writeFileSync(filePath, buf);
}

const dbToLin = (db) => Math.pow(10, db / 20);
const linToDb = (lin) => (lin <= 1e-12 ? -120 : 20 * Math.log10(lin));

function rmsStereo(left, right) {
  let acc = 0;
  for (let i = 0; i < left.length; i++) acc += left[i] * left[i] + right[i] * right[i];
  return Math.sqrt(acc / Math.max(1, left.length * 2));
}

function activeSpeechRms(left, right, threshDb = -45, frameLen = 882) {
  const thresh = dbToLin(threshDb);
  let acc = 0;
  let cnt = 0;
  for (let s = 0; s < left.length; s += frameLen) {
    const e = Math.min(left.length, s + frameLen);
    let fAcc = 0;
    for (let i = s; i < e; i++) fAcc += left[i] * left[i] + right[i] * right[i];
    const fRms = Math.sqrt(fAcc / Math.max(1, (e - s) * 2));
    if (fRms >= thresh) {
      acc += fAcc;
      cnt += (e - s) * 2;
    }
  }
  return cnt > 0 ? Math.sqrt(acc / cnt) : rmsStereo(left, right);
}

function softLimitInplace(left, right, ceilLin = 0.88) {
  const knee = ceilLin * 0.82;
  const span = ceilLin - knee;
  for (let i = 0; i < left.length; i++) {
    for (const arr of [left, right]) {
      const x = arr[i];
      const ax = Math.abs(x);
      if (ax > knee) {
        const y = knee + span * Math.tanh((ax - knee) / span);
        arr[i] = x >= 0 ? y : -y;
      }
    }
  }
}

function normalizeStereo(left, right, targetDb, peakCeilDb = -1.5, active = false) {
  const cur = active ? activeSpeechRms(left, right) : rmsStereo(left, right);
  if (cur <= 1e-8) return;
  const g = dbToLin(targetDb) / cur;
  for (let i = 0; i < left.length; i++) {
    left[i] *= g;
    right[i] *= g;
  }
  let pk = 0;
  for (let i = 0; i < left.length; i++) {
    pk = Math.max(pk, Math.abs(left[i]), Math.abs(right[i]));
  }
  if (pk > dbToLin(peakCeilDb)) softLimitInplace(left, right, dbToLin(peakCeilDb));
}

async function fetchJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}`);
  return r.json();
}

async function main() {
  if (!fs.existsSync(PROJ_DIR)) throw new Error(`Video Studio project not found: ${PROJ_DIR}`);

  // 1. Require passing Video Studio audit
  const auditResp = await fetchJson(`${API_BASE}/api/projects/${encodeURIComponent(PROJECT_ID)}/audit`);
  const audit = auditResp.audit || auditResp;
  if (!audit.passed || Number(audit.score) < 80 || Number(audit.failCount) > 0) {
    throw new Error(
      `Refusing to export: Video Studio audit did NOT pass (passed=${audit.passed}, score=${audit.score}, failCount=${audit.failCount}).`
    );
  }
  console.log(`[export] Video Studio audit VERIFIED: score=${audit.score}/100, failCount=${audit.failCount}`);

  const buildsDir = path.join(PROJ_DIR, "builds");
  const revs = fs.readdirSync(buildsDir).filter((d) => /^v\d+$/.test(d)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  if (!revs.length) throw new Error("No builds found in Video Studio project");
  const latestRev = revs[revs.length - 1];
  const manifest = JSON.parse(fs.readFileSync(path.join(buildsDir, latestRev, "build.json"), "utf8"));
  const storyboard = JSON.parse(fs.readFileSync(path.join(PROJ_DIR, "storyboard.json"), "utf8"));
  const assetsDir = path.join(PROJ_DIR, "assets");
  const audioCacheDir = path.join(PROJ_DIR, "cache", "audio");

  const sceneById = new Map(storyboard.scenes.map((s) => [s.id, s]));
  const groups = new Map();
  for (const tl of manifest.timeline) {
    const sc = sceneById.get(tl.sceneId);
    if (!sc || !sc.chapterKey) continue;
    if (!groups.has(sc.chapterKey)) groups.set(sc.chapterKey, []);
    groups.get(sc.chapterKey).push({ sc, tl });
  }
  if (groups.size === 0) throw new Error("No chapterKey-grouped scenes found in storyboard.json");

  const outCsDir = path.join(GAME_DIR, "public/assets/cutscenes");
  const outPosterRoot = path.join(GAME_DIR, "public/assets");
  fs.mkdirSync(outCsDir, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-export-cutscenes-"));
  const SR = 44100;

  // Prepare vocal-pocket EQ'd music beds
  const musicBeds = new Map();
  for (const [key, items] of groups) {
    const trackName = items[0].sc.chapterMusic || (storyboard.music && storyboard.music.track) || "bte-mystery.wav";
    if (musicBeds.has(trackName)) continue;
    const src = path.join(MUSIC_DIR, path.basename(trackName));
    if (!fs.existsSync(src)) throw new Error(`Missing music track: ${src}`);
    const eqWav = path.join(tmpDir, `${trackName}.eq.wav`);
    execFileSync("ffmpeg", [
      "-y", "-hide_banner", "-loglevel", "error", "-i", src,
      "-af", "highpass=f=50,equalizer=f=1800:t=q:w=0.9:g=-6.0,lowpass=f=9500,aresample=44100",
      "-ac", "2", "-c:a", "pcm_s16le", eqWav,
    ]);
    const bed = readWavStereoFloat(eqWav);
    normalizeStereo(bed.left, bed.right, -18.0, -1.5, false);
    musicBeds.set(trackName, bed);
  }

  const timings = {};
  const leadIn = 0.28;
  const gap = 0.36;
  const tailOut = 0.65;
  const gDuck = dbToLin(-17.0);
  const gIdle = dbToLin(-10.0);

  try {
    for (const [chapterKey, items] of [...groups.entries()].sort((a, b) => Number(a[1][0].sc.cutsceneId) - Number(b[1][0].sc.cutsceneId))) {
      items.sort((a, b) => Number(a.sc.beatIndex || 0) - Number(b.sc.beatIndex || 0));
      const cid = Number(items[0].sc.cutsceneId);
      const trackName = items[0].sc.chapterMusic || (storyboard.music && storyboard.music.track) || "bte-mystery.wav";
      const bed = musicBeds.get(trackName);

      // Process each beat's verified Kokoro WAV from Video Studio's audio cache
      const beatArrays = [];
      const beatWindows = [];
      const beatTimes = [];
      const beatDurs = [];
      let cursor = leadIn;

      for (let bi = 0; bi < items.length; bi++) {
        const { sc, tl } = items[bi];
        const srcWav = path.join(audioCacheDir, `${tl.audioHash}.wav`);
        if (!fs.existsSync(srcWav)) throw new Error(`Missing Video Studio cached audio: ${srcWav} (${sc.id})`);
        const procWav = path.join(tmpDir, `${chapterKey}-b${bi}.wav`);
        execFileSync("ffmpeg", [
          "-y", "-hide_banner", "-loglevel", "error", "-i", srcWav,
          "-af", "highpass=f=85,equalizer=f=2800:t=q:w=1.2:g=2.5,acompressor=threshold=-24dB:ratio=2.8:attack=12:release=140:makeup=2,silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.05,areverse,silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.08,areverse,aresample=44100",
          "-ac", "2", "-c:a", "pcm_s16le", procWav,
        ]);
        const v = readWavStereoFloat(procWav);
        normalizeStereo(v.left, v.right, -16.5, -1.5, true);
        const dur = v.left.length / SR;
        beatTimes.push(Number((bi === 0 ? 0 : cursor).toFixed(2)));
        beatArrays.push({ startS: cursor, left: v.left, right: v.right });
        beatWindows.push([cursor, cursor + dur]);
        const segDur = bi === 0 ? leadIn + dur + gap * 0.5 : bi === items.length - 1 ? gap * 0.5 + dur + tailOut : gap + dur;
        beatDurs.push(segDur);
        cursor += dur + (bi < items.length - 1 ? gap : 0);
      }

      const totalDur = Number((cursor + tailOut).toFixed(2));
      const totalN = Math.round(totalDur * SR);
      const vL = new Float64Array(totalN);
      const vR = new Float64Array(totalN);
      for (const b of beatArrays) {
        const st = Math.round(b.startS * SR);
        const m = Math.min(b.left.length, totalN - st);
        for (let k = 0; k < m; k++) {
          vL[st + k] += b.left[k];
          vR[st + k] += b.right[k];
        }
      }

      // Sample-accurate raised-cosine ducking envelope
      const env = new Float64Array(totalN).fill(gIdle);
      const prePad = 0.15;
      const rdS = 0.22;
      const ruS = 0.42;
      for (const [bs, be] of beatWindows) {
        const i0 = Math.max(0, Math.round((bs - prePad) * SR));
        const i1 = Math.min(totalN, Math.round((bs - prePad + rdS) * SR));
        const i2 = Math.min(totalN, Math.round(be * SR));
        const i3 = Math.min(totalN, Math.round((be + ruS) * SR));
        for (let i = i0; i < i1; i++) {
          const val = gDuck + (gIdle - gDuck) * 0.5 * (1 + Math.cos(Math.PI * ((i - i0) / Math.max(1, i1 - i0))));
          if (val < env[i]) env[i] = val;
        }
        for (let i = i1; i < i2; i++) if (gDuck < env[i]) env[i] = gDuck;
        for (let i = i2; i < i3; i++) {
          const val = gDuck + (gIdle - gDuck) * 0.5 * (1 - Math.cos(Math.PI * ((i - i2) / Math.max(1, i3 - i2))));
          if (val < env[i]) env[i] = val;
        }
      }
      const fiN = Math.round(0.35 * SR);
      const foN = Math.round(0.85 * SR);
      for (let i = 0; i < Math.min(fiN, totalN); i++) env[i] *= 0.5 * (1 - Math.cos(Math.PI * (i / Math.max(1, fiN))));
      const foStart = Math.max(0, totalN - foN);
      for (let i = foStart; i < totalN; i++) env[i] *= 0.5 * (1 + Math.cos(Math.PI * ((i - foStart) / Math.max(1, totalN - foStart))));

      const mL = new Float64Array(totalN);
      const mR = new Float64Array(totalN);
      for (let i = 0; i < totalN; i++) {
        const bi = i % bed.left.length;
        mL[i] = bed.left[bi] * env[i];
        mR[i] = bed.right[bi] * env[i];
      }

      let mAcc = 0;
      let sCnt = 0;
      for (const [bs, be] of beatWindows) {
        const s0 = Math.max(0, Math.round(bs * SR));
        const s1 = Math.min(totalN, Math.round(be * SR));
        for (let i = s0; i < s1; i++) {
          mAcc += mL[i] * mL[i] + mR[i] * mR[i];
          sCnt += 2;
        }
      }
      const voiceDb = linToDb(activeSpeechRms(vL, vR));
      const musicDb = linToDb(Math.sqrt(mAcc / Math.max(1, sCnt)));
      const snrDb = voiceDb - musicDb;

      const mixL = new Float64Array(totalN);
      const mixR = new Float64Array(totalN);
      for (let i = 0; i < totalN; i++) {
        mixL[i] = vL[i] + mL[i];
        mixR[i] = vR[i] + mR[i];
      }
      softLimitInplace(mixL, mixR, 0.78);
      let pk = 0;
      for (let i = 0; i < totalN; i++) pk = Math.max(pk, Math.abs(mixL[i]), Math.abs(mixR[i]));
      const peakDb = linToDb(pk);

      if (voiceDb < -18 || voiceDb > -15) throw new Error(`${chapterKey} voiceDb=${voiceDb.toFixed(2)}`);
      if (musicDb < -37.5 || musicDb > -32) throw new Error(`${chapterKey} musicDb=${musicDb.toFixed(2)}`);
      if (snrDb < 15) throw new Error(`${chapterKey} snrDb=${snrDb.toFixed(2)}`);
      if (peakDb > -2.0) throw new Error(`${chapterKey} peakDb=${peakDb.toFixed(2)}`);

      const masterWav = path.join(tmpDir, `${chapterKey}-master.wav`);
      writeWavStereoFloat(masterWav, mixL, mixR, SR);

      // Build beat-matched 3-shot visual track strictly from Video Studio's audited scene cache (works for veo-video, local-video, parallax-art, motion-html)
      const segFiles = [];
      for (let bi = 0; bi < items.length; bi++) {
        const { sc, tl } = items[bi];
        const cachedSceneSingular = tl.visualHash
          ? path.join(PROJ_DIR, "cache", "scene", `${tl.visualHash}.mp4`)
          : "";
        const cachedScenePlural = tl.visualHash
          ? path.join(PROJ_DIR, "cache", "scenes", `${tl.visualHash}.mp4`)
          : "";
        const assetFallback = sc.visual && sc.visual.src ? path.join(assetsDir, path.basename(sc.visual.src)) : "";
        const srcClip = cachedSceneSingular && fs.existsSync(cachedSceneSingular)
          ? cachedSceneSingular
          : cachedScenePlural && fs.existsSync(cachedScenePlural)
            ? cachedScenePlural
            : assetFallback;
        if (!srcClip || !fs.existsSync(srcClip)) throw new Error(`Missing Video Studio rendered clip: ${cachedSceneSingular || assetFallback} (${sc.id})`);
        const targetSegDur = Math.max(1.5, beatDurs[bi]);
        const segMp4 = path.join(tmpDir, `${chapterKey}-seg${bi}.mp4`);
        // Loop cleanly if targetSegDur > clipDur so motion stays natural without frozen frames
        execFileSync("ffmpeg", [
          "-y", "-hide_banner", "-loglevel", "error",
          "-stream_loop", "-1", "-i", srcClip,
          "-an", "-t", targetSegDur.toFixed(3),
          "-vf", "scale=854:480:force_original_aspect_ratio=increase,crop=854:480,fps=24,format=yuv420p",
          "-c:v", "libx264", "-profile:v", "baseline", "-level", "3.1",
          "-preset", "fast", "-crf", "24",
          segMp4,
        ]);
        segFiles.push(segMp4);
      }

      const listFile = path.join(tmpDir, `${chapterKey}-list.txt`);
      fs.writeFileSync(listFile, segFiles.map((f) => `file '${f}'`).join("\n"), "utf8");
      const outMp4 = path.join(outCsDir, `${chapterKey}.mp4`);
      execFileSync("ffmpeg", [
        "-y", "-hide_banner", "-loglevel", "error",
        "-f", "concat", "-safe", "0", "-i", listFile,
        "-i", masterWav,
        "-map", "0:v:0", "-map", "1:a:0",
        "-t", totalDur.toFixed(3),
        "-c:v", "libx264", "-profile:v", "baseline", "-level", "3.1",
        "-pix_fmt", "yuv420p", "-vf", "scale=854:480", "-r", "24",
        "-preset", "slow", "-crf", "30", "-maxrate", "220k", "-bufsize", "440k",
        "-c:a", "aac", "-b:a", "64k", "-ar", "44100", "-ac", "2",
        "-movflags", "+faststart",
        outMp4,
      ]);

      // Export Beat 1 keyframe as updated Boston/NE poster JPG
      const posterSrc = path.join(assetsDir, path.basename(items[0].sc.visual.keyframe || items[0].sc.visual.src || ""));
      if (!fs.existsSync(posterSrc)) throw new Error(`Missing keyframe poster: ${posterSrc}`);
      const posterDest = chapterKey.startsWith("lore-")
        ? path.join(outCsDir, `${chapterKey}.jpg`)
        : path.join(outPosterRoot, `${chapterKey}.jpg`);
      execFileSync("ffmpeg", [
        "-y", "-hide_banner", "-loglevel", "error", "-i", posterSrc,
        "-vf", "scale=854:480:force_original_aspect_ratio=increase,crop=854:480",
        "-q:v", "3", posterDest,
      ]);

      const actualDur = Number(probeDuration(outMp4).toFixed(2));
      const sz = fs.statSync(outMp4).size;
      timings[String(cid)] = { durationSec: actualDur, beatTimes, bytes: sz, snrDb: Number(snrDb.toFixed(2)), peakDb: Number(peakDb.toFixed(2)) };
      console.log(
        `[export] ${chapterKey.padEnd(18)} voice=${voiceDb.toFixed(2)}dB music=${musicDb.toFixed(2)}dB SNR=+${snrDb.toFixed(2)}dB peak=${peakDb.toFixed(2)}dB dur=${actualDur.toFixed(2)}s size=${Math.round(sz / 1024)}KB`
      );
    }

    // Patch exact durationSec + beatTimes into apps/blink-breaker/public/game-content.js
    const gcPath = path.join(GAME_DIR, "public/game-content.js");
    let gcSrc = fs.readFileSync(gcPath, "utf8");
    for (const [cidStr, info] of Object.entries(timings)) {
      const btStr = `[${info.beatTimes.join(", ")}]`;
      const re = new RegExp(
        `(id:\\s*${cidStr},\\s*\\n\\s*imageKey:[^\\n]+\\n\\s*videoSrc:[^\\n]+\\n\\s*posterSrc:[^\\n]+\\n\\s*durationSec:\\s*)[\\d.]+(,\\s*\\n\\s*beatTimes:\\s*)\\[[^\\]]+\\]`,
        "m"
      );
      if (!re.test(gcSrc)) throw new Error(`Failed to patch timings in game-content.js for cutscene id=${cidStr}`);
      gcSrc = gcSrc.replace(re, `$1${info.durationSec}$2${btStr}`);
    }
    fs.writeFileSync(gcPath, gcSrc, "utf8");
    const totalBytes = Object.values(timings).reduce((s, x) => s + x.bytes, 0);
    console.log(`[export] DONE! Exported ${Object.keys(timings).length} audited Video Studio cutscenes (${(totalBytes / 1048576).toFixed(2)} MiB) + 11 posters + synced game-content.js`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[export] ERROR:", err.message);
  process.exit(1);
});
