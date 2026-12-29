"use strict";

const { stripVoiceMarkup } = require("./voice-markup");

const VIDEO_NODE_TYPES = Object.freeze([
  "actor",
  "prop",
  "cue",
  "action",
  "sfx",
  "fact",
  "zone",
]);

const VIDEO_EDGE_TYPES = Object.freeze([
  "TRIGGERS",
  "ACTS_ON",
  "CAUSES",
  "PLAYS_SFX",
  "MENTIONS",
  "OCCUPIES_ZONE",
  "APPEARS_IN",
  "FEDERATES_WITH",
]);

const VALID_NODE_SET = new Set(VIDEO_NODE_TYPES);
const VALID_EDGE_SET = new Set(VIDEO_EDGE_TYPES);

/**
 * Normalize and validate a per-video knowledge graph JSON document.
 */
function normalizeVideoGraph(raw = {}, fallbackProject = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const fedRaw = src.federation && typeof src.federation === "object" ? src.federation : {};
  const projectId = String(src.projectId || (fallbackProject && fallbackProject.id) || "").trim();
  const title = String(src.title || (fallbackProject && fallbackProject.title) || "Untitled Video").trim();

  const seenNodeIds = new Set();
  const nodes = [];
  for (const item of Array.isArray(src.nodes) ? src.nodes : []) {
    if (!item || typeof item !== "object") continue;
    const id = String(item.id || "").trim();
    if (!id || seenNodeIds.has(id)) continue;
    seenNodeIds.add(id);
    const type = VALID_NODE_SET.has(String(item.type || "").trim()) ? String(item.type).trim() : "fact";
    nodes.push({
      id,
      type,
      label: String(item.label || id).trim(),
      sceneId: String(item.sceneId || "*").trim() || "*",
      attrs: item.attrs && typeof item.attrs === "object" ? { ...item.attrs } : {},
    });
  }

  const seenEdgeKeys = new Set();
  const edges = [];
  for (const e of Array.isArray(src.edges) ? src.edges : []) {
    if (!e || typeof e !== "object") continue;
    const from = String(e.from || "").trim();
    const to = String(e.to || "").trim();
    const type = VALID_EDGE_SET.has(String(e.type || "").trim()) ? String(e.type).trim() : "MENTIONS";
    if (!from || !to) continue;
    const key = `${from}|${type}|${to}`;
    if (seenEdgeKeys.has(key)) continue;
    seenEdgeKeys.add(key);
    edges.push({ from, to, type });
  }

  const fedSeen = new Set();
  const fedLinks = [];
  for (const fl of Array.isArray(fedRaw.links) ? fedRaw.links : []) {
    if (!fl || typeof fl !== "object") continue;
    const targetNodeId = String(fl.targetNodeId || "").trim();
    if (!targetNodeId) continue;
    const localNodeId = String(fl.localNodeId || "").trim() || `project:${projectId}`;
    const edgeType = String(fl.edgeType || "FEDERATES_WITH").trim() || "FEDERATES_WITH";
    const key = `${localNodeId}|${edgeType}|${targetNodeId}`;
    if (fedSeen.has(key)) continue;
    fedSeen.add(key);
    fedLinks.push({
      localNodeId,
      targetNodeId,
      targetLabel: String(fl.targetLabel || targetNodeId).trim(),
      targetType: String(fl.targetType || "entity").trim(),
      edgeType,
    });
  }

  return {
    version: 1,
    projectId,
    title,
    updatedAt: String(src.updatedAt || new Date().toISOString()),
    federation: {
      mainGraphUrl: String(fedRaw.mainGraphUrl || "/knowledge-graph/api/graph").trim(),
      links: fedLinks,
    },
    nodes,
    edges,
  };
}

/**
 * Derive an interconnected default Story Knowledge Graph from a project's storyboard and choreography.
 */
function buildDefaultVideoGraph({ project = {}, storyboard = {}, existingGraph = null } = {}) {
  const sb = storyboard && typeof storyboard === "object" ? storyboard : (project && project.storyboard) || {};
  const scenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter((s) => s && !s.skipped);
  const projectId = String((project && project.id) || "video-project").trim();
  const title = String((project && project.title) || sb.title || projectId).trim();

  const nodeMap = new Map();
  const edges = [];
  const addNode = (node) => {
    if (!node || !node.id || nodeMap.has(node.id)) return;
    nodeMap.set(node.id, {
      id: node.id,
      type: node.type,
      label: node.label,
      sceneId: node.sceneId || "*",
      attrs: node.attrs || {},
    });
  };
  const addEdge = (from, type, to) => {
    if (!from || !to) return;
    if (!edges.some((e) => e.from === from && e.type === type && e.to === to)) {
      edges.push({ from, to, type });
    }
  };

  // Preserve custom fact nodes & manual federation links when rebuilding
  const prevFedLinks =
    existingGraph && existingGraph.federation && Array.isArray(existingGraph.federation.links)
      ? existingGraph.federation.links
      : [];
  const prevFacts =
    existingGraph && Array.isArray(existingGraph.nodes)
      ? existingGraph.nodes.filter((n) => n.type === "fact" && n.attrs && n.attrs.custom)
      : [];

  const fullText = [title, project.topic || "", ...scenes.map((s) => stripVoiceMarkup(s.narration || ""))]
    .join(" ")
    .toLowerCase();

  // Federated main Knowledge Graph seed links (lightweight pointers only)
  const fedLinks = [...prevFedLinks];
  const pushFed = (localNodeId, targetNodeId, targetLabel, targetType) => {
    if (!fedLinks.some((l) => l.targetNodeId === targetNodeId && l.localNodeId === localNodeId)) {
      fedLinks.push({ localNodeId, targetNodeId, targetLabel, targetType, edgeType: "FEDERATES_WITH" });
    }
  };

  const usesActorStage = scenes.some((s) => s.visual && s.visual.actorScene);
  if (usesActorStage) {
    addNode({
      id: "actor:proxy",
      type: "actor",
      label: "Proxy (Home Wi-Fi ESP32)",
      sceneId: "*",
      attrs: { zone: "mid-left", role: "Home Wi-Fi Bridge" },
    });
    addNode({
      id: "actor:scout",
      type: "actor",
      label: "Scout (Shed ESP32-CAM)",
      sceneId: "*",
      attrs: { zone: "mid-right", role: "Solar Shed Explorer" },
    });
  }

  for (const sc of scenes) {
    const sid = sc.id;
    const vis = sc.visual || {};
    const aScene = String(vis.actorScene || "").trim();
    const cleanText = stripVoiceMarkup(sc.narration || "");

    const pickKeyword = (candidates, fallbackWords) => {
      const low = cleanText.toLowerCase();
      for (const kw of candidates) {
        if (low.includes(kw.toLowerCase())) return kw;
      }
      const words = cleanText.replace(/[^a-z0-9\s-]/gi, " ").split(/\s+/).filter((w) => w.length >= 4);
      return words[Math.min(words.length - 1, Math.floor(words.length / 2))] || fallbackWords || "story";
    };

    if (aScene === "wake-shed") {
      const kw = pickKeyword(["solar shed", "waking", "boards", "eight-dollar"], "waking");
      const cueId = `cue:${sid}:wake`;
      const actId = `action:${sid}:flip-lantern`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.64 } });
      addNode({ id: actId, type: "action", label: "Scout Hops & Flips Shed Lantern", sceneId: sid, attrs: { defaultProg: 0.64, actionKey: "flipLantern", zone: "mid-right" } });
      addNode({ id: "prop:shed-lantern", type: "prop", label: "Solar Shed Lantern", sceneId: sid, attrs: { zone: "mid-right" } });
      addNode({ id: "prop:solar-bar", type: "prop", label: "$8 x 2 Solar Meter", sceneId: sid, attrs: { zone: "bottom-center" } });
      addNode({ id: "sfx:hop", type: "sfx", label: "Playful Jump (hop)", sceneId: "*", attrs: { sound: "hop", gainDb: -18 } });
      addNode({ id: "sfx:click", type: "sfx", label: "Lantern Switch (click)", sceneId: "*", attrs: { sound: "click", gainDb: -16 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:scout", "ACTS_ON", "prop:shed-lantern");
      addEdge("actor:proxy", "MENTIONS", "prop:solar-bar");
      addEdge("prop:shed-lantern", "CAUSES", "prop:solar-bar");
      addEdge(actId, "ACTS_ON", "prop:shed-lantern");
      addEdge(actId, "PLAYS_SFX", "sfx:click");
      addNode({ id: `action:${sid}:hop`, type: "action", label: "Scout Yard Hop", sceneId: sid, attrs: { defaultProg: 0.25, actionKey: "hop", zone: "center" } });
      addEdge(cueId, "TRIGGERS", `action:${sid}:hop`);
      addEdge("actor:scout", "ACTS_ON", `action:${sid}:hop`);
      addEdge(`action:${sid}:hop`, "PLAYS_SFX", "sfx:hop");
    } else if (aScene === "pass-notes") {
      const kw = pickKeyword(["bluetooth", "notes", "paired", "network"], "Bluetooth");
      const cueId = `cue:${sid}:bluetooth`;
      const actId = `action:${sid}:toss-notes`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.42 } });
      addNode({ id: actId, type: "action", label: "Scout Tosses Bluetooth Notes", sceneId: sid, attrs: { defaultProg: 0.42, actionKey: "tossNote", zone: "center" } });
      addNode({ id: "prop:iso-dome", type: "prop", label: "Isolated Shed Wi-Fi Dome", sceneId: sid, attrs: { zone: "mid-right" } });
      addNode({ id: "prop:bt-note", type: "prop", label: "Bluetooth Paper Note", sceneId: sid, attrs: { zone: "center" } });
      addNode({ id: "sfx:pop", type: "sfx", label: "Note Toss (pop)", sceneId: "*", attrs: { sound: "pop", gainDb: -17 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:proxy", "ACTS_ON", "prop:iso-dome");
      addEdge("actor:scout", "ACTS_ON", "prop:bt-note");
      addEdge(actId, "ACTS_ON", "prop:bt-note");
      addEdge("prop:bt-note", "CAUSES", "actor:proxy");
      addEdge(actId, "PLAYS_SFX", "sfx:pop");
    } else if (aScene === "workshop-loop") {
      const kw = pickKeyword(["fail-safe", "readings", "pocket cloud", "home"], "fail-safe");
      const cueId = `cue:${sid}:failsafe`;
      const actId = `action:${sid}:gather-watts`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.56 } });
      addNode({ id: actId, type: "action", label: "Scout Brings Watt Orb Home", sceneId: sid, attrs: { defaultProg: 0.56, actionKey: "returnHome", zone: "center" } });
      addNode({ id: "prop:cloud-monitor", type: "prop", label: "Pocket Cloud MQTT Bars", sceneId: sid, attrs: { zone: "mid-left" } });
      addNode({ id: "prop:solar-gauge", type: "prop", label: "Analog Solar Gauge", sceneId: sid, attrs: { zone: "mid-right" } });
      addNode({ id: "prop:failsafe-clock", type: "prop", label: "10-Min Fail-Safe Clock", sceneId: sid, attrs: { zone: "top-center" } });
      addNode({ id: "sfx:chime", type: "sfx", label: "Telemetry Lock-In (chime)", sceneId: "*", attrs: { sound: "chime", gainDb: -16 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:scout", "ACTS_ON", "prop:solar-gauge");
      addEdge("prop:failsafe-clock", "CAUSES", actId);
      addEdge(actId, "ACTS_ON", "prop:cloud-monitor");
      addEdge("actor:proxy", "MENTIONS", "prop:cloud-monitor");
      addEdge(actId, "PLAYS_SFX", "sfx:chime");
    } else if (aScene === "outro-wave") {
      const kw = pickKeyword(["github", "watercolor", "papercut", "anime", "risograph", "adventure", "example"], "github");
      const cueId = `cue:${sid}:outro`;
      const actId = `action:${sid}:wave`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.38 } });
      addNode({ id: actId, type: "action", label: "Proxy & Scout Wave & Prompt Vote", sceneId: sid, attrs: { defaultProg: 0.38, actionKey: "waveOutro", zone: "center" } });
      addNode({ id: "prop:outro-sign", type: "prop", label: "Style Vote Storyboard Sign", sceneId: sid, attrs: { zone: "mid-center" } });
      addNode({ id: "sfx:pop", type: "sfx", label: "Friendly Pop (pop)", sceneId: "*", attrs: { sound: "pop", gainDb: -18 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:proxy", "ACTS_ON", "prop:outro-sign");
      addEdge("actor:scout", "ACTS_ON", "prop:outro-sign");
      addEdge(actId, "ACTS_ON", "prop:outro-sign");
      addEdge(actId, "PLAYS_SFX", "sfx:pop");
    } else if (aScene === "papercut-peek") {
      const kw = pickKeyword(["solar shed", "backyard", "project"], "solar shed");
      const cueId = `cue:${sid}:peek`;
      const actId = `action:${sid}:peek-deliver`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.48 } });
      addNode({ id: actId, type: "action", label: "Scout Hops With Solar Parcel", sceneId: sid, attrs: { defaultProg: 0.48, actionKey: "peekDeliver", zone: "center" } });
      addNode({ id: "prop:paper-shed", type: "prop", label: "Cut-Paper Solar Shed", sceneId: sid, attrs: { zone: "mid-right" } });
      addNode({ id: "prop:solar-parcel", type: "prop", label: "Solar Data Parcel (420W)", sceneId: sid, attrs: { zone: "center" } });
      addNode({ id: "sfx:hop", type: "sfx", label: "Paper Hop (hop)", sceneId: "*", attrs: { sound: "hop", gainDb: -18 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:scout", "ACTS_ON", "prop:paper-shed");
      addEdge(actId, "ACTS_ON", "prop:solar-parcel");
      addEdge("actor:proxy", "MENTIONS", "prop:solar-parcel");
      addEdge(actId, "PLAYS_SFX", "sfx:hop");
    } else if (aScene === "local-mqtt-home") {
      const kw = pickKeyword(["pocket cloud", "mqtt", "wattage", "inverter"], "mqtt");
      const cueId = `cue:${sid}:mqtt`;
      const actId = `action:${sid}:bridge-mqtt`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.52 } });
      addNode({ id: actId, type: "action", label: "Bridge Metrics Into Local MQTT", sceneId: sid, attrs: { defaultProg: 0.52, actionKey: "bridgeMqtt", zone: "center" } });
      addNode({ id: "prop:mqtt-house", type: "prop", label: "Pocket Cloud Local MQTT Hub", sceneId: sid, attrs: { zone: "mid-left" } });
      addNode({ id: "prop:cloud-card", type: "prop", label: "Separate Inverter App", sceneId: sid, attrs: { zone: "mid-right" } });
      addNode({ id: "sfx:pop", type: "sfx", label: "Tile Bridge (pop)", sceneId: "*", attrs: { sound: "pop", gainDb: -17 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:scout", "ACTS_ON", "prop:cloud-card");
      addEdge(actId, "ACTS_ON", "prop:mqtt-house");
      addEdge("actor:proxy", "ACTS_ON", "prop:mqtt-house");
      addEdge(actId, "PLAYS_SFX", "sfx:pop");
    } else if (aScene === "epaper-door") {
      const kw = pickKeyword(["e-paper", "humidity", "front door", "zigbee"], "e-paper");
      const cueId = `cue:${sid}:epaper`;
      const actId = `action:${sid}:refresh-epaper`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.54 } });
      addNode({ id: actId, type: "action", label: "Tap & Refresh Door E-Paper", sceneId: sid, attrs: { defaultProg: 0.54, actionKey: "refreshEpaper", zone: "mid-left" } });
      addNode({ id: "prop:epaper-frame", type: "prop", label: "Front Door E-Paper Screen", sceneId: sid, attrs: { zone: "mid-left" } });
      addNode({ id: "prop:zigbee-node", type: "prop", label: "Zigbee Humidity Sensor", sceneId: sid, attrs: { zone: "mid-right" } });
      addNode({ id: "sfx:chime", type: "sfx", label: "Display Synced (chime)", sceneId: "*", attrs: { sound: "chime", gainDb: -16 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:scout", "ACTS_ON", "prop:zigbee-node");
      addEdge(actId, "ACTS_ON", "prop:epaper-frame");
      addEdge("actor:proxy", "MENTIONS", "prop:epaper-frame");
      addEdge(actId, "PLAYS_SFX", "sfx:chime");
    } else if (aScene === "radio-walk") {
      const kw = pickKeyword(["radios", "solar shed", "backyard", "testing"], "radios");
      const cueId = `cue:${sid}:walk`;
      const actId = `action:${sid}:send-ping`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.46 } });
      addNode({ id: actId, type: "action", label: "Scout Hops & Sends Yard Pings", sceneId: sid, attrs: { defaultProg: 0.46, actionKey: "sendPing", zone: "center" } });
      addNode({ id: "prop:home-base", type: "prop", label: "House RX Post", sceneId: sid, attrs: { zone: "mid-left" } });
      addNode({ id: "prop:shed-goal", type: "prop", label: "10x10 Backyard Shed", sceneId: sid, attrs: { zone: "mid-right" } });
      addNode({ id: "sfx:hop", type: "sfx", label: "Yard Ping Hop (hop)", sceneId: "*", attrs: { sound: "hop", gainDb: -18 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:scout", "ACTS_ON", "prop:shed-goal");
      addEdge(actId, "ACTS_ON", "prop:home-base");
      addEdge("actor:proxy", "ACTS_ON", "prop:home-base");
      addEdge(actId, "PLAYS_SFX", "sfx:hop");
    } else if (aScene === "rf-meter-test") {
      const kw = pickKeyword(["ninety-five", "zigbee", "lqi", "fragile"], "zigbee");
      const cueId = `cue:${sid}:rf`;
      const actId = `action:${sid}:tune-signal`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.52 } });
      addNode({ id: actId, type: "action", label: "Vault Wall & Sweep RF Meter", sceneId: sid, attrs: { defaultProg: 0.52, actionKey: "tuneSignal", zone: "top-center" } });
      addNode({ id: "prop:brick-wall", type: "prop", label: "Brick Garden Wall", sceneId: sid, attrs: { zone: "center" } });
      addNode({ id: "prop:rf-meter", type: "prop", label: "LQI 18 / -95 dBm Meter", sceneId: sid, attrs: { zone: "top-center" } });
      addNode({ id: "sfx:click", type: "sfx", label: "Meter Lock (click)", sceneId: "*", attrs: { sound: "click", gainDb: -16 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:scout", "ACTS_ON", "prop:brick-wall");
      addEdge(actId, "ACTS_ON", "prop:rf-meter");
      addEdge("actor:proxy", "MENTIONS", "prop:rf-meter");
      addEdge(actId, "PLAYS_SFX", "sfx:click");
    } else if (aScene === "windowsill-relay") {
      const kw = pickKeyword(["windowsill", "home wi-fi", "scout", "garage"], "windowsill");
      const cueId = `cue:${sid}:relay`;
      const actId = `action:${sid}:lock-relay`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.50 } });
      addNode({ id: actId, type: "action", label: "Lock Garage Windowsill Relay", sceneId: sid, attrs: { defaultProg: 0.50, actionKey: "lockRelay", zone: "center" } });
      addNode({ id: "prop:windowsill", type: "prop", label: "Garage Windowsill Perch", sceneId: sid, attrs: { zone: "mid-left" } });
      addNode({ id: "prop:shed-beacon", type: "prop", label: "Shed BLE Beacon", sceneId: sid, attrs: { zone: "mid-right" } });
      addNode({ id: "sfx:chime", type: "sfx", label: "Sweet-Spot Lock (chime)", sceneId: "*", attrs: { sound: "chime", gainDb: -16 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:proxy", "ACTS_ON", "prop:windowsill");
      addEdge("actor:scout", "ACTS_ON", "prop:shed-beacon");
      addEdge(actId, "ACTS_ON", "prop:windowsill");
      addEdge(actId, "PLAYS_SFX", "sfx:chime");
    } else if (aScene === "ble-ota-launch") {
      const kw = pickKeyword(["firmware", "bluetooth", "solar shed", "streaming"], "firmware");
      const cueId = `cue:${sid}:ota`;
      const actId = `action:${sid}:launch-firmware`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.46 } });
      addNode({ id: actId, type: "action", label: "Pitch BLE OTA Firmware Capsule", sceneId: sid, attrs: { defaultProg: 0.46, actionKey: "launchFirmware", zone: "center" } });
      addNode({ id: "prop:fw-console", type: "prop", label: "Host Firmware v2.0.bin", sceneId: sid, attrs: { zone: "mid-left" } });
      addNode({ id: "prop:fw-capsule", type: "prop", label: "BLE OTA Capsule", sceneId: sid, attrs: { zone: "center" } });
      addNode({ id: "sfx:pop", type: "sfx", label: "Capsule Launch (pop)", sceneId: "*", attrs: { sound: "pop", gainDb: -17 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:proxy", "ACTS_ON", "prop:fw-console");
      addEdge(actId, "ACTS_ON", "prop:fw-capsule");
      addEdge("actor:scout", "MENTIONS", "prop:fw-capsule");
      addEdge(actId, "PLAYS_SFX", "sfx:pop");
    } else if (aScene === "psram-stream") {
      const kw = pickKeyword(["psram", "nimble", "over-the-air", "streams"], "psram");
      const cueId = `cue:${sid}:psram`;
      const actId = `action:${sid}:stream-packets`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.52 } });
      addNode({ id: actId, type: "action", label: "Pump PSRAM NimBLE Chunks", sceneId: sid, attrs: { defaultProg: 0.52, actionKey: "streamPackets", zone: "center" } });
      addNode({ id: "prop:psram-tank", type: "prop", label: "Proxy PSRAM Buffer", sceneId: sid, attrs: { zone: "mid-left" } });
      addNode({ id: "prop:mtu-meter", type: "prop", label: "NimBLE MTU 512 Target", sceneId: sid, attrs: { zone: "mid-right" } });
      addNode({ id: "sfx:click", type: "sfx", label: "Packet Burst (click)", sceneId: "*", attrs: { sound: "click", gainDb: -18 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:proxy", "ACTS_ON", "prop:psram-tank");
      addEdge(actId, "ACTS_ON", "prop:mtu-meter");
      addEdge("actor:scout", "ACTS_ON", "prop:mtu-meter");
      addEdge(actId, "PLAYS_SFX", "sfx:click");
    } else if (aScene === "ab-rollback-boot") {
      const kw = pickKeyword(["rollback", "retries", "megabytes", "boots"], "rollback");
      const cueId = `cue:${sid}:rollback`;
      const actId = `action:${sid}:flip-partition`;
      addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.54 } });
      addNode({ id: actId, type: "action", label: "Throw A/B Safe-Boot Toggle", sceneId: sid, attrs: { defaultProg: 0.54, actionKey: "flipPartition", zone: "mid-right" } });
      addNode({ id: "prop:ab-cards", type: "prop", label: "Slot A / Slot B Partitions", sceneId: sid, attrs: { zone: "top-center" } });
      addNode({ id: "prop:ab-lever", type: "prop", label: "Partition Toggle Lever", sceneId: sid, attrs: { zone: "mid-right" } });
      addNode({ id: "sfx:chime", type: "sfx", label: "Safe Boot Locked (chime)", sceneId: "*", attrs: { sound: "chime", gainDb: -16 } });
      addEdge(cueId, "TRIGGERS", actId);
      addEdge("actor:scout", "ACTS_ON", "prop:ab-lever");
      addEdge(actId, "ACTS_ON", "prop:ab-cards");
      addEdge("actor:proxy", "MENTIONS", "prop:ab-cards");
      addEdge(actId, "PLAYS_SFX", "sfx:chime");
    } else if (Array.isArray(vis.motionCues) && vis.motionCues.length > 0) {
      addNode({ id: "sfx:pop", type: "sfx", label: "Cue Accent (pop)", sceneId: "*", attrs: { sound: "pop", gainDb: -18 } });
      vis.motionCues.forEach((mc, idx) => {
        if (!mc || typeof mc !== "object") return;
        const rawKey = String(mc.id || mc.action || `cue-${idx + 1}`).trim();
        const cueKey = rawKey.replace(/[^a-zA-Z0-9_-]/g, "-");
        const kw = String(mc.keyword || "").trim() || pickKeyword((sc.storyBeat && sc.storyBeat.keyTerms) || [], sc.chapter || sid);
        const defProg = Number.isFinite(Number(mc.defaultProg)) ? Number(mc.defaultProg) : Number(((idx + 0.5) / Math.max(1, vis.motionCues.length)).toFixed(2));
        const cueId = `cue:${sid}:${cueKey}`;
        const actId = `action:${sid}:${cueKey}`;
        const targetSlug = String(mc.target || "stage").trim().replace(/[^a-zA-Z0-9_-]/g, "-") || "stage";
        const propId = `prop:${sid}:${targetSlug}`;
        const sfxSound = String(mc.sfx || "pop").trim();
        const sfxId = `sfx:${sfxSound}`;
        addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: defProg, actionKey: mc.action || rawKey } });
        addNode({ id: actId, type: "action", label: mc.action || `${sc.chapter || sid} ${rawKey}`, sceneId: sid, attrs: { defaultProg: defProg, actionKey: mc.action || rawKey, target: mc.target || "", zone: "center" } });
        addNode({ id: propId, type: "prop", label: mc.target || vis.title || sc.chapter || sid, sceneId: sid, attrs: { zone: "center" } });
        addNode({ id: sfxId, type: "sfx", label: `Cue Accent (${sfxSound})`, sceneId: "*", attrs: { sound: sfxSound, gainDb: -18 } });
        addEdge(cueId, "TRIGGERS", actId);
        addEdge(actId, "ACTS_ON", propId);
        addEdge(actId, "PLAYS_SFX", sfxId);
      });
    } else {
      const words = cleanText.split(/\s+/).filter(Boolean);
      const estDur = words.length > 0 ? words.length / 2.5 : 1.5;
      const keyTerms = (sc.storyBeat && Array.isArray(sc.storyBeat.keyTerms) && sc.storyBeat.keyTerms) || [];
      const cleanLow = cleanText.toLowerCase();
      const matchedTerms = [];
      for (const kt of keyTerms) {
        const term = String(kt || "").trim();
        if (!term || !cleanLow.includes(term.toLowerCase())) continue;
        if (!matchedTerms.some((m) => m.toLowerCase() === term.toLowerCase())) matchedTerms.push(term);
      }
      const targetBeats = estDur > 8 && matchedTerms.length >= 2 ? Math.min(matchedTerms.length, Math.ceil(estDur / 5)) : 1;
      if (targetBeats > 1) {
        const propId = `prop:${sid}:stage`;
        addNode({ id: propId, type: "prop", label: vis.title || vis.diagram || sc.chapter || sid, sceneId: sid, attrs: { zone: "center" } });
        addNode({ id: "sfx:whoosh", type: "sfx", label: "Scene Accent (whoosh)", sceneId: "*", attrs: { sound: "whoosh", gainDb: -20 } });
        for (let b = 0; b < targetBeats; b++) {
          const kw = matchedTerms[b];
          const defProg = Number(((b + 0.5) / targetBeats).toFixed(2));
          const cueId = `cue:${sid}:beat-${b + 1}`;
          const actId = `action:${sid}:beat-${b + 1}`;
          addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: defProg, actionKey: `beat${b + 1}` } });
          addNode({ id: actId, type: "action", label: `${sc.chapter || vis.title || sid} Beat ${b + 1}`, sceneId: sid, attrs: { defaultProg: defProg, actionKey: `beat${b + 1}`, zone: "center" } });
          addEdge(cueId, "TRIGGERS", actId);
          addEdge(actId, "ACTS_ON", propId);
          if (b === 0) addEdge(actId, "PLAYS_SFX", "sfx:whoosh");
        }
      } else {
        const kw = pickKeyword(keyTerms, sc.chapter || sid);
        const cueId = `cue:${sid}:beat`;
        const actId = `action:${sid}:present`;
        const propId = `prop:${sid}:stage`;
        addNode({ id: cueId, type: "cue", label: `Spoken: "${kw}"`, sceneId: sid, attrs: { keyword: kw, defaultProg: 0.35 } });
        addNode({ id: actId, type: "action", label: `${sc.chapter || vis.title || sid} Beat`, sceneId: sid, attrs: { defaultProg: 0.35, zone: "center" } });
        addNode({ id: propId, type: "prop", label: vis.title || vis.diagram || sc.chapter || sid, sceneId: sid, attrs: { zone: "center" } });
        addNode({ id: "sfx:whoosh", type: "sfx", label: "Scene Accent (whoosh)", sceneId: "*", attrs: { sound: "whoosh", gainDb: -20 } });
        addEdge(cueId, "TRIGGERS", actId);
        addEdge(actId, "ACTS_ON", propId);
        addEdge(actId, "PLAYS_SFX", "sfx:whoosh");
      }
    }
  }

  // Extract grounded facts from storyboard & repo metadata
  if (/\$\d+/.test(fullText)) {
    const m = /(\$\d+)/.exec(fullText);
    const factId = "fact:hardware-cost";
    addNode({ id: factId, type: "fact", label: `Hardware Cost: ${m[1]}`, sceneId: "*", attrs: { value: m[1] } });
    if (nodeMap.has("prop:solar-bar")) addEdge(factId, "MENTIONS", "prop:solar-bar");
    else if (nodeMap.has("actor:scout")) addEdge(factId, "MENTIONS", "actor:scout");
  }
  if (project.repoUrl) {
    addNode({ id: "fact:repo", type: "fact", label: project.repoUrl.replace(/^https?:\/\//i, ""), sceneId: "*", attrs: { url: project.repoUrl } });
    if (nodeMap.has("prop:outro-sign")) addEdge("fact:repo", "MENTIONS", "prop:outro-sign");
  }

  for (const pf of prevFacts) addNode(pf);

  // Automatic lightweight federation pointers back to Pocket Cloud main Knowledge Graph
  pushFed("fact:repo", "app:video-studio", "Video Studio", "app");
  if (/shed|solar/.test(fullText)) {
    pushFed(nodeMap.has("prop:shed-lantern") ? "prop:shed-lantern" : `project:${projectId}`, "room:shed", "Solar Shed", "room");
  }
  if (/pocket cloud|mqtt|zigbee/.test(fullText)) {
    const hubAnchor = nodeMap.has("prop:cloud-monitor")
      ? "prop:cloud-monitor"
      : nodeMap.has("prop:mqtt-house")
        ? "prop:mqtt-house"
        : `project:${projectId}`;
    pushFed(hubAnchor, "app:home-hub", "Pocket Cloud Home Hub", "app");
  }
  if (/temperature|humidity|zigbee/.test(fullText)) {
    const sensorAnchor = nodeMap.has("prop:zigbee-node")
      ? "prop:zigbee-node"
      : nodeMap.has("prop:rf-meter")
        ? "prop:rf-meter"
        : `project:${projectId}`;
    pushFed(sensorAnchor, "device:th_shed", "Shed Temperature & Humidity Sensor", "device");
  }

  for (const fl of fedLinks) {
    if (!nodeMap.has(fl.localNodeId)) {
      const fallbackAnchor = Array.from(nodeMap.keys()).find((k) => k.startsWith("fact:") || k.startsWith("prop:") || k.startsWith("actor:"));
      if (fallbackAnchor) fl.localNodeId = fallbackAnchor;
    }
  }

  return normalizeVideoGraph(
    {
      version: 1,
      projectId,
      title,
      updatedAt: new Date().toISOString(),
      federation: { mainGraphUrl: "/knowledge-graph/api/graph", links: fedLinks },
      nodes: Array.from(nodeMap.values()),
      edges,
    },
    project
  );
}

/**
 * Resolve every cue node's spoken timestamp against Whisper segments / script fallback,
 * returning scene cues for Playwright rendering and exact SFX timestamps for ffmpeg mixing.
 */
function resolveVideoGraphTimings(rawGraph = {}, { storyboard = {}, timeline = [], alignByScene = {} } = {}) {
  const graph = normalizeVideoGraph(rawGraph);
  const scenes = (Array.isArray(storyboard && storyboard.scenes) ? storyboard.scenes : []).filter((s) => s && !s.skipped);
  const tlById = new Map((Array.isArray(timeline) ? timeline : []).map((t) => [t.sceneId, t]));

  // Estimate timeline if not yet built so UI can inspect timestamps immediately
  const estById = new Map();
  let cursor = 0;
  for (const sc of scenes) {
    const clean = stripVoiceMarkup(sc.narration || "");
    const words = clean.split(/\s+/).filter(Boolean).length;
    const speechEst = words > 0 ? words / 2.5 : 1.5;
    const pause = Number(sc.pauseAfterSec !== undefined ? sc.pauseAfterSec : 0.25);
    const tl = tlById.get(sc.id);
    const startSec = tl ? Number(tl.startSec || 0) : Number(cursor.toFixed(3));
    const speechDurSec = tl ? Number(tl.speechDurSec || speechEst) : Number(speechEst.toFixed(3));
    const durationSec = tl ? Number(tl.durationSec || speechDurSec + pause) : Number((speechEst + pause).toFixed(3));
    estById.set(sc.id, { scene: sc, startSec, speechDurSec, durationSec });
    cursor = startSec + durationSec;
  }

  const resolvedNodes = {};
  const resolvedCuesByScene = {};

  const locateCueTime = (sceneId, keyword, defaultProg = 0.5) => {
    const info = estById.get(sceneId);
    if (!info) return { localSec: 0, globalSec: 0, prog: clampNum(defaultProg, 0.08, 0.92), matched: false };
    const cleanText = stripVoiceMarkup((info.scene && info.scene.narration) || "");
    const kw = String(keyword || "").trim().toLowerCase();
    const alignSegs = Array.isArray(alignByScene[sceneId]) ? alignByScene[sceneId] : [];

    // First look in real Whisper/aligned caption segments
    if (kw && alignSegs.length) {
      for (const seg of alignSegs) {
        const segTxt = String(seg.text || "").toLowerCase();
        const pos = segTxt.indexOf(kw);
        if (pos >= 0) {
          const frac = segTxt.length > 0 ? pos / Math.max(1, segTxt.length) : 0.2;
          const st = Math.max(0, Number(seg.start !== undefined ? seg.start : seg.startSec) || 0);
          const rawEn = seg.end !== undefined ? seg.end : seg.endSec;
          const en = Math.max(st + 0.1, Number(rawEn) || st + 0.5);
          const localSec = Number((st + frac * (en - st)).toFixed(3));
          const prog = clampNum(localSec / Math.max(0.5, info.durationSec), 0.06, 0.94);
          return { localSec, globalSec: Number((info.startSec + localSec).toFixed(3)), prog, matched: true };
        }
      }
    }

    // Fallback: proportional position inside clean narration script
    if (kw && cleanText) {
      const idx = cleanText.toLowerCase().indexOf(kw);
      if (idx >= 0) {
        const frac = clampNum(idx / Math.max(1, cleanText.length), 0.06, 0.92);
        const localSec = Number((frac * info.speechDurSec).toFixed(3));
        return {
          localSec,
          globalSec: Number((info.startSec + localSec).toFixed(3)),
          prog: Number(frac.toFixed(3)),
          matched: true,
        };
      }
    }

    const fallbackLocal = Number((clampNum(defaultProg, 0.08, 0.92) * info.durationSec).toFixed(3));
    return {
      localSec: fallbackLocal,
      globalSec: Number((info.startSec + fallbackLocal).toFixed(3)),
      prog: clampNum(defaultProg, 0.08, 0.92),
      matched: false,
    };
  };

  for (const node of graph.nodes) {
    if (node.type === "cue") {
      const hit = locateCueTime(node.sceneId, node.attrs && node.attrs.keyword, node.attrs && node.attrs.defaultProg);
      resolvedNodes[node.id] = { ...hit };
      if (!resolvedCuesByScene[node.sceneId]) resolvedCuesByScene[node.sceneId] = {};
      resolvedCuesByScene[node.sceneId][node.id] = {
        keyword: (node.attrs && node.attrs.keyword) || "",
        sec: hit.localSec,
        prog: hit.prog,
        matched: hit.matched,
      };
      const aKey = String((node.attrs && node.attrs.actionKey) || "").trim();
      if (aKey) resolvedCuesByScene[node.sceneId][aKey] = hit.prog;
    }
  }

  // Propagate TRIGGERS edges -> actions -> resolvedCuesByScene action keys -> SFX events
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  for (const edge of graph.edges) {
    if (edge.type === "TRIGGERS" && resolvedNodes[edge.from]) {
      const target = nodeById.get(edge.to);
      if (!target) continue;
      const cueHit = resolvedNodes[edge.from];
      const info = estById.get(target.sceneId);
      const actDefaultProg = target.attrs && Number.isFinite(Number(target.attrs.defaultProg)) ? Number(target.attrs.defaultProg) : cueHit.prog;
      // Blend toward cue time or use cueHit directly when cue matched
      const useProg = cueHit.matched ? cueHit.prog : actDefaultProg;
      const localSec = info ? Number((useProg * info.durationSec).toFixed(3)) : cueHit.localSec;
      const globalSec = info ? Number((info.startSec + localSec).toFixed(3)) : cueHit.globalSec;
      resolvedNodes[target.id] = { localSec, globalSec, prog: useProg, matched: cueHit.matched, cueDeltaSec: Number(Math.abs(localSec - cueHit.localSec).toFixed(2)) };
      const aKey = target.attrs && target.attrs.actionKey ? String(target.attrs.actionKey) : "";
      if (aKey && info) {
        if (!resolvedCuesByScene[target.sceneId]) resolvedCuesByScene[target.sceneId] = {};
        resolvedCuesByScene[target.sceneId][aKey] = Number(useProg.toFixed(3));
      }
    }
  }

  const resolvedSfxEvents = [];
  for (const edge of graph.edges) {
    if (edge.type !== "PLAYS_SFX") continue;
    const actNode = nodeById.get(edge.from);
    const sfxNode = nodeById.get(edge.to);
    if (!actNode || !sfxNode) continue;
    const actTiming = resolvedNodes[actNode.id];
    const sound = String((sfxNode.attrs && sfxNode.attrs.sound) || "pop").trim();
    const gainDb = Number.isFinite(Number(sfxNode.attrs && sfxNode.attrs.gainDb)) ? Number(sfxNode.attrs.gainDb) : -18;
    const info = estById.get(actNode.sceneId);
    const atSec = actTiming
      ? actTiming.globalSec
      : info
        ? Number((info.startSec + info.durationSec * 0.45).toFixed(3))
        : null;
    if (atSec !== null && Number.isFinite(atSec)) {
      resolvedSfxEvents.push({
        type: sound,
        atSec,
        gainDb,
        sourceActionId: actNode.id,
        sceneId: actNode.sceneId,
      });
    }
  }

  return {
    resolvedNodes,
    resolvedCuesByScene,
    resolvedSfxEvents: resolvedSfxEvents.sort((a, b) => a.atSec - b.atSec),
  };
}

/**
 * Audit a per-video Knowledge Graph so characters, props, cues, words, SFX, and main-graph pointers interrelate cleanly.
 */
function auditVideoGraph(rawGraph = {}, { storyboard = {}, timeline = [], alignByScene = {} } = {}) {
  const graph = normalizeVideoGraph(rawGraph);
  const sb = storyboard && typeof storyboard === "object" ? storyboard : {};
  const scenes = (Array.isArray(sb.scenes) ? sb.scenes : []).filter((s) => s && !s.skipped);
  const sceneById = new Map(scenes.map((s) => [s.id, s]));
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const resolved = resolveVideoGraphTimings(graph, { storyboard: sb, timeline, alignByScene });
  const checks = [];

  // 1. Dangling edges
  for (const edge of graph.edges) {
    if (!nodeById.has(edge.from) || !nodeById.has(edge.to)) {
      checks.push({
        id: `graph-dangling-edge-${edge.from}-${edge.to}`,
        scope: "video-graph",
        severity: "fail",
        category: "video-graph-coherence",
        message: `Edge '${edge.from} -[${edge.type}]-> ${edge.to}' points to a missing node.`,
      });
    }
  }

  // 2. Build adjacency counts
  const edgeDegree = new Map();
  const outgoing = new Map();
  for (const n of graph.nodes) {
    edgeDegree.set(n.id, 0);
    outgoing.set(n.id, []);
  }
  for (const e of graph.edges) {
    if (edgeDegree.has(e.from)) edgeDegree.set(e.from, edgeDegree.get(e.from) + 1);
    if (edgeDegree.has(e.to)) edgeDegree.set(e.to, edgeDegree.get(e.to) + 1);
    if (outgoing.has(e.from)) outgoing.get(e.from).push(e);
  }

  // 3. Orphan actors / props / facts (unconnected clutter)
  for (const node of graph.nodes) {
    if ((node.type === "actor" || node.type === "prop" || node.type === "action") && (edgeDegree.get(node.id) || 0) === 0) {
      checks.push({
        id: `graph-orphan-${node.id}`,
        scope: node.sceneId || "video-graph",
        severity: "warn",
        category: "video-graph-coherence",
        message: `${node.type} '${node.label}' has zero relationships in video-graph.json (connect it to a spoken cue, action, or SFX).`,
      });
    }
  }

  // 4. Cue keyword grounded in narration + word-to-action sync delta
  for (const node of graph.nodes) {
    if (node.type !== "cue") continue;
    const sc = sceneById.get(node.sceneId);
    const kw = String((node.attrs && node.attrs.keyword) || "").trim();
    if (sc && kw) {
      const clean = stripVoiceMarkup(sc.narration || "").toLowerCase();
      if (!clean.includes(kw.toLowerCase())) {
        checks.push({
          id: `graph-unbacked-cue-${node.id}`,
          scope: node.sceneId,
          severity: "warn",
          category: "video-graph-coherence",
          message: `Cue '${node.id}' watches for spoken word "${kw}", which does not appear in scene '${node.sceneId}' narration.`,
        });
      }
    }
  }

  for (const edge of graph.edges) {
    if (edge.type !== "TRIGGERS") continue;
    const cueRes = resolved.resolvedNodes[edge.from];
    const actRes = resolved.resolvedNodes[edge.to];
    if (cueRes && actRes && Number.isFinite(cueRes.localSec) && Number.isFinite(actRes.localSec)) {
      const delta = Math.abs(actRes.localSec - cueRes.localSec);
      if (delta > 1.2) {
        checks.push({
          id: `graph-action-desync-${edge.to}`,
          scope: (nodeById.get(edge.to) && nodeById.get(edge.to).sceneId) || "video-graph",
          severity: delta > 2.5 ? "fail" : "warn",
          category: "video-graph-coherence",
          message: `Action '${edge.to}' happens ${delta.toFixed(1)}s away from spoken cue '${edge.from}'.`,
        });
      }
    }
  }

  // 5. Physical action without SFX feedback
  for (const node of graph.nodes) {
    if (node.type !== "action") continue;
    const outs = outgoing.get(node.id) || [];
    const touchesProp = outs.some((e) => e.type === "ACTS_ON");
    const hasSfx = outs.some((e) => e.type === "PLAYS_SFX" && nodeById.has(e.to));
    if (touchesProp && !hasSfx) {
      checks.push({
        id: `graph-silent-action-${node.id}`,
        scope: node.sceneId || "video-graph",
        severity: "warn",
        category: "video-graph-coherence",
        message: `Action '${node.label}' interacts with a prop but has no PLAYS_SFX sound cue attached.`,
      });
    }
  }

  // 6. Federation pointer back to Pocket Cloud Knowledge Graph
  const fedLinks = (graph.federation && graph.federation.links) || [];
  if (fedLinks.length === 0) {
    checks.push({
      id: "graph-unfederated",
      scope: "federation",
      severity: "warn",
      category: "video-graph-federation",
      message: "Video has zero federation pointers linking back to the main Pocket Cloud Knowledge Graph.",
    });
  }

  const failCount = checks.filter((c) => c.severity === "fail").length;
  const warnCount = checks.filter((c) => c.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - failCount * 18 - warnCount * 6));

  return {
    passed: failCount === 0 && score >= 80,
    score,
    failCount,
    warnCount,
    checks,
    stats: {
      nodeCount: graph.nodes.length,
      edgeCount: graph.edges.length,
      federationCount: fedLinks.length,
      sfxEventCount: resolved.resolvedSfxEvents.length,
    },
  };
}

function clampNum(v, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return lo;
  return n < lo ? lo : n > hi ? hi : n;
}

module.exports = {
  VIDEO_NODE_TYPES,
  VIDEO_EDGE_TYPES,
  normalizeVideoGraph,
  buildDefaultVideoGraph,
  resolveVideoGraphTimings,
  auditVideoGraph,
};
