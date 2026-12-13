"use strict";

const crypto = require("crypto");
const { EventEmitter } = require("events");
const fs = require("fs");
const os = require("os");
const path = require("path");

const DEFAULT_PRONUNCIATION = Object.freeze({
  Waymark: "Way-mark",
  AGY: "A G Y",
  Zigbee2MQTT: "Zigbee to M Q T T",
  Termux: "Ter-mucks",
  build123d: "build one two three D",
  "Pocket Cloud": "Pocket Cloud",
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
  if (type === "broll-sequence") {
    v.shots = Array.isArray(v.shots)
      ? v.shots.map((shot) => ({
          weight: Number(shot && shot.weight) > 0 ? Number(shot.weight) : 1,
          visual: normalizeVisual((shot && shot.visual) || {}),
        }))
      : [];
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
    const pauseAfterSec = Math.max(0, Math.min(5, Number(s.pauseAfterSec !== undefined ? s.pauseAfterSec : 0.35)));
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
      };
    }
    return sceneOut;
  });

  const styleRaw = raw.styleLock && typeof raw.styleLock === "object" ? raw.styleLock : null;
  const vLockRaw = raw.voiceLock && typeof raw.voiceLock === "object" ? raw.voiceLock : null;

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
    },
    thumbnail: {
      title: String(thumbRaw.title || raw.title || fallbackTitle).trim(),
      subtitle: String(thumbRaw.subtitle || "").trim(),
      accent: String(thumbRaw.accent || "#ef4444").trim(),
      badge: String(thumbRaw.badge || "DEMO").trim(),
      bgSceneId: thumbRaw.bgSceneId ? String(thumbRaw.bgSceneId).trim() : "",
      bgImage: thumbRaw.bgImage ? String(thumbRaw.bgImage).trim() : "",
    },
    scenes,
  };
  if (styleRaw) {
    normalizedOut.styleLock = {
      theme: String(styleRaw.theme || "dark-studio").trim(),
      visualFamily: String(styleRaw.visualFamily || "cinema-hardware").trim(),
      allowedVisualTypes: Array.isArray(styleRaw.allowedVisualTypes)
        ? styleRaw.allowedVisualTypes.map((x) => String(x || "").trim()).filter(Boolean)
        : ["parallax-art", "app-stage", "broll-sequence"],
      accent: String(styleRaw.accent || "#ef4444").trim(),
      secondaryAccent: String(styleRaw.secondaryAccent || "#38bdf8").trim(),
      artStylePrompt: String(styleRaw.artStylePrompt || "").trim(),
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
        const hasVideo = fs.existsSync(videoPath);
        return {
          revision: rev,
          revNum,
          dir,
          hasVideo,
          videoSizeBytes: hasVideo ? fs.statSync(videoPath).size : 0,
          hasThumbnail: fs.existsSync(path.join(dir, "thumbnail.png")),
          hasContactSheet: fs.existsSync(path.join(dir, "contact-sheet.png")),
          hasCaptions: fs.existsSync(path.join(dir, "captions.srt")),
          hasChapters: fs.existsSync(path.join(dir, "chapters.txt")),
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
    const latestBuild = builds[0] || null;
    return {
      ...meta,
      id: p.id,
      dir: p.dir,
      metaPath: p.metaPath,
      inputPath: p.inputPath,
      storyboardPath: p.storyboardPath,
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

  function createProject({ id, title, topic = "", ramble = "", format = "16:9", voiceId = "", voiceMode = "kokoro", tags = [], blogDocId = "" } = {}) {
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

    const initialStoryboard = normalizeStoryboard(
      {
        version: 1,
        title: cleanTitle,
        format: meta.format,
        fps: 30,
        voice: {
          mode: useMode,
          voiceId: String(voiceId || (useMode === "cloned" ? "" : "am_michael")).trim(),
          speed: 1.0,
          emotion: "neutral",
        },
        music: { track: null, volumeDb: -24 },
        captions: { burnIn: false, style: "bottom" },
        thumbnail: { title: cleanTitle, subtitle: "Pocket Cloud", accent: "#ef4444", badge: "DEMO" },
        scenes: [
          {
            id: "intro",
            chapter: "Intro",
            narration: `Welcome! Today we are exploring ${cleanTitle}.`,
            pauseAfterSec: 0.4,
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

  function saveAsset(projectId, filename, buffer) {
    const p = projectPaths(projectId);
    if (!fs.existsSync(p.metaPath)) throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
    ensureDir(p.assetsDir);
    const safeName = path.basename(String(filename || "asset.bin")).replace(/[^a-zA-Z0-9._-]+/g, "-");
    const target = path.join(p.assetsDir, safeName);
    fs.writeFileSync(target, buffer);
    return { name: safeName, path: target, sizeBytes: buffer.length };
  }

  function addFeedback(projectId, { timestampSec = 0, sceneId = "", sceneOffsetSec = 0, text = "" } = {}) {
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
      status: "open",
      appliedInBuild: null,
      createdAt: new Date().toISOString(),
    };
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
    rerollSceneSeed,
    listAssets,
    saveAsset,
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
  ALLOWED_TRANSITIONS,
  slugifyId,
  sanitizeId,
  normalizeStoryboard,
  createProjectStore,
};
