// A pop-up to write a prompt for an agent, then send it: Enter is a newline here, so a long,
// multi-paragraph prompt can't go out half-written. ctrl-alt-p opens it for the focused pane's
// agent (the chip cycles through the space's agents); cmd-enter or Send sends it and closes.
// Esc closes and keeps the draft for next time.
//
// Handoff from Claude Code (Ctrl+G): Claude's editor is claude/bin/herdr-compose, which labels
// its terminal herdr.compose=<prompt file>. A hidden copy of this mod (props {mode: "watch"},
// a floating block in the layout) sees the label and opens the pop-up on that file. Send writes
// the text back and has Claude submit it; Esc writes it back into Claude's prompt unsent.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { agents, focused, terminals, theme, settings, props, closeOverlay, openOverlay, readTextFile, exec, shared, setShared } from "herdr";
import { label, sendTo } from "./send.js";

// ponytail: module scope on purpose, so Esc keeps the draft; an app restart loses it.
let draft = "";

// The Claude terminal's prompt file goes back with a verdict: .done holds "send" or "keep".
// The first verdict wins (Send, then the dialog's close, must not undo it): nothing is written
// once .done exists. ponytail: the text travels as an argument (fine up to ~128 KB): exec has no stdin.
const giveBack = (c, text, verdict) => exec("sh", ["-c", '[ -e "$1.done" ] && exit 0; printf %s "$2" > "$1" && printf %s "$3" > "$1.done"', "sh", c.path, text, verdict], { on: c.on });

// Watch mode: opens the pop-up for each new herdr.compose label, once per request. Opening a
// dialog closes the one before it (which would hand its text back), so "once" is kept in shared
// state: a copy left over from a reload must not open the same request again.
const OPENED = "prompt-composer.opened";
const pending = (c) => terminals().some((t) => t.address === c.terminal && t.labels?.["herdr.compose"] === c.path);
function watch() {
  for (const t of terminals()) {
    const path = t.labels?.["herdr.compose"];
    const id = `${t.address} ${path}`;
    if (!path || shared(OPENED) === id) continue;
    setShared(OPENED, id);
    const on = t.machine ?? (String(t.address).includes("/") ? String(t.address).split("/")[0] : null);
    openOverlay({ mod: "prompt-composer", kind: "dialog", modal: true, width: 620, height: 400, props: { compose: { terminal: t.address, path, on } } });
  }
}

export default class Composer extends View {
  init(_props, cx) {
    if (props()?.mode === "watch") { this.watching = true; return; }
    this.compose = props()?.compose ?? null;
    const f = focused(), live = agents();
    this.space = f?.space ?? null;
    this.target = this.compose?.terminal ?? (live.find((a) => a.address === f?.terminal)
      ?? live.find((a) => a.space === f?.space && a.tab === f?.tab)
      ?? live.find((a) => a.space === f?.space))?.address ?? null;
    this.sending = false;
    const t = theme();
    this.editor = EditorState.new({
      language: "markdown", value: this.compose ? "" : draft, line_numbers: false, folding: false, soft_wrap: true,
      font_family: settings().font_family, font_size: 13,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, punctuation: t.dim },
    });
    this.editor.on("change", () => { if (!this.compose) draft = this.editor.value(); });
    if (this.compose) cx.spawn(async (cx) => {
      let text = null;
      try { text = await readTextFile(this.compose.path, { on: this.compose.on }); } catch {} // can throw, not just reject
      const body = (text ?? "").replace(/\n$/, "");
      if (body) { this.editor.set_value(body); this.editor.set_selected_range({ start: body.length, end: body.length }); }
      cx.notify();
    });
    this.editor.on("submit", (e, cx) => { if (e.secondary) this.kick(cx); });
    cx.spawn(async () => this.editor.focus());
  }

// ⌘↵: the editor's own submit (secondary = cmd) or, failing that, the key on its wrapper.
  // Both can fire for one press; the second within half a second is the same press.
  kick(cx) {
    const now = Date.now();
    if (now - (this.kicked ?? 0) < 500) return;
    this.kicked = now;
    cx.spawn(async (cx) => this.send(cx));
  }

  // Handing back to Claude only needs its terminal, which may not report as an agent yet.
  agent() {
    return agents().find((a) => a.address === this.target)
      ?? (this.compose ? terminals().find((t) => t.address === this.target) : null) ?? null;
  }

  cycle() {
    if (this.compose) return; // the text belongs to that Claude's prompt
    const mine = agents().filter((a) => a.space === this.space);
    if (!mine.length) return;
    this.target = mine[(mine.findIndex((a) => a.address === this.target) + 1) % mine.length].address;
  }

  async send(cx) {
    const agent = this.agent(), text = this.editor.value().trimEnd();
    if (this.sending || !agent || !text.trim()) return;
    this.sending = true;
    this.slow = false;
    const n = this.sendNo = (this.sendNo ?? 0) + 1;
    // hc send holds for an unfinished draft (herdr-core's draft_wait) or a stalled link: say so.
    cx.timer.after(4000, (cx) => { if (this.sending && this.sendNo === n) { this.slow = true; cx.notify(); } });
    cx.notify();
    if (this.compose) {
      this.given = true;
      const r = await giveBack(this.compose, text, "send").catch((e) => ({ code: 1, stderr: String(e) }));
      this.sending = false;
      if (r.code === 0) closeOverlay(props().overlay);
      else { this.given = false; cx.notify(); }
      return;
    }
    const ok = await sendTo(agent, text);
    this.sending = false;
    if (ok) { draft = ""; closeOverlay(props().overlay); return; }
    cx.notify();
  }

  async close() {
    if (!this.editor) return; // watch mode
    // Closed any other way (Esc): what's written goes back into Claude's prompt, unsent.
    // Only while that Claude still waits for it.
    if (this.compose && !this.given && pending(this.compose)) giveBack(this.compose, this.editor.value().trimEnd(), "keep").catch(() => {});
    this.editor.release();
  }

  render(cx) {
    if (this.watching) { watch(); return div(); }
    const t = theme(), agent = this.agent();
    const ready = Boolean(agent) && !this.sending;
    const many = agents().filter((a) => a.space === this.space).length > 1;
    const stop = (_e, cx) => cx.stop_propagation();
    return v_flex().id("prompt-composer").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .child(h_flex().h(40).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().font_semibold().child("Prompt"))
        .child(div().flex_none().text_color(t.dim).child("to"))
        .child(div().id("target").min_w(0).truncate().px(8).py(2).rounded(6).bg(t.raised)
          .text_color(agent ? t.foreground : t.blocked)
          .when(many && !this.compose, (el) => el.hover((s) => s.bg(t.hover)).tooltip("Another agent in this space"))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => { this.cycle(); cx.notify(); })
          .child(agent ? label(agent) : "no agent here")))
      .child(div().id("editor").flex_1().min_h(0).px(6).py(4)
        .on_key_down((e, cx) => { if (e.keystroke === "cmd-enter") { cx.stop_propagation(); this.kick(cx); } })
        .child(Editor.new(this.editor)))
      .child(h_flex().h(40).flex_none().px(14).gap(10).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().text_size(12).text_color(t.dim).child(this.compose ? "⌘↵ send · Esc back to Claude's prompt" : "⌘↵ send · Esc close (draft kept)"))
        .child(div().id("send").flex_none().h(26).px(12).flex().items_center().rounded(6).text_size(12.5)
          .bg(ready ? t.solid : t.raised).text_color(ready ? t.solid_foreground : t.dim)
          .when(ready, (el) => el.hover((s) => s.opacity(0.9)))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => cx.spawn(async (cx) => this.send(cx)))
          .child(this.sending ? (this.slow ? "Waiting for draft or link…" : "Sending…") : "Send")));
  }
}
