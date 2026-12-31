"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { extractCameraAndInteractionTrack, generateOmniDirectorReference } = require("../lib/omni-ref-director");

test("extractCameraAndInteractionTrack returns bounded parallax keyframes, shot cuts, and clash window", () => {
  const curves = {
    durationSec: 5.0,
    sampleFps: 15,
    channels: {
      cxNorm: Array.from({ length: 75 }, (_, i) => 0.2 + 0.006 * i),
      vxNorm: Array.from({ length: 75 }, (_, i) => (i >= 30 && i <= 42 ? 0.5 : 0.08)),
    },
    summary: { pitchAmpDeg: 8, meanSpeedNorm: 0.3, burstPeaksSec: [2.1, 2.8] },
  };
  const out = extractCameraAndInteractionTrack(curves, { durationSec: 5.0 });
  assert.equal(out.cameraProfile.parallaxKeyframes.length, 3);
  assert.equal(out.cameraProfile.shotCuts.length, 3);
  assert.ok(out.cameraProfile.shotCuts.every((s) => s.scale <= 1.14));
  assert.ok(out.interactionProfile.clashWindow[0] < out.interactionProfile.clashWindow[1]);
  assert.ok(out.interactionProfile.contactAtSec > 0 && out.interactionProfile.contactAtSec < 5.0);
});

test("generateOmniDirectorReference degrades gracefully when budget cap exceeded or client missing", async () => {
  const noClient = await generateOmniDirectorReference({ prompt: "mouse grabs scorpion" });
  assert.equal(noClient.ok, false);
  assert.equal(noClient.fallbackReason, "omni_client_unavailable");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omni-dir-test-"));
  const overCap = await generateOmniDirectorReference({
    prompt: "mouse grabs scorpion",
    outDir: tmp,
    veoClient: {
      async generateClip() {
        const err = new Error("Monthly cap exceeded");
        err.code = "BUDGET_EXCEEDED";
        throw err;
      },
    },
  });
  assert.equal(overCap.ok, false);
  assert.equal(overCap.fallbackReason, "budget_exceeded");
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("omni-ref-director CLI passes explicit dataDir and batch runner enforces budget & idempotency", async () => {
  const cliSrc = fs.readFileSync(path.join(__dirname, "..", "scripts", "omni-ref-director.mjs"), "utf8");
  assert.match(cliSrc, /createVeoClient\(\{\s*dataDir\s*\}\)/);

  const batchMod = await import("../scripts/omni-director-batch.mjs");
  assert.ok(batchMod.CHOREOGRAPHY_ROSTER.length >= 50);
  assert.equal(batchMod.canAffordNextClip({ monthlyBudgetUsd: 35, remainingUsd: 0.30 }, { reservedUsd: 0, estimateUsd: 0.35 }), false);
  assert.equal(batchMod.canAffordNextClip({ monthlyBudgetUsd: 35, remainingUsd: 1.00 }, { reservedUsd: 0.70, estimateUsd: 0.35 }), false);
  assert.equal(batchMod.canAffordNextClip({ monthlyBudgetUsd: 35, remainingUsd: 1.00 }, { reservedUsd: 0.35, estimateUsd: 0.35 }), true);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omni-batch-skip-"));
  const firstId = batchMod.CHOREOGRAPHY_ROSTER[0].id;
  fs.mkdirSync(path.join(tmp, firstId), { recursive: true });
  fs.writeFileSync(path.join(tmp, firstId, "director-profile.json"), "{}\n", "utf8");
  const pending = batchMod.selectPendingEntries({ outRoot: tmp, limit: 5 });
  assert.ok(!pending.some((p) => p.id === firstId));
  assert.equal(pending.length, 5);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("video-studio server guards /api/omni-directors file allowlist and range streaming", () => {
  const srvSrc = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.match(srvSrc, /\/api\/omni-directors/);
  assert.match(srvSrc, /new Set\(\["omni-ref-poses\.png", "omni-director-ref\.mp4", "director-profile\.json"\]\)/);
  assert.match(srvSrc, /full\.startsWith\(libRoot \+ path\.sep\)/);
  assert.match(srvSrc, /206/);
});

test("omni-director-batch ships dedicated 30-study Blink the End roster", async () => {
  const batchMod = await import("../scripts/omni-director-batch.mjs");
  assert.equal(batchMod.BLINK_ROSTER.length, 30);
  assert.equal(batchMod.selectRoster("blink").length, 30);
  assert.ok(batchMod.BLINK_ROSTER.some((e) => e.id === "blink-marcy-twin-xcombo"));
  assert.ok(batchMod.BLINK_ROSTER.some((e) => e.id === "blink-lightning-rod-execute"));
  assert.ok(batchMod.BLINK_ROSTER.some((e) => e.id === "blink-boss-mrdata-spiral"));
});
