"use strict";

const { execFile, spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ALLOWED_GPUS = new Set(["T4", "L4", "A100", "H100", "G4"]);
const ALLOWED_ENGINES = new Set(["ltx2-i2v", "ltx2-t2v", "wan22-i2v", "ltx-i2v", "wan-i2v", "ltx-t2v", "wan-t2v"]);
const DEFAULT_SESSION_NAME = "pocket-cloud-video";

function firstExisting(candidates) {
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return "";
}

function defaultColabBin() {
  const home = os.homedir();
  return (
    (process.env.COLAB_CLI_BIN && process.env.COLAB_CLI_BIN.trim()) ||
    firstExisting([
      path.join(home, ".cluster", "venvs", "colab-cli", "bin", "colab"),
      path.join(home, ".local", "bin", "colab"),
      "/usr/local/bin/colab",
    ]) ||
    "colab"
  );
}

function defaultPythonBin() {
  const home = os.homedir();
  return (
    (process.env.COLAB_PYTHON_BIN && process.env.COLAB_PYTHON_BIN.trim()) ||
    firstExisting([
      path.join(home, ".cluster", "venvs", "colab-cli", "bin", "python"),
      path.join(home, ".cluster", "venvs", "colab-cli", "bin", "python3"),
    ]) ||
    "python3"
  );
}

function defaultExecFile(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        timeout: opts.timeoutMs || 60000,
        maxBuffer: opts.maxBuffer || 8 * 1024 * 1024,
        env: opts.env || process.env,
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = String(stderr || stdout || err.message || "Command failed").trim();
          const wrapped = new Error(`${path.basename(bin)} ${args[0] || ""} failed: ${detail}`);
          wrapped.stdout = stdout;
          wrapped.stderr = stderr;
          wrapped.code = err.code;
          return reject(wrapped);
        }
        resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
      }
    );
  });
}

function defaultSpawn(bin, args, opts = {}) {
  return spawn(bin, args, opts);
}

function normalizeGpu(gpu = "L4") {
  const g = String(gpu || "L4").trim().toUpperCase();
  if (!ALLOWED_GPUS.has(g)) {
    throw Object.assign(new Error(`Unsupported Colab GPU '${gpu}'. Allowed: ${[...ALLOWED_GPUS].join(", ")}`), { statusCode: 400 });
  }
  return g;
}

function normalizeEngine(engine = "ltx2-i2v") {
  const e = String(engine || "ltx2-i2v").trim().toLowerCase();
  if (!ALLOWED_ENGINES.has(e)) {
    throw Object.assign(new Error(`Unsupported Colab render engine '${engine}'. Allowed: ${[...ALLOWED_ENGINES].join(", ")}`), { statusCode: 400 });
  }
  return e;
}

function parseSessionsOutput(text = "") {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const sessions = [];
  for (const line of lines) {
    if (/^[─╭╰│┌└├]+$/.test(line) || /^no active/i.test(line) || /^session/i.test(line)) continue;
    // Strip rich box borders if present
    const cleaned = line.replace(/[│┃]/g, " ").trim();
    if (!cleaned || /^[-─]+$/.test(cleaned)) continue;
    const parts = cleaned.split(/\s{2,}/).filter(Boolean);
    if (parts.length >= 1 && !/^name$/i.test(parts[0])) {
      sessions.push({
        name: parts[0],
        raw: cleaned,
      });
    }
  }
  return sessions;
}

function createColabClient(opts = {}) {
  const dataDir = opts.dataDir || path.join(os.homedir(), ".cluster", "data", "video-studio");
  const scriptsDir = opts.scriptsDir || path.resolve(__dirname, "..", "scripts");
  const authHelperPath = opts.authHelperPath || path.join(scriptsDir, "colab-auth-helper.py");
  const workerScriptPath = opts.workerScriptPath || path.join(scriptsDir, "colab-render-worker.py");
  const execFileFn = opts.execFileFn || defaultExecFile;
  const spawnFn = opts.spawnFn || defaultSpawn;

  const getColabBin = () => (typeof opts.colabBin === "function" ? opts.colabBin() : opts.colabBin || defaultColabBin());
  const getPythonBin = () => (typeof opts.pythonBin === "function" ? opts.pythonBin() : opts.pythonBin || defaultPythonBin());
  const stateFilePath = () => path.join(dataDir, ".colab-auth-state.json");

  async function runAuthHelper(subArgs = [], timeoutMs = 20000) {
    const pyBin = getPythonBin();
    if (!fs.existsSync(authHelperPath)) {
      throw new Error(`Colab auth helper not found at ${authHelperPath}`);
    }
    const args = [authHelperPath, "--state-file", stateFilePath(), ...subArgs];
    let res;
    try {
      res = await execFileFn(pyBin, args, { timeoutMs });
    } catch (err) {
      const rawOut = String(err.stdout || "").trim();
      if (rawOut.startsWith("{")) {
        try {
          const parsed = JSON.parse(rawOut);
          if (parsed && parsed.error) throw new Error(parsed.error);
        } catch (parseErr) {
          if (parseErr !== err && parseErr.message && !parseErr.message.startsWith("Unexpected")) throw parseErr;
        }
      }
      throw err;
    }
    const text = String(res.stdout || "").trim();
    const lastLine = text.split(/\r?\n/).filter(Boolean).pop() || "{}";
    const parsed = JSON.parse(lastLine);
    if (parsed && parsed.ok === false) {
      throw new Error(parsed.error || "Colab auth helper failed");
    }
    return parsed;
  }

  async function runColab(args = [], { timeoutMs = 120000, stdinText = null, env = null } = {}) {
    const bin = getColabBin();
    if (stdinText === null) {
      return await execFileFn(bin, args, { timeoutMs, ...(env ? { env } : {}) });
    }
    return await new Promise((resolve, reject) => {
      const child = spawnFn(bin, args, { stdio: ["pipe", "pipe", "pipe"], env: env || process.env });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill("SIGKILL");
        } catch {}
        reject(new Error(`colab ${args[0] || ""} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      if (child.stdout) child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
      if (child.stderr) child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
      child.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (timedOut) return;
        if (code !== 0) {
          return reject(new Error(`colab ${args[0] || ""} exited ${code}: ${(stderr || stdout).trim()}`));
        }
        resolve({ stdout, stderr });
      });
      if (child.stdin) {
        child.stdin.write(stdinText);
        child.stdin.end();
      }
    });
  }

  async function getStatus() {
    const bin = getColabBin();
    const binExists = bin === "colab" ? true : fs.existsSync(bin);
    let version = "";
    let installed = false;
    let error = null;

    if (binExists) {
      try {
        const verRes = await execFileFn(bin, ["version"], { timeoutMs: 8000 });
        version = String(verRes.stdout || verRes.stderr || "").trim().replace(/^Version:\s*/i, "");
        installed = true;
      } catch (err) {
        installed = false;
        error = err.message;
      }
    }

    let authInfo = {
      authenticated: false,
      expired: false,
      keyringBackend: null,
      tokenSource: null,
      error: null,
    };
    if (installed) {
      try {
        authInfo = await runAuthHelper(["status"], 12000);
      } catch (err) {
        authInfo.error = err.message;
      }
    }

    let usageText = "";
    let sessionsText = "";
    let activeSessions = [];
    if (installed && authInfo.authenticated) {
      const [usageRes, sessRes] = await Promise.all([
        runColab(["usage"], { timeoutMs: 12000 }).catch((e) => ({ stdout: "", stderr: e.message })),
        runColab(["sessions"], { timeoutMs: 12000 }).catch((e) => ({ stdout: "", stderr: e.message })),
      ]);
      usageText = String(usageRes.stdout || usageRes.stderr || "").trim();
      sessionsText = String(sessRes.stdout || sessRes.stderr || "").trim();
      activeSessions = parseSessionsOutput(sessionsText);
    }

    return {
      ok: true,
      installed,
      version,
      binPath: bin,
      authenticated: Boolean(authInfo.authenticated),
      expired: Boolean(authInfo.expired),
      keyringBackend: authInfo.keyringBackend || null,
      tokenSource: authInfo.tokenSource || null,
      usageText,
      sessionsText,
      activeSessions,
      error: error || authInfo.error || null,
    };
  }

  async function startAuth() {
    return await runAuthHelper(["start-auth"], 15000);
  }

  async function completeAuth(codeOrUrl) {
    const code = String(codeOrUrl || "").trim();
    if (!code) {
      throw Object.assign(new Error("Authorization code or callback URL is required"), { statusCode: 400 });
    }
    return await runAuthHelper(["finish-auth", "--code", code], 25000);
  }

  async function logout() {
    return await runAuthHelper(["logout"], 15000);
  }

  async function stopSession(sessionName = DEFAULT_SESSION_NAME, { all = false } = {}) {
    if (all) {
      return await runColab(["stop", "--all"], { timeoutMs: 30000 });
    }
    return await runColab(["stop", "-s", String(sessionName || DEFAULT_SESSION_NAME)], { timeoutMs: 30000 });
  }

  async function runWorkerWithProgress(sessionName, onProgress, timeoutMs = 1800000) {
    const bin = getColabBin();
    const args = ["exec", "-s", sessionName, "--timeout", "0"];
    const runnerCode = [
      "import subprocess, sys",
      'proc = subprocess.Popen([sys.executable, "-u", "/content/pc_render/worker.py"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)',
      "for line in proc.stdout:",
      "    print(line, end='', flush=True)",
      "rc = proc.wait()",
      "if rc != 0:",
      '    raise SystemExit(rc)',
      "",
    ].join("\n");
    return await new Promise((resolve, reject) => {
      const child = spawnFn(bin, args, { stdio: ["pipe", "pipe", "pipe"], env: process.env });
      let stdout = "";
      let stderr = "";
      let lineBuf = "";
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill("SIGKILL");
        } catch {}
        reject(new Error(`Colab worker execution timed out after ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);

      const processChunk = (chunk) => {
        const str = chunk.toString("utf8");
        stdout += str;
        lineBuf += str;
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() || "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith("PC_PROGRESS ")) {
            try {
              const payload = JSON.parse(trimmed.slice("PC_PROGRESS ".length));
              if (typeof onProgress === "function") onProgress(payload);
            } catch {}
          }
        }
      };

      if (child.stdout) child.stdout.on("data", processChunk);
      if (child.stderr) child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
      child.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (timedOut) return;
        if (lineBuf.trim().startsWith("PC_PROGRESS ")) {
          try {
            const payload = JSON.parse(lineBuf.trim().slice("PC_PROGRESS ".length));
            if (typeof onProgress === "function") onProgress(payload);
          } catch {}
        }
        if (code !== 0) {
          return reject(new Error(`Colab render worker failed (exit ${code}): ${(stderr || stdout).slice(-800).trim()}`));
        }
        resolve({ stdout, stderr });
      });
      if (child.stdin) {
        child.stdin.write(runnerCode);
        child.stdin.end();
      }
    });
  }

  async function renderBatch({
    assetsDir,
    clips = [],
    gpu = "G4",
    engine = "ltx2-i2v",
    sessionName = DEFAULT_SESSION_NAME,
    keepSession = false,
    highMem = false,
    noFallback = false,
    force = false,
    aspectRatio = "",
    onProgress = null,
  } = {}) {
    if (!assetsDir) throw Object.assign(new Error("assetsDir is required"), { statusCode: 400 });
    fs.mkdirSync(assetsDir, { recursive: true });
    const targetGpu = normalizeGpu(gpu);
    const targetEngine = normalizeEngine(engine);
    const cleanSession = String(sessionName || DEFAULT_SESSION_NAME).replace(/[^a-zA-Z0-9_-]/g, "-") || DEFAULT_SESSION_NAME;
    const isPortrait = String(aspectRatio || "").trim() === "9:16";
    const defaultW = isPortrait ? 720 : 1280;
    const defaultH = isPortrait ? 1280 : 720;

    const pending = [];
    const cached = [];
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i] || {};
      const clipId = String(c.id || `clip-${i + 1}`);
      const outputFile = path.basename(String(c.outputFile || c.src || `${clipId}.mp4`));
      const outPath = path.join(assetsDir, outputFile);
      if (!force && fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) {
        cached.push({ id: clipId, outputFile, path: outPath, cached: true });
        continue;
      }
      const needsImage = targetEngine.endsWith("-i2v");
      let imageFile = c.keyframe || c.imageFile || c.image || "";
      if (imageFile) {
        imageFile = path.basename(String(imageFile));
        const localImg = path.join(assetsDir, imageFile);
        if (!fs.existsSync(localImg)) {
          throw Object.assign(new Error(`Keyframe image '${imageFile}' for clip '${clipId}' not found in ${assetsDir}`), { statusCode: 400 });
        }
      } else if (needsImage) {
        throw Object.assign(new Error(`Clip '${clipId}' requires a keyframe image for engine '${targetEngine}'`), { statusCode: 400 });
      }
      pending.push({
        id: clipId,
        imageFile: imageFile || null,
        prompt: String(c.prompt || "Smooth natural cinematic motion, coherent lighting, crisp detail").trim(),
        negativePrompt: c.negativePrompt ? String(c.negativePrompt).trim() : undefined,
        durationSec: Math.max(2.0, Math.min(10.0, Number(c.durationSec) || 5.0)),
        width: Number(c.width) || defaultW,
        height: Number(c.height) || defaultH,
        fps: Number(c.fps) || 30,
        seed: Number.isFinite(Number(c.seed)) ? Math.floor(Number(c.seed)) : 42 + i * 17,
        ...(Number.isFinite(Number(c.steps)) ? { steps: Math.floor(Number(c.steps)) } : {}),
        ...(Number.isFinite(Number(c.guidanceScale)) ? { guidanceScale: Number(c.guidanceScale) } : {}),
        outputFile,
      });
    }

    if (!pending.length) {
      return {
        ok: true,
        skipped: true,
        gpu: targetGpu,
        engine: targetEngine,
        sessionName: cleanSession,
        stopped: false,
        renderedCount: 0,
        cachedCount: cached.length,
        clips: cached,
      };
    }

    const emit = (ev) => {
      if (typeof onProgress === "function") {
        try {
          onProgress(ev);
        } catch {}
      }
    };

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pc-colab-batch-"));
    const manifestPath = path.join(tmpDir, "manifest.json");
    const resultsLocalPath = path.join(tmpDir, "results.json");

    let allocatedGpu = targetGpu;
    let sessionProvisioned = false;
    try {
      const isNextGenEngine = targetEngine === "ltx2-i2v" || targetEngine === "ltx2-t2v" || targetEngine === "wan22-i2v";
      const fallbackOrder = isNextGenEngine ? ["H100", "A100", "G4", "L4"] : ["A100", "H100", "G4", "L4", "T4"];
      const gpuCandidates = noFallback
        ? [targetGpu]
        : [targetGpu, ...fallbackOrder.filter((g) => g !== targetGpu)];

      const attemptErrors = [];
      for (let gi = 0; gi < gpuCandidates.length; gi++) {
        const candGpu = gpuCandidates[gi];
        emit({ stage: "provisioning", gpu: candGpu, engine: targetEngine, sessionName: cleanSession, clipTotal: pending.length });
        const newArgs = ["new", "-s", cleanSession, "--gpu", candGpu];
        if (highMem && candGpu !== "L4" && candGpu !== "T4") newArgs.push("--high-mem");
        try {
          await runColab(newArgs, {
            timeoutMs: 145000,
            env: {
              ...process.env,
              COLAB_CLI_ASSIGN_RETRIES: "1",
              COLAB_CLI_RETRY_BACKOFF: "4",
              COLAB_CLI_REQUEST_TIMEOUT: "90",
            },
          });
          allocatedGpu = candGpu;
          sessionProvisioned = true;
          break;
        } catch (err) {
          const msg = err && err.message ? err.message : String(err);
          attemptErrors.push(`${candGpu}: ${msg}`);
          if (gi < gpuCandidates.length - 1) {
            emit({
              stage: "gpu_fallback",
              fromGpu: candGpu,
              toGpu: gpuCandidates[gi + 1],
              reason: msg,
            });
          }
        }
      }
      if (!sessionProvisioned) {
        const joined = attemptErrors.join(" | ");
        const has503 = /503|Service Unavailable/i.test(joined);
        const detail = has503
          ? `Google Colab's GPU pool returned HTTP 503 (Service Unavailable) across all tried GPUs (${gpuCandidates.join(", ")}). Retry in a few minutes, open https://colab.research.google.com/ in a browser to check account/ToS status, or use the Veo 3.1 / Google Flow panel. (${joined})`
          : `Failed to provision Colab GPU (${joined})`;
        emit({ stage: "error", error: detail, gpusTried: gpuCandidates });
        throw new Error(detail);
      }

      fs.writeFileSync(
        manifestPath,
        JSON.stringify({ engine: targetEngine, gpu: allocatedGpu, clips: pending }, null, 2),
        "utf8"
      );

      // Fresh Colab GPU runtimes (especially remote regions) can take 20-45s for the Jupyter kernel
      // to finish cold-booting while jupyter_kernel_client enforces a 10s HTTP read timeout.
      let kernelReadyErr = null;
      for (let attempt = 1; attempt <= 6; attempt++) {
        try {
          await runColab(["exec", "-s", cleanSession, "--timeout", "30"], {
            timeoutMs: 60000,
            stdinText: 'import os; os.makedirs("/content/pc_render/in", exist_ok=True); os.makedirs("/content/pc_render/out", exist_ok=True); print("PC_KERNEL_READY")\n',
          });
          kernelReadyErr = null;
          break;
        } catch (err) {
          kernelReadyErr = err;
          if (attempt < 6) {
            emit({ stage: "warming_kernel", attempt, maxAttempts: 6, sessionName: cleanSession });
            await new Promise((r) => setTimeout(r, 5000));
          }
        }
      }
      if (kernelReadyErr) throw kernelReadyErr;

      const pkgsList = isNextGenEngine
        ? ["av", "diffusers>=0.38.0", "transformers>=4.52.0", "accelerate", "sentencepiece", "protobuf", "einops", "scipy", "imageio", "imageio-ffmpeg"]
        : ["diffusers>=0.33.0,<0.36", "transformers>=4.49.0,<5", "huggingface-hub>=0.34.0,<1.0", "accelerate", "sentencepiece", "protobuf", "ftfy", "einops", "imageio", "imageio-ffmpeg"];

      emit({ stage: "installing_deps", gpu: targetGpu, engine: targetEngine, sessionName: cleanSession, clipTotal: pending.length });
      await runColab(["exec", "-s", cleanSession, "--timeout", "0"], {
        timeoutMs: 600000,
        stdinText: [
          "import subprocess, sys",
          `pkgs = ${JSON.stringify(pkgsList)}`,
          "try:",
          '    subprocess.check_call(["uv", "pip", "install", "--python", sys.executable, "-q", *pkgs])',
          "except Exception:",
          '    subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", *pkgs])',
          'print("PC_DEPS_READY")',
          "",
        ].join("\n"),
      });

      emit({ stage: "uploading", gpu: targetGpu, engine: targetEngine, sessionName: cleanSession, clipTotal: pending.length });
      await runColab(["upload", "-s", cleanSession, manifestPath, "/content/pc_render/manifest.json"], { timeoutMs: 120000 });
      await runColab(["upload", "-s", cleanSession, workerScriptPath, "/content/pc_render/worker.py"], { timeoutMs: 120000 });

      const uploadedImages = new Set();
      for (const c of pending) {
        if (c.imageFile && !uploadedImages.has(c.imageFile)) {
          const localImg = path.join(assetsDir, c.imageFile);
          await runColab(["upload", "-s", cleanSession, localImg, `/content/pc_render/in/${c.imageFile}`], { timeoutMs: 120000 });
          uploadedImages.add(c.imageFile);
        }
      }

      let workerErr = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        let sawProgress = false;
        try {
          await runWorkerWithProgress(
            cleanSession,
            (ev) => {
              sawProgress = true;
              emit(ev);
            },
            1800000
          );
          workerErr = null;
          break;
        } catch (err) {
          workerErr = err;
          const isTransientAttachTimeout =
            !sawProgress && /(ReadTimeout|ConnectTimeout|Read timed out)/i.test(String(err && err.message));
          if (isTransientAttachTimeout && attempt < 3) {
            emit({ stage: "retrying_worker_attach", attempt, maxAttempts: 3, sessionName: cleanSession });
            await new Promise((r) => setTimeout(r, 5000));
            continue;
          }
          throw err;
        }
      }
      if (workerErr) throw workerErr;

      emit({ stage: "downloading", gpu: targetGpu, engine: targetEngine, sessionName: cleanSession, clipTotal: pending.length });
      const rendered = [];
      for (const c of pending) {
        const localOut = path.join(assetsDir, c.outputFile);
        await runColab(["download", "-s", cleanSession, `/content/pc_render/out/${c.outputFile}`, localOut], { timeoutMs: 180000 });
        if (!fs.existsSync(localOut) || fs.statSync(localOut).size === 0) {
          throw new Error(`Downloaded Colab clip '${c.outputFile}' is empty or missing`);
        }
        rendered.push({
          id: c.id,
          outputFile: c.outputFile,
          path: localOut,
          bytes: fs.statSync(localOut).size,
          cached: false,
        });
      }

      let workerResults = null;
      try {
        await runColab(["download", "-s", cleanSession, "/content/pc_render/results.json", resultsLocalPath], { timeoutMs: 60000 });
        if (fs.existsSync(resultsLocalPath)) {
          workerResults = JSON.parse(fs.readFileSync(resultsLocalPath, "utf8"));
        }
      } catch {}

      return {
        ok: true,
        skipped: false,
        gpu: allocatedGpu,
        requestedGpu: targetGpu,
        engine: targetEngine,
        sessionName: cleanSession,
        stopped: !keepSession,
        renderedCount: rendered.length,
        cachedCount: cached.length,
        clips: [...cached, ...rendered],
        workerResults,
      };
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
      if (sessionProvisioned && !keepSession) {
        emit({ stage: "stopping_vm", sessionName: cleanSession });
        await stopSession(cleanSession).catch(() => {});
      }
    }
  }

  return {
    ALLOWED_GPUS: [...ALLOWED_GPUS],
    ALLOWED_ENGINES: [...ALLOWED_ENGINES],
    DEFAULT_SESSION_NAME,
    getStatus,
    startAuth,
    completeAuth,
    logout,
    stopSession,
    renderBatch,
  };
}

module.exports = {
  ALLOWED_GPUS,
  ALLOWED_ENGINES,
  DEFAULT_SESSION_NAME,
  normalizeGpu,
  normalizeEngine,
  parseSessionsOutput,
  createColabClient,
};
