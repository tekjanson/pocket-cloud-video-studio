"use strict";

/**
 * Cross-Video Learning Intelligence Graph
 * Graphs ALL benchmark viral videos + ALL channel 9:16 Shorts into a unified
 * entity/feature graph to compute correlations, winning combinations, our
 * chronological learning trajectory, and a data-trained Next-Video Blueprint.
 */

function median(values) {
  const nums = (Array.isArray(values) ? values : [])
    .map(Number)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (!nums.length) return 0;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 1 ? nums[mid] : Number(((nums[mid - 1] + nums[mid]) / 2).toFixed(2));
}

function pearsonR(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const den = Math.sqrt(dx2 * dy2);
  if (den <= 1e-9) return 0;
  return Number((num / den).toFixed(3));
}

function extractNumericFeature(video, key) {
  if (!video || typeof video !== "object") return null;
  if (key === "meanLuma" || key === "contrastStd" || key === "meanSaturation" || key === "captionBandScore" || key === "frameProgressionDelta") {
    const v = video.visualDna && video.visualDna[key];
    return v !== undefined && v !== null && Number.isFinite(Number(v)) ? Number(v) : null;
  }
  const v = video[key];
  return v !== undefined && v !== null && Number.isFinite(Number(v)) ? Number(v) : null;
}

function computeFeatureCorrelations(videos = []) {
  const metrics = [
    { key: "movementScore", label: "Movement Score (0-100)" },
    { key: "movementFluidityScore", label: "Whole-Body Physics Fluidity (0-100)" },
    { key: "craftSoulScore", label: "Craft & Soul Score (0-100)" },
    { key: "cutsPerMin", label: "Visual Cuts / Min" },
    { key: "meanFrameDiff", label: "12fps Frame Diff" },
    { key: "meanLuma", label: "Mean Brightness (Luma)" },
    { key: "contrastStd", label: "Contrast StdDev" },
    { key: "meanSaturation", label: "Color Saturation" },
    { key: "captionBandScore", label: "On-Screen Caption Pop" },
    { key: "durationSec", label: "Duration (sec)" },
    { key: "titleLen", label: "Title Length (chars)" },
    { key: "titleWordCount", label: "Title Word Count" },
  ];

  const validVideos = (Array.isArray(videos) ? videos : []).filter((v) => v && Number(v.views) > 0);
  const out = [];

  for (const m of metrics) {
    const pairs = [];
    for (const v of validVideos) {
      const val = extractNumericFeature(v, m.key);
      if (val !== null) {
        pairs.push({ x: val, y: Math.log10(Number(v.views) + 1), views: Number(v.views) });
      }
    }
    if (pairs.length < 3) continue;
    const xs = pairs.map((p) => p.x);
    const ys = pairs.map((p) => p.y);
    const r = pearsonR(xs, ys);
    const byViews = [...pairs].sort((a, b) => b.views - a.views);
    const half = Math.max(1, Math.floor(byViews.length / 2));
    const topMedian = median(byViews.slice(0, half).map((p) => p.x));
    const botMedian = median(byViews.slice(half).map((p) => p.x));
    const direction = topMedian >= botMedian ? "higher_wins" : "lower_wins";
    out.push({
      feature: m.key,
      label: m.label,
      sampleSize: pairs.length,
      pearsonR: r,
      topHalfMedian: topMedian,
      bottomHalfMedian: botMedian,
      direction,
    });
  }

  out.sort((a, b) => Math.abs(Number(b.pearsonR || 0)) - Math.abs(Number(a.pearsonR || 0)));
  return out;
}

function buildWinningCombos(videos = []) {
  const buckets = new Map();
  for (const v of Array.isArray(videos) ? videos : []) {
    if (!v) continue;
    const topic = String(v.topicCluster || "general");
    const art = String(v.artStyleClass || "unknown");
    const arch = String(v.narrativeArchetype || "single-mystery-reveal");
    const key = `${topic}|${art}|${arch}`;
    if (!buckets.has(key)) {
      buckets.set(key, { topic, artStyle: art, narrativeArchetype: arch, items: [] });
    }
    buckets.get(key).items.push(v);
  }
  const combos = [];
  for (const entry of buckets.values()) {
    const views = entry.items.map((x) => Number(x.views || 0));
    const moves = entry.items.map((x) => x.movementScore).filter((x) => x !== null && x !== undefined);
    const cuts = entry.items.map((x) => x.cutsPerMin).filter((x) => x !== null && x !== undefined);
    const durs = entry.items.map((x) => Number(x.durationSec || 0)).filter((x) => x > 0);
    combos.push({
      topicCluster: entry.topic,
      artStyleClass: entry.artStyle,
      narrativeArchetype: entry.narrativeArchetype,
      videoCount: entry.items.length,
      medianViews: median(views),
      medianMovementScore: moves.length ? median(moves) : null,
      medianCutsPerMin: cuts.length ? median(cuts) : null,
      medianDurationSec: durs.length ? median(durs) : null,
    });
  }
  combos.sort((a, b) => (b.medianViews - a.medianViews) || ((b.medianMovementScore || 0) - (a.medianMovementScore || 0)));
  return combos.slice(0, 10);
}

function deriveNextVideoBlueprint({
  correlations = [],
  winningCombos = [],
  activeRules = {},
  ourProgress = [],
} = {}) {
  const targets = (activeRules && activeRules.targets) || {};
  const topCombo = winningCombos[0] || {};
  const lumaCorr = correlations.find((c) => c.feature === "meanLuma");
  const moveCorr = correlations.find((c) => c.feature === "movementScore");
  const cutsCorr = correlations.find((c) => c.feature === "cutsPerMin");
  const latestOwn = ourProgress.length ? ourProgress[ourProgress.length - 1] : null;

  const targetLumaCenter = Math.round(Number(targets.targetMeanLuma || (lumaCorr && lumaCorr.topHalfMedian) || 85));
  const minMovementScore = Math.max(
    65,
    Math.round(Number(targets.minMovementScore || (moveCorr && moveCorr.topHalfMedian) || 72))
  );
  const targetCutsPerMin = Math.max(
    20,
    Math.round(Number(targets.targetCutsPerMin || (cutsCorr && cutsCorr.topHalfMedian) || 24))
  );
  const targetDurationSec = Math.round(Number(targets.targetDurationSec || topCombo.medianDurationSec || 34));
  const titleMaxChars = Math.round(Number(targets.titleMaxChars || 42));

  const recommendedDirectives = [
    `Duration & Hook: ${targets.durationMinSec || 27}-${targets.durationMaxSec || 44}s total (~${targetDurationSec}s sweet spot), hook in <= ${targets.hookMaxSec || 4.8}s.`,
    `Visual Brightness & Pop: keep sunlit/rim-lit background + foreground near ${Math.max(65, targetLumaCenter - 15)}-${Math.min(130, targetLumaCenter + 25)} meanLuma (contrast >= 48) instead of dark 39-luma plates.`,
    `Movement & Cut Energy: hit Movement Score >= ${minMovementScore}/100 and >= ${targetCutsPerMin} cuts/min via StageKit.stepShotCut framing switches every 1.8-3.0s outside the 50% jitter window.`,
    `Living Animation v2 Rig: 5+ articulated [data-bone] joints + WebGL2 LivingMesh + >= 2 active companions + mutual stepInteraction across bg/mid/fg depth planes.`,
    `Title & Story Hook: punchy <= ${titleMaxChars} chars with action verb/contrast; winning archetype='${(targets.preferredNarratives && targets.preferredNarratives[0]) || topCombo.narrativeArchetype || "versus-contrast"}'.`,
  ];

  return {
    topicCluster: (targets.preferredTopics && targets.preferredTopics[0]) || topCombo.topicCluster || "deep-sea-biology",
    narrativeArchetype: (targets.preferredNarratives && targets.preferredNarratives[0]) || topCombo.narrativeArchetype || "single-mystery-reveal",
    hookTechnique: (targets.preferredHooks && targets.preferredHooks[0]) || "shock-fact",
    artStyleClass: (targets.preferredArtStyles && targets.preferredArtStyles[0]) || topCombo.artStyleClass || "2d-flat-vector",
    targetDurationSec,
    targetLumaRange: [Math.max(65, targetLumaCenter - 15), Math.min(130, targetLumaCenter + 25)],
    minMovementScore,
    targetCutsPerMin,
    titleMaxChars,
    latestOwnBaseline: latestOwn
      ? {
          projectId: latestOwn.projectId,
          movementScore: latestOwn.movementScore,
          cutsPerMin: latestOwn.cutsPerMin,
          meanLuma: latestOwn.meanLuma,
          durationSec: latestOwn.durationSec,
        }
      : null,
    recommendedDirectives,
  };
}

function buildVideoLearningGraph({
  runs = [],
  ourShorts = [],
  activeRules = {},
  nowMs = Date.now(),
} = {}) {
  const nodes = [];
  const edges = [];
  const nodeMap = new Map();
  const edgeKeys = new Set();

  function upsertNode(node) {
    if (!node || !node.id) return;
    const prev = nodeMap.get(node.id);
    if (!prev) {
      const rec = { ...node };
      nodeMap.set(node.id, rec);
      nodes.push(rec);
    } else {
      Object.assign(prev, node, { attrs: { ...(prev.attrs || {}), ...(node.attrs || {}) } });
    }
  }

  function addEdge(from, type, to, attrs = {}) {
    if (!from || !to || !type) return;
    const k = `${from}|${type}|${to}`;
    if (edgeKeys.has(k)) return;
    edgeKeys.add(k);
    edges.push({ from, type, to, ...(Object.keys(attrs).length ? { attrs } : {}) });
  }

  // Deduplicate viral benchmark videos across fresh runs + merge latest own Shorts
  const staleAfterDays = Number((activeRules && activeRules.staleAfterDays) || 14);
  const benchMap = new Map();
  const ownMap = new Map();

  const isTestFixtureOwn = (o) => {
    const pid = String((o && (o.projectId || o.videoId)) || "").trim();
    if (!pid) return true;
    return /^(?:preflight-test|wpm-test|test-)/i.test(pid);
  };
  for (const r of Array.isArray(runs) ? runs : []) {
    if (!r || !r.ranAt) continue;
    const ageDays = Math.max(0, (nowMs - Date.parse(r.ranAt)) / 86400000);
    if (Number.isFinite(ageDays) && ageDays > staleAfterDays) continue;

    for (const v of Array.isArray(r.highPerformers) ? r.highPerformers : []) {
      const vid = String(v.videoId || v.id || "").trim();
      if (!vid) continue;
      const prev = benchMap.get(vid);
      if (!prev || Number(v.views || 0) >= Number(prev.views || 0)) {
        benchMap.set(vid, v);
      }
    }
    for (const o of Array.isArray(r.ourShorts) ? r.ourShorts : []) {
      if (isTestFixtureOwn(o)) continue;
      const pid = String(o.projectId || o.videoId || "").trim();
      if (!pid) continue;
      if (!ownMap.has(pid)) ownMap.set(pid, o);
    }
  }

  // Override/add freshest passed-in ourShorts (excluding explicit test fixtures)
  for (const o of Array.isArray(ourShorts) ? ourShorts : []) {
    if (isTestFixtureOwn(o)) continue;
    const pid = String(o.projectId || o.videoId || "").trim();
    if (!pid) continue;
    ownMap.set(pid, o);
  }

  // When real published Shorts exist, drop unpublished drafts so they don't skew stats
  const allOwn = Array.from(ownMap.values());
  const publishedOwn = allOwn.filter((o) => o && o.isPublished !== false);
  const filteredOwn = publishedOwn.length > 0 ? publishedOwn : allOwn;

  const benchmarkVideos = Array.from(benchMap.values()).sort((a, b) => Number(b.views || 0) - Number(a.views || 0));
  const ownVideos = filteredOwn.sort((a, b) => {
    const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return ta - tb;
  });

  function attachTaxonomyEdges(vidNodeId, item) {
    const topic = String(item.topicCluster || "general");
    const art = String(item.artStyleClass || "unknown");
    const hook = String(item.hookTechnique || "story-setup");
    const narr = String(item.narrativeArchetype || "single-mystery-reveal");
    const pat = String(item.titlePattern || "observation");

    upsertNode({ id: `topic:${topic}`, type: "topic", label: topic });
    addEdge(vidNodeId, "USES_TOPIC", `topic:${topic}`);

    if (art !== "unknown") {
      upsertNode({ id: `art:${art}`, type: "art_style", label: art });
      addEdge(vidNodeId, "USES_ART_STYLE", `art:${art}`);
    }
    upsertNode({ id: `hook:${hook}`, type: "hook_technique", label: hook });
    addEdge(vidNodeId, "USES_HOOK", `hook:${hook}`);

    upsertNode({ id: `narrative:${narr}`, type: "narrative_archetype", label: narr });
    addEdge(vidNodeId, "USES_NARRATIVE", `narrative:${narr}`);

    upsertNode({ id: `pattern:${pat}`, type: "title_pattern", label: pat });
    addEdge(vidNodeId, "USES_TITLE_PATTERN", `pattern:${pat}`);
  }

  for (const b of benchmarkVideos) {
    const nid = `benchmark:${b.videoId}`;
    upsertNode({
      id: nid,
      type: "video_benchmark",
      label: b.cleanTitle || b.title || b.videoId,
      attrs: {
        videoId: b.videoId,
        channelTitle: b.channelTitle || "",
        durationSec: b.durationSec || 0,
        views: b.views || 0,
        viewsPerDay: b.viewsPerDay || 0,
        likeRatePct: b.likeRatePct || 0,
        commentRatePct: b.commentRatePct || 0,
        movementScore: b.movementScore ?? null,
        cutsPerMin: b.cutsPerMin ?? null,
        meanFrameDiff: b.meanFrameDiff ?? null,
        meanLuma: b.visualDna ? b.visualDna.meanLuma : null,
        contrastStd: b.visualDna ? b.visualDna.contrastStd : null,
        meanSaturation: b.visualDna ? b.visualDna.meanSaturation : null,
        captionBandScore: b.visualDna ? b.visualDna.captionBandScore : null,
        artStyleClass: b.artStyleClass || "unknown",
        topicCluster: b.topicCluster || "general",
        narrativeArchetype: b.narrativeArchetype || "single-mystery-reveal",
        hookTechnique: b.hookTechnique || "story-setup",
        titlePattern: b.titlePattern || "observation",
        analysisDepth: b.analysisDepth || "api-only",
      },
    });
    attachTaxonomyEdges(nid, b);
  }

  const ourProgress = [];
  for (let i = 0; i < ownVideos.length; i++) {
    const o = ownVideos[i];
    const pid = o.projectId || o.videoId;
    const nid = `video:${pid}`;
    const meanLuma = o.visualDna ? o.visualDna.meanLuma : null;
    const contrastStd = o.visualDna ? o.visualDna.contrastStd : null;
    const meanSaturation = o.visualDna ? o.visualDna.meanSaturation : null;
    const captionBandScore = o.visualDna ? o.visualDna.captionBandScore : null;

    upsertNode({
      id: nid,
      type: "video_own",
      label: o.cleanTitle || o.title || pid,
      attrs: {
        projectId: pid,
        publishedAt: o.publishedAt || null,
        isPublished: Boolean(o.isPublished),
        durationSec: o.durationSec || 0,
        views: o.views || 0,
        movementScore: o.movementScore ?? null,
        cutsPerMin: o.cutsPerMin ?? null,
        meanFrameDiff: o.meanFrameDiff ?? null,
        meanLuma,
        contrastStd,
        meanSaturation,
        captionBandScore,
        artStyleClass: o.artStyleClass || "unknown",
        topicCluster: o.topicCluster || "general",
        narrativeArchetype: o.narrativeArchetype || "single-mystery-reveal",
        hookTechnique: o.hookTechnique || "story-setup",
        titlePattern: o.titlePattern || "observation",
        spokenWpm: o.spokenWpm ?? null,
        heroDof: o.heroDof ?? null,
        lifeRulesEnforced: Boolean(o.lifeRulesEnforced),
      },
    });
    attachTaxonomyEdges(nid, o);

    // Link our Short to matching-topic viral benchmarks (or top overall benchmark)
    const peerBench = benchmarkVideos.filter((b) => b.topicCluster === o.topicCluster);
    const targets = (peerBench.length ? peerBench : benchmarkVideos).slice(0, 2);
    for (const tb of targets) {
      addEdge(nid, "BENCHMARKED_AGAINST", `benchmark:${tb.videoId}`);
    }

    // Chronological IMPROVED_OVER chain across our own built/analyzed Shorts
    if (i > 0) {
      const prev = ownVideos[i - 1];
      const prevId = `video:${prev.projectId || prev.videoId}`;
      addEdge(nid, "IMPROVED_OVER", prevId, {
        movementDelta:
          o.movementScore !== null && prev.movementScore !== null
            ? Number((o.movementScore - prev.movementScore).toFixed(1))
            : null,
        durationDelta: Number(((o.durationSec || 0) - (prev.durationSec || 0)).toFixed(1)),
      });
    }

    ourProgress.push({
      projectId: pid,
      title: o.cleanTitle || o.title || pid,
      publishedAt: o.publishedAt || null,
      durationSec: o.durationSec || 0,
      movementScore: o.movementScore ?? null,
      cutsPerMin: o.cutsPerMin ?? null,
      meanLuma,
      meanSaturation,
      artStyleClass: o.artStyleClass || "unknown",
      topicCluster: o.topicCluster || "general",
      heroDof: o.heroDof ?? null,
      lifeRulesEnforced: Boolean(o.lifeRulesEnforced),
      views: o.views || 0,
    });
  }

  const correlations = computeFeatureCorrelations(benchmarkVideos);
  const winningCombos = buildWinningCombos(benchmarkVideos);
  const nextVideoBlueprint = deriveNextVideoBlueprint({
    correlations,
    winningCombos,
    activeRules,
    ourProgress,
  });

  const directives = Array.isArray(activeRules && activeRules.promptDirectives) ? activeRules.promptDirectives : [];
  for (let i = 0; i < directives.length; i++) {
    const rid = `rule:${i + 1}`;
    upsertNode({ id: rid, type: "rule", label: directives[i] });
    for (const b of benchmarkVideos.slice(0, 3)) {
      addEdge(rid, "DERIVED_FROM", `benchmark:${b.videoId}`);
    }
  }

  return {
    version: 1,
    generatedAt: new Date(nowMs).toISOString(),
    summary: {
      totalVideosGraphed: benchmarkVideos.length + ownVideos.length,
      benchmarkVideoCount: benchmarkVideos.length,
      ownVideoCount: ownVideos.length,
      nodeCount: nodes.length,
      edgeCount: edges.length,
      topCorrelatedFeature: correlations[0] ? correlations[0].feature : null,
    },
    correlations,
    winningCombos,
    ourProgress,
    nextVideoBlueprint,
    nodes,
    edges,
  };
}

module.exports = {
  buildVideoLearningGraph,
  computeFeatureCorrelations,
  buildWinningCombos,
  deriveNextVideoBlueprint,
};
