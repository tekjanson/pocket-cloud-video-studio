"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const StageKit = require("../public/vendor/stage-kit");
const { buildManualSceneHtml, normalizeManualSceneSpec } = require("../lib/manual-scene-compiler");
const {
  extractMotionCurvesFromVideo,
  buildCurvesFromSamples,
} = require("../lib/motion-curve-extractor");
const { scoreMotionFit } = require("../lib/motion-fit-scorer");
const { optimizeActorMotionFit } = require("../lib/motion-fit-optimizer");
const { findBin } = require("../lib/voice-client");
const { createVideoStudioApp } = require("../server");
const { importBlinkAssetToProject } = require("../lib/blink-asset-bridge");
const { handleVideoCommand } = require("../../../controller/lib/video");

function makeSyntheticBounceMp4(outPath, { width = 160, height = 120, fps = 30, durationSec = 3.0, freqHz = 2.0 } = {}) {
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN") || "ffmpeg";
  const frames = Math.round(fps * durationSec);
  const frameBufs = [];
  for (let i = 0; i < frames; i++) {
    const t = i / fps;
    const phase = Math.sin(2 * Math.PI * freqHz * t);
    const sq = Math.cos(2 * Math.PI * freqHz * t);
    const boxW = Math.round(32 * (1 + 0.25 * sq));
    const boxH = Math.round(36 * (1 - 0.2 * sq));
    const cx = Math.round(width * 0.5);
    const cy = Math.round(height * 0.58 - phase * 18);
    const x0 = Math.max(2, cx - Math.floor(boxW / 2));
    const x1 = Math.min(width - 2, x0 + boxW);
    const y0 = Math.max(2, cy - Math.floor(boxH / 2));
    const y1 = Math.min(height - 2, y0 + boxH);
    const buf = Buffer.alloc(width * height * 3, 16);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = (y * width + x) * 3;
        buf[idx] = 245;
        buf[idx + 1] = 175;
        buf[idx + 2] = 60;
      }
    }
    frameBufs.push(buf);
  }
  const raw = Buffer.concat(frameBufs);
  const proc = spawnSync(
    ffmpegBin,
    [
      "-y",
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-s",
      `${width}x${height}`,
      "-r",
      String(fps),
      "-i",
      "pipe:0",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      outPath,
    ],
    { input: raw, maxBuffer: 32 * 1024 * 1024, timeout: 30000 }
  );
  if (proc.status !== 0 || !fs.existsSync(outPath)) {
    throw new Error(`Synthetic mp4 generation failed: ${String(proc.stderr || "")}`);
  }
  return outPath;
}

function makeSolidMp4(outPath, { width = 320, height = 180, durationSec = 2 } = {}) {
  const ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN") || "ffmpeg";
  const proc = spawnSync(
    ffmpegBin,
    [
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `color=c=#1e293b:s=${width}x${height}:d=${durationSec}:r=30`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      outPath,
    ],
    { encoding: "utf8", timeout: 20000 }
  );
  if (proc.status !== 0 || !fs.existsSync(outPath)) {
    throw new Error(`Solid mp4 failed: ${String(proc.stderr || "")}`);
  }
  return outPath;
}

function buildParametricSimEvaluator({ durationSec = 3.0, n = 36 } = {}) {
  return async function evaluateCandidate(sceneOv) {
    const a = (sceneOv && sceneOv.actors && sceneOv.actors.fox) || {};
    const timeScale = (a.timing && Number(a.timing.timeScale)) || 1.0;
    const phaseOff = (a.timing && Number(a.timing.phaseOffsetSec)) || 0.0;
    const bobGain = a.physics && a.physics.bobGain !== undefined ? Number(a.physics.bobGain) : 1.0;
    const maxSquash = a.physics && a.physics.maxSquash !== undefined ? Number(a.physics.maxSquash) : 0.14;
    const pitchGain = a.physics && a.physics.pitchGain !== undefined ? Number(a.physics.pitchGain) : 1.0;
    const duty = a.gait && a.gait.duty !== undefined ? Number(a.gait.duty) : 0.56;

    const samples = [];
    const physicsSamples = [];
    for (let i = 0; i < n; i++) {
      const t = (i / (n - 1)) * durationSec;
      const w = 2 * Math.PI * 1.15 * timeScale * (t + phaseOff);
      const bobPx = Math.sin(w) * 14 * bobGain;
      const sq = Math.cos(w) * maxSquash;
      const pitchDeg = Math.sin(w - 0.3) * 10 * pitchGain;
      const liftWave = Math.sin(w);
      const footLiftPx = liftWave > (duty - 0.5) * 1.5 ? liftWave * 22 : 0;
      const bodyScaleX = 1 + sq;
      const bodyScaleY = 1 / bodyScaleX;
      samples.push({
        actorId: "fox",
        t,
        worldX: 200 + t * 50,
        worldY: 500,
        bbox: { x: 160, y: 360 - bobPx, w: 120 * bodyScaleX, h: 140 * bodyScaleY },
        aspectRatio: (120 * bodyScaleX) / (140 * bodyScaleY),
        torsoPitchDeg: pitchDeg,
        torsoBobPx: -bobPx,
        spineArchDeg: pitchDeg * 1.2,
        bodyScaleX,
        bodyScaleY,
        vx: 50,
        vy: -Math.cos(w) * 14 * bobGain * 2,
        footLiftPx,
        upperSwingPx: Math.sin(w + 0.2) * 8 * pitchGain,
        lowerSwingPx: Math.sin(w) * 14 * bobGain,
        plantedSlipPx: 0.5,
        landingPulse01: Math.abs(Math.sin(w)) < 0.2 ? 0.3 : 0,
      });
      physicsSamples.push({
        actorId: "fox",
        t,
        worldX: 200 + t * 50,
        worldY: 500 - bobPx,
        vx: 50,
        vy: 0,
        ax: 0,
        ay: 0,
        medium: "ground",
        family: "quadruped",
        airborne: false,
        spineArchDeg: pitchDeg * 1.5,
        torsoPitchDeg: pitchDeg,
        headWorldDeg: pitchDeg * 0.8,
        limbDispPx: 18,
        tipLagDeg: Math.sin(w) * 12,
        plantedSlipPx: 0.5,
        squashArea: bodyScaleX * bodyScaleY,
        parentRotInherited: true,
      });
    }
    return {
      curves: buildCurvesFromSamples(samples, { durationSec, actorId: "fox" }),
      physicsSamples,
      actorMeta: { actorId: "fox", family: "quadruped", medium: "ground" },
    };
  };
}

test("StageKit override wiring: gait timing sync, no double-apply, getActorMotionSample & compiler parity", () => {
  StageKit.resetStageTelemetry();
  StageKit.setAnimationOverrides(null);

  const rig = {
    creatureId: "fox",
    family: "quadruped",
    torsoWidthNorm: 0.7,
    sockets: {
      "front-hip": { uv: [0.7, 0.7] },
      "hind-hip": { uv: [0.3, 0.7] },
    },
    layers: [
      { id: "near-front-leg", role: "leg", kind: "ik-leg", socket: "front-hip", phaseOffset: 0.0, totalLenNorm: 0.8, partScaleMult: 0.45 },
      { id: "near-hind-leg", role: "leg", kind: "ik-leg", socket: "hind-hip", phaseOffset: 0.5, totalLenNorm: 0.8, partScaleMult: 0.45 },
    ],
  };
  const solver = StageKit.createGaitSolver(rig, { actorId: "fox", stridePx: 80, liftPx: 24, duty: 0.55 });
  const sceneMap = { logicalSize: [1280, 720], walkableFloor: { yMinNorm: 0.65, yMaxNorm: 0.8, xMinNorm: 0.05, xMaxNorm: 0.95 } };
  const gBase = StageKit.stepArticulatedGait(solver, 0.6, { actorId: "fox", worldX: 360, speedPxPerSec: 180, flipX: 1 }, sceneMap);

  StageKit.setAnimationOverrides({
    actors: {
      fox: {
        timing: { timeScale: 1.5, phaseOffsetSec: 0.35 },
        physics: { bobOffsetPx: 14, pitchOffsetDeg: 10, bodyScaleX: 1.12, bodyScaleY: 0.89 },
      },
    },
  });
  const gShift = StageKit.stepArticulatedGait(solver, 0.6, { actorId: "fox", worldX: 360, speedPxPerSec: 180, flipX: 1 }, sceneMap);
  assert.notEqual(
    `${gBase.footTargets["near-front-leg"].worldX}:${gBase.footTargets["near-front-leg"].worldY}`,
    `${gShift.footTargets["near-front-leg"].worldX}:${gShift.footTargets["near-front-leg"].worldY}`,
    "timing.timeScale/phaseOffsetSec should shift stepArticulatedGait foot targets"
  );

  // Verify _overridesApplied flag is emitted by stepWholeBodyPhysics
  const posFn = (t) => ({ x: 0.25 + t * 0.1, z: 0.6, hop: 0, flipX: 1 });
  const phys = StageKit.stepWholeBodyPhysics(posFn, 0.6, { actorId: "fox", family: "quadruped", durationSec: 4, gait: gShift }, sceneMap);
  assert.equal(phys.physicsTelemetry._overridesApplied, true);

  // Verify stepArticulatedCreature checks _overridesApplied so offsets/scales are not double-applied
  const skSrc = fs.readFileSync(path.resolve(__dirname, "../public/vendor/stage-kit.js"), "utf8");
  assert.match(skSrc, /const alreadyApplied = Boolean\(st\.physics && st\.physics\._overridesApplied\)/);

  // Verify getActorMotionSample returns canonical fields
  StageKit.registerSpriteActorForInspector("fox", { family: "quadruped", width: 220, height: 180 });
  const sample = StageKit.getActorMotionSample("fox");
  assert.equal(sample.actorId, "fox");
  for (const key of ["worldX", "worldY", "bbox", "aspectRatio", "torsoPitchDeg", "torsoBobPx", "bodyScaleX", "bodyScaleY", "footLiftPx", "lowerSwingPx"]) {
    assert.ok(key in sample, `Missing getActorMotionSample key: ${key}`);
  }

  // Verify manual-scene-compiler orders gait -> physics -> placeOnStage -> creature and passes physics/scales
  const spec = normalizeManualSceneSpec({
    sceneId: "order-test",
    title: "Order Test",
    durationSec: 4,
    backdrop: { mode: "color" },
    actors: [{ id: "fox", kind: "rig", rigRelPath: "rigs/fox-rig.json", family: "quadruped" }],
  });
  const html = buildManualSceneHtml(spec, { rigsByRelPath: { "rigs/fox-rig.json": { layers: [] } } });
  const gaitIdx = html.indexOf("SK.stepArticulatedGait(");
  const physIdx = html.indexOf("SK.stepWholeBodyPhysics(");
  const crIdx = html.indexOf("SK.stepArticulatedCreature(");
  assert.ok(gaitIdx > 0 && physIdx > gaitIdx && crIdx > physIdx, "Compiler must order gait -> physics -> creature");
  assert.match(html, /bodyScaleX:\s*phys\.bodyScaleX/);
  assert.match(html, /bodyScaleY:\s*phys\.bodyScaleY/);
  assert.match(html, /torsoAngles:\s*phys\.torsoAngles/);
  assert.match(html, /layerAngles:\s*phys\.layerAngles/);
  assert.match(html, /physics:\s*phys\.physicsTelemetry/);
  assert.match(html, /SK\.placeOnStage\(el,\s*null,/);

  const scripts = [...html.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)].filter((m) => m[1].trim().length > 0);
  new vm.Script(scripts[0][1]);
  StageKit.setAnimationOverrides(null);
});

test("Tier-1 curve extractor recovers frequency, bounce, squash & bboxTrack from synthetic MP4", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-mref-ext-"));
  try {
    const mp4 = makeSyntheticBounceMp4(path.join(tmp, "bounce.mp4"), { freqHz: 2.0, durationSec: 3.0 });
    const curves = extractMotionCurvesFromVideo(mp4, { sampleFps: 15, workWidth: 160 });
    assert.equal(curves.version, 1);
    assert.equal(curves.extractorTier, "local-tier1");
    assert.ok(curves.sampleCount >= 35, `Expected >=35 frames, got ${curves.sampleCount}`);
    assert.ok(Math.abs(curves.summary.dominantHz - 2.0) <= 0.45, `Expected dominantHz ~2.0, got ${curves.summary.dominantHz}`);
    assert.ok(curves.summary.bobAmpNorm > 0.04, `Expected bobAmpNorm > 0.04, got ${curves.summary.bobAmpNorm}`);
    assert.ok(curves.summary.squashAmp > 0.04, `Expected squashAmp > 0.04, got ${curves.summary.squashAmp}`);
    assert.equal(curves.bboxTrack.length, curves.sampleCount);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Scorer & closed-loop optimizer converge from mismatched defaults with zero hard violations", async () => {
  const sim = buildParametricSimEvaluator({ durationSec: 3.0, n: 36 });
  const targetOut = await sim({
    actors: {
      fox: {
        timing: { timeScale: 1.5, phaseOffsetSec: 0.25 },
        physics: { bobGain: 1.75, maxSquash: 0.24, pitchGain: 1.5 },
        gait: { duty: 0.62 },
      },
    },
  });
  const baseOv = {
    actors: {
      fox: {
        timing: { timeScale: 0.7, phaseOffsetSec: -0.3 },
        physics: { bobGain: 0.45, maxSquash: 0.05, pitchGain: 0.5 },
        gait: { duty: 0.44 },
      },
    },
  };
  const baseOut = await sim(baseOv);
  const baseScore = scoreMotionFit(targetOut.curves, baseOut.curves, { physicsSamples: baseOut.physicsSamples, actorMeta: baseOut.actorMeta });
  assert.ok(baseScore.fitScore < 75, `Expected mismatched baseline < 75, got ${baseScore.fitScore}`);

  const opt = await optimizeActorMotionFit({
    refCurves: targetOut.curves,
    actorId: "fox",
    family: "quadruped",
    baseSceneOverrides: baseOv,
    knobGroups: ["timing", "bounce", "pitch", "gait"],
    maxIterations: 72,
    evaluateCandidateFn: sim,
  });
  assert.equal(opt.ok, true);
  assert.ok(opt.best.fitScore >= opt.baseline.fitScore + 15, `Expected >=+15 gain: ${opt.baseline.fitScore} -> ${opt.best.fitScore}`);
  assert.ok(opt.best.fitScore >= 82, `Expected final fitScore >= 82, got ${opt.best.fitScore}`);
  assert.equal(opt.best.hardViolations.length, 0);
});

test("HTTP APIs, Range 206 streaming, SSRF guard, real Playwright optimize, approve & hstack MP4", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-mref-api-"));
  const tmpRefs = path.join(tmp, "motion-refs");
  const bounceMp4 = makeSyntheticBounceMp4(path.join(tmp, "bounce.mp4"), { freqHz: 1.5, durationSec: 2.5 });
  const fakeRigMp4 = makeSolidMp4(path.join(tmp, "rig.mp4"), { width: 320, height: 180, durationSec: 2 });

  const mockRenderer = {
    async closeBrowser() {},
    async renderSceneVisual({ outMp4 }) {
      fs.copyFileSync(fakeRigMp4, outMp4);
      return outMp4;
    },
  };

  const app = createVideoStudioApp({
    port: 0,
    dataDir: path.join(tmp, "data"),
    motionRefsDir: tmpRefs,
    disableMqtt: true,
    disableBurnerLoop: true,
    disablePipelineRunner: true,
    renderer: mockRenderer,
  });

  const { port, basePath } = await app.start();
  const base = `http://127.0.0.1:${port}${basePath}`;
  try {
    // 1. SSRF guard rejects loopback URL
    const ssrfRes = await fetch(`${base}/api/motion-refs/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceType: "url", url: "http://127.0.0.1:8080/secret.mp4" }),
    });
    assert.equal(ssrfRes.status, 400);

    // 2. Upload synthetic reference clip
    const upRes = await fetch(`${base}/api/motion-refs/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceType: "upload",
        filename: "bounce.mp4",
        label: "Bounce Test",
        creature: "fox",
        action: "bounce",
        family: "quadruped",
        videoBase64: fs.readFileSync(bounceMp4).toString("base64"),
      }),
    });
    assert.equal(upRes.status, 201);
    const upData = await upRes.json();
    assert.equal(upData.ok, true);
    const refId = upData.meta.id;
    assert.ok(refId);
    assert.ok(upData.curves && upData.curves.sampleCount >= 20);

    // 3. Range 206 streaming on clip.mp4
    const rangeRes = await fetch(`${base}/api/motion-refs/${encodeURIComponent(refId)}/clip.mp4`, {
      headers: { Range: "bytes=0-1023" },
    });
    assert.equal(rangeRes.status, 206);
    assert.match(rangeRes.headers.get("content-range") || "", /^bytes 0-1023\//);

    // 4. Re-extract with flipRefX + ROI
    const extRes = await fetch(`${base}/api/motion-refs/${encodeURIComponent(refId)}/extract`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flipRefX: true, roi: [0.1, 0.1, 0.9, 0.9] }),
    });
    assert.equal(extRes.status, 200);
    const extData = await extRes.json();
    assert.equal(extData.meta.flipRefX, true);
    assert.deepEqual(extData.meta.roi, [0.1, 0.1, 0.9, 0.9]);

    // 5. Create project + compiled Manual Studio scene with Blink animated sprite
    const createProjRes = await fetch(`${base}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Motion Ref Test", format: "16:9" }),
    });
    assert.equal(createProjRes.status, 201);
    const { project } = await createProjRes.json();
    const pid = project.id;

    // Import Blink sprite asset into project
    const imp = importBlinkAssetToProject({
      projectAssetsDir: app.store.getProject(pid).assetsDir,
      assetType: "animatedSprite",
      relPath: "hero-glass-phantom-anim.png",
    });

    const sceneRes = await fetch(`${base}/api/projects/${encodeURIComponent(pid)}/manual/scenes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        spec: {
          sceneId: "fit-scene",
          title: "Fit Scene",
          durationSec: 2.5,
          narration: "Glass Phantom bounces across the stage floor.",
          backdrop: { mode: "color", bgColor: "#0f172a" },
          cadence: { fps: 15, hitStops: [] },
          actors: [
            {
              id: "phantom",
              kind: "blink-sprite",
              spriteRelPath: imp.relPath,
              frameCount: 4,
              family: "blink_sprite",
              startX: 0.35,
              endX: 0.55,
              startZ: 0.65,
              endZ: 0.65,
              hopAmp: 18,
            },
          ],
        },
      }),
    });
    const sceneBody = await sceneRes.text();
    assert.equal(sceneRes.status, 201, `manual/scenes failed: ${sceneBody}`);

    // 6. Run real Playwright optimization against /stage-preview/
    const optRes = await fetch(`${base}/api/projects/${encodeURIComponent(pid)}/manual/scenes/fit-scene/motion-fit/optimize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        actorId: "phantom",
        refId,
        family: "blink_sprite",
        kind: "blink-sprite",
        maxIterations: 16,
        sync: true,
        sampleCount: 20,
      }),
    });
    const optText = await optRes.text();
    assert.equal(optRes.status, 200, `optimize failed: ${optText}`);
    const optData = JSON.parse(optText);
    assert.equal(optData.ok, true);
    assert.ok(optData.result.best.fitScore >= optData.result.baseline.fitScore);
    assert.ok(optData.result.proposedActorOverrides);

    // 7. Approve & verify persistence into animation-overrides.json
    const apprRes = await fetch(`${base}/api/projects/${encodeURIComponent(pid)}/manual/scenes/fit-scene/motion-fit/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actorId: "phantom" }),
    });
    assert.equal(apprRes.status, 200);
    const apprData = await apprRes.json();
    assert.ok(apprData.diff && apprData.diff.changeCount >= 0);

    const ovRes = await fetch(`${base}/api/projects/${encodeURIComponent(pid)}/animation-overrides`);
    assert.equal(ovRes.status, 200);
    const ovData = await ovRes.json();
    assert.ok(ovData.overrides.scenes["fit-scene"]);
    assert.ok(ovData.overrides.scenes["fit-scene"].actors.phantom);

    // 8. Render side-by-side hstack comparison MP4 and validate via ffprobe
    const cmpRes = await fetch(`${base}/api/projects/${encodeURIComponent(pid)}/manual/scenes/fit-scene/motion-fit/render-compare`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actorId: "phantom", refId }),
    });
    assert.equal(cmpRes.status, 200);
    const cmpData = await cmpRes.json();
    assert.equal(cmpData.ok, true);
    const cmpVidRes = await fetch(`http://127.0.0.1:${port}${cmpData.videoUrl}`);
    assert.equal(cmpVidRes.status, 200);
    const cmpFile = path.join(tmp, "compare-out.mp4");
    fs.writeFileSync(cmpFile, Buffer.from(await cmpVidRes.arrayBuffer()));
    const ffprobeBin = findBin("ffprobe", "FFPROBE_BIN") || "ffprobe";
    const pr = spawnSync(
      ffprobeBin,
      ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", cmpFile],
      { encoding: "utf8", timeout: 10000 }
    );
    assert.equal(pr.status, 0);
    const info = JSON.parse(pr.stdout);
    const stream = info.streams[0];
    assert.ok(stream.width >= 900, `Expected hstack doubled width >= 900, got ${stream.width}`);
    assert.ok(stream.height >= 400, `Expected hstack height >= 400, got ${stream.height}`);
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("CLI & MCP wiring expose all motion_ref / motion_fit actions", () => {
  const mcpSrc = fs.readFileSync(path.resolve(__dirname, "../../../controller/mcp-server.js"), "utf8");
  new vm.Script(mcpSrc);
  for (const act of [
    "motion_ref_search",
    "motion_ref_list",
    "motion_ref_import",
    "motion_fit_evaluate",
    "motion_fit_optimize",
    "motion_fit_approve",
    "motion_fit_render_compare",
  ]) {
    assert.ok(mcpSrc.includes(`"${act}"`), `Missing MCP action: ${act}`);
  }

  assert.equal(typeof handleVideoCommand, "function");
  const videoCliSrc = fs.readFileSync(path.resolve(__dirname, "../../../controller/lib/video.js"), "utf8");
  new vm.Script(videoCliSrc);
  assert.match(videoCliSrc, /sub === "motion-ref"/);
  assert.match(videoCliSrc, /sub === "motion-fit"/);
});
