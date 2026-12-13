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
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      el.hidden = true;
    }, 3600);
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
      if (!state.currentRevision || !p.builds.some((b) => b.revision === state.currentRevision)) {
        state.currentRevision = p.builds[0].revision;
      }
      revSel.innerHTML = p.builds
        .map((b) => {
          const selected = b.revision === state.currentRevision ? " selected" : "";
          return `<option value="${esc(b.revision)}"${selected}>${esc(b.revision)} (${esc(b.quality || "draft")} · ${esc(String(b.durationSec || 0))}s)</option>`;
        })
        .join("");

      const base = `./api/projects/${encodeURIComponent(p.id)}/builds/${encodeURIComponent(state.currentRevision)}`;
      const bust = `?t=${Date.now()}`;
      video.hidden = false;
      empty.hidden = true;
      video.poster = `${base}/thumbnail.png${bust}`;
      video.src = `${base}/video.mp4${bust}`;
      video.load();
      $("contact-sheet-img").src = `${base}/contact-sheet.png${bust}`;
      $("thumbnail-img").src = `${base}/thumbnail.png${bust}`;
      renderTimeline();
    }

    $("storyboard-json-editor").value = p && p.storyboard ? JSON.stringify(p.storyboard, null, 2) : "{}";
    renderFeedbackList();
    renderScenesList();
    loadAuditReport().catch(() => {});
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
              <span class="pill">${esc(f.status)}</span>
              <button type="button" class="btn del-fb-btn" data-id="${esc(f.id)}">✕</button>
            </div>
          </div>
          <div>${esc(f.text)}</div>
        </div>`;
      })
      .join("");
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
              <button type="button" class="btn edit-scene-btn" data-scene="${esc(sc.id)}">✎ Script</button>
              <button type="button" class="btn reroll-btn" data-scene="${esc(sc.id)}">🎲 Re-roll</button>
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
  }

  async function refreshVoices() {
    try {
      const [health, voices] = await Promise.all([api("/api/voices/health"), api("/api/voices")]);
      state.voices = voices;
      const pill = $("gpu-pill");
      if (health.clone && health.clone.ok) {
        pill.textContent = `Clone GPU: ${health.clone.gpuName || "Ready"} (${voices.cloned.length} voice${voices.cloned.length === 1 ? "" : "s"})`;
        pill.className = "pill ok";
      } else {
        pill.textContent = `Kokoro Ready (Clone offline)`;
        pill.className = "pill warn";
      }
      populateVoiceSelects();
    } catch {
      $("gpu-pill").textContent = "Voice check failed";
      $("gpu-pill").className = "pill warn";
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

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.tab;
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
        $("view-player").hidden = tab !== "player";
        $("view-contact").hidden = tab !== "contact";
        $("view-thumb").hidden = tab !== "thumb";
        $("view-audit").hidden = tab !== "audit";
        $("view-storyboard").hidden = tab !== "storyboard";
        if (tab === "audit") loadAuditReport().catch(() => {});
      });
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
      const st = await api("/api/youtube/status");
      const yt = st.youtube || {};
      if (yt.connected) {
        stopYtPoll();
        $("yt-status-box").textContent = `Connected to YouTube channel: ${yt.channelTitle || yt.channelId || "Authorized"}`;
        $("yt-connect-section").hidden = true;
        $("yt-auth-step").hidden = true;
        return;
      }
      if (yt.hasClientCredentials) {
        $("yt-status-box").textContent =
          `Detected Waymark Google OAuth client (${yt.discoveredSource || "local"}) — click Connect YouTube Channel once to authorize (${yt.recommendedRedirectUri || "http://localhost:3000/auth/callback"}).`;
      } else {
        $("yt-status-box").textContent = "Not connected to YouTube Data API v3 yet. Enter Google OAuth credentials below.";
      }
      $("yt-connect-section").hidden = false;
      if (yt.pendingAuth && yt.pendingAuth.active && yt.pendingAuth.authUrl) {
        $("yt-auth-link").href = yt.pendingAuth.authUrl;
        $("yt-auth-step").hidden = false;
      } else {
        $("yt-auth-step").hidden = true;
      }
    }

    $("youtube-btn").addEventListener("click", async () => {
      $("youtube-modal").showModal();
      await refreshYouTubeModal();
    });
    $("close-youtube-modal").addEventListener("click", () => {
      stopYtPoll();
      $("youtube-modal").close();
    });
    $("youtube-modal").addEventListener("close", stopYtPoll);

    $("yt-connect-btn").addEventListener("click", async () => {
      try {
        const out = await api("/api/youtube/connect", {
          method: "POST",
          body: JSON.stringify({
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
          body: JSON.stringify({ codeOrUrl }),
        });
        $("yt-callback-url").value = "";
        showToast(`Connected YouTube: ${out.channelTitle || "Authorized"}`);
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
        }),
      });
      showToast(`Uploaded ${out.privacyStatus} video: ${out.videoId}`);
      await loadProject(state.currentProject.id);
    });

    // SSE build progress updates
    const sse = new EventSource("./api/events");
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

  bindEvents();
  Promise.all([refreshVoices(), loadProjects()]).catch(() => {});
})();
