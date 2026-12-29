"use strict";

/**
 * @deprecated LEGACY-ONLY template generator kept for backward compatibility with existing tests/projects.
 * For ALL new 2D animated character scenes, use the Standard 2D Animation Pattern:
 * scene-slicer.py + lib/rig-archetypes.js + lib/story-agents.js + StageKit.createSkinnedActor /
 * createLifeController / stepLocomotion / stepDualPoseActor / createStoryAgent / stepWorldProp.
 */

const ART_TEMPLATE_STYLES = Object.freeze([
  "art-watercolor",
  "art-risograph",
  "art-anime",
  "art-papercut",
]);

function escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHex(raw, fallback) {
  return /^#[0-9a-fA-F]{3,8}$/.test(String(raw || "").trim()) ? String(raw).trim() : fallback;
}

const STYLE_PALETTES = Object.freeze({
  "art-watercolor": {
    bg: "#f6efe0",
    card: "rgba(250, 244, 230, 0.88)",
    ink: "#1f1a15",
    muted: "#5b4f42",
    accent: "#1d4ed8",
    secondary: "#d97706",
    badgeBg: "#1d4ed8",
    badgeText: "#fffaf0",
  },
  "art-risograph": {
    bg: "#f4efe4",
    card: "rgba(248, 243, 232, 0.92)",
    ink: "#152266",
    muted: "#3b478a",
    accent: "#ff4848",
    secondary: "#1d4ed8",
    badgeBg: "#ff4848",
    badgeText: "#fffdf7",
  },
  "art-anime": {
    bg: "#161d2e",
    card: "rgba(255, 248, 232, 0.94)",
    ink: "#1e1b2e",
    muted: "#47415c",
    accent: "#f59e0b",
    secondary: "#0ea5e9",
    badgeBg: "#f59e0b",
    badgeText: "#1e1b2e",
  },
  "art-papercut": {
    bg: "#efe6d5",
    card: "#faf3e3",
    ink: "#231b15",
    muted: "#645344",
    accent: "#c2410c",
    secondary: "#0f766e",
    badgeBg: "#0f766e",
    badgeText: "#faf3e3",
  },
});

function resolveDiagramKind(visual = {}) {
  if (visual.actorScene) return "none";
  if (visual.diagram) return String(visual.diagram).trim();
  if (visual.showOutro) return "outro";
  return "hook-burst";
}

const MOTION_PROFILES = Object.freeze({
  "art-watercolor": "painterly-drift",
  "art-papercut": "craft-puppet",
  "art-anime": "cel-snappy",
  "art-risograph": "zine-press",
});

function buildStyleDefs(styleName, pal, useAccent, useSecondary, isNight = false) {
  const shadowTint =
    styleName === "art-risograph"
      ? "#152266"
      : styleName === "art-anime"
        ? isNight
          ? "#0f172a"
          : "#2b2116"
        : styleName === "art-papercut"
          ? "#201710"
          : "#3b2c20";
  const rimTint = styleName === "art-risograph" ? "#ff4848" : isNight ? "#38bdf8" : "#fbbf24";

  return `
    <defs>
      <radialGradient id="groundShadowGrad" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${shadowTint}" stop-opacity="${styleName === "art-risograph" ? "0.42" : "0.52"}"/>
        <stop offset="65%" stop-color="${shadowTint}" stop-opacity="${styleName === "art-risograph" ? "0.24" : "0.22"}"/>
        <stop offset="100%" stop-color="${shadowTint}" stop-opacity="0"/>
      </radialGradient>
      <filter id="wcEdge" x="-8%" y="-8%" width="116%" height="116%">
        <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="3" result="noise"/>
        <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.6" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
      <filter id="paperShadow" x="-18%" y="-18%" width="144%" height="144%">
        <feDropShadow dx="5" dy="8" stdDeviation="3.4" flood-color="#1e150e" flood-opacity="0.34"/>
      </filter>
      <filter id="animeGrade" x="-12%" y="-12%" width="128%" height="128%">
        <feDropShadow dx="0" dy="2" stdDeviation="3.5" flood-color="${rimTint}" flood-opacity="0.32"/>
      </filter>
      <filter id="risoInk" x="-8%" y="-8%" width="116%" height="116%">
        <feComponentTransfer>
          <feFuncR type="gamma" amplitude="1.03" exponent="1.05" offset="0"/>
          <feFuncG type="gamma" amplitude="1.03" exponent="1.05" offset="0"/>
          <feFuncB type="gamma" amplitude="1.03" exponent="1.05" offset="0"/>
        </feComponentTransfer>
      </filter>
      <pattern id="risoDots" width="8" height="8" patternUnits="userSpaceOnUse">
        <circle cx="2" cy="2" r="1.4" fill="#152266" opacity="0.22"/>
        <circle cx="6" cy="6" r="1.1" fill="#ff4848" opacity="0.20"/>
      </pattern>
      <linearGradient id="animeBeamGrad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="${useAccent}" stop-opacity="0.12"/>
        <stop offset="50%" stop-color="${useSecondary}" stop-opacity="0.26"/>
        <stop offset="100%" stop-color="${useAccent}" stop-opacity="0.12"/>
      </linearGradient>
    </defs>`;
}

function buildChipCharacterSvg(
  id,
  label,
  roleColor,
  accentColor,
  flipX = false,
  { styleName = "art-watercolor", pal = STYLE_PALETTES["art-watercolor"], hasSprite = false } = {}
) {
  const f = flipX ? -1 : 1;
  const isRiso = styleName === "art-risograph";
  const isPaper = styleName === "art-papercut";
  const isAnime = styleName === "art-anime";
  const filterAttr = isPaper
    ? ' filter="url(#paperShadow)"'
    : isAnime
      ? ' filter="url(#animeGrade)"'
      : isRiso
        ? ' filter="url(#risoInk)"'
        : ' filter="url(#wcEdge)"';

  const pillBg = isRiso ? (id === "proxy" ? "#152266" : "#ff4848") : roleColor;
  const pillBorder = isRiso ? "#152266" : pal.ink;
  const ledColor = isRiso ? (id === "proxy" ? "#ff4848" : "#152266") : accentColor;
  const outline = isRiso ? "#152266" : pal.ink;

  const spriteHref = `/actor-${id}.png`;
  const innerBody = hasSprite
    ? `
      ${isRiso ? `<image id="${id}-riso-ghost" data-part="${id}-riso-ghost" href="${spriteHref}" x="-74" y="-92" width="148" height="158" preserveAspectRatio="xMidYMax meet" opacity="0.26" transform="translate(5,-3)"/>` : ""}
      <image id="${id}-sprite" data-part="${id}-sprite" href="${spriteHref}" x="-74" y="-92" width="148" height="158" preserveAspectRatio="xMidYMax meet"${filterAttr}/>
      <circle id="${id}-led" data-part="${id}-led" cx="4" cy="-88" r="6" fill="${ledColor}" opacity="0.65"/>
      <g transform="translate(0,77) scale(${f},1)">
        <rect x="-26" y="-9" width="52" height="18" rx="${isRiso ? "4" : "9"}" fill="${pillBg}" stroke="${pillBorder}" stroke-width="${isRiso ? "1.8" : "1.4"}" opacity="0.92"/>
        <text x="0" y="3.5" text-anchor="middle" font-size="9.5" font-weight="900" letter-spacing="0.8" fill="#fffaf0">${label}</text>
      </g>`
    : `
      <g${filterAttr}>
        <!-- Coiled spring antenna with follow-through -->
        <g id="${id}-antenna" data-part="${id}-antenna" transform="rotate(0 0 -58)">
          <path d="M 0 -56 L 0 -86" fill="none" stroke="${outline}" stroke-width="3.6" stroke-linecap="round"/>
          <path d="M -5 -78 L 5 -73 L -5 -68 L 5 -63" fill="none" stroke="${roleColor}" stroke-width="2.8" stroke-linecap="round"/>
          <circle id="${id}-led" data-part="${id}-led" cx="0" cy="-91" r="7.5" fill="${ledColor}" stroke="${outline}" stroke-width="2.6" opacity="0.9"/>
        </g>
        <!-- Legs -->
        <g id="${id}-leg-l" data-part="${id}-leg-l" transform="translate(-14,32) rotate(0)">
          <path d="M 0 0 L -4 26 L 6 28" fill="none" stroke="${outline}" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
        </g>
        <g id="${id}-leg-r" data-part="${id}-leg-r" transform="translate(14,32) rotate(0)">
          <path d="M 0 0 L 4 26 L 14 28" fill="none" stroke="${outline}" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
        </g>
        <!-- Left arm -->
        <g id="${id}-arm-l" data-part="${id}-arm-l" transform="translate(-34,-10) rotate(12)">
          <path d="M 0 0 Q -16 14 -24 22" fill="none" stroke="${outline}" stroke-width="4" stroke-linecap="round"/>
          <circle cx="-25" cy="23" r="5" fill="#faf3e3" stroke="${outline}" stroke-width="2.5"/>
        </g>
        <!-- PCB Board Body -->
        <rect x="-36" y="-56" width="72" height="90" rx="${isRiso ? "8" : "14"}" fill="${isRiso ? "#f4efe4" : "#fbf5e8"}" stroke="${outline}" stroke-width="3.4"/>
        <rect x="-30" y="-50" width="60" height="78" rx="${isRiso ? "4" : "10"}" fill="${isRiso ? "url(#risoDots)" : roleColor}" opacity="${isRiso ? "0.9" : "0.18"}"/>
        <!-- GPIO Pins -->
        <circle cx="-26" cy="-36" r="2.6" fill="${ledColor}"/><circle cx="-26" cy="-22" r="2.6" fill="${ledColor}"/>
        <circle cx="-26" cy="-8" r="2.6" fill="${ledColor}"/><circle cx="-26" cy="6" r="2.6" fill="${ledColor}"/>
        <circle cx="26" cy="-36" r="2.6" fill="${ledColor}"/><circle cx="26" cy="-22" r="2.6" fill="${ledColor}"/>
        <circle cx="26" cy="-8" r="2.6" fill="${ledColor}"/><circle cx="26" cy="6" r="2.6" fill="${ledColor}"/>
        <!-- Camera Lens Eye -->
        <circle cx="0" cy="-20" r="19" fill="#fffdf8" stroke="${outline}" stroke-width="3.2"/>
        <circle cx="0" cy="-20" r="13" fill="${outline}"/>
        <g id="${id}-pupil" data-part="${id}-pupil" transform="translate(2,-1)">
          <circle cx="0" cy="-20" r="6.5" fill="${ledColor}"/>
          <circle cx="-2.5" cy="-22.5" r="2.6" fill="#ffffff"/>
        </g>
        <rect id="${id}-eyelid" data-part="${id}-eyelid" x="-20" y="-40" width="40" height="0" rx="4" fill="#f3e6ce" stroke="${outline}" stroke-width="0"/>
        <!-- Label Badge -->
        <rect x="-25" y="7" width="50" height="18" rx="6" fill="${pillBg}"/>
        <text x="0" y="20" text-anchor="middle" font-size="10.5" font-weight="900" letter-spacing="0.8" fill="#fffaf0" transform="scale(${f},1)">${label}</text>
        <!-- Right arm -->
        <g id="${id}-arm-r" data-part="${id}-arm-r" transform="translate(34,-10) rotate(-12)">
          <path d="M 0 0 Q 16 14 24 22" fill="none" stroke="${outline}" stroke-width="4" stroke-linecap="round"/>
          <circle cx="25" cy="23" r="5" fill="#faf3e3" stroke="${outline}" stroke-width="2.5"/>
        </g>
      </g>`;

  return `
    <g id="actor-${id}" data-actor="${id}" transform="translate(0,0)">
      <ellipse id="${id}-shadow" data-part="${id}-shadow" cx="0" cy="62" rx="46" ry="11" fill="url(#groundShadowGrad)" opacity="0.54"/>
      <g id="${id}-squash" data-part="${id}-squash" transform="scale(${f},1)">
        ${innerBody}
      </g>
    </g>`;
}

function buildLivingActorStageSvg(
  actorScene,
  pal,
  useAccent,
  useSecondary,
  { styleName = "art-watercolor", hasProxySprite = false, hasScoutSprite = false, isNight = false } = {}
) {
  const kind = String(actorScene || "").trim();
  if (!kind) return "";

  const isRiso = styleName === "art-risograph";
  const isPaper = styleName === "art-papercut";
  const propFilter = isPaper
    ? ' filter="url(#paperShadow)"'
    : styleName === "art-anime"
      ? ' filter="url(#animeGrade)"'
      : isRiso
        ? ' filter="url(#risoInk)"'
        : ' filter="url(#wcEdge)"';
  const ink = isRiso ? "#152266" : pal.ink;
  const paperFill = isRiso ? "#f4efe4" : "#fffdf7";
  const cGlow = isRiso ? "#ff4848" : "#fbbf24";
  const cSoftWarm = isRiso ? "#f4efe4" : "#fef3c7";
  const cTrack = isRiso ? "rgba(21,34,102,0.16)" : "#e2e8f0";
  const cOk = isRiso ? "#152266" : "#16a34a";

  const proxyColor = isRiso ? "#152266" : useAccent;
  const scoutColor = isRiso ? "#ff4848" : useSecondary;
  const proxy = buildChipCharacterSvg("proxy", "PROXY", proxyColor, isRiso ? "#ff4848" : "#38bdf8", false, {
    styleName,
    pal,
    hasSprite: hasProxySprite,
  });
  const scout = buildChipCharacterSvg("scout", "SCOUT", scoutColor, isRiso ? "#152266" : "#f59e0b", true, {
    styleName,
    pal,
    hasSprite: hasScoutSprite,
  });

  let sceneProps = "";
  if (kind === "wake-shed") {
    sceneProps = `
      <!-- Warm lantern window glow over painted shed & switch prop -->
      <g id="actor-shed-lantern" data-actor="shed-lantern" transform="translate(556,338)"${propFilter}>
        <circle id="lantern-glow" data-part="lantern-glow" cx="0" cy="0" r="72" fill="${cGlow}" opacity="0.10"/>
        <path d="M -24 -28 L 0 -46 L 24 -28 Z" fill="${useSecondary}" stroke="${ink}" stroke-width="2.6" stroke-linejoin="round"/>
        <rect x="-18" y="-28" width="36" height="62" rx="8" fill="${cSoftWarm}" stroke="${ink}" stroke-width="2.6"/>
        <rect id="lantern-bulb" data-part="lantern-bulb" x="-10" y="-16" width="20" height="36" rx="6" fill="${isRiso ? "#f4efe4" : "#cbd5e1"}"/>
        <g id="lantern-switch" data-part="lantern-switch" transform="translate(-26,8) rotate(35)">
          <line x1="0" y1="0" x2="-16" y2="12" stroke="${ink}" stroke-width="3.6" stroke-linecap="round"/>
          <circle cx="-18" cy="13" r="5.5" fill="${useAccent}" stroke="${ink}" stroke-width="2.2"/>
        </g>
      </g>
      <g id="actor-price-badge" data-actor="price-badge" transform="translate(334,494)"${propFilter}>
        <rect x="-178" y="-18" width="356" height="36" rx="14" fill="${paperFill}" stroke="${ink}" stroke-width="2.4" opacity="0.94"/>
        <rect x="-168" y="-10" width="202" height="20" rx="9" fill="${cTrack}"/>
        <rect id="solar-bar" data-part="solar-bar" x="-168" y="-10" width="18" height="20" rx="9" fill="${useSecondary}"/>
        <text x="108" y="5" text-anchor="middle" font-size="13" font-weight="900" fill="${useAccent}">$8 x 2 ESP32 RIG</text>
      </g>`;
  } else if (kind === "pass-notes") {
    sceneProps = `
      <g id="actor-wifi-halo" data-actor="wifi-halo" transform="translate(128,332)"${propFilter}>
        <path id="home-wifi-arc1" data-part="home-wifi-arc1" d="M -48 -58 Q 0 -92 48 -58" fill="none" stroke="${useAccent}" stroke-width="3.6" stroke-linecap="round" opacity="0.55"/>
        <path id="home-wifi-arc2" data-part="home-wifi-arc2" d="M -30 -44 Q 0 -68 30 -44" fill="none" stroke="${useAccent}" stroke-width="3.6" stroke-linecap="round" opacity="0.78"/>
      </g>
      <g id="actor-inverter-prop" data-actor="inverter-prop" transform="translate(510,336)"${propFilter}>
        <ellipse id="iso-dome" data-part="iso-dome" cx="-16" cy="24" rx="136" ry="118" fill="rgba(217,119,6,0.06)" stroke="${useSecondary}" stroke-width="3" stroke-dasharray="10 7"/>
        <rect x="-26" y="-92" width="112" height="34" rx="12" fill="${paperFill}" stroke="${ink}" stroke-width="2.4" opacity="0.92"/>
        <text x="30" y="-71" text-anchor="middle" font-size="11.5" font-weight="900" fill="${useSecondary}">SOLAR SHED AP</text>
      </g>
      <g id="actor-bt-note" data-actor="bt-note" transform="translate(360,340)"${propFilter}>
        <circle id="ble-ring" data-part="ble-ring" cx="0" cy="0" r="24" fill="none" stroke="${useAccent}" stroke-width="3" opacity="0.45"/>
        <g id="note-card" data-part="note-card" transform="translate(0,0) rotate(0)">
          <rect x="-22" y="-15" width="44" height="30" rx="6" fill="${cSoftWarm}" stroke="${ink}" stroke-width="2.5"/>
          <path d="M -20 -13 L 0 4 L 20 -13" fill="none" stroke="${useAccent}" stroke-width="2.5"/>
        </g>
      </g>`;
  } else if (kind === "workshop-loop") {
    sceneProps = `
      <g id="actor-cloud-monitor" data-actor="cloud-monitor" transform="translate(94,316)"${propFilter}>
        <rect x="-52" y="-44" width="104" height="78" rx="14" fill="${paperFill}" stroke="${ink}" stroke-width="2.6" opacity="0.94"/>
        <text x="0" y="-24" text-anchor="middle" font-size="10.5" font-weight="900" fill="${useAccent}">POCKET CLOUD</text>
        <rect x="-36" y="-12" width="72" height="36" rx="6" fill="${cTrack}"/>
        <rect id="bar-1" data-part="bar-1" x="-28" y="8" width="13" height="10" rx="3" fill="${useAccent}"/>
        <rect id="bar-2" data-part="bar-2" x="-6" y="6" width="13" height="12" rx="3" fill="${useSecondary}"/>
        <rect id="bar-3" data-part="bar-3" x="16" y="10" width="13" height="8" rx="3" fill="${cOk}"/>
      </g>
      <g id="actor-failsafe-clock" data-actor="failsafe-clock" transform="translate(334,116)"${propFilter}>
        <rect x="-112" y="-32" width="224" height="64" rx="18" fill="${paperFill}" stroke="${ink}" stroke-width="2.6" opacity="0.95"/>
        <circle cx="-68" cy="0" r="20" fill="${cSoftWarm}" stroke="${ink}" stroke-width="2.4"/>
        <line id="clock-hand" data-part="clock-hand" x1="-68" y1="0" x2="-68" y2="-14" stroke="${useAccent}" stroke-width="3.2" stroke-linecap="round" transform="rotate(0 -68 0)"/>
        <text x="26" y="-3" text-anchor="middle" font-size="12.5" font-weight="900" fill="${useAccent}">10-MIN FAIL-SAFE</text>
        <text x="26" y="15" text-anchor="middle" font-size="11.5" font-weight="800" fill="${ink}">Safe Auto-Return</text>
      </g>
      <g id="actor-solar-gauge" data-actor="solar-gauge" transform="translate(564,314)"${propFilter}>
        <circle cx="0" cy="0" r="44" fill="${paperFill}" stroke="${ink}" stroke-width="2.6" opacity="0.94"/>
        <path d="M -28 12 A 30 30 0 1 1 28 12" fill="none" stroke="${useSecondary}" stroke-width="6" stroke-linecap="round"/>
        <line id="gauge-needle" data-part="gauge-needle" x1="0" y1="2" x2="-20" y2="-12" stroke="${useAccent}" stroke-width="3.6" stroke-linecap="round" transform="rotate(0 0 2)"/>
        <circle cx="0" cy="2" r="5" fill="${ink}"/>
      </g>
      <g id="actor-watt-orb" data-actor="watt-orb" transform="translate(510,330)"${propFilter}>
        <circle id="orb-glow" data-part="orb-glow" cx="0" cy="0" r="18" fill="${cGlow}" opacity="0.90" stroke="${ink}" stroke-width="2.4"/>
        <text x="0" y="5" text-anchor="middle" font-size="12.5" font-weight="900" fill="${ink}">W</text>
      </g>`;
  } else if (kind === "outro-wave") {
    sceneProps = `
      <g id="actor-outro-sign" data-actor="outro-sign" transform="translate(334,150)"${propFilter}>
        <g id="sign-sway" data-part="sign-sway" transform="rotate(0)">
          <rect x="-215" y="-76" width="430" height="150" rx="${isRiso ? "10" : "22"}" fill="${pal.card}" stroke="${ink}" stroke-width="3"/>
          ${isRiso ? `<rect x="-209" y="-70" width="418" height="138" rx="6" fill="url(#risoDots)" opacity="0.45"/>` : ""}
          <text x="0" y="-32" text-anchor="middle" font-size="14.5" font-weight="900" letter-spacing="1.3" fill="${useAccent}">WHICH STYLE FEELS MOST FUN?</text>
          <text x="0" y="2" text-anchor="middle" font-size="19.5" font-weight="900" fill="${ink}">WATERCOLOR · RISO · ANIME · PAPERCUT</text>
          <text x="0" y="32" text-anchor="middle" font-size="13.5" font-weight="700" fill="${pal.muted}">Tell us below to help pick our full build style!</text>
          <rect x="-126" y="42" width="252" height="24" rx="12" fill="${useSecondary}"/>
          <text x="0" y="58.5" text-anchor="middle" font-size="12.5" font-weight="900" fill="#fffdf7">GITHUB.COM/OWNER</text>
        </g>
      </g>`;
  } else if (kind === "papercut-peek") {
    sceneProps = `
      <g id="actor-paper-door-glow" data-actor="paper-door-glow" transform="translate(524,338)"${propFilter}>
        <circle id="paper-door-glow" data-part="paper-door-glow" cx="0" cy="0" r="64" fill="#fde68a" opacity="0.28"/>
      </g>
      <g id="actor-solar-parcel" data-actor="solar-parcel" transform="translate(460,340)"${propFilter}>
        <rect x="-36" y="-22" width="72" height="44" rx="10" fill="#faf3e3" stroke="${ink}" stroke-width="2.6"/>
        <rect x="-30" y="-16" width="60" height="32" rx="6" fill="#fef3c7" stroke="${useAccent}" stroke-width="1.6"/>
        <text x="0" y="5" text-anchor="middle" font-size="13" font-weight="900" fill="${useAccent}">420W</text>
      </g>`;
  } else if (kind === "local-mqtt-home") {
    sceneProps = `
      <g id="actor-mqtt-house" data-actor="mqtt-house" transform="translate(106,302)"${propFilter}>
        <rect x="-64" y="-54" width="128" height="94" rx="14" fill="#faf3e3" stroke="${ink}" stroke-width="2.8"/>
        <text x="0" y="-32" text-anchor="middle" font-size="10.5" font-weight="900" fill="${useSecondary}">POCKET CLOUD</text>
        <rect x="-46" y="-18" width="92" height="42" rx="8" fill="#e2e8f0"/>
        <rect id="mqtt-b1" data-part="mqtt-b1" x="-36" y="6" width="18" height="12" rx="3" fill="${useSecondary}"/>
        <rect id="mqtt-b2" data-part="mqtt-b2" x="-9" y="4" width="18" height="14" rx="3" fill="${useAccent}"/>
        <rect id="mqtt-b3" data-part="mqtt-b3" x="18" y="8" width="18" height="10" rx="3" fill="#16a34a"/>
      </g>
      <g id="actor-cloud-card" data-actor="cloud-card" transform="translate(556,302)"${propFilter}>
        <rect x="-58" y="-48" width="116" height="84" rx="14" fill="#faf3e3" stroke="${ink}" stroke-width="2.8"/>
        <text x="0" y="-24" text-anchor="middle" font-size="10.5" font-weight="900" fill="${useAccent}">SEPARATE APP</text>
        <rect x="-38" y="-10" width="76" height="34" rx="8" fill="#f1f5f9" stroke="#94a3b8" stroke-width="2"/>
        <text x="0" y="11" text-anchor="middle" font-size="11.5" font-weight="800" fill="#475569">W · °F · LOCK</text>
      </g>
      <g id="actor-tile-w" data-actor="tile-w" transform="translate(460,330)"${propFilter}>
        <rect x="-26" y="-15" width="52" height="30" rx="8" fill="#fef3c7" stroke="${ink}" stroke-width="2.4"/>
        <text x="0" y="4.5" text-anchor="middle" font-size="11.5" font-weight="900" fill="${useAccent}">WATTS</text>
      </g>
      <g id="actor-tile-t" data-actor="tile-t" transform="translate(460,360)"${propFilter}>
        <rect x="-24" y="-14" width="48" height="28" rx="8" fill="#ccfbf1" stroke="${ink}" stroke-width="2.4"/>
        <text x="0" y="4.5" text-anchor="middle" font-size="11.5" font-weight="900" fill="${useSecondary}">TEMP</text>
      </g>
      <g id="actor-tile-l" data-actor="tile-l" transform="translate(460,390)"${propFilter}>
        <rect x="-24" y="-14" width="48" height="28" rx="8" fill="#dcfce7" stroke="${ink}" stroke-width="2.4"/>
        <text x="0" y="4.5" text-anchor="middle" font-size="11.5" font-weight="900" fill="#15803d">LOCK</text>
      </g>`;
  } else if (kind === "epaper-door") {
    sceneProps = `
      <g id="actor-epaper-frame" data-actor="epaper-frame" transform="translate(154,232)"${propFilter}>
        <rect x="-92" y="-66" width="184" height="114" rx="16" fill="#334155" stroke="${ink}" stroke-width="3"/>
        <rect id="epaper-screen" data-part="epaper-screen" x="-78" y="-52" width="156" height="86" rx="8" fill="#faf3e3" stroke="#cbd5e1" stroke-width="2"/>
        <text x="0" y="-28" text-anchor="middle" font-size="11.5" font-weight="900" fill="${useSecondary}">FRONT DOOR E-PAPER</text>
        <text id="epaper-vals" data-part="epaper-vals" x="0" y="2" text-anchor="middle" font-size="15.5" font-weight="900" fill="#0f172a">SLEEPING...</text>
        <rect id="epaper-scan" data-part="epaper-scan" x="-70" y="16" width="14" height="9" rx="4" fill="${useAccent}"/>
      </g>
      <g id="actor-zigbee-node" data-actor="zigbee-node" transform="translate(556,336)"${propFilter}>
        <circle id="zigbee-ring" data-part="zigbee-ring" cx="0" cy="0" r="34" fill="none" stroke="${useSecondary}" stroke-width="3" opacity="0.45"/>
        <rect x="-32" y="-32" width="64" height="64" rx="16" fill="#faf3e3" stroke="${ink}" stroke-width="2.8"/>
        <text x="0" y="-4" text-anchor="middle" font-size="11" font-weight="900" fill="${useSecondary}">ZIGBEE</text>
        <text x="0" y="16" text-anchor="middle" font-size="13" font-weight="900" fill="${ink}">48% RH</text>
      </g>`;
  } else if (kind === "radio-walk") {
    sceneProps = `
      <g id="actor-rf-pings" data-actor="rf-pings" transform="translate(360,320)"${propFilter}>
        <circle id="rf-ring-1" data-part="rf-ring-1" cx="0" cy="0" r="24" fill="none" stroke="${useAccent}" stroke-width="3.6" opacity="0.55"/>
        <circle id="rf-ring-2" data-part="rf-ring-2" cx="0" cy="0" r="44" fill="none" stroke="${useSecondary}" stroke-width="2.8" opacity="0.40"/>
      </g>`;
  } else if (kind === "rf-meter-test") {
    sceneProps = `
      <g id="actor-rf-meter" data-actor="rf-meter" transform="translate(334,126)"${propFilter}>
        <rect x="-158" y="-40" width="316" height="80" rx="18" fill="${paperFill}" stroke="${ink}" stroke-width="2.8" opacity="0.94"/>
        <circle cx="-104" cy="2" r="26" fill="${cSoftWarm}" stroke="${ink}" stroke-width="2.4"/>
        <line id="rf-needle" data-part="rf-needle" x1="-104" y1="8" x2="-104" y2="-16" stroke="${useAccent}" stroke-width="3.8" stroke-linecap="round" transform="rotate(-42 -104 8)"/>
        <text x="38" y="-12" text-anchor="middle" font-size="13" font-weight="900" fill="${useAccent}">LQI 18 · -95 dBm</text>
        <rect x="-56" y="4" width="186" height="16" rx="8" fill="${cTrack}"/>
        <rect id="rf-bar" data-part="rf-bar" x="-56" y="4" width="36" height="16" rx="8" fill="${useSecondary}"/>
      </g>`;
  } else if (kind === "windowsill-relay") {
    sceneProps = `
      <g id="actor-relay-beam" data-actor="relay-beam" transform="translate(340,322)"${propFilter}>
        <line id="relay-line" data-part="relay-line" x1="-148" y1="-26" x2="132" y2="24" stroke="url(#animeBeamGrad)" stroke-width="8" stroke-linecap="round"/>
        <line id="relay-line-dash" data-part="relay-line-dash" x1="-148" y1="-26" x2="132" y2="24" stroke="${useAccent}" stroke-width="3.6" stroke-dasharray="14 8" stroke-linecap="round"/>
        <g id="relay-shield" data-part="relay-shield" transform="translate(0,-66)" opacity="0.35">
          <rect x="-88" y="-18" width="176" height="36" rx="18" fill="${paperFill}" stroke="${useSecondary}" stroke-width="2.6"/>
          <text x="0" y="5" text-anchor="middle" font-size="11.5" font-weight="900" fill="${useSecondary}">AUTO-RETURN SAFE</text>
        </g>
      </g>`;
  } else if (kind === "ble-ota-launch") {
    sceneProps = `
      <g id="actor-fw-console" data-actor="fw-console" transform="translate(106,306)"${propFilter}>
        <rect x="-54" y="-34" width="108" height="68" rx="8" fill="#f4efe4" stroke="#152266" stroke-width="3"/>
        <rect x="-48" y="-28" width="96" height="56" rx="4" fill="url(#risoDots)" opacity="0.4"/>
        <text x="0" y="-6" text-anchor="middle" font-size="12" font-weight="900" fill="#152266">v2.0.bin</text>
        <text x="0" y="16" text-anchor="middle" font-size="11.5" font-weight="900" fill="#ff4848">1.43 MB</text>
      </g>
      <g id="actor-shed-ota" data-actor="shed-ota" transform="translate(560,308)"${propFilter}>
        <circle id="ota-lock-ring" data-part="ota-lock-ring" cx="0" cy="0" r="34" fill="#f4efe4" stroke="#152266" stroke-width="3"/>
        <circle id="ota-lock-led" data-part="ota-lock-led" cx="0" cy="0" r="18" fill="#f4efe4" stroke="#152266" stroke-width="2.6"/>
        <text x="0" y="50" text-anchor="middle" font-size="11" font-weight="900" fill="#152266">OTA READY</text>
      </g>
      <g id="actor-fw-capsule" data-actor="fw-capsule" transform="translate(230,350)"${propFilter}>
        <rect x="-34" y="-15" width="68" height="30" rx="8" fill="#ff4848" stroke="#152266" stroke-width="2.8"/>
        <text x="0" y="4.5" text-anchor="middle" font-size="11" font-weight="900" fill="#f4efe4">BLE OTA</text>
      </g>`;
  } else if (kind === "psram-stream") {
    sceneProps = `
      <g id="actor-psram-tank" data-actor="psram-tank" transform="translate(102,302)"${propFilter}>
        <rect x="-46" y="-54" width="92" height="92" rx="8" fill="#f4efe4" stroke="#152266" stroke-width="3"/>
        <rect x="-32" y="-22" width="64" height="50" rx="4" fill="rgba(21,34,102,0.12)"/>
        <rect id="psram-fill" data-part="psram-fill" x="-32" y="-18" width="64" height="46" rx="4" fill="#152266"/>
        <text x="0" y="-34" text-anchor="middle" font-size="11" font-weight="900" fill="#152266">PSRAM</text>
      </g>
      <g id="actor-mtu-meter" data-actor="mtu-meter" transform="translate(556,302)"${propFilter}>
        <rect x="-58" y="-50" width="116" height="86" rx="8" fill="#f4efe4" stroke="#152266" stroke-width="3"/>
        <text x="0" y="-22" text-anchor="middle" font-size="12" font-weight="900" fill="#ff4848">NimBLE</text>
        <text x="0" y="-4" text-anchor="middle" font-size="11" font-weight="900" fill="#152266">MTU 512</text>
        <rect x="-42" y="10" width="84" height="16" rx="6" fill="rgba(21,34,102,0.14)"/>
        <rect id="mtu-bar" data-part="mtu-bar" x="-42" y="10" width="12" height="16" rx="6" fill="#ff4848"/>
      </g>
      <g id="actor-nimble-pkts" data-actor="nimble-pkts" transform="translate(334,340)"${propFilter}>
        <rect id="pkt-1" data-part="pkt-1" x="-70" y="-10" width="28" height="18" rx="4" fill="#ff4848" stroke="#152266" stroke-width="2.4"/>
        <rect id="pkt-2" data-part="pkt-2" x="0" y="-10" width="28" height="18" rx="4" fill="#152266" stroke="#152266" stroke-width="2.4"/>
        <rect id="pkt-3" data-part="pkt-3" x="70" y="-10" width="28" height="18" rx="4" fill="#f4efe4" stroke="#152266" stroke-width="2.4"/>
      </g>`;
  } else if (kind === "ab-rollback-boot") {
    sceneProps = `
      <g id="actor-ab-cards" data-actor="ab-cards" transform="translate(334,126)"${propFilter}>
        <rect x="-176" y="-42" width="352" height="84" rx="10" fill="#f4efe4" stroke="#152266" stroke-width="3"/>
        <rect x="-158" y="-24" width="92" height="30" rx="6" fill="#f4efe4" stroke="#152266" stroke-width="2.4"/>
        <text x="-112" y="-4" text-anchor="middle" font-size="12" font-weight="900" fill="#152266">SLOT A</text>
        <rect x="-54" y="-24" width="92" height="30" rx="6" fill="#f4efe4" stroke="#ff4848" stroke-width="2.4"/>
        <text x="-8" y="-4" text-anchor="middle" font-size="12" font-weight="900" fill="#ff4848">SLOT B</text>
        <rect id="ab-safe-pill" data-part="ab-safe-pill" x="52" y="-24" width="108" height="30" rx="6" fill="#f4efe4" stroke="#152266" stroke-width="2.4"/>
        <text id="ab-safe-text" x="106" y="-4" text-anchor="middle" font-size="11" font-weight="900" fill="#152266">SAFE BOOT</text>
        <rect x="-158" y="14" width="318" height="15" rx="6" fill="rgba(21,34,102,0.14)"/>
        <rect id="ab-bar" data-part="ab-bar" x="-158" y="14" width="36" height="15" rx="6" fill="#ff4848"/>
      </g>
      <g id="actor-lever-post" data-actor="lever-post" transform="translate(558,366)"${propFilter}>
        <rect x="-30" y="14" width="60" height="54" rx="8" fill="#f4efe4" stroke="#152266" stroke-width="3"/>
        <g id="ab-lever" data-part="ab-lever" transform="translate(0,14) rotate(-32)">
          <line x1="0" y1="0" x2="0" y2="-44" stroke="#152266" stroke-width="5" stroke-linecap="round"/>
          <circle cx="0" cy="-48" r="10" fill="#ff4848" stroke="#152266" stroke-width="2.6"/>
        </g>
        <text x="0" y="88" text-anchor="middle" font-size="11" font-weight="900" fill="#152266">A/B TOGGLE</text>
      </g>`;
  }

  return `
    <svg id="livingStageSvg" viewBox="0 0 668 545" width="100%" height="100%" aria-hidden="true">
      ${buildStyleDefs(styleName, pal, useAccent, useSecondary, isNight)}
      ${sceneProps}
      ${proxy}
      ${scout}
    </svg>`;
}

function buildDiagramSvg(kind, pal, accent, secondary, visual = {}) {
  if (kind === "none") return "";
  if (kind === "solar-chain") {
    return `
      <svg id="artDiagramSvg" viewBox="0 0 600 290" width="100%" height="100%" aria-hidden="true">
        <rect class="wash-blob" x="14" y="16" width="572" height="258" rx="26" fill="${pal.card}" stroke="${pal.ink}" stroke-width="2.5"/>
        <path class="draw-path" d="M 156 142 C 225 102, 260 102, 315 142" fill="none" stroke="${accent}" stroke-width="4" stroke-dasharray="10 7"/>
        <path class="draw-path" d="M 388 142 C 430 112, 462 112, 494 142" fill="none" stroke="${secondary}" stroke-width="4"/>
        <g class="diag-node" data-step="0">
          <rect x="34" y="88" width="132" height="106" rx="16" fill="#fffdf7" stroke="${pal.ink}" stroke-width="2.5"/>
          <text x="100" y="128" text-anchor="middle" font-size="16" font-weight="800" fill="${accent}">PROXY CAM</text>
          <text x="100" y="152" text-anchor="middle" font-size="13" font-weight="700" fill="${pal.ink}">Home Wi-Fi</text>
          <text x="100" y="172" text-anchor="middle" font-size="12" font-weight="600" fill="${pal.muted}">MQTT :1883</text>
        </g>
        <g class="diag-node" data-step="1">
          <rect x="234" y="88" width="144" height="106" rx="16" fill="#fffdf7" stroke="${pal.ink}" stroke-width="2.5"/>
          <text x="306" y="128" text-anchor="middle" font-size="16" font-weight="800" fill="${secondary}">SCOUT CAM</text>
          <text x="306" y="152" text-anchor="middle" font-size="13" font-weight="700" fill="${pal.ink}">BLE Bridge</text>
          <text x="306" y="172" text-anchor="middle" font-size="12" font-weight="600" fill="${pal.muted}">10m Fail-Safe</text>
        </g>
        <g class="diag-node" data-step="2">
          <rect x="444" y="88" width="124" height="106" rx="16" fill="#fffdf7" stroke="${pal.ink}" stroke-width="2.5"/>
          <text x="506" y="128" text-anchor="middle" font-size="16" font-weight="800" fill="${pal.ink}">SOLAR AP</text>
          <text x="506" y="152" text-anchor="middle" font-size="13" font-weight="700" fill="${accent}">Delta M6</text>
          <text x="506" y="172" text-anchor="middle" font-size="12" font-weight="600" fill="${pal.muted}">$8 x 2 = $16</text>
        </g>
        <circle id="blePulseDot" cx="166" cy="142" r="8" fill="${accent}"/>
        <text x="300" y="54" text-anchor="middle" font-size="15" font-weight="800" letter-spacing="1.5" fill="${pal.ink}">TWO-ESP32 BLUETOOTH → WI-FI CHAIN</text>
        <text x="300" y="246" text-anchor="middle" font-size="14" font-weight="700" fill="${pal.muted}">LOCAL POCKET CLOUD TELEMETRY · OPEN WORKSHOP BUILD</text>
      </svg>`;
  }

  if (kind === "telemetry-live") {
    return `
      <svg id="artDiagramSvg" viewBox="0 0 600 290" width="100%" height="100%" aria-hidden="true">
        <rect class="wash-blob" x="14" y="16" width="572" height="258" rx="26" fill="${pal.card}" stroke="${pal.ink}" stroke-width="2.5"/>
        <text x="300" y="54" text-anchor="middle" font-size="15" font-weight="800" letter-spacing="1.5" fill="${pal.ink}">LIVE SHED WORKSHOP LOOP</text>
        <path class="draw-path" d="M 164 140 L 222 140" fill="none" stroke="${secondary}" stroke-width="4" stroke-dasharray="7 5"/>
        <path class="draw-path" d="M 378 140 L 434 140" fill="none" stroke="${accent}" stroke-width="4" stroke-dasharray="7 5"/>
        <g class="diag-node" data-step="0">
          <rect x="34" y="88" width="136" height="104" rx="16" fill="#fffdf7" stroke="${secondary}" stroke-width="2.5"/>
          <text x="102" y="126" text-anchor="middle" font-size="15" font-weight="900" fill="${secondary}">HOME WI-FI</text>
          <text x="102" y="150" text-anchor="middle" font-size="13" font-weight="700" fill="${pal.ink}">Proxy MQTT</text>
          <text x="102" y="170" text-anchor="middle" font-size="12" font-weight="600" fill="${pal.muted}">Steady Bridge</text>
        </g>
        <g class="diag-node" data-step="1">
          <rect x="224" y="88" width="152" height="104" rx="16" fill="#fffdf7" stroke="${accent}" stroke-width="2.5"/>
          <text x="300" y="126" text-anchor="middle" font-size="15" font-weight="900" fill="${accent}">SHED SCOUT</text>
          <text x="300" y="150" text-anchor="middle" font-size="13" font-weight="700" fill="${pal.ink}">Solar Readings</text>
          <text x="300" y="170" text-anchor="middle" font-size="12" font-weight="600" fill="${pal.muted}">Streams BLE</text>
        </g>
        <g class="diag-node" data-step="2">
          <rect x="430" y="88" width="136" height="104" rx="16" fill="#fffdf7" stroke="${pal.ink}" stroke-width="2.5"/>
          <text x="498" y="126" text-anchor="middle" font-size="15" font-weight="900" fill="${pal.ink}">10-MIN FAIL-SAFE</text>
          <text x="498" y="150" text-anchor="middle" font-size="13" font-weight="700" fill="${secondary}">Gentle Auto-Return</text>
          <text x="498" y="170" text-anchor="middle" font-size="12" font-weight="600" fill="${pal.muted}">Never Gets Lost</text>
        </g>
        <circle id="telemetryPulseDot" cx="170" cy="236" r="8" fill="${secondary}"/>
        <text x="300" y="242" text-anchor="middle" font-size="14" font-weight="700" fill="${pal.muted}">OPEN TELEMETRY INTO POCKET CLOUD</text>
      </svg>`;
  }

  if (kind === "ble-rollback") {
    return `
      <svg id="artDiagramSvg" viewBox="0 0 600 290" width="100%" height="100%" aria-hidden="true">
        <rect class="wash-blob" x="14" y="16" width="572" height="258" rx="20" fill="${pal.card}" stroke="${pal.ink}" stroke-width="3"/>
        <text x="300" y="54" text-anchor="middle" font-size="16" font-weight="900" letter-spacing="1.5" fill="${pal.ink}">SAFE A/B PARTITION ROLLBACK</text>
        <g class="diag-node" data-step="0">
          <rect x="34" y="84" width="154" height="88" rx="12" fill="#fffdf7" stroke="${secondary}" stroke-width="3"/>
          <text x="111" y="118" text-anchor="middle" font-size="15" font-weight="900" fill="${secondary}">1.43 MB</text>
          <text x="111" y="142" text-anchor="middle" font-size="13" font-weight="700" fill="${pal.ink}">2 Min · 0 Retries</text>
        </g>
        <g class="diag-node" data-step="1">
          <rect x="222" y="84" width="156" height="88" rx="12" fill="#fffdf7" stroke="${accent}" stroke-width="3"/>
          <text x="300" y="118" text-anchor="middle" font-size="15" font-weight="900" fill="${accent}">APP0 → APP1</text>
          <text x="300" y="142" text-anchor="middle" font-size="13" font-weight="700" fill="${pal.ink}">Dual Slots</text>
        </g>
        <g class="diag-node" data-step="2">
          <rect x="412" y="84" width="154" height="88" rx="12" fill="#fffdf7" stroke="${pal.ink}" stroke-width="3"/>
          <text x="489" y="118" text-anchor="middle" font-size="15" font-weight="900" fill="${pal.ink}">AUTO RECOVERY</text>
          <text x="489" y="142" text-anchor="middle" font-size="13" font-weight="700" fill="${secondary}">Never Bricked</text>
        </g>
        <rect x="44" y="198" width="512" height="24" rx="12" fill="rgba(21,34,102,0.12)" stroke="${pal.ink}" stroke-width="2"/>
        <rect id="rollbackProgressBar" x="46" y="200" width="24" height="20" rx="10" fill="${secondary}"/>
        <text x="300" y="252" text-anchor="middle" font-size="15" font-weight="800" fill="${pal.ink}">EXPERIMENT FREELY · SAFE BOOT CHECK</text>
      </svg>`;
  }

  if (kind === "scout-bridge") {
    return `
      <svg id="artDiagramSvg" viewBox="0 0 600 290" width="100%" height="100%" aria-hidden="true">
        <rect class="wash-blob" x="14" y="16" width="572" height="258" rx="22" fill="${pal.card}" stroke="${pal.ink}" stroke-width="3"/>
        <text x="300" y="54" text-anchor="middle" font-size="16" font-weight="900" letter-spacing="1.5" fill="${pal.ink}">WINDOWSILL RADIO BRIDGE</text>
        <g class="diag-node" data-step="0">
          <rect x="34" y="82" width="164" height="102" rx="14" fill="#fffdf7" stroke="${pal.ink}" stroke-width="2.5"/>
          <text x="116" y="116" text-anchor="middle" font-size="14" font-weight="800" fill="${secondary}">GARAGE WINDOW</text>
          <text x="116" y="144" text-anchor="middle" font-size="16" font-weight="900" fill="${pal.ink}">Proxy Listener</text>
          <text x="116" y="168" text-anchor="middle" font-size="12" font-weight="700" fill="${pal.muted}">Line of Sight</text>
        </g>
        <g class="diag-node" data-step="1">
          <rect x="218" y="82" width="164" height="102" rx="14" fill="#fffdf7" stroke="${pal.ink}" stroke-width="2.5"/>
          <text x="300" y="116" text-anchor="middle" font-size="14" font-weight="800" fill="${accent}">YARD SCOUT</text>
          <text x="300" y="144" text-anchor="middle" font-size="16" font-weight="900" fill="${pal.ink}">Sweet-Spot Map</text>
          <text x="300" y="168" text-anchor="middle" font-size="12" font-weight="700" fill="${pal.muted}">Checks RSSI</text>
        </g>
        <g class="diag-node" data-step="2">
          <rect x="402" y="82" width="164" height="102" rx="14" fill="#fffdf7" stroke="${pal.ink}" stroke-width="2.5"/>
          <text x="484" y="116" text-anchor="middle" font-size="14" font-weight="800" fill="${pal.muted}">AUTO RETURN</text>
          <text x="484" y="144" text-anchor="middle" font-size="16" font-weight="900" fill="${pal.ink}">Safe Home Link</text>
          <text x="484" y="168" text-anchor="middle" font-size="12" font-weight="700" fill="${secondary}">If Signal Fades</text>
        </g>
        <path id="scoutWavePath" d="M 48 232 Q 110 206, 172 232 T 296 232 T 420 232 T 552 232" fill="none" stroke="${secondary}" stroke-width="4" stroke-linecap="round"/>
      </svg>`;
  }

  if (kind === "epaper-door") {
    return `
      <svg id="artDiagramSvg" viewBox="0 0 600 290" width="100%" height="100%" aria-hidden="true">
        <rect class="wash-blob" x="14" y="16" width="572" height="258" rx="22" fill="${pal.card}" stroke="${pal.ink}" stroke-width="3"/>
        <text x="300" y="54" text-anchor="middle" font-size="16" font-weight="900" letter-spacing="1.5" fill="${pal.ink}">NEXT UP: FRONT-DOOR E-PAPER</text>
        <g class="diag-node" data-step="0">
          <rect x="34" y="84" width="164" height="104" rx="14" fill="#fffdf7" stroke="${accent}" stroke-width="2.5"/>
          <text x="116" y="118" text-anchor="middle" font-size="14" font-weight="800" fill="${accent}">SOLAR WATTS</text>
          <text x="116" y="146" text-anchor="middle" font-size="16" font-weight="900" fill="${pal.ink}">Live Inverter</text>
          <text x="116" y="170" text-anchor="middle" font-size="12" font-weight="700" fill="${pal.muted}">ESP32 Bridge</text>
        </g>
        <g class="diag-node" data-step="1">
          <rect x="218" y="84" width="164" height="104" rx="14" fill="#fffdf7" stroke="${secondary}" stroke-width="2.5"/>
          <text x="300" y="118" text-anchor="middle" font-size="14" font-weight="800" fill="${secondary}">SHED CLIMATE</text>
          <text x="300" y="146" text-anchor="middle" font-size="16" font-weight="900" fill="${pal.ink}">57°F · Zigbee</text>
          <text x="300" y="170" text-anchor="middle" font-size="12" font-weight="700" fill="${pal.muted}">71.5% Humidity</text>
        </g>
        <g class="diag-node" data-step="2">
          <rect x="402" y="84" width="164" height="104" rx="14" fill="#fffdf7" stroke="${pal.ink}" stroke-width="2.5"/>
          <text x="484" y="118" text-anchor="middle" font-size="14" font-weight="800" fill="${pal.muted}">DOOR STATUS</text>
          <text x="484" y="146" text-anchor="middle" font-size="16" font-weight="900" fill="${pal.ink}">Glanceable E-Ink</text>
          <text x="484" y="170" text-anchor="middle" font-size="12" font-weight="700" fill="${secondary}">Battery Display</text>
        </g>
        <circle id="doorPulseDot" cx="120" cy="238" r="8" fill="${accent}"/>
        <text x="300" y="244" text-anchor="middle" font-size="14" font-weight="700" fill="${pal.muted}">BUILT FOR GLANCEABLE EVERYDAY HOUSE USE</text>
      </svg>`;
  }

  if (kind === "ble-ota") {
    return `
      <svg id="artDiagramSvg" viewBox="0 0 600 290" width="100%" height="100%" aria-hidden="true">
        <rect class="wash-blob" x="14" y="16" width="572" height="258" rx="20" fill="${pal.card}" stroke="${pal.ink}" stroke-width="3"/>
        <text x="300" y="54" text-anchor="middle" font-size="16" font-weight="900" letter-spacing="1.5" fill="${pal.ink}">PSRAM BLE-OTA FLASH PIPELINE</text>
        <g class="diag-node" data-step="0">
          <rect x="34" y="84" width="144" height="84" rx="12" fill="#fffdf7" stroke="${secondary}" stroke-width="3"/>
          <text x="106" y="118" text-anchor="middle" font-size="15" font-weight="900" fill="${secondary}">PROXY PSRAM</text>
          <text x="106" y="142" text-anchor="middle" font-size="13" font-weight="700" fill="${pal.ink}">1.43 MB Binary</text>
        </g>
        <g class="diag-node" data-step="1">
          <rect x="228" y="84" width="144" height="84" rx="12" fill="#fffdf7" stroke="${accent}" stroke-width="3"/>
          <text x="300" y="118" text-anchor="middle" font-size="15" font-weight="900" fill="${accent}">NIMBLE GATT</text>
          <text x="300" y="142" text-anchor="middle" font-size="13" font-weight="700" fill="${pal.ink}">MTU 512 · 11.2 KB/s</text>
        </g>
        <g class="diag-node" data-step="2">
          <rect x="422" y="84" width="144" height="84" rx="12" fill="#fffdf7" stroke="${pal.ink}" stroke-width="3"/>
          <text x="494" y="118" text-anchor="middle" font-size="15" font-weight="900" fill="${pal.ink}">APP0 → APP1</text>
          <text x="494" y="142" text-anchor="middle" font-size="13" font-weight="700" fill="${secondary}">Safe Rollback</text>
        </g>
        <rect x="44" y="198" width="512" height="24" rx="12" fill="rgba(21,34,102,0.12)" stroke="${pal.ink}" stroke-width="2"/>
        <rect id="otaProgressBar" x="46" y="200" width="20" height="20" rx="10" fill="${accent}"/>
        <text id="otaProgressText" x="300" y="252" text-anchor="middle" font-size="15" font-weight="800" fill="${pal.ink}">FLASHING OVER BLUETOOTH · 0 RETRIES</text>
      </svg>`;
  }

  if (kind === "rf-signal") {
    return `
      <svg id="artDiagramSvg" viewBox="0 0 600 290" width="100%" height="100%" aria-hidden="true">
        <rect class="wash-blob" x="14" y="16" width="572" height="258" rx="22" fill="${pal.card}" stroke="${pal.ink}" stroke-width="3"/>
        <text x="300" y="54" text-anchor="middle" font-size="16" font-weight="900" letter-spacing="1.5" fill="${pal.ink}">BACKYARD SHED RF TELEMETRY</text>
        <g class="diag-node" data-step="0">
          <rect x="34" y="82" width="164" height="102" rx="14" fill="#fffdf7" stroke="${pal.ink}" stroke-width="2.5"/>
          <text x="116" y="114" text-anchor="middle" font-size="14" font-weight="800" fill="${pal.muted}">SOLAR DONGLE AP</text>
          <text x="116" y="146" text-anchor="middle" font-size="24" font-weight="900" fill="${accent}">-95 dBm</text>
          <text x="116" y="168" text-anchor="middle" font-size="12" font-weight="700" fill="${pal.ink}">Edge of Range</text>
        </g>
        <g class="diag-node" data-step="1">
          <rect x="218" y="82" width="164" height="102" rx="14" fill="#fffdf7" stroke="${pal.ink}" stroke-width="2.5"/>
          <text x="300" y="114" text-anchor="middle" font-size="14" font-weight="800" fill="${pal.muted}">ZIGBEE TH-SHED</text>
          <text x="300" y="146" text-anchor="middle" font-size="24" font-weight="900" fill="${secondary}">LQI 18</text>
          <text x="300" y="168" text-anchor="middle" font-size="12" font-weight="700" fill="${pal.ink}">57.2°F · 71.5% RH</text>
        </g>
        <g class="diag-node" data-step="2">
          <rect x="402" y="82" width="164" height="102" rx="14" fill="#fffdf7" stroke="${pal.ink}" stroke-width="2.5"/>
          <text x="484" y="114" text-anchor="middle" font-size="14" font-weight="800" fill="${pal.muted}">AUTO FAIL-SAFE</text>
          <text x="484" y="146" text-anchor="middle" font-size="24" font-weight="900" fill="${pal.ink}">10 MIN</text>
          <text x="484" y="168" text-anchor="middle" font-size="12" font-weight="700" fill="${pal.ink}">Returns Home Wi-Fi</text>
        </g>
        <path id="rfWavePath" d="M 48 232 Q 95 204, 142 232 T 236 232 T 330 232 T 424 232 T 552 232" fill="none" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>
      </svg>`;
  }

  if (kind === "local-vs-cloud") {
    return `
      <svg id="artDiagramSvg" viewBox="0 0 600 290" width="100%" height="100%" aria-hidden="true">
        <rect class="wash-blob" x="14" y="16" width="572" height="258" rx="22" fill="${pal.card}" stroke="${pal.ink}" stroke-width="3"/>
        <text x="300" y="54" text-anchor="middle" font-size="16" font-weight="900" letter-spacing="1.5" fill="${pal.ink}">CLOUD PORTAL vs. LOCAL HOME BUS</text>
        <g class="diag-node" data-step="0">
          <rect x="34" y="84" width="248" height="162" rx="16" fill="#f3e9d8" stroke="${pal.muted}" stroke-width="2.5" stroke-dasharray="7 5"/>
          <text x="158" y="118" text-anchor="middle" font-size="15" font-weight="900" fill="${pal.muted}">DEFAULT PORTAL</text>
          <text x="158" y="152" text-anchor="middle" font-size="14" font-weight="700" fill="${pal.ink}">Separate App Login</text>
          <text x="158" y="180" text-anchor="middle" font-size="14" font-weight="700" fill="${pal.ink}">Lives Outside Home</text>
          <text x="158" y="214" text-anchor="middle" font-size="16" font-weight="900" fill="${accent}">HARD TO AUTOMATE</text>
        </g>
        <g class="diag-node" data-step="1">
          <rect x="318" y="84" width="248" height="162" rx="16" fill="#fffdf7" stroke="${secondary}" stroke-width="3"/>
          <text x="442" y="118" text-anchor="middle" font-size="15" font-weight="900" fill="${secondary}">OUR HOME BUS</text>
          <text x="442" y="152" text-anchor="middle" font-size="14" font-weight="700" fill="${pal.ink}">2x $8 ESP32 + Zigbee</text>
          <text x="442" y="180" text-anchor="middle" font-size="14" font-weight="700" fill="${pal.ink}">Front-Door E-Paper</text>
          <text x="442" y="214" text-anchor="middle" font-size="18" font-weight="900" fill="${secondary}">ALL LOCAL · OPEN</text>
        </g>
      </svg>`;
  }

  if (kind === "outro") {
    return `
      <svg id="artDiagramSvg" viewBox="0 0 600 250" width="100%" height="100%" aria-hidden="true">
        <rect class="wash-blob" x="14" y="14" width="572" height="222" rx="22" fill="${pal.card}" stroke="${pal.ink}" stroke-width="3"/>
        <text x="300" y="64" text-anchor="middle" font-size="17" font-weight="900" letter-spacing="1.4" fill="${accent}">WHICH STYLE FEELS MOST FUN?</text>
        <text x="300" y="106" text-anchor="middle" font-size="22" font-weight="900" fill="${pal.ink}">WATERCOLOR · RISO · ANIME · PAPERCUT</text>
        <text x="300" y="146" text-anchor="middle" font-size="15" font-weight="700" fill="${pal.muted}">Drop a comment to help pick our full build style!</text>
        <rect x="130" y="170" width="340" height="42" rx="21" fill="${secondary}"/>
        <text x="300" y="197" text-anchor="middle" font-size="15" font-weight="900" fill="#fffdf7">100% OPEN SOURCE · @example</text>
      </svg>`;
  }

  // Default: hook-burst visual badge
  return `
    <svg id="artDiagramSvg" viewBox="0 0 600 180" width="100%" height="100%" aria-hidden="true">
      <rect class="wash-blob" x="30" y="20" width="540" height="140" rx="24" fill="${pal.card}" stroke="${pal.ink}" stroke-width="3"/>
      <path class="draw-path" d="M 60 128 L 150 94 L 240 110 L 340 66 L 440 86 L 540 46" fill="none" stroke="${accent}" stroke-width="5" stroke-linecap="round"/>
      <text x="300" y="74" text-anchor="middle" font-size="15" font-weight="900" letter-spacing="1.6" fill="${pal.muted}">SOLAR SHED SERIES · ART TRIAL</text>
      <text x="300" y="122" text-anchor="middle" font-size="28" font-weight="900" fill="${pal.ink}">${escHtml(visual.metric || "$16 SOLAR RIG")}</text>
    </svg>`;
}

/**
 * Build deterministic 30fps artistic template HTML scenes (zero magic-dust dots, zero CSS keyframes).
 */
function buildArtTemplateHtml(
  visual = {},
  { width = 720, height = 1280, accent = "#ef4444", durationSec = 8, brand = null, hasProxySprite = false, hasScoutSprite = false } = {}
) {
  const styleName = ART_TEMPLATE_STYLES.includes(String(visual.template || ""))
    ? String(visual.template)
    : "art-watercolor";
  const pal = STYLE_PALETTES[styleName];
  const useAccent = safeHex(visual.accent, pal.accent || accent);
  const useSecondary = safeHex(visual.secondaryAccent, pal.secondary);
  const diagramKind = resolveDiagramKind(visual);
  const hasBgImage = Boolean(visual.bgImage || visual.src);
  const isNight = /night/i.test(String(visual.bgImage || visual.src || ""));
  const motionProfile = MOTION_PROFILES[styleName] || "painterly-drift";
  const hasSprites = Boolean(hasProxySprite || hasScoutSprite);
  const trialLabel = escHtml(visual.trialLabel || `TRIAL TEMPLATE · ${styleName.replace(/^art-/, "").toUpperCase()}`);
  const kicker = escHtml(visual.kicker || "");
  const title = escHtml(visual.title || "");
  const subtitle = escHtml(visual.subtitle || "");

  const b = brand && typeof brand === "object" ? brand : {};
  const repoUrl = String(visual.repoUrl || b.repoUrl || "https://github.com/example/pocket-cloud-video-studio").trim();
  const displayRepoUrl = repoUrl.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/+$/, "");
  const handle = b.displayHandle || (b.githubHandle ? `@${b.githubHandle}` : "@example");
  const actorScene = String(visual.actorScene || "").trim();
  const showOutro = diagramKind === "outro" || Boolean(visual.showOutro) || actorScene === "outro-wave";
  const isStopMotion = false;

  const livingStageSvg = buildLivingActorStageSvg(actorScene, pal, useAccent, useSecondary, {
    styleName,
    hasProxySprite,
    hasScoutSprite,
    isNight,
  });
  const diagramSvg = livingStageSvg ? "" : buildDiagramSvg(diagramKind, pal, useAccent, useSecondary, visual);
  const baseW = height > width ? 720 : 1280;
  const baseH = height > width ? 1280 : 720;
  const scale = width / baseW;

  const animeBeamColor = isNight ? "#93c5fd" : "#fde68a";
  const animeEnvSvg =
    styleName === "art-anime"
      ? `<svg class="anime-env" viewBox="0 0 ${baseW} ${baseH}" width="${baseW}" height="${baseH}" aria-hidden="true">
          <defs>
            <linearGradient id="sunBeamGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="${animeBeamColor}" stop-opacity="${isNight ? "0.22" : "0.28"}"/>
              <stop offset="100%" stop-color="${animeBeamColor}" stop-opacity="0"/>
            </linearGradient>
          </defs>
          <polygon id="sunBeam1" points="0,0 260,0 640,${baseH} 290,${baseH}" fill="url(#sunBeamGrad)"/>
          <polygon id="sunBeam2" points="290,0 480,0 ${baseW},${baseH} 560,${baseH}" fill="url(#sunBeamGrad)"/>
          <path class="wind-streak" d="M -80 280 Q 220 240 520 270 T 820 230" fill="none" stroke="rgba(255,250,235,0.38)" stroke-width="2.6" stroke-dasharray="110 240"/>
          <path class="wind-streak" d="M -60 640 Q 240 600 540 630 T 840 590" fill="none" stroke="rgba(255,250,235,0.32)" stroke-width="2.2" stroke-dasharray="90 260"/>
          <g id="leafGroup">
            <path class="leaf-shape" d="M0,0 C12,-10 26,-6 30,4 C20,14 6,12 0,0 Z" fill="${isNight ? "#60a5fa" : "#f59e0b"}" opacity="0.78"/>
            <path class="leaf-shape" d="M0,0 C10,-8 22,-5 26,3 C18,12 5,10 0,0 Z" fill="${isNight ? "#818cf8" : "#84cc16"}" opacity="0.74"/>
            <path class="leaf-shape" d="M0,0 C11,-9 24,-5 28,4 C19,13 6,11 0,0 Z" fill="${isNight ? "#38bdf8" : "#fb923c"}" opacity="0.76"/>
            <path class="leaf-shape" d="M0,0 C9,-7 20,-4 23,3 C16,11 4,9 0,0 Z" fill="${isNight ? "#c4b5fd" : "#fde047"}" opacity="0.72"/>
          </g>
        </svg>`
      : "";

  const risoOverlay =
    styleName === "art-risograph"
      ? `<div class="riso-halftone"></div>
         <div class="crop-mark cm-tl">+</div><div class="crop-mark cm-tr">+</div>
         <div class="crop-mark cm-bl">+</div><div class="crop-mark cm-br">+</div>`
      : "";

  const watercolorGrain =
    styleName === "art-watercolor"
      ? `<svg class="wc-grain" viewBox="0 0 ${baseW} ${baseH}" width="${baseW}" height="${baseH}" aria-hidden="true">
          <filter id="wcPaper"><feTurbulence type="fractalNoise" baseFrequency="0.65" numOctaves="3" stitchTiles="stitch"/></filter>
          <rect width="${baseW}" height="${baseH}" filter="url(#wcPaper)" opacity="0.11"/>
        </svg>`
      : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=${width},height=${height},initial-scale=1" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${width}px; height: ${height}px; overflow: hidden;
    background: ${pal.bg};
    color: ${pal.ink};
    font-family: "Inter", "Segoe UI", system-ui, sans-serif;
  }
  .stage {
    position: relative; width: ${baseW}px; height: ${baseH}px; overflow: hidden;
    transform: scale(${scale.toFixed(6)}); transform-origin: top left;
  }
  .bg-frame {
    position: absolute; inset: 0; overflow: hidden;
    ${styleName === "art-papercut" ? "inset: 28px; border-radius: 26px; box-shadow: 0 18px 42px rgba(24,18,12,0.34), inset 0 0 0 6px #faf3e3;" : ""}
    ${styleName === "art-risograph" ? "inset: 22px; border: 4px solid #152266;" : ""}
    ${styleName === "art-watercolor" ? "inset: 20px; border-radius: 22px;" : ""}
  }
  .bg-img {
    position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
    transform-origin: center center;
    ${styleName === "art-risograph" ? "filter: contrast(1.26) saturate(1.22);" : ""}
    ${styleName === "art-watercolor" ? "filter: saturate(1.12) contrast(1.04);" : ""}
  }
  .bg-coral-ghost {
    position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
    mix-blend-mode: multiply; opacity: 0.28; filter: hue-rotate(310deg) saturate(1.8) contrast(1.3);
    pointer-events: none;
  }
  .bg-wash-scrim {
    position: absolute; inset: 0;
    background: linear-gradient(180deg,
      ${styleName === "art-anime" ? "rgba(22,29,46,0.52) 0%, rgba(22,29,46,0.08) 38%, rgba(22,29,46,0.16) 64%, rgba(22,29,46,0.78) 100%"
        : "rgba(246,239,224,0.74) 0%, rgba(246,239,224,0.14) 36%, rgba(246,239,224,0.22) 64%, rgba(246,239,224,0.88) 100%"});
  }
  .wc-grain, .anime-env { position: absolute; inset: 0; pointer-events: none; }
  .riso-halftone {
    position: absolute; inset: 0; pointer-events: none; opacity: 0.14;
    background-image: radial-gradient(${useSecondary} 1.4px, transparent 1.4px);
    background-size: 9px 9px;
  }
  .crop-mark {
    position: absolute; font-size: 26px; font-weight: 900; color: ${pal.ink}; z-index: 6; pointer-events: none;
  }
  .cm-tl { top: 4px; left: 8px; } .cm-tr { top: 4px; right: 8px; }
  .cm-bl { bottom: 4px; left: 8px; } .cm-br { bottom: 4px; right: 8px; }

  .top-bar {
    position: absolute; top: 54px; left: 42px; right: 42px; z-index: 5;
    display: flex; flex-direction: column; align-items: flex-start; gap: 12px;
  }
  .trial-pill {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 8px 16px; border-radius: ${styleName === "art-risograph" ? "4px" : "999px"};
    background: ${pal.badgeBg}; color: ${pal.badgeText};
    font-size: 15px; font-weight: 900; letter-spacing: 0.12em; text-transform: uppercase;
    ${styleName === "art-anime" || styleName === "art-risograph" ? `border: 2.5px solid ${pal.ink}; box-shadow: 4px 4px 0 ${pal.ink};` : "box-shadow: 0 8px 20px rgba(0,0,0,0.16);"}
  }
  .header-card {
    padding: 18px 22px; border-radius: ${styleName === "art-risograph" ? "6px" : "20px"};
    background: ${pal.card};
    ${styleName === "art-anime" || styleName === "art-risograph"
      ? `border: 3px solid ${pal.ink}; box-shadow: 6px 6px 0 ${pal.ink};`
      : styleName === "art-papercut"
        ? "box-shadow: 0 12px 28px rgba(35,27,21,0.24), inset 0 0 0 2px rgba(255,255,255,0.7);"
        : `border: 2px solid rgba(31,26,21,0.22); box-shadow: 0 12px 26px rgba(31,26,21,0.12);`}
    max-width: 630px;
  }
  .kicker { font-size: 14px; font-weight: 900; letter-spacing: 0.14em; text-transform: uppercase; color: ${useAccent}; margin-bottom: 6px; }
  h1 { font-size: 42px; line-height: 1.08; font-weight: 900; letter-spacing: -0.02em; color: ${pal.ink}; }
  .sub { margin-top: 8px; font-size: 20px; line-height: 1.3; font-weight: 700; color: ${pal.muted}; }

  .diagram-wrap {
    position: absolute; left: 42px; right: 88px; top: 430px; height: 300px; z-index: 4;
    transform-origin: center center;
    filter: drop-shadow(0 16px 28px rgba(0,0,0,0.22));
  }
  .living-stage-wrap {
    position: absolute; left: 26px; right: 26px; top: 360px; height: 545px; z-index: 4;
    pointer-events: none;
  }

  .caption-box {
    position: absolute; left: 42px; right: 98px; bottom: 162px; z-index: 6;
    padding: 18px 22px; border-radius: ${styleName === "art-risograph" ? "6px" : "20px"};
    background: ${pal.card};
    ${styleName === "art-anime" || styleName === "art-risograph"
      ? `border: 3px solid ${pal.ink}; box-shadow: 5px 5px 0 ${pal.ink};`
      : styleName === "art-papercut"
        ? "box-shadow: 0 10px 24px rgba(35,27,21,0.25);"
        : "border: 2px solid rgba(31,26,21,0.2); box-shadow: 0 10px 24px rgba(31,26,21,0.14);"}
    font-size: 27px; line-height: 1.32; font-weight: 800; color: ${pal.ink};
  }
  .cap-word { display: inline-block; margin-right: 7px; opacity: 0.28; transform: translateY(4px); }
  .cap-word.active { opacity: 1; color: ${useAccent}; transform: translateY(0px) scale(1.03); }
  .cap-word.spoken { opacity: 0.94; color: ${pal.ink}; transform: translateY(0px); }

  .outro-strip {
    position: absolute; left: 42px; right: 98px; bottom: 38px; z-index: 7;
    display: flex; align-items: center; gap: 14px; padding: 14px 18px;
    border-radius: 16px; background: ${pal.ink}; color: #fffaf0;
    box-shadow: 0 12px 28px rgba(0,0,0,0.34);
  }
  .outro-url { font-size: 17px; font-weight: 900; color: #fffaf0; }
  .outro-handle { font-size: 13px; font-weight: 800; color: ${useAccent === pal.ink ? "#fbbf24" : useAccent}; text-transform: uppercase; letter-spacing: 0.08em; }
</style>
</head>
<body>
  <div class="stage" id="stageRoot" data-art-style="${styleName}" data-motion-profile="${motionProfile}" data-style-sprites="${hasSprites ? "true" : "false"}">
    <div class="bg-frame" id="bgFrame">
      ${hasBgImage ? `<img id="bgImg" class="bg-img" src="/bg.img" alt="">` : ""}
      ${hasBgImage && styleName === "art-risograph" ? `<img id="bgCoralGhost" class="bg-coral-ghost" src="/bg.img" alt="">` : ""}
      <div class="bg-wash-scrim"></div>
      ${watercolorGrain}
      ${animeEnvSvg}
      ${risoOverlay}
    </div>

    <div class="top-bar" id="topBar">
      <div class="trial-pill">${trialLabel}</div>
      ${(title || kicker || subtitle) ? `<div class="header-card" id="headerCard">
        ${kicker ? `<div class="kicker">${kicker}</div>` : ""}
        ${title ? `<h1>${title}</h1>` : ""}
        ${subtitle ? `<div class="sub">${subtitle}</div>` : ""}
      </div>` : ""}
    </div>

    ${livingStageSvg ? `<div class="living-stage-wrap" id="livingStageWrap">${livingStageSvg}</div>` : ""}
    ${diagramSvg ? `<div class="diagram-wrap" id="diagramWrap">${diagramSvg}</div>` : ""}

    <div class="caption-box" id="captionBox"></div>

    ${showOutro ? `<div class="outro-strip" id="outroStrip">
      <div>
        <div class="outro-handle">OPEN SOURCE · ${escHtml(handle)}</div>
        <div class="outro-url">${escHtml(displayRepoUrl)}</div>
      </div>
    </div>` : ""}
  </div>
<script>
(function () {
  const STYLE = ${JSON.stringify(styleName)};
  const ACTOR_SCENE = ${JSON.stringify(actorScene)};
  const DUR = ${Number(durationSec) || 8};
  let phraseList = [];
  let activePhraseIdx = -1;
  let diagNodes = [];
  let drawPaths = [];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function easeOut(t) { const x = clamp(t, 0, 1); return 1 - Math.pow(1 - x, 3); }
  function easeInOut(t) { const x = clamp(t, 0, 1); return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; }
  function escTxt(s) { return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;"); }
  function lerp(a, b, t) { return a + (b - a) * clamp(t, 0, 1); }

  function poseActor(id, opts) {
    const root = document.getElementById("actor-" + id);
    if (!root) return;
    const x = opts.x || 0;
    const y = opts.y || 0;
    const estAir = opts.air !== undefined ? clamp(opts.air, 0, 1) : clamp((412 - y) / 96, 0, 1);
    const tiltMul = STYLE === "art-papercut" ? 1.18 : STYLE === "art-watercolor" ? 0.84 : 1.0;
    const tilt = (opts.tilt || 0) * tiltMul;
    const sx = (opts.flip ? -1 : 1) * (opts.sx || 1);
    const sy = opts.sy || 1;
    root.setAttribute("transform", "translate(" + x.toFixed(1) + "," + y.toFixed(1) + ") rotate(" + tilt.toFixed(1) + ")");

    const sh = document.getElementById(id + "-shadow");
    if (sh) {
      sh.setAttribute("rx", (46 * (1 - estAir * 0.36)).toFixed(1));
      sh.setAttribute("ry", (11 * (1 - estAir * 0.24)).toFixed(1));
      sh.setAttribute("opacity", (0.54 * (1 - estAir * 0.48)).toFixed(2));
      if (STYLE === "art-papercut") {
        sh.setAttribute("transform", "translate(" + (5 + estAir * 16).toFixed(1) + "," + (6 + estAir * 11).toFixed(1) + ")");
      } else {
        sh.setAttribute("transform", "translate(0," + (estAir * 3.5).toFixed(1) + ")");
      }
    }

    const rGhost = document.getElementById(id + "-riso-ghost");
    if (rGhost) {
      const gx = 4.2 + estAir * 4.5 + Math.sin(estAir * Math.PI) * 2.5;
      const gy = -2.8 - estAir * 3.5;
      rGhost.setAttribute("transform", "translate(" + gx.toFixed(1) + "," + gy.toFixed(1) + ")");
    }

    const sq = document.getElementById(id + "-squash");
    if (sq) sq.setAttribute("transform", "scale(" + sx.toFixed(3) + "," + sy.toFixed(3) + ")");
    const ant = document.getElementById(id + "-antenna");
    if (ant) ant.setAttribute("transform", "rotate(" + (opts.antRot || 0).toFixed(1) + " 0 -58)");
    const armL = document.getElementById(id + "-arm-l");
    if (armL) armL.setAttribute("transform", "translate(-34,-10) rotate(" + (opts.armL || 0).toFixed(1) + ")");
    const armR = document.getElementById(id + "-arm-r");
    if (armR) armR.setAttribute("transform", "translate(34,-10) rotate(" + (opts.armR || 0).toFixed(1) + ")");
    const legL = document.getElementById(id + "-leg-l");
    if (legL) legL.setAttribute("transform", "translate(-14,32) rotate(" + (opts.legL || 0).toFixed(1) + ")");
    const legR = document.getElementById(id + "-leg-r");
    if (legR) legR.setAttribute("transform", "translate(14,32) rotate(" + (opts.legR || 0).toFixed(1) + ")");
    const pupil = document.getElementById(id + "-pupil");
    if (pupil) pupil.setAttribute("transform", "translate(" + (opts.lookX || 0).toFixed(1) + "," + (opts.lookY || 0).toFixed(1) + ")");
    const lid = document.getElementById(id + "-eyelid");
    if (lid) lid.setAttribute("height", String(clamp(opts.blink || 0, 0, 1) * 40));
    const led = document.getElementById(id + "-led");
    if (led) {
      const rLed = 5.5 + clamp(opts.led || 0, 0, 1) * 3.5;
      led.setAttribute("r", rLed.toFixed(1));
      led.setAttribute("opacity", (0.45 + clamp(opts.led || 0, 0, 1) * 0.55).toFixed(2));
    }
  }

  function hopArc(p, p0, p1, x0, x1, yBase, height) {
    if (p < p0) return { x: x0, y: yBase, air: 0, vx: 0 };
    if (p > p1) return { x: x1, y: yBase, air: 0, vx: 0 };
    const u = (p - p0) / Math.max(0.001, p1 - p0);
    const eu = STYLE === "art-anime" ? Math.pow(easeInOut(u), 0.92) : easeInOut(u);
    const rawAir = Math.sin(u * Math.PI);
    const air = STYLE === "art-anime" ? Math.pow(rawAir, 0.76) : STYLE === "art-watercolor" ? Math.pow(rawAir, 1.08) : rawAir;
    return {
      x: lerp(x0, x1, eu),
      y: yBase - air * height,
      air: air,
      vx: x1 - x0,
    };
  }

  function naturalBlink(sec, offset) {
    const cyc = (sec + offset) % 3.1;
    if (cyc < 0.16) return Math.sin((cyc / 0.16) * Math.PI);
    return 0;
  }

  function cueProg(actionKey, fallbackProg) {
    const g = window.__VIDEO_GRAPH__;
    const cues = g && g.cues ? g.cues : null;
    if (cues && typeof cues[actionKey] === "number" && Number.isFinite(cues[actionKey])) {
      return clamp(lerp(fallbackProg, cues[actionKey], 0.65), 0.16, 0.88);
    }
    return fallbackProg;
  }

  function animateActorScene(kind, p, sec, a) {
    if (!kind) return;
    const talkLed = clamp(a * 1.1, 0.15, 1);

    if (kind === "wake-shed") {
      // 0..0.20 sleepy wake-up with anticipation crouch; Scout hops across yard to flip Shed Lantern at word cue
      const flipAt = cueProg("flipLantern", 0.64);
      const wakeT = easeOut(p / 0.2);
      const breath = Math.sin(sec * 2.4) * 0.025;
      const pSquash = p < 0.1 ? { sx: 1.08, sy: 0.9 } : p < 0.2 ? { sx: 0.94, sy: 1.07 } : { sx: 1 + breath, sy: 1 - breath };
      const pWave = p > 0.65 ? Math.sin(sec * 7.5) * 42 - 95 : Math.sin(sec * 2.2) * 8 - 10;
      poseActor("proxy", {
        x: 156,
        y: 412 - (p > 0.65 ? Math.pow(Math.sin(sec * 3.8), 2) * 16 : Math.pow(Math.sin(sec * 1.4), 2) * 5),
        sx: pSquash.sx,
        sy: pSquash.sy,
        tilt: Math.sin(sec * 2.1) * 3,
        antRot: -Math.sin(sec * 3.0) * 10,
        armL: pWave,
        armR: p > 0.65 ? -pWave - 20 : -14,
        legL: p > 0.65 ? Math.sin(sec * 6.2) * 14 : 0,
        legR: p > 0.65 ? -Math.sin(sec * 6.2) * 14 : 0,
        lookX: lerp(2, 6, p / 0.7),
        lookY: p < 0.15 ? 2 : -1,
        blink: p < 0.1 ? 0.95 : naturalBlink(sec, 0.4),
        led: talkLed,
      });

      const h1 = hopArc(p, 0.2, 0.43, 275, 370, 412, 86);
      const h2 = hopArc(p, 0.45, 0.67, 370, 452, 412, 92);
      const curH = p < 0.44 ? h1 : h2;
      const crouch = (p > 0.15 && p < 0.2) || (p > 0.42 && p < 0.45);
      const sxS = crouch ? 1.14 : curH.air > 0.2 ? 0.91 : 1 + breath;
      const syS = crouch ? 0.85 : curH.air > 0.2 ? 1.11 : 1 - breath;
      const reachArm = p > 0.63 && p < 0.78 ? -125 : Math.sin(sec * 6) * 20;
      poseActor("scout", {
        x: curH.x,
        y: curH.y,
        flip: true,
        sx: sxS,
        sy: syS,
        tilt: curH.air * -7,
        antRot: curH.air * -18 + Math.sin(sec * 4) * 6,
        armL: -18 - curH.air * 32,
        armR: reachArm,
        legL: curH.air * 32,
        legR: -curH.air * 26,
        lookX: 4,
        lookY: curH.air > 0 ? -3 : 0,
        blink: p < 0.12 ? 0.92 : naturalBlink(sec, 1.7),
        led: talkLed,
      });

      const lit = easeOut(clamp((p - flipAt) / 0.18, 0, 1));
      const lg = document.getElementById("lantern-glow");
      if (lg) {
        lg.setAttribute("opacity", (0.06 + lit * 0.42).toFixed(2));
        lg.setAttribute("r", (64 + lit * 48).toFixed(1));
      }
      const lb = document.getElementById("lantern-bulb");
      if (lb) lb.setAttribute("fill", lit > 0.4 ? "#fde047" : "#cbd5e1");
      const lsw = document.getElementById("lantern-switch");
      if (lsw) lsw.setAttribute("transform", "translate(-32,12) rotate(" + lerp(35, -35, lit).toFixed(1) + ")");
      const sbar = document.getElementById("solar-bar");
      if (sbar) sbar.setAttribute("width", (18 + lit * 188).toFixed(1));
    } else if (kind === "pass-notes") {
      // Proxy on left reaches toward dome; Scout hops inside & tosses glowing paper notes across in parabolic arcs
      const catch1 = p > 0.56 && p < 0.66;
      const catch2 = p > 0.85 && p < 0.95;
      const bump = p > 0.12 && p < 0.28 ? Math.sin(((p - 0.12) / 0.16) * Math.PI) : 0;
      const pSq = catch1 || catch2 ? { sx: 1.12, sy: 0.88 } : { sx: 1, sy: 1 };
      poseActor("proxy", {
        x: 136 + bump * 24,
        y: 410,
        sx: pSq.sx,
        sy: pSq.sy,
        tilt: bump * 8,
        antRot: -bump * 16 + Math.sin(sec * 3) * 6,
        armL: catch1 || catch2 ? -120 : -20,
        armR: bump > 0 ? -95 : catch1 || catch2 ? -125 : -45,
        legL: bump * 12,
        legR: -bump * 12,
        lookX: 5,
        lookY: p > 0.34 ? -4 : 0,
        blink: naturalBlink(sec, 0.2),
        led: talkLed,
      });

      const throwPulse = Math.max(
        p > 0.32 && p < 0.4 ? Math.sin(((p - 0.32) / 0.08) * Math.PI) : 0,
        p > 0.62 && p < 0.7 ? Math.sin(((p - 0.62) / 0.08) * Math.PI) : 0
      );
      const sHop = Math.abs(Math.sin(sec * 3.1)) * 14;
      poseActor("scout", {
        x: 432,
        y: 410 - sHop,
        flip: true,
        sx: throwPulse > 0 ? 1.1 : 0.98,
        sy: throwPulse > 0 ? 0.9 : 1.03,
        tilt: throwPulse * -10,
        antRot: Math.sin(sec * 5) * 10,
        armL: throwPulse > 0 ? -135 : -25,
        armR: -20 - sHop,
        legL: sHop * 1.4,
        legR: -sHop * 1.4,
        lookX: -5,
        lookY: -2,
        blink: naturalBlink(sec, 1.4),
        led: talkLed,
      });

      const tossAt = cueProg("tossNote", 0.34);
      const nWrap = document.getElementById("actor-bt-note");
      const nCard = document.getElementById("note-card");
      const bRing = document.getElementById("ble-ring");
      const midToss = clamp(tossAt + 0.30, 0.45, 0.72);
      const arcU = p < midToss ? clamp((p - tossAt) / 0.28, 0, 1) : clamp((p - (midToss + 0.01)) / 0.28, 0, 1);
      const activeArc = p >= tossAt && p <= 0.95;
      if (nWrap) {
        const nx = activeArc ? lerp(410, 160, arcU) : 395;
        const ny = activeArc ? 375 - Math.sin(arcU * Math.PI) * 145 : 375;
        nWrap.setAttribute("transform", "translate(" + nx.toFixed(1) + "," + ny.toFixed(1) + ")");
        nWrap.setAttribute("opacity", activeArc ? "1" : "0.18");
      }
      if (nCard) nCard.setAttribute("transform", "rotate(" + (arcU * -360).toFixed(1) + ")");
      if (bRing) {
        const rp = (p * 3) % 1;
        bRing.setAttribute("r", (16 + rp * 44).toFixed(1));
        bRing.setAttribute("opacity", (1 - rp).toFixed(2));
      }
      const dome = document.getElementById("iso-dome");
      if (dome) dome.setAttribute("stroke-dashoffset", (-sec * 42).toFixed(1));
    } else if (kind === "workshop-loop") {
      // Scout hops out to solar gauge, collects Watt Orb, hops home while Fail-Safe clock ticks & Cloud monitor bars fill
      const breath = Math.sin(sec * 2.8) * 0.02;
      poseActor("proxy", {
        x: 204,
        y: 412,
        sx: 1 + breath,
        sy: 1 - breath,
        antRot: Math.sin(sec * 3.5) * 8,
        armL: -45 - Math.sin(sec * 3) * 12,
        armR: p > 0.72 ? -115 : -25,
        lookX: p < 0.55 ? 5 : -3,
        blink: naturalBlink(sec, 0.8),
        led: talkLed,
      });

      const retAt = cueProg("returnHome", 0.52);
      const outHop = hopArc(p, 0.06, Math.min(0.45, retAt - 0.08), 285, 456, 412, 92);
      const backHop = hopArc(p, retAt, Math.min(0.92, retAt + 0.34), 456, 285, 412, 96);
      const cur = p < retAt - 0.05 ? outHop : backHop;
      poseActor("scout", {
        x: cur.x,
        y: cur.y,
        flip: p >= retAt - 0.05,
        sx: cur.air > 0.2 ? 0.92 : 1.02,
        sy: cur.air > 0.2 ? 1.1 : 0.98,
        tilt: cur.air * (cur.vx < 0 ? 7 : -7),
        antRot: -cur.air * 16,
        armL: -25 - cur.air * 25,
        armR: p > 0.38 && p < 0.54 ? -120 : -25,
        legL: cur.air * 30,
        legR: -cur.air * 24,
        lookX: p < 0.45 ? 4 : -4,
        blink: naturalBlink(sec, 2.0),
        led: talkLed,
      });

      const needle = document.getElementById("gauge-needle");
      if (needle) {
        const ang = lerp(-20, 145, easeOut(clamp((p - 0.25) / 0.24, 0, 1)));
        needle.setAttribute("transform", "rotate(" + ang.toFixed(1) + " 0 -8)");
      }
      const clockHand = document.getElementById("clock-hand");
      if (clockHand) clockHand.setAttribute("transform", "rotate(" + (p * 360).toFixed(1) + " -68 0)");

      const orb = document.getElementById("actor-watt-orb");
      if (orb) {
        const ox = p < 0.48 ? 500 : p < 0.86 ? cur.x - 16 : 96;
        const oy = p < 0.48 ? 338 : p < 0.86 ? cur.y - 68 : 352;
        orb.setAttribute("transform", "translate(" + ox.toFixed(1) + "," + oy.toFixed(1) + ")");
      }

      const barFill = easeOut(clamp((p - 0.68) / 0.26, 0, 1));
      const b1 = document.getElementById("bar-1");
      const b2 = document.getElementById("bar-2");
      const b3 = document.getElementById("bar-3");
      if (b1) {
        const h1 = 10 + barFill * 18;
        b1.setAttribute("height", h1.toFixed(1));
        b1.setAttribute("y", (16 - h1).toFixed(1));
      }
      if (b2) {
        const h2 = 12 + barFill * 22;
        b2.setAttribute("height", h2.toFixed(1));
        b2.setAttribute("y", (16 - h2).toFixed(1));
      }
      if (b3) {
        const h3 = 8 + barFill * 26;
        b3.setAttribute("height", h3.toFixed(1));
        b3.setAttribute("y", (16 - h3).toFixed(1));
      }
    } else if (kind === "outro-wave") {
      // C1-smooth sinusoidal bounce + gentle stretch so wave motion has zero discontinuity spikes
      const phA = sec * 2.6;
      const phB = sec * 2.6 + 1.1;
      const bA = Math.pow(Math.sin(phA), 2) * 14;
      const bB = Math.pow(Math.sin(phB), 2) * 14;
      const sqA = Math.cos(phA * 2) * 0.04;
      const sqB = Math.cos(phB * 2) * 0.04;
      const waveA = -112 + Math.sin(sec * 5.2) * 28;
      const waveB = -112 + Math.sin(sec * 5.2 + 0.9) * 28;
      poseActor("proxy", {
        x: 176,
        y: 416 - bA,
        sx: 1 + sqA,
        sy: 1 - sqA,
        tilt: Math.sin(sec * 2.2) * 3,
        antRot: Math.sin(sec * 3.8) * 12,
        armL: waveA,
        armR: -22,
        legL: bA * 1.1,
        legR: -bA * 0.9,
        lookX: 3,
        lookY: -2,
        blink: naturalBlink(sec, 0.5),
        led: talkLed,
      });
      poseActor("scout", {
        x: 492,
        y: 416 - bB,
        flip: true,
        sx: 1 + sqB,
        sy: 1 - sqB,
        tilt: -Math.sin(sec * 2.2) * 3,
        antRot: -Math.sin(sec * 3.8) * 12,
        armL: waveB,
        armR: -22,
        legL: bB * 1.1,
        legR: -bB * 0.9,
        lookX: -3,
        lookY: -2,
        blink: naturalBlink(sec, 1.9),
        led: talkLed,
      });
      const signSway = document.getElementById("sign-sway");
      if (signSway) signSway.setAttribute("transform", "rotate(" + (Math.sin(sec * 1.8) * 1.4).toFixed(2) + ")");
    } else if (kind === "papercut-peek") {
      const peekAt = cueProg("peekDeliver", 0.48);
      const breath = Math.sin(sec * 2.5) * 0.025;
      const bP = Math.pow(Math.sin(sec * 2.4), 2) * 12;
      poseActor("proxy", {
        x: 156,
        y: 412 - bP,
        sx: 1 + breath,
        sy: 1 - breath,
        tilt: Math.sin(sec * 2.0) * 3,
        antRot: Math.sin(sec * 3.1) * 10,
        armL: -28 - bP,
        armR: p > peekAt ? -115 : -45 - bP,
        legL: bP * 1.1,
        legR: -bP * 0.9,
        lookX: 4,
        lookY: -2,
        blink: naturalBlink(sec, 0.3),
        led: talkLed,
      });

      const out1 = hopArc(p, 0.14, 0.42, 488, 372, 412, 82);
      const out2 = hopArc(p, peekAt, Math.min(0.86, peekAt + 0.30), 372, 266, 412, 92);
      const cur = p < peekAt - 0.02 ? out1 : out2;
      poseActor("scout", {
        x: cur.x,
        y: cur.y,
        flip: true,
        sx: cur.air > 0.2 ? 0.92 : 1 + breath,
        sy: cur.air > 0.2 ? 1.09 : 1 - breath,
        tilt: cur.air * -8,
        antRot: cur.air * -16 + Math.sin(sec * 3.4) * 6,
        armL: -35 - cur.air * 24,
        armR: p > peekAt ? -110 : -28,
        legL: cur.air * 28,
        legR: -cur.air * 22,
        lookX: -4,
        lookY: cur.air > 0 ? -3 : 0,
        blink: naturalBlink(sec, 1.5),
        led: talkLed,
      });

      const carryU = easeInOut(clamp((p - peekAt) / 0.32, 0, 1));
      const parcel = document.getElementById("actor-solar-parcel");
      if (parcel) {
        const px = lerp(490, 212, carryU);
        const py = 350 - Math.sin(carryU * Math.PI) * 95;
        parcel.setAttribute("transform", "translate(" + px.toFixed(1) + "," + py.toFixed(1) + ")");
      }
      const dGlow = document.getElementById("paper-door-glow");
      if (dGlow) dGlow.setAttribute("opacity", (0.45 + 0.4 * easeOut(clamp(p / 0.35, 0, 1))).toFixed(2));
    } else if (kind === "local-mqtt-home") {
      const bridgeAt = cueProg("bridgeMqtt", 0.52);
      const fill = easeOut(clamp((p - bridgeAt + 0.08) / 0.36, 0, 1));
      const bP = Math.pow(Math.sin(sec * 2.5), 2) * 12;
      poseActor("proxy", {
        x: 212,
        y: 412 - bP * 0.6,
        sx: 1 + fill * 0.03,
        sy: 1 - fill * 0.03,
        tilt: Math.sin(sec * 2.2) * 3,
        antRot: Math.sin(sec * 3.6) * 10,
        armL: -65 - fill * 45,
        armR: -40 - bP,
        legL: bP * 0.8,
        legR: -bP * 0.8,
        lookX: 4,
        lookY: -2,
        blink: naturalBlink(sec, 0.5),
        led: talkLed,
      });
      const hS = hopArc(p, bridgeAt - 0.14, bridgeAt + 0.16, 456, 396, 412, 74);
      const bS = Math.pow(Math.sin(sec * 2.8), 2) * 10;
      poseActor("scout", {
        x: hS.x,
        y: hS.y - (hS.air === 0 ? bS : 0),
        flip: true,
        sx: hS.air > 0.2 ? 0.92 : 1,
        sy: hS.air > 0.2 ? 1.09 : 1,
        tilt: hS.air * -8,
        antRot: -hS.air * 16 + Math.sin(sec * 3.5) * 8,
        armL: -115 * (0.4 + fill * 0.6),
        armR: -25,
        legL: hS.air * 24 + bS,
        legR: -hS.air * 20 - bS,
        lookX: -4,
        blink: naturalBlink(sec, 1.8),
        led: talkLed,
      });

      [
        { id: "actor-tile-w", off: -0.18, y0: 326, y1: 318 },
        { id: "actor-tile-t", off: -0.02, y0: 360, y1: 348 },
        { id: "actor-tile-l", off: 0.14, y0: 394, y1: 378 },
      ].forEach((cfg) => {
        const el = document.getElementById(cfg.id);
        if (!el) return;
        const u = easeInOut(clamp((p - (bridgeAt + cfg.off)) / 0.24, 0, 1));
        const tx = lerp(470, 162, u);
        const ty = lerp(cfg.y0, cfg.y1, u) - Math.sin(u * Math.PI) * 72;
        el.setAttribute("transform", "translate(" + tx.toFixed(1) + "," + ty.toFixed(1) + ")");
      });
      [["mqtt-b1", 12, 26], ["mqtt-b2", 14, 30], ["mqtt-b3", 10, 32]].forEach(([bid, h0, hSpan]) => {
        const bar = document.getElementById(bid);
        if (!bar) return;
        const h = h0 + fill * hSpan;
        bar.setAttribute("height", h.toFixed(1));
        bar.setAttribute("y", (14 - h).toFixed(1));
      });
    } else if (kind === "epaper-door") {
      const tapAt = cueProg("refreshEpaper", 0.54);
      const done = easeOut(clamp((p - tapAt) / 0.2, 0, 1));
      const bP = Math.pow(Math.sin(sec * 2.3), 2) * 10;
      poseActor("proxy", {
        x: 248,
        y: 414 - bP * 0.5,
        tilt: Math.sin(sec * 2.0) * 2.5,
        antRot: Math.sin(sec * 3.4) * 9,
        armL: -120 * done - 20 * (1 - done),
        armR: -28 - bP,
        legL: bP * 0.8,
        legR: -bP * 0.8,
        lookX: -3,
        lookY: -4,
        blink: naturalBlink(sec, 0.7),
        led: talkLed,
      });
      const h1 = hopArc(p, 0.14, tapAt, 470, 336, 414, 88);
      poseActor("scout", {
        x: h1.x,
        y: h1.y,
        flip: true,
        sx: h1.air > 0.2 ? 0.92 : 1,
        sy: h1.air > 0.2 ? 1.09 : 1,
        tilt: h1.air * -7,
        antRot: -h1.air * 16 + Math.sin(sec * 3.5) * 6,
        armL: -25,
        armR: p >= tapAt - 0.04 ? -125 : -25 - h1.air * 25,
        legL: h1.air * 26,
        legR: -h1.air * 22,
        lookX: -4,
        blink: naturalBlink(sec, 1.9),
        led: talkLed,
      });
      const scan = document.getElementById("epaper-scan");
      if (scan) scan.setAttribute("width", (14 + done * 126).toFixed(1));
      const vals = document.getElementById("epaper-vals");
      if (vals) vals.textContent = done > 0.45 ? "420W · 48% RH · SAFE" : "SYNCING SHED...";
      const zRing = document.getElementById("zigbee-ring");
      if (zRing) {
        const pulse = Math.pow(Math.sin(p * Math.PI * 3), 2);
        zRing.setAttribute("r", (32 + pulse * 24).toFixed(1));
        zRing.setAttribute("opacity", (0.28 + pulse * 0.52).toFixed(2));
      }
    } else if (kind === "radio-walk") {
      const pingAt = cueProg("sendPing", 0.46);
      const bP = Math.pow(Math.sin(sec * 2.4), 2) * 10;
      poseActor("proxy", {
        x: 174,
        y: 412 - bP * 0.5,
        tilt: Math.sin(sec * 2.1) * 3,
        antRot: Math.sin(sec * 3.8) * 12,
        armL: -30,
        armR: -95 - Math.sin(sec * 3.2) * 16,
        legL: bP * 0.8,
        legR: -bP * 0.8,
        lookX: 5,
        lookY: -2,
        blink: naturalBlink(sec, 0.4),
        led: talkLed,
      });
      const h1 = hopArc(p, 0.14, 0.44, 286, 384, 412, 82);
      const h2 = hopArc(p, 0.48, 0.82, 384, 476, 412, 88);
      const cur = p < 0.46 ? h1 : h2;
      poseActor("scout", {
        x: cur.x,
        y: cur.y,
        flip: false,
        sx: cur.air > 0.2 ? 0.92 : 1,
        sy: cur.air > 0.2 ? 1.09 : 1,
        tilt: cur.air * 6,
        antRot: cur.air * 16 + Math.sin(sec * 4) * 8,
        armL: -25 - cur.air * 24,
        armR: -110 * clamp((p - pingAt + 0.15) / 0.2, 0.25, 1),
        legL: cur.air * 26,
        legR: -cur.air * 22,
        lookX: 4,
        blink: naturalBlink(sec, 1.6),
        led: talkLed,
      });
      const pings = document.getElementById("actor-rf-pings");
      if (pings) pings.setAttribute("transform", "translate(" + cur.x.toFixed(1) + "," + (cur.y - 86).toFixed(1) + ")");
      const r1 = document.getElementById("rf-ring-1");
      const r2 = document.getElementById("rf-ring-2");
      const w1 = Math.pow(Math.sin(p * Math.PI * 3.5), 2);
      const w2 = Math.pow(Math.sin(p * Math.PI * 3.5 + 0.9), 2);
      if (r1) { r1.setAttribute("r", (18 + w1 * 56).toFixed(1)); r1.setAttribute("opacity", (0.2 + w1 * 0.65).toFixed(2)); }
      if (r2) { r2.setAttribute("r", (22 + w2 * 76).toFixed(1)); r2.setAttribute("opacity", (0.15 + w2 * 0.5).toFixed(2)); }
    } else if (kind === "rf-meter-test") {
      const tuneAt = cueProg("tuneSignal", 0.52);
      const lock = easeOut(clamp((p - tuneAt) / 0.25, 0, 1));
      const bP = Math.pow(Math.sin(sec * 2.5), 2) * 10;
      poseActor("proxy", {
        x: 158,
        y: 412 - bP * 0.5,
        tilt: Math.sin(sec * 2.0) * 3,
        antRot: Math.sin(sec * 3.4) * 10,
        armL: -24,
        armR: -70 - lock * 48,
        lookX: 4,
        lookY: -3,
        blink: naturalBlink(sec, 0.6),
        led: talkLed,
      });
      const vault = hopArc(p, tuneAt - 0.16, tuneAt + 0.16, 486, 446, 412, 108);
      poseActor("scout", {
        x: vault.x,
        y: vault.y,
        flip: true,
        sx: p < tuneAt - 0.16 && p > tuneAt - 0.24 ? 1.12 : vault.air > 0.2 ? 0.91 : 1,
        sy: p < tuneAt - 0.16 && p > tuneAt - 0.24 ? 0.88 : vault.air > 0.2 ? 1.1 : 1,
        tilt: vault.air * -8,
        antRot: Math.sin(sec * 4) * 12,
        armL: -115,
        armR: -40 - lock * 65,
        legL: vault.air * 28,
        legR: -vault.air * 24,
        lookX: -4,
        blink: naturalBlink(sec, 1.8),
        led: talkLed,
      });
      const rfn = document.getElementById("rf-needle");
      if (rfn) rfn.setAttribute("transform", "rotate(" + lerp(-42, 48, lock).toFixed(1) + " -104 10)");
      const rfb = document.getElementById("rf-bar");
      if (rfb) rfb.setAttribute("width", (36 + lock * 144).toFixed(1));
    } else if (kind === "windowsill-relay") {
      const lockAt = cueProg("lockRelay", 0.50);
      const locked = easeOut(clamp((p - lockAt) / 0.24, 0, 1));
      const bP = Math.pow(Math.sin(sec * 2.4), 2) * 8;
      poseActor("proxy", {
        x: 156,
        y: 412 - bP,
        air: bP / 40,
        tilt: Math.sin(sec * 2.1) * 3,
        antRot: Math.sin(sec * 3.8) * 11,
        armL: -22,
        armR: -92 - locked * 26,
        legL: bP,
        legR: -bP * 0.8,
        lookX: 5,
        blink: naturalBlink(sec, 0.5),
        led: talkLed,
      });
      const walk = hopArc(p, 0.16, lockAt, 486, 424, 412, 82);
      poseActor("scout", {
        x: walk.x,
        y: walk.y,
        flip: true,
        sx: walk.air > 0.2 ? 0.92 : 1,
        sy: walk.air > 0.2 ? 1.09 : 1,
        tilt: walk.air * -7,
        antRot: Math.sin(sec * 4.2) * 10,
        armL: -95 - locked * 24,
        armR: -28,
        legL: walk.air * 26,
        legR: -walk.air * 22,
        lookX: -5,
        blink: naturalBlink(sec, 1.7),
        led: talkLed,
      });
      const rLine = document.getElementById("relay-line");
      if (rLine) {
        rLine.setAttribute("opacity", (0.28 + locked * 0.55).toFixed(2));
      }
      const rDash = document.getElementById("relay-line-dash");
      if (rDash) {
        rDash.setAttribute("stroke-dashoffset", (-sec * 48).toFixed(1));
        rDash.setAttribute("opacity", (0.35 + locked * 0.65).toFixed(2));
      }
      const rShield = document.getElementById("relay-shield");
      if (rShield) rShield.setAttribute("opacity", (0.35 + locked * 0.65).toFixed(2));
    } else if (kind === "ble-ota-launch") {
      const launchAt = cueProg("launchFirmware", 0.46);
      const u = easeInOut(clamp((p - launchAt) / 0.34, 0, 1));
      const bP = Math.pow(Math.sin(sec * 2.5), 2) * 10;
      poseActor("proxy", {
        x: 192,
        y: 412 - bP * 0.5,
        tilt: u > 0 && u < 1 ? 8 : Math.sin(sec * 2.0) * 3,
        antRot: Math.sin(sec * 3.5) * 10,
        armL: -25,
        armR: u > 0 ? -125 : -45 - bP,
        legL: bP * 0.8,
        legR: -bP * 0.8,
        lookX: 5,
        blink: naturalBlink(sec, 0.4),
        led: talkLed,
      });
      const hS = hopArc(p, launchAt + 0.14, Math.min(0.92, launchAt + 0.44), 430, 476, 412, 74);
      poseActor("scout", {
        x: hS.x,
        y: hS.y,
        flip: true,
        sx: hS.air > 0.2 ? 0.92 : 1,
        sy: hS.air > 0.2 ? 1.09 : 1,
        tilt: hS.air * -6,
        antRot: Math.sin(sec * 3.9) * 11,
        armL: u > 0.5 ? -118 : -32,
        armR: -30,
        legL: hS.air * 24,
        legR: -hS.air * 20,
        lookX: -5,
        blink: naturalBlink(sec, 1.5),
        led: talkLed,
      });
      const cap = document.getElementById("actor-fw-capsule");
      if (cap) {
        const cx = lerp(230, 466, u);
        const cy = 360 - Math.sin(u * Math.PI) * 142;
        cap.setAttribute("transform", "translate(" + cx.toFixed(1) + "," + cy.toFixed(1) + ") rotate(" + (u * 360).toFixed(1) + ")");
      }
      const otaLed = document.getElementById("ota-lock-led");
      if (otaLed) otaLed.setAttribute("fill", u > 0.85 ? (STYLE === "art-risograph" ? "#152266" : "#22c55e") : (STYLE === "art-risograph" ? "#ff4848" : "#fbbf24"));
    } else if (kind === "psram-stream") {
      const streamAt = cueProg("streamPackets", 0.52);
      const fill = easeOut(clamp((p - 0.12) / 0.78, 0, 1));
      const bP = Math.pow(Math.sin(sec * 2.6), 2) * 12;
      poseActor("proxy", {
        x: 204,
        y: 412 - bP * 0.6,
        tilt: Math.sin(sec * 2.4) * 4,
        antRot: Math.sin(sec * 4.0) * 12,
        armL: -30,
        armR: -102 - Math.sin(sec * 5.0) * 20,
        legL: bP * 0.9,
        legR: -bP * 0.9,
        lookX: 5,
        blink: naturalBlink(sec, 0.3),
        led: talkLed,
      });
      const bS = Math.pow(Math.sin(sec * 2.6 + 1.0), 2) * 12;
      poseActor("scout", {
        x: 452,
        y: 412 - bS * 0.7,
        flip: true,
        tilt: -Math.sin(sec * 2.4) * 4,
        antRot: -Math.sin(sec * 4.0) * 12,
        armL: -102 - Math.sin(sec * 5.0 + 0.8) * 18,
        armR: -28,
        legL: bS * 0.9,
        legR: -bS * 0.9,
        lookX: -5,
        blink: naturalBlink(sec, 1.4),
        led: talkLed,
      });
      const mtu = document.getElementById("mtu-bar");
      if (mtu) mtu.setAttribute("width", (12 + fill * 76).toFixed(1));
      const pf = document.getElementById("psram-fill");
      if (pf) {
        const ph = 54 - fill * 30;
        pf.setAttribute("height", ph.toFixed(1));
        pf.setAttribute("y", (28 - ph).toFixed(1));
      }
      ["pkt-1", "pkt-2", "pkt-3"].forEach((pid, idx) => {
        const pk = document.getElementById(pid);
        if (!pk) return;
        const wave = 0.5 - 0.5 * Math.cos(p * Math.PI * 2 + idx * 2.1);
        const px = lerp(-86, 86, wave);
        const py = -12 - Math.sin(wave * Math.PI) * 52;
        pk.setAttribute("x", px.toFixed(1));
        pk.setAttribute("y", py.toFixed(1));
        pk.setAttribute("opacity", (0.25 + 0.75 * Math.sin(wave * Math.PI)).toFixed(2));
      });
    } else if (kind === "ab-rollback-boot") {
      const flipAt = cueProg("flipPartition", 0.54);
      const flipped = easeInOut(clamp((p - flipAt) / 0.22, 0, 1));
      const bP = Math.pow(Math.sin(sec * 2.5), 2) * 12;
      poseActor("proxy", {
        x: 168,
        y: 412 - bP * 0.7,
        tilt: Math.sin(sec * 2.2) * 3,
        antRot: Math.sin(sec * 3.8) * 10,
        armL: -105 - Math.sin(sec * 4.5) * 20,
        armR: -26,
        legL: bP,
        legR: -bP * 0.8,
        lookX: 4,
        blink: naturalBlink(sec, 0.6),
        led: talkLed,
      });
      const h1 = hopArc(p, 0.16, flipAt, 296, 466, 412, 92);
      poseActor("scout", {
        x: h1.x,
        y: h1.y,
        flip: false,
        sx: h1.air > 0.2 ? 0.91 : 1,
        sy: h1.air > 0.2 ? 1.1 : 1,
        tilt: h1.air * 7,
        antRot: h1.air * 14 + Math.sin(sec * 3.6) * 8,
        armL: -25,
        armR: p >= flipAt - 0.04 ? -125 : -30 - h1.air * 25,
        legL: h1.air * 28,
        legR: -h1.air * 24,
        lookX: 4,
        blink: naturalBlink(sec, 1.9),
        led: talkLed,
      });
      const lev = document.getElementById("ab-lever");
      if (lev) lev.setAttribute("transform", "translate(0,14) rotate(" + lerp(-32, 34, flipped).toFixed(1) + ")");
      const bar = document.getElementById("ab-bar");
      if (bar) bar.setAttribute("width", (36 + easeOut(p) * 282).toFixed(1));
      const pill = document.getElementById("ab-safe-pill");
      if (pill) pill.setAttribute("fill", flipped > 0.5 ? (STYLE === "art-risograph" ? "#152266" : "#86efac") : (STYLE === "art-risograph" ? "#f4efe4" : "#cbd5e1"));
      const safeTxt = document.getElementById("ab-safe-text");
      if (safeTxt) safeTxt.setAttribute("fill", flipped > 0.5 && STYLE === "art-risograph" ? "#f4efe4" : "#152266");
    }
  }

  function buildPhrases(rawItems) {
    const items = Array.isArray(rawItems) ? rawItems : [];
    const out = [];
    for (let i = 0; i < items.length; i++) {
      const seg = items[i] || {};
      const st = Number(seg.start || 0);
      const en = Math.max(st + 0.12, Number(seg.end || st + 0.5));
      const rawTxt = String(seg.text || seg.word || "").trim();
      if (!rawTxt) continue;
      const tokens = rawTxt.split(/\\s+/).filter(Boolean);
      const totalChars = tokens.reduce((acc, t) => acc + Math.max(1, t.length), 0) || 1;
      let cur = st;
      const words = tokens.map((tok) => {
        const span = ((Math.max(1, tok.length) / totalChars) * (en - st));
        const w = { text: tok, start: cur, end: cur + span };
        cur += span;
        return w;
      });
      out.push({ start: st, end: en, words });
    }
    return out;
  }

  window.__init = async function () {
    const imgs = Array.from(document.querySelectorAll("img, image"));
    await Promise.all(
      imgs.map((im) => {
        if (typeof im.decode === "function") return im.decode().catch(() => {});
        return new Promise((resolve) => {
          const timer = setTimeout(resolve, 600);
          im.addEventListener("load", () => { clearTimeout(timer); resolve(); }, { once: true });
          im.addEventListener("error", () => { clearTimeout(timer); resolve(); }, { once: true });
        });
      })
    );

    phraseList = buildPhrases(window.__WORDS__);
    const capBox = document.getElementById("captionBox");
    if (capBox) {
      capBox.style.display = "none";
    }

    diagNodes = Array.from(document.querySelectorAll(".diag-node"));
    drawPaths = Array.from(document.querySelectorAll(".draw-path")).map((el) => {
      const len = typeof el.getTotalLength === "function" ? el.getTotalLength() : 200;
      el.style.strokeDasharray = String(len);
      el.style.strokeDashoffset = String(len);
      return { el, len };
    });
  };

  window.__seek = function (sec, rawProg, amp) {
    const dur = Math.max(0.5, Number(window.__DURATION__) || DUR);
    const p = clamp(rawProg, 0, 1);
    const ep = easeInOut(p);
    const a = Number(amp) || 0.25;

    const bgImg = document.getElementById("bgImg");
    const bgFrame = document.getElementById("bgFrame");
    if (bgImg) {
      // Smooth eased camera drift only — never couple background zoom/pan to raw syllable envelope
      const zoom = 1.01 + ep * 0.03;
      const panY = (ep - 0.5) * -10;
      bgImg.style.transform = "scale(" + zoom.toFixed(4) + ") translateY(" + panY.toFixed(1) + "px)";
    }

    if (STYLE === "art-watercolor" && bgFrame) {
      const rad = 42 + easeOut(clamp(p / 0.28, 0, 1)) * 120;
      bgFrame.style.clipPath = "ellipse(" + rad.toFixed(1) + "% " + rad.toFixed(1) + "% at 50% 48%)";
    } else if (STYLE === "art-risograph") {
      const ghost = document.getElementById("bgCoralGhost");
      if (ghost) {
        const reg = 1 - easeOut(clamp(p / 0.24, 0, 1));
        const dx = reg * 14;
        const dy = reg * -10;
        ghost.style.transform = "translate(" + dx.toFixed(1) + "px," + dy.toFixed(1) + "px) scale(" + (1.01 + ep * 0.03).toFixed(4) + ")";
      }
    } else if (STYLE === "art-papercut" && bgFrame) {
      const rot = (1 - easeOut(clamp(p / 0.22, 0, 1))) * -1.8;
      bgFrame.style.transform = "rotate(" + rot.toFixed(2) + "deg) scale(" + (0.98 + easeOut(clamp(p / 0.22, 0, 1)) * 0.02).toFixed(3) + ")";
    } else if (STYLE === "art-anime") {
      const b1 = document.getElementById("sunBeam1");
      const b2 = document.getElementById("sunBeam2");
      if (b1) b1.setAttribute("transform", "translate(" + ((ep - 0.5) * 30).toFixed(1) + ",0)");
      if (b2) b2.setAttribute("transform", "translate(" + ((ep - 0.5) * -22).toFixed(1) + ",0)");
      Array.from(document.querySelectorAll(".wind-streak")).forEach((wEl, idx) => {
        wEl.style.strokeDashoffset = String(-ep * (340 + idx * 110));
      });
      Array.from(document.querySelectorAll(".leaf-shape")).forEach((lf, idx) => {
        const lp = (p + idx * 0.23) % 1;
        const lx = -40 + lp * 820;
        const ly = 210 + idx * 170 + Math.sin(lp * Math.PI * 3 + idx) * 38;
        const lrot = lp * 220 + idx * 40;
        lf.setAttribute("transform", "translate(" + lx.toFixed(1) + "," + ly.toFixed(1) + ") rotate(" + lrot.toFixed(1) + ")");
      });
    }

    animateActorScene(ACTOR_SCENE, p, sec, a);

    const headerCard = document.getElementById("headerCard");
    if (headerCard) {
      const hp = easeOut(clamp(p / 0.16, 0, 1));
      headerCard.style.opacity = String(hp.toFixed(3));
      headerCard.style.transform = "translateY(" + ((1 - hp) * 24).toFixed(1) + "px)";
    }

    const diagWrap = document.getElementById("diagramWrap");
    if (diagWrap) {
      const dp = easeOut(clamp((p - 0.06) / 0.22, 0, 1));
      diagWrap.style.opacity = String(dp.toFixed(3));
      diagWrap.style.transform = "translateY(" + ((1 - dp) * 28).toFixed(1) + "px) scale(" + (0.94 + dp * 0.06).toFixed(3) + ")";
    }

    diagNodes.forEach((node, idx) => {
      const start = 0.14 + idx * 0.16;
      const np = easeOut(clamp((p - start) / 0.18, 0, 1));
      node.style.opacity = String(np.toFixed(3));
      node.setAttribute("transform", "translate(0," + ((1 - np) * 16).toFixed(1) + ")");
    });

    drawPaths.forEach((item) => {
      const fp = easeOut(clamp((p - 0.18) / 0.48, 0, 1));
      item.el.style.strokeDashoffset = String((item.len * (1 - fp)).toFixed(1));
    });

    const pulseDot = document.getElementById("blePulseDot");
    if (pulseDot) {
      const t = (p * 2.4) % 1;
      const cx = 166 + t * 308;
      const cy = 142 - Math.sin(t * Math.PI) * 34;
      pulseDot.setAttribute("cx", cx.toFixed(1));
      pulseDot.setAttribute("cy", cy.toFixed(1));
    }

    const telemetryDot = document.getElementById("telemetryPulseDot");
    if (telemetryDot) {
      const t = (p * 2.2) % 1;
      telemetryDot.setAttribute("cx", (120 + t * 360).toFixed(1));
    }

    const doorDot = document.getElementById("doorPulseDot");
    if (doorDot) {
      const t = (p * 2.2) % 1;
      doorDot.setAttribute("cx", (116 + t * 368).toFixed(1));
    }

    const otaBar = document.getElementById("otaProgressBar");
    if (otaBar) {
      const fill = easeOut(clamp((p - 0.2) / 0.68, 0, 1));
      otaBar.setAttribute("width", String((24 + fill * 484).toFixed(1)));
    }

    const rbBar = document.getElementById("rollbackProgressBar");
    if (rbBar) {
      const fill = easeOut(clamp((p - 0.16) / 0.72, 0, 1));
      rbBar.setAttribute("width", String((24 + fill * 484).toFixed(1)));
    }

    const rfWave = document.getElementById("rfWavePath");
    if (rfWave) {
      const shift = Math.sin(p * Math.PI * 6) * (6 + a * 8);
      rfWave.setAttribute("transform", "translate(0," + shift.toFixed(1) + ")");
    }

    const scoutWave = document.getElementById("scoutWavePath");
    if (scoutWave) {
      const shift = Math.sin(p * Math.PI * 5) * (5 + a * 7);
      scoutWave.setAttribute("transform", "translate(0," + shift.toFixed(1) + ")");
    }

    const capBox = document.getElementById("captionBox");
    if (capBox) {
      if (!phraseList.length) {
        capBox.style.display = "none";
      } else {
        let hitIdx = -1;
        for (let i = 0; i < phraseList.length; i++) {
          if (sec >= phraseList[i].start && sec <= phraseList[i].end + 0.35) {
            hitIdx = i;
          }
        }
        if (hitIdx < 0) {
          capBox.style.display = "none";
        } else {
          capBox.style.display = "block";
          if (hitIdx !== activePhraseIdx) {
            activePhraseIdx = hitIdx;
            capBox.innerHTML = phraseList[hitIdx].words
              .map(function (w, wi) {
                return '<span class="cap-word" data-wi="' + wi + '">' + escTxt(w.text) + '</span>';
              })
              .join("");
          }
          const spans = capBox.querySelectorAll(".cap-word");
          const pWords = phraseList[hitIdx].words;
          for (let wi = 0; wi < pWords.length; wi++) {
            const sp = spans[wi];
            if (!sp) continue;
            if (sec >= pWords[wi].start && sec <= pWords[wi].end + 0.08) {
              sp.className = "cap-word active";
            } else if (sec > pWords[wi].end + 0.08) {
              sp.className = "cap-word spoken";
            } else {
              sp.className = "cap-word";
            }
          }
        }
      }
    }
  };
})();
</script>
</body>
</html>`;
}

module.exports = {
  ART_TEMPLATE_STYLES,
  STYLE_PALETTES,
  buildArtTemplateHtml,
};
