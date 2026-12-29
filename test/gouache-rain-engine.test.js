"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const StageKit = require("../public/vendor/stage-kit");
const {
  GOUACHE_RAIN_MODES,
  DEFAULT_GOUACHE_LIFE_RULES,
  buildGouacheRainStageHtml,
  buildGouacheRainStoryboard,
} = require("../lib/gouache-rain-engine");

function makeRigStub(aspect = 0.86, extra = {}) {
  return {
    canvasAspect: aspect,
    footBaselineNorm: 0.90,
    parts: Object.assign({
      torso: { bones: [{ id: "pelvis" }, { id: "spine" }, { id: "head" }] },
      tail: { bones: [{ id: "tail-0" }, { id: "tail-1" }, { id: "tail-2" }] },
    }, extra),
  };
}

function makeMockCanvas(width = 720, height = 1280) {
  const calls = { strokes: 0, rects: 0, ellipses: 0, clears: 0 };
  const ctx = {
    clearRect() { calls.clears++; },
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
    moveTo() {},
    lineTo() {},
    stroke() { calls.strokes++; },
    fillRect() { calls.rects++; },
    ellipse() { calls.ellipses++; },
  };
  return {
    width,
    height,
    calls,
    getContext(kind) { return kind === "2d" ? ctx : null; },
  };
}

describe("StageKit renderGouacheRain & renderPuddleReflections", () => {
  it("renderGouacheRain is safe without 2D context and draws rain streaks + splashes on Canvas2D", () => {
    const noop = StageKit.renderGouacheRain(null, 1.5, { count: 40, splashCount: 8 });
    assert.equal(noop.count, 40);
    assert.equal(noop.splashCount, 8);
    assert.equal(noop.drawn, false);

    const cv = makeMockCanvas();
    const res = StageKit.renderGouacheRain(cv, 2.3, {
      count: 60,
      splashCount: 12,
      lightZones: [{ xNorm: 0.5, yNorm: 0.44, radiusNorm: 0.35 }],
    });
    assert.equal(res.drawn, true);
    assert.equal(cv.calls.clears, 1);
    assert.equal(cv.calls.ellipses, 12);
    assert.equal(cv.calls.strokes, 72);
  });

  it("renderPuddleReflections is safe without 2D context and draws light + actor reflections", () => {
    const noop = StageKit.renderPuddleReflections(null, 0.8, { lights: [{ xNorm: 0.5 }], actors: [{ worldX: 200, footY: 960 }] });
    assert.equal(noop.lightCount, 1);
    assert.equal(noop.actorCount, 1);
    assert.equal(noop.drawn, false);

    const cv = makeMockCanvas();
    const res = StageKit.renderPuddleReflections(cv, 1.1, {
      waterlineYNorm: 0.72,
      lights: [{ xNorm: 0.5, widthNorm: 0.25, color: [255, 210, 120], strength: 0.34 }],
      actors: [{ worldX: 280, footY: 980, widthPx: 140, heightPx: 160 }],
    });
    assert.equal(res.drawn, true);
    assert.equal(cv.calls.clears, 1);
    assert.ok(cv.calls.rects > 30);
  });
});

describe("gouache-rain-engine reusable wet-gouache 2D Shorts builder", () => {
  const cast = [
    { id: "cat", role: "spotlight", anatomy: "quadruped", family: "quadruped", temperament: "calm", seed: 13, locomotion: "ground-walker", baseWidthPx: 225, canvasW: 420, stridePx: 48, liftPx: 16, duty: 0.60, rig: makeRigStub(0.84) },
    { id: "sparrow", role: "partner", anatomy: "bird", family: "raptor", temperament: "wired", seed: 29, locomotion: "flyer", baseWidthPx: 140, canvasW: 340, stridePx: 38, liftPx: 14, duty: 0.58, rig: makeRigStub(0.86) },
  ];

  it("generates syntactically valid stage HTML across all 5 modes with zero inline style attributes", () => {
    for (const mode of GOUACHE_RAIN_MODES) {
      const html = buildGouacheRainStageHtml({ mode, title: `Gouache ${mode}`, durationSec: 6.0, cast });
      assert.match(html, /<!-- gouache-rain-engine v1\.0/);
      assert.match(html, /renderGouacheRain/);
      assert.match(html, /renderPuddleReflections/);
      assert.match(html, /stepExpression/);
      assert.match(html, /stepWorldProp/);
      assert.doesNotMatch(html, /\sstyle="/i);
      const m = html.match(/<script>([\s\S]*?)<\/script>/);
      assert.ok(m && m[1]);
      assert.doesNotThrow(() => new vm.Script(m[1], { filename: `${mode}.js` }));
    }
  });

  it("buildGouacheRainStoryboard enforces cloned narrator voice, shorts-pop captions, cozy-mystery.wav, zero outro, and lifeRules", () => {
    const sb = buildGouacheRainStoryboard({
      id: "exp-2d-gouache-ghost-light",
      title: "3 Reasons Empty Theaters Never Turn Off This Bulb",
      scenes: [{ id: "s01-rainy-hook", durationSec: 5.5 }],
    });
    assert.equal(sb.voice.mode, "cloned");
    assert.equal(sb.voice.voiceId, "narrator");
    assert.equal(sb.voice.speed, 0.96);
    assert.equal(sb.captions.burnIn, true);
    assert.equal(sb.captions.style, "shorts-pop");
    assert.equal(sb.outro, null);
    assert.equal(sb.closingLoop.enabled, false);
    assert.equal(sb.music.track, "cozy-mystery.wav");
    assert.deepEqual(sb.lifeRules, DEFAULT_GOUACHE_LIFE_RULES);
    assert.deepEqual(sb.styleLock.allowedVisualTypes, ["motion-html"]);
  });
});
