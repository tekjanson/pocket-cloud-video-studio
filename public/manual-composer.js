"use strict";

(function () {
  const { esc } = window.PocketUI || {
    esc: (s) =>
      String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c])),
  };
  const $ = (id) => document.getElementById(id);

  const mc = {
    loaded: false,
    projectId: "",
    blueprints: null,
    blink: null,
    activeCat: "rigs",
    search: "",
    projectRigs: [],
    projectMaps: [],
    selectedRigPath: "",
    selectedMapPath: "",
    draft: {
      sceneId: "blink-stage-1",
      title: "New Manual Stage",
      durationSec: 7,
      narration: "",
      backdrop: { mode: "color", mapRelPath: "", imageRelPath: "", bgColor: "#0f172a" },
      actors: [],
      props: [],
      presetId: "",
    },
  };

  function bridge() {
    return window.__VideoStudioBridge || null;
  }

  function showToast(msg) {
    const b = bridge();
    if (b && typeof b.showToast === "function") b.showToast(msg);
  }

  async function api(url, opts) {
    const b = bridge();
    if (!b || typeof b.api !== "function") throw new Error("Video Studio bridge unavailable");
    return b.api(url, opts);
  }

  function currentProjectId() {
    const b = bridge();
    const st = b && b.getState ? b.getState() : null;
    return st && st.currentProject ? st.currentProject.id : mc.projectId;
  }

  async function ensureCatalogLoaded() {
    if (mc.loaded) return;
    const [bpOut, blinkOut] = await Promise.all([
      api("/api/manual/blueprints").catch(() => null),
      api("/api/manual/blink-assets").catch(() => null),
    ]);
    if (bpOut && bpOut.ok) {
      mc.blueprints = bpOut;
      renderPresetsSelect();
      renderFamilySelect();
    }
    if (blinkOut && blinkOut.ok) {
      mc.blink = blinkOut;
      renderBlinkGrid();
    }
    mc.loaded = true;
  }

  async function refreshProjectAssets(projectId) {
    const pid = projectId || currentProjectId();
    if (!pid) return;
    mc.projectId = pid;
    const [rigsOut, mapsOut] = await Promise.all([
      api(`/api/projects/${encodeURIComponent(pid)}/manual/rigs`).catch(() => null),
      api(`/api/projects/${encodeURIComponent(pid)}/manual/maps`).catch(() => null),
    ]);
    mc.projectRigs = rigsOut && Array.isArray(rigsOut.rigs) ? rigsOut.rigs : [];
    mc.projectMaps = mapsOut && Array.isArray(mapsOut.maps) ? mapsOut.maps : [];
    renderComposerBackdropSelect();
    renderComposerRigSelect();
    renderToolsRigs();
    renderToolsMaps();
  }

  function renderPresetsSelect() {
    const sel = $("composer-preset-select");
    if (!sel || !mc.blueprints || !Array.isArray(mc.blueprints.scenePresets)) return;
    sel.innerHTML = mc.blueprints.scenePresets
      .map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`)
      .join("");
  }

  function renderFamilySelect() {
    const sel = $("tools-slice-rig-family");
    if (!sel || !mc.blueprints || !mc.blueprints.anatomyBlueprints) return;
    const entries = Object.values(mc.blueprints.anatomyBlueprints);
    sel.innerHTML = entries
      .map((bp) => `<option value="${esc(bp.id)}">${esc(bp.label || bp.id)}</option>`)
      .join("");
  }

  function renderComposerBackdropSelect() {
    const sel = $("composer-backdrop-select");
    if (!sel) return;
    const opts = [`<option value="">Gradient Background (default)</option>`];
    for (const m of mc.projectMaps) {
      opts.push(`<option value="${esc(`map:${m.relPath}`)}">${esc(`Map: ${m.mapName} (${m.relPath})`)}</option>`);
    }
    if (mc.draft.backdrop && mc.draft.backdrop.imageRelPath) {
      const val = `image:${mc.draft.backdrop.imageRelPath}`;
      opts.push(`<option value="${esc(val)}">${esc(`Image: ${mc.draft.backdrop.imageRelPath}`)}</option>`);
    }
    sel.innerHTML = opts.join("");
    if (mc.draft.backdrop.mode === "map" && mc.draft.backdrop.mapRelPath) {
      sel.value = `map:${mc.draft.backdrop.mapRelPath}`;
    } else if (mc.draft.backdrop.mode === "image" && mc.draft.backdrop.imageRelPath) {
      sel.value = `image:${mc.draft.backdrop.imageRelPath}`;
    } else {
      sel.value = "";
    }
  }

  function renderComposerRigSelect() {
    const sel = $("composer-add-rig-select");
    if (!sel) return;
    if (!mc.projectRigs.length) {
      sel.innerHTML = `<option value="">No project rigs yet</option>`;
      return;
    }
    sel.innerHTML = mc.projectRigs
      .map((r) => `<option value="${esc(r.relPath)}">${esc(r.creatureId)} (${esc(r.family || "rig")})</option>`)
      .join("");
  }

  function renderBlinkGrid() {
    const grid = $("blink-assets-grid");
    if (!grid) return;
    if (!mc.blink || !mc.blink.available) {
      grid.innerHTML = `<span class="muted-label">Blink the End assets folder not found on this host.</span>`;
      return;
    }
    const list = Array.isArray(mc.blink[mc.activeCat]) ? mc.blink[mc.activeCat] : [];
    const q = mc.search.trim().toLowerCase();
    const filtered = q
      ? list.filter((it) => `${it.id} ${it.label} ${it.family || ""} ${it.group || ""} ${it.biomeName || ""}`.toLowerCase().includes(q))
      : list;
    if (!filtered.length) {
      grid.innerHTML = `<span class="muted-label">No matching assets in this category.</span>`;
      return;
    }
    grid.innerHTML = filtered
      .map((it) => {
        const assetType =
          mc.activeCat === "rigs"
            ? "rig"
            : mc.activeCat === "animatedSprites"
              ? "animatedSprite"
              : mc.activeCat === "biomes"
                ? "biome"
                : mc.activeCat === "backdrops"
                  ? "backdrop"
                  : mc.activeCat === "props"
                    ? "prop"
                    : mc.activeCat === "weapons"
                      ? "weapon"
                      : "music";
        const metaText = it.family || it.group || it.role || (it.frameCount ? `${it.frameCount} frames` : assetType);
        const rel = it.rigRelPath || it.relPath || "";
        const thumbHtml = it.previewUrl
          ? `<img class="blink-card-thumb" src="${esc(it.previewUrl)}" alt="${esc(it.label)}" loading="lazy" />`
          : `<div class="blink-card-thumb"></div>`;
        const canAdd = assetType !== "music";
        const addBtn = canAdd
          ? `<button type="button" class="btn btn-sky" data-blink-add="${esc(assetType)}" data-blink-id="${esc(it.id)}" data-blink-rel="${esc(rel)}" data-blink-label="${esc(it.label)}">+ Scene</button>`
          : "";
        return `<div class="blink-card">
          ${thumbHtml}
          <div class="blink-card-title">${esc(it.label)}</div>
          <div class="blink-card-meta">${esc(String(metaText))}</div>
          <div class="blink-card-actions">
            <button type="button" class="btn" data-blink-import="${esc(assetType)}" data-blink-id="${esc(it.id)}" data-blink-rel="${esc(rel)}">Import</button>
            ${addBtn}
          </div>
        </div>`;
      })
      .join("");
  }

  function syncComposerForm() {
    if ($("composer-scene-id")) $("composer-scene-id").value = mc.draft.sceneId || "";
    if ($("composer-scene-title")) $("composer-scene-title").value = mc.draft.title || "";
    if ($("composer-duration")) $("composer-duration").value = String(mc.draft.durationSec || 6);
    if ($("composer-narration")) $("composer-narration").value = mc.draft.narration || "";
    renderComposerBackdropSelect();
    renderComposerCast();
    renderComposerProps();
  }

  function renderComposerCast() {
    const wrap = $("composer-cast-list");
    if (!wrap) return;
    if (!mc.draft.actors.length) {
      wrap.innerHTML = `<span class="muted-label">No actors yet. Click "+ Scene" on a Blink rig/sprite or add a project rig.</span>`;
      return;
    }
    wrap.innerHTML = mc.draft.actors
      .map((a, idx) => {
        const badge = a.kind === "blink-sprite" ? "Blink Sprite" : "2.5D Rig";
        return `<div class="composer-item">
          <div class="composer-item-head">
            <strong>${esc(a.label || a.id)} <span class="pill">${esc(badge)}</span></strong>
            <button type="button" class="manual-cue-del" data-cast-del="${esc(String(idx))}" aria-label="Remove actor">✕</button>
          </div>
          <div class="composer-item-grid">
            <div class="manual-field">
              <label for="${esc(`cast-sx-${idx}`)}">Start X</label>
              <input id="${esc(`cast-sx-${idx}`)}" type="number" min="0.05" max="0.95" step="0.02" value="${esc(String(a.startX))}" data-cast-idx="${esc(String(idx))}" data-cast-field="startX" />
            </div>
            <div class="manual-field">
              <label for="${esc(`cast-ex-${idx}`)}">End X</label>
              <input id="${esc(`cast-ex-${idx}`)}" type="number" min="0.05" max="0.95" step="0.02" value="${esc(String(a.endX))}" data-cast-idx="${esc(String(idx))}" data-cast-field="endX" />
            </div>
            <div class="manual-field">
              <label for="${esc(`cast-sc-${idx}`)}">Scale</label>
              <input id="${esc(`cast-sc-${idx}`)}" type="number" min="0.3" max="2.2" step="0.05" value="${esc(String(a.scale))}" data-cast-idx="${esc(String(idx))}" data-cast-field="scale" />
            </div>
            <div class="manual-field">
              <label for="${esc(`cast-fx-${idx}`)}">Flip</label>
              <select id="${esc(`cast-fx-${idx}`)}" data-cast-idx="${esc(String(idx))}" data-cast-field="flipX">
                <option value="1"${Number(a.flipX) >= 0 ? " selected" : ""}>Right</option>
                <option value="-1"${Number(a.flipX) < 0 ? " selected" : ""}>Left</option>
              </select>
            </div>
            <div class="manual-field">
              <label for="${esc(`cast-mp-${idx}`)}">Action Reel</label>
              <select id="${esc(`cast-mp-${idx}`)}" data-cast-idx="${esc(String(idx))}" data-cast-field="motionProfile">
                ${["walk", "hero-showcase", "hero-idle-run", "hero-combat", "hero-jump-glide", "steward-boss", "moth-hover", "enemy-patrol-strike", "boss-sprite-cycle"]
                  .map((mp) => `<option value="${esc(mp)}"${(a.motionProfile || "walk") === mp ? " selected" : ""}>${esc(mp)}</option>`)
                  .join("")}
              </select>
            </div>
          </div>
        </div>`;
      })
      .join("");
  }

  function renderComposerProps() {
    const wrap = $("composer-props-list");
    if (!wrap) return;
    if (!mc.draft.props.length) {
      wrap.innerHTML = `<span class="muted-label">No props yet. Click "+ Scene" on any Blink prop or weapon.</span>`;
      return;
    }
    wrap.innerHTML = mc.draft.props
      .map((pr, idx) => {
        return `<div class="composer-item">
          <div class="composer-item-head">
            <strong>${esc(pr.id)}</strong>
            <button type="button" class="manual-cue-del" data-prop-del="${esc(String(idx))}" aria-label="Remove prop">✕</button>
          </div>
          <div class="composer-item-grid">
            <div class="manual-field">
              <label for="${esc(`prop-x-${idx}`)}">X</label>
              <input id="${esc(`prop-x-${idx}`)}" type="number" min="0.02" max="0.98" step="0.02" value="${esc(String(pr.xNorm))}" data-prop-idx="${esc(String(idx))}" data-prop-field="xNorm" />
            </div>
            <div class="manual-field">
              <label for="${esc(`prop-y-${idx}`)}">Y</label>
              <input id="${esc(`prop-y-${idx}`)}" type="number" min="0.05" max="0.98" step="0.02" value="${esc(String(pr.yNorm))}" data-prop-idx="${esc(String(idx))}" data-prop-field="yNorm" />
            </div>
            <div class="manual-field">
              <label for="${esc(`prop-w-${idx}`)}">Width px</label>
              <input id="${esc(`prop-w-${idx}`)}" type="number" min="24" max="500" step="4" value="${esc(String(pr.widthPx))}" data-prop-idx="${esc(String(idx))}" data-prop-field="widthPx" />
            </div>
            <div class="manual-field">
              <label for="${esc(`prop-b-${idx}`)}">Bob px</label>
              <input id="${esc(`prop-b-${idx}`)}" type="number" min="0" max="40" step="1" value="${esc(String(pr.bobAmp || 0))}" data-prop-idx="${esc(String(idx))}" data-prop-field="bobAmp" />
            </div>
          </div>
        </div>`;
      })
      .join("");
  }

  function renderToolsRigs() {
    const wrap = $("tools-rigs-list");
    if (!wrap) return;
    if (!mc.projectRigs.length) {
      wrap.innerHTML = `<span class="muted-label">No rigs in this project yet. Import a Blink 2.5D rig or slice a 2×2 sheet below.</span>`;
      return;
    }
    wrap.innerHTML = mc.projectRigs
      .map((r) => {
        const badgeCls = r.validation && r.validation.ok ? "pill ok" : "pill warn";
        const badgeText = r.validation && r.validation.ok ? "Valid v2" : "Check";
        const qaImg = r.qaUrl ? `<img class="tools-qa-thumb" src="${esc(r.qaUrl)}" alt="${esc(r.creatureId)} QA" loading="lazy" />` : "";
        return `<div class="composer-item">
          <div class="composer-item-head">
            <strong>${esc(r.creatureId)} <span class="${esc(badgeCls)}">${esc(badgeText)}</span></strong>
            <button type="button" class="btn" data-tools-edit-rig="${esc(r.relPath)}">Inspect</button>
          </div>
          ${qaImg}
        </div>`;
      })
      .join("");
  }

  function renderToolsMaps() {
    const wrap = $("tools-maps-list");
    if (!wrap) return;
    if (!mc.projectMaps.length) {
      wrap.innerHTML = `<span class="muted-label">No scene maps in this project yet. Slice a backdrop below or import a Blink backdrop.</span>`;
      return;
    }
    wrap.innerHTML = mc.projectMaps
      .map((m) => {
        const qaImg = m.qaUrl ? `<img class="tools-qa-thumb" src="${esc(m.qaUrl)}" alt="${esc(m.mapName)} QA" loading="lazy" />` : "";
        return `<div class="composer-item">
          <div class="composer-item-head">
            <strong>${esc(m.mapName)} <span class="pill">${esc(m.biome || "stage")}</span></strong>
            <button type="button" class="btn" data-tools-edit-map="${esc(m.relPath)}">Inspect</button>
          </div>
          ${qaImg}
        </div>`;
      })
      .join("");
  }

  async function importBlinkAsset(assetType, id, relPath, createSceneMap = false) {
    const pid = currentProjectId();
    if (!pid) {
      showToast("Select a project first.");
      return null;
    }
    const out = await api(`/api/projects/${encodeURIComponent(pid)}/manual/import-blink-asset`, {
      method: "POST",
      body: JSON.stringify({
        assetType,
        rigId: assetType === "rig" ? id : "",
        relPath,
        createSceneMap,
      }),
    });
    await refreshProjectAssets(pid);
    showToast(`Imported ${id || relPath} into project`);
    return out.imported;
  }

  async function onActivate(projectId) {
    await ensureCatalogLoaded();
    await refreshProjectAssets(projectId);
    syncComposerForm();
  }

  function bindEvents() {
    const catWrap = $("blink-cat-pills");
    if (catWrap) {
      catWrap.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-blink-cat]");
        if (!btn) return;
        mc.activeCat = btn.dataset.blinkCat;
        for (const el of catWrap.querySelectorAll("[data-blink-cat]")) {
          el.classList.toggle("active", el === btn);
        }
        renderBlinkGrid();
      });
    }
    if ($("blink-search-input")) {
      $("blink-search-input").addEventListener("input", (e) => {
        mc.search = e.target.value || "";
        renderBlinkGrid();
      });
    }
    if ($("blink-refresh-btn")) {
      $("blink-refresh-btn").addEventListener("click", async () => {
        mc.loaded = false;
        await ensureCatalogLoaded();
        await refreshProjectAssets();
        showToast("Refreshed Blink asset library");
      });
    }
    if ($("blink-sync-lab-btn")) {
      $("blink-sync-lab-btn").addEventListener("click", async () => {
        const btn = $("blink-sync-lab-btn");
        btn.disabled = true;
        btn.textContent = "Syncing...";
        try {
          const out = await api("/api/manual/blink-animation-lab/sync", { method: "POST" });
          const b = bridge();
          if (b && typeof b.refreshProjects === "function") await b.refreshProjects();
          if (b && typeof b.loadProject === "function") await b.loadProject(out.projectId);
          mc.projectId = out.projectId;
          await refreshProjectAssets(out.projectId);
          if (window.__ManualStudio && typeof window.__ManualStudio.switchSubTab === "function") {
            window.__ManualStudio.switchSubTab("animate");
          }
          if (window.__ManualStudio && typeof window.__ManualStudio.openScene === "function") {
            await window.__ManualStudio.openScene({ projectId: out.projectId, sceneId: "hero-marcy-full", sec: 0 });
          }
          showToast(`Loaded ${out.sceneCount} Blink animations into ${out.projectId}`);
        } catch (err) {
          showToast(`Sync failed: ${err.message}`);
        } finally {
          btn.disabled = false;
          btn.textContent = "Load Full Blink Animations";
        }
      });
    }
    if ($("blink-assets-grid")) {
      $("blink-assets-grid").addEventListener("click", async (e) => {
        const impBtn = e.target.closest("[data-blink-import]");
        if (impBtn) {
          try {
            await importBlinkAsset(impBtn.dataset.blinkImport, impBtn.dataset.blinkId, impBtn.dataset.blinkRel, impBtn.dataset.blinkImport === "backdrop");
          } catch (err) {
            showToast(`Import failed: ${err.message}`);
          }
          return;
        }
        const addBtn = e.target.closest("[data-blink-add]");
        if (addBtn) {
          try {
            const type = addBtn.dataset.blinkAdd;
            const id = addBtn.dataset.blinkId;
            const rel = addBtn.dataset.blinkRel;
            const label = addBtn.dataset.blinkLabel || id;
            const imported = await importBlinkAsset(type, id, rel, type === "backdrop");
            if (!imported) return;
            if (type === "rig") {
              mc.draft.actors.push({
                id,
                label,
                kind: "rig",
                rigRelPath: imported.rigRelPath,
                family: (imported.manifest && imported.manifest.family) || "hero_humanoid_25d",
                role: mc.draft.actors.length === 0 ? "protagonist" : "companion",
                scale: 1.0,
                canvasW: 310,
                startX: Number(Math.min(0.85, 0.25 + mc.draft.actors.length * 0.2).toFixed(2)),
                endX: Number(Math.min(0.85, 0.35 + mc.draft.actors.length * 0.16).toFixed(2)),
                startZ: 0.64,
                endZ: 0.64,
                flipX: mc.draft.actors.length % 2 === 0 ? 1 : -1,
                hopAmp: 12,
                expression: "determined",
              });
            } else if (type === "animatedSprite") {
              mc.draft.actors.push({
                id,
                label,
                kind: "blink-sprite",
                spriteRelPath: imported.relPath,
                frameCount: 4,
                family: "blink_sprite",
                role: mc.draft.actors.length === 0 ? "protagonist" : "rival",
                scale: 1.0,
                canvasW: 210,
                startX: Number(Math.min(0.85, 0.25 + mc.draft.actors.length * 0.18).toFixed(2)),
                endX: Number(Math.min(0.85, 0.32 + mc.draft.actors.length * 0.16).toFixed(2)),
                startZ: 0.66,
                endZ: 0.66,
                flipX: mc.draft.actors.length % 2 === 0 ? 1 : -1,
                hopAmp: 10,
                expression: "excited",
              });
            } else if (type === "backdrop" || type === "biome") {
              if (imported.mapRelPath) {
                mc.draft.backdrop = { mode: "map", mapRelPath: imported.mapRelPath, imageRelPath: imported.relPath, bgColor: "#0f172a" };
              } else {
                mc.draft.backdrop = { mode: "image", mapRelPath: "", imageRelPath: imported.relPath, bgColor: "#0f172a" };
              }
            } else if (type === "prop" || type === "weapon") {
              mc.draft.props.push({
                id,
                srcRelPath: imported.relPath,
                xNorm: 0.5,
                yNorm: 0.72,
                widthPx: 110,
                rotDeg: 0,
                bobAmp: 0,
                zIndex: 8,
              });
            }
            syncComposerForm();
          } catch (err) {
            showToast(`Add failed: ${err.message}`);
          }
        }
      });
    }

    if ($("composer-load-preset-btn")) {
      $("composer-load-preset-btn").addEventListener("click", () => {
        const pid = $("composer-preset-select") ? $("composer-preset-select").value : "";
        const preset = mc.blueprints && Array.isArray(mc.blueprints.scenePresets) ? mc.blueprints.scenePresets.find((p) => p.id === pid) : null;
        if (!preset) return;
        mc.draft = {
          presetId: preset.id,
          sceneId: preset.id,
          title: preset.spec.title,
          durationSec: preset.spec.durationSec,
          narration: preset.spec.narration,
          backdrop: { ...(preset.spec.backdrop || {}) },
          actors: (preset.spec.actors || []).map((a) => ({ ...a })),
          props: (preset.spec.props || []).map((p) => ({ ...p })),
          cadence: preset.spec.cadence,
          camera: preset.spec.camera,
          fx: preset.spec.fx,
        };
        syncComposerForm();
        showToast(`Loaded preset: ${preset.label}`);
      });
    }

    if ($("composer-backdrop-select")) {
      $("composer-backdrop-select").addEventListener("change", (e) => {
        const v = e.target.value || "";
        if (v.startsWith("map:")) mc.draft.backdrop = { mode: "map", mapRelPath: v.slice(4), imageRelPath: "", bgColor: "#0f172a" };
        else if (v.startsWith("image:")) mc.draft.backdrop = { mode: "image", mapRelPath: "", imageRelPath: v.slice(6), bgColor: "#0f172a" };
        else mc.draft.backdrop = { mode: "color", mapRelPath: "", imageRelPath: "", bgColor: "#0f172a" };
      });
    }

    if ($("composer-add-rig-btn")) {
      $("composer-add-rig-btn").addEventListener("click", () => {
        const rel = $("composer-add-rig-select") ? $("composer-add-rig-select").value : "";
        const rig = mc.projectRigs.find((r) => r.relPath === rel);
        if (!rig) return;
        mc.draft.actors.push({
          id: `${rig.creatureId}-${mc.draft.actors.length + 1}`,
          label: rig.creatureId,
          kind: "rig",
          rigRelPath: rig.relPath,
          family: rig.family || "hero_humanoid_25d",
          role: mc.draft.actors.length === 0 ? "protagonist" : "companion",
          scale: 1.0,
          canvasW: 310,
          startX: 0.35,
          endX: 0.45,
          startZ: 0.64,
          endZ: 0.64,
          flipX: 1,
          hopAmp: 10,
          expression: "calm",
        });
        renderComposerCast();
      });
    }

    if ($("composer-cast-list")) {
      $("composer-cast-list").addEventListener("input", (e) => {
        const idx = e.target.dataset.castIdx;
        const field = e.target.dataset.castField;
        if (idx === undefined || !field || !mc.draft.actors[Number(idx)]) return;
        mc.draft.actors[Number(idx)][field] = field === "motionProfile" ? String(e.target.value || "walk") : Number(e.target.value);
      });
      $("composer-cast-list").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-cast-del]");
        if (!btn) return;
        mc.draft.actors.splice(Number(btn.dataset.castDel), 1);
        renderComposerCast();
      });
    }

    if ($("composer-props-list")) {
      $("composer-props-list").addEventListener("input", (e) => {
        const idx = e.target.dataset.propIdx;
        const field = e.target.dataset.propField;
        if (idx === undefined || !field || !mc.draft.props[Number(idx)]) return;
        mc.draft.props[Number(idx)][field] = Number(e.target.value);
      });
      $("composer-props-list").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-prop-del]");
        if (!btn) return;
        mc.draft.props.splice(Number(btn.dataset.propDel), 1);
        renderComposerProps();
      });
    }

    if ($("composer-compile-btn")) {
      $("composer-compile-btn").addEventListener("click", async () => {
        const pid = currentProjectId();
        if (!pid) {
          showToast("Select a project first.");
          return;
        }
        const statusPill = $("composer-status-pill");
        if (statusPill) statusPill.textContent = "Compiling...";
        try {
          const spec = {
            ...mc.draft,
            sceneId: ($("composer-scene-id") && $("composer-scene-id").value) || mc.draft.sceneId,
            title: ($("composer-scene-title") && $("composer-scene-title").value) || mc.draft.title,
            durationSec: Number($("composer-duration") && $("composer-duration").value) || mc.draft.durationSec,
            narration: ($("composer-narration") && $("composer-narration").value) || "",
          };
          const out = await api(`/api/projects/${encodeURIComponent(pid)}/manual/scenes`, {
            method: "POST",
            body: JSON.stringify({ presetId: mc.draft.presetId || undefined, autoImport: true, spec }),
          });
          if (statusPill) statusPill.textContent = "Compiled";
          const b = bridge();
          if (b && typeof b.loadProject === "function") await b.loadProject(pid);
          if (window.__ManualStudio && typeof window.__ManualStudio.switchSubTab === "function") {
            window.__ManualStudio.switchSubTab("animate");
          }
          if (window.__ManualStudio && typeof window.__ManualStudio.openScene === "function") {
            await window.__ManualStudio.openScene({ projectId: pid, sceneId: out.sceneId, sec: 0 });
          }
          showToast(`Compiled & opened ${out.sceneId}`);
        } catch (err) {
          if (statusPill) statusPill.textContent = "Error";
          showToast(`Compile failed: ${err.message}`);
        }
      });
    }

    // Rig & Stage Slicer tools
    if ($("tools-refresh-rigs-btn")) $("tools-refresh-rigs-btn").addEventListener("click", () => refreshProjectAssets());
    if ($("tools-refresh-maps-btn")) $("tools-refresh-maps-btn").addEventListener("click", () => refreshProjectAssets());

    if ($("tools-rigs-list")) {
      $("tools-rigs-list").addEventListener("click", async (e) => {
        const btn = e.target.closest("[data-tools-edit-rig]");
        if (!btn) return;
        const pid = currentProjectId();
        const rel = btn.dataset.toolsEditRig;
        try {
          const out = await api(`/api/projects/${encodeURIComponent(pid)}/manual/rigs/${rel.split("/").map(encodeURIComponent).join("/")}`);
          mc.selectedRigPath = rel;
          if ($("tools-rig-json")) $("tools-rig-json").value = JSON.stringify(out.manifest, null, 2);
        } catch (err) {
          showToast(`Load rig failed: ${err.message}`);
        }
      });
    }
    if ($("tools-save-rig-btn")) {
      $("tools-save-rig-btn").addEventListener("click", async () => {
        const pid = currentProjectId();
        if (!pid || !mc.selectedRigPath) return;
        try {
          const parsed = JSON.parse(($("tools-rig-json") && $("tools-rig-json").value) || "{}");
          await api(`/api/projects/${encodeURIComponent(pid)}/manual/rigs/${mc.selectedRigPath.split("/").map(encodeURIComponent).join("/")}`, {
            method: "PUT",
            body: JSON.stringify({ manifest: parsed }),
          });
          await refreshProjectAssets(pid);
          showToast(`Saved ${mc.selectedRigPath}`);
        } catch (err) {
          showToast(`Save rig failed: ${err.message}`);
        }
      });
    }
    if ($("tools-slice-rig-btn")) {
      $("tools-slice-rig-btn").addEventListener("click", async () => {
        const pid = currentProjectId();
        if (!pid) return;
        try {
          await api(`/api/projects/${encodeURIComponent(pid)}/manual/slice-rig`, {
            method: "POST",
            body: JSON.stringify({
              inputRelPath: $("tools-slice-rig-input") ? $("tools-slice-rig-input").value.trim() : "",
              family: $("tools-slice-rig-family") ? $("tools-slice-rig-family").value : "quadruped",
              name: $("tools-slice-rig-name") ? $("tools-slice-rig-name").value.trim() : "custom-rig",
            }),
          });
          await refreshProjectAssets(pid);
          showToast("Sliced rig manifest & QA sheet");
        } catch (err) {
          showToast(`Slice rig failed: ${err.message}`);
        }
      });
    }

    if ($("tools-maps-list")) {
      $("tools-maps-list").addEventListener("click", async (e) => {
        const btn = e.target.closest("[data-tools-edit-map]");
        if (!btn) return;
        const pid = currentProjectId();
        const rel = btn.dataset.toolsEditMap;
        try {
          const out = await api(`/api/projects/${encodeURIComponent(pid)}/manual/maps/${rel.split("/").map(encodeURIComponent).join("/")}`);
          mc.selectedMapPath = rel;
          if ($("tools-map-json")) $("tools-map-json").value = JSON.stringify(out.map, null, 2);
        } catch (err) {
          showToast(`Load map failed: ${err.message}`);
        }
      });
    }
    if ($("tools-save-map-btn")) {
      $("tools-save-map-btn").addEventListener("click", async () => {
        const pid = currentProjectId();
        if (!pid || !mc.selectedMapPath) return;
        try {
          const parsed = JSON.parse(($("tools-map-json") && $("tools-map-json").value) || "{}");
          await api(`/api/projects/${encodeURIComponent(pid)}/manual/maps/${mc.selectedMapPath.split("/").map(encodeURIComponent).join("/")}`, {
            method: "PUT",
            body: JSON.stringify({ map: parsed }),
          });
          await refreshProjectAssets(pid);
          showToast(`Saved ${mc.selectedMapPath}`);
        } catch (err) {
          showToast(`Save map failed: ${err.message}`);
        }
      });
    }
    if ($("tools-slice-map-btn")) {
      $("tools-slice-map-btn").addEventListener("click", async () => {
        const pid = currentProjectId();
        if (!pid) return;
        try {
          await api(`/api/projects/${encodeURIComponent(pid)}/manual/slice-scene`, {
            method: "POST",
            body: JSON.stringify({
              inputRelPath: $("tools-slice-map-input") ? $("tools-slice-map-input").value.trim() : "",
              biome: $("tools-slice-map-biome") ? $("tools-slice-map-biome").value.trim() : "boston-courtyard",
              name: $("tools-slice-map-name") ? $("tools-slice-map-name").value.trim() : "custom-stage",
            }),
          });
          await refreshProjectAssets(pid);
          showToast("Sliced 2.5D scene map & QA sheet");
        } catch (err) {
          showToast(`Slice scene failed: ${err.message}`);
        }
      });
    }
  }

  window.__ManualComposer = {
    onActivate,
    refreshProjectAssets,
  };

  bindEvents();
})();
