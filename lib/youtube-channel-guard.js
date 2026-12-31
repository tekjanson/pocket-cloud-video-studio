"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { loadVideoConfig, saveVideoConfig } = require("./waymark-workbench");

const DEFAULT_LEDGER_PATH = path.join(os.homedir(), ".cluster", "data", "video-studio", "youtube-channel-ledger.json");
const OVERRIDE_PHRASE = "I_ACCEPT_YOUTUBE_SPAM_RISK";

const DEFAULT_CHANNEL_GUARD_CONFIG = Object.freeze({
  enabled: true,
  guardedAccounts: Object.freeze(["slopaioftheday"]),
  blockNonPublicUploads: true,
  blockScheduledUploads: true,
  enforcePublishWindow: true,
  publishTimezone: "America/New_York",
  publishWindowStart: "11:00",
  publishWindowEnd: "15:00",
  minHoursBetweenUploads: 22,
  maxUploadsPerLocalDay: 1,
  maxUploadsPerRolling7d: 7,
  blockDuplicateContent: true,
  duplicateLookbackDays: 30,
  blockPrivacyChurn: true,
  minHoursBeforePrivacyChange: 48,
  blockReplaceOriginal: true,
  maxMetadataUpdatesPerVideo24h: 1,
  cooldownUntil: "",
});

const TITLE_STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "you", "your", "our", "from", "into",
  "are", "was", "were", "have", "has", "had", "not", "but", "just", "very", "really",
  "about", "what", "how", "why", "when", "who", "all", "can", "will", "its", "out",
  "over", "under", "still", "only", "tiny", "giant", "wild", "weird", "deadly", "short",
  "shorts", "video", "facts", "fact", "animal", "animals", "vs", "one", "two", "three",
]);

const RETRYABLE_CODES = new Set([
  "YT_GUARD_COOLDOWN_ACTIVE",
  "YT_GUARD_OUTSIDE_PUBLISH_WINDOW",
  "YT_GUARD_DAILY_CAP_REACHED",
  "YT_GUARD_MIN_GAP_ACTIVE",
  "YT_GUARD_WEEKLY_CAP_REACHED",
]);

function normalizeAccount(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function sanitizeHHMM(raw, fallback) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw || "").trim());
  if (!m) return fallback;
  const h = Math.max(0, Math.min(23, Number(m[1])));
  const min = Math.max(0, Math.min(59, Number(m[2])));
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

function parseHHMMToMinutes(hhmm, fallback = 660) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "").trim());
  if (!m) return fallback;
  return Math.max(0, Math.min(23, Number(m[1]))) * 60 + Math.max(0, Math.min(59, Number(m[2])));
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampInt(val, min, max, fallback) {
  return Math.round(clampNum(val, min, max, fallback));
}

function sanitizeCooldownIso(raw, fallback = "") {
  const val = raw !== undefined ? raw : fallback;
  const trimmed = String(val || "").trim();
  if (!trimmed) return "";
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

function sanitizeChannelGuardConfig(raw = {}, prev = DEFAULT_CHANNEL_GUARD_CONFIG) {
  const base = { ...DEFAULT_CHANNEL_GUARD_CONFIG, ...(prev || {}) };
  const accountsInput = Array.isArray(raw.guardedAccounts)
    ? raw.guardedAccounts
    : typeof raw.guardedAccounts === "string"
      ? raw.guardedAccounts.split(",")
      : base.guardedAccounts;
  const guardedAccounts = Array.from(
    new Set(
      (Array.isArray(accountsInput) ? accountsInput : ["slopaioftheday"])
        .map(normalizeAccount)
        .filter(Boolean)
    )
  );
  const startStr = sanitizeHHMM(
    raw.publishWindowStart !== undefined ? raw.publishWindowStart : base.publishWindowStart,
    "11:00"
  );
  const endStr = sanitizeHHMM(
    raw.publishWindowEnd !== undefined ? raw.publishWindowEnd : base.publishWindowEnd,
    "15:00"
  );
  const startMin = parseHHMMToMinutes(startStr, 660);
  const endMin = parseHHMMToMinutes(endStr, 900);
  return {
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : base.enabled !== false,
    guardedAccounts: guardedAccounts.length ? guardedAccounts : ["slopaioftheday"],
    blockNonPublicUploads:
      raw.blockNonPublicUploads !== undefined
        ? Boolean(raw.blockNonPublicUploads)
        : base.blockNonPublicUploads !== false,
    blockScheduledUploads:
      raw.blockScheduledUploads !== undefined
        ? Boolean(raw.blockScheduledUploads)
        : base.blockScheduledUploads !== false,
    enforcePublishWindow:
      raw.enforcePublishWindow !== undefined
        ? Boolean(raw.enforcePublishWindow)
        : base.enforcePublishWindow !== false,
    publishTimezone:
      String(raw.publishTimezone || base.publishTimezone || "America/New_York").trim() || "America/New_York",
    publishWindowStart: startStr,
    publishWindowEnd: endMin >= startMin ? endStr : startStr,
    minHoursBetweenUploads: clampNum(
      raw.minHoursBetweenUploads,
      0,
      168,
      clampNum(base.minHoursBetweenUploads, 0, 168, 22)
    ),
    maxUploadsPerLocalDay: clampInt(
      raw.maxUploadsPerLocalDay,
      1,
      5,
      clampInt(base.maxUploadsPerLocalDay, 1, 5, 1)
    ),
    maxUploadsPerRolling7d: clampInt(
      raw.maxUploadsPerRolling7d,
      1,
      21,
      clampInt(base.maxUploadsPerRolling7d, 1, 21, 7)
    ),
    blockDuplicateContent:
      raw.blockDuplicateContent !== undefined
        ? Boolean(raw.blockDuplicateContent)
        : base.blockDuplicateContent !== false,
    duplicateLookbackDays: clampInt(
      raw.duplicateLookbackDays,
      1,
      365,
      clampInt(base.duplicateLookbackDays, 1, 365, 30)
    ),
    blockPrivacyChurn:
      raw.blockPrivacyChurn !== undefined
        ? Boolean(raw.blockPrivacyChurn)
        : base.blockPrivacyChurn !== false,
    minHoursBeforePrivacyChange: clampNum(
      raw.minHoursBeforePrivacyChange,
      0,
      720,
      clampNum(base.minHoursBeforePrivacyChange, 0, 720, 48)
    ),
    blockReplaceOriginal:
      raw.blockReplaceOriginal !== undefined
        ? Boolean(raw.blockReplaceOriginal)
        : base.blockReplaceOriginal !== false,
    maxMetadataUpdatesPerVideo24h: clampInt(
      raw.maxMetadataUpdatesPerVideo24h,
      0,
      10,
      clampInt(base.maxMetadataUpdatesPerVideo24h, 0, 10, 1)
    ),
    cooldownUntil: sanitizeCooldownIso(raw.cooldownUntil, base.cooldownUntil),
  };
}

function getLocalParts(ms, timeZone) {
  const safeTz = String(timeZone || "America/New_York").trim() || "America/New_York";
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: safeTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    const parts = {};
    for (const p of fmt.formatToParts(new Date(ms))) {
      parts[p.type] = p.value;
    }
    const year = Number(parts.year);
    const month = Number(parts.month);
    const day = Number(parts.day);
    let hour = Number(parts.hour);
    if (hour === 24) hour = 0;
    const minute = Number(parts.minute);
    const second = Number(parts.second || 0);
    return {
      year,
      month,
      day,
      hour,
      minute,
      second,
      dateKey: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      minutesOfDay: hour * 60 + minute,
    };
  } catch {
    const d = new Date(ms);
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const hour = d.getUTCHours();
    const minute = d.getUTCMinutes();
    return {
      year,
      month,
      day,
      hour,
      minute,
      second: d.getUTCSeconds(),
      dateKey: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      minutesOfDay: hour * 60 + minute,
    };
  }
}

/**
 * Convert a local wall-clock date (YYYY-MM-DD) + HH:MM in timeZone to UTC epoch ms.
 * Uses two-pass refinement to handle EST/EDT DST transitions cleanly with zero deps.
 */
function zonedLocalToUtcMs(year, month, day, hour, minute, timeZone) {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = targetAsUtc;
  for (let i = 0; i < 3; i++) {
    const p = getLocalParts(guess, timeZone);
    const actualAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    const diff = targetAsUtc - actualAsUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

function addDaysToDateTuple(year, month, day, deltaDays) {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays, 12, 0, 0, 0));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    dateKey: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`,
  };
}

function normalizeScriptText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeDescriptionText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/#[a-z0-9_]+/gi, " ")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTitleTokens(title) {
  return Array.from(
    new Set(
      String(title || "")
        .toLowerCase()
        .replace(/[^a-z0-9\s]+/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !TITLE_STOPWORDS.has(w))
    )
  );
}

function tokenJaccard(tokensA = [], tokensB = []) {
  const a = new Set(Array.isArray(tokensA) ? tokensA : []);
  const b = new Set(Array.isArray(tokensB) ? tokensB : []);
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) {
    if (b.has(t)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

function sha256Text(str) {
  return crypto.createHash("sha256").update(String(str || ""), "utf8").digest("hex");
}

function sha256File(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return "";
    const hash = crypto.createHash("sha256");
    const buf = fs.readFileSync(filePath);
    hash.update(buf);
    return hash.digest("hex");
  } catch {
    return "";
  }
}

function computeContentFingerprints({ buildDir = "", meta = {}, storyboard = {} } = {}) {
  const videoPath = buildDir ? path.join(buildDir, "video.mp4") : "";
  const videoSha256 = videoPath ? sha256File(videoPath) : "";

  const scenes = (Array.isArray(storyboard && storyboard.scenes) ? storyboard.scenes : []).filter(
    (s) => s && !s.skipped
  );
  const rawScript = scenes
    .map((s) => String((s && (s.narration || s.text)) || "").trim())
    .filter(Boolean)
    .join(" ");
  const normScript = normalizeScriptText(rawScript);
  const scriptHash = normScript.length >= 20 ? sha256Text(normScript) : "";

  const normDesc = normalizeDescriptionText((meta && meta.description) || "");
  const descHash = normDesc.length >= 20 ? sha256Text(normDesc) : "";

  const title = String((meta && meta.title) || (storyboard && storyboard.title) || "").trim();
  const titleTokens = extractTitleTokens(title);

  return {
    title,
    videoSha256,
    scriptHash,
    descHash,
    titleTokens,
  };
}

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

function emptyLedger() {
  return {
    version: 1,
    updatedAt: "",
    uploads: [],
    metadataUpdates: [],
    blocked: [],
  };
}

function createYouTubeChannelGuard({
  videoConfigPath,
  ledgerPath = DEFAULT_LEDGER_PATH,
  store = null,
  nowFn = () => Date.now(),
} = {}) {
  function readFullVideoConfig() {
    return videoConfigPath ? loadVideoConfig(videoConfigPath) : loadVideoConfig();
  }

  function getConfig() {
    const vc = readFullVideoConfig() || {};
    return sanitizeChannelGuardConfig(vc.youtubeChannelGuard || {}, DEFAULT_CHANNEL_GUARD_CONFIG);
  }

  function getEffectiveCooldownMs(cfg) {
    const vc = readFullVideoConfig() || {};
    const candidates = [cfg.cooldownUntil, vc.dailyPipeline && vc.dailyPipeline.cooldownUntil]
      .map((v) => String(v || "").trim())
      .filter(Boolean)
      .map((v) => Date.parse(v))
      .filter((ms) => Number.isFinite(ms));
    return candidates.length ? Math.max(...candidates) : 0;
  }

  function updateConfig(patch = {}) {
    const current = getConfig();
    const next = sanitizeChannelGuardConfig(patch, current);
    if (videoConfigPath) {
      saveVideoConfig({ youtubeChannelGuard: next }, videoConfigPath);
    } else {
      saveVideoConfig({ youtubeChannelGuard: next });
    }
    return next;
  }

  function loadLedger() {
    const raw = readJsonSafe(ledgerPath, null);
    if (!raw || typeof raw !== "object") return emptyLedger();
    return {
      version: 1,
      updatedAt: String(raw.updatedAt || ""),
      uploads: Array.isArray(raw.uploads) ? raw.uploads : [],
      metadataUpdates: Array.isArray(raw.metadataUpdates) ? raw.metadataUpdates : [],
      blocked: Array.isArray(raw.blocked) ? raw.blocked : [],
    };
  }

  function saveLedger(ledger) {
    ledger.updatedAt = new Date(nowFn()).toISOString();
    if (ledger.uploads.length > 500) ledger.uploads = ledger.uploads.slice(-500);
    if (ledger.metadataUpdates.length > 500) ledger.metadataUpdates = ledger.metadataUpdates.slice(-500);
    if (ledger.blocked.length > 200) ledger.blocked = ledger.blocked.slice(-200);
    writeJsonAtomic(ledgerPath, ledger);
  }

  function bootstrapFromStore() {
    if (!store || typeof store.listProjects !== "function") return { added: 0, total: loadLedger().uploads.length };
    const ledger = loadLedger();
    const existingIds = new Set(ledger.uploads.map((u) => String(u && u.videoId || "").trim()).filter(Boolean));
    let added = 0;

    const projects = store.listProjects() || [];
    for (const p of projects) {
      if (!p || !p.id) continue;
      const full = typeof store.getProject === "function" ? store.getProject(p.id) || p : p;
      const yt = full && full.youtube;
      if (!yt || !yt.videoId) continue;
      const vid = String(yt.videoId).trim();
      if (!vid || existingIds.has(vid)) continue;
      const acct = normalizeAccount(yt.accountId || "");
      const uploadedAt = String(yt.uploadedAt || yt.publishedAt || full.updatedAt || full.createdAt || "").trim();
      if (!uploadedAt || !Number.isFinite(Date.parse(uploadedAt))) continue;
      const buildDir =
        full.latestBuild && full.latestBuild.dir
          ? full.latestBuild.dir
          : "";
      const fp = computeContentFingerprints({
        buildDir,
        meta: full,
        storyboard: full.storyboard || {},
      });
      ledger.uploads.push({
        videoId: vid,
        accountId: acct || "slopaioftheday",
        projectId: String(full.id || ""),
        privacyStatus: String(yt.privacyStatus || "public"),
        publishAt: String(yt.publishAt || ""),
        uploadedAt: new Date(Date.parse(uploadedAt)).toISOString(),
        effectiveAt: yt.publishAt && Number.isFinite(Date.parse(yt.publishAt))
          ? new Date(Date.parse(yt.publishAt)).toISOString()
          : new Date(Date.parse(uploadedAt)).toISOString(),
        format: String(full.format || (full.storyboard && full.storyboard.format) || ""),
        title: fp.title,
        videoSha256: fp.videoSha256,
        scriptHash: fp.scriptHash,
        descHash: fp.descHash,
        titleTokens: fp.titleTokens,
        bootstrapped: true,
      });
      existingIds.add(vid);
      added += 1;
    }

    if (added > 0) {
      ledger.uploads.sort((a, b) => Date.parse(a.uploadedAt || 0) - Date.parse(b.uploadedAt || 0));
      saveLedger(ledger);
    }
    return { added, total: ledger.uploads.length };
  }

  function getAccountUploads(ledger, accountId) {
    const norm = normalizeAccount(accountId);
    return (ledger.uploads || []).filter((u) => normalizeAccount(u && u.accountId) === norm);
  }

  function getUploadEventMs(entry) {
    const upMs = Date.parse((entry && entry.uploadedAt) || "");
    const pubMs = Date.parse((entry && (entry.publishAt || entry.effectiveAt)) || "");
    if (Number.isFinite(upMs) && Number.isFinite(pubMs)) return Math.max(upMs, pubMs);
    if (Number.isFinite(upMs)) return upMs;
    if (Number.isFinite(pubMs)) return pubMs;
    return 0;
  }

  function computeNextAllowedPublishAt({ accountId = "slopaioftheday", nowMs = nowFn(), cfg = getConfig(), ledger = null } = {}) {
    const activeLedger = ledger || loadLedger();
    const tz = cfg.publishTimezone || "America/New_York";
    const startMin = parseHHMMToMinutes(cfg.publishWindowStart, 660);
    const endMin = parseHHMMToMinutes(cfg.publishWindowEnd, 900);
    const startH = Math.floor(startMin / 60);
    const startM = startMin % 60;
    const targetMin = startMin;
    const targetH = Math.floor(targetMin / 60);
    const targetM = targetMin % 60;

    let candidateMs = Number(nowMs) || Date.now();
    const cooldownMs = getEffectiveCooldownMs(cfg);
    if (cooldownMs > candidateMs) candidateMs = cooldownMs;

    const acctUploads = getAccountUploads(activeLedger, accountId);
    const lastUploadMs = acctUploads.reduce((max, u) => Math.max(max, getUploadEventMs(u)), 0);
    if (lastUploadMs > 0 && cfg.minHoursBetweenUploads > 0) {
      const gapUntil = lastUploadMs + cfg.minHoursBetweenUploads * 3600 * 1000;
      if (gapUntil > candidateMs) candidateMs = gapUntil;
    }

    // Advance up to 30 days until daily cap, 7d cap, and publish window are all satisfied
    for (let iter = 0; iter < 40; iter++) {
      const local = getLocalParts(candidateMs, tz);
      const uploadsOnDay = acctUploads.filter((u) => {
        const ms = getUploadEventMs(u);
        return ms > 0 && getLocalParts(ms, tz).dateKey === local.dateKey;
      }).length;
      if (uploadsOnDay >= cfg.maxUploadsPerLocalDay) {
        const nextDay = addDaysToDateTuple(local.year, local.month, local.day, 1);
        candidateMs = zonedLocalToUtcMs(nextDay.year, nextDay.month, nextDay.day, startH, startM, tz);
        continue;
      }

      const sevenDaysAgo = candidateMs - 7 * 24 * 3600 * 1000;
      const rolling7d = acctUploads.filter((u) => {
        const ms = getUploadEventMs(u);
        return ms > sevenDaysAgo && ms <= candidateMs;
      }).sort((a, b) => getUploadEventMs(a) - getUploadEventMs(b));
      if (rolling7d.length >= cfg.maxUploadsPerRolling7d) {
        const oldestMs = getUploadEventMs(rolling7d[0]);
        candidateMs = oldestMs + 7 * 24 * 3600 * 1000 + 60 * 1000;
        continue;
      }

      if (cfg.enforcePublishWindow) {
        if (local.minutesOfDay < startMin) {
          candidateMs = zonedLocalToUtcMs(local.year, local.month, local.day, targetH, targetM, tz);
          continue;
        }
        if (local.minutesOfDay > endMin) {
          const nextDay = addDaysToDateTuple(local.year, local.month, local.day, 1);
          candidateMs = zonedLocalToUtcMs(nextDay.year, nextDay.month, nextDay.day, startH, startM, tz);
          continue;
        }
      }
      break;
    }

    return new Date(candidateMs).toISOString();
  }

  function recordBlocked(ledger, { accountId, projectId = "", videoId = "", code, reason }) {
    ledger.blocked.push({
      type: "blocked_upload",
      at: new Date(nowFn()).toISOString(),
      accountId: normalizeAccount(accountId),
      projectId: String(projectId || ""),
      videoId: String(videoId || ""),
      code,
      reason,
    });
    saveLedger(ledger);
  }

  function checkPublishAllowed({
    accountId = "",
    projectId = "",
    privacyStatus = "public",
    publishAt = "",
    replaceOriginal = false,
    buildDir = "",
    meta = {},
    storyboard = {},
    confirmSpamGuardOverride = "",
  } = {}) {
    bootstrapFromStore();
    const cfg = getConfig();
    const acct = normalizeAccount(accountId || (meta && meta.youtube && meta.youtube.accountId) || "");
    const guarded = cfg.enabled && cfg.guardedAccounts.includes(acct);
    if (!guarded) {
      return { ok: true, guarded: false, accountId: acct };
    }
    if (confirmSpamGuardOverride === OVERRIDE_PHRASE) {
      return { ok: true, guarded: true, overridden: true, accountId: acct };
    }

    const ledger = loadLedger();
    const nowMs = nowFn();
    const nextAllowedPublishAt = computeNextAllowedPublishAt({ accountId: acct, nowMs, cfg, ledger });
    const fail = (code, error) => {
      recordBlocked(ledger, { accountId: acct, projectId, code, reason: error });
      return {
        ok: false,
        guarded: true,
        statusCode: 409,
        code,
        error,
        accountId: acct,
        nextAllowedPublishAt,
        retryableWindow: RETRYABLE_CODES.has(code),
      };
    };

    const cooldownMs = getEffectiveCooldownMs(cfg);
    if (cooldownMs > nowMs) {
      const iso = new Date(cooldownMs).toISOString();
      return fail(
        "YT_GUARD_COOLDOWN_ACTIVE",
        `Channel '${acct}' is in anti-spam recovery cooldown until ${iso}. Next allowed slot: ${nextAllowedPublishAt}.`
      );
    }

    if (replaceOriginal === true && cfg.blockReplaceOriginal) {
      return fail(
        "YT_GUARD_REPLACE_BLOCKED",
        `Channel '${acct}' blocks delete-and-reupload (replaceOriginal: true) to prevent YouTube spam/reused-content throttling.`
      );
    }

    if (String(publishAt || "").trim() && cfg.blockScheduledUploads) {
      return fail(
        "YT_GUARD_SCHEDULED_BLOCKED",
        `Channel '${acct}' blocks YouTube publishAt scheduling. Hold locally and publish directly as 'public' inside ${cfg.publishWindowStart}–${cfg.publishWindowEnd} ${cfg.publishTimezone}.`
      );
    }

    const cleanPrivacy = String(privacyStatus || "unlisted").trim().toLowerCase();
    if (cleanPrivacy !== "public" && cfg.blockNonPublicUploads) {
      return fail(
        "YT_GUARD_NON_PUBLIC_UPLOAD_BLOCKED",
        `Channel '${acct}' blocks '${cleanPrivacy}' uploads to the live channel (review drafts locally in Video Studio).`
      );
    }

    const tz = cfg.publishTimezone || "America/New_York";
    const localNow = getLocalParts(nowMs, tz);
    if (cfg.enforcePublishWindow) {
      const startMin = parseHHMMToMinutes(cfg.publishWindowStart, 660);
      const endMin = parseHHMMToMinutes(cfg.publishWindowEnd, 900);
      if (localNow.minutesOfDay < startMin || localNow.minutesOfDay > endMin) {
        return fail(
          "YT_GUARD_OUTSIDE_PUBLISH_WINDOW",
          `Current time in ${tz} (${String(localNow.hour).padStart(2, "0")}:${String(localNow.minute).padStart(2, "0")}) is outside allowed publish window ${cfg.publishWindowStart}–${cfg.publishWindowEnd}. Next allowed slot: ${nextAllowedPublishAt}.`
        );
      }
    }

    const acctUploads = getAccountUploads(ledger, acct);
    const uploadsToday = acctUploads.filter((u) => {
      const ms = getUploadEventMs(u);
      return ms > 0 && getLocalParts(ms, tz).dateKey === localNow.dateKey;
    });
    if (uploadsToday.length >= cfg.maxUploadsPerLocalDay) {
      return fail(
        "YT_GUARD_DAILY_CAP_REACHED",
        `Channel '${acct}' already reached its daily cap (${uploadsToday.length}/${cfg.maxUploadsPerLocalDay} upload(s) on ${localNow.dateKey} ${tz}). Next allowed slot: ${nextAllowedPublishAt}.`
      );
    }

    const lastUploadMs = acctUploads.reduce((max, u) => Math.max(max, getUploadEventMs(u)), 0);
    if (lastUploadMs > 0 && cfg.minHoursBetweenUploads > 0) {
      const elapsedHrs = (nowMs - lastUploadMs) / (3600 * 1000);
      if (elapsedHrs < cfg.minHoursBetweenUploads) {
        return fail(
          "YT_GUARD_MIN_GAP_ACTIVE",
          `Channel '${acct}' last uploaded ${elapsedHrs.toFixed(1)}h ago (minimum gap: ${cfg.minHoursBetweenUploads}h). Next allowed slot: ${nextAllowedPublishAt}.`
        );
      }
    }

    const sevenDaysAgo = nowMs - 7 * 24 * 3600 * 1000;
    const uploads7d = acctUploads.filter((u) => {
      const ms = getUploadEventMs(u);
      return ms > sevenDaysAgo && ms <= nowMs;
    });
    if (uploads7d.length >= cfg.maxUploadsPerRolling7d) {
      return fail(
        "YT_GUARD_WEEKLY_CAP_REACHED",
        `Channel '${acct}' reached its rolling 7-day cap (${uploads7d.length}/${cfg.maxUploadsPerRolling7d}). Next allowed slot: ${nextAllowedPublishAt}.`
      );
    }

    if (cfg.blockDuplicateContent) {
      const lookbackMs = cfg.duplicateLookbackDays * 24 * 3600 * 1000;
      const fp = computeContentFingerprints({ buildDir, meta, storyboard });
      const cleanProjectId = String(projectId || (meta && meta.id) || "").trim();
      for (const prev of acctUploads) {
        const prevMs = getUploadEventMs(prev);
        if (prevMs > 0 && nowMs - prevMs > lookbackMs) continue;
        if (cleanProjectId && prev.projectId && prev.projectId === cleanProjectId) {
          return fail(
            "YT_GUARD_DUPLICATE_CONTENT_BLOCKED",
            `Project '${cleanProjectId}' was already uploaded to '${acct}' as '${prev.videoId}' on ${prev.uploadedAt}. Duplicate re-uploads are blocked for ${cfg.duplicateLookbackDays} days.`
          );
        }
        if (fp.videoSha256 && prev.videoSha256 && fp.videoSha256 === prev.videoSha256) {
          return fail(
            "YT_GUARD_DUPLICATE_CONTENT_BLOCKED",
            `Exact MP4 hash matches prior upload '${prev.videoId}' (${prev.title || prev.projectId}).`
          );
        }
        if (fp.scriptHash && prev.scriptHash && fp.scriptHash === prev.scriptHash) {
          return fail(
            "YT_GUARD_DUPLICATE_CONTENT_BLOCKED",
            `Narration script matches prior upload '${prev.videoId}' (${prev.title || prev.projectId}).`
          );
        }
        if (fp.descHash && prev.descHash && fp.descHash === prev.descHash) {
          return fail(
            "YT_GUARD_DUPLICATE_CONTENT_BLOCKED",
            `Description matches prior upload '${prev.videoId}' (${prev.title || prev.projectId}).`
          );
        }
        const prevTokens = Array.isArray(prev.titleTokens) && prev.titleTokens.length
          ? prev.titleTokens
          : extractTitleTokens(prev.title || "");
        const sim = tokenJaccard(fp.titleTokens, prevTokens);
        if (fp.titleTokens.length >= 2 && prevTokens.length >= 2 && sim >= 0.65) {
          return fail(
            "YT_GUARD_DUPLICATE_CONTENT_BLOCKED",
            `Title similarity (${Math.round(sim * 100)}%) too close to prior upload '${prev.videoId}' ('${prev.title || prev.projectId}').`
          );
        }
      }
    }

    return { ok: true, guarded: true, accountId: acct, nextAllowedPublishAt };
  }

  function checkMetadataUpdateAllowed({
    accountId = "",
    videoId = "",
    existingPrivacy = "",
    targetPrivacy = "",
    publishAt = "",
    confirmSpamGuardOverride = "",
  } = {}) {
    bootstrapFromStore();
    const cfg = getConfig();
    const acct = normalizeAccount(accountId);
    const guarded = cfg.enabled && cfg.guardedAccounts.includes(acct);
    if (!guarded) {
      return { ok: true, guarded: false, accountId: acct };
    }
    if (confirmSpamGuardOverride === OVERRIDE_PHRASE) {
      return { ok: true, guarded: true, overridden: true, accountId: acct };
    }
    const ledger = loadLedger();
    const nowMs = nowFn();
    const cleanVid = String(videoId || "").trim();
    const fail = (code, error) => {
      recordBlocked(ledger, { accountId: acct, videoId: cleanVid, code, reason: error });
      return { ok: false, guarded: true, statusCode: 409, code, error, accountId: acct };
    };

    if (String(publishAt || "").trim() && cfg.blockScheduledUploads) {
      return fail(
        "YT_GUARD_SCHEDULED_BLOCKED",
        `Channel '${acct}' blocks scheduling via publishAt on video '${cleanVid}'.`
      );
    }

    const prevPrivacy = String(existingPrivacy || "").trim().toLowerCase();
    const nextPrivacy = String(targetPrivacy || prevPrivacy).trim().toLowerCase();
    const uploadEntry = (ledger.uploads || []).find((u) => String(u && u.videoId || "").trim() === cleanVid);
    if (
      cfg.blockPrivacyChurn &&
      prevPrivacy &&
      nextPrivacy &&
      prevPrivacy !== nextPrivacy
    ) {
      const uploadedMs = uploadEntry ? Date.parse(uploadEntry.uploadedAt || "") : 0;
      if (Number.isFinite(uploadedMs) && uploadedMs > 0) {
        const ageHrs = (nowMs - uploadedMs) / (3600 * 1000);
        if (ageHrs < cfg.minHoursBeforePrivacyChange) {
          return fail(
            "YT_GUARD_PRIVACY_CHURN_BLOCKED",
            `Video '${cleanVid}' was uploaded ${ageHrs.toFixed(1)}h ago; privacy changes (${prevPrivacy} -> ${nextPrivacy}) are locked for ${cfg.minHoursBeforePrivacyChange}h.`
          );
        }
      }
    }

    const dayAgo = nowMs - 24 * 3600 * 1000;
    const recentUpdates = (ledger.metadataUpdates || []).filter(
      (m) =>
        String(m && m.videoId || "").trim() === cleanVid &&
        Date.parse(m.updatedAt || "") >= dayAgo
    );
    if (recentUpdates.length >= cfg.maxMetadataUpdatesPerVideo24h) {
      return fail(
        "YT_GUARD_METADATA_CHURN_BLOCKED",
        `Video '${cleanVid}' already hit its metadata update cap (${recentUpdates.length}/${cfg.maxMetadataUpdatesPerVideo24h} in 24h).`
      );
    }

    return { ok: true, guarded: true, accountId: acct };
  }

  function recordUpload({
    accountId = "",
    projectId = "",
    videoId = "",
    privacyStatus = "public",
    publishAt = "",
    title = "",
    format = "",
    buildDir = "",
    meta = {},
    storyboard = {},
    uploadedAt = "",
  } = {}) {
    const cleanVid = String(videoId || "").trim();
    if (!cleanVid) return null;
    const ledger = loadLedger();
    const acct = normalizeAccount(accountId || "slopaioftheday");
    const ts = uploadedAt && Number.isFinite(Date.parse(uploadedAt))
      ? new Date(Date.parse(uploadedAt)).toISOString()
      : new Date(nowFn()).toISOString();
    const fp = computeContentFingerprints({ buildDir, meta, storyboard });
    const entry = {
      videoId: cleanVid,
      accountId: acct,
      projectId: String(projectId || (meta && meta.id) || ""),
      privacyStatus: String(privacyStatus || "public"),
      publishAt: String(publishAt || ""),
      uploadedAt: ts,
      effectiveAt: publishAt && Number.isFinite(Date.parse(publishAt))
        ? new Date(Date.parse(publishAt)).toISOString()
        : ts,
      format: String(format || (meta && meta.format) || (storyboard && storyboard.format) || ""),
      title: String(title || fp.title || ""),
      videoSha256: fp.videoSha256,
      scriptHash: fp.scriptHash,
      descHash: fp.descHash,
      titleTokens: fp.titleTokens,
    };
    const idx = ledger.uploads.findIndex((u) => String(u && u.videoId || "").trim() === cleanVid);
    if (idx >= 0) ledger.uploads[idx] = { ...ledger.uploads[idx], ...entry };
    else ledger.uploads.push(entry);
    saveLedger(ledger);
    return entry;
  }

  function recordMetadataUpdate({
    accountId = "",
    videoId = "",
    projectId = "",
    previousPrivacy = "",
    privacyStatus = "",
    updatedAt = "",
  } = {}) {
    const cleanVid = String(videoId || "").trim();
    if (!cleanVid) return null;
    const ledger = loadLedger();
    const ts = updatedAt && Number.isFinite(Date.parse(updatedAt))
      ? new Date(Date.parse(updatedAt)).toISOString()
      : new Date(nowFn()).toISOString();
    const entry = {
      videoId: cleanVid,
      accountId: normalizeAccount(accountId || "slopaioftheday"),
      projectId: String(projectId || ""),
      previousPrivacy: String(previousPrivacy || ""),
      privacyStatus: String(privacyStatus || ""),
      updatedAt: ts,
    };
    ledger.metadataUpdates.push(entry);
    saveLedger(ledger);
    return entry;
  }

  function getStatus(accountId = "") {
    bootstrapFromStore();
    const cfg = getConfig();
    const acct = normalizeAccount(accountId || cfg.guardedAccounts[0] || "slopaioftheday");
    const ledger = loadLedger();
    const nowMs = nowFn();
    const tz = cfg.publishTimezone || "America/New_York";
    const localNow = getLocalParts(nowMs, tz);
    const acctUploads = getAccountUploads(ledger, acct).sort((a, b) => getUploadEventMs(b) - getUploadEventMs(a));
    const uploadsToday = acctUploads.filter((u) => {
      const ms = getUploadEventMs(u);
      return ms > 0 && getLocalParts(ms, tz).dateKey === localNow.dateKey;
    }).length;
    const sevenDaysAgo = nowMs - 7 * 24 * 3600 * 1000;
    const uploadsLast7d = acctUploads.filter((u) => {
      const ms = getUploadEventMs(u);
      return ms > sevenDaysAgo && ms <= nowMs;
    }).length;
    const lastUploadMs = acctUploads.length ? getUploadEventMs(acctUploads[0]) : 0;
    const hoursSinceLastUpload = lastUploadMs > 0 ? Number(((nowMs - lastUploadMs) / (3600 * 1000)).toFixed(2)) : null;

    const startMin = parseHHMMToMinutes(cfg.publishWindowStart, 660);
    const endMin = parseHHMMToMinutes(cfg.publishWindowEnd, 900);
    const inPublishWindow = localNow.minutesOfDay >= startMin && localNow.minutesOfDay <= endMin;

    const cooldownMs = getEffectiveCooldownMs(cfg);
    const cooldownActive = cooldownMs > nowMs;
    const cooldownUntil = cooldownMs > 0 ? new Date(cooldownMs).toISOString() : "";
    const nextAllowedPublishAt = computeNextAllowedPublishAt({ accountId: acct, nowMs, cfg, ledger });

    const blockingReasons = [];
    if (cfg.enabled && cfg.guardedAccounts.includes(acct)) {
      if (cooldownActive) blockingReasons.push("YT_GUARD_COOLDOWN_ACTIVE");
      if (cfg.enforcePublishWindow && !inPublishWindow) blockingReasons.push("YT_GUARD_OUTSIDE_PUBLISH_WINDOW");
      if (uploadsToday >= cfg.maxUploadsPerLocalDay) blockingReasons.push("YT_GUARD_DAILY_CAP_REACHED");
      if (lastUploadMs > 0 && cfg.minHoursBetweenUploads > 0 && (nowMs - lastUploadMs) / (3600 * 1000) < cfg.minHoursBetweenUploads) {
        blockingReasons.push("YT_GUARD_MIN_GAP_ACTIVE");
      }
      if (uploadsLast7d >= cfg.maxUploadsPerRolling7d) blockingReasons.push("YT_GUARD_WEEKLY_CAP_REACHED");
    }

    return {
      ok: true,
      config: cfg,
      accountId: acct,
      guarded: cfg.enabled && cfg.guardedAccounts.includes(acct),
      localTime: `${localNow.dateKey} ${String(localNow.hour).padStart(2, "0")}:${String(localNow.minute).padStart(2, "0")} ${tz}`,
      uploadsToday,
      uploadsLast7d,
      lastUploadAt: lastUploadMs > 0 ? new Date(lastUploadMs).toISOString() : null,
      hoursSinceLastUpload,
      inPublishWindow,
      cooldownUntil,
      cooldownActive,
      nextAllowedPublishAt,
      canPublishNow: blockingReasons.length === 0,
      blockingReasons,
      ledgerPath,
      recentUploads: acctUploads.slice(0, 10).map((u) => ({
        videoId: u.videoId,
        projectId: u.projectId,
        title: u.title,
        privacyStatus: u.privacyStatus,
        uploadedAt: u.uploadedAt,
        format: u.format || "",
      })),
      recentBlocked: (ledger.blocked || []).slice(-10).reverse(),
    };
  }

  return {
    getConfig,
    updateConfig,
    bootstrapFromStore,
    checkPublishAllowed,
    checkMetadataUpdateAllowed,
    recordUpload,
    recordMetadataUpdate,
    computeNextAllowedPublishAt: (opts = {}) => computeNextAllowedPublishAt(opts),
    getStatus,
    ledgerPath,
  };
}

module.exports = {
  DEFAULT_LEDGER_PATH,
  DEFAULT_CHANNEL_GUARD_CONFIG,
  OVERRIDE_PHRASE,
  sanitizeChannelGuardConfig,
  computeContentFingerprints,
  createYouTubeChannelGuard,
};
