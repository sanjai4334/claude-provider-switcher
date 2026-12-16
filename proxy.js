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

async function discover(custom) {
  for (const file of candidates(custom)) {
    if (!path.isAbsolute(file)) continue;
    try {
      const { stdout } = await promisify(execFile)(file, ["--version"], {
        cwd: os.homedir(),
        windowsHide: true,
        timeout: 5000,
      });
      if (/^uv \d/.test(stdout)) return file;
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

async function healthy(url, token, selected = model) {
  try {
    const response = await fetch(url + "/v1/models", {
      headers: { Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(1500),
      redirect: "error",
    });
    return (
      response.ok && (await response.json()).data.some((m) => m.id === selected)
    );
  } catch {
    return false;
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
) {
  if (!/^[a-z]{2}(-[a-z]+)+-\d+$/.test(region)) throw Error("region");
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
  const child = spawn(
    uv,
    [
      "tool",
      "run",
      "--from",
      "litellm[proxy]==" + version,
      "litellm",
      "--config",
      config,
      "--host",
      host,
      "--port",
      String(port),
    ],
    {
      cwd: dir,
      detached: !windows,
      windowsHide: true,
      stdio: "ignore",
      env: {
        ...process.env,
        AWS_BEARER_TOKEN_BEDROCK: key,
        ERGO_MASTER_KEY: token,
      },
    },
  );
  onStart(child);
  let ended = false;
  child.once("error", () => {
    ended = true;
  });
  child.once("exit", () => {
    ended = true;
    onExit(child);
  });
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline && !ended) {
    if ((await healthy(url, token, selected)) && !ended)
      return { child, url, token };
    await wait(500);
  }
  stop(child);
  throw Error("startup");
}
module.exports = { start, stop, healthy, discover, candidates, model, version };
