"use strict";

const path = require("path");
const { loadShared } = require("./shared-loader");
const { createAgyClient } = loadShared("app-kit");
const { CHANNEL_VOICE_GUIDE, FORMAT_DURATION_TARGETS, auditTitleDiversity } = require("./youtube-optimizer");
const { buildAntiInjectionPreamble, wrapUntrustedData, sanitizeUntrustedText } = require("./prompt-guard");

function createAgyBridge({
  clusterAgentUrl = "http://127.0.0.1:8080",
  localPort = 4700,
  basePath = "/video-studio",
  workspace = null,
  getCreatorBrand = null,
  getRecentTitles = null,
} = {}) {
  const agy = createAgyClient({ clusterAgentUrl, workspace });

  function formatBrandLoopRules(project, format = "16:9") {
    if (String(format || "").trim() === "9:16") {
      return [
        `Shorts Loop-Retention Ending (Mandatory for 9:16 — NO outro commercial):`,
        `- Set closingLoop: { enabled: false } and showOutroStrip: false on EVERY scene.`,
        `- NEVER speak or display "Subscribe", "slop", "tech janson", or a GitHub URL/repo card inside a 9:16 Short.`,
        `- End the final scene on the sharpest twist/payoff with a seamless grammatical loop clause leading directly back into Scene 1's opening words (0s dead CTA tail).`,
      ].join("\n");
    }
    const brand = typeof getCreatorBrand === "function" ? getCreatorBrand(project) : null;
    const handle = brand && brand.displayHandle ? brand.displayHandle : "@<github-handle>";
    const profile = brand && brand.displayProfileUrl ? brand.displayProfileUrl : "github.com/<handle>";
    const repo = brand && brand.displayRepoUrl ? brand.displayRepoUrl : profile;
    const spokenHint =
      brand && brand.spokenHandle && brand.spokenHandle !== brand.githubHandle
        ? ` (pronounced "${brand.spokenHandle}")`
        : "";
    return [
      `Self-Marketing Closing Loop (Mandatory — enforced by strict audit):`,
      `- Target GitHub handle: ${handle}${spokenHint} · Profile: ${profile} · Target Repo: ${repo}`,
      `- Your final CTA/outro scene MUST BOTH:`,
      `  1) SAY the GitHub handle (${handle}) or full repo URL (${repo}) clearly in the spoken voiceover narration — never stop at vague "link in the description".`,
      `  2) SHOW the GitHub handle or full repo URL prominently on screen (render \${StageKit.outroStripHtml()} inside your custom htmlSrc scene, or set template: "outro" / visual.repoUrl: "${(brand && brand.repoUrl) || `https://${repo}`}").`,
    ].join("\n");
  }

  function formatYouTubeAlgorithmRules(project, format = "16:9") {
    const targetFmt = format === "9:16" ? "9:16" : "16:9";
    const durTarget = FORMAT_DURATION_TARGETS[targetFmt];
    const recentTitles =
      typeof getRecentTitles === "function" ? getRecentTitles(project && project.id ? project.id : "") : [];
    const diversity = auditTitleDiversity(project && project.title ? project.title : "", recentTitles, { windowSize: 5 });
    const lines = [
      `YouTube Algorithm & ${CHANNEL_VOICE_GUIDE.handle} Voice Rules:`,
      `- Archetype: ${CHANNEL_VOICE_GUIDE.archetype} — ${CHANNEL_VOICE_GUIDE.manifesto}`,
      `- Warm Journey Tone: Invite viewers along on a fun experiment ("come along as we try...", "let's see what happens..."). NEVER lecture, scold, or talk down to the audience ('Stop ...', 'Why pay ...', 'Ever tried ...', 'X Beats Y').`,
      `- Duration & Pacing (${targetFmt}): aim for ${durTarget.idealMinSec}-${durTarget.idealMaxSec}s total (${durTarget.sceneRange} scenes). Open Scene 1 immediately with a punchy <=${targetFmt === "9:16" ? 5 : 15}s visual + verbal hook (NEVER open with 'Hey guys', 'Welcome back to', or 'Today we are going to').${targetFmt === "16:9" ? " Follow a real build story arc: Result-First Hook -> Why Existing Stuff Failed -> Architecture & Build + 1 Real Constraint/Failure -> Live Proof -> GitHub Outro." : ""}`,
      `- Titles: ${CHANNEL_VOICE_GUIDE.titleRules.join(" ")}`,
    ];
    if (recentTitles.length) {
      lines.push(
        `- Recent 5 video titles (do NOT repeat an 'I <verb>...' opener, opening word, or title archetype used here): ${recentTitles
          .map((t) => `"${t}"`)
          .join(" | ")}`
      );
      if (diversity.suggestedArchetypes && diversity.suggestedArchetypes.length) {
        lines.push(`- Unused title archetypes to pick from: ${diversity.suggestedArchetypes.join(", ")}`);
      }
    }
    lines.push(
      `- Thumbnails: ${CHANNEL_VOICE_GUIDE.thumbnailRules.join(" ")}`,
      `- Links & Description: ${CHANNEL_VOICE_GUIDE.descriptionRules.join(" ")}`,
      `- Verify packaging before publish: GET /api/projects/<id>/packaging (or 'clusterctl video packaging <id> --strict').`
    );
    return lines.join("\n");
  }

  function formatRetentionPacingRules(format = "16:9") {
    const isShort = format === "9:16";
    return [
      `Word-to-Motion Sync & YouTube Retention Pacing Rules (Mandatory — enforced by strict audit):`,
      `- Silent-Watch Reversibility, Cozy Scooby-Doo Story & Disney 12-Laws Anti-Spaz Standard: Every story scene MUST feel like a warm illustrated cartoon rather than a narrated PowerPoint slide deck or a chaotic strobe. ZERO PowerPoint header cards (.header-card), slide bullet panels (.story-panel), or bottom ticker bars (.beat-pill) in story scenes — let full-bleed painted scenes, calm shot-reverse-shot cuts (StageKit.stepShotCut every 4.5-6.5s, cap close-ups at 1.28-1.38x so heads are never clipped), and Disney 12-Laws Pose-to-Pose acting (StageKit.stepDisneyPose holding each pose 2.5-6s with anticipation, ease, follow-through, and StageKit.stepCartoonWalk at natural 3 steps/sec — NEVER strobe full-body illustrations at 6-8fps!) tell the story even on MUTE! Place characters physically on floors/rugs (never sitting on desks, never duplicating props, zero cheap vector starburst/flame clipart — use StageKit.stepDisneyGlow). Set styleLock.scoobyStandard: true, styleLock.storyStyle: "scooby-cozy", music.track: "cozy-mystery.wav", and build Video Graph Foley cues (buildDefaultVideoGraph({ project, storyboard })). Verify with POST /scooby-sniff or 'clusterctl video sniff <id> --strict'.`,
      `- Word-to-Motion Timestamp Alignment: EVERY custom htmlSrc stage (when >=4s) MUST synchronize sprite pose swaps, gestures, prop reveals, and camera beats to spoken word timestamps using StageKit.findWordTime / StageKit.cuePhase / StageKit.cuePulse / StageKit.stepSyncedPoseSwap / StageKit.stepCameraBeats (backed by window.__WORDS__ and window.__VIDEO_GRAPH__.cues). Optionally declare visual.motionCues: [{ id, keyword, target, action, leadSec, durationSec, sfx }] so the Story Knowledge Graph resolves exact Whisper word timestamps and syncs SFX automatically.`,
      `- Visual Change / Pattern Interrupt Every 4-6 Seconds: NEVER let a scene or camera view sit visually stagnant for >6.5s. Either keep individual scenes ~5-12s or add StageKit.stepCameraBeats / StageKit.stepSyncedPoseSwap / prop reveals every 4-6 seconds inside the stage.`,
      isShort
        ? `- Short Pacing: immediate visual + verbal hook in <=5s, tight 140-160 WPM narration, silence gaps <0.4s (pauseAfterSec: 0.25).` +
          "\n" +
          [
          `- SHORTS RETENTION PLAYBOOK (from our own YouTube retention curves: viewers hold >100% through the first 5% but fall off a cliff at ~13-25% of runtime, i.e. seconds 4-8, in the setup scene right after the hook):`,
          `  * Scene 1 (0-3.5s): state the weirdest payoff/question as a visual-first shock + one short spoken line (<=12 words). No throat-clearing, no species-name intro, no 'meet the...'.`,
          `  * Scene 2 (the 4-8s danger zone) MUST escalate, not explain: new image, new camera move, and a NEW open loop ('but that's not the weird part') — never a background-setup scene.`,
          `  * Every 2.5-3.5s something visibly changes (new plate, zoom, sprite pose swap, prop reveal); keep total runtime 25-35s so completion stays high.`,
          `  * Tease the final reveal in scene 2 and pay it off in the LAST scene; end on the payoff line with NO outro.`,
          `  * ZERO promo tail on Shorts: no GitHub, no 'subscribe', no 'comment your next idea', no handle/repo card, closingLoop.enabled=false. Last line must loop seamlessly into scene 1's hook (echo its question/image).`,
        ].join("\n")
        : `- Re-Hook Every 2-3 Minutes (120-180s): On 16:9 videos >=3 minutes, place a pattern-interrupt / re-hook scene every 120-180 seconds with storyBeat.isRehook: true (or intent: "rehook") — e.g. a surprising twist, new hardware reveal, or real constraint turn.`,
      `- Narration Pacing & Silence Gaps: Aim for ~140-160 WPM conversational cadence, set pauseAfterSec: 0.25 (never >0.4s except closing outro), and keep inline [pause 0.25s]-[pause 0.35s] tags under 0.4s (Video Studio trims unintentional TTS dead air <0.4s automatically).`,
    ].join("\n");
  }

  function formatLayeredSpritePipelineRules(project) {
    return [
      `Standard Visual Pipeline — Nano Banana Multi-Layered 2D Sprite Animation (DEFAULT):`,
      `- NEVER draw flat hand-coded SVG/Canvas cartoon characters or passive parallax-art slideshows.`,
      `- Reserve SVG/HTML strictly for clean typography, subtle vignette/lighting accents, and StageKit overlays (outroStripHtml, repoCardHtml, diffViewerHtml, releaseTimelineHtml); pair with read-only "app-stage" when demonstrating live web apps.`,
      `- Asset workflow (low token cost, zero character face drift):`,
      `  1) Hero Anchor Still: Generate ONE cohesive textless hero/thumbnail still via image-generator and save to '${project.assetsDir}/thumb-hero.jpg' (locks palette, lighting, and character designs).`,
      `  2) Empty Painted Background Plates: Generate 2-4 reusable empty setting plates ('${project.assetsDir}/bg-*.jpg', zero people/characters/text, moody exposure meanLuma ~45-110) referencing the hero still.`,
      `  3) Chroma-Green Character Poses & Props: Generate 2-3 reusable poses per character plus key props on a flat solid #00FF00 green backdrop referencing the hero still, then extract halo-free transparent RGBA PNGs:`,
      `     python3 apps/video-studio/scripts/chroma-cutout.py --input-dir <raw_dir> --output-dir "${project.assetsDir}" --border-only-match "remote,plant" --contact-sheet <raw_dir>/cutouts-check.png`,
      `     Inspect cutouts-check.png via read_file before compositing.`,
      `  4) Deterministic 30fps Living Animation v3 — Separate Planes & Independent Sprite Choreography: Build full-bleed 'motion-html' stages (template: "custom", htmlSrc: "sceneN.html") using /vendor/stage-kit.js. NEVER glue background, mid-ground, stage heroes, and foreground framing into one flat #cameraStage container or wave multiple sprites on one shared sine-wave clock:`,
      `     - True Parallax Planes (StageKit.stepParallaxCamera): separate layers with distinct depth speeds (bg-far ~0.20x, mid ~0.56x, fg/stage 1.00x, bubbles ~1.30x, fg-frame ~1.60x; parallaxSpread >= 0.25, enforced by vis-flat-camera-plane).`,
      `     - Independent Per-Sprite Tracks (StageKit.createActorTrack / stepActorTrack): give EVERY sprite/creature its own distinct phaseSeed, species movement personality, travel path across the frame, comedic/acting beat pauses, and staggered reaction offsets (enforced by vis-unison-waving).`,
      `     - Spotlight & Natural Stillness (data-actor-role="spotlight"|"partner"|"listener"|"background" + stepRig boneAmps): spotlight performers move expressively; non-human listener/background rigs plant their feet (legs: 0) and hold calmly still until their staggered reaction cue.`,
      `     - Also use StageKit.awaitStageImages, StageKit.planCameraShots({ durationSec, cues, actors, format }) + StageKit.stepShotCut (true-geometry close-ups >=44% fill with automatic cut settle), StageKit.stepDisneyPose (2.5-6s pose holds), StageKit.stepCartoonWalk (3 steps/sec), StageKit.stepDisneyGlow, and StageKit.outroStripHtml for the final CTA only.`,
      `     NEVER strobe full-body sprites at 6-8fps (triggers scooby-spaz-strobe & vis-motion-jitter), NEVER float props in midair or place characters on wooden desks, and NEVER paint raw SVG clipart flames/starbursts over watercolor art.`,
    ].join("\n");
  }

  async function startDraftFromRamble({ project, topic = "", ramble = "", style = "layered-2d", format = "16:9", benchmarkDirectives = "", model = null } = {}) {
    const cleanTopic = String(topic || project.topic || project.title || "").trim();
    const cleanRamble = String(ramble || project.input || "").trim();
    const baseApi = `http://127.0.0.1:${localPort}${basePath}/api/projects/${encodeURIComponent(project.id)}`;
    const resolvedFormat = format || project.format || "16:9";
    const brandRules = formatBrandLoopRules(project, resolvedFormat);
    const ytRules = formatYouTubeAlgorithmRules(project, resolvedFormat);
    const pacingRules = formatRetentionPacingRules(resolvedFormat);
    const layeredRules = formatLayeredSpritePipelineRules(project);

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
      ...(benchmarkDirectives ? ["", benchmarkDirectives] : []),
      ``,
      layeredRules,
      ``,
      `Storyboard Schema Rules:`,
      `- JSON object: { version: 1, title, format: "${format || project.format || "16:9"}", fps: 30, styleLock: { theme: "dark-studio", visualFamily: "layered-2d-sprites", allowedVisualTypes: ["motion-html","app-stage"], accent: "#f59e0b", secondaryAccent: "#38bdf8", artStylePrompt: "Warm twilight storybook gouache and colored-pencil illustration, cozy golden hearth glow, deep indigo shadows, zero text" }, voiceLock: { enforce: true, anchorSeed: 42, maxExagDelta: 0.25, maxSpeedDelta: 0.06, maxF0DriftSt: 2.5, maxLoudnessDriftDb: 2.8, maxEmotionChangesPerScene: 2, allowPitchShift: false }, pacing: { enforce: true, targetMinWpm: 140, targetMaxWpm: 160, maxVisualIntervalSec: 6, maxSilenceGapSec: 0.4, rehookIntervalSec: 150 }, voice: { mode: "cloned"|"kokoro", voiceId, engine: "chatterbox"|"f5tts", emotion: "warm", speed: 1.0 }, music: { track: "ambient-tech.wav"|null, volumeDb: -24 }, captions: { burnIn: false }, thumbnail: { title, subtitle: "", accent: "#f59e0b", badge: "LAYERED STORYBOARD", bgImage: "thumb-hero.jpg", bgSceneId: "" }, scenes: [...] }`,
      `- Each scene: { id, chapter, emotion?: "warm"|"curious"|"passionate"|"excited"|"hype"|"serious"|"sad", storyBeat: { intent: "hook"|"rehook"|"problem"|"architecture"|"proof"|"solution"|"cta", isRehook?: boolean, expectedMood, visualSubject, keyTerms: [...] }, narration, pauseAfterSec: 0.25, transition: "cut"|"fade"|"smoothleft"|"dissolve"|"wipeleft"|"zoomin", visual: { type, motionCues?: [{ id, keyword, target, action, sfx? }], ... } }`,
      `- Voice & Visual Consistency Rules:`,
      `  1) Keep voice chunk delivery natural and cohesive: never use manual [pitch ...] shifts when allowPitchShift is false, keep at most 1-2 mood shifts per scene with [pause 0.25s]-[pause 0.35s] at transitions, and match scene emotion to storyBeat.intent.`,
      `  2) Match EVERY visual directly to what the narrator is speaking in that exact moment. Never use passive parallax-art stills for >50% of scenes — composite Nano Banana painted background plates + chroma-keyed RGBA sprites inside custom deterministic 30fps animated HTML stages ("motion-html", template: "custom", htmlSrc: "sceneN.html" using /vendor/stage-kit.js) and read-only "app-stage" walkthroughs.`,
      `  3) Avoid jarring visual-style whiplash across scenes (stick to styleLock.allowedVisualTypes).`,
      pacingRules,
      brandRules,
      ytRules,
      `- Visual types:`,
      `  1) "motion-html" with { template: "custom", htmlSrc: "sceneN.html", kicker, title, subtitle } (DEFAULT: Nano Banana painted background plates + chroma-keyed character/prop RGBA sprites composited at 30fps via /vendor/stage-kit.js)`,
      `  2) "app-stage" with { url, label, steps: [{ action: "wait"|"smoothScroll"|"click"|"highlight"|"callout"|"zoom"|"dragOrbit", ... }] } (Screen-Studio 3D window + animated cursor & pointer callouts)`,
      `  3) "scene-3d" with { preset: "cluster-mesh"|"cad-turntable"|"data-wave", kicker, title, subtitle, glbPath? } (Three.js studio reflections, beveled phones & spinning-fan GPU monolith)`,
      `  4) "godot-3d" with { preset: "cluster-orbit"|"data-highway"|"studio-turntable"|"custom", kicker, title, subtitle, gdscript? } (Godot 4 3D GPU render on local GPU worker)`,
      `  5) "parallax-art" with { src: "hero.jpg", kicker, title, subtitle } (use sparingly — 2.5D GLSL depth-parallax artwork; never put text inside the source image)`,
      `  6) "web-capture" / "image" / "video-clip" / "broll-sequence"`,
      ``,
      `Instructions:`,
      `1. Write the complete storyboard to '${project.storyboardPath}' (or PUT ${baseApi}/storyboard).`,
      `   Make narration expressive, conversational, emotionally dynamic (never monotone!), and free of filler (${resolvedFormat === "9:16" ? "4-6 tight scenes, ~35-55s" : "8-12 scenes, ~180-360s"}).`,
      `   Use a clean textless bgImage (never a HUD-heavy frame) for thumbnail.bgImage when possible.`,
      `2. Trigger a draft build: curl -sf -X POST "${baseApi}/build" -H "Content-Type: application/json" -d '{"quality":"draft","note":"Initial AGY draft"}'`,
      `3. Run mandatory consistency audit: curl -sf -X POST "${baseApi}/audit" -H "Content-Type: application/json" -d '{}'`,
      `   Verify score >= 80 and failCount === 0 (fix any voice F0/loudness drift, ASR slur, or story-visual mismatch before finishing!).`,
      `4. Run post-render random-sampling QA spot-check: curl -sf -X POST "${baseApi}/qa" -H "Content-Type: application/json" -d '{"pipeFeedback":true}'`,
      `   Inspect the sampled frames in builds/<rev>/qa-samples-sheet.png and qa-samples/*.png via read_file to verify zero visual/audio/sync bullshit.`,
      `5. Inspect the generated contact-sheet.png and thumbnail.png inside the newly created build folder under '${project.buildsDir}' using read_file.`,
      `6. Summarize the scene list, consistency audit score, QA verdict, duration, and visual checks.`,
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
      .map((n) => {
        const srcTag = n.source === "qa-agent" ? "[QA] " : "";
        const frameHint =
          n.sampleFrame && n.revision
            ? ` (sample frame: ${path.join(project.buildsDir, n.revision, "qa-samples", path.basename(n.sampleFrame))})`
            : "";
        return `- [${n.id}] ${srcTag}at ${n.timestampSec}s (scene: ${n.sceneId || "global"}, +${n.sceneOffsetSec || 0}s): "${n.text}"${frameHint}`;
      })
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

  async function startDailyResearchVideo({
    project,
    research = {},
    format = "9:16",
    accountId = "",
    privacyStatus = "public",
    allowPublic = true,
    autoPublish = true,
    publishAt = "",
    minAuditScore = 80,
    benchmarkDirectives = "",
    viewerFeedbackDirectives = "",
    viewerRequest = null,
    pickedIdea = null,
    trendBlueprint = null,
    visualEngine = "omni-video",
    omniModel = "gemini-omni-1.2-flash",
    omniResolution = "720p",
    budgetInfo = null,
    pairedOmniProjectId = "",
    isTrainingChallenger = false,
    dailyExperiment = null,
    burnInCaptions = true,
    maxClosingCtaSec = 1.5,
    hubProject = null,
    shared2dLibrary = null,
    model = null,
  } = {}) {
    const baseApi = `http://127.0.0.1:${localPort}${basePath}/api/projects/${encodeURIComponent(project.id)}`;
    const enqueueUrl = `http://127.0.0.1:${localPort}${basePath}/api/pipeline/runs`;
    const isShort = format === "9:16";
    const useOmniCinema = isShort && visualEngine === "omni-video";
    const useLocalVideo = isShort && visualEngine === "local-video";
    const useHybridLocalPaper = visualEngine === "hybrid-local-paper";
    const useCel2d = visualEngine === "cel-2d";
    const useLayered2d = visualEngine === "layered-2d" || useCel2d;
    const useLocalHouseStyle = useHybridLocalPaper || useLayered2d || useLocalVideo;
    const brandRules = formatBrandLoopRules(project, format);
    const ytRules = formatYouTubeAlgorithmRules(project, format);
    const pacingRules = formatRetentionPacingRules(format);
    const items = Array.isArray(research.items) ? research.items : [];
    const storyLines = items
      .map(
        (it, idx) =>
          `${idx + 1}. "${sanitizeUntrustedText(it.title, { maxLen: 160 })}" (${sanitizeUntrustedText(it.source || "Web", { maxLen: 48 })})${it.summary ? ` — ${sanitizeUntrustedText(it.summary, { maxLen: 260 })}` : ""} [${it.url}]`
      )
      .join("\n");

    const publishPayload = publishAt
      ? JSON.stringify({
          accountId: accountId || undefined,
          privacyStatus: "private",
          publishAt,
          allowPublic: true,
        })
      : JSON.stringify({
          accountId: accountId || undefined,
          privacyStatus,
          allowPublic: Boolean(allowPublic),
        });

    const omniQualitySection = [
      `Visual Engine — Gemini Omni 1.2 Flash Cinema Short (9:16, model: ${omniModel}, resolution: ${omniResolution}):`,
      budgetInfo
        ? `- Monthly Omni/Veo budget status: $${Number(budgetInfo.spentUsd || 0).toFixed(2)} / $${Number(budgetInfo.monthlyBudgetUsd || 0).toFixed(2)} used this month (${budgetInfo.month}).`
        : `- Monthly Omni/Veo budget guard is active inside /api/projects/<id>/veo/render.`,
      `- Storyboard 6 tight 9:16 scenes (~3.5-4.5s each, ~22-28s total) using visual: { type: "veo-video", model: "${omniModel}", src: "clip-0N-<slug>.mp4", durationSec: 4, punchCut: true, nativeAudio: false, prompt: "<cinematic 9:16 documentary visual prompt, ZERO on-screen text, ZERO real people names or celebrity likenesses>" }.`,
      `- Set closingLoop: { enabled: false } and showOutroStrip: false on EVERY scene (zero GitHub/Subscribe/slop outro commercial on Shorts).`,
      `- Use Narrator's cloned voiceover (useNativeAudio: false, nativeAudio: false) so narration stays tightly paced, factual, and consistent across all 6 vertical cuts.`,
      `- Set styleLock: { theme: "dark-studio", visualFamily: "omni-ai-video", allowedVisualTypes: ["veo-video","video-clip"], accent: "#f59e0b", secondaryAccent: "#38bdf8" }.`,
      `- Avoid repeating any celebrity likeness, logo, or text inside Omni prompts (triggers Google's likeness filter). Use vivid original documentary/science cinematography.`,
    ].join("\n");

    const localVideoSection = [
      `Visual Engine — Local Chunked I2V on gpu-host-1 GTX 1070 (:8883, engine: ltx-i2v):`,
      `- Generate a UNIQUE Nano Banana keyframe per scene (kf-01.jpg..kf-0N.jpg) with distinct camera angles (macro hook, top-down/detail reveal, wide establishing depth, interaction shot, closing shot). ZERO single-plate reuse. (Reuse the paired Omni keyframes when running as a duel.)`,
      `- Use the proven HD GTX 1070 recipe: width: 512, height: 896, fps: 16, targetFps: 24, superRes: "realesrgan-x2", steps: 28, guidanceScale: 3.0, chunkSec: 2.5, maxChunks: 2 (durationSec: 3.1-4.8). NEVER silently downgrade to layered-2d paper-cut.`,
      `- Storyboard 6 tight 9:16 scenes (~3.5-4.5s each, ~22-28s total) using visual: { type: "local-video", engine: "ltx-i2v", keyframe: "kf-0N.jpg", src: "clip-0N.mp4", width: 512, height: 896, fps: 16, targetFps: 24, superRes: "realesrgan-x2", durationSec: 4.0, chunkSec: 2.5, maxChunks: 2, steps: 28, guidanceScale: 3.0, punchCut: true, negativePrompt: "deformed, melting, warping, morphing, distorted eyes, blurry, jittery, watermark, text, black frame", prompt: "<vivid cinematic motion prompt describing living movement and camera drift, zero on-screen text>" }.`,
      `- Set closingLoop: { enabled: false } and showOutroStrip: false on EVERY scene (no GitHub/Subscribe/slop outro commercial on Shorts).`,
      `- Use Narrator's cloned voiceover (useNativeAudio: false, nativeAudio: false) and voiceLock.enforce: true.`,
      `- Render clips asynchronously via POST ${baseApi}/local-video/render with {"async":true} and poll GET http://127.0.0.1:${localPort}${basePath}/api/local-video/jobs/<jobId> until done.`,
    ].join("\n");

    const selectedIdeaSection = pickedIdea && (pickedIdea.title || pickedIdea.ramble)
      ? [
          ``,
          `SELECTED ALGORITHM-SCORED CONCEPT BRIEF (EXECUTE THIS PREMISE & HOOK FIRST):`,
          `- Title: ${sanitizeUntrustedText(pickedIdea.title || "", { maxLen: 140 })}`,
          pickedIdea.algoScore !== null && pickedIdea.algoScore !== undefined ? `- Algo Score: ${pickedIdea.algoScore}/100 (${pickedIdea.algoGrade || "B"})` : "",
          pickedIdea.formatArchetype ? `- Format Archetype: ${sanitizeUntrustedText(pickedIdea.formatArchetype, { maxLen: 48 })}` : "",
          pickedIdea.referenceOutlierTitle ? `- Reference Breakout: "${sanitizeUntrustedText(pickedIdea.referenceOutlierTitle, { maxLen: 140 })}"` : "",
          pickedIdea.hookLine ? `- Hook (0-2s): "${sanitizeUntrustedText(pickedIdea.hookLine, { maxLen: 180 })}"` : "",
          pickedIdea.visualBeat1 ? `- Visual Beat 1 (Frame 1): ${sanitizeUntrustedText(pickedIdea.visualBeat1, { maxLen: 240 })}` : "",
          pickedIdea.visualStyle ? `- Requested Visual Style: ${sanitizeUntrustedText(pickedIdea.visualStyle, { maxLen: 64 })}` : "",
          pickedIdea.commentTrigger ? `- Pinned Comment Trigger: ${sanitizeUntrustedText(pickedIdea.commentTrigger, { maxLen: 180 })}` : "",
          pickedIdea.ramble ? `- Concept Direction: ${sanitizeUntrustedText(pickedIdea.ramble, { maxLen: 1600, preserveNewlines: true })}` : "",
        ].filter(Boolean)
      : [];

    const viewerRequestSection = viewerRequest && (viewerRequest.requestedBy || viewerRequest.viewerAngle)
      ? [
          ``,
          `Viewer Request Fulfillment (give a brief natural shoutout in the opening hook!):`,
          `- Requested by: ${viewerRequest.requestedBy || "a viewer"}`,
          `- Request: ${sanitizeUntrustedText(viewerRequest.viewerAngle || "", { maxLen: 220, stripUrls: true })}`,
        ]
      : [];

    const trendSection = trendBlueprint && trendBlueprint.referenceTitle
      ? [
          ``,
          `Trending Shorts Replication Blueprint:`,
          `- Reference Viral Short: "${sanitizeUntrustedText(trendBlueprint.referenceTitle, { maxLen: 140 })}" (${trendBlueprint.views || 0} views, ~${trendBlueprint.durationSec || 28}s)`,
          `- Cluster / Archetype: ${trendBlueprint.topicCluster || "weird-animals"} / ${trendBlueprint.narrativeArchetype || "rapid-facts"}`,
          trendBlueprint.hookTranscript
            ? `- Reference Hook Cadence: "${sanitizeUntrustedText(trendBlueprint.hookTranscript, { maxLen: 200 })}"`
            : "",
          `- ${sanitizeUntrustedText(trendBlueprint.replicateAngle || "", { maxLen: 300 })}`,
        ].filter(Boolean)
      : [];

    const retentionShortsRules = isShort
      ? [
          ``,
          `Mandatory 9:16 Shorts Retention & Algorithm Rules (BOTH Omni Gold & Local Challenger):`,
          burnInCaptions
            ? `- ALWAYS set captions: { burnIn: true, style: "shorts-pop", marginVRatio: 0.30, fontSizeRatio: 0.056, maxWordsPerCue: 2, maxCharsPerCue: 16, highlightActiveWord: true } so muted Shorts scrollers see large, HUD-safe word-pop captions.`
            : `- Captions burn-in disabled for this run.`,
          `- Open with a <=2.5s scroll-stopping visual-mystery hook. FORBID weak/academic openers ("You asked for...", "Scientists cracked open...", "Animal Fact Time") and NEVER use the word "slop" in titles or narration.`,
          `- Use a crisp 3-6 word curiosity-gap title (22-42 chars, zero news-headline framing). Optionally set storyboard.pinnedComment to a single debate/curiosity question with zero URLs.`,
          `- End on the payoff with a SEAMLESS LOOP clause leading straight back into Scene 1's opening words (0s dead CTA tail, closingLoop: { enabled: false }, showOutroStrip: false). Set punchCut: true on clips >= 3.6s for crisp mid-clip visual beat cuts.`,
        ]
      : [];

    const experimentSection =
      dailyExperiment && dailyExperiment.id
        ? [
            ``,
            `Today's Daily Generalizable Experiment (${dailyExperiment.id} — ${dailyExperiment.title}):`,
            `- Target Metric: ${dailyExperiment.targetMetric}`,
            `- Hypothesis: ${dailyExperiment.hypothesis}`,
            ...(dailyExperiment.params ? [`- Experiment Params: ${JSON.stringify(dailyExperiment.params)}`] : []),
            ...(Array.isArray(dailyExperiment.promptDirectives)
              ? dailyExperiment.promptDirectives.map((d) => `- ${d}`)
              : []),
          ]
        : [];

    const houseVoiceAndStyleSection = [
      `House Voice & Visual Style (100% Local · $0 Cloud):`,
      `- OWN VOICE: Read ~/.cluster/data/voice-pack/my-voice-pack.md (when present) and write narration in the creator's natural, warm, curious storyteller voice — zero generic AI clichés ("game-changer", "revolutionize", "genuinely magical", "truly wild") and zero scolding openers.`,
      `- LOCAL VOICE CLONE: Render with local GTX 1070 Chatterbox: voice: { mode: "cloned", voiceId: "narrator", engine: "chatterbox", speed: 0.96, emotion: "curious" }, voiceLock: { enforce: true, allowPitchShift: false, anchorSeed: 42 }.`,
      `- ZERO CLOUD RULE: NEVER use veo-video (Gemini Omni) or colab-video (Colab GPU) in ${visualEngine} mode.`,
    ].join("\n");

    const hybridLocalPaperSection = [
      `Visual Engine — Signature 2D Paper-Craft + Local GPU Hybrid (hybrid-local-paper · $0 Cloud):`,
      `- Combine tactile layered cardstock / painted storybook 2D paper scenes (visual.type: "motion-html") using apps/video-studio/lib/cute-paper-engine.js, apps/video-studio/lib/paper-story-engine.js, apps/video-studio/lib/articulation-engine.js + scripts/anatomy-slicer.py + StageKit WebGL2 socket-melting + on-2s cardstock cadence (lifeRules: { enforce: true, enforceJointArticulation: true, enforcePinLock: true, enforceSpatialGrounding: true, enforceAllCastFullMotion: true, enforceCharacterArcs: true, enforcePhysicsFluidity: true, minFluidityScore: 76, enforceCraftSoul: true }) for expressive character & science beats,`,
      `- WITH 2-3 selective Local GPU Worker atmospheric hero shots (visual.type: "local-video", engine: "ltx-i2v", keyframe: "kf-0N.jpg", src: "clip-0N.mp4", ${isShort ? "width: 512, height: 896" : "width: 768, height: 448"}, fps: 16, targetFps: 24, superRes: "realesrgan-x2", durationSec: 3.8, chunkSec: 2.5, maxChunks: 2, steps: 24, guidanceScale: 3.0, punchCut: true, negativePrompt: "deformed, melting, warping, morphing, distorted eyes, blurry, jittery, watermark, text, black frame").`,
      `- Set styleLock: { theme: "paper-craft", visualFamily: "hybrid-local-paper", allowedVisualTypes: ["motion-html", "local-video"], accent: "#f59e0b", secondaryAccent: "#38bdf8" }.`,
      `- Generate cohesive unique textless keyframes/character sheets (ZERO single-plate reuse, ZERO magic dust filler, ZERO floating detached limbs).`,
      `- PACING & 2D STAGE CRAFT: Keep Scene 1 hook concise (~10-12 words or with natural clause punctuation so Chatterbox stays ~145-175 WPM), include at least one StageKit.stepOvershootSpring per stage (prevents robotic stops), and rely on StageKit.stepWholeBodyPhysics for water pitch and bird talons.`,
      ...(isShort ? [`- Set closingLoop: { enabled: false } and showOutroStrip: false on EVERY scene (no GitHub/Subscribe/slop outro commercial on Shorts).`] : []),
    ].join("\n");

    const sharedLibSummary = (() => {
      if (!shared2dLibrary || !shared2dLibrary.counts) return [];
      const c = shared2dLibrary.counts;
      const celIds = (shared2dLibrary.celSheets || []).slice(0, 10).map((x) => x.id).join(", ");
      const rigIds = [...(shared2dLibrary.blinkRigs || []), ...(shared2dLibrary.studioRigs || [])].slice(0, 10).map((x) => x.id).join(", ");
      return [
        ``,
        `Shared Video Studio <-> Blink the End 2D Asset Library (GET http://127.0.0.1:${localPort}${basePath}/api/2d-library):`,
        `- Available: ${c.celSheets || 0} cel sheet(s), ${c.blinkRigs || 0} Blink rig(s), ${c.studioRigs || 0} studio rig(s), ${c.backdrops || 0} backdrop(s), ${c.props || 0} prop(s).`,
        ...(celIds ? [`- Sample cel sheets: ${celIds}`] : []),
        ...(rigIds ? [`- Sample rigs: ${rigIds}`] : []),
        `- REUSE existing rigs/cel sheets/backdrops whenever they fit, and export newly crafted rigs/cel sheets/backdrops back into the shared library after audit-stages passes:`,
        `  curl -sf -X POST "${baseApi}/export-shared-assets" -H "Content-Type: application/json" -d '{"syncToBlink":false}'`,
      ];
    })();

    const layeredPaperSection = [
      useCel2d
        ? `Visual Engine — HD 512px Cel-2D Pipeline (cel-2d · Default Daily Standard · Fast Local):`
        : `Visual Engine — Pure 2D Paper Craft & Articulated Rigs (layered-2d · Primary · Fast Local · $0 Cloud):`,
      useCel2d
        ? `- Build HD 512x512 multi-clip cel packs using ./scripts/clusterctl cel init <id> --hd --style paper-craft-cel plus dynamic presets stalk-6, howl-4 (or action clip), closeup-react-4, and 1 paired clash-4 sheet (generate image-generator sheets SEQUENTIALLY, 1 at a time, to avoid HTTP 503).`
        : `- Build 100% articulated 2D motion-html scenes using apps/video-studio/lib/cute-paper-engine.js, apps/video-studio/lib/paper-story-engine.js, or apps/video-studio/lib/articulation-engine.js + scripts/anatomy-slicer.py + scripts/scene-slicer.py + StageKit WebGL2 socket-melting.`,
      ...(useCel2d
        ? [
            `- OPTIONAL 1-CLIP OMNI REFERENCE DIRECTOR (~$0.26, budget-capped, auto-falls back to free real-world video if unavailable/over cap):`,
            `  node apps/video-studio/scripts/omni-ref-director.mjs --generate --prompt "<single side-view action beat>" --creature-a "<A>" --creature-b "<B>" --cel-a "<idA>" --cel-b "<idB>" --out <projectDir>/builds/omni-director`,
            `  Inspect omni-ref-poses.png via read_file to condition clash-4 poses and apply cameraProfile/interactionProfile timings.`,
            `- Calibrate every cel pack against real animal/reference clips: node apps/video-studio/scripts/train-cel-from-ref.mjs --cel-id <id> --ref-id <refId> --species <mouse|scorpion|quadruped|arachnid> and visually verify *-cel12-landmarks-qa.png.`,
            `- Stage HTML law (720x1280 logical CSS viewport -> 1080x1920 output, soft radial shadows at 0.63*H, NO dark ground bar): drive actors with StageKit.sampleRealMotionTrajectory, stepDistanceLockedCelActor (squash/stretch, velocity lean, dust puffs, pose-scale normalization), solveCelContact, stepPairedClashClip (climax grapple beat), and stepCloseupReactPanel (0.2s smooth crossfade-in to avoid burst spikes).`,
            `- Use cel-appropriate lifeRules: { enforce: true, enforceJointArticulation: true, enforcePinLock: false, enforceSpatialGrounding: true, enforceAllCastFullMotion: false, enforceCharacterArcs: false, enforcePhysicsFluidity: false, enforceCraftSoul: false, minLivingActors: 2, minEcosystemCount: 0, minInteractions: 1, minDepthPlanes: 3 }.`,
          ]
        : [
            `- Set lifeRules: { enforce: true, enforceJointArticulation: true, enforcePinLock: true, enforceSpatialGrounding: true, enforceAllCastFullMotion: true, enforceCharacterArcs: true, enforcePhysicsFluidity: true, minFluidityScore: 76, enforceCraftSoul: true }.`,
          ]),
      `- Set styleLock: { theme: "paper-craft", visualFamily: "${useCel2d ? "cel-2d" : "paper-craft-2d"}", allowedVisualTypes: ["motion-html"], accent: "#f59e0b", secondaryAccent: "#38bdf8" }.`,
      `- HIGH-CRAFT 2D SHORTS RULES (Mandatory — fixes slow pacing & flat visuals):`,
      `  1. 8-10 rapid visual beats (2.5-3.8s each, 26-35s total, >= 20 cuts/min). Cut on action/reaction — NEVER hold a static wide shot past 4s.`,
      `  2. ZERO unreadable infographic/cutaway text boxes (CUTAWAY.enabled: false; NEVER call StageKit.renderComicCutawayBubble on 9:16 Shorts). Show mechanisms visually with motion, zoom, and cel VFX bursts.`,
      `  3. Hero-scale framing: primary character fills 45-70% of vertical frame height (baseWidthPx >= 420 on 720x1280 or close-up camera framing). Alternate Tight Close-Up, Medium Action, and Reaction Close-Up.`,
      `  4. Moody high-contrast lighting: target meanLuma 70-85, contrastStd >= 55, crisp rim light on dark/twilight backdrops. ZERO washed-out >135 luma pastel plates and ZERO magic-dust filler dots.`,
      `  5. Anti-jitter cardstock boil: set craft: { boilStrength: 0.24, boilFps: 4.0 } (never 0.65/7.5 which trips vis-motion-jitter).`,
      `  6. Natural narration word budget: ~2.4 words/sec per beat (<=11 words hook, 7-11 words per beat) at voice speed 0.98-1.02 so Chatterbox hits 140-160 WPM naturally with zero speed-stretching.`,
      `- Fast ~2-4 min local render with zero paid cloud APIs and zero GTX 1070 thermal wait.`,
      ...(isShort ? [`- Set closingLoop: { enabled: false } and showOutroStrip: false on EVERY scene (no GitHub/Subscribe/slop outro commercial on Shorts).`] : []),
      ...sharedLibSummary,
    ].join("\n");

    const localEnqueuePayload = JSON.stringify({
      projectId: project.id,
      engine: visualEngine,
      priority: 2,
      accountId: accountId || undefined,
      autoPublish: Boolean(autoPublish),
      allowPublic: Boolean(allowPublic),
      privacyStatus: privacyStatus === "public" ? "" : privacyStatus,
      publishAt: privacyStatus === "public" ? publishAt || "" : "",
      minAuditScore,
    });

    const visualSection = useOmniCinema
      ? [
          `Non-Negotiable Quality Rules (Gemini Omni 1.2 Flash Cinema Short):`,
          omniQualitySection,
          `2. Keep voice narration warm, curious, and free of AI clichés ("game-changer", "revolutionize", "genuinely magical"). Keep voiceLock.enforce: true, allowPitchShift: false, anchorSeed: 42.`,
        ].join("\n")
      : useHybridLocalPaper
        ? [
            houseVoiceAndStyleSection,
            ``,
            hybridLocalPaperSection,
          ].join("\n")
        : useLocalVideo
          ? [
              houseVoiceAndStyleSection,
              ``,
              `Non-Negotiable Quality Rules (Local Chunked I2V on gpu-host-1):`,
              localVideoSection,
            ].join("\n")
          : [
              houseVoiceAndStyleSection,
              ``,
              layeredPaperSection,
              `2. Generate ONE cohesive textless ${format} hero still via image-generator for thumbnail.bgImage ("zero text, zero letters, tactile paper-craft diorama") and inspect it via read_file.`,
            ].join("\n");

    const buildWorkflowSteps = useOmniCinema
      ? [
          `4. Save storyboard via PUT ${baseApi}/storyboard (or write '${project.storyboardPath}').`,
          `5. Render all 5-6 vertical cinema clips via Gemini Omni 1.2 Flash: curl -sf -X POST "${baseApi}/veo/render" -H "Content-Type: application/json" -d '{"model":"${omniModel}","resolution":"${omniResolution}","async":true}'`,
          `   Poll GET http://127.0.0.1:${localPort}${basePath}/api/veo/jobs/<jobId> until status is "done" (if BUDGET_EXCEEDED / HTTP 402, stop and report cleanly instead of retrying).`,
          `6. Extract one clean textless hero frame from Shot 1 into '${project.assetsDir}/thumb-hero.jpg' via ffmpeg for thumbnail.bgImage.`,
          `7. Build 720p draft: curl -sf -X POST "${baseApi}/build" -H "Content-Type: application/json" -d '{"quality":"draft","note":"Daily Omni 1.2 Flash 720p draft"}'`,
          `8. Run strict audit: curl -sf -X POST "${baseApi}/audit" -H "Content-Type: application/json" -d '{}' (verify score >= ${minAuditScore} and failCount === 0).`,
          `9. Run random-sampling QA spot-check: curl -sf -X POST "${baseApi}/qa" -H "Content-Type: application/json" -d '{"pipeFeedback":true}' and inspect builds/v1/qa-samples-sheet.png + contact-sheet.png + thumbnail.png via read_file.`,
          `10. Build 1080p final: curl -sf -X POST "${baseApi}/build" -H "Content-Type: application/json" -d '{"quality":"final","note":"Daily Omni 1.2 Flash 1080p master"}'`,
          autoPublish
            ? `11. Publish to YouTube (${privacyStatus}, account '${accountId || "default"}'): curl -sf -X POST "${baseApi}/publish/youtube" -H "Content-Type: application/json" -d '${publishPayload}'`
            : `11. Auto-publish is disabled — leave rendered 1080p master ready for review.`,
          `12. Sync Waymark Workbench: curl -sf -X POST "http://127.0.0.1:${localPort}${basePath}/api/workbench/sync" -H "Content-Type: application/json" -d '{}'`,
        ]
      : useLocalHouseStyle
        ? [
            `4. Write storyboard + assets${useHybridLocalPaper || useLayered2d ? " + articulated 2D paper motion-html stage files" : ""} to '${project.storyboardPath}' and '${project.assetsDir}'.`,
            `5. Run truth & packaging preflight: ./scripts/clusterctl video truth ${project.id} --strict && ./scripts/clusterctl video packaging ${project.id} --strict`,
            ...(useHybridLocalPaper || useLayered2d
              ? [
                  `6. Run fast 2D stage preflight BEFORE enqueueing GTX 1070 renders: curl -sf -X POST "${baseApi}/audit-stages" -H "Content-Type: application/json" -d '{}'`,
                  `   Verify passed === true && failCount === 0 (fix any frozen joints, posture pitch, shot rhythm, or overshoot-spring issues in motion-html stages before calling enqueue).`,
                  `7. HAND OFF TO DETERMINISTIC RUNNER (handles GTX 1070 rendering w/ thermal cooldown, 1080p build, QC gates, proactive alerts & publishing):`,
                  `   curl -sf -X POST "${enqueueUrl}" -H "Content-Type: application/json" -d '${localEnqueuePayload}'`,
                  `8. Report the enqueued pipeline run ID, scene count, engine (${visualEngine}), and estimated render time, then stop.`,
                ]
              : [
                  `6. HAND OFF TO DETERMINISTIC RUNNER (handles GTX 1070 rendering w/ thermal cooldown, 1080p build, QC gates, proactive alerts & publishing):`,
                  `   curl -sf -X POST "${enqueueUrl}" -H "Content-Type: application/json" -d '${localEnqueuePayload}'`,
                  `7. Report the enqueued pipeline run ID, scene count, engine (${visualEngine}), and estimated render time, then stop.`,
                ]),
          ]
        : [
          `4. Write storyboard to '${project.storyboardPath}' (or PUT ${baseApi}/storyboard).`,
          `5. Build 720p draft: curl -sf -X POST "${baseApi}/build" -H "Content-Type: application/json" -d '{"quality":"draft","note":"Daily research 720p draft"}'`,
          `6. Run strict audit: curl -sf -X POST "${baseApi}/audit" -H "Content-Type: application/json" -d '{}'`,
          `   Ensure score >= ${minAuditScore} and failCount === 0 (fix any failing scenes before continuing).`,
          `7. Run random-sampling QA spot-check: curl -sf -X POST "${baseApi}/qa" -H "Content-Type: application/json" -d '{"pipeFeedback":true}'`,
          `   Ensure QA verdict passes and inspect qa-samples-sheet.png via read_file before final render.`,
          `8. Inspect builds/v1/contact-sheet.png and builds/v1/thumbnail.png with read_file to verify motion & clean layout.`,
          `9. Build 1080p final: curl -sf -X POST "${baseApi}/build" -H "Content-Type: application/json" -d '{"quality":"final","note":"Daily research 1080p master"}'`,
          autoPublish
            ? `10. Publish to YouTube (${privacyStatus}, account '${accountId || "default"}'): curl -sf -X POST "${baseApi}/publish/youtube" -H "Content-Type: application/json" -d '${publishPayload}'`
            : `10. Auto-publish is disabled — leave rendered 1080p master ready for review.`,
          `11. Sync Waymark Workbench: curl -sf -X POST "http://127.0.0.1:${localPort}${basePath}/api/workbench/sync" -H "Content-Type: application/json" -d '{}'`,
        ];

    const duelSection =
      isTrainingChallenger && pairedOmniProjectId
        ? [
            ``,
            `Self-Improvement Duel Loop (Paired Local Challenger vs Omni Gold '${pairedOmniProjectId}'):`,
            autoPublish
              ? `- Dual YouTube Upload ENABLED: publish this challenger cut (${privacyStatus}, account '${accountId || "default"}') with its distinct '[Local GPU AI]' title prefix and 'LOCAL GPU' thumbnail badge so real-world YouTube A/B views and retention accumulate alongside the cloud Omni cut.`
              : `- NEVER publish this challenger project to YouTube (autoPublish is forced false).`,
            `- After building v1 of '${project.id}', run the paired Omni-vs-Local Duel Benchmark:`,
            `  curl -sf -X POST "http://127.0.0.1:${localPort}${basePath}/api/benchmark/duel" -H "Content-Type: application/json" -d '{"omniProjectId":"${pairedOmniProjectId}","localProjectId":"${project.id}"}'`,
            `- Inspect the returned duel's duel-compare-sheet.png via read_file side-by-side against Omni Gold.`,
            `- Record concrete observations and apply at least 1 generalizable improvement (keep <=2 chunks/clip, action-onset keyframes, sharpness, lighting, or pacing) so each day closes the gap toward Omni.`,
            ``,
          ]
        : [];

    const prompt = [
      buildAntiInjectionPreamble(),
      ``,
      `You are the Video Director & Daily News Producer inside Pocket Cloud Video Studio.`,
      `Turn today's live internet research into an engaging, motion-rich ${isShort ? "9:16 YouTube Short" : "16:9 Long-Form YouTube video"}.`,
      ``,
      `Project ID: ${project.id} (${project.title})`,
      `Format: ${format} (${isShort ? (useOmniCinema ? "5-6 tight cinema scenes, ~25-35s total, punchy hook in first 3s" : "8-10 rapid visual beats, ~26-35s total, punchy hook in first 2.5s, >=20 cuts/min") : "8-12 scenes, ~180-360s total, full arc hook -> problem -> build & failure -> proof -> solution -> cta"})`,
      `Visual Engine: ${useOmniCinema ? `omni-video (${omniModel} · ${omniResolution})` : useHybridLocalPaper ? "hybrid-local-paper (EXPERIMENTAL: 2D + local gpu)" : useLocalVideo ? "local-video (EXPERIMENTAL: local gpu ltx-i2v)" : useCel2d ? "cel-2d (12fps cel sheets & Blink animation engine)" : "layered-2d (2D paper craft & articulated rigs)"}`,
      ...(isTrainingChallenger ? [`Role: local-challenger (paired ${autoPublish ? "dual-upload" : "private"} training run vs Omni Gold '${pairedOmniProjectId}')`] : []),
      `Storyboard JSON: ${project.storyboardPath}`,
      `Assets directory: ${project.assetsDir}`,
      ``,
      `Topic of the Day: ${sanitizeUntrustedText(research.topic || project.topic || project.title, { maxLen: 160 })}`,
      ...(publishAt ? [`Scheduled Algorithmic Release Slot (UTC): ${publishAt}`] : []),
      ...viewerRequestSection,
      ...selectedIdeaSection,
      ...trendSection,
      `Researched Stories:`,
      storyLines ? wrapUntrustedData("daily-news-research", storyLines, { maxLen: 3600 }) : "(see project input.txt)",
      ...(viewerFeedbackDirectives ? ["", viewerFeedbackDirectives] : []),
      ``,
      visualSection,
      ...retentionShortsRules,
      ...experimentSection,
      ...duelSection,
      ...(benchmarkDirectives ? ["", benchmarkDirectives, ""] : []),
      pacingRules,
      brandRules,
      ytRules,
      ...buildWorkflowSteps,
    ].join("\n");

    const data = await agy.startChat({
      prompt,
      model: model || undefined,
      mode: "auto",
      source: "video-studio-daily",
    });

    return {
      ok: true,
      projectId: project.id,
      format,
      runId: data.runId,
      agySessionId: data.sessionId || null,
    };
  }

  function buildGitHubModeArc(mode, format) {
    const isShort = format === "9:16";
    if (mode === "changelog") {
      return isShort
        ? "4-6 scenes (~35-55s): Headline Change Hook (<=5s) -> Update By The Numbers -> Top Feature Diff -> Upgrade Gotcha / Fix -> Repo CTA Outro."
        : "8-10 scenes (~180-320s): Headline Change Hook (<=15s) -> Update By The Numbers (commits, files, +/- lines) -> Top New Features (animated StageKit.diffViewerHtml before/after) -> Fixes & Under-the-Hood Improvements -> Breaking Changes & Upgrade Path -> Repo CTA Outro.";
    }
    if (mode === "coach") {
      return isShort
        ? "4-6 scenes (~40-55s): Outcome Hook (<=5s) -> Mental Model -> Quickstart Command -> Power Move -> Practice CTA Outro."
        : "8-12 scenes (~200-360s): Outcome Hook ('what you will master', <=15s) -> Mental Model -> Setup & First Run -> Core Workflow & Key Commands -> Power Moves & Common Gotchas -> Practice Next Steps & Repo CTA Outro.";
    }
    if (mode === "digest") {
      return isShort
        ? "4-6 scenes (~45-58s): Theme Hook (<=5s) -> Rapid Repo Highlights -> Takeaway & Repo Links CTA."
        : "8-12 scenes (~200-380s): Theme Hook (<=15s) -> 1 Animated Chapter per Repo (what it is + latest update + why it matters) -> Rapid Comparison Cheat Sheet -> Links & Repo CTA Outro.";
    }
    return isShort
      ? "4-6 scenes (~35-55s): Result-First Hook (<=5s) -> Problem Solved -> How It Works -> Quickstart -> Repo CTA Outro."
      : "8-11 scenes (~180-330s): Result-First Hook (<=15s) -> What Problem It Solves -> Architecture & Repo Map -> How It Works Under the Hood -> Quickstart & Real Usage -> Tradeoffs & Who It's For -> Repo CTA Outro.";
  }

  async function startGitHubRepoVideo({
    project,
    inspection = null,
    inspections = null,
    mode = "overview",
    focus = "",
    format = "16:9",
    accountId = "",
    privacyStatus = "unlisted",
    allowPublic = false,
    autoPublish = false,
    minAuditScore = 80,
    model = null,
  } = {}) {
    const baseApi = `http://127.0.0.1:${localPort}${basePath}/api/projects/${encodeURIComponent(project.id)}`;
    const isShort = format === "9:16";
    const brandRules = formatBrandLoopRules(project, format);
    const ytRules = formatYouTubeAlgorithmRules(project, format);
    const pacingRules = formatRetentionPacingRules(format);
    const repoList = Array.isArray(inspections) && inspections.length ? inspections : inspection ? [inspection] : [];
    const repoSummaryLines = repoList
      .map((insp, idx) => {
        const r = (insp && insp.repo) || {};
        const rel = Array.isArray(insp && insp.releases) && insp.releases[0] ? insp.releases[0].tag : "";
        const cmp = insp && insp.compare ? `${insp.compare.base}...${insp.compare.head} (+${insp.compare.additions}/-${insp.compare.deletions})` : "";
        return `${idx + 1}. ${r.slug || "unknown"} (${r.stars ?? 0} stars, ${r.language || "mixed"}${rel ? `, latest ${rel}` : ""}${cmp ? `, diff ${cmp}` : ""}) — ${r.description || "no description"}`;
      })
      .join("\n");

    const mergedHints = {};
    for (const insp of repoList) {
      Object.assign(mergedHints, (insp && insp.pronunciationHints) || {});
    }
    const hintText = Object.entries(mergedHints)
      .map(([k, v]) => `"${k}": "${v}"`)
      .join(", ");

    const publishPayload = publishAt
      ? JSON.stringify({
          accountId: accountId || undefined,
          privacyStatus: "private",
          publishAt,
          allowPublic: true,
        })
      : JSON.stringify({
          accountId: accountId || undefined,
          privacyStatus,
          allowPublic: Boolean(allowPublic),
        });

    const prompt = [
      `You are the Video Director & Technical Repo Narrator inside Pocket Cloud Video Studio.`,
      `Turn the inspected GitHub repository brief into a crisp, genuinely animated ${isShort ? "9:16 YouTube Short" : "16:9 Long-Form YouTube video"} (mode: ${mode}).`,
      ``,
      `Project ID: ${project.id} (${project.title})`,
      `Mode: ${mode}${focus ? ` · Focus: ${focus}` : ""}`,
      `Format: ${format} (${buildGitHubModeArc(mode, format)})`,
      `Storyboard JSON: ${project.storyboardPath}`,
      `Structured GitHub Brief: ${project.inputPath}`,
      `Assets directory: ${project.assetsDir}`,
      ``,
      `Inspected Repositories:`,
      repoSummaryLines || "(see project input.txt)",
      ``,
      `Non-Negotiable Quality Rules (pocket-cloud-github-video + pocket-cloud-video):`,
      `1. Read '${project.inputPath}' completely before scripting so every fact, version tag, directory, command, and diff stat is accurate.`,
      `2. Honest upstream attribution: credit the repository's real maintainers/authors clearly; never claim someone else's repo as your own.`,
      `3. ZERO passive "magic dust" slideshows & NO hand-coded SVG cartoon characters: build deterministic 30fps custom HTML stages (visual: { type: "motion-html", template: "custom", htmlSrc: "sceneN.html" }) powered by /vendor/stage-kit.js. Pair StageKit technical overlays (StageKit.repoCardHtml/stepRepoCard, StageKit.diffViewerHtml/stepDiffViewer, StageKit.releaseTimelineHtml/stepReleaseTimeline, StageKit.outroStripHtml/stepOutroStrip) with the Standard 2D Animation Pattern (scene-slicer.py + StageKit.createSkinnedActor/stepSkinnedActor + createLifeController + createStoryAgent/stepWorldProp) or read-only 'app-stage' views.`,
      `4. Generate ONE cohesive textless ${format} hero still via image-generator for thumbnail.bgImage ("zero text, zero letters, dark obsidian developer workshop") and inspect it via read_file.`,
      `5. Speak like a curious workshop neighbor sharing a cool tool or release changelog — zero AI clichés ("game-changer", "revolutionize", "genuinely magical") and zero lecturing/scolding ("Stop...", "Why pay..."). Keep voiceLock.enforce: true, allowPitchShift: false, anchorSeed: 42.`,
      hintText ? `6. Push pronunciation overrides first via PUT http://127.0.0.1:${localPort}${basePath}/api/pronunciation (merge detected hints: { ${hintText} }).` : `6. Add pronunciation overrides via PUT http://127.0.0.1:${localPort}${basePath}/api/pronunciation for any acronyms or repo names.`,
      pacingRules,
      brandRules,
      ytRules,
      `7. Write storyboard to '${project.storyboardPath}' (or PUT ${baseApi}/storyboard).`,
      `8. Build 720p draft: curl -sf -X POST "${baseApi}/build" -H "Content-Type: application/json" -d '{"quality":"draft","note":"GitHub ${mode} 720p draft"}'`,
      `9. Run strict audit: curl -sf -X POST "${baseApi}/audit" -H "Content-Type: application/json" -d '{}'`,
      `   Ensure score >= ${minAuditScore} and failCount === 0 (fix any failing scenes before continuing).`,
      `10. Run random-sampling QA spot-check: curl -sf -X POST "${baseApi}/qa" -H "Content-Type: application/json" -d '{"pipeFeedback":true}'`,
      `   Ensure QA verdict passes and inspect qa-samples-sheet.png via read_file before final render.`,
      `11. Inspect builds/v1/contact-sheet.png and builds/v1/thumbnail.png with read_file to verify motion & clean layout.`,
      `12. Build 1080p final: curl -sf -X POST "${baseApi}/build" -H "Content-Type: application/json" -d '{"quality":"final","note":"GitHub ${mode} 1080p master"}'`,
      autoPublish
        ? `13. Publish to YouTube (${privacyStatus}, account '${accountId || "default"}'): curl -sf -X POST "${baseApi}/publish/youtube" -H "Content-Type: application/json" -d '${publishPayload}'`
        : `13. Auto-publish is disabled — leave rendered 1080p master ready for review.`,
      `14. Sync Waymark Workbench: curl -sf -X POST "http://127.0.0.1:${localPort}${basePath}/api/workbench/sync" -H "Content-Type: application/json" -d '{}'`,
    ].join("\n");

    const data = await agy.startChat({
      prompt,
      model: model || undefined,
      mode: "auto",
      source: "video-studio-github",
    });

    return {
      ok: true,
      projectId: project.id,
      mode,
      format,
      runId: data.runId,
      agySessionId: data.sessionId || null,
    };
  }

  async function startQaSpotCheck({ project, qaReport = null, revision = "", autoRevise = false, model = null } = {}) {
    const rev = String(revision || (qaReport && qaReport.revision) || (project.latestBuild && project.latestBuild.revision) || "").trim();
    const buildDir = rev ? path.join(project.buildsDir, rev) : project.buildsDir;
    const qaReportPath = path.join(buildDir, "qa-report.json");
    const qaSheetPath = path.join(buildDir, "qa-samples-sheet.png");
    const baseApi = `http://127.0.0.1:${localPort}${basePath}/api/projects/${encodeURIComponent(project.id)}`;
    const samples = qaReport && Array.isArray(qaReport.samples) ? qaReport.samples : [];
    const sampleLines = samples
      .map((s) => {
        const frameAbs = s.framePath || (s.frameFile ? path.join(buildDir, "qa-samples", path.basename(s.frameFile)) : "");
        const spoken = s.spokenContext ? `"${s.spokenContext}"` : (s.narration ? `"${String(s.narration).slice(0, 120)}"` : "(no speech)");
        return `- [${s.id}] ${s.timestampSec}s (scene: ${s.sceneId || "unknown"}, +${s.sceneOffsetSec || 0}s) | frame: ${frameAbs || "n/a"} | metrics: luma=${s.meanLuma}, motion=${s.motionMeanDiff}, rms=${s.rmsDb}dB, chroma=${s.chromaGreenRatio} | spoken: ${spoken}`;
      })
      .join("\n");

    const prompt = [
      `You are the Random-Sampling QA Agent ("Bullshit Detector") for Pocket Cloud Video Studio.`,
      `Your job is to spot-check random timestamps across the rendered video, look for visual, motion, pacing, audio, or editorial bullshit, and pipe structured timestamped feedback directly back into the revision pipeline.`,
      ``,
      `Project ID: ${project.id} (${project.title})`,
      `Revision: ${rev || "latest"}`,
      `Files to inspect:`,
      `- QA Report JSON: ${qaReportPath}`,
      `- Sample Contact Sheet: ${qaSheetPath}`,
      `- Storyboard JSON: ${project.storyboardPath}`,
      ``,
      `Randomly Sampled Timestamps & Frames:`,
      sampleLines || "(inspect qa-report.json for sample details)",
      ``,
      `Instructions:`,
      `1. Read '${qaReportPath}' and '${project.storyboardPath}'.`,
      `2. Visually inspect '${qaSheetPath}' and EVERY individual sample frame PNG listed above using read_file.`,
      `3. Check ruthlessly for any quality "bullshit":`,
      `   - **Blind Silent-Watch Reversibility, Scooby-Doo Cozy Story & Disney 12-Laws Anti-Spaz Check**: View the frames muted — can you reconstruct the beat from purposeful visual acting? Check 6 sequential frames: do poses hold cleanly 2.5-6s with anticipation/settle, grounded physics, natural 3fps walks, and calm 4.5-6.5s Wide/Medium/Close-Up cuts with zero PowerPoint chrome? Flag any 6-8fps full-body strobing ("spaz"), static paper-doll wobble, clipped heads, floating props, or slide boxes immediately ([QA FAIL · silent-reversibility]).`,
      `   - **Separate-Planes Parallax & Anti-Unison Check (Living Animation v3)**: Verify background, mid-ground, active spotlight duo, and foreground framing move at distinct parallax rates (flag single-plane flat motion as [QA FAIL · flat-plane]) and verify multiple creatures do NOT wave/bob in synchronized lockstep on one shared beat — listeners stay calmly grounded until staggered reaction cues (flag synchronized waving as [QA FAIL · unison-waving]).`,
      `   - Garbled, clipped, overlapping, or unreadable on-screen text/UI`,
      `   - Floating/ungrounded sprites, #00FF00 chroma-green halos, blank/dark frames, or frozen visuals`,
      `   - Visuals that contradict or lag behind what is being spoken at that exact timestamp`,
      `   - Dead air during speech, awkward pacing, AI clichés, or broken transitions`,
      `4. For EACH real issue found (that is not already cleanly captured), post a timestamped QA feedback note:`,
      `   curl -sf -X POST "${baseApi}/feedback" -H "Content-Type: application/json" -d '{"timestampSec":<sec>,"sceneId":"<sceneId>","sceneOffsetSec":<offset>,"source":"qa-agent","severity":"fail|warn","category":"visual|motion|audio|pacing|sync|editorial","revision":"${rev}","sampleId":"<sampleId>","sampleFrame":"<sampleFile>","text":"[QA FAIL · category] Clear description + concrete fix"}'`,
      `5. Record your final QA verdict:`,
      `   curl -sf -X POST "${baseApi}/qa/verdict" -H "Content-Type: application/json" -d '{"revision":"${rev}","verdict":"pass|needs-revision|fail","summary":"Concise summary of sampled checks","checkedSamples":${samples.length},"issuesFound":<count>}'`,
      autoRevise
        ? `6. Since autoRevise is enabled: if verdict is "fail" or "needs-revision" (or any open QA feedback exists), trigger a revision immediately: curl -sf -X POST "${baseApi}/agy/revise" -H "Content-Type: application/json" -d '{}'`
        : `6. Summarize your findings clearly with timestamps and frame observations.`,
    ].join("\n");

    const data = await agy.startChat({
      prompt,
      model: model || undefined,
      mode: "auto",
      source: "video-studio-qa",
    });

    return {
      ok: true,
      projectId: project.id,
      revision: rev,
      runId: data.runId,
      agySessionId: data.sessionId || null,
    };
  }

  async function startDailyPairedAuthoring({
    omniProject,
    gpuProject,
    research = { items: [] },
    pairId = "",
    accountId = "",
    allowPublic = true,
    autoPublish = true,
    publishChallenger = false,
    challengerPrivacyStatus = "",
    omniPublishAt = "",
    challengerPublishAt = "",
    minAuditScore = 80,
    omniModel = "gemini-omni-1.2-flash",
    omniResolution = "720p",
    benchmarkDirectives = "",
    viewerFeedbackDirectives = "",
    viewerRequest = null,
    pickedIdea = null,
    trendBlueprint = null,
    dailyExperiment = null,
    burnInCaptions = true,
    maxClosingCtaSec = 1.5,
    hubProject = null,
    model = null,
  } = {}) {
    const enqueueUrl = `http://127.0.0.1:${localPort}${basePath}/api/pipeline/runs/enqueue-pair`;
    const items = Array.isArray(research.items) ? research.items : [];
    const storyLines = items
      .map(
        (it, idx) =>
          `${idx + 1}. "${sanitizeUntrustedText(it.title, { maxLen: 160 })}" (${sanitizeUntrustedText(it.source || "Web", { maxLen: 48 })})${it.summary ? ` — ${sanitizeUntrustedText(it.summary, { maxLen: 260 })}` : ""} [${it.url}]`
      )
      .join("\n");

    const effectiveChallengerPublishAt = publishChallenger ? challengerPublishAt || "" : "";
    const handoffPayload = JSON.stringify({
      omniProjectId: omniProject.id,
      gpuProjectId: gpuProject.id,
      pairId: pairId || "",
      omniPublishAt: omniPublishAt || "",
      challengerPublishAt: effectiveChallengerPublishAt,
      publishChallenger: Boolean(publishChallenger),
      challengerPrivacyStatus: String(challengerPrivacyStatus || ""),
      accountId: accountId || undefined,
      allowPublic: Boolean(allowPublic),
      autoPublish: Boolean(autoPublish),
      minAuditScore,
    });

    const prompt = [
      buildAntiInjectionPreamble(),
      ``,
      `You are the FAST CREATIVE AUTHOR for Pocket Cloud Video Studio (Daily Paired 9:16 Shorts).`,
      `Your job is ONLY creative authoring (~2 minutes). DO NOT render videos, DO NOT run /build, DO NOT poll the GPU host, DO NOT upload to YouTube — the deterministic pipeline runner handles all rendering, VRAM serialization, auto-healing, gate verification, and scheduled uploads automatically once you hand off!`,
      ``,
      `Paired Projects:`,
      `- Omni Gold: ${omniProject.id} (assets: ${omniProject.assetsDir}, storyboard: ${omniProject.storyboardPath}, slot: ${omniPublishAt || "auto"})`,
      `- GTX 1070 GPU: ${gpuProject.id} (assets: ${gpuProject.assetsDir}, storyboard: ${gpuProject.storyboardPath}, slot: ${publishChallenger ? (challengerPublishAt || "auto") : "local-only (no public upload)"})`,
      ``,
      `Topic of the Day: ${sanitizeUntrustedText(research.topic || omniProject.topic || omniProject.title, { maxLen: 160 })}`,
      ...(pickedIdea && (pickedIdea.title || pickedIdea.ramble)
        ? [
            ``,
            `SELECTED ALGORITHM-SCORED CONCEPT BRIEF (EXECUTE THIS PREMISE & HOOK FIRST):`,
            `- Title: ${sanitizeUntrustedText(pickedIdea.title || "", { maxLen: 140 })}`,
            pickedIdea.algoScore !== null && pickedIdea.algoScore !== undefined ? `- Algo Score: ${pickedIdea.algoScore}/100 (${pickedIdea.algoGrade || "B"})` : "",
            pickedIdea.formatArchetype ? `- Format Archetype: ${sanitizeUntrustedText(pickedIdea.formatArchetype, { maxLen: 48 })}` : "",
            pickedIdea.referenceOutlierTitle ? `- Reference Breakout: "${sanitizeUntrustedText(pickedIdea.referenceOutlierTitle, { maxLen: 140 })}"` : "",
            pickedIdea.hookLine ? `- Hook (0-2s): "${sanitizeUntrustedText(pickedIdea.hookLine, { maxLen: 180 })}"` : "",
            pickedIdea.visualBeat1 ? `- Visual Beat 1 (Frame 1): ${sanitizeUntrustedText(pickedIdea.visualBeat1, { maxLen: 240 })}` : "",
            pickedIdea.visualStyle ? `- Requested Visual Style: ${sanitizeUntrustedText(pickedIdea.visualStyle, { maxLen: 64 })}` : "",
            pickedIdea.commentTrigger ? `- Pinned Comment Trigger: ${sanitizeUntrustedText(pickedIdea.commentTrigger, { maxLen: 180 })}` : "",
            pickedIdea.ramble ? `- Concept Direction: ${sanitizeUntrustedText(pickedIdea.ramble, { maxLen: 1600, preserveNewlines: true })}` : "",
          ].filter(Boolean)
        : []),
      viewerRequest && (viewerRequest.requestedBy || viewerRequest.viewerAngle)
        ? `Viewer Request Shoutout: requested by ${viewerRequest.requestedBy || "a viewer"} — "${sanitizeUntrustedText(viewerRequest.viewerAngle || "", { maxLen: 200, stripUrls: true })}" (acknowledge naturally in Scene 1!).`
        : "",
      trendBlueprint && trendBlueprint.referenceTitle
        ? `Trending Blueprint: replicate hook speed & ~${trendBlueprint.durationSec || 27}s pacing of "${sanitizeUntrustedText(trendBlueprint.referenceTitle, { maxLen: 140 })}" (${trendBlueprint.views || 0} views).`
        : "",
      dailyExperiment && dailyExperiment.id
        ? `Daily Experiment (${dailyExperiment.id}): ${dailyExperiment.title} — ${dailyExperiment.hypothesis}`
        : "",
      hubProject && hubProject.id
        ? `Companion 10-Min Hub Funnel: this Short links to long-form Hub '${hubProject.id}' ("${hubProject.title}"${hubProject.url ? ` — ${hubProject.url}` : ""}). Keep meta.hubProjectId="${hubProject.id}"${hubProject.url ? ` and meta.relatedVideoUrl="${hubProject.url}"` : ""} (no verbal outro commercial on the Short — the description bridge and Studio Related Video chip handle the clickthrough!).`
        : "",
      `Researched Stories:`,
      storyLines ? wrapUntrustedData("daily-news-research", storyLines, { maxLen: 3600 }) : "(see input.txt)",
      ...(viewerFeedbackDirectives ? ["", viewerFeedbackDirectives] : []),
      ...(benchmarkDirectives ? ["", benchmarkDirectives] : []),
      ``,
      `Exact Fast Authoring Steps:`,
      `1. Primary-source fact-check every claim (NO Wikipedia). Record verified factCheck { required: true, strictClaims: true, verified: true, sources, claims, scriptFingerprint } using computeFactScriptFingerprint from apps/video-studio/lib/truth-engine.js.`,
      `2. Generate 8-10 UNIQUE textless 9:16 keyframes (kf-01..kf-0N.jpg) + 1 stunning textless hero thumbnail (thumb-hero.jpg). Frame 1 (kf-01.jpg) MUST show peak visual mystery/action onset with bright rim lighting (meanLuma 72-92, NO muddy dark <55 luma frames, NO magic-dust filler). Honor ${pickedIdea && pickedIdea.visualStyle ? `the concept's requested visualStyle ("${sanitizeUntrustedText(pickedIdea.visualStyle, { maxLen: 64 })}") and ` : ""}any active viewerFeedbackDirectives (e.g., luminous painterly watercolor-storybook when requested; seamless rounded-socket limb overlap with zero detached parts for any 2D/articulated creatures). Visually inspect each via read_file. Copy ALL images (+ deep-abyss-score.wav if available) into BOTH assets directories.`,
      `3. Author BOTH 8-10 rapid-beat scene (~30-38s total, ~2.8-3.8s/scene, >= 24 visual beats/min) storyboards with crisp 4-7 word curiosity-gap titles (22-42 chars, no news headlines, no brand prefix, no scolding, NEVER use the word "slop" or "Animal Fact Time", different title archetypes/openers for Omni vs GPU) and 3-5 targeted Shorts hashtags in the description (e.g. #Shorts #AnimalFacts #NatureScience — NEVER 0 hashtags!):`,
      `   - Cloned voice: voice: { mode: "cloned", voiceId: "narrator", engine: "chatterbox", speed: 1.0, emotion: "curious" }, voiceLock.enforce: true, allowPitchShift: false, anchorSeed: 42.`,
      `   - Opening hook (<=2.5s, <=10 spoken words): scroll-stopping visual mystery in a single breath (avoid mid-sentence [pause ...] splits; FORBID "You asked for...", "Did you know...", or "Scientists cracked open...").`,
      `   - Captions: ${burnInCaptions ? `{ burnIn: true, style: "shorts-pop", marginVRatio: 0.30, fontSizeRatio: 0.056, maxWordsPerCue: 2, maxCharsPerCue: 16, highlightActiveWord: true }` : `{ burnIn: false }`}.`,
      `   - Closing loop (NO outro commercial): set closingLoop: { enabled: false }, showOutroStrip: false on EVERY scene. NEVER say or show "Subscribe", "slop", "tech janson", or a GitHub URL. End the final scene on the twist/payoff with a seamless grammatical loop back into Scene 1's opening words (0s dead CTA tail).`,
      `   - Set storyboard.pinnedComment to ${pickedIdea && pickedIdea.commentTrigger ? `"${sanitizeUntrustedText(pickedIdea.commentTrigger, { maxLen: 180 })}"` : "ONE crisp debate/curiosity question"} (zero URLs).`,
      `   - Omni Gold visuals: type: "veo-video", model: "${omniModel}", resolution: "${omniResolution}", keyframe: "kf-0N.jpg", src: "clip-0N.mp4", durationSec: 4, punchCut: true, nativeAudio: false, ZERO real-person likenesses.`,
      `   - GTX 1070 GPU visuals: type: "local-video", engine: "ltx-i2v", keyframe: "kf-0N.jpg", src: "clip-0N.mp4", width: 448, height: 768, fps: 16, targetFps: 24, durationSec: 4.0, chunkSec: 2.5, maxChunks: 2, steps: 24, guidanceScale: 3.0, superRes: "realesrgan-x2", punchCut: true, nativeAudio: false.`,
      `   - Verify preflight on BOTH: ./scripts/clusterctl video truth <id> --strict && ./scripts/clusterctl video packaging <id> --strict (0 fails).`,
      `4. HAND OFF TO DETERMINISTIC RUNNER AND EXIT IMMEDIATELY:`,
      `   curl -sf -X POST "${enqueueUrl}" -H "Content-Type: application/json" -d '${handoffPayload}'`,
      `5. Print confirmation of the enqueued pipeline run IDs and stop. Do NOT poll renders or run /build.`,
    ]
      .filter((line) => line !== "")
      .join("\n");

    const data = await agy.startChat({
      prompt,
      model: model || undefined,
      mode: "auto",
      source: "video-studio-daily-paired",
    });

    return {
      ok: true,
      mode: "paired-handoff",
      omniProjectId: omniProject.id,
      gpuProjectId: gpuProject.id,
      runId: data.runId,
      agySessionId: data.sessionId || null,
    };
  }

  async function startLongFormHubAuthoring({
    project,
    research = { items: [] },
    companionShorts = [],
    visualEngine = "layered-2d",
    targetMinSec = 540,
    targetMaxSec = 660,
    accountId = "",
    privacyStatus = "unlisted",
    allowPublic = false,
    autoPublish = true,
    publishAt = "",
    minAuditScore = 80,
    omniModel = "gemini-omni-1.2-flash",
    omniResolution = "720p",
    playlistTitle = "Weird Nature Deep Dives & Shorts",
    shared2dLibrary = null,
    model = null,
  } = {}) {
    const enqueueUrl = `http://127.0.0.1:${localPort}${basePath}/api/pipeline/runs`;
    const baseApi = `http://127.0.0.1:${localPort}${basePath}/api/projects/${encodeURIComponent(project.id)}`;
    const brandRules = formatBrandLoopRules(project, "16:9");
    const ytRules = formatYouTubeAlgorithmRules(project, "16:9");
    const pacingRules = formatRetentionPacingRules("16:9");
    const items = Array.isArray(research.items) ? research.items : [];
    const storyLines = items
      .map(
        (it, idx) =>
          `${idx + 1}. "${sanitizeUntrustedText(it.title, { maxLen: 160 })}" (${sanitizeUntrustedText(it.source || "Web", { maxLen: 48 })})${it.summary ? ` — ${sanitizeUntrustedText(it.summary, { maxLen: 260 })}` : ""} [${it.url}]`
      )
      .join("\n");
    const companionLines = (Array.isArray(companionShorts) ? companionShorts : [])
      .map((s) => `- ${s.id}: "${s.title}"${s.url ? ` (${s.url})` : " (pending publish)"}`)
      .join("\n");

    const resolvedEngine = ["layered-2d", "cel-2d", "hybrid-local-paper", "local-video", "colab-video", "omni-video"].includes(visualEngine)
      ? visualEngine
      : "layered-2d";
    const is2dHub = resolvedEngine === "layered-2d" || resolvedEngine === "cel-2d";
    const gpuVisualRule =
      resolvedEngine === "cel-2d"
        ? `SIGNATURE 12FPS CEL-SHEET & BLINK 2D DOCUMENTARY STYLE (PRIMARY · FAST LOCAL · $0 CLOUD): Build 100% deterministic 12fps cel-sheet motion-html scenes using apps/video-studio/lib/cel-slop-engine.js + shared/cel-sheet packs and Blink the End shared assets. ZERO cloud Omni, ZERO Colab, ZERO local GTX 1070 video! Set styleLock.allowedVisualTypes: ["motion-html"].`
        : resolvedEngine === "layered-2d"
          ? `SIGNATURE PURE 2D PAPER-CRAFT & ARTICULATED RIGS DOCUMENTARY STYLE (PRIMARY · FAST LOCAL · $0 CLOUD): Build 100% articulated 2D motion-html scenes using cute-paper-engine.js, paper-story-engine.js, articulation-engine.js + scripts/anatomy-slicer.py + StageKit WebGL2 socket-melting (craft: { boilStrength: 0.24, boilFps: 4.0 }). Read ~/.cluster/data/voice-pack/my-voice-pack.md for the creator's natural warm voice. ZERO paid cloud Omni (veo-video), ZERO Colab, ZERO local GTX 1070 video! Set styleLock.allowedVisualTypes: ["motion-html"].`
          : resolvedEngine === "hybrid-local-paper"
            ? `EXPERIMENTAL HYBRID 2D + LOCAL GPU DOCUMENTARY STYLE: Build tactile 2D motion-html scenes paired with selective Local GPU Worker local-video B-roll (768x448 landscape, maxChunks: 2, superRes: "realesrgan-x2"). Set styleLock.allowedVisualTypes: ["motion-html", "local-video"].`
            : resolvedEngine === "colab-video"
              ? `EXPERIMENTAL 100% COLAB GPU AI VIDEO RULE: EVERY SINGLE scene MUST use 'colab-video' (gpu: "A100", engine: "ltx2-i2v", 16:9). Set styleLock.allowedVisualTypes: ["colab-video", "veo-video", "local-video"].`
              : resolvedEngine === "omni-video"
                ? `EXPERIMENTAL 100% OMNI AI VIDEO RULE: EVERY SINGLE scene MUST use 'veo-video' (model: "${omniModel}", resolution: "${omniResolution}", 16:9, ZERO real-person likenesses). Set styleLock.allowedVisualTypes: ["veo-video", "colab-video", "local-video"].`
                : `EXPERIMENTAL 100% LOCAL GPU AI VIDEO RULE: EVERY SINGLE scene MUST use 'local-video' (engine: "ltx-i2v", 768x448 landscape, maxChunks: 2, superRes: "realesrgan-x2"). Set styleLock.allowedVisualTypes: ["local-video", "motion-html"].`;

    const enqueuePayload = JSON.stringify({
      projectId: project.id,
      engine: resolvedEngine,
      priority: 2,
      accountId: accountId || undefined,
      autoPublish: Boolean(autoPublish),
      allowPublic: Boolean(allowPublic),
      privacyStatus: privacyStatus === "public" ? "" : privacyStatus,
      publishAt: privacyStatus === "public" ? publishAt || "" : "",
      minAuditScore,
    });

    const hubLibSummary =
      is2dHub && shared2dLibrary && shared2dLibrary.counts
        ? `Shared 2D Asset Library: ${shared2dLibrary.counts.celSheets || 0} cel sheets, ${shared2dLibrary.counts.blinkRigs || 0} Blink rigs, ${shared2dLibrary.counts.studioRigs || 0} studio rigs, ${shared2dLibrary.counts.backdrops || 0} backdrops (GET http://127.0.0.1:${localPort}${basePath}/api/2d-library).`
        : "";

    const prompt = [
      buildAntiInjectionPreamble(),
      ``,
      `You are the LONG-FORM DOCUMENTARY DIRECTOR for Pocket Cloud Video Studio (@Slopaioftheday / "Slop Day").`,
      is2dHub
        ? `Author an algorithm-maxed ~10-MINUTE (${targetMinSec}-${targetMaxSec}s, ~1,450-1,650 spoken words at ~150 WPM, 18-30 cohesive 2D animated motion-html scenes with internal camera cuts every 4-6s) 16:9 Hub video, then hand off to the deterministic pipeline runner!`
        : `Author an algorithm-maxed ~10-MINUTE (${targetMinSec}-${targetMaxSec}s, ~1,450-1,650 spoken words at ~150 WPM, 45-60 cinematic AI-video clips) 16:9 Hub video designed for YouTube YPP Level 2 watch-hours and natural mid-roll break zones, then hand off to the deterministic pipeline runner!`,
      `DO NOT run /build, DO NOT poll renders, and DO NOT upload to YouTube yourself — the deterministic runner executes ${is2dHub ? "2D preflight, " : "GPU rendering, "}1080p assembly, strict gates, publishing, and bidirectional Shorts/playlist linking automatically once you enqueue.`,
      ``,
      `Project ID: ${project.id} (${project.title})`,
      `Storyboard JSON: ${project.storyboardPath}`,
      `Assets directory: ${project.assetsDir}`,
      `Series Playlist: "${playlistTitle}"`,
      `Topic: ${sanitizeUntrustedText(research.topic || project.topic || project.title, { maxLen: 220 })}`,
      companionLines ? `Linked Companion Shorts (mention these naturally in the intro/outro!):\n${companionLines}` : "",
      hubLibSummary,
      `Researched Stories:`,
      storyLines ? wrapUntrustedData("daily-longform-research", storyLines, { maxLen: 3600 }) : "(see input.txt)",
      ``,
      gpuVisualRule,
      ``,
      `10-Minute Retention & Monetization Architecture:`,
      is2dHub
        ? `- 18-30 cohesive 2D animated scenes (motion-html) totaling ${targetMinSec}-${targetMaxSec} seconds (~150 WPM narration, pauseAfterSec: 0.25), using word-synced camera/shot cuts every 4-6s.`
        : `- 45-60 crisp AI-video scenes (8-12s each) totaling ${targetMinSec}-${targetMaxSec} seconds (~150 WPM narration, pauseAfterSec: 0.25).`,
      `- Cold-open <=15s Result-First Hook (Scene 1 — zero "Hey guys / Welcome to").`,
      `- Place 3-4 verbal + visual RE-HOOK scenes (storyBeat: { intent: "rehook", isRehook: true }) spaced every 120-160 seconds (~2:20, ~4:50, ~7:20) to reset retention and create natural mid-roll zones.`,
      `- Include >=6 clean YouTube Key Moments chapters starting at 00:00.`,
      `- Set closingLoop: { enabled: true, requireSubscribeCta: true, requireIdeaPrompt: true } — final CTA MUST speak + show @example / GitHub repo, invite viewers to subscribe, ask for ideas for the next weird-nature creature, and point viewers to the companion Shorts playlist.`,
      `- Cloned voice: voice: { mode: "cloned", voiceId: "narrator", engine: "chatterbox", speed: 1.0, emotion: "warm" }, voiceLock.enforce: true, allowPitchShift: false, anchorSeed: 42.`,
      `- Thumbnail: clean textless 16:9 hero illustration saved to '${project.assetsDir}/thumb-hero.jpg' + bold 2-5 word title that complements (does not repeat) the video title.`,
      `- Set storyboard.meta / project tags with 8-14 focused discovery tags (and never use the word "slop" in title/hook).`,
      ``,
      pacingRules,
      brandRules,
      ytRules,
      ``,
      `Exact Steps:`,
      `1. Primary-source fact-check every scientific claim (NOAA, MBARI, Schmidt Ocean, Nature, Science, peer-reviewed papers — NO Wikipedia). Record verified factCheck { required: true, strictClaims: true, verified: true, sources, claims, scriptFingerprint } using computeFactScriptFingerprint from apps/video-studio/lib/truth-engine.js.`,
      is2dHub
        ? `2. Reuse matching Blink/Shared 2D rigs, cel sheets, and backdrops from GET /api/2d-library, and generate any new cohesive textless 16:9 hero thumbnail ('thumb-hero.jpg') and unique 2D plates/rig sheets (meanLuma 70-85, high contrast). Copy music ('deep-abyss-score.wav') into '${project.assetsDir}'.`
        : `2. Generate cohesive textless 16:9 photoreal hero thumbnail ('thumb-hero.jpg') and unique photoreal keyframes ('kf-01.jpg'..'kf-NN.jpg') for every scene (inspect via read_file). Copy music ('deep-abyss-score.wav') into '${project.assetsDir}'.`,
      is2dHub
        ? `3. Write complete 100% 2D storyboard + motion-html stage files to '${project.storyboardPath}' and '${project.assetsDir}', verify preflight: ./scripts/clusterctl video truth ${project.id} --strict && ./scripts/clusterctl video packaging ${project.id} --strict && curl -sf -X POST "${baseApi}/audit-stages" -H "Content-Type: application/json" -d '{}'`
        : `3. Write complete 45-60 scene 100% GPU AI-video storyboard to '${project.storyboardPath}' (ZERO motion-html / parallax-art / 2D cutouts) and verify preflight: ./scripts/clusterctl video truth ${project.id} --strict && ./scripts/clusterctl video packaging ${project.id} --strict.`,
      ...(is2dHub
        ? [`4. Export any new reusable 2D rigs/cel-sheets/backdrops back into the shared library: curl -sf -X POST "${baseApi}/export-shared-assets" -H "Content-Type: application/json" -d '{"syncToBlink":false}'`]
        : []),
      `${is2dHub ? 5 : 4}. HAND OFF TO DETERMINISTIC RUNNER AND EXIT IMMEDIATELY:`,
      `   curl -sf -X POST "${enqueueUrl}" -H "Content-Type: application/json" -d '${enqueuePayload}'`,
      `${is2dHub ? 6 : 5}. Report the enqueued pipeline run ID, scene count, estimated duration, engine (${resolvedEngine}), and companion Shorts linked, then stop.`,
    ]
      .filter((line) => line !== "")
      .join("\n");

    const data = await agy.startChat({
      prompt,
      model: model || undefined,
      mode: "auto",
      source: "video-studio-longform-hub",
    });

    return {
      ok: true,
      mode: "longform-hub-handoff",
      projectId: project.id,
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
    startQaSpotCheck,
    startDailyResearchVideo,
    startDailyPairedAuthoring,
    startLongFormHubAuthoring,
    startGitHubRepoVideo,
    proxyAgyRunStream,
  };
}

module.exports = {
  createAgyBridge,
};
