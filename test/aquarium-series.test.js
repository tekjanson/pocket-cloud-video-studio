"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it } = require("node:test");

const { ensureSfxPack } = require("../lib/sfx-engine");
const { auditStoryboard } = require("../lib/consistency-auditor");
const { createProjectStore } = require("../lib/project-store");
const aquariumSeries = require("../lib/aquarium-series");

function makeTmpDir(prefix = "aq-series-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe("Aquarium Dad-Joke Comedy Series ('Tank Comedy Night')", () => {
  it("synthesizes non-empty rimshot.wav and bubbles.wav comedy Foley", () => {
    const tmp = makeTmpDir();
    try {
      const pack = ensureSfxPack(tmp, "ffmpeg");
      assert.ok(pack.rimshot && fs.existsSync(pack.rimshot), "rimshot.wav must be generated");
      assert.ok(pack.bubbles && fs.existsSync(pack.bubbles), "bubbles.wav must be generated");
      assert.ok(fs.statSync(pack.rimshot).size > 20000, "rimshot.wav should contain PCM audio");
      assert.ok(fs.statSync(pack.bubbles).size > 20000, "bubbles.wav should contain PCM audio");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("enforces cute dad-joke-only humor policy", () => {
    const good = aquariumSeries.auditAquariumComedySketch(aquariumSeries.DAD_JOKE_BANK.slice(0, 4));
    assert.equal(good.ok, true, `expected bank jokes to pass: ${JSON.stringify(good.checks)}`);
    assert.equal(good.failCount, 0);

    const bad = aquariumSeries.auditAquariumComedySketch([
      {
        id: "snarky",
        zone: "wide",
        speaker: "clownfish",
        setup: "Why pay for bad jokes?",
        punchline: "You are an idiot.",
        narration: "Stop paying for stupid humor.",
      },
    ]);
    assert.equal(bad.ok, false);
    assert.ok(bad.failCount >= 1);

    const missing = aquariumSeries.auditAquariumComedySketch([
      {
        id: "empty-punch",
        zone: "wide",
        speaker: "clownfish",
        setup: "A fish walks in...",
        punchline: "",
        narration: "A fish walks in.",
      },
    ]);
    assert.equal(missing.ok, false);
  });

  it("builds a full shared-tank episode that passes storyboard audit with 4 tank zones", () => {
    const tmp = makeTmpDir();
    try {
      const dataDir = path.join(tmp, "data");
      const seriesDir = path.join(dataDir, "series", aquariumSeries.AQUARIUM_SERIES_ID);
      const seriesAssets = path.join(seriesDir, "assets");
      fs.mkdirSync(seriesAssets, { recursive: true });
      // Write minimal fixture files so asset presence checks work deterministically.
      for (const fname of aquariumSeries.REQUIRED_SERIES_ASSETS) {
        if (fname.endsWith(".json")) {
          fs.writeFileSync(path.join(seriesAssets, fname), JSON.stringify({ parts: [] }), "utf8");
        } else {
          fs.writeFileSync(path.join(seriesAssets, fname), Buffer.alloc(16, 1));
        }
      }

      const store = createProjectStore({ dataDir });
      const ep1 = aquariumSeries.scaffoldAquariumEpisode({
        store,
        seriesDir,
        episodeNumber: 1,
        projectId: "aq-ep01-test",
        brand: {
          githubHandle: "example",
          repoUrl: "https://github.com/example/pocket-cloud-video-studio",
        },
        defaultLinks: [
          { label: "Blog", url: "https://example.com/waymark/public/10E2JZM0eBqKatngdUz8bPd0Tq586752ekesMk4bU0mg" },
        ],
      });

      assert.equal(ep1.ok, true);
      // 9:16 Shorts end on the payoff: no GitHub/subscribe outro scene (retention + publish gate).
      assert.equal(ep1.storyboard.scenes.length, 4);
      assert.equal(ep1.storyboard.closingLoop.enabled, false);
      assert.ok(!ep1.storyboard.scenes.some((sc) => /-outro$/.test(sc.id)));
      assert.equal(ep1.storyboard.series.id, aquariumSeries.AQUARIUM_SERIES_ID);
      assert.equal(ep1.storyboard.series.humorPolicy, aquariumSeries.AQUARIUM_HUMOR_POLICY);
      assert.equal(ep1.assets.ready, true);

      const distinctBgs = new Set(ep1.storyboard.scenes.map((s) => s.visual.bgImage));
      assert.ok(distinctBgs.size >= 4, `expected >=4 tank zone plates, got ${distinctBgs.size}`);

      // Verify every generated HTML contains all 8 creatures & LivingMesh/Rig wiring.
      for (const fname of ep1.writtenHtml) {
        const html = fs.readFileSync(path.join(ep1.project.assetsDir, fname), "utf8");
        assert.ok(html.includes('data-actor="clownfish"'), `${fname} missing clownfish`);
        assert.ok(html.includes('data-actor="barreleye"'), `${fname} missing barreleye`);
        assert.ok(html.includes('data-actor="dumbo"'), `${fname} missing dumbo`);
        assert.ok(html.includes('data-actor="yeti-crab"'), `${fname} missing yeti-crab`);
        assert.ok(html.includes('data-actor="reef-crab"'), `${fname} missing reef-crab`);
        assert.ok(html.includes('data-actor="mantis-shrimp"'), `${fname} missing mantis-shrimp`);
        assert.ok(html.includes('data-actor="siphonophore"'), `${fname} missing siphonophore`);
        assert.ok(html.includes("createLivingMesh"), `${fname} missing LivingMesh`);
        assert.ok(html.includes("createRig"), `${fname} missing createRig`);
        assert.ok(html.includes("stepParallaxCamera"), `${fname} missing stepParallaxCamera`);
        assert.ok(html.includes("createActorTrack"), `${fname} missing createActorTrack`);
        assert.ok(html.includes("fg-tank-kelp-coral.png"), `${fname} missing foreground kelp/coral frame`);
        assert.ok(html.includes("layerBgFar"), `${fname} missing layerBgFar parallax plane`);
        assert.ok(html.includes("layerMidBack"), `${fname} missing layerMidBack parallax plane`);
        assert.ok(html.includes("layerStage"), `${fname} missing layerStage parallax plane`);
        assert.ok(html.includes("layerBubbles"), `${fname} missing layerBubbles parallax plane`);
        assert.ok(html.includes("layerFgFrame"), `${fname} missing layerFgFrame parallax plane`);
        assert.ok(html.includes("stepInteraction"), `${fname} missing stepInteraction`);
        // Verify every creature has its own distinct phaseSeed (zero shared sine-wave clock)
        const seeds = Array.from(html.matchAll(/phaseSeed:\s*([0-9.]+)/g)).map((m) => m[1]);
        assert.ok(seeds.length >= 6, `${fname} expected >=6 actor phaseSeeds, got ${seeds.length}`);
        assert.equal(new Set(seeds).size, seeds.length, `${fname} reused duplicate phaseSeeds: ${seeds.join(",")}`);
      }

      const audit = auditStoryboard(ep1.storyboard, {
        assetsDir: ep1.project.assetsDir,
        meta: ep1.project,
        brand: {
          githubHandle: "example",
          repoUrl: "https://github.com/example/pocket-cloud-video-studio",
        },
        defaultLinks: [
          { label: "Blog", url: "https://example.com/waymark/public/10E2JZM0eBqKatngdUz8bPd0Tq586752ekesMk4bU0mg" },
        ],
      });
      assert.equal(audit.failCount, 0, `expected 0 storyboard fails, got: ${JSON.stringify(audit.checks.filter((c) => c.severity === "fail"))}`);
      assert.ok(audit.score >= 80, `expected score >= 80, got ${audit.score}`);

      // Episode 2 should pick 4 fresh unused jokes automatically (zero overlap with Ep 1).
      const ep2 = aquariumSeries.scaffoldAquariumEpisode({
        store,
        seriesDir,
        projectId: "aq-ep02-test",
        brand: {
          githubHandle: "example",
          repoUrl: "https://github.com/example/pocket-cloud-video-studio",
        },
      });
      assert.equal(ep2.episode.episodeNumber, 2);
      const overlap = ep2.episode.sketchIds.filter((id) => ep1.episode.sketchIds.includes(id));
      assert.equal(overlap.length, 0, `Ep 2 reused Ep 1 jokes: ${overlap.join(", ")}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
