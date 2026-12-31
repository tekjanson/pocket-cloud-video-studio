"use strict";

const crypto = require("crypto");
const { EventEmitter } = require("events");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { normalizeVideoGraph } = require("./video-graph");
const { normalizeLifeRules, normalizeRuleOverrides } = require("./life-rules");
const { normalizeFactCheck } = require("./truth-engine");
const { normalizeAnimationOverrides, hasEffectiveOverrides } = require("./manual-overrides");

const DEFAULT_PRONUNCIATION = Object.freeze({
  Waymark: "Way-mark",
  AGY: "A G Y",
  Zigbee2MQTT: "Zigbee to M Q T T",
  Termux: "Ter-mucks",
  build123d: "build one two three D",
  "Pocket Cloud": "Pocket Cloud",
  "github.com": "github dot com",
  example: "example user",
  Risograph: "Ree-so-graph",
  NimBLE: "Nimble",
});

const DEFAULT_STYLE_LOCK = Object.freeze({
  theme: "dark-studio",
  visualFamily: "layered-2d-sprites",
  allowedVisualTypes: ["motion-html", "app-stage"],
  accent: "#f59e0b",
  secondaryAccent: "#38bdf8",
  artStylePrompt:
    "Warm twilight storybook gouache and colored-pencil illustration, cozy golden hearth glow, deep indigo shadows, strictly textless",
});

const DEFAULT_VOICE_LOCK = Object.freeze({
  enforce: true,
  anchorSeed: 42,
  maxExagDelta: 0.25,
  maxSpeedDelta: 0.06,
  maxF0DriftSt: 2.5,
  maxLoudnessDriftDb: 2.8,
  maxEmotionChangesPerScene: 2,
  allowPitchShift: false,
});

const DEFAULT_PACING_LOCK = Object.freeze({
  enforce: true,
  targetMinWpm: 140,
  targetMaxWpm: 160,
  maxVisualIntervalSec: 6,
  maxSilenceGapSec: 0.4,
  rehookIntervalSec: 150,
});

function slugifyId(raw, fallback = "video-project") {
  const clean = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return clean || fallback;
}

function sanitizeId(raw, label = "id") {
  const s = String(raw || "").trim();
  if (!s || !/^[a-zA-Z0-9_-]{1,80}$/.test(s)) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
  return s;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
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
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

const ALLOWED_TRANSITIONS = new Set([
  "cut",
  "fade",
  "dissolve",
  "smoothleft",
  "smoothright",
  "slideleft",
  "slideright",
  "wipeleft",
  "wiperight",
  "zoomin",
  "fadeblack",
]);

function normalizeVisual(rawVisual = {}) {
  const v = rawVisual && typeof rawVisual === "object" ? { ...rawVisual } : {};
  const allowed = new Set([
    "motion-html",
    "kinetic-stage",
    "parallax-art",
    "scene-3d",
    "app-stage",
    "godot-3d",
    "image",
    "web-capture",
    "video-clip",
    "colab-video",
    "veo-video",
    "local-video",
    "broll-sequence",
  ]);
  const type = allowed.has(v.type) ? v.type : "motion-html";
  v.type = type;
  if (type === "motion-html" || type === "kinetic-stage") {
    v.template = v.template || "callout";
  }
  if (type === "scene-3d" || type === "godot-3d") {
    v.preset = v.preset || (type === "godot-3d" ? "cluster-orbit" : "cluster-mesh");
  }
  if (type === "colab-video" || type === "veo-video" || type === "local-video") {
    if (type === "colab-video") {
      v.engine = String(v.engine || "ltx2-i2v").trim().toLowerCase();
      v.gpu = String(v.gpu || "H100").trim().toUpperCase();
    } else if (type === "local-video") {
      v.engine = String(v.engine || "ltx-i2v").trim().toLowerCase();
      if (v.chunkSec !== undefined && Number.isFinite(Number(v.chunkSec))) {
        v.chunkSec = Math.max(1, Math.min(3, Number(v.chunkSec)));
      }
      if (v.maxChunks !== undefined && Number.isFinite(Number(v.maxChunks))) {
        v.maxChunks = Math.max(1, Math.min(8, Math.round(Number(v.maxChunks))));
      }
      if (v.width !== undefined && Number.isFinite(Number(v.width))) {
        v.width = Math.max(256, Math.min(896, Math.round(Number(v.width))));
      }
      if (v.height !== undefined && Number.isFinite(Number(v.height))) {
        v.height = Math.max(256, Math.min(1024, Math.round(Number(v.height))));
      }
      if (v.fps !== undefined && Number.isFinite(Number(v.fps))) {
        v.fps = Math.max(12, Math.min(30, Math.round(Number(v.fps))));
      }
      if (v.targetFps !== undefined && Number.isFinite(Number(v.targetFps))) {
        v.targetFps = Math.max(12, Math.min(60, Math.round(Number(v.targetFps))));
      }
      if (v.superRes) {
        const sr = String(v.superRes).trim().toLowerCase();
        v.superRes = sr === "realesrgan-x2" ? "realesrgan-x2" : "none";
      }
      if (v.steps !== undefined && Number.isFinite(Number(v.steps))) {
        v.steps = Math.max(8, Math.min(50, Math.round(Number(v.steps))));
      }
      if (v.guidanceScale !== undefined && Number.isFinite(Number(v.guidanceScale))) {
        v.guidanceScale = Math.max(1, Math.min(10, Number(v.guidanceScale)));
      }
    } else if (v.model) {
      v.model = String(v.model).trim();
    }
    if (v.keyframe) v.keyframe = String(v.keyframe).trim();
    if (v.src) v.src = String(v.src).trim();
    if (v.prompt) v.prompt = String(v.prompt).trim();
    if (v.negativePrompt) v.negativePrompt = String(v.negativePrompt).trim();
    if (v.fit) v.fit = v.fit === "contain" ? "contain" : "cover";
    if (v.nativeAudio !== undefined) v.nativeAudio = Boolean(v.nativeAudio);
  }
  if (type === "video-clip" && v.nativeAudio !== undefined) {
    v.nativeAudio = Boolean(v.nativeAudio);
  }
  if (type === "broll-sequence") {
    v.shots = Array.isArray(v.shots)
      ? v.shots.map((shot) => ({
          weight: Number(shot && shot.weight) > 0 ? Number(shot.weight) : 1,
          visual: normalizeVisual((shot && shot.visual) || {}),
        }))
      : [];
  }
  if (Array.isArray(v.motionCues)) {
    v.motionCues = v.motionCues
      .filter((mc) => mc && typeof mc === "object" && (mc.keyword || mc.id || mc.action))
      .map((mc, idx) => ({
        id: String(mc.id || `cue-${idx + 1}`).trim(),
        keyword: String(mc.keyword || "").trim(),
        target: String(mc.target || "").trim(),
        action: String(mc.action || "").trim(),
        leadSec: Number.isFinite(Number(mc.leadSec)) ? Math.max(-2, Math.min(2, Number(mc.leadSec))) : 0,
        durationSec: Number.isFinite(Number(mc.durationSec)) ? Math.max(0.05, Math.min(8, Number(mc.durationSec))) : 0.6,
        defaultProg: Number.isFinite(Number(mc.defaultProg)) ? Math.max(0.02, Math.min(0.98, Number(mc.defaultProg))) : 0.5,
        ...(mc.sfx ? { sfx: String(mc.sfx).trim() } : {}),
      }));
  }
  if (Array.isArray(v.visualBeats)) {
    v.visualBeats = v.visualBeats
      .filter((vb) => vb && typeof vb === "object")
      .map((vb) => ({
        ...(Number.isFinite(Number(vb.atSec)) ? { atSec: Math.max(0, Number(vb.atSec)) } : {}),
        ...(vb.keyword ? { keyword: String(vb.keyword).trim() } : {}),
        ...(vb.label ? { label: String(vb.label).trim() } : {}),
        ...(vb.camera && typeof vb.camera === "object" ? { camera: { ...vb.camera } } : {}),
      }));
  }
  return v;
}

function normalizeStoryboard(raw = {}, fallbackTitle = "Untitled Video") {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw Object.assign(new Error("Storyboard must be a JSON object"), { statusCode: 400 });
  }
  const format = raw.format === "9:16" ? "9:16" : "16:9";
  const fps = Math.max(24, Math.min(60, Number(raw.fps) || 30));
  const voiceRaw = raw.voice && typeof raw.voice === "object" ? raw.voice : {};
  const voiceMode = voiceRaw.mode === "cloned" ? "cloned" : "kokoro";
  const musicRaw = raw.music && typeof raw.music === "object" ? raw.music : {};
  const capRaw = raw.captions && typeof raw.captions === "object" ? raw.captions : {};
  const thumbRaw = raw.thumbnail && typeof raw.thumbnail === "object" ? raw.thumbnail : {};
  const scenesRaw = Array.isArray(raw.scenes) ? raw.scenes : [];

  const seenIds = new Set();
  const scenes = scenesRaw.map((sc, idx) => {
    const s = sc && typeof sc === "object" ? sc : {};
    let id = slugifyId(s.id || `scene-${idx + 1}`, `scene-${idx + 1}`);
    if (seenIds.has(id)) id = `${id}-${idx + 1}`;
    seenIds.add(id);

    const narration = String(s.narration || "").trim();
    if (!narration) {
      throw Object.assign(new Error(`Scene '${id}' is missing narration`), { statusCode: 400 });
    }
    const pauseAfterSec = Math.max(0, Math.min(5, Number(s.pauseAfterSec !== undefined ? s.pauseAfterSec : 0.25)));
    const speed = Math.max(0.7, Math.min(1.4, Number(s.speed || voiceRaw.speed || 1.0)));
    const seed = Number.isFinite(Number(s.seed)) && Number(s.seed) >= 0 ? Math.floor(Number(s.seed)) : idx * 101 + 42;
    const rawTrans = String(s.transition || "").trim();
    const transition = ALLOWED_TRANSITIONS.has(rawTrans) ? rawTrans : "cut";

    const emotion = s.emotion ? String(s.emotion).trim().toLowerCase() : undefined;
    const engine = s.engine ? String(s.engine).trim().toLowerCase() : undefined;

    const sceneOut = {
      id,
      chapter: String(s.chapter || "").trim(),
      narration,
      pauseAfterSec,
      seed,
      speed,
      transition,
      locked: Boolean(s.locked),
      skipped: Boolean(s.skipped),
      visual: normalizeVisual(s.visual),
    };
    if (s.useNativeAudio !== undefined || (sceneOut.visual && sceneOut.visual.nativeAudio !== undefined)) {
      sceneOut.useNativeAudio = Boolean(s.useNativeAudio || (sceneOut.visual && sceneOut.visual.nativeAudio));
    }
    if (emotion) sceneOut.emotion = emotion;
    if (engine) sceneOut.engine = engine;
    if (s.storyBeat && typeof s.storyBeat === "object") {
      sceneOut.storyBeat = {
        intent: String(s.storyBeat.intent || "").trim().toLowerCase(),
        expectedMood: String(s.storyBeat.expectedMood || "").trim().toLowerCase(),
        visualSubject: String(s.storyBeat.visualSubject || "").trim(),
        keyTerms: Array.isArray(s.storyBeat.keyTerms)
          ? s.storyBeat.keyTerms.map((x) => String(x || "").trim().toLowerCase()).filter(Boolean)
          : [],
        ...(s.storyBeat.isRehook !== undefined ? { isRehook: Boolean(s.storyBeat.isRehook) } : {}),
      };
    }
    if (s.ruleOverrides !== undefined && s.ruleOverrides !== null) {
      const ovList = normalizeRuleOverrides(s.ruleOverrides);
      if (ovList.length || (typeof s.ruleOverrides === "object" && Object.keys(s.ruleOverrides).length)) {
        sceneOut.ruleOverrides = s.ruleOverrides;
      }
    }
    return sceneOut;
  });

  const styleRaw = raw.styleLock && typeof raw.styleLock === "object" ? raw.styleLock : null;
  const vLockRaw = raw.voiceLock && typeof raw.voiceLock === "object" ? raw.voiceLock : null;
  const pacingRaw = raw.pacing && typeof raw.pacing === "object" ? raw.pacing : null;

  const normalizedOut = {
    version: 1,
    title: String(raw.title || fallbackTitle).trim() || fallbackTitle,
    format,
    fps,
    voice: {
      mode: voiceMode,
      voiceId: String(voiceRaw.voiceId || (voiceMode === "cloned" ? "" : "am_michael")).trim(),
      engine: String(voiceRaw.engine || "chatterbox").trim().toLowerCase(),
      speed: Math.max(0.7, Math.min(1.4, Number(voiceRaw.speed) || 1.0)),
      emotion: String(voiceRaw.emotion || "passionate").trim().toLowerCase(),
    },
    music: {
      track: musicRaw.track ? String(musicRaw.track).trim() : null,
      volumeDb: Math.max(-40, Math.min(-6, Number(musicRaw.volumeDb !== undefined ? musicRaw.volumeDb : -24))),
    },
    captions: {
      burnIn: Boolean(capRaw.burnIn),
      style: String(capRaw.style || "bottom").trim(),
      ...(capRaw.fontName ? { fontName: String(capRaw.fontName).trim() } : {}),
      ...(capRaw.fontSize !== undefined && Number.isFinite(Number(capRaw.fontSize))
        ? { fontSize: Math.round(Number(capRaw.fontSize)) }
        : {}),
      ...(capRaw.fontSizeRatio !== undefined && Number.isFinite(Number(capRaw.fontSizeRatio)) && Number(capRaw.fontSizeRatio) > 0
        ? { fontSizeRatio: Number(Math.max(0.024, Math.min(0.06, Number(capRaw.fontSizeRatio))).toFixed(4)) }
        : {}),
      ...(capRaw.marginV !== undefined && Number.isFinite(Number(capRaw.marginV))
        ? { marginV: Math.round(Number(capRaw.marginV)) }
        : {}),
      ...(capRaw.marginVRatio !== undefined && Number.isFinite(Number(capRaw.marginVRatio)) && Number(capRaw.marginVRatio) > 0
        ? { marginVRatio: Number(Math.max(0.04, Math.min(0.4, Number(capRaw.marginVRatio))).toFixed(4)) }
        : {}),
      ...(capRaw.maxWordsPerCue !== undefined && Number.isFinite(Number(capRaw.maxWordsPerCue))
        ? { maxWordsPerCue: Math.round(Number(capRaw.maxWordsPerCue)) }
        : {}),
      ...(capRaw.maxCharsPerCue !== undefined && Number.isFinite(Number(capRaw.maxCharsPerCue))
        ? { maxCharsPerCue: Math.round(Number(capRaw.maxCharsPerCue)) }
        : {}),
      ...(capRaw.highlightActiveWord !== undefined
        ? { highlightActiveWord: Boolean(capRaw.highlightActiveWord) }
        : {}),
      ...(capRaw.accentColor ? { accentColor: String(capRaw.accentColor).trim() } : {}),
      ...(capRaw.displayMap && typeof capRaw.displayMap === "object" && !Array.isArray(capRaw.displayMap)
        ? {
            displayMap: Object.fromEntries(
              Object.entries(capRaw.displayMap)
                .map(([k, v]) => [String(k || "").trim(), String(v || "").trim()])
                .filter(([k, v]) => k && v)
            ),
          }
        : {}),
    },
    thumbnail: {
      title: String(thumbRaw.title || raw.title || fallbackTitle).trim(),
      subtitle: thumbRaw.subtitle !== undefined ? String(thumbRaw.subtitle || "").trim() : "",
      accent: String(thumbRaw.accent || "#ef4444").trim(),
      badge: thumbRaw.badge !== undefined ? String(thumbRaw.badge || "").trim() : "DEMO",
      style: ["watercolor", "risograph", "anime", "papercut"].includes(String(thumbRaw.style || "").trim())
        ? String(thumbRaw.style).trim()
        : "default",
      layout: thumbRaw.layout === "classic" ? "classic" : "hero-bold",
      ...(thumbRaw.brightness !== undefined && Number.isFinite(Number(thumbRaw.brightness))
        ? { brightness: Math.max(0.6, Math.min(1.3, Number(thumbRaw.brightness))) }
        : {}),
      bgSceneId: thumbRaw.bgSceneId ? String(thumbRaw.bgSceneId).trim() : "",
      bgImage: thumbRaw.bgImage ? String(thumbRaw.bgImage).trim() : "",
    },
    scenes,
  };
  if (styleRaw) {
    normalizedOut.styleLock = {
      theme: String(styleRaw.theme || DEFAULT_STYLE_LOCK.theme).trim(),
      visualFamily: String(styleRaw.visualFamily || DEFAULT_STYLE_LOCK.visualFamily).trim(),
      allowedVisualTypes: Array.isArray(styleRaw.allowedVisualTypes)
        ? styleRaw.allowedVisualTypes.map((x) => String(x || "").trim()).filter(Boolean)
        : [...DEFAULT_STYLE_LOCK.allowedVisualTypes],
      accent: String(styleRaw.accent || DEFAULT_STYLE_LOCK.accent).trim(),
      secondaryAccent: String(styleRaw.secondaryAccent || DEFAULT_STYLE_LOCK.secondaryAccent).trim(),
      artStylePrompt: String(styleRaw.artStylePrompt || "").trim(),
      ...(styleRaw.scoobyStandard !== undefined ? { scoobyStandard: Boolean(styleRaw.scoobyStandard) } : {}),
      ...(styleRaw.storyStyle ? { storyStyle: String(styleRaw.storyStyle).trim() } : {}),
    };
  }
  if (vLockRaw) {
    normalizedOut.voiceLock = {
      enforce: vLockRaw.enforce !== false,
      anchorSeed: Number.isFinite(Number(vLockRaw.anchorSeed)) ? Math.floor(Number(vLockRaw.anchorSeed)) : 42,
      maxExagDelta: Math.max(0.05, Math.min(0.8, Number(vLockRaw.maxExagDelta || 0.26))),
      maxSpeedDelta: Math.max(0.01, Math.min(0.3, Number(vLockRaw.maxSpeedDelta || 0.06))),
      maxF0DriftSt: Math.max(0.8, Math.min(8.0, Number(vLockRaw.maxF0DriftSt || 2.5))),
      maxLoudnessDriftDb: Math.max(0.8, Math.min(10.0, Number(vLockRaw.maxLoudnessDriftDb || 2.8))),
      maxEmotionChangesPerScene: Math.max(1, Math.min(6, Math.floor(Number(vLockRaw.maxEmotionChangesPerScene || 2)))),
      allowPitchShift: Boolean(vLockRaw.allowPitchShift),
    };
  }
  if (pacingRaw) {
    normalizedOut.pacing = {
      enforce: pacingRaw.enforce !== false,
      targetMinWpm: Math.max(90, Math.min(180, Number(pacingRaw.targetMinWpm || DEFAULT_PACING_LOCK.targetMinWpm))),
      targetMaxWpm: Math.max(120, Math.min(220, Number(pacingRaw.targetMaxWpm || DEFAULT_PACING_LOCK.targetMaxWpm))),
      maxVisualIntervalSec: Math.max(2, Math.min(15, Number(pacingRaw.maxVisualIntervalSec || DEFAULT_PACING_LOCK.maxVisualIntervalSec))),
      maxSilenceGapSec: Math.max(0.1, Math.min(2.0, Number(pacingRaw.maxSilenceGapSec || DEFAULT_PACING_LOCK.maxSilenceGapSec))),
      rehookIntervalSec: Math.max(60, Math.min(360, Number(pacingRaw.rehookIntervalSec || DEFAULT_PACING_LOCK.rehookIntervalSec))),
    };
  }
  if (raw.closingLoop && typeof raw.closingLoop === "object") {
    normalizedOut.closingLoop = {
      enabled: raw.closingLoop.enabled !== false,
      githubHandle: String(raw.closingLoop.githubHandle || "").trim().replace(/^@+/, ""),
      repoUrl: String(raw.closingLoop.repoUrl || "").trim(),
      ...(raw.closingLoop.requireSubscribeCta !== undefined
        ? { requireSubscribeCta: Boolean(raw.closingLoop.requireSubscribeCta) }
        : {}),
      ...(raw.closingLoop.requireIdeaPrompt !== undefined
        ? { requireIdeaPrompt: Boolean(raw.closingLoop.requireIdeaPrompt) }
        : {}),
    };
  }
  if (raw.factCheck && typeof raw.factCheck === "object") {
    const fc = normalizeFactCheck(raw.factCheck);
    if (fc) normalizedOut.factCheck = fc;
  }
  if (raw.lifeRules && typeof raw.lifeRules === "object") {
    normalizedOut.lifeRules = normalizeLifeRules(raw.lifeRules);
  }
  if (raw.series && typeof raw.series === "object") {
    normalizedOut.series = {
      id: String(raw.series.id || "").trim(),
      name: String(raw.series.name || "").trim(),
      episodeNumber: Math.max(1, Math.round(Number(raw.series.episodeNumber) || 1)),
      humorPolicy: String(raw.series.humorPolicy || "cute-dad-jokes-only").trim(),
      sharedTank: raw.series.sharedTank !== false,
      ...(Array.isArray(raw.series.sketchIds)
        ? { sketchIds: raw.series.sketchIds.map((x) => String(x || "").trim()).filter(Boolean) }
        : {}),
    };
  }
  if (raw.ruleOverrides !== undefined && raw.ruleOverrides !== null) {
    const ovs = normalizeRuleOverrides(raw.ruleOverrides);
    if (ovs.length || (typeof raw.ruleOverrides === "object" && Object.keys(raw.ruleOverrides).length)) {
      normalizedOut.ruleOverrides = raw.ruleOverrides;
    }
  }
  return normalizedOut;
}

function createProjectStore({ dataDir } = {}) {
  const rootDir = path.resolve(dataDir || path.join(os.homedir(), ".cluster", "data", "video-studio"));
  const projectsDir = path.join(rootDir, "projects");
  const musicDir = path.join(rootDir, "music");
  const pronunciationPath = path.join(rootDir, "pronunciation.json");
  const emitter = new EventEmitter();

  ensureDir(projectsDir);
  ensureDir(musicDir);
  if (!fs.existsSync(pronunciationPath)) {
    writeJsonAtomic(pronunciationPath, DEFAULT_PRONUNCIATION);
  }

  function projectPaths(projectId) {
    const id = sanitizeId(projectId, "projectId");
    const dir = path.join(projectsDir, id);
    return {
      id,
      dir,
      metaPath: path.join(dir, "meta.json"),
      inputPath: path.join(dir, "input.md"),
      storyboardPath: path.join(dir, "storyboard.json"),
      videoGraphPath: path.join(dir, "video-graph.json"),
      animationOverridesPath: path.join(dir, "animation-overrides.json"),
      motionFitsDir: path.join(dir, "cache", "motion-fits"),
      manualScenesDir: path.join(dir, "manual-scenes"),
      feedbackPath: path.join(dir, "feedback.json"),
      assetsDir: path.join(dir, "assets"),
      audioCacheDir: path.join(dir, "cache", "audio"),
      sceneCacheDir: path.join(dir, "cache", "scene"),
      buildsDir: path.join(dir, "builds"),
    };
  }

  function getPronunciation() {
    const data = readJsonSafe(pronunciationPath, {});
    return { ...DEFAULT_PRONUNCIATION, ...(data && typeof data === "object" ? data : {}) };
  }

  function savePronunciation(map = {}) {
    if (!map || typeof map !== "object" || Array.isArray(map)) {
      throw Object.assign(new Error("Pronunciation map must be an object"), { statusCode: 400 });
    }
    const clean = {};
    for (const [k, v] of Object.entries(map)) {
      const key = String(k || "").trim();
      const val = String(v || "").trim();
      if (key && val) clean[key] = val;
    }
    writeJsonAtomic(pronunciationPath, clean);
    return clean;
  }

  function listBuilds(projectId) {
    const p = projectPaths(projectId);
    if (!fs.existsSync(p.buildsDir)) return [];
    return fs
      .readdirSync(p.buildsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^v\d+$/.test(d.name))
      .map((d) => {
        const rev = d.name;
        const revNum = parseInt(rev.slice(1), 10);
        const dir = path.join(p.buildsDir, rev);
        const manifest = readJsonSafe(path.join(dir, "build.json"), {});
        const videoPath = path.join(dir, "video.mp4");
        const hasVideo = fs.existsSync(videoPath) && fs.statSync(videoPath).size > 1024;
        return {
          revision: rev,
          revNum,
          dir,
          hasVideo,
          complete: Boolean(hasVideo && manifest && manifest.revision),
          videoSizeBytes: hasVideo ? fs.statSync(videoPath).size : 0,
          hasThumbnail: fs.existsSync(path.join(dir, "thumbnail.png")),
          hasContactSheet: fs.existsSync(path.join(dir, "contact-sheet.png")),
          hasCaptions: fs.existsSync(path.join(dir, "captions.srt")),
          hasChapters: fs.existsSync(path.join(dir, "chapters.txt")),
          hasQaReport: fs.existsSync(path.join(dir, "qa-report.json")),
          hasQaSheet: fs.existsSync(path.join(dir, "qa-samples-sheet.png")),
          ...manifest,
        };
      })
      .sort((a, b) => b.revNum - a.revNum);
  }

  function getNextRevision(projectId) {
    const builds = listBuilds(projectId);
    const maxNum = builds.reduce((m, b) => Math.max(m, b.revNum || 0), 0);
    return `v${maxNum + 1}`;
  }

  function getProject(projectId) {
    const p = projectPaths(projectId);
    const meta = readJsonSafe(p.metaPath);
    if (!meta) return null;
    const storyboard = readJsonSafe(p.storyboardPath, null);
    const feedback = readJsonSafe(p.feedbackPath, []);
    const input = fs.existsSync(p.inputPath) ? fs.readFileSync(p.inputPath, "utf8") : "";
    const builds = listBuilds(p.id);
    const latestBuild = builds.find((b) => b.hasVideo) || builds[0] || null;
    return {
      ...meta,
      id: p.id,
      dir: p.dir,
      metaPath: p.metaPath,
      inputPath: p.inputPath,
      storyboardPath: p.storyboardPath,
      videoGraphPath: p.videoGraphPath,
      animationOverridesPath: p.animationOverridesPath,
      manualScenesDir: p.manualScenesDir,
      feedbackPath: p.feedbackPath,
      assetsDir: p.assetsDir,
      audioCacheDir: p.audioCacheDir,
      sceneCacheDir: p.sceneCacheDir,
      buildsDir: p.buildsDir,
      input,
      storyboard,
      feedback: Array.isArray(feedback) ? feedback : [],
      builds,
      latestBuild,
    };
  }

  function listProjects() {
    if (!fs.existsSync(projectsDir)) return [];
    const items = [];
    for (const ent of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const proj = getProject(ent.name);
      if (!proj) continue;
      const openNotes = proj.feedback.filter((f) => f.status === "open").length;
      items.push({
        id: proj.id,
        title: proj.title,
        topic: proj.topic,
        format: proj.format || (proj.storyboard && proj.storyboard.format) || "16:9",
        status: proj.status || "draft",
        createdAt: proj.createdAt,
        updatedAt: proj.updatedAt,
        sceneCount: proj.storyboard && Array.isArray(proj.storyboard.scenes) ? proj.storyboard.scenes.length : 0,
        latestRevision: proj.latestBuild ? proj.latestBuild.revision : null,
        durationSec: proj.latestBuild ? proj.latestBuild.durationSec || 0 : 0,
        openNotes,
        youtube: proj.youtube || null,
        workbenchSheetId: proj.workbenchSheetId || null,
      });
    }
    return items.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  function createProject({ id, title, topic = "", ramble = "", format = "16:9", voiceId = "", voiceMode = "kokoro", tags = [], blogDocId = "", repoUrl = "", blogUrl = "" } = {}) {
    const cleanTitle = String(title || topic || "Untitled Video").trim();
    const baseId = slugifyId(id || cleanTitle, `video-${Date.now()}`);
    let finalId = baseId;
    if (!id) {
      let suffix = 2;
      while (fs.existsSync(path.join(projectsDir, finalId))) {
        finalId = `${baseId}-${suffix++}`;
      }
    }
    const p = projectPaths(finalId);
    if (fs.existsSync(p.metaPath)) {
      throw Object.assign(new Error(`Project '${finalId}' already exists`), { statusCode: 409 });
    }

    ensureDir(p.dir);
    ensureDir(p.assetsDir);
    ensureDir(p.audioCacheDir);
    ensureDir(p.sceneCacheDir);
    ensureDir(p.buildsDir);

    const now = new Date().toISOString();
    const useMode = voiceMode === "cloned" ? "cloned" : "kokoro";
    const meta = {
      id: finalId,
      title: cleanTitle,
      topic: String(topic || cleanTitle).trim(),
      format: format === "9:16" ? "9:16" : "16:9",
      status: "draft",
      tags: Array.isArray(tags) ? tags : [],
      blogDocId: String(blogDocId || "").trim(),
      youtube: null,
      workbenchSheetId: null,
      createdAt: now,
      updatedAt: now,
    };
    if (String(repoUrl || "").trim()) meta.repoUrl = String(repoUrl).trim();
    if (String(blogUrl || "").trim()) meta.blogUrl = String(blogUrl).trim();

    const initialStoryboard = normalizeStoryboard(
      {
        version: 1,
        title: cleanTitle,
        format: meta.format,
        fps: 30,
        styleLock: {
          ...DEFAULT_STYLE_LOCK,
          allowedVisualTypes: [...DEFAULT_STYLE_LOCK.allowedVisualTypes],
        },
        voiceLock: { ...DEFAULT_VOICE_LOCK },
        pacing: { ...DEFAULT_PACING_LOCK },
        voice: {
          mode: useMode,
          voiceId: String(voiceId || (useMode === "cloned" ? "" : "am_michael")).trim(),
          speed: 1.0,
          emotion: "warm",
        },
        music: { track: null, volumeDb: -24 },
        captions: format === "9:16" ? { burnIn: true, style: "shorts-pop" } : { burnIn: false, style: "bottom" },
        thumbnail: { title: cleanTitle, subtitle: "", accent: "#f59e0b", badge: "LAYERED STORYBOARD" },
        scenes: [
          {
            id: "intro",
            chapter: "Intro",
            narration: `Here is what happened when we built ${cleanTitle}.`,
            pauseAfterSec: 0.25,
            transition: "fade",
            visual: {
              type: "motion-html",
              template: "title",
              kicker: "POCKET CLOUD DEMO",
              title: cleanTitle,
              subtitle: String(topic || "").slice(0, 110),
            },
          },
        ],
      },
      cleanTitle
    );

    const inputText = [
      `# ${cleanTitle}`,
      ``,
      `**Topic:** ${meta.topic}`,
      `**Format:** ${meta.format}`,
      ``,
      `## Ramble / Raw Notes`,
      String(ramble || "").trim() || "_No raw ramble provided yet._",
      ``,
    ].join("\n");

    writeJsonAtomic(p.metaPath, meta);
    fs.writeFileSync(p.inputPath, inputText, "utf8");
    writeJsonAtomic(p.storyboardPath, initialStoryboard);
    writeJsonAtomic(p.feedbackPath, []);

    const proj = getProject(finalId);
    emitter.emit("project", { action: "created", projectId: finalId });
    return proj;
  }

  function updateMeta(projectId, patch = {}) {
    const p = projectPaths(projectId);
    const meta = readJsonSafe(p.metaPath);
    if (!meta) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    const next = {
      ...meta,
      ...patch,
      id: p.id,
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(p.metaPath, next);
    if (typeof patch.title === "string" && patch.title.trim() && fs.existsSync(p.storyboardPath)) {
      const sb = readJsonSafe(p.storyboardPath, null);
      if (sb && typeof sb === "object" && sb.title !== next.title) {
        writeJsonAtomic(p.storyboardPath, { ...sb, title: next.title });
      }
    }
    emitter.emit("project", { action: "updated", projectId: p.id });
    return getProject(p.id);
  }

  function saveInput(projectId, text) {
    const p = projectPaths(projectId);
    if (!fs.existsSync(p.metaPath)) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    fs.writeFileSync(p.inputPath, String(text || ""), "utf8");
    updateMeta(p.id, {});
    return getProject(p.id);
  }

  function saveStoryboard(projectId, rawStoryboard) {
    const p = projectPaths(projectId);
    const meta = readJsonSafe(p.metaPath);
    if (!meta) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    const normalized = normalizeStoryboard(rawStoryboard, meta.title);
    writeJsonAtomic(p.storyboardPath, normalized);
    updateMeta(p.id, {
      title: normalized.title || meta.title,
      format: normalized.format,
    });
    return normalized;
  }

  function getVideoGraph(projectId) {
    const p = projectPaths(projectId);
    const meta = readJsonSafe(p.metaPath);
    if (!meta) return null;
    const raw = readJsonSafe(p.videoGraphPath, null);
    return raw ? normalizeVideoGraph(raw, { id: p.id, title: meta.title }) : null;
  }

  function saveVideoGraph(projectId, rawGraph) {
    const p = projectPaths(projectId);
    const meta = readJsonSafe(p.metaPath);
    if (!meta) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    const normalized = normalizeVideoGraph(rawGraph, { id: p.id, title: meta.title });
    normalized.updatedAt = new Date().toISOString();
    writeJsonAtomic(p.videoGraphPath, normalized);
    emitter.emit("project", { action: "updated", projectId: p.id });
    return normalized;
  }

  function getAnimationOverrides(projectId) {
    const p = projectPaths(projectId);
    const meta = readJsonSafe(p.metaPath);
    if (!meta) return null;
    const raw = readJsonSafe(p.animationOverridesPath, null);
    if (!raw) return normalizeAnimationOverrides({});
    return normalizeAnimationOverrides(raw);
  }

  function saveAnimationOverrides(projectId, rawOverrides) {
    const p = projectPaths(projectId);
    const meta = readJsonSafe(p.metaPath);
    if (!meta) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    const normalized = normalizeAnimationOverrides({
      ...(rawOverrides && typeof rawOverrides === "object" ? rawOverrides : {}),
      updatedAt: new Date().toISOString(),
    });
    writeJsonAtomic(p.animationOverridesPath, normalized);
    emitter.emit("project", { action: "updated", projectId: p.id });
    return normalized;
  }

  function motionFitFilePath(projectId, sceneId, actorId) {
    const p = projectPaths(projectId);
    const sid = String(sceneId || "").trim().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "scene";
    const aid = String(actorId || "").trim().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "actor";
    return path.join(p.motionFitsDir, `${sid}__${aid}.json`);
  }

  function getMotionFitSession(projectId, sceneId, actorId) {
    const fp = motionFitFilePath(projectId, sceneId, actorId);
    return readJsonSafe(fp, null);
  }

  function saveMotionFitSession(projectId, sceneId, actorId, payload) {
    const p = projectPaths(projectId);
    const meta = readJsonSafe(p.metaPath);
    if (!meta) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    const fp = motionFitFilePath(projectId, sceneId, actorId);
    const record = {
      ...(payload && typeof payload === "object" ? payload : {}),
      projectId: p.id,
      sceneId: String(sceneId || ""),
      actorId: String(actorId || ""),
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(fp, record);
    return record;
  }

  function saveSceneAnimationOverrides(projectId, sceneId, scenePatch) {
    const sid = String(sceneId || "").trim();
    if (!sid || !/^[a-zA-Z0-9._-]{1,80}$/.test(sid)) {
      throw Object.assign(new Error("Invalid sceneId"), { statusCode: 400 });
    }
    const existing = getAnimationOverrides(projectId);
    if (!existing) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    const nextScenes = { ...(existing.scenes || {}) };
    if (scenePatch === null || scenePatch === undefined || !hasEffectiveOverrides(scenePatch)) {
      delete nextScenes[sid];
    } else {
      nextScenes[sid] = scenePatch;
    }
    return saveAnimationOverrides(projectId, {
      ...existing,
      scenes: nextScenes,
    });
  }

  function rerollSceneSeed(projectId, sceneId) {
    const proj = getProject(projectId);
    if (!proj || !proj.storyboard) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    const sc = proj.storyboard.scenes.find((s) => s.id === sceneId);
    if (!sc) throw Object.assign(new Error(`Scene '${sceneId}' not found`), { statusCode: 404 });
    sc.seed = ((Number(sc.seed) || 0) + 7919) % 2147483647;
    saveStoryboard(projectId, proj.storyboard);
    return sc;
  }

  function listAssets(projectId) {
    const p = projectPaths(projectId);
    if (!fs.existsSync(p.assetsDir)) return [];
    return fs.readdirSync(p.assetsDir).map((name) => {
      const full = path.join(p.assetsDir, name);
      const st = fs.statSync(full);
      return { name, sizeBytes: st.size, path: full, updatedAt: st.mtime.toISOString() };
    });
  }

  function classifyAssetRel(relPath) {
    const lower = String(relPath || "").toLowerCase();
    const ext = path.extname(lower);
    if (lower.startsWith("rigs/") || /-rig(-hd)?\.json$/.test(lower)) return "rigs";
    if (/scene-map|map\.json$/.test(lower) || lower.startsWith("scene-maps/")) return "sceneMaps";
    if (ext === ".html" || lower.startsWith("stages/")) return "stages";
    if ([".wav", ".mp3", ".m4a", ".ogg", ".flac"].includes(ext) || lower.startsWith("audio/")) return "audio";
    if (lower.startsWith("props/") || /prop-/.test(lower)) return "props";
    if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext) && (/bg|background|plate/.test(lower) || lower.startsWith("backgrounds/"))) return "backgrounds";
    return "other";
  }

  function listAssetsRecursive(projectId) {
    const p = projectPaths(projectId);
    const categorized = {
      backgrounds: [],
      rigs: [],
      sceneMaps: [],
      props: [],
      stages: [],
      audio: [],
      other: [],
    };
    const files = [];
    if (!fs.existsSync(p.assetsDir)) return { files, categorized };
    const walk = (dir) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          walk(full);
        } else if (ent.isFile()) {
          const st = fs.statSync(full);
          const relPath = path.relative(p.assetsDir, full).split(path.sep).join("/");
          const category = classifyAssetRel(relPath);
          const rec = {
            name: ent.name,
            relPath,
            sizeBytes: st.size,
            updatedAt: st.mtime.toISOString(),
            category,
          };
          files.push(rec);
          categorized[category].push(rec);
        }
      }
    };
    walk(p.assetsDir);
    files.sort((a, b) => a.relPath.localeCompare(b.relPath));
    return { files, categorized };
  }

  function saveAsset(projectId, filename, buffer) {
    const p = projectPaths(projectId);
    if (!fs.existsSync(p.metaPath)) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    ensureDir(p.assetsDir);
    const safeName = path.basename(String(filename || "asset.bin")).replace(/[^a-zA-Z0-9._-]+/g, "-");
    const target = path.join(p.assetsDir, safeName);
    fs.writeFileSync(target, buffer);
    return { name: safeName, path: target, sizeBytes: buffer.length };
  }

  function saveNestedAsset(projectId, relPath, buffer) {
    const p = projectPaths(projectId);
    if (!fs.existsSync(p.metaPath)) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    const raw = String(relPath || "").trim().replace(/^\/+/, "");
    if (!raw || raw.includes("\0") || raw.includes("\\")) {
      throw Object.assign(new Error("Invalid nested asset path"), { statusCode: 400 });
    }
    const segs = raw.split("/").map((seg) => {
      if (!seg || seg === "." || seg === "..") {
        throw Object.assign(new Error("Invalid nested asset path segment"), { statusCode: 400 });
      }
      return seg.replace(/[^a-zA-Z0-9._-]+/g, "-");
    });
    const cleanRel = segs.join("/");
    const absRoot = path.resolve(p.assetsDir);
    const target = path.resolve(absRoot, cleanRel);
    if (!target.startsWith(absRoot + path.sep)) {
      throw Object.assign(new Error("Asset path escapes project assetsDir"), { statusCode: 400 });
    }
    ensureDir(path.dirname(target));
    fs.writeFileSync(target, buffer);
    return { relPath: cleanRel, name: segs[segs.length - 1], path: target, sizeBytes: buffer.length };
  }

  function listManualScenes(projectId) {
    const p = projectPaths(projectId);
    if (!fs.existsSync(p.manualScenesDir)) return [];
    const out = [];
    for (const ent of fs.readdirSync(p.manualScenesDir)) {
      if (!ent.endsWith(".json")) continue;
      const parsed = readJsonSafe(path.join(p.manualScenesDir, ent), null);
      if (parsed && typeof parsed === "object") out.push(parsed);
    }
    return out;
  }

  function getManualScene(projectId, sceneId) {
    const p = projectPaths(projectId);
    const sid = String(sceneId || "").trim();
    if (!sid || !/^[a-zA-Z0-9._-]{1,80}$/.test(sid)) return null;
    return readJsonSafe(path.join(p.manualScenesDir, `${sid}.json`), null);
  }

  function saveManualScene(projectId, sceneId, spec) {
    const p = projectPaths(projectId);
    if (!fs.existsSync(p.metaPath)) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    const sid = String(sceneId || "").trim();
    if (!sid || !/^[a-zA-Z0-9._-]{1,80}$/.test(sid)) {
      throw Object.assign(new Error("Invalid sceneId"), { statusCode: 400 });
    }
    const target = path.join(p.manualScenesDir, `${sid}.json`);
    const saved = {
      ...(spec && typeof spec === "object" ? spec : {}),
      sceneId: sid,
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(target, saved);
    emitter.emit("project", { action: "updated", projectId: p.id });
    return saved;
  }

  function addFeedback(
    projectId,
    {
      timestampSec = 0,
      sceneId = "",
      sceneOffsetSec = 0,
      text = "",
      source = "user",
      severity = "",
      category = "",
      checkId = "",
      revision = "",
      sampleId = "",
      sampleFrame = "",
      qaKey = "",
    } = {}
  ) {
    const proj = getProject(projectId);
    if (!proj) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    const cleanText = String(text || "").trim();
    if (!cleanText) throw Object.assign(new Error("Feedback text is required"), { statusCode: 400 });

    const ts = Math.max(0, Number(timestampSec) || 0);
    let resolvedSceneId = String(sceneId || "").trim();
    let resolvedOffset = Math.max(0, Number(sceneOffsetSec) || 0);

    // Automatically map timestampSec to sceneId from latest build timeline when omitted
    if (!resolvedSceneId && proj.latestBuild && Array.isArray(proj.latestBuild.timeline)) {
      const hit =
        proj.latestBuild.timeline.find((seg) => ts >= seg.startSec && ts < seg.endSec) ||
        proj.latestBuild.timeline[proj.latestBuild.timeline.length - 1];
      if (hit) {
        resolvedSceneId = hit.sceneId;
        resolvedOffset = Math.max(0, Number((ts - hit.startSec).toFixed(2)));
      }
    }

    const note = {
      id: `fb_${crypto.randomBytes(4).toString("hex")}`,
      timestampSec: Number(ts.toFixed(2)),
      sceneId: resolvedSceneId,
      sceneOffsetSec: Number(resolvedOffset.toFixed(2)),
      text: cleanText,
      source: source === "qa-agent" ? "qa-agent" : "user",
      status: "open",
      appliedInBuild: null,
      createdAt: new Date().toISOString(),
    };
    const optionalFields = {
      severity: String(severity || "").trim().toLowerCase(),
      category: String(category || "").trim().toLowerCase(),
      checkId: String(checkId || "").trim(),
      revision: String(revision || "").trim(),
      sampleId: String(sampleId || "").trim(),
      sampleFrame: String(sampleFrame || "").trim(),
      qaKey: String(qaKey || "").trim(),
    };
    for (const [k, v] of Object.entries(optionalFields)) {
      if (v) note[k] = v;
    }
    const list = [...proj.feedback, note];
    writeJsonAtomic(proj.feedbackPath, list);
    emitter.emit("feedback", { action: "added", projectId: proj.id, note });
    return note;
  }

  function updateFeedback(projectId, noteId, patch = {}) {
    const proj = getProject(projectId);
    if (!proj) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    const idx = proj.feedback.findIndex((f) => f.id === noteId);
    if (idx < 0) throw Object.assign(new Error(`Feedback '${noteId}' not found`), { statusCode: 404 });
    const updated = { ...proj.feedback[idx], ...patch, id: noteId };
    proj.feedback[idx] = updated;
    writeJsonAtomic(proj.feedbackPath, proj.feedback);
    emitter.emit("feedback", { action: "updated", projectId: proj.id, note: updated });
    return updated;
  }

  function deleteFeedback(projectId, noteId) {
    const proj = getProject(projectId);
    if (!proj) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    const next = proj.feedback.filter((f) => f.id !== noteId);
    if (next.length === proj.feedback.length) {
      throw Object.assign(new Error(`Feedback '${noteId}' not found`), { statusCode: 404 });
    }
    writeJsonAtomic(proj.feedbackPath, next);
    emitter.emit("feedback", { action: "deleted", projectId: proj.id, noteId });
    return { ok: true, deleted: noteId };
  }

  function deleteProject(projectId) {
    const p = projectPaths(projectId);
    if (!fs.existsSync(p.dir)) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    fs.rmSync(p.dir, { recursive: true, force: true });
    emitter.emit("project", { action: "deleted", projectId: p.id });
    return { ok: true, deleted: p.id };
  }

  return {
    rootDir,
    musicDir,
    emitter,
    projectPaths,
    getPronunciation,
    savePronunciation,
    listProjects,
    getProject,
    createProject,
    updateMeta,
    saveInput,
    saveStoryboard,
    getVideoGraph,
    saveVideoGraph,
    getAnimationOverrides,
    saveAnimationOverrides,
    saveSceneAnimationOverrides,
    getMotionFitSession,
    saveMotionFitSession,
    rerollSceneSeed,
    listAssets,
    listAssetsRecursive,
    saveAsset,
    saveNestedAsset,
    listManualScenes,
    getManualScene,
    saveManualScene,
    listBuilds,
    getNextRevision,
    addFeedback,
    updateFeedback,
    deleteFeedback,
    deleteProject,
    normalizeStoryboard,
  };
}

module.exports = {
  DEFAULT_PRONUNCIATION,
  DEFAULT_STYLE_LOCK,
  DEFAULT_VOICE_LOCK,
  DEFAULT_PACING_LOCK,
  ALLOWED_TRANSITIONS,
  slugifyId,
  sanitizeId,
  normalizeStoryboard,
  createProjectStore,
};
