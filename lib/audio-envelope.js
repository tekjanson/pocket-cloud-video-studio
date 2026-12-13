"use strict";

const fs = require("fs");

/**
 * Parse a PCM16 WAV file and compute a normalized RMS amplitude envelope
 * sampled at `fps` frames per second over `durationSec`.
 * Returns an array of numbers in [0, 1] (zero npm dependencies).
 */
function computeAudioEnvelope(wavPath, fps = 30, durationSec = 1.0) {
  const targetFrames = Math.max(1, Math.round(Math.max(0.1, Number(durationSec) || 1) * Math.max(1, Number(fps) || 30)));
  const out = new Array(targetFrames).fill(0);

  let buf;
  try {
    buf = fs.readFileSync(wavPath);
  } catch {
    return out;
  }
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF") {
    return out;
  }

  // Locate fmt and data chunks robustly
  let channels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let dataOffset = 44;
  let dataSize = Math.max(0, buf.length - 44);

  let offset = 12;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === "fmt " && offset + 24 <= buf.length) {
      channels = Math.max(1, buf.readUInt16LE(offset + 10));
      sampleRate = Math.max(8000, buf.readUInt32LE(offset + 12));
      bitsPerSample = buf.readUInt16LE(offset + 22) || 16;
    } else if (chunkId === "data") {
      dataOffset = offset + 8;
      dataSize = Math.min(chunkSize, buf.length - dataOffset);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (bitsPerSample !== 16 || dataSize < 4) {
    return out;
  }

  const bytesPerSample = 2 * channels;
  const totalSamples = Math.floor(dataSize / bytesPerSample);
  if (totalSamples <= 0) return out;

  const samplesPerFrame = Math.max(1, Math.floor(sampleRate / Math.max(1, fps)));
  let maxRms = 0.0001;
  const rawRms = new Array(targetFrames).fill(0);

  for (let f = 0; f < targetFrames; f++) {
    const startSample = Math.min(totalSamples - 1, Math.floor((f / targetFrames) * totalSamples));
    const endSample = Math.min(totalSamples, startSample + samplesPerFrame);
    let sumSq = 0;
    let count = 0;
    for (let s = startSample; s < endSample; s++) {
      const bytePos = dataOffset + s * bytesPerSample;
      if (bytePos + 2 > buf.length) break;
      const val = buf.readInt16LE(bytePos) / 32768;
      sumSq += val * val;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    rawRms[f] = rms;
    if (rms > maxRms) maxRms = rms;
  }

  // Normalize and apply mild attack/release smoothing so visuals feel organic
  let prev = 0;
  for (let f = 0; f < targetFrames; f++) {
    const norm = Math.min(1, rawRms[f] / Math.max(0.08, maxRms * 0.85));
    const smoothed = norm > prev ? prev * 0.35 + norm * 0.65 : prev * 0.72 + norm * 0.28;
    prev = smoothed;
    out[f] = Number(smoothed.toFixed(3));
  }
  return out;
}

module.exports = {
  computeAudioEnvelope,
};
