// Preferences a person may change in the installed mod.json under `settings`, read by
// more than one view. `combined` is read by the lists view: tabs, or spaces above agents.
// `agent_name` is read by the agents view: "tab" names a row after its tab, "title" after
// the terminal's live title unless someone named the tab. `worktrees` is read by the lists view: "nested" gives each open worktree
// space its own row under its main space; "merged" hides those rows and lists their agents under the main space.
export const DEFAULT_SETTINGS = {
  git: { retry_after: "15s" },
  pull_request_status: true,
  combined: true,
  agent_name: "tab",
  worktrees: "nested",
};
