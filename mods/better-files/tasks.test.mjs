import assert from "node:assert/strict";
import { markdownBlocks, toggleTaskLine } from "./files/model.js";

// A box's line is the file's own line, front matter included, so a tick lands on that box.
const doc = "---\ntitle: plan\n---\n# Steps\n- [ ] one\n- [x] two\n";
const items = markdownBlocks(doc, "/").filter((b) => b.type === "tasks").flatMap((b) => b.items);
assert.deepEqual(items.map((i) => i.line), [4, 5]);
assert.equal(toggleTaskLine(doc, items[0].line), doc.replace("- [ ] one", "- [x] one"));
assert.equal(toggleTaskLine(doc, items[1].line), doc.replace("- [x] two", "- [ ] two"));

// Without front matter nothing shifts.
const plain = "- [ ] a\r\n- [ ] b\n";
assert.deepEqual(markdownBlocks(plain, "/").flatMap((b) => b.items ?? []).map((i) => i.line), [0, 1]);
assert.equal(toggleTaskLine(plain, 0), "- [x] a\r\n- [ ] b\n");
console.log("tasks ok");
