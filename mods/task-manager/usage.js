// From two readings (probe.js) to who used what in between. No Herdr imports, so plain Node can test it.

export function parse(out) {
  const reading = { cores: 1, mem: 0, now: 0, procs: new Map() };
  let seen = false;
  for (const line of out.split("\n")) {
    const f = line.split("\t");
    if (f[0] === "m") { [reading.cores, reading.mem, reading.now] = f.slice(1).map(Number); seen = true; }
    else if (f[0] === "p") {
      const pid = Number(f[1]);
      reading.procs.set(pid, { pid, ppid: Number(f[2]), start: f[3], self: Number(f[4]) || 0, child: Number(f[5]) || 0, mem: Number(f[6]) || 0, state: f[7], term: f[8] || null, cmd: f[9] ?? "" });
    }
  }
  // A login banner or a broken line is an error, never an empty machine.
  if (!seen || !reading.procs.size) throw new Error(`Unexpected output: ${(out.trim().split("\n")[0] || "nothing").slice(0, 80)}`);
  return reading;
}

const same = (a, b) => Boolean(a && b) && a.start === b.start;

// CPU seconds per live process between two readings: `own`, and `finished`, what its finished children cost.
// A child's whole time lands on its parent when it ends, so what earlier readings already counted comes off.
export function spent(prev, next) {
  const out = new Map(), counted = new Map();
  // An ended process that is not collected yet reads as zero: keep what it had.
  for (const p of next.procs.values()) {
    const q = prev.procs.get(p.pid);
    if (p.state === "Z" && q) { p.self = Math.max(p.self, q.self); p.child = Math.max(p.child, q.child); p.start = q.start; }
  }
  for (const q of prev.procs.values()) {
    if (same(q, next.procs.get(q.pid))) continue;
    let up = q, hops = 0;
    do up = prev.procs.get(up.ppid); while (up && !same(up, next.procs.get(up.pid)) && ++hops < 64);
    if (up) counted.set(up.pid, (counted.get(up.pid) ?? 0) + q.self + q.child);
  }
  for (const p of next.procs.values()) {
    const old = prev.procs.get(p.pid), q = same(old, p) ? old : { self: 0, child: 0 };
    out.set(p.pid, { own: Math.max(0, p.self - q.self), finished: Math.max(0, p.child - q.child - (counted.get(p.pid) ?? 0)) });
  }
  return out;
}

// "/a/b/node" -> "node"; a macOS app's path can have spaces, so it goes by the app's name.
export function program(cmd) {
  const app = /\/([^/]+)\.app\/Contents\//.exec(cmd);
  if (app) return app[1];
  if (cmd.startsWith("[")) return cmd;
  return cmd.split(" ")[0].split("/").pop().replace(/^-/, "") || cmd;
}
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "fish", "ksh", "login"]);
const isShell = (p) => SHELLS.has(program(p.cmd));

// A command as a person would say it: programs and scripts without their folders.
export function label(cmd) {
  if (/\.app\/Contents\//.test(cmd) || cmd.startsWith("[")) return program(cmd);
  const [first, ...rest] = cmd.split(" ");
  const args = rest.map((a, i) => (i === 0 && /^\/.*\/[^/]+$/.test(a) ? a.split("/").pop() : a.replace(/^\/(Users|home)\/[^/]+/, "~")));
  return [first.split("/").pop().replace(/^-/, ""), ...args].join(" ");
}

// The window and herdr-core's own processes, wherever they were started from.
const HERDR = /(^|\/)(herdr-core (serve|hold|--hc-launchd)( |$)|(Herdr|herdr-app)$)/;
const HOLD = /(^|\/)herdr-core hold( |$)/;

// Who each process belongs to: "t:<terminal>", "herdr" or "other".
export function owners(procs) {
  // A terminal's first shell may not show its terminal; anything running in it does.
  for (const p of procs.values()) {
    if (!p.term) continue;
    let top = p, hops = 0;
    while (top && !HOLD.test(procs.get(top.ppid)?.cmd ?? "") && ++hops < 64) top = procs.get(top.ppid);
    if (top && hops < 64) top.term ??= p.term;
  }
  const memo = new Map();
  const of = (p, hops = 0) => {
    if (memo.has(p.pid)) return memo.get(p.pid);
    const up = hops < 64 && p.ppid !== p.pid ? procs.get(p.ppid) : null;
    const above = up ? of(up, hops + 1) : null;
    const who = HERDR.test(p.cmd) || (above === "herdr" && !HOLD.test(up.cmd)) ? "herdr"
      : p.term ? `t:${p.term}` : above === "herdr" ? "other" : above ?? "other";
    memo.set(p.pid, who);
    return who;
  };
  for (const p of procs.values()) of(p);
  return memo;
}

// Everything the window shows for one machine. CPU is a percent of the whole machine, as in the load bar.
export function usage(prev, next) {
  const secs = Math.max(0.05, next.now - prev.now), use = spent(prev, next), owner = owners(next.procs);
  const pct = (s) => s / secs / next.cores * 100;
  const cost = (p) => { const u = use.get(p.pid); return u.own + u.finished; };
  const sum = (list, f) => list.reduce((n, p) => n + f(p), 0);
  const kids = new Map(), groups = new Map();
  for (const p of next.procs.values()) {
    const who = owner.get(p.pid);
    if (!groups.has(who)) groups.set(who, []);
    groups.get(who).push(p);
    if (owner.get(p.ppid) === who) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p]);
  }
  const under = (p) => [p, ...(kids.get(p.pid) ?? []).flatMap(under)];
  const total = (list) => ({ cpu: pct(sum(list, cost)), mem: sum(list, (p) => p.mem) });
  const byProgram = (list, f = cost) => {
    const names = new Map();
    for (const p of list) {
      const key = program(p.cmd), n = names.get(key) ?? { key, name: key, count: 0, cpu: 0, mem: 0, cmd: p.cmd };
      n.count++; n.cpu += pct(f(p)); n.mem += p.mem;
      names.set(key, n);
    }
    return [...names.values()];
  };

  // One command a terminal's program started, named after the first program that is not a wrapping shell.
  const job = (root, background) => {
    const all = under(root);
    let main = root;
    while (isShell(main) && kids.get(main.pid)?.length) main = kids.get(main.pid).reduce((a, b) => (total(under(b)).cpu > total(under(a)).cpu ? b : a));
    const t = total(all), top = byProgram(all).sort((a, b) => b.cpu - a.cpu)[0];
    const mostly = t.cpu >= 1 && top.key !== program(main.cmd) && top.cpu >= t.cpu / 2 ? `mostly ${top.name}${top.count > 1 ? ` ×${top.count}` : ""}` : null;
    return { key: `${root.pid}`, name: label(main.cmd), cmd: main.cmd, count: all.length, background, mostly, ...t };
  };
  const terminal = (list) => {
    const inside = new Set(list.map((p) => p.pid));
    const roots = list.filter((p) => !inside.has(p.ppid));
    const held = roots.find((p) => HOLD.test(next.procs.get(p.ppid)?.cmd ?? ""));
    const items = roots.filter((p) => p !== held).map((p) => job(p, true));
    if (held) {
      // Past the shell that started it, to the program the terminal is for.
      const chain = [held];
      while (isShell(chain.at(-1)) && kids.get(chain.at(-1).pid)?.length === 1) chain.push(kids.get(chain.at(-1).pid)[0]);
      const main = chain.at(-1), done = pct(sum(chain, (p) => use.get(p.pid).finished));
      items.push({ key: "self", self: true, name: program(main.cmd), cmd: main.cmd, count: chain.length, cpu: pct(sum(chain, (p) => use.get(p.pid).own)), mem: sum(chain, (p) => p.mem) });
      if (done > 0) items.push({ key: "done", name: "Commands that just finished", count: 0, cpu: done, mem: 0 });
      items.push(...(kids.get(main.pid) ?? []).map((p) => job(p, false)));
    }
    return items;
  };
  const herdr = (list) => {
    const done = pct(sum(list, (p) => use.get(p.pid).finished));
    return [...byProgram(list, (p) => use.get(p.pid).own), ...(done > 0 ? [{ key: "done", name: "Short commands from mods", count: 0, cpu: done, mem: 0 }] : [])];
  };

  const rows = [...groups].map(([key, list]) => ({
    key, kind: key.startsWith("t:") ? "terminal" : key, terminal: key.startsWith("t:") ? key.slice(2) : null, ...total(list),
    items: key.startsWith("t:") ? terminal(list) : key === "herdr" ? herdr(list) : byProgram(list),
  }));
  return { cores: next.cores, mem: next.mem, cpu: Math.min(100, sum(rows, (r) => r.cpu)), rows };
}

// Half new, half old, so rows don't jump places on every reading.
export function smooth(old, now) {
  if (!old) return now;
  const mix = (a, b) => (a === undefined ? b : (a + b) / 2);
  const blend = (list, was = []) => list.map((x) => {
    const w = was.find((y) => y.key === x.key);
    return { ...x, cpu: mix(w?.cpu, x.cpu), ...(x.items ? { items: blend(x.items, w?.items) } : {}) };
  });
  return { ...now, cpu: mix(old.cpu, now.cpu), rows: blend(now.rows, old.rows) };
}

export const size = (bytes) => (bytes >= 2 ** 30 ? `${(bytes / 2 ** 30).toFixed(1)} GB` : `${Math.round(bytes / 2 ** 20)} MB`);
export const percent = (n) => (n >= 0.05 && n < 0.95 ? `${n.toFixed(1)}%` : `${Math.round(n)}%`);
