"use strict";

const { loadVideoConfig, saveVideoConfig } = require("./waymark-workbench");

const GITHUB_MODES = Object.freeze(["overview", "changelog", "coach", "digest"]);

const DEFAULT_GITHUB_CONFIG = Object.freeze({
  mode: "overview",
  formats: ["16:9"],
  voiceMode: "cloned",
  voiceId: "",
  accountId: "",
  privacyStatus: "unlisted",
  allowPublic: false,
  autoPublish: false,
  minAuditScore: 80,
  watchlist: [],
  history: [],
});

const TECH_PRONUNCIATION_HINTS = Object.freeze([
  [/\bCLI\b/i, "CLI", "C L I"],
  [/\bAPI\b/i, "API", "A P I"],
  [/\bSDK\b/i, "SDK", "S D K"],
  [/\bSQLite\b/i, "SQLite", "S Q Lite"],
  [/\bYAML\b/i, "YAML", "yam-ul"],
  [/\bTOML\b/i, "TOML", "tom-ul"],
  [/\bWASM\b/i, "WASM", "wah-zum"],
  [/\bgRPC\b/i, "gRPC", "G R P C"],
  [/\bMCP\b/i, "MCP", "M C P"],
  [/\bJSON\b/i, "JSON", "jay-son"],
  [/\bOAuth\b/i, "OAuth", "oh-auth"],
  [/\bKubernetes\b/i, "Kubernetes", "koo-ber-net-eez"],
  [/\bkubectl\b/i, "kubectl", "kube-control"],
  [/\bMQTT\b/i, "MQTT", "M Q T T"],
  [/\bSSE\b/i, "SSE", "S S E"],
  [/\bLLM\b/i, "LLM", "L L M"],
  [/\bASR\b/i, "ASR", "A S R"],
  [/\bTTS\b/i, "TTS", "T T S"],
]);

function normalizeGitHubMode(raw, fallback = "overview") {
  const m = String(raw || "").trim().toLowerCase();
  if (GITHUB_MODES.includes(m)) return m;
  return GITHUB_MODES.includes(fallback) ? fallback : "overview";
}

function normalizeFormats(rawFormats, fallback = ["16:9"]) {
  const list = Array.isArray(rawFormats)
    ? rawFormats
    : typeof rawFormats === "string"
      ? rawFormats.split(",")
      : [];
  const clean = [];
  for (const item of list) {
    const f = String(item || "").trim().toLowerCase();
    if ((f === "9:16" || f === "short" || f === "shorts") && !clean.includes("9:16")) {
      clean.push("9:16");
    } else if ((f === "16:9" || f === "long" || f === "longform" || f === "long-form") && !clean.includes("16:9")) {
      clean.push("16:9");
    }
  }
  return clean.length ? clean : [...fallback];
}

function formatDateSlug(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function slugifyPart(raw, maxLen = 28) {
  return (
    String(raw || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, maxLen) || "repo"
  );
}

/**
 * Parse a GitHub owner/repo slug or full URL (including /releases/tag/<tag>, /compare/<a>...<b>, /tree/<ref>).
 */
function parseGitHubRepoInput(raw) {
  const input = String(raw || "").trim();
  if (!input) {
    throw Object.assign(new Error("GitHub repository is required (e.g. owner/repo or https://github.com/owner/repo)"), {
      statusCode: 400,
    });
  }

  let pathStr = input;
  if (/^https?:\/\//i.test(input)) {
    let parsed;
    try {
      parsed = new URL(input);
    } catch {
      throw Object.assign(new Error(`Invalid GitHub URL '${input}'`), { statusCode: 400 });
    }
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (host !== "github.com") {
      throw Object.assign(new Error(`Expected a github.com URL, got '${host}'`), { statusCode: 400 });
    }
    pathStr = parsed.pathname;
  } else if (/^(?:www\.)?github\.com\//i.test(input)) {
    pathStr = input.replace(/^(?:www\.)?github\.com\//i, "");
  }

  const parts = pathStr
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length < 2) {
    throw Object.assign(new Error(`Invalid GitHub repository '${input}' — expected owner/repo`), {
      statusCode: 400,
    });
  }

  const owner = parts[0].replace(/^@/, "");
  const repo = parts[1].replace(/\.git$/i, "");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,38}$/.test(owner) || !/^[a-zA-Z0-9._-]{1,100}$/.test(repo)) {
    throw Object.assign(new Error(`Invalid GitHub owner/repo characters in '${input}'`), {
      statusCode: 400,
    });
  }

  let tag = "";
  let compareBase = "";
  let compareHead = "";
  const rest = parts.slice(2);
  if (rest[0] === "releases" && rest[1] === "tag" && rest[2]) {
    tag = decodeURIComponent(rest.slice(2).join("/"));
  } else if (rest[0] === "compare" && rest[1]) {
    const cmpRaw = decodeURIComponent(rest.slice(1).join("/"));
    const dots = cmpRaw.includes("...") ? "..." : cmpRaw.includes("..") ? ".." : "";
    if (dots) {
      const [b, h] = cmpRaw.split(dots, 2);
      compareBase = String(b || "").trim();
      compareHead = String(h || "").trim();
    }
  } else if (rest[0] === "tree" && rest[1]) {
    tag = decodeURIComponent(rest.slice(1).join("/"));
  }

  const slug = `${owner}/${repo}`;
  return {
    owner,
    repo,
    slug,
    url: `https://github.com/${slug}`,
    tag,
    compareBase,
    compareHead,
  };
}

function cleanBulletLine(raw) {
  return String(raw || "")
    .replace(/^[-*+]\s+/, "")
    .replace(/^\d+\.\s+/, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Categorize markdown changelog bullets or commit subjects into breaking / features / fixes / other.
 */
function parseChangelogBullets(text) {
  const buckets = { breaking: [], features: [], fixes: [], other: [] };
  const seen = new Set();
  const lines = String(text || "").split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^#{1,6}\s+/.test(trimmed)) continue;
    if (/^(?:full changelog|new contributors)/i.test(trimmed)) continue;

    const isBullet = /^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed);
    const looksConventional = /^(?:feat|fix|perf|refactor|docs|chore|break|breaking)(?:\([^)]+\))?!?:/i.test(trimmed);
    if (!isBullet && !looksConventional && lines.length > 1) continue;

    const clean = cleanBulletLine(trimmed);
    if (!clean || clean.length < 4) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    if (/\b(?:breaking|break!|removed|deprecated|incompatible|migration)\b|^[a-z]+(?:\([^)]+\))?!:/i.test(clean)) {
      if (buckets.breaking.length < 10) buckets.breaking.push(clean);
    } else if (/^(?:feat|add|introduce|support|new|implement)\b/i.test(clean) || /\b(?:added|new feature|supports|introduced)\b/i.test(clean)) {
      if (buckets.features.length < 12) buckets.features.push(clean);
    } else if (/^(?:fix|bug|patch|resolve|repair|prevent)\b/i.test(clean) || /\b(?:fixed|bugfix|resolved|crash|regression)\b/i.test(clean)) {
      if (buckets.fixes.length < 12) buckets.fixes.push(clean);
    } else if (buckets.other.length < 12) {
      buckets.other.push(clean);
    }
  }
  return buckets;
}

/**
 * Strip markdown badge noise and extract summary, headings, quickstart shell commands, and clean excerpt.
 */
function extractReadmeDigest(markdown, maxChars = 2400) {
  const raw = String(markdown || "");
  if (!raw.trim()) {
    return { summary: "", headings: [], quickstartCommands: [], excerpt: "" };
  }

  const quickstartCommands = [];
  const fenceRe = /```(?:sh|bash|shell|zsh|console)\s*\r?\n([\s\S]*?)```/gi;
  let fm;
  while ((fm = fenceRe.exec(raw)) !== null) {
    for (const cmdLine of fm[1].split(/\r?\n/)) {
      const cleanCmd = cmdLine.replace(/^\$\s+/, "").trim();
      if (!cleanCmd || cleanCmd.startsWith("#")) continue;
      if (!quickstartCommands.includes(cleanCmd)) {
        quickstartCommands.push(cleanCmd);
      }
      if (quickstartCommands.length >= 8) break;
    }
    if (quickstartCommands.length >= 8) break;
  }

  const stripped = raw
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/\[!\[[^\]]*\]\([^)]+\)\]\([^)]+\)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/<img\b[^>]*>/gi, " ")
    .replace(/<picture\b[\s\S]*?<\/picture>/gi, " ")
    .replace(/<[^>]+>/g, " ");

  const headings = [];
  const paragraphs = [];
  let inCode = false;
  let currentPara = [];

  for (const line of stripped.split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const hMatch = /^#{1,3}\s+(.+)$/.exec(t);
    if (hMatch) {
      if (currentPara.length) {
        paragraphs.push(currentPara.join(" "));
        currentPara = [];
      }
      const h = hMatch[1].replace(/`([^`]+)`/g, "$1").trim();
      if (h && headings.length < 12) headings.push(h);
      continue;
    }
    if (!t) {
      if (currentPara.length) {
        paragraphs.push(currentPara.join(" "));
        currentPara = [];
      }
      continue;
    }
    if (/^[-*_]{3,}$/.test(t)) continue;
    currentPara.push(
      t
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
    );
  }
  if (currentPara.length) paragraphs.push(currentPara.join(" "));

  const cleanParas = paragraphs.map((p) => p.replace(/\s+/g, " ").trim()).filter((p) => p.length > 20);
  const summary = cleanParas[0] ? cleanParas[0].slice(0, 420) : "";
  const excerpt = cleanParas.join("\n\n").slice(0, maxChars);

  return { summary, headings, quickstartCommands, excerpt };
}

/**
 * Suggest phonetic TTS overrides for technical acronyms found in a repo inspection.
 */
function extractPronunciationHints(inspection = {}) {
  const repo = inspection.repo || {};
  const readme = inspection.readme || {};
  const hay = [
    repo.slug,
    repo.name,
    repo.description,
    repo.language,
    ...(Array.isArray(repo.topics) ? repo.topics : []),
    readme.summary,
  ]
    .filter(Boolean)
    .join(" ");

  const hints = {};
  for (const [re, term, spoken] of TECH_PRONUNCIATION_HINTS) {
    if (re.test(hay)) {
      hints[term] = spoken;
    }
  }
  return hints;
}

function formatSingleBrief(inspection, { mode = "overview", focus = "" } = {}) {
  const r = inspection.repo || {};
  const struct = inspection.structure || {};
  const readme = inspection.readme || {};
  const releases = Array.isArray(inspection.releases) ? inspection.releases : [];
  const commits = Array.isArray(inspection.commits) ? inspection.commits : [];
  const cmp = inspection.compare || null;
  const hi = inspection.highlights || { breaking: [], features: [], fixes: [], other: [] };
  const hints = inspection.pronunciationHints || {};

  const lines = [
    `GitHub Repository Brief (${mode.toUpperCase()})`,
    `Repository: ${r.slug || r.name || "unknown"}`,
    `URL: ${r.url || ""}`,
    r.homepage ? `Homepage: ${r.homepage}` : "",
    `Description: ${r.description || "(none)"}`,
    `Stats: ${r.stars ?? 0} stars · ${r.forks ?? 0} forks · Primary Language: ${r.language || "mixed"}${r.license ? ` · License: ${r.license}` : ""} · Default Branch: ${r.defaultBranch || "main"}`,
    Array.isArray(r.topics) && r.topics.length ? `Topics: ${r.topics.join(", ")}` : "",
    focus ? `Learning / Coaching Focus: ${focus}` : "",
    "",
  ];

  const langs = Object.entries(struct.languages || {});
  if (langs.length) {
    const total = langs.reduce((acc, [, v]) => acc + (Number(v) || 0), 0) || 1;
    const langStr = langs
      .slice(0, 6)
      .map(([k, v]) => `${k} (${Math.round(((Number(v) || 0) / total) * 100)}%)`)
      .join(", ");
    lines.push(`Languages: ${langStr}`);
  }
  if (Array.isArray(struct.topDirs) && struct.topDirs.length) {
    lines.push(`Top Directories: ${struct.topDirs.join(", ")}`);
  }
  if (Array.isArray(struct.keyFiles) && struct.keyFiles.length) {
    lines.push(`Key Root Files: ${struct.keyFiles.join(", ")}`);
  }

  if (readme.summary || readme.excerpt) {
    lines.push("", "README Summary:", readme.summary || readme.excerpt.slice(0, 420));
    if (Array.isArray(readme.headings) && readme.headings.length) {
      lines.push(`README Sections: ${readme.headings.join(" · ")}`);
    }
    if (Array.isArray(readme.quickstartCommands) && readme.quickstartCommands.length) {
      lines.push("Quickstart Commands:", ...readme.quickstartCommands.map((c) => `  $ ${c}`));
    }
  }

  if (releases.length) {
    lines.push("", "Recent Releases:");
    for (const rel of releases.slice(0, 4)) {
      lines.push(`- ${rel.tag}${rel.name && rel.name !== rel.tag ? ` (${rel.name})` : ""}${rel.publishedAt ? ` [${rel.publishedAt.slice(0, 10)}]` : ""}`);
      if (rel.bodyExcerpt) lines.push(`  ${rel.bodyExcerpt.slice(0, 260)}`);
    }
  }

  if (cmp) {
    lines.push(
      "",
      `Compare Diff (${cmp.base} -> ${cmp.head}): ${cmp.totalCommits} commits, ${cmp.filesChanged} files changed (+${cmp.additions} / -${cmp.deletions})`,
      cmp.topDirectories && cmp.topDirectories.length ? `Most Active Directories: ${cmp.topDirectories.join(", ")}` : "",
      cmp.keyFiles && cmp.keyFiles.length ? `Key Changed Files: ${cmp.keyFiles.join(", ")}` : ""
    );
  }

  if (hi.breaking.length || hi.features.length || hi.fixes.length || hi.other.length) {
    lines.push("", "Categorized Update Highlights:");
    if (hi.breaking.length) lines.push("Breaking:", ...hi.breaking.slice(0, 5).map((b) => `  ! ${b}`));
    if (hi.features.length) lines.push("Features:", ...hi.features.slice(0, 6).map((f) => `  + ${f}`));
    if (hi.fixes.length) lines.push("Fixes:", ...hi.fixes.slice(0, 6).map((f) => `  * ${f}`));
    if (!hi.features.length && hi.other.length) lines.push("Changes:", ...hi.other.slice(0, 6).map((o) => `  - ${o}`));
  }

  if (commits.length) {
    lines.push("", "Recent Commits:");
    for (const c of commits.slice(0, 8)) {
      lines.push(`- [${c.shortSha}] ${c.message}${c.date ? ` (${c.date.slice(0, 10)})` : ""}`);
    }
  }

  const hintKeys = Object.keys(hints);
  if (hintKeys.length) {
    lines.push("", `Suggested Pronunciation Overrides: ${hintKeys.map((k) => `${k} -> "${hints[k]}"`).join(", ")}`);
  }

  return lines.filter((x) => x !== null && x !== undefined).join("\n");
}

function formatGitHubBrief(inspectionOrList, { mode = "overview", focus = "" } = {}) {
  if (Array.isArray(inspectionOrList)) {
    const header = [
      `GitHub Multi-Repo Digest (${inspectionOrList.length} repositories)`,
      focus ? `Digest Theme / Goal: ${focus}` : "",
      "",
    ]
      .filter(Boolean)
      .join("\n");
    const sections = inspectionOrList.map((insp, idx) => `=== Repo ${idx + 1} ===\n${formatSingleBrief(insp, { mode, focus })}`);
    return `${header}\n${sections.join("\n\n")}`;
  }
  return formatSingleBrief(inspectionOrList || {}, { mode, focus });
}

function sanitizeWatchItem(raw = {}) {
  const parsed = parseGitHubRepoInput(raw.slug || raw.url || raw.repo || "");
  return {
    slug: parsed.slug,
    url: parsed.url,
    mode: normalizeGitHubMode(raw.mode, "changelog"),
    focus: String(raw.focus || "").trim().slice(0, 200),
    lastSeenTag: String(raw.lastSeenTag || "").trim(),
    lastSeenSha: String(raw.lastSeenSha || "").trim(),
    lastCheckedAt: raw.lastCheckedAt || null,
    lastProjectId: String(raw.lastProjectId || "").trim(),
  };
}

function sanitizeGitHubConfig(raw = {}, prev = DEFAULT_GITHUB_CONFIG) {
  const base = { ...DEFAULT_GITHUB_CONFIG, ...(prev || {}) };
  const nextPrivacy = ["private", "unlisted", "public"].includes(raw.privacyStatus)
    ? raw.privacyStatus
    : base.privacyStatus || "unlisted";

  const watchlist = [];
  const seenWatch = new Set();
  const rawWatch = Array.isArray(raw.watchlist) ? raw.watchlist : Array.isArray(base.watchlist) ? base.watchlist : [];
  for (const item of rawWatch) {
    try {
      const clean = sanitizeWatchItem(item);
      const key = clean.slug.toLowerCase();
      if (seenWatch.has(key)) continue;
      seenWatch.add(key);
      watchlist.push(clean);
    } catch {}
  }

  return {
    mode: normalizeGitHubMode(raw.mode !== undefined ? raw.mode : base.mode, "overview"),
    formats: raw.formats !== undefined ? normalizeFormats(raw.formats) : normalizeFormats(base.formats),
    voiceMode: raw.voiceMode === "kokoro" ? "kokoro" : raw.voiceMode === "cloned" ? "cloned" : base.voiceMode || "cloned",
    voiceId: raw.voiceId !== undefined ? String(raw.voiceId || "").trim() : String(base.voiceId || ""),
    accountId: raw.accountId !== undefined ? String(raw.accountId || "").trim() : String(base.accountId || ""),
    privacyStatus: nextPrivacy,
    allowPublic: raw.allowPublic !== undefined ? Boolean(raw.allowPublic) : nextPrivacy === "public" ? Boolean(base.allowPublic) : false,
    autoPublish: raw.autoPublish !== undefined ? Boolean(raw.autoPublish) : Boolean(base.autoPublish),
    minAuditScore: Math.max(50, Math.min(100, Number(raw.minAuditScore ?? base.minAuditScore ?? 80) || 80)),
    watchlist: watchlist.slice(0, 50),
    history: Array.isArray(raw.history) ? raw.history.slice(0, 30) : Array.isArray(base.history) ? base.history.slice(0, 30) : [],
  };
}

function createGitHubPipeline({
  store,
  voiceClient,
  agy,
  youtube,
  videoConfigPath,
  fetchFn = globalThis.fetch,
  getCreatorBrand = null,
  githubToken = null,
} = {}) {
  function ghHeaders() {
    const token = String(githubToken || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "").trim();
    const headers = {
      Accept: "application/vnd.github+json",
      "User-Agent": "PocketCloudVideoStudio/1.0",
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  }

  async function ghGetJson(url, { required = false, label = "GitHub API" } = {}) {
    const res = await fetchFn(url, {
      headers: ghHeaders(),
      signal: AbortSignal.timeout(12000),
    });
    if (!res || !res.ok) {
      const status = res ? res.status : 500;
      if (status === 404 && required) {
        throw Object.assign(new Error(`${label}: repository or resource not found (404)`), { statusCode: 404 });
      }
      if (status === 403 && required) {
        const rem = res.headers && typeof res.headers.get === "function" ? res.headers.get("x-ratelimit-remaining") : "";
        const hint = rem === "0" ? " (GitHub API rate limit reached — set GITHUB_TOKEN to raise limit)" : "";
        throw Object.assign(new Error(`${label}: forbidden HTTP 403${hint}`), { statusCode: 403 });
      }
      if (required) {
        throw Object.assign(new Error(`${label}: HTTP ${status}`), { statusCode: status >= 400 ? status : 502 });
      }
      return null;
    }
    return res.json();
  }

  function getConfig() {
    const fileCfg = loadVideoConfig(videoConfigPath);
    return sanitizeGitHubConfig(fileCfg.githubPipeline || {}, DEFAULT_GITHUB_CONFIG);
  }

  function updateConfig(patch = {}) {
    const current = getConfig();
    const next = sanitizeGitHubConfig(patch, current);
    saveVideoConfig({ githubPipeline: next }, videoConfigPath);
    return next;
  }

  async function inspectRepo({
    repo,
    mode = "overview",
    fromRef = "",
    toRef = "",
    maxCommits = 20,
    maxReleases = 5,
  } = {}) {
    const cleanMode = normalizeGitHubMode(mode, "overview");
    const parsed = parseGitHubRepoInput(repo);
    const apiBase = `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`;
    const warnings = [];

    const repoData = await ghGetJson(apiBase, { required: true, label: `GitHub repo ${parsed.slug}` });
    const defaultBranch = String((repoData && repoData.default_branch) || "main");

    const [langRes, readmeRes, contentsRes, releasesRes, commitsRes] = await Promise.allSettled([
      ghGetJson(`${apiBase}/languages`, { label: "languages" }),
      ghGetJson(`${apiBase}/readme`, { label: "readme" }),
      ghGetJson(`${apiBase}/contents`, { label: "contents" }),
      ghGetJson(`${apiBase}/releases?per_page=${Math.max(1, Math.min(10, Number(maxReleases) || 5))}`, { label: "releases" }),
      ghGetJson(`${apiBase}/commits?per_page=${Math.max(1, Math.min(30, Number(maxCommits) || 20))}`, { label: "commits" }),
    ]);

    const languages = langRes.status === "fulfilled" && langRes.value && typeof langRes.value === "object" ? langRes.value : {};
    if (langRes.status === "rejected") warnings.push(`languages: ${langRes.reason.message}`);

    let readmeMarkdown = "";
    if (readmeRes.status === "fulfilled" && readmeRes.value && readmeRes.value.content) {
      try {
        readmeMarkdown = Buffer.from(String(readmeRes.value.content).replace(/\s+/g, ""), "base64").toString("utf8");
      } catch {}
    } else if (readmeRes.status === "rejected") {
      warnings.push(`readme: ${readmeRes.reason.message}`);
    }
    const readme = extractReadmeDigest(readmeMarkdown);

    const topDirs = [];
    const keyFiles = [];
    if (contentsRes.status === "fulfilled" && Array.isArray(contentsRes.value)) {
      for (const entry of contentsRes.value) {
        if (!entry || !entry.name) continue;
        if (entry.type === "dir" && topDirs.length < 12) topDirs.push(entry.name);
        else if (entry.type === "file" && keyFiles.length < 12) keyFiles.push(entry.name);
      }
    }

    const releases =
      releasesRes.status === "fulfilled" && Array.isArray(releasesRes.value)
        ? releasesRes.value.map((rel) => ({
            tag: String(rel.tag_name || rel.name || "").trim(),
            name: String(rel.name || rel.tag_name || "").trim(),
            publishedAt: rel.published_at || rel.created_at || null,
            url: rel.html_url || `${parsed.url}/releases/tag/${encodeURIComponent(rel.tag_name || "")}`,
            prerelease: Boolean(rel.prerelease),
            body: String(rel.body || ""),
            bodyExcerpt: String(rel.body || "").replace(/\s+/g, " ").trim().slice(0, 420),
          }))
        : [];

    const commits =
      commitsRes.status === "fulfilled" && Array.isArray(commitsRes.value)
        ? commitsRes.value.map((c) => {
            const msg = String((c.commit && c.commit.message) || "").split(/\r?\n/)[0].trim();
            return {
              sha: String(c.sha || ""),
              shortSha: String(c.sha || "").slice(0, 7),
              message: msg,
              author: String((c.commit && c.commit.author && c.commit.author.name) || (c.author && c.author.login) || ""),
              date: (c.commit && c.commit.author && c.commit.author.date) || null,
              url: c.html_url || "",
            };
          })
        : [];

    let cmpBase = String(fromRef || parsed.compareBase || "").trim();
    let cmpHead = String(toRef || parsed.compareHead || parsed.tag || "").trim();
    if (!cmpBase && cleanMode === "changelog") {
      if (releases.length >= 2) {
        cmpBase = releases[1].tag;
        if (!cmpHead) cmpHead = releases[0].tag;
      } else if (releases.length === 1) {
        cmpBase = releases[0].tag;
        if (!cmpHead) cmpHead = defaultBranch;
      }
    } else if (cmpBase && !cmpHead) {
      cmpHead = releases[0] ? releases[0].tag : defaultBranch;
    }

    let compare = null;
    if (cmpBase && cmpHead && cmpBase !== cmpHead) {
      try {
        const cmpData = await ghGetJson(
          `${apiBase}/compare/${encodeURIComponent(cmpBase)}...${encodeURIComponent(cmpHead)}`,
          { label: "compare" }
        );
        if (cmpData && typeof cmpData === "object") {
          const files = Array.isArray(cmpData.files) ? cmpData.files : [];
          let additions = 0;
          let deletions = 0;
          const dirCounts = new Map();
          for (const f of files) {
            additions += Number(f.additions) || 0;
            deletions += Number(f.deletions) || 0;
            const seg = String(f.filename || "").split("/")[0] || ".";
            dirCounts.set(seg, (dirCounts.get(seg) || 0) + 1);
          }
          const topChangedDirs = Array.from(dirCounts.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 6)
            .map(([d]) => d);
          const cmpCommits = Array.isArray(cmpData.commits)
            ? cmpData.commits.slice(0, 20).map((c) => ({
                sha: String(c.sha || ""),
                shortSha: String(c.sha || "").slice(0, 7),
                message: String((c.commit && c.commit.message) || "").split(/\r?\n/)[0].trim(),
                date: (c.commit && c.commit.author && c.commit.author.date) || null,
              }))
            : [];
          compare = {
            base: cmpBase,
            head: cmpHead,
            url: cmpData.html_url || `${parsed.url}/compare/${encodeURIComponent(cmpBase)}...${encodeURIComponent(cmpHead)}`,
            totalCommits: Number(cmpData.total_commits) || cmpCommits.length,
            filesChanged: files.length,
            additions,
            deletions,
            topDirectories: topChangedDirs,
            keyFiles: files.slice(0, 8).map((f) => f.filename),
            commits: cmpCommits,
          };
        }
      } catch (err) {
        warnings.push(`compare: ${err.message}`);
      }
    }

    const highlightSources = [];
    if (releases.length && releases[0].body) highlightSources.push(releases[0].body);
    if (compare && Array.isArray(compare.commits) && compare.commits.length) {
      highlightSources.push(compare.commits.map((c) => `- ${c.message}`).join("\n"));
    } else if (commits.length) {
      highlightSources.push(commits.slice(0, 12).map((c) => `- ${c.message}`).join("\n"));
    }
    const highlights = parseChangelogBullets(highlightSources.join("\n"));

    const repoOut = {
      owner: parsed.owner,
      name: parsed.repo,
      slug: (repoData && repoData.full_name) || parsed.slug,
      url: (repoData && repoData.html_url) || parsed.url,
      homepage: String((repoData && repoData.homepage) || "").trim(),
      description: String((repoData && repoData.description) || "").trim(),
      stars: Number(repoData && repoData.stargazers_count) || 0,
      forks: Number(repoData && repoData.forks_count) || 0,
      openIssues: Number(repoData && repoData.open_issues_count) || 0,
      language: String((repoData && repoData.language) || "").trim(),
      license: String((repoData && repoData.license && repoData.license.spdx_id) || "").trim(),
      topics: Array.isArray(repoData && repoData.topics) ? repoData.topics.slice(0, 12) : [],
      defaultBranch,
      pushedAt: (repoData && repoData.pushed_at) || null,
    };

    const inspection = {
      ok: true,
      mode: cleanMode,
      fetchedAt: new Date().toISOString(),
      repo: repoOut,
      structure: { languages, topDirs, keyFiles },
      readme,
      releases,
      commits,
      compare,
      highlights,
      warnings,
    };
    inspection.pronunciationHints = extractPronunciationHints(inspection);
    return inspection;
  }

  async function inspectMultipleRepos({ repos = [], mode = "digest" } = {}) {
    const rawList = Array.isArray(repos)
      ? repos
      : String(repos || "")
          .split(/[\r\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean);
    const list = rawList.slice(0, 8);
    if (!list.length) {
      throw Object.assign(new Error("At least one GitHub repository is required"), { statusCode: 400 });
    }
    const settled = await Promise.allSettled(list.map((r) => inspectRepo({ repo: r, mode })));
    const inspections = [];
    const warnings = [];
    for (let i = 0; i < settled.length; i++) {
      if (settled[i].status === "fulfilled") {
        inspections.push(settled[i].value);
      } else {
        warnings.push(`${list[i]}: ${settled[i].reason ? settled[i].reason.message : String(settled[i].reason)}`);
      }
    }
    if (!inspections.length) {
      throw Object.assign(new Error(`Could not inspect any GitHub repository: ${warnings.join("; ")}`), {
        statusCode: 404,
      });
    }
    return {
      ok: true,
      mode: normalizeGitHubMode(mode, "digest"),
      inspections,
      warnings,
    };
  }

  function addWatchRepo({ repo, mode = "changelog", focus = "" } = {}) {
    const cfg = getConfig();
    const entry = sanitizeWatchItem({ repo, mode, focus });
    const nextList = cfg.watchlist.filter((w) => w.slug.toLowerCase() !== entry.slug.toLowerCase());
    nextList.unshift(entry);
    return updateConfig({ watchlist: nextList });
  }

  function removeWatchRepo(slugOrUrl) {
    const cfg = getConfig();
    let targetSlug = String(slugOrUrl || "").trim().toLowerCase();
    try {
      targetSlug = parseGitHubRepoInput(slugOrUrl).slug.toLowerCase();
    } catch {}
    const nextList = cfg.watchlist.filter((w) => w.slug.toLowerCase() !== targetSlug);
    return updateConfig({ watchlist: nextList });
  }

  async function checkWatchlistUpdates() {
    const cfg = getConfig();
    const checkedAt = new Date().toISOString();
    const settled = await Promise.allSettled(
      cfg.watchlist.map(async (item) => {
        const parsed = parseGitHubRepoInput(item.slug);
        const apiBase = `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`;
        const [relRes, comRes] = await Promise.allSettled([
          ghGetJson(`${apiBase}/releases?per_page=1`, { label: "releases" }),
          ghGetJson(`${apiBase}/commits?per_page=1`, { label: "commits" }),
        ]);
        const latestRel = relRes.status === "fulfilled" && Array.isArray(relRes.value) ? relRes.value[0] : null;
        const latestCom = comRes.status === "fulfilled" && Array.isArray(comRes.value) ? comRes.value[0] : null;
        const latestTag = latestRel ? String(latestRel.tag_name || latestRel.name || "").trim() : "";
        const latestSha = latestCom ? String(latestCom.sha || "").trim() : "";
        const latestCommitMessage = latestCom && latestCom.commit ? String(latestCom.commit.message || "").split(/\r?\n/)[0].trim() : "";
        const latestCommitDate = latestCom && latestCom.commit && latestCom.commit.author ? latestCom.commit.author.date : null;

        let hasUpdate = false;
        let reason = "up-to-date";
        if (latestTag && item.lastSeenTag && latestTag !== item.lastSeenTag) {
          hasUpdate = true;
          reason = `new-release:${item.lastSeenTag}->${latestTag}`;
        } else if (latestSha && item.lastSeenSha && latestSha !== item.lastSeenSha) {
          hasUpdate = true;
          reason = `new-commits:${item.lastSeenSha.slice(0, 7)}->${latestSha.slice(0, 7)}`;
        } else if (!item.lastSeenTag && !item.lastSeenSha && (latestTag || latestSha)) {
          hasUpdate = true;
          reason = latestTag ? `initial-release:${latestTag}` : `initial-commit:${latestSha.slice(0, 7)}`;
        }
        return {
          slug: item.slug,
          url: item.url,
          mode: item.mode,
          focus: item.focus,
          latestTag,
          latestSha,
          latestCommitMessage,
          latestCommitDate,
          hasUpdate,
          reason,
        };
      })
    );

    const items = [];
    const warnings = [];
    for (let i = 0; i < settled.length; i++) {
      if (settled[i].status === "fulfilled") {
        items.push(settled[i].value);
      } else {
        warnings.push(`${cfg.watchlist[i].slug}: ${settled[i].reason ? settled[i].reason.message : String(settled[i].reason)}`);
      }
    }

    const updatedWatchlist = cfg.watchlist.map((w) => ({ ...w, lastCheckedAt: checkedAt }));
    updateConfig({ watchlist: updatedWatchlist });
    return { ok: true, checkedAt, items, warnings };
  }

  async function resolveVoiceChoice(cfg) {
    let voiceMode = cfg.voiceMode === "kokoro" ? "kokoro" : "cloned";
    let voiceId = String(cfg.voiceId || "").trim();
    if (voiceMode === "cloned" && !voiceId && voiceClient && typeof voiceClient.listVoices === "function") {
      try {
        const vData = await voiceClient.listVoices();
        const cloned = Array.isArray(vData && vData.cloned) ? vData.cloned : [];
        if (cloned.length > 0) {
          voiceId = cloned[0].id;
        } else {
          voiceMode = "kokoro";
          voiceId = "am_michael";
        }
      } catch {
        voiceMode = "kokoro";
        voiceId = "am_michael";
      }
    }
    if (voiceMode === "kokoro" && !voiceId) {
      voiceId = "am_michael";
    }
    return { voiceMode, voiceId };
  }

  async function triggerRun({
    repo,
    repos,
    mode,
    fromRef = "",
    toRef = "",
    focus = "",
    formats,
    voiceMode,
    voiceId,
    accountId,
    privacyStatus,
    allowPublic,
    autoPublish,
    dryRun = false,
    model = null,
  } = {}) {
    const cfg = getConfig();
    const runCfg = sanitizeGitHubConfig(
      {
        mode: mode !== undefined ? mode : cfg.mode,
        formats: formats !== undefined ? formats : cfg.formats,
        voiceMode: voiceMode !== undefined ? voiceMode : cfg.voiceMode,
        voiceId: voiceId !== undefined ? voiceId : cfg.voiceId,
        accountId: accountId !== undefined ? accountId : cfg.accountId,
        privacyStatus: privacyStatus !== undefined ? privacyStatus : cfg.privacyStatus,
        allowPublic: allowPublic !== undefined ? allowPublic : cfg.allowPublic,
        autoPublish: autoPublish !== undefined ? autoPublish : cfg.autoPublish,
      },
      cfg
    );

    const repoList = Array.isArray(repos)
      ? repos.map((s) => String(s || "").trim()).filter(Boolean)
      : typeof repos === "string"
        ? repos
            .split(/[\r\n,]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    const multiLines =
      !repoList.length && typeof repo === "string" && /[\r\n,]/.test(repo)
        ? repo
            .split(/[\r\n,]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    const effectiveList = repoList.length ? repoList : multiLines;
    const isDigest = runCfg.mode === "digest" || effectiveList.length > 1;

    let inspection = null;
    let inspections = null;
    if (isDigest) {
      const targetRepos = effectiveList.length ? effectiveList : repo ? [repo] : [];
      const batch = await inspectMultipleRepos({ repos: targetRepos, mode: runCfg.mode });
      inspections = batch.inspections;
      inspection = inspections[0];
    } else {
      const targetRepo = effectiveList[0] || repo;
      inspection = await inspectRepo({ repo: targetRepo, mode: runCfg.mode, fromRef, toRef });
    }

    const cleanFocus = String(focus || "").trim();
    const brief = formatGitHubBrief(isDigest ? inspections : inspection, { mode: runCfg.mode, focus: cleanFocus });

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        mode: runCfg.mode,
        config: runCfg,
        inspection,
        inspections,
        brief,
      };
    }

    const resolvedVoice = await resolveVoiceChoice(runCfg);
    const brand = typeof getCreatorBrand === "function" ? getCreatorBrand({}) : null;
    const ytStatus = youtube && typeof youtube.getStatus === "function" ? youtube.getStatus(runCfg.accountId) : {};
    const targetAccountId = runCfg.accountId || ytStatus.defaultAccountId || ytStatus.accountId || "";

    const primary = inspection.repo;
    const dateSlug = formatDateSlug();
    const modeLabel =
      runCfg.mode === "changelog"
        ? "Update Changelog"
        : runCfg.mode === "coach"
          ? "Hands-On Guide"
          : runCfg.mode === "digest"
            ? "GitHub Digest"
            : "Repo Breakdown";

    const links = [];
    if (isDigest && inspections) {
      for (const insp of inspections.slice(0, 5)) {
        links.push({ label: `${insp.repo.slug} (GitHub)`, url: insp.repo.url });
      }
    } else {
      links.push({ label: `${primary.slug} on GitHub`, url: primary.url });
      if (inspection.compare && inspection.compare.url) {
        links.push({ label: `Diff ${inspection.compare.base}...${inspection.compare.head}`, url: inspection.compare.url });
      } else if (inspection.releases && inspection.releases[0] && inspection.releases[0].url) {
        links.push({ label: `Release ${inspection.releases[0].tag}`, url: inspection.releases[0].url });
      }
      if (primary.homepage && /^https?:\/\//i.test(primary.homepage)) {
        links.push({ label: `${primary.name} Homepage`, url: primary.homepage });
      }
    }

    const effectiveRepoUrl = isDigest ? (brand && brand.repoUrl) || primary.url : primary.url;
    const runs = [];

    for (const fmt of runCfg.formats) {
      const kindSlug = fmt === "9:16" ? "short" : "long";
      const baseId = isDigest
        ? `gh-digest-${dateSlug}-${kindSlug}`
        : `gh-${slugifyPart(primary.owner, 14)}-${slugifyPart(primary.name, 20)}-${runCfg.mode}-${kindSlug}`;
      let projectId = baseId.slice(0, 60);
      if (store && typeof store.getProject === "function" && store.getProject(projectId)) {
        projectId = `${baseId.slice(0, 50)}-${Date.now().toString(36).slice(-5)}`;
      }
      const title = isDigest
        ? `${inspections.map((i) => i.repo.name).slice(0, 3).join(" + ")} — ${modeLabel}`.slice(0, 100)
        : `${primary.name}: ${modeLabel}${inspection.releases[0] && runCfg.mode === "changelog" ? ` (${inspection.releases[0].tag})` : ""}`.slice(0, 100);

      const project = store.createProject({
        id: projectId,
        title,
        topic: isDigest ? `GitHub Digest: ${inspections.map((i) => i.repo.slug).join(", ")}` : `${primary.slug} (${runCfg.mode})`,
        ramble: brief,
        format: fmt,
        voiceMode: resolvedVoice.voiceMode,
        voiceId: resolvedVoice.voiceId,
        repoUrl: effectiveRepoUrl,
      });

      if (typeof store.updateMeta === "function") {
        const tagSet = new Set(["GitHub", "OpenSource", modeLabel.replace(/\s+/g, "")]);
        if (primary.language) tagSet.add(primary.language.replace(/[^a-zA-Z0-9]/g, ""));
        for (const t of (primary.topics || []).slice(0, 3)) {
          const cleanT = String(t || "").replace(/[^a-zA-Z0-9]/g, "");
          if (cleanT) tagSet.add(cleanT);
        }
        tagSet.add(fmt === "9:16" ? "Shorts" : "DeveloperTools");

        store.updateMeta(project.id, {
          description: isDigest
            ? `GitHub repository digest covering ${inspections.map((i) => i.repo.slug).join(", ")}.`
            : `${primary.description || primary.slug} — ${modeLabel} (${fmt}).`,
          repoUrl: effectiveRepoUrl,
          links,
          tags: Array.from(tagSet).slice(0, 10),
          githubSource: {
            mode: runCfg.mode,
            focus: cleanFocus,
            repos: isDigest ? inspections.map((i) => i.repo.slug) : [primary.slug],
            latestTag: (inspection.releases[0] && inspection.releases[0].tag) || "",
            latestSha: (inspection.commits[0] && inspection.commits[0].sha) || "",
            compare: inspection.compare ? `${inspection.compare.base}...${inspection.compare.head}` : "",
            inspectedAt: inspection.fetchedAt,
          },
        });
      }

      const agyRun = await agy.startGitHubRepoVideo({
        project,
        inspection,
        inspections,
        mode: runCfg.mode,
        focus: cleanFocus,
        format: fmt,
        accountId: targetAccountId,
        privacyStatus: runCfg.privacyStatus,
        allowPublic: runCfg.allowPublic,
        autoPublish: runCfg.autoPublish,
        minAuditScore: runCfg.minAuditScore,
        model,
      });

      runs.push({
        format: fmt,
        projectId: project.id,
        title: project.title,
        runId: agyRun.runId,
        agySessionId: agyRun.agySessionId || null,
      });
    }

    const nowIso = new Date().toISOString();
    const seenMap = new Map();
    for (const insp of isDigest ? inspections : [inspection]) {
      seenMap.set(insp.repo.slug.toLowerCase(), {
        tag: (insp.releases[0] && insp.releases[0].tag) || "",
        sha: (insp.commits[0] && insp.commits[0].sha) || "",
        projectId: (runs[0] && runs[0].projectId) || "",
      });
    }
    const nextWatchlist = cfg.watchlist.map((w) => {
      const hit = seenMap.get(w.slug.toLowerCase());
      if (!hit) return w;
      return {
        ...w,
        lastSeenTag: hit.tag || w.lastSeenTag,
        lastSeenSha: hit.sha || w.lastSeenSha,
        lastProjectId: hit.projectId || w.lastProjectId,
        lastCheckedAt: nowIso,
      };
    });

    const runRecord = {
      id: `github-${Date.now()}`,
      startedAt: nowIso,
      mode: runCfg.mode,
      repos: isDigest ? inspections.map((i) => i.repo.slug) : [primary.slug],
      formats: runCfg.formats,
      accountId: targetAccountId || null,
      privacyStatus: runCfg.privacyStatus,
      runs,
    };

    const nextHistory = [runRecord, ...(cfg.history || [])].slice(0, 30);
    saveVideoConfig(
      {
        githubPipeline: {
          ...cfg,
          watchlist: nextWatchlist,
          history: nextHistory,
        },
      },
      videoConfigPath
    );

    if (store && store.emitter) {
      store.emitter.emit("github", runRecord);
    }

    return {
      ok: true,
      dryRun: false,
      mode: runCfg.mode,
      run: runRecord,
      inspection,
      inspections,
    };
  }

  return {
    getConfig,
    updateConfig,
    inspectRepo,
    inspectMultipleRepos,
    addWatchRepo,
    removeWatchRepo,
    checkWatchlistUpdates,
    triggerRun,
  };
}

module.exports = {
  GITHUB_MODES,
  DEFAULT_GITHUB_CONFIG,
  parseGitHubRepoInput,
  parseChangelogBullets,
  extractReadmeDigest,
  extractPronunciationHints,
  formatGitHubBrief,
  createGitHubPipeline,
};
