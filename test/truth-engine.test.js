"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  computeFactScriptFingerprint,
  extractNumbersFromText,
  auditStoryboardTruth,
} = require("../lib/truth-engine");
const { normalizeStoryboard } = require("../lib/project-store");

function makeTempAssets(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vs-truth-test-"));
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

test("extractNumbersFromText handles digits, units, and spoken English numbers", () => {
  const nums = extractNumbersFromText(
    "Fires 212°F (100°C) boiling spray at five hundred pulses per second; forty-three percent survived twelve minutes."
  );
  for (const expected of ["212", "100", "500", "43", "12"]) {
    assert.ok(nums.includes(expected), `expected ${expected} in ${JSON.stringify(nums)}`);
  }
});

test("catches bombardier-harmless-liquids myth in BOTH narration and HTML HUD", () => {
  const assetsDir = makeTempAssets({
    "s02-hud.html": `<div class="hud-kicker">TWO HARMLESS LIQUIDS</div><div class="hud-stat">212°F REACTION</div>`,
  });
  try {
    const sb = {
      factCheck: {
        required: true,
        verified: true,
        sources: ["https://news.mit.edu/2015/how-bombardier-beetles-produce-defensive-spray-0430"],
      },
      scenes: [
        {
          id: "s02-chem",
          narration: "Inside its belly, the beetle mixes two harmless liquids into a boiling blast.",
          visual: { type: "motion-html", htmlSrc: "s02-hud.html", kicker: "CHEMISTRY" },
        },
        {
          id: "s02-hud-only",
          narration: "Enzyme catalysts spark an exothermic burst.",
          visual: { type: "motion-html", htmlSrc: "s02-hud.html", kicker: "ENZYME" },
        },
      ],
    };
    const rep = auditStoryboardTruth(sb, { assetsDir });
    assert.equal(rep.passed, false);
    const myths = rep.checks.filter((c) => c.id === "truth-known-myth-bombardier-harmless-liquids");
    assert.equal(myths.length, 2, "must catch myth in both narration scene and HUD-only scene");
    assert.ok(myths.every((m) => m.severity === "fail"));
  } finally {
    fs.rmSync(assetsDir, { recursive: true, force: true });
  }
});

test("catches imprecise 'spits' regurgitation wording and unhedged absolutes", () => {
  const sb = {
    factCheck: {
      required: true,
      verified: true,
      sources: ["https://royalsocietypublishing.org/doi/10.1098/rsbl.2017.0647"],
    },
    scenes: [
      {
        id: "s01-hook",
        narration: "A toad swallows this beetle whole, then spits it back out alive.",
        visual: { kicker: "HOOK" },
      },
      {
        id: "s04-proof",
        narration: "After 100 minutes in the stomach, 100% of toads threw them up.",
        visual: { kicker: "STUDY" },
      },
    ],
  };
  const rep = auditStoryboardTruth(sb);
  assert.ok(rep.checks.some((c) => c.id === "truth-imprecise-mechanism-s01-hook" && c.severity === "warn"));
  assert.ok(rep.checks.some((c) => c.id === "truth-unhedged-absolute-s04-proof" && c.severity === "warn"));
});

test("auto-detects science scripts missing factCheck while leaving pure fiction clean", () => {
  const scienceSb = {
    scenes: [
      { id: "s1", narration: "MIT researchers used X-rays at 500 frames per second." },
      { id: "s2", narration: "Hydroquinone and peroxide boiled at 212°F." },
      { id: "s3", narration: "Kobe University recorded 43% survival in their 2018 study." },
      { id: "s4-outro", storyBeat: { intent: "cta" }, narration: "Subscribe and comment ideas below!" },
    ],
  };
  const sciRep = auditStoryboardTruth(scienceSb);
  assert.equal(sciRep.passed, false);
  assert.ok(sciRep.checks.some((c) => c.id === "truth-factcheck-missing" && c.severity === "fail"));

  const fictionSb = {
    scenes: [
      { id: "s1", narration: "Two little squirrels baked maple waffles in a cozy red food truck." },
      { id: "s2", narration: "Miss Owl fluttered down with cinnamon butter and smiled warmly." },
      { id: "s3-outro", storyBeat: { intent: "cta" }, narration: "Subscribe and comment your favorite waffle topping!" },
    ],
  };
  const ficRep = auditStoryboardTruth(fictionSb);
  assert.equal(ficRep.passed, true);
  assert.equal(ficRep.score, 100);
  assert.equal(ficRep.checks.length, 0);
});

test("enforces source quality, unverified claims, unbacked numbers, and scriptFingerprint staleness", () => {
  const assetsDir = makeTempAssets({
    "s01.html": `<div class="hud-stat">500 PULSES/SEC</div>`,
  });
  try {
    const baseScenes = [
      {
        id: "s01",
        narration: "MIT X-rays measured 500 boiling pulses per second.",
        visual: { type: "motion-html", htmlSrc: "s01.html" },
      },
      {
        id: "s02",
        narration: "Forty-three percent of toads vomited the beetles up after 107 minutes.",
        visual: { kicker: "KOBE STUDY" },
      },
    ];
    const staleFp = computeFactScriptFingerprint({ scenes: baseScenes }, { assetsDir });

    const badSb = {
      scenes: [
        ...baseScenes,
        { id: "s03-outro", storyBeat: { intent: "cta" }, narration: "Subscribe!" },
      ],
      factCheck: {
        required: true,
        strictClaims: true,
        verified: true,
        scriptFingerprint: "0000000000000000",
        sources: ["https://en.wikipedia.org/wiki/Bombardier_beetle"],
        notes: "MIT study only mentions 500 pulses/sec.",
        claims: [
          {
            sceneId: "s01",
            claim: "500 pulses per second",
            verdict: "disputed",
            source: "https://news.mit.edu/2015/how-bombardier-beetles-produce-defensive-spray-0430",
          },
        ],
      },
    };
    const rep = auditStoryboardTruth(badSb, { assetsDir });
    assert.equal(rep.passed, false);
    assert.ok(rep.checks.some((c) => c.id === "truth-source-quality" && c.severity === "fail"));
    assert.ok(rep.checks.some((c) => c.id === "truth-claim-unverified-s01" && c.severity === "fail"));
    assert.ok(rep.checks.some((c) => c.id === "truth-claims-missing" && c.severity === "fail"));
    assert.ok(rep.checks.some((c) => c.id === "truth-numeric-unbacked-s02-43" && c.severity === "fail"));
    assert.ok(rep.checks.some((c) => c.id === "truth-numeric-unbacked-s02-107" && c.severity === "fail"));
    assert.ok(rep.checks.some((c) => c.id === "truth-script-stale" && c.severity === "fail"));
    assert.equal(rep.scriptFingerprint, staleFp);
  } finally {
    fs.rmSync(assetsDir, { recursive: true, force: true });
  }
});

test("passes 100/100 strictClaims verified bombardier beetle script and round-trips through normalizeStoryboard", () => {
  const assetsDir = makeTempAssets({
    "s01.html": `<div class="hud-kicker">RAINFOREST TRAP</div><div class="hud-stat">SWALLOWED WHOLE</div>`,
    "s02.html": `<div class="hud-kicker">ENZYME TRIGGER</div><div class="hud-stat">212°F REACTION</div>`,
  });
  try {
    const scenes = [
      {
        id: "s01-hook",
        narration: "A hungry toad swallows this beetle whole, then throws it back up alive.",
        visual: { type: "motion-html", htmlSrc: "s01.html" },
      },
      {
        id: "s02-chemistry",
        narration: "Inside its belly, the beetle pumps stored chemicals onto enzymes, triggering a boiling blast.",
        visual: { type: "motion-html", htmlSrc: "s02.html" },
      },
      {
        id: "s03-outro",
        storyBeat: { intent: "cta" },
        narration: "Subscribe and comment slop ideas below, check example on GitHub.",
      },
    ];
    const fp = computeFactScriptFingerprint({ scenes }, { assetsDir });
    const sb = normalizeStoryboard({
      title: "How One Beetle Escapes a Toad's Stomach?",
      format: "9:16",
      scenes,
      factCheck: {
        required: true,
        strictClaims: true,
        verified: true,
        verifiedAt: "2026-12-18T22:10:00Z",
        scriptFingerprint: fp,
        sources: [
          "https://news.mit.edu/2015/how-bombardier-beetles-produce-defensive-spray-0430",
          "https://royalsocietypublishing.org/doi/10.1098/rsbl.2017.0647",
        ],
        notes: "Reaction reaches ~100C (212F) when co-stored hydroquinone + hydrogen peroxide enter enzyme-lined chamber.",
        claims: [
          {
            sceneId: "s01-hook",
            claim: "Toad swallows beetle whole and vomits it back up alive",
            verdict: "verified",
            source: "https://royalsocietypublishing.org/doi/10.1098/rsbl.2017.0647",
            exactQuoteOrFact: "43% of toads vomited swallowed Pheropsophus jessoensis beetles alive after 12-107 minutes.",
          },
          {
            sceneId: "s02-chemistry",
            claim: "Co-stored chemicals pumped onto catalytic enzymes trigger 212F boiling blast",
            verdict: "verified",
            source: "https://news.mit.edu/2015/how-bombardier-beetles-produce-defensive-spray-0430",
            exactQuoteOrFact: "Co-stored hydroquinone and hydrogen peroxide react exothermically at ~100C (212F) with catalase/peroxidase enzymes.",
          },
        ],
      },
    });
    assert.equal(sb.factCheck.strictClaims, true);
    assert.equal(sb.factCheck.scriptFingerprint, fp);
    assert.equal(sb.factCheck.claims.length, 2);

    const rep = auditStoryboardTruth(sb, { assetsDir });
    assert.equal(rep.passed, true);
    assert.equal(rep.score, 100);
    assert.equal(rep.failCount, 0);
    assert.equal(rep.warnCount, 0);
  } finally {
    fs.rmSync(assetsDir, { recursive: true, force: true });
  }
});
