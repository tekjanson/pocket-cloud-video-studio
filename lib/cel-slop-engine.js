"use strict";

/**
 * 12fps Cel / Arcade Slop Engine (apps/video-studio/lib/cel-slop-engine.js).
 *
 * Consumes QA-verified schemaVersion 2 cel packs from ~/.cluster/data/cel-sheets/
 * (or project-local /assets/cel-sheets/ snapshots) to build multi-plane, word-synced
 * 9:16 Shorts and 16:9 arcade explainers:
 *   - 4-plane parallax stage driven by StageKit.stepParallaxCamera
 *   - Shot cuts via StageKit.stepShotCut (zoom capped at 1.38x)
 *   - Whisper word-synced declarative actions via StageKit.findWordTime
 *   - Grounded foot shadows & StageKit.placeOnStage coordinate alignment
 *   - Hit-stops & damped camera punch via StageKit.computeHitImpact
 *   - Painted cel VFX bursts via StageKit.spawnCelFx
 *   - Hybrid deterministic Blink the End game-cutaway mode
 *   - Burned-in shorts-pop captions, zero 9:16 promo outro
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const DEFAULT_CEL_ROOT = process.env.CEL_STORE_ROOT
  ? path.resolve(process.env.CEL_STORE_ROOT)
  : path.join(os.homedir(), ".cluster", "data", "cel-sheets");

const VALID_STAGE_MODES = new Set(["cel-stage", "game-cutaway"]);

function escHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeJson(obj) {
  return JSON.stringify(obj === undefined ? null : obj).replace(/</g, "\\u003c");
}

function listCelSheets(celRoot = DEFAULT_CEL_ROOT) {
  if (!fs.existsSync(celRoot)) return [];
  const items = [];
  for (const name of fs.readdirSync(celRoot).sort()) {
    const dir = path.join(celRoot, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    const metaPath = path.join(dir, `${name}-cel12.json`);
    const stripPath = path.join(dir, `${name}-cel12.png`);
    if (!fs.existsSync(metaPath) || !fs.existsSync(stripPath)) continue;
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    const qaPath = path.join(dir, `${name}-cel12-qa.json`);
    const qa = fs.existsSync(qaPath) ? JSON.parse(fs.readFileSync(qaPath, "utf8")) : null;
    items.push({
      id: name,
      label: meta.label || name,
      template: meta.template || "hero-12",
      stylePack: meta.stylePack || "boston-bastion-ink",
      frameCount: meta.frameCount || 12,
      cols: meta.cols || meta.frameCount || 12,
      rows: meta.rows || 1,
      frameW: meta.frameW || 256,
      frameH: meta.frameH || 256,
      clips: Object.keys(meta.clips || {}),
      anchorMode: meta.anchorMode || "bottom-center",
      isVfx: String(meta.template || "").startsWith("vfx-"),
      qaPass: qa ? Boolean(qa.pass) : null,
      qaScore: qa ? Number(qa.score) : null,
      imageUrl: `/api/cel-sheets/${encodeURIComponent(name)}/${encodeURIComponent(meta.image || `${name}-cel12.png`)}`,
      manifestUrl: `/api/cel-sheets/${encodeURIComponent(name)}/${encodeURIComponent(`${name}-cel12.json`)}`,
      previewUrl: fs.existsSync(path.join(dir, `${name}-cel12-preview.webp`))
        ? `/api/cel-sheets/${encodeURIComponent(name)}/${encodeURIComponent(`${name}-cel12-preview.webp`)}`
        : null,
      qaImageUrl: fs.existsSync(path.join(dir, `${name}-cel12-qa.png`))
        ? `/api/cel-sheets/${encodeURIComponent(name)}/${encodeURIComponent(`${name}-cel12-qa.png`)}`
        : null,
    });
  }
  return items;
}

function buildGameCutawayStageHtml(scene, opts = {}) {
  const width = Number(opts.width || scene.width || 1080);
  const height = Number(opts.height || scene.height || 1920);
  const dur = Number(scene.durationSec || opts.durationSec || 5.0);
  const accent = String(opts.accent || scene.accent || "#38bdf8");
  const mood = String(opts.mood || scene.mood || "#16243b");
  const headline = String(scene.headline || "");
  const actorA = opts.actorA || { id: "hero-marcy", clip: "run" };
  const actorB = opts.actorB || { id: "enemy-swarmer", clip: "run" };
  const fxId = opts.fxId !== undefined ? opts.fxId : "fx-slash-arc";
  const qaPassMap = opts.qaPassMap || {};
  const scenario = opts.scenario || scene.scenario || {
    heroIdx: 0,
    unlockBlink: true,
    seed: 4242,
    enemies: [
      { kind: 0, x: 760, y: 420 },
      { kind: 2, x: 900, y: 440 },
    ],
  };

  const cfg = {
    mode: "game-cutaway",
    width,
    height,
    dur,
    accent,
    mood,
    headline,
    actorA,
    actorB,
    fxId,
    scenario,
    qaPassMap,
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escHtml(headline || "Game Cutaway")}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: ${mood}; font-family: system-ui, sans-serif; }
  #stageRoot { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
  .plane { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .bg-grad { background: linear-gradient(180deg, #1b2f4d 0%, #2b456b 58%, #1e2d44 100%); }
  .mid-grid { background-image: linear-gradient(90deg, rgba(56,189,248,0.12) 1px, transparent 1px), linear-gradient(rgba(56,189,248,0.10) 1px, transparent 1px); background-size: 90px 90px; }
  .fg-frame-vignette { box-shadow: inset 0 0 110px rgba(8,13,28,0.45); }
  canvas { position: relative; width: 100%; height: 100%; display: block; }
  .actor-hook { position: absolute; width: 2px; height: 2px; opacity: 0; pointer-events: none; }
  .badge { position: absolute; top: 8%; left: 50%; transform: translateX(-50%); padding: 14px 28px; border-radius: 14px; background: rgba(9,14,28,0.82); border: 3px solid ${accent}; color: #fef08a; font-weight: 900; font-size: ${Math.round(width * 0.048)}px; letter-spacing: 1px; white-space: nowrap; }
</style>
</head>
<body>
<div id="stageRoot" data-shot-id="cutaway-action">
  <div id="planeBgFar" class="plane bg-grad" data-depth-plane="bg-far"></div>
  <div id="planeMid" class="plane mid-grid" data-depth-plane="mid"></div>
  <div id="planeFg" class="plane" data-depth-plane="fg">
    <canvas id="stage" width="${width}" height="${height}"></canvas>
    <div class="actor-hook" data-actor="${escHtml(actorA.id)}" data-cel-actor="${escHtml(actorA.id)}" data-cel-state="run:0"></div>
    <div class="actor-hook" data-actor="${escHtml(actorB.id)}" data-cel-actor="${escHtml(actorB.id)}" data-cel-state="run:0"></div>
  </div>
  <div id="planeFgFrame" class="plane fg-frame-vignette" data-depth-plane="fg-frame"></div>
  ${headline ? `<div class="badge" data-diegetic="true">${escHtml(headline)}</div>` : ""}
</div>
<script src="/shared-paper/motion-math.js"></script>
<script src="/shared-paper/director.js"></script>
<script src="/shared-cel/cel-player.js"></script>
<script src="/game-assets/game-content.js"></script>
<script src="/game-assets/game-engine.js"></script>
<script src="/vendor/stage-kit.js"></script>
<script>
(function () {
  var cfg = ${safeJson(cfg)};
  var cv = document.getElementById("stage");
  var ctx = cv.getContext("2d");
  var SK = window.StageKit;
  var W = cfg.width, H = cfg.height, DUR = cfg.dur;
  var sheets = {};
  var actors = {};
  var engine = null;
  var groundY = Math.round(H * 0.69);

  if (window.ArenaForgeContent && window.ArenaForgeEngine) {
    engine = window.ArenaForgeEngine.createEngine({
      content: window.ArenaForgeContent,
      paperMath: window.PaperMotionMath,
      paperDirector: window.PaperDirector,
      skipCutscenes: true,
    });
    engine.loadScenario(cfg.scenario);
  }

  function fetchSheetFrom(base, id) {
    return fetch(base + encodeURIComponent(id) + "-cel12.json")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (meta) {
        if (!meta) return null;
        return new Promise(function (resolve) {
          var im = new Image();
          im.onload = function () {
            resolve({ id: id, meta: meta, img: im, qaPass: cfg.qaPassMap[id] === true ? true : (typeof meta.qaPass === "boolean" ? meta.qaPass : null) });
          };
          im.onerror = function () { resolve(null); };
          im.src = base + encodeURIComponent(meta.image || (id + "-cel12.png"));
        });
      })
      .catch(function () { return null; });
  }

  function loadSheet(id) {
    if (!id) return Promise.resolve(null);
    return fetchSheetFrom("/assets/cel-sheets/", id).then(function (sh) {
      if (sh) { sheets[id] = sh; return sh; }
      return fetchSheetFrom("/api/cel-sheets/" + encodeURIComponent(id) + "/", id).then(function (sh2) {
        if (sh2) sheets[id] = sh2;
        return sh2;
      });
    });
  }

  function getActor(id, clip, drawH, rimColor) {
    if (actors[id]) return actors[id];
    var sh = sheets[id];
    if (!sh || !SK || !SK.createCelActor) return null;
    actors[id] = SK.createCelActor({
      id: id,
      sheetId: id,
      meta: sh.meta,
      img: sh.img,
      drawH: drawH,
      groundY: groundY,
      clip: clip || "run",
      rimColor: rimColor || "#f8f4e8",
      rimAlpha: 0.85,
      cadenceFps: 12,
      qaPass: sh.qaPass,
    });
    return actors[id];
  }

  function renderAt(tSec) {
    var t = Math.max(0, Math.min(DUR, Number(tSec) || 0));
    var u = t / Math.max(0.01, DUR);
    if (SK && SK.stepParallaxCamera) {
      SK.stepParallaxCamera([
        { el: document.getElementById("planeBgFar"), parallax: 0.22, depthPlane: "bg-far" },
        { el: document.getElementById("planeMid"), parallax: 0.56, depthPlane: "mid" },
        { el: document.getElementById("planeFg"), parallax: 1.00, depthPlane: "fg" },
        { el: document.getElementById("planeFgFrame"), parallax: 1.45, depthPlane: "fg-frame" },
      ], t, [{ atSec: 0, x: -24, y: 0 }, { atSec: DUR, x: 24, y: 0 }]);
    }
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "rgba(18, 28, 44, 0.72)";
    ctx.fillRect(0, groundY - 12, W, H - groundY + 12);
    ctx.strokeStyle = cfg.accent;
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(0, groundY - 12); ctx.lineTo(W, groundY - 12); ctx.stroke();

    var impact = SK && SK.computeHitImpact ? SK.computeHitImpact(t, [{ atSec: DUR * 0.55, durSec: 0.28, amp: 14 }]) : { shakeX: 0, shakeY: 0, scale: 1 };
    ctx.save();
    ctx.translate(impact.shakeX || 0, impact.shakeY || 0);

    var heroX = W * (0.28 + 0.24 * Math.sin(u * Math.PI));
    var foeX = W * (0.74 - 0.14 * Math.sin(u * Math.PI));
    if (engine) {
      var res = engine.seekToTime(t, cfg.scenario, function (tt) {
        return { moveX: Math.sin(tt * 1.8), moveY: 0, slashReq: Math.floor(tt * 2.0) !== Math.floor((tt - 1 / 60) * 2.0) };
      }, 30);
      if (res && res.state) {
        heroX = W * Math.max(0.2, Math.min(0.62, res.state.px / 1280));
        if (Array.isArray(res.state.enemies) && res.state.enemies[0]) {
          foeX = W * Math.max(0.45, Math.min(0.84, res.state.enemies[0].x / 1280));
        }
      }
    }

    var aObj = getActor(cfg.actorA.id, cfg.actorA.clip || "run", H * 0.28, "#f8f4e8");
    var bObj = getActor(cfg.actorB.id, cfg.actorB.clip || "run", H * 0.24, cfg.accent);
    if (aObj && SK && SK.stepCelActor) {
      ctx.fillStyle = "rgba(0,0,0,0.34)";
      ctx.beginPath(); ctx.ellipse(heroX, groundY + 4, 88, 22, 0, 0, Math.PI * 2); ctx.fill();
      var clipA = u > 0.48 && u < 0.78 && aObj.meta.clips.slash ? "slash" : (cfg.actorA.clip || "run");
      SK.stepCelActor(ctx, aObj, t, { x: heroX, y: groundY, groundY: groundY, facing: 1, clip: clipA });
    }
    if (bObj && SK && SK.stepCelActor) {
      ctx.fillStyle = "rgba(0,0,0,0.34)";
      ctx.beginPath(); ctx.ellipse(foeX, groundY + 4, 78, 20, 0, 0, Math.PI * 2); ctx.fill();
      var clipB = u > 0.56 && u < 0.80 && bObj.meta.clips.hit ? "hit" : (cfg.actorB.clip || "run");
      SK.stepCelActor(ctx, bObj, t, { x: foeX, y: groundY, groundY: groundY, facing: -1, clip: clipB });
    }
    if (cfg.fxId && sheets[cfg.fxId] && SK && SK.spawnCelFx && u > 0.48 && u < 0.86) {
      SK.spawnCelFx(ctx, sheets[cfg.fxId], (u - 0.48) * DUR, (heroX + foeX) * 0.5, groundY - H * 0.14, H * 0.26, { speedScale: 1.1 });
    }
    ctx.restore();
  }

  window.__seek = function (t) { renderAt(t); };
  window.__init = function () {
    if (SK && SK.resetStageTelemetry) SK.resetStageTelemetry();
    return Promise.all([loadSheet(cfg.actorA.id), loadSheet(cfg.actorB.id), loadSheet(cfg.fxId)]).then(function () {
      renderAt(0);
    });
  };
})();
</script>
</body>
</html>`;
}

function buildCelSlopStageHtml(scene, opts = {}) {
  const mode = VALID_STAGE_MODES.has(opts.mode || scene.mode) ? (opts.mode || scene.mode) : "cel-stage";
  if (mode === "game-cutaway") {
    return buildGameCutawayStageHtml(scene, opts);
  }

  const actorA = opts.actorA || { id: "hero-marcy", clip: "run", label: "Hero A" };
  const actorB = opts.actorB || null;
  const fxId = opts.fxId !== undefined ? opts.fxId : "fx-slash-arc";
  const accent = opts.accent || "#38bdf8";
  const mood = opts.mood || "#1e293b";
  const bgImage = opts.bgImage || (scene.visual && scene.visual.bgImage) || scene.bgImage || "";
  const headline = String(scene.headline || "");
  const dur = Number(scene.durationSec || opts.durationSec || 5.5);
  const width = Number(opts.width || 720);
  const height = Number(opts.height || 1280);
  const actions = Array.isArray(opts.actions || scene.actions) ? (opts.actions || scene.actions) : [];
  const qaPassMap = opts.qaPassMap || {};
  const shots = Array.isArray(opts.shots || scene.shots) && (opts.shots || scene.shots).length
    ? (opts.shots || scene.shots)
    : [
        { id: "wide-establish", atSec: 0, scale: 1.0, x: 0, y: 0 },
        { id: "two-shot", atSec: Math.min(dur * 0.4, 2.0), scale: 1.12, x: -16, y: -12 },
        { id: "closeup-react", atSec: Math.min(dur * 0.72, 3.6), scale: 1.32, x: -32, y: -28 },
      ];

  const cfg = {
    mode: "cel-stage",
    actorA,
    actorB,
    fxId,
    accent,
    mood,
    bgImage,
    headline,
    dur,
    width,
    height,
    actions,
    shots,
    qaPassMap,
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escHtml(headline || "Cel Stage")}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: ${mood}; font-family: system-ui, sans-serif; }
  #stageRoot { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
  .plane { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .bg-far { background: linear-gradient(180deg, #334e70 0%, ${mood} 58%, #1e293b 100%); background-size: cover; background-position: center; }
  .mid-strip { background: radial-gradient(ellipse at 50% 62%, rgba(255,255,255,0.12) 0%, transparent 62%); }
  .fg-frame { box-shadow: inset 0 0 90px rgba(8,12,24,0.38); }
  canvas { position: relative; width: 100%; height: 100%; display: block; }
  .actor-hook { position: absolute; width: 2px; height: 2px; opacity: 0; pointer-events: none; }
</style>
</head>
<body>
<div id="stageRoot" data-shot-id="${escHtml(shots[0].id || "wide-establish")}">
  <div id="planeBgFar" class="plane bg-far" data-depth-plane="bg-far"${bgImage ? ` data-bg-src="/assets/${escHtml(bgImage)}"` : ""}></div>
  <div id="planeMid" class="plane mid-strip" data-depth-plane="mid"></div>
  <div id="planeFg" class="plane" data-depth-plane="fg">
    <canvas id="stage" width="${width}" height="${height}"></canvas>
    <div id="hookA" class="actor-hook" data-actor="${escHtml(actorA.id)}" data-cel-actor="${escHtml(actorA.id)}" data-cel-state="${escHtml(actorA.clip || "run")}:0"></div>
    <div id="shadowA" class="actor-hook" data-role="shadow"></div>
    ${actorB ? `<div id="hookB" class="actor-hook" data-actor="${escHtml(actorB.id)}" data-cel-actor="${escHtml(actorB.id)}" data-cel-state="${escHtml(actorB.clip || "idle")}:0"></div><div id="shadowB" class="actor-hook" data-role="shadow"></div>` : ""}
  </div>
  <div id="planeFgFrame" class="plane fg-frame" data-depth-plane="fg-frame"></div>
</div>
<script src="/vendor/stage-kit.js"></script>
<script>
(function () {
  var cfg = ${safeJson(cfg)};
  var cv = document.getElementById("stage");
  var ctx = cv.getContext("2d");
  var SK = window.StageKit;
  var W = cfg.width, H = cfg.height, DUR = cfg.dur;
  var groundY = Math.round(H * 0.63);
  var sheets = {};
  var actors = {};
  var resolvedActions = [];
  var bgEl = document.getElementById("planeBgFar");
  var sceneMap = {
    logicalSize: [W, H],
    walkableFloor: { yMinNorm: 0.54, yMaxNorm: 0.72, defaultFootYNorm: 0.63, xMinNorm: 0.08, xMaxNorm: 0.92, perspectiveScaleTop: 0.94, perspectiveScaleBottom: 1.04 },
    walls: { leftXNorm: 0.05, rightXNorm: 0.95 },
  };
  if (cfg.bgImage && bgEl) {
    bgEl.style.backgroundImage = 'linear-gradient(180deg, rgba(18,24,38,0.10), rgba(18,24,38,0.20)), url("/assets/' + cfg.bgImage.replace(/"/g, "") + '")';
  }

  function fetchSheetFrom(base, id) {
    return fetch(base + encodeURIComponent(id) + "-cel12.json")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (meta) {
        if (!meta) return null;
        return new Promise(function (resolve) {
          var im = new Image();
          im.onload = function () {
            resolve({ id: id, meta: meta, img: im, qaPass: cfg.qaPassMap[id] === true ? true : (typeof meta.qaPass === "boolean" ? meta.qaPass : null) });
          };
          im.onerror = function () { resolve(null); };
          im.src = base + encodeURIComponent(meta.image || (id + "-cel12.png"));
        });
      })
      .catch(function () { return null; });
  }

  function loadSheet(id) {
    if (!id) return Promise.resolve(null);
    return fetchSheetFrom("/assets/cel-sheets/", id).then(function (sh) {
      if (sh) { sheets[id] = sh; return sh; }
      return fetchSheetFrom("/api/cel-sheets/" + encodeURIComponent(id) + "/", id).then(function (sh2) {
        if (sh2) sheets[id] = sh2;
        return sh2;
      });
    });
  }

  function resolveActions() {
    resolvedActions = (cfg.actions || []).map(function (act, idx) {
      var fallback = act.atSec !== undefined ? Number(act.atSec) : ((idx + 1) / Math.max(1, cfg.actions.length + 1)) * DUR;
      var hit = act.keyword && SK && SK.findWordTime
        ? SK.findWordTime(act.keyword, { fallbackSec: fallback })
        : null;
      var atSec = hit && hit.matched ? Number(hit.atSec) : fallback;
      if (Array.isArray(window.__STAGE_MOTION_CUES__)) {
        window.__STAGE_MOTION_CUES__.push({ id: act.type + "-" + idx, keyword: act.keyword || "", atSec: atSec, matched: Boolean(hit && hit.matched) });
      }
      if (Array.isArray(window.__STAGE_VISUAL_BEATS__)) {
        window.__STAGE_VISUAL_BEATS__.push(atSec);
      }
      return { type: act.type || "react", actor: act.actor || "A", clip: act.clip || "", atSec: atSec, keyword: act.keyword || "", fxId: act.fxId || cfg.fxId };
    });
  }

  function getActor(slot, spec, drawH, rimColor) {
    if (!spec || !spec.id) return null;
    if (actors[slot]) return actors[slot];
    var sh = sheets[spec.id];
    if (!sh || !SK || !SK.createCelActor) return null;
    actors[slot] = SK.createCelActor({
      id: spec.id,
      sheetId: spec.id,
      meta: sh.meta,
      img: sh.img,
      drawH: drawH,
      groundY: groundY,
      clip: spec.clip || "run",
      rimColor: rimColor,
      rimAlpha: 0.85,
      cadenceFps: 12,
      qaPass: sh.qaPass,
    });
    return actors[slot];
  }

  function renderAt(tSec) {
    var t = Math.max(0, Math.min(DUR, Number(tSec) || 0));
    var u = t / Math.max(0.01, DUR);
    var cappedShots = (cfg.shots || []).map(function (sh) {
      return { id: sh.id, atSec: Number(sh.atSec) || 0, scale: Math.min(1.38, Number(sh.scale) || 1), x: Number(sh.x) || 0, y: Number(sh.y) || 0 };
    });
    if (SK && SK.stepShotCut) {
      SK.stepShotCut(document.getElementById("stageRoot"), t, cappedShots);
    }
    if (SK && SK.stepParallaxCamera) {
      SK.stepParallaxCamera([
        { el: document.getElementById("planeBgFar"), parallax: 0.22, depthPlane: "bg-far" },
        { el: document.getElementById("planeMid"), parallax: 0.56, depthPlane: "mid" },
        { el: document.getElementById("planeFg"), parallax: 1.00, depthPlane: "fg" },
        { el: document.getElementById("planeFgFrame"), parallax: 1.45, depthPlane: "fg-frame" },
      ], t, [{ atSec: 0, x: -20, y: 0 }, { atSec: DUR * 0.5, x: 18, y: -6 }, { atSec: DUR, x: 28, y: 0 }]);
    }

    var fxAt = DUR * 0.42;
    var activeFxId = cfg.fxId;
    var activeClipA = cfg.actorA.clip || "walk";
    var activeClipB = cfg.actorB ? (cfg.actorB.clip || "idle") : "";
    var clipStartA = 0;
    var clipStartB = 0;
    for (var i = 0; i < resolvedActions.length; i++) {
      var ra = resolvedActions[i];
      if (t >= ra.atSec) {
        if (ra.type === "spawnFx" || ra.type === "slash" || ra.type === "blink") {
          fxAt = ra.atSec;
          if (ra.fxId) activeFxId = ra.fxId;
        }
        if (ra.clip) {
          if (ra.actor === "B") {
            if (activeClipB !== ra.clip) { activeClipB = ra.clip; clipStartB = ra.atSec; }
          } else {
            if (activeClipA !== ra.clip) { activeClipA = ra.clip; clipStartA = ra.atSec; }
          }
        }
      }
    }

    var impact = SK && SK.computeHitImpact ? SK.computeHitImpact(t, [{ atSec: fxAt, durSec: 0.16, amp: 2.0 }]) : { shakeX: 0, shakeY: 0 };
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.translate(impact.shakeX || 0, impact.shakeY || 0);

    var drawH = Math.round(H * 0.238);
    var aActor = getActor("A", cfg.actorA, drawH, "#f8f4e8");
    var bActor = cfg.actorB ? getActor("B", cfg.actorB, Math.round(H * 0.23), cfg.accent) : null;
    var trajA = SK && SK.sampleRealMotionTrajectory
      ? SK.sampleRealMotionTrajectory(W * 0.28, W * 0.42, t, DUR, aActor && aActor.meta && aActor.meta.motionProfile, { phaseOffset: 0 })
      : { x: W * (0.28 + 0.14 * u), vxPxPerSec: 40, cumDistPx: W * 0.14 * u, moving: true };
    var trajB = SK && SK.sampleRealMotionTrajectory
      ? SK.sampleRealMotionTrajectory(W * 0.72, W * 0.60, t, DUR, bActor && bActor.meta && bActor.meta.motionProfile, { phaseOffset: 0.25 })
      : { x: W * (0.72 - 0.12 * u), vxPxPerSec: -32, cumDistPx: W * 0.12 * u, moving: true };

    var ax = trajA.x;
    var bx = trajB.x;
    var fxX = (ax + bx) * 0.5;
    var fxY = groundY - drawH * 0.45;
    if (aActor && bActor && SK && SK.solveCelContact && t >= fxAt - 0.1 && t <= fxAt + 0.55) {
      var contact = SK.solveCelContact(aActor, "frontTip", bActor, "frontTip", {
        maxShiftPx: 90,
        attackerPose: { x: ax, y: groundY, facing: 1, drawH: drawH },
        targetPose: { x: bx, y: groundY, facing: -1, drawH: Math.round(H * 0.23) },
      });
      ax = contact.alignedAttackerX;
      fxX = contact.contactX;
      fxY = contact.contactY;
    }

    function drawSoftShadow(cx, cy, rx, ry) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, ry / Math.max(1, rx));
      var g = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
      g.addColorStop(0, "rgba(12, 8, 6, 0.36)");
      g.addColorStop(1, "rgba(12, 8, 6, 0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, rx, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    var stepFn = (SK && SK.stepDistanceLockedCelActor) || (SK && SK.stepCelActor);
    if (aActor && stepFn) {
      drawSoftShadow(ax, groundY + 4, drawH * 0.36, 16);
      if (SK.placeOnStage) {
        SK.placeOnStage(document.getElementById("hookA"), document.getElementById("shadowA"), { xNorm: ax / W, yNorm: groundY / H }, sceneMap);
      }
      stepFn(ctx, aActor, t, { x: ax, y: groundY, groundY: groundY, facing: 1, clip: activeClipA, cumDistPx: trajA.cumDistPx, vxPxPerSec: trajA.vxPxPerSec, clipLocalSec: Math.max(0, t - clipStartA) });
    }
    if (bActor && stepFn) {
      drawSoftShadow(bx, groundY + 4, drawH * 0.34, 15);
      if (SK.placeOnStage) {
        SK.placeOnStage(document.getElementById("hookB"), document.getElementById("shadowB"), { xNorm: bx / W, yNorm: groundY / H }, sceneMap);
      }
      stepFn(ctx, bActor, t, { x: bx, y: groundY, groundY: groundY, facing: -1, clip: activeClipB, cumDistPx: trajB.cumDistPx, vxPxPerSec: trajB.vxPxPerSec, clipLocalSec: Math.max(0, t - clipStartB) });
    }
    if (activeFxId && sheets[activeFxId] && SK && SK.spawnCelFx && t >= fxAt && t <= fxAt + DUR * 0.44) {
      SK.spawnCelFx(ctx, sheets[activeFxId], t - fxAt, fxX, fxY, Math.round(drawH * 0.85), { speedScale: 1.1 });
    }
    if (cfg.headline) {
      ctx.save();
      ctx.font = "900 " + Math.round(W * 0.068) + "px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.lineWidth = Math.max(6, Math.round(W * 0.012));
      ctx.strokeStyle = "#090d16";
      ctx.fillStyle = "#fef08a";
      ctx.strokeText(cfg.headline, W * 0.5, H * 0.16);
      ctx.fillText(cfg.headline, W * 0.5, H * 0.16);
      ctx.restore();
    }
    ctx.restore();
  }

  window.__seek = function (t) { renderAt(t); };
  window.__init = function () {
    if (SK && SK.resetStageTelemetry) SK.resetStageTelemetry();
    resolveActions();
    return Promise.all([loadSheet(cfg.actorA.id), loadSheet(cfg.actorB && cfg.actorB.id), loadSheet(cfg.fxId)]).then(function () {
      renderAt(0);
    });
  };
})();
</script>
</body>
</html>`;
}

function buildCelSlopStoryboard(opts = {}) {
  const id = String(opts.id || `cel-slop-${Date.now()}`).replace(/[^a-z0-9-]/gi, "-").toLowerCase();
  const title = String(opts.title || "12-Frame Cel Arcade Short");
  const format = opts.format === "16:9" ? "16:9" : "9:16";
  const width = format === "16:9" ? 1280 : 720;
  const height = format === "16:9" ? 720 : 1280;
  const actors = Array.isArray(opts.actors) && opts.actors.length
    ? opts.actors
    : ["hero-marcy", "hero-arthur"];
  const fxIds = Array.isArray(opts.fxIds) && opts.fxIds.length
    ? opts.fxIds
    : ["fx-slash-arc", "fx-blink-burst"];
  const beats = Array.isArray(opts.beats) && opts.beats.length
    ? opts.beats
    : [
        { id: "s01", headline: "12 FRAMES!", narration: "Twelve hand-painted frames beat a sliding cutout every time.", clipA: "run", clipB: "idle", fxId: fxIds[0], accent: "#38bdf8", mood: "#1b2f4d", durationSec: 5.5, sfx: "impact", keyword: "frames" },
        { id: "s02", headline: "FULL CONTACT!", narration: "Every stride plants its weight and snaps into the next key pose.", clipA: "slash", clipB: "hit", fxId: fxIds[0], accent: "#f97316", mood: "#2c235a", durationSec: 6.0, sfx: "pop", keyword: "snaps" },
        { id: "s03", headline: "BLINK BURST!", narration: "Add one painted burst sheet and even a dash feels like a real arcade cabinet.", clipA: "blink", clipB: "run", fxId: fxIds[1] || fxIds[0], accent: "#22d3ee", mood: "#134e6f", durationSec: 6.0, sfx: "sparkle", keyword: "burst" },
        { id: "s04", headline: "ONE SEED!", narration: "Lock one seed portrait and reuse the entire cast across games and shorts.", clipA: "victory", clipB: "victory", fxId: fxIds[0], accent: "#facc15", mood: "#2a2b34", durationSec: 5.5, sfx: "hop", keyword: "cast" },
      ];

  const scenes = beats.map((b, idx) => {
    const scId = b.id || `s${String(idx + 1).padStart(2, "0")}`;
    const htmlFile = `cel-${scId}.html`;
    const activeActors = Array.isArray(b.actors) && b.actors.length ? b.actors : actors.slice(0, 2);
    const fxId = b.fxId !== undefined ? b.fxId : (fxIds[0] || "");
    const motionCues = b.sfx
      ? [{ id: `${scId}-sfx-0`, keyword: b.keyword || "", action: b.sfx, sfx: b.sfx, gainDb: -4, defaultProg: 0.45 }]
      : [];
    return {
      id: scId,
      template: "custom",
      htmlSrc: htmlFile,
      showOutroStrip: false,
      durationSec: Number(b.durationSec) || 5.5,
      narration: b.narration || "",
      visual: {
        type: "motion-html",
        template: "custom",
        htmlSrc: htmlFile,
        engine: "cel-slop-12fps",
        celActors: activeActors,
        fxId,
        bgImage: b.bgImage || "",
        motionCues,
      },
      _stageHtml: buildCelSlopStageHtml(b, {
        mode: b.mode || "cel-stage",
        actorA: { id: activeActors[0], clip: b.clipA || "run" },
        actorB: activeActors[1] ? { id: activeActors[1], clip: b.clipB || "idle" } : null,
        fxId,
        bgImage: b.bgImage || "",
        accent: b.accent || "#38bdf8",
        mood: b.mood || "#1b2f4d",
        actions: b.actions || (b.keyword ? [{ type: "spawnFx", keyword: b.keyword, fxId }] : []),
        shots: b.shots,
        qaPassMap: opts.qaPassMap || {},
        width,
        height,
      }),
    };
  });

  return {
    id,
    title,
    format,
    width,
    height,
    fps: 30,
    style: "cel-slop-12fps",
    captions: { burnIn: true, style: "shorts-pop" },
    closingLoop: { enabled: format === "16:9", requireSubscribeCta: false, requireIdeaPrompt: false },
    voice: { mode: opts.voiceMode || "baseline", voiceId: opts.voiceId || "default" },
    voiceLock: { enforce: true, anchorSeed: 42, allowPitchShift: false },
    lifeRules: {
      enforce: true,
      enforceJointArticulation: true,
      enforcePinLock: false,
      enforceSpatialGrounding: true,
      enforceAllCastFullMotion: false,
      enforceCharacterArcs: false,
      enforcePhysicsFluidity: false,
      enforceCraftSoul: false,
      minLivingActors: 2,
      minEcosystemCount: 0,
      minInteractions: 1,
      minDepthPlanes: 3,
    },
    scenes,
  };
}

module.exports = {
  DEFAULT_CEL_ROOT,
  VALID_STAGE_MODES,
  listCelSheets,
  buildCelSlopStageHtml,
  buildCelSlopStoryboard,
};
