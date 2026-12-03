#!/usr/bin/env bash
# PreToolUse(Bash) for Claude Code and Codex: the agent yields the CPU to the UI.
#
# On 2026-12-03 agents' vitest runs, Playwright shells and agent-browser Chromes
# drove an 18-core MacBook to load 50 and Herdr's scrolling and typing lagged.
# This renices the agent process (the first `claude` or `codex` above this hook)
# and everything it has started to nice 10. Children inherit it, so every test,
# build and browser the agent starts later runs below the apps a person is using
# and only takes the cores they leave free. Nothing runs slower on an idle Mac.
#
# Cheap and idempotent: once the agent is niced it only reads one `ps` line.
# Escape hatch for a run that must be full speed: AGENT_FULL_SPEED=1 in the
# agent's environment. Never blocks, never prints: a hook must not break a session.

NICE=10
[ "${AGENT_FULL_SPEED:-}" = 1 ] && exit 0

agent=""
p=$PPID
for _ in 1 2 3 4 5 6 7 8; do
  [ -z "$p" ] || [ "$p" -le 1 ] && break
  name=$(basename "$(ps -o comm= -p "$p" 2>/dev/null)" 2>/dev/null)
  case "$name" in claude | codex | codex-*) agent=$p; break ;; esac
  p=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')
done
[ -n "$agent" ] || exit 0

now=$(ps -o nice= -p "$agent" 2>/dev/null | tr -d ' ')
[ -n "$now" ] && [ "$now" -ge "$NICE" ] && exit 0

tree() {
  echo "$1"
  for c in $(pgrep -P "$1" 2>/dev/null); do tree "$c"; done
}
for pid in $(tree "$agent"); do
  renice -n "$NICE" -p "$pid" >/dev/null 2>&1
done
exit 0
