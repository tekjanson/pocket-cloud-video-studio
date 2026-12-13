"use strict";

const path = require("path");
const { loadShared } = require("./shared-loader");
const { createAgyClient } = loadShared("app-kit");

function createAgyBridge({
  clusterAgentUrl = "http://127.0.0.1:8080",
  localPort = 4700,
  basePath = "/video-studio",
  workspace = null,
} = {}) {
  const agy = createAgyClient({ clusterAgentUrl, workspace });

  async function startDraftFromRamble({ project, topic = "", ramble = "", style = "demo", format = "16:9", model = null } = {}) {
    const cleanTopic = String(topic || project.topic || project.title || "").trim();
    const cleanRamble = String(ramble || project.input || "").trim();
    const baseApi = `http://127.0.0.1:${localPort}${basePath}/api/projects/${encodeURIComponent(project.id)}`;

    const prompt = [
      `You are the Video Director inside Pocket Cloud Video Studio.`,
      `Turn the user's topic and raw ramble into a crisp, engaging YouTube storyboard and render v1.`,
      ``,
      `Project ID: ${project.id} (${project.title})`,
      `Target Format: ${format || project.format || "16:9"}`,
      `Style: ${style}`,
      `Files on disk:`,
      `- Storyboard JSON (SINGLE SOURCE OF TRUTH): ${project.storyboardPath}`,
      `- Raw input/ramble: ${project.inputPath}`,
      `- Assets directory: ${project.assetsDir}`,
      ``,
      `Topic: ${cleanTopic}`,
      `Ramble / Notes:`,
      cleanRamble || "(none provided)",
      ``,
      `Storyboard Schema Rules:`,
      `- JSON object: { version: 1, title, format: "${format || project.format || "16:9"}", fps: 30, styleLock: { theme: "dark-studio", visualFamily: "cinema-hardware", allowedVisualTypes: ["parallax-art","app-stage","broll-sequence"], accent: "#ef4444", secondaryAccent: "#38bdf8" }, voiceLock: { enforce: true, anchorSeed: 42, maxExagDelta: 0.25, maxSpeedDelta: 0.06, maxF0DriftSt: 2.5, maxLoudnessDriftDb: 2.8, maxEmotionChangesPerScene: 2, allowPitchShift: false }, voice: { mode: "cloned"|"kokoro", voiceId, engine: "chatterbox"|"f5tts", emotion: "passionate", speed: 1.0 }, music: { track: "ambient-tech.wav"|null, volumeDb: -24 }, captions: { burnIn: false }, thumbnail: { title, subtitle, accent: "#ef4444", badge, bgImage: "clean-art.jpg", bgSceneId }, scenes: [...] }`,
      `- Each scene: { id, chapter, emotion?: "passionate"|"excited"|"hype"|"curious"|"warm"|"serious"|"sad", storyBeat: { intent: "hook"|"problem"|"architecture"|"proof"|"solution"|"cta", expectedMood, visualSubject, keyTerms: [...] }, narration, pauseAfterSec: 0.4, transition: "cut"|"fade"|"smoothleft"|"dissolve"|"wipeleft"|"zoomin", visual: { type, ... } }`,
      `- Voice & Visual Consistency Rules:`,
      `  1) Keep voice chunk delivery natural and cohesive: never use manual [pitch ...] shifts when allowPitchShift is false, keep at most 1-2 mood shifts per scene with [pause 0.35s] at transitions, and match scene emotion to storyBeat.intent.`,
      `  2) Match EVERY visual directly to what the narrator is speaking in that exact moment (generate cohesive textless dark-studio macro images via image-generator for parallax-art or group beats in broll-sequence).`,
      `  3) Avoid jarring visual-style whiplash across scenes (stick to styleLock.allowedVisualTypes).`,
      `- Visual types:`,
      `  1) "parallax-art" with { src: "hero.jpg", kicker, title, subtitle } (2.5D GLSL depth-parallax artwork + bokeh + editorial typography — never put text inside the source image)`,
      `  2) "godot-3d" with { preset: "cluster-orbit"|"data-highway"|"studio-turntable"|"custom", kicker, title, subtitle, gdscript? } (Godot 4 3D GPU render on local GPU worker)`,
      `  3) "scene-3d" with { preset: "cluster-mesh"|"cad-turntable"|"data-wave", kicker, title, subtitle, glbPath? } (Three.js studio reflections, beveled phones & spinning-fan GPU monolith)`,
      `  4) "app-stage" with { url, label, steps: [{ action: "wait"|"smoothScroll"|"click"|"highlight"|"callout"|"zoom"|"dragOrbit", ... }] } (Screen-Studio 3D window + animated cursor & pointer callouts)`,
      `  5) "kinetic-stage" / "motion-html" with template "title"|"chapter"|"bullets"|"diagram"|"code"|"split"|"callout"|"outro" (+ optional bgImage)`,
      `  6) "web-capture" / "image" / "video-clip" / "broll-sequence"`,
      ``,
      `Instructions:`,
      `1. Write the complete storyboard to '${project.storyboardPath}' (or PUT ${baseApi}/storyboard).`,
      `   Make narration expressive, conversational, emotionally dynamic (never monotone!), and free of filler (~6-10 scenes).`,
      `   Use a clean textless bgImage (never a HUD-heavy frame) for thumbnail.bgImage when possible.`,
      `2. Trigger a draft build: curl -sf -X POST "${baseApi}/build" -H "Content-Type: application/json" -d '{"quality":"draft","note":"Initial AGY draft"}'`,
      `3. Run mandatory consistency audit: curl -sf -X POST "${baseApi}/audit" -H "Content-Type: application/json" -d '{}'`,
      `   Verify score >= 80 and failCount === 0 (fix any voice F0/loudness drift, ASR slur, or story-visual mismatch before finishing!).`,
      `4. Inspect the generated contact-sheet.png and thumbnail.png inside the newly created build folder under '${project.buildsDir}' using read_file.`,
      `5. Summarize the scene list, consistency audit score, duration, and visual checks.`,
    ].join("\n");

    const data = await agy.startChat({
      prompt,
      model: model || undefined,
      mode: "auto",
      source: "video-studio",
    });

    return {
      ok: true,
      projectId: project.id,
      runId: data.runId,
      agySessionId: data.sessionId || null,
    };
  }

  async function startFeedbackRevision({ project, notes = [], model = null } = {}) {
    const openNotes = (notes && notes.length ? notes : project.feedback || []).filter((n) => n.status === "open");
    if (!openNotes.length) {
      throw Object.assign(new Error("No open feedback notes to apply"), { statusCode: 400 });
    }
    const baseApi = `http://127.0.0.1:${localPort}${basePath}/api/projects/${encodeURIComponent(project.id)}`;
    const latestDir = project.latestBuild ? project.latestBuild.dir : project.buildsDir;
    const contactSheetPath = path.join(latestDir, "contact-sheet.png");

    const formattedNotes = openNotes
      .map((n) => `- [${n.id}] at ${n.timestampSec}s (scene: ${n.sceneId || "global"}, +${n.sceneOffsetSec || 0}s): "${n.text}"`)
      .join("\n");

    const prompt = [
      `You are revising a Pocket Cloud Video Studio project based on the user's timestamped watch feedback.`,
      `Project ID: ${project.id} (${project.title})`,
      `Latest Build: ${project.latestBuild ? project.latestBuild.revision : "none"}`,
      `Files on disk:`,
      `- Storyboard JSON (SINGLE SOURCE OF TRUTH): ${project.storyboardPath}`,
      `- Global pronunciation dictionary: ${path.join(path.dirname(path.dirname(project.dir)), "pronunciation.json")}`,
      `- Contact sheet of current build: ${contactSheetPath}`,
      ``,
      `User Timestamped Critique:`,
      formattedNotes,
      ``,
      `Instructions:`,
      `1. Read '${project.storyboardPath}' and inspect '${contactSheetPath}' if visual edits were requested.`,
      `2. Make SURGICAL edits only to the scenes/settings relevant to the critique (unchanged scenes hit the render cache automatically!).`,
      `   If the user flagged a mispronounced word, update pronunciation.json via PUT http://127.0.0.1:${localPort}${basePath}/api/pronunciation.`,
      `3. Trigger an incremental rebuild: curl -sf -X POST "${baseApi}/build" -H "Content-Type: application/json" -d '{"quality":"draft","note":"Applied watch feedback"}'`,
      `4. Mark each addressed note as applied: curl -sf -X PATCH "${baseApi}/feedback/<noteId>" -H "Content-Type: application/json" -d '{"status":"applied"}'`,
      `5. Visually verify the updated contact-sheet.png via read_file and report exact per-scene changes.`,
    ].join("\n");

    const data = await agy.startChat({
      prompt,
      model: model || undefined,
      mode: "auto",
      source: "video-studio",
    });

    return {
      ok: true,
      projectId: project.id,
      noteCount: openNotes.length,
      runId: data.runId,
      agySessionId: data.sessionId || null,
    };
  }

  function proxyAgyRunStream(runId, req, res) {
    return agy.proxyRunStream(runId, req, res);
  }

  return {
    startDraftFromRamble,
    startFeedbackRevision,
    proxyAgyRunStream,
  };
}

module.exports = {
  createAgyBridge,
};
