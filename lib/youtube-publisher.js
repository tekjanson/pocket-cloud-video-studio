"use strict";

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { buildOptimizedHashtags } = require("./youtube-optimizer");
const { createYouTubeChannelGuard } = require("./youtube-channel-guard");

const DEFAULT_OAUTH_PATH = path.join(os.homedir(), ".cluster", "youtube-upload-oauth.json");
const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.force-ssl",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];

const DEFAULT_DISCOVERY_PATHS = [
  path.join(os.homedir(), ".config", "gcloud", "waymark-oauth-token.json"),
  path.join(os.homedir(), "Documents", "Code", "Waymark", ".env"),
];

function stripOuterQuotes(v) {
  const s = String(v || "").trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function discoverLocalGoogleClient(discoveryPaths = DEFAULT_DISCOVERY_PATHS) {
  for (const filePath of discoveryPaths || []) {
    try {
      if (!filePath || !fs.existsSync(filePath)) continue;
      const raw = fs.readFileSync(filePath, "utf8");
      if (filePath.endsWith(".json")) {
        const parsed = JSON.parse(raw);
        const cid = String(parsed.client_id || parsed.clientId || "").trim();
        const csec = String(parsed.client_secret || parsed.clientSecret || "").trim();
        if (cid && csec) {
          return {
            clientId: cid,
            clientSecret: csec,
            source: "waymark-gcloud",
            recommendedRedirectUri: "http://localhost:3000/auth/callback",
          };
        }
      } else {
        let cid = "";
        let csec = "";
        for (const line of raw.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;
          const eq = trimmed.indexOf("=");
          if (eq <= 0) continue;
          const k = trimmed.slice(0, eq).trim();
          const v = stripOuterQuotes(trimmed.slice(eq + 1));
          if (k === "GOOGLE_CLIENT_ID") cid = v;
          if (k === "GOOGLE_CLIENT_SECRET") csec = v;
        }
        if (cid && csec) {
          return {
            clientId: cid,
            clientSecret: csec,
            source: "waymark-env",
            recommendedRedirectUri: "http://localhost:3000/auth/callback",
          };
        }
      }
    } catch {}
  }
  return null;
}

function sanitizeAccountId(raw, fallback = "primary") {
  const clean = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return clean || fallback;
}

function normalizeOAuthStore(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { version: 2, defaultAccountId: "", accounts: {} };
  }
  if (raw.accounts && typeof raw.accounts === "object" && !Array.isArray(raw.accounts)) {
    const accounts = {};
    for (const [k, val] of Object.entries(raw.accounts)) {
      if (!val || typeof val !== "object") continue;
      const id = sanitizeAccountId(val.id || k, "primary");
      accounts[id] = {
        ...val,
        id,
        label: String(val.label || val.channelTitle || val.email || id).trim(),
        email: String(val.email || "").trim(),
      };
    }
    let defaultAccountId = raw.defaultAccountId ? sanitizeAccountId(raw.defaultAccountId, "") : "";
    if (defaultAccountId && !accounts[defaultAccountId]) {
      defaultAccountId = Object.keys(accounts)[0] || "";
    }
    if (!defaultAccountId) {
      defaultAccountId = Object.keys(accounts)[0] || "";
    }
    return {
      version: 2,
      defaultAccountId,
      accounts,
      updatedAt: raw.updatedAt || null,
    };
  }
  // Legacy v1 single-account format migration in memory
  const hasLegacyFields = Boolean(raw.clientId || raw.clientSecret || raw.refreshToken || raw.accessToken || raw.channelId);
  if (!hasLegacyFields) {
    return { version: 2, defaultAccountId: "", accounts: {} };
  }
  const id = sanitizeAccountId(raw.accountId || "primary", "primary");
  return {
    version: 2,
    defaultAccountId: id,
    accounts: {
      [id]: {
        ...raw,
        id,
        label: String(raw.label || raw.channelTitle || raw.email || "Primary Channel").trim(),
        email: String(raw.email || "").trim(),
      },
    },
    updatedAt: raw.updatedAt || null,
  };
}

function readOAuthStore(oauthPath = DEFAULT_OAUTH_PATH) {
  try {
    if (!fs.existsSync(oauthPath)) return normalizeOAuthStore(null);
    const parsed = JSON.parse(fs.readFileSync(oauthPath, "utf8"));
    return normalizeOAuthStore(parsed);
  } catch {
    return normalizeOAuthStore(null);
  }
}

function writeOAuthStore(store, oauthPath = DEFAULT_OAUTH_PATH) {
  const normalized = normalizeOAuthStore(store);
  normalized.updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(oauthPath), { recursive: true });
  fs.writeFileSync(oauthPath, JSON.stringify(normalized, null, 2) + "\n", { mode: 0o600 });
  try {
    fs.chmodSync(oauthPath, 0o600);
  } catch {}
  return normalized;
}

function normalizeLinkEntries(entries = []) {
  const out = [];
  for (const item of Array.isArray(entries) ? entries : []) {
    if (!item) continue;
    if (typeof item === "string") {
      const url = item.trim();
      if (/^https?:\/\//i.test(url)) out.push({ label: "Link", url });
      continue;
    }
    if (typeof item === "object") {
      const url = String(item.url || item.href || "").trim();
      const label = String(item.label || item.name || item.title || "Link").trim();
      if (/^https?:\/\//i.test(url)) out.push({ label: label || "Link", url });
    }
  }
  return out;
}

const AGENTIC_DISCLOSURE_LINE =
  "Production: 100% Agentic — scripted, voice-cloned, animated, audited, and assembled end-to-end by AI agents in Pocket Cloud Video Studio.";

function isShortFormat(meta = {}, storyboard = {}) {
  return String((meta && meta.format) || (storyboard && storyboard.format) || "").trim() === "9:16";
}

function buildVideoTags(meta = {}, fallbackTags = ["PocketCloud", "SelfHosted", "Homelab"]) {
  const raw = Array.isArray(meta.tags) && meta.tags.length ? meta.tags : fallbackTags;
  const out = [];
  const seen = new Set();
  const pushTag = (t) => {
    const clean = String(t || "").trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  for (const t of raw) pushTag(t);
  const skipAgenticTags = String((meta && meta.format) || "").trim() === "9:16" && meta.includeAgenticTags !== true;
  if (meta.agenticDisclosure !== false && !skipAgenticTags) {
    pushTag("100% Agentic");
    pushTag("AgenticAI");
  }
  return out.slice(0, 20);
}

const YOUTUBE_VIDEO_URL_RE = /^https?:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)/i;
const YOUTUBE_PLAYLIST_URL_RE = /^https?:\/\/(?:www\.)?youtube\.com\/playlist\?list=[a-zA-Z0-9_-]+/i;
const SLOP_ALLOWED_VISUAL_TYPES = Object.freeze(["local-video", "motion-html", "veo-video", "colab-video"]);

function validateSlopChannelVisualGate({
  storyboard = {},
  meta = {},
  accountId = "",
  privacyStatus = "unlisted",
  publishAt = "",
  allowLegacy2d = false,
} = {}) {
  const effectiveAccount = sanitizeAccountId(
    accountId || (meta && meta.youtube && meta.youtube.accountId) || "",
    ""
  );
  const isScheduled = Boolean(String(publishAt || "").trim());
  const isPublicOrScheduled = privacyStatus === "public" || isScheduled;
  if (effectiveAccount !== "slopaioftheday" || !isPublicOrScheduled || allowLegacy2d === true) {
    return { ok: true, enforced: false, blockedTypes: [], blockedSceneIds: [] };
  }
  const scenes = (Array.isArray(storyboard && storyboard.scenes) ? storyboard.scenes : []).filter(
    (s) => s && !s.skipped
  );
  if (scenes.length === 0) {
    return {
      ok: false,
      enforced: true,
      code: "SLOP_NON_GPU_VISUAL_BLOCKED",
      blockedTypes: ["missing-scenes"],
      blockedSceneIds: [],
      error:
        "Slop Day public quality gate rejected: storyboard has no active scenes. Public Slop Day uploads require Local GPU (local-video), articulated 2D paper/StageKit (motion-html), or GPU video renders.",
    };
  }
  // 9:16 Shorts must never carry a GitHub / subscribe / brand outro commercial (algorithm: loop-ready, zero promo tail)
  const isShort = String((storyboard && storyboard.format) || (meta && meta.format) || "").trim() === "9:16";
  if (isShort) {
    const promoRe = /\b(github|git\s*hub|subscribe|example\s*user|exampleuser)\b/i;
    const promoSceneIds = [];
    const cl = storyboard && storyboard.closingLoop;
    const closingLoopOn = Boolean(cl && typeof cl === "object" && cl.enabled === true);
    for (const sc of scenes) {
      const v = (sc && sc.visual) || {};
      const narr = String((sc && sc.narration) || "");
      if (sc.showOutroStrip === true || v.showOutroStrip === true || v.template === "outro" || v.repoUrl || promoRe.test(narr)) {
        promoSceneIds.push(String(sc.id || "unnamed"));
      }
    }
    if (closingLoopOn || promoSceneIds.length > 0) {
      return {
        ok: false,
        enforced: true,
        code: "SLOP_SHORT_PROMO_OUTRO_BLOCKED",
        blockedTypes: ["promo-outro"],
        blockedSceneIds: promoSceneIds,
        error: `Slop Day Short gate rejected: 9:16 Shorts must not include a GitHub/subscribe/brand outro (closingLoop.enabled=${closingLoopOn}, promo scene(s): [${promoSceneIds.join(", ")}]). End on the payoff and loop back into scene 1.`,
      };
    }
  }
  const allowed = new Set(SLOP_ALLOWED_VISUAL_TYPES);
  const blockedTypes = [];
  const blockedSceneIds = [];
  for (const sc of scenes) {
    const vType = String((sc && sc.visual && sc.visual.type) || "").trim() || "unknown";
    if (!allowed.has(vType)) {
      if (!blockedTypes.includes(vType)) blockedTypes.push(vType);
      blockedSceneIds.push(String(sc.id || "unnamed"));
    }
  }
  if (blockedSceneIds.length > 0) {
    return {
      ok: false,
      enforced: true,
      code: "SLOP_NON_GPU_VISUAL_BLOCKED",
      blockedTypes,
      blockedSceneIds,
      error: `Slop Day public quality gate rejected: scene(s) [${blockedSceneIds.join(", ")}] use blocked legacy/static visual type(s) [${blockedTypes.join(", ")}]. Public Slop Day uploads require Local GPU (local-video), articulated 2D paper/StageKit (motion-html), or GPU video renders.`,
    };
  }
  return { ok: true, enforced: true, blockedTypes: [], blockedSceneIds: [] };
}

function isYouTubeVideoUrl(raw) {
  return YOUTUBE_VIDEO_URL_RE.test(String(raw || "").trim());
}

function isYouTubePlaylistUrl(raw) {
  return YOUTUBE_PLAYLIST_URL_RE.test(String(raw || "").trim());
}

function normalizeCompanionShortEntries(entries = []) {
  const out = [];
  for (const item of Array.isArray(entries) ? entries : []) {
    if (!item) continue;
    if (typeof item === "string") {
      const url = item.trim();
      if (isYouTubeVideoUrl(url)) out.push({ label: "Related Short", url });
      continue;
    }
    if (typeof item === "object") {
      const url = String(item.url || item.href || "").trim();
      const title = String(item.title || item.label || item.name || "").trim();
      if (isYouTubeVideoUrl(url)) {
        out.push({ label: title ? `Related Short: ${title.slice(0, 56)}` : "Related Short", url });
      }
    }
  }
  return out.slice(0, 3);
}

function stripTrailingHashtagCluster(text = "") {
  let out = String(text || "").trim();
  while (out) {
    const next = out.replace(/(?:\s+#[a-zA-Z0-9_]+)+\s*$/, "").trim();
    if (next === out) break;
    out = next;
  }
  return out;
}

function extractHashtagKeys(text = "") {
  const keys = new Set();
  const re = /#[a-zA-Z0-9_]+/g;
  let m;
  while ((m = re.exec(String(text || ""))) !== null) {
    keys.add(m[0].toLowerCase());
  }
  return keys;
}

function buildVideoDescription({ meta = {}, storyboard = {}, chaptersTxt = "", defaultLinks = [] } = {}) {
  const rawBase = String(meta.description || meta.topic || storyboard.title || "").trim();
  // Strip any trailing hashtag cluster from base so hashtags appear cleanly ONCE at the footer
  const base = stripTrailingHashtagCluster(rawBase);
  const inlineTagKeys = extractHashtagKeys(base);
  const isShort = isShortFormat(meta, storyboard);
  const maxFooterTags = isShort ? 4 : 3;
  const pickFooterHashtags = () => {
    const built = buildOptimizedHashtags({ meta, storyboard });
    const deduped = [];
    const seen = new Set(inlineTagKeys);
    for (const tag of built) {
      const k = String(tag || "").toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      deduped.push(tag);
      if (deduped.length >= Math.max(0, maxFooterTags - inlineTagKeys.size)) break;
    }
    return deduped;
  };
  const cleanChapters = String(chaptersTxt || "").trim();
  const parts = [];
  if (base) parts.push(base);

  // Shorts use clean, distraction-free descriptions (no outbound dev link walls or chapter lists),
  // with an optional single internal YouTube bridge link back to its companion long-form Hub video.
  if (isShort && meta.includeOutboundLinks !== true) {
    const relatedUrl = String(meta.relatedVideoUrl || "").trim();
    if (isYouTubeVideoUrl(relatedUrl)) {
      const label = String(meta.relatedVideoLabel || "Full deep dive").trim() || "Full deep dive";
      parts.push("", `${label}: ${relatedUrl}`);
    }
    const hashtags = pickFooterHashtags();
    if (hashtags.length) {
      parts.push("", hashtags.join(" "));
    }
    return parts.join("\n").trim().slice(0, 4900);
  }

  const candidates = [];
  if (meta.repoUrl && /^https?:\/\//i.test(String(meta.repoUrl).trim())) {
    candidates.push({ label: "Project Repository", url: String(meta.repoUrl).trim() });
  }
  if (meta.blogUrl && /^https?:\/\//i.test(String(meta.blogUrl).trim())) {
    candidates.push({ label: "Full Companion Article", url: String(meta.blogUrl).trim() });
  }
  if (meta.relatedVideoUrl && /^https?:\/\//i.test(String(meta.relatedVideoUrl).trim())) {
    candidates.push({ label: "Watch Next", url: String(meta.relatedVideoUrl).trim() });
  }
  if (meta.playlistUrl && isYouTubePlaylistUrl(meta.playlistUrl)) {
    const pTitle = String(meta.playlistTitle || "").trim();
    candidates.push({
      label: pTitle ? `Full Series Playlist (${pTitle})` : "Full Series Playlist",
      url: String(meta.playlistUrl).trim(),
    });
  }
  candidates.push(...normalizeCompanionShortEntries(meta.companionShortUrls));
  candidates.push(...normalizeLinkEntries(meta.links));
  candidates.push(...normalizeLinkEntries(defaultLinks));

  const seen = new Set();
  const uniqueLinks = [];
  for (const link of candidates) {
    const key = link.url.replace(/\/+$/, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueLinks.push(link);
  }

  // Place primary GitHub/Blog/Related links above the fold right after the hook
  if (uniqueLinks.length) {
    parts.push("", "Links & Resources:");
    for (const link of uniqueLinks) {
      parts.push(`- ${link.label}: ${link.url}`);
    }
  }

  if (cleanChapters) {
    parts.push("", "Chapters:", cleanChapters);
  }

  if (meta.agenticDisclosure !== false && !/100%\s*agentic/i.test(base)) {
    parts.push("", AGENTIC_DISCLOSURE_LINE);
  }

  const hashtags = pickFooterHashtags();
  if (hashtags.length) {
    parts.push("", hashtags.join(" "));
  }

  return parts.join("\n").trim().slice(0, 4900);
}

function createYouTubePublisher({ oauthPath = DEFAULT_OAUTH_PATH, discoveryPaths, fetchFn = globalThis.fetch, channelGuard = undefined } = {}) {
  const resolvedDiscoveryPaths =
    discoveryPaths !== undefined ? discoveryPaths : oauthPath === DEFAULT_OAUTH_PATH ? DEFAULT_DISCOVERY_PATHS : [];
  let lazyGuard = channelGuard;
  function getChannelGuard() {
    if (lazyGuard !== undefined) return lazyGuard;
    if (oauthPath === DEFAULT_OAUTH_PATH) {
      lazyGuard = createYouTubeChannelGuard();
      return lazyGuard;
    }
    return null;
  }

  let activeFlow = null;

  function closeActiveFlow() {
    if (!activeFlow) return;
    if (activeFlow.timer) {
      clearTimeout(activeFlow.timer);
      activeFlow.timer = null;
    }
    if (activeFlow.server) {
      try {
        activeFlow.server.close();
      } catch {}
      activeFlow.server = null;
    }
    activeFlow = null;
  }

  function resolveAccount(accountId = "", store = readOAuthStore(oauthPath)) {
    const accounts = store.accounts || {};
    const requested = accountId ? sanitizeAccountId(accountId, "") : "";
    if (requested && accounts[requested]) {
      return { id: requested, account: accounts[requested], store };
    }
    if (requested && !accounts[requested]) {
      return { id: requested, account: null, store };
    }
    if (store.defaultAccountId && accounts[store.defaultAccountId]) {
      return { id: store.defaultAccountId, account: accounts[store.defaultAccountId], store };
    }
    const connectedEntry = Object.entries(accounts).find(([, acc]) => Boolean(acc && acc.refreshToken));
    if (connectedEntry) {
      return { id: connectedEntry[0], account: connectedEntry[1], store };
    }
    const firstKey = Object.keys(accounts)[0] || "";
    return {
      id: firstKey,
      account: firstKey ? accounts[firstKey] : null,
      store,
    };
  }

  function listAccounts(store = readOAuthStore(oauthPath)) {
    const defaultAccountId = store.defaultAccountId || "";
    const accounts = Object.values(store.accounts || {}).map((acc) => ({
      id: acc.id,
      label: acc.label || acc.channelTitle || acc.email || acc.id,
      email: acc.email || "",
      channelId: acc.channelId || null,
      channelTitle: acc.channelTitle || null,
      connected: Boolean(acc.refreshToken && acc.clientId && acc.clientSecret),
      updatedAt: acc.updatedAt || null,
      isDefault: acc.id === defaultAccountId,
    }));
    return { defaultAccountId, accounts };
  }

  function resolveClientCredentials({ clientId, clientSecret, accountId } = {}) {
    const manualCid = String(clientId || "").trim();
    const manualCsec = String(clientSecret || "").trim();
    const store = readOAuthStore(oauthPath);
    const { account: targetAccount } = resolveAccount(accountId, store);

    if (manualCid && manualCsec) {
      return {
        clientId: manualCid,
        clientSecret: manualCsec,
        source: "manual",
        recommendedRedirectUri: (targetAccount && targetAccount.redirectUri) || "http://127.0.0.1:48731/oauth2callback",
      };
    }

    if (targetAccount && targetAccount.clientId && targetAccount.clientSecret) {
      return {
        clientId: String(targetAccount.clientId).trim(),
        clientSecret: String(targetAccount.clientSecret).trim(),
        source: "saved",
        recommendedRedirectUri: targetAccount.redirectUri || "http://127.0.0.1:48731/oauth2callback",
      };
    }

    const anySaved = Object.values(store.accounts || {}).find((acc) => acc && acc.clientId && acc.clientSecret);
    if (anySaved) {
      return {
        clientId: String(anySaved.clientId).trim(),
        clientSecret: String(anySaved.clientSecret).trim(),
        source: "saved",
        recommendedRedirectUri: anySaved.redirectUri || "http://127.0.0.1:48731/oauth2callback",
      };
    }

    const envCid = String(process.env.YOUTUBE_CLIENT_ID || "").trim();
    const envCsec = String(process.env.YOUTUBE_CLIENT_SECRET || "").trim();
    if (envCid && envCsec) {
      return {
        clientId: envCid,
        clientSecret: envCsec,
        source: "env",
        recommendedRedirectUri: "http://127.0.0.1:48731/oauth2callback",
      };
    }

    const discovered = discoverLocalGoogleClient(resolvedDiscoveryPaths);
    if (discovered) {
      return {
        clientId: discovered.clientId,
        clientSecret: discovered.clientSecret,
        source: discovered.source,
        recommendedRedirectUri: discovered.recommendedRedirectUri,
      };
    }

    return null;
  }

  function getStatus(accountId = "") {
    const store = readOAuthStore(oauthPath);
    const { id: resolvedId, account: cfg } = resolveAccount(accountId, store);
    const creds = resolveClientCredentials({ accountId: resolvedId });
    const { defaultAccountId, accounts } = listAccounts(store);
    const pendingAuth = activeFlow
      ? {
          active: true,
          authUrl: activeFlow.authUrl,
          redirectUri: activeFlow.redirectUri,
          listenerActive: Boolean(activeFlow.listenerActive),
          expiresAt: activeFlow.expiresAt,
          accountId: activeFlow.accountId || null,
          label: activeFlow.label || null,
          email: activeFlow.email || null,
        }
      : null;

    return {
      connected: Boolean(cfg && cfg.refreshToken && cfg.clientId && cfg.clientSecret),
      hasClientCredentials: Boolean(creds && creds.clientId && creds.clientSecret),
      discoveredSource: creds ? creds.source : null,
      recommendedRedirectUri: creds ? creds.recommendedRedirectUri : "http://127.0.0.1:48731/oauth2callback",
      accountId: resolvedId || null,
      accountLabel: (cfg && (cfg.label || cfg.channelTitle || cfg.email)) || null,
      accountEmail: (cfg && cfg.email) || null,
      channelId: (cfg && cfg.channelId) || null,
      channelTitle: (cfg && cfg.channelTitle) || null,
      scope: (cfg && cfg.scope) || null,
      hasAnalyticsScope:
        cfg && typeof cfg.scope === "string" && cfg.scope.length > 0
          ? cfg.scope.includes("yt-analytics.readonly")
          : null,
      updatedAt: (cfg && cfg.updatedAt) || null,
      defaultAccountId: defaultAccountId || null,
      accounts,
      oauthPath,
      pendingAuth,
    };
  }

  function setDefaultAccount({ accountId, label = "", email = "" } = {}) {
    const cleanId = sanitizeAccountId(accountId || (email ? String(email).split("@")[0] : ""), "");
    if (!cleanId) {
      throw Object.assign(new Error("accountId or email is required"), { statusCode: 400 });
    }
    const store = readOAuthStore(oauthPath);
    const existing = store.accounts[cleanId];
    if (!existing) {
      if (!email && !label) {
        throw Object.assign(new Error(`YouTube account '${cleanId}' not found`), { statusCode: 404 });
      }
      store.accounts[cleanId] = {
        id: cleanId,
        label: String(label || email || cleanId).trim(),
        email: String(email || "").trim(),
        updatedAt: new Date().toISOString(),
      };
    } else {
      store.accounts[cleanId] = {
        ...existing,
        label: String(label || existing.label || existing.channelTitle || existing.email || cleanId).trim(),
        email: String(email || existing.email || "").trim(),
        updatedAt: new Date().toISOString(),
      };
    }
    store.defaultAccountId = cleanId;
    writeOAuthStore(store, oauthPath);
    return getStatus(cleanId);
  }

  function removeAccount(accountId) {
    const cleanId = sanitizeAccountId(accountId, "");
    if (!cleanId) {
      throw Object.assign(new Error("accountId is required"), { statusCode: 400 });
    }
    const store = readOAuthStore(oauthPath);
    if (!store.accounts[cleanId]) {
      throw Object.assign(new Error(`YouTube account '${cleanId}' not found`), { statusCode: 404 });
    }
    delete store.accounts[cleanId];
    if (store.defaultAccountId === cleanId) {
      const connectedKey = Object.keys(store.accounts).find((k) => Boolean(store.accounts[k] && store.accounts[k].refreshToken));
      store.defaultAccountId = connectedKey || Object.keys(store.accounts)[0] || "";
    }
    writeOAuthStore(store, oauthPath);
    return getStatus();
  }

  async function refreshAccessToken(cfg, accountId = "") {
    if (!cfg || !cfg.clientId || !cfg.clientSecret || !cfg.refreshToken) {
      const targetLabel = (cfg && (cfg.email || cfg.label || cfg.id)) || accountId || "default";
      throw Object.assign(
        new Error(
          `YouTube OAuth not authorized for account '${targetLabel}'. Run 'clusterctl video youtube-connect${accountId ? ` --account ${accountId}` : ""}' or authorize in Video Studio.`
        ),
        { statusCode: 400 }
      );
    }
    const body = new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
      grant_type: "refresh_token",
    });
    const res = await fetchFn("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw Object.assign(new Error(`YouTube OAuth token refresh failed: ${data.error_description || data.error || res.status}`), {
        statusCode: 401,
      });
    }
    const store = readOAuthStore(oauthPath);
    const resolvedId = sanitizeAccountId(accountId || cfg.id || store.defaultAccountId || "primary", "primary");
    store.accounts[resolvedId] = {
      ...(store.accounts[resolvedId] || cfg),
      id: resolvedId,
      accessToken: data.access_token,
      expiryDate: Date.now() + (Number(data.expires_in) || 3600) * 1000,
      updatedAt: new Date().toISOString(),
    };
    writeOAuthStore(store, oauthPath);
    return data.access_token;
  }

  async function exchangeAuthCode({
    code,
    clientId,
    clientSecret,
    redirectUri,
    accountId = "",
    label = "",
    email = "",
    setDefault = true,
  }) {
    const cleanCode = String(code || "").trim();
    if (!cleanCode) {
      throw Object.assign(new Error("Authorization code is required"), { statusCode: 400 });
    }
    const tokenRes = await fetchFn("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: cleanCode,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }).toString(),
      signal: AbortSignal.timeout(15000),
    });
    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData.access_token) {
      throw Object.assign(new Error(tokenData.error_description || tokenData.error || "Token exchange failed"), {
        statusCode: tokenRes.status || 400,
      });
    }

    // Fetch channel info
    let channelId = null;
    let channelTitle = null;
    try {
      const chRes = await fetchFn("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
        signal: AbortSignal.timeout(15000),
      });
      const chData = await chRes.json();
      const item = Array.isArray(chData.items) && chData.items[0];
      if (item) {
        channelId = item.id;
        channelTitle = item.snippet && item.snippet.title;
      }
    } catch {}

    const store = readOAuthStore(oauthPath);
    const derivedId = sanitizeAccountId(
      accountId || (email ? String(email).split("@")[0] : "") || store.defaultAccountId || "primary",
      "primary"
    );
    const existing = store.accounts[derivedId] || {};
    const savedAccount = {
      ...existing,
      id: derivedId,
      label: String(label || existing.label || channelTitle || email || existing.email || derivedId).trim(),
      email: String(email || existing.email || "").trim(),
      clientId,
      clientSecret,
      refreshToken: tokenData.refresh_token || existing.refreshToken || "",
      accessToken: tokenData.access_token,
      scope: String(tokenData.scope || existing.scope || "").trim(),
      expiryDate: Date.now() + (Number(tokenData.expires_in) || 3600) * 1000,
      channelId,
      channelTitle,
      redirectUri,
      updatedAt: new Date().toISOString(),
    };
    store.accounts[derivedId] = savedAccount;
    if (setDefault !== false || !store.defaultAccountId) {
      store.defaultAccountId = derivedId;
    }
    writeOAuthStore(store, oauthPath);
    closeActiveFlow();

    return {
      ok: true,
      connected: Boolean(savedAccount.refreshToken && savedAccount.clientId && savedAccount.clientSecret),
      accountId: derivedId,
      label: savedAccount.label,
      email: savedAccount.email || null,
      channelId,
      channelTitle,
      defaultAccountId: store.defaultAccountId,
      updatedAt: savedAccount.updatedAt,
    };
  }

  async function startOAuthConnect({
    accountId = "",
    label = "",
    email = "",
    loginHint = "",
    setDefault = true,
    clientId,
    clientSecret,
    redirectUri,
    redirectHost,
    redirectPort,
    redirectPath,
    timeoutMs = 900000,
  } = {}) {
    const store = readOAuthStore(oauthPath);
    const targetAccountId = sanitizeAccountId(
      accountId || (email ? String(email).split("@")[0] : "") || store.defaultAccountId || "primary",
      "primary"
    );
    const existingAcc = store.accounts[targetAccountId] || {};
    const targetEmail = String(email || loginHint || existingAcc.email || "").trim();
    const targetLabel = String(label || existingAcc.label || targetEmail || targetAccountId).trim();

    const creds = resolveClientCredentials({ clientId, clientSecret, accountId: targetAccountId });
    if (!creds || !creds.clientId || !creds.clientSecret) {
      throw Object.assign(new Error("clientId and clientSecret are required for YouTube OAuth connect"), { statusCode: 400 });
    }

    let finalRedirectUri = String(redirectUri || "").trim();
    if (!finalRedirectUri) {
      if (redirectHost || redirectPort || redirectPath) {
        const host = String(redirectHost || "127.0.0.1").trim();
        const portNum = Number(redirectPort) || 48731;
        const pth = String(redirectPath || "/oauth2callback").startsWith("/")
          ? String(redirectPath || "/oauth2callback")
          : `/${redirectPath}`;
        finalRedirectUri = `http://${host}:${portNum}${pth}`;
      } else {
        finalRedirectUri = creds.recommendedRedirectUri;
      }
    }

    const parsedRedirect = new URL(finalRedirectUri);
    const listenPort = parsedRedirect.port !== "" ? Number(parsedRedirect.port) : 80;
    const callbackPath = parsedRedirect.pathname || "/oauth2callback";
    const state = crypto.randomBytes(12).toString("hex");

    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrl.searchParams.set("client_id", creds.clientId);
    authUrl.searchParams.set("redirect_uri", finalRedirectUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", YOUTUBE_SCOPES.join(" "));
    authUrl.searchParams.set("access_type", "offline");
    authUrl.searchParams.set("prompt", "select_account consent");
    if (targetEmail) {
      authUrl.searchParams.set("login_hint", targetEmail);
    }
    authUrl.searchParams.set("state", state);

    closeActiveFlow();

    let resolveCallback;
    let rejectCallback;
    const waitForCallback = new Promise((resolve, reject) => {
      resolveCallback = resolve;
      rejectCallback = reject;
    });

    const server = http.createServer(async (req, res) => {
      try {
        const u = new URL(req.url || "/", finalRedirectUri);
        if (u.pathname !== callbackPath) {
          res.writeHead(404);
          return res.end("Not found");
        }
        if (u.searchParams.get("state") !== state) {
          res.writeHead(400);
          res.end("Invalid OAuth state");
          return;
        }
        const code = u.searchParams.get("code");
        if (!code) {
          const err = u.searchParams.get("error") || "access_denied";
          res.writeHead(400, { "Content-Type": "text/html" });
          res.end(`<h2>YouTube OAuth Error: ${err}</h2>`);
          closeActiveFlow();
          return rejectCallback(new Error(`YouTube OAuth failed: ${err}`));
        }

        const saved = await exchangeAuthCode({
          code,
          clientId: creds.clientId,
          clientSecret: creds.clientSecret,
          redirectUri: finalRedirectUri,
          accountId: targetAccountId,
          label: targetLabel,
          email: targetEmail,
          setDefault: setDefault !== false,
        });

        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<h2>YouTube connected to Pocket Cloud Video Studio! You can close this tab.</h2>");
        resolveCallback(saved);
      } catch (err) {
        closeActiveFlow();
        try {
          res.writeHead(500);
          res.end("Token exchange failed");
        } catch {}
        rejectCallback(err);
      }
    });

    const listenerActive = await new Promise((resolveListen) => {
      const onError = () => {
        try {
          server.close();
        } catch {}
        resolveListen(false);
      };
      server.once("error", onError);
      server.listen(listenPort, () => {
        server.removeListener("error", onError);
        resolveListen(true);
      });
    });

    const timer = setTimeout(() => {
      closeActiveFlow();
      rejectCallback(new Error(`YouTube OAuth timed out after ${Math.round(timeoutMs / 60000)} minutes`));
    }, timeoutMs);
    timer.unref();

    activeFlow = {
      state,
      authUrl: authUrl.toString(),
      redirectUri: finalRedirectUri,
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
      source: creds.source,
      accountId: targetAccountId,
      label: targetLabel,
      email: targetEmail,
      setDefault: setDefault !== false,
      listenerActive,
      expiresAt: new Date(Date.now() + timeoutMs).toISOString(),
      server: listenerActive ? server : null,
      timer,
    };

    return {
      authUrl: authUrl.toString(),
      redirectUri: finalRedirectUri,
      source: creds.source,
      accountId: targetAccountId,
      label: targetLabel,
      email: targetEmail || null,
      setDefault: setDefault !== false,
      listenerActive,
      waitForCallback,
    };
  }

  async function completeManualOAuth({ codeOrUrl, redirectUri, accountId, label, email, setDefault } = {}) {
    const raw = String(codeOrUrl || "").trim();
    if (!raw) {
      throw Object.assign(new Error("Callback URL or authorization code is required"), { statusCode: 400 });
    }

    let code = raw;
    let urlState = "";
    if (/^https?:\/\//i.test(raw) || raw.includes("code=")) {
      const parsed = raw.startsWith("http") ? new URL(raw) : new URL(`http://localhost/callback?${raw.replace(/^\?/, "")}`);
      code = String(parsed.searchParams.get("code") || "").trim();
      urlState = String(parsed.searchParams.get("state") || "").trim();
      const errParam = parsed.searchParams.get("error");
      if (errParam) {
        throw Object.assign(new Error(`YouTube OAuth failed: ${errParam}`), { statusCode: 400 });
      }
    }

    if (!code) {
      throw Object.assign(new Error("No authorization code found in callback input"), { statusCode: 400 });
    }

    if (urlState && activeFlow && activeFlow.state && urlState !== activeFlow.state) {
      throw Object.assign(new Error("Invalid OAuth state in callback URL"), { statusCode: 400 });
    }

    const flowAccountId = activeFlow && activeFlow.accountId;
    const creds = activeFlow
      ? { clientId: activeFlow.clientId, clientSecret: activeFlow.clientSecret, recommendedRedirectUri: activeFlow.redirectUri }
      : resolveClientCredentials({ accountId: accountId || flowAccountId });

    if (!creds || !creds.clientId || !creds.clientSecret) {
      throw Object.assign(new Error("No OAuth client credentials available to complete exchange"), { statusCode: 400 });
    }

    const finalRedirectUri = String(redirectUri || (activeFlow && activeFlow.redirectUri) || creds.recommendedRedirectUri).trim();
    return exchangeAuthCode({
      code,
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
      redirectUri: finalRedirectUri,
      accountId: accountId || (activeFlow && activeFlow.accountId) || "",
      label: label || (activeFlow && activeFlow.label) || "",
      email: email || (activeFlow && activeFlow.email) || "",
      setDefault: setDefault !== undefined ? setDefault : activeFlow ? activeFlow.setDefault : true,
    });
  }

  async function uploadVideoThumbnail({ videoId, buildDir = "", accessToken }) {
    if (!buildDir) return { attempted: false, updated: false, warning: null };
    const thumbPath = path.join(buildDir, "thumbnail.png");
    if (!fs.existsSync(thumbPath)) return { attempted: false, updated: false, warning: null };
    try {
      const thumbRes = await fetchFn(
        `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "image/png",
          },
          body: fs.readFileSync(thumbPath),
          signal: AbortSignal.timeout(30000),
        }
      );
      if (!thumbRes.ok) {
        let detail = "";
        if (typeof thumbRes.text === "function") {
          detail = (await thumbRes.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 220);
        }
        return {
          attempted: true,
          updated: false,
          warning: `Thumbnail upload returned HTTP ${thumbRes.status}${detail ? `: ${detail}` : ""}`,
        };
      }
      return { attempted: true, updated: true, warning: null };
    } catch (err) {
      return {
        attempted: true,
        updated: false,
        warning: `Thumbnail upload skipped: ${err.message}`,
      };
    }
  }

  async function sendWithSyntheticFallback({ url, method, headers, bodyObj, warnings, timeoutMs = 30000 }) {
    let res = await fetchFn(url, {
      method,
      headers,
      body: JSON.stringify(bodyObj),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok && bodyObj && bodyObj.status && bodyObj.status.containsSyntheticMedia !== undefined && res.status === 400) {
      const errTxt = typeof res.text === "function" ? await res.text().catch(() => "") : "";
      if (/containsSyntheticMedia/i.test(errTxt)) {
        const fallbackBody = {
          ...bodyObj,
          status: { ...bodyObj.status },
        };
        delete fallbackBody.status.containsSyntheticMedia;
        if (Array.isArray(warnings)) {
          warnings.push("YouTube API rejected status.containsSyntheticMedia; retried without field");
        }
        res = await fetchFn(url, {
          method,
          headers,
          body: JSON.stringify(fallbackBody),
          signal: AbortSignal.timeout(timeoutMs),
        });
        return { res, cachedErrText: "" };
      }
      return { res, cachedErrText: errTxt };
    }
    return { res, cachedErrText: "" };
  }

  function normalizePublishAt(raw) {
    if (raw === undefined || raw === null || String(raw).trim() === "") return "";
    const parsed = Date.parse(String(raw).trim());
    if (!Number.isFinite(parsed)) {
      throw Object.assign(new Error(`Invalid publishAt timestamp '${String(raw).trim()}' (expected ISO-8601 UTC string)`), {
        statusCode: 400,
      });
    }
    const minFutureMs = Date.now() + 5 * 60 * 1000;
    if (parsed < minFutureMs) {
      throw Object.assign(
        new Error(`publishAt must be at least 5 minutes in the future (got ${new Date(parsed).toISOString()})`),
        { statusCode: 400 }
      );
    }
    return new Date(parsed).toISOString();
  }

  async function publishDraft({
    buildDir,
    meta = {},
    storyboard = {},
    privacyStatus = "unlisted",
    allowPublic = false,
    allowLegacy2d = false,
    publishAt = "",
    defaultLinks = [],
    accountId = "",
    projectId = "",
    replaceOriginal = false,
    confirmSpamGuardOverride = "",
  } = {}) {
    const normalizedPublishAt = normalizePublishAt(publishAt);
    const cleanPrivacy = normalizedPublishAt
      ? "private"
      : ["private", "unlisted", "public"].includes(privacyStatus)
        ? privacyStatus
        : "unlisted";
    if (normalizedPublishAt && !allowPublic) {
      throw Object.assign(
        new Error("Refusing scheduled public YouTube upload ('publishAt') without allowPublic: true."),
        { statusCode: 400 }
      );
    }
    if (cleanPrivacy === "public" && !allowPublic) {
      throw Object.assign(new Error("Refusing direct 'public' YouTube upload without allowPublic: true; use 'unlisted' or 'private' draft."), {
        statusCode: 400,
      });
    }
    const resolvedForGate = resolveAccount(accountId, readOAuthStore(oauthPath));
    const activeGuard = getChannelGuard();
    if (activeGuard && typeof activeGuard.checkPublishAllowed === "function") {
      const guardRes = activeGuard.checkPublishAllowed({
        accountId: resolvedForGate.id || accountId,
        projectId: projectId || (meta && meta.id) || "",
        privacyStatus: cleanPrivacy,
        publishAt: normalizedPublishAt,
        replaceOriginal: Boolean(replaceOriginal),
        buildDir,
        meta,
        storyboard,
        confirmSpamGuardOverride,
      });
      if (!guardRes.ok) {
        throw Object.assign(new Error(guardRes.error), {
          statusCode: guardRes.statusCode || 409,
          code: guardRes.code,
          details: guardRes,
        });
      }
    }
    const slopGate = validateSlopChannelVisualGate({
      storyboard,
      meta,
      accountId: resolvedForGate.id || accountId,
      privacyStatus: cleanPrivacy,
      publishAt: normalizedPublishAt,
      allowLegacy2d: Boolean(allowLegacy2d),
    });
    if (!slopGate.ok) {
      throw Object.assign(new Error(slopGate.error), { statusCode: 400, code: slopGate.code, details: slopGate });
    }

    const videoPath = path.join(buildDir, "video.mp4");
    if (!fs.existsSync(videoPath)) {
      throw Object.assign(new Error(`Compiled video not found in ${buildDir}`), { statusCode: 404 });
    }

    const store = readOAuthStore(oauthPath);
    const { id: resolvedAccountId, account: cfg } = resolveAccount(accountId, store);
    if (accountId && !cfg) {
      throw Object.assign(new Error(`YouTube account '${sanitizeAccountId(accountId)}' not found`), { statusCode: 404 });
    }
    const accessToken = await refreshAccessToken(cfg, resolvedAccountId);

    const chaptersTxt = fs.existsSync(path.join(buildDir, "chapters.txt"))
      ? fs.readFileSync(path.join(buildDir, "chapters.txt"), "utf8")
      : "";

    const warnings = [];
    const snippet = {
      title: String(meta.title || storyboard.title || "Pocket Cloud Video").slice(0, 100),
      description: buildVideoDescription({ meta, storyboard, chaptersTxt, defaultLinks }),
      tags: buildVideoTags(meta),
      categoryId: String(meta.categoryId || "28"),
      defaultLanguage: String(meta.defaultLanguage || "en"),
      defaultAudioLanguage: String(meta.defaultAudioLanguage || "en"),
    };
    const status = {
      privacyStatus: cleanPrivacy,
      selfDeclaredMadeForKids: false,
      ...(normalizedPublishAt ? { publishAt: normalizedPublishAt } : {}),
      ...(meta.containsSyntheticMedia !== false && meta.agenticDisclosure !== false ? { containsSyntheticMedia: true } : {}),
    };

    const videoBytes = fs.readFileSync(videoPath);

    // 1. Initiate resumable upload session
    const initAttempt = await sendWithSyntheticFallback({
      url: "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(videoBytes.length),
        "X-Upload-Content-Type": "video/mp4",
      },
      bodyObj: { snippet, status },
      warnings,
    });
    const initRes = initAttempt.res;
    if (!initRes.ok) {
      const errTxt = initAttempt.cachedErrText || (await initRes.text().catch(() => ""));
      throw Object.assign(new Error(`YouTube resumable upload init failed (${initRes.status}): ${errTxt.slice(0, 300)}`), {
        statusCode: initRes.status,
      });
    }
    const uploadUrl = initRes.headers.get("location");
    if (!uploadUrl) {
      throw Object.assign(new Error("YouTube did not return a resumable upload Location header"), { statusCode: 502 });
    }

    // 2. Upload MP4 payload
    const putRes = await fetchFn(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Length": String(videoBytes.length),
        "Content-Type": "video/mp4",
      },
      body: videoBytes,
      signal: AbortSignal.timeout(600000),
    });
    const uploaded = await putRes.json().catch(() => ({}));
    if (!putRes.ok || !uploaded.id) {
      throw Object.assign(new Error(`YouTube video upload failed (${putRes.status}): ${JSON.stringify(uploaded).slice(0, 300)}`), {
        statusCode: putRes.status || 502,
      });
    }

    const videoId = uploaded.id;

    // 3. Optional thumbnail upload
    const thumbResult = await uploadVideoThumbnail({ videoId, buildDir, accessToken });
    if (thumbResult.warning) warnings.push(thumbResult.warning);

    // 4. Optional SRT captions upload
    const srtPath = path.join(buildDir, "captions.srt");
    if (fs.existsSync(srtPath) && fs.statSync(srtPath).size > 0) {
      try {
        const boundary = `pc_cap_${crypto.randomBytes(6).toString("hex")}`;
        const metaPart = JSON.stringify({ snippet: { videoId, language: "en", name: "English", isDraft: false } });
        const srtContent = fs.readFileSync(srtPath, "utf8");
        const multipartBody = [
          `--${boundary}`,
          `Content-Type: application/json; charset=UTF-8`,
          ``,
          metaPart,
          `--${boundary}`,
          `Content-Type: application/x-subrip`,
          ``,
          srtContent,
          `--${boundary}--`,
          ``,
        ].join("\r\n");

        const capRes = await fetchFn(
          "https://www.googleapis.com/upload/youtube/v3/captions?uploadType=multipart&part=snippet",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": `multipart/related; boundary=${boundary}`,
            },
            body: multipartBody,
            signal: AbortSignal.timeout(30000),
          }
        );
        if (!capRes.ok) {
          warnings.push(`Captions upload returned HTTP ${capRes.status}`);
        }
      } catch (err) {
        warnings.push(`Captions upload skipped: ${err.message}`);
      }
    }

    const uploadedAtIso = new Date().toISOString();
    if (activeGuard && typeof activeGuard.recordUpload === "function") {
      try {
        activeGuard.recordUpload({
          accountId: resolvedAccountId || accountId,
          projectId: projectId || (meta && meta.id) || "",
          videoId,
          privacyStatus: cleanPrivacy,
          publishAt: normalizedPublishAt,
          title: snippet.title,
          format: String((meta && meta.format) || (storyboard && storyboard.format) || ""),
          buildDir,
          meta,
          storyboard,
          uploadedAt: uploadedAtIso,
        });
      } catch {}
    }

    return {
      ok: true,
      videoId,
      accountId: resolvedAccountId || null,
      accountLabel: (cfg && (cfg.label || cfg.channelTitle || cfg.email)) || null,
      channelId: (cfg && cfg.channelId) || null,
      channelTitle: (cfg && cfg.channelTitle) || null,
      privacyStatus: cleanPrivacy,
      ...(normalizedPublishAt ? { publishAt: normalizedPublishAt, scheduled: true } : { scheduled: false }),
      url: `https://youtu.be/${videoId}`,
      studioUrl: `https://studio.youtube.com/video/${videoId}/edit`,
      warnings,
      uploadedAt: uploadedAtIso,
    };
  }

  async function updateVideoMetadata({
    videoId,
    buildDir = "",
    meta = {},
    storyboard = {},
    privacyStatus,
    allowPublic = false,
    publishAt = "",
    defaultLinks = [],
    accountId = "",
    uploadThumbnail = true,
    projectId = "",
    confirmSpamGuardOverride = "",
  } = {}) {
    const cleanVideoId = String(videoId || "").trim();
    if (!cleanVideoId) {
      throw Object.assign(new Error("videoId is required to update YouTube metadata"), { statusCode: 400 });
    }

    const store = readOAuthStore(oauthPath);
    const { id: resolvedAccountId, account: cfg } = resolveAccount(accountId, store);
    if (accountId && !cfg) {
      throw Object.assign(new Error(`YouTube account '${sanitizeAccountId(accountId)}' not found`), { statusCode: 404 });
    }
    const accessToken = await refreshAccessToken(cfg, resolvedAccountId);

    const getRes = await fetchFn(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet,status&id=${encodeURIComponent(cleanVideoId)}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15000),
      }
    );
    const getData = await getRes.json().catch(() => ({}));
    const existingItem = Array.isArray(getData.items) && getData.items[0];
    if (!getRes.ok || !existingItem) {
      throw Object.assign(new Error(`YouTube video '${cleanVideoId}' lookup failed (${getRes.status})`), {
        statusCode: getRes.status || 404,
      });
    }

    const existingSnippet = existingItem.snippet || {};
    const existingStatus = existingItem.status || {};
    const normalizedPublishAt = normalizePublishAt(publishAt);
    const targetPrivacy = normalizedPublishAt
      ? "private"
      : privacyStatus
        ? String(privacyStatus).trim()
        : String(existingStatus.privacyStatus || "unlisted");
    if (!["private", "unlisted", "public"].includes(targetPrivacy)) {
      throw Object.assign(new Error(`Invalid privacyStatus '${targetPrivacy}'`), { statusCode: 400 });
    }
    if (normalizedPublishAt && !allowPublic) {
      throw Object.assign(
        new Error("Refusing to schedule YouTube video with 'publishAt' without allowPublic: true."),
        { statusCode: 400 }
      );
    }
    if (privacyStatus === "public" && existingStatus.privacyStatus !== "public" && !allowPublic) {
      throw Object.assign(new Error("Refusing to change YouTube video privacy to 'public' without allowPublic: true."), {
        statusCode: 400,
      });
    }
    const activeGuard = getChannelGuard();
    if (activeGuard && typeof activeGuard.checkMetadataUpdateAllowed === "function") {
      const guardRes = activeGuard.checkMetadataUpdateAllowed({
        accountId: resolvedAccountId || accountId,
        videoId: cleanVideoId,
        existingPrivacy: String(existingStatus.privacyStatus || ""),
        targetPrivacy,
        publishAt: normalizedPublishAt,
        confirmSpamGuardOverride,
      });
      if (!guardRes.ok) {
        throw Object.assign(new Error(guardRes.error), {
          statusCode: guardRes.statusCode || 409,
          code: guardRes.code,
          details: guardRes,
        });
      }
    }
    if (privacyStatus === "public" || normalizedPublishAt) {
      const slopGate = validateSlopChannelVisualGate({
        storyboard,
        meta,
        accountId: resolvedAccountId || accountId,
        privacyStatus: targetPrivacy,
        publishAt: normalizedPublishAt,
      });
      if (!slopGate.ok) {
        throw Object.assign(new Error(slopGate.error), { statusCode: 400, code: slopGate.code, details: slopGate });
      }
    }

    const chaptersTxt =
      buildDir && fs.existsSync(path.join(buildDir, "chapters.txt"))
        ? fs.readFileSync(path.join(buildDir, "chapters.txt"), "utf8")
        : "";

    const title = String(meta.title || storyboard.title || existingSnippet.title || "Pocket Cloud Video").slice(0, 100);
    const description = buildVideoDescription({ meta, storyboard, chaptersTxt, defaultLinks });
    const tags = buildVideoTags(meta, existingSnippet.tags || ["PocketCloud", "SelfHosted", "Homelab"]);
    const categoryId = String(meta.categoryId || existingSnippet.categoryId || "28");

    const warnings = [];
    const snippetPayload = {
      title,
      description,
      tags,
      categoryId,
      defaultLanguage: String(meta.defaultLanguage || existingSnippet.defaultLanguage || "en"),
      defaultAudioLanguage: String(meta.defaultAudioLanguage || existingSnippet.defaultAudioLanguage || "en"),
    };
    const statusPayload = {
      privacyStatus: targetPrivacy,
      selfDeclaredMadeForKids: Boolean(existingStatus.selfDeclaredMadeForKids),
      ...(normalizedPublishAt ? { publishAt: normalizedPublishAt } : {}),
      ...(meta.containsSyntheticMedia !== false && meta.agenticDisclosure !== false ? { containsSyntheticMedia: true } : {}),
    };

    const putAttempt = await sendWithSyntheticFallback({
      url: "https://www.googleapis.com/youtube/v3/videos?part=snippet,status",
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      bodyObj: {
        id: cleanVideoId,
        snippet: snippetPayload,
        status: statusPayload,
      },
      warnings,
      timeoutMs: 20000,
    });
    const putRes = putAttempt.res;

    const updated = await putRes.json().catch(() => ({}));
    if (!putRes.ok || !updated.id) {
      throw Object.assign(new Error(`YouTube video metadata update failed (${putRes.status}): ${JSON.stringify(updated).slice(0, 300)}`), {
        statusCode: putRes.status || 502,
      });
    }

    let thumbnailUpdated = false;
    if (uploadThumbnail !== false && buildDir) {
      const thumbRes = await uploadVideoThumbnail({ videoId: cleanVideoId, buildDir, accessToken });
      thumbnailUpdated = Boolean(thumbRes.updated);
      if (thumbRes.warning) warnings.push(thumbRes.warning);
    }

    const updatedAtIso = new Date().toISOString();
    if (activeGuard && typeof activeGuard.recordMetadataUpdate === "function") {
      try {
        activeGuard.recordMetadataUpdate({
          accountId: resolvedAccountId || accountId,
          videoId: updated.id,
          projectId: projectId || (meta && meta.id) || "",
          previousPrivacy: String(existingStatus.privacyStatus || ""),
          privacyStatus: targetPrivacy,
          updatedAt: updatedAtIso,
        });
      } catch {}
    }

    return {
      ok: true,
      videoId: updated.id,
      accountId: resolvedAccountId || null,
      accountLabel: (cfg && (cfg.label || cfg.channelTitle || cfg.email)) || null,
      channelId: (cfg && cfg.channelId) || null,
      channelTitle: (cfg && cfg.channelTitle) || null,
      title,
      description,
      privacyStatus: targetPrivacy,
      ...(normalizedPublishAt ? { publishAt: normalizedPublishAt, scheduled: true } : {}),
      thumbnailUpdated,
      warnings,
      url: `https://youtu.be/${updated.id}`,
      studioUrl: `https://studio.youtube.com/video/${updated.id}/edit`,
      updatedAt: updatedAtIso,
    };
  }

  async function fetchVideoStats(videoIds = [], accountId = "") {
    const ids = Array.from(
      new Set(
        (Array.isArray(videoIds) ? videoIds : [videoIds])
          .map((id) => String(id || "").trim())
          .filter(Boolean)
      )
    ).slice(0, 50);
    if (!ids.length) return {};

    try {
      const store = readOAuthStore(oauthPath);
      const { id: resolvedAccountId, account: cfg } = resolveAccount(accountId, store);
      if (!cfg || !cfg.refreshToken) return {};
      const accessToken = await refreshAccessToken(cfg, resolvedAccountId);
      const res = await fetchFn(
        `https://www.googleapis.com/youtube/v3/videos?part=statistics,status&id=${encodeURIComponent(ids.join(","))}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(15000),
        }
      );
      if (!res.ok) return {};
      const data = await res.json().catch(() => ({}));
      const out = {};
      for (const item of Array.isArray(data.items) ? data.items : []) {
        const s = (item && item.statistics) || {};
        const st = (item && item.status) || {};
        if (!item || !item.id) continue;
        out[item.id] = {
          views: String(s.viewCount || "0"),
          likes: String(s.likeCount || "0"),
          comments: String(s.commentCount || "0"),
          privacyStatus: st.privacyStatus || null,
          publishAt: st.publishAt || null,
        };
      }
      return out;
    } catch {
      return {};
    }
  }

  async function fetchChannelStats(accountId = "") {
    try {
      const store = readOAuthStore(oauthPath);
      const { id: resolvedAccountId, account: cfg } = resolveAccount(accountId, store);
      if (!cfg || !cfg.refreshToken) {
        return { ok: false, error: "YouTube account not connected" };
      }
      const accessToken = await refreshAccessToken(cfg, resolvedAccountId);
      const res = await fetchFn(
        "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true",
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(15000),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          statusCode: res.status,
          error: (data && data.error && data.error.message) || `channels.list HTTP ${res.status}`,
        };
      }
      const ch = Array.isArray(data.items) && data.items[0];
      if (!ch) return { ok: false, error: "Channel not found" };
      const sn = ch.snippet || {};
      const st = ch.statistics || {};
      return {
        ok: true,
        accountId: resolvedAccountId,
        channelId: ch.id || null,
        channelTitle: sn.title || cfg.channelTitle || cfg.label || "",
        subscribers: Number(st.subscriberCount || 0) || 0,
        views: Number(st.viewCount || 0) || 0,
        videoCount: Number(st.videoCount || 0) || 0,
      };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  async function deleteVideo({ videoId, accountId = "" } = {}) {
    const cleanVideoId = String(videoId || "").trim();
    if (!cleanVideoId) {
      throw Object.assign(new Error("videoId is required to delete a YouTube video"), { statusCode: 400 });
    }
    const store = readOAuthStore(oauthPath);
    const { id: resolvedAccountId, account: cfg } = resolveAccount(accountId, store);
    if (accountId && !cfg) {
      throw Object.assign(new Error(`YouTube account '${sanitizeAccountId(accountId)}' not found`), { statusCode: 404 });
    }
    const accessToken = await refreshAccessToken(cfg, resolvedAccountId);
    const res = await fetchFn(
      `https://www.googleapis.com/youtube/v3/videos?id=${encodeURIComponent(cleanVideoId)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15000),
      }
    );
    if (res.status === 204 || res.status === 200) {
      return {
        ok: true,
        deleted: true,
        videoId: cleanVideoId,
        accountId: resolvedAccountId || null,
      };
    }
    if (res.status === 404) {
      return {
        ok: true,
        deleted: false,
        alreadyGone: true,
        videoId: cleanVideoId,
        accountId: resolvedAccountId || null,
      };
    }
    let detail = "";
    try {
      detail = (await res.text()).replace(/\s+/g, " ").trim().slice(0, 260);
    } catch {}
    throw Object.assign(new Error(`YouTube delete failed for '${cleanVideoId}' (${res.status}): ${detail || "unknown error"}`), {
      statusCode: res.status || 502,
    });
  }

  async function getAccessToken(accountId = "") {
    const store = readOAuthStore(oauthPath);
    const { id: resolvedAccountId, account: cfg } = resolveAccount(accountId, store);
    if (!cfg || !cfg.refreshToken) {
      throw Object.assign(new Error("YouTube account not connected for API access"), { statusCode: 401 });
    }
    return await refreshAccessToken(cfg, resolvedAccountId);
  }

  function parseAnalyticsRows(data) {
    const headers = ((data && data.columnHeaders) || []).map((h) => h.name);
    return ((data && data.rows) || []).map((arr) => {
      const obj = {};
      for (let i = 0; i < headers.length; i++) obj[headers[i]] = arr[i];
      return obj;
    });
  }

  async function fetchChannelAnalytics({ accountId = "", startDate = "", endDate = "" } = {}) {
    const enableUrl = "https://console.developers.google.com/apis/api/youtubeanalytics.googleapis.com/overview?project=764742927885";
    try {
      const store = readOAuthStore(oauthPath);
      const { id: resolvedAccountId, account: cfg } = resolveAccount(accountId, store);
      if (!cfg || !cfg.refreshToken) {
        return { ok: false, needsReconnect: true, enableUrl, error: "YouTube account not connected", rows: [] };
      }
      const accessToken = await refreshAccessToken(cfg, resolvedAccountId);
      const now = new Date();
      const end = endDate || new Date(now.getTime() + 86400000).toISOString().slice(0, 10);
      const start = startDate || new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10);
      const metrics = "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,likes,comments,shares";
      const qs = new URLSearchParams({
        ids: "channel==MINE",
        startDate: start,
        endDate: end,
        metrics,
        dimensions: "video",
        sort: "-views",
        maxResults: "50",
      });
      const res = await fetchFn(`https://youtubeanalytics.googleapis.com/v2/reports?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = (data && data.error && data.error.message) || `Analytics HTTP ${res.status}`;
        return {
          ok: false,
          statusCode: res.status,
          needsEnable: /not been used|disabled/i.test(msg),
          needsReconnect: res.status === 401 || /insufficient|scope/i.test(msg),
          enableUrl,
          error: msg,
          rows: [],
        };
      }
      const rows = parseAnalyticsRows(data);
      const byVideoId = {};
      for (const r of rows) {
        if (r.video) byVideoId[r.video] = r;
      }

      const dailyQs = new URLSearchParams({
        ids: "channel==MINE",
        startDate: start,
        endDate: end,
        metrics,
        dimensions: "day",
        sort: "day",
      });
      const trafficQs = new URLSearchParams({
        ids: "channel==MINE",
        startDate: start,
        endDate: end,
        metrics: "views,estimatedMinutesWatched",
        dimensions: "insightTrafficSourceType",
        sort: "-views",
      });
      const [dailySettled, trafficSettled] = await Promise.allSettled([
        fetchFn(`https://youtubeanalytics.googleapis.com/v2/reports?${dailyQs.toString()}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(15000),
        }).then(async (r) => (r.ok ? parseAnalyticsRows(await r.json().catch(() => ({}))) : [])),
        fetchFn(`https://youtubeanalytics.googleapis.com/v2/reports?${trafficQs.toString()}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(15000),
        }).then(async (r) => (r.ok ? parseAnalyticsRows(await r.json().catch(() => ({}))) : [])),
      ]);
      const dailyRows = dailySettled.status === "fulfilled" && Array.isArray(dailySettled.value) ? dailySettled.value : [];
      const trafficSources = trafficSettled.status === "fulfilled" && Array.isArray(trafficSettled.value) ? trafficSettled.value : [];

      const rollupSource = dailyRows.length ? dailyRows : rows;
      let views = 0;
      let estimatedMinutesWatched = 0;
      let subscribersGained = 0;
      let subscribersLost = 0;
      let likes = 0;
      let comments = 0;
      let shares = 0;
      for (const r of rollupSource) {
        views += Number(r.views || 0) || 0;
        estimatedMinutesWatched += Number(r.estimatedMinutesWatched || 0) || 0;
        subscribersGained += Number(r.subscribersGained || 0) || 0;
        subscribersLost += Number(r.subscribersLost || 0) || 0;
        likes += Number(r.likes || 0) || 0;
        comments += Number(r.comments || 0) || 0;
        shares += Number(r.shares || 0) || 0;
      }
      const channelTotals = {
        views,
        estimatedMinutesWatched: Number(estimatedMinutesWatched.toFixed(2)),
        subscribersGained,
        subscribersLost,
        netSubscribers: subscribersGained - subscribersLost,
        likes,
        comments,
        shares,
      };

      return {
        ok: true,
        accountId: resolvedAccountId,
        startDate: start,
        endDate: end,
        rows,
        byVideoId,
        dailyRows,
        trafficSources,
        channelTotals,
      };
    } catch (err) {
      return { ok: false, enableUrl, error: err.message, rows: [] };
    }
  }

  async function fetchVideoRetention({ videoId, accountId = "", startDate = "", endDate = "" } = {}) {
    const cleanVid = String(videoId || "").trim();
    if (!cleanVid) return { ok: false, error: "videoId is required", points: [] };
    const enableUrl = "https://console.developers.google.com/apis/api/youtubeanalytics.googleapis.com/overview?project=764742927885";
    try {
      const store = readOAuthStore(oauthPath);
      const { id: resolvedAccountId, account: cfg } = resolveAccount(accountId, store);
      if (!cfg || !cfg.refreshToken) {
        return { ok: false, needsReconnect: true, enableUrl, error: "YouTube account not connected", points: [] };
      }
      const accessToken = await refreshAccessToken(cfg, resolvedAccountId);
      const now = new Date();
      const end = endDate || new Date(now.getTime() + 86400000).toISOString().slice(0, 10);
      const start = startDate || new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10);
      const qs = new URLSearchParams({
        ids: "channel==MINE",
        startDate: start,
        endDate: end,
        metrics: "audienceWatchRatio,relativeRetentionPerformance",
        dimensions: "elapsedVideoTimeRatio",
        filters: `video==${cleanVid}`,
        sort: "elapsedVideoTimeRatio",
      });
      const res = await fetchFn(`https://youtubeanalytics.googleapis.com/v2/reports?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = (data && data.error && data.error.message) || `Analytics HTTP ${res.status}`;
        return {
          ok: false,
          statusCode: res.status,
          needsEnable: /not been used|disabled/i.test(msg),
          needsReconnect: res.status === 401 || /insufficient|scope/i.test(msg),
          enableUrl,
          error: msg,
          points: [],
        };
      }
      const points = parseAnalyticsRows(data).map((r) => ({
        elapsedVideoTimeRatio: r.elapsedVideoTimeRatio,
        audienceWatchRatio: r.audienceWatchRatio,
        relativeRetentionPerformance: r.relativeRetentionPerformance,
      }));
      return {
        ok: true,
        accountId: resolvedAccountId,
        videoId: cleanVid,
        startDate: start,
        endDate: end,
        points,
      };
    } catch (err) {
      return { ok: false, enableUrl, error: err.message, points: [] };
    }
  }

  async function likeVideo({ videoId, accountId = "" } = {}) {
    const cleanVid = String(videoId || "").trim();
    if (!cleanVid) return { ok: false, error: "videoId is required" };
    try {
      const accessToken = await getAccessToken(accountId);
      const res = await fetchFn(
        `https://www.googleapis.com/youtube/v3/videos/rate?id=${encodeURIComponent(cleanVid)}&rating=like`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(15000),
        }
      );
      if (res.status === 204 || res.status === 200) {
        return { ok: true, videoId: cleanVid, liked: true };
      }
      const detail = (await res.text().catch(() => "")).slice(0, 260);
      return { ok: false, statusCode: res.status, error: detail || `like HTTP ${res.status}` };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async function postComment({ videoId, text, accountId = "" } = {}) {
    const cleanVid = String(videoId || "").trim();
    const cleanText = String(text || "").trim();
    if (!cleanVid || !cleanText) return { ok: false, error: "videoId and text are required" };
    try {
      const accessToken = await getAccessToken(accountId);
      const res = await fetchFn("https://www.googleapis.com/youtube/v3/commentThreads?part=snippet", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: JSON.stringify({
          snippet: {
            videoId: cleanVid,
            topLevelComment: { snippet: { textOriginal: cleanText } },
          },
        }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = (data && data.error && data.error.message) || `comment HTTP ${res.status}`;
        return { ok: false, statusCode: res.status, error: msg };
      }
      return { ok: true, videoId: cleanVid, commentId: data.id || null };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async function replyToComment({ parentId, text, accountId = "" } = {}) {
    const cleanParent = String(parentId || "").trim();
    const cleanText = String(text || "").trim();
    if (!cleanParent || !cleanText) return { ok: false, error: "parentId and text are required" };
    try {
      const accessToken = await getAccessToken(accountId);
      const res = await fetchFn("https://www.googleapis.com/youtube/v3/comments?part=snippet", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: JSON.stringify({
          snippet: { parentId: cleanParent, textOriginal: cleanText },
        }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = (data && data.error && data.error.message) || `reply HTTP ${res.status}`;
        return { ok: false, statusCode: res.status, error: msg };
      }
      return { ok: true, parentId: cleanParent, commentId: data.id || null };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async function listVideoComments({ videoId, accountId = "", maxResults = 25 } = {}) {
    const cleanVid = String(videoId || "").trim();
    if (!cleanVid) return { ok: false, error: "videoId is required", items: [] };
    try {
      const accessToken = await getAccessToken(accountId);
      const lim = Math.max(1, Math.min(100, Number(maxResults) || 25));
      const res = await fetchFn(
        `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet,replies&videoId=${encodeURIComponent(cleanVid)}&maxResults=${lim}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(15000),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = (data && data.error && data.error.message) || `list comments HTTP ${res.status}`;
        return { ok: false, statusCode: res.status, error: msg, items: [] };
      }
      return { ok: true, items: Array.isArray(data.items) ? data.items : [] };
    } catch (err) {
      return { ok: false, error: err.message, items: [] };
    }
  }

  async function uploadChannelBanner({ imagePath, accountId = "" } = {}) {
    if (!imagePath || !fs.existsSync(imagePath)) {
      return { ok: false, error: `Banner image not found: ${imagePath}` };
    }
    try {
      const accessToken = await getAccessToken(accountId);
      const imgBuf = fs.readFileSync(imagePath);
      const ext = path.extname(imagePath).toLowerCase();
      const mime = ext === ".png" ? "image/png" : "image/jpeg";

      const upRes = await fetchFn("https://www.googleapis.com/upload/youtube/v3/channelBanners/insert?uploadType=media", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": mime,
          "Content-Length": String(imgBuf.length),
        },
        body: imgBuf,
        signal: AbortSignal.timeout(45000),
      });
      const upData = await upRes.json().catch(() => ({}));
      if (!upRes.ok || !upData.url) {
        return { ok: false, statusCode: upRes.status, error: (upData.error && upData.error.message) || `banner insert HTTP ${upRes.status}` };
      }

      const chRes = await fetchFn("https://www.googleapis.com/youtube/v3/channels?part=brandingSettings,snippet&mine=true", {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15000),
      });
      const chData = await chRes.json().catch(() => ({}));
      const ch = chData && Array.isArray(chData.items) && chData.items[0];
      if (!ch) return { ok: false, error: "Channel not found for brandingSettings update" };

      const curChannel = (ch.brandingSettings && ch.brandingSettings.channel) || {};
      const putRes = await fetchFn("https://www.googleapis.com/youtube/v3/channels?part=brandingSettings", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: JSON.stringify({
          id: ch.id,
          brandingSettings: {
            channel: curChannel,
            image: { bannerExternalUrl: upData.url },
          },
        }),
        signal: AbortSignal.timeout(20000),
      });
      const putData = await putRes.json().catch(() => ({}));
      if (!putRes.ok) {
        return { ok: false, statusCode: putRes.status, error: (putData.error && putData.error.message) || `channels.update banner HTTP ${putRes.status}` };
      }
      return {
        ok: true,
        channelId: ch.id,
        bannerExternalUrl: (putData.brandingSettings && putData.brandingSettings.image && putData.brandingSettings.image.bannerExternalUrl) || upData.url,
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async function ensurePlaylist({
    title,
    description = "",
    privacyStatus = "public",
    accountId = "",
  } = {}) {
    const cleanTitle = String(title || "").trim();
    if (!cleanTitle) {
      throw Object.assign(new Error("Playlist title is required"), { statusCode: 400 });
    }
    const targetPrivacy = ["public", "unlisted", "private"].includes(privacyStatus) ? privacyStatus : "public";
    const accessToken = await getAccessToken(accountId);
    const listRes = await fetchFn(
      "https://www.googleapis.com/youtube/v3/playlists?part=snippet,status&mine=true&maxResults=50",
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15000),
      }
    );
    const listData = await listRes.json().catch(() => ({}));
    if (!listRes.ok) {
      throw Object.assign(
        new Error(`YouTube playlists.list failed (${listRes.status}): ${JSON.stringify(listData).slice(0, 240)}`),
        { statusCode: listRes.status || 502 }
      );
    }
    const match = (Array.isArray(listData.items) ? listData.items : []).find(
      (pl) => String((pl && pl.snippet && pl.snippet.title) || "").trim().toLowerCase() === cleanTitle.toLowerCase()
    );
    if (match && match.id) {
      return {
        ok: true,
        created: false,
        playlistId: match.id,
        title: (match.snippet && match.snippet.title) || cleanTitle,
        url: `https://www.youtube.com/playlist?list=${match.id}`,
      };
    }
    const createRes = await fetchFn("https://www.googleapis.com/youtube/v3/playlists?part=snippet,status", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        snippet: {
          title: cleanTitle.slice(0, 150),
          description: String(description || "").slice(0, 4900),
        },
        status: { privacyStatus: targetPrivacy },
      }),
      signal: AbortSignal.timeout(20000),
    });
    const created = await createRes.json().catch(() => ({}));
    if (!createRes.ok || !created.id) {
      throw Object.assign(
        new Error(`YouTube playlists.insert failed (${createRes.status}): ${JSON.stringify(created).slice(0, 240)}`),
        { statusCode: createRes.status || 502 }
      );
    }
    return {
      ok: true,
      created: true,
      playlistId: created.id,
      title: (created.snippet && created.snippet.title) || cleanTitle,
      url: `https://www.youtube.com/playlist?list=${created.id}`,
    };
  }

  async function addVideoToPlaylist({ playlistId, videoId, accountId = "" } = {}) {
    const cleanPlaylistId = String(playlistId || "").trim();
    const cleanVideoId = String(videoId || "").trim();
    if (!cleanPlaylistId || !cleanVideoId) {
      throw Object.assign(new Error("playlistId and videoId are required"), { statusCode: 400 });
    }
    const accessToken = await getAccessToken(accountId);
    const checkUrl =
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet` +
      `&playlistId=${encodeURIComponent(cleanPlaylistId)}&videoId=${encodeURIComponent(cleanVideoId)}&maxResults=1`;
    const checkRes = await fetchFn(checkUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15000),
    });
    const checkData = await checkRes.json().catch(() => ({}));
    if (checkRes.ok && Array.isArray(checkData.items) && checkData.items.length > 0) {
      return { ok: true, duplicate: true, playlistId: cleanPlaylistId, videoId: cleanVideoId };
    }
    const insRes = await fetchFn("https://www.googleapis.com/youtube/v3/playlistItems?part=snippet", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        snippet: {
          playlistId: cleanPlaylistId,
          resourceId: { kind: "youtube#video", videoId: cleanVideoId },
        },
      }),
      signal: AbortSignal.timeout(20000),
    });
    const insData = await insRes.json().catch(() => ({}));
    if (!insRes.ok) {
      throw Object.assign(
        new Error(`YouTube playlistItems.insert failed (${insRes.status}): ${JSON.stringify(insData).slice(0, 240)}`),
        { statusCode: insRes.status || 502 }
      );
    }
    return {
      ok: true,
      duplicate: false,
      playlistId: cleanPlaylistId,
      videoId: cleanVideoId,
      itemId: insData.id || null,
    };
  }

  return {
    oauthPath,
    getStatus,
    listAccounts,
    resolveAccount,
    setDefaultAccount,
    removeAccount,
    startOAuthConnect,
    completeManualOAuth,
    closeActiveFlow,
    getAccessToken,
    publishDraft,
    updateVideoMetadata,
    deleteVideo,
    ensurePlaylist,
    addVideoToPlaylist,
    fetchVideoStats,
    fetchChannelStats,
    fetchChannelAnalytics,
    fetchVideoRetention,
    likeVideo,
    postComment,
    replyToComment,
    listVideoComments,
    uploadChannelBanner,
  };
}

async function linkCompanionProjects({
  store,
  youtube = null,
  longProjectId,
  shortProjectIds = [],
  playlistTitle = "Weird Nature Deep Dives & Shorts",
  playlistDescription = "10-minute weird nature deep dives paired with quick vertical Shorts.",
  accountId = "",
  defaultLinks = [],
} = {}) {
  const cleanLongId = String(longProjectId || "").trim();
  if (!cleanLongId) {
    throw Object.assign(new Error("longProjectId is required"), { statusCode: 400 });
  }
  const longProj = store && typeof store.getProject === "function" ? store.getProject(cleanLongId) : null;
  if (!longProj) {
    throw Object.assign(new Error(`Long-form hub project '${cleanLongId}' not found`), { statusCode: 404 });
  }

  const candidateShortIds = new Set(
    [
      ...(Array.isArray(shortProjectIds) ? shortProjectIds : []),
      ...(Array.isArray(longProj.companionShortIds) ? longProj.companionShortIds : []),
    ]
      .map((s) => String(s || "").trim())
      .filter((s) => s && s !== cleanLongId)
  );

  // Include any project in store already referencing this hubProjectId
  if (store && typeof store.listProjects === "function") {
    for (const summary of store.listProjects() || []) {
      if (!summary || !summary.id || summary.id === cleanLongId) continue;
      const full = store.getProject(summary.id) || summary;
      if (full && full.hubProjectId === cleanLongId) {
        candidateShortIds.add(summary.id);
      }
    }
  }

  const validShorts = [];
  for (const sid of candidateShortIds) {
    const sp = store.getProject(sid);
    if (sp) validShorts.push(sp);
  }
  const uniqueShortIds = validShorts.map((sp) => sp.id);
  const longVideoId = longProj.youtube && longProj.youtube.videoId ? String(longProj.youtube.videoId).trim() : "";
  const longUrl = longVideoId ? `https://youtu.be/${longVideoId}` : "";

  const companionShortUrls = validShorts
    .filter((sp) => sp.youtube && sp.youtube.videoId)
    .map((sp) => ({
      id: sp.id,
      title: String(sp.title || sp.id).trim(),
      videoId: String(sp.youtube.videoId).trim(),
      url: `https://youtu.be/${String(sp.youtube.videoId).trim()}`,
    }));

  // 1. Persist bidirectional local links even before YouTube publish
  const longMetaPatch = {
    companionShortIds: uniqueShortIds,
    companionShortUrls: companionShortUrls.map((s) => ({ title: s.title, url: s.url })),
    ...(playlistTitle ? { playlistTitle } : {}),
  };
  const existingRelated = String(longProj.relatedVideoUrl || "").trim();
  if ((!existingRelated || isYouTubeVideoUrl(existingRelated)) && companionShortUrls.length > 0 && !existingRelated) {
    longMetaPatch.relatedVideoUrl = companionShortUrls[0].url;
  }
  if (typeof store.updateMeta === "function") {
    store.updateMeta(cleanLongId, longMetaPatch);
  }

  for (const sp of validShorts) {
    const shortPatch = { hubProjectId: cleanLongId };
    if (longVideoId) {
      shortPatch.relatedVideoUrl = longUrl;
      shortPatch.relatedVideoLabel = "Full 10-min deep dive";
      shortPatch.studioRelatedVideoPending = true;
      shortPatch.studioRelatedVideoTarget = {
        videoId: longVideoId,
        title: String(longProj.title || cleanLongId).trim(),
        url: longUrl,
      };
    }
    if (typeof store.updateMeta === "function") {
      store.updateMeta(sp.id, shortPatch);
    }
  }

  // 2. Sync live YouTube playlist & descriptions when YouTube is connected
  const warnings = [];
  let playlist = null;
  const updatedDescriptions = [];
  const hasAnyLiveVideo = Boolean(longVideoId || companionShortUrls.length > 0);
  const ytStatus = youtube && typeof youtube.getStatus === "function" ? youtube.getStatus(accountId) : null;
  const ytConnected = Boolean(youtube && ytStatus && ytStatus.connected);
  const resolvedAccountId = accountId || (longProj.youtube && longProj.youtube.accountId) || (ytStatus && ytStatus.defaultAccountId) || "";

  if (ytConnected && hasAnyLiveVideo) {
    if (typeof youtube.ensurePlaylist === "function") {
      try {
        playlist = await youtube.ensurePlaylist({
          title: playlistTitle,
          description: playlistDescription,
          privacyStatus: "public",
          accountId: resolvedAccountId,
        });
        if (typeof store.updateMeta === "function") {
          store.updateMeta(cleanLongId, {
            playlistId: playlist.playlistId,
            playlistUrl: playlist.url,
            playlistTitle: playlist.title,
          });
          for (const sp of validShorts) {
            store.updateMeta(sp.id, { playlistUrl: playlist.url, playlistTitle: playlist.title });
          }
        }
        if (typeof youtube.addVideoToPlaylist === "function") {
          const allVideoIds = [longVideoId, ...companionShortUrls.map((s) => s.videoId)].filter(Boolean);
          for (const vid of allVideoIds) {
            try {
              await youtube.addVideoToPlaylist({
                playlistId: playlist.playlistId,
                videoId: vid,
                accountId: resolvedAccountId,
              });
            } catch (err) {
              warnings.push(`playlist add ${vid}: ${err && err.message ? err.message : String(err)}`);
            }
          }
        }
      } catch (err) {
        warnings.push(`playlist sync failed: ${err && err.message ? err.message : String(err)}`);
      }
    }

    if (typeof youtube.updateVideoMetadata === "function") {
      // Update each already-published Short description to bridge back to the 10-min Hub
      if (longVideoId) {
        for (const sp of validShorts) {
          const sVid = sp.youtube && sp.youtube.videoId ? String(sp.youtube.videoId).trim() : "";
          if (!sVid) continue;
          const freshShort = store.getProject(sp.id) || sp;
          try {
            await youtube.updateVideoMetadata({
              videoId: sVid,
              buildDir: freshShort.latestBuild ? freshShort.latestBuild.dir : "",
              meta: freshShort,
              storyboard: freshShort.storyboard || {},
              defaultLinks,
              accountId: (freshShort.youtube && freshShort.youtube.accountId) || resolvedAccountId,
              uploadThumbnail: false,
            });
            updatedDescriptions.push({ projectId: sp.id, videoId: sVid, direction: "short-to-hub" });
          } catch (err) {
            warnings.push(`short desc update ${sp.id}: ${err && err.message ? err.message : String(err)}`);
          }
        }
      }

      // Update long-form Hub description to include playlist + companion Shorts links
      if (longVideoId) {
        const freshLong = store.getProject(cleanLongId) || longProj;
        try {
          await youtube.updateVideoMetadata({
            videoId: longVideoId,
            buildDir: freshLong.latestBuild ? freshLong.latestBuild.dir : "",
            meta: freshLong,
            storyboard: freshLong.storyboard || {},
            defaultLinks,
            accountId: (freshLong.youtube && freshLong.youtube.accountId) || resolvedAccountId,
            uploadThumbnail: false,
          });
          updatedDescriptions.push({ projectId: cleanLongId, videoId: longVideoId, direction: "hub-to-shorts" });
        } catch (err) {
          warnings.push(`hub desc update ${cleanLongId}: ${err && err.message ? err.message : String(err)}`);
        }
      }
    }
  }

  const studioChecklist = validShorts
    .filter((sp) => sp.youtube && sp.youtube.videoId && longVideoId)
    .map((sp) => {
      const sVid = String(sp.youtube.videoId).trim();
      return {
        shortProjectId: sp.id,
        shortVideoId: sVid,
        shortTitle: String(sp.title || sp.id).trim(),
        studioEditUrl: `https://studio.youtube.com/video/${sVid}/edit`,
        targetLongVideoId: longVideoId,
        targetLongTitle: String(longProj.title || cleanLongId).trim(),
        note: "Open Studio edit page -> 'Related video' -> select the 10-min Hub video (not exposed by YouTube Data API v3).",
      };
    });

  return {
    ok: true,
    longProjectId: cleanLongId,
    longVideoId: longVideoId || null,
    linkedShorts: uniqueShortIds,
    companionShortUrls,
    playlist,
    updatedDescriptions,
    studioChecklist,
    warnings,
  };
}

module.exports = {
  YOUTUBE_SCOPES,
  DEFAULT_OAUTH_PATH,
  AGENTIC_DISCLOSURE_LINE,
  SLOP_ALLOWED_VISUAL_TYPES,
  validateSlopChannelVisualGate,
  sanitizeAccountId,
  normalizeOAuthStore,
  discoverLocalGoogleClient,
  normalizeLinkEntries,
  isYouTubeVideoUrl,
  isYouTubePlaylistUrl,
  buildVideoTags,
  buildVideoDescription,
  linkCompanionProjects,
  createYouTubePublisher,
};
