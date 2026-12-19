# Agent rules

## Locked behavior

A failing journey, scenario test or surface check means the change is wrong. Fix the change.
Never edit, record or regenerate a locked file without the owner's explicit approval for that file.
Ask, and name the file and the difference.

Locked paths:

- `test/journeys/**`
- `test/surface/**`
- `test/contracts/**`
- `test/budget*`
- `.github/**`
- `CODEOWNERS`
- The lock itself: `.claude/settings.json`, `.claude/hooks/**`, `test/lock/**`

How the lock works:

| Layer | What it does |
|---|---|
| `.claude/hooks/lock.mjs` | A `PreToolUse` hook. It refuses Edit, Write, MultiEdit and NotebookEdit on locked paths. It refuses Bash commands that contain `journey record`, `surface --write` or `UPDATE_GOLDEN`, or that write into locked paths. |
| `.github/CODEOWNERS` | A change to a locked path needs the owner's review. |
| `.github/workflows/gate.yml` | The `gate` job passes only when every test job passes. |
| `docs/ruleset.json` | The branch ruleset for the default branch: pull request, `gate`, code owner review, no bypass. |

The hook only stops an agent early. The code owner review is the real lock.
Test the hook with `node --test test/lock/lock.test.mjs`.
