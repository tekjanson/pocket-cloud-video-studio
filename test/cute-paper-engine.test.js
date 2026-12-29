"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const StageKit = require("../public/vendor/stage-kit");
const {
  CUTE_PAPER_MODES,
  buildCutePaperVsStageHtml,
  buildCutePaperVsStoryboard,
} = require("../lib/cute-paper-engine");

function makeRigStub(aspect = 0.8) {
  return {
    canvasAspect: aspect,
    footBaselineNorm: 0.9,
    parts: {
      torso: {
        bones: [{ id: "root" }, { id: "head" }],
      },
    },
  };
}

describe("StageKit comic FX & expression upgrades", () => {
  it("renderComicSpeedLines toggles cleanly and produces polygons", () => {
    const off = StageKit.renderComicSpeedLines(null, 0.5, { active: false });
    assert.equal(off.active, false);
    assert.equal(off.svgMarkup, "");

    const el = { innerHTML: "" };
    const on = StageKit.renderComicSpeedLines(el, 0.5, { active: true, lineCount: 20, fps: 12 });
    assert.equal(on.active, true);
    assert.equal(on.lineCount, 20);
    assert.match(el.innerHTML, /<polygon /);
  });

  it("renderComicSteamBlast renders organic multi-lobe puffs and overshoot badge inside window", () => {
    const off = StageKit.renderComicSteamBlast(null, 0.1, { startSec: 1.0, endSec: 4.0 });
    assert.equal(off.active, false);

    const el = { innerHTML: "" };
    const mid = StageKit.renderComicSteamBlast(el, 2.2, {
      startSec: 1.0,
      endSec: 4.0,
      fromX: 200,
      fromY: 820,
      toX: 520,
      toY: 790,
      badgeText: "212°F!",
    });
    assert.equal(mid.active, true);
    assert.ok(mid.progress > 0.3 && mid.progress < 0.5);
    assert.match(el.innerHTML, /212°F!/);
    assert.match(el.innerHTML, /<polygon /);
    assert.match(el.innerHTML, /<circle /);
  });

  it("renderComicCutawayBubble renders step cards, droplets, and pointer tail", () => {
    const off = StageKit.renderComicCutawayBubble(null, 0.2, { startSec: 1.5, endSec: 5.0 });
    assert.equal(off.active, false);

    const el = { innerHTML: "" };
    const on = StageKit.renderComicCutawayBubble(el, 3.0, {
      startSec: 1.5,
      endSec: 5.0,
      title: "BEETLE LAB",
      badge: "REAL SCIENCE",
      steps: [
        { label: "2 TANKS", sub: "Fuel", color: "#8ad7f5" },
        { label: "ENZYMES", sub: "Mix", color: "#ffe074" },
        { label: "212°F JET", sub: "Pulse", color: "#ff8c52" },
      ],
    });
    assert.equal(on.active, true);
    assert.match(el.innerHTML, /BEETLE LAB/);
    assert.match(el.innerHTML, /2 TANKS/);
    assert.match(el.innerHTML, /ENZYMES/);
    assert.match(el.innerHTML, /212°F JET/);
    assert.match(el.innerHTML, /REAL SCIENCE/);
  });

  it("stepExpression renders jawDropMouth only on shocked/hit and sparkles on smug", () => {
    const calm = StageKit.stepExpression(null, null, 1.0, {
      actorId: "toad",
      state: "calm",
      showMouth: false,
      jawDropMouth: true,
      recordTelemetry: false,
    });
    assert.doesNotMatch(calm.svgMarkup, /#5c1c1a/);

    const shocked = StageKit.stepExpression(null, null, 1.0, {
      actorId: "toad",
      state: "shocked",
      showMouth: false,
      jawDropMouth: true,
      recordTelemetry: false,
    });
    assert.match(shocked.svgMarkup, /#5c1c1a/);
    assert.match(shocked.svgMarkup, /#f08088/);

    const smug = StageKit.stepExpression(null, null, 1.0, {
      actorId: "beetle",
      state: "smug",
      celebrateSparkles: true,
      recordTelemetry: false,
    });
    assert.match(smug.svgMarkup, /rotate\(/);
  });
});

describe("cute-paper-engine reusable VS builder", () => {
  const cast = [
    { id: "beetle", family: "hexapod", medium: "ground", temperament: "wired", seed: 1, locomotion: "ground-walker", baseWidthPx: 215, canvasW: 420, specStrength: 0.28, shininess: 24, stridePx: 46, liftPx: 14, duty: 0.56, restSpanPx: 44, footRadiusPx: 6, bodyShadowScale: 0.88, rig: makeRigStub(0.75) },
    { id: "toad", family: "hopper", medium: "ground", temperament: "heavy", seed: 2, locomotion: "ground-walker", baseWidthPx: 285, canvasW: 460, specStrength: 0.1, shininess: 16, stridePx: 68, liftPx: 22, duty: 0.62, restSpanPx: 58, footRadiusPx: 11, bodyShadowScale: 1.0, hasTongueSpring: true, rig: makeRigStub(0.85) },
  ];

  it("generates syntactically valid stage HTML across all 4 modes with no inline style attributes", () => {
    for (const mode of CUTE_PAPER_MODES) {
      const html = buildCutePaperVsStageHtml({
        mode,
        title: `Test ${mode}`,
        durationSec: 5.5,
        cast,
        sceneMap: { lighting: { rimDir: [-0.6, -0.7] } },
      });
      assert.match(html, /<!-- cute-paper-engine v1\.0/);
      assert.match(html, /renderComicSpeedLines/);
      assert.match(html, /renderComicSteamBlast/);
      assert.match(html, /renderComicCutawayBubble/);
      assert.doesNotMatch(html, /\sstyle="/i);
      const match = html.match(/<script>([\s\S]*?)<\/script>/);
      assert.ok(match && match[1], `Missing inline script for mode ${mode}`);
      assert.doesNotThrow(() => new vm.Script(match[1], { filename: `${mode}.js` }));
    }
  });

  it("buildCutePaperVsStoryboard uses proper voice, burned-in captions, no promo outro, and 10+ tags", () => {
    const sb = buildCutePaperVsStoryboard({
      id: "short-test-vs",
      title: "Test VS Short",
      format: "9:16",
      tags: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"],
      scenes: [{ id: "s01", durationSec: 5 }],
    });
    assert.equal(sb.voice.mode, "cloned");
    assert.equal(sb.voice.voiceId, "narrator");
    assert.equal(sb.voice.engine, "chatterbox");
    assert.equal(sb.captions.burnIn, true);
    assert.equal(sb.captions.style, "shorts-pop");
    assert.equal(sb.subtitles, undefined);
    assert.equal(sb.outro, null);
    assert.equal(sb.closingLoop.enabled, false);
    assert.ok(sb.tags.length >= 10);
    assert.equal(sb.lifeRules.enforcePhysicsFluidity, true);
    assert.equal(sb.lifeRules.enforceCraftSoul, true);
  });
});
