"use strict";

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const DEFAULT_OAUTH_PATH = path.join(os.homedir(), ".cluster", "youtube-upload-oauth.json");
const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.force-ssl",
  "https://www.googleapis.com/auth/youtube.readonly",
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

function readOAuthConfig(oauthPath = DEFAULT_OAUTH_PATH) {
  try {
    if (!fs.existsSync(oauthPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(oauthPath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeOAuthConfig(data, oauthPath = DEFAULT_OAUTH_PATH) {
  fs.mkdirSync(path.dirname(oauthPath), { recursive: true });
  fs.writeFileSync(oauthPath, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  try {
    fs.chmodSync(oauthPath, 0o600);
  } catch {}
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

function buildVideoDescription({ meta = {}, storyboard = {}, chaptersTxt = "", defaultLinks = [] } = {}) {
  const base = String(meta.description || meta.topic || storyboard.title || "").trim();
  const cleanChapters = String(chaptersTxt || "").trim();
  const parts = [];
  if (base) parts.push(base);
  if (cleanChapters) {
    parts.push("", "Chapters:", cleanChapters);
  }

  const candidates = [];
  if (meta.blogUrl && /^https?:\/\//i.test(String(meta.blogUrl).trim())) {
    candidates.push({ label: "Full Companion Article", url: String(meta.blogUrl).trim() });
  }
  if (meta.repoUrl && /^https?:\/\//i.test(String(meta.repoUrl).trim())) {
    candidates.push({ label: "Project Repository", url: String(meta.repoUrl).trim() });
  }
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

  if (uniqueLinks.length) {
    parts.push("", "Links & Resources:");
    for (const link of uniqueLinks) {
      parts.push(`- ${link.label}: ${link.url}`);
    }
  }

  return parts.join("\n").trim().slice(0, 4900);
}

function createYouTubePublisher({ oauthPath = DEFAULT_OAUTH_PATH, discoveryPaths, fetchFn = globalThis.fetch } = {}) {
  const resolvedDiscoveryPaths =
    discoveryPaths !== undefined ? discoveryPaths : oauthPath === DEFAULT_OAUTH_PATH ? DEFAULT_DISCOVERY_PATHS : [];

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

  function resolveClientCredentials({ clientId, clientSecret } = {}) {
    const manualCid = String(clientId || "").trim();
    const manualCsec = String(clientSecret || "").trim();
    const existing = readOAuthConfig(oauthPath) || {};
    if (manualCid && manualCsec) {
      return {
        clientId: manualCid,
        clientSecret: manualCsec,
        source: "manual",
        recommendedRedirectUri: existing.redirectUri || "http://127.0.0.1:48731/oauth2callback",
      };
    }

    if (existing.clientId && existing.clientSecret) {
      return {
        clientId: String(existing.clientId).trim(),
        clientSecret: String(existing.clientSecret).trim(),
        source: "saved",
        recommendedRedirectUri: existing.redirectUri || "http://127.0.0.1:48731/oauth2callback",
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

  function getStatus() {
    const cfg = readOAuthConfig(oauthPath);
    const creds = resolveClientCredentials();
    const pendingAuth = activeFlow
      ? {
          active: true,
          authUrl: activeFlow.authUrl,
          redirectUri: activeFlow.redirectUri,
          listenerActive: Boolean(activeFlow.listenerActive),
          expiresAt: activeFlow.expiresAt,
        }
      : null;

    return {
      connected: Boolean(cfg && cfg.refreshToken && cfg.clientId && cfg.clientSecret),
      hasClientCredentials: Boolean(creds && creds.clientId && creds.clientSecret),
      discoveredSource: creds ? creds.source : null,
      recommendedRedirectUri: creds ? creds.recommendedRedirectUri : "http://127.0.0.1:48731/oauth2callback",
      channelId: (cfg && cfg.channelId) || null,
      channelTitle: (cfg && cfg.channelTitle) || null,
      updatedAt: (cfg && cfg.updatedAt) || null,
      oauthPath,
      pendingAuth,
    };
  }

  async function refreshAccessToken(cfg) {
    if (!cfg || !cfg.clientId || !cfg.clientSecret || !cfg.refreshToken) {
      throw Object.assign(new Error("YouTube OAuth not configured. Run 'clusterctl video youtube-connect' or connect in Video Studio."), {
        statusCode: 400,
      });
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
    const nextCfg = {
      ...cfg,
      accessToken: data.access_token,
      expiryDate: Date.now() + (Number(data.expires_in) || 3600) * 1000,
      updatedAt: new Date().toISOString(),
    };
    writeOAuthConfig(nextCfg, oauthPath);
    return data.access_token;
  }

  async function exchangeAuthCode({ code, clientId, clientSecret, redirectUri }) {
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

    const existing = readOAuthConfig(oauthPath) || {};
    const saved = {
      clientId,
      clientSecret,
      refreshToken: tokenData.refresh_token || existing.refreshToken || "",
      accessToken: tokenData.access_token,
      expiryDate: Date.now() + (Number(tokenData.expires_in) || 3600) * 1000,
      channelId,
      channelTitle,
      redirectUri,
      updatedAt: new Date().toISOString(),
    };
    writeOAuthConfig(saved, oauthPath);
    closeActiveFlow();

    return {
      ok: true,
      connected: Boolean(saved.refreshToken && saved.clientId && saved.clientSecret),
      channelId,
      channelTitle,
      updatedAt: saved.updatedAt,
    };
  }

  async function startOAuthConnect({
    clientId,
    clientSecret,
    redirectUri,
    redirectHost,
    redirectPort,
    redirectPath,
    timeoutMs = 900000,
  } = {}) {
    const creds = resolveClientCredentials({ clientId, clientSecret });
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
    authUrl.searchParams.set("prompt", "consent");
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
      listenerActive,
      expiresAt: new Date(Date.now() + timeoutMs).toISOString(),
      server: listenerActive ? server : null,
      timer,
    };

    return {
      authUrl: authUrl.toString(),
      redirectUri: finalRedirectUri,
      source: creds.source,
      listenerActive,
      waitForCallback,
    };
  }

  async function completeManualOAuth({ codeOrUrl, redirectUri } = {}) {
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

    const creds = activeFlow
      ? { clientId: activeFlow.clientId, clientSecret: activeFlow.clientSecret, recommendedRedirectUri: activeFlow.redirectUri }
      : resolveClientCredentials();

    if (!creds || !creds.clientId || !creds.clientSecret) {
      throw Object.assign(new Error("No OAuth client credentials available to complete exchange"), { statusCode: 400 });
    }

    const finalRedirectUri = String(redirectUri || (activeFlow && activeFlow.redirectUri) || creds.recommendedRedirectUri).trim();
    return exchangeAuthCode({
      code,
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
      redirectUri: finalRedirectUri,
    });
  }

  async function publishDraft({
    buildDir,
    meta = {},
    storyboard = {},
    privacyStatus = "unlisted",
    allowPublic = false,
    defaultLinks = [],
  } = {}) {
    const cleanPrivacy = ["private", "unlisted", "public"].includes(privacyStatus) ? privacyStatus : "unlisted";
    if (cleanPrivacy === "public" && !allowPublic) {
      throw Object.assign(new Error("Refusing direct 'public' YouTube upload without allowPublic: true; use 'unlisted' or 'private' draft."), {
        statusCode: 400,
      });
    }

    const videoPath = path.join(buildDir, "video.mp4");
    if (!fs.existsSync(videoPath)) {
      throw Object.assign(new Error(`Compiled video not found in ${buildDir}`), { statusCode: 404 });
    }

    const cfg = readOAuthConfig(oauthPath);
    const accessToken = await refreshAccessToken(cfg);

    const chaptersTxt = fs.existsSync(path.join(buildDir, "chapters.txt"))
      ? fs.readFileSync(path.join(buildDir, "chapters.txt"), "utf8")
      : "";

    const snippet = {
      title: String(meta.title || storyboard.title || "Pocket Cloud Video").slice(0, 100),
      description: buildVideoDescription({ meta, storyboard, chaptersTxt, defaultLinks }),
      tags: Array.isArray(meta.tags) && meta.tags.length ? meta.tags.slice(0, 20) : ["PocketCloud", "SelfHosted", "Homelab"],
      categoryId: String(meta.categoryId || "28"),
    };
    const status = {
      privacyStatus: cleanPrivacy,
      selfDeclaredMadeForKids: false,
    };

    const videoBytes = fs.readFileSync(videoPath);

    // 1. Initiate resumable upload session
    const initRes = await fetchFn(
      "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Length": String(videoBytes.length),
          "X-Upload-Content-Type": "video/mp4",
        },
        body: JSON.stringify({ snippet, status }),
        signal: AbortSignal.timeout(30000),
      }
    );
    if (!initRes.ok) {
      const errTxt = await initRes.text().catch(() => "");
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
    const warnings = [];

    // 3. Optional thumbnail upload
    const thumbPath = path.join(buildDir, "thumbnail.png");
    if (fs.existsSync(thumbPath)) {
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
          warnings.push(`Thumbnail upload returned HTTP ${thumbRes.status}`);
        }
      } catch (err) {
        warnings.push(`Thumbnail upload skipped: ${err.message}`);
      }
    }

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

    return {
      ok: true,
      videoId,
      privacyStatus: cleanPrivacy,
      url: `https://youtu.be/${videoId}`,
      studioUrl: `https://studio.youtube.com/video/${videoId}/edit`,
      warnings,
      uploadedAt: new Date().toISOString(),
    };
  }

  async function updateVideoMetadata({
    videoId,
    buildDir = "",
    meta = {},
    storyboard = {},
    privacyStatus,
    allowPublic = false,
    defaultLinks = [],
  } = {}) {
    const cleanVideoId = String(videoId || "").trim();
    if (!cleanVideoId) {
      throw Object.assign(new Error("videoId is required to update YouTube metadata"), { statusCode: 400 });
    }

    const cfg = readOAuthConfig(oauthPath);
    const accessToken = await refreshAccessToken(cfg);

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
    const targetPrivacy = privacyStatus ? String(privacyStatus).trim() : String(existingStatus.privacyStatus || "unlisted");
    if (!["private", "unlisted", "public"].includes(targetPrivacy)) {
      throw Object.assign(new Error(`Invalid privacyStatus '${targetPrivacy}'`), { statusCode: 400 });
    }
    if (privacyStatus === "public" && existingStatus.privacyStatus !== "public" && !allowPublic) {
      throw Object.assign(new Error("Refusing to change YouTube video privacy to 'public' without allowPublic: true."), {
        statusCode: 400,
      });
    }

    const chaptersTxt =
      buildDir && fs.existsSync(path.join(buildDir, "chapters.txt"))
        ? fs.readFileSync(path.join(buildDir, "chapters.txt"), "utf8")
        : "";

    const title = String(meta.title || storyboard.title || existingSnippet.title || "Pocket Cloud Video").slice(0, 100);
    const description = buildVideoDescription({ meta, storyboard, chaptersTxt, defaultLinks });
    const tags = Array.isArray(meta.tags) && meta.tags.length ? meta.tags.slice(0, 20) : existingSnippet.tags || ["PocketCloud", "SelfHosted", "Homelab"];
    const categoryId = String(meta.categoryId || existingSnippet.categoryId || "28");

    const putRes = await fetchFn("https://www.googleapis.com/youtube/v3/videos?part=snippet,status", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        id: cleanVideoId,
        snippet: {
          title,
          description,
          tags,
          categoryId,
        },
        status: {
          privacyStatus: targetPrivacy,
          selfDeclaredMadeForKids: Boolean(existingStatus.selfDeclaredMadeForKids),
        },
      }),
      signal: AbortSignal.timeout(20000),
    });
    const updated = await putRes.json().catch(() => ({}));
    if (!putRes.ok || !updated.id) {
      throw Object.assign(new Error(`YouTube video metadata update failed (${putRes.status}): ${JSON.stringify(updated).slice(0, 300)}`), {
        statusCode: putRes.status || 502,
      });
    }

    return {
      ok: true,
      videoId: updated.id,
      title,
      description,
      privacyStatus: targetPrivacy,
      url: `https://youtu.be/${updated.id}`,
      studioUrl: `https://studio.youtube.com/video/${updated.id}/edit`,
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    oauthPath,
    getStatus,
    startOAuthConnect,
    completeManualOAuth,
    closeActiveFlow,
    publishDraft,
    updateVideoMetadata,
  };
}

module.exports = {
  YOUTUBE_SCOPES,
  DEFAULT_OAUTH_PATH,
  discoverLocalGoogleClient,
  normalizeLinkEntries,
  buildVideoDescription,
  createYouTubePublisher,
};
