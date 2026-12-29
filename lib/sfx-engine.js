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
 * Ensure a cozy Hanna-Barbera / Scooby-Doo living-room mystery jazz bed exists (24s seamless stereo loop).
 * Warm walking upright bassline + muted vibraphone/Rhodes chords + gentle hearth warmth (low-passed <3.2kHz).
 */
function ensureCozyMusicTrack(musicDir, ffmpegBin) {
  const target = path.join(musicDir, "cozy-mystery.wav");
  if (fs.existsSync(target)) return target;
  try {
    fs.mkdirSync(musicDir, { recursive: true });
    // 24-second walking-bass cozy mystery groove in A minor / C major (A2, C3, D3, E3, G3, E3, D3, C3 at 120 BPM)
    const bassFreqExpr =
      "if(lt(mod(t,4),0.5),110.00," +
      "if(lt(mod(t,4),1.0),130.81," +
      "if(lt(mod(t,4),1.5),146.83," +
      "if(lt(mod(t,4),2.0),164.81," +
      "if(lt(mod(t,4),2.5),196.00," +
      "if(lt(mod(t,4),3.0),164.81," +
      "if(lt(mod(t,4),3.5),146.83,130.81)))))))";
    const envExpr = "exp(-4.8*mod(t,0.5))*(1-exp(-45*mod(t,0.5)))";
    // Warm Rhodes/vibraphone cozy chord swap every 4s (Am7 <-> Fmaj7 <-> Dm7 <-> E7sus4)
    const chordExpr =
      "(0.09*sin(2*PI*220.0*t)+0.08*sin(2*PI*261.63*t)+0.07*sin(2*PI*329.63*t)+0.05*sin(2*PI*392.00*t))*(0.65+0.35*sin(2*PI*0.5*t))";
    const bassExpr = `0.24*${envExpr}*(sin(2*PI*(${bassFreqExpr})*t)+0.35*sin(4*PI*(${bassFreqExpr})*t))`;
    runSfxFfmpeg(ffmpegBin, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `aevalsrc='${bassExpr}+${chordExpr}':s=48000:d=24`,
      "-af",
      "lowpass=f=2800,aecho=0.7:0.8:45:0.22,afade=t=in:st=0:d=0.6,afade=t=out:st=23.4:d=0.6,aresample=48000",
      "-ac",
      "2",
      "-ar",
      "48000",
      "-c:a",
      "pcm_s16le",
      target,
    ]);
  } catch {}
  return target;
}

function synthWav(ffmpegBin, filePath, inputArgs, afFilter) {
  if (fs.existsSync(filePath)) return;
  try {
    runSfxFfmpeg(ffmpegBin, [
      "-y",
      ...inputArgs,
      "-af",
      afFilter,
      "-ac",
      "2",
      "-ar",
      "48000",
      "-c:a",
      "pcm_s16le",
      filePath,
    ]);
  } catch {}
}

/**
 * Generate & cache crisp 48kHz stereo PCM sound design & Hanna-Barbera cozy cartoon Foley effects.
 */
function ensureSfxPack(sfxDir, ffmpegBin) {
  fs.mkdirSync(sfxDir, { recursive: true });
  const specs = {
    whoosh: {
      in: ["-f", "lavfi", "-i", "anoisesrc=d=0.38:c=pink:r=48000:a=0.35"],
      af: "highpass=f=220,lowpass=f=2400,afade=t=in:st=0:d=0.14,afade=t=out:st=0.18:d=0.20,volume=0.45,aresample=48000",
    },
    impact: {
      in: ["-f", "lavfi", "-i", "aevalsrc=0.42*sin(2*PI*(95-45*t)*t)*exp(-4.2*t)+0.14*sin(2*PI*190*t)*exp(-6.5*t):s=48000:d=0.60"],
      af: "lowpass=f=520,afade=t=in:st=0:d=0.015,afade=t=out:st=0.35:d=0.25,aresample=48000",
    },
    pop: {
      in: ["-f", "lavfi", "-i", "aevalsrc=0.28*sin(2*PI*(780-320*t)*t)*exp(-24*t):s=48000:d=0.12"],
      af: "afade=t=in:st=0:d=0.005,afade=t=out:st=0.06:d=0.06,aresample=48000",
    },
    click: {
      in: ["-f", "lavfi", "-i", "aevalsrc=0.35*sin(2*PI*(1450-900*t)*t)*exp(-48*t):s=48000:d=0.09"],
      af: "highpass=f=320,afade=t=in:st=0:d=0.002,afade=t=out:st=0.04:d=0.05,aresample=48000",
    },
    hop: {
      in: ["-f", "lavfi", "-i", "aevalsrc=0.28*sin(2*PI*(240+920*t)*t)*exp(-18*t):s=48000:d=0.18"],
      af: "afade=t=in:st=0:d=0.006,afade=t=out:st=0.10:d=0.08,aresample=48000",
    },
    chime: {
      in: ["-f", "lavfi", "-i", "aevalsrc=(0.24*sin(2*PI*523.25*t)+0.16*sin(2*PI*783.99*t))*exp(-7.5*t):s=48000:d=0.36"],
      af: "afade=t=in:st=0:d=0.008,afade=t=out:st=0.22:d=0.14,aresample=48000",
    },
    tiptoe: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.28*(between(t,0,0.08)*sin(2*PI*659.25*t)*exp(-28*t)+between(t,0.11,0.19)*sin(2*PI*783.99*t)*exp(-28*(t-0.11))+between(t,0.22,0.32)*sin(2*PI*987.77*t)*exp(-25*(t-0.22)))':s=48000:d=0.34"],
      af: "afade=t=in:st=0:d=0.004,afade=t=out:st=0.26:d=0.08,aresample=48000",
    },
    footstep: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.38*(between(t,0,0.07)*sin(2*PI*(120-55*t)*t)*exp(-26*t)+between(t,0.24,0.32)*sin(2*PI*(112-50*(t-0.24))*(t-0.24))*exp(-26*(t-0.24)))':s=48000:d=0.35"],
      af: "lowpass=f=480,afade=t=in:st=0:d=0.005,afade=t=out:st=0.28:d=0.07,aresample=48000",
    },
    boing: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.32*sin(2*PI*(185+160*sin(2*PI*14*t)+220*t)*t)*exp(-4.5*t)':s=48000:d=0.45"],
      af: "lowpass=f=2200,afade=t=in:st=0:d=0.006,afade=t=out:st=0.32:d=0.13,aresample=48000",
    },
    slide_up: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.28*sin(2*PI*(380+940*t)*t)*exp(-2.8*t)':s=48000:d=0.36"],
      af: "afade=t=in:st=0:d=0.01,afade=t=out:st=0.26:d=0.10,aresample=48000",
    },
    slide_down: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.28*sin(2*PI*(1280-920*t)*t)*exp(-2.8*t)':s=48000:d=0.36"],
      af: "afade=t=in:st=0:d=0.01,afade=t=out:st=0.26:d=0.10,aresample=48000",
    },
    door_creak: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.26*sin(2*PI*(240+55*sin(2*PI*7*t))*t+2.2*sin(2*PI*38*t))*exp(-3.2*t)':s=48000:d=0.46"],
      af: "bandpass=f=680:width_type=h:w=900,afade=t=in:st=0:d=0.04,afade=t=out:st=0.32:d=0.14,aresample=48000",
    },
    sparkle: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.22*(between(t,0,0.16)*sin(2*PI*1046.5*t)*exp(-14*t)+between(t,0.08,0.28)*sin(2*PI*1318.5*t)*exp(-12*(t-0.08))+between(t,0.16,0.42)*sin(2*PI*1567.98*t)*exp(-9*(t-0.16)))':s=48000:d=0.44"],
      af: "afade=t=in:st=0:d=0.005,afade=t=out:st=0.32:d=0.12,aresample=48000",
    },
    page_turn: {
      in: ["-f", "lavfi", "-i", "anoisesrc=d=0.28:c=white:r=48000:a=0.24"],
      af: "bandpass=f=1850:width_type=h:w=1600,afade=t=in:st=0:d=0.04,afade=t=out:st=0.14:d=0.14,volume=0.55,aresample=48000",
    },
    disc_slide: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.24*sin(2*PI*(320+520*t)*t)*exp(-10*t)+between(t,0.22,0.29)*0.30*sin(2*PI*1180*(t-0.22))*exp(-45*(t-0.22))':s=48000:d=0.32"],
      af: "afade=t=in:st=0:d=0.006,afade=t=out:st=0.24:d=0.08,aresample=48000",
    },
    button_press: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.32*sin(2*PI*(980-420*t)*t)*exp(-42*t)+between(t,0.025,0.28)*0.22*sin(2*PI*659.25*(t-0.025))*exp(-11*(t-0.025))':s=48000:d=0.30"],
      af: "afade=t=in:st=0:d=0.003,afade=t=out:st=0.20:d=0.10,aresample=48000",
    },
    giggle_chime: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.24*(between(t,0,0.12)*sin(2*PI*880*t)*exp(-18*t)+between(t,0.09,0.22)*sin(2*PI*1174.66*t)*exp(-16*(t-0.09))+between(t,0.18,0.36)*sin(2*PI*1396.91*t)*exp(-11*(t-0.18)))':s=48000:d=0.38"],
      af: "afade=t=in:st=0:d=0.005,afade=t=out:st=0.26:d=0.12,aresample=48000",
    },
    hearth: {
      in: ["-f", "lavfi", "-i", "anoisesrc=d=0.65:c=pink:r=48000:a=0.28"],
      af: "lowpass=f=950,highpass=f=120,afade=t=in:st=0:d=0.12,afade=t=out:st=0.35:d=0.30,volume=0.65,aresample=48000",
    },
    rimshot: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.40*between(t,0,0.13)*sin(2*PI*(190-75*t)*t)*exp(-24*t)+0.42*between(t,0.14,0.27)*sin(2*PI*(155-65*(t-0.14))*(t-0.14))*exp(-22*(t-0.14))+0.18*between(t,0.28,0.68)*sin(2*PI*3120*(t-0.28))*exp(-9*(t-0.28))+0.14*between(t,0.28,0.68)*(random(0)*2-1)*exp(-7.5*(t-0.28))':s=48000:d=0.70"],
      af: "highpass=f=70,lowpass=f=6800,afade=t=in:st=0:d=0.004,afade=t=out:st=0.52:d=0.18,volume=0.75,aresample=48000",
    },
    bubbles: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.24*(between(t,0.00,0.09)*sin(2*PI*(340+2800*t)*t)*exp(-30*t)+between(t,0.11,0.20)*sin(2*PI*(420+3100*(t-0.11))*(t-0.11))*exp(-30*(t-0.11))+between(t,0.21,0.31)*sin(2*PI*(520+3400*(t-0.21))*(t-0.21))*exp(-28*(t-0.21))+between(t,0.33,0.42)*sin(2*PI*(470+3200*(t-0.33))*(t-0.33))*exp(-29*(t-0.33))+between(t,0.44,0.55)*sin(2*PI*(620+3800*(t-0.44))*(t-0.44))*exp(-26*(t-0.44)))':s=48000:d=0.58"],
      af: "bandpass=f=1200:width_type=h:w=1800,afade=t=in:st=0:d=0.004,afade=t=out:st=0.44:d=0.14,volume=0.80,aresample=48000",
    },
    slash_ignite: {
      in: ["-f", "lavfi", "-i", "anoisesrc=d=0.52:c=white:r=48000:a=0.45"],
      af: "bandpass=f=1600:width_type=h:w=2200,aecho=0.6:0.7:28:0.35,afade=t=in:st=0:d=0.04,afade=t=out:st=0.28:d=0.24,volume=0.72,aresample=48000",
    },
    gong_fight: {
      in: ["-f", "lavfi", "-i", "aevalsrc='(0.32*sin(2*PI*146.83*t)+0.24*sin(2*PI*220.0*t)+0.18*sin(2*PI*308.0*t)+0.12*sin(2*PI*466.16*t))*exp(-2.8*t)':s=48000:d=1.10"],
      af: "lowpass=f=2400,afade=t=in:st=0:d=0.01,afade=t=out:st=0.75:d=0.35,volume=0.82,aresample=48000",
    },
    heavy_hit: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.55*sin(2*PI*(115-75*t)*t)*exp(-7.5*t)+0.22*(random(0)*2-1)*exp(-18*t)':s=48000:d=0.42"],
      af: "lowpass=f=980,afade=t=in:st=0:d=0.004,afade=t=out:st=0.24:d=0.18,volume=0.88,aresample=48000",
    },
    ko_boom: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.52*sin(2*PI*(92-52*t)*t)*exp(-3.4*t)+0.26*sin(2*PI*184*t)*exp(-5.0*t)+0.16*(random(0)*2-1)*exp(-8.5*t)':s=48000:d=0.95"],
      af: "lowpass=f=760,afade=t=in:st=0:d=0.006,afade=t=out:st=0.55:d=0.40,volume=0.86,aresample=48000",
    },
    hp_drain: {
      in: ["-f", "lavfi", "-i", "aevalsrc='0.26*sin(2*PI*(840-520*t)*t)*exp(-5.5*t)':s=48000:d=0.34"],
      af: "afade=t=in:st=0:d=0.006,afade=t=out:st=0.20:d=0.14,volume=0.65,aresample=48000",
    },
  };

  const out = {};
  for (const [name, spec] of Object.entries(specs)) {
    const fp = path.join(sfxDir, `${name}.wav`);
    synthWav(ffmpegBin, fp, spec.in, spec.af);
    out[name] = fs.existsSync(fp) ? fp : null;
  }
  return out;
}

/**
 * Build an ffmpeg filter_complex graph fragment mixing SFX events onto a single [sfxbus].
 * Hierarchically batches up to 120 events (20 per group) so long stories have rich cartoon Foley.
 */
function buildSfxMixPlan(events = [], sfxPaths = {}, firstInputIdx = 2) {
  const validEvents = [];
  for (const ev of events) {
    if (!ev || !ev.type) continue;
    const file = sfxPaths[ev.type];
    if (!file || !fs.existsSync(file)) continue;
    const ms = Math.max(0, Math.round((Number(ev.atSec) || 0) * 1000));
    const gainDb = Number.isFinite(Number(ev.gainDb)) ? Number(ev.gainDb) : -17;
    validEvents.push({ file, ms, gainDb });
  }
  if (!validEvents.length) {
    return { extraInputs: [], filterParts: [], outputLabel: null, mixedCount: 0 };
  }
  const capped = validEvents.slice(0, 120);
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
    return { extraInputs, filterParts, outputLabel: sfxLabels[0], mixedCount: 1 };
  }
  if (sfxLabels.length <= 24) {
    filterParts.push(`${sfxLabels.join("")}amix=inputs=${sfxLabels.length}:normalize=0[sfxbus]`);
    return { extraInputs, filterParts, outputLabel: "[sfxbus]", mixedCount: capped.length };
  }
  const groupLabels = [];
  const chunkSize = 20;
  for (let i = 0; i < sfxLabels.length; i += chunkSize) {
    const chunk = sfxLabels.slice(i, i + chunkSize);
    if (chunk.length === 1) {
      groupLabels.push(chunk[0]);
    } else {
      const glbl = `sfxg${groupLabels.length}`;
      filterParts.push(`${chunk.join("")}amix=inputs=${chunk.length}:normalize=0[${glbl}]`);
      groupLabels.push(`[${glbl}]`);
    }
  }
  filterParts.push(`${groupLabels.join("")}amix=inputs=${groupLabels.length}:normalize=0[sfxbus]`);
  return { extraInputs, filterParts, outputLabel: "[sfxbus]", mixedCount: capped.length };
}

/**
 * Ensure a punchy 24s 136-BPM seamless stereo battle bed (low-passed <3.2kHz so narration stays crystal clear).
 */
function ensureBattleMusicTrack(musicDir, ffmpegBin) {
  const target = path.join(musicDir, "paper-battle.wav");
  if (fs.existsSync(target)) return target;
  try {
    fs.mkdirSync(musicDir, { recursive: true });
    // 136 BPM = 0.441s beat; driving D-minor bass ostinato + punchy kick envelope + subtle high-tension fifth pad
    const beat = "0.441176";
    const bassFreq =
      "if(lt(mod(t,3.5294),0.8824),73.42," +
      "if(lt(mod(t,3.5294),1.7647),87.31," +
      "if(lt(mod(t,3.5294),2.6471),98.00,110.00)))";
    const kickEnv = `exp(-16*mod(t,${beat}))`;
    const kick = `0.30*${kickEnv}*sin(2*PI*(58+120*exp(-28*mod(t,${beat})))*mod(t,${beat}))`;
    const bassEnv = `exp(-6.5*mod(t,${beat}*0.5))*(1-exp(-45*mod(t,${beat}*0.5)))`;
    const bass = `0.22*${bassEnv}*(sin(2*PI*(${bassFreq})*t)+0.42*sin(4*PI*(${bassFreq})*t))`;
    const pad = "(0.07*sin(2*PI*146.83*t)+0.06*sin(2*PI*220.0*t))*(0.55+0.45*sin(2*PI*0.25*t))";
    runSfxFfmpeg(ffmpegBin, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `aevalsrc='${kick}+${bass}+${pad}':s=48000:d=24`,
      "-af",
      "lowpass=f=3200,aecho=0.6:0.7:35:0.18,afade=t=in:st=0:d=0.35,afade=t=out:st=23.6:d=0.4,aresample=48000",
      "-ac",
      "2",
      "-ar",
      "48000",
      "-c:a",
      "pcm_s16le",
      target,
    ]);
  } catch {}
  return target;
}

module.exports = {
  ensureSfxPack,
  ensureCozyMusicTrack,
  ensureBattleMusicTrack,
  buildSfxMixPlan,
};
