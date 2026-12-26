# Proposed AGENTS.md changes

Apply what you want, then delete this file.

## Session logs (2026-12-26)

Why: a cleanup script deleted 3,359 Codex logs on 2026-10-26. The rule is in
`claude/CLAUDE.md`, which only Claude reads; Codex has no global rules file.
Add:

```
Session logs

 - Claude and Codex session logs are kept forever. Never delete them, write a
    script that does, or offer them as a disk-space win. See disk/README.md.
```
