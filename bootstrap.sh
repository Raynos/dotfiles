#!/usr/bin/env bash
cd "$(dirname "${BASH_SOURCE}")"
git pull origin master
# NOTE: .config/herdr-app/ and .config/htop/ are excluded because they are
# symlink-managed by .config/install.sh, not copy-managed. rsync transfers a regular file by renaming
# a temp into place, which would replace a symlink back into this repo (e.g.
# ~/.config/herdr-app/keys.json) with a real copy — silently un-tracking it and
# reintroducing drift. Run ./.config/install.sh instead.
#
# pnpm/ is excluded for the same reason: pnpm/install.sh symlinks the managed
# global rc into pnpm's globalconfig path (Library/Preferences on macOS).
#
# Deliberately scoped to those two, NOT all of .config/: .config/terminator/config is
# still copy-managed and must keep being rsynced. ("install.sh" below is
# unanchored, so it already keeps .config/install.sh out of ~.)
function doIt() {
	rsync --exclude ".git/" \
    --exclude ".gitignore" \
    --exclude ".DS_Store" \
    --exclude ".config/herdr-app/" \
    --exclude ".config/htop/" \
    --exclude "pnpm/" \
    --exclude "agent-browser/" \
    --exclude "ccstatusline/" \
    --exclude "cursor/" \
    --exclude "iterm2/" \
    --exclude "macos.sh" \
    --exclude "macos-headless.sh" \
    --exclude "Brewfile" \
    --exclude "bootstrap.sh" \
    --exclude "README.md" \
    --exclude "TODO.md" \
    --exclude "HANDOFF.md" \
    --exclude "init.sh" \
    --exclude "install.sh" \
    --exclude "ubuntu.sh" \
    --exclude "ubuntu-wallpaper.jpg" \
    -av --no-perms . ~

	runInstallers
}

# rsync only copies files into ~. It cannot create the symlinks into ~/.claude,
# ~/.codex, ~/.grok and ~/.config, merge the managed subset of settings.json, or sync
# plugins — that is what the per-tool installers do. Nothing used to call them,
# so a fresh machine following the README got every dotfile and none of the
# agent tooling, silently: no hooks, no statusline, no Herdr app config.
#
# Each installer is idempotent (they print "ok" for anything already linked), so
# re-running on every bootstrap is cheap. Failures are reported and stepped over
# rather than propagated, because bootstrap.sh is meant to be SOURCED — an
# unguarded non-zero exit out of a `set -e` installer would kill the
# interactive shell that sourced this.
function runInstallers() {
	local installer
	for installer in dcg/install.sh .config/install.sh agent-browser/install.sh ccstatusline/install.sh herdr-gitview/install.sh claude/install.sh codex/install.sh grok/install.sh omp/install.sh agents/install.sh pnpm/install.sh cursor/install.sh iterm2/install.sh tailscale/install.sh board/install.sh disk/install.sh; do
		if [ ! -x "$installer" ]; then
			echo "skip (not executable): $installer"
			continue
		fi
		echo ""
		echo "Running $installer"
		if ! "./$installer"; then
			echo "warn: $installer failed — continuing"
		fi
	done
}

if [ "$1" == "--force" -o "$1" == "-f" ]; then
	doIt
else
	read -p "This may overwrite existing files in your home directory. Are you sure? (y/n) " -n 1
	echo
	if [[ $REPLY =~ ^[Yy]$ ]]; then
		doIt
	fi
fi
unset doIt runInstallers
source ~/.bash_profile
