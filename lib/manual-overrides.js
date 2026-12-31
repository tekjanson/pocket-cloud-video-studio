"use strict";

const ANIMATION_OVERRIDES_VERSION = 1;

const ALLOWED_MEDIA = new Set(["ground", "air", "water"]);
const ALLOWED_EASES = new Set(["linear", "easeInOut", "easeOutCubic", "step", "overshoot"]);
const ALLOWED_CAMERA_MODES = new Set(["merge", "replace"]);
const ALLOWED_GAZE_MODES = new Set(["auto", "actor", "point"]);
const ALLOWED_EXPRESSION_STATES = new Set([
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

function isPlainObject(v) {
  return Boolean(v && typeof v === "object" && !Array.isArray(v));
}

function clampNum(v, min, max) {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  if (n < min) return min;
  if (n > max) return max;
  return Number(n.toFixed(4));
}

function optBool(v) {
  if (v === undefined || v === null) return undefined;
  if (typeof v === "boolean") return v;
  if (v === "true" || v === 1) return true;
  if (v === "false" || v === 0) return false;
  return undefined;
}

function optStr(v, maxLen = 120) {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (!s) return undefined;
  return s.slice(0, maxLen);
}

function cleanRgbArray(v) {
  if (!Array.isArray(v) || v.length < 3) return undefined;
  const r = clampNum(v[0], 0, 1);
  const g = clampNum(v[1], 0, 1);
  const b = clampNum(v[2], 0, 1);
  if (r === undefined || g === undefined || b === undefined) return undefined;
  return [r, g, b];
}

function cleanNumMap(raw, min, max) {
  if (!isPlainObject(raw)) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = optStr(k, 80);
    if (!key) continue;
    const n = clampNum(v, min, max);
    if (n !== undefined) out[key] = n;
  }
  return Object.keys(out).length ? out : undefined;
}

function cleanObj(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    if (isPlainObject(v) && Object.keys(v).length === 0) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out;
}

function normalizeCadence(raw) {
  if (!isPlainObject(raw)) return undefined;
  const hitStops = Array.isArray(raw.hitStops)
    ? raw.hitStops
        .map((hs) => {
          if (!isPlainObject(hs)) return null;
          const atSec = clampNum(hs.atSec, 0, 600);
          const durSec = clampNum(hs.durSec !== undefined ? hs.durSec : 0.1, 0.02, 2);
          if (atSec === undefined || durSec === undefined) return null;
          return { atSec, durSec };
        })
        .filter(Boolean)
        .sort((a, b) => a.atSec - b.atSec)
    : undefined;

  const out = cleanObj({
    fps: clampNum(raw.fps, 6, 30),
    timeScale: clampNum(raw.timeScale, 0.25, 3),
    phaseOffsetSec: clampNum(raw.phaseOffsetSec, -10, 10),
    hitStops,
  });
  return Object.keys(out).length ? out : undefined;
}

function normalizeCamera(raw) {
  if (!isPlainObject(raw)) return undefined;
  const modeRaw = optStr(raw.mode, 16);
  const mode = modeRaw && ALLOWED_CAMERA_MODES.has(modeRaw) ? modeRaw : undefined;
  const shots = Array.isArray(raw.shots)
    ? raw.shots
        .map((sh, idx) => {
          if (!isPlainObject(sh)) return null;
          const atSec = clampNum(sh.atSec, 0, 600);
          const scale = clampNum(sh.scale, 0.4, 3.5);
          const x = clampNum(sh.x, -1200, 1200);
          const y = clampNum(sh.y, -1200, 1200);
          const originX = clampNum(sh.originX, 0, 100);
          const originY = clampNum(sh.originY, 0, 100);
          const panX = clampNum(sh.panX, -1200, 1200);
          const panY = clampNum(sh.panY, -1200, 1200);
          const panScale = clampNum(sh.panScale, -2, 2);
          const subjectFillPct = clampNum(sh.subjectFillPct, 5, 100);
          const id = optStr(sh.id, 64) || `shot-${idx + 1}`;
          const item = cleanObj({
            id,
            atSec,
            scale,
            x,
            y,
            originX,
            originY,
            panX,
            panY,
            panScale,
            subjectFillPct,
          });
          return Object.keys(item).length > 1 ? item : null;
        })
        .filter(Boolean)
        .sort((a, b) => (a.atSec || 0) - (b.atSec || 0))
    : undefined;

  const out = cleanObj({
    mode,
    scaleMult: clampNum(raw.scaleMult, 0.5, 2.5),
    offsetX: clampNum(raw.offsetX, -600, 600),
    offsetY: clampNum(raw.offsetY, -600, 600),
    shots,
  });
  return Object.keys(out).length ? out : undefined;
}

function normalizeCraft(raw) {
  if (!isPlainObject(raw)) return undefined;
  const out = cleanObj({
    boilStrength: clampNum(raw.boilStrength, 0, 2),
    boilFps: clampNum(raw.boilFps, 1, 30),
    paperRimStrength: clampNum(raw.paperRimStrength, 0, 2),
    paperRimColor: cleanRgbArray(raw.paperRimColor),
  });
  return Object.keys(out).length ? out : undefined;
}

function normalizeBlending(raw) {
  if (!isPlainObject(raw)) return undefined;
  const out = cleanObj({
    liftBlacks: clampNum(raw.liftBlacks, 0, 0.5),
    hazeAmount: clampNum(raw.hazeAmount, 0, 1),
    satMult: clampNum(raw.satMult, 0, 2.5),
    socketFadeStrength: clampNum(raw.socketFadeStrength, 0, 1.5),
    socketFadeRadius: clampNum(raw.socketFadeRadius, 0.02, 0.8),
    edgeSoften: clampNum(raw.edgeSoften, 0, 1),
  });
  return Object.keys(out).length ? out : undefined;
}

function normalizeTiming(raw) {
  if (!isPlainObject(raw)) return undefined;
  const out = cleanObj({
    timeScale: clampNum(raw.timeScale, 0.25, 3),
    phaseOffsetSec: clampNum(raw.phaseOffsetSec, -10, 10),
    overshootRatio: clampNum(raw.overshootRatio, 0.02, 0.45),
    overshootCycles: clampNum(raw.overshootCycles, 0.5, 3.5),
  });
  return Object.keys(out).length ? out : undefined;
}

function normalizePhysics(raw) {
  if (!isPlainObject(raw)) return undefined;
  const medRaw = optStr(raw.medium, 16);
  const medium = medRaw && ALLOWED_MEDIA.has(medRaw.toLowerCase()) ? medRaw.toLowerCase() : undefined;
  const out = cleanObj({
    maxSquash: clampNum(raw.maxSquash, 0.02, 0.35),
    bodyScaleX: clampNum(raw.bodyScaleX, 0.75, 1.3),
    bodyScaleY: clampNum(raw.bodyScaleY, 0.75, 1.3),
    pitchGain: clampNum(raw.pitchGain, 0, 2.5),
    pitchOffsetDeg: clampNum(raw.pitchOffsetDeg, -45, 45),
    bobGain: clampNum(raw.bobGain, 0, 2.5),
    bobOffsetPx: clampNum(raw.bobOffsetPx, -80, 80),
    spineFlexGain: clampNum(raw.spineFlexGain, 0, 2.5),
    medium,
    enforcePhysicalPosture: optBool(raw.enforcePhysicalPosture),
    flapHz: clampNum(raw.flapHz, 1, 30),
    landingBounceGain: clampNum(raw.landingBounceGain, 0, 2.5),
  });
  return Object.keys(out).length ? out : undefined;
}

function normalizeGait(raw) {
  if (!isPlainObject(raw)) return undefined;
  let legBendDirs;
  if (isPlainObject(raw.legBendDirs)) {
    const map = {};
    for (const [k, v] of Object.entries(raw.legBendDirs)) {
      const key = optStr(k, 80);
      if (!key) continue;
      const n = Number(v);
      if (n === 1 || n === -1) map[key] = n;
    }
    if (Object.keys(map).length) legBendDirs = map;
  }
  const out = cleanObj({
    stridePx: clampNum(raw.stridePx, 20, 260),
    liftPx: clampNum(raw.liftPx, 2, 120),
    duty: clampNum(raw.duty, 0.35, 0.82),
    gaitSpeedMult: clampNum(raw.gaitSpeedMult, 0.25, 3),
    footPlantBiasY: clampNum(raw.footPlantBiasY, -40, 40),
    minBendDeg: clampNum(raw.minBendDeg, 4, 45),
    legBendDirs,
  });
  return Object.keys(out).length ? out : undefined;
}

function normalizeLife(raw) {
  if (!isPlainObject(raw)) return undefined;
  let layerBoneOffsetsDeg;
  if (isPlainObject(raw.layerBoneOffsetsDeg)) {
    const lMap = {};
    for (const [layerId, bRaw] of Object.entries(raw.layerBoneOffsetsDeg)) {
      const lid = optStr(layerId, 80);
      if (!lid) continue;
      const cleaned = cleanNumMap(bRaw, -120, 120);
      if (cleaned) lMap[lid] = cleaned;
    }
    if (Object.keys(lMap).length) layerBoneOffsetsDeg = lMap;
  }
  const out = cleanObj({
    temperament: optStr(raw.temperament, 48),
    ampScale: clampNum(raw.ampScale, 0, 3),
    boneOffsetsDeg: cleanNumMap(raw.boneOffsetsDeg, -120, 120),
    layerBoneOffsetsDeg,
    springLagSec: clampNum(raw.springLagSec, 0.005, 0.4),
    springAmpDeg: clampNum(raw.springAmpDeg, 0, 60),
  });
  return Object.keys(out).length ? out : undefined;
}

function normalizeExpression(raw) {
  if (!isPlainObject(raw)) return undefined;
  let gazeTarget;
  if (isPlainObject(raw.gazeTarget)) {
    const gModeRaw = optStr(raw.gazeTarget.mode, 16);
    const mode = gModeRaw && ALLOWED_GAZE_MODES.has(gModeRaw.toLowerCase()) ? gModeRaw.toLowerCase() : undefined;
    const gt = cleanObj({
      mode,
      targetId: optStr(raw.gazeTarget.targetId, 80),
      x: clampNum(raw.gazeTarget.x, -500, 500),
      y: clampNum(raw.gazeTarget.y, -500, 500),
    });
    if (Object.keys(gt).length) gazeTarget = gt;
  }
  const clips = Array.isArray(raw.clips)
    ? raw.clips
        .map((c) => {
          if (!isPlainObject(c)) return null;
          const startSec = clampNum(c.startSec, 0, 600);
          const endSec = clampNum(c.endSec, 0, 600);
          const stateRaw = optStr(c.state, 32);
          const state = stateRaw ? stateRaw.toLowerCase() : undefined;
          if (startSec === undefined || endSec === undefined || !state) return null;
          if (!ALLOWED_EXPRESSION_STATES.has(state)) return null;
          return cleanObj({
            startSec,
            endSec: Math.max(startSec, endSec),
            state,
            intensity: clampNum(c.intensity, 0, 1.5),
            gazeX: clampNum(c.gazeX, -60, 60),
            gazeY: clampNum(c.gazeY, -60, 60),
          });
        })
        .filter(Boolean)
        .sort((a, b) => a.startSec - b.startSec)
    : undefined;

  const out = cleanObj({
    paintedEyes: optBool(raw.paintedEyes),
    eyeRadiusPx: clampNum(raw.eyeRadiusPx, 4, 48),
    eyeSepPx: clampNum(raw.eyeSepPx, 8, 120),
    offsetU: clampNum(raw.offsetU, -0.5, 0.5),
    offsetV: clampNum(raw.offsetV, -0.5, 0.5),
    showMouth: optBool(raw.showMouth),
    jawDropMouth: optBool(raw.jawDropMouth),
    showCheeks: optBool(raw.showCheeks),
    celebrateSparkles: optBool(raw.celebrateSparkles),
    gazeTarget,
    clips,
  });
  return Object.keys(out).length ? out : undefined;
}

function normalizeKeyframes(raw) {
  if (!Array.isArray(raw)) return undefined;
  const list = raw
    .map((kf) => {
      if (!isPlainObject(kf)) return null;
      const atSec = clampNum(kf.atSec, 0, 600);
      if (atSec === undefined) return null;
      let flipX;
      if (kf.flipX !== undefined && kf.flipX !== null && kf.flipX !== "") {
        flipX = Number(kf.flipX) < 0 ? -1 : 1;
      }
      const easeRaw = optStr(kf.ease, 24);
      const ease = easeRaw && ALLOWED_EASES.has(easeRaw) ? easeRaw : undefined;
      const boneOffsetsDeg = cleanNumMap(kf.boneOffsetsDeg, -120, 120);
      const entry = cleanObj({
        atSec,
        x: clampNum(kf.x, -0.5, 1.5),
        z: clampNum(kf.z, 0, 1),
        hop: clampNum(kf.hop, -200, 800),
        crouch01: clampNum(kf.crouch01, 0, 1),
        flipX,
        scaleMult: clampNum(kf.scaleMult, 0.2, 3),
        rotDeg: clampNum(kf.rotDeg, -180, 180),
        ease,
        boneOffsetsDeg,
      });
      return Object.keys(entry).length > 1 ? entry : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.atSec - b.atSec);
  return list.length ? list : undefined;
}

function normalizeActorOverrides(raw) {
  if (!isPlainObject(raw)) return undefined;
  const out = cleanObj({
    family: optStr(raw.family, 48),
    timing: normalizeTiming(raw.timing),
    physics: normalizePhysics(raw.physics),
    gait: normalizeGait(raw.gait),
    life: normalizeLife(raw.life),
    craft: normalizeCraft(raw.craft),
    blending: normalizeBlending(raw.blending),
    expression: normalizeExpression(raw.expression),
    keyframes: normalizeKeyframes(raw.keyframes),
  });
  return Object.keys(out).length ? out : undefined;
}

function normalizeSceneOverrides(raw) {
  if (!isPlainObject(raw)) return undefined;
  let actors;
  if (isPlainObject(raw.actors)) {
    const map = {};
    for (const [actorId, aRaw] of Object.entries(raw.actors)) {
      const aid = optStr(actorId, 80);
      if (!aid) continue;
      const norm = normalizeActorOverrides(aRaw);
      if (norm) map[aid] = norm;
    }
    if (Object.keys(map).length) actors = map;
  }
  const out = cleanObj({
    cadence: normalizeCadence(raw.cadence),
    camera: normalizeCamera(raw.camera),
    craft: normalizeCraft(raw.craft),
    blending: normalizeBlending(raw.blending),
    actors,
  });
  return Object.keys(out).length ? out : undefined;
}

function normalizeAnimationOverrides(raw = {}) {
  const src = isPlainObject(raw) ? raw : {};
  const defSrc = isPlainObject(src.projectDefaults) ? src.projectDefaults : {};
  const projectDefaults = cleanObj({
    cadence: normalizeCadence(defSrc.cadence),
    craft: normalizeCraft(defSrc.craft),
    blending: normalizeBlending(defSrc.blending),
  });
  const scenes = {};
  if (isPlainObject(src.scenes)) {
    for (const [sceneId, sRaw] of Object.entries(src.scenes)) {
      const sid = optStr(sceneId, 80);
      if (!sid) continue;
      const norm = normalizeSceneOverrides(sRaw);
      if (norm) scenes[sid] = norm;
    }
  }
  const updatedAt = optStr(src.updatedAt, 64) || new Date().toISOString();
  return {
    version: ANIMATION_OVERRIDES_VERSION,
    updatedAt,
    projectDefaults,
    scenes,
  };
}

function hasEffectiveOverrides(sceneOverrides) {
  if (!isPlainObject(sceneOverrides)) return false;
  for (const key of ["cadence", "camera", "craft", "blending", "actors"]) {
    const val = sceneOverrides[key];
    if (isPlainObject(val) && Object.keys(val).length > 0) return true;
  }
  return false;
}

function mergeSection(base, override) {
  const hasBase = isPlainObject(base) && Object.keys(base).length > 0;
  const hasOv = isPlainObject(override) && Object.keys(override).length > 0;
  if (!hasBase && !hasOv) return undefined;
  return { ...(hasBase ? base : {}), ...(hasOv ? override : {}) };
}

function resolveEffectiveSceneOverrides(overrides, sceneId) {
  if (!isPlainObject(overrides)) return null;
  const sid = optStr(sceneId, 80) || "";
  const norm = normalizeAnimationOverrides(overrides);
  const def = norm.projectDefaults || {};
  const sc = (sid && norm.scenes && norm.scenes[sid]) || {};
  const merged = cleanObj({
    cadence: mergeSection(def.cadence, sc.cadence),
    camera: sc.camera ? { ...sc.camera } : undefined,
    craft: mergeSection(def.craft, sc.craft),
    blending: mergeSection(def.blending, sc.blending),
    actors: sc.actors ? { ...sc.actors } : undefined,
  });
  if (!hasEffectiveOverrides(merged)) return null;
  return {
    version: ANIMATION_OVERRIDES_VERSION,
    sceneId: sid,
    ...merged,
  };
}

function flattenChanges(prefix, beforeVal, afterVal, out) {
  if (beforeVal === afterVal) return;
  if (isPlainObject(afterVal)) {
    const bObj = isPlainObject(beforeVal) ? beforeVal : {};
    for (const [k, v] of Object.entries(afterVal)) {
      if (v === undefined) continue;
      flattenChanges(prefix ? `${prefix}.${k}` : k, bObj[k], v, out);
    }
    return;
  }
  if (Array.isArray(afterVal)) {
    const bJson = JSON.stringify(beforeVal !== undefined ? beforeVal : null);
    const aJson = JSON.stringify(afterVal);
    if (bJson !== aJson) {
      out.push({
        path: prefix,
        before: beforeVal !== undefined ? beforeVal : null,
        after: afterVal,
        delta: null,
      });
    }
    return;
  }
  if (typeof afterVal === "number" && typeof beforeVal === "number" && Number.isFinite(beforeVal)) {
    if (Math.abs(afterVal - beforeVal) > 1e-6) {
      out.push({
        path: prefix,
        before: beforeVal,
        after: afterVal,
        delta: Number((afterVal - beforeVal).toFixed(4)),
      });
    }
    return;
  }
  if (beforeVal !== afterVal) {
    out.push({
      path: prefix,
      before: beforeVal !== undefined ? beforeVal : null,
      after: afterVal,
      delta: null,
    });
  }
}

function diffOverrideSession({
  beforeSnapshot = null,
  afterOverrides = null,
  projectMeta = null,
  sceneId = "",
  reasonTags = [],
  scoresBefore = null,
  scoresAfter = null,
} = {}) {
  const changes = [];
  const before = isPlainObject(beforeSnapshot) ? beforeSnapshot : {};
  const after = isPlainObject(afterOverrides) ? afterOverrides : {};
  flattenChanges("", before, after, changes);
  const cleanTags = Array.isArray(reasonTags)
    ? reasonTags.map((t) => optStr(t, 48)).filter(Boolean)
    : [];
  return {
    version: ANIMATION_OVERRIDES_VERSION,
    timestamp: new Date().toISOString(),
    projectId: projectMeta && projectMeta.id ? String(projectMeta.id) : "",
    sceneId: String(sceneId || ""),
    reasonTags: cleanTags,
    changeCount: changes.length,
    changes,
    scoresBefore: isPlainObject(scoresBefore) ? { ...scoresBefore } : null,
    scoresAfter: isPlainObject(scoresAfter) ? { ...scoresAfter } : null,
  };
}

module.exports = {
  ANIMATION_OVERRIDES_VERSION,
  ALLOWED_MEDIA,
  ALLOWED_EASES,
  ALLOWED_EXPRESSION_STATES,
  normalizeAnimationOverrides,
  normalizeSceneOverrides,
  normalizeActorOverrides,
  hasEffectiveOverrides,
  resolveEffectiveSceneOverrides,
  diffOverrideSession,
};
