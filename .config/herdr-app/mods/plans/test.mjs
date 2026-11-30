// Runs the plans mod's reader against a real repo, without Herdr:
//   node ~/projects/dotfiles/.config/herdr-app/mods/plans/test.mjs <repo>
//   node .../test.mjs --on mini '~/projects/games/project-wildshard-meta'
// Prints the sagas, then each group of loose plans, as the panel shows them.
// V=1 adds each plan's title, State and open rows.
import { execFileSync } from "node:child_process";
import { DUMP, parseDump, groupPlans } from "./parse.js";

const args = process.argv.slice(2);
const on = args[0] === "--on" ? (args.shift(), args.shift()) : null;
const dir = args[0] ?? process.cwd();
const t0 = Date.now();
const opts = { encoding: "utf8", maxBuffer: 64 << 20 };
const out = on
  ? execFileSync("ssh", [on, `sh -s ${dir}`], { ...opts, input: DUMP })
  : execFileSync("sh", ["-c", DUMP, "sh", dir], opts);
const dump = parseDump(out);
const { sagas, groups } = groupPlans(dump);
const repos = dump.repos.filter((r) => r.repo).map((r) => `${r.repo} (${r.root})`);
console.log(`${dump.root} · owner ${dump.owner || "?"} · ${dump.files.length} files · ${(out.length / 1024).toFixed(0)} KiB · ${Date.now() - t0} ms`);
if (repos.length) console.log(`also read: ${repos.join(", ")}`);

const line = (p, pad = "  ") => {
  const flag = p.waiting ? "WAITING ON YOU" : p.blocked ? "BLOCKED" : "";
  const ago = p.ticked ? `${Math.round((dump.now - p.ticked) / 60)}m` : "";
  const live = p.agent ? `agent ${p.agent.name}` : "";
  console.log(`${pad}${p.id.padEnd(30 - pad.length + 2)} ${String(p.done).padStart(3)}/${String(p.total).padEnd(3)} ${p.kind.padEnd(8)} ${(p.word ?? "").padEnd(14)} ${flag.padEnd(14)} ${ago} ${live}`);
  if (process.env.V && !p.plans) {
    console.log(`${pad}    ${p.title}\n${pad}    ${p.summary}\n${pad}    board ${p.board}`);
    for (const r of p.open.slice(0, 8)) console.log(`${pad}    - ${r.id} ${r.title}${r.waiting ? " [you]" : r.blocked ? " [blocked]" : ""}`);
  }
};
const saga = (s, pad) => {
  const where = s.repo ? ` · in ${s.repo}${s.remote ? " (pointer only)" : ""}` : "";
  console.log(`${pad}${s.name} · ${s.kind} · ${s.done}/${s.total} · main plan ${s.master?.id ?? "none"}${where}`);
  console.log(`${pad}  ${s.title}`);
  if (process.env.V) console.log(`${pad}  ${s.summary}`);
  for (const c of s.sagas) saga(c, `${pad}  `);
  for (const p of s.plans) line(p, `${pad}  `);
};

console.log(`\nsagas (${sagas.length})`);
for (const s of sagas) saga(s, "  ");
for (const [name, list] of Object.entries(groups)) {
  console.log(`\n${name} (${list.length})`);
  for (const p of list) line(p);
}
