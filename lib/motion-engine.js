"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { extractGitHubInfo } = require("./brand-kit");
const StageKit = require("../public/vendor/stage-kit");
const { evaluateScenePhysicsFluidity } = require("./physics-fluidity");
const { evaluateSceneCraftSoul } = require("./craft-soul-score");
const { ART_TEMPLATE_STYLES, buildArtTemplateHtml } = require("./art-templates");

const STAGE_KIT_PATH = path.resolve(__dirname, "..", "public", "vendor", "stage-kit.js");

function escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeAccent(raw, fallback = "#ef4444") {
  return /^#[0-9a-fA-F]{3,8}$/.test(String(raw || "").trim()) ? String(raw).trim() : fallback;
}

function mimeForFile(filePath) {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  if (ext === ".glb") return "model/gltf-binary";
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".otf") return "font/otf";
  if (ext === ".ttf") return "font/ttf";
  if (ext === ".woff") return "font/woff";
  if (ext === ".woff2") return "font/woff2";
  if (ext === ".svg") return "image/svg+xml";
  if (ext === ".css") return "text/css; charset=utf-8";
  if (ext === ".js" || ext === ".mjs") return "application/javascript; charset=utf-8";
  return "application/octet-stream";
}

/**
 * Deterministic frame-by-frame HTML/Canvas/WebGL renderer piped straight into ffmpeg stdin.
 * Guarantees 0 dropped frames, exact duration, and 30/60fps time-stepped animation.
 */
async function renderTimeDrivenHtml({
  browser,
  html,
  durationSec,
  width,
  height,
  fps = 30,
  outMp4,
  ffmpegBin,
  envelope = [],
  words = [],
  baseW = null,
  baseH = null,
  serveVendorDir = null,
  serveAssetsDir = null,
  serveGameAssetsDir = null,
  extraFiles = {},
  brand = null,
  videoGraph = null,
  animationOverrides = null,
  auditOnly = false,
}) {
  const isPortrait = height > width;
  const logicalW = baseW || (isPortrait ? 720 : 1280);
  const logicalH = baseH || (isPortrait ? 1280 : 720);
  const scaleFactor = Number((width / logicalW).toFixed(3)) || 1;
  const totalFrames = Math.max(15, Math.round(Math.max(0.5, Number(durationSec) || 1) * fps));

  if (!auditOnly) {
    fs.mkdirSync(path.dirname(outMp4), { recursive: true });
  }

  // Serve ephemeral HTTP root if Three.js ES module vendor directory, assets dir, or extra files are needed
  let assetServer = null;
  let baseUrl = null;
  const hasExtraFiles = extraFiles && Object.keys(extraFiles).length > 0;
  const hasAssetsDir = Boolean(serveAssetsDir && fs.existsSync(serveAssetsDir));
  const defaultGameAssets = path.resolve(__dirname, "..", "..", "blink-breaker", "public");
  const resolvedGameAssets = serveGameAssetsDir ? path.resolve(serveGameAssetsDir) : (fs.existsSync(defaultGameAssets) ? defaultGameAssets : "");
  const sharedPaperDir = path.resolve(__dirname, "..", "..", "..", "shared", "paper-motion");
  const hasSharedPaper = fs.existsSync(sharedPaperDir);
  const sharedCelBundled = path.resolve(__dirname, "..", "_shared", "cel-sheet");
  const sharedCelDir = fs.existsSync(sharedCelBundled)
    ? sharedCelBundled
    : path.resolve(__dirname, "..", "..", "..", "shared", "cel-sheet");
  const hasSharedCel = fs.existsSync(sharedCelDir);
  const celStoreRoot = process.env.CEL_STORE_ROOT
    ? path.resolve(process.env.CEL_STORE_ROOT)
    : path.join(require("os").homedir(), ".cluster", "data", "cel-sheets");
  const hasCelStore = fs.existsSync(celStoreRoot);
  const hasStageKit = fs.existsSync(STAGE_KIT_PATH);
  if ((serveVendorDir && fs.existsSync(serveVendorDir)) || hasAssetsDir || resolvedGameAssets || hasSharedPaper || hasSharedCel || hasCelStore || hasExtraFiles || hasStageKit) {
    const assetsRoot = hasAssetsDir ? path.resolve(serveAssetsDir) : "";
    assetServer = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      if (reqPath === "/" || reqPath === "/index.html") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(html);
      }
      if (hasStageKit && reqPath === "/vendor/stage-kit.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        return fs.createReadStream(STAGE_KIT_PATH).pipe(res);
      }
      if (extraFiles[reqPath]) {
        const target = extraFiles[reqPath];
        if (fs.existsSync(target)) {
          res.writeHead(200, { "Content-Type": mimeForFile(target) });
          return fs.createReadStream(target).pipe(res);
        }
      }
      if (assetsRoot && reqPath.startsWith("/assets/")) {
        let rel = "";
        try {
          rel = decodeURIComponent(reqPath.slice("/assets/".length));
        } catch {
          res.writeHead(400);
          return res.end("Bad path");
        }
        const full = path.resolve(assetsRoot, rel);
        if (full.startsWith(assetsRoot + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
          res.writeHead(200, { "Content-Type": mimeForFile(full) });
          return fs.createReadStream(full).pipe(res);
        }
      }
      if (resolvedGameAssets && reqPath.startsWith("/game-assets/")) {
        let rel = "";
        try { rel = decodeURIComponent(reqPath.slice("/game-assets/".length)); } catch { res.writeHead(400); return res.end("Bad path"); }
        const full = path.resolve(resolvedGameAssets, rel);
        if (full.startsWith(resolvedGameAssets + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
          res.writeHead(200, { "Content-Type": mimeForFile(full) });
          return fs.createReadStream(full).pipe(res);
        }
      }
      if (hasSharedPaper && reqPath.startsWith("/shared-paper/")) {
        let rel = "";
        try { rel = decodeURIComponent(reqPath.slice("/shared-paper/".length)); } catch { res.writeHead(400); return res.end("Bad path"); }
        const full = path.resolve(sharedPaperDir, rel);
        if (full.startsWith(sharedPaperDir + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
          res.writeHead(200, { "Content-Type": mimeForFile(full) });
          return fs.createReadStream(full).pipe(res);
        }
      }
      if (hasSharedCel && reqPath.startsWith("/shared-cel/")) {
        let rel = "";
        try { rel = decodeURIComponent(reqPath.slice("/shared-cel/".length)); } catch { res.writeHead(400); return res.end("Bad path"); }
        const full = path.resolve(sharedCelDir, rel);
        if (full.startsWith(sharedCelDir + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
          res.writeHead(200, { "Content-Type": mimeForFile(full) });
          return fs.createReadStream(full).pipe(res);
        }
      }
      if (hasCelStore && reqPath.startsWith("/api/cel-sheets/")) {
        let parts = [];
        try { parts = reqPath.slice("/api/cel-sheets/".length).split("/").map(decodeURIComponent); } catch { res.writeHead(400); return res.end("Bad path"); }
        if (parts.length === 2 && /^[a-z0-9-]+$/i.test(parts[0]) && /^[a-z0-9._-]+$/i.test(parts[1])) {
          const full = path.resolve(celStoreRoot, parts[0], parts[1]);
          if (full.startsWith(celStoreRoot + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
            res.writeHead(200, { "Content-Type": mimeForFile(full) });
            return fs.createReadStream(full).pipe(res);
          }
        }
      }
      if (serveVendorDir && reqPath.startsWith("/vendor/three/")) {
        const rel = reqPath.slice("/vendor/three/".length).replace(/\.\./g, "");
        const full = path.join(serveVendorDir, rel);
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
          return fs.createReadStream(full).pipe(res);
        }
      }
      res.writeHead(404);
      res.end("Not found");
    });
    await new Promise((resolve) => assetServer.listen(0, "127.0.0.1", resolve));
    const addr = assetServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}/index.html`;
  }

  const ffArgs = [
    "-y",
    "-f",
    "image2pipe",
    "-vcodec",
    "mjpeg",
    "-framerate",
    String(fps),
    "-i",
    "-",
    "-vf",
    `scale=${width}:${height}:flags=lanczos,format=yuv420p`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-an",
    outMp4,
  ];

  let ff = null;
  let ffErr = "";
  let ffDone = Promise.resolve();
  if (!auditOnly) {
    ff = spawn(ffmpegBin, ffArgs, { stdio: ["pipe", "ignore", "pipe"] });
    ff.stderr.on("data", (d) => {
      ffErr += d.toString("utf8");
      if (ffErr.length > 4000) ffErr = ffErr.slice(-4000);
    });
    ffDone = new Promise((resolve, reject) => {
      ff.on("error", reject);
      ff.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg motion pipe failed (${code}): ${ffErr.slice(-500)}`));
      });
    });
  }

  const page = await browser.newPage({
    viewport: { width: logicalW, height: logicalH },
    deviceScaleFactor: auditOnly ? 1 : scaleFactor,
  });
  const domErrors = [];
  let domProbe = null;
  let domAudit = null;
  page.on("pageerror", (err) => {
    domErrors.push(err && err.message ? err.message : String(err));
  });
  page.on("console", (msg) => {
    if (msg && msg.type && msg.type() === "error") {
      domErrors.push(msg.text());
    }
  });
  let cdp = null;
  if (!auditOnly) {
    try {
      cdp = await page.context().newCDPSession(page);
    } catch {}
  }

  try {
    if (baseUrl) {
      await page.goto(baseUrl, { waitUntil: "load" });
    } else {
      await page.setContent(html, { waitUntil: "load" });
    }
    await page.evaluate(
      ({ w, e, dur, b, g, ov }) => {
        window.__WORDS__ = w || [];
        window.__ENVELOPE__ = e || [];
        window.__DURATION__ = dur || 1;
        window.__BRAND__ = b || null;
        window.__VIDEO_GRAPH__ = g || null;
        window.__ANIMATION_OVERRIDES = ov || null;
        window.__ANIMATION_OVERRIDES__ = window.__ANIMATION_OVERRIDES;
        window.__STAGE_MOTION_CUES__ = [];
        window.__STAGE_VISUAL_BEATS__ = [];
        if (typeof window.__init === "function") return window.__init();
      },
      { w: words, e: envelope, dur: durationSec, b: brand, g: videoGraph, ov: animationOverrides || null }
    );
    await page.waitForTimeout(80);

    const f20 = Math.floor(totalFrames * 0.2);
    const f55 = Math.floor(totalFrames * 0.55);
    const f85 = Math.floor(totalFrames * 0.85);
    const cadenceStep = Math.max(1, Math.round(fps * 2));
    const auditFrameSet = new Set();
    if (auditOnly) {
      auditFrameSet.add(0);
      auditFrameSet.add(f20);
      auditFrameSet.add(f55);
      auditFrameSet.add(f85);
      auditFrameSet.add(totalFrames - 1);
      const sampleCount = 12;
      for (let i = 0; i <= sampleCount; i++) {
        auditFrameSet.add(Math.round((i / sampleCount) * (totalFrames - 1)));
      }
      for (let k = 0; k < totalFrames; k += cadenceStep) auditFrameSet.add(k);
    }
    const frameIndices = auditOnly
      ? Array.from(auditFrameSet).sort((a, b) => a - b)
      : null;
    const loopLen = auditOnly ? frameIndices.length : totalFrames;
    const actorSnapshots = [];
    const cadenceSnapshots = [];
    for (let idx = 0; idx < loopLen; idx++) {
      const f = auditOnly ? frameIndices[idx] : idx;
      const t = f / fps;
      const p = totalFrames > 1 ? f / (totalFrames - 1) : 1;
      const amp = envelope && envelope.length
        ? envelope[Math.min(envelope.length - 1, Math.floor(p * (envelope.length - 1)))]
        : 0.25;

      await page.evaluate(
        ([sec, prog, a]) => {
          if (typeof window.__seek === "function") window.__seek(sec, prog, a);
        },
        [t, p, amp]
      );

      const isKeySnap = f === f20 || f === f55 || f === f85 || (auditOnly && auditFrameSet.has(f));
      const isCadenceSnap = f === 0 || f === totalFrames - 1 || f % cadenceStep === 0;

      if (isKeySnap || isCadenceSnap) {
        const snap = await page
          .evaluate(
            ({ sec, stageW, stageH, includeLayout }) => {
              const isVisible = (el) => {
                if (!el) return false;
                const cs = window.getComputedStyle(el);
                if (!cs || cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
                const r = el.getBoundingClientRect();
                return r.width > 1 && r.height > 1;
              };

              const actors = {};
              const celStates = {};
              Array.from(document.querySelectorAll("[data-actor]")).forEach((el, idx) => {
                const aid = el.getAttribute("data-actor") || `actor-${idx}`;
                const r = el.getBoundingClientRect();
                const cs = window.getComputedStyle(el);
                const cState = el.getAttribute("data-cel-state") || "";
                if (cState) celStates[`actor:${aid}`] = cState;
                const childFrames = Array.from(el.querySelectorAll("img.sprite, [data-part]"))
                  .map((ch) => {
                    const chCs = window.getComputedStyle(ch);
                    const vis = chCs && chCs.display !== "none" && chCs.visibility !== "hidden" && Number(chCs.opacity) > 0.4;
                    return vis ? (ch.getAttribute("data-part") || ch.getAttribute("src") || "1") : "";
                  })
                  .filter(Boolean);
                const actorBones = {};
                Array.from(el.querySelectorAll("[data-bone]")).forEach((bel, bIdx) => {
                  const bid = bel.getAttribute("data-bone") || `bone-${bIdx}`;
                  const bCs = window.getComputedStyle(bel);
                  actorBones[bid] = {
                    transform: String(bel.style.transform || bel.getAttribute("transform") || (bCs ? bCs.transform : "") || ""),
                    rot: Number(bel.getAttribute("data-bone-rot") || 0),
                  };
                });
                const actorMeshCanvases = el.querySelectorAll("canvas[data-living-mesh], canvas").length;
                actors[aid] = {
                  cx: Number((r.left + r.width / 2).toFixed(1)),
                  cy: Number((r.top + r.height / 2).toFixed(1)),
                  w: Number(r.width.toFixed(1)),
                  h: Number(r.height.toFixed(1)),
                  opacity: cs && cs.display !== "none" && cs.visibility !== "hidden" ? Number(Number(cs.opacity).toFixed(2)) : 0,
                  transform: String(el.getAttribute("transform") || el.style.transform || ""),
                  celState: cState,
                  visiblePoseSig: childFrames.join("+"),
                  kind: String(el.getAttribute("data-actor-kind") || ""),
                  role: String(el.getAttribute("data-actor-role") || ""),
                  anatomy: String(el.getAttribute("data-anatomy") || ""),
                  depthPlane: String(el.getAttribute("data-depth-plane") || ""),
                  bones: actorBones,
                  meshCanvases: actorMeshCanvases,
                };
              });
              const domDepthPlanes = Array.from(document.querySelectorAll("[data-depth-plane]"))
                .map((dEl) => String(dEl.getAttribute("data-depth-plane") || "").trim())
                .filter(Boolean);
              const stageTelemetry =
                window.__STAGE_TELEMETRY__ && typeof window.__STAGE_TELEMETRY__ === "object"
                  ? JSON.parse(JSON.stringify(window.__STAGE_TELEMETRY__))
                  : null;
              Array.from(document.querySelectorAll("[data-cel-state]")).forEach((el, idx) => {
                const key = el.getAttribute("data-actor") ? `actor:${el.getAttribute("data-actor")}` : `cel-${idx}`;
                celStates[key] = el.getAttribute("data-cel-state") || "";
              });
              const shotEl = document.querySelector("[data-shot-id]");
              const shotId = shotEl ? String(shotEl.getAttribute("data-shot-id") || "") : "";
              const chromeSelectors = [
                ".header-card",
                ".sk-header-card",
                ".beat-pill",
                ".sk-beat-pill",
                ".story-panel",
                "[data-stage-panel]",
              ];
              const chromeSeen = new Set();
              let powerpointChromeCount = 0;
              let chromeAreaPx = 0;
              let overlayTextWords = 0;
              for (const sel of chromeSelectors) {
                for (const cel of document.querySelectorAll(sel)) {
                  if (chromeSeen.has(cel)) continue;
                  chromeSeen.add(cel);
                  if (!isVisible(cel)) continue;
                  if (cel.id === "skOutroStrip" || cel.closest("#skOutroStrip")) continue;
                  if (cel.getAttribute("data-diegetic") === "true") continue;
                  if (cel.getAttribute("data-title-card") === "true" && sec <= 4.0) continue;
                  const cr = cel.getBoundingClientRect();
                  const area = Math.max(0, cr.width) * Math.max(0, cr.height);
                  chromeAreaPx += area;
                  powerpointChromeCount++;
                  const wordsInChrome = String(cel.textContent || "").trim().split(/\s+/).filter(Boolean).length;
                  overlayTextWords += wordsInChrome;
                }
              }
              const chromeAreaPct = Number(((chromeAreaPx / Math.max(1, stageW * stageH)) * 100).toFixed(2));
              const parts = {};
              Array.from(document.querySelectorAll("[data-part]")).forEach((el, idx) => {
                const pid = el.getAttribute("data-part") || `part-${idx}`;
                parts[pid] = [
                  el.getAttribute("transform") || el.style.transform || "",
                  el.getAttribute("d") || "",
                  el.getAttribute("cx") || "",
                  el.getAttribute("cy") || "",
                  el.getAttribute("width") || "",
                  el.getAttribute("opacity") || el.style.opacity || "",
                ].join("|");
              });
              const panelStates = {};
              Array.from(document.querySelectorAll("[data-story-state], [data-stage-panel], [data-actor], [data-part]")).forEach((el, idx) => {
                const key =
                  el.getAttribute("data-story-state") ||
                  el.getAttribute("data-stage-panel") ||
                  (el.getAttribute("data-actor") ? `actor:${el.getAttribute("data-actor")}` : "") ||
                  (el.getAttribute("data-part") ? `part:${el.getAttribute("data-part")}` : "") ||
                  `node-${idx}`;
                const cs = window.getComputedStyle(el);
                const op = cs && cs.display !== "none" && cs.visibility !== "hidden" ? Number(Number(cs.opacity).toFixed(2)) : 0;
                panelStates[key] = op;
              });
              const bgStates = Array.from(document.querySelectorAll(".bg-layer, .sk-bg-layer, #bgLayer, #bgRoom")).map((el, idx) => {
                const cs = window.getComputedStyle(el);
                return {
                  key: el.id || `bg-${idx}`,
                  src: String(el.getAttribute("src") || ""),
                  opacity: cs && cs.display !== "none" ? Number(Number(cs.opacity).toFixed(2)) : 0,
                };
              });
              const bgEl =
                document.getElementById("bgLayer") ||
                document.getElementById("bgRoom") ||
                document.querySelector(".sk-bg-layer") ||
                document.querySelector(".bg-layer");
              const bgTransform = bgEl ? String(bgEl.style.transform || bgEl.getAttribute("transform") || "") : "";
              const canvasCount = document.querySelectorAll("canvas").length;

              if (!includeLayout) {
                return {
                  sec: Number(sec.toFixed(3)),
                  actors,
                  celStates,
                  shotId,
                  powerpointChromeCount,
                  chromeAreaPct,
                  overlayTextWords,
                  parts,
                  panelStates,
                  bgStates,
                  bgTransform,
                  canvasCount,
                  domDepthPlanes,
                  stageTelemetry,
                };
              }

              const capEl = document.getElementById("captionBox") || document.getElementById("live-cap");
              const captionVisible = isVisible(capEl);
              const captionText = captionVisible && capEl ? String(capEl.textContent || "").trim() : "";

              let expectedCaptionText = "";
              const wordList = Array.isArray(window.__WORDS__) ? window.__WORDS__ : [];
              for (let i = 0; i < wordList.length; i++) {
                const seg = wordList[i] || {};
                const st = Number(seg.start || 0);
                const en = Math.max(st + 0.12, Number(seg.end || st + 0.5));
                if (sec >= st && sec <= en + 0.35) {
                  expectedCaptionText = String(seg.text || seg.word || "").trim();
                }
              }

              const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, "");
              const expNorm = norm(expectedCaptionText);
              const gotNorm = norm(captionText);
              let captionCorrupt = false;
              if (expNorm.length >= 8 && gotNorm.length > 0) {
                const expSCount = (expNorm.match(/s/g) || []).length;
                const gotSCount = (gotNorm.match(/s/g) || []).length;
                if (expSCount >= 2 && gotSCount === 0) {
                  captionCorrupt = true;
                } else {
                  let overlap = 0;
                  const minLen = Math.min(expNorm.length, gotNorm.length);
                  const gotFreq = {};
                  for (const ch of gotNorm) gotFreq[ch] = (gotFreq[ch] || 0) + 1;
                  for (const ch of expNorm) {
                    if (gotFreq[ch] > 0) {
                      gotFreq[ch]--;
                      overlap++;
                    }
                  }
                  const ratio = overlap / Math.max(expNorm.length, gotNorm.length, 1);
                  if (ratio < 0.82 || minLen / expNorm.length < 0.82) captionCorrupt = true;
                }
              }

              const checkIds = ["topBar", "headerCard", "diagramWrap", "livingStageWrap", "captionBox", "outroStrip"];
              const rects = {};
              const viewportOverflows = [];
              for (const id of checkIds) {
                const el = document.getElementById(id);
                if (!isVisible(el)) continue;
                const r = el.getBoundingClientRect();
                rects[id] = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
                if (r.left < -4 || r.top < -4 || r.right > stageW + 4 || r.bottom > stageH + 4) {
                  viewportOverflows.push(id);
                }
              }

              const pairs = [
                ["headerCard", "diagramWrap"],
                ["headerCard", "livingStageWrap"],
                ["diagramWrap", "captionBox"],
                ["livingStageWrap", "captionBox"],
                ["captionBox", "outroStrip"],
              ];
              const layoutOverlaps = [];
              for (const [aId, bId] of pairs) {
                const a = rects[aId];
                const b = rects[bId];
                if (!a || !b) continue;
                const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                if (ox > 20 && oy > 12) {
                  layoutOverlaps.push(`${aId}<->${bId}`);
                }
              }

              const sr = document.getElementById("stageRoot");
              const styleCohesion = sr
                ? {
                    styleName: sr.getAttribute("data-art-style") || "",
                    motionProfile: sr.getAttribute("data-motion-profile") || "",
                    hasStyleMatchedSprites: sr.getAttribute("data-style-sprites") === "true",
                    hasGroundedShadows: document.querySelectorAll('[data-part$="-shadow"]').length >= 1,
                    hasOpaqueFloorBar: Boolean(document.querySelector('[data-floor-bar="opaque"]')),
                  }
                : null;

              return {
                sec: Number(sec.toFixed(3)),
                actors,
                celStates,
                shotId,
                powerpointChromeCount,
                chromeAreaPct,
                overlayTextWords,
                parts,
                panelStates,
                bgStates,
                bgTransform,
                canvasCount,
                captionText,
                expectedCaptionText,
                captionCorrupt,
                viewportOverflows,
                layoutOverlaps,
                styleCohesion,
              };
            },
            { sec: t, stageW: width, stageH: height, includeLayout: f === f55 }
          )
          .catch(() => null);
        if (snap) {
          if (isKeySnap) {
            actorSnapshots.push(snap);
            if (f === f55) domProbe = snap;
          }
          if (isCadenceSnap) {
            cadenceSnapshots.push(snap);
          }
        }
      }

      if (!auditOnly) {
        let frameBuf;
        if (cdp) {
          const res = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 88, optimizeForSpeed: true });
          frameBuf = Buffer.from(res.data, "base64");
        } else {
          frameBuf = await page.screenshot({ type: "jpeg", quality: 88 });
        }
        if (!ff.stdin.write(frameBuf)) {
          await new Promise((res) => ff.stdin.once("drain", res));
        }
      }
    }
    if (!auditOnly) {
      ff.stdin.end();
      await ffDone;
    }

    let stageMotionCues = [];
    let stageVisualBeats = [];
    try {
      const stageSyncData = await page.evaluate(() => ({
        motionCues: Array.isArray(window.__STAGE_MOTION_CUES__) ? window.__STAGE_MOTION_CUES__ : [],
        visualBeats: Array.isArray(window.__STAGE_VISUAL_BEATS__) ? window.__STAGE_VISUAL_BEATS__ : [],
      }));
      stageMotionCues = Array.isArray(stageSyncData.motionCues) ? stageSyncData.motionCues : [];
      stageVisualBeats = Array.isArray(stageSyncData.visualBeats) ? stageSyncData.visualBeats : [];
    } catch {}

    try {
      const actorIds = new Set();
      const partIds = new Set();
      let maxCanvasCount = 0;
      for (const sn of actorSnapshots) {
        Object.keys(sn.actors || {}).forEach((k) => actorIds.add(k));
        Object.keys(sn.parts || {}).forEach((k) => partIds.add(k));
        maxCanvasCount = Math.max(maxCanvasCount, Number(sn.canvasCount) || 0);
      }
      let movingActorCount = 0;
      let maxActorTravelPx = 0;
      let actorRelocationTransitions = 0;
      for (const aid of actorIds) {
        const obs = actorSnapshots.map((sn) => sn.actors && sn.actors[aid]).filter(Boolean);
        let moved = false;
        let maxTravelForActor = 0;
        let relocated = false;
        for (let i = 1; i < obs.length; i++) {
          const dist = Math.hypot(obs[i].cx - obs[0].cx, obs[i].cy - obs[0].cy);
          const sizeDelta = Math.max(Math.abs((obs[i].w || 0) - (obs[0].w || 0)), Math.abs((obs[i].h || 0) - (obs[0].h || 0)));
          const sizeBase = Math.max(1, obs[0].w || 0, obs[0].h || 0);
          maxTravelForActor = Math.max(maxTravelForActor, dist, sizeDelta);
          if (dist >= 65 || sizeDelta / sizeBase >= 0.2) relocated = true;
          if (dist >= 14 || obs[i].transform !== obs[0].transform) {
            moved = true;
          }
        }
        maxActorTravelPx = Math.max(maxActorTravelPx, maxTravelForActor);
        if (relocated) actorRelocationTransitions++;
        if (moved) movingActorCount++;
      }
      maxActorTravelPx = Number(maxActorTravelPx.toFixed(1));

      const allStateSnaps = cadenceSnapshots.length >= 2 ? cadenceSnapshots : actorSnapshots;
      const panelOpRange = new Map();
      const bgStateTrack = new Map();
      for (const sn of allStateSnaps) {
        const ps = sn && sn.panelStates ? sn.panelStates : {};
        for (const [key, val] of Object.entries(ps)) {
          const num = Number(val);
          if (!Number.isFinite(num)) continue;
          const prev = panelOpRange.get(key) || { min: num, max: num };
          prev.min = Math.min(prev.min, num);
          prev.max = Math.max(prev.max, num);
          panelOpRange.set(key, prev);
        }
        for (const bgSt of Array.isArray(sn && sn.bgStates) ? sn.bgStates : []) {
          const prev = bgStateTrack.get(bgSt.key) || { minOp: bgSt.opacity, maxOp: bgSt.opacity, srcs: new Set() };
          prev.minOp = Math.min(prev.minOp, bgSt.opacity);
          prev.maxOp = Math.max(prev.maxOp, bgSt.opacity);
          if (bgSt.src) prev.srcs.add(bgSt.src);
          bgStateTrack.set(bgSt.key, prev);
        }
      }
      let discreteStateChanges = 0;
      for (const rng of panelOpRange.values()) {
        if (rng.min <= 0.25 && rng.max >= 0.65) discreteStateChanges++;
      }
      let bgCrossfades = 0;
      for (const bgEntry of bgStateTrack.values()) {
        if (bgEntry.srcs.size > 1 || (bgEntry.minOp <= 0.25 && bgEntry.maxOp >= 0.65)) bgCrossfades++;
      }
      const narrativeStateTransitions = discreteStateChanges + bgCrossfades + actorRelocationTransitions;
      const staticLineupCheat = Boolean(
        durationSec >= 10 && actorIds.size >= 1 && narrativeStateTransitions === 0 && maxActorTravelPx < 60
      );
      let articulatedPartChanges = 0;
      let realArticulatedPartChanges = 0;
      for (const pid of partIds) {
        const vals = actorSnapshots.map((sn) => sn.parts && sn.parts[pid]).filter((v) => v !== undefined);
        if (vals.length >= 2 && vals.some((v) => v !== vals[0])) {
          articulatedPartChanges++;
          if (!/-shadow$/i.test(pid)) {
            realArticulatedPartChanges++;
          }
        }
      }

      // Living Animation v2: aggregate bone rigs, WebGL2 LivingMesh deformers, depth planes & interactions
      const mergedMeshes = {};
      const mergedRigs = {};
      const mergedInteractions = {};
      const mergedEcosystems = {};
      const mergedParallaxLayers = {};
      const mergedActorTracks = {};
      const mergedSpatial = {};
      const mergedLifeSignals = {};
      const mergedStoryArcs = {};
      const mergedWorldProps = {};
      const mergedPhysics = {};
      const mergedCraft = { cadence: null, boil: null, expressions: {}, overshoots: [], hitStops: [], shots: [] };
      const mergedCelActors = {};
      const depthPlaneSet = new Set();
      for (const sn of actorSnapshots) {
        for (const dp of Array.isArray(sn && sn.domDepthPlanes) ? sn.domDepthPlanes : []) {
          if (dp) depthPlaneSet.add(dp);
        }
        const tel = sn && sn.stageTelemetry;
        if (!tel || typeof tel !== "object") continue;
        for (const dp of Array.isArray(tel.depthPlanes) ? tel.depthPlanes : []) {
          if (dp) depthPlaneSet.add(dp);
        }
        for (const [mid, mInfo] of Object.entries(tel.meshes || {})) {
          const prev = mergedMeshes[mid] || { ...mInfo, maxDisplacementPx: 0, meanDisplacementPx: 0 };
          prev.maxDisplacementPx = Math.max(prev.maxDisplacementPx || 0, Number(mInfo.maxDisplacementPx) || 0);
          prev.meanDisplacementPx = Math.max(prev.meanDisplacementPx || 0, Number(mInfo.meanDisplacementPx) || 0);
          if (Array.isArray(mInfo.modes) && mInfo.modes.length) prev.modes = mInfo.modes;
          if (mInfo.actorId) prev.actorId = mInfo.actorId;
          mergedMeshes[mid] = prev;
        }
        for (const [rid, rInfo] of Object.entries(tel.rigs || {})) {
          const prev = mergedRigs[rid] || {
            actorId: rid,
            boneCount: rInfo.boneCount || 0,
            bones: {},
            impulseCount: 0,
            phaseSignature: null,
            avgHz: null,
            pinLocked: false,
            pinnedBoneCount: 0,
            detachedPinCount: 0,
            maxPinDriftPx: 0,
            articulatedLayerCount: 0,
            ikFootPlantRatio: null,
          };
          prev.impulseCount = Math.max(prev.impulseCount || 0, Number(rInfo.impulseCount) || 0);
          prev.pinLocked = Boolean(prev.pinLocked || rInfo.pinLocked);
          prev.pinnedBoneCount = Math.max(prev.pinnedBoneCount || 0, Number(rInfo.pinnedBoneCount) || 0);
          prev.detachedPinCount = Math.max(prev.detachedPinCount || 0, Number(rInfo.detachedPinCount) || 0);
          prev.maxPinDriftPx = Number(Math.max(prev.maxPinDriftPx || 0, Number(rInfo.maxPinDriftPx) || 0).toFixed(2));
          prev.articulatedLayerCount = Math.max(prev.articulatedLayerCount || 0, Number(rInfo.articulatedLayerCount) || 0);
          if (rInfo.ikFootPlantRatio !== null && rInfo.ikFootPlantRatio !== undefined && Number.isFinite(Number(rInfo.ikFootPlantRatio))) {
            prev.ikFootPlantRatio = Math.max(prev.ikFootPlantRatio || 0, Number(rInfo.ikFootPlantRatio));
          }
          if (Number.isFinite(Number(rInfo.phaseSignature))) prev.phaseSignature = Number(rInfo.phaseSignature);
          if (Number.isFinite(Number(rInfo.avgHz))) prev.avgHz = Number(rInfo.avgHz);
          for (const [bid, bInfo] of Object.entries(rInfo.bones || {})) {
            const pb = prev.bones[bid] || { minRot: bInfo.rot || 0, maxRot: bInfo.rot || 0 };
            pb.minRot = Math.min(pb.minRot, Number(bInfo.minRot !== undefined ? bInfo.minRot : bInfo.rot) || 0);
            pb.maxRot = Math.max(pb.maxRot, Number(bInfo.maxRot !== undefined ? bInfo.maxRot : bInfo.rot) || 0);
            prev.bones[bid] = pb;
          }
          mergedRigs[rid] = prev;
        }
        for (const [iid, iInfo] of Object.entries(tel.interactions || {})) {
          const prev = mergedInteractions[iid] || { ...iInfo, maxIntensity: 0 };
          prev.maxIntensity = Math.max(prev.maxIntensity || 0, Number(iInfo.intensity) || 0);
          if (iInfo.active) prev.active = true;
          mergedInteractions[iid] = prev;
        }
        if (tel.craft && typeof tel.craft === "object") {
          if (tel.craft.cadence) mergedCraft.cadence = tel.craft.cadence;
          if (tel.craft.boil) mergedCraft.boil = tel.craft.boil;
          for (const [aid, ex] of Object.entries(tel.craft.expressions || {})) {
            const prev = mergedCraft.expressions[aid] || { actorId: aid, states: [], samples: [] };
            for (const st of Array.isArray(ex && ex.states) ? ex.states : []) {
              if (st && !prev.states.includes(st)) prev.states.push(st);
            }
            if (Array.isArray(ex && ex.samples) && ex.samples.length > prev.samples.length) {
              prev.samples = ex.samples.slice(0, 48);
            }
            mergedCraft.expressions[aid] = prev;
          }
          for (const ov of Array.isArray(tel.craft.overshoots) ? tel.craft.overshoots : []) {
            if (ov && ov.id && !mergedCraft.overshoots.some((x) => x.id === ov.id)) mergedCraft.overshoots.push(ov);
          }
          for (const hs of Array.isArray(tel.craft.hitStops) ? tel.craft.hitStops : []) {
            if (!hs) continue;
            const atSec = Number(typeof hs === "object" ? hs.atSec : hs);
            if (!Number.isFinite(atSec)) continue;
            if (!mergedCraft.hitStops.some((x) => Math.abs(Number(typeof x === "object" && x ? x.atSec : x) - atSec) < 0.01)) {
              mergedCraft.hitStops.push(typeof hs === "object" ? hs : { atSec, durSec: 0.1 });
            }
          }
          for (const sh of Array.isArray(tel.craft.shots) ? tel.craft.shots : []) {
            if (!sh) continue;
            const shId = String(sh.shotId || sh.id || "").trim();
            const atSec = Number(sh.atSec);
            if (!shId && !Number.isFinite(atSec)) continue;
            const dup = mergedCraft.shots.some(
              (x) =>
                String((x && (x.shotId || x.id)) || "") === shId &&
                Math.abs(Number((x && x.atSec) || 0) - (Number.isFinite(atSec) ? atSec : 0)) < 0.05
            );
            if (!dup) mergedCraft.shots.push(sh);
          }
        }
        for (const [eid, eInfo] of Object.entries(tel.ecosystems || {})) {
          mergedEcosystems[eid] = eInfo;
        }
        for (const [lid, lInfo] of Object.entries(tel.parallaxLayers || {})) {
          mergedParallaxLayers[lid] = lInfo;
        }
        for (const [tid, tInfo] of Object.entries(tel.actorTracks || {})) {
          const prev = mergedActorTracks[tid] || { ...tInfo, travelPx: 0, stillCount: 0, activeCount: 0 };
          prev.travelPx = Math.max(prev.travelPx || 0, Number(tInfo.travelPx) || 0);
          prev.stillCount = Math.max(prev.stillCount || 0, Number(tInfo.stillCount) || 0);
          prev.activeCount = Math.max(prev.activeCount || 0, Number(tInfo.activeCount) || 0);
          if (tInfo.role) prev.role = tInfo.role;
          if (Number.isFinite(Number(tInfo.phaseSeed))) prev.phaseSeed = Number(tInfo.phaseSeed);
          if (Array.isArray(tInfo.statesUsed) && tInfo.statesUsed.length) prev.statesUsed = tInfo.statesUsed;
          mergedActorTracks[tid] = prev;
        }
        for (const [sid, sInfo] of Object.entries(tel.spatial || {})) {
          const prev = mergedSpatial[sid] || {
            actorId: sid,
            locomotion: sInfo.locomotion || "ground-walker",
            maxFootGroundErrorPx: 0,
            everAirborne: false,
            alwaysGroundErrorPx: 0,
            wallContacts: [],
          };
          const err = Number(sInfo.footGroundErrorPx || 0);
          prev.maxFootGroundErrorPx = Number(Math.max(prev.maxFootGroundErrorPx, err).toFixed(2));
          if (sInfo.airborne) prev.everAirborne = true;
          else prev.alwaysGroundErrorPx = Number(Math.max(prev.alwaysGroundErrorPx, err).toFixed(2));
          if (sInfo.wallContact && sInfo.wallContact !== "none" && !prev.wallContacts.includes(sInfo.wallContact)) {
            prev.wallContacts.push(sInfo.wallContact);
          }
          mergedSpatial[sid] = prev;
        }
        for (const [lid, lSig] of Object.entries(tel.lifeSignals || {})) {
          const prev = mergedLifeSignals[lid] || { actorId: lid, samples: [], periods: [] };
          if (Array.isArray(lSig.samples) && lSig.samples.length > prev.samples.length) {
            prev.samples = lSig.samples.slice(-60);
          } else if (Number.isFinite(Number(lSig.value))) {
            prev.samples.push(Number(lSig.value));
          }
          if (Array.isArray(lSig.periods) && lSig.periods.length) prev.periods = lSig.periods;
          if (lSig.temperament) prev.temperament = lSig.temperament;
          mergedLifeSignals[lid] = prev;
        }
        for (const [sid, sa] of Object.entries(tel.storyArcs || {})) {
          const prev = mergedStoryArcs[sid] || {
            actorId: sid,
            role: sa.role || "",
            goal: sa.goal || "",
            motivation: sa.motivation || "",
            beatsVisited: [],
            targetsInteracted: [],
            gazeLockedCount: 0,
          };
          if (sa.goal) prev.goal = sa.goal;
          if (sa.motivation) prev.motivation = sa.motivation;
          if (sa.role) prev.role = sa.role;
          for (const b of Array.isArray(sa.beatsVisited) ? sa.beatsVisited : []) {
            if (b && !prev.beatsVisited.includes(b)) prev.beatsVisited.push(b);
          }
          for (const tg of Array.isArray(sa.targetsInteracted) ? sa.targetsInteracted : []) {
            if (tg && !prev.targetsInteracted.includes(tg)) prev.targetsInteracted.push(tg);
          }
          prev.gazeLockedCount = Math.max(prev.gazeLockedCount, Number(sa.gazeLockedCount) || 0);
          mergedStoryArcs[sid] = prev;
        }
        for (const [pid, wp] of Object.entries(tel.worldProps || {})) {
          const prev = mergedWorldProps[pid] || { propId: pid, states: [], carriedBy: [] };
          if (wp.stateLabel && !prev.states.includes(wp.stateLabel)) prev.states.push(wp.stateLabel);
          if (wp.carriedBy && !prev.carriedBy.includes(wp.carriedBy)) prev.carriedBy.push(wp.carriedBy);
          prev.worldX = wp.worldX;
          prev.worldY = wp.worldY;
          prev.bendDeg = wp.bendDeg;
          mergedWorldProps[pid] = prev;
        }
        for (const [aidP, pRec] of Object.entries(tel.physics || {})) {
          const prev = mergedPhysics[aidP] || { actorId: aidP, medium: pRec.medium || "ground", samples: [] };
          prev.medium = pRec.medium || prev.medium;
          for (const smp of Array.isArray(pRec.samples) ? pRec.samples : []) {
            const exists = prev.samples.some((x) => Math.abs((Number(x.t) || 0) - (Number(smp.t) || 0)) < 0.02);
            if (!exists && prev.samples.length < 128) prev.samples.push(smp);
          }
          mergedPhysics[aidP] = prev;
        }
        for (const [cid, cInfo] of Object.entries(tel.celActors || {})) {
          const prev = mergedCelActors[cid] || {
            id: cid,
            sheetId: cInfo.sheetId || cid,
            frameCount: Number(cInfo.frameCount) || 0,
            activeClip: cInfo.activeClip || "",
            requestedClip: cInfo.requestedClip || "",
            distinctFrames: [],
            distinctFramesPlayed: 0,
            clipTransitionCount: 0,
            clipMismatches: [],
            screenBounds: cInfo.screenBounds || null,
            footY: cInfo.footY !== undefined ? Number(cInfo.footY) : null,
            footGroundDeltaPx: 0,
            qaPass: typeof cInfo.qaPass === "boolean" ? cInfo.qaPass : null,
          };
          prev.sheetId = cInfo.sheetId || prev.sheetId;
          prev.frameCount = Math.max(prev.frameCount || 0, Number(cInfo.frameCount) || 0);
          if (cInfo.activeClip) prev.activeClip = cInfo.activeClip;
          if (cInfo.requestedClip) prev.requestedClip = cInfo.requestedClip;
          for (const df of Array.isArray(cInfo.distinctFrames) ? cInfo.distinctFrames : []) {
            if (!prev.distinctFrames.includes(df)) prev.distinctFrames.push(df);
          }
          prev.distinctFramesPlayed = Math.max(prev.distinctFrames.length, Number(cInfo.distinctFramesPlayed) || 0);
          prev.clipTransitionCount = Math.max(prev.clipTransitionCount || 0, Number(cInfo.clipTransitionCount) || 0);
          for (const mm of Array.isArray(cInfo.clipMismatches) ? cInfo.clipMismatches : []) {
            if (mm && mm.requested && !prev.clipMismatches.some((x) => x.requested === mm.requested && x.resolved === mm.resolved)) {
              prev.clipMismatches.push(mm);
            }
          }
          if (cInfo.screenBounds) prev.screenBounds = cInfo.screenBounds;
          if (cInfo.footY !== undefined && cInfo.footY !== null) prev.footY = Number(cInfo.footY);
          prev.footGroundDeltaPx = Math.max(prev.footGroundDeltaPx || 0, Number(cInfo.footGroundDeltaPx) || 0);
          if (typeof cInfo.qaPass === "boolean") prev.qaPass = cInfo.qaPass;
          mergedCelActors[cid] = prev;
        }
      }

      const activeMeshes = Object.values(mergedMeshes).filter((m) => Number(m.maxDisplacementPx || 0) >= 1.5);
      const activeMeshCount = activeMeshes.length;
      const maxMeshDisplacementPx = Number(
        activeMeshes.reduce((mx, m) => Math.max(mx, Number(m.maxDisplacementPx) || 0), 0).toFixed(2)
      );

      let trueArticulatedBoneCount = 0;
      const actorLifeProfiles = [];
      for (const aid of actorIds) {
        const obs = actorSnapshots.map((sn) => sn.actors && sn.actors[aid]).filter(Boolean);
        const firstObs = obs[0] || {};
        if (firstObs.depthPlane) depthPlaneSet.add(firstObs.depthPlane);

        // Inspect DOM bone transforms across snapshots
        const boneIdsForActor = new Set();
        for (const oItem of obs) {
          Object.keys(oItem.bones || {}).forEach((b) => boneIdsForActor.add(b));
        }
        const rigRec = mergedRigs[aid];
        if (rigRec && rigRec.bones) {
          Object.keys(rigRec.bones).forEach((b) => boneIdsForActor.add(b));
        }
        const boneIds = Array.from(boneIdsForActor);
        const movingBoneSet = new Set();
        for (const bid of boneIds) {
          const bObs = obs.map((oItem) => oItem.bones && oItem.bones[bid]).filter(Boolean);
          const rotVals = bObs.map((b) => Number(b.rot) || 0);
          const rotSpan = rotVals.length ? Math.max(...rotVals) - Math.min(...rotVals) : 0;
          const tfChanged = bObs.some((b, idx) => idx > 0 && b.transform !== bObs[0].transform);
          if (rotSpan >= 2.0 || tfChanged) {
            movingBoneSet.add(bid);
          }
        }
        let hasFollowThrough = Boolean(rigRec && rigRec.impulseCount > 0);
        if (rigRec && rigRec.bones) {
          for (const [bid, b] of Object.entries(rigRec.bones)) {
            if (Math.abs((b.maxRot || 0) - (b.minRot || 0)) >= 2.0) {
              movingBoneSet.add(bid);
            }
          }
          if (movingBoneSet.size >= 2) hasFollowThrough = true;
        }
        const movingBoneIds = Array.from(movingBoneSet);
        const staticBoneIds = boneIds.filter((bid) => !movingBoneSet.has(bid));
        const movingBoneCount = movingBoneIds.length;
        trueArticulatedBoneCount += movingBoneCount;

        const actorMeshes = activeMeshes.filter((m) => m.actorId === aid || m.meshId === aid);
        const actorMaxMeshDisp = Number(
          actorMeshes.reduce((mx, m) => Math.max(mx, Number(m.maxDisplacementPx) || 0), 0).toFixed(2)
        );
        const modeSet = new Set();
        for (const am of actorMeshes) {
          for (const md of Array.isArray(am.modes) ? am.modes : []) modeSet.add(md);
        }
        if (actorMeshes.length > 0 && modeSet.size >= 2) hasFollowThrough = true;
        const trackRec = mergedActorTracks[aid] || null;
        const meshPhase = actorMeshes.length && Number.isFinite(Number(actorMeshes[0].phaseOffset)) ? Number(actorMeshes[0].phaseOffset) : null;
        const meshHz = actorMeshes.length && Number.isFinite(Number(actorMeshes[0].avgHz)) ? Number(actorMeshes[0].avgHz) : null;
        const phaseSignature =
          trackRec && Number.isFinite(Number(trackRec.phaseSeed))
            ? Number(trackRec.phaseSeed)
            : rigRec && Number.isFinite(Number(rigRec.phaseSignature))
              ? Number(rigRec.phaseSignature)
              : meshPhase;
        const avgHz =
          rigRec && Number.isFinite(Number(rigRec.avgHz))
            ? Number(rigRec.avgHz)
            : meshHz;
        const domTravelPx = obs.reduce((mx, oItem) => Math.max(mx, Math.hypot((oItem.cx || 0) - (firstObs.cx || 0), (oItem.cy || 0) - (firstObs.cy || 0))), 0);
        const travelPx = Number(Math.max(domTravelPx, trackRec ? Number(trackRec.travelPx) || 0 : 0).toFixed(1));

        const travelMoved = obs.some((oItem, idx) => idx > 0 && (Math.hypot(oItem.cx - firstObs.cx, oItem.cy - firstObs.cy) >= 14 || oItem.transform !== firstObs.transform))
          ? 1
          : 0;
        const effectiveDof = movingBoneCount + modeSet.size + (travelMoved ? 1 : 0);

        actorLifeProfiles.push({
          id: aid,
          kind: firstObs.kind || "",
          role: (trackRec && trackRec.role) || firstObs.role || "",
          anatomy: firstObs.anatomy || "",
          depthPlane: firstObs.depthPlane || "",
          boneCount: boneIds.length,
          boneIds,
          movingBoneCount,
          movingBoneIds,
          staticBoneIds,
          pinLocked: Boolean(rigRec && rigRec.pinLocked),
          pinnedBoneCount: rigRec ? Number(rigRec.pinnedBoneCount || 0) : 0,
          detachedPinCount: rigRec ? Number(rigRec.detachedPinCount || 0) : 0,
          maxPinDriftPx: rigRec ? Number(rigRec.maxPinDriftPx || 0) : 0,
          articulatedLayerCount: rigRec ? Number(rigRec.articulatedLayerCount || 0) : 0,
          ikFootPlantRatio: rigRec && rigRec.ikFootPlantRatio !== undefined ? rigRec.ikFootPlantRatio : null,
          meshMaxDisplacementPx: actorMaxMeshDisp,
          meshModes: Array.from(modeSet),
          effectiveDof,
          hasFollowThrough,
          travelPx,
          phaseSignature,
          avgHz,
          statesUsed: trackRec && Array.isArray(trackRec.statesUsed) ? trackRec.statesUsed : [],
        });
      }

      const interactionCount = Object.values(mergedInteractions).filter((it) => it.active || Number(it.maxIntensity || 0) >= 0.12).length;
      const ecosystemCount = Object.keys(mergedEcosystems).length;
      const depthPlanes = Array.from(depthPlaneSet);
      const livingEntityCount = actorIds.size + ecosystemCount;

      const parallaxList = Object.values(mergedParallaxLayers);
      const parallaxLayerCount = parallaxList.length;
      const parallaxValues = parallaxList.map((l) => Number(l.parallax)).filter(Number.isFinite);
      const parallaxSpread =
        parallaxValues.length >= 2
          ? Number((Math.max(...parallaxValues) - Math.min(...parallaxValues)).toFixed(3))
          : 0;

      // Measure synchronized unison waving across multi-actor scenes (>=3 actors with timing telemetry)
      let unisonSyncScore = null;
      const timingProfiles = actorLifeProfiles.filter(
        (p) => p.kind !== "prop" && (Number.isFinite(Number(p.phaseSignature)) || Number.isFinite(Number(p.avgHz)))
      );
      if (actorLifeProfiles.length >= 3 && timingProfiles.length >= 3) {
        let syncPairs = 0;
        let totalPairs = 0;
        for (let i = 0; i < timingProfiles.length; i++) {
          for (let j = i + 1; j < timingProfiles.length; j++) {
            const a = timingProfiles[i];
            const b = timingProfiles[j];
            totalPairs++;
            const phaseClose =
              Number.isFinite(Number(a.phaseSignature)) && Number.isFinite(Number(b.phaseSignature))
                ? Math.abs(Number(a.phaseSignature) - Number(b.phaseSignature)) < 0.15
                : true;
            const hzClose =
              Number.isFinite(Number(a.avgHz)) && Number.isFinite(Number(b.avgHz))
                ? Math.abs(Number(a.avgHz) - Number(b.avgHz)) < 0.08
                : true;
            const bothLowTravel = Number(a.travelPx || 0) < 30 && Number(b.travelPx || 0) < 30;
            if (phaseClose && hzClose && bothLowTravel) syncPairs++;
          }
        }
        unisonSyncScore = totalPairs > 0 ? Number((syncPairs / totalPairs).toFixed(3)) : 0;
      }

      const hasVerifiedCelLiving = Object.values(mergedCelActors).some((ca) => {
        if (!ca || typeof ca !== "object") return false;
        const df = Number(
          ca.distinctFramesPlayed !== undefined
            ? ca.distinctFramesPlayed
            : (Array.isArray(ca.distinctFrames) ? ca.distinctFrames.length : 0)
        );
        return Number(ca.frameCount || 0) >= 4 && df >= 3 && ca.qaPass === true;
      });
      const hasLivingMotion = Boolean(
        trueArticulatedBoneCount >= 2 ||
        (activeMeshCount >= 1 && maxMeshDisplacementPx >= 2.0) ||
        (movingActorCount >= 1 && realArticulatedPartChanges >= 2) ||
        hasVerifiedCelLiving ||
        (actorIds.size === 0 && maxCanvasCount > 0)
      );

      // Detect significant visual motion shifts across 2s cadence samples
      const detectedShiftSecs = [];
      for (let i = 1; i < cadenceSnapshots.length; i++) {
        const prev = cadenceSnapshots[i - 1];
        const cur = cadenceSnapshots[i];
        let shifted = false;
        for (const aid of Object.keys(cur.actors || {})) {
          const a0 = prev.actors && prev.actors[aid];
          const a1 = cur.actors[aid];
          if (!a0 || !a1) continue;
          const dist = Math.hypot(a1.cx - a0.cx, a1.cy - a0.cy);
          if (dist >= 22 || a1.transform !== a0.transform) {
            shifted = true;
            break;
          }
        }
        if (!shifted) {
          for (const pid of Object.keys(cur.parts || {})) {
            if (prev.parts && prev.parts[pid] !== undefined && prev.parts[pid] !== cur.parts[pid]) {
              shifted = true;
              break;
            }
          }
        }
        if (!shifted && prev.bgTransform !== cur.bgTransform) {
          shifted = true;
        }
        if (shifted) {
          detectedShiftSecs.push(Number(cur.sec || 0));
        }
      }

      const rawBeats = [
        ...stageVisualBeats.map((x) => Number(x)).filter((x) => Number.isFinite(x)),
        ...stageMotionCues.filter((c) => c && c.matched).map((c) => Number(c.atSec)).filter((x) => Number.isFinite(x)),
        ...detectedShiftSecs,
      ]
        .map((x) => Number(Math.max(0, Math.min(durationSec, x)).toFixed(2)))
        .sort((a, b) => a - b);

      const visualBeats = [];
      for (const b of rawBeats) {
        if (!visualBeats.length || b - visualBeats[visualBeats.length - 1] >= 0.4) {
          visualBeats.push(b);
        }
      }
      const beatBoundaries = [0, ...visualBeats, Number(durationSec.toFixed(2))];
      let maxVisualStaticGapSec = 0;
      for (let i = 1; i < beatBoundaries.length; i++) {
        maxVisualStaticGapSec = Math.max(maxVisualStaticGapSec, beatBoundaries[i] - beatBoundaries[i - 1]);
      }
      maxVisualStaticGapSec = Number(maxVisualStaticGapSec.toFixed(2));

      const matchedCues = stageMotionCues.filter((c) => c && c.matched && Number.isFinite(Number(c.atSec)));
      let cueMotionAlignment = {
        checked: matchedCues.length > 0 && detectedShiftSecs.length > 0,
        totalCues: matchedCues.length,
        alignedCount: 0,
        maxDeltaSec: 0,
      };
      if (cueMotionAlignment.checked) {
        let maxD = 0;
        let aligned = 0;
        for (const cue of matchedCues) {
          const at = Number(cue.atSec);
          let nearest = Infinity;
          for (const sSec of detectedShiftSecs) {
            nearest = Math.min(nearest, Math.abs(sSec - at));
          }
          if (Number.isFinite(nearest)) {
            maxD = Math.max(maxD, nearest);
            if (nearest <= 1.8) aligned++;
          }
        }
        cueMotionAlignment.alignedCount = aligned;
        cueMotionAlignment.maxDeltaSec = Number((Number.isFinite(maxD) ? maxD : 0).toFixed(2));
      }

      const usesWordSync = Boolean(
        stageMotionCues.length > 0 ||
          /__WORDS__|__VIDEO_GRAPH__|cuePhase|cuePulse|findWordTime|stepSyncedPoseSwap|stepCameraBeats|stepShotCut|stepDisneyPose|cueProg/.test(html)
      );

      // Scooby-Doo Sniff Test DOM metrics
      let maxPowerpointChromeCount = 0;
      let sumChromeAreaPct = 0;
      let maxOverlayTextWords = 0;
      for (const sn of actorSnapshots) {
        maxPowerpointChromeCount = Math.max(maxPowerpointChromeCount, Number(sn && sn.powerpointChromeCount) || 0);
        sumChromeAreaPct += Number(sn && sn.chromeAreaPct) || 0;
        maxOverlayTextWords = Math.max(maxOverlayTextWords, Number(sn && sn.overlayTextWords) || 0);
      }
      const chromeAreaPct = actorSnapshots.length ? Number((sumChromeAreaPct / actorSnapshots.length).toFixed(2)) : 0;

      const shotSequence = [];
      let prevShot = "";
      let shotCutCount = 0;
      const distinctShotsSet = new Set();
      let celStateTransitions = 0;
      const prevCelByKey = new Map();
      const celActiveKeys = new Set();
      const prevPoseSigByActor = new Map();
      for (const sn of allStateSnaps) {
        const sId = String((sn && sn.shotId) || "").trim();
        if (sId) {
          distinctShotsSet.add(sId);
          if (prevShot && prevShot !== sId) shotCutCount++;
          if (!prevShot || prevShot !== sId) shotSequence.push(sId);
          prevShot = sId;
        }
        const csMap = (sn && sn.celStates) || {};
        for (const [k, v] of Object.entries(csMap)) {
          const val = String(v || "");
          if (!val) continue;
          if (prevCelByKey.has(k) && prevCelByKey.get(k) !== val) {
            celStateTransitions++;
            celActiveKeys.add(k);
          }
          prevCelByKey.set(k, val);
        }
        const actMap = (sn && sn.actors) || {};
        for (const [aid, aInfo] of Object.entries(actMap)) {
          const sig = String((aInfo && aInfo.visiblePoseSig) || "");
          if (!sig) continue;
          if (prevPoseSigByActor.has(aid) && prevPoseSigByActor.get(aid) !== sig) {
            if (!csMap[`actor:${aid}`]) celStateTransitions++;
            celActiveKeys.add(`actor:${aid}`);
          }
          prevPoseSigByActor.set(aid, sig);
        }
      }

      const maxPinDriftPxGlobal = Number(
        actorLifeProfiles.reduce((mx, p) => Math.max(mx, Number(p.maxPinDriftPx || 0)), 0).toFixed(2)
      );
      const detachedPinCountGlobal = actorLifeProfiles.reduce((sum, p) => sum + Number(p.detachedPinCount || 0), 0);

      const spatialProfiles = Object.values(mergedSpatial);
      const maxFootGroundErrorPxGlobal = Number(
        spatialProfiles.reduce((mx, s) => Math.max(mx, Number(s.alwaysGroundErrorPx || 0)), 0).toFixed(2)
      );
      const floatingActorCountGlobal = spatialProfiles.filter(
        (s) => s.locomotion === "ground-walker" && Number(s.alwaysGroundErrorPx || 0) > 14
      ).length;

      // Cross-actor anti-metronome correlation across homeostatic lifeSignals (linearly detrended)
      const lifeSignalProfiles = Object.values(mergedLifeSignals);
      let maxPairwiseActorSync = null;
      if (lifeSignalProfiles.length >= 2) {
        const detrend = (arr, n) => {
          const xMean = (n - 1) * 0.5;
          let yMean = 0;
          for (let k = 0; k < n; k++) yMean += arr[k];
          yMean /= n;
          let sxx = 0;
          let sxy = 0;
          for (let k = 0; k < n; k++) {
            const dx = k - xMean;
            sxx += dx * dx;
            sxy += dx * (arr[k] - yMean);
          }
          const slope = sxx > 1e-9 ? sxy / sxx : 0;
          const out = new Array(n);
          for (let k = 0; k < n; k++) out[k] = arr[k] - (yMean + slope * (k - xMean));
          return out;
        };
        let maxAbsCorr = 0;
        let compared = 0;
        for (let i = 0; i < lifeSignalProfiles.length; i++) {
          for (let j = i + 1; j < lifeSignalProfiles.length; j++) {
            const rawA = lifeSignalProfiles[i].samples || [];
            const rawB = lifeSignalProfiles[j].samples || [];
            const n = Math.min(rawA.length, rawB.length);
            if (n < 6) continue;
            const a = detrend(rawA, n);
            const b = detrend(rawB, n);
            let num = 0;
            let da = 0;
            let db = 0;
            for (let k = 0; k < n; k++) {
              num += a[k] * b[k];
              da += a[k] * a[k];
              db += b[k] * b[k];
            }
            if (da > 1e-6 && db > 1e-6) {
              const corr = Math.abs(num / Math.sqrt(da * db));
              if (corr > maxAbsCorr) maxAbsCorr = corr;
              compared++;
            }
          }
        }
        if (compared > 0) maxPairwiseActorSync = Number(maxAbsCorr.toFixed(3));
      }

      const storyArcProfiles = Object.values(mergedStoryArcs);
      const worldPropProfiles = Object.values(mergedWorldProps);
      const physicsFluidity = evaluateScenePhysicsFluidity(mergedPhysics, { rigMap: mergedRigs });
      const craftSoul = evaluateSceneCraftSoul(mergedCraft, {
        physics: mergedPhysics,
        interactions: mergedInteractions,
        durationSec,
        shotSequence,
      });
      const aimlessActorIds = Array.from(actorIds).filter((aid) => {
        const arc = mergedStoryArcs[aid];
        return !arc || !arc.goal || (arc.beatsVisited || []).length < 2 || (arc.targetsInteracted || []).length < 1;
      });

      const domReport = {
        domErrors,
        durationSec: Number(Number(durationSec || 0).toFixed(3)),
        captionText: (domProbe && domProbe.captionText) || "",
        expectedCaptionText: (domProbe && domProbe.expectedCaptionText) || "",
        captionCorrupt: Boolean(domProbe && domProbe.captionCorrupt),
        viewportOverflows: (domProbe && domProbe.viewportOverflows) || [],
        layoutOverlaps: (domProbe && domProbe.layoutOverlaps) || [],
        styleCohesion: (domProbe && domProbe.styleCohesion) || null,
        actorCount: actorIds.size,
        movingActorCount,
        articulatedPartChanges,
        realArticulatedPartChanges,
        trueArticulatedBoneCount,
        detachedPinCount: detachedPinCountGlobal,
        maxPinDriftPx: maxPinDriftPxGlobal,
        spatialProfiles,
        maxFootGroundErrorPx: maxFootGroundErrorPxGlobal,
        floatingActorCount: floatingActorCountGlobal,
        lifeSignalProfiles,
        maxPairwiseActorSync,
        storyArcProfiles,
        worldPropProfiles,
        physicsFluidity,
        craftSoul,
        craft: {
          cadence: mergedCraft.cadence || null,
          boil: mergedCraft.boil || null,
          hitStops: Array.isArray(mergedCraft.hitStops) ? mergedCraft.hitStops : [],
          shots: Array.isArray(mergedCraft.shots) ? mergedCraft.shots : [],
        },
        celActors: Object.values(mergedCelActors),
        celActorCount: Object.keys(mergedCelActors).length,
        aimlessActorIds,
        activeMeshCount,
        maxMeshDisplacementPx,
        interactionCount,
        ecosystemCount,
        livingEntityCount,
        depthPlanes,
        parallaxLayerCount,
        parallaxSpread,
        unisonSyncScore,
        actorLifeProfiles,
        maxActorTravelPx,
        narrativeStateTransitions,
        staticLineupCheat,
        powerpointChromeCount: maxPowerpointChromeCount,
        chromeAreaPct,
        overlayTextWords: maxOverlayTextWords,
        shotCutCount,
        distinctShots: Array.from(distinctShotsSet),
        shotSequence,
        celStateTransitions,
        celRigActorCount: celActiveKeys.size,
        canvasCount: maxCanvasCount,
        hasLivingMotion,
        usesWordSync,
        motionCues: stageMotionCues,
        matchedCueCount: matchedCues.length,
        visualBeats,
        maxVisualStaticGapSec,
        cueMotionAlignment,
        checkedAt: new Date().toISOString(),
      };
      domAudit = domReport;
      if (!auditOnly && outMp4) {
        fs.writeFileSync(outMp4.replace(/\.mp4$/i, ".dom.json"), JSON.stringify(domReport, null, 2) + "\n", "utf8");
      }
    } catch {}
  } finally {
    await page.close().catch(() => {});
    if (assetServer) {
      await new Promise((r) => assetServer.close(() => r())).catch(() => {});
    }
  }
  if (auditOnly) {
    return { ok: true, auditOnly: true, domAudit, domErrors };
  }
  return outMp4;
}

function resolveVisualRepoLoop(visual = {}, brand = null, useBrandFallback = false) {
  const explicitUrl = String(visual.repoUrl || visual.ctaUrl || "").trim();
  const explicitHandle = String(visual.githubHandle || "").trim();
  const gh = extractGitHubInfo(explicitUrl || explicitHandle);
  const b = brand && typeof brand === "object" ? brand : null;

  let displayUrl = "";
  if (gh && gh.displayUrl) displayUrl = gh.displayUrl;
  else if (explicitUrl) displayUrl = explicitUrl.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/+$/, "");
  else if (useBrandFallback && b) displayUrl = b.displayRepoUrl || b.displayProfileUrl || "";

  let displayHandle = "";
  if (gh && gh.displayHandle) displayHandle = gh.displayHandle;
  else if (explicitHandle) displayHandle = explicitHandle.startsWith("@") ? explicitHandle : `@${explicitHandle}`;
  else if (useBrandFallback && b) displayHandle = b.displayHandle || "";

  const tagline = String(visual.repoTagline || (b && b.tagline) || "OPEN SOURCE REPO").trim();
  return { displayUrl, displayHandle, tagline };
}

/**
 * Build a spring-animated, voice-reactive kinetic HTML5 + Canvas scene.
 */
function buildKineticStageHtml(
  visual = {},
  { width = 1280, height = 720, accent = "#ef4444", durationSec = 5, brand = null, hasProxySprite = false, hasScoutSprite = false } = {}
) {
  const template = String(visual.template || "callout");
  if (template === "custom" && visual.html) return String(visual.html);
  if (ART_TEMPLATE_STYLES.includes(template)) {
    return buildArtTemplateHtml(visual, { width, height, accent, durationSec, brand, hasProxySprite, hasScoutSprite });
  }

  const title = escHtml(visual.title || "");
  const subtitle = escHtml(visual.subtitle || "");
  const kicker = escHtml(visual.kicker || "");
  const body = escHtml(visual.body || "");
  const badge = escHtml(visual.badge || "");
  const useAccent = safeAccent(visual.accent, accent);
  const items = Array.isArray(visual.items) ? visual.items : [];
  const nodes = Array.isArray(visual.nodes) ? visual.nodes : [];
  const codeLines = String(visual.code || body || "").split("\n");
  const left = visual.left && typeof visual.left === "object" ? visual.left : {};
  const right = visual.right && typeof visual.right === "object" ? visual.right : {};
  const isPortrait = height > width;

  const titleWordsHtml = String(visual.title || "")
    .split(/\s+/)
    .filter(Boolean)
    .map((w, idx, arr) => {
      const isKey = arr.length >= 4 && (idx === arr.length - 1 || idx === arr.length - 2);
      return `<span class="word-reveal ${isKey ? "word-highlight" : ""}" data-idx="${idx}">${escHtml(w)}</span>`;
    })
    .join(" ");

  const hasBgImage = Boolean(visual.bgImage || visual.src);

  let inner = "";
  if (template === "title" || template === "chapter" || template === "outro") {
    const repoLoop = resolveVisualRepoLoop(visual, brand, template === "outro");
    const showRepoCard = Boolean(repoLoop.displayUrl || repoLoop.displayHandle);
    inner = `
      <div class="editorial-hero stage-card">
        ${kicker ? `<div class="kicker anim-pop" data-at="0.0"><span class="kicker-dot"></span>${kicker}</div>` : ""}
        <h1 class="hero-title">${titleWordsHtml}</h1>
        <div class="accent-bar anim-fade" data-at="0.16"></div>
        ${subtitle ? `<p class="hero-sub anim-fade" data-at="0.22">${subtitle}</p>` : ""}
        ${
          showRepoCard
            ? `<div class="repo-loop-card anim-pop" data-at="0.28">
                <div class="repo-loop-icon">${StageKit.githubIconSvg(24)}</div>
                <div class="repo-loop-meta">
                  <div class="repo-loop-kicker">${escHtml(repoLoop.tagline)}</div>
                  <div class="repo-loop-url">${escHtml(repoLoop.displayUrl || repoLoop.displayHandle)}</div>
                </div>
                ${
                  repoLoop.displayHandle && repoLoop.displayUrl !== repoLoop.displayHandle
                    ? `<div class="repo-loop-handle">${escHtml(repoLoop.displayHandle)}</div>`
                    : ""
                }
              </div>`
            : ""
        }
        ${
          items.length
            ? `<div class="pill-row">${items
                .map((x, i) => `<span class="pill anim-stagger" data-idx="${i}" data-count="${items.length}">${escHtml(x)}</span>`)
                .join("")}</div>`
            : ""
        }
      </div>`;
  } else if (template === "bullets") {
    inner = `
      <div class="editorial-panel stage-card">
        <div class="editorial-head">
          ${kicker ? `<div class="kicker anim-pop" data-at="0.0"><span class="kicker-dot"></span>${kicker}</div>` : ""}
          <h2 class="sec-title">${titleWordsHtml}</h2>
          ${subtitle ? `<p class="sec-sub anim-fade" data-at="0.14">${subtitle}</p>` : ""}
        </div>
        <div class="bullet-grid">
          ${items
            .map(
              (item, idx) => `
            <div class="bullet-card anim-stagger" data-idx="${idx}" data-count="${items.length}">
              <div class="bullet-rail"></div>
              <div class="bullet-num">${String(idx + 1).padStart(2, "0")}</div>
              <div class="bullet-text">${escHtml(typeof item === "string" ? item : item.text || item.title || "")}</div>
            </div>`
            )
            .join("")}
        </div>
      </div>`;
  } else if (template === "diagram") {
    const flowNodes = nodes.length
      ? nodes
      : items.map((x, idx) => ({ label: typeof x === "string" ? x : x.label || `Step ${idx + 1}`, sub: x && x.sub ? x.sub : "" }));
    inner = `
      <div class="editorial-panel stage-card">
        <div class="editorial-head">
          ${kicker ? `<div class="kicker anim-pop" data-at="0.0"><span class="kicker-dot"></span>${kicker}</div>` : ""}
          <h2 class="sec-title">${titleWordsHtml}</h2>
          ${subtitle ? `<p class="sec-sub anim-fade" data-at="0.14">${subtitle}</p>` : ""}
        </div>
        <div class="flow-row">
          ${flowNodes
            .map(
              (n, i) => `
            <div class="flow-node anim-stagger" data-idx="${i}" data-count="${flowNodes.length}">
              <div class="flow-top">
                <span class="flow-step">0${i + 1}</span>
                <span class="flow-led"></span>
              </div>
              <div class="flow-label">${escHtml(typeof n === "string" ? n : n.label || "")}</div>
              ${n && n.sub ? `<div class="flow-sub">${escHtml(n.sub)}</div>` : ""}
            </div>
            ${
              i < flowNodes.length - 1
                ? `<div class="flow-link anim-stagger" data-idx="${i}" data-count="${flowNodes.length}">
                     <span class="flow-track"><span class="flow-pulse" data-link="${i}"></span></span>
                     <span class="flow-arrow">&#8594;</span>
                   </div>`
                : ""
            }`
            )
            .join("")}
        </div>
      </div>`;
  } else if (template === "code") {
    inner = `
      <div class="panel stage-card">
        ${kicker ? `<div class="kicker anim-pop" data-at="0.0">${kicker}</div>` : ""}
        <h2 class="sec-title">${titleWordsHtml}</h2>
        ${subtitle ? `<p class="sec-sub anim-fade" data-at="0.14">${subtitle}</p>` : ""}
        <pre class="code-box"><code>${codeLines
          .map(
            (ln, i) =>
              `<span class="code-line anim-stagger" data-idx="${i}" data-count="${codeLines.length}">${escHtml(ln) || " "}</span>`
          )
          .join("\n")}</code></pre>
      </div>`;
  } else if (template === "split") {
    const renderPane = (pane, idx) => `
      <div class="split-pane anim-stagger" data-idx="${idx}" data-count="2">
        ${pane.badge ? `<div class="pane-badge">${escHtml(pane.badge)}</div>` : ""}
        <h3 class="pane-title">${escHtml(pane.title || "")}</h3>
        ${pane.body ? `<p class="pane-body">${escHtml(pane.body)}</p>` : ""}
        ${
          Array.isArray(pane.items) && pane.items.length
            ? `<ul class="pane-list">${pane.items.map((x) => `<li>${escHtml(x)}</li>`).join("")}</ul>`
            : ""
        }
      </div>`;
    inner = `
      <div class="panel stage-card">
        ${kicker ? `<div class="kicker anim-pop" data-at="0.0">${kicker}</div>` : ""}
        <h2 class="sec-title">${titleWordsHtml}</h2>
        <div class="split-grid">${renderPane(left, 0)}${renderPane(right, 1)}</div>
      </div>`;
  } else {
    inner = `
      <div class="center-card stage-card">
        ${badge ? `<div class="badge-chip anim-pop" data-at="0.0">${badge}</div>` : ""}
        ${kicker ? `<div class="kicker anim-pop" data-at="0.05">${kicker}</div>` : ""}
        <h2 class="hero-title">${titleWordsHtml}</h2>
        ${subtitle ? `<p class="hero-sub anim-fade" data-at="0.2">${subtitle}</p>` : ""}
        ${body ? `<p class="callout-body anim-fade" data-at="0.32">${body}</p>` : ""}
      </div>`;
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: #040711;
    color: #f1f5f9;
    font-family: Inter, "Segoe UI", system-ui, -apple-system, sans-serif;
  }
  .canvas {
    position: relative;
    width: 100%;
    height: 100%;
    padding: ${isPortrait ? "52px 38px 96px" : "48px 72px 86px"};
    display: flex;
    align-items: center;
    justify-content: center;
    perspective: 1400px;
  }
  #bg-fx {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 0;
  }
  .editorial-hero, .editorial-panel {
    position: relative;
    z-index: 3;
    width: 100%;
    max-width: ${isPortrait ? "640px" : "1160px"};
    padding: ${isPortrait ? "26px 14px" : "20px 10px"};
  }
  .editorial-hero { text-align: left; }
  .editorial-head { margin-bottom: 22px; }
  .accent-bar {
    width: 96px;
    height: 4px;
    border-radius: 99px;
    background: linear-gradient(90deg, ${useAccent}, #38bdf8);
    box-shadow: 0 0 18px ${useAccent}99;
    margin: 14px 0 18px 0;
  }
  .center-card, .panel {
    position: relative;
    z-index: 2;
    width: 100%;
    max-width: ${isPortrait ? "650px" : "1140px"};
    background: rgba(8, 14, 29, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.24);
    border-radius: 24px;
    padding: ${isPortrait ? "36px 28px" : "42px 50px"};
    box-shadow: 0 34px 90px rgba(0, 0, 0, 0.62), 0 0 42px ${useAccent}22;
    backdrop-filter: blur(16px);
  }
  .kicker {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 800;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: ${useAccent};
    background: ${useAccent}22;
    border: 1px solid ${useAccent}66;
    padding: 6px 15px;
    border-radius: 999px;
    margin-bottom: 16px;
  }
  .kicker-dot { width: 7px; height: 7px; border-radius: 99px; background: ${useAccent}; box-shadow: 0 0 10px ${useAccent}; }
  .badge-chip {
    display: inline-block;
    font-size: 14px;
    font-weight: 700;
    padding: 6px 14px;
    border-radius: 999px;
    background: rgba(56, 189, 248, 0.18);
    border: 1px solid rgba(56, 189, 248, 0.48);
    color: #7dd3fc;
    margin-bottom: 14px;
  }
  .hero-title {
    font-size: ${isPortrait ? "48px" : "66px"};
    line-height: 1.07;
    font-weight: 900;
    letter-spacing: -0.03em;
    color: #f8fafc;
    margin-bottom: 12px;
    text-shadow: 0 10px 32px rgba(0, 0, 0, 0.78);
  }
  .word-reveal { display: inline-block; will-change: transform, opacity; }
  .word-highlight {
    background: linear-gradient(115deg, #ffffff 12%, #7dd3fc 58%, ${useAccent} 96%);
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
  .hero-sub {
    font-size: ${isPortrait ? "22px" : "26px"};
    line-height: 1.42;
    color: #cbd5e1;
    max-width: 840px;
  }
  .callout-body { margin-top: 18px; font-size: 21px; line-height: 1.5; color: #94a3b8; }
  .pill-row { margin-top: 24px; display: flex; flex-wrap: wrap; gap: 10px; }
  .pill {
    font-size: 16px;
    font-weight: 700;
    padding: 9px 17px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.85);
    border: 1px solid rgba(148, 163, 184, 0.3);
    color: #e2e8f0;
  }
  .pill.active-item {
    border-color: ${useAccent};
    background: ${useAccent}30;
    box-shadow: 0 0 22px ${useAccent}55;
    color: #fff;
  }
  .repo-loop-card {
    margin-top: 22px;
    display: inline-flex;
    align-items: center;
    gap: 16px;
    flex-wrap: wrap;
    padding: 16px 22px;
    border-radius: 18px;
    background: rgba(15, 23, 42, 0.90);
    border: 1.5px solid ${useAccent}88;
    box-shadow: 0 20px 46px rgba(0, 0, 0, 0.56), 0 0 24px ${useAccent}26;
    max-width: 100%;
  }
  .repo-loop-icon {
    display: flex; align-items: center; justify-content: center;
    width: 44px; height: 44px; border-radius: 12px;
    background: ${useAccent}24; border: 1px solid ${useAccent}66; color: ${useAccent};
  }
  .repo-loop-meta { display: flex; flex-direction: column; gap: 3px; text-align: left; }
  .repo-loop-kicker { font-size: 11px; font-weight: 800; letter-spacing: 0.14em; text-transform: uppercase; color: #7dd3fc; }
  .repo-loop-url { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: ${isPortrait ? "18px" : "24px"}; font-weight: 800; color: #ffffff; word-break: break-all; }
  .repo-loop-handle {
    padding: 7px 14px; border-radius: 999px;
    font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 15px; font-weight: 700;
    background: ${useAccent}24; border: 1px solid ${useAccent}77; color: #fde68a;
  }
  .sec-title { font-size: ${isPortrait ? "36px" : "48px"}; font-weight: 900; letter-spacing: -0.025em; margin-bottom: 8px; text-shadow: 0 8px 26px rgba(0, 0, 0, 0.72); }
  .sec-sub { font-size: 21px; color: #cbd5e1; margin-bottom: 18px; }
  .bullet-grid { display: grid; grid-template-columns: ${isPortrait ? "1fr" : "1fr 1fr"}; gap: 16px; margin-top: 18px; }
  .bullet-card {
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: flex-start;
    gap: 16px;
    padding: 22px 24px;
    border-radius: 18px;
    background: rgba(8, 14, 29, 0.78);
    border: 1px solid rgba(148, 163, 184, 0.24);
    backdrop-filter: blur(14px);
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5);
  }
  .bullet-rail {
    position: absolute;
    left: 0; top: 0; bottom: 0; width: 4px;
    background: linear-gradient(180deg, ${useAccent}, #38bdf8);
    opacity: 0.38;
  }
  .bullet-card.active-item, .flow-node.active-item, .split-pane.active-item {
    border-color: ${useAccent};
    background: rgba(15, 23, 42, 0.94);
    box-shadow: 0 18px 44px rgba(0, 0, 0, 0.55), 0 0 26px ${useAccent}44;
  }
  .bullet-card.active-item .bullet-rail { opacity: 1; box-shadow: 0 0 14px ${useAccent}; }
  .bullet-num { font-size: 20px; font-weight: 900; color: ${useAccent}; min-width: 34px; font-family: monospace; }
  .bullet-text { font-size: 21px; line-height: 1.38; color: #f1f5f9; font-weight: 600; }
  .flow-row {
    margin-top: 24px;
    width: 100%;
    display: flex;
    flex-direction: ${isPortrait ? "column" : "row"};
    align-items: stretch;
    justify-content: space-between;
    gap: 8px;
  }
  .flow-node {
    flex: 1 1 0;
    min-width: 0;
    width: ${isPortrait ? "100%" : "auto"};
    padding: 18px 14px;
    border-radius: 18px;
    background: rgba(8, 14, 29, 0.80);
    border: 1px solid rgba(148, 163, 184, 0.26);
    backdrop-filter: blur(14px);
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
    text-align: left;
  }
  .flow-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
  .flow-step { font-size: 13px; font-weight: 800; color: ${useAccent}; letter-spacing: 0.1em; font-family: monospace; }
  .flow-led { width: 8px; height: 8px; border-radius: 99px; background: #38bdf8; box-shadow: 0 0 10px #38bdf8; }
  .flow-node.active-item .flow-led { background: ${useAccent}; box-shadow: 0 0 12px ${useAccent}; }
  .flow-label { font-size: 21px; font-weight: 800; color: #f8fafc; }
  .flow-sub { margin-top: 6px; font-size: 14px; color: #94a3b8; }
  .bg-art-wrap {
    position: absolute; inset: 0; z-index: 0; overflow: hidden; pointer-events: none;
  }
  .bg-art-img {
    width: 100%; height: 100%; object-fit: cover; opacity: 0.36;
    filter: blur(1.5px) saturate(1.15); transform: scale(1.06);
  }
  .bg-art-vignette {
    position: absolute; inset: 0;
    background: radial-gradient(circle at 50% 45%, rgba(4, 7, 17, 0.25) 0%, rgba(4, 7, 17, 0.90) 85%);
  }
  .flow-link {
    display: flex;
    align-items: center;
    gap: 4px;
    position: relative;
    min-width: ${isPortrait ? "24px" : "36px"};
  }
  .flow-track {
    position: relative;
    width: ${isPortrait ? "4px" : "24px"};
    height: ${isPortrait ? "18px" : "4px"};
    border-radius: 99px;
    background: rgba(148, 163, 184, 0.25);
    overflow: hidden;
  }
  .flow-pulse {
    position: absolute;
    left: 0; top: 0;
    width: 10px; height: 100%;
    border-radius: 99px;
    background: ${useAccent};
    box-shadow: 0 0 10px ${useAccent};
  }
  .flow-arrow { font-size: 24px; font-weight: 800; color: ${useAccent}; transform: ${isPortrait ? "rotate(90deg)" : "none"}; }
  .code-box {
    margin-top: 16px;
    padding: 22px 24px;
    border-radius: 16px;
    background: #020617;
    border: 1px solid rgba(56, 189, 248, 0.35);
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 19px;
    line-height: 1.5;
    color: #bae6fd;
    white-space: pre-wrap;
  }
  .code-line { display: block; padding: 1px 6px; border-radius: 6px; }
  .code-line.active-item { background: rgba(56, 189, 248, 0.14); color: #f0f9ff; }
  .split-grid { display: grid; grid-template-columns: ${isPortrait ? "1fr" : "1fr 1fr"}; gap: 20px; margin-top: 20px; }
  .split-pane { padding: 24px; border-radius: 18px; background: rgba(30, 41, 59, 0.8); border: 1px solid rgba(148, 163, 184, 0.24); }
  .pane-badge { display: inline-block; font-size: 13px; font-weight: 700; color: ${useAccent}; margin-bottom: 10px; text-transform: uppercase; letter-spacing: 0.08em; }
  .pane-title { font-size: 24px; font-weight: 700; margin-bottom: 10px; }
  .pane-body { font-size: 18px; color: #cbd5e1; line-height: 1.45; }
  .pane-list { margin-top: 10px; padding-left: 20px; font-size: 18px; color: #cbd5e1; line-height: 1.5; }
  .hud-bottom {
    position: absolute;
    left: 40px;
    right: 40px;
    bottom: 20px;
    z-index: 3;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
  }
  .waveform {
    display: flex;
    align-items: flex-end;
    gap: 4px;
    height: 30px;
  }
  .wf-bar {
    width: 5px;
    height: 6px;
    border-radius: 99px;
    background: linear-gradient(180deg, #38bdf8, ${useAccent});
  }
  .live-caption {
    flex: 1;
    text-align: right;
    font-size: 17px;
    font-weight: 600;
    color: rgba(241, 245, 249, 0.9);
    text-shadow: 0 2px 10px rgba(0,0,0,0.8);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
</head>
<body>
  <div class="canvas">
    <canvas id="bg-fx" width="${width}" height="${height}"></canvas>
    ${hasBgImage ? `<div class="bg-art-wrap"><img class="bg-art-img" id="bg-art-img" src="/bg.img" alt="" /><div class="bg-art-vignette"></div></div>` : ""}
    ${inner}
    <div class="hud-bottom">
      <div class="waveform" id="wf"></div>
      <div class="live-caption" id="live-cap"></div>
    </div>
  </div>
<script>
  const ACCENT = ${JSON.stringify(useAccent)};
  const W = ${width};
  const H = ${height};
  const DUR = ${Number(durationSec) || 5};
  const canvas = document.getElementById("bg-fx");
  const ctx = canvas.getContext("2d");
  const particles = Array.from({ length: 42 }, (_, i) => ({
    x: ((i * 197) % 1000) / 1000,
    y: ((i * 353) % 1000) / 1000,
    r: 1.5 + (i % 4) * 1.1,
    vx: ((i % 7) - 3) * 0.012,
    vy: -0.018 - (i % 5) * 0.008,
    hue: i % 3 === 0 ? ACCENT : "#38bdf8",
  }));

  const wf = document.getElementById("wf");
  const wfBars = [];
  for (let i = 0; i < 24; i++) {
    const b = document.createElement("div");
    b.className = "wf-bar";
    wf.appendChild(b);
    wfBars.push(b);
  }

  function springOut(x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const c4 = (2 * Math.PI) / 3;
    return 1 - Math.pow(2, -9 * x) * Math.cos(x * Math.PI * 2.2) * (1 - x);
  }

  window.__seek = function (t, p, amp) {
    const energy = 0.25 + (amp || 0) * 1.25;

    // 1. Draw living aurora + perspective grid + drifting particles
    ctx.clearRect(0, 0, W, H);
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#040711");
    g.addColorStop(0.55, "#0a1124");
    g.addColorStop(1, "#050915");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // Drifting radial glow orbs
    const orb1x = W * (0.2 + Math.sin(t * 0.55) * 0.08);
    const orb1y = H * (0.24 + Math.cos(t * 0.45) * 0.06);
    const r1 = ctx.createRadialGradient(orb1x, orb1y, 10, orb1x, orb1y, W * (0.42 + (amp || 0) * 0.08));
    r1.addColorStop(0, ACCENT + "44");
    r1.addColorStop(1, "transparent");
    ctx.fillStyle = r1;
    ctx.fillRect(0, 0, W, H);

    const orb2x = W * (0.82 + Math.cos(t * 0.4) * 0.07);
    const orb2y = H * (0.76 + Math.sin(t * 0.5) * 0.07);
    const r2 = ctx.createRadialGradient(orb2x, orb2y, 10, orb2x, orb2y, W * 0.45);
    r2.addColorStop(0, "rgba(56, 189, 248, 0.24)");
    r2.addColorStop(1, "transparent");
    ctx.fillStyle = r2;
    ctx.fillRect(0, 0, W, H);

    // Scrolling subtle tech grid
    const gridOff = (t * 26) % 48;
    ctx.strokeStyle = "rgba(148, 163, 184, 0.07)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = gridOff; x < W; x += 48) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = gridOff; y < H; y += 48) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();

    // Drifting glowing particles
    for (const pt of particles) {
      const px = (((pt.x + pt.vx * t) % 1) + 1) % 1 * W;
      const py = (((pt.y + pt.vy * t * energy) % 1) + 1) % 1 * H;
      ctx.globalAlpha = 0.35 + (amp || 0) * 0.45;
      ctx.fillStyle = pt.hue;
      ctx.beginPath();
      ctx.arc(px, py, pt.r * (1 + (amp || 0) * 0.45), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 2. Subtle camera entrance + optional background art slow push
    const bgArt = document.getElementById("bg-art-img");
    if (bgArt) {
      const zScale = 1.04 + p * 0.08;
      const px = Math.sin(p * Math.PI) * -16;
      bgArt.style.transform = \`translateX(\${px.toFixed(1)}px) scale(\${zScale.toFixed(4)})\`;
    }
    const card = document.querySelector(".stage-card");
    if (card) {
      const enter = springOut(Math.min(1, t / 0.5));
      const sc = 0.96 + enter * 0.04 + (amp || 0) * 0.005;
      card.style.opacity = String(Math.min(1, t / 0.22));
      card.style.transform = \`translateY(\${((1 - enter) * 14).toFixed(1)}px) scale(\${sc.toFixed(4)})\`;
    }

    // 3. Word-by-word title spring reveal
    document.querySelectorAll(".word-reveal").forEach((el) => {
      const idx = Number(el.dataset.idx || 0);
      const start = 0.04 + idx * 0.055;
      const local = Math.max(0, Math.min(1, (t - start) / 0.36));
      const sp = springOut(local);
      el.style.opacity = String(Math.min(1, local * 1.6));
      el.style.transform = \`translateY(\${((1 - sp) * 22).toFixed(1)}px)\`;
    });

    // 4. Generic pop & fade elements
    document.querySelectorAll(".anim-pop, .anim-fade").forEach((el) => {
      const at = Number(el.dataset.at || 0);
      const local = Math.max(0, Math.min(1, (t - at) / 0.42));
      const sp = springOut(local);
      el.style.opacity = String(Math.min(1, local * 1.5));
      el.style.transform = \`translateY(\${((1 - sp) * 18).toFixed(1)}px) scale(\${(0.92 + sp * 0.08).toFixed(3)})\`;
    });

    // 5. Crisp staggered reveal completing cleanly by p=0.35 so all nodes show early, with active highlight synced across duration
    const staggers = Array.from(document.querySelectorAll(".anim-stagger"));
    const uniqueCounts = new Set(staggers.map((e) => Number(e.dataset.idx || 0)));
    const totalItems = Math.max(1, uniqueCounts.size);
    const activeIdx = Math.min(totalItems - 1, Math.floor(p * totalItems));
    staggers.forEach((el) => {
      const idx = Number(el.dataset.idx || 0);
      const triggerP = 0.03 + (idx / Math.max(1, totalItems)) * 0.24;
      const local = Math.max(0, Math.min(1, (p - triggerP) / 0.10));
      const sp = springOut(local);
      el.style.opacity = String(Math.min(1, local * 1.5));
      el.style.transform = \`translateY(\${((1 - sp) * 20).toFixed(1)}px) scale(\${(0.95 + sp * 0.05).toFixed(3)})\`;
      el.classList.toggle("active-item", idx === activeIdx && p > 0.06);
    });

    // 6. Diagram link traveling light pulses
    document.querySelectorAll(".flow-pulse").forEach((pulse) => {
      const phase = ((t * 1.1 + Number(pulse.dataset.link || 0) * 0.25) % 1);
      pulse.style.left = \`\${Math.round(phase * 100)}%\`;
    });

    // 7. Voice-reactive waveform bars
    for (let i = 0; i < wfBars.length; i++) {
      const wave = 0.4 + 0.6 * Math.abs(Math.sin(t * 7.5 + i * 0.55));
      const h = 5 + Math.round((0.15 + (amp || 0) * 0.85) * wave * 24);
      wfBars[i].style.height = \`\${h}px\`;
    }

    // 8. Live synced phrase caption
    const capEl = document.getElementById("live-cap");
    if (capEl && Array.isArray(window.__WORDS__) && window.__WORDS__.length) {
      const hit = window.__WORDS__.find((s) => t >= s.start && t <= s.end + 0.25);
      capEl.textContent = hit ? hit.text : "";
    }
  };
</script>
</body>
</html>`;
}

/**
 * Build a deterministic Studio-Grade Three.js 3D scene driven by window.__seek(t, p, amp).
 * Features procedural studio PMREM reflections, multi-part beveled smartphones with live Canvas OLED HUDs,
 * a louvered GPU tower with spinning axial fans, and CatmullRom spline fiber-optic conduits.
 */
function buildThreeStageHtml(visual = {}, { width = 1280, height = 720, accent = "#ef4444", hasGlb = false } = {}) {
  const preset = String(visual.preset || "cluster-mesh");
  const title = escHtml(visual.title || "");
  const kicker = escHtml(visual.kicker || "3D LIVE ENGINE");
  const subtitle = escHtml(visual.subtitle || "");
  const hideHud = Boolean(visual.hideHud);
  const useAccent = safeAccent(visual.accent, accent);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: #03060f; font-family: Inter, system-ui, sans-serif; color: #f8fafc; }
  #gl { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .vignette {
    position: absolute; inset: 0; pointer-events: none; z-index: 2;
    background: radial-gradient(circle at 50% 45%, transparent 48%, rgba(2, 5, 13, 0.72) 100%);
  }
  .hud {
    position: absolute; left: 52px; right: 52px; bottom: 40px; z-index: 4;
    display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; pointer-events: none;
  }
  .hud-strip {
    max-width: 760px; padding: 8px 0 8px 20px;
    border-left: 4px solid ${useAccent};
    text-shadow: 0 6px 24px rgba(0, 0, 0, 0.92);
  }
  .hud-kicker {
    font-size: 12px; font-weight: 800; letter-spacing: 0.16em;
    text-transform: uppercase; color: #7dd3fc; margin-bottom: 6px;
  }
  .hud-title { font-size: 38px; font-weight: 900; line-height: 1.08; letter-spacing: -0.025em; }
  .hud-sub { margin-top: 6px; font-size: 18px; color: #cbd5e1; max-width: 640px; }
</style>
<script type="importmap">
{
  "imports": {
    "three": "/vendor/three/three.module.js",
    "three/addons/": "/vendor/three/addons/"
  }
}
</script>
</head>
<body>
  <canvas id="gl" width="${width}" height="${height}"></canvas>
  <div class="vignette"></div>
  ${
    !hideHud && (title || subtitle)
      ? `<div class="hud"><div class="hud-strip" id="hud-card">
          <div class="hud-kicker">${kicker}</div>
          ${title ? `<div class="hud-title">${title}</div>` : ""}
          ${subtitle ? `<div class="hud-sub">${subtitle}</div>` : ""}
        </div></div>`
      : ""
  }
<script type="module">
  import * as THREE from "three";

  const PRESET = ${JSON.stringify(preset)};
  const ACCENT = ${JSON.stringify(useAccent)};
  const HAS_GLB = ${JSON.stringify(Boolean(hasGlb))};

  const canvas = document.getElementById("gl");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(${width}, ${height}, false);
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.28;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x03060f);
  scene.fog = new THREE.FogExp2(0x03060f, 0.036);

  // Studio softbox reflection map via PMREMGenerator for crisp metallic/glass highlights
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x050914);
    const makePanel = (w, h, col, x, y, z, rx, ry) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide })
      );
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, 0);
      envScene.add(m);
    };
    makePanel(12, 4, 0xffffff, 0, 9, 2, Math.PI * 0.5, 0);
    makePanel(8, 6, 0x38bdf8, 10, 4, -3, 0, -Math.PI * 0.42);
    makePanel(8, 6, ACCENT, -10, 4, 3, 0, Math.PI * 0.42);
    scene.environment = pmrem.fromScene(envScene, 0.03).texture;
    pmrem.dispose();
  } catch {}

  const camera = new THREE.PerspectiveCamera(44, ${width} / ${height}, 0.1, 140);
  camera.position.set(0, 3.6, 10.4);

  const accentCol = new THREE.Color(ACCENT);
  const skyCol = new THREE.Color(0x38bdf8);

  scene.add(new THREE.AmbientLight(0x475569, 2.0));
  const keyLight = new THREE.DirectionalLight(0xf1f5f9, 2.5);
  keyLight.position.set(5, 9, 6);
  scene.add(keyLight);
  const frontFill = new THREE.DirectionalLight(0xcbd5e1, 1.55);
  frontFill.position.set(-2.5, 4.2, 9.5);
  scene.add(frontFill);
  const rim1 = new THREE.PointLight(accentCol, 22, 28);
  rim1.position.set(-5.2, 3.8, -3.5);
  scene.add(rim1);
  const rim2 = new THREE.PointLight(skyCol, 20, 28);
  rim2.position.set(5.2, 3.4, 4.2);
  scene.add(rim2);

  // Obsidian studio pedestal floor + concentric neon rings
  const floorGeo = new THREE.CircleGeometry(18, 64);
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x050914, metalness: 0.88, roughness: 0.18 });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI * 0.5;
  floorMesh.position.y = -1.65;
  scene.add(floorMesh);

  for (let r = 0; r < 3; r++) {
    const gr = new THREE.Mesh(
      new THREE.TorusGeometry(2.6 + r * 1.9, 0.018, 12, 96),
      new THREE.MeshBasicMaterial({ color: r === 1 ? ACCENT : 0x38bdf8, transparent: true, opacity: 0.38 })
    );
    gr.rotation.x = Math.PI * 0.5;
    gr.position.y = -1.63;
    scene.add(gr);
  }

  // Atmospheric starfield particles
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(500 * 3);
  for (let i = 0; i < 500; i++) {
    starPos[i * 3] = (((i * 73) % 100) / 100 - 0.5) * 30;
    starPos[i * 3 + 1] = (((i * 137) % 100) / 100) * 14 - 1.5;
    starPos[i * 3 + 2] = (((i * 211) % 100) / 100 - 0.5) * 30;
  }
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0x7dd3fc, size: 0.075, transparent: true, opacity: 0.65 }));
  scene.add(stars);

  const root = new THREE.Group();
  scene.add(root);

  let coreGroup = null;
  let coreLedMat = null;
  const fanRotors = [];
  let ring1 = null;
  let ring2 = null;
  const orbitPhones = [];
  const conduits = [];
  const packets = [];
  const waveBars = [];
  let glbPivot = null;

  function makeRoundedRectShape(w, h, r) {
    const s = new THREE.Shape();
    const x = -w / 2, y = -h / 2;
    s.moveTo(x + r, y);
    s.lineTo(x + w - r, y);
    s.quadraticCurveTo(x + w, y, x + w, y + r);
    s.lineTo(x + w, y + h - r);
    s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    s.lineTo(x + r, y + h);
    s.quadraticCurveTo(x, y + h, x, y + h - r);
    s.lineTo(x, y + r);
    s.quadraticCurveTo(x, y, x + r, y);
    return s;
  }

  function createPhoneScreenTexture(label, idx) {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 512;
    const g = c.getContext("2d");
    const col = idx % 2 === 0 ? "#38bdf8" : ACCENT;
    const grad = g.createLinearGradient(0, 0, 256, 512);
    grad.addColorStop(0, "#070c18");
    grad.addColorStop(1, "#0f172a");
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 512);
    // Glow orb
    const rg = g.createRadialGradient(128, 180, 10, 128, 180, 130);
    rg.addColorStop(0, col + "55");
    rg.addColorStop(1, "transparent");
    g.fillStyle = rg;
    g.fillRect(0, 0, 256, 512);
    // Header status pill
    g.fillStyle = "rgba(15,23,42,0.9)";
    g.strokeStyle = col;
    g.lineWidth = 2;
    g.beginPath();
    g.roundRect(24, 34, 208, 42, 12);
    g.fill();
    g.stroke();
    g.fillStyle = "#10b981";
    g.beginPath();
    g.arc(46, 55, 6, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#f8fafc";
    g.font = "bold 18px Inter, system-ui, sans-serif";
    g.fillText(label, 62, 61);
    // Telemetry waveform bars
    for (let b = 0; b < 14; b++) {
      const bh = 24 + ((b * 37 + idx * 29) % 90);
      g.fillStyle = b % 3 === 0 ? ACCENT : "#38bdf8";
      g.fillRect(28 + b * 14, 240 - bh * 0.5, 9, bh);
    }
    // Metric cards
    g.fillStyle = "rgba(30,41,59,0.85)";
    g.beginPath();
    g.roundRect(24, 320, 208, 66, 12);
    g.fill();
    g.fillStyle = "#94a3b8";
    g.font = "600 14px monospace";
    g.fillText("TAILSCALE · RUNIT", 40, 346);
    g.fillStyle = "#f8fafc";
    g.font = "bold 20px monospace";
    g.fillText("ONLINE · 1.2W", 40, 372);
    // Bottom accent bar
    g.fillStyle = col;
    g.fillRect(72, 476, 112, 6);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function createGpuMonolith() {
    const tower = new THREE.Group();
    const brushedMetal = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.92, roughness: 0.24 });
    const darkGlass = new THREE.MeshStandardMaterial({ color: 0x050912, metalness: 0.35, roughness: 0.08 });
    const copperMat = new THREE.MeshStandardMaterial({ color: 0xd97706, emissive: 0x9a3412, emissiveIntensity: 0.45, metalness: 0.92, roughness: 0.22 });
    coreLedMat = new THREE.MeshStandardMaterial({ color: ACCENT, emissive: accentCol, emissiveIntensity: 1.5, metalness: 0.3, roughness: 0.2 });

    // Beveled brushed-aluminum main chassis
    const chassisShape = makeRoundedRectShape(1.55, 1.55, 0.16);
    const chassisGeo = new THREE.ExtrudeGeometry(chassisShape, { depth: 2.65, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 3 });
    chassisGeo.rotateX(Math.PI * 0.5);
    chassisGeo.translate(0, 1.32, 0);
    tower.add(new THREE.Mesh(chassisGeo, brushedMetal));

    // Recessed front & back dark glass viewports
    const glassFront = new THREE.Mesh(new THREE.BoxGeometry(1.12, 2.32, 1.7), darkGlass);
    tower.add(glassFront);

    // Copper heatpipes & glowing louvered heatsink stack
    for (let f = 0; f < 11; f++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.045, 1.26), copperMat);
      fin.position.y = -0.95 + f * 0.19;
      tower.add(fin);
    }

    // Twin spinning axial fans stacked behind front glass
    for (let fy of [-0.48, 0.48]) {
      const fanRing = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.035, 12, 32), brushedMetal);
      fanRing.position.set(0, fy, 0.87);
      tower.add(fanRing);

      const rotor = new THREE.Group();
      rotor.position.set(0, fy, 0.86);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 18), coreLedMat);
      hub.rotation.x = Math.PI * 0.5;
      rotor.add(hub);
      for (let b = 0; b < 7; b++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.28, 0.015), brushedMetal);
        const a = (b / 7) * Math.PI * 2;
        blade.position.set(Math.cos(a) * 0.19, Math.sin(a) * 0.19, 0);
        blade.rotation.z = a;
        blade.rotation.y = 0.42;
        rotor.add(blade);
      }
      tower.add(rotor);
      fanRotors.push(rotor);
    }

    // Vertical spine status LED strips
    for (let sx of [-0.72, 0.72]) {
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.045, 2.38, 0.045), coreLedMat);
      led.position.set(sx, 0, 0.78);
      tower.add(led);
    }
    return tower;
  }

  function createDetailedPhone(label, idx) {
    const g = new THREE.Group();
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.94, roughness: 0.2 });
    const shape = makeRoundedRectShape(0.66, 1.32, 0.09);
    const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.075, bevelEnabled: true, bevelThickness: 0.016, bevelSize: 0.014, bevelSegments: 3 });
    bodyGeo.translate(0, 0, -0.0375);
    g.add(new THREE.Mesh(bodyGeo, frameMat));

    const scrMat = new THREE.MeshStandardMaterial({
      map: createPhoneScreenTexture(label, idx),
      emissiveMap: createPhoneScreenTexture(label, idx),
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.95,
      metalness: 0.15,
      roughness: 0.08,
    });
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 1.22), scrMat);
    scr.position.z = 0.056;
    g.add(scr);

    // Rear triple-camera bump for 360-degree realism
    const camBump = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.30, 0.028), new THREE.MeshStandardMaterial({ color: 0x090d16, metalness: 0.7, roughness: 0.15 }));
    camBump.position.set(-0.14, 0.42, -0.056);
    g.add(camBump);
    for (let li = 0; li < 3; li++) {
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.018, 16), frameMat);
      lens.rotation.x = Math.PI * 0.5;
      lens.position.set(li === 2 ? -0.09 : -0.19, li === 0 ? 0.49 : li === 1 ? 0.36 : 0.42, -0.072);
      g.add(lens);
    }
    return g;
  }

  function buildClusterMesh() {
    coreGroup = createGpuMonolith();
    root.add(coreGroup);

    ring1 = new THREE.Mesh(
      new THREE.TorusGeometry(2.35, 0.032, 16, 96),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: skyCol, emissiveIntensity: 1.3, metalness: 0.85, roughness: 0.18 })
    );
    root.add(ring1);

    ring2 = new THREE.Mesh(
      new THREE.TorusGeometry(2.92, 0.025, 16, 96),
      new THREE.MeshStandardMaterial({ color: ACCENT, emissive: accentCol, emissiveIntensity: 1.25, metalness: 0.85, roughness: 0.18 })
    );
    root.add(ring2);

    const nodeNames = ["PIXEL-4A", "POCO-X3", "JELLY-2", "NOTE-9", "HMD-01", "ONEPLUS", "SLATE-1", "ANDROID-8"];
    const phoneCount = nodeNames.length;
    for (let i = 0; i < phoneCount; i++) {
      const ang = (i / phoneCount) * Math.PI * 2;
      const g = createDetailedPhone(nodeNames[i], i);
      const px = Math.cos(ang) * 4.85;
      const py = Math.sin(ang * 2) * 0.42;
      const pz = Math.sin(ang) * 4.85;
      g.position.set(px, py, pz);
      g.lookAt(0, 0.1, 0);
      root.add(g);
      orbitPhones.push({ group: g, baseY: py, ang, phase: i * 0.78 });

      // Curved fiber-optic conduit tube from phone to GPU base
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(px * 0.9, py - 0.35, pz * 0.9),
        new THREE.Vector3(px * 0.52, -1.25, pz * 0.52),
        new THREE.Vector3(px * 0.22, -0.7, pz * 0.22),
      ]);
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 24, 0.024, 8, false),
        new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x38bdf8 : ACCENT, transparent: true, opacity: 0.42 })
      );
      root.add(tube);
      conduits.push(curve);
    }

    for (let j = 0; j < 24; j++) {
      const sp = new THREE.Mesh(
        new THREE.SphereGeometry(0.075, 12, 12),
        new THREE.MeshStandardMaterial({
          color: j % 2 === 0 ? skyCol : accentCol,
          emissive: j % 2 === 0 ? skyCol : accentCol,
          emissiveIntensity: 1.9,
        })
      );
      root.add(sp);
      packets.push({ mesh: sp, lane: j % conduits.length, off: (j / 24) });
    }
  }

  function buildDataWave() {
    for (let i = 0; i < 28; i++) {
      const x = (i - 13.5) * 0.44;
      const bar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.16, 1.0, 16),
        new THREE.MeshStandardMaterial({
          color: i % 2 === 0 ? skyCol : accentCol,
          emissive: i % 2 === 0 ? skyCol : accentCol,
          emissiveIntensity: 0.95,
          metalness: 0.78,
          roughness: 0.18,
        })
      );
      bar.position.set(x, -0.5, 0);
      root.add(bar);
      waveBars.push({ mesh: bar, idx: i });
    }
  }

  let glbReady = Promise.resolve();
  if (PRESET === "cad-turntable" && HAS_GLB) {
    glbPivot = new THREE.Group();
    root.add(glbPivot);
    const ped = new THREE.Mesh(
      new THREE.CylinderGeometry(2.6, 2.8, 0.25, 48),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.85, roughness: 0.18 })
    );
    ped.position.y = -1.45;
    root.add(ped);
    glbReady = new Promise((resolve) => {
      import("three/addons/loaders/GLTFLoader.js")
        .then(({ GLTFLoader }) => {
          new GLTFLoader().load(
            "/asset.glb",
            (gltf) => {
              const obj = gltf.scene;
              const box = new THREE.Box3().setFromObject(obj);
              const size = box.getSize(new THREE.Vector3());
              const maxD = Math.max(size.x, size.y, size.z, 0.001);
              const sc = 3.2 / maxD;
              obj.scale.setScalar(sc);
              const center = box.getCenter(new THREE.Vector3()).multiplyScalar(sc);
              obj.position.sub(center);
              glbPivot.add(obj);
              resolve();
            },
            undefined,
            () => {
              buildClusterMesh();
              resolve();
            }
          );
        })
        .catch(() => {
          buildClusterMesh();
          resolve();
        });
    });
  } else if (PRESET === "data-wave") {
    buildDataWave();
  } else {
    buildClusterMesh();
  }

  window.__init = async () => { await glbReady; };

  window.__seek = function (t, p, amp) {
    const e = amp || 0.2;
    // 3-beat studio camera choreography: low hero reveal -> close pass by phone OLED -> high crane pullback
    const camAng = -0.5 + p * 1.65;
    const radius = 9.4 - Math.sin(p * Math.PI * 0.85) * 2.55;
    const camY = 1.45 + p * 2.75 + Math.sin(p * Math.PI * 1.4) * 0.75;
    camera.position.set(Math.sin(camAng) * radius, camY, Math.cos(camAng) * radius);
    camera.lookAt(0, 0.15 + Math.sin(p * Math.PI) * 0.25, 0);

    stars.rotation.y = t * 0.035;
    if (coreGroup) {
      coreGroup.rotation.y = Math.sin(t * 0.35) * 0.22;
      coreGroup.position.y = Math.sin(t * 1.6) * 0.06;
    }
    if (coreLedMat) {
      coreLedMat.emissiveIntensity = 0.85 + e * 1.4;
    }
    for (const rot of fanRotors) {
      rot.rotation.z = -t * (7.5 + e * 6.0);
    }
    if (ring1) ring1.rotation.set(0.55 + Math.sin(t * 0.75) * 0.22, t * 1.05, 0.25);
    if (ring2) ring2.rotation.set(-0.62, -t * 0.82, t * 0.38);
    if (root && !glbPivot) root.rotation.y = t * 0.24;
    if (glbPivot) glbPivot.rotation.y = t * 0.65;

    for (const ph of orbitPhones) {
      ph.group.position.y = ph.baseY + Math.sin(t * 2.1 + ph.phase) * 0.16;
    }
    for (const pk of packets) {
      const tv = (t * 0.55 + pk.off) % 1;
      const pt = conduits[pk.lane].getPointAt(tv);
      pk.mesh.position.copy(pt);
    }
    for (const wb of waveBars) {
      const h = 0.6 + (0.3 + e * 2.8) * Math.abs(Math.sin(t * 4.5 + wb.idx * 0.42));
      wb.mesh.scale.y = h;
      wb.mesh.position.y = -1.5 + h * 0.5;
    }

    const hud = document.getElementById("hud-card");
    if (hud) {
      const enter = Math.min(1, t / 0.45);
      hud.style.opacity = String(enter);
      hud.style.transform = \`translateY(\${((1 - enter) * 18).toFixed(1)}px)\`;
    }

    renderer.render(scene, camera);
  };
</script>
</body>
</html>`;
}

/**
 * Build a 2.5D Depth-Parallax WebGL shader stage driven by window.__seek(t, p, amp).
 * Takes bespoke widescreen studio artwork (/art.img) and applies real-time 2.5D perspective displacement,
 * bokeh depth dust, voice-reactive lighting, and clean minimal editorial lower-third typography.
 */
function buildParallaxArtHtml(visual = {}, { width = 1280, height = 720, accent = "#ef4444", hasDepthMap = false, brand = null } = {}) {
  const title = escHtml(visual.title || "");
  const kicker = escHtml(visual.kicker || "");
  const subtitle = escHtml(visual.subtitle || "");
  const hideHud = Boolean(visual.hideHud);
  const useAccent = safeAccent(visual.accent, accent);
  const isPortrait = height > width;
  const repoLoop = resolveVisualRepoLoop(visual, brand, Boolean(visual.showBrand));
  const showRepoPill = Boolean(repoLoop.displayUrl || repoLoop.displayHandle);

  const titleWordsHtml = String(visual.title || "")
    .split(/\s+/)
    .filter(Boolean)
    .map((w, idx, arr) => {
      const isKey = arr.length >= 4 && idx >= arr.length - 3;
      return `<span class="word-reveal ${isKey ? "word-hl" : ""}" data-idx="${idx}">${escHtml(w)}</span>`;
    })
    .join(" ");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: #03060f; font-family: Inter, system-ui, sans-serif; color: #f8fafc; }
  #gl { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .scrim {
    position: absolute; inset: 0; pointer-events: none; z-index: 2;
    background:
      linear-gradient(180deg, rgba(3, 6, 15, 0.12) 0%, rgba(3, 6, 15, 0.05) 45%, rgba(3, 6, 15, 0.88) 100%),
      radial-gradient(circle at 50% 45%, transparent 45%, rgba(2, 4, 12, 0.65) 100%);
  }
  .hud {
    position: absolute; left: ${isPortrait ? "34px" : "56px"}; right: ${isPortrait ? "34px" : "56px"}; bottom: ${isPortrait ? "66px" : "44px"};
    z-index: 4; display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; pointer-events: none;
  }
  .hud-strip {
    max-width: ${isPortrait ? "640px" : "820px"}; padding-left: 20px; border-left: 4px solid ${useAccent};
    text-shadow: 0 8px 26px rgba(0, 0, 0, 0.94);
  }
  .hud-kicker {
    display: inline-block; font-size: 13px; font-weight: 800; letter-spacing: 0.16em;
    text-transform: uppercase; color: #7dd3fc; margin-bottom: 8px;
  }
  .hud-title { font-size: ${isPortrait ? "36px" : "48px"}; font-weight: 900; line-height: 1.08; letter-spacing: -0.025em; }
  .word-reveal { display: inline-block; opacity: 0; will-change: transform, opacity; }
  .word-hl {
    background: linear-gradient(120deg, #ffffff 10%, #7dd3fc 55%, ${useAccent} 96%);
    -webkit-background-clip: text; background-clip: text; color: transparent;
  }
  .hud-sub { margin-top: 8px; font-size: ${isPortrait ? "18px" : "20px"}; color: #e2e8f0; max-width: 720px; opacity: 0; }
  .hud-repo-pill {
    margin-top: 12px; display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap;
    padding: 8px 14px; border-radius: 999px;
    background: rgba(15, 23, 42, 0.88); border: 1px solid ${useAccent}88;
    font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 16px; font-weight: 700; color: #f8fafc;
    box-shadow: 0 10px 26px rgba(0, 0, 0, 0.55); opacity: 0;
  }
  .hud-repo-handle { color: #fde68a; }
  .live-cap {
    max-width: 420px; text-align: right; font-size: 16px; font-weight: 600; color: rgba(241, 245, 249, 0.92);
    text-shadow: 0 2px 10px rgba(0,0,0,0.9);
  }
</style>
<script type="importmap">
{
  "imports": {
    "three": "/vendor/three/three.module.js",
    "three/addons/": "/vendor/three/addons/"
  }
}
</script>
</head>
<body>
  <canvas id="gl" width="${width}" height="${height}"></canvas>
  <div class="scrim"></div>
  ${
    !hideHud && (title || subtitle || kicker)
      ? `<div class="hud"><div class="hud-strip" id="hud-strip">
          ${kicker ? `<div class="hud-kicker">${kicker}</div>` : ""}
          ${title ? `<h1 class="hud-title">${titleWordsHtml}</h1>` : ""}
          ${subtitle ? `<p class="hud-sub" id="hud-sub">${subtitle}</p>` : ""}
          ${
            showRepoPill
              ? `<div class="hud-repo-pill" id="hud-repo-pill">${StageKit.githubIconSvg(18)}<span>${escHtml(repoLoop.displayUrl || repoLoop.displayHandle)}</span>${
                  repoLoop.displayHandle && repoLoop.displayUrl !== repoLoop.displayHandle
                    ? `<span class="hud-repo-handle">${escHtml(repoLoop.displayHandle)}</span>`
                    : ""
                }</div>`
              : ""
          }
        </div><div class="live-cap" id="live-cap"></div></div>`
      : ""
  }
<script type="module">
  import * as THREE from "three";

  const HAS_DEPTH = ${JSON.stringify(Boolean(hasDepthMap))};
  const ACCENT = ${JSON.stringify(useAccent)};

  const canvas = document.getElementById("gl");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(${width}, ${height}, false);
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, ${width} / ${height}, 0.1, 40);
  camera.position.set(0, 0, 5.2);

  const loader = new THREE.TextureLoader();
  function loadTex(url) {
    return new Promise((resolve, reject) => {
      loader.load(url, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.minFilter = THREE.LinearFilter;
        t.magFilter = THREE.LinearFilter;
        resolve(t);
      }, undefined, reject);
    });
  }

  let artTex = null;
  let depthTex = null;
  let planeMat = null;

  const uniforms = {
    uArt: { value: null },
    uDepth: { value: null },
    uHasDepth: { value: HAS_DEPTH ? 1.0 : 0.0 },
    uShift: { value: new THREE.Vector2(0, 0) },
    uZoom: { value: 1.04 },
    uTime: { value: 0 },
    uAmp: { value: 0.2 },
    uAccent: { value: new THREE.Color(ACCENT) },
  };

  // Floating 3D foreground light bokeh particles
  const pCount = 90;
  const pGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(pCount * 3);
  const pBase = [];
  for (let i = 0; i < pCount; i++) {
    const bx = (((i * 97) % 1000) / 1000 - 0.5) * 9.5;
    const by = (((i * 223) % 1000) / 1000 - 0.5) * 5.6;
    const bz = 0.4 + ((i * 53) % 100) / 100 * 2.4;
    pBase.push({ bx, by, bz, sp: 0.25 + (i % 5) * 0.12 });
    pPos[i * 3] = bx; pPos[i * 3 + 1] = by; pPos[i * 3 + 2] = bz;
  }
  pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
  const pMat = new THREE.PointsMaterial({
    color: 0xbae6fd, size: 0.065, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false
  });
  const dust = new THREE.Points(pGeo, pMat);
  scene.add(dust);

  const initPromise = (async () => {
    artTex = await loadTex("/art.img");
    uniforms.uArt.value = artTex;
    if (HAS_DEPTH) {
      try { depthTex = await loadTex("/depth.img"); uniforms.uDepth.value = depthTex; } catch {}
    } else {
      uniforms.uDepth.value = artTex;
    }

    const imgAspect = (artTex.image && artTex.image.width && artTex.image.height)
      ? artTex.image.width / artTex.image.height : (${width} / ${height});
    const viewH = 4.05;
    const viewW = viewH * Math.max(1.0, imgAspect);

    planeMat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: \`
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      \`,
      fragmentShader: \`
        uniform sampler2D uArt;
        uniform sampler2D uDepth;
        uniform float uHasDepth;
        uniform vec2 uShift;
        uniform float uZoom;
        uniform float uTime;
        uniform float uAmp;
        uniform vec3 uAccent;
        varying vec2 vUv;

        float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

        void main() {
          vec2 centerUv = (vUv - 0.5) / uZoom + 0.5;
          float d;
          if (uHasDepth > 0.5) {
            d = texture2D(uDepth, clamp(centerUv, 0.002, 0.998)).r;
          } else {
            // Smooth procedural foreground-table + hero-center 2.5D depth relief
            float fgFloor = smoothstep(0.95, 0.18, centerUv.y);
            float heroFocus = exp(-length((centerUv - vec2(0.5, 0.52)) * vec2(1.1, 1.5)) * 1.45);
            vec3 s0 = texture2D(uArt, clamp(centerUv, 0.002, 0.998)).rgb;
            d = clamp(0.18 + fgFloor * 0.44 + heroFocus * 0.34 + luma(s0) * 0.14, 0.0, 1.0);
          }
          vec2 offset = uShift * (d - 0.42) * 0.055;
          vec2 uv = clamp(centerUv + offset, 0.004, 0.996);
          vec3 col = texture2D(uArt, uv).rgb;
          // Subtle voice-reactive rim bloom on highlights
          float hi = smoothstep(0.52, 0.95, luma(col));
          col += uAccent * hi * (0.04 + uAmp * 0.11);
          gl_FragColor = vec4(col, 1.0);
        }
      \`,
    });

    const plane = new THREE.Mesh(new THREE.PlaneGeometry(viewW, viewH), planeMat);
    scene.add(plane);
  })();

  window.__init = () => initPromise;

  function springOut(x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return 1 - Math.pow(2, -9 * x) * Math.cos(x * Math.PI * 2.1) * (1 - x);
  }

  window.__seek = function (t, p, amp) {
    const e = amp || 0.2;
    uniforms.uTime.value = t;
    uniforms.uAmp.value = e;
    uniforms.uZoom.value = 1.03 + p * 0.11;
    uniforms.uShift.value.set(Math.sin(p * Math.PI * 1.35) * 0.85, Math.cos(p * Math.PI * 0.95) * 0.42);
    camera.position.x = Math.sin(p * Math.PI * 1.2) * 0.16;
    camera.position.y = Math.cos(p * Math.PI * 0.9) * 0.08;
    camera.lookAt(0, 0, 0);

    const posAttr = dust.geometry.attributes.position;
    for (let i = 0; i < pCount; i++) {
      const b = pBase[i];
      posAttr.setXYZ(
        i,
        b.bx + Math.sin(t * b.sp + i) * 0.25,
        ((b.by + t * b.sp * 0.35 + 2.8) % 5.6) - 2.8,
        b.bz
      );
    }
    posAttr.needsUpdate = true;

    document.querySelectorAll(".word-reveal").forEach((el) => {
      const idx = Number(el.dataset.idx || 0);
      const local = Math.max(0, Math.min(1, (t - (0.05 + idx * 0.055)) / 0.36));
      const sp = springOut(local);
      el.style.opacity = String(Math.min(1, local * 1.6));
      el.style.transform = \`translateY(\${((1 - sp) * 20).toFixed(1)}px)\`;
    });
    const subEl = document.getElementById("hud-sub");
    if (subEl) {
      const l = Math.max(0, Math.min(1, (t - 0.22) / 0.45));
      subEl.style.opacity = String(l);
      subEl.style.transform = \`translateY(\${((1 - springOut(l)) * 14).toFixed(1)}px)\`;
    }
    const repoEl = document.getElementById("hud-repo-pill");
    if (repoEl) {
      const rl = Math.max(0, Math.min(1, (t - 0.35) / 0.45));
      repoEl.style.opacity = String(rl);
      repoEl.style.transform = \`translateY(\${((1 - springOut(rl)) * 12).toFixed(1)}px)\`;
    }
    const capEl = document.getElementById("live-cap");
    if (capEl && Array.isArray(window.__WORDS__) && window.__WORDS__.length) {
      const hit = window.__WORDS__.find((s) => t >= s.start && t <= s.end + 0.25);
      capEl.textContent = hit ? hit.text : "";
    }

    renderer.render(scene, camera);
  };
</script>
</body>
</html>`;
}

module.exports = {
  mimeForFile,
  renderTimeDrivenHtml,
  buildKineticStageHtml,
  buildThreeStageHtml,
  buildParallaxArtHtml,
};
