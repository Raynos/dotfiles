#!/usr/bin/env bash
#
# List reclaimable disk space every Sunday at 09:00 on the Mac mini: `cleanup-disk` as a launchd agent.
# Always the dry run, so it deletes nothing. The log holds the latest list only.
#
# Usage: ./disk/install.sh
# Run now: launchctl kickstart gui/$(id -u)/dev.dotfiles.cleanup-disk
# Remove: launchctl bootout gui/$(id -u)/dev.dotfiles.cleanup-disk
#
set -euo pipefail

if [ "$(uname)" != "Darwin" ]; then
  echo "skip  disk: macOS only"
  exit 0
fi
HOST="$(scutil --get LocalHostName 2>/dev/null || true)"
if [ "$HOST" != "Jakes-Mac-Mini" ]; then
  echo "skip  disk: runs on Jakes-Mac-Mini only (this is ${HOST:-unknown})"
  exit 0
fi

LABEL=dev.dotfiles.cleanup-disk
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/cleanup-disk.log"
mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
TMP="$(mktemp)"
cat >"$TMP" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-c</string>
    <string>{ date; df -h /System/Volumes/Data; "$HOME/bin/cleanup-disk"; } &gt;"$LOG" 2&gt;&amp;1</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Weekday</key><integer>0</integer>
    <key>Hour</key><integer>9</integer>
    <key>Minute</key><integer>0</integer>
  </dict>
</dict>
</plist>
PLIST
if cmp -s "$TMP" "$PLIST" && launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
  rm -f "$TMP"
  echo "ok    launchd $LABEL"
else
  launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
  mv "$TMP" "$PLIST"
  if launchctl print "gui/$(id -u)" >/dev/null 2>&1; then
    launchctl bootstrap "gui/$(id -u)" "$PLIST"
    echo "load  launchd $LABEL"
  else
    # Over SSH with nobody logged in at the screen there is no gui domain; launchd loads the file at login.
    echo "wait  launchd $LABEL: loads when you next log in at the screen"
  fi
fi
