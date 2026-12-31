"use strict";

const fs = require("fs");
const path = require("path");
const { parseVoiceScript, stripVoiceMarkup } = require("./voice-markup");

const AI_PACKAGING_CLICHE_RE =
  /\b(mobile active visual data collection|sterile chat box(?:es)?|genuinely magical|truly wild|bloom beneath|effortless(?:ly)?|game[- ]changer|delve into|revolutionize|unleash|supercharge|thinking partner|elevate your|seamless(?:ly)?|cutting[- ]edge|unlock the power|next[- ]generation|synergy)\b/gi;

const PREACHY_TONE_RE =
  /(?:^(?:stop|quit|ditch|never)\s+[a-z]+|\b(?:stop\s+(?:paying|buying|digging|trenching|wasting|using)|why\s+pay\b|why\s+are\s+you\s+still\b|ever\s+tried\b|you(?:'re|\s+are)\s+doing\s+\S+\s+wrong|don'?t\s+waste\b|beats?\s+(?:every|all|paid|cloud)\s+apps?)\b)/gi;

const TITLE_ARCHETYPES = Object.freeze([
  "object-equation",
  "demonstrative-hook",
  "imperative-outcome",
  "journey-action",
  "inside-tour",
  "price-constraint",
  "contrast-colon",
  "curious-question",
  "first-person-build",
  "artifact-story",
]);

const TITLE_STOPWORDS = new Set([
  "this", "that", "with", "from", "into", "your", "like", "real", "zero", "just",
  "only", "more", "what", "when", "here", "there", "they", "them", "then", "than",
  "have", "been", "will", "about", "make", "made", "using", "gets", "very", "over",
]);

const ENFORCED_DIVERSITY_ARCHETYPES = new Set([
  "first-person-build",
  "demonstrative-hook",
  "imperative-outcome",
  "journey-action",
  "inside-tour",
  "price-constraint",
  "contrast-colon",
  "curious-question",
  "object-equation",
]);

const FORMAT_DURATION_TARGETS = Object.freeze({
  "9:16": Object.freeze({ minSec: 20, idealMinSec: 30, idealMaxSec: 58, hardMaxSec: 180, maxHookSec: 7, sceneRange: "4-6" }),
  "16:9": Object.freeze({
    minSec: 150,
    idealMinSec: 180,
    idealMaxSec: 720,
    sweetSpotMinSec: 480,
    sweetSpotMaxSec: 720,
    midRollMinSec: 480,
    hardMaxSec: 1800,
    maxHookSec: 18,
    sceneRange: "14-22",
  }),
});

const RETENTION_PACING_RULES = Object.freeze({
  visualChangeMinSec: 4,
  visualChangeMaxSec: 6,
  visualChangeWarnSec: 6.5,
  visualChangeFailSec: 10.0,
  rehookIntervalMinSec: 120,
  rehookIntervalMaxSec: 180,
  rehookGapWarnSec: 195,
  rehookGapFailSec: 240,
  targetMinWpm: 140,
  targetMaxWpm: 160,
  wpmWarnLow: 130,
  wpmWarnHigh: 175,
  wpmFailLow: 110,
  wpmFailHigh: 200,
  maxSilenceGapSec: 0.4,
  silenceGapFailSec: 0.85,
  maxCueDesyncSec: 1.8,
  cueDesyncFailSec: 2.8,
});

const HOOK_THROAT_CLEARING_RE =
  /^(?:hey\s+(?:guys|everyone|folks)|welcome\s+(?:back\s+)?to|today\s+we(?:'re|\s+are)\s+going\s+to|in\s+this\s+video\s+(?:i(?:'ll|\s+will)|we(?:'ll|\s+will|\s+are)))\b/i;

const REHOOK_PHRASE_RE =
  /\b(?:wait until|here(?:'s| is) the (?:catch|twist|trick|surprise|weird part|crazy part)|but then|what happened next|turn(?:ed)? out|plot twist|watch what happens|that broke everything|until we tried)\b/i;

const CHANNEL_VOICE_GUIDE = Object.freeze({
  handle: "@Slopaioftheday",
  archetype: "Curious Workshop Neighbor",
  manifesto:
    "Inviting curious builders along on honest backyard and homelab experiments — spare hardware, open-source code, real hiccups included, never lecturing or flexing.",
  titleRules: [
    "Lead with the curiosity, constraint, or backyard adventure (35-65 chars) — invite viewers on a journey and never lecture, scold, or talk down to them ('Stop...', 'Why pay...', 'Ever tried...', 'X Beats Y').",
    "Avoid manual/documentation framing like 'How to Use', 'User Guide', or 'Demo of'.",
    "Never repeat 'I <verb>...' openers or reuse the same title archetype or scaffold within the previous 5 videos; rotate across journey logs, inside tours, hardware equations, demonstrative object hooks, gentle invitations, price constraints, curious questions, and only occasional first-person builds.",
  ],
  thumbnailRules: [
    "Keep thumbnail headline to 2-5 bold, high-contrast words that complement the video title instead of repeating it verbatim.",
    "Omit dense subtitles (>48 chars) and keep the subject bright and unobstructed at mobile Browse width (~160px).",
    "Use a strictly textless dark-studio bgImage (never HUD-cluttered bgSceneId).",
  ],
  descriptionRules: [
    "Hook in the first 1-2 concrete sentences (<=260 chars) before primary links so both viewer and YouTube semantic indexing get the payoff above the fold.",
    "Place canonical public links (GitHub repo, public Waymark blog post, related video) right after the hook, never localhost/LAN/preview URLs.",
    "Include >=3 Key Moments chapters starting at 00:00, transparent 100% Agentic disclosure, and 3 focused #hashtags.",
  ],
  durationRules: [
    "9:16 Shorts: 25-38s tight loop-ready cuts (up to 58s max) linked back to a companion 16:9 Hub video with an immediate <=4.5s visual + verbal hook.",
    "16:9 Long-Form: 8-12 min (~10 min / 480-720s, 14-22 scenes) is the YPP watch-hour & mid-roll monetization sweet spot (180s+ acceptable minimum), opening with a <=18s hook, zero 'Hey guys / Welcome to' preamble, and 3-4 re-hooks every 2-3 minutes.",
  ],
  pacingRules: [
    "Visual Change / Pattern Interrupt: trigger a visible camera beat, pose swap, prop reveal, or shot cut every 4-6 seconds (never let a stage sit static >6.5s).",
    "Word-to-Motion Sync: drive StageKit cues (StageKit.cuePhase / cuePulse / stepSyncedPoseSwap / stepCameraBeats) from spoken word timestamps (window.__WORDS__ / window.__VIDEO_GRAPH__).",
    "Re-Hook Cadence: place a verbal/visual re-hook (storyBeat.isRehook: true or intent: 'rehook') every 2-3 minutes (120-180s) in long-form videos.",
    "Narration Pacing & Silence: target ~140-160 WPM with tight sentence transitions (pauseAfterSec <= 0.4s, internal silence gaps < 0.4s).",
  ],
});

/**
 * Inspect and canonicalize a URL for public YouTube descriptions.
 * Flags internal, localhost, LAN IP, Google Docs preview, and private sheet hash URLs.
 */
function canonicalizePublicLink(rawUrl) {
  const url = String(rawUrl || "").trim();
  if (!url) {
    return { url: "", valid: false, publicSafe: false, issue: "empty", message: "URL is empty" };
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { url, valid: false, publicSafe: false, issue: "invalid-url", message: `Invalid URL: ${url}` };
  }
  if (!/^https?:$/i.test(parsed.protocol)) {
    return { url, valid: false, publicSafe: false, issue: "non-http", message: `Non-HTTP URL: ${url}` };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^192\.0\.2\./.test(host) ||
    /^198\.51\.100\./.test(host) ||
    /^203\.0\.113\./.test(host)
  ) {
    return {
      url,
      valid: true,
      publicSafe: false,
      issue: "private-network",
      message: `Link '${url}' points to a local/LAN host unreachable by public YouTube viewers.`,
    };
  }

  if (host === "docs.google.com" && /\/preview(?:$|[/?#])/i.test(parsed.pathname)) {
    return {
      url,
      valid: true,
      publicSafe: false,
      issue: "docs-preview",
      message: `Link '${url}' uses a raw Google Docs /preview URL instead of a public Waymark blog URL.`,
    };
  }

  // Normalize Waymark private hash sheet URLs to public path when recognizable, while flagging the hash form
  if (/\/waymark\/?$/i.test(parsed.pathname) && /^#\/sheet\/([a-zA-Z0-9_-]+)/.test(parsed.hash || "")) {
    const sheetId = parsed.hash.replace(/^#\/sheet\//, "").split(/[/?#]/)[0];
    const canonicalUrl = `${parsed.origin}/waymark/public/${sheetId}`;
    return {
      url,
      canonicalUrl,
      valid: true,
      publicSafe: true,
      issue: "waymark-hash-url",
      message: `Waymark link '${url}' uses a private '#/sheet/' hash URL; prefer public '${canonicalUrl}'.`,
    };
  }

  return {
    url: url.replace(/\/+$/, ""),
    canonicalUrl: url.replace(/\/+$/, ""),
    valid: true,
    publicSafe: true,
    issue: null,
    message: null,
  };
}

function toCamelHashtag(raw) {
  const cleaned = String(raw || "")
    .replace(/^#+/, "")
    .replace(/100%/g, "100Percent")
    .trim();
  if (!cleaned) return "";
  const words = cleaned.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (!words.length) return "";
  const body = words
    .map((w) => (words.length === 1 ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join("");
  if (!body || body.length < 2) return "";
  return `#${body.slice(0, 32)}`;
}

/**
 * Build 1-4 clean YouTube description hashtags (3 max for 16:9, + #Shorts when 9:16).
 */
function buildOptimizedHashtags({ meta = {}, storyboard = {} } = {}) {
  const format = meta.format || storyboard.format || "16:9";
  const rawList = Array.isArray(meta.hashtags) && meta.hashtags.length
    ? meta.hashtags
    : Array.isArray(meta.tags) && meta.tags.length
      ? meta.tags
      : ["Homelab", "SelfHosted", "OpenSource"];

  const out = [];
  const seen = new Set();
  const pushTag = (raw) => {
    const tag = toCamelHashtag(raw);
    if (!tag) return;
    const key = tag.toLowerCase();
    if (seen.has(key)) return;
    if (key === "#100percentagentic" || key === "#agenticai") return;
    seen.add(key);
    out.push(tag);
  };

  if (format === "9:16") {
    seen.add("#shorts");
    out.push("#Shorts");
  }
  for (const item of rawList) {
    if (out.length >= (format === "9:16" ? 4 : 3)) break;
    pushTag(item);
  }
  return out;
}

/**
 * Validate YouTube Key Moments chapters formatting (starts at 00:00, >=3 chapters, >=10s spacing).
 */
function parseChaptersSummary(chaptersTxt = "") {
  const lines = String(chaptersTxt || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const chapters = [];
  for (const line of lines) {
    const m = /^(\d{1,2}:)?(\d{1,2}):(\d{2})\s+(.+)$/.exec(line);
    if (!m) continue;
    const hrs = m[1] ? parseInt(m[1].replace(":", ""), 10) : 0;
    const mins = parseInt(m[2], 10);
    const secs = parseInt(m[3], 10);
    const startSec = hrs * 3600 + mins * 60 + secs;
    chapters.push({ startSec, label: m[4].trim() });
  }
  let minSpacingSec = null;
  for (let i = 1; i < chapters.length; i++) {
    const delta = chapters[i].startSec - chapters[i - 1].startSec;
    minSpacingSec = minSpacingSec === null ? delta : Math.min(minSpacingSec, delta);
  }
  return {
    count: chapters.length,
    startsAtZero: chapters.length > 0 && chapters[0].startSec === 0,
    minSpacingSec,
    chapters,
  };
}

/**
 * Classify a video title's syntactic archetype, opening frame, scaffolds, and content keywords.
 */
function classifyTitlePattern(rawTitle = "") {
  const title = String(rawTitle || "").trim();
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9$+\s-]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const firstWord = words[0] || "";
  const firstTwoWords = words.slice(0, 2).join(" ");

  let openingFrame = "brand-or-noun";
  if (/^i\s+[a-z]+/i.test(title)) {
    openingFrame = "first-person-I";
  } else if (/^(?:stop|quit|ditch|never)\b/i.test(title)) {
    openingFrame = "preachy";
  } else if (/^(?:waking|sending|building|testing|exploring|tinkering|chasing|mapping|trying|bringing|following|making)\b/i.test(title)) {
    openingFrame = "journey";
  } else if (/^(?:inside|behind|around|welcome|from|out)\b/i.test(title)) {
    openingFrame = "tour";
  } else if (/^(?:\$\d+|\d+(?:\.\d+)?[a-z]*|two|three|four|five|six|ten)\b/i.test(title)) {
    openingFrame = "price-or-count";
  } else if (/\?$/.test(title) || /^(?:can|what|how|could|would|do|does|is|are|why)\b/i.test(title)) {
    openingFrame = "question";
  } else if (/^(?:press|turn|drop|try|meet|watch|run|click|call|wire)\b/i.test(title)) {
    openingFrame = "imperative";
  } else if (/^(?:this|these|my|that|one|a|an)\b/i.test(title)) {
    openingFrame = "demonstrative";
  }

  let archetype = "artifact-story";
  if (/^i\s+[a-z]+/i.test(title)) {
    archetype = "first-person-build";
  } else if (/^(?:stop|quit|ditch|never)\b/i.test(title)) {
    archetype = "preachy-scold";
  } else if (/\+.+=/.test(title) || /=/.test(title)) {
    archetype = "object-equation";
  } else if (/^(?:waking|sending|building|testing|exploring|tinkering|chasing|mapping|trying|bringing|following|making)\b/i.test(title)) {
    archetype = "journey-action";
  } else if (/^(?:inside|behind|around|welcome|from|out)\b/i.test(title)) {
    archetype = "inside-tour";
  } else if (/^(?:\$\d+|\d+(?:\.\d+)?[a-z]*|two|three|four|five|six|ten)\b/i.test(title) || /\b\$\d+\b.*(?:instead|rig|upgrade|prototype)/i.test(title)) {
    archetype = "price-constraint";
  } else if (/\?$/.test(title) || /^(?:can|what|how|could|would|do|does|is|are|why)\b/i.test(title)) {
    archetype = "curious-question";
  } else if (/^(?:press|turn|drop|try|meet|watch|run|click|call|wire)\b/i.test(title)) {
    archetype = "imperative-outcome";
  } else if (/^(?:this|these|my|that|one|a|an)\b/i.test(title)) {
    archetype = "demonstrative-hook";
  } else if (/:\s/.test(title)) {
    archetype = "contrast-colon";
  }

  const scaffolds = [];
  if (/\binto\s+(?:a|an|my|the)\b/i.test(title)) scaffolds.push("into-a");
  if (/\+.*=/.test(title)) scaffolds.push("plus-equals");
  if (/\bhow to\b/i.test(title)) scaffolds.push("how-to");

  const kwWords = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !TITLE_STOPWORDS.has(w));

  return {
    title,
    archetype,
    openingFrame,
    firstWord,
    firstTwoWords,
    scaffolds,
    keywords: Array.from(new Set(kwWords)),
  };
}

/**
 * Verify that a title feels structurally distinct from the previous N (default 5) videos.
 */
function auditTitleDiversity(title, recentTitles = [], { windowSize = 5 } = {}) {
  const pattern = classifyTitlePattern(title);
  const windowList = (Array.isArray(recentTitles) ? recentTitles : [])
    .map((t) => String(t || "").trim())
    .filter(Boolean)
    .slice(0, Math.max(1, Number(windowSize) || 5));

  const recentPatterns = windowList.map((t) => classifyTitlePattern(t));
  const usedArchetypes = new Set(recentPatterns.map((p) => p.archetype));
  const suggestedArchetypes = TITLE_ARCHETYPES.filter((a) => !usedArchetypes.has(a));

  if (!title || !windowList.length) {
    return {
      passed: true,
      checks: [],
      pattern,
      openingFrame: pattern.openingFrame,
      comparedCount: 0,
      suggestedArchetypes,
    };
  }

  const checks = [];
  const pushUnique = (chk) => {
    if (!checks.some((c) => c.id === chk.id)) checks.push(chk);
  };

  for (const prev of recentPatterns) {
    if (pattern.openingFrame === "first-person-I" && prev.openingFrame === "first-person-I") {
      pushUnique({
        id: "yt-title-repeat-i-opener",
        scope: "title",
        severity: "fail",
        category: "yt-title-diversity",
        message: `Title '${pattern.title}' repeats an 'I <verb>...' opener already used in the last ${windowList.length} videos ('${prev.title}').`,
      });
    }

    const sameEnforcedArchetype =
      ENFORCED_DIVERSITY_ARCHETYPES.has(pattern.archetype) && pattern.archetype === prev.archetype;
    const sameOpenerPair =
      pattern.firstTwoWords &&
      pattern.firstTwoWords.includes(" ") &&
      pattern.firstTwoWords === prev.firstTwoWords;

    if (sameEnforcedArchetype || sameOpenerPair) {
      pushUnique({
        id: "yt-title-repeat-archetype",
        scope: "title",
        severity: "fail",
        category: "yt-title-diversity",
        message: `Title '${pattern.title}' reuses archetype '${pattern.archetype}' / opener '${pattern.firstTwoWords}' from recent video '${prev.title}'.`,
      });
    }

    const sharedScaffold = pattern.scaffolds.find((s) => prev.scaffolds.includes(s));
    const sharedFirstWord = pattern.firstWord.length >= 3 && pattern.firstWord === prev.firstWord;
    if (sharedScaffold || sharedFirstWord) {
      pushUnique({
        id: "yt-title-repeat-scaffold",
        scope: "title",
        severity: "warn",
        category: "yt-title-diversity",
        message: sharedScaffold
          ? `Title '${pattern.title}' reuses scaffold '${sharedScaffold}' from recent video '${prev.title}'.`
          : `Title '${pattern.title}' opens with the same word '${pattern.firstWord}' as recent video '${prev.title}'.`,
      });
    }

    if (pattern.keywords.length && prev.keywords.length) {
      const prevSet = new Set(prev.keywords);
      const union = new Set([...pattern.keywords, ...prev.keywords]);
      let intersection = 0;
      for (const kw of pattern.keywords) {
        if (prevSet.has(kw)) intersection++;
      }
      const jaccard = union.size ? intersection / union.size : 0;
      if (jaccard >= 0.45) {
        pushUnique({
          id: "yt-title-lexical-overlap",
          scope: "title",
          severity: "warn",
          category: "yt-title-diversity",
          message: `Title '${pattern.title}' has high keyword overlap (${Math.round(jaccard * 100)}%) with recent video '${prev.title}'.`,
        });
      }
    }
  }

  return {
    passed: checks.every((c) => c.severity !== "fail"),
    checks,
    pattern,
    openingFrame: pattern.openingFrame,
    comparedCount: windowList.length,
    suggestedArchetypes,
  };
}

function collectHtmlStageContents(visual = {}, assetsDir = "") {
  if (!assetsDir || !visual || typeof visual !== "object") return "";
  const root = path.resolve(assetsDir);
  const chunks = [];
  const visit = (v) => {
    if (!v || typeof v !== "object") return;
    if (typeof v.htmlSrc === "string" && v.htmlSrc.trim()) {
      const candidates = [
        path.resolve(root, v.htmlSrc.trim()),
        path.join(root, path.basename(v.htmlSrc.trim())),
      ];
      for (const cand of candidates) {
        if (cand.startsWith(root + path.sep) && fs.existsSync(cand) && fs.statSync(cand).isFile()) {
          try {
            chunks.push(fs.readFileSync(cand, "utf8"));
          } catch {}
          break;
        }
      }
    }
    if (Array.isArray(v.shots)) {
      for (const sh of v.shots) visit(sh && sh.visual);
    }
  };
  visit(visual);
  return chunks.join("\n");
}

function estimateSceneDurationSec(scene = {}) {
  const clean = stripVoiceMarkup(String((scene && scene.narration) || ""));
  const words = clean.split(/\s+/).filter(Boolean).length;
  const pause = scene && scene.pauseAfterSec !== undefined ? Number(scene.pauseAfterSec) : 0.25;
  const speech = words > 0 ? words / 2.5 : 0;
  return Number((speech + (Number.isFinite(pause) ? Math.max(0, pause) : 0.25)).toFixed(2));
}

function estimateStoryboardDurationSec(storyboard = {}) {
  const scenes = (Array.isArray(storyboard && storyboard.scenes) ? storyboard.scenes : []).filter((s) => s && !s.skipped);
  if (!scenes.length) return null;
  const total = scenes.reduce((sum, sc) => sum + estimateSceneDurationSec(sc), 0);
  return Number(total.toFixed(2));
}

function countSceneVisualChanges(scene = {}, assetsDir = "") {
  const v = scene && scene.visual && typeof scene.visual === "object" ? scene.visual : {};
  let changes = 0;
  if (v.type === "broll-sequence" && Array.isArray(v.shots)) {
    changes += Math.max(0, v.shots.length - 1);
  } else if (v.type === "app-stage" && Array.isArray(v.steps)) {
    changes += v.steps.filter((st) => st && st.action !== "wait").length;
  } else if (Array.isArray(v.visualBeats) && v.visualBeats.length > 0) {
    changes += v.visualBeats.length;
  }
  if (Array.isArray(v.motionCues) && v.motionCues.length > 0) {
    changes += v.motionCues.length;
  }
  const htmlText = typeof v.html === "string" && v.html.trim() ? v.html : collectHtmlStageContents(v, assetsDir);
  if (htmlText) {
    const syncMatches = htmlText.match(
      /\b(?:stepCameraBeats|stepSyncedPoseSwap|stepPoseSwap|cuePhase|cuePulse|cueProg)\s*\(/g
    );
    const beatAttrMatches = htmlText.match(/data-visual-beat\b/g);
    const detected = (syncMatches ? syncMatches.length : 0) + (beatAttrMatches ? beatAttrMatches.length : 0);
    // Avoid double counting if visualBeats/motionCues already declared on visual
    if (detected > 0 && changes === 0) {
      changes += detected;
    } else if (detected > changes) {
      changes = detected;
    }
  }
  return changes;
}

function isRehookScene(scene = {}, index = 0, prevChapter = "") {
  if (!scene || typeof scene !== "object") return false;
  const sbBeat = scene.storyBeat && typeof scene.storyBeat === "object" ? scene.storyBeat : null;
  if (sbBeat) {
    if (sbBeat.isRehook === true) return true;
    const intent = String(sbBeat.intent || "").toLowerCase();
    if (intent === "rehook" || intent === "pattern-interrupt") return true;
  }
  if (index <= 0) return false;
  const clean = stripVoiceMarkup(String(scene.narration || ""));
  const chapterChanged = Boolean(scene.chapter && prevChapter && scene.chapter !== prevChapter);
  if (chapterChanged && REHOOK_PHRASE_RE.test(clean)) return true;
  return REHOOK_PHRASE_RE.test(clean);
}

/**
 * Audit YouTube retention pacing rules:
 * - Visual change / pattern interrupt every 4-6s
 * - Re-hook every 2-3 minutes (120-180s) for long-form multi-scene videos
 * - Narration silence gaps trimmed < 0.4s
 */
function auditRetentionPacing(storyboard = {}, { timeline = [], assetsDir = "" } = {}) {
  const sb = storyboard && typeof storyboard === "object" ? storyboard : {};
  const activeScenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter((s) => s && !s.skipped);
  const tlById = new Map((Array.isArray(timeline) ? timeline : []).map((t) => [t.sceneId, t]));
  const checks = [];

  if (!activeScenes.length) {
    return {
      checks,
      summary: { totalDurationSec: 0, maxVisualIntervalSec: 0, rehookCount: 0, maxRehookGapSec: 0, maxPauseSec: 0 },
    };
  }

  let cursorSec = 0;
  let lastRehookAtSec = 0;
  let rehookCount = 0;
  let maxRehookGapSec = 0;
  let maxVisualIntervalSec = 0;
  let maxPauseSec = 0;
  let prevChapter = "";

  for (let i = 0; i < activeScenes.length; i++) {
    const sc = activeScenes[i];
    const tl = tlById.get(sc.id);
    const durSec = tl && Number(tl.durationSec) > 0 ? Number(tl.durationSec) : estimateSceneDurationSec(sc);
    const isFinalScene = i === activeScenes.length - 1;
    const isOutro = Boolean((sc.storyBeat && sc.storyBeat.intent === "cta") || (sc.visual && sc.visual.template === "outro"));

    const changes = countSceneVisualChanges(sc, assetsDir);
    const avgSpan = Number((durSec / (1 + changes)).toFixed(2));
    maxVisualIntervalSec = Math.max(maxVisualIntervalSec, avgSpan);

    if (durSec > 7.5 && avgSpan > RETENTION_PACING_RULES.visualChangeWarnSec) {
      checks.push({
        id: `pacing-visual-cadence-${sc.id}`,
        scope: sc.id,
        severity: avgSpan > RETENTION_PACING_RULES.visualChangeFailSec ? "fail" : "warn",
        category: "retention-pacing",
        message: `Scene '${sc.id}' runs ${durSec.toFixed(1)}s with ${changes} internal visual beat(s) (~${avgSpan}s per visual change; YouTube retention target is 4-6s). Add camera beats, pose swaps, or split the scene.`,
      });
    }

    const pauseAfter = sc.pauseAfterSec !== undefined ? Number(sc.pauseAfterSec) : 0.25;
    if (Number.isFinite(pauseAfter)) {
      maxPauseSec = Math.max(maxPauseSec, pauseAfter);
      const allowedTrailing = isFinalScene && isOutro ? 0.6 : RETENTION_PACING_RULES.maxSilenceGapSec;
      if (pauseAfter > allowedTrailing) {
        checks.push({
          id: `pacing-pause-after-${sc.id}`,
          scope: sc.id,
          severity: pauseAfter > RETENTION_PACING_RULES.silenceGapFailSec ? "fail" : "warn",
          category: "retention-pacing",
          message: `Scene '${sc.id}' pauseAfterSec is ${pauseAfter}s (exceeds <${RETENTION_PACING_RULES.maxSilenceGapSec}s retention silence limit).`,
        });
      }
    }

    const parsed = parseVoiceScript(sc.narration || "", { emotion: sc.emotion || "neutral", speed: sc.speed });
    for (const seg of parsed.segments) {
      if (seg.kind === "pause" && seg.durationSec > RETENTION_PACING_RULES.maxSilenceGapSec) {
        maxPauseSec = Math.max(maxPauseSec, seg.durationSec);
        checks.push({
          id: `pacing-inline-pause-${sc.id}`,
          scope: sc.id,
          severity: seg.durationSec > RETENTION_PACING_RULES.silenceGapFailSec ? "fail" : "warn",
          category: "retention-pacing",
          message: `Scene '${sc.id}' uses inline [pause ${seg.durationSec}s] (>0.4s gap hurts YouTube retention).`,
        });
        break;
      }
    }

    if (isRehookScene(sc, i, prevChapter)) {
      const gap = Number((cursorSec - lastRehookAtSec).toFixed(1));
      if (i > 0) maxRehookGapSec = Math.max(maxRehookGapSec, gap);
      lastRehookAtSec = cursorSec;
      rehookCount++;
    }

    if (sc.chapter) prevChapter = sc.chapter;
    cursorSec += durSec;
  }

  const totalDurationSec = Number(cursorSec.toFixed(2));
  if (activeScenes.length >= 4 && totalDurationSec >= 180) {
    const tailGap = Number((totalDurationSec - lastRehookAtSec).toFixed(1));
    // Exclude brief closing outro from tail gap when counting last rehook
    const effectiveTailGap = Math.max(0, tailGap - 15);
    maxRehookGapSec = Number(Math.max(maxRehookGapSec, effectiveTailGap).toFixed(1));
    if (maxRehookGapSec > RETENTION_PACING_RULES.rehookGapWarnSec) {
      checks.push({
        id: "pacing-rehook-gap",
        scope: "global",
        severity: maxRehookGapSec > RETENTION_PACING_RULES.rehookGapFailSec ? "fail" : "warn",
        category: "retention-pacing",
        message: `Longest gap without a verbal/visual re-hook is ${maxRehookGapSec}s (target re-hook every 120-180s for long-form retention; mark scenes with storyBeat.isRehook: true).`,
      });
    }
  }

  return {
    checks,
    summary: {
      totalDurationSec,
      maxVisualIntervalSec: Number(maxVisualIntervalSec.toFixed(2)),
      rehookCount,
      maxRehookGapSec: Number(maxRehookGapSec.toFixed(1)),
      maxPauseSec: Number(maxPauseSec.toFixed(2)),
    },
  };
}

/**
 * Audit Scene 1 opening hook speed and check for generic YouTube preamble filler.
 */
function auditOpeningHook(storyboard = {}, { format = "16:9", firstSceneDurationSec = null } = {}) {
  const sb = storyboard && typeof storyboard === "object" ? storyboard : {};
  const activeScenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter((s) => s && !s.skipped);
  if (!activeScenes.length) {
    return { checks: [], hookDurationSec: null };
  }
  const firstScene = activeScenes[0];
  const cleanFirst = stripVoiceMarkup(String(firstScene.narration || "")).trim();
  const targets = FORMAT_DURATION_TARGETS[format === "9:16" ? "9:16" : "16:9"];
  const checks = [];

  if (cleanFirst && HOOK_THROAT_CLEARING_RE.test(cleanFirst)) {
    checks.push({
      id: "yt-hook-throat-clearing",
      scope: firstScene.id || "scene-1",
      severity: "warn",
      category: "yt-hook",
      message: `Scene '${firstScene.id || "scene-1"}' opens with generic YouTube preamble ('Hey guys / Welcome to / Today we're going to'); jump straight into the visual hook.`,
    });
  }

  const preachyHookMatches = Array.from(new Set(cleanFirst.match(PREACHY_TONE_RE) || []));
  if (preachyHookMatches.length) {
    checks.push({
      id: "yt-hook-preachy",
      scope: firstScene.id || "scene-1",
      severity: "fail",
      category: "yt-tone",
      message: `Scene '${firstScene.id || "scene-1"}' opens with scolding/condescending phrasing (${preachyHookMatches.join(", ")}); invite the viewer on a curious adventure instead.`,
    });
  }

  const parsedHookDur = Number(firstSceneDurationSec);
  const hookDurationSec =
    Number.isFinite(parsedHookDur) && parsedHookDur > 0 ? Number(parsedHookDur.toFixed(2)) : estimateSceneDurationSec(firstScene);

  if (hookDurationSec > targets.maxHookSec) {
    checks.push({
      id: "yt-hook-slow",
      scope: firstScene.id || "scene-1",
      severity: "warn",
      category: "yt-hook",
      message: `Opening hook scene runs ~${hookDurationSec}s (target <=${targets.maxHookSec}s for ${format === "9:16" ? "9:16 Shorts" : "16:9"}); tighten Scene 1 so viewers get the payoff immediately.`,
    });
  }

  return { checks, hookDurationSec };
}

/**
 * Audit a video's YouTube algorithm packaging (title, thumbnail, above-the-fold links, chapters, tags, duration, hook, format funnel).
 */
function auditYouTubePackaging({
  meta = {},
  storyboard = {},
  chaptersTxt = "",
  defaultLinks = [],
  brand = {},
  durationSec = null,
  firstSceneDurationSec = null,
  recentTitles = [],
} = {}) {
  const m = meta && typeof meta === "object" ? meta : {};
  const sb = storyboard && typeof storyboard === "object" ? storyboard : {};
  const thumb = sb.thumbnail && typeof sb.thumbnail === "object" ? sb.thumbnail : {};
  const title = String(m.title || sb.title || "").trim();
  const format = String(m.format || sb.format || "16:9").trim();
  const checks = [];

  // 1. Title Optimization
  if (!title || title.length < 12) {
    checks.push({
      id: "yt-title-short",
      scope: "title",
      severity: "fail",
      category: "yt-title",
      message: `Video title '${title || "(empty)"}' is too short (<12 chars) for YouTube discovery.`,
    });
  } else if (title.length > 100) {
    checks.push({
      id: "yt-title-too-long",
      scope: "title",
      severity: "fail",
      category: "yt-title",
      message: `Video title is ${title.length} chars (YouTube hard limit is 100 chars).`,
    });
  } else if (title.length > 70) {
    checks.push({
      id: "yt-title-truncation",
      scope: "title",
      severity: "warn",
      category: "yt-title",
      message: `Video title is ${title.length} chars; mobile Browse feeds truncate past ~70 chars.`,
    });
  }

  if (/^(pocket\s*cloud|waymark|riddle'?s\s*diary|even\s*caster|cad\s*studio)\b[\s:\-–—]/i.test(title)) {
    checks.push({
      id: "yt-title-brand-prefix",
      scope: "title",
      severity: "warn",
      category: "yt-title",
      message: `Title '${title}' opens with an unfamiliar brand prefix; lead with the hook or hardware build instead.`,
    });
  }
  if (/\b(how to use|user guide|demo of|overview of)\b/i.test(title)) {
    checks.push({
      id: "yt-title-manual-framing",
      scope: "title",
      severity: "warn",
      category: "yt-title",
      message: `Title '${title}' sounds like documentation ('How to Use' / 'Demo of'); reframe around what you built or proved.`,
    });
  }

  const preachyTitleMatches = Array.from(new Set(title.match(PREACHY_TONE_RE) || []));
  if (preachyTitleMatches.length) {
    checks.push({
      id: "yt-title-preachy",
      scope: "title",
      severity: "fail",
      category: "yt-tone",
      message: `Title uses scolding/condescending framing (${preachyTitleMatches.join(", ")}); invite viewers on a curious journey instead.`,
    });
  }

  const hasSpecificitySignal =
    /\b(i built|i turned|i wired|i replaced|i ditched|why i|why we|press|turned|built|wired|replaced|writes back|runs|controls|instant|hands-free|zero|no root|open source|for real|e-ink|esp32|android|gpu|tablet|button|waking|tinkering|exploring|testing|building|sending|inside|cozy|local|solar|shed|bluetooth|radio|prototype|paper|watercolor|chips|two|1\.4mb)\b/i.test(
      title
    ) ||
    /(\$\d+|\b\d+\b)/.test(title) ||
    /\?$/.test(title);
  const titleWordCount = title ? title.split(/\s+/).filter(Boolean).length : 0;
  const isShortCuriosityTitle = format === "9:16" && titleWordCount >= 3 && titleWordCount <= 6 && title.length <= 50;
  if (title && !hasSpecificitySignal && !isShortCuriosityTitle) {
    checks.push({
      id: "yt-title-weak-hook",
      scope: "title",
      severity: "warn",
      category: "yt-title",
      message: `Title '${title}' lacks a concrete builder verb, cost/count number, or contrast anchor.`,
    });
  }

  const diversity = auditTitleDiversity(title, recentTitles, { windowSize: 5 });
  if (diversity.checks.length) {
    checks.push(...diversity.checks);
  }

  const titleCliches = Array.from(new Set(title.match(AI_PACKAGING_CLICHE_RE) || []));
  if (titleCliches.length) {
    checks.push({
      id: "yt-title-cliche",
      scope: "title",
      severity: "warn",
      category: "yt-title",
      message: `Title contains B2B/AI cliché phrasing (${titleCliches.join(", ")}).`,
    });
  }

  // 2. Thumbnail Packaging
  const thumbTitle = String(thumb.title || "").trim();
  const thumbSub = String(thumb.subtitle || "").trim();
  const thumbWords = thumbTitle ? thumbTitle.split(/\s+/).filter(Boolean).length : 0;

  if (!thumbTitle) {
    checks.push({
      id: "yt-thumb-missing-title",
      scope: "thumbnail",
      severity: "warn",
      category: "yt-thumbnail",
      message: "Thumbnail has no headline text; add 2-5 punchy words.",
    });
  } else {
    if (thumbWords > 6 || thumbTitle.length > 38) {
      checks.push({
        id: "yt-thumb-wordy",
        scope: "thumbnail",
        severity: "warn",
        category: "yt-thumbnail",
        message: `Thumbnail headline '${thumbTitle}' is ${thumbWords} words / ${thumbTitle.length} chars; keep to <=6 words and <=38 chars for 160px mobile feeds.`,
      });
    }
    if (title && thumbTitle.toLowerCase() === title.toLowerCase()) {
      checks.push({
        id: "yt-thumb-repeats-title",
        scope: "thumbnail",
        severity: "warn",
        category: "yt-thumbnail",
        message: "Thumbnail headline repeats the video title verbatim; complement the title instead.",
      });
    }
  }
  if (thumbSub.length > 48) {
    checks.push({
      id: "yt-thumb-subtitle-clutter",
      scope: "thumbnail",
      severity: "warn",
      category: "yt-thumbnail",
      message: `Thumbnail subtitle (${thumbSub.length} chars) adds mobile clutter; keep <=48 chars or omit.`,
    });
  }
  if (thumb.bgSceneId && !thumb.bgImage) {
    checks.push({
      id: "yt-thumb-bg-scene",
      scope: "thumbnail",
      severity: "warn",
      category: "yt-thumbnail",
      message: "Thumbnail uses bgSceneId instead of a clean textless bgImage.",
    });
  }

  // 3. Above-the-Fold Links & Description Hygiene
  const rawDesc = String(m.description || m.topic || "").trim();
  const topLines = rawDesc.split(/\r?\n/).slice(0, 2).join(" ").trim();
  const descCliches = Array.from(new Set(stripVoiceMarkup(topLines).match(AI_PACKAGING_CLICHE_RE) || []));
  if (descCliches.length) {
    checks.push({
      id: "yt-desc-cliche",
      scope: "description",
      severity: "warn",
      category: "yt-links",
      message: `Description opening uses AI/B2B clichés (${descCliches.join(", ")}).`,
    });
  }
  if (rawDesc.length > 320) {
    checks.push({
      id: "yt-desc-above-fold",
      scope: "description",
      severity: "warn",
      category: "yt-links",
      message: `Description lead (${rawDesc.length} chars) pushes primary GitHub/Blog links below the fold; keep hook <=320 chars.`,
    });
  }

  const repoUrl = String(m.repoUrl || (brand && brand.repoUrl) || "").trim();
  const blogUrl = String(m.blogUrl || "").trim();
  const relatedUrl = String(m.relatedVideoUrl || "").trim();

  if (format !== "9:16" && !repoUrl) {
    checks.push({
      id: "yt-links-missing-repo",
      scope: "links",
      severity: "warn",
      category: "yt-links",
      message: "Missing repoUrl; attach the public GitHub repository for above-the-fold conversion.",
    });
  }
  if (format !== "9:16" && !blogUrl) {
    checks.push({
      id: "yt-links-missing-blog",
      scope: "links",
      severity: "warn",
      category: "yt-links",
      message: "Missing blogUrl; attach a canonical public Waymark blog article URL.",
    });
  }

  const allUrlsToCheck = [
    { field: "repoUrl", url: repoUrl },
    { field: "blogUrl", url: blogUrl },
    { field: "relatedVideoUrl", url: relatedUrl },
    ...(Array.isArray(m.links) ? m.links : []).map((l, idx) => ({
      field: `links[${idx}]`,
      url: typeof l === "string" ? l : l && (l.url || l.href),
    })),
    ...(Array.isArray(defaultLinks) ? defaultLinks : []).map((l, idx) => ({
      field: `defaultLinks[${idx}]`,
      url: typeof l === "string" ? l : l && (l.url || l.href),
    })),
  ].filter((entry) => Boolean(entry.url));

  for (const entry of allUrlsToCheck) {
    const res = canonicalizePublicLink(entry.url);
    if (!res.valid || !res.publicSafe) {
      checks.push({
        id: `yt-link-unsafe-${entry.field}`,
        scope: entry.field,
        severity: "fail",
        category: "yt-links",
        message: res.message,
      });
    } else if (res.issue === "waymark-hash-url") {
      checks.push({
        id: `yt-link-hash-${entry.field}`,
        scope: entry.field,
        severity: "warn",
        category: "yt-links",
        message: res.message,
      });
    }
  }

  // 4. Chapters, Tags, Hashtags & Format Funnel
  const cleanChapters = String(chaptersTxt || "").trim();
  const chapterSummary = parseChaptersSummary(cleanChapters);
  if (cleanChapters) {
    if (!chapterSummary.startsAtZero) {
      checks.push({
        id: "yt-chapters-zero",
        scope: "chapters",
        severity: "warn",
        category: "yt-discovery",
        message: "Chapters must begin at 00:00 for YouTube Key Moments.",
      });
    }
    if (format !== "9:16" && chapterSummary.count < 3) {
      checks.push({
        id: "yt-chapters-count",
        scope: "chapters",
        severity: "warn",
        category: "yt-discovery",
        message: `Found ${chapterSummary.count} chapters; YouTube requires >=3 chapters for Key Moments.`,
      });
    }
    if (format !== "9:16" && chapterSummary.minSpacingSec !== null && chapterSummary.minSpacingSec < 10) {
      checks.push({
        id: "yt-chapters-spacing",
        scope: "chapters",
        severity: "warn",
        category: "yt-discovery",
        message: `Shortest chapter is ${chapterSummary.minSpacingSec}s; YouTube Key Moments require >=10s per chapter.`,
      });
    }
  }

  const tags = Array.isArray(m.tags) ? m.tags.map((t) => String(t || "").trim()).filter(Boolean) : [];
  const totalTagChars = tags.reduce((sum, t) => sum + t.length, 0);
  if (tags.length < 6) {
    checks.push({
      id: "yt-tags-few",
      scope: "tags",
      severity: "warn",
      category: "yt-discovery",
      message: `Only ${tags.length} tags set; aim for 8-14 focused discovery tags.`,
    });
  } else if (tags.length > 16 || totalTagChars > 480) {
    checks.push({
      id: "yt-tags-bloat",
      scope: "tags",
      severity: "warn",
      category: "yt-discovery",
      message: `Tags count (${tags.length}) or char total (${totalTagChars}) is bloated; keep <=15 focused tags and <=480 chars.`,
    });
  }

  const hashtags = buildOptimizedHashtags({ meta: m, storyboard: sb });
  if (hashtags.length === 0 || hashtags.length > 4) {
    checks.push({
      id: "yt-hashtags-count",
      scope: "hashtags",
      severity: "warn",
      category: "yt-discovery",
      message: `Hashtags count (${hashtags.length}) out of range (target 1-4).`,
    });
  }

  const parsedDur = Number(durationSec);
  let effectiveDurationSec = Number.isFinite(parsedDur) && parsedDur > 0 ? Number(parsedDur.toFixed(2)) : null;
  let durationEstimated = false;
  if (effectiveDurationSec === null) {
    const est = estimateStoryboardDurationSec(sb);
    if (est !== null && est > 0) {
      effectiveDurationSec = est;
      durationEstimated = true;
    }
  }
  const durationTarget = FORMAT_DURATION_TARGETS[format === "9:16" ? "9:16" : "16:9"];

  if (effectiveDurationSec !== null && effectiveDurationSec > 0) {
    if (format === "9:16") {
      if (effectiveDurationSec > durationTarget.hardMaxSec) {
        checks.push({
          id: "yt-duration-short-over-limit",
          scope: "duration",
          severity: "fail",
          category: "yt-duration",
          message: `9:16 Short duration (${Math.round(effectiveDurationSec)}s) exceeds YouTube Shorts 180s limit.`,
        });
      } else if (effectiveDurationSec > 60) {
        checks.push({
          id: "yt-duration-short-too-long",
          scope: "duration",
          severity: "warn",
          category: "yt-duration",
          message: `9:16 Short is ${Math.round(effectiveDurationSec)}s; aim for ${durationTarget.idealMinSec}-${durationTarget.idealMaxSec}s for peak Shorts completion and loops.`,
        });
      } else if (effectiveDurationSec < durationTarget.minSec) {
        checks.push({
          id: "yt-duration-short-too-short",
          scope: "duration",
          severity: "warn",
          category: "yt-duration",
          message: `9:16 Short is only ${Math.round(effectiveDurationSec)}s; target ${durationTarget.idealMinSec}-${durationTarget.idealMaxSec}s for stronger viewer satisfaction.`,
        });
      }
    } else if (effectiveDurationSec >= 45 && effectiveDurationSec < durationTarget.minSec) {
      checks.push({
        id: "yt-duration-dead-zone",
        scope: "duration",
        severity: "warn",
        category: "yt-duration",
        message: `16:9 video is ${Math.round(effectiveDurationSec)}s (60-150s Browse dead zone); expand to ${durationTarget.idealMinSec}-${durationTarget.idealMaxSec}s (3-8 min) or cut a 30-58s 9:16 Short.`,
      });
    }
  }

  if (format === "16:9" && effectiveDurationSec !== null && effectiveDurationSec >= 45 && effectiveDurationSec <= 120 && !relatedUrl) {
    checks.push({
      id: "yt-format-funnel",
      scope: "format",
      severity: "warn",
      category: "yt-discovery",
      message: `${Math.round(effectiveDurationSec)}s 16:9 video has no relatedVideoUrl cross-link; attach a related video or companion 9:16 Short for discovery funneling.`,
    });
  }

  const hookAudit = auditOpeningHook(sb, { format, firstSceneDurationSec });
  if (hookAudit.checks.length) {
    checks.push(...hookAudit.checks);
  }

  const retentionAudit = auditRetentionPacing(sb);
  const pkgPacingChecks = retentionAudit.checks.filter(
    (c) => c.id === "pacing-rehook-gap" || c.id.startsWith("pacing-visual-cadence-")
  );
  if (pkgPacingChecks.length) {
    checks.push(...pkgPacingChecks);
  }

  const failCount = checks.filter((c) => c.severity === "fail").length;
  const warnCount = checks.filter((c) => c.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - failCount * 20 - warnCount * 8));
  return {
    passed: failCount === 0 && score >= 80,
    score,
    failCount,
    warnCount,
    checks,
    summary: {
      title,
      titleLength: title.length,
      titleArchetype: diversity.pattern.archetype,
      openingFrame: diversity.openingFrame,
      recentTitlesCompared: diversity.comparedCount,
      suggestedArchetypes: diversity.suggestedArchetypes,
      format,
      durationSec: effectiveDurationSec,
      durationEstimated,
      durationTarget,
      midRollEligible: format === "16:9" && effectiveDurationSec !== null && effectiveDurationSec >= 480,
      isTenMinSweetSpot:
        format === "16:9" && effectiveDurationSec !== null && effectiveDurationSec >= 480 && effectiveDurationSec <= 720,
      hasCompanionLink: Boolean(relatedUrl),
      hookDurationSec: hookAudit.hookDurationSec,
      rehookCount: retentionAudit.summary.rehookCount,
      maxRehookGapSec: retentionAudit.summary.maxRehookGapSec,
      maxVisualIntervalSec: retentionAudit.summary.maxVisualIntervalSec,
      thumbTitle,
      thumbWords,
      hashtags,
      tagCount: tags.length,
      chapterCount: chapterSummary.count,
      hasRepoUrl: Boolean(repoUrl),
      hasBlogUrl: Boolean(blogUrl),
      hasRelatedVideoUrl: Boolean(relatedUrl),
    },
  };
}

module.exports = {
  AI_PACKAGING_CLICHE_RE,
  PREACHY_TONE_RE,
  TITLE_ARCHETYPES,
  FORMAT_DURATION_TARGETS,
  RETENTION_PACING_RULES,
  CHANNEL_VOICE_GUIDE,
  canonicalizePublicLink,
  buildOptimizedHashtags,
  parseChaptersSummary,
  classifyTitlePattern,
  auditTitleDiversity,
  auditOpeningHook,
  collectHtmlStageContents,
  countSceneVisualChanges,
  isRehookScene,
  auditRetentionPacing,
  auditYouTubePackaging,
};
