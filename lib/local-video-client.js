"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { resolveGpuHost } = require("./voice-client");

function resolveGpuHostCandidates() {
  const urls = [];
  const pushHost = (ip) => {
    const clean = String(ip || "").trim();
    if (!clean) return;
    const u = /^https?:\/\//i.test(clean) ? clean.replace(/\/+$/, "") : `http://${clean}:8883`;
    if (!urls.includes(u)) urls.push(u);
  };

  if (process.env.LOCAL_VIDEO_URL) {
    pushHost(process.env.LOCAL_VIDEO_URL);
    return urls;
  }

  pushHost(resolveGpuHost());

  // Add LAN + Tailscale fallbacks from peers.json / inventory/nodes.json
  const sources = [
    path.join(os.homedir(), ".cluster", "peers.json"),
    path.resolve(__dirname, "..", "..", "..", "inventory", "nodes.json"),
    process.env.POCKET_CLOUD_REPO ? path.join(process.env.POCKET_CLOUD_REPO, "inventory", "nodes.json") : "",
  ].filter(Boolean);

  for (const src of sources) {
    try {
      if (!fs.existsSync(src)) continue;
      const data = JSON.parse(fs.readFileSync(src, "utf8"));
      const nodes = Array.isArray(data) ? data : data.peers || data.nodes || Object.values(data || {});
      const gpuNode =
        nodes.find((n) => n && Array.isArray(n.roles) && n.roles.includes("gpu")) ||
        nodes.find((n) => n && (n.id === "gpu-host-1" || n.nodeId === "gpu-host-1"));
      if (gpuNode) {
        pushHost(gpuNode.lanIp || gpuNode.ip);
        pushHost(gpuNode.tailscaleIp);
      }
    } catch {}
  }

  return urls;
}

function createLocalVideoClient({ baseUrl = "", fetchFn = null, pollIntervalMs = 4000 } = {}) {
  const explicitUrl = String(baseUrl || "").trim().replace(/\/+$/, "");
  const candidateUrls = explicitUrl ? [explicitUrl] : resolveGpuHostCandidates();
  let activeBaseUrl = candidateUrls[0] || "http://127.0.0.1:8883";

  const doFetch = (...args) => {
    const fn = typeof fetchFn === "function" ? fetchFn : globalThis.fetch;
    if (typeof fn !== "function") {
      throw new Error("Global fetch is not available in this Node runtime");
    }
    return fn(...args);
  };

  function orderedUrls() {
    return [activeBaseUrl, ...candidateUrls.filter((u) => u !== activeBaseUrl)];
  }

  async function getStatus() {
    let lastErr = "unreachable";
    for (const url of orderedUrls()) {
      try {
        const resp = await doFetch(`${url}/health`, {
          method: "GET",
          signal: AbortSignal.timeout(3000),
        });
        if (!resp || !resp.ok) {
          lastErr = `HTTP ${resp ? resp.status : 0}`;
          continue;
        }
        const data = await resp.json().catch(() => ({}));
        if (data && data.ok !== false) {
          activeBaseUrl = url;
          return {
            ok: true,
            configured: true,
            url,
            ...data,
          };
        }
        lastErr = "unhealthy response";
      } catch (err) {
        lastErr = err && err.message ? err.message : String(err);
      }
    }
    return {
      ok: false,
      configured: true,
      url: activeBaseUrl,
      error: lastErr,
    };
  }

  async function unload() {
    const resp = await doFetch(`${activeBaseUrl}/api/unload`, {
      method: "POST",
      signal: AbortSignal.timeout(15000),
    });
    const data = await resp.json().catch(() => ({}));
    return { ok: Boolean(resp.ok && data.ok !== false), ...data };
  }

  async function submitClip({
    prompt,
    negativePrompt,
    imagePath = "",
    engine = "ltx-i2v",
    aspectRatio = "9:16",
    width,
    height,
    durationSec = 4,
    chunkSec = 2.5,
    maxChunks,
    fps = 16,
    targetFps = 24,
    steps = 24,
    guidanceScale = 3.0,
    seed,
    superRes = "realesrgan-x2",
    upscaleTo,
  } = {}) {
    const cleanPrompt = String(prompt || "").trim();
    if (!cleanPrompt) throw new Error("prompt is required for local-video submitClip");

    let imageB64 = null;
    if (imagePath) {
      if (!fs.existsSync(imagePath)) {
        throw new Error(`Keyframe image not found: ${imagePath}`);
      }
      imageB64 = fs.readFileSync(imagePath).toString("base64");
    }

    const useEngine = imageB64 ? String(engine || "ltx-i2v").trim().toLowerCase() : "wan-t2v";
    const resolvedWidth = Number.isFinite(Number(width)) && Number(width) >= 256
      ? Math.round(Number(width))
      : useEngine === "ltx-i2v"
        ? aspectRatio === "16:9" ? 768 : 448
        : undefined;
    const resolvedHeight = Number.isFinite(Number(height)) && Number(height) >= 256
      ? Math.round(Number(height))
      : useEngine === "ltx-i2v"
        ? aspectRatio === "16:9" ? 448 : 768
        : undefined;

    const payload = {
      prompt: cleanPrompt,
      engine: useEngine,
      aspect_ratio: aspectRatio === "16:9" ? "16:9" : "9:16",
      duration_sec: Math.max(1, Math.min(20, Number(durationSec) || 4)),
      chunk_sec: Math.max(1, Math.min(3, Number(chunkSec) || 2.5)),
      fps: Math.max(12, Math.min(30, Number(fps) || 16)),
      steps: Math.max(8, Math.min(50, Math.round(Number(steps) || 24))),
      guidance_scale: Math.max(1, Math.min(10, Number(guidanceScale) || 3.0)),
    };
    const resolvedMaxChunks =
      maxChunks !== undefined && Number.isFinite(Number(maxChunks))
        ? Math.max(1, Math.min(8, Math.round(Number(maxChunks))))
        : useEngine === "ltx-i2v"
          ? 2
          : undefined;
    if (resolvedMaxChunks !== undefined) payload.max_chunks = resolvedMaxChunks;
    if (negativePrompt) payload.negative_prompt = String(negativePrompt).trim();
    if (imageB64) payload.image_b64 = imageB64;
    if (resolvedWidth !== undefined) payload.width = resolvedWidth;
    if (resolvedHeight !== undefined) payload.height = resolvedHeight;
    if (seed !== undefined && seed !== null && Number.isFinite(Number(seed))) payload.seed = Math.round(Number(seed));
    if (targetFps !== undefined && targetFps !== null && Number.isFinite(Number(targetFps))) {
      payload.target_fps = Math.max(12, Math.min(60, Math.round(Number(targetFps))));
    }
    if (superRes) payload.super_res = String(superRes).trim().toLowerCase();
    if (upscaleTo) payload.upscale_to = String(upscaleTo).trim();

    let submitResp = null;
    let submitUrl = activeBaseUrl;
    let submitErr = null;
    for (const url of orderedUrls()) {
      try {
        const resp = await doFetch(`${url}/api/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(30000),
        });
        submitResp = resp;
        submitUrl = url;
        if (resp && resp.ok) {
          activeBaseUrl = url;
          submitErr = null;
          break;
        }
        submitErr = new Error(`HTTP ${resp ? resp.status : 0}`);
        if (resp && resp.status >= 400 && resp.status < 500) break;
      } catch (err) {
        submitErr = err;
      }
    }
    if (!submitResp || !submitResp.ok) {
      const errTxt = submitResp ? await submitResp.text().catch(() => "") : submitErr ? submitErr.message : "no response";
      throw new Error(`local-video submit failed (HTTP ${submitResp ? submitResp.status : 0}): ${String(errTxt).slice(0, 300)}`);
    }
    const submitData = await submitResp.json();
    const jobId = submitData && (submitData.jobId || (submitData.job && submitData.job.id));
    if (!jobId) {
      throw new Error("local-video submit response missing jobId");
    }
    return {
      ok: true,
      jobId,
      submitUrl,
      engine: useEngine,
      durationSec: payload.duration_sec,
      job: submitData.job || { id: jobId, status: "queued" },
    };
  }

  async function downloadClip({ jobId, outPath, baseUrl = "" } = {}) {
    if (!jobId) throw new Error("jobId is required for local-video downloadClip");
    if (!outPath) throw new Error("outPath is required for local-video downloadClip");
    const targetBase = String(baseUrl || activeBaseUrl).replace(/\/+$/, "");
    const dlResp = await doFetch(`${targetBase}/api/jobs/${encodeURIComponent(jobId)}/video.mp4`, {
      method: "GET",
      signal: AbortSignal.timeout(120000),
    });
    if (!dlResp || !dlResp.ok) {
      throw new Error(`Failed to download local-video MP4 for ${jobId} (HTTP ${dlResp ? dlResp.status : 0})`);
    }
    const buf = Buffer.from(await dlResp.arrayBuffer());
    if (buf.length < 1024) {
      throw new Error(`Downloaded local-video MP4 for ${jobId} is unexpectedly small (${buf.length} bytes)`);
    }
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const tmpPath = `${outPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpPath, buf);
    fs.renameSync(tmpPath, outPath);
    return { ok: true, outPath, bytes: buf.length };
  }

  async function waitAndDownloadClip({
    jobId,
    outPath,
    baseUrl = "",
    engine = "ltx-i2v",
    durationSec = 4,
    initialJob = null,
    onProgress = null,
    pollIntervalMs: overridePollMs,
    timeoutMs = 90 * 60 * 1000,
    maxNotFoundPolls = 3,
  } = {}) {
    if (!jobId) throw new Error("jobId is required for local-video waitAndDownloadClip");
    if (!outPath) throw new Error("outPath is required for local-video waitAndDownloadClip");
    const targetBase = String(baseUrl || activeBaseUrl).replace(/\/+$/, "");
    const startedAt = Date.now();
    const stepMs = Math.max(25, Number(overridePollMs !== undefined ? overridePollMs : pollIntervalMs) || 4000);
    const notFoundLimit = Math.max(1, Number(maxNotFoundPolls) || 3);
    let consecutiveNotFound = 0;
    let finalJob = initialJob || { id: jobId, status: "queued" };

    if (finalJob.status !== "completed") {
      while (true) {
        if (Date.now() - startedAt > timeoutMs) {
          throw new Error(`local-video job ${jobId} timed out after ${Math.round(timeoutMs / 1000)}s`);
        }
        await new Promise((r) => setTimeout(r, stepMs));
        let pollResp = null;
        try {
          pollResp = await doFetch(`${targetBase}/api/jobs/${encodeURIComponent(jobId)}`, {
            method: "GET",
            signal: AbortSignal.timeout(15000),
          });
        } catch {
          continue;
        }
        if (pollResp && pollResp.status === 404) {
          consecutiveNotFound += 1;
          if (consecutiveNotFound >= notFoundLimit) {
            throw new Error(
              `local-video job ${jobId} disappeared on worker (HTTP 404 x${consecutiveNotFound} — worker likely restarted)`
            );
          }
          continue;
        }
        if (!pollResp || !pollResp.ok) {
          if (pollResp) consecutiveNotFound = 0;
          continue;
        }
        consecutiveNotFound = 0;
        const pollData = await pollResp.json().catch(() => ({}));
        const job = pollData && pollData.job;
        if (!job) continue;
        finalJob = job;

        if (typeof onProgress === "function") {
          onProgress({
            stage: job.status || "running",
            jobId,
            engine: job.engine || engine,
            progressPct: Number(job.progressPct || 0),
            chunkIndex: Number(job.chunkIndex || 0),
            totalChunks: Number(job.totalChunks || 0),
            step: Number(job.step || 0),
            totalSteps: Number(job.totalSteps || 0),
            message: job.message || "",
          });
        }

        if (job.status === "completed") break;
        if (job.status === "failed") {
          throw new Error(`local-video job ${jobId} failed: ${job.error || job.message || "unknown error"}`);
        }
      }
    }

    const dl = await downloadClip({ jobId, outPath, baseUrl: targetBase });
    const elapsedSec = Number(((Date.now() - startedAt) / 1000).toFixed(2));
    return {
      ok: true,
      outPath: dl.outPath,
      jobId,
      engine: finalJob.engine || engine,
      metrics: finalJob.metrics || null,
      durationSec,
      elapsedSec,
      sizeBytes: dl.bytes,
    };
  }

  async function waitForVram({ minFreeMB = 1900, maxWaitMs = 360000, pollMs = 15000, onProgress = null } = {}) {
    await evictOllamaVram(activeBaseUrl).catch(() => {});
    const deadline = Date.now() + Math.max(0, Number(maxWaitMs) || 0);
    while (true) {
      const st = await getStatus().catch(() => null);
      if (!st || !st.ok) {
        return { ok: false, reason: "local_gpu_unreachable", status: st };
      }
      const freeMB = Number(st.vramFreeMB);
      if (Number.isFinite(freeMB) && freeMB >= minFreeMB) {
        return { ok: true, vramFreeMB: freeMB, status: st };
      }
      if (Date.now() >= deadline) {
        return { ok: false, reason: "vram_wait_timeout", vramFreeMB: Number.isFinite(freeMB) ? freeMB : null, status: st };
      }
      if (typeof onProgress === "function") {
        onProgress({
          stage: "waiting_vram",
          vramFreeMB: Number.isFinite(freeMB) ? freeMB : null,
          minFreeMB,
          message: `Waiting for GPU host VRAM (${Number.isFinite(freeMB) ? freeMB : "?"} MB free, need >= ${minFreeMB} MB)…`,
        });
      }
      await new Promise((r) => setTimeout(r, Math.max(25, Number(pollMs) || 15000)));
    }
  }

  async function generateClip(opts = {}) {
    const { outPath, onProgress = null, pollIntervalMs: overridePollMs, timeoutMs = 90 * 60 * 1000 } = opts;
    if (!outPath) throw new Error("outPath is required for local-video generateClip");
    const submitted = await submitClip(opts);
    if (typeof onProgress === "function") {
      onProgress({ stage: "queued", jobId: submitted.jobId, engine: submitted.engine, message: `Queued ${submitted.jobId} on ${submitted.submitUrl}` });
    }
    return waitAndDownloadClip({
      jobId: submitted.jobId,
      outPath,
      baseUrl: submitted.submitUrl,
      engine: submitted.engine,
      durationSec: submitted.durationSec,
      initialJob: submitted.job,
      onProgress,
      pollIntervalMs: overridePollMs,
      timeoutMs,
    });
  }

  async function evictOllamaVram(targetUrl) {
    try {
      const u = new URL(String(targetUrl || activeBaseUrl));
      const ollamaBase = `${u.protocol}//${u.hostname}:11434`;
      const psRes = await doFetch(`${ollamaBase}/api/ps`, { signal: AbortSignal.timeout(3000) });
      if (!psRes || !psRes.ok) return { evicted: 0 };
      const data = await psRes.json().catch(() => ({}));
      const models = Array.isArray(data.models) ? data.models : [];
      let evicted = 0;
      for (const m of models) {
        const name = String((m && (m.name || m.model)) || "").trim();
        if (!name) continue;
        const isEmbed = /embed/i.test(name);
        const endpoint = isEmbed ? `${ollamaBase}/api/embed` : `${ollamaBase}/api/generate`;
        const payload = isEmbed
          ? { model: name, input: "", keep_alive: 0 }
          : { model: name, prompt: "", keep_alive: 0 };
        const res = await doFetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(5000),
        }).catch(() => null);
        if (res && res.ok) evicted += 1;
      }
      return { evicted };
    } catch {
      return { evicted: 0 };
    }
  }

  async function renderBatch({
    assetsDir,
    clips = [],
    engine = "ltx-i2v",
    aspectRatio = "9:16",
    width,
    height,
    chunkSec = 2.0,
    maxChunks,
    fps = 24,
    targetFps,
    steps = 20,
    guidanceScale = 3.5,
    superRes,
    upscaleTo,
    force = false,
    onProgress = null,
  } = {}) {
    if (!assetsDir) throw new Error("assetsDir is required for local-video renderBatch");
    fs.mkdirSync(assetsDir, { recursive: true });

    const results = [];
    let renderedCount = 0;
    await evictOllamaVram(activeBaseUrl).catch(() => {});

    let cachedCount = 0;

    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i] || {};
      const outName = path.basename(String(clip.outputFile || `${clip.id || `clip-${i + 1}`}.mp4`));
      const outPath = path.join(assetsDir, outName);

      if (!force && fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) {
        cachedCount += 1;
        results.push({ id: clip.id || outName, outputFile: outName, cached: true, ok: true });
        if (typeof onProgress === "function") {
          onProgress({
            stage: "cached",
            clipId: clip.id || outName,
            index: i + 1,
            total: clips.length,
            message: `Cached ${outName}`,
          });
        }
        continue;
      }

      const kfRef = String(clip.keyframe || "").trim();
      const imagePath = kfRef ? (path.isAbsolute(kfRef) ? kfRef : path.join(assetsDir, path.basename(kfRef))) : "";

      if (typeof onProgress === "function") {
        onProgress({
          stage: "clip-start",
          clipId: clip.id || outName,
          index: i + 1,
          total: clips.length,
          message: `Rendering clip ${i + 1}/${clips.length}: ${outName}`,
        });
      }

      const out = await generateClip({
        prompt: clip.prompt || "Smooth cinematic motion, coherent lighting, crisp detail",
        negativePrompt: clip.negativePrompt,
        imagePath,
        engine: clip.engine || engine,
        aspectRatio,
        width: clip.width || width,
        height: clip.height || height,
        durationSec: clip.durationSec || 4,
        chunkSec: clip.chunkSec || chunkSec,
        maxChunks: clip.maxChunks !== undefined ? clip.maxChunks : maxChunks,
        fps: clip.fps || fps,
        targetFps: clip.targetFps !== undefined ? clip.targetFps : targetFps,
        steps: clip.steps || steps,
        guidanceScale: clip.guidanceScale || guidanceScale,
        seed: clip.seed,
        superRes: clip.superRes || superRes,
        upscaleTo: clip.upscaleTo || upscaleTo,
        outPath,
        onProgress: (ev) => {
          if (typeof onProgress === "function") {
            onProgress({ ...ev, clipId: clip.id || outName, index: i + 1, total: clips.length });
          }
        },
      });
      renderedCount += 1;
      results.push({
        id: clip.id || outName,
        outputFile: outName,
        cached: false,
        ok: true,
        jobId: out.jobId,
        metrics: out.metrics,
        elapsedSec: out.elapsedSec,
      });
    }

    return {
      ok: true,
      renderedCount,
      cachedCount,
      clips: results,
    };
  }

  async function getRemoteJob(jobId) {
    const cleanId = String(jobId || "").trim();
    if (!cleanId) return null;
    try {
      const resp = await doFetch(`${activeBaseUrl}/api/jobs/${encodeURIComponent(cleanId)}`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!resp || !resp.ok) return null;
      const data = await resp.json().catch(() => null);
      const j = (data && data.job) || data;
      if (!j || !j.id) return null;
      return {
        id: j.id,
        status: j.status || "unknown",
        engine: j.engine || "ltx-i2v",
        progressPct: Number.isFinite(Number(j.progressPct)) ? Number(j.progressPct) : null,
        chunkIndex: j.chunkIndex ?? null,
        totalChunks: j.totalChunks ?? null,
        step: j.step ?? null,
        totalSteps: j.totalSteps ?? null,
        message: j.message || "",
        error: j.error || null,
        width: j.width || null,
        height: j.height || null,
        superRes: j.superRes || null,
        createdAt: j.createdAt || null,
        updatedAt: j.updatedAt || null,
      };
    } catch {
      return null;
    }
  }

  return {
    baseUrl: activeBaseUrl,
    candidateUrls,
    getStatus,
    getRemoteJob,
    evictOllamaVram,
    waitForVram,
    unload,
    submitClip,
    downloadClip,
    waitAndDownloadClip,
    generateClip,
    renderBatch,
  };
}

module.exports = {
  resolveGpuHostCandidates,
  createLocalVideoClient,
};
