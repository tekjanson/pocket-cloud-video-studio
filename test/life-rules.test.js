"use strict";

const assert = require("assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const {
  ANATOMY_MIN_DOF,
  DEFAULT_LIFE_RULES,
  RULE_EXCEPTION_PRESETS,
  evaluateSceneLifeRules,
  normalizeLifeRules,
  validateStoryboardRuleOverrides,
} = require("../lib/life-rules");
const { normalizeStoryboard } = require("../lib/project-store");
const { auditStoryboard } = require("../lib/consistency-auditor");
const StageKit = require("../public/vendor/stage-kit.js");

test("life-rules exposes defaults, anatomy minimums, and presets", () => {
  const lr = normalizeLifeRules({ enforce: true, minHeroDof: 5 });
  assert.equal(lr.enforce, true);
  assert.equal(lr.minHeroDof, 5);
  assert.equal(lr.maxSceneOverrideRatio, DEFAULT_LIFE_RULES.maxSceneOverrideRatio);
  assert.ok(ANATOMY_MIN_DOF.crustacean.minJoints >= 3);
  assert.ok(Array.isArray(RULE_EXCEPTION_PRESETS["outro-card"].rules));
});

test("evaluateSceneLifeRules catches flat cardboard sprite, loneliness, missing interaction, and flat depth", () => {
  const res = evaluateSceneLifeRules({
    scene: { id: "s01-flat" },
    dom: {
      actorCount: 1,
      ecosystemCount: 0,
      livingEntityCount: 1,
      interactionCount: 0,
      depthPlanes: ["fg"],
      trueArticulatedBoneCount: 0,
      activeMeshCount: 0,
      maxMeshDisplacementPx: 0,
      actorLifeProfiles: [
        {
          id: "fish",
          kind: "hero",
          anatomy: "fish",
          depthPlane: "fg",
          boneCount: 0,
          movingBoneCount: 0,
          meshModes: [],
          effectiveDof: 1,
          hasFollowThrough: false,
        },
      ],
    },
    frames: { burstChecked: true, internalDeformVariance: 0.001, burstMeanDiff: 0.05 },
    storyboard: { lifeRules: { enforce: true } },
  });

  const ids = res.checks.map((c) => c.id);
  assert.ok(ids.includes("vis-cardboard-flat-sprite-s01-flat"), `Expected cardboard check, got ${ids}`);
  assert.ok(ids.includes("vis-dof-insufficient-s01-flat"), `Expected DoF check, got ${ids}`);
  assert.ok(ids.includes("vis-internal-pixel-rigidity-s01-flat"), `Expected rigidity check, got ${ids}`);
  assert.ok(ids.includes("vis-single-actor-loneliness-s01-flat"), `Expected loneliness check, got ${ids}`);
  assert.ok(ids.includes("vis-depth-layer-flat-s01-flat"), `Expected depth check, got ${ids}`);
});

test("evaluateSceneLifeRules enforces crustacean multi-joint articulation and passes full living ecosystem", () => {
  const badCrustacean = evaluateSceneLifeRules({
    scene: { id: "s02-crab" },
    dom: {
      actorCount: 1,
      ecosystemCount: 2,
      livingEntityCount: 3,
      interactionCount: 1,
      depthPlanes: ["bg", "mid", "fg"],
      trueArticulatedBoneCount: 1,
      activeMeshCount: 1,
      maxMeshDisplacementPx: 14,
      actorLifeProfiles: [
        {
          id: "crab",
          kind: "hero",
          anatomy: "crustacean",
          depthPlane: "fg",
          boneCount: 1,
          movingBoneCount: 1,
          meshModes: ["swimWave", "fluidWarp", "softBodyPulse"],
          effectiveDof: 5,
          hasFollowThrough: true,
        },
      ],
    },
    frames: { burstChecked: true, internalDeformVariance: 0.35, burstMeanDiff: 0.6 },
    storyboard: { lifeRules: { enforce: true } },
  });
  assert.ok(
    badCrustacean.checks.some((c) => c.id === "vis-dof-insufficient-s02-crab"),
    "Crustacean with only 1 moving bone should fail minJoints check"
  );

  const goodScene = evaluateSceneLifeRules({
    scene: { id: "s03-alive" },
    dom: {
      actorCount: 2,
      ecosystemCount: 2,
      livingEntityCount: 4,
      interactionCount: 2,
      depthPlanes: ["bg", "mid", "fg"],
      trueArticulatedBoneCount: 5,
      activeMeshCount: 2,
      maxMeshDisplacementPx: 18.5,
      actorLifeProfiles: [
        {
          id: "crab",
          kind: "hero",
          anatomy: "crustacean",
          depthPlane: "fg",
          boneCount: 5,
          movingBoneCount: 5,
          meshModes: ["softBodyPulse"],
          effectiveDof: 6,
          hasFollowThrough: true,
        },
      ],
    },
    frames: { burstChecked: true, internalDeformVariance: 0.42, burstMeanDiff: 0.55 },
    storyboard: { lifeRules: { enforce: true } },
  });
  assert.equal(goodScene.checks.length, 0, `Expected zero issues, got ${JSON.stringify(goodScene.checks)}`);
});

test("validateStoryboardRuleOverrides rejects missing reasons and >40% scene override abuse, allows justified exception", () => {
  const unjustified = validateStoryboardRuleOverrides({
    lifeRules: { enforce: true },
    scenes: [
      { id: "s1", ruleOverrides: [{ ruleId: "vis-single-actor-loneliness", reason: "lazy" }] },
      { id: "s2" },
      { id: "s3" },
    ],
  });
  assert.ok(unjustified.checks.some((c) => c.id.startsWith("rule-override-unjustified-s1")));

  const excessive = validateStoryboardRuleOverrides({
    lifeRules: { enforce: true },
    scenes: [
      { id: "s1", ruleOverrides: [{ preset: "outro-card", reason: "Closing callout needs clarity on GitHub handle." }] },
      { id: "s2", ruleOverrides: [{ preset: "macro-portrait", reason: "Tight close-up framing focuses viewer on eye detail." }] },
      { id: "s3" },
    ],
  });
  assert.ok(excessive.checks.some((c) => c.id === "rule-override-excessive"));

  const valid = evaluateSceneLifeRules({
    scene: {
      id: "s5-outro",
      ruleOverrides: [
        { preset: "outro-card", reason: "Final 5s callout spotlights mascot solo so repo URL remains legible." },
      ],
    },
    dom: {
      actorCount: 1,
      ecosystemCount: 0,
      livingEntityCount: 1,
      interactionCount: 0,
      depthPlanes: ["bg", "mid", "fg"],
      trueArticulatedBoneCount: 3,
      activeMeshCount: 1,
      maxMeshDisplacementPx: 12,
      actorLifeProfiles: [
        {
          id: "crab",
          kind: "hero",
          anatomy: "crustacean",
          depthPlane: "fg",
          boneCount: 3,
          movingBoneCount: 3,
          meshModes: ["softBodyPulse"],
          effectiveDof: 5,
          hasFollowThrough: true,
        },
      ],
    },
    frames: { burstChecked: true, internalDeformVariance: 0.22, burstMeanDiff: 0.45 },
    storyboard: { lifeRules: { enforce: true } },
  });
  assert.equal(valid.checks.length, 0);
  assert.ok(valid.appliedOverrides.length >= 1);
});

test("project-store normalizeStoryboard preserves lifeRules, ruleOverrides, factCheck, and closingLoop flags", () => {
  const sb = normalizeStoryboard({
    title: "Deep Sea V2",
    format: "9:16",
    styleLock: { theme: "dark-studio", scoobyStandard: true, storyStyle: "scooby-cozy" },
    closingLoop: {
      enabled: true,
      githubHandle: "example",
      repoUrl: "https://github.com/example/pocket-cloud-video-studio",
      requireSubscribeCta: true,
      requireIdeaPrompt: true,
    },
    factCheck: { required: true, verified: true, sources: ["https://www.mbari.org/"] },
    lifeRules: { enforce: true, minHeroDof: 4 },
    ruleOverrides: [{ scope: "s05-outro", preset: "outro-card", reason: "Solo closing mascot next to repo banner." }],
    scenes: [
      {
        id: "s01-hook",
        narration: "Look closely at this abyssal crab waving bacteria in its claws.",
        ruleOverrides: [{ ruleId: "vis-no-actor-interaction", reason: "Opening solo tease before companion arrives." }],
      },
    ],
  });

  assert.equal(sb.styleLock.scoobyStandard, true);
  assert.equal(sb.closingLoop.requireSubscribeCta, true);
  assert.equal(sb.closingLoop.requireIdeaPrompt, true);
  assert.equal(sb.factCheck.verified, true);
  assert.equal(sb.lifeRules.enforce, true);
  assert.equal(sb.ruleOverrides.length, 1);
  assert.equal(sb.scenes[0].ruleOverrides.length, 1);

  const auditRes = auditStoryboard({
    title: "Bad Overrides",
    format: "9:16",
    scenes: [
      { id: "s1", narration: "Short opening line.", ruleOverrides: [{ preset: "outro-card", reason: "too short" }] },
      { id: "s2", narration: "Middle line." },
      { id: "s3", narration: "Closing line." },
    ],
  });
  assert.ok(auditRes.checks.some((c) => c.id.startsWith("rule-override-unjustified-s1")));
});

test("StageKit LivingMesh, Rig, and Interaction work deterministically in headless Node and Playwright Chromium", async (t) => {
  // Deterministic Node telemetry checks
  StageKit.resetStageTelemetry();
  const rig = StageKit.createRig(
    {
      getAttribute: (k) => (k === "data-actor" ? "crab" : k === "data-depth-plane" ? "fg" : ""),
      querySelectorAll: () => [],
    },
    { actorId: "crab", depthPlane: "fg" }
  );
  StageKit.cueImpulse(rig, 1.0, { ampDeg: 18 });
  const mesh = StageKit.createLivingMesh(null, null, {
    meshId: "fish-mesh",
    actorId: "barreleye",
    depthPlane: "mid",
    width: 320,
    height: 240,
    modes: [
      { type: "swimWave", ampPx: 18, freqHz: 1.0 },
      { type: "eyeRotateMask", cx: 0.35, cy: 0.35, radius: 0.14, ampDeg: 18, freqHz: 0.8 },
    ],
  });
  const stats = StageKit.stepLivingMesh(mesh, 1.25);
  assert.ok(stats.maxDisplacementPx > 2.0, `Expected mesh displacement > 2px, got ${stats.maxDisplacementPx}`);
  StageKit.stepEcosystem([{ id: "shrimp-1", depthPlane: "bg", baseX: 200, baseY: 300 }], 1.25);
  const inter = StageKit.stepInteraction({ actorId: "crab" }, { actorId: "shrimp-1" }, { type: "evade", startSec: 0, endSec: 5 }, 2.5);
  assert.equal(inter.active, true);
  const tel = StageKit.getStageTelemetry();
  assert.ok(tel.depthPlanes.includes("fg") && tel.depthPlanes.includes("mid") && tel.depthPlanes.includes("bg"));

  // Headless Chromium Playwright WebGL2 + DOM verification when Chromium is present
  let chromium = null;
  const pwCandidates = [
    process.env.PLAYWRIGHT_MODULE,
    "playwright",
    path.resolve(__dirname, "..", "..", "..", "..", "Waymark", "node_modules", "playwright"),
    path.resolve(__dirname, "..", "..", "..", "..", "Waymark", "node_modules", "@playwright", "test"),
    path.join(os.homedir(), "Documents", "Code", "Waymark", "node_modules", "playwright"),
    path.join(os.homedir(), "Waymark", "node_modules", "playwright"),
  ].filter(Boolean);
  for (const mod of pwCandidates) {
    try {
      const pw = require(mod);
      chromium = pw.chromium || (pw.default && pw.default.chromium);
      if (chromium) break;
    } catch {}
  }
  if (!chromium) {
    t.diagnostic("playwright not installed in node_modules; skipping browser render check");
    return;
  }

  let executablePath = undefined;
  try {
    const def = chromium.executablePath();
    if (!def || !fs.existsSync(def)) throw new Error("missing default chromium");
  } catch {
    const msPw = path.join(os.homedir(), ".cache", "ms-playwright");
    if (fs.existsSync(msPw)) {
      const dirs = fs.readdirSync(msPw).sort().reverse();
      for (const d of dirs) {
        for (const sub of [
          "chrome-headless-shell-linux64/chrome-headless-shell",
          "chrome-linux/headless_shell",
          "chrome-linux64/chrome",
          "chrome-linux/chrome",
        ]) {
          const cand = path.join(msPw, d, sub);
          if (fs.existsSync(cand)) {
            executablePath = cand;
            break;
          }
        }
        if (executablePath) break;
      }
    }
    if (!executablePath) {
      for (const sys of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]) {
        if (fs.existsSync(sys)) {
          executablePath = sys;
          break;
        }
      }
    }
  }

  const stageKitSrc = fs.readFileSync(path.join(__dirname, "../public/vendor/stage-kit.js"), "utf8");
  const browser = await chromium.launch({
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
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
    const res = await page.evaluate(async (skCode) => {
      // eslint-disable-next-line no-eval
      (0, eval)(skCode);
      const sk = window.StageKit;
      sk.resetStageTelemetry();

      // Create an offscreen-generated data-URL sprite texture so image loads cleanly
      const texCanvas = document.createElement("canvas");
      texCanvas.width = 128;
      texCanvas.height = 128;
      const tctx = texCanvas.getContext("2d");
      tctx.fillStyle = "#38bdf8";
      tctx.fillRect(16, 24, 96, 80);
      const dataUrl = texCanvas.toDataURL("image/png");

      const host = document.createElement("div");
      host.setAttribute("data-actor", "hero-crab");
      host.setAttribute("data-actor-kind", "hero");
      host.setAttribute("data-anatomy", "crustacean");
      host.setAttribute("data-depth-plane", "fg");
      const b1 = document.createElement("div");
      b1.setAttribute("data-bone", "left-claw");
      b1.setAttribute("data-pivot", "0.5 0.9");
      const b2 = document.createElement("div");
      b2.setAttribute("data-bone", "right-claw");
      b2.setAttribute("data-pivot", "0.5 0.9");
      host.appendChild(b1);
      host.appendChild(b2);
      document.body.appendChild(host);

      const crabRig = sk.createRig(host, {
        bones: {
          "left-claw": { ampDeg: 22, hz: 0.9 },
          "right-claw": { ampDeg: 22, hz: 0.9, phaseDelayRad: 0.7 },
        },
      });

      const meshCanvas = document.createElement("canvas");
      document.body.appendChild(meshCanvas);
      const fishMesh = sk.createLivingMesh(meshCanvas, dataUrl, {
        meshId: "fish-1",
        actorId: "fish-1",
        depthPlane: "mid",
        width: 240,
        height: 240,
        modes: [
          { type: "swimWave", ampPx: 20, freqHz: 0.9 },
          { type: "fluidWarp", ampPx: 6, freqHz: 0.5 },
        ],
      });

      await sk.awaitStageImages();
      sk.stepRig(crabRig, 0.2);
      const s0 = sk.stepLivingMesh(fishMesh, 0.2);
      sk.stepRig(crabRig, 0.7);
      const s1 = sk.stepLivingMesh(fishMesh, 0.7);
      sk.stepEcosystem([{ id: "eco-1", depthPlane: "bg", baseX: 100, baseY: 100 }], 0.7);
      sk.stepInteraction(crabRig, { id: "eco-1" }, { type: "converge", startSec: 0, endSec: 2 }, 0.7);

      const renderedPng = meshCanvas.toDataURL("image/png");
      const tel = sk.getStageTelemetry();
      return {
        backend: fishMesh.backend,
        s0Disp: s0.maxDisplacementPx,
        s1Disp: s1.maxDisplacementPx,
        clawRot: b1.getAttribute("data-bone-rot"),
        renderedLen: renderedPng.length,
        telRigs: Object.keys(tel.rigs),
        telMeshes: Object.keys(tel.meshes),
        telInteractions: Object.keys(tel.interactions),
      };
    }, stageKitSrc);

    assert.ok(["webgl2", "canvas2d"].includes(res.backend), `Unexpected backend: ${res.backend}`);
    assert.ok(res.s1Disp > 2.0);
    assert.ok(res.renderedLen > 200, `Expected non-empty rendered canvas PNG, got len=${res.renderedLen}`);
    assert.ok(res.telRigs.includes("hero-crab"));
    assert.ok(res.telMeshes.includes("fish-1"));
    assert.ok(res.telInteractions.length >= 1);
  } finally {
    await browser.close();
  }
});

test("Universal Joint-Articulation Guard fails stiff human cutouts, frozen joints, and missing human limbs even without lifeRules.enforce", () => {
  // 1. Stiff whole-body human cutout (lifeRules omitted / enforce=false) MUST fail!
  const stiffHuman = evaluateSceneLifeRules({
    scene: { id: "s01-hook" },
    dom: {
      actorCount: 1,
      ecosystemCount: 0,
      actorLifeProfiles: [
        {
          id: "tinkerer",
          kind: "hero",
          anatomy: "",
          depthPlane: "fg",
          boneCount: 0,
          boneIds: [],
          movingBoneCount: 0,
          movingBoneIds: [],
          staticBoneIds: [],
          meshModes: [],
          effectiveDof: 1,
          hasFollowThrough: false,
        },
      ],
    },
    storyboard: {},
  });
  const stiffIds = stiffHuman.checks.map((c) => c.id);
  assert.ok(
    stiffIds.includes("vis-unarticulated-actor-s01-hook-tinkerer"),
    `Expected stiff human cutout failure, got ${JSON.stringify(stiffIds)}`
  );
  assert.ok(
    stiffIds.includes("vis-joints-insufficient-s01-hook-tinkerer"),
    `Expected insufficient human joints failure, got ${JSON.stringify(stiffIds)}`
  );

  // 2. Human rig with 6 bones where right-leg is frozen (staticBoneIds: ["right-leg"]) MUST fail!
  const frozenLeg = evaluateSceneLifeRules({
    scene: { id: "s02-problem" },
    dom: {
      actorCount: 1,
      actorLifeProfiles: [
        {
          id: "tinkerer",
          kind: "hero",
          anatomy: "human",
          depthPlane: "fg",
          boneCount: 6,
          boneIds: ["torso", "head", "left-arm", "right-arm", "left-leg", "right-leg"],
          movingBoneCount: 5,
          movingBoneIds: ["torso", "head", "left-arm", "right-arm", "left-leg"],
          staticBoneIds: ["right-leg"],
          meshModes: [],
          effectiveDof: 5,
          hasFollowThrough: true,
        },
      ],
    },
    storyboard: {},
  });
  const frozenIds = frozenLeg.checks.map((c) => c.id);
  assert.ok(
    frozenIds.includes("vis-frozen-joints-s02-problem-tinkerer"),
    `Expected frozen joints failure, got ${JSON.stringify(frozenIds)}`
  );

  // 3. Human rig missing legs MUST fail joint group coverage & minJoints!
  const missingLegs = evaluateSceneLifeRules({
    scene: { id: "s03-arch" },
    dom: {
      actorCount: 1,
      actorLifeProfiles: [
        {
          id: "tinkerer",
          kind: "hero",
          anatomy: "human",
          depthPlane: "fg",
          boneCount: 4,
          boneIds: ["torso", "head", "left-arm", "right-arm"],
          movingBoneCount: 4,
          movingBoneIds: ["torso", "head", "left-arm", "right-arm"],
          staticBoneIds: [],
          meshModes: [],
          effectiveDof: 4,
          hasFollowThrough: true,
        },
      ],
    },
    storyboard: {},
  });
  const missingIds = missingLegs.checks.map((c) => c.id);
  assert.ok(
    missingIds.includes("vis-missing-joint-group-s03-arch-tinkerer"),
    `Expected missing leg group failure, got ${JSON.stringify(missingIds)}`
  );

  // 4. Complete 10-joint human rig + 4-joint articulated bird companion PASSES with 0 failures!
  const allJointsMoving = evaluateSceneLifeRules({
    scene: { id: "s04-alive" },
    dom: {
      actorCount: 2,
      ecosystemCount: 1,
      livingEntityCount: 3,
      interactionCount: 1,
      depthPlanes: ["bg", "mid", "fg"],
      trueArticulatedBoneCount: 14,
      activeMeshCount: 0,
      maxMeshDisplacementPx: 0,
      actorLifeProfiles: [
        {
          id: "tinkerer",
          kind: "hero",
          anatomy: "human",
          depthPlane: "fg",
          boneCount: 10,
          boneIds: [
            "torso",
            "head",
            "left-upper-arm",
            "left-forearm",
            "right-upper-arm",
            "right-forearm",
            "left-thigh",
            "left-shin",
            "right-thigh",
            "right-shin",
          ],
          movingBoneCount: 10,
          movingBoneIds: [
            "torso",
            "head",
            "left-upper-arm",
            "left-forearm",
            "right-upper-arm",
            "right-forearm",
            "left-thigh",
            "left-shin",
            "right-thigh",
            "right-shin",
          ],
          staticBoneIds: [],
          meshModes: [],
          effectiveDof: 11,
          hasFollowThrough: true,
        },
        {
          id: "polly-owl",
          kind: "ecosystem",
          anatomy: "bird",
          depthPlane: "mid",
          boneCount: 4,
          boneIds: ["body", "head", "left-wing", "right-wing"],
          movingBoneCount: 4,
          movingBoneIds: ["body", "head", "left-wing", "right-wing"],
          staticBoneIds: [],
          meshModes: [],
          effectiveDof: 5,
          hasFollowThrough: true,
        },
      ],
    },
    frames: { burstChecked: true, internalDeformVariance: 0.25, burstMeanDiff: 0.45 },
    storyboard: { lifeRules: { enforce: true, enforceJointArticulation: true, minHeroDof: 6, minArticulatedParts: 6 } },
  });
  assert.equal(
    allJointsMoving.checks.length,
    0,
    `Expected complete articulated human + bird rig to pass cleanly, got ${JSON.stringify(allJointsMoving.checks)}`
  );
});

test("Non-human listeners may hold legs still naturally while unison waving and flat parallax trigger guards", () => {
  // 1. Properly rigged non-human crustacean listener with planted legs + active claw/body MUST pass without vis-frozen-joints
  const calmListener = evaluateSceneLifeRules({
    scene: { id: "s01-fish-scales" },
    dom: {
      actorCount: 3,
      ecosystemCount: 2,
      livingEntityCount: 5,
      interactionCount: 2,
      depthPlanes: ["bg-far", "mid", "fg", "fg-frame"],
      parallaxLayerCount: 5,
      parallaxSpread: 1.4,
      unisonSyncScore: 0.0,
      trueArticulatedBoneCount: 6,
      activeMeshCount: 2,
      maxMeshDisplacementPx: 14,
      actorLifeProfiles: [
        {
          id: "clownfish",
          kind: "hero",
          role: "spotlight",
          anatomy: "fish",
          depthPlane: "fg",
          boneCount: 0,
          boneIds: [],
          movingBoneCount: 0,
          movingBoneIds: [],
          staticBoneIds: [],
          meshModes: ["swimWave", "eyeRotateMask", "softBodyPulse", "fluidWarp"],
          effectiveDof: 5,
          hasFollowThrough: true,
        },
        {
          id: "yeti-crab",
          kind: "hero",
          role: "listener",
          anatomy: "crustacean",
          depthPlane: "mid",
          boneCount: 5,
          boneIds: ["body", "legs-left", "legs-right", "left-claw", "right-claw"],
          movingBoneCount: 2,
          movingBoneIds: ["body", "left-claw"],
          staticBoneIds: ["legs-left", "legs-right", "right-claw"],
          meshModes: [],
          effectiveDof: 3,
          hasFollowThrough: true,
        },
        {
          id: "reef-crab",
          kind: "hero",
          role: "listener",
          anatomy: "crustacean",
          depthPlane: "mid",
          boneCount: 5,
          boneIds: ["body", "legs-left", "legs-right", "left-claw", "right-claw"],
          movingBoneCount: 2,
          movingBoneIds: ["body", "right-claw"],
          staticBoneIds: ["legs-left", "legs-right", "left-claw"],
          meshModes: [],
          effectiveDof: 3,
          hasFollowThrough: true,
        },
      ],
    },
    frames: { burstChecked: true, internalDeformVariance: 0.2, burstMeanDiff: 0.4 },
    storyboard: { lifeRules: { enforce: true, enforceJointArticulation: true, minHeroDof: 5 } },
  });
  assert.equal(
    calmListener.checks.length,
    0,
    `Expected calm listener rigs with planted legs to pass, got ${JSON.stringify(calmListener.checks)}`
  );

  // 2. Unison waving (unisonSyncScore >= 0.95) and flat parallax (parallaxSpread < 0.25) MUST be flagged!
  const unisonFlat = evaluateSceneLifeRules({
    scene: { id: "s02-unison" },
    dom: {
      actorCount: 3,
      ecosystemCount: 1,
      livingEntityCount: 4,
      interactionCount: 1,
      depthPlanes: ["bg", "mid", "fg"],
      parallaxLayerCount: 3,
      parallaxSpread: 0.05,
      unisonSyncScore: 1.0,
      trueArticulatedBoneCount: 5,
      activeMeshCount: 1,
      maxMeshDisplacementPx: 10,
      actorLifeProfiles: [
        { id: "clownfish", kind: "hero", role: "spotlight", anatomy: "fish", boneCount: 0, movingBoneCount: 0, meshModes: ["swimWave", "eyeRotateMask", "softBodyPulse", "fluidWarp"], effectiveDof: 5, hasFollowThrough: true },
        { id: "yeti-crab", kind: "hero", role: "listener", anatomy: "crustacean", boneCount: 5, movingBoneCount: 2, meshModes: [], effectiveDof: 3, hasFollowThrough: true },
        { id: "reef-crab", kind: "hero", role: "listener", anatomy: "crustacean", boneCount: 5, movingBoneCount: 2, meshModes: [], effectiveDof: 3, hasFollowThrough: true },
      ],
    },
    frames: { burstChecked: true, internalDeformVariance: 0.2, burstMeanDiff: 0.4 },
    storyboard: { lifeRules: { enforce: true, enforceJointArticulation: true, minHeroDof: 5 } },
  });
  const ids = unisonFlat.checks.map((c) => c.id);
  assert.ok(ids.includes("vis-unison-waving-s02-unison"), `Expected vis-unison-waving, got ${JSON.stringify(ids)}`);
  assert.ok(ids.includes("vis-flat-camera-plane-s02-unison"), `Expected vis-flat-camera-plane, got ${JSON.stringify(ids)}`);
});
