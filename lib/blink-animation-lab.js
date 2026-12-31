"use strict";

const fs = require("fs");
const path = require("path");

const { importBlinkAssetToProject, resolveBlinkAssetsDir } = require("./blink-asset-bridge");
const { normalizeManualSceneSpec, buildManualSceneHtml } = require("./manual-scene-compiler");

const BLINK_LAB_PROJECT_ID = "blink-the-end-animations";

const BLINK_LAB_RIGS = Object.freeze([
  "hero-marcy",
  "hero-arthur",
  "hero-lexi",
  "hero-miller",
  "companion-moth",
  "boss-steward",
]);

const BLINK_LAB_SPRITES = Object.freeze([
  "hero-glass-phantom-anim.png",
  "hero-bonk-knight-anim.png",
  "hero-auto-striker-anim.png",
  "hero-data-breaker-anim.png",
  "hero-chaos-demo-anim.png",
  "hero-tater-engineer-anim.png",
  "enemy-swarmer-anim.png",
  "enemy-brute-anim.png",
  "enemy-charger-anim.png",
  "enemy-sniper-anim.png",
  "enemy-splitter-anim.png",
  "enemy-goblin-anim.png",
  "enemy-sky-striker-anim.png",
  "enemy-dive-hawk-anim.png",
  "enemy-orbiter-anim.png",
  "enemy-shield-drone-anim.png",
  "enemy-elite-anim.png",
  "boss-subroutine-anim.png",
  "boss-mr-data-anim.png",
  "boss-mr-data-overclock-anim.png",
]);

const BLINK_LAB_BIOMES = Object.freeze([
  "biomes/sky-boston-harbor.png",
  "biomes/wall-courtyard.png",
  "biomes/floor-courtyard.jpg",
  "biomes/wall-foundry.png",
  "biomes/floor-foundry.jpg",
  "biomes/wall-archives.png",
  "biomes/floor-archives.jpg",
  "biomes/wall-conservatory.png",
  "biomes/floor-conservatory.jpg",
  "biomes/wall-coolant.png",
  "biomes/floor-coolant.jpg",
]);

const BIOME_COURTYARD = Object.freeze({
  mode: "biome",
  skyRelPath: "blink/biomes/sky-boston-harbor.png",
  wallRelPath: "blink/biomes/wall-courtyard.png",
  floorRelPath: "blink/biomes/floor-courtyard.jpg",
  biomePreset: "boston-courtyard",
});
const BIOME_FOUNDRY = Object.freeze({
  mode: "biome",
  skyRelPath: "blink/biomes/sky-boston-harbor.png",
  wallRelPath: "blink/biomes/wall-foundry.png",
  floorRelPath: "blink/biomes/floor-foundry.jpg",
  biomePreset: "foundry",
});
const BIOME_ARCHIVES = Object.freeze({
  mode: "biome",
  skyRelPath: "blink/biomes/sky-boston-harbor.png",
  wallRelPath: "blink/biomes/wall-archives.png",
  floorRelPath: "blink/biomes/floor-archives.jpg",
  biomePreset: "archives",
});
const BIOME_CONSERVATORY = Object.freeze({
  mode: "biome",
  skyRelPath: "blink/biomes/sky-boston-harbor.png",
  wallRelPath: "blink/biomes/wall-conservatory.png",
  floorRelPath: "blink/biomes/floor-conservatory.jpg",
  biomePreset: "conservatory",
});
const BIOME_COOLANT = Object.freeze({
  mode: "biome",
  skyRelPath: "blink/biomes/sky-boston-harbor.png",
  wallRelPath: "blink/biomes/wall-coolant.png",
  floorRelPath: "blink/biomes/floor-coolant.jpg",
  biomePreset: "coolant",
});

const BLINK_LAB_BACKDROPS = Object.freeze([
  "cutscene-intro.jpg",
  "cutscene-floor4.jpg",
  "cutscene-floor7.jpg",
  "cutscene-boss.jpg",
  "arena-floor.jpg",
]);

const BLINK_LAB_PROPS = Object.freeze([
  "props/prop-arthur-bench.png",
  "props/prop-cookie-tin-plinth.png",
  "props/prop-oil-drum.png",
  "prop-logic-core.png",
  "props/prop-glider-harness.png",
]);

const BLINK_LAB_SCENES = Object.freeze([
  {
    sceneId: "hero-marcy-full",
    title: "Marcy (Drift Runner) — Full 2.5D Action Reel",
    durationSec: 10,
    narration: "Marcy cycles through idle breathing, sprint stride, jump and glide harness, three-hit twin-blade combo, and Blink dash.",
    backdrop: { ...BIOME_COURTYARD },
    cadence: { fps: 15, hitStops: [{ atSec: 6.9, durSec: 0.08 }] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "twilight" },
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
        canvasW: 260,
        startX: 0.28,
        endX: 0.62,
        startZ: 0.64,
        endZ: 0.64,
        flipX: 1,
        hopAmp: 8,
        expression: "determined",
        motionProfile: "hero-showcase",
        weaponStyle: "twin-crescent",
        accentColor: "#38bdf8",
        storyGoal: "Showcase idle, sprint, jump-glide, 3-hit slash combo, and Blink dash",
      },
    ],
    props: [
      { id: "cookie-tin", srcRelPath: "props/prop-cookie-tin-plinth.png", xNorm: 0.14, yNorm: 0.72, widthPx: 92, rotDeg: 0, bobAmp: 0, zIndex: 8 },
    ],
  },
  {
    sceneId: "hero-arthur-full",
    title: "Arthur (Hull Breacher) — Full 2.5D Action Reel",
    durationSec: 10,
    narration: "Arthur tests heavy idle, charging stride, jump-glide harness, seismic cleave finisher, and Blink dash.",
    backdrop: { ...BIOME_FOUNDRY },
    cadence: { fps: 15, hitStops: [{ atSec: 7.2, durSec: 0.10 }] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "warm" },
    actors: [
      {
        id: "hero-arthur",
        label: "Arthur (Hull Breacher)",
        kind: "rig",
        rigRelPath: "rigs/hero-arthur-rig.json",
        family: "hero_humanoid_25d",
        role: "protagonist",
        temperament: "heavy",
        scale: 1.0,
        canvasW: 260,
        startX: 0.30,
        endX: 0.64,
        startZ: 0.64,
        endZ: 0.64,
        flipX: 1,
        hopAmp: 6,
        expression: "determined",
        motionProfile: "hero-showcase",
        weaponStyle: "seismic-cleave",
        accentColor: "#f97316",
        storyGoal: "Showcase heavy cleave hero reel",
      },
    ],
    props: [
      { id: "arthur-bench", srcRelPath: "props/prop-arthur-bench.png", xNorm: 0.16, yNorm: 0.72, widthPx: 140, rotDeg: 0, bobAmp: 0, zIndex: 8 },
    ],
  },
  {
    sceneId: "hero-lexi-full",
    title: "Lexi (Fault Tracer) — Full 2.5D Action Reel",
    durationSec: 10,
    narration: "Lexi cycles through idle, skater stride, jump-glide, precision volt-lance strikes, and Blink dash.",
    backdrop: { ...BIOME_CONSERVATORY },
    cadence: { fps: 15, hitStops: [{ atSec: 6.8, durSec: 0.08 }] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "twilight" },
    actors: [
      {
        id: "hero-lexi",
        label: "Lexi (Fault Tracer)",
        kind: "rig",
        rigRelPath: "rigs/hero-lexi-rig.json",
        family: "hero_humanoid_25d",
        role: "protagonist",
        temperament: "wired",
        scale: 1.0,
        canvasW: 260,
        startX: 0.28,
        endX: 0.62,
        startZ: 0.64,
        endZ: 0.64,
        flipX: 1,
        hopAmp: 9,
        expression: "alert",
        motionProfile: "hero-showcase",
        weaponStyle: "volt-lance",
        accentColor: "#a855f7",
        storyGoal: "Showcase volt-lance hero reel",
      },
    ],
    props: [],
  },
  {
    sceneId: "hero-miller-full",
    title: "Miller (Storm-Line) — Full 2.5D Action Reel",
    durationSec: 10,
    narration: "Miller demonstrates idle breathing, steady stride, jump-glide, arc-whip combo, and Blink dash.",
    backdrop: { ...BIOME_COOLANT },
    cadence: { fps: 15, hitStops: [{ atSec: 7.0, durSec: 0.08 }] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "warm" },
    actors: [
      {
        id: "hero-miller",
        label: "Miller (Storm-Line)",
        kind: "rig",
        rigRelPath: "rigs/hero-miller-rig.json",
        family: "hero_humanoid_25d",
        role: "protagonist",
        temperament: "calm",
        scale: 1.0,
        canvasW: 260,
        startX: 0.28,
        endX: 0.62,
        startZ: 0.64,
        endZ: 0.64,
        flipX: 1,
        hopAmp: 7,
        expression: "calm",
        motionProfile: "hero-showcase",
        weaponStyle: "arc-whip",
        accentColor: "#facc15",
        storyGoal: "Showcase arc-whip hero reel",
      },
    ],
    props: [
      { id: "glider-harness", srcRelPath: "props/prop-glider-harness.png", xNorm: 0.16, yNorm: 0.66, widthPx: 112, rotDeg: -6, bobAmp: 4, zIndex: 8 },
    ],
  },
  {
    sceneId: "companion-moth-full",
    title: "M-09 Moth — Hover, Headlamp Scan & Alert Dart",
    durationSec: 8,
    narration: "M-09 Moth hovers on its bent left rotor while sweeping an amber headlamp cone across the floor.",
    backdrop: { ...BIOME_ARCHIVES },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "twilight" },
    actors: [
      {
        id: "companion-moth",
        label: "M-09 Moth",
        kind: "rig",
        rigRelPath: "rigs/companion-moth-rig.json",
        family: "steward_gimbal",
        role: "companion",
        temperament: "curious",
        scale: 1.25,
        canvasW: 280,
        startX: 0.32,
        endX: 0.68,
        startZ: 0.44,
        endZ: 0.42,
        flipX: 1,
        hopAmp: 12,
        expression: "curious",
        motionProfile: "moth-hover",
        accentColor: "#f5be5c",
        storyGoal: "Hover, bob on crooked rotor, and scan ahead",
      },
    ],
    props: [],
  },
  {
    sceneId: "boss-steward-full",
    title: "The Steward AI — Gimbal Rings & Overclock",
    durationSec: 9,
    narration: "The Steward monolith rotates its brass gimbal rings, tracks with its amber iris, and surges into Phase 3 overclock.",
    backdrop: { ...BIOME_ARCHIVES },
    cadence: { fps: 15, hitStops: [{ atSec: 5.0, durSec: 0.12 }] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "ember" },
    actors: [
      {
        id: "boss-steward",
        label: "Steward AI Monolith",
        kind: "rig",
        rigRelPath: "rigs/boss-steward-rig.json",
        family: "steward_gimbal",
        role: "rival",
        temperament: "calm",
        scale: 1.35,
        canvasW: 360,
        startX: 0.50,
        endX: 0.50,
        startZ: 0.46,
        endZ: 0.44,
        flipX: 1,
        hopAmp: 10,
        expression: "alert",
        motionProfile: "steward-boss",
        accentColor: "#f59e0b",
        storyGoal: "Counter-rotate gimbal rings and pulse overclock aura",
      },
    ],
    props: [
      { id: "logic-core-l", srcRelPath: "props/prop-logic-core.png", xNorm: 0.22, yNorm: 0.72, widthPx: 86, rotDeg: 0, bobAmp: 6, zIndex: 9 },
      { id: "logic-core-r", srcRelPath: "props/prop-logic-core.png", xNorm: 0.78, yNorm: 0.72, widthPx: 86, rotDeg: 0, bobAmp: 6, zIndex: 9 },
    ],
  },
  {
    sceneId: "heroes-squad-lineup",
    title: "All 4 Articulated Heroes + Moth — Stride Lineup",
    durationSec: 8,
    narration: "Side-by-side comparison of Marcy, Arthur, Lexi, Miller, and Moth idle-to-run gait timing.",
    backdrop: { ...BIOME_COURTYARD },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "twilight" },
    actors: [
      { id: "hero-marcy", label: "Marcy", kind: "rig", rigRelPath: "rigs/hero-marcy-rig.json", family: "hero_humanoid_25d", role: "protagonist", temperament: "wired", scale: 0.92, canvasW: 220, startX: 0.16, endX: 0.24, startZ: 0.65, endZ: 0.65, flipX: 1, hopAmp: 8, expression: "determined", motionProfile: "hero-idle-run", accentColor: "#38bdf8" },
      { id: "hero-arthur", label: "Arthur", kind: "rig", rigRelPath: "rigs/hero-arthur-rig.json", family: "hero_humanoid_25d", role: "companion", temperament: "heavy", scale: 0.92, canvasW: 220, startX: 0.36, endX: 0.44, startZ: 0.66, endZ: 0.66, flipX: 1, hopAmp: 6, expression: "determined", motionProfile: "hero-idle-run", accentColor: "#f97316" },
      { id: "hero-lexi", label: "Lexi", kind: "rig", rigRelPath: "rigs/hero-lexi-rig.json", family: "hero_humanoid_25d", role: "companion", temperament: "wired", scale: 0.92, canvasW: 220, startX: 0.56, endX: 0.64, startZ: 0.65, endZ: 0.65, flipX: 1, hopAmp: 9, expression: "alert", motionProfile: "hero-idle-run", accentColor: "#a855f7" },
      { id: "hero-miller", label: "Miller", kind: "rig", rigRelPath: "rigs/hero-miller-rig.json", family: "hero_humanoid_25d", role: "companion", temperament: "calm", scale: 0.92, canvasW: 220, startX: 0.76, endX: 0.84, startZ: 0.65, endZ: 0.65, flipX: 1, hopAmp: 7, expression: "calm", motionProfile: "hero-idle-run", accentColor: "#facc15" },
      { id: "companion-moth", label: "M-09 Moth", kind: "rig", rigRelPath: "rigs/companion-moth-rig.json", family: "steward_gimbal", role: "companion", temperament: "curious", scale: 0.58, canvasW: 190, startX: 0.46, endX: 0.54, startZ: 0.32, endZ: 0.30, flipX: 1, hopAmp: 12, expression: "curious", motionProfile: "moth-hover", accentColor: "#f5be5c" },
    ],
    props: [],
  },
  {
    sceneId: "heroes-sprites-4frame",
    title: "All 6 Hero 4-Frame Die-Cut Sprites",
    durationSec: 8,
    narration: "Classic four-frame animated hero sprite strips with cream die-cut rims.",
    backdrop: { ...BIOME_FOUNDRY },
    cadence: { fps: 12, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      { id: "sp-glass-phantom", label: "Glass Phantom", kind: "blink-sprite", spriteRelPath: "blink/hero-glass-phantom-anim.png", frameCount: 4, role: "protagonist", scale: 0.96, canvasW: 190, startX: 0.10, endX: 0.14, startZ: 0.66, endZ: 0.66, flipX: 1, hopAmp: 6, motionProfile: "hero-showcase", accentColor: "#38bdf8" },
      { id: "sp-bonk-knight", label: "Bonk Knight", kind: "blink-sprite", spriteRelPath: "blink/hero-bonk-knight-anim.png", frameCount: 4, role: "companion", scale: 0.96, canvasW: 190, startX: 0.26, endX: 0.30, startZ: 0.66, endZ: 0.66, flipX: 1, hopAmp: 6, motionProfile: "hero-showcase", accentColor: "#f97316" },
      { id: "sp-auto-striker", label: "Auto Striker", kind: "blink-sprite", spriteRelPath: "blink/hero-auto-striker-anim.png", frameCount: 4, role: "companion", scale: 0.96, canvasW: 190, startX: 0.42, endX: 0.46, startZ: 0.66, endZ: 0.66, flipX: 1, hopAmp: 6, motionProfile: "hero-showcase", accentColor: "#a855f7" },
      { id: "sp-data-breaker", label: "Data Breaker", kind: "blink-sprite", spriteRelPath: "blink/hero-data-breaker-anim.png", frameCount: 4, role: "companion", scale: 0.96, canvasW: 190, startX: 0.58, endX: 0.62, startZ: 0.66, endZ: 0.66, flipX: 1, hopAmp: 6, motionProfile: "hero-showcase", accentColor: "#facc15" },
      { id: "sp-chaos-demo", label: "Chaos Demo", kind: "blink-sprite", spriteRelPath: "blink/hero-chaos-demo-anim.png", frameCount: 4, role: "companion", scale: 0.96, canvasW: 190, startX: 0.74, endX: 0.78, startZ: 0.66, endZ: 0.66, flipX: 1, hopAmp: 6, motionProfile: "hero-showcase", accentColor: "#34d399" },
      { id: "sp-tater-engineer", label: "Tater Engineer", kind: "blink-sprite", spriteRelPath: "blink/hero-tater-engineer-anim.png", frameCount: 4, role: "companion", scale: 0.96, canvasW: 190, startX: 0.90, endX: 0.86, startZ: 0.66, endZ: 0.66, flipX: -1, hopAmp: 6, motionProfile: "hero-showcase", accentColor: "#fb7185" },
    ],
    props: [],
  },
  {
    sceneId: "enemies-ground-pack",
    title: "Ground Enemies — Full AI State Cycle (Idle/Patrol/Windup/Strike)",
    durationSec: 8,
    narration: "Swarmer, Brute, Charger, Sniper, Splitter, and Goblin running idle, patrol, windup telegraph, strike lunge, and stagger states.",
    backdrop: { ...BIOME_FOUNDRY },
    cadence: { fps: 12, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      { id: "en-swarmer", label: "Swarmer", kind: "blink-sprite", spriteRelPath: "blink/enemy-swarmer-anim.png", frameCount: 4, role: "rival", scale: 0.95, canvasW: 185, startX: 0.11, endX: 0.14, startZ: 0.66, endZ: 0.66, flipX: 1, hopAmp: 4, motionProfile: "enemy-patrol-strike", accentColor: "#ef4444" },
      { id: "en-brute", label: "Brute", kind: "blink-sprite", spriteRelPath: "blink/enemy-brute-anim.png", frameCount: 4, role: "rival", scale: 1.05, canvasW: 205, startX: 0.27, endX: 0.30, startZ: 0.68, endZ: 0.68, flipX: 1, hopAmp: 3, motionProfile: "enemy-patrol-strike", accentColor: "#f97316" },
      { id: "en-charger", label: "Charger", kind: "blink-sprite", spriteRelPath: "blink/enemy-charger-anim.png", frameCount: 4, role: "rival", scale: 0.98, canvasW: 190, startX: 0.43, endX: 0.46, startZ: 0.66, endZ: 0.66, flipX: 1, hopAmp: 4, motionProfile: "enemy-patrol-strike", accentColor: "#facc15" },
      { id: "en-sniper", label: "Sniper", kind: "blink-sprite", spriteRelPath: "blink/enemy-sniper-anim.png", frameCount: 4, role: "rival", scale: 0.95, canvasW: 185, startX: 0.58, endX: 0.61, startZ: 0.66, endZ: 0.66, flipX: -1, hopAmp: 3, motionProfile: "enemy-patrol-strike", accentColor: "#f43f5e" },
      { id: "en-splitter", label: "Splitter", kind: "blink-sprite", spriteRelPath: "blink/enemy-splitter-anim.png", frameCount: 4, role: "rival", scale: 0.98, canvasW: 190, startX: 0.74, endX: 0.77, startZ: 0.66, endZ: 0.66, flipX: -1, hopAmp: 4, motionProfile: "enemy-patrol-strike", accentColor: "#34d399" },
      { id: "en-goblin", label: "Goblin", kind: "blink-sprite", spriteRelPath: "blink/enemy-goblin-anim.png", frameCount: 4, role: "rival", scale: 0.92, canvasW: 180, startX: 0.89, endX: 0.86, startZ: 0.66, endZ: 0.66, flipX: -1, hopAmp: 5, motionProfile: "enemy-patrol-strike", accentColor: "#a855f7" },
    ],
    props: [],
  },
  {
    sceneId: "enemies-aerial-elite-pack",
    title: "Aerial & Elite Enemies — AI State Cycle",
    durationSec: 8,
    narration: "Sky Striker, Dive Hawk, Orbiter, Shield Drone, and Elite cycling patrol, windup, dive/dash strike, and stagger.",
    backdrop: { ...BIOME_CONSERVATORY },
    cadence: { fps: 12, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "twilight" },
    actors: [
      { id: "en-sky-striker", label: "Sky Striker", kind: "blink-sprite", spriteRelPath: "blink/enemy-sky-striker-anim.png", frameCount: 4, role: "rival", scale: 0.96, canvasW: 190, startX: 0.14, endX: 0.18, startZ: 0.42, endZ: 0.38, flipX: 1, hopAmp: 14, motionProfile: "enemy-patrol-strike", accentColor: "#38bdf8" },
      { id: "en-dive-hawk", label: "Dive Hawk", kind: "blink-sprite", spriteRelPath: "blink/enemy-dive-hawk-anim.png", frameCount: 4, role: "rival", scale: 1.02, canvasW: 205, startX: 0.32, endX: 0.36, startZ: 0.38, endZ: 0.44, flipX: 1, hopAmp: 16, motionProfile: "enemy-patrol-strike", accentColor: "#f97316" },
      { id: "en-orbiter", label: "Orbiter", kind: "blink-sprite", spriteRelPath: "blink/enemy-orbiter-anim.png", frameCount: 4, role: "rival", scale: 0.96, canvasW: 190, startX: 0.50, endX: 0.50, startZ: 0.44, endZ: 0.40, flipX: 1, hopAmp: 12, motionProfile: "enemy-patrol-strike", accentColor: "#c084fc" },
      { id: "en-shield-drone", label: "Shield Drone", kind: "blink-sprite", spriteRelPath: "blink/enemy-shield-drone-anim.png", frameCount: 4, role: "rival", scale: 0.98, canvasW: 195, startX: 0.68, endX: 0.64, startZ: 0.44, endZ: 0.40, flipX: -1, hopAmp: 10, motionProfile: "enemy-patrol-strike", accentColor: "#67e8f9" },
      { id: "en-elite", label: "Elite", kind: "blink-sprite", spriteRelPath: "blink/enemy-elite-anim.png", frameCount: 4, role: "rival", scale: 1.12, canvasW: 220, startX: 0.85, endX: 0.80, startZ: 0.66, endZ: 0.66, flipX: -1, hopAmp: 6, motionProfile: "enemy-patrol-strike", accentColor: "#facc15" },
    ],
    props: [],
  },
  {
    sceneId: "bosses-sprites-pack",
    title: "Boss Animated Sprites — Subroutine, Mr. Data & Overclock",
    durationSec: 9,
    narration: "Boss sprite strips stepping through hover idle, charge telegraph, overclock strike, and settle phases.",
    backdrop: { ...BIOME_COOLANT },
    cadence: { fps: 12, hitStops: [{ atSec: 5.4, durSec: 0.1 }] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "ember" },
    actors: [
      { id: "bs-subroutine", label: "Boss Subroutine", kind: "blink-sprite", spriteRelPath: "blink/boss-subroutine-anim.png", frameCount: 4, role: "rival", scale: 1.15, canvasW: 250, startX: 0.22, endX: 0.22, startZ: 0.60, endZ: 0.58, flipX: 1, hopAmp: 10, motionProfile: "boss-sprite-cycle", accentColor: "#38bdf8" },
      { id: "bs-mr-data", label: "Boss Mr. Data", kind: "blink-sprite", spriteRelPath: "blink/boss-mr-data-anim.png", frameCount: 4, role: "rival", scale: 1.20, canvasW: 265, startX: 0.50, endX: 0.50, startZ: 0.58, endZ: 0.56, flipX: 1, hopAmp: 10, motionProfile: "boss-sprite-cycle", accentColor: "#f59e0b" },
      { id: "bs-mr-data-oc", label: "Mr. Data Overclock", kind: "blink-sprite", spriteRelPath: "blink/boss-mr-data-overclock-anim.png", frameCount: 4, role: "rival", scale: 1.25, canvasW: 270, startX: 0.78, endX: 0.78, startZ: 0.58, endZ: 0.56, flipX: -1, hopAmp: 12, motionProfile: "boss-sprite-cycle", accentColor: "#ef4444" },
    ],
    props: [],
  },
  {
    sceneId: "courtyard-combat-duel",
    title: "Full Courtyard Combat Diorama — Heroes vs Steward & Brute",
    durationSec: 10,
    narration: "Full multi-actor combat stage pairing Marcy, Arthur, and Moth against the Steward monolith and Brute with courtyard props.",
    backdrop: { ...BIOME_COURTYARD },
    cadence: { fps: 12, hitStops: [{ atSec: 6.4, durSec: 0.12 }] },
    camera: {
      shots: [
        { id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 },
        { id: "clash", atSec: 5.5, scale: 1.16, x: 0, y: -10 },
      ],
    },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "twilight" },
    actors: [
      { id: "hero-marcy", label: "Marcy", kind: "rig", rigRelPath: "rigs/hero-marcy-rig.json", family: "hero_humanoid_25d", role: "protagonist", temperament: "wired", scale: 0.92, canvasW: 220, startX: 0.22, endX: 0.36, startZ: 0.66, endZ: 0.66, flipX: 1, hopAmp: 8, expression: "determined", motionProfile: "hero-combat", accentColor: "#38bdf8" },
      { id: "hero-arthur", label: "Arthur", kind: "rig", rigRelPath: "rigs/hero-arthur-rig.json", family: "hero_humanoid_25d", role: "companion", temperament: "heavy", scale: 0.92, canvasW: 220, startX: 0.12, endX: 0.24, startZ: 0.70, endZ: 0.70, flipX: 1, hopAmp: 6, expression: "determined", motionProfile: "hero-idle-run", accentColor: "#f97316" },
      { id: "companion-moth", label: "M-09 Moth", kind: "rig", rigRelPath: "rigs/companion-moth-rig.json", family: "steward_gimbal", role: "companion", temperament: "curious", scale: 0.60, canvasW: 190, startX: 0.34, endX: 0.44, startZ: 0.30, endZ: 0.28, flipX: 1, hopAmp: 12, expression: "curious", motionProfile: "moth-hover", accentColor: "#f5be5c" },
      { id: "en-brute", label: "Brute", kind: "blink-sprite", spriteRelPath: "blink/enemy-brute-anim.png", frameCount: 4, role: "rival", scale: 1.08, canvasW: 210, startX: 0.64, endX: 0.56, startZ: 0.68, endZ: 0.68, flipX: -1, hopAmp: 4, motionProfile: "enemy-patrol-strike", accentColor: "#f97316" },
      { id: "boss-steward", label: "Steward AI", kind: "rig", rigRelPath: "rigs/boss-steward-rig.json", family: "steward_gimbal", role: "rival", temperament: "calm", scale: 1.18, canvasW: 320, startX: 0.78, endX: 0.74, startZ: 0.40, endZ: 0.38, flipX: -1, hopAmp: 10, expression: "alert", motionProfile: "steward-boss", accentColor: "#f59e0b" },
    ],
    props: [
      { id: "arthur-bench", srcRelPath: "props/prop-arthur-bench.png", xNorm: 0.08, yNorm: 0.72, widthPx: 118, rotDeg: 0, bobAmp: 0, zIndex: 7 },
      { id: "cookie-tin", srcRelPath: "props/prop-cookie-tin-plinth.png", xNorm: 0.48, yNorm: 0.74, widthPx: 74, rotDeg: 0, bobAmp: 0, zIndex: 8 },
      { id: "oil-drum", srcRelPath: "props/prop-oil-drum.png", xNorm: 0.89, yNorm: 0.73, widthPx: 66, rotDeg: 0, bobAmp: 0, zIndex: 8 },
    ],
  },
  // --- Isolated Movement-Type Training Scenes (paired 1-to-1 with Blink the End ground-truth clips) ---
  {
    sceneId: "train-hero-idle",
    title: "Training — Hero Idle Breathing (Marcy)",
    durationSec: 4,
    narration: "Isolated idle stance training loop for Marcy breathing, posture, and scarf settle.",
    backdrop: { ...BIOME_COURTYARD },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      { id: "hero-marcy", label: "Marcy (Idle)", kind: "rig", rigRelPath: "rigs/hero-marcy-rig.json", family: "hero_humanoid_25d", role: "protagonist", temperament: "calm", scale: 1.08, canvasW: 270, startX: 0.50, endX: 0.50, startZ: 0.64, endZ: 0.64, flipX: 1, hopAmp: 0, expression: "calm", motionProfile: "hero-idle", motionClipId: "human-idle", weaponStyle: "twin-crescent", accentColor: "#38bdf8", storyGoal: "Calm idle breathing" },
    ],
    props: [],
  },
  {
    sceneId: "train-hero-run",
    title: "Training — Hero Run Stride (Marcy)",
    durationSec: 4,
    narration: "Isolated athletic sprint training loop checking forward knee bend, arm counter-swing, and scarf trail.",
    backdrop: { ...BIOME_COURTYARD },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      { id: "hero-marcy", label: "Marcy (Run)", kind: "rig", rigRelPath: "rigs/hero-marcy-rig.json", family: "hero_humanoid_25d", role: "protagonist", temperament: "wired", scale: 1.08, canvasW: 270, startX: 0.22, endX: 0.78, startZ: 0.64, endZ: 0.64, flipX: 1, hopAmp: 0, expression: "determined", motionProfile: "hero-run", motionClipId: "human-sprint", weaponStyle: "twin-crescent", accentColor: "#38bdf8", storyGoal: "Clean forward-knee sprint cycle" },
    ],
    props: [],
  },
  {
    sceneId: "train-hero-jump-glide",
    title: "Training — Hero Jump & Glider Harness (Marcy)",
    durationSec: 5,
    narration: "Isolated crouch-anticipation, jump launch, painted glider-harness float, and cushioned landing.",
    backdrop: { ...BIOME_COURTYARD },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      { id: "hero-marcy", label: "Marcy (Jump & Glide)", kind: "rig", rigRelPath: "rigs/hero-marcy-rig.json", family: "hero_humanoid_25d", role: "protagonist", temperament: "wired", scale: 1.05, canvasW: 265, startX: 0.24, endX: 0.76, startZ: 0.64, endZ: 0.64, flipX: 1, hopAmp: 10, expression: "determined", motionProfile: "hero-jump-glide", motionClipId: "human-jump-glide", weaponStyle: "twin-crescent", accentColor: "#38bdf8", storyGoal: "Jump arc and glider harness descent" },
    ],
    props: [],
  },
  {
    sceneId: "train-hero-slash",
    title: "Training — Hero 3-Hit Slash Combo (Marcy)",
    durationSec: 4.5,
    narration: "Isolated three-hit katana combo testing windup anticipation, torso twist, weapon arc, and braced stance.",
    backdrop: { ...BIOME_COURTYARD },
    cadence: { fps: 15, hitStops: [{ atSec: 1.9, durSec: 0.06 }] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      { id: "hero-marcy", label: "Marcy (Slash Combo)", kind: "rig", rigRelPath: "rigs/hero-marcy-rig.json", family: "hero_humanoid_25d", role: "protagonist", temperament: "wired", scale: 1.08, canvasW: 270, startX: 0.44, endX: 0.56, startZ: 0.64, endZ: 0.64, flipX: 1, hopAmp: 0, expression: "determined", motionProfile: "hero-slash", motionClipId: "human-slash-combo", weaponStyle: "twin-crescent", accentColor: "#38bdf8", storyGoal: "Crisp 3-hit twin-crescent slash combo" },
    ],
    props: [],
  },
  {
    sceneId: "train-hero-blink",
    title: "Training — Hero Blink Dash (Marcy)",
    durationSec: 4.5,
    narration: "Isolated Blink dash loop testing crouch charge, snap burst, phase afterimages, and return dash.",
    backdrop: { ...BIOME_COURTYARD },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      { id: "hero-marcy", label: "Marcy (Blink Dash)", kind: "rig", rigRelPath: "rigs/hero-marcy-rig.json", family: "hero_humanoid_25d", role: "protagonist", temperament: "wired", scale: 1.08, canvasW: 270, startX: 0.28, endX: 0.72, startZ: 0.64, endZ: 0.64, flipX: 1, hopAmp: 0, expression: "alert", motionProfile: "hero-blink", motionClipId: "human-blink-dash", weaponStyle: "twin-crescent", accentColor: "#38bdf8", storyGoal: "High-contrast Blink dash burst" },
    ],
    props: [],
  },
  {
    sceneId: "train-boss-steward",
    title: "Training — Steward AI Hover & Gimbal",
    durationSec: 5,
    narration: "Isolated Steward monolith hover and counter-rotating brass gimbal training loop.",
    backdrop: { ...BIOME_ARCHIVES },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      { id: "boss-steward", label: "Steward AI", kind: "rig", rigRelPath: "rigs/boss-steward-rig.json", family: "steward_gimbal", role: "rival", temperament: "calm", scale: 1.32, canvasW: 340, startX: 0.50, endX: 0.50, startZ: 0.48, endZ: 0.46, flipX: 1, hopAmp: 12, expression: "alert", motionProfile: "steward-boss", accentColor: "#f59e0b", storyGoal: "Smooth gimbal hover and overclock pulse" },
    ],
    props: [],
  },
  {
    sceneId: "train-moth-hover",
    title: "Training — M-09 Moth Hover & Scan",
    durationSec: 5,
    narration: "Isolated M-09 Moth crooked-rotor hover bob and headlamp scan trajectory.",
    backdrop: { ...BIOME_ARCHIVES },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      { id: "companion-moth", label: "M-09 Moth", kind: "rig", rigRelPath: "rigs/companion-moth-rig.json", family: "steward_gimbal", role: "companion", temperament: "curious", scale: 1.25, canvasW: 270, startX: 0.34, endX: 0.66, startZ: 0.46, endZ: 0.44, flipX: 1, hopAmp: 14, expression: "curious", motionProfile: "moth-hover", accentColor: "#f5be5c", storyGoal: "Crooked-rotor hover scan" },
    ],
    props: [],
  },
  {
    sceneId: "train-enemy-strike",
    title: "Training — Enemy Patrol, Windup & Strike (Charger)",
    durationSec: 5,
    narration: "Isolated Charger sprite training loop matching Blink enemy idle, patrol, windup, strike, and stagger.",
    backdrop: { ...BIOME_FOUNDRY },
    cadence: { fps: 12, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      { id: "en-charger", label: "Charger", kind: "blink-sprite", spriteRelPath: "blink/enemy-charger-anim.png", frameCount: 4, role: "rival", scale: 1.22, canvasW: 225, startX: 0.30, endX: 0.68, startZ: 0.64, endZ: 0.64, flipX: 1, hopAmp: 6, motionProfile: "enemy-patrol-strike", accentColor: "#facc15", storyGoal: "Patrol, windup, strike lunge" },
    ],
    props: [],
  },
]);

function readJsonIfExists(filePath) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {}
  return null;
}

function syncBlinkAnimationLab({ store, blinkAssetsDir = "", projectId = BLINK_LAB_PROJECT_ID } = {}) {
  if (!store) throw Object.assign(new Error("Project store is required"), { statusCode: 500 });
  const rootDir = resolveBlinkAssetsDir(blinkAssetsDir);
  if (!fs.existsSync(rootDir)) {
    throw Object.assign(new Error(`Blink assets directory unavailable: ${rootDir}`), { statusCode: 404 });
  }

  let proj = store.getProject(projectId);
  if (!proj) {
    proj = store.createProject({
      id: projectId,
      title: "Blink the End — Full Animation Lab",
      topic: "Isolated, manually tweakable rigs, sprites, bosses, and action reels from Blink the End",
      format: "16:9",
      tags: ["blink-the-end", "animation-lab", "manual-studio"],
    });
  }

  const assetsDir = proj.assetsDir;
  fs.mkdirSync(assetsDir, { recursive: true });

  const imported = { rigs: 0, sprites: 0, biomes: 0, backdrops: 0, props: 0, skipped: [] };

  for (const rel of BLINK_LAB_BIOMES) {
    try {
      importBlinkAssetToProject({
        projectAssetsDir: assetsDir,
        assetType: "biome",
        relPath: rel,
        createSceneMap: false,
        format: "16:9",
        blinkAssetsDir: rootDir,
      });
      imported.biomes += 1;
    } catch (err) {
      imported.skipped.push({ type: "biome", id: rel, error: err.message });
    }
  }

  for (const rigId of BLINK_LAB_RIGS) {
    try {
      importBlinkAssetToProject({
        projectAssetsDir: assetsDir,
        assetType: "rig",
        rigId,
        format: "16:9",
        blinkAssetsDir: rootDir,
      });
      imported.rigs += 1;
    } catch (err) {
      imported.skipped.push({ type: "rig", id: rigId, error: err.message });
    }
  }

  for (const rel of BLINK_LAB_SPRITES) {
    try {
      importBlinkAssetToProject({
        projectAssetsDir: assetsDir,
        assetType: "animatedSprite",
        relPath: rel,
        format: "16:9",
        blinkAssetsDir: rootDir,
      });
      imported.sprites += 1;
    } catch (err) {
      imported.skipped.push({ type: "animatedSprite", id: rel, error: err.message });
    }
  }

  for (const rel of BLINK_LAB_BACKDROPS) {
    try {
      importBlinkAssetToProject({
        projectAssetsDir: assetsDir,
        assetType: "backdrop",
        relPath: rel,
        createSceneMap: false,
        format: "16:9",
        blinkAssetsDir: rootDir,
      });
      imported.backdrops += 1;
    } catch (err) {
      imported.skipped.push({ type: "backdrop", id: rel, error: err.message });
    }
  }

  for (const rel of BLINK_LAB_PROPS) {
    try {
      importBlinkAssetToProject({
        projectAssetsDir: assetsDir,
        assetType: "prop",
        relPath: rel,
        format: "16:9",
        blinkAssetsDir: rootDir,
      });
      imported.props += 1;
    } catch (err) {
      imported.skipped.push({ type: "prop", id: rel, error: err.message });
    }
  }

  const rigCache = {};
  for (const rigId of BLINK_LAB_RIGS) {
    const rel = `rigs/${rigId}-rig.json`;
    const parsed = readJsonIfExists(path.join(assetsDir, rel));
    if (parsed) rigCache[rel] = parsed;
  }

  const storyboardScenes = [];
  const syncedScenes = [];

  for (const raw of BLINK_LAB_SCENES) {
    const spec = normalizeManualSceneSpec(raw, { defaultFormat: "16:9" });
    const html = buildManualSceneHtml(spec, { rigsByRelPath: rigCache });
    const htmlSrc = `manual-${spec.sceneId}.html`;
    fs.writeFileSync(path.join(assetsDir, htmlSrc), html, "utf8");
    store.saveManualScene(projectId, spec.sceneId, spec);
    syncedScenes.push({ sceneId: spec.sceneId, title: spec.title, htmlSrc, actorCount: spec.actors.length, durationSec: spec.durationSec });
    storyboardScenes.push({
      id: spec.sceneId,
      chapter: spec.title,
      narration: spec.narration,
      pauseAfterSec: 0.25,
      transition: "cut",
      visual: {
        type: "motion-html",
        template: "custom",
        htmlSrc,
        title: spec.title,
        durationSec: spec.durationSec,
      },
    });
  }

  const existingSb = (proj && proj.storyboard) || {};
  const nextSb = {
    ...existingSb,
    title: "Blink the End — Full Animation Lab",
    format: "16:9",
    fps: 30,
    scenes: storyboardScenes,
  };
  store.saveStoryboard(projectId, nextSb);

  return {
    ok: true,
    projectId,
    sceneCount: syncedScenes.length,
    scenes: syncedScenes,
    imported,
    blinkAssetsDir: rootDir,
  };
}

module.exports = {
  BLINK_LAB_PROJECT_ID,
  BLINK_LAB_RIGS,
  BLINK_LAB_SPRITES,
  BLINK_LAB_BIOMES,
  BLINK_LAB_BACKDROPS,
  BLINK_LAB_PROPS,
  BLINK_LAB_SCENES,
  syncBlinkAnimationLab,
};
