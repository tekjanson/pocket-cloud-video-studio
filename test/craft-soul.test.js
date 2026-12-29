"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

const StageKit = require("../public/vendor/stage-kit.js");
const { evaluateSceneCraftSoul } = require("../lib/craft-soul-score.js");

test("StageKit.stepPaperCadence quantizes actors to 15fps on-2s and freezes hit-stops", () => {
  StageKit.resetStageTelemetry();
  const a = StageKit.stepPaperCadence(1.01, { fps: 15, hitStops: [{ atSec: 1.2, durSec: 0.12 }] });
  const b = StageKit.stepPaperCadence(1.05, { fps: 15, hitStops: [{ atSec: 1.2, durSec: 0.12 }] });
  assert.equal(a.tStep, b.tStep, "nearby frames within 1/15s step should hold identical pose time");
  assert.equal(a.inHitStop, false);

  const hs1 = StageKit.stepPaperCadence(1.21, { fps: 15, hitStops: [{ atSec: 1.2, durSec: 0.12 }] });
  const hs2 = StageKit.stepPaperCadence(1.29, { fps: 15, hitStops: [{ atSec: 1.2, durSec: 0.12 }] });
  assert.equal(hs1.inHitStop, true);
  assert.equal(hs2.inHitStop, true);
  assert.equal(hs1.tStep, hs2.tStep, "hit-stop window must freeze pose cleanly");
});

test("StageKit.stepOvershootSpring peaks cleanly in [1.06, 1.28] and settles to exact 1.0", () => {
  StageKit.resetStageTelemetry();
  let peak = 0;
  for (let i = 0; i <= 50; i++) {
    const val = StageKit.stepOvershootSpring(i / 50, { id: "turn-snap", overshoot: 0.16, cycles: 1.25 });
    if (val > peak) peak = val;
  }
  assert.ok(peak >= 1.08 && peak <= 1.28, `Expected natural overshoot peak in [1.08, 1.28], got ${peak}`);
  assert.equal(StageKit.stepOvershootSpring(0, { id: "turn-snap" }), 0);
  assert.equal(StageKit.stepOvershootSpring(1, { id: "turn-snap" }), 1);
  assert.equal(StageKit.getStageTelemetry().craft.overshoots[0].overshootRatio, 0.16);
});

test("StageKit.stepExpression tracks live head bone and emits 6 distinct comic states", () => {
  StageKit.resetStageTelemetry();
  const mockCreature = {
    actorId: "toad",
    width: 400,
    height: 360,
    torsoLayer: { boneIdxById: { head: 0 }, bones: [{ id: "head" }] },
    lastTorsoMats: [[1, 0, 12, 0, 1, -8]],
    lastTorsoOrigin: { tx0: 90, ty0: 80, tw: 220, th: 160, bobPx: 0 },
  };
  const svgEl = { innerHTML: "" };
  for (const [idx, st] of ["calm", "curious", "angry", "shocked", "hit", "smug"].entries()) {
    const res = StageKit.stepExpression(svgEl, mockCreature, idx * 0.4, {
      actorId: "toad",
      state: st,
      u: 0.72,
      v: 0.30,
      eyeRadiusPx: 14,
      showMouth: true,
    });
    assert.equal(res.state, st);
    assert.ok(svgEl.innerHTML.includes("translate("), "SVG overlay should translate to live head bone");
  }
  const tel = StageKit.getStageTelemetry().craft.expressions.toad;
  assert.equal(tel.states.length, 6);
});

test("craft-soul-score FAILS sterile deadpan wide shot and excessive boil, PASSES snappy expressive close-up", () => {
  // Sterile 30fps sine-wave, no faces, single wide shot, no overshoot
  const sterile = evaluateSceneCraftSoul(
    { cadence: null, boil: null, expressions: {}, overshoots: [], hitStops: [], shots: [{ shotId: "wide", scale: 1.0, subjectFillPct: 22 }] },
    {
      durationSec: 12,
      interactions: [{ id: "clash", type: "impact-recoil", active: true }],
      physics: { beetle: { samples: Array.from({ length: 20 }, (_, i) => ({ vx: Math.sin(i * 0.4) * 50, vy: 0 })) } },
      shotSequence: ["wide"],
    }
  );
  assert.ok(sterile.overallScore < 55, `Sterile scene should score <55, got ${sterile.overallScore}`);
  assert.ok(sterile.issues.some((i) => i.id === "vis-deadpan-pokerface"));
  assert.ok(sterile.issues.some((i) => i.id === "vis-wide-shot-monotony"));

  // Excessive boil failure
  const jitter = evaluateSceneCraftSoul(
    { boil: { strength: 2.2, fps: 24 }, expressions: { a: { states: ["calm", "shocked"] } }, shots: [{ shotId: "cu", subjectFillPct: 50 }, { shotId: "w", subjectFillPct: 28 }] },
    { durationSec: 8 }
  );
  assert.ok(jitter.issues.some((i) => i.id === "vis-excessive-boil"));

  // Snappy cute 15fps expressive paper-cut VS scene
  const speeds = [0, 0, 0, 0, 12, 180, 220, 40, 0, 0, 0, 0, 10, 210, 0, 0, 0, 0, 14, 195];
  const soulful = evaluateSceneCraftSoul(
    {
      cadence: { fps: 15, hitStopCount: 1 },
      boil: { strength: 0.65, fps: 7.5, paperRimStrength: 0.7 },
      expressions: {
        beetle: { states: ["angry", "curious", "smug"] },
        toad: { states: ["smug", "shocked", "hit"] },
      },
      overshoots: [{ id: "spin", overshootRatio: 0.16 }],
      hitStops: [{ atSec: 3.2, durSec: 0.10 }],
      shots: [
        { shotId: "wide", subjectFillPct: 28 },
        { shotId: "beetle-cu", subjectFillPct: 54 },
        { shotId: "toad-cu", subjectFillPct: 56 },
        { shotId: "blast-cu", subjectFillPct: 58 },
      ],
    },
    {
      durationSec: 9,
      interactions: [{ id: "blast", type: "impact-recoil", active: true }],
      physics: { beetle: { samples: speeds.map((vx) => ({ vx, vy: 0 })) } },
      shotSequence: ["wide", "beetle-cu", "toad-cu", "blast-cu"],
      fgBgSaliencyRatio: 2.1,
    }
  );
  assert.ok(soulful.overallScore >= 85, `Soulful scene should score >=85, got ${soulful.overallScore} (${JSON.stringify(soulful.pillars)})`);
  assert.equal(soulful.issues.filter((i) => i.severity === "fail").length, 0);
});

test("StageKit.stepShotCut preserves explicit subjectFillPct instead of recomputing from scale", () => {
  StageKit.resetStageTelemetry();
  const stageEl = { style: {}, setAttribute() {} };
  const shots = [
    { id: "wide", atSec: 0, scale: 1.05, subjectFillPct: 38 },
    { id: "close-up", atSec: 1.8, scale: 1.36, subjectFillPct: 52 },
  ];
  StageKit.stepShotCut(stageEl, 0.2, shots, { durationSec: 6 });
  StageKit.stepShotCut(stageEl, 2.5, shots, { durationSec: 6 });
  const recorded = StageKit.getStageTelemetry().craft.shots;
  assert.equal(recorded.length, 2);
  assert.equal(recorded[0].subjectFillPct, 38);
  assert.equal(recorded[1].subjectFillPct, 52, "explicit subjectFillPct must not be overwritten by scale * 26");
});
