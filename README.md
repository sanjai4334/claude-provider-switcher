# Claude AWS Provider Switcher

Choose a Claude subscription or Amazon Bedrock model from the **VS Code or Antigravity status bar**.

[Install](#install) · [Set up Bedrock](#set-up-bedrock) · [Manage models](#manage-models) · [LiteLLM](#litellm-and-uv) · [Troubleshooting](#troubleshooting) · [Commands](#commands) · [Settings](#settings)

## Install

1. Install **Claude Code** and [Claude AWS Provider Switcher](https://open-vsx.org/extension/sanjai4334/claude-aws-provider-switcher). For a local package, run **Extensions: Install from VSIX**.
2. Press **Ctrl+Shift+P** (Windows/Linux) or **Cmd+Shift+P** (macOS) and run **Claude: Switch Provider**.

> **Upgrading?** Choose **Reload Window** when prompted. **Restart Extensions** alone can leave new settings unavailable.

| Choose | Requirements |
| --- | --- |
| **Claude Subscription** | Select it, reload when prompted and sign in with Claude Pro or Max. Setup is complete. |
| **AWS Bedrock** | Bedrock API key and access to the selected Claude model |
| **AWS Bedrock · LiteLLM** | Bedrock API key, model access and [uv](#litellm-and-uv) |

## Set up Bedrock

1. Open **Claude: Manage Providers & Models → Manage API Key**. Enter your Bedrock bearer token.
2. Choose **Default Region** to change the initial `us-east-1` setting.
3. Choose **Add Model**. No models are preconfigured. Use an ID and region your AWS account can access.

| Prompt | Native Claude example | Amazon Ergo example |
| --- | --- | --- |
| 1. Connection type | AWS Bedrock | AWS Bedrock · LiteLLM |
| 2. Bedrock model ID | `global.anthropic.claude-sonnet-4-6` | `global.amazon.ergo-1.0` |
| 3. Display name | Claude Sonnet 4.6 | Amazon Ergo 1.0 |
| 4. AWS region | Use default region | `us-west-2`, if available |

**Activate the model.** Select it in the picker. For LiteLLM, complete [first-run setup](#litellm-and-uv).
Reload when prompted. Start a new Claude Code chat and send a short text message to verify access.

<details>
<summary>Other compatible models and bulk setup</summary>

- **LiteLLM** uses Bedrock Runtime’s OpenAI-compatible endpoint. Try `openai.gpt-oss-20b-1:0` where available. Mantle-only and Converse-only models require a different connection. Check [AWS API compatibility](https://docs.aws.amazon.com/bedrock/latest/userguide/models-api-compatibility.html) and [Ergo permissions](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0-coding-tools.html).
- **Native Bedrock** supports bulk setup. Run **Claude: Configure AWS Bedrock**, enter the region, leave the key blank to keep it and enter comma-separated IDs. This **replaces the native list**. Choose **Switch Now** for the first ID or **Later** to save.

</details>

## Manage models

Click the status bar to search by name, ID, provider or region. The checkmark shows your selection. Hover for connection details.

Under **Manage Providers & Models**, choose an action.

| Action | How to use it |
| --- | --- |
| **Edit Model** | Select a saved entry and change its connection, ID, name or region. Clear the name to restore the suggestion. |
| **Remove Model** | Switch away from the active model first. Select the entry to remove and confirm. |
| **Set Model Region** | Choose a model and enter a region such as `ap-south-1`. Clear the field to restore the default. |
| **Default Region** | Change the region for models without an override. |
| **Manage API Key** | Enter a replacement Bedrock key. Cancel to keep the saved key. |

Names and region overrides are shared by exact model ID across connections. Switching updates the editor’s global Claude Code settings.

## LiteLLM and uv

The switcher reuses uv when available. Otherwise, open **Manage uv** and choose **Select existing uv executable** or **Install uv** for your platform. Review the [Astral installer](https://docs.astral.sh/uv/getting-started/installation/), wait for the terminal to finish and reselect the model.

Approve **Run LiteLLM** on first use. uv may download Python and dependencies.

| Task | Action |
| --- | --- |
| Check readiness | **Proxy Status** checks the local server. **Running** confirms the model is listed locally. A successful chat confirms AWS access. |
| Cancel and switch | Click the status bar during startup and choose **Cancel startup and switch provider**. To cancel only, use the progress notification. |
| Restart | With a LiteLLM model active, choose **Restart Proxy**. Reload when prompted to use the replacement endpoint. |
| Retry | Choose **Retry** on the startup error or select the model again. |

The launching window owns the proxy. If closing it interrupts another window, select the model again there.

<details>
<summary>Find uv on Windows, macOS or Linux</summary>

Run `uv --version` in a new terminal. If that fails, try the command for your platform. If it works, select that executable under **Manage uv**.

| Platform | Check the usual install location |
| --- | --- |
| Windows PowerShell | `& "$env:USERPROFILE\.local\bin\uv.exe" --version` |
| macOS or Linux | `"$HOME/.local/bin/uv" --version` |

The switcher checks `PATH`, then the user’s `.local/bin` and `.cargo/bin`. It also checks `/usr/local/bin` and `/usr/bin` on macOS and Linux, plus `/opt/homebrew/bin` on macOS. A custom `proxy.uvPath` overrides discovery. Clear it to search automatically.

</details>

## Troubleshooting

- **Claude: Run Diagnostics** shows uv, key availability, model, region, proxy status and the last error. **Copy Diagnostics** omits credentials and the executable path. Review the model ID before sharing.
- **View → Output → Claude Provider Switcher** shows startup stages, runtime versions, recognized errors and exit codes.

| Symptom | What to try |
| --- | --- |
| Model disappears after an upgrade | Run **Developer: Reload Window**, then add the model again if missing. |
| uv missing after installation | Select the executable under **Manage uv** or fully reopen the editor to refresh its environment. |
| Dependency preparation times out | Check access to PyPI, certificate trust and uv cache permissions. Adjust `proxy.prepareTimeout` for slow downloads. |
| Startup times out or the port is busy | Check logs for the HTTP status or a missing model. Retry to start on a fresh port. |
| Windows reports a Python encoding error | Update the switcher and restart the proxy. Version 0.5.0 and later enable UTF-8 for child processes. |
| Local model list returns 401 or 403 | Restart the proxy to refresh local authentication. |
| Proxy shows **Inactive** after a failed switch | Check the last startup error. The previous provider may still be selected. |
| Proxy is **Running** but AWS denies access | Check token expiry, model access, region and inference profile permissions. |
| Model rejects images | Start a fresh text-only chat. Earlier screenshots can still be part of the conversation. |
| Custom overrides detected | Review Claude Code user settings for conflicting endpoints, authentication or model overrides. |

## Credentials and privacy

The switcher stores the Bedrock key in each editor’s SecretStorage. On upgrade, it verifies the saved key before clearing the legacy switcher setting. If migration fails, it retains the legacy value.

- **Native Bedrock** writes the AWS key into Claude Code user settings while active. Treat those settings and backups as sensitive.
- **LiteLLM** receives the AWS key through its process environment. It listens on `127.0.0.1` and uses a separate random token in Claude Code settings.

Avoid sharing raw settings files or environment dumps.

## Commands

Open the Command Palette and type `Claude:` to find these commands.

| Command | Purpose |
| --- | --- |
| **Claude: Switch Provider** | Search and activate a provider or model |
| **Claude: Manage Providers & Models** | Manage models, keys, regions and the proxy |
| **Claude: Configure AWS Bedrock** | Replace the native Bedrock model list in bulk |
| **Claude: Set Model Region** | Set or clear one region override |
| **Claude: Set Up uv for LiteLLM** | Install uv or select its executable |
| **Claude: Cancel Proxy Startup** | Stop dependency preparation or server startup |
| **Claude: Run Diagnostics** | Inspect setup and copy a diagnostic report |
| **Claude: View Provider Logs** | Open the switcher’s Output channel |

## Settings

<details>
<summary>All settings and defaults</summary>

Search editor settings for `@ext:sanjai4334.claude-aws-provider-switcher`. In user `settings.json`, prefix each name below with `claudeProviderSwitcher.`.

| Setting | Default | Purpose |
| --- | --- | --- |
| `bedrock.region` | `us-east-1` | Default AWS region |
| `bedrock.models` | `[]` | Native Bedrock model IDs |
| `proxy.models` | `[]` | LiteLLM model IDs |
| `modelNames` | `{}` | Display names by ID |
| `bedrock.modelRegions` | `{}` | Region overrides by ID |
| `bedrock.smallFastModelId` | Empty | Native fast model |
| `bedrock.maxOutputTokens` | `"4096"` | Native output token limit |
| `bedrock.maxThinkingTokens` | `"1024"` | Native thinking budget |
| `proxy.uvPath` | Empty | Absolute path to uv |
| `proxy.prepareTimeout` | `900` | Dependency preparation in seconds |
| `proxy.startupTimeout` | `90` | Local proxy startup in seconds |
| `bedrock.apiKey` | Empty | Deprecated. Use **Manage API Key**. |

Both timeouts accept 1–3600 seconds. Each local health request has a three-second limit.

</details>
