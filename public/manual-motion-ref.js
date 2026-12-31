"use strict";

(function () {
  const { esc } = window.PocketUI || {
    esc: (s) =>
      String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c])),
  };
  const $ = (id) => document.getElementById(id);

  const mr = {
    compareMode: "off",
    onionOpacity: 0.35,
    showTracker: true,
    cropMode: false,
    cropDrag: null,
    phaseNudgeSec: 0,
    activeRef: null,
    activeCurves: null,
    library: [],
    searchResults: [],
    fitSession: null,
    activeJobId: "",
    pollTimer: 0,
    abcMode: "tweaks",
    curveChannel: "bobNorm",
    liveRigTrace: [],
    projectId: "",
    sceneId: "",
    actorId: "",
    durationSec: 5,
    currentSec: 0,
    inspector: null,
  };

  function bridge() {
    return window.__VideoStudioBridge || null;
  }

  function studio() {
    return window.__ManualStudio || null;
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

  function updateCompareLayout() {
    const stage = $("manual-compare-stage");
    const refPane = $("manual-ref-pane");
    const curvePanel = $("manual-curve-panel");
    const onionRow = $("manual-onion-wrap");
    if (!stage || !refPane) return;
    stage.classList.toggle("is-compare-side", mr.compareMode === "side-by-side");
    stage.classList.toggle("is-compare-onion", mr.compareMode === "onion");
    refPane.hidden = mr.compareMode === "off";
    if (onionRow) onionRow.hidden = mr.compareMode !== "onion";
    refPane.style.setProperty("--onion-opacity", String(mr.onionOpacity));
    if (curvePanel) {
      curvePanel.hidden = mr.compareMode === "off" && !mr.activeCurves;
    }
    if (mr.compareMode !== "off") {
      syncRefVideoToSec(mr.currentSec);
      drawCurves();
      drawRefOverlay();
    }
  }

  function refTimeForStageSec(sec) {
    if (!mr.activeRef || !Number(mr.activeRef.durationSec)) return 0;
    const dur = Math.max(0.2, Number(mr.activeRef.durationSec));
    const raw = Number(sec) + Number(mr.phaseNudgeSec || 0);
    return ((raw % dur) + dur) % dur;
  }

  function syncRefVideoToSec(sec) {
    const vid = $("manual-ref-video");
    if (!vid || !mr.activeRef || mr.compareMode === "off") return;
    const target = refTimeForStageSec(sec);
    if (Math.abs((vid.currentTime || 0) - target) > 0.04) {
      try { vid.currentTime = target; } catch {}
    }
  }

  function drawRefOverlay() {
    const svg = $("manual-ref-overlay");
    if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const NS = "http://www.w3.org/2000/svg";
    const mk = (tag, attrs) => {
      const node = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
      return node;
    };
    if (mr.cropDrag) {
      const x = Math.min(mr.cropDrag.x0, mr.cropDrag.x1) * 100;
      const y = Math.min(mr.cropDrag.y0, mr.cropDrag.y1) * 100;
      const w = Math.abs(mr.cropDrag.x1 - mr.cropDrag.x0) * 100;
      const h = Math.abs(mr.cropDrag.y1 - mr.cropDrag.y0) * 100;
      svg.appendChild(mk("rect", {
        x: x.toFixed(1),
        y: y.toFixed(1),
        width: w.toFixed(1),
        height: h.toFixed(1),
        fill: "rgba(56,189,248,0.16)",
        stroke: "#38bdf8",
        "stroke-width": "1.4",
        "stroke-dasharray": "3,2",
      }));
      return;
    }
    if (!mr.showTracker || !mr.activeCurves || !Array.isArray(mr.activeCurves.bboxTrack) || !mr.activeCurves.bboxTrack.length) {
      return;
    }
    const track = mr.activeCurves.bboxTrack;
    const dur = Math.max(0.2, Number(mr.activeCurves.durationSec) || 1);
    const tRef = refTimeForStageSec(mr.currentSec);
    const idx = Math.max(0, Math.min(track.length - 1, Math.round((tRef / dur) * (track.length - 1))));
    const item = track[idx];
    if (!Array.isArray(item) || item.length < 4) return;
    const x0 = item[0] * 100;
    const y0 = item[1] * 100;
    const x1 = item[2] * 100;
    const y1 = item[3] * 100;
    const cx = (x0 + x1) * 0.5;
    const cy = (y0 + y1) * 0.5;
    const pitch = Number(item[4]) || 0;
    const rad = (pitch * Math.PI) / 180;
    const len = Math.max(6, Math.min(18, (x1 - x0) * 0.45));
    const lx0 = cx - Math.cos(rad) * len;
    const ly0 = cy - Math.sin(rad) * len;
    const lx1 = cx + Math.cos(rad) * len;
    const ly1 = cy + Math.sin(rad) * len;
    svg.appendChild(mk("rect", {
      x: x0.toFixed(1),
      y: y0.toFixed(1),
      width: Math.max(1, x1 - x0).toFixed(1),
      height: Math.max(1, y1 - y0).toFixed(1),
      fill: "none",
      stroke: "#38bdf8",
      "stroke-width": "0.9",
      "stroke-dasharray": "2.5,1.5",
    }));
    svg.appendChild(mk("line", {
      x1: lx0.toFixed(1),
      y1: ly0.toFixed(1),
      x2: lx1.toFixed(1),
      y2: ly1.toFixed(1),
      stroke: "#f59e0b",
      "stroke-width": "1.1",
    }));
    svg.appendChild(mk("circle", {
      cx: cx.toFixed(1),
      cy: cy.toFixed(1),
      r: "1.4",
      fill: "#f59e0b",
    }));
  }

  function getActiveRigCurveBundle() {
    if (!mr.fitSession) return null;
    if (mr.abcMode === "baseline" && mr.fitSession.baseline && mr.fitSession.baseline.curves) {
      return mr.fitSession.baseline.curves;
    }
    if (mr.fitSession.best && mr.fitSession.best.curves) {
      return mr.fitSession.best.curves;
    }
    return null;
  }

  function drawCurves() {
    const cv = $("manual-curve-canvas");
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#090f1d";
    ctx.fillRect(0, 0, w, h);

    // Subtle grid
    ctx.strokeStyle = "rgba(148,163,184,0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.5);
    ctx.lineTo(w, h * 0.5);
    ctx.moveTo(0, h * 0.25);
    ctx.lineTo(w, h * 0.25);
    ctx.moveTo(0, h * 0.75);
    ctx.lineTo(w, h * 0.75);
    ctx.stroke();

    const ch = mr.curveChannel;
    const refArr = mr.activeCurves && mr.activeCurves.channels && Array.isArray(mr.activeCurves.channels[ch]) ? mr.activeCurves.channels[ch] : [];
    const rigBundle = getActiveRigCurveBundle();
    const rigArr = rigBundle && rigBundle.channels && Array.isArray(rigBundle.channels[ch]) ? rigBundle.channels[ch] : [];

    if (!refArr.length && !rigArr.length) {
      ctx.fillStyle = "#94a3b8";
      ctx.font = "12px system-ui, sans-serif";
      ctx.fillText("Import or pick a reference clip to inspect motion curves.", 16, h * 0.5 + 4);
      return;
    }

    const allVals = refArr.concat(rigArr);
    let maxAbs = 0.05;
    for (let i = 0; i < allVals.length; i++) {
      const a = Math.abs(Number(allVals[i]) || 0);
      if (a > maxAbs) maxAbs = a;
    }
    const padY = 14;
    const usableH = h - padY * 2;
    const plot = (arr, color, dashed) => {
      if (arr.length < 2) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      if (dashed) ctx.setLineDash([6, 4]);
      ctx.beginPath();
      for (let i = 0; i < arr.length; i++) {
        const x = (i / Math.max(1, arr.length - 1)) * w;
        const y = h * 0.5 - ((Number(arr[i]) || 0) / maxAbs) * (usableH * 0.48);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    plot(refArr, "#38bdf8", true);
    plot(rigArr, "#f59e0b", false);

    // Live playhead
    const prog = mr.durationSec > 0 ? Math.max(0, Math.min(1, mr.currentSec / mr.durationSec)) : 0;
    const px = prog * w;
    ctx.strokeStyle = "rgba(248,250,252,0.85)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }

  function renderLibrarySelect() {
    const sel = $("manual-ref-library-select");
    if (!sel) return;
    if (!mr.library.length) {
      sel.innerHTML = `<option value="">No saved reference clips yet</option>`;
      return;
    }
    sel.innerHTML =
      `<option value="">Select saved reference...</option>` +
      mr.library
        .map((it) => {
          const selected = mr.activeRef && mr.activeRef.id === it.id ? " selected" : "";
          const hz = it.dominantHz ? ` · ${it.dominantHz}Hz` : "";
          return `<option value="${esc(it.id)}"${selected}>${esc(it.label || it.id)} (${esc(String(it.durationSec || "?"))}s${esc(hz)})</option>`;
        })
        .join("");
  }

  function renderSearchResults() {
    const wrap = $("manual-ref-results");
    if (!wrap) return;
    if (!mr.searchResults.length) {
      wrap.innerHTML = "";
      return;
    }
    wrap.innerHTML = mr.searchResults
      .map(
        (it, idx) =>
          `<div class="manual-ref-result-card">` +
          `<div class="manual-ref-result-meta">` +
          `<strong class="manual-ref-result-title">${esc(it.title || it.id)}</strong>` +
          `<span class="muted-label">${esc(it.source || "web")}${it.durationSec ? ` · ${esc(String(it.durationSec))}s` : ""}</span>` +
          `</div>` +
          `<button type="button" class="btn btn-sky" data-import-ref-idx="${esc(String(idx))}">Use Clip</button>` +
          `</div>`
      )
      .join("");
  }

  function renderFitScores() {
    const pill = $("manual-fit-score-pill");
    const subWrap = $("manual-fit-subscores");
    const hintsWrap = $("manual-fit-hints");
    const approveBtn = $("manual-fit-approve-btn");
    const discardBtn = $("manual-fit-discard-btn");
    const exportBtn = $("manual-fit-export-btn");
    const s = mr.fitSession;

    if (!s || !s.best) {
      if (pill) {
        pill.textContent = "Fit: —";
        pill.className = "pill";
      }
      if (subWrap) subWrap.innerHTML = "";
      if (hintsWrap) hintsWrap.innerHTML = "";
      if (approveBtn) approveBtn.disabled = true;
      if (discardBtn) discardBtn.disabled = true;
      if (exportBtn) exportBtn.disabled = !mr.activeRef;
      return;
    }

    const bScore = s.baseline ? s.baseline.fitScore : 0;
    const fScore = s.best.fitScore;
    if (pill) {
      pill.textContent = `Fit: ${bScore} → ${fScore}/100`;
      pill.className = fScore >= 78 ? "pill ok" : "pill warn";
    }
    const ss = s.best.subScores || {};
    if (subWrap) {
      subWrap.innerHTML = [
        ["Rhythm", ss.rhythm],
        ["Phase", ss.phase],
        ["Amplitude", ss.amplitude],
        ["Trajectory", ss.trajectory],
        ["Fluidity", ss.fluidity],
      ]
        .map(([k, v]) => `<span class="pill">${esc(k)}: ${esc(String(v ?? "—"))}</span>`)
        .join("");
    }
    if (hintsWrap) {
      const hints = Array.isArray(s.best.deltaHints) ? s.best.deltaHints : [];
      hintsWrap.innerHTML = hints.length
        ? hints.map((h) => `<p class="muted-label">${esc(h)}</p>`).join("")
        : `<p class="muted-label">Strong alignment across rhythm, bounce, pitch, and physics fluidity.</p>`;
    }
    if (approveBtn) approveBtn.disabled = !s.proposedSceneOverrides;
    if (discardBtn) discardBtn.disabled = false;
    if (exportBtn) exportBtn.disabled = !mr.activeRef;
  }

  function applyActiveRef(meta, curves) {
    mr.activeRef = meta || null;
    mr.activeCurves = curves || null;
    mr.phaseNudgeSec = 0;
    const vid = $("manual-ref-video");
    const empty = $("manual-ref-empty");
    const metaPill = $("manual-ref-active-pill");
    if (vid && meta && meta.id) {
      vid.src = `./api/motion-refs/${encodeURIComponent(meta.id)}/clip.mp4?v=${encodeURIComponent(meta.updatedAt || Date.now())}`;
      vid.classList.toggle("is-flipped", Boolean(meta.flipRefX));
      try { vid.load(); } catch {}
      if (empty) empty.hidden = true;
    } else if (vid) {
      vid.removeAttribute("src");
      if (empty) empty.hidden = false;
    }
    if (metaPill) {
      metaPill.textContent = meta
        ? `${meta.label || meta.id} · ${meta.durationSec || "?"}s${meta.dominantHz ? ` · ${meta.dominantHz}Hz` : ""}`
        : "No ref selected";
    }
    const phasePill = $("manual-ref-phase-pill");
    if (phasePill) phasePill.textContent = `Phase: ${mr.phaseNudgeSec >= 0 ? "+" : ""}${mr.phaseNudgeSec.toFixed(2)}s`;
    renderLibrarySelect();
    renderFitScores();
    updateCompareLayout();
  }

  async function refreshLibrary() {
    try {
      const out = await api("/api/motion-refs");
      mr.library = Array.isArray(out.items) ? out.items : [];
      renderLibrarySelect();
    } catch {}
  }

  async function selectRefById(refId) {
    if (!refId) return applyActiveRef(null, null);
    try {
      const out = await api(`/api/motion-refs/${encodeURIComponent(refId)}`);
      applyActiveRef(out.meta, out.curves);
      if (mr.compareMode === "off") {
        mr.compareMode = "side-by-side";
        const sel = $("manual-compare-mode");
        if (sel) sel.value = "side-by-side";
        updateCompareLayout();
      }
    } catch (err) {
      showToast(`Load reference failed: ${err.message}`);
    }
  }

  async function loadLatestFitSession() {
    if (!mr.projectId || !mr.sceneId || !mr.actorId) return;
    try {
      const out = await api(
        `/api/projects/${encodeURIComponent(mr.projectId)}/manual/scenes/${encodeURIComponent(mr.sceneId)}/motion-fit/latest?actorId=${encodeURIComponent(mr.actorId)}`
      );
      if (out && out.session) {
        mr.fitSession = out.session;
        if (!mr.activeRef && out.session.refId) {
          await selectRefById(out.session.refId);
        }
        renderFitScores();
        drawCurves();
      }
    } catch {}
  }

  function suggestQueryForActor() {
    const qEl = $("manual-ref-search-input");
    if (!qEl || qEl.value.trim()) return;
    const aid = mr.actorId || "";
    const info = mr.inspector && mr.inspector.actors && aid ? mr.inspector.actors[aid] : null;
    const fam = info && info.family ? String(info.family).replace(/_/g, " ") : "";
    const hint = `${aid.replace(/[-_]+/g, " ")} ${fam} walk side view`.trim();
    if (hint) qEl.value = hint;
  }

  function setAbcMode(mode) {
    mr.abcMode = mode;
    for (const key of ["baseline", "proposal", "tweaks"]) {
      const btn = $(`manual-abc-${key}`);
      if (btn) btn.classList.toggle("active", key === mode);
    }
    const st = studio();
    if (st && typeof st.applyProposedOverrides === "function") {
      if (mode === "baseline") {
        st.applyProposedOverrides(null, { previewOnly: true, bypass: true });
      } else if (mode === "proposal" && mr.fitSession && mr.fitSession.proposedSceneOverrides) {
        st.applyProposedOverrides(mr.fitSession.proposedSceneOverrides, { previewOnly: true, bypass: false });
      } else {
        st.applyProposedOverrides(null, { previewOnly: false, bypass: false });
      }
    }
    drawCurves();
  }

  function stopPolling() {
    if (mr.pollTimer) {
      clearInterval(mr.pollTimer);
      mr.pollTimer = 0;
    }
  }

  async function startOptimize() {
    if (!mr.projectId || !mr.sceneId || !mr.actorId || !mr.activeRef) {
      showToast("Select a scene, actor, and reference clip first.");
      return;
    }
    const groups = [];
    if ($("manual-fit-g-timing") && $("manual-fit-g-timing").checked) groups.push("timing");
    if ($("manual-fit-g-bounce") && $("manual-fit-g-bounce").checked) groups.push("bounce");
    if ($("manual-fit-g-pitch") && $("manual-fit-g-pitch").checked) groups.push("pitch");
    if ($("manual-fit-g-gait") && $("manual-fit-g-gait").checked) groups.push("gait", "flier");
    const allowCadence = Boolean($("manual-fit-g-cadence") && $("manual-fit-g-cadence").checked);
    if (allowCadence) groups.push("cadence");
    const budget = Number($("manual-fit-budget") && $("manual-fit-budget").value) || 60;
    const info = mr.inspector && mr.inspector.actors ? mr.inspector.actors[mr.actorId] : null;
    const statusEl = $("manual-fit-status");
    const runBtn = $("manual-fit-run-btn");
    const cancelBtn = $("manual-fit-cancel-btn");

    if (runBtn) runBtn.disabled = true;
    if (cancelBtn) cancelBtn.hidden = false;
    if (statusEl) statusEl.textContent = "Starting Auto-Fit...";

    try {
      const start = await api(
        `/api/projects/${encodeURIComponent(mr.projectId)}/manual/scenes/${encodeURIComponent(mr.sceneId)}/motion-fit/optimize`,
        {
          method: "POST",
          body: JSON.stringify({
            actorId: mr.actorId,
            refId: mr.activeRef.id,
            family: (info && info.family) || "quadruped",
            knobGroups: groups,
            allowCadenceTune: allowCadence,
            maxIterations: budget,
          }),
        }
      );
      mr.activeJobId = start.jobId;
      stopPolling();
      mr.pollTimer = setInterval(async () => {
        try {
          const poll = await api(
            `/api/projects/${encodeURIComponent(mr.projectId)}/manual/scenes/${encodeURIComponent(mr.sceneId)}/motion-fit/jobs/${encodeURIComponent(mr.activeJobId)}`
          );
          const job = poll.job;
          if (!job) return;
          const pg = job.progress || {};
          if (statusEl) {
            statusEl.textContent = `${pg.stage || job.status}: ${pg.iteration || 0}/${pg.maxIterations || budget} · Best ${pg.bestScore ?? 0}/100`;
          }
          if (job.status === "done" || job.status === "cancelled" || job.status === "error") {
            stopPolling();
            if (runBtn) runBtn.disabled = false;
            if (cancelBtn) cancelBtn.hidden = true;
            if (job.status === "error") {
              showToast(`Auto-Fit failed: ${job.error || "Unknown error"}`);
              if (statusEl) statusEl.textContent = `Error: ${job.error || "failed"}`;
              return;
            }
            if (job.result) {
              mr.fitSession = job.result;
              renderFitScores();
              setAbcMode("proposal");
              showToast(`Auto-Fit finished: ${job.result.baseline.fitScore} → ${job.result.best.fitScore}/100`);
            }
          }
        } catch (err) {
          stopPolling();
          if (runBtn) runBtn.disabled = false;
          if (cancelBtn) cancelBtn.hidden = true;
          showToast(`Auto-Fit polling error: ${err.message}`);
        }
      }, 400);
    } catch (err) {
      if (runBtn) runBtn.disabled = false;
      if (cancelBtn) cancelBtn.hidden = true;
      showToast(`Auto-Fit failed: ${err.message}`);
    }
  }

  function bindEvents() {
    if ($("manual-compare-mode")) {
      $("manual-compare-mode").addEventListener("change", (e) => {
        mr.compareMode = e.target.value || "off";
        updateCompareLayout();
      });
    }
    if ($("manual-playback-rate")) {
      $("manual-playback-rate").addEventListener("change", (e) => {
        const st = studio();
        if (st && typeof st.setPlaybackRate === "function") st.setPlaybackRate(Number(e.target.value) || 1);
      });
    }
    if ($("manual-onion-opacity")) {
      $("manual-onion-opacity").addEventListener("input", (e) => {
        mr.onionOpacity = Math.max(0.05, Math.min(0.65, Number(e.target.value) || 0.35));
        const refPane = $("manual-ref-pane");
        if (refPane) refPane.style.setProperty("--onion-opacity", String(mr.onionOpacity));
      });
    }
    if ($("manual-ref-tracker-btn")) {
      $("manual-ref-tracker-btn").addEventListener("click", () => {
        mr.showTracker = !mr.showTracker;
        $("manual-ref-tracker-btn").classList.toggle("active", mr.showTracker);
        drawRefOverlay();
      });
    }
    if ($("manual-ref-crop-btn")) {
      $("manual-ref-crop-btn").addEventListener("click", () => {
        mr.cropMode = !mr.cropMode;
        $("manual-ref-crop-btn").classList.toggle("active", mr.cropMode);
        const svg = $("manual-ref-overlay");
        if (svg) svg.classList.toggle("is-crop-active", mr.cropMode);
      });
    }
    if ($("manual-ref-flip-btn")) {
      $("manual-ref-flip-btn").addEventListener("click", async () => {
        if (!mr.activeRef) return;
        try {
          const out = await api(`/api/motion-refs/${encodeURIComponent(mr.activeRef.id)}/extract`, {
            method: "POST",
            body: JSON.stringify({ flipRefX: !mr.activeRef.flipRefX }),
          });
          applyActiveRef(out.meta, out.curves);
          showToast(`Reference flipped ${out.meta.flipRefX ? "ON" : "OFF"}`);
        } catch (err) {
          showToast(`Flip failed: ${err.message}`);
        }
      });
    }
    if ($("manual-ref-phase-dec")) {
      $("manual-ref-phase-dec").addEventListener("click", () => {
        mr.phaseNudgeSec = Number((mr.phaseNudgeSec - 0.05).toFixed(2));
        const p = $("manual-ref-phase-pill");
        if (p) p.textContent = `Phase: ${mr.phaseNudgeSec >= 0 ? "+" : ""}${mr.phaseNudgeSec.toFixed(2)}s`;
        syncRefVideoToSec(mr.currentSec);
        drawRefOverlay();
      });
    }
    if ($("manual-ref-phase-inc")) {
      $("manual-ref-phase-inc").addEventListener("click", () => {
        mr.phaseNudgeSec = Number((mr.phaseNudgeSec + 0.05).toFixed(2));
        const p = $("manual-ref-phase-pill");
        if (p) p.textContent = `Phase: ${mr.phaseNudgeSec >= 0 ? "+" : ""}${mr.phaseNudgeSec.toFixed(2)}s`;
        syncRefVideoToSec(mr.currentSec);
        drawRefOverlay();
      });
    }

    const overlaySvg = $("manual-ref-overlay");
    if (overlaySvg) {
      const normPt = (ev) => {
        const r = overlaySvg.getBoundingClientRect();
        return {
          x: Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width))),
          y: Math.max(0, Math.min(1, (ev.clientY - r.top) / Math.max(1, r.height))),
        };
      };
      overlaySvg.addEventListener("pointerdown", (ev) => {
        if (!mr.cropMode || !mr.activeRef) return;
        const pt = normPt(ev);
        mr.cropDrag = { x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y };
        drawRefOverlay();
      });
      window.addEventListener("pointermove", (ev) => {
        if (!mr.cropDrag) return;
        const pt = normPt(ev);
        mr.cropDrag.x1 = pt.x;
        mr.cropDrag.y1 = pt.y;
        drawRefOverlay();
      });
      window.addEventListener("pointerup", async () => {
        if (!mr.cropDrag) return;
        const d = mr.cropDrag;
        mr.cropDrag = null;
        mr.cropMode = false;
        const cropBtn = $("manual-ref-crop-btn");
        if (cropBtn) cropBtn.classList.remove("active");
        overlaySvg.classList.remove("is-crop-active");
        const x0 = Math.min(d.x0, d.x1);
        const y0 = Math.min(d.y0, d.y1);
        const x1 = Math.max(d.x0, d.x1);
        const y1 = Math.max(d.y0, d.y1);
        if (x1 - x0 < 0.08 || y1 - y0 < 0.08 || !mr.activeRef) {
          drawRefOverlay();
          return;
        }
        try {
          const out = await api(`/api/motion-refs/${encodeURIComponent(mr.activeRef.id)}/extract`, {
            method: "POST",
            body: JSON.stringify({ roi: [x0, y0, x1, y1] }),
          });
          applyActiveRef(out.meta, out.curves);
          showToast("ROI updated & curves re-extracted");
        } catch (err) {
          showToast(`ROI extract failed: ${err.message}`);
        }
      });
    }

    if ($("manual-curve-channels")) {
      $("manual-curve-channels").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-curve-ch]");
        if (!btn) return;
        mr.curveChannel = btn.dataset.curveCh;
        for (const el of $("manual-curve-channels").querySelectorAll("[data-curve-ch]")) {
          el.classList.toggle("active", el === btn);
        }
        drawCurves();
      });
    }

    if ($("manual-ref-library-select")) {
      $("manual-ref-library-select").addEventListener("change", (e) => {
        selectRefById(e.target.value);
      });
    }

    if ($("manual-ref-search-btn")) {
      $("manual-ref-search-btn").addEventListener("click", async () => {
        const q = $("manual-ref-search-input") ? $("manual-ref-search-input").value.trim() : "";
        if (!q) return showToast("Enter a search query.");
        const btn = $("manual-ref-search-btn");
        btn.disabled = true;
        try {
          const out = await api("/api/motion-refs/search", {
            method: "POST",
            body: JSON.stringify({ query: q, limit: 6 }),
          });
          mr.searchResults = Array.isArray(out.items) ? out.items : [];
          renderSearchResults();
          if (!mr.searchResults.length) showToast("No matching reference clips found.");
        } catch (err) {
          showToast(`Search failed: ${err.message}`);
        } finally {
          btn.disabled = false;
        }
      });
    }

    if ($("manual-ref-results")) {
      $("manual-ref-results").addEventListener("click", async (e) => {
        const btn = e.target.closest("[data-import-ref-idx]");
        if (!btn) return;
        const item = mr.searchResults[Number(btn.dataset.importRefIdx)];
        if (!item || !item.url) return;
        btn.disabled = true;
        btn.textContent = "Importing...";
        try {
          const out = await api("/api/motion-refs/import", {
            method: "POST",
            body: JSON.stringify({
              sourceType: "url",
              url: item.url,
              label: item.title,
              license: item.license,
              trimStartSec: 0,
              trimEndSec: Math.min(8, Number(item.durationSec) || 8),
            }),
          });
          await refreshLibrary();
          applyActiveRef(out.meta, out.curves);
          if (mr.compareMode === "off") {
            mr.compareMode = "side-by-side";
            const sel = $("manual-compare-mode");
            if (sel) sel.value = "side-by-side";
            updateCompareLayout();
          }
          showToast(`Imported reference: ${out.meta.label}`);
        } catch (err) {
          showToast(`Import failed: ${err.message}`);
        } finally {
          btn.disabled = false;
          btn.textContent = "Use Clip";
        }
      });
    }

    if ($("manual-ref-import-url-btn")) {
      $("manual-ref-import-url-btn").addEventListener("click", async () => {
        const url = $("manual-ref-url-input") ? $("manual-ref-url-input").value.trim() : "";
        if (!url) return showToast("Paste a video URL first.");
        const trimStartSec = Number($("manual-ref-trim-start") && $("manual-ref-trim-start").value) || 0;
        const trimEndRaw = $("manual-ref-trim-end") ? $("manual-ref-trim-end").value : "";
        try {
          const out = await api("/api/motion-refs/import", {
            method: "POST",
            body: JSON.stringify({
              sourceType: "url",
              url,
              label: mr.actorId ? `${mr.actorId} ref` : "URL ref",
              trimStartSec,
              trimEndSec: trimEndRaw !== "" ? Number(trimEndRaw) : null,
            }),
          });
          await refreshLibrary();
          applyActiveRef(out.meta, out.curves);
          if (mr.compareMode === "off") {
            mr.compareMode = "side-by-side";
            if ($("manual-compare-mode")) $("manual-compare-mode").value = "side-by-side";
            updateCompareLayout();
          }
          showToast(`Imported ${out.meta.label}`);
        } catch (err) {
          showToast(`URL import failed: ${err.message}`);
        }
      });
    }

    if ($("manual-ref-upload-input")) {
      $("manual-ref-upload-input").addEventListener("change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const out = await api("/api/motion-refs/import", {
              method: "POST",
              body: JSON.stringify({
                sourceType: "upload",
                filename: file.name,
                label: file.name.replace(/\.[^.]+$/, ""),
                videoBase64: String(reader.result || ""),
              }),
            });
            await refreshLibrary();
            applyActiveRef(out.meta, out.curves);
            if (mr.compareMode === "off") {
              mr.compareMode = "side-by-side";
              if ($("manual-compare-mode")) $("manual-compare-mode").value = "side-by-side";
              updateCompareLayout();
            }
            showToast(`Uploaded reference: ${out.meta.label}`);
          } catch (err) {
            showToast(`Upload failed: ${err.message}`);
          }
        };
        reader.readAsDataURL(file);
        e.target.value = "";
      });
    }

    if ($("manual-fit-run-btn")) $("manual-fit-run-btn").addEventListener("click", startOptimize);
    if ($("manual-fit-cancel-btn")) {
      $("manual-fit-cancel-btn").addEventListener("click", async () => {
        if (!mr.activeJobId) return;
        try {
          await api(
            `/api/projects/${encodeURIComponent(mr.projectId)}/manual/scenes/${encodeURIComponent(mr.sceneId)}/motion-fit/jobs/${encodeURIComponent(mr.activeJobId)}/cancel`,
            { method: "POST", body: JSON.stringify({}) }
          );
        } catch {}
      });
    }

    for (const key of ["baseline", "proposal", "tweaks"]) {
      const btn = $(`manual-abc-${key}`);
      if (btn) btn.addEventListener("click", () => setAbcMode(key));
    }

    if ($("manual-fit-approve-btn")) {
      $("manual-fit-approve-btn").addEventListener("click", async () => {
        if (!mr.fitSession || !mr.fitSession.proposedSceneOverrides) return;
        try {
          const out = await api(
            `/api/projects/${encodeURIComponent(mr.projectId)}/manual/scenes/${encodeURIComponent(mr.sceneId)}/motion-fit/approve`,
            {
              method: "POST",
              body: JSON.stringify({
                actorId: mr.actorId,
                sceneOverrides: mr.fitSession.proposedSceneOverrides,
              }),
            }
          );
          const st = studio();
          if (st && typeof st.commitOverrides === "function") st.commitOverrides(out.overrides);
          mr.abcMode = "tweaks";
          for (const key of ["baseline", "proposal", "tweaks"]) {
            const btn = $(`manual-abc-${key}`);
            if (btn) btn.classList.toggle("active", key === "tweaks");
          }
          showToast(`Approved fit for ${mr.actorId} (${out.diff ? out.diff.changeCount : 0} changes)`);
        } catch (err) {
          showToast(`Approve failed: ${err.message}`);
        }
      });
    }

    if ($("manual-fit-discard-btn")) {
      $("manual-fit-discard-btn").addEventListener("click", () => {
        mr.fitSession = null;
        setAbcMode("tweaks");
        renderFitScores();
        drawCurves();
        showToast("Discarded Auto-Fit proposal");
      });
    }

    if ($("manual-fit-export-btn")) {
      $("manual-fit-export-btn").addEventListener("click", async () => {
        if (!mr.projectId || !mr.sceneId || !mr.activeRef) return;
        showToast("Rendering side-by-side comparison MP4...");
        try {
          const out = await api(
            `/api/projects/${encodeURIComponent(mr.projectId)}/manual/scenes/${encodeURIComponent(mr.sceneId)}/motion-fit/render-compare`,
            {
              method: "POST",
              body: JSON.stringify({
                actorId: mr.actorId,
                refId: mr.activeRef.id,
                sceneOverrides: mr.fitSession ? mr.fitSession.proposedSceneOverrides : undefined,
              }),
            }
          );
          const wrap = $("manual-scene-video-wrap");
          const vid = $("manual-scene-video");
          if (vid && out.videoUrl) {
            vid.src = `${out.videoUrl}?v=${Date.now()}`;
            if (wrap) wrap.hidden = false;
          }
          showToast("Side-by-side MP4 ready");
        } catch (err) {
          showToast(`Compare render failed: ${err.message}`);
        }
      });
    }
  }

  window.__ManualMotionRef = {
    onSceneChanged({ projectId, sceneId, actorId, durationSec, inspector }) {
      mr.projectId = projectId || "";
      mr.sceneId = sceneId || "";
      mr.actorId = actorId || "";
      if (Number.isFinite(Number(durationSec))) mr.durationSec = Math.max(0.5, Number(durationSec));
      if (inspector) mr.inspector = inspector;
      suggestQueryForActor();
      refreshLibrary();
      loadLatestFitSession();
    },
    onActorChanged(actorId) {
      mr.actorId = actorId || "";
      suggestQueryForActor();
      loadLatestFitSession();
    },
    onTimeUpdate(sec, dur) {
      mr.currentSec = Math.max(0, Number(sec) || 0);
      if (Number.isFinite(Number(dur))) mr.durationSec = Math.max(0.5, Number(dur));
      syncRefVideoToSec(mr.currentSec);
      if (mr.compareMode !== "off") drawRefOverlay();
      if (mr.compareMode !== "off" || mr.activeCurves) drawCurves();
    },
    onMotionSamples(sec, samples) {
      if (!mr.actorId || !samples || !samples[mr.actorId]) return;
      mr.liveRigTrace.push({ sec, ...samples[mr.actorId] });
      if (mr.liveRigTrace.length > 90) mr.liveRigTrace.shift();
    },
    onOverridesChanged() {
      drawCurves();
    },
    refreshLibrary,
  };

  bindEvents();
  refreshLibrary();
})();
