"use strict";

const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { findBin, resolveGpuHost } = require("./voice-client");
const { extractGitHubInfo } = require("./brand-kit");
const StageKit = require("../public/vendor/stage-kit");
const { renderTimeDrivenHtml, buildKineticStageHtml, buildThreeStageHtml, buildParallaxArtHtml } = require("./motion-engine");
const { evaluateSceneLifeRules } = require("./life-rules");

const THREE_VENDOR_DIR = path.resolve(__dirname, "..", "public", "vendor", "three");

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    "playwright",
    path.resolve(__dirname, "..", "..", "..", "..", "Waymark", "node_modules", "playwright"),
    path.resolve(__dirname, "..", "..", "..", "..", "Waymark", "node_modules", "@playwright", "test"),
    path.join(os.homedir(), "Documents", "Code", "Waymark", "node_modules", "playwright"),
    path.join(os.homedir(), "Waymark", "node_modules", "playwright"),
  ].filter(Boolean);
  for (const mod of candidates) {
    try {
      return require(mod);
    } catch {}
  }
  throw new Error("Playwright not found (set PLAYWRIGHT_MODULE or ensure ../Waymark/node_modules/playwright exists)");
}

function escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildKineticWords(text) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  return words
    .map((w, idx) => {
      const delay = (0.14 + Math.min(idx, 16) * 0.045).toFixed(3);
      return `<span class="word-mask"><span class="word-inner" style="animation-delay:${delay}s">${escHtml(w)}</span></span>`;
    })
    .join(" ");
}

function buildMotionHtmlDocument(visual = {}, { width = 1280, height = 720, accent = "#ef4444", durationSec = 10, brand = null } = {}) {
  const template = String(visual.template || "callout");
  const title = escHtml(visual.title || "");
  const titleKinetic = buildKineticWords(visual.title || "");
  const subtitle = escHtml(visual.subtitle || "");
  const kicker = escHtml(visual.kicker || "");
  const body = escHtml(visual.body || "");
  const badge = escHtml(visual.badge || "");
  const useAccent = /^#[0-9a-fA-F]{3,8}$/.test(String(visual.accent || "")) ? visual.accent : accent;
  const items = Array.isArray(visual.items) ? visual.items : [];
  const nodes = Array.isArray(visual.nodes) ? visual.nodes : [];
  const code = String(visual.code || "");
  const left = visual.left && typeof visual.left === "object" ? visual.left : {};
  const right = visual.right && typeof visual.right === "object" ? visual.right : {};
  const sceneDur = Math.max(2, Number(durationSec) || 10);

  if (template === "custom" && visual.html) {
    return String(visual.html);
  }

  let inner = "";
  let choreoKind = "callout";
  if (template === "title" || template === "chapter" || template === "outro") {
    choreoKind = "pills";
    const explicitUrl = String(visual.repoUrl || visual.ctaUrl || "").trim();
    const explicitHandle = String(visual.githubHandle || "").trim();
    const gh = extractGitHubInfo(explicitUrl || explicitHandle);
    const b = brand && typeof brand === "object" ? brand : null;
    const displayUrl =
      (gh && gh.displayUrl) ||
      (explicitUrl ? explicitUrl.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/+$/, "") : "") ||
      (template === "outro" && b ? b.displayRepoUrl || b.displayProfileUrl || "" : "");
    const displayHandle =
      (gh && gh.displayHandle) ||
      (explicitHandle ? (explicitHandle.startsWith("@") ? explicitHandle : `@${explicitHandle}`) : "") ||
      (template === "outro" && b ? b.displayHandle || "" : "");
    const showRepo = Boolean(displayUrl || displayHandle);
    inner = `
      <div class="center-card">
        ${kicker ? `<div class="kicker"><span class="kicker-dot"></span>${kicker}</div>` : ""}
        <h1 class="hero-title">${titleKinetic || title}</h1>
        ${subtitle ? `<p class="hero-sub">${subtitle}</p>` : ""}
        ${
          showRepo
            ? `<div class="repo-loop-card anim-item" data-choreo-item style="animation-delay:0.55s">
                <span class="repo-loop-icon">${StageKit.githubIconSvg(22)}</span>
                <span class="repo-loop-url">${escHtml(displayUrl || displayHandle)}</span>
                ${displayHandle && displayUrl !== displayHandle ? `<span class="repo-loop-handle">${escHtml(displayHandle)}</span>` : ""}
              </div>`
            : ""
        }
        ${
          items.length
            ? `<div class="pill-row">${items
                .map(
                  (x, idx) =>
                    `<span class="pill anim-item" data-choreo-item style="animation-delay:${(0.65 + idx * 0.14).toFixed(2)}s">${escHtml(x)}</span>`
                )
                .join("")}</div>`
            : ""
        }
      </div>`;
  } else if (template === "bullets") {
    choreoKind = "bullets";
    const span = Math.min(items.length * 0.65, sceneDur * 0.45);
    const stepDelay = items.length > 1 ? span / items.length : 0.25;
    inner = `
      <div class="panel">
        ${kicker ? `<div class="kicker"><span class="kicker-dot"></span>${kicker}</div>` : ""}
        <h2 class="sec-title">${titleKinetic || title}</h2>
        ${subtitle ? `<p class="sec-sub">${subtitle}</p>` : ""}
        <div class="bullet-grid">
          ${items
            .map(
              (item, idx) => `
            <div class="bullet-card anim-item" data-choreo-item style="animation-delay:${(0.55 + idx * Math.min(0.7, stepDelay)).toFixed(2)}s">
              <div class="bullet-num">${String(idx + 1).padStart(2, "0")}</div>
              <div class="bullet-text">${escHtml(typeof item === "string" ? item : item.text || item.title || "")}</div>
            </div>`
            )
            .join("")}
        </div>
      </div>`;
  } else if (template === "diagram") {
    choreoKind = "diagram";
    const flowNodes = nodes.length
      ? nodes
      : items.map((x, idx) => ({ label: typeof x === "string" ? x : x.label || `Step ${idx + 1}`, sub: x && x.sub ? x.sub : "" }));
    inner = `
      <div class="panel">
        ${kicker ? `<div class="kicker"><span class="kicker-dot"></span>${kicker}</div>` : ""}
        <h2 class="sec-title">${titleKinetic || title}</h2>
        ${subtitle ? `<p class="sec-sub">${subtitle}</p>` : ""}
        <div class="flow-row">
          ${flowNodes
            .map(
              (n, i) => `
            <div class="flow-node anim-item" data-choreo-item style="animation-delay:${(0.48 + i * 0.2).toFixed(2)}s">
              <div class="flow-step">0${i + 1}</div>
              <div class="flow-label">${escHtml(typeof n === "string" ? n : n.label || "")}</div>
              ${n && n.sub ? `<div class="flow-sub">${escHtml(n.sub)}</div>` : ""}
            </div>
            ${
              i < flowNodes.length - 1
                ? `<div class="flow-connector" style="animation-delay:${(0.6 + i * 0.2).toFixed(2)}s">
                     <div class="flow-track"><span class="flow-packet" style="animation-delay:${(i * 0.35).toFixed(2)}s"></span></div>
                     <span class="flow-arrow">&#8594;</span>
                   </div>`
                : ""
            }`
            )
            .join("")}
        </div>
      </div>`;
  } else if (template === "code") {
    choreoKind = "code";
    const codeLines = (code || body).split(/\r?\n/);
    inner = `
      <div class="panel">
        ${kicker ? `<div class="kicker"><span class="kicker-dot"></span>${kicker}</div>` : ""}
        <h2 class="sec-title">${titleKinetic || title}</h2>
        ${subtitle ? `<p class="sec-sub">${subtitle}</p>` : ""}
        <pre class="code-box"><code>${codeLines
          .map(
            (ln, idx) =>
              `<span class="code-line" data-choreo-item style="animation-delay:${(0.45 + idx * 0.08).toFixed(2)}s">${escHtml(ln) || " "}</span>`
          )
          .join("\n")}</code></pre>
      </div>`;
  } else if (template === "split") {
    choreoKind = "split";
    const renderPane = (pane, idx) => `
      <div class="split-pane anim-item" data-choreo-item style="animation-delay:${(0.5 + idx * 0.22).toFixed(2)}s">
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
      <div class="panel">
        ${kicker ? `<div class="kicker"><span class="kicker-dot"></span>${kicker}</div>` : ""}
        <h2 class="sec-title">${titleKinetic || title}</h2>
        <div class="split-grid">${renderPane(left, 0)}${renderPane(right, 1)}</div>
      </div>`;
  } else {
    inner = `
      <div class="center-card">
        ${badge ? `<div class="badge-chip">${badge}</div>` : ""}
        ${kicker ? `<div class="kicker"><span class="kicker-dot"></span>${kicker}</div>` : ""}
        <h2 class="hero-title">${titleKinetic || title}</h2>
        ${subtitle ? `<p class="hero-sub">${subtitle}</p>` : ""}
        ${body ? `<p class="callout-body">${body}</p>` : ""}
      </div>`;
  }

  const isPortrait = height > width;
  const scaleCss = isPortrait ? 0.92 : 1.0;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  :root {
    --dur: ${sceneDur.toFixed(2)}s;
    --accent: ${useAccent};
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: #050811;
    color: #f1f5f9;
    font-family: Inter, "Segoe UI", system-ui, -apple-system, sans-serif;
  }
  body.vs-paused *,
  body.vs-paused *::before,
  body.vs-paused *::after {
    animation-play-state: paused !important;
  }
  .canvas {
    position: relative;
    width: 100%;
    height: 100%;
    padding: ${isPortrait ? "56px 44px" : "60px 80px"};
    display: flex;
    align-items: center;
    justify-content: center;
    perspective: 1400px;
    overflow: hidden;
    background: linear-gradient(145deg, #050811 0%, #0b1120 55%, #070b16 100%);
  }
  #vs-bg-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 0;
    pointer-events: none;
  }
  .aurora {
    position: absolute;
    border-radius: 999px;
    filter: blur(80px);
    opacity: 0.42;
    pointer-events: none;
    z-index: 0;
  }
  .aurora-a {
    width: 620px;
    height: 620px;
    left: -120px;
    top: -140px;
    background: radial-gradient(circle, ${useAccent}99 0%, transparent 70%);
    animation: orbFloatA 12s ease-in-out infinite alternate;
  }
  .aurora-b {
    width: 580px;
    height: 580px;
    right: -120px;
    bottom: -140px;
    background: radial-gradient(circle, #38bdf877 0%, transparent 70%);
    animation: orbFloatB 14s ease-in-out infinite alternate;
  }
  .grid-overlay {
    position: absolute;
    inset: -60px;
    z-index: 1;
    background-image:
      linear-gradient(rgba(148, 163, 184, 0.065) 1px, transparent 1px),
      linear-gradient(90deg, rgba(148, 163, 184, 0.065) 1px, transparent 1px);
    background-size: 48px 48px;
    pointer-events: none;
    animation: gridDrift 18s linear infinite;
  }
  .stage {
    position: relative;
    z-index: 2;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    animation: stageFloat var(--dur) ease-in-out infinite alternate;
  }
  .center-card, .panel {
    position: relative;
    width: 100%;
    max-width: ${isPortrait ? "960px" : "1140px"};
    background: rgba(15, 23, 42, 0.74);
    backdrop-filter: blur(16px);
    border: 1px solid rgba(148, 163, 184, 0.24);
    border-radius: 26px;
    padding: ${isPortrait ? "44px 36px" : "50px 56px"};
    box-shadow: 0 32px 90px rgba(0, 0, 0, 0.62), inset 0 1px 0 rgba(255, 255, 255, 0.08);
    transform: scale(${scaleCss});
    animation: cardEnter 0.55s cubic-bezier(0.16, 1, 0.3, 1) both;
  }
  .center-card { text-align: center; }
  .kicker {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    font-size: 16px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: ${useAccent};
    background: ${useAccent}22;
    border: 1px solid ${useAccent}66;
    padding: 7px 16px;
    border-radius: 999px;
    margin-bottom: 22px;
    animation: popIn 0.45s cubic-bezier(0.16, 1, 0.3, 1) 0.08s both;
  }
  .kicker-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: ${useAccent};
    box-shadow: 0 0 12px ${useAccent};
    animation: pulseDot 1.6s ease-in-out infinite;
  }
  .badge-chip {
    display: inline-block;
    font-size: 15px;
    font-weight: 700;
    padding: 6px 14px;
    border-radius: 999px;
    background: rgba(56, 189, 248, 0.16);
    border: 1px solid rgba(56, 189, 248, 0.45);
    color: #7dd3fc;
    margin-bottom: 18px;
    animation: popIn 0.4s cubic-bezier(0.16, 1, 0.3, 1) 0.06s both;
  }
  .hero-title {
    font-size: ${isPortrait ? "50px" : "60px"};
    line-height: 1.12;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: #f8fafc;
    margin-bottom: 18px;
  }
  .word-mask {
    display: inline-block;
    overflow: hidden;
    vertical-align: bottom;
    padding-bottom: 4px;
    margin-bottom: -4px;
  }
  .word-inner {
    display: inline-block;
    background: linear-gradient(115deg, #ffffff 15%, #e2e8f0 48%, #7dd3fc 75%, #ffffff 95%);
    background-size: 220% 100%;
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
    animation: wordRise 0.58s cubic-bezier(0.16, 1, 0.3, 1) both, textShimmer 7s ease-in-out infinite;
  }
  .hero-sub {
    font-size: ${isPortrait ? "24px" : "27px"};
    line-height: 1.45;
    color: #cbd5e1;
    max-width: 900px;
    margin: 0 auto;
    animation: fadeSlideUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) 0.45s both;
  }
  .callout-body {
    margin-top: 22px;
    font-size: 22px;
    line-height: 1.5;
    color: #94a3b8;
    animation: fadeSlideUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) 0.58s both;
  }
  .pill-row {
    margin-top: 28px;
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    justify-content: center;
  }
  .pill {
    font-size: 17px;
    font-weight: 600;
    padding: 10px 18px;
    border-radius: 12px;
    background: rgba(30, 41, 59, 0.9);
    border: 1px solid rgba(148, 163, 184, 0.25);
    color: #e2e8f0;
    transition: transform 0.38s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.38s ease, box-shadow 0.38s ease, background 0.38s ease;
  }
  .pill.is-active {
    transform: translateY(-4px) scale(1.06);
    border-color: ${useAccent};
    background: ${useAccent}2b;
    color: #ffffff;
    box-shadow: 0 10px 26px ${useAccent}44;
  }
  .repo-loop-card {
    margin: 22px auto 0;
    display: inline-flex;
    align-items: center;
    gap: 14px;
    padding: 14px 22px;
    border-radius: 16px;
    background: rgba(15, 23, 42, 0.92);
    border: 1.5px solid ${useAccent}88;
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.52);
  }
  .repo-loop-icon { display: inline-flex; color: ${useAccent}; }
  .repo-loop-url { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 22px; font-weight: 800; color: #f8fafc; }
  .repo-loop-handle { padding: 5px 12px; border-radius: 999px; background: ${useAccent}24; color: #fde68a; font-family: monospace; font-size: 15px; font-weight: 700; }
  .sec-title {
    font-size: ${isPortrait ? "38px" : "44px"};
    font-weight: 800;
    letter-spacing: -0.02em;
    margin-bottom: 10px;
  }
  .sec-sub {
    font-size: 21px;
    color: #94a3b8;
    margin-bottom: 26px;
    animation: fadeSlideUp 0.55s cubic-bezier(0.16, 1, 0.3, 1) 0.38s both;
  }
  .anim-item {
    animation: itemPop 0.55s cubic-bezier(0.16, 1, 0.3, 1) both;
  }
  .bullet-grid {
    display: grid;
    grid-template-columns: ${isPortrait ? "1fr" : "1fr 1fr"};
    gap: 16px;
    margin-top: 20px;
  }
  .bullet-card {
    display: flex;
    align-items: flex-start;
    gap: 16px;
    padding: 20px 22px;
    border-radius: 16px;
    background: rgba(30, 41, 59, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.2);
    transition: transform 0.42s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.42s ease, box-shadow 0.42s ease, background 0.42s ease;
  }
  .bullet-card.is-active {
    transform: translateY(-3px) scale(1.02);
    border-color: ${useAccent};
    background: rgba(30, 41, 59, 0.96);
    box-shadow: 0 14px 34px ${useAccent}33, inset 0 0 0 1px ${useAccent}55;
  }
  .bullet-num {
    font-size: 20px;
    font-weight: 800;
    color: ${useAccent};
    min-width: 34px;
  }
  .bullet-text {
    font-size: 21px;
    line-height: 1.38;
    color: #e2e8f0;
  }
  .flow-row {
    margin-top: 28px;
    display: flex;
    flex-direction: ${isPortrait ? "column" : "row"};
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .flow-node {
    flex: 1;
    width: ${isPortrait ? "100%" : "auto"};
    padding: 22px 18px;
    border-radius: 18px;
    background: rgba(30, 41, 59, 0.85);
    border: 1px solid ${useAccent}55;
    text-align: center;
    transition: transform 0.42s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.42s ease, box-shadow 0.42s ease, background 0.42s ease;
  }
  .flow-node.is-active {
    transform: translateY(-6px) scale(1.045);
    border-color: #38bdf8;
    background: rgba(30, 41, 59, 0.98);
    box-shadow: 0 18px 40px rgba(56, 189, 248, 0.28), 0 0 0 1px ${useAccent}88;
  }
  .flow-step {
    font-size: 14px;
    font-weight: 800;
    color: ${useAccent};
    margin-bottom: 8px;
  }
  .flow-label {
    font-size: 21px;
    font-weight: 700;
    color: #f8fafc;
  }
  .flow-sub {
    margin-top: 8px;
    font-size: 15px;
    color: #94a3b8;
  }
  .flow-connector {
    display: flex;
    align-items: center;
    gap: 2px;
    position: relative;
    min-width: ${isPortrait ? "auto" : "42px"};
    justify-content: center;
    animation: fadeSlideUp 0.4s ease both;
  }
  .flow-track {
    position: relative;
    width: ${isPortrait ? "4px" : "28px"};
    height: ${isPortrait ? "24px" : "4px"};
    border-radius: 999px;
    background: rgba(148, 163, 184, 0.25);
    overflow: hidden;
  }
  .flow-packet {
    position: absolute;
    top: 0;
    left: 0;
    width: 14px;
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, ${useAccent}, #38bdf8);
    box-shadow: 0 0 10px #38bdf8;
    animation: ${isPortrait ? "packetFlowV" : "packetFlowH"} 1.4s ease-in-out infinite;
  }
  .flow-arrow {
    font-size: 22px;
    font-weight: 800;
    color: ${useAccent};
    transform: ${isPortrait ? "rotate(90deg)" : "none"};
  }
  .code-box {
    margin-top: 18px;
    padding: 26px 28px;
    border-radius: 16px;
    background: #020617;
    border: 1px solid rgba(56, 189, 248, 0.3);
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 20px;
    line-height: 1.5;
    color: #bae6fd;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .code-line {
    display: block;
    padding: 2px 8px;
    border-radius: 6px;
    animation: fadeSlideUp 0.4s ease both;
    transition: background 0.3s ease;
  }
  .code-line.is-active {
    background: rgba(56, 189, 248, 0.16);
    box-shadow: inset 3px 0 0 #38bdf8;
  }
  .split-grid {
    display: grid;
    grid-template-columns: ${isPortrait ? "1fr" : "1fr 1fr"};
    gap: 22px;
    margin-top: 22px;
  }
  .split-pane {
    padding: 26px;
    border-radius: 18px;
    background: rgba(30, 41, 59, 0.78);
    border: 1px solid rgba(148, 163, 184, 0.22);
    transition: transform 0.45s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.45s ease, box-shadow 0.45s ease;
  }
  .split-pane.is-active {
    transform: translateY(-4px) scale(1.015);
    border-color: ${useAccent};
    box-shadow: 0 16px 36px ${useAccent}30;
  }
  .pane-badge {
    display: inline-block;
    font-size: 13px;
    font-weight: 700;
    color: ${useAccent};
    margin-bottom: 10px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .pane-title { font-size: 26px; font-weight: 700; margin-bottom: 10px; }
  .pane-body { font-size: 19px; color: #cbd5e1; line-height: 1.45; }
  .pane-list { margin-top: 12px; padding-left: 22px; font-size: 19px; color: #cbd5e1; line-height: 1.55; }
  .scene-chrome {
    position: absolute;
    top: 24px;
    right: 32px;
    z-index: 4;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 12px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.68);
    border: 1px solid rgba(148, 163, 184, 0.2);
  }
  .eq-bars {
    display: flex;
    align-items: flex-end;
    gap: 3px;
    height: 14px;
  }
  .eq-bar {
    width: 3px;
    border-radius: 2px;
    background: linear-gradient(180deg, #38bdf8, ${useAccent});
    animation: eqPulse 0.9s ease-in-out infinite alternate;
  }
  .eq-bar:nth-child(2) { animation-delay: 0.18s; }
  .eq-bar:nth-child(3) { animation-delay: 0.36s; }
  .eq-bar:nth-child(4) { animation-delay: 0.12s; }
  .eq-bar:nth-child(5) { animation-delay: 0.28s; }
  .progress-rail {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 4px;
    background: rgba(148, 163, 184, 0.14);
    z-index: 5;
  }
  .progress-fill {
    height: 100%;
    width: 0%;
    background: linear-gradient(90deg, ${useAccent}, #38bdf8);
    box-shadow: 0 0 12px ${useAccent};
    animation: progressGrow var(--dur) linear forwards;
  }

  @keyframes orbFloatA {
    0% { transform: translate(0px, 0px) scale(1); }
    100% { transform: translate(110px, 70px) scale(1.16); }
  }
  @keyframes orbFloatB {
    0% { transform: translate(0px, 0px) scale(1); }
    100% { transform: translate(-100px, -65px) scale(1.18); }
  }
  @keyframes gridDrift {
    0% { transform: translate3d(0, 0, 0); }
    100% { transform: translate3d(48px, 48px, 0); }
  }
  @keyframes stageFloat {
    0% { transform: scale(0.992) translateY(4px) rotateX(0.4deg); }
    100% { transform: scale(1.015) translateY(-4px) rotateX(-0.4deg); }
  }
  @keyframes cardEnter {
    0% { opacity: 0; transform: scale(${(scaleCss * 0.96).toFixed(3)}) translateY(18px); }
    100% { opacity: 1; transform: scale(${scaleCss}) translateY(0); }
  }
  @keyframes popIn {
    0% { opacity: 0; transform: scale(0.88) translateY(8px); }
    100% { opacity: 1; transform: scale(1) translateY(0); }
  }
  @keyframes wordRise {
    0% { opacity: 0; transform: translateY(115%); }
    100% { opacity: 1; transform: translateY(0%); }
  }
  @keyframes textShimmer {
    0%, 100% { background-position: 0% 50%; }
    50% { background-position: 100% 50%; }
  }
  @keyframes fadeSlideUp {
    0% { opacity: 0; transform: translateY(14px); }
    100% { opacity: 1; transform: translateY(0); }
  }
  @keyframes itemPop {
    0% { opacity: 0; transform: translateY(16px) scale(0.96); }
    100% { opacity: 1; transform: translateY(0) scale(1); }
  }
  @keyframes pulseDot {
    0%, 100% { transform: scale(0.9); opacity: 0.75; }
    50% { transform: scale(1.3); opacity: 1; }
  }
  @keyframes packetFlowH {
    0% { transform: translateX(-14px); opacity: 0; }
    20% { opacity: 1; }
    80% { opacity: 1; }
    100% { transform: translateX(30px); opacity: 0; }
  }
  @keyframes packetFlowV {
    0% { transform: translateY(-14px); opacity: 0; }
    20% { opacity: 1; }
    80% { opacity: 1; }
    100% { transform: translateY(26px); opacity: 0; }
  }
  @keyframes eqPulse {
    0% { height: 3px; }
    100% { height: 14px; }
  }
  @keyframes progressGrow {
    0% { width: 0%; }
    100% { width: 100%; }
  }
</style>
</head>
<body class="vs-paused">
  <div class="canvas">
    <canvas id="vs-bg-canvas" width="${width}" height="${height}"></canvas>
    <div class="aurora aurora-a"></div>
    <div class="aurora aurora-b"></div>
    <div class="grid-overlay"></div>
    <div class="scene-chrome" aria-hidden="true">
      <div class="eq-bars">
        <span class="eq-bar"></span><span class="eq-bar"></span><span class="eq-bar"></span><span class="eq-bar"></span><span class="eq-bar"></span>
      </div>
    </div>
    <div class="stage">${inner}</div>
    <div class="progress-rail"><div class="progress-fill"></div></div>
  </div>
  <script>
    (function () {
      var canvas = document.getElementById("vs-bg-canvas");
      var ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
      var W = ${width};
      var H = ${height};
      var nodes = [];
      var count = 42;
      for (var i = 0; i < count; i++) {
        nodes.push({
          x: ((i * 197 + 43) % 1000) / 1000 * W,
          y: ((i * 313 + 91) % 1000) / 1000 * H,
          vx: (((i % 7) - 3) || 1) * 0.28,
          vy: ((((i * 3) % 7) - 3) || -1) * 0.24,
          r: 1.8 + (i % 3) * 0.9,
          cyan: i % 2 === 0,
          phase: i * 0.6
        });
      }
      function drawBg(t) {
        if (!ctx) return;
        ctx.clearRect(0, 0, W, H);
        for (var i = 0; i < nodes.length; i++) {
          var n = nodes[i];
          n.x = (n.x + n.vx + W) % W;
          n.y = (n.y + n.vy + H) % H;
        }
        for (var a = 0; a < nodes.length; a++) {
          for (var b = a + 1; b < nodes.length; b++) {
            var dx = nodes[a].x - nodes[b].x;
            var dy = nodes[a].y - nodes[b].y;
            var d2 = dx * dx + dy * dy;
            if (d2 < 26000) {
              var alpha = (1 - d2 / 26000) * 0.22;
              ctx.strokeStyle = nodes[a].cyan ? "rgba(56,189,248," + alpha.toFixed(3) + ")" : "rgba(239,68,68," + alpha.toFixed(3) + ")";
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(nodes[a].x, nodes[a].y);
              ctx.lineTo(nodes[b].x, nodes[b].y);
              ctx.stroke();
            }
          }
        }
        for (var k = 0; k < nodes.length; k++) {
          var p = nodes[k];
          var pulse = 0.55 + 0.45 * Math.sin(t * 0.0025 + p.phase);
          ctx.fillStyle = p.cyan ? "rgba(125,211,252," + (0.45 * pulse).toFixed(3) + ")" : "rgba(248,113,113," + (0.45 * pulse).toFixed(3) + ")";
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * (0.85 + 0.35 * pulse), 0, Math.PI * 2);
          ctx.fill();
        }
        requestAnimationFrame(drawBg);
      }
      requestAnimationFrame(drawBg);

      window.__vsStart = function () {
        var items = Array.prototype.slice.call(document.querySelectorAll("[data-choreo-item]"));
        if (!items.length) return;
        var totalMs = Math.max(2000, ${Math.round(sceneDur * 1000)});
        var introDelayMs = ${choreoKind === "diagram" || choreoKind === "bullets" ? 1100 : 900};
        var availMs = Math.max(1000, totalMs - introDelayMs - 250);
        var slotMs = Math.max(700, Math.floor(availMs / items.length));
        items.forEach(function (el, idx) {
          setTimeout(function () {
            items.forEach(function (other) { other.classList.remove("is-active"); });
            el.classList.add("is-active");
          }, introDelayMs + idx * slotMs);
        });
      };
    })();
  </script>
</body>
</html>`;
}

function buildThumbnailDocument(thumb = {}, bgDataUrl = "") {
  const rawTitle = String(thumb.title || "Pocket Cloud Demo").trim();
  const title = escHtml(rawTitle);
  const subtitle = escHtml(thumb.subtitle || "");
  const badge = thumb.badge !== undefined ? escHtml(String(thumb.badge || "").trim()) : escHtml("LIVE DEMO");
  const accent = /^#[0-9a-fA-F]{3,8}$/.test(String(thumb.accent || "")) ? thumb.accent : "#ef4444";
  const style = ["watercolor", "risograph", "anime", "papercut"].includes(String(thumb.style || "").trim())
    ? String(thumb.style).trim()
    : "default";
  const brightness =
    thumb.brightness !== undefined && Number.isFinite(Number(thumb.brightness))
      ? Math.max(0.6, Math.min(1.3, Number(thumb.brightness)))
      : style === "default"
        ? 0.92
        : 1.02;
  const titleLen = rawTitle.length;
  const h1Size = titleLen <= 24 ? 112 : titleLen <= 40 ? 90 : 74;
  const h1MaxWidth = titleLen <= 24 ? 780 : 920;

  const isLightPaper = style === "watercolor" || style === "risograph" || style === "papercut";
  const textColor = isLightPaper ? "#152266" : "#f8fafc";
  const subColor = isLightPaper ? "#3b478a" : "#e2e8f0";
  const bgColor = style === "watercolor" ? "#f6efe0" : style === "risograph" ? "#f4efe4" : style === "papercut" ? "#efe6d5" : "#050811";
  const scrimCss =
    style === "watercolor"
      ? `background: linear-gradient(95deg, rgba(246,239,224,0.88) 0%, rgba(246,239,224,0.48) 52%, rgba(246,239,224,0.08) 100%);`
      : style === "risograph"
        ? `background: linear-gradient(95deg, rgba(244,239,228,0.9) 0%, rgba(244,239,228,0.52) 50%, rgba(244,239,228,0.08) 100%);`
        : style === "papercut"
          ? `background: linear-gradient(95deg, rgba(239,230,213,0.9) 0%, rgba(239,230,213,0.48) 50%, rgba(239,230,213,0.08) 100%);`
          : style === "anime"
            ? `background: linear-gradient(95deg, rgba(22,29,46,0.78) 0%, rgba(22,29,46,0.34) 50%, rgba(22,29,46,0.04) 100%);`
            : `background: linear-gradient(95deg, rgba(5,8,17,0.82) 0%, rgba(5,8,17,0.42) 48%, rgba(5,8,17,0.06) 100%), radial-gradient(circle at 85% 20%, ${accent}38 0%, transparent 52%);`;
  const wrapFrameCss =
    style === "risograph"
      ? "border: 14px solid #152266;"
      : style === "papercut"
        ? "border: 18px solid #faf3e3; box-shadow: inset 0 0 0 4px #c2410c;"
        : style === "watercolor"
          ? "border: 16px solid #faf4e6;"
          : style === "anime"
            ? "border: 10px solid #1e1b2e;"
            : "";
  const titleShadow = isLightPaper
    ? "0 4px 16px rgba(255,255,255,0.85)"
    : "0 8px 30px rgba(0,0,0,0.88), 0 2px 6px rgba(0,0,0,0.95)";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 1280px; height: 720px; overflow: hidden; background: ${bgColor}; font-family: Inter, "Segoe UI", system-ui, sans-serif; color: ${textColor}; }
  .wrap { position: relative; width: 100%; height: 100%; display: flex; align-items: flex-end; padding: 54px 64px; ${wrapFrameCss} }
  .bg-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; filter: brightness(${brightness}) contrast(1.12) saturate(1.12); }
  .scrim { position: absolute; inset: 0; ${scrimCss} }
  .content { position: relative; z-index: 2; max-width: ${h1MaxWidth}px; ${badge ? "" : `border-left: 8px solid ${accent}; padding-left: 28px;`} }
  .badge { display: inline-block; padding: 10px 22px; border-radius: ${style === "risograph" ? "4px" : "12px"}; background: ${accent}; color: #fff; font-size: 24px; font-weight: 900; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 22px; ${style === "anime" || style === "risograph" ? "border: 3px solid #152266; box-shadow: 5px 5px 0 #152266;" : `box-shadow: 0 12px 30px ${accent}66;`} }
  h1 { font-size: ${h1Size}px; line-height: ${titleLen <= 24 ? "0.98" : "1.04"}; font-weight: 900; letter-spacing: -0.025em; text-shadow: ${titleShadow}; margin-bottom: ${subtitle ? "18px" : "0"}; }
  .sub { font-size: 32px; font-weight: 600; color: ${subColor}; text-shadow: ${isLightPaper ? "none" : "0 4px 18px rgba(0,0,0,0.92)"}; }
</style>
</head>
<body>
  <div class="wrap">
    ${bgDataUrl ? `<img class="bg-img" src="${bgDataUrl}" alt="">` : ""}
    <div class="scrim"></div>
    <div class="content">
      ${badge ? `<div class="badge">${badge}</div>` : ""}
      <h1>${title}</h1>
      ${subtitle ? `<div class="sub">${subtitle}</div>` : ""}
    </div>
  </div>
</body>
</html>`;
}

function runFfmpeg(ffmpegBin, args, timeoutMs = 120000) {
  const proc = spawnSync(ffmpegBin, args, { encoding: "utf8", timeout: timeoutMs });
  if (proc.status !== 0) {
    throw new Error(`ffmpeg failed (${proc.status}): ${String(proc.stderr || proc.stdout || "").slice(-500)}`);
  }
}

function findChromiumExecutable() {
  const explicit = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (explicit && fs.existsSync(explicit)) return explicit;

  const msPw = path.join(os.homedir(), ".cache", "ms-playwright");
  try {
    if (fs.existsSync(msPw)) {
      const dirs = fs.readdirSync(msPw).sort().reverse();
      for (const dir of dirs) {
        if (dir.startsWith("chromium_headless_shell-")) {
          for (const sub of ["chrome-headless-shell-linux64/chrome-headless-shell", "chrome-linux/headless_shell"]) {
            const p = path.join(msPw, dir, sub);
            if (fs.existsSync(p)) return p;
          }
        }
      }
      for (const dir of dirs) {
        if (dir.startsWith("chromium-")) {
          for (const sub of ["chrome-linux64/chrome", "chrome-linux/chrome"]) {
            const p = path.join(msPw, dir, sub);
            if (fs.existsSync(p)) return p;
          }
        }
      }
    }
  } catch {}

  for (const sys of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
    if (fs.existsSync(sys)) return sys;
  }
  return undefined;
}

function createSceneRenderer({
  ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN"),
  ffprobeBin = findBin("ffprobe", "FFPROBE_BIN"),
  playwrightLoader = loadPlaywright,
  colabClient = null,
  localVideoClient = null,
} = {}) {
  let sharedBrowser = null;

  async function getBrowser() {
    if (sharedBrowser && sharedBrowser.isConnected()) return sharedBrowser;
    const pw = playwrightLoader();
    const chromium = pw.chromium || (pw.default && pw.default.chromium);
    let executablePath = undefined;
    try {
      const defaultPath = chromium.executablePath();
      if (!defaultPath || !fs.existsSync(defaultPath)) {
        executablePath = findChromiumExecutable();
      }
    } catch {
      executablePath = findChromiumExecutable();
    }
    sharedBrowser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        "--enable-unsafe-swiftshader",
      ],
    });
    return sharedBrowser;
  }

  async function closeBrowser() {
    if (sharedBrowser) {
      try {
        await sharedBrowser.close();
      } catch {}
      sharedBrowser = null;
    }
  }

  function resolveAssetPath(ref, assetsDir) {
    const raw = String(ref || "").trim();
    if (!raw) return "";
    if (path.isAbsolute(raw) && fs.existsSync(raw)) return raw;
    if (assetsDir) {
      const cand = path.join(assetsDir, path.basename(raw));
      if (fs.existsSync(cand)) return cand;
    }
    return "";
  }

  function probeVideoDurationSec(videoPath) {
    try {
      const out = execFileSync(
        ffprobeBin,
        ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", videoPath],
        { encoding: "utf8", timeout: 10000 }
      );
      const val = parseFloat(String(out || "").trim());
      return Number.isFinite(val) && val > 0 ? val : 0;
    } catch {
      return 0;
    }
  }

  async function renderMotionHtml({ visual, durationSec, width, height, fps, outMp4, accent, assetsDir, workDir, envelope = [], words = [], brand = null, videoGraph = null, animationOverrides = null }) {
    const isPortrait = height > width;
    const baseW = isPortrait ? 720 : 1280;
    const baseH = isPortrait ? 1280 : 720;
    const browser = await getBrowser();

    if (visual.animated === false) {
      const scaleFactor = Number((width / baseW).toFixed(3)) || 1;
      const page = await browser.newPage({ viewport: { width: baseW, height: baseH }, deviceScaleFactor: scaleFactor });
      const pngPath = path.join(workDir, `slide-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.png`);
      try {
        const html = buildMotionHtmlDocument(visual, { width: baseW, height: baseH, accent, durationSec, brand });
        await page.setContent(html, { waitUntil: "load" });
        await page.evaluate(() => {
          document.body.classList.remove("vs-paused");
          if (window.__vsStart) window.__vsStart();
        });
        await page.waitForTimeout(180);
        await page.screenshot({ path: pngPath, type: "png" });
      } finally {
        await page.close();
      }
      const totalFrames = Math.max(15, Math.ceil(durationSec * fps));
      const zoomEnabled = visual.zoom !== false;
      const vf = zoomEnabled
        ? `scale=${Math.round(width * 1.12)}:${Math.round(height * 1.12)},zoompan=z='min(zoom+0.0005,1.06)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${width}x${height}:fps=${fps},format=yuv420p`
        : `scale=${width}:${height},fps=${fps},format=yuv420p`;
      try {
        runFfmpeg(ffmpegBin, [
          "-y", "-loop", "1", "-i", pngPath, "-vf", vf, "-t", durationSec.toFixed(3),
          "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-an", outMp4,
        ]);
      } finally {
        try { fs.unlinkSync(pngPath); } catch {}
      }
      return;
    }

    // Deterministic 30fps time-stepped kinetic motion engine (spring physics + voice waveform + live particles)
    const bgFile = visual.bgImage || visual.src ? resolveAssetPath(visual.bgImage || visual.src, assetsDir) : "";
    const proxySpriteFile = resolveAssetPath(visual.proxySprite || "actor-proxy.png", assetsDir);
    const scoutSpriteFile = resolveAssetPath(visual.scoutSprite || "actor-scout.png", assetsDir);
    const hasProxySprite = Boolean(proxySpriteFile && fs.existsSync(proxySpriteFile));
    const hasScoutSprite = Boolean(scoutSpriteFile && fs.existsSync(scoutSpriteFile));
    let html = "";
    let isCustomStage = visual.template === "custom";
    if (visual.htmlSrc) {
      const htmlPath = resolveAssetPath(visual.htmlSrc, assetsDir);
      if (!htmlPath || !fs.existsSync(htmlPath)) {
        throw new Error(`motion-html htmlSrc not found: ${visual.htmlSrc}`);
      }
      html = fs.readFileSync(htmlPath, "utf8");
      isCustomStage = true;
    } else {
      html = buildKineticStageHtml(visual, {
        width: baseW,
        height: baseH,
        accent,
        durationSec,
        brand,
        hasProxySprite,
        hasScoutSprite,
      });
    }
    const extraFiles = {};
    if (bgFile) extraFiles["/bg.img"] = bgFile;
    if (hasProxySprite) extraFiles["/actor-proxy.png"] = proxySpriteFile;
    if (hasScoutSprite) extraFiles["/actor-scout.png"] = scoutSpriteFile;
    await renderTimeDrivenHtml({
      browser,
      html,
      durationSec,
      width,
      height,
      fps,
      outMp4,
      ffmpegBin,
      envelope,
      words,
      baseW,
      baseH,
      serveVendorDir: isCustomStage ? THREE_VENDOR_DIR : null,
      serveAssetsDir: isCustomStage ? assetsDir : null,
      extraFiles,
      brand,
      videoGraph,
      animationOverrides,
    });
  }

  async function renderParallaxArt({ visual, durationSec, width, height, fps, outMp4, accent, assetsDir, workDir, envelope = [], words = [], brand = null, animationOverrides = null }) {
    const isPortrait = height > width;
    const baseW = isPortrait ? 720 : 1280;
    const baseH = isPortrait ? 1280 : 720;
    const browser = await getBrowser();
    let artFile = resolveAssetPath(visual.src || visual.image || "", assetsDir);
    if (!artFile && /^https?:\/\//i.test(String(visual.src || ""))) {
      const res = await fetch(visual.src, { signal: AbortSignal.timeout(15000) });
      if (res.ok) {
        artFile = path.join(workDir, `artdl-${Date.now()}.img`);
        fs.writeFileSync(artFile, Buffer.from(await res.arrayBuffer()));
      }
    }
    if (!artFile || !fs.existsSync(artFile)) {
      return renderMotionHtml({
        visual: { template: "title", kicker: visual.kicker || "", title: visual.title || "Visual", subtitle: visual.subtitle || "" },
        durationSec, width, height, fps, outMp4, accent, assetsDir, workDir, envelope, words, brand,
      });
    }
    const depthFile = visual.depthSrc ? resolveAssetPath(visual.depthSrc, assetsDir) : "";
    const extraFiles = { "/art.img": artFile };
    if (depthFile && fs.existsSync(depthFile)) extraFiles["/depth.img"] = depthFile;

    const html = buildParallaxArtHtml(visual, { width: baseW, height: baseH, accent, hasDepthMap: Boolean(depthFile), brand });
    await renderTimeDrivenHtml({
      browser,
      html,
      durationSec,
      width,
      height,
      fps,
      outMp4,
      ffmpegBin,
      envelope,
      words,
      baseW,
      baseH,
      serveVendorDir: THREE_VENDOR_DIR,
      extraFiles,
      brand,
      animationOverrides,
    });
  }

  async function renderScene3d({ visual, durationSec, width, height, fps, outMp4, accent, assetsDir, envelope = [], words = [], animationOverrides = null }) {
    const isPortrait = height > width;
    const baseW = isPortrait ? 720 : 1280;
    const baseH = isPortrait ? 1280 : 720;
    const browser = await getBrowser();
    const glbFile = visual.glbPath ? resolveAssetPath(visual.glbPath, assetsDir) : "";
    const html = buildThreeStageHtml(visual, { width: baseW, height: baseH, accent, hasGlb: Boolean(glbFile) });
    await renderTimeDrivenHtml({
      browser,
      html,
      durationSec,
      width,
      height,
      fps,
      outMp4,
      ffmpegBin,
      envelope,
      words,
      baseW,
      baseH,
      serveVendorDir: THREE_VENDOR_DIR,
      extraFiles: glbFile ? { "/asset.glb": glbFile } : {},
      animationOverrides,
    });
  }

  async function renderAppStage({ visual, durationSec, width, height, fps, outMp4, accent, workDir }) {
    // Capture live web app at inner window resolution, then composite inside a floating 3D-framed studio backdrop
    const innerW = Math.round(width * 0.86);
    const innerH = Math.round(height * 0.82);
    const rawAppMp4 = path.join(workDir, `appraw-${Date.now()}.mp4`);
    const bgPng = path.join(workDir, `appbg-${Date.now()}.png`);
    const browser = await getBrowser();
    const useAccent = /^#[0-9a-fA-F]{3,8}$/.test(String(visual.accent || accent || "")) ? String(visual.accent || accent) : "#ef4444";

    await renderWebCapture({
      visual: { ...visual, ambientMotion: visual.ambientMotion !== false },
      durationSec,
      width: innerW,
      height: innerH,
      fps,
      outMp4: rawAppMp4,
      workDir,
    });

    // Render obsidian dark-studio bezel frame harmonizing with parallax-art (subtle hairline glow + editorial bottom-left accent strip)
    const frameX = Math.round((width - innerW) / 2);
    const frameY = Math.round((height - innerH) / 2) + 6;
    const bgPage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    try {
      const titleTxt = escHtml(visual.label || visual.title || visual.url || "Live App");
      await bgPage.setContent(`<!doctype html><html><head><style>
        *{box-sizing:border-box;margin:0;padding:0}
        html,body{width:${width}px;height:${height}px;overflow:hidden;font-family:Inter,system-ui,sans-serif;
          background:radial-gradient(circle at 18% 20%, ${useAccent}2a 0%, transparent 46%),
                     radial-gradient(circle at 82% 78%, rgba(56,189,248,0.22) 0%, transparent 48%),
                     linear-gradient(180deg,#03060f 0%,#050914 60%,#02040b 100%);}
        .win{position:absolute;left:${frameX - 2}px;top:${frameY - 28}px;width:${innerW + 4}px;height:${innerH + 30}px;
          border-radius:16px;background:rgba(6,10,20,0.94);border:1px solid rgba(148,163,184,0.22);
          box-shadow:0 36px 96px rgba(0,0,0,0.86), 0 0 36px ${useAccent}22;}
        .bar{height:26px;display:flex;align-items:center;gap:10px;padding:0 14px;border-bottom:1px solid rgba(148,163,184,0.12);}
        .bar-accent{width:3px;height:13px;border-radius:99px;background:${useAccent};box-shadow:0 0 8px ${useAccent};}
        .url{font-size:12px;font-weight:700;letter-spacing:0.04em;color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      </style></head><body>
        <div class="win"><div class="bar"><span class="bar-accent"></span><span class="url">${titleTxt}</span></div></div>
      </body></html>`, { waitUntil: "load" });
      await bgPage.screenshot({ path: bgPng, type: "png" });
    } finally {
      await bgPage.close();
    }

    try {
      runFfmpeg(ffmpegBin, [
        "-y",
        "-loop", "1", "-t", durationSec.toFixed(3), "-i", bgPng,
        "-i", rawAppMp4,
        "-filter_complex",
        `[0:v][1:v]overlay=${frameX}:${frameY}:shortest=1,format=yuv420p[vout]`,
        "-map", "[vout]",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", "-an",
        outMp4,
      ]);
    } finally {
      try { fs.unlinkSync(rawAppMp4); } catch {}
      try { fs.unlinkSync(bgPng); } catch {}
    }
  }

  async function renderGodot3d({ visual, durationSec, width, height, fps, outMp4, accent, assetsDir, workDir, envelope = [], words = [] }) {
    const godotBase = (process.env.GODOT_RENDER_URL || `http://${resolveGpuHost()}:8882`).replace(/\/+$/, "");
    const rawGodotMp4 = path.join(workDir, `godot-${Date.now()}.mp4`);
    try {
      const res = await fetch(`${godotBase}/v1/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preset: visual.preset || "cluster-orbit",
          durationSec: Math.max(0.8, Math.min(60, Number(durationSec) || 5)),
          width,
          height,
          fps,
          accent: visual.accent || accent || "#ef4444",
          gdscript: visual.gdscript || undefined,
          tscn: visual.tscn || undefined,
        }),
        signal: AbortSignal.timeout(180000),
      });
      if (!res.ok) {
        throw new Error(`Godot render HTTP ${res.status}`);
      }
      fs.writeFileSync(rawGodotMp4, Buffer.from(await res.arrayBuffer()));
    } catch (err) {
      // Clean fallback to Three.js 3D engine if local GPU Godot service (:8882) is unreachable
      return renderScene3d({
        visual: { ...visual, preset: "cluster-mesh" },
        durationSec, width, height, fps, outMp4, accent, assetsDir, envelope, words,
      });
    }

    // Optional crisp glassmorphic HUD title/kicker overlay composited over Godot 3D output
    if (visual.title || visual.subtitle) {
      const overlayPng = path.join(workDir, `ghud-${Date.now()}.png`);
      const browser = await getBrowser();
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
      const useAccent = /^#[0-9a-fA-F]{3,8}$/.test(String(visual.accent || accent || "")) ? String(visual.accent || accent) : "#ef4444";
      try {
        await page.setContent(`<!doctype html><html><head><style>
          *{box-sizing:border-box;margin:0;padding:0}
          html,body{width:${width}px;height:${height}px;background:transparent;font-family:Inter,system-ui,sans-serif;color:#f8fafc;}
          .hud{position:absolute;left:48px;right:48px;bottom:38px;display:flex;align-items:flex-end;}
          .card{max-width:${Math.round(width * 0.72)}px;padding:20px 26px;border-radius:20px;
            background:rgba(4,7,17,0.74);border:1px solid rgba(148,163,184,0.3);backdrop-filter:blur(12px);
            box-shadow:0 24px 60px rgba(0,0,0,0.65);}
          .kicker{font-size:13px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;color:${useAccent};margin-bottom:6px;}
          .title{font-size:${width >= 1600 ? 44 : 34}px;font-weight:900;line-height:1.1;}
          .sub{margin-top:6px;font-size:${width >= 1600 ? 22 : 18}px;color:#cbd5e1;}
        </style></head><body><div class="hud"><div class="card">
          ${visual.kicker ? `<div class="kicker">${escHtml(visual.kicker)}</div>` : ""}
          ${visual.title ? `<div class="title">${escHtml(visual.title)}</div>` : ""}
          ${visual.subtitle ? `<div class="sub">${escHtml(visual.subtitle)}</div>` : ""}
        </div></div></body></html>`, { waitUntil: "load" });
        await page.screenshot({ path: overlayPng, type: "png", omitBackground: true });
      } finally {
        await page.close();
      }
      try {
        runFfmpeg(ffmpegBin, [
          "-y",
          "-i", rawGodotMp4,
          "-loop", "1", "-t", durationSec.toFixed(3), "-i", overlayPng,
          "-filter_complex", "[0:v][1:v]overlay=0:0:shortest=1,format=yuv420p[vout]",
          "-map", "[vout]",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", "-an",
          outMp4,
        ]);
      } finally {
        try { fs.unlinkSync(rawGodotMp4); } catch {}
        try { fs.unlinkSync(overlayPng); } catch {}
      }
      return;
    }

    fs.renameSync(rawGodotMp4, outMp4);
  }

  async function renderImageScene({ visual, durationSec, width, height, fps, outMp4, assetsDir, workDir }) {
    let imgPath = resolveAssetPath(visual.src || visual.image || "", assetsDir);
    if (!imgPath && /^https?:\/\//i.test(String(visual.src || ""))) {
      const res = await fetch(visual.src, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`Failed to fetch image ${visual.src}: HTTP ${res.status}`);
      imgPath = path.join(workDir, `dl-${Date.now()}.img`);
      fs.writeFileSync(imgPath, Buffer.from(await res.arrayBuffer()));
    }
    if (!imgPath || !fs.existsSync(imgPath)) {
      // Fallback cleanly to motion-html card if image missing
      return renderMotionHtml({
        visual: { template: "callout", title: visual.title || "Visual", subtitle: visual.caption || "" },
        durationSec,
        width,
        height,
        fps,
        outMp4,
        accent: "#ef4444",
        workDir,
      });
    }
    const totalFrames = Math.max(15, Math.ceil(durationSec * fps));
    const vf = `scale=${width * 2}:${height * 2}:force_original_aspect_ratio=increase,crop=${width * 2}:${height * 2},zoompan=z='min(zoom+0.0007,1.10)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${width}x${height}:fps=${fps},format=yuv420p`;
    runFfmpeg(ffmpegBin, [
      "-y",
      "-loop",
      "1",
      "-i",
      imgPath,
      "-vf",
      vf,
      "-t",
      durationSec.toFixed(3),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-an",
      outMp4,
    ]);
  }

  async function renderWebCapture({ visual, durationSec, width, height, fps, outMp4, workDir }) {
    const url = String(visual.url || "").trim();
    if (!url) throw new Error("web-capture scene requires visual.url");

    const recDir = path.join(workDir, `rec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    fs.mkdirSync(recDir, { recursive: true });
    const browser = await getBrowser();
    const recStartMs = Date.now();
    const context = await browser.newContext({
      viewport: { width, height },
      recordVideo: { dir: recDir, size: { width, height } },
      ignoreHTTPSErrors: true,
    });
    const page = await context.newPage();
    let rawVideoPath = "";
    let readyOffsetSec = 0;

    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});
      if (visual.readySelector) {
        await page.locator(String(visual.readySelector)).first().waitFor({ state: "visible", timeout: 9000 }).catch(() => {});
      }
      await page.waitForTimeout(Math.max(400, Number(visual.readyWaitMs) || 1200));

      // Inject cinema choreography overlay on documentElement so body zoom never distorts HUD/cursor
      const badgeLabel = String(visual.label || visual.badge || "").trim();
      await page.evaluate((text) => {
        const root = document.documentElement;
        if (!document.getElementById("pc-demo-style")) {
          const st = document.createElement("style");
          st.id = "pc-demo-style";
          st.textContent =
            "@keyframes pcPulse{0%,100%{transform:scale(0.9);opacity:.75}50%{transform:scale(1.3);opacity:1}}" +
            "@keyframes pcLowerIn{0%{opacity:0;transform:translateX(-28px)}100%{opacity:1;transform:translateX(0)}}" +
            "@keyframes pcRipple{0%{transform:translate(-50%,-50%) scale(0.2);opacity:0.95}100%{transform:translate(-50%,-50%) scale(2.4);opacity:0}}";
          root.appendChild(st);
        }

        const cursor = document.createElement("div");
        cursor.id = "pc-demo-cursor";
        cursor.style.cssText =
          "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:28px;height:28px;" +
          "transform:translate3d(240px,180px,0);transition:transform 620ms cubic-bezier(0.22,1,0.36,1);" +
          "filter:drop-shadow(0 4px 10px rgba(0,0,0,0.65)) drop-shadow(0 0 8px rgba(56,189,248,0.55));opacity:0.96;";
        cursor.innerHTML =
          '<svg width="26" height="26" viewBox="0 0 24 24" fill="none">' +
          '<path d="M4 3L19 11.5L12.2 13.4L9.2 20L4 3Z" fill="#ffffff" stroke="#0f172a" stroke-width="1.8" stroke-linejoin="round"/>' +
          "</svg>";
        root.appendChild(cursor);

        const ripple = document.createElement("div");
        ripple.id = "pc-demo-ripple";
        ripple.style.cssText =
          "position:fixed;left:0;top:0;z-index:2147483646;pointer-events:none;width:36px;height:36px;border-radius:999px;" +
          "border:2.5px solid #38bdf8;background:rgba(56,189,248,0.22);opacity:0;";
        root.appendChild(ripple);

        const spotlight = document.createElement("div");
        spotlight.id = "pc-demo-spotlight";
        spotlight.style.cssText =
          "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483645;pointer-events:none;border-radius:14px;" +
          "border:2px solid rgba(239,68,68,0.9);box-shadow:0 0 0 9999px rgba(5,8,17,0.38),0 0 28px rgba(239,68,68,0.45);" +
          "opacity:0;transition:all 420ms cubic-bezier(0.22,1,0.36,1);";
        root.appendChild(spotlight);

        if (text) {
          const badge = document.createElement("div");
          badge.id = "pc-demo-lower-third";
          badge.style.cssText =
            "position:fixed;left:28px;bottom:24px;z-index:2147483644;display:flex;align-items:center;gap:11px;" +
            "padding:10px 18px 10px 14px;border-radius:12px;background:rgba(5,8,17,0.88);" +
            "border:1px solid rgba(148,163,184,0.28);border-left:4px solid #ef4444;color:#f8fafc;" +
            "font-family:Inter,system-ui,sans-serif;font-size:18px;font-weight:700;" +
            "box-shadow:0 14px 36px rgba(0,0,0,0.65);backdrop-filter:blur(10px);" +
            "animation:pcLowerIn 550ms cubic-bezier(0.16,1,0.3,1) both;";
          const dot = document.createElement("span");
          dot.style.cssText =
            "width:9px;height:9px;border-radius:999px;background:#ef4444;box-shadow:0 0 10px #ef4444;" +
            "flex-shrink:0;animation:pcPulse 1.5s ease-in-out infinite;";
          const span = document.createElement("span");
          span.textContent = text;
          badge.appendChild(dot);
          badge.appendChild(span);
          root.appendChild(badge);
        }

        window.__pcDemo = {
          moveCursor(x, y) {
            cursor.style.transform = "translate3d(" + Math.round(x) + "px," + Math.round(y) + "px,0)";
          },
          ripple(x, y) {
            ripple.style.left = Math.round(x) + "px";
            ripple.style.top = Math.round(y) + "px";
            ripple.style.animation = "none";
            void ripple.offsetWidth;
            ripple.style.animation = "pcRipple 560ms cubic-bezier(0.16,1,0.3,1) forwards";
          },
          highlightRect(rect) {
            if (!rect) return;
            const pad = 6;
            spotlight.style.left = Math.round(rect.x - pad) + "px";
            spotlight.style.top = Math.round(rect.y - pad) + "px";
            spotlight.style.width = Math.round(rect.width + pad * 2) + "px";
            spotlight.style.height = Math.round(rect.height + pad * 2) + "px";
            spotlight.style.opacity = "1";
          },
          clearHighlight() {
            spotlight.style.opacity = "0";
          },
          smoothScrollTo(targetY, durationMs) {
            return new Promise((resolve) => {
              const startY = window.scrollY || window.pageYOffset || 0;
              const delta = targetY - startY;
              const dur = Math.max(160, durationMs || 1000);
              const t0 = performance.now();
              function step(now) {
                const p = Math.min(1, (now - t0) / dur);
                const ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
                window.scrollTo(0, startY + delta * ease);
                if (p < 1) requestAnimationFrame(step);
                else resolve();
              }
              requestAnimationFrame(step);
            });
          },
          smoothScrollBy(dy, durationMs) {
            const startY = window.scrollY || window.pageYOffset || 0;
            return window.__pcDemo.smoothScrollTo(Math.max(0, startY + dy), durationMs);
          },
          setCameraZoom(scale, oxRatio, oyRatio, durationMs) {
            const body = document.body;
            if (!body) return;
            const dur = Math.max(180, Number(durationMs) || 850);
            const ox = Math.round((Number.isFinite(oxRatio) ? oxRatio : 0.5) * 100);
            const oy = Math.round((Number.isFinite(oyRatio) ? oyRatio : 0.5) * 100);
            body.style.transition = "transform " + dur + "ms cubic-bezier(0.22,1,0.36,1), transform-origin " + dur + "ms ease";
            body.style.transformOrigin = ox + "% " + oy + "%";
            body.style.transform = Math.abs(scale - 1) < 0.005 ? "scale(1)" : "scale(" + scale + ")";
          },
          showCallout(xRatio, yRatio, label, color) {
            const prev = document.getElementById("pc-demo-callout");
            if (prev) prev.remove();
            const wrap = document.createElement("div");
            wrap.id = "pc-demo-callout";
            const px = Math.round((Number.isFinite(xRatio) ? xRatio : 0.5) * window.innerWidth);
            const py = Math.round((Number.isFinite(yRatio) ? yRatio : 0.35) * window.innerHeight);
            const col = color || "#38bdf8";
            wrap.style.cssText =
              "position:fixed;left:" + px + "px;top:" + py + "px;z-index:2147483647;pointer-events:none;" +
              "transform:translate(-18px,-58px);display:flex;align-items:center;gap:10px;" +
              "padding:9px 16px;border-radius:12px;background:rgba(4,9,20,0.92);color:#f8fafc;" +
              "border:1.5px solid " + col + ";box-shadow:0 16px 38px rgba(0,0,0,0.7),0 0 24px " + col + "55;" +
              "font-family:Inter,system-ui,sans-serif;font-size:16px;font-weight:800;white-space:nowrap;" +
              "animation:pcLowerIn 380ms cubic-bezier(0.16,1,0.3,1) both;";
            const pulse = document.createElement("span");
            pulse.style.cssText =
              "width:10px;height:10px;border-radius:99px;background:" + col + ";box-shadow:0 0 12px " + col + ";animation:pcPulse 1.3s ease-in-out infinite;";
            const txt = document.createElement("span");
            txt.textContent = String(label || "");
            const arrow = document.createElement("svg");
            arrow.setAttribute("width", "24");
            arrow.setAttribute("height", "24");
            arrow.setAttribute("viewBox", "0 0 24 24");
            arrow.style.cssText = "position:absolute;left:12px;bottom:-22px;overflow:visible;";
            arrow.innerHTML = '<path d="M2 0 Q 6 14 14 20" stroke="' + col + '" stroke-width="2.5" fill="none" stroke-linecap="round"/><circle cx="14" cy="20" r="4" fill="' + col + '"/>';
            wrap.appendChild(pulse);
            wrap.appendChild(txt);
            wrap.appendChild(arrow);
            root.appendChild(wrap);
          },
          clearCallout() {
            const prev = document.getElementById("pc-demo-callout");
            if (prev) prev.remove();
          },
        };
      }, badgeLabel);

      await page.waitForTimeout(120);
      readyOffsetSec = Math.max(0, (Date.now() - recStartMs) / 1000);

      async function getLocatorCenter(selector) {
        try {
          const loc = page.locator(selector).first();
          const box = await loc.boundingBox({ timeout: 3000 });
          if (box && box.width > 0 && box.height > 0) {
            return { box, x: box.x + box.width / 2, y: box.y + box.height / 2 };
          }
        } catch {}
        return null;
      }

      const steps = Array.isArray(visual.steps) ? visual.steps : [];
      const started = Date.now();
      for (const step of steps) {
        if (!step || typeof step !== "object") continue;
        const act = String(step.action || "");
        if (act === "wait") {
          await page.waitForTimeout(Math.max(100, Number(step.ms) || 1000));
        } else if (act === "scroll" || act === "smoothScroll") {
          const dy = Number(step.y !== undefined ? step.y : 360);
          const dur = Math.max(200, Number(step.durationMs) || 1200);
          await page.evaluate(({ delta, ms }) => window.__pcDemo && window.__pcDemo.smoothScrollBy(delta, ms), { delta: dy, ms: dur }).catch(() => {});
          await page.waitForTimeout(Math.max(100, Number(step.waitMs !== undefined ? step.waitMs : 400)));
        } else if (act === "scrollTo") {
          const ty = Math.max(0, Number(step.y || 0));
          const dur = Math.max(200, Number(step.durationMs) || 1000);
          await page.evaluate(({ targetY, ms }) => window.__pcDemo && window.__pcDemo.smoothScrollTo(targetY, ms), { targetY: ty, ms: dur }).catch(() => {});
          await page.waitForTimeout(Math.max(100, Number(step.waitMs !== undefined ? step.waitMs : 400)));
        } else if (act === "click" && step.selector) {
          const hit = await getLocatorCenter(step.selector);
          if (hit) {
            await page.evaluate(({ x, y }) => window.__pcDemo && window.__pcDemo.moveCursor(x, y), { x: hit.x, y: hit.y }).catch(() => {});
            await page.waitForTimeout(640);
            await page.evaluate(({ x, y }) => window.__pcDemo && window.__pcDemo.ripple(x, y), { x: hit.x, y: hit.y }).catch(() => {});
            await page.locator(step.selector).first().click({ timeout: 4000 }).catch(() => {});
          }
          await page.waitForTimeout(Number(step.waitMs !== undefined ? step.waitMs : 900));
        } else if (act === "hover" && step.selector) {
          const hit = await getLocatorCenter(step.selector);
          if (hit) {
            await page.evaluate(({ x, y }) => window.__pcDemo && window.__pcDemo.moveCursor(x, y), { x: hit.x, y: hit.y }).catch(() => {});
            await page.waitForTimeout(620);
            await page.locator(step.selector).first().hover({ timeout: 3000 }).catch(() => {});
          }
          await page.waitForTimeout(Number(step.waitMs !== undefined ? step.waitMs : 700));
        } else if (act === "highlight" && step.selector) {
          const hit = await getLocatorCenter(step.selector);
          if (hit) {
            await page.evaluate(({ x, y, rect }) => {
              if (!window.__pcDemo) return;
              window.__pcDemo.moveCursor(x, y);
              window.__pcDemo.highlightRect(rect);
            }, { x: hit.x, y: hit.y, rect: hit.box }).catch(() => {});
            await page.waitForTimeout(Math.max(300, Number(step.durationMs) || 1400));
            await page.evaluate(() => window.__pcDemo && window.__pcDemo.clearHighlight()).catch(() => {});
          }
          await page.waitForTimeout(Number(step.waitMs !== undefined ? step.waitMs : 300));
        } else if (act === "zoom") {
          const scale = Number(step.scale !== undefined ? step.scale : 1.25);
          const dur = Math.max(200, Number(step.durationMs) || 850);
          let ox = Number.isFinite(Number(step.x)) ? Number(step.x) : 0.5;
          let oy = Number.isFinite(Number(step.y)) ? Number(step.y) : 0.5;
          if (step.selector) {
            const hit = await getLocatorCenter(step.selector);
            if (hit) {
              ox = Math.max(0.05, Math.min(0.95, hit.x / width));
              oy = Math.max(0.05, Math.min(0.95, hit.y / height));
              await page.evaluate(({ x, y }) => window.__pcDemo && window.__pcDemo.moveCursor(x, y), { x: hit.x, y: hit.y }).catch(() => {});
            }
          }
          await page.evaluate(({ s, xR, yR, ms }) => window.__pcDemo && window.__pcDemo.setCameraZoom(s, xR, yR, ms), {
            s: scale,
            xR: ox,
            yR: oy,
            ms: dur,
          }).catch(() => {});
          await page.waitForTimeout(dur + Number(step.waitMs !== undefined ? step.waitMs : 900));
        } else if (act === "callout" && step.label) {
          const cx = Number.isFinite(Number(step.x)) ? Number(step.x) : 0.45;
          const cy = Number.isFinite(Number(step.y)) ? Number(step.y) : 0.35;
          const dur = Math.max(400, Number(step.durationMs) || 2000);
          await page.evaluate(({ x, y, lbl, col }) => window.__pcDemo && window.__pcDemo.showCallout(x, y, lbl, col), {
            x: cx,
            y: cy,
            lbl: String(step.label),
            col: String(step.accent || "#38bdf8"),
          }).catch(() => {});
          await page.waitForTimeout(dur);
          if (step.clear !== false) {
            await page.evaluate(() => window.__pcDemo && window.__pcDemo.clearCallout()).catch(() => {});
          }
        } else if (act === "dragOrbit") {
          const sel = String(step.selector || "canvas");
          const hit = await getLocatorCenter(sel);
          const cx = hit ? hit.x : width * 0.5;
          const cy = hit ? hit.y : height * 0.5;
          const dx = Number(step.dx !== undefined ? step.dx : 220);
          const dy = Number(step.dy !== undefined ? step.dy : -30);
          const dragSteps = Math.max(6, Number(step.steps) || 22);
          const dur = Math.max(400, Number(step.durationMs) || 1800);
          const stepDelay = Math.max(16, Math.round(dur / dragSteps));
          await page.evaluate(({ x, y }) => window.__pcDemo && window.__pcDemo.moveCursor(x, y), { x: cx, y: cy }).catch(() => {});
          await page.waitForTimeout(520);
          await page.mouse.move(cx, cy);
          await page.mouse.down();
          for (let s = 1; s <= dragSteps; s++) {
            const p = s / dragSteps;
            const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
            const nx = cx + dx * ease;
            const ny = cy + dy * ease;
            await page.mouse.move(nx, ny);
            await page.evaluate(({ x, y }) => {
              const cur = document.getElementById("pc-demo-cursor");
              if (cur) {
                cur.style.transition = "none";
                cur.style.transform = "translate3d(" + Math.round(x) + "px," + Math.round(y) + "px,0)";
              }
            }, { x: nx, y: ny }).catch(() => {});
            await page.waitForTimeout(stepDelay);
          }
          await page.mouse.up();
          await page.evaluate(() => {
            const cur = document.getElementById("pc-demo-cursor");
            if (cur) cur.style.transition = "transform 620ms cubic-bezier(0.22,1,0.36,1)";
          }).catch(() => {});
          await page.waitForTimeout(Number(step.waitMs !== undefined ? step.waitMs : 400));
        } else if (act === "select" && step.selector) {
          const hit = await getLocatorCenter(step.selector);
          if (hit) {
            await page.evaluate(({ x, y }) => window.__pcDemo && window.__pcDemo.moveCursor(x, y), { x: hit.x, y: hit.y }).catch(() => {});
            await page.waitForTimeout(500);
          }
          await page.locator(step.selector).first().selectOption(String(step.value || ""), { timeout: 3000 }).catch(() => {});
          await page.waitForTimeout(Number(step.waitMs !== undefined ? step.waitMs : 800));
        } else if (act === "type" && step.selector) {
          const hit = await getLocatorCenter(step.selector);
          if (hit) {
            await page.evaluate(({ x, y }) => window.__pcDemo && window.__pcDemo.moveCursor(x, y), { x: hit.x, y: hit.y }).catch(() => {});
            await page.waitForTimeout(500);
          }
          await page.locator(step.selector).first().fill(String(step.text || ""), { timeout: 3000 }).catch(() => {});
          await page.waitForTimeout(Number(step.waitMs !== undefined ? step.waitMs : 600));
        }
      }

      // Keep remaining tail alive with subtle camera motion instead of freezing dead
      const targetCaptureMs = Math.min(Math.max(2200, Math.round(durationSec * 1000) + 500), 35000);
      const elapsed = Date.now() - started;
      if (elapsed < targetCaptureMs) {
        const remainingMs = targetCaptureMs - elapsed;
        if (visual.ambientMotion !== false && remainingMs > 450) {
          await page.evaluate((ms) => {
            if (window.__pcDemo) window.__pcDemo.setCameraZoom(1.045, 0.52, 0.45, ms);
          }, remainingMs).catch(() => {});
        }
        await page.waitForTimeout(remainingMs);
      }
      const videoObj = page.video();
      await page.close();
      if (videoObj) rawVideoPath = await videoObj.path();
    } finally {
      await context.close().catch(() => {});
    }

    if (!rawVideoPath || !fs.existsSync(rawVideoPath)) {
      throw new Error(`web-capture produced no video for ${url}`);
    }

    try {
      const rawDur = probeVideoDurationSec(rawVideoPath);
      const safeOffset = rawDur > durationSec + 0.25 ? Math.min(readyOffsetSec, Math.max(0, rawDur - durationSec - 0.1)) : 0;
      const needsLoop = rawDur > 0 && rawDur - safeOffset < durationSec - 0.05;
      const args = ["-y"];
      if (needsLoop) {
        args.push("-stream_loop", "-1");
      } else if (safeOffset > 0.05) {
        args.push("-ss", safeOffset.toFixed(3));
      }
      args.push(
        "-i", rawVideoPath,
        "-t", durationSec.toFixed(3),
        "-vf", `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#050811,fps=${fps},format=yuv420p`,
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "19",
        "-pix_fmt", "yuv420p",
        "-an",
        outMp4
      );
      runFfmpeg(ffmpegBin, args);
    } finally {
      try {
        fs.rmSync(recDir, { recursive: true, force: true });
      } catch {}
    }
  }

  function clampNum(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function buildVideoClipFilterPlan({ visual = {}, rawDur = 0, durationSec = 4, width = 1080, height = 1920, fps = 24 } = {}) {
    const startSec = Math.max(0, Number(visual.startSec) || 0);
    const rawEndSec = Number(visual.endSec !== undefined ? visual.endSec : visual.trimEndSec);
    const hasTrimEnd =
      Number.isFinite(rawEndSec) &&
      rawEndSec > startSec + 0.5 &&
      (rawDur <= 0 || rawEndSec < rawDur - 0.02);
    const effectiveEndSec = hasTrimEnd ? (rawDur > 0 ? Math.min(rawDur, rawEndSec) : rawEndSec) : rawDur;
    const availDur = effectiveEndSec > startSec ? effectiveEndSec - startSec : rawDur;
    const trimFilter = hasTrimEnd ? `trim=duration=${availDur.toFixed(3)},setpts=PTS-STARTPTS,` : "";
    const fit =
      visual.fit === "contain"
        ? `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#050811`
        : `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`;

    const useStretch = !visual.nativeAudio && availDur > 1.2 && durationSec / availDur >= 0.55 && durationSec / availDur <= 1.38;
    const ptsFilter = useStretch ? `setpts=${(durationSec / availDur).toFixed(4)}*PTS,` : "";
    const needsLoop = !useStretch && (availDur <= 0 || availDur < durationSec - 0.05);

    const cam = visual.cameraMotion && typeof visual.cameraMotion === "object" ? visual.cameraMotion : null;
    let zoomStart = cam ? clampNum(cam.zoomStart, 1.0, 2.2, 1.0) : 1.0;
    let zoomEnd = cam ? clampNum(cam.zoomEnd, 1.0, 2.2, zoomStart) : 1.0;
    const focusX = cam ? clampNum(cam.focusX, 0.0, 1.0, 0.5) : 0.5;
    const focusY = cam ? clampNum(cam.focusY, 0.0, 1.0, 0.5) : 0.5;
    const panX = cam ? clampNum(cam.panX, -0.45, 0.45, 0.0) : 0.0;
    const panY = cam ? clampNum(cam.panY, -0.45, 0.45, 0.0) : 0.0;
    const hasCamMotion = Boolean(
      cam && (zoomStart > 1.001 || zoomEnd > 1.001 || Math.abs(panX) > 0.001 || Math.abs(panY) > 0.001)
    );
    if (hasCamMotion && zoomStart <= 1.001 && zoomEnd <= 1.001) {
      zoomStart = 1.06;
      zoomEnd = 1.06;
    }

    const isVertical = height > width;
    const punchCfg = visual.punchCut && typeof visual.punchCut === "object" ? visual.punchCut : null;
    const hasPunchCut = Boolean(
      !hasCamMotion &&
      isVertical &&
      durationSec >= 3.5 &&
      visual.punchCut !== false &&
      (visual.punchCut === true || punchCfg !== null || visual.punchCut === undefined)
    );

    let coreFilter = "";
    if (hasCamMotion) {
      const totalFrames = Math.max(2, Math.round(Math.max(0.5, durationSec) * fps));
      const ow = width * 2;
      const oh = height * 2;
      const zExpr = `${zoomStart.toFixed(4)}+(${(zoomEnd - zoomStart).toFixed(4)})*min(1,on/${totalFrames})`;
      const xExpr = `(iw-iw/zoom)*max(0,min(1,${focusX.toFixed(4)}+(${panX.toFixed(4)})*min(1,on/${totalFrames})))`;
      const yExpr = `(ih-ih/zoom)*max(0,min(1,${focusY.toFixed(4)}+(${panY.toFixed(4)})*min(1,on/${totalFrames})))`;
      coreFilter =
        `${trimFilter}${ptsFilter}fps=${fps},` +
        `scale=${ow}:${oh}:force_original_aspect_ratio=increase,crop=${ow}:${oh},` +
        `zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=1:s=${width}x${height}:fps=${fps}`;
    } else if (hasPunchCut) {
      const totalFrames = Math.max(4, Math.round(Math.max(0.5, durationSec) * fps));
      const atRatio = punchCfg ? clampNum(punchCfg.atRatio, 0.25, 0.8, 0.52) : 0.52;
      const pZoom = punchCfg ? clampNum(punchCfg.zoom, 1.06, 1.45, 1.16) : 1.16;
      const pFocusX = punchCfg ? clampNum(punchCfg.focusX, 0.0, 1.0, 0.5) : 0.5;
      const pFocusY = punchCfg ? clampNum(punchCfg.focusY, 0.0, 1.0, 0.45) : 0.45;
      const cutFrame = Math.max(2, Math.round(totalFrames * atRatio));
      const ow = Math.round(width * 1.25);
      const oh = Math.round(height * 1.25);
      const zExpr = `if(gte(on,${cutFrame}),${pZoom.toFixed(3)},1.0)`;
      const xExpr = `(iw-iw/zoom)*${pFocusX.toFixed(4)}`;
      const yExpr = `(ih-ih/zoom)*${pFocusY.toFixed(4)}`;
      coreFilter =
        `${trimFilter}${ptsFilter}fps=${fps},` +
        `scale=${ow}:${oh}:force_original_aspect_ratio=increase,crop=${ow}:${oh},` +
        `zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=1:s=${width}x${height}:fps=${fps}`;
    } else {
      coreFilter = `${trimFilter}${ptsFilter}${fit},fps=${fps}`;
    }

    const grade = visual.grade && typeof visual.grade === "object" ? visual.grade : null;
    const gradeParts = [];
    if (grade) {
      const gamma = clampNum(grade.gamma, 0.6, 1.8, 1.0);
      const contrast = clampNum(grade.contrast, 0.7, 1.6, 1.0);
      const saturation = clampNum(grade.saturation, 0.5, 1.8, 1.0);
      const brightness = clampNum(grade.brightness, -0.25, 0.25, 0.0);
      if (
        Math.abs(gamma - 1.0) > 0.005 ||
        Math.abs(contrast - 1.0) > 0.005 ||
        Math.abs(saturation - 1.0) > 0.005 ||
        Math.abs(brightness) > 0.005
      ) {
        gradeParts.push(
          `eq=gamma=${gamma.toFixed(3)}:contrast=${contrast.toFixed(3)}:saturation=${saturation.toFixed(3)}:brightness=${brightness.toFixed(3)}`
        );
      }
      if (grade.vignette) {
        const angle = clampNum(grade.vignette === true ? 0.28 : grade.vignette, 0.1, 0.7, 0.28);
        gradeParts.push(`vignette=angle=${angle.toFixed(3)}`);
      }
    }

    const filterChain = gradeParts.length ? `${coreFilter},${gradeParts.join(",")}` : coreFilter;
    return { startSec, effectiveEndSec, availDur, useStretch, needsLoop, hasCamMotion, hasPunchCut, filterChain };
  }

  async function renderVideoClip({ visual, durationSec, width, height, fps, outMp4, assetsDir, workDir = os.tmpdir(), accent = "#ef4444", brand = null }) {
    const clipPath = resolveAssetPath(visual.src || visual.file || "", assetsDir);
    if (!clipPath || !fs.existsSync(clipPath)) {
      throw new Error(`video-clip source not found: ${visual.src || visual.file || "(empty)"}`);
    }
    const rawDur = probeVideoDurationSec(clipPath);
    const plan = buildVideoClipFilterPlan({ visual, rawDur, durationSec, width, height, fps });
    const args = ["-y"];
    if (plan.startSec > 0.05) {
      args.push("-ss", plan.startSec.toFixed(3));
    }
    if (plan.needsLoop) {
      args.push("-stream_loop", "-1");
    }

    const wantsOutro = Boolean(
      visual.showOutroStrip ||
      (visual.template === "outro") ||
      (brand && (visual.repoUrl || visual.githubHandle))
    );

    if (!wantsOutro) {
      args.push(
        "-i", clipPath,
        "-t", durationSec.toFixed(3),
        "-vf", `${plan.filterChain},format=yuv420p`,
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "18",
        "-pix_fmt", "yuv420p",
        "-an",
        outMp4
      );
      runFfmpeg(ffmpegBin, args);
      return;
    }

    fs.mkdirSync(workDir, { recursive: true });
    const overlayPng = path.join(workDir, `outro-${Date.now()}.png`);
    const isVertical = height > width;
    const outroPos = String(visual.outroPosition || (isVertical ? "top" : "bottom")).toLowerCase() === "top" ? "top" : "bottom";
    const sideMargin = isVertical ? Math.round(width * 0.045) : 56;
    const posCss =
      outroPos === "top"
        ? `top:${Math.round(height * 0.065)}px;`
        : `bottom:${isVertical ? Math.round(height * 0.085) : 42}px;`;
    const browser = await getBrowser();
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    try {
      const outroHtml = StageKit.outroStripHtml({
        repoUrl: visual.repoUrl || (brand && (brand.displayRepoUrl || brand.repoUrl)) || "",
        handle: visual.githubHandle || (brand && (brand.displayHandle || brand.githubHandle)) || "",
        tagline: visual.tagline || (brand && brand.tagline) || "OPEN SOURCE · POCKET CLOUD",
        accent: visual.accent || accent || "#f59e0b",
      });
      const brandPayload = brand ? JSON.stringify(brand).replace(/<\//g, "<\\/") : "null";
      await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
        *{box-sizing:border-box;margin:0;padding:0}
        html,body{width:${width}px;height:${height}px;background:transparent;overflow:hidden;font-family:Inter,"Segoe UI",system-ui,sans-serif;}
        .outro-wrap{position:absolute;left:${sideMargin}px;right:${sideMargin}px;${posCss}display:flex;justify-content:center;}
      </style><script>window.__BRAND__=${brandPayload};</script></head><body><div class="outro-wrap">${outroHtml}</div></body></html>`, { waitUntil: "load" });
      await page.screenshot({ path: overlayPng, type: "png", omitBackground: true });
    } finally {
      await page.close();
    }

    try {
      args.push(
        "-i", clipPath,
        "-loop", "1", "-t", durationSec.toFixed(3), "-i", overlayPng,
        "-t", durationSec.toFixed(3),
        "-filter_complex", `[0:v]${plan.filterChain},format=rgba[bg];[bg][1:v]overlay=0:0:shortest=1,format=yuv420p[vout]`,
        "-map", "[vout]",
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "18",
        "-pix_fmt", "yuv420p",
        "-an",
        outMp4
      );
      runFfmpeg(ffmpegBin, args);
    } finally {
      try { fs.unlinkSync(overlayPng); } catch {}
    }
  }

  async function renderColabVideo({ visual, durationSec, width, height, fps, outMp4, assetsDir, workDir, accent, brand }) {
    const targetSrc = String(visual.src || visual.file || "").trim();
    let clipPath = targetSrc ? resolveAssetPath(targetSrc, assetsDir) : "";
    if ((!clipPath || !fs.existsSync(clipPath)) && visual.type === "colab-video" && colabClient && visual.autoRender !== false && targetSrc) {
      await colabClient.renderBatch({
        assetsDir,
        gpu: visual.gpu || "L4",
        engine: visual.engine || "ltx-i2v",
        clips: [
          {
            id: path.basename(targetSrc, path.extname(targetSrc)),
            keyframe: visual.keyframe || visual.image || "",
            prompt: visual.prompt || visual.title || "Smooth natural cinematic motion, coherent lighting, crisp detail",
            negativePrompt: visual.negativePrompt,
            durationSec,
            width,
            height,
            fps,
            steps: visual.steps,
            guidanceScale: visual.guidanceScale,
            outputFile: path.basename(targetSrc),
          },
        ],
      });
      clipPath = resolveAssetPath(targetSrc, assetsDir);
    } else if ((!clipPath || !fs.existsSync(clipPath)) && visual.type === "local-video" && localVideoClient && visual.autoRender !== false && targetSrc) {
      const kfRef = visual.keyframe || visual.image || "";
      const imagePath = kfRef ? resolveAssetPath(kfRef, assetsDir) : "";
      const outPath = path.join(assetsDir, path.basename(targetSrc));
      await localVideoClient.generateClip({
        prompt: visual.prompt || visual.title || "Smooth natural cinematic motion, coherent lighting, crisp detail",
        negativePrompt: visual.negativePrompt,
        imagePath: imagePath && fs.existsSync(imagePath) ? imagePath : "",
        engine: visual.engine || "ltx-i2v",
        aspectRatio: height > width ? "9:16" : "16:9",
        width: Number(visual.width) || undefined,
        height: Number(visual.height) || undefined,
        durationSec,
        chunkSec: visual.chunkSec || 2.0,
        maxChunks: Number(visual.maxChunks) || undefined,
        fps: Number(visual.fps) || fps,
        targetFps: Number(visual.targetFps) || undefined,
        steps: visual.steps || 20,
        guidanceScale: visual.guidanceScale || 3.5,
        superRes: visual.superRes || undefined,
        upscaleTo: visual.upscaleTo || `${width}x${height}`,
        outPath,
      });
      clipPath = resolveAssetPath(targetSrc, assetsDir);
    }
    if (!clipPath || !fs.existsSync(clipPath)) {
      const label =
        visual.type === "veo-video"
          ? "Veo"
          : visual.type === "local-video"
            ? "Local Video (gpu-host-1)"
            : "Colab";
      throw new Error(
        `${label} clip '${targetSrc || "(unset)"}' is not rendered yet. Generate or upload the clip in Video Studio first.`
      );
    }
    await renderVideoClip({
      visual: { ...visual, src: path.basename(clipPath) },
      durationSec,
      width,
      height,
      fps,
      outMp4,
      assetsDir,
      workDir,
      accent,
      brand,
    });
  }

  async function renderSceneVisual({ visual, durationSec, width, height, fps, outMp4, accent, assetsDir, workDir, envelope = [], words = [], brand = null, videoGraph = null, animationOverrides = null }) {
    fs.mkdirSync(path.dirname(outMp4), { recursive: true });
    fs.mkdirSync(workDir, { recursive: true });

    if (visual.type === "broll-sequence" && Array.isArray(visual.shots) && visual.shots.length > 0) {
      const totalWeight = visual.shots.reduce((s, x) => s + (Number(x.weight) > 0 ? Number(x.weight) : 1), 0) || 1;
      const partFiles = [];
      let remaining = durationSec;
      let cursor = 0;
      for (let i = 0; i < visual.shots.length; i++) {
        const shot = visual.shots[i];
        const w = Number(shot.weight) > 0 ? Number(shot.weight) : 1;
        const shotDur = i === visual.shots.length - 1 ? Math.max(0.4, remaining) : Math.max(0.4, (w / totalWeight) * durationSec);
        const shotStart = cursor;
        const shotEnd = shotStart + shotDur;
        cursor = shotEnd;
        remaining -= shotDur;

        // Time-slice words & envelope to each shot window so sub-shot captions & reactivity match
        const shotWords = Array.isArray(words)
          ? words
              .filter((wd) => wd && wd.end > shotStart && wd.start < shotEnd)
              .map((wd) => ({
                ...wd,
                start: Math.max(0, Number((wd.start - shotStart).toFixed(3))),
                end: Math.min(shotDur, Number((wd.end - shotStart).toFixed(3))),
              }))
          : [];
        const envLen = Array.isArray(envelope) ? envelope.length : 0;
        const eStartIdx = envLen ? Math.floor((shotStart / Math.max(0.5, durationSec)) * envLen) : 0;
        const eEndIdx = envLen ? Math.max(eStartIdx + 1, Math.ceil((shotEnd / Math.max(0.5, durationSec)) * envLen)) : 0;
        const shotEnvelope = envLen ? envelope.slice(eStartIdx, eEndIdx) : [];

        const partMp4 = path.join(workDir, `shot-${i}-${Date.now()}.mp4`);
        await renderSceneVisual({
          visual: shot.visual || { type: "motion-html", template: "callout", title: "Shot" },
          durationSec: shotDur,
          width,
          height,
          fps,
          outMp4: partMp4,
          accent,
          assetsDir,
          workDir,
          envelope: shotEnvelope,
          words: shotWords,
          brand,
          animationOverrides,
        });
        partFiles.push(partMp4);
      }
      const listFile = path.join(workDir, `shots-${Date.now()}.txt`);
      fs.writeFileSync(listFile, partFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"), "utf8");
      runFfmpeg(ffmpegBin, ["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", outMp4]);
      return outMp4;
    }

    if (visual.type === "godot-3d") {
      await renderGodot3d({ visual, durationSec, width, height, fps, outMp4, accent, assetsDir, workDir, envelope, words });
    } else if (visual.type === "parallax-art") {
      await renderParallaxArt({ visual, durationSec, width, height, fps, outMp4, accent, assetsDir, workDir, envelope, words, brand, animationOverrides });
    } else if (visual.type === "scene-3d") {
      await renderScene3d({ visual, durationSec, width, height, fps, outMp4, accent, assetsDir, envelope, words, animationOverrides });
    } else if (visual.type === "app-stage") {
      await renderAppStage({ visual, durationSec, width, height, fps, outMp4, accent, workDir });
    } else if (visual.type === "web-capture") {
      await renderWebCapture({ visual, durationSec, width, height, fps, outMp4, workDir });
    } else if (visual.type === "image") {
      await renderImageScene({ visual, durationSec, width, height, fps, outMp4, assetsDir, workDir });
    } else if (visual.type === "video-clip") {
      await renderVideoClip({ visual, durationSec, width, height, fps, outMp4, assetsDir, workDir, accent, brand });
    } else if (visual.type === "colab-video" || visual.type === "veo-video" || visual.type === "local-video") {
      await renderColabVideo({ visual, durationSec, width, height, fps, outMp4, assetsDir, workDir, accent, brand });
    } else {
      await renderMotionHtml({ visual, durationSec, width, height, fps, outMp4, accent, assetsDir, workDir, envelope, words, brand, videoGraph, animationOverrides });
    }
    return outMp4;
  }

  async function getRendererHealth() {
    const godotUrl = (process.env.GODOT_RENDER_URL || `http://${resolveGpuHost()}:8882`).replace(/\/+$/, "");
    let godot = { ok: false, url: godotUrl };
    try {
      const r = await fetch(`${godotUrl}/health`, { signal: AbortSignal.timeout(3000) });
      if (r.ok) godot = { ...(await r.json()), url: godotUrl };
    } catch (err) {
      godot.error = err && err.message ? err.message : "unreachable";
    }
    let colab = { ok: false, installed: false, authenticated: false };
    if (colabClient && typeof colabClient.getStatus === "function") {
      colab = await colabClient.getStatus().catch((err) => ({ ok: false, error: err && err.message ? err.message : "status failed" }));
    }
    let localVideo = { ok: false, configured: false };
    if (localVideoClient && typeof localVideoClient.getStatus === "function") {
      localVideo = await localVideoClient.getStatus().catch((err) => ({ ok: false, error: err && err.message ? err.message : "status failed" }));
    }
    return {
      threeJsVendored: fs.existsSync(path.join(THREE_VENDOR_DIR, "three.module.js")),
      godot,
      colab,
      localVideo,
    };
  }

  async function renderThumbnail({ thumbnail, bgImagePath = "", outPng }) {
    let bgDataUrl = "";
    if (bgImagePath && fs.existsSync(bgImagePath)) {
      const ext = path.extname(bgImagePath).toLowerCase() === ".jpg" ? "jpeg" : "png";
      bgDataUrl = `data:image/${ext};base64,${fs.readFileSync(bgImagePath).toString("base64")}`;
    }
    const html = buildThumbnailDocument(thumbnail, bgDataUrl);
    const browser = await getBrowser();
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    try {
      await page.setContent(html, { waitUntil: "load" });
      await page.waitForTimeout(80);
      await page.screenshot({ path: outPng, type: "png" });
    } finally {
      await page.close();
    }
    return outPng;
  }

  async function renderContactSheet({ timeline = [], sceneVideos = [], finalVideoPath = "", outPng, workDir, width: vidW = 1280, height: vidH = 720, format = "" }) {
    const isVertical = format === "9:16" || Number(vidH) > Number(vidW);
    const useFinalVideo = Boolean(finalVideoPath && fs.existsSync(finalVideoPath));
    const offsets = [0.2, 0.55, 0.85];
    const thumbs = [];
    for (let i = 0; i < timeline.length; i++) {
      const seg = timeline[i];
      const mp4 = sceneVideos[i];
      const dur = Math.max(0.4, Number(seg.durationSec) || 1);
      const segStart = Math.max(0, Number(seg.startSec) || 0);
      const frames = [];
      for (let k = 0; k < offsets.length; k++) {
        const framePath = path.join(workDir, `cs-${i}-${k}.png`);
        let dataUrl = "";
        const localTs = Math.max(0.05, Math.min(dur - 0.08, dur * offsets[k]));
        if (useFinalVideo) {
          try {
            const absTs = Math.max(0.05, segStart + localTs);
            runFfmpeg(ffmpegBin, ["-y", "-ss", absTs.toFixed(2), "-i", finalVideoPath, "-frames:v", "1", "-vf", isVertical ? "scale=270:-1" : "scale=360:-1", framePath]);
          } catch {}
        }
        if (!fs.existsSync(framePath) && mp4 && fs.existsSync(mp4)) {
          try {
            runFfmpeg(ffmpegBin, ["-y", "-ss", localTs.toFixed(2), "-i", mp4, "-frames:v", "1", "-vf", isVertical ? "scale=270:-1" : "scale=360:-1", framePath]);
          } catch {}
        }
        if (fs.existsSync(framePath)) {
          dataUrl = `data:image/png;base64,${fs.readFileSync(framePath).toString("base64")}`;
        }
        frames.push({ pct: Math.round(offsets[k] * 100), dataUrl });
      }
      thumbs.push({ ...seg, frames });
    }

    const cols = isVertical ? 4 : 2;
    const rows = Math.max(1, Math.ceil(thumbs.length / cols));
    const width = 1600;
    const height = isVertical ? Math.max(460, 120 + rows * 320) : Math.max(460, 120 + rows * 255);

    const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { width: ${width}px; min-height: ${height}px; background: #050811; color: #f8fafc; font-family: Inter, system-ui, sans-serif; padding: 26px; }
  h1 { font-size: 24px; margin-bottom: 18px; color: #f1f5f9; }
  .grid { display: grid; grid-template-columns: repeat(${cols}, 1fr); gap: 18px; }
  .card { background: #0f172a; border: 1px solid #334155; border-radius: 14px; overflow: hidden; }
  .strip { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px; background: #020617; }
  .cell { position: relative; ${isVertical ? "aspect-ratio: 9 / 16;" : "height: 144px;"} background: #020617; overflow: hidden; }
  .cell img { width: 100%; height: 100%; object-fit: ${isVertical ? "contain" : "cover"}; display: block; }
  .pct { position: absolute; right: 6px; bottom: 6px; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; background: rgba(2, 6, 23, 0.78); color: #cbd5e1; }
  .meta { padding: 10px 14px; font-size: 14px; }
  .meta strong { color: #f87171; }
  .meta .time { color: #94a3b8; font-family: monospace; margin-left: 8px; }
  .meta .vtype { float: right; font-size: 11px; color: #38bdf8; font-family: monospace; }
  .meta .chap { color: #cbd5e1; margin-top: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style></head><body>
  <h1>Contact Sheet (${thumbs.length} scenes · 20% / 55% / 85% filmstrip)</h1>
  <div class="grid">
    ${thumbs
      .map(
        (t, idx) => `<div class="card">
        <div class="strip">
          ${t.frames
            .map(
              (fr) => `<div class="cell">${fr.dataUrl ? `<img src="${fr.dataUrl}" alt="">` : ""}<span class="pct">${fr.pct}%</span></div>`
            )
            .join("")}
        </div>
        <div class="meta">
          <div><strong>#${idx + 1} ${escHtml(t.sceneId)}</strong><span class="time">${t.startSec.toFixed(1)}s–${t.endSec.toFixed(1)}s</span><span class="vtype">${escHtml(t.visualType || "")}</span></div>
          <div class="chap">${escHtml(t.chapter || "")}</div>
        </div>
      </div>`
      )
      .join("")}
  </div>
</body></html>`;

    const browser = await getBrowser();
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    try {
      await page.setContent(html, { waitUntil: "load" });
      await page.screenshot({ path: outPng, type: "png", fullPage: true });
    } finally {
      await page.close();
    }
    return outPng;
  }

  async function auditProjectMotionStages({ project, width = null, height = null, fps = 30, brand = null, audioTimingsByScene = null, animationOverridesByScene = null } = {}) {
    const sb = (project && project.storyboard) || {};
    const isPortrait = String(sb.format || (project && project.format) || "16:9").trim() === "9:16";
    const useW = width || (isPortrait ? 720 : 1280);
    const useH = height || (isPortrait ? 1280 : 720);
    const baseW = isPortrait ? 720 : 1280;
    const baseH = isPortrait ? 1280 : 720;
    const accent = (sb.styleLock && sb.styleLock.accent) || "#f59e0b";
    const assetsDir = (project && project.assetsDir) || "";
    const activeScenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter(
      (s) => s && !s.skipped && s.visual && s.visual.type === "motion-html" && s.visual.animated !== false
    );
    if (!activeScenes.length) {
      return { ok: true, passed: true, sceneCount: 0, failCount: 0, warnCount: 0, scenes: [] };
    }
    const browser = await getBrowser();
    const results = [];
    let totalFails = 0;
    let totalWarns = 0;
    for (const sc of activeScenes) {
      const visual = sc.visual || {};
      const audioTiming = audioTimingsByScene && audioTimingsByScene[sc.id] ? audioTimingsByScene[sc.id] : null;
      const estWords = String(sc.narration || "").replace(/\[[^\]]+\]/g, " ").trim().split(/\s+/).filter(Boolean).length;
      const durationSec =
        audioTiming && Number.isFinite(Number(audioTiming.durationSec)) && Number(audioTiming.durationSec) > 0
          ? Number(audioTiming.durationSec)
          : Number(visual.durationSec) || Math.max(2.5, Number((estWords / 2.6).toFixed(2)));
      const sceneWords = audioTiming && Array.isArray(audioTiming.words) ? audioTiming.words : null;
      const bgFile = visual.bgImage || visual.src ? resolveAssetPath(visual.bgImage || visual.src, assetsDir) : "";
      const proxySpriteFile = resolveAssetPath(visual.proxySprite || "actor-proxy.png", assetsDir);
      const scoutSpriteFile = resolveAssetPath(visual.scoutSprite || "actor-scout.png", assetsDir);
      const hasProxySprite = Boolean(proxySpriteFile && fs.existsSync(proxySpriteFile));
      const hasScoutSprite = Boolean(scoutSpriteFile && fs.existsSync(scoutSpriteFile));
      let html = "";
      let isCustomStage = visual.template === "custom";
      try {
        if (visual.htmlSrc) {
          const htmlPath = resolveAssetPath(visual.htmlSrc, assetsDir);
          if (!htmlPath || !fs.existsSync(htmlPath)) {
            throw new Error(`motion-html htmlSrc not found: ${visual.htmlSrc}`);
          }
          html = fs.readFileSync(htmlPath, "utf8");
          isCustomStage = true;
        } else {
          html = buildKineticStageHtml(visual, {
            width: baseW,
            height: baseH,
            accent,
            durationSec,
            brand,
            hasProxySprite,
            hasScoutSprite,
          });
        }
        const extraFiles = {};
        if (bgFile) extraFiles["/bg.img"] = bgFile;
        if (hasProxySprite) extraFiles["/actor-proxy.png"] = proxySpriteFile;
        if (hasScoutSprite) extraFiles["/actor-scout.png"] = scoutSpriteFile;
        const res = await renderTimeDrivenHtml({
          browser,
          html,
          durationSec,
          width: useW,
          height: useH,
          fps,
          outMp4: "",
          ffmpegBin,
          baseW,
          baseH,
          words: sceneWords,
          serveVendorDir: isCustomStage ? THREE_VENDOR_DIR : null,
          serveAssetsDir: isCustomStage ? assetsDir : null,
          extraFiles,
          brand,
          animationOverrides: animationOverridesByScene && animationOverridesByScene[sc.id] ? animationOverridesByScene[sc.id] : null,
          auditOnly: true,
        });
        const domErrors = Array.isArray(res && res.domErrors) ? res.domErrors : [];
        const domAudit = (res && res.domAudit) || null;
        const lifeReport = evaluateSceneLifeRules({
          scene: sc,
          dom: domAudit,
          frames: null,
          storyboard: sb,
        });
        const checks = Array.isArray(lifeReport.checks) ? lifeReport.checks.slice() : [];
        for (const errMsg of domErrors) {
          checks.push({
            id: `dom-js-error-${sc.id}`,
            scope: sc.id,
            severity: "fail",
            category: "visual-dom",
            message: `Scene '${sc.id}' runtime DOM/JS error: ${errMsg}`,
          });
        }
        const failCount = checks.filter((c) => c && (c.severity === "fail" || c.status === "fail")).length;
        const warnCount = checks.filter((c) => c && (c.severity === "warn" || c.status === "warn")).length;
        totalFails += failCount;
        totalWarns += warnCount;
        results.push({
          sceneId: sc.id,
          durationSec,
          passed: failCount === 0,
          failCount,
          warnCount,
          domErrors,
          checks,
          metrics: lifeReport.metrics || null,
        });
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        totalFails += 1;
        results.push({
          sceneId: sc.id,
          durationSec,
          passed: false,
          failCount: 1,
          warnCount: 0,
          domErrors: [msg],
          checks: [
            {
              id: `stage-preflight-error-${sc.id}`,
              scope: sc.id,
              severity: "fail",
              category: "visual-dom",
              message: `Scene '${sc.id}' preflight error: ${msg}`,
            },
          ],
          metrics: null,
        });
      }
    }
    return {
      ok: true,
      passed: totalFails === 0,
      sceneCount: activeScenes.length,
      failCount: totalFails,
      warnCount: totalWarns,
      scenes: results,
    };
  }

  return {
    ffmpegBin,
    ffprobeBin,
    buildVideoClipFilterPlan,
    renderSceneVisual,
    renderThumbnail,
    renderContactSheet,
    auditProjectMotionStages,
    getRendererHealth,
    getBrowser,
    closeBrowser,
  };
}

module.exports = {
  loadPlaywright,
  findChromiumExecutable,
  buildMotionHtmlDocument,
  buildThumbnailDocument,
  createSceneRenderer,
};
