"use strict";

const fs = require("fs");
const path = require("path");

const DEFAULT_VEO_MODEL = "gemini-omni-1.2-flash";
const DEFAULT_MONTHLY_BUDGET_USD = 35;
const OMNI_FALLBACK_ORDER = [
  "gemini-omni-1.2-flash",
  "gemini-omni-1.1-flash",
  "gemini-omni-flash-preview",
];
const VEO_MODELS = [
  "gemini-omni-1.2-flash",
  "gemini-omni-1.1-flash",
  "gemini-omni-flash-preview",
  "veo-3.1-generate-preview",
  "veo-3.1-fast-generate-preview",
  "veo-3.0-generate-001",
  "veo-3.0-fast-generate-001",
];
const FLOW_URL = "https://labs.google/flow";
const AI_STUDIO_KEY_URL = "https://aistudio.google.com/apikey";
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";

function isOmniModel(raw) {
  return /^gemini-omni/i.test(String(raw || "").trim());
}

function isRateLimitOrQuotaError(errOrMsg) {
  if (errOrMsg && typeof errOrMsg === "object" && errOrMsg.code === "BUDGET_EXCEEDED") return false;
  const msg = errOrMsg && typeof errOrMsg === "object" && errOrMsg.message ? errOrMsg.message : String(errOrMsg || "");
  return /HTTP\s*429|rate limit|quota|resource_exhausted/i.test(msg);
}

function snapOmniDuration(durationSeconds) {
  const n = Math.round(Number(durationSeconds));
  if (!Number.isFinite(n)) return 5;
  return Math.max(3, Math.min(15, n));
}

function estimateClipCostUsd({ model = DEFAULT_VEO_MODEL, resolution = "720p", durationSeconds = 5 } = {}) {
  const dur = Math.max(1, Number(durationSeconds) || 5);
  const m = String(model || DEFAULT_VEO_MODEL).toLowerCase();
  const res = String(resolution || "720p").toLowerCase();
  let ratePerSec = 0.07;
  if (isOmniModel(m)) {
    ratePerSec = res === "1080p" ? 0.105 : 0.07;
  } else if (m.includes("fast")) {
    ratePerSec = 0.15;
  } else {
    ratePerSec = 0.4;
  }
  return Number((dur * ratePerSec).toFixed(4));
}

function currentMonthKey(date = new Date()) {
  return date.toISOString().slice(0, 7);
}

function normalizeVeoModel(raw) {
  const clean = String(raw || "").trim();
  if (VEO_MODELS.includes(clean)) return clean;
  return DEFAULT_VEO_MODEL;
}

function snapVeoDuration(durationSeconds, resolution = "720p") {
  if (String(resolution || "").trim().toLowerCase() === "1080p") {
    return 8;
  }
  const n = Number(durationSeconds);
  if (!Number.isFinite(n)) return 6;
  if (n <= 5) return 4;
  if (n <= 7) return 6;
  return 8;
}

function mimeTypeForImage(filePath) {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  return "image/jpeg";
}

function redactKeyHint(key) {
  const s = String(key || "").trim();
  if (!s) return "";
  if (s.length <= 8) return `${s.slice(0, 2)}...${s.slice(-2)}`;
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

function createVeoClient({ dataDir, fetchFn = null, pollIntervalMs: clientPollIntervalMs = 5000 } = {}) {
  const rootDir = path.resolve(dataDir || process.cwd());
  const configPath = path.join(rootDir, ".veo-config.json");
  const usagePath = path.join(rootDir, ".veo-usage.json");
  const doFetch = (...args) => {
    const fn = typeof fetchFn === "function" ? fetchFn : globalThis.fetch;
    if (typeof fn !== "function") {
      throw new Error("Global fetch is not available in this Node runtime");
    }
    return fn(...args);
  };

  function readSavedConfig() {
    if (!fs.existsSync(configPath)) return {};
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeSavedConfig(next) {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    const tmp = `${configPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, configPath);
    fs.chmodSync(configPath, 0o600);
  }

  function readUsageLedger() {
    if (!fs.existsSync(usagePath)) return { months: {} };
    try {
      const parsed = JSON.parse(fs.readFileSync(usagePath, "utf8"));
      return parsed && typeof parsed === "object" && parsed.months && typeof parsed.months === "object"
        ? parsed
        : { months: {} };
    } catch {
      return { months: {} };
    }
  }

  function writeUsageLedger(ledger) {
    fs.mkdirSync(path.dirname(usagePath), { recursive: true });
    const tmp = `${usagePath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(ledger, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, usagePath);
  }

  function recordSpend({ model, resolution, durationSeconds, costUsd, operationName = "" } = {}) {
    const ym = currentMonthKey();
    const ledger = readUsageLedger();
    if (!ledger.months[ym] || typeof ledger.months[ym] !== "object") {
      ledger.months[ym] = { spentUsd: 0, clipCount: 0, totalSeconds: 0, entries: [] };
    }
    const bucket = ledger.months[ym];
    const amt = Math.max(0, Number(costUsd) || 0);
    const dur = Math.max(0, Number(durationSeconds) || 0);
    bucket.spentUsd = Number(((Number(bucket.spentUsd) || 0) + amt).toFixed(4));
    bucket.clipCount = (Number(bucket.clipCount) || 0) + 1;
    bucket.totalSeconds = Number(((Number(bucket.totalSeconds) || 0) + dur).toFixed(2));
    if (!Array.isArray(bucket.entries)) bucket.entries = [];
    bucket.entries.push({
      at: new Date().toISOString(),
      model,
      resolution,
      durationSeconds: dur,
      costUsd: amt,
      ...(operationName ? { operationName } : {}),
    });
    if (bucket.entries.length > 200) {
      bucket.entries.splice(0, bucket.entries.length - 200);
    }
    writeUsageLedger(ledger);
    return bucket;
  }

  function resolveMonthlyBudgetUsd(cfg = null) {
    const c = cfg || readSavedConfig();
    if (c.monthlyBudgetUsd === undefined || c.monthlyBudgetUsd === null || c.monthlyBudgetUsd === "") {
      return DEFAULT_MONTHLY_BUDGET_USD;
    }
    const n = Number(c.monthlyBudgetUsd);
    if (!Number.isFinite(n)) return DEFAULT_MONTHLY_BUDGET_USD;
    return Math.max(0, Math.min(500, Number(n.toFixed(2))));
  }

  function getBudgetStatus({ estimateUsd = 0 } = {}) {
    const cfg = readSavedConfig();
    const ym = currentMonthKey();
    const ledger = readUsageLedger();
    const bucket = (ledger.months && ledger.months[ym]) || {};
    const monthlyBudgetUsd = resolveMonthlyBudgetUsd(cfg);
    const spentUsd = Number((Number(bucket.spentUsd) || 0).toFixed(4));
    const est = Math.max(0, Number(estimateUsd) || 0);
    const remainingUsd = monthlyBudgetUsd > 0 ? Number(Math.max(0, monthlyBudgetUsd - spentUsd).toFixed(4)) : null;
    const percentUsed = monthlyBudgetUsd > 0 ? Number(Math.min(999, (spentUsd / monthlyBudgetUsd) * 100).toFixed(1)) : 0;
    const withinBudget = monthlyBudgetUsd <= 0 ? true : spentUsd + est <= monthlyBudgetUsd + 1e-6;
    return {
      month: ym,
      monthlyBudgetUsd,
      spentUsd,
      remainingUsd,
      clipCount: Number(bucket.clipCount) || 0,
      totalSeconds: Number(bucket.totalSeconds) || 0,
      percentUsed,
      withinBudget,
    };
  }

  function resolveApiKey() {
    const envKey = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
    if (envKey) return { apiKey: envKey, source: "env" };
    const cfg = readSavedConfig();
    const cfgKey = String(cfg.apiKey || "").trim();
    if (cfgKey) return { apiKey: cfgKey, source: "config" };
    return { apiKey: "", source: null };
  }

  function getStatus() {
    const cfg = readSavedConfig();
    const { apiKey, source } = resolveApiKey();
    return {
      ok: true,
      configured: Boolean(apiKey),
      source,
      keyHint: apiKey ? redactKeyHint(apiKey) : "",
      defaultModel: normalizeVeoModel(cfg.defaultModel || DEFAULT_VEO_MODEL),
      models: [...VEO_MODELS],
      flowUrl: FLOW_URL,
      apiKeyUrl: AI_STUDIO_KEY_URL,
      budget: getBudgetStatus(),
    };
  }

  function saveConfig({ apiKey, defaultModel, monthlyBudgetUsd, clearKey } = {}) {
    const cur = readSavedConfig();
    const next = { ...cur };
    if (clearKey) {
      delete next.apiKey;
    } else if (apiKey !== undefined) {
      const cleanKey = String(apiKey || "").trim();
      if (!cleanKey) {
        throw Object.assign(new Error("API key cannot be empty (use clearKey: true to remove)"), { statusCode: 400 });
      }
      if (cleanKey.length < 16 || /\s/.test(cleanKey)) {
        throw Object.assign(new Error("Gemini API key format looks invalid"), { statusCode: 400 });
      }
      next.apiKey = cleanKey;
    }
    if (defaultModel !== undefined) {
      next.defaultModel = normalizeVeoModel(defaultModel);
    } else if (!next.defaultModel) {
      next.defaultModel = DEFAULT_VEO_MODEL;
    }
    if (monthlyBudgetUsd !== undefined && monthlyBudgetUsd !== null && monthlyBudgetUsd !== "") {
      const n = Number(monthlyBudgetUsd);
      if (!Number.isFinite(n)) {
        throw Object.assign(new Error("monthlyBudgetUsd must be a finite number"), { statusCode: 400 });
      }
      next.monthlyBudgetUsd = Math.max(0, Math.min(500, Number(n.toFixed(2))));
    }
    next.updatedAt = new Date().toISOString();
    writeSavedConfig(next);
    return getStatus();
  }

  async function readErrorMessage(resp, fallback) {
    let text = "";
    try {
      text = await resp.text();
    } catch {}
    if (text) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && parsed.error && parsed.error.message) {
          return `${fallback}: HTTP ${resp.status} — ${parsed.error.message}`;
        }
      } catch {}
      return `${fallback}: HTTP ${resp.status} — ${text.slice(0, 300)}`;
    }
    return `${fallback}: HTTP ${resp.status}`;
  }

  function extractGeneratedMedia(op = {}) {
    const r = op && op.response && typeof op.response === "object" ? op.response : {};
    const sampleA =
      r.generateVideoResponse &&
      Array.isArray(r.generateVideoResponse.generatedSamples) &&
      r.generateVideoResponse.generatedSamples[0];
    if (sampleA && sampleA.video) return sampleA.video;
    const sampleB = Array.isArray(r.generatedVideos) && r.generatedVideos[0];
    if (sampleB && sampleB.video) return sampleB.video;
    return null;
  }

  function extractOmniMedia(data = {}) {
    if (data && Array.isArray(data.steps)) {
      for (let i = data.steps.length - 1; i >= 0; i--) {
        const st = data.steps[i];
        if (!st || !Array.isArray(st.content)) continue;
        for (const c of st.content) {
          if (c && c.type === "video" && (c.uri || c.data)) return c;
        }
      }
    }
    if (data && Array.isArray(data.outputs)) {
      for (const o of data.outputs) {
        if (o && o.type === "video" && (o.uri || o.data)) return o;
      }
    }
    if (data && data.output_video && (data.output_video.uri || data.output_video.data)) {
      return data.output_video;
    }
    return null;
  }

  async function saveVideoMedia(media, outputPath, apiKey, emit, meta) {
    emit({ stage: "downloading", ...meta });
    let buf;
    if (media.uri) {
      const dlResp = await doFetch(media.uri, {
        method: "GET",
        headers: { "x-goog-api-key": apiKey },
      });
      if (!dlResp.ok) {
        throw new Error(await readErrorMessage(dlResp, "Video clip download failed"));
      }
      buf = Buffer.from(await dlResp.arrayBuffer());
    } else if (media.data) {
      buf = Buffer.from(String(media.data), "base64");
    } else if (media.bytesBase64Encoded) {
      buf = Buffer.from(String(media.bytesBase64Encoded), "base64");
    } else {
      throw new Error("Video result contained neither uri nor base64 payload");
    }

    if (!buf || buf.length === 0) {
      throw new Error("Downloaded video file was empty");
    }

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    const tmpOut = `${outputPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpOut, buf);
    fs.renameSync(tmpOut, outputPath);
    return buf.length;
  }

  async function generateOmniClip({
    apiKey,
    prompt,
    keyframePath = "",
    outputPath,
    model = DEFAULT_VEO_MODEL,
    aspectRatio = "16:9",
    resolution = "720p",
    durationSeconds = 5,
    previousInteractionId = "",
    pollIntervalMs = clientPollIntervalMs,
    timeoutMs = 420000,
    emit = () => {},
  }) {
    const durSec = snapOmniDuration(durationSeconds);
    const input = [];
    if (keyframePath) {
      if (!fs.existsSync(keyframePath)) {
        throw Object.assign(new Error(`Keyframe image not found: ${keyframePath}`), { statusCode: 400 });
      }
      input.push({
        type: "image",
        data: fs.readFileSync(keyframePath).toString("base64"),
        mime_type: mimeTypeForImage(keyframePath),
      });
    }
    input.push({ type: "text", text: prompt });

    const body = {
      model,
      background: true,
      input,
      response_format: {
        type: "video",
        duration: `${durSec}s`,
        aspect_ratio: aspectRatio || "16:9",
        resolution: resolution || "720p",
      },
      ...(previousInteractionId ? { previous_interaction_id: String(previousInteractionId) } : {}),
    };

    const submitResp = await doFetch(`${GEMINI_API_BASE}/interactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(body),
    });
    if (!submitResp.ok) {
      throw new Error(await readErrorMessage(submitResp, `Gemini Omni (${model}) submit failed`));
    }
    let opData = await submitResp.json();
    const interactionId = String((opData && opData.id) || "").trim();
    if (!interactionId) {
      throw new Error("Gemini Omni response did not include an interaction id");
    }

    const pollUrl = `${GEMINI_API_BASE}/interactions/${encodeURIComponent(interactionId)}`;
    const startMs = Date.now();
    let pollAttempt = 0;

    while (opData.status !== "completed") {
      if (opData.status === "failed" || opData.status === "cancelled") {
        const errText = Array.isArray(opData.errors) && opData.errors.length
          ? opData.errors.map((e) => e.message || e.code || JSON.stringify(e)).join("; ")
          : (opData.error && (opData.error.message || JSON.stringify(opData.error))) || `status=${opData.status}`;
        throw new Error(`Gemini Omni (${model}) generation failed: ${errText}`);
      }
      if (Date.now() - startMs > timeoutMs) {
        throw new Error(`Gemini Omni interaction '${interactionId}' timed out after ${Math.round(timeoutMs / 1000)}s`);
      }
      if (pollIntervalMs > 0) {
        await new Promise((r) => setTimeout(r, pollIntervalMs));
      }
      pollAttempt += 1;
      emit({
        stage: "polling",
        model,
        operationName: interactionId,
        pollAttempt,
        elapsedSec: Math.round((Date.now() - startMs) / 1000),
      });
      const pollResp = await doFetch(pollUrl, {
        method: "GET",
        headers: { "x-goog-api-key": apiKey },
      });
      if (!pollResp.ok) {
        throw new Error(await readErrorMessage(pollResp, `Gemini Omni poll (${interactionId}) failed`));
      }
      opData = await pollResp.json();
    }

    const media = extractOmniMedia(opData);
    if (!media) {
      throw new Error("Gemini Omni interaction completed without a video output payload");
    }
    const bytes = await saveVideoMedia(media, outputPath, apiKey, emit, { model, operationName: interactionId });
    const usage = opData && opData.usage && typeof opData.usage === "object" ? opData.usage : null;
    const costUsd = usage && (Number(usage.total_output_tokens) > 0 || Number(usage.total_input_tokens) > 0)
      ? Number((((Number(usage.total_input_tokens) || 0) * 1.5 + (Number(usage.total_output_tokens) || 0) * 9.0) / 1e6).toFixed(4))
      : estimateClipCostUsd({ model, resolution, durationSeconds: durSec });
    recordSpend({ model, resolution, durationSeconds: durSec, costUsd, operationName: interactionId });
    return {
      ok: true,
      model,
      operationName: interactionId,
      interactionId,
      outputPath,
      bytes,
      durationSeconds: durSec,
      resolution,
      costUsd,
    };
  }

  async function generateClip({
    prompt,
    keyframePath = "",
    outputPath,
    model = DEFAULT_VEO_MODEL,
    aspectRatio = "16:9",
    resolution = "720p",
    durationSeconds = 6,
    previousInteractionId = "",
    pollIntervalMs = clientPollIntervalMs,
    timeoutMs = 420000,
    allowModelFallback = true,
    skipModels = null,
    onProgress = null,
  } = {}) {
    const { apiKey } = resolveApiKey();
    if (!apiKey) {
      throw Object.assign(
        new Error("Gemini API key not configured. Paste a Gemini API key in the Veo 3.1 panel or use Google Flow."),
        { statusCode: 400 }
      );
    }
    const cleanPrompt = String(prompt || "").trim();
    if (!cleanPrompt) {
      throw Object.assign(new Error("Clip prompt is required for Veo generation"), { statusCode: 400 });
    }
    if (!outputPath) {
      throw Object.assign(new Error("outputPath is required for Veo generation"), { statusCode: 400 });
    }

    const targetModel = normalizeVeoModel(model);
    const targetRes = String(resolution || "720p").trim().toLowerCase() === "1080p" ? "1080p" : "720p";
    const emit = (ev) => {
      if (typeof onProgress === "function") {
        try {
          onProgress(ev);
        } catch {}
      }
    };

    if (isOmniModel(targetModel)) {
      const skipped = skipModels instanceof Set ? skipModels : new Set(Array.isArray(skipModels) ? skipModels : []);
      const ordered = allowModelFallback
        ? [targetModel, ...OMNI_FALLBACK_ORDER.filter((m) => m !== targetModel)]
        : [targetModel];
      const candidates = ordered.filter((m) => !skipped.has(m));
      if (!candidates.length) candidates.push(targetModel);
      let lastErr = null;
      for (let i = 0; i < candidates.length; i++) {
        const candidateModel = candidates[i];
        try {
          return await generateOmniClip({
            apiKey,
            prompt: cleanPrompt,
            keyframePath,
            outputPath,
            model: candidateModel,
            aspectRatio,
            resolution: targetRes,
            durationSeconds,
            previousInteractionId,
            pollIntervalMs,
            timeoutMs,
            emit,
          });
        } catch (err) {
          lastErr = err;
          const nextModel = candidates[i + 1];
          if (nextModel && isRateLimitOrQuotaError(err)) {
            const reason = err && err.message ? err.message : String(err);
            emit({
              stage: "model_fallback",
              fromModel: candidateModel,
              toModel: nextModel,
              reason,
              message: `Omni rate-limited on ${candidateModel} — falling back to ${nextModel}`,
            });
            continue;
          }
          throw err;
        }
      }
      throw lastErr;
    }

    const snappedDuration = snapVeoDuration(durationSeconds, targetRes);

    const instance = { prompt: cleanPrompt };
    if (keyframePath) {
      if (!fs.existsSync(keyframePath)) {
        throw Object.assign(new Error(`Keyframe image not found: ${keyframePath}`), { statusCode: 400 });
      }
      instance.image = {
        bytesBase64Encoded: fs.readFileSync(keyframePath).toString("base64"),
        mimeType: mimeTypeForImage(keyframePath),
      };
    }

    const submitUrl = `${GEMINI_API_BASE}/models/${encodeURIComponent(targetModel)}:predictLongRunning`;
    const submitResp = await doFetch(submitUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        instances: [instance],
        parameters: {
          sampleCount: 1,
          aspectRatio: aspectRatio || "16:9",
          resolution: targetRes,
          durationSeconds: snappedDuration,
        },
      }),
    });

    if (!submitResp.ok) {
      throw new Error(await readErrorMessage(submitResp, `Veo (${targetModel}) submit failed`));
    }
    const submitData = await submitResp.json();
    const opName = String((submitData && submitData.name) || "").trim();
    if (!opName) {
      throw new Error("Veo API response did not include an operation name");
    }

    const pollUrl = /^https?:\/\//i.test(opName) ? opName : `${GEMINI_API_BASE}/${opName.replace(/^\/+/, "")}`;
    const startMs = Date.now();
    let opData = submitData;
    let pollAttempt = 0;

    while (!opData.done) {
      if (Date.now() - startMs > timeoutMs) {
        throw new Error(`Veo operation '${opName}' timed out after ${Math.round(timeoutMs / 1000)}s`);
      }
      if (pollIntervalMs > 0) {
        await new Promise((r) => setTimeout(r, pollIntervalMs));
      }
      pollAttempt += 1;
      emit({ stage: "polling", model: targetModel, operationName: opName, pollAttempt, elapsedSec: Math.round((Date.now() - startMs) / 1000) });

      const pollResp = await doFetch(pollUrl, {
        method: "GET",
        headers: { "x-goog-api-key": apiKey },
      });
      if (!pollResp.ok) {
        throw new Error(await readErrorMessage(pollResp, `Veo poll (${opName}) failed`));
      }
      opData = await pollResp.json();
    }

    if (opData.error) {
      const msg = opData.error.message || JSON.stringify(opData.error);
      throw new Error(`Veo generation failed: ${msg}`);
    }

    const media = extractGeneratedMedia(opData);
    if (!media) {
      throw new Error("Veo operation completed without a video URI or encoded payload");
    }

    const bytes = await saveVideoMedia(media, outputPath, apiKey, emit, { model: targetModel, operationName: opName });
    const costUsd = estimateClipCostUsd({ model: targetModel, resolution: targetRes, durationSeconds: snappedDuration });
    recordSpend({ model: targetModel, resolution: targetRes, durationSeconds: snappedDuration, costUsd, operationName: opName });

    return {
      ok: true,
      model: targetModel,
      operationName: opName,
      outputPath,
      bytes,
      durationSeconds: snappedDuration,
      resolution: targetRes,
      costUsd,
    };
  }

  async function renderBatch({
    assetsDir,
    clips = [],
    model = DEFAULT_VEO_MODEL,
    aspectRatio = "16:9",
    resolution = "720p",
    force = false,
    ignoreBudget = false,
    concurrency = 1,
    pollIntervalMs = clientPollIntervalMs,
    onProgress = null,
  } = {}) {
    if (!assetsDir) throw Object.assign(new Error("assetsDir is required"), { statusCode: 400 });
    fs.mkdirSync(assetsDir, { recursive: true });
    const status = getStatus();
    const targetModel = normalizeVeoModel(model || status.defaultModel);

    const pending = [];
    const cached = [];
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i] || {};
      const clipId = String(c.id || `clip-${i + 1}`);
      const outputFile = path.basename(String(c.outputFile || c.src || `${clipId}.mp4`));
      const outPath = path.join(assetsDir, outputFile);
      if (!force && fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) {
        cached.push({ id: clipId, outputFile, path: outPath, cached: true });
        continue;
      }
      let keyframePath = "";
      const keyframe = String(c.keyframe || c.imageFile || c.image || "").trim();
      if (keyframe) {
        keyframePath = path.join(assetsDir, path.basename(keyframe));
        if (!fs.existsSync(keyframePath)) {
          throw Object.assign(new Error(`Keyframe image '${path.basename(keyframe)}' for clip '${clipId}' not found`), {
            statusCode: 400,
          });
        }
      }
      pending.push({
        id: clipId,
        prompt: String(c.prompt || "Smooth natural cinematic motion, coherent lighting, crisp detail").trim(),
        keyframePath,
        outputFile,
        outPath,
        durationSeconds: Number(c.durationSec || c.durationSeconds) || 6,
        model: normalizeVeoModel(c.model || targetModel),
      });
    }

    if (!pending.length) {
      return {
        ok: true,
        skipped: true,
        model: targetModel,
        renderedCount: 0,
        cachedCount: cached.length,
        clips: cached,
      };
    }

    if (!status.configured) {
      throw Object.assign(
        new Error("Gemini API key not configured. Paste a Gemini API key in Veo 3.1 / Flow or upload clips from labs.google/flow."),
        { statusCode: 400 }
      );
    }

    const estimatedBatchUsd = Number(
      pending
        .reduce(
          (sum, c) =>
            sum + estimateClipCostUsd({ model: c.model || targetModel, resolution, durationSeconds: c.durationSeconds }),
          0
        )
        .toFixed(4)
    );
    const budgetCheck = getBudgetStatus({ estimateUsd: estimatedBatchUsd });
    if (!ignoreBudget && budgetCheck.monthlyBudgetUsd > 0 && !budgetCheck.withinBudget) {
      throw Object.assign(
        new Error(
          `Monthly Gemini Omni/Veo budget exceeded: spent $${budgetCheck.spentUsd.toFixed(2)} of $${budgetCheck.monthlyBudgetUsd.toFixed(2)} (${budgetCheck.month}), estimated batch $${estimatedBatchUsd.toFixed(2)}. Raise the cap or wait for next month's refresh.`
        ),
        { statusCode: 402, code: "BUDGET_EXCEEDED", budget: budgetCheck, estimatedBatchUsd }
      );
    }

    const emit = (ev) => {
      if (typeof onProgress === "function") {
        try {
          onProgress(ev);
        } catch {}
      }
    };

    const rendered = [];
    const errors = [];
    const rateLimitedModels = new Set();
    const maxConc = Math.max(1, Math.min(8, Math.floor(Number(concurrency) || 1)));
    let nextIdx = 0;

    async function runWorker() {
      while (true) {
        const i = nextIdx++;
        if (i >= pending.length) break;
        const c = pending[i];
        let clipModel = c.model || targetModel;
        if (isOmniModel(clipModel) && rateLimitedModels.has(clipModel)) {
          const nextHealthy = OMNI_FALLBACK_ORDER.find((m) => !rateLimitedModels.has(m));
          if (nextHealthy) clipModel = nextHealthy;
        }
        emit({
          stage: "clip_start",
          model: clipModel,
          clipId: c.id,
          clipIndex: i + 1,
          clipTotal: pending.length,
        });
        try {
          const res = await generateClip({
            prompt: c.prompt,
            keyframePath: c.keyframePath,
            outputPath: c.outPath,
            model: clipModel,
            aspectRatio,
            resolution,
            durationSeconds: c.durationSeconds,
            pollIntervalMs,
            skipModels: rateLimitedModels,
            onProgress: (ev) => {
              if (ev && ev.stage === "model_fallback" && ev.fromModel) {
                rateLimitedModels.add(ev.fromModel);
              }
              emit({
                ...ev,
                clipId: c.id,
                clipIndex: i + 1,
                clipTotal: pending.length,
              });
            },
          });
          rendered.push({
            id: c.id,
            outputFile: c.outputFile,
            path: c.outPath,
            bytes: res.bytes,
            model: res.model || clipModel,
            cached: false,
            operationName: res.operationName,
          });
          emit({
            stage: "clip_done",
            model: res.model || clipModel,
            clipId: c.id,
            clipIndex: i + 1,
            clipTotal: pending.length,
            bytes: res.bytes,
          });
        } catch (err) {
          if (maxConc <= 1) throw err;
          const msg = err && err.message ? err.message : String(err);
          errors.push({ id: c.id, error: msg });
          emit({
            stage: "clip_error",
            model: clipModel,
            clipId: c.id,
            clipIndex: i + 1,
            clipTotal: pending.length,
            error: msg,
          });
        }
      }
    }

    const workers = [];
    const workerCount = Math.min(maxConc, pending.length);
    for (let w = 0; w < workerCount; w++) workers.push(runWorker());
    await Promise.all(workers);

    if (errors.length > 0 && rendered.length === 0) {
      throw new Error(`All ${errors.length} clip(s) failed; first error (${errors[0].id}): ${errors[0].error}`);
    }

    return {
      ok: true,
      skipped: false,
      model: targetModel,
      renderedCount: rendered.length,
      cachedCount: cached.length,
      ...(errors.length ? { failedCount: errors.length, errors } : {}),
      budget: getBudgetStatus(),
      clips: [...cached, ...rendered],
    };
  }

  return {
    DEFAULT_VEO_MODEL,
    DEFAULT_MONTHLY_BUDGET_USD,
    VEO_MODELS: [...VEO_MODELS],
    getStatus,
    getBudgetStatus,
    getApiKey: () => resolveApiKey().apiKey || "",
    estimateClipCostUsd,
    saveConfig,
    generateClip,
    renderBatch,
  };
}

module.exports = {
  DEFAULT_VEO_MODEL,
  DEFAULT_MONTHLY_BUDGET_USD,
  OMNI_FALLBACK_ORDER,
  VEO_MODELS,
  isOmniModel,
  isRateLimitOrQuotaError,
  snapOmniDuration,
  estimateClipCostUsd,
  normalizeVeoModel,
  snapVeoDuration,
  createVeoClient,
};
