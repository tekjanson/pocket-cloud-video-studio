"use strict";

/**
 * Zero-dependency BVH 3D Motion Capture -> 2D Side-View MotionSkeletonClip v2 Importer.
 *
 * Parses standard HIERARCHY / MOTION .bvh files (CMU, Mixamo, SFU, Blender exports),
 * evaluates 3D forward kinematics per frame, projects onto a side-view 2D plane facing +X,
 * extracts joint angles + foot contacts + torso pitch/bob, and emits a validated
 * MotionSkeletonClip v2.
 */

const fs = require("fs");
const {
  normalizeMotionClip,
  makeLoopSeamless,
  validateMotionClip,
} = require("./motion-skeleton-clip");

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function _matIdentity() {
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
}

function _matMul(a, b) {
  const out = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      out[r * 4 + c] =
        a[r * 4 + 0] * b[0 * 4 + c] +
        a[r * 4 + 1] * b[1 * 4 + c] +
        a[r * 4 + 2] * b[2 * 4 + c] +
        a[r * 4 + 3] * b[3 * 4 + c];
    }
  }
  return out;
}

function _matTrans(x, y, z) {
  return [
    1, 0, 0, x,
    0, 1, 0, y,
    0, 0, 1, z,
    0, 0, 0, 1,
  ];
}

function _matRotX(rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [
    1, 0, 0, 0,
    0, c, -s, 0,
    0, s, c, 0,
    0, 0, 0, 1,
  ];
}

function _matRotY(rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [
    c, 0, s, 0,
    0, 1, 0, 0,
    -s, 0, c, 0,
    0, 0, 0, 1,
  ];
}

function _matRotZ(rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [
    c, -s, 0, 0,
    s, c, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
}

function _matPos(m) {
  return [m[3], m[7], m[11]];
}

function _unwrapDeg(arr) {
  if (!arr.length) return [];
  const out = [arr[0]];
  for (let i = 1; i < arr.length; i++) {
    let d = arr[i] - out[i - 1];
    while (d > 180) d -= 360;
    while (d < -180) d += 360;
    out.push(out[i - 1] + d);
  }
  return out;
}

function _wrapRelDeg(deg) {
  let d = deg;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

function parseBvh(text) {
  const lines = String(text || "").split(/\r?\n/);
  let i = 0;
  const nodes = [];
  const stack = [];
  let channelCursor = 0;
  let inEndSite = false;

  while (i < lines.length) {
    const raw = lines[i++].trim();
    if (!raw) continue;
    if (raw === "MOTION") break;
    if (raw === "HIERARCHY") continue;

    const mRoot = raw.match(/^(ROOT|JOINT)\s+(.+)$/);
    if (mRoot) {
      const node = {
        kind: mRoot[1],
        name: mRoot[2].trim(),
        offset: [0, 0, 0],
        channels: [],
        channelStart: channelCursor,
        parent: stack.length ? stack[stack.length - 1] : -1,
        children: [],
        endOffset: null,
      };
      const idx = nodes.length;
      nodes.push(node);
      if (node.parent >= 0) nodes[node.parent].children.push(idx);
      stack.push(idx);
      inEndSite = false;
      continue;
    }
    if (raw.startsWith("End Site")) {
      inEndSite = true;
      continue;
    }
    if (raw === "{") continue;
    if (raw === "}") {
      if (inEndSite) inEndSite = false;
      else stack.pop();
      continue;
    }
    const mOff = raw.match(/^OFFSET\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)/);
    if (mOff && stack.length) {
      const vec = [Number(mOff[1]), Number(mOff[2]), Number(mOff[3])];
      if (inEndSite) nodes[stack[stack.length - 1]].endOffset = vec;
      else nodes[stack[stack.length - 1]].offset = vec;
      continue;
    }
    const mCh = raw.match(/^CHANNELS\s+(\d+)\s+(.+)$/);
    if (mCh && stack.length) {
      const chs = mCh[2].trim().split(/\s+/);
      const node = nodes[stack[stack.length - 1]];
      node.channels = chs;
      node.channelStart = channelCursor;
      channelCursor += chs.length;
      continue;
    }
  }

  let frameCount = 0;
  let frameTime = 1 / 30;
  const frames = [];
  while (i < lines.length) {
    const raw = lines[i++].trim();
    if (!raw) continue;
    const mFrames = raw.match(/^Frames:\s*(\d+)/i);
    if (mFrames) { frameCount = Number(mFrames[1]); continue; }
    const mTime = raw.match(/^Frame Time:\s*([-\d.eE+]+)/i);
    if (mTime) { frameTime = Math.max(1 / 240, Number(mTime[1]) || 1 / 30); continue; }
    const nums = raw.split(/\s+/).map(Number).filter(Number.isFinite);
    if (nums.length >= channelCursor && channelCursor > 0) {
      frames.push(nums);
    }
  }
  return {
    nodes,
    channelCount: channelCursor,
    frameCount: frameCount || frames.length,
    frameTime,
    fps: Math.round(1 / frameTime),
    frames,
  };
}

function evaluateBvhFrame(parsed, frameValues) {
  const { nodes } = parsed;
  const worldMats = new Array(nodes.length);
  const worldPos = {};
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    let tx = node.offset[0];
    let ty = node.offset[1];
    let tz = node.offset[2];
    let rot = _matIdentity();
    for (let c = 0; c < node.channels.length; c++) {
      const ch = node.channels[c];
      const v = Number(frameValues[node.channelStart + c]) || 0;
      if (ch === "Xposition") tx += v;
      else if (ch === "Yposition") ty += v;
      else if (ch === "Zposition") tz += v;
      else if (ch === "Xrotation") rot = _matMul(rot, _matRotX(v * DEG2RAD));
      else if (ch === "Yrotation") rot = _matMul(rot, _matRotY(v * DEG2RAD));
      else if (ch === "Zrotation") rot = _matMul(rot, _matRotZ(v * DEG2RAD));
    }
    const local = _matMul(_matTrans(tx, ty, tz), rot);
    worldMats[i] = node.parent >= 0 ? _matMul(worldMats[node.parent], local) : local;
    worldPos[node.name] = _matPos(worldMats[i]);
  }
  return worldPos;
}

function _findJoint(worldPos, candidates) {
  const keys = Object.keys(worldPos);
  for (const cand of candidates) {
    const re = new RegExp(`(^|:|_)${cand}$`, "i");
    const hit = keys.find((k) => re.test(k));
    if (hit) return worldPos[hit];
  }
  for (const cand of candidates) {
    const low = cand.toLowerCase();
    const hit = keys.find((k) => k.toLowerCase().includes(low));
    if (hit) return worldPos[hit];
  }
  return null;
}

function _detectForwardAxis(framePositions) {
  if (framePositions.length < 2) return [0, 0, 1];
  const first = _findJoint(framePositions[0], ["Hips", "Pelvis", "Root"]);
  const last = _findJoint(framePositions[framePositions.length - 1], ["Hips", "Pelvis", "Root"]);
  if (!first || !last) return [0, 0, 1];
  const dx = last[0] - first[0];
  const dz = last[2] - first[2];
  if (Math.hypot(dx, dz) > 1e-2) {
    return Math.abs(dx) >= Math.abs(dz) ? [Math.sign(dx) || 1, 0, 0] : [0, 0, Math.sign(dz) || 1];
  }
  return [0, 0, 1];
}

function _projectSide2d(p, fwdAxis) {
  // Returns [forwardX, downY] where downY = -upY (matching 2D canvas +Y down)
  if (!p) return [0, 0];
  const fwd = p[0] * fwdAxis[0] + p[2] * fwdAxis[2];
  const down = -p[1];
  return [fwd, down];
}

function _segAngleFromDownDeg(a2, b2) {
  const dx = b2[0] - a2[0];
  const dy = b2[1] - a2[1];
  // Straight down = (0, +1) -> 0 deg; forward (+1, 0) -> +90 deg; back (-1, 0) -> -90 deg
  return Math.atan2(dx, dy) * RAD2DEG;
}

function importBvhToMotionClip(bvhTextOrPath, opts = {}) {
  const bvhText =
    typeof bvhTextOrPath === "string" && !bvhTextOrPath.includes("\n") && fs.existsSync(bvhTextOrPath)
      ? fs.readFileSync(bvhTextOrPath, "utf8")
      : String(bvhTextOrPath || "");
  const parsed = parseBvh(bvhText);
  if (!parsed.nodes.length || !parsed.frames.length) {
    throw new Error("BVH file contains no skeleton hierarchy or motion frames");
  }

  const startIdx = Math.max(0, Math.floor((Number(opts.trimStartSec) || 0) * parsed.fps));
  const endIdx = opts.trimEndSec
    ? Math.min(parsed.frames.length, Math.ceil(Number(opts.trimEndSec) * parsed.fps))
    : parsed.frames.length;
  const maxFrames = Math.max(8, Number(opts.maxFrames) || 180);
  const rawSlice = parsed.frames.slice(startIdx, Math.max(startIdx + 2, endIdx));
  const stride = Math.max(1, Math.ceil(rawSlice.length / maxFrames));
  const sampledFrames = [];
  for (let i = 0; i < rawSlice.length; i += stride) sampledFrames.push(rawSlice[i]);

  const positions = sampledFrames.map((f) => evaluateBvhFrame(parsed, f));
  const effFps = parsed.fps / stride;

  let fwdAxis;
  if (opts.forwardAxis === "x") fwdAxis = [1, 0, 0];
  else if (opts.forwardAxis === "-x") fwdAxis = [-1, 0, 0];
  else if (opts.forwardAxis === "z") fwdAxis = [0, 0, 1];
  else if (opts.forwardAxis === "-z") fwdAxis = [0, 0, -1];
  else fwdAxis = _detectForwardAxis(positions);

  // Measure body height from hips/head/foot span on frame 0
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pos of Object.values(positions[0])) {
    if (pos[1] < minY) minY = pos[1];
    if (pos[1] > maxY) maxY = pos[1];
  }
  const bodyHeight = Math.max(1e-3, maxY - minY);

  const jointDefs = {
    hips: ["Hips", "Pelvis", "Root"],
    chest: ["Spine2", "Spine1", "Chest", "Spine", "UpperSpine"],
    head: ["Head", "Neck"],
    nearHip: ["RightUpLeg", "RightThigh", "RightHip", "R_UpLeg"],
    nearKnee: ["RightLeg", "RightShin", "RightKnee", "R_Leg"],
    nearAnkle: ["RightFoot", "RightAnkle", "R_Foot"],
    farHip: ["LeftUpLeg", "LeftThigh", "LeftHip", "L_UpLeg"],
    farKnee: ["LeftLeg", "LeftShin", "LeftKnee", "L_Leg"],
    farAnkle: ["LeftFoot", "LeftAnkle", "L_Foot"],
    nearSh: ["RightArm", "RightUpperArm", "RightShoulder", "R_Arm"],
    nearEl: ["RightForeArm", "RightElbow", "RightLowerArm", "R_ForeArm"],
    nearWr: ["RightHand", "RightWrist", "R_Hand"],
    farSh: ["LeftArm", "LeftUpperArm", "LeftShoulder", "L_Arm"],
    farEl: ["LeftForeArm", "LeftElbow", "LeftLowerArm", "L_ForeArm"],
    farWr: ["LeftHand", "LeftWrist", "L_Hand"],
  };

  const track = {
    pitchDeg: [],
    headCounterPitchDeg: [],
    hipDownY: [],
    footNearY: [],
    footFarY: [],
    nearLegU: [], nearLegL: [],
    farLegU: [], farLegL: [],
    nearArmU: [], nearArmL: [],
    farArmU: [], farArmL: [],
    nearFootX: [], farFootX: [],
  };

  for (const wp of positions) {
    const j = {};
    for (const [k, cands] of Object.entries(jointDefs)) {
      const p3 = _findJoint(wp, cands);
      j[k] = p3 ? _projectSide2d(p3, fwdAxis) : null;
    }
    const hips = j.hips || [0, 0];
    const chest = j.chest || [hips[0], hips[1] - bodyHeight * 0.25];
    const head = j.head || [chest[0], chest[1] - bodyHeight * 0.2];
    // Torso pitch: straight up is (0, -1) -> angle forward toward +X
    const tdx = chest[0] - hips[0];
    const tdy = hips[1] - chest[1];
    const pitch = Math.atan2(tdx, Math.max(1e-3, tdy)) * RAD2DEG;
    const hdx = head[0] - chest[0];
    const hdy = chest[1] - head[1];
    const headAbs = Math.atan2(hdx, Math.max(1e-3, hdy)) * RAD2DEG;

    track.pitchDeg.push(pitch);
    track.headCounterPitchDeg.push(headAbs - pitch);
    track.hipDownY.push(hips[1]);

    const _limb = (a, b, c) => {
      if (!a || !b || !c) return { u: 0, l: 0, footX: 0, footY: 0 };
      const u = _segAngleFromDownDeg(a, b);
      const lAbs = _segAngleFromDownDeg(b, c);
      return { u, l: _wrapRelDeg(lAbs - u), footX: (c[0] - hips[0]) / bodyHeight, footY: c[1] };
    };
    const nl = _limb(j.nearHip || hips, j.nearKnee, j.nearAnkle);
    const fl = _limb(j.farHip || hips, j.farKnee, j.farAnkle);
    const na = _limb(j.nearSh || chest, j.nearEl, j.nearWr);
    const fa = _limb(j.farSh || chest, j.farEl, j.farWr);

    track.nearLegU.push(nl.u); track.nearLegL.push(nl.l);
    track.farLegU.push(fl.u); track.farLegL.push(fl.l);
    track.nearArmU.push(na.u); track.nearArmL.push(na.l);
    track.farArmU.push(fa.u); track.farArmL.push(fa.l);
    track.nearFootX.push(nl.footX); track.farFootX.push(fl.footX);
    track.footNearY.push(nl.footY);
    track.footFarY.push(fl.footY);
  }

  // Ground Y in down-positive coordinates is max(footY)
  const allFootY = track.footNearY.concat(track.footFarY).filter(Number.isFinite);
  const floorY = allFootY.length ? Math.max(...allFootY) : 0;
  const contactThresh = bodyHeight * 0.045;
  const nearContacts = track.footNearY.map((y) => Math.abs(floorY - y) <= contactThresh);
  const farContacts = track.footFarY.map((y) => Math.abs(floorY - y) <= contactThresh);

  const hipMean = track.hipDownY.reduce((a, b) => a + b, 0) / track.hipDownY.length;
  const bobNorm = track.hipDownY.map((y) => (y - hipMean) / bodyHeight);
  const nearFootYNorm = track.footNearY.map((y) => (y - floorY) / bodyHeight);
  const farFootYNorm = track.footFarY.map((y) => (y - floorY) / bodyHeight);

  const durationSec = Math.max(0.1, (sampledFrames.length - 1) / effFps);
  const rawClip = normalizeMotionClip({
    clipId: opts.clipId || "bvh-imported-clip",
    label: opts.label || "BVH Imported Mocap",
    family: opts.family || "hero_humanoid_25d",
    action: opts.action || "locomotion",
    source: "bvh-mocap",
    sourceUrl: opts.sourceUrl || null,
    license: opts.license || "BVH Mocap (CC0 / Public Research)",
    fps: effFps,
    durationSec,
    cycleHz: opts.cycleHz || 1 / durationSec,
    loop: opts.loop !== false,
    torso: {
      pitchDeg: _unwrapDeg(track.pitchDeg),
      bobNorm,
      headCounterPitchDeg: _unwrapDeg(track.headCounterPitchDeg),
      spineArchDeg: _unwrapDeg(track.pitchDeg).map((p) => p * 0.35),
      squashX: bobNorm.map(() => 1),
      squashY: bobNorm.map(() => 1),
    },
    bones: {
      "near-leg": {
        role: "ik-leg",
        bendDir: -1,
        upperDeg: _unwrapDeg(track.nearLegU),
        lowerDeg: _unwrapDeg(track.nearLegL),
        footXNorm: track.nearFootX,
        footYNorm: nearFootYNorm,
      },
      "far-leg": {
        role: "ik-leg",
        bendDir: -1,
        upperDeg: _unwrapDeg(track.farLegU),
        lowerDeg: _unwrapDeg(track.farLegL),
        footXNorm: track.farFootX,
        footYNorm: farFootYNorm,
      },
      "near-arm": {
        role: "ik-leg",
        bendDir: -1,
        upperDeg: _unwrapDeg(track.nearArmU),
        lowerDeg: _unwrapDeg(track.nearArmL),
      },
      "far-arm": {
        role: "ik-leg",
        bendDir: -1,
        upperDeg: _unwrapDeg(track.farArmU),
        lowerDeg: _unwrapDeg(track.farArmL),
      },
    },
    contacts: {
      "near-leg": nearContacts,
      "far-leg": farContacts,
    },
    notes: opts.notes || `Imported from BVH (${parsed.nodes.length} joints, ${sampledFrames.length} frames @ ${effFps.toFixed(1)}fps)`,
  });

  const finalClip = opts.loop !== false ? makeLoopSeamless(rawClip, 0.12) : rawClip;
  const check = validateMotionClip(finalClip);
  if (!check.valid) {
    throw new Error(`BVH conversion failed validation: ${check.errors.join("; ")}`);
  }
  return { clip: finalClip, stats: { joints: parsed.nodes.length, frames: sampledFrames.length, effFps, forwardAxis: fwdAxis }, warnings: check.warnings };
}

module.exports = {
  parseBvh,
  evaluateBvhFrame,
  importBvhToMotionClip,
};
