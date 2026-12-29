"use strict";

/**
 * Cute Paper-Cut VS Animation Engine (Universal Reusable Builder)
 *
 * Promotes the full Paper-Mario-style diorama VS Short architecture into a
 * first-class Video Studio library module so any 2-creature battle/science Short
 * inherits:
 *   - WebGL2 seamless socket melting + cream cut-paper rim + bounded paper boil
 *   - On-2s 15fps actor cadence with crisp impact hit-stops on smooth 30fps camera
 *   - Head-bone-pinned 6-state cute expressions (with optional jawDropMouth & sparkles)
 *   - Multi-mood color washes per story beat (vs-intro -> lunge -> blast -> victory)
 *   - Reusable StageKit comic FX (speedlines, organic steam blast, science cutaway bubble)
 *   - Proper storyboard schema (`voice` object for GTX 1070 Chatterbox + `captions.burnIn: true`)
 *   - Zero promo outro on 9:16 Shorts + strict physics fluidity & craft soul rules
 */

const CUTE_PAPER_ENGINE_VERSION = "v1.0";
const CUTE_PAPER_MODES = Object.freeze(["vs-intro", "lunge", "blast", "victory"]);

const DEFAULT_MOOD_WASHES = Object.freeze({
  "vs-intro": "radial-gradient(ellipse at 50% 45%, rgba(255,214,120,0.08) 0%, rgba(255,112,38,0.22) 100%)",
  lunge: "radial-gradient(ellipse at 52% 40%, rgba(255,250,218,0.12) 0%, rgba(86,142,72,0.10) 100%)",
  blast: "radial-gradient(ellipse at 48% 50%, rgba(255,180,68,0.14) 0%, rgba(168,36,20,0.34) 100%)",
  victory: "radial-gradient(ellipse at 50% 35%, rgba(255,232,140,0.20) 0%, rgba(214,132,48,0.16) 100%)",
});

const DEFAULT_LIFE_RULES = Object.freeze({
  enforce: true,
  enforceJointArticulation: true,
  enforcePinLock: true,
  enforceSpatialGrounding: true,
  enforceAllCastFullMotion: true,
  enforceCharacterArcs: true,
  enforcePhysicsFluidity: true,
  minFluidityScore: 76,
  enforceCraftSoul: true,
  minCraftSoulScore: 80,
  minLivingActors: 2,
  minEcosystemCount: 0,
  minInteractions: 1,
  minDepthPlanes: 3,
  minHeroDof: 4,
});

function escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeJson(val) {
  return JSON.stringify(val).replace(/</g, "\\u003c");
}

function defaultArcsForMode(mode, leftId, rightId, leftLabel, rightLabel) {
  if (mode === "vs-intro") {
    return [
      { actorId: leftId, role: "defender", goal: `Hold ground and lock onto ${rightLabel}`, motivation: "Self-defense", beats: [{ id: "stare", intent: "lock-rival", startU: 0, endU: 0.55, targetId: rightId, gazeTargetId: rightId }, { id: "brace", intent: "brace-fight", startU: 0.55, endU: 1, targetId: rightId, gazeTargetId: rightId }] },
      { actorId: rightId, role: "ambusher", goal: `Size up ${leftLabel}`, motivation: "Hunger", beats: [{ id: "smirk", intent: "eye-prey", startU: 0, endU: 0.55, targetId: leftId, gazeTargetId: leftId }, { id: "lower", intent: "ready-lunge", startU: 0.55, endU: 1, targetId: leftId, gazeTargetId: leftId }] },
    ];
  }
  if (mode === "lunge") {
    return [
      { actorId: leftId, role: "defender", goal: "Spot incoming threat and aim defense", motivation: "Survival", beats: [{ id: "notice", intent: "spot-threat", startU: 0, endU: 0.45, targetId: rightId, gazeTargetId: rightId }, { id: "aim", intent: "turn-aim", startU: 0.45, endU: 1, targetId: rightId, gazeTargetId: rightId }] },
      { actorId: rightId, role: "ambusher", goal: `Coil up and lunge at ${leftLabel}`, motivation: "Hunger", beats: [{ id: "coil", intent: "crouch-coil", startU: 0, endU: 0.42, targetId: leftId, gazeTargetId: leftId }, { id: "strike", intent: "tongue-lunge", startU: 0.42, endU: 1, targetId: leftId, gazeTargetId: leftId }] },
    ];
  }
  if (mode === "blast") {
    return [
      { actorId: leftId, role: "defender", goal: "Unleash signature defense blast", motivation: "Escape predator", beats: [{ id: "fire", intent: "blast-spray", startU: 0, endU: 0.5, targetId: rightId, gazeTargetId: rightId }, { id: "hold", intent: "follow-through", startU: 0.5, endU: 1, targetId: rightId, gazeTargetId: rightId }] },
      { actorId: rightId, role: "ambusher", goal: "Recoil from counterattack blast", motivation: "Pain avoidance", beats: [{ id: "shock", intent: "take-hit", startU: 0, endU: 0.45, targetId: leftId, gazeTargetId: leftId }, { id: "tumble", intent: "recoil-back", startU: 0.45, endU: 1, targetId: leftId, gazeTargetId: leftId }] },
    ];
  }
  return [
    { actorId: leftId, role: "defender", goal: "Celebrate victory and patrol clearing", motivation: "Triumph", beats: [{ id: "turn", intent: "turn-triumph", startU: 0, endU: 0.45, targetId: rightId, gazeTargetId: rightId }, { id: "strut", intent: "victory-walk", startU: 0.45, endU: 1, targetId: rightId, gazeTargetId: rightId }] },
    { actorId: rightId, role: "ambusher", goal: "Recover sheepishly and peek back", motivation: "Caution", beats: [{ id: "shake", intent: "recover-dizzy", startU: 0, endU: 0.5, targetId: leftId, gazeTargetId: leftId }, { id: "peek", intent: "peek-cautious", startU: 0.5, endU: 1, targetId: leftId, gazeTargetId: leftId }] },
  ];
}

function buildCutePaperVsStageHtml(config) {
  const cfg = config && typeof config === "object" ? config : {};
  const mode = String(cfg.mode || "vs-intro");
  if (!CUTE_PAPER_MODES.includes(mode)) {
    throw new Error(`Unsupported cute-paper-engine mode "${mode}". Expected one of: ${CUTE_PAPER_MODES.join(", ")}`);
  }
  const width = Number(cfg.width) || 720;
  const height = Number(cfg.height) || 1280;
  const dur = Math.max(1, Number(cfg.durationSec) || 5.0);
  const title = String(cfg.title || "Cute Paper VS");
  const bgImage = String(cfg.bgImage || "cute-arena-far.jpg");
  const fgImage = cfg.fgImage ? String(cfg.fgImage) : "";
  const sceneMap = cfg.sceneMap || {};
  const lighting = cfg.lighting || sceneMap.lighting || { rimDir: [-0.6, -0.7] };
  const cast = Array.isArray(cfg.cast) && cfg.cast.length === 2 ? cfg.cast : null;
  if (!cast) throw new Error("buildCutePaperVsStageHtml requires cast with exactly 2 fighter entries.");

  const left = cast[0];
  const right = cast[1];
  const matchup = Object.assign({
    leftCardName: String(left.cardName || left.id.toUpperCase()),
    rightCardName: String(right.cardName || right.id.toUpperCase()),
    leftHudName: String(left.hudName || left.id.toUpperCase()),
    rightHudName: String(right.hudName || right.id.toUpperCase()),
    moveBannerText: "212°F SPRAY!",
    blastBadgeText: "212°F!",
  }, cfg.matchup || {});

  const temps = cfg.temperaments || {};
  const arcs = Array.isArray(cfg.arcs) && cfg.arcs.length > 0
    ? cfg.arcs
    : defaultArcsForMode(mode, left.id, right.id, matchup.leftHudName.toLowerCase(), matchup.rightHudName.toLowerCase());
  const moodBg = (cfg.moodWash && String(cfg.moodWash)) || DEFAULT_MOOD_WASHES[mode];
  const cutawaySpec = cfg.cutawaySpec === undefined
    ? (mode === "blast" ? {
      enabled: true,
      startFrac: 0.34,
      endFrac: 0.94,
      cx: 360,
      cy: 390,
      width: 616,
      height: 196,
      anchorX: 250,
      anchorY: 790,
      title: "HOW IT WORKS",
      badge: "REAL SCIENCE",
      steps: [
        { label: "2 TANKS", sub: "Fuel + H₂O₂", color: "#8ad7f5" },
        { label: "ENZYMES", sub: "Mix Fast", color: "#ffe074" },
        { label: "212°F JET", sub: "Pulsed Spray", color: "#ff8c52" },
      ],
    } : { enabled: false })
    : (cfg.cutawaySpec || { enabled: false });

  const cacheVersion = String(cfg.cacheVersion || CUTE_PAPER_ENGINE_VERSION);
  const leftCh = Math.round(left.canvasW * left.rig.canvasAspect);
  const rightCh = Math.round(right.canvasW * right.rig.canvasAspect);
  const actorElsHtml = cast.map((c) => {
    const ch = Math.round(c.canvasW * c.rig.canvasAspect);
    return `        <div id="act-${escHtml(c.id)}" class="actor" data-actor="${escHtml(c.id)}" data-actor-role="${escHtml(c.role || "spotlight")}" data-anatomy="${escHtml(c.anatomy || "creature")}">
          <canvas id="cv-${escHtml(c.id)}" width="${c.canvasW}" height="${ch}"></canvas>
          <svg id="face-${escHtml(c.id)}" class="face-svg" viewBox="0 0 ${c.canvasW} ${ch}" aria-hidden="true"></svg>
        </div>`;
  }).join("\n");

  const fgHtml = fgImage
    ? `      <div id="planeFg" data-depth-plane="fg-frame"><img id="fgImg" src="/assets/${escHtml(fgImage)}" alt="" /></div>`
    : "";

  const craftSpec = Object.assign({
    boilStrength: 0.65,
    boilFps: 7.5,
    paperRimStrength: 0.72,
    paperRimColor: [0.97, 0.94, 0.87],
  }, cfg.craft || {});

  const blendSpec = Object.assign({
    liftBlacks: 0.06,
    hazeAmount: 0.03,
    satMult: 1.04,
    edgeSoften: 0.18,
    socketFadeStrength: 0.96,
    socketFadeRadius: 0.25,
  }, cfg.blending || {});

  const leftExprCfg = Object.assign({
    headBoneId: "head", u: 0.80, v: 0.46, eyeRadiusPx: 14, eyeSepPx: 24,
    showMouth: true, jawDropMouth: false, showCheeks: true, celebrateSparkles: true, blinkSeed: 0.4,
  }, (cfg.expressions && cfg.expressions[left.id]) || left.expression || {});

  const rightExprCfg = Object.assign({
    headBoneId: "head-jaw", u: 0.74, v: 0.22, eyeRadiusPx: 16, eyeSepPx: 40,
    showMouth: false, jawDropMouth: true, showCheeks: true, celebrateSparkles: false, blinkSeed: 1.3,
  }, (cfg.expressions && cfg.expressions[right.id]) || right.expression || {});

  return `<!DOCTYPE html>
<!-- cute-paper-engine ${escHtml(cacheVersion)} mode=${escHtml(mode)} -->
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=${width}, height=${height}, initial-scale=1.0" />
<title>${escHtml(title)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: #2b241d; font-family: "Noto Sans", system-ui, sans-serif; }
  #stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
  #shotCamera { position: absolute; inset: 0; width: ${width}px; height: ${height}px; transform-origin: 50% 60%; will-change: transform; }
  #worldStage { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 10; }
  #planeBg { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 1; }
  #bgImg { width: 100%; height: 100%; object-fit: cover; display: block; }
  #planeActors { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 12; }
  #footShadows { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 9; pointer-events: none; }
  .actor { position: absolute; transform-origin: 50% 80%; will-change: transform, left, top; }
  .actor canvas { width: 100%; height: 100%; display: block; }
  .face-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
  #speedLinesFx { position: absolute; inset: 0; z-index: 11; pointer-events: none; }
  #sprayFx { position: absolute; inset: 0; z-index: 44; pointer-events: none; }
  #impactRing { position: absolute; inset: 0; z-index: 45; pointer-events: none; }
  #planeFg { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 48; pointer-events: none; opacity: 0; }
  #fgImg { width: 100%; height: 100%; object-fit: cover; display: block; }
  #rays {
    position: absolute; inset: -24px; z-index: 46; pointer-events: none;
    background: linear-gradient(122deg, rgba(255,244,196,0.0) 14%, rgba(255,244,196,0.22) 24%, rgba(255,244,196,0.0) 36%, rgba(255,238,180,0.0) 56%, rgba(255,238,180,0.18) 65%, rgba(255,238,180,0.0) 76%);
    mix-blend-mode: screen; opacity: 0.24;
  }
  #moodWash { position: absolute; inset: 0; z-index: 47; pointer-events: none; background: ${moodBg}; }
  #cutawayFx { position: absolute; inset: 0; z-index: 57; pointer-events: none; }
  #vsOverlay { position: absolute; inset: 0; z-index: 60; pointer-events: none; }
  #hudOverlay { position: absolute; top: 38px; left: 26px; right: 26px; z-index: 58; pointer-events: none; }
  #flashWash { position: absolute; inset: 0; z-index: 62; background: #fff4c8; opacity: 0; pointer-events: none; }
  #vignette {
    position: absolute; inset: 0; z-index: 54; pointer-events: none;
    background: radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 56%, rgba(20,14,10,0.34) 100%);
  }
</style>
</head>
<body>
<div id="stage">
  <div id="shotCamera">
    <div id="worldStage" data-depth-plane="fg">
      <div id="planeBg" data-depth-plane="bg-far"><img id="bgImg" src="/assets/${escHtml(bgImage)}" alt="" /></div>
      <svg id="speedLinesFx" viewBox="0 0 ${width} ${height}" aria-hidden="true"></svg>
      <div id="planeActors" data-depth-plane="fg">
        <svg id="footShadows" viewBox="0 0 ${width} ${height}" aria-hidden="true"></svg>
${actorElsHtml}
      </div>
      <svg id="sprayFx" viewBox="0 0 ${width} ${height}" aria-hidden="true"></svg>
      <svg id="impactRing" viewBox="0 0 ${width} ${height}" aria-hidden="true"></svg>
${fgHtml}
    </div>
  </div>
  <div id="rays" data-depth-plane="mid"></div>
  <div id="moodWash"></div>
  <div id="vignette"></div>
  <svg id="cutawayFx" viewBox="0 0 ${width} ${height}" aria-hidden="true"></svg>
  <div id="hudOverlay"></div>
  <div id="vsOverlay"></div>
  <div id="flashWash"></div>
</div>
<script src="/vendor/stage-kit.js"></script>
<script>
(function() {
  const STAGE_W = ${width};
  const STAGE_H = ${height};
  const CAST = ${safeJson(cast)};
  const LEFT_ID = ${safeJson(left.id)};
  const RIGHT_ID = ${safeJson(right.id)};
  const LEFT_CH = ${leftCh};
  const RIGHT_CH = ${rightCh};
  const TEMPS = ${safeJson(temps)};
  const SCENE_MAP = ${safeJson(sceneMap)};
  const LIGHTING = ${safeJson(lighting)};
  const MODE = ${safeJson(mode)};
  const SCENE_DUR = ${dur};
  const MATCHUP = ${safeJson(matchup)};
  const CUTAWAY = ${safeJson(cutawaySpec)};
  const CRAFT = ${safeJson(craftSpec)};
  const BLEND = ${safeJson(blendSpec)};
  const EXPR_LEFT = ${safeJson(leftExprCfg)};
  const EXPR_RIGHT = ${safeJson(rightExprCfg)};
  const ARCS = ${safeJson(arcs)};

  const state = { ready: false, lightSampler: null, creatures: {}, solvers: {}, springs: {}, ctrls: {}, agents: {}, els: {}, faces: {} };
  const shotCamera = document.getElementById("shotCamera");
  const bgImg = document.getElementById("bgImg");
  const speedLinesFx = document.getElementById("speedLinesFx");
  const footShadowsSvg = document.getElementById("footShadows");
  const raysEl = document.getElementById("rays");
  const sprayFx = document.getElementById("sprayFx");
  const impactRing = document.getElementById("impactRing");
  const cutawayFx = document.getElementById("cutawayFx");
  const hudOverlay = document.getElementById("hudOverlay");
  const vsOverlay = document.getElementById("vsOverlay");
  const flashWash = document.getElementById("flashWash");

  const styleTag = document.createElement("style");
  styleTag.textContent = StageKit.versusIntroCss() + "\\n" + StageKit.battleHudCss();
  document.head.appendChild(styleTag);

  if (MODE === "vs-intro") {
    vsOverlay.innerHTML = StageKit.versusIntroHtml({
      id: "vsCard",
      leftName: MATCHUP.leftCardName,
      rightName: MATCHUP.rightCardName,
    });
  }
  if (MODE === "blast" || MODE === "lunge") {
    hudOverlay.innerHTML = StageKit.battleHudHtml({
      id: "battleHud",
      leftName: MATCHUP.leftHudName,
      rightName: MATCHUP.rightHudName,
    });
  }

  function renderImpactRing(t, atSec, cx, cy) {
    const dt = t - atSec;
    if (dt < 0 || dt > 0.48) { impactRing.innerHTML = ""; return; }
    const u = dt / 0.48;
    const rad = 22 + u * 165;
    const op = ((1 - u) * 0.95).toFixed(2);
    let out = '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + rad.toFixed(1) + '" fill="none" stroke="#ffe05c" stroke-width="' + (12 * (1 - u)).toFixed(1) + '" opacity="' + op + '"/>';
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4 + 0.2;
      const r0 = rad * 0.55;
      const r1 = rad * 1.18;
      out += '<line x1="' + (cx + Math.cos(ang) * r0).toFixed(1) + '" y1="' + (cy + Math.sin(ang) * r0).toFixed(1) + '" x2="' + (cx + Math.cos(ang) * r1).toFixed(1) + '" y2="' + (cy + Math.sin(ang) * r1).toFixed(1) + '" stroke="#fff8d6" stroke-width="' + (6 * (1 - u)).toFixed(1) + '" stroke-linecap="round" opacity="' + op + '"/>';
    }
    impactRing.innerHTML = out;
  }

  function mergeBoneAngles(a, b) {
    const out = Object.assign({}, a || {});
    for (const [k, v] of Object.entries(b || {})) {
      if (Number.isFinite(Number(v))) out[k] = Number(((Number(out[k]) || 0) * 0.35 + Number(v)).toFixed(2));
    }
    return out;
  }

  window.__init = async function() {
    if (StageKit.resetStageTelemetry) StageKit.resetStageTelemetry();
    for (const a of ARCS) state.agents[a.actorId] = StageKit.createStoryAgent(a);
    for (const c of CAST) {
      const ch = Math.round(c.canvasW * c.rig.canvasAspect);
      state.els[c.id] = document.getElementById("act-" + c.id);
      state.faces[c.id] = document.getElementById("face-" + c.id);
      state.creatures[c.id] = StageKit.createArticulatedCreature(document.getElementById("cv-" + c.id), c.rig, {
        actorId: c.id, depthPlane: "fg", baseDir: "/assets/rigs", width: c.canvasW, height: ch, useHd: false,
      });
      state.solvers[c.id] = StageKit.createGaitSolver(c.rig, { stridePx: c.stridePx, liftPx: c.liftPx, duty: c.duty, baseWidthPx: c.baseWidthPx });
      state.ctrls[c.id] = StageKit.createLifeController({ actorId: c.id, seed: c.seed, temperament: TEMPS[c.temperament], bones: c.rig.parts.torso.bones });
      if (c.hasTongueSpring) state.springs.tongue = StageKit.createSpringChain(["tongue-0", "tongue-1", "tongue-2"], { seed: 13.7, lagSec: 0.03, baseAmpDeg: 14, falloff: 1.35, maxDeg: 48 });
    }
    if (StageKit.awaitStageImages) await StageKit.awaitStageImages();
    state.lightSampler = StageKit.createSceneLightSampler(bgImg, { gridW: 48, gridH: 80 });
    state.ready = true;
    window.__seek(0, 0, 0);
  };

  window.__seek = function(sec, prog, amp) {
    const dur = Math.max(0.5, Number(window.__DURATION__) || SCENE_DUR);
    const rawT = StageKit.clamp(Number(sec) || 0, 0, dur);
    const pRaw = StageKit.clamp(rawT / dur, 0, 1);

    const hitStops = MODE === "blast" ? [{ atSec: dur * 0.24, durSec: 0.12 }] : (MODE === "lunge" ? [{ atSec: dur * 0.72, durSec: 0.09 }] : []);
    const cad = StageKit.stepPaperCadence(rawT, { fps: 15, hitStops });
    const t = cad.tStep;
    const p = StageKit.clamp(t / dur, 0, 1);

    // Camera framing: punchy phone-screen close-up cuts across all 4 modes (24+ cuts/min, smooth actor tracking)
    const shots = MODE === "vs-intro"
      ? [
          { id: "vs-wide", atSec: 0.0, scale: 1.06, x: 0, y: 0, originX: 50, originY: 62, subjectFillPct: 32 },
          { id: "left-cu", atSec: dur * 0.40, scale: 1.54, x: 86, y: -18, originX: 50, originY: 62, subjectFillPct: 50 },
          { id: "right-cu", atSec: dur * 0.70, scale: 1.52, x: -84, y: -18, originX: 50, originY: 62, subjectFillPct: 52 },
        ]
      : MODE === "lunge"
        ? [
            { id: "lunge-wide", atSec: 0.0, scale: 1.08, x: 0, y: 0, originX: 50, originY: 62, subjectFillPct: 34 },
            { id: "coil-cu", atSec: dur * 0.24, scale: 1.58, x: -88, y: -18, originX: 50, originY: 62, subjectFillPct: 54 },
            { id: "strike-two-shot", atSec: dur * 0.52, scale: 1.38, x: 4, y: -10, originX: 50, originY: 62, subjectFillPct: 46 },
            { id: "aim-cu", atSec: dur * 0.78, scale: 1.52, x: 36, y: -12, originX: 50, originY: 62, subjectFillPct: 52 },
          ]
        : MODE === "blast"
          ? [
              { id: "blast-cu", atSec: 0.0, scale: 1.48, x: 46, y: -16, originX: 50, originY: 62, subjectFillPct: 52 },
              { id: "impact-wide", atSec: dur * 0.24, scale: 1.14, x: -4, y: -6, originX: 50, originY: 62, subjectFillPct: 42 },
              { id: "right-shock-cu", atSec: dur * 0.44, scale: 1.36, x: -44, y: -10, originX: 50, originY: 62, subjectFillPct: 52 },
              { id: "aftermath-two", atSec: dur * 0.80, scale: 1.12, x: 4, y: -4, originX: 50, originY: 62, subjectFillPct: 38 },
            ]
          : [
              { id: "victory-cu", atSec: 0.0, scale: 1.62, x: 98, y: -18, originX: 50, originY: 62, subjectFillPct: 54 },
              { id: "right-peek-cu", atSec: dur * 0.44, scale: 1.56, x: -94, y: -18, originX: 50, originY: 62, subjectFillPct: 52 },
              { id: "loop-wide", atSec: dur * 0.74, scale: 1.06, x: 0, y: 0, originX: 50, originY: 62, subjectFillPct: 32 },
            ];
    StageKit.stepShotCut(shotCamera, rawT, shots, { durationSec: dur });

    StageKit.stepParallaxCamera([
      { id: "rays-atmo", el: raysEl, depthPlane: "bg-far", parallax: 0.65 },
      { id: "stage-world", el: null, depthPlane: "fg", parallax: 1.00 },
    ], rawT, [{ atSec: 0, scale: 1.0, x: 0, y: 0 }, { atSec: dur * 0.5, scale: 1.01, x: 4, y: 0 }], { durationSec: dur });
    StageKit.stepBiomeAtmosphere({ occluderEl: null, raysEl }, rawT, {});

    // Radial comic speedlines during intense blast climax (avoid strobe jitter on vs-intro)
    if (MODE === "blast" && pRaw >= 0.16 && pRaw <= 0.78) {
      StageKit.renderComicSpeedLines(speedLinesFx, rawT, {
        active: true, cx: 360, cy: 760, innerRadius: 230, outerRadius: 900, lineCount: 28, opacity: 0.52, fps: 10,
      });
    } else {
      StageKit.renderComicSpeedLines(speedLinesFx, rawT, { active: false });
    }

    if (MODE === "vs-intro") {
      StageKit.stepVersusIntro(vsOverlay.firstElementChild || vsOverlay, rawT, { durationSec: Math.min(1.85, dur * 0.40) });
      StageKit.stepOvershootSpring(StageKit.clamp(rawT / 0.65, 0, 1), { id: "vs-pop", overshoot: 0.16, cycles: 1.25 });
    }
    if (MODE === "lunge") {
      StageKit.stepBattleHud(hudOverlay.firstElementChild || hudOverlay, rawT, { leftHpPct: 100, rightHpPct: 100 });
      StageKit.stepOvershootSpring(StageKit.clamp((rawT - dur * 0.36) / 0.35, 0, 1), { id: "lunge-coil-pop", overshoot: 0.16, cycles: 1.25 });
    }
    if (MODE === "blast") {
      const hpDrop = StageKit.stepOvershootSpring(StageKit.clamp((rawT - dur * 0.24) / (dur * 0.36), 0, 1), { id: "hp-drain", overshoot: 0.12, cycles: 1.1 });
      StageKit.stepBattleHud(hudOverlay.firstElementChild || hudOverlay, rawT, {
        leftHpPct: 100,
        rightHpPct: StageKit.clamp(100 - hpDrop * 82, 18, 100),
        moveBannerText: rawT >= dur * 0.20 && rawT <= dur * 0.72 ? MATCHUP.moveBannerText : "",
        moveAlpha: rawT >= dur * 0.20 && rawT <= dur * 0.72 ? 1.0 : 0,
      });
      flashWash.style.opacity = rawT >= dur * 0.24 && rawT <= dur * 0.32 ? (0.48 * (1 - (rawT - dur * 0.24) / (dur * 0.08))).toFixed(3) : "0";
    } else {
      flashWash.style.opacity = "0";
    }

    const paraArc = (u, h) => 4 * h * u * (1 - u);
    const dt = 0.05;

    function getPos(id, time) {
      const u = StageKit.clamp(time / dur, 0, 1);
      const isLeft = id === LEFT_ID;
      if (MODE === "vs-intro") {
        return isLeft
          ? { x: 0.28, originX: 0.28, z: 0.58, surface: "floor", hop: 0, flipX: 1, travelDir: 1 }
          : { x: 0.72, originX: 0.72, z: 0.58, surface: "floor", hop: 0, flipX: -1, travelDir: -1 };
      }
      if (MODE === "lunge") {
        if (isLeft) {
          // Smooth spin without sudden bounce jerk so lunge motion stays fluid & crisp
          const spinU = StageKit.clamp((u - 0.50) / 0.28, 0, 1);
          const spinEase = StageKit.easeInOut(spinU);
          const rawFlip = u < 0.50 ? 1 : (1 - 2 * spinEase);
          const x = StageKit.lerp(0.28, 0.34, StageKit.easeInOut(StageKit.clamp(u / 0.48, 0, 1)));
          return { x, originX: 0.28, z: 0.58, surface: "floor", hop: 0, flipX: rawFlip < 0 ? -1 : 1, turnScale: Math.max(0.26, Math.abs(rawFlip)), travelDir: 1 };
        }
        let x = 0.72, hop = 0, crouch01 = 0, tongueOut = false;
        if (u < 0.40) { crouch01 = StageKit.easeInOut(StageKit.clamp(u / 0.36, 0, 1)) * 0.90; }
        else if (u < 0.78) {
          const hu = (u - 0.40) / 0.38;
          x = StageKit.lerp(0.72, 0.52, hu);
          hop = paraArc(hu, 72);
          tongueOut = hu > 0.22 && hu < 0.88;
        } else { x = 0.52; crouch01 = 0.32; }
        return { x, originX: 0.72, z: 0.58, surface: "floor", hop, airborne: hop > 6, crouch01, flipX: -1, travelDir: -1, tongueOut };
      }
      if (MODE === "blast") {
        if (isLeft) {
          const recoil = u >= 0.24 && u < 0.52 ? StageKit.stepOvershootSpring((u - 0.24) / 0.28, { id: "left-recoil", overshoot: 0.16, cycles: 1.25 }) : (u >= 0.52 ? 1 : 0);
          return { x: StageKit.lerp(0.34, 0.25, recoil), originX: 0.34, z: 0.58, surface: "floor", hop: 0, flipX: -1, travelDir: -1 };
        }
        let x = 0.52, hop = 0, crouch01 = 0;
        if (u < 0.24) { x = 0.52; crouch01 = 0.22; }
        else if (u < 0.62) {
          const hu = (u - 0.24) / 0.38;
          x = StageKit.lerp(0.52, 0.79, hu);
          hop = paraArc(hu, 82);
        } else {
          x = 0.79;
          crouch01 = Math.max(0, 0.42 * (1 - (u - 0.62) / 0.22));
        }
        return { x, originX: 0.52, z: 0.58, surface: "floor", hop, airborne: hop > 6, crouch01, flipX: -1, travelDir: 1 };
      }
      // victory
      if (isLeft) {
        const turnU = StageKit.clamp(u / 0.28, 0, 1);
        const turn = StageKit.stepOvershootSpring(turnU, { id: "left-win-turn", overshoot: 0.14, cycles: 1.2 });
        const rawFlip = -1 + 2 * turn;
        const x = StageKit.lerp(0.25, 0.28, StageKit.easeInOut(u));
        return { x, originX: 0.25, z: 0.58, surface: "floor", hop: 0, flipX: rawFlip < 0 ? -1 : 1, turnScale: Math.max(0.24, Math.abs(rawFlip)), travelDir: 1 };
      }
      let x = 0.79, hop = 0, crouch01 = 0;
      if (u > 0.42 && u < 0.72) {
        const hu = (u - 0.42) / 0.30;
        x = StageKit.lerp(0.79, 0.72, hu);
        hop = paraArc(hu, 38);
      } else if (u >= 0.72) { x = 0.72; }
      else { crouch01 = 0.48; }
      return { x, originX: 0.79, z: 0.58, surface: "floor", hop, airborne: hop > 6, crouch01, flipX: -1, travelDir: -1 };
    }

    const rawPos = {}, placements = {}, liveCenters = {};
    for (const c of CAST) {
      const pn = getPos(c.id, t);
      rawPos[c.id] = pn;
      const pl = StageKit.placeOnStage(state.els[c.id], null, {
        actorId: c.id, surface: pn.surface, locomotion: c.locomotion, arenaXNorm: pn.x, arenaZNorm: pn.z,
        baseWidthPx: c.baseWidthPx, aspect: c.rig.canvasAspect, footBaselineY: c.rig.footBaselineNorm,
        padNormX: 0, padNormY: 0, hopPx: pn.hop || 0, airborne: Boolean(pn.airborne),
        rotDeg: 0, flipX: pn.flipX || 1, squashX: pn.turnScale || 1, squashY: 1,
      }, SCENE_MAP);
      placements[c.id] = pl;
      rawPos[c.id].worldX = pl.worldX;
      rawPos[c.id].floorY = pl.floorY;
      liveCenters[c.id] = { x: pl.worldX, y: pl.footY - (c.baseWidthPx * c.rig.canvasAspect) * 0.42, flipX: pn.flipX || 1 };
    }

    const shadowSpecs = [];
    const spraying = MODE === "blast" && p >= 0.22 && p <= 0.68;
    const fEnv = spraying ? Math.sin(StageKit.clamp((p - 0.22) / 0.46, 0, 1) * Math.PI) : 0;

    for (const c of CAST) {
      const pn = rawPos[c.id];
      const pp = getPos(c.id, Math.max(0, t - dt));
      const speedPx = Math.abs(pn.x - pp.x) * STAGE_W / dt;
      const distPx = Math.abs(pn.worldX - pn.originX * STAGE_W);
      const posFn = (ts) => getPos(c.id, ts);
      const kinPre = StageKit.deriveKinematics(posFn, t, { durationSec: dur, sceneMap: SCENE_MAP, dt: 0.04 });

      const story = StageKit.stepStoryAgent(state.agents[c.id], t, { durationSec: dur, u: p, positions: liveCenters, flipX: pn.flipX || 1, maxHeadDeg: 20 });
      const life = StageKit.stepLifeController(state.ctrls[c.id], t, { idleWeight: 0.85 });
      const gait = StageKit.stepArticulatedGait(state.solvers[c.id], t, {
        surface: pn.surface, arenaZNorm: pn.z, worldX: pn.worldX, originWorldX: pn.originX * STAGE_W,
        distancePx: distPx, speedPxPerSec: speedPx, baseWidthPx: c.baseWidthPx, flipX: pn.flipX || 1,
        travelDir: pn.travelDir || pn.flipX || 1, airborne: Boolean(pn.airborne), hopPx: pn.hop || 0,
        crouch01: pn.crouch01 || 0, landingPulse01: kinPre.landingPulse01 || 0,
      }, SCENE_MAP);
      const phys = StageKit.stepWholeBodyPhysics(posFn, t, {
        family: c.family, medium: c.medium, durationSec: dur, gait, restSpanPx: c.restSpanPx, gazeHeadDeg: story.gaze.headDeg,
      }, SCENE_MAP);

      const torsoAngles = mergeBoneAngles(life.boneAngles, phys.torsoAngles);
      const layerAngles = Object.assign({}, phys.layerAngles);
      const footTargets = Object.assign({}, gait.footTargets);
      const hiddenLayers = {};

      if (c.family === "hexapod") {
        const stanceArch = MODE === "vs-intro" ? Math.sin(t * 5.2) * 11 : (MODE === "victory" ? Math.sin(t * 7.4) * 12 : 0);
        const elev = (MODE === "blast" && p >= 0.08) || (MODE === "lunge" && p >= 0.50) ? -24 - Math.sin(t * 10.0) * 6 : stanceArch;
        torsoAngles.abdomen = (torsoAngles.abdomen || 0) + elev;
        torsoAngles.mesothorax = (torsoAngles.mesothorax || 0) + stanceArch * 0.55;
        phys.physicsTelemetry.spineArchDeg = Number((phys.physicsTelemetry.spineArchDeg + Math.abs(stanceArch) * 1.4).toFixed(2));
        const bk = (ph) => Math.sin(t * 11.5 + ph);
        layerAngles["near-leg-front"] = { "leg-front-upper": bk(0.0) * 8, "leg-front-lower": -bk(0.0) * 12 };
        layerAngles["far-leg-mid"] = { "leg-mid-upper": bk(0.2) * 8, "leg-mid-lower": -bk(0.2) * 12 };
        layerAngles["near-leg-hind"] = { "leg-hind-upper": bk(0.4) * 8, "leg-hind-lower": -bk(0.4) * 12 };
        layerAngles["far-leg-front"] = { "leg-front-upper": bk(3.14) * 8, "leg-front-lower": -bk(3.14) * 12 };
        layerAngles["near-leg-mid"] = { "leg-mid-upper": bk(3.34) * 8, "leg-mid-lower": -bk(3.34) * 12 };
        layerAngles["far-leg-hind"] = { "leg-hind-upper": bk(3.54) * 8, "leg-hind-lower": -bk(3.54) * 12 };
      } else if (c.hasTongueSpring) {
        if (pn.tongueOut) { hiddenLayers.tongue = false; layerAngles.tongue = StageKit.stepSpringChain(state.springs.tongue, t, 30); }
        else { hiddenLayers.tongue = true; }
      }

      const sampled = StageKit.sampleSceneLight(state.lightSampler, StageKit.clamp(placements[c.id].worldX / STAGE_W, 0.05, 0.95), StageKit.clamp(liveCenters[c.id].y / STAGE_H, 0.05, 0.95), {
        contrast: 0.45, minGain: 0.92, maxGain: 1.12,
      });
      StageKit.stepArticulatedCreature(state.creatures[c.id], t, {
        placement: placements[c.id],
        torsoAngles,
        torsoBobPx: phys.torsoBobPx,
        torsoPitchDeg: phys.torsoPitchDeg,
        bodyScaleX: phys.bodyScaleX,
        bodyScaleY: phys.bodyScaleY,
        footTargets,
        layerAngles,
        hiddenLayers,
        physics: phys.physicsTelemetry,
        lighting: LIGHTING,
        blending: Object.assign({}, BLEND, {
          shadowTint: sampled.shadowTint,
          hazeColor: sampled.hazeColor,
          localLightColor: sampled.tint,
          localLightGain: sampled.gain,
        }),
        craft: CRAFT,
        socketBlend: true,
        specStrength: c.specStrength,
        shininess: c.shininess,
        dappleSeed: c.seed * 0.13,
        flash: fEnv > 0.01 ? { color: [1.0, 0.82, 0.34], strength: fEnv * 0.68, uv: [0.22, 0.46] } : null,
      });

      let exprState = "calm";
      let comicBang = false;
      if (c.id === LEFT_ID) {
        if (MODE === "vs-intro") exprState = pRaw < 0.45 ? "curious" : "angry";
        else if (MODE === "lunge") { exprState = pRaw < 0.42 ? "shocked" : "angry"; comicBang = pRaw >= 0.30 && pRaw < 0.50; }
        else if (MODE === "blast") exprState = pRaw < 0.65 ? "angry" : "smug";
        else exprState = pRaw < 0.72 ? "smug" : "calm";
        StageKit.stepExpression(state.faces[c.id], state.creatures[c.id], rawT, Object.assign({}, EXPR_LEFT, {
          actorId: c.id, state: exprState, comicBang,
        }));
      } else {
        if (MODE === "vs-intro") exprState = pRaw < 0.55 ? "smug" : "angry";
        else if (MODE === "lunge") exprState = pRaw < 0.40 ? "smug" : "angry";
        else if (MODE === "blast") exprState = pRaw < 0.24 ? "shocked" : (pRaw < 0.80 ? "hit" : "shocked");
        else exprState = pRaw < 0.45 ? "hit" : "curious";
        StageKit.stepExpression(state.faces[c.id], state.creatures[c.id], rawT, Object.assign({}, EXPR_RIGHT, {
          actorId: c.id, state: exprState, comicBang: MODE === "blast" && pRaw < 0.26,
        }));
      }

      shadowSpecs.push({
        actorId: c.id,
        placement: placements[c.id],
        footTargets,
        footRadiusPx: c.footRadiusPx,
        bodyShadowScale: c.bodyShadowScale,
      });
    }

    StageKit.stepFootShadows(footShadowsSvg, shadowSpecs, { rimDir: LIGHTING.rimDir });

    if (MODE === "blast") {
      const fx = placements[LEFT_ID].worldX + 44;
      const fy = placements[LEFT_ID].footY - 46;
      const tx = placements[RIGHT_ID].worldX - 30;
      const ty = placements[RIGHT_ID].footY - 62;
      StageKit.renderComicSteamBlast(sprayFx, rawT, {
        startSec: dur * 0.20,
        endSec: dur * 0.72,
        fromX: fx, fromY: fy, toX: tx, toY: ty,
        badgeText: MATCHUP.blastBadgeText,
      });
      renderImpactRing(rawT, dur * 0.24, (fx + tx) * 0.52, (fy + ty) * 0.52);
    } else {
      StageKit.renderComicSteamBlast(sprayFx, rawT, { startSec: 99, endSec: 100 });
      impactRing.innerHTML = "";
    }

    if (CUTAWAY && CUTAWAY.enabled) {
      StageKit.renderComicCutawayBubble(cutawayFx, rawT, Object.assign({}, CUTAWAY, {
        startSec: dur * (CUTAWAY.startFrac || 0.34),
        endSec: dur * (CUTAWAY.endFrac || 0.94),
        anchorX: placements[LEFT_ID].worldX + 18,
        anchorY: placements[LEFT_ID].footY - 48,
      }));
    } else {
      StageKit.renderComicCutawayBubble(cutawayFx, rawT, { startSec: 99, endSec: 100 });
    }

    StageKit.stepInteraction(state.els[LEFT_ID], state.els[RIGHT_ID], {
      id: LEFT_ID + "-" + RIGHT_ID + "-clash",
      type: MODE === "blast" ? "impact-recoil" : (MODE === "lunge" ? "strike-lunge" : "mutual-notice"),
      startSec: 0, endSec: dur, holdActive: true,
    }, rawT);
  };
})();
</script>
</body>
</html>`;
}

function buildCutePaperVsStoryboard(config) {
  const cfg = config && typeof config === "object" ? config : {};
  const format = String(cfg.format || "9:16");
  const isShort = format === "9:16";
  const voice = Object.assign({
    mode: "cloned",
    voiceId: "narrator",
    engine: "chatterbox",
    speed: 0.80,
    emotion: "warm",
  }, cfg.voice || {});

  const captions = Object.assign({
    burnIn: true,
    style: isShort ? "shorts-pop" : "standard",
    fontSizeRatio: isShort ? 0.042 : 0.032,
    marginVRatio: isShort ? 0.19 : 0.08,
  }, cfg.captions || {});

  const tags = Array.isArray(cfg.tags) ? cfg.tags.slice() : [];
  const lifeRules = Object.assign({}, DEFAULT_LIFE_RULES, cfg.lifeRules || {});

  const storyboard = {
    id: String(cfg.id || "short-cute-paper-vs"),
    title: String(cfg.title || "Cute Paper VS"),
    format,
    fps: Number(cfg.fps) || 30,
    width: Number(cfg.width) || (isShort ? 1080 : 1920),
    height: Number(cfg.height) || (isShort ? 1920 : 1080),
    voice,
    voiceLock: Object.assign({
      enforce: true,
      allowPitchShift: false,
      anchorSeed: 42,
    }, cfg.voiceLock || {}),
    styleLock: Object.assign({
      enforce: true,
      visualFamily: "layered-2d-sprites",
      artStyle: "cute-paper-cut",
    }, cfg.styleLock || {}),
    closingLoop: isShort
      ? { enabled: false, showOutroStrip: false, requireSubscribeCta: false, requireIdeaPrompt: false }
      : Object.assign({ enabled: true, showOutroStrip: true }, cfg.closingLoop || {}),
    outro: isShort ? null : (cfg.outro || null),
    music: Object.assign({ enabled: true, track: "paper-battle.wav", gainDb: -22 }, cfg.music || {}),
    captions,
    thumbnail: cfg.thumbnail || { title: "VS", subtitle: "", bgImage: "thumb-hero.jpg", badge: "VS" },
    description: String(cfg.description || ""),
    tags,
    lifeRules,
    scenes: Array.isArray(cfg.scenes) ? cfg.scenes : [],
  };

  if (cfg.factCheck) storyboard.factCheck = cfg.factCheck;
  return storyboard;
}

module.exports = {
  CUTE_PAPER_ENGINE_VERSION,
  CUTE_PAPER_MODES,
  DEFAULT_MOOD_WASHES,
  DEFAULT_LIFE_RULES,
  buildCutePaperVsStageHtml,
  buildCutePaperVsStoryboard,
};
