// Reads a repo's docs/plans the way our plans are written, with no Herdr in
// it, so `node mods/plans/test.mjs` can run it against a real repo.
//
// The conventions it reads (repo-kit's, and wildshard meta's):
// - a plan is a `*-PLAN.md` under docs/plans, named `<date>-<model>-<title>-PLAN.md`;
//   support/ holds notes, not plans; a `<!-- moved-stub -->` file is gone;
// - `# Title`, then `> **State:** <word>, <date>: <what is true now>`;
// - rows live in a table whose first header cell is Row, # or ID; a row is
//   closed when its ID is struck through or a later cell starts with
//   done/dropped/moved/... ("done `abc123`");
// - `**Progress:** N of M` is used only when a plan has no rows table;
// - review/ (or a `0review-` name) holds drafts, parked/ holds parked plans;
// - "waiting on <owner>" or "blocked on <owner>" in the State or an open row
//   means it waits on the person (owner: the repo's git user.name).

// The shell script the mod runs in the repo (on the space's machine): the
// repo root, the owner, recent plan commits, then every plan file.
export const DUMP = String.raw`
root=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null) || root="$1"
printf 'ROOT\t%s\n' "$root"
printf 'OWNER\t%s\n' "$(git -C "$root" config user.name 2>/dev/null)"
printf 'NOW\t%s\n' "$(date +%s)"
[ -d "$root/docs/plans" ] || exit 0
git -C "$root" log --since=3.days --format='C %ct' --name-only -- docs/plans 2>/dev/null
find "$root/docs/plans" -type f -name '*PLAN.md' -not -path '*/support/*' | sort | while IFS= read -r f; do
  printf '\036%s\n' "\${f#$root/}"
  cat "$f"
done
`.replace(/\\\$/g, "$");

/** The script's output: { root, owner, now (s), commits: Map(path → newest commit s), files: [{ path, text }] }. */
export function parseDump(out) {
  const [head, ...bodies] = out.split("\x1e");
  const res = { root: "", owner: "", now: Math.floor(Date.now() / 1000), commits: new Map(), files: [] };
  let at = 0;
  for (const line of head.split("\n")) {
    if (line.startsWith("ROOT\t")) res.root = line.slice(5);
    else if (line.startsWith("OWNER\t")) res.owner = line.slice(6).trim();
    else if (line.startsWith("NOW\t")) res.now = Number(line.slice(4)) || res.now;
    else if (/^C \d+$/.test(line)) at = Number(line.slice(2));
    else if (line.trim() && at && !res.commits.has(line.trim())) res.commits.set(line.trim(), at);
  }
  for (const body of bodies) {
    const nl = body.indexOf("\n");
    res.files.push({ path: body.slice(0, nl), text: body.slice(nl + 1) });
  }
  return res;
}

const cells = (line) => line.split("|").slice(1, -1).map((c) => c.trim());
// Not "done when": a cell that states its done-when is an open row.
const CLOSED = /^(done|dead|dropped|moved|parked|superseded|retired|folded|closed)\b(?!\s+when\b)/i;
const WORKISH = /^(work|row|title|what|problem|ask|.*words|finding|build|status|done when|owner.*)$/;
const GONE =/^(dead|dropped|moved|superseded|retired|folded)\b/i;
const COMMA_DONE =/,\s*\**done\b(?!\s+when\b)/i;
const closedRow = (row) =>
  /^~~/.test(row[0] ?? "") ||
  row.slice(1).some((c) => CLOSED.test(c.replace(/^[*~_\s]+/, "")) || COMMA_DONE.test(c.split(/\.[*_~]*\s/)[0]));
const plain = (s) => (s ?? "")
  .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
  .replace(/[`*_]/g, "")
  .replace(/\s+/g, " ")
  .trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…` : s);
const unquote = (s) => s.replace(/"[^"\n]*"|“[^”\n]*”|`[^`\n]*`/g, "");

/** The plan's short name, as the repos write it: `2026-11-28-opus-play-in-30s-PLAN.md` → PLAY-IN-30S, a QA day → QA 11-24. */
export function planId(path) {
  const base = path.split("/").pop().replace(/^0review-/, "");
  const day = /^\d{4}-(\d{2}-\d{2})-/.exec(base)?.[1];
  const slug = base.replace(/(-master)?-PLAN\.md$/i, "").replace(/^\d{4}-\d{2}-\d{2}-[a-z0-9]+-/, "");
  if (day && /^(qa|qa-mini|asks|odd-jobs)$/.test(slug)) {
    const word = { qa: "QA", "qa-mini": "QA mini", asks: "Asks", "odd-jobs": "Odd jobs" }[slug];
    return `${word} ${day}`;
  }
  return slug.toUpperCase();
}

/** Its rows: the tables whose header's first cell is Row, # or ID. */
function rows(text) {
  const lines = text.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("|") || !/^\|[\s:-]+\|/.test(lines[i + 1] ?? "")) continue;
    const header = cells(lines[i]).map((c) => plain(c).toLowerCase());
    if (!/^(row|#|id)$/.test(header[0] ?? "")) continue;
    // A rows table names the work (`| # | Decision |` is a list of decisions, not rows).
    if (!header.slice(1).some((h) => WORKISH.test(h))) continue;
    // The cell that names the row: Work, an ask's words, else the second.
    let named = header.findIndex((h, k) => k > 0 && /^(work|row|title|what|problem|ask|.*words|finding)$/.test(h));
    if (named < 0) named = 1;
    // A long row can wrap onto lines that don't start with `|`: they belong to
    // the row above. A blank line or a heading ends the table.
    const table = [];
    for (i += 2; i < lines.length && lines[i].trim() && !/^#/.test(lines[i]); i++) {
      if (lines[i].startsWith("|") || !table.length) table.push(lines[i]);
      else table[table.length - 1] += ` ${lines[i].trim()}`;
    }
    for (const line of table) {
      const row = cells(line.startsWith("|") ? line : `|${line}|`);
      const id = plain(row[0]).replace(/^~~|~~$/g, "");
      if (!id) continue;
      const cell = row[named] ?? "";
      const bold = /\*\*(.+?)\*\*/.exec(cell)?.[1];
      const closed = closedRow(row);
      out.push({
        id,
        title: clip(plain(bold ?? cell.split(/(?<=\.)\s/)[0]).replace(/[.:;]+$/, ""), 90),
        closed,
        // Moved to another plan, dropped, folded: not this plan's work, so not counted.
        gone: closed && (/^~~/.test(row[0] ?? "") || row.slice(1).some((c) => GONE.test(c.replace(/^[*~_\s]+/, "")))),
        line,
      });
    }
  }
  return out;
}

/** A checklist of rows, for plans with no rows table: `- [x] **ZC1 Starter packs.** …`. */
function checklist(text) {
  const out = [];
  for (const line of text.split("\n")) {
    const m = /^- \[([ xX])\]\s*(~~)?\s*\*\*([A-Z]{1,8}\d+[a-z]?)\b[.:]?\s*(.*?)\*\*/.exec(line);
    if (!m) continue;
    const gone = Boolean(m[2]) || /^- \[[ xX]\]\s*~~/.test(line);
    out.push({ id: m[3], title: clip(plain(m[4]).replace(/[.:;]+$/, ""), 90), closed: m[1] !== " " || gone, gone, line });
  }
  return out;
}

/**
 * One plan file → what the panel shows, or null when it isn't a plan any more.
 * kind: "active" | "progress" | "draft" | "parked" | "done" (active is decided later, with agents and commits).
 */
export function parsePlan(path, text, owner = "") {
  if (/^<!-- moved-stub/.test(text)) return null;
  const who = (owner.split(/\s+/)[0] || "").replace(/[^\p{L}\p{N}-]/gu, "");
  const onYou = new RegExp(`\\b(waiting|waits|blocked)\\s+on\\s+(${who ? `${who}|` : ""}you)\\b`, "i");
  const blockedRe = /\bblocked\b/i;

  const lines = text.split("\n");
  const title = plain(lines.find((l) => /^# /.test(l))?.slice(2) ?? "");
  const at = lines.findIndex((l) => /^>?\s*\*\*State:\*\*/.test(l));
  let state = "";
  if (at >= 0) {
    const block = [lines[at]];
    for (let i = at + 1; i < lines.length && /^>\s*\S/.test(lines[i]) && !/^>\s*\*\*\w+:\*\*/.test(lines[i]); i++) block.push(lines[i]);
    state = block.map((l) => l.replace(/^>\s?/, "")).join(" ").replace(/^\s*\*\*State:\*\*\s*\**\s*/, "");
  }
  const word = (/^([a-z][a-z ]*?)(?=[,:.(]|\s+\d|$)/i.exec(plain(state))?.[1] ?? "").trim().toLowerCase();
  const summary = clip(plain(state.replace(/^[^:]*?\d{4}-\d{2}-\d{2}[^:]*:\s*/, "").replace(/^[a-z ]+:\s*/i, "")), 320);
  const board = /https:\/\/claude\.ai\/artifact\/[A-Za-z0-9]+/.exec(state)?.[0]
    ?? /https:\/\/claude\.ai\/artifact\/[A-Za-z0-9]+/.exec(lines.slice(0, 40).join("\n"))?.[0] ?? null;

  // A rows table counts; else the Progress line; else a checklist of rows.
  const progress = /\*\*Progress:\*\*\s*\**\s*(\d+)\s+of\s+(\d+)/.exec(text);
  let all = rows(text);
  if (!all.length) all = checklist(text);
  all = all.filter((r) => !r.gone);
  let done = all.filter((r) => r.closed).length;
  let total = all.length;
  if (progress && !rows(text).length) {
    done = Number(progress[1]);
    total = Number(progress[2]);
  }
  const open = all.filter((r) => !r.closed).map((r) => ({
    id: r.id,
    title: r.title,
    waiting: onYou.test(unquote(r.line)),
    blocked: !onYou.test(unquote(r.line)) && blockedRe.test(unquote(r.line.split("|").slice(2).join("|"))),
  }));

  const seg = path.split("/");
  const base = seg[seg.length - 1];
  let kind = "progress";
  if (seg.includes("parked") || /^(parked|later)\b/.test(word)) kind = "parked";
  else if (seg.includes("review") || /^0review-/.test(base) || /^(draft|ready for review|review|waiting on)/.test(word)) kind = "draft";
  else if (/^(done|complete|completed|closed|archived)\b/.test(word) || (total > 0 && done === total && !/^(building|in progress|active|live)/.test(word))) kind = "done";

  const stateOnYou = onYou.test(unquote(state));
  const waiting = kind !== "draft" && (stateOnYou || open.some((r) => r.waiting));
  const blocked = !waiting && (/^blocked\b/.test(word) || open.some((r) => r.blocked));
  return {
    path,
    id: planId(path),
    title,
    word,
    summary,
    board,
    done,
    total,
    open,
    kind,
    waiting,
    blocked,
    drafted: /^(?:0review-)?\d{4}-(\d{2}-\d{2})-/.exec(base)?.[1] ?? null,
  };
}

/** A plan's key for matching agents by name: lower case letters and digits only. */
export const key = (s) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Every plan, grouped: active, progress, draft, parked (done plans are left out). */
export function groupPlans(dump, liveKeys = [], activeWindow = 15 * 60) {
  const plans = dump.files.map((f) => parsePlan(f.path, f.text, dump.owner)).filter(Boolean);
  const groups = { active: [], progress: [], draft: [], parked: [] };
  for (const p of plans) {
    if (p.kind === "done") continue;
    p.ticked = dump.commits.get(p.path) ?? null;
    if (p.kind === "progress") {
      const k = key(p.id);
      p.agent = k.length >= 4 ? liveKeys.find((a) => a.key.includes(k)) ?? null : null;
      if (p.agent || (p.ticked && dump.now - p.ticked < activeWindow)) p.kind = "active";
    }
    groups[p.kind].push(p);
  }
  const pct = (p) => (p.total ? p.done / p.total : 0);
  // Waiting on you and blocked first, then the furthest along.
  const flag = (p) => (p.waiting ? 0 : p.blocked ? 1 : 2);
  for (const g of [groups.active, groups.progress]) g.sort((a, b) => flag(a) - flag(b) || pct(b) - pct(a) || a.id.localeCompare(b.id));
  groups.draft.sort((a, b) => (b.drafted ?? "").localeCompare(a.drafted ?? "") || a.id.localeCompare(b.id));
  groups.parked.sort((a, b) => pct(b) - pct(a) || a.id.localeCompare(b.id));
  return groups;
}
