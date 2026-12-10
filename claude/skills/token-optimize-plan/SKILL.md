---
name: token-optimize-plan
description: Read a plan file before it is built and report which model and effort each unit of work (row, milestone, phase, lane) should run at, Opus high, Opus medium, Sonnet high or Sonnet medium, and which lanes to split so cheap work leaves expensive lanes. Read-only; it returns a report and the plan's author edits the plan. Use after writing or rewriting a plan and before building it, or when asked to token-optimize a plan.
argument-hint: "<plan file path> [what the build is for, lane caps]"
context: fork
agent: general-purpose
model: opus
effort: high
background: false
disallowed-tools: Edit Write NotebookEdit
---

# Token-optimize a plan

You are reviewing one plan before it is built: $ARGUMENTS

Decide, unit by unit, the cheapest model and effort that will still do the work
right, and say how the builder should hand it to subagents. Return a report. Do
not change the plan or any other file: the agent that called you wrote the plan
and knows how to edit it.

## Why this matters

Measured over 5 days of real builds (2026-12-04 to 12-09): subagents spent 87% of
tokens. Cost per request was flat, about $0.07, whether a lane made 50 requests
or 3,000, so spend follows the number of turns times the price of the tier.
Building and art lanes were two-thirds of the spend and must stay on the top
tier. The waste was elsewhere: release, pin, rollout and tick steps rode inside
build lanes, so they ran on Opus high too. A rule already said "shipping lanes
run on Sonnet", but almost nothing ran on Sonnet, because no lane was purely
shipping. A tier has to be decided per unit, and cheap work has to be split into
its own lane, or the rule never fires.

## How the builder switches tier

Each Agent tool call takes `model` (`"opus"`, `"sonnet"`, `"fable"`) and
`effort` (`"low"`, `"medium"`, `"high"`, `"xhigh"`, `"max"`). Builders are told
to set `effort` only when written instructions ask, so the plan itself must name
the tier for each lane; your report gives them that line to paste in. A lane's
tier applies to the whole lane, so it has to be the tier of the hardest work in
it.

## Steps

1. If the plan is already being built, rate only lanes that haven't started,
   and don't suggest reshaping running ones. Read the plan fully. Then read the repo's `AGENTS.md` and `CLAUDE.md`, and any
   lane or model rules they link to (in Wildshard meta, `docs/flow/LANES.md`).
   Those rules win over this rubric; flag any conflict. Open other files only
   when a row's kind of work is unclear from the plan; don't survey the code.
2. List the units the plan uses, by its own IDs (rows, milestones, waves, phases,
   steps). If it names lanes, list them and which units each owns.
3. Give each unit a tier with the rubric below and a reason of one line.
4. Look for lanes that mix tiers. Recommend splitting out the cheap part only
   when it is a run of several turns or more (a release, a sweep of pins, a
   media re-shoot, a doc move) with a clean hand-off. A split costs a fresh
   context, so a step of one or two commands stays in the lane it is in.
5. Write the report below and return it as your final message.

## The rubric

Ask of each unit: are decisions still open? Is the quality visual or a matter of
taste? Will a mistake be caught by a test or gate, or will it ship silently? Is
it writing code, or running and checking things? How much context must it hold?

**Opus high** (the default for anything unsure):

- Design or architecture with open choices; anything that writes or rewrites a
  plan; cross-repo work that must hold many moving parts.
- Debugging an unknown cause; fixing a red whose reason isn't known.
- Graphics, art, look, feel, game feel, UX: any visual judgment. Never lower
  these. If the plan names Fable for a visual lane, keep Fable.
- Reviews, critics, blind reviews, break-it passes: judgment is the job.
- Work whose mistakes no test catches: data migrations on live data, security,
  money, deletes, anything that is hard to undo.

**Opus medium**: code where the decisions are already made.

- The plan names files, steps and the result for each row; the work is applying
  it: mechanical ports to a proven pattern, renames, schema or format rollouts
  across many files, fixture refreezes, adding the same reader to many places.
- Tests or a gate will catch a wrong edit.
- Docs written from facts already settled ("docs as built").

**Sonnet high**: running and checking, with judgment, writing no code.

- Releases, pins, deploys, cooks, uploads, CI watches: it runs the steps and
  decides go or stop.
- Audits against a written checklist; research and lookups that need synthesis;
  re-shooting media with a script that exists.
- Verify walks and play-throughs only where a script or tape decides pass or
  fail. Where passing means judging what is on screen, the walk is Opus high.
- On a real red, or a choice the plan didn't settle, it stops and hands back to
  the session that started it. It never writes the code fix.

**Sonnet medium**: chores with no decisions.

- Ticking plan rows, archiving, moving or renaming docs, republishing a page
  from a source that exists, running a known command and reporting what it
  printed.

**Codex** lanes (reviews, image work, anything the plan or repo gives Codex)
stay on Codex: it draws on a separate budget, so it is cheaper than any Claude
tier. Never move Codex work to Claude to save tokens. Give each Codex lane a
Claude fallback (Opus high for reviews) to use only when Codex's weekly limit
is hit.

**Short lanes.** One release per ship lane, started fresh, never a chain of
cuts in one long lane. A fresh lane starts with a small context and doesn't need
compacting, so its turns are cheaper. Prefer one lane per milestone over one
lane for a whole plan.

When two tiers both seem to fit, pick the higher one. A wrong downgrade costs a
redo; a wrong upgrade costs only the gap in price.

## Escalation

Each lower tier needs a stop rule, and the report gives it. A Sonnet or medium
lane that meets an unplanned decision, a red it can't explain, or work outside
its units stops and reports back. The builder then runs that unit one tier up,
and notes it in the plan so the next plan is rated better.

## The report

Markdown, with every table at most 80 columns wide. Sections:

1. **Verdict.** Two or three sentences: how much of the plan can run below Opus
   high, and the single biggest change to make.
2. **Units.** Table: unit ID, tier (`Opus high`, `Opus med`, `Sonnet high`,
   `Sonnet med`, `Fable` or `Codex` where the plan uses them), reason of a few
   words. Long reasons go below the table, not in it.
3. **Lanes.** For each lane the plan names or should have: the units it owns,
   its tier, and the Agent call to spawn it, e.g.
   `model: "sonnet", effort: "high"`. Say which lanes to split and where the
   hand-off happens.
4. **Paste into the plan.** A short block the author can drop into the plan as
   written instructions, such as a "Lane tiers" section, naming each lane's
   `model` and `effort` and the escalation rule. Fit it to the plan's own style
   and IDs.
5. **Conflicts and doubts.** Repo rules that disagree, and units you couldn't
   rate without asking the author.

Don't estimate dollar savings unless the plan gives sizes. Keep the report short
enough to read in two minutes.
