"use strict";

const fs = require("fs");
const path = require("path");

/**
 * Resolution-locked subtitle layout & typography invariants per aspect ratio.
 * All sizes scale dynamically against explicit PlayResX x PlayResY so libass
 * never falls back to its legacy 384x288 virtual canvas.
 */
const SUBTITLE_RULES = {
  "9:16": {
    maxWordsPerCue: 3,
    maxCharsPerCue: 20,
    maxLinesPerCue: 2,
    fontSizeRatio: 0.056,
    minFontSizeRatio: 0.026,
    maxFontSizeRatio: 0.072,
    marginVRatio: 0.30,
    minMarginVRatio: 0.14,
    maxMarginVRatio: 0.42,
    marginHRatio: 0.075,
    minMarginHRatio: 0.05,
    outlineRatio: 0.0056,
    shadowRatio: 0.0032,
  },
  "16:9": {
    maxWordsPerCue: 7,
    maxCharsPerCue: 38,
    maxLinesPerCue: 2,
    fontSizeRatio: 0.044,
    minFontSizeRatio: 0.028,
    maxFontSizeRatio: 0.058,
    marginVRatio: 0.065,
    minMarginVRatio: 0.04,
    maxMarginVRatio: 0.16,
    marginHRatio: 0.08,
    minMarginHRatio: 0.05,
    outlineRatio: 0.0036,
    shadowRatio: 0.002,
  },
};

const SUBTITLE_STYLES = {
  "shorts-pop": {
    id: "shorts-pop",
    fontName: "Noto Sans",
    bold: -1,
    borderStyle: 1,
    primaryColour: "&H00FFFFFF",
    outlineColour: "&H00120C08",
    backColour: "&H88000000",
    defaultAccentHex: "#fbbf24",
    highlightActiveWord: true,
  },
  "clean-stroke": {
    id: "clean-stroke",
    fontName: "Noto Sans",
    bold: -1,
    borderStyle: 1,
    primaryColour: "&H00FFFFFF",
    outlineColour: "&H00120C08",
    backColour: "&H88000000",
    defaultAccentHex: "#ffffff",
    highlightActiveWord: false,
  },
  "glass-pill": {
    id: "glass-pill",
    fontName: "Noto Sans",
    bold: -1,
    borderStyle: 3,
    primaryColour: "&H00FFFFFF",
    outlineColour: "&H9A080D16",
    backColour: "&H9A080D16",
    defaultAccentHex: "#fbbf24",
    highlightActiveWord: false,
  },
};

function getRulesForFormat(format, width, height) {
  const isVertical =
    String(format || "").trim() === "9:16" ||
    (Number(height) > 0 && Number(width) > 0 && Number(height) > Number(width));
  return {
    key: isVertical ? "9:16" : "16:9",
    isVertical,
    ...SUBTITLE_RULES[isVertical ? "9:16" : "16:9"],
  };
}

function resolveStylePreset(styleName, isVertical) {
  const clean = String(styleName || "").trim().toLowerCase();
  if (SUBTITLE_STYLES[clean]) return SUBTITLE_STYLES[clean];
  if (clean === "bottom" || clean === "" || clean === "default") {
    return isVertical ? SUBTITLE_STYLES["shorts-pop"] : SUBTITLE_STYLES["clean-stroke"];
  }
  return null;
}

/**
 * Convert #RGB or #RRGGBB hex color into ASS &HAABBGGRR format.
 */
function hexToAssColor(hex, alphaHex = "00") {
  let clean = String(hex || "").trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
  }
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    clean = "FBBF24";
  }
  const aa = /^[0-9a-fA-F]{2}$/.test(String(alphaHex || "")) ? String(alphaHex).toUpperCase() : "00";
  const rr = clean.slice(0, 2).toUpperCase();
  const gg = clean.slice(2, 4).toUpperCase();
  const bb = clean.slice(4, 6).toUpperCase();
  return `&H${aa}${bb}${gg}${rr}`;
}

function parseAssColorAlpha(assColor) {
  const m = String(assColor || "").trim().match(/^&H([0-9a-fA-F]{2})([0-9a-fA-F]{6})&?$/i);
  if (!m) return null;
  return parseInt(m[1], 16);
}

function formatAssTime(sec) {
  const totalCs = Math.max(0, Math.round(Number(sec || 0) * 100));
  const cs = totalCs % 100;
  const totalS = Math.floor(totalCs / 100);
  const s = totalS % 60;
  const totalM = Math.floor(totalS / 60);
  const m = totalM % 60;
  const h = Math.floor(totalM / 60);
  const pad2 = (n) => String(n).padStart(2, "0");
  return `${h}:${pad2(m)}:${pad2(s)}.${pad2(cs)}`;
}

function parseAssTime(str) {
  const m = String(str || "").trim().match(/^(\d+):(\d{1,2}):(\d{1,2})\.(\d{1,2})$/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 100;
}

function escapeAssText(text) {
  return String(text || "")
    .replace(/\\/g, "")
    .replace(/\{/g, "(")
    .replace(/\}/g, ")")
    .replace(/\s+/g, " ")
    .trim();
}

function splitWordsClean(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

function endsWithPunct(word) {
  return /[,.;:!?—-]$/.test(String(word || ""));
}

function endsWithSentencePunct(word) {
  return /[.!?]$/.test(String(word || ""));
}

/**
 * Apply optional spoken-to-display caption substitutions (e.g. {"tech janson": "@example"})
 * so burned-in subtitles match on-screen handles/spellings without altering TTS audio hashes.
 */
function applyCaptionDisplayMap(text, displayMap) {
  let out = String(text || "");
  if (!displayMap || typeof displayMap !== "object") return out;
  const entries = Object.entries(displayMap)
    .filter(([k, v]) => String(k || "").trim() && String(v || "").trim())
    .sort((a, b) => b[0].length - a[0].length);
  for (const [rawFrom, rawTo] of entries) {
    const escaped = String(rawFrom)
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\s+/g, "\\s+");
    const re = new RegExp(`(?<![a-zA-Z0-9_@])${escaped}(?![a-zA-Z0-9_])`, "gi");
    out = out.replace(re, String(rawTo).trim());
  }
  return out;
}

function stitchCrossSegmentBoundaries(rawCues, displayMap) {
  const cues = (Array.isArray(rawCues) ? rawCues : [])
    .filter((r) => r && String(r.text || "").replace(/\s+/g, " ").trim())
    .map((r) => ({
      start: Number(r.start) || 0,
      end: Number(r.end) || (Number(r.start) || 0) + 0.5,
      text: String(r.text || "").replace(/\s+/g, " ").trim(),
    }));
  if (cues.length < 2) return cues;

  const multiWordKeys =
    displayMap && typeof displayMap === "object"
      ? Object.keys(displayMap)
          .map((k) => splitWordsClean(k.toLowerCase()))
          .filter((parts) => parts.length >= 2)
      : [];

  const normWord = (w) => String(w || "").toLowerCase().replace(/^[^a-z0-9@]+|[^a-z0-9]+$/g, "");

  for (let i = 0; i < cues.length - 1; i++) {
    const cur = cues[i];
    const next = cues[i + 1];
    if (next.start - cur.end > 0.18) continue;

    const curWords = splitWordsClean(cur.text);
    const nextWords = splitWordsClean(next.text);
    if (!curWords.length || !nextWords.length) continue;

    let moveCount = 0;

    // 1. Stitch multi-word displayMap keys straddling a segment boundary (e.g. "...find tech" | "janson on GitHub.")
    for (const keyParts of multiWordKeys) {
      const kLen = keyParts.length;
      for (let split = 1; split < kLen; split++) {
        if (curWords.length < split || nextWords.length < kLen - split) continue;
        const tailMatch = curWords
          .slice(curWords.length - split)
          .every((w, idx) => normWord(w) === keyParts[idx]);
        const headMatch = nextWords
          .slice(0, kLen - split)
          .every((w, idx) => normWord(w) === keyParts[split + idx]);
        if (tailMatch && headMatch && split > moveCount) {
          moveCount = split;
        }
      }
    }

    // 2. Pull a single post-comma/clause trailing connector word forward (e.g. "...feet, it" | "hovers..." -> "...feet," | "it hovers...")
    if (
      moveCount === 0 &&
      curWords.length >= 3 &&
      endsWithPunct(curWords[curWords.length - 2]) &&
      !endsWithPunct(curWords[curWords.length - 1])
    ) {
      moveCount = 1;
    }

    if (moveCount > 0 && curWords.length > moveCount) {
      const moved = curWords.splice(curWords.length - moveCount, moveCount);
      const movedChars = moved.join(" ").length;
      const curTotalChars = Math.max(1, cur.text.length);
      const curSpan = Math.max(0.12, cur.end - cur.start);
      const delta = Math.min(curSpan - 0.12, (movedChars / curTotalChars) * curSpan);
      const newSplit = Number(Math.max(cur.start + 0.12, cur.end - delta).toFixed(3));
      cur.text = curWords.join(" ");
      cur.end = newSplit;
      next.start = Math.min(next.start, newSplit);
      next.text = `${moved.join(" ")} ${nextWords.join(" ")}`.trim();
    }
  }
  return cues;
}

/**
 * Split multi-clause caption segments into short, balanced, proportional cues
 * (e.g. 2-4 words / <=22 chars on 9:16 Shorts) avoiding single-word orphans.
 */
function chunkCaptionSegments(rawCues, opts = {}) {
  const rules = getRulesForFormat(opts.format, opts.width, opts.height);
  const maxWords = Math.max(2, Math.min(10, Number(opts.maxWordsPerCue) || rules.maxWordsPerCue));
  const maxChars = Math.max(12, Math.min(60, Number(opts.maxCharsPerCue) || rules.maxCharsPerCue));
  const displayMap = opts.displayMap && typeof opts.displayMap === "object" ? opts.displayMap : null;

  const preparedCues = stitchCrossSegmentBoundaries(rawCues, displayMap);
  const out = [];
  let cursorFloor = 0;

  for (const raw of preparedCues) {
    if (!raw) continue;
    const rawText = String(raw.text || "").replace(/\s+/g, " ").trim();
    const text = displayMap ? applyCaptionDisplayMap(rawText, displayMap).replace(/\s+/g, " ").trim() : rawText;
    if (!text) continue;
    let segStart = Math.max(cursorFloor, Number(raw.start) || 0);
    let segEnd = Math.max(segStart + 0.2, Number(raw.end) || segStart + 0.5);
    const words = splitWordsClean(text);
    if (!words.length) continue;

    // Group words greedily while respecting maxWords, maxChars, and phrase punctuation
    const groups = [];
    let cur = [];
    let curChars = 0;

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const nextChars = cur.length ? curChars + 1 + w.length : w.length;
      const wouldExceedWords = cur.length >= maxWords;
      const wouldExceedChars = cur.length >= 1 && nextChars > maxChars;
      const remaining = words.length - i;

      if (cur.length > 0 && (wouldExceedWords || wouldExceedChars)) {
        groups.push(cur);
        cur = [w];
        curChars = w.length;
      } else {
        cur.push(w);
        curChars = nextChars;
      }

      // Clean phrase break if punctuation finishes a balanced >=2 word chunk with >=2 words left
      if (
        cur.length >= 2 &&
        remaining - 1 >= 2 &&
        endsWithPunct(w) &&
        i < words.length - 1
      ) {
        groups.push(cur);
        cur = [];
        curChars = 0;
      }
    }
    if (cur.length) groups.push(cur);

    // Rebalance trailing 1-word orphan if predecessor has >= 3 words and combined length fits cleanly
    if (groups.length >= 2) {
      const last = groups[groups.length - 1];
      const prev = groups[groups.length - 2];
      if (last.length === 1 && prev.length >= 3) {
        const moved = prev.pop();
        const cand = [moved, ...last];
        if (cand.join(" ").length <= maxChars + 4) {
          groups[groups.length - 1] = cand;
        } else {
          prev.push(moved);
        }
      }
    }

    const totalSpan = Math.max(0.2, segEnd - segStart);
    const weights = groups.map((g) => {
      const joined = g.join(" ");
      return Math.max(2, joined.length + (endsWithPunct(joined) ? 2 : 0));
    });
    const weightSum = weights.reduce((a, b) => a + b, 0) || 1;

    let subCursor = segStart;
    for (let gi = 0; gi < groups.length; gi++) {
      const gText = groups[gi].join(" ");
      const isLast = gi === groups.length - 1;
      const share = (weights[gi] / weightSum) * totalSpan;
      let gEnd = isLast ? segEnd : subCursor + Math.max(0.18, share);
      if (!isLast && gEnd > segEnd - 0.16 * (groups.length - 1 - gi)) {
        gEnd = Math.max(subCursor + 0.16, segEnd - 0.16 * (groups.length - 1 - gi));
      }
      gEnd = Math.max(subCursor + 0.12, Math.min(segEnd, gEnd));
      out.push({
        start: Number(subCursor.toFixed(3)),
        end: Number(gEnd.toFixed(3)),
        text: gText,
      });
      subCursor = gEnd;
    }
    cursorFloor = segEnd;
  }

  // Merge non-sentence-ending 1-word orphans forward across tight segment boundaries when they fit cleanly
  for (let i = 0; i < out.length - 1; i++) {
    const cur = out[i];
    const next = out[i + 1];
    const curWords = splitWordsClean(cur.text);
    const nextWords = splitWordsClean(next.text);
    if (
      curWords.length === 1 &&
      !endsWithSentencePunct(curWords[0]) &&
      next.start - cur.end <= 0.15 &&
      curWords.length + nextWords.length <= maxWords
    ) {
      const merged = `${cur.text} ${next.text}`.trim();
      if (merged.length <= maxChars) {
        next.start = cur.start;
        next.text = merged;
        out.splice(i, 1);
        i--;
      }
    }
  }

  return out;
}

/**
 * Generate a PlayRes-locked ASS subtitle script cleanly formatted for FFmpeg's libass filter.
 */
function buildAssSubtitles(rawCues, opts = {}) {
  const width = Math.max(320, Math.round(Number(opts.width) || (opts.format === "9:16" ? 1080 : 1920)));
  const height = Math.max(240, Math.round(Number(opts.height) || (opts.format === "9:16" ? 1920 : 1080)));
  const rules = getRulesForFormat(opts.format, width, height);
  const preset = resolveStylePreset(opts.style, rules.isVertical) || SUBTITLE_STYLES["shorts-pop"];

  const fontName = String(opts.fontName || preset.fontName || "Noto Sans").trim();
  const bold = opts.bold !== undefined ? (opts.bold ? -1 : 0) : preset.bold;
  const resolvedFontSizeRatio =
    Number.isFinite(Number(opts.fontSizeRatio)) && Number(opts.fontSizeRatio) > 0
      ? Math.max(rules.minFontSizeRatio, Math.min(rules.maxFontSizeRatio, Number(opts.fontSizeRatio)))
      : rules.fontSizeRatio;
  const fontSize = Math.max(
    18,
    Math.round(Number(opts.fontSize) > 0 ? Number(opts.fontSize) : height * resolvedFontSizeRatio)
  );
  const resolvedMarginVRatio =
    Number.isFinite(Number(opts.marginVRatio)) && Number(opts.marginVRatio) > 0
      ? Math.max(rules.minMarginVRatio, Math.min(rules.maxMarginVRatio, Number(opts.marginVRatio)))
      : rules.marginVRatio;
  const marginV = Math.max(
    16,
    Math.round(Number(opts.marginV) >= 0 ? Number(opts.marginV) : height * resolvedMarginVRatio)
  );
  const marginH = Math.max(
    24,
    Math.round(Number(opts.marginH) >= 0 ? Number(opts.marginH) : width * rules.marginHRatio)
  );
  const outline = Math.max(2, Math.round(height * rules.outlineRatio));
  const shadow = Math.max(1, Math.round(height * rules.shadowRatio));
  const highlightActiveWord =
    opts.highlightActiveWord !== undefined ? Boolean(opts.highlightActiveWord) : Boolean(preset.highlightActiveWord);
  const accentHex = opts.accentColor || opts.accent || preset.defaultAccentHex;
  const accentAss = hexToAssColor(accentHex, "00");

  const cues = opts.prechunked
    ? (Array.isArray(rawCues) ? rawCues : [])
    : chunkCaptionSegments(rawCues, {
        format: rules.key,
        width,
        height,
        maxWordsPerCue: opts.maxWordsPerCue,
        maxCharsPerCue: opts.maxCharsPerCue,
        displayMap: opts.displayMap,
      });

  const events = [];
  for (const cue of cues) {
    if (!cue || !cue.text) continue;
    const start = Math.max(0, Number(cue.start) || 0);
    const end = Math.max(start + 0.12, Number(cue.end) || start + 0.5);
    const safeWords = splitWordsClean(cue.text).map(escapeAssText).filter(Boolean);
    if (!safeWords.length) continue;

    if (!highlightActiveWord) {
      events.push({
        start,
        end,
        text: safeWords.join(" "),
      });
      continue;
    }
    if (safeWords.length === 1) {
      events.push({
        start,
        end,
        text: `{\\c${accentAss}&}${safeWords[0]}{\\r}`,
      });
      continue;
    }

    const totalLen = safeWords.reduce((sum, w) => sum + Math.max(2, w.length), 0) || 1;
    const span = end - start;
    let wCursor = start;
    for (let wi = 0; wi < safeWords.length; wi++) {
      const isLast = wi === safeWords.length - 1;
      const wShare = (Math.max(2, safeWords[wi].length) / totalLen) * span;
      let wEnd = isLast ? end : wCursor + Math.max(0.08, wShare);
      if (!isLast) {
        const minRem = 0.06 * (safeWords.length - 1 - wi);
        if (wEnd > end - minRem) wEnd = Math.max(wCursor + 0.05, end - minRem);
      }
      wEnd = Math.max(wCursor + 0.04, Math.min(end, wEnd));
      const rendered = safeWords
        .map((w, idx) => (idx === wi ? `{\\c${accentAss}&}${w}{\\r}` : w))
        .join(" ");
      events.push({
        start: Number(wCursor.toFixed(3)),
        end: Number(wEnd.toFixed(3)),
        text: rendered,
      });
      wCursor = wEnd;
    }
  }

  const lines = [
    "[Script Info]",
    `; Generated by Pocket Cloud Video Studio subtitle-engine (${rules.key} / ${preset.id})`,
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "ScaledBorderAndShadow: yes",
    "WrapStyle: 2",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    [
      "Style: Default",
      fontName,
      fontSize,
      preset.primaryColour,
      accentAss,
      preset.outlineColour,
      preset.backColour,
      bold,
      0,
      0,
      0,
      100,
      100,
      0,
      0,
      preset.borderStyle,
      preset.borderStyle === 3 ? Math.max(12, Math.round(outline * 2.2)) : outline,
      preset.borderStyle === 3 ? 0 : shadow,
      2,
      marginH,
      marginH,
      marginV,
      1,
    ].join(","),
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...events.map(
      (ev) => `Dialogue: 0,${formatAssTime(ev.start)},${formatAssTime(ev.end)},Default,,0,0,0,,${ev.text}`
    ),
    "",
  ];

  return lines.join("\n");
}

function stripAssTags(text) {
  return String(text || "")
    .replace(/\{[^}]*\}/g, "")
    .replace(/\\N/g, "\n")
    .replace(/\s+\n/g, "\n")
    .replace(/\n\s+/g, "\n")
    .trim();
}

/**
 * Parse an ASS string or file path into structured resolution, styles, and dialogue cues.
 */
function parseAssFile(input) {
  let content = String(input || "");
  if (content && !content.includes("\n") && fs.existsSync(content)) {
    content = fs.readFileSync(content, "utf8");
  }
  const res = {
    playResX: 0,
    playResY: 0,
    wrapStyle: null,
    styles: [],
    dialogues: [],
  };
  let section = "";
  let styleCols = null;
  let eventCols = null;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(";")) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      section = secMatch[1].trim().toLowerCase();
      continue;
    }
    if (section === "script info") {
      const m = line.match(/^([^:]+):\s*(.+)$/);
      if (m) {
        const k = m[1].trim().toLowerCase();
        const v = m[2].trim();
        if (k === "playresx") res.playResX = Number(v) || 0;
        else if (k === "playresy") res.playResY = Number(v) || 0;
        else if (k === "wrapstyle") res.wrapStyle = Number(v);
      }
      continue;
    }
    if (section === "v4+ styles") {
      if (/^Format:/i.test(line)) {
        styleCols = line.slice(7).split(",").map((c) => c.trim());
      } else if (/^Style:/i.test(line) && styleCols) {
        const vals = line.slice(6).split(",").map((v) => v.trim());
        const obj = {};
        for (let i = 0; i < styleCols.length; i++) obj[styleCols[i]] = vals[i];
        res.styles.push({
          name: obj.Name || "Default",
          fontName: obj.Fontname || "",
          fontSize: Number(obj.Fontsize) || 0,
          primaryColour: obj.PrimaryColour || "",
          outlineColour: obj.OutlineColour || "",
          backColour: obj.BackColour || "",
          borderStyle: Number(obj.BorderStyle) || 1,
          outline: Number(obj.Outline) || 0,
          shadow: Number(obj.Shadow) || 0,
          alignment: Number(obj.Alignment) || 2,
          marginL: Number(obj.MarginL) || 0,
          marginR: Number(obj.MarginR) || 0,
          marginV: Number(obj.MarginV) || 0,
        });
      }
      continue;
    }
    if (section === "events") {
      if (/^Format:/i.test(line)) {
        eventCols = line.slice(7).split(",").map((c) => c.trim());
      } else if (/^Dialogue:/i.test(line) && eventCols) {
        const rest = line.slice(9).trim();
        const cols = [];
        let cursor = 0;
        for (let i = 0; i < eventCols.length - 1; i++) {
          const commaIdx = rest.indexOf(",", cursor);
          if (commaIdx === -1) break;
          cols.push(rest.slice(cursor, commaIdx).trim());
          cursor = commaIdx + 1;
        }
        cols.push(rest.slice(cursor));
        const obj = {};
        for (let i = 0; i < eventCols.length; i++) obj[eventCols[i]] = cols[i] !== undefined ? cols[i] : "";
        const rawText = String(obj.Text || "");
        const plainText = stripAssTags(rawText);
        res.dialogues.push({
          startSec: parseAssTime(obj.Start),
          endSec: parseAssTime(obj.End),
          style: obj.Style || "Default",
          rawText,
          plainText,
          lines: plainText ? plainText.split("\n") : [],
        });
      }
    }
  }
  return res;
}

/**
 * Pre-flight storyboard subtitle configuration check (catches bad captions config before render).
 */
function auditSubtitleConfig(storyboard) {
  const checks = [];
  const sb = storyboard && typeof storyboard === "object" ? storyboard : {};
  const cap = sb.captions && typeof sb.captions === "object" ? sb.captions : {};
  if (!cap.burnIn) return checks;

  const isVertical = String(sb.format || "").trim() === "9:16";
  const refWidth = isVertical ? 1080 : 1920;
  const refHeight = isVertical ? 1920 : 1080;
  const rules = getRulesForFormat(sb.format, refWidth, refHeight);

  if (cap.style && !resolveStylePreset(cap.style, rules.isVertical)) {
    checks.push({
      id: "sub-invalid-style",
      scope: "captions",
      severity: "warn",
      category: "subtitle-quality",
      message: `Unknown caption style '${cap.style}'; falling back to resolution-safe '${rules.isVertical ? "shorts-pop" : "clean-stroke"}'.`,
    });
  }
  if (Number.isFinite(Number(cap.fontSize)) && Number(cap.fontSize) > 0) {
    const ratio = Number(cap.fontSize) / refHeight;
    if (ratio < rules.minFontSizeRatio || ratio > rules.maxFontSizeRatio) {
      checks.push({
        id: "sub-font-blown-out",
        scope: "captions",
        severity: "fail",
        category: "subtitle-quality",
        message: `Explicit captions.fontSize=${cap.fontSize} produces ${(ratio * 100).toFixed(1)}% frame height on ${rules.key} (allowed ${(rules.minFontSizeRatio * 100).toFixed(1)}%-${(rules.maxFontSizeRatio * 100).toFixed(1)}%).`,
      });
    }
  }
  if (Number.isFinite(Number(cap.maxWordsPerCue)) && Number(cap.maxWordsPerCue) > rules.maxWordsPerCue + 2) {
    checks.push({
      id: "sub-cue-overflow",
      scope: "captions",
      severity: "fail",
      category: "subtitle-quality",
      message: `captions.maxWordsPerCue=${cap.maxWordsPerCue} exceeds ${rules.key} limit (${rules.maxWordsPerCue}, max override ${rules.maxWordsPerCue + 2}).`,
    });
  }
  if (Number.isFinite(Number(cap.maxCharsPerCue)) && Number(cap.maxCharsPerCue) > rules.maxCharsPerCue + 10) {
    checks.push({
      id: "sub-cue-overflow",
      scope: "captions",
      severity: "fail",
      category: "subtitle-quality",
      message: `captions.maxCharsPerCue=${cap.maxCharsPerCue} exceeds ${rules.key} limit (${rules.maxCharsPerCue}).`,
    });
  }
  return checks;
}

function estimateLines(text, maxCharsPerLine) {
  const manual = String(text || "").split("\n");
  let lines = 0;
  for (const seg of manual) {
    const clean = seg.trim();
    if (!clean) continue;
    const words = splitWordsClean(clean);
    let curLen = 0;
    let segLines = 1;
    for (const w of words) {
      const next = curLen ? curLen + 1 + w.length : w.length;
      if (curLen > 0 && next > maxCharsPerLine) {
        segLines++;
        curLen = w.length;
      } else {
        curLen = next;
      }
    }
    lines += segLines;
  }
  return Math.max(1, lines);
}

/**
 * Post-render deterministic subtitle quality gate on captions.ass & captions.srt.
 */
function auditSubtitles({ buildDir, storyboard, width, height, format } = {}) {
  const checks = [];
  const sb = storyboard && typeof storyboard === "object" ? storyboard : {};
  const cap = sb.captions && typeof sb.captions === "object" ? sb.captions : {};
  if (!cap.burnIn) {
    return { passed: true, checks: [], metrics: null };
  }

  const fmt = format || sb.format || "16:9";
  const rules = getRulesForFormat(fmt, width, height);
  const assPath = buildDir ? path.join(buildDir, "captions.ass") : "";
  const srtPath = buildDir ? path.join(buildDir, "captions.srt") : "";

  if (!assPath || !fs.existsSync(assPath)) {
    checks.push({
      id: "sub-missing-ass",
      scope: "captions",
      severity: "fail",
      category: "subtitle-quality",
      message: "Burned-in captions require build artifact 'captions.ass' with explicit PlayResX/PlayResY (raw .srt libass scaling is banned).",
    });
    return { passed: false, checks, metrics: { hasAss: false } };
  }

  const parsed = parseAssFile(assPath);
  const expW = Number(width) || (rules.isVertical ? 1080 : 1920);
  const expH = Number(height) || (rules.isVertical ? 1920 : 1080);

  if (parsed.playResX !== expW || parsed.playResY !== expH) {
    checks.push({
      id: "sub-playres-mismatch",
      scope: "captions",
      severity: "fail",
      category: "subtitle-quality",
      message: `captions.ass PlayRes (${parsed.playResX}x${parsed.playResY}) does not match output resolution (${expW}x${expH}).`,
    });
  }

  const st = parsed.styles[0] || {};
  const effResY = parsed.playResY || expH;
  const effResX = parsed.playResX || expW;
  const fontRatio = effResY > 0 ? (st.fontSize || 0) / effResY : 0;

  if (fontRatio < rules.minFontSizeRatio || fontRatio > rules.maxFontSizeRatio) {
    checks.push({
      id: "sub-font-blown-out",
      scope: "captions",
      severity: "fail",
      category: "subtitle-quality",
      message: `Subtitle Fontsize=${st.fontSize} at ${effResX}x${effResY} is ${(fontRatio * 100).toFixed(2)}% of frame height (allowed ${(rules.minFontSizeRatio * 100).toFixed(1)}%-${(rules.maxFontSizeRatio * 100).toFixed(1)}%).`,
    });
  }

  if (st.borderStyle === 3) {
    const backAlpha = parseAssColorAlpha(st.backColour);
    const outAlpha = parseAssColorAlpha(st.outlineColour);
    const alpha = backAlpha !== null ? backAlpha : outAlpha !== null ? outAlpha : 0;
    if (alpha < 0x55) {
      checks.push({
        id: "sub-opaque-black-box",
        scope: "captions",
        severity: "fail",
        category: "subtitle-quality",
        message: `Subtitle style uses opaque BorderStyle=3 box (alpha=0x${alpha.toString(16).padStart(2, "0")} < 0x55); use BorderStyle=1 outline+shadow or translucent glass pill.`,
      });
    }
  }

  const marginVRatio = effResY > 0 ? (st.marginV || 0) / effResY : 0;
  const marginLRatio = effResX > 0 ? (st.marginL || 0) / effResX : 0;
  const marginRRatio = effResX > 0 ? (st.marginR || 0) / effResX : 0;
  if (
    marginVRatio < rules.minMarginVRatio ||
    marginVRatio > rules.maxMarginVRatio ||
    marginLRatio < rules.minMarginHRatio ||
    marginRRatio < rules.minMarginHRatio
  ) {
    checks.push({
      id: "sub-safe-zone",
      scope: "captions",
      severity: "fail",
      category: "subtitle-quality",
      message: `Subtitle margins out of ${rules.key} safe zone (MarginV=${(marginVRatio * 100).toFixed(1)}% allowed ${(rules.minMarginVRatio * 100).toFixed(0)}%-${(rules.maxMarginVRatio * 100).toFixed(0)}%, MarginL/R>=${(rules.minMarginHRatio * 100).toFixed(0)}%).`,
    });
  }

  // Deduplicate adjacent active-word highlight steps sharing identical plainText + continuous time
  const uniqueChunks = [];
  for (const d of parsed.dialogues) {
    const flat = d.plainText.replace(/\s+/g, " ").trim();
    if (!flat) continue;
    const prev = uniqueChunks[uniqueChunks.length - 1];
    if (prev && prev.flat === flat && Math.abs(d.startSec - prev.endSec) <= 0.08) {
      prev.endSec = Math.max(prev.endSec, d.endSec);
    } else {
      uniqueChunks.push({ flat, text: d.plainText, startSec: d.startSec, endSec: d.endSec });
    }
  }

  let maxCueChars = 0;
  let maxCueWords = 0;
  let maxLinesObserved = 1;
  let overflowCount = 0;

  for (const c of uniqueChunks) {
    const words = splitWordsClean(c.flat);
    maxCueChars = Math.max(maxCueChars, c.flat.length);
    maxCueWords = Math.max(maxCueWords, words.length);
    const estLines = Math.max(
      c.text.split("\n").length,
      estimateLines(c.text, rules.maxCharsPerCue + 2)
    );
    maxLinesObserved = Math.max(maxLinesObserved, estLines);
    if (c.flat.length > rules.maxCharsPerCue + 4 || estLines > rules.maxLinesPerCue) {
      overflowCount++;
    }
  }

  const hardCharCap = Math.round(rules.maxCharsPerCue * 1.45);
  const overflowRatio = uniqueChunks.length ? overflowCount / uniqueChunks.length : 0;
  if (maxCueChars > hardCharCap || maxLinesObserved > rules.maxLinesPerCue || overflowRatio > 0.15) {
    checks.push({
      id: "sub-cue-overflow",
      scope: "captions",
      severity: "fail",
      category: "subtitle-quality",
      message: `Subtitle cues overflow ${rules.key} bounds (maxChars=${maxCueChars}/${hardCharCap}, maxLines=${maxLinesObserved}/${rules.maxLinesPerCue}, overCap=${Math.round(overflowRatio * 100)}%).`,
    });
  }

  // Word coverage check against captions.srt
  let wordCoverage = 1.0;
  if (srtPath && fs.existsSync(srtPath)) {
    const srtWords = fs
      .readFileSync(srtPath, "utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim() && !/^\d+$/.test(l.trim()) && !/-->/.test(l))
      .join(" ")
      .toLowerCase()
      .replace(/[^a-z0-9'\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    const assWords = uniqueChunks
      .map((c) => c.flat)
      .join(" ")
      .toLowerCase()
      .replace(/[^a-z0-9'\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    if (srtWords.length > 0) {
      const assSet = new Set(assWords);
      const matched = srtWords.filter((w) => assSet.has(w)).length;
      wordCoverage = Number((matched / srtWords.length).toFixed(3));
      if (wordCoverage < 0.95) {
        checks.push({
          id: "sub-word-coverage",
          scope: "captions",
          severity: "fail",
          category: "subtitle-quality",
          message: `captions.ass preserves only ${Math.round(wordCoverage * 100)}% of captions.srt words (< 95%).`,
        });
      }
    }
  }

  return {
    passed: checks.every((c) => c.severity !== "fail"),
    checks,
    metrics: {
      playResX: parsed.playResX,
      playResY: parsed.playResY,
      fontSize: st.fontSize || 0,
      fontRatio: Number(fontRatio.toFixed(4)),
      borderStyle: st.borderStyle || 1,
      marginVRatio: Number(marginVRatio.toFixed(4)),
      cueCount: uniqueChunks.length,
      maxCueWords,
      maxCueChars,
      maxLinesObserved,
      wordCoverage,
    },
  };
}

module.exports = {
  SUBTITLE_RULES,
  SUBTITLE_STYLES,
  getRulesForFormat,
  resolveStylePreset,
  hexToAssColor,
  formatAssTime,
  applyCaptionDisplayMap,
  chunkCaptionSegments,
  buildAssSubtitles,
  parseAssFile,
  auditSubtitleConfig,
  auditSubtitles,
};
