#!/usr/bin/env node
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const os = require("os");
const path = require("path");
const { createMotionReferenceLibrary } = require("../lib/motion-reference-library");

const DEFAULT_DATA_DIR = process.env.VIDEO_STUDIO_DATA_DIR || path.join(os.homedir(), ".cluster", "data", "video-studio");

const REAL_WORLD_REFS = [
  {
    key: "real-human-run",
    label: "Real World Ref — Human Run Cycle (Side View)",
    creature: "Human Athlete",
    action: "run",
    family: "hero_humanoid_25d",
    sources: [
      { url: "https://www.youtube.com/watch?v=juqEfqPrmng", trimStartSec: 2, trimEndSec: 7 },
      { url: "https://www.youtube.com/watch?v=Jd8Jijb7jZY", trimStartSec: 4, trimEndSec: 9 },
    ],
  },
  {
    key: "real-human-walk",
    label: "Real World Ref — Human Walk Cycle (Muybridge Side View)",
    creature: "Human",
    action: "walk",
    family: "hero_humanoid_25d",
    sources: [
      { url: "https://www.youtube.com/watch?v=h124ZNjlFeE", trimStartSec: 2, trimEndSec: 7 },
      { url: "https://www.youtube.com/watch?v=XqQj-3fzpc0", trimStartSec: 0, trimEndSec: 5 },
    ],
  },
  {
    key: "real-robot-walk",
    label: "Real World Ref — Robot Walk Cycle (Side View)",
    creature: "Humanoid Robot",
    action: "mech-walk",
    family: "hero_humanoid_25d",
    sources: [
      { url: "https://www.youtube.com/watch?v=UWtptalYIoU", trimStartSec: 0, trimEndSec: 4 },
      { url: "https://www.youtube.com/watch?v=jO33PtD35jI", trimStartSec: 2, trimEndSec: 7 },
    ],
  },
  {
    key: "real-bug-tripod",
    label: "Real World Ref — Beetle Tripod Gait",
    creature: "Beetle",
    action: "tripod-walk",
    family: "hexapod",
    sources: [
      { url: "https://www.youtube.com/watch?v=v-xEz-U4b6o", trimStartSec: 12, trimEndSec: 17 },
      { url: "https://www.youtube.com/watch?v=IHEYBvriv2I", trimStartSec: 4, trimEndSec: 9 },
    ],
  },
  {
    key: "real-quadruped-gallop",
    label: "Real World Ref — Horse Gallop (Muybridge 1878)",
    creature: "Horse",
    action: "gallop",
    family: "quadruped",
    sources: [
      { url: "https://www.youtube.com/watch?v=IEqccPhsqgA", trimStartSec: 2, trimEndSec: 7 },
      { url: "https://www.youtube.com/watch?v=heRuLp7CyTM", trimStartSec: 3, trimEndSec: 8 },
    ],
  },
];

async function main() {
  const force = process.argv.includes("--force");
  const lib = createMotionReferenceLibrary({ dataDir: DEFAULT_DATA_DIR });
  const existing = lib.listReferences();
  const results = [];

  for (const spec of REAL_WORLD_REFS) {
    const prev = existing.find((m) => Array.isArray(m.tags) && m.tags.includes("biomechanics") && m.tags.includes(spec.key));
    if (prev && !force) {
      console.log(`SKIP existing: ${spec.key} (${prev.id})`);
      results.push({ key: spec.key, id: prev.id, skipped: true });
      continue;
    }
    if (prev && force) {
      lib.deleteReference(prev.id);
    }

    let imported = null;
    let lastErr = null;
    for (const src of spec.sources) {
      try {
        console.log(`IMPORTING ${spec.key} from ${src.url} [${src.trimStartSec}s..${src.trimEndSec}s]...`);
        const out = await lib.importMotionReference({
          sourceType: "url",
          url: src.url,
          trimStartSec: src.trimStartSec,
          trimEndSec: src.trimEndSec,
          label: spec.label,
          creature: spec.creature,
          action: spec.action,
          family: spec.family,
          license: "Reference study only (YouTube)",
          tags: ["biomechanics", "real-world", spec.key],
          sampleFps: 15,
        });
        imported = { ...out, url: src.url };
        break;
      } catch (err) {
        lastErr = err;
        console.warn(`  RETRY fallback for ${spec.key}: ${err.message}`);
      }
    }

    if (!imported) {
      console.error(`FAILED ${spec.key}: ${lastErr ? lastErr.message : "unknown"}`);
      results.push({ key: spec.key, ok: false, error: lastErr ? lastErr.message : "failed" });
      continue;
    }

    const s = (imported.curves && imported.curves.summary) || {};
    console.log(
      `  OK ${spec.key} -> ${imported.meta.id} | dur=${imported.meta.durationSec}s ` +
      `hz=${s.dominantHz} bob=${s.bobAmpNorm} squash=${s.squashAmp} pitch=${s.pitchAmpDeg} duty=${s.dutyRatio}`
    );
    results.push({ key: spec.key, ok: true, id: imported.meta.id, url: imported.url, summary: s });
  }

  console.log(`\nDONE: ${results.filter((r) => r.ok || r.skipped).length}/${REAL_WORLD_REFS.length} real-world biomechanics refs ready.`);
  if (results.some((r) => r.ok === false)) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
