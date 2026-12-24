# Script stage

The Script stage writes the story (treatment, screenplay, scene list) as Fountain 1.1 text in one CodeMirror 6 document.
Idea and decisions: `.ideas/scripts2.md`. User guide: `docs/script.md`.

## Code

| File | Role |
|---|---|
| `src/core/fountain.ts` | pure line classifier (`classify`, `parseHeading`, `detect`, `startsNode`, `hueOf`) |
| `src/core/script.ts` | pure: nodes (`splitNodes`, `assemble`), index / registry / links types, `cleanIndex`, `register`, `usage`, `renameEntity`, `renameEdits`, `entityAt`, quote anchors (`quoteOf`, `findQuote`, `placeLinks`, `storeLinks`) |
| `server/scriptApi.ts` | `/api/script*`: files, revisions, atomic writes, backups |
| `src/editor/script/doc.ts` | client store: load, keep while the stage is closed, debounced save of changed nodes, conflicts, `replace` |
| `src/editor/script/nodes.ts` | CM field: node ids follow the text (split, merge, ghosts, `moveNode`) |
| `src/editor/script/look.ts` | decorations per element, registry colours (`setColors`) |
| `src/editor/script/links.ts` | CM field: where the links' words are (mapped through changes) |
| `src/editor/script/notes.ts` | the notes board: made on first use, note cards |
| `src/editor/script/{ScriptScreen,NotesPane,VersionsPanel,HelpDialog,InlineEdit,slash}.tsx` | the stage UI (`HelpDialog`: syntax, shortcuts and example scenes drawn with `classify` and the stage's own line classes). The bar: one segmented group of view toggles (Outline, Time, Storyboard, Notes, Preview), tiny drop-downs (`Drop`: the eye = look + zoom, the cog = import / export), Versions, help (an icon, last); save state only shows on error |
| `src/editor/script/Outline.tsx` | the collapsible tree: Story (`buildTree`: chapters hold the scenes after them by level), Cast, Locations, Notes; folds in localStorage `mv.script.outline.shut`. **Drag to reorder** (HTML5 drag, a line shows the drop): a chapter takes its scenes along (`flat`), a drop on the top / bottom half of a row means before / after it (after an open chapter = its first scene), nothing that would change nothing or put a node before the preface shows a line; cast / locations / notes reorder inside their own list |
| `src/editor/script/PageView.tsx`, `pages.ts` | the dedicated page of a character, place or note (label, markdown in a live editor, a Plan board of its own made on first use); covers `.sc-work` (the text, storyboard and notes board stay mounted, `display: none`). `pages.ts`: `pageData`, `patchPage`, `ensurePageBoard`, `addPage`, `removePage` |
| `src/editor/script/MdEditor.tsx`, `mdLive.ts` | the markdown editor of the pages: CodeMirror 6 + `@codemirror/lang-markdown` (GFM), a toolbar (headings, bold, italic, strike, code, lists, checklist, quote, link; ⌘B / I / E / K, ⌘⌥1–3, ⌘⇧7 / 8 / 9) and a **live preview**: `mdLive.ts` walks the syntax tree and styles the text where it stands (sized headings, bold / italic / code, quotes with a bar, bullets and numbers as fixed-width widgets with a hanging indent, clickable checkboxes, rules, code blocks, tables, links ⌘-click to open) and hides the marks (`#`, `**`, `` ` ``, `[](…)`) except on the line / inside the element the caret is in. The stored text is plain markdown, nothing is rewritten; uncontrolled (give it a new `key` to open other text) |
| `src/editor/script/versions.ts` | versions via `/api/history/script` |
| `src/core/storyboard.ts` | pure script time: `extract` (scenes, dialogue, action), `seed` (the first layout), `estimate`, `wordDelta` / `retime`, `resizeItem` / `removeItem` / `insertItem` (ripple), `marks`. Pure: no React, DOM or CodeMirror |
| `src/editor/script/time.ts` | the time column (CM gutter field of `Mark`s; `showLayout`, `estimateOf`; `timeColumn(onPick)`: a click on a clock reports the `Mark` and its box, the stage puts a `TimeInput` there and applies it with `setTimeAt`) |
| `src/core/storyboardPics.ts` | pure: the Pictures tracks: `addPictures`, `packPictures` (overlapping pictures go to the next track), `movePictures` / `trimPicture` / `setPictureTime` / `deletePictures`, `anchorAt` / `anchorPictures`, `followAnchors` |
| `src/core/storyboardComp.ts` | pure: the storyboard comp: `newStoryboard` (seed), `readLayout` / `writeLayout` (comp ↔ SB0 `Layout`), `syncStoryboard` (word delta, ripple), `matchItems`, `rowsOf` / `timeAtLine` (text lines ↔ clips) |
| `src/core/storyboardOps.ts` | pure: what the vertical timeline does (`moveItems`, `trimItem`, `setItemTime`, `setSceneEnd` / `setSceneStart`, `deleteItems`, `splitItem`, `parseTime`; `setTimeAt`: a typed time for a Time-column mark; `addLabel`) and the script text those need (`textEdits` of a `TextAction`, incl. `label` / `retext`) |
| `src/core/storyboardWords.ts` | pure: a dialogue clip's word times (`seedWords`, `scaleWords`, `adaptWords` for a text edit, micro editing `moveWord` / `trimWord` / `pauseBefore`, `splitWords`; stored as `params.words` "0.000-0.320 …", seconds from the clip's start) |
| `src/gen/dialogue.ts` | the `dialogue` generator (a spoken line: name, words lit one by one as they are said, colour, side, lane) and the `block` generator (structure, draws nothing); both `hidden` from the Add menus |
| `src/editor/script/sbSync.ts` | keeps the comp in step with the script while the stage is open (`startSync`, `syncNow`, `ensureStoryboard`, the registry's colours) |
| `src/editor/script/Storyboard.tsx` | the vertical timeline beside the text (clips, drag / trim / scene resize, typed times, follow-scroll, context menu) |

## Storage

```
<project>/script/script.json     ScriptIndex { v, order, merged, registry, links, notes?, pages?, version? }   (Entity also holds label?, file?, board?; pages: Page { id pg_…, title, file?, board? })
<project>/script/n/<id>.fountain one file per node (chapter or scene); ids `sc_xxxxxxxx`
<project>/script/characters/<name>.md   the page of a character (markdown); locations/<name>.md for places, pages/<title>.md for notes
<project>/script/.trash/         deleted node and page files
<project>/history/script/<id>.json   versions: { index, nodes } (generic /api/history/script)
<project>/_phantasma/backups/script/ one backup per file per minute, 300 kept
```

User content, outside `_phantasma/`; one current script per project. Only identity and structure are stored: titles, cast per
scene and word counts are parsed from the text, so an edited file can never leave the index stale. The index is validated on
read (`cleanIndex`): anything wrong is dropped, a node file the index does not list is appended to the order, CRLF and BOM
are normalised.

**Page files.** The text of a character's, a place's and a note's page is a markdown file of its own, named after it (`mara.md`,
`thabo-s-home-office.md`; `slugOf`, unique per folder, case-insensitively). The index keeps only which file is whose (`file`, a
stem). `assignFiles` (run by `doc.toData`) gives every note, and every character or place **that has text**, its stem; a stem
typed by hand is kept while it still names the same thing. A rename (the name, a note's title) **moves** the file (`x-from`), a
deleted entity or note sends its file to `.trash/`, a character or place whose text was cleared keeps no empty file. `matchFiles`
runs on load: files by `file`, an entity without one takes the file named after it, a `pages/*.md` nobody claims becomes a
note (titled after its file, so it keeps its name), and what an older `script.json` held as `md` is written to a file first and
only then dropped from the index (`flush` saves files before the index). Versions hold the texts too (`ScriptData.docs`).

API: `GET /api/script` (all, with `docs`), `GET /api/script/revs`, `PUT /api/script` (replace all, with `docs`), `PUT /api/script/index`,
`PUT|DELETE /api/script/n/<id>`, `PUT|DELETE /api/script/md/<characters|locations|pages>/<stem>` (stem URL-encoded; `x-from` = the old stem). Writes carry `x-rev` (the revision the page read); a mismatch is `409`, and the page stops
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

The notes board is an ordinary Plan board `Script · notes` (id in `index.notes`, made again if deleted), embedded with
`PlanCanvas`. While the pane is open the Plan UI's current board is the notes board (restored on leaving). Wires are an SVG
over the body, drawn from `coordsAtPos` of the words to the cards' DOM rects by a frame loop that only updates when a path
changes. **Follow** focuses the first card of the words in view when that set changes (not while the focus is on the board).

## Zoom

`--z` on `.scriptscreen` (0.6–2.6, persisted `mv.script.zoom`) multiplies the type size (`--fs`) and the page width / padding in CSS, so
CodeMirror's own measuring stays right (`requestMeasure` after a change). The slider is logarithmic; a non-passive `wheel`
listener on `.sc-canvas` takes ctrl / ⌘ + wheel (the trackpad pinch arrives so) with the Plan canvas's sensitivity; the line
under the pointer is anchored (`posAtCoords` before, `scrollIntoView` with a `yMargin` after). It is also a View-menu zoom target.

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
`block` clip per action paragraph *that was given a time*, `params.kind: 'action'`; and one per **label**, `params.kind: 'label'`), **Dialogue** (one `dialogue` clip per spoken line or sung `~` line). A `block` draws nothing,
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

**Sync** (`syncStoryboard`, run by `sbSync.startSync` 350 ms after the script changed, on opening the stage and when the
script was replaced): per scene node, `matchItems` pairs the old lines with the new ones (order-preserving, by shared words;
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
the pure ops and commits one step on release; Alt turns snapping off, Shift on a scene's end scales what is inside. Operations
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
A picture is **anchored** (`Layer.anchor` = the *id* of the script clip it covers when put: the line, the action block or
the scene; ids survive renumbering and rewrites, a deleted clip frees the picture) or **free** (Alt on the paste / drop, or
"Make it free"). `writeLayout` runs `followAnchors`: every script clip's start before and after the write is compared, and an
anchored picture moves by the difference, so a drag, a ripple, a resized scene before it or a rewritten line carries its pictures
along, while free pictures stay. Dragging the picture itself changes its place relative to its anchor and it keeps following from
there. Pictures never change the script and are not part of the sync's layout (`readLayout` ignores them); `Layer.card` is
what "show the card" (Plan) and, later, "replace with the generated clip" use.

**Columns and panel (UI pass, Dec 2026).** The bar is icons only (ripple, follow, zoom, open in Edit, hide). Columns after the time
column (48 px: ticks and scene clocks): **Scenes** (30 px, the scene's name vertical), **Dialogue**, **Words** (not a track: every
dialogue clip's `params.words` as blocks, always drawn; moving a line is done in Dialogue), **Pictures**; the Action track has a column (`Action`, 130 px: labels and timed paragraphs). A column narrower than `NARROW` = 40 px gets `.narrow` and its text `writing-mode:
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
  last scene; a scene's through `setSceneEnd`. In the Time column only the `i` (duration) of a scene / chapter is clickable.
- **Ripple sweep** (`sweep`, `sweepLimit` in storyboardOps; Alt + pointer down on `.sb-grid`, capture phase): the scene with
  `start < t0 <= end` grows by `d`; every script clip and picture starting at or after `t0` and the later scenes shift by `d`.
  `d >= sweepLimit`: the scene keeps `MIN_BLOCK` and what stays in it, and per column (track; pictures together) the first moved clip
  may not cross the end of what stays. Works on the layers directly (no `writeLayout`), so it is exact and one commit.
- **Matching in the sync** is in script order (`before` is sorted by `Item.index`), since a timed paragraph or label can sit
  anywhere in time. A new line is anchored to the previous *non-overlay* item.
- **Creating a label** (Action column: double-click, or drag a range): `addLabel` finds the scene that holds the start time and
  the last line starting at or before it, renumbers what follows (`renumber`), adds the clip and returns a `{ do: 'label' }`
  `TextAction`; `textEdits` puts `\n\n> text <` after that line (after the whole speech, when the line is one of several of a
  cue). `{ do: 'retext' }` rewrites a label's line; an empty text deletes the label (`deleteItems`).
- **The Time column reads the comp** once there is one: `layoutFromComp(comp, nodes)` lays the comp's clips over the script's
  scenes (a chapter's start is the end of what came before), `marks()` makes the marks (with `node`, `index`, `set`). Until then,
  `estimateOf` (= `estimate`). It refreshes 250 ms after typing and whenever the comp changes. `applyTime` (stage) makes the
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
