// Plans: every plan in the focused repo's docs/plans, as a slide-over on the
// right half of the window. Sagas first (a <NAME>-SAGA/ folder of plans with
// a main plan, meta J446/J543), one line each with the rows done across its
// plans; a click opens one, the arrow unfolds its plans in place. Then the
// loose plans grouped by status (actively building, in progress, draft /
// review, parked), each with its rows done and % done; a plan or saga
// waiting on you or blocked says so. Click a plan for what it needs from
// you, where it stands and what's left.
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
// What a saga's bar counts, by where the saga stands.
const TIER_WORDS = { active: "rows of its building plans", progress: "rows of its building plans", draft: "rows its drafts propose", parked: "rows of its parked plans" };
const clock = (s) => new Date(s * 1000).toTimeString().slice(0, 5);
const pctOf = (p) => (p.total ? Math.round((p.done / p.total) * 100) : 0);

// Where to look: the focused terminal's folder, on its space's machine.
function here() {
  const f = focused();
  const space = spaces().find((s) => s.id === f?.space) ?? spaces().find((s) => s.active);
  const tabs = new Set((space?.tabs ?? []).map((t) => t.id));
  const cwd = props()?.dir ?? f?.cwd ?? panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd ?? space?.folder ?? null;
  return { cwd, machine: space?.machine ?? null, space: space?.id ?? null };
}

// The working agents, as names to match plans by: their space, tab, pane and
// title, and the terminal's goal= and plan= labels. Only agents in the repos
// read (this one, and the repos its saga pointers lead to).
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
    this.nav = []; // what's open, innermost last: { saga: key } or { plan: key }
    this.folded = new Set(["parked"]);
    this.unfolded = new Set(); // sagas whose plans show in the list
    if (props()?.overlay) setShared("plans.overlay", props().overlay);
    this.load(cx);
    cx.timer.every(REFRESH_MS, (cx) => this.load(cx));
  }

  load(cx) {
    if (this.loading || !this.where.cwd) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", DUMP, "sh", this.where.cwd], { on: this.where.machine, timeout: 20000 });
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `exit ${r.code}`);
        this.dump = parseDump(r.stdout);
        this.data = groupPlans(this.dump, liveKeys(this.dump.repos.map((r) => r.root).filter(Boolean)));
        this.error = "";
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.loading = false;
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
          .child(!open ? this.list(t, cx) : open.plans ? this.sagaDetail(t, open, cx) : this.detail(t, open, cx)),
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
      .child(div().text_size(18).font_semibold().child("Plans"))
      .child(div().font_family(MONO).text_size(12).text_color(t.muted).child(`${repo}${this.where.machine ? ` on ${this.where.machine}` : ""}${d ? ` · ${clock(d.now)}` : ""}`));

    let body;
    if (this.error) body = this.note(t, `Couldn't read the plans: ${this.error}`);
    else if (!d) body = this.note(t, this.where.cwd ? "Reading docs/plans…" : "No folder here: focus a terminal in a repo.");
    else if (!d.files.length) body = this.note(t, `No plans: ${d.root || this.where.cwd} has no docs/plans/*-PLAN.md.`);
    else {
      const { sagas, groups } = this.data;
      body = v_flex()
        .id("plans-list")
        .flex_1()
        .min_h(0)
        .pb(16)
        .overflow_y_scrollbar()
        .when(sagas.length > 0, (el) => el.child(this.sagaGroup(t, sagas)))
        .children(GROUPS.map((g) => this.group(t, g, groups[g.id], cx)));
    }
    return v_flex().size_full().child(this.header(t, left)).child(body);
  }

  note(t, text) {
    return div().px(24).py(20).text_size(13).text_color(t.muted).child(text);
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

  group(t, g, plans, cx) {
    const folded = this.folded.has(g.id);
    const head = this.groupHead(t, g, plans.length);
    const rows = folded ? [] : plans.map((p) => this.row(t, p));
    if (!folded && !plans.length) rows.push(div().pl(46).pb(8).text_size(12).text_color(t.dim).child("None"));
    return v_flex().flex_none().child(head).children(rows);
  }

  // Sagas: one line each; the arrow unfolds its inner sagas and live plans.
  sagaGroup(t, sagas) {
    const g = { id: "sagas", name: "Sagas", hint: "a folder of plans with a main plan" };
    const rows = this.folded.has(g.id) ? [] : sagas.flatMap((s) => this.sagaRows(t, s, 0));
    return v_flex().flex_none().child(this.groupHead(t, g, sagas.length)).children(rows);
  }

  sagaRows(t, s, depth) {
    const open = this.unfolded.has(s.key);
    const out = [this.sagaRow(t, s, depth, open)];
    if (!open) return out;
    for (const c of s.sagas) out.push(...this.sagaRows(t, c, depth + 1));
    const live = s.plans.filter((p) => p.kind !== "done");
    for (const p of live) out.push(this.row(t, p, 46 + (depth + 1) * 20));
    if (!live.length && !s.sagas.length) out.push(div().pl(46 + (depth + 1) * 20).pb(8).text_size(12).text_color(t.dim).child("No open plans"));
    return out;
  }

  sagaRow(t, s, depth, open) {
    const tag = this.tag(t, s);
    const n = s.plans.length + s.sagas.length;
    const sub = s.repo ? `in ${s.repo}` : s.title;
    return h_flex()
      .id(`plans-s-${s.key}`)
      .flex_none()
      .h(34)
      .pl(24 + depth * 20)
      .pr(24)
      .gap(14)
      .items_center()
      .cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .on_click((_e, cx) => this.go(cx, s.key))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(10)
          .items_center()
          .child(
            div()
              .id(`plans-s-fold-${s.key}`)
              .w(12)
              .flex_none()
              .text_size(10)
              .text_color(t.dim)
              .cursor_pointer()
              .on_click((_e, cx) => {
                cx.stop_propagation();
                open ? this.unfolded.delete(s.key) : this.unfolded.add(s.key);
                cx.notify();
              })
              .child(open ? "▾" : "▸"),
          )
          .child(div().flex_none().font_family(MONO).text_size(12).font_semibold().child(s.name))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(`${n} plan${n === 1 ? "" : "s"}`))
          .child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(sub)),
      )
      .child(h_flex().w(164).flex_none().child(tag.el))
      .child(this.bar(t, s, tag.bar, 90))
      .child(div().w(52).flex_none().text_right().font_family(MONO).text_size(11).text_color(t.muted).child(s.total ? `${s.done} / ${s.total}` : "no rows"))
      .child(div().w(40).flex_none().text_right().font_family(MONO).text_size(12).font_medium().child(s.total ? `${pctOf(s)}%` : "—"));
  }

  // The plan's flag: waiting on you, blocked, or how it's moving.
  tag(t, p) {
    const now = this.dump.now;
    if (p.waiting || p.blocked) {
      const k = p.waiting ? TONE.waiting : TONE.blocked;
      return { el: div().text_size(11).font_semibold().px(8).py(3).rounded(5).text_color(k.fg).bg(k.bg).child(k.label), bar: k.bar };
    }
    if (p.kind === "active") {
      const text = p.agent ? "● agent working" : `● ticked ${ago(p.ticked, now)}`;
      return { el: div().text_size(11).text_color(TONE.live.fg).child(text), bar: TONE.live.bar };
    }
    if (p.kind === "progress") {
      return { el: div().text_size(11).font_semibold().px(8).py(3).rounded(5).text_color(TONE.alone.fg).bg(TONE.alone.bg).child(TONE.alone.label), bar: TONE.alone.bar };
    }
    const muted = p.kind === "draft" ? (p.drafted ? `drafted ${p.drafted}` : "draft") : "parked";
    return { el: div().text_size(11).text_color(t.dim).child(muted), bar: TONE[p.kind].bar };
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
    const group = GROUPS.find((g) => g.id === p.kind)?.name ?? (p.kind === "done" ? "Done" : "");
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
    if (p.remote) {
      parts.push(v_flex().gap(8).child(this.section(t, "What's left")).child(div().text_size(13).text_color(t.muted).child(`Its rows are in ${p.repo}, which has no checkout here: ${p.done} of ${p.total} done.`)));
    } else parts.push(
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
    } else if (p.kind === "progress" && !p.waiting && !p.blocked && !p.remote) {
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
    if (local && !p.remote) buttons.push(this.button(t, "plans-open", "Open plan", () => exec("open", [`${root}/${p.path}`]).catch(() => {})));
    if (p.url) buttons.push(this.button(t, "plans-github", "GitHub ↗", () => exec("open", [p.url]).catch(() => {})));
    if (p.board) buttons.push(this.button(t, "plans-board", "Board ↗", () => exec("open", [p.board]).catch(() => {})));

    return v_flex()
      .size_full()
      .child(this.header(t, left))
      .child(top)
      .child(v_flex().id("plans-detail").flex_1().min_h(0).px(24).py(18).gap(22).overflow_y_scrollbar().children(parts))
      .when(buttons.length > 0, (el) => el.child(h_flex().flex_none().gap(8).px(24).py(14).border_t(1).border_color(t.border).children(buttons)));
  }

  // A saga: where its main plan says it stands, what it needs from you, and
  // its plans by stage. Each opens its plan; an inner saga opens the same way.
  sagaDetail(t, s, cx) {
    const group = GROUPS.find((g) => g.id === s.kind)?.name ?? "";
    const tag = this.tag(t, s);
    const local = !this.where.machine;
    const m = s.master;
    const left = this.crumbs(t, ["Sagas", s.repo && `in ${s.repo}`].filter(Boolean).join(" "));
    const counts = ["active", "progress", "draft", "parked"].filter((k) => s.counts[k]).map((k) => `${s.counts[k]} ${{ active: "building", progress: "in progress", draft: "draft", parked: "parked" }[k]}`);

    const top = v_flex()
      .flex_none()
      .px(24)
      .pb(18)
      .gap(4)
      .border_b(1)
      .border_color(t.border)
      .child(div().font_family(MONO).text_size(13).text_color(t.muted).child(`${s.name}${s.repo ? ` · in ${s.repo}` : ""}`))
      .child(div().text_size(20).font_semibold().line_height(1.3).child(s.title || s.name))
      .child(
        h_flex()
          .mt(10)
          .gap(12)
          .items_center()
          .child(tag.el)
          .child(div().flex_1().h(6).rounded(3).bg(t.border).child(div().h(6).rounded(3).w(`${pctOf(s)}%`).bg(tag.bar)))
          .child(div().font_family(MONO).text_size(12).text_color(t.muted).child(s.total ? `${s.done} / ${s.total}` : "no rows"))
          .child(div().font_family(MONO).text_size(14).font_semibold().child(s.total ? `${pctOf(s)}%` : "—")),
      )
      .child(div().mt(6).text_size(12).text_color(t.dim).child(`${group}${counts.length ? ` · ${counts.join(", ")}` : ""} · the bar counts the ${TIER_WORDS[s.kind] ?? "plans"}`));

    const parts = [];
    // What it needs from you: each plan in it that waits on you (or is blocked).
    if (s.waiting || s.blocked) {
      const k = s.waiting ? TONE.waiting : TONE.blocked;
      const hit = (p) => (s.waiting ? p.waiting : p.blocked);
      const lines = [];
      if (m && hit(m)) lines.push(div().text_size(13).line_height(1.5).child(`Main plan: ${m.summary}`));
      for (const p of [...s.plans, ...s.sagas].filter(hit)) {
        const stuck = (p.open ?? []).filter(hit);
        if (stuck.length) for (const r of stuck) lines.push(div().text_size(14).font_semibold().child(`${p.id} ${r.id}: ${r.title}`));
        else lines.push(div().text_size(14).font_semibold().child(`${p.id}: ${p.summary || "see the plan"}`));
      }
      parts.push(
        v_flex()
          .gap(6)
          .p(16)
          .rounded(12)
          .border_1()
          .border_color(k.bar)
          .bg(k.bg)
          .child(div().text_size(11).font_semibold().text_color(k.fg).child(s.waiting ? "WHAT IT NEEDS FROM YOU" : "WHAT IT'S BLOCKED ON"))
          .children(lines),
      );
    }
    parts.push(
      v_flex()
        .gap(8)
        .child(this.section(t, "Where it stands", m ? `main plan ${m.id}` : "no main plan"))
        .child(div().text_size(13).line_height(1.55).child(m ? m.summary || m.word || "Its main plan has no State line." : "No *-master-PLAN.md, and no plan whose State says saga master.")),
    );
    // Its plans by stage, inner sagas first; done ones are counted, not listed.
    const list = [...s.sagas.filter((c) => c.kind !== "done"), ...s.plans.filter((p) => p.kind !== "done")];
    const stages = [...GROUPS.map((g) => [g.name, list.filter((u) => u.kind === g.id)])].filter(([, l]) => l.length);
    parts.push(
      v_flex()
        .gap(8)
        .child(this.section(t, "Plans", s.counts.done ? `${s.counts.done} done, not shown` : ""))
        .children(
          stages.length
            ? stages.map(([name, l]) =>
                v_flex()
                  .rounded(10)
                  .border_1()
                  .border_color(t.border)
                  .child(div().px(14).pt(8).pb(4).text_size(11).font_semibold().text_color(t.dim).child(name.toUpperCase()))
                  .children(l.map((u) => (u.plans ? this.sagaRow(t, u, 0, false) : this.row(t, u, 14)))),
              )
            : [div().text_size(13).text_color(t.dim).child("No open plans.")],
        ),
    );

    const buttons = [];
    if (s.agent) {
      buttons.push(this.button(t, "plans-focus", "Go to the agent", () => {
        run("agent.focus", { terminal: s.agent.address });
        this.dismiss();
      }, true));
    }
    if (m && local && !m.remote) buttons.push(this.button(t, "plans-open", "Open main plan", () => exec("open", [`${m.root}/${m.path}`]).catch(() => {})));
    if (s.url) buttons.push(this.button(t, "plans-github", "GitHub ↗", () => exec("open", [s.url]).catch(() => {})));
    if (s.board) buttons.push(this.button(t, "plans-board", "Board ↗", () => exec("open", [s.board]).catch(() => {})));

    return v_flex()
      .size_full()
      .child(this.header(t, left))
      .child(top)
      .child(v_flex().id("plans-saga").flex_1().min_h(0).px(24).py(18).gap(22).overflow_y_scrollbar().children(parts))
      .when(buttons.length > 0, (el) => el.child(h_flex().flex_none().gap(8).px(24).py(14).border_t(1).border_color(t.border).children(buttons)));
  }
}
