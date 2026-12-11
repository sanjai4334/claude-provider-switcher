const vscode = require("vscode");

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
    .get("environmentVariables");
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter(
    (entry) =>
      entry &&
      typeof entry.name === "string" &&
      typeof entry.value === "string"
  );
}

/**
 * Determines the currently active provider and model from `claudeCode.environmentVariables`.
 * @returns {{ provider: "bedrock" | "subscription", model: string }}
 */
function getActiveState() {
  const envVars = getClaudeEnvVars();
  const map = new Map(envVars.map((e) => [e.name, e.value]));
  if (map.get("CLAUDE_CODE_USE_BEDROCK") === "1") {
    return {
      provider: "bedrock",
      model: map.get("ANTHROPIC_MODEL") || "",
    };
  }
  return { provider: "subscription", model: "" };
}

/**
 * Shortens a Bedrock model ID for compact display in the status bar.
 * @param {string} modelId
 * @returns {string}
 */
function formatShortModel(modelId) {
  if (!modelId) {
    return "Bedrock";
  }
  const withoutPrefix = modelId.replace(/^[a-z]{2}\.anthropic\./, "").replace(/^anthropic\./, "");
  return withoutPrefix.replace(/-\d{8}-v\d+:\d+$/, "");
}

/**
 * Updates the status bar item to reflect the active Claude provider.
 * @param {vscode.StatusBarItem} statusBar
 */
function updateStatusBar(statusBar) {
  const { provider, model } = getActiveState();
  if (provider === "bedrock") {
    statusBar.text = `$(cloud) Claude: ${formatShortModel(model)}`;
    statusBar.tooltip = `Active: AWS Bedrock (${model || "default"})\nClick to switch provider`;
  } else {
    statusBar.text = "$(sparkle) Claude: Subscription";
    statusBar.tooltip = "Active: Claude Subscription\nClick to switch provider";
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
    "Reload Window"
  );
  if (choice === "Reload Window") {
    await vscode.commands.executeCommand("workbench.action.reloadWindow");
  }
}

/**
 * Switches Claude Code back to the user's Claude Subscription.
 */
async function switchToSubscription() {
  const claudeConfig = vscode.workspace.getConfiguration("claudeCode");
  const preserved = getClaudeEnvVars().filter(
    (entry) => !BEDROCK_ENV_KEYS.has(entry.name)
  );

  await claudeConfig.update(
    "environmentVariables",
    preserved.length > 0 ? preserved : undefined,
    vscode.ConfigurationTarget.Global
  );
  await claudeConfig.update(
    "disableLoginPrompt",
    false,
    vscode.ConfigurationTarget.Global
  );

  await promptReload("Switched Claude Code to Claude Subscription.");
}

/**
 * Switches Claude Code to AWS Bedrock with the given model ID.
 * @param {string} modelId
 */
async function switchToBedrock(modelId) {
  const switcherConfig = vscode.workspace.getConfiguration(
    "claudeProviderSwitcher"
  );

  let region = (switcherConfig.get("bedrock.region") || "us-east-1").trim();
  let apiKey = (switcherConfig.get("bedrock.apiKey") || "").trim();

  if (!apiKey) {
    const input = await vscode.window.showInputBox({
      title: "AWS Bedrock API Key",
      prompt: "Enter your Amazon Bedrock API key (AWS_BEARER_TOKEN_BEDROCK)",
      password: true,
      ignoreFocusOut: true,
    });
    if (!input || !input.trim()) {
      return;
    }
    apiKey = input.trim();
    await switcherConfig.update(
      "bedrock.apiKey",
      apiKey,
      vscode.ConfigurationTarget.Global
    );
  }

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
        vscode.ConfigurationTarget.Global
      );
    }
  }

  const maxOutputTokens = String(
    switcherConfig.get("bedrock.maxOutputTokens") || "4096"
  ).trim();
  const maxThinkingTokens = String(
    switcherConfig.get("bedrock.maxThinkingTokens") || "1024"
  ).trim();
  const smallFastModelId = String(
    switcherConfig.get("bedrock.smallFastModelId") || ""
  ).trim();

  const preserved = getClaudeEnvVars().filter(
    (entry) => !BEDROCK_ENV_KEYS.has(entry.name)
  );

  const bedrockEnv = [
    { name: "CLAUDE_CODE_USE_BEDROCK", value: "1" },
    { name: "AWS_REGION", value: region },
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

  const claudeConfig = vscode.workspace.getConfiguration("claudeCode");
  await claudeConfig.update(
    "environmentVariables",
    [...preserved, ...bedrockEnv],
    vscode.ConfigurationTarget.Global
  );
  await claudeConfig.update(
    "disableLoginPrompt",
    true,
    vscode.ConfigurationTarget.Global
  );

  await promptReload(`Switched Claude Code to AWS Bedrock (${chosenModel}).`);
}

/**
 * Interactive wizard to configure AWS Bedrock region, API key, and model IDs.
 */
async function configureBedrock() {
  const switcherConfig = vscode.workspace.getConfiguration(
    "claudeProviderSwitcher"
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

  const currentKey = switcherConfig.get("bedrock.apiKey") || "";
  const apiKey = await vscode.window.showInputBox({
    title: "Step 2/3: AWS Bedrock API Key",
    prompt:
      "Enter your Bedrock API key (AWS_BEARER_TOKEN_BEDROCK). Leave as-is to keep existing.",
    value: currentKey,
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
    vscode.ConfigurationTarget.Global
  );
  if (apiKey.trim()) {
    await switcherConfig.update(
      "bedrock.apiKey",
      apiKey.trim(),
      vscode.ConfigurationTarget.Global
    );
  }
  await switcherConfig.update(
    "bedrock.models",
    parsedModels,
    vscode.ConfigurationTarget.Global
  );

  if (parsedModels.length > 0) {
    const activateNow = await vscode.window.showInformationMessage(
      `Saved ${parsedModels.length} Bedrock model(s). Switch to AWS Bedrock now?`,
      "Switch Now",
      "Later"
    );
    if (activateNow === "Switch Now") {
      await switchToBedrock(parsedModels[0]);
    }
  } else {
    vscode.window.showInformationMessage("Saved AWS Bedrock configuration.");
  }
}

/**
 * Opens the Quick Pick menu to switch between Claude Subscription and AWS Bedrock models.
 */
async function showProviderPicker() {
  const { provider, model } = getActiveState();
  const switcherConfig = vscode.workspace.getConfiguration(
    "claudeProviderSwitcher"
  );
  const models = switcherConfig.get("bedrock.models") || [];

  const items = [
    {
      label: `${provider === "subscription" ? "$(check) " : ""}Claude Subscription`,
      description:
        provider === "subscription"
          ? "Active"
          : "Use your Claude Pro / Max account",
      action: "subscription",
    },
  ];

  if (models.length > 0) {
    for (const modelId of models) {
      const isActive = provider === "bedrock" && model === modelId;
      items.push({
        label: `${isActive ? "$(check) " : ""}AWS Bedrock: ${formatShortModel(modelId)}`,
        description: isActive ? `Active · ${modelId}` : modelId,
        action: "bedrock",
        modelId,
      });
    }
  } else {
    items.push({
      label: `${provider === "bedrock" ? "$(check) " : ""}AWS Bedrock`,
      description: "Enter a Bedrock model ID to switch",
      action: "bedrock",
      modelId: "",
    });
  }

  items.push(
    { label: "", kind: vscode.QuickPickItemKind.Separator },
    {
      label: "$(gear) Configure AWS Bedrock...",
      description: "Set region, API key, and model IDs",
      action: "configure",
    }
  );

  const picked = await vscode.window.showQuickPick(items, {
    title: "Claude Code Provider",
    placeHolder: "Select which backend Claude Code should use",
  });

  if (!picked) {
    return;
  }

  if (picked.action === "subscription") {
    await switchToSubscription();
  } else if (picked.action === "bedrock") {
    await switchToBedrock(picked.modelId);
  } else if (picked.action === "configure") {
    await configureBedrock();
  }
}

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  const statusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  statusBar.command = "claudeProviderSwitcher.switchProvider";
  updateStatusBar(statusBar);

  context.subscriptions.push(
    statusBar,
    vscode.commands.registerCommand(
      "claudeProviderSwitcher.switchProvider",
      showProviderPicker
    ),
    vscode.commands.registerCommand(
      "claudeProviderSwitcher.configureBedrock",
      configureBedrock
    ),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration("claudeCode") ||
        e.affectsConfiguration("claudeProviderSwitcher")
      ) {
        updateStatusBar(statusBar);
      }
    })
  );
}

function deactivate() {}

module.exports = {
  activate,
  deactivate,
};
