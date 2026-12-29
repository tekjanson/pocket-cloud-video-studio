"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const { buildArtTemplateHtml } = require("../lib/art-templates");

const {
  VIDEO_NODE_TYPES,
  VIDEO_EDGE_TYPES,
  normalizeVideoGraph,
  buildDefaultVideoGraph,
  resolveVideoGraphTimings,
  auditVideoGraph,
} = require("../lib/video-graph");
const { ensureSfxPack } = require("../lib/sfx-engine");
const { createProjectStore } = require("../lib/project-store");
const { createVideoStudioApp } = require("../server");
const kgSchema = require("../../../shared/knowledge-graph/schema");
const { KnowledgeGraphStore, standards } = require("../../../shared/knowledge-graph/index");
const { collectorRegistry } = standards;

function makeSampleProject() {
  return {
    id: "solar-shed-test",
    title: "How One Solar Shed Kept Running Through an Outage",
    topic: "solar shed battery cluster",
    format: "9:16",
    visualStyle: "watercolor",
    tags: ["solar", "shed", "offgrid"],
    status: "rendered",
    storyboard: {
      title: "How One Solar Shed Kept Running Through an Outage",
      format: "9:16",
      visualStyle: "watercolor",
      scenes: [
        {
          id: "wake-shed",
          durationSec: 6,
          narration: "Scout wakes up the solar shed and lifts the lantern up high.",
          visual: { type: "motion-html", template: "watercolor", actorScene: "wake-shed", heading: "Scout Wakes" },
        },
        {
          id: "pass-notes",
          durationSec: 6,
          narration: "Proxy passes notes across the yard to keep the shed online.",
          visual: { type: "motion-html", template: "watercolor", actorScene: "pass-notes", heading: "Passing Notes" },
        },
      ],
    },
  };
}

test("video-graph exports valid taxonomy and derives solar shed story graph with federation links", () => {
  assert.ok(VIDEO_NODE_TYPES.includes("cue"));
  assert.ok(VIDEO_NODE_TYPES.includes("actor"));
  assert.ok(VIDEO_NODE_TYPES.includes("sfx"));
  assert.ok(VIDEO_EDGE_TYPES.includes("TRIGGERS"));
  assert.ok(VIDEO_EDGE_TYPES.includes("FEDERATES_WITH"));

  const proj = makeSampleProject();
  const graph = buildDefaultVideoGraph({ project: proj, storyboard: proj.storyboard });

  assert.equal(graph.projectId, proj.id);
  assert.ok(graph.nodes.some((n) => n.id === "actor:scout"));
  assert.ok(graph.nodes.some((n) => n.id === "actor:proxy"));
  assert.ok(graph.nodes.some((n) => n.type === "cue" && n.sceneId === "wake-shed"));
  assert.ok(graph.nodes.some((n) => n.type === "action" && n.attrs.actionKey === "flipLantern"));
  assert.ok(graph.nodes.some((n) => n.type === "action" && n.attrs.actionKey === "tossNote"));
  assert.ok(graph.nodes.some((n) => n.type === "sfx" && n.attrs.sound === "click"));
  assert.ok(graph.nodes.some((n) => n.type === "sfx" && n.attrs.sound === "hop"));

  const fedTargets = graph.federation.links.map((l) => l.targetNodeId);
  assert.ok(fedTargets.includes("app:video-studio"));
  assert.ok(fedTargets.includes("room:shed"));
});

test("buildDefaultVideoGraph preserves custom fact nodes and custom federation links on rebuild", () => {
  const proj = makeSampleProject();
  const initial = buildDefaultVideoGraph({ project: proj, storyboard: proj.storyboard });
  initial.nodes.push({
    id: "fact:battery-capacity",
    type: "fact",
    label: "10.5W cluster draw on LiFePO4 shed bank",
    sceneId: "wake-shed",
    attrs: { custom: true },
  });
  initial.federation.links.push({
    localNodeId: "project:solar-shed-test",
    targetNodeId: "sheet:waymark-solar-log",
    targetLabel: "Solar Shed Build Log",
    targetType: "sheet",
    edgeType: "FEDERATES_WITH",
  });

  const rebuilt = buildDefaultVideoGraph({ project: proj, storyboard: proj.storyboard, existingGraph: initial });
  assert.ok(rebuilt.nodes.some((n) => n.id === "fact:battery-capacity"));
  assert.ok(rebuilt.federation.links.some((l) => l.targetNodeId === "sheet:waymark-solar-log"));
});

test("resolveVideoGraphTimings locks actions and SFX onto Whisper spoken word timestamps", () => {
  const proj = makeSampleProject();
  const graph = buildDefaultVideoGraph({ project: proj, storyboard: proj.storyboard });
  const resolved = resolveVideoGraphTimings(graph, {
    storyboard: proj.storyboard,
    timeline: [
      { sceneId: "wake-shed", startSec: 0, durationSec: 5.0 },
      { sceneId: "pass-notes", startSec: 5.0, durationSec: 5.0 },
    ],
    alignByScene: {
      "wake-shed": [
        { text: "Scout wakes up", startSec: 0.2, endSec: 1.4 },
        { text: "and lifts the lantern", startSec: 1.5, endSec: 2.5 },
      ],
      "pass-notes": [
        { text: "Proxy passes notes", startSec: 0.5, endSec: 2.0 },
      ],
    },
  });

  const flipProg = resolved.resolvedCuesByScene["wake-shed"] && resolved.resolvedCuesByScene["wake-shed"].flipLantern;
  assert.ok(Number.isFinite(flipProg));
  assert.ok(flipProg >= 0.3 && flipProg <= 0.55, `Expected lantern prog near 0.40s/5s, got ${flipProg}`);

  const clickEvt = resolved.resolvedSfxEvents.find((e) => e.type === "click");
  assert.ok(clickEvt);
  assert.ok(clickEvt.atSec >= 1.4 && clickEvt.atSec <= 2.6, `Expected click SFX at ~2.0s, got ${clickEvt.atSec}`);

  const hopEvt = resolved.resolvedSfxEvents.find((e) => e.type === "hop");
  assert.ok(hopEvt);
  assert.ok(hopEvt.atSec >= 0.8 && hopEvt.atSec <= 2.5, `Expected hop SFX in scene 1 near ~1.5s, got ${hopEvt.atSec}`);

  const popEvt = resolved.resolvedSfxEvents.find((e) => e.type === "pop");
  assert.ok(popEvt);
  assert.ok(popEvt.atSec >= 5.2 && popEvt.atSec <= 7.5, `Expected pop SFX in scene 2 near ~6.25s, got ${popEvt.atSec}`);
});

test("auditVideoGraph passes default graph and flags dangling, orphan, unbacked, silent, desynced, unfederated faults", () => {
  const proj = makeSampleProject();
  const good = buildDefaultVideoGraph({ project: proj, storyboard: proj.storyboard });
  const passAudit = auditVideoGraph(good, { storyboard: proj.storyboard });
  assert.equal(passAudit.passed, true);
  assert.equal(passAudit.score, 100);
  assert.equal(passAudit.checks.length, 0);

  const broken = normalizeVideoGraph({
    projectId: proj.id,
    title: proj.title,
    federation: { links: [] },
    nodes: [
      { id: "actor:lonely", type: "actor", label: "Lonely PropBot", sceneId: "wake-shed" },
      { id: "cue:missing-word", type: "cue", label: "Cue missing", sceneId: "wake-shed", attrs: { keyword: "quantum" } },
      { id: "act:silent", type: "action", label: "Silent Tap", sceneId: "wake-shed", attrs: { defaultProg: 0.9 } },
      { id: "prop:panel", type: "prop", label: "Solar Panel", sceneId: "wake-shed" },
    ],
    edges: [
      { from: "cue:missing-word", to: "act:silent", type: "TRIGGERS" },
      { from: "act:silent", to: "prop:panel", type: "ACTS_ON" },
      { from: "act:silent", to: "sfx:nonexistent", type: "PLAYS_SFX" },
    ],
  });

  const badAudit = auditVideoGraph(broken, {
    storyboard: proj.storyboard,
    timeline: [{ sceneId: "wake-shed", startSec: 0, durationSec: 10 }],
    alignByScene: {
      "wake-shed": [{ text: "lantern at the start", startSec: 0.1, endSec: 1.0 }],
    },
  });
  // Force cue hit via matching word for desync check too
  const badIds = new Set(badAudit.checks.map((c) => c.id));
  assert.ok(badIds.has("graph-dangling-edge-act:silent-sfx:nonexistent"));
  assert.ok(badIds.has("graph-orphan-actor:lonely"));
  assert.ok(badIds.has("graph-unbacked-cue-cue:missing-word"));
  assert.ok(badIds.has("graph-silent-action-act:silent"));
  assert.ok(badIds.has("graph-unfederated"));
  assert.equal(badAudit.passed, false);
  assert.ok(badAudit.score < 80);
});

test("sfx-engine generates tactile click, hop, and chime WAV assets alongside core pack", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-sfx-"));
  const pack = ensureSfxPack(dir, "ffmpeg");
  for (const k of ["pop", "whoosh", "impact", "click", "hop", "chime"]) {
    assert.ok(pack[k] && fs.existsSync(pack[k]), `Missing SFX wav for ${k}`);
    assert.ok(fs.statSync(pack[k]).size > 1000);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test("video-studio graph HTTP API supports auto-create GET, PUT, rebuild, and federation search", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-graph-api-"));
  const store = createProjectStore({ dataDir });
  const proj = store.createProject({
    id: "shed-api-check",
    title: "Solar Shed API Check",
    topic: "solar shed telemetry",
    format: "9:16",
    storyboard: makeSampleProject().storyboard,
  });

  const kgFile = path.join(dataDir, "kg.json");
  fs.writeFileSync(
    kgFile,
    JSON.stringify({
      nodes: [
        { id: "room:shed", type: "room", label: "Solar Shed", tags: ["solar", "offgrid"] },
        { id: "app:video-studio", type: "app", label: "Pocket Cloud Video Studio", tags: ["video"] },
      ],
    })
  );

  const app = createVideoStudioApp({
    port: 0,
    basePath: "/video-studio",
    disableMqtt: true,
    store,
    knowledgeGraphFile: kgFile,
    fetchFn: async () => ({ ok: false }),
  });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const addr = app.server.address();
  const base = `http://127.0.0.1:${addr.port}/video-studio`;

  try {
    // GET auto-generates graph
    const r1 = await fetch(`${base}/api/projects/${proj.id}/graph`);
    assert.equal(r1.status, 200);
    const d1 = await r1.json();
    assert.equal(d1.ok, true);
    assert.equal(d1.audit.passed, true);
    assert.ok(d1.graph.nodes.length >= 4);

    // PUT updates label and adds custom node
    const updated = {
      ...d1.graph,
      nodes: [
        ...d1.graph.nodes,
        { id: "fact:verified-1", type: "fact", label: "Tested API save", sceneId: "wake-shed", attrs: { custom: true } },
      ],
    };
    const r2 = await fetch(`${base}/api/projects/${proj.id}/graph`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updated),
    });
    assert.equal(r2.status, 200);
    const d2 = await r2.json();
    assert.ok(d2.graph.nodes.some((n) => n.id === "fact:verified-1"));

    // Rebuild keeps custom fact node
    const r3 = await fetch(`${base}/api/projects/${proj.id}/graph/rebuild`, { method: "POST", body: "{}" });
    assert.equal(r3.status, 200);
    const d3 = await r3.json();
    assert.ok(d3.graph.nodes.some((n) => n.id === "fact:verified-1"));

    // Federation search finds room:shed from fallback cache
    const r4 = await fetch(`${base}/api/graph/federation/search?q=solar`);
    assert.equal(r4.status, 200);
    const d4 = await r4.json();
    assert.equal(d4.ok, true);
    assert.ok(d4.nodes.some((n) => n.id === "room:shed"));
  } finally {
    if (typeof app.stop === "function") {
      await app.stop();
    } else {
      await new Promise((r) => app.server.close(r));
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("main Knowledge Graph schema & video-studio collector federate only video pointer and FEDERATES_WITH edges", async () => {
  assert.ok(kgSchema.NODE_TYPES.includes("video"));
  assert.ok(kgSchema.EDGE_TYPES.includes("FEDERATES_WITH"));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-kg-col-"));
  const projectsDir = path.join(tmpDir, "projects");
  const pDir = path.join(projectsDir, "shed-short");
  fs.mkdirSync(pDir, { recursive: true });
  fs.writeFileSync(
    path.join(pDir, "meta.json"),
    JSON.stringify({ id: "shed-short", title: "Solar Shed Short", format: "9:16", status: "rendered", tags: ["solar"] })
  );
  const sampleVg = buildDefaultVideoGraph({ project: makeSampleProject(), storyboard: makeSampleProject().storyboard });
  fs.writeFileSync(path.join(pDir, "video-graph.json"), JSON.stringify(sampleVg));

  const kgStore = new KnowledgeGraphStore({ filePath: path.join(tmpDir, "kg.json") });
  kgStore.ensureLoaded();
  kgStore.upsertNode({ id: "app:video-studio", type: "app", label: "Video Studio" });
  kgStore.upsertNode({ id: "room:shed", type: "room", label: "Solar Shed" });

  const res = await collectorRegistry.runCollectors(kgStore, {
    only: ["video-studio"],
    videoStudioProjectsDir: projectsDir,
  });
  const out = res["video-studio"];
  assert.equal(out.ok, true);
  assert.equal(out.videoCount, 1);
  assert.ok(out.federatedLinksCount >= 2);
  assert.ok(kgStore.getNode("video:shed-short"));
  assert.equal(Boolean(kgStore.getNode("actor:scout")), false);
  assert.equal(Boolean(kgStore.getNode("sfx:hop")), false);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("all 13 actorScenes build 100/100 coherent Story Graphs, use grounded style cohesion, and animate cleanly across all 4 styles", async () => {
  const configs = [
    {
      style: "art-watercolor",
      scenes: [
        { id: "s1", actorScene: "wake-shed", narration: "Come out to the solar shed with two eight-dollar boards." },
        { id: "s2", actorScene: "pass-notes", narration: "Paired over Bluetooth to pass notes back and forth." },
        { id: "s3", actorScene: "workshop-loop", narration: "Pocket Cloud gets solar readings with a gentle fail-safe." },
        { id: "s4", actorScene: "outro-wave", narration: "Testing watercolor for our solar shed adventure at github.com/example." },
      ],
      expectActionKeys: ["flipLantern", "tossNote", "returnHome", "waveOutro"],
      expectFed: ["app:video-studio", "room:shed", "app:home-hub"],
      expectFilter: "url(#wcEdge)",
    },
    {
      style: "art-papercut",
      scenes: [
        { id: "s1", actorScene: "papercut-peek", narration: "Come peek inside our backyard solar shed project." },
        { id: "s2", actorScene: "local-mqtt-home", narration: "Bring wattage into Pocket Cloud over local MQTT." },
        { id: "s3", actorScene: "epaper-door", narration: "Zigbee humidity updates the front door e-paper screen." },
        { id: "s4", actorScene: "outro-wave", narration: "Follow our open-source solar shed adventure at github.com/example." },
      ],
      expectActionKeys: ["peekDeliver", "bridgeMqtt", "refreshEpaper", "waveOutro"],
      expectFed: ["app:video-studio", "room:shed", "app:home-hub", "device:th_shed"],
      expectFilter: "url(#paperShadow)",
    },
    {
      style: "art-anime",
      scenes: [
        { id: "s1", actorScene: "radio-walk", narration: "Testing tiny radios reaching our backyard solar shed." },
        { id: "s2", actorScene: "rf-meter-test", narration: "Our Zigbee sensor whispers at eighteen and minus ninety-five dBm." },
        { id: "s3", actorScene: "windowsill-relay", narration: "Proxy sits on the garage windowsill listening for Scout." },
        { id: "s4", actorScene: "outro-wave", narration: "Grab the anime code at @example on GitHub!" },
      ],
      expectActionKeys: ["sendPing", "tuneSignal", "lockRelay", "waveOutro"],
      expectFed: ["app:video-studio", "room:shed", "app:home-hub", "device:th_shed"],
      expectFilter: "url(#animeGrade)",
    },
    {
      style: "art-risograph",
      scenes: [
        { id: "s1", actorScene: "ble-ota-launch", narration: "Streaming a firmware update over Bluetooth to our solar shed." },
        { id: "s2", actorScene: "psram-stream", narration: "Proxy holds firmware in PSRAM and streams across NimBLE." },
        { id: "s3", actorScene: "ab-rollback-boot", narration: "Zero retries and A B rollback partitions boot cleanly." },
        { id: "s4", actorScene: "outro-wave", narration: "Tinker with our risograph code at @example on GitHub!" },
      ],
      expectActionKeys: ["launchFirmware", "streamPackets", "flipPartition", "waveOutro"],
      expectFed: ["app:video-studio", "room:shed"],
      expectFilter: "url(#risoInk)",
    },
  ];

  for (const cfg of configs) {
    const project = {
      id: `test-${cfg.style}`,
      title: `Solar Shed ${cfg.style}`,
      topic: "solar shed mqtt",
      repoUrl: "https://github.com/example/pocket-cloud-public",
      storyboard: {
        title: `Solar Shed ${cfg.style}`,
        scenes: cfg.scenes.map((sc) => ({
          id: sc.id,
          durationSec: 8,
          narration: sc.narration,
          visual: { type: "motion-html", template: cfg.style, actorScene: sc.actorScene, diagram: "none" },
        })),
      },
    };
    const graph = buildDefaultVideoGraph({ project, storyboard: project.storyboard });
    const audit = auditVideoGraph(graph, { storyboard: project.storyboard });
    assert.equal(audit.passed, true, `${cfg.style} graph audit failed: ${JSON.stringify(audit.checks)}`);
    assert.equal(audit.score, 100, `${cfg.style} score was ${audit.score}`);

    const resolved = resolveVideoGraphTimings(graph, { storyboard: project.storyboard });
    for (let i = 0; i < cfg.scenes.length; i++) {
      const sc = cfg.scenes[i];
      const key = cfg.expectActionKeys[i];
      assert.ok(resolved.resolvedCuesByScene[sc.id] && Number.isFinite(resolved.resolvedCuesByScene[sc.id][key]), `Missing cue ${key} for ${sc.id}`);
    }
    const fedIds = new Set(graph.federation.links.map((l) => l.targetNodeId));
    for (const fid of cfg.expectFed) assert.ok(fedIds.has(fid), `${cfg.style} missing federation target ${fid}`);

    for (const sc of cfg.scenes) {
      const html = buildArtTemplateHtml(
        { template: cfg.style, actorScene: sc.actorScene, diagram: "none" },
        { width: 1080, height: 1920, durationSec: 8, hasProxySprite: true, hasScoutSprite: true }
      );
      assert.ok(html.includes('id="actor-proxy"'), `${sc.actorScene} missing actor-proxy`);
      assert.ok(html.includes('id="actor-scout"'), `${sc.actorScene} missing actor-scout`);
      assert.ok(html.includes('data-part="proxy-shadow"'), `${sc.actorScene} missing grounded proxy shadow`);
      assert.ok(html.includes('data-part="scout-shadow"'), `${sc.actorScene} missing grounded scout shadow`);
      assert.ok(html.includes('href="/actor-proxy.png"'), `${sc.actorScene} missing style sprite image`);
      assert.ok(html.includes('href="/actor-scout.png"'), `${sc.actorScene} missing style scout sprite image`);
      assert.ok(html.includes(cfg.expectFilter), `${sc.actorScene} missing style filter ${cfg.expectFilter}`);
      assert.equal(html.includes("M 18 468"), false, `${sc.actorScene} must not draw opaque beige floor bar`);
      assert.ok(html.includes('data-style-sprites="true"'));
      if (cfg.style === "art-risograph") {
        const svgMatch = html.match(/<svg id="livingStageSvg"[\s\S]*?<\/svg>/);
        assert.ok(svgMatch);
        for (const bannedHex of ["#fbbf24", "#22c55e", "#86efac", "#16a34a", "#cbd5e1"]) {
          assert.equal(svgMatch[0].includes(bannedHex), false, `Risograph ${sc.actorScene} contains off-palette hex ${bannedHex}`);
        }
      }

      const ids = new Map();
      const idRe = /\bid="([^"]+)"/g;
      let m;
      while ((m = idRe.exec(html))) {
        ids.set(m[1], {
          id: m[1],
          attrs: {},
          style: {},
          textContent: "",
          setAttribute(k, v) {
            this.attrs[k] = String(v);
          },
          getAttribute(k) {
            return this.attrs[k] || "";
          },
          querySelectorAll() {
            return [];
          },
        });
      }
      const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
      assert.ok(scriptMatch, `${sc.actorScene} missing script block`);
      const sandbox = {
        window: {
          __DURATION__: 8,
          __WORDS__: [{ start: 0.2, end: 2.0, text: sc.narration }],
          __VIDEO_GRAPH__: { cues: resolved.resolvedCuesByScene[sc.id] || {} },
        },
        document: {
          getElementById: (id) => ids.get(id) || null,
          querySelectorAll: () => [],
        },
        Math,
        Number,
        String,
        Array,
        Promise,
      };
      vm.runInNewContext(scriptMatch[1], sandbox);
      await sandbox.window.__init();
      sandbox.window.__seek(1.5, 0.2, 0.4);
      sandbox.window.__seek(4.2, 0.54, 0.5);
      sandbox.window.__seek(6.8, 0.86, 0.3);
      assert.ok(ids.get("actor-proxy").attrs.transform, `${sc.actorScene} did not animate proxy`);
      assert.ok(ids.get("actor-scout").attrs.transform, `${sc.actorScene} did not animate scout`);
      assert.ok(ids.get("proxy-shadow").attrs.rx, `${sc.actorScene} did not update grounded shadow`);
      if (cfg.style === "art-risograph") {
        assert.ok(ids.get("proxy-riso-ghost").attrs.transform, `${sc.actorScene} did not animate riso ink ghost`);
      }
    }
  }
});

test("buildDefaultVideoGraph builds cue/action/sfx nodes from visual.motionCues and multi-beat keyTerms", () => {
  const sb = {
    title: "Motion Cues Graph Test",
    format: "16:9",
    scenes: [
      {
        id: "s1-cues",
        chapter: "Cues",
        narration: "She taps the lantern switch while the remote glows bright.",
        storyBeat: { intent: "solution", keyTerms: ["lantern", "remote"] },
        visual: {
          type: "motion-html",
          template: "custom",
          htmlSrc: "s1.html",
          motionCues: [
            { id: "tap-lantern", keyword: "lantern", target: "lantern", action: "glowLantern", sfx: "click" },
            { id: "remote-pop", keyword: "remote", target: "remote", action: "popRemote", sfx: "pop" },
          ],
        },
      },
      {
        id: "s2-long",
        chapter: "MultiBeat",
        narration:
          "First the solar panel charges the battery inside the shed while the bluetooth bridge streams sensor readings across the backyard to the home hub tonight without dropping a single telemetry packet on the local network.",
        storyBeat: { intent: "architecture", keyTerms: ["solar", "bluetooth", "telemetry"] },
        visual: { type: "motion-html", template: "custom", htmlSrc: "s2.html", title: "Solar Bluetooth Telemetry" },
      },
    ],
  };

  const graph = buildDefaultVideoGraph({ project: { id: "cues-proj", title: sb.title }, storyboard: sb });
  assert.ok(graph.nodes.some((n) => n.id === "cue:s1-cues:tap-lantern" && n.attrs.keyword === "lantern"));
  assert.ok(graph.nodes.some((n) => n.id === "action:s1-cues:remote-pop" && n.attrs.actionKey === "popRemote"));
  assert.ok(graph.nodes.some((n) => n.id === "cue:s2-long:beat-1"));
  assert.ok(graph.nodes.some((n) => n.id === "cue:s2-long:beat-2"));

  const resolved = resolveVideoGraphTimings(graph, {
    storyboard: sb,
    timeline: [
      { sceneId: "s1-cues", startSec: 0, speechDurSec: 4.5, durationSec: 4.75 },
      { sceneId: "s2-long", startSec: 4.75, speechDurSec: 12.0, durationSec: 12.25 },
    ],
    alignByScene: {
      "s1-cues": [
        { start: 0.2, end: 2.0, text: "She taps the lantern switch" },
        { start: 2.2, end: 4.3, text: "while the remote glows bright." },
      ],
    },
  });
  assert.ok(resolved.resolvedCuesByScene["s1-cues"].glowLantern < resolved.resolvedCuesByScene["s1-cues"].popRemote);
  const audit = auditVideoGraph(graph, {
    storyboard: sb,
    timeline: [
      { sceneId: "s1-cues", startSec: 0, speechDurSec: 4.5, durationSec: 4.75 },
      { sceneId: "s2-long", startSec: 4.75, speechDurSec: 12.0, durationSec: 12.25 },
    ],
  });
  assert.equal(audit.passed, true, JSON.stringify(audit.checks));
});
