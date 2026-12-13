"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");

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
  extraFiles = {},
}) {
  const isPortrait = height > width;
  const logicalW = baseW || (isPortrait ? 720 : 1280);
  const logicalH = baseH || (isPortrait ? 1280 : 720);
  const scaleFactor = Number((width / logicalW).toFixed(3)) || 1;
  const totalFrames = Math.max(15, Math.round(Math.max(0.5, Number(durationSec) || 1) * fps));

  fs.mkdirSync(path.dirname(outMp4), { recursive: true });

  // Serve ephemeral HTTP root if Three.js ES module vendor directory or asset files are needed
  let assetServer = null;
  let baseUrl = null;
  const hasExtraFiles = extraFiles && Object.keys(extraFiles).length > 0;
  if ((serveVendorDir && fs.existsSync(serveVendorDir)) || hasExtraFiles) {
    assetServer = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      if (reqPath === "/" || reqPath === "/index.html") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(html);
      }
      if (extraFiles[reqPath]) {
        const target = extraFiles[reqPath];
        if (fs.existsSync(target)) {
          res.writeHead(200, { "Content-Type": mimeForFile(target) });
          return fs.createReadStream(target).pipe(res);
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

  const ff = spawn(ffmpegBin, ffArgs, { stdio: ["pipe", "ignore", "pipe"] });
  let ffErr = "";
  ff.stderr.on("data", (d) => {
    ffErr += d.toString("utf8");
    if (ffErr.length > 4000) ffErr = ffErr.slice(-4000);
  });
  const ffDone = new Promise((resolve, reject) => {
    ff.on("error", reject);
    ff.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg motion pipe failed (${code}): ${ffErr.slice(-500)}`));
    });
  });

  const page = await browser.newPage({
    viewport: { width: logicalW, height: logicalH },
    deviceScaleFactor: scaleFactor,
  });
  let cdp = null;
  try {
    cdp = await page.context().newCDPSession(page);
  } catch {}

  try {
    if (baseUrl) {
      await page.goto(baseUrl, { waitUntil: "load" });
    } else {
      await page.setContent(html, { waitUntil: "load" });
    }
    await page.evaluate(
      ({ w, e, dur }) => {
        window.__WORDS__ = w || [];
        window.__ENVELOPE__ = e || [];
        window.__DURATION__ = dur || 1;
        if (typeof window.__init === "function") return window.__init();
      },
      { w: words, e: envelope, dur: durationSec }
    );
    await page.waitForTimeout(80);

    for (let f = 0; f < totalFrames; f++) {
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
    ff.stdin.end();
    await ffDone;
  } finally {
    await page.close().catch(() => {});
    if (assetServer) {
      await new Promise((r) => assetServer.close(() => r())).catch(() => {});
    }
  }
  return outMp4;
}

/**
 * Build a spring-animated, voice-reactive kinetic HTML5 + Canvas scene.
 */
function buildKineticStageHtml(visual = {}, { width = 1280, height = 720, accent = "#ef4444", durationSec = 5 } = {}) {
  const template = String(visual.template || "callout");
  if (template === "custom" && visual.html) return String(visual.html);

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
    inner = `
      <div class="editorial-hero stage-card">
        ${kicker ? `<div class="kicker anim-pop" data-at="0.0"><span class="kicker-dot"></span>${kicker}</div>` : ""}
        <h1 class="hero-title">${titleWordsHtml}</h1>
        <div class="accent-bar anim-fade" data-at="0.16"></div>
        ${subtitle ? `<p class="hero-sub anim-fade" data-at="0.22">${subtitle}</p>` : ""}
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
function buildParallaxArtHtml(visual = {}, { width = 1280, height = 720, accent = "#ef4444", hasDepthMap = false } = {}) {
  const title = escHtml(visual.title || "");
  const kicker = escHtml(visual.kicker || "");
  const subtitle = escHtml(visual.subtitle || "");
  const hideHud = Boolean(visual.hideHud);
  const useAccent = safeAccent(visual.accent, accent);
  const isPortrait = height > width;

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
  renderTimeDrivenHtml,
  buildKineticStageHtml,
  buildThreeStageHtml,
  buildParallaxArtHtml,
};
