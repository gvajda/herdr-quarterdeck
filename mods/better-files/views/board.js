// A kanban file as lanes of cards (files/board.js reads the format). It only shows the file:
// nothing here writes. Edit mode, an agent or Obsidian changes it, and the view follows.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { matchesName, parseBoard } from "../files/board.js";
import { baseName, isMarkdown } from "../files/model.js";
import { Chevron, Markdown, Message, TEXT, TextButton } from "./ui.js";

const LANE_WIDTH = 300;
// ponytail: cards are drawn a page at a time, since Herdr's lazy lists allow no link handlers in
// a row; use one if it ever does.
const PAGE = 30;
const PRIORITY = { "#p1": "ansi1", "#p2": "ansi3", "#p3": "ansi4" };

export const boardMethods = {
  isBoard() {
    return Boolean(this.file && isMarkdown(this.file.path) && matchesName(baseName(this.file.path), this.boardNames));
  },

  // A board opens as one until Preview or Code is picked in its tab.
  showsBoard() {
    return !this.editing && this.isBoard() && this.viewerEntry()?.board !== false;
  },

  // Split once per version of the file, like the preview's blocks.
  boardLanes() {
    const key = `${this.file.path}\0${this.text}`;
    if (this.lanesOf !== key) {
      this.lanesOf = key;
      this.lanes = parseBoard(this.text);
    }
    return this.lanes;
  },

  // Folds and how far a lane is drawn are kept by its title, so an edit to the file keeps them.
  laneView(lane) {
    const key = `${this.file.path}\0${lane.title}`;
    if (!this.laneViews.has(key)) this.laneViews.set(key, { folded: null, shown: PAGE });
    const view = this.laneViews.get(key);
    return { view, folded: view.folded ?? lane.folded };
  },

  // Where find looks, in reading order: [where it's drawn, its text].
  boardPieces() {
    return this.boardLanes().flatMap((lane, l) =>
      lane.cards.flatMap((card, c) => [
        [`k${l}c${c}t`, card.title],
        ...card.chips.map((chip, i) => [`k${l}c${c}p${i}`, chip]),
        [`k${l}c${c}b`, card.body],
      ]),
    );
  },

  revealCard(at) {
    const [, l, c] = /^k(\d+)c(\d+)/.exec(at).map(Number);
    const { view } = this.laneView(this.boardLanes()[l]);
    view.folded = false;
    view.shown = Math.max(view.shown, c + 1);
    this.boardScroll.scroll_to_item(l);
    this.laneScrolls[l]?.scroll_to_item(c);
  },

  boardChip(text, at) {
    const t = theme();
    const hit = this.findHits(at)?.[0];
    const color = t[PRIORITY[text.toLowerCase()]];
    return div()
      .flex_none()
      .px(5)
      .py(1)
      .rounded(4)
      .text_size(TEXT.badge)
      .text_color(color ?? t.muted)
      .bg(hit ? this.findColor(hit) : `${(color ?? t.muted).slice(0, 7)}1F`)
      .child(text.replace(/^#/, ""));
  },

  boardCard(card, l, c) {
    const t = theme();
    const at = `k${l}c${c}`;
    const text = (part, source) =>
      this.findMarked(Markdown(`viewer-${this.viewerId}-${at}${part}`, source), `${at}${part}`).on_link_click((url, cx) => this.followLink(url, cx));
    return v_flex()
      .id(`viewer-card-${at}`)
      .w_full()
      .min_w(0)
      .flex_none()
      .px(10)
      .py(8)
      .gap(6)
      .rounded(7)
      .border_1()
      .border_color(t.border)
      .bg(t.raised)
      .when(Boolean(card.title), (el) => el.child(text("t", card.title).text_color(card.checked ? t.muted : t.foreground)))
      .when(card.chips.length > 0, (el) =>
        el.child(h_flex().flex_wrap().gap(4).children(card.chips.map((chip, i) => this.boardChip(chip, `${at}p${i}`)))),
      )
      .when(Boolean(card.body), (el) => el.child(text("b", card.body).text_size(TEXT.caption).text_color(t.muted)));
  },

  boardLane(lane, l) {
    const t = theme();
    const { view, folded } = this.laneView(lane);
    const over = lane.limit > 0 && lane.cards.length > lane.limit;
    const left = lane.cards.length - view.shown;
    const head = h_flex()
      .id(`viewer-lane-head-${l}`)
      .h(34)
      .flex_none()
      .px(8)
      .gap(5)
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(folded ? "Show cards" : "Hide cards")
      .on_click((_e, cx) => {
        view.folded = !folded;
        cx.notify();
      })
      .child(Chevron(!folded))
      .child(div().min_w(0).truncate().font_medium().child(lane.title || "Untitled"))
      .child(
        div()
          .flex_none()
          .text_size(TEXT.caption)
          .text_color(over ? t.ansi1 : t.dim)
          .child(lane.limit ? `${lane.cards.length}/${lane.limit}` : String(lane.cards.length)),
      );
    const column = v_flex().id(`viewer-lane-${l}`).flex_none().h_full().min_h(0).rounded(9).bg(t.chrome).p(4);
    if (folded) return column.max_w(LANE_WIDTH).child(head);
    return column
      .w(LANE_WIDTH)
      .child(head)
      .child(
        v_flex()
          .id(`viewer-lane-cards-${l}`)
          .flex_1()
          .min_h(0)
          .w_full()
          .overflow_y_scrollbar()
          .when(Boolean(this.laneScrolls[l]), (el) => el.track_scroll(this.laneScrolls[l]))
          .px(4)
          .py(4)
          .gap(6)
          .children(lane.cards.slice(0, view.shown).map((card, c) => this.boardCard(card, l, c)))
          .when(left > 0, (el) =>
            el.child(
              TextButton({
                id: `viewer-lane-more-${l}`,
                label: `Show ${Math.min(left, PAGE)} more (${left} left)`,
                onClick: (cx) => {
                  view.shown += PAGE;
                  cx.notify();
                },
              }),
            ),
          ),
      );
  },

  boardView() {
    const lanes = this.boardLanes();
    if (!lanes.length) return Message("This board has no lanes: a lane is a heading, such as ## Open. Preview shows the file's text.");
    return div()
      .id("viewer-board")
      .flex()
      .flex_row()
      .items_start()
      .flex_1()
      .min_h(0)
      .min_w(0)
      .overflow_x_scrollbar()
      .track_scroll(this.boardScroll)
      .p(10)
      .gap(8)
      .children(lanes.map((lane, l) => this.boardLane(lane, l)));
  },
};
