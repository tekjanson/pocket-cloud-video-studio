"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const StageKit = require("../public/vendor/stage-kit");
const {
  PAPER_STORY_MODES,
  buildPaperStoryStageHtml,
  buildPaperStoryStoryboard,
} = require("../lib/paper-story-engine");

function makeRigStub(aspect = 0.85, extra = {}) {
  return {
    canvasAspect: aspect,
    footBaselineNorm: 0.90,
    parts: Object.assign({
      torso: { bones: [{ id: "pelvis" }, { id: "spine" }, { id: "head" }] },
      tail: { bones: [{ id: "tail-0" }, { id: "tail-1" }, { id: "tail-2" }] },
    }, extra),
  };
}

describe("StageKit paintedEyes & renderPaperSnowfall", () => {
  it("stepExpression paintedEyes preserves painted faces (no opaque sclera circle) and adds blush/sparkles", () => {
    const calm = StageKit.stepExpression(null, null, 1.0, {
      actorId: "fox", state: "calm", paintedEyes: true, recordTelemetry: false,
    });
    assert.doesNotMatch(calm.svgMarkup, /#fffdf7/); // No stamped white sclera circle!
    assert.match(calm.svgMarkup, /#ffffff/); // Tiny glistening catchlight!

    const smug = StageKit.stepExpression(null, null, 1.0, {
      actorId: "fox", state: "smug", paintedEyes: true, celebrateSparkles: true, recordTelemetry: false,
    });
    assert.match(smug.svgMarkup, /#ffd95a/);
    assert.match(smug.svgMarkup, /rotate\(/);
  });

  it("renderPaperSnowfall outputs soft falling cut-paper snowflakes and golden motes", () => {
    const el = { innerHTML: "" };
    const r = StageKit.renderPaperSnowfall(el, 2.4, { count: 18, color: "#fffaf0" });
    assert.equal(r.count, 18);
    assert.match(el.innerHTML, /<circle /);
  });
});

describe("paper-story-engine reusable Christmas/story Shorts builder", () => {
  const cast = [
    { id: "fox", role: "spotlight", anatomy: "quadruped", family: "quadruped", temperament: "calm", seed: 11, locomotion: "ground-walker", baseWidthPx: 255, canvasW: 440, stridePx: 52, liftPx: 18, duty: 0.60, rig: makeRigStub(0.84) },
    { id: "robin", role: "partner", anatomy: "raptor", family: "raptor", temperament: "wired", seed: 37, locomotion: "flyer", baseWidthPx: 145, canvasW: 340, stridePx: 40, liftPx: 14, duty: 0.58, rig: makeRigStub(0.86) },
  ];

  it("generates syntactically valid stage HTML across all 4 modes with zero inline style attributes", () => {
    for (const mode of PAPER_STORY_MODES) {
      const html = buildPaperStoryStageHtml({ mode, title: `Xmas ${mode}`, durationSec: 6.0, cast });
      assert.match(html, /<!-- paper-story-engine v1\.0/);
      assert.match(html, /renderPaperSnowfall/);
      assert.match(html, /stepExpression/);
      assert.match(html, /stepWorldProp/);
      assert.doesNotMatch(html, /\sstyle="/i);
      const m = html.match(/<script>([\s\S]*?)<\/script>/);
      assert.ok(m && m[1]);
      assert.doesNotThrow(() => new vm.Script(m[1], { filename: `${mode}.js` }));
    }
  });

  it("buildPaperStoryStoryboard enforces cloned narrator voice, burned-in captions, no promo outro, and bte-adventure music", () => {
    const sb = buildPaperStoryStoryboard({
      id: "short-xmas-paper-star",
      title: "The Crooked Paper Star",
      tags: ["christmas", "story", "paper craft", "fox", "robin", "shorts", "cozy", "holiday", "heartwarming", "100% Agentic", "AgenticAI"],
      scenes: [{ id: "s01", durationSec: 5.8 }],
    });
    assert.equal(sb.voice.mode, "cloned");
    assert.equal(sb.voice.voiceId, "narrator");
    assert.equal(sb.voice.speed, 0.78);
    assert.equal(sb.captions.burnIn, true);
    assert.equal(sb.captions.style, "shorts-pop");
    assert.equal(sb.outro, null);
    assert.equal(sb.music.track, "bte-adventure.wav");
    assert.ok(sb.tags.length >= 10);
  });
});
