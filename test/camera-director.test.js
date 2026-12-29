"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const StageKit = require("../public/vendor/stage-kit");

test("StageKit.planCameraShots produces compliant cut rate and analytical close-up fill across 4s-12s scenes", () => {
  for (const dur of [4.0, 6.5, 9.0, 12.0]) {
    const shots = StageKit.planCameraShots({
      durationSec: dur,
      format: "9:16",
      actors: [
        { width: 240, height: 340, xPct: 48, yPct: 58 },
        { width: 190, height: 260, xPct: 62, yPct: 55 },
      ],
      cues: [{ atSec: 2.1 }, { atSec: 4.5 }, { atSec: 7.2 }],
      minCloseUpFillPct: 44,
    });
    assert.ok(shots.length >= 2, `Expected >=2 shots for ${dur}s scene`);
    const cutsPerMin = ((shots.length - 1) / dur) * 60;
    assert.ok(cutsPerMin >= 10 && cutsPerMin <= 36, `cutsPerMin=${cutsPerMin.toFixed(1)} out of range for ${dur}s`);

    StageKit.resetStageTelemetry();
    const mockActor = {
      offsetWidth: 240,
      offsetHeight: 340,
      style: {},
      getBoundingClientRect: () => ({ width: 240, height: 340 }),
    };
    const stageEl = {
      clientWidth: 720,
      clientHeight: 1280,
      style: {},
      setAttribute() {},
      querySelectorAll: (sel) => (sel === "[data-actor]" ? [mockActor] : []),
    };

    for (const sh of shots) {
      StageKit.stepShotCut(stageEl, sh.atSec + 0.08, shots, { durationSec: dur });
    }
    const tel = StageKit.getStageTelemetry();
    assert.equal(tel.craft.shots.length, shots.length);
    const maxFill = Math.max(...tel.craft.shots.map((s) => s.subjectFillPct));
    assert.ok(maxFill >= 44, `Expected true-geometry maxSubjectFillPct >= 44%, got ${maxFill}% for ${dur}s`);
    assert.ok(
      tel.craft.overshoots.some((o) => String(o.id).startsWith("cam-settle-") && o.overshootRatio >= 0.1 && o.overshootRatio <= 0.22),
      `Expected automatic cam-settle overshoot spring telemetry: ${JSON.stringify(tel.craft.overshoots)}`
    );
  }
});
