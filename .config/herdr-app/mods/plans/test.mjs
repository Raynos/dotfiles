// Runs the plans mod's reader against a real repo, without Herdr:
//   node ~/projects/dotfiles/.config/herdr-app/mods/plans/test.mjs <repo>
//   node .../test.mjs --on mini '~/projects/games/project-wildshard-meta'
// Several folders: the first's repo is read; when it has no plans, the
// others that have some are listed, as the panel's empty state offers them.
// Prints each status group as the panel shows it: its plans by saga, then
// the plans in no saga (a saga's main plan is book-keeping, not listed). V=1 adds each plan's
// title, State and open rows. It runs the row-shape cases below first and
// exits 1 if one fails; `--cases` runs only those.
import { execFileSync } from "node:child_process";
import { DUMP, parseDump, groupPlans, parsePlan } from "./parse.js";

// Each case: a plan's text, and what the panel must read from it
// (`titles` checks the title of an open row).
const plan = (body) => `# P\n\n> **State:** in progress, 2026-11-30.\n\n${body}\n`;
const CASES = [
  ["a summary table with no state; the row headings say done", plan(`| Row | Saves | Cost |
|---|---|---|
| FER1 | 60 min | 15 min |
| FER2 | 3 min | 1 h |
| FER3 | 7 min | 15 min |

## Rows

### FER1. Production goes straight after the tag

done \`4b4d5dacb\`.

### FER2. Cook ahead

Open: waits on the tour.

### FER3. Cut while red

done \`b9634ca81\`.`), { done: 2, total: 3, open: ["FER2"] }],
  ["rows table, closed by a Status cell", plan(`## Rows

| Row | Work | Done when | Status |
|---|---|---|---|
| A1 | **One** | x | done \`abc\` |
| A2 | **Two** | x | open |
| A3 | **Three** | x | dropped (D4) |`), { done: 1, total: 2, open: ["A2"] }],
  ["work cell: a status closes, a word in the title doesn't", plan(`| Row | What | Effort |
|---|---|---|
| HA4b | **Done: the forest family** | per host |
| HA4c | **Dead → delete** with its export | small |
| ST11 | **Moved to SHARD-COMPAT Track E** | 0 |
| ST28 | **moved from SHARD-COMPAT SP6b** | 3 |`), { done: 1, total: 3, open: ["HA4c", "ST28"] }],
  ["parked row: neither done nor open", plan(`| Row | What | Status |
|---|---|---|
| H15 | Threads | parked |
| H16 | Physics | open |`), { done: 0, total: 1, open: ["H16"] }],
  ["checklist, with a struck row and a lettered ID", plan(`## Rows

- [x] **ZC1 Starter packs.** Each zone.
- [x] ~~**ZC2 Concept candidates.**~~ ~~**ZC3 Review page.**~~ Dropped.
- [ ] **ZC4 Pilot.** Jake runs it.
- [ ] **ZC-F Phase 2 link.** Done when both URLs resolve.`), { done: 1, total: 3, open: ["ZC4", "ZC-F"] }],
  ["Progress line, for a plan with no rows table", plan(`> **Progress:** 3 of 7.\n\nProse only.`), { done: 3, total: 7, open: [] }],
  ["a decisions table is not rows", plan(`| # | Decision |
|---|---|
| 1 | Use X |`), { done: 0, total: 0, open: [] }],
  ["heading rows: done in the section, a range is no row, a bold note", plan(`## Rows

### CM1 The shared kit (here)

What it is.

**Done** 2026-11-30, \`24d1acd\`.

### CM2–CM7 One room each

**CM2 Nalati: done** 2026-11-30.

### CM2 Nalati

The first room. Done when it plays on a phone.

### CM8 Mossgate

Moved the camera back a metre in the brief.

## Seams

### CM9 Not a row: outside Rows`), { done: 2, total: 3, open: ["CM8"] }],
  ["a table with no Work column but row IDs is rows", plan(`| Row | Room | Special work |
|---|---|---|
| CM2 | Nalati | herds |
| CM3 | Sky Reach | wind |`), { done: 0, total: 2, open: ["CM2", "CM3"] }],
  ["a table with no Work column and no row IDs is not rows", plan(`| Row | Room | Special work |
|---|---|---|
| Nalati | herds | x |`), { done: 0, total: 0, open: [] }],
  ["a table and headings with the same IDs: once each, the table wins", plan(`## Rows

| Row | Work | State |
|---|---|---|
| CM1 | The kit | done \`24d1acd\` |
| CM3 | Sky Reach | held for Jake's go |

### CM1 The shared kit (here)

**Done** 2026-11-30.

### CM3 The Sky Reach room

**Done** in the old brief; the table says otherwise.

### CM10 The index

Open.`), { done: 1, total: 3, open: ["CM3", "CM10"], titles: { CM3: "Sky Reach" } }],
];
let failed = 0;
for (const [name, text, want] of CASES) {
  const p = parsePlan("docs/plans/2026-11-30-opus-p-PLAN.md", text, "Jake Verbaten");
  const titles = Object.fromEntries(Object.keys(want.titles ?? {}).map((id) => [id, p.open.find((r) => r.id === id)?.title]));
  const got = { done: p.done, total: p.total, open: p.open.map((r) => r.id), ...(want.titles ? { titles } : {}) };
  const ok = got.done === want.done && got.total === want.total && got.open.join() === want.open.join() &&
    Object.entries(want.titles ?? {}).every(([id, t]) => titles[id] === t);
  if (!ok) {
    failed++;
    console.log(`FAIL ${name}\n  want ${JSON.stringify(want)}\n  got  ${JSON.stringify(got)}`);
  }
}
console.log(`cases: ${CASES.length - failed} of ${CASES.length} pass`);
if (failed) process.exit(1);
if (process.argv[2] === "--cases") process.exit(0);

const args = process.argv.slice(2);
const on = args[0] === "--on" ? (args.shift(), args.shift()) : null;
const dirs = args.length ? args : [process.cwd()];
const t0 = Date.now();
const opts = { encoding: "utf8", maxBuffer: 64 << 20 };
const out = on
  ? execFileSync("ssh", [on, `sh -s ${dirs.join(" ")}`], { ...opts, input: DUMP })
  : execFileSync("sh", ["-c", DUMP, "sh", ...dirs], opts);
const dump = parseDump(out);
const data = groupPlans(dump);
const repos = [...new Set(dump.repos.filter((r) => r.repo).map((r) => `${r.repo} (${r.root})`))];
console.log(`${dump.root} · owner ${dump.owner || "?"} · ${dump.files.length} files · ${(out.length / 1024).toFixed(0)} KiB · ${Date.now() - t0} ms`);
if (repos.length) console.log(`also read: ${repos.join(", ")}`);
if (!dump.files.length) {
  console.log(`no plans in ${dump.root}`);
  for (const a of dump.alts) console.log(`  elsewhere: ${a.root} (${a.count} plans)`);
}
if (data.people.length > 1) console.log(`plans roots: ${data.people.map((p) => p || "shared").join(", ")}`);

const line = (p, pad) => {
  const flag = p.waiting ? "WAITING ON YOU" : p.blocked ? "BLOCKED" : "";
  const ago = p.ticked ? `${Math.round((dump.now - p.ticked) / 60)}m` : "";
  const live = p.agent ? `agent ${p.agent.name}` : "";
  const who = data.people.length > 1 ? ` [${p.person || "shared"}]` : "";
  console.log(`${pad}${(p.id + who).padEnd(34 - pad.length)} ${String(p.done).padStart(3)}/${String(p.total).padEnd(3)} ${(p.word ?? "").padEnd(14)} ${flag.padEnd(14)} ${ago} ${live}`);
  if (process.env.V) {
    console.log(`${pad}    ${p.title}\n${pad}    ${p.summary}\n${pad}    board ${p.board}`);
    for (const r of p.open.slice(0, 8)) console.log(`${pad}    - ${r.id} ${r.title}${r.waiting ? " [you]" : r.blocked ? " [blocked]" : ""}`);
  }
};

// PLAN-FORMAT PFV8: with the repo's parser, every plan's N of M is the parser's, as STATE.md prints it.
if (dump.parsed) {
  const shown = Object.values(data.groups).flat();
  const differ = shown.filter((p) => !p.repo && dump.parsed.has(p.path) && `${p.done} of ${p.total}` !== dump.parsed.get(p.path).progress);
  console.log(`parser: ${dump.parsed.size} plans from .githooks/plans-cli.mjs; ${shown.length - differ.length} of ${shown.length} shown agree`);
  for (const p of differ) console.log(`  DIFFERS ${p.path}: panel ${p.done} of ${p.total}, parser ${dump.parsed.get(p.path).progress}`);
  if (differ.length) process.exitCode = 1;
} else console.log("parser: none in this repo; the panel's own reader");

for (const [name, list] of Object.entries(data.groups)) {
  console.log(`\n${name} (${list.length})`);
  const order = data.sagaOrder.filter((k) => list.some((p) => p.sagaKey === k));
  for (const k of order) {
    const plans = list.filter((p) => p.sagaKey === k);
    const where = plans[0].sagaRepo ? ` · in ${plans[0].sagaRepo}` : "";
    console.log(`  ${plans[0].sagaLabel}${where}`);
    for (const p of plans) line(p, "      ");
  }
  const loose = list.filter((p) => !p.sagaKey);
  if (order.length && loose.length) console.log(`  No saga · ${loose.length} plans`);
  for (const p of loose) line(p, order.length ? "      " : "  ");
}
