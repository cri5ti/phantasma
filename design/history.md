# History: scopes, actions, snapshots

One mechanism for every part of the project that has a history — the lyrics sheet, the video timeline, the DAW
session, and whatever comes next. Three concepts:

| | What | Lives | Undo? |
|---|---|---|---|
| **Action** | one edit (`store.edit`), labelled, attributed to the scopes it touched | the session's action log (memory, 300 steps) | yes — undo / redo / jump to any action |
| **Snapshot** | a named state of one scope, linked to the snapshot it grew from (a git-like graph) | `<project>/history/<scope>/<id>.json` (lyrics: `lyrics/versions/`) | loading one is an action |
| **Scope** | a slice of the project: which top-level keys it owns, how to read / restore / summarise / diff / describe it | `src/editor/history/scopes.ts` | — |

## Actions

`store.edit(fn, opts?)` is the only way the project changes (rule 3 of architecture.md). Each call becomes an entry in
the action log (`store.actions`), with the project state right after it, so undo / redo / `store.jump(i)` are just a
pointer into the log; a new edit drops the entries after the pointer (linear history).

- **Attribution:** the store compares the project before / after by top-level key (immer keeps unchanged parts
  identical, so this is free) and asks each scope that owns a changed key — in priority order sheet, daw, timeline,
  story, project — to `describe` the change: "Volume · Drums", "Move ‘Spectrum’", "Edit ‘Verse 1’", "Split · Bass".
- **Labels:** automatic by default; pass `{ label }` for a better one (`'Paste 3 blocks'`). `merge` keys coalesce
  drags into one entry (counted), and their prefixes name the verb (`daw-move-…` → "Move blocks"; table `VERBS`).
  A given label survives later coalesced edits. `{ scope }` files a bookkeeping edit under a scope (snapshot pointers).
- **Groups:** the panel folds the log into time blocks (`groupActions`, core/history.ts): consecutive actions on the
  same scope, each within 2 min of the previous, a block spanning at most 10 min → "14 edits · DAW · 14:02–14:09";
  same-label runs fold to "Move blocks ×4". Snapshot saves are marked on the action they were taken at (◆ v3).

## Snapshots

Per scope, saved through `/api/history/<scope>` (server/historyApi.ts). A snapshot records `parent` = the scope's
**base** (the snapshot the working state was loaded from / last saved as), so saving after loading an older one forks.

- Save (manual) → becomes the base. Load → an action ("Load ‘v2’", undoable); a modified — or never-snapshotted —
  working state is kept first as an automatic snapshot. Fork = load + save under a new name. Start fresh = forget the
  base (the next save is a new root). Star = mark a stable one. Notes, rename, delete (children move up).
- Dirty = the working state's fingerprint differs from its base snapshot's (fetched lazily after a reload).
- Files are user content (outside `_phantasma/`). A scope can keep another folder / payload field: the lyrics keep
  `lyrics/versions/<id>.json` with the sheet under `sheet` and a song `profile`, so older files and the lyrics chat's
  `list_versions` / `get_version` tools keep working.

## Adding a scope

1. `src/editor/history/scopes.ts`: add a `Scope` — `id`, `label`, the project `keys` it owns, `describe(before, after,
   merge)`, and (if it can be snapshotted) `snapshots: { get, apply, base, setBase, empty, summary, diff }`. Use
   `project.bases[id]` for the base pointer (`genericBase(id)`) unless the slice has its own place. Put it in `SCOPES`
   by priority.
2. Optional UI touches: `registerScopeUi(id, { row, badge, compare })` (see lyrics/Graph.tsx).
3. Open it: `openHistory(id)` / `toggleHistory(id)` (HistoryHost is mounted in App), or render
   `<HistoryPanel scope={id} />` inside your own container.
4. Server: nothing — unknown scopes get `history/<scope>/` with the payload under `data`. Register a `ScopeStore`
   only for a custom folder, payload field or list summary.

## Where it is

| Part | File |
|---|---|
| Types, graph layout, grouping, entity diff (pure) | `src/core/history.ts` |
| Action log, undo / redo / jump | `src/editor/store.ts` (`edit`, `actions`, `jump`, `markSnapshot`) |
| Scopes (sheet, daw, timeline, story, project) | `src/editor/history/scopes.ts` |
| Snapshot client (save / load / fork / dirty) | `src/editor/history/snapshots.ts` |
| Panel + drawer host | `src/editor/history/HistoryPanel.tsx`, `history.css` |
| Snapshot store | `server/historyApi.ts` (mounted in `server/storyApi.ts`; lyrics registered by `server/sheetApi.ts`) |
