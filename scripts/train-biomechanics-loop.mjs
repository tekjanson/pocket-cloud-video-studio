#!/usr/bin/env node
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { createVideoStudioApp } = require("../server");
const { createProjectStore } = require("../lib/project-store");
const { createMotionReferenceLibrary } = require("../lib/motion-reference-library");
const { LOCOMOTION_LAB_PROJECT_ID, syncLocomotionLab } = require("../lib/locomotion-lab");
const { optimizeActorMotionFit, closeFallbackBrowser } = require("../lib/motion-fit-optimizer");
const { normalizeSceneOverrides, diffOverrideSession } = require("../lib/manual-overrides");
const { loadPlaywright, findChromiumExecutable } = require("../lib/scene-renderers");
const { findBin } = require("../lib/voice-client");

const DEFAULT_DATA_DIR = process.env.VIDEO_STUDIO_DATA_DIR || path.join(os.homedir(), ".cluster", "data", "video-studio");
const OUT_DIR =
  process.env.BIO_OUT_DIR ||
  path.join(os.tmpdir(), "biomechanics-training");

const BIO_PAIRS = [
  { key: "real-human-run", sceneId: "loco-human-run", actorId: "hero-marcy", family: "hero_humanoid_25d", medium: "ground", kind: "rig", durationSec: 4.5, clampUprightPitch: true },
  { key: "real-human-walk", sceneId: "loco-human-walk", actorId: "hero-marcy", family: "hero_humanoid_25d", medium: "ground", kind: "rig", durationSec: 4.5, clampUprightPitch: true },
  { key: "real-robot-walk", sceneId: "loco-mech-walk", actorId: "hero-arthur", family: "hero_humanoid_25d", medium: "ground", kind: "rig", durationSec: 4.5, clampUprightPitch: true },
  { key: "real-bug-tripod", sceneId: "loco-bug-tripod", actorId: "beetle", family: "hexapod", medium: "ground", kind: "rig", durationSec: 4.5, clampUprightPitch: false },
  { key: "real-quadruped-gallop", sceneId: "loco-quadruped-bound", actorId: "squirrel", family: "quadruped", medium: "ground", kind: "rig", durationSec: 4.5, clampUprightPitch: false },
];

const SAMPLE_FRACS = [0.12, 0.28, 0.44, 0.60, 0.76, 0.90];

function parseArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

async function captureStudioFrames(browser, previewUrl, durationSec, sceneOverrides, outDir, totalFrames, fracs) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await page.goto(previewUrl, { waitUntil: "networkidle" });
    await page.evaluate(async (ov) => {
      if (window.StageKit && typeof window.StageKit.setAnimationOverrides === "function") {
        window.StageKit.setAnimationOverrides(ov || null);
      }
      if (typeof window.__init === "function") await window.__init();
    }, sceneOverrides || null);

    const framePaths = [];
    if (Array.isArray(fracs) && fracs.length) {
      for (let i = 0; i < fracs.length; i++) {
        const u = fracs[i];
        await page.evaluate(({ tt, uu }) => window.__seek && window.__seek(tt, uu, 0.25), { tt: u * durationSec, uu: u });
        const fp = path.join(outDir, `vs_f_${i}.png`);
        await page.screenshot({ path: fp });
        framePaths.push(fp);
      }
    } else {
      for (let i = 0; i < totalFrames; i++) {
        const u = totalFrames > 1 ? i / (totalFrames - 1) : 0;
        await page.evaluate(({ tt, uu }) => window.__seek && window.__seek(tt, uu, 0.25), { tt: u * durationSec, uu: u });
        const fp = path.join(outDir, `vs_v_${String(i).padStart(4, "0")}.png`);
        await page.screenshot({ path: fp });
        framePaths.push(fp);
      }
    }
    return { framePaths, errors };
  } finally {
    await page.close();
    await ctx.close();
  }
}

function buildContactSheet(ffmpegBin, refClipPath, refDurSec, vsFramePaths, outSheetPath, tmpDir) {
  const pairs = [];
  for (let i = 0; i < SAMPLE_FRACS.length; i++) {
    const ts = Math.max(0, Math.min(refDurSec - 0.08, SAMPLE_FRACS[i] * refDurSec));
    const rfp = path.join(tmpDir, `ref_f_${i}.png`);
    const r = spawnSync(
      ffmpegBin,
      ["-y", "-v", "error", "-ss", ts.toFixed(3), "-i", refClipPath, "-frames:v", "1", "-vf", "scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2:color=#0b1120", rfp],
      { encoding: "utf8", timeout: 15000 }
    );
    if (r.status !== 0 || !fs.existsSync(rfp)) {
      throw new Error(`Failed to extract ref frame ${i} from ${refClipPath}: ${r.stderr}`);
    }
    const pfp = path.join(tmpDir, `pair_${i}.png`);
    const h = spawnSync(
      ffmpegBin,
      ["-y", "-v", "error", "-i", rfp, "-i", vsFramePaths[i], "-filter_complex", "[1:v]scale=480:270[vs];[0:v][vs]hstack=inputs=2", pfp],
      { encoding: "utf8", timeout: 15000 }
    );
    if (h.status !== 0 || !fs.existsSync(pfp)) {
      throw new Error(`Failed to hstack pair ${i}: ${h.stderr}`);
    }
    pairs.push(pfp);
  }
  const inputs = [];
  for (const p of pairs) inputs.push("-i", p);
  const v = spawnSync(
    ffmpegBin,
    ["-y", "-v", "error", ...inputs, "-filter_complex", `vstack=inputs=${pairs.length}`, outSheetPath],
    { encoding: "utf8", timeout: 30000 }
  );
  if (v.status !== 0 || !fs.existsSync(outSheetPath)) {
    throw new Error(`Failed to vstack sheet ${outSheetPath}: ${v.stderr}`);
  }
}

function buildHstackMp4(ffmpegBin, refClipPath, vsFramesDir, fps, outMp4Path) {
  const r = spawnSync(
    ffmpegBin,
    [
      "-y", "-v", "error",
      "-i", refClipPath,
      "-framerate", String(fps),
      "-i", path.join(vsFramesDir, "vs_v_%04d.png"),
      "-filter_complex", "[0:v]scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2:color=#0b1120[r];[1:v]scale=640:360[v];[r][v]hstack=inputs=2:shortest=1",
      "-c:v", "libx264", "-preset", "fast", "-crf", "22", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      outMp4Path,
    ],
    { encoding: "utf8", timeout: 90000 }
  );
  if (r.status !== 0 || !fs.existsSync(outMp4Path)) {
    throw new Error(`Failed to encode hstack mp4 ${outMp4Path}: ${r.stderr}`);
  }
}

async function main() {
  const ffmpegBin = findBin("ffmpeg") || "ffmpeg";
  const maxIterations = Math.max(8, Math.min(120, Number(parseArg("--iters", "48")) || 48));
  const onlyKey = parseArg("--only", "");
  const skipMp4 = process.argv.includes("--no-mp4");
  const keepFresh = process.argv.includes("--fresh");

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const store = createProjectStore({ dataDir: DEFAULT_DATA_DIR });
  const motionRefLib = createMotionReferenceLibrary({ dataDir: DEFAULT_DATA_DIR });

  console.log("Syncing locomotion-biomechanics-lab...");
  const syncRes = syncLocomotionLab({ store, projectId: LOCOMOTION_LAB_PROJECT_ID });
  console.log(`Synced ${syncRes.sceneCount} scenes (biomes=${syncRes.imported.biomes}, rigs=${syncRes.imported.rigs}, skipped=${syncRes.imported.skipped.length})`);

  const app = createVideoStudioApp({ dataDir: DEFAULT_DATA_DIR, port: 0, basePath: "", disablePipelineRunner: true });
  const { port } = await app.start();
  const pw = loadPlaywright();
  const chromium = pw.chromium || (pw.default && pw.default.chromium);
  const exe = findChromiumExecutable && findChromiumExecutable();
  const browser = await chromium.launch({
    headless: true,
    ...(exe ? { executablePath: exe } : {}),
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--enable-webgl", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"],
  });

  const refs = motionRefLib.listReferences();
  const rows = [];
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bio-train-"));

  try {
    const selected = onlyKey ? BIO_PAIRS.filter((p) => p.key === onlyKey) : BIO_PAIRS;
    for (const pair of selected) {
      const refMeta = refs.find((m) => Array.isArray(m.tags) && m.tags.includes("biomechanics") && m.tags.includes(pair.key));
      if (!refMeta) {
        console.error(`MISSING real-world ref for ${pair.key}`);
        continue;
      }
      const ref = motionRefLib.getReference(refMeta.id);
      const refClipPath = motionRefLib.getClipPath(refMeta.id);
      const previewUrl = `http://127.0.0.1:${port}/stage-preview/${LOCOMOTION_LAB_PROJECT_ID}/${pair.sceneId}/`;

      const existingOv = store.getAnimationOverrides(LOCOMOTION_LAB_PROJECT_ID);
      const baseSceneOverrides = keepFresh ? {} : ((existingOv && existingOv.scenes && existingOv.scenes[pair.sceneId]) || {});

      console.log(`\n=== OPTIMIZING ${pair.key} (${pair.sceneId} vs ${refMeta.id}) ===`);
      const out = await optimizeActorMotionFit({
        refCurves: ref.curves,
        actorId: pair.actorId,
        family: pair.family,
        medium: pair.medium,
        kind: pair.kind,
        baseSceneOverrides,
        allowCadenceTune: false,
        maxIterations,
        seed: 2026,
        previewUrl,
        width: 1280,
        height: 720,
        durationSec: pair.durationSec,
        sampleCount: 36,
        getBrowserFn: async () => browser,
      });

      const hardV = Array.isArray(out.best.hardViolations) ? out.best.hardViolations : [];
      if (pair.clampUprightPitch && out.proposedSceneOverrides && out.proposedSceneOverrides.actors && out.proposedSceneOverrides.actors[pair.actorId]) {
        const pActor = out.proposedSceneOverrides.actors[pair.actorId];
        if (pActor.physics) {
          if (Number.isFinite(Number(pActor.physics.pitchOffsetDeg))) {
            pActor.physics.pitchOffsetDeg = Number(Math.max(-2, Math.min(3, Number(pActor.physics.pitchOffsetDeg))).toFixed(2));
          }
          if (Number.isFinite(Number(pActor.physics.bobGain))) {
            pActor.physics.bobGain = Number(Math.max(0.5, Math.min(1.25, Number(pActor.physics.bobGain))).toFixed(2));
          }
        }
        if (pActor.gait) {
          if (Number.isFinite(Number(pActor.gait.stridePx))) {
            pActor.gait.stridePx = Number(Math.max(46, Math.min(80, Number(pActor.gait.stridePx))).toFixed(1));
          }
          if (Number.isFinite(Number(pActor.gait.liftPx))) {
            pActor.gait.liftPx = Number(Math.max(10, Math.min(24, Number(pActor.gait.liftPx))).toFixed(1));
          }
        }
        out.proposedActorOverrides = pActor;
      }
      const approved = out.best.fitScore >= out.baseline.fitScore && hardV.length === 0;
      store.saveMotionFitSession(LOCOMOTION_LAB_PROJECT_ID, pair.sceneId, pair.actorId, {
        refId: refMeta.id,
        refMeta: ref.meta,
        refCurves: ref.curves,
        baselineSceneOverrides: baseSceneOverrides,
        ...out,
        status: approved ? "approved" : "proposed",
        ...(approved ? { approvedAt: new Date().toISOString() } : {}),
      });
      if (approved && out.proposedSceneOverrides) {
        const merged = normalizeSceneOverrides({
          ...baseSceneOverrides,
          ...(out.proposedSceneOverrides.cadence ? { cadence: out.proposedSceneOverrides.cadence } : {}),
          actors: { ...(baseSceneOverrides.actors || {}), ...(out.proposedSceneOverrides.actors || {}) },
        });
        store.saveSceneAnimationOverrides(LOCOMOTION_LAB_PROJECT_ID, pair.sceneId, merged);
        diffOverrideSession({
          beforeSnapshot: baseSceneOverrides,
          afterOverrides: merged,
          projectMeta: { id: LOCOMOTION_LAB_PROJECT_ID, format: "16:9" },
          sceneId: pair.sceneId,
          reasonTags: ["biomechanics-fit-approved", `ref:${refMeta.id}`, `type:${pair.key}`],
          scoresBefore: out.baseline.subScores,
          scoresAfter: out.best.subScores,
        });
      }

      const bSub = out.best.subScores || {};
      const hardNames = hardV.map((v) => (typeof v === "string" ? v : v.ruleId || v.code || v.id || JSON.stringify(v)));
      console.log(
        `  SCORE: ${out.baseline.fitScore} -> ${out.best.fitScore} (+${out.improvementPts}) | ` +
        `rhythm=${bSub.rhythm} phase=${bSub.phase} amp=${bSub.amplitude} traj=${bSub.trajectory} fluid=${bSub.fluidity} | ` +
        `hard=${hardV.length} [${hardNames.join(",")}] | approved=${approved}`
      );
      if (out.proposedActorOverrides) console.log(`  OVERRIDES: ${JSON.stringify(out.proposedActorOverrides)}`);

      const pairTmp = path.join(tmpRoot, pair.key);
      fs.mkdirSync(pairTmp, { recursive: true });
      const winOv = approved ? out.proposedSceneOverrides : baseSceneOverrides;
      const vsCap = await captureStudioFrames(browser, previewUrl, pair.durationSec, winOv, pairTmp, 0, SAMPLE_FRACS);
      if (vsCap.errors.length) console.log(`  PAGE ERRORS: ${vsCap.errors.join(" | ")}`);
      const sheetPath = path.join(OUT_DIR, `compare-bio-${pair.key}.png`);
      buildContactSheet(ffmpegBin, refClipPath, Number(refMeta.durationSec) || pair.durationSec, vsCap.framePaths, sheetPath, pairTmp);
      console.log(`  CONTACT SHEET: ${sheetPath}`);

      let mp4Path = null;
      if (!skipMp4) {
        const fpsVid = 15;
        const nFrames = Math.round(pair.durationSec * fpsVid);
        const vDir = path.join(pairTmp, "vid");
        fs.mkdirSync(vDir, { recursive: true });
        await captureStudioFrames(browser, previewUrl, pair.durationSec, winOv, vDir, nFrames, null);
        mp4Path = path.join(OUT_DIR, `compare-bio-${pair.key}.mp4`);
        buildHstackMp4(ffmpegBin, refClipPath, vDir, fpsVid, mp4Path);
        console.log(`  SIDE-BY-SIDE MP4: ${mp4Path}`);
      }

      rows.push({
        key: pair.key,
        sceneId: pair.sceneId,
        refId: refMeta.id,
        baselineScore: out.baseline.fitScore,
        bestScore: out.best.fitScore,
        improvementPts: out.improvementPts,
        bestSubScores: out.best.subScores,
        hardViolations: hardNames,
        approved,
        proposedActorOverrides: out.proposedActorOverrides,
        contactSheet: sheetPath,
        mp4Path,
      });
    }

    const repPath = path.join(OUT_DIR, "biomechanics-report.json");
    fs.writeFileSync(repPath, JSON.stringify({ generatedAt: new Date().toISOString(), rows }, null, 2) + "\n", "utf8");
    console.log(`\n=== REPORT SAVED: ${repPath} ===`);
  } finally {
    await browser.close();
    await closeFallbackBrowser();
    await app.stop();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
