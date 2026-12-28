// A notepad per space, for the ray-theme side panel. Each space's note is a
// Markdown file in ~/.config/herdr-app/ray-notes/, named after the space's
// folder, so it outlives restarts and renames and can be opened elsewhere.
// Typing saves after a second's pause; switching spaces saves first.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { spaces, theme, settings, appHome, home, readTextFile, writeTextFile, props, closeOverlay, nextCommand, focused, agents } from "herdr";
import { label, sendTo, blockAt, cleanBlock } from "./send.js";
import * as fs from "fs/promises";
import { tr } from "./i18n/i18n.js";
import { ringColor, ringOut, ringProbe } from "./focus-ring.js";

const SAVE_MS = 1000;
const RELOAD_MS = 3000;
// LOCAL EDIT (2026-11-28): the save dot. Typing saves every second, so "unsaved" only shows
// when a save is stuck this long; the dot doesn't change on pauses while writing.
const UNSAVED_SHOW_MS = 3000;
const DOT_SAVED = 0.25, DOT_UNSAVED = 0.7, FADE_MS = 1500, STEP_MS = 50;
// Steps the dot toward its target. ponytail: hand-stepped because .transition() doesn't animate in
// this Herdr build (checked 2026-11-28); swap for .transition("opacity", FADE_MS) once it does.
function fadeDot(view, target, cx) {
  if (view.fading || view.dot === target) return;
  view.fading = true;
  const step = (cx) => {
    const d = ((DOT_UNSAVED - DOT_SAVED) * STEP_MS) / FADE_MS;
    view.dot = target > view.dot ? Math.min(target, view.dot + d) : Math.max(target, view.dot - d);
    cx.notify();
    if (view.dot === target) view.fading = false;
    else cx.timer.after(STEP_MS, step);
  };
  cx.timer.after(STEP_MS, step);
}
const folder = () => `${appHome()}/ray-notes`;

// "/Users/me/dev/app" -> "Users_me_dev_app.md"; a space on another machine is
// prefixed with it; a space without a folder falls back to its id.
// LOCAL EDIT (2026-11-22): keyed by space id, not folder. Herdr's space.folder
// follows the focused terminal, so several spaces shared one note. Re-copying
// ray-notes from upstream drops this edit; re-apply it after any update.
function fileFor(space) {
  const name = space.id.replace(/[\/\\:*?"<>|]+/g, "_");
  return `${folder()}/${name}.md`;
}

// LOCAL EDIT (2026-11-30): notes are keyed by space id, so closing and reopening a space lost its
// note. index.json remembers each note's space name/folder; a space with no note of its own adopts
// the newest closed space's note with the same name (case-insensitive), else the same folder (not ~).
const indexFile = () => `${folder()}/index.json`;
const norm = (s) => (s ?? "").trim().toLowerCase();
async function readIndex() {
  try { return JSON.parse((await readTextFile(indexFile())) ?? "{}"); } catch { return {}; }
}
// ponytail: whole-file rewrite, last writer wins between the panel and the window copy; harmless here.
const writeIndex = (idx) => fs.writeFile(indexFile(), JSON.stringify(idx, null, 1));
async function remember(space) {
  if (!space) return;
  const idx = await readIndex();
  const e = idx[space.id];
  if (e && e.name === space.name && e.folder === space.folder) return;
  idx[space.id] = { name: space.name, folder: space.folder ?? null, machine: space.machine ?? null, at: Date.now() };
  await fs.mkdir(folder(), { recursive: true });
  await writeIndex(idx);
}
// -> the adopted text, or null. Moves the closed space's note to this space's file.
async function adopt(space) {
  const live = new Set(spaces().map((s) => s.id));
  const idx = await readIndex();
  const closed = Object.entries(idx).filter(([id, e]) => !live.has(id) && (e.machine ?? null) === (space.machine ?? null));
  const byName = closed.filter(([, e]) => norm(e.name) && norm(e.name) === norm(space.name));
  const byFolder = space.folder && space.folder !== home() ? closed.filter(([, e]) => e.folder === space.folder) : [];
  for (const [id] of (byName.length ? byName : byFolder).sort((a, b) => b[1].at - a[1].at)) {
    const text = await readTextFile(fileFor({ id })).catch(() => null);
    if (!text?.trim()) continue;
    await writeTextFile(fileFor(space), text, null);
    delete idx[id];
    idx[space.id] = { name: space.name, folder: space.folder ?? null, machine: space.machine ?? null, at: Date.now() };
    await writeIndex(idx);
    return text;
  }
  return null;
}

export default class Notes extends View {
  init(_props, cx) {
    this.file = null;     // the shown space's note
    this.disk = null;     // what that file holds as far as we know (null: no file yet)
    this.loading = false;
    this.dirty = false;
    this.error = null;
    this.dirtySince = null; // when the oldest unsaved change was typed
    this.dot = DOT_SAVED;
    const t = theme();
    this.editor = EditorState.new({
      language: "markdown",
      value: "",
      line_numbers: false,
      folding: false,
      soft_wrap: true,
      font_family: settings().font_family,
      font_size: 13,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, punctuation: t.dim },
    });
    this.editor.on("change", (_e, cx) => {
      if (this.loading) return;
      this.dirtySince ??= Date.now();
      this.dirty = true;
      cx.notify();
    });
    cx.timer.every(SAVE_MS, (cx) => {
      if (this.dirty) cx.spawn(async (cx) => { await this.save(); cx.notify(); });
      const stuck = this.dirtySince !== null && Date.now() - this.dirtySince >= UNSAVED_SHOW_MS;
      fadeDot(this, stuck ? DOT_UNSAVED : DOT_SAVED, cx);
    });
    // LOCAL EDIT (2026-11-28): "focusable" in mod.json lets pane.go (cmd-alt-arrows) stop here;
    // the app then sends "focus" and the editor takes the keyboard. pane.go leaves again.
    this.editor.on("blur", (_e, cx) => { if (this.ringOn) { this.ringOn = false; cx.notify(); } });
    this.editor.on("submit", (e, cx) => { if (e.secondary) this.kick(cx); }); // LOCAL EDIT (2026-12-09)
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()) !== "focus") continue;
        this.editor.focus();
        this.ringOn = true; // the accent border, as after a click (focus-ring.js)
        const f = focused();
        this.ringAt = `${f?.pane ?? ""}|${f?.terminal ?? ""}`;
        cx.notify();
      }
    });
    // The panel and the window can both be open on the same note: one that
    // isn't being typed in picks up what the other saved.
    cx.timer.every(RELOAD_MS, (cx) => {
      if (this.dirty || this.loading || this.pending !== undefined || !this.file) return;
      cx.spawn(async (cx) => { if (await this.reload()) cx.notify(); });
    });
  }

  // Shows the file again if it changed on disk and nothing is typed here. -> changed
  async reload() {
    const file = this.file;
    const disk = await readTextFile(file).catch(() => null);
    if (file !== this.file || this.dirty || disk === this.disk || this.editor.value() !== (this.disk ?? "")) return false;
    this.loading = true;
    this.disk = disk;
    this.editor.set_value(disk ?? "");
    this.loading = false;
    return true;
  }

  async save() {
    if (!this.file || !this.dirty) return;
    this.dirty = false;
    const text = this.editor.value();
    if (text === (this.disk ?? "")) { this.dirtySince = null; return; }
    try {
      await fs.mkdir(folder(), { recursive: true });
      try {
        await writeTextFile(this.file, text, this.disk);
      } catch {
        // Changed outside since we read it: what's typed here wins.
        await writeTextFile(this.file, text, await readTextFile(this.file));
      }
      this.disk = text;
      this.error = null;
      await remember(this.space).catch(() => {});
      this.dirtySince = this.dirty ? Date.now() : null; // typed during the write: counts from now
    } catch (error) {
      this.dirty = true;
      this.error = String(error);
    }
  }

  // Called from render when the shown space differs from the loaded note.
  // Renders come often: `pending` keeps one switch in flight per space.
  switchTo(space, cx) {
    const file = space ? fileFor(space) : null;
    if (file === this.file || file === this.pending) return;
    this.pending = file;
    cx.spawn(async (cx) => {
      await this.save();
      let disk = file ? await readTextFile(file).catch(() => null) : null;
      if (file && disk === null) disk = await adopt(space).catch(() => null);
      if (file && disk !== null) remember(space).catch(() => {});
      if (this.pending !== file) return; // another switch started meanwhile
      this.loading = true;
      this.file = file;
      this.space = space;
      this.disk = disk;
      this.editor.set_value(disk ?? "");
      this.loading = false;
      this.dirty = false;
      this.dirtySince = null;
      this.pending = undefined;
      cx.notify();
    });
  }

  async close() {
    await this.save();
  }

  // LOCAL EDIT (2026-12-09): Send (button, cmd-enter). The focused pane's agent; while Notes
  // itself has the focus, the agent focused last in this space.
  target() {
    const f = focused(), live = agents();
    return live.find((a) => a.address === f?.terminal)
      ?? live.find((a) => a.address === this.lastAgent && a.space === this.space?.id) ?? null;
  }

// ⌘↵: the editor's own submit (secondary = cmd) or, failing that, the key on its wrapper.
  // Both can fire for one press; the second within half a second is the same press.
  kick(cx) {
    const now = Date.now();
    if (now - (this.kicked ?? 0) < 500) return;
    this.kicked = now;
    cx.spawn(async (cx) => this.send(cx));
  }

  // The selection, else the block around the cursor (between `---` lines): sent, then deleted.
  async send(cx) {
    const agent = this.target();
    if (this.sending || !agent) return;
    const text = this.editor.value();
    const sel = this.editor.selected_range();
    const lo = Math.min(sel.start, sel.end), hi = Math.max(sel.start, sel.end);
    const r = lo !== hi ? { start: lo, end: hi, delStart: lo, delEnd: hi } : blockAt(text, lo);
    const body = cleanBlock(text.slice(r.start, r.end));
    if (!body) return;
    this.sending = true;
    this.slow = false;
    const n = this.sendNo = (this.sendNo ?? 0) + 1;
    // hc send holds for an unfinished draft (herdr-core's draft_wait) or a stalled link: say so.
    cx.timer.after(4000, (cx) => { if (this.sending && this.sendNo === n) { this.slow = true; cx.notify(); } });
    cx.notify();
    const ok = await sendTo(agent, body);
    this.sending = false;
    if (ok) {
      // ponytail: typed into meanwhile, the sent text is found again by content (first match);
      // gone altogether, nothing is deleted.
      const sent = text.slice(r.delStart, r.delEnd), now = this.editor.value();
      const at = now.slice(r.delStart, r.delEnd) === sent ? r.delStart : now.indexOf(sent);
      if (at >= 0) { this.editor.set_selected_range({ start: at, end: at + sent.length }); this.editor.replace(""); }
    }
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const space = spaces().find((s) => s.active);
    if ((space ? fileFor(space) : null) !== this.file) this.switchTo(space, cx);
    else this.space = space; // keeps name/folder fresh for remember() on save
    // LOCAL EDIT (2026-11-28): a steady dot (fadeDot) replaces "Editing…" text that blinked on every pause.
    const state = this.error ? tr("Not saved") : "";
    const ft = focused()?.terminal;
    if (ft && agents().some((a) => a.address === ft)) this.lastAgent = ft;
    const agent = space ? this.target() : null;
    return v_flex()
      .id("ray-notes")
      .size_full()
      .min_h(0)
      .rounded(10)
      .overflow_hidden()
      .bg(t.background)
      .border_1()
      .border_color(ringColor(this, t.border)).on_mouse_down_out(ringOut(this)).child(ringProbe(this))
      .text_color(t.foreground)
      .text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().font_semibold().child(tr("Notes")))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(space?.name ?? ""))
        .child(div().flex_none().text_size(12).text_color(this.error ? t.blocked : t.dim).when(Boolean(this.error), (el) => el.id("note-error").tooltip(this.error)).child(state))
        .when(Boolean(space), (el) => el.child(div().id("note-send").flex_none().h(24).px(9).flex().items_center().rounded(6)
          .text_size(12).border_1().border_color(t.border)
          .text_color(agent ? t.foreground : t.dim)
          .when(Boolean(agent) && !this.sending, (el) => el.hover((s) => s.bg(t.hover)))
          .tooltip(agent ? tr("Send to {who} (⌘↵): the selection, or the part between --- lines", { who: label(agent) }) : tr("No agent in the focused pane"))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => cx.spawn(async (cx) => this.send(cx)))
          .child(this.sending ? (this.slow ? tr("Waiting for draft or link…") : tr("Sending…")) : tr("Send"))))
        .when(!this.error, (el) => el.child(div().id("note-saved").flex_none().size(6).rounded(3).bg(t.muted)
          .opacity(this.dot)
          .tooltip(this.dot > DOT_SAVED ? tr("Unsaved changes") : tr("Saved"))))
        // Opened on its own (mod.open), it is a window and gets a ✕.
        .when(Boolean(props()?.overlay), (el) => el.child(div().id("close").flex_none().size(24).flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(tr("Close"))
          .on_click(() => closeOverlay(props().overlay))
          .child("✕"))))
      .when(Boolean(space) && !this.dirty && !this.editor.value(), (el) => el.child(
        div().flex_none().px(14).pt(10).text_size(12.5).text_color(t.dim).child(tr("Click below and write anything for this space. It's saved as Markdown."))))
      .child(space
        ? div().id("note-editor").flex_1().min_h(0).px(6).py(4)
          .on_key_down((e, cx) => { if (e.keystroke === "cmd-enter") { cx.stop_propagation(); this.kick(cx); } })
          .child(Editor.new(this.editor))
        : div().p(14).text_color(t.dim).child(tr("Open a space to take notes for it.")));
  }
}
