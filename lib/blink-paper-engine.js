"use strict";

/**
 * Video Studio ↔ Blink the End Paper-Craft Devlog Stage Builder.
 * Supports 4 deterministic 30fps Playwright capture modes backed by the real
 * /game-assets/* (read-only apps/blink-breaker/public) and /shared-paper/* modules:
 *   - "live-arena"
 *   - "before-after-split"
 *   - "paper-diorama"
 *   - "architecture-board"
 */

const VALID_MODES = new Set([
  "live-arena",
  "before-after-split",
  "paper-diorama",
  "architecture-board",
]);

function escHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeJson(obj) {
  return JSON.stringify(obj || {}).replace(/</g, "\\u003c");
}

function buildBlinkPaperStageHtml(scene, opts) {
  const sc = scene && typeof scene === "object" ? scene : {};
  const o = opts && typeof opts === "object" ? opts : {};
  const mode = VALID_MODES.has(sc.mode) ? sc.mode : "paper-diorama";
  const width = Number(o.width || sc.width || 1280);
  const height = Number(o.height || sc.height || 720);
  const durationSec = Number(o.durationSec || sc.durationSec || 6);
  const title = String(sc.title || "Blink the End — Paper-Craft Upgrade");
  const subtitle = String(sc.subtitle || "shared/paper-motion · 60fps Game + 30fps Devlog");
  const accent = String(sc.accent || "#38bdf8");
  const cfg = {
    mode: mode,
    width: width,
    height: height,
    durationSec: durationSec,
    title: title,
    subtitle: subtitle,
    accent: accent,
    sprites: Array.isArray(sc.sprites) && sc.sprites.length ? sc.sprites : [
      "hero-glass-phantom-anim",
      "hero-bonk-knight-anim",
      "enemy-sniper-anim",
      "enemy-splitter-anim",
      "enemy-shield-drone-anim",
      "boss-subroutine-anim",
    ],
    scenario: sc.scenario || { heroIdx: 0, unlockBlink: true, seed: 4242, enemies: [{ kind: 3, x: 760, y: 420 }, { kind: 5, x: 900, y: 450 }] },
    cues: Array.isArray(sc.cues) ? sc.cues : [
      { t: 0, camX: 640, camY: 420, zoom: 1.0, letterbox: 0.2 },
      { t: durationSec * 0.5, camX: 740, camY: 420, zoom: 1.18, letterbox: 0.45, title: title, sub: subtitle },
      { t: durationSec, camX: 680, camY: 420, zoom: 1.06, letterbox: 0.15 },
    ],
    nodes: Array.isArray(sc.nodes) ? sc.nodes : [
      { label: "shared/paper-motion", sub: "motion-math · paper-sprite · director", color: "#38bdf8" },
      { label: "Blink the End v3.0.12", sub: "60fps Web · Cluster · Retroid", color: "#f97316" },
      { label: "Video Studio Devlog", sub: "30fps Playwright Capture ($0)", color: "#34d399" },
    ],
  };

  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8" />',
    `<title>${escHtml(title)}</title>`,
    "<style>",
    "*{box-sizing:border-box;margin:0;padding:0}",
    `html,body{width:${width}px;height:${height}px;overflow:hidden;background:#080c16;color:#f8fafc;font-family:ui-sans-serif,system-ui,sans-serif}`,
    `canvas{display:block;width:${width}px;height:${height}px}`,
    "</style></head><body>",
    `<canvas id="stage" width="${width}" height="${height}"></canvas>`,
    '<script src="/shared-paper/motion-math.js"></script>',
    '<script src="/shared-paper/paper-sprite.js"></script>',
    '<script src="/shared-paper/director.js"></script>',
    '<script src="/game-assets/game-content.js"></script>',
    '<script src="/game-assets/game-engine.js"></script>',
    "<script>",
    `(function(){`,
    `const CFG = ${safeJson(cfg)};`,
    `const cv = document.getElementById("stage");`,
    `const ctx = cv.getContext("2d");`,
    `const W = CFG.width, H = CFG.height;`,
    `const pm = window.PaperMotionMath;`,
    `const ps = window.PaperSprite.createPaperSpriteRenderer({ maxCache: 64, rimPx: 4, rimColor: "#f8f4e8" });`,
    `const dir = window.PaperDirector.createPaperDirector({ enabled: true });`,
    `const imgs = {};`,
    `function loadImg(key){ return new Promise((res)=>{ const im = new Image(); im.onload=()=>{ imgs[key]=im; res(im); }; im.onerror=()=>res(null); im.src="/game-assets/assets/"+key+".png"; }); }`,
    `let ready = false;`,
    `const sfxLog = [];`,
    `let engine = null;`,
    `if (CFG.mode === "live-arena" && window.ArenaForgeContent && window.ArenaForgeEngine) {`,
    `  engine = window.ArenaForgeEngine.createEngine({ content: window.ArenaForgeContent, paperMath: pm, paperDirector: window.PaperDirector, skipCutscenes: true });`,
    `  engine.loadScenario(CFG.scenario);`,
    `}`,
    `Promise.all(CFG.sprites.map(loadImg)).then(()=>{ ready = true; drawAt(0); });`,
    `function drawBackdrop(t){`,
    `  const g = ctx.createLinearGradient(0,0,0,H);`,
    `  g.addColorStop(0,"#0b1120"); g.addColorStop(0.55,"#172036"); g.addColorStop(1,"#090d16");`,
    `  ctx.fillStyle = g; ctx.fillRect(0,0,W,H);`,
    `  ctx.strokeStyle = "rgba(56,189,248,0.08)"; ctx.lineWidth = 1;`,
    `  for (let x = ((t*24)%64); x < W; x += 64) { ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,H); ctx.stroke(); }`,
    `  for (let y = 0; y < H; y += 64) { ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(W,y); ctx.stroke(); }`,
    `}`,
    `function drawHeader(label, sub){`,
    `  ctx.save();`,
    `  ctx.fillStyle = "rgba(8,13,28,0.84)"; ctx.fillRect(36,28,Math.min(W-72,620),78);`,
    `  ctx.fillStyle = CFG.accent; ctx.fillRect(36,28,6,78);`,
    `  ctx.fillStyle = "#f8fafc"; ctx.font = "900 30px ui-sans-serif,system-ui,sans-serif"; ctx.fillText(label, 58, 66);`,
    `  ctx.fillStyle = "#94a3b8"; ctx.font = "700 16px ui-sans-serif,system-ui,sans-serif"; ctx.fillText(sub, 58, 92);`,
    `  ctx.restore();`,
    `}`,
    `function drawStripFrame(key, fi, x, y, h, opts){`,
    `  const im = imgs[key]; if (!im) return;`,
    `  const cw = Math.floor(im.naturalWidth / 4), ih = im.naturalHeight;`,
    `  const dw = cw * (h / Math.max(1, ih));`,
    `  ps.drawContactShadow(ctx, x, y + 6, dw * 0.36, 12, opts.alt || 0, 0.48);`,
    `  ctx.save(); ctx.translate(x, y); ctx.rotate(opts.rot || 0); ctx.scale(opts.sx || 1, opts.sy || 1);`,
    `  ps.drawPaperActor(ctx, im, fi * cw, 0, cw, ih, { x:0, y:0, w:dw, h:h, anchorX:0.5, anchorY:0.95, paperRim: opts.rim !== false, rimPx: 4, rimColor: "#f8f4e8", cacheKey: key+"#"+fi });`,
    `  ctx.restore();`,
    `}`,
    `function drawAt(t){`,
    `  drawBackdrop(t);`,
    `  if (CFG.mode === "architecture-board") {`,
    `    drawHeader(CFG.title, CFG.subtitle);`,
    `    const n = CFG.nodes.length, gap = 46, cw = Math.floor((W - 160 - gap * (n - 1)) / Math.max(1, n)), ch = 220, y0 = Math.round(H * 0.40);`,
    `    for (let i = 0; i < n; i++) {`,
    `      const nd = CFG.nodes[i], x0 = 80 + i * (cw + gap);`,
    `      const pulse = Math.sin(t * 2.6 + i * 1.4) * 5;`,
    `      ctx.fillStyle = "rgba(15,23,42,0.92)"; ctx.strokeStyle = nd.color; ctx.lineWidth = 3;`,
    `      ctx.fillRect(x0, y0 + pulse, cw, ch); ctx.strokeRect(x0, y0 + pulse, cw, ch);`,
    `      ctx.fillStyle = nd.color; ctx.font = "900 22px ui-sans-serif,system-ui,sans-serif"; ctx.fillText(nd.label, x0 + 20, y0 + pulse + 66);`,
    `      ctx.fillStyle = "#cbd5e1"; ctx.font = "600 15px ui-sans-serif,system-ui,sans-serif"; ctx.fillText(nd.sub, x0 + 20, y0 + pulse + 108);`,
    `      if (i < n - 1) { ctx.strokeStyle = "#fde047"; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x0 + cw + 4, y0 + ch * 0.5); ctx.lineTo(x0 + cw + gap - 4, y0 + ch * 0.5); ctx.stroke(); }`,
    `    }`,
    `    return;`,
    `  }`,
    `  if (CFG.mode === "before-after-split") {`,
    `    const wipe = Math.round(W * (0.28 + 0.44 * (0.5 + 0.5 * Math.sin(t * 0.9))));`,
    `    const key = CFG.sprites[0];`,
    `    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, wipe, H); ctx.clip();`,
    `    drawStripFrame(key, 0, W * 0.5, H * 0.78, 320, { rim: false, sx: 1, sy: 1, rot: 0 });`,
    `    drawHeader("BEFORE (v3.0.11)", "Flat sprite · No die-cut rim · Combo hidden after Blink");`,
    `    ctx.restore();`,
    `    ctx.save(); ctx.beginPath(); ctx.rect(wipe, 0, W - wipe, H); ctx.clip();`,
    `    const idle = pm.computeLivingIdle(t, 1, { rate: 3.1, breatheAmp: 0.05, bobAmp: 6, tiltAmp: 0.04 });`,
    `    drawStripFrame(key, Math.floor(t * 6) % 4, W * 0.5, H * 0.78 + idle.bobY, 320, { rim: true, sx: idle.scaleX, sy: idle.scaleY, rot: idle.tiltRad });`,
    `    drawHeader("AFTER (v3.0.12)", "Die-cut cream rim · Living idle · Always-visible 3-tier HUD");`,
    `    ctx.restore();`,
    `    ctx.strokeStyle = "#facc15"; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(wipe, 0); ctx.lineTo(wipe, H); ctx.stroke();`,
    `    return;`,
    `  }`,
    `  if (CFG.mode === "live-arena" && engine) {`,
    `    const res = engine.seekToTime(t, CFG.scenario, (tt) => ({ moveX: Math.sin(tt * 1.4), moveY: 0, slashReq: Math.floor(tt * 2.2) !== Math.floor((tt - 1/60) * 2.2) }), 30);`,
    `    sfxLog.length = 0; for (let i = 0; i < res.sfxLog.length; i++) sfxLog.push(res.sfxLog[i]);`,
    `    const snap = dir.applyScriptedCues(CFG.cues, t);`,
    `    ctx.save(); ctx.translate(W * 0.5, H * 0.5); ctx.scale(snap.zoom || 1, snap.zoom || 1); ctx.translate(-W * 0.5, -H * 0.5);`,
    `    ctx.fillStyle = "#1e293b"; ctx.fillRect(100, H * 0.62, W - 200, 120);`,
    `    const st = res.state;`,
    `    const hi = pm.computeLivingIdle(t, 0, { rate: 3.4, breatheAmp: 0.04, bobAmp: 4, tiltAmp: 0.03 });`,
    `    drawStripFrame(CFG.sprites[0], Math.floor(t * 7) % 4, Math.max(180, Math.min(W - 180, st.px)), H * 0.72 + hi.bobY, 190, { rim: true, sx: hi.scaleX, sy: hi.scaleY, rot: hi.tiltRad });`,
    `    for (let i = 0; i < st.enemies.length; i++) {`,
    `      const en = st.enemies[i];`,
    `      const ei = pm.computeLivingIdle(t, en.uid || i + 1, { rate: 2.8, breatheAmp: 0.045, bobAmp: 5, tiltAmp: 0.03 });`,
    `      const ek = CFG.sprites[(i + 2) % CFG.sprites.length];`,
    `      drawStripFrame(ek, Math.floor(t * 6 + i) % 4, Math.max(220, Math.min(W - 160, en.x)), H * 0.72 + ei.bobY, 170, { rim: true, sx: ei.scaleX, sy: ei.scaleY, rot: ei.tiltRad });`,
    `    }`,
    `    ctx.restore();`,
    `    if ((snap.letterbox || 0) > 0.02) { const lb = Math.round(H * 0.10 * snap.letterbox); ctx.fillStyle = "rgba(4,7,15,0.92)"; ctx.fillRect(0,0,W,lb); ctx.fillRect(0,H-lb,W,lb); }`,
    `    drawHeader(CFG.title, CFG.subtitle);`,
    `    return;`,
    `  }`,
    `  // Default: paper-diorama showcasing upgraded 4-frame sprite strips with die-cut paper rims`,
    `  ctx.fillStyle = "#1e293b"; ctx.fillRect(0, H * 0.76, W, H * 0.24);`,
    `  ctx.strokeStyle = CFG.accent; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, H * 0.76); ctx.lineTo(W, H * 0.76); ctx.stroke();`,
    `  const count = CFG.sprites.length;`,
    `  for (let i = 0; i < count; i++) {`,
    `    const sx = Math.round((W / (count + 1)) * (i + 1));`,
    `    const idle = pm.computeLivingIdle(t, i + 1, { rate: 2.8, breatheAmp: 0.048, bobAmp: 6, tiltAmp: 0.035 });`,
    `    drawStripFrame(CFG.sprites[i], Math.floor(t * 5 + i) % 4, sx, H * 0.76 + idle.bobY, 175, { rim: true, sx: idle.scaleX, sy: idle.scaleY, rot: idle.tiltRad });`,
    `  }`,
    `  drawHeader(CFG.title, CFG.subtitle);`,
    `}`,
    `window.__SET_TIME__ = function(t){ if (!ready) return false; drawAt(Number(t) || 0); return true; };`,
    `window.__GET_SFX__ = function(){ return sfxLog.slice(); };`,
    `})();`,
    "</script></body></html>",
  ].join("\n");
}

module.exports = {
  VALID_MODES: Array.from(VALID_MODES),
  buildBlinkPaperStageHtml: buildBlinkPaperStageHtml,
};
