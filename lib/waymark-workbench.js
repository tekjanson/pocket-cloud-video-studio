"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const DEFAULT_VIDEO_CONFIG_PATH = path.join(os.homedir(), ".cluster", "video-config.json");
const DEFAULT_WAYMARK_BASE_URL = String(process.env.WAYMARK_PUBLIC_URL || "https://example.com/waymark").replace(/\/+$/, "");
const WORKBENCH_TITLE = "Pocket Cloud Video Content Workbench";
const WORKBENCH_HEADERS = [
  "Post",
  "Platform",
  "Status",
  "Topic",
  "Posted Date",
  "Likes",
  "Shares",
  "Comments",
  "Views",
  "Link",
  "Takeaway",
];

function extractProjectTag(text) {
  const m = /\[project:([a-zA-Z0-9_-]+)\]/.exec(String(text || ""));
  return m ? m[1] : "";
}

function isMarketingHeaderRow(row) {
  if (!Array.isArray(row) || row.length < 2) return false;
  const lower = row.map((h) => String(h || "").trim().toLowerCase());
  const hasPost = lower.some((h) => /^(post|content|draft|copy|caption|message|tweet|text)/.test(h));
  const hasPlatform = lower.some((h) => /^(platform|channel|network|where|site|medium)/.test(h));
  const hasEng = lower.some((h) => /^(like|share|repost|comment|reply|view|impression|click|engagement|reach|takeaway)/.test(h));
  return hasPost && hasPlatform && hasEng;
}

function mapProjectToWorkbenchRow(project = {}, existingRow = null, liveStats = null) {
  const id = String(project.id || "").trim();
  const title = String(project.title || id || "Untitled Video").trim();
  const platform = project.format === "9:16" ? "YouTube Shorts" : "YouTube";
  const prevStatus = existingRow ? String(existingRow[2] || "").trim() : "";
  const hasScenes =
    Number(project.sceneCount) > 0 ||
    Boolean(project.storyboard && Array.isArray(project.storyboard.scenes) && project.storyboard.scenes.length > 0);
  let status = "Idea";
  if (/^analyz/i.test(prevStatus)) {
    status = "Analyzing";
  } else if (project.youtube && project.youtube.videoId) {
    status = "Posted";
  } else if (project.latestRevision) {
    status = "Ready";
  } else if (hasScenes) {
    status = "Drafting";
  }

  const topic = String(project.topic || (project.format === "9:16" ? "YouTube Shorts" : "YouTube Long-Form"))
    .trim()
    .slice(0, 120);
  const rawDate = (project.youtube && project.youtube.uploadedAt) || project.updatedAt || "";
  const postedDate = rawDate ? String(rawDate).slice(0, 10) : existingRow ? String(existingRow[4] || "") : "";
  const likes = (liveStats && liveStats.likes) || (existingRow && existingRow[5]) || "0";
  const shares = (existingRow && existingRow[6]) || "0";
  const comments = (liveStats && liveStats.comments) || (existingRow && existingRow[7]) || "0";
  const views = (liveStats && liveStats.views) || (existingRow && existingRow[8]) || "0";
  const link = (project.youtube && project.youtube.url) || (existingRow && existingRow[9]) || "";

  const prevTakeaway = existingRow ? String(existingRow[10] || "").trim() : "";
  const noteCount = Number(project.openNotes) || 0;
  const noteLabel = noteCount ? ` · ${noteCount} note${noteCount === 1 ? "" : "s"}` : "";
  const autoTakeaway = `${project.format || "16:9"} · ${project.latestRevision || "draft"} · ${project.voiceSummary || "cloned"}${noteLabel} [project:${id}]`;
  const isLegacyAuto = prevTakeaway.startsWith(`[project:${id}]`) || /^(?:16:9|9:16)\s*·/.test(prevTakeaway);
  let takeaway = autoTakeaway;
  if (prevTakeaway && !isLegacyAuto) {
    takeaway = prevTakeaway.includes(`[project:${id}]`) ? prevTakeaway : `${prevTakeaway} [project:${id}]`.trim();
  }

  return [title, platform, status, topic, postedDate, likes, shares, comments, views, link, takeaway];
}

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

function readActiveRequesterEmail(gcloudDir) {
  try {
    const reqPath = path.join(gcloudDir, "waymark-active-requester.json");
    if (!fs.existsSync(reqPath)) return "";
    const parsed = JSON.parse(fs.readFileSync(reqPath, "utf8"));
    return String((parsed && parsed.sender) || "").trim();
  } catch {
    return "";
  }
}

function deriveAccountEmailFromToken(raw, tokenPath) {
  const direct = String((raw && (raw.account_email || raw.email)) || "").trim();
  if (direct) return direct;
  const base = path.basename(String(tokenPath || ""));
  const m = /^pocket-cloud-drive-indexer-(.+)\.json$/.exec(base);
  return m ? m[1] : "";
}

async function resolveGoogleSheetsToken(fetchFn = globalThis.fetch, { gcloudDir = path.join(os.homedir(), ".config", "gcloud"), preferredAccount = "" } = {}) {
  const candidates = [];
  const seen = new Set();
  const pushCandidate = (p) => {
    const clean = String(p || "").trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    candidates.push(clean);
  };

  if (process.env.GOOGLE_OAUTH_TOKEN_FILE) {
    pushCandidate(process.env.GOOGLE_OAUTH_TOKEN_FILE);
  }

  const targetAccount = String(preferredAccount || process.env.WAYMARK_WORKBENCH_ACCOUNT || readActiveRequesterEmail(gcloudDir) || "").trim();
  if (targetAccount) {
    pushCandidate(path.join(gcloudDir, `pocket-cloud-drive-indexer-${targetAccount}.json`));
  }

  try {
    if (fs.existsSync(gcloudDir)) {
      const files = fs.readdirSync(gcloudDir).sort();
      for (const name of files) {
        if (/^pocket-cloud-drive-indexer-.*\.json$/.test(name)) {
          pushCandidate(path.join(gcloudDir, name));
        }
      }
    }
  } catch {}

  pushCandidate(path.join(gcloudDir, "waymark-oauth-token.json"));

  for (const tokenPath of candidates) {
    try {
      if (!fs.existsSync(tokenPath)) continue;
      const raw = JSON.parse(fs.readFileSync(tokenPath, "utf8"));
      const accountEmail = deriveAccountEmailFromToken(raw, tokenPath);
      if (raw.access_token && (!raw.expiry_date || Date.now() < raw.expiry_date - 60000)) {
        return { accessToken: raw.access_token, accountEmail, tokenPath };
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
          return { accessToken: refreshed.access_token, accountEmail, tokenPath };
        }
      }
    } catch {}
  }
  return null;
}

function createWaymarkWorkbench({
  configPath = DEFAULT_VIDEO_CONFIG_PATH,
  waymarkBaseUrl = DEFAULT_WAYMARK_BASE_URL,
  gcloudDir = path.join(os.homedir(), ".config", "gcloud"),
  preferredAccount = "",
  fetchFn = globalThis.fetch,
} = {}) {
  const cleanWaymarkBase = String(waymarkBaseUrl || DEFAULT_WAYMARK_BASE_URL).replace(/\/+$/, "");
  async function syncProjects(projects = [], { statsByVideoId = {} } = {}) {
    const resolved = await resolveGoogleSheetsToken(fetchFn, { gcloudDir, preferredAccount });
    if (!resolved || !resolved.accessToken) {
      return {
        ok: false,
        skipped: true,
        reason: "No Google Sheets OAuth token available in ~/.config/gcloud",
      };
    }

    const headers = {
      Authorization: `Bearer ${resolved.accessToken}`,
      "Content-Type": "application/json",
    };

    const cfg = loadVideoConfig(configPath);
    let sheetId = cfg.workbenchSheetId || "";

    // Verify existing sheet is accessible by this account
    if (sheetId) {
      const check = await fetchFn(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=spreadsheetId,properties.title`, {
        headers,
        signal: AbortSignal.timeout(10000),
      });
      if (!check.ok) sheetId = "";
    }

    // Reuse an existing Workbench sheet owned by this account if present in Drive
    if (!sheetId) {
      try {
        const q = `name = '${WORKBENCH_TITLE.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`;
        const findRes = await fetchFn(
          `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&orderBy=modifiedTime%20desc&pageSize=1&fields=files(id,name)`,
          {
            headers,
            signal: AbortSignal.timeout(10000),
          }
        );
        if (findRes.ok) {
          const found = await findRes.json().catch(() => ({}));
          if (Array.isArray(found.files) && found.files[0] && found.files[0].id) {
            sheetId = found.files[0].id;
            saveVideoConfig({ workbenchSheetId: sheetId, workbenchAccount: resolved.accountEmail || "" }, configPath);
          }
        }
      } catch {}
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
      saveVideoConfig({ workbenchSheetId: sheetId, workbenchAccount: resolved.accountEmail || "" }, configPath);
    } else if (cfg.workbenchAccount !== (resolved.accountEmail || "")) {
      saveVideoConfig({ workbenchSheetId: sheetId, workbenchAccount: resolved.accountEmail || "" }, configPath);
    }

    // Read existing rows so we preserve manual Idea rows and migrate legacy checklist headers cleanly
    let existingValues = [];
    try {
      const readRes = await fetchFn(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/A1:K200`,
        {
          headers,
          signal: AbortSignal.timeout(10000),
        }
      );
      if (readRes.ok) {
        const readData = await readRes.json().catch(() => ({}));
        existingValues = Array.isArray(readData.values) ? readData.values : [];
      }
    } catch {}

    const hasMarketingHeaders = isMarketingHeaderRow(existingValues[0]);
    if (existingValues.length > 0 && !hasMarketingHeaders) {
      await fetchFn(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/A1:K200:clear`,
        {
          method: "POST",
          headers,
          body: "{}",
          signal: AbortSignal.timeout(10000),
        }
      ).catch(() => {});
      existingValues = [];
    }

    const existingRows = hasMarketingHeaders ? existingValues.slice(1) : [];
    const matchedExistingIndices = new Set();

    const findMatchIndex = (proj) => {
      const pid = String(proj.id || "").trim();
      const ytUrl = String((proj.youtube && proj.youtube.url) || "").trim();
      const titleLower = String(proj.title || "").trim().toLowerCase();
      for (let i = 0; i < existingRows.length; i++) {
        if (matchedExistingIndices.has(i)) continue;
        const r = existingRows[i] || [];
        const tag = extractProjectTag(r[10]);
        if (tag && tag === pid) return i;
        if (ytUrl && String(r[9] || "").trim() === ytUrl) return i;
        if (titleLower && String(r[0] || "").trim().toLowerCase() === titleLower) return i;
      }
      return -1;
    };

    const projectRows = projects.map((p) => {
      const matchIdx = findMatchIndex(p);
      const existingRow = matchIdx >= 0 ? existingRows[matchIdx] : null;
      if (matchIdx >= 0) matchedExistingIndices.add(matchIdx);
      const vid = p.youtube && p.youtube.videoId;
      const liveStats = vid && statsByVideoId && statsByVideoId[vid] ? statsByVideoId[vid] : null;
      return mapProjectToWorkbenchRow(p, existingRow, liveStats);
    });

    const manualRows = existingRows
      .filter((r, i) => !matchedExistingIndices.has(i) && Array.isArray(r) && r.some((cell) => String(cell || "").trim() !== ""))
      .map((r) => Array.from({ length: WORKBENCH_HEADERS.length }, (_, idx) => String(r[idx] || "")));

    const rows = [WORKBENCH_HEADERS, ...projectRows, ...manualRows];

    const putRes = await fetchFn(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/A1:K${rows.length}?valueInputOption=RAW`,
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
      accountEmail: resolved.accountEmail || null,
      template: "marketing",
      rowCount: rows.length - 1,
      waymarkUrl: `${cleanWaymarkBase}/#/sheet/${encodeURIComponent(sheetId)}`,
    };
  }

  return {
    loadConfig: () => loadVideoConfig(configPath),
    syncProjects,
  };
}

module.exports = {
  DEFAULT_WAYMARK_BASE_URL,
  WORKBENCH_TITLE,
  WORKBENCH_HEADERS,
  isMarketingHeaderRow,
  mapProjectToWorkbenchRow,
  loadVideoConfig,
  saveVideoConfig,
  createWaymarkWorkbench,
};
