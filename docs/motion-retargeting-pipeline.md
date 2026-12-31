# MotionSkeletonClip v2 — Joint-for-Joint Retargeting Pipeline

Pocket Cloud Video Studio and **Blink the End** share a single, scrub-safe, multi-species skeleton clip format (`*.motion.json`, `schemaVersion: 2`) for accurate joint-for-joint motion matching and direct retargeting across humans, mechs, insects, quadrupeds, flyers, and amphibians.

## Architecture Overview

1. **Canonical Schema (`lib/motion-skeleton-clip.js`)**
   - Coordinate frame: side-view facing `+X` (right), `+Y` down.
   - `upperDeg`: angle from straight down (`+Y`), positive forward (`+X`).
   - `lowerDeg`: hinge angle relative to upper segment (negative = backward knee flexion; positive = forward elbow flexion).
   - `torso`: `pitchDeg`, `bobNorm` (body-height normalized), `spineArchDeg`, `headCounterPitchDeg`, `squashX`, `squashY`.
   - `contacts`: per-bone `boolean[]` ground-contact flags.
   - Includes `validateMotionClip`, `sampleMotionClip`, `makeLoopSeamless`, and user/bundled clip loading.

2. **Real Motion Importers**
   - **Local MediaPipe Pose Landmarker (`lib/pose-skeleton-extractor.js`)**: Runs inside headless Playwright Chromium using `@mediapipe/tasks-vision` WASM cached under `~/.cluster/data/video-studio/models/mediapipe/`. Extracts 33 landmarks from any side-view video clip without requiring GPU host connectivity or Python `cv2`/`mediapipe`. Gracefully degrades with `{ ok: false, fallbackReason }` when offline.
   - **Zero-Dep BVH 3D-to-2D Importer (`lib/bvh-mocap-importer.js`)**: Parses standard `HIERARCHY`/`MOTION` `.bvh` files (CMU, Mixamo, Blender), evaluates 3D FK per frame, projects onto orthogonal side-view, detects foot contacts, and emits validated `MotionSkeletonClip v2`.

3. **StageKit Direct Retargeting & Overlay (`public/vendor/stage-kit.js`)**
   - `StageKit.sampleMotionClip(clip, tSec, opts)` & `StageKit.stepMotionClip(creature, clip, tSec, opts)`: Direct FK angle retargeting with `restUpperDeg` / `restLowerRelDeg` compensation, parent-bone inheritance compensation, secondary scarf/tail spring lag, and analytical foot-grounding anchor.
   - `creature.lastSkeleton` & `getActorMotionSample().skeleton`: Records live world-space `rootWorld`, `hingeWorld`, `tipWorld`, `upperDeg`, `lowerDeg`, `inContact`, and `minFootGapPx` per frame.
   - `StageKit.renderSkeletonOverlay(...)`: Renders cyan (`LIVE`) vs dashed green (`REF`) skeleton + yellow contact dots when `?debugSkeleton=1` is appended to any stage preview URL.

4. **MotionFit v2 & Grounding Guard (`lib/motion-fit-scorer.js`, `lib/physics-fluidity.js`)**
   - `scoreSkeletonMotionFit(refClip, rigSkeletonSamples, opts)`:
     - 40% per-joint RMSE + Pearson correlation
     - 25% per-foot contact accuracy + grounded `footGap` error
     - 20% CoM pitch/bob/rhythm consistency
     - 15% physics fluidity regularizer + hard violation penalties
   - `scoreMotionFit(...)` automatically dispatches to `scoreSkeletonMotionFit` when given a v2 clip + skeleton array.
   - `vis-floating-crouch` (`severity: "fail"`): Flags grounded actors hovering `> 16px` above `floorY` across `>= 40%` of non-airborne frames.

5. **16-Clip Bundled Multi-Species Library (`assets/motion-clips/`)**
   - Built reproducibly by `node apps/video-studio/scripts/build-motion-clip-library.mjs`:
     - **Human (6):** `human-idle`, `human-walk`, `human-sprint`, `human-jump-glide`, `human-slash-combo`, `human-blink-dash`
     - **Mech (2):** `mech-walk`, `mech-heavy-stomp`
     - **Hexapod/Bug (3):** `bug-tripod-scurry`, `bug-cautious-creep`, `bug-alert-rear`
     - **Quadruped (3):** `quadruped-walk`, `quadruped-trot`, `quadruped-gallop`
     - **Raptor/Hopper (2):** `raptor-wingbeat-glide`, `hopper-crouch-leap`

6. **REST API (`server.js`)**
   - `GET /api/motion-clips[?family=&action=]`
   - `GET /api/motion-clips/:clipId`
   - `POST /api/motion-clips/import-bvh`
   - `POST /api/motion-clips/extract-pose`

7. **Blink the End Shared Runtime (`apps/blink-breaker/public/js/rig-25d.js`)**
   - Splits painted limb atlas at `splitV = 0.50` with ~4% rounded overlap (`drawHingedPart`) so knees and elbows genuinely bend in live gameplay.
   - Loads shared `.motion.json` clips from `./assets/motion-clips/` with synchronous procedural fallback while fetching.

## Verification & Visual Audit

```bash
node apps/video-studio/scripts/build-motion-clip-library.mjs
node apps/video-studio/scripts/train-skeleton-retarget-loop.mjs /tmp/retarget-audit
node --test apps/video-studio/test/skeleton-retargeting.test.js
```

Target thresholds for every cross-species scene in `locomotion-biomechanics-lab`:
- Mean joint RMSE `< 10°`
- Mean joint correlation `> 0.85`
- Grounded `footGap <= 5px`
- `vis-floating-crouch = 0`, hard violations `= 0`
