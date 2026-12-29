"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { computeCadenceSmoothnessMetrics } = require("../lib/consistency-auditor");

function makeFrame(w, h, luma) {
  const buf = Buffer.alloc(w * h * 3);
  const v = Math.max(0, Math.min(255, Math.round(luma)));
  buf.fill(v);
  return buf;
}

test("computeCadenceSmoothnessMetrics passes 15fps on-2s paper-craft with hard shot cut", () => {
  const w = 96;
  const h = 96;
  const frames = [];
  // 48 frames @ 30fps = 1.6s. Smooth ramp on 2s (15fps) + one hard shot cut at frame 24 (t=0.80s)
  for (let f = 0; f < 48; f++) {
    const heldStep = Math.floor(f / 2);
    const base = f < 24 ? 40 + heldStep * 3.0 : 170 + (heldStep - 12) * 3.0;
    frames.push(makeFrame(w, h, base));
  }

  // Without cadence alignment: 30fps frame-to-frame sees square wave (high jitterRatio & reversals)
  const naive = computeCadenceSmoothnessMetrics(frames, { fps: 30, cadenceFps: 0, burstStartSec: 0, width: w, height: h });
  assert.ok(naive.jitterRatio > 0.6, `Expected naive 30fps diff to see on-2s square wave, got jitterRatio=${naive.jitterRatio}`);

  // With cadence alignment (15fps -> stride=2) + shotCutTime exclusion (0.80s): smooth < 0.25!
  const aligned = computeCadenceSmoothnessMetrics(frames, {
    fps: 30,
    cadenceFps: 15,
    shotCutTimes: [0.8],
    burstStartSec: 0,
    width: w,
    height: h,
  });
  assert.equal(aligned.cadenceStride, 2);
  assert.equal(aligned.cadenceAligned, true);
  assert.equal(aligned.burstChecked, true);
  assert.ok(aligned.jitterRatio < 0.25, `Expected cadence-aligned jitterRatio < 0.25, got ${aligned.jitterRatio}`);
});

test("computeCadenceSmoothnessMetrics still catches genuine erratic tremor/strobe", () => {
  const w = 96;
  const h = 96;
  const frames = [];
  for (let f = 0; f < 48; f++) {
    const step = Math.floor(f / 2);
    const tremor = step % 2 === 0 ? 30 : 210;
    frames.push(makeFrame(w, h, tremor));
  }

  const aligned = computeCadenceSmoothnessMetrics(frames, {
    fps: 30,
    cadenceFps: 15,
    burstStartSec: 0,
    width: w,
    height: h,
  });
  assert.equal(aligned.burstChecked, true);
  assert.ok(aligned.maxBurstSpike > 14.0, `Expected strobe spike > 14, got ${aligned.maxBurstSpike}`);
});
