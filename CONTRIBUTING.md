# Development / 开发维护

Linux or Windows x64 with Node.js (24 recommended), Python 3 and VS Code. Use your own official Codex CLI login for actual inference; the unit tests are local and do not call a model.

## Source layout
- `tests/`: Python, Node and VS Code activation tests.
- `assets/`: extension icon.
- `scripts/`: bilingual VSIX packaging.
- `src/`: runtime source; `extension.js` UI/controller, `router.py` rule classifier, `core.js` CLI arguments and safety boundaries, `chats.js` local chats, `context.js` native compaction, `token-saver.js` / `context-mode-bridge.js` optional restricted token-saving integration.
- `localization/en-US.json`: exact-text English translations. Update this alongside Chinese UI strings. The build fails if an English translation is missing. Keep bilingual routing regexes and punctuation delimiters intact.
- `downloads/`: versioned public VSIX downloads. Do not overwrite previously published packages.
- `dist/`: local output (ignored).

## Build and test
On Linux use `python3` for the Python commands below. From the repository root (use the installed Python/Node executable if not on PATH):

```powershell
python -m unittest discover -s tests
npm test
python scripts/package_vsix.py
```

Both VSIX files and SHA256SUMS.txt are written under dist/. Use the VS Code Install from VSIX command in a clean test profile to validate activation. Both language variants share the same extension ID. Do not install both simultaneously; choosing another variant replaces the current one.

For each release update the package version, document changes in both README files, run tests, verify actual VS Code activation and review all staged content before GitHub publication. Do not use a real engineering repository for initial write-mode tests.

Licensing: published source is visible; no open-source license has been selected yet. Do not imply MIT or other license grants without the maintainer's decision.
