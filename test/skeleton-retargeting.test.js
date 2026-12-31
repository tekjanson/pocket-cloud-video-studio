"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

const {
  SCHEMA_VERSION,
  validateMotionClip,
  sampleMotionClip,
  makeLoopSeamless,
  listMotionClips,
  loadMotionClip,
} = require("../lib/motion-skeleton-clip");
const { importBvhToMotionClip } = require("../lib/bvh-mocap-importer");
const { landmarksSequenceToClip } = require("../lib/pose-skeleton-extractor");
const { evaluateActorPhysicsFluidity } = require("../lib/physics-fluidity");
const { scoreMotionFit, scoreSkeletonMotionFit, HARD_VIOLATION_IDS } = require("../lib/motion-fit-scorer");
const { LOCOMOTION_LAB_SCENES } = require("../lib/locomotion-lab");
const { normalizeManualSceneSpec, buildManualSceneHtml } = require("../lib/manual-scene-compiler");

const SAMPLE_BVH = `HIERARCHY
ROOT Hips
{
  OFFSET 0.0 0.0 0.0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT Spine
  {
    OFFSET 0.0 10.0 0.0
    CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT Head
    {
      OFFSET 0.0 12.0 0.0
      CHANNELS 3 Zrotation Xrotation Yrotation
      End Site { OFFSET 0.0 6.0 0.0 }
    }
  }
  JOINT RightUpLeg
  {
    OFFSET 4.0 -2.0 0.0
    CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT RightLeg
    {
      OFFSET 0.0 -14.0 0.0
      CHANNELS 3 Zrotation Xrotation Yrotation
      JOINT RightFoot
      {
        OFFSET 0.0 -14.0 0.0
        CHANNELS 3 Zrotation Xrotation Yrotation
        End Site { OFFSET 0.0 -2.0 5.0 }
      }
    }
  }
  JOINT LeftUpLeg
  {
    OFFSET -4.0 -2.0 0.0
    CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT LeftLeg
    {
      OFFSET 0.0 -14.0 0.0
      CHANNELS 3 Zrotation Xrotation Yrotation
      JOINT LeftFoot
      {
        OFFSET 0.0 -14.0 0.0
        CHANNELS 3 Zrotation Xrotation Yrotation
        End Site { OFFSET 0.0 -2.0 5.0 }
      }
    }
  }
  JOINT RightArm
  {
    OFFSET 6.0 10.0 0.0
    CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT RightForeArm
    {
      OFFSET 0.0 -10.0 0.0
      CHANNELS 3 Zrotation Xrotation Yrotation
      JOINT RightHand
      {
        OFFSET 0.0 -9.0 0.0
        CHANNELS 3 Zrotation Xrotation Yrotation
        End Site { OFFSET 0.0 -2.0 0.0 }
      }
    }
  }
  JOINT LeftArm
  {
    OFFSET -6.0 10.0 0.0
    CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT LeftForeArm
    {
      OFFSET 0.0 -10.0 0.0
      CHANNELS 3 Zrotation Xrotation Yrotation
      JOINT LeftHand
      {
        OFFSET 0.0 -9.0 0.0
        CHANNELS 3 Zrotation Xrotation Yrotation
        End Site { OFFSET 0.0 -2.0 0.0 }
      }
    }
  }
}
MOTION
Frames: 6
Frame Time: 0.1
0 30 0   0 5 0   0 2 0   0 -1 0   0 -25 0   0 30 0   0 0 0   0 22 0   0 12 0   0 0 0   0 18 0   0 -20 0   0 0 0   0 -18 0   0 -10 0   0 0 0
0 31 5   0 6 0   0 3 0   0 -2 0   0 -10 0   0 18 0   0 0 0   0 10 0   0 28 0   0 0 0   0 8 0    0 -15 0   0 0 0   0 -8 0    0 -15 0   0 0 0
0 29 10  0 7 0   0 2 0   0 -1 0   0 12 0    0 8 0    0 0 0   0 -18 0  0 35 0   0 0 0   0 -12 0  0 -12 0   0 0 0   0 14 0    0 -18 0   0 0 0
0 30 15  0 6 0   0 1 0   0 0 0    0 25 0    0 15 0   0 0 0   0 -28 0  0 18 0   0 0 0   0 -20 0  0 -20 0   0 0 0   0 20 0    0 -12 0   0 0 0
0 31 20  0 5 0   0 2 0   0 -1 0   0 8 0     0 28 0   0 0 0   0 -8 0   0 10 0   0 0 0   0 -8 0   0 -18 0   0 0 0   0 8 0     0 -15 0   0 0 0
0 30 25  0 5 0   0 2 0   0 -1 0   0 -25 0   0 30 0   0 0 0   0 22 0   0 12 0   0 0 0   0 18 0   0 -20 0   0 0 0   0 -18 0   0 -10 0   0 0 0
`;

describe("MotionSkeletonClip v2 & Joint-for-Joint Retargeting", () => {
  it("loads and validates all 16 bundled multi-species motion clips across 5 families", () => {
    const items = listMotionClips();
    const bundled = items.filter((c) => c.origin === "bundled");
    assert.ok(bundled.length >= 16, `expected >= 16 bundled clips, got ${bundled.length}`);
    const families = new Set(bundled.map((c) => c.family));
    for (const fam of ["hero_humanoid_25d", "mech", "hexapod", "quadruped", "raptor", "hopper"]) {
      assert.ok(families.has(fam), `missing family ${fam}`);
    }
    for (const item of bundled) {
      const clip = loadMotionClip(item.clipId);
      assert.ok(clip, `failed loading ${item.clipId}`);
      const check = validateMotionClip(clip);
      assert.equal(check.valid, true, `${item.clipId} invalid: ${check.errors.join("; ")}`);
      assert.equal(clip.schemaVersion, SCHEMA_VERSION);
      const s = sampleMotionClip(clip, clip.durationSec * 0.35);
      assert.ok(Object.keys(s.bones).length >= 4);
    }
  });

  it("produces seamless wrap endpoints via makeLoopSeamless", () => {
    const clip = loadMotionClip("human-sprint");
    const looped = makeLoopSeamless(clip, 0.14);
    for (const [id, b] of Object.entries(looped.bones)) {
      assert.equal(b.upperDeg[0], b.upperDeg[b.upperDeg.length - 1], `${id} upper seam mismatch`);
      assert.equal(b.lowerDeg[0], b.lowerDeg[b.lowerDeg.length - 1], `${id} lower seam mismatch`);
    }
  });

  it("imports a synthetic BVH mocap file into a valid MotionSkeletonClip v2", () => {
    const out = importBvhToMotionClip(SAMPLE_BVH, {
      clipId: "test-bvh-walk",
      label: "Synthetic BVH Walk",
      forwardAxis: "z",
    });
    assert.equal(validateMotionClip(out.clip).valid, true);
    assert.ok(out.clip.bones["near-leg"].upperDeg.length >= 6);
    assert.ok(out.clip.summary.boneRanges["near-leg"].upperRangeDeg > 10);
    assert.equal(out.stats.frames, 6);
  });

  it("converts a synthetic 33-landmark MediaPipe sequence into a valid clip", () => {
    const frames = [];
    for (let i = 0; i < 8; i++) {
      const ph = (i / 7) * Math.PI * 2;
      const lm = new Array(33).fill(null).map(() => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
      lm[0] = { x: 0.54, y: 0.18, z: 0, visibility: 1 }; // nose facing right
      lm[11] = { x: 0.50, y: 0.30, z: -0.05, visibility: 1 };
      lm[12] = { x: 0.50, y: 0.30, z: 0.05, visibility: 1 };
      lm[13] = { x: 0.50 + Math.sin(ph) * 0.08, y: 0.44, z: -0.06, visibility: 1 };
      lm[14] = { x: 0.50 - Math.sin(ph) * 0.08, y: 0.44, z: 0.06, visibility: 1 };
      lm[15] = { x: 0.56 + Math.sin(ph) * 0.10, y: 0.52, z: -0.06, visibility: 1 };
      lm[16] = { x: 0.56 - Math.sin(ph) * 0.10, y: 0.52, z: 0.06, visibility: 1 };
      lm[23] = { x: 0.48, y: 0.54, z: -0.05, visibility: 1 };
      lm[24] = { x: 0.48, y: 0.54, z: 0.05, visibility: 1 };
      lm[25] = { x: 0.48 + Math.sin(ph + Math.PI) * 0.10, y: 0.72, z: -0.05, visibility: 1 };
      lm[26] = { x: 0.48 + Math.sin(ph) * 0.10, y: 0.72, z: 0.05, visibility: 1 };
      lm[27] = { x: 0.46 + Math.sin(ph + Math.PI) * 0.13, y: 0.90, z: -0.05, visibility: 1 };
      lm[28] = { x: 0.46 + Math.sin(ph) * 0.13, y: 0.90, z: 0.05, visibility: 1 };
      lm[29] = { x: lm[27].x - 0.02, y: lm[27].y + 0.02, z: -0.05, visibility: 1 };
      lm[30] = { x: lm[28].x - 0.02, y: lm[28].y + 0.02, z: 0.05, visibility: 1 };
      lm[31] = { x: lm[27].x + 0.04, y: lm[27].y + 0.02, z: -0.05, visibility: 1 };
      lm[32] = { x: lm[28].x + 0.04, y: lm[28].y + 0.02, z: 0.05, visibility: 1 };
      frames.push(lm);
    }
    const res = landmarksSequenceToClip(frames, { clipId: "test-mp-seq", fps: 15 });
    assert.equal(validateMotionClip(res.clip).valid, true);
    assert.ok(res.clip.summary.boneRanges["near-leg"].upperRangeDeg > 15);
    assert.equal(res.stats.signX, 1);
  });

  it("flags vis-floating-crouch when grounded feet hover above floorY", () => {
    assert.ok(HARD_VIOLATION_IDS.has("vis-floating-crouch"));
    const hovering = [0, 0.2, 0.4, 0.6, 0.8].map((t) => ({
      actorId: "hero-arthur",
      t,
      medium: "ground",
      airborne: false,
      spineArchDeg: 8 * Math.sin(t * 6),
      torsoPitchDeg: 6 * Math.sin(t * 6),
      limbDispPx: 20,
      tipLagDeg: 18 * Math.sin(t * 6),
      plantedSlipPx: 0,
      minFootGapPx: 32,
      squashArea: 1,
      parentRotInherited: true,
    }));
    const repHover = evaluateActorPhysicsFluidity(hovering, { actorId: "hero-arthur", medium: "ground" });
    assert.ok(repHover.issues.some((i) => i.id === "vis-floating-crouch" && i.severity === "fail"));

    const grounded = hovering.map((s) => ({ ...s, minFootGapPx: 2 }));
    const repGround = evaluateActorPhysicsFluidity(grounded, { actorId: "hero-arthur", medium: "ground" });
    assert.ok(!repGround.issues.some((i) => i.id === "vis-floating-crouch"));
  });

  it("scores matching skeleton samples accurately via MotionFit v2 and scoreMotionFit auto-dispatch", () => {
    const clip = loadMotionClip("human-sprint");
    const samples = [];
    for (let i = 0; i < 16; i++) {
      const t = (i / 15) * clip.durationSec;
      const rs = sampleMotionClip(clip, t);
      const joints = {};
      for (const [id, b] of Object.entries(rs.bones)) {
        joints[id] = {
          upperDeg: b.upperDeg + 1.5,
          lowerDeg: b.lowerDeg - 1.0,
          inContact: rs.contacts[id],
        };
      }
      samples.push({
        t,
        torsoPitchDeg: rs.torso.pitchDeg,
        torsoBobPx: rs.torso.bobNorm * 200,
        minFootGapPx: 1.5,
        joints,
      });
    }
    const v2 = scoreSkeletonMotionFit(clip, samples);
    assert.equal(v2.version, 2);
    assert.ok(v2.meanJointRmseDeg < 3, `expected low RMSE, got ${v2.meanJointRmseDeg}`);
    assert.ok(v2.meanJointCorr > 0.98, `expected high corr, got ${v2.meanJointCorr}`);
    assert.ok(v2.fitScore >= 88, `expected high fitScore, got ${v2.fitScore}`);
    assert.equal(v2.hardViolations.length, 0);

    const dispatched = scoreMotionFit(clip, samples);
    assert.equal(dispatched.version, 2);
    assert.equal(dispatched.fitScore, v2.fitScore);
  });

  it("wires all 7 locomotion-lab scenes to valid bundled clips and embeds them in compiled HTML", () => {
    assert.equal(LOCOMOTION_LAB_SCENES.length, 7);
    for (const sc of LOCOMOTION_LAB_SCENES) {
      const actor = sc.actors[0];
      assert.ok(actor.motionClipId, `${sc.sceneId} missing motionClipId`);
      const clip = loadMotionClip(actor.motionClipId);
      assert.ok(clip, `${sc.sceneId} clip ${actor.motionClipId} not found`);
    }
    const spec = normalizeManualSceneSpec(LOCOMOTION_LAB_SCENES[0]);
    const html = buildManualSceneHtml(spec);
    assert.ok(html.includes("human-sprint"), "compiled HTML should embed motion clip data");
    assert.ok(html.includes("debugSkeleton=1"), "compiled HTML should support ?debugSkeleton=1 overlay");
    assert.ok(html.includes("torsoAngles: phys.torsoAngles"), "preserve compiler parity");
    assert.ok(html.includes("layerAngles: phys.layerAngles"), "preserve compiler parity");
    assert.ok(html.includes("bodyScaleX: phys.bodyScaleX"), "preserve compiler parity");
    assert.ok(html.includes("bodyScaleY: phys.bodyScaleY"), "preserve compiler parity");
  });
});
