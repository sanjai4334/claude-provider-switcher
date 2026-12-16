const vscode = require("vscode");

const proxy = require("./proxy");
let context, running, starting;
const settings = () =>
  vscode.workspace.getConfiguration("claudeProviderSwitcher");
const globalTarget = vscode.ConfigurationTarget.Global;
const secretName = "bedrock.apiKey";
const warn = (message) => vscode.window.showWarningMessage(message);
const legacy = () => (settings().get(secretName) || "").trim();

// Restart Extensions can load new code while the window still has the
// previous settings registry. inspect() can return an object even then.
// These settings all declare a non-null default in package.json.
const modelSettings = ["proxy.models", "modelNames", "bedrock.modelRegions"];
function missingSettings(keys) {
  const config = settings();
  return keys.filter((key) => config.inspect(key)?.defaultValue == null);
}

function requestSettingsReload(keys) {
  log(
    "Window reload required. Unregistered switcher settings: " +
      keys.join(", "),
  );
  return promptReload(
    "Reload this window to finish updating Claude AWS Provider Switcher. The editor hasn't loaded the new model settings yet.",
  );
}

function settingsReady(keys) {
  const missing = missingSettings(keys);
  if (!missing.length) return true;
  void requestSettingsReload(missing);
  return false;
}

async function saveKey(key) {
  await context.secrets.store(secretName, key);
  if ((await context.secrets.get(secretName)) !== key) throw Error("storage");
}

async function migrate() {
  const old = legacy();
  if (!old) return;
  try {
    const saved = await context.secrets.get(secretName);
    if (saved && saved !== old) {
      warn(
        "Two different Bedrock keys exist. Using the stored secret. Configure AWS Bedrock to resolve this.",
      );
      return;
    }
    await saveKey(old);
    if (legacy() === old)
      await settings().update(secretName, undefined, globalTarget);
  } catch {
    warn(
      "Could not complete secure migration. Your existing Bedrock settings are unchanged.",
    );
  }
}

async function readKey() {
  let key;
  try {
    key = await context.secrets.get(secretName);
  } catch {
    if (!legacy()) throw Error("storage");
  }
  if (key || legacy()) return key || legacy();
  if (getActiveState().provider === "bedrock") {
    const existing = getClaudeEnvVars().find(
      (e) => e.name === "AWS_BEARER_TOKEN_BEDROCK",
    )?.value;
    if (existing) await saveKey(existing);
    return existing;
  }
}

async function requireKey() {
  const saved = await readKey();
  if (saved) return saved;
  const input = await vscode.window.showInputBox({
    title: "AWS Bedrock API key",
    password: true,
    ignoreFocusOut: true,
  });
  if (!input?.trim()) return;
  await saveKey(input.trim());
  return input.trim();
}

const aliases = [
  "ANTHROPIC_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "CLAUDE_CODE_SUBAGENT_MODEL",
];
const marker = "CLAUDE_SWITCHER_ERGO";
function preservedEnv() {
  const managed = getActiveState().provider === "proxy";
  return getClaudeEnvVars().filter(
    ({ name }) =>
      !BEDROCK_ENV_KEYS.has(name) &&
      !(
        managed &&
        [
          marker,
          ...aliases,
          "ANTHROPIC_BASE_URL",
          "ANTHROPIC_AUTH_TOKEN",
          "CLAUDE_CODE_MAX_CONTEXT_TOKENS",
        ].includes(name)
      ),
  );
}

function shutdown() {
  proxy.stop(starting);
  starting = undefined;
  const old = running;
  running = undefined;
  proxy.stop(old?.child);
}

async function locateUv() {
  const uv = await proxy.discover(
    settings().get("proxy.uvPath") || settings().get("ergo.uvPath"),
  );
  if (uv) return uv;
  return setupUv();
}

async function setupUv() {
  if (!settingsReady(["proxy.uvPath"])) return;
  const win = process.platform === "win32";
  const platform = win
    ? "Windows"
    : process.platform === "darwin"
      ? "macOS"
      : "Linux";
  const picked = await vscode.window.showQuickPick(
    [
      {
        label: "Install uv for " + platform,
        description: "Official Astral installer",
        action: "install",
      },
      { label: "Select existing uv executable", action: "select" },
      { label: "Open installation guide", action: "guide" },
    ],
    {
      title: "Set up uv for LiteLLM",
      placeHolder: "Choose how to set up uv on " + platform,
      ignoreFocusOut: true,
    },
  );
  const choice = picked?.action;
  if (choice === "install") {
    const command = win
      ? 'powershell.exe -NoProfile -ExecutionPolicy ByPass -Command "irm https://astral.sh/uv/install.ps1 | iex"'
      : "curl -LsSf https://astral.sh/uv/install.sh | sh";
    const ok = await vscode.window.showWarningMessage(
      "Download and execute Astral’s installer as your user? It may update your shell profile. Select the model again after installation.",
      { modal: true, detail: command },
      "Install",
    );
    if (ok === "Install") {
      const terminal = vscode.window.createTerminal({
        name: "Install uv",
        cwd: require("node:os").homedir(),
        shellPath: win
          ? require("node:path").join(
              process.env.SystemRoot,
              "System32",
              "cmd.exe",
            )
          : "/bin/sh",
      });
      terminal.show();
      terminal.sendText(command);
    }
    return;
  }
  if (choice === "guide")
    await vscode.env.openExternal(
      vscode.Uri.parse(
        "https://docs.astral.sh/uv/getting-started/installation/",
      ),
    );
  if (choice !== "select") return;
  const files = await vscode.window.showOpenDialog({
    canSelectMany: false,
    canSelectFolders: false,
    openLabel: "Select uv",
  });
  if (!files?.length) return;
  const file = await proxy.discover(files[0].fsPath);
  if (!file)
    return void warn("The selected executable did not report a uv version.");
  await settings().update("proxy.uvPath", file, globalTarget);
  return file;
}

function proxyModels() {
  return [...new Set(settings().get("proxy.models") || [])].filter(Boolean);
}

async function switchProxy(selected, resume = false, force = false) {
  const env = Object.fromEntries(
    getClaudeEnvVars().map((e) => [e.name, e.value]),
  );
  const active = getActiveState().provider === "proxy";
  if (
    !force &&
    active &&
    env.ANTHROPIC_MODEL === selected &&
    (await proxy.healthy(
      env.ANTHROPIC_BASE_URL,
      env.ANTHROPIC_AUTH_TOKEN,
      selected,
    ))
  ) {
    proxyState = "Running";
    updateStatusBar(bar);
    return;
  }
  if (
    !active &&
    [
      "ANTHROPIC_BASE_URL",
      "ANTHROPIC_AUTH_TOKEN",
      "ANTHROPIC_API_KEY",
      ...aliases.slice(1),
      "CLAUDE_CODE_MAX_CONTEXT_TOKENS",
    ].some((k) => k in env)
  )
    return void warn(
      "Custom Claude endpoint, credentials or model overrides detected. Remove those overrides before enabling LiteLLM.",
    );
  log("Checking uv availability on " + process.platform + " " + process.arch);
  const uv = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Window,
      title: "Checking uv availability…",
    },
    () => locateUv(),
  );
  if (!uv) {
    log("No uv executable selected");
    return;
  }
  log("uv available · LiteLLM " + proxy.version + " · Python UTF-8 enabled");
  const key = await requireKey();
  if (!key) return;
  if (context.globalState.get("approvedLiteLLM") !== proxy.version) {
    const choice = await vscode.window.showInformationMessage(
      "Run LiteLLM " +
        proxy.version +
        " using uv? This downloads dependencies and gives the local proxy access to your Bedrock key.",
      { modal: true },
      "Run LiteLLM",
    );
    if (!choice) return;
    await context.globalState.update("approvedLiteLLM", proxy.version);
  }
  controller = new AbortController();
  stage = "Preparing LiteLLM";
  lastError = undefined;
  loading = selected;
  updateStatusBar(bar);
  let next;
  const previous = resume
    ? {
        port: Number(new URL(env.ANTHROPIC_BASE_URL).port),
        token: env.ANTHROPIC_AUTH_TOKEN,
      }
    : undefined;
  const { signal } = controller;
  try {
    next = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        cancellable: true,
        title: "Starting " + selected + " via LiteLLM…",
      },
      (progress, cancellation) => {
        cancellation?.onCancellationRequested(() => {
          cancelStartup();
        });
        return proxy.start(
          uv,
          context.globalStorageUri.fsPath,
          key,
          modelRegion(selected),
          previous,
          (child, message) => {
            if (running?.child === child) {
              log("LiteLLM stopped. " + message);
              running = undefined;
              proxyState = "Unavailable";
              updateStatusBar(bar);
              warn("LiteLLM stopped. Select the model again to restart it.");
            }
          },
          (child) => {
            starting = child;
            if (signal.aborted) proxy.stop(child);
          },
          selected,
          {
            signal,
            log,
            runtime: (value) => (runtime = value),
            prepareMs: (settings().get("proxy.prepareTimeout") || 900) * 1000,
            startMs: (settings().get("proxy.startupTimeout") || 90) * 1000,
            report: (message) => {
              stage = message;
              log(message);
              progress?.report({ message });
              updateStatusBar(bar);
            },
          },
        );
      },
    );
    if (signal.aborted) {
      proxy.stop(next?.child);
      return;
    }
  } catch (error) {
    if (signal.aborted) {
      if (active && !running) proxyState = "Unavailable";
      log("Startup cancelled");
      return;
    }
    failedModel = selected;
    if (active && !running) proxyState = "Unavailable";
    throw error;
  } finally {
    starting = undefined;
    controller = undefined;
    stage = undefined;
    loading = undefined;
  }
  if (resume) {
    running = next;
    proxyState = "Running";
    return;
  }
  const values = {
    [marker]: "1",
    ANTHROPIC_BASE_URL: next.url,
    ANTHROPIC_AUTH_TOKEN: next.token,
    ...(selected === proxy.model
      ? { CLAUDE_CODE_MAX_CONTEXT_TOKENS: "1048568" }
      : {}),
  };
  for (const name of aliases) values[name] = selected;
  try {
    await applyProvider(
      [
        ...preservedEnv(),
        ...Object.entries(values).map(([name, value]) => ({ name, value })),
      ],
      true,
    );
  } catch (error) {
    proxy.stop(next.child);
    throw error;
  }
  proxy.stop(running?.child);
  running = next;
  proxyState = "Running";
  loading = undefined;
  updateStatusBar(bar);
  await promptReload(
    "Switched Claude Code to " + formatShortModel(selected) + ".",
  );
  return true;
}

async function applyProvider(entries, disable) {
  const config = vscode.workspace.getConfiguration("claudeCode");
  const old = config.inspect("disableLoginPrompt")?.globalValue;
  await config.update("disableLoginPrompt", disable, globalTarget);
  try {
    await config.update(
      "environmentVariables",
      entries.length ? entries : undefined,
      globalTarget,
    );
  } catch (error) {
    await config.update("disableLoginPrompt", old, globalTarget);
    throw error;
  }
}

let failedModel, output, controller, stage, lastError, runtime;
function log(message) {
  output.appendLine(new Date().toISOString() + "  " + message);
}
function cancelStartup() {
  if (!controller || controller.signal.aborted) return;
  log("Cancellation requested");
  controller.abort();
}
async function startupMenu() {
  const pending = controller;
  const picked = await vscode.window.showQuickPick(
    [
      row("cancel", "close", "Cancel startup and switch provider"),
      row("logs", "output", "View Logs"),
      row("diagnostics", "pulse", "Run Diagnostics"),
    ],
    { title: stage || "Starting LiteLLM" },
  );
  if (picked?.action === "logs") output.show();
  if (picked?.action === "diagnostics") return diagnostics();
  if (picked?.action === "cancel" && controller === pending) {
    reopen = true;
    cancelStartup();
  }
}
async function diagnostics() {
  let uvVersion = "Not found";
  const executable = await proxy.discover(
    settings().get("proxy.uvPath") || settings().get("ergo.uvPath"),
    (v) => (uvVersion = v),
  );
  const { provider, model } = getActiveState();
  let credentials = "Unavailable";
  try {
    credentials =
      (await context.secrets.get(secretName)) ||
      legacy() ||
      getClaudeEnvVars().some(
        (e) => e.name === "AWS_BEARER_TOKEN_BEDROCK" && e.value,
      )
        ? "Configured"
        : "Missing";
  } catch {}
  const state = stage || (await checkProxy());
  const safeId =
    /^[a-zA-Z0-9._:-]{1,150}$/.test(model) && !model.startsWith("arn:")
      ? model
      : "Custom ID omitted";
  const region = modelRegion(model);
  const summary = [
    "Claude AWS Provider Switcher " + context.extension.packageJSON.version,
    process.platform +
      " " +
      process.arch +
      " · " +
      vscode.env.appName +
      " " +
      vscode.version,
    "uv " + uvVersion,
    (runtime ? "Last prepared · " + runtime : null) ||
      "LiteLLM " + proxy.version + " targeted · Python runtime not yet checked",
    "Python UTF-8 enabled for proxy processes",
    "Bedrock key " + credentials,
    "Provider " + provider,
    ...(model
      ? [
          "Model " + safeId,
          "Configured region " +
            (/^[a-z]{2}(-[a-z]+)+-\d+$/.test(region) ? region : "Invalid"),
        ]
      : []),
    "Local proxy " + state,
    ...(lastError ? ["Last error · " + lastError] : []),
  ].join("\n");
  const choice = await vscode.window.showInformationMessage(
    "Provider diagnostics",
    {
      modal: true,
      detail:
        summary +
        (executable
          ? "\n\nLocal uv path (excluded from copy)\n" + executable
          : ""),
    },
    "Copy Diagnostics",
    "View Logs",
  );
  if (choice === "Copy Diagnostics")
    await vscode.env.clipboard.writeText(summary);
  if (choice === "View Logs") output.show();
}

let busy = false,
  reopen = false;
async function run(action) {
  if (busy) {
    if (controller) return startupMenu();
    return;
  }
  busy = true;
  try {
    await action();
  } catch (error) {
    // If registration changed between preflight and update, storeModel
    // has already attempted rollback. Never log the raw IDE exception.
    const unknown = error?.message?.match(
      /claudeProviderSwitcher\.([a-zA-Z.]+) is not a registered configuration/i,
    );
    if (unknown) {
      void requestSettingsReload([unknown[1]]);
      return;
    }
    lastError =
      error instanceof proxy.StartupError
        ? error.message
        : "Provider setup failed. Check IDE secret storage, executable and settings permissions.";
    log("ERROR " + lastError);
    const retry = loading || failedModel;
    failedModel = undefined;
    Promise.resolve(
      vscode.window.showErrorMessage(
        lastError,
        "View Logs",
        ...(retry ? ["Retry"] : []),
      ),
    ).then((choice) => {
      if (choice === "View Logs") output.show();
      if (choice === "Retry")
        return run(() =>
          proxyModels().includes(retry)
            ? switchProxy(retry, false, true)
            : showProviderPicker(),
        );
    });
  } finally {
    loading = undefined;
    stage = undefined;
    controller = undefined;
    busy = false;
    updateStatusBar(bar);
    if (reopen) {
      reopen = false;
      void run(showProviderPicker);
    }
  }
}
const BEDROCK_ENV_KEYS = new Set([
  "CLAUDE_CODE_USE_BEDROCK",
  "AWS_REGION",
  "AWS_BEARER_TOKEN_BEDROCK",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_SMALL_FAST_MODEL",
  "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
  "MAX_THINKING_TOKENS",
]);

/**
 * Reads `claudeCode.environmentVariables` as a normalized array of `{ name, value }`.
 * @returns {Array<{ name: string, value: string }>}
 */
function getClaudeEnvVars() {
  const raw = vscode.workspace
    .getConfiguration("claudeCode")
    .inspect("environmentVariables")?.globalValue;
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter(
    (entry) =>
      entry &&
      typeof entry.name === "string" &&
      typeof entry.value === "string",
  );
}

/**
 * Determines the currently active provider and model from `claudeCode.environmentVariables`.
 * @returns {{ provider: "bedrock" | "subscription" | "proxy", model: string }}
 */
function getActiveState() {
  const envVars = getClaudeEnvVars();
  const map = new Map(envVars.map((e) => [e.name, e.value]));
  if (
    map.get(marker) === "1" &&
    /^http:\/\/127\.0\.0\.1:\d+$/.test(map.get("ANTHROPIC_BASE_URL")) &&
    /^sk-[a-f0-9]{64}$/.test(map.get("ANTHROPIC_AUTH_TOKEN"))
  )
    return {
      provider: "proxy",
      model: map.get("ANTHROPIC_MODEL") || "",
    };
  if (map.get("CLAUDE_CODE_USE_BEDROCK") === "1") {
    return {
      provider: "bedrock",
      model: map.get("ANTHROPIC_MODEL") || "",
    };
  }
  return { provider: "subscription", model: "" };
}

function suggestName(id) {
  if (!id) return "AWS Bedrock";
  const simple = id
    .replace(/^(global|us|eu|apac|jp|au)\./, "")
    .replace(/(?:-\d{8})?-v\d+(?::\d+)?$/, "");
  const claude = simple.match(
    /^(?:anthropic\.)?claude-(sonnet|opus|haiku)-(\d+)(?:-(\d+))?$/i,
  );
  if (claude)
    return (
      "Claude " +
      claude[1][0].toUpperCase() +
      claude[1].slice(1) +
      " " +
      claude[2] +
      (claude[3] ? "." + claude[3] : "")
    );
  const gpt = simple.match(/^openai\.gpt-oss-(\d+)b(?:-\d+:\d+)?$/);
  if (gpt) return "GPT-OSS " + gpt[1] + "B";
  if (simple.startsWith("amazon.ergo-"))
    return "Amazon Ergo " + simple.slice(12);
  return id;
}
function formatShortModel(id) {
  const names = settings().get("modelNames") || {};
  return (Object.hasOwn(names, id) && names[id]) || suggestName(id);
}
let bar,
  loading,
  proxyState = "Checking";
function updateStatusBar(statusBar) {
  const { provider, model } = getActiveState();
  const isProxy = provider === "proxy";
  const name = formatShortModel(model);
  if (loading) {
    statusBar.text = "$(loading~spin) Starting " + formatShortModel(loading);
    statusBar.tooltip = stage + " · Click to cancel, switch or view logs";
  } else if (provider === "subscription") {
    statusBar.text = "$(sparkle) Claude Subscription";
    statusBar.tooltip = "Claude Pro / Max\nClick to switch provider";
  } else {
    const icon = isProxy
      ? proxyState === "Unavailable"
        ? "warning"
        : "zap"
      : "cloud";
    statusBar.text = "$(" + icon + ") " + name;
    const region = isProxy
      ? modelRegion(model)
      : getClaudeEnvVars().find((e) => e.name === "AWS_REGION")?.value ||
        modelRegion(model);
    statusBar.tooltip = [
      name,
      "AWS Bedrock · " + (isProxy ? "LiteLLM" : "Native"),
      "Model ID   " + model,
      "Region   " + region,
      ...(isProxy ? ["Proxy   " + proxyState] : []),
      "Click to switch provider",
    ].join("\n");
  }
  statusBar.show();
}

/**
 * Prompts the user to reload the window so Claude Code picks up the updated environment.
 * @param {string} message
 */
async function promptReload(message) {
  const choice = await vscode.window.showInformationMessage(
    message,
    "Reload Window",
  );
  if (choice === "Reload Window") {
    await vscode.commands.executeCommand("workbench.action.reloadWindow");
  }
}

/**
 * Switches Claude Code back to the user's Claude Subscription.
 */
async function switchToSubscription() {
  await applyProvider(preservedEnv(), false);
  shutdown();
  await promptReload("Switched Claude Code to Claude Subscription.");
}

/**
 * Switches Claude Code to AWS Bedrock with the given model ID.
 * @param {string} modelId
 */
async function switchToBedrock(modelId) {
  const switcherConfig = vscode.workspace.getConfiguration(
    "claudeProviderSwitcher",
  );

  const apiKey = await requireKey();
  if (!apiKey) return;
  let chosenModel = (modelId || "").trim();
  if (!chosenModel) {
    const input = await vscode.window.showInputBox({
      title: "AWS Bedrock Model ID",
      prompt:
        "Enter a Bedrock model ID (e.g. us.anthropic.claude-3-7-sonnet-20250219-v1:0)",
      ignoreFocusOut: true,
    });
    if (!input || !input.trim()) {
      return;
    }
    chosenModel = input.trim();
    const existingModels = switcherConfig.get("bedrock.models") || [];
    if (!existingModels.includes(chosenModel)) {
      await switcherConfig.update(
        "bedrock.models",
        [...existingModels, chosenModel],
        vscode.ConfigurationTarget.Global,
      );
    }
  }

  const maxOutputTokens = String(
    switcherConfig.get("bedrock.maxOutputTokens") || "4096",
  ).trim();
  const maxThinkingTokens = String(
    switcherConfig.get("bedrock.maxThinkingTokens") || "1024",
  ).trim();
  const smallFastModelId = String(
    switcherConfig.get("bedrock.smallFastModelId") || "",
  ).trim();

  const bedrockEnv = [
    { name: "CLAUDE_CODE_USE_BEDROCK", value: "1" },
    { name: "AWS_REGION", value: modelRegion(chosenModel) },
    { name: "AWS_BEARER_TOKEN_BEDROCK", value: apiKey },
    { name: "ANTHROPIC_MODEL", value: chosenModel },
    { name: "CLAUDE_CODE_MAX_OUTPUT_TOKENS", value: maxOutputTokens },
    { name: "MAX_THINKING_TOKENS", value: maxThinkingTokens },
  ];

  if (smallFastModelId) {
    bedrockEnv.push({
      name: "ANTHROPIC_SMALL_FAST_MODEL",
      value: smallFastModelId,
    });
  }

  await applyProvider([...preservedEnv(), ...bedrockEnv], true);
  shutdown();
  await promptReload(
    "Switched Claude Code to " + formatShortModel(chosenModel) + ".",
  );
  return true;
}

/**
 * Interactive wizard to configure AWS Bedrock region, API key, and model IDs.
 */
async function configureBedrock() {
  const switcherConfig = vscode.workspace.getConfiguration(
    "claudeProviderSwitcher",
  );

  const currentRegion = switcherConfig.get("bedrock.region") || "us-east-1";
  const region = await vscode.window.showInputBox({
    title: "Step 1/3: AWS Region",
    prompt: "Enter your AWS Bedrock region",
    value: currentRegion,
    ignoreFocusOut: true,
  });
  if (region === undefined) {
    return;
  }

  const currentKey = await readKey();
  const apiKey = await vscode.window.showInputBox({
    title: "Step 2/3: AWS Bedrock API Key",
    prompt:
      "Enter your Bedrock API key (AWS_BEARER_TOKEN_BEDROCK). Leave as-is to keep existing.",
    placeHolder: currentKey ? "Leave blank to keep saved key" : "Enter API key",
    password: true,
    ignoreFocusOut: true,
  });
  if (apiKey === undefined) {
    return;
  }

  const currentModels = switcherConfig.get("bedrock.models") || [];
  const modelsInput = await vscode.window.showInputBox({
    title: "Step 3/3: AWS Bedrock Model IDs",
    prompt: "Enter one or more Bedrock model IDs separated by commas",
    value: currentModels.join(", "),
    placeHolder: "us.anthropic.claude-3-7-sonnet-20250219-v1:0",
    ignoreFocusOut: true,
  });
  if (modelsInput === undefined) {
    return;
  }

  const parsedModels = modelsInput
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  await switcherConfig.update(
    "bedrock.region",
    region.trim() || "us-east-1",
    vscode.ConfigurationTarget.Global,
  );
  if (apiKey.trim()) {
    await saveKey(apiKey.trim());
    if (legacy())
      await switcherConfig.update(secretName, undefined, globalTarget);
  }
  await switcherConfig.update(
    "bedrock.models",
    parsedModels,
    vscode.ConfigurationTarget.Global,
  );

  if (parsedModels.length > 0) {
    const activateNow = await vscode.window.showInformationMessage(
      `Saved ${parsedModels.length} Bedrock model(s). Switch to AWS Bedrock now?`,
      "Switch Now",
      "Later",
    );
    if (activateNow === "Switch Now") {
      await switchToBedrock(parsedModels[0]);
    }
  } else {
    vscode.window.showInformationMessage("Saved AWS Bedrock configuration.");
  }
}

/**
 * Resolve a model override before the configured AWS default.
 */
function modelRegion(id) {
  const overrides = settings().get("bedrock.modelRegions") || {};
  return (
    (Object.hasOwn(overrides, id) && overrides[id]?.trim()) ||
    (id === proxy.model && settings().get("ergo.region")?.trim()) ||
    settings().get("bedrock.region")?.trim() ||
    "us-east-1"
  );
}

async function configureRegion() {
  if (!settingsReady(["bedrock.modelRegions"])) return;
  const models = settings().get("bedrock.models") || [];
  const picked = await vscode.window.showQuickPick(
    [
      ...[...new Set([...models, ...proxyModels()])].map((id) => ({
        label: id,
        description: modelRegion(id),
        id,
      })),
    ],
    { title: "Set Model Region", placeHolder: "Select a model" },
  );
  if (!picked) return;
  const overrides = { ...settings().get("bedrock.modelRegions") };
  const region = await vscode.window.showInputBox({
    title: "AWS region for " + picked.label,
    value: overrides[picked.id] || "",
    prompt:
      "Enter an AWS region or clear to reset to " +
      settings().get("bedrock.region"),
    validateInput: (v) =>
      !v.trim() || /^[a-z]{2}(-[a-z]+)+-\d+$/.test(v.trim())
        ? undefined
        : "Enter a region such as us-east-1",
  });
  if (region === undefined) return;
  if (region.trim()) overrides[picked.id] = region.trim();
  else delete overrides[picked.id];
  await settings().update("bedrock.modelRegions", overrides, globalTarget);
  const active = getActiveState();
  if (active.provider === "proxy" && active.model === picked.id) {
    await switchProxy(active.model, false, true);
  } else if (active.provider === "bedrock" && active.model === picked.id) {
    await switchToBedrock(picked.id);
  } else
    vscode.window.showInformationMessage(
      "Region saved for " + picked.label + ".",
    );
}

const section = (label) => ({
  label,
  kind: vscode.QuickPickItemKind.Separator,
});
const row = (action, icon, title, description) => ({
  action,
  label: "$(" + icon + ") " + title,
  description,
});
const routes = [
  { type: "bedrock", name: "AWS Bedrock", icon: "cloud", action: "bedrock" },
  {
    type: "proxy",
    name: "AWS Bedrock · LiteLLM",
    icon: "zap",
    action: "proxyModel",
  },
];
function models() {
  return routes.flatMap((route) =>
    [...new Set(settings().get(route.type + ".models") || [])]
      .filter(Boolean)
      .map((id) => ({ ...route, id })),
  );
}
function isActive(item) {
  const active = getActiveState();
  return active.provider === item.type && active.model === item.id;
}

function providerRows(query = "") {
  const items = [];
  const search = query.toLowerCase().trim().split(/\s+/);
  const matches = (...fields) =>
    search.every((term) => fields.join(" ").toLowerCase().includes(term));
  if (matches("Claude Subscription Pro Max"))
    items.push(
      section("Subscription"),
      row(
        "subscription",
        getActiveState().provider === "subscription" ? "check" : "sparkle",
        "Claude Subscription",
        "Pro / Max",
      ),
    );
  const all = models();
  for (const route of routes) {
    const group = all.filter(
      (m) =>
        m.type === route.type &&
        matches(m.id, formatShortModel(m.id), route.name, modelRegion(m.id)),
    );
    if (!group.length) continue;
    items.push(section(route.name));
    for (const m of group)
      items.push({
        ...row(
          m.action,
          isActive(m) ? "check" : m.icon,
          formatShortModel(m.id),
          modelRegion(m.id),
        ),
        id: m.id,
      });
  }
  if (matches("Settings Manage Providers & Models"))
    items.push(
      section("Settings"),
      row("manage", "gear", "Manage Providers & Models"),
    );
  return items.map((item) =>
    item.action ? { ...item, alwaysShow: true } : item,
  );
}

// Filter ourselves so users can paste an ID without showing it on every row.
function chooseProvider() {
  return new Promise((resolve) => {
    const picker = vscode.window.createQuickPick();
    picker.title = "Claude Provider Switcher";
    picker.placeholder = "Search models, IDs, providers or regions";
    picker.items = providerRows();
    picker.onDidChangeValue((value) => {
      picker.items = providerRows(value);
    });
    picker.onDidAccept(() => {
      const selected = picker.selectedItems[0] || picker.activeItems[0];
      if (selected) {
        resolve(selected);
        picker.hide();
      }
    });
    picker.onDidHide(() => {
      resolve();
      picker.dispose();
    });
    picker.show();
  });
}

async function showProviderPicker() {
  const picked = await chooseProvider();
  if (!picked) return;
  if (picked.action === "manage") return manage();
  if (picked.action === "proxyModel") return switchProxy(picked.id);
  if (picked.action === "bedrock") return switchToBedrock(picked.id);
  if (picked.action === "subscription") return switchToSubscription();
}

async function checkProxy() {
  const active = getActiveState();
  if (active.provider !== "proxy") return "Inactive";
  const env = Object.fromEntries(
    getClaudeEnvVars().map((e) => [e.name, e.value]),
  );
  const result = await proxy.probe(
    env.ANTHROPIC_BASE_URL,
    env.ANTHROPIC_AUTH_TOKEN,
    active.model,
  );
  proxyState = result === "Ready" ? "Running" : "Unavailable";
  if (proxyState === "Unavailable") log(result);
  updateStatusBar(bar);
  return proxyState === "Unavailable"
    ? proxyState + " · " + result
    : proxyState;
}

const validRegion = (value) =>
  /^[a-z]{2}(-[a-z]+)+-\d+$/.test(value.trim())
    ? undefined
    : "Enter a region such as us-east-1";
async function manage() {
  const active = getActiveState();
  const [uv, state] = await Promise.all([
    proxy.discover(
      settings().get("proxy.uvPath") || settings().get("ergo.uvPath"),
    ),
    checkProxy(),
  ]);
  const items = [
    row("back", "arrow-left", "Back"),
    section("Models"),
    row("add", "add", "Add Model"),
  ];
  if (models().length)
    items.push(
      row("edit", "edit", "Edit Model"),
      row("remove", "trash", "Remove Model"),
      row("region", "globe", "Set Model Region"),
    );
  items.push(
    section("AWS Bedrock"),
    row("key", "key", "Manage API Key"),
    row("default", "globe", "Default Region", settings().get("bedrock.region")),
    section("LiteLLM"),
    row("uv", "tools", "Manage uv", uv ? "Installed" : "Not found"),
    row("status", "pulse", "Proxy Status", state),
  );
  if (active.provider === "proxy")
    items.push(row("restart", "refresh", "Restart Proxy"));
  items.push(
    section("Troubleshooting"),
    row("diagnostics", "pulse", "Run Diagnostics"),
    row("logs", "output", "View Logs"),
  );
  const picked = await vscode.window.showQuickPick(items, {
    title: "Manage Providers & Models",
    placeHolder: "Choose a setting",
  });
  if (!picked) return;
  if (
    ["add", "edit", "remove"].includes(picked.action) &&
    !settingsReady(modelSettings)
  )
    return;
  switch (picked.action) {
    case "diagnostics":
      return diagnostics();
    case "logs":
      return output.show();
    case "back":
      return showProviderPicker();
    case "add":
      return editModel();
    case "edit":
    case "remove": {
      const existing = await vscode.window.showQuickPick(
        models().map((m) => ({
          ...m,
          label: formatShortModel(m.id),
          description: m.name + " · " + modelRegion(m.id),
          detail: m.id,
        })),
        {
          title: picked.action === "edit" ? "Edit Model" : "Remove Model",
          matchOnDetail: true,
        },
      );
      if (!existing) return;
      if (picked.action === "edit") return editModel(existing);
      if (isActive(existing))
        return warn(
          "Switch to another provider before removing the active model.",
        );
      if (
        (await vscode.window.showWarningMessage(
          "Remove " + existing.id + " from " + existing.name + "?",
          { modal: true },
          "Remove",
        )) === "Remove"
      )
        await storeModel(existing);
      return;
    }
    case "region":
      return configureRegion();
    case "uv":
      return setupUv();
    case "status":
      return vscode.window.showInformationMessage(
        "LiteLLM · " +
          state +
          (active.provider === "proxy"
            ? " · " + active.model + " · " + modelRegion(active.model)
            : ""),
      );
    case "restart":
      return switchProxy(active.model, false, true);
    case "key": {
      const key = await vscode.window.showInputBox({
        title: "Manage Bedrock API Key",
        password: true,
        prompt: "Enter a replacement key or cancel to keep the existing one",
        ignoreFocusOut: true,
      });
      if (!key?.trim()) return;
      await saveKey(key.trim());
      if (legacy())
        await settings().update(secretName, undefined, globalTarget);
      return refreshActive(active);
    }
    case "default": {
      const region = await vscode.window.showInputBox({
        title: "Default AWS Region",
        value: settings().get("bedrock.region"),
        validateInput: validRegion,
      });
      if (!region) return;
      const old = modelRegion(active.model);
      await settings().update("bedrock.region", region.trim(), globalTarget);
      if (old !== modelRegion(active.model)) return refreshActive(active);
    }
  }
}
async function refreshActive(active) {
  if (active.provider === "bedrock" && active.model)
    return switchToBedrock(active.model);
  if (active.provider === "proxy")
    return switchProxy(active.model, false, true);
}

async function editModel(old) {
  const route = await vscode.window.showQuickPick(
    [...routes]
      .sort(
        (a, b) => Number(b.type === old?.type) - Number(a.type === old?.type),
      )
      .map((r) => ({
        ...r,
        label: "$(" + r.icon + ") " + r.name,
        description: r.type === old?.type ? "Current" : undefined,
      })),
    { title: "1/4 · Connection Type" },
  );
  if (!route) return;
  const id = (
    await vscode.window.showInputBox({
      title: "2/4 · Bedrock Model ID",
      value: old?.id || "",
      validateInput: (value) => {
        const id = value.trim();
        if (
          !id ||
          /[\s\r\n]/.test(id) ||
          ["__proto__", "constructor", "prototype"].includes(id)
        )
          return "Enter a valid Bedrock model ID";
        if (route.type === "proxy" && !/^[\w.:-]+$/.test(id))
          return "Enter a model ID without paths";
        if (
          models().some((m) => m.id === id && m.type === route.type) &&
          !(old?.type === route.type && old.id === id)
        )
          return "Already configured for this connection";
      },
    })
  )?.trim();
  if (!id) return;
  const name = await vscode.window.showInputBox({
    title: "3/4 · Display Name",
    value:
      (old && settings().get("modelNames")?.[old.id]) || formatShortModel(id),
    prompt: "Clear to use the suggested name",
  });
  if (name === undefined) return;
  const overrides = settings().get("bedrock.modelRegions") || {};
  const current = overrides[old?.id || id];
  const options = [
    {
      label: "Use default region",
      description: settings().get("bedrock.region"),
      value: "",
    },
    ...[
      ...new Set(
        [current, "us-east-1", "us-west-2", "ap-south-1", "eu-west-1"].filter(
          Boolean,
        ),
      ),
    ].map((value) => ({ label: value, value })),
    { label: "Enter custom region…" },
  ];
  options.sort(
    (a, b) =>
      Number(b.value === (current || "")) - Number(a.value === (current || "")),
  );
  const region = await vscode.window.showQuickPick(options, {
    title: "4/4 · AWS Region",
  });
  if (!region) return;
  const value =
    region.value ??
    (
      await vscode.window.showInputBox({
        title: "Custom AWS Region",
        validateInput: validRegion,
      })
    )?.trim();
  if (value === undefined) return;
  const needsSwitch =
    old &&
    isActive(old) &&
    (old.type !== route.type || old.id !== id || (current || "") !== value);
  const rollback = await storeModel(old, {
    type: route.type,
    id,
    name: name.trim(),
    region: value,
  });
  if (needsSwitch) {
    let changed = false;
    try {
      changed = await refreshActive({ provider: route.type, model: id });
    } finally {
      if (!changed) await rollback();
    }
    return;
  }
  return showProviderPicker();
}

async function storeModel(old, next) {
  const cfg = settings();
  const changes = {};
  for (const { type } of routes) {
    const key = type + ".models";
    const list = cfg.get(key) || [];
    if (old?.type === type)
      changes[key] =
        old.type === next?.type
          ? list.map((id) => (id === old.id ? next.id : id))
          : list.filter((id) => id !== old.id);
    else if (next?.type === type) changes[key] = [...list, next.id];
  }
  for (const [key, field] of [
    ["modelNames", "name"],
    ["bedrock.modelRegions", "region"],
  ]) {
    const values = { ...cfg.get(key) };
    if (old && !models().some((m) => m.id === old.id && m.type !== old.type))
      delete values[old.id];
    if (next) {
      if (
        next[field] &&
        !(field === "name" && next.name === suggestName(next.id))
      )
        values[next.id] = next[field];
      else delete values[next.id];
    }
    changes[key] = values;
  }
  const undo = [];
  const rollback = async () => {
    for (const [key, value] of undo.reverse())
      await settings().update(key, value, globalTarget);
  };
  try {
    for (const [key, value] of Object.entries(changes)) {
      const before = cfg.inspect(key)?.globalValue;
      await settings().update(key, value, globalTarget);
      undo.push([key, before]);
    }
    return rollback;
  } catch (error) {
    await rollback();
    throw error;
  }
}

async function activate(ctx) {
  context = ctx;
  output = vscode.window.createOutputChannel("Claude Provider Switcher");
  const missing = missingSettings([...modelSettings, "proxy.uvPath"]);
  if (missing.length) void requestSettingsReload(missing);
  else await migrate();
  const statusBar = (bar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100,
  ));
  statusBar.command = "claudeProviderSwitcher.switchProvider";
  updateStatusBar(statusBar);

  context.subscriptions.push(
    statusBar,
    output,
    vscode.commands.registerCommand("claudeProviderSwitcher.logs", () =>
      output.show(),
    ),
    vscode.commands.registerCommand(
      "claudeProviderSwitcher.diagnostics",
      diagnostics,
    ),
    vscode.commands.registerCommand(
      "claudeProviderSwitcher.cancel",
      cancelStartup,
    ),
    vscode.commands.registerCommand(
      "claudeProviderSwitcher.switchProvider",
      () => run(showProviderPicker),
    ),
    vscode.commands.registerCommand(
      "claudeProviderSwitcher.configureBedrock",
      () => run(configureBedrock),
    ),
    vscode.commands.registerCommand("claudeProviderSwitcher.modelRegion", () =>
      run(configureRegion),
    ),
    vscode.commands.registerCommand("claudeProviderSwitcher.setupUv", () =>
      run(setupUv),
    ),
    vscode.commands.registerCommand("claudeProviderSwitcher.manage", () =>
      run(manage),
    ),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration("claudeCode") ||
        e.affectsConfiguration("claudeProviderSwitcher")
      ) {
        if (getActiveState().provider !== "proxy") shutdown();
        updateStatusBar(statusBar);
      }
    }),
  );
  if (
    getActiveState().provider === "proxy" &&
    proxyModels().includes(getActiveState().model)
  )
    void run(() => switchProxy(getActiveState().model, true));
}

function deactivate() {
  if (controller) {
    controller.abort();
    starting = undefined;
  }
  shutdown();
}

module.exports = {
  activate,
  deactivate,
};
