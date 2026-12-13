"use strict";

const { spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { findBin } = require("./voice-client");
const { computeAudioEnvelope } = require("./audio-envelope");
const { ensureSfxPack, buildSfxMixPlan } = require("./sfx-engine");
const { auditBuild } = require("./consistency-auditor");

const RENDERER_VERSION = 6;
const VOICE_MARKUP_VERSION = 3;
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
} = {}) {
  const activeBuilds = new Map();

  async function buildProject(projectId, { quality = "draft", voiceModeOverride = null, voiceIdOverride = null, note = "" } = {}) {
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
      const sceneVideos = [];
      const sceneAudioParts = [];
      const outXfadeDurs = [];
      const srtEntries = [];
      const chapters = [];
      const fallbacks = [];
      let cursorSec = 0;
      let lastChapter = "";

      // Pre-compute speech/pause durations? Pause is known from sc, speechDur comes from synthesis.
      // We determine each scene's outgoing xfade overlap once speechDur is known;
      // if scene i transitions via xfade into scene i+1, scene i renders with +XFADE_DUR tail.
      for (let i = 0; i < activeScenes.length; i++) {
        const sc = activeScenes[i];
        const sceneSpeed = sc.speed || voiceCfg.speed || 1.0;
        const sceneEmotion = sc.emotion || voiceCfg.emotion || "neutral";
        const sceneEngine = sc.engine || voiceCfg.engine || "chatterbox";
        const voiceLock = sb.voiceLock || { enforce: true, allowPitchShift: false };

        // 1. Content-hashed audio synthesis
        const audioHash = sha256Json({
          voiceMarkupVersion: VOICE_MARKUP_VERSION,
          narration: sc.narration,
          mode: voiceCfg.mode,
          voiceId: voiceCfg.voiceId,
          engine: sceneEngine,
          emotion: sceneEmotion,
          speed: sceneSpeed,
          seed: voiceLock.enforce !== false && voiceLock.anchorSeed !== undefined ? voiceLock.anchorSeed : sc.seed,
          voiceLock,
          pronunciationMap,
        });
        const cachedWav = path.join(proj.audioCacheDir, `${audioHash}.wav`);
        const cachedAlign = path.join(proj.audioCacheDir, `${audioHash}.align.json`);

        let audioCached = false;
        let speechDur = 0;
        let alignSegs = [];
        let synthMeta = { mode: voiceCfg.mode, voiceId: voiceCfg.voiceId, fallbackReason: null };

        if (fs.existsSync(cachedWav) && fs.existsSync(cachedAlign)) {
          audioCached = true;
          const savedAlign = JSON.parse(fs.readFileSync(cachedAlign, "utf8"));
          speechDur = savedAlign.durationSec || voiceClient.probeWavDurationSec(cachedWav);
          alignSegs = savedAlign.segments || [];
          synthMeta = savedAlign.meta || synthMeta;
        } else {
          emitProgress({
            stage: "voice",
            sceneIndex: i + 1,
            sceneTotal: activeScenes.length,
            sceneId: sc.id,
            percent: Math.round(5 + (i / activeScenes.length) * 35),
          });
          const res = await voiceClient.synthesize({
            text: sc.narration,
            mode: voiceCfg.mode,
            voiceId: voiceCfg.voiceId,
            engine: sceneEngine,
            emotion: sceneEmotion,
            speed: sceneSpeed,
            seed: sc.seed,
            pronunciationMap,
            voiceLock,
          });
          fs.writeFileSync(cachedWav, res.wavBuffer);
          speechDur = voiceClient.probeWavDurationSec(cachedWav) || res.durationSec || 2.0;
          alignSegs = await voiceClient.alignCaptions(cachedWav, sc.narration, speechDur);
          synthMeta = {
            mode: res.mode,
            voiceId: res.voiceId,
            engine: res.engine || sceneEngine,
            emotions: res.emotions || [],
            fallbackReason: res.fallbackReason || null,
          };
          fs.writeFileSync(
            cachedAlign,
            JSON.stringify({ durationSec: speechDur, segments: alignSegs, meta: synthMeta }, null, 2),
            "utf8"
          );
        }

        if (synthMeta.fallbackReason) {
          fallbacks.push({ sceneId: sc.id, reason: synthMeta.fallbackReason });
        }

        const pauseSec = Math.max(0, Number(sc.pauseAfterSec !== undefined ? sc.pauseAfterSec : 0.35));
        const totalSceneDur = Number((speechDur + pauseSec).toFixed(3));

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

        const visualHash = sha256Json({
          rendererVersion: RENDERER_VERSION,
          visual: sc.visual,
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
          audioCached,
          videoCached,
          voiceMode: synthMeta.mode,
          voiceId: synthMeta.voiceId,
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
            filterParts.push(`${curLabel}${nextLabel}concat=n=2:v=1:a=0${outLabel}`);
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

      const musicTrack = sb.music && sb.music.track ? sb.music.track : "";
      if (path.basename(musicTrack) === "ambient-tech.wav") {
        ensureAmbientMusicTrack(store.musicDir, ffmpegBin);
      }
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

      // 6. Write captions.srt & chapters.txt
      const srtPath = path.join(buildDir, "captions.srt");
      const srtBody = srtEntries
        .map((c, idx) => `${idx + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}\n${c.text}\n`)
        .join("\n");
      fs.writeFileSync(srtPath, srtBody, "utf8");

      const chaptersPath = path.join(buildDir, "chapters.txt");
      fs.writeFileSync(
        chaptersPath,
        chapters.map((c) => `${c.timestamp} ${c.title}`).join("\n") + "\n",
        "utf8"
      );

      // 7. Final mux (+ optional burned-in subtitles)
      const finalVideoPath = path.join(buildDir, "video.mp4");
      const burnIn = Boolean(sb.captions && sb.captions.burnIn && srtEntries.length > 0);
      if (burnIn) {
        const escapedSrt = srtPath.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
        runFfmpeg(ffmpegBin, [
          "-y",
          "-i",
          concatVideoPath,
          "-i",
          masterAudioPath,
          "-vf",
          `subtitles='${escapedSrt}':force_style='FontSize=22,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=3,Outline=1,MarginV=36'`,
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
        outPng: path.join(buildDir, "contact-sheet.png"),
        workDir,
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
        const refreshedProj = { ...proj, buildsDir, audioCacheDir: proj.audioCacheDir, storyboard: sb };
        const auditReport = auditBuild({ project: refreshedProj, revision: rev, ffmpegBin });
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

      store.updateMeta(projectId, {
        status: "rendered",
        lastRevision: rev,
      });

      emitProgress({ stage: "done", percent: 100, build: buildManifest });
      return buildManifest;
    } catch (err) {
      emitProgress({ stage: "error", error: err && err.message ? err.message : String(err) });
      throw err;
    } finally {
      activeBuilds.delete(projectId);
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {}
    }
  }

  return {
    activeBuilds,
    buildProject,
  };
}

module.exports = {
  sha256Json,
  formatSrtTime,
  formatChapterTime,
  getDimensions,
  createAssembler,
};
