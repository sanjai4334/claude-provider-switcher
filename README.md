# Claude AWS Provider Switcher

Switch the **Claude Code** VS Code extension between your **Claude Subscription** (Pro / Max) and **AWS Bedrock** with a single click from the status bar.

## Features

- **Status Bar Indicator**: Shows the active provider (`Claude: Subscription` or `Claude: <model>`) in the bottom-right status bar.
- **One-Click Quick Pick**: Switch between your Claude Subscription and any of your configured AWS Bedrock model IDs.
- **Interactive Setup Wizard**: Configure your AWS region, Bedrock API key (`AWS_BEARER_TOKEN_BEDROCK`), and model IDs without editing JSON manually.
- **Non-Destructive**: Preserves any unrelated entries in `claudeCode.environmentVariables`.

## Usage

1. Click **`Claude: Subscription`** in the status bar (or run **`Claude: Switch Provider`** from the Command Palette).
2. Select **Configure AWS Bedrock...** to enter your AWS region, Bedrock API key, and comma-separated model IDs.
3. Pick **Claude Subscription** or any **AWS Bedrock** model to switch, then click **Reload Window** when prompted.

## Extension Settings

- `claudeProviderSwitcher.bedrock.region`: AWS region for Amazon Bedrock (default: `us-east-1`).
- `claudeProviderSwitcher.bedrock.apiKey`: Amazon Bedrock long-term API key (`AWS_BEARER_TOKEN_BEDROCK`).
- `claudeProviderSwitcher.bedrock.models`: Array of Bedrock model IDs or inference profile IDs.
- `claudeProviderSwitcher.bedrock.smallFastModelId`: Optional fast/small Bedrock model ID (`ANTHROPIC_SMALL_FAST_MODEL`).
- `claudeProviderSwitcher.bedrock.maxOutputTokens`: `CLAUDE_CODE_MAX_OUTPUT_TOKENS` value when using Bedrock (default: `4096`).
- `claudeProviderSwitcher.bedrock.maxThinkingTokens`: `MAX_THINKING_TOKENS` value when using Bedrock (default: `1024`).
