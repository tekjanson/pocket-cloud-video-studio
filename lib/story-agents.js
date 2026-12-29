"use strict";

/**
 * Universal Protagonist Micro-Story Engine — Story Templates & Arc Validation.
 * Ensures EVERY entity in a scene (foreground AND background) acts as the protagonist of its own
 * visible goal-driven arc with purposeful intent beats and live target/prop interactions.
 */

const STORY_TEMPLATES = Object.freeze({
  "forager-stash": Object.freeze({
    id: "forager-stash",
    archetypeRole: "forager",
    defaultGoal: "Retrieve and stash food safely before danger arrives",
    defaultMotivation: "Survival & resource hoarding",
    beatIntents: Object.freeze(["spot-resource", "approach-target", "gather-carry", "evade-stash", "guard-return"]),
  }),
  "pollinator-graze": Object.freeze({
    id: "pollinator-graze",
    archetypeRole: "pollinator",
    defaultGoal: "Locate blossom, feed on nectar, and dodge airborne predators",
    defaultMotivation: "Feeding & self-preservation",
    beatIntents: Object.freeze(["descend-target", "sip-nectar", "evade-predator", "regroup-return"]),
  }),
  "apex-stalker": Object.freeze({
    id: "apex-stalker",
    archetypeRole: "stalker",
    defaultGoal: "Track prey movement from a vantage point and intercept on an opening",
    defaultMotivation: "Hunting opportunity",
    beatIntents: Object.freeze(["scan-track", "lock-prey", "intercept-dive", "abort-flare", "return-perch"]),
  }),
  "defensive-standoff": Object.freeze({
    id: "defensive-standoff",
    archetypeRole: "defender",
    defaultGoal: "Patrol forage trail, detect ambush threat, and repel predator",
    defaultMotivation: "Territory & survival defense",
    beatIntents: Object.freeze(["patrol-trail", "detect-predator", "pivot-defend", "hold-ground", "resume-patrol"]),
  }),
  "ambush-predator": Object.freeze({
    id: "ambush-predator",
    archetypeRole: "ambusher",
    defaultGoal: "Stalk passing prey, lunge to capture, and retreat when countered",
    defaultMotivation: "Predation & pain avoidance",
    beatIntents: Object.freeze(["stalk-prey", "coil-lunge", "recoil-countered", "retreat-cover", "regroup"]),
  }),
});

function getStoryTemplate(id) {
  return STORY_TEMPLATES[String(id || "").trim()] || null;
}

function validateCharacterArcs(arcs, options = {}) {
  const list = Array.isArray(arcs) ? arcs : [];
  const minBeats = Number.isFinite(Number(options.minBeats)) ? Math.max(1, Math.round(Number(options.minBeats))) : 2;
  const issues = [];
  let validCount = 0;

  for (const arc of list) {
    if (!arc || typeof arc !== "object") {
      issues.push({ actorId: "unknown", code: "invalid-arc", message: "Character arc entry must be an object." });
      continue;
    }
    const actorId = String(arc.actorId || "").trim();
    const goal = String(arc.goal || "").trim();
    const motivation = String(arc.motivation || "").trim();
    const beats = Array.isArray(arc.beats) ? arc.beats : [];
    const distinctIntents = new Set();
    const targets = new Set();

    for (const b of beats) {
      if (!b || typeof b !== "object") continue;
      if (String(b.intent || "").trim()) distinctIntents.add(String(b.intent).trim());
      if (String(b.targetId || "").trim()) targets.add(String(b.targetId).trim());
      if (String(b.gazeTargetId || "").trim()) targets.add(String(b.gazeTargetId).trim());
    }

    const startLen = issues.length;
    if (!actorId) issues.push({ actorId: "unknown", code: "missing-actor-id", message: "Arc missing actorId." });
    if (!goal) issues.push({ actorId: actorId || "unknown", code: "missing-goal", message: `Actor '${actorId}' lacks a protagonist goal.` });
    if (!motivation) issues.push({ actorId: actorId || "unknown", code: "missing-motivation", message: `Actor '${actorId}' lacks motivation.` });
    if (distinctIntents.size < minBeats) {
      issues.push({
        actorId: actorId || "unknown",
        code: "insufficient-beats",
        message: `Actor '${actorId}' has ${distinctIntents.size} distinct intent beat(s) (minimum ${minBeats}).`,
      });
    }
    if (targets.size === 0) {
      issues.push({
        actorId: actorId || "unknown",
        code: "missing-target",
        message: `Actor '${actorId}' has no targetId/gazeTargetId interaction with any prop or actor.`,
      });
    }
    if (issues.length === startLen) validCount++;
  }

  return { ok: issues.length === 0, issues, validCount, total: list.length };
}

module.exports = {
  STORY_TEMPLATES,
  getStoryTemplate,
  validateCharacterArcs,
};
