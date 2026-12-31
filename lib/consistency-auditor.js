"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { normalizeEmotion, parseVoiceScript, stripVoiceMarkup } = require("./voice-markup");
const { findBin } = require("./voice-client");
const { resolveCreatorBrand, expandSpokenGitHubUrls } = require("./brand-kit");
const {
  PREACHY_TONE_RE,
  RETENTION_PACING_RULES,
  collectHtmlStageContents,
  countSceneVisualChanges,
  auditRetentionPacing,
  auditYouTubePackaging,
} = require("./youtube-optimizer");
const { auditVideoGraph } = require("./video-graph");
const { runScoobySniffTest } = require("./scooby-sniff-test");
const { validateStoryboardRuleOverrides, evaluateSceneLifeRules } = require("./life-rules");
const { auditSubtitleConfig, auditSubtitles } = require("./subtitle-engine");
const { auditStoryboardTruth } = require("./truth-engine");

const STOP_WORDS = new Set([
  "about", "across", "after", "again", "against", "almost", "alone", "along", "already", "also",
  "always", "among", "another", "around", "because", "before", "being", "below", "between", "both",
  "could", "does", "doing", "done", "down", "during", "each", "either", "enough", "even", "every",
  "first", "from", "gets", "going", "have", "having", "here", "instead", "into", "just", "keep",
  "keeps", "keeping", "like", "little", "made", "make", "makes", "many", "more", "most", "much",
  "need", "never", "once", "only", "other", "over", "own", "paying", "really", "right", "same",
  "runs", "running", "should", "since", "some", "still", "such", "than", "that", "their", "them",
  "then", "there", "these", "they", "thing", "things", "this", "those", "through", "turns", "turning",
  "under", "until", "very", "wait", "want", "watching", "what", "when", "where", "which", "while",
  "will", "with", "without", "would", "your", "yourself",
]);

function extractKeywords(text) {
  const words = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  return Array.from(new Set(words));
}

function collectVisualDescriptors(visual = {}, storyBeat = null) {
  const bag = [];
  const pushStr = (s) => {
    if (typeof s === "string" && s.trim()) bag.push(s);
  };
  if (storyBeat && storyBeat.visualSubject) pushStr(storyBeat.visualSubject);
  if (storyBeat && Array.isArray(storyBeat.keyTerms)) storyBeat.keyTerms.forEach(pushStr);

  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    pushStr(v.title);
    pushStr(v.subtitle);
    pushStr(v.kicker);
    pushStr(v.label);
    pushStr(v.body);
    pushStr(v.src);
    pushStr(v.htmlSrc);
    pushStr(v.image);
    pushStr(v.keyframe);
    pushStr(v.prompt);
    pushStr(v.repoUrl);
    pushStr(v.githubHandle);
    pushStr(v.url);
    pushStr(v.preset);
    pushStr(v.bgImage);
    if (Array.isArray(v.items)) v.items.forEach((it) => pushStr(typeof it === "string" ? it : `${it.title || ""} ${it.text || ""}`));
    if (Array.isArray(v.nodes)) v.nodes.forEach((n) => pushStr(typeof n === "string" ? n : `${n.label || ""} ${n.sub || ""}`));
    if (Array.isArray(v.steps)) v.steps.forEach((st) => pushStr(st && st.label));
    if (Array.isArray(v.shots)) v.shots.forEach((sh) => walk(sh && sh.visual));
  };
  walk(visual);
  return extractKeywords(bag.join(" "));
}

function collectVisualTypes(visual = {}) {
  if (!visual || typeof visual !== "object") return [];
  if (visual.type === "broll-sequence" && Array.isArray(visual.shots)) {
    return ["broll-sequence", ...visual.shots.flatMap((sh) => collectVisualTypes(sh && sh.visual))];
  }
  return visual.type ? [visual.type] : [];
}

const AI_VOICE_CLICHE_RE = /\b(sterile chat box(?:es)?|genuinely magical|truly wild|bloom beneath|effortless(?:ly)?|game[- ]changer|delve into|revolutionize|unleash|supercharge|thinking partner|elevate your|seamless(?:ly)?|cutting[- ]edge|unlock the power|next[- ]generation)\b/gi;

function isPassiveStillVisual(visual = {}) {
  if (!visual || typeof visual !== "object") return false;
  const t = String(visual.type || "");
  if (t === "parallax-art" || t === "image") return true;
  if (t === "broll-sequence" && Array.isArray(visual.shots) && visual.shots.length > 0) {
    return visual.shots.every((sh) => isPassiveStillVisual((sh && sh.visual) || {}));
  }
  return false;
}

function estimateAppStageStepSec(visual = {}) {
  const steps = Array.isArray(visual.steps) ? visual.steps : [];
  let ms = 0;
  for (const st of steps) {
    if (!st || typeof st !== "object") continue;
    if (st.action === "wait") ms += Number(st.ms) || 1000;
    else if (st.action === "callout") ms += Number(st.durationMs) || 2000;
    else if (st.action === "zoom") ms += (Number(st.durationMs) || 850) + (Number(st.waitMs) || 900);
    else if (st.action === "click") ms += 640 + (Number(st.waitMs) || 900);
    else if (st.action === "highlight") ms += (Number(st.durationMs) || 1400) + (Number(st.waitMs) || 300);
    else ms += (Number(st.durationMs) || 1000) + (Number(st.waitMs) || 400);
  }
  return Number((ms / 1000).toFixed(2));
}

function collectVisualTextBag(visual = {}) {
  const bag = [];
  const pushStr = (s) => {
    if (typeof s === "string" && s.trim()) bag.push(s);
  };
  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    pushStr(v.repoUrl);
    pushStr(v.githubHandle);
    pushStr(v.ctaUrl);
    pushStr(v.title);
    pushStr(v.subtitle);
    pushStr(v.kicker);
    pushStr(v.label);
    pushStr(v.body);
    pushStr(v.src);
    pushStr(v.htmlSrc);
    pushStr(v.image);
    pushStr(v.keyframe);
    pushStr(v.prompt);
    pushStr(v.repoUrl);
    pushStr(v.githubHandle);
    pushStr(v.url);
    pushStr(v.preset);
    pushStr(v.bgImage);
    if (Array.isArray(v.items)) v.items.forEach((it) => pushStr(typeof it === "string" ? it : `${it.title || ""} ${it.text || ""}`));
    if (Array.isArray(v.nodes)) v.nodes.forEach((n) => pushStr(typeof n === "string" ? n : `${n.label || ""} ${n.sub || ""}`));
    if (Array.isArray(v.steps)) v.steps.forEach((st) => pushStr(st && st.label));
    if (Array.isArray(v.shots)) v.shots.forEach((sh) => walk(sh && sh.visual));
  };
  walk(visual);
  return bag;
}

function hasSpokenGitHubClosingLoop(cleanText, brand) {
  const txt = String(cleanText || "");
  const lower = txt.toLowerCase();
  if (!lower.trim()) return false;
  if (brand.githubHandle) {
    const h = brand.githubHandle.toLowerCase();
    if (lower.includes(h) || lower.includes(`@${h}`)) return true;
  }
  if (brand.spokenHandle && lower.includes(brand.spokenHandle.toLowerCase())) {
    return true;
  }
  if (brand.repoSlug) {
    const slugLower = brand.repoSlug.toLowerCase();
    const repoName = slugLower.split("/")[1] || "";
    const repoSpoken = repoName.replace(/[-_.]+/g, " ").trim();
    if (lower.includes(slugLower)) return true;
    if (repoName && lower.includes("github") && (lower.includes(repoName) || (repoSpoken && lower.includes(repoSpoken)))) {
      return true;
    }
  }
  if (/github(?:\.com|\s+dot\s+com)\s*(?:\/|slash)\s*[a-z0-9_-]{2,}/i.test(txt)) return true;
  if (/github/i.test(txt) && /@[a-z0-9][a-z0-9_-]{1,}/i.test(txt)) return true;
  return false;
}

function hasVisualGitHubClosingLoop(visual = {}, { assetsDir = "", brand = {} } = {}) {
  const v = visual && typeof visual === "object" ? visual : {};
  const vType = String(v.type || "motion-html");
  const hasBrandTarget = Boolean(brand.githubHandle || brand.repoUrl);
  if (hasBrandTarget && (vType === "motion-html" || vType === "kinetic-stage") && v.template === "outro") {
    return true;
  }
  if (hasBrandTarget && (vType === "colab-video" || vType === "veo-video" || vType === "local-video" || vType === "video-clip") && v.showOutroStrip === true) {
    return true;
  }

  const textBag = collectVisualTextBag(v).join(" ");
  const htmlText = collectHtmlStageContents(v, assetsDir);
  const combined = `${textBag}\n${htmlText}`;
  const combinedLower = combined.toLowerCase();

  if (htmlText && hasBrandTarget && (htmlText.includes("outroStripHtml") || htmlText.includes("__BRAND__"))) {
    return true;
  }
  if (brand.githubHandle && combinedLower.includes(brand.githubHandle.toLowerCase())) {
    return true;
  }
  if (brand.displayRepoUrl && combinedLower.includes(brand.displayRepoUrl.toLowerCase())) {
    return true;
  }
  if (brand.repoSlug && combinedLower.includes(brand.repoSlug.toLowerCase())) {
    return true;
  }
  if (/github\.com\/[a-z0-9_-]{2,}/i.test(combined)) return true;
  if (/github/i.test(combined) && /@[a-z0-9][a-z0-9_-]{1,}/i.test(combined)) return true;
  return false;
}

/**
 * Validate storyboard-level voice continuity, story-to-emotion intent, story-to-visual topical alignment,
 * visual style lock adherence, self-marketing closing loop, and app-stage step pacing.
 */
function auditStoryboard(storyboard = {}, opts = {}) {
  const sb = storyboard && typeof storyboard === "object" ? storyboard : {};
  const o = opts && typeof opts === "object" ? opts : {};
  const scenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter((s) => s && !s.skipped);
  const voiceLock = sb.voiceLock && typeof sb.voiceLock === "object" ? sb.voiceLock : {
    enforce: true,
    maxExagDelta: 0.28,
    maxSpeedDelta: 0.06,
    maxEmotionChangesPerScene: 2,
    allowPitchShift: false,
  };
  const styleLock = sb.styleLock && typeof sb.styleLock === "object" ? sb.styleLock : null;
  const checks = [];
  const sceneReports = [];

  if (styleLock && sb.thumbnail && sb.thumbnail.bgSceneId && !sb.thumbnail.bgImage) {
    checks.push({
      id: "thumb-clean-bg",
      scope: "global",
      severity: "warn",
      category: "visual-style-lock",
      message: "Thumbnail uses bgSceneId instead of a textless bgImage; risk of HUD text overlap behind title.",
    });
  }

  let prevSceneVisualType = null;
  let visualTypeSwitches = 0;
  let passiveStillCount = 0;

  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    const baseEmo = sc.emotion || (sb.voice && sb.voice.emotion) || "neutral";
    const parsed = parseVoiceScript(sc.narration, { emotion: baseEmo, speed: sc.speed });
    const cleanText = parsed.cleanText;
    const segments = parsed.segments;
    const speechSegs = segments.filter((s) => s.kind === "speech");

    // 1. Voice chunk continuity inside scene
    let emotionChanges = 0;
    let maxExagJump = 0;
    let maxSpeedJump = 0;
    let unpausedSwitches = 0;
    let disallowedPitchCount = 0;
    const sceneEmotions = [];

    for (let k = 0; k < segments.length; k++) {
      const seg = segments[k];
      if (seg.kind !== "speech") continue;
      if (!sceneEmotions.includes(seg.emotion)) sceneEmotions.push(seg.emotion);
      if (!voiceLock.allowPitchShift && Math.abs(seg.pitchSemitones || 0) > 0.05) {
        disallowedPitchCount++;
      }
    }

    for (let k = 1; k < speechSegs.length; k++) {
      const a = speechSegs[k - 1];
      const b = speechSegs[k];
      if (a.emotion !== b.emotion) emotionChanges++;
      maxExagJump = Math.max(maxExagJump, Math.abs(b.exaggeration - a.exaggeration));
      maxSpeedJump = Math.max(maxSpeedJump, Math.abs(b.speed - a.speed));
    }

    for (let k = 1; k < segments.length; k++) {
      if (segments[k - 1].kind === "speech" && segments[k].kind === "speech" && segments[k - 1].emotion !== segments[k].emotion) {
        unpausedSwitches++;
      }
    }

    const maxAllowedChanges = Number(voiceLock.maxEmotionChangesPerScene || 2);
    if (emotionChanges > maxAllowedChanges) {
      checks.push({
        id: `voice-changes-${sc.id}`,
        scope: sc.id,
        severity: "warn",
        category: "voice-chunk-continuity",
        message: `Scene '${sc.id}' has ${emotionChanges} mid-scene emotion shifts (limit ${maxAllowedChanges}); split or smooth beats.`,
      });
    }
    const exagLimit = Number(voiceLock.maxExagDelta || 0.28);
    if (maxExagJump > exagLimit + 0.02) {
      checks.push({
        id: `voice-exag-${sc.id}`,
        scope: sc.id,
        severity: voiceLock.enforce === false ? "warn" : "fail",
        category: "voice-chunk-continuity",
        message: `Scene '${sc.id}' exaggeration jumps Δ${maxExagJump.toFixed(2)} between chunks (limit ${exagLimit.toFixed(2)}).`,
      });
    }
    const speedLimit = Number(voiceLock.maxSpeedDelta || 0.06);
    if (maxSpeedJump > speedLimit + 0.01) {
      checks.push({
        id: `voice-speed-${sc.id}`,
        scope: sc.id,
        severity: voiceLock.enforce === false ? "warn" : "fail",
        category: "voice-chunk-continuity",
        message: `Scene '${sc.id}' speed jumps Δ${maxSpeedJump.toFixed(2)}x between chunks (limit ${speedLimit.toFixed(2)}x).`,
      });
    }
    if (unpausedSwitches > 0 && voiceLock.enforce === false) {
      checks.push({
        id: `voice-pause-${sc.id}`,
        scope: sc.id,
        severity: "warn",
        category: "voice-chunk-continuity",
        message: `Scene '${sc.id}' switches emotion mid-speech without a [pause].`,
      });
    }
    if (disallowedPitchCount > 0 && !voiceLock.allowPitchShift) {
      checks.push({
        id: `voice-pitch-${sc.id}`,
        scope: sc.id,
        severity: "fail",
        category: "voice-chunk-continuity",
        message: `Scene '${sc.id}' uses manual [pitch ...] shift while voiceLock.allowPitchShift is false (warps vocal identity).`,
      });
    }

    // 2. Story-to-emotion alignment
    const sbBeat = sc.storyBeat && typeof sc.storyBeat === "object" ? sc.storyBeat : null;
    if (sbBeat) {
      if (sbBeat.intent === "problem" && (sceneEmotions.includes("hype") || sceneEmotions.includes("excited"))) {
        checks.push({
          id: `mood-intent-${sc.id}`,
          scope: sc.id,
          severity: "fail",
          category: "emotion-story-alignment",
          message: `Scene '${sc.id}' has 'problem' beat intent paired with hype/excited delivery.`,
        });
      }
      if ((sbBeat.intent === "payoff" || sbBeat.intent === "cta") && sceneEmotions.includes("sad")) {
        checks.push({
          id: `mood-intent-${sc.id}`,
          scope: sc.id,
          severity: "fail",
          category: "emotion-story-alignment",
          message: `Scene '${sc.id}' has '${sbBeat.intent}' beat intent paired with 'sad' delivery.`,
        });
      }
      if (sbBeat.expectedMood) {
        const normExp = normalizeEmotion(sbBeat.expectedMood);
        if (normExp && !sceneEmotions.includes(normExp)) {
          checks.push({
            id: `mood-expected-${sc.id}`,
            scope: sc.id,
            severity: "warn",
            category: "emotion-story-alignment",
            message: `Scene '${sc.id}' storyBeat expects mood '${normExp}' but script uses [${sceneEmotions.join(", ")}].`,
          });
        }
      }
    }

    // 3. Story-to-visual topical alignment (compare spoken narration against ACTUAL visual descriptors, not just declared visualSubject)
    const spokenKeys = extractKeywords(`${cleanText} ${sc.chapter || ""}`);
    const actualVisualKeys = collectVisualDescriptors(sc.visual, null);
    const beatKeys = extractKeywords(`${(sbBeat && sbBeat.visualSubject) || ""} ${(sbBeat && Array.isArray(sbBeat.keyTerms) ? sbBeat.keyTerms.join(" ") : "")}`);
    const visSet = new Set(actualVisualKeys);
    const overlapKeys = spokenKeys.filter(
      (k) =>
        visSet.has(k) ||
        actualVisualKeys.some(
          (vk) =>
            vk.includes(k) ||
            k.includes(vk) ||
            (k.length >= 5 && vk.length >= 5 && k.slice(0, 5) === vk.slice(0, 5))
        )
    );
    const overlapRatio = spokenKeys.length ? overlapKeys.length / Math.min(spokenKeys.length, 6) : 1;

    if (styleLock && (!sbBeat || !sbBeat.visualSubject)) {
      checks.push({
        id: `beat-subject-${sc.id}`,
        scope: sc.id,
        severity: "warn",
        category: "story-visual-alignment",
        message: `Scene '${sc.id}' is missing storyBeat.visualSubject declaration under styleLock.`,
      });
    }
    if (spokenKeys.length >= 3 && actualVisualKeys.length >= 1 && overlapKeys.length === 0) {
      checks.push({
        id: `story-visual-${sc.id}`,
        scope: sc.id,
        severity: "fail",
        category: "story-visual-alignment",
        message: `Scene '${sc.id}' spoken topic (${spokenKeys.slice(0, 4).join(", ")}) has zero topical match in rendered visual descriptors (${actualVisualKeys.slice(0, 4).join(", ")}).`,
      });
    } else if (spokenKeys.length >= 4 && overlapRatio < 0.16) {
      checks.push({
        id: `story-visual-low-${sc.id}`,
        scope: sc.id,
        severity: "warn",
        category: "story-visual-alignment",
        message: `Scene '${sc.id}' has weak story-to-visual keyword alignment (${overlapKeys.length}/${spokenKeys.length}).`,
      });
    }
    if (beatKeys.length >= 2 && actualVisualKeys.length >= 1 && !beatKeys.some((bk) => visSet.has(bk) || actualVisualKeys.some((vk) => vk.includes(bk) || bk.includes(vk)))) {
      checks.push({
        id: `beat-visual-drift-${sc.id}`,
        scope: sc.id,
        severity: "warn",
        category: "story-visual-alignment",
        message: `Scene '${sc.id}' visual does not reflect declared storyBeat.visualSubject (${sbBeat.visualSubject}).`,
      });
    }

    // 4. Visual style lock
    const vTypes = collectVisualTypes(sc.visual);
    if (styleLock && Array.isArray(styleLock.allowedVisualTypes) && styleLock.allowedVisualTypes.length) {
      const badTypes = vTypes.filter((t) => !styleLock.allowedVisualTypes.includes(t));
      if (badTypes.length) {
        checks.push({
          id: `style-type-${sc.id}`,
          scope: sc.id,
          severity: "fail",
          category: "visual-style-lock",
          message: `Scene '${sc.id}' uses visual type '${badTypes.join(", ")}' outside styleLock [${styleLock.allowedVisualTypes.join(", ")}].`,
        });
      }
    }
    const rootType = sc.visual && sc.visual.type ? sc.visual.type : "motion-html";
    if (prevSceneVisualType && prevSceneVisualType !== rootType) visualTypeSwitches++;
    prevSceneVisualType = rootType;
    if (isPassiveStillVisual(sc.visual)) passiveStillCount++;

    // Anti-AI-slop voice authenticity lint
    const clicheMatches = Array.from(new Set(String(cleanText || "").match(AI_VOICE_CLICHE_RE) || []));
    if (clicheMatches.length) {
      checks.push({
        id: `voice-ai-cliche-${sc.id}`,
        scope: sc.id,
        severity: "warn",
        category: "voice-authenticity",
        message: `Scene '${sc.id}' narration uses AI-commercial phrasing (${clicheMatches.join(", ")}); rewrite in conversational first-person builder speech.`,
      });
    }

    const preachySpeechMatches = Array.from(new Set(String(cleanText || "").match(PREACHY_TONE_RE) || []));
    if (preachySpeechMatches.length) {
      checks.push({
        id: `voice-preachy-tone-${sc.id}`,
        scope: sc.id,
        severity: "warn",
        category: "voice-authenticity",
        message: `Scene '${sc.id}' narration sounds scolding or condescending (${preachySpeechMatches.join(", ")}); rewrite in warm, inviting, curious-journey phrasing instead of talking down to viewers.`,
      });
    }

    // 5. App-stage timing budget
    if (rootType === "app-stage") {
      const wordsCount = cleanText.split(/\s+/).filter(Boolean).length;
      const estSpeechSec = Math.max(2.0, wordsCount / 2.6);
      const stepSec = estimateAppStageStepSec(sc.visual);
      if (stepSec > estSpeechSec + 3.0) {
        checks.push({
          id: `timing-app-${sc.id}`,
          scope: sc.id,
          severity: "warn",
          category: "beat-timing-budget",
          message: `Scene '${sc.id}' app-stage steps sum to ${stepSec}s vs ~${estSpeechSec.toFixed(1)}s speech; steps may get cut off.`,
        });
      }
    }

    // 5b. Word-to-motion timestamp sync check on custom htmlSrc stages & declared motionCues
    const wordsCount = cleanText.split(/\s+/).filter(Boolean).length;
    const pauseAfterSec = sc.pauseAfterSec !== undefined ? Number(sc.pauseAfterSec) : 0.25;
    const estSpeechSec = wordsCount > 0 ? wordsCount / 2.5 : 0;
    const estDurSec = Number((estSpeechSec + (Number.isFinite(pauseAfterSec) ? Math.max(0, pauseAfterSec) : 0.25)).toFixed(2));
    const estWpm = estSpeechSec > 0 ? Math.round((wordsCount / estSpeechSec) * 60) : 0;
    const isOutroScene = Boolean(
      (sbBeat && sbBeat.intent === "cta") || (sc.visual && sc.visual.template === "outro")
    );
    const WORD_SYNC_RE = /__WORDS__|__VIDEO_GRAPH__|cuePhase|cuePulse|findWordTime|stepSyncedPoseSwap|stepCameraBeats|stepShotCut|stepDisneyPose|cueProg/;
    let wordSynced = null;
    if (rootType === "motion-html" && sc.visual && sc.visual.htmlSrc) {
      const htmlText = collectHtmlStageContents(sc.visual, o.assetsDir || "");
      if (htmlText && /(?:window\.__seek|__seek\s*=)/.test(htmlText) && !(isOutroScene && estDurSec < 5.0)) {
        wordSynced = WORD_SYNC_RE.test(htmlText);
        if (!wordSynced) {
          const isLayered = Boolean(styleLock && styleLock.visualFamily === "layered-2d-sprites");
          if (estDurSec >= 8.0 || (isLayered && estDurSec >= 6.0)) {
            checks.push({
              id: `motion-word-sync-${sc.id}`,
              scope: sc.id,
              severity: "fail",
              category: "motion-word-sync",
              message: `Scene '${sc.id}' htmlSrc ('${sc.visual.htmlSrc}') does not sync sprite/camera motion to spoken word timestamps (use StageKit.cuePhase / cuePulse / stepSyncedPoseSwap / stepCameraBeats or window.__WORDS__).`,
            });
          } else if (estDurSec >= 4.0) {
            checks.push({
              id: `motion-word-sync-${sc.id}`,
              scope: sc.id,
              severity: "warn",
              category: "motion-word-sync",
              message: `Scene '${sc.id}' htmlSrc ('${sc.visual.htmlSrc}') lacks word-to-motion timestamp sync; wire cues to window.__WORDS__ or StageKit.cuePhase().`,
            });
          }
        }
      }
    }
    if (sc.visual && Array.isArray(sc.visual.motionCues)) {
      const cleanLow = cleanText.toLowerCase();
      for (const mc of sc.visual.motionCues) {
        if (!mc || !mc.keyword) continue;
        if (!cleanLow.includes(String(mc.keyword).trim().toLowerCase())) {
          checks.push({
            id: `motion-cue-missing-word-${sc.id}`,
            scope: sc.id,
            severity: "warn",
            category: "motion-word-sync",
            message: `Scene '${sc.id}' motionCue '${mc.id || mc.keyword}' targets spoken keyword "${mc.keyword}", which is missing from narration.`,
          });
          break;
        }
      }
    }
    const visualChangeCount = countSceneVisualChanges(sc, o.assetsDir || "");
    const avgVisualSpanSec = Number((estDurSec / (1 + visualChangeCount)).toFixed(2));

    sceneReports.push({
      sceneId: sc.id,
      visualType: rootType,
      emotions: sceneEmotions,
      cleanText,
      overlapCount: overlapKeys.length,
      overlapRatio: Number(overlapRatio.toFixed(2)),
      estimatedDurSec: estDurSec,
      estimatedWpm: estWpm,
      wordSynced,
      avgVisualSpanSec,
    });
  }

  // 5c. YouTube retention pacing audit (4-6s visual change, 2-3m re-hooks, <0.4s pauses)
  const retentionReport = auditRetentionPacing(sb, { assetsDir: o.assetsDir || "" });
  for (const rc of retentionReport.checks) {
    if (!checks.some((c) => c.id === rc.id)) checks.push(rc);
  }

  if (scenes.length >= 4 && (passiveStillCount / scenes.length > 0.5 || passiveStillCount === scenes.length)) {
    checks.push({
      id: "visual-slideshow-heavy",
      scope: "global",
      severity: "warn",
      category: "visual-liveliness",
      message: `${passiveStillCount}/${scenes.length} scenes are passive still visuals (parallax-art/image); replace with custom animated htmlSrc stages, live app-stage, or 3D renders showing the actual actions.`,
    });
  }

  if (scenes.length >= 4 && visualTypeSwitches >= scenes.length - 1 && styleLock) {
    checks.push({
      id: "style-whiplash",
      scope: "global",
      severity: "warn",
      category: "visual-style-lock",
      message: `Visual style switches on ${visualTypeSwitches}/${scenes.length - 1} scene boundaries; group consecutive beats cleanly.`,
    });
  }

  // 5d. Shorts scene visual diversity: avoid holding one single background across 4+ custom htmlSrc scenes
  const isVerticalFormat = String(sb.format || "").trim() === "9:16";
  const customHtmlScenes = scenes.filter(
    (sc) => sc && sc.visual && sc.visual.type === "motion-html" && sc.visual.template === "custom" && sc.visual.htmlSrc
  );
  if (isVerticalFormat && customHtmlScenes.length >= 4) {
    const uniqueBgs = new Set(
      customHtmlScenes
        .map((sc) => String((sc.visual && sc.visual.bgImage) || "").trim())
        .filter(Boolean)
    );
    if (uniqueBgs.size < 3) {
      checks.push({
        id: "vis-scene-bg-monotony",
        scope: "global",
        severity: sb.lifeRules && sb.lifeRules.enforce ? "fail" : "warn",
        category: "visual-diversity",
        message: `9:16 Short has ${customHtmlScenes.length} custom htmlSrc scenes but only ${uniqueBgs.size} distinct visual.bgImage plate(s); include >= 3 distinct environments or cutaways to avoid single-backdrop monotony.`,
      });
    }
  }

  // 6. Self-marketing closing loop: say AND show GitHub handle or full repo URL at the end
  // On 9:16 Shorts, disable the mandatory GitHub outro by default so Shorts end on a seamless loop.
  const closingLoopCfg = sb.closingLoop && typeof sb.closingLoop === "object" ? sb.closingLoop : {};
  const isShortFormat = String(sb.format || (o.meta && o.meta.format) || "").trim() === "9:16";
  const closingDisabled =
    closingLoopCfg.enabled === false ||
    (isShortFormat && closingLoopCfg.enabled !== true) ||
    (o.meta && o.meta.closingLoop === false) ||
    (o.brand && o.brand.enforceClosingLoop === false);
  const baseBrand = o.brand && typeof o.brand === "object" ? o.brand : {};
  const mergedMeta = {
    ...(o.meta && typeof o.meta === "object" ? o.meta : {}),
    ...(closingLoopCfg.repoUrl ? { repoUrl: closingLoopCfg.repoUrl } : {}),
  };
  const mergedConfig = {
    creatorBrand: {
      ...baseBrand,
      ...(closingLoopCfg.githubHandle ? { githubHandle: closingLoopCfg.githubHandle } : {}),
      defaultRepoUrl: closingLoopCfg.repoUrl || baseBrand.defaultRepoUrl || baseBrand.repoUrl || "",
    },
  };
  const effectiveBrand = resolveCreatorBrand({ meta: mergedMeta, config: mergedConfig });
  const hasBrandTarget = Boolean(effectiveBrand.githubHandle || effectiveBrand.repoUrl);

  let closingScene = null;
  for (let i = scenes.length - 1; i >= 0; i--) {
    const sc = scenes[i];
    if ((sc.storyBeat && sc.storyBeat.intent === "cta") || (sc.visual && sc.visual.template === "outro")) {
      closingScene = sc;
      break;
    }
  }
  if (!closingScene && scenes.length > 0) {
    closingScene = scenes[scenes.length - 1];
  }

  const hasExplicitClosingBeat = Boolean(
    closingScene &&
      ((closingScene.storyBeat && closingScene.storyBeat.intent === "cta") ||
        (closingScene.visual && closingScene.visual.template === "outro"))
  );

  if (!closingDisabled && closingScene && (hasBrandTarget || (scenes.length >= 3 && hasExplicitClosingBeat))) {
    const severity = hasBrandTarget ? "fail" : "warn";
    const closingCleanText = stripVoiceMarkup(closingScene.narration || "");
    const targetDisplay = effectiveBrand.displayRepoUrl || effectiveBrand.displayHandle || "github.com/<handle>/<repo>";
    const spokenHint = effectiveBrand.spokenHandle && effectiveBrand.spokenHandle !== effectiveBrand.githubHandle
      ? `${effectiveBrand.displayHandle} (spoken "${effectiveBrand.spokenHandle}")`
      : effectiveBrand.displayHandle || "your GitHub handle";

    if (!hasSpokenGitHubClosingLoop(closingCleanText, effectiveBrand)) {
      checks.push({
        id: "cta-github-spoken",
        scope: closingScene.id,
        severity,
        category: "closing-loop",
        message: `Closing scene '${closingScene.id}' never speaks your GitHub handle or repo URL; say ${spokenHint} or ${targetDisplay} out loud in narration to close the loop.`,
      });
    }

    if (!hasVisualGitHubClosingLoop(closingScene.visual, { assetsDir: o.assetsDir || "", brand: effectiveBrand })) {
      checks.push({
        id: "cta-github-shown",
        scope: closingScene.id,
        severity,
        category: "closing-loop",
        message: `Closing scene '${closingScene.id}' does not display your GitHub handle or repo URL on screen; show ${targetDisplay} via StageKit.outroStripHtml(), visual.repoUrl, or template: "outro".`,
      });
    }
  }

  // 7. Always-on subscriber & slop-idea/improvement prompt (when opted in via closingLoop/engagement)
  const engagementCfg = sb.engagement && typeof sb.engagement === "object" ? sb.engagement : {};
  const requireSubscribeCta = closingLoopCfg.requireSubscribeCta === true || engagementCfg.requireSubscribe === true;
  const requireIdeaPrompt = closingLoopCfg.requireIdeaPrompt === true || engagementCfg.requireIdeaPrompt === true;
  const combinedCleanNarration = scenes.map((sc) => stripVoiceMarkup(sc.narration || "")).join(" ");
  const ctaScopeId = (closingScene && closingScene.id) || (scenes[scenes.length - 1] && scenes[scenes.length - 1].id) || "storyboard";

  if (requireSubscribeCta && !/\b(?:sub(?:scribe|scribing)?|follow(?:ing)?)\b/i.test(combinedCleanNarration)) {
    checks.push({
      id: "cta-subscribe-callout",
      scope: ctaScopeId,
      severity: "fail",
      category: "audience-engagement",
      message: `Storyboard requires a subscriber callout (closingLoop.requireSubscribeCta), but narration never invites viewers to subscribe.`,
    });
  }

  if (
    requireIdeaPrompt &&
    !(
      /\b(?:comment|tell us|drop|share)\b[\s\S]{0,120}\b(?:idea|topic|improve|better|feedback|next|slop|suggest)/i.test(combinedCleanNarration) ||
      /\b(?:idea|topic|improve|better|feedback|suggest)\b[\s\S]{0,120}\b(?:comment|below)/i.test(combinedCleanNarration)
    )
  ) {
    checks.push({
      id: "cta-feedback-idea-prompt",
      scope: ctaScopeId,
      severity: "fail",
      category: "audience-engagement",
      message: `Storyboard requires an idea/improvement comment prompt (closingLoop.requireIdeaPrompt), but narration never asks viewers for video ideas or ways to improve our slop.`,
    });
  }

  // 8. Accuracy & Truth Engine gate (myths, imprecise phrasing, sources, claims ledger, numeric cross-check, staleness hash)
  const truthReport = auditStoryboardTruth(sb, { assetsDir: o.assetsDir || "" });
  for (const tc of truthReport.checks) {
    checks.push(tc);
  }

  // 9. Validate scoped ruleOverrides justifications & scene override cap
  const overrideValidation = validateStoryboardRuleOverrides(sb, sb.lifeRules);
  for (const oc of overrideValidation.checks) {
    checks.push(oc);
  }

  // 10. Validate subtitle config invariants
  for (const scCheck of auditSubtitleConfig(sb)) {
    checks.push(scCheck);
  }

  const failCount = checks.filter((c) => c.severity === "fail").length;
  const warnCount = checks.filter((c) => c.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - failCount * 16 - warnCount * 6));
  const packaging = o.meta
    ? auditYouTubePackaging({
        meta: o.meta,
        storyboard: sb,
        chaptersTxt: o.chaptersTxt || "",
        defaultLinks: o.defaultLinks || [],
        brand: effectiveBrand,
        durationSec: o.durationSec !== undefined ? o.durationSec : null,
        recentTitles: o.recentTitles || [],
      })
    : null;
  return {
    passed: failCount === 0 && score >= 80,
    score,
    failCount,
    warnCount,
    checks,
    sceneReports,
    appliedOverrides: overrideValidation.appliedOverrides,
    overrideRatio: overrideValidation.overrideRatio,
    truth: truthReport,
    ...(packaging ? { packaging } : {}),
  };
}

/**
 * Pure-JS 16-bit PCM WAV reader + fast DSP analyzer (~8kHz downsampled).
 * Returns loudness (median RMS dBFS + half delta), median F0 pitch Hz, intra-scene half F0 delta,
 * pitch span in semitones, and zero-crossing rate.
 */
function analyzeWavSignals(wavPath) {
  const buf = fs.readFileSync(wavPath);
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF") {
    throw new Error(`Invalid WAV file: ${wavPath}`);
  }
  let pos = 12;
  let sampleRate = 24000;
  let channels = 1;
  let bitsPerSample = 16;
  let dataStart = 44;
  let dataSize = buf.length - 44;

  while (pos + 8 <= buf.length) {
    const id = buf.toString("ascii", pos, pos + 4);
    const sz = buf.readUInt32LE(pos + 4);
    if (id === "fmt " && pos + 24 <= buf.length) {
      channels = buf.readUInt16LE(pos + 10) || 1;
      sampleRate = buf.readUInt32LE(pos + 12) || 24000;
      bitsPerSample = buf.readUInt16LE(pos + 22) || 16;
    } else if (id === "data") {
      dataStart = pos + 8;
      dataSize = Math.min(sz, buf.length - dataStart);
      break;
    }
    pos += 8 + sz + (sz % 2);
  }

  if (bitsPerSample !== 16) {
    throw new Error(`Unsupported WAV bit depth ${bitsPerSample}`);
  }

  const totalFrames = Math.floor(dataSize / (channels * 2));
  const durationSec = Number((totalFrames / sampleRate).toFixed(3));
  const stride = Math.max(1, Math.round(sampleRate / 8000));
  const srEff = sampleRate / stride;
  const dsLen = Math.floor(totalFrames / stride);
  const samples = new Float32Array(dsLen);

  for (let i = 0; i < dsLen; i++) {
    const frameOff = dataStart + i * stride * channels * 2;
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      sum += buf.readInt16LE(frameOff + ch * 2) / 32768.0;
    }
    samples[i] = sum / channels;
  }

  const win = Math.max(64, Math.round(srEff * 0.036));
  const hop = Math.max(32, Math.round(srEff * 0.018));
  const minLag = Math.max(4, Math.floor(srEff / 280));
  const maxLag = Math.min(win - 2, Math.ceil(srEff / 75));

  const rmsDbAll = [];
  const f0All = [];
  const zcrAll = [];
  const f0FirstHalf = [];
  const f0SecondHalf = [];
  const dbFirstHalf = [];
  const dbSecondHalf = [];
  const frameRmsList = [];
  const midIdx = Math.floor(dsLen / 2);

  let peakAbs = 0;
  let clipSamples = 0;
  for (let i = 0; i < dsLen; i++) {
    const a = Math.abs(samples[i]);
    if (a > peakAbs) peakAbs = a;
    if (a >= 0.992) clipSamples++;
  }
  const clipRatio = dsLen > 0 ? Number((clipSamples / dsLen).toFixed(4)) : 0;

  for (let start = 0; start + win <= dsLen; start += hop) {
    let e0 = 0;
    let zc = 0;
    for (let k = 0; k < win; k++) {
      const v = samples[start + k];
      e0 += v * v;
      if (k > 0 && (samples[start + k - 1] >= 0) !== (v >= 0)) zc++;
    }
    const rms = Math.sqrt(e0 / win);
    frameRmsList.push(rms);
    if (rms < 0.018) continue;

    const db = 20 * Math.log10(Math.max(rms, 1e-6));
    const zcrHz = (zc / win) * srEff;
    rmsDbAll.push(db);
    zcrAll.push(zcrHz);
    if (start < midIdx) dbFirstHalf.push(db);
    else dbSecondHalf.push(db);

    // Zero-mean autocorrelation for F0
    let mean = 0;
    for (let k = 0; k < win; k++) mean += samples[start + k];
    mean /= win;
    let varE = 0;
    for (let k = 0; k < win; k++) {
      const d = samples[start + k] - mean;
      varE += d * d;
    }
    if (varE <= 1e-9) continue;

    let bestLag = 0;
    let bestR = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let c = 0;
      const limit = win - lag;
      for (let k = 0; k < limit; k++) {
        c += (samples[start + k] - mean) * (samples[start + k + lag] - mean);
      }
      const r = c / varE;
      if (r > bestR) {
        bestR = r;
        bestLag = lag;
      }
    }
    if (bestR > 0.55 && bestLag > 0) {
      const f0 = srEff / bestLag;
      f0All.push(f0);
      if (start < midIdx) f0FirstHalf.push(f0);
      else f0SecondHalf.push(f0);
    }
  }

  const median = (arr, fb = 0) => {
    if (!arr.length) return fb;
    const s = arr.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };

  const f0Sorted = f0All.slice().sort((a, b) => a - b);
  const medF0 = median(f0Sorted, 0);
  const p10 = f0Sorted.length >= 6 ? f0Sorted[Math.floor(f0Sorted.length * 0.1)] : medF0;
  const p90 = f0Sorted.length >= 6 ? f0Sorted[Math.floor(f0Sorted.length * 0.9)] : medF0;
  const f0SpanSt = p10 > 0 && p90 > 0 ? Number((12 * Math.log2(p90 / p10)).toFixed(2)) : 0;

  const m1F0 = median(f0FirstHalf, medF0);
  const m2F0 = median(f0SecondHalf, medF0);
  const halfF0DeltaSt = m1F0 > 0 && m2F0 > 0 ? Number((12 * Math.log2(m2F0 / m1F0)).toFixed(2)) : 0;

  const medDb = Number(median(rmsDbAll, -60).toFixed(2));
  const halfRmsDeltaDb = dbFirstHalf.length && dbSecondHalf.length
    ? Number((median(dbSecondHalf, medDb) - median(dbFirstHalf, medDb)).toFixed(2))
    : 0;

  // Measure longest continuous low-energy gap *between* first and last active voiced windows
  const firstVoicedIdx = frameRmsList.findIndex((r) => r >= 0.018);
  let lastVoicedIdx = -1;
  for (let i = frameRmsList.length - 1; i >= 0; i--) {
    if (frameRmsList[i] >= 0.018) {
      lastVoicedIdx = i;
      break;
    }
  }
  let maxSilenceFrames = 0;
  let curSilenceFrames = 0;
  if (firstVoicedIdx >= 0 && lastVoicedIdx > firstVoicedIdx) {
    for (let i = firstVoicedIdx; i <= lastVoicedIdx; i++) {
      if (frameRmsList[i] < 0.008) {
        curSilenceFrames++;
        if (curSilenceFrames > maxSilenceFrames) maxSilenceFrames = curSilenceFrames;
      } else {
        curSilenceFrames = 0;
      }
    }
  }
  const maxInternalSilenceSec = Number(((maxSilenceFrames * hop) / Math.max(1, srEff)).toFixed(2));

  return {
    durationSec,
    voicedFrames: rmsDbAll.length,
    medianRmsDb: medDb,
    halfRmsDeltaDb,
    medianF0Hz: Number(medF0.toFixed(1)),
    halfF0DeltaSt,
    f0SpanSt,
    medianZcrHz: Math.round(median(zcrAll, 0)),
    peakAbs: Number(peakAbs.toFixed(3)),
    clipRatio,
    maxInternalSilenceSec,
  };
}

function parseSrtTimeSec(ts) {
  const m = String(ts || "").trim().match(/^(\d+):(\d+):(\d+)[,.](\d+)$/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

function parseSrtFile(srtPath) {
  if (!srtPath || !fs.existsSync(srtPath)) return [];
  const raw = fs.readFileSync(srtPath, "utf8");
  const blocks = raw.trim().split(/\r?\n\r?\n+/);
  const out = [];
  for (const b of blocks) {
    const lines = b.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const timeLineIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIdx < 0) continue;
    const [a, c] = lines[timeLineIdx].split("-->").map((x) => x.trim());
    const text = lines.slice(timeLineIdx + 1).join(" ").trim();
    out.push({ start: parseSrtTimeSec(a), end: parseSrtTimeSec(c), text });
  }
  return out;
}

const ONES_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const TEENS_WORDS = ["ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS_WORDS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function intToWordsUnder10000(n) {
  const num = Math.trunc(Number(n));
  if (!Number.isFinite(num) || num < 0 || num > 9999) return String(n);
  if (num === 0) return "zero";
  const parts = [];
  let rem = num;
  if (rem >= 1000) {
    parts.push(ONES_WORDS[Math.floor(rem / 1000)], "thousand");
    rem %= 1000;
  }
  if (rem >= 100) {
    parts.push(ONES_WORDS[Math.floor(rem / 100)], "hundred");
    rem %= 100;
  }
  if (rem >= 20) {
    parts.push(TENS_WORDS[Math.floor(rem / 10)]);
    rem %= 10;
  } else if (rem >= 10) {
    parts.push(TEENS_WORDS[rem - 10]);
    rem = 0;
  }
  if (rem > 0) parts.push(ONES_WORDS[rem]);
  return parts.join(" ");
}

function expandNumbersForAsr(str) {
  return String(str || "")
    .replace(/(^|\s)-(\d)/g, "$1minus $2")
    .replace(/\b(\d{1,4})\.(\d{1,4})\b(?![\.\d])/g, (_, whole, frac) => {
      const fracWords = String(frac)
        .split("")
        .map((d) => ONES_WORDS[Number(d)] || d)
        .join(" ");
      return `${intToWordsUnder10000(whole)} point ${fracWords}`;
    })
    .replace(/\b(\d{1,4})\b/g, (_, n) => intToWordsUnder10000(n));
}

function normalizeAsrWords(text) {
  return expandNumbersForAsr(expandSpokenGitHubUrls(String(text || "")))
    .toLowerCase()
    .replace(/\bgit\s*hub\b/g, "github")
    .replace(/\bdot\s+com\b/g, "dot com")
    .replace(/\bg\s*p\s*u\b/g, "gpu")
    .replace(/\ba\s*g\s*y\b/g, "agy")
    .replace(/\bthree\.?js\b|\b3\s*js\b/g, "threejs")
    .replace(/\bway\s*-?\s*mark\b/g, "waymark")
    .replace(/\bpocket\s*cloud\.local\b/g, "pocket cloud local")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

function auditTranscriptFidelity(cleanNarration, startSec, endSec, srtCues = [], pronunciationMap = null, overrideAsrText = "") {
  const hasOverride = Boolean(String(overrideAsrText || "").trim());
  if (!hasOverride && !srtCues.length) {
    return { checked: false, recall: 1.0, precision: 1.0, missing: [], extra: [] };
  }
  const cuesInWin = hasOverride ? [] : srtCues.filter((c) => c.end > startSec + 0.08 && c.start < endSec - 0.08);
  const rawAsrSource = hasOverride ? String(overrideAsrText || "") : cuesInWin.map((c) => c.text).join(" ");
  const asrWords = normalizeAsrWords(rawAsrSource);
  const asrJoined = asrWords.join(" ");
  const expWords = normalizeAsrWords(cleanNarration);
  if (!expWords.length) return { checked: false, recall: 1.0, precision: 1.0, missing: [], extra: [] };

  const phoneticMap = new Map();
  if (pronunciationMap && typeof pronunciationMap === "object") {
    for (const [k, v] of Object.entries(pronunciationMap)) {
      const key = String(k || "").trim().toLowerCase();
      const val = String(v || "").trim();
      if (key && val) phoneticMap.set(key, normalizeAsrWords(val));
    }
  }

  let hits = 0;
  const missing = [];
  const allowedAsrTokens = new Set(expWords);
  for (const w of expWords) {
    let matched = asrWords.includes(w) || asrJoined.includes(w.slice(0, Math.max(4, w.length - 1)));
    if (phoneticMap.has(w)) {
      const pTokens = phoneticMap.get(w);
      pTokens.forEach((pt) => allowedAsrTokens.add(pt));
      if (!matched && pTokens.length && pTokens.every((pt) => asrWords.includes(pt) || asrJoined.includes(pt))) {
        matched = true;
      }
    }
    if (matched) {
      hits++;
    } else {
      missing.push(w);
    }
  }

  const allowedList = Array.from(allowedAsrTokens);
  const expJoined = allowedList.join(" ");
  let precisionHits = 0;
  const extra = [];
  for (const aw of asrWords) {
    const ok =
      allowedAsrTokens.has(aw) ||
      expJoined.includes(aw.slice(0, Math.max(4, aw.length - 1))) ||
      allowedList.some((ew) => ew.startsWith(aw.slice(0, Math.max(4, aw.length - 1))));
    if (ok) {
      precisionHits++;
    } else {
      extra.push(aw);
    }
  }
  const precision = asrWords.length ? Number((precisionHits / asrWords.length).toFixed(2)) : 0;

  return {
    checked: true,
    recall: Number((hits / expWords.length).toFixed(2)),
    precision,
    missing: missing.slice(0, 6),
    extra: extra.slice(0, 6),
  };
}

/**
 * Evaluate a newly synthesized scene WAV + Whisper transcript for auto-retry seed selection.
 */
function scoreVoiceTake({ wavPath, cleanText = "", asrText = "", usedWhisper = false, pronunciationMap = null, pacing = null } = {}) {
  const clean = stripVoiceMarkup(String(cleanText || ""));
  let dsp = { durationSec: 0, clipRatio: 0, maxInternalSilenceSec: 0, voicedFrames: 0 };
  if (wavPath && fs.existsSync(wavPath)) {
    try {
      dsp = analyzeWavSignals(wavPath);
    } catch {}
  }
  const dur = Math.max(0.1, Number(dsp.durationSec) || 0.1);
  const wordCount = clean ? clean.split(/\s+/).filter(Boolean).length : 0;
  const wpm = Number(((60 * wordCount) / dur).toFixed(1));
  const cps = clean.length / dur;
  const asr = usedWhisper && asrText
    ? auditTranscriptFidelity(clean, 0, dur, [], pronunciationMap, asrText)
    : { checked: false, recall: 1.0, precision: 1.0, missing: [], extra: [] };

  let wpmOutOfBand = false;
  if (pacing && pacing.enforce !== false && dur >= 3.0 && wordCount >= 8) {
    const wpmLow = Number.isFinite(Number(pacing.wpmWarnLow)) ? Number(pacing.wpmWarnLow) : 130;
    const wpmHigh = Number.isFinite(Number(pacing.wpmWarnHigh)) ? Number(pacing.wpmWarnHigh) : 175;
    if (wpm < wpmLow || wpm > wpmHigh) {
      wpmOutOfBand = true;
    }
  }

  let score = 100;
  if (asr.checked) {
    score -= Math.round((1 - asr.recall) * 65);
    score -= Math.round((1 - asr.precision) * 35);
  }
  if (dsp.clipRatio > 0.002) score -= 20;
  if (dsp.maxInternalSilenceSec >= 0.45) score -= 18;
  if (clean.length >= 25 && (cps < 9.0 || cps > 22.0)) score -= 15;
  if (wpmOutOfBand) score -= 18;

  const acceptable =
    (!asr.checked || (asr.recall >= 0.85 && asr.precision >= 0.72)) &&
    dsp.clipRatio < 0.002 &&
    dsp.maxInternalSilenceSec < 0.45 &&
    !wpmOutOfBand &&
    (clean.length < 25 || (cps >= 9.0 && cps <= 22.0));

  return {
    score: Math.max(0, Math.min(100, score)),
    acceptable,
    recall: asr.recall,
    precision: asr.precision,
    missing: asr.missing,
    extra: asr.extra,
    cps: Number(cps.toFixed(1)),
    wpm,
    wordCount,
    wpmOutOfBand,
    clipRatio: dsp.clipRatio,
    maxInternalSilenceSec: dsp.maxInternalSilenceSec,
  };
}

function probeMediaStreams(videoPath, ffmpegBin) {
  if (!videoPath || !fs.existsSync(videoPath)) return { checked: false };
  const ffprobeBin = ffmpegBin ? ffmpegBin.replace(/ffmpeg([^/]*)$/i, "ffprobe$1") : findBin("ffprobe", "FFPROBE_BIN");
  const probeExe = ffprobeBin && fs.existsSync(ffprobeBin) ? ffprobeBin : "ffprobe";
  const res = spawnSync(
    probeExe,
    ["-v", "error", "-show_entries", "stream=codec_type,duration", "-of", "json", videoPath],
    { encoding: "utf8", timeout: 15000 }
  );
  if (res.status !== 0) return { checked: false };
  try {
    const data = JSON.parse(res.stdout || "{}");
    const streams = Array.isArray(data.streams) ? data.streams : [];
    const vStream = streams.find((s) => s.codec_type === "video");
    const aStream = streams.find((s) => s.codec_type === "audio");
    const videoDur = vStream && Number.isFinite(Number(vStream.duration)) ? Number(vStream.duration) : 0;
    const audioDur = aStream && Number.isFinite(Number(aStream.duration)) ? Number(aStream.duration) : 0;
    return {
      checked: true,
      hasVideo: Boolean(vStream),
      hasAudio: Boolean(aStream),
      videoDur: Number(videoDur.toFixed(3)),
      audioDur: Number(audioDur.toFixed(3)),
    };
  } catch {
    return { checked: false };
  }
}

function computeMacroCompositionGrid(rgbBuf, width, height, cols = 16, rows = 9) {
  const cellW = Math.max(1, Math.floor(width / cols));
  const cellH = Math.max(1, Math.floor(height / rows));
  const vec = [];
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      const y0 = cy * cellH;
      const x0 = cx * cellW;
      for (let y = y0; y < Math.min(height, y0 + cellH); y++) {
        for (let x = x0; x < Math.min(width, x0 + cellW); x++) {
          const idx = (y * width + x) * 3;
          sr += rgbBuf[idx];
          sg += rgbBuf[idx + 1];
          sb += rgbBuf[idx + 2];
          cnt++;
        }
      }
      if (cnt > 0) vec.push(sr / cnt, sg / cnt, sb / cnt);
    }
  }
  return vec;
}

function macroGridDiff(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return Number((sum / a.length).toFixed(2));
}

/**
 * Cadence-aware motion smoothness metrics on central artwork crop.
 * Evaluates differences at the declared animation cadence stride (e.g. m=2 for 15fps on-2s
 * on a 30fps master) and skips frame pairs straddling editorial shot cuts or hit-stops.
 */
function computeCadenceSmoothnessMetrics(
  frames,
  {
    fps = 15,
    cadenceFps = 0,
    shotCutTimes = [],
    hitStops = [],
    burstStartSec = 0,
    width = 96,
    height = 96,
  } = {}
) {
  const bCount = Array.isArray(frames) ? frames.length : 0;
  const bBytes = width * height * 3;
  const useFps = Math.max(1, Number(fps) || 15);
  const cadFps = Number(cadenceFps) || 0;
  const stride = cadFps > 0 && cadFps < useFps ? Math.max(1, Math.min(4, Math.round(useFps / cadFps))) : 1;
  const cuts = (Array.isArray(shotCutTimes) ? shotCutTimes : []).map(Number).filter(Number.isFinite);
  const stops = (Array.isArray(hitStops) ? hitStops : []).map((h) => Number(typeof h === "object" && h ? h.atSec : h)).filter(Number.isFinite);
  const skipWindowSec = Math.max(0.04, stride / useFps);
  const cadenceAligned = stride > 1 || cuts.length > 0;

  if (bCount < stride + 4) {
    return {
      burstChecked: false,
      burstMeanDiff: 0,
      maxBurstSpike: 0,
      jitterRatio: 0,
      directionReversals: 0,
      stalledRatio: 0,
      internalDeformVariance: 0,
      cadenceStride: stride,
      cadenceAligned,
    };
  }

  const midDiffs = [];
  const blockSums = new Float64Array(16);
  const blockCnts = new Float64Array(16);
  const yStart = Math.floor(height * 0.27);
  const yEnd = Math.floor(height * 0.77);
  const xStart = Math.floor(width * 0.104);
  const xEnd = Math.floor(width * 0.896);
  const ySpan = Math.max(1, yEnd - yStart);
  const xSpan = Math.max(1, xEnd - xStart);

  for (let f = stride; f < bCount; f += stride) {
    const tPair = burstStartSec + f / useFps;
    const tPrev = burstStartSec + (f - stride) / useFps;
    let skipPair = false;
    for (const c of cuts) {
      if (c >= tPrev - skipWindowSec && c <= tPair + skipWindowSec) {
        skipPair = true;
        break;
      }
    }
    if (!skipPair) {
      for (const s of stops) {
        if (s >= tPrev - skipWindowSec && s <= tPair + skipWindowSec) {
          skipPair = true;
          break;
        }
      }
    }
    if (skipPair) continue;

    const a = frames[f - stride];
    const b = frames[f];
    if (!a || !b || a.length < bBytes || b.length < bBytes) continue;
    let sum = 0;
    let cnt = 0;
    for (let y = yStart; y < yEnd; y++) {
      const bRow = Math.min(3, Math.floor(((y - yStart) * 4) / ySpan));
      for (let x = xStart; x < xEnd; x++) {
        const bCol = Math.min(3, Math.floor(((x - xStart) * 4) / xSpan));
        const bIdx = bRow * 4 + bCol;
        const idx = (y * width + x) * 3;
        const pixDiff =
          Math.abs(b[idx] - a[idx]) +
          Math.abs(b[idx + 1] - a[idx + 1]) +
          Math.abs(b[idx + 2] - a[idx + 2]);
        sum += pixDiff;
        cnt += 3;
        blockSums[bIdx] += pixDiff;
        blockCnts[bIdx] += 3;
      }
    }
    midDiffs.push(cnt > 0 ? sum / cnt : 0);
  }

  if (midDiffs.length < 4) {
    return {
      burstChecked: false,
      burstMeanDiff: 0,
      maxBurstSpike: 0,
      jitterRatio: 0,
      directionReversals: 0,
      stalledRatio: 0,
      internalDeformVariance: 0,
      cadenceStride: stride,
      cadenceAligned,
    };
  }

  const burstMeanDiff = Number((midDiffs.reduce((a, b) => a + b, 0) / midDiffs.length).toFixed(3));
  const maxBurstSpike = Number(Math.max(...midDiffs).toFixed(3));
  let jitSum = 0;
  let stalled = 0;
  let directionReversals = 0;
  for (let i = 0; i < midDiffs.length; i++) {
    if (midDiffs[i] < 0.08) stalled++;
    if (i > 0) jitSum += Math.abs(midDiffs[i] - midDiffs[i - 1]);
    if (i > 1 && (midDiffs[i] - midDiffs[i - 1]) * (midDiffs[i - 1] - midDiffs[i - 2]) < -0.15) {
      directionReversals++;
    }
  }
  const meanJit = jitSum / Math.max(1, midDiffs.length - 1);
  const jitterRatio = Number((meanJit / Math.max(0.25, burstMeanDiff)).toFixed(3));
  const stalledRatio = Number((stalled / midDiffs.length).toFixed(3));

  const activeBlocks = [];
  for (let b = 0; b < 16; b++) {
    const val = blockCnts[b] > 0 ? blockSums[b] / blockCnts[b] : 0;
    if (val >= 0.12) activeBlocks.push(val);
  }
  let internalDeformVariance = 0;
  if (activeBlocks.length >= 2) {
    const bMean = activeBlocks.reduce((a, c) => a + c, 0) / activeBlocks.length;
    const varSum = activeBlocks.reduce((a, c) => a + Math.pow(c - bMean, 2), 0);
    internalDeformVariance = Number(Math.sqrt(varSum / activeBlocks.length).toFixed(3));
  }

  return {
    burstChecked: true,
    burstMeanDiff,
    maxBurstSpike,
    jitterRatio,
    directionReversals,
    stalledRatio,
    internalDeformVariance,
    cadenceStride: stride,
    cadenceAligned,
  };
}

function analyzeSceneFrames({ videoPath, startSec, durationSec, ffmpegBin, cadenceFps = 0, shotCutTimes = [], hitStops = [] }) {
  if (!videoPath || !fs.existsSync(videoPath) || durationSec < 0.4) {
    return { checked: false, meanLuma: 0, motionDelta: 0, compositionDelta: 0, maxCompositionDelta: 0 };
  }
  const w = 128;
  const h = 72;
  const frameBytes = w * h * 3;
  const times = [0.22, 0.5, 0.78].map((r) => Math.max(0.05, Number(startSec || 0) + durationSec * r));
  const frames = [];

  for (const ts of times) {
    const proc = spawnSync(
      ffmpegBin,
      ["-v", "error", "-ss", ts.toFixed(3), "-i", videoPath, "-frames:v", "1", "-vf", `scale=${w}:${h}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      { encoding: null, timeout: 15000 }
    );
    if (proc.status === 0 && Buffer.isBuffer(proc.stdout) && proc.stdout.length >= frameBytes) {
      frames.push(proc.stdout.subarray(0, frameBytes));
    }
  }

  if (!frames.length) return { checked: false, meanLuma: 0, motionDelta: 0, compositionDelta: 0, maxCompositionDelta: 0 };
  let totalLuma = 0;
  for (const buf of frames) {
    let fSum = 0;
    for (let i = 0; i < frameBytes; i += 3) {
      fSum += 0.299 * buf[i] + 0.587 * buf[i + 1] + 0.114 * buf[i + 2];
    }
    totalLuma += fSum / (w * h);
  }
  const meanLuma = Number((totalLuma / frames.length).toFixed(1));

  let motionSum = 0;
  let pairs = 0;
  const grids = frames.map((buf) => computeMacroCompositionGrid(buf, w, h, 16, 9));
  let compSum = 0;
  let maxCompositionDelta = 0;
  for (let p = 1; p < frames.length; p++) {
    const a = frames[p - 1];
    const b = frames[p];
    let d = 0;
    for (let i = 0; i < frameBytes; i++) d += Math.abs(a[i] - b[i]);
    motionSum += d / frameBytes;
    const gd = macroGridDiff(grids[p - 1], grids[p]);
    compSum += gd;
    maxCompositionDelta = Math.max(maxCompositionDelta, gd);
    pairs++;
  }
  if (grids.length >= 3) {
    maxCompositionDelta = Math.max(maxCompositionDelta, macroGridDiff(grids[0], grids[grids.length - 1]));
  }
  const motionDelta = pairs ? Number((motionSum / pairs).toFixed(2)) : 0;
  const compositionDelta = pairs ? Number((compSum / pairs).toFixed(2)) : 0;

  // Consecutive-frame burst inside central artwork crop (cadence-aligned when .dom.json declares cadenceFps)
  let burstChecked = false;
  let burstMeanDiff = 0;
  let maxBurstSpike = 0;
  let jitterRatio = 0;
  let directionReversals = 0;
  let stalledRatio = 0;
  let internalDeformVariance = 0;
  let cadenceStride = 1;
  let cadenceAligned = false;
  if (durationSec >= 2.0) {
    const bw = 96;
    const bh = 96;
    const bBytes = bw * bh * 3;
    const cadFps = Number(cadenceFps) || 0;
    const sampleFps = cadFps > 0 && cadFps <= 18 ? 30 : 15;
    const burstStart = Math.max(0.05, Number(startSec || 0) + Math.max(0.1, durationSec * 0.5 - 0.9));
    const burstDur = Math.min(1.8, Math.max(0.8, durationSec - 0.2));
    const burstProc = spawnSync(
      ffmpegBin,
      ["-v", "error", "-ss", burstStart.toFixed(3), "-t", burstDur.toFixed(3), "-i", videoPath, "-vf", `fps=${sampleFps},scale=${bw}:${bh}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
      { encoding: null, timeout: 20000, maxBuffer: 24 * 1024 * 1024 }
    );
    if (burstProc.status === 0 && Buffer.isBuffer(burstProc.stdout) && burstProc.stdout.length >= bBytes * 6) {
      const bCount = Math.floor(burstProc.stdout.length / bBytes);
      const bFrames = [];
      for (let f = 0; f < bCount; f++) {
        bFrames.push(burstProc.stdout.subarray(f * bBytes, (f + 1) * bBytes));
      }
      const sm = computeCadenceSmoothnessMetrics(bFrames, {
        fps: sampleFps,
        cadenceFps: cadFps,
        shotCutTimes,
        hitStops,
        burstStartSec: burstStart,
        width: bw,
        height: bh,
      });
      burstChecked = sm.burstChecked;
      burstMeanDiff = sm.burstMeanDiff;
      maxBurstSpike = sm.maxBurstSpike;
      jitterRatio = sm.jitterRatio;
      directionReversals = sm.directionReversals;
      stalledRatio = sm.stalledRatio;
      internalDeformVariance = sm.internalDeformVariance;
      cadenceStride = sm.cadenceStride;
      cadenceAligned = sm.cadenceAligned;
    }
  }

  return {
    checked: true,
    meanLuma,
    motionDelta,
    compositionDelta,
    maxCompositionDelta: Number(maxCompositionDelta.toFixed(2)),
    burstChecked,
    burstMeanDiff,
    maxBurstSpike,
    jitterRatio,
    directionReversals,
    stalledRatio,
    internalDeformVariance,
    cadenceStride,
    cadenceAligned,
  };
}

/**
 * Run full post-render audio + story + ASR + visual consistency audit on a built revision.
 */
function auditBuild({ project, revision = "", ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN"), skipVisualFrames = false, brand = null, pronunciationMap = null, defaultLinks = [], recentTitles = [], requireBuild = false } = {}) {
  if (!project || !project.storyboard) {
    throw Object.assign(new Error("Project or storyboard missing for audit"), { statusCode: 404 });
  }
  const sb = project.storyboard;
  const rev = revision || (project.latestBuild && project.latestBuild.revision) || "";
  const buildDir = rev ? path.join(project.buildsDir, rev) : "";
  const manifestPath = buildDir ? path.join(buildDir, "build.json") : "";
  const manifest = manifestPath && fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
    : null;
  const chaptersPath = buildDir ? path.join(buildDir, "chapters.txt") : "";
  const chaptersTxt = chaptersPath && fs.existsSync(chaptersPath) ? fs.readFileSync(chaptersPath, "utf8") : "";
  const timelineDurSec =
    manifest && Array.isArray(manifest.timeline) && manifest.timeline.length
      ? Number(manifest.timeline[manifest.timeline.length - 1].endSec || 0)
      : null;

  const sbResult = auditStoryboard(sb, {
    assetsDir: project.assetsDir || "",
    brand: brand || project.brand || null,
    meta: project,
    chaptersTxt,
    defaultLinks,
    durationSec: timelineDurSec,
    recentTitles,
  });
  const checks = [...sbResult.checks];
  const voiceLock = sb.voiceLock && typeof sb.voiceLock === "object" ? sb.voiceLock : {
    maxF0DriftSt: 2.5,
    maxLoudnessDriftDb: 2.8,
  };
  const styleLock = sb.styleLock && typeof sb.styleLock === "object" ? sb.styleLock : null;

  const videoPath = buildDir ? path.join(buildDir, "video.mp4") : "";
  const hasCompleteManifest = Boolean(manifest && Array.isArray(manifest.timeline));
  const hasValidVideo = Boolean(videoPath && fs.existsSync(videoPath) && fs.statSync(videoPath).size >= 1024);

  // If a specific revision (or rendered build check) was requested and artifacts are missing/incomplete, NEVER pass as preflight-only
  if ((rev || requireBuild) && (!hasCompleteManifest || !hasValidVideo)) {
    checks.push({
      id: "build-missing-video",
      scope: rev || "build",
      severity: "fail",
      category: "build-integrity",
      message: `Build '${rev || "latest"}' is incomplete or failed before assembling video.mp4.`,
    });
    const failCount = checks.filter((c) => c.severity === "fail").length;
    const warnCount = checks.filter((c) => c.severity === "warn").length;
    return {
      ok: true,
      projectId: project.id,
      revision: rev || null,
      mode: "incomplete-build",
      passed: false,
      score: 0,
      grade: "F",
      failCount,
      warnCount,
      summaryMetrics: {},
      checks,
      sceneMatrix: sbResult.sceneReports,
      ...(sbResult.packaging ? { packaging: sbResult.packaging } : {}),
      auditedAt: new Date().toISOString(),
    };
  }

  if (!hasCompleteManifest) {
    const grade = sbResult.score >= 90 ? "A" : sbResult.score >= 80 ? "B" : sbResult.score >= 65 ? "C" : "F";
    return {
      ok: true,
      projectId: project.id,
      revision: rev || null,
      mode: "preflight-only",
      passed: sbResult.passed,
      score: sbResult.score,
      grade,
      failCount: sbResult.failCount,
      warnCount: sbResult.warnCount,
      summaryMetrics: {},
      checks,
      sceneMatrix: sbResult.sceneReports,
      ...(sbResult.packaging ? { packaging: sbResult.packaging } : {}),
      auditedAt: new Date().toISOString(),
    };
  }

  const isRealBuild = Boolean(manifest && manifest.builtAt && manifest.quality);
  if (isRealBuild) {
    const missingArtifacts = ["thumbnail.png", "contact-sheet.png", "captions.srt"].filter(
      (f) => !fs.existsSync(path.join(buildDir, f))
    );
    if (missingArtifacts.length) {
      checks.push({
        id: "build-missing-artifacts",
        scope: rev,
        severity: "fail",
        category: "build-integrity",
        message: `Build '${rev}' is missing required output artifact(s): ${missingArtifacts.join(", ")}.`,
      });
    }
    if (!skipVisualFrames) {
      const av = probeMediaStreams(videoPath, ffmpegBin);
      if (av.checked && (!av.hasVideo || !av.hasAudio)) {
        checks.push({
          id: "build-missing-av-stream",
          scope: rev,
          severity: "fail",
          category: "build-integrity",
          message: `Build '${rev}' video.mp4 is missing an audio or video stream (hasVideo=${av.hasVideo}, hasAudio=${av.hasAudio}).`,
        });
      } else if (av.checked && av.videoDur > 0 && av.audioDur > 0 && Math.abs(av.videoDur - av.audioDur) > 0.65) {
        checks.push({
          id: "build-av-desync",
          scope: rev,
          severity: "fail",
          category: "build-integrity",
          message: `Build '${rev}' A/V durations diverge (${av.videoDur}s video vs ${av.audioDur}s audio).`,
        });
      }
    }
  }

  if (sb.voice && sb.voice.mode === "cloned" && Array.isArray(manifest.fallbacks) && manifest.fallbacks.length > 0) {
    checks.push({
      id: "voice-fallback",
      scope: rev,
      severity: "fail",
      category: "voice-integrity",
      message: `Voice cloning fell back on ${manifest.fallbacks.length} scene(s): ${manifest.fallbacks.map((f) => `${f.sceneId}(${f.reason})`).join(", ")}.`,
    });
  }

  const srtPath = path.join(buildDir, "captions.srt");
  const srtCues = parseSrtFile(srtPath);
  const activeScenes = (sb.scenes || []).filter((s) => s && !s.skipped);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-audit-"));

  const sceneMatrix = [];
  let maxAdjF0DriftSt = 0;
  let maxIntraF0DriftSt = 0;
  let maxAdjRmsDriftDb = 0;
  let minAsrRecall = 1.0;
  let minAsrPrecision = 1.0;
  let maxClipRatio = 0;
  let domIssueCount = 0;
  let maxAdjLumaJump = 0;
  let maxJitterRatio = 0;
  let livingSceneCount = 0;
  let styleCohesionPassCount = 0;
  let graphCoherenceScore = null;
  let maxInternalSilenceSecGlobal = 0;
  let maxVisualStaticGapSecGlobal = 0;
  let wordSyncedSceneCount = 0;
  let staticLineupCheatCount = 0;
  let minCompositionDelta = null;
  let totalWordsSpoken = 0;
  let totalSpeechSecAll = 0;
  const appliedOverrides = [...(sbResult.appliedOverrides || [])];
  let minHeroDofObserved = null;
  let totalInteractionsObserved = 0;
  let maxDepthPlanesObserved = 0;

  let loadedVideoGraph = project.videoGraph || null;
  if (!loadedVideoGraph && project.videoGraphPath && fs.existsSync(project.videoGraphPath)) {
    try {
      loadedVideoGraph = JSON.parse(fs.readFileSync(project.videoGraphPath, "utf8"));
    } catch {}
  }
  if (loadedVideoGraph && Array.isArray(loadedVideoGraph.nodes)) {
    const graphReport = auditVideoGraph(loadedVideoGraph, { storyboard: sb, timeline: manifest.timeline });
    graphCoherenceScore = graphReport.score;
    for (const gc of graphReport.checks || []) {
      checks.push(gc);
    }
  }

  try {
    let prevAudio = null;
    let prevVoiceMode = "";
    let prevVoiceId = "";
    let prevCps = null;
    let prevLuma = null;

    for (let i = 0; i < manifest.timeline.length; i++) {
      const tl = manifest.timeline[i];
      const sc = activeScenes.find((s) => s.id === tl.sceneId) || activeScenes[i] || {};
      const sbRep = sbResult.sceneReports.find((r) => r.sceneId === tl.sceneId) || {};
      const cleanText = sbRep.cleanText || stripVoiceMarkup(sc.narration || "");

      // Locate isolated vocal WAV (cached per-scene WAV avoids music bed contamination; fall back to slicing video.mp4)
      let wavFile = tl.audioHash ? path.join(project.audioCacheDir, `${tl.audioHash}.wav`) : "";
      if (!wavFile || !fs.existsSync(wavFile)) {
        if (fs.existsSync(videoPath) && tl.speechDurSec > 0.2) {
          wavFile = path.join(tmpDir, `slice-${i}.wav`);
          spawnSync(
            ffmpegBin,
            ["-y", "-v", "error", "-ss", String(tl.startSec || 0), "-t", String(tl.speechDurSec || tl.durationSec || 2), "-i", videoPath, "-vn", "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", wavFile],
            { encoding: "utf8", timeout: 20000 }
          );
        }
      }

      let dsp = { durationSec: tl.speechDurSec || 0, voicedFrames: 0, medianRmsDb: -60, halfRmsDeltaDb: 0, medianF0Hz: 0, halfF0DeltaSt: 0, f0SpanSt: 0, medianZcrHz: 0, peakAbs: 0, clipRatio: 0, maxInternalSilenceSec: 0 };
      if (wavFile && fs.existsSync(wavFile)) {
        try {
          dsp = analyzeWavSignals(wavFile);
        } catch {}
      }
      maxClipRatio = Math.max(maxClipRatio, Number(dsp.clipRatio) || 0);
      if (dsp.clipRatio > 0.003) {
        checks.push({
          id: `audio-clipping-${tl.sceneId}`,
          scope: tl.sceneId,
          severity: dsp.clipRatio > 0.015 ? "fail" : "warn",
          category: "voice-clarity",
          message: `Scene '${tl.sceneId}' audio shows digital clipping (${(dsp.clipRatio * 100).toFixed(2)}% samples clipped).`,
        });
      }
      const hasIntentionalLongPause = /\[pause\s+(?:1(?:\.\d+)?|[2-9](?:\.\d+)?)s\]/i.test(sc.narration || "");
      maxInternalSilenceSecGlobal = Math.max(maxInternalSilenceSecGlobal, Number(dsp.maxInternalSilenceSec) || 0);
      if (dsp.voicedFrames >= 10 && dsp.maxInternalSilenceSec >= RETENTION_PACING_RULES.maxSilenceGapSec && !hasIntentionalLongPause) {
        checks.push({
          id: `audio-dead-air-${tl.sceneId}`,
          scope: tl.sceneId,
          severity: dsp.maxInternalSilenceSec >= RETENTION_PACING_RULES.silenceGapFailSec ? "fail" : "warn",
          category: "retention-pacing",
          message: `Scene '${tl.sceneId}' has an unexpected ${dsp.maxInternalSilenceSec}s internal silence gap (retention target <${RETENTION_PACING_RULES.maxSilenceGapSec}s).`,
        });
      }

      // Check voice acoustic continuity
      const maxF0St = Number(voiceLock.maxF0DriftSt || 2.5);
      const maxDbDrift = Number(voiceLock.maxLoudnessDriftDb || 2.8);

      const isNativeVoice = tl.voiceMode === "native";
      if (!isNativeVoice && Math.abs(dsp.halfF0DeltaSt) > maxF0St + 0.8) {
        checks.push({
          id: `audio-intra-f0-${tl.sceneId}`,
          scope: tl.sceneId,
          severity: Math.abs(dsp.halfF0DeltaSt) > maxF0St + 1.5 ? "fail" : "warn",
          category: "voice-chunk-continuity",
          message: `Scene '${tl.sceneId}' shifts pitch by ${dsp.halfF0DeltaSt > 0 ? "+" : ""}${dsp.halfF0DeltaSt} st between first & second half.`,
        });
      }
      if (!isNativeVoice) {
        maxIntraF0DriftSt = Math.max(maxIntraF0DriftSt, Math.abs(dsp.halfF0DeltaSt));
      }

      if (!isNativeVoice && dsp.f0SpanSt > 0 && dsp.f0SpanSt < 1.3 && dsp.voicedFrames > 15) {
        checks.push({
          id: `audio-monotone-${tl.sceneId}`,
          scope: tl.sceneId,
          severity: "warn",
          category: "voice-expressiveness",
          message: `Scene '${tl.sceneId}' F0 span is very flat (${dsp.f0SpanSt} st); voice may sound monotone.`,
        });
      }

      const isVoiceCastSwitch = Boolean(
        tl.voiceId && prevVoiceId && String(tl.voiceId) !== String(prevVoiceId)
      );
      if (!isNativeVoice && prevVoiceMode !== "native" && !isVoiceCastSwitch && prevAudio && prevAudio.medianF0Hz > 0 && dsp.medianF0Hz > 0) {
        const adjF0St = Number((12 * Math.log2(dsp.medianF0Hz / prevAudio.medianF0Hz)).toFixed(2));
        maxAdjF0DriftSt = Math.max(maxAdjF0DriftSt, Math.abs(adjF0St));
        if (Math.abs(adjF0St) > maxF0St) {
          checks.push({
            id: `audio-adj-f0-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: Math.abs(adjF0St) > maxF0St + 0.6 ? "fail" : "warn",
            category: "inter-scene-voice-drift",
            message: `Voice pitch jumps ${adjF0St > 0 ? "+" : ""}${adjF0St} st (${prevAudio.medianF0Hz} Hz -> ${dsp.medianF0Hz} Hz) entering '${tl.sceneId}'.`,
          });
        }
      }

      if (prevAudio && prevAudio.medianRmsDb > -55 && dsp.medianRmsDb > -55) {
        const adjDb = Number(Math.abs(dsp.medianRmsDb - prevAudio.medianRmsDb).toFixed(2));
        maxAdjRmsDriftDb = Math.max(maxAdjRmsDriftDb, adjDb);
        const isNativeTransition = isNativeVoice || prevVoiceMode === "native";
        const effectiveMaxDb = isNativeTransition ? Math.max(maxDbDrift, 8.0) : maxDbDrift;
        if (adjDb > effectiveMaxDb) {
          checks.push({
            id: `audio-adj-db-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: isNativeTransition ? "warn" : adjDb > maxDbDrift + 1.0 ? "fail" : "warn",
            category: "inter-scene-voice-drift",
            message: `Voice loudness shifts ${adjDb} dB entering '${tl.sceneId}' (${prevAudio.medianRmsDb} -> ${dsp.medianRmsDb} dBFS).`,
          });
        }
      }

      const cps = tl.speechDurSec > 0.3 ? Number((cleanText.length / tl.speechDurSec).toFixed(1)) : 0;
      const wordCount = cleanText.split(/\s+/).filter(Boolean).length;
      const wpm = tl.speechDurSec > 0.3 ? Math.round((wordCount / tl.speechDurSec) * 60) : 0;
      if (tl.speechDurSec > 0.3 && wordCount > 0) {
        totalWordsSpoken += wordCount;
        totalSpeechSecAll += Number(tl.speechDurSec);
      }
      if (prevCps && cps && Math.abs(cps - prevCps) > 5.0) {
        checks.push({
          id: `audio-adj-cps-${tl.sceneId}`,
          scope: tl.sceneId,
          severity: "warn",
          category: "inter-scene-voice-drift",
          message: `Speaking rate shifts from ${prevCps} to ${cps} chars/sec entering '${tl.sceneId}'.`,
        });
      }
      if (isRealBuild && tl.speechDurSec >= 2.0 && cleanText.length >= 25 && (cps < 8.5 || cps > 23.0)) {
        checks.push({
          id: `audio-cps-bounds-${tl.sceneId}`,
          scope: tl.sceneId,
          severity: cps < 6.0 || cps > 27.0 ? "fail" : "warn",
          category: "voice-clarity",
          message: `Scene '${tl.sceneId}' speaking rate (${cps} chars/sec) is outside natural bounds (8.5-23.0 chars/sec).`,
        });
      }
      const enforceWpmPacing = isRealBuild || Boolean(sb.pacing && sb.pacing.enforce);
      if (enforceWpmPacing && tl.speechDurSec >= 3.0 && wordCount >= 8) {
        const wpmLowWarn = Number((sb.pacing && sb.pacing.wpmWarnLow) || RETENTION_PACING_RULES.wpmWarnLow);
        const wpmHighWarn = Number((sb.pacing && sb.pacing.wpmWarnHigh) || RETENTION_PACING_RULES.wpmWarnHigh);
        const wpmLowFail = Number((sb.pacing && sb.pacing.wpmFailLow) || RETENTION_PACING_RULES.wpmFailLow);
        const wpmHighFail = Number((sb.pacing && sb.pacing.wpmFailHigh) || RETENTION_PACING_RULES.wpmFailHigh);
        if (wpm < wpmLowWarn || wpm > wpmHighWarn) {
          checks.push({
            id: `pacing-wpm-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: wpm < wpmLowFail || wpm > wpmHighFail ? "fail" : "warn",
            category: "retention-pacing",
            message: `Scene '${tl.sceneId}' narration pace is ${wpm} WPM (YouTube retention target ${RETENTION_PACING_RULES.targetMinWpm}-${RETENTION_PACING_RULES.targetMaxWpm} WPM).`,
          });
        }
      }

      // Check truthful Whisper ASR recall + precision when .align.json provides raw asrText, else fallback to captions.srt
      let rawAsrText = "";
      if (tl.audioHash && project.audioCacheDir) {
        const alignPath = path.join(project.audioCacheDir, `${tl.audioHash}.align.json`);
        if (fs.existsSync(alignPath)) {
          try {
            const alignData = JSON.parse(fs.readFileSync(alignPath, "utf8"));
            if (alignData && alignData.usedWhisper && typeof alignData.asrText === "string" && alignData.asrText.trim()) {
              rawAsrText = alignData.asrText.trim();
            }
          } catch {}
        }
      }
      const asr = auditTranscriptFidelity(cleanText, tl.startSec, tl.endSec, srtCues, pronunciationMap, rawAsrText);
      if (asr.checked) {
        minAsrRecall = Math.min(minAsrRecall, asr.recall);
        minAsrPrecision = Math.min(minAsrPrecision, asr.precision);
        if (asr.recall < 0.62) {
          checks.push({
            id: `asr-slur-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: "fail",
            category: "speech-clarity",
            message: `Scene '${tl.sceneId}' ASR word recall is only ${Math.round(asr.recall * 100)}% (missing: ${asr.missing.join(", ")}); voice likely slurred.`,
          });
        } else if (asr.recall < 0.80) {
          checks.push({
            id: `asr-warn-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: "warn",
            category: "speech-clarity",
            message: `Scene '${tl.sceneId}' ASR word recall is ${Math.round(asr.recall * 100)}% (missing: ${asr.missing.join(", ")}).`,
          });
        }
        if (asr.precision < 0.58) {
          checks.push({
            id: `asr-hallucination-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: "fail",
            category: "speech-clarity",
            message: `Scene '${tl.sceneId}' ASR precision is only ${Math.round(asr.precision * 100)}% (unexpected words: ${asr.extra.join(", ")}); likely TTS hallucination.`,
          });
        } else if (asr.precision < 0.74) {
          checks.push({
            id: `asr-hallucination-warn-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: "warn",
            category: "speech-clarity",
            message: `Scene '${tl.sceneId}' ASR precision is ${Math.round(asr.precision * 100)}% (unexpected words: ${asr.extra.join(", ")}).`,
          });
        }
      }

      // Check runtime Playwright DOM telemetry (.dom.json sidecar in cache/scene)
      const sceneCacheDir = project.sceneCacheDir || (project.buildsDir ? path.join(path.dirname(project.buildsDir), "cache", "scene") : "");
      let sceneLivingActors = null;
      let sceneUsesWordSync = null;
      let sceneMaxVisualStaticGapSec = null;
      let sceneNarrativeTransitions = null;
      let sceneMaxActorTravelPx = null;
      let sceneStaticLineupCheat = null;
      let sceneCelTransitions = 0;
      let sceneShotCutCount = 0;
      let dom = null;
      if (tl.visualHash && sceneCacheDir) {
        const domPath = path.join(sceneCacheDir, `${tl.visualHash}.dom.json`);
        if (fs.existsSync(domPath)) {
          try {
            dom = JSON.parse(fs.readFileSync(domPath, "utf8"));
            if (Array.isArray(dom.domErrors) && dom.domErrors.length > 0) {
              domIssueCount += dom.domErrors.length;
              checks.push({
                id: `dom-js-error-${tl.sceneId}`,
                scope: tl.sceneId,
                severity: "fail",
                category: "visual-dom",
                message: `Scene '${tl.sceneId}' had runtime DOM/JS error(s): ${dom.domErrors[0]}`,
              });
            }
            if (dom.captionCorrupt) {
              domIssueCount++;
              checks.push({
                id: `dom-caption-corrupt-${tl.sceneId}`,
                scope: tl.sceneId,
                severity: "fail",
                category: "visual-dom",
                message: `Scene '${tl.sceneId}' rendered corrupted caption text ('${dom.captionText}' vs '${dom.expectedCaptionText}').`,
              });
            }
            if (
              (Array.isArray(dom.layoutOverlaps) && dom.layoutOverlaps.length > 0) ||
              (Array.isArray(dom.viewportOverflows) && dom.viewportOverflows.length > 0)
            ) {
              domIssueCount++;
              checks.push({
                id: `dom-layout-overlap-${tl.sceneId}`,
                scope: tl.sceneId,
                severity: Array.isArray(dom.layoutOverlaps) && dom.layoutOverlaps.length > 0 ? "fail" : "warn",
                category: "visual-dom",
                message: `Scene '${tl.sceneId}' layout check flagged overlaps=[${(dom.layoutOverlaps || []).join(", ")}] overflows=[${(dom.viewportOverflows || []).join(", ")}].`,
              });
            }
            const visCfg = sc && sc.visual ? sc.visual : {};
            const usesBgArtwork = Boolean(visCfg.bgImage || visCfg.src || /^art-/.test(String(visCfg.template || "")));
            if (dom.hasLivingMotion) {
              sceneLivingActors = Number(dom.movingActorCount || dom.actorCount || 1);
              livingSceneCount++;
            } else if (dom.hasLivingMotion === false && usesBgArtwork) {
              sceneLivingActors = 0;
              checks.push({
                id: `vis-no-living-actors-${tl.sceneId}`,
                scope: tl.sceneId,
                severity: "fail",
                category: "visual-liveliness",
                message: `Scene '${tl.sceneId}' lacks articulated foreground characters/objects (actors=${dom.actorCount || 0}, moving=${dom.movingActorCount || 0}, parts=${dom.articulatedPartChanges || 0}); background pan/zoom or drifting leaves do not qualify as living motion.`,
              });
            }
            if (dom.styleCohesion && /^art-/.test(String(visCfg.template || ""))) {
              const scCohesion = dom.styleCohesion;
              let sceneCohesive = true;
              if (scCohesion.hasOpaqueFloorBar) {
                sceneCohesive = false;
                checks.push({
                  id: `vis-opaque-floor-bar-${tl.sceneId}`,
                  scope: tl.sceneId,
                  severity: "fail",
                  category: "visual-style-cohesion",
                  message: `Scene '${tl.sceneId}' contains an opaque floor strip clashing with background artwork.`,
                });
              }
              if (dom.hasLivingMotion && scCohesion.hasGroundedShadows === false) {
                sceneCohesive = false;
                checks.push({
                  id: `vis-ungrounded-actors-${tl.sceneId}`,
                  scope: tl.sceneId,
                  severity: "warn",
                  category: "visual-style-cohesion",
                  message: `Scene '${tl.sceneId}' living actors lack grounded contact shadows (-shadow).`,
                });
              }
              if (sceneCohesive) styleCohesionPassCount++;
            }
            if (typeof dom.usesWordSync === "boolean") {
              sceneUsesWordSync = dom.usesWordSync;
              if (dom.usesWordSync) wordSyncedSceneCount++;
              const isOutro = Boolean(
                (sc.storyBeat && sc.storyBeat.intent === "cta") || (visCfg && visCfg.template === "outro")
              );
              if (!dom.usesWordSync && visCfg && visCfg.htmlSrc && tl.durationSec >= 6.0 && !isOutro) {
                checks.push({
                  id: `motion-word-sync-runtime-${tl.sceneId}`,
                  scope: tl.sceneId,
                  severity: "fail",
                  category: "motion-word-sync",
                  message: `Scene '${tl.sceneId}' rendered htmlSrc stage without word-to-motion timestamp sync (usesWordSync=false).`,
                });
              }
            }
            if (dom.cueMotionAlignment && dom.cueMotionAlignment.checked) {
              const cma = dom.cueMotionAlignment;
              if (
                (cma.totalCues > 0 && cma.alignedCount === 0) ||
                cma.maxDeltaSec > RETENTION_PACING_RULES.maxCueDesyncSec
              ) {
                checks.push({
                  id: `motion-cue-desync-${tl.sceneId}`,
                  scope: tl.sceneId,
                  severity:
                    (cma.totalCues > 0 && cma.alignedCount === 0) ||
                    cma.maxDeltaSec > RETENTION_PACING_RULES.cueDesyncFailSec
                      ? "fail"
                      : "warn",
                  category: "motion-word-sync",
                  message: `Scene '${tl.sceneId}' motion cues drifted up to ${cma.maxDeltaSec}s from spoken word timestamps (aligned ${cma.alignedCount}/${cma.totalCues}).`,
                });
              }
            }
            if (Number.isFinite(Number(dom.maxVisualStaticGapSec))) {
              sceneMaxVisualStaticGapSec = Number(dom.maxVisualStaticGapSec);
              maxVisualStaticGapSecGlobal = Math.max(maxVisualStaticGapSecGlobal, sceneMaxVisualStaticGapSec);
              if (tl.durationSec >= 7.5 && sceneMaxVisualStaticGapSec > RETENTION_PACING_RULES.visualChangeWarnSec) {
                checks.push({
                  id: `pacing-visual-stagnant-${tl.sceneId}`,
                  scope: tl.sceneId,
                  severity: sceneMaxVisualStaticGapSec > RETENTION_PACING_RULES.visualChangeFailSec ? "fail" : "warn",
                  category: "retention-pacing",
                  message: `Scene '${tl.sceneId}' went ${sceneMaxVisualStaticGapSec}s without a visual shift (target change every ${RETENTION_PACING_RULES.visualChangeMinSec}-${RETENTION_PACING_RULES.visualChangeMaxSec}s).`,
                });
              }
            }
            if (Number.isFinite(Number(dom.narrativeStateTransitions))) {
              sceneNarrativeTransitions = Number(dom.narrativeStateTransitions);
            }
            if (Number.isFinite(Number(dom.maxActorTravelPx))) {
              sceneMaxActorTravelPx = Number(dom.maxActorTravelPx);
            }
            if (typeof dom.staticLineupCheat === "boolean") {
              sceneStaticLineupCheat = dom.staticLineupCheat;
            }
            if (Number.isFinite(Number(dom.celStateTransitions))) {
              sceneCelTransitions = Number(dom.celStateTransitions);
            }
            if (Number.isFinite(Number(dom.shotCutCount))) {
              sceneShotCutCount = Number(dom.shotCutCount);
            }
          } catch {}
        }
      }

      // Check visual frame exposure & motion consistency (cadence-aligned when DOM records cadence/shots)
      const domCadenceFps = Number(
        (dom && dom.craft && dom.craft.cadence && dom.craft.cadence.fps) ||
          (dom && dom.craftSoul && dom.craftSoul.metrics && dom.craftSoul.metrics.cadenceFps) ||
          0
      );
      const domBoilFps = Number(
        (dom && dom.craft && dom.craft.boil && dom.craft.boil.fps) ||
          (dom && dom.craftSoul && dom.craftSoul.metrics && dom.craftSoul.metrics.boilFps) ||
          0
      );
      const rawDomShots =
        dom && dom.craft && Array.isArray(dom.craft.shots)
          ? dom.craft.shots
          : dom && Array.isArray(dom.shotCutTimes)
            ? dom.shotCutTimes
            : [];
      const domShotCutTimes = rawDomShots
        .map((sh) => Number(typeof sh === "object" && sh ? sh.atSec : sh) + Number(tl.startSec || 0))
        .filter(Number.isFinite);
      const domHitStops =
        dom && dom.craft && Array.isArray(dom.craft.hitStops)
          ? dom.craft.hitStops
              .map((hs) => Number(typeof hs === "object" && hs ? hs.atSec : hs) + Number(tl.startSec || 0))
              .filter(Number.isFinite)
          : [];
      const frames = skipVisualFrames
        ? { checked: false, meanLuma: 0, motionDelta: 0, compositionDelta: 0, maxCompositionDelta: 0 }
        : analyzeSceneFrames({
            videoPath,
            startSec: tl.startSec,
            durationSec: tl.durationSec,
            ffmpegBin,
            cadenceFps: domCadenceFps,
            shotCutTimes: domShotCutTimes,
            hitStops: domHitStops,
          });

      if (frames.checked && tl.durationSec >= 10 && Number.isFinite(Number(frames.compositionDelta))) {
        minCompositionDelta =
          minCompositionDelta === null
            ? Number(frames.compositionDelta)
            : Math.min(minCompositionDelta, Number(frames.compositionDelta));
      }

      if (
        isRealBuild &&
        tl.durationSec >= 10 &&
        sceneStaticLineupCheat === true &&
        (!frames.checked || Number(frames.compositionDelta || 0) < 8.5)
      ) {
        staticLineupCheatCount++;
        checks.push({
          id: `vis-paper-doll-cheat-${tl.sceneId}`,
          scope: tl.sceneId,
          severity: "fail",
          category: "silent-reversibility",
          message: `Scene '${tl.sceneId}' looks like a static paper-doll lineup wobbling in place (compositionDelta=${frames.checked ? frames.compositionDelta : "n/a"}, stateTransitions=${sceneNarrativeTransitions || 0}, maxTravel=${sceneMaxActorTravelPx || 0}px); add real multi-beat visual transformations so the meaning is reversible without sound.`,
        });
      }

      if (frames.checked) {
        if (frames.meanLuma < 6.0) {
          checks.push({
            id: `vis-black-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: "fail",
            category: "visual-consistency",
            message: `Scene '${tl.sceneId}' rendered nearly black (mean luma ${frames.meanLuma}).`,
          });
        } else if (styleLock && styleLock.theme === "dark-studio" && frames.meanLuma > 165) {
          checks.push({
            id: `vis-bright-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: "fail",
            category: "visual-style-lock",
            message: `Scene '${tl.sceneId}' breaks dark-studio aesthetic (mean luma ${frames.meanLuma} > 165).`,
          });
        }
        if (frames.motionDelta < 1.1) {
          checks.push({
            id: `vis-frozen-${tl.sceneId}`,
            scope: tl.sceneId,
            severity: "warn",
            category: "visual-consistency",
            message: `Scene '${tl.sceneId}' appears static/frozen across frames (motion delta ${frames.motionDelta}).`,
          });
        }
        if (isRealBuild && frames.burstChecked) {
          maxJitterRatio = Math.max(maxJitterRatio, frames.jitterRatio || 0);
          const isAiVideoScene =
            tl.visualType === "veo-video" ||
            tl.visualType === "colab-video" ||
            tl.visualType === "local-video" ||
            tl.visualType === "video-clip";
          const scoobyActive = Boolean(
            (styleLock && (styleLock.scoobyStandard === true || styleLock.storyStyle === "scooby-cozy")) ||
              sceneCelTransitions >= 2 ||
              sceneShotCutCount >= 2
          );
          const craftCadFps = Number(
            (dom && dom.craftSoul && dom.craftSoul.metrics && dom.craftSoul.metrics.cadenceFps) ||
              (dom && dom.craft && dom.craft.cadence && dom.craft.cadence.fps) ||
              0
          );
          const paperCraftActive = Boolean(
            (Number.isFinite(craftCadFps) && craftCadFps > 0 && craftCadFps <= 18) ||
              (styleLock && (styleLock.theme === "paper-craft" || /paper/i.test(String(styleLock.visualFamily || ""))))
          );
          const paperBoilSubharmonic = Boolean(
            paperCraftActive &&
              Number.isFinite(domBoilFps) &&
              domBoilFps > 0 &&
              Number.isFinite(domCadenceFps) &&
              domCadenceFps > 0 &&
              domBoilFps < domCadenceFps
          );
          const isCel12Scene = Boolean(
            (dom && Array.isArray(dom.celActors) && dom.celActors.length > 0) ||
              (sc && sc.visual && (sc.visual.engine === "cel-slop-12fps" || sc.visual.engine === "cel-series"))
          );
          const useStrictCadenceThresholds = Boolean(frames.cadenceAligned && !isCel12Scene);
          const badShake =
            !isAiVideoScene &&
            (isCel12Scene
              ? frames.jitterRatio > 1.25 && frames.directionReversals >= 16
              : paperBoilSubharmonic
                ? frames.jitterRatio > 0.92 && frames.directionReversals >= 9
                : useStrictCadenceThresholds
                  ? frames.jitterRatio > 0.55 && frames.directionReversals >= 6
                  : paperCraftActive
                    ? frames.jitterRatio > 1.05 && frames.directionReversals >= 10
                    : frames.jitterRatio > 0.55 && frames.directionReversals >= 6);
          const badSpike =
            !isAiVideoScene &&
            (isCel12Scene
              ? frames.maxBurstSpike > 28.0 && frames.directionReversals >= 14
              : paperBoilSubharmonic
                ? frames.maxBurstSpike > 22.0 && frames.directionReversals >= 8
                : useStrictCadenceThresholds
                  ? frames.maxBurstSpike > 14.0 && frames.directionReversals >= 6
                  : paperCraftActive
                    ? frames.maxBurstSpike > 28.0 && frames.directionReversals >= 10
                    : frames.maxBurstSpike > 14.0 && frames.directionReversals >= 6);
          const badStutter =
            scoobyActive || paperCraftActive || isCel12Scene
              ? frames.stalledRatio > 0.78 && frames.burstMeanDiff > 0.25
              : frames.stalledRatio > 0.45 && frames.burstMeanDiff > 0.25;
          if (badShake || badSpike || badStutter) {
            checks.push({
              id: `vis-motion-jitter-${tl.sceneId}`,
              scope: tl.sceneId,
              severity: "fail",
              category: "visual-motion-smoothness",
              message: `Scene '${tl.sceneId}' artwork is shaking/stuttering (jitterRatio=${frames.jitterRatio}, maxSpike=${frames.maxBurstSpike}, reversals=${frames.directionReversals}, stalledRatio=${frames.stalledRatio}).`,
            });
          } else if (
            !isAiVideoScene &&
            !scoobyActive &&
            (paperCraftActive
              ? frames.jitterRatio > 0.85 && frames.directionReversals >= 10
              : frames.jitterRatio > 0.34 && frames.directionReversals >= 4)
          ) {
            const isMultiLayerBurnedCaption = Boolean(
              dom &&
                Number(dom.parallaxLayerCount || 0) >= 3 &&
                Number(dom.parallaxSpread || 0) >= 0.5 &&
                sb.captions &&
                sb.captions.burnIn
            );
            const mildWarnHit = isMultiLayerBurnedCaption
              ? frames.jitterRatio > 0.54 && frames.directionReversals >= 6 && Number(frames.maxBurstSpike || 0) < 10.0
              : true;
            if (mildWarnHit) {
              checks.push({
                id: `vis-motion-jitter-${tl.sceneId}`,
                scope: tl.sceneId,
                severity: "warn",
                category: "visual-motion-smoothness",
                message: `Scene '${tl.sceneId}' shows mild motion jitter (jitterRatio=${frames.jitterRatio}, reversals=${frames.directionReversals}).`,
              });
            }
          }
        }
        if (prevLuma !== null) {
          const jump = Math.abs(frames.meanLuma - prevLuma);
          maxAdjLumaJump = Math.max(maxAdjLumaJump, jump);
          if (jump > 80) {
            checks.push({
              id: `vis-luma-jump-${tl.sceneId}`,
              scope: tl.sceneId,
              severity: "warn",
              category: "visual-style-lock",
              message: `Visual brightness jumps ${jump.toFixed(0)} luma units entering '${tl.sceneId}'.`,
            });
          }
        }
        prevLuma = frames.meanLuma;
      }

      let sceneLifeReport = { enforced: false, metrics: null, checks: [], appliedOverrides: [] };
      if (dom) {
        sceneLifeReport = evaluateSceneLifeRules({ scene: sc, dom, frames, storyboard: sb, assetsDir: project ? project.assetsDir : "" });
        for (const lc of sceneLifeReport.checks || []) {
          checks.push(lc);
        }
        for (const ao of sceneLifeReport.appliedOverrides || []) {
          appliedOverrides.push(ao);
        }
        if (sceneLifeReport.metrics) {
          if (minHeroDofObserved === null) minHeroDofObserved = sceneLifeReport.metrics.heroDof;
          else minHeroDofObserved = Math.min(minHeroDofObserved, sceneLifeReport.metrics.heroDof);
          totalInteractionsObserved += Number(sceneLifeReport.metrics.interactionCount || 0);
          maxDepthPlanesObserved = Math.max(maxDepthPlanesObserved, Number(sceneLifeReport.metrics.depthPlaneCount || 0));
        }
      }

      sceneMatrix.push({
        sceneId: tl.sceneId,
        startSec: tl.startSec,
        durationSec: tl.durationSec,
        visualType: tl.visualType,
        emotions: sbRep.emotions || [],
        medianF0Hz: dsp.medianF0Hz,
        halfF0DeltaSt: dsp.halfF0DeltaSt,
        f0SpanSt: dsp.f0SpanSt,
        medianRmsDb: dsp.medianRmsDb,
        cps,
        wpm,
        maxInternalSilenceSec: dsp.maxInternalSilenceSec,
        maxVisualStaticGapSec: sceneMaxVisualStaticGapSec,
        usesWordSync: sceneUsesWordSync,
        asrRecall: asr.checked ? asr.recall : null,
        meanLuma: frames.checked ? frames.meanLuma : null,
        motionDelta: frames.checked ? frames.motionDelta : null,
        compositionDelta: frames.checked ? frames.compositionDelta : null,
        internalDeformVariance: frames.burstChecked ? frames.internalDeformVariance : null,
        narrativeStateTransitions: sceneNarrativeTransitions,
        maxActorTravelPx: sceneMaxActorTravelPx,
        staticLineupCheat: sceneStaticLineupCheat,
        jitterRatio: frames.burstChecked ? frames.jitterRatio : null,
        directionReversals: frames.burstChecked ? frames.directionReversals : null,
        livingActors: sceneLivingActors,
        storyOverlapCount: sbRep.overlapCount || 0,
        ...(sceneLifeReport.metrics ? { lifeMetrics: sceneLifeReport.metrics } : {}),
      });

      prevAudio = dsp;
      prevVoiceMode = tl.voiceMode || "";
      prevVoiceId = tl.voiceId || "";
      prevCps = cps;
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  const avgWpm = totalSpeechSecAll > 0 ? Math.round((totalWordsSpoken / totalSpeechSecAll) * 60) : 0;
  const enforceGlobalWpm = isRealBuild || Boolean(sb.pacing && sb.pacing.enforce);
  if (enforceGlobalWpm && totalSpeechSecAll >= 10 && avgWpm > 0) {
    if (avgWpm < 135 || avgWpm > 170) {
      checks.push({
        id: "pacing-wpm-global",
        scope: "global",
        severity: avgWpm < 115 || avgWpm > 195 ? "fail" : "warn",
        category: "retention-pacing",
        message: `Overall narration pace is ${avgWpm} WPM (YouTube retention target ${RETENTION_PACING_RULES.targetMinWpm}-${RETENTION_PACING_RULES.targetMaxWpm} WPM).`,
      });
    }
  }

  const timelinePacing = auditRetentionPacing(sb, {
    timeline: manifest.timeline,
    assetsDir: project.assetsDir || "",
  });
  for (const tc of timelinePacing.checks) {
    if (tc.id === "pacing-rehook-gap" && !checks.some((c) => c.id === tc.id)) {
      checks.push(tc);
    }
  }

  const scoobyEnforced = Boolean(styleLock && (styleLock.scoobyStandard === true || styleLock.storyStyle === "scooby-cozy"));
  let scoobySummary = null;
  if (isRealBuild && scoobyEnforced) {
    try {
      const scoobyReport = runScoobySniffTest({
        project,
        build: { ...manifest, dir: buildDir, revision: rev },
        revision: rev,
        ffmpegBin,
      });
      scoobySummary = {
        score: scoobyReport.score,
        passed: scoobyReport.passed,
        powerpointChromeScenes: scoobyReport.metrics.powerpointChromeScenes,
        avgShotSec: scoobyReport.metrics.avgShotSec,
        localizedCelMotionPct: scoobyReport.metrics.localizedCelMotionPct,
        foleyEventsPerMin: scoobyReport.metrics.foleyEventsPerMin,
      };
      for (const sc of scoobyReport.checks || []) {
        if (sc.severity !== "pass" && !checks.some((c) => c.id === sc.id)) {
          checks.push({
            id: sc.id,
            scope: "global",
            severity: sc.severity,
            category: sc.category || "scooby-sniff",
            message: sc.message,
          });
        }
      }
    } catch {}
  }

  let subtitleSummary = null;
  if (isRealBuild && sb.captions && sb.captions.burnIn) {
    const subRep = auditSubtitles({
      buildDir,
      storyboard: sb,
      width: manifest.width,
      height: manifest.height,
      format: sb.format,
    });
    subtitleSummary = subRep.metrics || null;
    for (const sc of subRep.checks || []) {
      if (!checks.some((c) => c.id === sc.id)) {
        checks.push(sc);
      }
    }
  }

  const failCount = checks.filter((c) => c.severity === "fail").length;
  const warnCount = checks.filter((c) => c.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - failCount * 16 - warnCount * 6));
  const grade = score >= 90 && failCount === 0 ? "A" : score >= 80 && failCount === 0 ? "B" : score >= 68 ? "C" : score >= 50 ? "D" : "F";
  const passed = failCount === 0 && score >= 80;

  return {
    ok: true,
    projectId: project.id,
    revision: rev,
    mode: "full-build",
    passed,
    score,
    grade,
    failCount,
    warnCount,
    summaryMetrics: {
      maxAdjF0DriftSt: Number(maxAdjF0DriftSt.toFixed(2)),
      maxIntraF0DriftSt: Number(maxIntraF0DriftSt.toFixed(2)),
      maxAdjRmsDriftDb: Number(maxAdjRmsDriftDb.toFixed(2)),
      minAsrRecall: Number(minAsrRecall.toFixed(2)),
      minAsrPrecision: Number(minAsrPrecision.toFixed(2)),
      maxClipRatio: Number(maxClipRatio.toFixed(4)),
      domIssueCount,
      maxJitterRatio: Number(maxJitterRatio.toFixed(3)),
      livingSceneCount,
      styleCohesionPassCount,
      graphCoherenceScore,
      maxAdjLumaJump: Number(maxAdjLumaJump.toFixed(1)),
      avgWpm,
      maxInternalSilenceSec: Number(maxInternalSilenceSecGlobal.toFixed(2)),
      maxVisualStaticGapSec: Number(maxVisualStaticGapSecGlobal.toFixed(2)),
      wordSyncedSceneCount,
      staticLineupCheatCount,
      minCompositionDelta: minCompositionDelta !== null ? Number(minCompositionDelta.toFixed(2)) : null,
      rehookCount: timelinePacing.summary.rehookCount,
      maxRehookGapSec: timelinePacing.summary.maxRehookGapSec,
      ...(minHeroDofObserved !== null ? { minHeroDof: minHeroDofObserved, totalInteractions: totalInteractionsObserved, maxDepthPlanes: maxDepthPlanesObserved } : {}),
      ...(sceneMatrix.some((s) => s.lifeMetrics && Number.isFinite(Number(s.lifeMetrics.movementFluidityScore)))
        ? {
            movementFluidityScore: Math.round(
              sceneMatrix
                .filter((s) => s.lifeMetrics && Number.isFinite(Number(s.lifeMetrics.movementFluidityScore)))
                .reduce((acc, s, _, arr) => acc + Number(s.lifeMetrics.movementFluidityScore) / arr.length, 0)
            ),
          }
        : {}),
      ...(sceneMatrix.some((s) => s.lifeMetrics && Number.isFinite(Number(s.lifeMetrics.craftSoulScore)))
        ? {
            craftSoulScore: Math.round(
              sceneMatrix
                .filter((s) => s.lifeMetrics && Number.isFinite(Number(s.lifeMetrics.craftSoulScore)))
                .reduce((acc, s, _, arr) => acc + Number(s.lifeMetrics.craftSoulScore) / arr.length, 0)
            ),
          }
        : {}),
      ...(subtitleSummary ? { subtitles: subtitleSummary } : {}),
      ...(scoobySummary ? { scoobySniff: scoobySummary } : {}),
    },
    ...(appliedOverrides.length ? { appliedOverrides } : {}),
    checks,
    sceneMatrix,
    ...(sbResult.packaging ? { packaging: sbResult.packaging } : {}),
    auditedAt: new Date().toISOString(),
  };
}

module.exports = {
  extractKeywords,
  auditStoryboard,
  analyzeWavSignals,
  parseSrtFile,
  probeMediaStreams,
  auditTranscriptFidelity,
  scoreVoiceTake,
  computeCadenceSmoothnessMetrics,
  analyzeSceneFrames,
  auditBuild,
};
