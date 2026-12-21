#!/usr/bin/env bash
#
# Install the code standard in this folder for every agent on this machine.
#
# AGENTS.md here is the one global rules file. Claude Code and Codex get it,
# and the hooks, through their own installers:
#   ../claude/CLAUDE.md -> ../taste/AGENTS.md   (~/.claude/CLAUDE.md)
#   ../codex/AGENTS.md  -> ../taste/AGENTS.md   (~/.codex/AGENTS.md)
#   ../claude/settings.managed.json and ../codex/hooks.json name the hooks.
# This script does the parts no other installer owns:
#   ~/.config/taste             -> this folder, the stable path hooks refer to
#   ~/.cursor/rules/taste.mdc   generated: Cursor rules need front matter, so
#                               it is a copy. Re-run after editing AGENTS.md.
#   ~/.cursor/hooks.json        two entries merged in; the rest is left alone
#   git core.hooksPath (global) -> git/hooks, which runs my check and then the
#                               repository's own hook
#   ~/.config/husky/init.sh     -> git/front-run.sh, for husky repositories
#
# Idempotent: re-run any time. Nothing that is already set by something else
# is replaced; the script says what it skipped.
#
# Usage: ./install.sh
#
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LINK="$HOME/.config/taste"
CURSOR_RULE="$HOME/.cursor/rules/taste.mdc"
CURSOR_HOOKS="$HOME/.cursor/hooks.json"
GIT_HOOKS="$LINK/git/hooks"
# Where husky's runner looks for it.
HUSKY_INIT="${XDG_CONFIG_HOME:-$HOME/.config}/husky/init.sh"

if [ -L "$LINK" ] && [ "$(readlink "$LINK")" = "$REPO_DIR" ]; then
  echo "ok    ${LINK#"$HOME"/}"
elif [ -e "$LINK" ] && [ ! -L "$LINK" ]; then
  echo "skip  ${LINK#"$HOME"/} exists and is not a symlink; move it away and re-run"
  exit 1
else
  mkdir -p "$(dirname "$LINK")"
  ln -sfn "$REPO_DIR" "$LINK"
  echo "link  ${LINK#"$HOME"/} -> ${REPO_DIR#"$HOME"/}"
fi

if [ -d "$HOME/.cursor" ]; then
  mkdir -p "$(dirname "$CURSOR_RULE")"
  {
    printf '%s\n' '---' 'description: How I want code written, in every repo' 'alwaysApply: true' '---' ''
    cat "$REPO_DIR/AGENTS.md"
  } > "$CURSOR_RULE.tmp"
  if [ -f "$CURSOR_RULE" ] && cmp -s "$CURSOR_RULE.tmp" "$CURSOR_RULE"; then
    rm -f "$CURSOR_RULE.tmp"
    echo "ok    ${CURSOR_RULE#"$HOME"/}"
  else
    mv -f "$CURSOR_RULE.tmp" "$CURSOR_RULE"
    echo "write ${CURSOR_RULE#"$HOME"/}"
  fi

  # Merged entry by entry: other tools keep their own hooks in this file.
  python3 - "$CURSOR_HOOKS" "$LINK/hooks" <<'PY'
import json, os, sys

path, hooks = sys.argv[1], sys.argv[2]
wanted = {
    "preToolUse": {"command": f"python3 '{hooks}/guard-one-function-file.py'", "matcher": "Write", "failClosed": False},
    "beforeShellExecution": {"command": f"python3 '{hooks}/guard-pr-create.py'", "matcher": "gh\\s+pr\\s+create",
                             "failClosed": False},
}
config = {"version": 1, "hooks": {}}
if os.path.exists(path):
    with open(path) as f:
        config = json.load(f)
added = []
for event, entry in wanted.items():
    entries = config.setdefault("hooks", {}).setdefault(event, [])
    if not any(existing.get("command") == entry["command"] for existing in entries):
        entries.append(entry)
        added.append(event)
if added:
    with open(path, "w") as f:
        f.write(json.dumps(config, indent=2) + "\n")
print(("merge " if added else "ok    ") + ".cursor/hooks.json" + (" (" + ", ".join(added) + ")" if added else ""))
PY
else
  echo "skip  Cursor rule and hooks (no ~/.cursor)"
fi

# The global hooks path replaces .git/hooks in every repository that has no
# hooks path of its own, so it is set only once the dispatcher is in place.
current="$(git config --global --get core.hooksPath || true)"
# A hooks path set for the whole machine would stop running: the dispatcher
# only goes on to the repository's own hooks.
system="$(git config --system --get core.hooksPath 2>/dev/null || true)"
if [ ! -x "$GIT_HOOKS/pre-commit" ]; then
  echo "skip  git core.hooksPath (no dispatcher at ${GIT_HOOKS#"$HOME"/})"
elif [ "$current" = "$GIT_HOOKS" ]; then
  echo "ok    git core.hooksPath"
elif [ -n "$current" ] || [ -n "$system" ]; then
  echo "skip  git core.hooksPath is already ${current:-$system}; it is not replaced"
else
  git config --global core.hooksPath "$GIT_HOOKS"
  echo "set   git core.hooksPath -> ${GIT_HOOKS#"$HOME"/}"
fi

if [ -L "$HUSKY_INIT" ] && [ "$(readlink "$HUSKY_INIT")" = "$LINK/git/front-run.sh" ]; then
  echo "ok    ${HUSKY_INIT#"$HOME"/}"
elif [ -e "$HUSKY_INIT" ] || [ -L "$HUSKY_INIT" ]; then
  echo "skip  ${HUSKY_INIT#"$HOME"/} exists; add this line to it:  . \"\$HOME/.config/taste/git/front-run.sh\""
else
  mkdir -p "$(dirname "$HUSKY_INIT")"
  ln -s "$LINK/git/front-run.sh" "$HUSKY_INIT"
  echo "link  ${HUSKY_INIT#"$HOME"/} -> ${LINK#"$HOME"/}/git/front-run.sh"
fi

echo "Done."
