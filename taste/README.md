# Taste

My code standard, kept outside any one repo so every agent gets it in every
repo. A repo's average code is what an agent copies when nobody says
otherwise; this folder is where I say otherwise.

## What is here

| File         | What it is                                               |
| ------------ | -------------------------------------------------------- |
| `AGENTS.md`  | The global rules file. Short: it loads in every session  |
| `install.sh` | Links this folder and writes the Cursor copy of the rule |

## Who reads AGENTS.md

| Agent       | Path it reads               | How it gets there         |
| ----------- | --------------------------- | ------------------------- |
| Claude Code | `~/.claude/CLAUDE.md`       | `../claude/install.sh`    |
| Codex       | `~/.codex/AGENTS.md`        | `../codex/install.sh`     |
| Cursor      | `~/.cursor/rules/taste.mdc` | `./install.sh` (a copy)   |

`../claude/CLAUDE.md` and `../codex/AGENTS.md` are symlinks to `AGENTS.md`
here, so there is one file to edit. The Cursor rule needs front matter, so
`install.sh` writes a copy; re-run it after an edit. The copy sits with the
other user rules in `~/.cursor/rules`. Cursor is reported to read that folder
only for a workspace under the home folder, which is where my repos are;
that is not verified either way.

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
../codex/install.sh    # once, to link ~/.codex/AGENTS.md
```

Claude Code needs nothing: `~/.claude/CLAUDE.md` already points at
`../claude/CLAUDE.md`.
