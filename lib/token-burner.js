"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { loadShared } = require("./shared-loader");
const { resolveClusterToken } = loadShared("app-kit");
const { loadVideoConfig, saveVideoConfig } = require("./waymark-workbench");
const { auditStoryboard } = require("./consistency-auditor");
const { auditStoryboardTruth } = require("./truth-engine");
const { auditYouTubePackaging } = require("./youtube-optimizer");
const {
  sanitizeUntrustedText,
  detectInjectionSignals,
  buildAntiInjectionPreamble,
  wrapUntrustedData,
  sanitizeAuthorHandle,
} = require("./prompt-guard");

const MAX_PENDING_VIEWER_TOPICS = 5;

const DEFAULT_STATE_PATH = path.join(os.homedir(), ".cluster", "data", "video-studio", "token-burner-state.json");

const SPIN_PHASES = Object.freeze([
  "genesis",
  "fix-gates",
  "craft-animation",
  "craft-audio",
  "craft-packaging",
  "craft-ultra",
  "master-finalize",
]);

const DEFAULT_BURNER_CONFIG = Object.freeze({
  enabled: false,
  pollIntervalSec: 60,
  allowedPools: ["gemini", "claude"],
  poolModels: {
    gemini: {
      max: "gemini-4-neon-xhigh",
      high: "gemini-4-neon-high",
      balanced: "gemini-4-carbon-high",
    },
    claude: {
      max: "claude-opus-5-5-high",
      high: "claude-opus-5-5-medium",
      balanced: "claude-sonnet-5-5-high",
    },
  },
  reserveWeeklyPct: 6,
  reserve5hPct: 10,
  minReserveFloorPct: 2,
  weeklySprintHours: 24,
  fiveHourSprintHours: 1.5,
  conserveOnDeficit: true,
  minWeeklySurplusPct: 2,
  crossPoolScarcityBufferPct: 5,
  minCooldownSec: 45,
  maxCooldownSec: 2400,
  yieldToInteractive: true,
  defaultFormat: "9:16",
  sources: ["daily-research", "aquarium-series"],
  polishExistingFirst: true,
  pinnedProjectId: "",
  topicQueue: [],
  minSpinsPerVideo: 3,
  maxSpinsPerVideo: 6,
  minAuditScore: 85,
  perfectionScore: 95,
  maxPlateauSpins: 2,
  autoPublish: false,
  privacyStatus: "unlisted",
  allowPublic: false,
  accountId: "",
  workspace: "pocket-cloud",
});

const DEFAULT_POOL_METRICS = Object.freeze({
  weeklyPctPerPass: 2.2,
  fiveHourPctPerPass: 7.5,
  durationSec: 360,
  samples: 0,
});

function clamp(n, min, max, fallback = min) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function round2(n) {
  const num = Number(n);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
}

function normalizePoolList(raw, fallback = ["gemini", "claude"]) {
  const src = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(",")
      : fallback;
  const out = [];
  for (const item of src) {
    const p = String(item || "").trim().toLowerCase();
    if ((p === "gemini" || p === "claude") && !out.includes(p)) out.push(p);
  }
  return out.length ? out : ["gemini", "claude"];
}

function normalizeSourceList(raw, fallback = ["daily-research", "aquarium-series"]) {
  const allowed = new Set(["daily-research", "aquarium-series"]);
  const src = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(",")
      : fallback;
  const out = [];
  for (const item of src) {
    const s = String(item || "").trim().toLowerCase();
    if (allowed.has(s) && !out.includes(s)) out.push(s);
  }
  return out.length ? out : ["daily-research", "aquarium-series"];
}

const SHORT_PROMO_RE = /\b(github|git\s*hub|subscribe|example\s*user|exampleuser|comment\s+(your|below|ideas?)|drop\s+a\s+\w+\s+(request|below))\b/i;
const SHORT_LOOP_DIRECTIVE =
  "Ending (MANDATORY): NO outro, NO subscribe/GitHub/comment-ask promo. End on the payoff line and echo scene 1's hook so the Short loops seamlessly. Keep scene 2 (seconds 4-8) escalating with a new open loop, not setup.";
const SHORT_LOOP_TAIL_RE =
  /(?:\s*Ending\s*\(MANDATORY\):\s*NO outro,\s*NO subscribe\/GitHub\/comment-ask promo\.)?\s*End on the payoff line and echo scene 1's hook so the Short loops seamlessly\.\s*Keep scene 2 \(seconds 4-8\) escalating with a new open loop, not setup\./gi;

/** 9:16 Shorts must never ship a promo/GitHub/subscribe outro (retention + publish gate). */
function stripShortPromoOutro(ramble) {
  const withoutLoopTail = String(ramble || "").replace(SHORT_LOOP_TAIL_RE, "").trim();
  const kept = withoutLoopTail
    .split(/\r?\n/)
    .filter((line) => !/^\s*(?:[-*]\s*)?outro\b/i.test(line))
    .map((line) =>
      SHORT_PROMO_RE.test(line)
        ? line
            .split(/(?<=[.!?])\s+/)
            .filter((sent) => !SHORT_PROMO_RE.test(sent))
            .join(" ")
            .trim()
        : line
    )
    .filter((line, i, arr) => line.trim() || (i > 0 && arr[i - 1].trim()))
    .join("\n")
    .trim();
  return kept ? `${kept}\n\n${SHORT_LOOP_DIRECTIVE}` : SHORT_LOOP_DIRECTIVE;
}

function sanitizeTopicEntry(raw = {}) {
  const rawTitle = String(raw.title || "").trim();
  if (!rawTitle) return null;
  const sourceRaw = String(raw.source || "").trim().toLowerCase();
  const source = ["viewer-comment", "strategy", "manual"].includes(sourceRaw) ? sourceRaw : "manual";
  const isViewer = source === "viewer-comment";
  const rawRamble = String(raw.ramble || "").trim();
  const titleInj = detectInjectionSignals(rawTitle);
  const rambleInj = detectInjectionSignals(rawRamble);
  if (titleInj.highRisk || (isViewer && (titleInj.suspicious || rambleInj.suspicious))) {
    return null;
  }
  const title = sanitizeUntrustedText(rawTitle, { maxLen: 140, stripUrls: isViewer });
  if (!title) return null;
  const ramble = sanitizeUntrustedText(rawRamble, { maxLen: isViewer ? 400 : 8000, stripUrls: isViewer, preserveNewlines: true });
  const id = String(raw.id || "").trim().replace(/[^a-zA-Z0-9_-]/g, "") || `bt-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`;
  const priority = raw.priority === "front" || isViewer ? "front" : "normal";
  const entry = {
    id,
    title,
    ramble: raw.format === "16:9" ? ramble : stripShortPromoOutro(ramble),
    format: raw.format === "16:9" ? "16:9" : "9:16",
    style: String(raw.style || "layered-2d").trim().slice(0, 48) || "layered-2d",
    source,
    priority,
    createdAt: raw.createdAt || new Date().toISOString(),
  };
  if (isViewer || raw.requestedBy) {
    entry.requestedBy = sanitizeAuthorHandle(raw.requestedBy || "");
  }
  if (raw.viewerAngle) {
    const angleInj = detectInjectionSignals(raw.viewerAngle);
    if (!angleInj.suspicious) {
      entry.viewerAngle = sanitizeUntrustedText(raw.viewerAngle, { maxLen: 200, stripUrls: true });
    }
  }
  if (raw.commentId) entry.commentId = String(raw.commentId).trim().slice(0, 128);
  if (raw.videoId) entry.videoId = String(raw.videoId).trim().slice(0, 64);
  return entry;
}

function sanitizePoolModels(raw, prev) {
  const base = DEFAULT_BURNER_CONFIG.poolModels;
  const out = {};
  for (const pool of ["gemini", "claude"]) {
    const pBase = base[pool];
    const pPrev = (prev && prev[pool]) || {};
    const pRaw = (raw && raw[pool]) || {};
    out[pool] = {
      max: String(pRaw.max || pPrev.max || pBase.max).trim() || pBase.max,
      high: String(pRaw.high || pPrev.high || pBase.high).trim() || pBase.high,
      balanced: String(pRaw.balanced || pPrev.balanced || pBase.balanced).trim() || pBase.balanced,
    };
  }
  return out;
}

function sanitizeBurnerConfig(raw = {}, prev = DEFAULT_BURNER_CONFIG) {
  const base = { ...DEFAULT_BURNER_CONFIG, ...(prev || {}) };
  const input = raw && typeof raw === "object" ? raw : {};

  const minReserveFloorPct = round2(clamp(input.minReserveFloorPct ?? base.minReserveFloorPct, 0, 25, 2));
  const reserveWeeklyPct = round2(clamp(input.reserveWeeklyPct ?? base.reserveWeeklyPct, minReserveFloorPct, 80, 6));
  const reserve5hPct = round2(clamp(input.reserve5hPct ?? base.reserve5hPct, minReserveFloorPct, 80, 10));
  const minCooldownSec = Math.round(clamp(input.minCooldownSec ?? base.minCooldownSec, 10, 3600, 45));
  const maxCooldownSec = Math.round(clamp(input.maxCooldownSec ?? base.maxCooldownSec, minCooldownSec, 14400, 2400));
  const minSpinsPerVideo = Math.round(clamp(input.minSpinsPerVideo ?? base.minSpinsPerVideo, 1, 12, 3));
  const maxSpinsPerVideo = Math.round(clamp(input.maxSpinsPerVideo ?? base.maxSpinsPerVideo, minSpinsPerVideo, 20, 6));
  const minAuditScore = Math.round(clamp(input.minAuditScore ?? base.minAuditScore, 50, 100, 85));
  const perfectionScore = Math.round(clamp(input.perfectionScore ?? base.perfectionScore, minAuditScore, 100, 95));
  const privacyStatus = ["private", "unlisted", "public"].includes(input.privacyStatus)
    ? input.privacyStatus
    : ["private", "unlisted", "public"].includes(base.privacyStatus)
      ? base.privacyStatus
      : "unlisted";

  const rawQueue = input.topicQueue !== undefined ? input.topicQueue : base.topicQueue;
  const topicQueue = (Array.isArray(rawQueue) ? rawQueue : [])
    .map(sanitizeTopicEntry)
    .filter(Boolean)
    .slice(0, 50);

  return {
    enabled: input.enabled !== undefined ? Boolean(input.enabled) : Boolean(base.enabled),
    pollIntervalSec: Math.round(clamp(input.pollIntervalSec ?? base.pollIntervalSec, 15, 600, 60)),
    allowedPools: input.allowedPools !== undefined ? normalizePoolList(input.allowedPools, base.allowedPools) : normalizePoolList(base.allowedPools),
    poolModels: sanitizePoolModels(input.poolModels, base.poolModels),
    reserveWeeklyPct,
    reserve5hPct,
    minReserveFloorPct,
    weeklySprintHours: round2(clamp(input.weeklySprintHours ?? base.weeklySprintHours, 0.5, 168, 24)),
    fiveHourSprintHours: round2(clamp(input.fiveHourSprintHours ?? base.fiveHourSprintHours, 0.25, 5, 1.5)),
    conserveOnDeficit:
      input.conserveOnDeficit !== undefined
        ? Boolean(input.conserveOnDeficit)
        : base.conserveOnDeficit !== false,
    minWeeklySurplusPct: round2(clamp(input.minWeeklySurplusPct ?? base.minWeeklySurplusPct, -50, 50, 2)),
    crossPoolScarcityBufferPct: round2(
      clamp(input.crossPoolScarcityBufferPct ?? base.crossPoolScarcityBufferPct, 0, 30, 5)
    ),
    minCooldownSec,
    maxCooldownSec,
    yieldToInteractive: input.yieldToInteractive !== undefined ? Boolean(input.yieldToInteractive) : base.yieldToInteractive !== false,
    defaultFormat: (input.defaultFormat ?? base.defaultFormat) === "16:9" ? "16:9" : "9:16",
    sources: input.sources !== undefined ? normalizeSourceList(input.sources, base.sources) : normalizeSourceList(base.sources),
    polishExistingFirst: input.polishExistingFirst !== undefined ? Boolean(input.polishExistingFirst) : base.polishExistingFirst !== false,
    pinnedProjectId: input.pinnedProjectId !== undefined ? String(input.pinnedProjectId || "").trim() : String(base.pinnedProjectId || "").trim(),
    topicQueue,
    minSpinsPerVideo,
    maxSpinsPerVideo,
    minAuditScore,
    perfectionScore,
    maxPlateauSpins: Math.round(clamp(input.maxPlateauSpins ?? base.maxPlateauSpins, 1, 6, 2)),
    autoPublish: input.autoPublish !== undefined ? Boolean(input.autoPublish) : Boolean(base.autoPublish),
    privacyStatus,
    allowPublic:
      input.allowPublic !== undefined
        ? Boolean(input.allowPublic)
        : Boolean(base.allowPublic),
    accountId: input.accountId !== undefined ? String(input.accountId || "").trim() : String(base.accountId || "").trim(),
    workspace: String(input.workspace || base.workspace || "pocket-cloud").trim() || "pocket-cloud",
  };
}

function normalizeBucket(b, nowMs) {
  if (!b || typeof b !== "object") return null;
  const frac = Number(b.remainingFraction);
  const pctRaw = Number(b.remainingPct);
  const remainingPct = Number.isFinite(frac)
    ? round2(clamp(frac * 100, 0, 100, 0))
    : Number.isFinite(pctRaw)
      ? round2(clamp(pctRaw, 0, 100, 0))
      : null;
  const resetTime = b.resetTime ? String(b.resetTime) : null;
  const resetMs = resetTime ? Date.parse(resetTime) : NaN;
  const hasReset = Number.isFinite(resetMs);
  const hoursLeft = hasReset ? Math.max(0, (resetMs - nowMs) / 3600000) : null;
  return {
    id: String(b.id || ""),
    name: String(b.name || ""),
    window: String(b.window || "").toLowerCase(),
    remainingPct,
    remainingFraction: Number.isFinite(frac) ? frac : remainingPct !== null ? remainingPct / 100 : null,
    resetTime: hasReset ? new Date(resetMs).toISOString() : null,
    resetMs: hasReset ? resetMs : null,
    hoursLeft: hoursLeft !== null ? round2(hoursLeft) : null,
    description: String(b.description || ""),
  };
}

function parsePoolUsage(usagePayload, nowMs = Date.now()) {
  const pools = {
    gemini: { pool: "gemini", available: false, name: "Gemini Models", models: [], weekly: null, fiveHour: null, disabled: false },
    claude: { pool: "claude", available: false, name: "Claude and GPT models", models: [], weekly: null, fiveHour: null, disabled: false },
  };
  const groups = usagePayload && Array.isArray(usagePayload.groups) ? usagePayload.groups : [];
  for (const g of groups) {
    if (!g || typeof g !== "object") continue;
    const name = String(g.name || "");
    const models = Array.isArray(g.models) ? g.models.map(String) : [];
    const hay = `${name} ${models.join(" ")}`;
    let key = null;
    if (/gemini/i.test(hay)) key = "gemini";
    else if (/claude|opus|sonnet|gpt/i.test(hay)) key = "claude";
    if (!key) continue;

    const target = pools[key];
    target.available = true;
    target.name = name || target.name;
    target.models = models;
    for (const rawB of Array.isArray(g.buckets) ? g.buckets : []) {
      const b = normalizeBucket(rawB, nowMs);
      if (!b) continue;
      if (b.window === "weekly" || b.id.toLowerCase().includes("weekly")) {
        target.weekly = b;
      } else if (b.window === "5h" || b.id.toLowerCase().includes("5h")) {
        target.fiveHour = b;
      }
    }
    const weeklyPct = target.weekly && target.weekly.remainingPct !== null ? target.weekly.remainingPct : null;
    if (weeklyPct !== null && weeklyPct <= 0 && target.fiveHour && !target.fiveHour.resetTime) {
      target.disabled = true;
    }
  }
  return pools;
}

function readPoolMetric(metrics, pool) {
  const src = (metrics && metrics.pools && metrics.pools[pool]) || {};
  return {
    weeklyPctPerPass: clamp(src.weeklyPctPerPass, 0.25, 25, DEFAULT_POOL_METRICS.weeklyPctPerPass),
    fiveHourPctPerPass: clamp(src.fiveHourPctPerPass, 0.5, 50, DEFAULT_POOL_METRICS.fiveHourPctPerPass),
    durationSec: clamp(src.durationSec, 30, 3600, DEFAULT_POOL_METRICS.durationSec),
    samples: Math.max(0, Number(src.samples) || 0),
  };
}

function computeBurnPlan({ usage, config, metrics = {}, nowMs = Date.now() } = {}) {
  const cfg = sanitizeBurnerConfig(config || {});
  const parsed = parsePoolUsage(usage, nowMs);
  const economy = usage && usage.economy && typeof usage.economy === "object" ? usage.economy : null;
  const manualEconomyActive = Boolean(economy && economy.mode === "on");
  const poolPlans = {};
  const eligible = [];
  let soonestResetMs = null;

  const otherAllowedPoolExhausted = (poolKey) =>
    cfg.allowedPools.some((otherKey) => {
      if (otherKey === poolKey) return false;
      const other = parsed[otherKey];
      return Boolean(other && other.available && other.weekly && other.weekly.remainingPct !== null && other.weekly.remainingPct <= 0);
    });

  for (const poolKey of ["gemini", "claude"]) {
    const info = parsed[poolKey];
    const allowed = cfg.allowedPools.includes(poolKey);
    const m = readPoolMetric(metrics, poolKey);
    const weekly = info.weekly;
    const fiveHour = info.fiveHour;
    const weeklyPct = weekly && weekly.remainingPct !== null ? weekly.remainingPct : null;
    const fiveHourPct = fiveHour && fiveHour.remainingPct !== null ? fiveHour.remainingPct : null;
    const weeklyHoursLeft = weekly ? weekly.hoursLeft : null;
    const fiveHourHoursLeft = fiveHour ? fiveHour.hoursLeft : null;

    if (weekly && weekly.resetMs && weekly.resetMs > nowMs && (soonestResetMs === null || weekly.resetMs < soonestResetMs)) {
      soonestResetMs = weekly.resetMs;
    }
    if (fiveHour && fiveHour.resetMs && fiveHour.resetMs > nowMs && (soonestResetMs === null || fiveHour.resetMs < soonestResetMs)) {
      soonestResetMs = fiveHour.resetMs;
    }

    if (!info.available || weeklyPct === null) {
      poolPlans[poolKey] = {
        pool: poolKey,
        allowed,
        available: false,
        status: "unavailable",
        weeklyPct,
        fiveHourPct,
        weeklyHoursLeft,
        fiveHourHoursLeft,
        weeklyResetTime: weekly ? weekly.resetTime : null,
        fiveHourResetTime: fiveHour ? fiveHour.resetTime : null,
        burnableWeeklyPct: 0,
        burnable5hPct: 0,
        effectiveMinSurplusPct: cfg.minWeeklySurplusPct,
        crossPoolBufferPct: 0,
        inWeeklyDeficit: false,
        paceDeficitPct: 0,
        estimatedRecoveryHours: 0,
        estimatedPassesNow: 0,
        recommendedTier: null,
        recommendedModel: null,
        recommendedCooldownSec: null,
        urgencyScore: -1,
        metrics: m,
      };
      continue;
    }

    if (weeklyPct <= 0) {
      poolPlans[poolKey] = {
        pool: poolKey,
        allowed,
        available: true,
        status: "exhausted",
        weeklyPct: 0,
        fiveHourPct: info.disabled ? 0 : fiveHourPct,
        weeklyHoursLeft,
        fiveHourHoursLeft,
        weeklyResetTime: weekly ? weekly.resetTime : null,
        fiveHourResetTime: fiveHour ? fiveHour.resetTime : null,
        effectiveReserveWeeklyPct: cfg.minReserveFloorPct,
        effectiveReserve5hPct: cfg.minReserveFloorPct,
        burnableWeeklyPct: 0,
        burnable5hPct: 0,
        effectiveMinSurplusPct: cfg.minWeeklySurplusPct,
        crossPoolBufferPct: 0,
        inWeeklyDeficit: false,
        paceDeficitPct: 0,
        estimatedRecoveryHours: 0,
        estimatedPassesNow: 0,
        recommendedTier: null,
        recommendedModel: null,
        recommendedCooldownSec: null,
        urgencyScore: -1,
        metrics: m,
      };
      continue;
    }

    const weeklyTaper =
      weeklyHoursLeft !== null && weeklyHoursLeft <= cfg.weeklySprintHours
        ? clamp(weeklyHoursLeft / cfg.weeklySprintHours, 0, 1, 1)
        : 1;
    const effReserveWeekly = round2(cfg.minReserveFloorPct + (cfg.reserveWeeklyPct - cfg.minReserveFloorPct) * weeklyTaper);

    const fiveHourTaper =
      fiveHourHoursLeft !== null && fiveHourHoursLeft <= cfg.fiveHourSprintHours
        ? clamp(fiveHourHoursLeft / cfg.fiveHourSprintHours, 0, 1, 1)
        : 1;
    const effReserve5h = round2(cfg.minReserveFloorPct + (cfg.reserve5hPct - cfg.minReserveFloorPct) * fiveHourTaper);

    const expectedWeeklyPct = weeklyHoursLeft !== null ? clamp((weeklyHoursLeft / 168) * 100, 0, 100, 50) : 50;
    const weeklySurplusPct = round2(weeklyPct - expectedWeeklyPct);
    const inWeeklyResetWindow = Boolean(weeklyHoursLeft !== null && weeklyHoursLeft <= cfg.weeklySprintHours);
    const crossPoolBufferPct =
      cfg.conserveOnDeficit && !inWeeklyResetWindow && otherAllowedPoolExhausted(poolKey)
        ? cfg.crossPoolScarcityBufferPct
        : 0;
    const effectiveMinSurplusPct = round2(cfg.minWeeklySurplusPct + crossPoolBufferPct);
    const isWeeklyDeficit = Boolean(cfg.conserveOnDeficit && weeklySurplusPct < effectiveMinSurplusPct);
    const isEconomyPaused = Boolean(
      manualEconomyActive ||
        (economy && economy.active && economy.critical && !economy.claudeHealthy) ||
        (poolKey === "gemini" &&
          economy &&
          economy.active &&
          economy.mode === "auto" &&
          !inWeeklyResetWindow &&
          weeklyPct <= (economy.geminiLowPct ?? 20))
    );

    const rawBurnableWeeklyPct = round2(Math.max(0, weeklyPct - effReserveWeekly));
    const rawBurnable5hPct =
      info.disabled || fiveHourPct === null ? 0 : round2(Math.max(0, fiveHourPct - effReserve5h));
    const surplusFloorPct = cfg.conserveOnDeficit ? Math.max(effReserveWeekly, expectedWeeklyPct) : effReserveWeekly;
    const burnableWeeklyPct =
      isEconomyPaused || isWeeklyDeficit
        ? 0
        : inWeeklyResetWindow
          ? rawBurnableWeeklyPct
          : round2(Math.max(0, weeklyPct - surplusFloorPct));
    const burnable5hPct =
      isEconomyPaused || isWeeklyDeficit ? 0 : rawBurnable5hPct;

    const requiredWeeklyPctPerHour = weeklyHoursLeft !== null ? round2(burnableWeeklyPct / Math.max(0.25, weeklyHoursLeft)) : 0;
    const required5hPctPerHour = fiveHourHoursLeft !== null ? round2(burnable5hPct / Math.max(0.25, fiveHourHoursLeft)) : 0;

    const estPassesWeekly = burnableWeeklyPct >= 0.5 ? Math.max(1, Math.floor(burnableWeeklyPct / m.weeklyPctPerPass)) : 0;
    const estPasses5h = burnable5hPct >= 0.5 ? Math.max(1, Math.floor(burnable5hPct / m.fiveHourPctPerPass)) : 0;
    const estimatedPassesNow = Math.min(estPassesWeekly, estPasses5h);

    const inWeeklySprint = Boolean(inWeeklyResetWindow && !isWeeklyDeficit && !isEconomyPaused && burnableWeeklyPct > 0);
    const minSurplusFor5hSprint = Math.max(effectiveMinSurplusPct + 3, 5);
    const in5hSprint = Boolean(
      !isWeeklyDeficit &&
        !isEconomyPaused &&
        fiveHourHoursLeft !== null &&
        fiveHourHoursLeft <= cfg.fiveHourSprintHours &&
        burnable5hPct > 0 &&
        burnableWeeklyPct >= m.weeklyPctPerPass &&
        weeklySurplusPct >= minSurplusFor5hSprint
    );

    const isEligible = allowed && estimatedPassesNow > 0;
    let recommendedTier = null;
    let recommendedModel = null;
    let recommendedCooldownSec = null;

    if (isEligible) {
      if (inWeeklySprint || in5hSprint || weeklySurplusPct >= 12) {
        recommendedTier = "max";
      } else if (weeklySurplusPct >= 5 && weeklyPct >= 20 && (fiveHourPct ?? 0) >= 20) {
        recommendedTier = "high";
      } else {
        recommendedTier = "balanced";
      }
      const poolModelSet = (cfg.poolModels && cfg.poolModels[poolKey]) || DEFAULT_BURNER_CONFIG.poolModels[poolKey];
      recommendedModel = poolModelSet[recommendedTier] || poolModelSet.high || poolModelSet.balanced;

      if (inWeeklySprint || in5hSprint || weeklySurplusPct >= 15) {
        recommendedCooldownSec = cfg.minCooldownSec;
      } else {
        const weeklySpacingSec =
          weeklyHoursLeft !== null
            ? (weeklyHoursLeft * 3600) / Math.max(1, estPassesWeekly) - m.durationSec
            : cfg.maxCooldownSec;
        recommendedCooldownSec = Math.round(
          clamp(weeklySpacingSec, cfg.minCooldownSec, cfg.maxCooldownSec, cfg.maxCooldownSec)
        );
      }
    }

    let urgencyScore = 0;
    if (inWeeklySprint) urgencyScore += 100 + requiredWeeklyPctPerHour * 10;
    else if (in5hSprint) urgencyScore += 60 + required5hPctPerHour * 2;
    else if (weeklySurplusPct > 0) urgencyScore += 30 + weeklySurplusPct;
    else urgencyScore += 10 + burnableWeeklyPct * 0.2;

    let status = "ready";
    if (!allowed) status = "disabled";
    else if (isEconomyPaused) status = "economy-paused";
    else if (rawBurnableWeeklyPct <= 0 || rawBurnable5hPct <= 0) status = "reserve";
    else if (isWeeklyDeficit) status = "conserving";
    else if (burnableWeeklyPct <= 0 || burnable5hPct <= 0) status = "reserve";
    else if (inWeeklySprint) status = "weekly-sprint";
    else if (in5hSprint) status = "5h-sprint";
    else if (weeklySurplusPct >= 5) status = "surplus";
    else status = "steady";

    const paceDeficitPct = round2(Math.max(0, effectiveMinSurplusPct - weeklySurplusPct));
    let estimatedRecoveryHours = 0;
    if (isWeeklyDeficit && weeklyHoursLeft !== null) {
      const targetHoursLeft = Math.max(0, ((weeklyPct - effectiveMinSurplusPct) / 100) * 168);
      estimatedRecoveryHours = round2(Math.max(0, weeklyHoursLeft - targetHoursLeft));
    }

    const entry = {
      pool: poolKey,
      allowed,
      available: true,
      disabled: info.disabled,
      status,
      weeklyPct,
      fiveHourPct,
      weeklyHoursLeft,
      fiveHourHoursLeft,
      weeklyResetTime: weekly ? weekly.resetTime : null,
      fiveHourResetTime: fiveHour ? fiveHour.resetTime : null,
      effectiveReserveWeeklyPct: effReserveWeekly,
      effectiveReserve5hPct: effReserve5h,
      burnableWeeklyPct,
      burnable5hPct,
      expectedWeeklyPct: round2(expectedWeeklyPct),
      weeklySurplusPct,
      effectiveMinSurplusPct,
      crossPoolBufferPct,
      inWeeklyDeficit: isWeeklyDeficit,
      paceDeficitPct,
      estimatedRecoveryHours,
      requiredWeeklyPctPerHour,
      required5hPctPerHour,
      estPassesWeekly,
      estPasses5h,
      estimatedPassesNow,
      inWeeklySprint,
      in5hSprint,
      recommendedTier,
      recommendedModel,
      recommendedCooldownSec,
      urgencyScore: round2(urgencyScore),
      metrics: m,
    };
    poolPlans[poolKey] = entry;
    if (isEligible) {
      eligible.push(entry);
    }
  }

  eligible.sort((a, b) => b.urgencyScore - a.urgencyScore);
  const winner = eligible[0] || null;
  const anyAvailable = Object.values(poolPlans).some((p) => p.available);
  const anyAllowed = Object.values(poolPlans).some((p) => p.allowed && p.available);
  const anyPositiveWeekly = Object.values(poolPlans).some((p) => p.allowed && (p.weeklyPct || 0) > 0);
  const economyPausedPools = Object.values(poolPlans).filter((p) => p.allowed && p.status === "economy-paused");
  const conservingPools = Object.values(poolPlans).filter((p) => p.allowed && p.status === "conserving");

  let reason = "ready";
  if (!usage || usage.ok === false || !anyAvailable) {
    reason = "usage_unavailable";
  } else if (!anyAllowed) {
    reason = "no_allowed_pools";
  } else if (!winner && (manualEconomyActive || economyPausedPools.length > 0)) {
    reason = "economy_mode_active";
  } else if (!anyPositiveWeekly) {
    reason = "all_pools_exhausted";
  } else if (!winner && conservingPools.length > 0) {
    reason = "weekly_deficit_conserving";
  } else if (!winner) {
    reason = "below_reserve_floor";
  } else if (winner.inWeeklySprint) {
    reason = "weekly_reset_sprint";
  } else if (winner.in5hSprint) {
    reason = "5h_reset_sprint";
  } else if (winner.weeklySurplusPct >= 5) {
    reason = "weekly_surplus_burn";
  } else {
    reason = "steady_pace_burn";
  }

  const nextResetAt = soonestResetMs !== null ? new Date(soonestResetMs).toISOString() : null;
  let summary = `Paused (${reason})`;
  if (winner) {
    summary = `${winner.pool.toUpperCase()} ${winner.status} -> ${winner.recommendedModel} (weekly ${winner.weeklyPct}%, 5h ${winner.fiveHourPct ?? "?"}%, ~${winner.estimatedPassesNow} pass(es) now, cooldown ${winner.recommendedCooldownSec}s)`;
  } else if (reason === "weekly_deficit_conserving") {
    const details = conservingPools
      .map((p) => `${p.pool.toUpperCase()} ${p.weeklyPct}% vs ${p.expectedWeeklyPct}% pace, ${p.weeklySurplusPct >= 0 ? "+" : ""}${p.weeklySurplusPct}%`)
      .join("; ");
    summary = `Conserving (weekly deficit: ${details})`;
  } else if (reason === "economy_mode_active") {
    summary = "Conserving (AGY economy mode active)";
  }

  return {
    shouldBurn: Boolean(winner),
    reason,
    chosenPool: winner ? winner.pool : null,
    chosenModel: winner ? winner.recommendedModel : null,
    tier: winner ? winner.recommendedTier : null,
    recommendedCooldownSec: winner ? winner.recommendedCooldownSec : null,
    nextResetAt,
    pools: poolPlans,
    summary,
  };
}

function readJsonIfExists(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function collectDeficits(source, report, out) {
  if (!report || !Array.isArray(report.checks)) return;
  for (const c of report.checks) {
    if (!c) continue;
    const sev = String(c.severity || "").toLowerCase();
    if (sev !== "fail" && sev !== "warn") continue;
    out.push({
      source,
      id: String(c.id || c.rule || "issue"),
      severity: sev,
      sceneId: c.sceneId || null,
      message: String(c.message || c.detail || c.summary || "").slice(0, 220),
      suggestion: String(c.suggestion || c.fix || "").slice(0, 220),
    });
  }
}

function evaluateProjectQuality({
  project,
  getCreatorBrand = null,
  getDefaultLinks = null,
  getRecentProjectTitles = null,
} = {}) {
  const sb = project && project.storyboard ? project.storyboard : null;
  const scenes = sb && Array.isArray(sb.scenes) ? sb.scenes.filter((s) => s && !s.skipped) : [];
  const hasScenes = scenes.length > 0;
  const latestBuild = project && project.latestBuild ? project.latestBuild : null;
  const hasBuild = Boolean(latestBuild && latestBuild.revision);
  const hasFinal1080p = Boolean(latestBuild && latestBuild.quality === "final");
  const latestRevision = latestBuild ? latestBuild.revision : null;
  const openFeedback = ((project && project.feedback) || []).filter((f) => f && f.status === "open");
  const openFeedbackCount = openFeedback.length;

  const brand = typeof getCreatorBrand === "function" ? getCreatorBrand(project || {}) : undefined;
  const defaultLinks = typeof getDefaultLinks === "function" ? getDefaultLinks() : [];
  const recentTitles =
    typeof getRecentProjectTitles === "function" && project && project.id
      ? getRecentProjectTitles(project.id, 5)
      : [];

  let auditReport = null;
  let truthReport = null;
  let packagingReport = null;
  let sniffReport = null;
  let qaReport = null;

  if (hasBuild && latestBuild.dir) {
    auditReport = readJsonIfExists(path.join(latestBuild.dir, "audit.json"));
    sniffReport = readJsonIfExists(path.join(latestBuild.dir, "scooby-sniff.json"));
    qaReport = readJsonIfExists(path.join(latestBuild.dir, "qa-report.json"));
  }

  if (sb && !auditReport) {
    try {
      const chaptersPath = hasBuild && latestBuild.dir ? path.join(latestBuild.dir, "chapters.txt") : "";
      const chaptersTxt = chaptersPath && fs.existsSync(chaptersPath) ? fs.readFileSync(chaptersPath, "utf8") : "";
      auditReport = auditStoryboard(sb, {
        assetsDir: project.assetsDir || "",
        brand,
        meta: project,
        chaptersTxt,
        defaultLinks,
        durationSec: latestBuild && latestBuild.durationSec ? latestBuild.durationSec : null,
        recentTitles,
      });
    } catch {}
  }

  if (sb) {
    try {
      truthReport = auditStoryboardTruth(sb, { assetsDir: project.assetsDir || "" });
    } catch {}
    try {
      const chaptersPath = hasBuild && latestBuild.dir ? path.join(latestBuild.dir, "chapters.txt") : "";
      const chaptersTxt = chaptersPath && fs.existsSync(chaptersPath) ? fs.readFileSync(chaptersPath, "utf8") : "";
      const firstSceneDurationSec =
        latestBuild && Array.isArray(latestBuild.timeline) && latestBuild.timeline[0]
          ? Number(latestBuild.timeline[0].durationSec || 0) || null
          : null;
      packagingReport = auditYouTubePackaging({
        meta: project,
        storyboard: sb,
        chaptersTxt,
        defaultLinks,
        brand,
        durationSec: latestBuild && latestBuild.durationSec ? latestBuild.durationSec : null,
        firstSceneDurationSec,
        recentTitles,
      });
    } catch {}
  }

  const deficits = [];
  collectDeficits("audit", auditReport, deficits);
  collectDeficits("truth", truthReport, deficits);
  collectDeficits("packaging", packagingReport, deficits);
  collectDeficits("sniff", sniffReport, deficits);
  collectDeficits("qa", qaReport, deficits);

  deficits.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "fail" ? -1 : 1));

  const scoreOf = (rep) => (rep && Number.isFinite(Number(rep.score)) ? Number(rep.score) : null);
  const failsOf = (rep) => (rep && Number.isFinite(Number(rep.failCount)) ? Number(rep.failCount) : 0);
  const warnsOf = (rep) => (rep && Number.isFinite(Number(rep.warnCount)) ? Number(rep.warnCount) : 0);

  const auditScore = scoreOf(auditReport);
  const truthScore = scoreOf(truthReport);
  const packagingScore = scoreOf(packagingReport);
  const sniffScore = scoreOf(sniffReport);
  const qaScore = scoreOf(qaReport);

  const totalFailCount =
    failsOf(auditReport) + failsOf(truthReport) + failsOf(packagingReport) + failsOf(sniffReport) + failsOf(qaReport);
  const totalWarnCount =
    warnsOf(auditReport) + warnsOf(truthReport) + warnsOf(packagingReport) + warnsOf(sniffReport) + warnsOf(qaReport);

  const activeScores = [auditScore, truthScore, packagingScore, sniffScore, qaScore].filter((s) => s !== null);
  let compositeScore = activeScores.length
    ? activeScores.reduce((acc, s) => acc + s, 0) / activeScores.length
    : 0;
  compositeScore -= Math.min(40, totalFailCount * 8);
  if (hasFinal1080p && totalFailCount === 0) compositeScore += 3;
  compositeScore = round2(clamp(compositeScore, 0, 100, 0));

  return {
    hasScenes,
    sceneCount: scenes.length,
    hasBuild,
    hasFinal1080p,
    latestRevision,
    durationSec: latestBuild && latestBuild.durationSec ? Number(latestBuild.durationSec) : null,
    openFeedbackCount,
    openFeedback: openFeedback.slice(0, 10),
    auditScore,
    truthScore,
    packagingScore,
    sniffScore,
    qaScore,
    totalFailCount,
    totalWarnCount,
    compositeScore,
    deficits: deficits.slice(0, 12),
  };
}

function chooseNextSpinPhase({ quality, projectState = {}, config = DEFAULT_BURNER_CONFIG } = {}) {
  const cfg = sanitizeBurnerConfig(config);
  const spinCount = Math.max(0, Number(projectState.spinCount) || 0);
  const completedPhases = new Set(Array.isArray(projectState.completedPhases) ? projectState.completedPhases : []);
  const plateauCount = Math.max(0, Number(projectState.plateauCount) || 0);
  const isPlateaued = plateauCount >= cfg.maxPlateauSpins;
  const auditScore = quality.auditScore !== null ? quality.auditScore : 0;

  if (!quality.hasScenes || !quality.hasBuild) {
    return { phase: "genesis", graduated: false, reason: "needs_initial_build" };
  }

  if (
    spinCount >= cfg.minSpinsPerVideo &&
    quality.hasFinal1080p &&
    quality.totalFailCount === 0 &&
    auditScore >= cfg.minAuditScore &&
    quality.openFeedbackCount === 0 &&
    (quality.compositeScore >= cfg.perfectionScore || isPlateaued || spinCount >= cfg.maxSpinsPerVideo)
  ) {
    return {
      phase: null,
      graduated: true,
      reason:
        quality.compositeScore >= cfg.perfectionScore
          ? "perfection_reached"
          : isPlateaued
            ? "quality_plateaued"
            : "max_spins_completed",
    };
  }

  if (quality.totalFailCount > 0 || quality.openFeedbackCount > 0 || auditScore < cfg.minAuditScore) {
    return { phase: "fix-gates", graduated: false, reason: "deficits_open" };
  }

  if (
    !quality.hasFinal1080p &&
    (spinCount >= cfg.maxSpinsPerVideo - 1 ||
      (spinCount >= cfg.minSpinsPerVideo && (quality.compositeScore >= cfg.perfectionScore || isPlateaued)))
  ) {
    return { phase: "master-finalize", graduated: false, reason: "ready_for_1080p_master" };
  }

  const ladder = ["craft-animation", "craft-audio", "craft-packaging"];
  for (const step of ladder) {
    if (!completedPhases.has(step)) {
      return { phase: step, graduated: false, reason: `craft_ladder_${step}` };
    }
  }

  if (spinCount < Math.max(cfg.minSpinsPerVideo - 1, cfg.maxSpinsPerVideo - 1) && quality.compositeScore < cfg.perfectionScore && !isPlateaued) {
    return { phase: "craft-ultra", graduated: false, reason: "deep_detail_polish" };
  }

  return {
    phase: quality.hasFinal1080p ? "craft-ultra" : "master-finalize",
    graduated: false,
    reason: quality.hasFinal1080p ? "final_polish_pass" : "ready_for_1080p_master",
  };
}

function detectProjectVisualFamily(project) {
  const sb = project && project.storyboard && typeof project.storyboard === "object" ? project.storyboard : null;
  if (!sb) return "layered-2d";
  const declared = String((sb.styleLock && sb.styleLock.visualFamily) || "").trim().toLowerCase();
  const scenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter((s) => s && !s.skipped);
  const counts = { "local-video": 0, "veo-video": 0, "colab-video": 0 };
  for (const sc of scenes) {
    const t = String((sc.visual && sc.visual.type) || "").trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(counts, t)) counts[t] += 1;
  }
  if (counts["local-video"] > 0 || declared === "local-ai-video" || declared === "local-video") return "local-video";
  if (counts["veo-video"] > 0 || declared === "omni-video" || declared === "veo-video" || declared === "veo") return "veo-video";
  if (counts["colab-video"] > 0 || declared === "colab-video" || declared === "colab") return "colab-video";
  return "layered-2d";
}

function phaseDirective(phase, visualFamily = "layered-2d") {
  const isGenerativeVideo = visualFamily === "local-video" || visualFamily === "veo-video" || visualFamily === "colab-video";
  switch (phase) {
    case "genesis":
      if (isGenerativeVideo) {
        return [
          `PHASE: GENESIS (${visualFamily} Generative Video First Draft)`,
          `- Preserve this project's \`${visualFamily}\` pipeline — do NOT replace scenes with 2D \`motion-html\` stages or \`#00FF00\` chroma cutouts.`,
          `- Check active render status (\`/api/local-video/status\` or \`/api/colab/status\`) BEFORE calling \`/build\` so an in-flight GPU batch is NEVER interrupted or duplicated.`,
          `- Ensure distinct per-beat textless keyframes (\`kf-*.jpg\`), a crisp textless hero thumbnail plate (\`thumb-hero*.jpg\`), verified primary-source \`factCheck\` claims, tight narration (140-160 WPM), \`shorts-pop\` captions, and >=3 distinct Foley SFX types.`,
          `- Only once ALL scene \`clip-*.mp4\` assets exist on disk and no clip batch is running, render a 720p \`draft\` build, run \`audit\`, \`qa\`, \`scooby-sniff\`, \`packaging\`, and \`truth\`, and visually inspect \`contact-sheet.png\`, \`qa-samples-sheet.png\`, and \`thumbnail.png\` via \`read_file\`.`,
        ].join("\n");
      }
      return [
        "PHASE: GENESIS (Build Complete First Draft)",
        "- Design a cohesive, visually rich storyboard from the project input/topic (read input.txt first).",
        "- Generate a cohesive textless hero anchor still (`thumb-hero.jpg`), 3+ distinct empty painted background plates sliced with `python3 apps/video-studio/scripts/scene-slicer.py`, and `#00FF00` chroma-keyed sprites + interactive props extracted via `python3 apps/video-studio/scripts/chroma-cutout.py`.",
        "- Build deterministic 30fps custom `motion-html` stages using the **Standard 2D Animation Pattern**: `lib/rig-archetypes.js` + `StageKit.createSkinnedActor/stepSkinnedActor` (WebGL2 affine skeletal skinning & biome GLSL lighting), `createLifeController/stepLifeController` + `stepLocomotion` (`gaitBones`) + `turnScaleX` + `stepDualPoseActor` + `stepEyeLife`, and `lib/story-agents.js` + `createStoryAgent/stepStoryAgent/aimHeadAt/stepWorldProp` so EVERY character (foreground & background) has its own micro-story synced to `window.__WORDS__`.",
        "- Research and record primary-source `factCheck` claims in `storyboard.json` before rendering.",
        "- Render a 720p `draft` build, run `audit`, `qa`, `scooby-sniff`, `packaging`, and `truth`, and visually inspect `contact-sheet.png`, `qa-samples-sheet.png`, and `thumbnail.png` via `read_file`.",
      ].join("\n");
    case "fix-gates":
      return [
        "PHASE: FIX GATES & OPEN FEEDBACK",
        "- Resolve every failing/warning audit, truth, packaging, sniff, QA, and open watch-feedback item listed below surgically.",
        isGenerativeVideo
          ? `- Do NOT lower standards or add unjustified \`ruleOverrides\` — fix weak \`${visualFamily}\` clips/keyframes, timing/stretch ratios, narration, Foley cues, captions, or primary-source citations.`
          : "- Do NOT lower standards or add unjustified `ruleOverrides` — fix the underlying scene HTML, sprites, timing, narration, or primary-source citations.",
        "- Re-render affected scenes via incremental 720p `draft` build (caches untouched scenes), re-run `audit`, `qa`, `scooby-sniff`, `packaging`, and `truth`, mark resolved feedback notes applied, and inspect updated `contact-sheet.png` via `read_file`.",
      ].join("\n");
    case "craft-animation":
      if (isGenerativeVideo) {
        return [
          `PHASE: CRAFT PASS — ${visualFamily.toUpperCase()} MOTION, FRAMING & VISUAL CONTINUITY`,
          `- Preserve the \`${visualFamily}\` pipeline; inspect \`contact-sheet.png\` and raw \`clip-*.mp4\` frames via \`read_file\` for anatomical stability, motion energy, framing tightness, and clip-to-narration stretch ratios (<=1.38x to avoid hard loops).`,
          "- Refine only the weakest scene keyframe(s) or motion prompt(s), preserving native resolution, `superRes`, and `maxChunks <= 2` sharpness guards.",
          "- Re-render `draft` once clips are ready, re-run `audit` + `sniff` + `qa`, and visually inspect the updated `contact-sheet.png` and sample frames.",
        ].join("\n");
      }
      return [
        "PHASE: CRAFT PASS — ANIMATION, MOTION & VISUAL DEPTH",
        "- Take the time to elevate this video from 'passing' to genuinely gorgeous and alive.",
        "- Extract and inspect `contact-sheet.png` and 100%-zoomed character crops from the latest build via `read_file`.",
        "- Upgrade stiff poses, awkward seams, flat props, or aimless background cast: use the Standard 2D Animation Pattern (`scene-slicer.py` multi-surface depth parallax, `stepSkinnedActor` affine `boneTransforms` + `impactDeform`, uncoupled `createLifeController` + `stepEyeLife`, dual-pose resting↔action sprites via `stepDualPoseActor`, and purposeful `createStoryAgent` / `stepWorldProp` micro-stories for every character) synced to `window.__WORDS__`.",
        "- Zero PowerPoint chrome, zero magic-dust filler, and respect the Papercraft-First Law for any 2D human character.",
        "- Re-render `draft`, re-run `audit` + `sniff` + `qa`, and visually inspect the new `contact-sheet.png` and crops.",
      ].join("\n");
    case "craft-audio":
      return [
        "PHASE: CRAFT PASS — VOICE, PACING, FOLEY & SUBTITLES",
        "- Polish narration rhythm so it reads like a warm, curious workshop neighbor (140-160 WPM, zero AI clichés, zero preachy tone, tight `<0.4s` silence gaps).",
        "- Add pronunciation overrides (`PUT /api/pronunciation`) for any awkward or slurred words, and re-roll any scene voice take with prosody/ASR roughness.",
        "- Deepen Story Video Graph Foley & ambience cues (`>= 4` cues/min matching exact on-screen beats) and verify burned-in `captions.ass` legibility (PlayRes-locked, `BorderStyle=1`, raised cleanly above UI/outro).",
        "- Verify closing scene BOTH speaks the creator GitHub handle/repo AND invites subscribers + ideas/slop feedback.",
        "- Re-render `draft`, re-run `audit` + `qa`, and inspect post-burn frames via `read_file`.",
      ].join("\n");
    case "craft-packaging":
      return [
        "PHASE: CRAFT PASS — PACKAGING, THUMBNAIL & TRUTH HARDENING",
        "- Refine title (35-65 chars, fresh archetype distinct from the last 5 videos, zero brand prefix or scolding opener).",
        "- Upgrade `thumbnail.png` for unmistakable 160px mobile legibility (2-5 bold words complementing the title, clean textless hero plate, crisp focal contrast). Inspect `thumbnail.png` via `read_file`.",
        "- Verify every factual/numeric claim against primary sources in `factCheck` and refresh `scriptFingerprint` if narration changed.",
        "- Ensure canonical public `repoUrl`, `blogUrl`, chapters, tags, and 3 `#hashtags` are wired cleanly.",
        "- Re-run `packaging` and `truth` checks to push both toward 100/100.",
      ].join("\n");
    case "craft-ultra":
      return [
        "PHASE: ULTRA DETAIL PASS — SILENT-WATCH CINEMA POLISH",
        "- Watch/inspect the latest `contact-sheet.png`, `qa-samples-sheet.png`, and `thumbnail.png` critically as a harsh viewer on MUTE.",
        "- Identify the 2-3 weakest moments (pacing lull, static stretch >4.5s, slightly flat framing, prop overlap, weak cut transition, or soft visual storytelling) and upgrade them with bespoke painted detail, tighter camera framing (`<=1.38x` on close-ups), richer lighting/shadows, and crisp cause-and-effect motion.",
        "- Re-render affected scenes, re-run `audit` + `sniff` + `qa` + `packaging` + `truth`, and visually confirm real improvement.",
      ].join("\n");
    case "master-finalize":
      return [
        "PHASE: MASTER FINALIZE — 1080p MASTER & WORKBENCH SYNC",
        "- Perform final truth/packaging/script sanity check, render the full 1080p `final` master (`{\"quality\":\"final\"}`), verify `ffprobe` resolution and clean audio/caption sync.",
        "- Run `audit`, `sniff`, `qa`, `packaging`, and `truth` against the final build and inspect `thumbnail.png` + `contact-sheet.png` via `read_file`.",
        "- Sync Waymark Video Content Workbench (`POST /api/workbench/sync`).",
      ].join("\n");
    default:
      return "PHASE: POLISH — Improve weakest visual, audio, pacing, and truth quality items and re-verify.";
  }
}

function buildSpinPrompt({
  project,
  phase,
  spinNumber = 1,
  quality = {},
  plan = {},
  benchmarkDirectives = "",
  viewerFeedbackDirectives = "",
  localPort = 4700,
  basePath = "/video-studio",
  config = DEFAULT_BURNER_CONFIG,
} = {}) {
  const cfg = sanitizeBurnerConfig(config);
  const visualFamily = detectProjectVisualFamily(project);
  const isGenerativeVideo = visualFamily !== "layered-2d";
  const baseApi = `http://127.0.0.1:${localPort}${basePath}/api/projects/${encodeURIComponent(project.id)}`;
  const latestDir = project.latestBuild && project.latestBuild.dir ? project.latestBuild.dir : project.buildsDir;
  const scoreLine = [
    `composite=${quality.compositeScore ?? "n/a"}`,
    `audit=${quality.auditScore ?? "n/a"}`,
    `truth=${quality.truthScore ?? "n/a"}`,
    `packaging=${quality.packagingScore ?? "n/a"}`,
    `sniff=${quality.sniffScore ?? "n/a"}`,
    `qa=${quality.qaScore ?? "n/a"}`,
    `fails=${quality.totalFailCount ?? 0}`,
    `warns=${quality.totalWarnCount ?? 0}`,
    `final1080p=${Boolean(quality.hasFinal1080p)}`,
  ].join(" | ");

  const deficitLines = Array.isArray(quality.deficits) && quality.deficits.length
    ? quality.deficits.map((d) => `- [${d.severity.toUpperCase()}][${d.source}/${d.id}]${d.sceneId ? ` (${d.sceneId})` : ""} ${d.message}${d.suggestion ? ` -> Fix: ${d.suggestion}` : ""}`).join("\n")
    : "- None detected by automated gates; focus on artistic craft, genuine motion, lighting depth, and silent-watch storytelling.";

  const feedbackLines = Array.isArray(quality.openFeedback) && quality.openFeedback.length
    ? quality.openFeedback.map((f) => `- [${f.id}] at ${f.timestampSec}s (${f.sceneId || "global"}): "${f.text}"`).join("\n")
    : "";

  const publishLine =
    phase === "master-finalize" && cfg.autoPublish
      ? `- Auto-publish is ENABLED: upload to YouTube with ${JSON.stringify({ accountId: cfg.accountId || undefined, privacyStatus: cfg.privacyStatus, allowPublic: Boolean(cfg.allowPublic) })} via POST ${baseApi}/publish/youtube.`
      : `- Auto-publish is DISABLED: do NOT upload to YouTube; leave the polished video ready locally.`;

  const visualLawLines = isGenerativeVideo
    ? [
        `- This project uses \`${visualFamily}\` generative video clips: preserve its clip pipeline, verify \`/api/local-video/status\` (or \`/api/colab/status\`) before calling \`/build\`, and NEVER convert scenes into 2D \`motion-html\` cutouts.`,
        `- Keep clip durations aligned with narration (stretch ratio <= 1.38x so clips never hard-loop) and preserve native HD/\`superRes\`/\`maxChunks\` settings.`,
      ]
    : [
        `- Standard Nano Banana multi-layered 2D sprites + Living Animation v2 articulated rigs (zero flat cardboard cutouts, zero hand-coded SVG cartoon humans, zero magic-dust filler).`,
        `- Papercraft-First Law for 2D humans: cut-paper borders, brass brads, cardstock shadows, stepped cadence — or non-human articulated creatures.`,
      ];

  const viewerReq = project && project.viewerRequest && typeof project.viewerRequest === "object"
    ? project.viewerRequest
    : (project && project.meta && project.meta.viewerRequest && typeof project.meta.viewerRequest === "object"
        ? project.meta.viewerRequest
        : null);
  const viewerRequestSection = viewerReq
    ? [
        ``,
        `Viewer Request Fulfillment (We promised subscribers we animate top requests!):`,
        `- Requested by: ${sanitizeAuthorHandle(viewerReq.requestedBy || "")}`,
        wrapUntrustedData("viewer-topic-request", {
          topicTitle: sanitizeUntrustedText(project.title || "", { maxLen: 120, stripUrls: true }),
          viewerAngle: sanitizeUntrustedText(viewerReq.viewerAngle || "", { maxLen: 200, stripUrls: true }),
        }, { maxLen: 500, stripUrls: true }),
        `- Honor the requested subject/angle cleanly, include a natural 1-line acknowledgment (e.g. "You asked for..." or "A viewer requested..."), and still verify every fact against primary scientific sources.`,
      ]
    : [];

  return [
    buildAntiInjectionPreamble(),
    ``,
    `You are the Pocket Cloud Video Studio Quality Perfection Director running Token Burner Spin #${spinNumber}.`,
    `Budget & Pace Context: ${plan.summary || "quota-paced spin"} — spend real care and detail making this video remarkable instead of rushing.`,
    ``,
    `Project: ${project.id} (${project.title || project.id})`,
    `Format: ${project.format || (project.storyboard && project.storyboard.format) || cfg.defaultFormat}`,
    `Visual Family: ${visualFamily}`,
    `Latest Build: ${quality.latestRevision || "none"}`,
    `Current Quality Snapshot: ${scoreLine}`,
    `Paths:`,
    `- Storyboard JSON: ${project.storyboardPath}`,
    `- Input / Topic Brief: ${project.inputPath}`,
    `- Assets Directory: ${project.assetsDir}`,
    `- Contact Sheet: ${path.join(latestDir, "contact-sheet.png")}`,
    `- QA Samples Sheet: ${path.join(latestDir, "qa-samples-sheet.png")}`,
    `- Thumbnail: ${path.join(latestDir, "thumbnail.png")}`,
    ...viewerRequestSection,
    ``,
    phaseDirective(phase, visualFamily),
    ``,
    `Known Deficits / Warnings:`,
    deficitLines,
    ...(feedbackLines ? ["", "Open Watch Feedback Notes:", feedbackLines] : []),
    ...(viewerFeedbackDirectives ? ["", viewerFeedbackDirectives] : []),
    ...(benchmarkDirectives ? ["", benchmarkDirectives] : []),
    ``,
    `Non-Negotiable Video Studio Laws (pocket-cloud-video):`,
    ...visualLawLines,
    `- Warm workshop-neighbor narration (~140-160 WPM, <0.4s silence gaps, zero AI clichés, zero scolding/preachy phrasing).`,
    `- Closing CTA MUST speak + show creator GitHub handle/repo AND invite viewers to subscribe + comment video/slop-improvement ideas.`,
    `- Verify claims against primary sources in factCheck (never invent citations).`,
    `- Never generate burnt-in text inside artwork.`,
    publishLine,
    ``,
    `Required API Verification Commands:`,
    `- Rebuild ${phase === "master-finalize" ? "1080p final" : "720p draft"}: curl -sf -X POST "${baseApi}/build" -H "Content-Type: application/json" -d '${JSON.stringify({ quality: phase === "master-finalize" ? "final" : "draft", note: `Token Burner spin #${spinNumber} (${phase})` })}'`,
    `- Audit: curl -sf -X POST "${baseApi}/audit" -H "Content-Type: application/json" -d '{}'`,
    `- Scooby Sniff: curl -sf -X POST "${baseApi}/scooby-sniff" -H "Content-Type: application/json" -d '{}'`,
    `- QA Sample: curl -sf -X POST "${baseApi}/qa" -H "Content-Type: application/json" -d '{"pipeFeedback":true}'`,
    `- Packaging: curl -sf "${baseApi}/packaging"`,
    `- Truth: curl -sf "${baseApi}/truth"`,
    phase === "master-finalize"
      ? `- Workbench Sync: curl -sf -X POST "http://127.0.0.1:${localPort}${basePath}/api/workbench/sync" -H "Content-Type: application/json" -d '{}'`
      : `- Visually inspect contact-sheet.png, qa-samples-sheet.png, and thumbnail.png with read_file after rendering.`,
    ``,
    `Finish with a concise summary listing concrete improvements made, files touched, and updated audit/truth/packaging/sniff/qa scores.`,
  ].join("\n");
}

function defaultEmptyState() {
  return {
    activeJob: null,
    activeProjectId: "",
    lastTickAt: null,
    lastResult: null,
    nextEligibleAt: null,
    metrics: { pools: {} },
    projects: {},
    history: [],
  };
}

function readStateFile(statePath) {
  try {
    if (!fs.existsSync(statePath)) return defaultEmptyState();
    const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
    return {
      ...defaultEmptyState(),
      ...(raw && typeof raw === "object" ? raw : {}),
      metrics: { pools: {}, ...((raw && raw.metrics) || {}) },
      projects: raw && raw.projects && typeof raw.projects === "object" ? raw.projects : {},
      history: Array.isArray(raw && raw.history) ? raw.history : [],
    };
  } catch {
    return defaultEmptyState();
  }
}

function writeStateFile(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const tmp = `${statePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, statePath);
}

function createTokenBurner({
  store,
  dailyPipeline = null,
  shortsBenchmark = null,
  communityEngager = null,
  voiceClient = null,
  aquariumSeries = null,
  aquariumSeriesDir = "",
  clusterAgentUrl = "http://127.0.0.1:8080",
  localPort = 4700,
  basePath = "/video-studio",
  videoConfigPath,
  statePath = DEFAULT_STATE_PATH,
  fetchFn = globalThis.fetch,
  getCreatorBrand = null,
  getDefaultLinks = null,
  getRecentProjectTitles = null,
  getBusyProjectIds = null,
  onEvent = null,
  nowFn = () => Date.now(),
} = {}) {
  const baseAgentUrl = String(clusterAgentUrl || "http://127.0.0.1:8080").replace(/\/+$/, "");
  let loopTimer = null;
  let tickInFlight = false;
  let lastUsage = null;
  let lastPlan = null;

  function emit(ev) {
    if (typeof onEvent === "function") {
      try {
        onEvent(ev);
      } catch {}
    }
  }

  function getConfig() {
    const fileCfg = loadVideoConfig(videoConfigPath);
    return sanitizeBurnerConfig(fileCfg.tokenBurner || {}, DEFAULT_BURNER_CONFIG);
  }

  function updateConfig(patch = {}) {
    const prev = getConfig();
    const next = sanitizeBurnerConfig(patch, prev);
    saveVideoConfig({ tokenBurner: next }, videoConfigPath);
    emit({ type: "config", config: next });
    return next;
  }

  function getState() {
    return readStateFile(statePath);
  }

  function saveState(state) {
    const capped = {
      ...state,
      history: Array.isArray(state.history) ? state.history.slice(0, 60) : [],
    };
    writeStateFile(statePath, capped);
    return capped;
  }

  function agyHeaders(hasJson = false) {
    const headers = {};
    if (hasJson) headers["Content-Type"] = "application/json";
    const tok = resolveClusterToken();
    if (tok) headers["X-Cluster-Token"] = tok;
    return headers;
  }

  async function fetchUsage(refresh = false) {
    const url = `${baseAgentUrl}/api/agy/usage${refresh ? "?refresh=1" : ""}`;
    try {
      const res = await fetchFn(url, {
        method: "GET",
        headers: agyHeaders(false),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data.error || `AGY usage HTTP ${res.status}`, groups: [] };
      }
      lastUsage = data;
      return data;
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err), groups: [] };
    }
  }

  async function fetchQueue() {
    const url = `${baseAgentUrl}/api/agy/queue`;
    try {
      const res = await fetchFn(url, {
        method: "GET",
        headers: agyHeaders(false),
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, jobs: [], error: data.error || `AGY queue HTTP ${res.status}` };
      }
      return { ok: true, jobs: Array.isArray(data.jobs) ? data.jobs : [] };
    } catch (err) {
      return { ok: false, jobs: [], error: err && err.message ? err.message : String(err) };
    }
  }

  async function enqueueBurnerJob(payload) {
    const res = await fetchFn(`${baseAgentUrl}/api/agy/queue`, {
      method: "POST",
      headers: agyHeaders(true),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.job) {
      throw Object.assign(new Error(data.error || `AGY queue enqueue HTTP ${res.status}`), { statusCode: 502 });
    }
    return data.job;
  }

  async function cancelQueueJob(jobId) {
    const res = await fetchFn(`${baseAgentUrl}/api/agy/queue/${encodeURIComponent(jobId)}`, {
      method: "DELETE",
      headers: agyHeaders(false),
      signal: AbortSignal.timeout(10000),
    });
    return await res.json().catch(() => ({ ok: res.ok }));
  }

  function ensureProjectState(state, projectId) {
    if (!state.projects[projectId]) {
      state.projects[projectId] = {
        projectId,
        spinCount: 0,
        completedPhases: [],
        lastPhase: null,
        lastScore: null,
        bestScore: null,
        plateauCount: 0,
        graduated: false,
        graduatedReason: null,
        graduatedAt: null,
        updatedAt: new Date(nowFn()).toISOString(),
      };
    }
    return state.projects[projectId];
  }

  function updatePoolEwma(state, poolKey, { weeklyDelta, fiveHourDelta, durationSec }) {
    if (!poolKey) return;
    if (!state.metrics) state.metrics = { pools: {} };
    if (!state.metrics.pools) state.metrics.pools = {};
    const prev = readPoolMetric(state.metrics, poolKey);
    const alpha = 0.35;
    const blend = (oldVal, newVal, min, max) => {
      if (!Number.isFinite(newVal) || newVal <= 0) return oldVal;
      const clamped = clamp(newVal, min, max, oldVal);
      if (prev.samples === 0) return round2(clamped);
      return round2(oldVal * (1 - alpha) + clamped * alpha);
    };
    state.metrics.pools[poolKey] = {
      weeklyPctPerPass: blend(prev.weeklyPctPerPass, weeklyDelta, 0.25, 25),
      fiveHourPctPerPass: blend(prev.fiveHourPctPerPass, fiveHourDelta, 0.5, 50),
      durationSec: blend(prev.durationSec, durationSec, 30, 3600),
      samples: prev.samples + 1,
    };
  }

  function getBenchmarkDirectives() {
    if (!shortsBenchmark || typeof shortsBenchmark.formatPromptDirectives !== "function") return "";
    try {
      return shortsBenchmark.formatPromptDirectives() || "";
    } catch {
      return "";
    }
  }

  function getViewerFeedbackDirectives() {
    if (!communityEngager || typeof communityEngager.formatViewerFeedbackDirectives !== "function") return "";
    try {
      return communityEngager.formatViewerFeedbackDirectives() || "";
    } catch {
      return "";
    }
  }

  async function resolveDefaultVoice(format) {
    let voiceMode = "cloned";
    let voiceId = "";
    try {
      const dailyCfg = dailyPipeline && typeof dailyPipeline.getConfig === "function" ? dailyPipeline.getConfig() : null;
      if (dailyCfg && dailyCfg.voiceId) {
        return { voiceMode: dailyCfg.voiceMode === "kokoro" ? "kokoro" : "cloned", voiceId: dailyCfg.voiceId };
      }
    } catch {}
    if (voiceClient && typeof voiceClient.listVoices === "function") {
      try {
        const vData = await voiceClient.listVoices();
        const cloned = Array.isArray(vData && vData.cloned) ? vData.cloned : [];
        if (cloned.length) return { voiceMode: "cloned", voiceId: cloned[0].id };
      } catch {}
    }
    return { voiceMode: "kokoro", voiceId: format === "16:9" ? "am_michael" : "am_michael" };
  }

  async function spawnFromSource({ source, cfg, brand, defaultLinks }) {
    const resolvedVoice = await resolveDefaultVoice(cfg.defaultFormat);
    if (source === "aquarium-series" && aquariumSeries && aquariumSeriesDir) {
      try {
        const sState = aquariumSeries.loadSeriesState(aquariumSeriesDir);
        const assets = aquariumSeries.inspectSeriesAssets(path.join(aquariumSeriesDir, "assets"));
        const usedSet = new Set(sState.usedJokeIds || []);
        const unused = aquariumSeries.DAD_JOKE_BANK.filter((j) => !usedSet.has(j.id));
        if (assets.ready && unused.length > 0) {
          const ep = aquariumSeries.scaffoldAquariumEpisode({
            store,
            seriesDir: aquariumSeriesDir,
            format: cfg.defaultFormat,
            voice: { mode: resolvedVoice.voiceMode, voiceId: resolvedVoice.voiceId },
            brand: brand || {},
            defaultLinks: defaultLinks || [],
          });
          if (ep && ep.episode && ep.episode.projectId) {
            return { project: store.getProject(ep.episode.projectId), spawnedFrom: "aquarium-series" };
          }
        }
      } catch {}
    }

    if (source === "daily-research") {
      const dateSlug = new Date(nowFn()).toISOString().slice(0, 10);
      let topic = "weird animal facts, deep sea biology & impossible nature science";
      let brief = "";
      let sourceLinks = [];
      try {
        if (dailyPipeline && typeof dailyPipeline.getConfig === "function") {
          topic = dailyPipeline.getConfig().topic || topic;
        }
        if (shortsBenchmark && typeof shortsBenchmark.getStatus === "function") {
          const st = shortsBenchmark.getStatus();
          const bp = st && st.learningGraph && st.learningGraph.nextVideoBlueprint;
          if (bp && bp.topicCluster) {
            topic = `${bp.topicCluster} — ${topic}`;
          }
        }
      } catch {}

      if (dailyPipeline && typeof dailyPipeline.researchTopic === "function") {
        try {
          const research = await dailyPipeline.researchTopic({ topic, maxItems: 5 });
          if (research && Array.isArray(research.items) && research.items.length) {
            brief = research.items
              .map((it, idx) => `${idx + 1}. ${it.title} (${it.source})\n   URL: ${it.url}${it.summary ? `\n   Summary: ${it.summary}` : ""}`)
              .join("\n");
            sourceLinks = research.items.slice(0, 3).map((it) => ({ label: it.title.slice(0, 48), url: it.url }));
          }
        } catch {}
      }

      if (!brief) {
        brief = `Auto-generated Token Burner topic (${dateSlug}): ${topic}\nCraft a verified, visually animated story with real primary-source citations.`;
      }
      const slug = topic
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 26) || "burner";
      const projectId = `burn-${dateSlug}-${slug}-${nowFn().toString(36).slice(-4)}`.slice(0, 60);
      const proj = store.createProject({
        id: projectId,
        title: `${topic.slice(0, 68)} (${dateSlug})`,
        topic,
        ramble: brief,
        format: cfg.defaultFormat,
        voiceMode: resolvedVoice.voiceMode,
        voiceId: resolvedVoice.voiceId,
        repoUrl: (brand && brand.repoUrl) || "",
      });
      if (sourceLinks.length && typeof store.updateMeta === "function") {
        store.updateMeta(proj.id, { links: sourceLinks });
      }
      return { project: store.getProject(proj.id) || proj, spawnedFrom: "daily-research" };
    }

    return null;
  }

  async function resolveBusyProjectIds() {
    if (typeof getBusyProjectIds !== "function") return new Set();
    try {
      const raw = await getBusyProjectIds();
      if (raw instanceof Set) return new Set(Array.from(raw).map((x) => String(x || "").trim()).filter(Boolean));
      if (Array.isArray(raw)) return new Set(raw.map((x) => String(x || "").trim()).filter(Boolean));
    } catch {}
    return new Set();
  }

  async function selectOrCreateTargetProject({ explicitProjectId = "", cfg, state, dryRun = false, busyProjectIds = new Set() }) {
    const evalProj = (p) =>
      evaluateProjectQuality({
        project: p,
        getCreatorBrand,
        getDefaultLinks,
        getRecentProjectTitles,
      });

    // 1. Explicit projectId
    if (explicitProjectId) {
      const p = store.getProject(explicitProjectId);
      if (!p) throw Object.assign(new Error(`Project '${explicitProjectId}' not found`), { statusCode: 404 });
      if (busyProjectIds.has(p.id)) {
        return { project: p, blocked: true, reason: "active_render_in_progress", selectionReason: "explicit", quality: evalProj(p) };
      }
      return { project: p, selectionReason: "explicit", quality: evalProj(p) };
    }

    // 2. Pinned project (if not graduated)
    if (cfg.pinnedProjectId) {
      const p = store.getProject(cfg.pinnedProjectId);
      if (p) {
        const ps = state.projects[p.id] || {};
        if (!ps.graduated) {
          if (busyProjectIds.has(p.id)) {
            return { project: p, blocked: true, reason: "active_render_in_progress", selectionReason: "pinned", quality: evalProj(p) };
          }
          return { project: p, selectionReason: "pinned", quality: evalProj(p) };
        }
      }
    }

    // 3. Active ungraduated burner project (defer cleanly if a GPU/build render is running on it)
    let deferredBusyProject = null;
    if (state.activeProjectId) {
      const p = store.getProject(state.activeProjectId);
      const ps = state.projects[state.activeProjectId] || {};
      if (p && !ps.graduated) {
        if (busyProjectIds.has(p.id)) {
          deferredBusyProject = p;
        } else {
          return { project: p, selectionReason: "active", quality: evalProj(p) };
        }
      }
    }

    // 4. Queued topic backlog
    if (cfg.topicQueue.length > 0) {
      const item = cfg.topicQueue[0];
      if (dryRun) {
        return {
          project: {
            id: `queued:${item.id}`,
            title: item.title,
            format: item.format || cfg.defaultFormat,
            buildsDir: path.join(store.rootDir, "projects"),
            storyboardPath: "",
            inputPath: "",
            assetsDir: "",
          },
          selectionReason: "topic_queue",
          quality: {
            hasScenes: false,
            hasBuild: false,
            hasFinal1080p: false,
            latestRevision: null,
            openFeedbackCount: 0,
            openFeedback: [],
            auditScore: null,
            truthScore: null,
            packagingScore: null,
            sniffScore: null,
            qaScore: null,
            totalFailCount: 0,
            totalWarnCount: 0,
            compositeScore: 0,
            deficits: [],
          },
        };
      }
      const brand = typeof getCreatorBrand === "function" ? getCreatorBrand({}) : null;
      const resolvedVoice = await resolveDefaultVoice(item.format || cfg.defaultFormat);
      const slug = item.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "video";
      let projectId = `${slug}-${nowFn().toString(36).slice(-4)}`.slice(0, 56);
      if (store.getProject(projectId)) projectId = `${projectId}-q`;
      const created = store.createProject({
        id: projectId,
        title: item.title,
        topic: item.title,
        ramble: item.ramble || item.title,
        format: item.format || cfg.defaultFormat,
        voiceMode: resolvedVoice.voiceMode,
        voiceId: resolvedVoice.voiceId,
        repoUrl: (brand && brand.repoUrl) || "",
      });
      if (item.source === "viewer-comment") {
        if (typeof store.updateMeta === "function") {
          store.updateMeta(created.id, {
            viewerRequest: {
              source: item.source,
              requestedBy: sanitizeAuthorHandle(item.requestedBy || ""),
              viewerAngle: sanitizeUntrustedText(item.viewerAngle || "", { maxLen: 200, stripUrls: true }),
              commentId: item.commentId || "",
              videoId: item.videoId || "",
              burnerTopicId: item.id || "",
            },
          });
        }
        if (communityEngager && typeof communityEngager.markViewerRequestStatus === "function") {
          try {
            communityEngager.markViewerRequestStatus({
              commentId: item.commentId || "",
              burnerTopicId: item.id || "",
              projectId: created.id,
              status: "in_progress",
            });
          } catch {}
        }
      }
      const remaining = cfg.topicQueue.slice(1);
      saveVideoConfig({ tokenBurner: { ...cfg, topicQueue: remaining } }, videoConfigPath);
      const loaded = store.getProject(created.id) || created;
      return { project: loaded, selectionReason: "topic_queue", quality: evalProj(loaded) };
    }

    // 5. Polish existing unpublished/ungraduated projects first
    if (cfg.polishExistingFirst) {
      const list = typeof store.listProjects === "function" ? store.listProjects() : [];
      const candidates = list
        .filter((p) => {
          if (!p || !p.id) return false;
          if (busyProjectIds.has(p.id)) return false;
          if (p.youtube && p.youtube.videoId) return false;
          const ps = state.projects[p.id];
          return !(ps && ps.graduated);
        })
        .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
      for (const c of candidates) {
        const full = store.getProject(c.id);
        if (!full) continue;
        const quality = evalProj(full);
        const ps = state.projects[full.id] || {};
        const decision = chooseNextSpinPhase({ quality, projectState: ps, config: cfg });
        if (!decision.graduated) {
          return { project: full, selectionReason: "polish_existing", quality };
        }
      }
    }

    // If our active project is waiting on an active GPU/build render and nothing else is queued or eligible, wait cleanly instead of spawning extra projects.
    if (deferredBusyProject) {
      return {
        project: deferredBusyProject,
        blocked: true,
        reason: "active_render_in_progress",
        selectionReason: "active",
        quality: evalProj(deferredBusyProject),
      };
    }

    // 6. Auto-spawn from configured sources
    if (dryRun) {
      const nextSource = cfg.sources[0] || "daily-research";
      return {
        project: {
          id: `spawn:${nextSource}`,
          title: `New ${nextSource} video`,
          format: cfg.defaultFormat,
          buildsDir: path.join(store.rootDir, "projects"),
          storyboardPath: "",
          inputPath: "",
          assetsDir: "",
        },
        selectionReason: `spawn_${nextSource}`,
        quality: {
          hasScenes: false,
          hasBuild: false,
          hasFinal1080p: false,
          latestRevision: null,
          openFeedbackCount: 0,
          openFeedback: [],
          auditScore: null,
          truthScore: null,
          packagingScore: null,
          sniffScore: null,
          qaScore: null,
          totalFailCount: 0,
          totalWarnCount: 0,
          compositeScore: 0,
          deficits: [],
        },
      };
    }

    const brand = typeof getCreatorBrand === "function" ? getCreatorBrand({}) : {};
    const defaultLinks = typeof getDefaultLinks === "function" ? getDefaultLinks() : [];
    const rotStart = state.history.length % Math.max(1, cfg.sources.length);
    for (let i = 0; i < cfg.sources.length; i++) {
      const source = cfg.sources[(rotStart + i) % cfg.sources.length];
      const spawned = await spawnFromSource({ source, cfg, brand, defaultLinks });
      if (spawned && spawned.project) {
        return { project: spawned.project, selectionReason: `spawn_${spawned.spawnedFrom}`, quality: evalProj(spawned.project) };
      }
    }
    return null;
  }

  async function reconcileActiveJob(state, cfg) {
    if (!state.activeJob) return { completed: false, stillRunning: false };
    const queueRes = await fetchQueue();
    if (!queueRes.ok) {
      return { completed: false, stillRunning: true, queueError: queueRes.error };
    }
    const job = queueRes.jobs.find((j) => j.id === state.activeJob.jobId);
    if (!job) {
      // Job disappeared from queue; record completion and clear activeJob.
      state.history.unshift({
        ...state.activeJob,
        status: "unknown",
        finishedAt: new Date(nowFn()).toISOString(),
        note: "Job no longer present in AGY queue",
      });
      state.activeJob = null;
      saveState(state);
      return { completed: true, stillRunning: false, missing: true };
    }

    if (job.status === "queued" || job.status === "running") {
      state.activeJob.status = job.status;
      saveState(state);
      return { completed: false, stillRunning: true, job };
    }

    // Completed (done / error / cancelled)
    const freshUsage = await fetchUsage(true);
    const parsedAfter = parsePoolUsage(freshUsage, nowFn());
    const active = state.activeJob;
    const poolInfo = parsedAfter[active.pool];
    const weeklyAfter = poolInfo && poolInfo.weekly ? poolInfo.weekly.remainingPct : null;
    const fiveHourAfter = poolInfo && poolInfo.fiveHour ? poolInfo.fiveHour.remainingPct : null;
    const weeklyDelta =
      active.weeklyPctBefore !== null && weeklyAfter !== null && active.weeklyPctBefore > weeklyAfter
        ? round2(active.weeklyPctBefore - weeklyAfter)
        : null;
    const fiveHourDelta =
      active.fiveHourPctBefore !== null && fiveHourAfter !== null && active.fiveHourPctBefore > fiveHourAfter
        ? round2(active.fiveHourPctBefore - fiveHourAfter)
        : null;
    const finishedAtMs = job.finishedAt ? Date.parse(job.finishedAt) : nowFn();
    const startedAtMs = job.startedAt ? Date.parse(job.startedAt) : Date.parse(active.startedAt || "") || finishedAtMs;
    const durationSec = Math.max(1, Math.round((finishedAtMs - startedAtMs) / 1000));

    if (job.status === "done") {
      updatePoolEwma(state, active.pool, { weeklyDelta, fiveHourDelta, durationSec });
    }

    const proj = store.getProject(active.projectId);
    const afterQuality = proj
      ? evaluateProjectQuality({
          project: proj,
          getCreatorBrand,
          getDefaultLinks,
          getRecentProjectTitles,
        })
      : null;

    const ps = ensureProjectState(state, active.projectId);
    ps.updatedAt = new Date(nowFn()).toISOString();
    if (job.status === "done") {
      ps.spinCount += 1;
      ps.lastPhase = active.phase;
      if (!ps.completedPhases.includes(active.phase)) {
        ps.completedPhases.push(active.phase);
      }
      if (afterQuality) {
        const prevBest = ps.bestScore !== null ? Number(ps.bestScore) : -1;
        const improved = afterQuality.compositeScore > prevBest + 0.5;
        ps.lastScore = afterQuality.compositeScore;
        ps.bestScore = improved ? afterQuality.compositeScore : Math.max(prevBest, afterQuality.compositeScore);
        ps.plateauCount = improved ? 0 : ps.plateauCount + 1;
        const nextDecision = chooseNextSpinPhase({ quality: afterQuality, projectState: ps, config: cfg });
        if (nextDecision.graduated) {
          ps.graduated = true;
          ps.graduatedReason = nextDecision.reason;
          ps.graduatedAt = new Date(nowFn()).toISOString();
          if (state.activeProjectId === active.projectId) state.activeProjectId = "";
          if (cfg.pinnedProjectId === active.projectId) {
            saveVideoConfig({ tokenBurner: { ...cfg, pinnedProjectId: "" } }, videoConfigPath);
          }
          try {
            const gradProj = store.getProject(active.projectId);
            if (gradProj && gradProj.youtube && gradProj.youtube.videoId && communityEngager && typeof communityEngager.markViewerRequestStatus === "function") {
              communityEngager.markViewerRequestStatus({
                projectId: gradProj.id,
                status: "published",
                youtubeUrl: gradProj.youtube.url || `https://youtu.be/${gradProj.youtube.videoId}`,
              });
            }
          } catch {}
        }
      }
    }

    const entry = {
      ...active,
      status: job.status,
      finishedAt: job.finishedAt || new Date(nowFn()).toISOString(),
      durationSec: Number(job.durationSec) || durationSec,
      weeklyPctAfter: weeklyAfter,
      fiveHourPctAfter: fiveHourAfter,
      weeklyDeltaPct: weeklyDelta,
      fiveHourDeltaPct: fiveHourDelta,
      scoreAfter: afterQuality ? afterQuality.compositeScore : null,
      failCountAfter: afterQuality ? afterQuality.totalFailCount : null,
      error: job.error || null,
      resultPreview: String(job.resultPreview || "").slice(0, 300),
    };
    state.history.unshift(entry);
    state.activeJob = null;

    const cooldownSec = Number(active.plannedCooldownSec) || cfg.minCooldownSec;
    state.nextEligibleAt = new Date(nowFn() + cooldownSec * 1000).toISOString();
    state.lastResult = `completed_${job.status}`;
    saveState(state);
    emit({ type: "spin-finished", entry, projectState: ps });
    return { completed: true, stillRunning: false, entry, usage: freshUsage };
  }

  async function tick({ force = false, dryRun = false, projectId = "", allowWhenDisabled = false } = {}) {
    if (tickInFlight && !dryRun) {
      return { ok: true, action: "skipped", reason: "tick_in_flight" };
    }
    if (!dryRun) tickInFlight = true;
    try {
      const cfg = getConfig();
      const state = getState();
      const nowMs = nowFn();

      if (!force && !dryRun && !allowWhenDisabled && !cfg.enabled) {
        return { ok: true, action: "idle", reason: "disabled" };
      }

      if (!dryRun && state.activeJob) {
        const rec = await reconcileActiveJob(state, cfg);
        if (rec.stillRunning) {
          state.lastTickAt = new Date(nowMs).toISOString();
          state.lastResult = "active_job_running";
          saveState(state);
          return { ok: true, action: "waiting", reason: "active_job_running", activeJob: state.activeJob };
        }
      }

      if (!force && !dryRun && state.nextEligibleAt && nowMs < Date.parse(state.nextEligibleAt)) {
        return {
          ok: true,
          action: "cooldown",
          reason: "cooldown_active",
          nextEligibleAt: state.nextEligibleAt,
        };
      }

      const usage = await fetchUsage(Boolean(force));
      const plan = computeBurnPlan({ usage, config: cfg, metrics: state.metrics, nowMs });
      lastPlan = plan;

      if (!dryRun && cfg.yieldToInteractive && !force) {
        const q = await fetchQueue();
        const busyInteractive = (q.jobs || []).some(
          (j) =>
            j &&
            (j.status === "queued" || j.status === "running") &&
            j.source !== "video-token-burner"
        );
        if (busyInteractive) {
          state.lastTickAt = new Date(nowMs).toISOString();
          state.lastResult = "yielded_to_interactive";
          saveState(state);
          return { ok: true, action: "yielded", reason: "yielded_to_interactive", plan };
        }
      }

      if (!plan.shouldBurn && !(dryRun && projectId)) {
        if (!dryRun) {
          state.lastTickAt = new Date(nowMs).toISOString();
          state.lastResult = plan.reason;
          saveState(state);
        }
        return { ok: true, action: "paused", reason: plan.reason, plan };
      }

      const busyProjectIds = await resolveBusyProjectIds();
      const target = await selectOrCreateTargetProject({ explicitProjectId: projectId, cfg, state, dryRun, busyProjectIds });
      if (!target || !target.project) {
        if (!dryRun) {
          state.lastTickAt = new Date(nowMs).toISOString();
          state.lastResult = "no_target_project";
          saveState(state);
        }
        return { ok: true, action: "idle", reason: "no_target_project", plan };
      }

      if (target.blocked) {
        if (!dryRun) {
          state.lastTickAt = new Date(nowMs).toISOString();
          state.lastResult = target.reason || "active_render_in_progress";
          saveState(state);
        }
        return {
          ok: true,
          ...(dryRun ? { dryRun: true } : {}),
          action: "waiting",
          reason: target.reason || "active_render_in_progress",
          projectId: target.project.id,
          projectTitle: target.project.title || target.project.id,
          plan,
        };
      }

      const ps = state.projects[target.project.id] || { spinCount: 0, completedPhases: [], plateauCount: 0 };
      const decision = chooseNextSpinPhase({ quality: target.quality, projectState: ps, config: cfg });
      if (decision.graduated) {
        if (!dryRun) {
          const mut = ensureProjectState(state, target.project.id);
          mut.graduated = true;
          mut.graduatedReason = decision.reason;
          mut.graduatedAt = new Date(nowMs).toISOString();
          if (state.activeProjectId === target.project.id) state.activeProjectId = "";
          state.lastTickAt = new Date(nowMs).toISOString();
          state.lastResult = `graduated_${decision.reason}`;
          saveState(state);
        }
        return { ok: true, action: "graduated", reason: decision.reason, projectId: target.project.id, plan };
      }

      const spinNumber = (ps.spinCount || 0) + 1;
      const chosenPool = plan.chosenPool || cfg.allowedPools[0] || "gemini";
      const chosenModel = plan.chosenModel || cfg.poolModels[chosenPool].high;
      const poolInfo = plan.pools[chosenPool] || {};
      const benchmarkDirectives = getBenchmarkDirectives();
      const viewerFeedbackDirectives = getViewerFeedbackDirectives();
      const prompt = buildSpinPrompt({
        project: target.project,
        phase: decision.phase,
        spinNumber,
        quality: target.quality,
        plan,
        benchmarkDirectives,
        viewerFeedbackDirectives,
        localPort,
        basePath,
        config: cfg,
      });

      if (dryRun) {
        return {
          ok: true,
          dryRun: true,
          action: "would_enqueue",
          selectionReason: target.selectionReason,
          projectId: target.project.id,
          projectTitle: target.project.title,
          phase: decision.phase,
          spinNumber,
          pool: chosenPool,
          model: chosenModel,
          tier: plan.tier,
          quality: target.quality,
          plan,
          promptPreview: prompt.slice(0, 1200),
        };
      }

      const job = await enqueueBurnerJob({
        title: `Burner #${spinNumber} [${decision.phase}] ${target.project.id}`.slice(0, 120),
        prompt,
        workspace: cfg.workspace,
        model: chosenModel,
        forceModel: true,
        mode: "auto",
        source: "video-token-burner",
        suppressPush: true,
        hidden: true,
      });

      const activeRecord = {
        jobId: job.id,
        projectId: target.project.id,
        projectTitle: target.project.title || target.project.id,
        selectionReason: target.selectionReason,
        phase: decision.phase,
        spinNumber,
        pool: chosenPool,
        model: chosenModel,
        tier: plan.tier,
        plannedCooldownSec: plan.recommendedCooldownSec || cfg.minCooldownSec,
        weeklyPctBefore: poolInfo.weeklyPct ?? null,
        fiveHourPctBefore: poolInfo.fiveHourPct ?? null,
        scoreBefore: target.quality.compositeScore,
        failCountBefore: target.quality.totalFailCount,
        status: job.status || "queued",
        startedAt: new Date(nowMs).toISOString(),
      };

      state.activeJob = activeRecord;
      state.activeProjectId = target.project.id;
      state.lastTickAt = new Date(nowMs).toISOString();
      state.lastResult = `enqueued_${decision.phase}`;
      saveState(state);
      emit({ type: "spin-started", activeJob: activeRecord, plan });

      return {
        ok: true,
        action: "enqueued",
        activeJob: activeRecord,
        plan,
      };
    } finally {
      if (!dryRun) tickInFlight = false;
    }
  }

  async function getStatus({ refresh = false } = {}) {
    const cfg = getConfig();
    const state = getState();
    const usage = refresh || !lastUsage ? await fetchUsage(refresh) : lastUsage;
    const plan = computeBurnPlan({ usage, config: cfg, metrics: state.metrics, nowMs: nowFn() });
    lastPlan = plan;

    let activeProjectQuality = null;
    const inspectId = (state.activeJob && state.activeJob.projectId) || cfg.pinnedProjectId || state.activeProjectId;
    if (inspectId) {
      const p = store.getProject(inspectId);
      if (p) {
        activeProjectQuality = evaluateProjectQuality({
          project: p,
          getCreatorBrand,
          getDefaultLinks,
          getRecentProjectTitles,
        });
      }
    }

    return {
      ok: true,
      enabled: cfg.enabled,
      loopRunning: Boolean(loopTimer),
      config: cfg,
      usage: {
        ok: Boolean(usage && usage.ok !== false),
        fetchedAt: (usage && usage.fetchedAt) || null,
        error: (usage && usage.error) || null,
      },
      plan,
      activeJob: state.activeJob,
      activeProjectId: state.activeProjectId || cfg.pinnedProjectId || "",
      activeProjectState: inspectId ? state.projects[inspectId] || null : null,
      activeProjectQuality,
      lastTickAt: state.lastTickAt,
      lastResult: state.lastResult,
      nextEligibleAt: state.nextEligibleAt,
      metrics: state.metrics,
      history: state.history.slice(0, 20),
    };
  }

  function enqueueTopic(raw = {}) {
    const rawTitle = String((raw && raw.title) || "").trim();
    if (!rawTitle) throw Object.assign(new Error("Topic title is required"), { statusCode: 400 });
    const entry = sanitizeTopicEntry(raw);
    if (!entry) {
      throw Object.assign(new Error("Topic rejected by prompt-injection safety guard"), { statusCode: 400 });
    }
    const cfg = getConfig();
    const normTitle = entry.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const dup = cfg.topicQueue.find(
      (t) =>
        (entry.commentId && t.commentId && t.commentId === entry.commentId) ||
        String(t.title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === normTitle
    );
    if (dup) {
      return { ok: true, duplicate: true, item: dup, topicQueue: cfg.topicQueue };
    }
    let nextQueue;
    if (entry.source === "viewer-comment" || raw.priority === "front") {
      if (entry.source === "viewer-comment") {
        const pendingViewer = cfg.topicQueue.filter((t) => t && t.source === "viewer-comment").length;
        if (pendingViewer >= MAX_PENDING_VIEWER_TOPICS) {
          throw Object.assign(new Error(`Pending viewer-comment topic cap (${MAX_PENDING_VIEWER_TOPICS}) reached`), { statusCode: 429 });
        }
      }
      const viewerItems = cfg.topicQueue.filter((t) => t && (t.source === "viewer-comment" || t.priority === "front"));
      const otherItems = cfg.topicQueue.filter((t) => !t || (t.source !== "viewer-comment" && t.priority !== "front"));
      nextQueue = [...viewerItems, entry, ...otherItems].slice(0, 50);
    } else {
      nextQueue = [...cfg.topicQueue, entry].slice(0, 50);
    }
    const updated = updateConfig({ topicQueue: nextQueue });
    return { ok: true, item: entry, topicQueue: updated.topicQueue };
  }

  function removeTopic(topicId) {
    const cleanId = String(topicId || "").trim();
    const cfg = getConfig();
    const nextQueue = cfg.topicQueue.filter((t) => t.id !== cleanId);
    if (nextQueue.length === cfg.topicQueue.length) {
      return { ok: false, notFound: true };
    }
    const updated = updateConfig({ topicQueue: nextQueue });
    return { ok: true, deleted: cleanId, topicQueue: updated.topicQueue };
  }

  function pinProject(projectId = "") {
    const cleanId = String(projectId || "").trim();
    if (cleanId && !store.getProject(cleanId)) {
      throw Object.assign(new Error(`Project '${cleanId}' not found`), { statusCode: 404 });
    }
    const updated = updateConfig({ pinnedProjectId: cleanId });
    return { ok: true, pinnedProjectId: updated.pinnedProjectId };
  }

  function resetProject(projectId = "") {
    const cleanId = String(projectId || "").trim();
    if (!cleanId) throw Object.assign(new Error("projectId is required"), { statusCode: 400 });
    const state = getState();
    delete state.projects[cleanId];
    if (state.activeProjectId === cleanId) state.activeProjectId = "";
    saveState(state);
    return { ok: true, reset: cleanId };
  }

  async function start({ projectId = "", spinNow = true } = {}) {
    const patch = { enabled: true };
    if (projectId) {
      if (!store.getProject(projectId)) {
        throw Object.assign(new Error(`Project '${projectId}' not found`), { statusCode: 404 });
      }
      patch.pinnedProjectId = projectId;
    }
    updateConfig(patch);
    startLoop();
    const tickResult = spinNow ? await tick({ force: true, projectId }) : null;
    return { ok: true, enabled: true, tick: tickResult, status: await getStatus({ refresh: false }) };
  }

  async function stop({ cancelActive = false } = {}) {
    updateConfig({ enabled: false });
    let cancelledJob = null;
    if (cancelActive) {
      const state = getState();
      if (state.activeJob && state.activeJob.jobId) {
        cancelledJob = await cancelQueueJob(state.activeJob.jobId).catch(() => null);
        state.history.unshift({
          ...state.activeJob,
          status: "cancelled",
          finishedAt: new Date(nowFn()).toISOString(),
        });
        state.activeJob = null;
        state.lastResult = "stopped_cancelled";
        saveState(state);
      }
    }
    return { ok: true, enabled: false, cancelledJob, status: await getStatus({ refresh: false }) };
  }

  function startLoop() {
    if (loopTimer) return;
    const intervalMs = Math.max(15000, getConfig().pollIntervalSec * 1000);
    loopTimer = setInterval(() => {
      tick().catch((err) => {
        try {
          const st = getState();
          st.lastTickAt = new Date(nowFn()).toISOString();
          st.lastResult = `error: ${err && err.message ? err.message : String(err)}`;
          saveState(st);
        } catch {}
      });
    }, intervalMs);
    if (loopTimer.unref) loopTimer.unref();
  }

  function stopLoop() {
    if (loopTimer) {
      clearInterval(loopTimer);
      loopTimer = null;
    }
  }

  return {
    getConfig,
    updateConfig,
    getState,
    getStatus,
    enqueueTopic,
    removeTopic,
    pinProject,
    resetProject,
    start,
    stop,
    tick,
    startLoop,
    stopLoop,
  };
}

module.exports = {
  DEFAULT_BURNER_CONFIG,
  SPIN_PHASES,
  sanitizeBurnerConfig,
  parsePoolUsage,
  computeBurnPlan,
  evaluateProjectQuality,
  chooseNextSpinPhase,
  detectProjectVisualFamily,
  buildSpinPrompt,
  createTokenBurner,
};
