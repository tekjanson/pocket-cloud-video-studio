#!/usr/bin/env node
"use strict";

/**
 * Joint-for-Joint Skeleton Retargeting Evaluation & Visual Audit Loop.
 *
 * Syncs locomotion-biomechanics-lab and blink-the-end-animations, opens each scene
 * in headless Chromium, samples live StageKit `lastSkeleton` + physics telemetry across
 * the clip cycle, scores with MotionFit v2 (`scoreSkeletonMotionFit`), and captures:
 *   - clean art contact sheet (`clean-<sceneId>.png`)
 *   - `?debugSkeleton=1` overlay frame (`skel-<sceneId>.png`)
 *   - summary JSON report (`retarget-report.json`)
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const { createProjectStore } = require("../lib/project-store");
const { syncLocomotionLab, LOCOMOTION_LAB_PROJECT_ID } = require("../lib/locomotion-lab");
const { syncBlinkAnimationLab } = require("../lib/blink-animation-lab");
const { loadMotionClip } = require("../lib/motion-skeleton-clip");
const { scoreSkeletonMotionFit } = require("../lib/motion-fit-scorer");
const { loadPlaywright, findChromiumExecutable } = require("../lib/scene-renderers");

const OUT_DIR = process.argv[2] || path.join(os.tmpdir(), "vs-skeleton-retarget");
fs.mkdirSync(OUT_DIR, { recursive: true });

const VENDOR_DIR = path.join(__dirname, "..", "public", "vendor");

function _findFfmpeg() {
  for (const c of [path.join(os.homedir(), ".local/bin/ffmpeg"), "/usr/bin/ffmpeg", "ffmpeg"]) {
    if (c === "ffmpeg" || fs.existsSync(c)) return c;
  }
  return "ffmpeg";
}

function startStaticServer(projectAssetsDir) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const urlPath = String(req.url || "/").split("?")[0];
      let full = null;
      if (urlPath.startsWith("/vendor/")) full = path.join(VENDOR_DIR, urlPath.slice("/vendor/".length));
      else if (urlPath.startsWith("/assets/")) full = path.join(projectAssetsDir, urlPath.slice("/assets/".length));
      else if (urlPath.startsWith("/stage/")) full = path.join(projectAssetsDir, urlPath.slice("/stage/".length));
      if (full && fs.existsSync(full) && fs.statSync(full).isFile()) {
        const ext = path.extname(full).toLowerCase();
        const mime =
          ext === ".html" ? "text/html; charset=utf-8" :
          ext === ".js" ? "application/javascript; charset=utf-8" :
          ext === ".json" ? "application/json; charset=utf-8" :
          ext === ".png" ? "image/png" :
          ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" :
          "application/octet-stream";
        res.writeHead(200, { "Content-Type": mime });
        fs.createReadStream(full).pipe(res);
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });
    srv.listen(0, "127.0.0.1", () => resolve({ server: srv, port: srv.address().port }));
  });
}

async function main() {
  const store = createProjectStore();
  console.log("Syncing locomotion-biomechanics-lab and blink-the-end-animations...");
  syncLocomotionLab({ store });
  syncBlinkAnimationLab({ store });

  const proj = store.getProject(LOCOMOTION_LAB_PROJECT_ID);
  const { server, port } = await startStaticServer(proj.assetsDir);

  const pw = loadPlaywright();
  const exe = findChromiumExecutable();
  const browser = await pw.chromium.launch({
    executablePath: exe,
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--use-gl=angle",
      "--use-angle=swiftshader-webgl",
      "--enable-unsafe-swiftshader",
    ],
  });

  const targets = [
    { sceneId: "loco-human-run", actorId: "hero-marcy", clipId: "human-sprint" },
    { sceneId: "loco-human-walk", actorId: "hero-marcy", clipId: "human-walk" },
    { sceneId: "loco-mech-walk", actorId: "hero-arthur", clipId: "mech-walk" },
    { sceneId: "loco-bug-tripod", actorId: "beetle", clipId: "bug-tripod-scurry" },
    { sceneId: "loco-quadruped-bound", actorId: "squirrel", clipId: "quadruped-gallop" },
    { sceneId: "loco-raptor-glide", actorId: "owl", clipId: "raptor-wingbeat-glide" },
    { sceneId: "loco-hopper-leap", actorId: "toad", clipId: "hopper-crouch-leap" },
  ];

  const report = [];
  const ffmpeg = _findFfmpeg();

  try {
    for (const tgt of targets) {
      const clip = loadMotionClip(tgt.clipId);
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.goto(`http://127.0.0.1:${port}/stage/manual-${tgt.sceneId}.html?debugSkeleton=1`, { waitUntil: "networkidle" });
      await page.evaluate(() => (typeof window.__init === "function" ? window.__init() : null));
      await page.waitForTimeout(120);

      const sampleCount = 24;
      const dur = Math.max(0.6, Math.min(2.4, Number(clip.durationSec) || 1.2));
      const sceneDur = 4.5;
      const skelSamples = [];
      const physSamples = [];
      const frameTimes = [0.25, 0.55, 0.95, 1.35];
      const shotPaths = [];

      for (let i = 0; i < sampleCount; i++) {
        const t = (i / (sampleCount - 1)) * dur * 1.1 + 0.15;
        await page.evaluate(({ sec, sDur }) => {
          if (typeof window.__seek === "function") window.__seek(sec, Math.min(1, sec / sDur), 0.2);
        }, { sec: t, sDur: sceneDur });
        const snap = await page.evaluate((aid) => {
          const ms = window.StageKit && window.StageKit.getActorMotionSample ? window.StageKit.getActorMotionSample(aid) : null;
          const tel = window.StageKit && window.StageKit.getStageTelemetry ? window.StageKit.getStageTelemetry() : null;
          const pr = tel && tel.physics && tel.physics[aid] && tel.physics[aid].samples ? tel.physics[aid].samples : [];
          return { ms, lastPhys: pr.length ? pr[pr.length - 1] : null };
        }, tgt.actorId);
        if (snap && snap.ms && snap.ms.skeleton) skelSamples.push(snap.ms.skeleton);
        if (snap && snap.lastPhys) physSamples.push(snap.lastPhys);
      }

      // Capture ?debugSkeleton=1 frame
      await page.evaluate(({ sec, sDur }) => {
        if (typeof window.__seek === "function") window.__seek(sec, Math.min(1, sec / sDur), 0.2);
      }, { sec: dur * 0.45 + 0.2, sDur: sceneDur });
      const skelShot = path.join(OUT_DIR, `skel-${tgt.sceneId}.png`);
      await page.screenshot({ path: skelShot });

      // Capture clean 4-frame contact sheet without skeleton overlay
      await page.goto(`http://127.0.0.1:${port}/stage/manual-${tgt.sceneId}.html`, { waitUntil: "networkidle" });
      await page.evaluate(() => (typeof window.__init === "function" ? window.__init() : null));
      await page.waitForTimeout(120);
      for (let fi = 0; fi < frameTimes.length; fi++) {
        await page.evaluate(({ sec, sDur }) => {
          if (typeof window.__seek === "function") window.__seek(sec, Math.min(1, sec / sDur), 0.2);
        }, { sec: frameTimes[fi], sDur: sceneDur });
        const fp = path.join(OUT_DIR, `tmp-${tgt.sceneId}-${fi}.png`);
        await page.screenshot({ path: fp });
        shotPaths.push(fp);
      }
      const cleanSheet = path.join(OUT_DIR, `clean-${tgt.sceneId}.png`);
      execFileSync(ffmpeg, [
        "-y",
        "-i", shotPaths[0], "-i", shotPaths[1], "-i", shotPaths[2], "-i", shotPaths[3],
        "-filter_complex", "[0:v]scale=640:360[a];[1:v]scale=640:360[b];[2:v]scale=640:360[c];[3:v]scale=640:360[d];[a][b]hstack[top];[c][d]hstack[bot];[top][bot]vstack[out]",
        "-map", "[out]", cleanSheet,
      ], { stdio: "ignore" });
      for (const fp of shotPaths) fs.rmSync(fp, { force: true });

      const score = scoreSkeletonMotionFit(clip, skelSamples, {
        physicsSamples: physSamples,
        actorMeta: { actorId: tgt.actorId, medium: clip.airborne ? "air" : "ground", family: clip.family },
      });
      report.push({ sceneId: tgt.sceneId, actorId: tgt.actorId, clipId: tgt.clipId, ...score });
      console.log(
        `${tgt.sceneId.padEnd(22)} | fit=${String(score.fitScore).padStart(3)} | rmse=${String(score.meanJointRmseDeg).padStart(5)}° | corr=${String(score.meanJointCorr).padStart(6)} | footGap=${String(score.meanFootGapPx).padStart(5)}px | contact=${Math.round(score.contactAccuracy * 100)}% | hard=${score.hardViolations.length}`
      );
      if (score.deltaHints.length) console.log("   hints:", score.deltaHints.join(" | "));
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, "retarget-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`\nReport & visuals written to: ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
