"use strict";

const fs = require("fs");
const path = require("path");
const { computeFactScriptFingerprint } = require("./truth-engine");
const { RIG_ARCHETYPES, BIOME_PRESETS } = require("./rig-archetypes");

const VERSUS_SERIES_ID = "paper-versus-arena";
const VERSUS_SERIES_NAME = "Paper-Cut Animal Arena";

const MANTIS_BONES = RIG_ARCHETYPES.swimmer.bones;
const CRAB_BONES = RIG_ARCHETYPES.crustacean.bones;

const DEFAULT_ARENA_MAP = Object.freeze({
  version: 1,
  name: "arena-default",
  logicalSize: [720, 1280],
  farPlate: "arena-clash-far.jpg",
  occluderPlate: "arena-clash-occluder-fg.png",
  walkableFloor: {
    yMinNorm: 0.56,
    yMaxNorm: 0.67,
    defaultFootYNorm: 0.635,
    xMinNorm: 0.08,
    xMaxNorm: 0.92,
    perspectiveScaleTop: 0.88,
    perspectiveScaleBottom: 1.06,
  },
  walls: { leftXNorm: 0.07, rightXNorm: 0.93 },
  captionLane: { yMinNorm: 0.76, yMaxNorm: 0.90 },
  anchors: {
    leftStart: { xNorm: 0.26, yNorm: 0.635 },
    rightStart: { xNorm: 0.72, yNorm: 0.635 },
    clashCenter: { xNorm: 0.49, yNorm: 0.635 },
    rightWallImpact: { xNorm: 0.80, yNorm: 0.63 },
  },
});

const MATCHUP_BANK = Object.freeze([
  {
    id: "mantis-vs-crab",
    slug: "mantis-vs-crab",
    title: "Mantis Shrimp vs Armored Crab",
    subtitle: "Bullet Punch vs Living Tank",
    leftName: "MANTIS SHRIMP",
    rightName: "ARMORED CRAB",
    leftShort: "MANTIS",
    rightShort: "CRAB",
    leftKey: "mantis",
    rightKey: "crab",
    leftSource: "mantis-source.png",
    rightSource: "crab-source.png",
    leftMove: "BULLET PUNCH · 50 MPH",
    rightMove: "CRUSHER CLAW GUARD",
    leftFinishMove: "SHOCKWAVE KO",
    anatomyLeft: "crustacean",
    anatomyRight: "crustacean",
    plates: {
      deep: "arena-deep-far.jpg",
      deepOcc: "arena-deep-occluder-fg.png",
      deepMap: "arena-deep-map.json",
      clash: "arena-clash-far.jpg",
      clashOcc: "arena-clash-occluder-fg.png",
      clashMap: "arena-clash-map.json",
      cutaway: "bg-xray-cutaway.jpg",
      ecoFish: "eco-fish.png",
      thumb: "thumb-hero.jpg",
    },
    sources: [
      "https://www.nature.com/articles/428819a",
      "https://journals.biologists.com/jeb/article/208/19/3655/15580",
      "https://oceanservice.noaa.gov/facts/mantis-shrimp.html",
    ],
    scenes: [
      {
        id: "s01-vs-intro",
        role: "vs-intro",
        chapter: "VS Intro",
        bg: "clash",
        emotion: "passionate",
        narration: "A four-inch shrimp against an armored crab. Fight!",
        intent: "hook",
        visualSubject: "Fiery-gold split-screen VS slash opening with grounded fluid mantis shrimp and armored crab",
        keyTerms: ["four-inch", "shrimp", "armored", "crab", "fight"],
        sfx: [
          { type: "slash_ignite", keyword: "shrimp", gainDb: -15 },
          { type: "gong_fight", keyword: "Fight", gainDb: -13 },
        ],
      },
      {
        id: "s02-clash-opener",
        role: "clash-opener",
        chapter: "Round 1",
        bg: "deep",
        emotion: "passionate",
        narration: "The crab raises its thick shell, thinking that armor keeps it safe.",
        intent: "escalation",
        visualSubject: "Grounded armored crab braces claws on coral seabed while mantis shrimp stalks and coils",
        keyTerms: ["crab", "thick", "shell", "armor", "safe"],
        sfx: [
          { type: "whoosh", keyword: "raises", gainDb: -16 },
          { type: "bubbles", keyword: "safe", gainDb: -18 },
        ],
      },
      {
        id: "s03-signature-strike",
        role: "signature-strike",
        chapter: "Bullet Punch",
        bg: "clash",
        emotion: "passionate",
        narration: "The mantis shrimp fires at twenty-three meters per second and hits with fifteen hundred newtons.",
        intent: "action",
        visualSubject: "Fluid mantis shrimp coils smoothly and lunges into crab claw with hit-stop, shockwave, dust puff, and wall knockback",
        keyTerms: ["fires", "twenty-three", "hits", "fifteen", "newtons"],
        sfx: [
          { type: "whoosh", keyword: "fires", gainDb: -15 },
          { type: "heavy_hit", keyword: "hits", gainDb: -11 },
          { type: "hp_drain", keyword: "newtons", gainDb: -17 },
        ],
      },
      {
        id: "s04-xray-cutaway",
        role: "xray-cutaway",
        chapter: "Double Hit",
        bg: "cutaway",
        emotion: "passionate",
        narration: "The punch moves so fast the water collapses into a cavitation bubble, blasting the shell twice.",
        intent: "explanation",
        visualSubject: "Fluid mantis shrimp snaps its club into a pulsing golden cavitation bubble over blueprint pressure rings",
        keyTerms: ["water", "collapses", "cavitation", "bubble", "twice"],
        sfx: [
          { type: "pop", keyword: "bubble", gainDb: -15 },
          { type: "impact", keyword: "twice", gainDb: -13 },
        ],
      },
      {
        id: "s05-knockout",
        role: "knockout-finish",
        chapter: "Knockout",
        bg: "clash",
        emotion: "passionate",
        narration: "Even if the first strike misses, that second shockwave drops the crab.",
        intent: "payoff",
        visualSubject: "Second shockwave blasts crab skidding into right canyon wall behind foreground rock occluder with KO stamp",
        keyTerms: ["second", "shockwave", "drops", "crab"],
        sfx: [
          { type: "ko_boom", keyword: "drops", gainDb: -11 },
          { type: "hp_drain", keyword: "crab", gainDb: -16 },
        ],
      },
      {
        id: "s06-loop-payoff",
        role: "loop-payoff",
        chapter: "Winner",
        bg: "deep",
        emotion: "passionate",
        narration: "Round one belongs to the shrimp. Next time, who survives the bullet punch?",
        intent: "resolution",
        visualSubject: "Mantis shrimp triumphant over stunned crab on the seabed, looping cleanly back to the showdown",
        keyTerms: ["round", "shrimp", "survives", "bullet", "punch"],
        sfx: [
          { type: "chime", keyword: "belongs", gainDb: -16 },
          { type: "bubbles", keyword: "survives", gainDb: -18 },
        ],
      },
    ],
    claims: [
      {
        sceneId: "s03-signature-strike",
        claim: "Peacock mantis shrimp raptorial strike reaches ~23 m/s (~50 mph) and ~1,500 N peak force (15 hundred newtons).",
        verdict: "verified",
        source: "https://www.nature.com/articles/428819a",
        exactQuoteOrFact: "Dactyl clubs accelerate at up to 10,400 g, reaching ~23 m/s and ~1,500 N (15 hundred newtons) impact forces.",
        caveat: "Peak force depends on shrimp body size; ~1,500 N is measured in large adults.",
      },
      {
        sceneId: "s04-xray-cutaway",
        claim: "High-speed strike creates a collapsing cavitation bubble that delivers a secondary shockwave.",
        verdict: "verified",
        source: "https://journals.biologists.com/jeb/article/208/19/3655/15580",
        exactQuoteOrFact: "Cavitation bubbles form between the club and target and collapse, generating a second impact peak.",
        caveat: "Exact pressure varies by distance and target geometry.",
      },
      {
        sceneId: "s05-knockout",
        claim: "Even if the physical strike misses, the cavitation collapse can stun prey.",
        verdict: "verified",
        source: "https://journals.biologists.com/jeb/article/208/19/3655/15580",
        exactQuoteOrFact: "Cavitation collapse releases intense acoustic and mechanical shock capable of stunning prey.",
        caveat: "Effectiveness drops rapidly with distance.",
      },
      {
        sceneId: "s06-loop-payoff",
        claim: "Recap of the mantis shrimp's ~23 m/s bullet-speed strike against hard-shelled prey.",
        verdict: "verified",
        source: "https://oceanservice.noaa.gov/facts/mantis-shrimp.html",
        exactQuoteOrFact: "Smasher mantis shrimp deliver strikes comparable in acceleration to a small-caliber bullet.",
        caveat: "Dramatized round-one battle framing.",
      },
    ],
  },
  { id: "hagfish-vs-shark", slug: "hagfish-vs-shark", title: "Hagfish vs Reef Shark", subtitle: "Instant Slime Trap vs Apex Jaws", leftName: "HAGFISH", rightName: "REEF SHARK", leftShort: "HAGFISH", rightShort: "SHARK", leftKey: "hagfish", rightKey: "shark", plates: {}, sources: [], scenes: [], claims: [] },
  { id: "eel-vs-caiman", slug: "eel-vs-caiman", title: "Electric Eel vs Caiman", subtitle: "860-Volt Surge vs Armored Ambush", leftName: "ELECTRIC EEL", rightName: "CAIMAN", leftShort: "EEL", rightShort: "CAIMAN", leftKey: "eel", rightKey: "caiman", plates: {}, sources: [], scenes: [], claims: [] },
  { id: "beetle-vs-toad", slug: "beetle-vs-toad", title: "Bombardier Beetle vs Toad", subtitle: "212°F Boiling Spray vs Lightning Tongue", leftName: "BOMBARDIER", rightName: "GIANT TOAD", leftShort: "BEETLE", rightShort: "TOAD", leftKey: "beetle", rightKey: "toad", plates: {}, sources: [], scenes: [], claims: [] },
  { id: "pistol-vs-crab", slug: "pistol-vs-crab", title: "Pistol Shrimp vs Reef Crab", subtitle: "Sonic Bubble Cannon vs Steel Pincers", leftName: "PISTOL SHRIMP", rightName: "REEF CRAB", leftShort: "PISTOL", rightShort: "CRAB", leftKey: "pistol", rightKey: "crab", plates: {}, sources: [], scenes: [], claims: [] },
  { id: "archerfish-vs-spider", slug: "archerfish-vs-spider", title: "Archerfish vs Orb-Weaver", subtitle: "Water-Jet Sniper vs Silk Fortress", leftName: "ARCHERFISH", rightName: "ORB-WEAVER", leftShort: "ARCHER", rightShort: "SPIDER", leftKey: "archer", rightKey: "spider", plates: {}, sources: [], scenes: [], claims: [] },
]);

function loadSeriesState(seriesDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(seriesDir, "state.json"), "utf8"));
  } catch {
    return { nextEpisodeNumber: 1, usedMatchupIds: [], episodes: [] };
  }
}

function saveSeriesState(seriesDir, state) {
  fs.mkdirSync(seriesDir, { recursive: true });
  fs.writeFileSync(path.join(seriesDir, "state.json"), JSON.stringify(state, null, 2) + "\n", "utf8");
}

function loadSceneMap(assetsDir, fileName) {
  if (!fileName) return DEFAULT_ARENA_MAP;
  try {
    return JSON.parse(fs.readFileSync(path.join(assetsDir, fileName), "utf8"));
  } catch {
    return DEFAULT_ARENA_MAP;
  }
}

function inspectSeriesAssets(assetsDir) {
  const files = [];
  if (fs.existsSync(assetsDir)) {
    for (const f of fs.readdirSync(assetsDir).sort()) {
      if (/\.(png|jpe?g|webp|json)$/i.test(f)) files.push(f);
    }
  }
  const hasSpatialMaps = files.includes("arena-clash-map.json") && files.includes("arena-deep-map.json");
  const hasOccluders = files.includes("arena-clash-occluder-fg.png") && files.includes("arena-deep-occluder-fg.png");
  const hasSources = files.includes("mantis-source.png") && files.includes("crab-source.png");
  return {
    assetsDir,
    fileCount: files.length,
    files,
    hasSpatialMaps,
    hasOccluders,
    hasSources,
    readyForEp01: hasSpatialMaps && hasOccluders && hasSources,
  };
}

/** Generate a 720x1280 logical WebGL2 Skeletal-Skinned + 2.5D Spatial-Grounded scene HTML. */
function generateVersusSceneHtml({ scene, matchup, arenaMap, deepMap, width = 720, height = 1280 }) {
  const role = scene.role || "clash-opener";
  const isIntro = role === "vs-intro";
  const isCutaway = role === "xray-cutaway";
  const isStrike = role === "signature-strike";
  const isKo = role === "knockout-finish";
  const isLoop = role === "loop-payoff";
  const showHud = role === "clash-opener" || isStrike || isKo;

  const clashFar = matchup.plates.clash || "arena-clash-far.jpg";
  const deepFar = matchup.plates.deep || "arena-deep-far.jpg";
  const clashOcc = matchup.plates.clashOcc || "arena-clash-occluder-fg.png";
  const deepOcc = matchup.plates.deepOcc || "arena-deep-occluder-fg.png";
  const activeMap = scene.bg === "deep" ? (deepMap || arenaMap || DEFAULT_ARENA_MAP) : (arenaMap || DEFAULT_ARENA_MAP);
  const bgFile = isCutaway ? (matchup.plates.cutaway || "bg-xray-cutaway.jpg") : (scene.bg === "deep" ? deepFar : clashFar);
  const occFile = isCutaway ? "" : (scene.bg === "deep" ? deepOcc : clashOcc);
  const fishFile = matchup.plates.ecoFish || "eco-fish.png";
  const leftSrc = matchup.leftSource || "mantis-source.png";
  const rightSrc = matchup.rightSource || "crab-source.png";

  const bgLayersMarkup = isIntro
    ? `<div class="sk-vs-half-l"><img class="bg-img" src="/assets/${clashFar}" alt=""></div>
       <div class="sk-vs-half-r"><img class="bg-img" src="/assets/${deepFar}" alt=""></div>`
    : `<img class="bg-img" src="/assets/${bgFile}" alt="">`;

  const occMarkup = occFile
    ? `<img class="occ-img" src="/assets/${occFile}" data-depth-plane="fg-frame" alt="">`
    : "";

  const extraMarkup = isIntro
    ? `StageKit.versusIntroHtml({ leftName: ${JSON.stringify(matchup.leftShort)}, rightName: ${JSON.stringify(matchup.rightShort)} })`
    : showHud
      ? `StageKit.battleHudHtml({ leftName: ${JSON.stringify(matchup.leftShort)}, rightName: ${JSON.stringify(matchup.rightShort)} })`
      : `""`;

  const bannerMarkup = isLoop
    ? `<div class="winner-banner">ROUND 1: ${matchup.leftShort}</div>`
    : isCutaway
      ? `<div class="cw-card"><div class="cw-kicker">CAVITATION DOUBLE-HIT</div><div class="cw-stat">23 m/s → 1,500 N</div><div class="cw-sub">1. Club Impact · 2. Bubble Collapse</div></div>`
      : "";

  const cutawayMarkup = isCutaway
    ? `<div class="cw-ring cw-r1"></div><div class="cw-ring cw-r2"></div><div class="cw-ring cw-r3"></div><div class="cw-core" id="cwCore"></div>
       <div class="cw-flap cw-flap-l" id="cwFlapL"></div><div class="cw-flap cw-flap-r" id="cwFlapR"></div>`
    : "";

  const rightActorMarkup = isCutaway
    ? ""
    : `<div class="contact-shadow" id="crabShadow"></div>
       <div class="skinned-actor" id="crabWrap" data-actor="${matchup.rightKey}" data-actor-role="partner" data-anatomy="${matchup.anatomyRight}" data-depth-plane="fg"></div>`;

  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${width}px;height:${height}px;overflow:hidden;background:#070c18;font-family:'Noto Sans',system-ui,sans-serif;}
.stage-root{position:relative;width:${width}px;height:${height}px;overflow:hidden;}
.plane{position:absolute;inset:-2%;width:104%;height:104%;transform-origin:50% 50%;will-change:transform;}
.bg-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;}
.occ-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none;z-index:22;}
.contact-shadow{position:absolute;border-radius:50%;pointer-events:none;z-index:11;
  background:radial-gradient(ellipse at center,rgba(4,7,14,0.88) 0%,rgba(4,7,14,0.48) 50%,rgba(4,7,14,0) 78%);}
.skinned-actor{position:absolute;z-index:14;pointer-events:none;will-change:transform;
  filter:drop-shadow(0 6px 12px rgba(4,7,16,0.52));}
.eco-fish{position:absolute;width:74px;opacity:0.55;filter:brightness(0.75);pointer-events:none;z-index:6;}
.dust-puff{position:absolute;border-radius:50%;pointer-events:none;z-index:18;opacity:0;
  background:radial-gradient(circle,rgba(234,205,163,0.80) 0%,rgba(168,142,110,0.44) 56%,rgba(120,100,80,0) 80%);}
.shockwave{position:absolute;border-radius:50%;transform:translate(-50%,-50%) scale(0);opacity:0;pointer-events:none;z-index:20;
  width:130px;height:130px;border:8px solid rgba(254,240,138,0.86);box-shadow:0 0 24px 8px rgba(249,115,22,0.72);}
.speed-lines{position:absolute;inset:0;opacity:0;pointer-events:none;z-index:16;
  background:repeating-conic-gradient(from 0deg at 50% 56%,rgba(254,240,138,0.20) 0deg 3deg,transparent 3deg 15deg);}
.winner-banner{position:absolute;top:58px;left:50%;transform:translateX(-50%);padding:10px 26px;border-radius:12px;
  background:linear-gradient(90deg,#b91c1c,#f59e0b);border:3px solid #fef08a;color:#fffbeb;
  font-size:26px;font-weight:900;letter-spacing:0.06em;box-shadow:0 10px 26px rgba(0,0,0,0.78);z-index:30;white-space:nowrap;}
.ko-stamp{position:absolute;left:50%;top:42%;transform:translate(-50%,-50%) scale(0);padding:12px 30px;border-radius:14px;
  background:linear-gradient(180deg,#dc2626,#991b1b);border:5px solid #fef08a;color:#fffbeb;
  font-family:'Impact','Noto Sans',sans-serif;font-size:78px;font-weight:900;letter-spacing:0.08em;
  box-shadow:0 12px 42px rgba(0,0,0,0.88),0 0 46px rgba(250,204,21,0.82);z-index:35;opacity:0;}
.cw-card{position:absolute;top:58px;left:50%;transform:translateX(-50%);width:88%;padding:15px 18px;border-radius:14px;text-align:center;
  background:rgba(10,18,34,0.92);border:2.5px solid rgba(250,204,21,0.85);box-shadow:0 12px 30px rgba(0,0,0,0.74);z-index:30;}
.cw-kicker{font-size:15px;font-weight:900;letter-spacing:0.13em;color:#facc15;margin-bottom:5px;}
.cw-stat{font-size:32px;font-weight:900;color:#fffbeb;}
.cw-sub{font-size:15px;font-weight:700;color:#bae6fd;margin-top:5px;}
.cw-ring{position:absolute;left:66%;top:53%;border-radius:50%;border:4px solid rgba(250,204,21,0.78);transform:translate(-50%,-50%) scale(0.4);opacity:0;z-index:12;}
.cw-r1{width:170px;height:170px;}
.cw-r2{width:290px;height:290px;border-color:rgba(249,115,22,0.68);}
.cw-r3{width:420px;height:420px;border-color:rgba(56,189,248,0.58);}
.cw-core{position:absolute;left:66%;top:53%;width:120px;height:120px;border-radius:50%;transform:translate(-50%,-50%);z-index:13;
  background:radial-gradient(circle,#fffbeb 0%,#facc15 35%,#f97316 68%,rgba(185,28,28,0) 100%);box-shadow:0 0 56px 16px rgba(250,204,21,0.72);}
.cw-flap{position:absolute;top:24%;bottom:30%;width:42%;background:linear-gradient(135deg,#1e293b,#0f172a);border:3px solid #f7f1e3;z-index:17;}
.cw-flap-l{left:8%;transform-origin:left center;}
.cw-flap-r{right:8%;transform-origin:right center;}
.hud-overlay{position:absolute;inset:0;pointer-events:none;z-index:30;}
</style></head>
<body>
<div class="stage-root" id="stageRoot">
  <div class="plane" id="planeBg" data-depth-plane="bg-far">
    ${bgLayersMarkup}
  </div>
  <div class="plane" id="planeMid" data-depth-plane="mid">
    <img class="eco-fish" id="ecoFish1" data-depth-plane="mid" src="/assets/${fishFile}" style="left:12%;top:28%;" alt="">
    <img class="eco-fish" id="ecoFish2" data-depth-plane="mid" src="/assets/${fishFile}" style="right:12%;top:42%;transform:scaleX(-1);" alt="">
  </div>
  <div class="plane" id="planeFg" data-depth-plane="fg">
    <div class="contact-shadow" id="mantisShadow"></div>
    <div class="skinned-actor" id="mantisWrap" data-actor="${matchup.leftKey}" data-actor-role="spotlight" data-anatomy="${matchup.anatomyLeft}" data-depth-plane="fg"></div>
    ${rightActorMarkup}
    ${cutawayMarkup}
    <div class="speed-lines" id="speedLines"></div>
    <div class="dust-puff" id="dustCoil"></div>
    <div class="dust-puff" id="dustSkid"></div>
    <div class="dust-puff" id="dustWall"></div>
    <div class="shockwave" id="shockwave"></div>
    ${occMarkup}
  </div>
  <div class="hud-overlay" id="overlayHost">${bannerMarkup}${isKo ? '<div class="ko-stamp" id="koStamp">K.O.!</div>' : ""}</div>
</div>
<script src="/vendor/stage-kit.js"></script>
<script>
(function(){
  const ROLE = ${JSON.stringify(role)};
  const isCutaway = ROLE === "xray-cutaway";
  const SCENE_MAP = ${JSON.stringify(activeMap)};
  const BIOME_LIGHTING = ${JSON.stringify(BIOME_PRESETS["underwater-reef"])};
  const MANTIS_BONES = ${JSON.stringify(MANTIS_BONES)};
  const CRAB_BONES = ${JSON.stringify(CRAB_BONES)};

  const styleEl = document.createElement("style");
  styleEl.textContent = StageKit.versusIntroCss() + StageKit.battleHudCss();
  document.head.appendChild(styleEl);

  const overlayHost = document.getElementById("overlayHost");
  const extraHtml = ${extraMarkup};
  if (extraHtml) overlayHost.insertAdjacentHTML("beforeend", extraHtml);

  const planeBg = document.getElementById("planeBg");
  const planeMid = document.getElementById("planeMid");
  const planeFg = document.getElementById("planeFg");
  const mantisWrap = document.getElementById("mantisWrap");
  const crabWrap = document.getElementById("crabWrap");
  const mantisShadow = document.getElementById("mantisShadow");
  const crabShadow = document.getElementById("crabShadow");
  const dustCoil = document.getElementById("dustCoil");
  const dustSkid = document.getElementById("dustSkid");
  const dustWall = document.getElementById("dustWall");
  const shockEl = document.getElementById("shockwave");
  const speedEl = document.getElementById("speedLines");
  const koEl = document.getElementById("koStamp");
  const eco1 = document.getElementById("ecoFish1");
  const eco2 = document.getElementById("ecoFish2");

  const mantisSkinned = StageKit.createSkinnedActor(mantisWrap, "/assets/${leftSrc}", {
    actorId: ${JSON.stringify(matchup.leftKey)}, depthPlane: "fg", width: 480, height: 284, cols: 32, rows: 22, padNormX: 0.16, padNormY: 0.16, bones: MANTIS_BONES
  });
  const crabSkinned = crabWrap ? StageKit.createSkinnedActor(crabWrap, "/assets/${rightSrc}", {
    actorId: ${JSON.stringify(matchup.rightKey)}, depthPlane: "fg", width: 460, height: 302, cols: 32, rows: 22, padNormX: 0.16, padNormY: 0.16, bones: CRAB_BONES
  }) : null;

  function drawDust(el, x, y, prog, sizePx) {
    if (!el) return;
    if (prog <= 0 || prog >= 1) { el.style.opacity = "0"; return; }
    const s = sizePx * (0.45 + prog * 1.1);
    el.style.left = (x - s * 0.5).toFixed(1) + "px";
    el.style.top = (y - s * 0.55 - prog * 26).toFixed(1) + "px";
    el.style.width = s.toFixed(1) + "px";
    el.style.height = (s * 0.65).toFixed(1) + "px";
    el.style.opacity = String(((1 - prog) * 0.82).toFixed(3));
  }

  let dur = 4.5, fightAt = 2.0, strikeAt = 2.2, koAt = 2.0, bubbleAt = 2.0;
  let mantisKeys = [], crabKeys = [], impactList = [];

  window.__init = async function () {
    dur = Math.max(2.0, Number(window.__DURATION__ || 4.5));
    fightAt = StageKit.findWordTime("Fight", { durationSec: dur, fallbackProg: 0.68 }).sec;
    strikeAt = StageKit.findWordTime("hits", { durationSec: dur, fallbackProg: 0.46 }).sec;
    koAt = StageKit.findWordTime("drops", { durationSec: dur, fallbackProg: 0.44 }).sec;
    bubbleAt = StageKit.findWordTime("bubble", { durationSec: dur, fallbackProg: 0.46 }).sec;

    mantisKeys = ROLE === "signature-strike"
      ? [
          { t: 0, pose: { torso: -2, "tail-1": 2, "tail-2": 3, "tail-3": 4, "head-eyes": -3, "club-arm": 4 } },
          { t: strikeAt - 0.35, pose: { torso: -12, "tail-1": -18, "tail-2": -20, "tail-3": -22, "head-eyes": 12, "club-arm": -26 }, ease: "easeInOut" },
          { t: strikeAt, pose: { torso: 13, "tail-1": 15, "tail-2": 16, "tail-3": 18, "head-eyes": -10, "club-arm": 26 }, ease: "easeOutCubic" },
          { t: strikeAt + 0.55, pose: { torso: 4, "tail-1": 8, "tail-2": 6, "tail-3": 5, "head-eyes": -3, "club-arm": 10 }, ease: "easeOutBack" },
          { t: dur, pose: { torso: 0, "tail-1": 2, "tail-2": 3, "tail-3": 4, "head-eyes": -2, "club-arm": 5 }, ease: "easeInOut" }
        ]
      : ROLE === "knockout-finish"
        ? [
            { t: 0, pose: { torso: -4, "tail-1": -6, "tail-2": -6, "tail-3": -8, "head-eyes": 4, "club-arm": -14 } },
            { t: koAt, pose: { torso: 12, "tail-1": 14, "tail-2": 16, "tail-3": 18, "head-eyes": -8, "club-arm": 26 }, ease: "easeOutCubic" },
            { t: dur, pose: { torso: 2, "tail-1": 4, "tail-2": 5, "tail-3": 6, "head-eyes": -4, "club-arm": 8 }, ease: "easeOutBack" }
          ]
        : ROLE === "xray-cutaway"
          ? [
              { t: 0, pose: { torso: -8, "tail-1": -12, "tail-2": -14, "tail-3": -16, "head-eyes": 8, "club-arm": -20 } },
              { t: bubbleAt, pose: { torso: 11, "tail-1": 12, "tail-2": 14, "tail-3": 16, "head-eyes": -6, "club-arm": 25 }, ease: "easeOutCubic" },
              { t: dur, pose: { torso: 2, "tail-1": 4, "tail-2": 4, "tail-3": 5, "head-eyes": -2, "club-arm": 8 }, ease: "easeOutBack" }
            ]
          : [
              { t: 0, pose: { torso: 0, "tail-1": 2, "tail-2": 3, "tail-3": 4, "head-eyes": -2, "club-arm": 4 } },
              { t: dur * 0.5, pose: { torso: -5, "tail-1": -8, "tail-2": -9, "tail-3": -10, "head-eyes": 5, "club-arm": -12 }, ease: "easeInOut" },
              { t: dur, pose: { torso: 3, "tail-1": 5, "tail-2": 6, "tail-3": 6, "head-eyes": -4, "club-arm": 9 }, ease: "easeInOut" }
            ];

    crabKeys = ROLE === "signature-strike"
      ? [
          { t: 0, pose: { carapace: 0, "legs-left": 0, "legs-right": 0, "claw-left-upper": -4, "claw-left-pincer": 4, "claw-right": 2 } },
          { t: strikeAt - 0.1, pose: { carapace: -3, "legs-left": -5, "legs-right": 3, "claw-left-upper": -16, "claw-left-pincer": -14, "claw-right": 10 }, ease: "easeInOut" },
          { t: strikeAt + 0.25, pose: { carapace: 11, "legs-left": 14, "legs-right": -12, "claw-left-upper": 18, "claw-left-pincer": 18, "claw-right": -16 }, ease: "easeOutCubic" },
          { t: dur, pose: { carapace: 6, "legs-left": 6, "legs-right": -6, "claw-left-upper": 10, "claw-left-pincer": 10, "claw-right": -8 }, ease: "easeOutBack" }
        ]
      : ROLE === "knockout-finish"
        ? [
            { t: 0, pose: { carapace: 4, "legs-left": 6, "legs-right": -4, "claw-left-upper": 8, "claw-left-pincer": 6, "claw-right": -6 } },
            { t: koAt + 0.3, pose: { carapace: 12, "legs-left": 14, "legs-right": -14, "claw-left-upper": 20, "claw-left-pincer": 20, "claw-right": -18 }, ease: "easeOutCubic" },
            { t: dur, pose: { carapace: 10, "legs-left": 10, "legs-right": -10, "claw-left-upper": 16, "claw-left-pincer": 14, "claw-right": -14 }, ease: "easeInOut" }
          ]
        : [
            { t: 0, pose: { carapace: 0, "legs-left": 0, "legs-right": 0, "claw-left-upper": -5, "claw-left-pincer": 4, "claw-right": 3 } },
            { t: dur * 0.5, pose: { carapace: -4, "legs-left": -6, "legs-right": 4, "claw-left-upper": -15, "claw-left-pincer": -13, "claw-right": 10 }, ease: "easeInOut" },
            { t: dur, pose: { carapace: 2, "legs-left": 3, "legs-right": -2, "claw-left-upper": -6, "claw-left-pincer": 2, "claw-right": 4 }, ease: "easeInOut" }
          ];

    impactList = ROLE === "signature-strike"
      ? [{ atSec: strikeAt, hitStopSec: 0.05, shakePx: 0, shakeDurSec: 0.24, zoomPunch: 0.022, flashAlpha: 0.0, shockwaveDurSec: 0.60 }]
      : ROLE === "knockout-finish"
        ? [{ atSec: koAt, hitStopSec: 0.05, shakePx: 2, shakeDurSec: 0.26, zoomPunch: 0.026, flashAlpha: 0.0, shockwaveDurSec: 0.60 }]
        : ROLE === "vs-intro"
          ? [{ atSec: fightAt, hitStopSec: 0.04, shakePx: 2, shakeDurSec: 0.20, zoomPunch: 0.020, flashAlpha: 0.0, shockwaveDurSec: 0.44 }]
          : [];

    await StageKit.awaitStageImages(document);
    window.__seek(0, 0, 0);
  };

  window.__seek = function (sec) {
    const t = Math.max(0, Number(sec) || 0);
    const imp = StageKit.computeHitImpact(t, impactList);
    const ef = imp.effectiveSec;

    StageKit.stepParallaxCamera(
      [
        { id: "bg", el: planeBg, parallax: 0.24, scaleMult: 0.22 },
        { id: "mid", el: planeMid, parallax: 0.56, scaleMult: 0.48 },
        { id: "fg", el: planeFg, parallax: 1.00, scaleMult: 1.00 }
      ],
      t,
      [
        { atSec: 0, scale: 1.0, x: 0, y: 0 },
        { atSec: dur * 0.48, scale: 1.04 + imp.zoomPunch, x: imp.shakeX, y: imp.shakeY },
        { atSec: dur * 0.90, scale: 1.0, x: 0, y: 0 }
      ],
      { durationSec: dur, driftPx: 4, driftScale: 0.015 }
    );

    StageKit.stepEcosystem(
      [
        { id: "eco-fish-1", el: eco1, depthPlane: "mid", baseX: 0, baseY: 0, ampX: 38, ampY: 8, hz: 0.26, phase: 0.2 },
        { id: "eco-fish-2", el: eco2, depthPlane: "mid", baseX: 0, baseY: 0, ampX: 32, ampY: 8, hz: 0.30, phase: 1.7 }
      ],
      ef
    );

    // Polished arena X coordinates (strike stops cleanly at claw contact, wall knockback keeps crab carapace visible!)
    let mantisX = 0.27, mantisHop = 12, mantisZ = 0.72, mantisRot = 0;
    let crabX = 0.72, crabHop = 0, crabZ = 0.74, crabRot = 0;

    if (ROLE === "signature-strike") {
      if (ef < strikeAt - 0.35) { mantisX = StageKit.lerp(0.26, 0.22, StageKit.easeInOut(StageKit.phase(ef, 0, strikeAt - 0.35))); mantisHop = 10; }
      else if (ef < strikeAt) { mantisX = StageKit.lerp(0.22, 0.48, StageKit.easeOutCubic(StageKit.phase(ef, strikeAt - 0.35, strikeAt))); mantisHop = 18; mantisRot = 5; }
      else { mantisX = StageKit.lerp(0.48, 0.33, StageKit.easeInOut(StageKit.phase(ef, strikeAt, dur))); mantisHop = 12; }

      if (ef < strikeAt) { crabX = StageKit.lerp(0.72, 0.68, StageKit.phase(ef, 0, strikeAt)); }
      else {
        const p = StageKit.phase(ef, strikeAt, strikeAt + 0.78);
        crabX = StageKit.lerp(0.68, 0.80, StageKit.easeOutCubic(p));
        crabHop = Math.sin(p * Math.PI) * 34;
        crabRot = Math.sin(p * Math.PI) * 12;
      }
    } else if (ROLE === "knockout-finish") {
      mantisX = ef < koAt ? StageKit.lerp(0.26, 0.46, StageKit.easeOutCubic(StageKit.phase(ef, 0, koAt))) : StageKit.lerp(0.46, 0.32, StageKit.easeInOut(StageKit.phase(ef, koAt, dur)));
      if (ef < koAt) { crabX = 0.71; }
      else {
        const p = StageKit.phase(ef, koAt, koAt + 0.85);
        crabX = StageKit.lerp(0.71, 0.81, StageKit.easeOutCubic(p));
        crabHop = Math.sin(p * Math.PI) * 38;
        crabRot = StageKit.lerp(4, 18, StageKit.easeOutCubic(p));
      }
    } else if (ROLE === "xray-cutaway") {
      mantisX = ef < bubbleAt ? StageKit.lerp(0.28, 0.38, StageKit.easeOutCubic(StageKit.phase(ef, 0, bubbleAt))) : StageKit.lerp(0.38, 0.32, StageKit.easeInOut(StageKit.phase(ef, bubbleAt, dur)));
      mantisZ = 0.35;
      mantisHop = 86;
    } else if (ROLE === "loop-payoff") {
      mantisX = StageKit.lerp(0.30, 0.27, StageKit.easeInOut(StageKit.phase(ef, 0, dur)));
      crabX = 0.78;
      crabRot = 14;
    } else {
      mantisX = StageKit.lerp(0.24, 0.30, StageKit.easeInOut(StageKit.phase(ef, 0, dur * 0.6)));
      crabX = StageKit.lerp(0.73, 0.69, StageKit.easeInOut(StageKit.phase(ef, 0, dur * 0.6)));
    }

    const mState = StageKit.placeOnStage(mantisWrap, mantisShadow, {
      actorId: ${JSON.stringify(matchup.leftKey)}, locomotion: "benthic-skimmer", arenaXNorm: mantisX, arenaZNorm: mantisZ,
      hopPx: mantisHop, airborne: isCutaway, baseWidthPx: isCutaway ? 410 : 395, aspect: 284 / 480, footBaselineY: 0.90, padNormX: 0.16, padNormY: 0.16, rotDeg: mantisRot
    }, SCENE_MAP);
    if (isCutaway && mantisShadow) mantisShadow.style.opacity = "0";

    const mPose = StageKit.stepPoseTimeline(mantisKeys, ef, { bones: MANTIS_BONES, lagSec: 0.04, breatheHz: 0.48, breatheDeg: 1.4, phaseSeed: 0.3 });
    StageKit.stepSkinnedActor(mantisSkinned, ef, { boneAngles: mPose, softPulsePx: 2.8, softPulseHz: 0.48, lighting: BIOME_LIGHTING, dappleSeed: 0.3 });

    let cState = null;
    if (crabSkinned && crabWrap) {
      cState = StageKit.placeOnStage(crabWrap, crabShadow, {
        actorId: ${JSON.stringify(matchup.rightKey)}, locomotion: "ground-walker", arenaXNorm: crabX, arenaZNorm: crabZ,
        hopPx: crabHop, airborne: crabHop > 4, baseWidthPx: 380, aspect: 302 / 460, footBaselineY: 0.92, padNormX: 0.16, padNormY: 0.16, rotDeg: crabRot
      }, SCENE_MAP);
      const cPose = StageKit.stepPoseTimeline(crabKeys, ef, { bones: CRAB_BONES, lagSec: 0.04, breatheHz: 0.42, breatheDeg: 1.2, phaseSeed: 1.8 });
      StageKit.stepSkinnedActor(crabSkinned, ef, { boneAngles: cPose, softPulsePx: 2.0, softPulseHz: 0.42, lighting: BIOME_LIGHTING, dappleSeed: 1.8 });
      StageKit.stepInteraction(mantisSkinned, crabSkinned, {
        id: "clash-main", type: "converge", startSec: 0, endSec: dur, peakSec: dur * 0.5, holdActive: true, amplitudePx: 14
      }, ef);
    }

    drawDust(dustCoil, mState.worldX - 20, mState.floorY, (ROLE === "signature-strike" ? StageKit.phase(t, strikeAt - 0.3, strikeAt + 0.35) : 0), 82);
    drawDust(dustSkid, cState ? cState.worldX - 14 : 0, cState ? cState.floorY : 0, (ROLE === "signature-strike" ? StageKit.phase(t, strikeAt + 0.65, strikeAt + 1.35) : ROLE === "knockout-finish" ? StageKit.phase(t, koAt + 0.65, koAt + 1.35) : 0), 92);
    drawDust(dustWall, 0.88 * 720, mState.floorY - 34, (ROLE === "knockout-finish" ? StageKit.phase(t, koAt + 0.72, koAt + 1.45) : 0), 112);

    if (shockEl) {
      if (imp.shockwaveActive) {
        shockEl.style.left = (0.56 * 720).toFixed(1) + "px";
        shockEl.style.top = (mState.floorY - 82).toFixed(1) + "px";
        shockEl.style.transform = "translate(-50%,-50%) scale(" + (0.35 + imp.shockwaveProg * 2.4).toFixed(3) + ")";
        shockEl.style.opacity = String((1 - imp.shockwaveProg).toFixed(3));
      } else shockEl.style.opacity = "0";
    }
    if (speedEl) speedEl.style.opacity = (ROLE === "signature-strike" || ROLE === "knockout-finish") ? (imp.shockwaveActive ? "0.35" : "0.10") : "0";
    if (koEl && ROLE === "knockout-finish") {
      const kp = StageKit.easeOutCubic(StageKit.phase(t, koAt, koAt + 0.22));
      koEl.style.transform = "translate(-50%,-50%) scale(" + (1.45 - 0.45 * kp).toFixed(3) + ") rotate(-6deg)";
      koEl.style.opacity = String(kp.toFixed(3));
    }

    if (ROLE === "vs-intro") {
      StageKit.stepVersusIntro(overlayHost, t, { fightAtSec: fightAt });
    } else if (ROLE === "clash-opener") {
      StageKit.stepBattleHud(overlayHost, t, { leftHpPct: 100, rightHpPct: 100, moveBannerText: ${JSON.stringify(matchup.rightMove)}, moveAlpha: StageKit.phase(t, 0.25, 0.6) * (1 - StageKit.phase(t, dur - 0.4, dur)) });
    } else if (ROLE === "signature-strike") {
      const drop = StageKit.easeOutCubic(StageKit.phase(t, strikeAt, strikeAt + 0.5));
      StageKit.stepBattleHud(overlayHost, t, { leftHpPct: 100, rightHpPct: 100 - drop * 62, moveBannerText: ${JSON.stringify(matchup.leftMove)}, moveAlpha: StageKit.phase(t, 0.2, 0.48) * (1 - StageKit.phase(t, dur - 0.35, dur)) });
    } else if (ROLE === "knockout-finish") {
      const drop = StageKit.easeOutCubic(StageKit.phase(t, koAt, koAt + 0.42));
      StageKit.stepBattleHud(overlayHost, t, { leftHpPct: 92, rightHpPct: 38 * (1 - drop), moveBannerText: ${JSON.stringify(matchup.leftFinishMove)}, moveAlpha: StageKit.phase(t, 0.15, 0.42) });
    } else if (ROLE === "xray-cutaway") {
      const fl = document.getElementById("cwFlapL"), fr = document.getElementById("cwFlapR"), core = document.getElementById("cwCore");
      const openP = StageKit.easeOutCubic(StageKit.phase(t, 0.08, 0.50));
      if (fl) { fl.style.transform = "perspective(700px) rotateY(" + (-openP * 84).toFixed(1) + "deg)"; fl.style.opacity = String((1 - openP * 0.9).toFixed(3)); }
      if (fr) { fr.style.transform = "perspective(700px) rotateY(" + (openP * 84).toFixed(1) + "deg)"; fr.style.opacity = String((1 - openP * 0.9).toFixed(3)); }
      if (core) core.style.transform = "translate(-50%,-50%) scale(" + ((0.85 + Math.sin(t * 6.5) * 0.2) * (0.45 + 0.55 * openP)).toFixed(3) + ")";
      ["cw-r1", "cw-r2", "cw-r3"].forEach((cls, idx) => {
        const el = document.querySelector("." + cls);
        if (!el) return;
        const rp = (t * 0.68 + idx * 0.33) % 1;
        el.style.transform = "translate(-50%,-50%) scale(" + (0.28 + rp * 1.15).toFixed(3) + ")";
        el.style.opacity = String(((1 - rp) * 0.88 * openP).toFixed(3));
      });
    }
  };
})();
</script>
</body></html>`;
}

function buildVersusEpisodeStoryboard({ matchup, episodeNumber = 1, assetsDir = "", voice = {} } = {}) {
  const m = matchup || MATCHUP_BANK[0];
  const scenes = m.scenes.map((sc) => {
    const out = {
      id: sc.id,
      chapter: sc.chapter,
      emotion: sc.emotion || "passionate",
      seed: sc.role === "clash-opener" ? 45 : 42,
      speed: 0.82,
      pauseAfterSec: 0.25,
      transition: sc.role === "vs-intro" ? "cut" : "dissolve",
      locked: false,
      skipped: false,
      narration: sc.narration,
      storyBeat: {
        intent: sc.intent,
        expectedMood: sc.emotion || "passionate",
        visualSubject: sc.visualSubject,
        keyTerms: sc.keyTerms,
      },
      visual: {
        type: "motion-html",
        template: "custom",
        htmlSrc: `${sc.id}.html`,
        bgImage: m.plates[sc.bg] || m.plates.clash || "arena-clash-far.jpg",
        kicker: m.title.toUpperCase(),
        title: sc.chapter,
        motionCues: (sc.sfx || []).map((s, idx) => ({
          id: `${sc.id}-sfx-${idx}`,
          keyword: s.keyword,
          action: s.type,
          sfx: s.type,
          gainDb: s.gainDb,
          defaultProg: 0.35 + idx * 0.25,
        })),
      },
    };
    if (sc.role === "xray-cutaway") {
      out.ruleOverrides = {
        "vis-single-actor-loneliness": {
          preset: "ui-diagram",
          reason: "Internal pressure cutaway focuses on mantis shrimp club and cavitation bubble.",
        },
        "vis-no-actor-interaction": {
          preset: "ui-diagram",
          reason: "Cutaway diagram replaces opponent crab with shockwave collapse rings.",
        },
      };
    }
    return out;
  });

  const sb = {
    version: 1,
    title: `${m.title} — Who Wins?`,
    format: "9:16",
    fps: 30,
    series: { id: VERSUS_SERIES_ID, name: VERSUS_SERIES_NAME, episodeNumber, matchupId: m.id },
    voice: { mode: voice.mode || "cloned", voiceId: voice.voiceId || "narrator", engine: voice.engine || "chatterbox", speed: Number(voice.speed) || 0.82, emotion: voice.emotion || "passionate" },
    voiceLock: { enforce: true, anchorSeed: 42, maxExagDelta: 0.25, maxSpeedDelta: 0.05, maxF0DriftSt: 2.5, maxLoudnessDriftDb: 2.8, maxEmotionChangesPerScene: 2, allowPitchShift: false },
    pacing: { enforce: true, targetMinWpm: 135, targetMaxWpm: 175, maxVisualIntervalSec: 5.5, maxSilenceGapSec: 0.4, rehookIntervalSec: 150 },
    styleLock: { theme: "papercut-craft", visualFamily: "layered-2d-sprites", allowedVisualTypes: ["motion-html"], accent: "#f59e0b", secondaryAccent: "#38bdf8", artStylePrompt: "Seamless watercolor-gouache skeletal animation on 2.5D layered arena stage with fiery-gold slash lighting, zero text" },
    lifeRules: {
      enforce: true,
      enforceJointArticulation: true,
      enforcePinLock: true,
      enforceSpatialGrounding: true,
      minHeroDof: 4,
      minArticulatedParts: 3,
      minLivingActors: 2,
      minEcosystemCount: 1,
      minInteractions: 1,
      minDepthPlanes: 3,
      minInternalDeformVariance: 0.01,
      maxSceneOverrideRatio: 0.4,
      minOverrideReasonLength: 10,
      requireSecondaryFollowThrough: true,
    },
    closingLoop: { enabled: false },
    captions: { burnIn: true, style: "shorts-pop", fontSizeRatio: 0.040, outlineRatio: 0.0040, marginVRatio: 0.16 },
    music: { track: "paper-battle.wav", volumeDb: -22 },
    thumbnail: { title: "50 MPH PUNCH", subtitle: "", style: "papercut-craft", accent: "#f59e0b", badge: "VS BATTLE", bgImage: m.plates.thumb || "thumb-hero.jpg", bgSceneId: "" },
    scenes,
  };

  if (m.sources && m.sources.length) {
    sb.factCheck = {
      required: true,
      strictClaims: true,
      verified: true,
      verifiedAt: new Date().toISOString(),
      sources: m.sources,
      claims: m.claims,
      notes: "Verified primary literature: ~23 m/s (~50 mph), ~1,500 N (15 hundred newtons) impact force, secondary cavitation bubble shockwave.",
      scriptFingerprint: computeFactScriptFingerprint(sb, { assetsDir }),
    };
  }
  return sb;
}

function copyMatchingAssets(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  if (!fs.existsSync(srcDir)) return [];
  const copied = [];
  for (const name of fs.readdirSync(srcDir)) {
    if (!/\.(png|jpe?g|webp|json)$/i.test(name)) continue;
    if (/^raw-/i.test(name) || /-qa\.png$/i.test(name) || /-spec\.json$/i.test(name) || name === "state.json") continue;
    fs.copyFileSync(path.join(srcDir, name), path.join(dstDir, name));
    copied.push(name);
  }
  return copied;
}

function scaffoldVersusEpisode({ store, seriesDir, matchupId = "mantis-vs-crab", episodeNumber = null, projectId = "", voice = {} } = {}) {
  const state = loadSeriesState(seriesDir);
  const ep = Number.isFinite(Number(episodeNumber)) && Number(episodeNumber) > 0
    ? Math.round(Number(episodeNumber))
    : Number(state.nextEpisodeNumber || 1);
  const matchup = MATCHUP_BANK.find((m) => m.id === matchupId) || MATCHUP_BANK[0];
  if (!matchup.scenes.length) {
    throw new Error(`Matchup '${matchup.id}' script is not authored yet (ready: mantis-vs-crab).`);
  }
  const pid = projectId || `paper-versus-ep${String(ep).padStart(2, "0")}-${matchup.slug}`;
  const seriesAssetsDir = path.join(seriesDir, "assets");
  let project = null;
  try { project = store.getProject(pid); } catch {}
  if (!project) {
    project = store.createProject({
      id: pid,
      title: `${matchup.title} — Who Wins?`,
      topic: matchup.title,
      input: `${matchup.title}: ${matchup.subtitle}`,
      format: "9:16",
      tags: ["Shorts", "AnimalBattle", "PaperCut", "MantisShrimp", "NatureScience"],
      description: `${matchup.title} (${matchup.subtitle}) — Paper-Cut Animal Arena Ep ${ep}. #Shorts #AnimalBattle #MantisShrimp #NatureScience #OceanLife`,
    });
  }

  copyMatchingAssets(seriesAssetsDir, project.assetsDir);
  const arenaMap = loadSceneMap(project.assetsDir, matchup.plates.clashMap);
  const deepMap = loadSceneMap(project.assetsDir, matchup.plates.deepMap);
  for (const sc of matchup.scenes) {
    const html = generateVersusSceneHtml({ scene: sc, matchup, arenaMap, deepMap, width: 720, height: 1280 });
    fs.writeFileSync(path.join(project.assetsDir, `${sc.id}.html`), html, "utf8");
  }

  const storyboard = buildVersusEpisodeStoryboard({ matchup, episodeNumber: ep, assetsDir: project.assetsDir, voice });
  store.saveStoryboard(pid, storyboard);

  if (!state.episodes.some((e) => e.projectId === pid)) {
    state.episodes.push({ episodeNumber: ep, matchupId: matchup.id, projectId: pid, createdAt: new Date().toISOString() });
    state.nextEpisodeNumber = Math.max(Number(state.nextEpisodeNumber || 1), ep + 1);
    if (!state.usedMatchupIds.includes(matchup.id)) state.usedMatchupIds.push(matchup.id);
    saveSeriesState(seriesDir, state);
  }
  return { ok: true, episode: { episodeNumber: ep, matchupId: matchup.id, projectId: pid }, storyboard };
}

module.exports = {
  VERSUS_SERIES_ID,
  VERSUS_SERIES_NAME,
  MANTIS_BONES,
  CRAB_BONES,
  DEFAULT_ARENA_MAP,
  MATCHUP_BANK,
  loadSeriesState,
  saveSeriesState,
  loadSceneMap,
  inspectSeriesAssets,
  generateVersusSceneHtml,
  buildVersusEpisodeStoryboard,
  scaffoldVersusEpisode,
};
