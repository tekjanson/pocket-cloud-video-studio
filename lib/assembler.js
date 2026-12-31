"use strict";

const { spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { findBin } = require("./voice-client");
const { computeAudioEnvelope } = require("./audio-envelope");
const { ensureSfxPack, ensureCozyMusicTrack, ensureBattleMusicTrack, buildSfxMixPlan } = require("./sfx-engine");
const { auditBuild, scoreVoiceTake, analyzeWavSignals } = require("./consistency-auditor");
const { runRandomQaSample, pipeQaFindingsToFeedback } = require("./qa-sampler");
const { stripVoiceMarkup } = require("./voice-markup");
const { buildDefaultVideoGraph, resolveVideoGraphTimings } = require("./video-graph");
const { chunkCaptionSegments, buildAssSubtitles } = require("./subtitle-engine");
const { countSpokenWords, countClauses, solveClosedLoopAudioPlan } = require("./pipeline-invariants");
const { resolveEffectiveSceneOverrides, hasEffectiveOverrides } = require("./manual-overrides");

const RENDERER_VERSION = 12;
const VOICE_MARKUP_VERSION = 6;
const XFADE_DUR = 0.35;

function ensureAmbientMusicTrack(musicDir, ffmpegBin) {
  const target = path.join(musicDir, "ambient-tech.wav");
  if (fs.existsSync(target)) return target;
  try {
    fs.mkdirSync(musicDir, { recursive: true });
    // Warm procedural stereo ambient pad (C2 + G2 + D3 + E3) with gentle fade-in/out for seamless looping
    runFfmpeg(ffmpegBin, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc=0.14*sin(2*PI*65.41*t)+0.11*sin(2*PI*98.00*t)+0.09*sin(2*PI*146.83*t)+0.06*sin(2*PI*164.81*t+0.3*sin(2*PI*0.25*t)):s=48000:d=20",
      "-af",
      "lowpass=f=420,aecho=0.8:0.88:60:0.35,afade=t=in:st=0:d=1.2,afade=t=out:st=18.8:d=1.2,aresample=48000",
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

function mapXfadeTransition(t) {
  switch (String(t || "")) {
    case "dissolve":
    case "smoothleft":
    case "smoothright":
    case "slideleft":
    case "slideright":
    case "wipeleft":
    case "wiperight":
    case "zoomin":
    case "fadeblack":
    case "fade":
      return String(t);
    default:
      return "fade";
  }
}

function sha256Json(obj) {
  return crypto.createHash("sha256").update(JSON.stringify(obj)).digest("hex").slice(0, 20);
}

function collectHtmlSrcHashes(visual, assetsDir) {
  const out = {};
  const assetsRoot = assetsDir ? path.resolve(assetsDir) : null;
  const hashAssetRef = (relRaw, prefix = "asset:") => {
    if (!assetsRoot || !relRaw) return;
    const cleanRel = String(relRaw).trim().replace(/^\/+/, "");
    if (!cleanRel) return;
    const resolved = path.resolve(assetsRoot, cleanRel);
    if (resolved.startsWith(assetsRoot + path.sep) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      out[`${prefix}${cleanRel}`] = crypto.createHash("sha256").update(fs.readFileSync(resolved)).digest("hex").slice(0, 20);
    }
  };
  const visit = (v) => {
    if (!v || typeof v !== "object") return;
    if (typeof v.htmlSrc === "string" && v.htmlSrc.trim() && assetsRoot) {
      const resolved = path.resolve(assetsRoot, v.htmlSrc.trim());
      if (resolved.startsWith(assetsRoot + path.sep) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        const htmlBuf = fs.readFileSync(resolved);
        out[v.htmlSrc.trim()] = crypto.createHash("sha256").update(htmlBuf).digest("hex").slice(0, 20);
        const htmlText = htmlBuf.toString("utf8");
        const assetRe = /(?:src|href|url)\s*[=(]\s*["']?\/assets\/([^"'?#)\s>]+)/gi;
        let m;
        while ((m = assetRe.exec(htmlText)) !== null) {
          hashAssetRef(m[1], "asset:");
        }
      }
    }
    if (assetsRoot) {
      if (typeof v.src === "string" && v.src.trim() && (v.type === "video-clip" || v.type === "colab-video" || v.type === "veo-video" || v.type === "local-video" || v.type === "image")) {
        hashAssetRef(v.src.trim(), "media:");
      }
      if (typeof v.file === "string" && v.file.trim() && (v.type === "video-clip" || v.type === "colab-video" || v.type === "veo-video" || v.type === "local-video" || v.type === "image")) {
        hashAssetRef(v.file.trim(), "media:");
      }
      if (typeof v.keyframe === "string" && v.keyframe.trim() && (v.type === "colab-video" || v.type === "veo-video" || v.type === "local-video")) {
        hashAssetRef(v.keyframe.trim(), "kf:");
      }
      for (const spriteName of [v.proxySprite || "actor-proxy.png", v.scoutSprite || "actor-scout.png"]) {
        const sp = path.resolve(assetsRoot, path.basename(String(spriteName)));
        if (fs.existsSync(sp) && fs.statSync(sp).isFile()) {
          out[`sprite:${path.basename(sp)}`] = crypto.createHash("sha256").update(fs.readFileSync(sp)).digest("hex").slice(0, 20);
        }
      }
    }
    if (Array.isArray(v.shots)) {
      for (const sh of v.shots) visit(sh && sh.visual);
    }
  };
  visit(visual);
  return out;
}

function formatSrtTime(sec) {
  const totalMs = Math.max(0, Math.round(Number(sec || 0) * 1000));
  const ms = totalMs % 1000;
  const totalS = Math.floor(totalMs / 1000);
  const s = totalS % 60;
  const totalM = Math.floor(totalS / 60);
  const m = totalM % 60;
  const h = Math.floor(totalM / 60);
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

function formatChapterTime(sec) {
  const totalS = Math.max(0, Math.floor(Number(sec || 0)));
  const s = totalS % 60;
  const totalM = Math.floor(totalS / 60);
  const m = totalM % 60;
  const h = Math.floor(totalM / 60);
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function runFfmpeg(ffmpegBin, args, timeoutMs = 180000) {
  const proc = spawnSync(ffmpegBin, args, { encoding: "utf8", timeout: timeoutMs });
  if (proc.status !== 0) {
    throw new Error(`ffmpeg failed (${proc.status}): ${String(proc.stderr || proc.stdout || "").slice(-600)}`);
  }
}

function getDimensions(format, quality) {
  const isFinal = quality === "final";
  if (format === "9:16") {
    return isFinal ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
  }
  return isFinal ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
}

function createAssembler({
  store,
  voiceClient,
  renderer,
  ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN"),
  ffprobeBin = findBin("ffprobe", "FFPROBE_BIN"),
  getCreatorBrand = null,
} = {}) {
  const activeBuilds = new Map();

  function probeVideoDurSec(filePath) {
    try {
      const p = spawnSync(
        ffprobeBin,
        ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", filePath],
        { encoding: "utf8", timeout: 10000 }
      );
      const val = parseFloat(String(p.stdout || "").trim());
      return Number.isFinite(val) && val > 0 ? val : 0;
    } catch {
      return 0;
    }
  }

  async function buildProject(
    projectId,
    {
      quality = "draft",
      voiceModeOverride = null,
      voiceIdOverride = null,
      note = "",
      skipQa = false,
      qaSampleCount = null,
      qaSeed = null,
      autoPipeQaFeedback = true,
    } = {}
  ) {
    if (activeBuilds.has(projectId)) {
      throw Object.assign(new Error(`Build already in progress for '${projectId}'`), { statusCode: 409 });
    }
    const proj = store.getProject(projectId);
    if (!proj || !proj.storyboard) {
      throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    }

    const sb = proj.storyboard;
    const activeScenes = (sb.scenes || []).filter((s) => !s.skipped);
    if (!activeScenes.length) {
      throw Object.assign(new Error("Storyboard has no active scenes to render"), { statusCode: 400 });
    }

    const rev = store.getNextRevision(projectId);
    const buildDir = path.join(proj.buildsDir, rev);
    const workDir = path.join(proj.dir, ".work", rev);
    fs.mkdirSync(buildDir, { recursive: true });
    fs.mkdirSync(workDir, { recursive: true });
    fs.mkdirSync(proj.audioCacheDir, { recursive: true });
    fs.mkdirSync(proj.sceneCacheDir, { recursive: true });

    const useQuality = quality === "final" ? "final" : "draft";
    const { width, height } = getDimensions(sb.format, useQuality);
    const fps = Number(sb.fps) || 30;
    const pronunciationMap = store.getPronunciation();
    const projectBrand = typeof getCreatorBrand === "function" ? getCreatorBrand(proj) : null;
    const voiceCfg = {
      mode: voiceModeOverride || (sb.voice && sb.voice.mode) || "kokoro",
      voiceId: voiceIdOverride !== null && voiceIdOverride !== undefined ? voiceIdOverride : (sb.voice && sb.voice.voiceId) || "",
      engine: (sb.voice && sb.voice.engine) || "chatterbox",
      emotion: (sb.voice && sb.voice.emotion) || "passionate",
      speed: (sb.voice && sb.voice.speed) || 1.0,
    };

    const emitProgress = (payload) => {
      store.emitter.emit("build", { projectId, revision: rev, ...payload });
    };

    activeBuilds.set(projectId, rev);
    const startedAt = Date.now();

    try {
      emitProgress({ stage: "starting", percent: 2, sceneTotal: activeScenes.length });

      const timeline = [];
      const alignByScene = {};
      const sceneVideos = [];
      const sceneAudioParts = [];
      const outXfadeDurs = [];
      const srtEntries = [];
      const chapters = [];
      const fallbacks = [];
      let cursorSec = 0;
      let lastChapter = "";

      let videoGraph = typeof store.getVideoGraph === "function" ? store.getVideoGraph(projectId) : null;
      if (!videoGraph) {
        videoGraph = buildDefaultVideoGraph({ project: proj, storyboard: sb });
        if (typeof store.saveVideoGraph === "function") {
          try {
            videoGraph = store.saveVideoGraph(projectId, videoGraph);
          } catch {}
        }
      }
      const projectAnimationOverrides =
        typeof store.getAnimationOverrides === "function" ? store.getAnimationOverrides(projectId) : null;

      // Pre-compute speech/pause durations? Pause is known from sc, speechDur comes from synthesis.
      // We determine each scene's outgoing xfade overlap once speechDur is known;
      // if scene i transitions via xfade into scene i+1, scene i renders with +XFADE_DUR tail.
      for (let i = 0; i < activeScenes.length; i++) {
        const sc = activeScenes[i];
        const sceneSpeed = (sc.voice && sc.voice.speed) || sc.speed || voiceCfg.speed || 1.0;
        const sceneEmotion = (sc.voice && sc.voice.emotion) || sc.emotion || voiceCfg.emotion || "neutral";
        const sceneEngine = (sc.voice && sc.voice.engine) || sc.engine || voiceCfg.engine || "chatterbox";
        const sceneVoiceMode = (sc.voice && sc.voice.mode) || sc.voiceMode || voiceCfg.mode;
        const sceneVoiceId =
          sc.voice && sc.voice.voiceId !== undefined
            ? sc.voice.voiceId
            : sc.voiceId !== undefined
              ? sc.voiceId
              : voiceCfg.voiceId;
        const sceneSpeaker = sc.speaker || (sc.voice && sc.voice.speaker) || "";
        const voiceLock = sb.voiceLock || { enforce: true, allowPitchShift: false };
        const wantsNativeAudio = Boolean(sc.useNativeAudio || (sc.visual && sc.visual.nativeAudio));
        const nativeClipRel = sc.visual && (sc.visual.src || sc.visual.file) ? path.basename(String(sc.visual.src || sc.visual.file).trim()) : "";
        const nativeClipPath = wantsNativeAudio && nativeClipRel ? path.join(proj.assetsDir, nativeClipRel) : "";
        const useNativeClipAudio = Boolean(nativeClipPath && fs.existsSync(nativeClipPath));

        const anchorSeed = Number.isFinite(Number(voiceLock.anchorSeed))
          ? Math.floor(Number(voiceLock.anchorSeed))
          : 42;
        const hasExplicitSceneSeed =
          sc.seed !== undefined && sc.seed !== null && Number.isFinite(Number(sc.seed));
        const effectiveSeed = hasExplicitSceneSeed ? Math.floor(Number(sc.seed)) : anchorSeed;

        // 1. Content-hashed audio synthesis (or frame-locked native audio extraction)
        const audioHash = useNativeClipAudio
          ? sha256Json({
              nativeAudio: true,
              clipFile: nativeClipRel,
              clipBytesHash: crypto.createHash("sha256").update(fs.readFileSync(nativeClipPath)).digest("hex").slice(0, 20),
              narration: sc.narration,
              pronunciationMap,
            })
          : sha256Json({
              voiceMarkupVersion: VOICE_MARKUP_VERSION,
              narration: sc.narration,
              mode: sceneVoiceMode,
              voiceId: sceneVoiceId,
              engine: sceneEngine,
              emotion: sceneEmotion,
              speed: sceneSpeed,
              seed: effectiveSeed,
              voiceLock,
              pronunciationMap,
            });
        const cachedWav = path.join(proj.audioCacheDir, `${audioHash}.wav`);
        const cachedAlign = path.join(proj.audioCacheDir, `${audioHash}.align.json`);

        let audioCached = false;
        let speechDur = 0;
        let alignSegs = [];
        let synthMeta = useNativeClipAudio
          ? { mode: "native", voiceId: "ltx2-native", fallbackReason: null }
          : { mode: sceneVoiceMode, voiceId: sceneVoiceId, fallbackReason: null };

        // A cloned-voice request that previously degraded to a fallback engine (e.g. GPU OOM -> HTTP 500)
        // must not be pinned forever by the audio cache: drop the fallback take so the clone is retried.
        if (!useNativeClipAudio && sceneVoiceMode === "cloned" && fs.existsSync(cachedAlign)) {
          try {
            const prior = JSON.parse(fs.readFileSync(cachedAlign, "utf8"));
            if (prior && prior.meta && prior.meta.fallbackReason) {
              fs.rmSync(cachedWav, { force: true });
              fs.rmSync(cachedAlign, { force: true });
            }
          } catch {}
        }

        if (fs.existsSync(cachedWav) && fs.existsSync(cachedAlign)) {
          audioCached = true;
          const savedAlign = JSON.parse(fs.readFileSync(cachedAlign, "utf8"));
          speechDur = savedAlign.durationSec || voiceClient.probeWavDurationSec(cachedWav);
          alignSegs =
            Array.isArray(savedAlign.asrSegments) &&
            savedAlign.asrSegments.length > 0 &&
            typeof voiceClient.mapDisplayTextToTimings === "function"
              ? voiceClient.mapDisplayTextToTimings(stripVoiceMarkup(sc.narration), savedAlign.asrSegments, speechDur)
              : savedAlign.segments || [];
          synthMeta = savedAlign.meta || synthMeta;
        } else if (useNativeClipAudio) {
          emitProgress({
            stage: "voice",
            sceneIndex: i + 1,
            sceneTotal: activeScenes.length,
            sceneId: sc.id,
            percent: Math.round(5 + (i / activeScenes.length) * 35),
          });
          runFfmpeg(ffmpegBin, [
            "-y",
            "-i",
            nativeClipPath,
            "-vn",
            "-af",
            "aresample=48000,loudnorm=I=-16:TP=-1.5:LRA=11",
            "-ac",
            "2",
            "-ar",
            "48000",
            "-c:a",
            "pcm_s16le",
            cachedWav,
          ]);
          const wavBuf = fs.readFileSync(cachedWav);
          speechDur = probeVideoDurSec(nativeClipPath) || voiceClient.probeWavDurationSec(cachedWav) || 5.0;
          const alignRes = typeof voiceClient.alignCaptionsDetailed === "function"
            ? await voiceClient.alignCaptionsDetailed(wavBuf, sc.narration, speechDur)
            : { segments: await voiceClient.alignCaptions(wavBuf, sc.narration, speechDur), asrText: "", asrSegments: [], usedWhisper: false };
          alignSegs = alignRes.segments || [];
          fs.writeFileSync(
            cachedAlign,
            JSON.stringify(
              {
                durationSec: speechDur,
                segments: alignSegs,
                asrText: alignRes.asrText || "",
                asrSegments: alignRes.asrSegments || [],
                usedWhisper: Boolean(alignRes.usedWhisper),
                takeScore: 100,
                attempts: 1,
                meta: synthMeta,
              },
              null,
              2
            ),
            "utf8"
          );
        } else {
          emitProgress({
            stage: "voice",
            sceneIndex: i + 1,
            sceneTotal: activeScenes.length,
            sceneId: sc.id,
            percent: Math.round(5 + (i / activeScenes.length) * 35),
          });
          const baseSeed = effectiveSeed;
          const seedOffsets = sceneVoiceMode === "cloned" ? [0, 7, 19] : [0];
          let bestTake = null;
          let attempts = 0;

          for (const offset of seedOffsets) {
            attempts++;
            const trySeed = baseSeed + offset;
            const tryLock = trySeed === voiceLock.anchorSeed ? voiceLock : { ...voiceLock, anchorSeed: trySeed };
            const res = await voiceClient.synthesize({
              text: sc.narration,
              mode: sceneVoiceMode,
              voiceId: sceneVoiceId,
              engine: sceneEngine,
              emotion: sceneEmotion,
              speed: sceneSpeed,
              seed: trySeed,
              pronunciationMap,
              voiceLock: tryLock,
            });
            const tryWav = path.join(workDir, `take-${i}-${attempts}.wav`);
            fs.writeFileSync(tryWav, res.wavBuffer);
            const dur = voiceClient.probeWavDurationSec(tryWav) || res.durationSec || 2.0;
            const alignRes = typeof voiceClient.alignCaptionsDetailed === "function"
              ? await voiceClient.alignCaptionsDetailed(tryWav, sc.narration, dur)
              : {
                  segments: await voiceClient.alignCaptions(tryWav, sc.narration, dur),
                  asrSegments: [],
                  asrText: "",
                  usedWhisper: false,
                };
            const evalRes = scoreVoiceTake({
              wavPath: tryWav,
              cleanText: sc.narration,
              asrText: alignRes.asrText,
              usedWhisper: alignRes.usedWhisper,
              pronunciationMap,
              pacing: sb.pacing || null,
            });
            const candidate = {
              wavBuffer: res.wavBuffer,
              speechDur: dur,
              alignRes,
              evalRes,
              usedSeed: trySeed,
              synthMeta: {
                mode: res.mode,
                voiceId: res.voiceId,
                engine: res.engine || sceneEngine,
                emotions: res.emotions || [],
                fallbackReason: res.fallbackReason || null,
              },
            };
            if (!bestTake || candidate.evalRes.score > bestTake.evalRes.score) {
              bestTake = candidate;
            }
            if (res.mode !== "cloned" || candidate.evalRes.acceptable) {
              break;
            }
          }

          // Closed-loop acoustic pacing convergence (Stage 1, before GPU visual renders)
          let pacingAdjustment = null;
          if (
            bestTake &&
            bestTake.synthMeta &&
            bestTake.synthMeta.mode !== "native" &&
            (!sb.pacing || sb.pacing.enforce !== false)
          ) {
            const wordCount = countSpokenWords(sc.narration);
            const plan = solveClosedLoopAudioPlan({
              wordCount,
              measuredDurSec: bestTake.speechDur,
              pacingCfg: sb.pacing || {},
              rawNarration: sc.narration,
            });

            if (plan.action === "pause_and_atempo" && plan.splitCharIndex > 0 && typeof voiceClient.stitchAndPolishSegments === "function") {
              try {
                const rawText = String(sc.narration || "").trim();
                const part1Text = rawText.slice(0, plan.splitCharIndex).trim();
                const part2Text = rawText.slice(plan.splitCharIndex).trim();
                if (part1Text && part2Text) {
                  const sSeed = bestTake.usedSeed || effectiveSeed;
                  const sLock = sSeed === voiceLock.anchorSeed ? voiceLock : { ...voiceLock, anchorSeed: sSeed };
                  const [r1, r2] = await Promise.all([
                    voiceClient.synthesize({ text: part1Text, mode: sceneVoiceMode, voiceId: sceneVoiceId, engine: sceneEngine, emotion: sceneEmotion, speed: sceneSpeed, seed: sSeed, pronunciationMap, voiceLock: sLock }),
                    voiceClient.synthesize({ text: part2Text, mode: sceneVoiceMode, voiceId: sceneVoiceId, engine: sceneEngine, emotion: sceneEmotion, speed: sceneSpeed, seed: sSeed, pronunciationMap, voiceLock: sLock }),
                  ]);
                  let stitched = voiceClient.stitchAndPolishSegments(
                    [
                      { wavBuffer: r1.wavBuffer, trimSilence: true },
                      { kind: "pause", durationSec: plan.insertPauseSec },
                      { wavBuffer: r2.wavBuffer, trimSilence: true },
                    ],
                    ffmpegBin
                  );
                  if (stitched && typeof voiceClient.timeStretchWav === "function" && Math.abs(plan.atempoFactor - 1.0) >= 0.01) {
                    stitched = voiceClient.timeStretchWav(stitched, plan.atempoFactor, { ffmpegBin });
                  }
                  if (stitched && stitched.length > 44) {
                    const pWav = path.join(workDir, `paced-${i}-b.wav`);
                    fs.writeFileSync(pWav, stitched);
                    const pDur = voiceClient.probeWavDurationSec(pWav) || bestTake.speechDur;
                    const pDsp = analyzeWavSignals(pWav);
                    const pAlign = typeof voiceClient.alignCaptionsDetailed === "function"
                      ? await voiceClient.alignCaptionsDetailed(pWav, sc.narration, pDur)
                      : { segments: await voiceClient.alignCaptions(pWav, sc.narration, pDur), asrSegments: [], asrText: "", usedWhisper: false };
                    const pEval = scoreVoiceTake({ wavPath: pWav, cleanText: sc.narration, asrText: pAlign.asrText, usedWhisper: pAlign.usedWhisper, pronunciationMap });
                    if ((!pAlign.usedWhisper || pEval.recall >= 0.85) && (pDsp.maxInternalSilenceSec || 0) < 0.40) {
                      bestTake = { ...bestTake, wavBuffer: stitched, speechDur: pDur, alignRes: pAlign, evalRes: pEval };
                      pacingAdjustment = {
                        rawWpm: plan.measuredWpm,
                        effectiveWpm: Number(((60 * wordCount) / Math.max(0.1, pDur)).toFixed(1)),
                        action: "pause_and_atempo",
                        atempoFactor: plan.atempoFactor,
                        insertPauseSec: plan.insertPauseSec,
                      };
                    }
                  }
                }
              } catch {}
            }

            if (!pacingAdjustment && (plan.action === "atempo" || plan.action === "pause_and_atempo") && typeof voiceClient.timeStretchWav === "function") {
              try {
                const factor = plan.action === "pause_and_atempo" ? Math.max(0.82, plan.atempoFactor) : plan.atempoFactor;
                const stretched = voiceClient.timeStretchWav(bestTake.wavBuffer, factor, { ffmpegBin });
                if (stretched && stretched.length > 44) {
                  const pWav = path.join(workDir, `paced-${i}-a.wav`);
                  fs.writeFileSync(pWav, stretched);
                  const pDur = voiceClient.probeWavDurationSec(pWav) || bestTake.speechDur / factor;
                  const pDsp = analyzeWavSignals(pWav);
                  const pAlign = typeof voiceClient.alignCaptionsDetailed === "function"
                    ? await voiceClient.alignCaptionsDetailed(pWav, sc.narration, pDur)
                    : { segments: await voiceClient.alignCaptions(pWav, sc.narration, pDur), asrSegments: [], asrText: "", usedWhisper: false };
                  const pEval = scoreVoiceTake({ wavPath: pWav, cleanText: sc.narration, asrText: pAlign.asrText, usedWhisper: pAlign.usedWhisper, pronunciationMap });
                  if ((!pAlign.usedWhisper || pEval.recall >= 0.85) && (pDsp.maxInternalSilenceSec || 0) < 0.40) {
                    bestTake = { ...bestTake, wavBuffer: stretched, speechDur: pDur, alignRes: pAlign, evalRes: pEval };
                    pacingAdjustment = {
                      rawWpm: plan.measuredWpm,
                      effectiveWpm: Number(((60 * wordCount) / Math.max(0.1, pDur)).toFixed(1)),
                      action: "atempo",
                      atempoFactor: Number(factor.toFixed(3)),
                      insertPauseSec: 0,
                    };
                  }
                }
              } catch {}
            }

            if (bestTake.alignRes && bestTake.alignRes.usedWhisper && typeof voiceClient.recordVoicePacingPrior === "function") {
              const effWpm = Number(((60 * wordCount) / Math.max(0.1, bestTake.speechDur)).toFixed(1));
              voiceClient.recordVoicePacingPrior({
                voiceId: bestTake.synthMeta.voiceId || sceneVoiceId || "default",
                engine: bestTake.synthMeta.engine || sceneEngine || "chatterbox",
                clauseBucket: countClauses(sc.narration) <= 1 ? "single" : "multi",
                measuredWpm: pacingAdjustment ? pacingAdjustment.rawWpm : effWpm,
                speed: sceneSpeed,
              });
            }
          }

          fs.writeFileSync(cachedWav, bestTake.wavBuffer);
          speechDur = bestTake.speechDur;
          alignSegs = bestTake.alignRes.segments || [];
          synthMeta = bestTake.synthMeta;
          fs.writeFileSync(
            cachedAlign,
            JSON.stringify(
              {
                durationSec: speechDur,
                segments: alignSegs,
                asrText: bestTake.alignRes.asrText || "",
                asrSegments: bestTake.alignRes.asrSegments || [],
                usedWhisper: Boolean(bestTake.alignRes.usedWhisper),
                takeScore: bestTake.evalRes.score,
                attempts,
                ...(pacingAdjustment ? { pacingAdjustment } : {}),
                meta: synthMeta,
              },
              null,
              2
            ),
            "utf8"
          );
        }

        if (synthMeta.fallbackReason) {
          fallbacks.push({ sceneId: sc.id, reason: synthMeta.fallbackReason });
        }

        alignByScene[sc.id] = alignSegs;

        const pauseSec = useNativeClipAudio ? 0 : Math.max(0, Number(sc.pauseAfterSec !== undefined ? sc.pauseAfterSec : 0.25));
        const totalSceneDur = Number((speechDur + pauseSec).toFixed(3));
        const sceneStartEst = Number(cursorSec.toFixed(3));
        const resolvedScene = resolveVideoGraphTimings(videoGraph, {
          storyboard: sb,
          timeline: [{ sceneId: sc.id, startSec: sceneStartEst, speechDurSec: speechDur, durationSec: totalSceneDur }],
          alignByScene: { [sc.id]: alignSegs },
        });
        const sceneGraphPayload = { cues: resolvedScene.resolvedCuesByScene[sc.id] || {} };

        // Normalize scene audio with exact trailing pause to 48 kHz stereo PCM WAV
        const normWav = path.join(workDir, `a-${i}-${sc.id}.wav`);
        runFfmpeg(ffmpegBin, [
          "-y",
          "-i",
          cachedWav,
          "-af",
          `aresample=48000,apad=pad_dur=${pauseSec.toFixed(3)}`,
          "-t",
          totalSceneDur.toFixed(3),
          "-ac",
          "2",
          "-ar",
          "48000",
          "-c:a",
          "pcm_s16le",
          normWav,
        ]);
        sceneAudioParts.push(normWav);

        // 2. Content-hashed scene visual render (with optional outgoing xfade tail)
        const hasNextScene = i < activeScenes.length - 1;
        const outXfadeDur = hasNextScene && sc.transition && sc.transition !== "cut" && totalSceneDur >= 1.2 ? XFADE_DUR : 0;
        outXfadeDurs.push(outXfadeDur);
        const renderVisualDur = Number((totalSceneDur + outXfadeDur).toFixed(3));

        const usesBrand = Boolean(
          projectBrand &&
            sc.visual &&
            (sc.visual.template === "outro" ||
              sc.visual.htmlSrc ||
              sc.visual.repoUrl ||
              sc.visual.githubHandle ||
              sc.visual.showBrand)
        );
        const usesGraphCues = Boolean(
          sc.visual &&
            (sc.visual.actorScene ||
              /^art-/.test(String(sc.visual.template || "")) ||
              sc.visual.sceneKey ||
              sc.visual.htmlSrc ||
              sc.visual.html)
        );
        const sceneOverrides = projectAnimationOverrides
          ? resolveEffectiveSceneOverrides(projectAnimationOverrides, sc.id)
          : null;
        const visualHash = sha256Json({
          rendererVersion: RENDERER_VERSION,
          visual: sc.visual,
          htmlSrcHashes: collectHtmlSrcHashes(sc.visual, proj.assetsDir),
          videoGraphCues: usesGraphCues ? sceneGraphPayload.cues : null,
          ...(hasEffectiveOverrides(sceneOverrides)
            ? { animationOverridesHash: sha256Json(sceneOverrides) }
            : {}),
          outroBrand: usesBrand
            ? { handle: projectBrand.githubHandle, repoUrl: projectBrand.repoUrl, tagline: projectBrand.tagline }
            : null,
          renderVisualDurMs: Math.round(renderVisualDur * 1000),
          width,
          height,
          fps,
          accent: (sb.thumbnail && sb.thumbnail.accent) || "#ef4444",
        });
        const cachedMp4 = path.join(proj.sceneCacheDir, `${visualHash}.mp4`);
        let videoCached = false;

        if (fs.existsSync(cachedMp4) && fs.statSync(cachedMp4).size > 0) {
          videoCached = true;
        } else {
          emitProgress({
            stage: "visual",
            sceneIndex: i + 1,
            sceneTotal: activeScenes.length,
            sceneId: sc.id,
            percent: Math.round(40 + (i / activeScenes.length) * 40),
          });
          const envelope = computeAudioEnvelope(cachedWav, fps, renderVisualDur);
          await renderer.renderSceneVisual({
            visual: sc.visual,
            durationSec: renderVisualDur,
            width,
            height,
            fps,
            outMp4: cachedMp4,
            accent: (sb.thumbnail && sb.thumbnail.accent) || "#ef4444",
            assetsDir: proj.assetsDir,
            workDir,
            envelope,
            words: alignSegs,
            brand: projectBrand,
            videoGraph: sceneGraphPayload,
            animationOverrides: sceneOverrides,
          });
        }
        sceneVideos.push(cachedMp4);

        // Timeline, chapters & SRT cues
        const startSec = Number(cursorSec.toFixed(3));
        const endSec = Number((cursorSec + totalSceneDur).toFixed(3));
        if (sc.chapter && sc.chapter !== lastChapter) {
          chapters.push({ timeSec: startSec, timestamp: formatChapterTime(startSec), title: sc.chapter });
          lastChapter = sc.chapter;
        } else if (i === 0 && !chapters.length) {
          chapters.push({ timeSec: 0, timestamp: "00:00", title: sc.chapter || sb.title || "Intro" });
          lastChapter = sc.chapter || sb.title || "Intro";
        }

        for (const seg of alignSegs) {
          const s0 = startSec + Math.max(0, Number(seg.start) || 0);
          const s1 = startSec + Math.min(speechDur, Math.max(Number(seg.end) || speechDur, (Number(seg.start) || 0) + 0.25));
          if (seg.text) {
            srtEntries.push({ start: s0, end: s1, text: seg.text });
          }
        }

        timeline.push({
          sceneId: sc.id,
          chapter: sc.chapter || "",
          visualType: sc.visual.type,
          startSec,
          endSec,
          durationSec: totalSceneDur,
          speechDurSec: speechDur,
          pauseAfterSec: pauseSec,
          audioHash,
          visualHash,
          audioCached,
          videoCached,
          voiceMode: synthMeta.mode,
          voiceId: synthMeta.voiceId || sceneVoiceId || "",
          ...(sceneSpeaker ? { speaker: sceneSpeaker } : {}),
        });
        cursorSec = endSec;
      }

      emitProgress({ stage: "assembling", percent: 84, sceneTotal: activeScenes.length });

      // 3. Concat or xfade video streams
      const concatVideoPath = path.join(workDir, "video-concat.mp4");
      const hasXfade = sceneVideos.length >= 2 && outXfadeDurs.some((d) => d > 0);
      const fadeInEdge = activeScenes[0] && activeScenes[0].transition === "fade" && cursorSec >= 0.8;
      const fadeOutEdge = activeScenes[activeScenes.length - 1] && activeScenes[activeScenes.length - 1].transition === "fade" && cursorSec >= 0.8;

      if (!hasXfade) {
        const vListPath = path.join(workDir, "video-list.txt");
        fs.writeFileSync(
          vListPath,
          sceneVideos.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"),
          "utf8"
        );
        if (fadeInEdge || fadeOutEdge) {
          const edgeFilters = [];
          if (fadeInEdge) edgeFilters.push("fade=t=in:st=0:d=0.25");
          if (fadeOutEdge) edgeFilters.push(`fade=t=out:st=${Math.max(0.2, cursorSec - 0.35).toFixed(3)}:d=0.35`);
          edgeFilters.push("format=yuv420p");
          runFfmpeg(ffmpegBin, [
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            vListPath,
            "-vf",
            edgeFilters.join(","),
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-pix_fmt",
            "yuv420p",
            "-an",
            concatVideoPath,
          ]);
        } else {
          runFfmpeg(ffmpegBin, ["-y", "-f", "concat", "-safe", "0", "-i", vListPath, "-c", "copy", concatVideoPath]);
        }
      } else {
        const inputArgs = [];
        const filterParts = [];
        for (let i = 0; i < sceneVideos.length; i++) {
          inputArgs.push("-i", sceneVideos[i]);
          filterParts.push(`[${i}:v]settb=AVTB,fps=${fps},format=yuv420p[v${i}]`);
        }

        const edgeFilters = [];
        if (fadeInEdge) edgeFilters.push("fade=t=in:st=0:d=0.30");
        if (fadeOutEdge) edgeFilters.push(`fade=t=out:st=${Math.max(0.2, cursorSec - 0.45).toFixed(3)}:d=0.45`);
        const hasEdgeFade = edgeFilters.length > 0;

        let curLabel = "[v0]";
        for (let i = 0; i < sceneVideos.length - 1; i++) {
          const nextLabel = `[v${i + 1}]`;
          const isLastPair = i === sceneVideos.length - 2;
          const outLabel = isLastPair && !hasEdgeFade ? "[vout]" : `[x${i + 1}]`;
          const d = outXfadeDurs[i];
          if (d > 0) {
            const tName = mapXfadeTransition(activeScenes[i].transition);
            const offset = timeline[i].endSec.toFixed(3);
            filterParts.push(`${curLabel}${nextLabel}xfade=transition=${tName}:duration=${d.toFixed(3)}:offset=${offset}${outLabel}`);
          } else {
            filterParts.push(`${curLabel}${nextLabel}concat=n=2:v=1:a=0,settb=AVTB,fps=${fps},format=yuv420p${outLabel}`);
          }
          curLabel = outLabel;
        }
        if (hasEdgeFade) {
          filterParts.push(`${curLabel}${edgeFilters.join(",")},format=yuv420p[vout]`);
        }

        runFfmpeg(ffmpegBin, [
          "-y",
          ...inputArgs,
          "-filter_complex",
          filterParts.join(";"),
          "-map",
          "[vout]",
          "-c:v",
          "libx264",
          "-preset",
          useQuality === "final" ? "medium" : "veryfast",
          "-crf",
          useQuality === "final" ? "18" : "21",
          "-pix_fmt",
          "yuv420p",
          "-an",
          concatVideoPath,
        ], 240000);
      }

      // 4. Concat audio streams
      const aListPath = path.join(workDir, "audio-list.txt");
      fs.writeFileSync(
        aListPath,
        sceneAudioParts.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"),
        "utf8"
      );
      const concatAudioPath = path.join(workDir, "audio-concat.wav");
      runFfmpeg(ffmpegBin, ["-y", "-f", "concat", "-safe", "0", "-i", aListPath, "-c", "copy", concatAudioPath]);

      // 5. Sound design SFX + sidechain-ducked background music + -14 LUFS loudness normalization
      const masterAudioPath = path.join(workDir, "audio-master.m4a");
      const sfxDir = path.join(path.dirname(store.musicDir), "sfx");
      const sfxPaths = ensureSfxPack(sfxDir, ffmpegBin);
      const sfxEvents = [];
      if (timeline.length > 0 && sfxPaths.impact) {
        sfxEvents.push({ type: "impact", atSec: 0.04, gainDb: -16 });
      }
      for (let i = 0; i < timeline.length - 1; i++) {
        if (outXfadeDurs[i] > 0 && sfxPaths.whoosh) {
          sfxEvents.push({ type: "whoosh", atSec: Math.max(0.1, timeline[i].endSec - 0.14), gainDb: -20 });
        }
      }
      const fullGraphResolved = resolveVideoGraphTimings(videoGraph, { storyboard: sb, timeline, alignByScene });
      for (const gev of fullGraphResolved.resolvedSfxEvents || []) {
        if (sfxPaths[gev.type]) {
          sfxEvents.push(gev);
        }
      }

      const musicTrack = sb.music && sb.music.track ? sb.music.track : "";
      if (path.basename(musicTrack) === "ambient-tech.wav") {
        ensureAmbientMusicTrack(store.musicDir, ffmpegBin);
      } else if (path.basename(musicTrack) === "cozy-mystery.wav") {
        ensureCozyMusicTrack(store.musicDir, ffmpegBin);
      } else if (path.basename(musicTrack) === "paper-battle.wav") {
        ensureBattleMusicTrack(store.musicDir, ffmpegBin);
      }
      const sfxSummary = {
        totalEvents: sfxEvents.length,
        mixedCount: Math.min(120, sfxEvents.length),
        uniqueTypes: [...new Set(sfxEvents.map((e) => String(e && e.type)).filter(Boolean))],
        eventsPerMin: Number(((sfxEvents.length / Math.max(1, cursorSec)) * 60).toFixed(2)),
        musicTrack: path.basename(musicTrack || "") || null,
      };
      const musicFile =
        musicTrack && fs.existsSync(path.join(store.musicDir, path.basename(musicTrack)))
          ? path.join(store.musicDir, path.basename(musicTrack))
          : musicTrack && fs.existsSync(path.join(proj.assetsDir, path.basename(musicTrack)))
            ? path.join(proj.assetsDir, path.basename(musicTrack))
            : "";

      if (musicFile) {
        const bgDb = Number(sb.music.volumeDb !== undefined ? sb.music.volumeDb : -24);
        const sfxPlan = buildSfxMixPlan(sfxEvents, sfxPaths, 2);
        const sidechainGraph = [
          `[0:a]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,asplit=2[fg][key]`,
          `[1:a]volume=${bgDb}dB,aresample=48000[bg]`,
          `[bg][key]sidechaincompress=threshold=0.03:ratio=4:attack=35:release=360:makeup=1[bgduck]`,
          ...sfxPlan.filterParts,
          sfxPlan.outputLabel
            ? `[fg][bgduck]${sfxPlan.outputLabel}amix=inputs=3:duration=first:dropout_transition=2:normalize=0[out]`
            : `[fg][bgduck]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[out]`,
        ].join(";");

        try {
          runFfmpeg(ffmpegBin, [
            "-y",
            "-i",
            concatAudioPath,
            "-stream_loop",
            "-1",
            "-i",
            musicFile,
            ...sfxPlan.extraInputs,
            "-filter_complex",
            sidechainGraph,
            "-map",
            "[out]",
            "-ar",
            "48000",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            masterAudioPath,
          ]);
        } catch {
          runFfmpeg(ffmpegBin, [
            "-y",
            "-i",
            concatAudioPath,
            "-stream_loop",
            "-1",
            "-i",
            musicFile,
            "-filter_complex",
            `[1:a]volume=${bgDb}dB,aresample=48000[bg];[0:a]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[fg];[fg][bg]amix=inputs=2:duration=first:dropout_transition=2[out]`,
            "-map",
            "[out]",
            "-ar",
            "48000",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            masterAudioPath,
          ]);
        }
      } else {
        try {
          runFfmpeg(ffmpegBin, [
            "-y",
            "-i",
            concatAudioPath,
            "-af",
            "loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000",
            "-ar",
            "48000",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            masterAudioPath,
          ]);
        } catch {
          runFfmpeg(ffmpegBin, [
            "-y",
            "-i",
            concatAudioPath,
            "-ar",
            "48000",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            masterAudioPath,
          ]);
        }
      }

      // 6. Write chunked captions.srt, resolution-locked captions.ass & chapters.txt
      const chunkedCues = chunkCaptionSegments(srtEntries, {
        format: sb.format,
        width,
        height,
        ...(sb.captions || {}),
      });
      const srtPath = path.join(buildDir, "captions.srt");
      const srtBody = chunkedCues
        .map((c, idx) => `${idx + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}\n${c.text}\n`)
        .join("\n");
      fs.writeFileSync(srtPath, srtBody, "utf8");

      const assPath = path.join(buildDir, "captions.ass");
      const assBody = buildAssSubtitles(chunkedCues, {
        prechunked: true,
        format: sb.format,
        width,
        height,
        accent: (sb.captions && sb.captions.accentColor) || (sb.styleLock && sb.styleLock.accent) || "#fbbf24",
        ...(sb.captions || {}),
      });
      fs.writeFileSync(assPath, assBody, "utf8");

      const chaptersPath = path.join(buildDir, "chapters.txt");
      fs.writeFileSync(
        chaptersPath,
        chapters.map((c) => `${c.timestamp} ${c.title}`).join("\n") + "\n",
        "utf8"
      );

      // 7. Final mux (+ optional PlayRes-locked burned-in ASS subtitles)
      const finalVideoPath = path.join(buildDir, "video.mp4");
      const burnIn = Boolean(sb.captions && sb.captions.burnIn && chunkedCues.length > 0);
      if (burnIn) {
        const escapedAss = assPath.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
        runFfmpeg(ffmpegBin, [
          "-y",
          "-i",
          concatVideoPath,
          "-i",
          masterAudioPath,
          "-vf",
          `ass='${escapedAss}'`,
          "-c:v",
          "libx264",
          "-preset",
          useQuality === "final" ? "medium" : "ultrafast",
          "-crf",
          useQuality === "final" ? "18" : "23",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "copy",
          "-movflags",
          "+faststart",
          finalVideoPath,
        ]);
      } else {
        runFfmpeg(ffmpegBin, [
          "-y",
          "-i",
          concatVideoPath,
          "-i",
          masterAudioPath,
          "-c:v",
          "copy",
          "-c:a",
          "copy",
          "-movflags",
          "+faststart",
          finalVideoPath,
        ]);
      }

      emitProgress({ stage: "thumbnails", percent: 93, sceneTotal: activeScenes.length });

      // 8. Render thumbnail.png & contact-sheet.png
      let bgFramePath = "";
      if (sb.thumbnail && sb.thumbnail.bgImage && fs.existsSync(path.join(proj.assetsDir, path.basename(sb.thumbnail.bgImage)))) {
        bgFramePath = path.join(proj.assetsDir, path.basename(sb.thumbnail.bgImage));
      } else {
        const bgIdx = sb.thumbnail && sb.thumbnail.bgSceneId
          ? Math.max(0, timeline.findIndex((t) => t.sceneId === sb.thumbnail.bgSceneId))
          : Math.min(1, sceneVideos.length - 1);
        const targetMp4 = sceneVideos[bgIdx] || sceneVideos[0];
        const targetSeg = timeline[bgIdx] || timeline[0];
        if (targetMp4 && fs.existsSync(targetMp4)) {
          bgFramePath = path.join(workDir, "thumb-bg.png");
          const thumbAt = Math.max(0.5, ((targetSeg && targetSeg.durationSec) || 2) * 0.45).toFixed(2);
          try {
            runFfmpeg(ffmpegBin, ["-y", "-ss", thumbAt, "-i", targetMp4, "-frames:v", "1", bgFramePath]);
          } catch {}
        }
      }

      await renderer.renderThumbnail({
        thumbnail: sb.thumbnail || { title: sb.title },
        bgImagePath: bgFramePath,
        outPng: path.join(buildDir, "thumbnail.png"),
      });

      await renderer.renderContactSheet({
        timeline,
        sceneVideos,
        finalVideoPath,
        outPng: path.join(buildDir, "contact-sheet.png"),
        workDir,
        width,
        height,
        format: sb.format,
      });

      const buildManifest = {
        revision: rev,
        rendererVersion: RENDERER_VERSION,
        quality: useQuality,
        format: sb.format,
        width,
        height,
        fps,
        durationSec: Number(cursorSec.toFixed(2)),
        sceneCount: timeline.length,
        cachedAudioCount: timeline.filter((t) => t.audioCached).length,
        cachedVideoCount: timeline.filter((t) => t.videoCached).length,
        voiceModeRequested: voiceCfg.mode,
        voiceIdRequested: voiceCfg.voiceId,
        fallbacks,
        captionsSummary: {
          burnIn,
          style: (sb.captions && sb.captions.style) || "bottom",
          rawCueCount: srtEntries.length,
          chunkCount: chunkedCues.length,
          hasAss: fs.existsSync(assPath),
        },
        sfxSummary,
        chapters,
        timeline,
        note: String(note || "").trim(),
        renderMs: Date.now() - startedAt,
        builtAt: new Date().toISOString(),
      };

      fs.writeFileSync(path.join(buildDir, "timeline.json"), JSON.stringify(timeline, null, 2) + "\n", "utf8");
      fs.writeFileSync(path.join(buildDir, "build.json"), JSON.stringify(buildManifest, null, 2) + "\n", "utf8");

      // 9. Run automated voice, story & visual consistency audit
      try {
        const refreshedProj = { ...proj, buildsDir: proj.buildsDir, audioCacheDir: proj.audioCacheDir, videoGraph, storyboard: sb };
        const auditReport = auditBuild({
          project: refreshedProj,
          revision: rev,
          ffmpegBin,
          brand: projectBrand,
          pronunciationMap,
        });
        fs.writeFileSync(path.join(buildDir, "audit.json"), JSON.stringify(auditReport, null, 2) + "\n", "utf8");
        buildManifest.consistency = {
          score: auditReport.score,
          grade: auditReport.grade,
          passed: auditReport.passed,
          failCount: auditReport.failCount,
          warnCount: auditReport.warnCount,
          summaryMetrics: auditReport.summaryMetrics,
        };
        fs.writeFileSync(path.join(buildDir, "build.json"), JSON.stringify(buildManifest, null, 2) + "\n", "utf8");
      } catch {}

      // 10. Post-render random-sampling QA ("Bullshit Detector") + automatic feedback piping
      if (!skipQa) {
        try {
          const refreshedProj = { ...proj, buildsDir: proj.buildsDir, audioCacheDir: proj.audioCacheDir, videoGraph, storyboard: sb };
          const qaReport = runRandomQaSample({
            project: refreshedProj,
            revision: rev,
            sampleCount: qaSampleCount,
            seed: qaSeed,
            ffmpegBin,
          });
          if (autoPipeQaFeedback !== false && Array.isArray(qaReport.findings) && qaReport.findings.some((f) => f.severity === "fail")) {
            pipeQaFindingsToFeedback({ store, projectId, qaReport, includeWarnings: false });
          }
          buildManifest.qa = {
            score: qaReport.score,
            grade: qaReport.grade,
            verdict: qaReport.verdict,
            passed: qaReport.passed,
            sampleCount: qaReport.sampleCount,
            failCount: qaReport.failCount,
            warnCount: qaReport.warnCount,
            seed: qaReport.seed,
            pipedFeedbackCount: (qaReport.pipedFeedbackIds || []).length,
          };
          fs.writeFileSync(path.join(buildDir, "build.json"), JSON.stringify(buildManifest, null, 2) + "\n", "utf8");
          store.emitter.emit("qa", { projectId, revision: rev, qa: buildManifest.qa });
        } catch {}
      }

      store.updateMeta(projectId, {
        status: "rendered",
        lastRevision: rev,
      });

      emitProgress({ stage: "done", percent: 100, build: buildManifest });
      return buildManifest;
    } catch (err) {
      try {
        if (!fs.existsSync(path.join(buildDir, "video.mp4"))) {
          fs.rmSync(buildDir, { recursive: true, force: true });
        }
      } catch {}
      emitProgress({ stage: "error", error: err && err.message ? err.message : String(err) });
      throw err;
    } finally {
      activeBuilds.delete(projectId);
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {}
    }
  }

  async function prepareProjectAudio(projectId, { voiceModeOverride = null, voiceIdOverride = null } = {}) {
    const proj = store.getProject(projectId);
    if (!proj || !proj.storyboard) {
      return { ok: false, error: `Project '${projectId}' not found`, scenes: {} };
    }
    const sb = proj.storyboard;
    const activeScenes = (sb.scenes || []).filter((s) => s && !s.skipped);
    fs.mkdirSync(proj.audioCacheDir, { recursive: true });
    const pronunciationMap = store.getPronunciation();
    const voiceCfg = {
      mode: voiceModeOverride || (sb.voice && sb.voice.mode) || "kokoro",
      voiceId: voiceIdOverride !== null && voiceIdOverride !== undefined ? voiceIdOverride : (sb.voice && sb.voice.voiceId) || "",
      engine: (sb.voice && sb.voice.engine) || "chatterbox",
      emotion: (sb.voice && sb.voice.emotion) || "passionate",
      speed: (sb.voice && sb.voice.speed) || 1.0,
    };
    const voiceLock = sb.voiceLock || { enforce: true, allowPitchShift: false };
    const anchorSeed = Number.isFinite(Number(voiceLock.anchorSeed)) ? Math.floor(Number(voiceLock.anchorSeed)) : 42;
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-prep-audio-"));
    const scenesOut = {};
    try {
      for (let i = 0; i < activeScenes.length; i++) {
        const sc = activeScenes[i];
        const wantsNativeAudio = Boolean(sc.useNativeAudio || (sc.visual && sc.visual.nativeAudio));
        if (wantsNativeAudio) continue;
        const sceneSpeed = (sc.voice && sc.voice.speed) || sc.speed || voiceCfg.speed || 1.0;
        const sceneEmotion = (sc.voice && sc.voice.emotion) || sc.emotion || voiceCfg.emotion || "neutral";
        const sceneEngine = (sc.voice && sc.voice.engine) || sc.engine || voiceCfg.engine || "chatterbox";
        const sceneVoiceMode = (sc.voice && sc.voice.mode) || sc.voiceMode || voiceCfg.mode;
        const sceneVoiceId = sc.voice && sc.voice.voiceId !== undefined ? sc.voice.voiceId : sc.voiceId !== undefined ? sc.voiceId : voiceCfg.voiceId;
        const hasExplicitSceneSeed = sc.seed !== undefined && sc.seed !== null && Number.isFinite(Number(sc.seed));
        const effectiveSeed = hasExplicitSceneSeed ? Math.floor(Number(sc.seed)) : anchorSeed;
        const audioHash = sha256Json({
          voiceMarkupVersion: VOICE_MARKUP_VERSION,
          narration: sc.narration,
          mode: sceneVoiceMode,
          voiceId: sceneVoiceId,
          engine: sceneEngine,
          emotion: sceneEmotion,
          speed: sceneSpeed,
          seed: effectiveSeed,
          voiceLock,
          pronunciationMap,
        });
        const cachedWav = path.join(proj.audioCacheDir, `${audioHash}.wav`);
        const cachedAlign = path.join(proj.audioCacheDir, `${audioHash}.align.json`);
        if (fs.existsSync(cachedWav) && fs.existsSync(cachedAlign)) {
          const saved = JSON.parse(fs.readFileSync(cachedAlign, "utf8"));
          scenesOut[sc.id] = {
            durationSec: saved.durationSec || voiceClient.probeWavDurationSec(cachedWav),
            words: saved.segments || [],
            wavPath: cachedWav,
            pacingAdjustment: saved.pacingAdjustment || null,
            cached: true,
          };
          continue;
        }
        const res = await voiceClient.synthesize({
          text: sc.narration,
          mode: sceneVoiceMode,
          voiceId: sceneVoiceId,
          engine: sceneEngine,
          emotion: sceneEmotion,
          speed: sceneSpeed,
          seed: effectiveSeed,
          pronunciationMap,
          voiceLock,
        });
        let wavBuf = res.wavBuffer;
        const tryWav = path.join(workDir, `p-${i}.wav`);
        fs.writeFileSync(tryWav, wavBuf);
        let dur = voiceClient.probeWavDurationSec(tryWav) || res.durationSec || 2.0;
        let pacingAdjustment = null;
        if (!sb.pacing || sb.pacing.enforce !== false) {
          const wordCount = countSpokenWords(sc.narration);
          const plan = solveClosedLoopAudioPlan({ wordCount, measuredDurSec: dur, pacingCfg: sb.pacing || {}, rawNarration: sc.narration });
          if (plan.action !== "accept" && typeof voiceClient.timeStretchWav === "function") {
            const stretched = voiceClient.timeStretchWav(wavBuf, plan.atempoFactor, { ffmpegBin });
            if (stretched && stretched.length > 44) {
              wavBuf = stretched;
              fs.writeFileSync(tryWav, wavBuf);
              dur = voiceClient.probeWavDurationSec(pWavPath(tryWav)) || dur / plan.atempoFactor;
              pacingAdjustment = {
                rawWpm: plan.measuredWpm,
                effectiveWpm: Number(((60 * wordCount) / Math.max(0.1, dur)).toFixed(1)),
                action: "atempo",
                atempoFactor: plan.atempoFactor,
                insertPauseSec: 0,
              };
            }
          }
        }
        const alignRes = typeof voiceClient.alignCaptionsDetailed === "function"
          ? await voiceClient.alignCaptionsDetailed(tryWav, sc.narration, dur)
          : { segments: await voiceClient.alignCaptions(tryWav, sc.narration, dur), asrSegments: [], asrText: "", usedWhisper: false };
        fs.writeFileSync(cachedWav, wavBuf);
        fs.writeFileSync(
          cachedAlign,
          JSON.stringify(
            {
              durationSec: dur,
              segments: alignRes.segments || [],
              asrText: alignRes.asrText || "",
              asrSegments: alignRes.asrSegments || [],
              usedWhisper: Boolean(alignRes.usedWhisper),
              takeScore: 100,
              attempts: 1,
              ...(pacingAdjustment ? { pacingAdjustment } : {}),
              meta: { mode: res.mode, voiceId: res.voiceId, engine: res.engine || sceneEngine, fallbackReason: res.fallbackReason || null },
            },
            null,
            2
          ),
          "utf8"
        );
        scenesOut[sc.id] = {
          durationSec: dur,
          words: alignRes.segments || [],
          wavPath: cachedWav,
          pacingAdjustment,
          cached: false,
        };
      }
      return { ok: true, scenes: scenesOut };
    } finally {
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {}
    }
  }

  function pWavPath(p) { return p; }

  return {
    activeBuilds,
    prepareProjectAudio,
    buildProject,
  };
}

module.exports = {
  sha256Json,
  collectHtmlSrcHashes,
  formatSrtTime,
  formatChapterTime,
  getDimensions,
  createAssembler,
};
