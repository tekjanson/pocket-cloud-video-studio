"use strict";

const { spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { findBin } = require("./voice-client");
const { loadVideoConfig } = require("./waymark-workbench");
const { extractMotionCurvesFromVideo } = require("./motion-curve-extractor");

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXTS = new Set([".mp4", ".webm", ".mov", ".m4v", ".gif", ".mkv"]);

function resolveYtDlpBin() {
  const candidates = [
    process.env.YTDLP_BIN,
    path.join(os.homedir(), ".cluster", "venvs", "yt-dlp", "bin", "yt-dlp"),
    path.join(os.homedir(), ".local", "bin", "yt-dlp"),
    "/usr/local/bin/yt-dlp",
    "/usr/bin/yt-dlp",
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return findBin("yt-dlp", "YTDLP_BIN");
}

function sanitizeRefId(raw) {
  const id = String(raw || "").trim().toLowerCase();
  if (!id || !/^[a-z0-9][a-z0-9_-]{1,79}$/.test(id)) {
    throw Object.assign(new Error("Invalid reference ID"), { statusCode: 400 });
  }
  return id;
}

function slugify(raw, fallback = "motion-ref") {
  const s = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return s || fallback;
}

function isPrivateIp(host) {
  const h = String(host || "").replace(/^\[|\]$/g, "").toLowerCase();
  if (!h) return true;
  if (h === "localhost" || h === "::1" || h === "0.0.0.0" || h.endsWith(".local") || h.endsWith(".internal")) {
    return true;
  }
  if (net.isIPv4(h)) {
    const parts = h.split(".").map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT/Tailscale
    return false;
  }
  if (net.isIPv6(h)) {
    if (h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80:") || h.startsWith("::ffff:127.") || h.startsWith("::ffff:10.") || h.startsWith("::ffff:192.168.")) {
      return true;
    }
    return false;
  }
  return false;
}

function validateSafeExternalUrl(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || "").trim());
  } catch {
    throw Object.assign(new Error("Invalid URL"), { statusCode: 400 });
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw Object.assign(new Error("Only http:// and https:// URLs are allowed"), { statusCode: 400 });
  }
  if (!u.hostname || isPrivateIp(u.hostname)) {
    throw Object.assign(new Error("Blocked private/local URL (SSRF protection)"), { statusCode: 400 });
  }
  return u.toString();
}

function buildSearchQuery({ query = "", creature = "", action = "", family = "" } = {}) {
  const q = String(query || "").trim();
  if (q) return q.slice(0, 120);
  const parts = [];
  if (creature) parts.push(String(creature).trim());
  else if (family) parts.push(String(family).replace(/_/g, " ").trim());
  if (action) parts.push(String(action).trim());
  else parts.push("walk cycle");
  parts.push("side view");
  return parts.filter(Boolean).join(" ").slice(0, 120);
}

function sha256File(filePath) {
  const h = crypto.createHash("sha256");
  h.update(fs.readFileSync(filePath));
  return h.digest("hex");
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

function probeClipMeta(filePath, ffprobeBin) {
  const proc = spawnSync(
    ffprobeBin,
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height,r_frame_rate:format=duration",
      "-of",
      "json",
      filePath,
    ],
    { encoding: "utf8", timeout: 10000 }
  );
  if (proc.status !== 0) {
    throw new Error(`ffprobe failed: ${String(proc.stderr || "").slice(-240)}`);
  }
  const info = JSON.parse(proc.stdout || "{}");
  const st = (info.streams && info.streams[0]) || {};
  const fmt = info.format || {};
  let fps = 30;
  if (st.r_frame_rate && String(st.r_frame_rate).includes("/")) {
    const [a, b] = String(st.r_frame_rate).split("/").map(Number);
    if (a > 0 && b > 0) fps = a / b;
  }
  return {
    width: Math.max(1, Number(st.width) || 320),
    height: Math.max(1, Number(st.height) || 240),
    durationSec: Math.max(0.2, Number(fmt.duration) || 1),
    fps: Number(fps.toFixed(2)),
  };
}

function isYtDlpHost(urlStr) {
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    return (
      h.includes("youtube.com") ||
      h.includes("youtu.be") ||
      h.includes("vimeo.com") ||
      h.includes("tiktok.com") ||
      h.includes("reddit.com") ||
      h.includes("twitter.com") ||
      h.includes("x.com") ||
      h.includes("dailymotion.com")
    );
  } catch {
    return false;
  }
}

function detectVideoEncoder(ffmpegBin) {
  try {
    const proc = spawnSync(ffmpegBin, ["-hide_banner", "-encoders"], { encoding: "utf8", timeout: 5000 });
    const out = String(proc.stdout || "");
    if (/\blibx264\b/.test(out)) return "libx264";
    if (/\blibopenh264\b/.test(out)) return "libopenh264";
  } catch {}
  return "mpeg4";
}

function createMotionReferenceLibrary({
  rootDir = path.join(os.homedir(), ".cluster", "data", "video-studio", "motion-references"),
  ffmpegBin = findBin("ffmpeg", "FFMPEG_BIN") || "ffmpeg",
  ffprobeBin = findBin("ffprobe", "FFPROBE_BIN") || "ffprobe",
  ytDlpBin = resolveYtDlpBin(),
  fetchFn = globalThis.fetch,
  localVideoClient = null,
  videoConfigPath = undefined,
} = {}) {
  const libDir = path.resolve(rootDir);
  let cachedEncoder = null;

  function ensureRoot() {
    fs.mkdirSync(libDir, { recursive: true });
  }

  function refDir(refId) {
    const id = sanitizeRefId(refId);
    const full = path.resolve(libDir, id);
    if (!full.startsWith(libDir + path.sep)) {
      throw Object.assign(new Error("Invalid reference path"), { statusCode: 400 });
    }
    return full;
  }

  function getEncoder() {
    if (!cachedEncoder) cachedEncoder = detectVideoEncoder(ffmpegBin);
    return cachedEncoder;
  }

  function normalizeClipWithFfmpeg(inputPath, outClipPath, outPosterPath, opts = {}) {
    const {
      trimStartSec = 0,
      trimEndSec = null,
      maxDurationSec = 10,
      maxWidth = 640,
      fps = 30,
    } = opts;
    const meta = probeClipMeta(inputPath, ffprobeBin);
    const start = Math.max(0, Math.min(Math.max(0, meta.durationSec - 0.5), Number(trimStartSec) || 0));
    const endRaw = trimEndSec !== null && trimEndSec !== undefined && trimEndSec !== "" ? Number(trimEndSec) : meta.durationSec;
    const dur = Math.max(0.5, Math.min(maxDurationSec, (Number.isFinite(endRaw) && endRaw > start ? endRaw : meta.durationSec) - start));
    const enc = getEncoder();
    const vf = `scale='min(${Math.round(maxWidth)},iw)':-2:flags=lanczos,fps=${Math.round(fps)}`;
    const args = [
      "-y",
      "-v",
      "error",
      "-ss",
      start.toFixed(3),
      "-t",
      dur.toFixed(3),
      "-i",
      inputPath,
      "-an",
      "-vf",
      vf,
    ];
    if (enc === "libx264") {
      args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-g", "1", "-keyint_min", "1", "-pix_fmt", "yuv420p", "-movflags", "+faststart");
    } else if (enc === "libopenh264") {
      args.push("-c:v", "libopenh264", "-g", "1", "-pix_fmt", "yuv420p", "-movflags", "+faststart");
    } else {
      args.push("-c:v", "mpeg4", "-q:v", "4", "-g", "1", "-pix_fmt", "yuv420p", "-movflags", "+faststart");
    }
    args.push(outClipPath);
    const proc = spawnSync(ffmpegBin, args, { encoding: "utf8", timeout: 60000 });
    if (proc.status !== 0 || !fs.existsSync(outClipPath)) {
      throw new Error(`ffmpeg transcode failed: ${String(proc.stderr || proc.stdout || "").slice(-360)}`);
    }

    const outMeta = probeClipMeta(outClipPath, ffprobeBin);
    const posterTs = Math.max(0.05, Math.min(outMeta.durationSec - 0.05, outMeta.durationSec * 0.25));
    spawnSync(
      ffmpegBin,
      ["-y", "-v", "error", "-ss", posterTs.toFixed(3), "-i", outClipPath, "-frames:v", "1", "-q:v", "3", outPosterPath],
      { encoding: "utf8", timeout: 15000 }
    );
    return {
      ...outMeta,
      clipSha256: sha256File(outClipPath),
      encoder: enc,
    };
  }

  async function searchWikimedia(query, limit = 4) {
    if (typeof fetchFn !== "function") return [];
    const url =
      `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search` +
      `&gsrnamespace=6&gsrlimit=${Math.min(12, Math.max(4, limit * 2))}` +
      `&gsrsearch=${encodeURIComponent(query + " filetype:video|bitmap")}` +
      `&prop=imageinfo&iiprop=url|mime|size|duration&iiurlwidth=320`;
    const res = await fetchFn(url, {
      headers: { "User-Agent": "PocketCloudVideoStudio/1.3 (+https://pocket-cloud.local)" },
      signal: AbortSignal.timeout(9000),
    });
    if (!res || !res.ok) return [];
    const data = await res.json();
    const pages = data && data.query && data.query.pages ? Object.values(data.query.pages) : [];
    const items = [];
    for (const pg of pages) {
      const ii = pg.imageinfo && pg.imageinfo[0];
      if (!ii || !ii.url) continue;
      const mime = String(ii.mime || "").toLowerCase();
      const isMotion = mime.startsWith("video/") || mime === "image/gif";
      if (!isMotion) continue;
      const dur = Number(ii.duration) || 0;
      if (dur > 60) continue;
      items.push({
        id: `wiki-${pg.pageid || items.length}`,
        title: String(pg.title || "").replace(/^File:/i, "").replace(/_/g, " ").slice(0, 120),
        url: ii.url,
        thumbnail: ii.thumburl || "",
        durationSec: dur > 0 ? Number(dur.toFixed(1)) : null,
        mime,
        source: "wikimedia",
        license: "Wikimedia Commons (verify CC license)",
      });
      if (items.length >= limit) break;
    }
    return items;
  }

  async function searchPexels(query, apiKey, limit = 4) {
    if (!apiKey || typeof fetchFn !== "function") return [];
    const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&per_page=${Math.min(8, limit)}`;
    const res = await fetchFn(url, {
      headers: { Authorization: apiKey },
      signal: AbortSignal.timeout(9000),
    });
    if (!res || !res.ok) return [];
    const data = await res.json();
    const videos = Array.isArray(data.videos) ? data.videos : [];
    return videos
      .map((v) => {
        const files = Array.isArray(v.video_files) ? v.video_files : [];
        const pick = files.find((f) => f.quality === "sd" && f.link) || files.find((f) => f.link);
        if (!pick) return null;
        return {
          id: `pexels-${v.id}`,
          title: String((v.user && v.user.name ? `${v.user.name} — ` : "") + (query || "Pexels clip")).slice(0, 120),
          url: pick.link,
          thumbnail: v.image || "",
          durationSec: Number(v.duration) || null,
          source: "pexels",
          license: "Pexels License",
        };
      })
      .filter(Boolean)
      .slice(0, limit);
  }

  async function searchPixabay(query, apiKey, limit = 4) {
    if (!apiKey || typeof fetchFn !== "function") return [];
    const url = `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&per_page=${Math.min(8, limit)}`;
    const res = await fetchFn(url, { signal: AbortSignal.timeout(9000) });
    if (!res || !res.ok) return [];
    const data = await res.json();
    const hits = Array.isArray(data.hits) ? data.hits : [];
    return hits
      .map((h) => {
        const vid = (h.videos && (h.videos.small || h.videos.tiny || h.videos.medium)) || null;
        if (!vid || !vid.url) return null;
        return {
          id: `pixabay-${h.id}`,
          title: String(h.tags || query || "Pixabay clip").slice(0, 120),
          url: vid.url,
          thumbnail: vid.thumbnail || "",
          durationSec: Number(h.duration) || null,
          source: "pixabay",
          license: "Pixabay Content License",
        };
      })
      .filter(Boolean)
      .slice(0, limit);
  }

  function searchYtDlp(query, limit = 4) {
    if (!ytDlpBin) return [];
    const proc = spawnSync(
      ytDlpBin,
      ["--dump-single-json", "--flat-playlist", "--no-warnings", `ytsearch${Math.min(8, limit + 2)}:${query}`],
      { encoding: "utf8", timeout: 15000 }
    );
    if (proc.status !== 0 || !proc.stdout) return [];
    try {
      const data = JSON.parse(proc.stdout);
      const entries = Array.isArray(data.entries) ? data.entries : [];
      return entries
        .filter((e) => e && e.id && (Number(e.duration) || 0) <= 600)
        .slice(0, limit)
        .map((e) => ({
          id: `yt-${e.id}`,
          title: String(e.title || e.id).slice(0, 120),
          url: e.url && /^https?:\/\//.test(e.url) ? e.url : `https://www.youtube.com/watch?v=${e.id}`,
          thumbnail: (Array.isArray(e.thumbnails) && e.thumbnails[0] && e.thumbnails[0].url) || "",
          durationSec: Number(e.duration) || null,
          source: "youtube",
          license: "Reference only (YouTube)",
        }));
    } catch {
      return [];
    }
  }

  async function searchMotionReferences({ query = "", creature = "", action = "", family = "", limit = 8 } = {}) {
    const builtQuery = buildSearchQuery({ query, creature, action, family });
    const cfg = loadVideoConfig(videoConfigPath || undefined);
    const pexelsKey = process.env.PEXELS_API_KEY || (cfg && cfg.pexelsApiKey) || "";
    const pixabayKey = process.env.PIXABAY_API_KEY || (cfg && cfg.pixabayApiKey) || "";
    const perSource = Math.max(2, Math.ceil(limit / 2));

    const results = [];
    const channels = [];
    const [wikiRes, pexelsRes, pixabayRes] = await Promise.allSettled([
      searchWikimedia(builtQuery, perSource),
      pexelsKey ? searchPexels(builtQuery, pexelsKey, perSource) : Promise.resolve([]),
      pixabayKey ? searchPixabay(builtQuery, pixabayKey, perSource) : Promise.resolve([]),
    ]);
    if (wikiRes.status === "fulfilled" && wikiRes.value.length) {
      results.push(...wikiRes.value);
      channels.push("wikimedia");
    }
    if (pexelsRes.status === "fulfilled" && pexelsRes.value.length) {
      results.push(...pexelsRes.value);
      channels.push("pexels");
    }
    if (pixabayRes.status === "fulfilled" && pixabayRes.value.length) {
      results.push(...pixabayRes.value);
      channels.push("pixabay");
    }
    if (results.length < limit && ytDlpBin) {
      const ytItems = searchYtDlp(builtQuery, Math.min(4, limit - results.length + 2));
      if (ytItems.length) {
        results.push(...ytItems);
        channels.push("youtube");
      }
    }
    return {
      ok: true,
      query: builtQuery,
      channels,
      items: results.slice(0, limit),
    };
  }

  function downloadUrlToTemp(safeUrl, tmpDir, { trimStartSec = 0, trimEndSec = null } = {}) {
    const targetFile = path.join(tmpDir, "source.mp4");
    if (isYtDlpHost(safeUrl)) {
      if (!ytDlpBin) {
        throw Object.assign(new Error("yt-dlp is not available to download this URL"), { statusCode: 400 });
      }
      const start = Math.max(0, Number(trimStartSec) || 0);
      const end = trimEndSec !== null && trimEndSec !== undefined && Number(trimEndSec) > start ? Number(trimEndSec) : start + 8;
      const args = [
        "--no-warnings",
        "--no-playlist",
        "--max-filesize",
        "25M",
        "-f",
        "bestvideo[height<=720][ext=mp4]/best[height<=720]/best",
        "--download-sections",
        `*${start.toFixed(1)}-${end.toFixed(1)}`,
        "-o",
        targetFile,
        safeUrl,
      ];
      const proc = spawnSync(ytDlpBin, args, { encoding: "utf8", timeout: 90000 });
      if (proc.status !== 0 || !fs.existsSync(targetFile)) {
        throw new Error(`yt-dlp download failed: ${String(proc.stderr || proc.stdout || "").slice(-320)}`);
      }
      return targetFile;
    }
    return null;
  }

  async function importMotionReference(opts = {}) {
    const {
      sourceType = "upload",
      url = "",
      videoBase64 = "",
      videoBuffer = null,
      filename = "clip.mp4",
      localPath = "",
      label = "",
      creature = "",
      action = "",
      family = "",
      license = "",
      trimStartSec = 0,
      trimEndSec = null,
      roi = null,
      flipRefX = false,
      tags = [],
      ltxPrompt = "",
      sampleFps = 15,
      tier = "local",
    } = opts;

    ensureRoot();
    const baseSlug = slugify(label || creature || path.basename(filename || "ref", path.extname(filename || "")), "motion-ref");
    const refId = sanitizeRefId(`${baseSlug}-${crypto.randomBytes(3).toString("hex")}`);
    const dir = refDir(refId);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-mref-"));
    let srcFile = "";

    try {
      if (sourceType === "url") {
        const safeUrl = validateSafeExternalUrl(url);
        if (isYtDlpHost(safeUrl)) {
          srcFile = downloadUrlToTemp(safeUrl, tmpDir, { trimStartSec, trimEndSec });
        } else {
          if (typeof fetchFn !== "function") throw new Error("fetch unavailable for URL import");
          const res = await fetchFn(safeUrl, {
            headers: { "User-Agent": "PocketCloudVideoStudio/1.3" },
            signal: AbortSignal.timeout(30000),
          });
          if (!res || !res.ok) throw new Error(`Download failed (${res ? res.status : "network"})`);
          const len = Number(res.headers.get("content-length")) || 0;
          if (len > MAX_UPLOAD_BYTES) throw Object.assign(new Error("Reference clip exceeds 25 MB limit"), { statusCode: 413 });
          const ab = await res.arrayBuffer();
          if (ab.byteLength > MAX_UPLOAD_BYTES) throw Object.assign(new Error("Reference clip exceeds 25 MB limit"), { statusCode: 413 });
          const ext = path.extname(new URL(safeUrl).pathname || ".mp4").toLowerCase();
          srcFile = path.join(tmpDir, `source${ALLOWED_EXTS.has(ext) ? ext : ".mp4"}`);
          fs.writeFileSync(srcFile, Buffer.from(ab));
        }
      } else if (sourceType === "upload") {
        let buf = null;
        if (Buffer.isBuffer(videoBuffer)) {
          buf = videoBuffer;
        } else if (videoBase64) {
          const raw = String(videoBase64).replace(/^data:[^;]+;base64,/, "");
          buf = Buffer.from(raw, "base64");
        }
        if (!buf || buf.length < 32) {
          throw Object.assign(new Error("Missing or empty reference video upload"), { statusCode: 400 });
        }
        if (buf.length > MAX_UPLOAD_BYTES) {
          throw Object.assign(new Error("Reference clip exceeds 25 MB limit"), { statusCode: 413 });
        }
        const ext = path.extname(filename || ".mp4").toLowerCase();
        srcFile = path.join(tmpDir, `source${ALLOWED_EXTS.has(ext) ? ext : ".mp4"}`);
        fs.writeFileSync(srcFile, buf);
      } else if (sourceType === "local-project") {
        if (!localPath || !fs.existsSync(localPath)) {
          throw Object.assign(new Error("Local reference clip not found"), { statusCode: 404 });
        }
        srcFile = localPath;
      } else if (sourceType === "ltx-ref") {
        if (!localVideoClient || typeof localVideoClient.generateClip !== "function") {
          throw Object.assign(new Error("Local GPU video client is not configured for LTX synthetic references"), { statusCode: 503 });
        }
        const outGen = path.join(tmpDir, "ltx-ref.mp4");
        await localVideoClient.generateClip({
          prompt: ltxPrompt || `${creature || "character"} ${action || "walking side profile"}, clean flat studio background`,
          durationSec: 3,
          outMp4: outGen,
        });
        if (!fs.existsSync(outGen)) throw new Error("LTX synthetic reference generation produced no file");
        srcFile = outGen;
      } else {
        throw Object.assign(new Error(`Unsupported sourceType '${sourceType}'`), { statusCode: 400 });
      }

      fs.mkdirSync(dir, { recursive: true });
      const clipPath = path.join(dir, "clip.mp4");
      const posterPath = path.join(dir, "poster.jpg");
      const clipInfo = normalizeClipWithFfmpeg(srcFile, clipPath, posterPath, {
        trimStartSec: sourceType === "url" && isYtDlpHost(url) ? 0 : trimStartSec,
        trimEndSec: sourceType === "url" && isYtDlpHost(url) ? null : trimEndSec,
      });

      const curves = extractMotionCurvesFromVideo(clipPath, {
        roi,
        sampleFps,
        flipRefX: Boolean(flipRefX),
        tier,
        ffmpegBin,
        ffprobeBin,
      });

      const meta = {
        id: refId,
        label: String(label || `${creature || baseSlug} ${action || ""}`.trim()).slice(0, 120),
        creature: String(creature || "").slice(0, 80),
        action: String(action || "").slice(0, 80),
        family: String(family || "").slice(0, 48),
        sourceType,
        sourceUrl: sourceType === "url" ? String(url).slice(0, 500) : "",
        license: String(license || (sourceType === "upload" ? "User uploaded" : "")).slice(0, 120),
        trimStartSec: Number(trimStartSec) || 0,
        trimEndSec: trimEndSec !== null && trimEndSec !== undefined && trimEndSec !== "" ? Number(trimEndSec) : null,
        durationSec: clipInfo.durationSec,
        fps: clipInfo.fps,
        width: clipInfo.width,
        height: clipInfo.height,
        encoder: clipInfo.encoder,
        roi: Array.isArray(roi) && roi.length === 4 ? roi.map((n) => Number(Number(n).toFixed(4))) : [0, 0, 1, 1],
        flipRefX: Boolean(flipRefX),
        tags: Array.isArray(tags) ? tags.map((t) => String(t).trim().slice(0, 32)).filter(Boolean).slice(0, 12) : [],
        clipSha256: clipInfo.clipSha256,
        hasPoster: fs.existsSync(posterPath),
        dominantHz: curves.summary ? curves.summary.dominantHz : 0,
        extractorTier: curves.extractorTier || "local-tier1",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      writeJsonAtomic(path.join(dir, "meta.json"), meta);
      writeJsonAtomic(path.join(dir, "curves.json"), curves);
      return { meta, curves };
    } catch (err) {
      if (fs.existsSync(dir)) {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      }
      throw err;
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  }

  function listReferences({ q = "", family = "" } = {}) {
    ensureRoot();
    const ql = String(q || "").trim().toLowerCase();
    const fl = String(family || "").trim().toLowerCase();
    const out = [];
    for (const ent of fs.readdirSync(libDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const meta = readJsonSafe(path.join(libDir, ent.name, "meta.json"), null);
      if (!meta || !meta.id) continue;
      if (fl && String(meta.family || "").toLowerCase() !== fl) continue;
      if (ql) {
        const hay = `${meta.id} ${meta.label} ${meta.creature} ${meta.action} ${meta.family} ${(meta.tags || []).join(" ")}`.toLowerCase();
        if (!hay.includes(ql)) continue;
      }
      out.push(meta);
    }
    out.sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
    return out;
  }

  function getReference(refId) {
    const dir = refDir(refId);
    const meta = readJsonSafe(path.join(dir, "meta.json"), null);
    if (!meta) return null;
    const curves = readJsonSafe(path.join(dir, "curves.json"), null);
    return { meta, curves };
  }

  function getClipPath(refId) {
    const p = path.join(refDir(refId), "clip.mp4");
    return fs.existsSync(p) ? p : null;
  }

  function getPosterPath(refId) {
    const p = path.join(refDir(refId), "poster.jpg");
    return fs.existsSync(p) ? p : null;
  }

  function reextractReference(refId, patch = {}) {
    const dir = refDir(refId);
    const meta = readJsonSafe(path.join(dir, "meta.json"), null);
    if (!meta) throw Object.assign(new Error(`Motion reference '${refId}' not found`), { statusCode: 404 });
    const clipPath = path.join(dir, "clip.mp4");
    if (!fs.existsSync(clipPath)) throw Object.assign(new Error("Reference clip missing"), { statusCode: 404 });

    const nextRoi = Array.isArray(patch.roi) && patch.roi.length === 4 ? patch.roi.map((n) => Number(Number(n).toFixed(4))) : meta.roi;
    const nextFlip = patch.flipRefX !== undefined ? Boolean(patch.flipRefX) : Boolean(meta.flipRefX);
    const tier = patch.tier === "gpu" || patch.tier === "auto" ? patch.tier : "local";
    const sampleFps = Number(patch.sampleFps) || 15;

    const curves = extractMotionCurvesFromVideo(clipPath, {
      roi: nextRoi,
      sampleFps,
      flipRefX: nextFlip,
      tier,
      gpuAuto: Boolean(patch.gpuAuto),
      gpuHost: String(patch.gpuHost || ""),
      ffmpegBin,
      ffprobeBin,
    });
    const nextMeta = {
      ...meta,
      roi: nextRoi,
      flipRefX: nextFlip,
      dominantHz: curves.summary ? curves.summary.dominantHz : 0,
      extractorTier: curves.extractorTier || "local-tier1",
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(path.join(dir, "meta.json"), nextMeta);
    writeJsonAtomic(path.join(dir, "curves.json"), curves);
    return { meta: nextMeta, curves };
  }

  function deleteReference(refId) {
    const dir = refDir(refId);
    if (!fs.existsSync(dir)) return false;
    fs.rmSync(dir, { recursive: true, force: true });
    return true;
  }

  return {
    rootDir: libDir,
    normalizeClipWithFfmpeg,
    searchMotionReferences,
    importMotionReference,
    listReferences,
    getReference,
    getClipPath,
    getPosterPath,
    reextractReference,
    deleteReference,
  };
}

module.exports = {
  createMotionReferenceLibrary,
  validateSafeExternalUrl,
  sanitizeRefId,
  buildSearchQuery,
  resolveYtDlpBin,
  MAX_UPLOAD_BYTES,
};
