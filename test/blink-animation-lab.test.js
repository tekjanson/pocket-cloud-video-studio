"use strict";

const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { test } = require("node:test");

const { createProjectStore } = require("../lib/project-store");
const {
  BLINK_LAB_PROJECT_ID,
  BLINK_LAB_SCENES,
  syncBlinkAnimationLab,
} = require("../lib/blink-animation-lab");
const { getAnatomyBlueprint } = require("../lib/articulation-engine");
const { buildManualSceneHtml } = require("../lib/manual-scene-compiler");
const { createVideoStudioApp } = require("../server");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function httpJson(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, opts, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(body || "{}") });
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

test("hero_humanoid_25d blueprint bends knees forward and flips scarf behind back", () => {
  const bp = getAnatomyBlueprint("hero_humanoid_25d");
  const farLeg = bp.layers.find((l) => l.id === "far-leg");
  const nearLeg = bp.layers.find((l) => l.id === "near-leg");
  const scarf = bp.layers.find((l) => l.id === "scarf");
  assert.strictEqual(farLeg.bendDir, -1, "far-leg must bend forward (bendDir: -1)");
  assert.strictEqual(nearLeg.bendDir, -1, "near-leg must bend forward (bendDir: -1)");
  assert.strictEqual(scarf.flipLocalX, true, "scarf must flipLocalX so it streams behind hero");
});

test("syncBlinkAnimationLab imports all assets, compiles 20 clean biome scenes, and preserves animation overrides", () => {
  const dataDir = makeTempDir("vs-blink-lab-");
  try {
    const store = createProjectStore({ dataDir });
    const res1 = syncBlinkAnimationLab({ store });
    assert.strictEqual(res1.ok, true);
    assert.strictEqual(res1.projectId, BLINK_LAB_PROJECT_ID);
    assert.strictEqual(res1.sceneCount, 20);
    assert.strictEqual(res1.imported.rigs, 6);
    assert.strictEqual(res1.imported.sprites, 20);
    assert.strictEqual(res1.imported.biomes, 11);
    assert.strictEqual(res1.imported.skipped.length, 0, `Unexpected skipped imports: ${JSON.stringify(res1.imported.skipped)}`);

    const proj = store.getProject(BLINK_LAB_PROJECT_ID);
    assert.ok(proj, "Project should exist after sync");
    assert.strictEqual(proj.storyboard.scenes.length, 20);

    const expectedTrain = [
      "train-hero-idle",
      "train-hero-run",
      "train-hero-jump-glide",
      "train-hero-slash",
      "train-hero-blink",
      "train-boss-steward",
      "train-moth-hover",
      "train-enemy-strike",
    ];
    for (const id of expectedTrain) {
      assert.ok(BLINK_LAB_SCENES.some((s) => s.sceneId === id), `Missing training scene ${id}`);
    }

    for (const sc of BLINK_LAB_SCENES) {
      assert.strictEqual(sc.backdrop.mode, "biome", `${sc.sceneId} should use clean biome backdrop`);
      const htmlPath = path.join(proj.assetsDir, `manual-${sc.sceneId}.html`);
      assert.ok(fs.existsSync(htmlPath), `Missing compiled HTML: ${htmlPath}`);
      const html = fs.readFileSync(htmlPath, "utf8");
      assert.ok(html.includes("window.__init"), `${sc.sceneId} missing __init`);
      assert.ok(html.includes("window.__seek"), `${sc.sceneId} missing __seek`);
      assert.ok(html.includes("SK.getAnimationOverrides"), `${sc.sceneId} missing override hook`);
      assert.ok(html.includes("drawBlinkHeldWeapon"), `${sc.sceneId} missing drawBlinkHeldWeapon`);
      assert.ok(html.includes("prop-glider-harness.png"), `${sc.sceneId} missing painted glider harness`);
    }

    // Save a manual override and verify re-sync preserves it completely
    store.saveSceneAnimationOverrides(BLINK_LAB_PROJECT_ID, "hero-marcy-full", {
      actors: {
        "hero-marcy": {
          timing: { timeScale: 1.45 },
          physics: { bobGain: 1.3 },
        },
      },
    });
    const res2 = syncBlinkAnimationLab({ store });
    assert.strictEqual(res2.sceneCount, 20);
    const ov = store.getAnimationOverrides(BLINK_LAB_PROJECT_ID);
    assert.strictEqual(ov.scenes["hero-marcy-full"].actors["hero-marcy"].timing.timeScale, 1.45);
    assert.strictEqual(ov.scenes["hero-marcy-full"].actors["hero-marcy"].physics.bobGain, 1.3);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("manual-scene-compiler emits distinct motionProfile handlers for showcase, isolated training, boss, moth, and enemy reels", () => {
  const profiles = [
    "hero-showcase",
    "hero-idle",
    "hero-run",
    "hero-slash",
    "hero-blink",
    "hero-idle-run",
    "hero-combat",
    "hero-jump-glide",
    "steward-boss",
    "moth-hover",
    "enemy-patrol-strike",
    "boss-sprite-cycle",
  ];
  for (const motionProfile of profiles) {
    const html = buildManualSceneHtml({
      sceneId: `test-${motionProfile}`,
      title: `Test ${motionProfile}`,
      durationSec: 6,
      actors: [
        {
          id: "actor-1",
          kind: motionProfile.includes("sprite") || motionProfile === "enemy-patrol-strike" ? "blink-sprite" : "rig",
          spriteRelPath: "blink/enemy-brute-anim.png",
          rigRelPath: "rigs/hero-marcy-rig.json",
          motionProfile,
        },
      ],
    });
    assert.ok(html.includes(`"motionProfile":"${motionProfile}"`), `Missing motionProfile ${motionProfile} in compiled HTML`);
    assert.ok(html.includes("applyRigProfileMotion"), "Missing applyRigProfileMotion helper");
  }
});

test("POST /api/manual/blink-animation-lab/sync returns 200 with 20 scenes", async () => {
  const dataDir = makeTempDir("vs-blink-lab-http-");
  const app = createVideoStudioApp({ dataDir, port: 0, basePath: "", disablePipelineRunner: true });
  const { port } = await app.start();
  try {
    const out = await httpJson(`http://127.0.0.1:${port}/api/manual/blink-animation-lab/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    assert.strictEqual(out.status, 200);
    assert.strictEqual(out.data.ok, true);
    assert.strictEqual(out.data.projectId, BLINK_LAB_PROJECT_ID);
    assert.strictEqual(out.data.sceneCount, 20);
    assert.strictEqual(out.data.imported.rigs, 6);
    assert.strictEqual(out.data.imported.sprites, 20);
    assert.strictEqual(out.data.imported.biomes, 11);
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
