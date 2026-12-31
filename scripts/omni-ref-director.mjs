#!/usr/bin/env node

/**
 * CLI: Omni Reference Director — derive deterministic camera & inter-sprite
 * choreography profiles + 6-frame pose sheet from a 1-clip Omni study OR an
 * existing free motion reference video.
 *
 * Usage:
 *   # Free offline analysis from an existing motion reference:
 *   node apps/video-studio/scripts/omni-ref-director.mjs --ref-id <id> --out <dir>
 *
 *   # Live 1-clip Omni choreography study (~$0.26, budget-capped):
 *   node apps/video-studio/scripts/omni-ref-director.mjs --generate \
 *     --prompt "..." --creature-a "Mouse" --creature-b "Scorpion" \
 *     [--cel-a grasshopper-mouse] [--cel-b bark-scorpion] --out <dir>
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  extractCameraAndInteractionTrack,
  extractPoseStripFromClip,
  generateOmniDirectorReference,
} = require("../lib/omni-ref-director");
const { createMotionReferenceLibrary } = require("../lib/motion-reference-library");
const { createVeoClient } = require("../lib/veo-client");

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

async function main() {
  const args = parseArgs(process.argv);
  const outDir = path.resolve(String(args.out || path.join(os.tmpdir(), "omni-director-out")));
  fs.mkdirSync(outDir, { recursive: true });
  const motionRefLib = createMotionReferenceLibrary();

  if (args.generate) {
    const dataDir = process.env.VIDEO_STUDIO_DATA_DIR || path.join(os.homedir(), ".cluster", "data", "video-studio");
    const veoClient = createVeoClient({ dataDir });
    const res = await generateOmniDirectorReference({
      prompt: String(args.prompt || ""),
      creatureA: String(args["creature-a"] || ""),
      creatureB: String(args["creature-b"] || ""),
      action: String(args.action || "clash"),
      durationSeconds: Number(args.duration) || 5,
      aspectRatio: String(args.aspect || "9:16"),
      celAId: String(args["cel-a"] || ""),
      celBId: String(args["cel-b"] || ""),
      speciesA: String(args["species-a"] || "quadruped"),
      speciesB: String(args["species-b"] || "arachnid"),
      outDir,
      veoClient,
      motionRefLib,
    });
    console.log(JSON.stringify(res, null, 2));
    if (!res.ok) process.exitCode = 2;
    return;
  }

  const refId = String(args["ref-id"] || "").trim();
  if (!refId) {
    console.error("Usage: omni-ref-director.mjs (--ref-id <id> | --generate --prompt '...') --out <dir>");
    process.exit(1);
  }
  const ref = motionRefLib.getReference(refId);
  if (!ref || !ref.meta) {
    console.error(`Motion reference '${refId}' not found`);
    process.exit(1);
  }
  const clipPath = motionRefLib.getClipPath(refId);
  const track = extractCameraAndInteractionTrack(ref.curves, ref.meta);
  const posesPng = extractPoseStripFromClip(clipPath, path.join(outDir, "omni-ref-poses.png"), {
    title: `Choreography Reference — ${ref.meta.label || refId}`,
  });
  const profile = {
    version: 1,
    source: "motion-reference",
    refId,
    clipPath,
    posesPng,
    ...track,
    createdAt: new Date().toISOString(),
  };
  const profilePath = path.join(outDir, "director-profile.json");
  fs.writeFileSync(profilePath, JSON.stringify(profile, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ ok: true, profilePath, posesPng, clipPath, profile }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
