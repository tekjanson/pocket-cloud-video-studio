"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

function runSfxFfmpeg(ffmpegBin, args) {
  const proc = spawnSync(ffmpegBin, args, { encoding: "utf8", timeout: 30000 });
  if (proc.status !== 0) {
    throw new Error(`ffmpeg sfx failed (${proc.status}): ${String(proc.stderr || "").slice(-300)}`);
  }
}

/**
 * Generate & cache 3 crisp 48kHz stereo PCM sound design effects (whoosh, impact, pop).
 */
function ensureSfxPack(sfxDir, ffmpegBin) {
  fs.mkdirSync(sfxDir, { recursive: true });
  const whoosh = path.join(sfxDir, "whoosh.wav");
  const impact = path.join(sfxDir, "impact.wav");
  const pop = path.join(sfxDir, "pop.wav");

  if (!fs.existsSync(whoosh)) {
    try {
      runSfxFfmpeg(ffmpegBin, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "anoisesrc=d=0.38:c=pink:r=48000:a=0.35",
        "-af",
        "highpass=f=220,lowpass=f=2400,afade=t=in:st=0:d=0.14,afade=t=out:st=0.18:d=0.20,volume=0.45,aresample=48000",
        "-ac",
        "2",
        "-ar",
        "48000",
        "-c:a",
        "pcm_s16le",
        whoosh,
      ]);
    } catch {}
  }

  if (!fs.existsSync(impact)) {
    try {
      runSfxFfmpeg(ffmpegBin, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "aevalsrc=0.42*sin(2*PI*(95-45*t)*t)*exp(-4.2*t)+0.14*sin(2*PI*190*t)*exp(-6.5*t):s=48000:d=0.60",
        "-af",
        "lowpass=f=520,afade=t=in:st=0:d=0.015,afade=t=out:st=0.35:d=0.25,aresample=48000",
        "-ac",
        "2",
        "-ar",
        "48000",
        "-c:a",
        "pcm_s16le",
        impact,
      ]);
    } catch {}
  }

  if (!fs.existsSync(pop)) {
    try {
      runSfxFfmpeg(ffmpegBin, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "aevalsrc=0.28*sin(2*PI*(780-320*t)*t)*exp(-24*t):s=48000:d=0.12",
        "-af",
        "afade=t=in:st=0:d=0.005,afade=t=out:st=0.06:d=0.06,aresample=48000",
        "-ac",
        "2",
        "-ar",
        "48000",
        "-c:a",
        "pcm_s16le",
        pop,
      ]);
    } catch {}
  }

  return {
    whoosh: fs.existsSync(whoosh) ? whoosh : null,
    impact: fs.existsSync(impact) ? impact : null,
    pop: fs.existsSync(pop) ? pop : null,
  };
}

/**
 * Build an ffmpeg filter_complex graph fragment mixing SFX events onto a single [sfx] bus.
 * @param {Array<{type: "whoosh"|"impact"|"pop", atSec: number, gainDb?: number}>} events
 * @param {{whoosh: string|null, impact: string|null, pop: string|null}} sfxPaths
 * @param {number} firstInputIdx
 */
function buildSfxMixPlan(events = [], sfxPaths = {}, firstInputIdx = 2) {
  const validEvents = [];
  for (const ev of events) {
    if (!ev || !ev.type) continue;
    const file = sfxPaths[ev.type];
    if (!file || !fs.existsSync(file)) continue;
    const ms = Math.max(0, Math.round((Number(ev.atSec) || 0) * 1000));
    const gainDb = Number.isFinite(Number(ev.gainDb)) ? Number(ev.gainDb) : -18;
    validEvents.push({ file, ms, gainDb });
  }
  if (!validEvents.length) {
    return { extraInputs: [], filterParts: [], outputLabel: null };
  }
  // Cap to 14 SFX events to keep filter_complex tidy
  const capped = validEvents.slice(0, 14);
  const extraInputs = [];
  const filterParts = [];
  const sfxLabels = [];
  capped.forEach((ev, idx) => {
    const inIdx = firstInputIdx + idx;
    const lbl = `sfx${idx}`;
    extraInputs.push("-i", ev.file);
    filterParts.push(`[${inIdx}:a]volume=${ev.gainDb}dB,adelay=${ev.ms}|${ev.ms},aresample=48000[${lbl}]`);
    sfxLabels.push(`[${lbl}]`);
  });
  if (sfxLabels.length === 1) {
    return { extraInputs, filterParts, outputLabel: sfxLabels[0] };
  }
  filterParts.push(`${sfxLabels.join("")}amix=inputs=${sfxLabels.length}:normalize=0[sfxbus]`);
  return { extraInputs, filterParts, outputLabel: "[sfxbus]" };
}

module.exports = {
  ensureSfxPack,
  buildSfxMixPlan,
};
