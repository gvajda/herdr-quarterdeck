// Sends a prompt to an agent's terminal with `hc send`: pasted (line breaks survive), then Enter.
// Works for agents on other machines too (their address is `machine/t7`). hc waits while the
// person has an unfinished draft in that prompt, and refuses an agent waiting on a dialog.
// The same file is in mods/ray-notes and mods/prompt-composer (mods can't import across folders).
import { hc, notify } from "herdr";

// "Claude Code · fix login": its pane name, else its title (a session name, minus a status glyph), else its tab.
export const label = (a) => `${a.program?.name ?? a.app ?? "Agent"} · ${a.pane_name || a.title?.replace(/^[^\p{L}\p{N}]+/u, "") || a.tab_name || a.address}`;

// -> true once it arrived; a toast says why when it didn't.
export async function sendTo(agent, text) {
  const r = await hc(["send", agent.address, text]).catch((e) => ({ code: 1, stdout: "", stderr: String(e) }));
  if (r.code === 0) return true;
  notify({ title: `Not sent to ${label(agent)}`, body: (r.stderr || r.stdout || "hc send failed").trim().slice(0, 300), level: "error" });
  return false;
}

// Notes: the block around `at` between `---` lines.
// -> { start, end } to send, { delStart, delEnd } to delete with one of its separators.
const SEP = /^[ \t]*---[ \t]*$/gm;
export function blockAt(text, at) {
  let start = 0, end = text.length, before = null, after = null, m;
  SEP.lastIndex = 0;
  while ((m = SEP.exec(text))) {
    if (m.index > at) { end = m.index; after = m; break; }
    start = m.index + m[0].length; before = m; // a separator on the cursor's line counts as above it
  }
  let delStart = start, delEnd = end;
  if (after) delEnd = Math.min(text.length, after.index + after[0].length + (start === 0 ? 1 : 0));
  else if (before) delStart = before.index > 0 && text[before.index - 1] === "\n" ? before.index - 1 : before.index;
  return { start, end, delStart, delEnd };
}
// Leading blank lines and trailing whitespace go; indentation stays.
export const cleanBlock = (s) => s.replace(/^(?:[ \t]*\n)+/, "").trimEnd();
