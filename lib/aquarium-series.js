"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const AQUARIUM_SERIES_ID = "aquarium-dad-jokes";
const AQUARIUM_SERIES_NAME = "Tank Comedy Night";
const AQUARIUM_HUMOR_POLICY = "cute-dad-jokes-only";

const DEFAULT_AQUARIUM_REPO_URL = "https://github.com/example/pocket-cloud-video-studio";
const DEFAULT_AQUARIUM_BRAND = Object.freeze({
  githubHandle: "example",
  displayHandle: "@example",
  repoUrl: DEFAULT_AQUARIUM_REPO_URL,
  displayRepoUrl: "github.com/example/pocket-cloud-video-studio",
  spokenHandle: "tech janson",
});

const AQUARIUM_TANK_PLATES = Object.freeze({
  wide: "bg-tank-wide.jpg",
  sandbar: "bg-tank-sandbar-stage.jpg",
  coral: "bg-tank-coral-lounge.jpg",
  glass: "bg-tank-glass-corner.jpg",
  fgFrame: "fg-tank-kelp-coral.png",
  thumbnail: "thumb-hero.jpg",
});

const AQUARIUM_CAST = Object.freeze({
  clownfish: {
    id: "clownfish",
    name: "Clownfish",
    anatomy: "fish",
    kind: "hero",
    mode: "living-mesh",
    sprite: "char-clownfish.png",
    files: ["char-clownfish.png"],
    defaultZone: "wide",
  },
  barreleye: {
    id: "barreleye",
    name: "Pacific Barreleye",
    anatomy: "fish",
    kind: "hero",
    mode: "living-mesh",
    sprite: "char-barreleye-glide.png",
    files: ["char-barreleye-glide.png"],
    defaultZone: "coral",
  },
  dumbo: {
    id: "dumbo",
    name: "Dumbo Octopus",
    anatomy: "cephalopod",
    kind: "hero",
    mode: "living-mesh",
    sprite: "char-dumbo-float.png",
    files: ["char-dumbo-float.png"],
    defaultZone: "coral",
  },
  "yeti-crab": {
    id: "yeti-crab",
    name: "Yeti Crab",
    anatomy: "crustacean",
    kind: "hero",
    mode: "rig",
    rigJson: "crab-rig.json",
    files: [
      "crab-body.png",
      "crab-left-claw.png",
      "crab-right-claw.png",
      "crab-legs-left.png",
      "crab-legs-right.png",
      "crab-rig.json",
    ],
    defaultZone: "sandbar",
  },
  "mantis-shrimp": {
    id: "mantis-shrimp",
    name: "Peacock Mantis Shrimp",
    anatomy: "crustacean",
    kind: "hero",
    mode: "rig",
    rigJson: "mantis-rig.json",
    files: [
      "mantis-body.png",
      "mantis-tail.png",
      "mantis-left-club.png",
      "mantis-right-club.png",
      "mantis-left-eye.png",
      "mantis-right-eye.png",
      "mantis-rig.json",
    ],
    defaultZone: "glass",
  },
  "reef-crab": {
    id: "reef-crab",
    name: "Reef Crab",
    anatomy: "crustacean",
    kind: "hero",
    mode: "rig",
    rigJson: "reef-crab-rig.json",
    files: [
      "reef-crab-body.png",
      "reef-crab-left-claw.png",
      "reef-crab-right-claw.png",
      "reef-crab-legs-left.png",
      "reef-crab-legs-right.png",
      "reef-crab-rig.json",
    ],
    defaultZone: "sandbar",
  },
  siphonophore: {
    id: "siphonophore",
    name: "Siphonophore",
    anatomy: "colonial",
    kind: "ecosystem",
    mode: "living-mesh",
    sprite: "char-siphonophore.png",
    files: ["char-siphonophore.png"],
    defaultZone: "wide",
  },
  "vent-shrimp": {
    id: "vent-shrimp",
    name: "Vent Shrimp",
    anatomy: "crustacean",
    kind: "ecosystem",
    mode: "ecosystem-buddies",
    sprite: "char-vent-shrimp.png",
    files: ["char-vent-shrimp.png"],
    defaultZone: "wide",
  },
});

const REQUIRED_SERIES_ASSETS = Object.freeze(
  Array.from(
    new Set([
      ...Object.values(AQUARIUM_TANK_PLATES),
      ...Object.values(AQUARIUM_CAST).flatMap((c) => c.files || []),
    ])
  )
);

const DEFAULT_PRONUNCIATION_EXTRAS = Object.freeze({
  "github.com": "github dot com",
  example: "example user",
  "Orca-stra": "or-kuh-stra",
});

// Disallowed harsh/mean/preachy/AI-cliche patterns for our cute dad-joke-only policy.
const DISALLOWED_HUMOR_RE =
  /\b(?:stupid|idiot|loser|hate|shut up|kill|die|blood|murder|crap|damn|hell|sucks|stop paying|why pay|you're doing it wrong|game[- ]changer|revolutionize|synergy|delve into|genuinely magical|effortless)\b/i;

const DAD_JOKE_BANK = Object.freeze([
  {
    id: "fish-scales",
    chapter: "Fish Scales",
    zone: "wide",
    speaker: "clownfish",
    straightMan: "barreleye",
    introKeyword: "clownfish",
    setup: "Why are fish so easy to weigh?",
    punchline: "Because they have their own scales.",
    narration:
      "The clownfish asks why fish are so easy to weigh. [pause 0.25s] Because they have their own scales.",
    cueKeyword: "scales",
    reactionPop: "OWN SCALES!",
    kicker: "OPEN MIC",
    title: "Easy to Weigh",
    sfx: ["bubbles", "rimshot", "giggle_chime"],
    emotion: "warm",
    focusOrigin: { x: 52, y: 34 },
  },
  {
    id: "shellfish-crab",
    chapter: "Shellfish Snack",
    zone: "sandbar",
    speaker: "yeti-crab",
    straightMan: "reef-crab",
    introKeyword: "sandbar",
    setup: "Why would the reef crab not share his kelp snack?",
    punchline: "Because he was being a little shellfish.",
    narration:
      "On the sandbar, the reef crab hides his kelp snack. [pause 0.25s] The yeti crab sighs, you are being a little shellfish.",
    cueKeyword: "shellfish",
    reactionPop: "SHELLFISH!",
    kicker: "SANDBAR BIT",
    title: "Kelp Snack",
    sfx: ["tiptoe", "rimshot", "boing"],
    emotion: "warm",
    focusOrigin: { x: 50, y: 62 },
  },
  {
    id: "ten-tickles",
    chapter: "Ten Tickles",
    zone: "coral",
    speaker: "dumbo",
    straightMan: "barreleye",
    introKeyword: "coral",
    setup: "How many tickles make an octopus laugh?",
    punchline: "Ten tickles.",
    narration:
      "By the coral arch, the dumbo octopus asks how many tickles make an octopus laugh. [pause 0.25s] Ten tickles.",
    cueKeyword: "tickles",
    reactionPop: "TEN TICKLES!",
    kicker: "CORAL LOUNGE",
    title: "Octopus Laugh",
    sfx: ["hop", "rimshot", "giggle_chime"],
    emotion: "warm",
    focusOrigin: { x: 48, y: 36 },
  },
  {
    id: "sofishticated",
    chapter: "Fancy Bowtie",
    zone: "glass",
    speaker: "mantis-shrimp",
    straightMan: "clownfish",
    introKeyword: "mantis",
    setup: "What do you call a fish wearing a fancy bowtie?",
    punchline: "Very so-fish-ticated in the tank.",
    narration:
      "The mantis shrimp asks what you call a fish wearing a fancy bowtie. [pause 0.25s] You call him very so-fish-ticated in the tank.",
    cueKeyword: "bowtie",
    reactionPop: "SOFISHTICATED!",
    kicker: "ENCORE",
    title: "Fancy Bowtie",
    sfx: ["sparkle", "rimshot", "bubbles"],
    emotion: "warm",
    focusOrigin: { x: 56, y: 58 },
  },
  {
    id: "pinch-hitter",
    chapter: "Crab Baseball",
    zone: "sandbar",
    speaker: "reef-crab",
    straightMan: "yeti-crab",
    setup: "What do you call a crab who plays baseball?",
    punchline: "A pinch hitter!",
    narration:
      "Next up on the sandbar, the reef crab taps his claw and asks, what do you call a crab who plays baseball? [pause 0.3s] A pinch hitter!",
    cueKeyword: "pinch",
    reactionPop: "PINCH HITTER!",
    kicker: "SANDBAR BIT",
    title: "Crab Baseball",
    sfx: ["bubbles", "rimshot", "boing"],
    emotion: "warm",
    focusOrigin: { x: 50, y: 62 },
  },
  {
    id: "riverbank-money",
    chapter: "Fish Bank",
    zone: "coral",
    speaker: "barreleye",
    straightMan: "clownfish",
    setup: "Where do fish keep their pocket money?",
    punchline: "In a riverbank!",
    narration:
      "Floating past the coral arch, the barreleye looks straight up and asks, where do fish keep their pocket money? [pause 0.3s] In a riverbank!",
    cueKeyword: "riverbank",
    reactionPop: "RIVERBANK!",
    kicker: "CORAL LOUNGE",
    title: "Fish Savings",
    sfx: ["hop", "rimshot", "chime"],
    emotion: "curious",
    focusOrigin: { x: 50, y: 34 },
  },
  {
    id: "catchy-crab-tune",
    chapter: "Catchy Tune",
    zone: "glass",
    speaker: "yeti-crab",
    straightMan: "mantis-shrimp",
    setup: "What kind of tune do crabs love to hum?",
    punchline: "Anything catchy!",
    narration:
      "By the bubble corner, the yeti crab starts humming and asks, what kind of tune do crabs love to hum? [pause 0.3s] Anything catchy!",
    cueKeyword: "catchy",
    reactionPop: "SO CATCHY!",
    kicker: "OPEN MIC",
    title: "Tank Karaoke",
    sfx: ["sparkle", "rimshot", "giggle_chime"],
    emotion: "warm",
    focusOrigin: { x: 54, y: 60 },
  },
  {
    id: "fish-schools",
    chapter: "Fish Schools",
    zone: "wide",
    speaker: "clownfish",
    straightMan: "dumbo",
    setup: "Why are fish always so smart?",
    punchline: "Because they live in schools!",
    narration:
      "Back in center tank, the clownfish grins and asks, why are fish always so smart? [pause 0.3s] Because they live in schools!",
    cueKeyword: "schools",
    reactionPop: "FISH SCHOOLS!",
    kicker: "TANK QUIZ",
    title: "Smart Swimmers",
    sfx: ["bubbles", "rimshot", "giggle_chime"],
    emotion: "curious",
    focusOrigin: { x: 50, y: 35 },
  },
  {
    id: "coat-of-arms",
    chapter: "Coat of Arms",
    zone: "coral",
    speaker: "dumbo",
    straightMan: "reef-crab",
    setup: "What does an octopus wear in chilly water?",
    punchline: "A coat of arms!",
    narration:
      "The dumbo octopus shivers happily and asks, what does an octopus wear in chilly water? [pause 0.3s] A coat of arms!",
    cueKeyword: "coat",
    reactionPop: "COAT OF ARMS!",
    kicker: "CORAL LOUNGE",
    title: "Cozy Octopus",
    sfx: ["hop", "rimshot", "boing"],
    emotion: "warm",
    focusOrigin: { x: 48, y: 38 },
  },
  {
    id: "no-eyes-fsh",
    chapter: "Missing Eyes",
    zone: "wide",
    speaker: "barreleye",
    straightMan: "mantis-shrimp",
    setup: "What do you call a fish with no eyes?",
    punchline: "A fsh!",
    narration:
      "The barreleye blinks both green eyes and asks, what do you call a fish with no eyes? [pause 0.3s] A fsh!",
    cueKeyword: "eyes",
    reactionPop: "A FSH!",
    kicker: "DAD CLASSIC",
    title: "Spelling Joke",
    sfx: ["tiptoe", "rimshot", "giggle_chime"],
    emotion: "curious",
    focusOrigin: { x: 50, y: 36 },
  },
  {
    id: "ocean-bottom",
    chapter: "Blushing Fish",
    zone: "glass",
    speaker: "clownfish",
    straightMan: "yeti-crab",
    setup: "Why did the little fish blush?",
    punchline: "Because it saw the ocean's bottom!",
    narration:
      "Over by the glass corner, the clownfish giggles and asks, why did the little fish blush? [pause 0.3s] Because it saw the ocean's bottom!",
    cueKeyword: "bottom",
    reactionPop: "OOPS!",
    kicker: "GLASS CORNER",
    title: "Shy Swimmer",
    sfx: ["bubbles", "rimshot", "boing"],
    emotion: "warm",
    focusOrigin: { x: 52, y: 38 },
  },
  {
    id: "piano-tuna",
    chapter: "Piano Tuna",
    zone: "sandbar",
    speaker: "mantis-shrimp",
    straightMan: "dumbo",
    setup: "How do you tune a singing fish?",
    punchline: "With a piano tuna!",
    narration:
      "Closing out the sandbar, the mantis shrimp asks, how do you tune a singing fish? [pause 0.3s] With a piano tuna!",
    cueKeyword: "tuna",
    reactionPop: "PIANO TUNA!",
    kicker: "ENCORE",
    title: "Music Night",
    sfx: ["sparkle", "rimshot", "giggle_chime"],
    emotion: "passionate",
    focusOrigin: { x: 52, y: 58 },
  },
  {
    id: "orca-stra",
    chapter: "Whale Music",
    zone: "coral",
    speaker: "dumbo",
    straightMan: "clownfish",
    setup: "What kind of music do whales love best?",
    punchline: "An orca-stra!",
    narration:
      "Floating up by the coral arch, the dumbo octopus asks, what kind of music do whales love best? [pause 0.3s] An orca-stra!",
    cueKeyword: "orca",
    reactionPop: "ORCA-STRA!",
    kicker: "CORAL LOUNGE",
    title: "Symphony Tank",
    sfx: ["hop", "rimshot", "chime"],
    emotion: "warm",
    focusOrigin: { x: 50, y: 36 },
  },
]);

// Title templates rotate archetypes so rolling 5-video diversity checks stay green.
const EPISODE_TITLE_TEMPLATES = Object.freeze([
  (ep) => `Inside Our Aquarium's Cute Dad-Joke Comedy Night`,
  (ep) => `Four Sea Creatures Tell Tiny Dad Jokes — Ep ${ep}`,
  (ep) => `Can One Reef Tank Survive Four Dad Jokes?`,
  (ep) => `Reef Tank Open Mic: Dad Jokes Only (Ep ${ep})`,
  (ep) => `Tank Comedy Night Brings Out Bad Crab Puns`,
  (ep) => `Meet the Crabs Hosting Aquarium Dad Joke Night`,
]);

// Bone CSS layout defaults for the 3 articulated crustacean rigs.
// Reef crab coordinates are calibrated automatically when reef-crab-rig.json is updated.
const DEFAULT_RIG_LAYOUTS = Object.freeze({
  "yeti-crab": {
    width: 240,
    height: 217,
    shadow: { left: 44, top: 170, width: 152, height: 30 },
    bones: {
      "legs-left": { w: 88, h: 76, left: 8, top: 105, z: 1, pivot: "0.86 0.24", file: "crab-legs-left.png" },
      "legs-right": { w: 88, h: 76, left: 143, top: 105, z: 1, pivot: "0.14 0.24", file: "crab-legs-right.png" },
      body: { w: 120, h: 92, left: 60, top: 77, z: 3, pivot: "0.50 0.50", file: "crab-body.png" },
      "left-claw": { w: 79, h: 115, left: 14, top: 11, z: 4, pivot: "0.84 0.88", file: "crab-left-claw.png" },
      "right-claw": { w: 79, h: 115, left: 147, top: 11, z: 4, pivot: "0.16 0.88", file: "crab-right-claw.png" },
    },
  },
  "mantis-shrimp": {
    width: 258,
    height: 198,
    shadow: { left: 40, top: 152, width: 178, height: 30 },
    bones: {
      tail: { w: 118, h: 67, left: 134, top: 89, z: 1, pivot: "0.24 0.30", file: "mantis-tail.png" },
      "right-club": { w: 80, h: 72, left: 36, top: 84, z: 2, pivot: "0.14 0.34", file: "mantis-right-club.png" },
      body: { w: 157, h: 106, left: 59, top: 45, z: 3, pivot: "0.50 0.50", file: "mantis-body.png" },
      "right-eye": { w: 45, h: 52, left: 72, top: 21, z: 4, pivot: "0.72 0.88", file: "mantis-right-eye.png" },
      "left-club": { w: 84, h: 76, left: 18, top: 90, z: 5, pivot: "0.86 0.34", file: "mantis-left-club.png" },
      "left-eye": { w: 47, h: 54, left: 56, top: 24, z: 6, pivot: "0.82 0.88", file: "mantis-left-eye.png" },
    },
  },
  "reef-crab": {
    width: 240,
    height: 204,
    shadow: { left: 42, top: 158, width: 156, height: 28 },
    bones: {
      "legs-left": { w: 74, h: 79, left: 11, top: 104, z: 1, pivot: "0.88 0.28", file: "reef-crab-legs-left.png" },
      "legs-right": { w: 75, h: 79, left: 155, top: 104, z: 1, pivot: "0.12 0.28", file: "reef-crab-legs-right.png" },
      body: { w: 124, h: 87, left: 58, top: 64, z: 3, pivot: "0.50 0.50", file: "reef-crab-body.png" },
      "left-claw": { w: 56, h: 87, left: 24, top: 29, z: 4, pivot: "0.78 0.88", file: "reef-crab-left-claw.png" },
      "right-claw": { w: 56, h: 87, left: 160, top: 29, z: 4, pivot: "0.22 0.88", file: "reef-crab-right-claw.png" },
    },
  },
});

// Deterministic rising bubble coordinates (glass-rim translucent bubbles, never random dust).
const TANK_BUBBLES = Object.freeze([
  { left: 618, size: 18, speed: 68, phase: 0.05, wobble: 9 },
  { left: 632, size: 11, speed: 84, phase: 0.32, wobble: 12 },
  { left: 604, size: 24, speed: 56, phase: 0.61, wobble: 8 },
  { left: 642, size: 14, speed: 76, phase: 0.83, wobble: 10 },
  { left: 112, size: 14, speed: 54, phase: 0.18, wobble: 11 },
  { left: 132, size: 10, speed: 70, phase: 0.52, wobble: 8 },
  { left: 318, size: 12, speed: 46, phase: 0.74, wobble: 7 },
  { left: 486, size: 16, speed: 60, phase: 0.41, wobble: 9 },
  { left: 626, size: 20, speed: 62, phase: 0.91, wobble: 10 },
]);

function sha256Short(val) {
  return crypto.createHash("sha256").update(String(val || "")).digest("hex").slice(0, 12);
}

function escAttr(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

function loadSeriesState(seriesDir) {
  const fp = path.join(seriesDir, "series-state.json");
  const raw = readJsonSafe(fp, null);
  if (!raw || typeof raw !== "object") {
    return {
      seriesId: AQUARIUM_SERIES_ID,
      name: AQUARIUM_SERIES_NAME,
      humorPolicy: AQUARIUM_HUMOR_POLICY,
      sharedTank: true,
      nextEpisodeNumber: 1,
      usedJokeIds: [],
      episodes: [],
      updatedAt: null,
    };
  }
  return {
    seriesId: AQUARIUM_SERIES_ID,
    name: AQUARIUM_SERIES_NAME,
    humorPolicy: AQUARIUM_HUMOR_POLICY,
    sharedTank: true,
    nextEpisodeNumber: Math.max(1, Math.round(Number(raw.nextEpisodeNumber) || 1)),
    usedJokeIds: Array.isArray(raw.usedJokeIds) ? Array.from(new Set(raw.usedJokeIds.map(String))) : [],
    episodes: Array.isArray(raw.episodes) ? raw.episodes : [],
    updatedAt: raw.updatedAt || null,
  };
}

function saveSeriesState(seriesDir, state) {
  const fp = path.join(seriesDir, "series-state.json");
  const out = {
    ...state,
    seriesId: AQUARIUM_SERIES_ID,
    name: AQUARIUM_SERIES_NAME,
    humorPolicy: AQUARIUM_HUMOR_POLICY,
    sharedTank: true,
    updatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(fp, out);
  return out;
}

function inspectSeriesAssets(seriesAssetsDir) {
  const readyAssets = [];
  const missingAssets = [];
  for (const name of REQUIRED_SERIES_ASSETS) {
    const fp = path.join(seriesAssetsDir, name);
    if (fs.existsSync(fp) && fs.statSync(fp).size > 0) {
      readyAssets.push(name);
    } else {
      missingAssets.push(name);
    }
  }
  return { readyAssets, missingAssets, totalRequired: REQUIRED_SERIES_ASSETS.length, ready: missingAssets.length === 0 };
}

function syncSeriesAssetLibrary({ seriesAssetsDir, sourceAssetDirs = [] } = {}) {
  if (!seriesAssetsDir) throw new Error("seriesAssetsDir is required");
  fs.mkdirSync(seriesAssetsDir, { recursive: true });
  const copied = [];
  for (const name of REQUIRED_SERIES_ASSETS) {
    const dest = path.join(seriesAssetsDir, name);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) continue;
    for (const srcDir of sourceAssetDirs) {
      if (!srcDir) continue;
      const candidate = path.join(srcDir, name);
      if (fs.existsSync(candidate) && fs.statSync(candidate).size > 0) {
        fs.copyFileSync(candidate, dest);
        copied.push({ file: name, from: srcDir });
        break;
      }
    }
  }
  const status = inspectSeriesAssets(seriesAssetsDir);
  return { copied, ...status };
}

function auditAquariumComedySketch(sketches = []) {
  const list = Array.isArray(sketches) ? sketches : [];
  const checks = [];
  const validCast = new Set(Object.keys(AQUARIUM_CAST));

  if (list.length === 0) {
    checks.push({ id: "aquarium-no-sketches", severity: "fail", message: "At least one comedy sketch is required." });
  }

  for (let i = 0; i < list.length; i++) {
    const sk = list[i] || {};
    const sid = String(sk.id || `sketch-${i + 1}`);
    const setup = String(sk.setup || "").trim();
    const punchline = String(sk.punchline || "").trim();
    const narration = String(sk.narration || "").trim();
    const combined = `${setup} ${punchline} ${narration}`.trim();

    if (!setup || !punchline) {
      checks.push({
        id: `aquarium-missing-joke-parts-${sid}`,
        severity: "fail",
        message: `Sketch '${sid}' must include both a setup and a cute dad-joke punchline.`,
      });
    }
    if (!narration) {
      checks.push({
        id: `aquarium-missing-narration-${sid}`,
        severity: "fail",
        message: `Sketch '${sid}' is missing narration.`,
      });
    }
    if (DISALLOWED_HUMOR_RE.test(combined)) {
      checks.push({
        id: `aquarium-humor-policy-${sid}`,
        severity: "fail",
        message: `Sketch '${sid}' violates cute-dad-jokes-only humor policy (snarky, harsh, or AI-cliche phrasing detected).`,
      });
    }
    if (!validCast.has(String(sk.speaker || ""))) {
      checks.push({
        id: `aquarium-invalid-speaker-${sid}`,
        severity: "fail",
        message: `Sketch '${sid}' speaker '${sk.speaker || ""}' is not in AQUARIUM_CAST.`,
      });
    }
    if (sk.straightMan && !validCast.has(String(sk.straightMan))) {
      checks.push({
        id: `aquarium-invalid-straightman-${sid}`,
        severity: "fail",
        message: `Sketch '${sid}' straightMan '${sk.straightMan}' is not in AQUARIUM_CAST.`,
      });
    }
    const zoneKey = String(sk.zone || "wide");
    if (!AQUARIUM_TANK_PLATES[zoneKey]) {
      checks.push({
        id: `aquarium-invalid-zone-${sid}`,
        severity: "fail",
        message: `Sketch '${sid}' zone '${zoneKey}' is not a valid tank plate.`,
      });
    }
  }

  const failCount = checks.filter((c) => c.severity === "fail").length;
  return {
    ok: failCount === 0,
    humorPolicy: AQUARIUM_HUMOR_POLICY,
    failCount,
    checks,
  };
}

function selectSketchesForEpisode({ state, count = 4, requestedSketches = null } = {}) {
  if (Array.isArray(requestedSketches) && requestedSketches.length > 0) {
    return requestedSketches.slice(0, Math.max(1, count));
  }
  const used = new Set((state && Array.isArray(state.usedJokeIds) ? state.usedJokeIds : []).map(String));
  const unused = DAD_JOKE_BANK.filter((j) => !used.has(j.id));
  const picked = unused.slice(0, count);
  if (picked.length < count) {
    // Wrap gracefully once the entire bank has been performed.
    for (const j of DAD_JOKE_BANK) {
      if (picked.length >= count) break;
      if (!picked.some((p) => p.id === j.id)) picked.push(j);
    }
  }
  return picked;
}

function resolveRigLayoutWithDimensions(rigId, assetsDir = "") {
  const base = DEFAULT_RIG_LAYOUTS[rigId];
  if (!base) return null;
  if (!assetsDir || rigId !== "reef-crab") return base;
  const rigJson = readJsonSafe(path.join(assetsDir, "reef-crab-rig.json"), null);
  if (!rigJson || !Array.isArray(rigJson.parts) || rigJson.parts.length === 0) return base;

  const byId = {};
  for (const p of rigJson.parts) {
    if (p && p.id && Number(p.width) > 0 && Number(p.height) > 0) byId[p.id] = p;
  }
  const body = byId.body;
  if (!body) return base;

  const scaleToTargetW = 124 / body.width;
  const sized = (id, fallback) => {
    const p = byId[id];
    if (!p) return { w: fallback.w, h: fallback.h };
    return {
      w: Math.max(36, Math.round(p.width * scaleToTargetW)),
      h: Math.max(36, Math.round(p.height * scaleToTargetW)),
    };
  };

  const bSz = sized("body", base.bones.body);
  const lcSz = sized("left-claw", base.bones["left-claw"]);
  const rcSz = sized("right-claw", base.bones["right-claw"]);
  const llSz = sized("legs-left", base.bones["legs-left"]);
  const lrSz = sized("legs-right", base.bones["legs-right"]);

  const canvasW = 240;
  const bodyLeft = Math.round((canvasW - bSz.w) * 0.5);
  const bodyTop = 64;
  const canvasH = Math.round(bodyTop + bSz.h + Math.max(llSz.h, lrSz.h) * 0.62 + 12);

  return {
    width: canvasW,
    height: canvasH,
    shadow: {
      left: Math.round(bodyLeft - 16),
      top: Math.round(bodyTop + bSz.h + 10),
      width: Math.round(bSz.w + 32),
      height: 28,
    },
    bones: {
      "legs-left": {
        ...base.bones["legs-left"],
        w: llSz.w,
        h: llSz.h,
        left: Math.round(bodyLeft + 18 - llSz.w * 0.88),
        top: Math.round(bodyTop + 62 - llSz.h * 0.28),
      },
      "legs-right": {
        ...base.bones["legs-right"],
        w: lrSz.w,
        h: lrSz.h,
        left: Math.round(bodyLeft + bSz.w - 18 - lrSz.w * 0.12),
        top: Math.round(bodyTop + 62 - lrSz.h * 0.28),
      },
      body: {
        ...base.bones.body,
        w: bSz.w,
        h: bSz.h,
        left: bodyLeft,
        top: bodyTop,
      },
      "left-claw": {
        ...base.bones["left-claw"],
        w: lcSz.w,
        h: lcSz.h,
        left: Math.round(bodyLeft + 14 - lcSz.w * 0.78),
        top: Math.round(bodyTop + 42 - lcSz.h * 0.88),
      },
      "right-claw": {
        ...base.bones["right-claw"],
        w: rcSz.w,
        h: rcSz.h,
        left: Math.round(bodyLeft + bSz.w - 14 - rcSz.w * 0.22),
        top: Math.round(bodyTop + 42 - rcSz.h * 0.88),
      },
    },
  };
}

function buildRigMarkup(rigId, layout, { left, top, scale = 1, depthPlane = "fg", zIndex = 8, role = "listener" }) {
  const boneHtml = Object.entries(layout.bones)
    .sort((a, b) => a[1].z - b[1].z)
    .map(
      ([boneId, b]) =>
        `<div class="rig-bone" data-bone="${escAttr(boneId)}" data-pivot="${escAttr(b.pivot)}" style="left:${b.left}px;top:${b.top}px;width:${b.w}px;height:${b.h}px;z-index:${b.z};"><img src="/assets/${escAttr(b.file)}" alt="" /></div>`
    )
    .join("\n        ");

  const domId = rigId.replace(/[^a-zA-Z0-9]/g, "") + "Actor";
  return `<div id="${domId}" class="rig-actor" data-actor="${escAttr(rigId)}" data-actor-kind="hero" data-actor-role="${escAttr(role)}" data-anatomy="crustacean" data-depth-plane="${escAttr(depthPlane)}" data-base-scale="${scale}" style="left:${left}px;top:${top}px;width:${layout.width}px;height:${layout.height}px;z-index:${zIndex};">
        <div class="contact-shadow" data-part="${escAttr(rigId)}-shadow" style="left:${layout.shadow.left}px;top:${layout.shadow.top}px;width:${layout.shadow.width}px;height:${layout.shadow.height}px;"></div>
        ${boneHtml}
      </div>`;
}

function computeZoneLayout(zoneKey, speaker, straightMan, isOutro) {
  // Base positions keep swimmers in y:175–490px and floor rigs in y:545–810px
  // so Shorts burned-in captions (~y:870–975px on 720x1280) never cover faces!
  const presets = {
    wide: {
      clownfish: { x: 465, y: 270, w: 220, h: 136, plane: "mid", z: 6 },
      barreleye: { x: 205, y: 290, w: 255, h: 146, plane: "mid", z: 5 },
      dumbo: { x: 350, y: 420, w: 185, h: 175, plane: "bg", z: 4 },
      siphonophore: { x: 88, y: 390, w: 96, h: 310, plane: "bg", z: 3 },
      "yeti-crab": { left: 20, top: 648, scale: 0.94, plane: "fg", z: 8 },
      "reef-crab": { left: 238, top: 668, scale: 0.96, plane: "fg", z: 9 },
      "mantis-shrimp": { left: 446, top: 662, scale: 0.94, plane: "fg", z: 8 },
    },
    sandbar: {
      clownfish: { x: 525, y: 255, w: 172, h: 106, plane: "bg", z: 4 },
      barreleye: { x: 165, y: 250, w: 196, h: 112, plane: "bg", z: 4 },
      dumbo: { x: 358, y: 348, w: 160, h: 150, plane: "mid", z: 5 },
      siphonophore: { x: 642, y: 365, w: 90, h: 280, plane: "bg", z: 3 },
      "yeti-crab": { left: 42, top: 608, scale: 1.06, plane: "fg", z: 10 },
      "reef-crab": { left: 290, top: 618, scale: 1.06, plane: "fg", z: 10 },
      "mantis-shrimp": { left: 472, top: 666, scale: 0.86, plane: "mid", z: 7 },
    },
    coral: {
      clownfish: { x: 545, y: 405, w: 168, h: 104, plane: "bg", z: 4 },
      barreleye: { x: 478, y: 270, w: 238, h: 136, plane: "fg", z: 9 },
      dumbo: { x: 222, y: 295, w: 236, h: 220, plane: "fg", z: 10 },
      siphonophore: { x: 86, y: 360, w: 94, h: 300, plane: "mid", z: 5 },
      "yeti-crab": { left: 16, top: 660, scale: 0.88, plane: "mid", z: 7 },
      "reef-crab": { left: 248, top: 668, scale: 0.90, plane: "mid", z: 7 },
      "mantis-shrimp": { left: 454, top: 660, scale: 0.88, plane: "mid", z: 7 },
    },
    glass: {
      clownfish: { x: 238, y: 295, w: 228, h: 140, plane: "fg", z: 9 },
      barreleye: { x: 515, y: 255, w: 194, h: 112, plane: "bg", z: 4 },
      dumbo: { x: 145, y: 425, w: 158, h: 148, plane: "bg", z: 4 },
      siphonophore: { x: 635, y: 345, w: 92, h: 295, plane: "bg", z: 3 },
      "yeti-crab": { left: 14, top: 662, scale: 0.88, plane: "mid", z: 7 },
      "reef-crab": { left: 205, top: 660, scale: 0.92, plane: "mid", z: 8 },
      "mantis-shrimp": { left: 410, top: 608, scale: 1.08, plane: "fg", z: 10 },
    },
  };

  const base = presets[zoneKey] || presets.wide;
  const clone = JSON.parse(JSON.stringify(base));
  if (!isOutro) {
    for (const roleId of [speaker, straightMan]) {
      if (!roleId || !clone[roleId]) continue;
      if (clone[roleId].scale !== undefined) {
        clone[roleId].scale = Number((clone[roleId].scale * 1.05).toFixed(2));
        clone[roleId].plane = "fg";
        clone[roleId].z = 10;
      } else {
        clone[roleId].w = Math.round(clone[roleId].w * 1.07);
        clone[roleId].h = Math.round(clone[roleId].h * 1.07);
        clone[roleId].plane = "fg";
        clone[roleId].z = 10;
      }
    }
  }
  return clone;
}

function generateAquariumSceneHtml(sceneSpec = {}, opts = {}) {
  const isLandscape = opts.format === "16:9";
  const width = isLandscape ? 1280 : 720;
  const height = isLandscape ? 720 : 1280;
  const assetsDir = opts.assetsDir || "";
  const isOutro = Boolean(sceneSpec.isOutro);
  const zoneKey = AQUARIUM_TANK_PLATES[sceneSpec.zone] ? sceneSpec.zone : "wide";
  const bgFile = AQUARIUM_TANK_PLATES[zoneKey];
  const fgFrameFile = AQUARIUM_TANK_PLATES.fgFrame || "fg-tank-kelp-coral.png";
  const speaker = sceneSpec.speaker || "clownfish";
  const straightMan = sceneSpec.straightMan || "barreleye";
  const cueKeyword = String(sceneSpec.cueKeyword || "scales");
  const reactionPop = String(sceneSpec.reactionPop || "HA HA!");
  const kicker = String(sceneSpec.kicker || "TANK COMEDY NIGHT");
  const shotId = String(sceneSpec.id || `aquarium-${zoneKey}`);
  const brand = { ...DEFAULT_AQUARIUM_BRAND, ...(opts.brand || {}) };

  const layout = computeZoneLayout(zoneKey, speaker, straightMan, isOutro);
  const yetiLayout = resolveRigLayoutWithDimensions("yeti-crab", assetsDir);
  const mantisLayout = resolveRigLayoutWithDimensions("mantis-shrimp", assetsDir);
  const reefLayout = resolveRigLayoutWithDimensions("reef-crab", assetsDir);

  const roleOf = (id) => {
    if (isOutro) return id === "siphonophore" ? "background" : "spotlight";
    if (id === speaker) return "spotlight";
    if (id === straightMan) return "partner";
    if (id === "siphonophore") return "background";
    return "listener";
  };

  const layerFor = (id) => {
    if (isOutro) return id === "siphonophore" ? "mid" : "stage";
    if (id === speaker || id === straightMan) return "stage";
    return "mid";
  };

  const cameraBeats = isOutro
    ? [
        { id: `${shotId}-wide`, atSec: 0, scale: 1.01, x: -16, y: 0, transitionSec: 1.1 },
        { id: `${shotId}-wave`, keyword: "comment", fallbackProg: 0.45, scale: 1.06, x: 14, y: -8, transitionSec: 1.1 },
      ]
    : [
        { id: `${shotId}-setup`, atSec: 0, scale: 1.01, x: -24, y: 2, transitionSec: 0.9 },
        { id: `${shotId}-punch`, keyword: cueKeyword, fallbackProg: 0.56, scale: 1.07, x: speaker === "mantis-shrimp" || speaker === "clownfish" ? -14 : 18, y: -8, transitionSec: 0.9 },
      ];

  const bubblesHtml = TANK_BUBBLES.map(
    (b, idx) =>
      `<div class="aq-bubble" id="bub${idx}" style="left:${b.left}px;width:${b.size}px;height:${b.size}px;"></div>`
  ).join("\n        ");

  const outroFooterHtml = isOutro ? `\n    <div id="ctaFooter"></div>` : "";
  const reactionHtml = isOutro
    ? ""
    : `\n    <div id="punchPill" class="punch-pill" data-diegetic="true">
      <div class="punch-kicker">${escAttr(kicker)}</div>
      <div class="punch-word">${escAttr(reactionPop)}</div>
    </div>`;

  const domIdFor = (id) =>
    id === "clownfish"
      ? "clownWrap"
      : id === "barreleye"
        ? "barreleyeWrap"
        : id === "dumbo"
          ? "dumboWrap"
          : id === "yeti-crab"
            ? "yeticrabActor"
            : id === "mantis-shrimp"
              ? "mantisshrimpActor"
              : "reefcrabActor";

  const actorMarkup = {
    clownfish: `<div id="clownWrap" class="actor-wrap" data-actor="clownfish" data-actor-kind="hero" data-actor-role="${roleOf("clownfish")}" data-anatomy="fish" data-depth-plane="${layerFor("clownfish") === "stage" ? "fg" : "mid"}" style="left:${layout.clownfish.x}px;top:${layout.clownfish.y}px;width:${layout.clownfish.w}px;height:${layout.clownfish.h}px;z-index:${layout.clownfish.z};"></div>`,
    barreleye: `<div id="barreleyeWrap" class="actor-wrap" data-actor="barreleye" data-actor-kind="hero" data-actor-role="${roleOf("barreleye")}" data-anatomy="fish" data-depth-plane="${layerFor("barreleye") === "stage" ? "fg" : "mid"}" style="left:${layout.barreleye.x}px;top:${layout.barreleye.y}px;width:${layout.barreleye.w}px;height:${layout.barreleye.h}px;z-index:${layout.barreleye.z};"></div>`,
    dumbo: `<div id="dumboWrap" class="actor-wrap" data-actor="dumbo" data-actor-kind="hero" data-actor-role="${roleOf("dumbo")}" data-anatomy="cephalopod" data-depth-plane="${layerFor("dumbo") === "stage" ? "fg" : "mid"}" style="left:${layout.dumbo.x}px;top:${layout.dumbo.y}px;width:${layout.dumbo.w}px;height:${layout.dumbo.h}px;z-index:${layout.dumbo.z};"></div>`,
    "yeti-crab": buildRigMarkup("yeti-crab", yetiLayout, { ...layout["yeti-crab"], depthPlane: layerFor("yeti-crab") === "stage" ? "fg" : "mid", role: roleOf("yeti-crab") }),
    "reef-crab": buildRigMarkup("reef-crab", reefLayout, { ...layout["reef-crab"], depthPlane: layerFor("reef-crab") === "stage" ? "fg" : "mid", role: roleOf("reef-crab") }),
    "mantis-shrimp": buildRigMarkup("mantis-shrimp", mantisLayout, { ...layout["mantis-shrimp"], depthPlane: layerFor("mantis-shrimp") === "stage" ? "fg" : "mid", role: roleOf("mantis-shrimp") }),
  };

  const castOrder = ["barreleye", "dumbo", "clownfish", "yeti-crab", "reef-crab", "mantis-shrimp"];
  const midBackMarkup = castOrder.filter((id) => layerFor(id) === "mid").map((id) => actorMarkup[id]).join("\n        ");
  const stageMarkup = castOrder.filter((id) => layerFor(id) === "stage").map((id) => actorMarkup[id]).join("\n        ");

  const speakerDomId = domIdFor(speaker);
  const straightDomId = domIdFor(straightMan);
  const speakerBone =
    speaker === "yeti-crab"
      ? "left-claw"
      : speaker === "mantis-shrimp"
        ? "left-club"
        : speaker === "reef-crab"
          ? "right-claw"
          : "";

  const outroInitScript = isOutro
    ? `const ctaFooter = document.getElementById("ctaFooter");
    if (ctaFooter) {
      ctaFooter.innerHTML = S.outroStripHtml({
        githubHandle: ${JSON.stringify(brand.githubHandle || "example")},
        repoUrl: ${JSON.stringify(brand.repoUrl || DEFAULT_AQUARIUM_REPO_URL)},
        label: "OPEN SOURCE · TANK COMEDY NIGHT",
        accent: "#38bdf8",
      });
    }`
    : "";

  const outroSeekScript = isOutro
    ? `const ctaEl = document.getElementById("ctaFooter");
    if (ctaEl) S.stepOutroStrip(ctaEl, prog, 0.05, 0.35);`
    : `const pillEl = document.getElementById("punchPill");
    if (pillEl) {
      const pop = Math.max(punchCue, Math.exp(-3.2 * Math.max(0, sec - punchTime)) * (sec >= punchTime ? 1 : 0) * 0.25);
      const vis = sec >= Math.max(0.1, punchTime - 0.12) ? Math.min(1, (sec - Math.max(0.1, punchTime - 0.12)) / 0.18) : 0;
      pillEl.style.opacity = vis.toFixed(3);
      pillEl.style.transform = "translateX(-50%) translateY(" + ((1 - vis) * 18 - pop * 8).toFixed(1) + "px) scale(" + (0.72 + vis * 0.28 + pop * 0.14).toFixed(3) + ") rotate(" + (Math.sin(sec * 5.2) * pop * 2.0).toFixed(2) + "deg)";
    }`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style id="stageKitBase"></style>
<style>
  .parallax-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
    will-change: transform;
    transform-origin: 50% 50%;
  }
  .layer-bg-far {
    inset: -7%;
    z-index: 1;
  }
  .layer-bg-far img.bg-plate {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .layer-mid-back {
    z-index: 5;
    filter: brightness(0.90) saturate(0.86);
  }
  .layer-stage {
    z-index: 10;
  }
  .layer-bubbles {
    z-index: 15;
    overflow: hidden;
  }
  .layer-fg-frame {
    inset: -6%;
    z-index: 19;
    opacity: 0.94;
  }
  .layer-fg-frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    filter: drop-shadow(0 0 18px rgba(2, 10, 20, 0.55));
  }
  .actor-wrap {
    position: absolute;
    left: 50%;
    top: 50%;
    pointer-events: none;
    will-change: transform;
    filter: drop-shadow(0 12px 18px rgba(4, 14, 28, 0.48));
  }
  .rig-actor {
    position: absolute;
    pointer-events: none;
    will-change: transform;
    filter: drop-shadow(0 12px 18px rgba(4, 14, 28, 0.56));
  }
  .contact-shadow {
    position: absolute;
    border-radius: 50%;
    background: radial-gradient(ellipse, rgba(4, 12, 24, 0.68) 0%, rgba(4, 12, 24, 0) 74%);
    z-index: 0;
  }
  .rig-bone {
    position: absolute;
    will-change: transform;
  }
  .rig-bone img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .eco-shrimp {
    position: absolute;
    width: 92px;
    height: 48px;
    pointer-events: none;
    z-index: 4;
    opacity: 0.88;
  }
  .eco-shrimp img {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .caustic-glow {
    position: absolute;
    left: 60px;
    top: -40px;
    width: 600px;
    height: 520px;
    border-radius: 50%;
    pointer-events: none;
    z-index: 2;
    background: radial-gradient(circle, rgba(125, 211, 252, 0.24) 0%, rgba(251, 191, 36, 0.14) 45%, rgba(14, 165, 233, 0) 74%);
  }
  .aq-bubble {
    position: absolute;
    top: 0;
    border-radius: 50%;
    border: 1.5px solid rgba(224, 242, 254, 0.72);
    background: radial-gradient(circle at 32% 30%, rgba(255, 255, 255, 0.78) 0%, rgba(186, 230, 253, 0.22) 42%, rgba(56, 189, 248, 0.06) 100%);
    box-shadow: inset -2px -2px 4px rgba(14, 116, 144, 0.28);
    will-change: transform, opacity;
  }
  .punch-pill {
    position: absolute;
    left: 50%;
    top: 84px;
    z-index: 24;
    padding: 12px 26px;
    border-radius: 999px;
    background: linear-gradient(135deg, rgba(10, 28, 48, 0.88), rgba(12, 46, 72, 0.82));
    border: 2px solid rgba(251, 191, 36, 0.86);
    box-shadow: 0 14px 34px rgba(2, 10, 24, 0.45), 0 0 22px rgba(56, 189, 248, 0.28);
    text-align: center;
    pointer-events: none;
    opacity: 0;
    font-family: "Noto Sans", system-ui, -apple-system, sans-serif;
  }
  .punch-kicker {
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.14em;
    color: #7dd3fc;
    text-transform: uppercase;
  }
  .punch-word {
    font-size: 32px;
    font-weight: 900;
    letter-spacing: -0.01em;
    color: #fef08a;
    line-height: 1.08;
    margin-top: 2px;
    white-space: nowrap;
  }
  #ctaFooter {
    position: absolute;
    left: 26px;
    right: 26px;
    bottom: 36px;
    z-index: 26;
  }
</style>
<script src="/vendor/stage-kit.js"></script>
</head>
<body>
  <div id="shotStage" data-shot-id="${escAttr(shotId)}" style="position:absolute;inset:0;overflow:hidden;">
    <!-- Layer 1: Far aquarium wall & room bokeh (0.20x parallax) -->
    <div id="layerBgFar" class="parallax-layer layer-bg-far" data-depth-plane="bg-far">
      <img id="bgMain" class="bg-plate" src="/assets/${escAttr(bgFile)}" alt="" />
      <div id="causticGlow" class="caustic-glow"></div>
      <div class="sk-vignette"></div>
    </div>

    <!-- Layer 2: Mid-back swimmers & listening tank buddies (0.56x parallax) -->
    <div id="layerMidBack" class="parallax-layer layer-mid-back" data-depth-plane="mid">
      <div id="siphWrap" class="actor-wrap" data-actor="siphonophore" data-actor-kind="ecosystem" data-actor-role="background" data-anatomy="colonial" data-depth-plane="mid" style="left:${layout.siphonophore.x}px;top:${layout.siphonophore.y}px;width:${layout.siphonophore.w}px;height:${layout.siphonophore.h}px;z-index:${layout.siphonophore.z};"></div>
      <div id="shrimpA" class="eco-shrimp" data-depth-plane="mid" style="left:0;top:0;"><img src="/assets/char-vent-shrimp.png" alt="" /></div>
      <div id="shrimpB" class="eco-shrimp" data-depth-plane="mid" style="left:0;top:0;width:78px;height:40px;"><img src="/assets/char-vent-shrimp.png" alt="" /></div>
      ${midBackMarkup}
    </div>

    <!-- Layer 3: Active foreground comedy stage (1.00x parallax) -->
    <div id="layerStage" class="parallax-layer layer-stage" data-depth-plane="fg">
      ${stageMarkup}
    </div>

    <!-- Layer 4: Rising translucent glass-rim bubbles (1.32x parallax) -->
    <div id="layerBubbles" class="parallax-layer layer-bubbles" data-depth-plane="fg">
      ${bubblesHtml}
    </div>

    <!-- Layer 5: Foreground kelp & coral edge framing (1.60x parallax) -->
    <div id="layerFgFrame" class="parallax-layer layer-fg-frame" data-depth-plane="fg-frame">
      <img id="fgFrameImg" src="/assets/${escAttr(fgFrameFile)}" alt="" />
    </div>${reactionHtml}${outroFooterHtml}
  </div>
<script>
(function () {
  const S = window.StageKit;
  document.getElementById("stageKitBase").textContent = S.layeredStageCss({ accent: "#38bdf8", width: ${width}, height: ${height} });

  const SPEAKER_ID = ${JSON.stringify(speaker)};
  const STRAIGHT_ID = ${JSON.stringify(straightMan)};
  const ZONE_KEY = ${JSON.stringify(zoneKey)};
  const CUE_KEYWORD = ${JSON.stringify(cueKeyword)};
  const IS_OUTRO = ${JSON.stringify(isOutro)};
  const BUBBLE_SPECS = ${JSON.stringify(TANK_BUBBLES)};
  const CAMERA_BEATS = ${JSON.stringify(cameraBeats)};
  const BASE_SCALES = {
    "yeti-crab": ${layout["yeti-crab"].scale},
    "reef-crab": ${layout["reef-crab"].scale},
    "mantis-shrimp": ${layout["mantis-shrimp"].scale},
  };

  let stage, causticGlow, fgFrameImg, clownWrap, barreleyeWrap, dumboWrap, siphWrap;
  let yetiActor, reefActor, mantisActor, shrimpA, shrimpB;
  let layerBgFar, layerMidBack, layerStage, layerBubbles, layerFgFrame;
  let yetiRig, reefRig, mantisRig;
  let clownMesh, barreleyeMesh, dumboMesh, siphMesh;
  let tracks = {};
  let bubbleEls = [];

  function resolveTiming() {
    const dur = Math.max(2.5, Number(window.__DURATION__) || 6.5);
    const wordHit = S.findWordTime(CUE_KEYWORD, { fallbackProg: IS_OUTRO ? 0.38 : 0.56 });
    const punchTime = Number.isFinite(wordHit) ? wordHit : dur * 0.56;
    return { dur, punchTime };
  }

  function buildTracks(dur, punchTime) {
    const p = Math.min(dur - 0.6, Math.max(1.2, punchTime));
    const roleFor = (id) => (IS_OUTRO ? "spotlight" : id === SPEAKER_ID ? "spotlight" : id === STRAIGHT_ID ? "partner" : "listener");

    // Clownfish (phaseSeed 0.7): brisk dart-and-hover personality
    tracks.clownfish = S.createActorTrack({
      actorId: "clownfish",
      role: roleFor("clownfish"),
      species: "clownfish",
      phaseSeed: 0.7,
      states: IS_OUTRO
        ? [
            { startSec: 0, endSec: 1.6, state: "swim-to-mark", from: { x: 140, y: 12, scale: 0.96 }, to: { x: -18, y: -4, scale: 1.05 }, ease: "easeOutCubic", meshAmp: 1.1 },
            { startSec: 1.6, endSec: dur, state: "punchline-react", from: { x: -18, y: -4, scale: 1.05 }, to: { x: -46, y: 6, scale: 1.05 }, ease: "easeInOut", meshAmp: 0.85, bobAmpY: 8, bobHz: 0.65 },
          ]
        : SPEAKER_ID === "clownfish"
          ? [
              { startSec: 0, endSec: 1.6, state: "swim-to-mark", from: { x: 135, y: 18, scale: 0.94 }, to: { x: 26, y: -4, scale: 1.06 }, ease: "easeInOut", meshAmp: 1.0 },
              { startSec: 1.6, endSec: p - 0.25, state: "deliver-setup", from: { x: 26, y: -4, scale: 1.06 }, to: { x: 22, y: -2, scale: 1.06 }, ease: "easeInOut", meshAmp: 0.42, bobAmpY: 3, bobHz: 0.42 },
              { startSec: p - 0.25, endSec: p + 0.05, state: "beat-pause", from: { x: 22, y: -2, scale: 1.06 }, to: { x: 22, y: -2, scale: 1.08 }, ease: "hold", meshAmp: 0.22 },
              { startSec: p + 0.05, endSec: dur, state: "punchline-react", from: { x: 22, y: -2, scale: 1.08, rotDeg: 0 }, to: { x: 14, y: -18, scale: 1.12, rotDeg: -4 }, ease: "easeInOut", meshAmp: 1.0, bobAmpY: 4, bobHz: 0.56 },
            ]
          : STRAIGHT_ID === "clownfish"
            ? [
                { startSec: 0, endSec: 1.6, state: "swim-to-mark", from: { x: -110, y: 10, scale: 0.94 }, to: { x: 12, y: -4, scale: 1.02 }, ease: "easeOutCubic", meshAmp: 0.95 },
                { startSec: 1.6, endSec: p + 0.35, state: "listen-watch", from: { x: 12, y: -4, scale: 1.02 }, to: { x: 12, y: -4, scale: 1.02 }, ease: "hold", meshAmp: 0.3 },
                { startSec: p + 0.35, endSec: dur, state: "punchline-react", from: { x: 12, y: -4, scale: 1.02, rotDeg: 0 }, to: { x: 34, y: -14, scale: 1.05, rotDeg: 4 }, ease: "easeOutCubic", meshAmp: 1.0 },
              ]
            : [
                { startSec: 0, endSec: p + 0.45, state: "background-cruise", from: { x: -95, y: 12, scale: 0.92 }, to: { x: 85, y: -10, scale: 0.94 }, ease: "easeInOut", meshAmp: 0.65 },
                { startSec: p + 0.45, endSec: dur, state: "punchline-react", from: { x: 85, y: -10, scale: 0.94 }, to: { x: 112, y: -18, scale: 0.96 }, ease: "easeOutCubic", meshAmp: 0.95 },
              ],
    });

    // Pacific Barreleye (phaseSeed 2.3): deadpan-still float + delayed upward eye-roll!
    tracks.barreleye = S.createActorTrack({
      actorId: "barreleye",
      role: roleFor("barreleye"),
      species: "barreleye",
      phaseSeed: 2.3,
      states: IS_OUTRO
        ? [
            { startSec: 0, endSec: 2.2, state: "idle-still", from: { x: -30, y: 0, scale: 1.0 }, to: { x: 16, y: -8, scale: 1.02 }, ease: "easeInOut", meshAmp: 0.55 },
            { startSec: 2.2, endSec: dur, state: "punchline-react", from: { x: 16, y: -8, scale: 1.02 }, to: { x: 30, y: -12, scale: 1.04 }, ease: "easeInOut", meshAmp: 0.7 },
          ]
        : [
            { startSec: 0, endSec: p + 0.22, state: "deadpan-still", from: { x: -24, y: 4, scale: 0.98 }, to: { x: 20, y: 0, scale: 1.0 }, ease: "easeInOut", meshAmp: 0.32 },
            { startSec: p + 0.22, endSec: dur, state: "punchline-react", from: { x: 20, y: 0, scale: 1.0, rotDeg: 0 }, to: { x: 32, y: -8, scale: 1.02, rotDeg: -3 }, ease: "easeOutCubic", meshAmp: 0.45 },
          ],
    });

    // Dumbo Octopus (phaseSeed 4.1): dreamy slow arc + buoyant giggle bounce
    tracks.dumbo = S.createActorTrack({
      actorId: "dumbo",
      role: roleFor("dumbo"),
      species: "dumbo",
      phaseSeed: 4.1,
      states: IS_OUTRO
        ? [
            { startSec: 0, endSec: dur, state: "dreamy-glide", from: { x: -72, y: 24, scale: 0.98 }, to: { x: 64, y: -16, scale: 1.04 }, ease: "easeInOut", meshAmp: 0.9, bobAmpY: 9, bobHz: 0.38 },
          ]
        : SPEAKER_ID === "dumbo"
          ? [
              { startSec: 0, endSec: p - 0.15, state: "deliver-setup", from: { x: -65, y: 42, scale: 0.94 }, to: { x: 18, y: -10, scale: 1.08 }, ease: "easeInOut", meshAmp: 0.95 },
              { startSec: p - 0.15, endSec: p + 0.08, state: "beat-pause", from: { x: 18, y: -10, scale: 1.08 }, to: { x: 18, y: -10, scale: 1.08 }, ease: "hold", meshAmp: 0.3 },
              { startSec: p + 0.08, endSec: dur, state: "punchline-react", from: { x: 18, y: -10, scale: 1.08 }, to: { x: 26, y: -44, scale: 1.12 }, ease: "easeOutCubic", meshAmp: 1.25, bobAmpY: 7, bobHz: 0.55 },
            ]
          : [
              { startSec: 0, endSec: p + 0.18, state: "dreamy-glide", from: { x: -55, y: 26, scale: 0.92 }, to: { x: 48, y: 4, scale: 0.95 }, ease: "easeInOut", meshAmp: 0.65 },
              { startSec: p + 0.18, endSec: dur, state: "punchline-react", from: { x: 48, y: 4, scale: 0.95 }, to: { x: 56, y: -30, scale: 0.98 }, ease: "easeOutCubic", meshAmp: 1.05 },
            ],
    });

    // Yeti Crab (phaseSeed 1.4): legs move ONLY while scuttling; feet planted when still!
    const yetiBase = BASE_SCALES["yeti-crab"];
    const yetiStillLegs = { body: 0.25, "legs-left": 0.0, "legs-right": 0.0, "left-claw": 0.15, "right-claw": 0.15 };
    const yetiWalkLegs = { body: 0.85, "legs-left": 1.15, "legs-right": 1.15, "left-claw": 0.45, "right-claw": 0.45 };
    tracks["yeti-crab"] = S.createActorTrack({
      actorId: "yeti-crab",
      role: roleFor("yeti-crab"),
      species: "yeti-crab",
      phaseSeed: 1.4,
      states: IS_OUTRO
        ? [
            { startSec: 0, endSec: 1.5, state: "scuttle-to-mark", from: { x: -34, y: 0, scale: yetiBase }, to: { x: 14, y: 0, scale: yetiBase }, ease: "easeOutCubic", boneAmps: yetiWalkLegs },
            { startSec: 1.5, endSec: dur, state: "punchline-react", from: { x: 14, y: 0, scale: yetiBase }, to: { x: 14, y: 0, scale: yetiBase * 1.04 }, ease: "hold", boneAmps: { body: 0.35, "legs-left": 0.0, "legs-right": 0.0, "left-claw": 1.25, "right-claw": 0.85 } },
          ]
        : SPEAKER_ID === "yeti-crab"
          ? [
              { startSec: 0, endSec: 1.6, state: "scuttle-to-mark", from: { x: -56, y: 0, scale: yetiBase }, to: { x: 12, y: 0, scale: yetiBase * 1.04 }, ease: "easeOutCubic", boneAmps: yetiWalkLegs },
              { startSec: 1.6, endSec: p - 0.1, state: "deliver-setup", from: { x: 12, y: 0, scale: yetiBase * 1.04 }, to: { x: 12, y: 0, scale: yetiBase * 1.04 }, ease: "hold", boneAmps: { body: 0.35, "legs-left": 0.0, "legs-right": 0.0, "left-claw": 0.9, "right-claw": 0.2 } },
              { startSec: p - 0.1, endSec: dur, state: "punchline-react", from: { x: 12, y: 0, scale: yetiBase * 1.04 }, to: { x: 16, y: -4, scale: yetiBase * 1.08 }, ease: "easeOutCubic", boneAmps: { body: 0.55, "legs-left": 0.0, "legs-right": 0.0, "left-claw": 1.35, "right-claw": 1.15 } },
            ]
          : [
              { startSec: 0, endSec: p + 0.42, state: "listen-still", from: { x: 0, y: 0, scale: yetiBase }, to: { x: 0, y: 0, scale: yetiBase }, ease: "hold", boneAmps: yetiStillLegs },
              { startSec: p + 0.42, endSec: dur, state: "punchline-react", from: { x: 0, y: 0, scale: yetiBase }, to: { x: 0, y: -3, scale: yetiBase * 1.02 }, ease: "easeOutCubic", boneAmps: { body: 0.4, "legs-left": 0.0, "legs-right": 0.0, "left-claw": 1.1, "right-claw": 0.15 } },
            ],
    });

    // Reef Crab (phaseSeed 3.1): sideways defensive shuffle in sandbar, delayed one-claw double-take elsewhere!
    const reefBase = BASE_SCALES["reef-crab"];
    tracks["reef-crab"] = S.createActorTrack({
      actorId: "reef-crab",
      role: roleFor("reef-crab"),
      species: "reef-crab",
      phaseSeed: 3.1,
      states: IS_OUTRO
        ? [
            { startSec: 0, endSec: 0.9, state: "listen-still", from: { x: 0, y: 0, scale: reefBase }, to: { x: 0, y: 0, scale: reefBase }, ease: "hold", boneAmps: yetiStillLegs },
            { startSec: 0.9, endSec: 2.3, state: "scuttle-to-mark", from: { x: 0, y: 0, scale: reefBase }, to: { x: -24, y: 0, scale: reefBase }, ease: "easeInOut", boneAmps: yetiWalkLegs },
            { startSec: 2.3, endSec: dur, state: "punchline-react", from: { x: -24, y: 0, scale: reefBase }, to: { x: -24, y: 0, scale: reefBase * 1.04 }, ease: "hold", boneAmps: { body: 0.4, "legs-left": 0.0, "legs-right": 0.0, "left-claw": 0.9, "right-claw": 1.25 } },
          ]
        : STRAIGHT_ID === "reef-crab" || ZONE_KEY === "sandbar"
          ? [
              { startSec: 0, endSec: 2.0, state: "scuttle-to-mark", from: { x: -24, y: 0, scale: reefBase }, to: { x: 20, y: 0, scale: reefBase * 1.03 }, ease: "easeInOut", boneAmps: yetiWalkLegs },
              { startSec: 2.0, endSec: p + 0.25, state: "listen-still", from: { x: 20, y: 0, scale: reefBase * 1.03 }, to: { x: 20, y: 0, scale: reefBase * 1.03 }, ease: "hold", boneAmps: yetiStillLegs },
              { startSec: p + 0.25, endSec: dur, state: "punchline-react", from: { x: 20, y: 0, scale: reefBase * 1.03 }, to: { x: 24, y: -3, scale: reefBase * 1.05 }, ease: "easeInOut", boneAmps: { body: 0.45, "legs-left": 0.0, "legs-right": 0.0, "left-claw": 1.15, "right-claw": 1.15 } },
            ]
          : [
              { startSec: 0, endSec: p + 0.58, state: "listen-still", from: { x: 0, y: 0, scale: reefBase }, to: { x: 0, y: 0, scale: reefBase }, ease: "hold", boneAmps: yetiStillLegs },
              { startSec: p + 0.58, endSec: dur, state: "punchline-react", from: { x: 0, y: 0, scale: reefBase }, to: { x: 8, y: -2, scale: reefBase * 1.02 }, ease: "easeOutCubic", boneAmps: { body: 0.3, "legs-left": 0.0, "legs-right": 0.0, "left-claw": 0.0, "right-claw": 1.25 } },
            ],
    });

    // Peacock Mantis Shrimp (phaseSeed 5.0): coiled watch + fast rimshot club snap!
    const mantisBase = BASE_SCALES["mantis-shrimp"];
    tracks["mantis-shrimp"] = S.createActorTrack({
      actorId: "mantis-shrimp",
      role: roleFor("mantis-shrimp"),
      species: "mantis-shrimp",
      phaseSeed: 5.0,
      states: IS_OUTRO
        ? [
            { startSec: 0, endSec: 1.2, state: "listen-still", from: { x: 0, y: 0, scale: mantisBase }, to: { x: 0, y: 0, scale: mantisBase }, ease: "hold", boneAmps: { body: 0.25, tail: 0.2, "left-club": 0.1, "right-club": 0.1, "left-eye": 0.85, "right-eye": 0.85 } },
            { startSec: 1.2, endSec: dur, state: "punchline-react", from: { x: 0, y: 0, scale: mantisBase }, to: { x: -16, y: -2, scale: mantisBase * 1.04 }, ease: "easeOutCubic", boneAmps: { body: 0.45, tail: 0.65, "left-club": 1.2, "right-club": 1.2, "left-eye": 0.9, "right-eye": 0.9 } },
          ]
        : [
            { startSec: 0, endSec: p + 0.08, state: "listen-still", from: { x: 0, y: 0, scale: mantisBase }, to: { x: 0, y: 0, scale: mantisBase }, ease: "hold", boneAmps: { body: 0.22, tail: 0.15, "left-club": 0.0, "right-club": 0.0, "left-eye": 0.75, "right-eye": 0.75 } },
            { startSec: p + 0.08, endSec: dur, state: "punchline-react", from: { x: 0, y: 0, scale: mantisBase }, to: { x: -14, y: -4, scale: mantisBase * (SPEAKER_ID === "mantis-shrimp" ? 1.07 : 1.02) }, ease: "easeOutCubic", boneAmps: { body: 0.45, tail: 0.8, "left-club": 1.3, "right-club": 1.15, "left-eye": 0.95, "right-eye": 0.95 } },
          ],
    });
  }

  window.__init = async function () {
    stage = document.getElementById("shotStage");
    layerBgFar = document.getElementById("layerBgFar");
    layerMidBack = document.getElementById("layerMidBack");
    layerStage = document.getElementById("layerStage");
    layerBubbles = document.getElementById("layerBubbles");
    layerFgFrame = document.getElementById("layerFgFrame");
    causticGlow = document.getElementById("causticGlow");
    fgFrameImg = document.getElementById("fgFrameImg");
    clownWrap = document.getElementById("clownWrap");
    barreleyeWrap = document.getElementById("barreleyeWrap");
    dumboWrap = document.getElementById("dumboWrap");
    siphWrap = document.getElementById("siphWrap");
    yetiActor = document.getElementById("yeticrabActor");
    reefActor = document.getElementById("reefcrabActor");
    mantisActor = document.getElementById("mantisshrimpActor");
    shrimpA = document.getElementById("shrimpA");
    shrimpB = document.getElementById("shrimpB");
    bubbleEls = BUBBLE_SPECS.map((_, i) => document.getElementById("bub" + i));

    ${outroInitScript}

    const { dur, punchTime } = resolveTiming();
    buildTracks(dur, punchTime);

    // Distinct phaseOffsets and frequencies per creature so zero limbs wave in unison!
    yetiRig = S.createRig(yetiActor, {
      actorId: "yeti-crab",
      depthPlane: "${layerFor("yeti-crab") === "stage" ? "fg" : "mid"}",
      bones: {
        body: { ampDeg: 2.6, hz: 0.24, swayY: 2.4, stretchAmp: 0.015, phaseOffset: 1.4, phaseDelayRad: 0.0 },
        "legs-left": { ampDeg: 7.5, hz: 0.78, phaseOffset: 1.1, phaseDelayRad: 0.25 },
        "legs-right": { ampDeg: 7.5, hz: 0.78, phaseOffset: 4.2, phaseDelayRad: 0.35 },
        "left-claw": { ampDeg: 13.0, hz: 0.38, phaseOffset: 1.7, phaseDelayRad: 0.55 },
        "right-claw": { ampDeg: 13.0, hz: 0.38, phaseOffset: 2.9, phaseDelayRad: 0.72 },
      },
    });

    reefRig = S.createRig(reefActor, {
      actorId: "reef-crab",
      depthPlane: "${layerFor("reef-crab") === "stage" ? "fg" : "mid"}",
      bones: {
        body: { ampDeg: 2.4, hz: 0.29, swayY: 2.2, stretchAmp: 0.014, phaseOffset: 3.1, phaseDelayRad: 0.0 },
        "legs-left": { ampDeg: 7.8, hz: 0.86, phaseOffset: 2.8, phaseDelayRad: 0.30 },
        "legs-right": { ampDeg: 7.8, hz: 0.86, phaseOffset: 5.9, phaseDelayRad: 0.40 },
        "left-claw": { ampDeg: 12.5, hz: 0.44, phaseOffset: 3.4, phaseDelayRad: 0.60 },
        "right-claw": { ampDeg: 12.5, hz: 0.44, phaseOffset: 4.6, phaseDelayRad: 0.78 },
      },
    });

    mantisRig = S.createRig(mantisActor, {
      actorId: "mantis-shrimp",
      depthPlane: "${layerFor("mantis-shrimp") === "stage" ? "fg" : "mid"}",
      bones: {
        body: { ampDeg: 2.2, hz: 0.33, swayY: 2.0, stretchAmp: 0.012, phaseOffset: 5.0, phaseDelayRad: 0.0 },
        tail: { restRotDeg: -8, ampDeg: 8.5, hz: 0.48, phaseOffset: 5.4, phaseDelayRad: 0.38 },
        "left-club": { restRotDeg: -5, ampDeg: 12.0, hz: 0.62, phaseOffset: 5.1, phaseDelayRad: 0.42 },
        "right-club": { restRotDeg: 10, ampDeg: 12.0, hz: 0.62, phaseOffset: 6.2, phaseDelayRad: 0.52 },
        "left-eye": { ampDeg: 14.0, hz: 0.85, phaseOffset: 4.8, phaseDelayRad: 0.22 },
        "right-eye": { ampDeg: 14.0, hz: 0.85, phaseOffset: 0.9, phaseDelayRad: 0.30 },
      },
    });

    // Staggered reaction impulses (NEVER on the exact same frame!)
    if (IS_OUTRO) {
      S.cueImpulse(yetiRig, 1.5, { ampDeg: 20, freqHz: 1.0, decay: 2.2, boneId: "left-claw" });
      S.cueImpulse(reefRig, 2.3, { ampDeg: 20, freqHz: 1.05, decay: 2.2, boneId: "right-claw" });
      S.cueImpulse(mantisRig, 1.25, { ampDeg: 22, freqHz: 1.15, decay: 2.5, boneId: "left-club" });
    } else {
      // Mantis snaps ba-dum-tss rimshot right on punchline +0.08s
      S.cueImpulse(mantisRig, punchTime + 0.08, { ampDeg: 28, freqHz: 1.35, decay: 2.8, boneId: "left-club" });
      S.cueImpulse(mantisRig, punchTime + 0.22, { ampDeg: 22, freqHz: 1.25, decay: 2.8, boneId: "right-club" });
      // Yeti laughs slightly delayed (+0.42s)
      S.cueImpulse(yetiRig, punchTime + (SPEAKER_ID === "yeti-crab" ? 0.0 : 0.42), { ampDeg: 18, freqHz: 0.95, decay: 2.3, boneId: "left-claw" });
      // Reef crab delayed double-take (+0.58s)
      S.cueImpulse(reefRig, punchTime + (STRAIGHT_ID === "reef-crab" ? 0.25 : 0.58), { ampDeg: 18, freqHz: 1.05, decay: 2.4, boneId: "right-claw" });
      ${speakerBone ? `S.cueImpulse(${speaker === "yeti-crab" ? "yetiRig" : speaker === "reef-crab" ? "reefRig" : "mantisRig"}, Math.max(0.2, punchTime - 0.12), { ampDeg: 22, freqHz: 1.1, decay: 2.1, boneId: ${JSON.stringify(speakerBone)} });` : ""}
    }

    clownMesh = S.createLivingMesh(clownWrap, "/assets/char-clownfish.png", {
      meshId: "clown-tank",
      actorId: "clownfish",
      depthPlane: "${layerFor("clownfish") === "stage" ? "fg" : "mid"}",
      phaseOffset: 0.7,
      width: ${layout.clownfish.w},
      height: ${layout.clownfish.h},
      modes: [
        { type: "swimWave", anchorSide: "right", anchorLeft: 0.22, ampPx: 18, freqHz: 1.28, wavelength: 1.25 },
        { type: "eyeRotateMask", cx: 0.78, cy: 0.38, radius: 0.12, ampDeg: 16, freqHz: 0.92, translatePx: 4 },
        { type: "softBodyPulse", ampPx: 4.0, freqHz: 0.74 },
        { type: "fluidWarp", ampPx: 3.5, freqHz: 0.62, scale: 2.2 },
      ],
    });

    barreleyeMesh = S.createLivingMesh(barreleyeWrap, "/assets/char-barreleye-glide.png", {
      meshId: "barreleye-tank",
      actorId: "barreleye",
      depthPlane: "${layerFor("barreleye") === "stage" ? "fg" : "mid"}",
      phaseOffset: 2.3,
      width: ${layout.barreleye.w},
      height: ${layout.barreleye.h},
      modes: [
        { type: "swimWave", anchorSide: "right", anchorLeft: 0.24, ampPx: 10, freqHz: 0.34, wavelength: 1.35 },
        { type: "eyeRotateMask", cx: 0.85, cy: 0.35, radius: 0.15, ampDeg: 28, freqHz: 0.55, translatePx: 7 },
        { type: "softBodyPulse", ampPx: 3.0, freqHz: 0.28 },
        { type: "fluidWarp", ampPx: 2.5, freqHz: 0.26, scale: 2.3 },
      ],
    });

    dumboMesh = S.createLivingMesh(dumboWrap, "/assets/char-dumbo-float.png", {
      meshId: "dumbo-tank",
      actorId: "dumbo",
      depthPlane: "${layerFor("dumbo") === "stage" ? "fg" : "mid"}",
      phaseOffset: 4.1,
      width: ${layout.dumbo.w},
      height: ${layout.dumbo.h},
      modes: [
        { type: "wingFlap", centerX: 0.5, centerY: 0.30, ampPx: 16, freqHz: 0.38 },
        { type: "tentacleWave", centerX: 0.5, centerY: 0.52, maskMinR: 0.18, lobes: 6, ampPx: 13, freqHz: 0.36 },
        { type: "softBodyPulse", ampPx: 5.5, freqHz: 0.32 },
        { type: "fluidWarp", ampPx: 3.8, freqHz: 0.28, scale: 2.1 },
      ],
    });

    siphMesh = S.createLivingMesh(siphWrap, "/assets/char-siphonophore.png", {
      meshId: "siph-tank",
      actorId: "siphonophore",
      depthPlane: "mid",
      phaseOffset: 3.7,
      width: ${layout.siphonophore.w},
      height: ${layout.siphonophore.h},
      modes: [
        { type: "tentacleWave", centerX: 0.5, centerY: 0.35, maskMinR: 0.14, lobes: 5, ampPx: 11, freqHz: 0.28 },
        { type: "softBodyPulse", ampPx: 4.0, freqHz: 0.24 },
        { type: "fluidWarp", ampPx: 3.0, freqHz: 0.22, scale: 2.0 },
      ],
    });

    await S.awaitStageImages(document);
  };

  window.__seek = function (sec, prog) {
    const { dur, punchTime } = resolveTiming();
    const punchCue = S.cuePhase(sec, [CUE_KEYWORD], { leadSec: 0.12, durationSec: 1.5, fallbackProg: IS_OUTRO ? 0.4 : 0.56 });

    // True 5-layer independent camera parallax (0.20x -> 0.56x -> 1.00x -> 1.32x -> 1.60x)
    S.stepParallaxCamera(
      [
        { id: "bg-far", el: layerBgFar, depthPlane: "bg-far", parallax: 0.20, scaleMult: 0.28 },
        { id: "mid-back", el: layerMidBack, depthPlane: "mid", parallax: 0.56, scaleMult: 0.62 },
        { id: "stage", el: layerStage, depthPlane: "fg", parallax: 1.00, scaleMult: 1.00 },
        { id: "bubbles", el: layerBubbles, depthPlane: "fg", parallax: 1.32, scaleMult: 1.12 },
        { id: "fg-frame", el: layerFgFrame, depthPlane: "fg-frame", parallax: 1.60, scaleMult: 1.24 },
      ],
      sec,
      CAMERA_BEATS,
      { durationSec: dur, driftPx: 0, driftScale: 0 }
    );
    stage.setAttribute("data-shot-id", sec >= punchTime ? ${JSON.stringify(shotId + "-punch")} : ${JSON.stringify(shotId + "-setup")});
    S.stepDisneyGlow(causticGlow, sec, { hz: 0.34, minOpacity: 0.24, maxOpacity: 0.54 });

    // Gentle independent kelp frame sway
    if (fgFrameImg) {
      const kelpSway = Math.sin(sec * 0.42 + 0.9) * 3.5;
      fgFrameImg.style.transform = "translateX(" + kelpSway.toFixed(1) + "px)";
    }

    const speakerEl = document.getElementById(${JSON.stringify(speakerDomId)});
    const straightEl = document.getElementById(${JSON.stringify(straightDomId)});
    S.stepInteraction(speakerEl, straightEl, { type: IS_OUTRO ? "syncReaction" : "lookAt", startSec: 0.2, endSec: dur, amplitudePx: 14 }, sec);
    S.stepInteraction(mantisRig, speakerEl, { type: "lookAt", aimBoneId: "left-eye", startSec: 0, endSec: dur, amplitudePx: 10 }, sec);

    // Rising glass-rim aquarium bubbles in their own 1.32x parallax plane
    const tankH = ${height};
    for (let i = 0; i < BUBBLE_SPECS.length; i++) {
      const b = BUBBLE_SPECS[i];
      const el = bubbleEls[i];
      if (!el) continue;
      const cycle = ((b.phase + (sec * b.speed) / (tankH + 120)) % 1 + 1) % 1;
      const by = tankH + 40 - cycle * (tankH + 120);
      const bx = Math.sin(sec * 1.45 + i * 2.1) * b.wobble;
      const alpha = cycle < 0.08 ? cycle / 0.08 : cycle > 0.9 ? (1 - cycle) / 0.1 : 0.78;
      el.style.transform = "translate(" + bx.toFixed(1) + "px, " + by.toFixed(1) + "px)";
      el.style.opacity = alpha.toFixed(3);
    }

    // Independent species acting tracks (distinct state timelines, stillness, & staggered reactions)
    const cSt = S.stepActorTrack(tracks.clownfish, sec);
    clownWrap.style.transform = "translate(-50%, -50%) translate(" + cSt.x + "px, " + cSt.y + "px) rotate(" + cSt.rotDeg + "deg) scale(" + cSt.scale + ")";
    S.stepLivingMesh(clownMesh, sec, { ampScale: cSt.meshAmp });

    const bSt = S.stepActorTrack(tracks.barreleye, sec);
    const eyeRollSurge = sec >= punchTime + 0.18 && sec <= punchTime + 1.8 ? 1.55 : bSt.meshAmp;
    barreleyeWrap.style.transform = "translate(-50%, -50%) translate(" + bSt.x + "px, " + bSt.y + "px) rotate(" + bSt.rotDeg + "deg) scale(" + bSt.scale + ")";
    S.stepLivingMesh(barreleyeMesh, sec, { ampScale: eyeRollSurge });

    const dSt = S.stepActorTrack(tracks.dumbo, sec);
    dumboWrap.style.transform = "translate(-50%, -50%) translate(" + dSt.x + "px, " + dSt.y + "px) rotate(" + dSt.rotDeg + "deg) scale(" + dSt.scale + ")";
    S.stepLivingMesh(dumboMesh, sec, { ampScale: dSt.meshAmp });

    const sDriftX = Math.sin(sec * 0.24 + 3.7) * 26;
    const sDriftY = Math.cos(sec * 0.19 + 1.1) * 18;
    siphWrap.style.transform = "translate(-50%, -50%) translate(" + sDriftX.toFixed(1) + "px, " + sDriftY.toFixed(1) + "px)";
    S.stepLivingMesh(siphMesh, sec, { ampScale: 0.72 });

    // Crustacean articulated multi-bone rigs (walking legs planted still unless scuttling!)
    const ySt = S.stepActorTrack(tracks["yeti-crab"], sec);
    yetiActor.style.transform = "translate(" + ySt.x + "px, " + ySt.y + "px) scale(" + ySt.scale + ")";
    S.stepRig(yetiRig, sec, { ampScale: ySt.rigAmp, boneAmps: ySt.boneAmps || undefined });

    const rSt = S.stepActorTrack(tracks["reef-crab"], sec);
    reefActor.style.transform = "translate(" + rSt.x + "px, " + rSt.y + "px) scale(" + rSt.scale + ")";
    S.stepRig(reefRig, sec, { ampScale: rSt.rigAmp, boneAmps: rSt.boneAmps || undefined });

    const mSt = S.stepActorTrack(tracks["mantis-shrimp"], sec);
    mantisActor.style.transform = "translate(" + mSt.x + "px, " + mSt.y + "px) scale(" + mSt.scale + ")";
    S.stepRig(mantisRig, sec, { ampScale: mSt.rigAmp, boneAmps: mSt.boneAmps || undefined });

    // Ambient un-synced shrimp cruising across mid-back tank
    S.stepEcosystem(
      [
        { id: "shrimp-bg", el: shrimpA, depthPlane: "mid", baseX: 290 + prog * 180, baseY: 505, ampX: 38, ampY: 10, hz: 0.31, phase: 0.3, tiltAmpDeg: 5 },
        { id: "shrimp-mid", el: shrimpB, depthPlane: "mid", baseX: 540 - prog * 210, baseY: 465, ampX: 32, ampY: 12, hz: 0.43, phase: 3.4, tiltAmpDeg: 6 },
      ],
      sec
    );

    ${outroSeekScript}
  };
})();
</script>
</body>
</html>
`;
}

function buildAquariumEpisodeStoryboard({
  episodeNumber = 1,
  title = "",
  format = "9:16",
  voice = {},
  sketches = null,
  brand = {},
} = {}) {
  const ep = Math.max(1, Math.round(Number(episodeNumber) || 1));
  const cleanFormat = format === "16:9" ? "16:9" : "9:16";
  const effectiveBrand = { ...DEFAULT_AQUARIUM_BRAND, ...(brand || {}) };
  const chosenSketches = Array.isArray(sketches) && sketches.length > 0 ? sketches : DAD_JOKE_BANK.slice(0, 4);
  const resolvedTitle =
    String(title || "").trim() || EPISODE_TITLE_TEMPLATES[(ep - 1) % EPISODE_TITLE_TEMPLATES.length](ep);

  const scenes = chosenSketches.map((sk, idx) => {
    const id = `s${String(idx + 1).padStart(2, "0")}-${sk.id}`;
    const bgImage = AQUARIUM_TANK_PLATES[sk.zone] || AQUARIUM_TANK_PLATES.wide;
    const sfxList = Array.isArray(sk.sfx) && sk.sfx.length ? sk.sfx : ["bubbles", "rimshot", "giggle_chime"];
    return {
      id,
      chapter: sk.chapter || `Joke ${idx + 1}`,
      emotion: "warm",
      seed: 42,
      speed: 0.88,
      pauseAfterSec: 0.25,
      transition: idx === 0 ? "cut" : "dissolve",
      locked: false,
      skipped: false,
      narration: sk.narration,
      storyBeat: {
        intent: idx === 0 ? "hook" : idx === 1 ? "build" : idx === 2 ? "proof" : "solution",
        expectedMood: "warm",
        visualSubject: `All aquarium creatures inside the shared tank while ${sk.speaker} delivers '${sk.punchline}'`,
        keyTerms: [sk.cueKeyword, sk.speaker, sk.zone].filter(Boolean),
      },
      visual: {
        type: "motion-html",
        template: "custom",
        htmlSrc: `${id}.html`,
        kicker: sk.kicker || "TANK COMEDY NIGHT",
        title: sk.title || sk.chapter || "Aquarium Dad Joke",
        subtitle: sk.punchline,
        bgImage,
        motionCues: [
          {
            id: `${id}-intro`,
            keyword: sk.introKeyword || sk.cueKeyword || "fish",
            target: sk.speaker,
            action: "bob",
            leadSec: 0,
            durationSec: 0.6,
            defaultProg: 0.16,
            sfx: sfxList[0] || "bubbles",
          },
          {
            id: `${id}-punch`,
            keyword: sk.cueKeyword,
            target: sk.speaker,
            action: "punchline-pop",
            leadSec: 0,
            durationSec: 0.7,
            defaultProg: 0.62,
            sfx: sfxList[1] || "rimshot",
          },
          {
            id: `${id}-laugh`,
            keyword: sk.cueKeyword,
            target: "reef-crab",
            action: "claw-cheer",
            leadSec: 0.35,
            durationSec: 0.55,
            defaultProg: 0.82,
            sfx: sfxList[2] || "giggle_chime",
          },
        ],
      },
    };
  });

  const outroId = `s${String(scenes.length + 1).padStart(2, "0")}-outro`;
  // 9:16 Shorts end on the payoff — no GitHub/subscribe promo tail (publish gate + retention).
  if (cleanFormat === "16:9") scenes.push({
    id: outroId,
    chapter: "Outro",
    emotion: "warm",
    seed: 42,
    speed: 0.88,
    pauseAfterSec: 0.25,
    transition: "dissolve",
    locked: false,
    skipped: false,
    narration: `Subscribe for more Tank Comedy Night, and comment your best sea dad joke or next slop idea below. [pause 0.25s] Built open source at github.com/${effectiveBrand.githubHandle || "example"}.`,
    storyBeat: {
      intent: "cta",
      expectedMood: "warm",
      visualSubject: "Full aquarium ensemble waving goodbye with open-source outro strip",
      keyTerms: ["subscribe", "comment", "dad joke", "github"],
    },
    visual: {
      type: "motion-html",
      template: "custom",
      htmlSrc: `${outroId}.html`,
      kicker: "TANK COMEDY NIGHT",
      title: "Send Your Best Sea Dad Joke",
      subtitle: effectiveBrand.displayRepoUrl || "github.com/example/pocket-cloud-video-studio",
      bgImage: AQUARIUM_TANK_PLATES.wide,
      repoUrl: effectiveBrand.repoUrl || DEFAULT_AQUARIUM_REPO_URL,
      motionCues: [
        {
          id: `${outroId}-wave`,
          keyword: "Subscribe",
          target: "yeti-crab",
          action: "wave",
          leadSec: 0,
          durationSec: 0.6,
          defaultProg: 0.22,
          sfx: "bubbles",
        },
        {
          id: `${outroId}-github`,
          keyword: "comment",
          target: "reef-crab",
          action: "claw-cheer",
          leadSec: 0,
          durationSec: 0.6,
          defaultProg: 0.65,
          sfx: "giggle_chime",
        },
      ],
    },
  });

  const storyboard = {
    version: 1,
    title: resolvedTitle,
    format: cleanFormat,
    fps: 30,
    series: {
      id: AQUARIUM_SERIES_ID,
      name: AQUARIUM_SERIES_NAME,
      episodeNumber: ep,
      humorPolicy: AQUARIUM_HUMOR_POLICY,
      sharedTank: true,
      sketchIds: chosenSketches.map((s) => s.id),
    },
    voice: {
      mode: voice.mode || "cloned",
      voiceId: voice.voiceId || "narrator",
      engine: voice.engine || "chatterbox",
      speed: Number(voice.speed) || 0.88,
      emotion: voice.emotion || "warm",
    },
    voiceLock: {
      enforce: true,
      anchorSeed: 42,
      maxExagDelta: 0.25,
      maxSpeedDelta: 0.05,
      maxF0DriftSt: 2.5,
      maxLoudnessDriftDb: 2.8,
      maxEmotionChangesPerScene: 2,
      allowPitchShift: false,
    },
    pacing: {
      enforce: true,
      targetMinWpm: 140,
      targetMaxWpm: 160,
      maxVisualIntervalSec: 5.5,
      maxSilenceGapSec: 0.4,
      rehookIntervalSec: 150,
    },
    styleLock: {
      theme: "dark-studio",
      visualFamily: "layered-2d-sprites",
      allowedVisualTypes: ["motion-html"],
      accent: "#38bdf8",
      secondaryAccent: "#fbbf24",
      scoobyStandard: false,
      storyStyle: "aquarium-dad-jokes-v1",
      artStylePrompt:
        "Warm twilight storybook gouache and colored-pencil glowing reef aquarium illustration, teal-indigo water, warm golden caustics, lush coral, strictly textless",
    },
    lifeRules: {
      enforce: true,
      enforceJointArticulation: true,
      minHeroDof: 5,
      minArticulatedParts: 4,
      minLivingActors: 2,
      minEcosystemCount: 1,
      minInteractions: 1,
      minDepthPlanes: 3,
      minInternalDeformVariance: 0.02,
      maxSceneOverrideRatio: 0.4,
      minOverrideReasonLength: 10,
      requireSecondaryFollowThrough: true,
    },
    closingLoop: {
      enabled: cleanFormat === "16:9",
      githubHandle: effectiveBrand.githubHandle || "example",
      repoUrl: effectiveBrand.repoUrl || DEFAULT_AQUARIUM_REPO_URL,
      requireSubscribeCta: cleanFormat === "16:9",
      requireIdeaPrompt: cleanFormat === "16:9",
    },
    factCheck: {
      required: false,
      verified: false,
      notes: "Purely fictional wholesome aquarium dad-joke comedy sketch series.",
    },
    music: {
      track: "cozy-mystery.wav",
      volumeDb: -24,
    },
    captions: {
      burnIn: true,
      style: cleanFormat === "9:16" ? "shorts-pop" : "clean-stroke",
    },
    thumbnail: {
      title: "TANK COMEDY NIGHT",
      subtitle: "",
      accent: "#38bdf8",
      badge: "",
      style: "default",
      layout: "hero-bold",
      bgSceneId: "",
      bgImage: AQUARIUM_TANK_PLATES.thumbnail,
    },
    scenes,
  };

  return storyboard;
}

function scaffoldAquariumEpisode({
  store,
  seriesDir,
  episodeNumber = null,
  projectId = "",
  title = "",
  format = "9:16",
  voice = {},
  sketches = null,
  sketchCount = 4,
  brand = {},
  defaultLinks = [],
} = {}) {
  if (!store) throw new Error("store is required");
  if (!seriesDir) throw new Error("seriesDir is required");

  const seriesAssetsDir = path.join(seriesDir, "assets");
  const state = loadSeriesState(seriesDir);
  const ep =
    episodeNumber !== null && episodeNumber !== undefined && Number(episodeNumber) > 0
      ? Math.round(Number(episodeNumber))
      : state.nextEpisodeNumber;
  const effectiveBrand = { ...DEFAULT_AQUARIUM_BRAND, ...(brand || {}) };

  const chosenSketches = selectSketchesForEpisode({
    state,
    count: Math.max(3, Math.min(6, Number(sketchCount) || 4)),
    requestedSketches: sketches,
  });
  const humorAudit = auditAquariumComedySketch(chosenSketches);
  if (!humorAudit.ok) {
    const err = new Error(
      `Aquarium sketch humor check failed: ${humorAudit.checks.map((c) => c.message).join("; ")}`
    );
    err.statusCode = 400;
    err.checks = humorAudit.checks;
    throw err;
  }

  const storyboard = buildAquariumEpisodeStoryboard({
    episodeNumber: ep,
    title,
    format,
    voice,
    sketches: chosenSketches,
    brand: effectiveBrand,
  });

  const resolvedId =
    String(projectId || "").trim() || `${AQUARIUM_SERIES_ID}-ep${String(ep).padStart(2, "0")}`;

  let proj = null;
  try {
    proj = store.getProject(resolvedId);
  } catch {}
  if (!proj) {
    proj = store.createProject({
      id: resolvedId,
      title: storyboard.title,
      topic: `${AQUARIUM_SERIES_NAME} Episode ${ep}: wholesome cute dad-joke comedy sketches inside our shared living aquarium tank.`,
      format: storyboard.format,
      voiceId: storyboard.voice.voiceId,
      voiceMode: storyboard.voice.mode,
      tags: ["AquariumComedy", "DadJokes", "AgenticAI", "TankComedyNight", "Shorts"],
      repoUrl: effectiveBrand.repoUrl || DEFAULT_AQUARIUM_REPO_URL,
      blogUrl:
        (Array.isArray(defaultLinks) &&
          (defaultLinks.find((l) => /swiftirons\.com/i.test(l.url || "")) || {}).url) ||
        "",
    });
  }

  // Copy all ready shared-tank assets into the episode's assets/ folder.
  const assetStatus = inspectSeriesAssets(seriesAssetsDir);
  for (const fname of assetStatus.readyAssets) {
    const src = path.join(seriesAssetsDir, fname);
    const dst = path.join(proj.assetsDir, fname);
    fs.copyFileSync(src, dst);
  }

  // Generate deterministic StageKit HTML for every scene in the shared tank.
  const writtenHtml = [];
  for (let i = 0; i < chosenSketches.length; i++) {
    const sk = chosenSketches[i];
    const sceneId = `s${String(i + 1).padStart(2, "0")}-${sk.id}`;
    const html = generateAquariumSceneHtml(
      { ...sk, id: sceneId, isOutro: false },
      { format: storyboard.format, assetsDir: proj.assetsDir, brand: effectiveBrand }
    );
    const outPath = path.join(proj.assetsDir, `${sceneId}.html`);
    fs.writeFileSync(outPath, html, "utf8");
    writtenHtml.push(`${sceneId}.html`);
  }
  const outroId = `s${String(chosenSketches.length + 1).padStart(2, "0")}-outro`;
  const outroHtml = generateAquariumSceneHtml(
    {
      id: outroId,
      zone: "wide",
      speaker: "yeti-crab",
      straightMan: "reef-crab",
      cueKeyword: "comment",
      reactionPop: "SEND A JOKE!",
      kicker: "TANK COMEDY NIGHT",
      isOutro: true,
    },
    { format: storyboard.format, assetsDir: proj.assetsDir, brand: effectiveBrand }
  );
  fs.writeFileSync(path.join(proj.assetsDir, `${outroId}.html`), outroHtml, "utf8");
  writtenHtml.push(`${outroId}.html`);

  const savedSb = store.saveStoryboard(proj.id, storyboard);
  // Drop any stale Story Knowledge Graph so assembler rebuilds cues cleanly from the updated storyboard.
  try {
    const graphPath = path.join(proj.rootDir || path.dirname(proj.assetsDir), "video-graph.json");
    if (fs.existsSync(graphPath)) fs.unlinkSync(graphPath);
  } catch {}

  // Merge pronunciation helpers safely.
  if (typeof store.getPronunciation === "function" && typeof store.savePronunciation === "function") {
    const curPron = store.getPronunciation() || {};
    store.savePronunciation({ ...DEFAULT_PRONUNCIATION_EXTRAS, ...curPron });
  }

  // Attach crisp YouTube metadata & tags.
  const descLines = [
    `All of our aquarium buddies share one cozy reef tank for Episode ${ep} of ${AQUARIUM_SERIES_NAME} — strictly cute dad jokes only!`,
    "",
    "#AquariumComedy #DadJokes #AgenticAI",
  ];
  const links = [
    ...(Array.isArray(defaultLinks) ? defaultLinks : []),
  ];
  store.updateMeta(proj.id, {
    title: savedSb.title,
    description: descLines.join("\n"),
    tags: [
      "AquariumComedy",
      "DadJokes",
      "TankComedyNight",
      "FishJokes",
      "CrabPuns",
      "SeaCreatures",
      "AnimatedShorts",
      "AgenticAI",
      "WholesomeHumor",
      "Shorts",
    ],
    repoUrl: effectiveBrand.repoUrl || DEFAULT_AQUARIUM_REPO_URL,
    ...(links.length ? { links } : {}),
  });

  // Record episode in series state so future episodes pick fresh jokes automatically.
  const episodeRec = {
    episodeNumber: ep,
    projectId: proj.id,
    title: savedSb.title,
    format: savedSb.format,
    sketchIds: chosenSketches.map((s) => s.id),
    fingerprint: sha256Short(chosenSketches.map((s) => s.id).join(",")),
    createdAt: new Date().toISOString(),
  };
  const nextUsed = Array.from(new Set([...state.usedJokeIds, ...chosenSketches.map((s) => s.id)]));
  const nextEpisodes = [
    episodeRec,
    ...state.episodes.filter((e) => e.projectId !== proj.id),
  ].slice(0, 50);
  const nextState = saveSeriesState(seriesDir, {
    ...state,
    nextEpisodeNumber: Math.max(state.nextEpisodeNumber, ep + 1),
    usedJokeIds: nextUsed,
    episodes: nextEpisodes,
  });

  return {
    ok: true,
    project: store.getProject(proj.id),
    storyboard: savedSb,
    episode: episodeRec,
    writtenHtml,
    humorAudit,
    assets: assetStatus,
    seriesState: nextState,
  };
}

module.exports = {
  AQUARIUM_SERIES_ID,
  AQUARIUM_SERIES_NAME,
  AQUARIUM_HUMOR_POLICY,
  AQUARIUM_TANK_PLATES,
  AQUARIUM_CAST,
  REQUIRED_SERIES_ASSETS,
  DAD_JOKE_BANK,
  DEFAULT_PRONUNCIATION_EXTRAS,
  DEFAULT_RIG_LAYOUTS,
  loadSeriesState,
  saveSeriesState,
  inspectSeriesAssets,
  syncSeriesAssetLibrary,
  auditAquariumComedySketch,
  selectSketchesForEpisode,
  resolveRigLayoutWithDimensions,
  generateAquariumSceneHtml,
  buildAquariumEpisodeStoryboard,
  scaffoldAquariumEpisode,
};
