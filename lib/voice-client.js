"use strict";

const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EMOTION_PRESETS, extractEmotions, parseVoiceScript, stripVoiceMarkup, enforceVoiceLock } = require("./voice-markup");

function findBin(name, envKey) {
  const candidates = [
    envKey ? process.env[envKey] : "",
    path.join(os.homedir(), ".local", "bin", name),
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {}
  }
  if (name === "ffmpeg") {
    const msPw = path.join(os.homedir(), ".cache", "ms-playwright");
    try {
      if (fs.existsSync(msPw)) {
        for (const ent of fs.readdirSync(msPw)) {
          if (ent.startsWith("ffmpeg-")) {
            const cand = path.join(msPw, ent, "ffmpeg-linux");
            if (fs.existsSync(cand)) return cand;
          }
        }
      }
    } catch {}
  }
  return name;
}

function resolveGpuHost() {
  if (process.env.GPU_HOST) return process.env.GPU_HOST.trim();
  try {
    const cfgPath = path.join(os.homedir(), ".cluster", "video-config.json");
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
      if (cfg && cfg.gpuHost) return String(cfg.gpuHost).trim();
    }
  } catch {}
  try {
    const peersPath = path.join(os.homedir(), ".cluster", "peers.json");
    if (fs.existsSync(peersPath)) {
      const pd = JSON.parse(fs.readFileSync(peersPath, "utf8"));
      const peers = Array.isArray(pd) ? pd : pd.peers || pd.nodes || Object.values(pd || {});
      const gpuPeer =
        peers.find((n) => n && Array.isArray(n.roles) && n.roles.includes("gpu") && (n.lanIp || n.tailscaleIp || n.ip)) ||
        peers.find(
          (n) =>
            n &&
            Array.isArray(n.roles) &&
            n.roles.includes("docker") &&
            n.roles.includes("worker") &&
            (n.lanIp || n.tailscaleIp || n.ip)
        );
      if (gpuPeer) return gpuPeer.lanIp || gpuPeer.tailscaleIp || gpuPeer.ip;
    }
  } catch {}
  const invCandidates = [
    path.resolve(__dirname, "..", "..", "..", "inventory", "nodes.json"),
    process.env.POCKET_CLOUD_REPO ? path.join(process.env.POCKET_CLOUD_REPO, "inventory", "nodes.json") : "",
  ].filter(Boolean);
  for (const invPath of invCandidates) {
    try {
      if (!fs.existsSync(invPath)) continue;
      const data = JSON.parse(fs.readFileSync(invPath, "utf8"));
      const nodes = Array.isArray(data) ? data : data.nodes || Object.values(data || {});
      const gpuNode =
        nodes.find((n) => n && Array.isArray(n.roles) && n.roles.includes("gpu") && (n.lanIp || n.tailscaleIp || n.ip)) ||
        nodes.find(
          (n) =>
            n &&
            Array.isArray(n.roles) &&
            n.roles.includes("docker") &&
            n.roles.includes("worker") &&
            (n.lanIp || n.tailscaleIp || n.ip)
        );
      if (gpuNode) {
        return gpuNode.lanIp || gpuNode.tailscaleIp || gpuNode.ip;
      }
    } catch {}
  }
  return "127.0.0.1";
}

function applyPronunciation(text, pronunciationMap = {}) {
  let out = String(text || "");
  const entries = Object.entries(pronunciationMap || {}).sort((a, b) => b[0].length - a[0].length);
  for (const [term, phonetic] of entries) {
    if (!term || !phonetic) continue;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b${escaped}\\b`, "gi");
    out = out.replace(re, phonetic);
  }
  return out;
}

function probeWavDurationSec(wavPath, ffprobeBin = findBin("ffprobe", "FFPROBE_BIN")) {
  try {
    const out = execFileSync(
      ffprobeBin,
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", wavPath],
      { encoding: "utf8", timeout: 10000 }
    );
    const val = parseFloat(String(out || "").trim());
    if (Number.isFinite(val) && val > 0) return Number(val.toFixed(3));
  } catch {}
  // Fallback WAV PCM header calculation if ffprobe unavailable
  try {
    const buf = fs.readFileSync(wavPath);
    if (buf.length > 44 && buf.toString("ascii", 0, 4) === "RIFF") {
      const byteRate = buf.readUInt32LE(28) || 48000;
      const dataBytes = buf.length - 44;
      return Number(Math.max(0.1, dataBytes / byteRate).toFixed(3));
    }
  } catch {}
  return 1.0;
}

function proportionalSegments(text, durationSec) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const totalChars = words.reduce((s, w) => s + w.length, 0) || 1;
  const segments = [];
  let cursor = 0;
  let bucket = [];
  let bucketChars = 0;
  let bucketStart = 0;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const wDur = (w.length / totalChars) * durationSec;
    bucket.push(w);
    bucketChars += w.length;
    cursor += wDur;
    const endSentence = /[.!?]$/.test(w);
    if (bucket.length >= 8 || endSentence || i === words.length - 1) {
      segments.push({
        start: Number(bucketStart.toFixed(3)),
        end: Number(Math.min(durationSec, cursor).toFixed(3)),
        text: bucket.join(" "),
      });
      bucket = [];
      bucketChars = 0;
      bucketStart = cursor;
    }
  }
  return segments;
}

function createVoiceClient({
  voiceCloneUrl,
  kokoroUrl,
  whisperUrl,
  fetchFn = globalThis.fetch,
  ffprobeBin = findBin("ffprobe", "FFPROBE_BIN"),
} = {}) {
  const hostIp = resolveGpuHost();
  const cloneBase = (voiceCloneUrl || process.env.VOICE_CLONE_URL || `http://${hostIp}:8881`).replace(/\/+$/, "");
  const kokoroBase = (kokoroUrl || process.env.KOKORO_TTS_URL || `http://${hostIp}:8880`).replace(/\/+$/, "");
  const whisperBase = (whisperUrl || process.env.WHISPER_URL || `http://${hostIp}:8787`).replace(/\/+$/, "");

  async function getHealth() {
    const out = {
      cloneUrl: cloneBase,
      kokoroUrl: kokoroBase,
      whisperUrl: whisperBase,
      clone: { ok: false },
      kokoro: { ok: false },
      whisper: { ok: false },
    };
    const check = async (url, timeoutMs = 4000) => {
      try {
        const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) return { ok: false, status: res.status };
        const json = await res.json().catch(() => ({}));
        return { ok: true, ...json };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : "unreachable" };
      }
    };
    const [c, k, w] = await Promise.all([
      check(`${cloneBase}/health`),
      check(`${kokoroBase}/v1/audio/voices`),
      check(`${whisperBase}/health`),
    ]);
    out.clone = c;
    out.kokoro = { ok: Boolean(k.ok), voiceCount: Array.isArray(k.voices) ? k.voices.length : 0 };
    out.whisper = w;
    return out;
  }

  async function listVoices() {
    let cloned = [];
    let kokoro = [];
    let cloneOk = false;
    let kokoroOk = false;
    try {
      const res = await fetchFn(`${cloneBase}/v1/voices`, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = await res.json();
        cloned = Array.isArray(data.voices) ? data.voices : [];
        cloneOk = true;
      }
    } catch {}
    try {
      const res = await fetchFn(`${kokoroBase}/v1/audio/voices`, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = await res.json();
        kokoro = (Array.isArray(data.voices) ? data.voices : []).map((v) =>
          typeof v === "string" ? { id: v, name: v } : v
        );
        kokoroOk = true;
      }
    } catch {}
    return { ok: cloneOk || kokoroOk, cloneOk, kokoroOk, cloned, kokoro };
  }

  async function enrollVoice({ name, voiceId = "", transcript = "", audioBuffer, ext = ".wav" } = {}) {
    if (!audioBuffer || !audioBuffer.length) {
      throw Object.assign(new Error("Missing audioBuffer for voice enrollment"), { statusCode: 400 });
    }
    const payload = {
      name: String(name || voiceId || "My Voice").trim(),
      voiceId: String(voiceId || "").trim() || undefined,
      transcript: String(transcript || "").trim() || undefined,
      audioBase64: Buffer.from(audioBuffer).toString("base64"),
      ext,
    };
    const res = await fetchFn(`${cloneBase}/v1/voices`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(60000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(data.detail || data.error || `Enroll failed (${res.status})`), {
        statusCode: res.status || 502,
      });
    }
    return data.voice || data;
  }

  async function deleteVoice(voiceId) {
    const res = await fetchFn(`${cloneBase}/v1/voices/${encodeURIComponent(voiceId)}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(data.detail || `Delete failed (${res.status})`), { statusCode: res.status });
    }
    return data;
  }

  function stitchAndPolishSegments(parts, ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN")) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-stitch-"));
    try {
      const partFiles = [];
      for (let i = 0; i < parts.length; i++) {
        const pt = parts[i];
        const outP = path.join(tmpDir, `p-${i}.wav`);
        if (pt.kind === "pause") {
          const dur = Math.max(0.05, Math.min(4.0, Number(pt.durationSec) || 0.3));
          execFileSync(
            ffmpegBin,
            ["-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", dur.toFixed(3), "-c:a", "pcm_s16le", outP],
            { stdio: "pipe", timeout: 15000 }
          );
          partFiles.push(outP);
        } else if (pt.wavBuffer && pt.wavBuffer.length > 44) {
          const rawP = path.join(tmpDir, `raw-${i}.wav`);
          fs.writeFileSync(rawP, pt.wavBuffer);
          // Level each chunk to -18 LUFS and add 12ms/15ms edge fades so sound chunks flow seamlessly
          const eqFilter =
            pt.eq === "intimate"
              ? "highpass=f=90,equalizer=f=220:t=q:w=1.1:g=2.4,lowpass=f=7500"
              : pt.eq === "warm"
                ? "highpass=f=75,equalizer=f=180:t=q:w=1.1:g=2.0"
                : "highpass=f=75";
          const fadeFilter = "afade=t=in:st=0:d=0.012,areverse,afade=t=in:st=0:d=0.015,areverse,aresample=24000";
          try {
            execFileSync(
              ffmpegBin,
              ["-y", "-i", rawP, "-af", `${eqFilter},loudnorm=I=-18:TP=-2.0:LRA=9,${fadeFilter}`, "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", outP],
              { stdio: "pipe", timeout: 20000 }
            );
          } catch {
            execFileSync(
              ffmpegBin,
              ["-y", "-i", rawP, "-af", `${eqFilter},${fadeFilter}`, "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", outP],
              { stdio: "pipe", timeout: 20000 }
            );
          }
          partFiles.push(outP);
        }
      }
      if (!partFiles.length) return null;
      const listPath = path.join(tmpDir, "list.txt");
      fs.writeFileSync(listPath, partFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"), "utf8");
      const rawMerged = path.join(tmpDir, "merged.wav");
      execFileSync(ffmpegBin, ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", rawMerged], {
        stdio: "pipe",
        timeout: 20000,
      });

      const polished = path.join(tmpDir, "polished.wav");
      try {
        execFileSync(
          ffmpegBin,
          [
            "-y",
            "-i",
            rawMerged,
            "-af",
            "highpass=f=75,equalizer=f=180:t=q:w=1.2:g=1.6,equalizer=f=3200:t=q:w=1.4:g=2.0,acompressor=threshold=-18dB:ratio=2.4:attack=12:release=120,aresample=24000",
            "-ac",
            "1",
            "-ar",
            "24000",
            "-c:a",
            "pcm_s16le",
            polished,
          ],
          { stdio: "pipe", timeout: 20000 }
        );
        return fs.readFileSync(polished);
      } catch {
        return fs.readFileSync(rawMerged);
      }
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  }

  async function synthesize({
    text,
    mode = "kokoro",
    voiceId = "",
    speed = 1.0,
    seed = 42,
    pronunciationMap = {},
    engine = "chatterbox",
    emotion = "neutral",
    exaggeration = null,
    cfgWeight = null,
    temperature = null,
    pitchSemitones = null,
    voiceLock = null,
  } = {}) {
    const parsed = parseVoiceScript(text, {
      emotion,
      speed,
      exaggeration,
      cfgWeight,
      temperature,
      pitchSemitones,
    });
    const lockedSegments = voiceLock ? enforceVoiceLock(parsed.segments, voiceLock) : enforceVoiceLock(parsed.segments, {});
    const cleanText = parsed.cleanText || String(text || "").trim();
    const speechSegs = lockedSegments.filter((s) => s.kind === "speech");
    if (!speechSegs.length) {
      throw Object.assign(new Error("Narration text is empty after tag parsing"), { statusCode: 400 });
    }

    let usedMode = mode === "cloned" ? "cloned" : "kokoro";
    let usedVoiceId = String(voiceId || "").trim();
    let usedEngine = String(engine || "chatterbox").trim().toLowerCase() === "f5tts" ? "f5tts" : "chatterbox";
    let fallbackReason = null;

    if (usedMode === "cloned") {
      if (!usedVoiceId) {
        const listed = await listVoices();
        if (listed.cloned.length > 0) {
          usedVoiceId = listed.cloned[0].id;
        } else {
          usedMode = "kokoro";
          usedVoiceId = "am_michael";
          fallbackReason = "no-cloned-voice-enrolled";
        }
      }
    }

    if (usedMode === "cloned") {
      try {
        const useAnchor = voiceLock && voiceLock.enforce !== false && Number.isFinite(Number(voiceLock.anchorSeed));
        const baseSeed = useAnchor
          ? Math.floor(Number(voiceLock.anchorSeed))
          : (Number.isFinite(Number(seed)) ? Math.floor(Number(seed)) : 42);
        const synthesizedParts = [];
        let speechIdx = 0;

        for (const seg of lockedSegments) {
          if (seg.kind === "pause") {
            synthesizedParts.push(seg);
            continue;
          }
          const spokenChunk = applyPronunciation(seg.text, pronunciationMap);
          const chunkSeed = useAnchor ? baseSeed : baseSeed + speechIdx * 17;
          const res = await fetchFn(`${cloneBase}/v1/synthesize`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              voiceId: usedVoiceId,
              text: spokenChunk,
              engine: usedEngine,
              emotion: seg.emotion,
              exaggeration: seg.exaggeration,
              cfgWeight: seg.cfgWeight,
              temperature: seg.temperature,
              pitchSemitones: seg.pitchSemitones,
              speed: Math.max(0.7, Math.min(1.4, Number(seg.speed) || 1.0)),
              seed: chunkSeed,
            }),
            signal: AbortSignal.timeout(180000),
          });
          speechIdx++;
          if (!res.ok) {
            const errText = await res.text().catch(() => "");
            throw new Error(`Voice clone HTTP ${res.status}: ${errText.slice(0, 180)}`);
          }
          const hdrEngine = res.headers && res.headers.get ? res.headers.get("x-voice-engine") : "";
          if (hdrEngine) usedEngine = hdrEngine;
          const wavBuffer = Buffer.from(await res.arrayBuffer());
          synthesizedParts.push({ kind: "speech", wavBuffer, eq: seg.eq || "studio" });
        }

        let finalWav = null;
        if (synthesizedParts.length === 1 && synthesizedParts[0].kind === "speech") {
          try {
            finalWav = stitchAndPolishSegments(synthesizedParts) || synthesizedParts[0].wavBuffer;
          } catch {
            finalWav = synthesizedParts[0].wavBuffer;
          }
        } else {
          finalWav = stitchAndPolishSegments(synthesizedParts);
        }

        if (!finalWav || !finalWav.length) {
          throw new Error("Empty synthesized WAV after stitching");
        }
        return {
          wavBuffer: finalWav,
          mode: "cloned",
          voiceId: usedVoiceId,
          engine: usedEngine,
          emotions: extractEmotions(text),
          durationSec: null,
          fallbackReason: null,
        };
      } catch (err) {
        fallbackReason = err && err.message ? err.message : "voice-clone-unavailable";
        usedMode = "kokoro";
        usedVoiceId = "am_michael";
      }
    }

    // Kokoro TTS (fast CPU baseline & automatic fallback)
    const spokenClean = applyPronunciation(cleanText, pronunciationMap);
    const kokoroVoice = usedVoiceId || "am_michael";
    const res = await fetchFn(`${kokoroBase}/v1/audio/speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "kokoro",
        voice: kokoroVoice,
        input: spokenClean,
        response_format: "wav",
        speed: Math.max(0.7, Math.min(1.4, Number(speed) || 1.0)),
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw Object.assign(new Error(`Kokoro TTS HTTP ${res.status}: ${errText.slice(0, 200)}`), { statusCode: 502 });
    }
    const wavBuffer = Buffer.from(await res.arrayBuffer());
    return {
      wavBuffer,
      mode: "kokoro",
      voiceId: kokoroVoice,
      engine: "kokoro",
      emotions: extractEmotions(text),
      durationSec: null,
      fallbackReason,
    };
  }

  async function alignCaptions(wavPath, rawDisplayText, durationSec) {
    const cleanDisplayText = stripVoiceMarkup(rawDisplayText);
    // Whisper verbose_json gives segment/word timestamps; fallback deterministically if unreachable
    try {
      const wavBytes = fs.readFileSync(wavPath);
      const form = new FormData();
      form.append("file", new Blob([wavBytes], { type: "audio/wav" }), "scene.wav");
      form.append("response_format", "verbose_json");
      const res = await fetchFn(`${whisperBase}/inference`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(30000),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.segments) && data.segments.length > 0) {
          // Use Whisper timing boundaries while keeping clean display text when 1 segment,
          // or clean segment phrasing when multi-segment
          if (data.segments.length === 1) {
            return [{ start: 0, end: durationSec, text: cleanDisplayText }];
          }
          return data.segments.map((seg) => ({
            start: Math.max(0, Number(seg.start) || 0),
            end: Math.min(durationSec, Math.max(Number(seg.end) || durationSec, Number(seg.start) || 0)),
            text: String(seg.text || "").trim(),
          })).filter((s) => s.text);
        }
      }
    } catch {}
    return proportionalSegments(cleanDisplayText, durationSec);
  }

  return {
    cloneBase,
    kokoroBase,
    whisperBase,
    ffprobeBin,
    getHealth,
    listVoices,
    enrollVoice,
    deleteVoice,
    synthesize,
    alignCaptions,
    probeWavDurationSec: (wavPath) => probeWavDurationSec(wavPath, ffprobeBin),
  };
}

module.exports = {
  findBin,
  resolveGpuHost,
  applyPronunciation,
  probeWavDurationSec,
  proportionalSegments,
  EMOTION_PRESETS,
  parseVoiceScript,
  stripVoiceMarkup,
  enforceVoiceLock,
  createVoiceClient,
};
