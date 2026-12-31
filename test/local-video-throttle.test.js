"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  createLocalVideoClient,
  resolveThrottleConfig,
  computeInterClipCooldownMs,
} = require("../lib/local-video-client");

test("resolveThrottleConfig applies safe GTX 1070 Mobile defaults and enforces strict invariants", () => {
  const defaults = resolveThrottleConfig({}, {});
  assert.equal(defaults.maxConcurrency, 1);
  assert.equal(defaults.maxGpuTempC, 80);
  assert.equal(defaults.resumeGpuTempC, 72);
  assert.equal(defaults.maxCpuTempC, 85);
  assert.equal(defaults.resumeCpuTempC, 75);
  assert.equal(defaults.interClipCooldownMs, 15000);
  assert.equal(defaults.maxInterClipCooldownMs, 120000);
  assert.equal(defaults.dutyCycle, 0.75);
  assert.equal(defaults.maxSteps, 24);
  assert.equal(defaults.maxDurationSec, 8);
  assert.equal(defaults.maxChunkSec, 2.5);
  assert.equal(defaults.maxChunks, 2);
  assert.equal(defaults.maxLongSide, 896);
  assert.equal(defaults.maxShortSide, 576);
  assert.equal(defaults.maxFps, 24);

  const parsed = resolveThrottleConfig(
    {},
    {
      LOCAL_VIDEO_MAX_CONCURRENCY: "4",
      LOCAL_VIDEO_MAX_GPU_TEMP_C: "78",
      LOCAL_VIDEO_RESUME_GPU_TEMP_C: "79",
      LOCAL_VIDEO_MAX_CPU_TEMP_C: "82",
      LOCAL_VIDEO_RESUME_CPU_TEMP_C: "85",
      LOCAL_VIDEO_INTER_CLIP_COOLDOWN_MS: "10000",
      LOCAL_VIDEO_MAX_INTER_CLIP_COOLDOWN_MS: "5000",
      LOCAL_VIDEO_DUTY_CYCLE: "0.5",
      LOCAL_VIDEO_MAX_STEPS: "18",
      LOCAL_VIDEO_MAX_DURATION_SEC: "6",
      LOCAL_VIDEO_MAX_CHUNK_SEC: "2.0",
      LOCAL_VIDEO_MAX_CHUNKS: "1",
      LOCAL_VIDEO_MAX_LONG_SIDE: "768",
      LOCAL_VIDEO_MAX_SHORT_SIDE: "448",
      LOCAL_VIDEO_MAX_FPS: "16",
    }
  );
  // Concurrency is strictly clamped to 1 regardless of env
  assert.equal(parsed.maxConcurrency, 1);
  // Resume temp must be at least 2C below max temp
  assert.equal(parsed.maxGpuTempC, 78);
  assert.equal(parsed.resumeGpuTempC, 76);
  assert.equal(parsed.maxCpuTempC, 82);
  assert.equal(parsed.resumeCpuTempC, 80);
  // maxInterClipCooldownMs >= interClipCooldownMs
  assert.equal(parsed.interClipCooldownMs, 10000);
  assert.equal(parsed.maxInterClipCooldownMs, 10000);
  assert.equal(parsed.dutyCycle, 0.5);
  assert.equal(parsed.maxSteps, 18);
  assert.equal(parsed.maxDurationSec, 6);
  assert.equal(parsed.maxChunkSec, 2.0);
  assert.equal(parsed.maxChunks, 1);
  assert.equal(parsed.maxLongSide, 768);
  assert.equal(parsed.maxShortSide, 448);
  assert.equal(parsed.maxFps, 16);

  // Duty-cycle cooldown calculation
  assert.equal(computeInterClipCooldownMs(0, defaults), 15000);
  assert.equal(computeInterClipCooldownMs(30000, defaults), 15000);
  // 90s clip at 0.75 duty cycle -> 90s * (0.25/0.75) = 30s
  assert.equal(computeInterClipCooldownMs(90000, defaults), 30000);
  // 600s clip at 0.75 duty cycle -> capped at 120s
  assert.equal(computeInterClipCooldownMs(600000, defaults), 120000);
});

test("createLocalVideoClient enforces strict concurrency=1 FIFO serialization", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-lv-serial-"));
  try {
    const mp4Buf = Buffer.alloc(2048, 0x11);
    let now = 1000;
    let inFlight = 0;
    let maxConcurrent = 0;
    const order = [];
    let jobSeq = 0;

    const mockFetch = async (url, init = {}) => {
      const u = String(url);
      if (u.endsWith("/health")) {
        return { ok: true, status: 200, json: async () => ({ ok: true, gpuTempC: 68, cpuTempC: 70, activeJobId: null }) };
      }
      if (u.endsWith("/api/jobs") && init.method === "POST") {
        jobSeq += 1;
        const id = `lv-seq-${jobSeq}`;
        const body = JSON.parse(init.body || "{}");
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        order.push(`start:${body.prompt}`);
        return { ok: true, status: 202, json: async () => ({ ok: true, jobId: id, job: { id, status: "queued" } }) };
      }
      const match = u.match(/\/api\/jobs\/([^/]+)$/);
      if (match) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, job: { id: match[1], status: "completed", progressPct: 100 } }),
        };
      }
      if (u.endsWith("/video.mp4")) {
        inFlight -= 1;
        order.push(`done:${u.split("/").slice(-2)[0]}`);
        return { ok: true, status: 200, arrayBuffer: async () => mp4Buf };
      }
      throw new Error(`Unexpected fetch: ${u}`);
    };

    const client = createLocalVideoClient({
      baseUrl: "http://127.0.0.1:8883",
      fetchFn: mockFetch,
      pollIntervalMs: 10,
      throttle: { maxConcurrency: 8, interClipCooldownMs: 0, dutyCycle: 1.0 },
      sleepFn: async (ms) => {
        now += ms;
      },
      nowFn: () => now,
    });

    assert.equal(client.throttleConfig.maxConcurrency, 1);

    await Promise.all([
      client.generateClip({ prompt: "clip-1", outPath: path.join(tmp, "c1.mp4") }),
      client.generateClip({ prompt: "clip-2", outPath: path.join(tmp, "c2.mp4") }),
      client.generateClip({ prompt: "clip-3", outPath: path.join(tmp, "c3.mp4") }),
    ]);

    assert.equal(maxConcurrent, 1);
    assert.deepEqual(order, [
      "start:clip-1",
      "done:lv-seq-1",
      "start:clip-2",
      "done:lv-seq-2",
      "start:clip-3",
      "done:lv-seq-3",
    ]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("createLocalVideoClient waits when remote worker is busy and retries HTTP 429 cleanly", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-lv-busy-"));
  try {
    let now = 5000;
    let healthCalls = 0;
    let postCalls = 0;
    const progress = [];

    const mockFetch = async (url, init = {}) => {
      const u = String(url);
      if (u.endsWith("/health")) {
        healthCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            gpuTempC: 69,
            activeJobId: healthCalls < 3 ? "lv-other-1" : null,
            queueDepth: healthCalls < 3 ? 1 : 0,
          }),
        };
      }
      if (u.endsWith("/api/jobs") && init.method === "POST") {
        postCalls += 1;
        if (postCalls === 1) {
          return {
            ok: false,
            status: 429,
            text: async () => JSON.stringify({ detail: "Worker busy (strict concurrency=1)" }),
          };
        }
        return {
          ok: true,
          status: 202,
          json: async () => ({ ok: true, jobId: "lv-after-busy", job: { id: "lv-after-busy", status: "queued" } }),
        };
      }
      throw new Error(`Unexpected fetch: ${u}`);
    };

    const client = createLocalVideoClient({
      baseUrl: "http://127.0.0.1:8883",
      fetchFn: mockFetch,
      throttle: { remoteIdlePollMs: 50, remoteIdleMaxWaitMs: 1000, interClipCooldownMs: 0 },
      sleepFn: async (ms) => {
        now += ms;
      },
      nowFn: () => now,
    });

    const res = await client.submitClip({
      prompt: "after busy",
      onProgress: (ev) => progress.push(ev),
    });
    assert.equal(res.ok, true);
    assert.equal(res.jobId, "lv-after-busy");
    assert.equal(postCalls, 2);
    assert.ok(progress.filter((e) => e.stage === "waiting_slot").length >= 3);
    assert.ok(progress.some((e) => e.stage === "waiting_slot" && e.status === 429));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("createLocalVideoClient pauses for pre-clip and between-clip GPU temperature guard and aborts on sustained overheat", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-lv-therm-"));
  try {
    const mp4Buf = Buffer.alloc(2048, 0x33);

    // 1) Pre-clip overheat cools down from 83C -> 76C -> 72C (first /health is waitForRemoteIdle)
    let now = 10000;
    const temps1 = [83, 83, 76, 72];
    const progress1 = [];
    const client1 = createLocalVideoClient({
      baseUrl: "http://127.0.0.1:8883",
      pollIntervalMs: 10,
      throttle: { maxGpuTempC: 80, resumeGpuTempC: 72, thermalPollMs: 100, thermalMaxWaitMs: 5000, interClipCooldownMs: 0 },
      sleepFn: async (ms) => {
        now += ms;
      },
      nowFn: () => now,
      fetchFn: async (url, init = {}) => {
        const u = String(url);
        if (u.endsWith("/health")) {
          const t = temps1.length ? temps1.shift() : 70;
          return { ok: true, status: 200, json: async () => ({ ok: true, gpuTempC: t, cpuTempC: 68 }) };
        }
        if (u.endsWith("/api/jobs") && init.method === "POST") {
          return { ok: true, status: 202, json: async () => ({ ok: true, jobId: "lv-cool-1", job: { id: "lv-cool-1", status: "queued" } }) };
        }
        throw new Error(`Unexpected: ${u}`);
      },
    });
    const sub1 = await client1.submitClip({ prompt: "cool test", onProgress: (e) => progress1.push(e) });
    assert.equal(sub1.jobId, "lv-cool-1");
    assert.equal(progress1.filter((e) => e.stage === "cooling_thermal").length, 2);
    assert.equal(client1.getThrottleState().thermalPauseCount, 1);

    // 2) Multi-clip renderBatch spikes to 82C before clip 2 and waits until 71C
    let now2 = 20000;
    let healthIdx = 0;
    const batchTemps = [70, 70, 82, 82, 71, 71];
    const progress2 = [];
    let submitSeq = 0;
    const client2 = createLocalVideoClient({
      baseUrl: "http://127.0.0.1:8883",
      pollIntervalMs: 10,
      throttle: { maxGpuTempC: 80, resumeGpuTempC: 72, thermalPollMs: 100, thermalMaxWaitMs: 5000, interClipCooldownMs: 0 },
      sleepFn: async (ms) => {
        now2 += ms;
      },
      nowFn: () => now2,
      fetchFn: async (url, init = {}) => {
        const u = String(url);
        if (u.endsWith("/health")) {
          const t = batchTemps[Math.min(healthIdx++, batchTemps.length - 1)];
          return { ok: true, status: 200, json: async () => ({ ok: true, gpuTempC: t, cpuTempC: 66 }) };
        }
        if (u.endsWith("/api/jobs") && init.method === "POST") {
          submitSeq += 1;
          const id = `lv-b-${submitSeq}`;
          return { ok: true, status: 202, json: async () => ({ ok: true, jobId: id, job: { id, status: "queued" } }) };
        }
        const m = u.match(/\/api\/jobs\/([^/]+)$/);
        if (m) return { ok: true, status: 200, json: async () => ({ ok: true, job: { id: m[1], status: "completed" } }) };
        if (u.endsWith("/video.mp4")) return { ok: true, status: 200, arrayBuffer: async () => mp4Buf };
        throw new Error(`Unexpected: ${u}`);
      },
    });
    const batch = await client2.renderBatch({
      assetsDir: path.join(tmp, "batch"),
      clips: [
        { id: "c1", outputFile: "c1.mp4", prompt: "one" },
        { id: "c2", outputFile: "c2.mp4", prompt: "two" },
      ],
      onProgress: (e) => progress2.push(e),
    });
    assert.equal(batch.renderedCount, 2);
    assert.ok(progress2.some((e) => e.stage === "cooling_thermal" && e.clipId === "c2"));

    // 3) Sustained overheat aborts with a /Thermal/i error
    let now3 = 30000;
    const client3 = createLocalVideoClient({
      baseUrl: "http://127.0.0.1:8883",
      throttle: { maxGpuTempC: 80, resumeGpuTempC: 72, thermalPollMs: 100, thermalMaxWaitMs: 300, interClipCooldownMs: 0 },
      sleepFn: async (ms) => {
        now3 += ms;
      },
      nowFn: () => now3,
      fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, gpuTempC: 86, cpuTempC: 78 }) }),
    });
    await assert.rejects(() => client3.submitClip({ prompt: "too hot" }), /Thermal/i);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("createLocalVideoClient applies inter-clip cooldown duty cycle and skips cooldown for cached clips", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-lv-cool-"));
  try {
    const mp4Buf = Buffer.alloc(2048, 0x55);
    let now = 0;
    const sleeps = [];
    let submitSeq = 0;
    const assetsDir = path.join(tmp, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(path.join(assetsDir, "cached.mp4"), mp4Buf);

    const client = createLocalVideoClient({
      baseUrl: "http://127.0.0.1:8883",
      pollIntervalMs: 10,
      throttle: {
        interClipCooldownMs: 15000,
        maxInterClipCooldownMs: 60000,
        dutyCycle: 0.75,
      },
      sleepFn: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
      nowFn: () => now,
      fetchFn: async (url, init = {}) => {
        const u = String(url);
        if (u.endsWith("/health")) {
          return { ok: true, status: 200, json: async () => ({ ok: true, gpuTempC: 68 }) };
        }
        if (u.endsWith("/api/jobs") && init.method === "POST") {
          submitSeq += 1;
          const id = `lv-dc-${submitSeq}`;
          return { ok: true, status: 202, json: async () => ({ ok: true, jobId: id, job: { id, status: "queued" } }) };
        }
        const m = u.match(/\/api\/jobs\/([^/]+)$/);
        if (m) {
          // Simulate clip taking 90s on GPU -> at 0.75 duty cycle, rest should be 30s (30000ms)
          now += 90000;
          return { ok: true, status: 200, json: async () => ({ ok: true, job: { id: m[1], status: "completed" } }) };
        }
        if (u.endsWith("/video.mp4")) return { ok: true, status: 200, arrayBuffer: async () => mp4Buf };
        throw new Error(`Unexpected: ${u}`);
      },
    });

    const batch = await client.renderBatch({
      assetsDir,
      clips: [
        { id: "cached", outputFile: "cached.mp4", prompt: "already done" },
        { id: "clip1", outputFile: "c1.mp4", prompt: "first render" },
        { id: "clip2", outputFile: "c2.mp4", prompt: "second render" },
      ],
    });
    assert.equal(batch.cachedCount, 1);
    assert.equal(batch.renderedCount, 2);
    // Sleep 1: 10ms poll for clip1; elapsed = 90010ms -> at 0.75 duty cycle, rest = Math.round(90010 * 0.25 / 0.75) = 30003ms; Sleep 3: 10ms poll for clip2
    assert.deepEqual(sleeps, [10, 30003, 10]);
    assert.equal(client.getThrottleState().totalCooldownSleptMs, 30003);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("createLocalVideoClient clamps outbound payload caps in both 9:16 and 16:9", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-lv-caps-"));
  try {
    const kf = path.join(tmp, "kf.jpg");
    fs.writeFileSync(kf, Buffer.from("fake-kf"));
    const payloads = [];

    const client = createLocalVideoClient({
      baseUrl: "http://127.0.0.1:8883",
      throttle: {
        maxSteps: 20,
        maxDurationSec: 6,
        maxChunkSec: 2.0,
        maxChunks: 2,
        maxLongSide: 768,
        maxShortSide: 448,
        maxFps: 16,
        interClipCooldownMs: 0,
      },
      fetchFn: async (url, init = {}) => {
        const u = String(url);
        if (u.endsWith("/health")) {
          return { ok: true, status: 200, json: async () => ({ ok: true, gpuTempC: 65 }) };
        }
        if (u.endsWith("/api/jobs") && init.method === "POST") {
          payloads.push(JSON.parse(init.body || "{}"));
          return { ok: true, status: 202, json: async () => ({ ok: true, jobId: `lv-cap-${payloads.length}`, job: { id: `lv-cap-${payloads.length}`, status: "queued" } }) };
        }
        throw new Error(`Unexpected: ${u}`);
      },
    });

    await client.submitClip({
      prompt: "portrait",
      imagePath: kf,
      aspectRatio: "9:16",
      width: 1024,
      height: 1024,
      durationSec: 20,
      chunkSec: 3.5,
      maxChunks: 6,
      fps: 30,
      steps: 40,
    });
    await client.submitClip({
      prompt: "landscape",
      imagePath: kf,
      aspectRatio: "16:9",
      width: 1024,
      height: 1024,
      durationSec: 15,
      chunkSec: 3.0,
      maxChunks: 5,
      fps: 24,
      steps: 32,
    });

    assert.equal(payloads.length, 2);
    // 9:16 portrait caps
    assert.equal(payloads[0].width, 448);
    assert.equal(payloads[0].height, 768);
    assert.equal(payloads[0].duration_sec, 6);
    assert.equal(payloads[0].chunk_sec, 2.0);
    assert.equal(payloads[0].max_chunks, 2);
    assert.equal(payloads[0].fps, 16);
    assert.equal(payloads[0].steps, 20);
    // 16:9 landscape caps
    assert.equal(payloads[1].width, 768);
    assert.equal(payloads[1].height, 448);
    assert.equal(payloads[1].duration_sec, 6);
    assert.equal(payloads[1].chunk_sec, 2.0);
    assert.equal(payloads[1].max_chunks, 2);
    assert.equal(payloads[1].fps, 16);
    assert.equal(payloads[1].steps, 20);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
