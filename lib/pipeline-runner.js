"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { computeOptimalPublishSlots } = require("./daily-pipeline");
const { auditBuild } = require("./consistency-auditor");
const { auditStoryboardTruth, computeFactScriptFingerprint } = require("./truth-engine");
const { auditYouTubePackaging, canonicalizePublicLink, PREACHY_TONE_RE } = require("./youtube-optimizer");
const { linkCompanionProjects, validateSlopChannelVisualGate } = require("./youtube-publisher");
const { exportProjectAssetsToSharedLibrary } = require("./blink-asset-bridge");

const DEFAULT_STATE_PATH = path.join(os.homedir(), ".cluster", "data", "video-studio", "pipeline-runs.json");
const MAX_LOGS = 80;
const MAX_ALERTS = 50;
const MAX_HISTORY_RUNS = 40;
const TERMINAL_STAGES = new Set(["completed", "needs_attention", "failed", "cancelled", "failed_over"]);
const CUE_STOPWORDS = new Set([
  "this", "that", "these", "those", "with", "from", "into", "over", "under", "about",
  "after", "before", "when", "where", "what", "which", "while", "your", "their", "there",
  "they", "them", "then", "than", "also", "just", "very", "more", "most", "some", "many",
  "much", "only", "even", "ever", "never", "been", "being", "were", "have", "does", "will",
  "would", "could", "should", "here", "like", "make", "made", "take", "keep", "give",
]);
const RES_STEP_DOWN = [
  [512, 896],
  [448, 768],
  [384, 640],
];
const RES_STEP_DOWN_16X9 = [
  [896, 512],
  [768, 448],
  [640, 384],
];

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, filePath);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function detectEngineFromProject(project) {
  const sb = project && project.storyboard && typeof project.storyboard === "object" ? project.storyboard : null;
  if (!sb) return "layered-2d";
  const scenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter((s) => s && !s.skipped);
  const hasMotionHtml = scenes.some((s) => s.visual && s.visual.type === "motion-html");
  const hasCel = scenes.some((s) => {
    const v = (s && s.visual) || {};
    return v.type === "motion-html" && /cel/i.test(String(v.engine || v.template || ""));
  });
  const hasColab = scenes.some((s) => s.visual && s.visual.type === "colab-video");
  const hasVeo = scenes.some((s) => s.visual && s.visual.type === "veo-video");
  const hasLocal = scenes.some((s) => s.visual && s.visual.type === "local-video");
  if (hasColab && !hasMotionHtml) return "colab-video";
  if (hasMotionHtml && hasLocal && !hasVeo && !hasColab) return "hybrid-local-paper";
  if (hasMotionHtml && (hasVeo || hasLocal || hasColab)) return "hybrid-longform";
  if (hasCel && !hasVeo && !hasLocal && !hasColab) return "cel-2d";
  if (hasMotionHtml && !hasVeo && !hasLocal && !hasColab) return "layered-2d";
  if (hasLocal) return "local-video";
  if (hasVeo) return "omni-video";
  const vf = String((sb.styleLock && sb.styleLock.visualFamily) || "").toLowerCase();
  if (vf.includes("colab")) return "colab-video";
  if (vf.includes("hybrid-local") || (vf.includes("paper") && vf.includes("local"))) return "hybrid-local-paper";
  if (vf.includes("hybrid")) return "hybrid-longform";
  if (vf.includes("cel")) return "cel-2d";
  if (vf.includes("layered") || vf.includes("2d") || vf.includes("paper")) return "layered-2d";
  if (vf.includes("local")) return "local-video";
  if (vf.includes("omni") || vf.includes("veo")) return "omni-video";
  return "layered-2d";
}

function isOomError(msg) {
  return /out of memory|cuda oom|cublas_status_alloc_failed/i.test(String(msg || ""));
}

function isThermalError(msg) {
  return /thermal\s+safety|overheat|gpu=\d+c|cpu=\d+c/i.test(String(msg || ""));
}

const ACTIVE_REMOTE_JOB_STATUSES = new Set(["queued", "running", "cooling", "upscaling", "encoding"]);

function findMatchingRemoteJob(jobs, { prompt = "", engine = "", isLandscape = false, minCreatedAtSec = 0 } = {}) {
  const cleanPrompt = String(prompt || "").trim();
  if (!cleanPrompt || !Array.isArray(jobs) || !jobs.length) return null;
  const cleanEngine = String(engine || "").trim().toLowerCase();
  const minTs = Number(minCreatedAtSec) || 0;

  const matches = jobs.filter((j) => {
    if (!j || !j.id) return false;
    const status = String(j.status || "").trim().toLowerCase();
    if (status !== "completed" && !ACTIVE_REMOTE_JOB_STATUSES.has(status)) return false;
    if (String(j.prompt || "").trim() !== cleanPrompt) return false;
    if (cleanEngine && j.engine && String(j.engine).trim().toLowerCase() !== cleanEngine) return false;
    const w = Number(j.width) || 0;
    const h = Number(j.height) || 0;
    if (w > 0 && h > 0 && (w >= h) !== Boolean(isLandscape)) return false;
    const createdAt = Number(j.createdAt) || 0;
    if (createdAt > 0 && minTs > 0 && createdAt < minTs - 300) return false;
    return true;
  });

  if (!matches.length) return null;
  const completed = matches
    .filter((j) => String(j.status || "").trim().toLowerCase() === "completed")
    .sort((a, b) => Number(b.completedAt || b.updatedAt || b.createdAt || 0) - Number(a.completedAt || a.updatedAt || a.createdAt || 0));
  if (completed.length) return completed[0];

  const inflight = matches.sort((a, b) => {
    const aQueued = String(a.status || "").trim().toLowerCase() === "queued" ? 1 : 0;
    const bQueued = String(b.status || "").trim().toLowerCase() === "queued" ? 1 : 0;
    if (aQueued !== bQueued) return aQueued - bQueued;
    return Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0);
  });
  return inflight[0];
}

function classifyAlert(run, message, error) {
  const combined = `${message || ""} ${error || ""}`;
  if (/403|billing|payment|project-unavailable/i.test(combined)) {
    return {
      code: "omni_billing_blocked",
      actionHint: "Check Google AI Studio billing at https://aistudio.google.com/billing",
    };
  }
  if (/colab.*503|HTTP 503/i.test(combined)) {
    return {
      code: "colab_capacity_503",
      actionHint: "Google Colab GPU pool returned 503; retry later or open https://colab.research.google.com/",
    };
  }
  if (isThermalError(combined)) {
    return {
      code: "thermal_abort",
      actionHint: "Local GPU Worker spiked thermally; cooling down and retrying from last completed clip",
    };
  }
  if (String(error || "") === "gate_failed" || /gate check failed/i.test(combined)) {
    return {
      code: "gate_failed",
      actionHint: "Inspect audit/truth/packaging failures in Video Studio before publishing",
    };
  }
  if (/youtube.*failed/i.test(combined)) {
    return {
      code: "youtube_upload_failed",
      actionHint: "Check YouTube OAuth/quota status and retry scheduling",
    };
  }
  return {
    code: "pipeline_failed",
    actionHint: run && run.projectId ? `Inspect run logs for ${run.projectId}` : "Inspect pipeline run logs",
  };
}

function isNonRetryableOmniError(msg) {
  return /budget|402|403|429|billing|payment|project-unavailable|rate limit|quota|content_blocked|safety|likeness|not configured|api key/i.test(String(msg || ""));
}

function isOmniQuotaOrBudgetError(msg) {
  return /429|403|billing|payment|project-unavailable|rate limit|quota|budget|402/i.test(String(msg || ""));
}

function stepDownResolution(width, height, isLandscape = false) {
  const landscape = Boolean(isLandscape) || Number(width) > Number(height);
  const ladder = landscape ? RES_STEP_DOWN_16X9 : RES_STEP_DOWN;
  const w = Number(width) || (landscape ? 768 : 448);
  const h = Number(height) || (landscape ? 448 : 768);
  for (let i = 0; i < ladder.length - 1; i++) {
    const [cw, ch] = ladder[i];
    if (w >= cw && h >= ch) return ladder[i + 1];
  }
  return null;
}

function getLocalDateStr(iso, timeZone = "America/New_York") {
  const ms = Date.parse(String(iso || ""));
  if (!Number.isFinite(ms)) return "";
  try {
    const parts = {};
    for (const part of new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(ms))) {
      if (part.type !== "literal") parts[part.type] = part.value;
    }
    return `${parts.year}-${parts.month}-${parts.day}`;
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

function getLocalHour(dateObj, timeZone = "America/New_York") {
  try {
    const part = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      hour12: false,
    })
      .formatToParts(dateObj)
      .find((p) => p.type === "hour");
    const h = Number(part && part.value);
    if (Number.isFinite(h)) return h === 24 ? 0 : h;
  } catch {}
  return dateObj.getUTCHours();
}

function truncateTitleAtWord(raw, maxLen = 68) {
  const trimmed = String(raw || "").replace(/\s+/g, " ").trim();
  if (trimmed.length <= maxLen) return trimmed;
  const keepQ = trimmed.endsWith("?");
  const cap = keepQ ? maxLen - 1 : maxLen;
  let cut = trimmed.slice(0, cap);
  const lastSpace = cut.lastIndexOf(" ");
  if (lastSpace > Math.floor(cap * 0.55)) cut = cut.slice(0, lastSpace);
  cut = cut.replace(/[\s,;:\-–—]+$/, "");
  return keepQ ? `${cut}?` : cut;
}

function stripPreachyTone(text) {
  const raw = String(text || "");
  if (!PREACHY_TONE_RE) return raw;
  const flags = PREACHY_TONE_RE.flags.includes("g") ? PREACHY_TONE_RE.flags : `${PREACHY_TONE_RE.flags}g`;
  const re = new RegExp(PREACHY_TONE_RE.source, flags);
  return raw
    .replace(re, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;!?])/g, "$1")
    .trim();
}

function pickBackedCueKeyword(narration, oldKeyword) {
  const clean = String(narration || "")
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = (clean.match(/[A-Za-z][A-Za-z0-9'-]{3,}/g) || [])
    .map((w) => w.replace(/^'+|'+$/g, ""))
    .filter((w) => w.length >= 4 && !CUE_STOPWORDS.has(w.toLowerCase()));
  if (!words.length) return "";
  const prefix = String(oldKeyword || "").trim().toLowerCase().slice(0, 3);
  if (prefix.length === 3) {
    const match = words.find((w) => w.toLowerCase().startsWith(prefix));
    if (match) return match.toLowerCase();
  }
  return words[0].toLowerCase();
}

function autoRepairProjectForGates({
  project,
  store,
  audit = {},
  truth = {},
  packaging = {},
  slopGate = { ok: true },
  run = null,
} = {}) {
  const healedNotes = [];
  let storyboardChanged = false;
  let metaChanged = false;
  let voiceChanged = false;
  let narrationChanged = false;

  const sb = project && project.storyboard && typeof project.storyboard === "object" ? project.storyboard : null;
  const allAuditChecks = Array.isArray(audit && audit.checks) ? audit.checks : [];
  const hardFailingChecks = allAuditChecks.filter((c) => c && (c.severity === "fail" || c.status === "fail"));
  const hasUnrepairableHardVisualFail = hardFailingChecks.some((c) => {
    const id = String(c.id || "");
    return id.startsWith("vis-") || id.startsWith("story-visual-");
  });
  // Fail fast: never burn 3-4 voice-seed rebuild loops when an unrepairable visual/story check is already failing
  if (hasUnrepairableHardVisualFail) {
    return {
      repaired: false,
      storyboardChanged: false,
      metaChanged: false,
      voiceChanged: false,
      notes: ["skip-auto-repair:unrepairable-visual-fail"],
    };
  }
  const nonPassAuditChecks = allAuditChecks.filter((c) => c && (c.severity === "fail" || c.severity === "warn" || c.status === "fail" || c.status === "warn"));
  const pkgFailChecks = (Array.isArray(packaging && packaging.checks) ? packaging.checks : []).filter(
    (c) => c && (c.severity === "fail" || c.status === "fail")
  );
  const checkSceneId = (c) =>
    String((c && (c.sceneId || (c.scope && c.scope !== "global" ? c.scope : ""))) || "").trim();

  // 1. Unbacked motionCues (motion-cue-missing-word-* & graph-unbacked-cue-*)
  if (sb && Array.isArray(sb.scenes)) {
    const hasCueIssue = nonPassAuditChecks.some((c) => {
      const id = String(c.id || "");
      return id.startsWith("motion-cue-missing-word-") || id.startsWith("graph-unbacked-cue-");
    });
    if (hasCueIssue) {
      for (const sc of sb.scenes) {
        if (!sc || sc.skipped || !sc.visual || !Array.isArray(sc.visual.motionCues)) continue;
        const cleanLow = String(sc.narration || "").replace(/\[[^\]]+\]/g, " ").toLowerCase();
        for (const mc of sc.visual.motionCues) {
          if (!mc || !mc.keyword) continue;
          const kw = String(mc.keyword).trim();
          if (kw && !cleanLow.includes(kw.toLowerCase())) {
            const replacement = pickBackedCueKeyword(sc.narration, kw);
            if (replacement) {
              mc.keyword = replacement;
              healedNotes.push(`${sc.id}:cue:${kw}->${replacement}`);
            } else {
              delete mc.keyword;
              healedNotes.push(`${sc.id}:cue:drop:${kw}`);
            }
            storyboardChanged = true;
          }
        }
      }
    }
  }

  // 2. Voice acoustic & pacing drift
  if (sb && Array.isArray(sb.scenes)) {
    const isIntraPitch = (c) =>
      c.category === "voice-chunk-continuity" ||
      c.id === "voice-chunk-continuity" ||
      String(c.id || "").startsWith("audio-intra-f0-");
    const isAdjPitch = (c) =>
      c.category === "inter-scene-voice-drift" && String(c.id || "").startsWith("audio-adj-f0-");
    const isAdjDb = (c) => String(c.id || "").startsWith("audio-adj-db-");
    const isAdjCps = (c) => String(c.id || "").startsWith("audio-adj-cps-");
    const isCpsBounds = (c) => String(c.id || "").startsWith("audio-cps-bounds-");
    const isPacingWpm = (c) =>
      c.category === "retention-pacing" && String(c.id || "").startsWith("pacing-wpm-");

    const voiceChecks = nonPassAuditChecks.filter(
      (c) => Boolean(checkSceneId(c)) && (isIntraPitch(c) || isAdjPitch(c) || isAdjDb(c) || isAdjCps(c) || isCpsBounds(c) || isPacingWpm(c))
    );

    if (voiceChecks.length > 0) {
      if (!sb.voice || typeof sb.voice !== "object") sb.voice = {};
      const anchorSeed = Number.isFinite(Number(sb.voiceLock && sb.voiceLock.anchorSeed))
        ? Math.floor(Number(sb.voiceLock.anchorSeed))
        : 42;
      const baseSpeed = Number(sb.voice.speed) || 1.0;
      const avgWpm = Number(audit && audit.summaryMetrics && audit.summaryMetrics.avgWpm) || 0;
      const sceneMatrix = Array.isArray(audit && audit.sceneMatrix) ? audit.sceneMatrix : [];
      const hasPacingIssue = voiceChecks.some(isPacingWpm);
      const bumpedSeedScenes = new Set();
      const adjustedSpeedScenes = new Set();

      if (hasPacingIssue && avgWpm > 0 && avgWpm < 132 && baseSpeed < 1.04) {
        const nextBase = Number(Math.min(1.06, Math.max(1.02, baseSpeed + 0.16)).toFixed(2));
        if (nextBase !== baseSpeed) {
          sb.voice.speed = nextBase;
          healedNotes.push(`global:${baseSpeed}->${nextBase}`);
          storyboardChanged = true;
          voiceChanged = true;
        }
      }
      const effectiveBase = Number(sb.voice.speed) || 1.0;

      const bumpSeed = (sc, sid) => {
        if (bumpedSeedScenes.has(sid)) return;
        const curSeed = Number.isFinite(Number(sc.seed)) ? Math.floor(Number(sc.seed)) : anchorSeed;
        sc.seed = curSeed + 3;
        bumpedSeedScenes.add(sid);
        healedNotes.push(`${sid}:seed:${curSeed}->${sc.seed}`);
        storyboardChanged = true;
        voiceChanged = true;
      };

      for (const fc of voiceChecks) {
        const sid = checkSceneId(fc);
        if (!sid) continue;
        const sc = sb.scenes.find((s) => s && s.id === sid);
        if (!sc) continue;

        if (isIntraPitch(fc)) {
          const prevNarration = String(sc.narration || "");
          const nextNarration = prevNarration.replace(/\s*\[pause\s+[^\]]+\]\s*/gi, " ").replace(/\s+/g, " ").trim();
          if (nextNarration !== prevNarration) {
            sc.narration = nextNarration;
            narrationChanged = true;
            storyboardChanged = true;
            voiceChanged = true;
            healedNotes.push(`${sid}:strip-pause`);
          }
          bumpSeed(sc, sid);
        }
        if (isAdjPitch(fc)) {
          bumpSeed(sc, sid);
        }
        if (isAdjDb(fc)) {
          bumpSeed(sc, sid);
          if (!sb.voiceLock || sb.voiceLock.enforce !== true) {
            sb.voiceLock = { ...(sb.voiceLock || {}), enforce: true };
            healedNotes.push(`${sid}:enforce-voice-lock`);
            storyboardChanged = true;
            voiceChanged = true;
          }
        }
        if (isPacingWpm(fc)) {
          const sm = sceneMatrix.find((m) => m && m.sceneId === sid);
          const msgMatch = /(\d+)\s*WPM/i.exec(String(fc.message || ""));
          const curWpm = Number((sm && sm.wpm) || (msgMatch && msgMatch[1]) || 0);
          const curSceneSpeed = Number(sc.speed) || baseSpeed;
          let nextSceneSpeed = effectiveBase;
          if (curWpm > 0 && curWpm < 135) {
            const factor = Math.min(1.32, Math.max(1.08, 148 / Math.max(60, curWpm)));
            nextSceneSpeed = Number(Math.min(1.24, Math.max(effectiveBase, curSceneSpeed * factor)).toFixed(2));
          } else if (curWpm > 175) {
            const isHookScene = Boolean((sc.storyBeat && sc.storyBeat.intent === "hook") || /hook/i.test(sid));
            const minSpeedFloor = isHookScene ? 0.92 : 0.88;
            const factor = Math.max(0.84, Math.min(0.96, 155 / curWpm));
            nextSceneSpeed = Number(Math.max(minSpeedFloor, curSceneSpeed * factor).toFixed(2));
          }
          if (nextSceneSpeed !== (Number(sc.speed) || 0)) {
            sc.speed = nextSceneSpeed;
            adjustedSpeedScenes.add(sid);
            healedNotes.push(`${sid}:speed:${curSceneSpeed}->${nextSceneSpeed}`);
            storyboardChanged = true;
            voiceChanged = true;
          } else if (curWpm > 185 && !/\[pause\s/i.test(String(sc.narration || ""))) {
            const rawNarr = String(sc.narration || "").trim();
            const punctMatch = /([—,;])\s+/.exec(rawNarr);
            let nextNarr = rawNarr;
            if (punctMatch && punctMatch.index > 3 && punctMatch.index < rawNarr.length - 5) {
              const cutAt = punctMatch.index + punctMatch[0].length;
              nextNarr = `${rawNarr.slice(0, cutAt)}[pause 0.35s] ${rawNarr.slice(cutAt)}`;
            } else {
              const words = rawNarr.split(/\s+/).filter(Boolean);
              if (words.length >= 6) {
                const mid = Math.floor(words.length / 2);
                nextNarr = `${words.slice(0, mid).join(" ")} [pause 0.35s] ${words.slice(mid).join(" ")}`;
              }
            }
            if (nextNarr !== rawNarr) {
              sc.narration = nextNarr;
              if (sb.factCheck && typeof sb.factCheck === "object") {
                sb.factCheck.scriptFingerprint = computeFactScriptFingerprint(sb);
              }
              narrationChanged = true;
              storyboardChanged = true;
              voiceChanged = true;
              healedNotes.push(`${sid}:insert-pause:0.35s`);
            }
          }
        }
        if (isAdjCps(fc) && !adjustedSpeedScenes.has(sid)) {
          const m = /from\s+([\d.]+)\s+to\s+([\d.]+)\s*chars\/sec/i.exec(String(fc.message || ""));
          const prevCps = m ? Number(m[1]) : 0;
          const curCps = m ? Number(m[2]) : 0;
          if (prevCps > 0 && curCps > 0) {
            const curSceneSpeed = Number(sc.speed) || effectiveBase;
            const rawFactor = 0.5 + 0.5 * (prevCps / curCps);
            const factor = Math.max(0.8, Math.min(1.24, rawFactor));
            const nextSceneSpeed = Number(Math.max(0.8, Math.min(1.24, curSceneSpeed * factor)).toFixed(2));
            if (nextSceneSpeed !== (Number(sc.speed) || 0)) {
              sc.speed = nextSceneSpeed;
              adjustedSpeedScenes.add(sid);
              healedNotes.push(`${sid}:cps-speed:${curSceneSpeed}->${nextSceneSpeed}`);
              storyboardChanged = true;
              voiceChanged = true;
            }
          }
        }
        if (isCpsBounds(fc) && !adjustedSpeedScenes.has(sid)) {
          const m = /([\d.]+)\s*chars\/sec/i.exec(String(fc.message || ""));
          const curCps = m ? Number(m[1]) : 0;
          if (curCps > 0) {
            const curSceneSpeed = Number(sc.speed) || effectiveBase;
            const factor = curCps < 8.5 ? 1.18 : curCps > 23.0 ? 0.85 : 1.0;
            const nextSceneSpeed = Number(Math.max(0.8, Math.min(1.24, curSceneSpeed * factor)).toFixed(2));
            if (factor !== 1.0 && nextSceneSpeed !== (Number(sc.speed) || 0)) {
              sc.speed = nextSceneSpeed;
              adjustedSpeedScenes.add(sid);
              healedNotes.push(`${sid}:cps-bounds:${curSceneSpeed}->${nextSceneSpeed}`);
              storyboardChanged = true;
              voiceChanged = true;
            }
          }
        }
      }
    }
  }

  // 3. Packaging hard fails
  if (pkgFailChecks.length > 0 && project) {
    const metaPatch = {};
    const curTitle = String(project.title || (sb && sb.title) || "").trim();
    for (const pc of pkgFailChecks) {
      const pid = String(pc.id || "");
      if (pid === "yt-title-too-long") {
        const nextTitle = truncateTitleAtWord(metaPatch.title || curTitle, 68);
        if (nextTitle && nextTitle !== curTitle) {
          metaPatch.title = nextTitle;
          if (sb) {
            sb.title = nextTitle;
            storyboardChanged = true;
          }
          healedNotes.push(`pkg:title-truncate:${nextTitle.length}c`);
        }
      } else if (pid === "yt-title-short") {
        const candidate = String((sb && sb.title) || project.topic || "").trim();
        let nextTitle = candidate.length >= 12 ? candidate : `Weird Nature: ${curTitle || "Daily Fact"}`;
        nextTitle = truncateTitleAtWord(nextTitle, 68);
        if (nextTitle.length >= 12 && nextTitle !== curTitle) {
          metaPatch.title = nextTitle;
          if (sb) {
            sb.title = nextTitle;
            storyboardChanged = true;
          }
          healedNotes.push(`pkg:title-enrich:${nextTitle.length}c`);
        }
      } else if (pid === "yt-title-preachy") {
        const base = metaPatch.title || curTitle;
        const cleaned = stripPreachyTone(base);
        if (cleaned && cleaned !== base) {
          metaPatch.title = cleaned;
          if (sb) {
            sb.title = cleaned;
            storyboardChanged = true;
          }
          healedNotes.push("pkg:title-depreach");
        }
      } else if (pid === "yt-hook-preachy" && sb && Array.isArray(sb.scenes)) {
        const firstScene = sb.scenes.find((s) => s && !s.skipped);
        if (firstScene && firstScene.narration) {
          const cleaned = stripPreachyTone(firstScene.narration);
          if (cleaned && cleaned !== firstScene.narration) {
            firstScene.narration = cleaned;
            narrationChanged = true;
            storyboardChanged = true;
            voiceChanged = true;
            healedNotes.push(`${firstScene.id}:hook-depreach`);
          }
        }
      } else if (pid.startsWith("yt-link-unsafe-")) {
        const field = String(pc.scope || pid.slice("yt-link-unsafe-".length));
        if (field === "repoUrl" || field === "blogUrl" || field === "relatedVideoUrl") {
          const val = project[field];
          if (val) {
            const check = canonicalizePublicLink(val);
            if (!check.valid || !check.publicSafe) {
              metaPatch[field] = "";
              healedNotes.push(`pkg:clear-unsafe-${field}`);
            }
          }
        } else if (field.startsWith("links[") && Array.isArray(project.links)) {
          const safeLinks = (metaPatch.links || project.links).filter((l) => {
            const u = typeof l === "string" ? l : l && (l.url || l.href);
            if (!u) return false;
            const check = canonicalizePublicLink(u);
            return check.valid && check.publicSafe;
          });
          if (safeLinks.length !== (metaPatch.links || project.links).length) {
            metaPatch.links = safeLinks;
            healedNotes.push("pkg:prune-unsafe-links");
          }
        }
      }
    }
    if (Object.keys(metaPatch).length > 0 && store && typeof store.updateMeta === "function") {
      store.updateMeta(project.id, metaPatch);
      metaChanged = true;
    }
  }

  // 4. Slop Day 9:16 Short promo outro cleanup
  if (sb && slopGate && !slopGate.ok && slopGate.code === "SLOP_SHORT_PROMO_OUTRO_BLOCKED") {
    if (sb.closingLoop && sb.closingLoop.enabled === true) {
      sb.closingLoop = { ...sb.closingLoop, enabled: false };
      storyboardChanged = true;
      healedNotes.push("slop:disable-closing-loop");
    }
    const flagged = new Set(Array.isArray(slopGate.blockedSceneIds) ? slopGate.blockedSceneIds : []);
    const promoRe = /\b(github|git\s*hub|subscribe|example\s*user|exampleuser)\b/gi;
    for (const sc of sb.scenes || []) {
      if (!sc) continue;
      if (flagged.size && !flagged.has(String(sc.id || "unnamed"))) continue;
      let scDirty = false;
      if (sc.showOutroStrip !== undefined) {
        delete sc.showOutroStrip;
        scDirty = true;
      }
      if (sc.visual && typeof sc.visual === "object") {
        if (sc.visual.showOutroStrip !== undefined) {
          delete sc.visual.showOutroStrip;
          scDirty = true;
        }
        if (sc.visual.repoUrl !== undefined) {
          delete sc.visual.repoUrl;
          scDirty = true;
        }
        if (sc.visual.template === "outro") {
          delete sc.visual.template;
          scDirty = true;
        }
      }
      if (sc.narration && promoRe.test(String(sc.narration))) {
        promoRe.lastIndex = 0;
        const nextNarr = String(sc.narration)
          .replace(promoRe, "")
          .replace(/\s{2,}/g, " ")
          .replace(/\s+([,.;!?])/g, "$1")
          .trim();
        if (nextNarr !== sc.narration) {
          sc.narration = nextNarr;
          narrationChanged = true;
          voiceChanged = true;
          scDirty = true;
        }
      }
      if (scDirty) {
        storyboardChanged = true;
        healedNotes.push(`${sc.id || "scene"}:strip-promo-outro`);
      }
    }
  }

  if (storyboardChanged && sb) {
    if (narrationChanged && sb.factCheck && sb.factCheck.verified) {
      sb.factCheck.scriptFingerprint = computeFactScriptFingerprint(sb, { assetsDir: project.assetsDir || "" });
    }
    if (store && typeof store.saveStoryboard === "function") {
      store.saveStoryboard(project.id, sb);
    }
  }

  return {
    repaired: healedNotes.length > 0,
    storyboardChanged,
    metaChanged,
    voiceChanged,
    notes: healedNotes,
  };
}

function createPipelineRunner({
  store,
  veoClient = null,
  localVideoClient = null,
  colabClient = null,
  assembler = null,
  youtube = null,
  channelGuard = null,
  workbench = null,
  communityEngager = null,
  dailyPipeline = null,
  ffmpegBin = "ffmpeg",
  auditBuildFn = auditBuild,
  auditTruthFn = auditStoryboardTruth,
  auditPackagingFn = auditYouTubePackaging,
  auditStagesFn = null,
  prepareAudioFn = null,
  getCreatorBrand = () => ({}),
  getDefaultLinks = () => [],
  getRecentProjectTitles = () => [],
  statePath = DEFAULT_STATE_PATH,
  pollIntervalMs = 15000,
  vramWaitMs = 360000,
  vramPollMs = 15000,
  voiceWaitMs = 90000,
  thermalCooldownMs = 120000,
  autoTickOnEnqueue = true,
  onEvent = () => {},
  onAlert = () => {},
} = {}) {
  let state = { version: 1, runs: [], alerts: [], cadenceFailovers: {} };
  let timer = null;
  let ticking = false;
  let stopped = false;

  function pruneCadenceFailovers(map) {
    if (!map || typeof map !== "object") return {};
    const cutoffMs = Date.now() - 14 * 24 * 60 * 60 * 1000;
    const out = {};
    for (const [k, val] of Object.entries(map)) {
      const ms = Date.parse(`${k}T00:00:00Z`);
      if (Number.isFinite(ms) && ms >= cutoffMs && val && typeof val === "object") {
        out[k] = val;
      }
    }
    return out;
  }

  function load() {
    const loaded = readJsonSafe(statePath, null);
    if (loaded && Array.isArray(loaded.runs)) {
      state = {
        version: 1,
        runs: loaded.runs,
        alerts: Array.isArray(loaded.alerts) ? loaded.alerts.slice(0, MAX_ALERTS) : [],
        cadenceFailovers: pruneCadenceFailovers(loaded.cadenceFailovers),
      };
    } else {
      state = { version: 1, runs: [], alerts: [], cadenceFailovers: {} };
    }
    // Reconcile any in-flight local-video fallback whose primary already failed before restart
    for (const run of state.runs) {
      if (!run || TERMINAL_STAGES.has(run.stage)) continue;
      if (run.engine === "local-video" && !run.autoPublish) {
        const failedPrimary = findFailedAutoPublishPrimary(run);
        if (failedPrimary) promoteLocalRunFromPrimary(run, failedPrimary);
      }
    }
  }

  function save() {
    // Keep all non-terminal runs plus most recent terminal runs
    const active = state.runs.filter((r) => !TERMINAL_STAGES.has(r.stage));
    const done = state.runs.filter((r) => TERMINAL_STAGES.has(r.stage)).slice(-MAX_HISTORY_RUNS);
    state.runs = [...active, ...done].sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));
    state.alerts = Array.isArray(state.alerts) ? state.alerts.slice(0, MAX_ALERTS) : [];
    state.cadenceFailovers = pruneCadenceFailovers(state.cadenceFailovers);
    writeJsonAtomic(statePath, state);
  }

  function getCadenceStatus() {
    const dailyCfg = dailyPipeline && typeof dailyPipeline.getConfig === "function" ? dailyPipeline.getConfig() : {};
    const tz = dailyCfg.scheduleTimezone || "America/New_York";
    const todayKey = getLocalDateStr(new Date().toISOString(), tz);
    const todayEntry = (state.cadenceFailovers && state.cadenceFailovers[todayKey]) || null;
    const rawMax = Number(dailyCfg.cadenceMaxFailoversPerDay);
    const maxFailoversPerDay = Number.isFinite(rawMax) ? Math.max(0, Math.min(5, Math.floor(rawMax))) : 2;
    return {
      todayKey,
      todayFailovers: todayEntry ? Number(todayEntry.count) || 0 : 0,
      maxFailoversPerDay,
      enabled: dailyCfg.cadenceFailoverEnabled === true,
      autoRepairEnabled: dailyCfg.autoRepairEnabled !== false,
      recentFailovers: state.cadenceFailovers || {},
    };
  }

  function findPairedLocalSibling(run) {
    if (!run || run.engine === "local-video" || !run.autoPublish || !run.pairId) return null;
    const pairRuns = state.runs.filter((r) => r && r.pairId === run.pairId);
    if (pairRuns.some((r) => r.youtube && r.youtube.videoId)) return null;
    return (
      pairRuns.find(
        (r) =>
          r.id !== run.id &&
          r.engine === "local-video" &&
          r.stage !== "cancelled" &&
          !(r.youtube && r.youtube.videoId)
      ) || null
    );
  }

  function convertScenesToLocalVideo(proj, scenes) {
    const sbMut = proj && proj.storyboard;
    if (!sbMut || !Array.isArray(scenes) || !scenes.length) return 0;
    const isLandscape = String(proj.format || sbMut.format || "").trim() === "16:9";
    let converted = 0;
    for (const sc of scenes) {
      if (!sc || sc.skipped) continue;
      const v = sc.visual || {};
      const outName = path.basename(String(v.src || `${sc.id}.mp4`));
      const outPath = path.join(proj.assetsDir, outName);
      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) continue;
      const kfFallback = String(v.keyframe || (sbMut.thumbnail && sbMut.thumbnail.bgImage) || "").trim();
      sc.visual = {
        ...v,
        type: "local-video",
        engine: "ltx-i2v",
        ...(kfFallback ? { keyframe: kfFallback } : {}),
        src: outName,
        width: isLandscape ? 768 : 448,
        height: isLandscape ? 448 : 768,
        maxChunks: 2,
        steps: 24,
        guidanceScale: 3.0,
        superRes: "realesrgan-x2",
        durationSec: v.durationSec || 5,
      };
      converted += 1;
    }
    if (converted > 0) {
      if (sbMut.styleLock && Array.isArray(sbMut.styleLock.allowedVisualTypes) && !sbMut.styleLock.allowedVisualTypes.includes("local-video")) {
        sbMut.styleLock.allowedVisualTypes.push("local-video");
      }
      if (typeof store.saveStoryboard === "function") {
        store.saveStoryboard(proj.id, sbMut);
      }
    }
    return converted;
  }

  async function handleUnrecoverableFailure(run, message, { lastError = "" } = {}) {
    const promoted = findPairedLocalSibling(run);
    if (promoted) {
      setStage(run, "needs_attention", message, { lastError });
      return;
    }

    const dailyCfg = dailyPipeline && typeof dailyPipeline.getConfig === "function" ? dailyPipeline.getConfig() : {};
    const tz = dailyCfg.scheduleTimezone || "America/New_York";
    const todayKey = getLocalDateStr(new Date().toISOString(), tz);
    const inCooldown = Boolean(dailyCfg.cooldownUntil && Date.parse(dailyCfg.cooldownUntil) > Date.now());
    const occupiedDates = collectOccupiedDates(tz, run.projectId);
    const hasOtherActiveAutoPublish = state.runs.some(
      (r) => r && r.id !== run.id && r.autoPublish === true && !TERMINAL_STAGES.has(r.stage)
    );
    const rawMax = Number(dailyCfg.cadenceMaxFailoversPerDay);
    const maxFailoversPerDay = Number.isFinite(rawMax) ? Math.max(0, Math.min(5, Math.floor(rawMax))) : 2;
    const todayEntry = (state.cadenceFailovers && state.cadenceFailovers[todayKey]) || {
      count: 0,
      failedRunIds: [],
      failedProjectIds: [],
      replacementProjectIds: [],
    };

    const canFailover =
      dailyCfg.cadenceFailoverEnabled === true &&
      run.autoPublish === true &&
      dailyPipeline &&
      typeof dailyPipeline.triggerRun === "function" &&
      lastError !== "channel_cooldown" &&
      !inCooldown &&
      !occupiedDates.includes(todayKey) &&
      !hasOtherActiveAutoPublish;

    if (canFailover && todayEntry.count < maxFailoversPerDay) {
      const nextEntry = {
        count: todayEntry.count + 1,
        failedRunIds: [...(todayEntry.failedRunIds || []), run.id],
        failedProjectIds: [...(todayEntry.failedProjectIds || []), run.projectId],
        replacementProjectIds: [...(todayEntry.replacementProjectIds || [])],
      };
      if (!state.cadenceFailovers) state.cadenceFailovers = {};
      state.cadenceFailovers[todayKey] = nextEntry;
      save();

      try {
        const res = await dailyPipeline.triggerRun({
          reason: "cadence-failover",
          cadenceFailoverFromRunId: run.id,
          failedProjectId: run.projectId,
          ignoreCooldown: false,
        });
        if (res && res.ok && !res.skipped) {
          const replacementProjectId =
            (res.run && Array.isArray(res.run.runs) && res.run.runs[0] && res.run.runs[0].projectId) || "";
          const replacementTopic = (res.run && res.run.topic) || "";
          if (replacementProjectId) {
            nextEntry.replacementProjectIds.push(replacementProjectId);
          }
          run.failoverTriggered = true;
          run.failoverReplacementProjectId = replacementProjectId;
          run.failoverTopic = replacementTopic;
          run.failoverAt = new Date().toISOString();
          setStage(
            run,
            "failed_over",
            `Auto-failover to next topic '${replacementTopic}' (${replacementProjectId}) after: ${message}`,
            { lastError }
          );
          emitAlert({
            id: `pa-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
            severity: "warn",
            code: "cadence_failover_triggered",
            runId: run.id,
            projectId: run.projectId,
            pairId: run.pairId || "",
            engine: run.engine,
            stage: "failed_over",
            message: run.lastMessage,
            error: lastError || "",
            actionHint: `Automatically advanced to next topic '${replacementTopic}' (${replacementProjectId})`,
            publishAt: run.publishAt || "",
            fallbackPromoted: true,
            fallbackRunId: replacementProjectId,
            timestamp: new Date().toISOString(),
          });
          return;
        }
      } catch (err) {
        addLog(run, `Cadence failover trigger failed: ${err && err.message ? err.message : String(err)}`);
      }
      setStage(run, "needs_attention", message, { lastError });
      return;
    }

    if (canFailover && todayEntry.count >= maxFailoversPerDay) {
      setStage(
        run,
        "needs_attention",
        `${message} (cadence failover circuit breaker reached: ${todayEntry.count}/${maxFailoversPerDay} today)`,
        { lastError }
      );
      return;
    }

    setStage(run, "needs_attention", message, { lastError });
  }

  function emitAlert(alert) {
    if (!alert) return;
    if (!Array.isArray(state.alerts)) state.alerts = [];
    state.alerts.unshift(alert);
    if (state.alerts.length > MAX_ALERTS) state.alerts = state.alerts.slice(0, MAX_ALERTS);
    save();
    try {
      onAlert(alert);
    } catch {}
  }

  function listAlerts() {
    return Array.isArray(state.alerts) ? state.alerts.slice() : [];
  }

  function findFailedAutoPublishPrimary(localRun) {
    if (!localRun || !localRun.pairId) return null;
    const pairRuns = state.runs.filter((r) => r && r.pairId === localRun.pairId);
    if (pairRuns.some((r) => r.youtube && r.youtube.videoId)) return null;
    return (
      pairRuns.find(
        (r) =>
          r.id !== localRun.id &&
          r.engine !== "local-video" &&
          r.autoPublish === true &&
          ["needs_attention", "failed", "cancelled"].includes(r.stage)
      ) || null
    );
  }

  function promoteLocalRunFromPrimary(localRun, primaryRun) {
    if (!localRun || !primaryRun) return null;
    if (localRun.promotedFromPrimaryId || localRun.stage === "cancelled") return null;
    if (localRun.youtube && localRun.youtube.videoId) return null;
    localRun.autoPublish = true;
    localRun.allowPublic = primaryRun.allowPublic !== false;
    localRun.promotedFromPrimaryId = primaryRun.id;
    localRun.publishAt = localRun.publishAt || primaryRun.publishAt || "";
    localRun.priority = Math.min(Number(localRun.priority) || 5, 2);
    addLog(
      localRun,
      `Auto-promoted local-video fallback to publish missed primary slot (${primaryRun.id} is ${primaryRun.stage})`
    );
    return localRun;
  }

  function promoteLocalFallbackForPrimary(primaryRun) {
    if (!primaryRun || primaryRun.engine === "local-video" || !primaryRun.autoPublish || !primaryRun.pairId) {
      return null;
    }
    const pairRuns = state.runs.filter((r) => r && r.pairId === primaryRun.pairId);
    if (pairRuns.some((r) => r.youtube && r.youtube.videoId)) return null;
    const localRun = pairRuns.find(
      (r) =>
        r.id !== primaryRun.id &&
        r.engine === "local-video" &&
        r.stage !== "cancelled" &&
        !(r.youtube && r.youtube.videoId)
    );
    if (!localRun) return null;
    return promoteLocalRunFromPrimary(localRun, primaryRun);
  }

  function emit(run) {
    try {
      onEvent({
        type: "pipeline-run",
        run: { ...run, logs: Array.isArray(run.logs) ? run.logs.slice(-15) : [] },
      });
    } catch {}
  }

  function addLog(run, msg) {
    const line = `[${new Date().toISOString().slice(11, 19)}] ${String(msg || "").trim()}`;
    if (!Array.isArray(run.logs)) run.logs = [];
    run.logs.push(line);
    if (run.logs.length > MAX_LOGS) run.logs = run.logs.slice(-MAX_LOGS);
    run.lastMessage = String(msg || "").trim();
    run.updatedAt = new Date().toISOString();
    save();
    emit(run);
  }

  function setStage(run, stage, message = "", extra = {}) {
    const prevStage = run.stage;
    run.stage = stage;
    Object.assign(run, extra);
    if (TERMINAL_STAGES.has(stage)) {
      run.completedAt = run.completedAt || new Date().toISOString();
    } else {
      run.completedAt = null;
    }
    addLog(run, message || `Stage -> ${stage}`);
    if ((stage === "needs_attention" || stage === "failed") && prevStage !== stage) {
      const promoted = promoteLocalFallbackForPrimary(run);
      const { code, actionHint } = classifyAlert(run, message, run.lastError);
      emitAlert({
        id: `pa-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
        severity: "error",
        code,
        runId: run.id,
        projectId: run.projectId,
        pairId: run.pairId || "",
        engine: run.engine,
        stage,
        message: run.lastMessage,
        error: run.lastError || "",
        actionHint,
        publishAt: run.publishAt || "",
        fallbackPromoted: Boolean(promoted),
        fallbackRunId: promoted ? promoted.id : "",
        timestamp: new Date().toISOString(),
      });
    }
  }

  function listRuns() {
    return state.runs
      .slice()
      .sort((a, b) => {
        const ta = TERMINAL_STAGES.has(a.stage) ? 1 : 0;
        const tb = TERMINAL_STAGES.has(b.stage) ? 1 : 0;
        if (ta !== tb) return ta - tb;
        if (!ta && (a.priority || 10) !== (b.priority || 10)) return (a.priority || 10) - (b.priority || 10);
        return Date.parse(b.updatedAt || b.createdAt || 0) - Date.parse(a.updatedAt || a.createdAt || 0);
      });
  }

  function getRun(id) {
    const cleanId = String(id || "").trim();
    return state.runs.find((r) => r.id === cleanId) || null;
  }

  function getBusyProjectIds() {
    return new Set(
      state.runs.filter((r) => !TERMINAL_STAGES.has(r.stage) && r.stage !== "queued").map((r) => r.projectId)
    );
  }

  function enqueueProject({
    projectId,
    pairId = "",
    engine = "",
    priority = 5,
    accountId = "",
    autoPublish = true,
    allowPublic = true,
    privacyStatus = "",
    publishAt = "",
    minAuditScore = 80,
    hubProjectId = "",
    companionShortIds = null,
    cadenceFailoverFromRunId = "",
  } = {}) {
    const cleanPid = String(projectId || "").trim();
    if (!cleanPid) {
      throw Object.assign(new Error("projectId is required"), { statusCode: 400 });
    }
    const proj = store && typeof store.getProject === "function" ? store.getProject(cleanPid) : null;
    if (!proj) {
      throw Object.assign(new Error(`Project '${cleanPid}' not found`), { statusCode: 404 });
    }
    if ((hubProjectId || Array.isArray(companionShortIds)) && typeof store.updateMeta === "function") {
      const linkPatch = {};
      if (hubProjectId) linkPatch.hubProjectId = String(hubProjectId).trim();
      if (Array.isArray(companionShortIds)) {
        linkPatch.companionShortIds = companionShortIds.map((s) => String(s || "").trim()).filter(Boolean);
      }
      if (Object.keys(linkPatch).length) store.updateMeta(cleanPid, linkPatch);
    }
    const existing = state.runs.find((r) => r.projectId === cleanPid && !TERMINAL_STAGES.has(r.stage));
    if (existing) {
      return { ok: true, duplicate: true, run: existing };
    }
    const resolvedEngine = engine || detectEngineFromProject(proj);
    const now = new Date().toISOString();
    const dailyCfg = dailyPipeline && typeof dailyPipeline.getConfig === "function" ? dailyPipeline.getConfig() : {};
    const run = {
      id: `pr-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
      projectId: cleanPid,
      pairId: String(pairId || proj.pairId || "").trim(),
      engine: resolvedEngine,
      priority: Number.isFinite(Number(priority)) ? Number(priority) : resolvedEngine === "omni-video" ? 1 : 2,
      stage: "queued",
      accountId: String(accountId || dailyCfg.accountId || "slopaioftheday").trim(),
      autoPublish: autoPublish !== undefined ? Boolean(autoPublish) : true,
      allowPublic: allowPublic !== undefined ? Boolean(allowPublic) : true,
      privacyStatus: String(privacyStatus || "").trim(),
      publishAt: String(publishAt || "").trim(),
      minAuditScore: Math.max(50, Math.min(100, Number(minAuditScore || dailyCfg.minAuditScore || 80) || 80)),
      activeClipIndex: 0,
      activeClipFile: "",
      activeRemoteJobId: "",
      activeRemoteUrl: "",
      activeRemoteClipFile: "",
      clipRetries: {},
      buildRetries: 0,
      voiceHealAttempts: 0,
      repairAttempts: 0,
      gracefulPublish: false,
      failoverTriggered: false,
      failoverReplacementProjectId: "",
      failoverTopic: "",
      cadenceFailoverFromRunId: String(cadenceFailoverFromRunId || proj.cadenceFailoverFromRunId || "").trim(),
      lastMessage: "Queued for automated execution",
      lastError: null,
      gateSummary: null,
      youtube: null,
      logs: [`[${now.slice(11, 19)}] Enqueued ${cleanPid} (${resolvedEngine})`],
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
    state.runs.unshift(run);
    save();
    emit(run);
    // Trigger background tick promptly without blocking response
    if (autoTickOnEnqueue) {
      setImmediate(() => {
        if (!stopped) tick().catch(() => {});
      });
    }
    return { ok: true, duplicate: false, run };
  }

  function enqueuePair({
    omniProjectId,
    gpuProjectId,
    pairId = "",
    omniPublishAt = "",
    challengerPublishAt = "",
    publishChallenger,
    challengerPrivacyStatus = "",
    accountId = "",
    allowPublic = true,
    autoPublish = true,
    minAuditScore = 80,
  } = {}) {
    if (!omniProjectId && !gpuProjectId) {
      throw Object.assign(new Error("At least one of omniProjectId or gpuProjectId is required"), { statusCode: 400 });
    }
    const dailyCfg = dailyPipeline && typeof dailyPipeline.getConfig === "function" ? dailyPipeline.getConfig() : {};
    const effectivePublishChallenger =
      publishChallenger !== undefined ? Boolean(publishChallenger) : Boolean(dailyCfg.publishChallenger);
    const effectiveChallengerPrivacy = String(
      challengerPrivacyStatus || dailyCfg.challengerPrivacyStatus || ""
    ).trim();
    const challengerIsPublic =
      effectivePublishChallenger && (!effectiveChallengerPrivacy || effectiveChallengerPrivacy === "public");
    const created = [];
    if (omniProjectId) {
      created.push(
        enqueueProject({
          projectId: omniProjectId,
          pairId,
          engine: "omni-video",
          priority: 1,
          accountId,
          autoPublish,
          allowPublic,
          publishAt: omniPublishAt,
          minAuditScore,
        })
      );
    }
    if (gpuProjectId) {
      created.push(
        enqueueProject({
          projectId: gpuProjectId,
          pairId,
          engine: "local-video",
          priority: effectivePublishChallenger ? 2 : 5,
          accountId,
          autoPublish: Boolean(autoPublish && effectivePublishChallenger),
          allowPublic: Boolean(allowPublic && challengerIsPublic),
          privacyStatus: effectivePublishChallenger ? effectiveChallengerPrivacy : "",
          publishAt: challengerIsPublic ? challengerPublishAt : "",
          minAuditScore,
        })
      );
    }
    return { ok: true, runs: created.map((c) => c.run), duplicates: created.filter((c) => c.duplicate).length };
  }

  function retryRun(id) {
    const run = getRun(id);
    if (!run) throw Object.assign(new Error(`Pipeline run '${id}' not found`), { statusCode: 404 });
    if (!TERMINAL_STAGES.has(run.stage)) {
      return { ok: true, alreadyActive: true, run };
    }
    run.lastError = null;
    run.buildRetries = 0;
    run.voiceHealAttempts = 0;
    run.repairAttempts = 0;
    run.gracefulPublish = false;
    run.failoverTriggered = false;
    run.failoverReplacementProjectId = "";
    run.failoverTopic = "";
    run.clipRetries = {};
    // Preserve activeRemoteJobId so a completed/in-flight GPU host job still re-attaches cleanly!
    const proj = store && typeof store.getProject === "function" ? store.getProject(run.projectId) : null;
    const hasBuild = Boolean(proj && Array.isArray(proj.builds) && proj.builds.length > 0);
    const nextStage =
      run.stage === "needs_attention" && hasBuild && run.gateSummary ? "verifying_gates" : "rendering_clips";
    setStage(run, nextStage, `Manual retry requested -> resuming at ${nextStage}`);
    if (autoTickOnEnqueue) {
      setImmediate(() => {
        if (!stopped) tick().catch(() => {});
      });
    }
    return { ok: true, run };
  }

  function cancelRun(id) {
    const run = getRun(id);
    if (!run) throw Object.assign(new Error(`Pipeline run '${id}' not found`), { statusCode: 404 });
    if (TERMINAL_STAGES.has(run.stage)) return { ok: true, run };
    setStage(run, "cancelled", "Cancelled by user");
    return { ok: true, run };
  }

  function pickNextRun() {
    const nowMs = Date.now();
    const nonTerminal = state.runs.filter((r) => {
      if (TERMINAL_STAGES.has(r.stage)) return false;
      if (r.stage === "waiting_publish_window" && r.nextPublishCheckAt) {
        const wakeMs = Date.parse(r.nextPublishCheckAt);
        if (Number.isFinite(wakeMs) && wakeMs > nowMs) return false;
      }
      return true;
    });
    if (!nonTerminal.length) return null;
    const byPriority = (a, b) => {
      if ((a.priority || 10) !== (b.priority || 10)) return (a.priority || 10) - (b.priority || 10);
      return Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0);
    };
    const active = nonTerminal.filter((r) => r.stage !== "queued").sort(byPriority);
    if (active.length) return active[0];
    return nonTerminal.slice().sort(byPriority)[0];
  }

  function collectOccupiedDates(timeZone, excludeProjectId = "", { format = "" } = {}) {
    const out = [];
    const wantFormat = String(format || "").trim();
    const projects = store && typeof store.listProjects === "function" ? store.listProjects() || [] : [];
    for (const p of projects) {
      if (!p || p.id === excludeProjectId) continue;
      const full = typeof store.getProject === "function" ? store.getProject(p.id) || p : p;
      const yt = full && full.youtube;
      if (!yt || !yt.videoId && !yt.publishAt) continue;
      if (wantFormat) {
        const pf = String(full.format || (full.storyboard && full.storyboard.format) || "").trim();
        if (pf && pf !== wantFormat) continue;
      }
      const rawAt = yt.publishAt
        ? String(yt.publishAt).trim()
        : yt.privacyStatus === "public"
          ? String(yt.publishedAt || yt.uploadedAt || "").trim()
          : "";
      if (!rawAt) continue;
      const d = getLocalDateStr(rawAt, timeZone);
      if (d && !out.includes(d)) out.push(d);
    }
    return out;
  }

  function findRecentPublicPublishMs({ excludeProjectId = "", accountId = "", format = "" } = {}) {
    const wantFormat = String(format || "").trim();
    const wantAccount = String(accountId || "").trim();
    let newestMs = 0;
    const projects = store && typeof store.listProjects === "function" ? store.listProjects() || [] : [];
    for (const p of projects) {
      if (!p || p.id === excludeProjectId) continue;
      const full = typeof store.getProject === "function" ? store.getProject(p.id) || p : p;
      const yt = full && full.youtube;
      if (!yt || yt.privacyStatus !== "public") continue;
      if (wantAccount && yt.accountId && yt.accountId !== wantAccount) continue;
      if (wantFormat) {
        const pf = String(full.format || (full.storyboard && full.storyboard.format) || "").trim();
        if (pf && pf !== wantFormat) continue;
      }
      const rawAt = String(yt.publishAt || yt.publishedAt || yt.uploadedAt || "").trim();
      const ms = Date.parse(rawAt);
      if (Number.isFinite(ms) && ms > newestMs) newestMs = ms;
    }
    return newestMs;
  }

  async function runRenderingClips(run) {
    const proj = store.getProject(run.projectId);
    if (!proj || !proj.storyboard) {
      setStage(run, "failed", `Project '${run.projectId}' or storyboard missing`, {
        lastError: "project_or_storyboard_missing",
      });
      return;
    }

    if (run.engine === "layered-2d" || run.engine === "cel-2d") {
      const motionScenes = (Array.isArray(proj.storyboard.scenes) ? proj.storyboard.scenes : []).filter(
        (s) => s && !s.skipped && s.visual && s.visual.type === "motion-html"
      );
      if (typeof auditStagesFn === "function" && !run.stagePreflightPassed && motionScenes.length > 0) {
        let audioTimingsByScene = null;
        if (typeof prepareAudioFn === "function") {
          try {
            const prep = await prepareAudioFn(proj.id);
            if (prep && prep.ok && prep.scenes) audioTimingsByScene = prep.scenes;
          } catch (err) {
            addLog(run, `Stage 1 audio prep skipped (${err && err.message ? err.message : String(err)})`);
          }
        }
        addLog(run, `Pre-flight auditing ${motionScenes.length} motion-html stage(s) before final build…`);
        let preflight = null;
        try {
          preflight = await auditStagesFn(proj, { audioTimingsByScene });
        } catch (err) {
          addLog(run, `2D stage preflight error (${err && err.message ? err.message : String(err)}) — advancing to build`);
        }
        if (preflight && preflight.passed === false) {
          const failIds = [];
          const failSummaryParts = [];
          for (const sRes of Array.isArray(preflight.scenes) ? preflight.scenes : []) {
            if (sRes && !sRes.passed) {
              const sChecks = (Array.isArray(sRes.checks) ? sRes.checks : []).filter(
                (c) => c && (c.severity === "fail" || c.status === "fail")
              );
              const domErrs = Array.isArray(sRes.domErrors) ? sRes.domErrors : [];
              const ids = [
                ...sChecks.map((c) => `${c.id || "check"}(${sRes.sceneId})`),
                ...(domErrs.length ? [`dom-js-error(${sRes.sceneId})`] : []),
              ];
              failIds.push(...ids);
              failSummaryParts.push(`${sRes.sceneId}: ${ids.length || 1} fail`);
            }
          }
          await handleUnrecoverableFailure(
            run,
            `2D stage preflight failed (${failSummaryParts.join("; ") || `${preflight.failCount || 1} stage failure(s)`})`,
            { lastError: failIds.join(", ") || "stage_preflight_failed" }
          );
          return;
        }
        if (preflight && preflight.passed) {
          run.stagePreflightPassed = true;
          addLog(run, "2D stage preflight PASS — advancing to build");
          save();
        }
      }
      setStage(
        run,
        "building_final",
        `${run.engine === "cel-2d" ? "12fps Cel 2D" : "Layered 2D"} motion-html stages — advancing directly to build`
      );
      return;
    }

    if (run.engine === "colab-video") {
      const dailyCfgColab = dailyPipeline && typeof dailyPipeline.getConfig === "function" ? dailyPipeline.getConfig() : {};
      const colabScenes = (Array.isArray(proj.storyboard.scenes) ? proj.storyboard.scenes : []).filter(
        (s) => s && !s.skipped && s.visual && s.visual.type === "colab-video"
      );
      if (!colabClient || typeof colabClient.renderBatch !== "function") {
        if (
          dailyCfgColab.experimentalEnginesEnabled === true &&
          dailyCfgColab.cadenceFailoverEnabled === true &&
          localVideoClient &&
          !findPairedLocalSibling(run) &&
          colabScenes.length
        ) {
          const converted = convertScenesToLocalVideo(proj, colabScenes);
          if (converted > 0) {
            run.engine = "local-video";
            addLog(run, `Colab GPU client unavailable — auto-failing over ${converted} clip(s) to Local GPU Worker ($0)`);
          } else {
            setStage(run, "building_final", "Colab clips already cached — advancing to build");
            return;
          }
        } else {
          await handleUnrecoverableFailure(run, "Colab GPU client unavailable", { lastError: "colab_client_unavailable" });
          return;
        }
      } else if (!colabScenes.length) {
        setStage(run, "building_final", "No colab-video scenes to render — advancing to build");
        return;
      } else {
        const firstVis = colabScenes[0].visual || {};
        const clips = colabScenes.map((s) => {
          const v = s.visual || {};
          return {
            id: s.id,
            prompt: v.prompt || s.narration || s.chapter || s.id,
            keyframe: v.keyframe || "",
            imageFile: v.keyframe ? path.basename(String(v.keyframe)) : "",
            outputFile: path.basename(String(v.src || `${s.id}.mp4`)),
            width: proj.format === "16:9" ? 1280 : 720,
            height: proj.format === "16:9" ? 720 : 1280,
            durationSec: v.durationSec || 5,
            nativeAudio: Boolean(v.nativeAudio),
          };
        });
        try {
          addLog(run, `Colab GPU render batch (${colabScenes.length} scene(s), ${firstVis.gpu || "A100"}, ${firstVis.engine || "ltx2-i2v"})…`);
          const res = await colabClient.renderBatch({
            assetsDir: proj.assetsDir,
            clips,
            gpu: firstVis.gpu || "A100",
            engine: firstVis.engine || "ltx2-i2v",
            aspectRatio: proj.format === "16:9" ? "16:9" : "9:16",
            onProgress: (ev) => {
              if (ev && (ev.message || ev.stage)) {
                addLog(run, ev.message || `Colab: ${ev.stage}${ev.gpu ? ` (${ev.gpu})` : ""}`);
              }
            },
          });
          setStage(
            run,
            "building_final",
            `Colab GPU clips ready (${res.renderedCount || 0} rendered, ${res.cachedCount || 0} cached)`
          );
          return;
        } catch (err) {
          const msg = err && err.message ? err.message : String(err);
          if (
            dailyCfgColab.experimentalEnginesEnabled === true &&
            dailyCfgColab.cadenceFailoverEnabled === true &&
            localVideoClient &&
            !findPairedLocalSibling(run)
          ) {
            const converted = convertScenesToLocalVideo(proj, colabScenes);
            if (converted > 0) {
              run.engine = "local-video";
              addLog(run, `Colab GPU failed (${msg}) — auto-failing over ${converted} clip(s) to Local GPU Worker ($0)`);
            } else {
              await handleUnrecoverableFailure(run, `Colab GPU render stopped: ${msg}`, { lastError: msg });
              return;
            }
          } else {
            await handleUnrecoverableFailure(run, `Colab GPU render stopped: ${msg}`, { lastError: msg });
            return;
          }
        }
      }
    }

    if (run.engine === "omni-video" || run.engine === "hybrid-longform") {
      const allActiveScenes = (Array.isArray(proj.storyboard.scenes) ? proj.storyboard.scenes : []).filter(
        (s) => s && !s.skipped
      );
      const veoScenes = allActiveScenes.filter((s) => s.visual && s.visual.type === "veo-video");
      const localScenes =
        run.engine === "hybrid-longform"
          ? allActiveScenes.filter((s) => s.visual && s.visual.type === "local-video")
          : [];

      if (veoScenes.length > 0) {
        if (!veoClient || typeof veoClient.renderBatch !== "function") {
          setStage(run, "failed", "Omni/Veo client unavailable", { lastError: "veo_client_unavailable" });
          return;
        }
        const clips = veoScenes.map((s) => ({
          id: s.id,
          prompt: s.visual.prompt || s.narration || s.chapter || s.id,
          keyframe: s.visual.keyframe || "",
          outputFile: s.visual.src || `${s.id}.mp4`,
          durationSec: s.visual.durationSec || 5,
          model: s.visual.model || "gemini-omni-1.2-flash",
        }));

        let veoOk = false;
        let fellBackToLocal = false;
        for (let attempt = 1; attempt <= 2; attempt++) {
          if (run.stage === "cancelled") return;
          try {
            addLog(run, `Omni render batch (attempt ${attempt}/2, ${clips.length} scenes)…`);
            const res = await veoClient.renderBatch({
              assetsDir: proj.assetsDir,
              clips,
              aspectRatio: proj.format === "16:9" ? "16:9" : "9:16",
              resolution: (dailyPipeline && dailyPipeline.getConfig().omniResolution) || "720p",
              force: false,
              onProgress: (ev) => {
                if (ev && ev.message) addLog(run, ev.message);
              },
            });
            addLog(run, `Omni clips ready (${res.renderedCount || 0} rendered, ${res.cachedCount || 0} cached)`);
            veoOk = true;
            break;
          } catch (err) {
            const msg = err && err.message ? err.message : String(err);
            if (run.engine === "hybrid-longform" && localVideoClient && isOmniQuotaOrBudgetError(msg)) {
              const sbMut = proj.storyboard;
              let converted = 0;
              for (const sc of veoScenes) {
                const v = sc.visual || {};
                const outName = path.basename(String(v.src || `${sc.id}.mp4`));
                const outPath = path.join(proj.assetsDir, outName);
                if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) continue;
                const kfFallback = String(v.keyframe || (sbMut.thumbnail && sbMut.thumbnail.bgImage) || "thumb-hero.jpg").trim();
                sc.visual = {
                  ...v,
                  type: "local-video",
                  engine: "ltx-i2v",
                  keyframe: kfFallback,
                  src: outName,
                  width: 768,
                  height: 448,
                  maxChunks: 2,
                  steps: 24,
                  guidanceScale: 3.0,
                  superRes: "realesrgan-x2",
                  durationSec: v.durationSec || 5,
                };
                converted += 1;
              }
              if (converted > 0) {
                if (sbMut.styleLock && Array.isArray(sbMut.styleLock.allowedVisualTypes) && !sbMut.styleLock.allowedVisualTypes.includes("local-video")) {
                  sbMut.styleLock.allowedVisualTypes.push("local-video");
                }
                if (typeof store.saveStoryboard === "function") {
                  store.saveStoryboard(run.projectId, sbMut);
                }
                addLog(
                  run,
                  `Omni rate-limited/budget-capped — auto-falling back ${converted} hybrid hook clip(s) to Local GPU Worker ($0)`
                );
                // Refresh localScenes to include the newly converted scenes
                localScenes.push(...veoScenes.filter((sc) => sc.visual && sc.visual.type === "local-video"));
                fellBackToLocal = true;
                veoOk = true;
                break;
              }
            }
            if (run.engine === "omni-video" && colabClient && typeof colabClient.renderBatch === "function" && isOmniQuotaOrBudgetError(msg)) {
              const sbMut = proj.storyboard;
              let converted = 0;
              const colabClips = [];
              for (const sc of veoScenes) {
                const v = sc.visual || {};
                const outName = path.basename(String(v.src || `${sc.id}.mp4`));
                const outPath = path.join(proj.assetsDir, outName);
                if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) continue;
                const kfRef = String(v.keyframe || "").trim();
                sc.visual = {
                  ...v,
                  type: "colab-video",
                  gpu: "A100",
                  engine: "ltx2-i2v",
                  src: outName,
                  ...(kfRef ? { keyframe: path.basename(kfRef) } : {}),
                  durationSec: v.durationSec || 5,
                };
                colabClips.push({
                  id: sc.id,
                  prompt: sc.visual.prompt || sc.narration || sc.chapter || sc.id,
                  keyframe: sc.visual.keyframe || "",
                  imageFile: sc.visual.keyframe ? path.basename(String(sc.visual.keyframe)) : "",
                  outputFile: outName,
                  width: proj.format === "16:9" ? 1280 : 720,
                  height: proj.format === "16:9" ? 720 : 1280,
                  durationSec: sc.visual.durationSec || 5,
                  nativeAudio: false,
                });
                converted += 1;
              }
              if (converted > 0) {
                if (sbMut.styleLock && Array.isArray(sbMut.styleLock.allowedVisualTypes) && !sbMut.styleLock.allowedVisualTypes.includes("colab-video")) {
                  sbMut.styleLock.allowedVisualTypes.push("colab-video");
                }
                if (typeof store.saveStoryboard === "function") {
                  store.saveStoryboard(run.projectId, sbMut);
                }
                run.engine = "colab-video";
                addLog(
                  run,
                  `Omni unavailable/billing-or-quota blocked — seamlessly rendering ${converted} remaining clip(s) on Colab GPU (ltx2-i2v)`
                );
                try {
                  const colabRes = await colabClient.renderBatch({
                    assetsDir: proj.assetsDir,
                    clips: colabClips,
                    gpu: "A100",
                    engine: "ltx2-i2v",
                    aspectRatio: proj.format === "16:9" ? "16:9" : "9:16",
                    onProgress: (ev) => {
                      if (ev && (ev.message || ev.stage)) {
                        addLog(run, ev.message || `Colab: ${ev.stage}${ev.gpu ? ` (${ev.gpu})` : ""}`);
                      }
                    },
                  });
                  setStage(
                    run,
                    "building_final",
                    `Colab GPU fallback clips ready (${colabRes.renderedCount || 0} rendered, ${colabRes.cachedCount || 0} cached)`
                  );
                  return;
                } catch (cErr) {
                  const cMsg = cErr && cErr.message ? cErr.message : String(cErr);
                  const dailyCfgFb = dailyPipeline && typeof dailyPipeline.getConfig === "function" ? dailyPipeline.getConfig() : {};
                  if (
                    dailyCfgFb.experimentalEnginesEnabled === true &&
                    dailyCfgFb.cadenceFailoverEnabled === true &&
                    localVideoClient &&
                    !findPairedLocalSibling(run)
                  ) {
                    const convertedLocal = convertScenesToLocalVideo(proj, veoScenes);
                    if (convertedLocal > 0) {
                      run.engine = "local-video";
                      localScenes.push(...veoScenes.filter((sc) => sc.visual && sc.visual.type === "local-video"));
                      fellBackToLocal = true;
                      veoOk = true;
                      addLog(run, `Colab GPU fallback failed (${cMsg}) — cascading ${convertedLocal} clip(s) to Local GPU Worker ($0)`);
                      break;
                    }
                  }
                  await handleUnrecoverableFailure(run, `Colab GPU fallback failed: ${cMsg}`, { lastError: cMsg });
                  return;
                }
              }
            }
            const dailyCfgOmni = dailyPipeline && typeof dailyPipeline.getConfig === "function" ? dailyPipeline.getConfig() : {};
            if (
              run.engine === "omni-video" &&
              dailyCfgOmni.experimentalEnginesEnabled === true &&
              dailyCfgOmni.cadenceFailoverEnabled === true &&
              localVideoClient &&
              !findPairedLocalSibling(run) &&
              isOmniQuotaOrBudgetError(msg)
            ) {
              const convertedLocal = convertScenesToLocalVideo(proj, veoScenes);
              if (convertedLocal > 0) {
                run.engine = "local-video";
                localScenes.push(...veoScenes.filter((sc) => sc.visual && sc.visual.type === "local-video"));
                fellBackToLocal = true;
                veoOk = true;
                addLog(run, `Omni unavailable (${msg}) — auto-failing over ${convertedLocal} clip(s) to Local GPU Worker ($0)`);
                break;
              }
            }
            if (isNonRetryableOmniError(msg) || attempt >= 2) {
              await handleUnrecoverableFailure(run, `Omni render stopped: ${msg}`, { lastError: msg });
              return;
            }
            addLog(run, `Transient Omni error (${msg}) — retrying in 15s…`);
            await new Promise((r) => setTimeout(r, 15000));
          }
        }
        if (!veoOk && !fellBackToLocal) return;
      }

      if (localScenes.length === 0) {
        setStage(
          run,
          "building_final",
          veoScenes.length > 0
            ? `Omni clips ready (${veoScenes.length} scene(s)) — advancing to build`
            : "No veo-video/local-video scenes to render — advancing to build"
        );
        return;
      }
      // Fall through to local-video loop below for hybrid-longform local-video B-roll clips
    }

    // local-video / hybrid-local-paper (Local GPU Worker) — resumable clip-by-clip with VRAM guard, thermal cooldown & OOM step-down
    if (!localVideoClient) {
      setStage(run, "failed", "local-video client unavailable", { lastError: "local_video_unavailable" });
      return;
    }
    const sb = proj.storyboard;
    const scenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter(
      (s) => s && !s.skipped && s.visual && s.visual.type === "local-video"
    );
    if (!scenes.length) {
      setStage(run, "building_final", "No local-video scenes to render — advancing to build");
      return;
    }

    const hasUncachedLocal = scenes.some((sc) => {
      const v = sc.visual || {};
      const outName = path.basename(String(v.src || `${sc.id}.mp4`));
      const outPath = path.join(proj.assetsDir, outName);
      return !(fs.existsSync(outPath) && fs.statSync(outPath).size > 1024);
    });
    const motionScenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter(
      (s) => s && !s.skipped && s.visual && s.visual.type === "motion-html"
    );
    if (
      typeof auditStagesFn === "function" &&
      !run.stagePreflightPassed &&
      (hasUncachedLocal || motionScenes.length > 0) &&
      (run.engine === "hybrid-local-paper" || motionScenes.length > 0)
    ) {
      let audioTimingsByScene = null;
      if (typeof prepareAudioFn === "function") {
        addLog(run, "Stage 1: synthesizing & pacing-converging scene audio before preflight…");
        try {
          const prep = await prepareAudioFn(proj.id);
          if (prep && prep.ok && prep.scenes) audioTimingsByScene = prep.scenes;
        } catch (err) {
          addLog(run, `Stage 1 audio prep skipped (${err && err.message ? err.message : String(err)})`);
        }
      }
      addLog(run, `Pre-flight auditing ${motionScenes.length} motion-html stage(s) before GTX 1070 renders…`);
      let preflight = null;
      try {
        preflight = await auditStagesFn(proj, { audioTimingsByScene });
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        addLog(run, `2D stage preflight error (${msg}) — continuing to GTX 1070 renders`);
      }
      if (preflight && preflight.passed === false) {
        const failIds = [];
        const failSummaryParts = [];
        for (const sRes of Array.isArray(preflight.scenes) ? preflight.scenes : []) {
          if (sRes && !sRes.passed) {
            const sChecks = (Array.isArray(sRes.checks) ? sRes.checks : []).filter(
              (c) => c && (c.severity === "fail" || c.status === "fail")
            );
            const domErrs = Array.isArray(sRes.domErrors) ? sRes.domErrors : [];
            const ids = [
              ...sChecks.map((c) => `${c.id || "check"}(${sRes.sceneId})`),
              ...(domErrs.length ? [`dom-js-error(${sRes.sceneId})`] : []),
            ];
            failIds.push(...ids);
            failSummaryParts.push(`${sRes.sceneId}: ${ids.length || 1} fail`);
          }
        }
        const failSummary = failSummaryParts.join("; ") || `${preflight.failCount || 1} stage failure(s)`;
        await handleUnrecoverableFailure(
          run,
          `2D stage preflight failed before GPU render (${failSummary})`,
          { lastError: failIds.join(", ") || "stage_preflight_failed" }
        );
        return;
      }
      if (preflight && preflight.passed) {
        run.stagePreflightPassed = true;
        addLog(run, "2D stage preflight PASS — proceeding to GTX 1070 clips");
        save();
      }
    }

    const savedRemoteClipFile = String(
      run.activeRemoteClipFile || (run.activeRemoteJobId ? run.activeClipFile : "") || ""
    ).trim();

    for (let i = 0; i < scenes.length; i++) {
      if (run.stage === "cancelled") return;
      const sc = scenes[i];
      const v = sc.visual || {};
      const outName = path.basename(String(v.src || `${sc.id}.mp4`));
      const outPath = path.join(proj.assetsDir, outName);

      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) {
        if (run.activeRemoteJobId && savedRemoteClipFile && savedRemoteClipFile === outName) {
          run.activeRemoteJobId = "";
          run.activeRemoteUrl = "";
          run.activeRemoteClipFile = "";
          save();
        }
        addLog(run, `Clip ${i + 1}/${scenes.length} cached: ${outName}`);
        continue;
      }

      run.activeClipIndex = i;
      run.activeClipFile = outName;

      const isLandscape = proj.format === "16:9";
      const kfRef = String(v.keyframe || "").trim();
      const imagePath = kfRef ? (path.isAbsolute(kfRef) ? kfRef : path.join(proj.assetsDir, path.basename(kfRef))) : "";
      const expectedPrompt = String(v.prompt || "Smooth cinematic motion, crisp detail").trim();
      const expectedEngine = (imagePath ? String(v.engine || "ltx-i2v") : "wan-t2v").trim().toLowerCase();
      const minCreatedAtSec = Math.floor(Date.parse(proj.createdAt || run.createdAt || "") / 1000) || 0;
      const remoteOwnedByClip =
        (!run.activeRemoteClipFile || run.activeRemoteClipFile === outName) &&
        (!savedRemoteClipFile || savedRemoteClipFile === outName);

      // Step A: Re-attach or rescue the tracked GPU host job if it belongs to this clip
      let remote = null;
      if (run.activeRemoteJobId && remoteOwnedByClip) {
        remote = typeof localVideoClient.getRemoteJob === "function"
          ? await localVideoClient.getRemoteJob(run.activeRemoteJobId, run.activeRemoteUrl || "").catch(() => null)
          : null;
      }

      // Step B: Fallback discovery across worker jobs so orphaned completed/in-flight renders are rescued instead of re-submitted
      const remoteStatus = remote ? String(remote.status || "").trim().toLowerCase() : "";
      const remoteUsable = remote && (remoteStatus === "completed" || ACTIVE_REMOTE_JOB_STATUSES.has(remoteStatus));
      if (!remoteUsable && typeof localVideoClient.listRemoteJobs === "function") {
        const listedJobs = await localVideoClient.listRemoteJobs(run.activeRemoteUrl || "").catch(() => []);
        const matched = findMatchingRemoteJob(listedJobs, {
          prompt: expectedPrompt,
          engine: expectedEngine,
          isLandscape,
          minCreatedAtSec,
        });
        if (matched) {
          remote = matched;
          run.activeRemoteJobId = matched.id;
          run.activeRemoteUrl = run.activeRemoteUrl || localVideoClient.baseUrl;
          run.activeRemoteClipFile = outName;
          save();
          addLog(run, `Discovered existing GPU worker job ${matched.id} (${matched.status}) for ${outName} — recovering instead of re-submitting`);
        }
      }

      // Step C/D/E: Download completed job, re-attach in-flight job, or clear stale tracked ID for this clip
      if (remote && remote.status === "completed") {
        addLog(run, `Rescuing completed GPU host job ${remote.id} -> ${outName}`);
        await localVideoClient.downloadClip({
          jobId: remote.id,
          outPath,
          baseUrl: run.activeRemoteUrl || localVideoClient.baseUrl,
        });
        run.activeRemoteJobId = "";
        run.activeRemoteUrl = "";
        run.activeRemoteClipFile = "";
        save();
        continue;
      }
      if (remote && ACTIVE_REMOTE_JOB_STATUSES.has(remote.status)) {
        addLog(run, `Re-attaching to in-flight GPU host job ${remote.id} (${remote.progressPct ?? 0}% ${remote.status})`);
        try {
          await localVideoClient.waitAndDownloadClip({
            jobId: remote.id,
            outPath,
            baseUrl: run.activeRemoteUrl || localVideoClient.baseUrl,
            engine: remote.engine || expectedEngine,
            durationSec: v.durationSec || 4,
            initialJob: remote,
            onProgress: (ev) => {
              if (ev && ev.message) addLog(run, `[${i + 1}/${scenes.length}] ${ev.message}`);
            },
          });
          run.activeRemoteJobId = "";
          run.activeRemoteUrl = "";
          run.activeRemoteClipFile = "";
          save();
          continue;
        } catch (err) {
          const msg = err && err.message ? err.message : String(err);
          run.activeRemoteJobId = "";
          run.activeRemoteUrl = "";
          run.activeRemoteClipFile = "";
          save();
          addLog(run, `Re-attached job failed (${msg}) — evaluating retry`);
          if (!isOomError(msg)) {
            const retries = Number(run.clipRetries[sc.id] || 0);
            if (retries >= 2) {
              await handleUnrecoverableFailure(run, `Clip ${outName} failed: ${msg}`, { lastError: msg });
              return;
            }
            run.clipRetries[sc.id] = retries + 1;
          }
        }
      } else if (run.activeRemoteJobId && remoteOwnedByClip) {
        run.activeRemoteJobId = "";
        run.activeRemoteUrl = "";
        run.activeRemoteClipFile = "";
        save();
      }

      // Wait for clean VRAM headroom before submitting a fresh GTX 1070 clip
      while (true) {
        if (run.stage === "cancelled") return;
        const retries = Number(run.clipRetries[sc.id] || 0);
        if (typeof localVideoClient.waitForVram === "function") {
          const vw = await localVideoClient.waitForVram({
            minFreeMB: 1900,
            maxWaitMs: vramWaitMs,
            pollMs: vramPollMs,
            onProgress: (ev) => {
              if (ev && ev.message) addLog(run, ev.message);
            },
          });
          if (!vw.ok && vw.reason === "local_gpu_unreachable") {
            await handleUnrecoverableFailure(run, "Local GPU Worker (:8883) unreachable", { lastError: vw.reason });
            return;
          }
          if (!vw.ok) {
            addLog(run, `VRAM still tight (${vw.vramFreeMB ?? "?"} MB free) — proceeding cautiously`);
          }
        } else if (typeof localVideoClient.evictOllamaVram === "function") {
          await localVideoClient.evictOllamaVram().catch(() => {});
        }

        const defW = isLandscape ? 768 : 448;
        const defH = isLandscape ? 448 : 768;
        try {
          const submitted = await localVideoClient.submitClip({
            prompt: expectedPrompt,
            negativePrompt: v.negativePrompt,
            imagePath,
            engine: v.engine || "ltx-i2v",
            aspectRatio: isLandscape ? "16:9" : "9:16",
            width: v.width || defW,
            height: v.height || defH,
            durationSec: v.durationSec || 4,
            chunkSec: v.chunkSec || 2.5,
            maxChunks: v.maxChunks !== undefined ? v.maxChunks : 2,
            fps: v.fps || 16,
            targetFps: v.targetFps || 24,
            steps: v.steps || 24,
            guidanceScale: v.guidanceScale || 3.0,
            seed: v.seed,
            superRes: v.superRes || "realesrgan-x2",
            upscaleTo: v.upscaleTo,
            onProgress: (ev) => {
              if (ev && ev.message) addLog(run, `[${i + 1}/${scenes.length}] ${ev.message}`);
            },
          });
          run.activeRemoteJobId = submitted.jobId;
          run.activeRemoteUrl = submitted.submitUrl;
          run.activeRemoteClipFile = outName;
          addLog(run, `Submitted clip ${i + 1}/${scenes.length} (${outName}) as ${submitted.jobId}`);

          await localVideoClient.waitAndDownloadClip({
            jobId: submitted.jobId,
            outPath,
            baseUrl: submitted.submitUrl,
            engine: submitted.engine,
            durationSec: submitted.durationSec,
            initialJob: submitted.job,
            onProgress: (ev) => {
              if (ev && ev.message) addLog(run, `[${i + 1}/${scenes.length}] ${ev.message}`);
            },
          });
          run.activeRemoteJobId = "";
          run.activeRemoteUrl = "";
          run.activeRemoteClipFile = "";
          addLog(run, `Completed clip ${i + 1}/${scenes.length}: ${outName}`);
          break;
        } catch (err) {
          const msg = err && err.message ? err.message : String(err);
          run.activeRemoteJobId = "";
          run.activeRemoteUrl = "";
          run.activeRemoteClipFile = "";
          const thermal = isThermalError(msg);
          const maxRetries = thermal ? 3 : 2;
          if (retries >= maxRetries) {
            await handleUnrecoverableFailure(run, `Clip ${outName} failed after retries: ${msg}`, { lastError: msg });
            return;
          }
          run.clipRetries[sc.id] = retries + 1;
          if (thermal) {
            const { code, actionHint } = classifyAlert(run, `Clip ${outName}: ${msg}`, msg);
            emitAlert({
              id: `pa-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
              severity: "warn",
              code,
              runId: run.id,
              projectId: run.projectId,
              pairId: run.pairId || "",
              engine: run.engine,
              stage: run.stage,
              message: `Clip ${outName}: ${msg}`,
              error: msg,
              actionHint,
              publishAt: run.publishAt || "",
              fallbackPromoted: false,
              fallbackRunId: "",
              timestamp: new Date().toISOString(),
            });
            if (typeof localVideoClient.unload === "function") {
              await localVideoClient.unload().catch(() => {});
            }
            const cooldownMs = Math.max(0, Number(thermalCooldownMs) || 0);
            addLog(
              run,
              `Thermal spike on ${outName} — unloading GPU & cooling down ${Math.round(cooldownMs / 1000)}s before resuming clip (retry ${retries + 1}/${maxRetries})`
            );
            let waited = 0;
            while (waited < cooldownMs && !stopped && run.stage !== "cancelled") {
              const step = Math.min(500, cooldownMs - waited);
              await new Promise((r) => setTimeout(r, step));
              waited += step;
            }
          } else if (isOomError(msg)) {
            if (typeof localVideoClient.evictOllamaVram === "function") {
              await localVideoClient.evictOllamaVram().catch(() => {});
            }
            const nextRes = stepDownResolution(v.width || defW, v.height || defH, isLandscape);
            if (nextRes) {
              v.width = nextRes[0];
              v.height = nextRes[1];
              if (typeof store.saveStoryboard === "function") {
                store.saveStoryboard(run.projectId, sb);
              }
              addLog(run, `OOM on ${outName} — auto-stepping resolution down to ${nextRes[0]}x${nextRes[1]} (retry ${retries + 1}/${maxRetries})`);
            } else {
              addLog(run, `OOM on ${outName} — evicted Ollama, retrying (${retries + 1}/${maxRetries})`);
            }
          } else {
            addLog(run, `Clip ${outName} transient error (${msg}) — retrying (${retries + 1}/${maxRetries})`);
          }
          save();
        }
      }
    }

    setStage(run, "building_final", `All ${scenes.length}/${scenes.length} GTX 1070 clips ready — advancing to 1080p build`);
  }

  async function runBuildingFinal(run) {
    if (!assembler || typeof assembler.buildProject !== "function") {
      setStage(run, "failed", "Assembler unavailable", { lastError: "assembler_unavailable" });
      return;
    }
    const is2dOnlyRun = run.engine === "layered-2d" || run.engine === "cel-2d";
    if (localVideoClient && !is2dOnlyRun) {
      if (typeof localVideoClient.unload === "function") await localVideoClient.unload().catch(() => {});
      if (typeof localVideoClient.evictOllamaVram === "function") await localVideoClient.evictOllamaVram().catch(() => {});
      if (typeof localVideoClient.waitForVram === "function") {
        await localVideoClient.waitForVram({
          minFreeMB: 1800,
          maxWaitMs: voiceWaitMs,
          pollMs: 10000,
          onProgress: (ev) => {
            if (ev && ev.message) addLog(run, `Preparing voice VRAM: ${ev.message}`);
          },
        }).catch(() => {});
      }
    } else if (localVideoClient && is2dOnlyRun && typeof localVideoClient.evictOllamaVram === "function") {
      // Non-blocking quick evict for 2D runs — never stall 90s polling GTX 1070 video VRAM
      localVideoClient.evictOllamaVram().catch(() => {});
    }

    addLog(run, "Building 1080p final master…");
    try {
      const build = await assembler.buildProject(run.projectId, {
        quality: "final",
        note: "Automated 1080p pipeline master",
      });
      const fallbacks = Array.isArray(build && build.fallbacks) ? build.fallbacks : [];
      if (fallbacks.length > 0 && run.buildRetries < 3) {
        run.buildRetries += 1;
        addLog(run, `Voice clone fell back on ${fallbacks.length} scene(s) — auto-healing VRAM & retrying (${run.buildRetries}/3)…`);
        if (localVideoClient && typeof localVideoClient.unload === "function") {
          await localVideoClient.unload().catch(() => {});
        }
        if (localVideoClient && typeof localVideoClient.evictOllamaVram === "function") {
          await localVideoClient.evictOllamaVram().catch(() => {});
        }
        save();
        return; // Next tick retries building_final cleanly
      }
      if (fallbacks.length > 0) {
        await handleUnrecoverableFailure(run, `Voice clone still fell back on ${fallbacks.length} scene(s) after retries`, {
          lastError: fallbacks.map((f) => `${f.sceneId}: ${f.reason}`).join("; "),
        });
        return;
      }
      setStage(run, "verifying_gates", `Built ${build.revision || "final"} (${build.width || 1080}x${build.height || 1920}, fallbacks=0)`);
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      if (run.buildRetries < 2) {
        run.buildRetries += 1;
        addLog(run, `Build error (${msg}) — retrying (${run.buildRetries}/2)`);
        return;
      }
      await handleUnrecoverableFailure(run, `1080p build failed: ${msg}`, { lastError: msg });
    }
  }

  async function runVerifyingGates(run) {
    const proj = store.getProject(run.projectId);
    if (!proj || !proj.latestBuild) {
      setStage(run, "building_final", "No build found — returning to building_final");
      return;
    }
    const latest = proj.latestBuild;
    const brand = getCreatorBrand(proj);
    const defaultLinks = getDefaultLinks();
    const recentTitles = getRecentProjectTitles(proj.id, 5);
    const pronunciationMap = typeof store.getPronunciation === "function" ? store.getPronunciation() : {};

    let audit = null;
    if (auditBuildFn === auditBuild && latest.dir) {
      const auditPath = path.join(latest.dir, "audit.json");
      const buildPath = path.join(latest.dir, "build.json");
      const videoPath = path.join(latest.dir, "video.mp4");
      try {
        if (fs.existsSync(auditPath)) {
          const auditStat = fs.statSync(auditPath);
          const buildMtime = fs.existsSync(buildPath) ? fs.statSync(buildPath).mtimeMs : 0;
          const videoMtime = fs.existsSync(videoPath) ? fs.statSync(videoPath).mtimeMs : 0;
          if (auditStat.mtimeMs >= Math.max(buildMtime, videoMtime)) {
            const parsed = JSON.parse(fs.readFileSync(auditPath, "utf8"));
            if (parsed && parsed.mode === "full-build" && Array.isArray(parsed.checks)) {
              audit = parsed;
            }
          }
        }
      } catch {
        audit = null;
      }
    }
    if (!audit) {
      audit = auditBuildFn({
        project: proj,
        revision: latest.revision,
        ffmpegBin,
        skipVisualFrames: false,
        brand,
        pronunciationMap,
        defaultLinks,
        recentTitles,
        requireBuild: true,
      });
    }
    const truth = auditTruthFn(proj.storyboard || {}, { assetsDir: proj.assetsDir || "" });
    const chaptersPath = latest.dir ? path.join(latest.dir, "chapters.txt") : "";
    const chaptersTxt = chaptersPath && fs.existsSync(chaptersPath) ? fs.readFileSync(chaptersPath, "utf8") : "";
    const packaging = auditPackagingFn({
      meta: proj,
      storyboard: proj.storyboard || {},
      chaptersTxt,
      defaultLinks,
      brand,
      durationSec: latest.durationSec || null,
      recentTitles,
    });

    const isFailCheck = (c) => Boolean(c && (c.severity === "fail" || c.status === "fail"));
    const isWarnCheck = (c) => Boolean(c && (c.severity === "warn" || c.status === "warn"));
    const checkSceneId = (c) =>
      String((c && (c.sceneId || (c.scope && c.scope !== "global" ? c.scope : ""))) || "").trim();
    const failingChecks = (audit.checks || []).filter(isFailCheck);
    const warnChecks = (audit.checks || []).filter(isWarnCheck);

    run.gateSummary = {
      revision: latest.revision,
      auditScore: audit.score,
      auditGrade: audit.grade,
      auditPassed: Boolean(audit.passed),
      auditFails: failingChecks.map((c) => `${c.id}(${checkSceneId(c) || "global"})`),
      truthScore: truth.score,
      truthPassed: Boolean(truth.passed),
      packagingScore: packaging.score,
      packagingFailCount: packaging.failCount,
    };

    const dailyCfg = dailyPipeline && typeof dailyPipeline.getConfig === "function" ? dailyPipeline.getConfig() : {};
    const autoRepairEnabled = dailyCfg.autoRepairEnabled !== false;
    const cadenceFailoverEnabled = dailyCfg.cadenceFailoverEnabled === true;
    const maxRepairAttempts = 4;

    const willBePublic = run.autoPublish && run.privacyStatus !== "unlisted" && run.privacyStatus !== "private";
    const slopGate = willBePublic
      ? validateSlopChannelVisualGate({
          storyboard: proj.storyboard || {},
          meta: proj,
          accountId: run.accountId || dailyCfg.accountId || "",
          privacyStatus: "public",
          publishAt: run.publishAt || "",
        })
      : { ok: true, enforced: false, blockedTypes: [], blockedSceneIds: [] };

    const allOk =
      Boolean(audit.passed) &&
      audit.score >= run.minAuditScore &&
      Boolean(truth.passed) &&
      packaging.failCount === 0 &&
      Boolean(slopGate.ok);

    if (!allOk && autoRepairEnabled && (run.repairAttempts || 0) < maxRepairAttempts && proj.storyboard) {
      const repair = autoRepairProjectForGates({
        project: proj,
        store,
        audit,
        truth,
        packaging,
        slopGate,
        run,
      });
      if (repair.repaired) {
        run.repairAttempts = (run.repairAttempts || 0) + 1;
        if (repair.voiceChanged) {
          run.voiceHealAttempts = (run.voiceHealAttempts || 0) + 1;
        }
        if (repair.storyboardChanged) {
          setStage(
            run,
            "building_final",
            `Auto-repairing (${repair.notes.join(", ")}, attempt ${run.repairAttempts}/${maxRepairAttempts}) -> incremental rebuild`
          );
        } else {
          setStage(
            run,
            "verifying_gates",
            `Auto-repaired metadata (${repair.notes.join(", ")}, attempt ${run.repairAttempts}/${maxRepairAttempts}) -> re-verifying gates`
          );
        }
        return;
      }
    }

    if (!allOk) {
      const gracefulFloor = Math.max(50, Math.min(95, Number(dailyCfg.cadenceGracefulMinAuditScore) || 68));
      if (
        cadenceFailoverEnabled &&
        run.autoPublish &&
        failingChecks.length === 0 &&
        truth.passed &&
        packaging.failCount === 0 &&
        slopGate.ok &&
        audit.score >= gracefulFloor
      ) {
        run.gracefulPublish = true;
        emitAlert({
          id: `pa-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
          severity: "warn",
          code: "graceful_cadence_publish",
          runId: run.id,
          projectId: run.projectId,
          pairId: run.pairId || "",
          engine: run.engine,
          stage: run.stage,
          message: `Graceful cadence publish: audit=${audit.score} (target ${run.minAuditScore}, floor ${gracefulFloor}, 0 hard fails)`,
          error: "",
          actionHint: "Published best-effort to keep daily cadence unbroken after deterministic repairs",
          publishAt: run.publishAt || "",
          fallbackPromoted: false,
          fallbackRunId: "",
          timestamp: new Date().toISOString(),
        });
        setStage(
          run,
          "scheduling_youtube",
          `Graceful cadence publish: audit=${audit.score} >= floor ${gracefulFloor} (0 hard fails after ${run.repairAttempts || 0} repair(s)) -> scheduling`
        );
        return;
      }
      if (!slopGate.ok) {
        await handleUnrecoverableFailure(run, slopGate.error, { lastError: "slop_non_gpu_visual_blocked" });
        return;
      }
      await handleUnrecoverableFailure(
        run,
        `Gate check failed (audit=${audit.score}, truth=${truth.score}, pkgFails=${packaging.failCount})`,
        { lastError: run.gateSummary.auditFails.join(", ") || "gate_failed" }
      );
      return;
    }
    if ((run.engine === "layered-2d" || run.engine === "cel-2d") && dailyCfg.sharedAssetLibrarySync !== false && proj.assetsDir) {
      try {
        const exp = exportProjectAssetsToSharedLibrary({
          projectAssetsDir: proj.assetsDir,
          projectId: proj.id,
          syncToBlink: false,
        });
        const totalExp =
          (exp.exported.rigs || []).length +
          (exp.exported.celSheets || []).length +
          (exp.exported.backdrops || []).length +
          (exp.exported.props || []).length;
        if (totalExp > 0) {
          addLog(
            run,
            `Exported ${totalExp} reusable 2D asset(s) to shared library (rigs=${exp.exported.rigs.length}, cel=${exp.exported.celSheets.length}, bg=${exp.exported.backdrops.length}, props=${exp.exported.props.length})`
          );
        }
      } catch (err) {
        addLog(run, `Shared 2D library auto-export skipped: ${err && err.message ? err.message : String(err)}`);
      }
    }
    setStage(
      run,
      "scheduling_youtube",
      `All gates PASS (audit=${audit.score}/${audit.grade}, truth=${truth.score}, pkg=${packaging.score})`
    );
  }

  async function runSchedulingYouTube(run) {
    if (run.engine === "local-video" && !run.autoPublish) {
      const failedPrimary = findFailedAutoPublishPrimary(run);
      if (failedPrimary) promoteLocalRunFromPrimary(run, failedPrimary);
    }
    if (!run.autoPublish) {
      setStage(run, "completed", "Master ready locally (autoPublish disabled)");
      return;
    }
    if (!youtube || typeof youtube.publishDraft !== "function") {
      await handleUnrecoverableFailure(run, "YouTube publisher unavailable", { lastError: "youtube_unavailable" });
      return;
    }
    const proj = store.getProject(run.projectId);
    if (!proj || !proj.latestBuild) {
      await handleUnrecoverableFailure(run, "Latest build missing before upload", { lastError: "build_missing" });
      return;
    }

    const dailyCfg = dailyPipeline && typeof dailyPipeline.getConfig === "function" ? dailyPipeline.getConfig() : {};
    if (run.privacyStatus !== "unlisted" && run.privacyStatus !== "private") {
      const slopGate = validateSlopChannelVisualGate({
        storyboard: proj.storyboard || {},
        meta: proj,
        accountId: run.accountId || dailyCfg.accountId || "",
        privacyStatus: "public",
        publishAt: run.publishAt || "",
      });
      if (!slopGate.ok) {
        await handleUnrecoverableFailure(run, slopGate.error, { lastError: "slop_non_gpu_visual_blocked" });
        return;
      }
    }
    if (dailyCfg.cooldownUntil && Date.parse(dailyCfg.cooldownUntil) > Date.now()) {
      const msg = `Paused for channel cooldown until ${dailyCfg.cooldownUntil}`;
      addLog(run, msg);
      setStage(run, "needs_attention", msg, { lastError: "channel_cooldown" });
      return;
    }
    if (run.engine === "local-video" && dailyCfg.publishChallenger === false && !run.promotedFromPrimaryId) {
      setStage(run, "completed", "Master ready locally (publishChallenger disabled — 1 public Short/day)");
      return;
    }
    const nonPublicPrivacy =
      run.privacyStatus === "unlisted" || run.privacyStatus === "private" ? run.privacyStatus : "";
    if (nonPublicPrivacy) {
      try {
        const result = await youtube.publishDraft({
          buildDir: proj.latestBuild.dir,
          meta: proj,
          storyboard: proj.storyboard || {},
          privacyStatus: nonPublicPrivacy,
          publishAt: "",
          allowPublic: false,
          defaultLinks: getDefaultLinks(),
          accountId: run.accountId || dailyCfg.accountId || "",
        });
        store.updateMeta(proj.id, {
          status: "published-youtube",
          youtube: result,
          youtubeAccounts: {
            ...(proj.youtubeAccounts || {}),
            [result.accountId || "primary"]: result,
          },
        });
        if (workbench && typeof workbench.sync === "function") {
          try {
            await workbench.sync();
          } catch {}
        }
        // Automatically cross-link Hub-and-Spoke companion videos & playlist after upload
        const freshAfterUnlisted = store.getProject(proj.id) || proj;
        const linkHubId =
          freshAfterUnlisted.hubProjectId ||
          (Array.isArray(freshAfterUnlisted.companionShortIds) && freshAfterUnlisted.companionShortIds.length
            ? freshAfterUnlisted.id
            : "");
        if (linkHubId) {
          try {
            const linkRes = await linkCompanionProjects({
              store,
              youtube,
              longProjectId: linkHubId,
              shortProjectIds: freshAfterUnlisted.companionShortIds || [],
              playlistTitle: dailyCfg.seriesPlaylistTitle || "Weird Nature Deep Dives & Shorts",
              accountId: run.accountId || dailyCfg.accountId || "",
              defaultLinks: getDefaultLinks(),
            });
            addLog(
              run,
              `Auto-linked hub '${linkHubId}' (${(linkRes.linkedShorts || []).length} companion Short(s)${linkRes.playlist ? `, playlist ${linkRes.playlist.playlistId}` : ""})`
            );
          } catch (linkErr) {
            addLog(run, `Hub auto-link skipped: ${linkErr && linkErr.message ? linkErr.message : String(linkErr)}`);
          }
        }
        run.youtube = result;
        setStage(run, "completed", `Uploaded to YouTube (${nonPublicPrivacy}): ${result.url}`);
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        await handleUnrecoverableFailure(run, `YouTube upload failed: ${msg}`, { lastError: msg });
      }
      return;
    }
    const tz = dailyCfg.scheduleTimezone || "America/New_York";
    const projFormat = String(proj.format || (proj.storyboard && proj.storyboard.format) || "").trim();
    const isLongForm = projFormat === "16:9";
    const acctId = run.accountId || dailyCfg.accountId || "";
    const useDirectWindowPublish = dailyCfg.schedulePublishing === false;
    const minLeadMs = Date.now() + 15 * 60 * 1000;
    const minGapMs = 18 * 60 * 60 * 1000;
    const occupiedDates = collectOccupiedDates(tz, proj.id, { format: useDirectWindowPublish ? "" : projFormat });

    let publishAt = "";
    let targetPrivacy = "private";
    if (useDirectWindowPublish) {
      if (channelGuard && typeof channelGuard.checkPublishAllowed === "function") {
        const guardRes = channelGuard.checkPublishAllowed({
          accountId: acctId,
          projectId: proj.id,
          privacyStatus: "public",
          publishAt: "",
          buildDir: proj.latestBuild.dir,
          meta: proj,
          storyboard: proj.storyboard || {},
        });
        if (!guardRes.ok) {
          if (guardRes.retryableWindow && guardRes.nextAllowedPublishAt) {
            run.nextPublishCheckAt = guardRes.nextAllowedPublishAt;
            setStage(
              run,
              "waiting_publish_window",
              `Holding locally until publish window: ${guardRes.nextAllowedPublishAt} (${guardRes.code})`,
              { lastError: guardRes.code }
            );
            return;
          }
          await handleUnrecoverableFailure(run, guardRes.error, { lastError: guardRes.code });
          return;
        }
      }
      run.nextPublishCheckAt = "";
      publishAt = "";
      targetPrivacy = "public";
    } else {
      publishAt = String(run.publishAt || "").trim();
      const recentPublicMs = !isLongForm
        ? findRecentPublicPublishMs({ excludeProjectId: proj.id, accountId: acctId, format: projFormat })
        : 0;
      const parsedPublishAt = publishAt && Number.isFinite(Date.parse(publishAt)) ? Date.parse(publishAt) : 0;
      const publishDateKey = parsedPublishAt ? getLocalDateStr(publishAt, tz) : "";
      const collidesWithOccupied = Boolean(publishDateKey && occupiedDates.includes(publishDateKey));
      const tooCloseToRecentPublic = Boolean(
        !isLongForm && parsedPublishAt && recentPublicMs && Math.abs(parsedPublishAt - recentPublicMs) < minGapMs
      );

      if (!publishAt || !parsedPublishAt || parsedPublishAt < minLeadMs || collidesWithOccupied || tooCloseToRecentPublic) {
        const todayKey = getLocalDateStr(new Date().toISOString(), tz);
        const localHour = getLocalHour(new Date(), tz);
        const origFailoverId = String(proj.cadenceFailoverFromProjectId || "").trim();
        const origFailoverProj =
          origFailoverId && typeof store.getProject === "function" ? store.getProject(origFailoverId) : null;
        const origAlreadyShipped = Boolean(
          origFailoverProj &&
            origFailoverProj.youtube &&
            (origFailoverProj.youtube.privacyStatus === "public" || origFailoverProj.youtube.publishAt)
        );
        if (origAlreadyShipped) {
          addLog(run, `Original project '${origFailoverId}' already published/scheduled — skipping same-day failover salvage`);
        }
        const recentBlocksToday = Boolean(
          !isLongForm && recentPublicMs && Math.abs(Date.now() + 16 * 60 * 1000 - recentPublicMs) < minGapMs
        );
        const shouldSalvageToday =
          !origAlreadyShipped &&
          !occupiedDates.includes(todayKey) &&
          !recentBlocksToday &&
          localHour < 23 &&
          ((run.promotedFromPrimaryId && publishDateKey && publishDateKey === todayKey) ||
            Boolean(run.cadenceFailoverFromRunId) ||
            (dailyCfg.cadenceFailoverEnabled === true && publishDateKey && publishDateKey === todayKey));
        if (shouldSalvageToday) {
          publishAt = new Date(Date.now() + 16 * 60 * 1000).toISOString();
          run.publishAt = publishAt;
          addLog(run, `Salvaging missed same-day slot -> scheduling ASAP at ${publishAt} (+16m for HD processing)`);
        } else {
          const slotOccupied = new Set(occupiedDates);
          if (recentPublicMs) {
            const recentDateKey = getLocalDateStr(new Date(recentPublicMs).toISOString(), tz);
            if (recentDateKey) slotOccupied.add(recentDateKey);
          }
          const primaryTime = isLongForm
            ? dailyCfg.longFormPublishTime || "14:00"
            : dailyCfg.omniPublishTime || "11:30";
          const slots = computeOptimalPublishSlots({
            timeZone: tz,
            omniPublishTime: primaryTime,
            challengerPublishTime: dailyCfg.challengerPublishTime || "17:30",
            occupiedDates: Array.from(slotOccupied),
            notBefore: dailyCfg.cooldownUntil || "",
          });
          publishAt = !isLongForm && run.engine === "local-video" ? slots.challengerPublishAt : slots.omniPublishAt;
          run.publishAt = publishAt;
          addLog(run, `Auto-selected next open YouTube slot: ${publishAt}`);
        }
      }
    }

    try {
      const result = await youtube.publishDraft({
        buildDir: proj.latestBuild.dir,
        meta: proj,
        storyboard: proj.storyboard || {},
        privacyStatus: targetPrivacy,
        publishAt,
        allowPublic: Boolean(run.allowPublic),
        defaultLinks: getDefaultLinks(),
        accountId: acctId,
        projectId: proj.id,
      });
      store.updateMeta(proj.id, {
        status: "published-youtube",
        youtube: result,
        youtubeAccounts: {
          ...(proj.youtubeAccounts || {}),
          [result.accountId || "primary"]: result,
        },
      });
      if (proj.viewerRequest && communityEngager && typeof communityEngager.markViewerRequestStatus === "function") {
        try {
          communityEngager.markViewerRequestStatus({
            projectId: proj.id,
            commentId: proj.viewerRequest.commentId || "",
            status: "published",
            youtubeUrl: result.url || "",
          });
        } catch {}
      }
      if (workbench && typeof workbench.syncProjects === "function" && store && typeof store.listProjects === "function") {
        try {
          const allProjects = store.listProjects() || [];
          const videoIds = allProjects.map((pr) => pr && pr.youtube && pr.youtube.videoId).filter(Boolean);
          let statsByVideoId = {};
          if (videoIds.length && youtube && typeof youtube.fetchVideoStats === "function") {
            statsByVideoId = await youtube.fetchVideoStats(videoIds).catch(() => ({}));
          }
          await workbench.syncProjects(allProjects, { statsByVideoId });
        } catch {}
      } else if (workbench && typeof workbench.sync === "function") {
        try {
          await workbench.sync();
        } catch {}
      }
      // Automatically cross-link Hub-and-Spoke companion videos & playlist after scheduled upload
      const freshAfterSched = store.getProject(proj.id) || proj;
      const schedHubId =
        freshAfterSched.hubProjectId ||
        (Array.isArray(freshAfterSched.companionShortIds) && freshAfterSched.companionShortIds.length
          ? freshAfterSched.id
          : "");
      if (schedHubId) {
        try {
          const linkRes = await linkCompanionProjects({
            store,
            youtube,
            longProjectId: schedHubId,
            shortProjectIds: freshAfterSched.companionShortIds || [],
            playlistTitle: dailyCfg.seriesPlaylistTitle || "Weird Nature Deep Dives & Shorts",
            accountId: run.accountId || dailyCfg.accountId || "",
            defaultLinks: getDefaultLinks(),
          });
          addLog(
            run,
            `Auto-linked hub '${schedHubId}' (${(linkRes.linkedShorts || []).length} companion Short(s)${linkRes.playlist ? `, playlist ${linkRes.playlist.playlistId}` : ""})`
          );
        } catch (linkErr) {
          addLog(run, `Hub auto-link skipped: ${linkErr && linkErr.message ? linkErr.message : String(linkErr)}`);
        }
      }
      const isShort = String(proj.format || (proj.storyboard && proj.storyboard.format) || "").trim() === "9:16";
      const pinnedComment = String(
        proj.pinnedComment || (proj.storyboard && proj.storyboard.pinnedComment) || ""
      ).trim();
      if (
        dailyCfg.autoPostCuriosityComment === true &&
        isShort &&
        pinnedComment &&
        !/https?:\/\//i.test(pinnedComment) &&
        result &&
        result.videoId &&
        typeof youtube.postComment === "function"
      ) {
        try {
          await youtube.postComment({
            videoId: result.videoId,
            text: pinnedComment,
            accountId: run.accountId || dailyCfg.accountId || "",
          });
          addLog(run, `Posted curiosity comment on ${result.videoId}`);
        } catch (commentErr) {
          addLog(run, `Curiosity comment skipped: ${commentErr && commentErr.message ? commentErr.message : String(commentErr)}`);
        }
      }
      run.youtube = result;
      setStage(
        run,
        "completed",
        useDirectWindowPublish
          ? `Published directly to YouTube (public): ${result.url}`
          : `Scheduled on YouTube: ${result.url} @ ${result.publishAt || publishAt}`
      );
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      await handleUnrecoverableFailure(run, `YouTube schedule failed: ${msg}`, { lastError: msg });
    }
  }

  async function tick() {
    if (ticking || stopped) return null;
    const run = pickNextRun();
    if (!run) return null;
    ticking = true;
    try {
      if (run.stage === "queued") {
        setStage(run, "rendering_clips", `Starting automated pipeline (${run.engine})`);
      } else if (run.stage === "rendering_clips") {
        await runRenderingClips(run);
      } else if (run.stage === "building_final") {
        await runBuildingFinal(run);
      } else if (run.stage === "verifying_gates") {
        await runVerifyingGates(run);
      } else if (run.stage === "scheduling_youtube" || run.stage === "waiting_publish_window") {
        await runSchedulingYouTube(run);
      }
      return run;
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      setStage(run, "failed", `Unexpected runner error: ${msg}`, { lastError: msg });
      return run;
    } finally {
      ticking = false;
    }
  }

  function start() {
    stopped = false;
    if (timer) return;
    // Kick once immediately to re-attach any in-flight GPU host jobs after restart
    setImmediate(() => {
      if (!stopped) tick().catch(() => {});
    });
    timer = setInterval(() => {
      if (!stopped) tick().catch(() => {});
    }, Math.max(250, Number(pollIntervalMs) || 15000));
    if (typeof timer.unref === "function") timer.unref();
  }

  function stop() {
    stopped = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  load();

  return {
    start,
    stop,
    tick,
    listRuns,
    listAlerts,
    getCadenceStatus,
    getRun,
    getBusyProjectIds,
    enqueueProject,
    enqueuePair,
    retryRun,
    cancelRun,
    detectEngineFromProject,
  };
}

module.exports = {
  DEFAULT_STATE_PATH,
  TERMINAL_STAGES,
  detectEngineFromProject,
  autoRepairProjectForGates,
  createPipelineRunner,
};
