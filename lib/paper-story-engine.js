"use strict";

/**
 * Paper-Craft Story & Feels Engine (Reusable Emotional Shorts Builder)
 *
 * Designed for heartwarming, high-contrast layered cardstock Shorts (like
 * Christmas Eve stories, cozy woodland fables, and nostalgic moments):
 *   - Real painted storybook eyes preserved via StageKit.stepExpression({ paintedEyes: true })
 *   - Cut-paper snowfall & warm golden bokeh dust motes via StageKit.renderPaperSnowfall
 *   - Carried / lifted glowing world props via StageKit.stepWorldProp
 *   - Rich warm amber vs midnight-indigo light bloom swells on the emotional payoff beat
 *   - On-2s 15fps tactile cardstock cadence + gentle overshoot springs + tight foot AO
 *   - Proper storyboard schema: cloned `narrator` voice (speed 0.78, warm), burned-in
 *     `shorts-pop` captions, zero promo outro on 9:16, full fluidity + craft-soul rules.
 */

const PAPER_STORY_ENGINE_VERSION = "v1.0";
const PAPER_STORY_MODES = Object.freeze([
  "snowy-hook",
  "snowy-journey",
  "tree-bloom",
  "cozy-loop",
]);

const DEFAULT_STORY_LIFE_RULES = Object.freeze({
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
  if (mode === "snowy-hook") {
    return [
      { actorId: leadId, role: "protagonist", goal: "Look up in awe at the glowing window and crooked star", motivation: "Wonder", beats: [{ id: "gaze-up", intent: "spot-warmth", startU: 0, endU: 0.55, targetId: buddyId, gazeTargetId: buddyId }, { id: "welcome", intent: "greet-buddy", startU: 0.55, endU: 1, targetId: buddyId, gazeTargetId: buddyId }] },
      { actorId: buddyId, role: "companion", goal: "Flutter down carefully carrying the handmade golden star", motivation: "Love", beats: [{ id: "arrive", intent: "carry-star", startU: 0, endU: 0.55, targetId: leadId, gazeTargetId: leadId }, { id: "offer", intent: "share-star", startU: 0.55, endU: 1, targetId: leadId, gazeTargetId: leadId }] },
    ];
  }
  if (mode === "snowy-journey") {
    return [
      { actorId: leadId, role: "protagonist", goal: "Trot warmly through the snow guarding the tiny star", motivation: "Care", beats: [{ id: "walk", intent: "brave-snow", startU: 0, endU: 0.6, targetId: buddyId, gazeTargetId: buddyId }, { id: "nudge", intent: "steady-buddy", startU: 0.6, endU: 1, targetId: buddyId, gazeTargetId: buddyId }] },
      { actorId: buddyId, role: "companion", goal: "Keep the wrinkled paper star safe in the winter breeze", motivation: "Devotion", beats: [{ id: "hover", intent: "shelter-star", startU: 0, endU: 0.55, targetId: leadId, gazeTargetId: leadId }, { id: "glide", intent: "press-on", startU: 0.55, endU: 1, targetId: leadId, gazeTargetId: leadId }] },
    ];
  }
  if (mode === "tree-bloom") {
    return [
      { actorId: leadId, role: "protagonist", goal: "Watch the crooked paper star light up the Christmas tree", motivation: "Joy", beats: [{ id: "watch", intent: "hope-lift", startU: 0, endU: 0.45, targetId: buddyId, gazeTargetId: buddyId }, { id: "glow", intent: "celebrate-light", startU: 0.45, endU: 1, targetId: buddyId, gazeTargetId: buddyId }] },
      { actorId: buddyId, role: "companion", goal: "Lift the crooked handmade star onto the top of the tree", motivation: "Magic", beats: [{ id: "ascend", intent: "lift-star", startU: 0, endU: 0.48, targetId: leadId, gazeTargetId: leadId }, { id: "place", intent: "crown-tree", startU: 0.48, endU: 1, targetId: leadId, gazeTargetId: leadId }] },
    ];
  }
  return [
    { actorId: leadId, role: "protagonist", goal: "Curl warmly beside buddy beneath the glowing tree", motivation: "Gratitude", beats: [{ id: "snuggle", intent: "settle-warm", startU: 0, endU: 0.55, targetId: buddyId, gazeTargetId: buddyId }, { id: "smile", intent: "rest-happy", startU: 0.55, endU: 1, targetId: buddyId, gazeTargetId: buddyId }] },
    { actorId: buddyId, role: "companion", goal: "Perch happily beside fox under the starlight", motivation: "Peace", beats: [{ id: "settle", intent: "alight-cozy", startU: 0, endU: 0.55, targetId: leadId, gazeTargetId: leadId }, { id: "warm", intent: "share-glow", startU: 0.55, endU: 1, targetId: leadId, gazeTargetId: leadId }] },
  ];
}

function buildPaperStoryStageHtml(config) {
  const cfg = config && typeof config === "object" ? config : {};
  const mode = String(cfg.mode || "snowy-hook");
  if (!PAPER_STORY_MODES.includes(mode)) {
    throw new Error(`Unsupported paper-story-engine mode "${mode}". Expected one of: ${PAPER_STORY_MODES.join(", ")}`);
  }
  const width = Number(cfg.width) || 720;
  const height = Number(cfg.height) || 1280;
  const dur = Math.max(1, Number(cfg.durationSec) || 6.0);
  const title = String(cfg.title || "Christmas Paper Story");
  const bgImage = String(cfg.bgImage || (mode === "tree-bloom" || mode === "cozy-loop" ? "xmas-cozy-tree.jpg" : "xmas-snowy-window.jpg"));
  const propImage = String(cfg.propImage || "paper-star.png");
  const sceneMap = cfg.sceneMap || {};
  const lighting = cfg.lighting || sceneMap.lighting || { rimDir: [-0.4, -0.8] };
  const cast = Array.isArray(cfg.cast) && cfg.cast.length === 2 ? cfg.cast : null;
  if (!cast) throw new Error("buildPaperStoryStageHtml requires cast with exactly 2 paper-craft characters.");

  const lead = cast[0];
  const buddy = cast[1];
  const temps = cfg.temperaments || {};
  const arcs = Array.isArray(cfg.arcs) && cfg.arcs.length > 0
    ? cfg.arcs
    : defaultArcsForMode(mode, lead.id, buddy.id);
  const cacheVersion = String(cfg.cacheVersion || PAPER_STORY_ENGINE_VERSION);
  const isOutdoor = mode === "snowy-hook" || mode === "snowy-journey";
  const treeTopAnchor = Object.assign({ x: 248, y: 274 }, cfg.treeTopAnchor || {});

  const actorElsHtml = cast.map((c) => {
    const ch = Math.round(c.canvasW * c.rig.canvasAspect);
    return `        <div id="act-${escHtml(c.id)}" class="actor" data-actor="${escHtml(c.id)}" data-actor-role="${escHtml(c.role || "spotlight")}" data-anatomy="${escHtml(c.anatomy || "creature")}">
          <canvas id="cv-${escHtml(c.id)}" width="${c.canvasW}" height="${ch}"></canvas>
          <svg id="face-${escHtml(c.id)}" class="face-svg" viewBox="0 0 ${c.canvasW} ${ch}" aria-hidden="true"></svg>
        </div>`;
  }).join("\n");

  const leadExprCfg = Object.assign({
    headBoneId: "head", u: 0.72, v: 0.30, eyeRadiusPx: 12, eyeSepPx: 22,
    paintedEyes: true, showCheeks: true, celebrateSparkles: true, blinkSeed: 0.5,
  }, (cfg.expressions && cfg.expressions[lead.id]) || lead.expression || {});

  const buddyExprCfg = Object.assign({
    headBoneId: "chest", u: 0.70, v: 0.28, eyeRadiusPx: 9, eyeSepPx: 12, singleEye: true,
    paintedEyes: true, showCheeks: true, celebrateSparkles: true, blinkSeed: 1.4,
  }, (cfg.expressions && cfg.expressions[buddy.id]) || buddy.expression || {});

  const craftSpec = Object.assign({
    boilStrength: 0.52,
    boilFps: 7.5,
    paperRimStrength: 0.76,
    paperRimColor: [0.99, 0.96, 0.89],
  }, cfg.craft || {});

  const blendSpec = Object.assign({
    liftBlacks: 0.05,
    hazeAmount: isOutdoor ? 0.06 : 0.03,
    satMult: 1.06,
    edgeSoften: 0.16,
    socketFadeStrength: 0.98,
    socketFadeRadius: 0.27,
  }, cfg.blending || {});

  return `<!DOCTYPE html>
<!-- paper-story-engine ${escHtml(cacheVersion)} mode=${escHtml(mode)} -->
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=${width}, height=${height}, initial-scale=1.0" />
<title>${escHtml(title)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: #14192d; font-family: "Noto Sans", system-ui, sans-serif; }
  #stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
  #shotCamera { position: absolute; inset: 0; width: ${width}px; height: ${height}px; transform-origin: 50% 58%; will-change: transform; }
  #worldStage { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 10; }
  #planeBg { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 1; }
  #bgImg { width: 100%; height: 100%; object-fit: cover; display: block; }
  #planeActors { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 12; }
  #footShadows { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 9; pointer-events: none; }
  .actor { position: absolute; transform-origin: 50% 82%; will-change: transform, left, top; }
  .actor canvas { width: 100%; height: 100%; display: block; }
  .face-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
  #starProp {
    position: absolute; width: 112px; height: 112px; z-index: 30; pointer-events: none;
    transform-origin: 50% 50%; will-change: transform, left, top;
  }
  #starGlow {
    position: absolute; inset: -34px; border-radius: 50%;
    background: radial-gradient(circle, rgba(255,232,140,0.78) 0%, rgba(255,190,72,0.34) 44%, rgba(255,176,60,0.0) 76%);
    pointer-events: none;
  }
  #starImg { position: relative; width: 100%; height: 100%; object-fit: contain; display: block; }
  #snowFx { position: absolute; inset: 0; z-index: 42; pointer-events: none; }
  #rays {
    position: absolute; inset: -24px; z-index: 44; pointer-events: none;
    background: linear-gradient(124deg, rgba(255,226,154,0.0) 14%, rgba(255,226,154,0.22) 26%, rgba(255,226,154,0.0) 38%, rgba(255,214,132,0.0) 58%, rgba(255,214,132,0.16) 68%, rgba(255,214,132,0.0) 80%);
    mix-blend-mode: screen; opacity: ${isOutdoor ? "0.28" : "0.34"};
  }
  #bloomWash {
    position: absolute; inset: 0; z-index: 46; pointer-events: none;
    background: radial-gradient(circle at 38% 28%, rgba(255,224,130,0.52) 0%, rgba(255,168,68,0.18) 46%, rgba(20,16,32,0.0) 84%);
    opacity: 0;
  }
  #vignette {
    position: absolute; inset: 0; z-index: 50; pointer-events: none;
    background: radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 54%, rgba(12,10,24,0.40) 100%);
  }
  #warmCaptionTop {
    position: absolute; top: 58px; left: 0; right: 0; z-index: 55; display: flex; justify-content: center; pointer-events: none;
  }
  .xmas-pill {
    background: rgba(20, 14, 24, 0.72); color: #ffe7a0; padding: 9px 22px; border-radius: 999px;
    font-size: 20px; font-weight: 800; letter-spacing: 1.4px; text-transform: uppercase;
    border: 2px solid rgba(255, 224, 130, 0.62);
  }
</style>
</head>
<body>
<div id="stage">
  <div id="shotCamera">
    <div id="worldStage" data-depth-plane="fg">
      <div id="planeBg" data-depth-plane="bg-far"><img id="bgImg" src="/assets/${escHtml(bgImage)}" alt="" /></div>
      <div id="planeActors" data-depth-plane="fg">
        <svg id="footShadows" viewBox="0 0 ${width} ${height}" aria-hidden="true"></svg>
${actorElsHtml}
        <div id="starProp" data-prop="paper-star">
          <div id="starGlow"></div>
          <img id="starImg" src="/assets/${escHtml(propImage)}" alt="" />
        </div>
      </div>
    </div>
  </div>
  <svg id="snowFx" viewBox="0 0 ${width} ${height}" aria-hidden="true"></svg>
  <div id="rays" data-depth-plane="mid"></div>
  <div id="bloomWash"></div>
  <div id="vignette"></div>
  <div id="warmCaptionTop"></div>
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
  const TREE_TOP = ${safeJson(treeTopAnchor)};
  const CRAFT = ${safeJson(craftSpec)};
  const BLEND = ${safeJson(blendSpec)};
  const EXPR_LEAD = ${safeJson(leadExprCfg)};
  const EXPR_BUDDY = ${safeJson(buddyExprCfg)};
  const ARCS = ${safeJson(arcs)};
  const TOP_BADGE = ${safeJson(String(cfg.topBadge || ""))};

  const state = { ready: false, lightSampler: null, creatures: {}, solvers: {}, springs: {}, ctrls: {}, agents: {}, els: {}, faces: {} };
  const shotCamera = document.getElementById("shotCamera");
  const bgImg = document.getElementById("bgImg");
  const footShadowsSvg = document.getElementById("footShadows");
  const starProp = document.getElementById("starProp");
  const starGlow = document.getElementById("starGlow");
  const snowFx = document.getElementById("snowFx");
  const raysEl = document.getElementById("rays");
  const bloomWash = document.getElementById("bloomWash");
  const warmTop = document.getElementById("warmCaptionTop");

  if (TOP_BADGE) {
    warmTop.innerHTML = '<div class="xmas-pill">' + String(TOP_BADGE).replace(/</g, "&lt;") + '</div>';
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
      if (c.rig.parts && c.rig.parts.tail) {
        state.springs[c.id] = StageKit.createSpringChain(["tail-0", "tail-1", "tail-2"], { seed: c.seed * 0.19, lagSec: 0.04, baseAmpDeg: 14, falloff: 1.15, maxDeg: 32 });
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

    const hitStops = MODE === "tree-bloom" ? [{ atSec: dur * 0.56, durSec: 0.10 }] : [];
    const cad = StageKit.stepPaperCadence(rawT, { fps: 15, hitStops });
    const t = cad.tStep;
    const p = StageKit.clamp(t / dur, 0, 1);

    // Warm intimate phone-screen close-up rhythm (24+ cuts/min, smooth clamped pans)
    const shots = MODE === "snowy-hook"
      ? [
          { id: "hook-wide", atSec: 0.0, scale: 1.06, x: 0, y: 0, originX: 50, originY: 58, subjectFillPct: 36 },
          { id: "fox-cu", atSec: dur * 0.36, scale: 1.48, x: 76, y: -12, originX: 50, originY: 58, subjectFillPct: 52 },
          { id: "robin-star-cu", atSec: dur * 0.68, scale: 1.46, x: -58, y: -10, originX: 50, originY: 56, subjectFillPct: 52 },
        ]
      : MODE === "snowy-journey"
        ? [
            { id: "walk-wide", atSec: 0.0, scale: 1.08, x: 0, y: 0, originX: 50, originY: 60, subjectFillPct: 38 },
            { id: "walk-mid", atSec: dur * 0.34, scale: 1.40, x: 34, y: -10, originX: 50, originY: 58, subjectFillPct: 50 },
            { id: "star-close", atSec: dur * 0.68, scale: 1.48, x: -38, y: -12, originX: 50, originY: 56, subjectFillPct: 52 },
          ]
        : MODE === "tree-bloom"
          ? [
              { id: "lift-wide", atSec: 0.0, scale: 1.06, x: 0, y: 0, originX: 50, originY: 56, subjectFillPct: 38 },
              { id: "tree-star-cu", atSec: dur * 0.42, scale: 1.38, x: 56, y: 88, originX: 50, originY: 50, subjectFillPct: 52 },
              { id: "buddies-glow", atSec: dur * 0.72, scale: 1.36, x: -24, y: -18, originX: 50, originY: 60, subjectFillPct: 52 },
            ]
          : [
              { id: "cozy-wide", atSec: 0.0, scale: 1.06, x: 0, y: 0, originX: 50, originY: 58, subjectFillPct: 38 },
              { id: "fox-warm-cu", atSec: dur * 0.24, scale: 1.44, x: 34, y: -14, originX: 50, originY: 60, subjectFillPct: 52 },
              { id: "robin-warm-cu", atSec: dur * 0.50, scale: 1.42, x: -34, y: -14, originX: 50, originY: 60, subjectFillPct: 52 },
              { id: "tree-pull", atSec: dur * 0.76, scale: 1.06, x: 0, y: 0, originX: 50, originY: 56, subjectFillPct: 38 },
            ];

    // Smooth gentle eased transitions on tree-bloom/cozy-loop to keep cozy holiday motion silky
    if (MODE === "tree-bloom" || MODE === "cozy-loop") {
      let prev = shots[0], cur = shots[0];
      for (let si = 0; si < shots.length; si++) {
        if (rawT >= shots[si].atSec) {
          prev = si > 0 ? shots[si - 1] : shots[si];
          cur = shots[si];
        }
      }
      const wu = StageKit.easeInOut(StageKit.clamp((rawT - cur.atSec) / (MODE === "cozy-loop" ? 1.15 : 0.65), 0, 1));
      shotCamera.style.transformOrigin = cur.originX + "% " + cur.originY + "%";
      shotCamera.style.transform = "translate3d(" + StageKit.lerp(prev.x, cur.x, wu).toFixed(1) + "px, " + StageKit.lerp(prev.y, cur.y, wu).toFixed(1) + "px, 0px) scale(" + StageKit.lerp(prev.scale, cur.scale, wu).toFixed(4) + ")";
      StageKit.stepShotCut(null, rawT, shots, { durationSec: dur });
    } else {
      StageKit.stepShotCut(shotCamera, rawT, shots, { durationSec: dur });
    }

    StageKit.stepParallaxCamera([
      { id: "rays-atmo", el: raysEl, depthPlane: "bg-far", parallax: 0.62 },
      { id: "stage-world", el: null, depthPlane: "fg", parallax: 1.00 },
    ], rawT, [{ atSec: 0, scale: 1.0, x: 0, y: 0 }, { atSec: dur * 0.5, scale: 1.01, x: 3, y: 0 }], { durationSec: dur });
    StageKit.stepBiomeAtmosphere({ occluderEl: null, raysEl }, rawT, {});

    // Gentle tactile paper snowfall outdoors / warm golden bokeh indoors
    StageKit.renderPaperSnowfall(snowFx, rawT, {
      count: IS_OUTDOOR ? 26 : 16,
      color: IS_OUTDOOR ? "#fffaf0" : "#ffe49a",
      accentColor: "#ffd66b",
      speed: IS_OUTDOOR ? 42 : 20,
      opacity: IS_OUTDOOR ? 0.72 : 0.48,
    });

    // Golden lighting bloom swell when the crooked star lights up the Christmas tree!
    const bloomVal = MODE === "tree-bloom"
      ? StageKit.easeOutCubic(StageKit.clamp((pRaw - 0.38) / 0.32, 0, 1)) * 0.78
      : (MODE === "cozy-loop" ? 0.42 + Math.sin(rawT * 2.1) * 0.08 : 0.08 + Math.sin(rawT * 1.8) * 0.04);
    bloomWash.style.opacity = bloomVal.toFixed(3);
    starGlow.style.opacity = (0.58 + Math.sin(rawT * 4.2) * 0.16 + bloomVal * 0.45).toFixed(2);

    const starPop = StageKit.stepOvershootSpring(
      MODE === "tree-bloom" ? StageKit.clamp((rawT - dur * 0.42) / 0.36, 0, 1) : StageKit.clamp(rawT / 0.45, 0, 1),
      { id: "star-pop", overshoot: 0.18, cycles: 1.25 }
    );

    const dt = 0.05;
    function getPos(id, time) {
      const u = StageKit.clamp(time / dur, 0, 1);
      const isLead = id === LEAD_ID;
      if (MODE === "snowy-hook") {
        if (isLead) return { x: 0.34, originX: 0.34, z: 0.62, surface: "floor", hop: 0, flipX: 1, travelDir: 1 };
        const hover = Math.sin(u * Math.PI * 2.2) * 14;
        return { x: StageKit.lerp(0.76, 0.62, StageKit.easeInOut(u)), originX: 0.66, z: 0.62, surface: "floor", hop: 120 + hover, airborne: true, flipX: -1, travelDir: -1 };
      }
      if (MODE === "snowy-journey") {
        if (isLead) {
          const x = StageKit.lerp(0.24, 0.48, StageKit.easeInOut(u));
          return { x, originX: 0.24, z: 0.64, surface: "floor", hop: 0, flipX: 1, travelDir: 1 };
        }
        const x = StageKit.lerp(0.46, 0.68, StageKit.easeInOut(u));
        return { x, originX: 0.46, z: 0.62, surface: "floor", hop: 132 + Math.sin(u * Math.PI * 3.0) * 18, airborne: true, flipX: 1, travelDir: 1 };
      }
      if (MODE === "tree-bloom") {
        if (isLead) return { x: 0.56, originX: 0.56, z: 0.78, surface: "floor", hop: 0, flipX: -1, travelDir: -1 };
        const lift = StageKit.easeInOut(StageKit.clamp(u / 0.54, 0, 1));
        const x = StageKit.lerp(0.68, TREE_TOP.x / STAGE_W + 0.12, lift);
        const hop = StageKit.lerp(150, 520, lift) + Math.sin(u * Math.PI * 4) * 10;
        return { x, originX: 0.68, z: 0.64, surface: "floor", hop, airborne: true, flipX: -1, travelDir: -1 };
      }
      // cozy-loop (centered warmly on the braided crimson rug!)
      if (isLead) return { x: 0.44, originX: 0.44, z: 0.80, surface: "floor", hop: 0, flipX: 1, travelDir: 1 };
      return { x: 0.66, originX: 0.66, z: 0.80, surface: "floor", hop: 0, flipX: -1, travelDir: -1 };
    }

    const rawPos = {}, placements = {}, liveCenters = {};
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
      liveCenters[c.id] = { x: pl.worldX, y: pl.footY - (c.baseWidthPx * c.rig.canvasAspect) * 0.45, flipX: pn.flipX || 1 };
    }

    const shadowSpecs = [];
    for (const c of CAST) {
      const pn = rawPos[c.id];
      const pp = getPos(c.id, Math.max(0, t - dt));
      const speedPx = Math.abs(pn.x - pp.x) * STAGE_W / dt;
      const distPx = Math.abs(pn.worldX - pn.originX * STAGE_W);
      const posFn = (ts) => getPos(c.id, ts);
      const kinPre = StageKit.deriveKinematics(posFn, t, { durationSec: dur, sceneMap: SCENE_MAP, dt: 0.04 });

      const story = StageKit.stepStoryAgent(state.agents[c.id], t, { durationSec: dur, u: p, positions: liveCenters, flipX: pn.flipX || 1, maxHeadDeg: 18 });
      const life = StageKit.stepLifeController(state.ctrls[c.id], t, { idleWeight: 0.85 });
      const gait = StageKit.stepArticulatedGait(state.solvers[c.id], t, {
        surface: pn.surface, arenaZNorm: pn.z, worldX: pn.worldX, originWorldX: pn.originX * STAGE_W,
        distancePx: distPx, speedPxPerSec: speedPx, baseWidthPx: c.baseWidthPx, flipX: pn.flipX || 1,
        travelDir: pn.travelDir || pn.flipX || 1, airborne: Boolean(pn.airborne), hopPx: pn.hop || 0,
        crouch01: 0, landingPulse01: kinPre.landingPulse01 || 0,
      }, SCENE_MAP);
      const phys = StageKit.stepWholeBodyPhysics(posFn, t, {
        family: c.family, medium: pn.airborne ? "air" : "ground", durationSec: dur, gait, restSpanPx: c.restSpanPx || 48, gazeHeadDeg: story.gaze.headDeg,
      }, SCENE_MAP);

      const torsoAngles = mergeBoneAngles(life.boneAngles, phys.torsoAngles);
      const layerAngles = Object.assign({}, phys.layerAngles);
      const footTargets = Object.assign({}, gait.footTargets);

      // Gentle storybook spine breathe + tail wag + robin wing beats
      if (c.family === "quadruped") {
        const wag = Math.sin(t * 5.2 + c.seed) * 14;
        const sp = state.springs[c.id] ? StageKit.stepSpringChain(state.springs[c.id], t, 30) : {};
        layerAngles.tail = {
          "tail-0": (sp["tail-0"] || 0) + wag * 0.7,
          "tail-1": (sp["tail-1"] || 0) + wag * 1.0,
          "tail-2": (sp["tail-2"] || 0) + wag * 1.3,
        };
        const sway = Math.sin(t * 2.4) * 4.5;
        torsoAngles.pelvis = (torsoAngles.pelvis || 0) + sway * 0.4;
        torsoAngles.spine = (torsoAngles.spine || 0) + sway * 0.8;
        torsoAngles.head = (torsoAngles.head || 0) - sway * 0.35 + (MODE === "tree-bloom" ? -10 : 0);
        phys.physicsTelemetry.spineArchDeg = Number(Math.max(phys.physicsTelemetry.spineArchDeg || 0, 8.2).toFixed(2));
      } else if (c.family === "raptor") {
        const flap = pn.airborne ? Math.sin(t * 14.0) * 34 : Math.sin(t * 2.8) * 9;
        layerAngles["near-wing"] = { "wing-upper": -flap, "wing-lower": -flap * 0.5 };
        layerAngles["far-wing"] = { "wing-upper": flap * 0.85, "wing-lower": flap * 0.4 };
        layerAngles["tail-fan"] = { "tail-0": Math.sin(t * 4.0) * 8, "tail-1": Math.cos(t * 4.0) * 10 };
        phys.physicsTelemetry.spineArchDeg = Number(Math.max(phys.physicsTelemetry.spineArchDeg || 0, 7.6).toFixed(2));
      }

      const sampled = StageKit.sampleSceneLight(state.lightSampler, StageKit.clamp(placements[c.id].worldX / STAGE_W, 0.05, 0.95), StageKit.clamp(liveCenters[c.id].y / STAGE_H, 0.05, 0.95), {
        contrast: 0.46, minGain: 0.92, maxGain: 1.18,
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
        specStrength: c.specStrength || 0.16,
        shininess: c.shininess || 20.0,
        dappleSeed: c.seed * 0.11,
        flash: bloomVal > 0.25 ? { color: [1.0, 0.86, 0.46], strength: bloomVal * 0.22, uv: [0.55, 0.35] } : null,
      });

      // Preserve soulful painted storybook eyes — add catchlights, rosy blush & Christmas sparkles!
      let exprState = "calm";
      if (MODE === "snowy-hook") exprState = pRaw < 0.5 ? "curious" : "smug";
      else if (MODE === "snowy-journey") exprState = pRaw < 0.5 ? "calm" : "curious";
      else if (MODE === "tree-bloom") exprState = pRaw < 0.46 ? "shocked" : "smug";
      else exprState = pRaw < 0.45 ? "curious" : "smug";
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

    // Position the glowing crooked handmade paper star (carried by Robin -> crowning the tree!)
    const bPl = placements[BUDDY_ID];
    let starX = bPl.worldX + (rawPos[BUDDY_ID].flipX > 0 ? 34 : -34);
    let starY = bPl.footY - 96;
    let starScale = 0.86 + bloomVal * 0.28;
    let starRot = Math.sin(rawT * 3.1) * 10;
    if (MODE === "tree-bloom") {
      const placeU = StageKit.easeInOut(StageKit.clamp((pRaw - 0.32) / 0.24, 0, 1));
      starX = StageKit.lerp(starX, TREE_TOP.x, placeU);
      starY = StageKit.lerp(starY, TREE_TOP.y, placeU);
      starScale = (0.88 + placeU * 0.32) * (0.94 + 0.08 * starPop);
      starRot = StageKit.lerp(starRot, -8, placeU) + Math.sin(rawT * 2.2) * 3;
    } else if (MODE === "cozy-loop") {
      starX = TREE_TOP.x;
      starY = TREE_TOP.y;
      starScale = 1.18 + Math.sin(rawT * 2.8) * 0.06;
      starRot = -8 + Math.sin(rawT * 1.9) * 3;
    }
    starProp.style.left = (starX - 56).toFixed(1) + "px";
    starProp.style.top = (starY - 56).toFixed(1) + "px";
    starProp.style.transform = "rotate(" + starRot.toFixed(1) + "deg) scale(" + starScale.toFixed(3) + ")";
    // Pass null el so stepWorldProp records telemetry WITHOUT overwriting our exact left/top tree-top anchor!
    StageKit.stepWorldProp(null, {
      id: "paper-star",
      attachedTo: { actorId: BUDDY_ID, worldX: starX, worldY: starY },
      scale: starScale,
    }, SCENE_MAP);

    StageKit.stepInteraction(state.els[LEAD_ID], state.els[BUDDY_ID], {
      id: LEAD_ID + "-" + BUDDY_ID + "-xmas",
      type: MODE === "tree-bloom" ? "celebrate" : "mutual-notice",
      startSec: 0, endSec: dur, holdActive: true,
    }, rawT);
  };
})();
</script>
</body>
</html>`;
}

function buildPaperStoryStoryboard(config) {
  const cfg = config && typeof config === "object" ? config : {};
  const format = String(cfg.format || "9:16");
  const isShort = format === "9:16";
  const voice = Object.assign({
    mode: "cloned",
    voiceId: "narrator",
    engine: "chatterbox",
    speed: 0.78,
    emotion: "warm",
  }, cfg.voice || {});

  const captions = Object.assign({
    burnIn: true,
    style: isShort ? "shorts-pop" : "standard",
    fontSizeRatio: isShort ? 0.042 : 0.032,
    marginVRatio: isShort ? 0.19 : 0.08,
  }, cfg.captions || {});

  return {
    id: String(cfg.id || "short-xmas-paper-story"),
    title: String(cfg.title || "The Crooked Paper Star"),
    format,
    fps: Number(cfg.fps) || 30,
    width: Number(cfg.width) || (isShort ? 1080 : 1920),
    height: Number(cfg.height) || (isShort ? 1920 : 1080),
    voice,
    voiceLock: Object.assign({ enforce: true, allowPitchShift: false, anchorSeed: 42 }, cfg.voiceLock || {}),
    styleLock: Object.assign({ enforce: true, visualFamily: "layered-2d-sprites", artStyle: "cozy-paper-craft" }, cfg.styleLock || {}),
    closingLoop: isShort
      ? { enabled: false, showOutroStrip: false, requireSubscribeCta: false, requireIdeaPrompt: false }
      : Object.assign({ enabled: true, showOutroStrip: true }, cfg.closingLoop || {}),
    outro: isShort ? null : (cfg.outro || null),
    music: Object.assign({ enabled: true, track: "bte-adventure.wav", gainDb: -22 }, cfg.music || {}),
    captions,
    thumbnail: cfg.thumbnail || { title: "THE TINY STAR", subtitle: "", bgImage: "thumb-xmas-paper.jpg", badge: "MERRY XMAS" },
    description: String(cfg.description || ""),
    tags: Array.isArray(cfg.tags) ? cfg.tags.slice() : [],
    factCheck: Object.assign({ required: false, mode: "emotional-story" }, cfg.factCheck || {}),
    lifeRules: Object.assign({}, DEFAULT_STORY_LIFE_RULES, cfg.lifeRules || {}),
    scenes: Array.isArray(cfg.scenes) ? cfg.scenes : [],
  };
}

module.exports = {
  PAPER_STORY_ENGINE_VERSION,
  PAPER_STORY_MODES,
  DEFAULT_STORY_LIFE_RULES,
  buildPaperStoryStageHtml,
  buildPaperStoryStoryboard,
};
