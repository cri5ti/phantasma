# Script stage

The Script stage writes the story (treatment, screenplay, scene list) as Fountain 1.1 text in one CodeMirror 6 document.
Idea and decisions: `.ideas/scripts2.md`. User guide: `docs/script.md`.

## Code

| File | Role |
|---|---|
| `src/core/fountain.ts` | pure line classifier (`classify`, `parseHeading`, `detect`, `startsNode`, `hueOf`) |
| `src/core/fountain.ts` (`parseHeading`) | a heading's `place` is the text as written; `places` splits it on `/` into separate `{name, at}` (an `INTERCUT …` prefix or a trailing `- INTERCUT` makes every slash a split, otherwise only ` / `); `detect`, `usage`, `renameEdits`, `entityAt` and the editor marks work per place, colours follow the first |
| `src/core/script.ts` | pure: nodes (`splitNodes`, `assemble`), index / registry / links types, `cleanIndex`, `register`, `usage`, `renameEntity`, `renameEdits`, `entityAt`, quote anchors (`quoteOf`, `findQuote`, `placeLinks`, `storeLinks`) |
| `server/scriptApi.ts` | `/api/script*`: files, revisions, atomic writes, backups |
| `src/editor/script/doc.ts` | client store: load, keep while the stage is closed, debounced save of changed nodes, conflicts, `replace` |
| `src/editor/script/nodes.ts` | CM field: node ids follow the text (split, merge, ghosts, `moveNode`) |
| `src/editor/script/look.ts` | decorations per element, registry colours (`setColors`) |
| `src/editor/script/links.ts` | CM field: where the links' words are (mapped through changes) |
| `src/editor/script/notes.ts` | the notes board: made on first use, note cards |
| `src/editor/script/{ScriptScreen,NotesPane,VersionsPanel,HelpDialog,InlineEdit,slash}.tsx` | the stage UI (`HelpDialog`: syntax, shortcuts and example scenes drawn with `classify` and the stage's own line classes). The bar: one segmented group of view toggles (Outline, Time, Storyboard, Notes, Preview), tiny drop-downs (`Drop`: the eye = look + zoom, the cog = import / export), Versions, help (an icon, last); save state only shows on error |
| `src/editor/script/{sections,focus}.ts`, `IndexView.tsx` | **how much is shown** (below) and the story index |
| `src/editor/script/Outline.tsx` | the collapsible tree: Story (`buildTree`: chapters hold the scenes after them by level), Cast, Locations, Notes; folds in localStorage `mv.script.outline.shut`. **Drag to reorder** (HTML5 drag, a line shows the drop): a chapter takes its scenes along (`flat`), a drop on the top / bottom half of a row means before / after it (after an open chapter = its first scene), nothing that would change nothing or put a node before the preface shows a line; cast / locations / notes reorder inside their own list |
| `src/editor/script/PageView.tsx`, `pages.ts` | the dedicated page of a character, place or note (label, markdown in a live editor, a Plan board of its own, made when the page is shown and dropped when it is left empty: `boards.ts`, `store.amend` so it is no undo step; the board carries `from` (`ScriptFrom`) and the Plan row a script icon that `goto.ts` follows); covers `.sc-work` (the text, storyboard and notes board stay mounted, `display: none`). `pages.ts`: `pageData`, `patchPage`, `ensurePageBoard`, `addPage`, `removePage` |
| `src/editor/script/MdEditor.tsx`, `mdLive.ts` | the markdown editor of the pages: CodeMirror 6 + `@codemirror/lang-markdown` (GFM), a toolbar (headings, bold, italic, strike, code, lists, checklist, quote, link; ⌘B / I / E / K, ⌘⌥1–3, ⌘⇧7 / 8 / 9) and a **live preview**: `mdLive.ts` walks the syntax tree and styles the text where it stands (sized headings, bold / italic / code, quotes with a bar, bullets and numbers as fixed-width widgets with a hanging indent, clickable checkboxes, rules, code blocks, tables, links ⌘-click to open) and hides the marks (`#`, `**`, `` ` ``, `[](…)`) except on the line / inside the element the caret is in. The stored text is plain markdown, nothing is rewritten; uncontrolled (give it a new `key` to open other text) |
| `src/editor/script/versions.ts` | versions via `/api/history/script` |
| `src/core/scriptTools.ts`, `src/editor/script/{tools,apply,live}.ts` | the MCP `script_` tools: specs (browser-free, the server lists them); their runners in the page; node / link-keeping changes on a headless CodeMirror state when the stage is closed; the editor on screen when it is open (`setLive`, so a change is in its undo history). An automatic version is saved before a change; `doc.reopenPages` rebuilds an open page editor |
| `src/core/storyboard.ts` | pure script time: `extract` (scenes, dialogue, action), `seed` (the first layout), `estimate`, `wordDelta` / `retime`, `resizeItem` / `removeItem` / `insertItem` (ripple), `marks`. Pure: no React, DOM or CodeMirror |
| `src/editor/script/time.ts` | the time column (CM gutter field of `Mark`s; `showLayout`, `estimateOf`; `timeColumn(onPick)`: a click on a clock reports the `Mark` and its box, the stage puts a `TimeInput` there and applies it with `setTimeAt`) |
| `src/core/storyboardTracks.ts` | pure, imports only types: the track ids (`SB_TRACK`), script tracks vs picture tracks, their order (`sortTracks`: script tracks on top), scene clips (`sceneClipsOf`, `sceneAt`) |
| `src/core/storyboardScenes.ts` | pure: **one comp per scene** and the master that plays them (`combine` → the one comp the UI works on, `split` / `applyCombined` → back into the scenes, `syncMaster`: the edit rule that keeps the master's clips at the scenes' lengths, `sceneStoryboards`: an old one-comp storyboard cut into scenes when a project opens) |
| `src/core/storyboardPics.ts` | pure: the picture tracks (`addPicTrack` / `deletePicTrack` / `movePicTrack` / `renamePicTrack`, `setPicturesTrack`, `picturesToNewTrack`), pictures (`addPictures` / `addScenePictures` / `addCompPictures`, `fitIntoScenes`, `movePictures` / `scalePictures` / `trimPicture`, clamped to their scene unless `free`), `followScenes` (pictures move and scale with their scene), 3D crop (`fitOwnLength`, `resetSceneRanges`, `isCropped`) |
| `src/core/storyboardComp.ts` | pure: the storyboard comp: `newStoryboard` (seed), `readLayout` / `writeLayout` (comp ↔ SB0 `Layout`), `syncStoryboard` (word delta, ripple), `matchItems`, `rowsOf` / `timeAtLine` (text lines ↔ clips) |
| `src/core/storyboardOps.ts` | pure: what the vertical timeline does (`moveItems`, `trimItem`, `setItemTime`, `setSceneEnd` / `setSceneStart`, `deleteItems`, `splitItem`, `parseTime`; `setTimeAt`: a typed time for a Time-column mark; `addLabel`) and the script text those need (`textEdits` of a `TextAction`, incl. `label` / `retext`) |
| `src/core/storyboardWords.ts` | pure: a dialogue clip's word times (`seedWords`, `scaleWords`, `adaptWords` for a text edit, micro editing `moveWord` / `trimWord` / `pauseBefore`, `splitWords`; stored as `params.words` "0.000-0.320 …", seconds from the clip's start) |
| `src/gen/dialogue.ts` | the `dialogue` generator (a spoken line: name, words lit one by one as they are said, colour, side, lane) and the `block` generator (structure, draws nothing); both `hidden` from the Add menus |
| `src/editor/script/sbSync.ts` | keeps the comps in step with the script while the stage is open (`startSync`, `syncNow`, `ensureStoryboard`, the registry's colours); `storyboard()` is the combined comp, `commitSb` writes one back (one undo step) |
| `src/editor/script/sbFocus.ts` | `showInStoryboard(node)`: the Storyboard stage on one scene (the clapperboard of a storyboard timeline in Edit's switcher) |
| `src/editor/clipColor.ts` | the colour of a clip on a timeline (`layerColor`): Edit's tracks, and the storyboard's picture tracks when they are too narrow for pictures |
| `src/editor/script/Storyboard.tsx` | the vertical timeline beside the text (clips, drag / trim / scene resize, typed times, follow-scroll, context menu, picture tracks as columns, hover card, Reset) |

## Storage

```
<project>/script/script.json     ScriptIndex { v, order, files?, merged, registry, links, notes?, pages?, version? }   (Entity also holds label?, file?, board?; pages: Page { id pg_…, title, file?, board? })
<project>/script/fountain/<stem>.fountain one file per node (chapter or scene); a chapter is a folder: `01-chapter-1/00-chapter-1.fountain`, `01-chapter-1/01-int-system-boot.fountain`…; ids `sc_xxxxxxxx` (`files` in the index: id → stem)
<project>/script/characters/<name>.md   the page of a character (markdown); locations/<name>.md for places, other/<title>.md for notes
<project>/_backup/scripts/deleted/  deleted node and page files
<project>/history/script/<id>.json   versions: { index, nodes } (generic /api/history/script)
<project>/_backup/scripts/        one backup per file per minute, 300 kept
```

User content, outside `_phantasma/`; one current script per project. Only identity and structure are stored: titles, cast per
scene and word counts are parsed from the text, so an edited file can never leave the index stale. The index is validated on
read (`cleanIndex`): anything wrong is dropped, a node file the index does not list is appended to the order, CRLF and BOM
are normalised.

**Node files.** A node's id is its identity (links, `merged`, Plan references); its file is named for people: two digits of its place in
its folder, and the slug of its chapter title or scene heading (`assignNodeFiles`, run by `doc.toData`). A `# chapter` is a folder
named by its place among the script's top-level parts (`01-chapter-1/`) holding its own text as `00-chapter-1` and its scenes as
`01-…`, `02-…`, numbered from 1 again in every chapter; what comes before the first chapter is a loose file at the top, numbered in
the same sequence as the folders; a deeper chapter heading (`##`) is a file inside the chapter it is under. Two digits, three from 100
files in a folder. The index's `files` says whose each is (the stem holds the folder). Moving a scene or retitling it renames its file
at the next save: `POST /api/script/fountain-move` renames a batch in two steps (a swap or a shift of the numbers works; folders are made and emptied ones removed), and the index
follows at once. A file the index does not list is a node whose id is its stem (a file written before nodes had names, or added by hand):
it is renamed on load. A file renamed by hand is therefore a new node: rename in the editor, not in Finder.

**Page files.** The text of a character's, a place's and a note's page is a markdown file of its own, named after it (`mara.md`,
`thabo-s-home-office.md`; `slugOf`, unique per folder, case-insensitively). The index keeps only which file is whose (`file`, a
stem). `assignFiles` (run by `doc.toData`) gives every note, and every character or place **that has text**, its stem; a stem
typed by hand is kept while it still names the same thing. A rename (the name, a note's title) **moves** the file (`x-from`), a
deleted entity or note sends its file to `_backup/scripts/deleted/`, a character or place whose text was cleared keeps no empty file. `matchFiles`
runs on load: files by `file`, an entity without one takes the file named after it, an `other/*.md` nobody claims becomes a
note (titled after its file, so it keeps its name), and what an older `script.json` held as `md` is written to a file first and
only then dropped from the index (`flush` saves files before the index). Versions hold the texts too (`ScriptData.docs`).

**Page pictures.** A picture pasted or dropped into a page is a file in a folder beside the page's markdown (`characters/john.md`, `characters/john/c.png`),
written in the text by its name alone (`![](c.png)`, resolved in the page's folder: `mdLive.ts` `pageSpot`), so a rename never touches the text. The page's folder
follows its file (`x-from` on a rename), and goes to `_backup/scripts/deleted/` with it. `GET /api/script` files what `script/img/` still holds: a picture a page names (`img/x.png`) is copied
into that page's folder and the text rewritten. Storyboard pictures are footage (see Storyboard).

API: `GET /api/script` (all, with `docs`), `GET /api/script/revs`, `PUT /api/script` (replace all, with `docs`), `PUT /api/script/index`,
`PUT|DELETE /api/script/fountain/<stem>` (the stem URL-encoded, its `/` too), `POST /api/script/fountain-move`, `PUT|DELETE /api/script/md/<characters|locations|other>/<stem>`, `PUT /api/script/img?name&dir&stem`, `GET /api/script/pic/<dir>/<stem>/<file>` (stem URL-encoded; `x-from` = the old stem). Writes carry `x-rev` (the revision the page read); a mismatch is `409`, and the page stops
saving and offers *Load the files* / *Keep mine*. The window focus checks `/revs` against what the page last read.

## Nodes

A node is a chapter or scene: it starts at its heading line (the first one at 0, heading or not). The editor holds all nodes in
one document; `nodeField` keeps ids attached to text. Typing a heading splits a node (the earlier part keeps its id);
deleting or breaking a heading merges into the previous node (the id goes to `merged`, so links still resolve); a heading
retyped at the same place gets its id back (ghosts); `moveNode` swaps neighbours and keeps ids; a pasted scene is a new id.

## Registry

`Entity { id chr_/loc_, kind, name (UPPER), aliases, color?, card? }`. Names are **registered when the caret has left the
line** (500 ms after the last move; the caret's line is left out of detection), and when a script is opened or imported.
Unused entities stay (dimmed) until removed. `renameEntity` rewrites the text and the registry in one transaction; a name
that exists merges (the old name becomes an alias, its id is lost on purpose: nothing refers to it yet). Colours come from the
entity (`color` or a hue of its id), so a rename keeps them.

## Links and the notes board

A `ScriptLink { id, node, from, to, exact, prefix, suffix, target: {t:'card', board, id}, orphan? }` ties words to a Plan
card. In the editor `linkField` holds each link's range and maps it through every change (`from` sticks right, `to` left); a
range that collapses becomes an orphan. On save offsets become node-local and the quote (±24 characters) is stored; when
text comes from outside the range is found again by the quote (context decides between equal words), else the link is an orphan.
Orphans are never dropped; the list can re-attach them.

The notes board is an ordinary Plan board `Notes` with `from: { t: 'notes' }` (id in `index.notes`, made again if deleted), embedded with
`PlanCanvas`. While the pane is open the Plan UI's current board is the notes board (restored on leaving). Wires are an SVG
over the body, drawn from `coordsAtPos` of the words to the cards' DOM rects by a frame loop that only updates when a path
changes. **Follow** focuses the first card of the words in view when that set changes (not while the focus is on the board).

## Zoom

`--z` on `.scriptscreen` (0.6–2.6, persisted `mv.script.zoom`) multiplies the type size (`--fs`) and the page width / padding in CSS, so
CodeMirror's own measuring stays right (`requestMeasure` after a change). The slider is logarithmic; a non-passive `wheel`
listener on `.sc-canvas` takes ctrl / ⌘ + wheel (the trackpad pinch arrives so) with the Plan canvas's sensitivity; the line
under the pointer is anchored (`posAtCoords` before, `scrollIntoView` with a `yMargin` after). It is also a View-menu zoom target.

## How much is shown (full script / chapter / scene), and the index

The script stays ONE CodeMirror document (undo, node ids, links, the time column and the storyboard sync need that). `sections.ts` cuts
the outline's rows into **sections**: a chapter with everything under it, up to the next chapter of its level or above; the text before
the first chapter is an "Opening"; a script with no chapters has none (all shows). A scene belongs to the nearest chapter before it.
`sectionOf(rows, id, unit)` takes a unit, `'chapter'` or `'scene'` (a scene on its own, with the chapter headings right before it); the stage's scope drop-down (`mv.script.scope`: script / chapter / scene, no section for the full script) picks it, and `around` finds the neighbours in the same unit. `focus.ts` is the CodeMirror side: a state field `Focus { from, until, prev?, next? }` names the section by the ids of its first node and
of the node after it (so typing, new scenes and moved chapters keep it right; a missing id never hides anything), and decorations
replace what is outside it: a block replace over the start (a `← previous chapter` bar) and an INLINE replace over the tail (a
`next chapter →` bar). The tail must not be a block widget: a line followed by a block widget makes CodeMirror 6.44's DOM reader
(`DOMReader.isAtDocEnd`) loop forever and fill memory as soon as that line is typed in. `atomicRanges` make the caret skip the hidden
parts and a transaction filter clamps hand-made selections (⌘A) to `visibleRange`. `ScriptScreen` keeps the remembered chapter
(`mv.script.chapter`, a node id; `mv.script.scope`), derives the section from the rows, and sends the focus with an effect;
the caret leaving the chapter (an undo, a link) shows the chapter it is in (`strayCaret`), and `go` / `reveal` bring a node's chapter
into view in the same transaction as the scroll. `Storyboard` takes `scope` (the section's node ids): script clips are filtered by
node, pictures by the time they cover, the time axis is rebased (`y(t) = TOP + (t − t0) · pps`, `t0` = the first scene's start, from
the committed comp so a drag does not slide the view).

The outline has a scope of its own (`mv.script.outscope`, the first row id of a chapter section; empty = the script), independent of the
bar's scope: `ScriptScreen` derives `outSec = sectionOf(rows, id)`, `Outline` draws only the tree nodes whose ids are in it, and Cast /
Locations list the entities with `usage(registry, text of the section) > 0`, counted in that text (the section's offset is the sum of
the `len` of the rows before it, as the rows tile the doc). The scope follows `info.active` into another chapter; choosing one also
moves the text there.

The index (`IndexView.tsx`) is a page over the text like `PageView`, opened by the Story head in the outline: chapters (`buildTree`) with
start / length / share from `chapterSpans` and a bar along the total, unfolding into scenes (`mv.script.index.open`). Its layout is
`layoutFromComp` of the storyboard, else `estimateOf` the nodes at the pace.

## Editor colours

The script text and the markdown pages take VS Code's Dark+ palette: `--ed-*` variables on `.scriptscreen` (bg #1e1e1e, fg #d4d4d4,
key #569cd6, string #ce9178, comment #6a9955, function #dcdcaa, variable #9cdcfe, link #3794ff, selection #264f78) used by the block at
the end of `script.css`, which overrides the older per-element colours. Character and place colours still come from the registry.

## Time (SB0)

`core/storyboard.ts` turns the text into scenes (a node each), dialogue lines (cue + its speech, parentheticals counted
as beats) and action paragraphs, and estimates each: a word weighs `letters + 2` (any script), an average word (6.5) takes
`1 / pace` seconds, plus 0.25 s per comma, 0.4 s per full stop / `?` / `!`, 0.5 s per `…` / `—`, 0.4 s per parenthetical;
the mark that ends a line adds nothing; at least 1 s a line, 2 s an action paragraph or label. `seed` lays scenes out one after
another (0.4 s between lines of one voice, 0.6 s between voices; a scene lasts as long as what is in it, 3 s when empty,
chapters 0). The same module has the word delta (`wordDelta`: kept / removed / inserted; `retime`: `D × Wn / Wo`, trims
scaled, a rewrite re-estimated; exactly invertible) and the ripple (`resizeItem`, `removeItem`, `insertItem`: later items
of the scene move by the difference; what sticks out first shrinks the following action blocks down to 0.5 s, then grows
the scene and moves the scenes after it; never anything before). Nothing stores time yet: the time column
(`editor/script/time.ts`) shows `marks(estimate(text, pace))` in a CodeMirror gutter that hugs the text, recomputed 250 ms
after typing, and the pace (`mv.script.pace`) and the toggle (`mv.script.time`) live in localStorage.

## Storyboard (SB1–SB4)

The script's time as a **comp**: one per project, `Comp.kind = 'storyboard'`, made by the stage's **Storyboard** button from
`seed(extract(nodes))` and listed in Edit's timeline switcher (clapperboard icon). It is silent: the engine hands a storyboard
comp no song, tempo grid or lyrics (`render/engine.ts` `env`, `editor/previewCache.ts` `song`, `render/export.ts`).

Tracks (bottom → top, ids in `SB_TRACK`): **Pictures** (`sb_pic`, `sb_pic2`…, see below), **Scenes** (one `block` clip per scene, `params.kind: 'scene'`), **Action** (one
`block` clip per action paragraph *that was given a time*, `params.kind: 'action'`), a picture track per **label** (`params.kind: 'label'`, see "Texts on picture tracks"), **Dialogue** (one `dialogue` clip per spoken line or sung `~` line). A `block` draws nothing,
except a label, which draws its `text` centered in the picture (`blockGen.draw`: font / weight / size / colour / shadow params); FCPXML export skips blocks. A clip follows its script line by `Layer.script = { node, line }` (`line` = `Item.index` among the
node's lines and paragraphs, −1 = the scene) and keeps the text it was last in step with in `params.text`.

**One clip per line of text.** A speech of several lines is several items under one cue (`Item.cue`, `Item.cont` for the lines
after the first: no name over them, a shorter pause before them); a parenthetical is a beat on the line after it; a `~` line is
one item. Deleting the only line of a speech takes its cue along; deleting one of several leaves the cue; splitting a line
makes two lines of the same speech (a line break, no new cue); **Line** adds a line to the speech.

**Words.** Every dialogue clip also carries a time per word (`params.words`, relative to the clip). They are seeded from the
estimate (a word's share is its weight; commas and full stops leave a pause) and then *follow the clip*: a clip made longer or
shorter scales them; a text edit keeps the words that stay with their own length and the pause before them, gives new words the
line's average pace, drops removed ones, and fits the result to the clip's new length (`adaptWords`); moving a clip changes
nothing. They are edited by hand ("micro editing", `wordOp`): drag a word to move it, its edges to trim it, right-click for a
pause; with ripple on the words after it go along and the clip grows to hold them (what follows the clip moves, per the ripple),
off it stops at the neighbouring word. The `dialogue` generator draws word by word: every word dimmed, the said ones lit, the
current one white with a glow (`wordMode`: karaoke / reveal / line), so the preview shows the timing.

**Sync** (`syncStoryboard`, run by `sbSync.startSync` once the typing has rested for 2.5 s (`TYPING_REST`), at once after
Enter, a paste or any other edit that is not typing, when the text loses the focus and when the storyboard is pressed (`settle` in
`ScriptScreen`), 350 ms after a change in the Storyboard stage, on opening the stage and when the script was replaced; `Storyboard`
is memoised, so keys typed do not draw it again: keep the props the stage gives it stable): per scene node, `matchItems` pairs the old lines with the new ones (order-preserving, by shared words;
equal-length runs of the same kind between two matches are *rewrites*). A kept line whose words changed is `retime`d
(`D × new weight / old weight`, its word times adapted; a rewrite is estimated again and marked `estimated`); an action paragraph never changes its
duration; a new line is inserted after the one before it, by the estimate; a deleted line goes. The ripple mode
(`Comp.storyboard.ripple`, on by default) decides whether later lines move (`resizeItem` / `removeItem` / `insertItem`); a
scene that ended where its last line did stays tight (a shorter line shortens the scene). Scenes are always one after
another: a scene that grew pushes the next ones, a deleted scene closes up, a moved node reorders them. Speaker, colour (the
registry) and side (alternating by first appearance in the scene; V.O. / O.S. / sung lines centred) are parameters and
never change a time. An empty script never wipes the comp. Comp edits are `store.edit`s labelled "Storyboard · …" (typing
bursts coalesce); the text keeps CodeMirror's own undo, and undoing it runs the delta backwards.

**The vertical timeline** (`Storyboard.tsx`, right of the text; width `script.sb`, `pps`, track widths / hidden tracks, follow in
localStorage `mv.script.sb*`): time runs down at `pps` px/s (slider, ctrl + wheel). Dragging works on a draft comp built by
the pure ops and commits one step on release; ⌘ / Ctrl turn snapping off, Alt turns the ripple edit the other way round for the drag (`rip = ripple !== e.altKey`, re-evaluated on Alt key down / up as well as on pointer moves; a picture's edge with Alt is `trimPicture(…, free)`), Shift on a scene's end scales what is inside. Operations
that change the words go through `TextAction`s: the comp is changed first, then `textEdits` edits the text (delete a clip =
its lines go; split = a second cue and paragraph, words by weight; `insert` = a cue inserted after the clip and
the caret placed to type; no button uses it now, the text is where lines are written), so when the sync sees the new text the clips already agree and nothing moves. Follow: text scroll /
caret → the clips of the line at the top third (`timeAtLine`); clicking a clip selects its line.

**Pictures (SB3).** An image or video put on the storyboard is an ordinary media clip (`Layer.kind` image / video, `media`) on a
Pictures track, so Edit, render and FCPXML treat it like any clip (`core/storyboardPics.ts`). Pictures that overlap in time go
to the next track (`sb_pic2`, …: `packPictures`, run by every picture op and by `writeLayout`; empty extra tracks go), and the
panel draws all of them in one **Pictures** column, side by side where they overlap, each bar with the media's thumbnail.
They come from:
- a **paste** (an image on the clipboard; `document` paste listener while the panel is open, the global one skips this stage):
  `importMediaFiles` (pasteMedia.ts) writes the file into a media folder and scans it, then the picture goes where the pointer
  is over the panel, else at the line the caret is in, for as long as that line lasts (3 s on a scene or dead space);
- a **file dropped** from the desktop onto the panel (`isFileDrag`; at the pointer's time);
- a **card dragged from the notes board** (or any Plan canvas card): `Canvas.tsx` treats an element with `data-card-drop` as a
  drop target (outlined while hovering), puts the cards back where they were and fires `mv-card-drop` on `window`; the panel
  takes the card's first picture (a `media` card: its media), makes it footage with `addToFootage` (the same step as Plan's "add
  to the footage": the file is copied into the media folder) and puts it on the track with `Layer.card = { board, id }`.
  A card without a picture adds nothing (a message says so).
*(Anchors and packing are gone, see "One timeline per scene, containers, tracks" below: a picture belongs to its scene and stays on its track.)*
A picture was **anchored** (`Layer.anchor` = the *id* of the script clip it covers when put: the line, the action block or
the scene; ids survive renumbering and rewrites, a deleted clip frees the picture) or **free** (Alt on the paste / drop, or
"Make it free"). `writeLayout` runs `followAnchors`: every script clip's start before and after the write is compared, and an
anchored picture moves by the difference, so a drag, a ripple, a resized scene before it or a rewritten line carries its pictures
along, while free pictures stay. Dragging the picture itself changes its place relative to its anchor and it keeps following from
there. Pictures never change the script and are not part of the sync's layout (`readLayout` ignores them); `Layer.card` is
what "show the card" (Plan) and, later, "replace with the generated clip" use.

**Columns and panel (UI pass, Dec 2026).** The bar is icons only (ripple, follow, zoom, open in Edit, hide). Columns after the time
column (48 px: ticks and scene clocks): **Scenes** (30 px, the scene's name vertical), **Dialogue**, **Words** (not a track: every
dialogue clip's `params.words` as blocks, always drawn; moving a line is done in Dialogue), **Pictures**; the Action track has a column (`Action`, 130 px: timed paragraphs). A column narrower than `NARROW` = 40 px gets `.narrow` and its text `writing-mode:
vertical-rl`. Widths: `mv.script.sb.w2`. Cursors: pointer on clips and words, `ns-resize` on every draggable edge and during
drags, `col-resize` on heads, `grab` on the playhead handle (`grabbing` while scrubbing). Ripple also applies to **moving**: `moveItems(…,
{ on })` lets a clip run past its scene's end and pushes the lines it now overlaps (`push`, exported from `storyboard.ts`).

**Preview (SB4).** The bar's **Preview** toggle in the stage's bar (`mv.script.sb.pv`, off by default; it makes the storyboard comp if
there is none, and shows with or without the timeline) docks the Edit player above the timeline
(`PreviewDock`, exported from `Storyboard.tsx`; the stage owns the toggle and the `showComp` effect). It is the one player of the editor (`getPlayer()`, which draws the *open* comp), so while
the dock shows, the storyboard is made the open composition (`showComp`) and the dock borrows the player's canvas
(`Player.canvas` / `attach`); on closing, leaving the stage or the panel unmounting it gives the canvas back (the Edit preview
shows again), pauses, and reopens the composition that was open before. The **Edit** button sets `handOver` so the storyboard
stays open there instead. Silent (a storyboard has no song, `previewCache.ts`); the frames come from the same engine, so
pictures, the `dialogue` generator's word-by-word subtitles and any effect added in Edit show. A small transport (start, play,
time, full screen), Space / Home while the panel has the keys, and the **playhead** (`Playhead`, a line across the tracks with a
handle in the clock column to scrub; its own component, as it redraws every frame): clicking a clip (body) or an empty place in a
track puts the playhead there; while playing the view follows it. There is no mp4 export in this stage: Render renders the comp
like any other. Not done: lighting the playing line in the text.

## One timeline per scene, containers, tracks (Dec 2026)

**A comp per scene.** The storyboard is no longer one comp: every scene has its own (`kind: 'storyboard'`, `storyboard.scene` = the
scene's node id, times from 0, the scene's length = its `duration`, `estimated` / `locked` = the scene clip's flags), and a **master**
(`kind: 'storyboard'`, no `scene`; holds `pace` and `ripple`) plays them one after another: one locked `comp` clip per scene on its
`sb_seq` track. Edit's switcher lists the master with the scenes under it; each row has a small clapperboard that opens the
Storyboard stage on that scene (`sbFocus.ts`), and the storyboard's *Open in Edit* opens the scene's comp when one scene is shown
or selected, else the master. Render renders any of them. Why a master: the preview, Render and Edit need one timeline that plays the
whole script, and it costs nothing to keep (the `syncMaster` edit rule in `store.ts` repacks its clips when a scene's length changed,
in the same undo step). Any other clip or track on the master (a sound under the whole storyboard, a picture over it) is the
person's own: the rule and `split` leave it as it is. It shows in Edit and Render, not in the Storyboard stage.

The UI and every op still work on **one comp**, the *combined* one (`combine(comps)`, memoised per comps array): the scenes' layers
shifted to their place (keyframe times too), a scene `block` clip per scene (its id = the scene comp's id) on `sb_scene`, the picture
tracks of all scenes merged (a track is the same track in every scene). `commitSb(next)` → `applyCombined` → `split`: the layers go
back to the scene their start is in (script layers by their node), shifted back; comps that did not change keep their identity, so
an edit touches only the scenes it changed. An old one-comp storyboard (script clips in the master: `isOldStoryboard`) is returned
as is by `combine` and cut into scenes once, when the project opens (`sceneStoryboards` in `editor/main.tsx`; `sbSync.migrateNow`
too). Line anchors (`Layer.anchor`) are gone: a picture belongs to its scene.

**Containers.** Every timed thing has a container and stays inside it unless Alt is held: an action paragraph and a picture → their
scene; a label → the paragraph its start is in (else its scene); a word → its line (between its neighbours). When the container
moves or is made longer / shorter, what is inside moves and scales with it in proportion: labels with their paragraph
(`followActions` in `storyboardOps.put`, comparing the layout before and after), pictures with their scene (`followScenes`: moved by
the scene's start delta, scaled only for a scene that was resized itself, `SyncOpts.scale`), and a scene's end dragged scales its
paragraphs, labels and pictures (`resizeScene(…, 'overlays')`; Shift: the lines too). Nothing relative is stored: the share is read
from the positions before and after, as before. **Alt** (read on every move and on the key itself): a paragraph or a picture may go
past its scene, which grows to hold it (`holdPictures`; a picture dragged into the next scene belongs to that one); a label may leave
its paragraph; a word pushes the words after it and the line grows. On a spoken line Alt still turns the ripple edit the other way
round. ⌘ / Ctrl: no snapping.

**Reset** (right-click a scene, a paragraph, a label or a line, or a selection: *Reset ▸ Duration / Time in / All*,
`resetTimes`): the script's own timings again. Duration = the estimate's lengths (lines keep the pause before them, with ripple);
Time in = one after another in the script's order from the container's start (labels from their paragraph's start); All = both, and
the scene is the script's estimate again. A scene resets everything in it (pictures scale with it); a paragraph its labels; a line
its words (seeded again).

**Picture tracks.** Every track that is not one of the script's (`isPicTrackId`) is a picture track, kept as the person made it: the
storyboard draws one column per track, top track on the left (Edit's order, vertically), script tracks always on top in the comp
(`sortTracks`). Head: drag to reorder (`movePicTrack`), double-click to rename, right-click for new track left / right, rename,
select its clips, hide, delete (confirm when clips are on it; the last one stays). A picture dragged sideways moves onto another
track (each selected one by as many columns); onto the edge between two tracks (a line shows) it goes to a new track there
(`picturesToNewTrack`). Overlapping pictures on one track stand side by side. A track narrower than 48 px (`PIC_NARROW`) draws each
clip as its kind's icon on `layerColor` (Edit's colour); hovering a picture shows a card (bigger thumbnail, kind, times, 3D frames,
its scene). New pictures go on the track under the pointer (a drop, a click on the track, its +), else the top free one
(`trackFor`); they are cut at their scene's end (`fitIntoScenes`; a 3D picture is cropped) unless Alt, and a composition (its length is
its own) makes its scene grow.

**3D crop.** A 3D picture has trim handles now: an edge crops `in` / `out` by whole frames and stops at the range it was copied with
(`from` / `to`: never into frames that may belong to another shot). Right-click → *Reset to the original range* (`resetSceneRanges`,
then `holdPictures`). Compositions keep their own length (no handles).

**Files** (`server/storyboardFiles.ts`): a scene comp's layers go to its chapter's file, which is now
`{ v: 2, comps: [{ comp, layers }] }`; the comps themselves (without those layers) and the master stay in `phantasma.json`. The old
`{ comp, layers }` file is still read, and an old one-comp storyboard is still cut by node / time until the editor has cut it into
scenes.

## 3D pictures (Dec 2026)

A range of a Blender scene is a picture too: a `Layer` (`kind: 'gen'`, `gen: 'scene3d'`, `hidden`) on a Pictures track, so packing, anchors,
move / trim / delete, the preview, Render and persistence (in `phantasma.json`, like every picture) need nothing of their own.
`core/scene3dPic.ts` (pure) is the format: `Scene3DClip { file, in, out, fps, camera?, name? }` is what the 3D stage's Copy button
puts on the clipboard (`clipJson`: `{"phantasma":"scene3d","v":1,…}`) and `parseClip` reads; `out` is the first frame *not* shown.
The clip's params are `file`, `camera` (an object name, '' = the scene's own), `in`, `out`, `from`, `to`, `fps`, `fit`; its length is
`(out − in) / fps` (`clipSeconds`); `from`..`to` is the range it was made with.

**Crop, never extend** (`fitScene` in `storyboardPics.ts`, run by `mapLayers` and `followAnchors` on every picture edit): comparing the
layer before and after an edit, a move changes nothing, one dragged edge crops (`in` / `out` follow, whole frames, the edge stops at
`from` / `to`), both edges changing to another length (a scaled group, an anchor that stretched) keeps the length. `addScenePictures`
makes them; `setSceneRange` is the 3D stage's write-back (a new `in` / `out` / camera, and `from` / `to` become the same range; the
length follows).

`gen/scene3d.ts` draws the clip: one `Scene3D` (WebGL canvas) per file used (3 kept), the frame `in + layerT·fps` through `camera`
at the stage's pixel size, fitted `contain` / `cover` in the stage; the scene is read by `render/sceneFiles.ts` `readBlend` and
loaded before a render by `preloadScenes` (`engine.loadGenAssets`; the assets key follows `params.file`), and on first draw in
the editor (a note is drawn until it lands; `bumpLoaded`). `sceneThumb` gives the bar's thumbnail (a data URL of the first frame).
`Storyboard.tsx`: a capture-phase `paste` listener takes the JSON text (so the script's editor does not paste it as text), checks
the file against `/api/blender/files`, and `addScene` puts it at the playhead, anchored like a pasted picture; double-click /
the menu's *Change its range in 3D* → `scene3d/state.ts` `openPicture(id, …)`: the stage opens the file with `range` and `link`
(the layer's id) set; `setRange` / `pickCamera` → `writeBack` is one `store.edit` ("Storyboard · 3D range", merged per picture).

## Pictures follow their clip relative to it (Dec 2026)

*Replaced by "One timeline per scene, containers, tracks" above: pictures follow their scene, not a line. What follows is how anchors worked.*

`followAnchors(was, now, pics)` (storyboardPics.ts, called by `writeLayout`): for an anchored picture the new in / out are the anchor's
new start plus the picture's old in / out *as a share of the anchor's old length* times its new length. Nothing is stored: the share is
read from the picture's own position against the anchor's old span, so any earlier edit of the picture is already in it. An anchor
shorter than MIN_PIC (old or new) only translates the picture by the anchor's start delta. The grab areas of clips (`.sb-h`, 8 px),
scene ends (`.sb-se`), words (`.sb-wh`) and the group frame (`.sb-gh`) are centred on the border (half outside the clip: `.sb-clip` is
`overflow: clip` with `overflow-clip-margin`, not `hidden`).

## The storyboard's files (Dec 2026)

*Since scenes have comps of their own the file holds a part per comp (see "One timeline per scene" above); the rest still holds.*

`server/storyboardFiles.ts` (same idea as `boardFiles.ts`): the editor still has one storyboard comp in the Project; `projectApi`
cuts the comp's layers out when it writes `phantasma.json` (`writeProject` → `cut` + `flush`) and joins them back in `GET /api/project`.
One file per chapter folder, `script/fountain/<folder>/storyboard.json` = `{ comp: <comp id>, layers: [...] }`. The folder of a clip
comes from the index's `files` (node id → `folder/stem`); a picture goes where the clip it is anchored to goes, else to the chapter
whose clips start last before it (the first chapter when it is before all). Not cut: layers that are neither script clips nor
pictures, clips of a node with no chapter folder, any comp but the first storyboard, and everything when the index is missing: they
stay in `phantasma.json` (and every old storyboard file is removed then, so none disagrees). Files are found by scanning the folders,
so a renamed chapter folder loses nothing: its file is read where it is and written in the new folder by the next save, the old one
removed. An inline layer wins over the same id in a file when joining. (Before this, a project save also failed whenever
`_phantasma/backups/` held more than 40 entries including the `boards/` folder: the pruning tried to unlink the folder.)

## Which paragraph a time belongs to (Dec 2026)

The times are in the storyboard comp only (a clip follows its paragraph by the node id and the paragraph's place in the node); nothing
about them is written in the fountain text. After an edit `syncLayout` has to tell which new paragraph each timed clip now belongs to,
by matching the old text with the new (`matchItems`). It used to know only the *timed* paragraphs, so every untimed paragraph looked
new, and a timed paragraph that was rewritten (or deleted) was paired with the first untimed paragraph near it: its time jumped there.
`SyncOpts.prev` is the script as it was at the last sync (`sbSync.syncNow` keeps it): with it the old side of the match holds every
paragraph, timed or not, so a rewrite keeps its time and a delete drops only its own. The clips must agree with the old text (same
index, kind and words) or only the timed paragraphs are matched, as before.

## Untimed paragraphs, labels and the Time column (Dec 2026)

`ItemKind` is `dialogue | lyric | action | label`; `isOverlay(kind)` (action, label) marks what lies *over* the dialogue.

- **Action paragraphs have no time** until one is typed. `seed` leaves them out of the layout (a scene lasts as long as its
  spoken lines, 3 s when empty); `extract` still lists them (with their lines) so the Time column can show a dimmed `-`. A
  click on it runs `setTimeAt`, which makes the clip (`estimated: false`, `dur = readingSeconds`, start clamped into its
  scene, the scene grows if needed). `syncLayout` skips an inserted `action` item (no clip) and keeps a timed one through
  edits; `readLayout` / `layoutFromComp` ignore an `action` clip with `params.estimated === true` (what the earlier versions
  made for every paragraph: dropped on the next sync).
- **Labels** are `centered` lines of the script (`> text <`, Fountain 1.1 centered text; `extract` makes a `label` item of
  each). `seed` lays them over the line before them (they take no time, the scene grows if one sticks out); a label typed in the
  text is inserted by `syncLayout` as an overlay after the line before it (2 s, `ripple` off). `retime` never applies (a label
  keeps its duration when its words change). Overlays never push or close up their neighbours: `resizeItem`, `removeItem`,
  `insertItem`, and `moveItems` / `trimItem` (which turn the ripple off for them).
- **Actions are sequential** (`settleActions`, run by `ops.put`, `syncLayout`, `newStoryboard`): overlays of a scene are sorted by
  start, each pushed to the end of the one ahead; the scene grows if the last sticks out. Dialogue is never touched by them.
- **Chapters have no clip** (`writeLayout` skips `scene.kind === 'chapter'`; `syncLayout` zeroes a chapter's duration when nothing is
  written under it). A chapter's duration in the Time column is its span (`chapterSpans`); `setDurationAt` edits it through its
  last scene; a scene's through `setSceneEnd`. The Time column shows and edits **durations only**, for every kind of mark (`time.ts` draws one `b`; `ScriptScreen.applyTime` calls `setDurationAt` for a scene / chapter and `setItemDuration` for a line or paragraph: `setItemTime {dur}`, and for an untimed paragraph a new block of that length after the blocks before it). `setDurationAt` says so when a scene cannot get shorter than its content.
- **Ripple sweep** (`sweep`, `sweepLimit` in storyboardOps; Shift + pointer down on an empty spot of `.sb-grid`, capture phase, no Alt / ⌘ / Ctrl; on a clip or handle Shift is the selection and Alt the ripple toggle): the scene with
  `start < t0 <= end` grows by `d`; every script clip and picture starting at or after `t0` and the later scenes shift by `d`.
  `d >= sweepLimit`: the scene keeps `MIN_BLOCK` and what stays in it, and per column (track; pictures together) the first moved clip
  may not cross the end of what stays. Works on the layers directly (no `writeLayout`), so it is exact and one commit.
- **Matching in the sync** is in script order (`before` is sorted by `Item.index`), since a timed paragraph or label can sit
  anywhere in time. A new line is anchored to the previous *non-overlay* item.
- **Selecting and scaling groups** (`Storyboard.tsx`): `marquee` draws a fixed-position rectangle over one column and selects the `.sb-clip[data-id]` it touches (DOM rects: the Words column's clips carry the dialogue clip's id), started by a press on the bare column (`colDown`) or a Shift-press on a clip. `grp` is the selection when it is two or more script clips of one track or pictures only; its frame has two handles that start a `group` drag, which calls `scaleItems` (`storyboardOps.ts`: starts and lengths scaled about the other end, each clip placed inside its own scene, scene by scene because a grown scene moves the ones after it; ripple pushes the lines after) or `scalePictures`. On a picture track ⌘ / Ctrl-drag draws a new text (label) instead.
- **Creating a label** (a picture track: + → Text, or ⌘-drag a range; `addLabel(…, track)` puts its clip on that track): `addLabel` finds the scene that holds the start time and
  the last line starting at or before it, renumbers what follows (`renumber`), adds the clip and returns a `{ do: 'label' }`
  `TextAction`; `textEdits` puts `\n\n> text <` after that line (after the whole speech, when the line is one of several of a
  cue). `{ do: 'retext' }` rewrites a label's line; an empty text deletes the label (`deleteItems`).
- **The Time column reads the comp** once there is one: `layoutFromComp(comp, nodes)` lays the comp's clips over the script's
  scenes (a chapter's start is the end of what came before), `marks()` makes the marks (with `node`, `index`, `set`). Until then,
  `estimateOf` (= `estimate`). The estimate refreshes 250 ms after typing, the comp's times after each sync (`onSync`) and whenever the comp changes. `applyTime` (stage) makes the
  storyboard on the first click (`ensureStoryboard`), runs `setTimeAt` and commits one step "Storyboard · time".

## Rules

- CSS scoped under `.scriptscreen`, `sc-` prefix. No file names that differ only in case (`notes.ts` / `NotesPane.tsx`).
- Never touch `store` at module top level (`notes.ts` uses it from handlers and effects only).
- Leaving the stage hands the text to `doc` and saves at once; a rebuilt editor (a version loaded) must not push its old text.

## Status

Built: files, node ids, registry, colours, renames, versions, import / export, disk conflicts, notes board, links, wires, follow.

Storyboard: the comp, generators, sync, the vertical timeline, the pictures and the preview dock are built (SB1–SB4; the mp4 comes from Render like any comp). Not yet: registry side / pace and
SRT (SB5), agent tools, versions that carry the comp.

Not built (see `.ideas/scripts2.md` §10): script references on Plan boards and *Send to Plan*, binding a section to the song and
`/lyrics`, agent / MCP tools and the chat (`scriptTools.ts`), the ⌘K palette, the history panel's external log, undo of a
collapsed link, a clipboard format that carries ids.

Known: a link whose words were deleted stays an orphan even if the deletion is undone (re-attach it); the Plan stage's
current board is shared while the notes pane is open.

## Texts on picture tracks (Dec 2026)

A label (`> SIX DAYS LATER <`, `isLabel` in `core/storyboardTracks.ts`) is still the script's (its words are the line's, its time
the storyboard's, the layout and every operation of `storyboardOps.ts` treat it as before: inside the paragraph its start is in,
else its scene; labels never overlap each other, since they are all drawn at the top of the frame), but its clip lies on a
**picture track**, so the tracks' order is its drawing order and Edit shows it as a clip of that track.
- **Which track:** `writeLayout` keeps the picture track a label is on; one with none (new, typed in the script, or still on the
  Action track) goes on `labelTrackOf(comp)`: the picture track most labels are on, else `TEXT_TRACK` (`sb_text`, "Text"), added on
  top of the picture tracks when first needed. `addLabel(…, track)` moves the new clip onto the track asked for (and drops a Text
  track it made for it, left empty).
- **At open:** `sceneStoryboards` (editor/main.tsx) runs `labelsOnTracks` on the combined comp, so storyboards from before move their
  labels from the Action track to Text (written with the next save).
- **Pictures** keep off a track that holds labels unless put there (`freeTrack` / `trackFor`: a new track goes under such tracks).
  `setPicturesTrack` / `picturesToNewTrack` move labels as well as pictures; deleting a track deletes its labels' lines
  (`deleteItems`, ripple off) with them.
- **UI** (`Storyboard.tsx`): the + of a picture track offers Generate, Text, Composition…, 3D Scene…; ⌘-drag on a track draws a
  text's range; the Action column makes no labels (no +, no double-click, no "Add a label here"); a label on a track too narrow
  for words is its icon on `layerColor`; dragging one sideways changes its track (`shiftTracks`), in time it moves with `moveItems`.
- **Two fixes found on the way:** `fitOwnLength` takes edges shifted by about the same amount (a rounding, < 2 ms apart) for a move,
  not a crop (a 3D picture at a scene's start was moved 9 ms earlier, into the previous scene, by the first sync after opening);
  `sbSync.commitSb` makes no undo step for a change the store's rules (frame grid, `syncMaster`) would undo, so a settle after an
  edit no longer leaves an empty step that the first ⌘Z undid.
