# Claude AWS Provider Switcher

Switch the **Claude Code** VS Code extension between your **Claude Subscription** (Pro / Max) and **AWS Bedrock** with a single click from the status bar.

## Features

- **Status Bar Indicator**: Shows the active provider (`Claude: Subscription` or `Claude: <model>`) in the bottom-right status bar.
- **One-Click Quick Pick**: Switch between your Claude Subscription and any of your configured AWS Bedrock model IDs.
- **Interactive Setup Wizard**: Configure your AWS region, Bedrock API key (`AWS_BEARER_TOKEN_BEDROCK`), and model IDs without editing JSON manually.
- **Non-Destructive**: Preserves any unrelated entries in `claudeCode.environmentVariables`.

## Prerequisites

- The **Claude Code** VS Code extension (`anthropic.claude-code`) installed.
- An **Amazon Bedrock API key** (generated from the AWS Bedrock Console under **API Keys → Long-term API keys**) and at least one enabled **Bedrock Model ID** or **Inference Profile ID** (e.g. `us.anthropic.claude-3-7-sonnet-20250219-v1:0`).

## Setup

### Option 1: Using the Setup Wizard (Recommended)

1. Install **Claude AWS Provider Switcher** and reload the IDE (`Ctrl+Shift+P` / `Cmd+Shift+P` → **Developer: Reload Window**).
2. Click **`Claude: Subscription`** in the bottom-right status bar (or run **`Claude: Switch Provider`** from the Command Palette).
3. Select **Configure AWS Bedrock...** and enter:
   - **AWS Region**: The region where your Bedrock key and models are enabled (e.g. `us-east-1`, `us-west-2`, `ap-south-1`).
   - **AWS Bedrock API Key**: Your `AWS_BEARER_TOKEN_BEDROCK` token.
   - **AWS Bedrock Model IDs**: One or more model/inference profile IDs, comma-separated.
4. Choose **Switch Now** (or click the status bar item anytime) and click **Reload Window** when prompted so Claude Code picks up the updated environment.

### Option 2: Manual `settings.json` Configuration

Open User `settings.json` (`Ctrl+Shift+P` / `Cmd+Shift+P` → **Preferences: Open User Settings (JSON)**) and add:

```json
{
  "claudeProviderSwitcher.bedrock.region": "us-east-1",
  "claudeProviderSwitcher.bedrock.apiKey": "your-bedrock-api-key",
  "claudeProviderSwitcher.bedrock.models": [
    "us.anthropic.claude-3-7-sonnet-20250219-v1:0",
    "us.anthropic.claude-3-5-haiku-20241022-v1:0"
  ]
}
```

## Switching Providers

- Click **`Claude: Subscription`** or **`Claude: <model>`** in the bottom-right status bar.
- Pick **Claude Subscription** to clear the Bedrock variables and restore your Claude Pro/Max login, or pick any **AWS Bedrock** model to activate it.
- Click **Reload Window** when prompted, then open a new Claude Code chat.

## Extension Settings

- `claudeProviderSwitcher.bedrock.region`: AWS region for Amazon Bedrock (default: `us-east-1`).
- `claudeProviderSwitcher.bedrock.apiKey`: Amazon Bedrock long-term API key (`AWS_BEARER_TOKEN_BEDROCK`).
- `claudeProviderSwitcher.bedrock.models`: Array of Bedrock model IDs or inference profile IDs.
- `claudeProviderSwitcher.bedrock.smallFastModelId`: Optional fast/small Bedrock model ID (`ANTHROPIC_SMALL_FAST_MODEL`).
- `claudeProviderSwitcher.bedrock.maxOutputTokens`: `CLAUDE_CODE_MAX_OUTPUT_TOKENS` value when using Bedrock (default: `4096`).
- `claudeProviderSwitcher.bedrock.maxThinkingTokens`: `MAX_THINKING_TOKENS` value when using Bedrock (default: `1024`).
