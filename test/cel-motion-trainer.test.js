"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { deriveMotionProfileFromRef, scoreCelMotionAgainstRef } = require("../lib/cel-motion-trainer");
const SK = require("../public/vendor/stage-kit");
const celSdk = require("../../../shared/cel-sheet/index.js");

test("deriveMotionProfileFromRef produces biologically bounded rodent and scorpion profiles", () => {
  const refCurves = {
    sampleFps: 15,
    channels: {
      vxNorm: [0.01, 0.02, 0.35, 0.42, 0.01, 0.0, 0.38, 0.40, 0.02, 0.01, 0.36, 0.01],
      cxNorm: [0.1, 0.11, 0.16, 0.24, 0.24, 0.24, 0.31, 0.39, 0.39, 0.39, 0.46, 0.46],
    },
    summary: { dominantHz: 2.8, dutyRatio: 0.42, bobAmpNorm: 0.07, burstPeaksSec: [0.4, 0.85] },
  };
  const m = deriveMotionProfileFromRef(refCurves, { id: "ref-m", label: "Mouse Ref" }, { frames: [{ h: 120 }, { h: 116 }], clips: { walk: { frames: [0, 1] } } }, { species: "mouse" });
  assert.equal(m.species, "mouse");
  assert.ok(m.strideBodyLengths >= 0.72 && m.strideBodyLengths <= 1.25);
  assert.ok(m.moveBurstDuty >= 0.35 && m.moveBurstDuty <= 0.85);
  assert.ok(m.bobBodyHeights >= 0.02 && m.bobBodyHeights <= 0.14);

  const s = deriveMotionProfileFromRef(
    { sampleFps: 15, channels: { vxNorm: [0.2, 0.22, 0.19, 0.21, 0.2, 0.22, 0.18, 0.2], cxNorm: [0.1, 0.14, 0.18, 0.22, 0.26, 0.3, 0.34, 0.38] }, summary: { dominantHz: 0.35, dutyRatio: 0.85, bobAmpNorm: 0.02 } },
    { id: "ref-s", label: "Scorp Ref" },
    { frames: [{ h: 185 }], clips: { walk: { frames: [0] } } },
    { species: "scorpion" }
  );
  assert.equal(s.species, "scorpion");
  assert.ok(s.strideBodyLengths >= 0.36 && s.strideBodyLengths <= 0.65);
  assert.ok(s.bobBodyHeights <= 0.032);
});

test("StageKit distance-locked cel actor holds idle when paused and tracks exact landmark contacts", () => {
  const meta = {
    schemaVersion: 2,
    id: "test-mouse",
    image: "test-mouse-cel12.png",
    frameCount: 4,
    cols: 4,
    rows: 1,
    frameW: 256,
    frameH: 256,
    anchor: { x: 0.5, y: 0.92 },
    motionProfile: { strideBodyLengths: 0.8, moveBurstDuty: 0.5, burstHz: 1.0, cycleHz: 3.0, bobBodyHeights: 0.04, refBodyHeightPx: 120 },
    clips: { idle: { frames: [0], fps: 4, loop: true }, walk: { frames: [1, 2, 3, 0], fps: 8, loop: true } },
    frames: [
      { h: 120, landmarks: { bodyLengthNorm: 0.9, frontTip: [0.95, 0.5], nose: [0.95, 0.5] } },
      { h: 120, landmarks: { bodyLengthNorm: 0.9, frontTip: [0.95, 0.5], nose: [0.95, 0.5] } },
      { h: 120, landmarks: { bodyLengthNorm: 0.9, frontTip: [0.95, 0.5], nose: [0.95, 0.5] } },
      { h: 120, landmarks: { bodyLengthNorm: 0.9, frontTip: [0.95, 0.5], nose: [0.95, 0.5] } },
    ],
  };
  const fakeCtx = { save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, drawImage() {} };
  const actorA = SK.createCelActor({ id: "m", meta, img: {}, drawH: 256, groundY: 600, recordTelemetry: false });
  const actorB = SK.createCelActor({ id: "s", meta, img: {}, drawH: 256, groundY: 600, recordTelemetry: false });

  const paused = SK.stepDistanceLockedCelActor(fakeCtx, actorA, 1.0, { x: 200, y: 600, groundY: 600, clip: "walk", cumDistPx: 50, vxPxPerSec: 0 });
  assert.equal(paused.isPaused, true);
  assert.equal(paused.clipName, "idle");

  const moving = SK.stepDistanceLockedCelActor(fakeCtx, actorA, 1.0, { x: 250, y: 600, groundY: 600, clip: "walk", cumDistPx: 100, vxPxPerSec: 80 });
  assert.equal(moving.isPaused, false);
  assert.equal(moving.footSlideRatio, 0);

  SK.stepDistanceLockedCelActor(fakeCtx, actorB, 1.0, { x: 520, y: 600, groundY: 600, facing: -1, clip: "walk", cumDistPx: 60, vxPxPerSec: -50 });
  const pt = SK.getCelLandmarkWorld(actorA, "nose");
  assert.ok(pt && pt.x > 250);

  const contact = SK.solveCelContact(actorB, "nose", actorA, "nose", { maxShiftPx: 120, recordTelemetry: false });
  assert.ok(Number.isFinite(contact.contactX) && Number.isFinite(contact.errorPx));
  assert.ok(contact.errorPx < 80);

  const traj = SK.sampleRealMotionTrajectory(100, 300, 1.0, 2.0, meta.motionProfile);
  assert.ok(traj.x >= 100 && traj.x <= 300);
  assert.ok(traj.cumDistPx >= 0 && traj.cumDistPx <= 200);
});

test("validateCelManifest accepts schemaVersion 2 with motionProfile and frame landmarks", () => {
  const valid = {
    schemaVersion: 2,
    id: "valid-cel",
    image: "valid-cel-cel12.png",
    frameCount: 2,
    frameW: 256,
    frameH: 256,
    anchor: { x: 0.5, y: 0.92 },
    motionProfile: { strideBodyLengths: 0.82, moveBurstDuty: 0.65, cycleHz: 3.1 },
    clips: { idle: { frames: [0, 1], fps: 4, loop: true } },
    frames: [
      { landmarks: { nose: [0.9, 0.45], bodyLengthNorm: 0.85 } },
      { landmarks: { nose: [0.88, 0.47], bodyLengthNorm: 0.83 } },
    ],
  };
  assert.equal(celSdk.validateCelManifest(valid).ok, true);
});

test("scoreCelMotionAgainstRef distinguishes distance-locked alignment from sliding", () => {
  const bad = scoreCelMotionAgainstRef(null, [{ impliedDistPx: 260, actualDistPx: 100, contactErrorPx: 64 }]);
  const good = scoreCelMotionAgainstRef(null, [{ impliedDistPx: 100, actualDistPx: 100, contactErrorPx: 3 }]);
  assert.ok(good.overallScore > bad.overallScore + 40);
  assert.equal(good.footSlideRatio, 0);
});

test("HD moveset presets, stepPairedClashClip, and stepCloseupReactPanel work cleanly", () => {
  for (const id of ["stalk-6", "howl-4", "closeup-react-4", "clash-4"]) {
    const p = celSdk.getMovesetPreset(id);
    assert.ok(p && p.frames >= 4, `missing preset ${id}`);
  }
  const drawn = [];
  const fakeCtx = {
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    drawImage(_i, sx, sy, sw, sh, dx, dy, dw, dh) { drawn.push({ sx, sy, sw, sh, dx, dy, dw, dh }); },
    fillRect() {}, beginPath() {}, arc() {}, fill() {},
    createRadialGradient() { return { addColorStop() {} }; },
    fillStyle: "", shadowColor: "", shadowBlur: 0, globalAlpha: 1,
  };
  const clashRes = SK.stepPairedClashClip(fakeCtx, {
    id: "mouse-scorpion-clash", img: {},
    meta: { frameW: 512, frameH: 512, cols: 4, frameCount: 4, anchor: { x: 0.5, y: 0.92 }, clips: { clash: { frames: [0, 1, 2, 3], fps: 10, loop: false } } },
  }, 0.15, 360, 800, 420, { actorAId: "grasshopper-mouse", actorBId: "bark-scorpion", recordTelemetry: false });
  assert.equal(clashRes.frame, 1);

  const actor = SK.createCelActor({
    id: "grasshopper-mouse", img: {}, recordTelemetry: false,
    meta: { frameW: 512, frameH: 512, cols: 8, frameCount: 26, anchor: { x: 0.5, y: 0.92 }, clips: { closeup: { frames: [22, 23, 24, 25], fps: 6, loop: false } } },
  });
  const cu = SK.stepCloseupReactPanel(fakeCtx, actor, "closeup", 2, 720, 1280, { progress: 0.5, recordTelemetry: false });
  assert.equal(cu.frame, 24);
  assert.ok(drawn.length >= 2);
});
