"use strict";

(function () {
  const { esc } = window.PocketUI || {
    esc: (s) =>
      String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c])),
  };
  const $ = (id) => document.getElementById(id);

  const ms = {
    projectId: "",
    sceneId: "",
    overrides: { version: 1, projectDefaults: {}, scenes: {} },
    inspector: null,
    selectedActorId: "",
    durationSec: 5,
    currentSec: 0,
    playing: false,
    playbackRate: 1,
    rafId: 0,
    lastTs: 0,
    abBypass: false,
    previewOverrideOverride: null,
    dirty: false,
    audioUrl: "",
    audioMuted: false,
    subTab: "animate",
    overlay: { showBounds: true, showBones: false, showSockets: true, showFloor: false, showSafeZones: false },
  };

  function bridge() {
    return window.__VideoStudioBridge || null;
  }

  function showToast(msg) {
    const b = bridge();
    if (b && typeof b.showToast === "function") b.showToast(msg);
  }

  async function api(path, opts) {
    const b = bridge();
    if (!b || typeof b.api !== "function") throw new Error("Video Studio bridge unavailable");
    return b.api(path, opts);
  }

  function getSceneOverrideObj() {
    if (!ms.sceneId) return {};
    if (!ms.overrides.scenes) ms.overrides.scenes = {};
    if (!ms.overrides.scenes[ms.sceneId]) ms.overrides.scenes[ms.sceneId] = {};
    return ms.overrides.scenes[ms.sceneId];
  }

  function setDirty(flag) {
    ms.dirty = Boolean(flag);
    const pill = $("manual-dirty-pill");
    if (!pill) return;
    pill.textContent = ms.dirty ? "Unsaved changes" : "Synced";
    pill.className = ms.dirty ? "pill warn" : "pill ok";
  }

  function postToFrame(msg) {
    const iframe = $("manual-stage-iframe");
    if (!iframe || !iframe.contentWindow) return;
    try {
      iframe.contentWindow.postMessage(msg, window.location.origin);
    } catch {}
  }

  function currentEffectiveSceneOverride() {
    if (ms.abBypass) return null;
    if (ms.previewOverrideOverride) return { version: 1, sceneId: ms.sceneId, ...ms.previewOverrideOverride };
    const sc = ms.overrides && ms.overrides.scenes && ms.sceneId ? ms.overrides.scenes[ms.sceneId] : null;
    if (!sc || typeof sc !== "object") return null;
    return { version: 1, sceneId: ms.sceneId, ...sc };
  }

  function pushOverridesToFrame() {
    const eff = currentEffectiveSceneOverride();
    postToFrame({
      type: "video-studio:apply-overrides",
      overrides: eff,
      sec: ms.currentSec,
    });
    if (window.__ManualMotionRef && typeof window.__ManualMotionRef.onOverridesChanged === "function") {
      window.__ManualMotionRef.onOverridesChanged(eff);
    }
  }

  function pushOverlayToFrame() {
    postToFrame({
      type: "video-studio:set-overlay",
      overlay: {
        ...ms.overlay,
        selectedActorId: ms.selectedActorId,
      },
    });
  }

  function updateTimeReadout() {
    const sc = $("manual-scrubber");
    const ro = $("manual-time-readout");
    if (sc) {
      sc.max = String(ms.durationSec.toFixed(2));
      sc.value = String(Math.min(ms.durationSec, Math.max(0, ms.currentSec)).toFixed(3));
    }
    if (ro) {
      ro.textContent = `${ms.currentSec.toFixed(2)}s / ${ms.durationSec.toFixed(2)}s`;
    }
    if (window.__ManualMotionRef && typeof window.__ManualMotionRef.onTimeUpdate === "function") {
      window.__ManualMotionRef.onTimeUpdate(ms.currentSec, ms.durationSec, ms.playing);
    }
  }

  function pause() {
    ms.playing = false;
    if (ms.rafId) {
      cancelAnimationFrame(ms.rafId);
      ms.rafId = 0;
    }
    const btn = $("manual-play-btn");
    if (btn) btn.textContent = "Play";
    const audioEl = $("manual-scene-audio");
    if (audioEl && !audioEl.paused) {
      try { audioEl.pause(); } catch {}
    }
  }

  function syncAudioToSec(sec) {
    const audioEl = $("manual-scene-audio");
    if (!audioEl || !ms.audioUrl) return;
    if (Math.abs((audioEl.currentTime || 0) - sec) > 0.15) {
      try { audioEl.currentTime = Math.max(0, Math.min(ms.durationSec, sec)); } catch {}
    }
  }

  function renderTimelineChips() {
    const wrap = $("manual-timeline-chips");
    if (!wrap) return;
    const sc = (ms.overrides.scenes && ms.sceneId && ms.overrides.scenes[ms.sceneId]) || {};
    const chips = [];
    const hitStops = sc.cadence && Array.isArray(sc.cadence.hitStops) ? sc.cadence.hitStops : [];
    hitStops.forEach((hs, idx) => {
      chips.push(`<span class="manual-cue-chip">⏸ Hit-Stop ${esc(String(hs.atSec))}s (${esc(String(hs.durSec))}s) <button type="button" class="manual-cue-del" data-del-hs="${esc(String(idx))}" aria-label="Remove hit-stop">✕</button></span>`);
    });
    const shots = sc.camera && Array.isArray(sc.camera.shots) ? sc.camera.shots : [];
    shots.forEach((sh, idx) => {
      chips.push(`<span class="manual-cue-chip">🎥 Cut ${esc(String(sh.atSec))}s ×${esc(String(sh.scale || 1))} <button type="button" class="manual-cue-del" data-del-shot="${esc(String(idx))}" aria-label="Remove camera cut">✕</button></span>`);
    });
    const aOv = ms.selectedActorId && sc.actors && sc.actors[ms.selectedActorId] ? sc.actors[ms.selectedActorId] : null;
    const kfs = aOv && Array.isArray(aOv.keyframes) ? aOv.keyframes : [];
    kfs.forEach((kf, idx) => {
      chips.push(`<span class="manual-cue-chip">◆ ${esc(ms.selectedActorId)} ${esc(String(kf.atSec))}s (${esc(kf.x !== undefined ? String(kf.x) : "—")}) <button type="button" class="manual-cue-del" data-del-kf="${esc(String(idx))}" aria-label="Remove keyframe">✕</button></span>`);
    });
    wrap.innerHTML = chips.length
      ? chips.join("")
      : `<span class="muted-label">No timeline cues added yet. Drag an actor or click a button above.</span>`;
  }

  function upsertActorKeyframe(actorId, atSec, patch) {
    if (!actorId) return;
    const sc = getSceneOverrideObj();
    if (!sc.actors) sc.actors = {};
    if (!sc.actors[actorId]) sc.actors[actorId] = {};
    if (!Array.isArray(sc.actors[actorId].keyframes)) sc.actors[actorId].keyframes = [];
    const list = sc.actors[actorId].keyframes;
    const t = Number(Math.max(0, Math.min(600, atSec)).toFixed(2));
    const idx = list.findIndex((k) => Math.abs((Number(k.atSec) || 0) - t) < 0.08);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...patch, atSec: list[idx].atSec };
    } else {
      list.push({ atSec: t, ease: "easeInOut", ...patch });
      list.sort((a, b) => a.atSec - b.atSec);
    }
  }

  function updateViewMenuBadge() {
    const badge = $("manual-view-badge");
    if (!badge) return;
    let count = 0;
    for (const id of ["manual-ov-bounds", "manual-ov-bones", "manual-ov-floor", "manual-ov-safe"]) {
      const el = $(id);
      if (el && el.checked) count += 1;
    }
    const rateEl = $("manual-playback-rate");
    if (rateEl && Number(rateEl.value) !== 1) count += 1;
    const cmpEl = $("manual-compare-mode");
    if (cmpEl && cmpEl.value && cmpEl.value !== "off") count += 1;
    if (ms.abBypass) count += 1;
    badge.textContent = String(count);
    badge.hidden = count === 0;
  }

  function switchSubTab(tab) {
    const valid = tab === "compose" || tab === "tools" ? tab : "animate";
    ms.subTab = valid;
    let activeBtn = null;
    for (const key of ["animate", "compose", "tools"]) {
      const btn = $(`manual-tab-${key}`);
      const pane = $(`manual-pane-${key}`);
      if (btn) {
        btn.classList.toggle("active", key === valid);
        btn.setAttribute("aria-selected", key === valid ? "true" : "false");
        if (key === valid) activeBtn = btn;
      }
      if (pane) {
        pane.hidden = key !== valid;
        if (key === valid && window.PocketUI && window.PocketUI.motion && !window.PocketUI.motion.prefersReducedMotion()) {
          pane.classList.remove("pc-stage-enter");
          void pane.offsetWidth;
          pane.classList.add("pc-stage-enter");
        }
      }
    }
    const track = $("manual-subtabs");
    const glider = track ? track.querySelector(":scope > .pc-glider") : null;
    if (track && activeBtn && glider && window.PocketUI && window.PocketUI.motion) {
      requestAnimationFrame(() => window.PocketUI.motion.glideIndicator(track, activeBtn, glider));
    }
    if (valid !== "animate") {
      pause();
      if (window.__ManualComposer && typeof window.__ManualComposer.onActivate === "function") {
        window.__ManualComposer.onActivate(ms.projectId);
      }
    }
  }

  async function loadSceneContext(projectId, sceneId) {
    const audioEl = $("manual-scene-audio");
    const audioPill = $("manual-audio-pill");
    ms.audioUrl = "";
    if (audioEl) {
      audioEl.removeAttribute("src");
      try { audioEl.load(); } catch {}
    }
    if (!projectId || !sceneId) {
      if (audioPill) audioPill.textContent = "Audio: —";
      return;
    }
    try {
      const ctx = await api(`/api/projects/${encodeURIComponent(projectId)}/manual/scene-context/${encodeURIComponent(sceneId)}`);
      if (ctx && ctx.audioUrl) {
        ms.audioUrl = ctx.audioUrl;
        if (audioEl) {
          audioEl.src = ctx.audioUrl;
          audioEl.muted = ms.audioMuted;
        }
        if (audioPill) audioPill.textContent = "Audio: Synced WAV";
      } else if (audioPill) {
        audioPill.textContent = "Audio: None";
      }
    } catch {
      if (audioPill) audioPill.textContent = "Audio: —";
    }
  }

  function togglePlay() {
    if (ms.playing) {
      pause();
      return;
    }
    ms.playing = true;
    ms.lastTs = performance.now();
    const btn = $("manual-play-btn");
    if (btn) btn.textContent = "Pause";
    const audioEl = $("manual-scene-audio");
    if (audioEl && ms.audioUrl) {
      audioEl.muted = ms.audioMuted;
      audioEl.playbackRate = ms.playbackRate || 1;
      syncAudioToSec(ms.currentSec);
      audioEl.play().catch(() => {});
    }
    const step = (now) => {
      if (!ms.playing) return;
      const dt = Math.min(0.1, Math.max(0, (now - ms.lastTs) / 1000));
      ms.lastTs = now;
      ms.currentSec += dt * (ms.playbackRate || 1);
      if (ms.currentSec >= ms.durationSec) {
        ms.currentSec = 0;
        if (audioEl && ms.audioUrl) {
          try { audioEl.currentTime = 0; } catch {}
        }
      }
      updateTimeReadout();
      postToFrame({ type: "video-studio:seek", sec: ms.currentSec });
      ms.rafId = requestAnimationFrame(step);
    };
    ms.rafId = requestAnimationFrame(step);
  }

  function renderSceneSelect(project) {
    const sel = $("manual-scene-select");
    if (!sel) return;
    const scenes = project && project.storyboard && Array.isArray(project.storyboard.scenes) ? project.storyboard.scenes : [];
    if (!scenes.length) {
      sel.innerHTML = `<option value="">No scenes</option>`;
      return;
    }
    sel.innerHTML = scenes
      .map((s, idx) => {
        const selected = s.id === ms.sceneId ? " selected" : "";
        return `<option value="${esc(s.id)}"${selected}>#${idx + 1} ${esc(s.id)}</option>`;
      })
      .join("");
  }

  function renderTelemetry() {
    const ins = ms.inspector;
    const shotPill = $("manual-shot-pill");
    const cadPill = $("manual-cadence-pill");
    const countPill = $("manual-actors-count-pill");
    const selPill = $("manual-selected-actor-pill");
    const actorIds = ins && ins.actors ? Object.keys(ins.actors) : [];
    if (shotPill) {
      shotPill.textContent = ins && ins.camera && ins.camera.activeShotId ? `Shot: ${ins.camera.activeShotId}` : "Shot: —";
    }
    if (cadPill) {
      const ovFps = ms.overrides.scenes && ms.overrides.scenes[ms.sceneId] && ms.overrides.scenes[ms.sceneId].cadence && ms.overrides.scenes[ms.sceneId].cadence.fps;
      const baseFps = ins && ins.cadence ? ins.cadence.fps : null;
      cadPill.textContent = ovFps || baseFps ? `Cadence: ${ovFps || baseFps} fps` : "Cadence: —";
    }
    if (countPill) countPill.textContent = `Actors: ${actorIds.length}`;
    if (selPill) selPill.textContent = ms.selectedActorId ? `Selected: ${ms.selectedActorId}` : "Selected: None";
  }

  function renderActorsList() {
    const wrap = $("manual-actors-list");
    if (!wrap) return;
    const actors = ms.inspector && ms.inspector.actors ? ms.inspector.actors : {};
    const ids = Object.keys(actors);
    if (!ids.length) {
      wrap.innerHTML = `<span class="muted-label">No StageKit actors registered in this scene yet.</span>`;
      return;
    }
    if (!ms.selectedActorId || !actors[ms.selectedActorId]) {
      ms.selectedActorId = ids[0];
    }
    wrap.innerHTML = ids
      .map((aid) => {
        const cls = aid === ms.selectedActorId ? "manual-actor-chip active" : "manual-actor-chip";
        return `<button type="button" class="${cls}" data-manual-actor="${esc(aid)}">${esc(aid)}</button>`;
      })
      .join("");
  }

  function setInputVal(id, val) {
    const el = $(id);
    if (!el) return;
    el.value = val !== undefined && val !== null ? String(val) : "";
  }

  function syncSceneInputs() {
    const sc = (ms.overrides.scenes && ms.sceneId && ms.overrides.scenes[ms.sceneId]) || {};
    const cad = sc.cadence || {};
    const cr = sc.craft || {};
    const bl = sc.blending || {};
    setInputVal("manual-scene-fps", cad.fps);
    setInputVal("manual-scene-boil", cr.boilStrength);
    setInputVal("manual-scene-rim", cr.paperRimStrength);
    setInputVal("manual-scene-sat", bl.satMult);
    setInputVal("manual-scene-haze", bl.hazeAmount);
    setInputVal("manual-scene-lift", bl.liftBlacks);
  }

  function syncActorInputs() {
    const titleEl = $("manual-actor-title");
    const famEl = $("manual-actor-family");
    const bonesWrap = $("manual-bone-sliders");
    const actorInfo = ms.inspector && ms.inspector.actors && ms.selectedActorId ? ms.inspector.actors[ms.selectedActorId] : null;
    if (!ms.selectedActorId) {
      if (titleEl) titleEl.textContent = "Actor Controls";
      if (famEl) famEl.textContent = "—";
      if (bonesWrap) bonesWrap.innerHTML = `<span class="muted-label">Click a character on the canvas.</span>`;
      return;
    }
    if (titleEl) titleEl.textContent = `Actor: ${ms.selectedActorId}`;
    if (famEl) famEl.textContent = actorInfo && actorInfo.family ? actorInfo.family : "actor";

    const sc = (ms.overrides.scenes && ms.sceneId && ms.overrides.scenes[ms.sceneId]) || {};
    const aOv = (sc.actors && sc.actors[ms.selectedActorId]) || {};
    const tm = aOv.timing || {};
    const ph = aOv.physics || {};
    const gt = aOv.gait || {};
    const lf = aOv.life || {};
    const ex = aOv.expression || {};
    const firstClip = Array.isArray(ex.clips) && ex.clips.length ? ex.clips[0].state : "";

    setInputVal("manual-actor-timescale", tm.timeScale);
    setInputVal("manual-actor-squash", ph.maxSquash);
    setInputVal("manual-actor-scalex", ph.bodyScaleX);
    setInputVal("manual-actor-scaley", ph.bodyScaleY);
    setInputVal("manual-actor-pitch-gain", ph.pitchGain);
    setInputVal("manual-actor-pitch-off", ph.pitchOffsetDeg);
    setInputVal("manual-actor-bob-gain", ph.bobGain);
    setInputVal("manual-actor-stride", gt.stridePx);
    setInputVal("manual-actor-lift", gt.liftPx);
    setInputVal("manual-actor-duty", gt.duty);
    setInputVal("manual-actor-expr", firstClip);

    if (bonesWrap) {
      const bones = actorInfo && Array.isArray(actorInfo.torsoBones) ? actorInfo.torsoBones : [];
      if (!bones.length) {
        bonesWrap.innerHTML = `<span class="muted-label">No torso bones registered.</span>`;
      } else {
        const bo = lf.boneOffsetsDeg || {};
        bonesWrap.innerHTML = bones
          .map((b) => {
            const bid = String(b.id || "");
            const val = Number.isFinite(Number(bo[bid])) ? Number(bo[bid]) : 0;
            const labelId = `manual-bone-${bid.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
            return `<div class="manual-bone-row">
              <label for="${esc(labelId)}">${esc(bid)}</label>
              <input id="${esc(labelId)}" type="range" min="-60" max="60" step="1" value="${esc(String(val))}" data-bone-id="${esc(bid)}" />
              <span class="manual-bone-val">${esc(String(val))}°</span>
            </div>`;
          })
          .join("");
      }
    }
  }

  function ensureActorSection(section) {
    if (!ms.selectedActorId) return null;
    const sc = getSceneOverrideObj();
    if (!sc.actors) sc.actors = {};
    if (!sc.actors[ms.selectedActorId]) sc.actors[ms.selectedActorId] = {};
    if (!sc.actors[ms.selectedActorId][section]) sc.actors[ms.selectedActorId][section] = {};
    return sc.actors[ms.selectedActorId][section];
  }

  function ensureSceneSection(section) {
    const sc = getSceneOverrideObj();
    if (!sc[section]) sc[section] = {};
    return sc[section];
  }

  function numOrDel(obj, key, rawVal) {
    if (rawVal === "" || rawVal === null || rawVal === undefined) {
      delete obj[key];
      return;
    }
    const n = Number(rawVal);
    if (Number.isFinite(n)) obj[key] = n;
  }

  async function loadProjectOverrides(projectId) {
    if (!projectId) {
      ms.overrides = { version: 1, projectDefaults: {}, scenes: {} };
      return;
    }
    const out = await api(`/api/projects/${encodeURIComponent(projectId)}/animation-overrides`);
    ms.overrides = out.overrides || { version: 1, projectDefaults: {}, scenes: {} };
    setDirty(false);
  }

  function mountPreviewFrame(sec = 0) {
    const iframe = $("manual-stage-iframe");
    const empty = $("manual-empty-state");
    const wrap = $("manual-preview-frame-wrap");
    const b = bridge();
    const proj = b && b.getState ? b.getState().currentProject : null;
    if (!iframe || !proj || !ms.sceneId) {
      if (iframe) iframe.removeAttribute("src");
      if (empty) empty.hidden = false;
      return;
    }
    const isPortrait = proj.storyboard && proj.storyboard.format === "9:16";
    if (wrap) wrap.classList.toggle("is-portrait", Boolean(isPortrait));
    if (empty) empty.hidden = true;
    ms.currentSec = Math.max(0, Number(sec) || 0);
    const qs = `?t=${encodeURIComponent(ms.currentSec.toFixed(2))}&v=${Date.now()}`;
    iframe.src = `./stage-preview/${encodeURIComponent(proj.id)}/${encodeURIComponent(ms.sceneId)}/${qs}`;
  }

  async function openScene({ projectId, sceneId, sec = 0 } = {}) {
    pause();
    const b = bridge();
    const st = b ? b.getState() : null;
    const proj = st && st.currentProject;
    const targetPid = projectId || (proj ? proj.id : "");
    if (!targetPid) return;
    if (targetPid !== ms.projectId) {
      ms.projectId = targetPid;
      await loadProjectOverrides(targetPid).catch(() => {});
    }
    const scenes = proj && proj.storyboard && Array.isArray(proj.storyboard.scenes) ? proj.storyboard.scenes : [];
    const resolvedScene = sceneId && scenes.some((s) => s.id === sceneId) ? sceneId : scenes[0] ? scenes[0].id : "";
    ms.sceneId = resolvedScene;
    renderSceneSelect(proj);
    syncSceneInputs();
    syncActorInputs();
    renderTimelineChips();
    mountPreviewFrame(sec);
    loadSceneContext(targetPid, resolvedScene).catch(() => {});
    if (window.__ManualMotionRef && typeof window.__ManualMotionRef.onSceneChanged === "function") {
      window.__ManualMotionRef.onSceneChanged({
        projectId: targetPid,
        sceneId: resolvedScene,
        actorId: ms.selectedActorId,
        durationSec: ms.durationSec,
        inspector: ms.inspector,
      });
    }
  }

  function onProjectChanged(proj) {
    if (!proj) {
      ms.projectId = "";
      ms.sceneId = "";
      ms.inspector = null;
      renderSceneSelect(null);
      mountPreviewFrame(0);
      return;
    }
    if (proj.id !== ms.projectId) {
      ms.projectId = proj.id;
      const scenes = proj.storyboard && Array.isArray(proj.storyboard.scenes) ? proj.storyboard.scenes : [];
      ms.sceneId = scenes[0] ? scenes[0].id : "";
      loadProjectOverrides(proj.id)
        .then(() => {
          renderSceneSelect(proj);
          syncSceneInputs();
          syncActorInputs();
          const ws = $("manual-workspace");
          if (ws && !ws.hidden) mountPreviewFrame(0);
        })
        .catch(() => {});
    } else {
      renderSceneSelect(proj);
    }
  }

  function onActivate(proj) {
    if (!proj) return;
    const scenes = proj.storyboard && Array.isArray(proj.storyboard.scenes) ? proj.storyboard.scenes : [];
    if (!ms.sceneId && scenes.length) ms.sceneId = scenes[0].id;
    openScene({ projectId: proj.id, sceneId: ms.sceneId, sec: ms.currentSec }).catch(() => {});
  }

  function bindEvents() {
    window.addEventListener("message", (ev) => {
      if (ev.origin !== window.location.origin) return;
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "video-studio:preview-ready" || msg.type === "video-studio:state") {
        if (Number.isFinite(Number(msg.durationSec))) ms.durationSec = Math.max(0.5, Number(msg.durationSec));
        if (Number.isFinite(Number(msg.sec)) && !ms.playing) ms.currentSec = Math.max(0, Number(msg.sec));
        if (msg.inspector) ms.inspector = msg.inspector;
        renderActorsList();
        renderTelemetry();
        updateTimeReadout();
        if (msg.type === "video-studio:preview-ready") {
          syncSceneInputs();
          syncActorInputs();
          pushOverlayToFrame();
          if (window.__ManualMotionRef && typeof window.__ManualMotionRef.onSceneChanged === "function") {
            window.__ManualMotionRef.onSceneChanged({
              projectId: ms.projectId,
              sceneId: ms.sceneId,
              actorId: ms.selectedActorId,
              durationSec: ms.durationSec,
              inspector: ms.inspector,
            });
          }
        }
        if (msg.motionSamples && window.__ManualMotionRef && typeof window.__ManualMotionRef.onMotionSamples === "function") {
          window.__ManualMotionRef.onMotionSamples(msg.sec, msg.motionSamples);
        }
      } else if (msg.type === "video-studio:actor-picked" && msg.actorId) {
        ms.selectedActorId = String(msg.actorId);
        renderActorsList();
        renderTelemetry();
        syncActorInputs();
        renderTimelineChips();
        if (window.__ManualMotionRef && typeof window.__ManualMotionRef.onActorChanged === "function") {
          window.__ManualMotionRef.onActorChanged(ms.selectedActorId);
        }
      } else if (msg.type === "video-studio:actor-dragged" && msg.actorId) {
        const aid = String(msg.actorId);
        ms.selectedActorId = aid;
        upsertActorKeyframe(aid, ms.currentSec, {
          x: Number(msg.xNorm),
          z: Number(msg.zNorm),
        });
        setDirty(true);
        pushOverridesToFrame();
        renderTimelineChips();
      } else if (msg.type === "video-studio:bone-dragged" && msg.actorId && msg.boneId) {
        const aid = String(msg.actorId);
        ms.selectedActorId = aid;
        const sc = getSceneOverrideObj();
        if (!sc.actors) sc.actors = {};
        if (!sc.actors[aid]) sc.actors[aid] = {};
        if (!sc.actors[aid].life) sc.actors[aid].life = {};
        if (!sc.actors[aid].life.boneOffsetsDeg) sc.actors[aid].life.boneOffsetsDeg = {};
        sc.actors[aid].life.boneOffsetsDeg[msg.boneId] = Number(msg.angleDeg) || 0;
        setDirty(true);
        syncActorInputs();
        pushOverridesToFrame();
      } else if (msg.type === "video-studio:preview-error" && msg.error) {
        showToast(`Preview error: ${msg.error}`);
      }
    });

    for (const key of ["animate", "compose", "tools"]) {
      const btn = $(`manual-tab-${key}`);
      if (btn) btn.addEventListener("click", () => switchSubTab(key));
    }

    if ($("manual-audio-mute-btn")) {
      $("manual-audio-mute-btn").addEventListener("click", () => {
        ms.audioMuted = !ms.audioMuted;
        const audioEl = $("manual-scene-audio");
        if (audioEl) audioEl.muted = ms.audioMuted;
        $("manual-audio-mute-btn").textContent = ms.audioMuted ? "Muted" : "Audio";
      });
    }

    if ($("manual-add-keyframe-btn")) {
      $("manual-add-keyframe-btn").addEventListener("click", () => {
        if (!ms.selectedActorId) {
          showToast("Select an actor first.");
          return;
        }
        const actor = ms.inspector && ms.inspector.actors && ms.inspector.actors[ms.selectedActorId];
        const pl = actor && actor.lastPlacement;
        upsertActorKeyframe(ms.selectedActorId, ms.currentSec, {
          x: pl && Number.isFinite(Number(pl.xNorm)) ? Number(Number(pl.xNorm).toFixed(3)) : 0.5,
          z: pl && Number.isFinite(Number(pl.zNorm)) ? Number(Number(pl.zNorm).toFixed(3)) : 0.65,
        });
        setDirty(true);
        renderTimelineChips();
        pushOverridesToFrame();
      });
    }

    if ($("manual-add-hitstop-btn")) {
      $("manual-add-hitstop-btn").addEventListener("click", () => {
        const cad = ensureSceneSection("cadence");
        if (!Array.isArray(cad.hitStops)) cad.hitStops = [];
        cad.hitStops.push({ atSec: Number(ms.currentSec.toFixed(2)), durSec: 0.14 });
        cad.hitStops.sort((a, b) => a.atSec - b.atSec);
        setDirty(true);
        renderTimelineChips();
        pushOverridesToFrame();
      });
    }

    if ($("manual-add-shot-btn")) {
      $("manual-add-shot-btn").addEventListener("click", () => {
        const cam = ensureSceneSection("camera");
        cam.mode = "merge";
        if (!Array.isArray(cam.shots)) cam.shots = [];
        cam.shots.push({
          id: `cut-${cam.shots.length + 1}`,
          atSec: Number(ms.currentSec.toFixed(2)),
          scale: 1.25,
          x: 0,
          y: 0,
        });
        cam.shots.sort((a, b) => a.atSec - b.atSec);
        setDirty(true);
        renderTimelineChips();
        pushOverridesToFrame();
      });
    }

    if ($("manual-timeline-chips")) {
      $("manual-timeline-chips").addEventListener("click", (e) => {
        const sc = getSceneOverrideObj();
        const hsDel = e.target.closest("[data-del-hs]");
        if (hsDel && sc.cadence && Array.isArray(sc.cadence.hitStops)) {
          sc.cadence.hitStops.splice(Number(hsDel.dataset.delHs), 1);
          setDirty(true);
          renderTimelineChips();
          pushOverridesToFrame();
          return;
        }
        const shotDel = e.target.closest("[data-del-shot]");
        if (shotDel && sc.camera && Array.isArray(sc.camera.shots)) {
          sc.camera.shots.splice(Number(shotDel.dataset.delShot), 1);
          setDirty(true);
          renderTimelineChips();
          pushOverridesToFrame();
          return;
        }
        const kfDel = e.target.closest("[data-del-kf]");
        if (kfDel && ms.selectedActorId && sc.actors && sc.actors[ms.selectedActorId] && Array.isArray(sc.actors[ms.selectedActorId].keyframes)) {
          sc.actors[ms.selectedActorId].keyframes.splice(Number(kfDel.dataset.delKf), 1);
          setDirty(true);
          renderTimelineChips();
          pushOverridesToFrame();
        }
      });
    }

    if ($("manual-render-scene-btn")) {
      $("manual-render-scene-btn").addEventListener("click", async () => {
        if (!ms.projectId || !ms.sceneId) return;
        try {
          if (ms.dirty && $("manual-save-overrides-btn")) {
            await api(
              `/api/projects/${encodeURIComponent(ms.projectId)}/animation-overrides/${encodeURIComponent(ms.sceneId)}`,
              { method: "PUT", body: JSON.stringify({ sceneOverrides: ms.overrides.scenes[ms.sceneId] || {} }) }
            );
            setDirty(false);
          }
          showToast(`Rendering ${ms.sceneId}...`);
          const out = await api(
            `/api/projects/${encodeURIComponent(ms.projectId)}/manual/scenes/${encodeURIComponent(ms.sceneId)}/render`,
            { method: "POST", body: JSON.stringify({}) }
          );
          const wrap = $("manual-scene-video-wrap");
          const vid = $("manual-scene-video");
          if (vid && out.videoUrl) {
            vid.src = `${out.videoUrl}?v=${Date.now()}`;
            if (wrap) wrap.hidden = false;
          }
          showToast(`Rendered ${ms.sceneId}${out.cached ? " (cached)" : ""}`);
        } catch (err) {
          showToast(`Scene render failed: ${err.message}`);
        }
      });
    }

    if ($("manual-close-scene-video-btn")) {
      $("manual-close-scene-video-btn").addEventListener("click", () => {
        const wrap = $("manual-scene-video-wrap");
        if (wrap) wrap.hidden = true;
      });
    }

    const sel = $("manual-scene-select");
    if (sel) {
      sel.addEventListener("change", (e) => {
        if (e.target.value) openScene({ projectId: ms.projectId, sceneId: e.target.value, sec: 0 }).catch(() => {});
      });
    }
    if ($("manual-play-btn")) $("manual-play-btn").addEventListener("click", togglePlay);
    if ($("manual-prev-frame-btn")) {
      $("manual-prev-frame-btn").addEventListener("click", () => {
        pause();
        ms.currentSec = Math.max(0, ms.currentSec - 1 / 30);
        updateTimeReadout();
        postToFrame({ type: "video-studio:seek", sec: ms.currentSec });
      });
    }
    if ($("manual-next-frame-btn")) {
      $("manual-next-frame-btn").addEventListener("click", () => {
        pause();
        ms.currentSec = Math.min(ms.durationSec, ms.currentSec + 1 / 30);
        updateTimeReadout();
        postToFrame({ type: "video-studio:seek", sec: ms.currentSec });
      });
    }
    if ($("manual-scrubber")) {
      $("manual-scrubber").addEventListener("input", (e) => {
        pause();
        ms.currentSec = Math.max(0, Math.min(ms.durationSec, Number(e.target.value) || 0));
        updateTimeReadout();
        syncAudioToSec(ms.currentSec);
        postToFrame({ type: "video-studio:seek", sec: ms.currentSec });
      });
    }

    for (const [id, key] of [
      ["manual-ov-bounds", "showBounds"],
      ["manual-ov-bones", "showBones"],
      ["manual-ov-floor", "showFloor"],
      ["manual-ov-safe", "showSafeZones"],
    ]) {
      const el = $(id);
      if (el) {
        el.addEventListener("change", () => {
          ms.overlay[key] = Boolean(el.checked);
          updateViewMenuBadge();
          pushOverlayToFrame();
        });
      }
    }

    if ($("manual-playback-rate")) {
      $("manual-playback-rate").addEventListener("change", updateViewMenuBadge);
    }
    if ($("manual-compare-mode")) {
      $("manual-compare-mode").addEventListener("change", updateViewMenuBadge);
    }

    if ($("manual-ab-toggle-btn")) {
      $("manual-ab-toggle-btn").addEventListener("click", () => {
        ms.abBypass = !ms.abBypass;
        $("manual-ab-toggle-btn").textContent = ms.abBypass ? "A/B: Baseline (Raw)" : "A/B: Overrides ON";
        updateViewMenuBadge();
        pushOverridesToFrame();
      });
    }
    updateViewMenuBadge();

    if ($("manual-actors-list")) {
      $("manual-actors-list").addEventListener("click", (e) => {
        const chip = e.target.closest("[data-manual-actor]");
        if (!chip) return;
        ms.selectedActorId = chip.dataset.manualActor;
        renderActorsList();
        renderTelemetry();
        syncActorInputs();
        pushOverlayToFrame();
        if (window.__ManualMotionRef && typeof window.__ManualMotionRef.onActorChanged === "function") {
          window.__ManualMotionRef.onActorChanged(ms.selectedActorId);
        }
      });
    }

    const bindNum = (id, handler) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("input", () => {
        handler(el.value);
        setDirty(true);
        pushOverridesToFrame();
        renderTelemetry();
      });
    };

    bindNum("manual-scene-fps", (v) => numOrDel(ensureSceneSection("cadence"), "fps", v));
    bindNum("manual-scene-boil", (v) => numOrDel(ensureSceneSection("craft"), "boilStrength", v));
    bindNum("manual-scene-rim", (v) => numOrDel(ensureSceneSection("craft"), "paperRimStrength", v));
    bindNum("manual-scene-sat", (v) => numOrDel(ensureSceneSection("blending"), "satMult", v));
    bindNum("manual-scene-haze", (v) => numOrDel(ensureSceneSection("blending"), "hazeAmount", v));
    bindNum("manual-scene-lift", (v) => numOrDel(ensureSceneSection("blending"), "liftBlacks", v));

    bindNum("manual-actor-timescale", (v) => {
      const s = ensureActorSection("timing");
      if (s) numOrDel(s, "timeScale", v);
    });
    bindNum("manual-actor-squash", (v) => {
      const s = ensureActorSection("physics");
      if (s) numOrDel(s, "maxSquash", v);
    });
    bindNum("manual-actor-scalex", (v) => {
      const s = ensureActorSection("physics");
      if (s) numOrDel(s, "bodyScaleX", v);
    });
    bindNum("manual-actor-scaley", (v) => {
      const s = ensureActorSection("physics");
      if (s) numOrDel(s, "bodyScaleY", v);
    });
    bindNum("manual-actor-pitch-gain", (v) => {
      const s = ensureActorSection("physics");
      if (s) numOrDel(s, "pitchGain", v);
    });
    bindNum("manual-actor-pitch-off", (v) => {
      const s = ensureActorSection("physics");
      if (s) numOrDel(s, "pitchOffsetDeg", v);
    });
    bindNum("manual-actor-bob-gain", (v) => {
      const s = ensureActorSection("physics");
      if (s) numOrDel(s, "bobGain", v);
    });
    bindNum("manual-actor-stride", (v) => {
      const s = ensureActorSection("gait");
      if (s) numOrDel(s, "stridePx", v);
    });
    bindNum("manual-actor-lift", (v) => {
      const s = ensureActorSection("gait");
      if (s) numOrDel(s, "liftPx", v);
    });
    bindNum("manual-actor-duty", (v) => {
      const s = ensureActorSection("gait");
      if (s) numOrDel(s, "duty", v);
    });

    if ($("manual-actor-expr")) {
      $("manual-actor-expr").addEventListener("change", (e) => {
        const s = ensureActorSection("expression");
        if (!s) return;
        const val = e.target.value;
        if (!val) delete s.clips;
        else s.clips = [{ startSec: 0, endSec: Math.max(60, ms.durationSec), state: val, intensity: 1.0 }];
        setDirty(true);
        pushOverridesToFrame();
      });
    }

    if ($("manual-bone-sliders")) {
      $("manual-bone-sliders").addEventListener("input", (e) => {
        const input = e.target.closest("[data-bone-id]");
        if (!input) return;
        const bid = input.dataset.boneId;
        const life = ensureActorSection("life");
        if (!life) return;
        if (!life.boneOffsetsDeg) life.boneOffsetsDeg = {};
        const v = Number(input.value) || 0;
        if (Math.abs(v) < 0.01) delete life.boneOffsetsDeg[bid];
        else life.boneOffsetsDeg[bid] = v;
        const valSpan = input.parentElement && input.parentElement.querySelector(".manual-bone-val");
        if (valSpan) valSpan.textContent = `${v}°`;
        setDirty(true);
        pushOverridesToFrame();
      });
    }

    if ($("manual-save-overrides-btn")) {
      $("manual-save-overrides-btn").addEventListener("click", async () => {
        if (!ms.projectId || !ms.sceneId) return;
        try {
          const out = await api(
            `/api/projects/${encodeURIComponent(ms.projectId)}/animation-overrides/${encodeURIComponent(ms.sceneId)}`,
            { method: "PUT", body: JSON.stringify({ sceneOverrides: ms.overrides.scenes[ms.sceneId] || {} }) }
          );
          ms.overrides = out.overrides || ms.overrides;
          setDirty(false);
          showToast(`Saved animation overrides for ${ms.sceneId}`);
        } catch (err) {
          showToast(`Save failed: ${err.message}`);
        }
      });
    }

    if ($("manual-reset-scene-btn")) {
      $("manual-reset-scene-btn").addEventListener("click", async () => {
        if (!ms.projectId || !ms.sceneId) return;
        try {
          const out = await api(
            `/api/projects/${encodeURIComponent(ms.projectId)}/animation-overrides/${encodeURIComponent(ms.sceneId)}`,
            { method: "DELETE" }
          );
          ms.overrides = out.overrides || { version: 1, projectDefaults: {}, scenes: {} };
          ms.abBypass = false;
          setDirty(false);
          syncSceneInputs();
          syncActorInputs();
          pushOverridesToFrame();
          showToast(`Reset overrides for ${ms.sceneId}`);
        } catch (err) {
          showToast(`Reset failed: ${err.message}`);
        }
      });
    }

    if ($("manual-render-draft-btn")) {
      $("manual-render-draft-btn").addEventListener("click", async () => {
        const b = bridge();
        if (!b || !ms.projectId) return;
        if (ms.dirty && $("manual-save-overrides-btn")) {
          $("manual-save-overrides-btn").click();
        }
        b.setStudioMode("auto");
        try {
          await b.triggerBuild("draft");
        } catch (err) {
          showToast(`Render failed: ${err.message}`);
        }
      });
    }

    if ($("manual-back-auto-btn")) {
      $("manual-back-auto-btn").addEventListener("click", () => {
        pause();
        const b = bridge();
        if (b) b.setStudioMode("auto");
      });
    }

    window.addEventListener("keydown", (e) => {
      const ws = $("manual-workspace");
      if (!ws || ws.hidden || ms.subTab !== "animate") return;
      const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        pause();
        ms.currentSec = Math.max(0, ms.currentSec - (e.shiftKey ? 0.25 : 1 / 30));
        updateTimeReadout();
        syncAudioToSec(ms.currentSec);
        postToFrame({ type: "video-studio:seek", sec: ms.currentSec });
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        pause();
        ms.currentSec = Math.min(ms.durationSec, ms.currentSec + (e.shiftKey ? 0.25 : 1 / 30));
        updateTimeReadout();
        syncAudioToSec(ms.currentSec);
        postToFrame({ type: "video-studio:seek", sec: ms.currentSec });
      } else if (e.key === "b" || e.key === "B") {
        const bonesEl = $("manual-ov-bones");
        if (bonesEl) {
          bonesEl.checked = !bonesEl.checked;
          ms.overlay.showBones = bonesEl.checked;
          pushOverlayToFrame();
        }
      } else if ((e.key === "k" || e.key === "K") && $("manual-add-keyframe-btn")) {
        $("manual-add-keyframe-btn").click();
      }
    });
  }

  function setPlaybackRate(rate) {
    const n = Number(rate);
    ms.playbackRate = n === 0.25 || n === 0.5 || n === 1 ? n : 1;
    const audioEl = $("manual-scene-audio");
    if (audioEl) {
      try { audioEl.playbackRate = ms.playbackRate; } catch {}
    }
  }

  function seekTo(sec) {
    pause();
    ms.currentSec = Math.max(0, Math.min(ms.durationSec, Number(sec) || 0));
    updateTimeReadout();
    syncAudioToSec(ms.currentSec);
    postToFrame({ type: "video-studio:seek", sec: ms.currentSec });
  }

  function applyProposedOverrides(sceneOverrides, { previewOnly = true, bypass = false } = {}) {
    ms.abBypass = Boolean(bypass);
    ms.previewOverrideOverride = previewOnly && sceneOverrides ? sceneOverrides : null;
    if (!previewOnly && sceneOverrides && ms.sceneId) {
      if (!ms.overrides.scenes) ms.overrides.scenes = {};
      ms.overrides.scenes[ms.sceneId] = sceneOverrides;
      setDirty(true);
      syncSceneInputs();
      syncActorInputs();
      renderTimelineChips();
    }
    pushOverridesToFrame();
  }

  function commitOverrides(allOverrides) {
    ms.abBypass = false;
    ms.previewOverrideOverride = null;
    if (allOverrides && typeof allOverrides === "object") {
      ms.overrides = allOverrides;
    }
    setDirty(false);
    syncSceneInputs();
    syncActorInputs();
    renderTimelineChips();
    pushOverridesToFrame();
  }

  function getState() {
    return {
      projectId: ms.projectId,
      sceneId: ms.sceneId,
      selectedActorId: ms.selectedActorId,
      durationSec: ms.durationSec,
      currentSec: ms.currentSec,
      playing: ms.playing,
      playbackRate: ms.playbackRate,
      inspector: ms.inspector,
      sceneOverrides: (ms.overrides.scenes && ms.sceneId && ms.overrides.scenes[ms.sceneId]) || {},
    };
  }

  window.__ManualStudio = {
    openScene,
    onProjectChanged,
    onActivate,
    switchSubTab,
    pause,
    getState,
    setPlaybackRate,
    seekTo,
    applyProposedOverrides,
    commitOverrides,
  };

  bindEvents();
})();
