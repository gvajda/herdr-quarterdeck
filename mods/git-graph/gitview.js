// A file's diff in gitview's diff pane (mods/gitview-diff), as the Changes panel shows it:
// the view goes in shared "gitview.views"[tab] (gitview's shared.js says what a view is),
// and the tab gets its diff pane at the right edge (`herdr-gitview json sidebar`).
// Without gitview installed showInGitview resolves false and the graph draws its own diff.
import { appHome, exec, panes, readTextFile, setShared, shared, spaces } from "herdr";

let config = null; // gitview's install record {bin, herdr_app, hc}, once read

async function gitview() {
  config ??= await readTextFile(`${appHome()}/mods/gitview/config.json`).then((t) => (t ? JSON.parse(t) : null)).catch(() => null);
  return config;
}

const KIND = { A: "added", D: "deleted", U: "conflicted", M: "modified" };

// The view of one file of the graph's details: a commit's (against its first parent, as
// gitview's history does), or the working tree's, in gitview's own sections.
// `change`: the file's git status (parseStatus) for the uncommitted row.
export function viewOf({ root, on, commit, file, change }) {
  const untracked = Boolean(change?.untracked);
  const cached = Boolean(change && change.staged && !change.unstaged);
  const short = commit.uncommitted ? null : commit.hash.slice(0, 7);
  return {
    root, on: on ?? null, base: null,
    commit: commit.uncommitted ? null : commit.hash, short,
    path: file.path, orig: null,
    kind: untracked ? "untracked" : KIND[file.status] ?? "modified",
    letter: untracked ? "U" : file.status === "U" ? "!" : file.status,
    add: file.add, del: file.del, rev: null,
    cached, section: commit.uncommitted ? (cached ? "staged" : "changes") : "commit",
    scope: short ? `commit ${short}` : cached ? "staged" : "uncommitted",
    line: null, focus: false,
  };
}

// Shows `view` in the tab's gitview diff pane, opening it if the tab has none.
// False: gitview isn't installed. Throws when the pane can't open.
export async function showInGitview(tab, view) {
  const cfg = await gitview();
  if (!cfg?.bin || !tab) return false;
  const live = new Set(spaces().flatMap((s) => s.tabs.map((t) => t.id)));
  const all = Object.fromEntries(Object.entries(shared("gitview.views") ?? {}).filter(([t]) => live.has(t)));
  const before = all[tab];
  const same = before && !before.empty && ["root", "on", "path", "section", "commit"].every((k) => before[k] === view[k]);
  all[tab] = { ...view, empty: false, seq: (before?.seq ?? 0) + 1, showing: (before?.showing ?? 0) + (same ? 0 : 1) };
  setShared("gitview.views", all);
  if (panes().some((p) => p.tab === tab && p.mod === "gitview-diff")) return true;
  const env = ["GITVIEW_HOST=app", `HERDR_APP_HOME=${appHome()}`];
  if (cfg.herdr_app) env.push(`GITVIEW_HERDR_APP=${cfg.herdr_app}`);
  if (cfg.hc) env.push(`GITVIEW_HC=${cfg.hc}`);
  const r = await exec("/usr/bin/env", [...env, cfg.bin, "json", "sidebar", "--tab", tab, "--mod", "gitview-diff", "--props", JSON.stringify({ tab })]);
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { /* below */ }
  if (r.code !== 0 || !out || out.error) throw new Error(out?.error ?? (r.stderr || r.stdout || `exit ${r.code}`).trim());
  return true;
}
