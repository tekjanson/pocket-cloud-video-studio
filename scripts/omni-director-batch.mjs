#!/usr/bin/env node

/**
 * Resumable, strictly budget-capped Omni Reference Director batch runner.
 *
 * Uses Gemini Omni 1.2 Flash (~$0.26 per 5s 720p clip) to build a permanent
 * choreography & camera reference vault for Cel-2D Video Studio Shorts and
 * Blink the End combat animation — focusing strictly on weird-nature matchups
 * and multi-actor combat beats that cannot be obtained from generic CC0 packs.
 *
 * Outputs:
 *   ~/.cluster/data/video-studio/omni-director-library/<id>/
 *     - director-profile.json  (cameraProfile, interactionProfile, movesets, KG links)
 *     - omni-ref-poses.png     (3x2 6-frame pose & camera reference sheet)
 *     - omni-director-ref.mp4  (5s choreography study clip)
 *   ~/.cluster/data/video-studio/omni-director-library/index.json
 *
 * Usage:
 *   node apps/video-studio/scripts/omni-director-batch.mjs --dry-run
 *   node apps/video-studio/scripts/omni-director-batch.mjs --limit 1
 *   node apps/video-studio/scripts/omni-director-batch.mjs --concurrency 3
 *   node apps/video-studio/scripts/omni-director-batch.mjs --only mantis-shrimp-vs-crab,blink-3hit-combo
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { generateOmniDirectorReference } = require("../lib/omni-ref-director");
const { createMotionReferenceLibrary } = require("../lib/motion-reference-library");
const { createVeoClient } = require("../lib/veo-client");

const DEFAULT_DATA_DIR = process.env.VIDEO_STUDIO_DATA_DIR
  ? path.resolve(process.env.VIDEO_STUDIO_DATA_DIR)
  : path.join(os.homedir(), ".cluster", "data", "video-studio");

const DEFAULT_OUT_ROOT = path.join(DEFAULT_DATA_DIR, "omni-director-library");

const CHOREOGRAPHY_ROSTER = [
  // ---- Weird Nature Matchups & Specialized Biomechanics (45) ----
  {
    id: "mantis-shrimp-vs-crab",
    creatureA: "Mantis Shrimp",
    creatureB: "Shore Crab",
    family: "crustacean",
    action: "cavitation-punch",
    movesets: ["cautious-stalk", "cavitation-punch", "hit-recoil", "paired-clash"],
    transitionsTo: ["hit-recoil", "victory-flare"],
    pairsWith: ["defensive-shell-block"],
    prompt: "Clear crisp side-view wildlife documentary study, 9:16 vertical framing, steady slight tracking pan: a vibrant peacock mantis shrimp stalks toward a shore crab on a sunlit sandy reef floor, coils its raptorial clubs, then fires an explosive ultra-fast cavitation punch that cracks the crab's claw and pushes it backward with a brief burst of micro-bubbles. High contrast silhouettes, uncluttered bright background, physically realistic timing.",
  },
  {
    id: "pistol-shrimp-snap",
    creatureA: "Pistol Shrimp",
    creatureB: "Small Goby",
    family: "crustacean",
    action: "shockwave-snap",
    movesets: ["alert-idle", "shockwave-snap", "hit-recoil"],
    transitionsTo: ["hit-recoil"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view macro wildlife documentary choreography study, 9:16 vertical framing, gentle push-in: a snapping pistol shrimp aims its giant asymmetrical claw across a sandy burrow entrance, snaps it shut producing a sharp bright shockwave bubble ring that knocks back an intruding small fish, then holds alert posture. Clean bright background, sharp readable silhouettes, natural recoil physics.",
  },
  {
    id: "bombardier-beetle-spray",
    creatureA: "Bombardier Beetle",
    creatureB: "Predator Ant",
    family: "insect",
    action: "chemical-spray-recoil",
    movesets: ["alert-rear", "chemical-spray-recoil", "hit-recoil"],
    transitionsTo: ["tripod-scurry"],
    pairsWith: ["cautious-stalk"],
    prompt: "Side-view macro nature study, 9:16 vertical framing: a black-and-orange bombardier beetle twists its abdomen toward an approaching predator ant on flat pale soil, shoots a crisp pulsed jet of white steam spray backward toward the ant which recoils and tumbles away, then the beetle scurries off. High silhouette clarity, uncluttered background.",
  },
  {
    id: "archerfish-water-jet",
    creatureA: "Archerfish",
    creatureB: "Perching Beetle",
    family: "aquatic",
    action: "ranged-water-jet",
    movesets: ["aim-telegraph", "ranged-water-jet", "hit-recoil"],
    transitionsTo: ["ballistic-lunge"],
    pairsWith: ["drop-fall"],
    prompt: "Split-surface side-view nature study, 9:16 vertical framing: an archerfish pauses just beneath clear water, aims upward at a beetle sitting on a low green branch, fires a sharp pressurized water jet knocking the beetle down into the water, and darts forward to intercept. Clean lighting, crisp silhouettes, smooth vertical camera follow.",
  },
  {
    id: "honey-badger-vs-cobra",
    creatureA: "Honey Badger",
    creatureB: "King Cobra",
    family: "quadruped",
    action: "grapple-counter",
    movesets: ["cautious-stalk", "ballistic-lunge", "bite-grapple", "paired-clash"],
    transitionsTo: ["bite-grapple", "victory-howl"],
    pairsWith: ["hood-strike"],
    prompt: "Wide-to-medium side-view wildlife documentary study, 9:16 vertical framing: a stocky honey badger weaves past a reared king cobra's downward strike on pale dusty savanna ground, counters with a low lunging bite toward the cobra's neck, brief tight grapple and shake recoil. Bright uncluttered sky horizon, crystal-clear animal silhouettes, realistic weight transfer.",
  },
  {
    id: "mimic-octopus-ink-jet",
    creatureA: "Mimic Octopus",
    creatureB: "Reef Eel",
    family: "cephalopod",
    action: "ink-jet-evade",
    movesets: ["hover-glide", "ink-jet-evade", "shape-shift-flare"],
    transitionsTo: ["hover-glide"],
    pairsWith: ["ambush-lunge"],
    prompt: "Side-view underwater nature choreography study, 9:16 vertical framing: a striped mimic octopus glides over pale sand, gets lunged at by a reef predator, fires a tight dark ink cloud puff while jet-propelling smoothly backwards and flattening into a wide flatfish silhouette. Clean clear blue water, high-contrast motion.",
  },
  {
    id: "peregrine-falcon-stoop",
    creatureA: "Peregrine Falcon",
    creatureB: "Flying Pigeon",
    family: "avian",
    action: "aerial-dive-stoop",
    movesets: ["wingbeat-cruise", "aerial-dive-stoop", "paired-clash"],
    transitionsTo: ["wing-flare-brake"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view aerial tracking shot against clean pale blue sky, 9:16 vertical framing: a peregrine falcon tucks its wings tight into a blazing teardrop dive stoop, strikes through an evasive flying target with closed talons, then flares its wings wide to pull up into a sweeping bank. Smooth camera tilt following the dive arc, super crisp bird silhouettes.",
  },
  {
    id: "trap-jaw-ant-launch",
    creatureA: "Trap-Jaw Ant",
    creatureB: "Beetle Larva",
    family: "insect",
    action: "spring-launch-leap",
    movesets: ["aim-telegraph", "spring-launch-leap", "hit-recoil"],
    transitionsTo: ["tripod-scurry"],
    pairsWith: ["paired-clash"],
    prompt: "Side-view macro nature study, 9:16 vertical framing: a trap-jaw ant spreads its mandibles 180 degrees wide facing pale sand, snaps them violently shut downward launching its entire body spinning high in a ballistic somersault escape arc away from an advancing beetle, landing squarely on all six legs. Clear bright background, sharp frames.",
  },
  {
    id: "chameleon-tongue-snipe",
    creatureA: "Chameleon",
    creatureB: "Locust",
    family: "serpentine",
    action: "ballistic-tongue-snipe",
    movesets: ["cautious-stalk", "aim-telegraph", "ballistic-tongue-snipe"],
    transitionsTo: ["eat-chew"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view wildlife macro study, 9:16 vertical framing, clean bright sky behind a horizontal branch: a green chameleon takes two slow rocking steps forward, holds still aiming its eyes, then launches a long coiled pink ballistic tongue straight to snag a perched locust and reels it swiftly back into its mouth. Uncluttered silhouette, exact extension-retraction timing.",
  },
  {
    id: "electric-eel-arc-shock",
    creatureA: "Electric Eel",
    creatureB: "River Caiman",
    family: "aquatic",
    action: "shock-discharge",
    movesets: ["serpentine-swim", "shock-discharge", "hit-recoil"],
    transitionsTo: ["serpentine-swim"],
    pairsWith: ["bite-grapple"],
    prompt: "Side-view murky-clear freshwater study, 9:16 vertical framing: an electric eel curls tightly alongside a lunging small caiman, surges upward releasing brief crisp pale-blue electrical ripple rings causing the caiman to twitch, spasm, and recoil backward, then the eel glides away cleanly. High readability, steady camera pan.",
  },
  {
    id: "praying-mantis-ambush-grab",
    creatureA: "Praying Mantis",
    creatureB: "Grasshopper",
    family: "insect",
    action: "raptorial-grab",
    movesets: ["cautious-stalk", "aim-telegraph", "raptorial-grab", "paired-clash"],
    transitionsTo: ["paired-clash"],
    pairsWith: ["hopper-leap"],
    prompt: "Side-view macro study on a clean slender twig against soft sunlit bokeh, 9:16 vertical framing: a praying mantis sways gently in cautious ambush posture, shifts weight forward, then strikes with lightning-fast forelegs to clamp onto a passing grasshopper and pull it cleanly into its chest. Sharp silhouette and clear leg kinematics.",
  },
  {
    id: "snapping-turtle-strike",
    creatureA: "Alligator Snapping Turtle",
    creatureB: "Freshwater Bass",
    family: "quadruped",
    action: "ambush-lunge",
    movesets: ["alert-idle", "ambush-lunge", "bite-grapple"],
    transitionsTo: ["hit-recoil"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view shallow-water nature study, 9:16 vertical framing: an alligator snapping turtle waits motionless with jaws wide open showing its pink lure, a bass swims right over the jaw line, the turtle violently lunges its head upward snapping shut in a fraction of a second sending a crisp silt puff radiating outward. High contrast, locked camera with subtle shake on snap.",
  },
  {
    id: "secretary-bird-stomp",
    creatureA: "Secretary Bird",
    creatureB: "Viper",
    family: "avian",
    action: "rapid-stomp-kick",
    movesets: ["biped-stalk", "rapid-stomp-kick", "wing-flare-brake"],
    transitionsTo: ["victory-flare"],
    pairsWith: ["hood-strike"],
    prompt: "Side-view savanna wildlife study, 9:16 vertical framing: a tall long-legged secretary bird flares its black-tipped wings for balance, leaps slightly backward dodging a low snake lunge, then hammers down with a blistering vertical stomp-kick squarely toward the snake head with a puff of golden dust. Bright clean horizon, crisp leg mechanics.",
  },
  {
    id: "roadrunner-vs-rattlesnake",
    creatureA: "Roadrunner",
    creatureB: "Rattlesnake",
    family: "avian",
    action: "dodge-strike-weave",
    movesets: ["biped-sprint", "evade-dart", "ballistic-lunge", "paired-clash"],
    transitionsTo: ["victory-flare"],
    pairsWith: ["coil-strike"],
    prompt: "Side-view desert sand nature study, 9:16 vertical framing: a nimble roadrunner dances low opposite a coiled rattlesnake, uses flared wings to decoy a fast horizontal snake strike, sidesteps backwards dodging cleanly by inches, then darts forward to grab behind the snake's head. Crisp dusty desert silhouette, high readability.",
  },
  {
    id: "mongoose-vs-cobra-weave",
    creatureA: "Mongoose",
    creatureB: "Cobra",
    family: "quadruped",
    action: "weave-counter-bite",
    movesets: ["cautious-stalk", "evade-dart", "bite-grapple", "paired-clash"],
    transitionsTo: ["bite-grapple"],
    pairsWith: ["hood-strike"],
    prompt: "Side-view low tracking shot across pale flat ground, 9:16 vertical framing: a slender mongoose circles and feints left-right before a towering cobra, leans backward evading the cobra's downward lunge, then springs forward with a snappy bite to the neck hood and shakes back. Clean silhouettes, realistic timing and recoil.",
  },
  {
    id: "horned-lizard-blood-squirt",
    creatureA: "Horned Lizard",
    creatureB: "Coyote Pup",
    family: "quadruped",
    action: "defensive-flare-spray",
    movesets: ["alert-idle", "defensive-flare-spray", "hit-recoil"],
    transitionsTo: ["retreat-scurry"],
    pairsWith: ["cautious-stalk"],
    prompt: "Side-view desert floor wildlife study, 9:16 vertical framing: a flat spiny horned lizard puffs its body wide when sniffed closely by an inquisitive canine muzzle, suddenly flattens and fires a brief thin mist jet away toward the predator causing the canine to jump backward shaking its head in surprise. Clean pale sand, readable posture change.",
  },
  {
    id: "porcupine-quill-recoil",
    creatureA: "Porcupine",
    creatureB: "Young Cougar",
    family: "quadruped",
    action: "tail-swipe-counter",
    movesets: ["defensive-curl-block", "tail-swipe-counter", "hit-recoil"],
    transitionsTo: ["hit-recoil"],
    pairsWith: ["ballistic-lunge"],
    prompt: "Side-view forest clearing wildlife study, 9:16 vertical framing: a bristling crested porcupine fans all its quills upright and backs rapidly sideways into a lunging predator, whipping its spiny tail in a crisp arc that makes the predator yelp and leap back shaking a paw. Clean bright daylight, crisp silhouettes.",
  },
  {
    id: "pangolin-armor-curl",
    creatureA: "Pangolin",
    creatureB: "Lioness",
    family: "quadruped",
    action: "defensive-curl-block",
    movesets: ["quadruped-walk", "defensive-curl-block", "tail-swipe-counter"],
    transitionsTo: ["defensive-curl-block"],
    pairsWith: ["ballistic-lunge"],
    prompt: "Side-view dry grassland study, 9:16 vertical framing: a scaled pangolin trots steadily, spots an incoming predator paw swipe, instantaneously tucks head and tail into an armored spinning ball that bounces aside unharmed while the predator bats at it and resets baffled. Clear readable silhouettes.",
  },
  {
    id: "octopus-vs-crab-grapple",
    creatureA: "Common Octopus",
    creatureB: "Dungeness Crab",
    family: "cephalopod",
    action: "tentacle-wrap-grapple",
    movesets: ["hover-glide", "ballistic-lunge", "paired-clash"],
    transitionsTo: ["paired-clash"],
    pairsWith: ["defensive-shell-block"],
    prompt: "Side-view shallow sandy seabed study, 9:16 vertical framing: an octopus glides rapidly over pale sand, flares its web wide like a parachute over a sideways-scuttling crab, wraps its arms around the crab's raised claws in a brief swirling tussle, and pulls it tight beneath its mantle. Clear blue water, crisp silhouette contrast.",
  },
  {
    id: "moray-eel-pharyngeal-strike",
    creatureA: "Moray Eel",
    creatureB: "Reef Fish",
    family: "serpentine",
    action: "ambush-lunge",
    movesets: ["serpentine-swim", "ambush-lunge", "bite-grapple"],
    transitionsTo: ["retreat-scurry"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view reef ledge study, 9:16 vertical framing: a green moray eel pokes from a rock crevice swaying gently, coils its neck back, then rockets forward in a razor-straight jaw strike snatching a darting silver fish and pulling smoothly back into the crevice. Sharp silhouette, steady camera with subtle impact punch.",
  },
  {
    id: "anglerfish-lure-ambush",
    creatureA: "Deep-Sea Anglerfish",
    creatureB: "Lanternfish",
    family: "aquatic",
    action: "ambush-lunge",
    movesets: ["hover-glide", "aim-telegraph", "ambush-lunge"],
    transitionsTo: ["eat-chew"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view high-contrast underwater study, 9:16 vertical framing: a stout anglerfish hovers steadily swaying its glowing lure filament in front of its jaws; a small silver fish drifts closer inspecting the lure, then the anglerfish lunges half a body length snapping wide jaws shut to create a visible suction rush. Clean dark-teal uncluttered water.",
  },
  {
    id: "dragonfly-midair-intercept",
    creatureA: "Dragonfly",
    creatureB: "Mosquito",
    family: "insect",
    action: "aerial-intercept",
    movesets: ["wingbeat-cruise", "aerial-intercept", "wing-flare-brake"],
    transitionsTo: ["wingbeat-cruise"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view bright sky tracking shot, 9:16 vertical framing: a sleek blue dragonfly hovers, locks onto a darting small insect ahead, accelerates on an angled upward interception line with all six legs fanned into a basket, catches the target mid-air, and banks sharply level. Ultra crisp wingbeat silhouette.",
  },
  {
    id: "velvet-worm-glue-shot",
    creatureA: "Velvet Worm",
    creatureB: "Cricket",
    family: "serpentine",
    action: "ranged-web-shot",
    movesets: ["cautious-stalk", "ranged-web-shot", "hit-recoil"],
    transitionsTo: ["cautious-stalk"],
    pairsWith: ["hopper-leap"],
    prompt: "Side-view macro forest-floor study, 9:16 vertical framing: a stubby-legged velvet worm creeps toward a cricket, stops, then blasts two rapid oscillating twin white slime jets across the gap pinning the cricket's legs flat to the bark before creeping closer. Crisp bright uncluttered background.",
  },
  {
    id: "antlion-pit-lunge",
    creatureA: "Antlion Larva",
    creatureB: "Foraging Ant",
    family: "insect",
    action: "sand-toss-ambush",
    movesets: ["ambush-lunge", "paired-clash", "hit-recoil"],
    transitionsTo: ["paired-clash"],
    pairsWith: ["retreat-scurry"],
    prompt: "Cross-section side-view sand funnel study, 9:16 vertical framing: an ant slips down a steep dry sand slope while an antlion buried at the bottom violently flicks bright arcs of sand upward to trip the ant, then erupts with open sickle jaws clamping onto it. Extremely clear geometric funnel silhouette.",
  },
  {
    id: "poison-dart-frog-leap",
    creatureA: "Poison Dart Frog",
    creatureB: "Small Fly",
    family: "hopper",
    action: "crouch-leap-snatch",
    movesets: ["crouch-telegraph", "hopper-leap", "ballistic-tongue-snipe"],
    transitionsTo: ["eat-chew"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view bright leaf stage study, 9:16 vertical framing: a bright yellow-and-black poison dart frog crouches tight loading its hind legs, vaults in a clean parabolic arc across a bright green leaf, flashes its tongue at the apex snatching a fly, and lands softly front-feet-first with squash-and-stretch absorption. Crisp silhouette.",
  },
  {
    id: "flying-squirrel-glide-land",
    creatureA: "Flying Squirrel",
    creatureB: "Branch Perch",
    family: "hopper",
    action: "glide-landing",
    movesets: ["crouch-telegraph", "aerial-glide", "wing-flare-brake"],
    transitionsTo: ["alert-idle"],
    pairsWith: [],
    prompt: "Side-view clean forest twilight tracking shot, 9:16 vertical framing: a flying squirrel launches vigorously off a tree trunk, spreads its wide gliding membrane taut floating on a gentle downward arc, flares vertically upward at the last second to brake sharply, and slaps all four paws firmly onto the target trunk with tail curving up. Crisp readable silhouette.",
  },
  {
    id: "jumping-spider-pounce",
    creatureA: "Jumping Spider",
    creatureB: "Housefly",
    family: "arachnid",
    action: "crouch-leap-snatch",
    movesets: ["cautious-stalk", "crouch-telegraph", "ballistic-lunge", "paired-clash"],
    transitionsTo: ["paired-clash"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view macro nature study, 9:16 vertical framing: a fuzzy bold-eyed jumping spider creeps forward in choppy tiny steps, lowers its body pressing legs coiled tight, then vaults cleanly across the frame trailing a thin silk tether onto a resting fly with exact front-leg grab impact. Ultra crisp bright white-grey surface.",
  },
  {
    id: "cheetah-sprint-turn",
    creatureA: "Cheetah",
    creatureB: "Gazelle",
    family: "quadruped",
    action: "sprint-drift-turn",
    movesets: ["quadruped-gallop", "sprint-drift-turn", "evade-dart"],
    transitionsTo: ["ballistic-lunge"],
    pairsWith: ["evade-dart"],
    prompt: "Wide side-view savanna tracking shot, 9:16 vertical framing: a cheetah bursts at full rotary gallop with extreme spine flex and airborne suspension, slaps its rigid tail sideways as a counterbalance to whip-turn sharply matching a darting gazelle's juke, kicking up a crisp rooster tail of pale dust. Clean golden horizon, textbook gait timing.",
  },
  {
    id: "kangaroo-bipedal-kick",
    creatureA: "Red Kangaroo",
    creatureB: "Rival Kangaroo",
    family: "hopper",
    action: "tail-balance-kick",
    movesets: ["alert-idle", "tail-balance-kick", "hit-recoil", "paired-clash"],
    transitionsTo: ["hit-recoil"],
    pairsWith: ["paired-clash"],
    prompt: "Side-view outback wildlife study, 9:16 vertical framing: two red kangaroos spar upright on pale dusty ground; the left kangaroo leans straight back balancing its entire body weight onto its thick stiff tail, then drives both giant hind feet forward in a powerful double drop-kick that knocks the rival sliding backward in a dust cloud.",
  },
  {
    id: "hummingbird-hover-dart",
    creatureA: "Hummingbird",
    creatureB: "Rival Hummingbird",
    family: "avian",
    action: "hover-dart-clash",
    movesets: ["hover-glide", "evade-dart", "aerial-intercept"],
    transitionsTo: ["hover-glide"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view high-speed nature study against soft sunlit pastel background, 9:16 vertical framing: two tiny hummingbirds face off hovering vertically with rapid figure-eight wings, one suddenly darts sharply backward then zips straight up and over the rival in a crisp aerial joust before braking instantaneously back into a dead-still hover.",
  },
  {
    id: "owl-silent-swoop",
    creatureA: "Barn Owl",
    creatureB: "Field Mouse",
    family: "avian",
    action: "aerial-dive-stoop",
    movesets: ["aerial-glide", "aerial-dive-stoop", "ballistic-lunge"],
    transitionsTo: ["wing-flare-brake"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view dusk meadow tracking shot, 9:16 vertical framing: a white barn owl glides silently on broad flat wings, pitches steeply forward throwing both feathered talons fully outstretched ahead of its face, drops onto grass level flaring its wings upward to brake as a startled mouse springs aside. Crisp silhouette against pale twilight sky.",
  },
  {
    id: "bald-eagle-talon-snatch",
    creatureA: "Bald Eagle",
    creatureB: "Salmon",
    family: "avian",
    action: "water-skim-snatch",
    movesets: ["aerial-dive-stoop", "water-skim-snatch", "wingbeat-cruise"],
    transitionsTo: ["wingbeat-cruise"],
    pairsWith: [],
    prompt: "Side-view bright mountain lake tracking shot, 9:16 vertical framing: a bald eagle dives diagonally toward calm water, levels out throwing talons forward skimming cleanly through the glassy surface sending a sharp crescent spray fan upward, hooks a gleaming fish, and pumps powerful deep wingbeats lifting straight back skyward.",
  },
  {
    id: "orca-wave-wash-ambush",
    creatureA: "Orca",
    creatureB: "Ice Floe Seal",
    family: "aquatic",
    action: "wave-surge-strike",
    movesets: ["serpentine-swim", "wave-surge-strike", "hit-recoil"],
    transitionsTo: ["serpentine-swim"],
    pairsWith: ["drop-fall"],
    prompt: "Side-view crisp polar sea study, 9:16 vertical framing: a sleek black-and-white orca surges powerfully toward a flat white ice floe, dives just below its front edge kicking a dramatic curling blue wave crest straight across the ice floe pushing a resting seal sliding sideways off the far edge into water.",
  },
  {
    id: "crocodile-lunge-roll",
    creatureA: "Nile Crocodile",
    creatureB: "Shoreline Target",
    family: "serpentine",
    action: "death-roll-lunge",
    movesets: ["serpentine-swim", "ambush-lunge", "bite-grapple"],
    transitionsTo: ["bite-grapple"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view shallow riverbank study, 9:16 vertical framing: a crocodile glides stealthily with only eyes above water, explodes upward and forward across the shallow bank snapping its massive jaws in a powerful lunging arc with a bright splash sheet fanning behind its tail.",
  },
  {
    id: "wolverine-vs-wolf",
    creatureA: "Wolverine",
    creatureB: "Gray Wolf",
    family: "quadruped",
    action: "standoff-charge-counter",
    movesets: ["alert-rear", "ballistic-lunge", "paired-clash", "hit-recoil"],
    transitionsTo: ["victory-howl"],
    pairsWith: ["bite-grapple"],
    prompt: "Side-view bright snowfield wildlife study, 9:16 vertical framing: a low muscular wolverine faces off against a taller gray wolf, arches its back snarling, then charges straight beneath the wolf's lunge knocking snow upward in a brisk close-quarters deflection before the wolf hops back resetting distance. Crisp dark silhouettes on white snow.",
  },
  {
    id: "cassowary-jump-kick",
    creatureA: "Cassowary",
    creatureB: "Rival Bird",
    family: "avian",
    action: "aerial-drop-kick",
    movesets: ["biped-sprint", "aerial-drop-kick", "hit-recoil"],
    transitionsTo: ["victory-flare"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view open dirt clearing study, 9:16 vertical framing: a towering blue-necked cassowary charges three fast heavy strides, leaps waist-high tucking and snapping both massive dagger-clawed feet straight forward in a dramatic flying jump-kick, lands solidly absorbing recoil in a burst of dust.",
  },
  {
    id: "komodo-dragon-lunge",
    creatureA: "Komodo Dragon",
    creatureB: "Wild Boar",
    family: "serpentine",
    action: "stalk-lunge-tail",
    movesets: ["cautious-stalk", "ballistic-lunge", "tail-swipe-counter"],
    transitionsTo: ["bite-grapple"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view pale volcanic beach wildlife study, 9:16 vertical framing: a giant Komodo dragon walks with heavy swaying S-curve stride, pauses low, then bursts forward in a surprisingly fast lunging rush swinging its heavy tail out for rotational snap and biting straight forward before resetting wide stance.",
  },
  {
    id: "tardigrade-moss-crawl",
    creatureA: "Tardigrade",
    creatureB: "Micro Nematode",
    family: "insect",
    action: "slow-waddle-crawl",
    movesets: ["quadruped-walk", "alert-idle", "eat-chew"],
    transitionsTo: ["quadruped-walk"],
    pairsWith: [],
    prompt: "Side-view ultra-clean bright microscopic study, 9:16 vertical framing: a plump translucent eight-legged tardigrade (water bear) lumbers across a clean green moss filament using rhythmic alternating clawed stubby legs, pauses to nose-probe a drifting microscopic target, puffs slightly, and keeps marching steadily. Adorable clear silhouette.",
  },
  {
    id: "cuttlefish-strobe-hover",
    creatureA: "Cuttlefish",
    creatureB: "Small Shrimp",
    family: "cephalopod",
    action: "hypnotic-hover-lunge",
    movesets: ["hover-glide", "aim-telegraph", "ballistic-tongue-snipe"],
    transitionsTo: ["eat-chew"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view clean sandy ocean floor study, 9:16 vertical framing: a cuttlefish hovers steadily undulating its skirt fin while pulsing crisp moving high-contrast stripes across its mantle toward a motionless shrimp, aligns its tentacles forward, then shoots two hidden feeding tentacles straight out grabbing the shrimp in an instant.",
  },
  {
    id: "tarantula-hawk-vs-tarantula",
    creatureA: "Tarantula Hawk Wasp",
    creatureB: "Tarantula",
    family: "insect",
    action: "aerial-dodge-sting",
    movesets: ["hover-glide", "tail-stinger-strike", "paired-clash"],
    transitionsTo: ["wingbeat-cruise"],
    pairsWith: ["alert-rear"],
    prompt: "Side-view bright desert clay study, 9:16 vertical framing: a metallic-blue orange-winged tarantula hawk wasp buzzes close as a giant tarantula rears back raising its front legs and fangs, the wasp darts under the raised legs, curls its abdomen around in a tight grappling sting strike, then lifts briefly upright. Crisp silhouettes.",
  },
  {
    id: "polar-bear-ice-pounce",
    creatureA: "Polar Bear",
    creatureB: "Snow Burrow",
    family: "quadruped",
    action: "heavy-pounce-slam",
    movesets: ["cautious-stalk", "heavy-telegraph-slam", "hit-recoil"],
    transitionsTo: ["alert-idle"],
    pairsWith: [],
    prompt: "Side-view bright arctic snowfield study, 9:16 vertical framing: a huge polar bear pauses listening intently on flat white snow, rears straight upright towering tall for a dramatic telegraph beat, then slams both massive front paws straight down together shattering the snow crust with a bold vertical plume of powder.",
  },
  {
    id: "gorilla-chest-beat-slam",
    creatureA: "Silverback Gorilla",
    creatureB: "Ground Slam",
    family: "biped",
    action: "chest-beat-slam",
    movesets: ["alert-rear", "heavy-telegraph-slam", "victory-howl"],
    transitionsTo: ["biped-sprint"],
    pairsWith: [],
    prompt: "Side-view misty sunlit forest clearing study, 9:16 vertical framing: a powerful silverback gorilla rises upright leaning slightly back, drums rapid cupped hands across its chest in crisp rhythmic arcs, takes two thunderous bounding steps forward, and slams a fist hard down into soft soil sending leaves leaping upward.",
  },
  {
    id: "hippo-bull-charge",
    creatureA: "Hippopotamus",
    creatureB: "Riverbank Bush",
    family: "quadruped",
    action: "charger-bull-rush",
    movesets: ["aim-telegraph", "charger-bull-rush", "hit-recoil"],
    transitionsTo: ["alert-idle"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view shallow river edge study, 9:16 vertical framing: a massive hippo lowers its head opening huge tusked jaws wide in a roaring telegraph, then erupts into an explosive high-speed bull charge throwing dramatic twin arcs of white water spray across the frame before braking hard planting all four thick legs.",
  },
  {
    id: "gecko-wall-dart",
    creatureA: "Gecko",
    creatureB: "Moth",
    family: "quadruped",
    action: "vertical-sprint-grab",
    movesets: ["quadruped-gallop", "evade-dart", "ballistic-lunge"],
    transitionsTo: ["eat-chew"],
    pairsWith: ["wingbeat-cruise"],
    prompt: "Side-view bright flat pale wall surface study, 9:16 vertical framing: a sleek gecko clings flat vertically, pauses with tail tip twitching excitedly, zips straight upward in an ultra-snappy diagonal climbing sprint, lunges horizontally snapping a fluttery moth cleanly, and freezes upright in victory silhouette.",
  },
  {
    id: "electric-ray-ambush",
    creatureA: "Torpedo Ray",
    creatureB: "Flounder",
    family: "aquatic",
    action: "shock-discharge",
    movesets: ["hover-glide", "shock-discharge", "ambush-lunge"],
    transitionsTo: ["hover-glide"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view pale shallow seafloor study, 9:16 vertical framing: a wide round electric torpedo ray bursts gently from flat sand, swoops directly over a passing flatfish wrapping its disc downward while emitting crisp subtle pale-blue stun ripple rings, causing the target to twitch still before settling.",
  },

  // ---- Blink the End Combat Choreography Studies (10) ----
  {
    id: "blink-3hit-combo",
    creatureA: "Agile Sword Heroine",
    creatureB: "Armored Sentinel",
    family: "biped",
    action: "slash-combo",
    movesets: ["slash-combo", "paired-clash", "hit-recoil"],
    transitionsTo: ["blink-dash-evade"],
    pairsWith: ["hit-recoil"],
    prompt: "Crisp 2D-arcade side-scroller combat choreography reference, 9:16 vertical centered action frame on clean flat pale-grey studio grid: an agile armored sword heroine executes a crisp 3-hit sword combo against a taller sentinel — fast horizontal slash, rising diagonal uppercut lifting forward, heavy downward finisher slam with brief hit-stop pause and crisp recoil knockback. Clear bold readable limb silhouettes.",
  },
  {
    id: "blink-dash-behind-brute",
    creatureA: "Agile Sword Heroine",
    creatureB: "Heavy Brute",
    family: "biped",
    action: "blink-dash-evade",
    movesets: ["heavy-telegraph-slam", "blink-dash-evade", "slash-combo"],
    transitionsTo: ["slash-combo"],
    pairsWith: ["heavy-telegraph-slam"],
    prompt: "Side-view action game choreography reference, 9:16 framing on clean pale background: a towering heavy brute winds a giant hammer overhead and slams it down shattering the spot where a nimble sword heroine stands; at the exact impact instant the heroine flashes/blinks horizontally straight behind the brute, materializes crouched, and delivers a sharp back-slash turning cleanly.",
  },
  {
    id: "blink-aerial-dive-slash",
    creatureA: "Agile Sword Heroine",
    creatureB: "Ground Drone",
    family: "biped",
    action: "aerial-dive-slash",
    movesets: ["hopper-leap", "aerial-dive-slash", "hit-recoil"],
    transitionsTo: ["slash-combo"],
    pairsWith: ["hit-recoil"],
    prompt: "Side-view action game choreography study, 9:16 vertical framing on clean pale studio background: an agile sword heroine leaps high forward into a clean mid-air tuck, twists downward driving her blade diagonally in a blazing dive-slash into a hovering drone, bounces cleanly backward in a mid-air flip landing firmly on bent knees.",
  },
  {
    id: "blink-parry-counter",
    creatureA: "Agile Sword Heroine",
    creatureB: "Spear Charger",
    family: "biped",
    action: "parry-counter",
    movesets: ["parry-counter", "paired-clash", "slash-combo"],
    transitionsTo: ["slash-combo"],
    pairsWith: ["charger-bull-rush"],
    prompt: "Side-view action game choreography reference on clean pale studio backdrop, 9:16 framing: a charging spear enemy lunges straight left across the frame; the agile sword heroine leans in timing an upward blade parry causing a sharp bright spark flash and dramatic knock-up stagger on the spearman, immediately stepping forward for a crisp counter-thrust.",
  },
  {
    id: "blink-flank-dodge",
    creatureA: "Agile Sword Heroine",
    creatureB: "Twin Flanking Enemies",
    family: "biped",
    action: "evade-dart",
    movesets: ["evade-dart", "blink-dash-evade", "slash-combo"],
    transitionsTo: ["slash-combo"],
    pairsWith: ["ballistic-lunge"],
    prompt: "Side-view 2D action choreography reference, 9:16 vertical framing on clean light backdrop: two enemies simultaneously close in from left and right on a nimble sword heroine in the center; she performs a crisp low crouch dodge then leaps straight up splitting over their colliding lunges, landing behind one enemy in ready combat stance.",
  },
  {
    id: "blink-charger-bull-rush",
    creatureA: "Horned Mech Charger",
    creatureB: "Agile Sword Heroine",
    family: "mech",
    action: "charger-bull-rush",
    movesets: ["aim-telegraph", "charger-bull-rush", "hit-recoil"],
    transitionsTo: ["hit-recoil"],
    pairsWith: ["blink-dash-evade"],
    prompt: "Side-view 2D arcade boss reference on clean flat studio backdrop, 9:16 framing: a stocky armored mech charger scrapes one hoof back twice in a clear telegraph crouch with glowing chest core, blasts forward in an explosive high-speed shoulder ram straight across the frame, skids to a smoking heavy halt hitting a crisp recoil rebound.",
  },
  {
    id: "blink-boss-ground-slam",
    creatureA: "Colossus Mech Boss",
    creatureB: "Agile Sword Heroine",
    family: "mech",
    action: "heavy-telegraph-slam",
    movesets: ["heavy-telegraph-slam", "shock-discharge", "hit-recoil"],
    transitionsTo: ["alert-idle"],
    pairsWith: ["hopper-leap"],
    prompt: "Side-view action boss telegraph reference on clean pale studio backdrop, 9:16 vertical framing: a giant heavy robot boss raises both giant fist hammers high pausing a full beat in clear silhouette telegraph, then slams violently downward emitting a clean low radial shockwave ring travelling outward across the floor as a nimble defender leaps gracefully over the wave.",
  },
  {
    id: "blink-sniper-aim-recoil",
    creatureA: "Laser Sniper Bot",
    creatureB: "Agile Sword Heroine",
    family: "mech",
    action: "ranged-water-jet",
    movesets: ["aim-telegraph", "ranged-water-jet", "hit-recoil"],
    transitionsTo: ["alert-idle"],
    pairsWith: ["evade-dart"],
    prompt: "Side-view 2D arcade action study on clean light background, 9:16 framing: a slender bipedal sniper robot kneels steadily aligning a crisp red laser sightline across the screen, pauses in tension locking on, fires one bright snappy beam shot that kicks its rifle and shoulders heavily backward in sharp recoil, then vents steam resetting stance.",
  },
  {
    id: "blink-hawk-dive-swoop",
    creatureA: "Cyber Dive Hawk",
    creatureB: "Agile Sword Heroine",
    family: "avian",
    action: "aerial-dive-stoop",
    movesets: ["wingbeat-cruise", "aerial-dive-stoop", "wing-flare-brake"],
    transitionsTo: ["wingbeat-cruise"],
    pairsWith: ["parry-counter"],
    prompt: "Side-view 2D arcade enemy reference on clean pale sky-grey backdrop, 9:16 framing: a mechanical dive hawk hovers high flapping crisp geometric wings, folds wings tight pausing half a beat targeting down, screams diagonally downward in a sharp swoop strike sweeping just past ground level, flares wide catching air and climbs smoothly back upward.",
  },
  {
    id: "blink-swarm-breakout",
    creatureA: "Agile Sword Heroine",
    creatureB: "Swarm Bots",
    family: "biped",
    action: "shock-discharge",
    movesets: ["shock-discharge", "paired-clash", "hit-recoil"],
    transitionsTo: ["victory-flare"],
    pairsWith: ["hit-recoil"],
    prompt: "Side-view 2D action game reference on clean pale studio backdrop, 9:16 framing: four small hovering swarm drones tighten inward closing around a crouched sword heroine; she explodes outward with a dramatic 360-degree spinning blink-burst slash sending all four drones spinning away symmetrically in crisp knockback arcs before settling into her poised idle stance.",
  },
];

const BLINK_EXISTING_IDS = [
  "blink-3hit-combo",
  "blink-dash-behind-brute",
  "blink-aerial-dive-slash",
  "blink-parry-counter",
  "blink-flank-dodge",
  "blink-charger-bull-rush",
  "blink-boss-ground-slam",
  "blink-sniper-aim-recoil",
  "blink-hawk-dive-swoop",
  "blink-swarm-breakout",
];

const BLINK_EXTRA_STUDIES = [
  {
    id: "blink-marcy-twin-xcombo",
    creatureA: "Drift Runner Marcy",
    creatureB: "Armored Bot",
    family: "biped",
    action: "slash-combo",
    movesets: ["slash-combo", "paired-clash", "hit-recoil"],
    transitionsTo: ["blink-dash-evade"],
    pairsWith: ["hit-recoil"],
    prompt: "Crisp 2D arcade side-scroller combat study on clean flat light-grey studio backdrop, 9:16 vertical centered action: a fast female cyber-runner wielding twin blue energy blades dashes in and executes a scissor-crossing X-slash combo — low left cut, high right cross-cut, spinning double-blade finisher with crisp hit-stop flash and clean enemy knockback. High readability silhouettes.",
  },
  {
    id: "blink-marcy-air-vault-doublejump",
    creatureA: "Drift Runner Marcy",
    creatureB: "Floating Platform",
    family: "biped",
    action: "hopper-leap",
    movesets: ["crouch-telegraph", "hopper-leap", "wing-flare-brake"],
    transitionsTo: ["aerial-dive-slash"],
    pairsWith: [],
    prompt: "Side-view 2D action platformer choreography reference on clean pale studio grid, 9:16 framing: a nimble female runner crouches, launches high upward, performs a crisp mid-air tucked flip double-jump releasing a cyan updraft ring at peak apex, extends legs preparing for drop landing with coat scarf trailing smoothly.",
  },
  {
    id: "blink-arthur-titan-knockback",
    creatureA: "Hull Breacher Arthur",
    creatureB: "Shield Mech",
    family: "biped",
    action: "heavy-telegraph-slam",
    movesets: ["aim-telegraph", "heavy-telegraph-slam", "hit-recoil"],
    transitionsTo: ["alert-idle"],
    pairsWith: ["hit-recoil"],
    prompt: "Side-view 2D arcade combat study on clean pale backdrop, 9:16 framing: a bulky armored orange-accented brawler braces heavy shoulders wide, winds back a chunky hydraulic gauntlet-hammer, then unleashes a thunderous forward smash sending a taller enemy skidding violently backward with sparks and dust puffs before planting a heavy recovery stance.",
  },
  {
    id: "blink-arthur-shield-backstab",
    creatureA: "Hull Breacher Arthur",
    creatureB: "Heavy Shield Bot",
    family: "biped",
    action: "blink-dash-evade",
    movesets: ["blink-dash-evade", "ballistic-lunge", "hit-recoil"],
    transitionsTo: ["victory-flare"],
    pairsWith: ["defensive-curl-block"],
    prompt: "Side-view 2D arcade action study on clean light studio backdrop, 9:16 framing: a heavy shield-bearing robot raises its front barrier blocking straight ahead; a stout armored fighter blinks in a short amber flash straight behind the shield wall and hammers a crisp backstab blow to the exposed glowing power core on the robot's back, triggering a dramatic stagger recoil.",
  },
  {
    id: "blink-lexi-volt-shieldbreak",
    creatureA: "Fault Tracer Lexi",
    creatureB: "Barrier Sentinel",
    family: "biped",
    action: "ranged-water-jet",
    movesets: ["aim-telegraph", "ranged-water-jet", "shock-discharge"],
    transitionsTo: ["slash-combo"],
    pairsWith: ["defensive-curl-block"],
    prompt: "Side-view 2D arcade combat study on clean pale studio backdrop, 9:16 framing: an agile purple-accented fighter aims a sleek volt blade-pistol forward, fires a razor-bright electric piercing bolt straight into an enemy's shimmering cyan energy shield causing the shield to shatter outward in crisp glass-like spark shards while staggering the enemy open.",
  },
  {
    id: "blink-lexi-m09-tether-chain",
    creatureA: "Fault Tracer Lexi",
    creatureB: "Twin Bots",
    family: "biped",
    action: "shock-discharge",
    movesets: ["hover-glide", "shock-discharge", "slash-combo"],
    transitionsTo: ["blink-dash-evade"],
    pairsWith: ["hit-recoil"],
    prompt: "Side-view 2D arcade combat study on clean light backdrop, 9:16 framing: a nimble female fighter steps forward while a small hovering moth-like drone above her shoulder fires a crisp violet electric arc tether into the nearest robot, jumping automatically to a second robot behind it in a snappy chain-lightning silhouette.",
  },
  {
    id: "blink-miller-rail-ember-beam",
    creatureA: "Arc Weaver Dr. Miller",
    creatureB: "Mech Squad",
    family: "biped",
    action: "ranged-water-jet",
    movesets: ["aim-telegraph", "ranged-water-jet", "hit-recoil"],
    transitionsTo: ["alert-idle"],
    pairsWith: ["hit-recoil"],
    prompt: "Side-view 2D action game choreography reference on clean light studio backdrop, 9:16 framing: a scientist-warrior in a billowing coat braces feet wide holding a glowing gold-amber rail-cutter weapon, pauses half a beat charging bright muzzle rings, fires a long piercing horizontal beam across the frame knocking back two lined-up bots while absorbing sharp shoulder recoil.",
  },
  {
    id: "blink-miller-capacitor-pulse",
    creatureA: "Arc Weaver Dr. Miller",
    creatureB: "Attacking Bot",
    family: "biped",
    action: "shock-discharge",
    movesets: ["hit-recoil", "shock-discharge", "victory-flare"],
    transitionsTo: ["alert-idle"],
    pairsWith: ["ballistic-lunge"],
    prompt: "Side-view 2D action game choreography reference on clean pale backdrop, 9:16 framing: an attacking robot lunges into a scientist-warrior; at the exact instant of impact a bright golden capacitor dome bursts radially outward from the warrior's chest blasting the robot backward while the warrior snaps upright into a defiant recovery stance.",
  },
  {
    id: "blink-lightning-rod-execute",
    creatureA: "Agile Sword Heroine",
    creatureB: "Exposed Red-Leak Bot",
    family: "biped",
    action: "paired-clash",
    movesets: ["aim-telegraph", "blink-dash-evade", "paired-clash"],
    transitionsTo: ["victory-flare"],
    pairsWith: ["hit-recoil"],
    prompt: "Side-view 2D arcade finisher study on clean flat studio backdrop, 9:16 framing: a damaged robot leans hunched sparking red oil leaks across its chest; a coiled sword heroine holds aim locking a bright cyan lightning-rod tether line onto the leak, then streaks instantaneously across the frame straight through the robot in an explosive crisp execution slash pausing one beat in heroic crouch behind it.",
  },
  {
    id: "blink-precision-fold-decoy",
    creatureA: "Agile Sword Heroine",
    creatureB: "Charging Bot",
    family: "biped",
    action: "evade-dart",
    movesets: ["blink-dash-evade", "evade-dart", "slash-combo"],
    transitionsTo: ["slash-combo"],
    pairsWith: ["charger-bull-rush"],
    prompt: "Side-view 2D arcade choreography study on clean light backdrop, 9:16 framing: a charging bot rushes toward a heroine; she executes a crisp short-hop blink sideways leaving a frosty translucent cyan afterimage decoy right where she stood; the bot slams into the decoy freezing briefly in shock as she steps forward safely to counter.",
  },
  {
    id: "blink-stumble-vs-recover",
    creatureA: "Agile Sword Heroine",
    creatureB: "Intact Armored Bot",
    family: "biped",
    action: "hit-recoil",
    movesets: ["ballistic-lunge", "hit-recoil", "alert-idle"],
    transitionsTo: ["alert-idle"],
    pairsWith: ["defensive-curl-block"],
    prompt: "Side-view 2D arcade feedback study on clean pale backdrop, 9:16 framing: a sword heroine dashes head-first into an intact heavily armored robot's chest plate, bounces cleanly backward in a dramatic comical stumble recoil waving arms for balance, lands skidding one foot back before snapping quickly back into alert combat stance.",
  },
  {
    id: "blink-drop-fracture-slam",
    creatureA: "Agile Sword Heroine",
    creatureB: "Two Ground Bots",
    family: "biped",
    action: "aerial-dive-slash",
    movesets: ["hopper-leap", "aerial-dive-slash", "shock-discharge"],
    transitionsTo: ["alert-idle"],
    pairsWith: ["hit-recoil"],
    prompt: "Side-view 2D arcade action study on clean light studio backdrop, 9:16 framing: a nimble fighter falls straight down from high mid-air driving knees and blade hard into the floor between two robots; a sharp crisp circular fracture shockwave blasts outward cracking floor dust upward and knocking both robots staggering off-balance.",
  },
  {
    id: "blink-domino-wall-slam",
    creatureA: "Hull Breacher Arthur",
    creatureB: "Row of Two Bots",
    family: "biped",
    action: "charger-bull-rush",
    movesets: ["heavy-telegraph-slam", "hit-recoil", "paired-clash"],
    transitionsTo: ["victory-flare"],
    pairsWith: ["hit-recoil"],
    prompt: "Side-view 2D arcade physics study on clean pale backdrop, 9:16 framing: an armored brawler lands a heavy horizontal punch launching the first robot flying backward cleanly colliding squarely into a second robot behind it in a crisp domino chain reaction, slamming both flat against a plain vertical concrete wall with dust burst.",
  },
  {
    id: "blink-updraft-vent-glide",
    creatureA: "Agile Sword Heroine",
    creatureB: "Floor Vent",
    family: "biped",
    action: "aerial-glide",
    movesets: ["hopper-leap", "aerial-glide", "wing-flare-brake"],
    transitionsTo: ["aerial-dive-slash"],
    pairsWith: [],
    prompt: "Side-view 2D platformer movement reference on clean pale studio grid, 9:16 framing: a sword heroine steps onto a glowing floor air-vent sending crisp white updraft ribbons rising; she pops smoothly upward, flares her coat and energy rig wide into a graceful forward horizontal glide across the frame, then tucks landing softly.",
  },
  {
    id: "blink-sky-blink-intercept",
    creatureA: "Agile Sword Heroine",
    creatureB: "Hovering Flyer Bot",
    family: "avian",
    action: "aerial-intercept",
    movesets: ["hopper-leap", "aerial-intercept", "blink-dash-evade"],
    transitionsTo: ["wing-flare-brake"],
    pairsWith: ["hover-glide"],
    prompt: "Side-view 2D arcade aerial combat study on clean sky-grey studio backdrop, 9:16 framing: a hovering winged security drone floats high; a fighter leaps upward from ground, pauses locking on diagonally, blinks instantaneously up through the drone in a blazing cyan streak knocking sparks and feathers of metal debris, then banks down landing smoothly.",
  },
  {
    id: "blink-overpass-drop-combo",
    creatureA: "Agile Sword Heroine",
    creatureB: "Patrol Robot",
    family: "biped",
    action: "aerial-dive-slash",
    movesets: ["aerial-glide", "blink-dash-evade", "slash-combo"],
    transitionsTo: ["victory-flare"],
    pairsWith: ["hit-recoil"],
    prompt: "Side-view 2D arcade combo study on clean pale backdrop, 9:16 framing: a heroine glides horizontally across upper frame above a patrolling robot, blinks diagonally downward straight behind the robot executing a swift landing cleave that launches sparks upward and spins cleanly back to ready guard.",
  },
  {
    id: "blink-boss-mrdata-spiral",
    creatureA: "Steward Boss Mech",
    creatureB: "Agile Sword Heroine",
    family: "mech",
    action: "shock-discharge",
    movesets: ["aim-telegraph", "shock-discharge", "evade-dart"],
    transitionsTo: ["alert-idle"],
    pairsWith: ["blink-dash-evade"],
    prompt: "Side-view 2D arcade boss attack reference on clean pale studio backdrop, 9:16 framing: a tall imposing hovering mechanical steward boss spins its torso flaring glowing magenta core rings, firing sweeping spiral arcs of bright orb projectiles across the room while a nimble defender weaves and hops cleanly through the pattern.",
  },
  {
    id: "blink-boss-stagger-expose",
    creatureA: "Steward Boss Mech",
    creatureB: "Agile Sword Heroine",
    family: "mech",
    action: "hit-recoil",
    movesets: ["hit-recoil", "defensive-curl-block", "closeup-react"],
    transitionsTo: ["heavy-telegraph-slam"],
    pairsWith: ["slash-combo"],
    prompt: "Side-view 2D arcade boss phase-break reference on clean light studio backdrop, 9:16 framing: a towering armored mech boss takes a sharp hit, its poise shield cracks in crisp orange flashes, the boss drops heavily to one knee venting thick white steam with its chest core blinking exposed red for a dramatic vulnerable opening.",
  },
  {
    id: "blink-barrel-chain-explosion",
    creatureA: "Red Industrial Barrel",
    creatureB: "Nearby Bots",
    family: "vfx",
    action: "vfx-burst",
    movesets: ["vfx-burst", "hit-recoil"],
    transitionsTo: [],
    pairsWith: ["slash-combo"],
    prompt: "Side-view 2D arcade physics VFX study on clean pale grey studio floor, 9:16 framing: a red warning hazard barrel takes a crisp spark hit, flashes bright yellow bulging briefly for anticipation, then detonates in a bold comic-ink fiery explosion mushroom cloud with clean expanding shockwave ring that lifts and knocks a nearby barrel into a second pop.",
  },
  {
    id: "blink-forge-anvil-temper",
    creatureA: "Artisan Hammer",
    creatureB: "Glowing Forge Anvil",
    family: "vfx",
    action: "heavy-telegraph-slam",
    movesets: ["heavy-telegraph-slam", "vfx-burst"],
    transitionsTo: [],
    pairsWith: [],
    prompt: "Side-view 2D arcade UI/prop vignette study on clean dark-neutral backdrop, 9:16 framing: a glowing blue-white forged blade rests atop a chunky steel industrial anvil; a heavy hammer arcs smoothly overhead and strikes sharply downward releasing a gorgeous radial fan of crisp golden comic sparks and shimmering upgrade glow.",
  },
];

const BLINK_ROSTER = [
  ...CHOREOGRAPHY_ROSTER.filter((e) => BLINK_EXISTING_IDS.includes(e.id)),
  ...BLINK_EXTRA_STUDIES,
];

const ALL_ROSTERS_COMBINED = (() => {
  const seen = new Set();
  const out = [];
  for (const e of [...CHOREOGRAPHY_ROSTER, ...BLINK_ROSTER]) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out;
})();

function selectRoster(name = "all") {
  const k = String(name || "all").toLowerCase();
  if (k === "blink") return BLINK_ROSTER;
  if (k === "nature") return CHOREOGRAPHY_ROSTER.filter((e) => !e.id.startsWith("blink-"));
  return ALL_ROSTERS_COMBINED;
}

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith("--")) continue;
    const key = k.slice(2);
    const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    out[key] = val;
  }
  return out;
}

function selectPendingEntries({ roster = CHOREOGRAPHY_ROSTER, outRoot = DEFAULT_OUT_ROOT, only = null, limit = 0 } = {}) {
  const onlySet = only
    ? new Set(String(only).split(",").map((s) => s.trim()).filter(Boolean))
    : null;
  let pending = roster.filter((entry) => {
    if (onlySet && !onlySet.has(entry.id)) return false;
    const profilePath = path.join(outRoot, entry.id, "director-profile.json");
    return !fs.existsSync(profilePath);
  });
  if (limit > 0) pending = pending.slice(0, limit);
  return pending;
}

function canAffordNextClip(budgetStatus, { reservedUsd = 0, estimateUsd = 0.35, minRemainingUsd = 0.32 } = {}) {
  if (!budgetStatus) return false;
  if (budgetStatus.monthlyBudgetUsd <= 0) return true;
  const remaining = Number(budgetStatus.remainingUsd);
  if (!Number.isFinite(remaining)) return true;
  const effectiveRemaining = remaining - reservedUsd;
  return effectiveRemaining >= Math.max(estimateUsd, minRemainingUsd) - 1e-6;
}

function writeIndex(outRoot, roster) {
  fs.mkdirSync(outRoot, { recursive: true });
  const completed = [];
  let totalCostUsd = 0;
  for (const entry of roster) {
    const profilePath = path.join(outRoot, entry.id, "director-profile.json");
    if (!fs.existsSync(profilePath)) continue;
    try {
      const prof = JSON.parse(fs.readFileSync(profilePath, "utf8"));
      const cost = Number(prof.costUsd) || 0;
      totalCostUsd += cost;
      completed.push({
        id: entry.id,
        creatureA: entry.creatureA,
        creatureB: entry.creatureB,
        family: entry.family,
        action: entry.action,
        movesets: entry.movesets,
        refId: prof.refId || null,
        costUsd: cost || null,
        contactAtSec: prof.interactionProfile && prof.interactionProfile.contactAtSec,
        clashWindow: prof.interactionProfile && prof.interactionProfile.clashWindow,
        profilePath,
        posesPng: prof.posesPng || path.join(outRoot, entry.id, "omni-ref-poses.png"),
        createdAt: prof.createdAt || null,
      });
    } catch {}
  }
  const index = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    rosterTotal: roster.length,
    completedCount: completed.length,
    totalCostUsd: Number(totalCostUsd.toFixed(4)),
    entries: completed,
  };
  const tmp = path.join(outRoot, `index.json.tmp-${process.pid}-${Date.now()}`);
  fs.writeFileSync(tmp, JSON.stringify(index, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, path.join(outRoot, "index.json"));
  return index;
}

async function runWithBackoff(fn, { maxRetries = 2 } = {}) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fn();
    if (res.ok) return res;
    const reason = String(res.fallbackReason || "");
    if (/budget_exceeded|missing_prompt|omni_client_unavailable/i.test(reason)) return res;
    if (/429|rate.?limit|quota|resource_exhausted|timeout/i.test(reason) && attempt < maxRetries) {
      const waitMs = 30000 * Math.pow(2, attempt);
      console.log(`[backoff] transient error (${reason}); waiting ${waitMs / 1000}s before retry ${attempt + 1}/${maxRetries}`);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    return res;
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const outRoot = path.resolve(String(args.out || DEFAULT_OUT_ROOT));
  const dataDir = path.resolve(String(args["data-dir"] || DEFAULT_DATA_DIR));
  const limit = Number(args.limit) || 0;
  const rosterName = String(args.roster || "all").toLowerCase();
  const activeRoster = selectRoster(rosterName);
  const delaySec = Math.max(0, Number(args["delay-sec"]) || 0);
  const concurrency = Math.max(1, Math.min(3, Number(args.concurrency) || 2));
  const dryRun = Boolean(args["dry-run"]);
  const estimateUsd = Number(args["estimate-usd"]) || 0.35;

  const veoClient = createVeoClient({ dataDir });
  const status = veoClient.getStatus();
  const pending = selectPendingEntries({ roster: activeRoster, outRoot, only: args.only, limit });

  console.log(JSON.stringify({
    mode: dryRun ? "dry-run" : "live",
    roster: rosterName,
    delaySec,
    dataDir,
    outRoot,
    configured: status.configured,
    keyHint: status.keyHint,
    defaultModel: status.defaultModel,
    budget: status.budget,
    rosterTotal: activeRoster.length,
    pendingCount: pending.length,
    concurrency,
  }, null, 2));

  if (dryRun) {
    console.log("Pending IDs:", pending.map((p) => p.id).join(", "));
    return;
  }
  if (!status.configured) {
    console.error(`ERROR: Gemini API key not configured in ${dataDir}/.veo-config.json`);
    process.exit(1);
  }

  const motionRefLib = createMotionReferenceLibrary({ rootDir: path.join(dataDir, "motion-references") });
  fs.mkdirSync(outRoot, { recursive: true });

  let idx = 0;
  let inFlightReserved = 0;
  let succeeded = 0;
  let failed = 0;
  let consecutive429 = 0;
  let stopReason = null;

  async function worker(workerId) {
    while (!stopReason) {
      const budget = veoClient.getBudgetStatus({ estimateUsd });
      if (!canAffordNextClip(budget, { reservedUsd: inFlightReserved, estimateUsd, minRemainingUsd: 0.32 })) {
        stopReason = `budget_cap_reached (remaining=$${budget.remainingUsd}, reserved=$${inFlightReserved.toFixed(2)})`;
        break;
      }
      if (idx >= pending.length) break;
      const entry = pending[idx++];
      inFlightReserved += estimateUsd;
      const entryDir = path.join(outRoot, entry.id);
      const t0 = Date.now();
      console.log(`[w${workerId}] START ${entry.id} (${entry.creatureA} vs ${entry.creatureB}) | remaining=$${budget.remainingUsd}`);
      try {
        const res = await runWithBackoff(() =>
          generateOmniDirectorReference({
            prompt: entry.prompt,
            creatureA: entry.creatureA,
            creatureB: entry.creatureB,
            action: entry.action,
            durationSeconds: entry.durationSeconds || 5,
            aspectRatio: entry.aspectRatio || "9:16",
            resolution: "720p",
            speciesA: entry.family,
            outDir: entryDir,
            veoClient,
            motionRefLib,
          })
        );
        if (res && res.ok) {
          consecutive429 = 0;
          const prof = JSON.parse(fs.readFileSync(res.profilePath, "utf8"));
          prof.id = entry.id;
          prof.creatureA = entry.creatureA;
          prof.creatureB = entry.creatureB;
          prof.family = entry.family;
          prof.action = entry.action;
          prof.movesets = entry.movesets;
          prof.transitionsTo = entry.transitionsTo;
          prof.pairsWith = entry.pairsWith;
          fs.writeFileSync(res.profilePath, JSON.stringify(prof, null, 2) + "\n", "utf8");
          succeeded += 1;
          const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
          console.log(`[w${workerId}] OK    ${entry.id} in ${elapsed}s | cost=$${prof.costUsd} | refId=${prof.refId}`);
          writeIndex(outRoot, ALL_ROSTERS_COMBINED);
          if (delaySec > 0 && idx < pending.length) {
            await new Promise((r) => setTimeout(r, delaySec * 1000));
          }
        } else {
          failed += 1;
          const reason = res ? res.fallbackReason : "unknown_error";
          console.error(`[w${workerId}] FAIL  ${entry.id}: ${reason}`);
          if (/429|rate.?limit|quota|resource_exhausted/i.test(String(reason))) {
            consecutive429 += 1;
            if (consecutive429 >= 3) {
              stopReason = "google_rate_limit_429";
              break;
            }
          }
          if (/403|401|api key|permission|billing|not found.*model/i.test(String(reason))) {
            stopReason = `fatal_api_error: ${reason}`;
            break;
          }
        }
      } catch (err) {
        failed += 1;
        console.error(`[w${workerId}] ERROR ${entry.id}: ${err && err.message ? err.message : err}`);
      } finally {
        inFlightReserved = Math.max(0, inFlightReserved - estimateUsd);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i + 1)));
  const finalIndex = writeIndex(outRoot, ALL_ROSTERS_COMBINED);
  const finalBudget = veoClient.getBudgetStatus();
  console.log(JSON.stringify({
    ok: failed === 0 || succeeded > 0,
    roster: rosterName,
    succeeded,
    failed,
    stopReason: stopReason || "roster_complete",
    totalCompleted: finalIndex.completedCount,
    totalCostUsd: finalIndex.totalCostUsd,
    finalBudget,
    indexPath: path.join(outRoot, "index.json"),
  }, null, 2));
}

export { CHOREOGRAPHY_ROSTER, BLINK_ROSTER, ALL_ROSTERS_COMBINED, selectRoster, selectPendingEntries, canAffordNextClip };

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
