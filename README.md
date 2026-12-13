# Pocket Cloud Video Studio

Flexible, self-hosted agentic YouTube video creation pipeline featuring local GPU expressive voice cloning (Chatterbox TTS + F5-TTS), inline emotional delivery markup, animated 2.5D depth-parallax & Three.js/Godot 4 3D visuals, automated consistency auditing, Waymark Content Workbench sync, and YouTube Data API v3 auto-publishing.

Part of the Pocket Cloud heterogeneous cluster ecosystem alongside Waymark.

## Features

- **Expressive Local Voice Cloning:** Zero-cloud Chatterbox + F5-TTS voice cloning (`POST /api/voices`) with inline delivery tags (`[curious]`, `[excited]`, `[passionate]`, `[warm]`, `[serious]`, `[sad]`, `[pause 0.35s]`), Whisper word-level alignment, and pronunciation mapping.
- **Voice & Story Consistency Enforcement:** `voiceLock`, `styleLock`, and per-scene `storyBeat` intent guards plus a built-in pre-flight & post-render **Consistency Auditor** (DSP F0 pitch drift, RMS loudness jumps, Whisper ASR transcript recall, and visual frame checks).
- **Rich Visual Engines:** 2.5D Three.js GLSL depth-parallax artwork (`parallax-art`), beveled 3D device/server stages (`scene-3d`), remote Godot 4 headless Movie Maker renders (`godot-3d`), animated app walkthroughs (`app-stage`), and multi-beat `broll-sequence` montages with procedural SFX and sidechain-ducked music.
- **YouTube Auto-Flow & Promo Links:** Reuses local Google OAuth credentials with automatic callback capture + manual URL/code paste fallback, automatically appends chapters and project/blog/repo links, and supports live post-upload metadata updates (`PATCH /api/projects/:id/publish/youtube`).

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
