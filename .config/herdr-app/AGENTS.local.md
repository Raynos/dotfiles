# This setup (Jake's)

Kept in `~/projects/dotfiles/.config/herdr-app/AGENTS.local.md` and linked
here by `.config/install.sh`. Edit the repo copy and commit it.

## Machines

- **MacBook** runs Jake's main window (`herdr-app`) and its own herdr-core.
- **Mac mini** (`mini`, `ssh mini`) runs herdr-core, which the MacBook's
  window reaches over SSH (`hc --on mini ...`). It may have its own window
  open too. `herdr-app` only talks to a window on the machine it runs on;
  with none open it fails, so use `hc`. Over non-interactive SSH,
  `herdr-app` and `hc` are in `~/.local/bin`, not on PATH.
- **Mini offline** (the window's machine is `mini-ts`): its spaces can't be
  closed. `space.close --id mini-ts/sp…` fails with "cannot reach mini-ts"
  (a Herdr bug, not reported yet, 2026-12-07). Only `hc machine rm mini-ts`
  drops them, and it drops all of the mini's spaces. Wake the mini, then
  close. Meanwhile `session-agents` puts its agents in a grey Offline
  section, and `sessions` leaves them out of the tab dot.

## Ours vs shipped

These are symlinks into `~/projects/dotfiles/.config/herdr-app/`; edit
the repo copy, commit, and relink a folder mod to reload it
(`rm ~/.config/herdr-app/mods/<name> && ~/projects/dotfiles/.config/install.sh`):

- `keys.json`, `layouts/main-folders.json` (the layout in use),
  `themes/vibe.json`, `themes/house.json`
- mods: `space-folders`, `github`, `github-button`, `two-pane-spaces`,
  `sessions`, `session-agents`, `session-picker`, `space-tabs` (the
  shipped `tabs` bar, cloned), `plans`, `plans-button`

Everything else (shipped layouts and mods, `settings.json`, state files) is
local to this machine. `bin/herdr-app-setup` in dotfiles checks the setup.

## Plans

`plans` shows the focused repo's plans as a slide-over on the right half:
every plans root, `docs/plans` and each person's `docs/plans-<folder>`
(meta's PLANS-BY-PERSON, `scripts/lib/plan-paths.mjs`), each plan tagged
with its person when there is more than one. Status first (actively
building, in progress, draft / review, parked); inside each, an outline:
its plans under a plain section header per saga, then "No saga". Rows done
and %, waiting on you or blocked. Saga headers are labels: no folding, no
page to click into (Jake, 2026-11-30). It reads the current tab: the
focused pane's repo if it has plans, else the first pane's that does. A saga is a `<NAME>-SAGA/` folder (meta
J446, J543): its main plan is the `*-master-PLAN.md` or the one whose State
says "saga master" (book-keeping, not listed). Only plan files in the repo
itself show: meta's `<NAME>-SAGA.md` pointers to other repos' sagas are not
followed (Jake, 2026-11-30). The Plans button in the tab bar
(`plans-button`), cmd-o and the palette open it. Its reading is
`mods/plans/parse.js`; check it without the window with
`node mods/plans/test.mjs <repo>` (or `--on mini '<repo>'`); it runs its
row-shape cases first (`--cases` runs only them). Never open it
in Jake's window to test.

## Moving a tab to another space

Herdr has no command for it. Drag a tab from the tab bar onto a space in
the sidebar (same machine only): `space-tabs` publishes the pressed tab as
`shared("tab.drag")` and `space-folders` does the move. By hand it's the
same steps: `herdr-app do terminal.park --terminal <t>` for each of the
tab's terminals, then `hc label <t> herdr.space=<new space>
herdr.tab=<old tab id>` (Herdr adopts them as a new tab; the programs keep
running), then `tab.rename` it. Relabelling a terminal that still has a
pane does nothing. Mod panes in the tab stay behind.

## Terminal labels we use

- `lifetime=long`: a bot that never ends. `session-agents` shows it with ∞
  and counts it apart from tasks. `hc label <t> lifetime=` clears it.
- `goal=<tag>`: the agent's current goal, written by Claude's
  `~/.claude/set-label.sh` and shown on `session-agents` rows when nobody
  named the tab.

## Agents

- Codex runs as `codex --no-daemon` (a shared daemon breaks hc identity).
  Started as plain `codex`, its commands run in the daemon, which carries
  the `HC_TERMINAL_ID` of whichever terminal first started it: helpers it
  starts name that terminal (often the shell beside it) as parent.
  `session-agents` counts a helper whose parent runs no agent as the child
  of the one Codex in that terminal's tab, so it still trees.
- `session-agents` puts a header per machine over its sections once the
  agents shown run on more than one. `space-folders` drops a remote
  machine's header while it has no space and no folder in the session; the
  New folder dialog's Where dropdown still reaches it.
- The old Herdr TUI (`herdr`) is retired; don't use it.

## Resuming Claude after a reboot

`hc keep` brings a lost terminal back as a bare shell, not the program.
`claude/hooks/herdr-session-label.sh` labels each Claude terminal with
`claude_session=<id>` and `claude_cwd=<folder>` (cleared on /exit), and
`herdr-resume` (`-n` to preview, or name terminals) types
`cd <folder> && claude --resume <id>` into every one now sitting at a shell.

## The main-folders layout

`layouts/main-folders.json` is the shipped `main` layout (0.1.19) with our
sessions bar on top, `space-folders` and `session-agents` in the sidebar, and
`space-tabs`, Plans, GitHub and two-pane in the tab row. When Herdr ships a
new `main`, rebuild from `~/.config/herdr-app/layouts/main.json` and keep
those swaps. Check with `herdr-app status` (errors) and `herdr-app shot`.

- `space-tabs` is a clone of the old 0.1.10 `tabs`, so tabs don't take the
  program's color the way `sheet-tabs` does. Moving its drag-onto-space onto
  `sheet-tabs` would bring that back.
- The Space marks and Helpers options in Settings > Look only reach the
  shipped `sheet-side` lists, not our `space-folders` and `session-agents`.
