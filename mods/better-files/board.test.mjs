import assert from "node:assert/strict";
import { matchesName, parseBoard } from "./files/board.js";

assert(matchesName("BOARD.md", ["BOARD.md"]));
assert(!matchesName("BOARDxmd", ["BOARD.md"]) && !matchesName("MY-BOARD.md", ["BOARD.md"]));
assert(matchesName("web.board.md", ["x", "*.board.md"]) && !matchesName("a.md", "a.md"));

const lanes = parseBoard(`---
kanban-plugin: board
---

## Open (5)

- [ ] **[ISS-001] Fix \`[[ -f x ]]\` in #3 of [[Notes|the notes]]** #p3 #owner-x @{2026-12-20} ^abc1
    Opened: 2026-10-10
    Detail: [ISS-001](backlog/ISS-001.md)
- [x] two<br>more
	- sub
	\`\`\`
## not a lane
- not a card
	\`\`\`
- [ ]

## Empty

## Shipped

**Complete**
- [x] three

***

## Archive

- [ ] old

%% kanban:settings
\`\`\`
{"kanban-plugin":"board","list-collapse":[false,true]}
\`\`\`
%%`);
assert.deepEqual(lanes.map((l) => [l.title, l.limit, l.cards.length, l.folded, l.archive]), [
  ["Open", 5, 3, false, false],
  ["Empty", 0, 0, true, false],
  ["Shipped", 0, 1, true, false],
  ["Archive", 0, 1, true, true],
]);
const [one, two, blank] = lanes[0].cards;
assert.equal(one.title, "**[ISS-001] Fix `[[ -f x ]]` in #3 of the notes**");
assert.deepEqual(one.chips, ["#p3", "#owner-x", "2026-12-20"]);
assert.equal(one.body, "Opened: 2026-10-10  \nDetail: [ISS-001](backlog/ISS-001.md)");
assert.equal(one.line, 6);
assert(two.checked && two.title === "two" && two.body.includes("## not a lane"));
assert.equal(blank.title, "");
assert.deepEqual(parseBoard("no headings\n- a"), []);
console.log("board ok");
