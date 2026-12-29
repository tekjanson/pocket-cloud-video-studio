"use strict";

function normalizeGitHubUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^(?:www\.)?github\.com\//i.test(s)) return `https://${s.replace(/^www\./i, "")}`;
  return "";
}

/**
 * Parse a GitHub handle, profile URL, or repository URL into normalized display/full forms.
 * Accepts: https://github.com/<owner>, https://github.com/<owner>/<repo>, github.com/<owner>(/<repo>)?, or @<owner>.
 */
function extractGitHubInfo(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return null;

  const atMatch = /^@([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?)$/.exec(s);
  if (atMatch) {
    const handle = atMatch[1];
    const displayProfileUrl = `github.com/${handle}`;
    const profileUrl = `https://${displayProfileUrl}`;
    return {
      handle,
      displayHandle: `@${handle}`,
      repoSlug: "",
      displayProfileUrl,
      displayUrl: displayProfileUrl,
      profileUrl,
      fullUrl: profileUrl,
    };
  }

  const normalized = normalizeGitHubUrl(s);
  if (!normalized) return null;

  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
  if (host !== "github.com") return null;

  const parts = parsed.pathname
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return null;

  const handle = parts[0].replace(/^@/, "");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,38}$/.test(handle)) return null;

  const rawRepo = parts[1] ? parts[1].replace(/\.git$/i, "").replace(/\/+$/, "") : "";
  const repoName = rawRepo && /^[a-zA-Z0-9._-]+$/.test(rawRepo) ? rawRepo : "";
  const repoSlug = repoName ? `${handle}/${repoName}` : "";
  const displayProfileUrl = `github.com/${handle}`;
  const displayUrl = repoSlug ? `github.com/${repoSlug}` : displayProfileUrl;
  const profileUrl = `https://${displayProfileUrl}`;
  const fullUrl = `https://${displayUrl}`;

  return {
    handle,
    displayHandle: `@${handle}`,
    repoSlug,
    displayProfileUrl,
    displayUrl,
    profileUrl,
    fullUrl,
  };
}

function sanitizeUrlField(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const gh = extractGitHubInfo(s);
  if (gh) return gh.fullUrl;
  if (/^https?:\/\//i.test(s)) return s.replace(/\/+$/, "");
  return "";
}

function sanitizeCreatorBrand(raw = {}, prev = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const base = prev && typeof prev === "object" ? prev : {};

  let githubHandle = src.githubHandle !== undefined ? String(src.githubHandle || "").trim() : String(base.githubHandle || "").trim();
  if (githubHandle) {
    const gh = extractGitHubInfo(githubHandle);
    githubHandle = gh ? gh.handle : githubHandle.replace(/^@+/, "").trim();
  }

  const defaultRepoUrl =
    src.defaultRepoUrl !== undefined
      ? sanitizeUrlField(src.defaultRepoUrl)
      : sanitizeUrlField(base.defaultRepoUrl);

  if (!githubHandle && defaultRepoUrl) {
    const fromRepo = extractGitHubInfo(defaultRepoUrl);
    if (fromRepo) githubHandle = fromRepo.handle;
  }

  const spokenHandle =
    src.spokenHandle !== undefined
      ? String(src.spokenHandle || "").trim()
      : String(base.spokenHandle || "").trim();

  const siteUrl =
    src.siteUrl !== undefined
      ? String(src.siteUrl || "").trim().replace(/\/+$/, "")
      : String(base.siteUrl || "").trim().replace(/\/+$/, "");

  const tagline =
    src.tagline !== undefined
      ? String(src.tagline || "").trim()
      : String(base.tagline || "").trim();

  const enforceClosingLoop =
    src.enforceClosingLoop !== undefined
      ? Boolean(src.enforceClosingLoop)
      : base.enforceClosingLoop !== undefined
        ? Boolean(base.enforceClosingLoop)
        : true;

  return {
    githubHandle,
    defaultRepoUrl,
    spokenHandle,
    siteUrl,
    tagline: tagline || "Open Source",
    enforceClosingLoop,
  };
}

function extractLinksFromEntries(entries = []) {
  const urls = [];
  for (const item of Array.isArray(entries) ? entries : []) {
    if (!item) continue;
    if (typeof item === "string") urls.push(item.trim());
    else if (typeof item === "object") urls.push(String(item.url || item.href || "").trim());
  }
  return urls.filter(Boolean);
}

/**
 * Resolve effective creator branding for a project by merging config.creatorBrand,
 * per-project meta.repoUrl/meta.links, and global defaultLinks.
 */
function resolveCreatorBrand({ meta = {}, config = {}, defaultLinks = [] } = {}) {
  const m = meta && typeof meta === "object" ? meta : {};
  const cfg = config && typeof config === "object" ? config : {};
  const brandCfg = sanitizeCreatorBrand(cfg.creatorBrand || {}, {});
  const globalLinks = Array.isArray(defaultLinks) && defaultLinks.length ? defaultLinks : cfg.defaultLinks || [];

  const candidateUrls = [
    m.repoUrl,
    brandCfg.defaultRepoUrl,
    ...extractLinksFromEntries(m.links),
    ...extractLinksFromEntries(globalLinks),
  ].filter(Boolean);

  const ghInfos = candidateUrls.map((u) => extractGitHubInfo(u)).filter(Boolean);
  const firstGhRepo = ghInfos.find((info) => Boolean(info.repoSlug)) || null;
  const firstGhAny = ghInfos[0] || null;

  let githubHandle = brandCfg.githubHandle || "";
  if (!githubHandle && m.repoUrl) {
    const metaGh = extractGitHubInfo(m.repoUrl);
    if (metaGh) githubHandle = metaGh.handle;
  }
  if (!githubHandle && firstGhAny) {
    githubHandle = firstGhAny.handle;
  }

  const displayHandle = githubHandle ? `@${githubHandle}` : "";
  const githubProfileUrl = githubHandle ? `https://github.com/${githubHandle}` : "";
  const displayProfileUrl = githubHandle ? `github.com/${githubHandle}` : "";

  let repoUrl = "";
  const metaRepoRaw = String(m.repoUrl || "").trim();
  if (/^https?:\/\//i.test(metaRepoRaw)) {
    const metaGh = extractGitHubInfo(metaRepoRaw);
    repoUrl = metaGh ? metaGh.fullUrl : metaRepoRaw.replace(/\/+$/, "");
  } else if (brandCfg.defaultRepoUrl) {
    repoUrl = brandCfg.defaultRepoUrl;
  } else if (firstGhRepo) {
    repoUrl = firstGhRepo.fullUrl;
  } else if (githubProfileUrl) {
    repoUrl = githubProfileUrl;
  }

  const resolvedGh = extractGitHubInfo(repoUrl);
  const repoSlug = resolvedGh ? resolvedGh.repoSlug : "";
  const displayRepoUrl = repoUrl
    ? repoUrl.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/+$/, "")
    : displayProfileUrl;

  return {
    githubHandle,
    displayHandle,
    githubProfileUrl,
    displayProfileUrl,
    defaultRepoUrl: brandCfg.defaultRepoUrl,
    repoUrl,
    repoSlug,
    displayRepoUrl,
    spokenHandle: brandCfg.spokenHandle || githubHandle,
    siteUrl: brandCfg.siteUrl || "",
    tagline: brandCfg.tagline || "Open Source",
    enforceClosingLoop: brandCfg.enforceClosingLoop !== false,
  };
}

/**
 * Expand GitHub URLs into TTS-friendly spoken text before pronunciation overrides run.
 */
function expandSpokenGitHubUrls(text) {
  return String(text || "").replace(
    /(?:https?:\/\/)?(?:www\.)?github\.com\/([a-zA-Z0-9_-]+)(?:\/([a-zA-Z0-9._-]+))?\/?/gi,
    (_full, owner, repo) => {
      const cleanOwner = String(owner || "").trim();
      const cleanRepo = String(repo || "").replace(/\.git$/i, "").trim();
      if (cleanRepo) {
        const spokenRepo = cleanRepo.replace(/[-_.]+/g, " ").replace(/\s+/g, " ").trim();
        return `github dot com slash ${cleanOwner} slash ${spokenRepo}`;
      }
      return `github dot com slash ${cleanOwner}`;
    }
  );
}

module.exports = {
  extractGitHubInfo,
  sanitizeCreatorBrand,
  resolveCreatorBrand,
  expandSpokenGitHubUrls,
};
