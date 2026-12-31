"use strict";

/**
 * Reusable Cel-Sheet YouTube Shorts Series Engine (apps/video-studio/lib/cel-series-engine.js).
 *
 * Follows aquarium-series.js and versus-series.js patterns on top of the normalized
 * schemaVersion 2 cel-sheet pipeline shared with Blink the End:
 *   - Persistent series state at <seriesDir>/state.json
 *   - 6-beat (25-38s) 9:16 retention structure with Beat 1 hook <= 12 words
 *   - >= 3 distinct backdrops per episode, zero promo outro, shorts-pop captions
 *   - Multi-speaker voice overrides driven by shared/cel-sheet/cast-registry.json
 *   - Project-local asset snapshots (cel-sheets + backdrops) for immutable renders
 *   - Single-beat reroll regenerating ONLY that beat's HTML stage
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const { loadShared } = require("./shared-loader");
const celSlopEngine = require("./cel-slop-engine");
const { importBlinkAssetToProject, resolveBlinkAssetsDir } = require("./blink-asset-bridge");
const celSheetSdk = loadShared("cel-sheet");

const CEL_SERIES_ID = "blink-cel-shorts";
const CEL_SERIES_NAME = "Blink Cel Shorts";

const DEFAULT_CEL_ROOT = process.env.CEL_STORE_ROOT
  ? path.resolve(process.env.CEL_STORE_ROOT)
  : path.join(os.homedir(), ".cluster", "data", "cel-sheets");

const PREMISE_BANK = Object.freeze([
  {
    id: "blink-too-far",
    title: "When Your Blink Lands Too Far",
    subtitle: "Marcy vs Arthur on a tight rooftop ledge",
    cast: ["hero-marcy", "hero-arthur", "enemy-charger"],
    fxIds: ["fx-blink-burst", "fx-slash-arc"],
    beats: [
      {
        id: "s01-hook",
        chapter: "Hook",
        headline: "WRONG LEDGE!",
        speaker: "hero-marcy",
        mode: "cel-stage",
        actors: ["hero-marcy", "hero-arthur"],
        clipA: "blink",
        clipB: "idle",
        fxId: "fx-blink-burst",
        bgPlate: "plate-rooftop.svg",
        accent: "#38bdf8",
        mood: "#263f63",
        durationSec: 4.2,
        narration: "I aimed for the crate and blinked into chaos.",
        actions: [{ type: "blink", actor: "A", keyword: "blinked", clip: "blink", fxId: "fx-blink-burst" }],
        sfx: "sparkle",
        keyword: "blinked",
      },
      {
        id: "s02-escalate",
        chapter: "Escalation",
        headline: "HE SAW US!",
        speaker: "hero-arthur",
        mode: "cel-stage",
        actors: ["hero-arthur", "enemy-charger"],
        clipA: "run",
        clipB: "charge",
        fxId: "fx-slash-arc",
        bgPlate: "plate-courtyard.svg",
        accent: "#f59e0b",
        mood: "#3a2e4f",
        durationSec: 4.8,
        narration: "Wait, why is the Charger staring right at your shiny new wrench?",
        actions: [{ type: "runTo", actor: "B", keyword: "Charger", clip: "charge" }],
        sfx: "footstep",
        keyword: "Charger",
      },
      {
        id: "s03-cutaway",
        chapter: "Gameplay Cutaway",
        headline: "REAL ENGINE!",
        speaker: "hero-marcy",
        mode: "game-cutaway",
        actors: ["hero-marcy", "enemy-charger"],
        clipA: "run",
        clipB: "run",
        fxId: "fx-slash-arc",
        bgPlate: "plate-arena.svg",
        accent: "#22d3ee",
        mood: "#1e3a5f",
        durationSec: 5.0,
        narration: "No panic! One timed dash through the lane resets the whole fight!",
        actions: [{ type: "slash", actor: "A", keyword: "dash", clip: "slash", fxId: "fx-slash-arc" }],
        sfx: "impact",
        keyword: "dash",
      },
      {
        id: "s04-counter",
        chapter: "Counter",
        headline: "BONK TIME!",
        speaker: "hero-arthur",
        mode: "cel-stage",
        actors: ["hero-arthur", "enemy-charger"],
        clipA: "slash",
        clipB: "hit",
        fxId: "fx-slash-arc",
        bgPlate: "plate-courtyard.svg",
        accent: "#f97316",
        mood: "#3b2f3d",
        durationSec: 4.6,
        narration: "My turn. Hold still while I test this heavyweight swing right now.",
        actions: [{ type: "slash", actor: "A", keyword: "swing", clip: "slash", fxId: "fx-slash-arc" }],
        sfx: "impact",
        keyword: "swing",
      },
      {
        id: "s05-twist",
        chapter: "Twist",
        headline: "WHOOPS!",
        speaker: "hero-marcy",
        mode: "cel-stage",
        actors: ["hero-marcy", "hero-arthur"],
        clipA: "jump",
        clipB: "victory",
        fxId: "fx-blink-burst",
        bgPlate: "plate-rooftop.svg",
        accent: "#38bdf8",
        mood: "#263f63",
        durationSec: 4.4,
        narration: "Great hit! You also launched my lunch straight off the tower roof.",
        actions: [{ type: "spawnFx", actor: "A", keyword: "launched", fxId: "fx-blink-burst" }],
        sfx: "pop",
        keyword: "launched",
      },
      {
        id: "s06-loop",
        chapter: "Payoff Loop",
        headline: "SAME LEDGE!",
        speaker: "hero-arthur",
        mode: "cel-stage",
        actors: ["hero-marcy", "hero-arthur"],
        clipA: "blink",
        clipB: "idle",
        fxId: "fx-blink-burst",
        bgPlate: "plate-rooftop.svg",
        accent: "#facc15",
        mood: "#263f63",
        durationSec: 4.2,
        narration: "Go blink after it before the birds claim that sandwich forever!",
        actions: [{ type: "blink", actor: "A", keyword: "blink", clip: "blink", fxId: "fx-blink-burst" }],
        sfx: "hop",
        keyword: "blink",
      },
    ],
  },
  {
    id: "lexi-speed-run",
    title: "Lexi Breaks the Hallway Record",
    subtitle: "Sprint timing vs Miller's stubborn drone",
    cast: ["hero-lexi", "hero-miller", "enemy-swarmer"],
    fxIds: ["fx-blink-burst", "fx-slash-arc"],
    beats: [
      { id: "s01-hook", chapter: "Hook", headline: "NO BRAKES!", speaker: "hero-lexi", mode: "cel-stage", actors: ["hero-lexi", "hero-miller"], clipA: "run", clipB: "idle", fxId: "fx-blink-burst", bgPlate: "plate-rooftop.svg", accent: "#22d3ee", mood: "#1f3d5a", durationSec: 4.2, narration: "Miller swore nobody could clear this hallway under five seconds.", actions: [{ type: "runTo", actor: "A", keyword: "hallway", clip: "run" }], sfx: "hop", keyword: "hallway" },
      { id: "s02-escalate", chapter: "Escalation", headline: "WAIT WHAT?", speaker: "hero-miller", mode: "cel-stage", actors: ["hero-miller", "enemy-swarmer"], clipA: "idle", clipB: "run", fxId: "fx-slash-arc", bgPlate: "plate-courtyard.svg", accent: "#a78bfa", mood: "#2d2a54", durationSec: 4.6, narration: "That test count definitely did not include the loose swarmer squad!", actions: [{ type: "spawnFx", actor: "B", keyword: "swarmer", fxId: "fx-slash-arc" }], sfx: "pop", keyword: "swarmer" },
      { id: "s03-cutaway", chapter: "Gameplay Cutaway", headline: "LIVE RUN!", speaker: "hero-lexi", mode: "game-cutaway", actors: ["hero-lexi", "enemy-swarmer"], clipA: "run", clipB: "run", fxId: "fx-slash-arc", bgPlate: "plate-arena.svg", accent: "#22d3ee", mood: "#1a3552", durationSec: 5.0, narration: "Watch the real arena physics when I thread right between them.", actions: [{ type: "slash", actor: "A", keyword: "thread", clip: "slash", fxId: "fx-slash-arc" }], sfx: "impact", keyword: "thread" },
      { id: "s04-counter", chapter: "Dodge", headline: "CLEAN SLIP!", speaker: "hero-lexi", mode: "cel-stage", actors: ["hero-lexi", "enemy-swarmer"], clipA: "blink", clipB: "hit", fxId: "fx-blink-burst", bgPlate: "plate-courtyard.svg", accent: "#38bdf8", mood: "#1f3d5a", durationSec: 4.6, narration: "Blink past the lunge and bounce straight to the finish gate.", actions: [{ type: "blink", actor: "A", keyword: "Blink", clip: "blink", fxId: "fx-blink-burst" }], sfx: "sparkle", keyword: "Blink" },
      { id: "s05-twist", chapter: "Twist", headline: "4.8 SECONDS!", speaker: "hero-miller", mode: "cel-stage", actors: ["hero-lexi", "hero-miller"], clipA: "victory", clipB: "idle", fxId: "fx-slash-arc", bgPlate: "plate-arena.svg", accent: "#facc15", mood: "#2d2a54", durationSec: 4.5, narration: "Four point eight! You broke the clock and my spare coffee mug.", actions: [{ type: "spawnFx", actor: "A", keyword: "clock", fxId: "fx-slash-arc" }], sfx: "chime", keyword: "clock" },
      { id: "s06-loop", chapter: "Payoff Loop", headline: "REMATCH!", speaker: "hero-lexi", mode: "cel-stage", actors: ["hero-lexi", "hero-miller"], clipA: "run", clipB: "idle", fxId: "fx-blink-burst", bgPlate: "plate-rooftop.svg", accent: "#22d3ee", mood: "#1f3d5a", durationSec: 4.2, narration: "Reset the timer because I can beat that record with no brakes.", actions: [{ type: "runTo", actor: "A", keyword: "timer", clip: "run" }], sfx: "footstep", keyword: "timer" },
    ],
  },
]);

function loadSeriesState(seriesDir) {
  const fp = path.join(seriesDir, "state.json");
  if (fs.existsSync(fp)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
      return {
        seriesId: CEL_SERIES_ID,
        nextEpisodeNumber: Number(parsed.nextEpisodeNumber) || 1,
        usedPremiseIds: Array.isArray(parsed.usedPremiseIds) ? parsed.usedPremiseIds : [],
        castRoster: Array.isArray(parsed.castRoster) ? parsed.castRoster : [],
        sharedBackdrops: Array.isArray(parsed.sharedBackdrops) ? parsed.sharedBackdrops : [],
        episodes: Array.isArray(parsed.episodes) ? parsed.episodes : [],
      };
    } catch {}
  }
  return {
    seriesId: CEL_SERIES_ID,
    nextEpisodeNumber: 1,
    usedPremiseIds: [],
    castRoster: [],
    sharedBackdrops: [],
    episodes: [],
  };
}

function saveSeriesState(seriesDir, state) {
  fs.mkdirSync(seriesDir, { recursive: true });
  const fp = path.join(seriesDir, "state.json");
  const tmp = `${fp}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, fp);
  return state;
}

function writeFallbackBackdropSvg(destPath, name, palette) {
  const [c1, c2, accent] = palette;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs>
  <rect width="1080" height="1920" fill="url(#g)"/>
  <circle cx="820" cy="340" r="190" fill="${accent}" opacity="0.22"/>
  <path d="M0 1320 L180 1190 L380 1280 L640 1120 L890 1240 L1080 1160 L1080 1920 L0 1920 Z" fill="#172336" opacity="0.72"/>
  <rect x="0" y="1380" width="1080" height="540" fill="#101827" opacity="0.88"/>
  <line x1="0" y1="1380" x2="1080" y2="1380" stroke="${accent}" stroke-width="6" opacity="0.65"/>
</svg>`;
  fs.writeFileSync(destPath, svg, "utf8");
  return name;
}

function ensureBackdropPlate(plateName, assetsDir, blinkAssetsDir) {
  const safeName = path.basename(String(plateName || "plate-rooftop.svg"));
  const destDir = path.join(assetsDir, "blink");
  fs.mkdirSync(destDir, { recursive: true });
  const destPath = path.join(destDir, safeName);
  if (fs.existsSync(destPath)) return `blink/${safeName}`;

  const palettes = {
    "plate-rooftop.svg": ["#3a5a85", "#1f324d", "#38bdf8"],
    "plate-courtyard.svg": ["#4f3d6b", "#241d38", "#f59e0b"],
    "plate-arena.svg": ["#2f5d6e", "#172d3a", "#22d3ee"],
  };
  const resolvedBlink = resolveBlinkAssetsDir(blinkAssetsDir);
  const blinkCandidates = [
    path.join(resolvedBlink, "cutscene-rooftop.jpg"),
    path.join(resolvedBlink, "arena-floor.png"),
  ];
  if (!safeName.endsWith(".svg")) {
    for (const c of blinkCandidates) {
      if (fs.existsSync(c)) {
        fs.copyFileSync(c, destPath);
        return `blink/${safeName}`;
      }
    }
  }
  writeFallbackBackdropSvg(destPath, safeName, palettes[safeName] || ["#334e70", "#1e293b", "#38bdf8"]);
  return `blink/${safeName}`;
}

function inspectCelSeriesReadiness({ celRoot = DEFAULT_CEL_ROOT, blinkAssetsDir = "", seriesDir = "" } = {}) {
  const sheets = celSlopEngine.listCelSheets(celRoot);
  const qaPassing = sheets.filter((s) => s.qaPass === true);
  const registryPath = fs.existsSync(path.join(celRoot, "cast-registry.json"))
    ? path.join(celRoot, "cast-registry.json")
    : celSheetSdk.CAST_REGISTRY_PATH;
  const registry = celSheetSdk.loadCastRegistry(registryPath);
  const resolvedBlink = resolveBlinkAssetsDir(blinkAssetsDir);
  let backdropCount = 0;
  if (fs.existsSync(resolvedBlink)) {
    try {
      backdropCount = fs.readdirSync(resolvedBlink).filter((f) => /^(cutscene-|briefing-|arena-floor)/i.test(f)).length;
    } catch {}
  }
  const state = seriesDir ? loadSeriesState(seriesDir) : null;
  const usedSet = new Set((state && state.usedPremiseIds) || []);
  return {
    totalSheets: sheets.length,
    qaPassingCount: qaPassing.length,
    qaPassingIds: qaPassing.map((s) => s.id),
    castRegistryCount: Object.keys((registry && registry.entries) || {}).length,
    blinkBackdropCount: backdropCount,
    totalPremises: PREMISE_BANK.length,
    unusedPremiseCount: PREMISE_BANK.filter((p) => !usedSet.has(p.id)).length,
  };
}

function pickPremise(premiseId, state) {
  if (premiseId) {
    const found = PREMISE_BANK.find((p) => p.id === premiseId);
    if (found) return found;
  }
  const used = new Set((state && state.usedPremiseIds) || []);
  return PREMISE_BANK.find((p) => !used.has(p.id)) || PREMISE_BANK[0];
}

function buildBeatScene(beat, idx, { registry, assetsDir, blinkAssetsDir, qaPassMap, width, height }) {
  const scId = beat.id || `s${String(idx + 1).padStart(2, "0")}`;
  const htmlFile = `cel-${scId}.html`;
  const activeActors = Array.isArray(beat.actors) && beat.actors.length ? beat.actors : ["hero-marcy", "hero-arthur"];
  const speakerId = beat.speaker || activeActors[0];
  const spBinding = celSheetSdk.resolveShortsCastBinding(registry, speakerId);
  const bgRel = ensureBackdropPlate(beat.bgPlate || beat.bgImage || "plate-rooftop.svg", assetsDir, blinkAssetsDir);
  const fxId = beat.fxId !== undefined ? beat.fxId : "fx-slash-arc";
  const motionCues = beat.sfx
    ? [{ id: `${scId}-sfx-0`, keyword: beat.keyword || "", action: beat.sfx, sfx: beat.sfx, gainDb: -4, defaultProg: 0.45 }]
    : [];

  const html = celSlopEngine.buildCelSlopStageHtml(
    { ...beat, id: scId, durationSec: Number(beat.durationSec) || 4.5 },
    {
      mode: beat.mode || "cel-stage",
      actorA: { id: activeActors[0], clip: beat.clipA || "run" },
      actorB: activeActors[1] ? { id: activeActors[1], clip: beat.clipB || "idle" } : null,
      fxId,
      bgImage: bgRel,
      accent: beat.accent || spBinding.speechAccent || "#38bdf8",
      mood: beat.mood || "#263f63",
      actions: Array.isArray(beat.actions) ? beat.actions : [],
      shots: beat.shots,
      qaPassMap,
      width,
      height,
    }
  );
  fs.writeFileSync(path.join(assetsDir, htmlFile), html, "utf8");

  return {
    id: scId,
    chapter: beat.chapter || `Beat ${idx + 1}`,
    speaker: speakerId,
    emotion: beat.emotion || spBinding.defaultEmotion || "playful",
    speed: Number(beat.speed || spBinding.speed) || 0.96,
    seed: 42,
    showOutroStrip: false,
    durationSec: Number(beat.durationSec) || 4.5,
    narration: String(beat.narration || ""),
    voice: {
      voiceId: spBinding.voiceId,
      mode: spBinding.voiceMode,
      speed: spBinding.speed,
      emotion: beat.emotion || spBinding.defaultEmotion,
    },
    visual: {
      type: "motion-html",
      template: "custom",
      htmlSrc: htmlFile,
      engine: "cel-series",
      mode: beat.mode || "cel-stage",
      bgImage: bgRel,
      celActors: activeActors,
      fxId,
      motionCues,
    },
    _meta: {
      headline: beat.headline || "",
      clipA: beat.clipA || "run",
      clipB: beat.clipB || "idle",
      actions: Array.isArray(beat.actions) ? beat.actions : [],
      shots: beat.shots || null,
      accent: beat.accent || spBinding.speechAccent || "#38bdf8",
      mood: beat.mood || "#263f63",
      bgPlate: beat.bgPlate || beat.bgImage || "plate-rooftop.svg",
      sfx: beat.sfx || "",
      keyword: beat.keyword || "",
    },
  };
}

function scaffoldCelSeriesEpisode({
  store,
  seriesDir,
  premiseId = "",
  customBeats = null,
  episodeNumber = null,
  projectId = "",
  title = "",
  format = "9:16",
  cast = null,
  voice = {},
  celRoot = DEFAULT_CEL_ROOT,
  blinkAssetsDir = "",
} = {}) {
  const state = loadSeriesState(seriesDir);
  const premise = pickPremise(premiseId, state);
  const ep = Number.isFinite(Number(episodeNumber)) && Number(episodeNumber) > 0
    ? Math.round(Number(episodeNumber))
    : Number(state.nextEpisodeNumber || 1);
  const fmt = format === "16:9" ? "16:9" : "9:16";
  const width = fmt === "16:9" ? 1280 : 1080;
  const height = fmt === "16:9" ? 720 : 1920;
  const beats = Array.isArray(customBeats) && customBeats.length ? customBeats : premise.beats;
  const pid = projectId || `${CEL_SERIES_ID}-ep${String(ep).padStart(2, "0")}-${premise.id}`;
  const epTitle = title || `${premise.title} (Ep ${ep})`;

  let project = null;
  try { project = store.getProject(pid); } catch {}
  if (!project) {
    project = store.createProject({
      id: pid,
      title: epTitle,
      topic: epTitle,
      input: premise.subtitle,
      format: fmt,
      tags: ["Shorts", "BlinkTheEnd", "CelAnimation", "IndieGame"],
      description: `${epTitle} — Blink the End normalized cel-sheet Shorts series. #Shorts #CelAnimation #BlinkTheEnd`,
    });
  }

  const regPath = fs.existsSync(path.join(celRoot, "cast-registry.json"))
    ? path.join(celRoot, "cast-registry.json")
    : celSheetSdk.CAST_REGISTRY_PATH;
  const registry = celSheetSdk.loadCastRegistry(regPath);

  const celIdsNeeded = new Set(Array.isArray(cast) && cast.length ? cast : (premise.cast || []));
  for (const fx of premise.fxIds || []) celIdsNeeded.add(fx);
  for (const b of beats) {
    for (const a of Array.isArray(b.actors) ? b.actors : []) celIdsNeeded.add(a);
    if (b.fxId) celIdsNeeded.add(b.fxId);
  }

  const snapshots = [];
  const qaPassMap = {};
  for (const celId of celIdsNeeded) {
    try {
      const imp = importBlinkAssetToProject({
        projectAssetsDir: project.assetsDir,
        assetType: "celSheet",
        celId,
        blinkAssetsDir,
        celRoot,
      });
      qaPassMap[celId] = imp.qaPass;
      snapshots.push({ celId, manifestRelPath: imp.manifestRelPath, qaPass: imp.qaPass });
    } catch (err) {
      snapshots.push({ celId, error: err.message, qaPass: null });
    }
  }

  const scenes = beats.map((b, idx) =>
    buildBeatScene(b, idx, { registry, assetsDir: project.assetsDir, blinkAssetsDir, qaPassMap, width, height })
  );
  const bgSet = new Set(scenes.map((s) => s.visual.bgImage).filter(Boolean));
  const totalDur = Number(scenes.reduce((sum, s) => sum + (Number(s.durationSec) || 0), 0).toFixed(2));

  const storyboard = {
    version: 1,
    id: pid,
    title: epTitle,
    format: fmt,
    width,
    height,
    fps: 30,
    style: "cel-slop-12fps",
    series: {
      id: CEL_SERIES_ID,
      name: CEL_SERIES_NAME,
      episodeNumber: ep,
      premiseId: premise.id,
    },
    captions: { burnIn: true, style: "shorts-pop" },
    closingLoop: { enabled: fmt === "16:9", requireSubscribeCta: false, requireIdeaPrompt: false },
    voice: {
      mode: voice.mode || "baseline",
      voiceId: voice.voiceId || "default",
      speed: Number(voice.speed) || 0.96,
    },
    voiceLock: { enforce: true, anchorSeed: 42, allowPitchShift: false },
    lifeRules: {
      enforce: true,
      enforceSpatialGrounding: true,
      minDepthPlanes: 3,
      minLivingActors: 1,
      minEcosystemCount: 0,
      minInteractions: 0,
      minHeroDof: 2,
    },
    scenes,
  };

  store.saveStoryboard(pid, storyboard);

  if (!state.episodes.some((e) => e.projectId === pid)) {
    state.episodes.push({
      episodeNumber: ep,
      premiseId: premise.id,
      projectId: pid,
      title: epTitle,
      durationSec: totalDur,
      backdropCount: bgSet.size,
      createdAt: new Date().toISOString(),
    });
    state.nextEpisodeNumber = Math.max(Number(state.nextEpisodeNumber || 1), ep + 1);
    if (!state.usedPremiseIds.includes(premise.id)) state.usedPremiseIds.push(premise.id);
    const rosterSet = new Set([...(state.castRoster || []), ...Array.from(celIdsNeeded)]);
    state.castRoster = Array.from(rosterSet);
    const bdSet = new Set([...(state.sharedBackdrops || []), ...Array.from(bgSet)]);
    state.sharedBackdrops = Array.from(bdSet);
    saveSeriesState(seriesDir, state);
  }

  return {
    ok: true,
    episode: { episodeNumber: ep, premiseId: premise.id, projectId: pid, title: epTitle, durationSec: totalDur, backdropCount: bgSet.size },
    projectId: pid,
    storyboard,
    snapshots,
  };
}

function rerollCelSeriesBeat({ store, projectId, sceneId, beatPatch = {}, celRoot = DEFAULT_CEL_ROOT, blinkAssetsDir = "" } = {}) {
  if (!projectId || !sceneId) {
    throw Object.assign(new Error("projectId and sceneId are required"), { statusCode: 400 });
  }
  const project = store.getProject(projectId);
  if (!project) {
    throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
  }
  const sb = project.storyboard;
  if (!sb || !Array.isArray(sb.scenes)) {
    throw Object.assign(new Error(`Storyboard not found for '${projectId}'`), { statusCode: 404 });
  }
  const idx = sb.scenes.findIndex((s) => s.id === sceneId);
  if (idx === -1) {
    throw Object.assign(new Error(`Scene '${sceneId}' not found in '${projectId}'`), { statusCode: 404 });
  }
  const prev = sb.scenes[idx];
  const prevMeta = prev._meta || {};
  const merged = {
    id: prev.id,
    chapter: beatPatch.chapter !== undefined ? beatPatch.chapter : prev.chapter,
    headline: beatPatch.headline !== undefined ? beatPatch.headline : (prevMeta.headline || ""),
    narration: beatPatch.narration !== undefined ? beatPatch.narration : prev.narration,
    speaker: beatPatch.speaker !== undefined ? beatPatch.speaker : prev.speaker,
    mode: beatPatch.mode !== undefined ? beatPatch.mode : ((prev.visual && prev.visual.mode) || "cel-stage"),
    actors: beatPatch.actors !== undefined ? beatPatch.actors : ((prev.visual && prev.visual.celActors) || ["hero-marcy", "hero-arthur"]),
    clipA: beatPatch.clipA !== undefined ? beatPatch.clipA : (prevMeta.clipA || "run"),
    clipB: beatPatch.clipB !== undefined ? beatPatch.clipB : (prevMeta.clipB || "idle"),
    fxId: beatPatch.fxId !== undefined ? beatPatch.fxId : ((prev.visual && prev.visual.fxId) || "fx-slash-arc"),
    bgPlate: beatPatch.bgImage || beatPatch.bgPlate || prevMeta.bgPlate || path.basename((prev.visual && prev.visual.bgImage) || "plate-rooftop.svg"),
    accent: beatPatch.accent !== undefined ? beatPatch.accent : (prevMeta.accent || "#38bdf8"),
    mood: beatPatch.mood !== undefined ? beatPatch.mood : (prevMeta.mood || "#263f63"),
    durationSec: beatPatch.durationSec !== undefined ? Number(beatPatch.durationSec) : prev.durationSec,
    actions: beatPatch.actions !== undefined ? beatPatch.actions : (prevMeta.actions || []),
    shots: beatPatch.shots !== undefined ? beatPatch.shots : (prevMeta.shots || null),
    sfx: beatPatch.sfx !== undefined ? beatPatch.sfx : (prevMeta.sfx || ""),
    keyword: beatPatch.keyword !== undefined ? beatPatch.keyword : (prevMeta.keyword || ""),
  };

  const regPath = fs.existsSync(path.join(celRoot, "cast-registry.json"))
    ? path.join(celRoot, "cast-registry.json")
    : celSheetSdk.CAST_REGISTRY_PATH;
  const registry = celSheetSdk.loadCastRegistry(regPath);
  const qaPassMap = {};
  for (const cid of [...merged.actors, merged.fxId].filter(Boolean)) {
    const qaP = path.join(project.assetsDir, "cel-sheets", `${cid}-cel12-qa.json`);
    if (fs.existsSync(qaP)) {
      try { qaPassMap[cid] = Boolean(JSON.parse(fs.readFileSync(qaP, "utf8")).pass); } catch {}
    }
  }

  const rebuilt = buildBeatScene(merged, idx, {
    registry,
    assetsDir: project.assetsDir,
    blinkAssetsDir,
    qaPassMap,
    width: sb.width || 1080,
    height: sb.height || 1920,
  });
  sb.scenes[idx] = rebuilt;
  store.saveStoryboard(projectId, sb);
  return { ok: true, projectId, sceneId, htmlSrc: rebuilt.visual.htmlSrc, scene: rebuilt };
}

module.exports = {
  CEL_SERIES_ID,
  CEL_SERIES_NAME,
  DEFAULT_CEL_ROOT,
  PREMISE_BANK,
  loadSeriesState,
  saveSeriesState,
  inspectCelSeriesReadiness,
  scaffoldCelSeriesEpisode,
  rerollCelSeriesBeat,
};
