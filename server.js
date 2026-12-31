"use strict";

const { execFile, spawnSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const { loadShared } = require("./lib/shared-loader");
const { createProjectStore, sanitizeId } = require("./lib/project-store");
const { createVoiceClient, EMOTION_PRESETS, findBin } = require("./lib/voice-client");
const { createSceneRenderer } = require("./lib/scene-renderers");
const { createAssembler } = require("./lib/assembler");
const { buildMotionHtmlDocument } = require("./lib/scene-renderers");
const { buildKineticStageHtml, buildParallaxArtHtml, buildThreeStageHtml } = require("./lib/motion-engine");
const { computeAudioEnvelope } = require("./lib/audio-envelope");
const { resolveEffectiveSceneOverrides, diffOverrideSession, normalizeSceneOverrides } = require("./lib/manual-overrides");
const { createMotionReferenceLibrary } = require("./lib/motion-reference-library");
const { optimizeActorMotionFit, closeFallbackBrowser } = require("./lib/motion-fit-optimizer");
const { scoreMotionFit, scoreSkeletonMotionFit } = require("./lib/motion-fit-scorer");
const motionSkeletonClip = require("./lib/motion-skeleton-clip");
const { importBvhToMotionClip } = require("./lib/bvh-mocap-importer");
const { extractPoseSkeletonFromVideo } = require("./lib/pose-skeleton-extractor");
const { sha256Json } = require("./lib/assembler");
const {
  listBlinkAssets,
  listShared2dLibrary,
  resolveSafeBlinkAssetPath,
  importBlinkAssetToProject,
  exportProjectAssetsToSharedLibrary,
} = require("./lib/blink-asset-bridge");
const { syncBlinkAnimationLab } = require("./lib/blink-animation-lab");
const {
  MANUAL_SCENE_PRESETS,
  normalizeManualSceneSpec,
  buildManualSceneHtml,
} = require("./lib/manual-scene-compiler");
const {
  ANATOMY_BLUEPRINTS,
  validateRigManifest,
} = require("./lib/articulation-engine");
const {
  RIG_ARCHETYPES,
  TEMPERAMENTS,
  BIOME_PRESETS,
} = require("./lib/rig-archetypes");
const { STORY_TEMPLATES } = require("./lib/story-agents");
const { createAgyBridge } = require("./lib/agy-bridge");
const { createYouTubePublisher, normalizeLinkEntries, buildVideoDescription, buildVideoTags, linkCompanionProjects, validateSlopChannelVisualGate } = require("./lib/youtube-publisher");
const { createYouTubeChannelGuard } = require("./lib/youtube-channel-guard");
const { createAlgoRecoveryAgent } = require("./lib/algo-recovery-agent");
const { auditYouTubePackaging, buildOptimizedHashtags } = require("./lib/youtube-optimizer");
const { createWaymarkWorkbench, loadVideoConfig, saveVideoConfig } = require("./lib/waymark-workbench");
const { createDailyPipeline, computeOptimalPublishSlots } = require("./lib/daily-pipeline");
const { createGitHubPipeline } = require("./lib/github-pipeline");
const { createShortsBenchmark } = require("./lib/shorts-benchmark");
const { createCommunityEngager, validateCommentSafety, isOwnChannelAuthor } = require("./lib/community-engager");
const { auditStoryboard, auditBuild } = require("./lib/consistency-auditor");
const { auditStoryboardTruth } = require("./lib/truth-engine");
const { runScoobySniffTest } = require("./lib/scooby-sniff-test");
const { runRandomQaSample, pipeQaFindingsToFeedback, recordAgentQaVerdict } = require("./lib/qa-sampler");
const { buildDefaultVideoGraph, resolveVideoGraphTimings, auditVideoGraph } = require("./lib/video-graph");
const { resolveCreatorBrand, sanitizeCreatorBrand } = require("./lib/brand-kit");
const { createColabClient } = require("./lib/colab-client");
const celSlopEngine = require("./lib/cel-slop-engine");
const { createVeoClient } = require("./lib/veo-client");
const { createLocalVideoClient } = require("./lib/local-video-client");
const { createPipelineRunner } = require("./lib/pipeline-runner");
const { createTokenBurner } = require("./lib/token-burner");
const aquariumSeries = require("./lib/aquarium-series");
const versusSeries = require("./lib/versus-series");
const celSeries = require("./lib/cel-series-engine");

const appKit = loadShared("app-kit");
const eventBus = loadShared("event-bus");

const PUBLIC_DIR = path.join(__dirname, "public");
const PKG_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8")).version || "1.0.0";
  } catch {
    return "1.0.0";
  }
})();

const MEDIA_MIMES = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".otf": "font/otf",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".srt": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function resolveSafeSubpath(rootDir, rawRel) {
  if (!rootDir || rawRel === undefined || rawRel === null) return null;
  let decoded = "";
  try {
    decoded = decodeURIComponent(String(rawRel));
  } catch {
    return null;
  }
  if (!decoded || decoded.includes("\0") || decoded.includes("\\")) return null;
  const trimmed = decoded.replace(/^\/+/, "");
  if (!trimmed) return null;
  const segments = trimmed.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") return null;
  }
  const absRoot = path.resolve(rootDir);
  const full = path.resolve(absRoot, trimmed);
  if (!full.startsWith(absRoot + path.sep)) return null;
  if (fs.existsSync(full)) {
    try {
      const realRoot = fs.realpathSync(absRoot);
      const realFull = fs.realpathSync(full);
      if (!realFull.startsWith(realRoot + path.sep)) return null;
      if (!fs.statSync(realFull).isFile()) return null;
    } catch {
      return null;
    }
  }
  return full;
}

function rewriteStagePreviewHtml(html, { basePath, projectId, sceneId }) {
  const cleanBase = basePath || "";
  const assetsPrefix = `${cleanBase}/api/projects/${encodeURIComponent(projectId)}/assets`;
  const previewPrefix = `${cleanBase}/stage-preview/${encodeURIComponent(projectId)}/${encodeURIComponent(sceneId)}`;
  let out = String(html || "");
  out = out.replace(/(["'(])\/assets\//g, `$1${assetsPrefix}/`);
  out = out.replace(/(["'])\/assets(["'])/g, `$1${assetsPrefix}$2`);
  out = out.replace(/(["'])\/vendor\/stage-kit\.js(["'])/g, `$1${cleanBase}/vendor/stage-kit.js$2`);
  out = out.replace(/(["'(])\/vendor\/three\//g, `$1${cleanBase}/vendor/three/`);
  out = out.replace(/(["'(])\/shared-paper\//g, `$1${previewPrefix}/shared-paper/`);
  out = out.replace(/(["'(])\/game-assets\//g, `$1${previewPrefix}/game-assets/`);
  out = out.replace(
    /(["'(])\/(bg\.img|actor-proxy\.png|actor-scout\.png|art\.img|depth\.img|asset\.glb)(["')])/g,
    `$1${previewPrefix}/$2$3`
  );
  return out;
}

function injectStagePreviewBootstrap(html, { basePath, bootstrap }) {
  const cleanBase = basePath || "";
  const safeJson = JSON.stringify(bootstrap || {}).replace(/<\/script/gi, "<\\/script");
  const tags =
    `<script type="application/json" id="__vsPreviewBootstrap">${safeJson}</script>\n` +
    `<script src="${cleanBase}/manual-preview-bridge.js"></script>\n`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}\n${tags}`);
  }
  return `${tags}${html}`;
}

function readBinaryBody(req, maxBytes = 100 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        try {
          req.destroy();
        } catch {}
        return reject(Object.assign(new Error(`Body exceeded ${maxBytes} bytes`), { statusCode: 413 }));
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function serveFileWithRange(filePath, req, res) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return appKit.sendJson(res, 404, { ok: false, error: "Build artifact not found" }, { req });
  }
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mime = MEDIA_MIMES[ext] || "application/octet-stream";
  const range = req.headers && req.headers.range;

  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if (!m) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      return res.end();
    }
    const start = m[1] ? parseInt(m[1], 10) : 0;
    const end = m[2] ? Math.min(stat.size - 1, parseInt(m[2], 10)) : stat.size - 1;
    if (start >= stat.size || start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      return res.end();
    }
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Accept-Ranges": "bytes",
      "Content-Length": String(end - start + 1),
      "Content-Type": mime,
      "Cache-Control": "no-cache",
    });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(filePath, { start, end }).pipe(res);
  }

  res.writeHead(200, {
    "Content-Length": String(stat.size),
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
  });
  if (req.method === "HEAD") return res.end();
  return fs.createReadStream(filePath).pipe(res);
}

function createVideoStudioApp(opts = {}) {
  const port = opts.port !== undefined ? opts.port : parseInt(process.env.PORT || "4700", 10) || 4700;
  const basePath = appKit.normalizeBasePath(
    opts.basePath !== undefined ? opts.basePath : process.env.BASE_PATH || "/video-studio"
  );
  const nodeId = opts.nodeId || process.env.NODE_ID || os.hostname().replace(/\.local$/i, "");
  const clusterAgentUrl = opts.clusterAgentUrl || process.env.CLUSTER_AGENT_URL || "http://127.0.0.1:8080";
  const fetchFn = opts.fetchFn || globalThis.fetch;
  const knowledgeGraphFile = opts.knowledgeGraphFile || path.join(os.homedir(), ".cluster", "knowledge-graph.json");
  const blinkAssetsDir = opts.blinkAssetsDir || "";

  function execFileAsync(cmd, args, execOpts = {}) {
    return new Promise((resolve, reject) => {
      execFile(cmd, args, { maxBuffer: 8 * 1024 * 1024, ...execOpts }, (err, stdout, stderr) => {
        if (err) {
          return reject(
            Object.assign(new Error((stderr || stdout || err.message || String(err)).trim()), {
              statusCode: 500,
              stdout: String(stdout || ""),
              stderr: String(stderr || ""),
            })
          );
        }
        resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
      });
    });
  }

  function listProjectRigs(proj) {
    const tree = store.listAssetsRecursive(proj.id);
    const out = [];
    for (const f of tree.files) {
      if (!/-rig(-hd)?\.json$/i.test(f.name)) continue;
      const full = resolveSafeSubpath(proj.assetsDir, f.relPath);
      if (!full || !fs.existsSync(full)) continue;
      let manifest = null;
      try {
        manifest = JSON.parse(fs.readFileSync(full, "utf8"));
      } catch {
        continue;
      }
      const validation = validateRigManifest(manifest);
      const qaRel = f.relPath.replace(/-rig(-hd)?\.json$/i, "-rig-qa.png");
      const qaFull = resolveSafeSubpath(proj.assetsDir, qaRel);
      const hasQa = Boolean(qaFull && fs.existsSync(qaFull));
      out.push({
        relPath: f.relPath,
        name: f.name,
        creatureId: String((manifest && (manifest.creatureId || manifest.name)) || f.name.replace(/-rig(-hd)?\.json$/i, "")),
        family: String((manifest && manifest.family) || ""),
        version: Number((manifest && manifest.version) || 1),
        source: String((manifest && manifest.source) || "studio"),
        validation,
        qaRelPath: hasQa ? qaRel : "",
        qaUrl: hasQa ? `${basePath}/api/projects/${encodeURIComponent(proj.id)}/assets/${qaRel.split("/").map(encodeURIComponent).join("/")}` : "",
      });
    }
    return out;
  }

  function listProjectMaps(proj) {
    const tree = store.listAssetsRecursive(proj.id);
    const out = [];
    for (const f of tree.files) {
      if (!/-map\.json$/i.test(f.name)) continue;
      const full = resolveSafeSubpath(proj.assetsDir, f.relPath);
      if (!full || !fs.existsSync(full)) continue;
      let map = null;
      try {
        map = JSON.parse(fs.readFileSync(full, "utf8"));
      } catch {
        continue;
      }
      const qaRel = f.relPath.replace(/-map\.json$/i, "-map-qa.png");
      const qaFull = resolveSafeSubpath(proj.assetsDir, qaRel);
      const hasQa = Boolean(qaFull && fs.existsSync(qaFull));
      out.push({
        relPath: f.relPath,
        name: f.name,
        mapName: String((map && map.name) || f.name.replace(/-map\.json$/i, "")),
        biome: String((map && map.biome) || ""),
        logicalSize: Array.isArray(map && map.logicalSize) ? map.logicalSize : [1280, 720],
        farPlate: String((map && map.farPlate) || ""),
        occluderPlate: String((map && map.occluderPlate) || ""),
        qaRelPath: hasQa ? qaRel : "",
        qaUrl: hasQa ? `${basePath}/api/projects/${encodeURIComponent(proj.id)}/assets/${qaRel.split("/").map(encodeURIComponent).join("/")}` : "",
      });
    }
    return out;
  }

  function loadAlignByScene(proj) {
    let timeline = [];
    if (proj && proj.latestBuild) {
      if (Array.isArray(proj.latestBuild.timeline)) {
        timeline = proj.latestBuild.timeline;
      } else if (proj.latestBuild.revision && proj.buildsDir) {
        const bf = path.join(proj.buildsDir, proj.latestBuild.revision, "build.json");
        if (fs.existsSync(bf)) {
          try {
            const parsed = JSON.parse(fs.readFileSync(bf, "utf8"));
            if (Array.isArray(parsed.timeline)) timeline = parsed.timeline;
          } catch {}
        }
      }
    }
    const alignByScene = {};
    if (proj && proj.audioCacheDir) {
      for (const tl of timeline) {
        if (!tl || !tl.sceneId || !tl.audioHash) continue;
        const alignPath = path.join(proj.audioCacheDir, `${tl.audioHash}.align.json`);
        if (fs.existsSync(alignPath)) {
          try {
            const savedAlign = JSON.parse(fs.readFileSync(alignPath, "utf8"));
            if (Array.isArray(savedAlign.segments)) {
              alignByScene[tl.sceneId] = savedAlign.segments;
            }
          } catch {}
        }
      }
    }
    return { timeline, alignByScene };
  }

  function buildGraphPayload(proj, rawGraph) {
    const { timeline, alignByScene } = loadAlignByScene(proj);
    const resolved = resolveVideoGraphTimings(rawGraph, {
      storyboard: (proj && proj.storyboard) || {},
      timeline,
      alignByScene,
    });
    const audit = auditVideoGraph(rawGraph, {
      storyboard: (proj && proj.storyboard) || {},
      timeline,
      alignByScene,
    });
    return {
      ok: true,
      projectId: proj.id,
      graph: rawGraph,
      resolved,
      audit,
    };
  }

  async function searchMainKnowledgeGraph(queryTerm) {
    const q = String(queryTerm || "").trim();
    const ql = q.toLowerCase();
    const mapNode = (n) => ({
      id: String(n.id || "").trim(),
      type: String(n.type || "entity").trim(),
      label: String(n.label || n.id || "").trim(),
      tags: Array.isArray(n.tags) ? n.tags.slice(0, 6) : [],
    });
    const filterList = (list) =>
      list
        .filter((n) => n && n.id)
        .filter((n) => {
          if (!ql) return true;
          const hay = `${n.id} ${n.label || ""} ${n.type || ""} ${(Array.isArray(n.tags) ? n.tags.join(" ") : "")}`.toLowerCase();
          return hay.includes(ql);
        })
        .slice(0, 12)
        .map(mapNode);

    if (typeof fetchFn === "function") {
      try {
        if (q) {
          const resp = await fetchFn(`${clusterAgentUrl.replace(/\/+$/, "")}/knowledge-graph/api/query`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mode: "fts", query: q, limit: 12 }),
            signal: AbortSignal.timeout(4000),
          });
          if (resp && resp.ok) {
            const data = await resp.json();
            if (Array.isArray(data.hits) && data.hits.length > 0) {
              return { source: "live-fts", nodes: data.hits.slice(0, 12).map(mapNode) };
            }
          }
        }
        const graphResp = await fetchFn(`${clusterAgentUrl.replace(/\/+$/, "")}/knowledge-graph/api/graph`, {
          method: "GET",
          signal: AbortSignal.timeout(4000),
        });
        if (graphResp && graphResp.ok) {
          const gData = await graphResp.json();
          const rawNodes = Array.isArray(gData.nodes)
            ? gData.nodes
            : gData.nodes && typeof gData.nodes === "object"
              ? Object.values(gData.nodes)
              : [];
          if (rawNodes.length > 0) {
            return { source: "live-graph", nodes: filterList(rawNodes) };
          }
        }
      } catch {}
    }

    if (knowledgeGraphFile && fs.existsSync(knowledgeGraphFile)) {
      try {
        const disk = JSON.parse(fs.readFileSync(knowledgeGraphFile, "utf8"));
        const rawNodes = Array.isArray(disk.nodes)
          ? disk.nodes
          : disk.nodes && typeof disk.nodes === "object"
            ? Object.values(disk.nodes)
            : [];
        return { source: "disk-cache", nodes: filterList(rawNodes) };
      } catch {}
    }
    return { source: "empty", nodes: [] };
  }

  const disableMqtt = Boolean(opts.disableMqtt || process.env.DISABLE_MQTT === "1");
  const bus = disableMqtt
    ? null
    : opts.bus ||
      eventBus.createBusClient({
        app: "video-studio",
        instanceId: nodeId,
        nodeId,
        version: PKG_VERSION,
        url: `http://127.0.0.1:${port}${basePath}/`,
        capabilities: ["video-studio", "voice-clone", "youtube-pipeline"],
        primaryHost: process.env.MQTT_HOST || undefined,
        fallbackHost: process.env.MQTT_FALLBACK_HOST || undefined,
        port: parseInt(process.env.MQTT_PORT || "1883", 10) || 1883,
        clusterAgentUrl,
        clusterToken: process.env.CLUSTER_TOKEN || "",
        autoDiscover: opts.autoDiscover !== false,
      });

  const store = opts.store || createProjectStore({ dataDir: opts.dataDir });
  const aquariumSeriesDir = path.join(store.rootDir, "series", aquariumSeries.AQUARIUM_SERIES_ID);
  const versusSeriesDir = path.join(store.rootDir, "series", versusSeries.VERSUS_SERIES_ID);
  const celSeriesDir = path.join(store.rootDir, "series", celSeries.CEL_SERIES_ID);
  const voiceClient = opts.voiceClient || createVoiceClient();
  const colabClient = opts.colabClient || createColabClient({ dataDir: store.rootDir });
  const veoClient =
    opts.veoClient ||
    createVeoClient({
      dataDir: store.rootDir,
      fetchFn: opts.fetchFn,
      ...(opts.veoPollIntervalMs !== undefined ? { pollIntervalMs: opts.veoPollIntervalMs } : {}),
    });
  const colabJobs = new Map();
  const veoJobs = new Map();
  const localVideoClient =
    opts.localVideoClient ||
    createLocalVideoClient({
      baseUrl: opts.localVideoUrl || "",
      fetchFn: opts.fetchFn,
    });
  const localVideoJobs = new Map();
  const motionFitJobs = new Map();
  const motionRefLib =
    opts.motionRefLib ||
    createMotionReferenceLibrary({
      rootDir: opts.motionRefsDir || path.join(store.rootDir, "motion-references"),
      fetchFn: opts.fetchFn,
      localVideoClient,
      videoConfigPath: opts.videoConfigPath,
    });
  const activeBuildProjectIds = new Set();

  function renderSideBySideCompareMp4({ refClipPath, rigMp4Path, outMp4Path, fitScore = null, label = "STAGEKIT FIT" }) {
    const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN") || "ffmpeg";
    const safeScore = fitScore !== null && Number.isFinite(Number(fitScore)) ? ` ${Math.round(Number(fitScore))}/100` : "";
    const rightLabel = `${String(label || "STAGEKIT FIT").replace(/[:'\\]/g, "")}${safeScore}`;
    const fcWithText =
      `[0:v]scale=-2:540:flags=lanczos,pad=iw:540:(ow-iw)/2:0:black,setsar=1,` +
      `drawtext=text='REFERENCE':fontcolor=0x38bdf8:fontsize=20:x=16:y=14:box=1:boxcolor=0x020617@0.72:boxborderw=6[left];` +
      `[1:v]scale=-2:540:flags=lanczos,pad=iw:540:(ow-iw)/2:0:black,setsar=1,` +
      `drawtext=text='${rightLabel}':fontcolor=0xf59e0b:fontsize=20:x=16:y=14:box=1:boxcolor=0x020617@0.72:boxborderw=6[right];` +
      `[left][right]hstack=inputs=2:shortest=1[v]`;
    const fcPlain =
      `[0:v]scale=-2:540:flags=lanczos,setsar=1[left];` +
      `[1:v]scale=-2:540:flags=lanczos,setsar=1[right];` +
      `[left][right]hstack=inputs=2:shortest=1[v]`;

    for (const fc of [fcWithText, fcPlain]) {
      const proc = spawnSync(
        ffmpegBin,
        [
          "-y",
          "-v",
          "error",
          "-stream_loop",
          "-1",
          "-i",
          refClipPath,
          "-i",
          rigMp4Path,
          "-filter_complex",
          fc,
          "-map",
          "[v]",
          "-an",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "24",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
          outMp4Path,
        ],
        { encoding: "utf8", timeout: 90000 }
      );
      if (proc.status === 0 && fs.existsSync(outMp4Path)) {
        return { ok: true, outMp4Path, labeled: fc === fcWithText };
      }
    }
    throw new Error("ffmpeg side-by-side comparison render failed");
  }

  function resolveLocalLoopbackPreviewUrl(projectId, sceneId) {
    const addr = server.address();
    const activePort = addr && typeof addr === "object" && addr.port ? addr.port : port;
    return `http://127.0.0.1:${activePort}${basePath}/stage-preview/${encodeURIComponent(projectId)}/${encodeURIComponent(sceneId)}/`;
  }

  function findActiveMediaJob(projectId) {
    const cleanId = String(projectId || "").trim();
    if (!cleanId) return null;
    for (const jobMap of [localVideoJobs, colabJobs, veoJobs]) {
      for (const job of jobMap.values()) {
        if (job && job.projectId === cleanId && (job.status === "running" || job.status === "queued")) {
          return job;
        }
      }
    }
    return null;
  }

  let pipelineRunner = null;
  async function getBusyProjectIds() {
    const busy = new Set(activeBuildProjectIds);
    if (pipelineRunner && typeof pipelineRunner.getBusyProjectIds === "function") {
      for (const id of pipelineRunner.getBusyProjectIds()) busy.add(id);
    }
    for (const jobMap of [localVideoJobs, colabJobs, veoJobs]) {
      for (const job of jobMap.values()) {
        if (job && job.projectId && (job.status === "running" || job.status === "queued")) {
          busy.add(job.projectId);
        }
      }
    }
    if (typeof opts.getBusyProjectIds === "function") {
      try {
        const extra = await opts.getBusyProjectIds();
        for (const id of extra || []) {
          if (id) busy.add(String(id));
        }
      } catch {}
    }
    return busy;
  }

  function formatProgressLine(ev = {}) {
    if (!ev || typeof ev !== "object") return "";
    if (ev.stage === "error") return `Error: ${ev.error || "Unknown failure"}`;
    if (ev.stage === "gpu_fallback") {
      return `GPU fallback: ${ev.fromGpu || "?"} → ${ev.toGpu || "?"}${ev.reason ? ` (${ev.reason})` : ""}`;
    }
    const info = ev.clipId ? ` [${ev.clipIndex || "?"}/${ev.clipTotal || "?"} ${ev.clipId}]` : "";
    const gpuTag = ev.gpu ? ` (${ev.gpu})` : "";
    const elapsedTag = ev.elapsedSec ? ` (${ev.elapsedSec}s)` : "";
    return `${ev.stage || "progress"}${gpuTag}${info}${elapsedTag}`;
  }

  function createTrackedJob(jobMap, meta = {}) {
    const id = `${meta.kind || "job"}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const job = {
      id,
      status: "running",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      logs: [],
      result: null,
      error: null,
      ...meta,
    };
    jobMap.set(id, job);
    while (jobMap.size > 25) {
      const oldestKey = jobMap.keys().next().value;
      if (!oldestKey) break;
      jobMap.delete(oldestKey);
    }
    return job;
  }

  function pushJobLog(job, line) {
    if (!job || !line) return;
    job.logs.push(String(line));
    if (job.logs.length > 200) job.logs.splice(0, job.logs.length - 200);
    job.updatedAt = new Date().toISOString();
  }

  function serializeJob(job) {
    if (!job) return null;
    return {
      id: job.id,
      kind: job.kind,
      projectId: job.projectId,
      status: job.status,
      gpu: job.gpu,
      engine: job.engine,
      model: job.model,
      resolution: job.resolution,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      logs: [...job.logs],
      result: job.result,
      error: job.error,
    };
  }

  function listTrackedJobs(jobMap) {
    return Array.from(jobMap.values())
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(serializeJob);
  }
  const renderer = opts.renderer || createSceneRenderer({ colabClient, localVideoClient });
  const channelGuardLedgerPath =
    opts.channelGuardLedgerPath ||
    (opts.store || opts.dataDir
      ? path.join(store.rootDir || opts.dataDir || os.tmpdir(), "youtube-channel-ledger.json")
      : undefined);
  const channelGuard =
    opts.channelGuard ||
    createYouTubeChannelGuard({
      videoConfigPath: opts.videoConfigPath,
      ledgerPath: channelGuardLedgerPath,
      store,
    });
  const youtube = opts.youtube || createYouTubePublisher({ oauthPath: opts.youtubeOauthPath, channelGuard });
  const workbench = opts.workbench || createWaymarkWorkbench({ configPath: opts.videoConfigPath });

  function getDefaultLinks() {
    const cfg = opts.videoConfigPath ? loadVideoConfig(opts.videoConfigPath) : workbench.loadConfig();
    return normalizeLinkEntries((cfg && cfg.defaultLinks) || []);
  }

  function setDefaultLinks(links) {
    const clean = normalizeLinkEntries(links);
    if (opts.videoConfigPath) {
      saveVideoConfig({ defaultLinks: clean }, opts.videoConfigPath);
    } else {
      saveVideoConfig({ defaultLinks: clean });
    }
    return clean;
  }

  function getCreatorBrand(meta = {}) {
    const cfg = opts.videoConfigPath ? loadVideoConfig(opts.videoConfigPath) : workbench.loadConfig();
    return resolveCreatorBrand({
      meta,
      config: cfg || {},
      defaultLinks: getDefaultLinks(),
    });
  }

  function setCreatorBrand(patch = {}) {
    const cfg = opts.videoConfigPath ? loadVideoConfig(opts.videoConfigPath) : workbench.loadConfig();
    const nextBrand = sanitizeCreatorBrand(patch, (cfg && cfg.creatorBrand) || {});
    if (opts.videoConfigPath) {
      saveVideoConfig({ creatorBrand: nextBrand }, opts.videoConfigPath);
    } else {
      saveVideoConfig({ creatorBrand: nextBrand });
    }
    return getCreatorBrand();
  }

  function getRecentProjectTitles(excludeProjectId = "", limit = 5) {
    const cleanExclude = String(excludeProjectId || "").trim();
    const list = typeof store.listProjects === "function" ? store.listProjects() : [];
    return list
      .filter((p) => p && p.id !== cleanExclude && String(p.title || "").trim())
      .sort((a, b) => {
        const tb = String((b.youtube && b.youtube.uploadedAt) || b.updatedAt || b.createdAt || "");
        const ta = String((a.youtube && a.youtube.uploadedAt) || a.updatedAt || a.createdAt || "");
        return tb.localeCompare(ta);
      })
      .slice(0, Math.max(1, Number(limit) || 5))
      .map((p) => String(p.title).trim());
  }

  const assembler = opts.assembler || createAssembler({ store, voiceClient, renderer, getCreatorBrand });
  const agy =
    opts.agy ||
    createAgyBridge({
      clusterAgentUrl,
      localPort: port,
      basePath,
      getCreatorBrand,
      getRecentTitles: (excludeId) => getRecentProjectTitles(excludeId, 5),
    });
  const communityEngager =
    opts.communityEngager ||
    createCommunityEngager({
      youtube,
      videoConfigPath: opts.videoConfigPath,
      ledgerPath: opts.engageLedgerPath,
    });
  const shortsBenchmark =
    opts.shortsBenchmark ||
    createShortsBenchmark({
      store,
      youtube,
      voiceClient,
      agy,
      communityEngager,
      veoClient,
      videoConfigPath: opts.videoConfigPath,
      benchmarksDir: opts.benchmarksDir,
      fetchFn: opts.fetchFn,
    });
  let algoRecoveryAgent = null;
  const dailyPipeline =
    opts.dailyPipeline ||
    createDailyPipeline({
      store,
      voiceClient,
      agy,
      youtube,
      shortsBenchmark,
      communityEngager,
      veoClient,
      localVideoClient,
      videoConfigPath: opts.videoConfigPath,
      fetchFn: opts.fetchFn,
      getCreatorBrand,
      getAlgoRecoveryDirectives: () =>
        algoRecoveryAgent && typeof algoRecoveryAgent.formatPromptDirectives === "function"
          ? algoRecoveryAgent.formatPromptDirectives()
          : "",
    });
  const algoRecoveryStatePath =
    opts.algoRecoveryStatePath ||
    (opts.store || opts.dataDir
      ? path.join(store.rootDir || opts.dataDir || os.tmpdir(), "algo-recovery.json")
      : undefined);
  algoRecoveryAgent =
    opts.algoRecoveryAgent ||
    createAlgoRecoveryAgent({
      store,
      youtube,
      channelGuard,
      dailyPipeline,
      communityEngager,
      statePath: algoRecoveryStatePath,
    });
  const githubPipeline =
    opts.githubPipeline ||
    createGitHubPipeline({
      store,
      voiceClient,
      agy,
      youtube,
      videoConfigPath: opts.videoConfigPath,
      fetchFn: opts.fetchFn,
      getCreatorBrand,
      githubToken: opts.githubToken,
    });
  const tokenBurner =
    opts.tokenBurner ||
    createTokenBurner({
      store,
      dailyPipeline,
      shortsBenchmark,
      communityEngager,
      voiceClient,
      aquariumSeries,
      aquariumSeriesDir,
      clusterAgentUrl,
      localPort: port,
      basePath,
      videoConfigPath: opts.videoConfigPath,
      statePath: opts.tokenBurnerStatePath,
      fetchFn: opts.fetchFn,
      getCreatorBrand,
      getDefaultLinks,
      getRecentProjectTitles: (excludeId) => getRecentProjectTitles(excludeId, 5),
      getBusyProjectIds,
      onEvent: (ev) => broadcastSse("burner", ev),
    });

  const sseClients = new Set();
  function broadcastSse(event, payload) {
    const line = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(line);
      } catch {}
    }
  }
  pipelineRunner =
    opts.pipelineRunner ||
    createPipelineRunner({
      store,
      veoClient,
      localVideoClient,
      colabClient,
      assembler,
      youtube,
      channelGuard,
      workbench,
      communityEngager,
      dailyPipeline,
      ffmpegBin: renderer.ffmpegBin,
      auditStagesFn: typeof renderer.auditProjectMotionStages === "function"
        ? (proj, opts = {}) =>
            renderer.auditProjectMotionStages({
              project: proj,
              brand: getCreatorBrand(proj),
              audioTimingsByScene: opts && opts.audioTimingsByScene ? opts.audioTimingsByScene : null,
            })
        : null,
      prepareAudioFn:
        assembler && typeof assembler.prepareProjectAudio === "function"
          ? (projectId) => assembler.prepareProjectAudio(projectId)
          : null,
      getCreatorBrand,
      getDefaultLinks,
      getRecentProjectTitles: (excludeId) => getRecentProjectTitles(excludeId, 5),
      statePath: opts.pipelineRunsPath,
      pollIntervalMs: opts.pipelinePollMs || 15000,
      vramWaitMs: opts.pipelineVramWaitMs,
      vramPollMs: opts.pipelineVramPollMs,
      voiceWaitMs: opts.pipelineVoiceWaitMs,
      thermalCooldownMs: opts.pipelineThermalCooldownMs,
      autoTickOnEnqueue: !opts.disablePipelineRunner,
      onEvent: (ev) => broadcastSse("pipeline-run", ev),
      onAlert: (alert) => {
        broadcastSse("pipeline-alert", alert);
        if (bus && typeof bus.emitEvent === "function") {
          try {
            bus.emitEvent("video-studio", "pipeline_alert", alert);
          } catch {}
        }
        const isTest =
          Boolean(opts.disableDesktopNotify) ||
          process.env.NODE_ENV === "test" ||
          Boolean(process.env.NODE_TEST_CONTEXT);
        if (!isTest && (process.env.DISPLAY || process.env.DBUS_SESSION_BUS_ADDRESS)) {
          const urgency = alert.severity === "error" ? "critical" : "normal";
          const fallbackNote = alert.fallbackPromoted
            ? ` | Fallback promoted: ${alert.fallbackRunId}`
            : "";
          const body = `${alert.projectId} [${alert.code}] ${alert.actionHint || alert.message}${fallbackNote}`;
          execFile(
            "notify-send",
            ["-u", urgency, "Video Studio Pipeline Alert", body],
            () => {}
          );
        }
      },
    });
  store.emitter.on("project", (evt) => broadcastSse("project", evt));
  store.emitter.on("build", (evt) => broadcastSse("build", evt));
  store.emitter.on("feedback", (evt) => broadcastSse("feedback", evt));
  store.emitter.on("daily", (evt) => broadcastSse("daily", evt));
  store.emitter.on("github", (evt) => broadcastSse("github", evt));
  store.emitter.on("qa", (evt) => broadcastSse("qa", evt));

  const handleStatic = appKit.createStaticHandler({
    publicDir: PUBLIC_DIR,
    appDir: __dirname,
    basePath,
    cacheControl: "no-cache",
  });

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || "/", `http://127.0.0.1:${port}`);
      const rawPath = urlObj.pathname;

      if (basePath && (rawPath === "/" || rawPath === basePath)) {
        res.writeHead(302, { Location: `${basePath}/` });
        return res.end();
      }

      const p = appKit.stripBasePath(rawPath, basePath);

      // Health
      if (p === "/api/health" && req.method === "GET") {
        return appKit.sendJson(res, 200, {
          ok: true,
          app: "video-studio",
          version: PKG_VERSION,
          nodeId,
          mqttConnected: Boolean(bus && bus.getSnapshot && bus.getSnapshot().connected),
          projectCount: store.listProjects().length,
        }, { req });
      }

      // SSE Events
      if (p === "/api/events" && req.method === "GET") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        res.write(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }

      // Voices & Renderers Health
      if (p === "/api/renderers/health" && req.method === "GET") {
        const info = renderer.getRendererHealth ? await renderer.getRendererHealth() : { threeJsVendored: false, godot: { ok: false } };
        return appKit.sendJson(res, 200, { ok: true, ...info }, { req });
      }
      if (p === "/api/voices/health" && req.method === "GET") {
        const health = await voiceClient.getHealth();
        return appKit.sendJson(res, 200, { ok: true, ...health }, { req });
      }
      if (p === "/api/voices/emotions" && req.method === "GET") {
        return appKit.sendJson(res, 200, {
          ok: true,
          presets: EMOTION_PRESETS,
          tagExamples: [
            "[excited] This changes everything!",
            "[curious] Wait — how does that actually work?",
            "[serious] Without local backups, one outage stops you cold.",
            "[sad] Most platforms lock your data behind monthly paywalls.",
            "[passionate pitch +0.6] That is why we built Pocket Cloud.",
            "[hype] Let's see it live!",
            "[pause 0.4s]",
          ],
        }, { req });
      }
      if (p === "/api/voices" && req.method === "GET") {
        const data = await voiceClient.listVoices();
        return appKit.sendJson(res, 200, data, { req });
      }
      if (p === "/api/voices" && req.method === "POST") {
        const body = await appKit.readJsonBody(req, 25 * 1024 * 1024);
        const rawB64 = String(body.audioBase64 || "").replace(/^data:[^;]+;base64,/, "");
        if (!rawB64) {
          return appKit.sendJson(res, 400, { ok: false, error: "audioBase64 is required" }, { req });
        }
        const voice = await voiceClient.enrollVoice({
          name: body.name,
          voiceId: body.voiceId,
          transcript: body.transcript,
          audioBuffer: Buffer.from(rawB64, "base64"),
          ext: body.ext || ".wav",
        });
        return appKit.sendJson(res, 201, { ok: true, voice }, { req });
      }
      if (p === "/api/voices/test" && req.method === "POST") {
        const body = await appKit.readJsonBody(req);
        const text = String(body.text || "Welcome to Pocket Cloud Video Studio!").trim();
        const result = await voiceClient.synthesize({
          text,
          mode: body.mode === "kokoro" ? "kokoro" : "cloned",
          voiceId: body.voiceId || "",
          engine: body.engine || "chatterbox",
          emotion: body.emotion || "neutral",
          exaggeration: body.exaggeration !== undefined && body.exaggeration !== null ? Number(body.exaggeration) : null,
          cfgWeight: body.cfgWeight !== undefined && body.cfgWeight !== null ? Number(body.cfgWeight) : null,
          temperature: body.temperature !== undefined && body.temperature !== null ? Number(body.temperature) : null,
          pitchSemitones: body.pitchSemitones !== undefined && body.pitchSemitones !== null ? Number(body.pitchSemitones) : null,
          speed: body.speed !== undefined && body.speed !== null ? Number(body.speed) : 1.0,
          seed: body.seed !== undefined ? body.seed : 42,
          pronunciationMap: store.getPronunciation(),
        });
        res.writeHead(200, {
          "Content-Type": "audio/wav",
          "Content-Length": String(result.wavBuffer.length),
          "X-Voice-Mode": result.mode,
          "X-Voice-Engine": result.engine || "chatterbox",
          "X-Voice-Id": result.voiceId,
          "X-Voice-Fallback": result.fallbackReason || "",
        });
        return res.end(result.wavBuffer);
      }
      const voiceDelMatch = p.match(/^\/api\/voices\/([^/]+)$/);
      if (voiceDelMatch && req.method === "DELETE") {
        const out = await voiceClient.deleteVoice(decodeURIComponent(voiceDelMatch[1]));
        return appKit.sendJson(res, 200, out, { req });
      }

      // Pronunciation Dictionary
      if (p === "/api/pronunciation" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, pronunciation: store.getPronunciation() }, { req });
      }
      if (p === "/api/pronunciation" && req.method === "PUT") {
        const body = await appKit.readJsonBody(req);
        const map = body.pronunciation && typeof body.pronunciation === "object" ? body.pronunciation : body;
        const saved = store.savePronunciation(map);
        return appKit.sendJson(res, 200, { ok: true, pronunciation: saved }, { req });
      }

      // Projects CRUD
      if (p === "/api/projects" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, projects: store.listProjects() }, { req });
      }
      if (p === "/api/projects" && req.method === "POST") {
        const body = await appKit.readJsonBody(req);
        const project = store.createProject(body);
        return appKit.sendJson(res, 201, { ok: true, project }, { req });
      }

      const projMatch = p.match(/^\/api\/projects\/([^/]+)$/);
      if (projMatch) {
        const projectId = decodeURIComponent(projMatch[1]);
        if (req.method === "GET") {
          const project = store.getProject(projectId);
          if (!project) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
          return appKit.sendJson(res, 200, { ok: true, project: { ...project, brand: getCreatorBrand(project) } }, { req });
        }
        if (req.method === "PATCH") {
          const body = await appKit.readJsonBody(req);
          const project = store.updateMeta(projectId, body);
          return appKit.sendJson(res, 200, { ok: true, project }, { req });
        }
        if (req.method === "DELETE") {
          const out = store.deleteProject(projectId);
          return appKit.sendJson(res, 200, out, { req });
        }
      }

      // Input & Storyboard
      const inputMatch = p.match(/^\/api\/projects\/([^/]+)\/input$/);
      if (inputMatch && req.method === "PUT") {
        const body = await appKit.readJsonBody(req);
        const project = store.saveInput(decodeURIComponent(inputMatch[1]), body.input || body.text || "");
        return appKit.sendJson(res, 200, { ok: true, project }, { req });
      }

      const sbMatch = p.match(/^\/api\/projects\/([^/]+)\/storyboard$/);
      if (sbMatch) {
        const projectId = decodeURIComponent(sbMatch[1]);
        if (req.method === "GET") {
          const proj = store.getProject(projectId);
          if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
          return appKit.sendJson(res, 200, { ok: true, storyboard: proj.storyboard }, { req });
        }
        if (req.method === "PUT") {
          const body = await appKit.readJsonBody(req, 4 * 1024 * 1024);
          const rawSb = body.storyboard && typeof body.storyboard === "object" ? body.storyboard : body;
          const storyboard = store.saveStoryboard(projectId, rawSb);
          return appKit.sendJson(res, 200, { ok: true, storyboard }, { req });
        }
      }

      // Re-roll single scene seed
      const rerollMatch = p.match(/^\/api\/projects\/([^/]+)\/scenes\/([^/]+)\/reroll$/);
      if (rerollMatch && req.method === "POST") {
        const projectId = decodeURIComponent(rerollMatch[1]);
        const sceneId = decodeURIComponent(rerollMatch[2]);
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const scene = store.rerollSceneSeed(projectId, sceneId);
        let build = null;
        if (body.rebuild !== false) {
          build = await assembler.buildProject(projectId, {
            quality: body.quality || "draft",
            note: `Re-rolled voice take for ${sceneId}`,
          });
        }
        return appKit.sendJson(res, 200, { ok: true, scene, build }, { req });
      }

      // Assets (safe nested subpath serving for rigs/, scene-maps/, etc.)
      const assetFileMatch = p.match(/^\/api\/projects\/([^/]+)\/assets\/(.+)$/);
      if (assetFileMatch && (req.method === "GET" || req.method === "HEAD")) {
        const projectId = sanitizeId(decodeURIComponent(assetFileMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const safePath = resolveSafeSubpath(proj.assetsDir, assetFileMatch[2]);
        if (!safePath) {
          return appKit.sendJson(res, 400, { ok: false, error: "Invalid asset path" }, { req });
        }
        return serveFileWithRange(safePath, req, res);
      }

      const assetsMatch = p.match(/^\/api\/projects\/([^/]+)\/assets$/);
      if (assetsMatch) {
        const projectId = decodeURIComponent(assetsMatch[1]);
        if (req.method === "GET") {
          const wantTree = urlObj.searchParams.get("recursive") === "1" || urlObj.searchParams.get("tree") === "1";
          if (wantTree && typeof store.listAssetsRecursive === "function") {
            const tree = store.listAssetsRecursive(projectId);
            return appKit.sendJson(res, 200, { ok: true, assets: tree.files, categorized: tree.categorized }, { req });
          }
          return appKit.sendJson(res, 200, { ok: true, assets: store.listAssets(projectId) }, { req });
        }
        if (req.method === "POST") {
          const ct = String((req.headers && req.headers["content-type"]) || "").toLowerCase();
          if (ct.includes("application/json")) {
            const body = await appKit.readJsonBody(req, 25 * 1024 * 1024);
            const rawB64 = String(body.contentBase64 || "").replace(/^data:[^;]+;base64,/, "");
            const asset = store.saveAsset(projectId, body.filename || "asset.bin", Buffer.from(rawB64, "base64"));
            return appKit.sendJson(res, 201, { ok: true, asset }, { req });
          }
          const buf = await readBinaryBody(req, 100 * 1024 * 1024);
          const filename = req.headers["x-filename"] || urlObj.searchParams.get("filename") || `clip-${Date.now()}.mp4`;
          const asset = store.saveAsset(projectId, filename, buf);
          return appKit.sendJson(res, 201, { ok: true, asset }, { req });
        }
      }

      // Non-destructive per-project & per-scene animation overrides
      const animOvSceneMatch = p.match(/^\/api\/projects\/([^/]+)\/animation-overrides\/([^/]+)$/);
      if (animOvSceneMatch) {
        const projectId = sanitizeId(decodeURIComponent(animOvSceneMatch[1]), "projectId");
        const sceneId = decodeURIComponent(animOvSceneMatch[2]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        if (req.method === "GET") {
          const overrides = store.getAnimationOverrides(projectId);
          return appKit.sendJson(
            res,
            200,
            { ok: true, projectId, sceneId, sceneOverrides: resolveEffectiveSceneOverrides(overrides, sceneId) },
            { req }
          );
        }
        if (req.method === "PUT") {
          const body = await appKit.readJsonBody(req, 2 * 1024 * 1024);
          const patch = body && body.sceneOverrides !== undefined ? body.sceneOverrides : body;
          const overrides = store.saveSceneAnimationOverrides(projectId, sceneId, patch);
          return appKit.sendJson(
            res,
            200,
            { ok: true, projectId, sceneId, overrides, sceneOverrides: resolveEffectiveSceneOverrides(overrides, sceneId) },
            { req }
          );
        }
        if (req.method === "DELETE") {
          const overrides = store.saveSceneAnimationOverrides(projectId, sceneId, null);
          return appKit.sendJson(
            res,
            200,
            { ok: true, projectId, sceneId, overrides, sceneOverrides: resolveEffectiveSceneOverrides(overrides, sceneId) },
            { req }
          );
        }
      }

      const animOvMatch = p.match(/^\/api\/projects\/([^/]+)\/animation-overrides$/);
      if (animOvMatch) {
        const projectId = sanitizeId(decodeURIComponent(animOvMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        if (req.method === "GET") {
          return appKit.sendJson(res, 200, { ok: true, projectId, overrides: store.getAnimationOverrides(projectId) }, { req });
        }
        if (req.method === "PUT") {
          const body = await appKit.readJsonBody(req, 4 * 1024 * 1024);
          const nextOv = body && body.overrides && typeof body.overrides === "object" ? body.overrides : body;
          const overrides = store.saveAnimationOverrides(projectId, nextOv);
          return appKit.sendJson(res, 200, { ok: true, projectId, overrides }, { req });
        }
      }

      // === Manual Studio Phase 2 & Blink the End Asset Bridge ===
      if (p === "/api/manual/blueprints" && req.method === "GET") {
        const blinkSummary = listBlinkAssets({ blinkAssetsDir, basePath }).counts;
        return appKit.sendJson(
          res,
          200,
          {
            ok: true,
            anatomyBlueprints: ANATOMY_BLUEPRINTS,
            rigArchetypes: RIG_ARCHETYPES,
            temperaments: TEMPERAMENTS,
            biomePresets: BIOME_PRESETS,
            storyTemplates: STORY_TEMPLATES,
            scenePresets: MANUAL_SCENE_PRESETS,
            blinkSummary,
          },
          { req }
        );
      }

      if (p === "/api/manual/blink-assets" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, ...listBlinkAssets({ blinkAssetsDir, basePath }) }, { req });
      }

      if (p === "/api/2d-library" && req.method === "GET") {
        return appKit.sendJson(res, 200, listShared2dLibrary({ blinkAssetsDir, basePath }), { req });
      }

      const exportSharedMatch = p.match(/^\/api\/projects\/([^/]+)\/export-shared-assets$/);
      if (exportSharedMatch && req.method === "POST") {
        const projectId = sanitizeId(decodeURIComponent(exportSharedMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req, 64 * 1024).catch(() => ({}));
        const result = exportProjectAssetsToSharedLibrary({
          projectAssetsDir: proj.assetsDir,
          projectId: proj.id,
          blinkAssetsDir,
          syncToBlink: Boolean(body && body.syncToBlink),
          overwrite: Boolean(body && body.overwrite),
        });
        return appKit.sendJson(res, 200, result, { req });
      }

      if (p === "/api/manual/blink-animation-lab/sync" && req.method === "POST") {
        const result = syncBlinkAnimationLab({ store, blinkAssetsDir });
        return appKit.sendJson(res, 200, result, { req });
      }

      const blinkFileMatch = p.match(/^\/api\/manual\/blink-assets\/file\/(.+)$/);
      if (blinkFileMatch && (req.method === "GET" || req.method === "HEAD")) {
        const safePath = resolveSafeBlinkAssetPath(blinkFileMatch[1], blinkAssetsDir);
        if (!safePath) return appKit.sendJson(res, 400, { ok: false, error: "Invalid Blink asset path" }, { req });
        return serveFileWithRange(safePath, req, res);
      }

      const blinkImportMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/import-blink-asset$/);
      if (blinkImportMatch && req.method === "POST") {
        const projectId = sanitizeId(decodeURIComponent(blinkImportMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req, 512 * 1024);
        const imported = importBlinkAssetToProject({
          projectAssetsDir: proj.assetsDir,
          assetType: body.assetType,
          relPath: body.relPath || "",
          rigId: body.rigId || "",
          targetName: body.targetName || "",
          createSceneMap: Boolean(body.createSceneMap),
          format: (proj.storyboard && proj.storyboard.format) || "16:9",
          blinkAssetsDir,
        });
        return appKit.sendJson(res, 201, { ok: true, projectId, imported }, { req });
      }

      const manualOvSceneMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/overrides\/([^/]+)$/);
      if (manualOvSceneMatch) {
        const projectId = sanitizeId(decodeURIComponent(manualOvSceneMatch[1]), "projectId");
        const sceneId = decodeURIComponent(manualOvSceneMatch[2]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        if (req.method === "GET") {
          const overrides = store.getAnimationOverrides(projectId);
          return appKit.sendJson(res, 200, { ok: true, projectId, sceneId, sceneOverrides: resolveEffectiveSceneOverrides(overrides, sceneId) }, { req });
        }
        if (req.method === "PUT") {
          const body = await appKit.readJsonBody(req, 2 * 1024 * 1024);
          const patch = body && body.sceneOverrides !== undefined ? body.sceneOverrides : body;
          const overrides = store.saveSceneAnimationOverrides(projectId, sceneId, patch);
          return appKit.sendJson(res, 200, { ok: true, projectId, sceneId, overrides, sceneOverrides: resolveEffectiveSceneOverrides(overrides, sceneId) }, { req });
        }
        if (req.method === "DELETE") {
          const overrides = store.saveSceneAnimationOverrides(projectId, sceneId, null);
          return appKit.sendJson(res, 200, { ok: true, projectId, sceneId, overrides, sceneOverrides: resolveEffectiveSceneOverrides(overrides, sceneId) }, { req });
        }
      }

      const manualOvMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/overrides$/);
      if (manualOvMatch) {
        const projectId = sanitizeId(decodeURIComponent(manualOvMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        if (req.method === "GET") {
          return appKit.sendJson(res, 200, { ok: true, projectId, overrides: store.getAnimationOverrides(projectId) }, { req });
        }
        if (req.method === "PUT") {
          const body = await appKit.readJsonBody(req, 4 * 1024 * 1024);
          const nextOv = body && body.overrides && typeof body.overrides === "object" ? body.overrides : body;
          const overrides = store.saveAnimationOverrides(projectId, nextOv);
          return appKit.sendJson(res, 200, { ok: true, projectId, overrides }, { req });
        }
      }

      const manualAudioMatch = p.match(/^\/api\/projects\/([^/]+)\/audio\/([a-f0-9]{16,64})\.wav$/i);
      if (manualAudioMatch && (req.method === "GET" || req.method === "HEAD")) {
        const projectId = sanitizeId(decodeURIComponent(manualAudioMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const wavPath = path.join(proj.audioCacheDir, `${manualAudioMatch[2]}.wav`);
        if (!fs.existsSync(wavPath)) return appKit.sendJson(res, 404, { ok: false, error: "Cached audio not found" }, { req });
        return serveFileWithRange(wavPath, req, res);
      }

      const manualSceneCacheMatch = p.match(/^\/api\/projects\/([^/]+)\/cache\/scene\/([a-f0-9]{16,64})\.mp4$/i);
      if (manualSceneCacheMatch && (req.method === "GET" || req.method === "HEAD")) {
        const projectId = sanitizeId(decodeURIComponent(manualSceneCacheMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const mp4Path = path.join(proj.sceneCacheDir, `${manualSceneCacheMatch[2]}.mp4`);
        if (!fs.existsSync(mp4Path)) return appKit.sendJson(res, 404, { ok: false, error: "Cached scene clip not found" }, { req });
        return serveFileWithRange(mp4Path, req, res);
      }

      const manualCtxMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/scene-context\/([^/]+)$/);
      if (manualCtxMatch && req.method === "GET") {
        const projectId = sanitizeId(decodeURIComponent(manualCtxMatch[1]), "projectId");
        const sceneId = decodeURIComponent(manualCtxMatch[2]);
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const sc = (proj.storyboard.scenes || []).find((s) => s && s.id === sceneId);
        if (!sc) return appKit.sendJson(res, 404, { ok: false, error: `Scene '${sceneId}' not found` }, { req });
        const { timeline, alignByScene } = loadAlignByScene(proj);
        const tlEntry = timeline.find((t) => t && t.sceneId === sceneId) || null;
        const estWords = String(sc.narration || "").replace(/\[[^\]]+\]/g, " ").trim().split(/\s+/).filter(Boolean).length;
        const durationSec =
          tlEntry && Number(tlEntry.durationSec) > 0
            ? Number(tlEntry.durationSec)
            : Number(sc.visual && sc.visual.durationSec) || Math.max(2.5, Number((estWords / 2.6).toFixed(2)));
        let audioUrl = "";
        let envelope = [];
        if (tlEntry && tlEntry.audioHash && proj.audioCacheDir) {
          const wavPath = path.join(proj.audioCacheDir, `${tlEntry.audioHash}.wav`);
          if (fs.existsSync(wavPath)) {
            audioUrl = `${basePath}/api/projects/${encodeURIComponent(projectId)}/audio/${tlEntry.audioHash}.wav`;
            try {
              envelope = computeAudioEnvelope(wavPath, Number(proj.storyboard.fps) || 30, durationSec);
            } catch {}
          }
        }
        const projectOv = store.getAnimationOverrides(projectId);
        const sceneOverrides = projectOv ? resolveEffectiveSceneOverrides(projectOv, sceneId) : null;
        const manualSpec = store.getManualScene(projectId, sceneId);
        return appKit.sendJson(
          res,
          200,
          {
            ok: true,
            projectId,
            sceneId,
            scene: sc,
            durationSec,
            audioUrl,
            words: alignByScene[sceneId] || [],
            envelope,
            sceneOverrides,
            manualSpec,
            rigs: listProjectRigs(proj),
            maps: listProjectMaps(proj),
          },
          { req }
        );
      }

      const manualRigsListMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/rigs$/);
      if (manualRigsListMatch && req.method === "GET") {
        const projectId = sanitizeId(decodeURIComponent(manualRigsListMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        return appKit.sendJson(res, 200, { ok: true, projectId, rigs: listProjectRigs(proj) }, { req });
      }

      const manualRigItemMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/rigs\/(.+)$/);
      if (manualRigItemMatch) {
        const projectId = sanitizeId(decodeURIComponent(manualRigItemMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const safePath = resolveSafeSubpath(proj.assetsDir, manualRigItemMatch[2]);
        if (!safePath || !/\.json$/i.test(safePath)) {
          return appKit.sendJson(res, 400, { ok: false, error: "Invalid rig manifest path" }, { req });
        }
        if (req.method === "GET") {
          if (!fs.existsSync(safePath)) return appKit.sendJson(res, 404, { ok: false, error: "Rig manifest not found" }, { req });
          const manifest = JSON.parse(fs.readFileSync(safePath, "utf8"));
          return appKit.sendJson(res, 200, { ok: true, relPath: path.relative(proj.assetsDir, safePath).split(path.sep).join("/"), manifest, validation: validateRigManifest(manifest) }, { req });
        }
        if (req.method === "PUT") {
          const body = await appKit.readJsonBody(req, 4 * 1024 * 1024);
          const manifest = body && body.manifest && typeof body.manifest === "object" ? body.manifest : body;
          const validation = validateRigManifest(manifest);
          if (!validation.ok) {
            return appKit.sendJson(res, 400, { ok: false, error: "Rig manifest failed validation", validation }, { req });
          }
          fs.mkdirSync(path.dirname(safePath), { recursive: true });
          const tmp = `${safePath}.tmp-${process.pid}-${Date.now()}`;
          fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2) + "\n", "utf8");
          fs.renameSync(tmp, safePath);
          return appKit.sendJson(res, 200, { ok: true, relPath: path.relative(proj.assetsDir, safePath).split(path.sep).join("/"), manifest, validation }, { req });
        }
      }

      const sliceRigMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/slice-rig$/);
      if (sliceRigMatch && req.method === "POST") {
        const projectId = sanitizeId(decodeURIComponent(sliceRigMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req, 25 * 1024 * 1024);
        const family = String(body.family || "quadruped").trim();
        const rigName = sanitizeId(body.name || "custom-rig", "name").toLowerCase();
        const facing = body.facing === "left" ? "left" : "right";
        let inputAbs = "";
        if (body.imageBase64) {
          const rawB64 = String(body.imageBase64).replace(/^data:[^;]+;base64,/, "");
          const fname = path.basename(String(body.filename || `${rigName}-sheet.png`)).replace(/[^a-zA-Z0-9._-]+/g, "-");
          const saved = store.saveNestedAsset(projectId, `raw/${fname}`, Buffer.from(rawB64, "base64"));
          inputAbs = saved.path;
        } else if (body.inputRelPath) {
          const safeIn = resolveSafeSubpath(proj.assetsDir, body.inputRelPath);
          if (!safeIn || !fs.existsSync(safeIn)) {
            return appKit.sendJson(res, 404, { ok: false, error: "Input anatomy sheet not found" }, { req });
          }
          inputAbs = safeIn;
        } else {
          return appKit.sendJson(res, 400, { ok: false, error: "Provide inputRelPath or imageBase64" }, { req });
        }
        const outDir = path.join(proj.assetsDir, "rigs");
        fs.mkdirSync(outDir, { recursive: true });
        const args = [
          path.join(__dirname, "scripts", "anatomy-slicer.py"),
          "--input", inputAbs,
          "--family", family,
          "--out-dir", outDir,
          "--name", rigName,
          "--facing", facing,
        ];
        if (body.spec && typeof body.spec === "object") {
          const specTmp = path.join(outDir, `${rigName}.spec.tmp.json`);
          fs.writeFileSync(specTmp, JSON.stringify(body.spec), "utf8");
          args.push("--spec", specTmp);
          try {
            await execFileAsync("python3", args);
          } finally {
            try { fs.unlinkSync(specTmp); } catch {}
          }
        } else {
          await execFileAsync("python3", args);
        }
        const rigRelPath = `rigs/${rigName}-rig.json`;
        const qaRelPath = `rigs/${rigName}-rig-qa.png`;
        const manifest = JSON.parse(fs.readFileSync(path.join(proj.assetsDir, rigRelPath), "utf8"));
        const validation = validateRigManifest(manifest);
        return appKit.sendJson(
          res,
          201,
          {
            ok: true,
            rigRelPath,
            qaRelPath,
            qaUrl: `${basePath}/api/projects/${encodeURIComponent(projectId)}/assets/${qaRelPath}`,
            manifest,
            validation,
          },
          { req }
        );
      }

      const manualMapsListMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/maps$/);
      if (manualMapsListMatch && req.method === "GET") {
        const projectId = sanitizeId(decodeURIComponent(manualMapsListMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        return appKit.sendJson(res, 200, { ok: true, projectId, maps: listProjectMaps(proj) }, { req });
      }

      const manualMapItemMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/maps\/(.+)$/);
      if (manualMapItemMatch) {
        const projectId = sanitizeId(decodeURIComponent(manualMapItemMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const safePath = resolveSafeSubpath(proj.assetsDir, manualMapItemMatch[2]);
        if (!safePath || !/\.json$/i.test(safePath)) {
          return appKit.sendJson(res, 400, { ok: false, error: "Invalid scene map path" }, { req });
        }
        if (req.method === "GET") {
          if (!fs.existsSync(safePath)) return appKit.sendJson(res, 404, { ok: false, error: "Scene map not found" }, { req });
          const map = JSON.parse(fs.readFileSync(safePath, "utf8"));
          return appKit.sendJson(res, 200, { ok: true, relPath: path.relative(proj.assetsDir, safePath).split(path.sep).join("/"), map }, { req });
        }
        if (req.method === "PUT") {
          const body = await appKit.readJsonBody(req, 4 * 1024 * 1024);
          const map = body && body.map && typeof body.map === "object" ? body.map : body;
          fs.mkdirSync(path.dirname(safePath), { recursive: true });
          const tmp = `${safePath}.tmp-${process.pid}-${Date.now()}`;
          fs.writeFileSync(tmp, JSON.stringify(map, null, 2) + "\n", "utf8");
          fs.renameSync(tmp, safePath);
          return appKit.sendJson(res, 200, { ok: true, relPath: path.relative(proj.assetsDir, safePath).split(path.sep).join("/"), map }, { req });
        }
      }

      const sliceSceneMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/slice-scene$/);
      if (sliceSceneMatch && req.method === "POST") {
        const projectId = sanitizeId(decodeURIComponent(sliceSceneMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req, 25 * 1024 * 1024);
        const mapName = sanitizeId(body.name || "custom-stage", "name").toLowerCase();
        let inputAbs = "";
        if (body.imageBase64) {
          const rawB64 = String(body.imageBase64).replace(/^data:[^;]+;base64,/, "");
          const fname = path.basename(String(body.filename || `${mapName}-bg.jpg`)).replace(/[^a-zA-Z0-9._-]+/g, "-");
          const saved = store.saveNestedAsset(projectId, `raw/${fname}`, Buffer.from(rawB64, "base64"));
          inputAbs = saved.path;
        } else if (body.inputRelPath) {
          const safeIn = resolveSafeSubpath(proj.assetsDir, body.inputRelPath);
          if (!safeIn || !fs.existsSync(safeIn)) {
            return appKit.sendJson(res, 404, { ok: false, error: "Input backdrop image not found" }, { req });
          }
          inputAbs = safeIn;
        } else {
          return appKit.sendJson(res, 400, { ok: false, error: "Provide inputRelPath or imageBase64" }, { req });
        }
        const outDir = path.join(proj.assetsDir, "scene-maps");
        fs.mkdirSync(outDir, { recursive: true });
        const isPortrait = (proj.storyboard && proj.storyboard.format) === "9:16";
        const defaultSpec = {
          logicalSize: isPortrait ? [720, 1280] : [1280, 720],
          biome: (body.spec && body.spec.biome) || body.biome || "forest-floor",
          walkableFloor: {
            yMinNorm: isPortrait ? 0.56 : 0.62,
            yMaxNorm: isPortrait ? 0.72 : 0.84,
            defaultFootYNorm: isPortrait ? 0.66 : 0.76,
            xMinNorm: 0.06,
            xMaxNorm: 0.94,
            perspectiveScaleTop: 0.92,
            perspectiveScaleBottom: 1.06,
          },
          walls: { leftXNorm: 0.04, rightXNorm: 0.96 },
          occluders: [],
          anchors: {},
        };
        const mergedSpec = { ...defaultSpec, ...(body.spec && typeof body.spec === "object" ? body.spec : {}) };
        const specTmp = path.join(outDir, `${mapName}.spec.tmp.json`);
        fs.writeFileSync(specTmp, JSON.stringify(mergedSpec), "utf8");
        try {
          await execFileAsync("python3", [
            path.join(__dirname, "scripts", "scene-slicer.py"),
            "--input", inputAbs,
            "--spec", specTmp,
            "--out-dir", outDir,
            "--name", mapName,
          ]);
        } finally {
          try { fs.unlinkSync(specTmp); } catch {}
        }
        const mapRelPath = `scene-maps/${mapName}-map.json`;
        const farRelPath = `scene-maps/${mapName}-far.jpg`;
        const occluderRelPath = `scene-maps/${mapName}-occluder-fg.png`;
        const qaRelPath = `scene-maps/${mapName}-map-qa.png`;
        const map = JSON.parse(fs.readFileSync(path.join(proj.assetsDir, mapRelPath), "utf8"));
        return appKit.sendJson(
          res,
          201,
          {
            ok: true,
            mapRelPath,
            farRelPath,
            occluderRelPath,
            qaRelPath,
            qaUrl: `${basePath}/api/projects/${encodeURIComponent(projectId)}/assets/${qaRelPath}`,
            map,
          },
          { req }
        );
      }

      const manualScenesMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/scenes$/);
      if (manualScenesMatch) {
        const projectId = sanitizeId(decodeURIComponent(manualScenesMatch[1]), "projectId");
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        if (req.method === "GET") {
          return appKit.sendJson(res, 200, { ok: true, projectId, scenes: store.listManualScenes(projectId) }, { req });
        }
        if (req.method === "POST") {
          const body = await appKit.readJsonBody(req, 4 * 1024 * 1024);
          let rawSpec = body && body.spec && typeof body.spec === "object" ? { ...body.spec } : { ...(body || {}) };
          const preset = body && body.presetId ? MANUAL_SCENE_PRESETS.find((pr) => pr.id === body.presetId) : null;
          if (preset) {
            rawSpec = {
              ...preset.spec,
              ...rawSpec,
              backdrop: { ...preset.spec.backdrop, ...(rawSpec.backdrop || {}) },
              cadence: { ...preset.spec.cadence, ...(rawSpec.cadence || {}) },
              camera: { ...preset.spec.camera, ...(rawSpec.camera || {}) },
              fx: { ...preset.spec.fx, ...(rawSpec.fx || {}) },
              actors: Array.isArray(rawSpec.actors) && rawSpec.actors.length ? rawSpec.actors : preset.spec.actors,
              props: Array.isArray(rawSpec.props) && rawSpec.props.length ? rawSpec.props : preset.spec.props,
            };
            if (body.autoImport !== false && Array.isArray(preset.blinkImports)) {
              for (const imp of preset.blinkImports) {
                importBlinkAssetToProject({
                  projectAssetsDir: proj.assetsDir,
                  assetType: imp.assetType,
                  relPath: imp.relPath || "",
                  rigId: imp.rigId || "",
                  createSceneMap: Boolean(imp.createSceneMap),
                  format: proj.storyboard.format || "16:9",
                  blinkAssetsDir,
                });
              }
            }
          }
          const spec = normalizeManualSceneSpec(rawSpec, { defaultFormat: proj.storyboard.format || "16:9" });
          const rigsByRelPath = {};
          for (const actor of spec.actors) {
            if (actor.kind === "rig" && actor.rigRelPath) {
              const safeRig = resolveSafeSubpath(proj.assetsDir, actor.rigRelPath);
              if (safeRig && fs.existsSync(safeRig)) {
                try {
                  rigsByRelPath[actor.rigRelPath] = JSON.parse(fs.readFileSync(safeRig, "utf8"));
                } catch {}
              }
            }
          }
          let sceneMap = null;
          if (spec.backdrop.mode === "map" && spec.backdrop.mapRelPath) {
            const safeMap = resolveSafeSubpath(proj.assetsDir, spec.backdrop.mapRelPath);
            if (safeMap && fs.existsSync(safeMap)) {
              try {
                sceneMap = JSON.parse(fs.readFileSync(safeMap, "utf8"));
              } catch {}
            }
          }
          const html = buildManualSceneHtml(spec, { rigsByRelPath, sceneMap });
          const htmlSrc = `manual-${spec.sceneId}.html`;
          fs.mkdirSync(proj.assetsDir, { recursive: true });
          fs.writeFileSync(path.join(proj.assetsDir, htmlSrc), html, "utf8");
          const savedSpec = store.saveManualScene(projectId, spec.sceneId, spec);

          const sb = { ...proj.storyboard, scenes: Array.isArray(proj.storyboard.scenes) ? proj.storyboard.scenes.slice() : [] };
          const sceneEntry = {
            id: spec.sceneId,
            chapter: spec.title,
            narration: spec.narration,
            visual: {
              type: "motion-html",
              htmlSrc,
              durationSec: spec.durationSec,
            },
          };
          const existingIdx = sb.scenes.findIndex((s) => s && s.id === spec.sceneId);
          if (existingIdx >= 0) sb.scenes[existingIdx] = { ...sb.scenes[existingIdx], ...sceneEntry };
          else sb.scenes.push(sceneEntry);
          const updatedSb = store.saveStoryboard(projectId, sb);
          return appKit.sendJson(
            res,
            201,
            { ok: true, projectId, sceneId: spec.sceneId, htmlSrc, spec: savedSpec, storyboard: updatedSb },
            { req }
          );
        }
      }

      const manualSceneRenderMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/scenes\/([^/]+)\/render$/);
      if (manualSceneRenderMatch && req.method === "POST") {
        const projectId = sanitizeId(decodeURIComponent(manualSceneRenderMatch[1]), "projectId");
        const sceneId = decodeURIComponent(manualSceneRenderMatch[2]);
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const sc = (proj.storyboard.scenes || []).find((s) => s && s.id === sceneId);
        if (!sc) return appKit.sendJson(res, 404, { ok: false, error: `Scene '${sceneId}' not found` }, { req });
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const sb = proj.storyboard;
        const isPortrait = sb.format === "9:16";
        const width = isPortrait ? 720 : 1280;
        const height = isPortrait ? 1280 : 720;
        const fps = Number(sb.fps) || 30;
        const { timeline, alignByScene } = loadAlignByScene(proj);
        const tlEntry = timeline.find((t) => t && t.sceneId === sceneId) || null;
        const durationSec = Number(body.durationSec) || (tlEntry && Number(tlEntry.durationSec)) || Number(sc.visual && sc.visual.durationSec) || 5;
        const projectOv = store.getAnimationOverrides(projectId);
        const sceneOverrides = projectOv ? resolveEffectiveSceneOverrides(projectOv, sceneId) : null;
        const visualHash = sha256Json({
          sceneId,
          visual: sc.visual || {},
          width,
          height,
          fps,
          durationSec: Number(durationSec.toFixed(2)),
          animationOverridesHash: sceneOverrides ? sha256Json(sceneOverrides) : null,
        });
        fs.mkdirSync(proj.sceneCacheDir, { recursive: true });
        const outMp4 = path.join(proj.sceneCacheDir, `${visualHash}.mp4`);
        let cached = true;
        if (body.force || !fs.existsSync(outMp4)) {
          cached = false;
          const workDir = path.join(proj.dir, "cache", "work", `manual-${sceneId}-${Date.now()}`);
          fs.mkdirSync(workDir, { recursive: true });
          try {
            await renderer.renderSceneVisual({
              visual: sc.visual || {},
              durationSec,
              width,
              height,
              fps,
              outMp4,
              accent: (sb.thumbnail && sb.thumbnail.accent) || "#ef4444",
              assetsDir: proj.assetsDir,
              workDir,
              words: alignByScene[sceneId] || [],
              brand: getCreatorBrand(proj),
              animationOverrides: sceneOverrides,
            });
          } finally {
            try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
          }
        }
        return appKit.sendJson(
          res,
          200,
          {
            ok: true,
            projectId,
            sceneId,
            visualHash,
            cached,
            durationSec,
            videoUrl: `${basePath}/api/projects/${encodeURIComponent(projectId)}/cache/scene/${visualHash}.mp4`,
          },
          { req }
        );
      }

      // --- Motion Reference Library APIs ---
      if (p === "/api/motion-refs" && req.method === "GET") {
        const q = urlObj.searchParams.get("q") || "";
        const family = urlObj.searchParams.get("family") || "";
        const items = motionRefLib.listReferences({ q, family });
        return appKit.sendJson(res, 200, { ok: true, items }, { req });
      }

      // --- 12-Frame Cel Sheet Factory & Arcade Slop APIs ---
      if (p === "/api/animation-graph" && req.method === "GET") {
        const celShared = loadShared("cel-sheet");
        const data = celShared.analyzeAnimationStack({
          celStoreRoot: celSlopEngine.DEFAULT_CEL_ROOT,
          motionRefsRoot: path.join(store.rootDir, "motion-references"),
          motionClipsDir: path.join(__dirname, "assets", "motion-clips"),
          omniLibraryRoot: path.join(store.rootDir, "omni-director-library"),
        });
        return appKit.sendJson(res, 200, data, { req });
      }

      if (p === "/api/cel-sheets" && req.method === "GET") {
        const items = celSlopEngine.listCelSheets();
        return appKit.sendJson(res, 200, { ok: true, count: items.length, items }, { req });
      }

      if (p === "/api/omni-directors" && req.method === "GET") {
        const idxPath = path.join(store.rootDir, "omni-director-library", "index.json");
        if (fs.existsSync(idxPath)) {
          try {
            const idx = JSON.parse(fs.readFileSync(idxPath, "utf8"));
            return appKit.sendJson(res, 200, { ok: true, ...idx }, { req });
          } catch (err) {
            return appKit.sendJson(res, 500, { ok: false, error: err.message }, { req });
          }
        }
        return appKit.sendJson(res, 200, { ok: true, completedCount: 0, entries: [] }, { req });
      }

      if (p.startsWith("/api/omni-directors/") && req.method === "GET") {
        const rel = p.slice("/api/omni-directors/".length).split("/").map(decodeURIComponent);
        const allowedFiles = new Set(["omni-ref-poses.png", "omni-director-ref.mp4", "director-profile.json"]);
        if (rel.length === 2 && /^[a-z0-9-]+$/i.test(rel[0]) && allowedFiles.has(rel[1])) {
          const libRoot = path.resolve(store.rootDir, "omni-director-library");
          const full = path.resolve(libRoot, rel[0], rel[1]);
          if (full.startsWith(libRoot + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
            const ext = path.extname(full).toLowerCase();
            const ct = ext === ".png" ? "image/png" : ext === ".mp4" ? "video/mp4" : "application/json";
            const stat = fs.statSync(full);
            const range = req.headers.range;
            if (ext === ".mp4" && range) {
              const m = /^bytes=(\d+)-(\d*)$/.exec(String(range));
              if (m) {
                const start = Math.min(stat.size - 1, Number(m[1]));
                const end = m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
                if (start <= end) {
                  res.writeHead(206, {
                    "Content-Range": `bytes ${start}-${end}/${stat.size}`,
                    "Accept-Ranges": "bytes",
                    "Content-Length": end - start + 1,
                    "Content-Type": ct,
                    "Cache-Control": "no-cache",
                  });
                  fs.createReadStream(full, { start, end }).pipe(res);
                  return;
                }
              }
            }
            res.writeHead(200, {
              "Content-Type": ct,
              "Content-Length": stat.size,
              ...(ext === ".mp4" ? { "Accept-Ranges": "bytes" } : {}),
              "Cache-Control": "no-cache",
            });
            fs.createReadStream(full).pipe(res);
            return;
          }
        }
        return appKit.sendJson(res, 404, { ok: false, error: "omni director asset not found" }, { req });
      }

      if (p.startsWith("/api/cel-sheets/") && req.method === "GET" && p !== "/api/cel-sheets/build-short") {
        const rel = p.slice("/api/cel-sheets/".length).split("/").map(decodeURIComponent);
        if (rel.length === 2 && /^[a-z0-9-]+$/i.test(rel[0]) && /^[a-z0-9._-]+$/i.test(rel[1])) {
          const full = path.join(celSlopEngine.DEFAULT_CEL_ROOT, rel[0], rel[1]);
          if (fs.existsSync(full) && fs.statSync(full).isFile()) {
            const ext = path.extname(full).toLowerCase();
            const ct = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : ext === ".json" ? "application/json" : "application/octet-stream";
            res.writeHead(200, { "Content-Type": ct, "Cache-Control": "no-cache" });
            fs.createReadStream(full).pipe(res);
            return;
          }
        }
        return appKit.sendJson(res, 404, { ok: false, error: "cel asset not found" }, { req });
      }

      if (p.startsWith("/shared-cel/") && req.method === "GET") {
        const rel = decodeURIComponent(p.slice("/shared-cel/".length));
        if (/^[a-z0-9._-]+$/i.test(rel) && /\.(js|json)$/i.test(rel)) {
          const sharedCelDir = [
            path.resolve(__dirname, "_shared", "cel-sheet"),
            path.resolve(__dirname, "vendor", "pocket-cloud-sdk", "cel-sheet"),
            path.resolve(__dirname, "..", "..", "shared", "cel-sheet"),
          ].find((dir) => fs.existsSync(dir)) || path.resolve(__dirname, "..", "..", "shared", "cel-sheet");
          const full = path.join(sharedCelDir, rel);
          if (full.startsWith(sharedCelDir + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
            const ct = rel.endsWith(".json") ? "application/json" : "application/javascript; charset=utf-8";
            res.writeHead(200, { "Content-Type": ct, "Cache-Control": "no-cache" });
            fs.createReadStream(full).pipe(res);
            return;
          }
        }
        return appKit.sendJson(res, 404, { ok: false, error: "shared cel asset not found" }, { req });
      }

      if (p === "/api/cel-sheets/build-short" && req.method === "POST") {
        const body = await appKit.readJsonBody(req, 512 * 1024);
        const sb = celSlopEngine.buildCelSlopStoryboard(body || {});
        const proj = store.createProject({ id: sb.id, title: sb.title, format: sb.format });
        fs.mkdirSync(proj.assetsDir, { recursive: true });
        for (const sc of sb.scenes) {
          if (sc._stageHtml) {
            const htmlName = (sc.visual && sc.visual.htmlSrc) || sc.htmlSrc;
            fs.writeFileSync(path.join(proj.assetsDir, htmlName), sc._stageHtml, "utf8");
            delete sc._stageHtml;
          }
        }
        store.saveStoryboard(proj.id, sb);
        return appKit.sendJson(res, 201, { ok: true, projectId: proj.id, sceneCount: sb.scenes.length, storyboard: sb }, { req });
      }

      if (p === "/api/motion-clips" && req.method === "GET") {
        const items = motionSkeletonClip.listMotionClips({
          family: urlObj.searchParams.get("family") || undefined,
          action: urlObj.searchParams.get("action") || undefined,
        });
        return appKit.sendJson(res, 200, { ok: true, count: items.length, items }, { req });
      }

      if (p === "/api/motion-clips/import-bvh" && req.method === "POST") {
        const body = await appKit.readJsonBody(req, 12 * 1024 * 1024);
        if (!body || !body.bvhText) {
          return appKit.sendJson(res, 400, { ok: false, error: "bvhText is required" }, { req });
        }
        const conv = importBvhToMotionClip(String(body.bvhText), {
          clipId: body.clipId || "bvh-imported",
          label: body.label || "BVH Imported Clip",
          family: body.family || "hero_humanoid_25d",
          action: body.action || "locomotion",
          forwardAxis: body.forwardAxis || "auto",
          trimStartSec: body.trimStartSec,
          trimEndSec: body.trimEndSec,
          loop: body.loop !== false,
        });
        const saved = motionSkeletonClip.saveMotionClip(conv.clip);
        return appKit.sendJson(res, 201, { ok: true, clip: saved.clip, stats: conv.stats, warnings: conv.warnings }, { req });
      }

      if (p === "/api/motion-clips/extract-pose" && req.method === "POST") {
        const body = await appKit.readJsonBody(req, 512 * 1024);
        let videoPath = "";
        if (body.refId) {
          videoPath = motionRefLib.getClipPath(String(body.refId)) || "";
        } else if (body.videoPath && fs.existsSync(String(body.videoPath))) {
          videoPath = String(body.videoPath);
        }
        if (!videoPath) {
          return appKit.sendJson(res, 404, { ok: false, error: "Reference clip or videoPath not found" }, { req });
        }
        const resPose = await extractPoseSkeletonFromVideo(videoPath, {
          clipId: body.clipId || `pose-${Date.now()}`,
          label: body.label || "Extracted Pose Clip",
          action: body.action || "locomotion",
          sourceRefId: body.refId || null,
          roi: Array.isArray(body.roi) ? body.roi : null,
          flipX: body.flipX,
          extractFps: Number(body.extractFps) || 15,
          maxFrames: Number(body.maxFrames) || 90,
        });
        if (!resPose.ok) {
          return appKit.sendJson(res, 503, { ok: false, fallbackReason: resPose.fallbackReason }, { req });
        }
        const saved = motionSkeletonClip.saveMotionClip(resPose.clip);
        return appKit.sendJson(res, 201, { ok: true, clip: saved.clip, stats: resPose.stats, warnings: resPose.warnings }, { req });
      }

      const clipGetMatch = p.match(/^\/api\/motion-clips\/([^/]+)$/);
      if (clipGetMatch && req.method === "GET") {
        const clipId = decodeURIComponent(clipGetMatch[1]);
        const clip = motionSkeletonClip.loadMotionClip(clipId);
        if (!clip) return appKit.sendJson(res, 404, { ok: false, error: "Motion clip not found" }, { req });
        return appKit.sendJson(res, 200, { ok: true, clip }, { req });
      }

      if (p === "/api/motion-refs/search" && req.method === "POST") {
        const body = await appKit.readJsonBody(req, 512 * 1024);
        const out = await motionRefLib.searchMotionReferences({
          query: body.query || "",
          creature: body.creature || "",
          action: body.action || "",
          family: body.family || "",
          limit: Math.max(1, Math.min(16, Number(body.limit) || 8)),
        });
        return appKit.sendJson(res, 200, out, { req });
      }

      if (p === "/api/motion-refs/import" && req.method === "POST") {
        const ct = String((req.headers && req.headers["content-type"]) || "").toLowerCase();
        if (!ct.includes("application/json")) {
          const buf = await readBinaryBody(req, 25 * 1024 * 1024);
          const filename = String(req.headers["x-filename"] || urlObj.searchParams.get("filename") || "clip.mp4");
          const out = await motionRefLib.importMotionReference({
            sourceType: "upload",
            videoBuffer: buf,
            filename,
            label: urlObj.searchParams.get("label") || "",
            creature: urlObj.searchParams.get("creature") || "",
            action: urlObj.searchParams.get("action") || "",
            family: urlObj.searchParams.get("family") || "",
            trimStartSec: Number(urlObj.searchParams.get("trimStartSec")) || 0,
            trimEndSec: urlObj.searchParams.get("trimEndSec") ? Number(urlObj.searchParams.get("trimEndSec")) : null,
            flipRefX: urlObj.searchParams.get("flipRefX") === "1" || urlObj.searchParams.get("flipRefX") === "true",
          });
          return appKit.sendJson(res, 201, { ok: true, ...out }, { req });
        }
        const body = await appKit.readJsonBody(req, 36 * 1024 * 1024);
        let localPath = "";
        if (body.sourceType === "local-project" && body.projectId && body.relPath) {
          const proj = store.getProject(sanitizeId(body.projectId, "projectId"));
          if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
          const safe = resolveSafeSubpath(proj.dir, body.relPath);
          if (!safe || !fs.existsSync(safe)) {
            return appKit.sendJson(res, 404, { ok: false, error: "Local project clip not found" }, { req });
          }
          localPath = safe;
        }
        const out = await motionRefLib.importMotionReference({
          sourceType: body.sourceType || (body.url ? "url" : "upload"),
          url: body.url || "",
          videoBase64: body.videoBase64 || "",
          filename: body.filename || "clip.mp4",
          localPath,
          label: body.label || "",
          creature: body.creature || "",
          action: body.action || "",
          family: body.family || "",
          license: body.license || "",
          trimStartSec: body.trimStartSec !== undefined ? Number(body.trimStartSec) : 0,
          trimEndSec: body.trimEndSec !== undefined && body.trimEndSec !== "" && body.trimEndSec !== null ? Number(body.trimEndSec) : null,
          roi: Array.isArray(body.roi) ? body.roi : null,
          flipRefX: Boolean(body.flipRefX),
          tags: Array.isArray(body.tags) ? body.tags : [],
          ltxPrompt: body.ltxPrompt || "",
          tier: body.tier || "local",
        });
        return appKit.sendJson(res, 201, { ok: true, ...out }, { req });
      }

      const mrefMediaMatch = p.match(/^\/api\/motion-refs\/([^/]+)\/(clip\.mp4|poster\.jpg)$/);
      if (mrefMediaMatch && (req.method === "GET" || req.method === "HEAD")) {
        const refId = decodeURIComponent(mrefMediaMatch[1]);
        const kind = mrefMediaMatch[2];
        const fp = kind === "clip.mp4" ? motionRefLib.getClipPath(refId) : motionRefLib.getPosterPath(refId);
        if (!fp) return appKit.sendJson(res, 404, { ok: false, error: "Reference media not found" }, { req });
        return serveFileWithRange(fp, req, res);
      }

      const mrefExtractMatch = p.match(/^\/api\/motion-refs\/([^/]+)\/extract$/);
      if (mrefExtractMatch && req.method === "POST") {
        const refId = decodeURIComponent(mrefExtractMatch[1]);
        const body = await appKit.readJsonBody(req, 512 * 1024).catch(() => ({}));
        const out = motionRefLib.reextractReference(refId, {
          roi: Array.isArray(body.roi) ? body.roi : undefined,
          flipRefX: body.flipRefX !== undefined ? Boolean(body.flipRefX) : undefined,
          tier: body.tier || "local",
          gpuAuto: Boolean(body.gpuAuto),
          gpuHost: body.gpuHost || "",
          sampleFps: Number(body.sampleFps) || 15,
        });
        return appKit.sendJson(res, 200, { ok: true, ...out }, { req });
      }

      const mrefItemMatch = p.match(/^\/api\/motion-refs\/([^/]+)$/);
      if (mrefItemMatch) {
        const refId = decodeURIComponent(mrefItemMatch[1]);
        if (req.method === "GET") {
          const item = motionRefLib.getReference(refId);
          if (!item) return appKit.sendJson(res, 404, { ok: false, error: "Reference not found" }, { req });
          return appKit.sendJson(res, 200, { ok: true, ...item }, { req });
        }
        if (req.method === "DELETE") {
          const removed = motionRefLib.deleteReference(refId);
          if (!removed) return appKit.sendJson(res, 404, { ok: false, error: "Reference not found" }, { req });
          return appKit.sendJson(res, 200, { ok: true, deleted: refId }, { req });
        }
      }

      // --- Motion Fit Evaluation, Auto-Optimization, Approval & Side-by-Side Export ---
      const mfEvaluateMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/scenes\/([^/]+)\/motion-fit\/evaluate$/);
      if (mfEvaluateMatch && req.method === "POST") {
        const projectId = sanitizeId(decodeURIComponent(mfEvaluateMatch[1]), "projectId");
        const sceneId = decodeURIComponent(mfEvaluateMatch[2]);
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const sc = (proj.storyboard.scenes || []).find((s) => s && s.id === sceneId);
        if (!sc) return appKit.sendJson(res, 404, { ok: false, error: `Scene '${sceneId}' not found` }, { req });
        const body = await appKit.readJsonBody(req, 2 * 1024 * 1024);
        const actorId = String(body.actorId || "").trim();
        const refId = String(body.refId || "").trim();
        if (!actorId || !refId) return appKit.sendJson(res, 400, { ok: false, error: "actorId and refId are required" }, { req });
        const ref = motionRefLib.getReference(refId);
        if (!ref || !ref.curves) return appKit.sendJson(res, 404, { ok: false, error: `Motion reference '${refId}' not found` }, { req });
        const projectOv = store.getAnimationOverrides(projectId);
        const candidateOv = body.sceneOverrides
          ? normalizeSceneOverrides(body.sceneOverrides) || {}
          : (projectOv ? resolveEffectiveSceneOverrides(projectOv, sceneId) || {} : {});

        if (opts.evaluateCandidateFn) {
          const evalOut = await opts.evaluateCandidateFn(candidateOv, { projectId, sceneId, actorId, refId });
          const rigCurves = evalOut && evalOut.curves ? evalOut.curves : evalOut;
          const scored = scoreMotionFit(ref.curves, rigCurves, {
            physicsSamples: (evalOut && evalOut.physicsSamples) || [],
            actorMeta: (evalOut && evalOut.actorMeta) || { actorId },
          });
          return appKit.sendJson(res, 200, { ok: true, projectId, sceneId, actorId, refId, ...scored, rigCurves }, { req });
        }

        const isPortrait = proj.storyboard.format === "9:16";
        const previewUrl = resolveLocalLoopbackPreviewUrl(projectId, sceneId);
        const fit = await optimizeActorMotionFit({
          refCurves: ref.curves,
          actorId,
          family: body.family || "quadruped",
          baseSceneOverrides: candidateOv,
          maxIterations: 8,
          previewUrl,
          width: isPortrait ? 720 : 1280,
          height: isPortrait ? 1280 : 720,
          durationSec: Number(sc.visual && sc.visual.durationSec) || 5,
          knobGroups: [],
          getBrowserFn: renderer && typeof renderer.getBrowser === "function" ? () => renderer.getBrowser() : null,
        });
        return appKit.sendJson(res, 200, { ok: true, projectId, sceneId, actorId, refId, ...fit.baseline, rigCurves: fit.baseline.curves }, { req });
      }

      const mfOptimizeMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/scenes\/([^/]+)\/motion-fit\/optimize$/);
      if (mfOptimizeMatch && req.method === "POST") {
        const projectId = sanitizeId(decodeURIComponent(mfOptimizeMatch[1]), "projectId");
        const sceneId = decodeURIComponent(mfOptimizeMatch[2]);
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const sc = (proj.storyboard.scenes || []).find((s) => s && s.id === sceneId);
        if (!sc) return appKit.sendJson(res, 404, { ok: false, error: `Scene '${sceneId}' not found` }, { req });
        const body = await appKit.readJsonBody(req, 2 * 1024 * 1024);
        const actorId = String(body.actorId || "").trim();
        const refId = String(body.refId || "").trim();
        if (!actorId || !refId) return appKit.sendJson(res, 400, { ok: false, error: "actorId and refId are required" }, { req });
        const ref = motionRefLib.getReference(refId);
        if (!ref || !ref.curves) return appKit.sendJson(res, 404, { ok: false, error: `Motion reference '${refId}' not found` }, { req });

        const projectOv = store.getAnimationOverrides(projectId);
        const baseSceneOverrides = body.sceneOverrides
          ? normalizeSceneOverrides(body.sceneOverrides) || {}
          : (projectOv ? resolveEffectiveSceneOverrides(projectOv, sceneId) || {} : {});
        const isPortrait = proj.storyboard.format === "9:16";
        const previewUrl = resolveLocalLoopbackPreviewUrl(projectId, sceneId);
        const maxIterations = Math.max(8, Math.min(200, Math.round(Number(body.maxIterations) || 60)));
        const ac = new AbortController();
        const job = createTrackedJob(motionFitJobs, {
          kind: "motion-fit",
          projectId,
          sceneId,
          actorId,
          refId,
          maxIterations,
          progress: { iteration: 0, maxIterations, stage: "queued", baselineScore: 0, bestScore: 0, subScores: null },
        });
        job._abort = ac;

        const runFit = async () => {
          try {
            const evalFn = opts.evaluateCandidateFn
              ? (ov) => opts.evaluateCandidateFn(ov, { projectId, sceneId, actorId, refId })
              : null;
            const out = await optimizeActorMotionFit({
              refCurves: ref.curves,
              actorId,
              family: body.family || ref.meta.family || "quadruped",
              medium: body.medium || "",
              kind: body.kind || "rig",
              baseSceneOverrides,
              knobGroups: Array.isArray(body.knobGroups) ? body.knobGroups : null,
              allowCadenceTune: Boolean(body.allowCadenceTune),
              maxIterations,
              seed: Number(body.seed) || 2026,
              previewUrl,
              width: isPortrait ? 720 : 1280,
              height: isPortrait ? 1280 : 720,
              durationSec: Number(body.durationSec) || Number(sc.visual && sc.visual.durationSec) || 5,
              sampleCount: Math.max(12, Math.min(60, Number(body.sampleCount) || 36)),
              evaluateCandidateFn: evalFn,
              getBrowserFn: renderer && typeof renderer.getBrowser === "function" ? () => renderer.getBrowser() : null,
              signal: ac.signal,
              onProgress: (pg) => {
                job.progress = pg;
                job.updatedAt = new Date().toISOString();
              },
            });
            const saved = store.saveMotionFitSession(projectId, sceneId, actorId, {
              refId,
              refMeta: ref.meta,
              refCurves: ref.curves,
              baselineSceneOverrides: baseSceneOverrides,
              ...out,
              status: out.cancelled ? "cancelled" : "proposed",
            });
            job.status = out.cancelled ? "cancelled" : "done";
            job.result = saved;
            job.updatedAt = new Date().toISOString();
            return saved;
          } catch (err) {
            job.status = "error";
            job.error = err && err.message ? err.message : String(err);
            job.updatedAt = new Date().toISOString();
            throw err;
          } finally {
            delete job._abort;
          }
        };

        if (body.sync === true) {
          const saved = await runFit();
          return appKit.sendJson(res, 200, { ok: true, jobId: job.id, status: job.status, result: saved }, { req });
        }
        runFit().catch(() => {});
        return appKit.sendJson(res, 202, { ok: true, jobId: job.id, status: job.status, progress: job.progress }, { req });
      }

      const mfJobCancelMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/scenes\/([^/]+)\/motion-fit\/jobs\/([^/]+)\/cancel$/);
      if (mfJobCancelMatch && req.method === "POST") {
        const jobId = decodeURIComponent(mfJobCancelMatch[3]);
        const job = motionFitJobs.get(jobId);
        if (!job) return appKit.sendJson(res, 404, { ok: false, error: "Job not found" }, { req });
        if (job._abort) job._abort.abort();
        job.status = "cancelled";
        job.updatedAt = new Date().toISOString();
        return appKit.sendJson(res, 200, { ok: true, jobId, status: job.status }, { req });
      }

      const mfJobMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/scenes\/([^/]+)\/motion-fit\/jobs\/([^/]+)$/);
      if (mfJobMatch && req.method === "GET") {
        const jobId = decodeURIComponent(mfJobMatch[3]);
        const job = motionFitJobs.get(jobId);
        if (!job) return appKit.sendJson(res, 404, { ok: false, error: "Job not found" }, { req });
        const { _abort, ...pubJob } = job;
        return appKit.sendJson(res, 200, { ok: true, job: pubJob }, { req });
      }

      const mfLatestMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/scenes\/([^/]+)\/motion-fit\/latest$/);
      if (mfLatestMatch && req.method === "GET") {
        const projectId = sanitizeId(decodeURIComponent(mfLatestMatch[1]), "projectId");
        const sceneId = decodeURIComponent(mfLatestMatch[2]);
        const actorId = urlObj.searchParams.get("actorId") || "";
        if (!actorId) return appKit.sendJson(res, 400, { ok: false, error: "actorId query param is required" }, { req });
        const session = store.getMotionFitSession(projectId, sceneId, actorId);
        return appKit.sendJson(res, 200, { ok: true, session }, { req });
      }

      const mfApproveMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/scenes\/([^/]+)\/motion-fit\/approve$/);
      if (mfApproveMatch && req.method === "POST") {
        const projectId = sanitizeId(decodeURIComponent(mfApproveMatch[1]), "projectId");
        const sceneId = decodeURIComponent(mfApproveMatch[2]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req, 2 * 1024 * 1024);
        const actorId = String(body.actorId || "").trim();
        if (!actorId) return appKit.sendJson(res, 400, { ok: false, error: "actorId is required" }, { req });

        const latest = store.getMotionFitSession(projectId, sceneId, actorId);
        const proposedScene = body.sceneOverrides
          ? normalizeSceneOverrides(body.sceneOverrides)
          : (latest && latest.proposedSceneOverrides ? normalizeSceneOverrides(latest.proposedSceneOverrides) : null);
        if (!proposedScene) {
          return appKit.sendJson(res, 404, { ok: false, error: "No proposed motion-fit overrides found to approve" }, { req });
        }

        const existingAll = store.getAnimationOverrides(projectId);
        const beforeScene = (existingAll && existingAll.scenes && existingAll.scenes[sceneId]) || {};
        const mergedScene = normalizeSceneOverrides({
          ...beforeScene,
          ...(proposedScene.cadence ? { cadence: proposedScene.cadence } : {}),
          actors: {
            ...(beforeScene.actors || {}),
            ...(proposedScene.actors || {}),
          },
        });
        const overrides = store.saveSceneAnimationOverrides(projectId, sceneId, mergedScene);
        const diff = diffOverrideSession({
          beforeSnapshot: beforeScene,
          afterOverrides: mergedScene,
          projectMeta: proj.meta || { id: projectId },
          sceneId,
          reasonTags: ["motion-fit-approved", latest && latest.refId ? `ref:${latest.refId}` : ""].filter(Boolean),
          scoresBefore: latest && latest.baseline ? latest.baseline.subScores : null,
          scoresAfter: latest && latest.best ? latest.best.subScores : null,
        });
        if (latest) {
          store.saveMotionFitSession(projectId, sceneId, actorId, {
            ...latest,
            status: "approved",
            approvedAt: new Date().toISOString(),
            diff,
          });
        }
        return appKit.sendJson(res, 200, { ok: true, projectId, sceneId, actorId, overrides, diff }, { req });
      }

      const mfCompareMatch = p.match(/^\/api\/projects\/([^/]+)\/manual\/scenes\/([^/]+)\/motion-fit\/render-compare$/);
      if (mfCompareMatch && req.method === "POST") {
        const projectId = sanitizeId(decodeURIComponent(mfCompareMatch[1]), "projectId");
        const sceneId = decodeURIComponent(mfCompareMatch[2]);
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const sc = (proj.storyboard.scenes || []).find((s) => s && s.id === sceneId);
        if (!sc) return appKit.sendJson(res, 404, { ok: false, error: `Scene '${sceneId}' not found` }, { req });
        const body = await appKit.readJsonBody(req, 2 * 1024 * 1024).catch(() => ({}));
        const refId = String(body.refId || "").trim();
        const actorId = String(body.actorId || "").trim();
        const refClipPath = refId ? motionRefLib.getClipPath(refId) : null;
        if (!refClipPath) return appKit.sendJson(res, 404, { ok: false, error: "Reference clip not found" }, { req });

        const latest = actorId ? store.getMotionFitSession(projectId, sceneId, actorId) : null;
        const projectOv = store.getAnimationOverrides(projectId);
        const sceneOverrides = body.sceneOverrides
          ? normalizeSceneOverrides(body.sceneOverrides)
          : (latest && latest.proposedSceneOverrides) || (projectOv ? resolveEffectiveSceneOverrides(projectOv, sceneId) : null);

        const sb = proj.storyboard;
        const isPortrait = sb.format === "9:16";
        const width = isPortrait ? 720 : 1280;
        const height = isPortrait ? 1280 : 720;
        const fps = Number(sb.fps) || 30;
        const { timeline, alignByScene } = loadAlignByScene(proj);
        const tlEntry = timeline.find((t) => t && t.sceneId === sceneId) || null;
        const durationSec = Number(body.durationSec) || (tlEntry && Number(tlEntry.durationSec)) || Number(sc.visual && sc.visual.durationSec) || 5;

        fs.mkdirSync(proj.sceneCacheDir, { recursive: true });
        const rigHash = sha256Json({
          sceneId,
          visual: sc.visual || {},
          width,
          height,
          fps,
          durationSec: Number(durationSec.toFixed(2)),
          animationOverridesHash: sceneOverrides ? sha256Json(sceneOverrides) : null,
        });
        const rigMp4Path = path.join(proj.sceneCacheDir, `${rigHash}.mp4`);
        if (body.force || !fs.existsSync(rigMp4Path)) {
          const workDir = path.join(proj.dir, "cache", "work", `cmp-${sceneId}-${Date.now()}`);
          fs.mkdirSync(workDir, { recursive: true });
          try {
            await renderer.renderSceneVisual({
              visual: sc.visual || {},
              durationSec,
              width,
              height,
              fps,
              outMp4: rigMp4Path,
              accent: (sb.thumbnail && sb.thumbnail.accent) || "#ef4444",
              assetsDir: proj.assetsDir,
              workDir,
              words: alignByScene[sceneId] || [],
              brand: getCreatorBrand(proj),
              animationOverrides: sceneOverrides,
            });
          } finally {
            try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
          }
        }

        const fitScore =
          body.fitScore !== undefined ? Number(body.fitScore) : (latest && latest.best ? latest.best.fitScore : null);
        const cmpHash = sha256Json({ kind: "compare-hstack", refId, sceneId, actorId, rigMp4Path, fitScore });
        const outMp4 = path.join(proj.sceneCacheDir, `${cmpHash}.mp4`);
        const cmp = renderSideBySideCompareMp4({
          refClipPath,
          rigMp4Path,
          outMp4Path: outMp4,
          fitScore,
          label: actorId ? `STAGEKIT ${actorId}` : "STAGEKIT FIT",
        });
        return appKit.sendJson(
          res,
          200,
          {
            ok: true,
            projectId,
            sceneId,
            actorId,
            refId,
            compareHash: cmpHash,
            labeled: cmp.labeled,
            videoUrl: `${basePath}/api/projects/${encodeURIComponent(projectId)}/cache/scene/${cmpHash}.mp4`,
          },
          { req }
        );
      }

      // Sandboxed pixel-identical StageKit preview route
      const previewMatch = p.match(/^\/stage-preview\/([^/]+)\/([^/]+)(\/.*)?$/);
      if (previewMatch && (req.method === "GET" || req.method === "HEAD")) {
        const projectId = sanitizeId(decodeURIComponent(previewMatch[1]), "projectId");
        const sceneId = decodeURIComponent(previewMatch[2]);
        const subPath = previewMatch[3] || "";
        if (!subPath) {
          const qs = urlObj.search || "";
          res.writeHead(302, { Location: `${basePath}/stage-preview/${encodeURIComponent(projectId)}/${encodeURIComponent(sceneId)}/${qs}` });
          return res.end();
        }
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) {
          return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        }
        const sc = (Array.isArray(proj.storyboard.scenes) ? proj.storyboard.scenes : []).find((s) => s && s.id === sceneId);
        if (!sc) {
          return appKit.sendJson(res, 404, { ok: false, error: `Scene '${sceneId}' not found` }, { req });
        }

        if (subPath === "/" || subPath === "/index.html") {
          const visual = sc.visual || {};
          const sb = proj.storyboard;
          const isPortrait = sb.format === "9:16";
          const baseW = isPortrait ? 720 : 1280;
          const baseH = isPortrait ? 1280 : 720;
          const accent = (sb.thumbnail && sb.thumbnail.accent) || "#ef4444";
          const { timeline, alignByScene } = loadAlignByScene(proj);
          const tlEntry = timeline.find((t) => t && t.sceneId === sceneId) || null;
          const estWords = String(sc.narration || "").replace(/\[[^\]]+\]/g, " ").trim().split(/\s+/).filter(Boolean).length;
          const durationSec =
            tlEntry && Number(tlEntry.durationSec) > 0
              ? Number(tlEntry.durationSec)
              : Number(visual.durationSec) || Math.max(2.5, Number((estWords / 2.6).toFixed(2)));
          const words = alignByScene[sceneId] || [];
          let envelope = [];
          if (tlEntry && tlEntry.audioHash && proj.audioCacheDir) {
            const wavPath = path.join(proj.audioCacheDir, `${tlEntry.audioHash}.wav`);
            if (fs.existsSync(wavPath)) {
              try {
                envelope = computeAudioEnvelope(wavPath, Number(sb.fps) || 30, durationSec);
              } catch {}
            }
          }
          const brand = getCreatorBrand(proj);
          const projectOv = store.getAnimationOverrides(projectId);
          const sceneOverrides = projectOv ? resolveEffectiveSceneOverrides(projectOv, sceneId) : null;
          const rawGraph = typeof store.getVideoGraph === "function" ? store.getVideoGraph(projectId) : null;
          const videoGraphPayload = rawGraph ? buildGraphPayload(proj, rawGraph).resolved : null;

          let html = "";
          if (visual.htmlSrc) {
            const htmlPath = resolveSafeSubpath(proj.assetsDir, visual.htmlSrc);
            if (!htmlPath || !fs.existsSync(htmlPath)) {
              return appKit.sendJson(res, 404, { ok: false, error: `Stage HTML '${visual.htmlSrc}' not found` }, { req });
            }
            html = fs.readFileSync(htmlPath, "utf8");
          } else if (visual.template === "custom" && visual.html) {
            html = String(visual.html);
          } else if (visual.type === "parallax-art") {
            const hasDepthMap = Boolean(visual.depthSrc && resolveSafeSubpath(proj.assetsDir, visual.depthSrc));
            html = buildParallaxArtHtml(visual, { width: baseW, height: baseH, accent, hasDepthMap, brand });
          } else if (visual.type === "scene-3d") {
            const hasGlb = Boolean(visual.glbPath && resolveSafeSubpath(proj.assetsDir, visual.glbPath));
            html = buildThreeStageHtml(visual, { width: baseW, height: baseH, accent, hasGlb });
          } else if (visual.animated === false) {
            html = buildMotionHtmlDocument(visual, { width: baseW, height: baseH, accent, durationSec, brand });
          } else {
            const proxyPath = resolveSafeSubpath(proj.assetsDir, visual.proxySprite || "actor-proxy.png");
            const scoutPath = resolveSafeSubpath(proj.assetsDir, visual.scoutSprite || "actor-scout.png");
            html = buildKineticStageHtml(visual, {
              width: baseW,
              height: baseH,
              accent,
              durationSec,
              brand,
              hasProxySprite: Boolean(proxyPath && fs.existsSync(proxyPath)),
              hasScoutSprite: Boolean(scoutPath && fs.existsSync(scoutPath)),
            });
          }

          const initialSec = Math.max(0, Math.min(durationSec, Number(urlObj.searchParams.get("t")) || 0));
          const rewritten = rewriteStagePreviewHtml(html, { basePath, projectId, sceneId });
          const finalHtml = injectStagePreviewBootstrap(rewritten, {
            basePath,
            bootstrap: {
              projectId,
              sceneId,
              baseW,
              baseH,
              durationSec,
              initialSec,
              words,
              envelope,
              brand,
              videoGraph: videoGraphPayload,
              animationOverrides: sceneOverrides,
            },
          });
          const buf = Buffer.from(finalHtml, "utf8");
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Length": String(buf.length),
            "Cache-Control": "no-store",
            "X-Frame-Options": "SAMEORIGIN",
            "Content-Security-Policy": "frame-ancestors 'self'",
          });
          if (req.method === "HEAD") return res.end();
          return res.end(buf);
        }

        if (subPath.startsWith("/assets/")) {
          const safe = resolveSafeSubpath(proj.assetsDir, subPath.slice("/assets/".length));
          if (!safe) return appKit.sendJson(res, 400, { ok: false, error: "Invalid asset path" }, { req });
          return serveFileWithRange(safe, req, res);
        }
        if (subPath.startsWith("/shared-paper/")) {
          const sharedPaperDir = [
            path.resolve(__dirname, "_shared", "paper-motion"),
            path.resolve(__dirname, "vendor", "pocket-cloud-sdk", "paper-motion"),
            path.resolve(__dirname, "..", "..", "shared", "paper-motion"),
          ].find((dir) => fs.existsSync(dir)) || path.resolve(__dirname, "..", "..", "shared", "paper-motion");
          const safe = resolveSafeSubpath(sharedPaperDir, subPath.slice("/shared-paper/".length));
          if (!safe) return appKit.sendJson(res, 400, { ok: false, error: "Invalid asset path" }, { req });
          return serveFileWithRange(safe, req, res);
        }
        if (subPath.startsWith("/game-assets/")) {
          const gameAssetsDir = path.resolve(__dirname, "..", "blink-breaker", "public");
          const safe = resolveSafeSubpath(gameAssetsDir, subPath.slice("/game-assets/".length));
          if (!safe) return appKit.sendJson(res, 400, { ok: false, error: "Invalid asset path" }, { req });
          return serveFileWithRange(safe, req, res);
        }
        const vMap = {
          "/bg.img": (sc.visual && (sc.visual.bgImage || sc.visual.src)) || "",
          "/actor-proxy.png": (sc.visual && sc.visual.proxySprite) || "actor-proxy.png",
          "/actor-scout.png": (sc.visual && sc.visual.scoutSprite) || "actor-scout.png",
          "/art.img": (sc.visual && (sc.visual.src || sc.visual.image)) || "",
          "/depth.img": (sc.visual && sc.visual.depthSrc) || "",
          "/asset.glb": (sc.visual && sc.visual.glbPath) || "",
        };
        if (Object.prototype.hasOwnProperty.call(vMap, subPath) && vMap[subPath]) {
          const safe = resolveSafeSubpath(proj.assetsDir, vMap[subPath]);
          if (safe && fs.existsSync(safe)) return serveFileWithRange(safe, req, res);
        }
        return appKit.sendJson(res, 404, { ok: false, error: "Preview asset not found" }, { req });
      }

      // Build Project
      const buildMatch = p.match(/^\/api\/projects\/([^/]+)\/build$/);
      if (buildMatch && req.method === "POST") {
        const projectId = decodeURIComponent(buildMatch[1]);
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        if (!body.allowDuringClipRender) {
          const activeMediaJob = findActiveMediaJob(projectId);
          if (activeMediaJob) {
            return appKit.sendJson(
              res,
              409,
              {
                ok: false,
                error: `Active ${activeMediaJob.kind || "media"} render (${activeMediaJob.id}) is still running for '${projectId}'. Wait for clip rendering to finish before building.`,
                activeJob: serializeJob(activeMediaJob),
              },
              { req }
            );
          }
        }
        activeBuildProjectIds.add(projectId);
        let build;
        try {
          build = await assembler.buildProject(projectId, {
            quality: body.quality || "draft",
            voiceModeOverride: body.voiceMode || null,
            voiceIdOverride: body.voiceId !== undefined ? body.voiceId : null,
            note: body.note || "",
            skipQa: Boolean(body.skipQa),
            qaSampleCount: body.qaSampleCount !== undefined ? body.qaSampleCount : null,
            qaSeed: body.qaSeed !== undefined ? body.qaSeed : null,
            autoPipeQaFeedback: body.autoPipeQaFeedback !== false,
          });
        } finally {
          activeBuildProjectIds.delete(projectId);
        }
        return appKit.sendJson(res, 200, { ok: true, build }, { req });
      }

      // Consistency Audit & YouTube Packaging Audit
      const pkgMatch = p.match(/^\/api\/projects\/([^/]+)\/packaging$/);
      if (pkgMatch && req.method === "GET") {
        const projectId = decodeURIComponent(pkgMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) {
          return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        }
        const rev = urlObj.searchParams.get("revision") || (proj.latestBuild && proj.latestBuild.revision) || "";
        const buildObj = (proj.builds || []).find((b) => b.revision === rev) || proj.latestBuild || null;
        const chaptersPath = buildObj ? path.join(buildObj.dir, "chapters.txt") : "";
        const chaptersTxt = chaptersPath && fs.existsSync(chaptersPath) ? fs.readFileSync(chaptersPath, "utf8") : "";
        const defaultLinks = getDefaultLinks();
        const brand = getCreatorBrand(proj);
        const firstSceneDurationSec =
          buildObj && Array.isArray(buildObj.timeline) && buildObj.timeline[0]
            ? Number(buildObj.timeline[0].durationSec || 0) || null
            : null;
        const packaging = auditYouTubePackaging({
          meta: proj,
          storyboard: proj.storyboard,
          chaptersTxt,
          defaultLinks,
          brand,
          durationSec: buildObj && buildObj.durationSec ? buildObj.durationSec : null,
          firstSceneDurationSec,
          recentTitles: getRecentProjectTitles(projectId, 5),
        });
        const preview = {
          title: String(proj.title || proj.storyboard.title || "").slice(0, 100),
          description: buildVideoDescription({ meta: proj, storyboard: proj.storyboard, chaptersTxt, defaultLinks }),
          tags: buildVideoTags(proj),
          hashtags: buildOptimizedHashtags({ meta: proj, storyboard: proj.storyboard }),
          thumbnail: proj.storyboard.thumbnail || {},
        };
        return appKit.sendJson(res, 200, { ok: true, projectId, revision: buildObj ? buildObj.revision : null, packaging, preview }, { req });
      }

      const truthMatch = p.match(/^\/api\/projects\/([^/]+)\/truth$/);
      if (truthMatch && req.method === "GET") {
        const projectId = decodeURIComponent(truthMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) {
          return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        }
        const truth = auditStoryboardTruth(proj.storyboard, { assetsDir: proj.assetsDir || "" });
        return appKit.sendJson(res, 200, { ok: true, projectId, truth }, { req });
      }

      const thumbRenderMatch = p.match(/^\/api\/projects\/([^/]+)\/thumbnail$/);
      if (thumbRenderMatch && req.method === "POST") {
        const projectId = decodeURIComponent(thumbRenderMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) {
          return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        }
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        let sb = proj.storyboard;
        if (body.thumbnail && typeof body.thumbnail === "object") {
          sb = store.saveStoryboard(projectId, {
            ...proj.storyboard,
            title: proj.title || proj.storyboard.title,
            thumbnail: { ...(proj.storyboard.thumbnail || {}), ...body.thumbnail },
          });
        }
        const rev = String(body.revision || (proj.latestBuild && proj.latestBuild.revision) || "").trim();
        const buildObj = (proj.builds || []).find((b) => b.revision === rev);
        if (!buildObj) {
          return appKit.sendJson(res, 400, { ok: false, error: "No rendered build found to write thumbnail.png" }, { req });
        }
        const thumbCfg = sb.thumbnail || { title: sb.title };
        const bgImageName = thumbCfg.bgImage ? path.basename(thumbCfg.bgImage) : "";
        const bgPath = bgImageName ? path.join(proj.assetsDir, bgImageName) : "";
        const outPng = path.join(buildObj.dir, "thumbnail.png");
        await renderer.renderThumbnail({
          thumbnail: thumbCfg,
          bgImagePath: bgPath && fs.existsSync(bgPath) ? bgPath : "",
          outPng,
        });
        return appKit.sendJson(res, 200, { ok: true, projectId, revision: buildObj.revision, thumbnailPath: outPng, thumbnail: thumbCfg }, { req });
      }

      const auditStagesMatch = p.match(/^\/api\/projects\/([^/]+)\/audit-stages$/);
      if (auditStagesMatch && req.method === "POST") {
        const projectId = decodeURIComponent(auditStagesMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) {
          return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        }
        if (typeof renderer.auditProjectMotionStages !== "function") {
          return appKit.sendJson(res, 501, { ok: false, error: "Stage preflight auditor unavailable" }, { req });
        }
        const report = await renderer.auditProjectMotionStages({
          project: proj,
          brand: getCreatorBrand(proj),
        });
        return appKit.sendJson(res, 200, { projectId, ...report }, { req });
      }

      const auditMatch = p.match(/^\/api\/projects\/([^/]+)\/audit$/);
      if (auditMatch) {
        const projectId = decodeURIComponent(auditMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) {
          return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        }
        if (req.method === "GET") {
          const rev = urlObj.searchParams.get("revision") || (proj.latestBuild && proj.latestBuild.revision) || "";
          const buildObj = (proj.builds || []).find((b) => b.revision === rev) || proj.latestBuild || null;
          const chaptersPath = buildObj ? path.join(buildObj.dir, "chapters.txt") : "";
          const chaptersTxt = chaptersPath && fs.existsSync(chaptersPath) ? fs.readFileSync(chaptersPath, "utf8") : "";
          const preflight = auditStoryboard(proj.storyboard, {
            assetsDir: proj.assetsDir,
            brand: getCreatorBrand(proj),
            meta: proj,
            chaptersTxt,
            defaultLinks: getDefaultLinks(),
            durationSec: buildObj && buildObj.durationSec ? buildObj.durationSec : null,
            recentTitles: getRecentProjectTitles(projectId, 5),
          });
          let buildAudit = null;
          if (rev) {
            const auditFile = path.join(proj.buildsDir, rev, "audit.json");
            if (fs.existsSync(auditFile)) {
              try {
                buildAudit = JSON.parse(fs.readFileSync(auditFile, "utf8"));
              } catch {}
            }
          }
          return appKit.sendJson(res, 200, { ok: true, projectId, revision: rev || null, preflight, audit: buildAudit }, { req });
        }
        if (req.method === "POST") {
          const body = await appKit.readJsonBody(req).catch(() => ({}));
          const rev = String(body.revision || (proj.latestBuild && proj.latestBuild.revision) || "").trim();
          const report = auditBuild({
            project: proj,
            revision: rev,
            ffmpegBin: renderer.ffmpegBin,
            brand: getCreatorBrand(proj),
            pronunciationMap: store.getPronunciation(),
            defaultLinks: getDefaultLinks(),
            recentTitles: getRecentProjectTitles(projectId, 5),
          });
          if (rev) {
            const buildDir = path.join(proj.buildsDir, rev);
            if (fs.existsSync(buildDir) && fs.existsSync(path.join(buildDir, "build.json"))) {
              fs.writeFileSync(path.join(buildDir, "audit.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
            }
          }
          return appKit.sendJson(res, 200, { ok: true, audit: report }, { req });
        }
      }

      // Scooby-Doo Sniff Test (Cozy Cartoon Animation & Foley Cadence Gate)
      const sniffMatch = p.match(/^\/api\/projects\/([^/]+)\/scooby-sniff$/);
      if (sniffMatch) {
        const projectId = decodeURIComponent(sniffMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        if (req.method === "GET") {
          const rev = String(urlObj.searchParams.get("revision") || (proj.latestBuild && proj.latestBuild.revision) || "").trim();
          let sniff = null;
          if (rev) {
            const sf = path.join(proj.buildsDir, sanitizeId(rev, "revision"), "scooby-sniff.json");
            if (fs.existsSync(sf)) {
              try {
                sniff = JSON.parse(fs.readFileSync(sf, "utf8"));
              } catch {}
            }
          }
          return appKit.sendJson(res, 200, { ok: true, projectId, revision: rev || null, sniff }, { req });
        }
        if (req.method === "POST") {
          const body = await appKit.readJsonBody(req).catch(() => ({}));
          const rev = String(body.revision || (proj.latestBuild && proj.latestBuild.revision) || "").trim();
          const sniff = runScoobySniffTest({
            project: proj,
            revision: rev,
            ffmpegBin: renderer.ffmpegBin,
          });
          return appKit.sendJson(res, 200, { ok: true, sniff }, { req });
        }
      }

      // Post-render Random-Sampling QA ("Bullshit Detector")
      const qaVerdictMatch = p.match(/^\/api\/projects\/([^/]+)\/qa\/verdict$/);
      if (qaVerdictMatch && req.method === "POST") {
        const projectId = decodeURIComponent(qaVerdictMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const qa = recordAgentQaVerdict({
          project: proj,
          revision: body.revision || "",
          verdict: body.verdict || "needs-revision",
          summary: body.summary || "",
          checkedSamples: body.checkedSamples || 0,
          issuesFound: body.issuesFound || 0,
        });
        store.emitter.emit("qa", {
          projectId,
          revision: qa.revision,
          qa: {
            score: qa.score,
            grade: qa.grade,
            verdict: qa.verdict,
            passed: qa.passed,
            failCount: qa.failCount,
            warnCount: qa.warnCount,
            sampleCount: qa.sampleCount,
          },
        });
        return appKit.sendJson(res, 200, { ok: true, qa }, { req });
      }

      const qaMatch = p.match(/^\/api\/projects\/([^/]+)\/qa$/);
      if (qaMatch) {
        const projectId = decodeURIComponent(qaMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        if (req.method === "GET") {
          const rev = String(urlObj.searchParams.get("revision") || (proj.latestBuild && proj.latestBuild.revision) || "").trim();
          let qa = null;
          if (rev) {
            const qaFile = path.join(proj.buildsDir, sanitizeId(rev, "revision"), "qa-report.json");
            if (fs.existsSync(qaFile)) {
              try {
                qa = JSON.parse(fs.readFileSync(qaFile, "utf8"));
              } catch {}
            }
          }
          return appKit.sendJson(res, 200, { ok: true, projectId, revision: rev || null, qa }, { req });
        }
        if (req.method === "POST") {
          const body = await appKit.readJsonBody(req).catch(() => ({}));
          const rev = String(body.revision || (proj.latestBuild && proj.latestBuild.revision) || "").trim();
          const qaReport = runRandomQaSample({
            project: proj,
            revision: rev,
            sampleCount: body.sampleCount !== undefined ? body.sampleCount : null,
            seed: body.seed !== undefined ? body.seed : null,
            ffmpegBin: renderer.ffmpegBin,
          });
          let pipedNotes = [];
          let skippedDuplicates = 0;
          if (body.pipeFeedback !== false) {
            const piped = pipeQaFindingsToFeedback({
              store,
              projectId,
              qaReport,
              includeWarnings: Boolean(body.includeWarnings),
            });
            pipedNotes = piped.pipedNotes;
            skippedDuplicates = piped.skippedDuplicates;
          }
          let agyQaRun = null;
          let revisionRun = null;
          if (body.launchAgent) {
            agyQaRun = await agy.startQaSpotCheck({
              project: proj,
              qaReport,
              revision: qaReport.revision,
              autoRevise: Boolean(body.autoRevise),
              model: body.model || null,
            });
            qaReport.agyQaRun = agyQaRun;
            fs.writeFileSync(
              path.join(proj.buildsDir, qaReport.revision, "qa-report.json"),
              JSON.stringify(qaReport, null, 2) + "\n",
              "utf8"
            );
          } else if (body.autoRevise) {
            const refreshed = store.getProject(projectId);
            const hasOpen = refreshed && Array.isArray(refreshed.feedback) && refreshed.feedback.some((n) => n.status === "open");
            if (hasOpen) {
              revisionRun = await agy.startFeedbackRevision({
                project: refreshed,
                model: body.model || null,
              });
            }
          }
          store.emitter.emit("qa", {
            projectId,
            revision: qaReport.revision,
            qa: {
              score: qaReport.score,
              grade: qaReport.grade,
              verdict: qaReport.verdict,
              passed: qaReport.passed,
              failCount: qaReport.failCount,
              warnCount: qaReport.warnCount,
              sampleCount: qaReport.sampleCount,
            },
          });
          return appKit.sendJson(
            res,
            200,
            { ok: true, qa: qaReport, pipedNotes, skippedDuplicates, agyQaRun, revisionRun },
            { req }
          );
        }
      }

      // Per-video Federated Story Knowledge Graph API
      const graphRebuildMatch = p.match(/^\/api\/projects\/([^/]+)\/graph\/rebuild$/);
      if (graphRebuildMatch && req.method === "POST") {
        const projectId = sanitizeId(decodeURIComponent(graphRebuildMatch[1]));
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: `Unknown project '${projectId}'` }, { req });
        const existingGraph = store.getVideoGraph(projectId);
        const rebuilt = buildDefaultVideoGraph({
          project: proj,
          storyboard: proj.storyboard || {},
          existingGraph,
        });
        const saved = store.saveVideoGraph(projectId, rebuilt);
        return appKit.sendJson(res, 200, buildGraphPayload(proj, saved), { req });
      }

      const graphMatch = p.match(/^\/api\/projects\/([^/]+)\/graph$/);
      if (graphMatch) {
        const projectId = sanitizeId(decodeURIComponent(graphMatch[1]));
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: `Unknown project '${projectId}'` }, { req });
        if (req.method === "GET") {
          let graph = store.getVideoGraph(projectId);
          if (!graph) {
            const built = buildDefaultVideoGraph({ project: proj, storyboard: proj.storyboard || {} });
            graph = store.saveVideoGraph(projectId, built);
          }
          return appKit.sendJson(res, 200, buildGraphPayload(proj, graph), { req });
        }
        if (req.method === "PUT") {
          const body = await appKit.readJsonBody(req);
          if (!body || typeof body !== "object") {
            return appKit.sendJson(res, 400, { ok: false, error: "Graph payload must be a JSON object" }, { req });
          }
          const saved = store.saveVideoGraph(projectId, { ...body, projectId });
          return appKit.sendJson(res, 200, buildGraphPayload(proj, saved), { req });
        }
      }

      if (p === "/api/graph/federation/search" && req.method === "GET") {
        const q = urlObj.searchParams.get("q") || "";
        const found = await searchMainKnowledgeGraph(q);
        return appKit.sendJson(res, 200, { ok: true, query: q, ...found }, { req });
      }

      // Serve QA Sample Frame PNGs (and Build Artifacts with HTTP Range)
      const qaSampleMatch = p.match(/^\/api\/projects\/([^/]+)\/builds\/([^/]+)\/qa-samples\/([^/]+)$/);
      if (qaSampleMatch && (req.method === "GET" || req.method === "HEAD")) {
        const projectId = sanitizeId(decodeURIComponent(qaSampleMatch[1]), "projectId");
        const rev = sanitizeId(decodeURIComponent(qaSampleMatch[2]), "revision");
        const file = path.basename(decodeURIComponent(qaSampleMatch[3]));
        const paths = store.projectPaths(projectId);
        const target = path.join(paths.buildsDir, rev, "qa-samples", file);
        return serveFileWithRange(target, req, res);
      }

      const artifactMatch = p.match(/^\/api\/projects\/([^/]+)\/builds\/([^/]+)\/([^/]+)$/);
      if (artifactMatch && (req.method === "GET" || req.method === "HEAD")) {
        const projectId = sanitizeId(decodeURIComponent(artifactMatch[1]), "projectId");
        const rev = sanitizeId(decodeURIComponent(artifactMatch[2]), "revision");
        const file = path.basename(decodeURIComponent(artifactMatch[3]));
        const paths = store.projectPaths(projectId);
        const target = path.join(paths.buildsDir, rev, file);
        return serveFileWithRange(target, req, res);
      }

      // Feedback CRUD
      const fbListMatch = p.match(/^\/api\/projects\/([^/]+)\/feedback$/);
      if (fbListMatch) {
        const projectId = decodeURIComponent(fbListMatch[1]);
        if (req.method === "GET") {
          const proj = store.getProject(projectId);
          if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
          return appKit.sendJson(res, 200, { ok: true, feedback: proj.feedback }, { req });
        }
        if (req.method === "POST") {
          const body = await appKit.readJsonBody(req);
          const note = store.addFeedback(projectId, body);
          return appKit.sendJson(res, 201, { ok: true, note }, { req });
        }
      }
      const fbItemMatch = p.match(/^\/api\/projects\/([^/]+)\/feedback\/([^/]+)$/);
      if (fbItemMatch) {
        const projectId = decodeURIComponent(fbItemMatch[1]);
        const noteId = decodeURIComponent(fbItemMatch[2]);
        if (req.method === "PATCH") {
          const body = await appKit.readJsonBody(req);
          const note = store.updateFeedback(projectId, noteId, body);
          return appKit.sendJson(res, 200, { ok: true, note }, { req });
        }
        if (req.method === "DELETE") {
          const out = store.deleteFeedback(projectId, noteId);
          return appKit.sendJson(res, 200, out, { req });
        }
      }

      // AGY Director Draft & Feedback Revision
      const agyDraftMatch = p.match(/^\/api\/projects\/([^/]+)\/agy\/draft$/);
      if (agyDraftMatch && req.method === "POST") {
        const projectId = decodeURIComponent(agyDraftMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = await agy.startDraftFromRamble({
          project: proj,
          topic: body.topic,
          ramble: body.ramble,
          style: body.style || "layered-2d",
          format: body.format || proj.format,
          model: body.model,
        });
        return appKit.sendJson(res, 202, out, { req });
      }
      const agyReviseMatch = p.match(/^\/api\/projects\/([^/]+)\/agy\/revise$/);
      if (agyReviseMatch && req.method === "POST") {
        const projectId = decodeURIComponent(agyReviseMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = await agy.startFeedbackRevision({ project: proj, model: body.model });
        return appKit.sendJson(res, 202, out, { req });
      }
      const agyStreamMatch = p.match(/^\/api\/agy\/runs\/([^/]+)\/stream$/);
      if (agyStreamMatch && req.method === "GET") {
        return agy.proxyAgyRunStream(decodeURIComponent(agyStreamMatch[1]), req, res);
      }

      // Global Promo, Repo Links & Creator Brand Closing-Loop Config
      if (p === "/api/config/brand" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, brand: getCreatorBrand() }, { req });
      }
      if (p === "/api/config/brand" && req.method === "PUT") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const patch = body.brand && typeof body.brand === "object" ? body.brand : body;
        const brand = setCreatorBrand(patch);
        return appKit.sendJson(res, 200, { ok: true, brand }, { req });
      }
      if (p === "/api/config/links" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, links: getDefaultLinks(), brand: getCreatorBrand() }, { req });
      }
      if (p === "/api/config/links" && req.method === "PUT") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const links = setDefaultLinks(body.links || body.defaultLinks || []);
        return appKit.sendJson(res, 200, { ok: true, links }, { req });
      }

      // YouTube Status, Guard, Multi-Account, Connect & Publish Draft
      if (p === "/api/youtube/status" && req.method === "GET") {
        const accountId = urlObj.searchParams.get("accountId") || "";
        return appKit.sendJson(res, 200, { ok: true, youtube: youtube.getStatus(accountId) }, { req });
      }
      if (p === "/api/youtube/guard" && req.method === "GET") {
        const accountId = urlObj.searchParams.get("accountId") || "";
        return appKit.sendJson(res, 200, channelGuard.getStatus(accountId), { req });
      }
      if (p === "/api/youtube/guard" && req.method === "PUT") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const config = channelGuard.updateConfig(body);
        const status = channelGuard.getStatus(body.accountId || "");
        return appKit.sendJson(res, 200, { ok: true, config, status }, { req });
      }
      if (p === "/api/youtube/recovery" && req.method === "GET") {
        return appKit.sendJson(res, 200, algoRecoveryAgent.getStatus(), { req });
      }
      if (p === "/api/youtube/recovery/check" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = await algoRecoveryAgent.evaluateAndAdapt({
          accountId: body.accountId || "",
          dryRun: Boolean(body.dryRun),
          applyActions: body.applyActions !== false,
        });
        return appKit.sendJson(res, 200, out, { req });
      }
      if (p === "/api/youtube/recovery/reset" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const status = algoRecoveryAgent.resetToHealthy({
          reason: body.reason || "manual_reset",
          restoreNormalConfigs: body.restoreNormalConfigs !== false,
        });
        return appKit.sendJson(res, 200, status, { req });
      }
      if (p === "/api/youtube/analytics" && req.method === "GET") {
        const accountId = urlObj.searchParams.get("accountId") || "";
        const startDate = urlObj.searchParams.get("startDate") || "";
        const endDate = urlObj.searchParams.get("endDate") || "";
        const analytics = await youtube.fetchChannelAnalytics({ accountId, startDate, endDate });
        return appKit.sendJson(res, 200, analytics, { req });
      }
      if (p === "/api/youtube/retention" && req.method === "GET") {
        const videoId = String(urlObj.searchParams.get("videoId") || "").trim();
        if (!videoId) {
          return appKit.sendJson(res, 400, { ok: false, error: "videoId is required" }, { req });
        }
        const accountId = urlObj.searchParams.get("accountId") || "";
        const startDate = urlObj.searchParams.get("startDate") || "";
        const endDate = urlObj.searchParams.get("endDate") || "";
        const retention = await youtube.fetchVideoRetention({ videoId, accountId, startDate, endDate });
        return appKit.sendJson(res, 200, retention, { req });
      }
      if (p === "/api/youtube/stats" && req.method === "GET") {
        const accountId = String(urlObj.searchParams.get("accountId") || "").trim();
        const chStats = typeof youtube.fetchChannelStats === "function"
          ? await youtube.fetchChannelStats(accountId).catch((err) => ({ ok: false, error: err.message }))
          : { ok: false, error: "fetchChannelStats unavailable" };
        const projects = store.listProjects();
        const publishedProjects = projects.filter((proj) => proj && proj.youtube && proj.youtube.videoId);
        const renderedUnpublished = projects.filter(
          (proj) => proj && (!proj.youtube || !proj.youtube.videoId) && (proj.latestRevision || proj.status === "rendered")
        ).length;
        const videoIds = publishedProjects.map((proj) => proj.youtube.videoId).filter(Boolean);
        let statsByVideoId = {};
        if (videoIds.length && typeof youtube.fetchVideoStats === "function") {
          statsByVideoId = await youtube.fetchVideoStats(videoIds, accountId).catch(() => ({}));
        }
        let publishedPublic = 0;
        let totalViews = 0;
        let totalLikes = 0;
        let totalComments = 0;
        let trackedCount = 0;
        const perVideoStats = [];
        for (const proj of publishedProjects) {
          const vid = proj.youtube.videoId;
          const s = statsByVideoId[vid];
          let effectivePrivacy = proj.youtube.privacyStatus;
          if (s && s.privacyStatus && s.privacyStatus !== proj.youtube.privacyStatus) {
            effectivePrivacy = s.privacyStatus;
            try {
              const full = store.getProject(proj.id) || proj;
              const baseYt = (full && full.youtube) || proj.youtube;
              const nextYt = {
                ...baseYt,
                privacyStatus: s.privacyStatus,
                scheduled:
                  s.privacyStatus === "public"
                    ? false
                    : s.privacyStatus === "private" && Boolean(s.publishAt || baseYt.publishAt),
                updatedAt: new Date().toISOString(),
              };
              const acctKey = nextYt.accountId || accountId || "primary";
              store.updateMeta(proj.id, {
                youtube: nextYt,
                youtubeAccounts: {
                  ...((full && full.youtubeAccounts) || {}),
                  [acctKey]: nextYt,
                },
              });
            } catch {}
          }
          if (effectivePrivacy === "public") publishedPublic += 1;
          if (!s) continue;
          trackedCount += 1;
          const vViews = Number(s.views || 0) || 0;
          const vLikes = Number(s.likes || 0) || 0;
          const vComments = Number(s.comments || 0) || 0;
          totalViews += vViews;
          totalLikes += vLikes;
          totalComments += vComments;
          perVideoStats.push({
            projectId: proj.id,
            videoId: vid,
            title: String(proj.title || proj.id).slice(0, 100),
            privacyStatus: effectivePrivacy || "unknown",
            views: vViews,
            likes: vLikes,
            comments: vComments,
          });
        }
        const sortedByViews = [...perVideoStats].sort((a, b) => b.views - a.views);
        const topVideos = sortedByViews.slice(0, 5);
        const publicTracked = sortedByViews.filter((v) => v.privacyStatus === "public");
        const bottomVideos = [...(publicTracked.length ? publicTracked : sortedByViews)]
          .sort((a, b) => a.views - b.views)
          .slice(0, 5);
        const benchStatus = shortsBenchmark && typeof shortsBenchmark.getStatus === "function"
          ? shortsBenchmark.getStatus()
          : {};
        let nodeCount = 0;
        let edgeCount = 0;
        try {
          const lg = shortsBenchmark && typeof shortsBenchmark.getLearningGraph === "function"
            ? shortsBenchmark.getLearningGraph()
            : null;
          nodeCount = lg && Array.isArray(lg.nodes) ? lg.nodes.length : 0;
          edgeCount = lg && Array.isArray(lg.edges) ? lg.edges.length : 0;
        } catch {}
        return appKit.sendJson(res, 200, {
          ok: true,
          accountId: (chStats && chStats.accountId) || accountId || "",
          channelId: (chStats && chStats.channelId) || null,
          channelTitle: (chStats && chStats.channelTitle) || "",
          channelOk: Boolean(chStats && chStats.ok),
          channelError: chStats && !chStats.ok ? (chStats.error || null) : null,
          channel: {
            subscribers: (chStats && chStats.ok ? Number(chStats.subscribers || 0) : 0) || 0,
            views: (chStats && chStats.ok ? Number(chStats.views || 0) : 0) || 0,
            videoCount: (chStats && chStats.ok ? Number(chStats.videoCount || 0) : 0) || 0,
          },
          videos: {
            trackedCount,
            publishedPublic,
            totalViews,
            totalLikes,
            totalComments,
            topVideos,
            bottomVideos,
          },
          studio: {
            totalProjects: projects.length,
            publishedCount: publishedProjects.length,
            renderedUnpublished,
          },
          learningGraph: {
            ruleCount: Number(benchStatus.ruleCount || 0) || 0,
            uniqueVideosAnalyzed: Number(benchStatus.uniqueVideosAnalyzed || 0) || 0,
            nodeCount,
            edgeCount,
          },
        }, { req });
      }
      if (p === "/api/youtube/comments" && req.method === "GET") {
        const videoId = String(urlObj.searchParams.get("videoId") || "").trim();
        const accountId = String(urlObj.searchParams.get("accountId") || "").trim();
        const rawLimit = Number(urlObj.searchParams.get("limit") || 20) || 20;
        const limit = Math.max(1, Math.min(50, rawLimit));
        const rawMaxVideos = Number(urlObj.searchParams.get("maxVideos") || 30) || 30;
        const maxVideos = Math.max(1, Math.min(50, rawMaxVideos));
        const unrepliedParam = String(urlObj.searchParams.get("unrepliedOnly") || "").toLowerCase();
        const unrepliedOnly = unrepliedParam === "1" || unrepliedParam === "true";

        if (typeof youtube.listVideoComments !== "function") {
          return appKit.sendJson(res, 200, { ok: false, error: "YouTube comment listing unavailable", items: [] }, { req });
        }

        const ytStatus = typeof youtube.getStatus === "function" ? youtube.getStatus(accountId) : null;
        const activeAcct = ytStatus && Array.isArray(ytStatus.accounts)
          ? ytStatus.accounts.find((a) => !accountId || a.id === accountId)
          : null;
        const ownChannelId = String((activeAcct && activeAcct.channelId) || (ytStatus && ytStatus.channelId) || "").trim();
        const ownChannelTitle = String((activeAcct && (activeAcct.channelTitle || activeAcct.label)) || (ytStatus && ytStatus.channelTitle) || "").trim();

        const targets = [];
        if (videoId) {
          const matchProj = store.listProjects().find((proj) => proj.youtube && proj.youtube.videoId === videoId);
          targets.push({
            videoId,
            projectId: matchProj ? matchProj.id : "",
            videoTitle: matchProj ? matchProj.title : videoId,
          });
        } else {
          const published = store
            .listProjects()
            .filter((proj) => proj && proj.youtube && proj.youtube.videoId)
            .slice(0, maxVideos);
          for (const proj of published) {
            targets.push({
              videoId: proj.youtube.videoId,
              projectId: proj.id,
              videoTitle: proj.title || proj.id,
            });
          }
        }

        if (!targets.length) {
          return appKit.sendJson(res, 200, { ok: true, count: 0, items: [] }, { req });
        }

        const items = [];
        let lastError = null;
        let anyOk = false;

        for (const t of targets) {
          let listed;
          try {
            listed = await youtube.listVideoComments({ videoId: t.videoId, accountId, maxResults: limit });
          } catch (err) {
            lastError = err && err.message ? err.message : String(err);
            continue;
          }
          if (!listed || !listed.ok) {
            lastError = (listed && listed.error) || lastError || "Failed to list comments";
            continue;
          }
          anyOk = true;
          for (const thread of listed.items || []) {
            const top = thread && thread.snippet && thread.snippet.topLevelComment;
            const sn = (top && top.snippet) || (thread && thread.snippet) || {};
            const cid = String((top && top.id) || (thread && thread.id) || "").trim();
            if (!cid) continue;
            const authorChannelId = String((sn.authorChannelId && sn.authorChannelId.value) || "").trim();
            const authorName = String(sn.authorDisplayName || "").trim();
            const replies = (thread && thread.replies && Array.isArray(thread.replies.comments))
              ? thread.replies.comments
              : [];
            const replyCount = Number((thread && thread.snippet && thread.snippet.totalReplyCount) ?? replies.length) || 0;
            const hasOwnerReply = replies.some((r) => {
              const rsn = (r && r.snippet) || {};
              return isOwnChannelAuthor({
                authorChannelId: rsn.authorChannelId && rsn.authorChannelId.value,
                author: rsn.authorDisplayName || "",
                ownChannelId,
                ownChannelTitle,
              });
            }) || (!ownChannelId && !ownChannelTitle && replyCount > 0);
            const isOwnTopLevel = isOwnChannelAuthor({
              authorChannelId,
              author: authorName,
              ownChannelId,
              ownChannelTitle,
            });
            if (unrepliedOnly && (hasOwnerReply || isOwnTopLevel)) continue;
            items.push({
              id: cid,
              commentId: cid,
              videoId: t.videoId,
              projectId: t.projectId,
              videoTitle: t.videoTitle,
              author: authorName,
              authorChannelId,
              text: String(sn.textOriginal || sn.textDisplay || "").trim(),
              publishedAt: sn.publishedAt || null,
              likeCount: Number(sn.likeCount || 0) || 0,
              replyCount,
              hasOwnerReply,
            });
          }
        }

        if (!anyOk && lastError) {
          return appKit.sendJson(res, 200, { ok: false, error: lastError, count: 0, items: [] }, { req });
        }

        items.sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")));
        const sliced = items.slice(0, limit);
        return appKit.sendJson(res, 200, { ok: true, count: sliced.length, items: sliced }, { req });
      }
      if (p === "/api/youtube/comments/reply" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const parentId = String(body.parentId || "").trim();
        const text = String(body.text || "").trim();
        const accountId = String(body.accountId || "").trim();
        const dryRun = Boolean(body.dryRun);
        if (!parentId || !text) {
          return appKit.sendJson(res, 400, { ok: false, error: "parentId and text are required" }, { req });
        }
        const safety = validateCommentSafety(text, []);
        if (!safety.ok) {
          return appKit.sendJson(res, 400, { ok: false, error: `Reply blocked by safety check: ${safety.reasons.join(", ")}`, reasons: safety.reasons }, { req });
        }
        if (dryRun) {
          return appKit.sendJson(res, 200, { ok: true, dryRun: true, parentId, text: safety.text }, { req });
        }
        if (typeof youtube.replyToComment !== "function") {
          return appKit.sendJson(res, 501, { ok: false, error: "YouTube reply helper unavailable" }, { req });
        }
        const out = await youtube.replyToComment({ parentId, text: safety.text, accountId });
        return appKit.sendJson(res, out && out.ok ? 200 : 400, { ...(out || {}), ok: Boolean(out && out.ok) }, { req });
      }
      if (p === "/api/youtube/accounts/default" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const ytStatus = youtube.setDefaultAccount({
          accountId: body.accountId,
          label: body.label,
          email: body.email,
        });
        return appKit.sendJson(res, 200, { ok: true, youtube: ytStatus }, { req });
      }
      const ytAccDelMatch = p.match(/^\/api\/youtube\/accounts\/([^/]+)$/);
      if (ytAccDelMatch && req.method === "DELETE") {
        const ytStatus = youtube.removeAccount(decodeURIComponent(ytAccDelMatch[1]));
        return appKit.sendJson(res, 200, { ok: true, youtube: ytStatus }, { req });
      }
      if (p === "/api/youtube/connect" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const flow = await youtube.startOAuthConnect({
          accountId: body.accountId,
          label: body.label,
          email: body.email,
          loginHint: body.loginHint,
          setDefault: body.setDefault,
          clientId: body.clientId,
          clientSecret: body.clientSecret,
          redirectUri: body.redirectUri,
          redirectHost: body.redirectHost,
          redirectPort: body.redirectPort,
          redirectPath: body.redirectPath,
        });
        flow.waitForCallback.catch(() => {});
        return appKit.sendJson(
          res,
          200,
          {
            ok: true,
            accountId: flow.accountId,
            label: flow.label,
            email: flow.email,
            setDefault: flow.setDefault,
            authUrl: flow.authUrl,
            redirectUri: flow.redirectUri,
            source: flow.source,
            listenerActive: flow.listenerActive,
          },
          { req }
        );
      }
      if (p === "/api/youtube/exchange-code" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const result = await youtube.completeManualOAuth({
          codeOrUrl: body.codeOrUrl || body.code,
          redirectUri: body.redirectUri,
          accountId: body.accountId,
          label: body.label,
          email: body.email,
          setDefault: body.setDefault,
        });
        return appKit.sendJson(res, 200, { ...result, youtube: youtube.getStatus(result.accountId) }, { req });
      }
      const ytPubMatch = p.match(/^\/api\/projects\/([^/]+)\/publish\/youtube$/);
      if (ytPubMatch && req.method === "POST") {
        const projectId = decodeURIComponent(ytPubMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const rev = body.revision || (proj.latestBuild && proj.latestBuild.revision);
        const buildObj = proj.builds.find((b) => b.revision === rev);
        if (!buildObj || !buildObj.hasVideo) {
          return appKit.sendJson(res, 400, { ok: false, error: "No complete rendered video.mp4 found to publish" }, { req });
        }
        const targetAcc = String(body.accountId || "").trim();
        const ytStForGate = youtube.getStatus(targetAcc);
        const effectiveAccountId = targetAcc || ytStForGate.accountId || ytStForGate.defaultAccountId || "";
        const slopGate = validateSlopChannelVisualGate({
          storyboard: proj.storyboard || {},
          meta: proj,
          accountId: effectiveAccountId,
          privacyStatus: body.privacyStatus || "unlisted",
          publishAt: body.publishAt || "",
          allowLegacy2d: Boolean(body.allowLegacy2d),
        });
        if (!slopGate.ok) {
          return appKit.sendJson(
            res,
            400,
            {
              ok: false,
              code: slopGate.code,
              error: slopGate.error,
              blockedTypes: slopGate.blockedTypes,
              blockedSceneIds: slopGate.blockedSceneIds,
            },
            { req }
          );
        }
        // Fail-closed anti-spam channel guard — NEVER bypassed by body.force
        const guardCheck = channelGuard.checkPublishAllowed({
          accountId: effectiveAccountId,
          projectId,
          privacyStatus: body.privacyStatus || "unlisted",
          publishAt: body.publishAt || "",
          replaceOriginal: Boolean(body.replaceOriginal),
          buildDir: buildObj.dir,
          meta: proj,
          storyboard: proj.storyboard || {},
          confirmSpamGuardOverride: String(body.confirmSpamGuardOverride || ""),
        });
        if (!guardCheck.ok) {
          return appKit.sendJson(
            res,
            guardCheck.statusCode || 409,
            {
              ok: false,
              code: guardCheck.code,
              error: guardCheck.error,
              nextAllowedPublishAt: guardCheck.nextAllowedPublishAt,
              retryableWindow: guardCheck.retryableWindow,
              details: guardCheck,
            },
            { req }
          );
        }
        const chaptersPath = path.join(buildObj.dir, "chapters.txt");
        const chaptersTxt = fs.existsSync(chaptersPath) ? fs.readFileSync(chaptersPath, "utf8") : "";
        const firstSceneDurationSec =
          Array.isArray(buildObj.timeline) && buildObj.timeline[0]
            ? Number(buildObj.timeline[0].durationSec || 0) || null
            : null;
        const packaging = auditYouTubePackaging({
          meta: proj,
          storyboard: proj.storyboard || {},
          chaptersTxt,
          defaultLinks: getDefaultLinks(),
          brand: getCreatorBrand(proj),
          durationSec: buildObj.durationSec || null,
          firstSceneDurationSec,
          recentTitles: getRecentProjectTitles(projectId, 5),
        });
        const buildAudit = auditBuild({
          project: proj,
          revision: buildObj.revision,
          ffmpegBin: renderer.ffmpegBin,
          skipVisualFrames: true,
          brand: getCreatorBrand(proj),
          pronunciationMap: store.getPronunciation(),
          defaultLinks: getDefaultLinks(),
          recentTitles: getRecentProjectTitles(projectId, 5),
          requireBuild: true,
        });
        if (!body.force && (packaging.failCount > 0 || !buildAudit.passed)) {
          return appKit.sendJson(
            res,
            400,
            {
              ok: false,
              error: packaging.failCount > 0
                ? "YouTube packaging gate failed: fix hard errors or pass force: true to override"
                : `Build consistency audit failed (score=${buildAudit.score}/100): fix hard errors or pass force: true to override`,
              packaging,
              audit: buildAudit,
            },
            { req }
          );
        }
        const prevAccEntry = targetAcc && proj.youtubeAccounts && proj.youtubeAccounts[targetAcc];
        const previousVideoId = String(
          (prevAccEntry && prevAccEntry.videoId) || (proj.youtube && proj.youtube.videoId) || ""
        ).trim();

        const result = await youtube.publishDraft({
          buildDir: buildObj.dir,
          meta: proj,
          storyboard: proj.storyboard || {},
          privacyStatus: body.privacyStatus || "unlisted",
          allowPublic: Boolean(body.allowPublic),
          allowLegacy2d: Boolean(body.allowLegacy2d),
          publishAt: body.publishAt || "",
          defaultLinks: getDefaultLinks(),
          accountId: targetAcc,
          projectId,
          replaceOriginal: Boolean(body.replaceOriginal),
          confirmSpamGuardOverride: String(body.confirmSpamGuardOverride || ""),
        });

        if (Boolean(body.replaceOriginal) && previousVideoId && result && result.videoId && previousVideoId !== result.videoId) {
          try {
            const delOut = await youtube.deleteVideo({
              videoId: previousVideoId,
              accountId: result.accountId || targetAcc || "",
            });
            result.replacedVideoId = previousVideoId;
            result.previousDeleted = Boolean(delOut && delOut.deleted);
            if (delOut && delOut.alreadyGone) {
              result.warnings = [...(result.warnings || []), `Prior YouTube video '${previousVideoId}' was already deleted.`];
            }
          } catch (delErr) {
            result.replacedVideoId = previousVideoId;
            result.previousDeleted = false;
            result.warnings = [
              ...(result.warnings || []),
              `Uploaded replacement '${result.videoId}' cleanly, but could not delete prior video '${previousVideoId}': ${delErr.message}`,
            ];
          }
        }

        store.updateMeta(projectId, {
          status: "published-youtube",
          youtube: result,
          youtubeAccounts: {
            ...(proj.youtubeAccounts || {}),
            [result.accountId || "primary"]: result,
          },
        });
        if (proj.viewerRequest && communityEngager && typeof communityEngager.markViewerRequestStatus === "function") {
          try {
            communityEngager.markViewerRequestStatus({
              projectId,
              commentId: proj.viewerRequest.commentId || "",
              burnerTopicId: proj.viewerRequest.burnerTopicId || "",
              status: "published",
              youtubeUrl: (result && result.url) || (result && result.videoId ? `https://youtu.be/${result.videoId}` : ""),
            });
          } catch {}
        }
        return appKit.sendJson(res, 200, result, { req });
      }
      if (ytPubMatch && req.method === "PATCH") {
        const projectId = decodeURIComponent(ytPubMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const metaPatch = {};
        for (const k of ["title", "description", "tags", "hashtags", "blogUrl", "repoUrl", "relatedVideoUrl", "links", "containsSyntheticMedia", "categoryId"]) {
          if (body[k] !== undefined) metaPatch[k] = body[k];
        }
        const updatedProj = Object.keys(metaPatch).length ? store.updateMeta(projectId, metaPatch) : proj;
        const targetAcc = String(body.accountId || "").trim();
        const perAccEntry = targetAcc && updatedProj.youtubeAccounts && updatedProj.youtubeAccounts[targetAcc];
        const videoId = String(
          body.videoId || (perAccEntry && perAccEntry.videoId) || (updatedProj.youtube && updatedProj.youtube.videoId) || ""
        ).trim();
        if (!videoId) {
          return appKit.sendJson(res, 400, { ok: false, error: "No published YouTube videoId found for project" }, { req });
        }
        const rev = body.revision || (updatedProj.latestBuild && updatedProj.latestBuild.revision);
        const buildObj = (updatedProj.builds || []).find((b) => b.revision === rev);
        if (body.rerenderThumbnail && buildObj && updatedProj.storyboard) {
          const thumbCfg = updatedProj.storyboard.thumbnail || { title: updatedProj.storyboard.title };
          const bgImageName = thumbCfg.bgImage ? path.basename(thumbCfg.bgImage) : "";
          const bgPath = bgImageName ? path.join(updatedProj.assetsDir, bgImageName) : "";
          await renderer.renderThumbnail({
            thumbnail: thumbCfg,
            bgImagePath: bgPath && fs.existsSync(bgPath) ? bgPath : "",
            outPng: path.join(buildObj.dir, "thumbnail.png"),
          });
        }
        const result = await youtube.updateVideoMetadata({
          videoId,
          buildDir: buildObj ? buildObj.dir : "",
          meta: updatedProj,
          storyboard: updatedProj.storyboard || {},
          privacyStatus: body.privacyStatus,
          allowPublic: Boolean(body.allowPublic),
          publishAt: body.publishAt || "",
          defaultLinks: getDefaultLinks(),
          accountId: targetAcc || (updatedProj.youtube && updatedProj.youtube.accountId) || "",
          uploadThumbnail: body.uploadThumbnail !== false,
          projectId,
          confirmSpamGuardOverride: String(body.confirmSpamGuardOverride || ""),
        });
        const nextYt = {
          ...(updatedProj.youtube || {}),
          videoId: result.videoId,
          accountId: result.accountId,
          accountLabel: result.accountLabel,
          channelId: result.channelId,
          channelTitle: result.channelTitle,
          privacyStatus: result.privacyStatus,
          publishAt: result.publishAt || null,
          scheduled: Boolean(result.publishAt),
          thumbnailUpdated: Boolean(result.thumbnailUpdated),
          warnings: Array.isArray(result.warnings) ? result.warnings : [],
          url: result.url,
          studioUrl: result.studioUrl,
          updatedAt: result.updatedAt,
        };
        store.updateMeta(projectId, {
          youtube: nextYt,
          youtubeAccounts: {
            ...(updatedProj.youtubeAccounts || {}),
            [result.accountId || "primary"]: nextYt,
          },
        });
        return appKit.sendJson(res, 200, result, { req });
      }

      // Daily Slop / Topic-of-the-Day Research Pipeline
      if (p === "/api/daily/config" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, config: dailyPipeline.getConfig() }, { req });
      }
      if (p === "/api/daily/config" && req.method === "PUT") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const config = dailyPipeline.updateConfig(body);
        return appKit.sendJson(res, 200, { ok: true, config }, { req });
      }
      if (p === "/api/daily/research" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const research = await dailyPipeline.researchTopic(body);
        return appKit.sendJson(res, 200, { ok: true, research }, { req });
      }
      if (p === "/api/daily/run" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const result = await dailyPipeline.triggerRun(body);
        return appKit.sendJson(res, result.dryRun ? 200 : 202, result, { req });
      }
      if (p === "/api/daily/run-longform" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const result = await dailyPipeline.triggerLongFormHub(body);
        return appKit.sendJson(res, result.dryRun ? 200 : 202, result, { req });
      }
      if (p === "/api/youtube/link-hub" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const dailyCfg = dailyPipeline.getConfig();
        const result = await linkCompanionProjects({
          store,
          youtube,
          longProjectId: body.longProjectId,
          shortProjectIds: Array.isArray(body.shortProjectIds) ? body.shortProjectIds : [],
          playlistTitle: body.playlistTitle || dailyCfg.seriesPlaylistTitle || "Weird Nature Deep Dives & Shorts",
          playlistDescription: body.playlistDescription,
          accountId: body.accountId || dailyCfg.accountId || "",
          defaultLinks: getDefaultLinks(),
        });
        return appKit.sendJson(res, 200, result, { req });
      }
      if (p === "/api/daily/ideas" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, ideas: dailyPipeline.listIdeas() }, { req });
      }
      if (p === "/api/daily/ideas" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = dailyPipeline.enqueueIdea(body);
        return appKit.sendJson(res, out && out.ok === false ? 400 : 201, out, { req });
      }
      if (p === "/api/daily/ideas/score" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const targets =
          shortsBenchmark && typeof shortsBenchmark.getActiveRules === "function"
            ? (shortsBenchmark.getActiveRules() || {}).targets || null
            : null;
        const candidates = Array.isArray(body && body.ideas) ? body.ideas : [body || {}];
        const results = candidates
          .filter((c) => c && typeof c === "object")
          .map((idea) => ({
            title: String(idea.title || idea.topicTitle || "").trim(),
            ...dailyPipeline.scoreIdeaConcept(idea, { targets }),
          }))
          .sort((a, b) => b.score - a.score);
        return appKit.sendJson(res, 200, { ok: true, results }, { req });
      }
      if (p === "/api/daily/ideas/optimize" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = dailyPipeline.rescoreAndPruneIdeas(body || {});
        return appKit.sendJson(res, 200, out, { req });
      }
      const dailyIdeaDelMatch = /^\/api\/daily\/ideas\/([^/]+)$/.exec(p);
      if (dailyIdeaDelMatch && req.method === "DELETE") {
        const out = dailyPipeline.removeIdea(decodeURIComponent(dailyIdeaDelMatch[1]));
        return appKit.sendJson(res, 200, out, { req });
      }

      // Persistent self-healing pipeline runner queue API
      if (p === "/api/pipeline/alerts" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, alerts: pipelineRunner.listAlerts() }, { req });
      }
      if (p === "/api/pipeline/runs" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, runs: pipelineRunner.listRuns() }, { req });
      }
      if (p === "/api/pipeline/runs" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = pipelineRunner.enqueueProject(body);
        return appKit.sendJson(res, out.duplicate ? 200 : 201, out, { req });
      }
      if (p === "/api/pipeline/runs/enqueue-pair" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = pipelineRunner.enqueuePair(body);
        return appKit.sendJson(res, 201, out, { req });
      }
      const prRetryMatch = /^\/api\/pipeline\/runs\/([^/]+)\/retry$/.exec(p);
      if (prRetryMatch && req.method === "POST") {
        const out = pipelineRunner.retryRun(decodeURIComponent(prRetryMatch[1]));
        return appKit.sendJson(res, 200, out, { req });
      }
      const prCancelMatch = /^\/api\/pipeline\/runs\/([^/]+)\/cancel$/.exec(p);
      if (prCancelMatch && req.method === "POST") {
        const out = pipelineRunner.cancelRun(decodeURIComponent(prCancelMatch[1]));
        return appKit.sendJson(res, 200, out, { req });
      }

      // Live Pipeline Monitor Dashboard (Omni + Local GPU Worker + Schedule + Queue)
      if (p === "/api/pipeline/dashboard" && req.method === "GET") {
        const dailyCfg = dailyPipeline.getConfig();
        const projects = store.listProjects() || [];
        const tz = dailyCfg.scheduleTimezone || "America/New_York";
        const nowMs = Date.now();

        const toLocalDateStr = (iso) => {
          const ms = Date.parse(String(iso || ""));
          if (!Number.isFinite(ms)) return "";
          try {
            const parts = {};
            for (const part of new Intl.DateTimeFormat("en-US", {
              timeZone: tz,
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
            }).formatToParts(new Date(ms))) {
              if (part.type !== "literal") parts[part.type] = part.value;
            }
            return `${parts.year}-${parts.month}-${parts.day}`;
          } catch {
            return new Date(ms).toISOString().slice(0, 10);
          }
        };

        const inferProjectEngine = (fullProj) => {
          const sb = fullProj && fullProj.storyboard;
          const scenes = sb && Array.isArray(sb.scenes) ? sb.scenes.filter((s) => s && !s.skipped) : [];
          const vis = new Set(scenes.map((s) => (s.visual && s.visual.type) || ""));
          if (vis.has("veo-video")) return "omni-video";
          if (vis.has("local-video")) return "local-video";
          if (vis.has("colab-video")) return "colab-video";
          return "layered-2d";
        };

        const occupiedDates = [];
        const scheduledVideos = [];
        const recentPublished = [];
        const buildingProjects = [];

        for (const summary of projects) {
          const full = store.getProject(summary.id) || summary;
          const yt = (full && full.youtube) || null;
          const engine = inferProjectEngine(full);
          if (yt && yt.publishAt) {
            const dStr = toLocalDateStr(yt.publishAt);
            if (dStr) occupiedDates.push(dStr);
          }
          if (yt && yt.publishAt && Date.parse(yt.publishAt) > nowMs) {
            const latestBuild = full.latestBuild || null;
            scheduledVideos.push({
              id: full.id,
              title: full.title || full.id,
              engine,
              publishAt: yt.publishAt,
              privacyStatus: yt.privacyStatus || "private",
              url: yt.url || (yt.videoId ? `https://youtu.be/${yt.videoId}` : ""),
              studioUrl: yt.studioUrl || "",
              latestRevision: latestBuild ? latestBuild.revision : null,
              auditScore: latestBuild && latestBuild.consistency ? latestBuild.consistency.score : null,
              auditGrade: latestBuild && latestBuild.consistency ? latestBuild.consistency.grade : null,
            });
          } else if (yt && yt.videoId) {
            recentPublished.push({
              id: full.id,
              title: full.title || full.id,
              engine,
              privacyStatus: yt.privacyStatus || "public",
              publishAt: yt.publishAt || null,
              uploadedAt: yt.uploadedAt || full.updatedAt || null,
              url: yt.url || `https://youtu.be/${yt.videoId}`,
            });
          } else if (engine === "omni-video" || engine === "local-video" || engine === "colab-video") {
            const sb = full.storyboard || {};
            const scenes = Array.isArray(sb.scenes) ? sb.scenes.filter((s) => s && !s.skipped) : [];
            const clips = scenes.map((sc) => {
              const srcName = sc.visual && sc.visual.src ? path.basename(String(sc.visual.src)) : "";
              const clipPath = srcName && full.assetsDir ? path.join(full.assetsDir, srcName) : "";
              let bytes = 0;
              let ready = false;
              if (clipPath && fs.existsSync(clipPath)) {
                try {
                  bytes = fs.statSync(clipPath).size;
                  ready = bytes > 1024;
                } catch {}
              }
              return { sceneId: sc.id, src: srcName, ready, bytes };
            });
            buildingProjects.push({
              id: full.id,
              title: full.title || full.id,
              engine,
              updatedAt: full.updatedAt || null,
              latestRevision: full.latestBuild ? full.latestBuild.revision : null,
              clipsReady: clips.filter((c) => c.ready).length,
              totalScenes: clips.length,
              clips,
            });
          }
        }

        scheduledVideos.sort((a, b) => Date.parse(a.publishAt) - Date.parse(b.publishAt));
        recentPublished.sort((a, b) => Date.parse(b.uploadedAt || 0) - Date.parse(a.uploadedAt || 0));
        buildingProjects.sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));

        const nextSlots = dailyCfg.schedulePublishing
          ? computeOptimalPublishSlots({
              timeZone: tz,
              omniPublishTime: dailyCfg.omniPublishTime,
              challengerPublishTime: dailyCfg.challengerPublishTime,
              occupiedDates,
            })
          : null;

        const omniStatus = veoClient && typeof veoClient.getStatus === "function"
          ? veoClient.getStatus()
          : { ok: false, configured: false };
        const localGpuStatus = localVideoClient && typeof localVideoClient.getStatus === "function"
          ? await localVideoClient.getStatus().catch((err) => ({ ok: false, error: err.message }))
          : { ok: false, configured: false };
        const rawRuns = pipelineRunner.listRuns();
        const projectMetaCache = new Map();
        const resolveProjectMeta = (pid) => {
          const cleanPid = String(pid || "").trim();
          if (!cleanPid) return { title: "", localClips: [] };
          if (projectMetaCache.has(cleanPid)) return projectMetaCache.get(cleanPid);
          const full = store.getProject(cleanPid);
          const sb = full && full.storyboard && typeof full.storyboard === "object" ? full.storyboard : null;
          const scenes = sb && Array.isArray(sb.scenes) ? sb.scenes : [];
          const localClips = scenes.filter((s) => s && !s.skipped && s.visual && s.visual.type === "local-video");
          const meta = {
            title: (full && full.title) || cleanPid,
            localClips,
            scenes,
          };
          projectMetaCache.set(cleanPid, meta);
          return meta;
        };

        const enrichedRuns = rawRuns.slice(0, 12).map((r) => {
          const meta = resolveProjectMeta(r.projectId);
          const usesLocal = r.engine === "local-video" || r.engine === "hybrid-local-paper";
          const clipPool = usesLocal
            ? meta.localClips
            : (meta.scenes || []).filter((s) => s && !s.skipped && s.visual && (s.visual.type === "veo-video" || s.visual.type === "colab-video" || s.visual.type === "local-video"));
          const totalClips = clipPool.length;
          const clipNumber = Number.isFinite(Number(r.activeClipIndex)) && totalClips > 0
            ? Math.min(totalClips, Number(r.activeClipIndex) + 1)
            : null;
          return {
            ...r,
            projectTitle: meta.title || r.projectId,
            totalClips,
            clipNumber,
          };
        });

        let remoteJob = null;
        if (localGpuStatus && localGpuStatus.activeJobId && localVideoClient && typeof localVideoClient.getRemoteJob === "function") {
          remoteJob = await localVideoClient.getRemoteJob(localGpuStatus.activeJobId).catch(() => null);
        }
        const voiceSummary = voiceClient && typeof voiceClient.listVoices === "function"
          ? await Promise.race([
              voiceClient.listVoices().then((v) => ({
                ok: true,
                cloneOk: Boolean(v && v.cloneOk),
                kokoroOk: Boolean(v && v.kokoroOk),
                clonedCount: Array.isArray(v && v.cloned) ? v.cloned.length : 0,
              })).catch(() => ({ ok: false, cloneOk: false, kokoroOk: false, clonedCount: 0 })),
              new Promise((resolve) => setTimeout(() => resolve({ ok: false, cloneOk: false, kokoroOk: false, timeout: true }), 2000)),
            ])
          : { ok: false, cloneOk: false, kokoroOk: false };

        const activeJobs = [
          ...listTrackedJobs(localVideoJobs),
          ...listTrackedJobs(veoJobs),
          ...listTrackedJobs(colabJobs),
        ]
          .sort((a, b) => Date.parse(b.updatedAt || b.createdAt || 0) - Date.parse(a.updatedAt || a.createdAt || 0))
          .slice(0, 12);

        if (remoteJob) {
          let owner = null;
          const exactRun = rawRuns.find((r) => r && r.activeRemoteJobId === remoteJob.id);
          const fallbackRun =
            exactRun ||
            rawRuns.find(
              (r) =>
                r &&
                r.stage === "rendering_clips" &&
                (r.engine === "local-video" || r.engine === "hybrid-local-paper")
            );
          if (fallbackRun) {
            const meta = resolveProjectMeta(fallbackRun.projectId);
            const clipFile = String(fallbackRun.activeRemoteClipFile || fallbackRun.activeClipFile || "").trim();
            const totalClips = meta.localClips.length;
            const clipIdxByFile = clipFile
              ? meta.localClips.findIndex((s) => path.basename(String((s.visual && s.visual.src) || `${s.id}.mp4`)) === clipFile)
              : -1;
            const zeroIdx =
              clipIdxByFile >= 0
                ? clipIdxByFile
                : Number.isFinite(Number(fallbackRun.activeClipIndex))
                  ? Number(fallbackRun.activeClipIndex)
                  : -1;
            const matchedScene = zeroIdx >= 0 && zeroIdx < meta.localClips.length ? meta.localClips[zeroIdx] : null;
            owner = {
              projectId: fallbackRun.projectId,
              projectTitle: meta.title || fallbackRun.projectId,
              clipFile,
              clipIndex: zeroIdx >= 0 && totalClips > 0 ? Math.min(totalClips, zeroIdx + 1) : null,
              totalClips,
              sceneId: matchedScene ? matchedScene.id : "",
            };
          }
          if (!owner) {
            const trackedLocal = activeJobs.find(
              (j) =>
                j &&
                j.kind === "local-video" &&
                j.projectId &&
                ["queued", "running", "cooling", "upscaling", "encoding", "loading"].includes(j.status)
            );
            if (trackedLocal) {
              const meta = resolveProjectMeta(trackedLocal.projectId);
              owner = {
                projectId: trackedLocal.projectId,
                projectTitle: meta.title || trackedLocal.projectId,
                clipFile: "",
                clipIndex: null,
                totalClips: meta.localClips.length,
                sceneId: "",
              };
            }
          }
          if (!owner && remoteJob.prompt) {
            const targetPrompt = String(remoteJob.prompt).trim();
            for (const summary of projects.slice(0, 20)) {
              const meta = resolveProjectMeta(summary.id);
              const idx = meta.localClips.findIndex(
                (s) => s.visual && String(s.visual.prompt || "").trim() === targetPrompt
              );
              if (idx >= 0) {
                const sc = meta.localClips[idx];
                owner = {
                  projectId: summary.id,
                  projectTitle: meta.title || summary.id,
                  clipFile: path.basename(String((sc.visual && sc.visual.src) || `${sc.id}.mp4`)),
                  clipIndex: idx + 1,
                  totalClips: meta.localClips.length,
                  sceneId: sc.id || "",
                };
                break;
              }
            }
          }
          if (owner) {
            remoteJob = { ...remoteJob, ...owner };
          }
        }

        if (remoteJob && !activeJobs.some((j) => j.status === "running" && j.kind === "local-video")) {
          activeJobs.unshift({
            id: remoteJob.id,
            kind: "local-video",
            projectId: remoteJob.projectId || "",
            projectTitle: remoteJob.projectTitle || "",
            clipFile: remoteJob.clipFile || "",
            clipIndex: remoteJob.clipIndex || null,
            totalClips: remoteJob.totalClips || 0,
            status: remoteJob.status,
            engine: remoteJob.engine || "ltx-i2v",
            progressPct: remoteJob.progressPct,
            chunkIndex: remoteJob.chunkIndex,
            totalChunks: remoteJob.totalChunks,
            step: remoteJob.step,
            totalSteps: remoteJob.totalSteps,
            message: remoteJob.message || "",
            width: remoteJob.width,
            height: remoteJob.height,
            superRes: remoteJob.superRes,
            createdAt: remoteJob.createdAt ? new Date(remoteJob.createdAt * 1000).toISOString() : null,
            updatedAt: remoteJob.updatedAt ? new Date(remoteJob.updatedAt * 1000).toISOString() : null,
            logs: remoteJob.message ? [remoteJob.message] : [],
            error: remoteJob.error || null,
            isRemoteOnly: true,
          });
        }

        const fb = communityEngager && typeof communityEngager.getViewerFeedback === "function"
          ? communityEngager.getViewerFeedback()
          : { topicRequests: [] };

        const studioRelatedLinkChecklist = [];
        for (const summary of projects) {
          const full = store.getProject(summary.id) || summary;
          if (full && full.studioRelatedVideoPending && full.youtube && full.youtube.videoId) {
            const sVid = String(full.youtube.videoId).trim();
            const target = full.studioRelatedVideoTarget || null;
            studioRelatedLinkChecklist.push({
              shortProjectId: full.id,
              shortVideoId: sVid,
              shortTitle: full.title || full.id,
              hubProjectId: full.hubProjectId || "",
              studioEditUrl: `https://studio.youtube.com/video/${sVid}/edit`,
              targetLongVideoId: target ? target.videoId : "",
              targetLongTitle: target ? target.title : "",
              targetLongUrl: target ? target.url : full.relatedVideoUrl || "",
            });
          }
        }

        let sharedLibSummary = { ok: false, blinkAvailable: false, counts: { celSheets: 0, blinkRigs: 0, studioRigs: 0, backdrops: 0, props: 0, total: 0 } };
        try {
          const lib = listShared2dLibrary({ blinkAssetsDir, basePath });
          sharedLibSummary = {
            ok: true,
            blinkAvailable: Boolean(lib.blinkAvailable),
            counts: lib.counts,
          };
        } catch {}

        return appKit.sendJson(
          res,
          200,
          {
            ok: true,
            generatedAt: new Date().toISOString(),
            schedule: {
              enabled: Boolean(dailyCfg.enabled),
              formats: dailyCfg.formats,
              cooldownUntil: dailyCfg.cooldownUntil || "",
              experimentalEnginesEnabled: Boolean(dailyCfg.experimentalEnginesEnabled),
              sharedAssetLibrarySync: dailyCfg.sharedAssetLibrarySync !== false,
              shortVisualEngine: dailyCfg.shortVisualEngine,
              omniResolution: dailyCfg.omniResolution,
              challengerVisualEngine: dailyCfg.challengerVisualEngine,
              schedulePublishing: Boolean(dailyCfg.schedulePublishing),
              scheduleTimezone: tz,
              omniPublishTime: dailyCfg.omniPublishTime,
              challengerPublishTime: dailyCfg.challengerPublishTime,
              pairedTrainingLoop: Boolean(dailyCfg.pairedTrainingLoop),
              publishChallenger: Boolean(dailyCfg.publishChallenger),
              longForm: {
                enabled: Boolean(dailyCfg.longFormEnabled),
                days: dailyCfg.longFormDays || ["wed", "sat"],
                targetMinSec: dailyCfg.longFormTargetMinSec || 540,
                targetMaxSec: dailyCfg.longFormTargetMaxSec || 660,
                publishTime: dailyCfg.longFormPublishTime || "14:00",
                privacyStatus: dailyCfg.longFormPrivacyStatus || "unlisted",
                visualEngine: dailyCfg.longFormVisualEngine || "layered-2d",
                seriesPlaylistTitle: dailyCfg.seriesPlaylistTitle || "Weird Nature Deep Dives & Shorts",
                activeHubProjectId: dailyCfg.activeHubProjectId || "",
              },
              nextSlots,
              occupiedDates: Array.from(new Set(occupiedDates)).sort(),
              burnerEnabled: Boolean(tokenBurner.getConfig().enabled),
              timerSchedule: "06:00 local (daily)",
            },
            animation2d: {
              primaryEngine: dailyCfg.shortVisualEngine || "layered-2d",
              celSheetCount: sharedLibSummary.counts.celSheets,
              blinkRigCount: sharedLibSummary.counts.blinkRigs,
              studioRigCount: sharedLibSummary.counts.studioRigs,
              backdropCount: sharedLibSummary.counts.backdrops,
              propCount: sharedLibSummary.counts.props,
              totalAssets: sharedLibSummary.counts.total,
              blinkAvailable: sharedLibSummary.blinkAvailable,
              sharedAssetLibrarySync: dailyCfg.sharedAssetLibrarySync !== false,
              experimentalEnginesEnabled: Boolean(dailyCfg.experimentalEnginesEnabled),
            },
            studioRelatedLinkChecklist,
            engines: {
              omni: {
                ...omniStatus,
                experimental: true,
                enabledInDaily: Boolean(dailyCfg.experimentalEnginesEnabled && dailyCfg.shortVisualEngine === "omni-video"),
              },
              localGpu: {
                ...localGpuStatus,
                remoteJob,
                experimental: true,
                enabledInDaily: Boolean(
                  dailyCfg.experimentalEnginesEnabled &&
                    (dailyCfg.shortVisualEngine === "local-video" || dailyCfg.shortVisualEngine === "hybrid-local-paper")
                ),
              },
              voice: voiceSummary,
            },
            activeJobs,
            scheduledVideos,
            buildingProjects: buildingProjects.slice(0, 6),
            recentPublished: recentPublished.slice(0, 8),
            ideas: dailyPipeline.listIdeas(),
            viewerRequests: Array.isArray(fb && fb.topicRequests) ? fb.topicRequests.slice(0, 10) : [],
            dailyHistory: Array.isArray(dailyCfg.history) ? dailyCfg.history.slice(0, 8) : [],
            pipelineRuns: enrichedRuns,
            alerts: pipelineRunner.listAlerts().slice(0, 15),
            cadence:
              pipelineRunner && typeof pipelineRunner.getCadenceStatus === "function"
                ? pipelineRunner.getCadenceStatus()
                : null,
          },
          { req }
        );
      }

      // Ongoing Shared-Tank Aquarium Dad-Joke Comedy Series ("Tank Comedy Night")
      if (p === "/api/series/aquarium" && req.method === "GET") {
        const state = aquariumSeries.loadSeriesState(aquariumSeriesDir);
        const assets = aquariumSeries.inspectSeriesAssets(path.join(aquariumSeriesDir, "assets"));
        const usedSet = new Set(state.usedJokeIds || []);
        const unusedJokeCount = aquariumSeries.DAD_JOKE_BANK.filter((j) => !usedSet.has(j.id)).length;
        return appKit.sendJson(
          res,
          200,
          {
            ok: true,
            series: {
              id: aquariumSeries.AQUARIUM_SERIES_ID,
              name: aquariumSeries.AQUARIUM_SERIES_NAME,
              humorPolicy: aquariumSeries.AQUARIUM_HUMOR_POLICY,
              sharedTank: true,
              plates: aquariumSeries.AQUARIUM_TANK_PLATES,
              cast: Object.values(aquariumSeries.AQUARIUM_CAST),
              totalJokesInBank: aquariumSeries.DAD_JOKE_BANK.length,
              unusedJokeCount,
            },
            assets,
            state,
          },
          { req }
        );
      }
      if (p === "/api/series/aquarium/episodes" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const result = aquariumSeries.scaffoldAquariumEpisode({
          store,
          seriesDir: aquariumSeriesDir,
          episodeNumber: body.episodeNumber || body.ep || null,
          projectId: body.projectId || body.id || "",
          title: body.title || "",
          format: body.format || "9:16",
          voice: body.voice || (body.voiceId ? { voiceId: body.voiceId, mode: body.voiceMode || "cloned" } : {}),
          sketches: Array.isArray(body.sketches) ? body.sketches : null,
          sketchCount: body.sketchCount || 4,
          brand: getCreatorBrand(),
          defaultLinks: getDefaultLinks(),
        });
        return appKit.sendJson(res, 201, result, { req });
      }

      // Ongoing Paper-Cut Animal Arena ("versus" showdown series)
      if (p === "/api/series/versus" && req.method === "GET") {
        const state = versusSeries.loadSeriesState(versusSeriesDir);
        const assets = versusSeries.inspectSeriesAssets(path.join(versusSeriesDir, "assets"));
        return appKit.sendJson(
          res,
          200,
          {
            ok: true,
            series: {
              id: versusSeries.VERSUS_SERIES_ID,
              name: versusSeries.VERSUS_SERIES_NAME,
              matchups: versusSeries.MATCHUP_BANK.map((m) => ({
                id: m.id,
                title: m.title,
                subtitle: m.subtitle,
                ready: m.scenes.length > 0,
              })),
            },
            assets,
            state,
          },
          { req }
        );
      }
      if (p === "/api/series/versus/episodes" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const result = versusSeries.scaffoldVersusEpisode({
          store,
          seriesDir: versusSeriesDir,
          matchupId: body.matchupId || "mantis-vs-crab",
          episodeNumber: body.episodeNumber || body.ep || null,
          projectId: body.projectId || body.id || "",
          voice: body.voice || (body.voiceId ? { voiceId: body.voiceId, mode: body.voiceMode || "cloned" } : {}),
        });
        return appKit.sendJson(res, 201, result, { req });
      }

      // Ongoing Normalized Cel-Sheet YouTube Shorts Series ("Blink Cel Shorts")
      if (p === "/api/series/cel" && req.method === "GET") {
        const state = celSeries.loadSeriesState(celSeriesDir);
        const readiness = celSeries.inspectCelSeriesReadiness({
          celRoot: celSeries.DEFAULT_CEL_ROOT,
          blinkAssetsDir,
          seriesDir: celSeriesDir,
        });
        return appKit.sendJson(
          res,
          200,
          {
            ok: true,
            series: {
              id: celSeries.CEL_SERIES_ID,
              name: celSeries.CEL_SERIES_NAME,
              premises: celSeries.PREMISE_BANK.map((pr) => ({
                id: pr.id,
                title: pr.title,
                subtitle: pr.subtitle,
                cast: pr.cast,
                beatCount: pr.beats.length,
              })),
            },
            readiness,
            state,
          },
          { req }
        );
      }
      if (p === "/api/series/cel/episodes" && req.method === "POST") {
        const body = await appKit.readJsonBody(req, 512 * 1024).catch(() => ({}));
        const result = celSeries.scaffoldCelSeriesEpisode({
          store,
          seriesDir: celSeriesDir,
          premiseId: body.premiseId || "",
          customBeats: Array.isArray(body.beats) ? body.beats : null,
          episodeNumber: body.episodeNumber || body.ep || null,
          projectId: body.projectId || body.id || "",
          title: body.title || "",
          format: body.format || "9:16",
          cast: Array.isArray(body.cast) ? body.cast : null,
          voice: body.voice || (body.voiceId ? { voiceId: body.voiceId, mode: body.voiceMode || "baseline" } : {}),
          blinkAssetsDir,
        });
        return appKit.sendJson(res, 201, result, { req });
      }
      const celRerollMatch = p.match(/^\/api\/series\/cel\/episodes\/([^/]+)\/reroll-beat$/);
      if (celRerollMatch && req.method === "POST") {
        const projectId = decodeURIComponent(celRerollMatch[1]);
        const body = await appKit.readJsonBody(req, 256 * 1024).catch(() => ({}));
        const result = celSeries.rerollCelSeriesBeat({
          store,
          projectId,
          sceneId: body.sceneId || "",
          beatPatch: body.beatPatch || body.patch || {},
          blinkAssetsDir,
        });
        return appKit.sendJson(res, 200, result, { req });
      }

      // Isolated Repeatable High-Performer Shorts Benchmark & Rule Extraction
      if (p === "/api/benchmark/status" && req.method === "GET") {
        return appKit.sendJson(res, 200, shortsBenchmark.getStatus(), { req });
      }
      if (p === "/api/benchmark/breakouts" && req.method === "GET") {
        const limit = Number(urlObj.searchParams.get("limit") || 10) || 10;
        const accountId = String(urlObj.searchParams.get("accountId") || "").trim();
        const includeAnalytics = String(urlObj.searchParams.get("includeAnalytics") || "true").toLowerCase() !== "false";
        let analyticsByVideoId = null;
        if (includeAnalytics && youtube && typeof youtube.fetchChannelAnalytics === "function") {
          try {
            const analyticsRes = await youtube.fetchChannelAnalytics({ accountId });
            if (analyticsRes && analyticsRes.ok && Array.isArray(analyticsRes.rows)) {
              analyticsByVideoId = {};
              for (const row of analyticsRes.rows) {
                if (row && row.video) analyticsByVideoId[row.video] = row;
              }
            }
          } catch {}
        }
        const brief = shortsBenchmark.getBreakoutBrief({ limit, analyticsByVideoId });
        return appKit.sendJson(res, 200, brief, { req });
      }
      if (p === "/api/benchmark/config" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, config: shortsBenchmark.getConfig() }, { req });
      }
      if (p === "/api/benchmark/config" && req.method === "PUT") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const config = shortsBenchmark.updateConfig(body);
        return appKit.sendJson(res, 200, { ok: true, config }, { req });
      }
      if (p === "/api/benchmark/run" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = await shortsBenchmark.runBenchmark(body);
        return appKit.sendJson(res, 200, out, { req });
      }
      if (p === "/api/benchmark/report" && req.method === "GET") {
        const report = shortsBenchmark.getLatestReport();
        return appKit.sendJson(res, 200, { ok: true, report }, { req });
      }
      if (p === "/api/benchmark/runs" && req.method === "GET") {
        const limit = Number((url.searchParams && url.searchParams.get("limit")) || 20) || 20;
        return appKit.sendJson(res, 200, { ok: true, runs: shortsBenchmark.listRuns(limit) }, { req });
      }
      if (p === "/api/benchmark/rules" && req.method === "GET") {
        const rules = shortsBenchmark.getActiveRules();
        const directives = shortsBenchmark.formatPromptDirectives();
        return appKit.sendJson(res, 200, { ok: true, rules, directives }, { req });
      }
      if (p === "/api/benchmark/refresh-rules" && req.method === "POST") {
        const rules = shortsBenchmark.refreshRulesFromRuns();
        const directives = shortsBenchmark.formatPromptDirectives();
        return appKit.sendJson(res, 200, { ok: true, rules, directives }, { req });
      }
      if (p === "/api/benchmark/critique" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = shortsBenchmark.recordVisionCritique(body);
        return appKit.sendJson(res, 200, out, { req });
      }
      if (p === "/api/benchmark/duels" && req.method === "GET") {
        const limit = Number((urlObj.searchParams && urlObj.searchParams.get("limit")) || 20) || 20;
        return appKit.sendJson(res, 200, { ok: true, duels: shortsBenchmark.listDuels(limit) }, { req });
      }
      if (p === "/api/benchmark/duel" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = await shortsBenchmark.runPairedDuel(body);
        return appKit.sendJson(res, 200, out, { req });
      }
      const duelSheetMatch = p.match(/^\/api\/benchmark\/duels\/([^/]+)\/compare-sheet\.png$/);
      if (duelSheetMatch && req.method === "GET") {
        const duelId = sanitizeId(decodeURIComponent(duelSheetMatch[1]), "duelId");
        const sheetPath = path.join(shortsBenchmark.duelsDir, duelId, "duel-compare-sheet.png");
        if (!fs.existsSync(sheetPath)) {
          return appKit.sendJson(res, 404, { ok: false, error: "Duel comparison sheet not found" }, { req });
        }
        res.writeHead(200, { "Content-Type": "image/png" });
        return fs.createReadStream(sheetPath).pipe(res);
      }
      const duelVerdictMatch = p.match(/^\/api\/benchmark\/duels\/([^/]+)\/verdict$/);
      if (duelVerdictMatch && req.method === "POST") {
        const duelId = sanitizeId(decodeURIComponent(duelVerdictMatch[1]), "duelId");
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = shortsBenchmark.recordDuelVerdict({ ...body, duelId });
        return appKit.sendJson(res, 200, out, { req });
      }
      if (p === "/api/benchmark/compare-sheet.png" && req.method === "GET") {
        const rep = shortsBenchmark.getLatestReport();
        const sheetPath = rep && rep.compareSheetPath;
        if (!sheetPath || !fs.existsSync(sheetPath)) {
          return appKit.sendJson(res, 404, { error: "Comparison sheet not found yet" }, { req });
        }
        res.writeHead(200, { "Content-Type": "image/png" });
        return fs.createReadStream(sheetPath).pipe(res);
      }
      if (p === "/api/benchmark/graph" && req.method === "GET") {
        const graph = shortsBenchmark.getLearningGraph();
        return appKit.sendJson(res, 200, {
          ok: true,
          graph,
          learningDashboardPath: fs.existsSync(shortsBenchmark.learningDashboardPath) ? shortsBenchmark.learningDashboardPath : null,
        }, { req });
      }
      if (p === "/api/benchmark/graph/rebuild" && req.method === "POST") {
        const out = await shortsBenchmark.rebuildLearningGraph();
        return appKit.sendJson(res, 200, out, { req });
      }
      if (p === "/api/benchmark/learning-dashboard.png" && req.method === "GET") {
        const dashPath = shortsBenchmark.learningDashboardPath;
        if (!dashPath || !fs.existsSync(dashPath)) {
          return appKit.sendJson(res, 404, { error: "Learning dashboard PNG not built yet" }, { req });
        }
        res.writeHead(200, { "Content-Type": "image/png" });
        return fs.createReadStream(dashPath).pipe(res);
      }

      // Active-YouTuber Community Engagement Engine
      if (p === "/api/engage/status" && req.method === "GET") {
        return appKit.sendJson(res, 200, communityEngager.getStatus(), { req });
      }
      if (p === "/api/engage/config" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, config: communityEngager.getConfig() }, { req });
      }
      if (p === "/api/engage/config" && req.method === "PUT") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const config = communityEngager.updateConfig(body);
        return appKit.sendJson(res, 200, { ok: true, config }, { req });
      }
      if (p === "/api/engage/history" && req.method === "GET") {
        const limit = Number(urlObj.searchParams.get("limit") || 30) || 30;
        return appKit.sendJson(res, 200, { ok: true, history: communityEngager.getHistory(limit) }, { req });
      }
      if (p === "/api/engage/preview" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const report = body.report || shortsBenchmark.getLatestReport();
        const out = await communityEngager.engageFromBenchmark({
          report,
          limit: body.limit,
          dryRun: true,
          accountId: body.accountId || "",
        });
        return appKit.sendJson(res, 200, out, { req });
      }
      if (p === "/api/engage/run" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const report = body.report || shortsBenchmark.getLatestReport();
        const out = await communityEngager.engageFromBenchmark({
          report,
          limit: body.limit,
          dryRun: Boolean(body.dryRun),
          accountId: body.accountId || "",
        });
        return appKit.sendJson(res, 200, out, { req });
      }
      if (p === "/api/engage/reply-own" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = await communityEngager.replyToOwnComments({
          store,
          limit: body.limit,
          dryRun: Boolean(body.dryRun),
          accountId: body.accountId || "",
          enqueueTopicFn: (topic) => dailyPipeline.enqueueIdea(topic),
        });
        return appKit.sendJson(res, 200, out, { req });
      }
      if (p === "/api/engage/handle-comment" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = await communityEngager.handleIncomingComment({
          commentId: body.commentId || body.id || "",
          videoId: body.videoId || "",
          videoTitle: body.videoTitle || "",
          author: body.author || "",
          authorChannelId: body.authorChannelId || "",
          text: body.text || "",
          accountId: body.accountId || "",
          dryRun: Boolean(body.dryRun),
          enqueueTopicFn: (topic) => dailyPipeline.enqueueIdea(topic),
        });
        return appKit.sendJson(res, out && out.ok === false ? 400 : 200, out, { req });
      }
      if (p === "/api/engage/viewer-feedback" && req.method === "GET") {
        return appKit.sendJson(res, 200, communityEngager.getViewerFeedback(), { req });
      }

      // GitHub Repo -> YouTube Video & Changelog Pipeline
      if (p === "/api/github/config" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, config: githubPipeline.getConfig() }, { req });
      }
      if (p === "/api/github/config" && req.method === "PUT") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const config = githubPipeline.updateConfig(body);
        return appKit.sendJson(res, 200, { ok: true, config }, { req });
      }
      if (p === "/api/github/inspect" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const result = await githubPipeline.triggerRun({ ...body, dryRun: true });
        return appKit.sendJson(res, 200, result, { req });
      }
      if (p === "/api/github/run" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const result = await githubPipeline.triggerRun(body);
        return appKit.sendJson(res, result.dryRun ? 200 : 202, result, { req });
      }
      if (p === "/api/github/watchlist" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const config = githubPipeline.addWatchRepo(body);
        return appKit.sendJson(res, 200, { ok: true, config }, { req });
      }
      if (p === "/api/github/watchlist" && req.method === "DELETE") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const slug = String(urlObj.searchParams.get("slug") || body.slug || body.repo || "").trim();
        if (!slug) {
          return appKit.sendJson(res, 400, { ok: false, error: "slug is required" }, { req });
        }
        const config = githubPipeline.removeWatchRepo(slug);
        return appKit.sendJson(res, 200, { ok: true, config }, { req });
      }
      if (p === "/api/github/watchlist/check" && req.method === "POST") {
        const updates = await githubPipeline.checkWatchlistUpdates();
        return appKit.sendJson(res, 200, updates, { req });
      }

      // Colab GPU Burst Render Integration
      if (p === "/api/colab/status" && req.method === "GET") {
        const status = await colabClient.getStatus();
        const jobs = listTrackedJobs(colabJobs);
        const activeJob = jobs.find((j) => j.status === "running") || null;
        return appKit.sendJson(res, 200, { ...status, activeJob }, { req });
      }
      if (p === "/api/colab/jobs" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, jobs: listTrackedJobs(colabJobs) }, { req });
      }
      const colabJobMatch = p.match(/^\/api\/colab\/jobs\/([^/]+)$/);
      if (colabJobMatch && req.method === "GET") {
        const job = colabJobs.get(decodeURIComponent(colabJobMatch[1]));
        if (!job) return appKit.sendJson(res, 404, { ok: false, error: "Colab job not found" }, { req });
        return appKit.sendJson(res, 200, { ok: true, job: serializeJob(job) }, { req });
      }
      if (p === "/api/colab/connect" && req.method === "POST") {
        const auth = await colabClient.startAuth();
        return appKit.sendJson(res, 200, auth, { req });
      }
      if (p === "/api/colab/exchange-code" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = await colabClient.completeAuth(body.codeOrUrl || body.code);
        const status = await colabClient.getStatus().catch(() => null);
        return appKit.sendJson(res, 200, { ...out, ...(status ? { colab: status } : {}) }, { req });
      }
      if (p === "/api/colab/stop" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        await colabClient.stopSession(body.sessionName || undefined, { all: Boolean(body.all) });
        const status = await colabClient.getStatus().catch(() => null);
        return appKit.sendJson(res, 200, { ok: true, ...(status ? { colab: status } : {}) }, { req });
      }
      const colabRenderMatch = p.match(/^\/api\/projects\/([^/]+)\/colab\/render$/);
      if (colabRenderMatch && req.method === "POST") {
        const projectId = decodeURIComponent(colabRenderMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const sb = proj.storyboard || {};
        const scenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter((sc) => sc && !sc.skipped);
        const filterSet = Array.isArray(body.sceneIds) && body.sceneIds.length ? new Set(body.sceneIds.map(String)) : null;
        const colabScenes = scenes.filter(
          (sc) => sc.visual && sc.visual.type === "colab-video" && (!filterSet || filterSet.has(sc.id))
        );
        if (!colabScenes.length) {
          return appKit.sendJson(res, 400, { ok: false, error: "Project has no active colab-video scenes to render" }, { req });
        }
        const isPortrait = sb.format === "9:16";
        const isFinal = body.quality === "final";
        const width = isPortrait ? (isFinal ? 1080 : 720) : (isFinal ? 1920 : 1280);
        const height = isPortrait ? (isFinal ? 1920 : 1280) : (isFinal ? 1080 : 720);
        const fps = Number(sb.fps) || 30;
        const clips = colabScenes.map((sc) => {
          const v = sc.visual || {};
          const cleanNar = String(sc.narration || "").replace(/\[[^\]]+\]/g, " ").trim();
          const words = cleanNar ? cleanNar.split(/\s+/).filter(Boolean).length : 0;
          const estDur = Math.max(3.5, Math.min(8.5, words / 2.45 + (Number(sc.pauseAfterSec) || 0.25)));
          const outputFile = path.basename(String(v.src || `${sc.id}.mp4`));
          return {
            id: sc.id,
            keyframe: v.keyframe || v.image || "",
            prompt: v.prompt || `${v.title || sc.chapter || sc.id}: smooth natural cinematic movement, cohesive lighting`,
            negativePrompt: v.negativePrompt,
            durationSec: Number(v.durationSec) || estDur,
            width,
            height,
            fps,
            seed: sc.seed,
            steps: v.steps,
            guidanceScale: v.guidanceScale,
            outputFile,
          };
        });
        const gpu = body.gpu || (colabScenes[0].visual && colabScenes[0].visual.gpu) || "H100";
        const engine = body.engine || (colabScenes[0].visual && colabScenes[0].visual.engine) || "ltx2-i2v";

        if (body.async === true) {
          const job = createTrackedJob(colabJobs, {
            kind: "colab",
            projectId: proj.id,
            gpu,
            engine,
          });
          pushJobLog(job, `Started Colab GPU job (${gpu} · ${engine}) for ${clips.length} scene(s)…`);
          (async () => {
            try {
              const result = await colabClient.renderBatch({
                assetsDir: proj.assetsDir,
                clips,
                gpu,
                engine,
                sessionName: body.sessionName || undefined,
                keepSession: Boolean(body.keepSession),
                force: Boolean(body.force),
                onProgress: (ev) => {
                  const line = formatProgressLine(ev);
                  pushJobLog(job, line);
                  broadcastSse("colab-progress", { jobId: job.id, projectId: proj.id, ...ev });
                },
              });
              job.status = "done";
              job.result = { projectId: proj.id, ...result };
              pushJobLog(
                job,
                result.skipped
                  ? `All ${result.cachedCount} Colab clip(s) already cached.`
                  : `Rendered ${result.renderedCount} Colab clip(s) on ${result.gpu} (${result.engine}).`
              );
              broadcastSse("colab-progress", {
                jobId: job.id,
                projectId: proj.id,
                stage: "finished",
                gpu: result.gpu,
                engine: result.engine,
                skipped: Boolean(result.skipped),
                renderedCount: result.renderedCount,
                cachedCount: result.cachedCount,
              });
            } catch (err) {
              const msg = err && err.message ? err.message : String(err);
              job.status = "failed";
              job.error = msg;
              pushJobLog(job, `Error: ${msg}`);
              broadcastSse("colab-progress", {
                jobId: job.id,
                projectId: proj.id,
                stage: "error",
                error: msg,
              });
            }
          })();
          return appKit.sendJson(res, 202, { ok: true, async: true, jobId: job.id, job: serializeJob(job) }, { req });
        }

        const result = await colabClient.renderBatch({
          assetsDir: proj.assetsDir,
          clips,
          gpu,
          engine,
          sessionName: body.sessionName || undefined,
          keepSession: Boolean(body.keepSession),
          force: Boolean(body.force),
          onProgress: (ev) => broadcastSse("colab-progress", { projectId: proj.id, ...ev }),
        });
        broadcastSse("colab-progress", { projectId: proj.id, stage: "finished", renderedCount: result.renderedCount });
        return appKit.sendJson(res, 200, { projectId: proj.id, ...result }, { req });
      }

      // Google Veo 3.1 / Flow Integration
      if (p === "/api/veo/status" && req.method === "GET") {
        const jobs = listTrackedJobs(veoJobs);
        const activeJob = jobs.find((j) => j.status === "running") || null;
        return appKit.sendJson(res, 200, { ...veoClient.getStatus(), activeJob }, { req });
      }
      if (p === "/api/veo/config" && req.method === "PUT") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const status = veoClient.saveConfig({
          apiKey: body.apiKey,
          defaultModel: body.defaultModel,
          monthlyBudgetUsd: body.monthlyBudgetUsd,
          clearKey: Boolean(body.clearKey),
        });
        return appKit.sendJson(res, 200, status, { req });
      }
      if (p === "/api/veo/jobs" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, jobs: listTrackedJobs(veoJobs) }, { req });
      }
      const veoJobMatch = p.match(/^\/api\/veo\/jobs\/([^/]+)$/);
      if (veoJobMatch && req.method === "GET") {
        const job = veoJobs.get(decodeURIComponent(veoJobMatch[1]));
        if (!job) return appKit.sendJson(res, 404, { ok: false, error: "Veo job not found" }, { req });
        return appKit.sendJson(res, 200, { ok: true, job: serializeJob(job) }, { req });
      }
      const veoRenderMatch = p.match(/^\/api\/projects\/([^/]+)\/veo\/render$/);
      if (veoRenderMatch && req.method === "POST") {
        const projectId = decodeURIComponent(veoRenderMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const sb = proj.storyboard || {};
        const scenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter((sc) => sc && !sc.skipped);
        const filterSet = Array.isArray(body.sceneIds) && body.sceneIds.length ? new Set(body.sceneIds.map(String)) : null;
        const veoScenes = scenes.filter((sc) => {
          if (filterSet && !filterSet.has(sc.id)) return false;
          const v = sc.visual || {};
          return (
            v.type === "colab-video" ||
            v.type === "veo-video" ||
            v.type === "video-clip" ||
            Boolean(v.prompt || v.keyframe)
          );
        });
        if (!veoScenes.length) {
          return appKit.sendJson(res, 400, { ok: false, error: "Project has no active video/prompt scenes for Veo" }, { req });
        }
        const aspectRatio = sb.format === "9:16" ? "9:16" : "16:9";
        const resolution = body.resolution === "1080p" ? "1080p" : "720p";
        const model = body.model || veoClient.getStatus().defaultModel;
        const clips = veoScenes.map((sc) => {
          const v = sc.visual || {};
          const cleanNar = String(sc.narration || "").replace(/\[[^\]]+\]/g, " ").trim();
          const words = cleanNar ? cleanNar.split(/\s+/).filter(Boolean).length : 0;
          const estDur = Math.max(4, Math.min(8, words / 2.45 + (Number(sc.pauseAfterSec) || 0.25)));
          const outputFile = path.basename(String(v.src || `${sc.id}.mp4`));
          return {
            id: sc.id,
            keyframe: v.keyframe || v.image || "",
            prompt: v.prompt || `${v.title || sc.chapter || sc.id}: smooth natural cinematic movement, realistic dialogue and room tone`,
            durationSec: Number(v.durationSec) || estDur,
            outputFile,
          };
        });

        if (body.async === true) {
          const status = veoClient.getStatus();
          const hasPending = clips.some((c) => {
            const pOut = path.join(proj.assetsDir, c.outputFile);
            return body.force || !fs.existsSync(pOut) || fs.statSync(pOut).size <= 1024;
          });
          if (hasPending && !status.configured) {
            return appKit.sendJson(
              res,
              400,
              {
                ok: false,
                error: "Gemini API key not configured. Paste a Gemini API key in Veo 3.1 / Flow or upload clips from labs.google/flow.",
              },
              { req }
            );
          }
          const job = createTrackedJob(veoJobs, {
            kind: "veo",
            projectId: proj.id,
            model,
            resolution,
          });
          pushJobLog(job, `Started Veo 3.1 batch (${model} · ${resolution}) for ${clips.length} scene(s)…`);
          (async () => {
            try {
              const result = await veoClient.renderBatch({
                assetsDir: proj.assetsDir,
                clips,
                model,
                aspectRatio,
                resolution,
                force: Boolean(body.force),
                concurrency: body.concurrency,
                onProgress: (ev) => {
                  const line = formatProgressLine(ev);
                  pushJobLog(job, line);
                  broadcastSse("veo-progress", { jobId: job.id, projectId: proj.id, ...ev });
                },
              });
              job.status = "done";
              job.result = { projectId: proj.id, ...result };
              pushJobLog(
                job,
                result.skipped
                  ? `All ${result.cachedCount} Veo clip(s) already cached.`
                  : `Rendered ${result.renderedCount} Veo clip(s) via ${result.model}.`
              );
              broadcastSse("veo-progress", {
                jobId: job.id,
                projectId: proj.id,
                stage: "finished",
                model: result.model,
                skipped: Boolean(result.skipped),
                renderedCount: result.renderedCount,
                cachedCount: result.cachedCount,
              });
            } catch (err) {
              const msg = err && err.message ? err.message : String(err);
              job.status = "failed";
              job.error = msg;
              pushJobLog(job, `Error: ${msg}`);
              broadcastSse("veo-progress", {
                jobId: job.id,
                projectId: proj.id,
                stage: "error",
                error: msg,
              });
            }
          })();
          return appKit.sendJson(res, 202, { ok: true, async: true, jobId: job.id, job: serializeJob(job) }, { req });
        }

        const result = await veoClient.renderBatch({
          assetsDir: proj.assetsDir,
          clips,
          model,
          aspectRatio,
          resolution,
          force: Boolean(body.force),
          concurrency: body.concurrency,
          onProgress: (ev) => broadcastSse("veo-progress", { projectId: proj.id, ...ev }),
        });
        broadcastSse("veo-progress", { projectId: proj.id, stage: "finished", renderedCount: result.renderedCount });
        return appKit.sendJson(res, 200, { projectId: proj.id, ...result }, { req });
      }

      // Local Chunked I2V Video Worker (gpu-host-1:8883)
      if (p === "/api/local-video/status" && req.method === "GET") {
        const jobs = listTrackedJobs(localVideoJobs);
        let activeJob = jobs.find((j) => j.status === "running") || null;
        const st = await localVideoClient.getStatus();
        if (!activeJob && pipelineRunner && typeof pipelineRunner.listRuns === "function") {
          const runs = pipelineRunner.listRuns() || [];
          const activeRun = runs.find(
            (r) =>
              r &&
              r.engine === "local-video" &&
              !["completed", "needs_attention", "failed", "cancelled", "failed_over"].includes(r.stage) &&
              (r.stage === "rendering_clips" || (st && st.activeJobId && r.activeRemoteJobId === st.activeJobId))
          );
          if (activeRun) {
            activeJob = {
              id: activeRun.activeRemoteJobId || activeRun.id,
              pipelineRunId: activeRun.id,
              projectId: activeRun.projectId,
              status: "running",
              stage: activeRun.stage,
              activeClipIndex: activeRun.activeClipIndex,
              activeClipFile: activeRun.activeClipFile,
              message: activeRun.lastMessage || "",
              updatedAt: activeRun.updatedAt,
            };
          }
        }
        const clientThrottle =
          localVideoClient && typeof localVideoClient.getThrottleState === "function"
            ? localVideoClient.getThrottleState()
            : null;
        return appKit.sendJson(res, 200, { ...st, activeJob, clientThrottle }, { req });
      }
      if (p === "/api/local-video/jobs" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, jobs: listTrackedJobs(localVideoJobs) }, { req });
      }
      const lvJobMatch = p.match(/^\/api\/local-video\/jobs\/([^/]+)$/);
      if (lvJobMatch && req.method === "GET") {
        const job = localVideoJobs.get(decodeURIComponent(lvJobMatch[1]));
        if (!job) return appKit.sendJson(res, 404, { ok: false, error: "Local video job not found" }, { req });
        return appKit.sendJson(res, 200, { ok: true, job: serializeJob(job) }, { req });
      }
      if (p === "/api/local-video/unload" && req.method === "POST") {
        const out = await localVideoClient.unload().catch((err) => ({ ok: false, error: err.message }));
        return appKit.sendJson(res, out.ok ? 200 : 502, out, { req });
      }
      const lvRenderMatch = p.match(/^\/api\/projects\/([^/]+)\/local-video\/render$/);
      if (lvRenderMatch && req.method === "POST") {
        const projectId = decodeURIComponent(lvRenderMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const sb = proj.storyboard || {};
        const scenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter((sc) => sc && !sc.skipped);
        const filterSet = Array.isArray(body.sceneIds) && body.sceneIds.length ? new Set(body.sceneIds.map(String)) : null;
        const lvScenes = scenes.filter((sc) => {
          if (filterSet && !filterSet.has(sc.id)) return false;
          const v = sc.visual || {};
          return v.type === "local-video" || v.type === "colab-video" || Boolean(v.keyframe || v.image || v.prompt);
        });
        if (!lvScenes.length) {
          return appKit.sendJson(res, 400, { ok: false, error: "Project has no active local-video/prompt scenes" }, { req });
        }
        const aspectRatio = sb.format === "9:16" ? "9:16" : "16:9";
        const upscaleTo = body.upscaleTo || (aspectRatio === "9:16" ? "720x1280" : "1280x720");
        const engine = body.engine || "ltx-i2v";
        const clips = lvScenes.map((sc) => {
          const v = sc.visual || {};
          const cleanNar = String(sc.narration || "").replace(/\[[^\]]+\]/g, " ").trim();
          const words = cleanNar ? cleanNar.split(/\s+/).filter(Boolean).length : 0;
          const estDur = Math.max(2, Math.min(10, words / 2.45 + (Number(sc.pauseAfterSec) || 0.25)));
          const outputFile = path.basename(String(v.src || `${sc.id}.mp4`));
          return {
            id: sc.id,
            keyframe: v.keyframe || v.image || "",
            prompt: v.prompt || `${v.title || sc.chapter || sc.id}: smooth natural cinematic movement`,
            negativePrompt: v.negativePrompt,
            engine: v.engine || engine,
            width: Number(v.width || body.width) || undefined,
            height: Number(v.height || body.height) || undefined,
            fps: Number(v.fps || body.fps) || 24,
            targetFps: Number(v.targetFps || body.targetFps) || undefined,
            durationSec: Number(v.durationSec) || estDur,
            chunkSec: Number(v.chunkSec || body.chunkSec) || 2.0,
            maxChunks: Number(v.maxChunks || body.maxChunks) || undefined,
            steps: Number(v.steps || body.steps) || 20,
            guidanceScale: Number(v.guidanceScale || body.guidanceScale) || 3.5,
            superRes: v.superRes || body.superRes || undefined,
            upscaleTo: v.upscaleTo || upscaleTo,
            outputFile,
          };
        });

        if (body.async === true) {
          const job = createTrackedJob(localVideoJobs, {
            kind: "local-video",
            projectId: proj.id,
            engine,
            upscaleTo,
          });
          pushJobLog(job, `Started local-video batch (${engine} · ${upscaleTo}) on gpu-host-1 for ${clips.length} scene(s)…`);
          (async () => {
            try {
              const result = await localVideoClient.renderBatch({
                assetsDir: proj.assetsDir,
                clips,
                engine,
                aspectRatio,
                width: Number(body.width) || undefined,
                height: Number(body.height) || undefined,
                fps: Number(body.fps) || 24,
                targetFps: Number(body.targetFps) || undefined,
                chunkSec: Number(body.chunkSec) || 2.0,
                maxChunks: Number(body.maxChunks) || undefined,
                steps: Number(body.steps) || 20,
                guidanceScale: Number(body.guidanceScale) || 3.5,
                superRes: body.superRes || undefined,
                upscaleTo,
                force: Boolean(body.force),
                onProgress: (ev) => {
                  job.progress = ev;
                  if (ev && ev.message) pushJobLog(job, ev.message);
                  broadcastSse("local-video-progress", { jobId: job.id, projectId: proj.id, ...ev });
                },
              });
              job.status = "done";
              job.result = result;
              pushJobLog(job, `Finished local-video batch: ${result.renderedCount} rendered, ${result.cachedCount} cached.`);
              broadcastSse("local-video-progress", {
                jobId: job.id,
                projectId: proj.id,
                stage: "finished",
                renderedCount: result.renderedCount,
                cachedCount: result.cachedCount,
              });
            } catch (err) {
              const msg = err && err.message ? err.message : String(err);
              job.status = "failed";
              job.error = msg;
              pushJobLog(job, `Error: ${msg}`);
              broadcastSse("local-video-progress", {
                jobId: job.id,
                projectId: proj.id,
                stage: "error",
                error: msg,
              });
            }
          })();
          return appKit.sendJson(res, 202, { ok: true, async: true, jobId: job.id, job: serializeJob(job) }, { req });
        }

        const result = await localVideoClient.renderBatch({
          assetsDir: proj.assetsDir,
          clips,
          engine,
          aspectRatio,
          width: Number(body.width) || undefined,
          height: Number(body.height) || undefined,
          fps: Number(body.fps) || 24,
          targetFps: Number(body.targetFps) || undefined,
          chunkSec: Number(body.chunkSec) || 2.0,
          maxChunks: Number(body.maxChunks) || undefined,
          steps: Number(body.steps) || 20,
          guidanceScale: Number(body.guidanceScale) || 3.5,
          superRes: body.superRes || undefined,
          upscaleTo,
          force: Boolean(body.force),
          onProgress: (ev) => broadcastSse("local-video-progress", { projectId: proj.id, ...ev }),
        });
        broadcastSse("local-video-progress", { projectId: proj.id, stage: "finished", renderedCount: result.renderedCount });
        return appKit.sendJson(res, 200, { projectId: proj.id, ...result }, { req });
      }

      // Waymark Workbench Sync
      if (p === "/api/workbench/sync" && req.method === "POST") {
        const projects = store.listProjects();
        const videoIds = projects.map((proj) => proj.youtube && proj.youtube.videoId).filter(Boolean);
        let statsByVideoId = {};
        if (videoIds.length && typeof youtube.fetchVideoStats === "function") {
          statsByVideoId = await youtube.fetchVideoStats(videoIds).catch(() => ({}));
        }
        const synced = await workbench.syncProjects(projects, { statsByVideoId });
        return appKit.sendJson(res, synced.ok ? 200 : 400, synced, { req });
      }

      // Quota-Paced Token Burner
      if (p === "/api/burner/status" && req.method === "GET") {
        const refresh = urlObj.searchParams.get("refresh") === "1" || urlObj.searchParams.get("refresh") === "true";
        const status = await tokenBurner.getStatus({ refresh });
        return appKit.sendJson(res, 200, status, { req });
      }
      if (p === "/api/burner/config" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, config: tokenBurner.getConfig() }, { req });
      }
      if (p === "/api/burner/config" && req.method === "PUT") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const config = tokenBurner.updateConfig(body || {});
        return appKit.sendJson(res, 200, { ok: true, config }, { req });
      }
      if (p === "/api/burner/start" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = await tokenBurner.start({
          projectId: body.projectId || "",
          spinNow: body.spinNow !== false,
        });
        return appKit.sendJson(res, 200, out, { req });
      }
      if (p === "/api/burner/stop" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = await tokenBurner.stop({ cancelActive: Boolean(body.cancelActive) });
        return appKit.sendJson(res, 200, out, { req });
      }
      if (p === "/api/burner/tick" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = await tokenBurner.tick({
          force: Boolean(body.force),
          dryRun: Boolean(body.dryRun),
          allowWhenDisabled: Boolean(body.allowWhenDisabled),
          projectId: body.projectId || "",
        });
        return appKit.sendJson(res, 200, out, { req });
      }
      if (p === "/api/burner/pin" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = tokenBurner.pinProject(body.projectId || "");
        return appKit.sendJson(res, 200, out, { req });
      }
      if (p === "/api/burner/queue" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = tokenBurner.enqueueTopic(body || {});
        return appKit.sendJson(res, 201, out, { req });
      }
      const burnerQueueDelMatch = p.match(/^\/api\/burner\/queue\/([^/]+)$/);
      if (burnerQueueDelMatch && req.method === "DELETE") {
        const out = tokenBurner.removeTopic(decodeURIComponent(burnerQueueDelMatch[1]));
        return appKit.sendJson(res, out.notFound ? 404 : 200, out, { req });
      }
      if (p === "/api/burner/reset-project" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const out = tokenBurner.resetProject(body.projectId || "");
        return appKit.sendJson(res, 200, out, { req });
      }

      if (req.method === "GET" || req.method === "HEAD") {
        return handleStatic(rawPath, req, res);
      }

      return appKit.sendJson(res, 404, { ok: false, error: "Not found" }, { req });
    } catch (err) {
      const code = err && err.statusCode ? err.statusCode : 500;
      return appKit.sendJson(res, code, { ok: false, error: err && err.message ? err.message : String(err) }, { req });
    }
  });

  async function start() {
    if (bus && typeof bus.start === "function") bus.start();
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "0.0.0.0", () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    if (!opts.disableBurnerLoop && tokenBurner.getConfig().enabled) tokenBurner.startLoop();
    if (!opts.disablePipelineRunner) pipelineRunner.start();
    const addr = server.address();
    return { port: addr ? addr.port : port, basePath };
  }

  async function stop() {
    tokenBurner.stopLoop();
    if (pipelineRunner && typeof pipelineRunner.stop === "function") pipelineRunner.stop();
    try {
      await renderer.closeBrowser();
    } catch {}
    try {
      await closeFallbackBrowser();
    } catch {}
    if (youtube && typeof youtube.closeActiveFlow === "function") youtube.closeActiveFlow();
    if (bus && typeof bus.stop === "function") await bus.stop();
    await new Promise((resolve) => {
      server.close(() => resolve());
      if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    });
  }

  return { server, start, stop, port, basePath, store, voiceClient, renderer, assembler, youtube, workbench, dailyPipeline, shortsBenchmark, tokenBurner, pipelineRunner, motionRefLib };
}

if (require.main === module) {
  const app = createVideoStudioApp();
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceTimer = setTimeout(() => process.exit(0), 4000);
    if (forceTimer.unref) forceTimer.unref();
    app.stop().finally(() => process.exit(0));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  app.start().then(({ port, basePath }) => {
    console.log(`video-studio listening on http://0.0.0.0:${port}${basePath}/`);
  });
}

module.exports = { createVideoStudioApp };
