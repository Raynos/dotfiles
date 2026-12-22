# Agent skills: where each one comes from

> Written by: Claude, 2026-12-21, from git history and the upstream repos.

`install.sh` links these into `~/.agents/skills`; `claude/install.sh` links
them into `~/.claude/skills`.

## Vendored: don't edit, refresh from upstream

Each `SKILL.md` is an unedited copy. To change one, take a newer upstream copy
and update its row here.

| Skill | Upstream | Version |
| --- | --- | --- |
| `grilling` | `mattpocock/skills` | `349eb10` |
| `grill-me` | `mattpocock/skills` | `349eb10` |
| `grill-with-docs` | `mattpocock/skills` | `349eb10` |
| `domain-modeling` | `mattpocock/skills` | `349eb10` |
| `find-skills` | `vercel-labs/skills` | `e9ba77b` |
| `agent-browser` | `vercel-labs/agent-browser` | `v0.45.0` |

## Ours: edit freely

| Skill | Real files | Origin |
| --- | --- | --- |
| `handoff` | `claude/skills/` | Adapted from `mattpocock/skills` |
| `herdr` | `claude/skills/` | Written here |
| `token-optimize-plan` | `claude/skills/` | Written here |
| `prepare-to-exit` | `.claude/skills/` | Adapted from kami-kakushi |

`.claude/skills/grill-me` is a second, separate `grill-me`, also adapted from
kami-kakushi. It saves every answer to `docs/brainstorms/`, and it loads only
inside this repo. The vendored one loads everywhere and saves nothing.
