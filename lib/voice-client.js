"use strict";

const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EMOTION_PRESETS, extractEmotions, parseVoiceScript, stripVoiceMarkup, enforceVoiceLock } = require("./voice-markup");
const { expandSpokenGitHubUrls } = require("./brand-kit");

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
  let out = expandSpokenGitHubUrls(String(text || ""))
    .replace(/(^|\s)@([a-zA-Z0-9][a-zA-Z0-9_-]*)/g, "$1at $2")
    .replace(/\s*[—–]\s*/g, ", ");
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

function tokenizeCaptionWords(text) {
  const raw = String(text || "")
    .trim()
    .replace(/\s+([—–])\s+/g, "$1 ")
    .split(/\s+/)
    .filter(Boolean);
  const words = [];
  for (const tok of raw) {
    if (/^[—–\-.,!?;:]+$/.test(tok) && words.length) {
      words[words.length - 1] += tok === "—" || tok === "–" ? "" : tok;
    } else {
      words.push(tok);
    }
  }
  return words;
}

function balanceOrphanSegments(segs = []) {
  const out = segs.map((s) => ({ ...s }));
  for (let i = 0; i < out.length; i++) {
    const wc = String(out[i].text || "").trim().split(/\s+/).filter(Boolean).length;
    if (wc <= 1 && out.length > 1 && String(out[i].text || "").length <= 16) {
      const prevWc = i > 0 ? String(out[i - 1].text || "").trim().split(/\s+/).length : 99;
      const nextWc = i + 1 < out.length ? String(out[i + 1].text || "").trim().split(/\s+/).length : 99;
      if (i > 0 && prevWc <= nextWc && prevWc < 11) {
        out[i - 1].end = out[i].end;
        out[i - 1].text = `${out[i - 1].text} ${out[i].text}`.trim();
        out.splice(i, 1);
        i--;
      } else if (i + 1 < out.length && nextWc < 11) {
        out[i + 1].start = out[i].start;
        out[i + 1].text = `${out[i].text} ${out[i + 1].text}`.trim();
        out.splice(i, 1);
        i--;
      }
    }
  }
  return out;
}

function proportionalSegments(text, durationSec) {
  const words = tokenizeCaptionWords(text);
  if (!words.length) return [];
  const totalChars = words.reduce((s, w) => s + w.length, 0) || 1;
  const segments = [];
  let cursor = 0;
  let bucket = [];
  let bucketStart = 0;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const wDur = (w.length / totalChars) * durationSec;
    bucket.push(w);
    cursor += wDur;
    const endSentence = /[.!?]$/.test(w);
    if (bucket.length >= 8 || endSentence || i === words.length - 1) {
      segments.push({
        start: Number(bucketStart.toFixed(3)),
        end: Number(Math.min(durationSec, cursor).toFixed(3)),
        text: bucket.join(" "),
      });
      bucket = [];
      bucketStart = cursor;
    }
  }
  return balanceOrphanSegments(segments);
}

function mapDisplayTextToTimings(cleanDisplayText, rawWhisperSegs = [], durationSec = 1.0) {
  const words = tokenizeCaptionWords(cleanDisplayText);
  if (!words.length) return [];
  const validSegs = (Array.isArray(rawWhisperSegs) ? rawWhisperSegs : [])
    .map((seg) => ({
      start: Math.max(0, Number(seg.start) || 0),
      end: Math.min(durationSec, Math.max(Number(seg.end) || durationSec, (Number(seg.start) || 0) + 0.12)),
      wCount: Math.max(1, String(seg.text || "").trim().split(/\s+/).filter(Boolean).length),
    }))
    .filter((s) => s.end > s.start);

  if (validSegs.length <= 1) {
    return proportionalSegments(cleanDisplayText, durationSec);
  }

  const totalW = validSegs.reduce((acc, s) => acc + s.wCount, 0) || 1;
  const out = [];
  let cursor = 0;

  for (let i = 0; i < validSegs.length; i++) {
    const seg = validSegs[i];
    const targetEnd =
      i === validSegs.length - 1
        ? words.length
        : Math.min(words.length, Math.max(cursor + 1, Math.round(((i + 1 === validSegs.length ? totalW : validSegs.slice(0, i + 1).reduce((a, x) => a + x.wCount, 0)) / totalW) * words.length)));
    const slice = words.slice(cursor, targetEnd);
    cursor = targetEnd;
    if (!slice.length) continue;

    // Split evenly into balanced 1-2 line chunks (<=9 words per chunk) so there are no 1-word orphans
    const numParts = Math.max(1, Math.ceil(slice.length / 9));
    const chunkSize = Math.ceil(slice.length / numParts);
    if (numParts === 1) {
      out.push({ start: Number(seg.start.toFixed(3)), end: Number(seg.end.toFixed(3)), text: slice.join(" ") });
    } else {
      const subSpan = (seg.end - seg.start) / numParts;
      for (let partIdx = 0; partIdx < numParts; partIdx++) {
        const subWords = slice.slice(partIdx * chunkSize, (partIdx + 1) * chunkSize);
        if (!subWords.length) continue;
        const st = seg.start + partIdx * subSpan;
        const en = partIdx === numParts - 1 ? seg.end : Math.min(seg.end, st + subSpan);
        out.push({ start: Number(st.toFixed(3)), end: Number(en.toFixed(3)), text: subWords.join(" ") });
      }
    }
  }
  return out.length ? balanceOrphanSegments(out) : proportionalSegments(cleanDisplayText, durationSec);
}

const DEFAULT_PACING_PRIORS_PATH = path.join(os.homedir(), ".cluster", "data", "video-studio", "voice-pacing-priors.json");

function loadVoicePacingPriors(priorsPath = DEFAULT_PACING_PRIORS_PATH) {
  try {
    if (!priorsPath || !fs.existsSync(priorsPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(priorsPath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function getVoicePacingPrior({ voiceId = "", engine = "", clauseBucket = "multi" } = {}, priorsPath = DEFAULT_PACING_PRIORS_PATH) {
  const key = `${String(voiceId || "default").trim()}:${String(engine || "chatterbox").trim()}:${String(clauseBucket || "multi").trim()}`;
  const all = loadVoicePacingPriors(priorsPath);
  const entry = all[key];
  if (!entry || !Number.isFinite(Number(entry.wpm))) return null;
  return {
    key,
    wpm: Number(entry.wpm),
    speed: Number.isFinite(Number(entry.speed)) ? Number(entry.speed) : 0.96,
    samples: Number(entry.samples) || 1,
    updatedAt: entry.updatedAt || null,
  };
}

function recordVoicePacingPrior(
  { voiceId = "", engine = "", clauseBucket = "multi", measuredWpm = 0, speed = 0.96 } = {},
  priorsPath = DEFAULT_PACING_PRIORS_PATH
) {
  const wpm = Number(measuredWpm);
  if (!Number.isFinite(wpm) || wpm < 60 || wpm > 320 || !priorsPath) return null;
  const spd = Number.isFinite(Number(speed)) ? Math.max(0.6, Math.min(1.5, Number(speed))) : 0.96;
  const key = `${String(voiceId || "default").trim()}:${String(engine || "chatterbox").trim()}:${String(clauseBucket || "multi").trim()}`;
  const all = loadVoicePacingPriors(priorsPath);
  const prev = all[key];
  const alpha = 0.25;
  const next = prev && Number.isFinite(Number(prev.wpm))
    ? {
        wpm: Number((prev.wpm * (1 - alpha) + wpm * alpha).toFixed(1)),
        speed: Number(((Number(prev.speed) || spd) * (1 - alpha) + spd * alpha).toFixed(3)),
        samples: (Number(prev.samples) || 1) + 1,
        updatedAt: new Date().toISOString(),
      }
    : {
        wpm: Number(wpm.toFixed(1)),
        speed: Number(spd.toFixed(3)),
        samples: 1,
        updatedAt: new Date().toISOString(),
      };
  all[key] = next;
  try {
    fs.mkdirSync(path.dirname(priorsPath), { recursive: true });
    const tmp = `${priorsPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, priorsPath);
  } catch {}
  return { key, ...next };
}

function timeStretchWav(wavBuffer, atempoFactor, { ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN") } = {}) {
  if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length <= 44) return wavBuffer;
  const raw = Number(atempoFactor);
  const factor = Number.isFinite(raw) ? Math.max(0.82, Math.min(1.18, raw)) : 1.0;
  if (Math.abs(factor - 1.0) < 0.005) return wavBuffer;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-atempo-"));
  try {
    const inPath = path.join(tmpDir, "in.wav");
    const outPath = path.join(tmpDir, "out.wav");
    fs.writeFileSync(inPath, wavBuffer);
    execFileSync(
      ffmpegBin,
      [
        "-y",
        "-i",
        inPath,
        "-af",
        `atempo=${factor.toFixed(4)},aresample=24000`,
        "-ac",
        "1",
        "-ar",
        "24000",
        "-c:a",
        "pcm_s16le",
        outPath,
      ],
      { stdio: "pipe", timeout: 25000 }
    );
    const out = fs.readFileSync(outPath);
    return out && out.length > 44 ? out : wavBuffer;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

function createVoiceClient({
  voiceCloneUrl,
  kokoroUrl,
  whisperUrl,
  fetchFn = globalThis.fetch,
  ffprobeBin = findBin("ffprobe", "FFPROBE_BIN"),
  priorsPath = DEFAULT_PACING_PRIORS_PATH,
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

  function inspectWavPeakAmplitude(wavBuffer) {
    if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 48 || wavBuffer.toString("ascii", 0, 4) !== "RIFF") {
      return 0;
    }
    let pos = 12;
    let bitsPerSample = 16;
    let dataStart = 44;
    let dataSize = Math.max(0, wavBuffer.length - 44);
    while (pos + 8 <= wavBuffer.length) {
      const id = wavBuffer.toString("ascii", pos, pos + 4);
      const sz = wavBuffer.readUInt32LE(pos + 4);
      if (id === "fmt " && pos + 24 <= wavBuffer.length) {
        bitsPerSample = wavBuffer.readUInt16LE(pos + 22) || 16;
      } else if (id === "data") {
        dataStart = pos + 8;
        dataSize = Math.min(sz, wavBuffer.length - dataStart);
        break;
      }
      pos += 8 + sz + (sz % 2);
    }
    if (bitsPerSample !== 16 || dataSize < 4) return 0;
    let peak = 0;
    const end = Math.min(wavBuffer.length - 1, dataStart + dataSize);
    for (let i = dataStart; i + 1 < end; i += 2) {
      const a = Math.abs(wavBuffer.readInt16LE(i)) / 32768;
      if (a > peak) peak = a;
    }
    return peak;
  }

  /**
   * Strip an isolated short leading TTS mouth-click / breath artifact (<= 90ms low-energy burst
   * immediately followed by >= 180ms of silence before real speech onset).
   */
  function stripLeadingClickArtifact(wavBuffer, { ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN") } = {}) {
    if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 48 || wavBuffer.toString("ascii", 0, 4) !== "RIFF") {
      return wavBuffer;
    }
    let pos = 12;
    let sr = 24000;
    let channels = 1;
    let bitsPerSample = 16;
    let dataStart = 44;
    let dataSize = Math.max(0, wavBuffer.length - 44);
    while (pos + 8 <= wavBuffer.length) {
      const id = wavBuffer.toString("ascii", pos, pos + 4);
      const sz = wavBuffer.readUInt32LE(pos + 4);
      if (id === "fmt " && pos + 24 <= wavBuffer.length) {
        channels = wavBuffer.readUInt16LE(pos + 10) || 1;
        sr = wavBuffer.readUInt32LE(pos + 12) || 24000;
        bitsPerSample = wavBuffer.readUInt16LE(pos + 22) || 16;
      } else if (id === "data") {
        dataStart = pos + 8;
        dataSize = Math.min(sz, wavBuffer.length - dataStart);
        break;
      }
      pos += 8 + sz + (sz % 2);
    }
    if (bitsPerSample !== 16 || channels < 1 || sr < 8000) return wavBuffer;
    const frameBytes = channels * 2;
    const totalFrames = Math.floor(dataSize / frameBytes);
    if (totalFrames < sr * 0.8) return wavBuffer;

    const winFrames = Math.max(1, Math.round(sr * 0.01)); // 10ms bins
    const scanBins = Math.min(Math.floor(totalFrames / winFrames), 60); // first 600ms
    const binDb = [];
    for (let b = 0; b < scanBins; b++) {
      let sumSq = 0;
      const startF = b * winFrames;
      for (let f = 0; f < winFrames; f++) {
        const off = dataStart + (startF + f) * frameBytes;
        const v = wavBuffer.readInt16LE(off) / 32768;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / winFrames);
      binDb.push(rms > 1e-6 ? 20 * Math.log10(rms) : -120);
    }

    // Detect short leading artifact (0..90ms, max rms <= -26dB) followed by >= 180ms silence (<= -44dB) before real speech (> -34dB)
    let firstSilentIdx = -1;
    for (let b = 1; b <= Math.min(9, scanBins - 1); b++) {
      if (binDb[b] <= -44) {
        firstSilentIdx = b;
        break;
      }
    }
    if (firstSilentIdx < 1) return wavBuffer;
    const clickMaxDb = Math.max(...binDb.slice(0, firstSilentIdx));
    if (clickMaxDb > -26 || clickMaxDb < -52) return wavBuffer;

    let speechOnsetIdx = -1;
    for (let b = firstSilentIdx; b < scanBins; b++) {
      if (binDb[b] > -34) {
        speechOnsetIdx = b;
        break;
      }
    }
    const silenceBins = speechOnsetIdx >= 0 ? speechOnsetIdx - firstSilentIdx : 0;
    if (speechOnsetIdx < 0 || silenceBins < 18) return wavBuffer;

    const trimSec = Math.max(0.1, (speechOnsetIdx - 2) * 0.01);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-declick-"));
    try {
      const inWav = path.join(tmpDir, "in.wav");
      const outWav = path.join(tmpDir, "out.wav");
      fs.writeFileSync(inWav, wavBuffer);
      execFileSync(
        ffmpegBin,
        [
          "-y",
          "-ss",
          trimSec.toFixed(3),
          "-i",
          inWav,
          "-af",
          "afade=t=in:st=0:d=0.014,aresample=24000",
          "-ac",
          "1",
          "-ar",
          "24000",
          "-c:a",
          "pcm_s16le",
          outWav,
        ],
        { stdio: "pipe", timeout: 15000 }
      );
      if (fs.existsSync(outWav) && fs.statSync(outWav).size > 100) {
        return fs.readFileSync(outWav);
      }
      return wavBuffer;
    } catch {
      return wavBuffer;
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  }

  function trimSilenceGaps(
    wavBuffer,
    { maxSilenceSec = 0.32, edgeDurationSec = 0.04, thresholdDb = -42, ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN") } = {}
  ) {
    if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 48) return wavBuffer;
    const peak = inspectWavPeakAmplitude(wavBuffer);
    if (peak <= 0.02) {
      return wavBuffer;
    }
    const maxSil = Math.max(0.08, Math.min(2.0, Number(maxSilenceSec) || 0.32));
    const edgeDur = Math.max(0.01, Math.min(0.25, Number(edgeDurationSec) || 0.04));
    const thresh = Number.isFinite(Number(thresholdDb)) ? Number(thresholdDb) : -42;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-trim-"));
    try {
      const inWav = path.join(tmpDir, "in.wav");
      const outWav = path.join(tmpDir, "out.wav");
      fs.writeFileSync(inWav, wavBuffer);
      const filter = [
        `silenceremove=start_periods=1:start_duration=${edgeDur}:start_threshold=${thresh}dB:stop_periods=-1:stop_duration=${maxSil}:stop_threshold=${thresh}dB`,
        "areverse",
        `silenceremove=start_periods=1:start_duration=${edgeDur}:start_threshold=${thresh}dB`,
        "areverse",
      ].join(",");
      execFileSync(
        ffmpegBin,
        ["-y", "-i", inWav, "-af", filter, "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", outWav],
        { stdio: "pipe", timeout: 20000 }
      );
      if (fs.existsSync(outWav) && fs.statSync(outWav).size > 100) {
        const dur = probeWavDurationSec(outWav);
        if (dur >= 0.15) {
          return stripLeadingClickArtifact(fs.readFileSync(outWav), { ffmpegBin });
        }
      }
      return stripLeadingClickArtifact(wavBuffer, { ffmpegBin });
    } catch {
      return wavBuffer;
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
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
          const trimmedBuf = pt.trimSilence === false ? pt.wavBuffer : trimSilenceGaps(pt.wavBuffer, { ffmpegBin });
          fs.writeFileSync(rawP, trimmedBuf);
          // Smooth chunk boundaries cleanly without per-chunk single-pass loudnorm pumping
          const eqFilter =
            pt.eq === "intimate"
              ? "highpass=f=90,equalizer=f=220:t=q:w=1.1:g=2.0,lowpass=f=7500"
              : pt.eq === "warm"
                ? "highpass=f=75,equalizer=f=180:t=q:w=1.1:g=1.6"
                : "highpass=f=75";
          const fadeFilter = "afade=t=in:st=0:d=0.012,areverse,afade=t=in:st=0:d=0.015,areverse,aresample=24000";
          execFileSync(
            ffmpegBin,
            ["-y", "-i", rawP, "-af", `${eqFilter},${fadeFilter}`, "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", outP],
            { stdio: "pipe", timeout: 20000 }
          );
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
            "highpass=f=75,equalizer=f=180:t=q:w=1.2:g=1.2,equalizer=f=3200:t=q:w=1.4:g=1.4,acompressor=threshold=-18dB:ratio=2.2:attack=12:release=120,aresample=24000",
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
    trimSilence = true,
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
          const synthBody = JSON.stringify({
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
          });
          let res = null;
          let lastFetchErr = null;
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              res = await fetchFn(`${cloneBase}/v1/synthesize`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Connection: "close" },
                body: synthBody,
                signal: AbortSignal.timeout(180000),
              });
              lastFetchErr = null;
              break;
            } catch (fetchErr) {
              lastFetchErr = fetchErr;
              if (attempt === 0) {
                await new Promise((r) => setTimeout(r, 350));
              }
            }
          }
          if (lastFetchErr) throw lastFetchErr;
          speechIdx++;
          if (!res.ok) {
            const errText = await res.text().catch(() => "");
            throw new Error(`Voice clone HTTP ${res.status}: ${errText.slice(0, 180)}`);
          }
          const hdrEngine = res.headers && res.headers.get ? res.headers.get("x-voice-engine") : "";
          if (hdrEngine) usedEngine = hdrEngine;
          const wavBuffer = Buffer.from(await res.arrayBuffer());
          synthesizedParts.push({ kind: "speech", wavBuffer, eq: seg.eq || "studio", trimSilence });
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
    const rawWavBuffer = Buffer.from(await res.arrayBuffer());
    const wavBuffer = trimSilence === false ? rawWavBuffer : trimSilenceGaps(rawWavBuffer);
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

  async function alignCaptionsDetailed(wavPath, rawDisplayText, durationSec) {
    const cleanDisplayText = stripVoiceMarkup(rawDisplayText);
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
          const asrSegments = data.segments
            .map((seg) => ({
              start: Math.max(0, Number(seg.start) || 0),
              end: Math.min(durationSec, Math.max(Number(seg.end) || durationSec, Number(seg.start) || 0)),
              text: String(seg.text || "").trim(),
            }))
            .filter((s) => s.text);
          const asrText = String(data.text || asrSegments.map((s) => s.text).join(" ")).trim();
          const segments = mapDisplayTextToTimings(cleanDisplayText, asrSegments, durationSec);
          return { segments, asrSegments, asrText, usedWhisper: true };
        }
      }
    } catch {}
    const segments = proportionalSegments(cleanDisplayText, durationSec);
    return { segments, asrSegments: [], asrText: "", usedWhisper: false };
  }

  async function alignCaptions(wavPath, rawDisplayText, durationSec) {
    const res = await alignCaptionsDetailed(wavPath, rawDisplayText, durationSec);
    return res.segments;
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
    alignCaptionsDetailed,
    mapDisplayTextToTimings,
    trimSilenceGaps,
    stripLeadingClickArtifact,
    stitchAndPolishSegments,
    timeStretchWav,
    loadVoicePacingPriors: () => loadVoicePacingPriors(priorsPath),
    getVoicePacingPrior: (opts) => getVoicePacingPrior(opts, priorsPath),
    recordVoicePacingPrior: (opts) => recordVoicePacingPrior(opts, priorsPath),
    probeWavDurationSec: (wavPath) => probeWavDurationSec(wavPath, ffprobeBin),
  };
}

module.exports = {
  findBin,
  resolveGpuHost,
  applyPronunciation,
  probeWavDurationSec,
  proportionalSegments,
  mapDisplayTextToTimings,
  timeStretchWav,
  loadVoicePacingPriors,
  getVoicePacingPrior,
  recordVoicePacingPrior,
  EMOTION_PRESETS,
  parseVoiceScript,
  stripVoiceMarkup,
  enforceVoiceLock,
  createVoiceClient,
};
