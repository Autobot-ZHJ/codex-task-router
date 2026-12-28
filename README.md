# Codex Task Router 0.5.2

An independent Windows and Linux VS Code extension for task-based routing to the official OpenAI Codex CLI. This project is **not affiliated with or endorsed by OpenAI or Microsoft**.

[简体中文说明](README.zh-CN.md) · [Download releases](https://github.com/Autobot-ZHJ/codex-task-router/releases)

## Downloads

Choose one VSIX from [0.5.2 downloads and SHA-256 checksums](https://github.com/Autobot-ZHJ/codex-task-router/tree/main/downloads/v0.5.2). Both languages share the same extension ID.

## Features

- Local, deterministic model routing and independent automatic/manual reasoning effort (Low, Medium, High, Extra High). The configured model IDs must be available to your Codex account.
- Persistent, separate chats with model/effort selection, live chat reader, Markdown and code highlighting.
- Real subscription quota and reset times, per-chat token statistics and configurable quota protection.
- Native Codex context usage and manual compaction; automatic compaction status when detected. Local chat history is retained. Cross-folder sessions cannot be manually compacted.
- Read-only by default; explicit approval for Git, non-Git and scoped cross-folder edits. Dirty Git worktrees are supported; existing changes are never automatically stashed, reset, staged or committed.
- Optional RTK and restricted Context Mode text indexing/search, enabled by default. Tools are detected locally; no new provider or paid API service is required.

## Linux setup

Install Git, Python 3 and the official Codex CLI, then run `codex login` as your normal user. Install one VSIX in desktop VS Code. Both variants passed activation, panel and log tests on Ubuntu 26.04.1 under WSL 2. Linux CLI authentication and live model calls remain untested.

Python defaults to `python3`. Set `codexTaskRouter.codexPath` in User Settings to the absolute executable path reported by `command -v codex` if auto-detection fails. Codex and optional RTK and Node are checked in `~/.local/bin`, `/usr/local/bin` and `/usr/bin`. Optional Context Mode uses `~/.local/share/ContextMode/node_modules/context-mode/server.mjs`. Use case-sensitive absolute paths and quote paths containing spaces or punctuation. Start in read-only mode.

## Setup (Windows x64)

1. Install [VS Code](https://code.visualstudio.com/), Python 3 and the [official Codex CLI](https://github.com/openai/codex). Git is needed for Git operations.
2. Sign in to Codex with your own account. Confirm the CLI works and that your account has access to the configured models. Do not share API keys or account credentials.
3. In VS Code, run **Extensions: Install from VSIX...** from the command palette and select your downloaded VSIX. Reload the window.
4. Open Settings and configure **Codex Task Router: Python Path** (the actual Python executable; the default is `python`) and **Codex Task Router: Codex Path** (absolute path to the native Windows `codex.exe`, not a .cmd wrapper). The default Codex path expects a user-local AgentCliRender installation. For a standard install set your own native executable explicitly.
5. Open a trusted test folder, then click the **Codex Router** activity icon or run **Codex Router: Open automatic model routing panel**. Enter a request, preview the route, and run in read-only mode first. Ctrl+Enter runs your task.

## Optional token-saving tools

Install [RTK](https://github.com/rtk-ai/rtk) and [Context Mode](https://github.com/mksglu/context-mode) from their official repositories. This release detects RTK at `%LOCALAPPDATA%\Programs\RTK\rtk.exe`, Node at `%LOCALAPPDATA%\Programs\AgentCliRender\node.exe`, and the Context Mode server at `%LOCALAPPDATA%\Programs\ContextMode\node_modules\context-mode\server.mjs` (Node version must satisfy the package requirements). If not found, the extension continues normally. These tools are not bundled. The checkbox is independent of write permissions; restricted Context Mode only indexes authorized text and searches a per-chat cache; arbitrary execution and path/URL indexing are disabled. Global Codex plugins remain separate.

## Security and limitations

- Keep the native Codex sandbox enabled. Only use trusted workspaces. Model inference uses OpenAI; local routing itself makes no classification model request.
- Write approval is scoped to the current task/authorized folders. Cross-folder mode recognizes absolute paths and open workspaces; it does not provide unrestricted disk access. Quote paths containing spaces.
- Existing Codex configuration/MCP is opt-in in write modes. Third-party MCP tools may have independent permissions or external side effects. Trust only configurations you need.
- No automated commits, pushes, stash/reset/clean, or backups. Back up important files, especially non-Git files. Inspect diffs and run tests before relying on edits.
- The extension's local conversation records and optional text cache remain on your machine; normal Codex inference may transmit prompts and task context to OpenAI.
- Quota and context usage depend on native Codex telemetry; unavailable data is shown as unknown. Token savings vary by workload and installed tools.
- Tested on Windows with Codex CLI 0.179.0. CLI/model availability can change. This is an experimental independent extension; start with a disposable test project.

## Feedback

Report reproducible issues through GitHub Issues. Include the extension version, operating system, CLI version and sanitized logs only. Never attach secrets, private projects or full conversation logs.

## Development
See [development and release workflow](CONTRIBUTING.md).
