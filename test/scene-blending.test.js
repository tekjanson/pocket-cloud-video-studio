"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const StageKit = require("../public/vendor/stage-kit.js");

test("createSceneLightSampler + sampleSceneLight distinguish sunbeam vs shade and derive biome shadow/haze", () => {
  const w = 16;
  const h = 16;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (x < w / 2) {
        // Warm golden sunbeam on the left
        data[i] = 235;
        data[i + 1] = 205;
        data[i + 2] = 120;
        data[i + 3] = 255;
      } else {
        // Cool dark shade on the right
        data[i] = 28;
        data[i + 1] = 44;
        data[i + 2] = 34;
        data[i + 3] = 255;
      }
    }
  }
  const sampler = StageKit.createSceneLightSampler({ width: w, height: h, data });
  assert.equal(sampler.ready, true);
  assert.equal(sampler.autoShadowTint.length, 3);
  assert.equal(sampler.autoHazeColor.length, 3);
  for (const c of sampler.autoShadowTint) assert.ok(c >= 0.08 && c <= 0.34, `shadowTint out of range: ${c}`);
  for (const c of sampler.autoHazeColor) assert.ok(c >= 0.25 && c <= 0.98, `hazeColor out of range: ${c}`);

  const sun = StageKit.sampleSceneLight(sampler, 0.2, 0.5);
  const shade = StageKit.sampleSceneLight(sampler, 0.8, 0.5);
  assert.ok(sun.gain > 1.08, `Expected sun.gain > 1.08, got ${sun.gain}`);
  assert.ok(sun.tint[0] > sun.tint[2], `Expected warm tint on sunbeam, got ${JSON.stringify(sun.tint)}`);
  assert.ok(shade.gain < 0.92, `Expected shade.gain < 0.92, got ${shade.gain}`);
  assert.ok(sun.luma > shade.luma * 3, `Expected sun luma >> shade luma`);
});

test("stepFootShadows renders tight AO for planted feet, fades lifted feet, and skips airborne foot AO", () => {
  const svgEl = { innerHTML: "" };
  const res = StageKit.stepFootShadows(
    svgEl,
    [
      {
        actorId: "squirrel",
        placement: { worldX: 300, floorY: 590, canvasW: 220, hopPx: 0, airborne: false, locomotion: "ground-walker" },
        footTargets: {
          "near-front-leg": { worldX: 325, worldY: 590, planted: true, swing01: 0, ikWeight: 1.0 },
          "near-hind-leg": { worldX: 275, worldY: 590, planted: true, swing01: 0, ikWeight: 1.0 },
          "far-front-leg": { worldX: 315, worldY: 576, planted: false, swing01: 0.65, ikWeight: 1.0 },
          "ignored-fk": { worldX: 310, worldY: 550, planted: false, swing01: 0.5, ikWeight: 0.0 },
        },
      },
      {
        actorId: "owl-air",
        placement: { worldX: 400, floorY: 400, canvasW: 260, hopPx: 220, airborne: true, locomotion: "flier" },
        footTargets: {
          "near-talon": { worldX: 400, worldY: 180, planted: false, swing01: 1, ikWeight: 0.5 },
        },
      },
    ],
    { rimDir: [0.35, -0.92] }
  );

  assert.equal(res.actorCount, 2);
  assert.equal(res.footShadowCount, 3, "2 planted + 1 swinging IK foot should render; ikWeight=0 and airborne skipped");
  assert.ok(svgEl.innerHTML.includes('opacity="0.560"'), "planted foot should have tight core AO opacity 0.560");
  // Swinging foot (swing01=0.65 -> liftFade=0.493 -> 0.56*0.493=0.276)
  assert.ok(svgEl.innerHTML.includes('opacity="0.276"'), "swinging foot should have faded core AO opacity 0.276");
  assert.ok(!svgEl.innerHTML.includes('cx="400.0" cy="182.0"'), "airborne actor must not cast foot AO");
});

test("createArticulatedCreature preserves unflipped texSockUV/texLimbDir and stepArticulatedCreature accepts blending safely", () => {
  const manifest = {
    creatureId: "test-quad",
    family: "quadruped",
    medium: "ground",
    canvasAspect: 0.85,
    torsoWidthNorm: 0.46,
    torsoCenterNorm: [0.5, 0.5],
    footBaselineNorm: 0.88,
    sockets: { shoulder: { boneId: "chest", uv: [0.7, 0.65] } },
    parts: {
      torso: {
        src: "torso.png",
        width: 200,
        height: 120,
        aspect: 0.6,
        bones: [
          { id: "mid-spine", parentId: null, head: [0.5, 0.5], tail: [0.6, 0.5] },
          { id: "chest", parentId: "mid-spine", head: [0.6, 0.5], tail: [0.8, 0.5] },
        ],
      },
      leg: {
        src: "leg.png",
        width: 80,
        height: 140,
        aspect: 1.75,
        scaleToTorso: 0.4,
        socketUV: [0.35, 0.14],
        midUV: [0.45, 0.55],
        tipUV: [0.55, 0.92],
        bones: [
          { id: "u", parentId: null, head: [0.35, 0.14], tail: [0.45, 0.55] },
          { id: "l", parentId: "u", head: [0.45, 0.55], tail: [0.55, 0.92] },
        ],
      },
    },
    layers: [
      { id: "torso", part: "torso", kind: "torso", zOrder: 0 },
      { id: "far-front-leg", part: "leg", kind: "ik-leg", socket: "shoulder", zOrder: -1, flipLocalX: true },
      { id: "near-front-leg", part: "leg", kind: "ik-leg", socket: "shoulder", zOrder: 1, flipLocalX: true },
    ],
  };

  const creature = StageKit.createArticulatedCreature(null, manifest, { actorId: "blend-test", width: 400, height: 340 });
  const nearLayer = creature.layers.find((l) => l.id === "near-front-leg");
  assert.ok(nearLayer, "near-front-leg layer missing");
  // Even though flipLocalX is true, texSockUV stays unflipped to match texture UV coordinates
  assert.deepEqual(nearLayer.texSockUV, [0.35, 0.14]);
  assert.ok(Math.abs(nearLayer.sockUV[0] - 0.65) < 1e-6, "mesh sockUV should be flipped");
  assert.equal(nearLayer.texAspect, 1.75);
  const dLen = Math.hypot(nearLayer.texLimbDir[0], nearLayer.texLimbDir[1]);
  assert.ok(Math.abs(dLen - 1.0) < 1e-3, `texLimbDir must be unit vector, got len=${dLen}`);

  const stats = StageKit.stepArticulatedCreature(creature, 0.4, {
    blending: {
      liftBlacks: 0.12,
      shadowTint: [0.16, 0.19, 0.13],
      hazeColor: [0.76, 0.80, 0.68],
      hazeAmount: 0.14,
      localLightColor: [1.05, 1.0, 0.92],
      localLightGain: 1.08,
      satMult: 0.87,
      edgeSoften: 0.55,
      socketFadeStrength: 0.88,
      socketFadeRadius: 0.21,
    },
    socketBlend: true,
    recordPhysics: false,
  });
  assert.equal(stats.articulatedLayerCount, 3);
});

test("scene-slicer.py extracts feathered groundTufts strip following floorCurve", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tuft-test-"));
  try {
    const imgPath = path.join(tmpDir, "bg.png");
    const specPath = path.join(tmpDir, "spec.json");
    const outDir = path.join(tmpDir, "out");
    const scriptPath = path.join(__dirname, "../scripts/scene-slicer.py");

    // Generate a 240x320 solid green image + spec with groundTufts using python/Pillow
    execFileSync("python3", [
      "-c",
      `from PIL import Image; Image.new("RGB", (240, 320), (80, 140, 70)).save(${JSON.stringify(imgPath)})`,
    ]);
    fs.writeFileSync(
      specPath,
      JSON.stringify({
        logicalSize: [240, 320],
        walkableFloor: {
          yMinNorm: 0.58,
          yMaxNorm: 0.72,
          defaultFootYNorm: 0.65,
          xMinNorm: 0.1,
          xMaxNorm: 0.9,
          floorCurve: [
            [0.1, 0.64],
            [0.5, 0.62],
            [0.9, 0.66],
          ],
        },
        walls: { leftXNorm: 0.06, rightXNorm: 0.94 },
        groundTufts: [
          {
            id: "moss",
            surface: "floor",
            yOffsetPx: -4,
            heightPx: 26,
            toothAmpPx: 6,
            zIndex: 19,
          },
        ],
      })
    );

    const out = execFileSync("python3", [scriptPath, "--input", imgPath, "--spec", specPath, "--out-dir", outDir, "--name", "test"], {
      encoding: "utf8",
    });
    assert.ok(out.includes("TUFT:"), `Expected TUFT output line, got:\n${out}`);
    const map = JSON.parse(fs.readFileSync(path.join(outDir, "test-map.json"), "utf8"));
    assert.equal(map.groundTufts.length, 1);
    assert.equal(map.groundTufts[0].id, "moss");
    assert.equal(map.groundTufts[0].zIndex, 19);

    const tuftPath = path.join(outDir, map.groundTufts[0].src);
    assert.ok(fs.existsSync(tuftPath), "tuft png must exist");

    // Verify alpha band along curve is non-zero, and far above/below is transparent
    const check = execFileSync(
      "python3",
      [
        "-c",
        `from PIL import Image; im = Image.open(${JSON.stringify(tuftPath)}).convert("RGBA"); ` +
          `print(im.getpixel((120, 40))[3], im.getpixel((120, 206))[3], im.getpixel((120, 290))[3], im.getpixel((5, 206))[3])`,
      ],
      { encoding: "utf8" }
    ).trim();
    const [aTop, aMid, aBot, aSide] = check.split(/\s+/).map(Number);
    assert.equal(aTop, 0, `above strip must be transparent, got ${aTop}`);
    assert.ok(aMid > 180, `center of moss strip must be opaque/feathered, got ${aMid}`);
    assert.equal(aBot, 0, `below strip must be transparent, got ${aBot}`);
    assert.equal(aSide, 0, `outside xMinNorm must be transparent, got ${aSide}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
