// CPU, memory and GPU load in the status bar: a small live graph and a percent for each.
// Follows the selected space's machine (or a pinned one), and shows this computer after it when that
// machine is another one. macOS reads `iostat`, `vm_stat`, `sysctl` and `ioreg`;
// Linux reads /proc and, inside a container, its cgroup limits (see load.js). Windows reads PowerShell counters (see windows.js).
// None need root.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, theme, settings, spaces, run, props, readTextFile, appHome, window as appWindow } from "herdr";
import { readLoad, sustained } from "./load.js";
import { roles, level, readable } from "./colors.js";

const EVERY = 3000, HISTORY = 12, WATCH = 500;
// After a failed read the last numbers stay, dimmed; after this long they are dropped.
const GIVE_UP = 60000;

// Calm unless it stays high: the numbers and graphs are quiet, and a metric takes the quota bars'
// scale (colors.js) only after about 30 s at 80% or more. It stops at orange: a busy machine is not a
// failure, and red stays for what needs you.
const details = () => run("mod.open", { name: "task-manager" }); // again: closes it
const tone = (history, pct, r) => sustained(history) ? level(pct, r, { cap: "hot" }) : null;

// The selected space's machine, as the quota mod finds it: null locally, else its name.
// One machine can be pinned: { "machine": "<name>" } in this folder's local.json (kept out of git),
// or a layout's props.machine. Without either it follows the selected space.
const currentMachine = (pin) => pin ?? props()?.machine ?? spaces().find(s => s.active)?.machine ?? null;

// The machines to show, in order: that one, then this computer (null) when it is another.
const shownMachines = (pin) => { const m = currentMachine(pin); return m === null ? [null] : [m, null]; };

// One machine's reads. Each machine has its own, so graphs never mix and a slow machine never
// holds up another; a late reply for a machine no longer shown lands in a meter nobody draws.
const newMeter = (machine) => ({ machine, history: { cpu: [], ram: [], gpu: [] }, last: null, at: null, error: null, loading: false });

// Rough width of one machine's numbers at zoom 1, to choose what fits a narrow bar.
const meterWidth = (m, { graphs, gpu }) => {
  const n = gpu && !(m.last && !m.last.gpu) ? 3 : 2;
  return n * (graphs ? 84 : 47) + (n - 1) * (graphs ? 12 : 8);
};
const labelWidth = (name) => name ? 14 + name.length * 7 : 0;

// The last HISTORY reads as thin columns, newest on the right, tallest at 100%.
// Height carries the load; the columns take the metric's color only while it stays high.
function graph(history, r, color) {
  const cols = Array.from({ length: HISTORY }, (_, i) => history[history.length - HISTORY + i]);
  return h_flex().h(12).gap(1).items_end().flex_none()
    .children(cols.map(pct => div().w(2).rounded(1)
      .h(pct === undefined ? 1 : Math.max(1, Math.round(pct / 100 * 12)))
      .bg(pct === undefined ? r.track : color ?? r.sub)));
}

export default class System extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.pin = null;
    cx.spawn(async () => {
      try { this.pin = JSON.parse((await readTextFile(`${appHome()}/mods/system-load/local.json`)) ?? "{}").machine ?? null; }
      catch { /* no pin */ }
    });
    this.meters = [];
    this.sync(cx);
    cx.timer.every(EVERY, cx => this.meters.forEach(m => this.refresh(m, cx)));
    // Switching spaces needs no exec to notice, so check often and read a new machine at once.
    cx.timer.every(WATCH, cx => { if (this.sync(cx)) cx.notify(); });
  }

  // Match the meters to the machines to show; a machine that stays keeps its graphs.
  sync(cx) {
    const want = shownMachines(this.pin);
    if (want.length === this.meters.length && want.every((m, i) => m === this.meters[i].machine)) return false;
    const old = this.meters;
    this.meters = want.map(m => old.find(o => o.machine === m) ?? newMeter(m));
    for (const m of this.meters) if (!old.includes(m)) this.refresh(m, cx);
    return true;
  }

  // pane.go can land here, as on the runners chip: Enter or Space does what a click does.
  focus() { this.handle?.focus(); }

  key(e, cx, act) {
    const k = e.keystroke;
    if (k === "enter" || k === "space") act();
    else if (k === "escape") run("pane.go", { direction: "up" });
    else if (["up", "left", "right"].includes(k)) run("pane.go", { direction: k });
    else return;
    cx.stop_propagation();
  }

  refresh(meter, cx) {
    if (meter.loading) return;
    meter.loading = true;
    cx.spawn(async cx => {
      try {
        const now = await readLoad(exec, meter.machine, appWindow()?.platform);
        meter.last = now;
        meter.at = Date.now();
        meter.error = null;
        for (const key of ["cpu", "ram", "gpu"]) {
          if (!now[key]) continue;
          meter.history[key].push(now[key].pct);
          if (meter.history[key].length > HISTORY) meter.history[key].shift();
        }
      } catch (e) {
        meter.error = String(e.message ?? e);
        // A machine that has not answered for a while shows as unavailable, not as old numbers.
        if (meter.at && Date.now() - meter.at > GIVE_UP) { meter.history = { cpu: [], ram: [], gpu: [] }; meter.last = null; }
      }
      finally {
        meter.loading = false;
        if (this.meters.includes(meter)) cx.notify();
      }
    });
  }

  // One machine: its name (when `name` is given), then CPU, RAM and GPU.
  group(meter, name, { graphs, gpu }, t, r) {
    const { machine, last: now, error, history } = meter;
    const id = machine ?? "local", where = name ? `${name} · ` : "";
    // A failed read keeps the last numbers, dimmed, with the error and their age in the tooltip.
    const stale = Boolean(error) && Boolean(now);
    const age = stale ? `Not updated for ${Math.round((Date.now() - meter.at) / 1000)} s (${error}) · ` : "";
    const metric = (key, label) => {
      const m = now?.[key];
      if (now && !m) return null;
      const color = m ? tone(history[key], m.pct, r) : null;
      const high = color ? ` · high for ${Math.round(EVERY * 10 / 1000)} s or more` : "";
      return h_flex().id(`sys-${id}-${key}`).gap(5).items_center().flex_none().tooltip(age + where + (m?.tip ?? label) + high).when(stale, el => el.opacity(0.45))
        .child(div().text_size(11).text_color(r.hint).child(label))
        .when(graphs, el => el.child(graph(history[key], r, color)))
        .child(div().min_w(26).text_size(11).text_color(color ?? r.sub).child(m ? `${Math.round(m.pct)}%` : "–"));
    };
    return h_flex().id(`sys-${id}`).h_full().flex_none().gap(graphs ? 12 : 8).items_center()
      .cursor_pointer().on_click(() => details()).role("button")
      .when(Boolean(name), el => el.child(div().id(`sys-${id}-name`).flex_none().text_size(10).font_semibold().text_color(machine ? t.accent : r.sub)
        .tooltip(`Load on ${machine ?? "this computer"}`).child(name)))
      .when(Boolean(error) && !now, el => el.child(div().id(`sys-${id}-error`).text_color(r.hint).tooltip(where + error).child("System load unavailable")))
      .when(!error || Boolean(now), el => el.children([metric("cpu", "CPU"), metric("ram", "RAM"), gpu && metric("gpu", "GPU")].filter(Boolean)));
  }

  render(cx) {
    const t = theme(), r = roles(t, t.chrome);
    // This computer needs a name only beside another machine.
    const all = this.meters.map(m => ({ meter: m, name: m.machine ?? (this.meters.length > 1 ? "This computer" : null) }));
    // Narrow status bar: drop the graphs first, then the GPU, then this computer, so the first
    // machine's CPU and RAM always show.
    const width = this.width ?? Infinity;
    const fits = (list, o) => list.reduce((sum, { meter, name }) => sum + labelWidth(name) + meterWidth(meter, o), 24 + (list.length - 1) * 25) <= width;
    const looks = [{ graphs: true, gpu: true }, { graphs: false, gpu: true }, { graphs: false, gpu: false }];
    const [list, look] = [all, all.slice(0, 1)].flatMap(l => looks.map(o => [l, o])).find(([l, o]) => fits(l, o)) ?? [all.slice(0, 1), looks[2]];
    const gap = look.graphs ? 12 : 8;
    const spoken = list.map(({ meter: { machine, last } }) => {
      const load = last ? ["cpu", "ram", "gpu"].filter(k => last[k]).map(k => `${k.toUpperCase()} ${Math.round(last[k].pct)}%`).join(", ") : "unavailable";
      return `System load on ${machine ?? "this computer"}: ${load}.`;
    }).join(" ");
    return h_flex().id("system").size_full().px(gap).gap(gap).items_center().justify_end().overflow_hidden()
      .bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(r.sub)
      .on_size_change((size, cx) => { const w = size.width / (settings().zoom || 1); if (w !== this.width) { this.width = w; cx.notify(); } })
      .accessibility_label(`${spoken} Enter opens the task manager.`)
      .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx, details))
      .when(this.handle.is_focused(), el => el.border_2().border_color(readable(t.accent, t.chrome, 3)))
      // A divider only between two machines.
      .children(list.flatMap(({ meter, name }, i) => [
        ...(i ? [div().w(1).h(12).flex_none().bg(t.border)] : []),
        this.group(meter, name, look, t, r),
      ]));
  }
}
