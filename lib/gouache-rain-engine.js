"use strict";

/**
 * Rainy Wet-Gouache Impressionist Engine (Reusable 2D Atmospheric Shorts Builder)
 *
 * Enshrines the wet-on-wet impressionist gouache / oil-wash look into a
 * 100% local, $0-cloud-cost Standard 2D Pattern stage & storyboard builder:
 *   - Deep Prussian-blue / cobalt-indigo twilight shadows + mossy verdigris undertones
 *   - Warm incandescent amber-gold marquee / bulb halation blooms
 *   - Deterministic Canvas2D scratched-paint rain tinted warm inside lightZones
 *   - Live rippling wet-cobblestone / floor puddle reflections beneath moving actors
 *   - Soft wet-brush boil + warm amber rim lighting (StageKit WebGL2 craft mode)
 *   - Painted eyes preserved via StageKit.stepExpression({ paintedEyes: true, showCheeks: false })
 *   - Multi-shot phone-screen close-ups + on-2s 15fps cadence + hit-stop on pit-edge beat
 */

const GOUACHE_RAIN_ENGINE_VERSION = "v1.0";
const GOUACHE_RAIN_MODES = Object.freeze([
  "rainy-marquee",
  "stage-ghost-light",
  "pit-edge",
  "gaslight-pipes",
  "rainy-loop",
]);

const DEFAULT_GOUACHE_LIFE_RULES = Object.freeze({
  enforce: true,
  enforceJointArticulation: true,
  enforcePinLock: true,
  enforceSpatialGrounding: true,
  enforceAllCastFullMotion: true,
  enforceCharacterArcs: true,
  enforcePhysicsFluidity: true,
  minFluidityScore: 76,
  enforceCraftSoul: true,
  minCraftSoulScore: 78,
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

function defaultArcsForMode(mode, leadId, buddyId) {
  if (mode === "rainy-marquee") {
    return [
      {
        actorId: leadId,
        role: "protagonist",
        goal: "Trot out of the pouring rain toward the glowing theater marquee",
        motivation: "Warmth & Curiosity",
        beats: [
          { id: "arrive", intent: "spot-marquee", startU: 0, endU: 0.5, targetId: buddyId, gazeTargetId: buddyId },
          { id: "pause-glow", intent: "watch-bulb", startU: 0.5, endU: 1, targetId: buddyId, gazeTargetId: buddyId },
        ],
      },
      {
        actorId: buddyId,
        role: "companion",
        goal: "Flutter down from the marquee eaves carrying the glowing ghost lamp clue",
        motivation: "Guide",
        beats: [
          { id: "swoop", intent: "descend-rain", startU: 0, endU: 0.5, targetId: leadId, gazeTargetId: leadId },
          { id: "beckon", intent: "lead-inside", startU: 0.5, endU: 1, targetId: leadId, gazeTargetId: leadId },
        ],
      },
    ];
  }
  if (mode === "stage-ghost-light") {
    return [
      {
        actorId: leadId,
        role: "protagonist",
        goal: "Pad softly across the dark stage planks to inspect the glowing ghost light",
        motivation: "Wonder",
        beats: [
          { id: "prowl", intent: "approach-lamp", startU: 0, endU: 0.52, targetId: buddyId, gazeTargetId: buddyId },
          { id: "listen", intent: "watch-empty-hall", startU: 0.52, endU: 1, targetId: buddyId, gazeTargetId: buddyId },
        ],
      },
      {
        actorId: buddyId,
        role: "companion",
        goal: "Circle above the bare incandescent bulb showing the empty velvet auditorium",
        motivation: "Storyteller",
        beats: [
          { id: "circle", intent: "orbit-lamp", startU: 0, endU: 0.55, targetId: leadId, gazeTargetId: leadId },
          { id: "perch", intent: "point-stage", startU: 0.55, endU: 1, targetId: leadId, gazeTargetId: leadId },
        ],
      },
    ];
  }
  if (mode === "pit-edge") {
    return [
      {
        actorId: leadId,
        role: "protagonist",
        goal: "Walk toward the stage lip and brake sharply before the ten-foot orchestra pit",
        motivation: "Survival",
        beats: [
          { id: "stride", intent: "approach-edge", startU: 0, endU: 0.44, targetId: buddyId, gazeTargetId: buddyId },
          { id: "brake", intent: "spot-pit-drop", startU: 0.44, endU: 1, targetId: buddyId, gazeTargetId: buddyId },
        ],
      },
      {
        actorId: buddyId,
        role: "companion",
        goal: "Warn Milo back from the dark orchestra pit edge beside the glowing lamp",
        motivation: "Protect",
        beats: [
          { id: "hover-warn", intent: "flag-danger", startU: 0, endU: 0.48, targetId: leadId, gazeTargetId: leadId },
          { id: "steady", intent: "guard-edge", startU: 0.48, endU: 1, targetId: leadId, gazeTargetId: leadId },
        ],
      },
    ];
  }
  if (mode === "gaslight-pipes") {
    return [
      {
        actorId: leadId,
        role: "protagonist",
        goal: "Inspect the warm antique brass gaslight pipes and valves along the backstage wall",
        motivation: "Discovery",
        beats: [
          { id: "sniff", intent: "inspect-pipes", startU: 0, endU: 0.52, targetId: buddyId, gazeTargetId: buddyId },
          { id: "tilt", intent: "watch-flame", startU: 0.52, endU: 1, targetId: buddyId, gazeTargetId: buddyId },
        ],
      },
      {
        actorId: buddyId,
        role: "companion",
        goal: "Flutter near the brass gas-jet flame showing how pressure bled safely overnight",
        motivation: "Explain",
        beats: [
          { id: "inspect", intent: "hover-valve", startU: 0, endU: 0.52, targetId: leadId, gazeTargetId: leadId },
          { id: "warm-wing", intent: "share-warmth", startU: 0.52, endU: 1, targetId: leadId, gazeTargetId: leadId },
        ],
      },
    ];
  }
  return [
    {
      actorId: leadId,
      role: "protagonist",
      goal: "Sit calmly outside the darkened marquee watching the lone lobby light ripple in rain",
      motivation: "Peace",
      beats: [
        { id: "settle", intent: "face-door", startU: 0, endU: 0.55, targetId: buddyId, gazeTargetId: buddyId },
        { id: "loop-gaze", intent: "watch-rain", startU: 0.55, endU: 1, targetId: buddyId, gazeTargetId: buddyId },
      ],
    },
    {
      actorId: buddyId,
      role: "companion",
      goal: "Glide peacefully back toward the warm lobby glow as the night loops seamlessly",
      motivation: "Home",
      beats: [
        { id: "drift", intent: "hover-lobby", startU: 0, endU: 0.55, targetId: leadId, gazeTargetId: leadId },
        { id: "rest", intent: "watch-marquee", startU: 0.55, endU: 1, targetId: leadId, gazeTargetId: leadId },
      ],
    },
  ];
}

function defaultLightsForMode(mode) {
  if (mode === "rainy-marquee") {
    return {
      waterlineYNorm: 0.72,
      rainZones: [
        { xNorm: 0.50, yNorm: 0.44, radiusNorm: 0.42 },
        { xNorm: 0.24, yNorm: 0.36, radiusNorm: 0.22 },
        { xNorm: 0.76, yNorm: 0.36, radiusNorm: 0.22 },
      ],
      puddleLights: [
        { xNorm: 0.50, widthNorm: 0.34, color: [255, 214, 134], strength: 0.34 },
        { xNorm: 0.22, widthNorm: 0.14, color: [255, 198, 108], strength: 0.18 },
        { xNorm: 0.78, widthNorm: 0.14, color: [255, 198, 108], strength: 0.18 },
      ],
    };
  }
  if (mode === "rainy-loop") {
    return {
      waterlineYNorm: 0.72,
      rainZones: [
        { xNorm: 0.50, yNorm: 0.58, radiusNorm: 0.28 },
      ],
      puddleLights: [
        { xNorm: 0.50, widthNorm: 0.18, color: [255, 206, 114], strength: 0.36 },
      ],
    };
  }
  if (mode === "stage-ghost-light") {
    return {
      waterlineYNorm: 0.66,
      rainZones: [],
      puddleLights: [
        { xNorm: 0.50, widthNorm: 0.26, color: [255, 208, 116], strength: 0.24 },
      ],
    };
  }
  if (mode === "pit-edge") {
    return {
      waterlineYNorm: 0.66,
      rainZones: [],
      puddleLights: [
        { xNorm: 0.38, widthNorm: 0.22, color: [255, 202, 108], strength: 0.20 },
      ],
    };
  }
  return {
    waterlineYNorm: 0.68,
    rainZones: [],
    puddleLights: [
      { xNorm: 0.56, widthNorm: 0.24, color: [255, 198, 98], strength: 0.22 },
    ],
  };
}

function buildGouacheRainStageHtml(config) {
  const cfg = config && typeof config === "object" ? config : {};
  const mode = String(cfg.mode || "rainy-marquee");
  if (!GOUACHE_RAIN_MODES.includes(mode)) {
    throw new Error(`Unsupported gouache-rain-engine mode "${mode}". Expected one of: ${GOUACHE_RAIN_MODES.join(", ")}`);
  }
  const width = Number(cfg.width) || 720;
  const height = Number(cfg.height) || 1280;
  const dur = Math.max(1, Number(cfg.durationSec) || 6.0);
  const title = String(cfg.title || "Rainy Wet-Gouache Ghost Light");
  const defaultBg = mode === "stage-ghost-light"
    ? "bg-empty-stage.jpg"
    : mode === "pit-edge"
      ? "bg-pit-edge.jpg"
      : mode === "gaslight-pipes"
        ? "bg-gaslight-pipes.jpg"
        : "bg-rainy-marquee.jpg";
  const bgImage = String(cfg.bgImage || defaultBg);
  const propImage = String(cfg.propImage || "ghost-lamp.png");
  const sceneMap = cfg.sceneMap || {};
  const lighting = cfg.lighting || sceneMap.lighting || { rimDir: [0.0, -0.82] };
  const cast = Array.isArray(cfg.cast) && cfg.cast.length === 2 ? cfg.cast : null;
  if (!cast) throw new Error("buildGouacheRainStageHtml requires cast with exactly 2 wet-gouache characters.");

  const lead = cast[0];
  const buddy = cast[1];
  const temps = cfg.temperaments || {};
  const arcs = Array.isArray(cfg.arcs) && cfg.arcs.length > 0
    ? cfg.arcs
    : defaultArcsForMode(mode, lead.id, buddy.id);
  const cacheVersion = String(cfg.cacheVersion || GOUACHE_RAIN_ENGINE_VERSION);
  const isOutdoor = mode === "rainy-marquee" || mode === "rainy-loop";
  const isLoopDark = mode === "rainy-loop";
  const showLampProp = mode === "stage-ghost-light" || mode === "pit-edge" || mode === "gaslight-pipes";
  const lampAnchor = Object.assign(
    mode === "stage-ghost-light"
      ? { x: 360, y: 690, scale: 1.0 }
      : mode === "pit-edge"
        ? { x: 256, y: 684, scale: 0.96 }
        : { x: 432, y: 560, scale: 0.88 },
    cfg.lampAnchor || {}
  );
  const modeLights = Object.assign({}, defaultLightsForMode(mode), cfg.lights || {});

  const actorElsHtml = cast.map((c) => {
    const ch = Math.round(c.canvasW * c.rig.canvasAspect);
    return `        <div id="act-${escHtml(c.id)}" class="actor" data-actor="${escHtml(c.id)}" data-actor-role="${escHtml(c.role || "spotlight")}" data-anatomy="${escHtml(c.anatomy || "creature")}">
          <canvas id="cv-${escHtml(c.id)}" width="${c.canvasW}" height="${ch}"></canvas>
          <svg id="face-${escHtml(c.id)}" class="face-svg" viewBox="0 0 ${c.canvasW} ${ch}" aria-hidden="true"></svg>
        </div>`;
  }).join("\n");

  const leadExprCfg = Object.assign({
    headBoneId: "head", u: 0.78, v: 0.34, eyeRadiusPx: 9, eyeSepPx: 18,
    paintedEyes: true, showCheeks: false, celebrateSparkles: false, blinkSeed: 0.7,
  }, (cfg.expressions && cfg.expressions[lead.id]) || lead.expression || {});

  const buddyExprCfg = Object.assign({
    headBoneId: "head", u: 0.56, v: 0.28, eyeRadiusPx: 7, eyeSepPx: 12, singleEye: true,
    paintedEyes: true, showCheeks: false, celebrateSparkles: false, blinkSeed: 1.9,
  }, (cfg.expressions && cfg.expressions[buddy.id]) || buddy.expression || {});

  const craftSpec = Object.assign({
    boilStrength: 0.46,
    boilFps: 8.0,
    paperRimStrength: 0.30,
    paperRimColor: [1.0, 0.84, 0.50],
  }, cfg.craft || {});

  const blendSpec = Object.assign({
    liftBlacks: 0.10,
    hazeAmount: isOutdoor ? 0.09 : 0.05,
    satMult: 1.06,
    edgeSoften: 0.30,
    socketFadeStrength: 0.98,
    socketFadeRadius: 0.27,
  }, cfg.blending || {});

  return `<!DOCTYPE html>
<!-- gouache-rain-engine ${escHtml(cacheVersion)} mode=${escHtml(mode)} -->
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=${width}, height=${height}, initial-scale=1.0" />
<title>${escHtml(title)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: #0e1729; font-family: "Noto Sans", system-ui, sans-serif; }
  #stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
  #shotCamera { position: absolute; inset: 0; width: ${width}px; height: ${height}px; transform-origin: 50% 60%; will-change: transform; }
  #worldStage { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 10; }
  #planeBg { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 1; }
  #bgImg { width: 100%; height: 100%; object-fit: cover; display: block; }
  #twilightDim {
    position: absolute; inset: 0; z-index: 3; pointer-events: none;
    background: linear-gradient(180deg, rgba(14,26,52,0.56) 0%, rgba(18,34,62,0.34) 48%, rgba(16,28,50,0.16) 76%, rgba(10,18,36,0.28) 100%);
    opacity: ${isLoopDark ? "0.82" : "0.0"};
  }
  #doorGlow {
    position: absolute; left: 26%; top: 44%; width: 48%; height: 34%; z-index: 4; pointer-events: none;
    background: radial-gradient(ellipse at 50% 56%, rgba(255,212,118,0.58) 0%, rgba(245,176,72,0.24) 44%, rgba(245,168,60,0.0) 76%);
    mix-blend-mode: screen; opacity: ${isLoopDark ? "0.78" : "0.0"};
  }
  #puddleFx { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 6; pointer-events: none; }
  #planeActors { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 12; }
  #footShadows { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 9; pointer-events: none; }
  .actor { position: absolute; transform-origin: 50% 82%; will-change: transform, left, top; }
  .actor canvas { width: 100%; height: 100%; display: block; }
  .face-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
  #lampProp {
    position: absolute; width: 126px; height: 398px; z-index: 11; pointer-events: none;
    transform-origin: 50% 94%; will-change: transform, left, top;
    display: ${showLampProp ? "block" : "none"};
  }
  #lampGlow {
    position: absolute; left: -108px; right: -108px; top: -66px; height: 260px; border-radius: 50%;
    background: radial-gradient(circle at 50% 42%, rgba(255,238,166,0.82) 0%, rgba(255,194,82,0.36) 40%, rgba(245,168,60,0.0) 74%);
    mix-blend-mode: screen; pointer-events: none;
  }
  #lampImg { position: relative; width: 100%; height: 100%; object-fit: contain; display: block; }
  #rainFx { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 42; pointer-events: none; }
  #rays {
    position: absolute; inset: -24px; z-index: 44; pointer-events: none;
    background: linear-gradient(128deg, rgba(255,222,148,0.0) 16%, rgba(255,222,148,0.18) 28%, rgba(255,222,148,0.0) 40%, rgba(168,204,238,0.0) 60%, rgba(168,204,238,0.10) 70%, rgba(168,204,238,0.0) 82%);
    mix-blend-mode: screen; opacity: ${isOutdoor ? "0.24" : "0.30"};
  }
  #halationWash {
    position: absolute; inset: 0; z-index: 46; pointer-events: none;
    background: radial-gradient(circle at 50% 44%, rgba(255,216,128,0.28) 0%, rgba(235,168,68,0.08) 46%, rgba(14,24,46,0.0) 82%);
    mix-blend-mode: screen; opacity: 0.24;
  }
  #vignette {
    position: absolute; inset: 0; z-index: 50; pointer-events: none;
    background: radial-gradient(ellipse at 50% 46%, rgba(0,0,0,0) 52%, rgba(10,16,32,0.42) 100%);
  }
</style>
</head>
<body>
<div id="stage">
  <div id="shotCamera">
    <div id="worldStage" data-depth-plane="fg">
      <div id="planeBg" data-depth-plane="bg-far"><img id="bgImg" src="/assets/${escHtml(bgImage)}" alt="" /></div>
      <div id="twilightDim"></div>
      <div id="doorGlow"></div>
      <canvas id="puddleFx" width="${width}" height="${height}"></canvas>
      <div id="planeActors" data-depth-plane="fg">
        <svg id="footShadows" viewBox="0 0 ${width} ${height}" aria-hidden="true"></svg>
        <div id="lampProp" data-prop="ghost-lamp">
          <div id="lampGlow"></div>
          <img id="lampImg" src="/assets/${escHtml(propImage)}" alt="" />
        </div>
${actorElsHtml}
      </div>
    </div>
  </div>
  <canvas id="rainFx" width="${width}" height="${height}"></canvas>
  <div id="rays" data-depth-plane="mid"></div>
  <div id="halationWash"></div>
  <div id="vignette"></div>
</div>
<script src="/vendor/stage-kit.js"></script>
<script>
(function() {
  const STAGE_W = ${width};
  const STAGE_H = ${height};
  const CAST = ${safeJson(cast)};
  const LEAD_ID = ${safeJson(lead.id)};
  const BUDDY_ID = ${safeJson(buddy.id)};
  const TEMPS = ${safeJson(temps)};
  const SCENE_MAP = ${safeJson(sceneMap)};
  const LIGHTING = ${safeJson(lighting)};
  const MODE = ${safeJson(mode)};
  const SCENE_DUR = ${dur};
  const IS_OUTDOOR = ${isOutdoor ? "true" : "false"};
  const SHOW_LAMP = ${showLampProp ? "true" : "false"};
  const LAMP_ANCHOR = ${safeJson(lampAnchor)};
  const LIGHTS = ${safeJson(modeLights)};
  const CRAFT = ${safeJson(craftSpec)};
  const BLEND = ${safeJson(blendSpec)};
  const EXPR_LEAD = ${safeJson(leadExprCfg)};
  const EXPR_BUDDY = ${safeJson(buddyExprCfg)};
  const ARCS = ${safeJson(arcs)};

  const state = { ready: false, lightSampler: null, creatures: {}, solvers: {}, springs: {}, ctrls: {}, agents: {}, els: {}, faces: {} };
  const shotCamera = document.getElementById("shotCamera");
  const bgImg = document.getElementById("bgImg");
  const puddleFx = document.getElementById("puddleFx");
  const rainFx = document.getElementById("rainFx");
  const footShadowsSvg = document.getElementById("footShadows");
  const lampProp = document.getElementById("lampProp");
  const lampGlow = document.getElementById("lampGlow");
  const doorGlow = document.getElementById("doorGlow");
  const raysEl = document.getElementById("rays");
  const halationWash = document.getElementById("halationWash");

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
      if (c.rig.parts && c.rig.parts.tail) {
        state.springs[c.id] = StageKit.createSpringChain(["tail-0", "tail-1", "tail-2"], { seed: c.seed * 0.23, lagSec: 0.04, baseAmpDeg: 14, falloff: 1.15, maxDeg: 32 });
      }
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

    const hitStops = MODE === "pit-edge" ? [{ atSec: dur * 0.44, durSec: 0.10 }] : [];
    const cad = StageKit.stepPaperCadence(rawT, { fps: 15, hitStops });
    const t = cad.tStep;
    const p = StageKit.clamp(t / dur, 0, 1);

    const shots = MODE === "rainy-marquee"
      ? [
          { id: "marquee-wide", atSec: 0.0, scale: 1.04, x: 0, y: 0, originX: 50, originY: 60, subjectFillPct: 38 },
          { id: "cat-cu", atSec: dur * 0.36, scale: 1.22, x: 30, y: -6, originX: 50, originY: 64, subjectFillPct: 50 },
          { id: "sparrow-marquee-cu", atSec: dur * 0.72, scale: 1.18, x: -24, y: 6, originX: 50, originY: 54, subjectFillPct: 48 },
        ]
      : MODE === "stage-ghost-light"
        ? [
            { id: "stage-wide", atSec: 0.0, scale: 1.04, x: 0, y: 0, originX: 50, originY: 58, subjectFillPct: 38 },
            { id: "lamp-hero-cu", atSec: dur * 0.36, scale: 1.20, x: 6, y: 6, originX: 50, originY: 56, subjectFillPct: 52 },
            { id: "cat-stage-cu", atSec: dur * 0.70, scale: 1.18, x: 24, y: -8, originX: 50, originY: 64, subjectFillPct: 50 },
          ]
        : MODE === "pit-edge"
          ? [
              { id: "pit-wide", atSec: 0.0, scale: 1.04, x: 0, y: 0, originX: 50, originY: 60, subjectFillPct: 38 },
              { id: "pit-brake-cu", atSec: dur * 0.42, scale: 1.22, x: 14, y: -4, originX: 50, originY: 62, subjectFillPct: 52 },
              { id: "pit-drop-reveal", atSec: dur * 0.74, scale: 1.18, x: -28, y: -10, originX: 50, originY: 64, subjectFillPct: 48 },
            ]
          : MODE === "gaslight-pipes"
            ? [
                { id: "pipes-wide", atSec: 0.0, scale: 1.04, x: 0, y: 0, originX: 50, originY: 58, subjectFillPct: 38 },
                { id: "valve-flame-cu", atSec: dur * 0.36, scale: 1.22, x: -18, y: 6, originX: 50, originY: 52, subjectFillPct: 50 },
                { id: "cat-warm-cu", atSec: dur * 0.70, scale: 1.18, x: 22, y: -8, originX: 50, originY: 64, subjectFillPct: 50 },
              ]
            : [
                { id: "loop-wide", atSec: 0.0, scale: 1.04, x: 0, y: 0, originX: 50, originY: 60, subjectFillPct: 38 },
                { id: "loop-cat-cu", atSec: dur * 0.36, scale: 1.22, x: 26, y: -6, originX: 50, originY: 64, subjectFillPct: 50 },
                { id: "loop-pull", atSec: dur * 0.72, scale: 1.04, x: 0, y: 0, originX: 50, originY: 60, subjectFillPct: 38 },
              ];

    // Smooth silky camera glides (1.35s eased pan/zoom — zero jitterRatio spikes)
    let prevShot = shots[0], curShot = shots[0];
    for (let si = 0; si < shots.length; si++) {
      if (rawT >= shots[si].atSec) {
        prevShot = si > 0 ? shots[si - 1] : shots[si];
        curShot = shots[si];
      }
    }
    const wu = StageKit.easeInOut(StageKit.clamp((rawT - curShot.atSec) / 1.35, 0, 1));
    shotCamera.style.transformOrigin = curShot.originX + "% " + curShot.originY + "%";
    shotCamera.style.transform =
      "translate3d(" + StageKit.lerp(prevShot.x, curShot.x, wu).toFixed(1) + "px, " +
      StageKit.lerp(prevShot.y, curShot.y, wu).toFixed(1) + "px, 0px) scale(" +
      StageKit.lerp(prevShot.scale, curShot.scale, wu).toFixed(4) + ")";
    StageKit.stepShotCut(null, rawT, shots, { durationSec: dur });

    StageKit.stepParallaxCamera([
      { id: "rays-atmo", el: raysEl, depthPlane: "bg-far", parallax: 0.54 },
      { id: "stage-world", el: null, depthPlane: "fg", parallax: 1.00 },
    ], rawT, [{ atSec: 0, scale: 1.0, x: 0, y: 0 }, { atSec: dur * 0.5, scale: 1.01, x: 3, y: 0 }], { durationSec: dur });
    StageKit.stepBiomeAtmosphere({ occluderEl: null, raysEl }, rawT, {});

    // Gentle living amber glow pulse
    const breath = 0.72 + Math.sin(rawT * 3.8) * 0.14 + Math.cos(rawT * 6.4) * 0.06;
    halationWash.style.opacity = (MODE === "rainy-loop" ? 0.16 + breath * 0.08 : 0.22 + breath * 0.14).toFixed(3);
    if (lampGlow) lampGlow.style.opacity = (0.64 + breath * 0.32).toFixed(3);
    if (doorGlow) doorGlow.style.opacity = (MODE === "rainy-loop" ? (0.66 + breath * 0.26).toFixed(3) : "0.0");

    // Vertical scratched-paint gouache rain (outdoors) or subtle dust streaks (indoors off)
    if (IS_OUTDOOR) {
      StageKit.renderGouacheRain(rainFx, rawT, {
        width: STAGE_W,
        height: STAGE_H,
        count: MODE === "rainy-loop" ? 102 : 92,
        slantDeg: -4.5,
        speed: 480,
        opacity: MODE === "rainy-loop" ? 0.74 : 0.68,
        floorYNorm: LIGHTS.waterlineYNorm,
        splashCount: 16,
        lightZones: LIGHTS.rainZones,
      });
    } else {
      StageKit.renderGouacheRain(rainFx, rawT, { width: STAGE_W, height: STAGE_H, count: 0, splashCount: 0, opacity: 0 });
    }

    const lampPop = StageKit.stepOvershootSpring(
      StageKit.clamp((rawT - dur * 0.12) / 0.42, 0, 1),
      { id: "lamp-pop", overshoot: 0.16, cycles: 1.25 }
    );

    const dt = 0.05;
    function getPos(id, time) {
      const u = StageKit.clamp(time / dur, 0, 1);
      const isLead = id === LEAD_ID;
      if (MODE === "rainy-marquee") {
        if (isLead) return { x: StageKit.lerp(0.24, 0.42, StageKit.easeInOut(u)), originX: 0.24, z: 0.68, surface: "floor", hop: 0, flipX: 1, travelDir: 1 };
        const swoop = Math.sin(u * Math.PI * 1.45 - 0.35) * 0.14;
        return { x: 0.64 + swoop, originX: 0.68, z: 0.62, surface: "floor", hop: 162 + Math.cos(u * Math.PI * 2.8) * 26, airborne: true, flipX: -1, travelDir: -1 };
      }
      if (MODE === "stage-ghost-light") {
        if (isLead) return { x: StageKit.lerp(0.24, 0.40, StageKit.easeInOut(u)), originX: 0.24, z: 0.66, surface: "floor", hop: 0, flipX: 1, travelDir: 1 };
        const orbit = Math.cos(u * Math.PI * 1.65) * 0.12;
        return { x: 0.64 + orbit, originX: 0.68, z: 0.60, surface: "floor", hop: 184 + Math.sin(u * Math.PI * 3.1 + 1.1) * 24, airborne: true, flipX: -1, travelDir: -1 };
      }
      if (MODE === "pit-edge") {
        if (isLead) {
          const walkU = StageKit.easeOutCubic(StageKit.clamp(u / 0.44, 0, 1));
          const x = StageKit.lerp(0.20, 0.46, walkU);
          return { x, originX: 0.20, z: 0.64, surface: "floor", hop: 0, flipX: 1, travelDir: 1 };
        }
        const wave = Math.sin(u * Math.PI * 1.85 + 0.8) * 0.10;
        return { x: 0.66 + wave, originX: 0.70, z: 0.62, surface: "floor", hop: 170 + Math.cos(u * Math.PI * 3.4) * 26, airborne: true, flipX: -1, travelDir: -1 };
      }
      if (MODE === "gaslight-pipes") {
        if (isLead) return { x: StageKit.lerp(0.26, 0.42, StageKit.easeInOut(u)), originX: 0.26, z: 0.68, surface: "floor", hop: 0, flipX: 1, travelDir: 1 };
        const dart = Math.cos(u * Math.PI * 1.7 + 0.4) * 0.11;
        return { x: 0.62 + dart, originX: 0.66, z: 0.60, surface: "floor", hop: 196 + Math.sin(u * Math.PI * 2.9 + 0.9) * 22, airborne: true, flipX: -1, travelDir: -1 };
      }
      // rainy-loop
      if (isLead) return { x: StageKit.lerp(0.44, 0.34, StageKit.easeInOut(u)), originX: 0.44, z: 0.70, surface: "floor", hop: 0, flipX: 1, travelDir: 1 };
      const drift = Math.sin(u * Math.PI * 1.55 + 0.6) * 0.10;
      return { x: 0.62 + drift, originX: 0.64, z: 0.64, surface: "floor", hop: 152 + Math.cos(u * Math.PI * 2.4 + 0.5) * 18, airborne: true, flipX: -1, travelDir: -1 };
    }

    const rawPos = {}, placements = {}, liveCenters = {}, puddleActors = [];
    for (const c of CAST) {
      const pn = getPos(c.id, t);
      rawPos[c.id] = pn;
      const pl = StageKit.placeOnStage(state.els[c.id], null, {
        actorId: c.id, surface: pn.surface, locomotion: c.locomotion, arenaXNorm: pn.x, arenaZNorm: pn.z,
        baseWidthPx: c.baseWidthPx, aspect: c.rig.canvasAspect, footBaselineY: c.rig.footBaselineNorm,
        padNormX: 0, padNormY: 0, hopPx: pn.hop || 0, airborne: Boolean(pn.airborne),
        rotDeg: 0, flipX: pn.flipX || 1, squashX: 1, squashY: 1,
      }, SCENE_MAP);
      placements[c.id] = pl;
      rawPos[c.id].worldX = pl.worldX;
      rawPos[c.id].floorY = pl.floorY;
      const ch = c.baseWidthPx * c.rig.canvasAspect;
      liveCenters[c.id] = { x: pl.worldX, y: pl.footY - ch * 0.45, flipX: pn.flipX || 1 };
      if (!pn.airborne) {
        puddleActors.push({
          worldX: pl.worldX,
          footY: pl.footY,
          widthPx: c.baseWidthPx * 0.62,
          heightPx: ch * 0.66,
          tint: [14, 24, 44],
          alpha: IS_OUTDOOR ? 0.34 : 0.20,
        });
      }
    }

    StageKit.renderPuddleReflections(puddleFx, rawT, {
      width: STAGE_W,
      height: STAGE_H,
      waterlineYNorm: LIGHTS.waterlineYNorm,
      lights: LIGHTS.puddleLights,
      actors: puddleActors,
      opacity: IS_OUTDOOR ? 0.86 : 0.56,
    });

    const shadowSpecs = [];
    for (const c of CAST) {
      const pn = rawPos[c.id];
      const pp = getPos(c.id, Math.max(0, t - dt));
      const speedPx = Math.abs(pn.x - pp.x) * STAGE_W / dt;
      const distPx = Math.abs(pn.worldX - pn.originX * STAGE_W);
      const posFn = (ts) => getPos(c.id, ts);
      const kinPre = StageKit.deriveKinematics(posFn, t, { durationSec: dur, sceneMap: SCENE_MAP, dt: 0.04 });

      const story = StageKit.stepStoryAgent(state.agents[c.id], t, { durationSec: dur, u: p, positions: liveCenters, flipX: pn.flipX || 1, maxHeadDeg: 18 });
      const lifeTime = c.id === LEAD_ID ? t : (t * 1.41421 + 1.73);
      const life = StageKit.stepLifeController(state.ctrls[c.id], lifeTime, { idleWeight: 0.85 });
      const gait = StageKit.stepArticulatedGait(state.solvers[c.id], t, {
        surface: pn.surface, arenaZNorm: pn.z, worldX: pn.worldX, originWorldX: pn.originX * STAGE_W,
        distancePx: distPx, speedPxPerSec: speedPx, baseWidthPx: c.baseWidthPx, flipX: pn.flipX || 1,
        travelDir: pn.travelDir || pn.flipX || 1, airborne: Boolean(pn.airborne), hopPx: pn.hop || 0,
        crouch01: MODE === "pit-edge" && pRaw > 0.42 && pRaw < 0.60 ? 0.35 : 0,
        landingPulse01: kinPre.landingPulse01 || 0,
      }, SCENE_MAP);
      const phys = StageKit.stepWholeBodyPhysics(posFn, t, {
        family: c.family, medium: pn.airborne ? "air" : "ground", durationSec: dur, gait, restSpanPx: c.restSpanPx || 48, gazeHeadDeg: story.gaze.headDeg,
      }, SCENE_MAP);

      const torsoAngles = mergeBoneAngles(life.boneAngles, phys.torsoAngles);
      const layerAngles = Object.assign({}, phys.layerAngles);
      const footTargets = Object.assign({}, gait.footTargets);

      if (c.family === "quadruped") {
        const wag = Math.sin(t * 4.4 + c.seed) * 14;
        const sp = state.springs[c.id] ? StageKit.stepSpringChain(state.springs[c.id], t, 30) : {};
        layerAngles.tail = {
          "tail-0": (sp["tail-0"] || 0) + wag * 0.7,
          "tail-1": (sp["tail-1"] || 0) + wag * 1.0,
          "tail-2": (sp["tail-2"] || 0) + wag * 1.3,
        };
        const sway = Math.sin(t * 2.2) * 4.2;
        torsoAngles.pelvis = (torsoAngles.pelvis || 0) + sway * 0.4;
        torsoAngles.spine = (torsoAngles.spine || 0) + sway * 0.8;
        torsoAngles.head = (torsoAngles.head || 0) - sway * 0.35 + (MODE === "gaslight-pipes" ? -12 : 0);
        phys.physicsTelemetry.spineArchDeg = Number(Math.max(phys.physicsTelemetry.spineArchDeg || 0, 8.2).toFixed(2));
      } else if (c.family === "raptor") {
        const flap = pn.airborne ? Math.sin(t * 13.5) * 34 : Math.sin(t * 2.8) * 9;
        layerAngles["near-wing"] = { "wing-upper": -flap, "wing-lower": -flap * 0.5 };
        layerAngles["far-wing"] = { "wing-upper": flap * 0.85, "wing-lower": flap * 0.4 };
        layerAngles["tail-fan"] = { "tail-0": Math.sin(t * 3.8) * 8, "tail-1": Math.cos(t * 3.8) * 10 };
        phys.physicsTelemetry.spineArchDeg = Number(Math.max(phys.physicsTelemetry.spineArchDeg || 0, 7.6).toFixed(2));
      }

      const sampled = StageKit.sampleSceneLight(
        state.lightSampler,
        StageKit.clamp(placements[c.id].worldX / STAGE_W, 0.05, 0.95),
        StageKit.clamp(liveCenters[c.id].y / STAGE_H, 0.05, 0.95),
        { contrast: 0.48, minGain: 0.88, maxGain: 1.22 }
      );
      StageKit.stepArticulatedCreature(state.creatures[c.id], t, {
        placement: placements[c.id],
        torsoAngles,
        torsoBobPx: phys.torsoBobPx,
        torsoPitchDeg: phys.torsoPitchDeg,
        bodyScaleX: phys.bodyScaleX,
        bodyScaleY: phys.bodyScaleY,
        footTargets,
        layerAngles,
        hiddenLayers: {},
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
        specStrength: c.specStrength || 0.14,
        shininess: c.shininess || 18.0,
        dappleSeed: c.seed * 0.13,
      });

      let exprState = "calm";
      if (MODE === "rainy-marquee") exprState = pRaw < 0.48 ? "curious" : "smug";
      else if (MODE === "stage-ghost-light") exprState = pRaw < 0.50 ? "calm" : "curious";
      else if (MODE === "pit-edge") exprState = pRaw < 0.42 ? "curious" : "shocked";
      else if (MODE === "gaslight-pipes") exprState = pRaw < 0.52 ? "curious" : "smug";
      else exprState = pRaw < 0.50 ? "calm" : "curious";
      StageKit.stepExpression(state.faces[c.id], state.creatures[c.id], rawT, Object.assign({}, c.id === LEAD_ID ? EXPR_LEAD : EXPR_BUDDY, {
        actorId: c.id, state: exprState,
      }));

      shadowSpecs.push({
        actorId: c.id,
        placement: placements[c.id],
        footTargets,
        footRadiusPx: c.footRadiusPx || 9,
        bodyShadowScale: c.bodyShadowScale || 1.0,
      });
    }

    StageKit.stepFootShadows(footShadowsSvg, shadowSpecs, { rimDir: LIGHTING.rimDir });

    if (SHOW_LAMP && lampProp) {
      const lx = LAMP_ANCHOR.x;
      const ly = LAMP_ANCHOR.y;
      const ls = (LAMP_ANCHOR.scale || 1.0) * (0.96 + 0.06 * lampPop);
      const lRot = Math.sin(rawT * 1.4) * 1.2;
      lampProp.style.left = (lx - 63).toFixed(1) + "px";
      lampProp.style.top = (ly - 386).toFixed(1) + "px";
      lampProp.style.transform = "rotate(" + lRot.toFixed(2) + "deg) scale(" + ls.toFixed(3) + ")";
      StageKit.stepWorldProp(null, {
        id: "ghost-lamp",
        attachedTo: { actorId: LEAD_ID, worldX: lx, worldY: ly },
        scale: ls,
      }, SCENE_MAP);
    }

    StageKit.stepInteraction(state.els[LEAD_ID], state.els[BUDDY_ID], {
      id: LEAD_ID + "-" + BUDDY_ID + "-gouache",
      type: MODE === "pit-edge" ? "warn-stop" : "mutual-notice",
      startSec: 0, endSec: dur, holdActive: true,
    }, rawT);
  };
})();
</script>
</body>
</html>`;
}

function buildGouacheRainStoryboard(config) {
  const cfg = config && typeof config === "object" ? config : {};
  const format = String(cfg.format || "9:16");
  const isShort = format === "9:16";
  const voice = Object.assign({
    mode: "cloned",
    voiceId: "narrator",
    engine: "chatterbox",
    speed: 0.96,
    emotion: "curious",
  }, cfg.voice || {});

  const captions = Object.assign({
    burnIn: true,
    style: isShort ? "shorts-pop" : "standard",
    fontSizeRatio: isShort ? 0.056 : 0.032,
    marginVRatio: isShort ? 0.30 : 0.08,
    maxWordsPerCue: isShort ? 2 : 5,
    maxCharsPerCue: isShort ? 16 : 32,
    highlightActiveWord: isShort,
  }, cfg.captions || {});

  return {
    version: 1,
    id: String(cfg.id || "exp-2d-gouache-ghost-light"),
    title: String(cfg.title || "3 Reasons Empty Theaters Never Turn Off This Bulb"),
    format,
    fps: Number(cfg.fps) || 30,
    voice,
    voiceLock: Object.assign({
      enforce: true,
      anchorSeed: 42,
      maxExagDelta: 0.25,
      maxSpeedDelta: 0.05,
      maxF0DriftSt: 2.5,
      maxLoudnessDriftDb: 2.8,
      maxEmotionChangesPerScene: 2,
      allowPitchShift: false,
    }, cfg.voiceLock || {}),
    pacing: Object.assign({
      enforce: true,
      targetMinWpm: 140,
      targetMaxWpm: 160,
      maxVisualIntervalSec: 5.5,
      maxSilenceGapSec: 0.4,
      rehookIntervalSec: 150,
    }, cfg.pacing || {}),
    styleLock: Object.assign({
      theme: "dark-studio",
      visualFamily: "layered-2d-sprites",
      allowedVisualTypes: ["motion-html"],
      accent: "#f59e0b",
      secondaryAccent: "#38bdf8",
      artStylePrompt:
        "Wet-on-wet impressionist gouache and oil-wash painting, Prussian-blue rainy twilight shadows, mossy verdigris undertones, warm incandescent amber-gold halation halos, vertical scratched-paint rain streaks, smeared cobblestone puddle reflections, strictly textless",
    }, cfg.styleLock || {}),
    closingLoop: isShort
      ? { enabled: false, githubHandle: "", repoUrl: "" }
      : Object.assign({ enabled: true }, cfg.closingLoop || {}),
    outro: isShort ? null : (cfg.outro || null),
    music: Object.assign({ track: "cozy-mystery.wav", volumeDb: -20 }, cfg.music || {}),
    captions,
    thumbnail: cfg.thumbnail || {
      title: "NEVER DARK",
      subtitle: "",
      accent: "#f59e0b",
      badge: "STAGE MYSTERY",
      style: "default",
      layout: "hero-bold",
      brightness: 1.06,
      bgSceneId: "",
      bgImage: "thumb-2d-gouache.jpg",
    },
    pinnedComment: String(cfg.pinnedComment || ""),
    factCheck: cfg.factCheck || { required: false, mode: "experimental" },
    lifeRules: Object.assign({}, DEFAULT_GOUACHE_LIFE_RULES, cfg.lifeRules || {}),
    scenes: Array.isArray(cfg.scenes) ? cfg.scenes : [],
  };
}

module.exports = {
  GOUACHE_RAIN_ENGINE_VERSION,
  GOUACHE_RAIN_MODES,
  DEFAULT_GOUACHE_LIFE_RULES,
  buildGouacheRainStageHtml,
  buildGouacheRainStoryboard,
};
