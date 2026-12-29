"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const aquariumSeries = require("../lib/aquarium-series");
const { evaluateSceneLifeRules } = require("../lib/life-rules");

// Minimal valid 1x1 transparent PNG bytes served offline for fast deterministic smoke checks.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

function findPlaywrightChromium() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    "playwright",
    path.resolve(__dirname, "..", "..", "..", "..", "Waymark", "node_modules", "playwright"),
    path.resolve(__dirname, "..", "..", "..", "..", "Waymark", "node_modules", "@playwright", "test"),
    path.join(os.homedir(), "Documents", "Code", "Waymark", "node_modules", "playwright"),
    path.join(os.homedir(), "Waymark", "node_modules", "playwright"),
    path.join(os.homedir(), ".local/share/playwright/node_modules/playwright"),
  ].filter(Boolean);
  for (const modPath of candidates) {
    try {
      const pw = require(modPath);
      const chromium = pw && (pw.chromium || (pw.default && pw.default.chromium));
      if (chromium) return chromium;
    } catch {}
  }
  return null;
}

function findChromiumExecutable() {
  const cacheDir = path.join(os.homedir(), ".cache/ms-playwright");
  if (!fs.existsSync(cacheDir)) return undefined;
  for (const entry of fs.readdirSync(cacheDir).sort().reverse()) {
    for (const sub of [
      "chrome-headless-shell-linux64/chrome-headless-shell",
      "chrome-linux/headless_shell",
      "chrome-linux64/chrome",
      "chrome-linux/chrome",
    ]) {
      const exe = path.join(cacheDir, entry, sub);
      if (fs.existsSync(exe)) return exe;
    }
  }
  return undefined;
}

test("Living Animation v3 smoke test: 5 parallax layers, unique phaseSeeds, spotlight travel, and calm listener stillness", async (t) => {
  const chromium = findPlaywrightChromium();
  if (!chromium) {
    t.skip("Playwright Chromium not installed in this environment");
    return;
  }

  const stageKitSrc = fs.readFileSync(path.join(__dirname, "../public/vendor/stage-kit.js"), "utf8");
  const sk = aquariumSeries.DAD_JOKE_BANK[0];
  const sceneHtml = aquariumSeries.generateAquariumSceneHtml(
    { ...sk, id: "s01-fish-scales", isOutro: false },
    { format: "9:16" }
  );

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    if (urlPath === "/" || urlPath === "/scene.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(sceneHtml);
    }
    if (urlPath === "/vendor/stage-kit.js") {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
      return res.end(stageKitSrc);
    }
    if (urlPath.startsWith("/assets/")) {
      res.writeHead(200, { "Content-Type": urlPath.endsWith(".jpg") ? "image/jpeg" : "image/png" });
      return res.end(TINY_PNG);
    }
    res.writeHead(404);
    return res.end("not found");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const executablePath = findChromiumExecutable();

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        "--enable-unsafe-swiftshader",
      ],
    });
    const page = await browser.newPage({ viewport: { width: 720, height: 1280 } });
    await page.addInitScript(() => {
      window.__DURATION__ = 5.8;
      window.__WORDS__ = [
        { word: "clownfish", start: 0.2, end: 0.7 },
        { word: "scales", start: 4.3, end: 4.9 },
      ];
    });
    await page.goto(`http://127.0.0.1:${port}/scene.html`, { waitUntil: "domcontentloaded" });

    const snap = await page.evaluate(async () => {
      window.StageKit.resetStageTelemetry();
      await window.__init();

      const samples = [];
      for (const sec of [0.2, 1.5, 3.2, 4.6]) {
        window.__seek(sec, sec / 5.8);
        const layerTfs = {};
        for (const lid of ["layerBgFar", "layerMidBack", "layerStage", "layerBubbles", "layerFgFrame"]) {
          const el = document.getElementById(lid);
          layerTfs[lid] = el ? el.style.transform : "";
        }
        const yetiLegs = {
          left: document.querySelector('#yeticrabActor [data-bone="legs-left"]')?.getAttribute("data-bone-rot") || "",
          right: document.querySelector('#yeticrabActor [data-bone="legs-right"]')?.getAttribute("data-bone-rot") || "",
        };
        samples.push({ sec, layerTfs, yetiLegs });
      }
      return {
        tel: window.StageKit.getStageTelemetry(),
        samples,
        roles: Array.from(document.querySelectorAll("[data-actor]")).map((el) => ({
          id: el.getAttribute("data-actor"),
          kind: el.getAttribute("data-actor-kind") || "",
          role: el.getAttribute("data-actor-role") || "",
          anatomy: el.getAttribute("data-anatomy") || "",
          depthPlane: el.getAttribute("data-depth-plane") || "",
          boneCount: el.querySelectorAll("[data-bone]").length,
        })),
      };
    });

    // 1. Assert 5 independent parallax planes with real depth spread and distinct transforms
    const layers = Object.values(snap.tel.parallaxLayers || {});
    assert.equal(layers.length, 5, `expected 5 parallax layers, got ${layers.length}`);
    const pVals = layers.map((l) => Number(l.parallax));
    const spread = Math.max(...pVals) - Math.min(...pVals);
    assert.ok(spread >= 1.2, `expected parallaxSpread >= 1.2, got ${spread}`);
    const midTransforms = Object.values(snap.samples[2].layerTfs);
    assert.equal(new Set(midTransforms).size, 5, `expected 5 distinct layer transforms, got ${JSON.stringify(midTransforms)}`);

    // 2. Assert every creature has a unique phaseSeed (zero unison clock)
    const tracks = snap.tel.actorTracks || {};
    const seeds = Object.values(tracks).map((tr) => Number(tr.phaseSeed));
    assert.ok(seeds.length >= 6, `expected >= 6 actor tracks, got ${seeds.length}`);
    assert.equal(new Set(seeds).size, seeds.length, `expected unique phaseSeeds, got ${seeds.join(",")}`);

    // 3. Assert spotlight clownfish travels >= 100px while listening yeti-crab plants its walking legs
    assert.ok(
      Number(tracks.clownfish.travelPx) >= 100,
      `expected spotlight clownfish travelPx >= 100, got ${tracks.clownfish.travelPx}`
    );
    const idleSample = snap.samples.find((s) => s.sec === 1.5);
    assert.equal(Number(idleSample.yetiLegs.left), 0, `expected listening yeti-crab legs-left planted at 0deg, got ${idleSample.yetiLegs.left}`);
    assert.equal(Number(idleSample.yetiLegs.right), 0, `expected listening yeti-crab legs-right planted at 0deg, got ${idleSample.yetiLegs.right}`);

    // 4. Feed observed telemetry into evaluateSceneLifeRules and confirm 0 violations
    const meshes = Object.values(snap.tel.meshes || {});
    const rigs = snap.tel.rigs || {};
    const actorLifeProfiles = snap.roles.map((r) => {
      const rigRec = rigs[r.id];
      const rigBones = rigRec ? Object.entries(rigRec.bones || {}) : [];
      const movingBoneIds = rigBones
        .filter(([, b]) => Math.abs((b.maxRot || 0) - (b.minRot || 0)) >= 1.0)
        .map(([bid]) => bid);
      const staticBoneIds = rigBones
        .filter(([, b]) => Math.abs((b.maxRot || 0) - (b.minRot || 0)) < 1.0)
        .map(([bid]) => bid);
      const actorMeshes = meshes.filter((m) => m.actorId === r.id);
      const meshModes = Array.from(new Set(actorMeshes.flatMap((m) => m.modes || [])));
      const trackRec = tracks[r.id];
      return {
        id: r.id,
        kind: r.kind,
        role: r.role,
        anatomy: r.anatomy,
        depthPlane: r.depthPlane,
        boneCount: r.boneCount,
        boneIds: rigBones.map(([bid]) => bid),
        movingBoneCount: movingBoneIds.length,
        movingBoneIds,
        staticBoneIds,
        meshModes,
        effectiveDof: movingBoneIds.length + meshModes.length + (trackRec && trackRec.travelPx >= 14 ? 1 : 0),
        hasFollowThrough: movingBoneIds.length >= 2 || meshModes.length >= 2,
        travelPx: trackRec ? trackRec.travelPx : 0,
        phaseSignature: trackRec ? trackRec.phaseSeed : null,
      };
    });

    const evalRes = evaluateSceneLifeRules({
      scene: { id: "s01-fish-scales" },
      dom: {
        actorCount: actorLifeProfiles.length,
        ecosystemCount: Object.keys(snap.tel.ecosystems || {}).length,
        livingEntityCount: actorLifeProfiles.length + Object.keys(snap.tel.ecosystems || {}).length,
        interactionCount: Object.values(snap.tel.interactions || {}).filter((it) => it.active).length,
        depthPlanes: snap.tel.depthPlanes || [],
        parallaxLayerCount: layers.length,
        parallaxSpread: spread,
        unisonSyncScore: 0,
        trueArticulatedBoneCount: actorLifeProfiles.reduce((s, p) => s + p.movingBoneCount, 0),
        activeMeshCount: meshes.filter((m) => m.maxDisplacementPx >= 1.5).length,
        maxMeshDisplacementPx: Math.max(...meshes.map((m) => m.maxDisplacementPx || 0)),
        actorLifeProfiles,
      },
      frames: { burstChecked: true, internalDeformVariance: 0.25, burstMeanDiff: 0.45 },
      storyboard: { lifeRules: { enforce: true, enforceJointArticulation: true, minHeroDof: 5 } },
    });
    assert.equal(evalRes.checks.length, 0, `expected 0 life-rule violations, got ${JSON.stringify(evalRes.checks)}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    await new Promise((resolve) => server.close(() => resolve()));
  }
});
