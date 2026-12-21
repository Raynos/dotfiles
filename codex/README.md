# Codex tooling

Curated personal Codex configuration, parallel to `../claude/`. Run
`./install.sh` to link hooks and safety rules, apply the managed scalar
defaults, and install/check the shared tool capability inventory.

## What is managed

- `hooks.json` — the PreToolUse guards shared with Claude Code: `dcg`, `guard-chrome-keychain.py` and
  `guard-rm.py` (the scripts live in `../claude/hooks/`), and the two
  code-standard guards in `../taste/hooks/`. The session
  label reminder and `auto-deny.sh` stay Claude-only;
  the reasons are in `../agents/parity.json`.
- `rules/safety.rules` — Codex execpolicy refusals, generated with Claude's
  `permissions.deny` from `../agent-common/safety.json` by repo-kit's
  `scripts/agent-policy.mjs`. Edit the spec, not either output.

`node <repo-kit>/scripts/agent-parity.mjs --global --strict` checks
`~/.claude` against `~/.codex` and `~/.agents`; one-sided items are accepted
in `../agents/parity.json`. Changing a hook's text changes Codex's trust hash:
open `codex` once and choose "Trust all and continue".
Hook commands use `$HOME`, never a literal home path, so the same file works
for every user.
- `config.managed.toml` — model and permission defaults. `approval_policy =
  "never"` plus `sandbox_mode = "danger-full-access"` intentionally mirrors
  the approved Claude Code bypass-permissions behavior. It also enables the
  experimental structured `request_user_input` tool and passes the launching
  process's exported environment to commands through
  `shell_environment_policy.inherit = "all"` and
  `ignore_default_excludes = true`. `features.daemon_auto_start = false`
  disables automatic startup of the shared app-server daemon.
- `../agent-common/tooling.json` — Context7, Playwright, Chrome DevTools, and
  Browser Use capability intent.

## What remains native or runtime-owned

`~/.codex/config.toml` also contains project trust, marketplace locations,
plugin state, and OAuth-related data. The installer updates only the declared
top-level scalar settings and declared table sections; it never replaces the
file. App-owned subtables, including `shell_environment_policy.set`, remain
intact. OAuth, session data, plugin caches, and project trust records are never
versioned.

Export variables before starting a new CLI session, for example run
`export MY_FLAG=1` and then `codex`. With no shared daemon running, CLI
sessions execute locally and inherit the launching terminal's variables,
such as herdr-core's `HC_TERMINAL_ID`. No shell alias or command wrapper is
installed. Under herdr-core always run `codex --no-daemon` (the Herdr app's
launcher already does): a shared daemon would give later sessions the first
terminal's identity and stop with it.

Disabling automatic startup does not bypass a daemon that is already running.
Use `codex --no-daemon` or `codex --no-daemon resume <session-id>` to bypass
one. To restore the plain `codex` behavior, inspect its sessions with
`codex agents`, then stop it with `codex app-server daemon stop` when it is
safe to interrupt them. The shared-daemon environment issue and workaround
are tracked in [Codex #24638](https://github.com/openai/codex/issues/24638)
and [Herdr #4649](https://github.com/herdrdev/herdr/issues/4649).

The footer status line is an MCP provider, `statusline/statusline.py`,
selected by `[tui] status_line_provider` in `config.managed.toml`. It draws
Claude's ccstatusline bar in Codex: thread name, then model + effort |
context used | cost | branch, in the same colors. Codex reports a dollar
cost only to Enterprise workspaces, so the provider estimates it with
`ccusage codex session --id <thread>` (API list prices) in the background.
The provider retries a failed renderer once on the same request. If rendering
still fails, it shows the model name and tries again after five seconds.
It restarts the renderer when `statusline.py` changes, so edits reach a
long-lived daemon, and it never answers a read with an error: one error
stops Codex reading until `/statusline` is reselected.
Check `~/.codex/log/dotfiles-statusline.log` for starts, exits and errors.
If Codex closes the provider itself, restart the Codex session to reconnect.
`[tui] status_line` is the built-in fallback; `/statusline` switches
between them. Codex has no `Notification` lifecycle hook, and
`set-label.sh` labels remain Claude-specific. Herdr needs no hook: Codex
reports its own state to
herdr-core (`hc get <t>` shows `status.app=codex`).

Run `node ../agent-common/sync-agent-tooling.mjs check` to detect a missing
capability. `export` refreshes the credential-free Codex MCP commands in the
manifest, while preserving its capability descriptions and Claude adapters.
`install` adds missing declared Codex MCP servers and plugins, but never
removes configuration or copies private plugin or authentication state. The
check treats the declared Claude plugins and Codex MCP/plugin adapters as
equivalent capabilities.
