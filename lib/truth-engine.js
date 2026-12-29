"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

/**
 * Deterministic Accuracy & Truth Engine for Pocket Cloud Video Studio.
 *
 * Catches:
 *  1. Known pop-science myths & chemical/biological oversimplifications
 *     (e.g. "two harmless liquids" for bombardier beetles, "stored in separate tanks",
 *      "16x more colors" for mantis shrimp, "10% of the brain", etc.)
 *  2. Imprecise mechanism / causal phrasing (e.g. "spits" for stomach regurgitation)
 *     and unhedged absolutes ("100% of toads", "completely harmless", "always survives").
 *  3. Auto-detected scientific/factual storyboards missing factCheck.required: true.
 *  4. Missing primary-source verification (fact-check-verified).
 *  5. Low-credibility or unverified sources (Wikipedia, TikTok, Reddit, unverified draft notes, etc.).
 *  6. Missing or unverified per-scene claims ledger (factCheck.claims[]).
 *  7. Stale approval hash mismatch after narration or HUD edits (factCheck.scriptFingerprint).
 *  8. Unbacked numeric stats in narration or HUD absent from notes/claims[].
 */

const KNOWN_MYTH_RULES = Object.freeze([
  {
    id: "bombardier-harmless-liquids",
    contextRe: /\b(?:beetle|bombardier|peroxide|hydroquinone|boiling|enzyme)\b/i,
    patternRe: /\b(?:two\s+)?(?:harmless|safe|benign|non[\s-]?toxic)\s+(?:liquids|chemicals|ingredients|fluids)\b/i,
    message:
      "Oversimplified chemistry: hydroquinone and ~25% hydrogen peroxide are NOT harmless (irritant/caustic), and are co-stored together in one reservoir then pumped onto catalytic enzymes (catalases/peroxidases) in a separate reaction chamber.",
  },
  {
    id: "bombardier-separate-tanks",
    contextRe: /\b(?:beetle|bombardier|peroxide|hydroquinone)\b/i,
    patternRe: /\b(?:stored|kept|held)\s+(?:in\s+)?(?:two\s+)?separate\s+(?:tanks|chambers|reservoirs|compartments|sacs)\b/i,
    message:
      "Anatomy myth: bombardier beetles co-store hydroquinone and hydrogen peroxide together in one reservoir chamber; only the enzyme-lined reaction chamber is separate.",
  },
  {
    id: "mantis-16x-colors",
    contextRe: /\b(?:mantis\s+shrimp|photoreceptor|color\s+cone)\b/i,
    patternRe: /\b(?:16x?|sixteen\s+times?)\s+more\s+colors\b|\bsee(?:s)?\s+(?:16|sixteen)\s+times\s+more\s+colors\b/i,
    message:
      "Vision myth: mantis shrimp have ~16 photoreceptor types for rapid color binning, NOT 16x richer color discrimination than humans (studies show worse fine wavelength discrimination).",
  },
  {
    id: "brain-10-percent",
    contextRe: /./,
    patternRe: /\b(?:only\s+use|humans?\s+use)\s+(?:10|ten)(?:%|\s+percent)\s+of\s+(?:our|their|the)\s+brain/i,
    message: "Neuroscience myth: humans use virtually all regions of the brain, not just 10%.",
  },
  {
    id: "goldfish-3-second",
    contextRe: /\bgoldfish\b/i,
    patternRe: /\b(?:3|three)[\s-]?second\s+memory\b/i,
    message: "Biology myth: goldfish retain memories for months, not 3 seconds.",
  },
  {
    id: "glass-slow-liquid",
    contextRe: /\bglass\b/i,
    patternRe: /\bglass\s+is\s+(?:a\s+)?(?:very\s+)?(?:slow[\s-]?flowing\s+)?liquid\b/i,
    message: "Physics myth: window glass is an amorphous solid that does not visibly flow at room temperature over centuries.",
  },
  {
    id: "bats-blind",
    contextRe: /\bbats?\b/i,
    patternRe: /\bbats?\s+are\s+(?:completely\s+)?blind\b/i,
    message: "Biology myth: all bat species can see; none are completely blind.",
  },
  {
    id: "daddy-longlegs-venom",
    contextRe: /\bdaddy\s+long[\s-]?legs?\b/i,
    patternRe: /\bmost\s+venomous\b/i,
    message: "Biology myth: harvestmen lack venom glands, and cellar spider venom is mild to humans.",
  },
]);

const LOW_CREDIBILITY_SOURCE_RE =
  /\b(?:wikipedia\.org|tiktok\.com|reddit\.com|youtube\.com\/shorts|youtu\.be|trust\s+me|tbd|todo|placeholder|unknown|n\/a)\b/i;

const SCIENTIFIC_MARKER_RE =
  /\b(?:MIT|NASA|NOAA|MBARI|NIH|CDC|WHO|ESA|USGS|USDA|Kobe|Duke|Berkeley|Harvard|Stanford|Oxford|Cambridge|Nature|Science|Biology\s+Letters|PNAS|arXiv|researchers?|scientists?|study|studies|university|journal|X[\s-]?rays?|synchrotron|enzymes?|catalysts?|hydroquinone|peroxide|cavitation|sonoluminescence|photoreceptors?|stomach\s+acid|kelvins?|celsius|fahrenheit|mph|km\/h|species|genus|neurons?|DNA|RNA|evolution|quantum|gravity|volts?|watts?|hertz)\b/i;

const ABSOLUTE_CLAIM_RE =
  /\b(?:100%\s+of\s+(?:toads|predators|people|humans|animals|cases)|completely\s+harmless|impossible\s+to\s+kill|always\s+survives|never\s+dies|proven\s+fact)\b/i;

const NUMBER_WORDS = Object.freeze({
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
});

function stripNarrationMarkup(text = "") {
  return String(text || "")
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtmlEntities(str = "") {
  return String(str || "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&deg;/gi, "°")
    .replace(/&ndash;/gi, "–")
    .replace(/&mdash;/gi, "—");
}

function extractHudTextFromHtml(html = "") {
  const src = String(html || "");
  if (!src) return "";
  const chunks = [];
  const patterns = [
    /class="[^"]*\b(?:hud-kicker|hud-stat|hud-sub|sk-kicker|story-title|story-sub|stat-value|stat-label)\b[^"]*"[^>]*>([\s\S]*?)<\//gi,
    /<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(src)) !== null) {
      const cleaned = decodeHtmlEntities(String(m[1] || "").replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
      if (cleaned) chunks.push(cleaned);
    }
  }
  return Array.from(new Set(chunks)).join(" | ");
}

function readSceneHudText(scene = {}, assetsDir = "") {
  if (!assetsDir || !scene || typeof scene !== "object") return "";
  const htmlSrc = scene.visual && scene.visual.htmlSrc ? String(scene.visual.htmlSrc).trim() : "";
  if (!htmlSrc) return "";
  try {
    const safeName = path.basename(htmlSrc);
    const full = path.join(assetsDir, safeName);
    if (!fs.existsSync(full)) return "";
    return extractHudTextFromHtml(fs.readFileSync(full, "utf8"));
  } catch {
    return "";
  }
}

function isCtaScene(scene = {}) {
  const id = String(scene.id || "").toLowerCase();
  const intent = String((scene.storyBeat && scene.storyBeat.intent) || "").toLowerCase();
  return intent === "cta" || intent === "outro" || /\b(?:outro|cta)\b/.test(id);
}

function normalizeClaimEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const sceneId = String(raw.sceneId || raw.scope || "").trim();
  const claim = String(raw.claim || "").trim();
  const verdict = String(raw.verdict || "unverified").trim().toLowerCase();
  const source = String(raw.source || "").trim();
  const exactQuoteOrFact = String(raw.exactQuoteOrFact || raw.evidence || "").trim();
  const caveat = String(raw.caveat || "").trim();
  if (!sceneId && !claim) return null;
  return {
    sceneId,
    claim,
    verdict,
    source,
    ...(exactQuoteOrFact ? { exactQuoteOrFact } : {}),
    ...(caveat ? { caveat } : {}),
  };
}

function normalizeFactCheck(raw) {
  if (!raw || typeof raw !== "object") return null;
  const claims = Array.isArray(raw.claims) ? raw.claims.map(normalizeClaimEntry).filter(Boolean) : [];
  const out = {
    required: Boolean(raw.required),
    ...(raw.strictClaims !== undefined ? { strictClaims: Boolean(raw.strictClaims) } : {}),
    verified: Boolean(raw.verified),
    sources: Array.isArray(raw.sources)
      ? raw.sources.map((x) => String(x || "").trim()).filter(Boolean)
      : [],
  };
  if (raw.verifiedAt) out.verifiedAt = String(raw.verifiedAt).trim();
  if (raw.scriptFingerprint) out.scriptFingerprint = String(raw.scriptFingerprint).trim();
  if (claims.length) out.claims = claims;
  if (raw.notes) out.notes = String(raw.notes).trim();
  return out;
}

function computeFactScriptFingerprint(storyboard = {}, { assetsDir = "" } = {}) {
  const sb = storyboard && typeof storyboard === "object" ? storyboard : {};
  const scenes = Array.isArray(sb.scenes) ? sb.scenes : [];
  const parts = [];
  for (const sc of scenes) {
    if (!sc || sc.skipped || isCtaScene(sc)) continue;
    const v = sc.visual && typeof sc.visual === "object" ? sc.visual : {};
    const hudText = readSceneHudText(sc, assetsDir);
    parts.push(
      [
        String(sc.id || ""),
        stripNarrationMarkup(sc.narration || ""),
        String(v.kicker || "").trim(),
        String(v.title || "").trim(),
        String(v.subtitle || "").trim(),
        hudText,
      ].join("\u001f")
    );
  }
  return crypto.createHash("sha1").update(parts.join("\u001e")).digest("hex").slice(0, 16);
}

/**
 * Extract normalized significant numeric values from digits and spoken English number phrases.
 * Ignores trivial filler counts ("one beetle", "two liquids") unless paired with units/symbols.
 */
function extractNumbersFromText(text = "", { includeAllDigits = false } = {}) {
  const src = String(text || "");
  const out = new Set();

  // 1) Digit numbers (e.g. 212°F, 100°C, 500, 43%, 12–107, 16, 2015)
  const digitRe = /\b(\d+(?:[.,]\d+)?)\s*(%|[°]?[FCK]|mph|km\/h|x|hz|min(?:utes?)?|sec(?:onds?)?|years?|percent)?\b/gi;
  let m;
  while ((m = digitRe.exec(src)) !== null) {
    const numStr = m[1].replace(/,/g, "");
    const num = Number(numStr);
    if (!Number.isFinite(num)) continue;
    const hasUnit = Boolean(m[2]);
    if (includeAllDigits || hasUnit || num >= 10) {
      out.add(String(num));
    }
  }

  // 2) Spoken compound numbers: "five hundred", "forty-three", "a hundred", "sixteen"
  const low = src.toLowerCase();
  const hundredRe = /\b(a|one|two|three|four|five|six|seven|eight|nine)\s+hundred\b/g;
  while ((m = hundredRe.exec(low)) !== null) {
    const mult = m[1] === "a" ? 1 : NUMBER_WORDS[m[1]] || 1;
    out.add(String(mult * 100));
  }

  const tensOnesRe = /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(one|two|three|four|five|six|seven|eight|nine))?\b/g;
  while ((m = tensOnesRe.exec(low)) !== null) {
    const val = (NUMBER_WORDS[m[1]] || 0) + (m[2] ? NUMBER_WORDS[m[2]] || 0 : 0);
    if (val >= 10) out.add(String(val));
  }

  const teensRe = /\b(ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/g;
  while ((m = teensRe.exec(low)) !== null) {
    const val = NUMBER_WORDS[m[1]];
    if (val >= 10) out.add(String(val));
  }

  return Array.from(out);
}

function extractSceneFactualSignals(scene = {}, { assetsDir = "" } = {}) {
  const sc = scene && typeof scene === "object" ? scene : {};
  const v = sc.visual && typeof sc.visual === "object" ? sc.visual : {};
  const cleanNarration = stripNarrationMarkup(sc.narration || "");
  const hudText = readSceneHudText(sc, assetsDir);
  const visualMeta = [v.kicker, v.title, v.subtitle].filter(Boolean).join(" | ");
  const combinedText = [cleanNarration, visualMeta, hudText].filter(Boolean).join(" — ");

  const numbers = extractNumbersFromText(combinedText);
  const sciMatches = [];
  const sciScan = new RegExp(SCIENTIFIC_MARKER_RE.source, "gi");
  let sm;
  while ((sm = sciScan.exec(combinedText)) !== null) {
    const tok = sm[0].trim();
    if (tok && !sciMatches.some((x) => x.toLowerCase() === tok.toLowerCase())) {
      sciMatches.push(tok);
    }
  }

  const isFactual = !isCtaScene(sc) && (numbers.length > 0 || sciMatches.length > 0);
  return {
    sceneId: String(sc.id || ""),
    isCta: isCtaScene(sc),
    isFactual,
    cleanNarration,
    visualMeta,
    hudText,
    combinedText,
    numbers,
    scientificMarkers: sciMatches,
  };
}

function auditStoryboardTruth(storyboard = {}, { assetsDir = "" } = {}) {
  const sb = storyboard && typeof storyboard === "object" ? storyboard : {};
  const scenes = Array.isArray(sb.scenes) ? sb.scenes.filter((s) => s && !s.skipped) : [];
  const factCheck = normalizeFactCheck(sb.factCheck);
  const scriptFingerprint = computeFactScriptFingerprint(sb, { assetsDir });
  const checks = [];
  const mythMatches = [];
  const factualSceneIds = [];
  const allNumbers = new Set();
  const numberSources = [];

  const sceneSignals = scenes.map((sc) => extractSceneFactualSignals(sc, { assetsDir }));
  const globalCorpus = sceneSignals.map((s) => s.combinedText).join("\n");
  const isRegurgitationStory =
    /\bstomach\b/i.test(globalCorpus) &&
    /\bswallow(?:s|ed|ing)?\b/i.test(globalCorpus) &&
    /\b(?:vomit(?:s|ed|ing)?|threw\s+(?:them|it)\s+up|throws?\s+(?:them|it)\s+(?:back\s+)?up|regurgitat\w*|minutes?)\b/i.test(
      globalCorpus
    );

  for (const sig of sceneSignals) {
    if (sig.isFactual) {
      factualSceneIds.push(sig.sceneId);
      for (const n of sig.numbers) {
        allNumbers.add(n);
        numberSources.push({ sceneId: sig.sceneId, num: n });
      }
    }

    // 1. Known myth & scientific oversimplification guard (scans narration + visual meta + HUD!)
    for (const rule of KNOWN_MYTH_RULES) {
      const ctxOk = rule.contextRe.test(sig.combinedText) || rule.contextRe.test(globalCorpus);
      if (ctxOk && rule.patternRe.test(sig.combinedText)) {
        const hit = (sig.combinedText.match(rule.patternRe) || [""])[0];
        mythMatches.push({ ruleId: rule.id, sceneId: sig.sceneId, match: hit });
        checks.push({
          id: `truth-known-myth-${rule.id}`,
          scope: sig.sceneId || "storyboard",
          severity: "fail",
          category: "fact-check",
          message: `Scene '${sig.sceneId}' contains inaccurate/oversimplified phrasing ("${hit}"): ${rule.message}`,
        });
      }
    }

    // 2. Imprecise mechanism / causal phrasing warnings
    if (isRegurgitationStory && /\bspits?\b|\bspitting\b/i.test(sig.cleanNarration)) {
      checks.push({
        id: `truth-imprecise-mechanism-${sig.sceneId}`,
        scope: sig.sceneId,
        severity: "warn",
        category: "fact-check",
        message: `Scene '${sig.sceneId}' uses "spits" for delayed stomach regurgitation; use exact phrasing ("throws it back up" / "vomits it back out") to match the study.`,
      });
    }

    if (!sig.isCta && ABSOLUTE_CLAIM_RE.test(sig.combinedText)) {
      const absHit = (sig.combinedText.match(ABSOLUTE_CLAIM_RE) || [""])[0];
      checks.push({
        id: `truth-unhedged-absolute-${sig.sceneId}`,
        scope: sig.sceneId,
        severity: "warn",
        category: "fact-check",
        message: `Scene '${sig.sceneId}' uses unhedged absolute wording ("${absHit}"); scope it explicitly to the measured study population/sample.`,
      });
    }
  }

  // Deduplicate repeated myth checks with same id+scope
  const dedupedChecks = [];
  const seenIds = new Set();
  for (const c of checks) {
    const key = `${c.id}::${c.scope}`;
    if (!seenIds.has(key)) {
      seenIds.add(key);
      dedupedChecks.push(c);
    }
  }

  // 3. Auto-detection when factCheck is missing or required=false on factual/science videos
  if ((!factCheck || factCheck.required !== true) && factualSceneIds.length > 0) {
    dedupedChecks.push({
      id: "truth-factcheck-missing",
      scope: "storyboard",
      severity: factualSceneIds.length >= 3 ? "fail" : "warn",
      category: "fact-check",
      message: `Detected ${factualSceneIds.length} factual/scientific scene(s) (${factualSceneIds.join(", ")}) without factCheck.required: true; verify claims against primary sources before publishing.`,
    });
  }

  // 4. Primary-source verification gate (preserves legacy ID 'fact-check-verified')
  if (factCheck && factCheck.required === true) {
    const hasSources = factCheck.sources.length > 0;
    if (factCheck.verified !== true || !hasSources) {
      dedupedChecks.push({
        id: "fact-check-verified",
        scope: "storyboard",
        severity: "fail",
        category: "fact-check",
        message:
          "Storyboard marks factual content as required to be fact-checked, but factCheck.verified !== true or factCheck.sources is empty; verify every factual claim against primary sources before rendering.",
      });
    }

    // 5. Source quality guard
    for (const src of factCheck.sources) {
      if (LOW_CREDIBILITY_SOURCE_RE.test(src)) {
        dedupedChecks.push({
          id: "truth-source-quality",
          scope: "storyboard",
          severity: "fail",
          category: "fact-check",
          message: `Source '${src}' is a placeholder or low-credibility reference; cite a primary journal, university release, official spec, or repo instead.`,
        });
      } else if (factCheck.strictClaims && !/^https?:\/\//i.test(src)) {
        dedupedChecks.push({
          id: "truth-source-quality",
          scope: "storyboard",
          severity: "warn",
          category: "fact-check",
          message: `Source '${src}' is not a direct primary-source URL; include full https:// links when strictClaims is enabled.`,
        });
      }
    }

    // 6. Per-scene claim ledger coverage
    const claims = Array.isArray(factCheck.claims) ? factCheck.claims : [];
    const strictClaims = Boolean(factCheck.strictClaims);
    for (const cl of claims) {
      if (cl.verdict !== "verified" || !cl.source) {
        dedupedChecks.push({
          id: `truth-claim-unverified-${cl.sceneId || "claim"}`,
          scope: cl.sceneId || "storyboard",
          severity: "fail",
          category: "fact-check",
          message: `Claim in '${cl.sceneId || "storyboard"}' ("${cl.claim.slice(0, 70)}") has verdict='${cl.verdict}' or missing source.`,
        });
      }
    }

    if (strictClaims || claims.length > 0) {
      const covered = new Set(claims.filter((c) => c.verdict === "verified" && c.source).map((c) => c.sceneId));
      const uncovered = factualSceneIds.filter((id) => !covered.has(id));
      if (uncovered.length > 0) {
        dedupedChecks.push({
          id: "truth-claims-missing",
          scope: "storyboard",
          severity: strictClaims ? "fail" : "warn",
          category: "fact-check",
          message: `Factual scene(s) lack verified entries in factCheck.claims[]: ${uncovered.join(", ")}.`,
        });
      }

      // 8. Numeric cross-check against factCheck.notes + verified claim evidence
      const evidenceCorpus = [
        factCheck.notes || "",
        ...claims.map((c) => `${c.claim} ${c.exactQuoteOrFact || ""} ${c.caveat || ""}`),
      ].join(" ");
      const backedNumbers = new Set(extractNumbersFromText(evidenceCorpus, { includeAllDigits: true }));

      const seenUnbacked = new Set();
      for (const ns of numberSources) {
        // Ignore pure range endpoints or 4-digit years only if year matches a source URL/note? Keep simple & strict
        if (!backedNumbers.has(ns.num) && !seenUnbacked.has(`${ns.sceneId}:${ns.num}`)) {
          seenUnbacked.add(`${ns.sceneId}:${ns.num}`);
          dedupedChecks.push({
            id: `truth-numeric-unbacked-${ns.sceneId}-${ns.num}`,
            scope: ns.sceneId,
            severity: strictClaims ? "fail" : "warn",
            category: "fact-check",
            message: `Numeric claim '${ns.num}' in scene '${ns.sceneId}' is not explicitly backed in factCheck.notes or factCheck.claims[].`,
          });
        }
      }
    }

    // 7. Script & HUD staleness hash guard
    if (factCheck.scriptFingerprint && factCheck.scriptFingerprint !== scriptFingerprint) {
      dedupedChecks.push({
        id: "truth-script-stale",
        scope: "storyboard",
        severity: "fail",
        category: "fact-check",
        message: `Narration or HUD text changed after fact-check verification (stored=${factCheck.scriptFingerprint}, current=${scriptFingerprint}); re-verify claims and update factCheck.scriptFingerprint.`,
      });
    }
  }

  const failCount = dedupedChecks.filter((c) => c.severity === "fail").length;
  const warnCount = dedupedChecks.filter((c) => c.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - failCount * 20 - warnCount * 6));

  return {
    passed: failCount === 0 && score >= 80,
    score,
    failCount,
    warnCount,
    scriptFingerprint,
    factualSceneIds,
    extractedNumbers: Array.from(allNumbers),
    mythMatches,
    checks: dedupedChecks,
    summary: {
      required: Boolean(factCheck && factCheck.required),
      strictClaims: Boolean(factCheck && factCheck.strictClaims),
      verified: Boolean(factCheck && factCheck.verified),
      sourceCount: factCheck ? factCheck.sources.length : 0,
      claimCount: factCheck && Array.isArray(factCheck.claims) ? factCheck.claims.length : 0,
      fingerprintStored: factCheck ? factCheck.scriptFingerprint || "" : "",
      fingerprintCurrent: scriptFingerprint,
      fingerprintFresh: !factCheck || !factCheck.scriptFingerprint || factCheck.scriptFingerprint === scriptFingerprint,
    },
  };
}

module.exports = {
  KNOWN_MYTH_RULES,
  normalizeFactCheck,
  computeFactScriptFingerprint,
  extractNumbersFromText,
  extractSceneFactualSignals,
  auditStoryboardTruth,
};
