# Claude Code tooling

Curated, hand-authored Claude Code config that lives in `~/.claude`. The repo
holds the real files; `install.sh` symlinks them into `~/.claude` so live edits
flow straight back into git — nothing drifts or gets lost.

## Install (on any machine)

```bash
./install.sh          # symlinks the curated files into ~/.claude
```

Idempotent and safe: an existing real file at a target path is moved into a
timestamped `~/.claude/.dotfiles-backup-*` dir before the symlink is made.
Runtime state in `~/.claude` is never touched.

## What's tracked

| Item                       | What it is                                              |
| -------------------------- | ------------------------------------------------------- |
| `settings.managed.json`    | The subset of `settings.json` this repo owns (merged, not linked) |
| `set-label.sh`             | Sets the status-line goal label (+ Herdr tag)           |
| `session-label-remind.sh`  | `UserPromptSubmit` hook: nudge to refresh a stale label |
| `statusline.sh`            | Status-line goal + usage cache; the first widget of [ccstatusline](../ccstatusline/settings.json) |
| `statusline-chain.sh`      | Runs ccstatusline inside repos whose own `statusLine` overrides ours (depscan); `CLAUDE_STATUSLINE_CHAIN` points at it |
| `usage-log.sh`             | Hourly cron (`17 * * * *`, symlinked to `~/.claude/usage-log.sh`): appends OpenUsage limits per account + the active login email to `~/.claude/usage-log/<ISO week>.jsonl` |
| `hooks/guard-one-function-file.py` | `PreToolUse` (Write) hook: refuses a new JS/TS file of 60 lines or fewer whose whole runtime content is one exported function; the helper goes in the module that owns its types or callers. Tests, configs, framework-routed files, scratch and git-ignored paths pass. Hatch: `--allow <path> "<file considered, why it cannot hold the code>"`; blocks and allowances are logged to `~/.claude/one-function-file.log` |
| `hooks/guard-pr-create.py` | `PreToolUse` (Bash) hook on `gh pr create`: blocks while the branch adds a one-function file (same check as above, however the file was made), or adds source with no review against the code standard recorded (`--reviewed "<what it found, what changed>"` / `--skip-review "<why>"`, run in the repo). The review check is on only where `~/.claude/skills/jake-code-standard/standard.md` exists. Log: `~/.claude/pr-gate.log` |
| `skills/herdr/`            | `herdr` skill: points at `hc --skill`, `herdr-app --skill` |
| `skills/token-optimize-plan/` | Rates a plan's rows: Opus or Sonnet, high or medium effort. Read-only report; runs forked on Opus high |
| `mods/inline-images/`      | Claude Code mod: draws images sent with `SendUserFile` as pictures under their `[image]` row (kitty graphics, e.g. Herdr). Not linked: loaded in place via `CLAUDE_CODE_PLUGIN_DIRS` in `settings.managed.json`. macOS only (`sips`); PNG thumbnails cached in `/private/tmp/claude-inline-images/` |

### Why `settings.json` is merged, not symlinked

Claude Code rewrites `settings.json` itself whenever you switch model, toggle a
plugin, or change notification channel — and it writes atomically, so a
`rename()` lands on the path and *replaces* a symlink rather than writing
through it. This is not theoretical: `install.sh` had to re-link `settings.json`
on 2026-07-05 and again on 2026-07-09, and each re-link silently moved the
app's edits into a backup dir. The file also carried `skip-worktree` in the
index, so `git status` never showed the drift.

So the repo owns a subset of top-level keys in `settings.managed.json` —
`permissions`, `hooks`, `statusLine`, `extraKnownMarketplaces`,
`skipDangerousModePermissionPrompt`, `cleanupPeriodDays`, `model`,
`effortLevel`, `askUserQuestionTimeout`, `tui`, `theme`,
`preferredNotifChannel`, `attribution` (`commit: ""`: Claude Code's trailer is
fixed text and would sign every commit as one model; the SessionStart hook
`hooks/commit-trailer-rule.sh` asks each model for `Assisted-by: Claude:<its own
model ID>` instead, the form the repos' commit-msg hooks check), `env` (which sets
`CLAUDE_CODE_AUTO_COMPACT_WINDOW=400000`, so every session and subagent compacts
at 400k tokens instead of near 1M; `.bash_profile` exports the same value,
change both together) — and `scripts/apply-managed-settings.mjs` merges just
those into the live file, replacing each wholesale. Everything else
(`enabledPlugins`, `autoMode`, and any key the app adds later) stays app-owned
and is never touched. `--check` reports drift without writing.

Note that the preference keys **are** managed, so the app and the repo do fight
over them: switch model in-app and the next `install.sh` switches it back. The
fix is to edit `settings.managed.json`, not the live file.

`cleanupPeriodDays: 36500` (100 years, i.e. keep forever; Jake, 2026-11-18: "I
want to keep all the Claude and Code sessions forever") is load-bearing — it
sets how long `~/.claude/projects/**` transcripts survive, **including the
per-subagent `<session-id>/subagents/agent-*.jsonl` logs**, which are ~90% of
the bytes. Unset, Claude Code defaults to 30 days and silently deletes the rest.
Never set it to `0`: that disables transcript persistence rather than keeping
them.

The general rule this repo follows: **symlink directories and files only you
edit; merge files the app writes.**

## What's NOT tracked (deliberately)

Everything else in `~/.claude` is machine-local runtime state, not tooling, and
must never enter git: `.claude.json` (session/project state, auth),
`history.jsonl`, `projects/`, `sessions/`, `session-env/`, `shell-snapshots/`,
`todos/`, `tasks/`, `jobs/`, `backups/`, `cache/`, `daemon*`, `debug/`,
`file-history/`, `paste-cache/`, `stats-cache.json`, and installed plugin CODE
under `plugins/cache|marketplaces|data`.

`settings.local.json` is a tiny per-machine permission allowlist that Claude
rewrites automatically — left machine-local on purpose.

## Plugins — declarative sync (the VS Code model)

Claude Code has a headless plugin CLI (`claude plugin list/install`,
`claude plugin marketplace add`) — the exact analog of VS Code's
`code --list-extensions` / `code --install-extension`. So plugins sync the same
way VS Code extensions do in a dotfiles repo: **version the derived list, not
the install dir.**

- **`plugins.json`** — the committed list (marketplace `name`+`repo`, plugin
  `id`+`scope`), derived from the CLI. This is the source of truth.
- **`sync-plugins.sh`** — the two-way tool:

  ```bash
  ./sync-plugins.sh export     # snapshot installed plugins -> plugins.json (commit it)
  ./sync-plugins.sh diff       # preview what a fresh install would add
  ./sync-plugins.sh install    # add marketplaces + install every plugin in the list
  ```

`install.sh` runs `sync-plugins.sh install` automatically, so a fresh machine
gets the plugins after the symlinks. **After you add/remove a plugin, run
`./sync-plugins.sh export` and commit `plugins.json`** — that keeps the list
current (same discipline as re-exporting VS Code extensions).

What is *not* versioned: `~/.claude/plugins/` — the fetched plugin code plus a
churn-y `installed_plugins.json` state file (absolute paths, timestamps, git
SHAs). Reproduced from `plugins.json`, never committed. Project-scoped installs
(e.g. `frontend-design`) are tied to a project dir, so `install` lists but skips
them — install those from inside their project.
