// Runs the plans mod's reader against a real repo, without Herdr:
//   node ~/projects/dotfiles/.config/herdr-app/mods/plans/test.mjs <repo>
// Prints each group as the panel would show it.
import { execFileSync } from "node:child_process";
import { DUMP, parseDump, groupPlans } from "./parse.js";

const dir = process.argv[2] ?? process.cwd();
const t0 = Date.now();
const out = execFileSync("sh", ["-c", DUMP, "sh", dir], { encoding: "utf8", maxBuffer: 8 << 20 });
const dump = parseDump(out);
const groups = groupPlans(dump);
console.log(`${dump.root} · owner ${dump.owner || "?"} · ${dump.files.length} files · ${(out.length / 1024).toFixed(0)} KiB · ${Date.now() - t0} ms`);
for (const [name, list] of Object.entries(groups)) {
  console.log(`\n${name} (${list.length})`);
  for (const p of list) {
    const flag = p.waiting ? "WAITING ON YOU" : p.blocked ? "BLOCKED" : "";
    const ago = p.ticked ? `${Math.round((dump.now - p.ticked) / 60)}m` : "";
    console.log(`  ${p.id.padEnd(26)} ${String(p.done).padStart(3)}/${String(p.total).padEnd(3)} ${p.word.padEnd(14)} ${flag.padEnd(14)} ${ago}`);
    if (process.env.V) {
      console.log(`      ${p.title}\n      ${p.summary}\n      board ${p.board}`);
      for (const r of p.open.slice(0, 8)) console.log(`      - ${r.id} ${r.title}${r.waiting ? " [you]" : r.blocked ? " [blocked]" : ""}`);
    }
  }
}
