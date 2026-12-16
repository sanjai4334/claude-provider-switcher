# Claude AWS Provider Switcher

Click the status bar or run **Claude: Switch Provider**. Search by display name, full model ID, provider or region. The checkmark identifies the selected provider. Hover over the status bar for the model ID, connection and region.

## Manage providers and models

Choose **Manage Providers & Models** from the picker or run **Claude: Manage Providers & Models**.

1. Choose **Add Model** and select native AWS Bedrock or AWS Bedrock via LiteLLM.
2. Enter the exact model ID. Accept the suggested display name or enter your own.
3. Use the default AWS region or select a region for this model.
4. Select the model and reload the window when prompted. Start a new Claude Code chat.

Use **Edit Model** to change any field. Names and region overrides are shared by exact model ID across connections. Switch away from an active model before removing it. **Manage API Key** replaces the saved Bedrock key. **Default Region** applies to models without an override. The original **Claude: Configure AWS Bedrock** command remains available for bulk setup.

The LiteLLM section shows uv availability and local proxy health. Restarting the proxy starts a replacement before retiring the current process. Reload the window to use the new endpoint.

## Extension Settings

- `claudeProviderSwitcher.bedrock.region`: AWS region for Amazon Bedrock (default: `us-east-1`).
- `claudeProviderSwitcher.bedrock.apiKey` is deprecated. Use Configure AWS Bedrock instead.
- `claudeProviderSwitcher.bedrock.models`: Array of Bedrock model IDs or inference profile IDs.
- `claudeProviderSwitcher.bedrock.smallFastModelId`: Optional fast/small Bedrock model ID (`ANTHROPIC_SMALL_FAST_MODEL`).
- `claudeProviderSwitcher.bedrock.maxOutputTokens`: `CLAUDE_CODE_MAX_OUTPUT_TOKENS` value when using Bedrock (default: `4096`).
- `claudeProviderSwitcher.bedrock.maxThinkingTokens`: `MAX_THINKING_TOKENS` value when using Bedrock (default: `1024`).

## Amazon Ergo

To opt in, add `global.amazon.ergo-1.0` under **Manage Providers & Models → Add Model → AWS Bedrock · LiteLLM**. Grant your Bedrock identity access to the global Ergo inference profile. Use **Set Model Region** to override your default region. See [AWS setup and permissions](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0-coding-tools.html).

The switcher searches PATH and common Linux, macOS and Windows locations. Set `claudeProviderSwitcher.proxy.uvPath` to an absolute executable path if needed. If uv is missing, select a binary or approve the Astral installer and retry. Only LiteLLM models use uv. Approve LiteLLM on first use. Startup checks the local model list, which cannot verify AWS permissions. Reload when prompted and start a new chat.

The extension launches LiteLLM on loopback with a random local token and restarts it when Ergo is selected at startup. The window that starts the proxy owns its process. If closing that window interrupts another window, reselect Ergo there. Reload after changing credentials or region. If startup fails, check uv and network access to PyPI. Custom Claude endpoint or model overrides may need to be removed before switching.

## Upgrading from 0.1.0

The switcher verifies the saved key in IDE SecretStorage before clearing its legacy setting. Failed migrations retain the previous value. Each IDE has its own storage. Native Bedrock still places the AWS key in Claude Code user settings while active. Treat settings and backups as sensitive. LiteLLM receives the AWS key through its environment. Its local token appears in Claude Code settings. Switching providers updates global user settings.

## Model regions and uv setup

Run **Claude: Set Model Region** or choose **Set Model Region** under **Manage Providers & Models**. Select a model and enter a region such as `ap-south-1`. Clear the input to restore the default. Native overrides are stored by exact model ID in `claudeProviderSwitcher.bedrock.modelRegions`. Reload when prompted. The selected region must support your model or inference profile.

Run **Claude: Set Up uv for LiteLLM** to install uv for the current platform, select an existing executable or open Astral’s guide. The installer command is shown for confirmation. After it finishes in the terminal, select your model again.

## Other Bedrock models via LiteLLM

Choose **Manage Providers & Models → Add Model → AWS Bedrock · LiteLLM** and enter one model ID such as `openai.gpt-oss-20b-1:0`. Select **Set Model Region** to override the default AWS region for each ID.

Use models supporting Chat Completions on [Bedrock Runtime](https://docs.aws.amazon.com/bedrock/latest/userguide/models-api-compatibility.html). Check model availability and tool support before using Claude Code. This route does not support Mantle-only, Converse-only or external endpoints. The startup probe checks the local model list only.
