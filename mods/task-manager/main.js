// Task manager: what each agent and terminal costs in CPU and memory, on every connected machine,
// the way a browser's task manager lists its tabs. Click a row to see what it is running.
// probe.js reads a machine, usage.js does the accounting; this file draws it.
import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, theme, props, machines, spaces, panes, agents, terminals, run, closeOverlay, window as appWindow } from "herdr";
import { PROBE } from "./probe.js";
import { parse, usage, smooth, size, percent } from "./usage.js";
import { roles, level } from "./colors.js";

// The first two readings come close together, so numbers show at once.
const EVERY = 3000, FIRST = 1000, TIMEOUT = 15000;
// Under a row, what costs less than this is counted, not listed.
const QUIET_CPU = 0.5, QUIET_MEM = 300 * 2 ** 20, MOST = 8;
// A plain shell doing nothing: all of them share one row.
const IDLE_CPU = 0.05, IDLE_MEM = 30 * 2 ** 20;
const CPU_W = 132, MEM_W = 68, GO_W = 44;

const stop = (_e, cx) => cx.stop_propagation();

export default class TaskManager extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.by = "cpu";
    this.open = new Set();
    this.machines = new Map(); // name or null -> { last, view, error, loading }
    this.tick(cx);
    cx.timer.every(FIRST, (cx) => this.tick(cx));
  }

  // Each machine on its own clock: a slow one never holds up another.
  tick(cx) {
    if (appWindow()?.visible === false) return;
    for (const { name, layout } of machines()) {
      if (layout === "unavailable") { this.machines.delete(name); continue; }
      let m = this.machines.get(name);
      if (!m) this.machines.set(name, m = { last: null, view: null, error: null, loading: false, next: 0 });
      if (!m.loading && Date.now() >= m.next) this.read(name, m, cx);
    }
  }

  read(name, m, cx) {
    m.loading = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("perl", ["-e", PROBE], { on: name, timeout: TIMEOUT });
        if (r.code !== 0) throw new Error((r.stderr || `exit ${r.code}`).trim().split("\n")[0]);
        const now = parse(r.stdout);
        if (m.last) m.view = smooth(m.view, usage(m.last, now));
        m.last = now;
        m.error = null;
      } catch (e) {
        m.error = String(e?.message ?? e);
      }
      m.loading = false;
      m.next = Date.now() + (m.view ? EVERY : FIRST) - 100;
      cx.notify();
    });
  }

  // What a row is called: a terminal goes by its title, as in the sidebar.
  who(row, machine) {
    if (row.kind === "idle") return { name: `${row.items.length} idle shells`, about: row.items.map((i) => i.about).join(", "), icon: null };
    if (row.kind === "herdr") return { name: "Herdr", about: "The app, its mods and herdr-core", icon: null };
    if (row.kind === "other") return { name: "Everything else", about: machine ? `Other programs on ${machine}` : "Your other apps and the system", icon: null };
    const address = machine ? `${machine}/${row.terminal}` : row.terminal;
    const pane = panes().find((p) => p.terminal === address), t = terminals().find((x) => x.address === address);
    const live = t && t.state !== "finished";
    if (!pane && !live) return { name: "Left running by a closed terminal", about: address, icon: null };
    const tab = pane && spaces().flatMap((s) => s.tabs.map((x) => ({ space: s.name, name: x.name, id: x.id }))).find((x) => x.id === pane.tab);
    return {
      name: pane?.name || pane?.title || t?.name || t?.title || address,
      about: tab ? `${tab.space} / ${tab.name}` : t?.parent ? `Helper of ${t.parent}` : address,
      icon: pane?.program ?? t?.program ?? null, address, pane: Boolean(pane),
    };
  }

  // Idle shells as one row, so the machines below stay in sight.
  rows(v, machine) {
    const idle = v.rows.filter((x) => x.kind === "terminal" && x.cpu < IDLE_CPU && x.mem < IDLE_MEM && this.who(x, machine).pane);
    if (idle.length < 2) return v.rows;
    const items = idle.map((x) => { const w = this.who(x, machine); return { key: x.key, name: w.name, about: w.about, mostly: w.about, self: false, count: 1, cpu: x.cpu, mem: x.mem }; });
    const sum = (k) => idle.reduce((n, x) => n + x[k], 0);
    return [...v.rows.filter((x) => !idle.includes(x)), { key: "idle", kind: "idle", cpu: sum("cpu"), mem: sum("mem"), items }];
  }

  go(who) {
    if (!who.pane) run("terminal.peek", { terminal: who.address });
    else if (agents().some((a) => a.address === who.address)) run("agent.focus", { terminal: who.address });
    else run("pane.focus", { terminal: who.address });
  }

  sorted(list) {
    const [a, b] = this.by === "cpu" ? ["cpu", "mem"] : ["mem", "cpu"];
    return [...list].sort((x, y) => y[a] - x[a] || y[b] - x[b]);
  }

  // A bar and a percent of the whole machine, so the rows add up to the load bar's CPU.
  cpu(pct, t, r, strong) {
    const color = pct >= 25 ? level(pct >= 50 ? 80 : 60, r) : strong ? r.sub : r.hint;
    return h_flex().w(CPU_W).flex_none().gap(8).items_center().justify_end()
      .child(div().w(72).h(4).rounded(2).flex_none().bg(t.border).child(div().h(4).rounded(2).w(Math.min(72, Math.round(pct / 100 * 72))).bg(color)))
      .child(h_flex().w(44).flex_none().justify_end().text_color(pct >= 25 ? color : strong ? r.text : r.sub).child(percent(pct)));
  }

  mem(bytes, r, strong) {
    return h_flex().w(MEM_W).flex_none().justify_end().text_color(strong ? r.text : r.sub).child(bytes ? size(bytes) : "");
  }

  item(i, id, cores, t, r) {
    const name = i.self ? `${i.name} itself` : i.name;
    const note = [i.background ? "in the background" : null, i.mostly, !i.mostly && !i.self && i.count > 1 ? `${i.count} processes` : null].filter(Boolean).join(" · ");
    return h_flex().id(id).h(24).pl(46).pr(12 + GO_W).gap(8).items_center().text_size(11.5)
      .tooltip(`${i.cmd ?? i.name}\n${(i.cpu * cores / 100).toFixed(1)} of ${cores} cores`)
      .child(h_flex().flex_1().min_w(0).gap(8).items_center()
        .child(div().min_w(0).truncate().text_color(r.sub).child(name))
        .when(Boolean(note), (el) => el.child(div().flex_none().text_color(r.hint).child(note))))
      .child(this.cpu(i.cpu, t, r, false))
      .child(this.mem(i.mem, r, false));
  }

  row(row, machine, cores, t, r) {
    const id = `${machine ?? "local"}:${row.key}`, open = this.open.has(id), who = this.who(row, machine);
    const items = this.sorted(row.items), loud = items.filter((i) => row.kind === "idle" || i.cpu >= QUIET_CPU || i.mem >= QUIET_MEM || i.self).slice(0, MOST), rest = items.filter((i) => !loud.includes(i));
    // The one thing worth knowing without opening the row.
    const top = row.kind === "terminal" && row.cpu >= 5 ? items.reduce((a, b) => (b.cpu > a.cpu ? b : a)) : null;
    const about = top && !top.self ? `${who.about} · ${top.name}` : who.about;
    return v_flex().id(`box-${id}`).w_full().flex_none()
      .child(h_flex().id(`row-${id}`).h(42).pl(10).pr(12).gap(8).items_center().cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { if (open) this.open.delete(id); else this.open.add(id); cx.notify(); })
        .role("button").accessibility_label(`${who.name}, CPU ${percent(row.cpu)}, memory ${size(row.mem)}`)
        .child(svg(`mods/task-manager/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(r.hint))
        .child(who.icon?.icon ? (who.icon.tint ? svg(who.icon.icon).size(16).flex_none().text_color(r.sub) : image(who.icon.icon).w(16).h(16).flex_none())
          : svg("mods/task-manager/layers.svg").size(16).flex_none().text_color(r.hint))
        .child(v_flex().flex_1().min_w(0)
          .child(div().w_full().truncate().text_size(12.5).text_color(r.text).child(who.name))
          .child(div().w_full().truncate().text_size(11).text_color(r.hint).child(about)))
        .child(this.cpu(row.cpu, t, r, true))
        .child(this.mem(row.mem, r, true))
        .child(h_flex().w(GO_W - 8).flex_none().justify_end().when(Boolean(who.address), (el) => el.child(
          div().id(`go-${id}`).px(6).py(2).rounded(5).text_size(11).text_color(r.sub).hover((s) => s.bg(t.raised).text_color(t.foreground))
            .tooltip("Show this terminal").on_click((_e, cx) => { cx.stop_propagation(); this.go(who); }).child("Go")))))
      .when(open, (el) => el.child(v_flex().w_full().pb(6)
        .children(loud.map((i) => this.item(i, `item-${id}-${i.key}`, cores, t, r)))
        .when(rest.length > 0, (el) => el.child(this.item({
          name: `${rest.length} more, quiet`, cmd: rest.slice(0, 12).map((i) => i.name.slice(0, 80)).join("\n"), count: 0,
          cpu: rest.reduce((n, i) => n + i.cpu, 0), mem: rest.reduce((n, i) => n + i.mem, 0),
        }, `rest-${id}`, cores, t, r)))));
  }

  machine({ name, layout }, t, r) {
    const m = this.machines.get(name), v = m?.view, down = layout === "unavailable";
    const state = down ? "Not connected" : m?.error && !v ? m.error : v ? `${+v.cores.toFixed(1)} cores, ${size(v.mem)}${m.error ? " · not answering" : ""}` : "Measuring…";
    return v_flex().id(`machine-${name ?? "local"}`).w_full().flex_none().pb(8)
      .child(h_flex().h(30).pl(12).pr(12 + GO_W).gap(8).items_center().bg(t.chrome)
        .child(div().flex_none().text_size(11).font_semibold().text_color(name ? t.accent : r.text).child(name ?? "This computer"))
        .child(div().id(`state-${name ?? "local"}`).flex_1().min_w(0).truncate().text_size(11).text_color(r.hint).tooltip(m?.error ?? state).child(state))
        .when(Boolean(v), (el) => el.child(this.cpu(v.cpu, t, r, true)).child(div().w(MEM_W).flex_none())))
      .when(Boolean(v) && !down, (el) => el.child(v_flex().w_full().when(Boolean(m.error), (x) => x.opacity(0.5))
        .children(this.sorted(this.rows(v, name)).map((row) => this.row(row, name, v.cores, t, r)))));
  }

  render(cx) {
    const t = theme(), r = roles(t, t.popover);
    const button = (id, text, tip, act) => div().id(id).flex_none().h(24).px(8).flex().items_center().rounded(6).text_size(12).text_color(r.sub)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_mouse_down("left", stop).on_click(act).child(text);
    const column = (key, text, w, tip) => h_flex().id(`by-${key}`).w(w).flex_none().justify_end().cursor_pointer().text_color(this.by === key ? r.text : r.hint)
      .tooltip(`${tip}\nClick to sort`).on_mouse_down("left", stop).on_click((_e, cx) => { this.by = key; cx.notify(); }).child(`${text}${this.by === key ? " ↓" : ""}`);
    return v_flex().id("task-manager").size_full().min_h(0).overflow_hidden().bg(t.popover).text_color(r.text).text_size(12)
      .track_focus(this.handle).on_key_down((e, cx) => { if (e.keystroke === "escape") { cx.stop_propagation(); closeOverlay(props().overlay); } })
      .child(h_flex().h(42).flex_none().pl(14).pr(10).gap(6).items_center()
        .child(div().flex_1().text_size(13).font_semibold().child("Task manager"))
        .when(appWindow()?.platform === "macos", (el) => el.child(button("activity", "Activity Monitor", "Open macOS Activity Monitor", () => { exec("open", ["-a", "Activity Monitor"]).catch(() => {}); })))
        .when(Boolean(props()?.overlay), (el) => el.child(button("close", "✕", "Close", () => closeOverlay(props().overlay)))))
      .child(h_flex().h(24).flex_none().pl(12).pr(12 + GO_W).gap(8).items_center().text_size(11).border_b(1).border_color(t.border)
        .child(div().flex_1().text_color(r.hint).child("CPU is the share of the whole machine"))
        .child(column("cpu", "CPU", CPU_W, "Includes short commands that already finished")).child(column("mem", "Memory", MEM_W, "On a Mac this counts compressed and swapped memory, as Activity Monitor does,\nso the rows can add up to more than the machine has")))
      .child(div().id("list").flex_1().min_h(0).overflow_y_scrollbar().on_mouse_down("left", stop)
        .child(v_flex().w_full().children(machines().map((m) => this.machine(m, t, r)))));
  }
}
