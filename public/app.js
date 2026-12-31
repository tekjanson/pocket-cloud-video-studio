"use strict";

(function () {
  const { esc, copyTextToClipboard } = window.PocketUI || {
    esc: (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c])),
    copyTextToClipboard: async (txt) => {
      if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(String(txt || ""));
    },
  };

  const state = {
    projects: [],
    currentProject: null,
    currentRevision: "",
    voices: { cloned: [], kokoro: [], cloneOk: false, kokoroOk: false },
    recCtx: null,
    recChunks: [],
    recBlob: null,
    recording: false,
    graphData: null,
    graphResolved: null,
    graphAudit: null,
    selectedGraphNodeId: "",
    graphFedResults: [],
  };

  const $ = (id) => document.getElementById(id);

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function showToast(msg) {
    const el = $("toast-banner");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("is-leaving");
    el.hidden = false;
    clearTimeout(showToast._t);
    clearTimeout(showToast._hideT);
    showToast._t = setTimeout(() => {
      const reduced = window.PocketUI && window.PocketUI.motion && window.PocketUI.motion.prefersReducedMotion();
      if (reduced) {
        el.hidden = true;
        return;
      }
      el.classList.add("is-leaving");
      showToast._hideT = setTimeout(() => {
        el.classList.remove("is-leaving");
        el.hidden = true;
      }, 190);
    }, 3400);
  }

  function glideTrack(trackEl, activeEl) {
    if (!trackEl || !activeEl) return;
    const glider = trackEl.querySelector(":scope > .pc-glider");
    if (!glider || !window.PocketUI || !window.PocketUI.motion || typeof window.PocketUI.motion.glideIndicator !== "function") {
      return;
    }
    requestAnimationFrame(() => {
      window.PocketUI.motion.glideIndicator(trackEl, activeEl, glider);
    });
  }

  function replayStageEnter(node) {
    if (!node || !node.classList) return;
    const reduced = window.PocketUI && window.PocketUI.motion && window.PocketUI.motion.prefersReducedMotion();
    if (reduced) return;
    node.classList.remove("pc-stage-enter");
    void node.offsetWidth;
    node.classList.add("pc-stage-enter");
  }

  function closeAllMenus(exceptMenu) {
    document.querySelectorAll(".vs-menu").forEach((menu) => {
      if (menu === exceptMenu) return;
      const trigger = menu.querySelector(".vs-menu-trigger");
      const panel = menu.querySelector(".vs-menu-panel");
      if (trigger) trigger.setAttribute("aria-expanded", "false");
      if (panel) panel.hidden = true;
    });
  }

  function initStudioMenus() {
    document.querySelectorAll(".vs-menu").forEach((menu) => {
      const kind = menu.dataset.menuKind || "action";
      const trigger = menu.querySelector(".vs-menu-trigger");
      const panel = menu.querySelector(".vs-menu-panel");
      if (!trigger || !panel) return;

      trigger.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const isOpen = trigger.getAttribute("aria-expanded") === "true";
        closeAllMenus(isOpen ? null : menu);
        trigger.setAttribute("aria-expanded", isOpen ? "false" : "true");
        panel.hidden = isOpen;
        if (!isOpen && kind === "action") {
          const firstItem = panel.querySelector('[role="menuitem"]:not(:disabled)');
          if (firstItem) requestAnimationFrame(() => firstItem.focus({ preventScroll: true }));
        }
      });

      panel.addEventListener("click", (ev) => {
        const proxy = ev.target.closest("[data-trigger-click]");
        if (proxy) {
          ev.stopPropagation();
          closeAllMenus();
          const target = $(proxy.dataset.triggerClick);
          if (target) target.click();
          return;
        }
        if (kind === "action") {
          const item = ev.target.closest('[role="menuitem"]');
          if (item) {
            closeAllMenus();
          }
        }
      });

      menu.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") {
          if (trigger.getAttribute("aria-expanded") === "true") {
            ev.stopPropagation();
            closeAllMenus();
            trigger.focus();
          }
          return;
        }
        if (kind !== "action" || trigger.getAttribute("aria-expanded") !== "true") return;
        const items = Array.from(panel.querySelectorAll('[role="menuitem"]:not(:disabled)'));
        if (!items.length) return;
        const curIdx = items.indexOf(document.activeElement);
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          items[(curIdx + 1) % items.length].focus();
        } else if (ev.key === "ArrowUp") {
          ev.preventDefault();
          items[(curIdx - 1 + items.length) % items.length].focus();
        } else if (ev.key === "Home") {
          ev.preventDefault();
          items[0].focus();
        } else if (ev.key === "End") {
          ev.preventDefault();
          items[items.length - 1].focus();
        }
      });
    });

    document.addEventListener("click", (ev) => {
      if (!ev.target.closest(".vs-menu")) closeAllMenus();
    });
  }

  function initDialogBackdropClose() {
    document.querySelectorAll("dialog.modal").forEach((dlg) => {
      dlg.addEventListener("click", (ev) => {
        if (ev.target === dlg) dlg.close();
      });
    });
  }

  let currentStageTab = "player";

  function activateStageTab(tab, { animate = true } = {}) {
    const valid = ["player", "pipeline", "contact", "thumb", "audit", "graph", "storyboard"].includes(tab)
      ? tab
      : "player";
    currentStageTab = valid;

    const tabsTrack = $("auto-stage-tabs");
    const inspectBtn = $("inspect-menu-btn");
    const inspectLabel = $("inspect-menu-label");
    let activeTrackEl = null;
    let activeInspectName = "";

    if (tabsTrack) {
      tabsTrack.querySelectorAll("[data-tab]").forEach((btn) => {
        const isMatch = btn.dataset.tab === valid;
        btn.classList.toggle("active", isMatch);
        if (btn.getAttribute("role") === "tab") {
          btn.setAttribute("aria-selected", isMatch ? "true" : "false");
          if (isMatch) activeTrackEl = btn;
        } else if (isMatch && btn.dataset.inspectLabel) {
          activeInspectName = btn.dataset.inspectLabel;
        }
      });
    }

    if (inspectBtn) {
      const inInspect = Boolean(activeInspectName);
      inspectBtn.classList.toggle("active", inInspect);
      if (inspectLabel) {
        inspectLabel.textContent = inInspect ? `Inspect: ${activeInspectName}` : "Inspect";
      }
      if (inInspect) activeTrackEl = inspectBtn;
    }

    if (tabsTrack && activeTrackEl) glideTrack(tabsTrack, activeTrackEl);

    const viewMap = {
      player: $("view-player"),
      pipeline: $("view-pipeline"),
      contact: $("view-contact"),
      thumb: $("view-thumb"),
      audit: $("view-audit"),
      graph: $("view-graph"),
      storyboard: $("view-storyboard"),
    };
    Object.keys(viewMap).forEach((key) => {
      const view = viewMap[key];
      if (!view) return;
      const show = key === valid;
      view.hidden = !show;
      if (show && animate) replayStageEnter(view);
    });

    if (valid === "pipeline" && animate && window.PocketUI && window.PocketUI.motion) {
      const grid = document.querySelector("#view-pipeline .pipeline-grid");
      if (grid) window.PocketUI.motion.stagger(grid, ":scope > .pipeline-card", { cap: 6 });
    }
  }

  function syncAllGliders() {
    const modeSwitch = $("studio-mode-switch");
    if (modeSwitch) {
      const activeMode = modeSwitch.querySelector(".mode-btn.active");
      if (activeMode) glideTrack(modeSwitch, activeMode);
    }
    const tabsTrack = $("auto-stage-tabs");
    if (tabsTrack && $("auto-workspace") && !$("auto-workspace").hidden) {
      const activeTab =
        tabsTrack.querySelector(":scope > .tab-btn.active") ||
        ($("inspect-menu-btn") && $("inspect-menu-btn").classList.contains("active") ? $("inspect-menu-btn") : null);
      if (activeTab) glideTrack(tabsTrack, activeTab);
    }
    const manTabs = $("manual-subtabs");
    if (manTabs && $("manual-workspace") && !$("manual-workspace").hidden) {
      const activeMan = manTabs.querySelector(".tab-btn.active");
      if (activeMan) glideTrack(manTabs, activeMan);
    }
  }

  async function api(path, opts = {}) {
    const res = await fetch(`.${path}`, {
      headers: opts.body && !(opts.body instanceof FormData) ? { "Content-Type": "application/json", ...(opts.headers || {}) } : opts.headers,
      ...opts,
    });
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("application/json")) {
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      return data;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  }

  function activeTimeline() {
    const p = state.currentProject;
    if (!p || !Array.isArray(p.builds)) return [];
    const b = p.builds.find((x) => x.revision === state.currentRevision) || p.latestBuild;
    return b && Array.isArray(b.timeline) ? b.timeline : [];
  }

  function sceneAtTime(sec) {
    const tl = activeTimeline();
    return tl.find((t) => sec >= t.startSec && sec < t.endSec) || tl[tl.length - 1] || null;
  }

  function renderProjectSelector() {
    const sel = $("project-select");
    if (!state.projects.length) {
      sel.innerHTML = `<option value="">No projects yet</option>`;
      return;
    }
    sel.innerHTML = state.projects
      .map((p) => {
        const label = `${p.title || p.id}${p.latestRevision ? ` (${p.latestRevision})` : ""}`;
        const selected = state.currentProject && state.currentProject.id === p.id ? " selected" : "";
        return `<option value="${esc(p.id)}"${selected}>${esc(label)}</option>`;
      })
      .join("");
  }

  function renderStage() {
    const p = state.currentProject;
    const revSel = $("rev-select");
    const video = $("video-player");
    const empty = $("empty-video-state");

    if (!p || !p.builds || !p.builds.length) {
      revSel.innerHTML = `<option value="">None</option>`;
      video.removeAttribute("src");
      video.removeAttribute("poster");
      video.load();
      video.hidden = true;
      empty.hidden = false;
      $("contact-sheet-img").removeAttribute("src");
      $("thumbnail-img").removeAttribute("src");
      $("timeline-strip").innerHTML = "";
    } else {
      const completeBuilds = p.builds.filter((b) => b.hasVideo);
      if (!state.currentRevision || !p.builds.some((b) => b.revision === state.currentRevision)) {
        state.currentRevision = (completeBuilds[0] || p.builds[0]).revision;
      }
      revSel.innerHTML = p.builds
        .map((b) => {
          const selected = b.revision === state.currentRevision ? " selected" : "";
          const suffix = b.hasVideo ? `${b.durationSec || 0}s` : "incomplete";
          return `<option value="${esc(b.revision)}"${selected}>${esc(b.revision)} (${esc(b.quality || "draft")} · ${esc(String(suffix))})</option>`;
        })
        .join("");

      const activeBuild = p.builds.find((b) => b.revision === state.currentRevision) || p.builds[0];
      const base = `./api/projects/${encodeURIComponent(p.id)}/builds/${encodeURIComponent(state.currentRevision)}`;
      const bust = `?t=${Date.now()}`;
      if (activeBuild && activeBuild.hasVideo) {
        video.hidden = false;
        empty.hidden = true;
        video.poster = `${base}/thumbnail.png${bust}`;
        video.src = `${base}/video.mp4${bust}`;
        video.load();
        $("contact-sheet-img").src = `${base}/contact-sheet.png${bust}`;
        $("thumbnail-img").src = `${base}/thumbnail.png${bust}`;
      } else {
        video.removeAttribute("src");
        video.removeAttribute("poster");
        video.load();
        video.hidden = true;
        empty.hidden = false;
        $("contact-sheet-img").removeAttribute("src");
        $("thumbnail-img").removeAttribute("src");
      }
      renderTimeline();
    }

    $("storyboard-json-editor").value = p && p.storyboard ? JSON.stringify(p.storyboard, null, 2) : "{}";
    renderFeedbackList();
    renderScenesList();
    loadAuditReport().catch(() => {});
    loadQaReport().catch(() => {});
    loadVideoGraph().catch(() => {});
    if (window.__ManualStudio && typeof window.__ManualStudio.onProjectChanged === "function") {
      window.__ManualStudio.onProjectChanged(p);
    }
  }

  function renderAuditReport(report) {
    const pill = $("audit-score-pill");
    const summary = $("audit-metrics-summary");
    const list = $("audit-checks-list");
    const tbody = $("audit-matrix-body");
    if (!report) {
      pill.textContent = "Not audited yet";
      pill.className = "pill";
      summary.textContent = "Click Run Consistency Audit to inspect voice F0 drift, loudness, ASR & story alignment.";
      list.innerHTML = "";
      tbody.innerHTML = "";
      return;
    }
    pill.textContent = `${report.passed ? "PASS" : "NEEDS FIX"} · ${report.score}/100 (${report.grade || "-"})`;
    pill.className = report.passed ? "pill ok" : "pill warn";
    const m = report.summaryMetrics || {};
    summary.textContent = report.mode === "full-build"
      ? `Max ΔF0: ${m.maxAdjF0DriftSt ?? 0}st | Intra ΔF0: ${m.maxIntraF0DriftSt ?? 0}st | Max ΔRMS: ${m.maxAdjRmsDriftDb ?? 0}dB | Min ASR: ${Math.round((m.minAsrRecall ?? 1) * 100)}%`
      : `Storyboard preflight (${report.failCount} fails, ${report.warnCount} warns)`;

    const checks = Array.isArray(report.checks) ? report.checks : [];
    list.innerHTML = checks.length
      ? checks
          .map((c) => {
            const cls = c.severity === "fail" ? "audit-check sev-fail" : "audit-check sev-warn";
            return `<div class="${cls}">
              <span><strong>[${esc(c.severity.toUpperCase())} · ${esc(c.category)}]</strong> ${esc(c.message)}</span>
              <span class="pill">${esc(c.scope || "global")}</span>
            </div>`;
          })
          .join("")
      : `<div class="mini-item">All automated consistency checks passed with zero drift warnings.</div>`;

    const rows = Array.isArray(report.sceneMatrix) ? report.sceneMatrix : [];
    tbody.innerHTML = rows
      .map((r) => `<tr>
        <td>${esc(r.sceneId)}</td>
        <td>${esc((r.emotions || []).join(", ") || "-")}</td>
        <td>${esc(r.visualType || "-")}</td>
        <td>${r.medianF0Hz ? `${esc(String(r.medianF0Hz))}` : "-"}</td>
        <td>${r.halfF0DeltaSt !== undefined ? `${esc(String(r.halfF0DeltaSt))}` : "-"}</td>
        <td>${r.medianRmsDb !== undefined ? `${esc(String(r.medianRmsDb))}` : "-"}</td>
        <td>${r.asrRecall !== null && r.asrRecall !== undefined ? `${Math.round(r.asrRecall * 100)}%` : "-"}</td>
        <td>${r.meanLuma !== null && r.meanLuma !== undefined ? `${esc(String(r.meanLuma))}` : "-"}</td>
        <td>${r.motionDelta !== null && r.motionDelta !== undefined ? `${esc(String(r.motionDelta))}` : "-"}</td>
        <td>${r.storyOverlapCount !== undefined ? `${esc(String(r.storyOverlapCount))}` : "-"}</td>
      </tr>`)
      .join("");
  }

  function renderQaReport(report) {
    const pill = $("qa-verdict-pill");
    const summary = $("qa-metrics-summary");
    const list = $("qa-findings-list");
    const grid = $("qa-samples-grid");
    if (!pill || !summary || !list || !grid) return;
    if (!report) {
      pill.textContent = "Not sampled yet";
      pill.className = "pill";
      summary.textContent = "Run Random QA to spot-check frames, motion, audio & sync across the finished video.";
      list.innerHTML = "";
      grid.innerHTML = "";
      return;
    }
    const verdict = String(report.verdict || (report.passed ? "pass" : "needs-revision")).toUpperCase();
    pill.textContent = `${verdict} · ${report.score}/100 (${report.grade || "-"})`;
    pill.className = report.passed ? "pill ok" : "pill warn";
    summary.textContent = `Sampled ${report.sampleCount || 0} timestamps (seed ${report.seed || "-"}) · ${report.failCount || 0} fail, ${report.warnCount || 0} warn`;

    const findings = Array.isArray(report.findings) ? report.findings : [];
    list.innerHTML = findings.length
      ? findings
          .map((f) => {
            const cls = f.severity === "fail" ? "audit-check sev-fail" : "audit-check sev-warn";
            return `<div class="${cls}">
              <span><strong>[${esc(String(f.severity || "warn").toUpperCase())} · ${esc(f.category || "qa")}]</strong> @ ${esc(fmtTime(f.timestampSec || 0))} ${esc(f.message)}</span>
              <span class="pill">${esc(f.sceneId || "global")}</span>
            </div>`;
          })
          .join("")
      : `<div class="mini-item">All ${esc(String(report.sampleCount || 0))} random video samples passed frame, motion, audio, and sync spot-checks.</div>`;

    const samples = Array.isArray(report.samples) ? report.samples : [];
    const projId = state.currentProject ? state.currentProject.id : report.projectId;
    const rev = report.revision || state.currentRevision;
    const issueSampleIds = new Set(findings.map((f) => f.sampleId).filter(Boolean));
    grid.innerHTML = samples
      .map((s) => {
        const hasIssue = issueSampleIds.has(s.id);
        const frameFile = s.frameFile || `${s.id}.png`;
        const imgUrl =
          projId && rev && frameFile
            ? `./api/projects/${encodeURIComponent(projId)}/builds/${encodeURIComponent(rev)}/qa-samples/${encodeURIComponent(frameFile)}`
            : "";
        const spoken = s.spokenContext || s.narration || "(no spoken text)";
        return `<div class="qa-sample-card${hasIssue ? " has-issue" : ""}">
          ${imgUrl ? `<img class="qa-sample-img" src="${esc(imgUrl)}" alt="${esc(`Sample ${s.id} at ${fmtTime(s.timestampSec)}`)}" />` : ""}
          <div class="qa-sample-meta">
            <button type="button" class="btn seek-btn" data-seek="${esc(String(s.timestampSec))}">@ ${esc(fmtTime(s.timestampSec))} · ${esc(s.sceneId || "global")}</button>
            <span class="pill">${esc(s.visualType || "video")}</span>
          </div>
          <div class="qa-sample-metrics">
            <span class="pill">Luma ${esc(String(s.meanLuma ?? "-"))}</span>
            <span class="pill">Mot ${esc(String(s.motionMeanDiff ?? "-"))}</span>
            <span class="pill">${esc(String(s.rmsDb ?? "-"))} dB</span>
          </div>
          <div class="qa-sample-context">${esc(String(spoken).slice(0, 120))}</div>
        </div>`;
      })
      .join("");
  }

  async function loadQaReport() {
    const p = state.currentProject;
    if (!p) return renderQaReport(null);
    const q = state.currentRevision ? `?revision=${encodeURIComponent(state.currentRevision)}` : "";
    const out = await api(`/api/projects/${encodeURIComponent(p.id)}/qa${q}`);
    renderQaReport(out.qa || null);
  }

  async function loadVideoGraph() {
    if (!state.currentProject) {
      state.graphData = null;
      state.graphResolved = null;
      state.graphAudit = null;
      renderVideoGraph();
      return;
    }
    const out = await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/graph`);
    state.graphData = out.graph || null;
    state.graphResolved = out.resolved || null;
    state.graphAudit = out.audit || null;
    const nodes = (state.graphData && state.graphData.nodes) || [];
    if (!state.selectedGraphNodeId || !nodes.some((n) => n.id === state.selectedGraphNodeId)) {
      state.selectedGraphNodeId = nodes[0] ? nodes[0].id : "";
    }
    renderVideoGraph();
  }

  async function saveVideoGraph(nextGraph = state.graphData) {
    if (!state.currentProject || !nextGraph) return;
    const out = await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/graph`, {
      method: "PUT",
      body: JSON.stringify(nextGraph),
    });
    state.graphData = out.graph;
    state.graphResolved = out.resolved;
    state.graphAudit = out.audit;
    renderVideoGraph();
    showToast(`Saved Story Graph (${out.audit ? out.audit.score : 0}/100)`);
  }

  async function rebuildVideoGraph() {
    if (!state.currentProject) return;
    const out = await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/graph/rebuild`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    state.graphData = out.graph;
    state.graphResolved = out.resolved;
    state.graphAudit = out.audit;
    const nodes = (state.graphData && state.graphData.nodes) || [];
    if (!nodes.some((n) => n.id === state.selectedGraphNodeId)) {
      state.selectedGraphNodeId = nodes[0] ? nodes[0].id : "";
    }
    renderVideoGraph();
    showToast("Refreshed Story Graph from storyboard");
  }

  async function searchFederation(query) {
    const out = await api(`/api/graph/federation/search?q=${encodeURIComponent(query || "")}`);
    state.graphFedResults = out.nodes || [];
    renderGraphFederation();
  }

  function renderGraphFederation() {
    const g = state.graphData;
    const links = (g && g.federation && g.federation.links) || [];
    $("graph-fed-links").innerHTML = links.length
      ? links
          .map(
            (l) => `<span class="graph-fed-pill" title="${esc(l.targetNodeId)}">
              <span>${esc(l.targetLabel || l.targetNodeId)} (${esc(l.edgeType || "FEDERATES_WITH")})</span>
              <button type="button" class="graph-fed-unlink" data-unlink-target="${esc(l.targetNodeId)}" aria-label="Unlink ${esc(l.targetLabel || l.targetNodeId)}">×</button>
            </span>`
          )
          .join("")
      : `<span class="muted-label">No main-graph links yet — search below to link Pocket Cloud entities.</span>`;

    const hits = state.graphFedResults || [];
    $("graph-fed-results").innerHTML = hits
      .map(
        (h) => `<div class="graph-fed-hit">
          <span><strong>${esc(h.label || h.id)}</strong> <span class="muted-label">${esc(h.id)} (${esc(h.type)})</span></span>
          <button type="button" class="btn" data-link-id="${esc(h.id)}" data-link-label="${esc(h.label || h.id)}" data-link-type="${esc(h.type || "entity")}">+ Link</button>
        </div>`
      )
      .join("");
  }

  function renderGraphSvg() {
    const wrap = $("graph-svg-wrap");
    const g = state.graphData;
    const nodes = (g && g.nodes) || [];
    const edges = (g && g.edges) || [];
    if (!nodes.length) {
      wrap.innerHTML = `<div class="empty-stage">Story graph has no nodes yet. Click Auto-Refresh Graph to derive nodes from storyboard scenes.</div>`;
      return;
    }

    const lanes = [
      { title: "Spoken Cues", x: 14, match: (t) => t === "cue" },
      { title: "Actors & Zones", x: 212, match: (t) => t === "actor" || t === "zone" },
      { title: "Actions & Props", x: 410, match: (t) => t === "action" || t === "prop" },
      { title: "SFX & Facts", x: 608, match: (t) => t === "sfx" || t === "fact" },
    ];
    const buckets = [[], [], [], []];
    for (const n of nodes) {
      const idx = lanes.findIndex((l) => l.match(n.type));
      buckets[idx >= 0 ? idx : 3].push(n);
    }

    const nodeW = 172;
    const nodeH = 46;
    const rowGap = 14;
    const topY = 44;
    const maxRows = Math.max(1, ...buckets.map((b) => b.length));
    const svgH = Math.max(260, topY + maxRows * (nodeH + rowGap) + 18);

    const pos = new Map();
    buckets.forEach((list, colIdx) => {
      const lx = lanes[colIdx].x + 8;
      list.forEach((n, rowIdx) => {
        pos.set(n.id, {
          x: lx,
          y: topY + rowIdx * (nodeH + rowGap),
          cx: lx + nodeW / 2,
          cy: topY + rowIdx * (nodeH + rowGap) + nodeH / 2,
        });
      });
    });

    const sel = state.selectedGraphNodeId;
    const neighbors = new Set(sel ? [sel] : []);
    if (sel) {
      for (const e of edges) {
        if (e.from === sel) neighbors.add(e.to);
        if (e.to === sel) neighbors.add(e.from);
      }
    }

    const laneSvg = lanes
      .map(
        (l) =>
          `<rect class="graph-lane-bg" x="${l.x}" y="8" width="188" height="${svgH - 16}" rx="8" />` +
          `<text class="graph-lane-title" x="${l.x + 10}" y="28">${esc(l.title)}</text>`
      )
      .join("");

    const edgeSvg = edges
      .map((e) => {
        const a = pos.get(e.from);
        const b = pos.get(e.to);
        if (!a || !b) return "";
        const isRel = !sel || e.from === sel || e.to === sel;
        const cls = `graph-edge${sel ? (e.from === sel || e.to === sel ? " active" : " dimmed") : ""}`;
        const x1 = a.x <= b.x ? a.x + nodeW : a.x;
        const x2 = a.x <= b.x ? b.x : b.x + nodeW;
        const mx = (x1 + x2) / 2;
        const d = `M ${x1} ${a.cy} C ${mx} ${a.cy}, ${mx} ${b.cy}, ${x2} ${b.cy}`;
        const lbl = isRel && sel ? `<text class="graph-edge-label" x="${mx - 22}" y="${(a.cy + b.cy) / 2 - 4}">${esc(e.type)}</text>` : "";
        return `<path class="${cls}" d="${d}"><title>${esc(`${e.from} -[${e.type}]-> ${e.to}`)}</title></path>${lbl}`;
      })
      .join("");

    const resNodes = (state.graphResolved && state.graphResolved.resolvedNodes) || {};
    const nodeSvg = nodes
      .map((n) => {
        const p = pos.get(n.id);
        if (!p) return "";
        const t = resNodes[n.id];
        const timeStr = t && Number.isFinite(t.globalSec) ? ` · ${t.globalSec.toFixed(1)}s` : "";
        const titleTxt = n.label.length > 22 ? `${n.label.slice(0, 21)}…` : n.label;
        const subTxt = `${n.sceneId || "*"}${timeStr}`;
        const isSel = n.id === sel;
        const isDim = Boolean(sel && !neighbors.has(n.id));
        const cls = `graph-node graph-node-${esc(n.type)}${isSel ? " selected" : ""}${isDim ? " dimmed" : ""}`;
        return `<g class="${cls}" data-node-id="${esc(n.id)}">
          <rect x="${p.x}" y="${p.y}" width="${nodeW}" height="${nodeH}" />
          <text class="graph-node-title" x="${p.x + 10}" y="${p.y + 19}">${esc(titleTxt)}</text>
          <text class="graph-node-sub" x="${p.x + 10}" y="${p.y + 35}">${esc(subTxt.slice(0, 26))}</text>
        </g>`;
      })
      .join("");

    wrap.innerHTML = `<svg class="graph-svg" viewBox="0 0 810 ${esc(svgH)}" role="img" aria-label="Per-video federated Story Knowledge Graph">${[laneSvg, edgeSvg, nodeSvg].join("")}</svg>`;
  }

  function renderGraphInspector() {
    const box = $("graph-inspector");
    const g = state.graphData;
    const nodes = (g && g.nodes) || [];
    const edges = (g && g.edges) || [];
    const node = nodes.find((n) => n.id === state.selectedGraphNodeId);
    if (!node) {
      box.innerHTML = `<h3>Node &amp; Edge Inspector</h3><p class="muted-label">Click any node in the Story Graph above to inspect timing, properties, and connections.</p>`;
      return;
    }

    const resInfo = state.graphResolved && state.graphResolved.resolvedNodes ? state.graphResolved.resolvedNodes[node.id] : null;
    const timingHtml =
      resInfo && Number.isFinite(resInfo.globalSec)
        ? `<div class="graph-toolbar">
             <span class="pill ok">Global ${esc(resInfo.globalSec.toFixed(2))}s · Scene ${esc(resInfo.localSec.toFixed(2))}s (${esc(resInfo.matched ? "Whisper locked" : "Fallback")})</span>
             <button id="graph-jump-btn" class="btn btn-sky" type="button" data-sec="${esc(String(resInfo.globalSec))}">▶ Jump to Moment</button>
           </div>`
        : "";

    const attrs = node.attrs || {};
    let extraField = "";
    if (node.type === "cue") {
      extraField = `<div class="graph-form-row">
        <label for="graph-edit-keyword">Spoken Keyword Trigger</label>
        <input id="graph-edit-keyword" type="text" value="${esc(attrs.keyword || "")}" />
      </div>`;
    } else if (node.type === "action") {
      extraField = `<div class="graph-form-row">
        <label for="graph-edit-prog">Fallback Beat (0–1)</label>
        <input id="graph-edit-prog" type="number" step="0.05" min="0" max="1" value="${esc(String(attrs.defaultProg !== undefined ? attrs.defaultProg : 0.5))}" />
      </div>`;
    } else if (node.type === "sfx") {
      const snd = attrs.sound || "pop";
      extraField = `<div class="graph-form-row">
        <label for="graph-edit-sound">SFX Sound &amp; Gain (dB)</label>
        <div class="graph-fed-row">
          <select id="graph-edit-sound" aria-label="SFX sound type">
            ${["pop", "whoosh", "chime", "click", "hop", "hum"].map((s) => `<option value="${s}"${s === snd ? " selected" : ""}>${s}</option>`).join("")}
          </select>
          <input id="graph-edit-gain" type="number" step="1" min="-36" max="0" value="${esc(String(attrs.gainDb !== undefined ? attrs.gainDb : -18))}" aria-label="SFX gain dB" />
        </div>
      </div>`;
    }

    const relEdges = edges.filter((e) => e.from === node.id || e.to === node.id);
    const edgeItems = relEdges.length
      ? relEdges
          .map(
            (e) => `<div class="graph-edge-item">
              <span>${esc(e.from)} <strong>-[${esc(e.type)}]-&gt;</strong> ${esc(e.to)}</span>
              <button type="button" class="graph-fed-unlink" data-del-edge="${esc(`${e.from}|${e.type}|${e.to}`)}" aria-label="Remove edge">×</button>
            </div>`
          )
          .join("")
      : `<div class="muted-label">No relationships wired to this node yet.</div>`;

    const otherNodes = nodes.filter((n) => n.id !== node.id);
    const edgeOptList = ["TRIGGERS", "ACTS_ON", "PLAYS_SFX", "MENTIONS", "CAUSES", "OCCUPIES_ZONE", "APPEARS_IN"].map(
      (et) => `<option value="${et}">${et}</option>`
    );
    const targetOptList = otherNodes.map((n) => `<option value="${esc(n.id)}">[${esc(n.type)}] ${esc(n.label)}</option>`);

    box.innerHTML = `
      <h3>${esc(node.type.toUpperCase())}: ${esc(node.id)}</h3>
      ${timingHtml}
      <div class="graph-form-grid">
        <div class="graph-form-row">
          <label for="graph-edit-label">Display Label</label>
          <input id="graph-edit-label" type="text" value="${esc(node.label)}" />
        </div>
        ${[extraField].join("")}
      </div>
      <div class="scene-actions-row">
        <button id="graph-node-save-btn" class="btn btn-sky" type="button">Apply &amp; Save Node</button>
      </div>
      <div class="graph-edge-list">${edgeItems}</div>
      <div class="graph-fed-row">
        <select id="graph-new-edge-type" aria-label="New edge type">${edgeOptList.join("")}</select>
        <select id="graph-new-edge-to" aria-label="New edge target node">${targetOptList.join("")}</select>
        <button id="graph-add-edge-btn" class="btn" type="button">+ Link</button>
      </div>
    `;
  }

  function renderGraphAudit() {
    const list = $("graph-audit-list");
    const a = state.graphAudit;
    if (!a) {
      list.innerHTML = `<div class="muted-label">No graph audit loaded yet.</div>`;
      return;
    }
    const checks = a.checks || [];
    list.innerHTML = checks.length
      ? checks
          .map(
            (c) => `<div class="audit-check ${esc(c.severity)}">
              <div class="audit-check-head">
                <span class="pill ${c.severity === "fail" ? "fail" : "warn"}">${esc(c.severity.toUpperCase())} · ${esc(c.scope || "graph")}</span>
                <span class="muted-label">${esc(c.category || "")}</span>
              </div>
              <div>${esc(c.message)}</div>
            </div>`
          )
          .join("")
      : `<div class="audit-check"><div class="audit-check-head"><span class="pill ok">PASS</span><span>100% Coherent</span></div><div>Every spoken cue, actor, action, prop, SFX event, and Pocket Cloud link interrelates cleanly.</div></div>`;
  }

  function renderVideoGraph() {
    const g = state.graphData;
    const a = state.graphAudit;
    const pill = $("graph-score-pill");
    if (!g || !a) {
      pill.textContent = "Graph: —";
      pill.className = "pill";
      $("graph-stats-label").textContent = "Select a project to inspect how spoken cues, characters, actions, props, and SFX interrelate.";
      renderGraphFederation();
      renderGraphSvg();
      renderGraphInspector();
      renderGraphAudit();
      return;
    }
    pill.textContent = `Coherence ${a.score}/100`;
    pill.className = `pill ${a.passed ? "ok" : a.failCount > 0 ? "fail" : "warn"}`;
    const st = a.stats || {};
    $("graph-stats-label").textContent = `${st.nodeCount || 0} nodes · ${st.edgeCount || 0} edges · ${st.sfxEventCount || 0} synced SFX · ${st.federationCount || 0} KG link${st.federationCount === 1 ? "" : "s"}`;
    renderGraphFederation();
    renderGraphSvg();
    renderGraphInspector();
    renderGraphAudit();
  }

  async function loadAuditReport() {
    const p = state.currentProject;
    if (!p) return renderAuditReport(null);
    const q = state.currentRevision ? `?revision=${encodeURIComponent(state.currentRevision)}` : "";
    const out = await api(`/api/projects/${encodeURIComponent(p.id)}/audit${q}`);
    renderAuditReport(out.audit || out.preflight || null);
  }

  function renderTimeline() {
    const tl = activeTimeline();
    const strip = $("timeline-strip");
    if (!tl.length) {
      strip.innerHTML = "";
      return;
    }
    const cur = $("video-player").currentTime || 0;
    strip.innerHTML = tl
      .map((seg) => {
        const isActive = cur >= seg.startSec && cur < seg.endSec;
        return `<button type="button" class="tl-seg${isActive ? " active" : ""}" data-seek="${esc(String(seg.startSec))}" data-scene="${esc(seg.sceneId)}">
          <strong>${esc(seg.sceneId)}</strong><br/>${esc(fmtTime(seg.startSec))} · ${esc(seg.visualType)}
        </button>`;
      })
      .join("");
  }

  function renderFeedbackList() {
    const p = state.currentProject;
    const list = $("feedback-list");
    if (!p || !Array.isArray(p.feedback) || !p.feedback.length) {
      list.innerHTML = `<div class="mini-item muted-label">Watch the video and add timestamped notes on anything you want changed.</div>`;
      return;
    }
    list.innerHTML = p.feedback
      .slice()
      .reverse()
      .map((f) => {
        const cls = f.status === "applied" ? "fb-item applied" : "fb-item";
        return `<div class="${cls}">
          <div class="fb-meta">
            <button type="button" class="btn seek-btn" data-seek="${esc(String(f.timestampSec))}">@ ${esc(fmtTime(f.timestampSec))} · ${esc(f.sceneId || "global")}</button>
            <div>
              ${f.source === "qa-agent" ? `<span class="pill qa-pill">QA</span>` : ""}
              <span class="pill">${esc(f.status)}</span>
              <button type="button" class="btn del-fb-btn" data-id="${esc(f.id)}">✕</button>
            </div>
          </div>
          <div>${esc(f.text)}</div>
        </div>`;
      })
      .join("");
    if (window.PocketUI && window.PocketUI.motion) {
      window.PocketUI.motion.stagger(list, ":scope > .fb-item", { cap: 8 });
    }
  }

  function extractSceneEmotions(text, fallbackEmotion) {
    const out = [];
    const re = /\[([^\]]+)\]/g;
    let m;
    while ((m = re.exec(String(text || ""))) !== null) {
      const tok = m[1].trim().toLowerCase().split(/\s+/)[0];
      if (["excited", "hype", "passionate", "warm", "curious", "serious", "sad", "calm", "whisper", "skeptical", "happy", "fire"].includes(tok)) {
        if (!out.includes(tok)) out.push(tok);
      }
    }
    if (!out.length && fallbackEmotion) out.push(fallbackEmotion);
    return out;
  }

  function renderScenesList() {
    const p = state.currentProject;
    const list = $("scenes-list");
    const scenes = p && p.storyboard && Array.isArray(p.storyboard.scenes) ? p.storyboard.scenes : [];
    $("scene-summary").textContent = `${scenes.length} scene${scenes.length === 1 ? "" : "s"}`;
    if (!scenes.length) {
      list.innerHTML = `<div class="mini-item muted-label">No scenes yet.</div>`;
      return;
    }
    const tl = activeTimeline();
    list.innerHTML = scenes
      .map((sc, idx) => {
        const seg = tl.find((t) => t.sceneId === sc.id);
        const durTxt = seg ? `${seg.durationSec.toFixed(1)}s` : "—";
        const emotions = extractSceneEmotions(sc.narration, sc.emotion);
        const emoHtml = emotions.length
          ? `<div class="scene-tags">${emotions.map((em) => `<span class="emo-pill">${esc(em)}</span>`).join("")}</div>`
          : "";
        return `<div class="scene-item" data-scene-wrap="${esc(sc.id)}">
          <div class="scene-meta">
            <strong>#${idx + 1} ${esc(sc.id)}</strong>
            <div class="scene-actions-row">
              <span class="pill">${esc(sc.visual && sc.visual.type ? sc.visual.type : "motion-html")} · ${esc(durTxt)}</span>
              <button type="button" class="btn btn-sm btn-sky edit-anim-scene-btn" data-scene="${esc(sc.id)}">Animate</button>
              <button type="button" class="btn btn-sm edit-scene-btn" data-scene="${esc(sc.id)}">Script</button>
              <button type="button" class="btn btn-sm btn-ghost reroll-btn" data-scene="${esc(sc.id)}">Re-roll</button>
            </div>
          </div>
          ${emoHtml}
          <div class="scene-narration">${esc(sc.narration)}</div>
          <div class="scene-edit-box" data-edit-for="${esc(sc.id)}" hidden>
            <textarea class="scene-script-input" rows="3" aria-label="Edit narration with inline emotion tags for ${esc(sc.id)}">${esc(sc.narration)}</textarea>
            <div class="scene-actions-row">
              <button type="button" class="btn btn-sky save-scene-script-btn" data-scene="${esc(sc.id)}">Save Script &amp; Re-render</button>
            </div>
          </div>
        </div>`;
      })
      .join("");
    if (window.PocketUI && window.PocketUI.motion) {
      window.PocketUI.motion.stagger(list, ":scope > .scene-item", { cap: 8 });
    }
  }

  async function refreshVoices() {
    try {
      const [health, voices] = await Promise.all([api("/api/voices/health"), api("/api/voices")]);
      state.voices = voices;
      const pill = $("gpu-pill");
      if (health.clone && health.clone.ok) {
        const count = voices.cloned.length;
        pill.textContent = `GPU ready (${count})`;
        pill.title = `Clone GPU: ${health.clone.gpuName || "Ready"} (${count} voice${count === 1 ? "" : "s"})`;
        pill.className = "pill ok vs-menu-meta";
      } else {
        pill.textContent = "Kokoro only";
        pill.title = "Clone GPU offline — using Kokoro baseline";
        pill.className = "pill warn vs-menu-meta";
      }
      populateVoiceSelects();
    } catch {
      $("gpu-pill").textContent = "Offline";
      $("gpu-pill").className = "pill warn vs-menu-meta";
    }
  }

  function populateVoiceSelects() {
    const clonedOpts = (state.voices.cloned || []).map((v) => ({
      id: v.id,
      label: `[Cloned] ${v.name || v.id}`,
    }));
    const kokoroOpts = (state.voices.kokoro || []).slice(0, 14).map((v) => ({
      id: v.id,
      label: `[Kokoro] ${v.name || v.id}`,
    }));
    const all = [...clonedOpts, ...kokoroOpts];
    const html = all.length
      ? all.map((v) => `<option value="${esc(v.id)}">${esc(v.label)}</option>`).join("")
      : `<option value="am_michael">[Kokoro] am_michael</option>`;

    $("new-voice-id").innerHTML = html;
    $("test-voice-select").innerHTML = html;

    const listEl = $("cloned-voices-list");
    listEl.innerHTML = clonedOpts.length
      ? (state.voices.cloned || [])
          .map(
            (v) => `<div class="mini-item fb-meta">
              <span><strong>${esc(v.name || v.id)}</strong> (${esc(String(v.durationSec || 0))}s)</span>
              <button type="button" class="btn del-voice-btn" data-id="${esc(v.id)}">Delete</button>
            </div>`
          )
          .join("")
      : `<div class="mini-item muted-label">No cloned voice enrolled yet. Record 10–15 seconds above!</div>`;
  }

  async function loadProjects(selectId = null) {
    const data = await api("/api/projects");
    state.projects = data.projects || [];
    const targetId = selectId || (state.currentProject && state.currentProject.id) || (state.projects[0] && state.projects[0].id);
    if (targetId) {
      await loadProject(targetId);
    } else {
      state.currentProject = null;
      renderProjectSelector();
      renderStage();
    }
  }

  async function loadProject(projectId) {
    const data = await api(`/api/projects/${encodeURIComponent(projectId)}`);
    state.currentProject = data.project;
    state.currentRevision = data.project.latestBuild ? data.project.latestBuild.revision : "";
    renderProjectSelector();
    renderStage();
  }

  async function triggerBuild(quality) {
    if (!state.currentProject) return showToast("Select or create a project first");
    const pb = $("build-progress");
    pb.hidden = false;
    $("build-progress-fill").style.width = "8%";
    $("build-progress-text").textContent = `Starting ${quality} build…`;
    try {
      const data = await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/build`, {
        method: "POST",
        body: JSON.stringify({ quality }),
      });
      state.currentRevision = data.build.revision;
      await loadProject(state.currentProject.id);
      showToast(`Built ${data.build.revision} in ${(data.build.renderMs / 1000).toFixed(1)}s`);
    } catch (err) {
      showToast(`Build failed: ${err.message}`);
    } finally {
      pb.hidden = true;
    }
  }

  function streamAgyRun(runId) {
    const wrap = $("agy-log-wrap");
    const log = $("agy-log");
    wrap.hidden = false;
    log.textContent = "Connecting to AGY Director…\n";
    $("agy-status-text").textContent = `AGY Run ${runId} active…`;
    const es = new EventSource(`./api/agy/runs/${encodeURIComponent(runId)}/stream`);
    es.onmessage = async (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.text || msg.delta) log.textContent += msg.text || msg.delta;
        else if (msg.status) log.textContent += `\n[${msg.status}]\n`;
        log.scrollTop = log.scrollHeight;
        if (msg.done || msg.status === "completed" || msg.status === "failed") {
          es.close();
          $("agy-status-text").textContent = msg.status === "failed" ? "AGY run failed" : "AGY revision complete";
          if (state.currentProject) await loadProject(state.currentProject.id);
        }
      } catch {}
    };
    es.onerror = () => {
      es.close();
      $("agy-status-text").textContent = "AGY stream closed";
      if (state.currentProject) loadProject(state.currentProject.id).catch(() => {});
    };
  }

  // Encode Float32 PCM chunks from AudioContext into clean 16-bit WAV
  function encodeWavFromChunks(chunks, sampleRate) {
    let totalLen = 0;
    for (const c of chunks) totalLen += c.length;
    const buffer = new ArrayBuffer(44 + totalLen * 2);
    const view = new DataView(buffer);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + totalLen * 2, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, totalLen * 2, true);
    let offset = 44;
    for (const c of chunks) {
      for (let i = 0; i < c.length; i++) {
        const s = Math.max(-1, Math.min(1, c[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
      }
    }
    return new Blob([buffer], { type: "audio/wav" });
  }

  function arrayBufferToBase64(ab) {
    const bytes = new Uint8Array(ab);
    let bin = "";
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(bin);
  }

  function bindEvents() {
    $("project-select").addEventListener("change", (e) => {
      if (e.target.value) loadProject(e.target.value);
    });
    $("rev-select").addEventListener("change", (e) => {
      state.currentRevision = e.target.value;
      renderStage();
    });

    const tabsTrack = $("auto-stage-tabs");
    if (tabsTrack) {
      tabsTrack.querySelectorAll("[data-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const tab = btn.dataset.tab;
          activateStageTab(tab);
          if (tab === "pipeline") loadPipelineDashboard().catch(() => {});
          if (tab === "audit") {
            loadAuditReport().catch(() => {});
            loadQaReport().catch(() => {});
          }
          if (tab === "graph") loadVideoGraph().catch(() => {});
        });
      });
    }

    $("graph-rebuild-btn").addEventListener("click", () => rebuildVideoGraph().catch((e) => showToast(e.message)));
    $("graph-save-btn").addEventListener("click", () => saveVideoGraph().catch((e) => showToast(e.message)));
    $("graph-fed-search-btn").addEventListener("click", () => searchFederation($("graph-fed-search").value).catch((e) => showToast(e.message)));
    $("graph-fed-search").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        searchFederation($("graph-fed-search").value).catch((err) => showToast(err.message));
      }
    });

    $("graph-fed-links").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-unlink-target]");
      if (!btn || !state.graphData) return;
      const targetId = btn.dataset.unlinkTarget;
      const links = ((state.graphData.federation && state.graphData.federation.links) || []).filter(
        (l) => l.targetNodeId !== targetId
      );
      state.graphData.federation = { ...(state.graphData.federation || {}), links };
      saveVideoGraph().catch((err) => showToast(err.message));
    });

    $("graph-fed-results").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-link-id]");
      if (!btn || !state.graphData) return;
      const targetNodeId = btn.dataset.linkId;
      const targetLabel = btn.dataset.linkLabel || targetNodeId;
      const targetType = btn.dataset.linkType || "entity";
      const existing = (state.graphData.federation && state.graphData.federation.links) || [];
      if (!existing.some((l) => l.targetNodeId === targetNodeId)) {
        existing.push({
          localNodeId: `project:${state.graphData.projectId}`,
          targetNodeId,
          targetLabel,
          targetType,
          edgeType: "FEDERATES_WITH",
        });
      }
      state.graphData.federation = { ...(state.graphData.federation || {}), links: existing };
      saveVideoGraph().catch((err) => showToast(err.message));
    });

    $("graph-svg-wrap").addEventListener("click", (e) => {
      const g = e.target.closest("[data-node-id]");
      if (!g) return;
      state.selectedGraphNodeId = g.dataset.nodeId;
      renderGraphSvg();
      renderGraphInspector();
    });

    $("graph-inspector").addEventListener("click", (e) => {
      const jumpBtn = e.target.closest("#graph-jump-btn");
      if (jumpBtn) {
        const sec = parseFloat(jumpBtn.dataset.sec || "0");
        activateStageTab("player");
        const vid = $("video-player");
        if (Number.isFinite(sec)) {
          vid.currentTime = Math.max(0, sec);
          vid.play().catch(() => {});
        }
        return;
      }

      const saveNodeBtn = e.target.closest("#graph-node-save-btn");
      if (saveNodeBtn && state.graphData) {
        const node = (state.graphData.nodes || []).find((n) => n.id === state.selectedGraphNodeId);
        if (!node) return;
        const labelEl = $("graph-edit-label");
        if (labelEl && labelEl.value.trim()) node.label = labelEl.value.trim();
        node.attrs = node.attrs || {};
        const kwEl = $("graph-edit-keyword");
        if (kwEl) node.attrs.keyword = kwEl.value.trim();
        const progEl = $("graph-edit-prog");
        if (progEl && progEl.value !== "") {
          const pv = Number(progEl.value);
          if (Number.isFinite(pv)) node.attrs.defaultProg = Math.min(1, Math.max(0, pv));
        }
        const sndEl = $("graph-edit-sound");
        if (sndEl) node.attrs.sound = sndEl.value;
        const gainEl = $("graph-edit-gain");
        if (gainEl && gainEl.value !== "") {
          const gv = Number(gainEl.value);
          if (Number.isFinite(gv)) node.attrs.gainDb = gv;
        }
        saveVideoGraph().catch((err) => showToast(err.message));
        return;
      }

      const addEdgeBtn = e.target.closest("#graph-add-edge-btn");
      if (addEdgeBtn && state.graphData) {
        const typeEl = $("graph-new-edge-type");
        const toEl = $("graph-new-edge-to");
        const fromId = state.selectedGraphNodeId;
        const toId = toEl ? toEl.value : "";
        const edgeType = typeEl ? typeEl.value : "MENTIONS";
        if (!fromId || !toId || fromId === toId) return;
        state.graphData.edges = state.graphData.edges || [];
        if (!state.graphData.edges.some((ed) => ed.from === fromId && ed.to === toId && ed.type === edgeType)) {
          state.graphData.edges.push({ from: fromId, to: toId, type: edgeType });
        }
        saveVideoGraph().catch((err) => showToast(err.message));
        return;
      }

      const delEdgeBtn = e.target.closest("[data-del-edge]");
      if (delEdgeBtn && state.graphData) {
        const [from, type, to] = String(delEdgeBtn.dataset.delEdge || "").split("|");
        state.graphData.edges = (state.graphData.edges || []).filter(
          (ed) => !(ed.from === from && ed.type === type && ed.to === to)
        );
        saveVideoGraph().catch((err) => showToast(err.message));
      }
    });

    $("run-audit-btn").addEventListener("click", async () => {
      if (!state.currentProject) return;
      const btn = $("run-audit-btn");
      btn.disabled = true;
      try {
        showToast("Running consistency audit…");
        const out = await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/audit`, {
          method: "POST",
          body: JSON.stringify({ revision: state.currentRevision || undefined }),
        });
        renderAuditReport(out.audit);
        showToast(`Audit: ${out.audit.score}/100 (${out.audit.grade})`);
      } catch (err) {
        showToast(`Audit failed: ${err.message}`);
      } finally {
        btn.disabled = false;
      }
    });

    async function triggerRandomQa({ launchAgent = false } = {}) {
      if (!state.currentProject) return;
      const btn = launchAgent ? $("run-qa-agent-btn") : $("run-qa-btn");
      btn.disabled = true;
      try {
        showToast(launchAgent ? "Sampling video & launching AI QA Agent…" : "Running random-sampling QA…");
        const out = await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/qa`, {
          method: "POST",
          body: JSON.stringify({
            revision: state.currentRevision || undefined,
            pipeFeedback: true,
            launchAgent,
          }),
        });
        renderQaReport(out.qa);
        await loadProject(state.currentProject.id);
        const pipedLen = (out.pipedNotes || []).length;
        showToast(
          `QA: ${out.qa.score}/100 (${out.qa.verdict})${pipedLen ? ` · ${pipedLen} note(s) piped` : ""}`
        );
        if (out.agyQaRun && out.agyQaRun.runId) {
          streamAgyRun(out.agyQaRun.runId);
        }
      } catch (err) {
        showToast(`QA failed: ${err.message}`);
      } finally {
        btn.disabled = false;
      }
    }

    $("run-qa-btn").addEventListener("click", () => triggerRandomQa({ launchAgent: false }));
    $("run-qa-agent-btn").addEventListener("click", () => triggerRandomQa({ launchAgent: true }));

    $("qa-samples-grid").addEventListener("click", (e) => {
      const seek = e.target.closest(".seek-btn");
      if (!seek) return;
      const sec = parseFloat(seek.dataset.seek || "0");
      activateStageTab("player");
      if (Number.isFinite(sec)) {
        video.currentTime = Math.max(0, sec);
        video.pause();
      }
    });

    $("build-draft-btn").addEventListener("click", () => triggerBuild("draft"));
    $("build-final-btn").addEventListener("click", () => triggerBuild("final"));

    const video = $("video-player");
    video.addEventListener("timeupdate", () => {
      const t = video.currentTime || 0;
      const sc = sceneAtTime(t);
      $("current-time-pill").textContent = `${fmtTime(t)} · ${sc ? sc.sceneId : "—"}`;
      document.querySelectorAll(".tl-seg").forEach((seg) => {
        const s0 = parseFloat(seg.dataset.seek || "0");
        const isHit = sc && seg.dataset.scene === sc.sceneId && Math.abs(s0 - sc.startSec) < 0.05;
        seg.classList.toggle("active", Boolean(isHit));
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "n" || e.key === "N") {
        const tag = document.activeElement && document.activeElement.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        e.preventDefault();
        video.pause();
        $("feedback-input").focus();
      }
    });

    $("timeline-strip").addEventListener("click", (e) => {
      const btn = e.target.closest(".tl-seg");
      if (!btn) return;
      video.currentTime = parseFloat(btn.dataset.seek || "0");
      video.play().catch(() => {});
    });

    $("feedback-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.currentProject) return;
      const text = $("feedback-input").value.trim();
      if (!text) return;
      const ts = video.currentTime || 0;
      const sc = sceneAtTime(ts);
      await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/feedback`, {
        method: "POST",
        body: JSON.stringify({
          timestampSec: ts,
          sceneId: sc ? sc.sceneId : "",
          sceneOffsetSec: sc ? Math.max(0, ts - sc.startSec) : 0,
          text,
        }),
      });
      $("feedback-input").value = "";
      await loadProject(state.currentProject.id);
      showToast("Feedback note queued");
    });

    $("feedback-list").addEventListener("click", async (e) => {
      const seek = e.target.closest(".seek-btn");
      if (seek) {
        video.currentTime = parseFloat(seek.dataset.seek || "0");
        video.pause();
        return;
      }
      const del = e.target.closest(".del-fb-btn");
      if (del && state.currentProject) {
        await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/feedback/${encodeURIComponent(del.dataset.id)}`, {
          method: "DELETE",
        });
        await loadProject(state.currentProject.id);
      }
    });

    $("scenes-list").addEventListener("click", async (e) => {
      const animBtn = e.target.closest(".edit-anim-scene-btn");
      if (animBtn && state.currentProject) {
        const sid = animBtn.dataset.scene;
        openManualEditor({ sceneId: sid, sec: 0 });
        return;
      }
      const editBtn = e.target.closest(".edit-scene-btn");
      if (editBtn) {
        const box = document.querySelector(`.scene-edit-box[data-edit-for="${editBtn.dataset.scene}"]`);
        if (box) box.hidden = !box.hidden;
        return;
      }
      const saveBtn = e.target.closest(".save-scene-script-btn");
      if (saveBtn && state.currentProject && state.currentProject.storyboard) {
        const sid = saveBtn.dataset.scene;
        const wrap = document.querySelector(`[data-scene-wrap="${sid}"]`);
        const ta = wrap && wrap.querySelector(".scene-script-input");
        if (!ta) return;
        saveBtn.disabled = true;
        try {
          const nextSb = JSON.parse(JSON.stringify(state.currentProject.storyboard));
          const target = (nextSb.scenes || []).find((s) => s.id === sid);
          if (!target) throw new Error("Scene not found");
          target.narration = ta.value.trim();
          await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/storyboard`, {
            method: "PUT",
            body: JSON.stringify({ storyboard: nextSb }),
          });
          showToast(`Saved script for ${sid}, building…`);
          await triggerBuild("draft");
        } catch (err) {
          showToast(`Save failed: ${err.message}`);
        } finally {
          saveBtn.disabled = false;
        }
        return;
      }
      const rr = e.target.closest(".reroll-btn");
      if (!rr || !state.currentProject) return;
      rr.disabled = true;
      try {
        showToast(`Re-rolling voice take for ${rr.dataset.scene}…`);
        const out = await api(
          `/api/projects/${encodeURIComponent(state.currentProject.id)}/scenes/${encodeURIComponent(rr.dataset.scene)}/reroll`,
          { method: "POST", body: JSON.stringify({ quality: "draft", rebuild: true }) }
        );
        if (out.build) state.currentRevision = out.build.revision;
        await loadProject(state.currentProject.id);
        showToast(`Re-rolled ${rr.dataset.scene}`);
      } catch (err) {
        showToast(`Re-roll failed: ${err.message}`);
      } finally {
        rr.disabled = false;
      }
    });

    $("apply-feedback-btn").addEventListener("click", async () => {
      if (!state.currentProject) return;
      try {
        const out = await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/agy/revise`, {
          method: "POST",
          body: JSON.stringify({}),
        });
        streamAgyRun(out.runId);
      } catch (err) {
        showToast(err.message);
      }
    });

    $("save-storyboard-btn").addEventListener("click", async () => {
      if (!state.currentProject) return;
      try {
        const parsed = JSON.parse($("storyboard-json-editor").value);
        await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/storyboard`, {
          method: "PUT",
          body: JSON.stringify({ storyboard: parsed }),
        });
        await loadProject(state.currentProject.id);
        showToast("Storyboard saved");
      } catch (err) {
        showToast(`Save failed: ${err.message}`);
      }
    });

    // New Project Modal
    $("new-project-btn").addEventListener("click", () => $("new-modal").showModal());
    $("close-new-modal").addEventListener("click", () => $("new-modal").close());

    async function createFromModal(launchAgy) {
      const title = $("new-title").value.trim();
      const ramble = $("new-ramble").value.trim();
      const format = $("new-format").value;
      const voiceMode = $("new-voice-mode").value;
      const voiceId = $("new-voice-id").value;
      if (!title) return showToast("Enter a video title/topic");
      const created = await api("/api/projects", {
        method: "POST",
        body: JSON.stringify({ title, topic: title, ramble, format, voiceMode, voiceId }),
      });
      $("new-modal").close();
      await loadProjects(created.project.id);
      if (launchAgy) {
        const run = await api(`/api/projects/${encodeURIComponent(created.project.id)}/agy/draft`, {
          method: "POST",
          body: JSON.stringify({ topic: title, ramble, format }),
        });
        streamAgyRun(run.runId);
      }
    }

    $("create-empty-btn").addEventListener("click", () => createFromModal(false).catch((e) => showToast(e.message)));
    $("new-project-form").addEventListener("submit", (e) => {
      e.preventDefault();
      createFromModal(true).catch((err) => showToast(err.message));
    });

    // Voice Cloning Modal
    $("voices-btn").addEventListener("click", async () => {
      $("voices-modal").showModal();
      await refreshVoices();
      const p = await api("/api/pronunciation");
      $("pronunciation-editor").value = JSON.stringify(p.pronunciation, null, 2);
    });
    $("close-voices-modal").addEventListener("click", () => $("voices-modal").close());

    $("mic-rec-btn").addEventListener("click", async () => {
      if (!state.recording) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 24000 });
        const src = ctx.createMediaStreamSource(stream);
        const proc = ctx.createScriptProcessor(4096, 1, 1);
        const chunks = [];
        proc.onaudioprocess = (ev) => chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
        src.connect(proc);
        proc.connect(ctx.destination);
        state.recCtx = { ctx, proc, src, stream, chunks };
        state.recording = true;
        $("mic-rec-btn").textContent = "■ Stop Recording";
        $("mic-rec-status").textContent = "Recording… speak clearly for 10–15s";
      } else {
        const { ctx, proc, src, stream, chunks } = state.recCtx;
        proc.disconnect();
        src.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        const sr = ctx.sampleRate || 24000;
        await ctx.close();
        state.recBlob = encodeWavFromChunks(chunks, sr);
        state.recording = false;
        $("mic-rec-btn").textContent = "● Record from Mic";
        $("mic-rec-status").textContent = `Captured ${(state.recBlob.size / 1024).toFixed(0)} KB WAV`;
      }
    });

    $("enroll-submit-btn").addEventListener("click", async () => {
      const file = $("enroll-file").files && $("enroll-file").files[0];
      const blob = file || state.recBlob;
      if (!blob) return showToast("Record from mic or choose an audio file first");
      const name = $("enroll-name").value.trim() || "My Voice";
      const transcript = $("enroll-transcript").value.trim();
      const ab = await blob.arrayBuffer();
      const ext = file && file.name.includes(".") ? "." + file.name.split(".").pop() : ".wav";
      showToast("Enrolling voice on local GPU…");
      await api("/api/voices", {
        method: "POST",
        body: JSON.stringify({ name, transcript, audioBase64: arrayBufferToBase64(ab), ext }),
      });
      await refreshVoices();
      showToast(`Enrolled voice '${name}'`);
    });

    $("cloned-voices-list").addEventListener("click", async (e) => {
      const btn = e.target.closest(".del-voice-btn");
      if (!btn) return;
      await api(`/api/voices/${encodeURIComponent(btn.dataset.id)}`, { method: "DELETE" });
      await refreshVoices();
      showToast(`Deleted voice ${btn.dataset.id}`);
    });

    $("test-voice-speed").addEventListener("input", (e) => {
      $("test-speed-val").textContent = `${Number(e.target.value || 1).toFixed(2)}x`;
    });
    $("test-voice-exag").addEventListener("input", (e) => {
      $("test-exag-val").textContent = `${Number(e.target.value || 0.85).toFixed(2)}`;
    });
    $("test-voice-pitch").addEventListener("input", (e) => {
      const v = Number(e.target.value || 0);
      $("test-pitch-val").textContent = `${v >= 0 ? "+" : ""}${v.toFixed(1)} st`;
    });
    $("test-tag-chips").addEventListener("click", (e) => {
      const btn = e.target.closest(".chip-btn");
      if (!btn) return;
      const ta = $("test-voice-text");
      const tag = btn.dataset.tag || "";
      const pos = Number.isInteger(ta.selectionStart) ? ta.selectionStart : ta.value.length;
      ta.value = `${ta.value.slice(0, pos)}${pos > 0 && !ta.value[pos - 1].match(/\s/) ? " " : ""}${tag} ${ta.value.slice(pos)}`.trimStart();
      ta.focus();
    });

    $("test-speak-btn").addEventListener("click", async () => {
      const sel = $("test-voice-select");
      const voiceId = sel.value;
      const optText = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].textContent : "";
      const mode = optText.startsWith("[Cloned]") ? "cloned" : "kokoro";
      const text = $("test-voice-text").value.trim();
      const speed = parseFloat($("test-voice-speed").value) || 1.0;
      const engine = $("test-voice-engine").value;
      const emotion = $("test-voice-emotion").value;
      const exaggeration = parseFloat($("test-voice-exag").value);
      const pitchSemitones = parseFloat($("test-voice-pitch").value);
      $("test-speak-btn").disabled = true;
      try {
        const res = await fetch("./api/voices/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode, voiceId, text, speed, engine, emotion, exaggeration, pitchSemitones }),
        });
        if (!res.ok) return showToast("Test synthesis failed");
        const wav = await res.blob();
        $("test-audio-player").src = URL.createObjectURL(wav);
        $("test-audio-player").play().catch(() => {});
      } finally {
        $("test-speak-btn").disabled = false;
      }
    });

    $("save-pronunciation-btn").addEventListener("click", async () => {
      const parsed = JSON.parse($("pronunciation-editor").value);
      await api("/api/pronunciation", { method: "PUT", body: JSON.stringify({ pronunciation: parsed }) });
      showToast("Pronunciation map saved");
    });

    // Workbench & YouTube Modals
    $("workbench-btn").addEventListener("click", async () => {
      try {
        const res = await api("/api/workbench/sync", { method: "POST" });
        showToast(`Synced ${res.rowCount} videos to Waymark Workbench`);
        if (res.waymarkUrl) window.open(res.waymarkUrl, "_blank");
      } catch (err) {
        showToast(err.message);
      }
    });

    let ytPollTimer = null;

    function stopYtPoll() {
      if (ytPollTimer) {
        clearInterval(ytPollTimer);
        ytPollTimer = null;
      }
    }

    async function refreshYouTubeModal() {
      const selectedAcc = $("yt-account-select").value || "";
      const q = selectedAcc ? `?accountId=${encodeURIComponent(selectedAcc)}` : "";
      const st = await api(`/api/youtube/status${q}`);
      const yt = st.youtube || {};
      const accounts = Array.isArray(yt.accounts) ? yt.accounts : [];
      const accSelect = $("yt-account-select");
      if (accounts.length) {
        const targetId = yt.accountId || yt.defaultAccountId || accounts[0].id;
        accSelect.innerHTML = accounts
          .map((a) => {
            const tags = [];
            if (a.isDefault) tags.push("Default");
            tags.push(a.connected ? "Connected" : "Pending OAuth");
            const label = `${a.label || a.email || a.id}${a.email && a.label !== a.email ? ` <${a.email}>` : ""} (${tags.join(" · ")})`;
            const sel = a.id === targetId ? " selected" : "";
            return `<option value="${esc(a.id)}"${sel}>${esc(label)}</option>`;
          })
          .join("");
      } else {
        accSelect.innerHTML = `<option value="">No YouTube accounts configured yet</option>`;
      }

      if (yt.connected) {
        stopYtPoll();
        const chName = yt.channelTitle || yt.accountLabel || yt.accountEmail || yt.channelId || "Authorized";
        $("yt-status-box").textContent = `Connected channel: ${chName}${yt.defaultAccountId === yt.accountId ? " (Default)" : ""}`;
        $("yt-auth-step").hidden = true;
      } else if (yt.accountId && yt.accountEmail) {
        $("yt-status-box").textContent = `Selected account '${yt.accountEmail}' is set as pending OAuth — click Connect / Authorize YouTube Account below.`;
      } else if (yt.hasClientCredentials) {
        $("yt-status-box").textContent =
          `Detected Google OAuth client (${yt.discoveredSource || "local"}) — enter an optional email hint and click Connect / Authorize (${yt.recommendedRedirectUri || "http://localhost:3000/auth/callback"}).`;
      } else {
        $("yt-status-box").textContent = "Not connected to YouTube Data API v3 yet. Enter Google OAuth credentials below.";
      }

      if (yt.pendingAuth && yt.pendingAuth.active && yt.pendingAuth.authUrl) {
        $("yt-auth-link").href = yt.pendingAuth.authUrl;
        $("yt-auth-step").hidden = false;
      } else {
        $("yt-auth-step").hidden = true;
      }
    }

    $("youtube-btn").addEventListener("click", async () => {
      $("youtube-modal").showModal();
      await Promise.all([refreshYouTubeModal(), refreshBrandLoopForm()]);
    });
    async function refreshBrandLoopForm() {
      try {
        const res = await api("/api/config/brand");
        const b = (res && res.brand) || {};
        $("brand-github-handle").value = b.githubHandle || "";
        $("brand-repo-url").value = b.defaultRepoUrl || b.repoUrl || "";
        $("brand-spoken-handle").value = b.spokenHandle || "";
      } catch {}
    }
    $("brand-save-btn").addEventListener("click", async () => {
      try {
        const githubHandle = $("brand-github-handle").value.trim();
        const defaultRepoUrl = $("brand-repo-url").value.trim();
        const spokenHandle = $("brand-spoken-handle").value.trim();
        const res = await api("/api/config/brand", {
          method: "PUT",
          body: JSON.stringify({ githubHandle, defaultRepoUrl, spokenHandle }),
        });
        const saved = (res && res.brand) || {};
        if (saved.githubHandle && saved.spokenHandle && saved.spokenHandle !== saved.githubHandle) {
          const p = await api("/api/pronunciation");
          const map = { ...(p.pronunciation || {}), [saved.githubHandle]: saved.spokenHandle, "github.com": "github dot com" };
          await api("/api/pronunciation", { method: "PUT", body: JSON.stringify({ pronunciation: map }) });
        }
        showToast(`Saved closing-loop GitHub CTA (${saved.displayHandle || saved.displayRepoUrl || "updated"})`);
      } catch (err) {
        showToast(err.message);
      }
    });
    $("yt-account-select").addEventListener("change", () => {
      refreshYouTubeModal().catch(() => {});
    });
    $("yt-set-default-btn").addEventListener("click", async () => {
      const accountId = $("yt-account-select").value;
      if (!accountId) return showToast("Select a YouTube account first");
      try {
        await api("/api/youtube/accounts/default", {
          method: "POST",
          body: JSON.stringify({ accountId }),
        });
        showToast(`Default YouTube channel set to '${accountId}'`);
        await refreshYouTubeModal();
      } catch (err) {
        showToast(err.message);
      }
    });
    $("close-youtube-modal").addEventListener("click", () => {
      stopYtPoll();
      $("youtube-modal").close();
    });
    $("youtube-modal").addEventListener("close", stopYtPoll);

    $("yt-connect-btn").addEventListener("click", async () => {
      try {
        const email = $("yt-account-email").value.trim();
        const label = $("yt-account-label").value.trim();
        const selectedAccountId = $("yt-account-select").value || "";
        const out = await api("/api/youtube/connect", {
          method: "POST",
          body: JSON.stringify({
            accountId: email ? "" : selectedAccountId,
            email,
            label,
            setDefault: true,
            clientId: $("yt-client-id").value.trim(),
            clientSecret: $("yt-client-secret").value.trim(),
          }),
        });
        if (out.authUrl) {
          $("yt-auth-link").href = out.authUrl;
          $("yt-auth-step").hidden = false;
          window.open(out.authUrl, "_blank");
        }
        stopYtPoll();
        ytPollTimer = setInterval(() => {
          refreshYouTubeModal().catch(() => {});
        }, 2500);
      } catch (err) {
        showToast(err.message);
      }
    });

    $("yt-copy-auth-btn").addEventListener("click", async () => {
      const url = $("yt-auth-link").href;
      if (!url || url.endsWith("#")) return;
      await copyTextToClipboard(url);
      showToast("Consent URL copied");
    });

    $("yt-exchange-btn").addEventListener("click", async () => {
      const codeOrUrl = $("yt-callback-url").value.trim();
      if (!codeOrUrl) return showToast("Paste the redirected callback URL or code first");
      $("yt-exchange-btn").disabled = true;
      try {
        const out = await api("/api/youtube/exchange-code", {
          method: "POST",
          body: JSON.stringify({
            codeOrUrl,
            email: $("yt-account-email").value.trim(),
            label: $("yt-account-label").value.trim(),
            setDefault: true,
          }),
        });
        $("yt-callback-url").value = "";
        showToast(`Connected YouTube: ${out.channelTitle || out.accountId || "Authorized"}`);
        await refreshYouTubeModal();
      } catch (err) {
        showToast(err.message);
      } finally {
        $("yt-exchange-btn").disabled = false;
      }
    });

    $("yt-publish-btn").addEventListener("click", async () => {
      if (!state.currentProject) return;
      const privacyStatus = $("yt-privacy").value;
      const accountId = $("yt-account-select").value || "";
      const allowPublic = privacyStatus === "public";
      if (allowPublic && !window.confirm("Publish this video directly as PUBLIC on your YouTube channel?")) {
        return;
      }
      const tags = $("yt-tags").value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ tags }),
      });
      showToast(`Uploading ${privacyStatus} video to YouTube…`);
      const out = await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/publish/youtube`, {
        method: "POST",
        body: JSON.stringify({
          revision: state.currentRevision,
          privacyStatus,
          allowPublic,
          accountId,
        }),
      });
      showToast(`Uploaded ${out.privacyStatus} video to ${out.accountId || "YouTube"}: ${out.videoId}`);
      await loadProject(state.currentProject.id);
    });

    function renderDailyResearch(items = []) {
      const box = $("daily-research-list");
      if (!items.length) {
        box.innerHTML = `<div class="daily-item">No stories loaded yet. Click Preview Research to pull fresh topics.</div>`;
        return;
      }
      box.innerHTML = items
        .map(
          (it) => `<div class="daily-item">
            <a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${esc(it.title)}</a>
            <div class="daily-item-meta">${esc(it.source || "Web")}${it.publishedAt ? ` · ${esc(it.publishedAt.slice(0, 10))}` : ""}${it.relevance !== undefined ? ` · score ${esc(String(it.relevance))}` : ""}</div>
          </div>`
        )
        .join("");
    }

    function renderDailyHistory(history = []) {
      const box = $("daily-history-list");
      if (!history.length) {
        box.innerHTML = `<div class="daily-item">No automated runs yet.</div>`;
        return;
      }
      box.innerHTML = history
        .map((h) => {
          const projs = (h.runs || []).map((r) => `${r.format}: ${r.projectId}`).join(" · ");
          return `<div class="daily-item">
            <strong>${esc(h.topic || "Daily Slop")}</strong>
            <div class="daily-item-meta">${esc((h.startedAt || "").slice(0, 16).replace("T", " "))} · ${esc(projs || "queued")}</div>
          </div>`;
        })
        .join("");
    }

    function readDailyFormPayload() {
      const formats = [];
      if ($("daily-fmt-short").checked) formats.push("9:16");
      if ($("daily-fmt-long").checked) formats.push("16:9");
      const privacyStatus = $("daily-privacy").value;
      const sources = $("daily-sources").value
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const voiceVal = $("daily-voice").value || "";
      const [voiceMode, voiceId] = voiceVal.includes(":") ? voiceVal.split(":", 2) : ["cloned", voiceVal];
      const expEnabled = $("daily-experimental-engines") ? $("daily-experimental-engines").checked : false;
      const rawEngine = $("daily-short-engine") ? $("daily-short-engine").value : "cel-2d";
      const safeEngine = !expEnabled && !["layered-2d", "cel-2d"].includes(rawEngine) ? "cel-2d" : rawEngine;
      return {
        topic: $("daily-topic").value.trim(),
        formats: formats.length ? formats : ["9:16"],
        accountId: $("daily-account").value || "",
        privacyStatus,
        allowPublic: privacyStatus === "public",
        autoPublish: $("daily-auto-publish").checked,
        voiceMode: voiceMode || "cloned",
        voiceId: voiceId || "",
        experimentalEnginesEnabled: expEnabled,
        omniRefDirectorEnabled: $("daily-omni-ref-director") ? $("daily-omni-ref-director").checked : true,
        shortVisualEngine: safeEngine,
        pairedTrainingLoop: expEnabled && $("daily-paired-loop") ? $("daily-paired-loop").checked : false,
        challengerVisualEngine: $("daily-challenger-engine") ? $("daily-challenger-engine").value : "cel-2d",
        publishChallenger: expEnabled && $("daily-publish-challenger") ? $("daily-publish-challenger").checked : false,
        sources,
      };
    }

    function syncExperimentalEngineOptions() {
      const enabled = $("daily-experimental-engines") ? $("daily-experimental-engines").checked : false;
      const og = $("daily-exp-optgroup");
      if (og) og.disabled = !enabled;
      const sel = $("daily-short-engine");
      if (sel && !enabled && !["layered-2d", "cel-2d"].includes(sel.value)) {
        sel.value = "cel-2d";
      }
      if ($("daily-paired-loop")) $("daily-paired-loop").disabled = !enabled;
      if ($("daily-publish-challenger")) $("daily-publish-challenger").disabled = !enabled;
    }

    async function refreshDailyModal() {
      const [cfgRes, ytRes, voicesRes] = await Promise.all([
        api("/api/daily/config"),
        api("/api/youtube/status"),
        api("/api/voices").catch(() => ({ cloned: [], kokoro: [] })),
      ]);
      const cfg = cfgRes.config || {};
      const yt = ytRes.youtube || {};
      const accounts = Array.isArray(yt.accounts) ? yt.accounts : [];
      $("daily-topic").value = cfg.topic || "";
      $("daily-fmt-short").checked = (cfg.formats || ["9:16", "16:9"]).includes("9:16");
      $("daily-fmt-long").checked = (cfg.formats || ["9:16", "16:9"]).includes("16:9");
      $("daily-auto-publish").checked = cfg.autoPublish !== false;
      $("daily-privacy").value = cfg.privacyStatus || "public";
      if ($("daily-experimental-engines")) $("daily-experimental-engines").checked = Boolean(cfg.experimentalEnginesEnabled);
      if ($("daily-omni-ref-director")) $("daily-omni-ref-director").checked = cfg.omniRefDirectorEnabled !== false;
      if ($("daily-short-engine")) $("daily-short-engine").value = cfg.shortVisualEngine || "cel-2d";
      if ($("daily-paired-loop")) $("daily-paired-loop").checked = Boolean(cfg.pairedTrainingLoop);
      if ($("daily-challenger-engine")) $("daily-challenger-engine").value = cfg.challengerVisualEngine || "cel-2d";
      if ($("daily-publish-challenger")) $("daily-publish-challenger").checked = Boolean(cfg.publishChallenger);
      syncExperimentalEngineOptions();
      $("daily-sources").value = (cfg.sources || []).join("\n");

      const targetAcc = cfg.accountId || yt.defaultAccountId || "";
      $("daily-account").innerHTML = accounts.length
        ? accounts
            .map((a) => `<option value="${esc(a.id)}"${a.id === targetAcc ? " selected" : ""}>${esc(a.label || a.email || a.id)}</option>`)
            .join("")
        : `<option value="">Default Channel</option>`;

      const voiceOpts = [];
      for (const v of voicesRes.cloned || []) {
        voiceOpts.push(`<option value="cloned:${esc(v.id)}">Cloned: ${esc(v.name || v.id)}</option>`);
      }
      for (const v of (voicesRes.kokoro || []).slice(0, 8)) {
        voiceOpts.push(`<option value="kokoro:${esc(v.id)}">Kokoro: ${esc(v.id)}</option>`);
      }
      $("daily-voice").innerHTML = voiceOpts.join("") || `<option value="kokoro:am_michael">Kokoro: am_michael</option>`;
      const currentVoiceVal = `${cfg.voiceMode || "cloned"}:${cfg.voiceId || ""}`;
      if ([...$("daily-voice").options].some((o) => o.value === currentVoiceVal)) {
        $("daily-voice").value = currentVoiceVal;
      }

      renderDailyHistory(cfg.history || []);
    }

    $("daily-btn").addEventListener("click", async () => {
      $("daily-modal").showModal();
      await refreshDailyModal();
    });
    $("close-daily-modal").addEventListener("click", () => $("daily-modal").close());
    if ($("daily-experimental-engines")) {
      $("daily-experimental-engines").addEventListener("change", syncExperimentalEngineOptions);
    }
    $("daily-save-btn").addEventListener("click", async () => {
      try {
        const payload = readDailyFormPayload();
        await api("/api/daily/config", { method: "PUT", body: JSON.stringify(payload) });
        showToast("Saved Daily Slop pipeline defaults");
        await refreshDailyModal();
      } catch (err) {
        showToast(err.message);
      }
    });
    $("daily-research-btn").addEventListener("click", async () => {
      $("daily-research-btn").disabled = true;
      try {
        const payload = readDailyFormPayload();
        const out = await api("/api/daily/research", {
          method: "POST",
          body: JSON.stringify({ topic: payload.topic, sources: payload.sources }),
        });
        renderDailyResearch((out.research && out.research.items) || []);
        showToast(`Fetched ${(out.research && out.research.items && out.research.items.length) || 0} fresh stories`);
      } catch (err) {
        showToast(err.message);
      } finally {
        $("daily-research-btn").disabled = false;
      }
    });
    $("daily-run-btn").addEventListener("click", async () => {
      const payload = readDailyFormPayload();
      $("daily-run-btn").disabled = true;
      try {
        await api("/api/daily/config", { method: "PUT", body: JSON.stringify(payload) });
        const out = await api("/api/daily/run", { method: "POST", body: JSON.stringify(payload) });
        renderDailyResearch((out.research && out.research.items) || []);
        showToast(`Queued ${(out.run && out.run.runs && out.run.runs.length) || 0} Daily Slop video job(s)`);
        await Promise.all([loadProjects(), refreshDailyModal()]);
      } catch (err) {
        showToast(err.message);
      } finally {
        $("daily-run-btn").disabled = false;
      }
    });

    // GitHub Repo -> YouTube Video & Changelog modal
    let latestWatchUpdates = {};

    function renderGitHubPreview(data = {}) {
      const box = $("gh-preview-box");
      const list = Array.isArray(data.inspections) && data.inspections.length
        ? data.inspections
        : data.inspection
          ? [data.inspection]
          : [];
      if (!list.length) {
        box.innerHTML = `<div class="daily-item">Paste a GitHub repo above and click Inspect Repo to preview README, releases, and diff highlights.</div>`;
        return;
      }
      box.innerHTML = list
        .map((insp) => {
          const r = insp.repo || {};
          const struct = insp.structure || {};
          const rel = Array.isArray(insp.releases) && insp.releases[0] ? insp.releases[0] : null;
          const cmp = insp.compare || null;
          const hi = insp.highlights || {};
          const cmds = (insp.readme && insp.readme.quickstartCommands) || [];
          const bullets = [...(hi.breaking || []), ...(hi.features || []), ...(hi.fixes || [])].slice(0, 4);
          return `<div class="daily-item">
            <div><a href="${esc(r.url || "#")}" target="_blank" rel="noopener noreferrer"><strong>${esc(r.slug || "repo")}</strong></a> · ★ ${esc(String(r.stars ?? 0))} · ${esc(r.language || "mixed")}${rel ? ` · ${esc(rel.tag)}` : ""}</div>
            <div class="daily-item-meta">${esc(r.description || "(no description)")}</div>
            ${struct.topDirs && struct.topDirs.length ? `<div class="daily-item-meta">Dirs: ${esc(struct.topDirs.slice(0, 8).join(", "))}</div>` : ""}
            ${cmp ? `<div class="daily-item-meta">Diff ${esc(cmp.base)} → ${esc(cmp.head)}: ${esc(String(cmp.totalCommits))} commits, ${esc(String(cmp.filesChanged))} files (+${esc(String(cmp.additions))}/-${esc(String(cmp.deletions))})</div>` : ""}
            ${bullets.length ? `<div class="daily-item-meta">Highlights: ${esc(bullets.join(" · "))}</div>` : ""}
            ${cmds.length ? `<pre class="gh-cmd-pre">${esc(cmds.slice(0, 3).join("\n"))}</pre>` : ""}
          </div>`;
        })
        .join("");
    }

    function renderGitHubWatchlist(watchlist = []) {
      const box = $("gh-watchlist");
      if (!watchlist.length) {
        box.innerHTML = `<div class="daily-item">No watched repos yet. Add a repo above and click + Watch Repo to track releases and commits.</div>`;
        return;
      }
      box.innerHTML = watchlist
        .map((w) => {
          const upd = latestWatchUpdates[w.slug];
          const badge = upd && upd.hasUpdate ? `<span class="gh-badge-new">${esc(upd.reason || "Update")}</span>` : "";
          const latestMeta = upd
            ? `Latest: ${upd.latestTag || (upd.latestSha ? upd.latestSha.slice(0, 7) : "—")}${upd.latestCommitMessage ? ` · ${upd.latestCommitMessage.slice(0, 60)}` : ""}`
            : w.lastSeenTag
              ? `Last video: ${w.lastSeenTag}`
              : w.lastSeenSha
                ? `Last video: ${w.lastSeenSha.slice(0, 7)}`
                : "Not run yet";
          return `<div class="daily-item gh-watch-row">
            <div>
              <a href="${esc(w.url || "#")}" target="_blank" rel="noopener noreferrer"><strong>${esc(w.slug)}</strong></a>
              <span class="daily-item-meta">(${esc(w.mode || "changelog")})</span>
              ${badge}
              <div class="daily-item-meta">${esc(latestMeta)}</div>
            </div>
            <div class="gh-row-actions">
              <button type="button" class="btn gh-watch-run-btn" data-slug="${esc(w.slug)}" data-mode="changelog">Changelog</button>
              <button type="button" class="btn gh-watch-run-btn" data-slug="${esc(w.slug)}" data-mode="overview">Explainer</button>
              <button type="button" class="btn gh-watch-del-btn" data-slug="${esc(w.slug)}">Remove</button>
            </div>
          </div>`;
        })
        .join("");
    }

    function renderGitHubHistory(history = []) {
      const box = $("gh-history-list");
      if (!history.length) {
        box.innerHTML = `<div class="daily-item">No GitHub video runs yet.</div>`;
        return;
      }
      box.innerHTML = history
        .map((h) => {
          const projs = (h.runs || []).map((r) => `${r.format}: ${r.projectId}`).join(" · ");
          const repos = (h.repos || []).join(", ") || "repo";
          return `<div class="daily-item">
            <strong>${esc(repos)} (${esc(h.mode || "overview")})</strong>
            <div class="daily-item-meta">${esc((h.startedAt || "").slice(0, 16).replace("T", " "))} · ${esc(projs || "queued")}</div>
          </div>`;
        })
        .join("");
    }

    function readGitHubFormPayload() {
      const formats = [];
      if ($("gh-fmt-long").checked) formats.push("16:9");
      if ($("gh-fmt-short").checked) formats.push("9:16");
      const rawRepoText = $("gh-repo-input").value.trim();
      const lines = rawRepoText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const privacyStatus = $("gh-privacy").value;
      const voiceVal = $("gh-voice").value || "";
      const [voiceMode, voiceId] = voiceVal.includes(":") ? voiceVal.split(":", 2) : ["cloned", voiceVal];
      const payload = {
        mode: $("gh-mode").value || "overview",
        focus: $("gh-focus").value.trim(),
        fromRef: $("gh-from-ref").value.trim(),
        toRef: $("gh-to-ref").value.trim(),
        formats: formats.length ? formats : ["16:9"],
        accountId: $("gh-account").value || "",
        privacyStatus,
        allowPublic: privacyStatus === "public",
        autoPublish: $("gh-auto-publish").checked,
        voiceMode: voiceMode || "cloned",
        voiceId: voiceId || "",
      };
      if (lines.length > 1) {
        payload.repos = lines;
      } else {
        payload.repo = lines[0] || "";
      }
      return payload;
    }

    async function refreshGitHubModal() {
      const [cfgRes, ytRes, voicesRes] = await Promise.all([
        api("/api/github/config"),
        api("/api/youtube/status"),
        api("/api/voices").catch(() => ({ cloned: [], kokoro: [] })),
      ]);
      const cfg = cfgRes.config || {};
      const yt = ytRes.youtube || {};
      const accounts = Array.isArray(yt.accounts) ? yt.accounts : [];

      $("gh-mode").value = cfg.mode || "overview";
      $("gh-fmt-long").checked = (cfg.formats || ["16:9"]).includes("16:9");
      $("gh-fmt-short").checked = (cfg.formats || ["16:9"]).includes("9:16");
      $("gh-auto-publish").checked = Boolean(cfg.autoPublish);
      $("gh-privacy").value = cfg.privacyStatus || "unlisted";

      const targetAcc = cfg.accountId || yt.defaultAccountId || "";
      $("gh-account").innerHTML = accounts.length
        ? accounts
            .map((a) => `<option value="${esc(a.id)}"${a.id === targetAcc ? " selected" : ""}>${esc(a.label || a.email || a.id)}</option>`)
            .join("")
        : `<option value="">Default Channel</option>`;

      const voiceOpts = [];
      for (const v of voicesRes.cloned || []) {
        voiceOpts.push(`<option value="cloned:${esc(v.id)}">Cloned: ${esc(v.name || v.id)}</option>`);
      }
      for (const v of (voicesRes.kokoro || []).slice(0, 8)) {
        voiceOpts.push(`<option value="kokoro:${esc(v.id)}">Kokoro: ${esc(v.id)}</option>`);
      }
      $("gh-voice").innerHTML = voiceOpts.join("") || `<option value="kokoro:am_michael">Kokoro: am_michael</option>`;
      const currentVoiceVal = `${cfg.voiceMode || "cloned"}:${cfg.voiceId || ""}`;
      if ([...$("gh-voice").options].some((o) => o.value === currentVoiceVal)) {
        $("gh-voice").value = currentVoiceVal;
      }

      renderGitHubWatchlist(cfg.watchlist || []);
      renderGitHubHistory(cfg.history || []);
    }

    $("github-btn").addEventListener("click", async () => {
      $("github-modal").showModal();
      await refreshGitHubModal();
    });
    $("close-github-modal").addEventListener("click", () => $("github-modal").close());
    $("gh-save-btn").addEventListener("click", async () => {
      try {
        const payload = readGitHubFormPayload();
        await api("/api/github/config", { method: "PUT", body: JSON.stringify(payload) });
        showToast("Saved GitHub Video defaults");
        await refreshGitHubModal();
      } catch (err) {
        showToast(err.message);
      }
    });
    $("gh-inspect-btn").addEventListener("click", async () => {
      $("gh-inspect-btn").disabled = true;
      try {
        const payload = readGitHubFormPayload();
        const out = await api("/api/github/inspect", { method: "POST", body: JSON.stringify(payload) });
        renderGitHubPreview(out);
        showToast(`Inspected ${(out.inspections && out.inspections.length) || 1} GitHub repo(s)`);
      } catch (err) {
        showToast(err.message);
      } finally {
        $("gh-inspect-btn").disabled = false;
      }
    });
    $("gh-watch-add-btn").addEventListener("click", async () => {
      try {
        const payload = readGitHubFormPayload();
        const targetRepo = payload.repo || (payload.repos && payload.repos[0]) || "";
        if (!targetRepo) throw new Error("Enter a GitHub repository first");
        await api("/api/github/watchlist", {
          method: "POST",
          body: JSON.stringify({ repo: targetRepo, mode: payload.mode, focus: payload.focus }),
        });
        showToast(`Added ${targetRepo} to Watchlist`);
        await refreshGitHubModal();
      } catch (err) {
        showToast(err.message);
      }
    });
    $("gh-watch-check-btn").addEventListener("click", async () => {
      $("gh-watch-check-btn").disabled = true;
      try {
        const out = await api("/api/github/watchlist/check", { method: "POST", body: JSON.stringify({}) });
        latestWatchUpdates = {};
        for (const it of out.items || []) {
          latestWatchUpdates[it.slug] = it;
        }
        await refreshGitHubModal();
        const changed = (out.items || []).filter((i) => i.hasUpdate).length;
        showToast(`Checked ${(out.items || []).length} repo(s): ${changed} with updates`);
      } catch (err) {
        showToast(err.message);
      } finally {
        $("gh-watch-check-btn").disabled = false;
      }
    });
    $("gh-watchlist").addEventListener("click", async (ev) => {
      const runBtn = ev.target.closest(".gh-watch-run-btn");
      if (runBtn) {
        const slug = runBtn.dataset.slug;
        const mode = runBtn.dataset.mode || "changelog";
        runBtn.disabled = true;
        try {
          const payload = readGitHubFormPayload();
          const out = await api("/api/github/run", {
            method: "POST",
            body: JSON.stringify({ ...payload, repo: slug, repos: undefined, mode }),
          });
          renderGitHubPreview(out);
          showToast(`Queued ${mode} video for ${slug}`);
          await Promise.all([loadProjects(), refreshGitHubModal()]);
        } catch (err) {
          showToast(err.message);
        } finally {
          runBtn.disabled = false;
        }
        return;
      }
      const delBtn = ev.target.closest(".gh-watch-del-btn");
      if (delBtn) {
        const slug = delBtn.dataset.slug;
        try {
          await api(`/api/github/watchlist?slug=${encodeURIComponent(slug)}`, { method: "DELETE" });
          delete latestWatchUpdates[slug];
          showToast(`Removed ${slug} from Watchlist`);
          await refreshGitHubModal();
        } catch (err) {
          showToast(err.message);
        }
      }
    });
    $("gh-run-btn").addEventListener("click", async () => {
      const payload = readGitHubFormPayload();
      $("gh-run-btn").disabled = true;
      try {
        await api("/api/github/config", { method: "PUT", body: JSON.stringify(payload) });
        const out = await api("/api/github/run", { method: "POST", body: JSON.stringify(payload) });
        renderGitHubPreview(out);
        showToast(`Queued ${(out.run && out.run.runs && out.run.runs.length) || 0} GitHub video job(s)`);
        await Promise.all([loadProjects(), refreshGitHubModal()]);
      } catch (err) {
        showToast(err.message);
      } finally {
        $("gh-run-btn").disabled = false;
      }
    });

    // Google Colab GPU modal
    function appendColabLog(line) {
      const logEl = $("colab-progress-log");
      if (!logEl || !line) return;
      const cur = logEl.textContent === "Ready." ? "" : `${logEl.textContent}\n`;
      logEl.textContent = `${cur}${line}`.trim();
      logEl.scrollTop = logEl.scrollHeight;
    }

    function formatProgressEvent(d) {
      if (!d || typeof d !== "object") return "";
      if (d.stage === "error") return `Error: ${d.error || "Unknown error"}`;
      if (d.stage === "gpu_fallback") {
        return `GPU fallback: ${d.fromGpu || "?"} → ${d.toGpu || "?"}${d.reason ? ` (${d.reason})` : ""}`;
      }
      if (d.stage === "finished") {
        return d.skipped
          ? `All ${d.cachedCount || 0} clip(s) already cached.`
          : `Finished rendering ${d.renderedCount || 0} clip(s)${d.gpu ? ` on ${d.gpu}` : ""}${d.model ? ` via ${d.model}` : ""}.`;
      }
      const info = d.clipId ? ` [${d.clipIndex || "?"}/${d.clipTotal || "?"} ${d.clipId}]` : "";
      const gpuTag = d.gpu ? ` (${d.gpu})` : "";
      const elapsedTag = d.elapsedSec ? ` (${d.elapsedSec}s)` : "";
      return `${d.stage || "progress"}${gpuTag}${info}${elapsedTag}`;
    }

    async function refreshColabModal() {
      const box = $("colab-status-box");
      if (!box) return;
      box.textContent = "Checking Google Colab CLI & authentication…";
      try {
        const [st, jobsRes] = await Promise.all([
          api("/api/colab/status"),
          api("/api/colab/jobs").catch(() => ({ jobs: [] })),
        ]);
        if (!st.installed) {
          box.innerHTML = `<strong>CLI Missing:</strong> ${esc(st.error || "google-colab-cli not found")}`;
          return;
        }
        const sessList = Array.isArray(st.activeSessions) && st.activeSessions.length
          ? st.activeSessions.map((s) => esc(s.name)).join(", ")
          : "None";
        const authLabel = st.authenticated
          ? `Connected (${esc(st.tokenSource || "oauth2")})`
          : st.expired
            ? "Expired — re-connect required"
            : "Not connected";
        box.innerHTML = `<strong>Colab CLI v${esc(st.version || "?")}</strong> · Auth: <strong>${esc(authLabel)}</strong> · Active VMs: ${sessList}` +
          (st.usageText ? `<div class="daily-item-meta">${esc(st.usageText)}</div>` : "");

        const jobs = Array.isArray(jobsRes.jobs) ? jobsRes.jobs : [];
        const projId = state.currentProject && state.currentProject.id;
        const relJob = jobs.find((j) => j.status === "running") ||
          jobs.find((j) => !projId || j.projectId === projId) ||
          null;
        if (relJob && Array.isArray(relJob.logs) && relJob.logs.length) {
          $("colab-progress-log").textContent = relJob.logs.join("\n");
          $("colab-progress-log").scrollTop = $("colab-progress-log").scrollHeight;
        }
        $("colab-render-btn").disabled = Boolean(st.activeJob || (relJob && relJob.status === "running"));
      } catch (err) {
        box.textContent = `Colab check error: ${err.message}`;
      }
    }

    $("colab-btn").addEventListener("click", async () => {
      $("colab-modal").showModal();
      await refreshColabModal();
    });
    $("close-colab-modal").addEventListener("click", () => $("colab-modal").close());
    $("colab-refresh-btn").addEventListener("click", () => refreshColabModal().catch(() => {}));

    $("colab-connect-btn").addEventListener("click", async () => {
      $("colab-connect-btn").disabled = true;
      try {
        const out = await api("/api/colab/connect", { method: "POST", body: JSON.stringify({}) });
        if (out.authUrl) {
          $("colab-auth-link").href = out.authUrl;
          $("colab-auth-step").hidden = false;
          window.open(out.authUrl, "_blank");
          appendColabLog("Opened Google Colab OAuth consent page. Paste the code below to complete sign-in.");
        }
      } catch (err) {
        showToast(err.message);
      } finally {
        $("colab-connect-btn").disabled = false;
      }
    });

    $("colab-copy-auth-btn").addEventListener("click", async () => {
      const url = $("colab-auth-link").href;
      if (!url || url.endsWith("#")) return;
      await copyTextToClipboard(url);
      showToast("Colab OAuth URL copied");
    });

    $("colab-exchange-btn").addEventListener("click", async () => {
      const codeOrUrl = $("colab-code-input").value.trim();
      if (!codeOrUrl) return showToast("Paste the Google authorization code first");
      $("colab-exchange-btn").disabled = true;
      try {
        await api("/api/colab/exchange-code", {
          method: "POST",
          body: JSON.stringify({ codeOrUrl }),
        });
        $("colab-code-input").value = "";
        $("colab-auth-step").hidden = true;
        showToast("Google Colab connected");
        appendColabLog("Google Colab OAuth credentials saved.");
        await refreshColabModal();
      } catch (err) {
        showToast(err.message);
      } finally {
        $("colab-exchange-btn").disabled = false;
      }
    });

    $("colab-stop-btn").addEventListener("click", async () => {
      $("colab-stop-btn").disabled = true;
      try {
        await api("/api/colab/stop", { method: "POST", body: JSON.stringify({ all: true }) });
        showToast("Stopped active Colab VM(s)");
        appendColabLog("Stopped all active Colab VMs.");
        await refreshColabModal();
      } catch (err) {
        showToast(err.message);
      } finally {
        $("colab-stop-btn").disabled = false;
      }
    });

    $("colab-render-btn").addEventListener("click", async () => {
      if (!state.currentProject) return showToast("Select a project first");
      $("colab-render-btn").disabled = true;
      $("colab-progress-log").textContent = `Starting Colab GPU render for ${state.currentProject.id}…`;
      try {
        const out = await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/colab/render`, {
          method: "POST",
          body: JSON.stringify({
            gpu: $("colab-gpu").value,
            engine: $("colab-engine").value,
            force: $("colab-force").checked,
            keepSession: $("colab-keep").checked,
            async: true,
          }),
        });
        if (out.async && out.jobId) {
          appendColabLog(`Queued Colab GPU job ${out.jobId} (live progress streaming below)…`);
          showToast(`Colab GPU job ${out.jobId} started`);
          return;
        }
        const msg = out.skipped
          ? `All ${out.cachedCount} Colab clip(s) already cached.`
          : `Rendered ${out.renderedCount} Colab clip(s) on ${out.gpu} (${out.engine}).`;
        appendColabLog(msg);
        showToast(msg);
        $("colab-render-btn").disabled = false;
        await Promise.all([loadProject(state.currentProject.id), refreshColabModal()]);
      } catch (err) {
        appendColabLog(`Error: ${err.message}`);
        showToast(err.message);
        $("colab-render-btn").disabled = false;
      }
    });

    // Google Veo 3.1 / Google Flow Studio modal
    function appendVeoLog(line) {
      const logEl = $("veo-progress-log");
      if (!logEl || !line) return;
      const cur = logEl.textContent === "Ready." ? "" : `${logEl.textContent}\n`;
      logEl.textContent = `${cur}${line}`.trim();
      logEl.scrollTop = logEl.scrollHeight;
    }

    function getProjectVeoScenes() {
      const proj = state.currentProject;
      const sb = proj && proj.storyboard ? proj.storyboard : {};
      const rawScenes = Array.isArray(sb.scenes) ? sb.scenes : [];
      return rawScenes.filter((sc) => sc && !sc.skipped);
    }

    function sceneOutputFilename(sc) {
      const v = (sc && sc.visual) || {};
      const raw = String(v.src || `${sc.id}.mp4`).trim();
      const parts = raw.split(/[/\\]/);
      return parts[parts.length - 1] || `${sc.id}.mp4`;
    }

    function scenePromptText(sc) {
      const v = (sc && sc.visual) || {};
      if (v.prompt && String(v.prompt).trim()) return String(v.prompt).trim();
      return `${v.title || sc.chapter || sc.id}: smooth natural cinematic movement, realistic lighting${sc.narration ? `, spoken dialogue: "${String(sc.narration).trim()}"` : ""}`;
    }

    function renderVeoScenes(assets = []) {
      const container = $("veo-scenes-list");
      if (!container) return;
      const proj = state.currentProject;
      if (!proj) {
        container.innerHTML = `<div class="daily-item">Select a project first to view its Veo 3.1 scenes and prompts.</div>`;
        return;
      }
      const scenes = getProjectVeoScenes();
      if (!scenes.length) {
        container.innerHTML = `<div class="daily-item">Active project has no active scenes.</div>`;
        return;
      }
      const assetMap = new Map((Array.isArray(assets) ? assets : []).map((a) => [String(a.name || ""), a]));
      const pidEnc = encodeURIComponent(proj.id);

      container.innerHTML = scenes
        .map((sc, idx) => {
          const v = sc.visual || {};
          const outputFile = sceneOutputFilename(sc);
          const assetEntry = assetMap.get(outputFile);
          const clipReady = Boolean(assetEntry && Number(assetEntry.bytes || 0) > 1024);
          const kfName = String(v.keyframe || v.image || "").trim();
          const kfFile = kfName ? (kfName.split(/[/\\]/).pop() || "") : "";
          const kfUrl = kfFile ? `./api/projects/${pidEnc}/assets/${encodeURIComponent(kfFile)}` : "";
          const prompt = scenePromptText(sc);
          const inputId = `veo-upload-${String(sc.id || idx).replace(/[^a-zA-Z0-9_-]/g, "_")}`;
          return (
            `<div class="veo-scene-card">` +
              `<div class="veo-scene-head">` +
                `<strong>#${esc(idx + 1)} ${esc(sc.id)}</strong>` +
                `<span class="veo-badge ${clipReady ? "veo-badge-ready" : "veo-badge-missing"}">${clipReady ? "✓ Clip Ready" : "Needs Clip"}</span>` +
              `</div>` +
              (kfUrl
                ? `<img class="veo-scene-thumb" src="${esc(kfUrl)}" alt="${esc(sc.id)} keyframe" loading="lazy" />`
                : `<div class="daily-item-meta">No start keyframe image configured for this shot</div>`) +
              `<div class="veo-scene-meta">Target file: ${esc(outputFile)}${clipReady ? ` (${esc(Math.round(assetEntry.bytes / 1024))} KB)` : ""}</div>` +
              `<div class="veo-scene-prompt">${esc(prompt)}</div>` +
              `<div class="veo-scene-actions">` +
                `<button class="btn btn-sm" type="button" data-copy-veo-prompt="${esc(sc.id)}">Copy Prompt</button>` +
                (kfUrl
                  ? `<a class="btn btn-sm" href="${esc(kfUrl)}" download="${esc(kfFile)}">Download Keyframe</a>`
                  : "") +
                `<label class="btn btn-sm btn-sky veo-upload-label" for="${esc(inputId)}">Upload .mp4` +
                  `<input id="${esc(inputId)}" class="veo-upload-input" type="file" accept="video/*,.mp4,.webm" data-veo-upload-file="${esc(outputFile)}" />` +
                `</label>` +
              `</div>` +
            `</div>`
          );
        })
        .join("");
    }

    async function refreshVeoModal() {
      const box = $("veo-status-box");
      if (!box) return;
      box.textContent = "Checking Veo 3.1 API configuration…";
      try {
        const projId = state.currentProject && state.currentProject.id;
        const [st, jobsRes, assetsRes] = await Promise.all([
          api("/api/veo/status"),
          api("/api/veo/jobs").catch(() => ({ jobs: [] })),
          projId ? api(`/api/projects/${encodeURIComponent(projId)}/assets`).catch(() => ({ assets: [] })) : Promise.resolve({ assets: [] }),
        ]);

        const b = st.budget || null;
        if (st.configured) {
          box.innerHTML = `<strong>Veo / Omni API: Ready</strong> · Key: <code>${esc(st.keyHint || "configured")}</code> (${esc(st.source || "config")}) · Default Model: <code>${esc(st.defaultModel || "gemini-omni-1.2-flash")}</code>` +
            (b ? ` · Budget (${esc(b.month || "month")}): <strong>$${esc(Number(b.spentUsd || 0).toFixed(2))} / $${esc(Number(b.monthlyBudgetUsd || 0).toFixed(2))}</strong>` + (b.remainingUsd !== null && b.remainingUsd !== undefined ? ` ($${esc(Number(b.remainingUsd).toFixed(2))} left)` : " (uncapped)") : "");
        } else {
          box.innerHTML = `<strong>Veo / Omni API Key Not Set</strong> — Use <strong>Google Flow</strong> above (free with Google AI Ultra, upload each <code>.mp4</code> clip directly into the cards) OR paste a Gemini API key below for 1-click batch rendering.` +
            (b ? ` · Budget (${esc(b.month || "month")}): <strong>$${esc(Number(b.spentUsd || 0).toFixed(2))} / $${esc(Number(b.monthlyBudgetUsd || 0).toFixed(2))}</strong>` + (b.remainingUsd !== null && b.remainingUsd !== undefined ? ` ($${esc(Number(b.remainingUsd).toFixed(2))} left)` : " (uncapped)") : "");
        }
        if ($("veo-budget-usd") && b && b.monthlyBudgetUsd !== undefined) {
          $("veo-budget-usd").value = String(b.monthlyBudgetUsd);
        }

        if ($("veo-model") && st.defaultModel) {
          $("veo-model").value = st.defaultModel;
        }
        renderVeoScenes(assetsRes.assets || []);

        const jobs = Array.isArray(jobsRes.jobs) ? jobsRes.jobs : [];
        const relJob = jobs.find((j) => j.status === "running") ||
          jobs.find((j) => !projId || j.projectId === projId) ||
          null;
        if (relJob && Array.isArray(relJob.logs) && relJob.logs.length) {
          $("veo-progress-log").textContent = relJob.logs.join("\n");
          $("veo-progress-log").scrollTop = $("veo-progress-log").scrollHeight;
        }
        $("veo-render-btn").disabled = Boolean(st.activeJob || (relJob && relJob.status === "running"));
      } catch (err) {
        box.textContent = `Veo status error: ${err.message}`;
      }
    }

    $("veo-btn").addEventListener("click", async () => {
      $("veo-modal").showModal();
      await refreshVeoModal();
    });
    $("close-veo-modal").addEventListener("click", () => $("veo-modal").close());

    $("veo-copy-all-btn").addEventListener("click", async () => {
      const scenes = getProjectVeoScenes();
      if (!scenes.length) return showToast("No active scenes to copy");
      const text = scenes
        .map((sc, i) => `### Shot ${i + 1}: ${sc.id} (${sceneOutputFilename(sc)})\nKeyframe: ${(sc.visual && (sc.visual.keyframe || sc.visual.image)) || "none"}\n${scenePromptText(sc)}`)
        .join("\n\n");
      await copyTextToClipboard(text);
      showToast(`Copied ${scenes.length} Veo 3.1 prompts`);
    });

    $("veo-build-final-btn").addEventListener("click", async () => {
      if (!state.currentProject) return showToast("Select a project first");
      $("veo-modal").close();
      await triggerBuild("final");
    });

    $("veo-save-key-btn").addEventListener("click", async () => {
      const apiKey = $("veo-api-key").value.trim();
      if (!apiKey) return showToast("Paste a Gemini API key first");
      $("veo-save-key-btn").disabled = true;
      try {
        await api("/api/veo/config", {
          method: "PUT",
          body: JSON.stringify({ apiKey, defaultModel: $("veo-model").value }),
        });
        $("veo-api-key").value = "";
        showToast("Gemini API key saved (0600)");
        appendVeoLog("Saved Gemini API key for Veo 3.1 API.");
        await refreshVeoModal();
      } catch (err) {
        showToast(err.message);
      } finally {
        $("veo-save-key-btn").disabled = false;
      }
    });

    $("veo-save-budget-btn").addEventListener("click", async () => {
      const raw = $("veo-budget-usd").value;
      const monthlyBudgetUsd = Number(raw);
      if (!Number.isFinite(monthlyBudgetUsd) || monthlyBudgetUsd < 0) {
        return showToast("Enter a valid non-negative monthly budget USD");
      }
      $("veo-save-budget-btn").disabled = true;
      try {
        await api("/api/veo/config", {
          method: "PUT",
          body: JSON.stringify({ monthlyBudgetUsd }),
        });
        showToast(`Saved monthly Omni/Veo budget cap ($${monthlyBudgetUsd.toFixed(2)})`);
        appendVeoLog(`Updated monthly Omni/Veo budget cap to $${monthlyBudgetUsd.toFixed(2)}.`);
        await refreshVeoModal();
      } catch (err) {
        showToast(err.message);
      } finally {
        $("veo-save-budget-btn").disabled = false;
      }
    });

    $("veo-clear-key-btn").addEventListener("click", async () => {
      $("veo-clear-key-btn").disabled = true;
      try {
        await api("/api/veo/config", {
          method: "PUT",
          body: JSON.stringify({ clearKey: true }),
        });
        $("veo-api-key").value = "";
        showToast("Cleared saved Gemini API key");
        await refreshVeoModal();
      } catch (err) {
        showToast(err.message);
      } finally {
        $("veo-clear-key-btn").disabled = false;
      }
    });

    $("veo-render-btn").addEventListener("click", async () => {
      if (!state.currentProject) return showToast("Select a project first");
      $("veo-render-btn").disabled = true;
      $("veo-progress-log").textContent = `Starting Veo 3.1 API batch render for ${state.currentProject.id}…`;
      try {
        const out = await api(`/api/projects/${encodeURIComponent(state.currentProject.id)}/veo/render`, {
          method: "POST",
          body: JSON.stringify({
            model: $("veo-model").value,
            resolution: $("veo-resolution").value,
            force: $("veo-force").checked,
            async: true,
          }),
        });
        if (out.async && out.jobId) {
          appendVeoLog(`Queued Veo 3.1 job ${out.jobId}…`);
          showToast(`Veo 3.1 job ${out.jobId} started`);
          return;
        }
        appendVeoLog(`Rendered ${out.renderedCount || 0} clip(s) via ${out.model || "Veo 3.1"}.`);
        showToast("Veo 3.1 render finished");
        $("veo-render-btn").disabled = false;
        await refreshVeoModal();
      } catch (err) {
        appendVeoLog(`Error: ${err.message}`);
        showToast(err.message);
        $("veo-render-btn").disabled = false;
      }
    });

    $("veo-scenes-list").addEventListener("click", async (ev) => {
      const copyBtn = ev.target && ev.target.closest ? ev.target.closest("[data-copy-veo-prompt]") : null;
      if (!copyBtn) return;
      const sceneId = copyBtn.getAttribute("data-copy-veo-prompt");
      const sc = getProjectVeoScenes().find((s) => s.id === sceneId);
      if (!sc) return;
      await copyTextToClipboard(scenePromptText(sc));
      showToast(`Copied prompt for ${sceneId}`);
    });

    $("veo-scenes-list").addEventListener("change", async (ev) => {
      const input = ev.target;
      if (!input || !input.matches || !input.matches("[data-veo-upload-file]")) return;
      const file = input.files && input.files[0];
      if (!file || !state.currentProject) return;
      const outputFile = input.getAttribute("data-veo-upload-file") || file.name || "clip.mp4";
      appendVeoLog(`Uploading ${file.name} as ${outputFile}…`);
      try {
        const res = await fetch(`./api/projects/${encodeURIComponent(state.currentProject.id)}/assets`, {
          method: "POST",
          headers: {
            "x-filename": outputFile,
            "Content-Type": file.type || "video/mp4",
          },
          body: file,
        });
        const data = await res.json();
        if (!res.ok || data.ok === false) {
          throw new Error((data && data.error) || `HTTP ${res.status}`);
        }
        appendVeoLog(`Uploaded ${outputFile} (${Math.round(file.size / 1024)} KB).`);
        showToast(`Uploaded ${outputFile}`);
        await Promise.all([loadProject(state.currentProject.id), refreshVeoModal()]);
      } catch (err) {
        appendVeoLog(`Upload failed: ${err.message}`);
        showToast(`Upload failed: ${err.message}`);
      } finally {
        input.value = "";
      }
    });

    // SSE build progress updates
    const sse = new EventSource("./api/events");
    sse.addEventListener("burner", () => {
      refreshBurnerBadge().catch(() => {});
      if ($("burner-modal") && $("burner-modal").open) {
        loadBurnerStatus(false).catch(() => {});
      }
    });
    sse.addEventListener("colab-progress", (ev) => {
      try {
        const d = JSON.parse(ev.data);
        appendColabLog(formatProgressEvent(d));
        if (d.stage === "finished" || d.stage === "error") {
          $("colab-render-btn").disabled = false;
          if (d.stage === "error") {
            showToast(d.error || "Colab GPU render failed");
          } else {
            showToast(formatProgressEvent(d));
            if (state.currentProject && (!d.projectId || d.projectId === state.currentProject.id)) {
              loadProject(state.currentProject.id).catch(() => {});
            }
          }
          if ($("colab-modal").open) refreshColabModal().catch(() => {});
        }
      } catch {}
    });
    sse.addEventListener("veo-progress", (ev) => {
      schedulePipelineRefresh();
      try {
        const d = JSON.parse(ev.data);
        appendVeoLog(formatProgressEvent(d));
        if (d.stage === "finished" || d.stage === "error") {
          $("veo-render-btn").disabled = false;
          if (d.stage === "error") {
            showToast(d.error || "Veo 3.1 render failed");
          } else {
            showToast(formatProgressEvent(d));
            if (state.currentProject && (!d.projectId || d.projectId === state.currentProject.id)) {
              loadProject(state.currentProject.id).catch(() => {});
            }
          }
          if ($("veo-modal").open) refreshVeoModal().catch(() => {});
        }
      } catch {}
    });
    sse.addEventListener("local-video-progress", () => {
      schedulePipelineRefresh();
    });
    sse.addEventListener("pipeline-run", () => {
      schedulePipelineRefresh();
    });
    sse.addEventListener("daily", () => {
      schedulePipelineRefresh();
    });
    sse.addEventListener("github", () => {
      if ($("github-modal").open) refreshGitHubModal().catch(() => {});
    });
    sse.addEventListener("qa", (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (!state.currentProject || d.projectId !== state.currentProject.id) return;
        loadQaReport().catch(() => {});
        loadProject(state.currentProject.id).catch(() => {});
      } catch {}
    });
    sse.addEventListener("build", (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (!state.currentProject || d.projectId !== state.currentProject.id) return;
        const pb = $("build-progress");
        if (d.stage === "done" || d.stage === "error") {
          pb.hidden = true;
          return;
        }
        pb.hidden = false;
        $("build-progress-fill").style.width = `${d.percent || 10}%`;
        $("build-progress-text").textContent = `${d.stage || "rendering"} ${d.sceneId ? `(${d.sceneId})` : ""} — ${d.percent || 0}%`;
      } catch {}
    });
  }

  function updateBurnerTopbarButton(data) {
    const btn = $("burner-btn");
    const badge = $("burner-status-badge");
    const dot = $("tools-live-dot");
    if (!btn) return;
    const planReason = data && data.plan ? data.plan.reason : "";
    const isConserving = Boolean(
      data && !data.activeJob && (planReason === "weekly_deficit_conserving" || planReason === "economy_mode_active")
    );
    const isLive = Boolean(data && (data.activeJob || (data.enabled && !isConserving)));
    btn.classList.toggle("burner-btn-live", isLive);
    if (dot) dot.hidden = !isLive;
    const labelEl = badge || btn;
    if (data && data.activeJob) {
      labelEl.textContent = `Spin #${data.activeJob.spinNumber || 1}`;
      if (badge) badge.className = "pill warn vs-menu-meta";
    } else if (isConserving) {
      labelEl.textContent = "Conserving";
      if (badge) badge.className = "pill vs-menu-meta";
    } else if (data && data.enabled) {
      labelEl.textContent = "On";
      if (badge) badge.className = "pill ok vs-menu-meta";
    } else {
      labelEl.textContent = "Off";
      if (badge) badge.className = "pill vs-menu-meta";
    }
  }

  function renderBurnerModal(data) {
    updateBurnerTopbarButton(data);
    const planBox = $("burner-plan-box");
    const poolsGrid = $("burner-pools-grid");
    const activeBox = $("burner-active-box");
    const qList = $("burner-queue-list");
    const hList = $("burner-history-list");
    if (!planBox || !poolsGrid || !activeBox) return;

    const plan = (data && data.plan) || {};
    const cfg = (data && data.config) || {};
    const statusLabel = data.enabled ? "ENABLED" : "PAUSED";
    const usageNote = data.usage && data.usage.error ? ` · Usage error: ${data.usage.error}` : "";
    planBox.textContent = `[${statusLabel}] ${plan.summary || "Waiting for usage metrics"}${data.lastResult ? ` · last=${data.lastResult}` : ""}${usageNote}`;

    const poolEntries = Object.values(plan.pools || {});
    poolsGrid.innerHTML = poolEntries.length
      ? poolEntries
          .map((p) => {
            const pct = p.weeklyPct !== null && p.weeklyPct !== undefined ? p.weeklyPct : 0;
            const badgeClass =
              p.status === "weekly-sprint" || p.status === "5h-sprint"
                ? "burner-badge-sprint"
                : p.status === "steady" || p.status === "surplus"
                  ? "burner-badge-active"
                  : p.status === "conserving" || p.status === "economy-paused"
                    ? "burner-badge-conserve"
                    : p.status === "exhausted" || p.status === "reserve"
                      ? "burner-badge-warn"
                      : "";
            const fiveLabel = p.fiveHourPct !== null && p.fiveHourPct !== undefined ? `${p.fiveHourPct}%` : "n/a";
            const wkLeft = p.weeklyHoursLeft !== null && p.weeklyHoursLeft !== undefined ? `${p.weeklyHoursLeft}h` : "n/a";
            const modelLine = p.recommendedModel ? `${p.recommendedModel} (${p.recommendedTier})` : "—";
            const surplusNum = Number(p.weeklySurplusPct);
            const paceLine =
              p.expectedWeeklyPct !== null && p.expectedWeeklyPct !== undefined && Number.isFinite(surplusNum)
                ? ` · pace ${p.expectedWeeklyPct}%, ${surplusNum >= 0 ? "+" : ""}${surplusNum}%`
                : "";
            const conserveLine =
              p.status === "conserving"
                ? `<br />Conserving: need ≥ +${esc(String(p.effectiveMinSurplusPct ?? 0))}% surplus (~${esc(String(p.estimatedRecoveryHours ?? 0))}h idle to recover)`
                : "";
            return `
              <div class="burner-pool-card">
                <div class="burner-pool-head">
                  <strong>${esc(String(p.pool || "").toUpperCase())}</strong>
                  <span class="burner-badge ${badgeClass}">${esc(p.status || "unknown")}</span>
                </div>
                <progress class="burner-progress" max="100" value="${esc(String(Math.max(0, Math.min(100, pct))))}"></progress>
                <div class="burner-pool-meta">
                  Weekly: <strong>${esc(String(p.weeklyPct ?? "n/a"))}%</strong> (${esc(wkLeft)} left${esc(paceLine)}) · 5h: <strong>${esc(fiveLabel)}</strong><br />
                  Burnable: ${esc(String(p.burnableWeeklyPct ?? 0))}% wk / ${esc(String(p.burnable5hPct ?? 0))}% 5h · Passes now: <strong>${esc(String(p.estimatedPassesNow ?? 0))}</strong><br />
                  Target: ${esc(modelLine)} · Cooldown: ${esc(String(p.recommendedCooldownSec ?? "—"))}s${conserveLine}
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="daily-item">No AGY quota pool metrics available yet.</div>`;

    if (data.activeJob) {
      const aj = data.activeJob;
      activeBox.innerHTML = `<strong>Active Spin #${esc(String(aj.spinNumber || 1))}:</strong> ${esc(aj.projectId)} [${esc(aj.phase)}] via <code>${esc(aj.model)}</code> (${esc(aj.status)})`;
    } else if (data.activeProjectId) {
      const q = data.activeProjectQuality;
      const ps = data.activeProjectState;
      const qText = q
        ? `composite ${q.compositeScore}/100 · audit ${q.auditScore ?? "n/a"} · truth ${q.truthScore ?? "n/a"} · pkg ${q.packagingScore ?? "n/a"} · fails ${q.totalFailCount}`
        : "quality pending";
      const spText = ps ? `spins ${ps.spinCount || 0}` : "spins 0";
      activeBox.innerHTML = `<strong>Next / Active Project:</strong> ${esc(data.activeProjectId)} (${esc(spText)} · ${esc(qText)})`;
    } else {
      activeBox.textContent = "No active spin running. Click Spin Once Now or Start Burning.";
    }

    $("burner-reserve-weekly").value = cfg.reserveWeeklyPct ?? 6;
    $("burner-reserve-5h").value = cfg.reserve5hPct ?? 10;
    $("burner-min-reserve").value = cfg.minReserveFloorPct ?? 2;
    $("burner-sprint-hours").value = cfg.weeklySprintHours ?? 24;
    $("burner-min-spins").value = cfg.minSpinsPerVideo ?? 3;
    $("burner-max-spins").value = cfg.maxSpinsPerVideo ?? 6;
    $("burner-perfection").value = cfg.perfectionScore ?? 95;
    $("burner-format").value = cfg.defaultFormat || "9:16";
    $("burner-pinned-id").value = cfg.pinnedProjectId || "";
    $("burner-min-surplus").value = cfg.minWeeklySurplusPct ?? 2;
    $("burner-cross-pool-buffer").value = cfg.crossPoolScarcityBufferPct ?? 5;
    $("burner-conserve-deficit").checked = cfg.conserveOnDeficit !== false;
    $("burner-pool-gemini").checked = (cfg.allowedPools || []).includes("gemini");
    $("burner-pool-claude").checked = (cfg.allowedPools || []).includes("claude");
    $("burner-src-daily").checked = (cfg.sources || []).includes("daily-research");
    $("burner-src-aquarium").checked = (cfg.sources || []).includes("aquarium-series");
    $("burner-yield").checked = cfg.yieldToInteractive !== false;
    $("burner-polish-first").checked = cfg.polishExistingFirst !== false;
    $("burner-autopublish").checked = Boolean(cfg.autoPublish);

    const queue = Array.isArray(cfg.topicQueue) ? cfg.topicQueue : [];
    qList.innerHTML = queue.length
      ? queue
          .map(
            (t) => `
              <div class="daily-item burner-queue-row">
                <span><strong>${esc(t.title)}</strong> (${esc(t.format || "9:16")})</span>
                <button class="btn" type="button" data-burner-rm="${esc(t.id)}">Remove</button>
              </div>
            `
          )
          .join("")
      : `<div class="daily-item">Queue is empty. Burner will polish ungraduated drafts first, then auto-generate from selected sources.</div>`;

    const hist = Array.isArray(data.history) ? data.history : [];
    hList.innerHTML = hist.length
      ? hist
          .slice(0, 12)
          .map(
            (h) => `
              <div class="daily-item burner-history-row">
                <span><strong>${esc(h.projectId)}</strong> #${esc(String(h.spinNumber || "?"))} [${esc(h.phase || "")}] · ${esc(h.model || "")}</span>
                <span>${esc(h.status || "")} · score ${esc(String(h.scoreBefore ?? "?"))}→${esc(String(h.scoreAfter ?? "?"))} · Δwk ${esc(String(h.weeklyDeltaPct ?? "?"))}%</span>
              </div>
            `
          )
          .join("")
      : `<div class="daily-item">No completed burner spins yet.</div>`;
  }

  async function loadBurnerStatus(refresh = false) {
    const data = await api(`/api/burner/status${refresh ? "?refresh=1" : ""}`);
    renderBurnerModal(data);
    return data;
  }

  async function refreshBurnerBadge() {
    try {
      const data = await api("/api/burner/status");
      updateBurnerTopbarButton(data);
    } catch {}
  }

  function readBurnerConfigForm() {
    const allowedPools = [];
    if ($("burner-pool-gemini").checked) allowedPools.push("gemini");
    if ($("burner-pool-claude").checked) allowedPools.push("claude");
    const sources = [];
    if ($("burner-src-daily").checked) sources.push("daily-research");
    if ($("burner-src-aquarium").checked) sources.push("aquarium-series");
    return {
      reserveWeeklyPct: Number($("burner-reserve-weekly").value),
      reserve5hPct: Number($("burner-reserve-5h").value),
      minReserveFloorPct: Number($("burner-min-reserve").value),
      weeklySprintHours: Number($("burner-sprint-hours").value),
      minSpinsPerVideo: Number($("burner-min-spins").value),
      maxSpinsPerVideo: Number($("burner-max-spins").value),
      perfectionScore: Number($("burner-perfection").value),
      defaultFormat: $("burner-format").value,
      pinnedProjectId: $("burner-pinned-id").value.trim(),
      conserveOnDeficit: $("burner-conserve-deficit").checked,
      minWeeklySurplusPct: Number($("burner-min-surplus").value),
      crossPoolScarcityBufferPct: Number($("burner-cross-pool-buffer").value),
      allowedPools: allowedPools.length ? allowedPools : ["gemini", "claude"],
      sources: sources.length ? sources : ["daily-research", "aquarium-series"],
      yieldToInteractive: $("burner-yield").checked,
      polishExistingFirst: $("burner-polish-first").checked,
      autoPublish: $("burner-autopublish").checked,
    };
  }

  function bindBurnerEvents() {
    const btn = $("burner-btn");
    if (!btn) return;
    btn.addEventListener("click", async () => {
      $("burner-modal").showModal();
      try {
        await loadBurnerStatus(true);
      } catch (err) {
        $("burner-plan-box").textContent = `Failed to load burner status: ${err.message}`;
      }
    });
    $("close-burner-modal").addEventListener("click", () => $("burner-modal").close());
    $("burner-refresh-btn").addEventListener("click", () => {
      loadBurnerStatus(true).catch((err) => showToast(`Burner refresh failed: ${err.message}`));
    });
    $("burner-save-cfg-btn").addEventListener("click", async () => {
      try {
        await api("/api/burner/config", { method: "PUT", body: JSON.stringify(readBurnerConfigForm()) });
        await loadBurnerStatus(false);
        showToast("Token Burner settings saved");
      } catch (err) {
        showToast(`Save failed: ${err.message}`);
      }
    });
    $("burner-start-btn").addEventListener("click", async () => {
      try {
        const res = await api("/api/burner/start", {
          method: "POST",
          body: JSON.stringify({ projectId: $("burner-pinned-id").value.trim() || "" }),
        });
        renderBurnerModal(res.status);
        showToast("Token Burner started");
      } catch (err) {
        showToast(`Start failed: ${err.message}`);
      }
    });
    $("burner-stop-btn").addEventListener("click", async () => {
      try {
        const res = await api("/api/burner/stop", { method: "POST", body: JSON.stringify({}) });
        renderBurnerModal(res.status);
        showToast("Token Burner stopped");
      } catch (err) {
        showToast(`Stop failed: ${err.message}`);
      }
    });
    $("burner-spin-btn").addEventListener("click", async () => {
      try {
        const out = await api("/api/burner/tick", {
          method: "POST",
          body: JSON.stringify({ force: true, projectId: $("burner-pinned-id").value.trim() || "" }),
        });
        await loadBurnerStatus(false);
        showToast(`Burner: ${out.action}${out.activeJob ? ` (${out.activeJob.phase})` : out.reason ? ` (${out.reason})` : ""}`);
      } catch (err) {
        showToast(`Spin failed: ${err.message}`);
      }
    });
    $("burner-dryrun-btn").addEventListener("click", async () => {
      try {
        const out = await api("/api/burner/tick", {
          method: "POST",
          body: JSON.stringify({ dryRun: true, projectId: $("burner-pinned-id").value.trim() || "" }),
        });
        $("burner-active-box").textContent =
          out.action === "would_enqueue"
            ? `DRY RUN: Would spin #${out.spinNumber} [${out.phase}] on '${out.projectId}' using ${out.model} (${out.pool}, tier=${out.tier}, reason=${out.selectionReason}).`
            : `DRY RUN: ${out.action} (${out.reason || "ok"})`;
      } catch (err) {
        showToast(`Dry run failed: ${err.message}`);
      }
    });
    $("burner-pin-current-btn").addEventListener("click", async () => {
      const pid = state.currentProject ? state.currentProject.id : "";
      if (!pid) return showToast("Select a video project first");
      try {
        await api("/api/burner/pin", { method: "POST", body: JSON.stringify({ projectId: pid }) });
        await loadBurnerStatus(false);
        showToast(`Pinned '${pid}' to Token Burner`);
      } catch (err) {
        showToast(`Pin failed: ${err.message}`);
      }
    });
    $("burner-add-topic-btn").addEventListener("click", async () => {
      const title = $("burner-topic-title").value.trim();
      if (!title) return showToast("Enter a topic title");
      try {
        await api("/api/burner/queue", {
          method: "POST",
          body: JSON.stringify({
            title,
            format: $("burner-topic-format").value,
            ramble: $("burner-topic-ramble").value.trim(),
          }),
        });
        $("burner-topic-title").value = "";
        $("burner-topic-ramble").value = "";
        await loadBurnerStatus(false);
        showToast("Topic queued for Token Burner");
      } catch (err) {
        showToast(`Queue failed: ${err.message}`);
      }
    });
    $("burner-queue-list").addEventListener("click", async (ev) => {
      const rmBtn = ev.target.closest("[data-burner-rm]");
      if (!rmBtn) return;
      const tid = rmBtn.getAttribute("data-burner-rm");
      try {
        await api(`/api/burner/queue/${encodeURIComponent(tid)}`, { method: "DELETE" });
        await loadBurnerStatus(false);
      } catch (err) {
        showToast(`Remove failed: ${err.message}`);
      }
    });
  }

  let pipelineRefreshTimer = null;
  let pipelinePollTimer = null;
  let pipelineLoading = false;

  function schedulePipelineRefresh() {
    if (pipelineRefreshTimer) return;
    pipelineRefreshTimer = setTimeout(() => {
      pipelineRefreshTimer = null;
      loadPipelineDashboard().catch(() => {});
    }, 1200);
  }

  function formatLocalSlot(iso, tz) {
    if (!iso) return "—";
    try {
      return new Intl.DateTimeFormat("en-US", {
        timeZone: tz || "America/New_York",
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      }).format(new Date(iso));
    } catch {
      return String(iso);
    }
  }

  function formatEtaCountdown(iso) {
    const ms = Date.parse(String(iso || ""));
    if (!Number.isFinite(ms)) return "";
    const diffMin = Math.round((ms - Date.now()) / 60000);
    if (diffMin <= 0) return "due now";
    if (diffMin < 60) return `in ${diffMin}m`;
    const hrs = Math.floor(diffMin / 60);
    const mins = diffMin % 60;
    return mins > 0 ? `in ${hrs}h ${mins}m` : `in ${hrs}h`;
  }

  function engineBadgeHtml(engine) {
    if (engine === "cel-2d") return '<span class="engine-badge engine-badge-other">Cel 2D</span>';
    if (engine === "omni-video") return '<span class="engine-badge engine-badge-omni">Omni (Exp)</span>';
    if (engine === "hybrid-local-paper") return '<span class="engine-badge engine-badge-gpu">Hybrid (Exp)</span>';
    if (engine === "local-video") return '<span class="engine-badge engine-badge-gpu">GTX 1070 (Exp)</span>';
    if (engine === "colab-video") return '<span class="engine-badge engine-badge-omni">Colab (Exp)</span>';
    return '<span class="engine-badge engine-badge-other">2D</span>';
  }

  function truncateShort(str, maxLen) {
    const s = String(str || "").trim();
    if (!s || s.length <= maxLen) return s;
    return `${s.slice(0, Math.max(1, maxLen - 1)).trim()}…`;
  }

  function renderPipelineDashboard(data) {
    if (!data || !data.ok) return;
    const sched = data.schedule || {};
    const tz = sched.scheduleTimezone || "America/New_York";
    const engines = data.engines || {};
    const omni = engines.omni || {};
    const gpu = engines.localGpu || {};
    const remoteJob = gpu.remoteJob || null;
    const scheduled = Array.isArray(data.scheduledVideos) ? data.scheduledVideos : [];
    const recentPub = Array.isArray(data.recentPublished) ? data.recentPublished : [];
    const builds = Array.isArray(data.buildingProjects) ? data.buildingProjects : [];
    const jobs = Array.isArray(data.activeJobs) ? data.activeJobs : [];
    const ideas = Array.isArray(data.ideas) ? data.ideas : [];
    const viewerReqs = Array.isArray(data.viewerRequests) ? data.viewerRequests : [];
    const runnerRuns = Array.isArray(data.pipelineRuns) ? data.pipelineRuns : [];

    // Topbar live pill
    const topPill = $("pipeline-status-pill");
    const topText = $("pipeline-status-text");
    const activeCount = jobs.filter((j) => ["running", "upscaling", "cooling", "queued", "loading"].includes(j.status)).length;
    if (topPill) {
      topPill.classList.remove("live", "warn");
      const targetTextEl = topText || topPill;
      if (remoteJob && ["running", "upscaling", "cooling", "queued", "loading"].includes(remoteJob.status)) {
        const pct = Number.isFinite(remoteJob.progressPct) ? `${remoteJob.progressPct}%` : remoteJob.status;
        const projName = remoteJob.projectTitle || remoteJob.projectId || "";
        const clipTag = remoteJob.clipIndex && remoteJob.totalClips ? ` (${remoteJob.clipIndex}/${remoteJob.totalClips})` : "";
        if (projName) {
          targetTextEl.textContent = `GPU ${pct} · ${truncateShort(projName, 22)}${clipTag}`;
          const clipDetail = [
            remoteJob.clipIndex && remoteJob.totalClips ? `Clip ${remoteJob.clipIndex}/${remoteJob.totalClips}` : "",
            remoteJob.clipFile || "",
          ].filter(Boolean).join(" ");
          topPill.title = `Rendering: ${projName}${clipDetail ? ` — ${clipDetail}` : ""} · ${remoteJob.status} ${pct} · ${scheduled.length} scheduled`;
        } else {
          targetTextEl.textContent = `GPU ${pct} · ${scheduled.length} sched`;
          topPill.title = `Local GPU Worker: ${remoteJob.status} ${pct} · ${scheduled.length} scheduled`;
        }
        topPill.classList.add(remoteJob.status === "cooling" ? "warn" : "live");
      } else if (activeCount > 0) {
        targetTextEl.textContent = `${activeCount} active · ${scheduled.length} sched`;
        topPill.title = `${activeCount} active render job(s) · ${scheduled.length} scheduled`;
        topPill.classList.add("live");
      } else {
        targetTextEl.textContent = `${scheduled.length} scheduled`;
        topPill.title = `Open live pipeline monitor (${scheduled.length} scheduled)`;
      }
    }

    if ($("pipe-overall-pill")) {
      $("pipe-overall-pill").textContent = activeCount > 0 ? `Pipeline: ${activeCount} running` : "Pipeline: idle";
    }
    if ($("pipe-updated-label")) {
      $("pipe-updated-label").textContent = `Updated ${new Date(data.generatedAt || Date.now()).toLocaleTimeString()} · ${tz}`;
    }

    // 2D Animation & Blink Shared Library card
    const a2d = data.animation2d || {};
    if ($("pipe-2d-pill")) {
      $("pipe-2d-pill").textContent = a2d.experimentalEnginesEnabled ? "2D + Exp" : "Primary · $0";
    }
    if ($("pipe-2d-assets-text")) {
      $("pipe-2d-assets-text").textContent = `${a2d.totalAssets || 0} assets`;
    }
    if ($("pipe-2d-list")) {
      $("pipe-2d-list").innerHTML = [
        `<dt>Active Engine</dt><dd>${esc(a2d.primaryEngine === "cel-2d" ? "12fps Cel Sheet Engine" : "2D Paper Craft & Articulated Rigs")}</dd>`,
        `<dt>Cel Sheets</dt><dd>${esc(a2d.celSheetCount || 0)}</dd>`,
        `<dt>Blink Rigs / Studio Rigs</dt><dd>${esc(a2d.blinkRigCount || 0)} Blink · ${esc(a2d.studioRigCount || 0)} Studio</dd>`,
        `<dt>Backdrops &amp; Props</dt><dd>${esc(a2d.backdropCount || 0)} bg · ${esc(a2d.propCount || 0)} props</dd>`,
        `<dt>Blink Sync</dt><dd>${a2d.blinkAvailable ? "Connected" : "Offline"}</dd>`,
      ].join("");
    }

    // Omni card (Experimental)
    const b = omni.budget || {};
    const pctUsed = Math.max(0, Math.min(100, Number(b.percentUsed || 0)));
    if ($("pipe-omni-pill")) {
      $("pipe-omni-pill").textContent = omni.enabledInDaily
        ? (omni.configured ? (omni.activeJob ? "rendering" : "daily opt-in") : "unconfigured")
        : "experimental · off";
    }
    if ($("pipe-omni-budget-text")) {
      $("pipe-omni-budget-text").textContent = `$${Number(b.spentUsd || 0).toFixed(2)} / $${Number(b.monthlyBudgetUsd || 35).toFixed(2)} (${pctUsed.toFixed(1)}%)`;
    }
    if ($("pipe-omni-budget-bar")) $("pipe-omni-budget-bar").value = pctUsed;
    if ($("pipe-omni-detail")) {
      $("pipe-omni-detail").textContent = `${omni.defaultModel || "gemini-omni-1.2-flash"} · ${b.clipCount || 0} clips ($${Number(b.remainingUsd || 0).toFixed(2)} left) · ${omni.enabledInDaily ? "Opted in" : "Off for daily runs"}`;
    }

    // Local GPU Worker card
    const totalVram = Number(gpu.vramTotalMB || 0);
    const freeVram = Number(gpu.vramFreeMB || 0);
    const usedVram = Math.max(0, totalVram - freeVram);
    const vramPct = totalVram > 0 ? Math.min(100, (usedVram / totalVram) * 100) : 0;
    if ($("pipe-gpu-pill")) {
      const baseState = !gpu.ok ? "offline" : remoteJob ? remoteJob.status : "idle";
      $("pipe-gpu-pill").textContent = gpu.enabledInDaily ? baseState : `experimental · ${baseState}`;
    }
    if ($("pipe-gpu-temps")) {
      const gt = gpu.gpuTempC ?? "—";
      const ct = gpu.cpuTempC ?? "—";
      const pw = gpu.gpuPowerW !== undefined && gpu.gpuPowerW !== null ? Number(gpu.gpuPowerW).toFixed(0) : "—";
      $("pipe-gpu-temps").textContent = `GPU ${gt}°C · CPU ${ct}°C · ${pw}W`;
    }
    if ($("pipe-gpu-vram-text")) {
      $("pipe-gpu-vram-text").textContent = totalVram > 0 ? `${freeVram} MB free / ${totalVram} MB` : "—";
    }
    if ($("pipe-gpu-vram-bar")) $("pipe-gpu-vram-bar").value = vramPct;

    const projBox = $("pipe-gpu-project-box");
    const projTitleEl = $("pipe-gpu-project-title");
    const projMetaEl = $("pipe-gpu-project-meta");
    const projOpenBtn = $("pipe-gpu-open-btn");
    const remoteActive = remoteJob && ["queued", "running", "cooling", "upscaling", "encoding", "loading"].includes(remoteJob.status);
    if (projBox) {
      projBox.hidden = !remoteActive;
      if (remoteActive) {
        if (projTitleEl) {
          projTitleEl.textContent = remoteJob.projectTitle || remoteJob.projectId || "External GPU Job";
          projTitleEl.title = remoteJob.projectTitle || remoteJob.projectId || "";
        }
        if (projMetaEl) {
          const metaParts = [];
          if (remoteJob.clipIndex && remoteJob.totalClips) metaParts.push(`Clip ${remoteJob.clipIndex}/${remoteJob.totalClips}`);
          if (remoteJob.clipFile) metaParts.push(remoteJob.clipFile);
          if (remoteJob.projectId) metaParts.push(remoteJob.projectId);
          else if (remoteJob.prompt) metaParts.push(truncateShort(remoteJob.prompt, 64));
          projMetaEl.textContent = metaParts.join(" · ") || remoteJob.id || "—";
          projMetaEl.title = metaParts.join(" · ");
        }
        if (projOpenBtn) {
          projOpenBtn.hidden = !remoteJob.projectId;
          projOpenBtn.setAttribute("data-pipe-open", remoteJob.projectId || "");
        }
      }
    }

    const jobPct = remoteJob && Number.isFinite(remoteJob.progressPct) ? remoteJob.progressPct : 0;
    if ($("pipe-gpu-job-label")) {
      if (remoteJob) {
        const ch = remoteJob.chunkIndex && remoteJob.totalChunks ? `Chunk ${remoteJob.chunkIndex}/${remoteJob.totalChunks}` : "";
        const st = remoteJob.step && remoteJob.totalSteps ? `Step ${remoteJob.step}/${remoteJob.totalSteps}` : "";
        $("pipe-gpu-job-label").textContent = [remoteJob.status, ch, st].filter(Boolean).join(" · ") || "Active";
      } else {
        $("pipe-gpu-job-label").textContent = gpu.ok ? "Idle" : "Unreachable";
      }
    }
    if ($("pipe-gpu-job-pct")) $("pipe-gpu-job-pct").textContent = `${jobPct}%`;
    if ($("pipe-gpu-job-bar")) $("pipe-gpu-job-bar").value = jobPct;
    if ($("pipe-gpu-detail")) {
      $("pipe-gpu-detail").textContent = remoteJob && remoteJob.message
        ? remoteJob.message
        : gpu.enabledInDaily
          ? "Experimental local I2V (daily opt-in active)"
          : "Experimental local I2V (off for daily runs)";
    }

    // Cadence card
    if ($("pipe-burner-pill")) {
      $("pipe-burner-pill").textContent = sched.burnerEnabled ? "Burner: ON" : "Burner: OFF";
    }
    if ($("pipe-cadence-list")) {
      const nextPrimary = sched.nextSlots ? formatLocalSlot(sched.nextSlots.omniPublishAt, tz) : "—";
      const expMode = sched.experimentalEnginesEnabled ? "Experimental ON" : "2D Only (GPU/Omni Off)";
      $("pipe-cadence-list").innerHTML = [
        `<dt>Daily Timer</dt><dd>${esc(sched.timerSchedule || "06:00 local")}</dd>`,
        `<dt>Daily Engine</dt><dd>${esc(sched.shortVisualEngine || "layered-2d")}</dd>`,
        `<dt>Mode</dt><dd>${esc(expMode)}</dd>`,
        `<dt>Next Publish Slot</dt><dd>${esc(nextPrimary)}</dd>`,
        `<dt>Auto-Schedule</dt><dd>${sched.schedulePublishing ? "Enabled" : "Immediate"}</dd>`,
      ].join("");
    }

    // Scheduled & Recent Releases
    if ($("pipe-scheduled-count")) {
      $("pipe-scheduled-count").textContent = `${scheduled.length} scheduled · ${recentPub.length} recent`;
    }
    if ($("pipe-scheduled-list")) {
      const rows = [];
      for (const v of scheduled) {
        rows.push(
          `<div class="pipeline-row">
            <div class="pipeline-row-head">
              <span class="pipeline-row-title">${esc(v.title)}</span>
              ${engineBadgeHtml(v.engine)}
            </div>
            <div class="pipeline-row-meta">
              <span>📅 ${esc(formatLocalSlot(v.publishAt, tz))} (${esc(formatEtaCountdown(v.publishAt))})</span>
              ${v.auditScore !== null ? `<span>Audit ${esc(v.auditScore)} (${esc(v.auditGrade || "")})</span>` : ""}
              ${v.url ? `<a class="pipe-link" href="${esc(v.url)}" target="_blank" rel="noopener">YouTube ↗</a>` : ""}
              <button class="btn" type="button" data-pipe-open="${esc(v.id)}">Open</button>
            </div>
          </div>`
        );
      }
      for (const v of recentPub.slice(0, 4)) {
        rows.push(
          `<div class="pipeline-row">
            <div class="pipeline-row-head">
              <span class="pipeline-row-title">${esc(v.title)}</span>
              ${engineBadgeHtml(v.engine)}
            </div>
            <div class="pipeline-row-meta">
              <span>Published · ${esc(v.privacyStatus)}</span>
              ${v.url ? `<a class="pipe-link" href="${esc(v.url)}" target="_blank" rel="noopener">Watch ↗</a>` : ""}
              <button class="btn" type="button" data-pipe-open="${esc(v.id)}">Open</button>
            </div>
          </div>`
        );
      }
      $("pipe-scheduled-list").innerHTML = rows.length ? rows.join("") : '<p class="muted-label">No scheduled releases yet.</p>';
    }

    // Active & In-Progress Builds + Persistent Runner Queue
    const stageClass = (st) => {
      if (st === "completed") return "stage-pill-ok";
      if (st === "needs_attention" || st === "queued" || st === "failed_over") return "stage-pill-warn";
      if (st === "failed" || st === "cancelled") return "stage-pill-err";
      return "stage-pill-active";
    };
    const activeRunnerRuns = runnerRuns.filter((r) => !["completed", "failed", "cancelled", "failed_over"].includes(r.stage));
    if ($("pipe-builds-count")) {
      $("pipe-builds-count").textContent = `${activeRunnerRuns.length + activeCount} active · ${builds.length} in progress`;
    }
    if ($("pipe-runner-list")) {
      const rRows = runnerRuns.slice(0, 6).map((r) => {
        const isTerminal = ["completed", "needs_attention", "failed", "cancelled", "failed_over"].includes(r.stage);
        const canRetry = ["needs_attention", "failed", "cancelled", "failed_over"].includes(r.stage);
        const canCancel = !isTerminal;
        const displayTitle = r.projectTitle || r.projectId;
        const showSlug = r.projectTitle && r.projectTitle !== r.projectId;
        const clipMeta = [
          r.clipNumber && r.totalClips ? `Clip ${r.clipNumber}/${r.totalClips}` : "",
          r.activeRemoteClipFile || r.activeClipFile || "",
        ].filter(Boolean).join(" · ");
        const subMeta = [clipMeta, showSlug ? r.projectId : ""].filter(Boolean).join(" · ");
        return `<div class="pipeline-row">
          <div class="pipeline-row-head">
            <span class="pipeline-row-title">${esc(displayTitle)}</span>
            <span class="pill ${stageClass(r.stage)}">${esc(r.stage)}</span>
          </div>
          ${subMeta ? `<div class="pipeline-row-slug">${esc(subMeta)}</div>` : ""}
          <div class="pipeline-row-meta">
            ${engineBadgeHtml(r.engine)}
            <span>${esc(r.lastMessage || "")}</span>
            ${r.gracefulPublish ? `<span class="pill stage-pill-warn">Graceful publish</span>` : ""}
            ${r.failoverReplacementProjectId ? `<span>→ Next topic: ${esc(r.failoverReplacementProjectId)}</span>` : ""}
            ${r.youtube && r.youtube.url ? `<a class="pipe-link" href="${esc(r.youtube.url)}" target="_blank" rel="noopener">YouTube ↗</a>` : ""}
            <button class="btn btn-sm" type="button" data-pipe-open="${esc(r.projectId)}">Open</button>
            ${canRetry ? `<button class="btn btn-sm" type="button" data-pipe-retry="${esc(r.id)}">Retry</button>` : ""}
            ${canCancel ? `<button class="btn btn-sm btn-ghost" type="button" data-pipe-cancel="${esc(r.id)}">Cancel</button>` : ""}
          </div>
        </div>`;
      });
      $("pipe-runner-list").innerHTML = rRows.join("");
    }
    if ($("pipe-builds-list")) {
      const bRows = [];
      for (const bp of builds) {
        const chips = (bp.clips || []).map((c, idx) =>
          `<span class="clip-chip${c.ready ? " done" : ""}" title="${esc(c.src || c.sceneId)}">${c.ready ? "✓" : "⏳"} c${idx + 1}</span>`
        ).join("");
        const hasActiveRunner = runnerRuns.some((r) => r.projectId === bp.id && !["completed", "failed", "cancelled", "needs_attention", "failed_over"].includes(r.stage));
        bRows.push(
          `<div class="pipeline-row">
            <div class="pipeline-row-head">
              <span class="pipeline-row-title">${esc(bp.title)}</span>
              ${engineBadgeHtml(bp.engine)}
            </div>
            <div class="pipeline-row-meta">
              <span>${bp.clipsReady}/${bp.totalScenes} clips ready</span>
              ${bp.latestRevision ? `<span>Latest: ${esc(bp.latestRevision)}</span>` : ""}
              <button class="btn" type="button" data-pipe-open="${esc(bp.id)}">Open</button>
              ${!hasActiveRunner ? `<button class="btn btn-sky" type="button" data-pipe-enqueue="${esc(bp.id)}">⚡ Auto-Finish</button>` : ""}
            </div>
            <div class="clip-chips">${chips}</div>
          </div>`
        );
      }
      $("pipe-builds-list").innerHTML = bRows.length ? bRows.join("") : '<p class="muted-label">All GPU/Omni projects are published or scheduled.</p>';
    }

    // Live log tail
    if ($("pipe-live-log")) {
      const activeRun = runnerRuns.find((r) => !["completed", "failed", "cancelled"].includes(r.stage));
      const primaryJob = jobs.find((j) => ["running", "upscaling", "cooling"].includes(j.status)) || jobs[0];
      if (activeRun && Array.isArray(activeRun.logs) && activeRun.logs.length) {
        $("pipe-live-log").textContent = `[runner · ${activeRun.stage}] ${activeRun.projectId}\n${activeRun.logs.slice(-14).join("\n")}`;
      } else if (primaryJob && Array.isArray(primaryJob.logs) && primaryJob.logs.length) {
        $("pipe-live-log").textContent = `[${primaryJob.kind} · ${primaryJob.status}] ${primaryJob.id}\n${primaryJob.logs.slice(-14).join("\n")}`;
      } else if (remoteJob && remoteJob.message) {
        $("pipe-live-log").textContent = `[local-video · ${remoteJob.status}] ${remoteJob.id}\n${remoteJob.message}`;
      } else {
        $("pipe-live-log").textContent = "No active render log yet.";
      }
    }

    // Idea Queue & Viewer Requests
    if ($("pipe-ideas-list")) {
      const iRows = [];
      for (const it of ideas) {
        iRows.push(
          `<div class="pipeline-row">
            <div class="pipeline-row-head">
              <span class="pipeline-row-title">${esc(it.title)}</span>
              <span class="pill">${esc(it.source || "idea")}</span>
            </div>
            <div class="pipeline-row-meta">
              ${it.requestedBy ? `<span>From ${esc(it.requestedBy)}</span>` : ""}
              ${it.viewerAngle ? `<span>${esc(it.viewerAngle)}</span>` : ""}
              <button class="btn" type="button" data-pipe-rm-idea="${esc(it.id)}">Remove</button>
            </div>
          </div>`
        );
      }
      for (const vr of viewerReqs.slice(0, 5)) {
        if (ideas.some((i) => i.commentId && i.commentId === vr.commentId)) continue;
        iRows.push(
          `<div class="pipeline-row">
            <div class="pipeline-row-head">
              <span class="pipeline-row-title">${esc(vr.topicTitle || "Viewer request")}</span>
              <span class="pill">${esc(vr.status || "queued")}</span>
            </div>
            <div class="pipeline-row-meta">
              <span>${esc(vr.author || "viewer")}</span>
              <span>${esc(vr.viewerAngle || "")}</span>
              ${vr.youtubeUrl ? `<a class="pipe-link" href="${esc(vr.youtubeUrl)}" target="_blank" rel="noopener">Published ↗</a>` : ""}
            </div>
          </div>`
        );
      }
      $("pipe-ideas-list").innerHTML = iRows.length
        ? iRows.join("")
        : '<p class="muted-label">Queue empty — 6:00 AM daily run will automatically replicate the top trending Short from our benchmark.</p>';
    }
  }

  async function loadPipelineDashboard() {
    if (pipelineLoading) return;
    pipelineLoading = true;
    try {
      const data = await api("/api/pipeline/dashboard");
      renderPipelineDashboard(data);
    } finally {
      pipelineLoading = false;
    }
  }

  function bindPipelineEvents() {
    const pill = $("pipeline-status-pill");
    if (pill) {
      pill.addEventListener("click", () => {
        if ($("manual-workspace") && !$("manual-workspace").hidden) setStudioMode("auto");
        activateStageTab("pipeline");
        loadPipelineDashboard().catch(() => {});
      });
    }
    const refreshBtn = $("pipeline-refresh-btn");
    if (refreshBtn) refreshBtn.addEventListener("click", () => loadPipelineDashboard().catch((e) => showToast(e.message)));

    const runBtn = $("pipeline-run-daily-btn");
    if (runBtn) {
      runBtn.addEventListener("click", async () => {
        runBtn.disabled = true;
        try {
          const out = await api("/api/daily/run", { method: "POST", body: JSON.stringify({}) });
          showToast(out.ok ? "Daily Omni + GTX 1070 pipeline started!" : "Daily trigger failed");
          await loadPipelineDashboard();
        } catch (err) {
          showToast(`Daily run failed: ${err.message}`);
        } finally {
          runBtn.disabled = false;
        }
      });
    }

    const addForm = $("pipe-add-idea-form");
    if (addForm) {
      addForm.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const input = $("pipe-idea-title");
        const title = input ? input.value.trim() : "";
        if (!title) return showToast("Enter an idea title");
        try {
          await api("/api/daily/ideas", {
            method: "POST",
            body: JSON.stringify({ title, source: "manual", priority: "normal" }),
          });
          input.value = "";
          showToast("Queued daily Short idea");
          await loadPipelineDashboard();
        } catch (err) {
          showToast(`Queue failed: ${err.message}`);
        }
      });
    }

    const viewEl = $("view-pipeline");
    if (viewEl) {
      viewEl.addEventListener("click", async (ev) => {
        const openBtn = ev.target.closest("[data-pipe-open]");
        if (openBtn) {
          const pid = openBtn.getAttribute("data-pipe-open");
          await loadProject(pid);
          $("tab-player").click();
          return;
        }
        const rmBtn = ev.target.closest("[data-pipe-rm-idea]");
        if (rmBtn) {
          const id = rmBtn.getAttribute("data-pipe-rm-idea");
          await api(`/api/daily/ideas/${encodeURIComponent(id)}`, { method: "DELETE" });
          await loadPipelineDashboard();
          return;
        }
        const enqBtn = ev.target.closest("[data-pipe-enqueue]");
        if (enqBtn) {
          const pid = enqBtn.getAttribute("data-pipe-enqueue");
          enqBtn.disabled = true;
          try {
            await api("/api/pipeline/runs", { method: "POST", body: JSON.stringify({ projectId: pid }) });
            showToast(`Queued '${pid}' for automated finish & schedule`);
            await loadPipelineDashboard();
          } catch (err) {
            showToast(`Enqueue failed: ${err.message}`);
            enqBtn.disabled = false;
          }
          return;
        }
        const retryBtn = ev.target.closest("[data-pipe-retry]");
        if (retryBtn) {
          const rid = retryBtn.getAttribute("data-pipe-retry");
          await api(`/api/pipeline/runs/${encodeURIComponent(rid)}/retry`, { method: "POST", body: JSON.stringify({}) });
          showToast("Pipeline run resumed");
          await loadPipelineDashboard();
          return;
        }
        const cancelBtn = ev.target.closest("[data-pipe-cancel]");
        if (cancelBtn) {
          const rid = cancelBtn.getAttribute("data-pipe-cancel");
          await api(`/api/pipeline/runs/${encodeURIComponent(rid)}/cancel`, { method: "POST", body: JSON.stringify({}) });
          showToast("Pipeline run cancelled");
          await loadPipelineDashboard();
        }
      });
    }

    const burnerBtn = $("burner-btn");
    if (burnerBtn) {
      burnerBtn.classList.remove("btn-accent");
    }

    if (pipelinePollTimer) clearInterval(pipelinePollTimer);
    let tick = 0;
    pipelinePollTimer = setInterval(() => {
      tick += 1;
      const autoEl = $("pipeline-autorefresh");
      const autoOn = !autoEl || autoEl.checked;
      const pipeVisible = $("view-pipeline") && !$("view-pipeline").hidden;
      if ((pipeVisible && autoOn) || tick % 3 === 0) {
        loadPipelineDashboard().catch(() => {});
      }
    }, 5000);
  }

  function setStudioMode(mode) {
    const isManual = mode === "manual";
    const autoBtn = $("mode-auto-btn");
    const manBtn = $("mode-manual-btn");
    const autoWs = $("auto-workspace");
    const manWs = $("manual-workspace");
    const modeSwitch = $("studio-mode-switch");
    if (autoBtn) {
      autoBtn.classList.toggle("active", !isManual);
      autoBtn.setAttribute("aria-selected", !isManual ? "true" : "false");
    }
    if (manBtn) {
      manBtn.classList.toggle("active", isManual);
      manBtn.setAttribute("aria-selected", isManual ? "true" : "false");
    }
    if (modeSwitch) glideTrack(modeSwitch, isManual ? manBtn : autoBtn);
    if (autoWs) {
      autoWs.hidden = isManual;
      if (!isManual) replayStageEnter(autoWs);
    }
    if (manWs) {
      manWs.hidden = !isManual;
      if (isManual) replayStageEnter(manWs);
    }
    if (isManual && window.__ManualStudio && typeof window.__ManualStudio.onActivate === "function") {
      window.__ManualStudio.onActivate(state.currentProject);
    } else if (!isManual && window.__ManualStudio && typeof window.__ManualStudio.pause === "function") {
      window.__ManualStudio.pause();
    }
    requestAnimationFrame(syncAllGliders);
  }

  function openManualEditor({ sceneId = "", sec = 0 } = {}) {
    setStudioMode("manual");
    if (window.__ManualStudio && typeof window.__ManualStudio.openScene === "function") {
      window.__ManualStudio.openScene({
        projectId: state.currentProject ? state.currentProject.id : "",
        sceneId,
        sec,
      });
    }
  }

  window.__VideoStudioBridge = {
    getState: () => state,
    api,
    showToast,
    loadProject,
    triggerBuild,
    setStudioMode,
    openManualEditor,
  };

  if ($("mode-auto-btn")) {
    $("mode-auto-btn").addEventListener("click", () => setStudioMode("auto"));
  }
  if ($("mode-manual-btn")) {
    $("mode-manual-btn").addEventListener("click", () => setStudioMode("manual"));
  }
  if ($("edit-animation-btn")) {
    $("edit-animation-btn").addEventListener("click", () => {
      const p = state.currentProject;
      if (!p || !p.storyboard || !Array.isArray(p.storyboard.scenes) || !p.storyboard.scenes.length) {
        showToast("Select a project with scenes first.");
        return;
      }
      const vid = $("video-player");
      const curSec = vid && Number.isFinite(vid.currentTime) ? vid.currentTime : 0;
      const hit = sceneAtTime(curSec);
      const sceneId = hit ? hit.sceneId : p.storyboard.scenes[0].id;
      const offsetSec = hit ? Math.max(0, Number((curSec - (hit.startSec || 0)).toFixed(2))) : 0;
      openManualEditor({ sceneId, sec: offsetSec });
    });
  }

  initStudioMenus();
  initDialogBackdropClose();
  bindEvents();
  bindBurnerEvents();
  bindPipelineEvents();
  window.addEventListener("resize", syncAllGliders);
  requestAnimationFrame(syncAllGliders);
  Promise.all([refreshVoices(), loadProjects(), refreshBurnerBadge(), loadPipelineDashboard()]).catch(() => {});
})();
