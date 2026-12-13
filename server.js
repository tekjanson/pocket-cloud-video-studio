"use strict";

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const { loadShared } = require("./lib/shared-loader");
const { createProjectStore, sanitizeId } = require("./lib/project-store");
const { createVoiceClient, EMOTION_PRESETS } = require("./lib/voice-client");
const { createSceneRenderer } = require("./lib/scene-renderers");
const { createAssembler } = require("./lib/assembler");
const { createAgyBridge } = require("./lib/agy-bridge");
const { createYouTubePublisher, normalizeLinkEntries } = require("./lib/youtube-publisher");
const { createWaymarkWorkbench, loadVideoConfig, saveVideoConfig } = require("./lib/waymark-workbench");
const { auditStoryboard, auditBuild } = require("./lib/consistency-auditor");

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
  ".srt": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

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
  const voiceClient = opts.voiceClient || createVoiceClient();
  const renderer = opts.renderer || createSceneRenderer();
  const assembler = opts.assembler || createAssembler({ store, voiceClient, renderer });
  const agy = opts.agy || createAgyBridge({ clusterAgentUrl, localPort: port, basePath });
  const youtube = opts.youtube || createYouTubePublisher({ oauthPath: opts.youtubeOauthPath });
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

  const sseClients = new Set();
  function broadcastSse(event, payload) {
    const line = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(line);
      } catch {}
    }
  }
  store.emitter.on("project", (evt) => broadcastSse("project", evt));
  store.emitter.on("build", (evt) => broadcastSse("build", evt));
  store.emitter.on("feedback", (evt) => broadcastSse("feedback", evt));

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
          return appKit.sendJson(res, 200, { ok: true, project }, { req });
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

      // Assets
      const assetsMatch = p.match(/^\/api\/projects\/([^/]+)\/assets$/);
      if (assetsMatch) {
        const projectId = decodeURIComponent(assetsMatch[1]);
        if (req.method === "GET") {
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

      // Build Project
      const buildMatch = p.match(/^\/api\/projects\/([^/]+)\/build$/);
      if (buildMatch && req.method === "POST") {
        const projectId = decodeURIComponent(buildMatch[1]);
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const build = await assembler.buildProject(projectId, {
          quality: body.quality || "draft",
          voiceModeOverride: body.voiceMode || null,
          voiceIdOverride: body.voiceId !== undefined ? body.voiceId : null,
          note: body.note || "",
        });
        return appKit.sendJson(res, 200, { ok: true, build }, { req });
      }

      // Consistency Audit
      const auditMatch = p.match(/^\/api\/projects\/([^/]+)\/audit$/);
      if (auditMatch) {
        const projectId = decodeURIComponent(auditMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj || !proj.storyboard) {
          return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        }
        if (req.method === "GET") {
          const rev = urlObj.searchParams.get("revision") || (proj.latestBuild && proj.latestBuild.revision) || "";
          const preflight = auditStoryboard(proj.storyboard);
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
          const report = auditBuild({ project: proj, revision: rev, ffmpegBin: renderer.ffmpegBin });
          if (rev) {
            const buildDir = path.join(proj.buildsDir, rev);
            if (fs.existsSync(buildDir)) {
              fs.writeFileSync(path.join(buildDir, "audit.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
            }
          }
          return appKit.sendJson(res, 200, { ok: true, audit: report }, { req });
        }
      }

      // Serve Build Artifacts (with HTTP Range for video seeking)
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
          style: body.style || "demo",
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

      // Global Promo & Repo Links Config
      if (p === "/api/config/links" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, links: getDefaultLinks() }, { req });
      }
      if (p === "/api/config/links" && req.method === "PUT") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const links = setDefaultLinks(body.links || body.defaultLinks || []);
        return appKit.sendJson(res, 200, { ok: true, links }, { req });
      }

      // YouTube Status, Connect & Publish Draft
      if (p === "/api/youtube/status" && req.method === "GET") {
        return appKit.sendJson(res, 200, { ok: true, youtube: youtube.getStatus() }, { req });
      }
      if (p === "/api/youtube/connect" && req.method === "POST") {
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const flow = await youtube.startOAuthConnect({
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
        });
        return appKit.sendJson(res, 200, { ...result, youtube: youtube.getStatus() }, { req });
      }
      const ytPubMatch = p.match(/^\/api\/projects\/([^/]+)\/publish\/youtube$/);
      if (ytPubMatch && req.method === "POST") {
        const projectId = decodeURIComponent(ytPubMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const rev = body.revision || (proj.latestBuild && proj.latestBuild.revision);
        const buildObj = proj.builds.find((b) => b.revision === rev);
        if (!buildObj) {
          return appKit.sendJson(res, 400, { ok: false, error: "No rendered build found to publish" }, { req });
        }
        const result = await youtube.publishDraft({
          buildDir: buildObj.dir,
          meta: proj,
          storyboard: proj.storyboard || {},
          privacyStatus: body.privacyStatus || "unlisted",
          allowPublic: Boolean(body.allowPublic),
          defaultLinks: getDefaultLinks(),
        });
        store.updateMeta(projectId, {
          status: "published-youtube",
          youtube: result,
        });
        return appKit.sendJson(res, 200, result, { req });
      }
      if (ytPubMatch && req.method === "PATCH") {
        const projectId = decodeURIComponent(ytPubMatch[1]);
        const proj = store.getProject(projectId);
        if (!proj) return appKit.sendJson(res, 404, { ok: false, error: "Project not found" }, { req });
        const body = await appKit.readJsonBody(req).catch(() => ({}));
        const metaPatch = {};
        for (const k of ["title", "description", "tags", "blogUrl", "repoUrl", "links"]) {
          if (body[k] !== undefined) metaPatch[k] = body[k];
        }
        const updatedProj = Object.keys(metaPatch).length ? store.updateMeta(projectId, metaPatch) : proj;
        const videoId = String(body.videoId || (updatedProj.youtube && updatedProj.youtube.videoId) || "").trim();
        if (!videoId) {
          return appKit.sendJson(res, 400, { ok: false, error: "No published YouTube videoId found for project" }, { req });
        }
        const rev = body.revision || (updatedProj.latestBuild && updatedProj.latestBuild.revision);
        const buildObj = (updatedProj.builds || []).find((b) => b.revision === rev);
        const result = await youtube.updateVideoMetadata({
          videoId,
          buildDir: buildObj ? buildObj.dir : "",
          meta: updatedProj,
          storyboard: updatedProj.storyboard || {},
          privacyStatus: body.privacyStatus,
          allowPublic: Boolean(body.allowPublic),
          defaultLinks: getDefaultLinks(),
        });
        store.updateMeta(projectId, {
          youtube: {
            ...(updatedProj.youtube || {}),
            videoId: result.videoId,
            privacyStatus: result.privacyStatus,
            url: result.url,
            studioUrl: result.studioUrl,
            updatedAt: result.updatedAt,
          },
        });
        return appKit.sendJson(res, 200, result, { req });
      }

      // Waymark Workbench Sync
      if (p === "/api/workbench/sync" && req.method === "POST") {
        const projects = store.listProjects();
        const synced = await workbench.syncProjects(projects);
        return appKit.sendJson(res, synced.ok ? 200 : 400, synced, { req });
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
    const addr = server.address();
    return { port: addr ? addr.port : port, basePath };
  }

  async function stop() {
    try {
      await renderer.closeBrowser();
    } catch {}
    if (youtube && typeof youtube.closeActiveFlow === "function") youtube.closeActiveFlow();
    if (bus && typeof bus.stop === "function") await bus.stop();
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return { server, start, stop, port, basePath, store, voiceClient, renderer, assembler, youtube, workbench };
}

if (require.main === module) {
  const app = createVideoStudioApp();
  app.start().then(({ port, basePath }) => {
    console.log(`video-studio listening on http://0.0.0.0:${port}${basePath}/`);
  });
}

module.exports = { createVideoStudioApp };
