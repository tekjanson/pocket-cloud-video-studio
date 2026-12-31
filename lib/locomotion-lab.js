"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const { importBlinkAssetToProject, resolveBlinkAssetsDir } = require("./blink-asset-bridge");
const { normalizeManualSceneSpec, buildManualSceneHtml } = require("./manual-scene-compiler");

const LOCOMOTION_LAB_PROJECT_ID = "locomotion-biomechanics-lab";
const DEFAULT_CREATURE_RIGS_DIR = path.join(
  os.homedir(),
  ".cluster",
  "data",
  "video-studio",
  "projects",
  "engine-stress-forest-5cast",
  "assets",
  "rigs"
);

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
const BIOME_CONSERVATORY = Object.freeze({
  mode: "biome",
  skyRelPath: "blink/biomes/sky-boston-harbor.png",
  wallRelPath: "blink/biomes/wall-conservatory.png",
  floorRelPath: "blink/biomes/floor-conservatory.jpg",
  biomePreset: "conservatory",
});

const LOCOMOTION_BIOMES = Object.freeze([
  "biomes/sky-boston-harbor.png",
  "biomes/wall-courtyard.png",
  "biomes/floor-courtyard.jpg",
  "biomes/wall-foundry.png",
  "biomes/floor-foundry.jpg",
  "biomes/wall-conservatory.png",
  "biomes/floor-conservatory.jpg",
]);

const LOCOMOTION_LAB_SCENES = Object.freeze([
  {
    sceneId: "loco-human-run",
    title: "Biomechanics — Human Athletic Sprint (Marcy vs Real Run)",
    durationSec: 4.5,
    narration: "Isolated sprint comparing double-frequency absorption/flight bounce, forward lean, head stabilization, and elbow pump.",
    backdrop: { ...BIOME_COURTYARD },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      {
        id: "hero-marcy",
        label: "Marcy (Sprint)",
        kind: "rig",
        rigRelPath: "rigs/hero-marcy-rig.json",
        family: "hero_humanoid_25d",
        role: "protagonist",
        temperament: "wired",
        scale: 1.08,
        canvasW: 270,
        startX: 0.16,
        endX: 0.84,
        startZ: 0.64,
        endZ: 0.64,
        flipX: 1,
        hopAmp: 0,
        expression: "determined",
        motionProfile: "hero-run",
        gaitType: "biped-run",
        motionClipId: "human-sprint",
        weaponStyle: "twin-crescent",
        accentColor: "#38bdf8",
        storyGoal: "Authentic athletic human sprint cycle",
      },
    ],
    props: [],
  },
  {
    sceneId: "loco-human-walk",
    title: "Biomechanics — Human Natural Walk (Marcy vs Muybridge Walk)",
    durationSec: 4.5,
    narration: "Inverted-pendulum human walk with double-support overlap and relaxed arm counter-swing.",
    backdrop: { ...BIOME_COURTYARD },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      {
        id: "hero-marcy",
        label: "Marcy (Walk)",
        kind: "rig",
        rigRelPath: "rigs/hero-marcy-rig.json",
        family: "hero_humanoid_25d",
        role: "protagonist",
        temperament: "calm",
        scale: 1.08,
        canvasW: 270,
        startX: 0.22,
        endX: 0.78,
        startZ: 0.64,
        endZ: 0.64,
        flipX: 1,
        hopAmp: 0,
        expression: "calm",
        motionProfile: "hero-walk",
        gaitType: "biped-walk",
        motionClipId: "human-walk",
        weaponStyle: "none",
        accentColor: "#38bdf8",
        storyGoal: "Authentic inverted-pendulum walk cycle",
      },
    ],
    props: [],
  },
  {
    sceneId: "loco-mech-walk",
    title: "Biomechanics — Heavy Mech / Robot Walk (Arthur vs Robot Ref)",
    durationSec: 4.5,
    narration: "Hydraulic servo stride with trapezoidal easing, damped impact recoil settle, and level chassis stabilization.",
    backdrop: { ...BIOME_FOUNDRY },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      {
        id: "hero-arthur",
        label: "Arthur (Heavy Mech)",
        kind: "rig",
        rigRelPath: "rigs/hero-arthur-rig.json",
        family: "hero_humanoid_25d",
        role: "protagonist",
        temperament: "heavy",
        scale: 1.12,
        canvasW: 275,
        startX: 0.24,
        endX: 0.76,
        startZ: 0.64,
        endZ: 0.64,
        flipX: 1,
        hopAmp: 0,
        expression: "determined",
        motionProfile: "mech-walk",
        gaitType: "mech-heavy",
        motionClipId: "mech-walk",
        weaponStyle: "seismic-cleave",
        accentColor: "#f97316",
        storyGoal: "Weighted hydraulic robot walk with impact recoil",
      },
    ],
    props: [],
  },
  {
    sceneId: "loco-bug-tripod",
    title: "Biomechanics — Insect Hexapod Tripod Scurry (Beetle vs Real Beetle)",
    durationSec: 4.5,
    narration: "Six-legged alternating tripod gait keeping the carapace flat with fast swing recovery and active antennae.",
    backdrop: { ...BIOME_CONSERVATORY },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      {
        id: "beetle",
        label: "Beetle (Tripod)",
        kind: "rig",
        rigRelPath: "rigs/beetle-rig.json",
        family: "hexapod",
        role: "protagonist",
        temperament: "wired",
        scale: 1.18,
        canvasW: 300,
        startX: 0.20,
        endX: 0.80,
        startZ: 0.66,
        endZ: 0.66,
        flipX: 1,
        hopAmp: 0,
        expression: "alert",
        motionProfile: "bug-scurry",
        gaitType: "hexapod-tripod",
        motionClipId: "bug-tripod-scurry",
        weaponStyle: "none",
        accentColor: "#34d399",
        storyGoal: "Alternating A/B tripod insect locomotion",
      },
    ],
    props: [],
  },
  {
    sceneId: "loco-quadruped-bound",
    title: "Biomechanics — Quadruped Gallop / Bound (Squirrel vs Muybridge Horse)",
    durationSec: 4.5,
    narration: "Asymmetric gathered/extended quadruped bound pairing hind push-off with a traveling spinal flexion wave.",
    backdrop: { ...BIOME_CONSERVATORY },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      {
        id: "squirrel",
        label: "Squirrel (Bound)",
        kind: "rig",
        rigRelPath: "rigs/squirrel-rig.json",
        family: "quadruped",
        role: "protagonist",
        temperament: "wired",
        scale: 1.15,
        canvasW: 300,
        startX: 0.16,
        endX: 0.84,
        startZ: 0.66,
        endZ: 0.66,
        flipX: 1,
        hopAmp: 0,
        expression: "excited",
        motionProfile: "quadruped-bound",
        gaitType: "quadruped-bound",
        motionClipId: "quadruped-gallop",
        weaponStyle: "none",
        accentColor: "#f59e0b",
        storyGoal: "Asymmetric spine-flexing quadruped gallop",
      },
    ],
    props: [],
  },
  {
    sceneId: "loco-raptor-glide",
    title: "Biomechanics — Raptor Wingbeat & Glide (Owl)",
    durationSec: 4.5,
    narration: "Downstroke-delayed feathered wingbeat cycle with tucked trailing talons and counter-pitched head stabilization.",
    backdrop: { ...BIOME_COURTYARD },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      {
        id: "owl",
        label: "Owl (Wingbeat)",
        kind: "rig",
        rigRelPath: "rigs/owl-rig.json",
        family: "raptor",
        role: "protagonist",
        temperament: "calm",
        scale: 1.05,
        canvasW: 290,
        startX: 0.18,
        endX: 0.82,
        startZ: 0.56,
        endZ: 0.56,
        flipX: 1,
        hopAmp: 0,
        expression: "calm",
        motionProfile: "moth-hover",
        motionClipId: "raptor-wingbeat-glide",
        weaponStyle: "none",
        accentColor: "#a78bfa",
        storyGoal: "Smooth raptor wingbeat-glide cycle",
      },
    ],
    props: [],
  },
  {
    sceneId: "loco-hopper-leap",
    title: "Biomechanics — Amphibian Crouch & Leap (Toad)",
    durationSec: 4.5,
    narration: "Crouch-load, explosive hind extension leap, parabolic tuck, and landing squash absorption.",
    backdrop: { ...BIOME_CONSERVATORY },
    cadence: { fps: 15, hitStops: [] },
    camera: { shots: [{ id: "wide", atSec: 0, scale: 1.0, x: 0, y: 0 }] },
    fx: { snowfall: false, rain: false, speedLines: false, moodWash: "none" },
    actors: [
      {
        id: "toad",
        label: "Toad (Crouch Leap)",
        kind: "rig",
        rigRelPath: "rigs/toad-rig.json",
        family: "hopper",
        role: "protagonist",
        temperament: "calm",
        scale: 1.08,
        canvasW: 280,
        startX: 0.20,
        endX: 0.80,
        startZ: 0.66,
        endZ: 0.66,
        flipX: 1,
        hopAmp: 0,
        expression: "determined",
        motionProfile: "walk",
        motionClipId: "hopper-crouch-leap",
        weaponStyle: "none",
        accentColor: "#4ade80",
        storyGoal: "Ballistic amphibian crouch-and-leap cycle",
      },
    ],
    props: [],
  },
]);

function readJsonIfExists(fp) {
  try {
    if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, "utf8"));
  } catch {}
  return null;
}

function copyRigBundle(srcDir, dstDir, rigId) {
  if (!fs.existsSync(srcDir)) return { ok: false, error: `Source rigs dir missing: ${srcDir}` };
  fs.mkdirSync(dstDir, { recursive: true });
  const prefix = `${rigId}-`;
  const files = fs.readdirSync(srcDir).filter((f) => f.startsWith(prefix) && !f.endsWith("-hd.json"));
  if (!files.includes(`${rigId}-rig.json`)) {
    return { ok: false, error: `Rig manifest missing: ${rigId}-rig.json` };
  }
  for (const f of files) {
    const src = path.join(srcDir, f);
    if (fs.statSync(src).isFile()) {
      fs.copyFileSync(src, path.join(dstDir, f));
    }
  }
  return { ok: true, count: files.length };
}

function syncLocomotionLab({
  store,
  blinkAssetsDir = "",
  creatureRigsDir = DEFAULT_CREATURE_RIGS_DIR,
  projectId = LOCOMOTION_LAB_PROJECT_ID,
} = {}) {
  if (!store) throw Object.assign(new Error("Project store is required"), { statusCode: 500 });
  const rootDir = resolveBlinkAssetsDir(blinkAssetsDir);

  let proj = store.getProject(projectId);
  if (!proj) {
    proj = store.createProject({
      id: projectId,
      title: "Cross-Species Locomotion & Biomechanics Lab",
      topic: "Side-by-side training lab comparing human, robot/mech, insect tripod, and quadruped rigs against real-world motion references",
      format: "16:9",
      tags: ["biomechanics", "locomotion-lab", "manual-studio"],
    });
  }

  const assetsDir = proj.assetsDir;
  fs.mkdirSync(assetsDir, { recursive: true });
  const outRigsDir = path.join(assetsDir, "rigs");
  fs.mkdirSync(outRigsDir, { recursive: true });

  const imported = { rigs: 0, biomes: 0, props: 0, skipped: [] };

  for (const rel of LOCOMOTION_BIOMES) {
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

  for (const rigId of ["hero-marcy", "hero-arthur"]) {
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

  for (const rigId of ["beetle", "squirrel", "owl", "toad"]) {
    const res = copyRigBundle(creatureRigsDir, outRigsDir, rigId);
    if (res.ok) imported.rigs += 1;
    else imported.skipped.push({ type: "rig", id: rigId, error: res.error });
  }

  const rigCache = {};
  for (const rigId of ["hero-marcy", "hero-arthur", "beetle", "squirrel", "owl", "toad"]) {
    const rel = `rigs/${rigId}-rig.json`;
    const parsed = readJsonIfExists(path.join(assetsDir, rel));
    if (parsed) rigCache[rel] = parsed;
  }

  const storyboardScenes = [];
  const syncedScenes = [];
  for (const raw of LOCOMOTION_LAB_SCENES) {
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
  store.saveStoryboard(projectId, {
    ...existingSb,
    title: "Cross-Species Locomotion & Biomechanics Lab",
    format: "16:9",
    fps: 30,
    scenes: storyboardScenes,
  });

  return {
    ok: true,
    projectId,
    sceneCount: syncedScenes.length,
    scenes: syncedScenes,
    imported,
  };
}

module.exports = {
  LOCOMOTION_LAB_PROJECT_ID,
  LOCOMOTION_LAB_SCENES,
  syncLocomotionLab,
};
