// node --test mods/task-manager/usage.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, spent, owners, usage, label, program, smooth } from "./usage.js";

const HOLD = "/Users/a/Herdr Core.app/Contents/MacOS/herdr-core hold --socket x";
const text = (now, rows) => [`m\t4\t1000\t${now}`, ...rows.map((r) => ["p", ...r].join("\t"))].join("\n");
//            pid ppid start self child mem state term cmd
const base = [[10, 1, "a", 5, 0, 1, "S", "", HOLD], [20, 10, "b", 1, 0, 1, "S", "t1", "/bin/zsh -li"], [30, 20, "c", 10, 100, 1, "S", "t1", "claude"]];
const claude = (child) => base.map((r) => (r[0] === 30 ? [30, 20, "c", 10, child, 1, "S", "t1", "claude"] : r));

test("a finished child's time is counted once, minus what was seen while it ran", () => {
  const a = parse(text(0, [...base, [40, 30, "d", 3, 0, 1, "R", "t1", "gitleaks dir /x"]]));
  const b = parse(text(2, claude(107)));
  assert.deepEqual(spent(a, b).get(30), { own: 0, finished: 4 }); // 7 s in all, 3 already counted
  const t = usage(a, b).rows.find((r) => r.terminal === "t1");
  assert.equal(t.cpu, 50); // 4 CPU s in 2 s on 4 cores
  assert.equal(t.items.find((i) => i.key === "done").cpu, 50);
});

test("a child that never lived through a reading is counted in full", () => {
  assert.equal(spent(parse(text(0, base)), parse(text(1, claude(102)))).get(30).finished, 2);
});

test("an ended child waiting for its parent is not counted twice", () => {
  const a = parse(text(0, [...base, [40, 30, "d", 3, 0, 1, "R", "t1", "x"]])), b = parse(text(1, [...base, [40, 30, "", 0, 0, 0, "Z", "", "<defunct>"]]));
  spent(a, b);
  assert.equal(spent(b, parse(text(2, claude(103)))).get(30).finished, 0);
});

test("a reused pid starts from zero", () => {
  const a = parse(text(0, [...base, [40, 30, "d", 50, 0, 1, "R", "t1", "x"]])), b = parse(text(1, [...base, [40, 30, "e", 2, 0, 1, "R", "t1", "y"]]));
  assert.equal(spent(a, b).get(40).own, 2);
});

test("processes go to their terminal, Herdr or the rest", () => {
  const r = parse(text(0, [...base, [50, 1, "f", 0, 0, 1, "S", "t1", "node server.js"], [60, 1, "g", 0, 0, 1, "S", "", "/Applications/Herdr.app/Contents/MacOS/Herdr"],
    [61, 60, "h", 0, 0, 1, "S", "t9", "git status"], [70, 1, "i", 0, 0, 1, "S", "", "/Applications/Mail.app/Contents/MacOS/Mail"], [80, 10, "j", 0, 0, 1, "S", "", "vim"]]));
  const o = owners(r.procs);
  assert.deepEqual([10, 20, 30, 50, 60, 61, 70, 80].map((p) => o.get(p)), ["herdr", "t:t1", "t:t1", "t:t1", "herdr", "herdr", "other", "other"]);
});

test("a shell that hides its terminal gets it from what runs in it", () => {
  const o = owners(parse(text(0, base.map((r) => (r[0] === 20 ? [20, 10, "b", 1, 0, 1, "S", "", "/bin/zsh -li"] : r)))).procs);
  assert.deepEqual([10, 20, 30].map((p) => o.get(p)), ["herdr", "t:t1", "t:t1"]);
});

test("a job is named past its shells and says what it is mostly doing", () => {
  const rows = (s) => [...base, [40, 30, "d", 0, 0, 1, "S", "t1", "/bin/zsh -c eval x"], [41, 40, "e", 0, 0, 1, "S", "t1", "/opt/bin/node /tmp/x/mutate.js /Users/a/git"],
    [42, 41, "f", s, 0, 1, "R", "t1", "gitleaks dir"], [43, 41, "g", s, 0, 1, "R", "t1", "gitleaks dir"]];
  const t = usage(parse(text(0, rows(0))), parse(text(1, rows(1)))).rows.find((r) => r.terminal === "t1");
  const j = t.items.find((i) => i.key === "40");
  assert.equal(j.name, "node mutate.js ~/git");
  assert.equal(j.mostly, "mostly gitleaks ×2");
  assert.equal(j.cpu, 50);
});

test("rows add up to the machine", () => {
  const a = parse(text(0, base)), b = parse(text(1, base.map((r) => r.map((x, i) => (i === 3 ? x + 0.5 : x)))));
  const u = usage(a, b);
  assert.equal(u.cpu, 37.5);
  for (const r of u.rows) assert.ok(Math.abs(r.items.reduce((n, i) => n + i.cpu, 0) - r.cpu) < 1e-9);
  assert.equal(smooth(u, u).cpu, u.cpu);
});

test("names and bad output", () => {
  assert.equal(program("/Applications/Commander One.app/Contents/MacOS/Commander One"), "Commander One");
  assert.equal(program("[kworker/0:1]"), "[kworker/0:1]");
  assert.equal(label("-zsh"), "zsh");
  assert.throws(() => parse("Welcome to Ubuntu\n"), /Unexpected output: Welcome/);
});
