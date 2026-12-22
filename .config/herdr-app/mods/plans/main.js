// Plans: every plan in the current tab's repo's plans roots (docs/plans, and
// each person's docs/plans-<folder>), as a slide-over on the right half of
// the window. Grouped by status (actively building, in progress, draft /
// review, parked); inside each, an outline: the plans of each saga (a
// <NAME>-SAGA/ folder of plans, meta J446/J543) under a plain section
// header, then the plans in no saga under "No saga". A saga's main plan is
// its book-keeping, not a plan to finish, so it isn't listed. Each plan
// shows its rows done and % done, and says when it waits on you or is
// blocked. Click a plan for what it needs from you, where it stands and
// what's left.
//
// The reading is parse.js (plain JS, `node test.mjs <repo>` runs it). It runs
// on the space's machine through exec, so a space on the mini shows the
// mini's checkout. Opened by the Plans button (plans-button), which cmd-o
// and the palette also reach; Esc or a click on the left half closes it.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, panes, terminals, spaces, focused, exec, run, theme, props, closeOverlay, shared, setShared } from "herdr";
import { DUMP, parseDump, groupPlans, key } from "./parse.js";

const MONO = "JetBrains Mono";
const REFRESH_MS = 15000;

const GROUPS = [
  { id: "active", name: "Actively building", hint: "an agent is on it, or it was ticked in the last 15 min" },
  { id: "progress", name: "In progress", hint: "started, nobody on it right now" },
  { id: "asks", name: "Asks", hint: "a day's asks, live ones first" },
  { id: "draft", name: "Draft / review", hint: "pending you" },
  { id: "parked", name: "Parked", hint: "parked" },
];

// Tints that read on dark and light themes alike.
const TONE = {
  waiting: { fg: "#f3a06b", bg: "#f08a4b26", bar: "#f08a4b", label: "Waiting on you" },
  blocked: { fg: "#f08080", bg: "#e5534b26", bar: "#e5534b", label: "Blocked" },
  alone: { fg: "#7fcf9b", bg: "#3fb95026", bar: "#5b8def", label: "Can finish on its own" },
  live: { fg: "#e9b44c", bar: "#e0a83a" },
  draft: { bar: "#8a8a90" },
  parked: { bar: "#6a6a70" },
};

function ago(s, now) {
  const m = Math.max(0, Math.round((now - s) / 60));
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}
const clock = (s) => new Date(s * 1000).toTimeString().slice(0, 5);
// A folder with the home folder (on any machine) as ~.
const tilde = (p) => p.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
// Each repo's own color, the same every time: hues that read on dark and light themes alike.
const HUES = ["#5b8def", "#7fcf9b", "#f3a06b", "#c792ea", "#e9b44c", "#f07178", "#4fc1c9", "#ff8fb1"];
const hueOf = (name) => HUES[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length];
const pctOf = (p) => (p.total ? Math.round((p.done / p.total) * 100) : 0);

// Where to look, on the focused space's machine. The focused pane's folder
// is the only one read (else the tab's first pane's, else the space's). The
// rest, in order (this tab's panes, this space's folder, then every other
// space on the machine, its folder and its panes'), are only offered: when
// the focused repo has no plans, the empty state lists the ones that have
// some. It never shows another repo's plans as if they were this one's.
function here() {
  const f = focused();
  const all = spaces();
  const space = all.find((s) => s.id === f?.space) ?? all.find((s) => s.active);
  const machine = space?.machine ?? null;
  const tab = f?.tab ?? space?.tabs.find((t) => t.active)?.id;
  const ps = panes();
  const inTab = ps.filter((p) => p.tab === tab && p.cwd);
  const focus = [props()?.dir, f?.cwd, ...inTab.filter((p) => p.focused).map((p) => p.cwd), ...inTab.map((p) => p.cwd), space?.folder];
  const others = [];
  for (const s of [space, ...all.filter((s) => s !== space && (s.machine ?? null) === machine)]) {
    if (!s) continue;
    const tabs = new Set(s.tabs.map((t) => t.id));
    others.push(s.folder, ...ps.filter((p) => tabs.has(p.tab)).map((p) => p.cwd));
  }
  const cwds = [...new Set([...focus, ...others].filter(Boolean))];
  return { cwd: cwds[0] ?? null, cwds, machine, space: space?.id ?? null };
}

// The working agents, as names to match plans by: their space, tab, pane and
// title, and the terminal's goal= and plan= labels. Only agents in the repos
// read.
function liveKeys(roots) {
  const labels = new Map(terminals().map((t) => [t.address, t.labels ?? {}]));
  const cwds = new Map(panes().map((p) => [p.pane, p.cwd]));
  const out = [];
  for (const a of agents()) {
    if (a.status !== "working") continue;
    const cwd = cwds.get(a.pane);
    if (cwd && roots.length && !roots.some((r) => cwd.startsWith(r))) continue;
    const l = labels.get(a.address) ?? {};
    const where = a.space_name || a.tab_name || a.title;
    for (const s of [l.plan, l.goal, a.space_name, a.tab_name, a.pane_name, a.title]) {
      if (s) out.push({ key: key(s), address: a.address, name: where });
    }
  }
  return out;
}

export default class Plans extends View {
  init(_props, cx) {
    this.where = here();
    this.dump = null;
    this.data = null; // { sagas, groups }
    this.error = "";
    this.nav = []; // the plan shown in detail, by key
    this.folded = new Set(["parked"]); // folded groups: status ids and saga keys (sagas start open)
    this.many = false;
    if (props()?.overlay) setShared("plans.overlay", props().overlay);
    this.load(cx);
    cx.timer.every(REFRESH_MS, (cx) => this.load(cx));
  }

  load(cx) {
    if (this.loading || !this.where.cwd) return;
    this.loading = true;
    const where = this.where;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", DUMP, "sh", ...where.cwds], { on: where.machine, timeout: 20000 });
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `exit ${r.code}`);
        // Another folder was picked while this one read: drop it, read that one.
        if (where === this.where) {
          this.dump = parseDump(r.stdout);
          this.data = groupPlans(this.dump, liveKeys(this.dump.repos.map((r) => r.root).filter(Boolean)));
          this.error = "";
        }
      } catch (e) {
        if (where === this.where) this.error = String(e?.message ?? e);
      }
      this.loading = false;
      if (where !== this.where) this.load(cx);
      cx.notify();
    });
  }

  dismiss() {
    closeOverlay(props()?.overlay);
  }

  // Herdr's last call when the overlay goes (Esc, a click on the left half,
  // the button again): the button reads this to toggle.
  close() {
    if (shared("plans.overlay") === props()?.overlay) setShared("plans.overlay", null);
  }

  // Every saga, inner ones too, and every plan, by key.
  find(k) {
    const walk = (sagas) => {
      for (const s of sagas) {
        if (s.key === k) return s;
        if (s.master?.key === k) return s.master;
        const p = s.plans.find((x) => x.key === k) ?? walk(s.sagas);
        if (p) return p;
      }
      return null;
    };
    if (!this.data) return null;
    return walk(this.data.sagas) ?? Object.values(this.data.groups).flat().find((p) => p.key === k) ?? null;
  }

  go(cx, k) {
    this.nav.push(k);
    cx.notify();
  }

  back(cx) {
    this.nav.pop();
    cx.notify();
  }

  render(cx) {
    const t = theme();
    // A refresh can drop what was open (archived, moved): fall back to what's left.
    while (this.nav.length && !this.find(this.nav[this.nav.length - 1])) this.nav.pop();
    const open = this.nav.length ? this.find(this.nav[this.nav.length - 1]) : null;
    // The left half dims the window and closes the panel when clicked.
    return h_flex()
      .size_full()
      .child(div().id("plans-scrim").flex_1().h_full().bg("#00000059").on_click(() => this.dismiss()))
      .child(
        v_flex()
          .id("plans-panel")
          .flex_1()
          .h_full()
          .min_w(0)
          .bg(t.chrome)
          .border_l(1)
          .border_color(t.border)
          .rounded_l(14)
          .shadow_lg()
          .text_color(t.foreground)
          .on_click((_e, cx) => cx.stop_propagation())
          .child(open ? this.detail(t, open, cx) : this.list(t, cx)),
      );
  }

  header(t, left) {
    return h_flex()
      .flex_none()
      .px(24)
      .pt(18)
      .pb(12)
      .gap(10)
      .items_center()
      .child(left)
      .child(div().flex_1())
      .child(
        div()
          .id("plans-close")
          .w(30)
          .h(30)
          .rounded(7)
          .flex()
          .items_center()
          .justify_center()
          .text_size(18)
          .text_color(t.muted)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click(() => this.dismiss())
          .child("×"),
      );
  }

  list(t, cx) {
    const d = this.dump;
    const repo = d?.root ? d.root.split("/").pop() : this.where.cwd ?? "";
    const left = h_flex()
      .gap(10)
      .items_baseline()
      .when(Boolean(this.home), (el) =>
        el.child(
          div()
            .id("plans-home")
            .text_size(13)
            .text_color(t.muted)
            .cursor_pointer()
            .hover((s) => s.text_color(t.foreground))
            .on_click((_e, cx) => this.goHome(cx))
            .child(`← ${this.home?.name ?? ""}`),
        ),
      )
      .child(div().text_size(18).font_semibold().child("Plans"))
      .child(div().font_family(MONO).text_size(12).text_color(t.muted).child(`${repo}${this.where.machine ? ` on ${this.where.machine}` : ""}${d ? ` · ${clock(d.now)}` : ""}`));

    let body;
    if (this.error) body = this.note(t, `Couldn't read the plans: ${this.error}`);
    else if (!d) body = this.note(t, this.where.cwd ? "Reading the plans…" : "No folder here: focus a terminal in a repo.");
    else if (!d.files.length) body = this.empty(t, d);
    else {
      const { groups, people } = this.data;
      // Plans from more than one plans root (docs/plans-jake, docs/plans-adam ...) say whose they are.
      this.many = people.length > 1;
      body = v_flex()
        .id("plans-list")
        .flex_1()
        .min_h(0)
        .pb(16)
        .overflow_y_scrollbar()
        .children(GROUPS.map((g) => this.group(t, g, groups[g.id], cx)));
    }
    return v_flex().size_full().child(this.header(t, left)).child(body);
  }

  note(t, text) {
    return div().px(24).py(20).text_size(13).text_color(t.muted).child(text);
  }

  // No plans in this repo: say so, then list the repos open elsewhere on this
  // machine that have plans. A click reads that one instead; ← goes back.
  empty(t, d) {
    const root = d.root || this.where.cwd;
    const name = root.split("/").pop();
    const alts = d.alts ?? [];
    const hero = h_flex()
      .flex_none()
      .mx(24)
      .mt(12)
      .mb(20)
      .p(18)
      .gap(16)
      .items_center()
      .rounded(14)
      .border_1()
      .border_color(t.border)
      .bg(t.surface)
      .child(this.tile(t, name, 44, 18))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(4)
          .child(div().text_size(17).font_semibold().child(`No plans in ${name}`))
          .child(div().text_size(12).text_color(t.muted).child(alts.length ? "Nothing under docs/plans here yet. Open another repo's plans:" : "Nothing under docs/plans here yet."))
          .child(div().truncate().font_family(MONO).text_size(11).text_color(t.dim).child(tilde(root))),
      );
    const cards = alts.map((a, i) => {
      const n = a.root.split("/").pop();
      const hue = hueOf(n);
      return h_flex()
        .id(`plans-alt-${i}`)
        .flex_none()
        .w(320)
        .p(14)
        .gap(12)
        .items_center()
        .rounded(12)
        .border_1()
        .border_color(`${hue}40`)
        .bg(`${hue}0f`)
        .cursor_pointer()
        .hover((s) => s.bg(`${hue}24`).border_color(hue))
        .on_click((_e, cx) => this.open(cx, a.root))
        .child(this.tile(t, n, 38, 16))
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(3)
            .child(div().truncate().text_size(14).font_semibold().child(n))
            .child(div().truncate().font_family(MONO).text_size(11).text_color(t.dim).child(tilde(a.root.split("/").slice(0, -1).join("/")) || "/")),
        )
        .child(
          v_flex()
            .flex_none()
            .items_end()
            .child(div().font_family(MONO).text_size(20).font_semibold().text_color(hue).child(String(a.count)))
            .child(div().text_size(10).text_color(t.dim).child(a.count === 1 ? "plan" : "plans")),
        )
        .child(div().flex_none().text_size(16).text_color(t.dim).child("›"));
    });
    return v_flex()
      .id("plans-empty")
      .flex_1()
      .min_h(0)
      .pb(24)
      .overflow_y_scrollbar()
      .child(hero)
      .when(alts.length > 0, (el) =>
        el
          .child(
            h_flex()
              .flex_none()
              .px(24)
              .pb(10)
              .gap(8)
              .items_baseline()
              .child(div().text_size(13).font_semibold().child("Repos with plans"))
              .child(div().text_size(13).text_color(t.muted).child(String(alts.length)))
              .child(div().flex_1())
              .child(div().text_size(11).text_color(t.dim).child(`open on ${this.where.machine ?? "this computer"}`)),
          )
          .child(h_flex().flex_none().flex_wrap().px(24).gap(12).children(cards)),
      );
  }

  // A repo's letter on a tile in its own color, like the sidebar's spaces.
  tile(t, name, size, text) {
    const hue = hueOf(name);
    return div()
      .flex_none()
      .w(size)
      .h(size)
      .rounded(Math.round(size / 4))
      .flex()
      .items_center()
      .justify_center()
      .bg(`${hue}33`)
      .border_1()
      .border_color(`${hue}66`)
      .text_size(text)
      .font_semibold()
      .text_color(hue)
      .child((name.match(/[a-z0-9]/i)?.[0] ?? "?").toUpperCase());
  }

  // Read another folder's plans in this panel (from the empty state's list).
  open(cx, root) {
    if (!this.home) this.home = { ...this.where, name: (this.dump?.root || this.where.cwd).split("/").pop() };
    this.where = { ...this.where, cwd: root, cwds: [root] };
    this.dump = this.data = null;
    this.nav = [];
    cx.notify();
    this.load(cx);
  }

  // Back to the folder the panel opened on.
  goHome(cx) {
    this.where = this.home;
    this.home = null;
    this.dump = this.data = null;
    this.nav = [];
    cx.notify();
    this.load(cx);
  }

  groupHead(t, g, count) {
    const folded = this.folded.has(g.id);
    return h_flex()
      .id(`plans-g-${g.id}`)
      .flex_none()
      .px(24)
      .pt(14)
      .pb(8)
      .gap(10)
      .items_center()
      .border_t(1)
      .border_color(t.border)
      .cursor_pointer()
      .on_click((_e, cx) => {
        folded ? this.folded.delete(g.id) : this.folded.add(g.id);
        cx.notify();
      })
      .child(div().w(10).text_size(10).text_color(t.dim).child(folded ? "▸" : "▾"))
      .child(div().text_size(13).font_semibold().child(g.name))
      .child(div().text_size(13).text_color(t.muted).child(String(count)))
      .child(div().flex_1())
      .child(div().text_size(11).text_color(t.dim).child(g.hint));
  }

  // A status group, as an outline: its plans that sit in a saga under a
  // plain section header per saga, then the rest under "No saga" (straight
  // in the group when it holds no saga). Only the status groups fold.
  group(t, g, plans, cx) {
    const folded = this.folded.has(g.id);
    const head = this.groupHead(t, g, plans.length);
    if (folded) return v_flex().flex_none().child(head);
    const bySaga = new Map();
    const loose = [];
    for (const p of plans) {
      if (!p.sagaKey) loose.push(p);
      else if (bySaga.has(p.sagaKey)) bySaga.get(p.sagaKey).push(p);
      else bySaga.set(p.sagaKey, [p]);
    }
    const order = this.data.sagaOrder.filter((k) => bySaga.has(k));
    const rows = [];
    for (const k of order) {
      const list = bySaga.get(k);
      const first = list[0];
      rows.push(this.subhead(t, first.sagaLabel, first.sagaRepo ? `in ${first.sagaRepo}` : "", first));
      for (const p of list) rows.push(this.row(t, p, 62));
    }
    if (order.length && loose.length) rows.push(this.subhead(t, "No saga", "", null));
    for (const p of loose) rows.push(this.row(t, p, order.length ? 62 : 46));
    if (!plans.length) rows.push(div().pl(46).pb(8).text_size(12).text_color(t.dim).child("None"));
    return v_flex().flex_none().child(head).children(rows);
  }

  // A section header inside a status group: a label, nothing to click.
  subhead(t, label, sub, who) {
    return h_flex()
      .flex_none()
      .pl(46)
      .pr(24)
      .pt(10)
      .pb(4)
      .gap(8)
      .items_baseline()
      .child(div().flex_none().text_size(11).font_semibold().text_color(t.dim).child(label))
      .when(Boolean(sub), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(sub)))
      .when(this.many && Boolean(who), (el) => el.child(this.who(t, who)));
  }

  // Whose plans root it is in, when the repo has more than one: jake, adam, shared.
  who(t, u) {
    return div().flex_none().px(6).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.dim).child(u.person || "shared");
  }

  // The plan's flag: waiting on you, blocked, or how it's moving.
  tag(t, p) {
    const now = this.dump.now;
    if (p.waiting || p.blocked) {
      const k = p.waiting ? TONE.waiting : TONE.blocked;
      return { el: div().text_size(11).font_semibold().px(8).py(3).rounded(5).text_color(k.fg).bg(k.bg).child(k.label), bar: k.bar };
    }
    // Held for a go that isn't yours (a release, another plan): it can't finish on its own either.
    if (p.held && (p.kind === "active" || p.kind === "progress")) {
      return { el: div().text_size(11).font_semibold().px(8).py(3).rounded(5).text_color(t.muted).bg(t.hover).child("Held"), bar: TONE.draft.bar };
    }
    if (p.kind === "active") {
      const text = p.agent ? "● agent working" : `● ticked ${ago(p.ticked, now)}`;
      return { el: div().text_size(11).text_color(TONE.live.fg).child(text), bar: TONE.live.bar };
    }
    if (p.kind === "progress") {
      return { el: div().text_size(11).font_semibold().px(8).py(3).rounded(5).text_color(TONE.alone.fg).bg(TONE.alone.bg).child(TONE.alone.label), bar: TONE.alone.bar };
    }
    const muted = p.kind === "draft" ? (p.drafted ? `drafted ${p.drafted}` : "draft") : p.kind === "done" ? "done" : "parked";
    return { el: div().text_size(11).text_color(t.dim).child(muted), bar: (TONE[p.kind] ?? TONE.parked).bar };
  }

  bar(t, p, color, w) {
    return div().w(w).h(5).rounded(3).bg(t.border).child(div().h(5).rounded(3).w(Math.round((w * pctOf(p)) / 100)).bg(color));
  }

  row(t, p, indent = 46) {
    const tag = this.tag(t, p);
    return h_flex()
      .id(`plans-p-${p.key}`)
      .flex_none()
      .h(34)
      .pl(indent)
      .pr(24)
      .gap(14)
      .items_center()
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.go(cx, p.key))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(10)
          .items_baseline()
          .child(div().flex_none().font_family(MONO).text_size(12).child(p.id))
          .when(this.many && !p.sagaKey, (el) => el.child(this.who(t, p)))
          .child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(p.title)),
      )
      .child(h_flex().w(164).flex_none().child(tag.el))
      .child(this.bar(t, p, tag.bar, 90))
      .child(div().w(52).flex_none().text_right().font_family(MONO).text_size(11).text_color(t.muted).child(p.total ? `${p.done} / ${p.total}` : "no rows"))
      .child(div().w(40).flex_none().text_right().font_family(MONO).text_size(12).font_medium().child(p.total ? `${pctOf(p)}%` : "—"));
  }

  section(t, title, right) {
    return h_flex()
      .items_center()
      .child(div().text_size(11).font_semibold().text_color(t.dim).child(title.toUpperCase()))
      .child(div().flex_1())
      .when(Boolean(right), (el) => el.child(div().text_size(12).text_color(t.dim).child(right ?? "")));
  }

  button(t, id, label, onClick, primary) {
    return div()
      .id(id)
      .h(34)
      .px(14)
      .flex()
      .items_center()
      .rounded(8)
      .text_size(13)
      .cursor_pointer()
      .border_1()
      .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground).border_color(t.solid))
      .when(!primary, (el) => el.bg(t.surface).border_color(t.border).hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => onClick(cx))
      .child(label);
  }

  // ← Plans, or ← the saga it was opened from; then where it sits.
  crumbs(t, where) {
    const up = this.nav.length > 1 ? this.find(this.nav[this.nav.length - 2]) : null;
    return h_flex()
      .gap(10)
      .items_center()
      .child(
        div()
          .id("plans-back")
          .text_size(13)
          .text_color(t.accent)
          .cursor_pointer()
          .on_click((_e, cx) => this.back(cx))
          .child(`← ${up?.name ?? up?.id ?? "Plans"}`),
      )
      .child(div().text_size(12).text_color(t.dim).child(`/ ${where}`));
  }

  detail(t, p, cx) {
    const now = this.dump.now;
    const root = p.root ?? this.dump.root;
    const group = p.main ? "main plan" : GROUPS.find((g) => g.id === p.kind)?.name ?? (p.kind === "done" ? "Done" : "");
    const tag = this.tag(t, p);
    const local = !this.where.machine;
    const left = this.crumbs(t, [p.saga, group].filter(Boolean).join(" / "));

    const top = v_flex()
      .flex_none()
      .px(24)
      .pb(18)
      .gap(4)
      .border_b(1)
      .border_color(t.border)
      .child(div().font_family(MONO).text_size(13).text_color(t.muted).child(p.id))
      .child(div().text_size(20).font_semibold().line_height(1.3).child(p.title || p.id))
      .child(
        h_flex()
          .mt(10)
          .gap(12)
          .items_center()
          .child(tag.el)
          .child(div().flex_1().h(6).rounded(3).bg(t.border).child(div().h(6).rounded(3).w(`${pctOf(p)}%`).bg(tag.bar)))
          .child(div().font_family(MONO).text_size(12).text_color(t.muted).child(p.total ? `${p.done} / ${p.total}` : "no rows"))
          .child(div().font_family(MONO).text_size(14).font_semibold().child(p.total ? `${pctOf(p)}%` : "—")),
      );

    const parts = [];
    // What it needs from you: first, only when it waits on you or is blocked.
    const stuck = p.open.filter((r) => (p.waiting ? r.waiting : r.blocked));
    if (p.waiting || p.blocked) {
      const k = p.waiting ? TONE.waiting : TONE.blocked;
      parts.push(
        v_flex()
          .gap(6)
          .p(16)
          .rounded(12)
          .border_1()
          .border_color(k.bar)
          .bg(k.bg)
          .child(div().text_size(11).font_semibold().text_color(k.fg).child(p.waiting ? "WHAT IT NEEDS FROM YOU" : "WHAT IT'S BLOCKED ON"))
          .children(
            stuck.length
              ? stuck.map((r) => div().text_size(14).font_semibold().child(`${r.id}: ${r.title}`))
              : [div().text_size(13).line_height(1.5).child(p.summary)],
          ),
      );
    }
    parts.push(v_flex().gap(8).child(this.section(t, "Where it stands")).child(div().text_size(13).line_height(1.55).child(p.summary || p.word || (p.saga ? "No State line: it stands where its saga's main plan does." : "No State line."))));
    parts.push(
      v_flex()
        .gap(8)
        .child(this.section(t, "What's left", `${p.open.length} open row${p.open.length === 1 ? "" : "s"}`))
        .child(
          v_flex()
            .rounded(10)
            .border_1()
            .border_color(t.border)
            .children(
              p.open.length
                ? p.open.map((r) =>
                    h_flex()
                      .gap(12)
                      .px(14)
                      .py(8)
                      .items_baseline()
                      .child(div().w(44).flex_none().font_family(MONO).text_size(12).text_color(t.dim).child(r.id))
                      .child(div().flex_1().min_w(0).text_size(13).child(r.title))
                      .when(r.waiting || r.blocked, (el) => el.child(div().flex_none().text_size(11).text_color(r.waiting ? TONE.waiting.fg : TONE.blocked.fg).child(r.waiting ? "waits on you" : "blocked"))),
                  )
                : [div().px(14).py(8).text_size(13).text_color(t.dim).child("No open rows.")],
            ),
        ),
    );
    const who = p.agent
      ? `${p.agent.name}: an agent is working on it`
      : p.ticked
        ? `Nobody right now · last ticked ${clock(p.ticked)} (${ago(p.ticked, now)})`
        : "Nobody right now · not ticked in the last 3 days";
    parts.push(v_flex().gap(8).child(this.section(t, "Who's on it")).child(div().text_size(13).text_color(t.muted).child(who)));

    const buttons = [];
    if (p.agent) {
      buttons.push(this.button(t, "plans-focus", "Go to the agent", () => {
        run("agent.focus", { terminal: p.agent.address });
        this.dismiss();
      }, true));
    } else if (p.kind === "progress" && !p.waiting && !p.blocked) {
      buttons.push(this.button(t, "plans-start", "Start an agent to finish it", () => {
        run("tab.new", {
          name: p.id,
          space: this.where.space,
          folder: root,
          argv: ["claude"],
          task: `Finish the plan ${p.path}: work its open rows in order, tick each one in the plan as it lands, and archive the plan when it is complete.`,
        });
        this.dismiss();
      }, true));
    }
    if (local) buttons.push(this.button(t, "plans-open", "Open plan", () => exec("open", [`${root}/${p.path}`]).catch(() => {})));
    if (p.board) buttons.push(this.button(t, "plans-board", "Board ↗", () => exec("open", [p.board]).catch(() => {})));

    return v_flex()
      .size_full()
      .child(this.header(t, left))
      .child(top)
      .child(v_flex().id("plans-detail").flex_1().min_h(0).px(24).py(18).gap(22).overflow_y_scrollbar().children(parts))
      .when(buttons.length > 0, (el) => el.child(h_flex().flex_none().gap(8).px(24).py(14).border_t(1).border_color(t.border).children(buttons)));
  }
}
