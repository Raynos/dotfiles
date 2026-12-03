# agent-browser

Official Vercel browser CLI plus its version-matched skill. Headless by default.

```sh
./agent-browser/install.sh
agent-browser skills get core
agent-browser --session my-task open https://example.com
agent-browser --session my-task snapshot -i
agent-browser --session my-task close
```

The installer uses the pin in `version` with `pnpm add -g`, so switching nvm
versions keeps the command available in pnpm's global bin (`~/Library/pnpm` on
macOS). It installs Chrome for Testing and links the managed config to
`~/.agent-browser/config.json`, which runs Chrome headless and muted
(`"args": "--mute-audio"`; Jake, 2026-11-13). A `--args` or `AGENT_BROWSER_ARGS`
override must keep `--mute-audio`; the Chromium guard hook refuses one that
drops it. The canonical skill in `agents/skills/agent-browser` is linked into
`~/.agents/skills` (including Codex) and `~/.claude/skills`. Use a distinct
named session for each task.

Agent pages draw at most 30 fps by default (`fps-cap.js`, rendered by the
installer into `/Users/Shared/agent-browser/fps-{30,60}.js`; config.json loads
the 30). Pick the rate when the session opens; a running session keeps its
rate, so `close` it first:

```sh
agent-browser --session t open URL                       # 30 fps, the default
AGENT_BROWSER_INIT_SCRIPTS=/Users/Shared/agent-browser/fps-60.js \
  agent-browser --session t open URL                     # 60 fps
```

There is no 120: headless Chrome draws at most 60 frames a second, whatever
the flags (`--disable-frame-rate-limit`, `--disable-gpu-vsync`, Chrome for
Testing and Playwright's headless shell; measured 2026-12-03). For a 120 fps
check, measure the frame's cost instead: 8.3 ms or less fits 120.

The skill was fetched from `vercel-labs/agent-browser`, tag `v0.37.1`, commit
`72007a6788d863611b23bed0b59d0d659c638d8e`, path `skills/agent-browser`, using
the Codex skill installer. Its discovery stub loads current instructions from
`agent-browser skills get core`. Upstream license: Apache-2.0 (see `LICENSE`).
Update the version pin, refresh the upstream skill if needed, and rerun the
installer. Never add browser profiles, auth state, sockets, caches or recordings
to dotfiles.

For a project-local discovery link, point `.agents/skills/agent-browser` and
`.claude/skills/agent-browser` at the canonical skill and exclude those personal
links in that checkout's `.git/info/exclude`. No game dependency is required.
