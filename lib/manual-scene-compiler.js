"use strict";

const { loadMotionClip } = require("./motion-skeleton-clip");

const ALLOWED_BACKDROP_MODES = new Set(["map", "image", "biome", "color"]);
const ALLOWED_ROLES = new Set(["protagonist", "rival", "companion", "spotlight", "background"]);
const ALLOWED_MOTION_PROFILES = new Set([
  "walk",
  "hero-showcase",
  "hero-idle",
  "hero-walk",
  "hero-run",
  "hero-idle-run",
  "hero-combat",
  "hero-slash",
  "hero-jump-glide",
  "hero-blink",
  "mech-walk",
  "bug-scurry",
  "quadruped-bound",
  "steward-boss",
  "moth-hover",
  "enemy-patrol-strike",
  "boss-sprite-cycle",
]);
const ALLOWED_WEAPON_STYLES = new Set([
  "none",
  "twin-crescent",
  "seismic-cleave",
  "volt-lance",
  "arc-whip",
]);

function inferWeaponStyle(o, kind, id) {
  const explicit = String(o.weaponStyle || "").toLowerCase().trim();
  if (ALLOWED_WEAPON_STYLES.has(explicit)) return explicit;
  if (kind !== "rig") return "none";
  const key = `${id} ${o.label || ""} ${o.rigRelPath || ""}`.toLowerCase();
  if (key.includes("marcy")) return "twin-crescent";
  if (key.includes("arthur")) return "seismic-cleave";
  if (key.includes("lexi")) return "volt-lance";
  if (key.includes("miller")) return "arc-whip";
  return "none";
}
const ALLOWED_EXPRESSIONS = new Set([
  "calm",
  "curious",
  "alert",
  "determined",
  "angry",
  "shocked",
  "excited",
  "smug",
  "warm",
  "hit",
]);

const MANUAL_SCENE_PRESETS = Object.freeze([
  {
    id: "blank-25d",
    label: "Blank 2.5D Stage",
    description: "Clean gradient stage ready for any custom rigs, backdrops, or props.",
    spec: {
      title: "Blank 2.5D Stage",
      durationSec: 6,
      narration: "A brand new manual stage ready for animation.",
      backdrop: { mode: "color", bgColor: "#0f172a", biomePreset: "forest-floor" },
      cadence: { fps: 15, hitStops: [] },
      camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
      fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
      actors: [],
      props: [],
    },
    blinkImports: [],
  },
  {
    id: "blink-boston-courtyard",
    label: "Blink the End — Boston Courtyard Showdown",
    description: "Arthur, Marcy, and M-09 Moth in the weathered courtyard with Arthur's workbench.",
    spec: {
      title: "Boston Courtyard Showdown",
      durationSec: 7,
      narration: "Arthur and Marcy hold the courtyard while Moth scans the ridge for movement.",
      backdrop: { mode: "image", imageRelPath: "blink/cutscene-intro.jpg", biomePreset: "boston-courtyard" },
      cadence: { fps: 12, hitStops: [{ atSec: 3.4, durSec: 0.12 }] },
      camera: {
        shots: [
          { id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 },
          { id: "push-in", atSec: 3.2, scale: 1.18, x: -30, y: -12 },
        ],
      },
      fx: { snowfall: false, rain: false, speedLines: false, moodWash: "twilight" },
      actors: [
        {
          id: "hero-arthur",
          label: "Arthur (Hull Breacher)",
          kind: "rig",
          rigRelPath: "rigs/hero-arthur-rig.json",
          family: "hero_humanoid_25d",
          role: "protagonist",
          temperament: "heavy",
          scale: 1.05,
          canvasW: 320,
          startX: 0.24,
          endX: 0.36,
          startZ: 0.62,
          endZ: 0.62,
          flipX: 1,
          hopAmp: 12,
          expression: "determined",
          storyGoal: "Guard the courtyard bench and rally Marcy",
        },
        {
          id: "hero-marcy",
          label: "Marcy (Drift Runner)",
          kind: "rig",
          rigRelPath: "rigs/hero-marcy-rig.json",
          family: "hero_humanoid_25d",
          role: "companion",
          temperament: "wired",
          scale: 0.98,
          canvasW: 300,
          startX: 0.72,
          endX: 0.60,
          startZ: 0.60,
          endZ: 0.60,
          flipX: -1,
          hopAmp: 18,
          expression: "alert",
          storyGoal: "Flank the courtyard entrance",
        },
        {
          id: "companion-moth",
          label: "M-09 Moth",
          kind: "rig",
          rigRelPath: "rigs/companion-moth-rig.json",
          family: "steward_gimbal",
          role: "companion",
          temperament: "curious",
          scale: 0.56,
          canvasW: 190,
          startX: 0.48,
          endX: 0.54,
          startZ: 0.30,
          endZ: 0.26,
          flipX: 1,
          hopAmp: 22,
          expression: "curious",
          storyGoal: "Illuminate the path overhead",
        },
      ],
      props: [
        { id: "arthur-bench", srcRelPath: "props/prop-arthur-bench.png", xNorm: 0.16, yNorm: 0.72, widthPx: 140, rotDeg: 0, bobAmp: 0, zIndex: 8 },
      ],
    },
    blinkImports: [
      { assetType: "backdrop", relPath: "cutscene-intro.jpg", createSceneMap: true },
      { assetType: "rig", rigId: "hero-arthur" },
      { assetType: "rig", rigId: "hero-marcy" },
      { assetType: "rig", rigId: "companion-moth" },
      { assetType: "prop", relPath: "props/prop-arthur-bench.png" },
    ],
  },
  {
    id: "blink-steward-boss",
    label: "Blink the End — Steward Monolith Confrontation",
    description: "Marcy faces the weathered brass Steward AI monolith hovering over the archives.",
    spec: {
      title: "Steward Monolith Confrontation",
      durationSec: 7,
      narration: "Beneath the archives, the Steward's brass rings spin awake.",
      backdrop: { mode: "image", imageRelPath: "blink/cutscene-boss.jpg", biomePreset: "archives" },
      cadence: { fps: 12, hitStops: [{ atSec: 2.8, durSec: 0.15 }] },
      camera: {
        shots: [
          { id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 },
          { id: "boss-reveal", atSec: 2.5, scale: 1.24, x: 48, y: -18 },
        ],
      },
      fx: { snowfall: false, rain: false, speedLines: true, moodWash: "ember" },
      actors: [
        {
          id: "hero-marcy",
          label: "Marcy (Drift Runner)",
          kind: "rig",
          rigRelPath: "rigs/hero-marcy-rig.json",
          family: "hero_humanoid_25d",
          role: "protagonist",
          temperament: "wired",
          scale: 1.0,
          canvasW: 310,
          startX: 0.24,
          endX: 0.34,
          startZ: 0.66,
          endZ: 0.66,
          flipX: 1,
          hopAmp: 14,
          expression: "determined",
          storyGoal: "Confront the Steward monolith",
        },
        {
          id: "boss-steward",
          label: "Steward AI Monolith",
          kind: "rig",
          rigRelPath: "rigs/boss-steward-rig.json",
          family: "steward_gimbal",
          role: "rival",
          temperament: "calm",
          scale: 1.15,
          canvasW: 340,
          startX: 0.72,
          endX: 0.68,
          startZ: 0.38,
          endZ: 0.34,
          flipX: -1,
          hopAmp: 16,
          expression: "alert",
          storyGoal: "Monitor and intimidate the intruders",
        },
      ],
      props: [
        { id: "logic-core", srcRelPath: "props/prop-logic-core.png", xNorm: 0.50, yNorm: 0.72, widthPx: 92, rotDeg: 0, bobAmp: 6, zIndex: 9 },
      ],
    },
    blinkImports: [
      { assetType: "backdrop", relPath: "cutscene-boss.jpg", createSceneMap: true },
      { assetType: "rig", rigId: "hero-marcy" },
      { assetType: "rig", rigId: "boss-steward" },
      { assetType: "prop", relPath: "prop-logic-core.png" },
    ],
  },
  {
    id: "blink-paper-diorama",
    label: "Blink the End — Paper-Cut Sprite Arena",
    description: "Four-frame animated Blink heroes and enemies with die-cut cream paper rims.",
    spec: {
      title: "Blink Paper-Cut Sprite Arena",
      durationSec: 6,
      narration: "Die-cut sprites spring to life on the arena floor.",
      backdrop: { mode: "image", imageRelPath: "blink/arena-floor.jpg", biomePreset: "foundry" },
      cadence: { fps: 12, hitStops: [] },
      camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
      fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
      actors: [
        {
          id: "phantom-sprite",
          label: "Glass Phantom",
          kind: "blink-sprite",
          spriteRelPath: "blink/hero-glass-phantom-anim.png",
          frameCount: 4,
          family: "blink_sprite",
          role: "protagonist",
          temperament: "wired",
          scale: 1.0,
          canvasW: 200,
          startX: 0.22,
          endX: 0.30,
          startZ: 0.66,
          endZ: 0.66,
          flipX: 1,
          hopAmp: 12,
          expression: "determined",
        },
        {
          id: "bonk-sprite",
          label: "Bonk Knight",
          kind: "blink-sprite",
          spriteRelPath: "blink/hero-bonk-knight-anim.png",
          frameCount: 4,
          family: "blink_sprite",
          role: "companion",
          temperament: "heavy",
          scale: 1.0,
          canvasW: 200,
          startX: 0.40,
          endX: 0.44,
          startZ: 0.68,
          endZ: 0.68,
          flipX: 1,
          hopAmp: 10,
          expression: "excited",
        },
        {
          id: "brute-sprite",
          label: "Brute",
          kind: "blink-sprite",
          spriteRelPath: "blink/enemy-brute-anim.png",
          frameCount: 4,
          family: "blink_sprite",
          role: "rival",
          temperament: "heavy",
          scale: 1.05,
          canvasW: 210,
          startX: 0.64,
          endX: 0.60,
          startZ: 0.68,
          endZ: 0.68,
          flipX: -1,
          hopAmp: 8,
          expression: "angry",
        },
        {
          id: "subroutine-sprite",
          label: "Boss Subroutine",
          kind: "blink-sprite",
          spriteRelPath: "blink/boss-subroutine-anim.png",
          frameCount: 4,
          family: "blink_sprite",
          role: "rival",
          temperament: "calm",
          scale: 1.15,
          canvasW: 230,
          startX: 0.82,
          endX: 0.78,
          startZ: 0.64,
          endZ: 0.64,
          flipX: -1,
          hopAmp: 14,
          expression: "smug",
        },
      ],
      props: [],
    },
    blinkImports: [
      { assetType: "backdrop", relPath: "arena-floor.jpg", createSceneMap: false },
      { assetType: "animatedSprite", relPath: "hero-glass-phantom-anim.png" },
      { assetType: "animatedSprite", relPath: "hero-bonk-knight-anim.png" },
      { assetType: "animatedSprite", relPath: "enemy-brute-anim.png" },
      { assetType: "animatedSprite", relPath: "boss-subroutine-anim.png" },
    ],
  },
  {
    id: "cute-paper-vs",
    label: "Cute Paper VS Dual-Actor Stage",
    description: "Symmetric showdown layout with punchy comic speed-lines and cut cadence.",
    spec: {
      title: "Cute Paper VS Stage",
      durationSec: 6,
      narration: "Two rivals lock eyes across the clearing.",
      backdrop: { mode: "color", bgColor: "#172036", biomePreset: "forest-floor" },
      cadence: { fps: 12, hitStops: [{ atSec: 2.5, durSec: 0.14 }] },
      camera: {
        shots: [
          { id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 },
          { id: "clash", atSec: 2.5, scale: 1.25, x: 0, y: -16 },
        ],
      },
      fx: { snowfall: false, rain: false, speedLines: true, moodWash: "warm" },
      actors: [],
      props: [],
    },
    blinkImports: [],
  },
  {
    id: "paper-story",
    label: "Cozy Paper-Craft Story Stage",
    description: "Warm snowfall storybook atmosphere with gentle 15fps cardstock cadence.",
    spec: {
      title: "Cozy Paper-Craft Story",
      durationSec: 7,
      narration: "Soft paper snowflakes drift over the warm lantern glow.",
      backdrop: { mode: "color", bgColor: "#14192d", biomePreset: "winter-hearth" },
      cadence: { fps: 15, hitStops: [] },
      camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
      fx: { snowfall: true, rain: false, speedLines: false, moodWash: "warm" },
      actors: [],
      props: [],
    },
    blinkImports: [],
  },
]);

function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function cleanSlug(raw, fallback = "manual-scene") {
  const s = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return s || fallback;
}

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

function cleanRel(raw) {
  const s = String(raw || "").trim().replace(/^\/+/, "").replace(/\\/g, "/");
  if (!s || s.includes("..")) return "";
  return s;
}

function normalizeManualSceneSpec(rawSpec = {}, { defaultFormat = "16:9" } = {}) {
  const s = rawSpec && typeof rawSpec === "object" ? rawSpec : {};
  const format = s.format === "9:16" || s.format === "16:9" ? s.format : defaultFormat === "9:16" ? "9:16" : "16:9";
  const bd = s.backdrop && typeof s.backdrop === "object" ? s.backdrop : {};
  const bdMode = ALLOWED_BACKDROP_MODES.has(bd.mode) ? bd.mode : bd.mapRelPath ? "map" : bd.imageRelPath ? "image" : "color";
  const cad = s.cadence && typeof s.cadence === "object" ? s.cadence : {};
  const cam = s.camera && typeof s.camera === "object" ? s.camera : {};
  const fx = s.fx && typeof s.fx === "object" ? s.fx : {};

  const actors = (Array.isArray(s.actors) ? s.actors : []).map((a, idx) => {
    const o = a && typeof a === "object" ? a : {};
    const kind = o.kind === "blink-sprite" ? "blink-sprite" : o.kind === "cel-sheet" ? "cel-sheet" : "rig";
    const id = cleanSlug(o.id || `actor-${idx + 1}`, `actor-${idx + 1}`);
    const role = ALLOWED_ROLES.has(o.role) ? o.role : idx === 0 ? "protagonist" : "companion";
    const expr = ALLOWED_EXPRESSIONS.has(String(o.expression || "").toLowerCase()) ? String(o.expression).toLowerCase() : "calm";
    return {
      id,
      label: String(o.label || id).slice(0, 80),
      kind,
      rigRelPath: kind === "rig" ? cleanRel(o.rigRelPath) : "",
      spriteRelPath: kind === "blink-sprite" ? cleanRel(o.spriteRelPath) : "",
      celSheetId: kind === "cel-sheet" ? cleanSlug(o.celSheetId || id, id) : "",
      celBaseUrl: kind === "cel-sheet" && o.celBaseUrl ? String(o.celBaseUrl).slice(0, 200) : "",
      celClip: kind === "cel-sheet" && o.celClip ? cleanSlug(o.celClip, "run") : "",
      frameCount: clampNum(o.frameCount, 1, 16, kind === "cel-sheet" ? 12 : 4),
      family: String(o.family || (kind === "blink-sprite" ? "blink_sprite" : kind === "cel-sheet" ? "cel_sheet" : "hero_humanoid_25d")).slice(0, 48),
      role,
      temperament: String(o.temperament || "focused").slice(0, 48),
      scale: Number(clampNum(o.scale, 0.25, 2.5, 1.0).toFixed(3)),
      canvasW: Math.round(clampNum(o.canvasW, 120, 640, kind === "blink-sprite" ? 210 : 310)),
      startX: Number(clampNum(o.startX, 0.05, 0.95, 0.3 + idx * 0.2).toFixed(3)),
      endX: Number(clampNum(o.endX !== undefined ? o.endX : o.startX, 0.05, 0.95, 0.35 + idx * 0.18).toFixed(3)),
      startZ: Number(clampNum(o.startZ, 0.1, 0.95, 0.65).toFixed(3)),
      endZ: Number(clampNum(o.endZ !== undefined ? o.endZ : o.startZ, 0.1, 0.95, 0.65).toFixed(3)),
      flipX: Number(o.flipX) < 0 ? -1 : 1,
      hopAmp: Number(clampNum(o.hopAmp, 0, 120, 10).toFixed(1)),
      expression: expr,
      motionProfile: ALLOWED_MOTION_PROFILES.has(String(o.motionProfile || "").toLowerCase()) ? String(o.motionProfile).toLowerCase() : "walk",
      gaitType: String(o.gaitType || "").slice(0, 32),
      motionClipId: String(o.motionClipId || "").trim().slice(0, 80),
      expressionOverlay: Boolean(o.expressionOverlay),
      weaponStyle: inferWeaponStyle(o, kind, id),
      accentColor: /^#[0-9a-fA-F]{3,8}$/.test(String(o.accentColor || "")) ? String(o.accentColor) : "#38bdf8",
      storyGoal: String(o.storyGoal || "").slice(0, 160),
      storyTemplate: String(o.storyTemplate || "").slice(0, 64),
    };
  });

  const props = (Array.isArray(s.props) ? s.props : [])
    .map((p, idx) => {
      const o = p && typeof p === "object" ? p : {};
      const srcRelPath = cleanRel(o.srcRelPath);
      if (!srcRelPath) return null;
      return {
        id: cleanSlug(o.id || `prop-${idx + 1}`, `prop-${idx + 1}`),
        srcRelPath,
        xNorm: Number(clampNum(o.xNorm, 0.02, 0.98, 0.5).toFixed(3)),
        yNorm: Number(clampNum(o.yNorm, 0.05, 0.98, 0.72).toFixed(3)),
        widthPx: Math.round(clampNum(o.widthPx, 24, 520, 110)),
        rotDeg: Number(clampNum(o.rotDeg, -180, 180, 0).toFixed(1)),
        bobAmp: Number(clampNum(o.bobAmp, 0, 60, 0).toFixed(1)),
        zIndex: Math.round(clampNum(o.zIndex, 1, 40, 8)),
      };
    })
    .filter(Boolean);

  const shots = (Array.isArray(cam.shots) && cam.shots.length ? cam.shots : [{ id: "wide", atSec: 0, scale: 1, x: 0, y: 0 }])
    .map((sh, idx) => ({
      id: cleanSlug(sh.id || `shot-${idx + 1}`, `shot-${idx + 1}`),
      atSec: Number(clampNum(sh.atSec, 0, 600, 0).toFixed(2)),
      scale: Number(clampNum(sh.scale, 0.5, 3.0, 1.0).toFixed(3)),
      x: Math.round(clampNum(sh.x, -800, 800, 0)),
      y: Math.round(clampNum(sh.y, -800, 800, 0)),
    }))
    .sort((a, b) => a.atSec - b.atSec);

  const hitStops = (Array.isArray(cad.hitStops) ? cad.hitStops : [])
    .map((hs) => ({
      atSec: Number(clampNum(hs.atSec, 0, 600, 0).toFixed(2)),
      durSec: Number(clampNum(hs.durSec, 0.02, 1.5, 0.12).toFixed(2)),
    }))
    .sort((a, b) => a.atSec - b.atSec);

  return {
    sceneId: cleanSlug(s.sceneId || s.title || "manual-scene", "manual-scene"),
    title: String(s.title || "Manual Stage").slice(0, 120),
    format,
    durationSec: Number(clampNum(s.durationSec, 1, 120, 6).toFixed(2)),
    narration: String(s.narration || "").slice(0, 1000),
    backdrop: {
      mode: bdMode,
      mapRelPath: cleanRel(bd.mapRelPath),
      imageRelPath: cleanRel(bd.imageRelPath),
      skyRelPath: cleanRel(bd.skyRelPath),
      wallRelPath: cleanRel(bd.wallRelPath),
      floorRelPath: cleanRel(bd.floorRelPath),
      bgColor: /^#[0-9a-fA-F]{3,8}$/.test(String(bd.bgColor || "")) ? String(bd.bgColor) : "#0f172a",
      biomePreset: String(bd.biomePreset || "forest-floor").slice(0, 48),
    },
    cadence: {
      fps: Math.round(clampNum(cad.fps, 6, 30, 15)),
      hitStops,
    },
    camera: { shots },
    fx: {
      snowfall: Boolean(fx.snowfall),
      rain: Boolean(fx.rain),
      speedLines: Boolean(fx.speedLines),
      moodWash: String(fx.moodWash || "none").slice(0, 32),
    },
    actors,
    props,
  };
}

function buildManualSceneHtml(rawSpec, { rigsByRelPath = {}, sceneMap = null, humanPriors = null, motionClips: inputMotionClips = null, debugSkeleton = false } = {}) {
  const spec = normalizeManualSceneSpec(rawSpec);
  const isPortrait = spec.format === "9:16";
  const width = isPortrait ? 720 : 1280;
  const height = isPortrait ? 1280 : 720;
  const title = spec.title;

  const priorCraft = humanPriors && humanPriors.global && humanPriors.global.craft ? humanPriors.global.craft : {};
  const defaultCraft = {
    boilStrength: Number.isFinite(Number(priorCraft.boilStrength)) ? Number(priorCraft.boilStrength) : 0.42,
    boilFps: Number.isFinite(Number(priorCraft.boilFps)) ? Number(priorCraft.boilFps) : 7.5,
    paperRimStrength: Number.isFinite(Number(priorCraft.paperRimStrength)) ? Number(priorCraft.paperRimStrength) : 0.68,
    paperRimColor: [0.99, 0.96, 0.89],
  };

  const resolvedMap = sceneMap || {
    logicalSize: [width, height],
    walkableFloor: {
      yMinNorm: isPortrait ? 0.56 : 0.62,
      yMaxNorm: isPortrait ? 0.72 : 0.84,
      defaultFootYNorm: isPortrait ? 0.66 : 0.76,
      xMinNorm: 0.06,
      xMaxNorm: 0.94,
      perspectiveScaleTop: 0.92,
      perspectiveScaleBottom: 1.06,
    },
    surfaces: {
      floor: {
        yMinNorm: isPortrait ? 0.56 : 0.62,
        yMaxNorm: isPortrait ? 0.72 : 0.84,
        defaultFootYNorm: isPortrait ? 0.66 : 0.76,
        xMinNorm: 0.06,
        xMaxNorm: 0.94,
      },
    },
    captionLane: { yMinNorm: isPortrait ? 0.78 : 0.84, yMaxNorm: 0.96 },
  };

  const bd = spec.backdrop;
  let backdropHtml = "";
  if (bd.mode === "map" && sceneMap && sceneMap.farPlate) {
    const mapDir = bd.mapRelPath.includes("/") ? bd.mapRelPath.slice(0, bd.mapRelPath.lastIndexOf("/")) : "";
    const prefix = mapDir ? `/assets/${mapDir}/` : "/assets/";
    backdropHtml = `<img id="bgImg" src="${escHtml(prefix + sceneMap.farPlate)}" alt="" />`;
  } else if (bd.mode === "image" && bd.imageRelPath) {
    backdropHtml = `<img id="bgImg" src="${escHtml("/assets/" + bd.imageRelPath)}" alt="" />`;
  } else if (bd.mode === "biome") {
    const sky = bd.skyRelPath ? `<img class="biome-sky" src="${escHtml("/assets/" + bd.skyRelPath)}" alt="" />` : "";
    const wall = bd.wallRelPath ? `<img class="biome-wall" src="${escHtml("/assets/" + bd.wallRelPath)}" alt="" />` : "";
    const floor = bd.floorRelPath ? `<img class="biome-floor" src="${escHtml("/assets/" + bd.floorRelPath)}" alt="" />` : "";
    backdropHtml = `<div class="biome-stack">${sky}${wall}${floor}</div>`;
  } else {
    backdropHtml = `<div class="bg-grad"></div>`;
  }

  const occluderHtml =
    bd.mode === "map" && sceneMap && sceneMap.occluderPlate
      ? `<img id="occImg" class="occluder-fg" src="${escHtml(
          (bd.mapRelPath.includes("/") ? `/assets/${bd.mapRelPath.slice(0, bd.mapRelPath.lastIndexOf("/"))}/` : "/assets/") + sceneMap.occluderPlate
        )}" alt="" />`
      : "";

  const propsHtml = spec.props
    .map(
      (p) =>
        `<img id="prop-${escHtml(p.id)}" class="world-prop" data-prop-id="${escHtml(p.id)}" src="${escHtml("/assets/" + p.srcRelPath)}" alt="" style="width:${p.widthPx}px;z-index:${p.zIndex};" />`
    )
    .join("\n      ");

  const actorsHtml = spec.actors
    .map((a) => {
      const rig = a.kind === "rig" ? rigsByRelPath[a.rigRelPath] || null : null;
      const ch = Math.round(a.canvasW * (rig && Number(rig.canvasAspect) ? Number(rig.canvasAspect) : 0.92));
      const baseDir = a.rigRelPath && a.rigRelPath.includes("/") ? `/assets/${a.rigRelPath.slice(0, a.rigRelPath.lastIndexOf("/"))}` : "/assets";
      return `<div id="act-${escHtml(a.id)}" class="actor" data-actor="${escHtml(a.id)}" data-actor-kind="${escHtml(a.kind)}" data-actor-role="${escHtml(a.role)}" data-base-dir="${escHtml(baseDir)}">
        <canvas id="cv-${escHtml(a.id)}" width="${a.canvasW}" height="${ch}"></canvas>
        <svg id="face-${escHtml(a.id)}" class="face-svg" viewBox="0 0 ${a.canvasW} ${ch}" aria-hidden="true"></svg>
      </div>`;
    })
    .join("\n      ");

  const washClass =
    spec.fx.moodWash === "warm"
      ? "wash-warm"
      : spec.fx.moodWash === "ember"
        ? "wash-ember"
        : spec.fx.moodWash === "twilight"
          ? "wash-twilight"
          : "";

  const motionClips = inputMotionClips && typeof inputMotionClips === "object" ? Object.assign({}, inputMotionClips) : {};
  for (const a of spec.actors) {
    if (a.motionClipId && !motionClips[a.motionClipId]) {
      try {
        const loaded = loadMotionClip(a.motionClipId);
        if (loaded) motionClips[a.motionClipId] = loaded;
      } catch (_) {}
    }
  }

  const runtimeCfg = {
    width,
    height,
    durationSec: spec.durationSec,
    cadence: spec.cadence,
    camera: spec.camera,
    fx: spec.fx,
    defaultCraft,
    debugSkeleton: Boolean(debugSkeleton || spec.debugSkeleton),
    sceneMap: resolvedMap,
    actors: spec.actors,
    props: spec.props,
    rigsByRelPath,
    motionClips,
  };

  return `<!DOCTYPE html>
<!-- manual-scene-compiler v1 sceneId=${escHtml(spec.sceneId)} -->
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=${width}, height=${height}, initial-scale=1.0" />
<title>${escHtml(title)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: ${escHtml(bd.bgColor)}; font-family: "Noto Sans", system-ui, sans-serif; }
  #stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
  #shotCamera { position: absolute; inset: 0; width: ${width}px; height: ${height}px; transform-origin: 50% 58%; will-change: transform; }
  #planeBg { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 1; }
  #bgImg { width: 100%; height: 100%; object-fit: cover; display: block; }
  .bg-grad { width: 100%; height: 100%; background: radial-gradient(circle at 50% 25%, #1e293b 0%, ${escHtml(bd.bgColor)} 70%, #050811 100%); }
  .biome-stack { position: relative; width: 100%; height: 100%; overflow: hidden; background: linear-gradient(180deg, #0d1b2a 0%, #16243a 42%, #0c1220 100%); }
  .biome-sky { position: absolute; left: 0; right: 0; top: 0; width: 100%; height: 64%; object-fit: cover; object-position: 50% 42%; opacity: 0.96; filter: brightness(0.90) saturate(0.96); }
  .biome-wall { position: absolute; left: 0; right: 0; top: 14%; height: 52%; width: 100%; object-fit: cover; object-position: 50% 82%; filter: brightness(0.84) contrast(1.06); -webkit-mask-image: linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.85) 16%, #000 28%, #000 100%); mask-image: linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.85) 16%, #000 28%, #000 100%); }
  .biome-floor { position: absolute; left: 0; right: 0; bottom: 0; height: 36%; width: 100%; object-fit: cover; transform: perspective(480px) rotateX(26deg) scale(1.26); transform-origin: 50% 0%; filter: brightness(0.76) contrast(1.05); }
  .biome-stack::after { content: ""; position: absolute; inset: 0; pointer-events: none; background: linear-gradient(180deg, rgba(10,14,26,0.16) 0%, rgba(10,14,26,0.04) 44%, rgba(6,9,16,0.62) 63%, rgba(8,11,20,0.22) 69%, rgba(8,10,18,0.44) 100%); }
  .mood-wash { position: absolute; inset: 0; z-index: 4; pointer-events: none; }
  .wash-warm { background: radial-gradient(circle at 50% 30%, rgba(251,191,36,0.18), rgba(245,158,11,0.04) 55%, rgba(15,23,42,0.35)); }
  .wash-ember { background: radial-gradient(circle at 65% 28%, rgba(249,115,22,0.26), rgba(153,27,27,0.12) 55%, rgba(8,10,18,0.52)); }
  .wash-twilight { background: linear-gradient(180deg, rgba(15,23,42,0.38), rgba(56,189,248,0.08) 55%, rgba(8,12,24,0.45)); }
  #footShadows { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 9; pointer-events: none; }
  #planeActors { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 12; }
  .actor { position: absolute; transform-origin: 50% 82%; will-change: transform, left, top; }
  .actor canvas { width: 100%; height: 100%; display: block; }
  .face-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
  .world-prop { position: absolute; height: auto; pointer-events: none; transform-origin: 50% 85%; }
  .occluder-fg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; z-index: 22; pointer-events: none; }
  #fxCanvas { position: absolute; inset: 0; width: ${width}px; height: ${height}px; z-index: 26; pointer-events: none; }
</style>
</head>
<body>
<div id="stage">
  <div id="shotCamera">
    <div id="planeBg">
      ${backdropHtml}
    </div>
    <div class="mood-wash ${washClass}"></div>
    <canvas id="footShadows" width="${width}" height="${height}"></canvas>
    <div id="planeActors">
      ${propsHtml}
      ${actorsHtml}
    </div>
    ${occluderHtml}
    <canvas id="fxCanvas" width="${width}" height="${height}"></canvas>
  </div>
</div>
<script src="/vendor/stage-kit.js"></script>
<script>
(function () {
  var CFG = ${safeJson(runtimeCfg)};
  var W = CFG.width;
  var H = CFG.height;
  var SK = window.StageKit;
  var fxCv = document.getElementById("fxCanvas");
  var shadowCv = document.getElementById("footShadows");
  var camEl = document.getElementById("shotCamera");
  var rigStates = {};
  var spriteImgs = {};
  var propEls = {};
  var gliderHarnessImg = null;
  var distCache = {};

  function getActorOverride(actorId) {
    var ov = SK && typeof SK.getAnimationOverrides === "function" ? SK.getAnimationOverrides() : window.__ANIMATION_OVERRIDES;
    return ov && ov.actors && ov.actors[actorId] ? ov.actors[actorId] : null;
  }

  function loadImg(url) {
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () { resolve(im); };
      im.onerror = function () { resolve(null); };
      im.src = url;
    });
  }

  window.__init = async function () {
    if (SK && typeof SK.resetStageTelemetry === "function") SK.resetStageTelemetry();
    for (var pi = 0; pi < CFG.props.length; pi++) {
      var pr = CFG.props[pi];
      propEls[pr.id] = document.getElementById("prop-" + pr.id);
    }
    var loads = [
      loadImg("/assets/props/prop-glider-harness.png").then(function (im) {
        gliderHarnessImg = im;
      }),
    ];
    for (var i = 0; i < CFG.actors.length; i++) {
      var a = CFG.actors[i];
      var el = document.getElementById("act-" + a.id);
      var cv = document.getElementById("cv-" + a.id);
      var faceEl = document.getElementById("face-" + a.id);
      if (a.kind === "rig" && CFG.rigsByRelPath[a.rigRelPath]) {
        var rig = CFG.rigsByRelPath[a.rigRelPath];
        var baseDir = el ? el.getAttribute("data-base-dir") || "/assets" : "/assets";
        var creature = SK.createArticulatedCreature(cv, rig, {
          actorId: a.id,
          width: a.canvasW,
          baseDir: baseDir,
        });
        var defaultGait = a.gaitType || (a.motionProfile === "hero-run" ? "biped-run" : a.motionProfile === "hero-walk" ? "biped-walk" : a.motionProfile === "mech-walk" ? "mech-heavy" : a.motionProfile === "bug-scurry" ? "hexapod-tripod" : a.motionProfile === "quadruped-bound" ? "quadruped-bound" : rig.gaitType || "biped-walk");
        var solver = SK.createGaitSolver(rig, {
          actorId: a.id,
          gaitType: defaultGait,
          stridePx: defaultGait === "biped-run" ? 76 : defaultGait === "mech-heavy" ? 68 : defaultGait === "hexapod-tripod" ? 46 : defaultGait === "quadruped-bound" ? 94 : 62,
          liftPx: defaultGait === "biped-run" ? 20 : defaultGait === "mech-heavy" ? 13 : defaultGait === "hexapod-tripod" ? 12 : defaultGait === "quadruped-bound" ? 28 : 11,
          duty: defaultGait === "biped-run" ? 0.46 : defaultGait === "mech-heavy" ? 0.68 : defaultGait === "hexapod-tripod" ? 0.56 : defaultGait === "quadruped-bound" ? 0.48 : 0.62,
        });
        var agent = SK.createStoryAgent({
          actorId: a.id,
          role: a.role,
          goal: a.storyGoal || ("Act in " + CFG.sceneMap.name),
          beats: [{ id: "beat-1", intent: "perform", startU: 0, endU: 1 }],
        });
        rigStates[a.id] = { spec: a, rig: rig, el: el, cv: cv, faceEl: faceEl, creature: creature, solver: solver, agent: agent };
      } else if (a.kind === "cel-sheet" && a.celSheetId) {
        (function (actorSpec, actorCv) {
          var base = actorSpec.celBaseUrl || "/api/cel-sheets/" + encodeURIComponent(actorSpec.celSheetId);
          loads.push(
            fetch(base + "/" + encodeURIComponent(actorSpec.celSheetId) + "-cel12.json")
              .then(function (r) { return r.ok ? r.json() : null; })
              .then(function (meta) {
                if (!meta) return null;
                return loadImg(base + "/" + (meta.image || actorSpec.celSheetId + "-cel12.png")).then(function (img) {
                  spriteImgs[actorSpec.id] = { celMeta: meta, img: img, celActor: SK && SK.createCelActor ? SK.createCelActor({ id: actorSpec.id, meta: meta, img: img, drawH: actorCv ? actorCv.height * 0.92 : actorSpec.canvasW, facing: actorSpec.flipX || 1, clip: actorSpec.celClip || "run", rimColor: actorSpec.rimColor || "", rimAlpha: actorSpec.rimAlpha || 0 }) : null };
                });
              })
              .catch(function () { return null; })
          );
        })(a, cv);
      } else if (a.kind === "blink-sprite" && a.spriteRelPath) {
        (function (actorSpec, actorEl, actorCv) {
          loads.push(
            loadImg("/assets/" + actorSpec.spriteRelPath).then(function (img) {
              spriteImgs[actorSpec.id] = img;
              if (SK && typeof SK.registerSpriteActorForInspector === "function") {
                SK.registerSpriteActorForInspector(actorSpec.id, {
                  family: actorSpec.family || "blink_sprite",
                  width: actorSpec.canvasW,
                  height: actorCv ? actorCv.height : actorSpec.canvasW,
                });
              }
            })
          );
        })(a, el, cv);
      }
    }
    await Promise.all(loads);
    if (SK && typeof SK.awaitStageImages === "function") await SK.awaitStageImages(document);
    window.__seek(0, 0, 0.15);
  };

  function drawBlinkSprite(actor, t, img, ov, dur) {
    var cv = document.getElementById("cv-" + actor.id);
    if (!cv || !img) return { beat: "idle", flash: false, xOff: 0, hop: 0 };
    var ctx = cv.getContext("2d");
    if (!ctx) return { beat: "idle", flash: false, xOff: 0, hop: 0 };
    var cw = cv.width;
    var ch = cv.height;
    ctx.clearRect(0, 0, cw, ch);
    var fc = Math.max(1, Number(actor.frameCount) || 4);
    var fw = Math.floor(img.naturalWidth / fc);
    var fh = img.naturalHeight || 1;
    var timeScale = ov && ov.timing && Number.isFinite(Number(ov.timing.timeScale)) ? Number(ov.timing.timeScale) : 1.0;
    var phaseOff = ov && ov.timing && Number.isFinite(Number(ov.timing.phaseOffsetSec)) ? Number(ov.timing.phaseOffsetSec) : 0;
    var tEff = Math.max(0, t * timeScale + phaseOff);
    var profile = actor.motionProfile || "walk";
    var cyc = dur > 0 ? ((tEff % dur) / dur) : 0;
    var fi = Math.floor(tEff * 6) % fc;
    var extraTiltDeg = 0;
    var extraHop = 0;
    var flash = false;
    var beat = "idle";
    var accent = actor.accentColor || "#f97316";

    if (profile === "enemy-patrol-strike") {
      if (cyc < 0.20) {
        fi = 0; beat = "idle";
      } else if (cyc < 0.50) {
        fi = 1 + (Math.floor(tEff * 5.2) % Math.max(1, Math.min(2, fc - 1)));
        beat = "patrol";
      } else if (cyc < 0.68) {
        fi = Math.min(fc - 1, 2);
        extraTiltDeg = -13;
        beat = "windup";
      } else if (cyc < 0.84) {
        fi = Math.min(fc - 1, 3);
        extraTiltDeg = 10;
        extraHop = Math.sin(((cyc - 0.68) / 0.16) * Math.PI) * 14;
        flash = ((tEff * 20) % 2) < 1;
        beat = "strike";
      } else {
        fi = Math.min(fc - 1, 3);
        extraTiltDeg = 7 + Math.sin(tEff * 18) * 3;
        beat = "stagger";
      }
    } else if (profile === "boss-sprite-cycle") {
      if (cyc < 0.30) {
        fi = 0; beat = "hover";
        extraHop = Math.sin(tEff * 2.8) * 10;
      } else if (cyc < 0.58) {
        fi = Math.min(fc - 1, 1 + (Math.floor(tEff * 4) % 2));
        extraTiltDeg = -9;
        extraHop = 8 + Math.sin(tEff * 6) * 5;
        beat = "charge";
      } else if (cyc < 0.85) {
        fi = Math.min(fc - 1, 3);
        extraTiltDeg = 6 * Math.sin(tEff * 9);
        extraHop = 12;
        flash = ((tEff * 16) % 2) < 0.8;
        beat = "overclock";
      } else {
        fi = Math.min(fc - 1, 2);
        beat = "settle";
        extraHop = Math.sin(tEff * 3.5) * 6;
      }
    } else if (profile === "hero-idle-run") {
      if (cyc < 0.32) { fi = 0; beat = "idle"; }
      else { fi = 1 + (Math.floor(tEff * 7) % Math.max(1, Math.min(2, fc - 1))); beat = "run"; }
    } else if (profile === "hero-showcase" || profile === "hero-combat") {
      if (cyc < 0.25) { fi = 0; beat = "idle"; }
      else if (cyc < 0.55) { fi = 1 + (Math.floor(tEff * 7.5) % Math.max(1, Math.min(2, fc - 1))); beat = "run"; }
      else if (cyc < 0.82) { fi = Math.min(fc - 1, 3); extraTiltDeg = 9; beat = "slash"; flash = ((tEff * 18) % 2) < 0.6; }
      else { fi = Math.min(fc - 1, 2); beat = "blink"; extraHop = 10; }
    }

    var drawH = ch * 0.84;
    var drawW = drawH * (fw / Math.max(1, fh));
    if (drawW > cw * 0.88) {
      drawW = cw * 0.88;
      drawH = drawW * (fh / Math.max(1, fw));
    }
    var squashLim = ov && ov.physics && Number.isFinite(Number(ov.physics.maxSquash)) ? Number(ov.physics.maxSquash) : 0.09;
    var breathe = Math.sin(tEff * 3.1) * (squashLim * 0.5);
    var bobGain = ov && ov.physics && Number.isFinite(Number(ov.physics.bobGain)) ? Number(ov.physics.bobGain) : 1.0;
    var bobOff = ov && ov.physics && Number.isFinite(Number(ov.physics.bobOffsetPx)) ? Number(ov.physics.bobOffsetPx) : 0;
    var bobY = Math.sin(tEff * 3.1) * 5.0 * bobGain + bobOff;
    var sx = (ov && ov.physics && Number.isFinite(Number(ov.physics.bodyScaleX)) ? Number(ov.physics.bodyScaleX) : 1) * (1 - breathe * 0.5);
    var sy = (ov && ov.physics && Number.isFinite(Number(ov.physics.bodyScaleY)) ? Number(ov.physics.bodyScaleY) : 1) * (1 + breathe);
    var pitchGain = ov && ov.physics && Number.isFinite(Number(ov.physics.pitchGain)) ? Number(ov.physics.pitchGain) : 1.0;
    var tiltRad = ((ov && ov.physics && Number.isFinite(Number(ov.physics.pitchOffsetDeg)) ? Number(ov.physics.pitchOffsetDeg) : 0) + extraTiltDeg + Math.sin(tEff * 2.4) * 2.0 * pitchGain) * (Math.PI / 180);

    ctx.save();
    if (beat === "windup" || beat === "charge" || beat === "overclock") {
      var glowCol = beat === "windup" ? "#f97316" : accent;
      var rg = ctx.createRadialGradient(cw * 0.5, ch * 0.52, 8, cw * 0.5, ch * 0.52, cw * 0.44);
      rg.addColorStop(0, glowCol + "66");
      rg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, cw, ch);
    }
    ctx.translate(cw * 0.5, ch * 0.90 + bobY);
    ctx.rotate(tiltRad);
    ctx.scale(sx, sy);
    if (flash) ctx.filter = "brightness(1.75)";
    ctx.shadowColor = beat === "stagger" ? "rgba(239,68,68,0.92)" : "rgba(248,244,232,0.92)";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 3;
    ctx.shadowOffsetY = -2;
    ctx.drawImage(img, fi * fw, 0, fw, fh, -drawW * 0.5, -drawH, drawW, drawH);
    ctx.shadowOffsetX = -3;
    ctx.shadowOffsetY = 2;
    ctx.drawImage(img, fi * fw, 0, fw, fh, -drawW * 0.5, -drawH, drawW, drawH);
    ctx.shadowColor = "transparent";
    ctx.drawImage(img, fi * fw, 0, fw, fh, -drawW * 0.5, -drawH, drawW, drawH);
    ctx.restore();
    return { beat: beat, flash: flash, hop: extraHop };
  }

  function makePosFn(a) {
    return function (tt) {
      var dur = Math.max(0.5, CFG.durationSec || 6);
      var tClamped = Math.max(0, Math.min(dur, Number(tt) || 0));
      var u = Math.max(0, Math.min(1, tClamped / dur));
      var prof = a.motionProfile || "walk";
      var ease = u * u * (3 - 2 * u);
      var x = a.startX + (a.endX - a.startX) * ease;
      var z = a.startZ + (a.endZ - a.startZ) * ease;
      var hop = Math.abs(Math.sin(tClamped * 2.8)) * (Number(a.hopAmp) || 0);
      var flip = a.flipX;
      var beat = "walk";

      if (prof === "hero-idle") {
        x = a.startX;
        z = a.startZ;
        hop = 0;
        beat = "idle";
      } else if (prof === "hero-walk") {
        var spanW = a.endX - a.startX;
        if (Math.abs(spanW) < 0.04) spanW = 0.42 * flip;
        x = a.startX + spanW * u;
        hop = 0; // Biomechanical inverted-pendulum pelvic bob lives in stepArticulatedGait!
        beat = "walk";
      } else if (prof === "hero-run") {
        var spanR = a.endX - a.startX;
        if (Math.abs(spanR) < 0.04) spanR = 0.42 * flip;
        var runU = u;
        x = a.startX + spanR * runU;
        hop = 0; // Zero airborne hijack! Double-freq absorption/push bob comes from biped-run gait.
        beat = "run";
      } else if (prof === "mech-walk") {
        var spanM = a.endX - a.startX;
        if (Math.abs(spanM) < 0.04) spanM = 0.36 * flip;
        x = a.startX + spanM * u;
        hop = 0;
        beat = "mech-walk";
      } else if (prof === "bug-scurry") {
        var spanB = a.endX - a.startX;
        if (Math.abs(spanB) < 0.04) spanB = 0.52 * flip;
        x = a.startX + spanB * u;
        hop = 0;
        beat = "bug-scurry";
      } else if (prof === "quadruped-bound") {
        var spanQ = a.endX - a.startX;
        if (Math.abs(spanQ) < 0.04) spanQ = 0.56 * flip;
        x = a.startX + spanQ * u;
        hop = 0;
        beat = "quadruped-bound";
      } else if (prof === "hero-slash") {
        var cycS = (u * 3) % 1;
        var stepIdx = Math.min(2, Math.floor(u * 3));
        var windup = cycS < 0.28;
        var snap = cycS >= 0.28 && cycS < 0.56;
        var lungeS = windup ? -0.018 * (cycS / 0.28) : (snap ? 0.052 * Math.sin(((cycS - 0.28) / 0.28) * Math.PI * 0.65) : 0.032 * (1 - (cycS - 0.56) / 0.44));
        x = a.startX + (a.endX - a.startX) * 0.35 + lungeS * flip;
        hop = stepIdx === 2 && snap ? Math.sin(((cycS - 0.28) / 0.28) * Math.PI) * 18 : 0;
        beat = windup ? "windup" : "combat";
      } else if (prof === "hero-blink") {
        if (u < 0.24) {
          x = a.startX; hop = 0; beat = "windup";
        } else if (u < 0.40) {
          var bu1 = (u - 0.24) / 0.16;
          var be1 = 1 - Math.pow(1 - bu1, 3);
          x = a.startX + (a.endX - a.startX) * be1;
          hop = Math.sin(bu1 * Math.PI) * 16;
          beat = "blink";
        } else if (u < 0.66) {
          x = a.endX; hop = 0; beat = "settle";
        } else if (u < 0.82) {
          var bu2 = (u - 0.66) / 0.16;
          var be2 = 1 - Math.pow(1 - bu2, 3);
          x = a.endX + (a.startX - a.endX) * be2;
          hop = Math.sin(bu2 * Math.PI) * 14;
          flip = -a.flipX;
          beat = "blink";
        } else {
          x = a.startX; hop = 0; beat = "idle";
        }
      } else if (prof === "hero-showcase") {
        if (u < 0.20) {
          x = a.startX; hop = 0; beat = "idle";
        } else if (u < 0.44) {
          var su = (u - 0.20) / 0.24;
          x = a.startX + (a.endX - a.startX) * su;
          hop = 0; // Keep grounded so biped-run IK plants & drives cleanly (zero mid-run airborne tuck)
          beat = "run";
        } else if (u < 0.62) {
          var ju = (u - 0.44) / 0.18;
          x = a.endX + Math.sin(ju * Math.PI) * 0.07 * flip;
          hop = ju < 0.28 ? Math.sin((ju / 0.28) * Math.PI * 0.5) * 124 : Math.max(0, (1 - (ju - 0.28) / 0.72) * 124);
          beat = ju > 0.24 ? "glide" : "jump";
        } else if (u < 0.82) {
          var cu = (u - 0.62) / 0.20;
          var cSub = (cu * 3) % 1;
          var lunge = cSub < 0.28 ? -0.015 : Math.sin(((cSub - 0.28) / 0.72) * Math.PI) * 0.045;
          x = a.endX + lunge * flip;
          hop = cu > 0.68 ? Math.sin(((cu - 0.68) / 0.32) * Math.PI) * 16 : 0;
          beat = cSub < 0.24 ? "windup" : "combat";
        } else {
          var bu = (u - 0.82) / 0.18;
          x = a.endX + (bu < 0.35 ? (1 - Math.pow(1 - bu / 0.35, 3)) * 0.12 * flip : (1 - (bu - 0.35) / 0.65) * 0.12 * flip);
          hop = bu < 0.35 ? Math.sin((bu / 0.35) * Math.PI) * 16 : 0;
          beat = bu < 0.42 ? "blink" : "settle";
        }
      } else if (prof === "hero-idle-run") {
        if (u < 0.34) {
          x = a.startX; hop = 0; beat = "idle";
        } else {
          var ru = (u - 0.34) / 0.66;
          x = a.startX + (a.endX - a.startX) * Math.sin(ru * Math.PI);
          flip = Math.cos(ru * Math.PI) >= 0 ? a.flipX : -a.flipX;
          hop = 0;
          beat = "run";
        }
      } else if (prof === "hero-combat") {
        var c3 = u * 3;
        var lung3 = Math.sin((c3 % 1) * Math.PI);
        x = a.startX + (a.endX - a.startX) * 0.4 + lung3 * 0.055 * flip;
        hop = c3 > 2.0 ? Math.sin((c3 - 2.0) * Math.PI) * 24 : 0;
        beat = u > 0.82 ? "blink" : "combat";
      } else if (prof === "hero-jump-glide") {
        if (u < 0.18) {
          x = a.startX; hop = 0; beat = "crouch";
        } else if (u < 0.86) {
          var gu = (u - 0.18) / 0.68;
          x = a.startX + (a.endX - a.startX) * gu;
          if (gu < 0.24) {
            var jPhase = gu / 0.24;
            hop = Math.sin(jPhase * Math.PI * 0.5) * 155;
            beat = "jump";
          } else {
            var gPhase = (gu - 0.24) / 0.76;
            hop = Math.max(0, (1 - Math.pow(gPhase, 1.15)) * 155 + Math.sin(gPhase * Math.PI * 3) * 8);
            beat = "glide";
          }
        } else {
          var lu = (u - 0.86) / 0.14;
          x = a.endX;
          hop = 0;
          beat = lu < 0.5 ? "land" : "idle";
        }
      } else if (prof === "steward-boss") {
        x = a.startX + Math.sin(u * Math.PI * 2) * 0.04;
        z = a.startZ + Math.sin(u * Math.PI * 4) * 0.02;
        hop = 16 + Math.sin(tClamped * 2.2) * 18;
        beat = u > 0.55 && u < 0.88 ? "overclock" : "hover";
      } else if (prof === "moth-hover") {
        x = a.startX + (a.endX - a.startX) * Math.sin(u * Math.PI);
        z = a.startZ + Math.sin(u * Math.PI * 2) * 0.04;
        hop = 20 + Math.sin(tClamped * 3.1) * 14;
        beat = u > 0.52 && u < 0.78 ? "scan" : "hover";
      } else if (prof === "enemy-patrol-strike") {
        if (u < 0.20) { x = a.startX; hop = 0; beat = "idle"; }
        else if (u < 0.50) {
          var pu = (u - 0.20) / 0.30;
          x = a.startX + (a.endX - a.startX) * pu;
          hop = Math.abs(Math.sin(tClamped * 5.2)) * 8;
          beat = "patrol";
        } else if (u < 0.68) {
          x = a.endX - 0.02 * flip; hop = 0; beat = "windup";
        } else if (u < 0.84) {
          x = a.endX + 0.05 * flip; hop = 10; beat = "strike";
        } else {
          x = a.endX - 0.01 * flip; hop = 0; beat = "stagger";
        }
      }
      return { x: x, z: z, hop: hop, flipX: flip, beat: beat };
    };
  }

  function getCumulativeDistancePx(actor, posFn, t, dur) {
    var cacheKey = actor.id + ":" + dur.toFixed(2);
    var table = distCache[cacheKey];
    var steps = 120;
    if (!table) {
      table = new Float32Array(steps + 1);
      var prev = posFn(0);
      for (var i = 1; i <= steps; i++) {
        var cur = posFn((i / steps) * dur);
        table[i] = table[i - 1] + Math.abs(cur.x - prev.x) * W;
        prev = cur;
      }
      distCache[cacheKey] = table;
    }
    var u = Math.max(0, Math.min(1, t / Math.max(0.05, dur))) * steps;
    var i0 = Math.floor(u);
    var i1 = Math.min(steps, i0 + 1);
    var frac = u - i0;
    return table[i0] * (1 - frac) + table[i1] * frac;
  }

  function applyRigProfileMotion(actor, rig, t, dur, beat, layerAngles, torsoAngles, isAirborne) {
    var prof = actor.motionProfile || "walk";
    var u = dur > 0 ? ((t % dur) / dur) : 0;
    var outL = Object.assign({}, layerAngles || {});
    var outT = Object.assign({}, torsoAngles || {});
    var extraPitch = 0;
    var extraBob = 0;
    var extraScaleX = 1.0;
    var extraScaleY = 1.0;

    if (rig.family === "steward_gimbal" || prof === "steward-boss" || prof === "moth-hover") {
      var rate = beat === "overclock" ? 2.6 : 1.1;
      var degOuter = (t * 95 * rate) % 360;
      var degInner = -(t * 140 * rate) % 360;
      outL["outer-ring-back"] = { "outer-ring-inner": degOuter, scaleX: 1.0, scaleY: 0.78 + Math.sin(t * 2.2) * 0.08 };
      outL["outer-ring-front"] = { "outer-ring-inner": degOuter, scaleX: 1.0, scaleY: 0.78 + Math.sin(t * 2.2) * 0.08 };
      outL["inner-ring-back"] = { "inner-ring-inner": degInner, scaleX: 0.84 + Math.cos(t * 2.8) * 0.08, scaleY: 1.0 };
      outL["iris"] = { "iris-0": Math.sin(t * 2.5) * 18, "iris-1": Math.cos(t * 3.1) * 10 };
      outT["sphere"] = prof === "moth-hover" ? (4.5 + Math.sin(t * 5.8) * 3.2) : Math.sin(t * 1.8) * 5;
      extraPitch = prof === "moth-hover" ? 6 + Math.sin(t * 4.2) * 3 : Math.sin(t * 1.6) * 2.5;
      return { layerAngles: outL, torsoAngles: outT, extraPitch: extraPitch, extraBob: extraBob, extraScaleX: extraScaleX, extraScaleY: extraScaleY, disableGroundIK: true };
    }

    if (beat === "combat" || (prof === "hero-slash" && beat === "windup")) {
      var c3 = prof === "hero-slash" ? u : ((u - 0.62) / 0.20);
      if (prof === "hero-combat") c3 = u;
      var step3 = Math.max(0, c3 * 3) % 1;
      var isAlt = (Math.floor(Math.max(0, c3 * 3)) % 2) === 1;
      var swingDeg;
      if (step3 < 0.28) {
        swingDeg = isAlt ? 42 + (step3 / 0.28) * 28 : -48 - (step3 / 0.28) * 44;
      } else if (step3 < 0.56) {
        var sp = (step3 - 0.28) / 0.28;
        swingDeg = isAlt ? 70 - sp * 165 : -92 + sp * 170;
      } else {
        var fp = (step3 - 0.56) / 0.44;
        swingDeg = isAlt ? -95 + fp * 72 : 78 - fp * 96;
      }
      outL["near-arm"] = { "arm-upper": swingDeg, "arm-lower": -16 + Math.sin(step3 * Math.PI) * 24 };
      outL["far-arm"] = { "arm-upper": -swingDeg * 0.36, "arm-lower": 14 };
      outL["near-leg"] = { "leg-upper": -16, "leg-lower": 16 };
      outL["far-leg"] = { "leg-upper": 18, "leg-lower": 10 };
      outL["scarf"] = {
        "scarf-0": -14 + Math.sin(t * 10) * 14,
        "scarf-1": -8 + Math.cos(t * 12) * 18,
        "scarf-2": -4 + Math.sin(t * 14) * 22,
      };
      outT["pelvis"] = step3 < 0.28 ? -6 : (step3 < 0.56 ? 9 : 3);
      outT["chest"] = step3 < 0.28 ? -10 : (step3 < 0.56 ? 14 : 4);
      outT["head"] = step3 < 0.28 ? 4 : -5;
      extraPitch = step3 < 0.28 ? -4 : (step3 < 0.56 ? 9 : 2);
      extraScaleX = step3 >= 0.28 && step3 < 0.42 ? 1.04 : 1.0;
      extraScaleY = step3 >= 0.28 && step3 < 0.42 ? 0.96 : 1.0;
      return { layerAngles: outL, torsoAngles: outT, extraPitch: extraPitch, extraBob: extraBob, extraScaleX: extraScaleX, extraScaleY: extraScaleY, disableGroundIK: true };
    } else if (beat === "glide" || beat === "jump" || isAirborne) {
      var airborneSwing = Math.sin(t * 5.2) * 10;
      outL["near-arm"] = { "arm-upper": beat === "glide" ? -118 : -64, "arm-lower": -20 };
      outL["far-arm"] = { "arm-upper": beat === "glide" ? -112 : -52, "arm-lower": -18 };
      outL["near-leg"] = { "leg-upper": -18 + airborneSwing * 0.6, "leg-lower": 28 };
      outL["far-leg"] = { "leg-upper": 16 - airborneSwing * 0.6, "leg-lower": 24 };
      outL["scarf"] = {
        "scarf-0": -20 + Math.sin(t * 9) * 14,
        "scarf-1": -14 + Math.cos(t * 11) * 18,
        "scarf-2": -8 + Math.sin(t * 13) * 22,
      };
      outT["pelvis"] = beat === "glide" ? 4 + Math.sin(t * 3.8) * 3 : -6;
      outT["chest"] = beat === "glide" ? 8 + Math.sin(t * 3.8 - 0.3) * 4 : -8;
      outT["head"] = beat === "glide" ? -6 + Math.sin(t * 2.9) * 3 : 6;
      extraPitch = beat === "glide" ? 10 : -8;
      return { layerAngles: outL, torsoAngles: outT, extraPitch: extraPitch, extraBob: extraBob, extraScaleX: extraScaleX, extraScaleY: extraScaleY, disableGroundIK: true };
    } else if (beat === "crouch" || beat === "land") {
      extraBob = 12;
      extraScaleX = 1.08;
      extraScaleY = 0.90;
      extraPitch = 8;
      outL["near-leg"] = { "leg-upper": -22, "leg-lower": 34 };
      outL["far-leg"] = { "leg-upper": 12, "leg-lower": 24 };
      outL["near-arm"] = { "arm-upper": 22, "arm-lower": -20 };
      outL["far-arm"] = { "arm-upper": -18, "arm-lower": -16 };
      outL["scarf"] = { "scarf-0": -8, "scarf-1": 6, "scarf-2": 10 };
      outT["pelvis"] = 8;
      outT["chest"] = 10;
      outT["head"] = -8;
      return { layerAngles: outL, torsoAngles: outT, extraPitch: extraPitch, extraBob: extraBob, extraScaleX: extraScaleX, extraScaleY: extraScaleY, disableGroundIK: true };
    } else if (beat === "blink" || beat === "windup") {
      var isB = beat === "blink";
      outL["near-arm"] = { "arm-upper": isB ? 34 : -26, "arm-lower": -14 };
      outL["far-arm"] = { "arm-upper": isB ? -28 : 16, "arm-lower": -10 };
      outL["near-leg"] = { "leg-upper": isB ? -24 : -14, "leg-lower": isB ? 20 : 18 };
      outL["far-leg"] = { "leg-upper": isB ? 26 : 16, "leg-lower": isB ? 16 : 12 };
      outL["scarf"] = {
        "scarf-0": isB ? -28 : -10,
        "scarf-1": isB ? -20 : 4,
        "scarf-2": isB ? -14 : 8,
      };
      outT["pelvis"] = isB ? 9 : -5;
      outT["chest"] = isB ? 13 : -7;
      outT["head"] = isB ? -9 : 5;
      extraPitch = isB ? 16 : -6;
      extraScaleX = isB ? 1.12 : 0.96;
      extraScaleY = isB ? 0.90 : 1.04;
      return { layerAngles: outL, torsoAngles: outT, extraPitch: extraPitch, extraBob: extraBob, extraScaleX: extraScaleX, extraScaleY: extraScaleY, disableGroundIK: true };
    } else if (beat === "run") {
      // Biomechanical sprint: forward lean + counter-pitched stabilized head + bent-elbow pump
      var runFreq = 9.55;
      var armWave = Math.sin(t * runFreq);
      var nearFwd01 = Math.max(0, Math.min(1, (armWave + 1) * 0.5));
      var farFwd01 = Math.max(0, Math.min(1, (-armWave + 1) * 0.5));
      outL["near-arm"] = {
        "arm-upper": -8 - armWave * 44,
        "arm-lower": -18 + (-52 - -18) * nearFwd01,
      };
      outL["far-arm"] = {
        "arm-upper": -8 + armWave * 44,
        "arm-lower": -18 + (-52 - -18) * farFwd01,
      };
      outL["scarf"] = {
        "scarf-0": -20 + Math.sin(t * 11.5) * 11,
        "scarf-1": -14 + Math.cos(t * 12.5) * 15,
        "scarf-2": -9 + Math.sin(t * 13.5) * 19,
      };
      outT["pelvis"] = Math.sin(t * runFreq) * 3.8;
      outT["chest"] = 4.2 + Math.sin(t * runFreq - 0.35) * 4.5;
      outT["head"] = -4.2 - Math.cos(t * runFreq * 2) * 1.4 + Math.sin(t * runFreq - 0.75) * 1.8;
      extraPitch = 0; // gait solver supplies the sleek forward sprint lean without double-stacking!
      return { layerAngles: outL, torsoAngles: outT, extraPitch: extraPitch, extraBob: extraBob, extraScaleX: extraScaleX, extraScaleY: extraScaleY, disableGroundIK: false };
    } else if (beat === "walk" && rig.family === "hero_humanoid_25d") {
      // Inverted-pendulum relaxed human walk
      var wFreq = 6.03;
      var wArm = Math.sin(t * wFreq);
      outL["near-arm"] = {
        "arm-upper": -wArm * 22,
        "arm-lower": -12 - Math.max(0, wArm) * 14,
      };
      outL["far-arm"] = {
        "arm-upper": wArm * 22,
        "arm-lower": -12 - Math.max(0, -wArm) * 14,
      };
      outL["scarf"] = {
        "scarf-0": -10 + Math.sin(t * 6.5) * 9,
        "scarf-1": -6 + Math.cos(t * 7.2) * 11,
        "scarf-2": -3 + Math.sin(t * 7.8) * 13,
      };
      outT["pelvis"] = Math.sin(t * wFreq) * 2.0;
      outT["chest"] = 1.2 + Math.sin(t * wFreq - 0.25) * 3.2;
      outT["head"] = -1.5 - Math.sin(t * wFreq * 2) * 0.8;
      return { layerAngles: outL, torsoAngles: outT, extraPitch: 0, extraBob: 0, extraScaleX: 1, extraScaleY: 1, disableGroundIK: false };
    } else if (beat === "mech-walk") {
      // Hydraulic servo robot walk: level stabilized head, mechanical piston arms, impact settle
      var mFreq = 4.52;
      var mWave = Math.sin(t * mFreq);
      var mServo = Math.tanh(mWave * 1.9);
      outL["near-arm"] = { "arm-upper": -6 - mServo * 18, "arm-lower": -32 + Math.abs(mServo) * 8 };
      outL["far-arm"] = { "arm-upper": -6 + mServo * 18, "arm-lower": -32 + Math.abs(mServo) * 8 };
      outL["scarf"] = { "scarf-0": -8 + mServo * 6, "scarf-1": -5 + Math.cos(t * mFreq) * 6, "scarf-2": -2 + Math.sin(t * mFreq) * 6 };
      outT["pelvis"] = mServo * 1.4;
      outT["chest"] = 1.8 + Math.abs(Math.sin(t * mFreq)) * 1.6;
      outT["head"] = -3.2;
      return { layerAngles: outL, torsoAngles: outT, extraPitch: 0, extraBob: 0, extraScaleX: 1, extraScaleY: 1, disableGroundIK: false };
    } else if (beat === "bug-scurry" || rig.family === "hexapod") {
      // Flat low-bob hexapod tripod scurry with lively antennae sensing
      var bFreq = 15.0;
      outT["thorax"] = Math.sin(t * bFreq) * 1.4;
      outT["mesothorax"] = Math.sin(t * bFreq - 0.45) * 2.6;
      outT["abdomen"] = Math.sin(t * bFreq - 0.9) * 4.2;
      outT["head"] = Math.cos(t * 7.5) * 3.8;
      outT["antenna-l"] = Math.sin(t * 14.0) * 16 + Math.cos(t * 22.0) * 6;
      outT["antenna-r"] = -Math.sin(t * 14.0 + 0.8) * 14 + Math.sin(t * 20.0) * 5;
      return { layerAngles: outL, torsoAngles: outT, extraPitch: 0, extraBob: 0, extraScaleX: 1, extraScaleY: 1, disableGroundIK: false };
    } else if (beat === "quadruped-bound" || rig.family === "quadruped") {
      // Asymmetric quadruped gallop with traveling spinal flexion wave
      var qFreq = 10.3;
      var qFlex = Math.sin(t * qFreq - 0.55) * 13.0;
      outT["mid-spine"] = qFlex * 0.55;
      outT["chest"] = qFlex * 0.45 - Math.cos(t * qFreq) * 3.0;
      outT["lumbar"] = -qFlex * 0.65;
      outT["pelvis"] = -qFlex * 0.55;
      outT["neck"] = -Math.cos(t * qFreq - 0.3) * 5.2;
      outT["head"] = -4.2 - Math.cos(t * qFreq - 0.6) * 4.5;
      return { layerAngles: outL, torsoAngles: outT, extraPitch: 0, extraBob: 0, extraScaleX: 1, extraScaleY: 1, disableGroundIK: false };
    } else {
      // Idle / settle: upright natural standing breath with living spine micro-articulation (no IK half-squat!)
      var breath = Math.sin(t * 2.6);
      outL["near-arm"] = { "arm-upper": -14 + breath * 3.5, "arm-lower": -16 };
      outL["far-arm"] = { "arm-upper": 8 - breath * 3.0, "arm-lower": -10 };
      outL["near-leg"] = { "leg-upper": 2 + breath * 0.6, "leg-lower": 0 };
      outL["far-leg"] = { "leg-upper": -3 - breath * 0.6, "leg-lower": 0 };
      outL["scarf"] = {
        "scarf-0": -6 + Math.sin(t * 3.4) * 8,
        "scarf-1": -4 + Math.cos(t * 3.9) * 10,
        "scarf-2": -2 + Math.sin(t * 4.4) * 12,
      };
      outT["pelvis"] = Math.sin(t * 2.6) * 2.4;
      outT["chest"] = Math.sin(t * 2.6 - 0.35) * 4.0;
      outT["head"] = Math.sin(t * 1.9 + 0.4) * 5.2;
      extraBob = breath * 2.2;
      extraScaleX = 1 - breath * 0.015;
      extraScaleY = 1 + breath * 0.025;
      return { layerAngles: outL, torsoAngles: outT, extraPitch: Math.sin(t * 2.6) * 1.6, extraBob: extraBob, extraScaleX: extraScaleX, extraScaleY: extraScaleY, disableGroundIK: true };
    }
  }

  function drawBlinkHeldWeapon(c, ev, t, dur) {
    var style = ev.actor.weaponStyle || "none";
    if (!style || style === "none") return;
    var sc = Math.max(0.75, (ev.actor.scale || 1.0) * 1.15);
    var edgeCol = ev.actor.accentColor || "#38bdf8";
    var ink = "#0b111c";
    var lw = Math.max(1.2, 1.5 * sc);
    if (ev.beat === "glide") {
      // Both hands grip the glider harness overhead — keep the blade sheathed during glide!
      return;
    }
    var sProg = 0;
    var ang = -0.35 + Math.sin(t * 2.8) * 0.05;
    if (ev.beat === "combat" || ev.beat === "slash") {
      var u = dur > 0 ? ((t % dur) / dur) : 0;
      var c3 = ev.actor.motionProfile === "hero-slash" ? u : ((u - 0.62) / 0.20);
      if (ev.actor.motionProfile === "hero-combat") c3 = u;
      sProg = Math.max(0, c3 * 3) % 1;
      ang = -1.1 + sProg * 2.2;
    } else if (ev.beat === "windup") {
      ang = -1.25;
    } else if (ev.beat === "blink") {
      ang = 0.18;
    } else if (ev.beat === "jump") {
      ang = -0.75;
    } else if (Number.isFinite(ev.armDeg)) {
      ang = -0.38 + (ev.armDeg + 14) * 0.012;
    }
    var hx = Number.isFinite(ev.handX) ? ev.handX : (ev.x + ev.flipX * 26 * sc);
    var hy = Number.isFinite(ev.handY) ? ev.handY : (ev.y + 4 * sc);
    c.save();
    c.translate(hx, hy);
    c.scale(ev.flipX >= 0 ? 1 : -1, 1);
    c.rotate(ang);
    c.lineJoin = "round";
    c.lineCap = "round";
    if (style === "seismic-cleave") {
      var sL = 36 * sc;
      c.strokeStyle = ink; c.lineWidth = 4.6 * sc;
      c.beginPath(); c.moveTo(-5 * sc, 0); c.lineTo(sL, 0); c.stroke();
      c.strokeStyle = "#475569"; c.lineWidth = 2.6 * sc;
      c.beginPath(); c.moveTo(-5 * sc, 0); c.lineTo(sL, 0); c.stroke();
      c.fillStyle = "#334155"; c.strokeStyle = ink; c.lineWidth = lw;
      c.fillRect(sL - 4 * sc, -10 * sc, 13 * sc, 20 * sc);
      c.strokeRect(sL - 4 * sc, -10 * sc, 13 * sc, 20 * sc);
      c.fillStyle = edgeCol;
      c.fillRect(sL + 5.5 * sc, -8.5 * sc, 3.2 * sc, 17 * sc);
    } else if (style === "volt-lance") {
      var lL = 42 * sc;
      c.strokeStyle = ink; c.lineWidth = 4.2 * sc;
      c.beginPath(); c.moveTo(-7 * sc, 0); c.lineTo(lL - 8 * sc, 0); c.stroke();
      c.strokeStyle = "#cbd5e1"; c.lineWidth = 2.2 * sc;
      c.beginPath(); c.moveTo(-7 * sc, 0); c.lineTo(lL - 8 * sc, 0); c.stroke();
      c.fillStyle = edgeCol; c.strokeStyle = ink; c.lineWidth = lw;
      c.beginPath();
      c.moveTo(lL + 11 * sc, 0);
      c.lineTo(lL - 10 * sc, -5.2 * sc);
      c.lineTo(lL - 6 * sc, 0);
      c.lineTo(lL - 10 * sc, 5.2 * sc);
      c.closePath();
      c.fill(); c.stroke();
    } else if (style === "arc-whip") {
      var aL = 36 * sc;
      c.strokeStyle = ink; c.lineWidth = 4.0 * sc;
      c.beginPath(); c.moveTo(-6 * sc, 0); c.lineTo(aL, 0); c.stroke();
      c.strokeStyle = "#d97706"; c.lineWidth = 2.2 * sc;
      c.beginPath(); c.moveTo(-6 * sc, 0); c.lineTo(aL, 0); c.stroke();
      c.strokeStyle = edgeCol; c.lineWidth = 2.3 * sc;
      c.beginPath(); c.arc(aL + 6 * sc, 0, 6.2 * sc, 0, Math.PI * 2); c.stroke();
      c.fillStyle = "#fef9c3";
      c.beginPath(); c.arc(aL + 6 * sc, 0, 2.2 * sc, 0, Math.PI * 2); c.fill();
    } else {
      // Marcy: sleek twin-crescent phase katana
      var bL = 38 * sc;
      c.strokeStyle = ink; c.lineWidth = 3.8 * sc;
      c.beginPath(); c.moveTo(-8 * sc, 0); c.lineTo(3 * sc, 0); c.stroke();
      c.fillStyle = "#64748b"; c.strokeStyle = ink; c.lineWidth = lw;
      c.fillRect(1 * sc, -6 * sc, 3.6 * sc, 12 * sc);
      c.strokeRect(1 * sc, -6 * sc, 3.6 * sc, 12 * sc);
      c.fillStyle = "#e2e8f0"; c.strokeStyle = ink; c.lineWidth = lw;
      c.beginPath();
      c.moveTo(4.6 * sc, -3.4 * sc);
      c.lineTo(bL * 0.82, -2.0 * sc);
      c.lineTo(bL + 5.5 * sc, 0);
      c.lineTo(bL * 0.82, 3.2 * sc);
      c.lineTo(4.6 * sc, 3.2 * sc);
      c.closePath();
      c.fill(); c.stroke();
      c.strokeStyle = edgeCol; c.lineWidth = 1.9 * sc;
      c.beginPath();
      c.moveTo(6 * sc, -2.0 * sc);
      c.lineTo(bL * 0.84, -1.0 * sc);
      c.lineTo(bL + 5 * sc, 0);
      c.stroke();
    }
    c.restore();
  }

  window.__seek = function (sec, prog, amp) {
    var dur = Math.max(0.5, Number(window.__DURATION__) || CFG.durationSec || 6);
    var rawT = Math.max(0, Math.min(dur, Number(sec) || 0));
    var cad = SK.stepPaperCadence(rawT, {
      fps: (CFG.cadence && CFG.cadence.fps) || 15,
      hitStops: (CFG.cadence && CFG.cadence.hitStops) || [],
    });
    var t = (cad && Number.isFinite(cad.tStep)) ? cad.tStep : rawT;
    var u = dur > 0 ? Math.max(0, Math.min(1, t / dur)) : 0;

    if (camEl) {
      SK.stepShotCut(camEl, rawT, (CFG.camera && CFG.camera.shots) || [{ id: "wide", atSec: 0, scale: 1 }], {
        durationSec: dur,
        cutSettle: true,
      });
    }

    var shadowActors = [];
    var fxEvents = [];
    for (var i = 0; i < CFG.actors.length; i++) {
      var a = CFG.actors[i];
      var el = document.getElementById("act-" + a.id);
      if (!el) continue;
      var ov = getActorOverride(a.id);
      var posFn = makePosFn(a);
      var p = posFn(t);
      if (ov && Array.isArray(ov.keyframes) && ov.keyframes.length && SK.evalOverrideKeyframes) {
        var kf = SK.evalOverrideKeyframes(ov.keyframes, rawT);
        if (kf) {
          if (kf.x !== undefined) p.x = kf.x;
          if (kf.z !== undefined) p.z = kf.z;
          if (kf.hop !== undefined) p.hop = kf.hop;
          if (kf.flipX !== undefined) p.flipX = kf.flipX;
        }
      }

      if (a.kind === "rig" && rigStates[a.id]) {
        var rs = rigStates[a.id];
        var cvH = rs.cv ? rs.cv.height : a.canvasW;
        var dtSample = 0.02;
        var pPrev = posFn(Math.max(0, t - dtSample));
        var pNext = posFn(Math.min(dur, t + dtSample));
        var dtSpan = Math.max(1e-3, Math.min(dur, t + dtSample) - Math.max(0, t - dtSample));
        var vxPx = ((pNext.x - pPrev.x) / dtSpan) * W;
        var speedPx = Math.abs(vxPx);
        var travelDir = speedPx > 4 ? (vxPx >= 0 ? 1 : -1) : p.flipX;
        var distPx = getCumulativeDistancePx(a, posFn, t, dur);
        var isAirborne = p.hop > 6;
        var activeGaitType = a.gaitType || (p.beat === "run" ? "biped-run" : p.beat === "mech-walk" ? "mech-heavy" : p.beat === "bug-scurry" ? "hexapod-tripod" : p.beat === "quadruped-bound" ? "quadruped-bound" : (rs.rig.family === "hero_humanoid_25d" ? "biped-walk" : rs.rig.gaitType || "biped-walk"));
        if (rs.solver && rs.solver.gaitType !== activeGaitType) {
          rs.solver.gaitType = activeGaitType;
        }
        var gait = SK.stepArticulatedGait(
          rs.solver,
          t,
          {
            actorId: a.id,
            worldX: p.x * W,
            speedPxPerSec: speedPx,
            distancePx: distPx,
            travelDir: travelDir,
            flipX: p.flipX,
            hopPx: p.hop,
            airborne: isAirborne,
          },
          CFG.sceneMap
        );
        var phys = SK.stepWholeBodyPhysics(posFn, t, {
          actorId: a.id,
          family: a.family,
          durationSec: dur,
          gait: gait,
        }, CFG.sceneMap);
        var profMotion = applyRigProfileMotion(a, rs.rig, t, dur, p.beat, phys.layerAngles, phys.torsoAngles, isAirborne);
        var activeClip = a.motionClipId && CFG.motionClips ? CFG.motionClips[a.motionClipId] : null;
        var clipPose = null;
        var effFootTargets = gait && gait.footTargets ? Object.assign({}, gait.footTargets) : {};
        if (activeClip && typeof SK.stepMotionClip === "function") {
          var ovTimeScale = ov && ov.timing && Number.isFinite(Number(ov.timing.timeScale)) ? Number(ov.timing.timeScale) : 1.0;
          var ovPhaseOff = ov && ov.timing && Number.isFinite(Number(ov.timing.phaseOffsetSec)) ? Number(ov.timing.phaseOffsetSec) : 0.0;
          var ovBobGain = ov && ov.physics && Number.isFinite(Number(ov.physics.bobGain)) ? Number(ov.physics.bobGain) : 1.0;
          clipPose = SK.stepMotionClip(rs.creature, activeClip, t, {
            bodyHeightPx: cvH,
            vx: vxPx,
            vy: 0,
            worldX: p.x * W,
            worldY: p.z * H,
            speed: ovTimeScale,
            phaseOffsetSec: ovPhaseOff,
            bobGain: ovBobGain,
            medium: activeClip.airborne ? "air" : (rs.rig.medium || "ground"),
          });
          phys.torsoAngles = clipPose.torsoAngles;
          phys.layerAngles = clipPose.layerAngles;
          phys.bodyScaleX = clipPose.bodyScaleX;
          phys.bodyScaleY = clipPose.bodyScaleY;
          phys.physicsTelemetry = clipPose.physics;
          effFootTargets = {};
        } else {
          phys.torsoAngles = profMotion.torsoAngles;
          phys.layerAngles = profMotion.layerAngles;
          if (rs.rig.family === "hero_humanoid_25d") {
            delete effFootTargets["far-arm"];
            delete effFootTargets["near-arm"];
            if (profMotion.disableGroundIK) {
              effFootTargets = {};
            }
          } else if (rs.rig.family === "steward_gimbal") {
            effFootTargets = {};
          }
        }
        var pl = SK.placeOnStage(el, null, {
          actorId: a.id,
          arenaXNorm: p.x,
          arenaZNorm: p.z,
          hopPx: activeClip ? (clipPose && clipPose.airborne ? Math.max(p.hop, 28) : 0) : p.hop,
          flipX: p.flipX,
          baseWidthPx: a.canvasW,
          aspect: cvH / Math.max(1, a.canvasW),
          scaleMult: a.scale,
          padNormX: 0,
          padNormY: 0,
          footBaselineY: (rs.rig && Number(rs.rig.footBaselineNorm)) || 0.85,
          sec: rawT,
        }, CFG.sceneMap);
        if (!activeClip) {
          phys.bodyScaleX = (phys.bodyScaleX || 1.0) * (profMotion.extraScaleX || 1.0);
          phys.bodyScaleY = (phys.bodyScaleY || 1.0) * (profMotion.extraScaleY || 1.0);
        }
        var totalPitchDeg = activeClip ? clipPose.pitchDeg : ((phys.torsoPitchDeg || 0) + profMotion.extraPitch);
        var totalBobPx = activeClip ? clipPose.bobPx : ((phys.torsoBobPx || 0) + profMotion.extraBob);
        if (!activeClip && rs.rig.family === "hero_humanoid_25d" && !profMotion.disableGroundIK) {
          totalPitchDeg = Math.max(-5, Math.min(8, totalPitchDeg));
        }
        SK.stepArticulatedCreature(rs.creature, t, {
          torsoPitchDeg: totalPitchDeg,
          torsoBobPx: totalBobPx,
          bodyScaleX: phys.bodyScaleX,
          bodyScaleY: phys.bodyScaleY,
          torsoAngles: phys.torsoAngles,
          layerAngles: phys.layerAngles,
          footTargets: effFootTargets,
          clipContacts: clipPose ? clipPose.clipContacts : null,
          physics: phys.physicsTelemetry,
          placement: pl,
          craft: CFG.defaultCraft,
          blending: { satMult: 1.0, liftBlacks: 0.03, hazeAmount: 0.04, socketFadeStrength: rs.rig.source === "blink-the-end" ? 0.12 : 0.9 },
        });
        if (window.location.search.indexOf("debugSkeleton=1") >= 0 || CFG.debugSkeleton === true) {
          SK.renderSkeletonOverlay(camEl, rs.creature.lastSkeleton, clipPose ? clipPose.sample : null, {
            width: W,
            height: H,
            flipX: p.flipX,
            liveLabel: a.id,
            refLabel: a.motionClipId || "ref",
          });
        }
        // Suppress SVG expression dots on ALL painted anatomy rigs unless explicitly opted in
        var hasPaintedFace = Boolean(rs.rig.anatomy || rs.rig.source === "blink-the-end" || rs.rig.paintedEyes !== false);
        if (a.expressionOverlay === true && !hasPaintedFace) {
          SK.stepExpression(rs.faceEl, rs.creature, t, {
            actorId: a.id,
            state: a.expression || "calm",
            paintedEyes: true,
          });
        } else if (rs.faceEl) {
          rs.faceEl.innerHTML = "";
        }
        if (rs.agent) {
          SK.stepStoryAgent(rs.agent, u, { actorId: a.id });
        }
        var cxA = pl ? pl.leftPx + pl.canvasW * 0.5 : p.x * W;
        var cyA = pl ? pl.topPx + pl.canvasH * 0.48 : p.z * H - p.hop;
        var floorYA = pl && Number.isFinite(pl.floorY) ? pl.floorY : p.z * H;
        var armTip = rs.creature && rs.creature.lastLimbTips && rs.creature.lastLimbTips["near-arm"]
          ? rs.creature.lastLimbTips["near-arm"]
          : null;
        var armDeg = (profMotion.layerAngles && profMotion.layerAngles["near-arm"] && Number.isFinite(profMotion.layerAngles["near-arm"]["arm-upper"]))
          ? profMotion.layerAngles["near-arm"]["arm-upper"]
          : -14;
        var handX = armTip && Number.isFinite(armTip.worldX) ? armTip.worldX : (cxA + 16 * p.flipX);
        var handY = armTip && Number.isFinite(armTip.worldY) ? armTip.worldY : (cyA + 20);
        fxEvents.push({ actor: a, beat: p.beat, x: cxA, y: cyA, handX: handX, handY: handY, armDeg: armDeg, tipAngDeg: armTip ? armTip.angleDeg : null, flipX: p.flipX, footY: floorYA, hopPx: p.hop, isRig: true });
        shadowActors.push({
          worldX: cxA,
          footY: floorYA,
          widthPx: a.canvasW * 0.5 * a.scale,
          hopPx: p.hop,
        });
      } else if (a.kind === "blink-sprite") {
        var img = spriteImgs[a.id];
        var spInfo = drawBlinkSprite(a, t, img, ov, dur);
        var cvEl = document.getElementById("cv-" + a.id);
        var bCvH = cvEl ? cvEl.height : a.canvasW;
        var bTimeScale = ov && ov.timing && Number.isFinite(Number(ov.timing.timeScale)) ? Number(ov.timing.timeScale) : 1.0;
        var bPhaseOff = ov && ov.timing && Number.isFinite(Number(ov.timing.phaseOffsetSec)) ? Number(ov.timing.phaseOffsetSec) : 0;
        var bBobGain = ov && ov.physics && Number.isFinite(Number(ov.physics.bobGain)) ? Number(ov.physics.bobGain) : 1.0;
        var bHop = Math.max(0, Math.abs(Math.sin(Math.max(0, t * bTimeScale + bPhaseOff) * 2.8)) * (Number(a.hopAmp) || 0) * bBobGain + (spInfo && spInfo.hop ? spInfo.hop : 0));
        var bPl = SK.placeOnStage(el, null, {
          actorId: a.id,
          arenaXNorm: p.x,
          arenaZNorm: p.z,
          hopPx: ov && Array.isArray(ov.keyframes) && ov.keyframes.length ? p.hop : bHop,
          flipX: p.flipX,
          baseWidthPx: a.canvasW,
          aspect: bCvH / Math.max(1, a.canvasW),
          scaleMult: a.scale,
          sec: rawT,
        }, CFG.sceneMap);
        var bCx = bPl ? bPl.leftPx + bPl.canvasW * 0.5 : p.x * W;
        var bCy = bPl ? bPl.topPx + bPl.canvasH * 0.52 : p.z * H - bHop;
        if (spInfo && (spInfo.beat === "windup" || spInfo.beat === "strike" || spInfo.beat === "slash" || spInfo.beat === "blink" || spInfo.beat === "overclock")) {
          fxEvents.push({ actor: a, beat: spInfo.beat, x: bCx, y: bCy, flipX: p.flipX, footY: bPl ? bPl.topPx + bPl.canvasH * 0.9 : p.z * H });
        }
        shadowActors.push({
          worldX: bCx,
          footY: bPl ? bPl.topPx + bPl.canvasH * 0.9 : p.z * H,
          widthPx: a.canvasW * 0.48 * a.scale,
          hopPx: bHop,
        });
      } else if (a.kind === "cel-sheet") {
        var celRec = spriteImgs[a.id];
        var celCv = document.getElementById("cv-" + a.id);
        var celH = celCv ? celCv.height : a.canvasW;
        if (celCv && celRec && celRec.celActor && SK && SK.stepCelActor) {
          var celCtx = celCv.getContext("2d");
          if (celCtx) {
            celCtx.clearRect(0, 0, celCv.width, celH);
            SK.stepCelActor(celCtx, celRec.celActor, t, {
              x: celCv.width * 0.5,
              y: celH * 0.92,
              clip: a.celClip || p.beat,
            });
          }
        }
        var cPl = SK.placeOnStage(el, null, {
          actorId: a.id,
          arenaXNorm: p.x,
          arenaZNorm: p.z,
          hopPx: Math.max(0, p.hop || 0),
          flipX: p.flipX,
          baseWidthPx: a.canvasW,
          aspect: celH / Math.max(1, a.canvasW),
          scaleMult: a.scale,
          sec: rawT,
        }, CFG.sceneMap);
        shadowActors.push({
          worldX: cPl ? cPl.leftPx + cPl.canvasW * 0.5 : p.x * W,
          footY: cPl ? cPl.topPx + cPl.canvasH * 0.9 : p.z * H,
          widthPx: a.canvasW * 0.48 * a.scale,
          hopPx: Math.max(0, p.hop || 0),
        });
      }
    }

    for (var pi = 0; pi < CFG.props.length; pi++) {
      var pr = CFG.props[pi];
      var pEl = propEls[pr.id];
      if (!pEl) continue;
      var bob = pr.bobAmp ? Math.sin(t * 2.2 + pi) * pr.bobAmp : 0;
      pEl.style.left = Math.round(pr.xNorm * W - pr.widthPx * 0.5) + "px";
      pEl.style.top = Math.round(pr.yNorm * H - pr.widthPx * 0.5 + bob) + "px";
      pEl.style.transform = "rotate(" + (pr.rotDeg || 0) + "deg)";
      if (SK.stepWorldProp) SK.stepWorldProp(pEl, t, { propId: pr.id, state: bob ? "hover" : "idle" });
    }

    if (shadowCv && SK.stepFootShadows) {
      SK.stepFootShadows(shadowCv, shadowActors, { width: W, height: H });
    }
    if (fxCv) {
      var ctxFx = fxCv.getContext("2d");
      if (ctxFx) ctxFx.clearRect(0, 0, W, H);
      if (CFG.fx && CFG.fx.snowfall && SK.renderPaperSnowfall) {
        SK.renderPaperSnowfall(fxCv, rawT, { width: W, height: H, count: 44 });
      }
      if (CFG.fx && CFG.fx.rain && SK.renderGouacheRain) {
        SK.renderGouacheRain(fxCv, rawT, { width: W, height: H, count: 72 });
      }
      if (CFG.fx && CFG.fx.speedLines && SK.renderComicSpeedLines) {
        SK.renderComicSpeedLines(fxCv, rawT, { width: W, height: H, intensity: 0.45 });
      }
      if (ctxFx && fxEvents.length) {
        for (var fi2 = 0; fi2 < fxEvents.length; fi2++) {
          var ev = fxEvents[fi2];
          var col = ev.actor.accentColor || "#38bdf8";
          ctxFx.save();
          if (ev.actor.family === "hero_humanoid_25d") {
            // Subtle accent ground ring anchored on the floor, fading gracefully while airborne
            var hopFade = Math.max(0.18, 0.44 - (ev.hopPx || 0) / 240);
            ctxFx.strokeStyle = col;
            ctxFx.lineWidth = 2.2;
            ctxFx.globalAlpha = hopFade;
            ctxFx.beginPath();
            ctxFx.ellipse(ev.x, ev.footY + 4, 42 * (ev.actor.scale || 1), 10 * (ev.actor.scale || 1), 0, 0, Math.PI * 2);
            ctxFx.stroke();
            ctxFx.globalAlpha = 1.0;
          }
          if (ev.isRig && ev.actor.weaponStyle && ev.actor.weaponStyle !== "none") {
            drawBlinkHeldWeapon(ctxFx, ev, t, dur);
          }
          if (ev.beat === "combat" || ev.beat === "slash" || ev.beat === "strike") {
            var sp = (t * 4.5) % 1;
            var cxArc = ev.x + ev.flipX * 28;
            var rArc = 74 + sp * 34;
            var a0 = ev.flipX >= 0 ? -1.25 + sp * 1.45 : Math.PI - 0.15 - sp * 1.45;
            ctxFx.strokeStyle = col;
            ctxFx.lineWidth = 10 * (1 - sp * 0.48);
            ctxFx.lineCap = "round";
            ctxFx.globalAlpha = 0.72 * (1 - sp * 0.35);
            ctxFx.beginPath();
            ctxFx.arc(cxArc, ev.y, rArc, a0, a0 + 1.3);
            ctxFx.stroke();
            ctxFx.strokeStyle = "#f8fafc";
            ctxFx.lineWidth = 3.2 * (1 - sp * 0.4);
            ctxFx.globalAlpha = 0.92 * (1 - sp * 0.35);
            ctxFx.beginPath();
            ctxFx.arc(cxArc, ev.y, rArc + 2, a0 + 0.08, a0 + 1.2);
            ctxFx.stroke();
          } else if (ev.beat === "blink") {
            for (var gi = 1; gi <= 3; gi++) {
              ctxFx.fillStyle = "rgba(103,232,249," + (0.28 - gi * 0.07).toFixed(2) + ")";
              ctxFx.beginPath();
              ctxFx.ellipse(ev.x - ev.flipX * gi * 46, ev.y, 26, 62, 0, 0, Math.PI * 2);
              ctxFx.fill();
            }
            ctxFx.strokeStyle = "#67e8f9";
            ctxFx.lineWidth = 5;
            ctxFx.lineCap = "round";
            ctxFx.globalAlpha = 0.85;
            ctxFx.beginPath();
            ctxFx.moveTo(ev.x - ev.flipX * 165, ev.y);
            ctxFx.lineTo(ev.x + ev.flipX * 14, ev.y);
            ctxFx.stroke();
          } else if (ev.beat === "glide") {
            if (gliderHarnessImg) {
              var gW = 152 * (ev.actor.scale || 1);
              var gH = gW * (gliderHarnessImg.naturalHeight / Math.max(1, gliderHarnessImg.naturalWidth));
              ctxFx.save();
              ctxFx.translate(ev.x, ev.y - 114 * (ev.actor.scale || 1));
              ctxFx.rotate(Math.sin(t * 4.5) * 0.045);
              ctxFx.drawImage(gliderHarnessImg, -gW * 0.5, -gH * 0.55, gW, gH);
              ctxFx.restore();
            } else {
              ctxFx.strokeStyle = "#f8f4e8";
              ctxFx.lineWidth = 4;
              ctxFx.beginPath();
              ctxFx.moveTo(ev.x - 64, ev.y - 84);
              ctxFx.quadraticCurveTo(ev.x, ev.y - 118, ev.x + 64, ev.y - 84);
              ctxFx.stroke();
            }
          } else if (ev.actor.motionProfile === "moth-hover") {
            var cone = ctxFx.createLinearGradient(ev.x, ev.y, ev.x + ev.flipX * 180, ev.y + 130);
            cone.addColorStop(0, "rgba(245,190,92,0.34)");
            cone.addColorStop(1, "rgba(245,190,92,0)");
            ctxFx.fillStyle = cone;
            ctxFx.beginPath();
            ctxFx.moveTo(ev.x, ev.y + 6);
            ctxFx.lineTo(ev.x + ev.flipX * 210, ev.y + 140);
            ctxFx.lineTo(ev.x + ev.flipX * 110, ev.y + 185);
            ctxFx.closePath();
            ctxFx.fill();
          } else if (ev.beat === "overclock") {
            ctxFx.strokeStyle = "#f59e0b";
            ctxFx.lineWidth = 4;
            ctxFx.globalAlpha = 0.55 + 0.35 * Math.sin(t * 14);
            ctxFx.beginPath();
            ctxFx.arc(ev.x, ev.y, 92 + Math.sin(t * 9) * 14, 0, Math.PI * 2);
            ctxFx.stroke();
          } else if (ev.beat === "windup") {
            ctxFx.strokeStyle = "#ef4444";
            ctxFx.lineWidth = 3;
            ctxFx.setLineDash([7, 5]);
            ctxFx.globalAlpha = 0.8;
            ctxFx.beginPath();
            ctxFx.moveTo(ev.x, ev.y);
            ctxFx.lineTo(ev.x + ev.flipX * 140, ev.y);
            ctxFx.stroke();
          }
          ctxFx.restore();
        }
      }
    }
  };
})();
</script>
</body>
</html>`;
}

module.exports = {
  MANUAL_SCENE_PRESETS,
  normalizeManualSceneSpec,
  buildManualSceneHtml,
};
