# Sources

Every mod here is a copy of someone else's, some changed. Each folder keeps its licence;
changed ones say how in their NOTICE.

| Mod | From | Commit / version | Licence | Changed |
|---|---|---|---|---|
| better-alerts | [munza/herdr-mods](https://github.com/munza/herdr-mods/tree/main/better-alerts) | `bad7512` | Apache-2.0 | no (its macOS notifier source is in `helper/`) |
| better-files | [munza/herdr-mods](https://github.com/munza/herdr-mods/tree/main/better-files) | 1.7.0 (`35425e6`) | Apache-2.0 | yes, see its NOTICE |
| even-better-sidebar | your own sidebar, built on [munza/herdr-mods](https://github.com/munza/herdr-mods/tree/main/better-sidebar) Better Sidebar | 3.10.0 (`35425e6`) | Apache-2.0 | yes, see its NOTICE |
| git-graph | [rabeeh-ta/herdr-git-graph](https://github.com/rabeeh-ta/herdr-git-graph) | `285dc20` (v0.3.3) | MIT | yes, see its NOTICE |
| quota-pace | [Lakris2407/herdr-quota](https://github.com/Lakris2407/herdr-quota) (`quota`) | `589d430` | MIT | yes, see its NOTICE |
| ray-notes | [speardragon/herdr-ray](https://github.com/speardragon/herdr-ray/tree/main/ray-notes) | `fd0d2a8` | MIT | yes: one note per space id instead of per folder; a quiet save dot instead of "Editing…"; focusable, so cmd-alt-arrows reach it (all marked in main.js) |
| system-load | [Lakris2407/herdr-mods](https://github.com/Lakris2407/herdr-mods/tree/main/quota) (`system`) | `b6fdb2f` | MIT | yes, see its NOTICE |
| tabs-graph | Herdr's shipped `tabs` mod ([herdrdev/herdr-app](https://github.com/herdrdev/herdr-app)) | 0.1.16 | Apache-2.0 | yes, see its NOTICE |

`open-ref` (`cmd-o` and Cmd-click: open a path in Better Files), `task-manager` (CPU and memory per agent) and the Claude Code mod `claude/path-keys` are written for this layout.

[gitview](https://github.com/ChmaraX/herdr-gitview) (v0.6.0, `f69e71b`, MIT) is installed by its own
installer, not copied here; `patches/gitview-tab-switch.patch` and `patches/gitview-split-diff.patch`
(side-by-side diff) are the changes made to it.

[Better Search](https://github.com/munza/herdr-mods/tree/main/better-search) (0.1.0, `35425e6`, Apache-2.0) is
installed by copying its folder, not tracked here; `patches/better-search-tab-titles.patch` is the one change made
to it (tab rows use the name Herdr's tab bar shows).

The layout also uses mods that ship with Herdr: `workspace-chrome`, `workspace-status`,
and `pane` (and `changes` without gitview).

The pace display follows [ClaudeUsageBar](https://github.com/Artzainnn/ClaudeUsageBar)'s.

## Updating

Read this before updating Herdr, gitview or any mod here, including when a mod's own update
window (git-graph's) offers a prompt. Upstream copies move on; never copy a new version over a
changed copy (Changed: yes above), or its changes are lost.

### Checking for updates

For each row, list upstream's commits since the pin that touch the mod's folder:

```sh
gh api "repos/<owner>/<repo>/compare/<pin>...main" --jq '.commits[] | .sha[0:7] + " " + (.commit.message | split("\n")[0])'
gh api "repos/<owner>/<repo>/compare/<pin>...main" --jq '.files[].filename'   # which folders moved
```

A row pinned by version (better-files, even-better-sidebar): the pin is the commit where that
folder's `mod.json` got that version (`gh api "repos/munza/herdr-mods/commits?path=<folder>/mods/<name>/mod.json"`).
Many commits in a shared repo (munza/herdr-mods, Lakris2407/herdr-mods, speardragon/herdr-ray)
touch other mods only.

### Updating a copy

- **Unchanged** (better-alerts): replace `mods/<name>/` with upstream's, keep what's built
  locally (`better-alerts/bin/`: rerun `helper/build.sh`), update the pin here.
- **Changed**: merge, don't replace.
  1. Take upstream's diff for the folder from the pin to the new commit
     (`git diff <pin> <new> -- <folder>/mods/<name>` in a clone).
  2. Renamed copies take renamed hunks: upstream `better-sidebar` is `even-better-sidebar`
     here, `quota` is `quota-pace`, `system` is `system-load`, Herdr's `tabs` is
     `tabs-graph` (folder names, `mods/<name>/` asset paths, `<name>.` shared keys and commands).
  3. Apply with `patch --dry-run` first; resolve conflicts keeping every change the mod's
     NOTICE lists.
  4. Bump the base version in its NOTICE and the pin here; run `herdr-app check mods/<name>`,
     the mod's `*.test.mjs` with node, `herdr-app status` (no errors); try it in the app and on a
     remote machine (every mod here must work there too).

### Herdr updates

Herdr replaces its shipped layouts and mods on start; the clones here stay as they are:
`layouts/quarterdeck.json` (from `main`) and `tabs-graph` (from `tabs`), both from 0.1.16. After
an update, diff the shipped originals between the base and the new tag
(`gh api "repos/herdrdev/herdr-app/compare/v0.1.16...v<new>" --jq '.files[].filename'`, files under
`defaults/`) and port what's wanted into the clone, then bump its NOTICE / `cloned_from`.
better-files and even-better-sidebar follow Herdr's shipped `files`, `spaces` and `agents` mods
through upstream's own ports ("port Herdr 0.1.16 … updates"): take those with the copy's update.

### gitview

gitview is installed by its own installer (`install.sh --app`, see README), which rewrites every
`mods/gitview*` folder. After installing or upgrading it:

1. Reapply both patches from `~/.config/herdr-app`, each checked first:
   `patch -p1 -N --dry-run < patches/gitview-tab-switch.patch`, then without `--dry-run`; the same for
   `patches/gitview-split-diff.patch`.
   - `gitview-tab-switch` (`mods/gitview/placement.js`, `cycleEdge`): a panel hide within 1 s of a tab
     switch isn't the person closing it (tabs-graph hides the panel per tab), so the diff pane stays.
   - `gitview-split-diff` (`mods/gitview-diff/` `main.js`, `diffview.js`, `chrome.js`): Unified | Split
     in the diff pane's header and the `d` key; shared `gitview.split`; `pairRows` puts a run of
     deleted lines beside the added lines after it.
2. A hunk that doesn't apply: make the same change by hand in the new code, then rewrite the
   patch from a clean install and the patched files (`diff -ru a b`, paths `a/mods/…` and `b/mods/…`).
3. Check the contract the Git panel uses (`mods/git-graph/gitview.js`), and adapt that file if it
   moved: `mods/gitview/config.json` (`bin`, `herdr_app`, `hc`); `herdr-gitview json sidebar --tab
   <tab> --mod gitview-diff --props {"tab":…}`; shared `gitview.views`[tab] = gitview's `model.js`
   `viewOf` plus `seq` / `showing` (`shared.js` `setView`); file kinds (`modified`, `added`, …) and the
   section ids `staged`, `changes`, `commit`.
4. `herdr-app check` `mods/gitview`, `mods/gitview-diff` and `mods/git-graph`; open a commit's file from
   the Git panel and a file from the Changes panel, toggle Split; update the version here.
