#!/usr/bin/env bash
#
# Run the team board on the Mac mini: `vb serve` from @vercel/board as a
# launchd agent, behind `tailscale serve` on port 4443. People on the
# tailnet (and anyone the mini is shared with) reach it at
# https://mini.tailb7b388.ts.net:4443/api/board as their Tailscale login;
# on the mini itself it is http://127.0.0.1:4100/api/board. 443 stays free.
#
# Only the mini runs it (LocalHostName Jakes-Mac-Mini); everywhere else
# this prints a skip line and loads nothing. The data (SQLite and files)
# lives in ~/.local/share/board.
#
# Usage: ./board/install.sh
# Restart: launchctl kickstart -k gui/$(id -u)/dev.dotfiles.board
# Remove: launchctl bootout gui/$(id -u)/dev.dotfiles.board
#         tailscale serve --https=4443 off
#
set -euo pipefail

BOARD_HOST=Jakes-Mac-Mini
TS_NAME=mini.tailb7b388.ts.net
TS_PORT=4443
PORT=4100

if [ "$(uname)" != "Darwin" ]; then
  echo "skip  board: macOS only"
  exit 0
fi
HOST="$(scutil --get LocalHostName 2>/dev/null || true)"
if [ "$HOST" != "$BOARD_HOST" ]; then
  echo "skip  board: runs on $BOARD_HOST only (this is ${HOST:-unknown})"
  exit 0
fi

# vb and the node beside it, by full path: launchd has no nvm on PATH.
VB="${BOARD_VB:-$(command -v vb || true)}"
if [ -z "$VB" ]; then
  for candidate in "$HOME"/.nvm/versions/node/*/bin/vb; do
    [ -e "$candidate" ] && VB="$candidate"
  done
fi
if [ -z "$VB" ] || [ ! -e "$VB" ]; then
  echo "warn  board: no vb under ~/.nvm (npm i -g @vercel/board)" >&2
  exit 1
fi
NODE="$(dirname "$VB")/node"
TAILSCALE="$(command -v tailscale || echo /opt/homebrew/bin/tailscale)"
DATA="$HOME/.local/share/board"
LOG="$HOME/Library/Logs/board.log"
mkdir -p "$DATA" "$(dirname "$LOG")"

LABEL=dev.dotfiles.board
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
TMP="$(mktemp)"
cat >"$TMP" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$VB</string>
    <string>serve</string>
    <string>--no-open</string>
    <string>--port</string><string>$PORT</string>
    <string>--dir</string><string>$DATA</string>
    <string>--tailscale</string><string>$TS_NAME:$TS_PORT</string>
  </array>
  <key>WorkingDirectory</key><string>$DATA</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(dirname "$VB"):/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST
mkdir -p "$(dirname "$PLIST")"
if cmp -s "$TMP" "$PLIST" && launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
  rm -f "$TMP"
  echo "ok    launchd $LABEL"
else
  launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
  mv "$TMP" "$PLIST"
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  echo "load  launchd $LABEL"
fi

# tailscale serve keeps its config across restarts; set it once.
if "$TAILSCALE" serve status 2>/dev/null | grep -q "$TS_NAME:$TS_PORT"; then
  echo "ok    tailscale serve :$TS_PORT"
else
  "$TAILSCALE" serve --bg --https="$TS_PORT" "http://127.0.0.1:$PORT"
  echo "set   tailscale serve :$TS_PORT -> 127.0.0.1:$PORT"
fi
