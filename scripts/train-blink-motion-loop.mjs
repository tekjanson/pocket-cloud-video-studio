#!/usr/bin/env node
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = require("path").dirname(__filename);

const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { createVideoStudioApp } = require("../server");
const { createProjectStore } = require("../lib/project-store");
const { createMotionReferenceLibrary } = require("../lib/motion-reference-library");
const { BLINK_LAB_PROJECT_ID, syncBlinkAnimationLab } = require("../lib/blink-animation-lab");
const { optimizeActorMotionFit, closeFallbackBrowser } = require("../lib/motion-fit-optimizer");
const { normalizeSceneOverrides, diffOverrideSession } = require("../lib/manual-overrides");
const { loadPlaywright, findChromiumExecutable } = require("../lib/scene-renderers");
const { findBin } = require("../lib/voice-client");

const DEFAULT_DATA_DIR = process.env.VIDEO_STUDIO_DATA_DIR || path.join(os.homedir(), ".cluster", "data", "video-studio");
const OUT_DIR =
  process.env.MOTION_OUT_DIR ||
  path.join(os.tmpdir(), "motion-training");

const TRAINING_PAIRS = [
  { key: "hero-idle", sceneId: "train-hero-idle", actorId: "hero-marcy", family: "hero_humanoid_25d", medium: "ground", kind: "rig", durationSec: 4.0, hstackMp4: false },
  { key: "hero-run", sceneId: "train-hero-run", actorId: "hero-marcy", family: "hero_humanoid_25d", medium: "ground", kind: "rig", durationSec: 4.0, hstackMp4: true },
  { key: "hero-jump-glide", sceneId: "train-hero-jump-glide", actorId: "hero-marcy", family: "hero_humanoid_25d", medium: "ground", kind: "rig", durationSec: 5.0, hstackMp4: true },
  { key: "hero-slash", sceneId: "train-hero-slash", actorId: "hero-marcy", family: "hero_humanoid_25d", medium: "ground", kind: "rig", durationSec: 4.5, hstackMp4: true },
  { key: "hero-blink", sceneId: "train-hero-blink", actorId: "hero-marcy", family: "hero_humanoid_25d", medium: "ground", kind: "rig", durationSec: 4.5, hstackMp4: false },
  { key: "steward-hover", sceneId: "train-boss-steward", actorId: "boss-steward", family: "steward_gimbal", medium: "air", kind: "rig", durationSec: 5.0, hstackMp4: false },
  { key: "moth-hover", sceneId: "train-moth-hover", actorId: "companion-moth", family: "steward_gimbal", medium: "air", kind: "rig", durationSec: 5.0, hstackMp4: false },
  { key: "enemy-strike", sceneId: "train-enemy-strike", actorId: "en-charger", family: "blink_sprite", medium: "ground", kind: "blink-sprite", durationSec: 5.0, hstackMp4: false },
];

const SAMPLE_FRACS = [0.15, 0.30, 0.45, 0.60, 0.75, 0.90];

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
        const t = u * durationSec;
        await page.evaluate(({ tt, uu }) => {
          if (typeof window.__seek === "function") window.__seek(tt, uu, 0.25);
        }, { tt: t, uu: u });
        const fp = path.join(outDir, `vs_f_${i}.png`);
        await page.screenshot({ path: fp });
        framePaths.push(fp);
      }
    } else {
      for (let i = 0; i < totalFrames; i++) {
        const u = totalFrames > 1 ? i / (totalFrames - 1) : 0;
        const t = u * durationSec;
        await page.evaluate(({ tt, uu }) => {
          if (typeof window.__seek === "function") window.__seek(tt, uu, 0.25);
        }, { tt: t, uu: u });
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

function buildContactSheet(ffmpegBin, refClipPath, vsFramePaths, durationSec, outSheetPath, tmpDir) {
  const refFrames = [];
  for (let i = 0; i < SAMPLE_FRACS.length; i++) {
    const ts = Math.max(0, Math.min(durationSec - 0.05, SAMPLE_FRACS[i] * durationSec));
    const rfp = path.join(tmpDir, `ref_f_${i}.png`);
    const r = spawnSync(
      ffmpegBin,
      ["-y", "-v", "error", "-ss", ts.toFixed(3), "-i", refClipPath, "-frames:v", "1", "-vf", "scale=480:270", rfp],
      { encoding: "utf8", timeout: 15000 }
    );
    if (r.status !== 0 || !fs.existsSync(rfp)) {
      throw new Error(`Failed to extract ref frame ${i} from ${refClipPath}: ${r.stderr}`);
    }
    refFrames.push(rfp);
  }
  const pairs = [];
  for (let i = 0; i < SAMPLE_FRACS.length; i++) {
    const pfp = path.join(tmpDir, `pair_${i}.png`);
    const r = spawnSync(
      ffmpegBin,
      [
        "-y", "-v", "error",
        "-i", refFrames[i],
        "-i", vsFramePaths[i],
        "-filter_complex", "[1:v]scale=480:270[vs];[0:v][vs]hstack=inputs=2",
        pfp,
      ],
      { encoding: "utf8", timeout: 15000 }
    );
    if (r.status !== 0 || !fs.existsSync(pfp)) {
      throw new Error(`Failed to hstack pair ${i}: ${r.stderr}`);
    }
    pairs.push(pfp);
  }
  const inputs = [];
  for (const p of pairs) inputs.push("-i", p);
  const vstack = spawnSync(
    ffmpegBin,
    [
      "-y", "-v", "error",
      ...inputs,
      "-filter_complex", `vstack=inputs=${pairs.length}`,
      outSheetPath,
    ],
    { encoding: "utf8", timeout: 30000 }
  );
  if (vstack.status !== 0 || !fs.existsSync(outSheetPath)) {
    throw new Error(`Failed to vstack contact sheet ${outSheetPath}: ${vstack.stderr}`);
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
      "-filter_complex", "[0:v]scale=640:360[r];[1:v]scale=640:360[v];[r][v]hstack=inputs=2:shortest=1",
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
  const keepFreshBaseline = process.argv.includes("--fresh");

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const store = createProjectStore({ dataDir: DEFAULT_DATA_DIR });
  const motionRefLib = createMotionReferenceLibrary({ dataDir: DEFAULT_DATA_DIR });

  console.log("Syncing blink-the-end-animations project...");
  const syncRes = syncBlinkAnimationLab({ store, projectId: BLINK_LAB_PROJECT_ID });
  console.log(`Synced ${syncRes.sceneCount} scenes (biomes=${syncRes.imported.biomes}, rigs=${syncRes.imported.rigs}, sprites=${syncRes.imported.sprites}, props=${syncRes.imported.props}, skipped=${syncRes.imported.skipped.length})`);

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
  const summaryRows = [];
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "blink-train-"));

  try {
    const selected = onlyKey ? TRAINING_PAIRS.filter((p) => p.key === onlyKey) : TRAINING_PAIRS;
    for (const pair of selected) {
      const refMeta = refs.find((m) => Array.isArray(m.tags) && m.tags.includes("blink-the-end") && m.tags.includes(pair.key));
      if (!refMeta) {
        console.error(`MISSING ground-truth ref for ${pair.key} — run capture-blink-motion-refs.mjs first!`);
        continue;
      }
      const ref = motionRefLib.getReference(refMeta.id);
      const refClipPath = motionRefLib.getClipPath(refMeta.id);
      const previewUrl = `http://127.0.0.1:${port}/stage-preview/${BLINK_LAB_PROJECT_ID}/${pair.sceneId}/`;

      const existingOv = store.getAnimationOverrides(BLINK_LAB_PROJECT_ID);
      const baseSceneOverrides = keepFreshBaseline
        ? {}
        : ((existingOv && existingOv.scenes && existingOv.scenes[pair.sceneId]) || {});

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
      // Guard upright humanoid silhouettes from runaway optimizer pitchOffsetDeg face-plants/back-leans
      if (pair.family === "hero_humanoid_25d" && out.proposedSceneOverrides && out.proposedSceneOverrides.actors && out.proposedSceneOverrides.actors[pair.actorId]) {
        const pActor = out.proposedSceneOverrides.actors[pair.actorId];
        if (pActor.physics && Number.isFinite(Number(pActor.physics.pitchOffsetDeg))) {
          pActor.physics.pitchOffsetDeg = Number(Math.max(-3, Math.min(6, Number(pActor.physics.pitchOffsetDeg))).toFixed(2));
        }
        out.proposedActorOverrides = pActor;
      }
      const approved = out.best.fitScore >= out.baseline.fitScore && hardV.length === 0;
      const savedSession = store.saveMotionFitSession(BLINK_LAB_PROJECT_ID, pair.sceneId, pair.actorId, {
        refId: refMeta.id,
        refMeta: ref.meta,
        refCurves: ref.curves,
        baselineSceneOverrides: baseSceneOverrides,
        ...out,
        status: approved ? "approved" : "proposed",
        ...(approved ? { approvedAt: new Date().toISOString() } : {}),
      });

      if (approved && out.proposedSceneOverrides) {
        const mergedScene = normalizeSceneOverrides({
          ...baseSceneOverrides,
          ...(out.proposedSceneOverrides.cadence ? { cadence: out.proposedSceneOverrides.cadence } : {}),
          actors: {
            ...(baseSceneOverrides.actors || {}),
            ...(out.proposedSceneOverrides.actors || {}),
          },
        });
        store.saveSceneAnimationOverrides(BLINK_LAB_PROJECT_ID, pair.sceneId, mergedScene);
        diffOverrideSession({
          beforeSnapshot: baseSceneOverrides,
          afterOverrides: mergedScene,
          projectMeta: { id: BLINK_LAB_PROJECT_ID, format: "16:9" },
          sceneId: pair.sceneId,
          reasonTags: ["motion-fit-approved", `ref:${refMeta.id}`, `type:${pair.key}`],
          scoresBefore: out.baseline.subScores,
          scoresAfter: out.best.subScores,
        });
      }

      const bSub = out.best.subScores || {};
      console.log(
        `  SCORE: ${out.baseline.fitScore} -> ${out.best.fitScore} (+${out.improvementPts}) | ` +
        `rhythm=${bSub.rhythm} phase=${bSub.phase} amp=${bSub.amplitude} traj=${bSub.trajectory} fluid=${bSub.fluidity} | ` +
        `hard=${hardV.length} [${hardV.map((v) => (typeof v === "string" ? v : v.ruleId || v.code || v.id || JSON.stringify(v))).join(",")}] | approved=${approved}`
      );
      if (out.proposedActorOverrides && Object.keys(out.proposedActorOverrides).length) {
        console.log(`  OVERRIDES: ${JSON.stringify(out.proposedActorOverrides)}`);
      }
      if (out.best.deltaHints && out.best.deltaHints.length) {
        console.log(`  HINTS: ${out.best.deltaHints.join(" ; ")}`);
      }

      const pairTmp = path.join(tmpRoot, pair.key);
      fs.mkdirSync(pairTmp, { recursive: true });
      const winOv = approved ? out.proposedSceneOverrides : baseSceneOverrides;
      const vsCap = await captureStudioFrames(browser, previewUrl, pair.durationSec, winOv, pairTmp, 0, SAMPLE_FRACS);
      if (vsCap.errors.length) {
        console.log(`  PAGE ERRORS: ${vsCap.errors.join(" | ")}`);
      }
      const sheetPath = path.join(OUT_DIR, `compare-${pair.key}.png`);
      buildContactSheet(ffmpegBin, refClipPath, vsCap.framePaths, pair.durationSec, sheetPath, pairTmp);
      console.log(`  CONTACT SHEET: ${sheetPath}`);

      let mp4Path = null;
      if (pair.hstackMp4 && !skipMp4) {
        const fpsVid = 15;
        const nFrames = Math.round(pair.durationSec * fpsVid);
        const vDir = path.join(pairTmp, "vid");
        fs.mkdirSync(vDir, { recursive: true });
        await captureStudioFrames(browser, previewUrl, pair.durationSec, winOv, vDir, nFrames, null);
        mp4Path = path.join(OUT_DIR, `compare-${pair.key}.mp4`);
        buildHstackMp4(ffmpegBin, refClipPath, vDir, fpsVid, mp4Path);
        console.log(`  SIDE-BY-SIDE MP4: ${mp4Path}`);
      }

      summaryRows.push({
        key: pair.key,
        sceneId: pair.sceneId,
        refId: refMeta.id,
        baselineScore: out.baseline.fitScore,
        bestScore: out.best.fitScore,
        improvementPts: out.improvementPts,
        baselineSubScores: out.baseline.subScores,
        bestSubScores: out.best.subScores,
        hardViolations: hardV,
        approved,
        proposedActorOverrides: out.proposedActorOverrides,
        deltaHints: out.best.deltaHints,
        contactSheet: sheetPath,
        mp4Path,
        sessionStatus: savedSession.status,
      });
    }

    const reportPath = path.join(OUT_DIR, "training-report.json");
    fs.writeFileSync(reportPath, JSON.stringify({ generatedAt: new Date().toISOString(), rows: summaryRows }, null, 2) + "\n", "utf8");
    console.log(`\n=== REPORT SAVED: ${reportPath} ===`);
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
