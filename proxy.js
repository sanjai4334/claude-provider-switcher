const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");
const fs = require("node:fs/promises");
const os = require("node:os");
const net = require("node:net");
const { randomBytes } = require("node:crypto");
const { setTimeout: wait } = require("node:timers/promises");

const model = "global.amazon.ergo-1.0";
const version = "1.113.5";
const host = "127.0.0.1";
const windows = process.platform === "win32";

function candidates(
  custom,
  platform = process.platform,
  home = os.homedir(),
  paths = process.env.PATH || "",
) {
  const win = platform === "win32";
  const p = win ? path.win32 : path.posix;
  const dirs = paths.split(p.delimiter).filter((d) => p.isAbsolute(d));
  dirs.push(p.join(home, ".local", "bin"), p.join(home, ".cargo", "bin"));
  if (!win) dirs.push("/usr/local/bin", "/usr/bin");
  if (platform === "darwin") dirs.push("/opt/homebrew/bin");
  return custom ? [custom] : dirs.map((d) => p.join(d, win ? "uv.exe" : "uv"));
}

async function discover(custom, details) {
  for (const file of candidates(custom)) {
    if (!path.isAbsolute(file)) continue;
    try {
      const { stdout } = await promisify(execFile)(file, ["--version"], {
        cwd: os.homedir(),
        windowsHide: true,
        timeout: 5000,
      });
      const match = stdout.match(/^uv ([0-9.]+)/);
      if (match) {
        details?.(match[1]);
        return file;
      }
    } catch {
      /* Try the next installation. */
    }
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, host, () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function stop(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode) return;
  if (windows) {
    execFile(
      path.join(process.env.SystemRoot, "System32", "taskkill.exe"),
      ["/PID", String(child.pid), "/T", "/F"],
      { windowsHide: true },
      () => {},
    );
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      /* Already stopped. */
    }
  }
}

class StartupError extends Error {}
// Only emit fixed descriptions. Raw subprocess output can contain credentials,
// request bodies, local paths or terminal escape sequences.
function classify(text) {
  const cases = [
    [
      /Unicode(?:Encode|Decode)Error/i,
      "Python encountered a Unicode encoding error.",
    ],
    [
      /address already in use|EADDRINUSE|WinError 10048/i,
      "The local proxy port is already in use.",
    ],
    [
      /certificate verify failed|invalid peer certificate|unknownissuer/i,
      "TLS certificate validation failed while downloading dependencies.",
    ],
    [
      /no solution found|failed to resolve/i,
      "uv could not resolve compatible dependencies.",
    ],
    [
      /failed to download|dns error|failed to fetch/i,
      "Dependency download failed. Check network and package index access.",
    ],
    [
      /no interpreter|no python installation/i,
      "uv could not locate a compatible Python interpreter.",
    ],
    [
      /ImportError|ModuleNotFoundError/i,
      "A Python dependency could not be imported.",
    ],
    [
      /permission denied|access is denied|WinError 5/i,
      "Access denied. Check executable and cache permissions.",
    ],
  ];
  return cases.find(([pattern]) => pattern.test(text))?.[1];
}

async function probe(url, token, selected, timeout = 3000) {
  try {
    const response = await fetch(url + "/v1/models", {
      headers: { Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(timeout),
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      return "Local model list returned HTTP " + response.status;
    }
    const list = (await response.json()).data;
    if (!Array.isArray(list)) return "Invalid local model list";
    return list.some((m) => m.id === selected)
      ? "Ready"
      : "Selected model missing from local model list";
  } catch (e) {
    return e.name === "TimeoutError"
      ? "Local health check timed out"
      : e instanceof SyntaxError
        ? "Invalid JSON from local proxy"
        : "Waiting for local HTTP server";
  }
}
async function healthy(url, token, selected = model) {
  return (await probe(url, token, selected)) === "Ready";
}

const preparationCode =
  'import platform,importlib.metadata as m; print("runtime",platform.python_version(),m.version("litellm"),m.version("fastapi"))';
function launch(uv, dir, args, env, onStart) {
  const child = spawn(uv, args, {
    cwd: dir,
    detached: !windows,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env,
  });
  let failure,
    versions,
    closed = false;
  for (const stream of [child.stdout, child.stderr]) {
    let tail = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      if (closed) return;
      const text = tail + chunk;
      failure ||= classify(text);
      const match = text.match(
        /(?:^|\n)runtime ([\d.]+) ([\d.]+) ([\d.]+)\r?\n/,
      );
      if (match)
        versions =
          "Python " +
          match[1] +
          " · LiteLLM " +
          match[2] +
          " · FastAPI " +
          match[3];
      tail = text.slice(-256);
    });
  }
  const done = new Promise((resolve) => {
    child.once("error", (e) => {
      failure =
        e.code === "ENOENT"
          ? "uv executable not found."
          : "Unable to start uv. Check executable permissions.";
      resolve(failure);
    });
    child.once("close", (code) => {
      const message =
        (failure || "Process stopped.") +
        " Exit code " +
        (code ?? "unavailable") +
        ".";
      resolve(message);
    });
  });
  onStart(child);
  return {
    child,
    done,
    get versions() {
      return versions;
    },
    silence() {
      closed = true;
    },
  };
}

async function prepare(uv, dir, args, env, onStart, options) {
  const { signal, log, report, prepareMs } = options;
  report("Preparing LiteLLM dependencies");
  signal?.throwIfAborted();
  const job = launch(
    uv,
    dir,
    [...args, "python", "-c", preparationCode],
    env,
    onStart,
  );
  let timer;
  let abort;
  const interrupted = new Promise((_, reject) => {
    abort = () => reject(new StartupError("Startup cancelled."));
  });
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const result = await Promise.race([
      job.done,
      interrupted,
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new StartupError(
                "Dependency preparation timed out. Check uv, network access and PyPI.",
              ),
            ),
          prepareMs,
        );
      }),
    ]);
    signal?.throwIfAborted();
    if (job.child.exitCode !== 0 || !job.versions)
      throw new StartupError("Dependency preparation failed. " + result);
    log(job.versions);
    options.runtime?.(job.versions);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    stop(job.child);
  }
}
async function start(
  uv,
  dir,
  key,
  region,
  previous,
  onExit,
  onStart = () => {},
  selected = model,
  options = {},
) {
  if (!/^[a-z]{2}(-[a-z]+)+-\d+$/.test(region))
    throw new StartupError("Invalid Bedrock region.");
  const port = previous?.port || (await freePort());
  const token = previous?.token || "sk-" + randomBytes(32).toString("hex");
  const url = "http://" + host + ":" + port;
  await fs.mkdir(dir, { recursive: true });
  const config = path.join(dir, "bedrock-" + port + ".yaml");
  await fs.writeFile(
    config,
    JSON.stringify({
      model_list: [
        {
          model_name: selected,
          litellm_params: {
            model: "openai/" + selected,
            api_base:
              "https://bedrock-runtime." + region + ".amazonaws.com/openai/v1",
            api_key: "os.environ/AWS_BEARER_TOKEN_BEDROCK",
            ...(selected === model
              ? { extra_body: { reasoning: { effort: "medium" } } }
              : {}),
          },
        },
      ],
      litellm_settings: { drop_params: true },
      general_settings: { master_key: "os.environ/ERGO_MASTER_KEY" },
    }),
  );
  const opts = {
    prepareMs: 900000,
    startMs: 90000,
    log: () => {},
    report: () => {},
    ...options,
  };
  const { signal, report, startMs } = opts;
  const env = { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" };
  delete env.AWS_BEARER_TOKEN_BEDROCK;
  delete env.ERGO_MASTER_KEY;
  const args = ["tool", "run", "--from", "litellm[proxy]==" + version];
  await prepare(uv, dir, args, env, onStart, opts);
  signal?.throwIfAborted();
  report("Starting local LiteLLM server");
  const job = launch(
    uv,
    dir,
    [
      ...args,
      "--offline",
      "litellm",
      "--config",
      config,
      "--host",
      host,
      "--port",
      String(port),
    ],
    { ...env, AWS_BEARER_TOKEN_BEDROCK: key, ERGO_MASTER_KEY: token },
    onStart,
  );
  const { child } = job;
  let last,
    ended,
    ready = false;
  job.done.then((message) => {
    ended = message;
    if (ready) onExit(child, message);
  });
  const deadline = Date.now() + startMs;
  const abort = () => stop(child);
  signal?.addEventListener("abort", abort, { once: true });
  try {
    while (Date.now() < deadline) {
      signal?.throwIfAborted();
      if (ended) throw new StartupError("LiteLLM startup failed. " + ended);
      const state = await probe(
        url,
        token,
        selected,
        Math.max(1, Math.min(3000, deadline - Date.now())),
      );
      signal?.throwIfAborted();
      if (ended || child.exitCode !== null)
        throw new StartupError(
          "LiteLLM startup failed. " + (ended || (await job.done)),
        );
      if (state === "Ready") {
        report("Local proxy ready · model registered");
        job.silence();
        ready = true;
        return { child, url, token };
      }
      if (state !== last) {
        last = state;
        report(state);
      }
      if (/HTTP (401|403)/.test(state))
        throw new StartupError(state + ". Check local proxy authentication.");
      await wait(Math.min(500, Math.max(0, deadline - Date.now())), undefined, {
        signal,
      });
    }
    throw new StartupError(
      "LiteLLM startup timed out. " + (last || "No local response") + ".",
    );
  } finally {
    signal?.removeEventListener("abort", abort);
    if (!ready) stop(child);
  }
}
module.exports = {
  start,
  stop,
  healthy,
  probe,
  discover,
  candidates,
  model,
  version,
  StartupError,
  classify,
};
