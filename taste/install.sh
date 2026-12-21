#!/usr/bin/env bash
#
# Install the code standard in this folder for every agent on this machine.
#
# AGENTS.md here is the one global rules file. Claude Code and Codex get it
# through their own installers, which link repo-internal symlinks:
#   ../claude/CLAUDE.md -> ../taste/AGENTS.md   (~/.claude/CLAUDE.md)
#   ../codex/AGENTS.md  -> ../taste/AGENTS.md   (~/.codex/AGENTS.md)
# This script does the parts no other installer owns:
#   ~/.config/taste            -> this folder, the stable path hooks refer to
#   ~/.cursor/rules/taste.mdc  generated: Cursor rules need front matter, so
#                              it is a copy. Re-run after editing AGENTS.md.
#
# Idempotent: re-run any time.
#
# Usage: ./install.sh
#
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LINK="$HOME/.config/taste"
CURSOR_RULE="$HOME/.cursor/rules/taste.mdc"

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
else
  echo "skip  Cursor rule (no ~/.cursor)"
fi

echo "Done."
