---
name: grill-me
description: Interview the user relentlessly about a plan, design, or setup change, checkpointing every answer to a brainstorm file so nothing is lost. Use whenever interviewing the human — "grill me", stress-test / poke holes at a plan, brainstorm / think-through / talk-out sessions, a floated idea to develop, or extracting what's in their head into a doc.
---

# Grill Me

> Adapted from kami-kakushi's grill-me, made generic for the dotfiles.

Interview the user about every part of the topic until you both understand it
the same way. Walk each branch of the decision tree and settle dependencies one
by one. The real goal is to **get what's in their head into a markdown file**:
the file, not your context, is the source of truth. Long interviews fill
context, and answers held only in your head get misremembered or dropped. Never
make the user ask you to save progress.

## Setup (before the first question)

1. Create `docs/brainstorms/{YYYY-MM-DD}-{topic-slug}.md` (make the folder if
   missing; `date +%F` for the date).
2. Seed it: title, date, the goal of the session, an empty "Open flags"
   section.
3. Tell the user where you're saving, in one line. Then ask Q1.

## The checkpoint rule (non-negotiable)

After EVERY answer, BEFORE the next question:

- Append an entry: the question's topic, the facts and decisions from the
  answer (their words where wording matters), and any flags (what they
  couldn't answer, and who can).
- Fix earlier entries when a later answer changes them.
- Then ask the next question. Never batch several answers into one write.

**Write, then speak:** the write must land before any prose says "logged".

## Interview method

- **One question at a time**, each with your **recommended answer** (your best
  guess from context) so the user can confirm, correct or redirect.
- Settle upstream decisions before the ones that depend on them.
- If the repo, a config file, a mod's source or a man page can answer it, read
  that instead of asking.
- When the user **can't answer**, flag it with an owner and move on.
- When the user floats a **new idea** (not an answer), ask yourself first: how
  would it work with the current setup, what could it break, what might they
  not be seeing? Ask them only what needs their input.
- Put **tangents** under `## Parking lot` so they don't derail the thread.
- Keep going until the user says you're done or every branch is covered, then
  ask "anything we haven't touched?".

## Capture file structure

```
# {Topic}: Brainstorm notes
Date: {date} · Goal: {one line}

## Summary / key decisions      (running, updated as you go)

## Q&A log
### Q1 — {topic}
- Asked: {question}
- Captured: {facts, decisions, in their words where it matters}
- Flags: {open item -> owner}

## Parking lot

## Open flags
```

## At the end ("we're done" / "wrap it up")

1. Re-read the file for contradictions and gaps; fix them.
2. Move settled decisions to where the next agent will read them: the tool's
   notes (e.g. `.config/herdr-app/AGENTS.local.md`), the header comment of the
   file it's about, or the config itself. Rules for every agent go in
   `AGENTS_SUGGEST.md` — never edit `AGENTS.md` or the root `README.md`. Mark
   anything unsettled PENDING; never leave it silent.
3. Commit by path (`git add` only new files, `git commit -- <files>`) and push.
4. Recap in a few lines: what's captured, what moved where, what's PENDING, the
   next step.
