# Changelog

## 0.5.1

- Detect stale model settings after Restart Extensions and offer a window reload before migration or model edits.

## 0.5.0

- Enable Python UTF-8 mode and UTF-8 streams for uv and LiteLLM on Windows, macOS and Linux.
- Separate dependency preparation from local startup with configurable timeouts, progress and cancellation.
- Add filtered provider logs, retry actions and copyable diagnostics.
- Document installation, provider setup, credentials and troubleshooting.

## 0.4.0

- Group providers, search hidden model IDs and show friendly names in the picker and status bar.
- Add model editing, custom names, region choices, key replacement and LiteLLM health and restart controls.

## 0.3.1

- Show only configured LiteLLM models in the provider and region menus.

## 0.3.0

- Add configurable Bedrock Runtime models through LiteLLM.

- Show platform-specific uv installation choices and support per-model Bedrock regions.

## 0.2.0

- Add Amazon Ergo via local LiteLLM and optional uv setup.
- Migrate saved Bedrock keys to IDE SecretStorage with legacy fallback.

## 0.1.0

- Initial release: switch Claude Code between Claude Subscription and AWS Bedrock models via status bar and Command Palette.
