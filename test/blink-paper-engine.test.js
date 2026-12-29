"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { VALID_MODES, buildBlinkPaperStageHtml } = require("../lib/blink-paper-engine");

test("blink-paper-engine builds valid HTML for all 4 capture modes", () => {
  assert.deepEqual(
    VALID_MODES.slice().sort(),
    ["architecture-board", "before-after-split", "live-arena", "paper-diorama"]
  );
  for (const mode of VALID_MODES) {
    const html = buildBlinkPaperStageHtml(
      { mode, title: "Test " + mode, subtitle: "Paper-Cut Upgrade" },
      { width: 1280, height: 720, durationSec: 4 }
    );
    assert.ok(html.includes("<!doctype html>"), mode + " doctype");
    assert.ok(html.includes("/shared-paper/motion-math.js"), mode + " motion-math mount");
    assert.ok(html.includes("/shared-paper/paper-sprite.js"), mode + " paper-sprite mount");
    assert.ok(html.includes("/shared-paper/director.js"), mode + " director mount");
    assert.ok(html.includes("/game-assets/game-engine.js"), mode + " game-engine mount");
    assert.ok(html.includes("window.__SET_TIME__"), mode + " deterministic clock hook");
    assert.ok(html.includes("window.__GET_SFX__"), mode + " sfx export hook");
    assert.ok(html.includes(`"mode":"${mode}"`), mode + " mode serialized");
  }
});
