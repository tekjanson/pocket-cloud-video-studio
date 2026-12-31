"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

/**
 * Deterministic Degrees-of-Freedom (DoF), Ecosystem & Scoped Rule-Override Engine
 * for Video Studio Living Animation v2.
 */

const DEFAULT_CEL_ROOT = process.env.CEL_STORE_ROOT
  ? path.resolve(process.env.CEL_STORE_ROOT)
  : path.join(os.homedir(), ".cluster", "data", "cel-sheets");

function resolveCelQaPass(celActor, assetsDir = "", celRoot = DEFAULT_CEL_ROOT) {
  if (celActor && typeof celActor.qaPass === "boolean") return celActor.qaPass;
  const sheetId = String((celActor && (celActor.sheetId || celActor.id)) || "").trim();
  if (!sheetId || !/^[a-z0-9-]+$/i.test(sheetId)) return null;
  const candidates = [];
  if (assetsDir) candidates.push(path.join(assetsDir, "cel-sheets", `${sheetId}-cel12-qa.json`));
  if (celRoot) candidates.push(path.join(celRoot, sheetId, `${sheetId}-cel12-qa.json`));
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const qa = JSON.parse(fs.readFileSync(p, "utf8"));
        return Boolean(qa && qa.pass === true);
      }
    } catch {}
  }
  return null;
}

const DEFAULT_LIFE_RULES = Object.freeze({
  enforce: false,
  enforceJointArticulation: true,
  enforcePinLock: true,
  enforceSpatialGrounding: true,
  enforceAllCastFullMotion: false,
  minCastMeshDispPx: 12,
  minCastMovingBones: 4,
  enforceCharacterArcs: false,
  minStoryBeatsPerActor: 2,
  enforcePhysicsFluidity: false,
  minFluidityScore: 75,
  enforceCraftSoul: false,
  minCraftSoulScore: 75,
  minHeroDof: 4,
  minArticulatedParts: 2,
  minLivingActors: 2,
  minEcosystemCount: 1,
  minInteractions: 1,
  minDepthPlanes: 3,
  minInternalDeformVariance: 0.02,
  maxSceneOverrideRatio: 0.4,
  minOverrideReasonLength: 10,
  requireSecondaryFollowThrough: true,
});

const HUMAN_ANATOMY_SPEC = Object.freeze({
  minDof: 6,
  minJoints: 6,
  allowMeshOnly: false,
  requireAllBonesMoving: true,
  isHuman: true,
  requiredJointGroups: ["head", "arm", "leg"],
  minBilateralArms: 2,
  minBilateralLegs: 2,
  description: "Full-body human/person rig: all major joints movable (head, torso, left/right arms+elbows, left/right legs+knees)",
});

const HUMAN_BUST_ANATOMY_SPEC = Object.freeze({
  minDof: 4,
  minJoints: 4,
  allowMeshOnly: false,
  requireAllBonesMoving: true,
  isHuman: true,
  requiredJointGroups: ["head", "arm"],
  minBilateralArms: 2,
  minBilateralLegs: 0,
  description: "Waist-up human rig: head, torso, and both arms independently articulated",
});

const ANATOMY_MIN_DOF = Object.freeze({
  human: HUMAN_ANATOMY_SPEC,
  person: HUMAN_ANATOMY_SPEC,
  biped: HUMAN_ANATOMY_SPEC,
  character: HUMAN_ANATOMY_SPEC,
  humanoid: HUMAN_ANATOMY_SPEC,
  "human-bust": HUMAN_BUST_ANATOMY_SPEC,
  fish: { minDof: 4, minJoints: 0, allowMeshOnly: true, description: "Spine swim wave + pectoral/dorsal fin + eye/tail articulation" },
  cephalopod: { minDof: 5, minJoints: 0, allowMeshOnly: true, description: "Mantle soft pulse + bilateral fin flap + multi-lobe tentacle wave" },
  crustacean: { minDof: 5, minJoints: 3, allowMeshOnly: false, requireAllBonesMoving: true, description: "Carapace + independently articulated claws and legs" },
  colonial: { minDof: 5, minJoints: 0, allowMeshOnly: true, description: "Buoyant bell pulse + trailing fluid tentacles/zooids" },
  bird: { minDof: 4, minJoints: 2, allowMeshOnly: false, requireAllBonesMoving: true, description: "Bilateral flapping wings + head/tail pivot" },
  mammal: { minDof: 4, minJoints: 2, allowMeshOnly: false, requireAllBonesMoving: true, description: "Head/ears/limbs/tail follow-through" },
  creature: { minDof: 4, minJoints: 1, allowMeshOnly: true, description: "Minimum organic multi-part or cellular mesh freedom" },
  prop: { minDof: 2, minJoints: 0, allowMeshOnly: true, description: "Secondary prop sway/pulse/reaction" },
});

const HUMAN_ACTOR_ID_RE = /(?:human|person|tinkerer|host|narrator|sister|brother|man|woman|girl|boy|kid|child|engineer|scientist|character|wizard|detective|doctor|chef|farmer|teacher|student|pilot|worker|builder|founder|creator)/i;
const HUMAN_ANATOMY_NAMES = new Set(["human", "person", "biped", "character", "humanoid", "human-bust"]);

const RULE_EXCEPTION_PRESETS = Object.freeze({
  "ui-diagram": {
    rules: ["vis-cardboard-flat-sprite", "vis-dof-insufficient", "vis-single-actor-loneliness", "vis-no-actor-interaction"],
    relaxed: { minLivingActors: 0, minInteractions: 0, minHeroDof: 0 },
  },
  "title-card": {
    rules: ["vis-single-actor-loneliness", "vis-no-actor-interaction", "vis-dof-insufficient"],
    relaxed: { minLivingActors: 0, minInteractions: 0, minHeroDof: 0 },
  },
  "outro-card": {
    rules: ["vis-single-actor-loneliness", "vis-no-actor-interaction"],
    relaxed: { minLivingActors: 1, minInteractions: 0 },
  },
  "freeze-beat": {
    rules: ["vis-internal-pixel-rigidity", "vis-dof-insufficient"],
    relaxed: { minHeroDof: 1, minInternalDeformVariance: 0 },
  },
  "macro-portrait": {
    rules: ["vis-single-actor-loneliness", "vis-no-actor-interaction"],
    relaxed: { minLivingActors: 1, minInteractions: 0 },
  },
});

function normalizeLifeRules(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    enforce: Boolean(src.enforce),
    enforceJointArticulation:
      src.enforceJointArticulation !== undefined ? Boolean(src.enforceJointArticulation) : DEFAULT_LIFE_RULES.enforceJointArticulation,
    enforcePinLock:
      src.enforcePinLock !== undefined ? Boolean(src.enforcePinLock) : DEFAULT_LIFE_RULES.enforcePinLock,
    enforceSpatialGrounding:
      src.enforceSpatialGrounding !== undefined ? Boolean(src.enforceSpatialGrounding) : DEFAULT_LIFE_RULES.enforceSpatialGrounding,
    enforceAllCastFullMotion:
      src.enforceAllCastFullMotion !== undefined ? Boolean(src.enforceAllCastFullMotion) : DEFAULT_LIFE_RULES.enforceAllCastFullMotion,
    minCastMeshDispPx: Number.isFinite(Number(src.minCastMeshDispPx)) ? Math.max(0, Number(src.minCastMeshDispPx)) : DEFAULT_LIFE_RULES.minCastMeshDispPx,
    minCastMovingBones: Number.isFinite(Number(src.minCastMovingBones)) ? Math.max(0, Math.round(Number(src.minCastMovingBones))) : DEFAULT_LIFE_RULES.minCastMovingBones,
    enforceCharacterArcs:
      src.enforceCharacterArcs !== undefined ? Boolean(src.enforceCharacterArcs) : DEFAULT_LIFE_RULES.enforceCharacterArcs,
    minStoryBeatsPerActor: Number.isFinite(Number(src.minStoryBeatsPerActor))
      ? Math.max(1, Math.round(Number(src.minStoryBeatsPerActor)))
      : DEFAULT_LIFE_RULES.minStoryBeatsPerActor,
    enforcePhysicsFluidity:
      src.enforcePhysicsFluidity !== undefined ? Boolean(src.enforcePhysicsFluidity) : DEFAULT_LIFE_RULES.enforcePhysicsFluidity,
    minFluidityScore: Number.isFinite(Number(src.minFluidityScore))
      ? Math.max(0, Math.min(100, Math.round(Number(src.minFluidityScore))))
      : DEFAULT_LIFE_RULES.minFluidityScore,
    enforceCraftSoul:
      src.enforceCraftSoul !== undefined ? Boolean(src.enforceCraftSoul) : DEFAULT_LIFE_RULES.enforceCraftSoul,
    minCraftSoulScore: Number.isFinite(Number(src.minCraftSoulScore))
      ? Math.max(0, Math.min(100, Math.round(Number(src.minCraftSoulScore))))
      : DEFAULT_LIFE_RULES.minCraftSoulScore,
    minHeroDof: Number.isFinite(Number(src.minHeroDof)) ? Math.max(1, Number(src.minHeroDof)) : DEFAULT_LIFE_RULES.minHeroDof,
    minArticulatedParts: Number.isFinite(Number(src.minArticulatedParts))
      ? Math.max(0, Number(src.minArticulatedParts))
      : DEFAULT_LIFE_RULES.minArticulatedParts,
    minLivingActors: Number.isFinite(Number(src.minLivingActors)) ? Math.max(1, Number(src.minLivingActors)) : DEFAULT_LIFE_RULES.minLivingActors,
    minEcosystemCount: Number.isFinite(Number(src.minEcosystemCount))
      ? Math.max(0, Number(src.minEcosystemCount))
      : DEFAULT_LIFE_RULES.minEcosystemCount,
    minInteractions: Number.isFinite(Number(src.minInteractions)) ? Math.max(0, Number(src.minInteractions)) : DEFAULT_LIFE_RULES.minInteractions,
    minDepthPlanes: Number.isFinite(Number(src.minDepthPlanes)) ? Math.max(1, Number(src.minDepthPlanes)) : DEFAULT_LIFE_RULES.minDepthPlanes,
    minInternalDeformVariance: Number.isFinite(Number(src.minInternalDeformVariance))
      ? Math.max(0, Number(src.minInternalDeformVariance))
      : DEFAULT_LIFE_RULES.minInternalDeformVariance,
    maxSceneOverrideRatio: Number.isFinite(Number(src.maxSceneOverrideRatio))
      ? Math.max(0.05, Math.min(1, Number(src.maxSceneOverrideRatio)))
      : DEFAULT_LIFE_RULES.maxSceneOverrideRatio,
    minOverrideReasonLength: Number.isFinite(Number(src.minOverrideReasonLength))
      ? Math.max(1, Math.round(Number(src.minOverrideReasonLength)))
      : DEFAULT_LIFE_RULES.minOverrideReasonLength,
    requireSecondaryFollowThrough:
      src.requireSecondaryFollowThrough !== undefined ? Boolean(src.requireSecondaryFollowThrough) : DEFAULT_LIFE_RULES.requireSecondaryFollowThrough,
  };
}

function normalizeOverrideEntry(ruleId, raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "boolean" || typeof raw === "number" || typeof raw === "string") {
    return {
      ruleId: String(ruleId || "").trim(),
      value: raw,
      reason: "",
      preset: "",
      scope: "",
    };
  }
  if (typeof raw !== "object") return null;
  return {
    ruleId: String(raw.ruleId || raw.rule || ruleId || "").trim(),
    ...(raw.value !== undefined ? { value: raw.value } : {}),
    reason: String(raw.reason || "").trim(),
    preset: String(raw.preset || "").trim(),
    scope: String(raw.scope || "").trim(),
  };
}

function normalizeRuleOverrides(raw) {
  if (!raw) return [];
  const out = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const n = normalizeOverrideEntry("", item);
      if (n && (n.ruleId || n.preset)) out.push(n);
    }
  } else if (typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      const n = normalizeOverrideEntry(k, v);
      if (n && (n.ruleId || n.preset)) out.push(n);
    }
  }
  return out;
}

function collectScopedOverrides({ storyboard = {}, scene = null } = {}) {
  const globalList = normalizeRuleOverrides(storyboard.ruleOverrides);
  const sceneId = scene && scene.id ? String(scene.id) : "";
  const sceneList = scene ? normalizeRuleOverrides(scene.ruleOverrides) : [];
  const merged = [];
  for (const ov of sceneList) {
    merged.push({ ...ov, scope: ov.scope || sceneId || "scene", source: "scene" });
  }
  for (const ov of globalList) {
    if (!ov.scope || ov.scope === "global" || ov.scope === "*" || (sceneId && ov.scope === sceneId)) {
      merged.push({ ...ov, scope: ov.scope || "global", source: "storyboard" });
    }
  }
  return merged;
}

function resolveRuleOverride({ sceneId = "", ruleId = "", storyboard = {}, scene = null, lifeRules = DEFAULT_LIFE_RULES } = {}) {
  const lr = normalizeLifeRules(lifeRules);
  const entries = collectScopedOverrides({ storyboard, scene });
  for (const ov of entries) {
    const matchesDirect = ov.ruleId === ruleId;
    const presetCfg = ov.preset && RULE_EXCEPTION_PRESETS[ov.preset];
    const matchesPreset = Boolean(presetCfg && presetCfg.rules.includes(ruleId));
    if (matchesDirect || matchesPreset) {
      const validReason = String(ov.reason || "").trim().length >= lr.minOverrideReasonLength;
      return {
        matched: true,
        active: validReason,
        validReason,
        ruleId,
        scope: ov.scope || sceneId || "global",
        source: ov.source,
        preset: ov.preset || "",
        reason: ov.reason || "",
        value: ov.value,
      };
    }
  }
  return { matched: false, active: false, validReason: false, ruleId };
}

function validateStoryboardRuleOverrides(storyboard = {}, lifeRulesInput = null) {
  const sb = storyboard && typeof storyboard === "object" ? storyboard : {};
  const lr = normalizeLifeRules(lifeRulesInput || sb.lifeRules);
  const checks = [];
  const appliedOverrides = [];
  const overriddenSceneIds = new Set();

  const globalOverrides = normalizeRuleOverrides(sb.ruleOverrides);
  for (const ov of globalOverrides) {
    if (ov.reason.length < lr.minOverrideReasonLength) {
      checks.push({
        id: `rule-override-unjustified-${ov.scope || "global"}-${ov.ruleId || ov.preset || "rule"}`,
        scope: ov.scope || "storyboard",
        severity: "fail",
        category: "rule-override",
        message: `Rule override '${ov.ruleId || ov.preset}' on '${ov.scope || "global"}' lacks a justified reason (>= ${lr.minOverrideReasonLength} chars).`,
      });
    } else {
      appliedOverrides.push({ scope: ov.scope || "global", ruleId: ov.ruleId || ov.preset, reason: ov.reason });
      if (ov.scope && ov.scope !== "global" && ov.scope !== "*") {
        overriddenSceneIds.add(ov.scope);
      }
    }
  }

  const scenes = Array.isArray(sb.scenes) ? sb.scenes : [];
  for (const sc of scenes) {
    const sid = String((sc && sc.id) || "scene");
    const sceneOvs = normalizeRuleOverrides(sc && sc.ruleOverrides);
    for (const ov of sceneOvs) {
      if (ov.reason.length < lr.minOverrideReasonLength) {
        checks.push({
          id: `rule-override-unjustified-${sid}-${ov.ruleId || ov.preset || "rule"}`,
          scope: sid,
          severity: "fail",
          category: "rule-override",
          message: `Scene '${sid}' declares override '${ov.ruleId || ov.preset}' without a concrete justification (>= ${lr.minOverrideReasonLength} chars).`,
        });
      } else {
        overriddenSceneIds.add(sid);
        appliedOverrides.push({ scope: sid, ruleId: ov.ruleId || ov.preset, reason: ov.reason });
      }
    }
  }

  const sceneCount = scenes.length;
  const overrideRatio = sceneCount > 0 ? Number((overriddenSceneIds.size / sceneCount).toFixed(3)) : 0;
  if (sceneCount >= 3 && overrideRatio > lr.maxSceneOverrideRatio) {
    checks.push({
      id: "rule-override-excessive",
      scope: "storyboard",
      severity: "fail",
      category: "rule-override",
      message: `Too many scenes override life/animation rules (${overriddenSceneIds.size}/${sceneCount} = ${(overrideRatio * 100).toFixed(0)}% > ${(lr.maxSceneOverrideRatio * 100).toFixed(0)}% cap).`,
    });
  }

  return {
    checks,
    appliedOverrides,
    overriddenSceneIds: Array.from(overriddenSceneIds),
    overrideRatio,
  };
}

function inferActorAnatomy(profile = {}) {
  const p = profile && typeof profile === "object" ? profile : {};
  const explicit = String(p.anatomy || "").trim().toLowerCase();
  if (explicit) return explicit;
  const kind = String(p.kind || "").trim().toLowerCase();
  if (kind === "prop" || kind === "bg-prop") return "prop";
  if (HUMAN_ACTOR_ID_RE.test(String(p.id || ""))) return "human";
  return "creature";
}

function evaluateJointGroupCoverage(movingBoneIds = [], spec = {}) {
  const ids = (Array.isArray(movingBoneIds) ? movingBoneIds : []).map((x) => String(x || "").toLowerCase()).filter(Boolean);
  const missing = [];
  const required = Array.isArray(spec.requiredJointGroups) ? spec.requiredJointGroups : [];

  for (const grp of required) {
    if (grp === "head") {
      if (!ids.some((id) => /head|neck|skull|face/.test(id))) {
        missing.push("head");
      }
    } else if (grp === "arm") {
      const armBones = ids.filter((id) => /arm|hand|shoulder|elbow|forearm|wrist/.test(id));
      const hasLeft = armBones.some((id) => /\bleft\b|^l[-_]|[-_]l$/.test(id));
      const hasRight = armBones.some((id) => /\bright\b|^r[-_]|[-_]r$/.test(id));
      const minArms = Number(spec.minBilateralArms || 0);
      if (armBones.length === 0) {
        missing.push("arms");
      } else if (minArms >= 2 && !(armBones.length >= 2 && ((hasLeft && hasRight) || (!hasLeft && !hasRight)))) {
        missing.push("bilateral arms (left + right)");
      }
    } else if (grp === "leg") {
      const legBones = ids.filter((id) => /leg|thigh|shin|knee|foot|ankle|boot/.test(id));
      const hasLeft = legBones.some((id) => /\bleft\b|^l[-_]|[-_]l$/.test(id));
      const hasRight = legBones.some((id) => /\bright\b|^r[-_]|[-_]r$/.test(id));
      const minLegs = Number(spec.minBilateralLegs || 0);
      if (legBones.length === 0) {
        missing.push("legs");
      } else if (minLegs >= 2 && !(legBones.length >= 2 && ((hasLeft && hasRight) || (!hasLeft && !hasRight)))) {
        missing.push("bilateral legs (left + right)");
      }
    }
  }

  return { ok: missing.length === 0, missing };
}

/**
 * Evaluate Living Animation v2 metrics for a single rendered HTML stage scene.
 */
function evaluateSceneLifeRules({ scene = {}, dom = null, frames = null, storyboard = {}, lifeRules: rawLr = null, assetsDir = "", celRoot = DEFAULT_CEL_ROOT } = {}) {
  const sb = storyboard && typeof storyboard === "object" ? storyboard : {};
  const lr = normalizeLifeRules(rawLr || sb.lifeRules);
  const sceneId = String((scene && scene.id) || "scene");
  const checks = [];
  const appliedOverrides = [];

  const d = dom && typeof dom === "object" ? dom : {};
  const f = frames && typeof frames === "object" ? frames : {};

  const actorProfiles = Array.isArray(d.actorLifeProfiles) ? d.actorLifeProfiles : [];
  const tryOverride = (ruleId) => {
    const ov = resolveRuleOverride({ sceneId, ruleId, storyboard: sb, scene, lifeRules: lr });
    if (ov.active) {
      appliedOverrides.push({ scope: sceneId, ruleId, reason: ov.reason, preset: ov.preset });
      return ov;
    }
    return null;
  };

  // Pre-index QA-verified multi-frame cel actors so they aren't misflagged as 1-frame stiff cutouts
  const preVerifiedCelIds = new Set();
  for (const ca of Array.isArray(d.celActors) ? d.celActors : []) {
    if (!ca || typeof ca !== "object") continue;
    const fc = Number(ca.frameCount || 0);
    const df = Number(
      ca.distinctFramesPlayed !== undefined
        ? ca.distinctFramesPlayed
        : (Array.isArray(ca.distinctFrames) ? ca.distinctFrames.length : 0)
    );
    const fg = Number(ca.footGroundDeltaPx || 0);
    if (fc >= 4 && df >= 3 && fg <= 14 && resolveCelQaPass(ca, assetsDir, celRoot) === true) {
      if (ca.id) preVerifiedCelIds.add(String(ca.id));
      if (ca.sheetId) preVerifiedCelIds.add(String(ca.sheetId));
    }
  }

  // Universal Joint-Articulation Guard: active by default whenever actorLifeProfiles are present
  if (lr.enforceJointArticulation && Array.isArray(d.actorLifeProfiles)) {
    for (const p of actorProfiles) {
      if (!p || typeof p !== "object") continue;
      if (preVerifiedCelIds.has(String(p.id || ""))) continue;
      const anatomy = inferActorAnatomy(p);
      const kind = String(p.kind || "").trim().toLowerCase();
      if (anatomy === "prop" || kind === "prop" || kind === "bg-prop") continue;

      const spec = ANATOMY_MIN_DOF[anatomy] || ANATOMY_MIN_DOF.creature;
      const isHuman = Boolean(spec.isHuman || HUMAN_ANATOMY_NAMES.has(anatomy));
      const boneCount = Number(p.boneCount || 0);
      const movingBoneCount = Number(p.movingBoneCount || 0);
      const meshModes = Array.isArray(p.meshModes) ? p.meshModes : [];
      const uiDiagramOverride =
        !isHuman &&
        resolveRuleOverride({ sceneId, ruleId: "vis-cardboard-flat-sprite", storyboard: sb, scene, lifeRules: lr });
      const skipNonHumanDiagram = Boolean(
        uiDiagramOverride && uiDiagramOverride.active && uiDiagramOverride.preset === "ui-diagram"
      );
      if (skipNonHumanDiagram) {
        appliedOverrides.push({
          scope: sceneId,
          ruleId: "vis-cardboard-flat-sprite",
          reason: uiDiagramOverride.reason,
          preset: uiDiagramOverride.preset,
        });
        continue;
      }

      // 1) Stiff flat cutout / unarticulated moving actor check
      const role = String(p.role || "").trim().toLowerCase();
      const isQuietRole = !isHuman && (role === "listener" || role === "background");
      if (boneCount === 0 && (!spec.allowMeshOnly || meshModes.length === 0)) {
        checks.push({
          id: `vis-unarticulated-actor-${sceneId}-${p.id || "actor"}`,
          scope: sceneId,
          severity: "fail",
          category: "living-animation",
          message: `Scene '${sceneId}' actor '${p.id || "actor"}' (${anatomy}) is an unarticulated stiff cutout (bones=0, meshModes=${meshModes.length}). Use the Standard 2D Pattern: StageKit.createSkinnedActor + RIG_ARCHETYPES (or pin-locked rig-chunk-slicer.py + rig-verify.py) with multi-limb boneTransforms and StageKit.createStoryAgent.`,
        });
      }

      // 2) Minimum moving joints check for jointed anatomies (human, bird, mammal, crustacean)
      // Non-human listeners/background actors may hold legs/body still naturally as long as they are fully rigged & show >=1 subtle reaction.
      if (!spec.allowMeshOnly) {
        if (isQuietRole) {
          if (boneCount < Number(spec.minJoints || 0) || movingBoneCount < 1) {
            checks.push({
              id: `vis-joints-insufficient-${sceneId}-${p.id || "actor"}`,
              scope: sceneId,
              severity: "fail",
              category: "living-animation",
              message: `Scene '${sceneId}' listener actor '${p.id || "actor"}' (${anatomy}) must stay properly rigged (bones=${boneCount}, min=${spec.minJoints}) with at least 1 subtle reaction joint moving (observed ${movingBoneCount}).`,
            });
          }
        } else if (movingBoneCount < Number(spec.minJoints || 0)) {
          checks.push({
            id: `vis-joints-insufficient-${sceneId}-${p.id || "actor"}`,
            scope: sceneId,
            severity: "fail",
            category: "living-animation",
            message: `Scene '${sceneId}' actor '${p.id || "actor"}' (${anatomy}) has only ${movingBoneCount} moving [data-bone] joint(s) (minimum ${spec.minJoints} required).`,
          });
        }
      }

      // 3) Every declared joint on an active/spotlight/human character must actually move (0 frozen joints).
      // Non-human listener/background actors are allowed to plant feet and stay calmly still until their cue.
      if (spec.requireAllBonesMoving && boneCount > 0 && !isQuietRole) {
        const staticBones = Array.isArray(p.staticBoneIds) ? p.staticBoneIds : [];
        if (staticBones.length > 0 || movingBoneCount < boneCount) {
          checks.push({
            id: `vis-frozen-joints-${sceneId}-${p.id || "actor"}`,
            scope: sceneId,
            severity: "fail",
            category: "living-animation",
            message: `Scene '${sceneId}' actor '${p.id || "actor"}' (${anatomy}) has frozen/unanimated joints (moving=${movingBoneCount}/${boneCount}${staticBones.length ? `; frozen: ${staticBones.join(", ")}` : ""}). Every joint must pivot organically.`,
          });
        }
      }

      // 4) Required human joint groups (head, bilateral arms, bilateral legs)
      if (Array.isArray(spec.requiredJointGroups) && spec.requiredJointGroups.length > 0) {
        const hasMovingList = Array.isArray(p.movingBoneIds) && p.movingBoneIds.length > 0;
        if (hasMovingList) {
          const cov = evaluateJointGroupCoverage(p.movingBoneIds, spec);
          if (!cov.ok) {
            checks.push({
              id: `vis-missing-joint-group-${sceneId}-${p.id || "actor"}`,
              scope: sceneId,
              severity: "fail",
              category: "living-animation",
              message: `Scene '${sceneId}' actor '${p.id || "actor"}' (${anatomy}) is missing moving joint group(s): ${cov.missing.join(", ")} (observed moving bones: [${p.movingBoneIds.join(", ")}]).`,
            });
          }
        }
      }
      // 5) Brass-Brad Pin-Lock enforcement: any rig declaring pinLocked=true must have 0 detached pins & <=0.5px drift
      if (lr.enforcePinLock && p.pinLocked) {
        const detachedPinCount = Number(p.detachedPinCount || 0);
        const maxPinDriftPx = Number(p.maxPinDriftPx || 0);
        if (detachedPinCount > 0 || maxPinDriftPx > 0.5) {
          checks.push({
            id: `vis-rig-pin-detached-${sceneId}-${p.id || "actor"}`,
            scope: sceneId,
            severity: "fail",
            category: "living-animation",
            message: `Scene '${sceneId}' pin-locked rig '${p.id || "actor"}' has detached/drifting joint pins (detached=${detachedPinCount}, maxPinDriftPx=${maxPinDriftPx}). Nest child [data-bone] elements inside their parent [data-bone] and keep tx=ty=0 on pinned children.`,
          });
        }
      }
    }
  }

  // 2.5D Spatial Grounding guard: ground-walker actors must stay planted on walkableFloor (unless airborne)
  if (lr.enforceSpatialGrounding && Array.isArray(d.spatialProfiles)) {
    for (const sp of d.spatialProfiles) {
      if (!sp || sp.locomotion !== "ground-walker") continue;
      const errPx = Number(sp.alwaysGroundErrorPx !== undefined ? sp.alwaysGroundErrorPx : sp.footGroundErrorPx || 0);
      if (!sp.airborne && errPx > 14) {
        checks.push({
          id: `vis-actor-floating-${sceneId}-${sp.actorId || "actor"}`,
          scope: sceneId,
          severity: "fail",
          category: "spatial-grounding",
          message: `Scene '${sceneId}' ground-walker '${sp.actorId || "actor"}' is floating ${errPx.toFixed(1)}px off walkableFloor (max 14px). Anchor feet with StageKit.placeOnStage().`,
        });
      }
    }
  }

  // Anti-Metronome / Uncoupled Homeostatic Life guard: prevent two characters from waving in a synced sine duet
  if (d.maxPairwiseActorSync !== null && d.maxPairwiseActorSync !== undefined && Number(d.maxPairwiseActorSync) > 0.85) {
    checks.push({
      id: `vis-metronome-sync-${sceneId}`,
      scope: sceneId,
      severity: Number(d.maxPairwiseActorSync) > 0.94 ? "fail" : "warn",
      category: "choreography",
      message: `Scene '${sceneId}' actors are moving in a time-locked metronome pattern (maxPairwiseActorSync=${d.maxPairwiseActorSync} > 0.85). Use StageKit.createLifeController with distinct seeds and irrational wavelengths per actor.`,
    });
  }

  // All-Cast Full-Motion gate: ensure EVERY cast member animates richly rather than only 1-2 hero actors
  if (lr.enforceAllCastFullMotion && actorProfiles.length > 0) {
    for (const ap of actorProfiles) {
      const mDisp = Number(ap.meshMaxDisplacementPx || 0);
      const mBones = Number(ap.movingBoneCount || 0);
      const isMeshActor = Array.isArray(ap.meshModes) && ap.meshModes.length > 0;
      if ((isMeshActor && mDisp < lr.minCastMeshDispPx) || mBones < lr.minCastMovingBones) {
        if (!tryOverride("vis-underanimated-cast")) {
          checks.push({
            id: `vis-underanimated-cast-${sceneId}-${ap.id || "actor"}`,
            scope: sceneId,
            severity: "fail",
            category: "living-animation",
            message: `Scene '${sceneId}' actor '${ap.id || "actor"}' is under-animated (meshMaxDisp=${mDisp.toFixed(1)}px, min=${lr.minCastMeshDispPx}px; movingBones=${mBones}, min=${lr.minCastMovingBones}). Animate all cast limbs via stepLocomotion/boneTransforms.`,
          });
        }
      }
    }
  }

  // Protagonist Micro-Story gate: EVERY actor (foreground AND background) must have its own goal, beats & target interaction
  if (lr.enforceCharacterArcs) {
    const arcProfiles = Array.isArray(d.storyArcProfiles) ? d.storyArcProfiles : [];
    const arcById = new Map(arcProfiles.map((a) => [String(a.actorId || ""), a]));
    const actorIdsToCheck = new Set([
      ...actorProfiles.map((p) => String(p.id || "")).filter(Boolean),
      ...arcProfiles.map((a) => String(a.actorId || "")).filter(Boolean),
    ]);
    for (const aid of actorIdsToCheck) {
      const arc = arcById.get(aid);
      const beatsCount = arc && Array.isArray(arc.beatsVisited) ? arc.beatsVisited.length : 0;
      const targetsCount = arc && Array.isArray(arc.targetsInteracted) ? arc.targetsInteracted.length : 0;
      const hasGoal = Boolean(arc && String(arc.goal || "").trim());
      if (!hasGoal || beatsCount < lr.minStoryBeatsPerActor || targetsCount < 1) {
        if (!tryOverride("vis-aimless-character")) {
          checks.push({
            id: `vis-aimless-character-${sceneId}-${aid}`,
            scope: sceneId,
            severity: "fail",
            category: "storytelling",
            message: `Scene '${sceneId}' actor '${aid}' has no purposeful micro-story (goal=${hasGoal}, beatsVisited=${beatsCount}, min=${lr.minStoryBeatsPerActor}, targetsInteracted=${targetsCount}). Wire StageKit.createStoryAgent/stepStoryAgent.`,
          });
        }
      }
    }
  }

  // Whole-Body Physics & Movement Fluidity gate (catches rigid cylinder/triangle puppets, skating, unphysical posture)
  if (lr.enforcePhysicsFluidity && d.physicsFluidity && d.physicsFluidity.actorCount > 0) {
    const pf = d.physicsFluidity;
    if (pf.overallScore !== null && pf.overallScore < lr.minFluidityScore) {
      if (!tryOverride("vis-low-fluidity-score")) {
        checks.push({
          id: `vis-low-fluidity-score-${sceneId}`,
          scope: sceneId,
          severity: "fail",
          category: "physics-fluidity",
          message: `Scene '${sceneId}' movementFluidityScore=${pf.overallScore}/100 (minimum ${lr.minFluidityScore}). Connect torso spine flex, velocity pitch, and secondary drag via StageKit.stepWholeBodyPhysics().`,
        });
      }
    }
    for (const iss of Array.isArray(pf.issues) ? pf.issues : []) {
      if (!tryOverride(iss.id)) {
        checks.push({
          id: `${iss.id}-${sceneId}-${iss.actorId || "actor"}`,
          scope: sceneId,
          severity: iss.severity || "warn",
          category: "physics-fluidity",
          message: `Scene '${sceneId}': ${iss.message}`,
        });
      }
    }
  }

  // Outcome-Focused "Soul & Craft" Gate (opt-in via lifeRules.enforceCraftSoul)
  if (lr.enforceCraftSoul && d.craftSoul && typeof d.craftSoul === "object") {
    const cs = d.craftSoul;
    if (Number.isFinite(Number(cs.overallScore)) && Number(cs.overallScore) < lr.minCraftSoulScore) {
      if (!tryOverride("vis-low-craft-soul-score")) {
        checks.push({
          id: `vis-low-craft-soul-score-${sceneId}`,
          scope: sceneId,
          severity: "fail",
          category: "craft-soul",
          message: `Scene '${sceneId}' craftSoulScore=${cs.overallScore}/100 (minimum ${lr.minCraftSoulScore}). Add on-2s cadence, hit-stops, expressive faces, damped overshoot, and close-up cuts.`,
        });
      }
    }
    for (const iss of Array.isArray(cs.issues) ? cs.issues : []) {
      if (!tryOverride(iss.id)) {
        checks.push({
          id: `${iss.id}-${sceneId}`,
          scope: sceneId,
          severity: iss.severity || "warn",
          category: "craft-soul",
          message: `Scene '${sceneId}': ${iss.message}`,
        });
      }
    }
  }

  // First-Class Cel-Sheet QA Rules (schemaVersion 2 multi-frame cel actors)
  const celActors = Array.isArray(d.celActors) ? d.celActors : [];
  const isCelScene = Boolean(
    celActors.length > 0 ||
    (scene && scene.visual && (scene.visual.engine === "cel-slop-12fps" || scene.visual.engine === "cel-series"))
  );
  const effectiveDurSec = Number(d.durationSec !== undefined ? d.durationSec : (scene.durationSec || 0));
  const verifiedCelActors = [];
  if (isCelScene) {
    const checkedSheetIds = new Set();
    for (const ca of celActors) {
      if (!ca || typeof ca !== "object") continue;
      const cid = String(ca.id || ca.sheetId || "cel-actor");
      const sheetId = String(ca.sheetId || cid);
      checkedSheetIds.add(sheetId);
      const qaPass = resolveCelQaPass(ca, assetsDir, celRoot);
      const frameCount = Number(ca.frameCount || 0);
      const distinctFrames = Number(
        ca.distinctFramesPlayed !== undefined
          ? ca.distinctFramesPlayed
          : (Array.isArray(ca.distinctFrames) ? ca.distinctFrames.length : 0)
      );
      const footDelta = Number(ca.footGroundDeltaPx || 0);
      if (effectiveDurSec >= 3 && distinctFrames < 3) {
        if (!tryOverride("vis-cel-frozen-loop")) {
          checks.push({
            id: `vis-cel-frozen-loop-${sceneId}-${cid}`,
            scope: sceneId,
            severity: "fail",
            category: "cel-sheet",
            message: `Scene '${sceneId}' cel actor '${cid}' played only ${distinctFrames} distinct frame(s) in ${effectiveDurSec.toFixed(1)}s (min 3).`,
          });
        }
      }
      if (qaPass !== true) {
        if (!tryOverride("vis-cel-missing-qa")) {
          checks.push({
            id: `vis-cel-missing-qa-${sceneId}-${sheetId}`,
            scope: sceneId,
            severity: "fail",
            category: "cel-sheet",
            message: `Scene '${sceneId}' cel sheet '${sheetId}' lacks a passing *-cel12-qa.json gate.`,
          });
        }
      }
      if (Array.isArray(ca.clipMismatches) && ca.clipMismatches.length > 0) {
        const desc = ca.clipMismatches.map((m) => `${m.requested}->${m.resolved}`).join(", ");
        if (!tryOverride("vis-cel-clip-mismatch")) {
          checks.push({
            id: `vis-cel-clip-mismatch-${sceneId}-${cid}`,
            scope: sceneId,
            severity: "fail",
            category: "cel-sheet",
            message: `Scene '${sceneId}' cel actor '${cid}' requested missing clip(s) and silently fell back (${desc}).`,
          });
        }
      }
      if (frameCount >= 4 && distinctFrames >= 3 && footDelta <= 14 && qaPass === true) {
        verifiedCelActors.push({ ...ca, qaPass: true });
      }
      const cumDistPx = Number(ca.cumDistPx || 0);
      const slideRatio = Number(ca.footSlideRatio);
      if (cumDistPx >= 40 && Number.isFinite(slideRatio) && slideRatio > 0.40 && !tryOverride("vis-cel-foot-sliding")) {
        checks.push({
          id: `vis-cel-foot-sliding-${sceneId}-${cid}`,
          scope: sceneId,
          severity: slideRatio > 0.75 ? "fail" : "warn",
          category: "cel-sheet",
          message: `Scene '${sceneId}' cel actor '${cid}' has foot-slide mismatch (footSlideRatio=${slideRatio.toFixed(2)}, cumDist=${cumDistPx.toFixed(0)}px). Use StageKit.stepDistanceLockedCelActor.`,
        });
      }
      const contactErr = Number(ca.contactErrorPx);
      if (Number.isFinite(contactErr) && ca.contactErrorPx !== null && ca.contactErrorPx !== undefined && contactErr > 36 && !tryOverride("vis-cel-contact-miss")) {
        checks.push({
          id: `vis-cel-contact-miss-${sceneId}-${cid}`,
          scope: sceneId,
          severity: "warn",
          category: "cel-sheet",
          message: `Scene '${sceneId}' cel actor '${cid}' interaction contact missed target by ${contactErr.toFixed(1)}px (target <= 36px). Use StageKit.solveCelContact.`,
        });
      }
    }
    const refCelIds = Array.isArray(scene && scene.visual && scene.visual.celActors)
      ? scene.visual.celActors
      : [];
    for (const refId of refCelIds) {
      const sid = String(refId || "").trim();
      if (!sid || checkedSheetIds.has(sid)) continue;
      checkedSheetIds.add(sid);
      const qaPass = resolveCelQaPass({ sheetId: sid }, assetsDir, celRoot);
      if (qaPass !== true && !tryOverride("vis-cel-missing-qa")) {
        checks.push({
          id: `vis-cel-missing-qa-${sceneId}-${sid}`,
          scope: sceneId,
          severity: "fail",
          category: "cel-sheet",
          message: `Scene '${sceneId}' references cel sheet '${sid}' without a passing *-cel12-qa.json gate.`,
        });
      }
    }
  }
  const allCelMultiFrame = celActors.length > 0 && celActors.every((ca) => Number(ca.frameCount || 0) >= 4);
  const celSatisfiesLiving = verifiedCelActors.length > 0 && allCelMultiFrame;

  if (!lr.enforce) {
    return { enforced: checks.length > 0, jointGuardEnforced: lr.enforceJointArticulation, checks, metrics: null, appliedOverrides };
  }

  const actorCount = Number(d.actorCount || 0);
  const ecosystemCount = Number(d.ecosystemCount || 0);
  const livingEntityCount = Number.isFinite(Number(d.livingEntityCount))
    ? Number(d.livingEntityCount)
    : actorCount + ecosystemCount;
  const interactionCount = Number(d.interactionCount || 0);
  const depthPlanes = Array.isArray(d.depthPlanes) ? d.depthPlanes : [];
  const activeMeshCount = Number(d.activeMeshCount || 0);
  const trueBoneCount = Number(d.trueArticulatedBoneCount || 0);
  const maxMeshDispPx = Number(d.maxMeshDisplacementPx || 0);
  const maxDofObserved = actorProfiles.reduce((m, p) => Math.max(m, Number(p.effectiveDof || 0)), 0);
  const followThroughCount = actorProfiles.filter((p) => p.hasFollowThrough).length;

  // 1. Cardboard flat sprite rule: foreground actors/artwork MUST NOT rely solely on whole-box CSS slides
  const hasRealArticulationOrMesh =
    trueBoneCount >= lr.minArticulatedParts || (activeMeshCount >= 1 && maxMeshDispPx >= 2.0) || celSatisfiesLiving;
  if ((actorCount > 0 || livingEntityCount > 0) && !hasRealArticulationOrMesh) {
    if (!tryOverride("vis-cardboard-flat-sprite")) {
      checks.push({
        id: `vis-cardboard-flat-sprite-${sceneId}`,
        scope: sceneId,
        severity: "fail",
        category: "living-animation",
        message: `Scene '${sceneId}' renders flat cutout actors without articulated [data-bone] hierarchy (bones=${trueBoneCount}) or active LivingMesh cellular deformation (meshes=${activeMeshCount}, maxDisp=${maxMeshDispPx}px).`,
      });
    }
  }

  // 2. Per-actor & hero Degrees-of-Freedom (DoF) check (prefer spotlight speaker first!)
  const heroProfile =
    actorProfiles.find((p) => String(p.role || "").toLowerCase() === "spotlight") ||
    actorProfiles.find((p) => p.kind === "hero") ||
    actorProfiles[0] ||
    null;
  const heroAnatomy = heroProfile ? inferActorAnatomy(heroProfile) : "creature";
  const anatomySpec = ANATOMY_MIN_DOF[heroAnatomy] || ANATOMY_MIN_DOF.creature;
  const requiredHeroDof = Math.max(lr.minHeroDof, anatomySpec.minDof);
  const heroDof = heroProfile ? Number(heroProfile.effectiveDof || 0) : maxDofObserved;

  if (!celSatisfiesLiving && actorCount > 0 && heroDof < requiredHeroDof) {
    const ov = tryOverride("vis-dof-insufficient");
    const minWithOv = ov && Number.isFinite(Number(ov.value)) ? Number(ov.value) : null;
    if (!ov || (minWithOv !== null && heroDof < minWithOv)) {
      checks.push({
        id: `vis-dof-insufficient-${sceneId}`,
        scope: sceneId,
        severity: "fail",
        category: "living-animation",
        message: `Scene '${sceneId}' hero actor '${heroProfile ? heroProfile.id : "hero"}' (${heroAnatomy}) has only ${heroDof} independent DoF (minimum ${minWithOv !== null ? minWithOv : requiredHeroDof} required for anatomical life).`,
      });
    }
  }
  if (!celSatisfiesLiving && heroProfile && !anatomySpec.allowMeshOnly && heroProfile.movingBoneCount < anatomySpec.minJoints) {
    if (!tryOverride("vis-dof-insufficient")) {
      checks.push({
        id: `vis-dof-insufficient-${sceneId}`,
        scope: sceneId,
        severity: "fail",
        category: "living-animation",
        message: `Scene '${sceneId}' anatomy '${heroAnatomy}' requires at least ${anatomySpec.minJoints} articulated [data-bone] joints (observed ${heroProfile.movingBoneCount}).`,
      });
    }
  }

  // 3. Internal pixel / cellular deform variance check
  const hasInternalDeform =
    (activeMeshCount >= 1 && maxMeshDispPx >= 2.0) || trueBoneCount >= lr.minArticulatedParts || celSatisfiesLiving;
  const frameVarianceOk =
    celSatisfiesLiving ||
    !f.burstChecked ||
    (Number(f.internalDeformVariance || 0) >= lr.minInternalDeformVariance && Number(f.burstMeanDiff || 0) >= 0.12);
  if ((actorCount > 0 || livingEntityCount > 0) && (!hasInternalDeform || (activeMeshCount > 0 && !frameVarianceOk))) {
    if (!tryOverride("vis-internal-pixel-rigidity")) {
      checks.push({
        id: `vis-internal-pixel-rigidity-${sceneId}`,
        scope: sceneId,
        severity: "fail",
        category: "living-animation",
        message: `Scene '${sceneId}' lacks internal pixel/mesh deformation (meshes=${activeMeshCount}, maxDisp=${maxMeshDispPx}px, bones=${trueBoneCount}, internalDeformVariance=${f.internalDeformVariance ?? "n/a"}).`,
      });
    }
  }

  // 4. Multi-actor ecosystem rule
  if (livingEntityCount < lr.minLivingActors || ecosystemCount < lr.minEcosystemCount) {
    const ov = tryOverride("vis-single-actor-loneliness");
    const minEntitiesOv = ov && Number.isFinite(Number(ov.value)) ? Number(ov.value) : null;
    if (!ov || (minEntitiesOv !== null && livingEntityCount < minEntitiesOv)) {
      checks.push({
        id: `vis-single-actor-loneliness-${sceneId}`,
        scope: sceneId,
        severity: "fail",
        category: "ecosystem",
        message: `Scene '${sceneId}' feels empty: living entities=${livingEntityCount} (min ${lr.minLivingActors}), ecosystem companions=${ecosystemCount} (min ${lr.minEcosystemCount}). Add active co-inhabitants or justify an override.`,
      });
    }
  }

  // 5. Actor-to-actor interaction rule
  if (livingEntityCount >= 2 && interactionCount < lr.minInteractions) {
    if (!tryOverride("vis-no-actor-interaction")) {
      checks.push({
        id: `vis-no-actor-interaction-${sceneId}`,
        scope: sceneId,
        severity: "fail",
        category: "ecosystem",
        message: `Scene '${sceneId}' has ${livingEntityCount} living entities but ${interactionCount} tracked StageKit interactions (min ${lr.minInteractions}). Wire stepInteraction(a, b, ...) for mutual reaction.`,
      });
    }
  }

  // 6. Depth plane separation rule
  if (depthPlanes.length < lr.minDepthPlanes) {
    if (!tryOverride("vis-depth-layer-flat")) {
      checks.push({
        id: `vis-depth-layer-flat-${sceneId}`,
        scope: sceneId,
        severity: "fail",
        category: "composition",
        message: `Scene '${sceneId}' populates only ${depthPlanes.length} depth plane(s) [${depthPlanes.join(", ") || "none"}] (minimum ${lr.minDepthPlanes}, e.g. bg/mid/fg).`,
      });
    }
  }

  // 7. Secondary follow-through lag on articulated rigs
  if (lr.requireSecondaryFollowThrough && trueBoneCount >= 2 && followThroughCount === 0 && activeMeshCount === 0) {
    if (!tryOverride("vis-secondary-followthrough")) {
      checks.push({
        id: `vis-secondary-followthrough-${sceneId}`,
        scope: sceneId,
        severity: "warn",
        category: "living-animation",
        message: `Scene '${sceneId}' articulated rig lacks secondary follow-through lag (phaseDelayRad / overlapping impulse).`,
      });
    }
  }

  // 8. Anti-unison waving guard: catch multi-actor scenes moving on the exact same clock/phase with negligible travel
  if (actorProfiles.length >= 3 && d.unisonSyncScore !== null && d.unisonSyncScore !== undefined && Number(d.unisonSyncScore) >= 0.85) {
    const isSevere = Number(d.unisonSyncScore) >= 0.95 && lr.rejectUnisonWaving !== false;
    if (!tryOverride("vis-unison-waving")) {
      checks.push({
        id: `vis-unison-waving-${sceneId}`,
        scope: sceneId,
        severity: isSevere ? "fail" : "warn",
        category: "choreography",
        message: `Scene '${sceneId}' actors are waving in synchronized unison (unisonSyncScore=${d.unisonSyncScore}). Give each creature independent phaseSeed, speed, acting turns, and travel paths.`,
      });
    }
  }

  // 9. True parallax depth-plane separation check
  if (Number(d.parallaxLayerCount || 0) > 0 && Number(d.parallaxSpread || 0) < 0.25) {
    if (!tryOverride("vis-flat-camera-plane")) {
      checks.push({
        id: `vis-flat-camera-plane-${sceneId}`,
        scope: sceneId,
        severity: "warn",
        category: "composition",
        message: `Scene '${sceneId}' parallax layers share nearly the same camera speed (parallaxSpread=${d.parallaxSpread}, target >= 0.25). Separate bg-far/mid/fg/fg-frame rates.`,
      });
    }
  }

  return {
    enforced: true,
    checks,
    appliedOverrides,
    metrics: {
      actorCount,
      ecosystemCount,
      livingEntityCount,
      interactionCount,
      depthPlaneCount: depthPlanes.length,
      depthPlanes,
      trueArticulatedBoneCount: trueBoneCount,
      activeMeshCount,
      maxMeshDisplacementPx: maxMeshDispPx,
      heroDof,
      maxDofObserved,
      internalDeformVariance: f.burstChecked ? Number(f.internalDeformVariance || 0) : null,
      celActorCount: celActors.length,
      verifiedCelActorCount: verifiedCelActors.length,
      movementFluidityScore: d.physicsFluidity && d.physicsFluidity.overallScore !== undefined ? d.physicsFluidity.overallScore : null,
      craftSoulScore: d.craftSoul && d.craftSoul.overallScore !== undefined ? d.craftSoul.overallScore : null,
    },
  };
}

module.exports = {
  DEFAULT_LIFE_RULES,
  ANATOMY_MIN_DOF,
  RULE_EXCEPTION_PRESETS,
  inferActorAnatomy,
  evaluateJointGroupCoverage,
  normalizeLifeRules,
  normalizeRuleOverrides,
  resolveRuleOverride,
  validateStoryboardRuleOverrides,
  evaluateSceneLifeRules,
};
