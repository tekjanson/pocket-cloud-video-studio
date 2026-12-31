"use strict";

const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { loadShared } = require("./shared-loader");
const { validateRigManifest } = require("./articulation-engine");
const celSheetSdk = loadShared("cel-sheet");

const DEFAULT_CEL_STORE_ROOT = process.env.CEL_STORE_ROOT
  ? path.resolve(process.env.CEL_STORE_ROOT)
  : path.join(os.homedir(), ".cluster", "data", "cel-sheets");

const DEFAULT_SHARED_2D_LIBRARY_DIR = process.env.SHARED_2D_LIBRARY_DIR
  ? path.resolve(process.env.SHARED_2D_LIBRARY_DIR)
  : path.join(os.homedir(), ".cluster", "data", "video-studio", "shared-2d-library");

const IMPORT_RIG_SCRIPT = path.resolve(__dirname, "..", "scripts", "import-blink-rig.py");
const DEFAULT_BLINK_REPO_ASSETS =
  process.env.BLINK_REPO_ASSETS ||
  path.join(os.homedir(), "Documents", "Code", "blink-the-end", "public", "assets");
const FALLBACK_APP_ASSETS = path.resolve(__dirname, "..", "..", "blink-breaker", "public", "assets");

function humanizeId(raw) {
  return String(raw || "")
    .replace(/\.(png|jpe?g|webp|mp3|wav|json)$/i, "")
    .replace(/-anim$/i, "")
    .replace(/-rig$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function sanitizeSlug(raw, fallback = "blink-asset") {
  const clean = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return clean || fallback;
}

function resolveBlinkAssetsDir(customDir = "") {
  const candidates = [];
  if (customDir) candidates.push(path.resolve(String(customDir)));
  if (process.env.BLINK_THE_END_DIR) {
    candidates.push(path.resolve(process.env.BLINK_THE_END_DIR, "public", "assets"));
  }
  candidates.push(FALLBACK_APP_ASSETS);
  candidates.push(DEFAULT_BLINK_REPO_ASSETS);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return dir;
    } catch {}
  }
  return candidates[0] || DEFAULT_BLINK_REPO_ASSETS;
}

function resolveSafeBlinkAssetPath(relPath, customDir = "") {
  if (relPath === undefined || relPath === null) return null;
  let decoded = "";
  try {
    decoded = decodeURIComponent(String(relPath));
  } catch {
    return null;
  }
  if (!decoded || decoded.includes("\0") || decoded.includes("\\")) return null;
  const trimmed = decoded.replace(/^\/+/, "");
  if (!trimmed) return null;
  const segs = trimmed.split("/");
  for (const seg of segs) {
    if (!seg || seg === "." || seg === "..") return null;
  }
  const rootDir = resolveBlinkAssetsDir(customDir);
  if (!rootDir || !fs.existsSync(rootDir)) return null;
  const absRoot = path.resolve(rootDir);
  const full = path.resolve(absRoot, trimmed);
  if (!full.startsWith(absRoot + path.sep)) return null;
  if (fs.existsSync(full)) {
    try {
      const realRoot = fs.realpathSync(absRoot);
      const realFull = fs.realpathSync(full);
      if (!realFull.startsWith(realRoot + path.sep)) return null;
      if (!fs.statSync(realFull).isFile()) return null;
    } catch {
      return null;
    }
  }
  return full;
}

function makeFileUrl(basePath, relPath) {
  const cleanBase = String(basePath || "").replace(/\/+$/, "");
  const encoded = String(relPath || "")
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
  return `${cleanBase}/api/manual/blink-assets/file/${encoded}`;
}

function walkFiles(dir, prefix = "", out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walkFiles(full, rel, out);
    } else if (ent.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

function listBlinkAssets({ blinkAssetsDir = "", basePath = "", celRoot = "" } = {}) {
  const rootDir = resolveBlinkAssetsDir(blinkAssetsDir);
  const available = fs.existsSync(rootDir) && fs.statSync(rootDir).isDirectory();
  const empty = {
    available: false,
    rootDir,
    counts: { total: 0, rigs: 0, celSheets: 0, animatedSprites: 0, biomes: 0, backdrops: 0, props: 0, weapons: 0, music: 0 },
    rigs: [],
    celSheets: [],
    animatedSprites: [],
    biomes: [],
    backdrops: [],
    props: [],
    weapons: [],
    music: [],
  };
  if (!available) return empty;

  const all = walkFiles(rootDir).sort();
  const allSet = new Set(all);

  const rigs = [];
  const celSheets = [];
  const celIdsSeen = new Set();
  const animatedSprites = [];
  const biomes = [];
  const backdrops = [];
  const props = [];
  const weapons = [];
  const music = [];

  for (const rel of all) {
    const lower = rel.toLowerCase();
    const base = path.posix.basename(rel);

    if (rel.startsWith("cel-sheets/") && /-cel12\.json$/i.test(base)) {
      const id = base.replace(/-cel12\.json$/i, "");
      let meta = {};
      try {
        meta = JSON.parse(fs.readFileSync(path.join(rootDir, rel), "utf8"));
      } catch {}
      const imageRel = `cel-sheets/${meta.image || `${id}-cel12.png`}`;
      const storeRoot = celRoot || DEFAULT_CEL_STORE_ROOT;
      const qaPath = path.join(storeRoot, id, `${id}-cel12-qa.json`);
      let qaPass = null;
      if (fs.existsSync(qaPath)) {
        try { qaPass = Boolean(JSON.parse(fs.readFileSync(qaPath, "utf8")).pass); } catch {}
      }
      celIdsSeen.add(id);
      celSheets.push({
        id,
        label: String(meta.label || humanizeId(id)),
        template: String(meta.template || "hero-12"),
        stylePack: String(meta.stylePack || "boston-bastion-ink"),
        frameCount: Number(meta.frameCount || 12),
        cols: Number(meta.cols || meta.frameCount || 12),
        rows: Number(meta.rows || 1),
        clips: Object.keys(meta.clips || {}),
        manifestRelPath: rel,
        imageRelPath: imageRel,
        previewUrl: allSet.has(imageRel) ? makeFileUrl(basePath, imageRel) : "",
        qaPass,
      });
      continue;
    }

    if (rel.startsWith("rigs/") && /-rig\.json$/i.test(base)) {
      const id = base.replace(/-rig\.json$/i, "");
      let meta = {};
      try {
        meta = JSON.parse(fs.readFileSync(path.join(rootDir, rel), "utf8"));
      } catch {}
      const atlasRel = meta.atlas ? `rigs/${path.posix.basename(meta.atlas)}` : "";
      rigs.push({
        id,
        label: humanizeId(id),
        family: String(meta.family || "hero_humanoid_25d"),
        medium: String(meta.medium || "ground"),
        defaultGait: String(meta.defaultGait || "biped-walk"),
        rigRelPath: rel,
        atlasRelPath: atlasRel,
        previewUrl: atlasRel && allSet.has(atlasRel) ? makeFileUrl(basePath, atlasRel) : "",
        partCount: meta.parts ? Object.keys(meta.parts).length : 0,
        layerCount: Array.isArray(meta.layers) ? meta.layers.length : 0,
      });
      continue;
    }

    if (/-anim\.png$/i.test(base) && /^(hero|enemy|boss)-/i.test(base)) {
      const id = base.replace(/-anim\.png$/i, "");
      const group = base.startsWith("hero-") ? "hero" : base.startsWith("boss-") ? "boss" : "enemy";
      const staticCandidate = `${id}.png`;
      animatedSprites.push({
        id,
        label: humanizeId(id),
        group,
        relPath: rel,
        staticRelPath: allSet.has(staticCandidate) ? staticCandidate : "",
        frameCount: 4,
        previewUrl: makeFileUrl(basePath, rel),
      });
      continue;
    }

    if (rel.startsWith("biomes/") && /\.(png|jpe?g|webp)$/i.test(base)) {
      const role = base.startsWith("floor-") ? "floor" : base.startsWith("wall-") ? "wall" : base.startsWith("sky-") ? "sky" : "other";
      const biomeName = base.replace(/^(floor|wall|sky)-/i, "").replace(/\.(png|jpe?g|webp)$/i, "");
      biomes.push({
        id: base.replace(/\.(png|jpe?g|webp)$/i, ""),
        label: humanizeId(base),
        biomeName,
        role,
        relPath: rel,
        previewUrl: makeFileUrl(basePath, rel),
      });
      continue;
    }

    if (!rel.includes("/") && /^(cutscene-|briefing-|title-hero|tutorial-blink|arena-floor)/i.test(base) && /\.(png|jpe?g|webp)$/i.test(base)) {
      backdrops.push({
        id: base.replace(/\.(png|jpe?g|webp)$/i, ""),
        label: humanizeId(base),
        relPath: rel,
        previewUrl: makeFileUrl(basePath, rel),
      });
      continue;
    }

    if ((rel.startsWith("props/") || /^prop-/i.test(base)) && /\.(png|jpe?g|webp)$/i.test(base)) {
      props.push({
        id: base.replace(/\.(png|jpe?g|webp)$/i, ""),
        label: humanizeId(base),
        relPath: rel,
        previewUrl: makeFileUrl(basePath, rel),
      });
      continue;
    }

    if (!rel.includes("/") && /^weapon-/i.test(base) && /\.(png|jpe?g|webp)$/i.test(base)) {
      weapons.push({
        id: base.replace(/\.(png|jpe?g|webp)$/i, ""),
        label: humanizeId(base),
        relPath: rel,
        previewUrl: makeFileUrl(basePath, rel),
      });
      continue;
    }

    if (rel.startsWith("music/") && /\.(mp3|wav|ogg)$/i.test(base)) {
      music.push({
        id: base.replace(/\.(mp3|wav|ogg)$/i, ""),
        label: humanizeId(base),
        relPath: rel,
        previewUrl: makeFileUrl(basePath, rel),
      });
    }
  }

  const resolvedCelRoot = celRoot || DEFAULT_CEL_STORE_ROOT;
  if (fs.existsSync(resolvedCelRoot)) {
    for (const ent of fs.readdirSync(resolvedCelRoot, { withFileTypes: true })) {
      if (!ent.isDirectory() || celIdsSeen.has(ent.name)) continue;
      const metaPath = path.join(resolvedCelRoot, ent.name, `${ent.name}-cel12.json`);
      const pngPath = path.join(resolvedCelRoot, ent.name, `${ent.name}-cel12.png`);
      if (!fs.existsSync(metaPath) || !fs.existsSync(pngPath)) continue;
      let meta = {};
      try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")); } catch {}
      const qaPath = path.join(resolvedCelRoot, ent.name, `${ent.name}-cel12-qa.json`);
      let qaPass = null;
      if (fs.existsSync(qaPath)) {
        try { qaPass = Boolean(JSON.parse(fs.readFileSync(qaPath, "utf8")).pass); } catch {}
      }
      celIdsSeen.add(ent.name);
      celSheets.push({
        id: ent.name,
        label: String(meta.label || humanizeId(ent.name)),
        template: String(meta.template || "hero-12"),
        stylePack: String(meta.stylePack || "boston-bastion-ink"),
        frameCount: Number(meta.frameCount || 12),
        cols: Number(meta.cols || meta.frameCount || 12),
        rows: Number(meta.rows || 1),
        clips: Object.keys(meta.clips || {}),
        manifestRelPath: `cel-sheets/${ent.name}-cel12.json`,
        imageRelPath: `cel-sheets/${meta.image || `${ent.name}-cel12.png`}`,
        previewUrl: `/api/cel-sheets/${encodeURIComponent(ent.name)}/${encodeURIComponent(meta.image || `${ent.name}-cel12.png`)}`,
        qaPass,
      });
    }
  }

  const counts = {
    total: all.length,
    rigs: rigs.length,
    celSheets: celSheets.length,
    animatedSprites: animatedSprites.length,
    biomes: biomes.length,
    backdrops: backdrops.length,
    props: props.length,
    weapons: weapons.length,
    music: music.length,
  };

  return {
    available: true,
    rootDir,
    counts,
    rigs,
    celSheets,
    animatedSprites,
    biomes,
    backdrops,
    props,
    weapons,
    music,
  };
}

function buildDefaultSceneMap({ name, farPlate, format = "16:9", biome = "boston-courtyard" }) {
  const isPortrait = format === "9:16";
  const w = isPortrait ? 720 : 1280;
  const h = isPortrait ? 1280 : 720;
  const yMin = isPortrait ? 0.56 : 0.62;
  const yMax = isPortrait ? 0.72 : 0.84;
  const defY = isPortrait ? 0.66 : 0.76;
  return {
    version: 1,
    name,
    source: farPlate,
    logicalSize: [w, h],
    farPlate,
    occluderPlate: "",
    bgShiftYNorm: 0,
    biome,
    lighting: {
      rimColor: [1.0, 0.9, 0.72],
      rimDir: [0.4, -0.85],
      rimStrength: 0.24,
      bounceColor: [0.46, 0.52, 0.62],
      bounceStrength: 0.14,
      dappleStrength: 0.05,
      dappleScale: 3.0,
      ambientTint: [1.0, 1.0, 1.0],
    },
    walkableFloor: {
      yMinNorm: yMin,
      yMaxNorm: yMax,
      defaultFootYNorm: defY,
      xMinNorm: 0.06,
      xMaxNorm: 0.94,
      perspectiveScaleTop: 0.92,
      perspectiveScaleBottom: 1.06,
      floorCurve: [
        [0.0, defY],
        [0.5, defY],
        [1.0, defY],
      ],
    },
    surfaces: {
      floor: {
        yMinNorm: yMin,
        yMaxNorm: yMax,
        defaultFootYNorm: defY,
        xMinNorm: 0.06,
        xMaxNorm: 0.94,
        perspectiveScaleTop: 0.92,
        perspectiveScaleBottom: 1.06,
        floorCurve: [
          [0.0, defY],
          [0.5, defY],
          [1.0, defY],
        ],
      },
    },
    walls: { leftXNorm: 0.04, rightXNorm: 0.96 },
    captionLane: { yMinNorm: isPortrait ? 0.78 : 0.84, yMaxNorm: 0.96 },
    occluders: [],
    groundTufts: [],
    anchors: {
      leftHero: { xNorm: 0.26, yNorm: defY },
      center: { xNorm: 0.5, yNorm: defY },
      rightHero: { xNorm: 0.74, yNorm: defY },
    },
  };
}

function importBlinkAssetToProject({
  projectAssetsDir,
  assetType,
  relPath = "",
  rigId = "",
  celId = "",
  targetName = "",
  createSceneMap = false,
  format = "16:9",
  blinkAssetsDir = "",
  celRoot = "",
} = {}) {
  if (!projectAssetsDir) {
    throw Object.assign(new Error("projectAssetsDir is required"), { statusCode: 400 });
  }
  const type = String(assetType || "").trim();
  const rootDir = resolveBlinkAssetsDir(blinkAssetsDir);
  if (type === "celSheet") {
    const cleanId = sanitizeSlug(celId || path.posix.basename(String(relPath || ""), "-cel12.json"), "");
    if (!cleanId) {
      throw Object.assign(new Error("celId or relPath is required for celSheet import"), { statusCode: 400 });
    }
    const storeRoot = celRoot || DEFAULT_CEL_STORE_ROOT;
    const blinkMeta = fs.existsSync(rootDir) ? resolveSafeBlinkAssetPath(`cel-sheets/${cleanId}-cel12.json`, rootDir) : null;
    const blinkImg = fs.existsSync(rootDir) ? resolveSafeBlinkAssetPath(`cel-sheets/${cleanId}-cel12.png`, rootDir) : null;
    const storeMeta = path.join(storeRoot, cleanId, `${cleanId}-cel12.json`);
    const storeImg = path.join(storeRoot, cleanId, `${cleanId}-cel12.png`);
    const storeQa = path.join(storeRoot, cleanId, `${cleanId}-cel12-qa.json`);
    const srcMeta = blinkMeta && fs.existsSync(blinkMeta) ? blinkMeta : (fs.existsSync(storeMeta) ? storeMeta : null);
    if (!srcMeta) {
      throw Object.assign(new Error(`Cel sheet manifest not found for '${cleanId}'`), { statusCode: 404 });
    }
    const manifest = JSON.parse(fs.readFileSync(srcMeta, "utf8"));
    const validation = celSheetSdk.validateCelManifest(manifest);
    if (!validation.ok) {
      throw Object.assign(new Error(`Invalid cel manifest '${cleanId}': ${validation.errors.join("; ")}`), { statusCode: 400 });
    }
    const imgFileName = manifest.image || `${cleanId}-cel12.png`;
    const blinkImgAlt = fs.existsSync(rootDir) ? resolveSafeBlinkAssetPath(`cel-sheets/${imgFileName}`, rootDir) : null;
    const srcImg = (blinkImgAlt && fs.existsSync(blinkImgAlt))
      ? blinkImgAlt
      : (blinkImg && fs.existsSync(blinkImg) ? blinkImg : (fs.existsSync(storeImg) ? storeImg : null));
    if (!srcImg) {
      throw Object.assign(new Error(`Cel sheet image not found for '${cleanId}'`), { statusCode: 404 });
    }
    const outDir = path.join(projectAssetsDir, "cel-sheets");
    fs.mkdirSync(outDir, { recursive: true });
    fs.copyFileSync(srcMeta, path.join(outDir, `${cleanId}-cel12.json`));
    fs.copyFileSync(srcImg, path.join(outDir, imgFileName));

    let qaRelPath = "";
    let qaPass = null;
    if (fs.existsSync(storeQa)) {
      fs.copyFileSync(storeQa, path.join(outDir, `${cleanId}-cel12-qa.json`));
      qaRelPath = `cel-sheets/${cleanId}-cel12-qa.json`;
      try { qaPass = Boolean(JSON.parse(fs.readFileSync(storeQa, "utf8")).pass); } catch {}
    }

    const regCandidates = [
      fs.existsSync(rootDir) ? path.join(rootDir, "cel-sheets", "cast-registry.json") : "",
      path.join(storeRoot, "cast-registry.json"),
      celSheetSdk.CAST_REGISTRY_PATH,
    ];
    for (const rc of regCandidates) {
      if (rc && fs.existsSync(rc)) {
        fs.copyFileSync(rc, path.join(outDir, "cast-registry.json"));
        break;
      }
    }

    return {
      ok: true,
      assetType: "celSheet",
      celId: cleanId,
      manifestRelPath: `cel-sheets/${cleanId}-cel12.json`,
      imageRelPath: `cel-sheets/${imgFileName}`,
      qaRelPath,
      qaPass,
      manifest,
      validation,
    };
  }
  if (!fs.existsSync(rootDir)) {
    throw Object.assign(new Error(`Blink assets directory unavailable: ${rootDir}`), { statusCode: 404 });
  }

  if (type === "rig") {
    const cleanRigId = sanitizeSlug(rigId || path.posix.basename(String(relPath || ""), "-rig.json"), "");
    if (!cleanRigId) {
      throw Object.assign(new Error("rigId or relPath is required for rig import"), { statusCode: 400 });
    }
    const srcRel = relPath ? String(relPath) : `rigs/${cleanRigId}-rig.json`;
    const srcPath = resolveSafeBlinkAssetPath(srcRel, rootDir);
    if (!srcPath || !fs.existsSync(srcPath)) {
      throw Object.assign(new Error(`Blink rig not found: ${srcRel}`), { statusCode: 404 });
    }
    const cleanName = sanitizeSlug(targetName || cleanRigId, cleanRigId);
    const outDir = path.join(projectAssetsDir, "rigs");
    fs.mkdirSync(outDir, { recursive: true });
    execFileSync("python3", [IMPORT_RIG_SCRIPT, "--blink-rig", srcPath, "--out-dir", outDir, "--name", cleanName], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const outRigPath = path.join(outDir, `${cleanName}-rig.json`);
    const manifest = JSON.parse(fs.readFileSync(outRigPath, "utf8"));
    const validation = validateRigManifest(manifest);
    return {
      ok: true,
      assetType: "rig",
      rigId: cleanName,
      rigRelPath: `rigs/${cleanName}-rig.json`,
      qaRelPath: `rigs/${cleanName}-rig-qa.png`,
      manifest,
      validation,
    };
  }

  const srcPath = resolveSafeBlinkAssetPath(relPath, rootDir);
  if (!srcPath || !fs.existsSync(srcPath)) {
    throw Object.assign(new Error(`Blink asset not found: ${relPath}`), { statusCode: 404 });
  }
  const baseName = path.basename(srcPath).replace(/[^a-zA-Z0-9._-]+/g, "-");

  if (type === "animatedSprite") {
    const destDir = path.join(projectAssetsDir, "blink");
    fs.mkdirSync(destDir, { recursive: true });
    const destPath = path.join(destDir, baseName);
    fs.copyFileSync(srcPath, destPath);
    let staticRelPath = "";
    const staticBase = baseName.replace(/-anim\.png$/i, ".png");
    if (staticBase !== baseName) {
      const staticSrc = resolveSafeBlinkAssetPath(staticBase, rootDir);
      if (staticSrc && fs.existsSync(staticSrc)) {
        fs.copyFileSync(staticSrc, path.join(destDir, staticBase));
        staticRelPath = `blink/${staticBase}`;
      }
    }
    return {
      ok: true,
      assetType: "animatedSprite",
      relPath: `blink/${baseName}`,
      staticRelPath,
      frameCount: 4,
    };
  }

  if (type === "backdrop" || type === "biome") {
    const subDir = type === "biome" ? path.join("blink", "biomes") : "blink";
    const relPrefix = type === "biome" ? "blink/biomes" : "blink";
    const destDir = path.join(projectAssetsDir, subDir);
    fs.mkdirSync(destDir, { recursive: true });
    const destPath = path.join(destDir, baseName);
    fs.copyFileSync(srcPath, destPath);
    let mapRelPath = "";
    if (createSceneMap) {
      const stem = sanitizeSlug(targetName || baseName.replace(/\.(png|jpe?g|webp)$/i, ""), "blink-stage");
      const mapName = `${stem}-map.json`;
      const farPlate = type === "biome" ? `biomes/${baseName}` : baseName;
      const mapObj = buildDefaultSceneMap({ name: stem, farPlate, format });
      fs.writeFileSync(path.join(projectAssetsDir, "blink", mapName), JSON.stringify(mapObj, null, 2) + "\n", "utf8");
      mapRelPath = `blink/${mapName}`;
    }
    return {
      ok: true,
      assetType: type,
      relPath: `${relPrefix}/${baseName}`,
      mapRelPath,
    };
  }

  if (type === "prop" || type === "weapon") {
    const destDir = path.join(projectAssetsDir, "props");
    fs.mkdirSync(destDir, { recursive: true });
    fs.copyFileSync(srcPath, path.join(destDir, baseName));
    return {
      ok: true,
      assetType: type,
      relPath: `props/${baseName}`,
    };
  }

  if (type === "music") {
    const destDir = path.join(projectAssetsDir, "audio");
    fs.mkdirSync(destDir, { recursive: true });
    fs.copyFileSync(srcPath, path.join(destDir, baseName));
    return {
      ok: true,
      assetType: "music",
      relPath: `audio/${baseName}`,
    };
  }

  throw Object.assign(new Error(`Unsupported Blink assetType '${type}'`), { statusCode: 400 });
}

function readSharedCatalog(sharedLibraryDir) {
  const catalogPath = path.join(sharedLibraryDir, "catalog.json");
  if (!fs.existsSync(catalogPath)) {
    return { version: 1, updatedAt: null, rigs: {}, celSheets: {}, backdrops: {}, props: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
    return {
      version: 1,
      updatedAt: parsed.updatedAt || null,
      rigs: parsed && typeof parsed.rigs === "object" && !Array.isArray(parsed.rigs) ? parsed.rigs : {},
      celSheets: parsed && typeof parsed.celSheets === "object" && !Array.isArray(parsed.celSheets) ? parsed.celSheets : {},
      backdrops: parsed && typeof parsed.backdrops === "object" && !Array.isArray(parsed.backdrops) ? parsed.backdrops : {},
      props: parsed && typeof parsed.props === "object" && !Array.isArray(parsed.props) ? parsed.props : {},
    };
  } catch {
    return { version: 1, updatedAt: null, rigs: {}, celSheets: {}, backdrops: {}, props: {} };
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

function listShared2dLibrary({ blinkAssetsDir = "", celRoot = "", sharedLibraryDir = "", basePath = "" } = {}) {
  const storeRoot = celRoot || DEFAULT_CEL_STORE_ROOT;
  const libDir = sharedLibraryDir || DEFAULT_SHARED_2D_LIBRARY_DIR;
  const blink = listBlinkAssets({ blinkAssetsDir, basePath, celRoot: storeRoot });
  const catalog = readSharedCatalog(libDir);

  // Merge cel sheets from Blink + global cel store without duplicates
  const celMap = new Map();
  for (const cs of Array.isArray(blink.celSheets) ? blink.celSheets : []) {
    if (cs && cs.id) celMap.set(cs.id, { ...cs, source: "blink" });
  }
  if (fs.existsSync(storeRoot)) {
    for (const ent of fs.readdirSync(storeRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!ent.isDirectory()) continue;
      const id = ent.name;
      const metaPath = path.join(storeRoot, id, `${id}-cel12.json`);
      const imgPath = path.join(storeRoot, id, `${id}-cel12.png`);
      if (!fs.existsSync(metaPath) || !fs.existsSync(imgPath)) continue;
      let meta = {};
      try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")); } catch {}
      const qaPath = path.join(storeRoot, id, `${id}-cel12-qa.json`);
      let qaPass = null;
      if (fs.existsSync(qaPath)) {
        try { qaPass = Boolean(JSON.parse(fs.readFileSync(qaPath, "utf8")).pass); } catch {}
      }
      const prev = celMap.get(id);
      celMap.set(id, {
        id,
        label: String(meta.label || (prev && prev.label) || humanizeId(id)),
        template: String(meta.template || (prev && prev.template) || "hero-12"),
        stylePack: String(meta.stylePack || (prev && prev.stylePack) || "boston-bastion-ink"),
        frameCount: Number(meta.frameCount || (prev && prev.frameCount) || 12),
        clips: Object.keys(meta.clips || {}),
        qaPass: qaPass !== null ? qaPass : (prev ? prev.qaPass : null),
        source: prev ? "shared" : "cel-store",
        syncedToBlink: Boolean(prev && (prev.source === "blink" || prev.syncedToBlink)) || Boolean(catalog.celSheets[id] && catalog.celSheets[id].syncedToBlink),
        previewUrl: prev ? prev.previewUrl : "",
      });
    }
  }
  const celSheets = Array.from(celMap.values()).sort((a, b) => a.id.localeCompare(b.id));
  const blinkRigs = (Array.isArray(blink.rigs) ? blink.rigs : []).map((r) => ({ ...r, source: "blink" }));
  const studioRigs = Object.values(catalog.rigs).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const studioBackdrops = Object.values(catalog.backdrops).sort((a, b) => String(a.file).localeCompare(String(b.file)));
  const blinkBackdrops = [...(blink.backdrops || []), ...(blink.biomes || [])].map((b) => ({ ...b, source: "blink" }));
  const backdrops = [...studioBackdrops, ...blinkBackdrops];
  const props = [
    ...Object.values(catalog.props).sort((a, b) => String(a.file).localeCompare(String(b.file))),
    ...(blink.props || []).map((p) => ({ ...p, source: "blink" })),
  ];

  return {
    ok: true,
    blinkAvailable: Boolean(blink.available),
    sharedLibraryDir: libDir,
    celRoot: storeRoot,
    counts: {
      celSheets: celSheets.length,
      blinkRigs: blinkRigs.length,
      studioRigs: studioRigs.length,
      backdrops: backdrops.length,
      props: props.length,
      total: celSheets.length + blinkRigs.length + studioRigs.length + backdrops.length + props.length,
    },
    celSheets,
    blinkRigs,
    studioRigs,
    backdrops,
    props,
  };
}

function collectRigReferencedFiles(manifest) {
  const files = new Set();
  if (!manifest || typeof manifest !== "object") return files;
  if (typeof manifest.atlas === "string" && manifest.atlas) files.add(path.basename(manifest.atlas));
  const parts = manifest.parts && typeof manifest.parts === "object" ? Object.values(manifest.parts) : [];
  for (const part of parts) {
    if (part && typeof part.src === "string" && part.src) files.add(path.basename(part.src));
    if (part && typeof part.normalSrc === "string" && part.normalSrc) files.add(path.basename(part.normalSrc));
  }
  return files;
}

function exportProjectAssetsToSharedLibrary({
  projectAssetsDir,
  projectId = "",
  celRoot = "",
  blinkAssetsDir = "",
  sharedLibraryDir = "",
  syncToBlink = false,
  overwrite = false,
} = {}) {
  if (!projectAssetsDir || !fs.existsSync(projectAssetsDir)) {
    throw Object.assign(new Error(`Project assets directory unavailable: ${projectAssetsDir || "(empty)"}`), { statusCode: 400 });
  }
  const storeRoot = celRoot || DEFAULT_CEL_STORE_ROOT;
  const libDir = sharedLibraryDir || DEFAULT_SHARED_2D_LIBRARY_DIR;
  const catalogPath = path.join(libDir, "catalog.json");
  const catalog = readSharedCatalog(libDir);
  const nowIso = new Date().toISOString();
  const exported = { rigs: [], celSheets: [], backdrops: [], props: [] };
  const skipped = [];
  const syncedToBlink = [];

  const resolvedBlink = blinkAssetsDir ? path.resolve(String(blinkAssetsDir)) : resolveBlinkAssetsDir("");
  const canSyncBlink = Boolean(syncToBlink && resolvedBlink && fs.existsSync(resolvedBlink));

  // 1. Validated articulated rigs (assets/rigs/*-rig.json)
  const rigsDir = path.join(projectAssetsDir, "rigs");
  if (fs.existsSync(rigsDir)) {
    for (const fname of fs.readdirSync(rigsDir).sort()) {
      if (!/-rig\.json$/i.test(fname)) continue;
      const srcManifestPath = path.join(rigsDir, fname);
      let manifest = null;
      try {
        manifest = JSON.parse(fs.readFileSync(srcManifestPath, "utf8"));
      } catch (err) {
        skipped.push({ kind: "rig", file: fname, reason: `invalid JSON: ${err.message}` });
        continue;
      }
      const validation = validateRigManifest(manifest);
      if (!validation || !validation.ok) {
        skipped.push({ kind: "rig", file: fname, reason: (validation && validation.errors || ["invalid rig"]).join("; ") });
        continue;
      }
      const id = sanitizeSlug(manifest.creatureId || fname.replace(/-rig\.json$/i, ""), "rig");
      const dstDir = path.join(libDir, "rigs", id);
      const dstManifest = path.join(dstDir, `${id}-rig.json`);
      if (fs.existsSync(dstManifest) && !overwrite) {
        exported.rigs.push({ id, skippedExisting: true });
        continue;
      }
      fs.mkdirSync(dstDir, { recursive: true });
      fs.copyFileSync(srcManifestPath, dstManifest);
      const refFiles = collectRigReferencedFiles(manifest);
      refFiles.add(`${id}-rig-qa.png`);
      for (const rf of refFiles) {
        const safeRf = path.basename(rf);
        const srcRf = path.join(rigsDir, safeRf);
        if (fs.existsSync(srcRf) && fs.statSync(srcRf).isFile()) {
          fs.copyFileSync(srcRf, path.join(dstDir, safeRf));
        }
      }
      catalog.rigs[id] = {
        id,
        label: humanizeId(id),
        family: String(manifest.family || "creature"),
        medium: String(manifest.medium || "ground"),
        sourceProjectId: String(projectId || ""),
        source: "studio-shared",
        partCount: manifest.parts ? Object.keys(manifest.parts).length : 0,
        exportedAt: nowIso,
      };
      exported.rigs.push({ id, path: dstManifest, partCount: catalog.rigs[id].partCount });
    }
  }

  // 2. Validated 12-frame cel sheets (assets/cel-sheets/*-cel12.json)
  const celDir = path.join(projectAssetsDir, "cel-sheets");
  if (fs.existsSync(celDir)) {
    for (const fname of fs.readdirSync(celDir).sort()) {
      if (!/-cel12\.json$/i.test(fname)) continue;
      const srcMetaPath = path.join(celDir, fname);
      let manifest = null;
      try {
        manifest = JSON.parse(fs.readFileSync(srcMetaPath, "utf8"));
      } catch (err) {
        skipped.push({ kind: "celSheet", file: fname, reason: `invalid JSON: ${err.message}` });
        continue;
      }
      const validation = celSheetSdk.validateCelManifest(manifest);
      if (!validation || !validation.ok) {
        skipped.push({ kind: "celSheet", file: fname, reason: (validation && validation.errors || ["invalid cel sheet"]).join("; ") });
        continue;
      }
      const id = sanitizeSlug(fname.replace(/-cel12\.json$/i, ""), "cel");
      const imgName = path.basename(String(manifest.image || `${id}-cel12.png`));
      const srcImg = path.join(celDir, imgName);
      if (!fs.existsSync(srcImg)) {
        skipped.push({ kind: "celSheet", file: fname, reason: `missing image ${imgName}` });
        continue;
      }
      const dstDir = path.join(storeRoot, id);
      const dstMeta = path.join(dstDir, `${id}-cel12.json`);
      const dstImg = path.join(dstDir, imgName);
      let wroteStore = false;
      if (!fs.existsSync(dstMeta) || overwrite) {
        fs.mkdirSync(dstDir, { recursive: true });
        fs.copyFileSync(srcMetaPath, dstMeta);
        fs.copyFileSync(srcImg, dstImg);
        const srcQa = path.join(celDir, `${id}-cel12-qa.json`);
        if (fs.existsSync(srcQa)) fs.copyFileSync(srcQa, path.join(dstDir, `${id}-cel12-qa.json`));
        wroteStore = true;
      }
      let blinkSynced = false;
      if (canSyncBlink) {
        const blinkCelDir = path.join(resolvedBlink, "cel-sheets");
        const blinkMeta = path.join(blinkCelDir, `${id}-cel12.json`);
        const blinkImg = path.join(blinkCelDir, imgName);
        if (!fs.existsSync(blinkMeta) || overwrite) {
          fs.mkdirSync(blinkCelDir, { recursive: true });
          fs.copyFileSync(srcMetaPath, blinkMeta);
          fs.copyFileSync(srcImg, blinkImg);
          blinkSynced = true;
          syncedToBlink.push({ kind: "celSheet", id, path: blinkMeta });
        }
      }
      catalog.celSheets[id] = {
        id,
        label: String(manifest.label || humanizeId(id)),
        template: String(manifest.template || "hero-12"),
        sourceProjectId: String(projectId || ""),
        syncedToBlink: blinkSynced || Boolean(catalog.celSheets[id] && catalog.celSheets[id].syncedToBlink),
        exportedAt: nowIso,
      };
      exported.celSheets.push({ id, wroteStore, syncedToBlink: blinkSynced });
    }
  }

  // 3. Reusable backdrops (assets/bg-*.{jpg,jpeg,png,webp})
  const bgOutDir = path.join(libDir, "backdrops");
  for (const fname of fs.readdirSync(projectAssetsDir).sort()) {
    if (!/^bg-[a-z0-9._-]+\.(jpe?g|png|webp)$/i.test(fname)) continue;
    const srcPath = path.join(projectAssetsDir, fname);
    if (!fs.statSync(srcPath).isFile()) continue;
    const safeName = `${sanitizeSlug(projectId || "shared", "shared").slice(0, 20)}--${path.basename(fname)}`;
    const dstPath = path.join(bgOutDir, safeName);
    if (!fs.existsSync(dstPath) || overwrite) {
      fs.mkdirSync(bgOutDir, { recursive: true });
      fs.copyFileSync(srcPath, dstPath);
      catalog.backdrops[safeName] = {
        file: safeName,
        label: humanizeId(fname),
        sourceProjectId: String(projectId || ""),
        source: "studio-shared",
        exportedAt: nowIso,
      };
      exported.backdrops.push({ file: safeName, path: dstPath });
    }
  }

  // 4. Reusable props (assets/props/*.{png,webp})
  const propsDir = path.join(projectAssetsDir, "props");
  const propsOutDir = path.join(libDir, "props");
  if (fs.existsSync(propsDir)) {
    for (const fname of fs.readdirSync(propsDir).sort()) {
      if (!/\.(png|webp)$/i.test(fname)) continue;
      const srcPath = path.join(propsDir, fname);
      if (!fs.statSync(srcPath).isFile()) continue;
      const safeName = path.basename(fname);
      const dstPath = path.join(propsOutDir, safeName);
      if (!fs.existsSync(dstPath) || overwrite) {
        fs.mkdirSync(propsOutDir, { recursive: true });
        fs.copyFileSync(srcPath, dstPath);
        catalog.props[safeName] = {
          file: safeName,
          label: humanizeId(fname),
          sourceProjectId: String(projectId || ""),
          source: "studio-shared",
          exportedAt: nowIso,
        };
        exported.props.push({ file: safeName, path: dstPath });
      }
    }
  }

  catalog.updatedAt = nowIso;
  writeJsonAtomic(catalogPath, catalog);

  return {
    ok: true,
    projectId: String(projectId || ""),
    catalogPath,
    exported,
    skipped,
    syncedToBlink,
  };
}

module.exports = {
  DEFAULT_BLINK_REPO_ASSETS,
  FALLBACK_APP_ASSETS,
  DEFAULT_SHARED_2D_LIBRARY_DIR,
  resolveBlinkAssetsDir,
  resolveSafeBlinkAssetPath,
  listBlinkAssets,
  listShared2dLibrary,
  importBlinkAssetToProject,
  exportProjectAssetsToSharedLibrary,
  buildDefaultSceneMap,
};
