# Taste

My code standard, kept outside any one repo so every agent gets it in every
repo. A repo's average code is what an agent copies when nobody says
otherwise; this folder is where I say otherwise.

It works in layers. The rules file tells an agent what I want before it
writes. The hooks refuse the one mistake that can be judged by machine, at
the moment it is made, in whichever tool made it.

## What is here

| Path                               | What it is                           |
| ---------------------------------- | ------------------------------------ |
| `AGENTS.md`                        | The global rules file, kept short    |
| `hooks/guard-one-function-file.py` | Refuses a new one-function file      |
| `hooks/guard-pr-create.py`         | Checks a branch at `gh pr create`    |
| `git/dispatch`, `git/hooks/`       | Global git hooks that run mine first |
| `git/front-run.sh`                 | The check itself; husky sources it   |
| `install.sh`                       | Links and registers all of it        |

## Where each layer runs

| Layer          | Claude Code | Codex         | Cursor        | git        |
| -------------- | ----------- | ------------- | ------------- | ---------- |
| Rules file     | `CLAUDE.md` | `AGENTS.md`   | rule (a copy) |            |
| File created   | `Write`     | `apply_patch` | `Write`       |            |
| Commit         |             |               |               | pre-commit |
| Push           |             |               |               | pre-push   |
| `gh pr create` | Bash hook   | Bash hook     | shell hook    |            |

- Rules file: `../claude/CLAUDE.md` and `../codex/AGENTS.md` are symlinks to
  `AGENTS.md` here, so there is one file to edit. The Cursor rule needs front
  matter, so `install.sh` writes a copy to `~/.cursor/rules/taste.mdc`, with
  the other user rules. Cursor is reported to read that folder only for a
  workspace under the home folder, which is where my repos are; that is not
  verified either way.
- File created: a new JS/TS file of 60 lines or fewer whose only runtime
  export is one function is refused, with the instruction to put the function
  in the module that owns its types or its callers. Tests, configs,
  framework-routed files, scratch paths and git-ignored paths pass.
- Commit: the same check on the files a commit adds. It catches what the
  agent hooks cannot see: a file made by a shell command, by a tool without
  hooks, or by me. Concluding a merge judges only a file neither side has,
  and a cherry-pick, revert or rebase is not judged here: those replay
  commits that exist.
- Push: the same check on the files my own commits in the push add. It
  catches a commit made with `--no-verify`. Commits by other authors, and
  commits any branch of the remote already has, are not judged, so merging
  the default branch in brings nothing back. The first push to a remote
  with no branch known here is not judged either.
- `gh pr create`: the same check on everything the branch adds, plus a
  recorded review against `AGENTS.md` when the branch adds a source file or
  300 source lines. The command is split the way a shell splits it, so a
  title, a body or a commit message that mentions the command or one of its
  options is not taken for either. A call typed in a terminal, or made from
  inside a script file, is not seen.

## How the git layer gets in front of a repo's own hooks

Git reads hooks from one directory: `core.hooksPath` if set, else
`.git/hooks`.

- Repos with hooks in `.git/hooks`: `install.sh` sets the global
  `core.hooksPath` to `git/hooks`. Each name there links to `git/dispatch`,
  which runs my check, then runs `.git/hooks/<name>` with the same arguments
  and stdin.
- Repos that set their own `core.hooksPath`: the local setting wins, so git
  never reaches `git/dispatch`. Husky does this. Husky's runner sources
  `~/.config/husky/init.sh` (under `XDG_CONFIG_HOME` when that is set) before
  every hook, and `install.sh` links that to `git/front-run.sh`.
- A hooks path set for the whole machine (`git config --system`) is left in
  charge: `install.sh` then skips the global one and says so.
- Not covered: a repo with its own hooks path that is not husky; a husky
  repo for a hook it does not define (husky's runner stops before
  `init.sh` then); and hook names outside the fourteen in `git/hooks/`
  (`reference-transaction` and `post-index-change` are left out because they
  fire on every ref and index write).
- Cost: git starts one shell per hook and the dispatcher starts nothing
  else, about 0.1 s on a commit. Python starts only when a commit adds a
  JS/TS file, and on a push.

## When a hook refuses

The message says where the function belongs. If no existing file can hold it,
say why and the same path is let through, at write time and at commit time:

```bash
python3 ~/.config/taste/hooks/guard-one-function-file.py --allow <path> \
  "<existing file you considered, and why it cannot hold the code>"
```

`--no-verify` skips the commit check or the push check. Refusals and
allowances are logged to `~/.local/state/taste/`.

Everything fails open: a missing `python3`, a crash, an unreadable file or a
missing `~/.config/taste` lets the write or the commit through. So does a
file the classifier cannot read with certainty: one whose brackets do not
balance once comments, strings and regular expressions are set aside.

## Rules for the rules

- `AGENTS.md` stays short. Every line is paid for in every session of every
  agent, so a rule earns its place by naming something agents get wrong. A
  rule they already follow does not belong here.
- Rules are imperative and concrete: what to do, where the code goes.
- A repo's own written rules win where they differ. This file fills the
  silence, which is most of it.
- Agents do not edit `AGENTS.md`. A change is a pull request I read.

## Install

```bash
./install.sh
../codex/install.sh                               # ~/.codex/AGENTS.md, hooks
node ../claude/scripts/apply-managed-settings.mjs # Claude Code hooks
```

Claude Code reads `AGENTS.md` with no install: `~/.claude/CLAUDE.md` already
points at `../claude/CLAUDE.md`. Codex asks once to trust the changed hooks.

To take the git layer out: `git config --global --unset core.hooksPath` and
remove `~/.config/husky/init.sh`.

## Tests

```bash
python3 hooks/test_guard_one_function_file.py
python3 hooks/test_guard_pr_create.py
python3 git/test_git_hooks.py
```
