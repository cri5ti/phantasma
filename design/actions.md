# Actions, keymap and ⌘K

Status: **plan**, nothing built yet. Open decisions are at the end.

Goal: one registry where each thing the editor can do is written once (handler, name, description, icon, default keys,
where it applies). The ⌘K palette, the shortcut list, tooltips, menu hints and the Settings → Keyboard page all read it.
Settings pages get the same treatment for the parts that are still written by hand.

## 1. Where we are

| Thing | Today | Problem |
|---|---|---|
| Key handling | `keydown` listeners in 39 files; the big ones are long `if` chains in `App.tsx`, `DawScreen`, `WaveScreen`, `LyricsScreen`, `Scene3DScreen`, `PocScreen`, `plan/Canvas`, `plan/Timeline`, `script/Storyboard`, `MorphEditor` | Keys are fixed, and the logic is often inline (split and duplicate live inside `useShortcuts`), so nothing else can call it |
| Shortcut list | `Shortcuts.tsx` (about 270 rows), `docs/shortcuts.md`, the Script help dialog | Three hand-kept copies that have drifted: DAW ⌘E (split) is in none of them, Edit J / K is missing from the docs |
| Keys in the UI | About 70 `title="… (R)"`, 43 `tip(…, 'R')` and 30 menu `hint`s | All would be wrong as soon as a key can be changed |
| "Is a dialog open?" | `window.__mvModalKeys`, plus seven different `querySelector('.hist-host, …')` checks | Every new dialog has to be added to several lists |
| "Is the person typing?" | Six versions; Edit and 3D count a checkbox or slider as typing, DAW and Wave do not | Space may not play after clicking a checkbox |
| Going somewhere | Openers exist but are scattered: `showComp`, `goToCard`, `openInScript`, `showInStoryboard`, `openStems`, `openEdit`, `openFile`, `openScene`, `pl.open`, `openSettings` | No common shape and no list of what can be opened |
| Settings | Fields are already one registry (`src/core/settings`) | Page names and icons are in `Settings.tsx`; some rows are drawn by hand; the eye menu writes its own labels for the same settings |

Two existing patterns are worth copying: the settings registry (`defineX` objects merged into one typed map), and
`poc/actions.tsx`, whose actions carry `off`: the reason they can't be used right now.

## 2. The shape

Three ideas, kept apart:

- **Action**: something the editor can do. A fixed list, written in code. *Split clip, toggle snap, open history.*
- **Destination**: something in the project (or beside it) that can be opened. The list changes as you work, so it comes from
  **sources**, not from registrations. *A timeline, a character, a project, a setting.*
- **Context**: where an action applies. *Everywhere, Edit, the Plan board while it has the focus.*

```
actions (code) ─┬─► key dispatcher ◄── keymap = defaults + your changes (a setting)
                ├─► tooltips, menu hints, buttons
                ├─► ? list, docs/shortcuts.md, Settings → Keyboard
                └─► ⌘K palette ◄── sources (screens, timelines, media, characters, projects, settings…)
```

### 2.1 An action

```ts
// src/editor/actions/edit.ts
export const editActions = defineActions('edit', {
  'edit.split': {
    label: 'Split clip at the playhead',
    help: 'Cuts the selected clip in two and selects the right half.',
    icon: L.Scissors,
    group: 'Clips',
    keys: ['S'],
    off: () => (splittable() ? null : 'Select a clip under the playhead first'),
    run: () => splitAtPlayhead(),
  },
  'edit.loop': { label: 'Loop', icon: L.Repeat, group: 'Transport', keys: ['L'], on: () => store.state.loop, run: toggleLoop },
});
```

| Field | Meaning |
|---|---|
| `label`, `help`, `icon`, `group` | What every surface shows |
| `keys` | Default chords: `'S'`, `'Mod+Shift+G'` (`Mod` is ⌘ on a Mac, Ctrl elsewhere). Several are allowed |
| `run` | The handler. Left out when a mounted component supplies it (2.2) |
| `off` | `null`, or why it can't run now. The palette shows the reason; the dispatcher tries the next match |
| `on` | For toggles: is it on |
| `typing` | Also works in a text field (F2, F4, ⌘K) |
| `repeat` | Holding the key repeats it (arrows). Off by default |
| `fixed` | Listed but not remappable: Esc, 1…9, and ⌘C / ⌘X / ⌘V where the browser's clipboard event does the work |
| `quiet` | Not in the palette ("one frame left" is noise there) |

The files merge into one `ACTIONS` map, as `SETTINGS` does, so `ActionId` is a checked type and a mistyped id fails
`npm run typecheck`. Definitions must not read `store` while the module loads (it does not exist until `initStore`); only inside
the functions.

### 2.2 Handlers that live in a component

DAW, Wave, 3D, Lyrics, POC and most of Edit keep their state in stores, so `run` can sit in the definition. The Plan board and
timeline, Storyboard, Media panel and Morph editor act on React state. Their actions are **defined** in the registry the same way,
without `run`, and the component supplies it while mounted:

```ts
useActions('plan.board', root, { 'plan.duplicate': () => duplicate(false), 'plan.group': makeGroup });
```

The definition is always there, so Settings → Keyboard and the `?` list are complete whichever stage is open. The hook keeps the
latest closures in a ref: no re-registering per render, so the board's drag performance is unaffected. Script, Storyboard and
POC are loaded lazily: their definition files must not import the stage.

### 2.3 Contexts

A tree; the innermost active one gets the key first.

```
global
├─ edit ── edit.props · edit.media · edit.mask
├─ plan ── plan.board · plan.timeline
├─ script · storyboard · lyrics · daw · wave · 3d · poc · media · render
└─ modal: morph · dialogs · palette     (blocks everything beneath)
```

- A stage is active by `store.mode`, a panel by holding the focus. With two boards mounted (Plan, and the notes board in Script),
  the focused one wins.
- `useModal('settings')` replaces `__mvModalKeys` and the `querySelector` lists.
- The same key in an inner and an outer context is fine (the inner wins). The same key twice in one context is a conflict,
  unless the first is marked `yields`: ⌘A on the Plan board approves the selection, and selects all when there is nothing to judge.

### 2.4 Dispatcher and keymap

- `src/core/keys.ts` (pure, tested): parse and print chords, match an event, find conflicts, merge defaults with changes.
- One capture-phase `keydown` listener finds the active contexts, tries the matches in order, and swallows the key only if
  something ran.
- Letters match by what is typed, so other layouts work. With Alt, or Shift + digit, they match by physical key, because Alt + `[`
  types `“` on a Mac.
- In a text field on a Mac, `Mod` means ⌘ only: Ctrl+K and Ctrl+A are the system's own editing keys there.
- One `isTyping()`: text boxes, selects and editable text. Not checkboxes or sliders.
- Your changes are one app setting, `keys.custom`: `{ "edit.split": ["Mod+E"], "edit.tapTempo": [] }`. Only differences are
  stored, `[]` means no key, and an unknown id is kept but ignored.
- CodeMirror (Script, note pages) keeps its own key handling. Our own commands there are defined in the registry, and its keymap is
  built from it and rebuilt on a change.

**Not actions:** drags, wheel, and held keys (Space to pan, ⌘ to move a view, W A S D to fly). They are listed beside the actions as
`gestures` so the `?` list stays complete, and they are not remappable.

### 2.5 Using an action elsewhere

- Button: `<button {...actionTip('edit.split')} onClick={() => run('edit.split')}>`. The tooltip shows the current key.
- Menu: `menuItem('plan.duplicate')` returns the existing `MenuItem` with label, icon and key filled in.
- Items that only make sense for the clicked place ("Add cue here", "Loop section “Verse 2”") stay in their menu.
- Merging the different context-menu components is a separate job, not part of this.

## 3. ⌘K

Opens over any stage, from text fields too. Type, ↑ ↓, Enter; Esc closes and gives the focus back. There is also a search button
in the top bar.

Each row has its kind's icon (or a thumbnail), the title, a dim detail and, for actions, the key. The tooltip says what the thing is and
what choosing it does. The same sentence is in the footer for the highlighted row, since keyboard users never see a tooltip.

| Kind | Icon | From | Tooltip: what it is, what a click does |
|---|---|---|---|
| Screen | the stage's | the stage list, hidden ones too | *Stage.* Switches to it |
| Timeline | `Film` / `SquareStack` | `compTree(project)` | *Timeline of this project.* Opens it in Edit |
| Media | thumbnail | `store.state.media` | *Footage (video, 0:12).* Shows it in Media |
| Reference | thumbnail / `AtSign` | cards titled `@name` | *Reference card on “Cast”.* Goes to the card in Plan |
| Board | `LayoutDashboard` | `boardsOf` | *Plan board.* Opens it |
| Card | `StickyNote` | other titled cards, from 2 letters on | *Card on “Scene 2”.* Goes to it |
| Character | `User` | the script's registry | *Character in the script.* Opens their page |
| Location | `MapPin` | the script's registry | *Location in the script.* Opens its page |
| Scene, chapter | `Clapperboard`, `Bookmark` | the script's nodes | *Scene in the script.* Puts the text there |
| Script note | `FileText` | the script's pages | *Note page.* Opens it |
| Section, cue, marker | `Flag` | the project | *Cue at 1:04.* Moves the playhead there |
| Stem audio, wave edit | `AudioWaveform`, `AudioLines` | `project.stems`, `project.waves` | *Stem audio.* Opens it in the DAW / Wave |
| 3D scene | `Box` | `.blend` files, POC scenes | *Blender scene.* Opens it in 3D (Blender may have to read it first) |
| Project | `FolderOpen` | `/api/projects` | *Another project.* Saves this one, then switches |
| Setting | the page's | settings pages and fields | *Setting, for every project.* Opens Settings there |
| Action | its own | the registry | its `help`. Runs it |

A source is small, and adding one needs no change to the palette:

```ts
defineSource({ kind: 'timeline', items: () => flatten(compTree(store.state.project)).map((c) => ({
  id: c.id ?? 'main', title: c.name, detail: fmtLen(c.duration), open: () => openTimeline(c.id) })) });
```

- **Order:** match quality first, then recently used, then the current stage. With nothing typed: recent items, then screens.
- **Narrowing:** `>` actions, `@` references, characters and locations, `#` scenes and chapters. Kind names are searchable too
  ("project under").
- **Running an action:** the contexts are remembered when the palette opens and the focus is restored first, so a Plan board
  action sees the board it was opened over.
- **In a full-screen editor** (Morph), only that editor's actions are offered: leaving it could lose work.

What this needs from the rest of the code:

- `src/editor/open.ts`: one `openX()` per kind, wrapping the scattered openers. New ones: a scene in the script (today only pages
  can be opened from outside), a media item hidden by the panel's folder or filter, a single setting, and another project
  (now private to `ProjectSwitcher`).
- **Reading the script must not create one.** `doc.ensure()` writes the starter script when there is none, and may rename files. The
  palette uses the loaded script, or a new read-only `peek()` on `GET /api/script`.
- `STAGES` moves out of `TopBar.tsx` into `stages.ts`, shared by the bar, the palette and the shortcut list.

## 4. Settings

The fields are already defined once. What is left:

1. **Pages.** `src/core/settings/pages.ts` holds each page's id, group, label and one line of help; `PageId` is derived from it. The
   editor adds an icon and, only where needed, a custom part above or below the fields. Pages that only draw their fields
   lose their component. (`mcp` and `ai-agents` become one id.)
2. **Hand-drawn rows.** Buttons such as *Show tips again*, *Reset view state* and *Reset silence detection* become actions with a
   `settingsPage`, so the page draws them and ⌘K finds them. Tool paths, Python environments and optical flow keep their
   own rows but list a label for search.
3. **Panels.** The eye menu and the Render screen take labels, options and help from `defOf(key)`, with a
   `short` label where space is tight.
4. **Going to one setting.** `openSettings(page, key)` scrolls to the row and flashes it (rows already carry `data-key`). A search box
   above the page list uses the palette's matching.
5. **Keyboard page.** Replaces the stub: actions by context, search, click a key to record a new one, conflicts shown with
   a way to take the key over, reset one or all. Chrome keeps some keys for itself in a normal tab (⌘T, ⌘N, ⌘W): the recorder
   refuses them. Wave's Crop uses ⌘T today, so check whether it ever arrives and give it another default if not.

Settings and actions stay two registries: one holds values the server and Python scripts also read, the other holds browser code.

## 5. MCP

**Don't generate tools from actions.** They answer different needs:

| | Action | MCP tool |
|---|---|---|
| Works on | the selection, the playhead, the focus | ids given as arguments |
| Returns | nothing, the person sees it | text the agent can check |
| Listed | in the browser | by the server, with no editor open |

About a hundred "split the selected clip" tools would only crowd out the ones that work well. What they should share is the function
underneath: when a handler moves out of an `if` chain, it becomes a plain function taking ids, and where a tool already does the
same thing (`edit_split_clip`, `edit_duplicate_clips`), both call it.

One tool is worth adding later: **`app_open`**, built on the palette's sources, so an agent can show the person any
card, script page, scene, media item or setting. Today each stage has its own tool for this, and only for some things: boards
(`plan_open_board`), timelines (`edit_composition`), audio (`wave_open`), a clip or a time (`edit_go_to`).

## 6. Order of work

Each step leaves the editor working and can be merged alone.

1. **Groundwork.** `core/keys.ts` with tests, `defineActions`, contexts, dispatcher, one `isTyping`, `useModal` in place of
   `__mvModalKeys`. Only ⌘K, `?` and F4 go through it.
2. **⌘K for going places.** `stages.ts`, `open.ts`, the settings page registry, sources, the palette. This is most of what was asked
   for, and it does not wait for step 3.
3. **Move the keys, a stage at a time.** For each stage: name the inline logic as functions, define the actions, delete the `if`
   chain, switch its tooltips and hints, take its `?` rows from the registry. Its actions then appear in ⌘K. Order, simplest first:
   - DAW, Wave, 3D: state in stores, nearly mechanical
   - Edit (`useShortcuts`, properties panel, masks), Lyrics, POC
   - Plan board and timeline, Storyboard, Media: component handlers
   - Morph editor, Script's CodeMirror keys
4. **Remapping.** The Keyboard page and `keys.custom`. Only after step 3: until every tooltip reads the registry, a changed key would
   be shown wrongly.
5. **Tidy up.** Settings rows and panels (section 4, points 2 and 3), settings search, `docs/shortcuts.md` written by a
   script from the registry (headless Chrome, as `scripts/render.mjs` does), old tables deleted, `architecture.md` updated with "adding an
   action" and "adding a source".

A stage's context goes live only when that stage moves. Until then the dispatcher ignores its keys and the old handler runs, so
the two never compete.

### Easy to break

- **Delete and Esc in Edit** mean different things in a fixed order (effects, keyframes, transition, clips…). Each stays one action
  with that order inside.
- **Tab** changes stage, but not in a text field, a completion list or a dialog. The script text is the exception: it does there.
- **⌘ held over POC and 3D** moves the view with the pointer. ⌘K there must not nudge the camera.
- **POC** takes other keys while it is solving or drawing.

### Checks

- `npm test -- keys` and `npm test -- palette`: chords, layouts, conflicts, ranking.
- A test that no two actions in one context share a default key without `yields`.
- Per stage: a headless run on a copy of a project, pressing every key from the old table before and after.
- `npm run typecheck`.

## 7. New and changed files

| File | Holds |
|---|---|
| `src/core/keys.ts`, `src/core/paletteMatch.ts` | Pure logic: chords and conflicts; matching and ranking |
| `src/core/settings/pages.ts` | Settings pages |
| `src/editor/actions/{define,contexts,dispatch,ui}.ts(x)` | The machinery |
| `src/editor/actions/{global,edit,plan,daw,wave,…}.ts`, `index.ts` | The definitions, one file per stage, and the merged map |
| `src/editor/palette/{Palette,kinds,sources}.tsx` | ⌘K |
| `src/editor/{stages,open}.ts` | The stage list; one opener per kind |
| `src/editor/settings/KeyboardPage.tsx` | Remapping |
| Shrinks | `App.tsx`, `Shortcuts.tsx`, `TopBar.tsx`, `Settings.tsx`, every `useKeys` |

## 8. To decide

1. **⌘K while editing a note** makes a link today. Proposed: with text selected it still makes a link, otherwise it opens the palette.
2. **"Scripts" in ⌘K.** A project has one script, so this plan lists its chapters, scenes and note pages. If you meant script *generators*
   (the `.js` files), they would be one more source.
3. **A character that is both in the script and an `@card`** shows as two rows, because they open different places. The alternative is one
   row that opens the script page.
