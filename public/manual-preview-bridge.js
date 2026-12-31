"use strict";

(function () {
  var boot = {};
  try {
    var el = document.getElementById("__vsPreviewBootstrap");
    if (el && el.textContent) boot = JSON.parse(el.textContent);
  } catch (err) {
    boot = {};
  }

  window.__STAGE_PREVIEW_MODE__ = true;
  window.__PREVIEW_META__ = {
    projectId: boot.projectId || "",
    sceneId: boot.sceneId || "",
    baseW: Number(boot.baseW) || 1280,
    baseH: Number(boot.baseH) || 720,
    durationSec: Math.max(0.5, Number(boot.durationSec) || 5),
    initialSec: Math.max(0, Number(boot.initialSec) || 0),
  };
  window.__WORDS__ = Array.isArray(boot.words) ? boot.words : [];
  window.__ENVELOPE__ = Array.isArray(boot.envelope) ? boot.envelope : [];
  window.__DURATION__ = window.__PREVIEW_META__.durationSec;
  window.__BRAND__ = boot.brand || null;
  window.__VIDEO_GRAPH__ = boot.videoGraph || null;
  window.__ANIMATION_OVERRIDES = boot.animationOverrides || null;
  window.__ANIMATION_OVERRIDES__ = window.__ANIMATION_OVERRIDES;

  var currentSec = window.__PREVIEW_META__.initialSec;
  var initialized = false;
  var lastFitStyleEl = null;

  function fitViewport() {
    var w = window.__PREVIEW_META__.baseW || 1280;
    var h = window.__PREVIEW_META__.baseH || 720;
    var vw = Math.max(1, window.innerWidth || w);
    var vh = Math.max(1, window.innerHeight || h);
    var scale = Math.min(vw / w, vh / h);
    var offX = Math.max(0, (vw - w * scale) * 0.5);
    var offY = Math.max(0, (vh - h * scale) * 0.5);

    if (!lastFitStyleEl && document.head) {
      lastFitStyleEl = document.createElement("style");
      lastFitStyleEl.setAttribute("id", "__vsPreviewFitCss");
      document.head.appendChild(lastFitStyleEl);
    }
    if (lastFitStyleEl) {
      lastFitStyleEl.textContent =
        "html{background:#020617;overflow:hidden;width:100vw;height:100vh;}" +
        "body{margin:0;padding:0;overflow:hidden;position:absolute;left:" +
        offX.toFixed(1) +
        "px;top:" +
        offY.toFixed(1) +
        "px;width:" +
        w +
        "px;height:" +
        h +
        "px;transform-origin:top left;transform:scale(" +
        scale.toFixed(4) +
        ");}";
    }
  }

  function ampForProg(prog) {
    var env = window.__ENVELOPE__;
    if (!Array.isArray(env) || !env.length) return 0.25;
    var idx = Math.min(env.length - 1, Math.max(0, Math.floor(prog * (env.length - 1))));
    return Number(env[idx]) || 0;
  }

  function serializeState() {
    var kit = window.StageKit;
    var inspector = kit && typeof kit.getStageInspectorState === "function" ? kit.getStageInspectorState() : null;
    var actorsObj = inspector && inspector.actors ? inspector.actors : {};
    var actorKeys = Object.keys(actorsObj);
    var boneCount = 0;
    for (var i = 0; i < actorKeys.length; i++) {
      var a = actorsObj[actorKeys[i]];
      if (a && Array.isArray(a.torsoBones)) boneCount += a.torsoBones.length;
    }
    var motionSamples = {};
    if (kit && typeof kit.getActorMotionSample === "function") {
      for (var j = 0; j < actorKeys.length; j++) {
        var ms = kit.getActorMotionSample(actorKeys[j]);
        if (ms) motionSamples[actorKeys[j]] = ms;
      }
    }
    return {
      type: "video-studio:state",
      projectId: window.__PREVIEW_META__.projectId,
      sceneId: window.__PREVIEW_META__.sceneId,
      sec: Number(currentSec.toFixed(3)),
      durationSec: window.__PREVIEW_META__.durationSec,
      baseW: window.__PREVIEW_META__.baseW,
      baseH: window.__PREVIEW_META__.baseH,
      inspector: inspector,
      motionSamples: motionSamples,
      metrics: {
        actorCount: actorKeys.length,
        boneCount: boneCount,
        activeShotId: inspector && inspector.camera ? inspector.camera.activeShotId || null : null,
        cadenceFps: inspector && inspector.cadence ? inspector.cadence.fps || null : null,
        hasSceneMap: Boolean(inspector && inspector.hasSceneMap),
      },
    };
  }

  function postToParent(payload) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(payload, window.location.origin);
      }
    } catch (err) {}
  }

  function doSeek(sec, explicitAmp) {
    var dur = Math.max(0.5, Number(window.__DURATION__) || window.__PREVIEW_META__.durationSec || 5);
    currentSec = Math.max(0, Math.min(dur, Number(sec) || 0));
    var prog = dur > 0 ? Math.max(0, Math.min(1, currentSec / dur)) : 0;
    var amp = explicitAmp !== undefined && explicitAmp !== null ? Number(explicitAmp) : ampForProg(prog);
    try {
      if (typeof window.__seek === "function") {
        window.__seek(currentSec, prog, amp);
      }
    } catch (err) {
      postToParent({ type: "video-studio:preview-error", error: err && err.message ? err.message : String(err) });
    }
    if (window.StageKit && typeof window.StageKit.renderInspectorOverlay === "function") {
      window.StageKit.renderInspectorOverlay();
    }
  }

  async function bootStage() {
    fitViewport();
    if (typeof window.__init === "function") {
      try {
        await window.__init();
      } catch (err) {
        postToParent({ type: "video-studio:preview-error", error: err && err.message ? err.message : String(err) });
      }
    }
    initialized = true;
    doSeek(currentSec);
    var readyPayload = serializeState();
    readyPayload.type = "video-studio:preview-ready";
    postToParent(readyPayload);
  }

  window.addEventListener("resize", fitViewport);
  window.addEventListener("message", function (ev) {
    if (ev.origin !== window.location.origin) return;
    var msg = ev.data;
    if (!msg || typeof msg !== "object" || !msg.type) return;
    if (msg.type === "video-studio:seek") {
      doSeek(msg.sec, msg.amp);
      postToParent(serializeState());
    } else if (msg.type === "video-studio:apply-overrides") {
      if (window.StageKit && typeof window.StageKit.setAnimationOverrides === "function") {
        window.StageKit.setAnimationOverrides(msg.overrides || null);
      } else {
        window.__ANIMATION_OVERRIDES = msg.overrides || null;
        window.__ANIMATION_OVERRIDES__ = window.__ANIMATION_OVERRIDES;
      }
      if (initialized) doSeek(msg.sec !== undefined ? msg.sec : currentSec);
      postToParent(serializeState());
    } else if (msg.type === "video-studio:set-overlay") {
      if (window.StageKit && typeof window.StageKit.setInspectorOverlay === "function") {
        window.StageKit.setInspectorOverlay(msg.overlay || {});
      }
      postToParent(serializeState());
    } else if (msg.type === "video-studio:sample-motion") {
      var aid = String(msg.actorId || "");
      var sample =
        window.StageKit && typeof window.StageKit.getActorMotionSample === "function" && aid
          ? window.StageKit.getActorMotionSample(aid)
          : null;
      var payload = serializeState();
      payload.type = "video-studio:motion-sample";
      payload.actorId = aid;
      payload.sample = sample;
      postToParent(payload);
    } else if (msg.type === "video-studio:get-state") {
      postToParent(serializeState());
    }
  });

  if (document.readyState === "complete") {
    bootStage();
  } else {
    window.addEventListener("load", bootStage);
  }
})();
