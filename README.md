# Claude AWS Provider Switcher

Switch the **Claude Code** VS Code extension between your **Claude Subscription** (Pro / Max) and **AWS Bedrock** with a single click from the status bar.

## Features

- **Status Bar Indicator**: Shows the active provider (`Claude: Subscription` or `Claude: <model>`) in the bottom-right status bar.
- **One-Click Quick Pick**: Switch between your Claude Subscription and any of your configured AWS Bedrock model IDs.
- **Interactive Setup Wizard**: Configure your AWS region, Bedrock API key (`AWS_BEARER_TOKEN_BEDROCK`), and model IDs without editing JSON manually.
- **Non-Destructive**: Preserves any unrelated entries in `claudeCode.environmentVariables`.

## Prerequisites

- The **Claude Code** VS Code extension (`anthropic.claude-code`) installed.
- An **Amazon Bedrock API key** (long-term key starting with `ABSK` from the AWS Bedrock Console under **API Keys → Long-term API keys**) and your enabled **Bedrock Model IDs** / **Inference Profile IDs**.

## Setup & Usage

1. Click **`Claude: Subscription`** in the bottom-right status bar (or press `Ctrl+Shift+P` / `Cmd+Shift+P`, type `Claude: Switch Provider`, and press `Enter`).
2. Pick **Configure AWS Bedrock...**.
3. **Region**: Type your AWS region (e.g. `ap-south-1` or `us-east-1`) and press `Enter`.
4. **API Key**: Paste your Bedrock API key and press `Enter`.
5. **Models**: Paste one or more comma-separated model IDs and press `Enter`, for example:
   ```text
   global.anthropic.claude-sonnet-4-6,global.anthropic.claude-opus-4-6-v1,global.anthropic.claude-haiku-4-5-20251001-v1:0
   ```
6. Pick **Switch Now** (or click the status bar item / run `Claude: Switch Provider` and pick a model such as `global.anthropic.claude-sonnet-4-6`).
7. Click **Reload Window** when prompted.
8. Open a new Claude Code chat and type `hi` to verify.

### Switching Back to Claude Subscription

1. Click **`Claude: ...`** in the bottom-right status bar (or run `Claude: Switch Provider`).
2. Pick **Claude Subscription**.
3. Click **Reload Window** when prompted.

## Extension Settings

- `claudeProviderSwitcher.bedrock.region`: AWS region for Amazon Bedrock (default: `us-east-1`).
- `claudeProviderSwitcher.bedrock.apiKey`: Amazon Bedrock long-term API key (`AWS_BEARER_TOKEN_BEDROCK`).
- `claudeProviderSwitcher.bedrock.models`: Array of Bedrock model IDs or inference profile IDs.
- `claudeProviderSwitcher.bedrock.smallFastModelId`: Optional fast/small Bedrock model ID (`ANTHROPIC_SMALL_FAST_MODEL`).
- `claudeProviderSwitcher.bedrock.maxOutputTokens`: `CLAUDE_CODE_MAX_OUTPUT_TOKENS` value when using Bedrock (default: `4096`).
- `claudeProviderSwitcher.bedrock.maxThinkingTokens`: `MAX_THINKING_TOKENS` value when using Bedrock (default: `1024`).
