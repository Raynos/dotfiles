// Reads a repo's docs/plans the way our plans are written, with no Herdr in
// it, so `node mods/plans/test.mjs` can run it against a real repo.
//
// The conventions it reads (repo-kit's, and wildshard meta's):
// - plans live under a plans root: the shared `docs/plans`, or a person's
//   `docs/plans-<folder>` (meta PLANS-BY-PERSON, scripts/lib/plan-paths.mjs:
//   `docs/plans-jake`, `docs/plans-adam`); a repo may have both mid-move;
// - a plan is a `*-PLAN.md` (or `*-plan.md`) under a plans root, named
//   `<date>-<model>-<title>-PLAN.md`; support/ holds notes, not plans; a
//   `<!-- moved-stub -->` file is gone;
// - `# Title`, then `> **State:** <word>, <date>: <what is true now>` (or
//   repo-kit's `Status: <word> ...`);
// - rows live in a table whose first header cell is Row, # or ID; a row is
//   closed when its ID is struck through or a later cell starts with
//   done/dropped/moved/... ("done `abc123`");
// - `**Progress:** N of M` is used only when a plan has no rows table;
// - when the repo ships the one plan parser (`.githooks/plans-cli.mjs`,
//   repo-kit's, meta PLAN-FORMAT PFV8), its `--json` gives each plan's rows,
//   N of M and open rows, so the panel and meta's STATE.md agree; the
//   reader below is the fallback for a repo without it;
// - review/ (or a `0review-` name) holds drafts, parked/ holds parked plans;
// - "waiting on <owner>" or "blocked on <owner>" in the State or an open row
//   means it waits on the person (owner: the repo's git user.name).
//
// Sagas (meta J446, J447, J543; AGENTS.md "A saga lives in one repo"):
// - a saga is a `<NAME>-SAGA/` folder under a plans root (any case on disk);
//   its plans sit directly in it (or in its review/ or parked/); its other
//   folders (slices/, tracker/, decisions/ ...) are notes;
// - its main plan is the one `*-master-PLAN.md` in it, else the one plan
//   whose State says "saga master". The main plan holds no rows of its own:
//   the saga's progress is its member plans', and its State says where the
//   saga stands. A member with no State line is where its main plan is;
// - a saga folder inside a saga folder is a saga inside that saga (J447);
// - only plan files in this repo are shown. Meta's generated
//   `<NAME>-SAGA.md` pointers to sagas in other repos (J543) are not plans
//   and are not followed: a saga shows in the repo it lives in.

// The shell script the mod runs (on the space's machine), given the focused
// folder, then other folders on that machine. It reads only the focused
// folder's repo: the repo root, the owner, then the repo's recent plan commits
// and its plan files. Records start with \036: `R\t<repo>\t<root>` (repo is
// empty: this one) or `F\t<path>` (a file in that repo). When that repo has
// no plans, it prints `ALT\t<count>\t<root>` instead for each other folder's
// repo that has some, and the empty state offers them.
export const DUMP = String.raw`
# A checkout's plans roots: docs/plans and each person's docs/plans-<folder>.
roots() {
  for d in "$1"/docs/plans "$1"/docs/plans-*; do
    case "\${d##*/}" in plans | plans-[a-z]*) [ -d "$d" ] && printf '%s\n' "docs/\${d##*/}" ;; esac
  done
}
# Only the first folder's repo is read. The rest are offered, and only when
# that repo has no plans: one ALT line for each other repo that has some.
root=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null) || root=$1
shift
printf 'ROOT\t%s\n' "$root"
printf 'OWNER\t%s\n' "$(git -C "$root" config user.name 2>/dev/null)"
printf 'NOW\t%s\n' "$(date +%s)"
mine=$(roots "$root")
if [ -z "$mine" ]; then
  seen=$root
  for cand in "$@"; do
    r=$(git -C "$cand" rev-parse --show-toplevel 2>/dev/null) || continue
    printf '%s\n' "$seen" | grep -Fxq -- "$r" && continue
    seen=$(printf '%s\n%s' "$seen" "$r")
    rr=$(roots "$r")
    [ -n "$rr" ] || continue
    n=$(for sub in $rr; do find "$r/$sub" -type f -iname '*plan.md' -not -path '*/support/*'; done | wc -l | tr -d ' ')
    [ "$n" -gt 0 ] || continue
    printf 'ALT\t%s\t%s\n' "$n" "$r"
  done
  exit 0
fi
# emit <checkout> <repo> <folder>...: its recent plan commits, then its plan files.
emit() {
  c=$1 label=$2
  shift 2
  printf '\036R\t%s\t%s\n' "$label" "$c"
  git -C "$c" log --since=3.days --format='C %ct' --name-only -- "$@" 2>/dev/null
  for sub in "$@"; do
    find "$c/$sub" -type f -iname '*plan.md' -not -path '*/support/*' | sort | while IFS= read -r f; do
      printf '\036F\t%s\n' "\${f#$c/}"
      cat "$f"
    done
  done
}
emit "$root" "" $mine
# The repo's own plan parser, when it ships one (PLAN-FORMAT PFV8): one JSON record.
if [ -f "$root/.githooks/plans-cli.mjs" ] && command -v node >/dev/null 2>&1; then
  printf '\036J\t\n'
  node "$root/.githooks/plans-cli.mjs" --json "$root" 2>/dev/null
fi
`.replace(/\\\$/g, "$");

/**
 * The script's output: { root, owner, now (s), repos: [{ repo, root }],
 * files: [{ repo, root, path, text, ticked }], alts: [{ root, count }] }.
 * repo is "" for the focused repo; ticked is the file's newest commit in the
 * last 3 days (s), or null. alts are other repos with plans, listed only when
 * the focused repo has none.
 */
export function parseDump(out) {
  const [head, ...recs] = out.split("\x1e");
  const res = { root: "", owner: "", now: Math.floor(Date.now() / 1000), repos: [], files: [], alts: [], parsed: null };
  for (const line of head.split("\n")) {
    if (line.startsWith("ROOT\t")) res.root = line.slice(5);
    else if (line.startsWith("OWNER\t")) res.owner = line.slice(6).trim();
    else if (line.startsWith("NOW\t")) res.now = Number(line.slice(4)) || res.now;
    else if (line.startsWith("ALT\t")) {
      const [, n, root] = line.split("\t");
      if (root) res.alts.push({ root, count: Number(n) || 0 });
    }
  }
  let repo = null;
  for (const rec of recs) {
    const nl = rec.indexOf("\n");
    const line = nl < 0 ? rec : rec.slice(0, nl);
    const body = nl < 0 ? "" : rec.slice(nl + 1);
    if (line.startsWith("R\t")) {
      const [, name, root] = line.split("\t");
      repo = { repo: name, root, commits: new Map() };
      res.repos.push(repo);
      // git names paths as committed; the disk may spell a folder in another case.
      let at = 0;
      for (const l of body.split("\n")) {
        if (/^C \d+$/.test(l)) at = Number(l.slice(2));
        else if (l.trim() && at && !repo.commits.has(l.trim().toLowerCase())) repo.commits.set(l.trim().toLowerCase(), at);
      }
    } else if (line.startsWith("J\t")) {
      // The repo's own parser: plans by path. A failed or partial run leaves the fallback reader in charge.
      try { res.parsed = new Map(JSON.parse(body).map((plan) => [plan.path, plan])); } catch { res.parsed = null; }
    } else if (line.startsWith("F\t") && repo) {
      const path = line.slice(2);
      res.files.push({ repo: repo.repo, root: repo.root, path, text: body, ticked: repo.commits.get(path.toLowerCase()) ?? null });
    }
  }
  for (const r of res.repos) delete r.commits;
  return res;
}

const cells = (line) => line.split("|").slice(1, -1).map((c) => c.trim());
// Not "done when": a cell that states its done-when is an open row.
const CLOSED = /^(done|dead|dropped|moved|parked|superseded|retired|folded|closed)\b(?!\s+when\b)/i;
const WORKISH = /^(work|row|title|what|problem|ask|.*words|finding|build|status|done when|owner.*)$/;
// Not this plan's work now, so neither done nor open: dropped, moved, parked ...
const GONE =/^(dead|dropped|moved|parked|superseded|retired|folded)\b/i;
const COMMA_DONE =/,\s*\**done\b(?!\s+when\b)/i;
// A row ID: CM1, H0b, HA4a, PF21, or a lettered one like ZC-F (not a range like CM2–CM7).
const ROW_ID = /^(?:[A-Z]{1,8}\d+[a-z]?|[A-Z]{1,8}-[A-Z0-9]+)$/;
const ROW_ID_SRC = "[A-Z]{1,8}(?:\\d+[a-z]?|-[A-Z0-9]+)";
// A row's state is in its other cells (Status, Done when). Its work cell
// says what it is, and closes it only when it opens with a status written
// as one: "**Done: ...", "**Done 2026-11-11**", "Dropped (D40)", "**Moved
// to X**", "**Done by AC11**". So "**Dead → delete** ..." is open work, not
// a dead row, and "moved from X" is open work brought in from another plan.
const NAMED_CLOSED = /^(done|dropped|moved|parked|superseded|retired|folded|closed)\b(?=\s*(?:[:,(.]|\*\*|\d{4}-|$)|\s+(?:to|by|in|into|as|with|under)\b|\s+`?[0-9a-f]{7,40}\b)/i;
const NAMED_GONE = /^(dropped|moved|parked|superseded|retired|folded)\b/i;
const cellClosed = (c, k, named) => {
  const s = c.replace(/^[*~_\s]+/, "");
  return k === named ? NAMED_CLOSED.test(s) : CLOSED.test(s) || COMMA_DONE.test(c.split(/\.[*_~]*\s/)[0]);
};
const cellGone = (c, k, named) => {
  const s = c.replace(/^[*~_\s]+/, "");
  return k === named ? NAMED_CLOSED.test(s) && NAMED_GONE.test(s) : GONE.test(s);
};
const closedRow = (row, named) => /^~~/.test(row[0] ?? "") || row.slice(1).some((c, k) => cellClosed(c, k + 1, named));
const plain = (s) => (s ?? "")
  .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
  .replace(/[`*_]/g, "")
  .replace(/\s+/g, " ")
  .trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…` : s);
const unquote = (s) => s.replace(/"[^"\n]*"|“[^”\n]*”|`[^`\n]*`/g, "");
const BOARD = /https:\/\/claude\.ai\/artifact\/[A-Za-z0-9]+/;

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

/**
 * Its rows, in the three ways plans write them:
 * - a table whose header's first cell is Row, # or ID, and that names the
 *   work, or whose IDs are all row IDs (`| Row | Room | Special work |`);
 * - under `## Rows`, a heading per row (`### CM1 The shared kit`), closed
 *   when a line of its section opens with the state (`**Done** 2026-11-30,
 *   ...`); a heading over a range (`### CM2–CM7 ...`) is not a row;
 * - either way, a bold note anywhere, `**CM2 Nalati: done** ...`, closes it.
 * A row written twice counts once, and a table's row wins over a heading's.
 */
function rows(text) {
  const lines = text.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("|") || !/^\|[\s:-]+\|/.test(lines[i + 1] ?? "")) continue;
    const header = cells(lines[i]).map((c) => plain(c).toLowerCase());
    if (!/^(row|#|id)$/.test(header[0] ?? "")) continue;
    // A rows table names the work, or lists row IDs (`| # | Decision |` is a list of decisions, not rows).
    const workish = header.slice(1).some((h) => WORKISH.test(h));
    if (!workish && header.some((h) => /decision|question|option|answer|verdict|pick/.test(h))) continue;
    // The cell that names the row: Work, an ask's words, else the second.
    let named = header.findIndex((h, k) => k > 0 && /^(work|row|title|what|problem|ask|.*words|finding)$/.test(h));
    // A table with no state column (a summary: `| Row | Work | Saves | Work |`) leaves a row's state to its heading.
    const stateless = !header.some((h) => /^(state|status|done|progress|owner.*|build|verdict)$/.test(h));
    if (named < 0) named = 1;
    // A long row can wrap onto lines that don't start with `|`: they belong to
    // the row above. A blank line or a heading ends the table.
    const table = [];
    for (i += 2; i < lines.length && lines[i].trim() && !/^#/.test(lines[i]); i++) {
      if (lines[i].startsWith("|") || !table.length) table.push(lines[i]);
      else table[table.length - 1] += ` ${lines[i].trim()}`;
    }
    const ids = table.map((l) => plain(cells(l.startsWith("|") ? l : `|${l}|`)[0]).replace(/^~~|~~$/g, "")).filter(Boolean);
    if (!workish && !(ids.length && ids.every((id) => ROW_ID.test(id)))) continue;
    for (const line of table) {
      const row = cells(line.startsWith("|") ? line : `|${line}|`);
      const id = plain(row[0]).replace(/^~~|~~$/g, "");
      if (!id) continue;
      const cell = row[named] ?? "";
      const bold = /\*\*(.+?)\*\*/.exec(cell)?.[1];
      const closed = closedRow(row, named);
      out.push({
        id,
        title: clip(plain(bold ?? cell.split(/(?<=\.)\s/)[0]).replace(/[.:;]+$/, ""), 90),
        closed,
        // Moved to another plan, dropped, folded: not this plan's work, so not counted.
        gone: closed && (/^~~/.test(row[0] ?? "") || row.slice(1).some((c, k) => cellGone(c, k + 1, named))),
        line,
        stateless,
      });
    }
  }

  // Heading rows, only inside a `## Rows` section.
  const head = new RegExp(`^#{3,4}\\s+(~~)?\\s*\\**(${ROW_ID_SRC})\\**(?=[\\s.:~*]|$)[.:]?\\s*(.*?)\\s*(~~)?\\s*$`);
  const heads = [];
  let inRows = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) inRows = /^##\s+rows\b/i.test(lines[i]);
    const m = inRows && head.exec(lines[i]);
    if (!m) continue;
    // Its section runs to the next heading. A line that opens with a state
    // written as one states it ("**Done** 2026-11-30, `24d1acd`", "Dropped:
    // ..."); prose ("Moved the camera ...", "Done when ...") doesn't.
    let said = /[(:]\s*(done|dropped|moved|parked)\b/i.exec(m[3])?.[1] ?? "";
    for (let j = i + 1; !said && j < lines.length && !/^#/.test(lines[j]); j++) {
      const t = lines[j].replace(/^[>\s]*(?:[-*]\s+)?[*~_\s]*/, "");
      if (NAMED_CLOSED.test(t)) said = NAMED_CLOSED.exec(t)[1];
    }
    const gone = Boolean(m[1]) || GONE.test(said);
    const closed = gone || /^done$/i.test(said) || CLOSED.test(said);
    heads.push({ id: m[2], title: clip(plain(m[3]).replace(/[.:;]+$/, ""), 90), closed, gone, line: lines[i] });
  }

  // `**CM2 Nalati: done**`: a bold note that closes a row.
  const note = new RegExp(`\\*\\*(${ROW_ID_SRC})\\b[^*\\n]*?:\\s*([Dd]one|[Dd]ropped|[Mm]oved|[Pp]arked)\\b[^*\\n]*\\*\\*`, "g");
  const noted = new Map();
  for (const n of text.matchAll(note)) noted.set(n[1], n[2].toLowerCase());

  // One row per ID. The first table that lists an ID owns it (two tables:
  // done if either says done); a heading counts for IDs no table lists.
  // A bold note closes a row its own line left open.
  const byId = new Map();
  const add = (r) => {
    const had = byId.get(r.id);
    if (!had) return byId.set(r.id, { ...r });
    if ((had.closed && !had.gone) || !(r.closed && !r.gone)) return;
    Object.assign(had, { closed: true, gone: false });
  };
  for (const r of out) add(r);
  // A heading also closes a row whose table has no state column: a summary table
  // (FAST-ENGINE-RELEASE's `| Row | Work | Saves | Work |`) lists every ID, and its
  // `### FER1` sections say done. A table that states a row's state still wins.
  for (const r of heads) if (!byId.has(r.id) || byId.get(r.id).stateless) add(r);
  for (const r of byId.values()) {
    const w = noted.get(r.id);
    if (!w || r.closed) continue;
    r.closed = true;
    r.gone = w !== "done";
  }
  return [...byId.values()];
}

/** A checklist of rows, for plans with no rows table: `- [x] **ZC1 Starter packs.** …`. */
function checklist(text) {
  const out = [];
  for (const line of text.split("\n")) {
    const m = /^- \[([ xX])\]\s*(~~)?\s*\*\*([A-Z]{1,8}(?:\d+[a-z]?|-[A-Z0-9]+))\b[.:]?\s*(.*?)\*\*/.exec(line);
    if (!m) continue;
    const gone = Boolean(m[2]) || /^- \[[ xX]\]\s*~~/.test(line);
    out.push({ id: m[3], title: clip(plain(m[4]).replace(/[.:;]+$/, ""), 90), closed: m[1] !== " " || gone, gone, line });
  }
  return out;
}

// What is true now: the State without its lead ("in progress, 2026-11-29: ").
const summarize = (state) => clip(plain(state.replace(/^[^:]{0,80}?\d{4}-\d{2}-\d{2}[^:]{0,40}:\s*/, "").replace(/^[a-z ]{1,30}:\s*/i, "")), 320);

const STATE_START = /^(?:>\s*)?(?:\*\*)?(?:State|Status):(?:\*\*)?\s*(.*)$/;

/**
 * A plan's State, both styles: `> **State:** x` (its `>` lines after it, up
 * to the next `> **Field:**`) or `**State:** x` / `Status: x` (its lines up
 * to a blank line). Raw markdown, or "" when the plan has none.
 */
function stateOf(lines) {
  const at = lines.findIndex((l) => STATE_START.test(l));
  if (at < 0) return "";
  const quoted = lines[at].startsWith(">");
  const parts = [STATE_START.exec(lines[at])[1]];
  for (const l of lines.slice(at + 1)) {
    if (quoted ? !/^>\s*\S/.test(l) || /^>\s*\*\*[A-Z][\w ]*:\*\*/.test(l) : !l.trim() || /^(#|\||>|\*\*[A-Z][\w ]*:\*\*)/.test(l)) break;
    parts.push(l.replace(/^>\s?/, ""));
  }
  return parts.join(" ").replace(/^\s*\**\s*/, "");
}

/** Who "waiting on" means: the owner's first name, or you. */
function onYouRe(owner) {
  const who = (owner.split(/\s+/)[0] || "").replace(/[^\p{L}\p{N}-]/gu, "");
  const him = `(${who ? `${who}|` : ""}you)`;
  // "waiting on Jake", "blocked on you", and "held for Jake's go", "waits for Jake".
  return new RegExp(`\\b(?:(?:waiting|waits|blocked)\\s+on|(?:held|wait|waits|waiting)\\s+for)\\s+${him}\\b`, "i");
}

/**
 * Where a plan stands from its State, folder and rows: kind is "progress" |
 * "draft" | "parked" | "done" ("active" is decided later, with agents and
 * commits). The State's lead ("draft, parked (J366 ...): ...") is read up to
 * its first colon, bracket or date, so "draft, parked" is parked.
 */
function judge({ path, state, done, total, open, owner }) {
  const onYou = onYouRe(owner);
  const word = (/^([a-z][a-z ]*?)(?=[,:.(]|\s+\d|$)/i.exec(plain(state))?.[1] ?? "").trim().toLowerCase();
  const lead = plain(state).split(/[:(]|\d{4}-\d{2}/)[0].toLowerCase();
  const seg = path.split("/");
  const base = seg[seg.length - 1];
  let kind = "progress";
  if (seg.some((s) => /^parked$/i.test(s)) || /^(parked|later)\b/.test(word) || /\bparked\b/.test(lead)) kind = "parked";
  else if (seg.some((s) => /^review$/i.test(s)) || /^0review-/.test(base) || /^(draft|ready for review|review|waiting on)/.test(word)) kind = "draft";
  else if (/^(done|complete|completed|closed|archived|finished)\b/.test(word) || (total > 0 && done === total && !/^(building|in progress|active|live)/.test(word))) kind = "done";
  const stateOnYou = onYou.test(unquote(state));
  // Drafts wait on review and parked plans on being picked up again: neither is flagged.
  const waiting = kind !== "draft" && kind !== "parked" && (stateOnYou || open.some((r) => r.waiting));
  const blocked = !waiting && (/^blocked\b/.test(word) || open.some((r) => r.blocked));
  // Held: stopped until someone says go ("held, 2026-11-30: CM3–CM9 wait for his go").
  const held = !waiting && !blocked && /^(held|on hold|paused)\b/.test(word);
  return { word, kind, waiting, blocked, held };
}

/**
 * One plan file → what the panel shows, or null when it isn't a plan any more.
 * `parsed` is the repo parser's reading of it (plans-cli.mjs --json), when the
 * repo has one: its rows, N of M and open rows win over the reader here.
 */
export function parsePlan(path, text, owner = "", parsed = null) {
  if (/^<!-- moved-stub/.test(text)) return null;
  const onYou = onYouRe(owner);
  const blockedRe = /\bblocked\b/i;

  const lines = text.split("\n");
  const title = plain(lines.find((l) => /^# /.test(l))?.slice(2) ?? "");
  const state = stateOf(lines);
  const summary = summarize(state);
  const board = BOARD.exec(state)?.[0] ?? BOARD.exec(lines.slice(0, 40).join("\n"))?.[0] ?? null;

  // A rows table counts; else the Progress line; else a checklist of rows.
  const progress = /\*\*Progress:\*\*\s*\**\s*(\d+)\s+of\s+(\d+)/.exec(text);
  const table = rows(text);
  let all = table.length ? table : checklist(text);
  all = all.filter((r) => !r.gone);
  let done = all.filter((r) => r.closed).length;
  let total = all.length;
  if (progress && !table.length) {
    done = Number(progress[1]);
    total = Number(progress[2]);
  }
  let open = all.filter((r) => !r.closed).map((r) => ({
    id: r.id,
    title: r.title,
    waiting: onYou.test(unquote(r.line)),
    blocked: !onYou.test(unquote(r.line)) && blockedRe.test(unquote(r.line.split("|").slice(2).join("|"))),
  }));
  if (parsed?.rows) {
    // The format's open rows: not done, dropped or moved; a parked row stays open (PLAN-FORMAT D2, D3).
    done = parsed.done;
    total = parsed.total;
    open = parsed.rows.filter((r) => !["done", "dropped", "moved"].includes(r.state)).map((r) => {
      const line = lines[r.line - 1] ?? "";
      const you = onYou.test(unquote(line));
      return { id: r.id, title: r.title, waiting: you, blocked: !you && (r.state === "blocked" || r.state === "waiting" || blockedRe.test(unquote(line.split("|").slice(2).join("|")))) };
    });
  }

  const base = path.split("/").pop();
  return {
    path,
    id: planId(path),
    title,
    stated: Boolean(state.trim()),
    state: plain(state),
    summary,
    board,
    done,
    total,
    open,
    ...judge({ path, state, done, total, open, owner }),
    drafted: /^(?:0review-)?\d{4}-(\d{2}-\d{2})-/.exec(base)?.[1] ?? null,
  };
}

/**
 * Where a plan file sits among sagas: null when in no saga, false when in a
 * saga's notes folder (not a plan), else { folder, parent } (the innermost
 * saga folder, and the saga folder around it or null).
 */
export function sagaSpot(path) {
  const seg = path.split("/");
  const at = [];
  for (let i = 2; i < seg.length - 1; i++) if (/-saga$/i.test(seg[i])) at.push(i);
  if (!at.length) return null;
  const j = at[at.length - 1];
  const rest = seg.slice(j + 1);
  if (rest.length > 2 || (rest.length === 2 && !/^(review|parked)$/i.test(rest[0]))) return false;
  const folder = seg.slice(0, j + 1).join("/");
  const parent = at.length > 1 ? seg.slice(0, at[at.length - 2] + 1).join("/") : null;
  return { folder, parent };
}

/** The person whose plans root a path is in (`docs/plans-jake/...` → jake), or "" for the shared docs/plans. */
export const personOf = (path) => /^docs\/plans-([a-z][a-z0-9]*)\//.exec(path)?.[1] ?? "";

/** A plan's key for matching agents by name: lower case letters and digits only. */
export const key = (s) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

const RANK = { active: 0, progress: 1, draft: 2, parked: 3, done: 4 };
// The rows a saga's bar counts: its building plans (and done ones) when it is
// building, else the plans at its own stage. Drafts' rows are proposals.
const TIER = { active: "build", progress: "build", done: "build", draft: "draft", parked: "parked" };
const pct = (p) => (p.total ? p.done / p.total : 0);
const flag = (p) => (p.waiting ? 0 : p.blocked ? 1 : p.held ? 2 : 3);
const byFlag = (a, b) => flag(a) - flag(b) || RANK[a.kind] - RANK[b.kind] || pct(b) - pct(a) || a.id.localeCompare(b.id);
const byDraft = (a, b) => (b.drafted ?? "").localeCompare(a.drafted ?? "") || a.id.localeCompare(b.id);
const byParked = (a, b) => pct(b) - pct(a) || a.id.localeCompare(b.id);

/** A list of plans in the panel's order: by stage, then waiting and blocked first, then the furthest along. */
export function sortPlans(list) {
  return [...list].sort((a, b) => RANK[a.kind] - RANK[b.kind] || (a.kind === "draft" ? byDraft(a, b) : a.kind === "parked" ? byParked(a, b) : byFlag(a, b)));
}

/**
 * Every plan, by status, and the sagas they sit in:
 * { groups: { active, progress, draft, parked }, sagas: [saga], sagaOrder,
 * people }. Each group holds every live plan at that stage, a saga's
 * members (sagaKey, sagaLabel) as well as loose ones; a saga's main plan,
 * done plans and done sagas are left out. A saga is { key, name, repo, root, folder,
 * master, title, summary, board, plans, sagas, kind, waiting,
 * blocked, done, total, counts, agent, ticked }; repo is "" for this repo.
 */
export function groupPlans(dump, liveKeys = [], activeWindow = 15 * 60) {
  const sagas = new Map();
  const loose = [];
  const sagaAt = (repo, root, folder) => {
    const k = `${repo}\t${folder.toLowerCase()}`;
    if (!sagas.has(k)) {
      sagas.set(k, { key: k, name: folder.split("/").pop().toUpperCase(), repo, root, folder, person: personOf(folder), master: null, plans: [], sagas: [], parent: null });
    }
    return sagas.get(k);
  };

  for (const f of dump.files) {
    if (!/plan\.md$/i.test(f.path)) continue;
    const spot = sagaSpot(f.path);
    if (spot === false) continue;
    const p = parsePlan(f.path, f.text, dump.owner, f.repo ? null : dump.parsed?.get(f.path) ?? null);
    if (!p) continue;
    Object.assign(p, { key: `${f.repo}\t${f.path}`, repo: f.repo, root: f.root, ticked: f.ticked, person: personOf(f.path) });
    if (!spot) {
      if (!f.repo) loose.push(p);
      continue;
    }
    const saga = sagaAt(f.repo, f.root, spot.folder);
    if (spot.parent) saga.parent = sagaAt(f.repo, f.root, spot.parent);
    saga.plans.push(p);
  }

  // The main plan: the one *-master-PLAN.md, else the one whose State says "saga master".
  for (const saga of sagas.values()) {
    const named = saga.plans.filter((p) => /-master-plan\.md$/i.test(p.path));
    const said = saga.plans.filter((p) => /\bsaga master\b/i.test(p.state));
    saga.master = named.length === 1 ? named[0] : said.length === 1 ? said[0] : null;
    saga.plans = saga.plans.filter((p) => p !== saga.master);
    const m = saga.master;
    // A member with no State line stands where the saga's main plan stands.
    if (m && m.kind !== "done") for (const p of saga.plans) if (!p.stated) p.kind = m.kind;
    if (saga.parent) saga.parent.sagas.push(saga);
  }

  // Who's on it: a working agent named for the plan, or a tick in the last 15 min.
  const live = (p) => {
    p.ticked ??= null;
    p.agent = null;
    if (p.kind !== "progress") return;
    const k = key(p.id);
    p.agent = k.length >= 4 ? liveKeys.find((a) => a.key.includes(k)) ?? null : null;
    if (p.agent || (p.ticked && dump.now - p.ticked < activeWindow)) p.kind = "active";
  };
  for (const p of loose) live(p);
  for (const saga of sagas.values()) for (const p of saga.plans) live(p);

  // A saga stands where its furthest-along live plan or inner saga stands.
  const sum = (saga) => {
    for (const s of saga.sagas) sum(s);
    const m = saga.master;
    const units = [...saga.plans, ...saga.sagas];
    const livePlans = units.filter((u) => u.kind !== "done");
    // With no live member it stands where its main plan does.
    saga.kind = livePlans.length
      ? livePlans.reduce((k, u) => (RANK[u.kind] < RANK[k] ? u.kind : k), "done")
      : m?.kind === "progress" || m?.kind === "draft" || m?.kind === "parked" ? m.kind : "done";
    const sk = key(saga.name.replace(/-saga$/i, ""));
    saga.agent = units.find((u) => u.agent)?.agent ?? (sk.length >= 4 ? liveKeys.find((a) => a.key.includes(sk)) ?? null : null);
    if (saga.agent && saga.kind === "progress") saga.kind = "active";
    const tier = TIER[saga.kind];
    const counted = units.filter((u) => TIER[u.kind] === tier);
    saga.done = counted.reduce((n, u) => n + u.done, 0);
    saga.total = counted.reduce((n, u) => n + u.total, 0);
    saga.waiting = Boolean(m?.waiting) || livePlans.some((u) => u.waiting);
    saga.blocked = !saga.waiting && (Boolean(m?.blocked) || livePlans.some((u) => u.blocked));
    saga.ticked = Math.max(0, ...units.map((u) => u.ticked ?? 0), m?.ticked ?? 0) || null;
    saga.counts = { active: 0, progress: 0, draft: 0, parked: 0, done: 0 };
    for (const p of saga.plans) saga.counts[p.kind]++;
    saga.id = saga.name;
    saga.title = m?.title || "";
    saga.summary = m?.summary || "";
    saga.board = m?.board ?? null;
    saga.drafted = m?.drafted ?? null;
    saga.plans = sortPlans(saga.plans);
    saga.sagas = sortPlans(saga.sagas);
  };
  for (const saga of sagas.values()) if (saga.master) live(saga.master);
  const top = [...sagas.values()].filter((s) => !s.parent);
  for (const s of top) sum(s);
  // An inner saga is named with the sagas around it: MULTI-REPO-SAGA › MMO-SAGA.
  const label = (s, outer) => {
    s.label = outer ? `${outer} › ${s.name}` : s.name;
    for (const c of s.sagas) label(c, s.label);
  };
  for (const s of top) label(s, "");
  for (const s of sagas.values()) {
    delete s.parent;
    for (const p of [s.master, ...s.plans].filter(Boolean)) Object.assign(p, { saga: s.name, sagaKey: s.key, sagaLabel: s.label, sagaRepo: s.repo });
    if (s.master) s.master.main = true;
  }

  // Status first: every live plan, a saga's members too, in the group for
  // where it stands; the panel sorts each group's plans into sagas. A saga's
  // main plan is left out: it is the saga's book-keeping (no rows, never
  // finished or archived), not a plan to complete.
  // A day's asks (`…-asks-PLAN.md`) sit in their own group, whether built
  // now, started or drafted; a parked one stays parked.
  const groups = { active: [], progress: [], asks: [], draft: [], parked: [] };
  const inSagas = [...sagas.values()].flatMap((s) => s.plans);
  const isAsks = (p) => /^Asks \d/.test(p.id) && p.kind !== "parked";
  for (const p of [...loose, ...inSagas]) if (p.kind !== "done") groups[isAsks(p) ? "asks" : p.kind].push(p);
  groups.active.sort(byFlag);
  groups.progress.sort(byFlag);
  groups.asks.sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.id.localeCompare(a.id));
  groups.draft.sort(byDraft);
  groups.parked.sort(byParked);
  const shown = top.filter((s) => s.kind !== "done");
  // Whose plans these are: each plans root with something to show ("" is the shared docs/plans).
  const people = [...new Set(Object.values(groups).flat().map((u) => u.person ?? ""))].sort();
  // The order sagas list in, inside each status group: waiting first, then the furthest along.
  const sagaOrder = sortPlans([...sagas.values()]).map((s) => s.key);
  return { sagas: sortPlans(shown), groups, people, sagaOrder };
}
