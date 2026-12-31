"use strict";

/**
 * Universal 2D Creature Articulation Blueprints, Sheet Prompt Generator & Rig Manifest Validator.
 * Data-driven multi-part Z-ordered anatomy blueprints allow ANY creature family
 * (quadruped, hexapod, hopper, raptor, butterfly, biped, crustacean, serpent)
 * to be generated on a standardized 2x2 chroma sheet, auto-sliced into overlapping
 * rounded-socket sub-meshes, and driven with 2-bone IK + ground foot-planting + spring chains.
 */

const ANATOMY_BLUEPRINTS = Object.freeze({
  quadruped: Object.freeze({
    id: "quadruped",
    label: "Quadruped (4-legged mammal/reptile)",
    medium: "ground",
    sheetGrid: Object.freeze([2, 2]),
    defaultGait: "quadruped-bound",
    defaultLocomotion: "ground-quadruped",
    defaultTemperament: "wired",
    anatomy: "mammal",
    slots: Object.freeze([
      Object.freeze({ id: "torso", quadrant: "TL", kind: "torso", label: "torso and head only (NO legs, NO tail)", targetLenToTorsoW: 1.0 }),
      Object.freeze({ id: "tail", quadrant: "TR", kind: "spring-tail", label: "bushy/articulated tail only (rounded base cap)", targetLenToTorsoW: 0.72 }),
      Object.freeze({ id: "front-leg", quadrant: "BL", kind: "ik-leg", label: "one side-view front leg (shoulder, elbow, forearm, paw, rounded shoulder cap at top)", targetLenToTorsoW: 0.42 }),
      Object.freeze({ id: "hind-leg", quadrant: "BR", kind: "ik-leg", label: "one side-view hind leg (thigh, knee, shin, paw, rounded hip cap at top)", targetLenToTorsoW: 0.46 }),
    ]),
    torsoBones: Object.freeze([
      { id: "mid-spine", parentId: null, head: [0.46, 0.54], tail: [0.56, 0.52], minRotDeg: -34, maxRotDeg: 34, comfortRange: [-8, 8], blendRadius: 0.22, dragGain: 0.008, depthIndex: 0 },
      { id: "chest", parentId: "mid-spine", head: [0.56, 0.52], tail: [0.68, 0.48], minRotDeg: -36, maxRotDeg: 36, comfortRange: [-10, 10], blendRadius: 0.20, dragGain: 0.010, depthIndex: 1 },
      { id: "neck", parentId: "chest", head: [0.66, 0.46], tail: [0.74, 0.40], minRotDeg: -34, maxRotDeg: 34, comfortRange: [-10, 10], blendRadius: 0.16, dragGain: 0.012, depthIndex: 2 },
      { id: "head", parentId: "neck", head: [0.74, 0.40], tail: [0.90, 0.34], minRotDeg: -38, maxRotDeg: 38, comfortRange: [-12, 12], blendRadius: 0.18, dragGain: 0.014, depthIndex: 3 },
      { id: "ear", parentId: "head", head: [0.74, 0.24], tail: [0.72, 0.08], minRotDeg: -32, maxRotDeg: 32, comfortRange: [-10, 10], blendRadius: 0.14, dragGain: 0.022, depthIndex: 4 },
      { id: "lumbar", parentId: "mid-spine", head: [0.46, 0.54], tail: [0.30, 0.56], minRotDeg: -36, maxRotDeg: 36, comfortRange: [-10, 10], blendRadius: 0.22, dragGain: 0.010, depthIndex: 1 },
      { id: "pelvis", parentId: "lumbar", head: [0.30, 0.56], tail: [0.16, 0.60], minRotDeg: -38, maxRotDeg: 38, comfortRange: [-10, 10], blendRadius: 0.22, dragGain: 0.012, depthIndex: 2 },
    ]),
    sockets: Object.freeze({
      "front-shoulder": Object.freeze({ boneId: "chest", uv: Object.freeze([0.62, 0.66]) }),
      "hind-hip": Object.freeze({ boneId: "pelvis", uv: Object.freeze([0.24, 0.66]) }),
      "tail-root": Object.freeze({ boneId: "pelvis", uv: Object.freeze([0.14, 0.54]) }),
    }),
    eyes: Object.freeze([
      Object.freeze({ id: "eye-r", u: 0.80, v: 0.35, rx: 0.028, ry: 0.036, lidColor: "#7e3d1e" }),
    ]),
    layers: Object.freeze([
      { id: "far-hind-leg", part: "hind-leg", socket: "hind-hip", zOrder: -20, depthTint: 0.78, scaleMult: 0.96, socketOffset: [-0.02, -0.02], kind: "ik-leg", bendDir: 1, phaseOffset: 0.50, mirrorFar: false },
      { id: "far-front-leg", part: "front-leg", socket: "front-shoulder", zOrder: -15, depthTint: 0.80, scaleMult: 0.96, socketOffset: [0.02, -0.02], kind: "ik-leg", bendDir: 1, phaseOffset: 0.64, mirrorFar: false },
      { id: "torso", part: "torso", socket: null, zOrder: 0, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "torso", bendDir: 1, phaseOffset: 0, mirrorFar: false },
      { id: "tail", part: "tail", socket: "tail-root", zOrder: 5, depthTint: 0.96, scaleMult: 1.0, socketOffset: [0.0, 0.0], kind: "spring-tail", bendDir: 1, phaseOffset: 0.0, mirrorFar: false },
      { id: "near-hind-leg", part: "hind-leg", socket: "hind-hip", zOrder: 15, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0.0, 0.0], kind: "ik-leg", bendDir: 1, phaseOffset: 0.0, mirrorFar: false },
      { id: "near-front-leg", part: "front-leg", socket: "front-shoulder", zOrder: 20, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0.0, 0.0], kind: "ik-leg", bendDir: 1, phaseOffset: 0.14, mirrorFar: false },
    ]),
  }),

  hexapod: Object.freeze({
    id: "hexapod",
    label: "Hexapod (6-legged insect/beetle/ant)",
    medium: "ground",
    sheetGrid: Object.freeze([2, 2]),
    defaultGait: "hexapod-tripod",
    defaultLocomotion: "ground-hexapod",
    defaultTemperament: "wired",
    anatomy: "crustacean",
    slots: Object.freeze([
      Object.freeze({ id: "torso", quadrant: "TL", kind: "torso", label: "armored head, thorax, abdomen and antennae only (NO legs)", targetLenToTorsoW: 1.0 }),
      Object.freeze({ id: "leg-front", quadrant: "TR", kind: "ik-leg", label: "one articulated insect front leg (femur, knee, tibia, tarsus, rounded joint cap at top)", targetLenToTorsoW: 0.36 }),
      Object.freeze({ id: "leg-mid", quadrant: "BL", kind: "ik-leg", label: "one articulated insect middle leg (femur, knee, tibia, tarsus, rounded joint cap at top)", targetLenToTorsoW: 0.40 }),
      Object.freeze({ id: "leg-hind", quadrant: "BR", kind: "ik-leg", label: "one articulated insect hind leg (thick femur, knee, tibia, tarsus, rounded joint cap at top)", targetLenToTorsoW: 0.46 }),
    ]),
    torsoBones: Object.freeze([
      { id: "thorax", parentId: null, head: [0.58, 0.50], tail: [0.48, 0.50], minRotDeg: -24, maxRotDeg: 24, comfortRange: [-6, 6], blendRadius: 0.20, dragGain: 0.008, depthIndex: 0 },
      { id: "head", parentId: "thorax", head: [0.64, 0.48], tail: [0.78, 0.48], minRotDeg: -30, maxRotDeg: 30, comfortRange: [-10, 10], blendRadius: 0.16, dragGain: 0.012, depthIndex: 1 },
      { id: "antenna-l", parentId: "head", head: [0.78, 0.40], tail: [0.96, 0.20], minRotDeg: -36, maxRotDeg: 36, comfortRange: [-16, 16], blendRadius: 0.13, dragGain: 0.032, depthIndex: 2 },
      { id: "antenna-r", parentId: "head", head: [0.80, 0.48], tail: [0.96, 0.52], minRotDeg: -34, maxRotDeg: 34, comfortRange: [-14, 14], blendRadius: 0.13, dragGain: 0.030, depthIndex: 2 },
      { id: "mesothorax", parentId: "thorax", head: [0.48, 0.50], tail: [0.36, 0.52], minRotDeg: -28, maxRotDeg: 28, comfortRange: [-7, 7], blendRadius: 0.20, dragGain: 0.011, depthIndex: 1 },
      { id: "abdomen", parentId: "mesothorax", head: [0.36, 0.52], tail: [0.12, 0.56], minRotDeg: -38, maxRotDeg: 38, comfortRange: [-9, 9], blendRadius: 0.22, dragGain: 0.016, depthIndex: 2 },
    ]),
    sockets: Object.freeze({
      "socket-front": Object.freeze({ boneId: "thorax", uv: Object.freeze([0.62, 0.66]) }),
      "socket-mid": Object.freeze({ boneId: "mesothorax", uv: Object.freeze([0.48, 0.68]) }),
      "socket-hind": Object.freeze({ boneId: "abdomen", uv: Object.freeze([0.32, 0.68]) }),
    }),
    eyes: Object.freeze([
      Object.freeze({ id: "eye-r", u: 0.72, v: 0.45, rx: 0.025, ry: 0.032, lidColor: "#3b1c0e" }),
    ]),
    layers: Object.freeze([
      { id: "far-leg-hind", part: "leg-hind", socket: "socket-hind", zOrder: -20, depthTint: 0.75, scaleMult: 0.96, socketOffset: [-0.02, -0.04], kind: "ik-leg", bendDir: -1, phaseOffset: 0.50, tripodGroup: "B" },
      { id: "far-leg-mid", part: "leg-mid", socket: "socket-mid", zOrder: -15, depthTint: 0.76, scaleMult: 0.96, socketOffset: [0.00, -0.04], kind: "ik-leg", bendDir: 1, phaseOffset: 0.00, tripodGroup: "A" },
      { id: "far-leg-front", part: "leg-front", socket: "socket-front", zOrder: -10, depthTint: 0.77, scaleMult: 0.96, socketOffset: [0.02, -0.04], kind: "ik-leg", bendDir: 1, phaseOffset: 0.50, tripodGroup: "B" },
      { id: "torso", part: "torso", socket: null, zOrder: 0, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "torso", bendDir: 1, phaseOffset: 0 },
      { id: "near-leg-hind", part: "leg-hind", socket: "socket-hind", zOrder: 10, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0.0, 0.0], kind: "ik-leg", bendDir: -1, phaseOffset: 0.00, tripodGroup: "A" },
      { id: "near-leg-mid", part: "leg-mid", socket: "socket-mid", zOrder: 15, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0.0, 0.0], kind: "ik-leg", bendDir: 1, phaseOffset: 0.50, tripodGroup: "B" },
      { id: "near-leg-front", part: "leg-front", socket: "socket-front", zOrder: 20, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0.0, 0.0], kind: "ik-leg", bendDir: 1, phaseOffset: 0.00, tripodGroup: "A" },
    ]),
  }),

  hopper: Object.freeze({
    id: "hopper",
    label: "Amphibian Hopper (toad/frog/cricket)",
    medium: "ground",
    sheetGrid: Object.freeze([2, 2]),
    defaultGait: "hopper-spring",
    defaultLocomotion: "hopper-leaper",
    defaultTemperament: "heavy",
    anatomy: "creature",
    slots: Object.freeze([
      Object.freeze({ id: "torso", quadrant: "TL", kind: "torso", label: "plump toad/frog body, head and throat sac only (NO legs, NO arms)", targetLenToTorsoW: 1.0 }),
      Object.freeze({ id: "hind-leg", quadrant: "TR", kind: "ik-leg", label: "one folded muscular hind leg (thigh, knee, calf, webbed foot, rounded hip cap)", targetLenToTorsoW: 0.62 }),
      Object.freeze({ id: "front-arm", quadrant: "BL", kind: "ik-leg", label: "one short sturdy front leg (upper arm, elbow, webbed hand, rounded shoulder cap)", targetLenToTorsoW: 0.42 }),
      Object.freeze({ id: "tongue", quadrant: "BR", kind: "spring-tail", label: "one curled pink amphibian tongue with rounded base (or optional vocal prop)", targetLenToTorsoW: 0.34 }),
    ]),
    torsoBones: Object.freeze([
      { id: "mid-back", parentId: null, head: [0.46, 0.52], tail: [0.56, 0.48], minRotDeg: -34, maxRotDeg: 34, comfortRange: [-6, 6], blendRadius: 0.24, dragGain: 0.008, depthIndex: 0 },
      { id: "chest", parentId: "mid-back", head: [0.56, 0.48], tail: [0.68, 0.44], minRotDeg: -36, maxRotDeg: 36, comfortRange: [-7, 7], blendRadius: 0.22, dragGain: 0.010, depthIndex: 1 },
      { id: "throat-sac", parentId: "chest", head: [0.64, 0.58], tail: [0.78, 0.72], minRotDeg: -28, maxRotDeg: 28, comfortRange: [-8, 10], blendRadius: 0.18, dragGain: 0.022, depthIndex: 2 },
      { id: "head-jaw", parentId: "chest", head: [0.58, 0.38], tail: [0.88, 0.30], minRotDeg: -34, maxRotDeg: 34, comfortRange: [-8, 8], blendRadius: 0.20, dragGain: 0.014, depthIndex: 2 },
      { id: "pelvis", parentId: "mid-back", head: [0.46, 0.52], tail: [0.24, 0.64], minRotDeg: -36, maxRotDeg: 36, comfortRange: [-8, 8], blendRadius: 0.24, dragGain: 0.012, depthIndex: 1 },
    ]),
    sockets: Object.freeze({
      "hind-hip": Object.freeze({ boneId: "pelvis", uv: Object.freeze([0.26, 0.66]) }),
      "front-shoulder": Object.freeze({ boneId: "chest", uv: Object.freeze([0.64, 0.68]) }),
      "mouth-root": Object.freeze({ boneId: "head-jaw", uv: Object.freeze([0.84, 0.44]) }),
    }),
    eyes: Object.freeze([
      Object.freeze({ id: "eye-r", u: 0.74, v: 0.24, rx: 0.048, ry: 0.056, lidColor: "#6e4e2e" }),
    ]),
    layers: Object.freeze([
      { id: "far-front-arm", part: "front-arm", socket: "front-shoulder", zOrder: -20, depthTint: 0.78, scaleMult: 0.94, socketOffset: [0.04, -0.02], kind: "ik-leg", bendDir: -1, phaseOffset: 0.04 },
      { id: "far-hind-leg", part: "hind-leg", socket: "hind-hip", zOrder: -15, depthTint: 0.76, scaleMult: 0.94, socketOffset: [-0.03, -0.02], kind: "ik-leg", bendDir: 1, phaseOffset: 0.02 },
      { id: "torso", part: "torso", socket: null, zOrder: 0, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "torso", bendDir: 1, phaseOffset: 0 },
      { id: "tongue", part: "tongue", socket: "mouth-root", zOrder: 5, depthTint: 1.0, scaleMult: 0.85, socketOffset: [0, 0], kind: "spring-tail", bendDir: 1, phaseOffset: 0, hiddenByDefault: true },
      { id: "near-hind-leg", part: "hind-leg", socket: "hind-hip", zOrder: 15, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "ik-leg", bendDir: 1, phaseOffset: 0.0 },
      { id: "near-front-arm", part: "front-arm", socket: "front-shoulder", zOrder: 20, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "ik-leg", bendDir: -1, phaseOffset: 0.0 },
    ]),
  }),

  raptor: Object.freeze({
    id: "raptor",
    label: "Raptor / Bird (owl/hawk/crow)",
    medium: "air",
    sheetGrid: Object.freeze([2, 2]),
    defaultGait: "flier-glider",
    defaultLocomotion: "flier-glider",
    defaultTemperament: "stalker",
    anatomy: "bird",
    slots: Object.freeze([
      Object.freeze({ id: "torso", quadrant: "TL", kind: "torso", label: "bird torso and head only (NO wings, NO tail fan, NO legs)", targetLenToTorsoW: 1.0 }),
      Object.freeze({ id: "wing", quadrant: "TR", kind: "fk-wing", label: "one fully outstretched bird wing seen from front/side (rounded shoulder cap at inner base, splayed primary feathers at tip)", targetLenToTorsoW: 1.35 }),
      Object.freeze({ id: "tail-fan", quadrant: "BL", kind: "spring-tail", label: "one fanned bird tail feathers cluster (rounded base cap at top)", targetLenToTorsoW: 0.62 }),
      Object.freeze({ id: "leg-talon", quadrant: "BR", kind: "ik-leg", label: "one feathered bird leg and gripping talon foot (rounded hip cap at top)", targetLenToTorsoW: 0.44 }),
    ]),
    torsoBones: Object.freeze([
      { id: "mid-chest", parentId: null, head: [0.50, 0.54], tail: [0.50, 0.44], minRotDeg: -34, maxRotDeg: 34, comfortRange: [-6, 6], blendRadius: 0.24, dragGain: 0.008, depthIndex: 0 },
      { id: "upper-shoulders", parentId: "mid-chest", head: [0.50, 0.44], tail: [0.51, 0.34], minRotDeg: -36, maxRotDeg: 36, comfortRange: [-8, 8], blendRadius: 0.22, dragGain: 0.010, depthIndex: 1 },
      { id: "neck", parentId: "upper-shoulders", head: [0.51, 0.34], tail: [0.52, 0.26], minRotDeg: -42, maxRotDeg: 42, comfortRange: [-12, 12], blendRadius: 0.16, dragGain: 0.012, depthIndex: 2 },
      { id: "head", parentId: "neck", head: [0.52, 0.26], tail: [0.55, 0.14], minRotDeg: -45, maxRotDeg: 45, comfortRange: [-14, 14], blendRadius: 0.19, dragGain: 0.014, depthIndex: 3 },
      { id: "lower-belly", parentId: "mid-chest", head: [0.50, 0.54], tail: [0.48, 0.68], minRotDeg: -34, maxRotDeg: 34, comfortRange: [-8, 8], blendRadius: 0.24, dragGain: 0.012, depthIndex: 1 },
      { id: "pelvis", parentId: "lower-belly", head: [0.48, 0.68], tail: [0.46, 0.82], minRotDeg: -36, maxRotDeg: 36, comfortRange: [-8, 8], blendRadius: 0.22, dragGain: 0.014, depthIndex: 2 },
    ]),
    sockets: Object.freeze({
      "wing-root": Object.freeze({ boneId: "upper-shoulders", uv: Object.freeze([0.48, 0.48]) }),
      "tail-root": Object.freeze({ boneId: "pelvis", uv: Object.freeze([0.36, 0.78]) }),
      "talon-hip": Object.freeze({ boneId: "pelvis", uv: Object.freeze([0.52, 0.80]) }),
    }),
    eyes: Object.freeze([
      Object.freeze({ id: "eye-l", u: 0.48, v: 0.28, rx: 0.032, ry: 0.036, lidColor: "#614228" }),
      Object.freeze({ id: "eye-r", u: 0.59, v: 0.28, rx: 0.032, ry: 0.036, lidColor: "#614228" }),
    ]),
    layers: Object.freeze([
      { id: "far-wing", part: "wing", socket: "wing-root", zOrder: -20, depthTint: 0.80, scaleMult: 0.94, socketOffset: [0.06, -0.02], kind: "fk-wing", bendDir: -1, phaseOffset: 0.05, flipLocalX: true },
      { id: "tail-fan", part: "tail-fan", socket: "tail-root", zOrder: -12, behindTorso: true, depthTint: 0.94, scaleMult: 1.0, socketOffset: [0, 0], kind: "spring-tail", bendDir: 1, phaseOffset: 0.0 },
      { id: "far-talon", part: "leg-talon", socket: "talon-hip", zOrder: -6, depthTint: 0.82, scaleMult: 0.94, socketOffset: [-0.04, 0], kind: "ik-leg", bendDir: -1, phaseOffset: 0.5 },
      { id: "torso", part: "torso", socket: null, zOrder: 0, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "torso", bendDir: 1, phaseOffset: 0 },
      { id: "near-talon", part: "leg-talon", socket: "talon-hip", zOrder: 10, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0.03, 0], kind: "ik-leg", bendDir: -1, phaseOffset: 0.0 },
      { id: "near-wing", part: "wing", socket: "wing-root", zOrder: 20, depthTint: 1.0, scaleMult: 1.0, socketOffset: [-0.02, 0.0], kind: "fk-wing", bendDir: 1, phaseOffset: 0.0 },
    ]),
  }),

  butterfly: Object.freeze({
    id: "butterfly",
    label: "Butterfly / Moth (4-wing insect)",
    medium: "air",
    sheetGrid: Object.freeze([2, 2]),
    defaultGait: "flutter-wing",
    defaultLocomotion: "flutter-wing",
    defaultTemperament: "calm",
    anatomy: "bird",
    slots: Object.freeze([
      Object.freeze({ id: "torso", quadrant: "TL", kind: "torso", label: "slender butterfly/moth body, head and curled antennae only (NO wings)", targetLenToTorsoW: 1.0 }),
      Object.freeze({ id: "forewing", quadrant: "TR", kind: "fk-wing", label: "one patterned butterfly forewing (rounded wing root at inner left edge)", targetLenToTorsoW: 1.85 }),
      Object.freeze({ id: "hindwing", quadrant: "BL", kind: "fk-wing", label: "one patterned swallowtail hindwing with tail lobe (rounded wing root at inner left edge)", targetLenToTorsoW: 1.55 }),
    ]),
    torsoBones: Object.freeze([
      { id: "thorax", parentId: null, head: [0.50, 0.44], tail: [0.42, 0.56], minRotDeg: -30, maxRotDeg: 30, comfortRange: [-6, 6], blendRadius: 0.24, dragGain: 0.008, depthIndex: 0 },
      { id: "head", parentId: "thorax", head: [0.54, 0.36], tail: [0.64, 0.16], minRotDeg: -32, maxRotDeg: 32, comfortRange: [-10, 10], blendRadius: 0.18, dragGain: 0.018, depthIndex: 1 },
      { id: "abdomen-1", parentId: "thorax", head: [0.42, 0.56], tail: [0.30, 0.68], minRotDeg: -36, maxRotDeg: 36, comfortRange: [-10, 10], blendRadius: 0.22, dragGain: 0.020, depthIndex: 1 },
      { id: "abdomen-2", parentId: "abdomen-1", head: [0.30, 0.68], tail: [0.18, 0.80], minRotDeg: -40, maxRotDeg: 40, comfortRange: [-12, 12], blendRadius: 0.22, dragGain: 0.028, depthIndex: 2 },
    ]),
    sockets: Object.freeze({
      "forewing-root": Object.freeze({ boneId: "thorax", uv: Object.freeze([0.52, 0.44]) }),
      "hindwing-root": Object.freeze({ boneId: "thorax", uv: Object.freeze([0.48, 0.56]) }),
    }),
    eyes: Object.freeze([
      Object.freeze({ id: "eye-r", u: 0.58, v: 0.34, rx: 0.022, ry: 0.024, lidColor: "#4b2e1b" }),
    ]),
    layers: Object.freeze([
      { id: "far-hindwing", part: "hindwing", socket: "hindwing-root", zOrder: -20, depthTint: 0.78, scaleMult: 0.90, socketOffset: [-0.04, -0.02], kind: "fk-wing", bendDir: -1, phaseOffset: 0.14, flipLocalX: true },
      { id: "far-forewing", part: "forewing", socket: "forewing-root", zOrder: -15, depthTint: 0.80, scaleMult: 0.92, socketOffset: [-0.04, -0.02], kind: "fk-wing", bendDir: -1, phaseOffset: 0.08, flipLocalX: true },
      { id: "torso", part: "torso", socket: null, zOrder: 0, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "torso", bendDir: 1, phaseOffset: 0 },
      { id: "near-hindwing", part: "hindwing", socket: "hindwing-root", zOrder: 15, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "fk-wing", bendDir: 1, phaseOffset: 0.06 },
      { id: "near-forewing", part: "forewing", socket: "forewing-root", zOrder: 20, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "fk-wing", bendDir: 1, phaseOffset: 0.0 },
    ]),
  }),

  biped: Object.freeze({
    id: "biped",
    label: "Biped (2-legged creature/character)",
    medium: "ground",
    sheetGrid: Object.freeze([2, 2]),
    defaultGait: "biped-walk",
    defaultLocomotion: "ground-walker",
    defaultTemperament: "calm",
    anatomy: "biped",
    slots: Object.freeze([
      Object.freeze({ id: "torso", quadrant: "TL", kind: "torso", label: "torso and head only (NO arms, NO legs)", targetLenToTorsoW: 1.0 }),
      Object.freeze({ id: "arm", quadrant: "TR", kind: "ik-leg", label: "one articulated arm (shoulder cap, upper arm, elbow, forearm, hand)", targetLenToTorsoW: 0.62 }),
      Object.freeze({ id: "leg", quadrant: "BL", kind: "ik-leg", label: "one articulated leg (hip cap, thigh, knee, shin, foot)", targetLenToTorsoW: 0.85 }),
      Object.freeze({ id: "tail", quadrant: "BR", kind: "spring-tail", label: "optional tail or cloak accessory (rounded root cap)", targetLenToTorsoW: 0.55 }),
    ]),
    torsoBones: Object.freeze([
      { id: "pelvis", parentId: null, head: [0.50, 0.72], tail: [0.50, 0.52], minRotDeg: -16, maxRotDeg: 16, comfortRange: [-4, 4], blendRadius: 0.22, dragGain: 0.008, depthIndex: 0 },
      { id: "chest", parentId: "pelvis", head: [0.50, 0.56], tail: [0.50, 0.34], minRotDeg: -20, maxRotDeg: 20, comfortRange: [-6, 6], blendRadius: 0.20, dragGain: 0.010, depthIndex: 1 },
      { id: "head", parentId: "chest", head: [0.50, 0.34], tail: [0.50, 0.14], minRotDeg: -28, maxRotDeg: 28, comfortRange: [-10, 10], blendRadius: 0.18, dragGain: 0.012, depthIndex: 2 },
    ]),
    sockets: Object.freeze({
      "shoulder": Object.freeze({ boneId: "chest", uv: Object.freeze([0.52, 0.40]) }),
      "hip": Object.freeze({ boneId: "pelvis", uv: Object.freeze([0.50, 0.78]) }),
      "tail-root": Object.freeze({ boneId: "pelvis", uv: Object.freeze([0.36, 0.76]) }),
    }),
    eyes: Object.freeze([]),
    layers: Object.freeze([
      { id: "far-arm", part: "arm", socket: "shoulder", zOrder: -20, depthTint: 0.80, scaleMult: 0.96, socketOffset: [0.02, -0.02], kind: "ik-leg", bendDir: -1, phaseOffset: 0.0 },
      { id: "far-leg", part: "leg", socket: "hip", zOrder: -15, depthTint: 0.78, scaleMult: 0.96, socketOffset: [-0.02, 0.0], kind: "ik-leg", bendDir: 1, phaseOffset: 0.5 },
      { id: "tail", part: "tail", socket: "tail-root", zOrder: -5, depthTint: 0.94, scaleMult: 1.0, socketOffset: [0, 0], kind: "spring-tail", bendDir: 1, phaseOffset: 0.0 },
      { id: "torso", part: "torso", socket: null, zOrder: 0, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "torso", bendDir: 1, phaseOffset: 0 },
      { id: "near-leg", part: "leg", socket: "hip", zOrder: 15, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0.02, 0.0], kind: "ik-leg", bendDir: 1, phaseOffset: 0.0 },
      { id: "near-arm", part: "arm", socket: "shoulder", zOrder: 20, depthTint: 1.0, scaleMult: 1.0, socketOffset: [-0.02, 0.0], kind: "ik-leg", bendDir: -1, phaseOffset: 0.5 },
    ]),
  }),

  crustacean: Object.freeze({
    id: "crustacean",
    label: "Crustacean (crab/lobster/shrimp)",
    medium: "ground",
    sheetGrid: Object.freeze([2, 2]),
    defaultGait: "hexapod-tripod",
    defaultLocomotion: "ground-walker",
    defaultTemperament: "heavy",
    anatomy: "crustacean",
    slots: Object.freeze([
      Object.freeze({ id: "torso", quadrant: "TL", kind: "torso", label: "carapace shell and eyes only (NO claws, NO walking legs)", targetLenToTorsoW: 1.0 }),
      Object.freeze({ id: "claw-arm", quadrant: "TR", kind: "ik-leg", label: "one heavy articulated claw arm (rounded shoulder cap, elbow, big pincer)", targetLenToTorsoW: 0.65 }),
      Object.freeze({ id: "leg-front", quadrant: "BL", kind: "ik-leg", label: "one segmented armored walking leg (rounded joint cap, knee, pointed tip)", targetLenToTorsoW: 0.44 }),
      Object.freeze({ id: "leg-hind", quadrant: "BR", kind: "ik-leg", label: "one rear segmented walking leg (rounded joint cap, knee, pointed tip)", targetLenToTorsoW: 0.42 }),
    ]),
    torsoBones: Object.freeze([
      { id: "carapace", parentId: null, head: [0.50, 0.50], tail: [0.50, 0.68], minRotDeg: -14, maxRotDeg: 14, comfortRange: [-4, 4], blendRadius: 0.24, dragGain: 0.008, depthIndex: 0 },
      { id: "head", parentId: "carapace", head: [0.56, 0.42], tail: [0.76, 0.36], minRotDeg: -18, maxRotDeg: 18, comfortRange: [-6, 6], blendRadius: 0.18, dragGain: 0.012, depthIndex: 1 },
    ]),
    sockets: Object.freeze({
      "claw-root": Object.freeze({ boneId: "carapace", uv: Object.freeze([0.66, 0.58]) }),
      "socket-front": Object.freeze({ boneId: "carapace", uv: Object.freeze([0.56, 0.72]) }),
      "socket-mid": Object.freeze({ boneId: "carapace", uv: Object.freeze([0.40, 0.74]) }),
      "socket-hind": Object.freeze({ boneId: "carapace", uv: Object.freeze([0.26, 0.72]) }),
    }),
    eyes: Object.freeze([]),
    layers: Object.freeze([
      { id: "far-leg-hind", part: "leg-hind", socket: "socket-hind", zOrder: -22, depthTint: 0.76, scaleMult: 0.94, socketOffset: [-0.02, -0.02], kind: "ik-leg", bendDir: -1, phaseOffset: 0.50 },
      { id: "far-leg-mid", part: "leg-front", socket: "socket-mid", zOrder: -18, depthTint: 0.78, scaleMult: 0.94, socketOffset: [0, -0.02], kind: "ik-leg", bendDir: 1, phaseOffset: 0.0 },
      { id: "far-claw", part: "claw-arm", socket: "claw-root", zOrder: -10, depthTint: 0.80, scaleMult: 0.94, socketOffset: [0.02, -0.04], kind: "ik-leg", bendDir: -1, phaseOffset: 0.25 },
      { id: "torso", part: "torso", socket: null, zOrder: 0, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "torso", bendDir: 1, phaseOffset: 0 },
      { id: "near-leg-hind", part: "leg-hind", socket: "socket-hind", zOrder: 10, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "ik-leg", bendDir: -1, phaseOffset: 0.0 },
      { id: "near-leg-front", part: "leg-front", socket: "socket-front", zOrder: 15, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "ik-leg", bendDir: 1, phaseOffset: 0.50 },
      { id: "near-claw", part: "claw-arm", socket: "claw-root", zOrder: 20, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "ik-leg", bendDir: -1, phaseOffset: 0.0 },
    ]),
  }),

  serpent: Object.freeze({
    id: "serpent",
    label: "Serpent / Eel / Worm (multi-segment spine)",
    medium: "water",
    sheetGrid: Object.freeze([1, 1]),
    defaultGait: "serpent-slither",
    defaultLocomotion: "slither-serpent",
    defaultTemperament: "stalker",
    anatomy: "creature",
    slots: Object.freeze([
      Object.freeze({ id: "torso", quadrant: "FULL", kind: "torso", label: "full unbroken side-view serpent/eel body from head to tail tip", targetLenToTorsoW: 1.0 }),
    ]),
    torsoBones: Object.freeze([
      { id: "seg-0", parentId: null, head: [0.48, 0.52], tail: [0.34, 0.52], minRotDeg: -20, maxRotDeg: 20, comfortRange: [-6, 6], blendRadius: 0.20, dragGain: 0.010, depthIndex: 0 },
      { id: "head-fangs", parentId: "seg-0", head: [0.60, 0.50], tail: [0.84, 0.44], minRotDeg: -28, maxRotDeg: 28, comfortRange: [-8, 8], blendRadius: 0.16, dragGain: 0.016, depthIndex: 1 },
      { id: "seg-1", parentId: "seg-0", head: [0.34, 0.52], tail: [0.22, 0.54], minRotDeg: -24, maxRotDeg: 24, comfortRange: [-9, 9], blendRadius: 0.18, dragGain: 0.018, depthIndex: 1 },
      { id: "seg-2", parentId: "seg-1", head: [0.22, 0.54], tail: [0.12, 0.58], minRotDeg: -26, maxRotDeg: 26, comfortRange: [-11, 11], blendRadius: 0.16, dragGain: 0.024, depthIndex: 2 },
      { id: "seg-3", parentId: "seg-2", head: [0.12, 0.58], tail: [0.04, 0.62], minRotDeg: -30, maxRotDeg: 30, comfortRange: [-13, 13], blendRadius: 0.14, dragGain: 0.032, depthIndex: 3 },
    ]),
    sockets: Object.freeze({}),
    eyes: Object.freeze([]),
    layers: Object.freeze([
      { id: "torso", part: "torso", socket: null, zOrder: 0, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "torso", bendDir: 1, phaseOffset: 0 },
    ]),
  }),

  hero_humanoid_25d: Object.freeze({
    id: "hero_humanoid_25d",
    label: "2.5D Game Hero (humanoid + spring scarf + hand-weapon socket)",
    medium: "ground",
    sheetGrid: Object.freeze([2, 2]),
    defaultGait: "biped-walk",
    defaultLocomotion: "ground-walker",
    defaultTemperament: "focused",
    anatomy: "biped",
    slots: Object.freeze([
      Object.freeze({ id: "torso", quadrant: "TL", kind: "torso", label: "head and torso coat/jacket ONLY (facing RIGHT 3/4 view, NO arms, NO legs, NO scarf, NO weapon)", targetLenToTorsoW: 1.0 }),
      Object.freeze({ id: "arm", quadrant: "TR", kind: "ik-leg", label: "one articulated arm sleeve and gloved hand pointing slightly down-right (smooth rounded shoulder cap at top-left, gripping hand at bottom-right tip, NO weapon)", targetLenToTorsoW: 0.68 }),
      Object.freeze({ id: "leg", quadrant: "BL", kind: "ik-leg", label: "one articulated trouser leg and lace-up boot standing side-view facing RIGHT (smooth rounded hip cap at top, flat boot sole at bottom)", targetLenToTorsoW: 0.90 }),
      Object.freeze({ id: "scarf", quadrant: "BR", kind: "spring-tail", label: "one flowing scarf or coat tail ribbon trailing horizontally RIGHT (smooth rounded root cap on left)", targetLenToTorsoW: 0.85 }),
    ]),
    torsoBones: Object.freeze([
      { id: "pelvis", parentId: null, head: [0.50, 0.78], tail: [0.50, 0.56], minRotDeg: -16, maxRotDeg: 16, comfortRange: [-4, 4], blendRadius: 0.22, dragGain: 0.008, depthIndex: 0 },
      { id: "chest", parentId: "pelvis", head: [0.50, 0.58], tail: [0.50, 0.36], minRotDeg: -22, maxRotDeg: 22, comfortRange: [-6, 6], blendRadius: 0.20, dragGain: 0.010, depthIndex: 1 },
      { id: "head", parentId: "chest", head: [0.50, 0.36], tail: [0.52, 0.14], minRotDeg: -26, maxRotDeg: 26, comfortRange: [-10, 10], blendRadius: 0.18, dragGain: 0.012, depthIndex: 2 },
    ]),
    sockets: Object.freeze({
      "shoulder-far": Object.freeze({ boneId: "chest", uv: Object.freeze([0.58, 0.44]) }),
      "shoulder-near": Object.freeze({ boneId: "chest", uv: Object.freeze([0.44, 0.45]) }),
      "hip-far": Object.freeze({ boneId: "pelvis", uv: Object.freeze([0.56, 0.80]) }),
      "hip-near": Object.freeze({ boneId: "pelvis", uv: Object.freeze([0.44, 0.80]) }),
      "scarf-root": Object.freeze({ boneId: "chest", uv: Object.freeze([0.46, 0.36]) }),
      "hand-weapon": Object.freeze({ boneId: "chest", uv: Object.freeze([0.66, 0.62]) }),
    }),
    eyes: Object.freeze([
      Object.freeze({ id: "eye-r", u: 0.58, v: 0.23, rx: 0.032, ry: 0.022, lidColor: "#3a2e28" }),
    ]),
    layers: Object.freeze([
      { id: "far-arm", part: "arm", socket: "shoulder-far", zOrder: -20, depthTint: 0.78, scaleMult: 0.94, socketOffset: [0.02, -0.02], kind: "ik-leg", bendDir: -1, phaseOffset: 0.0 },
      { id: "far-leg", part: "leg", socket: "hip-far", zOrder: -15, depthTint: 0.76, scaleMult: 0.96, socketOffset: [0.02, 0.0], kind: "ik-leg", bendDir: -1, phaseOffset: 0.5 },
      { id: "scarf", part: "scarf", socket: "scarf-root", zOrder: -6, depthTint: 0.96, scaleMult: 1.0, socketOffset: [-0.08, 0.02], kind: "spring-tail", bendDir: 1, phaseOffset: 0.0, flipLocalX: true },
      { id: "torso", part: "torso", socket: null, zOrder: 0, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "torso", bendDir: 1, phaseOffset: 0 },
      { id: "near-leg", part: "leg", socket: "hip-near", zOrder: 15, depthTint: 1.0, scaleMult: 1.0, socketOffset: [-0.01, 0.0], kind: "ik-leg", bendDir: -1, phaseOffset: 0.0 },
      { id: "near-arm", part: "arm", socket: "shoulder-near", zOrder: 20, depthTint: 1.0, scaleMult: 1.0, socketOffset: [-0.01, 0.0], kind: "ik-leg", bendDir: -1, phaseOffset: 0.5 },
    ]),
  }),

  mech_turret_flyer: Object.freeze({
    id: "mech_turret_flyer",
    label: "Weathered Turret / Patrol Drone (2.5D mech flyer)",
    medium: "air",
    sheetGrid: Object.freeze([2, 2]),
    defaultGait: "avian-flap",
    defaultLocomotion: "air-glide",
    defaultTemperament: "stalker",
    anatomy: "mech",
    slots: Object.freeze([
      Object.freeze({ id: "torso", quadrant: "TL", kind: "torso", label: "weathered industrial cylindrical drone chassis facing RIGHT (NO wings, NO barrel, NO lens glow)", targetLenToTorsoW: 1.0 }),
      Object.freeze({ id: "wing", quadrant: "TR", kind: "wing", label: "one articulated weathered rotor fin or stabilizer wing (rounded mount cap on left)", targetLenToTorsoW: 0.65 }),
      Object.freeze({ id: "barrel", quadrant: "BL", kind: "ik-leg", label: "one under-slung industrial steel turret barrel pointing RIGHT (rounded pivot mount on left)", targetLenToTorsoW: 0.72 }),
      Object.freeze({ id: "lens", quadrant: "BR", kind: "spring-tail", label: "one glowing warm amber or rust-red optical camera iris housing facing RIGHT", targetLenToTorsoW: 0.34 }),
    ]),
    torsoBones: Object.freeze([
      { id: "core", parentId: null, head: [0.46, 0.50], tail: [0.64, 0.50], minRotDeg: -18, maxRotDeg: 18, comfortRange: [-5, 5], blendRadius: 0.28, dragGain: 0.008, depthIndex: 0 },
    ]),
    sockets: Object.freeze({
      "wing-top": Object.freeze({ boneId: "core", uv: Object.freeze([0.46, 0.26]) }),
      "barrel-mount": Object.freeze({ boneId: "core", uv: Object.freeze([0.52, 0.76]) }),
      "lens-front": Object.freeze({ boneId: "core", uv: Object.freeze([0.74, 0.50]) }),
    }),
    eyes: Object.freeze([]),
    layers: Object.freeze([
      { id: "far-wing", part: "wing", socket: "wing-top", zOrder: -14, depthTint: 0.80, scaleMult: 0.94, socketOffset: [-0.04, -0.02], kind: "wing", bendDir: -1, phaseOffset: 0.0 },
      { id: "torso", part: "torso", socket: null, zOrder: 0, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "torso", bendDir: 1, phaseOffset: 0 },
      { id: "barrel", part: "barrel", socket: "barrel-mount", zOrder: 10, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "ik-leg", bendDir: 1, phaseOffset: 0.0 },
      { id: "lens", part: "lens", socket: "lens-front", zOrder: 16, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "spring-tail", bendDir: 1, phaseOffset: 0.0 },
      { id: "near-wing", part: "wing", socket: "wing-top", zOrder: 20, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0.02, 0.0], kind: "wing", bendDir: 1, phaseOffset: 0.5 },
    ]),
  }),

  steward_gimbal: Object.freeze({
    id: "steward_gimbal",
    label: "Gimbal Sphere AI / Companion (Steward AI & M-09 Moth)",
    medium: "air",
    sheetGrid: Object.freeze([2, 2]),
    defaultGait: "hover-pulse",
    defaultLocomotion: "air-hover",
    defaultTemperament: "calm",
    anatomy: "mech",
    slots: Object.freeze([
      Object.freeze({ id: "torso", quadrant: "TL", kind: "torso", label: "central spherical weathered matte-white and brass core shell ONLY (NO outer rings, NO lens flare)", targetLenToTorsoW: 1.0 }),
      Object.freeze({ id: "outer-ring", quadrant: "TR", kind: "wing", label: "one thin wide circular weathered brass gimbal ring with fine rivets, hollow center filled solid #00FF00 green", targetLenToTorsoW: 1.48 }),
      Object.freeze({ id: "inner-ring", quadrant: "BL", kind: "wing", label: "one medium circular tarnished gold optic ring with subtle engraved notches, hollow center filled solid #00FF00 green", targetLenToTorsoW: 1.24 }),
      Object.freeze({ id: "iris", quadrant: "BR", kind: "spring-tail", label: "one round glowing soft warm amber glass optical lens eye facing front", targetLenToTorsoW: 0.42 }),
    ]),
    torsoBones: Object.freeze([
      { id: "sphere", parentId: null, head: [0.50, 0.50], tail: [0.50, 0.34], minRotDeg: -14, maxRotDeg: 14, comfortRange: [-3, 3], blendRadius: 0.30, dragGain: 0.006, depthIndex: 0 },
    ]),
    sockets: Object.freeze({
      "gimbal-center": Object.freeze({ boneId: "sphere", uv: Object.freeze([0.50, 0.50]) }),
      "iris-center": Object.freeze({ boneId: "sphere", uv: Object.freeze([0.50, 0.50]) }),
    }),
    eyes: Object.freeze([]),
    layers: Object.freeze([
      { id: "outer-ring-back", part: "outer-ring", socket: "gimbal-center", zOrder: -18, depthTint: 0.82, scaleMult: 1.0, socketOffset: [0, 0], kind: "ring", bendDir: 1, phaseOffset: 0.0 },
      { id: "inner-ring-back", part: "inner-ring", socket: "gimbal-center", zOrder: -10, depthTint: 0.90, scaleMult: 1.0, socketOffset: [0, 0], kind: "ring", bendDir: -1, phaseOffset: 0.5 },
      { id: "torso", part: "torso", socket: null, zOrder: 0, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "torso", bendDir: 1, phaseOffset: 0 },
      { id: "iris", part: "iris", socket: "iris-center", zOrder: 12, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "iris", bendDir: 1, phaseOffset: 0.0 },
      { id: "outer-ring-front", part: "outer-ring", socket: "gimbal-center", zOrder: 18, depthTint: 1.0, scaleMult: 1.0, socketOffset: [0, 0], kind: "ring", bendDir: 1, phaseOffset: 0.0 },
    ]),
  }),
});

function getAnatomyBlueprint(familyId) {
  const key = String(familyId || "").trim().toLowerCase();
  return ANATOMY_BLUEPRINTS[key] || ANATOMY_BLUEPRINTS.quadruped;
}

function buildAnatomySheetPrompt({
  species,
  family = "quadruped",
  artStyle = "warm hand-painted storybook gouache and watercolor illustration with crisp ink contours and rich brush texture",
  paletteNotes = "",
  facing = "right",
} = {}) {
  const bp = getAnatomyBlueprint(family);
  const name = String(species || "woodland creature").trim();
  const dir = facing === "left" ? "facing LEFT" : "facing RIGHT";
  const slotLines = bp.slots.map((s) => {
    const pos =
      s.quadrant === "TL" ? "TOP-LEFT quadrant" :
      s.quadrant === "TR" ? "TOP-RIGHT quadrant" :
      s.quadrant === "BL" ? "BOTTOM-LEFT quadrant" :
      s.quadrant === "BR" ? "BOTTOM-RIGHT quadrant" : "CENTER";
    return `- ${pos}: ${s.label}`;
  });
  const paletteLine = paletteNotes ? ` Color & markings: ${paletteNotes.trim()}.` : "";
  const extraBlank = bp.slots.length === 3 ? "\n- BOTTOM-RIGHT quadrant: Leave COMPLETELY EMPTY solid #00FF00 green." : "";
  return [
    `Create a clean 2D animation separated anatomy sprite sheet for a ${name} (${bp.id} rig, ${dir}) on a completely flat solid pure chroma-key neon green #00FF00 background.`,
    `Style: ${artStyle}.${paletteLine}`,
    `Arrange exactly ${bp.slots.length} widely separated isolated body parts in a clean 2x2 grid with generous empty pure green margin around EVERY part so NO parts touch or overlap:`,
    slotLines.join("\n") + extraBlank,
    "CRITICAL RULES:",
    "- Every detached leg, arm, wing, or tail MUST have a smooth rounded overlapping shoulder/hip/root cap at its attachment end so joints rotate seamlessly.",
    "- The torso piece MUST have a clean unbroken painted flank/belly with NO legs, NO stumps, and NO limb stubs attached.",
    "- ZERO text, ZERO labels, ZERO numbers, ZERO grid lines, ZERO boxes, ZERO arrows, ZERO shadows on the green background, ZERO green highlights on the creature.",
    "- Consistent lighting (warm upper-right key light) and exact matching brushwork/colors across every part.",
  ].join("\n");
}

function validateRigManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object") {
    return { ok: false, errors: ["Manifest must be an object."], summary: null };
  }
  const parts = manifest.parts && typeof manifest.parts === "object" ? manifest.parts : null;
  if (!parts || !parts.torso) errors.push("Missing required parts.torso definition.");
  const layers = Array.isArray(manifest.layers) ? manifest.layers : [];
  if (layers.length < 1) errors.push("Manifest must declare at least 1 layer.");

  const hasTorsoLayer = layers.some((l) => l && l.kind === "torso");
  if (!hasTorsoLayer) errors.push("Manifest layers must include a torso layer.");

  const boneCountTotal = Object.values(parts || {}).reduce(
    (acc, p) => acc + (Array.isArray(p && p.bones) ? p.bones.length : 0),
    0
  );

  for (const [pid, part] of Object.entries(parts || {})) {
    if (!part || !part.src) errors.push(`Part '${pid}' missing src filename.`);
    if (!Number.isFinite(Number(part && part.width)) || Number(part.width) <= 0) errors.push(`Part '${pid}' invalid width.`);
    if (!Number.isFinite(Number(part && part.height)) || Number(part.height) <= 0) errors.push(`Part '${pid}' invalid height.`);
    const bones = Array.isArray(part && part.bones) ? part.bones : [];
    for (const b of bones) {
      if (!b || !b.id) { errors.push(`Part '${pid}' has unnamed bone.`); continue; }
      const h = b.head;
      const t = b.tail;
      if (!Array.isArray(h) || h.length < 2 || !Array.isArray(t) || t.length < 2) {
        errors.push(`Bone '${pid}.${b.id}' missing head/tail coordinates.`);
        continue;
      }
      if (!h.every(Number.isFinite) || !t.every(Number.isFinite)) {
        errors.push(`Bone '${pid}.${b.id}' has non-finite coordinates.`);
        continue;
      }
      const len = Math.hypot(t[0] - h[0], t[1] - h[1]);
      if (len < 0.01) errors.push(`Bone '${pid}.${b.id}' has near-zero length (${len.toFixed(4)}).`);
    }
  }

  const torsoLayer = layers.find((l) => l && l.kind === "torso") || null;
  const torsoZ = torsoLayer && Number.isFinite(Number(torsoLayer.zOrder)) ? Number(torsoLayer.zOrder) : 0;
  const nearHindLayers = layers.filter((l) => l && /^near-.*hind/i.test(String(l.id || "")) && Number.isFinite(Number(l.zOrder)));
  const minNearHindZ = nearHindLayers.length ? Math.min(...nearHindLayers.map((l) => Number(l.zOrder))) : Infinity;

  for (const l of layers) {
    if (!l || !l.id) { errors.push("Layer missing id."); continue; }
    if (!parts || !parts[l.part]) errors.push(`Layer '${l.id}' references missing part '${l.part}'.`);
    if (!Number.isFinite(Number(l.zOrder))) errors.push(`Layer '${l.id}' missing finite zOrder.`);
    const lid = String(l.id);
    const lz = Number(l.zOrder);
    if (Number.isFinite(lz)) {
      if (lid.startsWith("far-") && lz >= torsoZ) {
        errors.push(`Layer '${lid}' zOrder (${lz}) must be strictly behind torso (${torsoZ}) [vis-layer-z-inversion].`);
      }
      if (lid.startsWith("near-") && !l.behindTorso && lz <= torsoZ) {
        errors.push(`Layer '${lid}' zOrder (${lz}) must be strictly in front of torso (${torsoZ}) [vis-layer-z-inversion].`);
      }
      if (manifest.family === "quadruped" && lid === "tail" && !l.behindTorso) {
        if (!(lz > torsoZ && lz < minNearHindZ)) {
          errors.push(`Quadruped 'tail' zOrder (${lz}) must sit between torso (${torsoZ}) and near-hind-leg (${minNearHindZ}) [vis-layer-z-inversion].`);
        }
      }
    }
    if (l.kind !== "torso") {
      const sock = manifest.sockets && manifest.sockets[l.socket];
      if (!sock || !Array.isArray(sock.uv) || sock.uv.length < 2) {
        errors.push(`Layer '${l.id}' references missing socket '${l.socket}'.`);
      } else if (sock.uv[0] < -0.1 || sock.uv[0] > 1.1 || sock.uv[1] < -0.1 || sock.uv[1] > 1.1) {
        errors.push(`Socket '${l.socket}' uv out of range: [${sock.uv}].`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      creatureId: String(manifest.creatureId || ""),
      family: String(manifest.family || ""),
      partCount: Object.keys(parts || {}).length,
      layerCount: layers.length,
      boneCountTotal,
      gaitType: String(manifest.gaitType || ""),
    },
  };
}

module.exports = {
  ANATOMY_BLUEPRINTS,
  getAnatomyBlueprint,
  buildAnatomySheetPrompt,
  validateRigManifest,
};
