# Codex Task Router maintenance

- This repository is the canonical source. Work on its own checkout; do not modify unrelated engineering projects or personal Codex configuration.
- Root JavaScript/Python and package.json are the canonical implementation (Chinese UI). localization/en-US.json maps exact Chinese text to English. Keep both variants consistent; retain Chinese and English routing keywords.
- Preserve native Codex sandbox, approval boundaries, user-config opt-in, precise cross-folder access, chat isolation and existing user edits. Never auto-commit, push, stash, reset or clean user projects from the extension.
- Token-saving adapters must not bypass native permissions, index credentials, or add arbitrary executable MCP tools. Keep optional tools optional.
- Run `python -m unittest test_router.py test_adaptive.py test_effort.py` and `npm test`, then `python package_vsix.py` before release. Verify both variants and review diffs.
- Build artifacts go in dist/. Do not commit local credentials, .codex state, chats, logs, caches, development backups, personalized paths, or private code.
- Release versions use package.json; publish both VSIX variants and checksums. Do not overwrite existing published releases. Push only reviewed changes with the user's authorization.
