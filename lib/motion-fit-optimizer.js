"use strict";

const fs = require("fs");
const { buildCurvesFromSamples } = require("./motion-curve-extractor");
const { scoreMotionFit } = require("./motion-fit-scorer");
const { normalizeActorOverrides, normalizeSceneOverrides } = require("./manual-overrides");
const { loadPlaywright, findChromiumExecutable } = require("./scene-renderers");

let _fallbackBrowser = null;
async function _launchSharedBrowser() {
  if (_fallbackBrowser && _fallbackBrowser.isConnected()) return _fallbackBrowser;
  const pw = loadPlaywright();
  const chromium = pw.chromium || (pw.default && pw.default.chromium);
  let executablePath = undefined;
  try {
    const defPath = chromium.executablePath();
    if (!defPath || !fs.existsSync(defPath)) executablePath = findChromiumExecutable();
  } catch {
    executablePath = findChromiumExecutable();
  }
  _fallbackBrowser = await chromium.launch({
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
  return _fallbackBrowser;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function createMulberry32(seed = 1337) {
  let s = (Math.floor(seed) >>> 0) || 1;
  return function rand() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getNested(obj, pathStr, fallback) {
  const parts = String(pathStr || "").split(".");
  let cur = obj;
  for (const k of parts) {
    if (!cur || typeof cur !== "object" || !(k in cur)) return fallback;
    cur = cur[k];
  }
  return cur === undefined || cur === null ? fallback : cur;
}

function setNested(obj, pathStr, val) {
  const parts = String(pathStr || "").split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!cur[k] || typeof cur[k] !== "object") cur[k] = {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = val;
}

function getTunableSpaceForActor({
  family = "quadruped",
  medium = "",
  kind = "rig",
  knobGroups = null,
  allowCadenceTune = false,
} = {}) {
  const groups = Array.isArray(knobGroups) && knobGroups.length
    ? new Set(knobGroups.map((g) => String(g).toLowerCase()))
    : new Set(["timing", "bounce", "pitch", "gait", "flier"]);

  const fam = String(family || "").toLowerCase();
  const med = String(medium || "").toLowerCase();
  const isSprite = kind === "blink-sprite" || fam === "blink_sprite";
  const isAir = med === "air" || fam === "raptor" || fam === "butterfly" || fam === "steward_gimbal" || fam === "flier";

  const dims = [];
  if (groups.has("timing")) {
    dims.push(
      { scope: "actor", path: "timing.timeScale", min: 0.4, max: 2.2, def: 1.0, step: 0.05 },
      { scope: "actor", path: "timing.phaseOffsetSec", min: -2.5, max: 2.5, def: 0.0, step: 0.05 }
    );
  }
  if (groups.has("bounce")) {
    dims.push(
      { scope: "actor", path: "physics.bobGain", min: 0.0, max: 2.5, def: 1.0, step: 0.05 },
      { scope: "actor", path: "physics.maxSquash", min: 0.02, max: 0.30, def: 0.14, step: 0.01 }
    );
    if (!isSprite) {
      dims.push({ scope: "actor", path: "physics.landingBounceGain", min: 0.0, max: 2.5, def: 1.0, step: 0.05 });
    }
  }
  if (groups.has("pitch")) {
    dims.push(
      { scope: "actor", path: "physics.pitchGain", min: 0.0, max: 2.5, def: 1.0, step: 0.05 },
      { scope: "actor", path: "physics.pitchOffsetDeg", min: -25, max: 25, def: 0, step: 0.5 }
    );
    if (!isSprite) {
      dims.push({ scope: "actor", path: "physics.spineFlexGain", min: 0.2, max: 2.2, def: 1.0, step: 0.05 });
    }
  }
  if (!isSprite && !isAir && groups.has("gait")) {
    dims.push(
      { scope: "actor", path: "gait.stridePx", min: 24, max: 220, def: 72, step: 2 },
      { scope: "actor", path: "gait.liftPx", min: 4, max: 95, def: 20, step: 1 },
      { scope: "actor", path: "gait.duty", min: 0.38, max: 0.80, def: 0.56, step: 0.01 },
      { scope: "actor", path: "gait.gaitSpeedMult", min: 0.4, max: 2.4, def: 1.0, step: 0.05 }
    );
  }
  if (!isSprite && isAir && (groups.has("flier") || groups.has("gait"))) {
    dims.push({ scope: "actor", path: "physics.flapHz", min: 3.0, max: 24.0, def: 11.5, step: 0.25 });
  }
  if (allowCadenceTune && groups.has("cadence")) {
    dims.push({ scope: "scene", path: "cadence.fps", min: 8, max: 24, def: 15, step: 1, integer: true });
  }
  return dims;
}

function quantize(val, dim) {
  let v = clamp(Number(val), dim.min, dim.max);
  if (dim.integer) return Math.round(v);
  return Number(v.toFixed(4));
}

function vectorFromOverrides(sceneOv, actorId, space) {
  const actorOv = (sceneOv && sceneOv.actors && sceneOv.actors[actorId]) || {};
  return space.map((dim) => {
    const src = dim.scope === "scene" ? sceneOv || {} : actorOv;
    const raw = getNested(src, dim.path, dim.def);
    return quantize(Number.isFinite(Number(raw)) ? Number(raw) : dim.def, dim);
  });
}

function applyVectorToOverrides(baseSceneOv, actorId, space, vec) {
  const cloned = JSON.parse(JSON.stringify(baseSceneOv && typeof baseSceneOv === "object" ? baseSceneOv : {}));
  if (!cloned.actors) cloned.actors = {};
  const actorOv = cloned.actors[actorId] && typeof cloned.actors[actorId] === "object" ? { ...cloned.actors[actorId] } : {};
  for (let i = 0; i < space.length; i++) {
    const dim = space[i];
    const val = quantize(vec[i], dim);
    if (dim.scope === "scene") {
      setNested(cloned, dim.path, val);
    } else {
      setNested(actorOv, dim.path, val);
    }
  }
  const normActor = normalizeActorOverrides(actorOv);
  if (normActor) cloned.actors[actorId] = normActor;
  return normalizeSceneOverrides(cloned) || cloned;
}

function computeWarmStartVector(baseVec, space, refCurves, baselineRigCurves, baselineScore) {
  const vec = baseVec.slice();
  const rSum = (refCurves && refCurves.summary) || {};
  const gSum = (baselineRigCurves && baselineRigCurves.summary) || {};

  const idxOf = (p) => space.findIndex((d) => d.path === p);

  const iTs = idxOf("timing.timeScale");
  if (iTs >= 0 && Number(rSum.dominantHz) > 0.25 && Number(gSum.dominantHz) > 0.25) {
    const ratio = Number(rSum.dominantHz) / Number(gSum.dominantHz);
    vec[iTs] = quantize(vec[iTs] * clamp(ratio, 0.45, 2.1), space[iTs]);
  }
  const iPh = idxOf("timing.phaseOffsetSec");
  if (iPh >= 0 && baselineScore && Number.isFinite(Number(baselineScore.bestLagSec))) {
    vec[iPh] = quantize(vec[iPh] + Number(baselineScore.bestLagSec), space[iPh]);
  }
  const iBob = idxOf("physics.bobGain");
  if (iBob >= 0 && Number(rSum.bobAmpNorm) > 0.01 && Number(gSum.bobAmpNorm) > 0.008) {
    vec[iBob] = quantize(vec[iBob] * clamp(Number(rSum.bobAmpNorm) / Number(gSum.bobAmpNorm), 0.2, 2.5), space[iBob]);
  }
  const iPitch = idxOf("physics.pitchGain");
  if (iPitch >= 0 && Number(rSum.pitchAmpDeg) > 1.5 && Number(gSum.pitchAmpDeg) > 1.0) {
    vec[iPitch] = quantize(vec[iPitch] * clamp(Number(rSum.pitchAmpDeg) / Number(gSum.pitchAmpDeg), 0.2, 2.5), space[iPitch]);
  }
  const iSq = idxOf("physics.maxSquash");
  if (iSq >= 0 && Number(rSum.squashAmp) > 0.015) {
    vec[iSq] = quantize(Number(rSum.squashAmp) * 1.15, space[iSq]);
  }
  const iDuty = idxOf("gait.duty");
  if (iDuty >= 0 && Number.isFinite(Number(rSum.dutyRatio))) {
    vec[iDuty] = quantize(Number(rSum.dutyRatio), space[iDuty]);
  }
  return vec;
}

/**
 * Create a reusable single-page Playwright evaluator for a StageKit preview URL.
 * Sweeps timestamps in-page without reloading or encoding MP4s (~15-30ms per candidate).
 */
async function createStageFitSession({
  previewUrl,
  width = 1280,
  height = 720,
  durationSec = 5,
  sampleCount = 36,
  actorId,
  getBrowserFn = null,
}) {
  const browser = typeof getBrowserFn === "function" ? await getBrowserFn() : await _launchSharedBrowser();
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e && e.message ? e.message : String(e)));

  await page.goto(previewUrl, { waitUntil: "load", timeout: 20000 });
  await page.waitForFunction(
    () => typeof window.__seek === "function" && window.StageKit && typeof window.StageKit.setAnimationOverrides === "function",
    { timeout: 15000 }
  );
  // Give async rig image loads a brief settle
  await page.waitForTimeout(250);

  const dur = await page.evaluate((fallbackDur) => {
    return Math.max(0.5, Number(window.__DURATION__) || fallbackDur || 5);
  }, durationSec);

  async function evaluate(candidateSceneOverrides) {
    const res = await page.evaluate(
      ({ ov, aid, d, n }) => {
        if (window.StageKit && typeof window.StageKit.setAnimationOverrides === "function") {
          window.StageKit.setAnimationOverrides(ov || null);
        }
        if (window.StageKit && typeof window.StageKit.resetStageTelemetry === "function") {
          window.StageKit.resetStageTelemetry();
        }
        const samples = [];
        for (let i = 0; i < n; i++) {
          const prog = n > 1 ? i / (n - 1) : 0;
          const t = prog * d;
          if (typeof window.__seek === "function") window.__seek(t, prog, 0.25);
          if (window.StageKit && typeof window.StageKit.getActorMotionSample === "function") {
            const s = window.StageKit.getActorMotionSample(aid);
            if (s) samples.push(Object.assign({}, s, { t }));
          }
        }
        const tel = window.StageKit && typeof window.StageKit.getStageTelemetry === "function"
          ? window.StageKit.getStageTelemetry()
          : null;
        const pRec = tel && tel.physics && tel.physics[aid] ? tel.physics[aid] : null;
        const ins = window.StageKit && typeof window.StageKit.getStageInspectorState === "function"
          ? window.StageKit.getStageInspectorState()
          : null;
        const aIns = ins && ins.actors && ins.actors[aid] ? ins.actors[aid] : null;
        return {
          samples,
          physicsSamples: pRec && Array.isArray(pRec.samples) ? pRec.samples : [],
          actorMeta: {
            actorId: aid,
            family: (aIns && aIns.family) || (pRec && pRec.family) || "",
            medium: (pRec && pRec.medium) || "ground",
          },
          durationSec: d,
        };
      },
      { ov: candidateSceneOverrides, aid: actorId, d: dur, n: Math.max(12, Math.min(72, Math.round(sampleCount))) }
    );
    const curves = buildCurvesFromSamples(res.samples, {
      durationSec: res.durationSec,
      sampleFps: Math.max(2, (res.samples.length - 1) / Math.max(0.1, res.durationSec)),
      actorId,
    });
    return {
      curves,
      physicsSamples: res.physicsSamples,
      actorMeta: res.actorMeta,
      samples: res.samples,
    };
  }

  async function runPixelCrossCheck(winningSceneOverrides, telemetryCurves) {
    try {
      const checks = await page.evaluate(
        ({ ov, aid, d }) => {
          if (window.StageKit && typeof window.StageKit.setAnimationOverrides === "function") {
            window.StageKit.setAnimationOverrides(ov || null);
          }
          const cv = document.getElementById("cv-" + aid);
          if (!cv || !cv.width || !cv.height) return null;
          const off = document.createElement("canvas");
          off.width = 48;
          off.height = 48;
          const octx = off.getContext("2d", { willReadFrequently: true });
          if (!octx) return null;
          const out = [];
          const count = 12;
          for (let i = 0; i < count; i++) {
            const prog = count > 1 ? i / (count - 1) : 0;
            if (typeof window.__seek === "function") window.__seek(prog * d, prog, 0.25);
            octx.clearRect(0, 0, 48, 48);
            octx.drawImage(cv, 0, 0, 48, 48);
            const img = octx.getImageData(0, 0, 48, 48).data;
            let minX = 48, maxX = 0, minY = 48, maxY = 0, sy = 0, cnt = 0;
            for (let y = 0; y < 48; y++) {
              for (let x = 0; x < 48; x++) {
                if (img[(y * 48 + x) * 4 + 3] > 24) {
                  if (x < minX) minX = x;
                  if (x > maxX) maxX = x;
                  if (y < minY) minY = y;
                  if (y > maxY) maxY = y;
                  sy += y;
                  cnt++;
                }
              }
            }
            if (cnt > 2) {
              out.push({
                cy: sy / cnt / 48,
                ar: (maxX - minX + 1) / Math.max(1, maxY - minY + 1),
              });
            }
          }
          return out;
        },
        { ov: winningSceneOverrides, aid: actorId, d: dur }
      );
      if (!checks || checks.length < 4) {
        return { ok: true, checkedFrames: checks ? checks.length : 0, note: "canvas alpha check skipped" };
      }
      const ars = checks.map((c) => c.ar);
      const arMin = Math.min(...ars);
      const arMax = Math.max(...ars);
      const cys = checks.map((c) => c.cy);
      const cySpan = Math.max(...cys) - Math.min(...cys);
      return {
        ok: true,
        checkedFrames: checks.length,
        visualAspectRange: Number((arMax - arMin).toFixed(3)),
        visualBobSpanNorm: Number(cySpan.toFixed(3)),
        telemetryBobAmp: telemetryCurves && telemetryCurves.summary ? telemetryCurves.summary.bobAmpNorm : 0,
      };
    } catch (err) {
      return { ok: true, checkedFrames: 0, note: err.message };
    }
  }

  async function close() {
    try { await page.close(); } catch {}
    try { await context.close(); } catch {}
  }

  return { evaluate, runPixelCrossCheck, close, durationSec: dur, errors };
}

/**
 * Automated 3-stage StageKit override optimizer:
 *   Stage 0: Baseline + Analytical Warm-Start
 *   Stage 1: Coarse Seeded Latin-Hypercube Exploration
 *   Stage 2: Shrinking-Step Coordinate Pattern Search Polish
 *   Stage 3: Optional Pixel-Silhouette Cross-Check
 */
async function optimizeActorMotionFit({
  refCurves,
  actorId,
  family = "quadruped",
  medium = "",
  kind = "rig",
  baseSceneOverrides = {},
  knobGroups = null,
  allowCadenceTune = false,
  maxIterations = 60,
  seed = 2026,
  previewUrl = "",
  width = 1280,
  height = 720,
  durationSec = 5,
  sampleCount = 36,
  evaluateCandidateFn = null,
  getBrowserFn = null,
  signal = null,
  onProgress = null,
} = {}) {
  const t0 = Date.now();
  const budget = Math.max(8, Math.min(200, Math.round(Number(maxIterations) || 60)));
  const space = getTunableSpaceForActor({ family, medium, kind, knobGroups, allowCadenceTune });
  const rng = createMulberry32(seed);
  const history = [];

  let session = null;
  let evalFn = evaluateCandidateFn;
  try {
    if (!evalFn) {
      if (!previewUrl) throw new Error("previewUrl or evaluateCandidateFn is required");
      session = await createStageFitSession({ previewUrl, width, height, durationSec, sampleCount, actorId, getBrowserFn });
      evalFn = session.evaluate;
    }

    let iterCount = 0;
    const scoreCandidate = async (vec, stageLabel) => {
      iterCount++;
      const ov = applyVectorToOverrides(baseSceneOverrides, actorId, space, vec);
      const out = await evalFn(ov);
      const rigCurves = out && out.curves ? out.curves : out;
      const scored = scoreMotionFit(refCurves, rigCurves, {
        physicsSamples: (out && out.physicsSamples) || [],
        actorMeta: (out && out.actorMeta) || { actorId, family, medium },
      });
      const rec = {
        iteration: iterCount,
        stage: stageLabel,
        fitScore: scored.fitScore,
        subScores: scored.subScores,
        bestLagSec: scored.bestLagSec,
        hardViolations: scored.hardViolations,
        deltaHints: scored.deltaHints,
        vec: vec.slice(),
        overrides: ov,
        curves: rigCurves,
      };
      history.push({
        iteration: iterCount,
        stage: stageLabel,
        fitScore: scored.fitScore,
        subScores: scored.subScores,
      });
      return rec;
    };

    const emit = (bestRec, baseRec, stageLabel) => {
      if (typeof onProgress === "function") {
        onProgress({
          iteration: iterCount,
          maxIterations: budget,
          stage: stageLabel,
          baselineScore: baseRec ? baseRec.fitScore : 0,
          bestScore: bestRec ? bestRec.fitScore : 0,
          subScores: bestRec ? bestRec.subScores : null,
          deltaHints: bestRec ? bestRec.deltaHints : [],
        });
      }
    };

    // Stage 0: Baseline + Analytical Warm-Start
    const baseVec = vectorFromOverrides(baseSceneOverrides, actorId, space);
    const baseline = await scoreCandidate(baseVec, "baseline");
    let best = baseline;
    const seeds = [baseline];
    emit(best, baseline, "baseline");

    if (iterCount < budget && !(signal && signal.aborted)) {
      const warmVec = computeWarmStartVector(baseVec, space, refCurves, baseline.curves, baseline);
      const warmRec = await scoreCandidate(warmVec, "warm-start");
      seeds.push(warmRec);
      if (warmRec.fitScore > best.fitScore) best = warmRec;
      emit(best, baseline, "warm-start");
    }

    // Stage 1: Coarse Seeded Latin Hypercube Exploration
    const exploreBudget = Math.max(4, Math.min(budget - iterCount, Math.floor(budget * 0.38)));
    if (exploreBudget > 0 && space.length > 0 && !(signal && signal.aborted)) {
      const perms = space.map(() => {
        const idx = Array.from({ length: exploreBudget }, (_, i) => i);
        for (let i = idx.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          const tmp = idx[i];
          idx[i] = idx[j];
          idx[j] = tmp;
        }
        return idx;
      });
      const anchor = best.vec;
      for (let k = 0; k < exploreBudget && iterCount < budget; k++) {
        if (signal && signal.aborted) break;
        const mixGlobal = k % 3 === 0;
        const vec = space.map((dim, dIdx) => {
          const u = (perms[dIdx][k] + rng()) / exploreBudget;
          const globalVal = dim.min + u * (dim.max - dim.min);
          if (mixGlobal) return quantize(globalVal, dim);
          const span = (dim.max - dim.min) * 0.35;
          return quantize(anchor[dIdx] + (u * 2 - 1) * span, dim);
        });
        const rec = await scoreCandidate(vec, "explore");
        seeds.push(rec);
        if (rec.fitScore > best.fitScore) {
          best = rec;
          emit(best, baseline, "explore");
        } else if (iterCount % 4 === 0) {
          emit(best, baseline, "explore");
        }
      }
    }

    // Stage 2: Shrinking-Step Coordinate Pattern Search Polish (top 2 seeds)
    seeds.sort((a, b) => b.fitScore - a.fitScore);
    const polishSeeds = seeds.slice(0, 2);
    const stepFracs = [0.22, 0.11, 0.055, 0.025];
    for (let sIdx = 0; sIdx < polishSeeds.length && iterCount < budget; sIdx++) {
      if (signal && signal.aborted) break;
      let cur = sIdx === 0 ? best : polishSeeds[sIdx];
      for (const frac of stepFracs) {
        if (iterCount >= budget || (signal && signal.aborted)) break;
        let improvedRound = false;
        for (let dIdx = 0; dIdx < space.length && iterCount < budget; dIdx++) {
          if (signal && signal.aborted) break;
          const dim = space[dIdx];
          const delta = (dim.max - dim.min) * frac;
          let localBest = cur;
          for (const dir of [1, -1]) {
            if (iterCount >= budget || (signal && signal.aborted)) break;
            const nextVal = quantize(cur.vec[dIdx] + dir * delta, dim);
            if (Math.abs(nextVal - cur.vec[dIdx]) < (dim.integer ? 0.5 : 1e-4)) continue;
            const candVec = cur.vec.slice();
            candVec[dIdx] = nextVal;
            const rec = await scoreCandidate(candVec, "polish");
            if (rec.fitScore > localBest.fitScore) {
              localBest = rec;
            }
            if (rec.fitScore > best.fitScore) {
              best = rec;
              improvedRound = true;
              emit(best, baseline, "polish");
            }
          }
          if (localBest.fitScore > cur.fitScore) cur = localBest;
        }
        if (cur.fitScore > best.fitScore) best = cur;
        if (!improvedRound && frac <= 0.06) break;
      }
    }

    // Stage 3: Pixel-Silhouette Cross-Check
    let pixelCrossCheck = null;
    if (session && !(signal && signal.aborted)) {
      pixelCrossCheck = await session.runPixelCrossCheck(best.overrides, best.curves);
    }

    const cancelled = Boolean(signal && signal.aborted);
    emit(best, baseline, cancelled ? "cancelled" : "done");

    return {
      ok: true,
      actorId,
      cancelled,
      elapsedMs: Date.now() - t0,
      iterations: iterCount,
      maxIterations: budget,
      knobCount: space.length,
      space,
      baseline: {
        fitScore: baseline.fitScore,
        subScores: baseline.subScores,
        bestLagSec: baseline.bestLagSec,
        hardViolations: baseline.hardViolations,
        deltaHints: baseline.deltaHints,
        curves: baseline.curves,
      },
      best: {
        fitScore: best.fitScore,
        subScores: best.subScores,
        bestLagSec: best.bestLagSec,
        hardViolations: best.hardViolations,
        deltaHints: best.deltaHints,
        curves: best.curves,
      },
      improvementPts: best.fitScore - baseline.fitScore,
      proposedSceneOverrides: best.overrides,
      proposedActorOverrides: (best.overrides.actors && best.overrides.actors[actorId]) || {},
      history,
      pixelCrossCheck,
    };
  } finally {
    if (session) await session.close();
  }
}

async function closeFallbackBrowser() {
  if (_fallbackBrowser) {
    try { await _fallbackBrowser.close(); } catch {}
    _fallbackBrowser = null;
  }
}

module.exports = {
  getTunableSpaceForActor,
  createStageFitSession,
  optimizeActorMotionFit,
  applyVectorToOverrides,
  vectorFromOverrides,
  closeFallbackBrowser,
};
