"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const SCHEMA_VERSION = 2;
const DEFAULT_BUNDLED_DIR = path.join(__dirname, "..", "assets", "motion-clips");
const DEFAULT_PUBLIC_BUNDLED_DIR = path.join(__dirname, "..", "public", "assets", "motion-clips");
const DEFAULT_USER_DIR = path.join(os.homedir(), ".cluster", "data", "video-studio", "motion-clips");

/**
 * Canonical bone schemas per creature/character family.
 * Angle convention (side view facing RIGHT +X, Y down):
 *   - `upperDeg`: angle of upper segment measured relative to straight DOWN (+Y)
 *                 (positive = swings FORWARD toward +X / right; negative = swings BACKWARD toward -X / left).
 *   - `lowerDeg`: hinge angle of lower segment measured RELATIVE to upper segment
 *                 (0 = straight continuation of upper segment;
 *                  for human/mech knees (`bendDir: -1`): knee bends backward so lower leg swings negative;
 *                  for elbows (`bendDir: -1`): elbow bends forward so forearm swings positive — sign preserved by clip).
 *                 All angles are smoothly interpolated in degrees and mapped directly to StageKit layer bones.
 *   - `torso.pitchDeg`: forward lean in degrees (positive = leans forward toward +X).
 *   - `torso.bobNorm`: vertical CoM displacement relative to standing rest, normalized by body height (positive = DOWN, negative = UP).
 */
const FAMILY_BONE_SCHEMAS = Object.freeze({
  hero_humanoid_25d: Object.freeze({
    family: "hero_humanoid_25d",
    bones: ["near-leg", "far-leg", "near-arm", "far-arm"],
    contactBones: ["near-leg", "far-leg"],
    secondaryBones: ["scarf"],
  }),
  mech: Object.freeze({
    family: "mech",
    bones: ["near-leg", "far-leg", "near-arm", "far-arm"],
    contactBones: ["near-leg", "far-leg"],
    secondaryBones: ["scarf"],
  }),
  hexapod: Object.freeze({
    family: "hexapod",
    bones: [
      "near-leg-front", "near-leg-mid", "near-leg-hind",
      "far-leg-front", "far-leg-mid", "far-leg-hind",
    ],
    contactBones: [
      "near-leg-front", "near-leg-mid", "near-leg-hind",
      "far-leg-front", "far-leg-mid", "far-leg-hind",
    ],
    secondaryBones: [],
  }),
  quadruped: Object.freeze({
    family: "quadruped",
    bones: ["near-front-leg", "near-hind-leg", "far-front-leg", "far-hind-leg"],
    contactBones: ["near-front-leg", "near-hind-leg", "far-front-leg", "far-hind-leg"],
    secondaryBones: ["tail"],
  }),
  raptor: Object.freeze({
    family: "raptor",
    bones: ["near-wing", "far-wing", "near-talon", "far-talon"],
    contactBones: ["near-talon", "far-talon"],
    secondaryBones: ["tail-fan"],
  }),
  hopper: Object.freeze({
    family: "hopper",
    bones: ["near-front-arm", "far-front-arm", "near-hind-leg", "far-hind-leg"],
    contactBones: ["near-front-arm", "far-front-arm", "near-hind-leg", "far-hind-leg"],
    secondaryBones: ["tongue"],
  }),
});

function _clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function _lerp(a, b, t) {
  return a + (b - a) * t;
}

function _round(v, d = 2) {
  const f = Math.pow(10, d);
  return Math.round((Number(v) || 0) * f) / f;
}

function _sanitizeClipId(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function _interpArray(arr, fIdx, loop) {
  if (!Array.isArray(arr) || arr.length === 0) return 0;
  if (arr.length === 1) return Number(arr[0]) || 0;
  const n = arr.length;
  let i0 = Math.floor(fIdx);
  const frac = fIdx - i0;
  let i1;
  if (loop) {
    i0 = ((i0 % n) + n) % n;
    i1 = (i0 + 1) % n;
  } else {
    i0 = _clamp(i0, 0, n - 1);
    i1 = _clamp(i0 + 1, 0, n - 1);
  }
  const a = Number(arr[i0]) || 0;
  const b = Number(arr[i1]) || 0;
  return _lerp(a, b, frac);
}

function _interpBool(arr, fIdx, loop) {
  if (!Array.isArray(arr) || arr.length === 0) return false;
  const n = arr.length;
  let idx = Math.round(fIdx);
  if (loop) idx = ((idx % n) + n) % n;
  else idx = _clamp(idx, 0, n - 1);
  return Boolean(arr[idx]);
}

function makeArraySeamless(arr, blendFrac = 0.14) {
  if (!Array.isArray(arr) || arr.length < 6) return Array.isArray(arr) ? arr.slice() : [];
  const out = arr.map((v) => Number(v) || 0);
  const n = out.length;
  const k = Math.max(2, Math.min(Math.floor(n * blendFrac), Math.floor(n / 3)));
  const startVal = out[0];
  const endVal = out[n - 1];
  const delta = startVal - endVal;
  for (let i = 0; i < k; i++) {
    const u = i / Math.max(1, k - 1);
    const w = u * u * (3 - 2 * u); // smoothstep 0..1
    const idx = n - k + i;
    out[idx] = out[idx] + delta * w;
  }
  // Ensure strict endpoint match
  out[n - 1] = out[0];
  return out.map((v) => _round(v, 3));
}

function makeLoopSeamless(clip, blendFrac = 0.14) {
  if (!clip || typeof clip !== "object") return clip;
  const copy = JSON.parse(JSON.stringify(clip));
  copy.loop = true;
  if (copy.torso && typeof copy.torso === "object") {
    for (const k of ["pitchDeg", "bobNorm", "squashX", "squashY", "headCounterPitchDeg", "spineArchDeg", "xShiftNorm"]) {
      if (Array.isArray(copy.torso[k]) && copy.torso[k].length >= 6) {
        copy.torso[k] = makeArraySeamless(copy.torso[k], blendFrac);
      }
    }
  }
  if (copy.bones && typeof copy.bones === "object") {
    for (const bone of Object.values(copy.bones)) {
      if (!bone || typeof bone !== "object") continue;
      if (Array.isArray(bone.upperDeg) && bone.upperDeg.length >= 6) {
        bone.upperDeg = makeArraySeamless(bone.upperDeg, blendFrac);
      }
      if (Array.isArray(bone.lowerDeg) && bone.lowerDeg.length >= 6) {
        bone.lowerDeg = makeArraySeamless(bone.lowerDeg, blendFrac);
      }
      if (Array.isArray(bone.footYNorm) && bone.footYNorm.length >= 6) {
        bone.footYNorm = makeArraySeamless(bone.footYNorm, blendFrac);
      }
      if (Array.isArray(bone.footXNorm) && bone.footXNorm.length >= 6) {
        bone.footXNorm = makeArraySeamless(bone.footXNorm, blendFrac);
      }
    }
  }
  if (copy.contacts && typeof copy.contacts === "object") {
    for (const [k, arr] of Object.entries(copy.contacts)) {
      if (Array.isArray(arr) && arr.length >= 2) {
        copy.contacts[k] = arr.map(Boolean);
        copy.contacts[k][copy.contacts[k].length - 1] = copy.contacts[k][0];
      }
    }
  }
  return copy;
}

function deriveSummaryFromClip(clip) {
  const c = clip || {};
  const torso = c.torso || {};
  const bob = Array.isArray(torso.bobNorm) ? torso.bobNorm : [];
  const pitch = Array.isArray(torso.pitchDeg) ? torso.pitchDeg : [];
  const sqX = Array.isArray(torso.squashX) ? torso.squashX : [];
  const bobAmpNorm = bob.length ? (Math.max(...bob) - Math.min(...bob)) * 0.5 : 0;
  const pitchAmpDeg = pitch.length ? (Math.max(...pitch) - Math.min(...pitch)) * 0.5 : 0;
  const squashAmp = sqX.length ? (Math.max(...sqX) - Math.min(...sqX)) * 0.5 : 0;

  let contactSum = 0;
  let contactCount = 0;
  if (c.contacts && typeof c.contacts === "object") {
    for (const arr of Object.values(c.contacts)) {
      if (!Array.isArray(arr) || !arr.length) continue;
      for (const b of arr) {
        contactSum += b ? 1 : 0;
        contactCount++;
      }
    }
  }
  const dutyRatio = contactCount > 0 ? contactSum / contactCount : Number(c.dutyRatio) || 0.5;

  const boneRanges = {};
  if (c.bones && typeof c.bones === "object") {
    for (const [id, b] of Object.entries(c.bones)) {
      const u = Array.isArray(b && b.upperDeg) ? b.upperDeg : [];
      const l = Array.isArray(b && b.lowerDeg) ? b.lowerDeg : [];
      boneRanges[id] = {
        upperRangeDeg: u.length ? _round(Math.max(...u) - Math.min(...u), 1) : 0,
        lowerRangeDeg: l.length ? _round(Math.max(...l) - Math.min(...l), 1) : 0,
      };
    }
  }

  return {
    bobAmpNorm: _round(bobAmpNorm, 4),
    pitchAmpDeg: _round(pitchAmpDeg, 2),
    squashAmp: _round(squashAmp, 4),
    dutyRatio: _round(dutyRatio, 3),
    cycleHz: _round(Number(c.cycleHz) || 0, 3),
    durationSec: _round(Number(c.durationSec) || 0, 3),
    boneRanges,
  };
}

function validateMotionClip(clip) {
  const errors = [];
  const warnings = [];
  if (!clip || typeof clip !== "object") {
    return { valid: false, errors: ["Clip must be an object"], warnings };
  }
  if (Number(clip.schemaVersion) !== SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${SCHEMA_VERSION} (got ${clip.schemaVersion})`);
  }
  if (!clip.clipId || typeof clip.clipId !== "string") {
    errors.push("clipId is required");
  }
  const fps = Number(clip.fps);
  if (!Number.isFinite(fps) || fps < 1 || fps > 120) {
    errors.push(`fps must be between 1 and 120 (got ${clip.fps})`);
  }
  const durationSec = Number(clip.durationSec);
  if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 60) {
    errors.push(`durationSec must be between 0 and 60 (got ${clip.durationSec})`);
  }
  const fam = String(clip.family || "");
  if (!FAMILY_BONE_SCHEMAS[fam]) {
    warnings.push(`Unknown family '${fam}'; expected one of ${Object.keys(FAMILY_BONE_SCHEMAS).join(", ")}`);
  }
  if (!clip.bones || typeof clip.bones !== "object" || Object.keys(clip.bones).length === 0) {
    errors.push("bones object must contain at least one bone track");
  } else {
    let expectedLen = null;
    for (const [id, b] of Object.entries(clip.bones)) {
      if (!b || !Array.isArray(b.upperDeg) || !Array.isArray(b.lowerDeg)) {
        errors.push(`bone '${id}' requires upperDeg[] and lowerDeg[] arrays`);
        continue;
      }
      if (b.upperDeg.length < 2 || b.lowerDeg.length < 2) {
        errors.push(`bone '${id}' tracks must have at least 2 samples`);
        continue;
      }
      if (b.upperDeg.length !== b.lowerDeg.length) {
        errors.push(`bone '${id}' upperDeg (${b.upperDeg.length}) and lowerDeg (${b.lowerDeg.length}) lengths differ`);
      }
      if (expectedLen === null) expectedLen = b.upperDeg.length;
      else if (b.upperDeg.length !== expectedLen) {
        warnings.push(`bone '${id}' length (${b.upperDeg.length}) differs from first bone (${expectedLen})`);
      }
      for (const v of b.upperDeg) {
        if (!Number.isFinite(Number(v))) { errors.push(`bone '${id}' has non-finite upperDeg`); break; }
      }
      for (const v of b.lowerDeg) {
        if (!Number.isFinite(Number(v))) { errors.push(`bone '${id}' has non-finite lowerDeg`); break; }
      }
    }
  }
  if (!clip.torso || typeof clip.torso !== "object") {
    errors.push("torso track object is required");
  } else {
    if (!Array.isArray(clip.torso.pitchDeg) || clip.torso.pitchDeg.length < 2) {
      warnings.push("torso.pitchDeg has fewer than 2 samples");
    }
    if (!Array.isArray(clip.torso.bobNorm) || clip.torso.bobNorm.length < 2) {
      warnings.push("torso.bobNorm has fewer than 2 samples");
    }
  }
  return { valid: errors.length === 0, errors, warnings };
}

function normalizeMotionClip(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const clipId = _sanitizeClipId(src.clipId || src.id || src.label || "untitled-clip");
  const fps = _clamp(Number(src.fps) || 30, 1, 120);
  const firstBone = src.bones && Object.values(src.bones)[0];
  const sampleCount = (firstBone && Array.isArray(firstBone.upperDeg) && firstBone.upperDeg.length) || 30;
  const durationSec = Number(src.durationSec) > 0
    ? Number(src.durationSec)
    : Math.max(0.1, (sampleCount - 1) / fps);
  const now = new Date().toISOString();

  const clip = {
    schemaVersion: SCHEMA_VERSION,
    clipId,
    label: String(src.label || clipId),
    family: String(src.family || "hero_humanoid_25d"),
    action: String(src.action || "locomotion"),
    source: String(src.source || "procedural-biomech"),
    sourceRefId: src.sourceRefId ? String(src.sourceRefId) : null,
    sourceUrl: src.sourceUrl ? String(src.sourceUrl) : null,
    license: String(src.license || "Pocket Cloud internal"),
    coordinateFrame: String(src.coordinateFrame || "side-view-right"),
    fps: _round(fps, 2),
    durationSec: _round(durationSec, 4),
    cycleHz: _round(Number(src.cycleHz) > 0 ? Number(src.cycleHz) : 1 / Math.max(0.1, durationSec), 3),
    loop: src.loop !== false,
    dutyRatio: _round(_clamp(Number(src.dutyRatio) || 0.5, 0, 1), 3),
    stridePxNorm: _round(Math.max(0, Number(src.stridePxNorm) || 0), 3),
    rootHeightFrac: _round(_clamp(Number(src.rootHeightFrac) || 0.48, 0.1, 0.9), 3),
    bounceMode: String(src.bounceMode || "default"),
    airborne: Boolean(src.airborne),
    torso: {
      pitchDeg: Array.isArray(src.torso && src.torso.pitchDeg) ? src.torso.pitchDeg.map((v) => _round(v, 2)) : [0, 0],
      bobNorm: Array.isArray(src.torso && src.torso.bobNorm) ? src.torso.bobNorm.map((v) => _round(v, 4)) : [0, 0],
      spineArchDeg: Array.isArray(src.torso && src.torso.spineArchDeg) ? src.torso.spineArchDeg.map((v) => _round(v, 2)) : [0, 0],
      headCounterPitchDeg: Array.isArray(src.torso && src.torso.headCounterPitchDeg) ? src.torso.headCounterPitchDeg.map((v) => _round(v, 2)) : [0, 0],
      squashX: Array.isArray(src.torso && src.torso.squashX) ? src.torso.squashX.map((v) => _round(v, 4)) : [1, 1],
      squashY: Array.isArray(src.torso && src.torso.squashY) ? src.torso.squashY.map((v) => _round(v, 4)) : [1, 1],
      xShiftNorm: Array.isArray(src.torso && src.torso.xShiftNorm) ? src.torso.xShiftNorm.map((v) => _round(v, 4)) : undefined,
    },
    bones: {},
    contacts: {},
    secondary: src.secondary && typeof src.secondary === "object" ? src.secondary : {},
    notes: src.notes ? String(src.notes) : "",
    createdAt: src.createdAt || now,
    updatedAt: now,
  };

  if (src.bones && typeof src.bones === "object") {
    for (const [id, b] of Object.entries(src.bones)) {
      if (!b || typeof b !== "object") continue;
      clip.bones[id] = {
        role: String(b.role || "limb"),
        bendDir: Number(b.bendDir) === 1 ? 1 : -1,
        upperDeg: Array.isArray(b.upperDeg) ? b.upperDeg.map((v) => _round(v, 2)) : [0, 0],
        lowerDeg: Array.isArray(b.lowerDeg) ? b.lowerDeg.map((v) => _round(v, 2)) : [0, 0],
        ...(Array.isArray(b.footXNorm) ? { footXNorm: b.footXNorm.map((v) => _round(v, 4)) } : {}),
        ...(Array.isArray(b.footYNorm) ? { footYNorm: b.footYNorm.map((v) => _round(v, 4)) } : {}),
      };
    }
  }
  if (src.contacts && typeof src.contacts === "object") {
    for (const [id, arr] of Object.entries(src.contacts)) {
      if (Array.isArray(arr)) clip.contacts[id] = arr.map(Boolean);
    }
  }
  if (Array.isArray(src.landmarks2d)) {
    clip.landmarks2d = src.landmarks2d;
  }
  clip.summary = deriveSummaryFromClip(clip);
  return clip;
}

/**
 * Pure, scrub-safe sampler for MotionSkeletonClip v2.
 * Mirrors StageKit.sampleMotionClip so Node scoring & browser rendering match identically.
 */
function sampleMotionClip(clip, tSec, opts = {}) {
  if (!clip || !clip.bones) {
    return { t: 0, phase: 0, torso: { pitchDeg: 0, bobNorm: 0, spineArchDeg: 0, headCounterPitchDeg: 0, squashX: 1, squashY: 1, xShiftNorm: 0 }, bones: {}, contacts: {}, airborne: false };
  }
  const dur = Math.max(0.05, Number(clip.durationSec) || 1);
  const loop = opts.loop !== undefined ? Boolean(opts.loop) : clip.loop !== false;
  const speed = Number.isFinite(Number(opts.speed)) ? Number(opts.speed) : 1;
  const phaseOffset = Number.isFinite(Number(opts.phaseOffsetSec)) ? Number(opts.phaseOffsetSec) : 0;
  let t = (Number(tSec) || 0) * speed + phaseOffset;
  if (loop) {
    t = ((t % dur) + dur) % dur;
  } else {
    t = _clamp(t, 0, dur);
  }
  const u = t / dur;
  const torsoRaw = clip.torso || {};
  const lenTorso = Math.max(
    (torsoRaw.pitchDeg && torsoRaw.pitchDeg.length) || 0,
    (torsoRaw.bobNorm && torsoRaw.bobNorm.length) || 0,
    2
  );
  const fTorso = u * (lenTorso - (loop ? 0 : 1));
  const torso = {
    pitchDeg: _interpArray(torsoRaw.pitchDeg, fTorso, loop),
    bobNorm: _interpArray(torsoRaw.bobNorm, fTorso, loop),
    spineArchDeg: _interpArray(torsoRaw.spineArchDeg, fTorso, loop),
    headCounterPitchDeg: _interpArray(torsoRaw.headCounterPitchDeg, fTorso, loop),
    squashX: Array.isArray(torsoRaw.squashX) && torsoRaw.squashX.length ? _interpArray(torsoRaw.squashX, fTorso, loop) : 1,
    squashY: Array.isArray(torsoRaw.squashY) && torsoRaw.squashY.length ? _interpArray(torsoRaw.squashY, fTorso, loop) : 1,
    xShiftNorm: Array.isArray(torsoRaw.xShiftNorm) && torsoRaw.xShiftNorm.length ? _interpArray(torsoRaw.xShiftNorm, fTorso, loop) : 0,
  };

  const bones = {};
  const contacts = {};
  let anyContact = false;
  for (const [id, b] of Object.entries(clip.bones)) {
    const n = (b.upperDeg && b.upperDeg.length) || 2;
    const fIdx = u * (n - (loop ? 0 : 1));
    bones[id] = {
      role: b.role || "limb",
      bendDir: Number(b.bendDir) === 1 ? 1 : -1,
      upperDeg: _interpArray(b.upperDeg, fIdx, loop),
      lowerDeg: _interpArray(b.lowerDeg, fIdx, loop),
      ...(Array.isArray(b.footXNorm) && b.footXNorm.length ? { footXNorm: _interpArray(b.footXNorm, fIdx, loop) } : {}),
      ...(Array.isArray(b.footYNorm) && b.footYNorm.length ? { footYNorm: _interpArray(b.footYNorm, fIdx, loop) } : {}),
    };
    const cArr = clip.contacts && clip.contacts[id];
    const inContact = Array.isArray(cArr) && cArr.length ? _interpBool(cArr, fIdx, loop) : false;
    contacts[id] = inContact;
    if (inContact) anyContact = true;
  }

  return {
    t: _round(t, 4),
    phase: _round(u, 4),
    torso,
    bones,
    contacts,
    airborne: Boolean(clip.airborne) || (Object.keys(clip.contacts || {}).length > 0 && !anyContact),
  };
}

function getBundledClipsDir() {
  if (fs.existsSync(DEFAULT_BUNDLED_DIR)) return DEFAULT_BUNDLED_DIR;
  return DEFAULT_PUBLIC_BUNDLED_DIR;
}

function getUserClipsDir() {
  return process.env.VIDEO_STUDIO_MOTION_CLIPS_DIR || DEFAULT_USER_DIR;
}

function _readClipsFromDir(dir, origin) {
  const items = [];
  if (!fs.existsSync(dir)) return items;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".motion.json")) continue;
    const full = path.join(dir, f);
    try {
      const raw = JSON.parse(fs.readFileSync(full, "utf8"));
      if (raw && raw.clipId) {
        items.push({
          clipId: raw.clipId,
          label: raw.label || raw.clipId,
          family: raw.family || "hero_humanoid_25d",
          action: raw.action || "locomotion",
          source: raw.source || "unknown",
          sourceRefId: raw.sourceRefId || null,
          durationSec: raw.durationSec,
          cycleHz: raw.cycleHz,
          fps: raw.fps,
          loop: raw.loop !== false,
          dutyRatio: raw.dutyRatio,
          boneIds: Object.keys(raw.bones || {}),
          summary: raw.summary || deriveSummaryFromClip(raw),
          origin,
          filePath: full,
          updatedAt: raw.updatedAt || null,
        });
      }
    } catch (_) {
      // skip corrupt clip
    }
  }
  return items;
}

function listMotionClips(opts = {}) {
  const bundled = _readClipsFromDir(opts.bundledDir || getBundledClipsDir(), "bundled");
  const user = _readClipsFromDir(opts.userDir || getUserClipsDir(), "user");
  const byId = new Map();
  for (const item of bundled) byId.set(item.clipId, item);
  for (const item of user) byId.set(item.clipId, item); // user overrides bundled
  let list = Array.from(byId.values());
  if (opts.family) list = list.filter((c) => c.family === opts.family);
  if (opts.action) list = list.filter((c) => c.action === opts.action);
  list.sort((a, b) => a.family.localeCompare(b.family) || a.clipId.localeCompare(b.clipId));
  return list;
}

function loadMotionClip(clipId, opts = {}) {
  const safe = _sanitizeClipId(clipId);
  if (!safe) return null;
  const userDir = opts.userDir || getUserClipsDir();
  const bundledDir = opts.bundledDir || getBundledClipsDir();
  for (const candidate of [
    path.join(userDir, `${safe}.motion.json`),
    path.join(bundledDir, `${safe}.motion.json`),
  ]) {
    if (fs.existsSync(candidate)) {
      return JSON.parse(fs.readFileSync(candidate, "utf8"));
    }
  }
  return null;
}

function saveMotionClip(clip, opts = {}) {
  const normalized = normalizeMotionClip(clip);
  const check = validateMotionClip(normalized);
  if (!check.valid) {
    throw new Error(`Invalid MotionSkeletonClip v2: ${check.errors.join("; ")}`);
  }
  const targetDir = opts.targetDir || (opts.bundled ? getBundledClipsDir() : getUserClipsDir());
  fs.mkdirSync(targetDir, { recursive: true });
  const filePath = path.join(targetDir, `${normalized.clipId}.motion.json`);
  fs.writeFileSync(filePath, JSON.stringify(normalized, null, 2) + "\n", "utf8");
  return { clip: normalized, filePath, warnings: check.warnings };
}

module.exports = {
  SCHEMA_VERSION,
  FAMILY_BONE_SCHEMAS,
  validateMotionClip,
  normalizeMotionClip,
  sampleMotionClip,
  makeArraySeamless,
  makeLoopSeamless,
  deriveSummaryFromClip,
  getBundledClipsDir,
  getUserClipsDir,
  listMotionClips,
  loadMotionClip,
  saveMotionClip,
};
