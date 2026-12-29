"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  GITHUB_MODES,
  DEFAULT_GITHUB_CONFIG,
  parseGitHubRepoInput,
  parseChangelogBullets,
  extractReadmeDigest,
  extractPronunciationHints,
  formatGitHubBrief,
  createGitHubPipeline,
} = require("../lib/github-pipeline");
const { createProjectStore } = require("../lib/project-store");
const StageKit = require("../public/vendor/stage-kit");
const { createVideoStudioApp } = require("../server");

function makeMockGitHubFetch(overrides = {}) {
  const calls = [];
  const defaultRepo = {
    full_name: "acme/turbo-cli",
    name: "turbo-cli",
    html_url: "https://github.com/acme/turbo-cli",
    homepage: "https://turbo-cli.dev",
    description: "Fast SQLite-backed CLI for local workflows",
    stargazers_count: 1420,
    forks_count: 88,
    open_issues_count: 12,
    language: "TypeScript",
    license: { spdx_id: "MIT" },
    topics: ["cli", "sqlite", "wasm"],
    default_branch: "main",
    pushed_at: "2026-12-14T12:00:00Z",
  };
  const defaultReadme = [
    "[![CI](https://img.shields.io/badge/ci-pass-green)](https://github.com/acme/turbo-cli)",
    "# Turbo CLI",
    "",
    "Turbo CLI turns local SQLite databases into instant typed APIs with zero config.",
    "",
    "## Quickstart",
    "```bash",
    "$ npx turbo-cli init",
    "$ turbo-cli dev --port 4000",
    "```",
  ].join("\n");

  const defaultReleases = [
    {
      tag_name: "v1.5.0",
      name: "v1.5.0 — WAL Cache & Streaming",
      published_at: "2026-12-14T10:00:00Z",
      html_url: "https://github.com/acme/turbo-cli/releases/tag/v1.5.0",
      prerelease: false,
      body: [
        "### Highlights",
        "- feat: added SQLite WAL streaming mode",
        "- fix: resolved crash on empty YAML config",
        "- breaking: dropped legacy Node 16 support",
      ].join("\n"),
    },
    {
      tag_name: "v1.4.0",
      name: "v1.4.0",
      published_at: "2026-11-20T10:00:00Z",
      html_url: "https://github.com/acme/turbo-cli/releases/tag/v1.4.0",
      prerelease: false,
      body: "- feat: initial plugin API",
    },
  ];

  const defaultCommits = [
    {
      sha: "abcdef1234567890",
      commit: { message: "feat: add streaming WAL adapter\n\nLonger body", author: { name: "Ada", date: "2026-12-14T09:00:00Z" } },
      html_url: "https://github.com/acme/turbo-cli/commit/abcdef1",
    },
    {
      sha: "1234567890abcdef",
      commit: { message: "fix: guard empty config", author: { name: "Bob", date: "2026-12-13T09:00:00Z" } },
      html_url: "https://github.com/acme/turbo-cli/commit/1234567",
    },
  ];

  const fetchFn = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, headers: init.headers || {} });
    if (typeof overrides.handler === "function") {
      const custom = await overrides.handler(u, init);
      if (custom) return custom;
    }
    const jsonRes = (data, status = 200) => ({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => "" },
      json: async () => data,
    });

    if (/\/repos\/[^/]+\/[^/]+$/.test(u)) {
      const m = /\/repos\/([^/]+)\/([^/]+)$/.exec(u);
      const slug = `${m[1]}/${m[2]}`;
      return jsonRes({
        ...defaultRepo,
        full_name: slug,
        name: m[2],
        html_url: `https://github.com/${slug}`,
      });
    }
    if (u.endsWith("/languages")) return jsonRes({ TypeScript: 82000, Rust: 18000 });
    if (u.endsWith("/readme")) {
      return jsonRes({ content: Buffer.from(defaultReadme, "utf8").toString("base64") });
    }
    if (u.endsWith("/contents")) {
      return jsonRes([
        { name: "src", type: "dir" },
        { name: "plugins", type: "dir" },
        { name: "package.json", type: "file" },
        { name: "README.md", type: "file" },
      ]);
    }
    if (u.includes("/releases")) return jsonRes(overrides.releases || defaultReleases);
    if (u.includes("/commits")) return jsonRes(overrides.commits || defaultCommits);
    if (u.includes("/compare/")) {
      return jsonRes({
        html_url: "https://github.com/acme/turbo-cli/compare/v1.4.0...v1.5.0",
        total_commits: 14,
        files: [
          { filename: "src/wal.ts", additions: 140, deletions: 12 },
          { filename: "src/config.ts", additions: 24, deletions: 18 },
          { filename: "test/wal.test.ts", additions: 88, deletions: 0 },
        ],
        commits: defaultCommits,
      });
    }
    return jsonRes({}, 404);
  };

  return { fetchFn, calls };
}

test("parseGitHubRepoInput handles slugs, full URLs, release tags, compare ranges, and invalid inputs", () => {
  const a = parseGitHubRepoInput("vercel/next.js");
  assert.equal(a.slug, "vercel/next.js");
  assert.equal(a.url, "https://github.com/vercel/next.js");

  const b = parseGitHubRepoInput("https://github.com/example/pocket-cloud.git");
  assert.equal(b.slug, "example/pocket-cloud");

  const c = parseGitHubRepoInput("https://github.com/acme/tool/releases/tag/v2.0.0");
  assert.equal(c.slug, "acme/tool");
  assert.equal(c.tag, "v2.0.0");

  const d = parseGitHubRepoInput("https://github.com/acme/tool/compare/v1.0.0...v2.0.0");
  assert.equal(d.compareBase, "v1.0.0");
  assert.equal(d.compareHead, "v2.0.0");

  const e = parseGitHubRepoInput("github.com/acme/tool/tree/release-1");
  assert.equal(e.slug, "acme/tool");
  assert.equal(e.tag, "release-1");

  assert.throws(() => parseGitHubRepoInput(""), /required/i);
  assert.throws(() => parseGitHubRepoInput("https://gitlab.com/acme/tool"), /github\.com/i);
  assert.throws(() => parseGitHubRepoInput("onlyone"), /expected owner\/repo/i);
});

test("parseChangelogBullets, extractReadmeDigest, extractPronunciationHints, and formatGitHubBrief", () => {
  const bullets = parseChangelogBullets(`
    ## What's Changed
    - feat: added streaming parser
    - fix: resolved memory leak on close
    - BREAKING: removed v1 config format
    - docs: updated examples
  `);
  assert.deepEqual(bullets.features, ["feat: added streaming parser"]);
  assert.deepEqual(bullets.fixes, ["fix: resolved memory leak on close"]);
  assert.deepEqual(bullets.breaking, ["BREAKING: removed v1 config format"]);
  assert.deepEqual(bullets.other, ["docs: updated examples"]);

  const digest = extractReadmeDigest(
    "[![ci](https://x/y.svg)](https://x)\n# My Tool\n\nFast local helper for developers everywhere.\n\n```bash\n$ npm install -g my-tool\n$ my-tool start\n```"
  );
  assert.match(digest.summary, /Fast local helper/);
  assert.deepEqual(digest.headings, ["My Tool"]);
  assert.deepEqual(digest.quickstartCommands, ["npm install -g my-tool", "my-tool start"]);

  const hints = extractPronunciationHints({
    repo: { slug: "acme/cli", name: "cli", description: "SQLite CLI with WASM and gRPC", topics: ["mcp"] },
    readme: { summary: "Runs YAML configs" },
  });
  assert.equal(hints.CLI, "C L I");
  assert.equal(hints.SQLite, "S Q Lite");
  assert.equal(hints.WASM, "wah-zum");
  assert.equal(hints.gRPC, "G R P C");
  assert.equal(hints.MCP, "M C P");
  assert.equal(hints.YAML, "yam-ul");

  const brief = formatGitHubBrief(
    {
      repo: { slug: "acme/cli", url: "https://github.com/acme/cli", description: "Tool", stars: 10, forks: 2 },
      structure: { languages: { TypeScript: 100 }, topDirs: ["src"], keyFiles: ["package.json"] },
      readme: digest,
      releases: [],
      commits: [],
      highlights: bullets,
      pronunciationHints: hints,
    },
    { mode: "coach", focus: "CLI flags" }
  );
  assert.match(brief, /Learning \/ Coaching Focus: CLI flags/);
  assert.match(brief, /npm install -g my-tool/);
  assert.match(brief, /Suggested Pronunciation Overrides/);
});

test("inspectRepo supports overview, auto release-diff changelog, partial failures, and 404/403 errors", async () => {
  const { fetchFn, calls } = makeMockGitHubFetch();
  const pipeline = createGitHubPipeline({ fetchFn, githubToken: "tok-123" });

  assert.ok(GITHUB_MODES.includes("changelog"));
  assert.equal(DEFAULT_GITHUB_CONFIG.privacyStatus, "unlisted");

  const overview = await pipeline.inspectRepo({ repo: "acme/turbo-cli", mode: "overview" });
  assert.equal(overview.repo.slug, "acme/turbo-cli");
  assert.equal(overview.repo.stars, 1420);
  assert.deepEqual(overview.structure.topDirs, ["src", "plugins"]);
  assert.equal(overview.compare, null);
  assert.ok(calls.some((c) => c.headers.Authorization === "Bearer tok-123"));

  const changelog = await pipeline.inspectRepo({ repo: "acme/turbo-cli", mode: "changelog" });
  assert.ok(changelog.compare);
  assert.equal(changelog.compare.base, "v1.4.0");
  assert.equal(changelog.compare.head, "v1.5.0");
  assert.equal(changelog.compare.filesChanged, 3);
  assert.equal(changelog.compare.additions, 252);
  assert.equal(changelog.compare.deletions, 30);
  assert.ok(changelog.highlights.breaking.length >= 1);

  const partialFetch = makeMockGitHubFetch({
    handler: async (u) => {
      if (u.endsWith("/readme")) return { ok: false, status: 404, headers: { get: () => "" }, json: async () => ({}) };
      return null;
    },
  });
  const partialPipeline = createGitHubPipeline({ fetchFn: partialFetch.fetchFn });
  const partialRes = await partialPipeline.inspectRepo({ repo: "acme/turbo-cli", mode: "overview" });
  assert.equal(partialRes.ok, true);
  assert.equal(partialRes.readme.summary, "");

  const err404Pipeline = createGitHubPipeline({
    fetchFn: async () => ({ ok: false, status: 404, headers: { get: () => "" }, json: async () => ({}) }),
  });
  await assert.rejects(() => err404Pipeline.inspectRepo({ repo: "acme/missing" }), /not found \(404\)/i);

  const err403Pipeline = createGitHubPipeline({
    fetchFn: async () => ({
      ok: false,
      status: 403,
      headers: { get: (h) => (h.toLowerCase() === "x-ratelimit-remaining" ? "0" : "") },
      json: async () => ({}),
    }),
  });
  await assert.rejects(() => err403Pipeline.inspectRepo({ repo: "acme/rate-limited" }), /rate limit/i);
});

test("inspectMultipleRepos, triggerRun, and watchlist tracking work end-to-end", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-gh-"));
  try {
    const dataDir = path.join(tmp, "data");
    const videoConfigPath = path.join(tmp, "video-config.json");
    const store = createProjectStore({ dataDir });
    const { fetchFn } = makeMockGitHubFetch();

    const agyCalls = [];
    const agy = {
      async startGitHubRepoVideo(opts) {
        agyCalls.push(opts);
        return { ok: true, runId: `run-${agyCalls.length}`, agySessionId: `sess-${agyCalls.length}` };
      },
    };
    const voiceClient = {
      async listVoices() {
        return { cloned: [{ id: "narrator-1", name: "Narrator" }], kokoro: [] };
      },
    };
    const youtube = { getStatus: () => ({ defaultAccountId: "yt-main" }) };

    const pipeline = createGitHubPipeline({
      store,
      voiceClient,
      agy,
      youtube,
      videoConfigPath,
      fetchFn,
      getCreatorBrand: () => ({ repoUrl: "https://github.com/example/pocket-cloud" }),
    });

    const batch = await pipeline.inspectMultipleRepos({ repos: ["acme/alpha", "acme/beta"], mode: "digest" });
    assert.equal(batch.inspections.length, 2);

    const dry = await pipeline.triggerRun({ repo: "acme/turbo-cli", mode: "coach", focus: "WAL internals", dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.match(dry.brief, /WAL internals/);
    assert.equal(agyCalls.length, 0);

    pipeline.addWatchRepo({ repo: "acme/turbo-cli", mode: "changelog", focus: "releases" });
    assert.equal(pipeline.getConfig().watchlist.length, 1);

    const live = await pipeline.triggerRun({
      repo: "acme/turbo-cli",
      mode: "changelog",
      formats: ["16:9", "9:16"],
    });
    assert.equal(live.dryRun, false);
    assert.equal(live.run.runs.length, 2);
    assert.equal(agyCalls.length, 2);

    const proj = store.getProject(live.run.runs[0].projectId);
    assert.equal(proj.repoUrl, "https://github.com/acme/turbo-cli");
    assert.ok(proj.links.some((l) => l.url === "https://github.com/acme/turbo-cli"));
    assert.equal(proj.githubSource.mode, "changelog");
    assert.equal(proj.githubSource.latestTag, "v1.5.0");

    // Watchlist should record latest seen tag/sha after run
    const afterWatch = pipeline.getConfig().watchlist[0];
    assert.equal(afterWatch.lastSeenTag, "v1.5.0");
    assert.equal(afterWatch.lastSeenSha, "abcdef1234567890");

    // Up-to-date check
    const checkSame = await pipeline.checkWatchlistUpdates();
    assert.equal(checkSame.items[0].hasUpdate, false);

    // Simulate new release tag on GitHub -> checkWatchlistUpdates detects update
    const updatedFetch = makeMockGitHubFetch({
      releases: [{ tag_name: "v1.6.0", name: "v1.6.0" }],
    }).fetchFn;
    const pipelineNext = createGitHubPipeline({ store, voiceClient, agy, youtube, videoConfigPath, fetchFn: updatedFetch });
    const checkUpd = await pipelineNext.checkWatchlistUpdates();
    assert.equal(checkUpd.items[0].hasUpdate, true);
    assert.match(checkUpd.items[0].reason, /new-release:v1\.5\.0->v1\.6\.0/);

    const afterDel = pipelineNext.removeWatchRepo("acme/turbo-cli");
    assert.equal(afterDel.watchlist.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("StageKit GitHub motion helpers render deterministic markup and step animations without inline style attributes", () => {
  const cardHtml = StageKit.repoCardHtml({
    slug: "acme/turbo-cli",
    description: "Fast SQLite CLI",
    stars: 2500,
    forks: 120,
    language: "TypeScript",
    tag: "v1.5.0",
    license: "MIT",
  });
  assert.match(cardHtml, /sk-repo-card/);
  assert.match(cardHtml, /acme\/turbo-cli/);
  assert.doesNotMatch(cardHtml, /\sstyle=/i);

  const diffHtml = StageKit.diffViewerHtml({
    filename: "src/wal.ts",
    lines: [" const a = 1;", "-const cache = false;", "+const cache = true;"],
  });
  assert.match(diffHtml, /sk-diff-box/);
  assert.match(diffHtml, /\+1/);
  assert.match(diffHtml, /-1/);
  assert.doesNotMatch(diffHtml, /\sstyle=/i);

  const tlHtml = StageKit.releaseTimelineHtml({
    items: [
      { tag: "v1.4.0", date: "2026-11-20", summary: "Plugin API" },
      { tag: "v1.5.0", date: "2026-12-14", summary: "WAL Cache" },
    ],
  });
  assert.match(tlHtml, /sk-rel-timeline/);
  assert.match(tlHtml, /v1\.5\.0/);
  assert.doesNotMatch(tlHtml, /\sstyle=/i);

  // Verify step functions update mock DOM elements cleanly
  const mockStars = { getAttribute: () => "2500", textContent: "0" };
  const mockForks = { getAttribute: () => "120", textContent: "0" };
  const mockTag = { style: {} };
  const mockSheen = { style: {} };
  const mockCard = {
    style: {},
    querySelector: (sel) =>
      sel === ".sk-repo-stars"
        ? mockStars
        : sel === ".sk-repo-forks"
          ? mockForks
          : sel === ".sk-repo-tag"
            ? mockTag
            : mockSheen,
  };
  StageKit.stepRepoCard(mockCard, 0.8, 0.06, 0.65);
  assert.equal(mockStars.textContent, "2.5k");
  assert.equal(mockForks.textContent, "120");

  const rowA = { style: {}, classList: { add() {}, remove() {} } };
  const rowB = { style: {}, classList: { add() {}, remove() {} } };
  StageKit.stepDiffViewer({ style: {}, querySelectorAll: () => [rowA, rowB] }, 0.99, 0.08, 0.85);
  assert.equal(rowA.style.opacity, "1.000");
  assert.equal(rowB.style.opacity, "1.000");

  const fillEl = { style: {} };
  const itemEl = { style: {}, classList: { add() {}, remove() {} } };
  StageKit.stepReleaseTimeline(
    {
      querySelector: () => fillEl,
      querySelectorAll: () => [itemEl],
    },
    0.9,
    0.08,
    0.86
  );
  assert.equal(fillEl.style.height, "100.0%");
  assert.equal(itemEl.style.opacity, "1.000");
});

test("HTTP /api/github/* routes support config, inspect, run, and watchlist lifecycle", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-gh-http-"));
  const dataDir = path.join(tmp, "data");
  const videoConfigPath = path.join(tmp, "video-config.json");
  const store = createProjectStore({ dataDir });
  const { fetchFn } = makeMockGitHubFetch();

  const agy = {
    async startGitHubRepoVideo({ project, mode }) {
      return { ok: true, projectId: project.id, mode, runId: "gh-run-1", agySessionId: "gh-sess-1" };
    },
  };
  const voiceClient = {
    async listVoices() {
      return { cloned: [], kokoro: [{ id: "am_michael" }] };
    },
  };

  const app = createVideoStudioApp({
    port: 0,
    disableMqtt: true,
    store,
    voiceClient,
    agy,
    videoConfigPath,
    fetchFn,
  });

  try {
    const { port, basePath } = await app.start();
    const base = `http://127.0.0.1:${port}${basePath}`;

    const cfgGet = await fetch(`${base}/api/github/config`).then((r) => r.json());
    assert.equal(cfgGet.ok, true);
    assert.equal(cfgGet.config.mode, "overview");

    const cfgPut = await fetch(`${base}/api/github/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "changelog", formats: ["16:9", "9:16"] }),
    }).then((r) => r.json());
    assert.equal(cfgPut.config.mode, "changelog");
    assert.deepEqual(cfgPut.config.formats, ["16:9", "9:16"]);

    const insp = await fetch(`${base}/api/github/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo: "acme/turbo-cli", mode: "changelog" }),
    }).then((r) => r.json());
    assert.equal(insp.ok, true);
    assert.equal(insp.dryRun, true);
    assert.equal(insp.inspection.compare.head, "v1.5.0");

    const wAdd = await fetch(`${base}/api/github/watchlist`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo: "acme/turbo-cli", mode: "changelog" }),
    }).then((r) => r.json());
    assert.equal(wAdd.config.watchlist.length, 1);

    const wChk = await fetch(`${base}/api/github/watchlist/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }).then((r) => r.json());
    assert.equal(wChk.ok, true);
    assert.equal(wChk.items[0].hasUpdate, true);

    const runRes = await fetch(`${base}/api/github/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo: "acme/turbo-cli", mode: "coach", formats: ["16:9"] }),
    });
    assert.equal(runRes.status, 202);
    const runJson = await runRes.json();
    assert.equal(runJson.ok, true);
    assert.equal(runJson.run.runs.length, 1);

    const wDel = await fetch(`${base}/api/github/watchlist?slug=${encodeURIComponent("acme/turbo-cli")}`, {
      method: "DELETE",
    }).then((r) => r.json());
    assert.equal(wDel.config.watchlist.length, 0);
  } finally {
    await app.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
