"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const DEFAULT_VIDEO_CONFIG_PATH = path.join(os.homedir(), ".cluster", "video-config.json");
const WORKBENCH_TITLE = "Pocket Cloud Video Content Workbench";
const WORKBENCH_HEADERS = [
  "Title",
  "Status",
  "Format",
  "Project ID",
  "Voice",
  "Revision",
  "Linked Blog",
  "YouTube URL",
  "Notes",
];

function loadVideoConfig(configPath = DEFAULT_VIDEO_CONFIG_PATH) {
  try {
    if (!fs.existsSync(configPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveVideoConfig(patch = {}, configPath = DEFAULT_VIDEO_CONFIG_PATH) {
  const next = { ...loadVideoConfig(configPath), ...patch, updatedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

async function resolveGoogleSheetsToken(fetchFn = globalThis.fetch) {
  const candidates = [];
  if (process.env.GOOGLE_OAUTH_TOKEN_FILE) {
    candidates.push(process.env.GOOGLE_OAUTH_TOKEN_FILE.trim());
  }
  const gcloudDir = path.join(os.homedir(), ".config", "gcloud");
  candidates.push(path.join(gcloudDir, "waymark-oauth-token.json"));
  try {
    if (fs.existsSync(gcloudDir)) {
      for (const name of fs.readdirSync(gcloudDir)) {
        if (/^pocket-cloud-drive-indexer-.*\.json$/.test(name)) {
          candidates.push(path.join(gcloudDir, name));
        }
      }
    }
  } catch {}
  for (const tokenPath of candidates) {
    try {
      if (!fs.existsSync(tokenPath)) continue;
      const raw = JSON.parse(fs.readFileSync(tokenPath, "utf8"));
      if (raw.access_token && (!raw.expiry_date || Date.now() < raw.expiry_date - 60000)) {
        return raw.access_token;
      }
      if (raw.refresh_token && raw.client_id && raw.client_secret) {
        const res = await fetchFn("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: raw.client_id,
            client_secret: raw.client_secret,
            refresh_token: raw.refresh_token,
            grant_type: "refresh_token",
          }).toString(),
        });
        const refreshed = await res.json().catch(() => ({}));
        if (res.ok && refreshed.access_token) {
          raw.access_token = refreshed.access_token;
          raw.expiry_date = Date.now() + (Number(refreshed.expires_in) || 3600) * 1000;
          try {
            fs.writeFileSync(tokenPath, JSON.stringify(raw, null, 2) + "\n", "utf8");
          } catch {}
          return refreshed.access_token;
        }
      }
    } catch {}
  }
  return null;
}

function createWaymarkWorkbench({ configPath = DEFAULT_VIDEO_CONFIG_PATH, fetchFn = globalThis.fetch } = {}) {
  async function syncProjects(projects = []) {
    const token = await resolveGoogleSheetsToken(fetchFn);
    if (!token) {
      return {
        ok: false,
        skipped: true,
        reason: "No Google Sheets OAuth token available in ~/.config/gcloud",
      };
    }

    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const cfg = loadVideoConfig(configPath);
    let sheetId = cfg.workbenchSheetId || "";

    // Verify existing sheet or create a private native Waymark sheet
    if (sheetId) {
      const check = await fetchFn(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=spreadsheetId,properties.title`, {
        headers,
        signal: AbortSignal.timeout(10000),
      });
      if (!check.ok) sheetId = "";
    }

    if (!sheetId) {
      const createRes = await fetchFn("https://sheets.googleapis.com/v4/spreadsheets", {
        method: "POST",
        headers,
        body: JSON.stringify({
          properties: { title: WORKBENCH_TITLE },
          sheets: [{ properties: { title: "Workbench" } }],
        }),
        signal: AbortSignal.timeout(15000),
      });
      const created = await createRes.json().catch(() => ({}));
      if (!createRes.ok || !created.spreadsheetId) {
        return {
          ok: false,
          error: `Failed to create Waymark Video Workbench sheet (${createRes.status})`,
        };
      }
      sheetId = created.spreadsheetId;
      saveVideoConfig({ workbenchSheetId: sheetId }, configPath);
    }

    const rows = [
      WORKBENCH_HEADERS,
      ...projects.map((p) => [
        String(p.title || p.id || ""),
        String(p.youtube && p.youtube.videoId ? `YouTube (${p.youtube.privacyStatus || "unlisted"})` : p.latestRevision ? "Rendered" : "Draft"),
        String(p.format || "16:9"),
        String(p.id || ""),
        String(p.voiceSummary || "cloned/kokoro"),
        String(p.latestRevision || "-"),
        String(p.blogDocId || ""),
        String((p.youtube && p.youtube.url) || ""),
        String(p.openNotes ? `${p.openNotes} open feedback notes` : (p.topic || "").slice(0, 80)),
      ]),
    ];

    const putRes = await fetchFn(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/A1:I${rows.length}?valueInputOption=USER_ENTERED`,
      {
        method: "PUT",
        headers,
        body: JSON.stringify({ values: rows }),
        signal: AbortSignal.timeout(15000),
      }
    );

    if (!putRes.ok) {
      return { ok: false, sheetId, error: `Workbench update failed (${putRes.status})` };
    }

    return {
      ok: true,
      sheetId,
      rowCount: projects.length,
      waymarkUrl: `http://pocket-cloud.local:8080/waymark/#/sheet/${encodeURIComponent(sheetId)}`,
    };
  }

  return {
    loadConfig: () => loadVideoConfig(configPath),
    syncProjects,
  };
}

module.exports = {
  WORKBENCH_TITLE,
  WORKBENCH_HEADERS,
  loadVideoConfig,
  saveVideoConfig,
  createWaymarkWorkbench,
};
