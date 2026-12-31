"use strict";

/**
 * Local MediaPipe Pose Landmarker Skeleton Extractor (runs via Playwright Chromium).
 *
 * Extracts 33-landmark human/humanoid skeletons directly from side-view reference MP4s
 * without requiring GPU host connectivity or Python cv2/mediapipe installs.
 *
 * Caches WASM + model weights locally under ~/.cluster/data/video-studio/models/mediapipe/.
 * Gracefully degrades with `{ ok: false, fallbackReason }` if offline/CDN is blocked.
 */

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const { loadPlaywright, findChromiumExecutable } = require("./scene-renderers");
const {
  normalizeMotionClip,
  makeLoopSeamless,
  validateMotionClip,
} = require("./motion-skeleton-clip");

const MODEL_CACHE_DIR = path.join(os.homedir(), ".cluster", "data", "video-studio", "models", "mediapipe");
const MEDIAPIPE_BUNDLE_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs";
const MEDIAPIPE_WASM_DIR_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm";
const MODEL_TASK_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
const RAD2DEG = 180 / Math.PI;

function _findFfmpeg() {
  const candidates = [
    path.join(os.homedir(), ".local", "bin", "ffmpeg"),
    "/usr/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
    "ffmpeg",
  ];
  for (const c of candidates) {
    if (c === "ffmpeg" || fs.existsSync(c)) return c;
  }
  return "ffmpeg";
}

function _smoothArray(arr, win = 3) {
  if (!Array.isArray(arr) || arr.length < 3 || win < 2) return arr.slice();
  const r = Math.floor(win / 2);
  return arr.map((_, i) => {
    let sum = 0;
    let cnt = 0;
    for (let j = i - r; j <= i + r; j++) {
      if (j >= 0 && j < arr.length && Number.isFinite(arr[j])) {
        sum += arr[j];
        cnt++;
      }
    }
    return cnt > 0 ? sum / cnt : arr[i];
  });
}

function _wrapRelDeg(deg) {
  let d = deg;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

function _segAngleFromDownDeg(a, b, signX = 1) {
  const dx = (b.x - a.x) * signX;
  const dy = b.y - a.y;
  return Math.atan2(dx, dy) * RAD2DEG;
}

async function ensureMediapipeAssets(cacheDir = MODEL_CACHE_DIR) {
  fs.mkdirSync(path.join(cacheDir, "wasm"), { recursive: true });
  const files = [
    { url: MODEL_TASK_URL, dest: path.join(cacheDir, "pose_landmarker_lite.task") },
    { url: MEDIAPIPE_BUNDLE_URL, dest: path.join(cacheDir, "vision_bundle.mjs") },
    { url: `${MEDIAPIPE_WASM_DIR_URL}/vision_wasm_internal.js`, dest: path.join(cacheDir, "wasm", "vision_wasm_internal.js") },
    { url: `${MEDIAPIPE_WASM_DIR_URL}/vision_wasm_internal.wasm`, dest: path.join(cacheDir, "wasm", "vision_wasm_internal.wasm") },
  ];
  for (const item of files) {
    if (fs.existsSync(item.dest) && fs.statSync(item.dest).size > 1000) continue;
    const res = await fetch(item.url, { signal: AbortSignal.timeout(25000) });
    if (!res.ok) {
      throw new Error(`Failed downloading ${item.url}: HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(item.dest, buf);
  }
  return cacheDir;
}

function _extractFramesToDir(videoPath, outDir, opts = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const fps = Math.max(4, Math.min(30, Number(opts.extractFps) || 15));
  const maxFrames = Math.max(10, Math.min(180, Number(opts.maxFrames) || 90));
  const ffmpeg = _findFfmpeg();
  const vfParts = [];
  if (Array.isArray(opts.roi) && opts.roi.length === 4) {
    const [x0, y0, x1, y1] = opts.roi.map(Number);
    const w = Math.max(0.15, Math.min(1, x1 - x0));
    const h = Math.max(0.15, Math.min(1, y1 - y0));
    vfParts.push(`crop=iw*${w.toFixed(3)}:ih*${h.toFixed(3)}:iw*${Math.max(0, x0).toFixed(3)}:ih*${Math.max(0, y0).toFixed(3)}`);
  }
  vfParts.push(`fps=${fps}`);
  vfParts.push("scale=480:-2");
  const args = [
    "-y",
    "-i", videoPath,
    "-vf", vfParts.join(","),
    "-frames:v", String(maxFrames),
    path.join(outDir, "f_%04d.jpg"),
  ];
  execFileSync(ffmpeg, args, { stdio: "ignore", timeout: 45000 });
  const names = fs.readdirSync(outDir).filter((f) => f.endsWith(".jpg")).sort();
  return { frameNames: names, fps };
}

function _startStaticServer(mounts) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const reqUrl = String(req.url || "/").split("?")[0];
      if (reqUrl === "/index.html" || reqUrl === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><body><canvas id="c"></canvas></body></html>`);
        return;
      }
      for (const [prefix, dir] of mounts) {
        if (reqUrl.startsWith(prefix)) {
          const rel = reqUrl.slice(prefix.length);
          const full = path.join(dir, rel);
          if (full.startsWith(dir) && fs.existsSync(full) && fs.statSync(full).isFile()) {
            const ext = path.extname(full).toLowerCase();
            const mime =
              ext === ".mjs" || ext === ".js" ? "application/javascript" :
              ext === ".wasm" ? "application/wasm" :
              ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" :
              ext === ".png" ? "image/png" :
              "application/octet-stream";
            res.writeHead(200, { "Content-Type": mime });
            fs.createReadStream(full).pipe(res);
            return;
          }
        }
      }
      res.writeHead(404);
      res.end("Not found");
    });
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      resolve({ server: srv, port: addr.port });
    });
  });
}

function landmarksSequenceToClip(frameLandmarks, opts = {}) {
  const fps = Math.max(1, Number(opts.fps) || 15);
  const valid = frameLandmarks.filter((fl) => Array.isArray(fl) && fl.length >= 29);
  if (valid.length < 4) {
    throw new Error(`Too few detected pose frames (${valid.length}/${frameLandmarks.length})`);
  }

  // Determine facing direction (+1 right, -1 left) from nose vs hip midpoint, or explicit override
  let signX = 1;
  if (opts.flipX === true) signX = -1;
  else if (opts.flipX === false) signX = 1;
  else {
    let noseLead = 0;
    for (const lm of valid) {
      const hipX = (lm[23].x + lm[24].x) * 0.5;
      const shX = (lm[11].x + lm[12].x) * 0.5;
      const noseX = lm[0].x;
      noseLead += (noseX - shX) + 0.5 * (lm[31].x - lm[29].x) + 0.5 * (lm[32].x - lm[30].x);
      void hipX;
    }
    signX = noseLead >= 0 ? 1 : -1;
  }

  // Measure median body height (head/shoulder to lowest ankle)
  const heights = valid.map((lm) => {
    const topY = Math.min(lm[0].y, (lm[11].y + lm[12].y) * 0.5 - 0.08);
    const botY = Math.max(lm[27].y, lm[28].y, lm[29].y, lm[30].y);
    return Math.max(0.08, botY - topY);
  }).sort((a, b) => a - b);
  const bodyH = heights[Math.floor(heights.length / 2)] || 0.6;

  // Determine near side from average landmark z (smaller z = closer to camera)
  const meanZL = valid.reduce((a, lm) => a + (lm[23].z + lm[25].z + lm[27].z) / 3, 0) / valid.length;
  const meanZR = valid.reduce((a, lm) => a + (lm[24].z + lm[26].z + lm[28].z) / 3, 0) / valid.length;
  const leftIsNear = meanZL < meanZR;

  const nearIdx = leftIsNear
    ? { hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31, sh: 11, el: 13, wr: 15 }
    : { hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32, sh: 12, el: 14, wr: 16 };
  const farIdx = leftIsNear
    ? { hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32, sh: 12, el: 14, wr: 16 }
    : { hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31, sh: 11, el: 13, wr: 15 };

  const pitchDeg = [];
  const headCounterPitchDeg = [];
  const hipDownY = [];
  const nearLegU = [], nearLegL = [], farLegU = [], farLegL = [];
  const nearArmU = [], nearArmL = [], farArmU = [], farArmL = [];
  const nearFootY = [], farFootY = [], nearFootX = [], farFootX = [];

  for (const lm of valid) {
    const hipMid = { x: (lm[23].x + lm[24].x) * 0.5, y: (lm[23].y + lm[24].y) * 0.5 };
    const shMid = { x: (lm[11].x + lm[12].x) * 0.5, y: (lm[11].y + lm[12].y) * 0.5 };
    const nose = lm[0];

    const tdx = (shMid.x - hipMid.x) * signX;
    const tdy = hipMid.y - shMid.y;
    const pitch = Math.atan2(tdx, Math.max(1e-3, tdy)) * RAD2DEG;
    const hdx = (nose.x - shMid.x) * signX;
    const hdy = shMid.y - nose.y;
    const headAbs = Math.atan2(hdx, Math.max(1e-3, hdy)) * RAD2DEG;

    pitchDeg.push(pitch);
    headCounterPitchDeg.push(headAbs - pitch);
    hipDownY.push(hipMid.y);

    const _limb = (idx) => {
      const u = _segAngleFromDownDeg(lm[idx.hip], lm[idx.knee], signX);
      const lAbs = _segAngleFromDownDeg(lm[idx.knee], lm[idx.ankle], signX);
      const footY = Math.max(lm[idx.ankle].y, lm[idx.heel] ? lm[idx.heel].y : lm[idx.ankle].y, lm[idx.toe] ? lm[idx.toe].y : lm[idx.ankle].y);
      const footX = (lm[idx.ankle].x - hipMid.x) * signX / bodyH;
      return { u, l: _wrapRelDeg(lAbs - u), footX, footY };
    };
    const _arm = (idx) => {
      const u = _segAngleFromDownDeg(lm[idx.sh], lm[idx.el], signX);
      const lAbs = _segAngleFromDownDeg(lm[idx.el], lm[idx.wr], signX);
      return { u, l: _wrapRelDeg(lAbs - u) };
    };

    const nl = _limb(nearIdx);
    const fl = _limb(farIdx);
    const na = _arm(nearIdx);
    const fa = _arm(farIdx);

    nearLegU.push(nl.u); nearLegL.push(nl.l);
    farLegU.push(fl.u); farLegL.push(fl.l);
    nearArmU.push(na.u); nearArmL.push(na.l);
    farArmU.push(fa.u); farArmL.push(fa.l);
    nearFootY.push(nl.footY); farFootY.push(fl.footY);
    nearFootX.push(nl.footX); farFootX.push(fl.footX);
  }

  // Smooth jitter from monocular pose estimation
  const sm = (a) => _smoothArray(a, 3);
  const allFeet = nearFootY.concat(farFootY);
  allFeet.sort((a, b) => b - a);
  const floorY = allFeet[Math.min(allFeet.length - 1, Math.floor(allFeet.length * 0.08))] || 0.9;
  const thresh = bodyH * 0.055;
  const nearContacts = sm(nearFootY).map((y) => Math.abs(floorY - y) <= thresh);
  const farContacts = sm(farFootY).map((y) => Math.abs(floorY - y) <= thresh);

  const hipMean = hipDownY.reduce((a, b) => a + b, 0) / hipDownY.length;
  const bobNorm = sm(hipDownY).map((y) => (y - hipMean) / bodyH);
  const pitchSm = sm(pitchDeg);
  const durationSec = Math.max(0.1, (valid.length - 1) / fps);

  const rawClip = normalizeMotionClip({
    clipId: opts.clipId || "mediapipe-extracted-clip",
    label: opts.label || "MediaPipe Pose Clip",
    family: opts.family || "hero_humanoid_25d",
    action: opts.action || "locomotion",
    source: "mediapipe-pose",
    sourceRefId: opts.sourceRefId || null,
    sourceUrl: opts.sourceUrl || null,
    license: opts.license || "Reference study only",
    fps,
    durationSec,
    cycleHz: opts.cycleHz || 1 / durationSec,
    loop: opts.loop !== false,
    torso: {
      pitchDeg: pitchSm,
      bobNorm,
      spineArchDeg: pitchSm.map((p) => p * 0.35),
      headCounterPitchDeg: sm(headCounterPitchDeg),
      squashX: bobNorm.map((b) => Math.max(0.92, Math.min(1.08, 1 + b * 0.4))),
      squashY: bobNorm.map((b) => Math.max(0.92, Math.min(1.08, 1 - b * 0.4))),
    },
    bones: {
      "near-leg": {
        role: "ik-leg",
        bendDir: -1,
        upperDeg: sm(nearLegU),
        lowerDeg: sm(nearLegL),
        footXNorm: sm(nearFootX),
        footYNorm: sm(nearFootY).map((y) => (y - floorY) / bodyH),
      },
      "far-leg": {
        role: "ik-leg",
        bendDir: -1,
        upperDeg: sm(farLegU),
        lowerDeg: sm(farLegL),
        footXNorm: sm(farFootX),
        footYNorm: sm(farFootY).map((y) => (y - floorY) / bodyH),
      },
      "near-arm": {
        role: "ik-leg",
        bendDir: -1,
        upperDeg: sm(nearArmU),
        lowerDeg: sm(nearArmL),
      },
      "far-arm": {
        role: "ik-leg",
        bendDir: -1,
        upperDeg: sm(farArmU),
        lowerDeg: sm(farArmL),
      },
    },
    contacts: {
      "near-leg": nearContacts,
      "far-leg": farContacts,
    },
    notes: `Extracted ${valid.length} poses @ ${fps}fps via MediaPipe Pose Landmarker (facing ${signX > 0 ? "right" : "left"}, near=${leftIsNear ? "left" : "right"}).`,
  });

  const finalClip = opts.loop !== false ? makeLoopSeamless(rawClip, 0.14) : rawClip;
  const check = validateMotionClip(finalClip);
  if (!check.valid) {
    throw new Error(`Pose clip failed validation: ${check.errors.join("; ")}`);
  }
  return { clip: finalClip, stats: { totalFrames: frameLandmarks.length, detectedFrames: valid.length, signX, leftIsNear, fps }, warnings: check.warnings };
}

async function extractPoseSkeletonFromVideo(videoPath, opts = {}) {
  if (!videoPath || !fs.existsSync(videoPath)) {
    return { ok: false, fallbackReason: `Video file not found: ${videoPath}`, clip: null };
  }
  const pw = loadPlaywright();
  const exe = findChromiumExecutable();
  if (!pw || !exe) {
    return { ok: false, fallbackReason: "Playwright Chromium not available on host", clip: null };
  }

  let cacheDir;
  try {
    cacheDir = await ensureMediapipeAssets(opts.modelCacheDir || MODEL_CACHE_DIR);
  } catch (err) {
    return { ok: false, fallbackReason: `MediaPipe model/WASM unavailable: ${err.message}`, clip: null };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-pose-"));
  let serverObj = null;
  let browser = null;
  try {
    const { frameNames, fps } = _extractFramesToDir(videoPath, tmpDir, opts);
    if (!frameNames.length) {
      return { ok: false, fallbackReason: "ffmpeg extracted zero frames", clip: null };
    }
    serverObj = await _startStaticServer([
      ["/mp/", cacheDir],
      ["/frames/", tmpDir],
    ]);
    browser = await pw.chromium.launch({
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
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    await page.goto(`http://127.0.0.1:${serverObj.port}/index.html`, { waitUntil: "domcontentloaded" });

    const result = await page.evaluate(async ({ frameNames }) => {
      try {
        const vision = await import("/mp/vision_bundle.mjs");
        const { FilesetResolver, PoseLandmarker } = vision;
        const fileset = await FilesetResolver.forVisionTasks("/mp/wasm");
        const landmarker = await PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: "/mp/pose_landmarker_lite.task", delegate: "CPU" },
          runningMode: "IMAGE",
          numPoses: 1,
          minPoseDetectionConfidence: 0.35,
          minPosePresenceConfidence: 0.35,
        });
        const out = [];
        for (const name of frameNames) {
          const img = new Image();
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
            img.src = "/frames/" + name;
          });
          const res = landmarker.detect(img);
          if (res && res.landmarks && res.landmarks[0]) {
            out.push(res.landmarks[0].map((lm) => ({ x: lm.x, y: lm.y, z: lm.z, visibility: lm.visibility })));
          } else {
            out.push(null);
          }
        }
        landmarker.close();
        return { ok: true, frames: out };
      } catch (err) {
        return { ok: false, error: String(err && err.message ? err.message : err) };
      }
    }, { frameNames });

    if (!result || !result.ok) {
      return { ok: false, fallbackReason: `MediaPipe browser error: ${result ? result.error : "unknown"}`, clip: null };
    }

    const detectedCount = result.frames.filter(Boolean).length;
    if (detectedCount < 4) {
      return { ok: false, fallbackReason: `MediaPipe detected too few poses (${detectedCount}/${frameNames.length})`, clip: null };
    }

    const converted = landmarksSequenceToClip(result.frames, { ...opts, fps });
    return { ok: true, ...converted };
  } catch (err) {
    return { ok: false, fallbackReason: `Pose extraction failed: ${err.message}`, clip: null };
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverObj && serverObj.server) serverObj.server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

module.exports = {
  MODEL_CACHE_DIR,
  ensureMediapipeAssets,
  landmarksSequenceToClip,
  extractPoseSkeletonFromVideo,
};
