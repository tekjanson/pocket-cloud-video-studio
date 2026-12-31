#!/usr/bin/env node
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = require("path").dirname(__filename);

const { spawnSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { createMotionReferenceLibrary } = require("../lib/motion-reference-library");
const { loadPlaywright, findChromiumExecutable } = require("../lib/scene-renderers");
const { findBin } = require("../lib/voice-client");

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const BLINK_PUBLIC = path.resolve(REPO_ROOT, "apps", "blink-breaker", "public");
const DEFAULT_DATA_DIR = process.env.VIDEO_STUDIO_DATA_DIR || path.join(os.homedir(), ".cluster", "data", "video-studio");
const DEFAULT_CHROME =
  process.env.CHROME_PATH ||
  path.join(os.homedir(), ".cache", "ms-playwright", "chromium-1234", "chrome-linux64", "chrome");

const REF_SPECS = [
  {
    key: "hero-idle",
    label: "Blink Game Ref — Hero Idle (Marcy)",
    creature: "Marcy",
    action: "idle",
    family: "hero_humanoid_25d",
    durationSec: 4.0,
    fps: 30,
    sceneId: "train-hero-idle",
  },
  {
    key: "hero-run",
    label: "Blink Game Ref — Hero Run (Marcy)",
    creature: "Marcy",
    action: "run",
    family: "hero_humanoid_25d",
    durationSec: 4.0,
    fps: 30,
    sceneId: "train-hero-run",
  },
  {
    key: "hero-jump-glide",
    label: "Blink Game Ref — Hero Jump & Glide (Marcy)",
    creature: "Marcy",
    action: "jump-glide",
    family: "hero_humanoid_25d",
    durationSec: 5.0,
    fps: 30,
    sceneId: "train-hero-jump-glide",
  },
  {
    key: "hero-slash",
    label: "Blink Game Ref — Hero 3-Hit Slash (Marcy)",
    creature: "Marcy",
    action: "slash",
    family: "hero_humanoid_25d",
    durationSec: 4.5,
    fps: 30,
    sceneId: "train-hero-slash",
  },
  {
    key: "hero-blink",
    label: "Blink Game Ref — Hero Blink Dash (Marcy)",
    creature: "Marcy",
    action: "blink",
    family: "hero_humanoid_25d",
    durationSec: 4.5,
    fps: 30,
    sceneId: "train-hero-blink",
  },
  {
    key: "steward-hover",
    label: "Blink Game Ref — Steward AI Hover",
    creature: "Steward AI",
    action: "hover",
    family: "steward_gimbal",
    durationSec: 5.0,
    fps: 30,
    sceneId: "train-boss-steward",
  },
  {
    key: "moth-hover",
    label: "Blink Game Ref — M-09 Moth Hover",
    creature: "M-09 Moth",
    action: "hover",
    family: "steward_gimbal",
    durationSec: 5.0,
    fps: 30,
    sceneId: "train-moth-hover",
  },
  {
    key: "enemy-strike",
    label: "Blink Game Ref — Enemy Patrol & Strike (Charger)",
    creature: "Charger",
    action: "patrol-strike",
    family: "blink_sprite",
    durationSec: 5.0,
    fps: 30,
    sceneId: "train-enemy-strike",
  },
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function findChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const auto = findChromiumExecutable && findChromiumExecutable();
  if (auto && fs.existsSync(auto)) return auto;
  if (fs.existsSync(DEFAULT_CHROME)) return DEFAULT_CHROME;
  return undefined;
}

function buildHarnessHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Blink Reference Capture Harness</title>
<style>
  html, body { margin: 0; padding: 0; background: #0c1220; overflow: hidden; width: 640px; height: 360px; }
  canvas { display: block; width: 640px; height: 360px; }
</style>
</head>
<body>
<canvas id="c" width="640" height="360"></canvas>
<script src="/js/rig-25d.js"></script>
<script>
(function () {
  var W = 640, H = 360;
  var cv = document.getElementById("c");
  var ctx = cv.getContext("2d");
  var A = {};
  window.BlinkClient.attachRig25d(A);
  var gliderImg = null;
  var chargerImg = null;

  function loadImg(src) {
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () { resolve(im); };
      im.onerror = function () { resolve(null); };
      im.src = src;
    });
  }

  function waitRig(rigId) {
    var entry = A.rig25d.requestRig(rigId);
    return new Promise(function (resolve) {
      var tries = 0;
      function tick() {
        tries++;
        if ((entry && !entry.loading) || tries > 100) return resolve(entry);
        setTimeout(tick, 40);
      }
      tick();
    });
  }

  function drawHeroBlade(wc, sc, slashing, sProg) {
    var bL = 32 * sc;
    wc.save();
    wc.translate(10 * sc, -6 * sc);
    wc.rotate(slashing ? (-1.1 + sProg * 2.35) * 0.85 + 0.15 : -0.52);
    wc.strokeStyle = "#0b111c"; wc.lineWidth = 3.4 * sc;
    wc.beginPath(); wc.moveTo(-6 * sc, 0); wc.lineTo(2.5 * sc, 0); wc.stroke();
    wc.fillStyle = "#64748b";
    wc.fillRect(1 * sc, -5 * sc, 3.2 * sc, 10 * sc);
    wc.fillStyle = "#e2e8f0"; wc.strokeStyle = "#0b111c"; wc.lineWidth = 1.4 * sc;
    wc.beginPath();
    wc.moveTo(4 * sc, -2.6 * sc);
    wc.lineTo(bL * 0.82, -1.6 * sc);
    wc.lineTo(bL + 4.5 * sc, 0);
    wc.lineTo(bL * 0.82, 2.5 * sc);
    wc.lineTo(4 * sc, 2.5 * sc);
    wc.closePath();
    wc.fill(); wc.stroke();
    wc.strokeStyle = "#38bdf8"; wc.lineWidth = 1.5 * sc;
    wc.beginPath();
    wc.moveTo(5.5 * sc, -1.4 * sc);
    wc.lineTo(bL * 0.84, -0.8 * sc);
    wc.lineTo(bL + 4 * sc, 0);
    wc.stroke();
    wc.restore();
  }

  function drawShadow(x, groundY, w, hop) {
    var sc = Math.max(0.35, 1 - hop / 220);
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath();
    ctx.ellipse(x, groundY + 4, w * sc, 8 * sc, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  window.__ready = async function () {
    await Promise.all([
      waitRig("hero-marcy"),
      waitRig("boss-steward"),
      waitRig("companion-moth"),
      loadImg("/assets/props/prop-glider-harness.png").then(function (im) { gliderImg = im; }),
      loadImg("/assets/enemy-charger-anim.png").then(function (im) { chargerImg = im; }),
    ]);
    return true;
  };

  window.__renderFrame = function (key, t, dur) {
    var u = dur > 0 ? Math.max(0, Math.min(1, t / dur)) : 0;
    ctx.fillStyle = "#0c1220";
    ctx.fillRect(0, 0, W, H);
    // Clean subtle horizon floor line so silhouette extraction stays high-contrast
    ctx.fillStyle = "#162033";
    ctx.fillRect(0, 272, W, H - 272);
    ctx.fillStyle = "#26344d";
    ctx.fillRect(0, 270, W, 3);

    var groundY = 266;
    if (key === "hero-idle") {
      var x = W * 0.50;
      drawShadow(x, groundY, 34, 0);
      ctx.save();
      ctx.translate(x, groundY - 62);
      A.rig25d.drawHeroRig25d(ctx, "hero-marcy", {
        time: t, targetH: 132, moving: false, airborne: false, slashing: false,
        drawSocketWeapon: function (wc, sc) { drawHeroBlade(wc, sc, false, 0); },
      });
      ctx.restore();
    } else if (key === "hero-run") {
      var x = W * (0.22 + 0.56 * u);
      var hop = Math.abs(Math.sin(t * 9.6)) * 5;
      drawShadow(x, groundY, 36, hop);
      ctx.save();
      ctx.translate(x, groundY - 62 - hop);
      A.rig25d.drawHeroRig25d(ctx, "hero-marcy", {
        time: t, targetH: 132, moving: true, airborne: false, slashing: false,
        walkPhase: t * 6.8,
        drawSocketWeapon: function (wc, sc) { drawHeroBlade(wc, sc, false, 0); },
      });
      ctx.restore();
    } else if (key === "hero-jump-glide") {
      var x = W * 0.24;
      var hop = 0;
      var gliding = false;
      var air = false;
      if (u >= 0.18 && u < 0.86) {
        var gu = (u - 0.18) / 0.68;
        x = W * (0.24 + 0.52 * gu);
        air = true;
        if (gu < 0.24) {
          hop = Math.sin((gu / 0.24) * Math.PI * 0.5) * 90;
        } else {
          var gPhase = (gu - 0.24) / 0.76;
          hop = Math.max(0, (1 - Math.pow(gPhase, 1.15)) * 90 + Math.sin(gPhase * Math.PI * 3) * 5);
          gliding = true;
        }
      } else if (u >= 0.86) {
        x = W * 0.76;
      }
      drawShadow(x, groundY, 34, hop);
      ctx.save();
      ctx.translate(x, groundY - 62 - hop);
      if (gliding && gliderImg) {
        var gW = 92;
        var gH = gW * (gliderImg.naturalHeight / Math.max(1, gliderImg.naturalWidth));
        ctx.drawImage(gliderImg, -gW * 0.5, -94, gW, gH);
      }
      A.rig25d.drawHeroRig25d(ctx, "hero-marcy", {
        time: t, targetH: 128, moving: !air && false, airborne: air, slashing: false,
        walkPhase: t * 4.0,
        drawSocketWeapon: function (wc, sc) { drawHeroBlade(wc, sc, false, 0); },
      });
      ctx.restore();
    } else if (key === "hero-slash") {
      var cycS = (u * 3) % 1;
      var stepIdx = Math.min(2, Math.floor(u * 3));
      var windup = cycS < 0.28;
      var snap = cycS >= 0.28 && cycS < 0.56;
      var sProg = snap ? (cycS - 0.28) / 0.28 : (windup ? 0 : 1);
      var lunge = windup ? -8 * (cycS / 0.28) : (snap ? 22 * Math.sin(sProg * Math.PI * 0.65) : 12 * (1 - (cycS - 0.56) / 0.44));
      var hop = stepIdx === 2 && snap ? Math.sin(sProg * Math.PI) * 10 : 0;
      var x = W * 0.48 + lunge;
      drawShadow(x, groundY, 36, hop);
      ctx.save();
      ctx.translate(x, groundY - 62 - hop);
      A.rig25d.drawHeroRig25d(ctx, "hero-marcy", {
        time: t, targetH: 132, moving: false, airborne: hop > 2, slashing: !windup,
        slashProg: sProg, swingDir: (stepIdx % 2 === 1) ? -1 : 1,
        drawSocketWeapon: function (wc, sc) { drawHeroBlade(wc, sc, !windup, sProg); },
      });
      if (snap) {
        ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 6 * (1 - sProg * 0.5); ctx.lineCap = "round";
        ctx.beginPath(); ctx.arc(24, -8, 54, -1.2 + sProg * 1.4, -0.05 + sProg * 1.4); ctx.stroke();
      }
      ctx.restore();
    } else if (key === "hero-blink") {
      var x = W * 0.28, hop = 0, flip = 1, dashing = false;
      if (u >= 0.24 && u < 0.40) {
        var bu = (u - 0.24) / 0.16;
        x = W * (0.28 + 0.44 * (1 - Math.pow(1 - bu, 3)));
        hop = Math.sin(bu * Math.PI) * 9; dashing = true;
      } else if (u >= 0.40 && u < 0.66) {
        x = W * 0.72;
      } else if (u >= 0.66 && u < 0.82) {
        var bu2 = (u - 0.66) / 0.16;
        x = W * (0.72 - 0.44 * (1 - Math.pow(1 - bu2, 3)));
        hop = Math.sin(bu2 * Math.PI) * 8; flip = -1; dashing = true;
      }
      drawShadow(x, groundY, 34, hop);
      if (dashing) {
        ctx.strokeStyle = "#67e8f9"; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.moveTo(x - flip * 88, groundY - 62); ctx.lineTo(x, groundY - 62); ctx.stroke();
      }
      ctx.save();
      ctx.translate(x, groundY - 62 - hop);
      ctx.scale(flip, 1);
      A.rig25d.drawHeroRig25d(ctx, "hero-marcy", {
        time: t, targetH: 132, moving: dashing, airborne: dashing, slashing: false,
        walkPhase: t * 8,
        drawSocketWeapon: function (wc, sc) { drawHeroBlade(wc, sc, false, 0); },
      });
      ctx.restore();
    } else if (key === "steward-hover") {
      var x = W * (0.50 + Math.sin(u * Math.PI * 2) * 0.04);
      var y = H * 0.46 - Math.sin(t * 2.2) * 14;
      var phase = u > 0.55 && u < 0.88 ? 3 : 1;
      drawShadow(x, groundY, 54, 52 + Math.sin(t * 2.2) * 14);
      ctx.save();
      ctx.translate(x, y);
      A.rig25d.drawStewardGimbal25d(ctx, "boss-steward", {
        time: t, size: 168, bossPhase: phase, aimX: Math.cos(t * 1.4), aimY: Math.sin(t * 1.1),
      });
      ctx.restore();
    } else if (key === "moth-hover") {
      var x = W * (0.34 + 0.32 * Math.sin(u * Math.PI));
      var y = H * 0.46 - Math.sin(t * 3.1) * 9;
      drawShadow(x, groundY, 26, 60);
      A.rig25d.drawMothCompanion(ctx, x, y, 2.35, t, u > 0.52 && u < 0.78);
    } else if (key === "enemy-strike" && chargerImg) {
      var fc = 4, fw = Math.floor(chargerImg.naturalWidth / fc), fh = chargerImg.naturalHeight;
      var x = W * 0.30, hop = 0, fi = 0, tilt = 0;
      if (u < 0.20) { fi = 0; }
      else if (u < 0.50) {
        var pu = (u - 0.20) / 0.30;
        x = W * (0.30 + 0.38 * pu);
        fi = 1 + (Math.floor(t * 5.2) % 2);
        hop = Math.abs(Math.sin(t * 5.2)) * 5;
      } else if (u < 0.68) {
        x = W * 0.66; fi = 2; tilt = -0.22;
      } else if (u < 0.84) {
        x = W * 0.73; fi = 3; tilt = 0.18; hop = Math.sin(((u - 0.68) / 0.16) * Math.PI) * 9;
      } else {
        x = W * 0.67; fi = 3; tilt = 0.12;
      }
      drawShadow(x, groundY, 40, hop);
      var drawH = 112, drawW = drawH * (fw / Math.max(1, fh));
      ctx.save();
      ctx.translate(x, groundY - hop);
      ctx.rotate(tilt);
      ctx.drawImage(chargerImg, fi * fw, 0, fw, fh, -drawW * 0.5, -drawH, drawW, drawH);
      ctx.restore();
    }
  };
})();
</script>
</body>
</html>`;
}

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      if (reqPath === "/" || reqPath === "/harness.html") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(buildHarnessHtml());
        return;
      }
      const safe = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, "");
      const full = path.join(BLINK_PUBLIC, safe);
      if (!full.startsWith(BLINK_PUBLIC) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(full).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function main() {
  const ffmpegBin = findBin("ffmpeg") || "ffmpeg";
  const motionRefLib = createMotionReferenceLibrary({ dataDir: DEFAULT_DATA_DIR });
  const existing = motionRefLib.listReferences();
  const force = process.argv.includes("--force");

  const { server, port } = await startStaticServer();
  const pw = loadPlaywright();
  const chromium = pw.chromium || (pw.default && pw.default.chromium);
  const chromePath = findChrome();
  const browser = await chromium.launch({
    ...(chromePath ? { executablePath: chromePath } : {}),
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "blink-mref-cap-"));
  const results = [];

  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    await page.goto(`http://127.0.0.1:${port}/harness.html`, { waitUntil: "networkidle" });
    await page.evaluate(() => window.__ready());

    for (const spec of REF_SPECS) {
      const prev = existing.find((m) => Array.isArray(m.tags) && m.tags.includes("blink-the-end") && m.tags.includes(spec.key));
      if (prev && !force) {
        console.log(`SKIP existing: ${spec.key} (${prev.id})`);
        results.push({ key: spec.key, id: prev.id, skipped: true });
        continue;
      }
      if (prev && force) {
        motionRefLib.deleteReference(prev.id);
      }

      const framesDir = path.join(tmpRoot, spec.key);
      fs.mkdirSync(framesDir, { recursive: true });
      const totalFrames = Math.max(12, Math.round(spec.durationSec * spec.fps));
      for (let i = 0; i < totalFrames; i++) {
        const t = (i / Math.max(1, totalFrames - 1)) * spec.durationSec;
        await page.evaluate(({ k, tt, d }) => window.__renderFrame(k, tt, d), { k: spec.key, tt: t, d: spec.durationSec });
        const framePath = path.join(framesDir, `f_${String(i).padStart(4, "0")}.png`);
        await page.screenshot({ path: framePath });
      }

      const mp4Path = path.join(tmpRoot, `${spec.key}.mp4`);
      const enc = spawnSync(
        ffmpegBin,
        [
          "-y", "-v", "error",
          "-framerate", String(spec.fps),
          "-i", path.join(framesDir, "f_%04d.png"),
          "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
          "-movflags", "+faststart",
          mp4Path,
        ],
        { encoding: "utf8", timeout: 60000 }
      );
      if (enc.status !== 0 || !fs.existsSync(mp4Path)) {
        throw new Error(`ffmpeg encode failed for ${spec.key}: ${enc.stderr || enc.stdout}`);
      }

      const imported = await motionRefLib.importMotionReference({
        sourceType: "local-project",
        localPath: mp4Path,
        label: spec.label,
        creature: spec.creature,
        action: spec.action,
        family: spec.family,
        license: "Internal — Blink the End game capture",
        tags: ["blink-the-end", "ground-truth", spec.key, spec.sceneId],
        sampleFps: 15,
      });
      const sum = (imported.curves && imported.curves.summary) || {};
      console.log(
        `CAPTURED ${spec.key} -> ${imported.meta.id} | dur=${imported.meta.durationSec}s ` +
        `hz=${sum.dominantHz} bob=${sum.bobAmpNorm} squash=${sum.squashAmp} pitch=${sum.pitchAmpDeg} speed=${sum.speedMeanNorm}`
      );
      results.push({ key: spec.key, id: imported.meta.id, summary: sum });
    }
  } finally {
    await browser.close();
    server.close();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }

  console.log(`\nDONE: ${results.length} Blink ground-truth motion references ready.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
