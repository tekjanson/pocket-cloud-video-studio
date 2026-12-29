# Pocket Cloud Video Studio

Flexible, self-hosted agentic YouTube video creation pipeline featuring local GPU expressive voice cloning (Chatterbox TTS + F5-TTS), inline emotional delivery markup, animated 2.5D depth-parallax & Three.js/Godot 4 3D visuals, automated consistency auditing, Waymark Content Workbench sync, and YouTube Data API v3 auto-publishing.

Part of the Pocket Cloud heterogeneous cluster ecosystem alongside Waymark.

## Features

- **Expressive Local Voice Cloning:** Zero-cloud Chatterbox + F5-TTS voice cloning (`POST /api/voices`) with inline delivery tags (`[curious]`, `[excited]`, `[passionate]`, `[warm]`, `[serious]`, `[sad]`, `[pause 0.35s]`), Whisper word-level alignment, and pronunciation mapping.
- **Voice & Story Consistency Enforcement:** `voiceLock`, `styleLock` (`visualFamily: "layered-2d-sprites"` default), and per-scene `storyBeat` intent guards plus a built-in pre-flight & post-render **Consistency Auditor** (DSP F0 pitch drift, RMS loudness jumps, Whisper ASR transcript recall, living-actor DOM checks, and visual frame checks).
- **Standard 2D Animation Pattern + Coupled Whole-Body Physics, Articulated Engine & Soul/Craft Mode:** Default **Universal 2.5D Living Animation + Protagonist Micro-Story + Whole-Body Physics & Multi-Layer Articulated IK Engine** (`lib/articulation-engine.js` with canonical anatomical Z-order `far < torso < spine-tail < near` & `vis-layer-z-inversion`, `lib/physics-coupling.js`, `lib/physics-fluidity.js` enforcing `vis-stiff-limb-stick`/`vis-limb-overextended`/`vis-limb-reverse-bend`, `lib/craft-soul-score.js` scoring 6 Goldilocks "soul" metrics `snappyTiming`, `tactileBoil`, `facialActing`, `overshootSettle`, `shotRhythm`, `focalReadability` and feeding `lib/video-learning-graph.js`, `lib/cute-paper-engine.js` reusable 2-creature Cute Paper-Cut VS stage & storyboard builder (`voice` schema for GTX 1070 Chatterbox, burned-in `shorts-pop` `captions`, zero 9:16 promo outro, multi-mood washes), `lib/paper-story-engine.js` reusable heartwarming Paper-Craft story Shorts builder (`paintedEyes`, `renderPaperSnowfall`, carried props, warm bloom swell), `scripts/anatomy-slicer.py` with curvature-aware elbow/knee fitting & `restBendDir`/`restKneeDeg`, optional GTX 1070 `scripts/gpu-lookdev.py`, `scripts/scene-slicer.py` with feathered `groundTufts` micro-foreground strips, `scripts/chroma-cutout.py`, `lib/rig-archetypes.js`, `lib/story-agents.js`, and `/vendor/stage-kit.js` single-canvas unified WebGL2 multi-layer skinning, hinge-crisp limb skinning, reach-budgeted 4-phase IK stride bending via `solveIK2Bone`/`stepArticulatedGait`, seamless thick-outline socket-cap blending & normal-bevel flattening, live backdrop light sampling via `createSceneLightSampler`/`sampleSceneLight` for black-level lifting/haze/edge softening, tight per-foot AO shadows via `stepFootShadows`, ground-locked unified `#worldStage` parallax with airborne-only depth shift & opt-in `occluderSwayPx`, Cute Expressive Paper-Cut Mode via `stepPaperCadence` 12–15fps on-2s + hit-stops / `stepOvershootSpring` / head-bone-pinned 6-state `stepExpression` (`jawDropMouth`, `celebrateSparkles`) / `renderComicSpeedLines` / `renderComicSteamBlast` / `renderComicCutawayBubble` / shader `u_boilStrength` + `u_paperRimStrength`, parent-bone rotation inheritance, volume-preserving squash-and-stretch, `stepWholeBodyPhysics` for ground/air/water, normal-map relighting, geodesic weights, `stepSpringChain`, uncoupled homeostatic life, live gaze tracking, and interactive world props), enforced by `life-rules.js` (`vis-rigid-torso-puppet`, `vis-unphysical-posture`, `vis-foot-skating`, `vis-disconnected-body-part`, `vis-actor-floating`, `vis-metronome-sync`, `vis-underanimated-cast`, `vis-aimless-character`, opt-in `enforceCraftSoul` → `vis-deadpan-pokerface`/`vis-wide-shot-monotony`/`vis-excessive-boil`). Paired with animated app walkthroughs (`app-stage`), Three.js 3D stages (`scene-3d`), remote Godot 4 renders (`godot-3d`), and procedural SFX + sidechain-ducked music.
- **YouTube Auto-Flow & Promo Links:** Reuses local Google OAuth credentials with automatic callback capture + manual URL/code paste fallback, automatically appends chapters and project/blog/repo links, and supports live post-upload metadata updates (`PATCH /api/projects/:id/publish/youtube`).
- **GitHub Repo → Video & Changelog Pipeline:** Inspects any public GitHub repository, release notes, and tag/commit compare diffs (`POST /api/github/inspect`, `POST /api/github/run`, `/api/github/watchlist`) to generate repo explainers (`overview`), video changelogs (`changelog`), hands-on tool coaching (`coach`), or multi-repo digests (`digest`).

## Quick Start

Zero third-party npm dependencies — runs on Node.js 20+ (Playwright Chromium + `ffmpeg`/`ffprobe` used when rendering video scenes):

```bash
npm start
npm test
```

Default HTTP server listens on `http://0.0.0.0:4700/video-studio/`.

## Environment Variables

- `PORT` — HTTP port (default `4700`)
- `BASE_PATH` — URL base path (default `/video-studio`)
- `GPU_HOST` — LAN/Tailscale IP or hostname of your GPU worker hosting Voice Clone (`:8881`), Kokoro (`:8880`), Whisper (`:8787`), and Godot Render (`:8882`)
- `VOICE_CLONE_URL` / `KOKORO_TTS_URL` / `WHISPER_URL` / `GODOT_RENDER_URL` — explicit service URLs overriding `GPU_HOST`
- `VIDEO_STUDIO_DATA` — project/cache directory (default `~/.cluster/data/video-studio`)
- `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET` — optional OAuth client credentials if not auto-discovered locally
