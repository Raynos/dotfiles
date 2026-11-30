// Runs the plans mod's reader against a real repo, without Herdr:
//   node ~/projects/dotfiles/.config/herdr-app/mods/plans/test.mjs <repo>
//   node .../test.mjs --on mini '~/projects/games/project-wildshard-meta'
// Several folders (a tab's panes) read the first whose repo has plans.
// Prints each status group as the panel shows it: its plans by saga, then
// the plans in no saga. `*` marks a saga's main plan. V=1 adds each plan's
// title, State and open rows.
import { execFileSync } from "node:child_process";
import { DUMP, parseDump, groupPlans } from "./parse.js";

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

for (const [name, list] of Object.entries(data.groups)) {
  console.log(`\n${name} (${list.length})`);
  const order = data.sagaOrder.filter((k) => list.some((p) => p.sagaKey === k));
  for (const k of order) {
    const plans = list.filter((p) => p.sagaKey === k).sort((a, b) => Number(Boolean(b.main)) - Number(Boolean(a.main)));
    const members = plans.filter((p) => !p.main);
    const done = members.reduce((n, p) => n + p.done, 0);
    const total = members.reduce((n, p) => n + p.total, 0);
    const where = plans[0].sagaRepo ? ` · in ${plans[0].sagaRepo}` : "";
    console.log(`  ${plans[0].sagaLabel} · ${members.length} plans · ${done}/${total}${where}`);
    for (const p of plans) line(p, p.main ? "    * " : "      ");
  }
  const loose = list.filter((p) => !p.sagaKey);
  if (order.length && loose.length) console.log(`  No saga · ${loose.length} plans`);
  for (const p of loose) line(p, order.length ? "      " : "  ");
}
