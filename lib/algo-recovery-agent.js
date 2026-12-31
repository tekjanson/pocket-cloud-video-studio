"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const DEFAULT_STATE_PATH = path.join(os.homedir(), ".cluster", "data", "video-studio", "algo-recovery.json");

const STATE_CODES = Object.freeze({
  healthy: 0,
  watch: 1,
  recovering: 2,
  spiked: 2,
  escalated: 3,
});

const RECOVERY_TIERS = Object.freeze({
  0: Object.freeze({
    tier: 0,
    name: "normal",
    label: "Normal Cadence",
    cooldownHours: 0,
    guardPatch: Object.freeze({
      minHoursBetweenUploads: 22,
      maxUploadsPerLocalDay: 1,
      maxUploadsPerRolling7d: 7,
      publishWindowStart: "11:00",
      publishWindowEnd: "15:00",
      blockNonPublicUploads: true,
      blockScheduledUploads: true,
    }),
    dailyPatch: Object.freeze({
      schedulePublishing: false,
      longFormEnabled: false,
      autoPostCuriosityComment: false,
      publishChallenger: false,
    }),
    engagePatch: null,
    directives: Object.freeze([]),
  }),
  1: Object.freeze({
    tier: 1,
    name: "cadence_detox",
    label: "Tier 1 · Cadence Detox + Afternoon Peak",
    cooldownHours: 48,
    guardPatch: Object.freeze({
      minHoursBetweenUploads: 36,
      maxUploadsPerLocalDay: 1,
      maxUploadsPerRolling7d: 5,
      publishWindowStart: "13:00",
      publishWindowEnd: "16:00",
      blockNonPublicUploads: true,
      blockScheduledUploads: true,
    }),
    dailyPatch: Object.freeze({
      schedulePublishing: false,
      longFormEnabled: false,
      autoPostCuriosityComment: false,
      publishChallenger: false,
    }),
    engagePatch: Object.freeze({
      enabled: false,
      autoEngageOnBenchmark: false,
      likeInspiringVideos: false,
      allowFallbackTemplates: false,
    }),
    directives: Object.freeze([
      "ALGO RECOVERY TIER 1 (Cadence Detox + Afternoon Peak 13:00-16:00 EST): Channel detected zero-seed / soft-throttle suppression.",
      "Use a 100% fresh species/topic with zero overlap against the last 10 uploads.",
      "Title MUST be 4-6 plain curiosity words (<= 38 chars), ZERO colons, ZERO em-dashes, ZERO clickbait punctuation.",
      "0-1.8s instant visual action hook on Frame 1 (no slow preamble), 30-35s seamless loop, <= 3 hashtags (#Shorts + 2 niche tags).",
    ]),
  }),
  2: Object.freeze({
    tier: 2,
    name: "format_and_hook_pivot",
    label: "Tier 2 · Format & Hook Pivot + Morning Peak",
    cooldownHours: 72,
    guardPatch: Object.freeze({
      minHoursBetweenUploads: 48,
      maxUploadsPerLocalDay: 1,
      maxUploadsPerRolling7d: 3,
      publishWindowStart: "08:00",
      publishWindowEnd: "11:00",
      blockNonPublicUploads: true,
      blockScheduledUploads: true,
    }),
    dailyPatch: Object.freeze({
      schedulePublishing: false,
      longFormEnabled: false,
      autoPostCuriosityComment: false,
      publishChallenger: false,
    }),
    flipShortEngine: true,
    engagePatch: Object.freeze({
      enabled: false,
      autoEngageOnBenchmark: false,
      likeInspiringVideos: false,
      allowFallbackTemplates: false,
    }),
    directives: Object.freeze([
      "ALGO RECOVERY TIER 2 (Format & Hook Pivot + Morning Peak 08:00-11:00 EST): Tier 1 test video was still seed-suppressed.",
      "Pivot duration to a punchy high-loop 22-28s Short (proven 100%+ AVP loop band).",
      "Pivot topic AWAY from dark ocean/deep-sea backdrops to a bright land/insect/predator contrast subject.",
      "Use a minimal 1-sentence human-sounding description with <= 3 hashtags and zero boilerplate.",
    ]),
  }),
  3: Object.freeze({
    tier: 3,
    name: "deep_reset_listicle",
    label: "Tier 3 · Deep 96h Reset + Evening Peak + Listicle",
    cooldownHours: 96,
    guardPatch: Object.freeze({
      minHoursBetweenUploads: 72,
      maxUploadsPerLocalDay: 1,
      maxUploadsPerRolling7d: 2,
      publishWindowStart: "17:00",
      publishWindowEnd: "20:00",
      blockNonPublicUploads: true,
      blockScheduledUploads: true,
    }),
    dailyPatch: Object.freeze({
      schedulePublishing: false,
      longFormEnabled: false,
      autoPostCuriosityComment: false,
      publishChallenger: false,
    }),
    engagePatch: Object.freeze({
      enabled: false,
      autoEngageOnBenchmark: false,
      likeInspiringVideos: false,
      allowFallbackTemplates: false,
    }),
    directives: Object.freeze([
      "ALGO RECOVERY TIER 3 (Deep 96h Reset + Evening Peak 17:00-20:00 EST): Prior 2 recovery tiers remained suppressed.",
      "Switch narrative to rapid-count multi-creature listicle ('3 ...' or 'Count from X to Y' — matches channel's 1,002-view hit).",
      "Keep title ultra-clean <= 36 chars with zero symbols; maximize distinct visual scene changes every 2.0-2.5s.",
    ]),
  }),
  4: Object.freeze({
    tier: 4,
    name: "escalation_pause",
    label: "Tier 4 · 7-Day Protective Pause + Human Review",
    cooldownHours: 168,
    guardPatch: Object.freeze({
      minHoursBetweenUploads: 72,
      maxUploadsPerLocalDay: 1,
      maxUploadsPerRolling7d: 1,
      blockNonPublicUploads: true,
      blockScheduledUploads: true,
    }),
    dailyPatch: Object.freeze({
      schedulePublishing: false,
      longFormEnabled: false,
      autoPostCuriosityComment: false,
      publishChallenger: false,
    }),
    engagePatch: Object.freeze({
      enabled: false,
      autoEngageOnBenchmark: false,
      likeInspiringVideos: false,
      allowFallbackTemplates: false,
    }),
    directives: Object.freeze([
      "ALGO RECOVERY TIER 4 (Escalated Pause): 3 consecutive recovery tiers stayed zero-seeded. Auto-publish paused 7 days for human YouTube Studio check (channel restrictions, advanced features verification, OAuth app trust).",
    ]),
  }),
});

const RETENTION_PIVOT_DIRECTIVES = Object.freeze([
  "RETENTION PIVOT (low AVP detected with normal seed distribution — no spam cooldown applied):",
  "Cut opening preamble completely: deliver the visual payoff + tension hook in the first 1.5s.",
  "Increase distinct visual beat changes to every 2.0-2.8s and trim total runtime toward 26-32s with a seamless loop line.",
]);

function normalizeAccount(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function median(values = []) {
  const nums = values.map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!nums.length) return 0;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, filePath);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function isSuppressedClassification(cls) {
  return cls === "zero_seeded" || cls === "soft_throttled";
}

function classifyVideoPerformance({
  videoId = "",
  title = "",
  publishedAt = "",
  views = 0,
  avp = null,
  baselineMedianViews = 250,
  nowMs = Date.now(),
} = {}) {
  const pubMs = Date.parse(String(publishedAt || ""));
  const ageHours = Number.isFinite(pubMs) ? Number(((nowMs - pubMs) / 3600_000).toFixed(2)) : 0;
  const safeViews = Math.max(0, Number(views) || 0);
  const safeAvp = avp !== null && avp !== undefined && Number.isFinite(Number(avp)) ? Number(avp) : null;
  const base = Math.max(100, Number(baselineMedianViews) || 250);

  let classification = "monitoring";
  if (ageHours < 4) {
    classification = "too_early";
  } else if ((ageHours >= 12 && safeViews <= 10) || (ageHours >= 6 && safeViews <= 2)) {
    classification = "zero_seeded";
  } else if (safeViews >= Math.max(500, base * 1.5)) {
    classification = "breakout";
  } else if (safeViews >= Math.max(150, base * 0.5)) {
    classification = "healthy";
  } else if (
    ageHours >= 18 &&
    safeViews >= 15 &&
    safeViews < Math.max(100, base * 0.35) &&
    safeAvp !== null &&
    safeAvp > 0 &&
    safeAvp < 45
  ) {
    classification = "retention_drop";
  } else if (
    ageHours >= 18 &&
    safeViews > 10 &&
    safeViews < Math.max(40, base * 0.2) &&
    (safeAvp === null || safeAvp <= 0 || safeAvp >= 55)
  ) {
    classification = "soft_throttled";
  } else if (ageHours < 18) {
    classification = "too_early";
  } else {
    classification = "borderline";
  }

  return {
    videoId: String(videoId || ""),
    title: String(title || ""),
    publishedAt: Number.isFinite(pubMs) ? new Date(pubMs).toISOString() : String(publishedAt || ""),
    ageHours,
    views: safeViews,
    avp: safeAvp,
    classification,
    suppressed: isSuppressedClassification(classification),
  };
}

function defaultState() {
  return {
    version: 1,
    state: "healthy",
    tier: 0,
    tierName: "normal",
    accountId: "slopaioftheday",
    interventionAppliedAt: "",
    lastCheckAt: "",
    lastTransition: "initialized",
    baselineMedianViews: 250,
    spikedVideoCount: 0,
    latestVideoId: "",
    latestVideoViews: 0,
    retentionDirectives: [],
    activeDirectives: [],
    actionsApplied: [],
    scoreboard: [],
    recoveryHistory: [],
    checkHistory: [],
  };
}

function createAlgoRecoveryAgent({
  store = null,
  youtube = null,
  channelGuard = null,
  dailyPipeline = null,
  communityEngager = null,
  statePath = DEFAULT_STATE_PATH,
  nowFn = () => Date.now(),
} = {}) {
  function loadState() {
    const raw = readJsonSafe(statePath, null);
    if (!raw || typeof raw !== "object") return defaultState();
    return { ...defaultState(), ...raw };
  }

  function saveState(st) {
    if (Array.isArray(st.recoveryHistory) && st.recoveryHistory.length > 50) {
      st.recoveryHistory = st.recoveryHistory.slice(-50);
    }
    if (Array.isArray(st.checkHistory) && st.checkHistory.length > 100) {
      st.checkHistory = st.checkHistory.slice(-100);
    }
    writeJsonAtomic(statePath, st);
  }

  function collectCandidateVideos(accountId) {
    const want = normalizeAccount(accountId || "slopaioftheday");
    const projects = store && typeof store.listProjects === "function" ? store.listProjects() || [] : [];
    const seen = new Set();
    const out = [];
    for (const p of projects) {
      if (!p || !p.id) continue;
      const full = typeof store.getProject === "function" ? store.getProject(p.id) || p : p;
      const yt = full && full.youtube;
      if (!yt || !yt.videoId) continue;
      const vid = String(yt.videoId).trim();
      if (!vid || seen.has(vid)) continue;
      const acct = normalizeAccount(yt.accountId || "");
      if (want && acct && acct !== want) continue;
      const privacy = String(yt.privacyStatus || "").toLowerCase();
      const rawPub = yt.publishAt || yt.publishedAt || yt.uploadedAt || "";
      const pubMs = Date.parse(String(rawPub || ""));
      if (!Number.isFinite(pubMs)) continue;
      const isLivePublic = privacy === "public" || (privacy === "private" && Boolean(yt.publishAt) && pubMs <= nowFn());
      if (!isLivePublic) continue;
      seen.add(vid);
      out.push({
        videoId: vid,
        projectId: String(full.id || ""),
        title: String(full.title || vid),
        publishedAt: new Date(pubMs).toISOString(),
        privacyStatus: privacy,
        views: Number((yt.stats && yt.stats.views) || yt.views || 0) || 0,
        avp: null,
      });
    }
    out.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    return out;
  }

  function applyTierConfigs(tierDef, { latestUploadMs = 0, nowMs = nowFn(), clearRecoveryCooldown = false } = {}) {
    const actionsApplied = [];

    const existingGuardCfg = channelGuard && typeof channelGuard.getConfig === "function" ? channelGuard.getConfig() : {};
    const existingDailyCfg = dailyPipeline && typeof dailyPipeline.getConfig === "function" ? dailyPipeline.getConfig() : {};

    let nextCooldownIso = "";
    if (tierDef.tier >= 1 && tierDef.cooldownHours > 0) {
      const baseMs = Math.max(latestUploadMs || 0, nowMs);
      const computedMs = (latestUploadMs > 0 ? latestUploadMs : nowMs) + tierDef.cooldownHours * 3600_000;
      const existingGuardMs = Date.parse(String(existingGuardCfg.cooldownUntil || "")) || 0;
      const existingDailyMs = Date.parse(String(existingDailyCfg.cooldownUntil || "")) || 0;
      const finalMs = Math.max(existingGuardMs, existingDailyMs, computedMs > nowMs ? computedMs : baseMs);
      nextCooldownIso = new Date(finalMs).toISOString();
    } else if (clearRecoveryCooldown) {
      nextCooldownIso = "";
    }

    if (channelGuard && typeof channelGuard.updateConfig === "function") {
      const guardPatch = { ...tierDef.guardPatch };
      if (tierDef.tier >= 1 && nextCooldownIso) {
        guardPatch.cooldownUntil = nextCooldownIso;
      } else if (clearRecoveryCooldown) {
        guardPatch.cooldownUntil = "";
      }
      channelGuard.updateConfig(guardPatch);
      actionsApplied.push(`guard:tier-${tierDef.tier}(${guardPatch.publishWindowStart}-${guardPatch.publishWindowEnd},minGap=${guardPatch.minHoursBetweenUploads}h,7dCap=${guardPatch.maxUploadsPerRolling7d}${nextCooldownIso ? `,cooldown=${nextCooldownIso}` : ""})`);
    }

    if (dailyPipeline && typeof dailyPipeline.updateConfig === "function") {
      const dailyPatch = { ...tierDef.dailyPatch };
      if (tierDef.tier >= 1 && nextCooldownIso) {
        dailyPatch.cooldownUntil = nextCooldownIso;
      } else if (clearRecoveryCooldown) {
        dailyPatch.cooldownUntil = "";
      }
      if (tierDef.flipShortEngine) {
        const curEngine = String(existingDailyCfg.shortVisualEngine || "cel-2d");
        dailyPatch.shortVisualEngine = curEngine === "cel-2d" ? "layered-2d" : "cel-2d";
        actionsApplied.push(`daily:flipEngine(${curEngine}->${dailyPatch.shortVisualEngine})`);
      }
      dailyPipeline.updateConfig(dailyPatch);
      actionsApplied.push(`daily:tier-${tierDef.tier}(schedule=false,longForm=false)`);
    }

    if (tierDef.engagePatch && communityEngager && typeof communityEngager.updateConfig === "function") {
      communityEngager.updateConfig({ ...tierDef.engagePatch });
      actionsApplied.push("engage:disabled");
    }

    return { actionsApplied, nextCooldownIso };
  }

  function formatPromptDirectives() {
    const st = loadState();
    const lines = [];
    if (Array.isArray(st.activeDirectives) && st.activeDirectives.length) {
      for (const d of st.activeDirectives) lines.push(`- ${d}`);
    }
    if (Array.isArray(st.retentionDirectives) && st.retentionDirectives.length) {
      for (const d of st.retentionDirectives) lines.push(`- ${d}`);
    }
    if (!lines.length) return "";
    return `## Algorithm Recovery Directives (${st.state} · tier ${st.tier})\n${lines.join("\n")}`;
  }

  async function evaluateAndAdapt({
    accountId = "slopaioftheday",
    dryRun = false,
    applyActions = true,
  } = {}) {
    const nowMs = nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const acct = normalizeAccount(accountId || "slopaioftheday") || "slopaioftheday";
    const st = loadState();
    st.accountId = acct;

    const videos = collectCandidateVideos(acct);
    const videoIds = videos.map((v) => v.videoId);

    // Fetch live view counts from YouTube Data API v3 (works immediately, zero analytics lag)
    let liveStatsMap = {};
    if (videoIds.length && youtube && typeof youtube.fetchVideoStats === "function") {
      try {
        const res = await youtube.fetchVideoStats(videoIds, acct);
        liveStatsMap = res && typeof res === "object" ? res : {};
      } catch {}
    }

    // Fetch optional YouTube Analytics AVP% (may lag 24-48h — gracefully ignore errors/missing rows)
    const avpMap = new Map();
    if (youtube && typeof youtube.fetchChannelAnalytics === "function") {
      try {
        const an = await youtube.fetchChannelAnalytics({ accountId: acct });
        for (const row of Array.isArray(an && an.rows) ? an.rows : []) {
          if (row && row.video) {
            const avpVal = Number(row.averageViewPercentage);
            if (Number.isFinite(avpVal) && avpVal > 0) avpMap.set(String(row.video), avpVal);
          }
        }
      } catch {}
    }

    // Merge live metrics (rely strictly on live API privacyStatus when returned)
    const merged = [];
    for (const v of videos) {
      const live = liveStatsMap[v.videoId] || null;
      if (live && live.privacyStatus && String(live.privacyStatus).toLowerCase() !== "public") {
        continue;
      }
      const views = live && live.views !== undefined ? Number(live.views) || 0 : v.views;
      const avp = avpMap.has(v.videoId) ? avpMap.get(v.videoId) : v.avp;
      merged.push({ ...v, views, avp });
    }
    merged.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));

    // Historical baseline median from public Shorts aged >= 24h with >= 30 views
    const baselineSamples = merged
      .filter((v) => (nowMs - Date.parse(v.publishedAt)) / 3600_000 >= 24 && v.views >= 30)
      .map((v) => v.views);
    const baselineMedianViews = baselineSamples.length ? Math.max(100, Math.round(median(baselineSamples))) : 250;

    const scoreboard = merged.slice(0, 12).map((v) =>
      classifyVideoPerformance({
        videoId: v.videoId,
        title: v.title,
        publishedAt: v.publishedAt,
        views: v.views,
        avp: v.avp,
        baselineMedianViews,
        nowMs,
      })
    );

    const mature = scoreboard.filter((v) => v.ageHours >= 6);
    const latestUploadMs = merged.length ? Date.parse(merged[0].publishedAt) : 0;
    const spikedVideoCount = mature.slice(0, 4).filter((v) => v.suppressed).length;

    let transition = "steady";
    let needsAiIntervention = false;
    let actionsApplied = [];

    const doApply = applyActions && !dryRun;

    if ((st.state === "recovering" || st.state === "escalated") && st.tier >= 1 && st.interventionAppliedAt) {
      const intMs = Date.parse(st.interventionAppliedAt);
      const postVideos = mature.filter((v) => Date.parse(v.publishedAt) > intMs);
      if (postVideos.length === 0) {
        transition = st.state === "escalated" ? "holding_escalated_pause" : "holding_for_test_video";
        needsAiIntervention = false;
      } else {
        const newestPost = postVideos[0];
        if (newestPost.classification === "healthy" || newestPost.classification === "breakout") {
          st.recoveryHistory.push({
            at: nowIso,
            event: "graduated_healthy",
            winningTier: st.tier,
            winningTierName: st.tierName,
            breakoutVideoId: newestPost.videoId,
            breakoutViews: newestPost.views,
          });
          st.state = "healthy";
          st.tier = 0;
          st.tierName = RECOVERY_TIERS[0].name;
          st.interventionAppliedAt = "";
          st.activeDirectives = [];
          st.retentionDirectives = [];
          transition = "graduated_healthy";
          needsAiIntervention = false;
          if (doApply) {
            actionsApplied = applyTierConfigs(RECOVERY_TIERS[0], {
              latestUploadMs,
              nowMs,
              clearRecoveryCooldown: true,
            }).actionsApplied;
          }
        } else if (isSuppressedClassification(newestPost.classification)) {
          if (st.tier < 4) {
            const nextTier = Math.min(4, st.tier + 1);
            const tierDef = RECOVERY_TIERS[nextTier];
            st.recoveryHistory.push({
              at: nowIso,
              event: "escalated_tier",
              fromTier: st.tier,
              toTier: nextTier,
              failedVideoId: newestPost.videoId,
              failedViews: newestPost.views,
              classification: newestPost.classification,
            });
            st.tier = nextTier;
            st.tierName = tierDef.name;
            st.state = nextTier === 4 ? "escalated" : "recovering";
            st.interventionAppliedAt = nowIso;
            st.activeDirectives = [...tierDef.directives];
            transition = nextTier === 4 ? "escalated_pause" : "escalated_tier";
            needsAiIntervention = true;
            if (doApply) {
              actionsApplied = applyTierConfigs(tierDef, { latestUploadMs, nowMs }).actionsApplied;
            }
          } else {
            transition = "holding_escalated_pause";
            needsAiIntervention = false;
          }
        } else if (newestPost.classification === "retention_drop") {
          st.retentionDirectives = [...RETENTION_PIVOT_DIRECTIVES];
          transition = "retention_pivot";
          needsAiIntervention = true;
        } else {
          transition = "holding_for_test_video";
          needsAiIntervention = false;
        }
      }
    } else {
      const latestEarly = scoreboard.length ? scoreboard[0] : null;
      const twoConsecutiveSuppressed = mature.length >= 2 && mature[0].suppressed && mature[1].suppressed;
      const hardZeroPlusStalledLatest =
        mature.length >= 1 &&
        mature[0].classification === "zero_seeded" &&
        ((mature.length >= 2 && mature[1].suppressed) ||
          Boolean(
            latestEarly &&
              latestEarly.classification === "too_early" &&
              latestEarly.ageHours >= 2 &&
              latestEarly.views === 0 &&
              mature.slice(0, 4).filter((v) => v.suppressed).length >= 2
          ));
      const threeOfFourSuppressed = mature.slice(0, 4).filter((v) => v.suppressed).length >= 3;

      if (twoConsecutiveSuppressed || hardZeroPlusStalledLatest || threeOfFourSuppressed) {
        const tierDef = RECOVERY_TIERS[1];
        st.state = "recovering";
        st.tier = 1;
        st.tierName = tierDef.name;
        st.interventionAppliedAt = nowIso;
        st.activeDirectives = [...tierDef.directives];
        st.retentionDirectives = [];
        st.recoveryHistory.push({
          at: nowIso,
          event: "entered_recovery_tier_1",
          triggerVideoIds: mature.slice(0, 2).map((v) => v.videoId),
          reason: twoConsecutiveSuppressed
            ? "two_consecutive_suppressed"
            : hardZeroPlusStalledLatest
              ? "hard_zero_plus_stalled"
              : "three_of_four_suppressed",
        });
        transition = "entered_recovery_tier_1";
        needsAiIntervention = true;
        if (doApply) {
          actionsApplied = applyTierConfigs(tierDef, { latestUploadMs, nowMs }).actionsApplied;
        }
      } else if (mature.length >= 1 && mature[0].suppressed) {
        st.state = "watch";
        st.tier = 0;
        st.tierName = RECOVERY_TIERS[0].name;
        st.activeDirectives = [];
        transition = "watch_single_suppressed";
        needsAiIntervention = false;
        if (doApply) {
          if (communityEngager && typeof communityEngager.updateConfig === "function") {
            communityEngager.updateConfig({
              enabled: false,
              autoEngageOnBenchmark: false,
              likeInspiringVideos: false,
              allowFallbackTemplates: false,
            });
            actionsApplied.push("engage:disabled");
          }
          if (dailyPipeline && typeof dailyPipeline.updateConfig === "function") {
            dailyPipeline.updateConfig({ schedulePublishing: false });
            actionsApplied.push("daily:schedulePublishing=false");
          }
        }
      } else if (mature.length >= 1 && mature[0].classification === "retention_drop") {
        st.state = "healthy";
        st.tier = 0;
        st.tierName = RECOVERY_TIERS[0].name;
        st.retentionDirectives = [...RETENTION_PIVOT_DIRECTIVES];
        transition = "retention_pivot";
        needsAiIntervention = true;
      } else {
        st.state = "healthy";
        st.tier = 0;
        st.tierName = RECOVERY_TIERS[0].name;
        st.activeDirectives = [];
        st.retentionDirectives = [];
        transition = "healthy";
        needsAiIntervention = false;
      }
    }

    st.lastCheckAt = nowIso;
    st.lastTransition = transition;
    st.baselineMedianViews = baselineMedianViews;
    st.spikedVideoCount = spikedVideoCount;
    st.latestVideoId = scoreboard[0] ? scoreboard[0].videoId : "";
    st.latestVideoViews = scoreboard[0] ? scoreboard[0].views : 0;
    st.actionsApplied = actionsApplied;
    st.scoreboard = scoreboard;
    st.checkHistory.push({
      at: nowIso,
      state: st.state,
      tier: st.tier,
      transition,
      spikedVideoCount,
      baselineMedianViews,
      latestVideoId: st.latestVideoId,
      latestVideoViews: st.latestVideoViews,
    });

    if (!dryRun) saveState(st);

    return {
      ok: true,
      dryRun: Boolean(dryRun),
      accountId: acct,
      state: st.state,
      stateCode: STATE_CODES[st.state] !== undefined ? STATE_CODES[st.state] : 0,
      tier: st.tier,
      tierName: st.tierName,
      tierLabel: (RECOVERY_TIERS[st.tier] && RECOVERY_TIERS[st.tier].label) || "Normal Cadence",
      transition,
      needsAiIntervention,
      interventionAppliedAt: st.interventionAppliedAt,
      baselineMedianViews,
      spikedVideoCount,
      latestVideoId: st.latestVideoId,
      latestVideoViews: st.latestVideoViews,
      actionsApplied,
      activeDirectives: [...(st.activeDirectives || []), ...(st.retentionDirectives || [])],
      promptDirectives: formatPromptDirectives(),
      scoreboard,
      recoveryHistory: st.recoveryHistory.slice(-10),
    };
  }

  function resetToHealthy({ reason = "manual_reset", restoreNormalConfigs = true } = {}) {
    const nowMs = nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const st = loadState();
    const prevTier = st.tier;
    st.state = "healthy";
    st.tier = 0;
    st.tierName = RECOVERY_TIERS[0].name;
    st.interventionAppliedAt = "";
    st.activeDirectives = [];
    st.retentionDirectives = [];
    st.lastTransition = `manual_reset:${reason}`;
    st.lastCheckAt = nowIso;
    st.recoveryHistory.push({ at: nowIso, event: "manual_reset", fromTier: prevTier, reason });
    let actionsApplied = [];
    if (restoreNormalConfigs) {
      actionsApplied = applyTierConfigs(RECOVERY_TIERS[0], { nowMs, clearRecoveryCooldown: false }).actionsApplied;
    }
    st.actionsApplied = actionsApplied;
    saveState(st);
    return getStatus();
  }

  function getStatus() {
    const st = loadState();
    return {
      ok: true,
      state: st.state,
      stateCode: STATE_CODES[st.state] !== undefined ? STATE_CODES[st.state] : 0,
      tier: st.tier,
      tierName: st.tierName,
      tierLabel: (RECOVERY_TIERS[st.tier] && RECOVERY_TIERS[st.tier].label) || "Normal Cadence",
      accountId: st.accountId,
      interventionAppliedAt: st.interventionAppliedAt,
      lastCheckAt: st.lastCheckAt,
      lastTransition: st.lastTransition,
      baselineMedianViews: st.baselineMedianViews,
      spikedVideoCount: st.spikedVideoCount,
      latestVideoId: st.latestVideoId,
      latestVideoViews: st.latestVideoViews,
      activeDirectives: [...(st.activeDirectives || []), ...(st.retentionDirectives || [])],
      promptDirectives: formatPromptDirectives(),
      actionsApplied: st.actionsApplied || [],
      scoreboard: st.scoreboard || [],
      recoveryHistory: (st.recoveryHistory || []).slice(-10),
      statePath,
    };
  }

  return {
    evaluateAndAdapt,
    resetToHealthy,
    getStatus,
    formatPromptDirectives,
    statePath,
  };
}

module.exports = {
  DEFAULT_STATE_PATH,
  RECOVERY_TIERS,
  STATE_CODES,
  classifyVideoPerformance,
  createAlgoRecoveryAgent,
};
