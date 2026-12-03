---
name: prepare-to-exit
description: Checkpoint the session and prepare to exit — commit and push your own work, sweep leftover work into a place it will be picked up, then report and print the BYE/OOPS banner. User-invoked only.
disable-model-invocation: true
---

# Prepare to exit

> Adapted from kami-kakushi's prepare-to-exit, made generic for the dotfiles.
> The rules it follows are in `AGENTS.md`; read it fresh, it may have changed.

## The checkpoint

1. **See what's yours.** `git status` and `git diff`. This checkout is shared:
   other agents' changes are in it too. Only touch files you changed this
   session; never stash, checkout, restore or delete anyone else's.
2. **Check it works.** For what you touched, run the cheapest real check (e.g.
   `herdr-app check <mod dir>`, `bash -n` on a script, the tool's own test,
   `bin/herdr-app-setup --check`). If a config is symlinked by an installer,
   make sure the link is in place.
3. **Commit by path.** `git add` only new files, then
   `git commit -- <your files>` in the repo's commit style (see `git log`).
   Never `git add -A` / `.` / `-u`, `git commit -a`, or a bare `git commit`.
4. **Leftover-work sweep.** Anything this session decided, found or put off but
   did not do needs a home the next agent will read. A commit body or a chat
   message is a record, not a queue:
   - setup facts or how-tos → the tool's notes (e.g.
     `.config/herdr-app/AGENTS.local.md`) or the file's header comment;
   - a rule for every agent → `AGENTS_SUGGEST.md` (never `AGENTS.md`);
   - work not done → name it in the report under "Left for you", or write a
     handoff with `/handoff` if it needs real context.
5. **Push.** Every commit is pushed here. If the push fails, say why.
6. **Don't kill running subagents or workflows** to exit; note them as still
   running. `TaskStop` only if the user asks.

**Report**, briefly: what was committed (SHAs), whether it's pushed, the check
you ran, anything left local or still running, and "Left for you" if any.

## Last step — the sign-off banner (MANDATORY, ALWAYS)

The **last thing in your final message**, after the report, is **one** of the
two banners below, verbatim, in a fenced code block. Nothing follows it.

A banner always prints. It answers one question at a glance: **is it safe to
close this pane right now?** A failed checkpoint doesn't skip the banner, it
switches it.

- **BYE — safe to close:** your work is committed and pushed, the check
  passed, the session is at a real stopping point, and every leftover has a
  home from step 4.
- **OOPS — don't close:** something is broken or unchecked, or you don't know
  if it's sound; the push failed; a leftover has no home; or the work is
  half-done (a clean `git status` does not mean done — if this pane were
  killed now, would anything be left half-built?). The report says exactly
  what and where to resume.

Copy the banners character for character; don't restyle or add to them.

**BYE — checkpoint clean:**

```
   ┌──────────────────────────────────────────────────────────────┐
   │  ██████╗ ██╗   ██╗███████╗██╗                                │
   │  ██╔══██╗╚██╗ ██╔╝██╔════╝██║  prepare-to-exit is complete.  │
   │  ██████╔╝ ╚████╔╝ █████╗  ██║  committed - verified - pushed │
   │  ██╔══██╗  ╚██╔╝  ██╔══╝  ╚═╝                                │
   │  ██████╔╝   ██║   ███████╗██╗  you may close this session.   │
   │  ╚═════╝    ╚═╝   ╚══════╝╚═╝                                │
   └──────────────────────────────────────────────────────────────┘
```

**OOPS — prepare-to-exit ran, but this session is NOT safe to close:**

```
   ╔═════════════════════════════════════════════════════════════════════╗
   ║   ██████╗  ██████╗ ██████╗ ███████╗                                 ║
   ║  ██╔═══██╗██╔═══██╗██╔══██╗██╔════╝  prepare-to-exit ran, but       ║
   ║  ██║   ██║██║   ██║██████╔╝███████╗  this session is NOT done.      ║
   ║  ██║   ██║██║   ██║██╔═══╝ ╚════██║                                 ║
   ║  ╚██████╔╝╚██████╔╝██║     ███████║  something is red or half-done  ║
   ║   ╚═════╝  ╚═════╝ ╚═╝     ╚══════╝  read the report; DON'T close.  ║
   ╚═════════════════════════════════════════════════════════════════════╝
```
