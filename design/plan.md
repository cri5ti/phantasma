# Plan stage

The place to shape ideas before (and while) they become shots: free-form **boards** of cards, images pasted straight
into text, tags written inline, references and prompts prepared per shot, and a **timeline** that blocks the song out
into sections to plan around. It grew out of an older idea board; the lyrics drawer shows the default board.

Code: `src/editor/plan/*` (UI), `src/core/plan.ts` (pure), `server/planApi.ts` (images). Mode `plan` in the top bar.

## Data

- `Project.plan.main.board` — the **default board** ("Ideas", id `main`); the lyrics stage (attached cards, version
  marks, chat context) uses it. Projects made before the old storyboard was removed are carried over on open
  (`core/legacy.ts`): its board becomes `plan.main`, the director brief and look become two note cards, stock cards
  become notes, its lyrics text becomes the lyric sheet if the project had none; the AI shot list is dropped. The first
  save keeps the old file whole as `_backup/project/mv.project.before-storyboard-removal.json`.
- `Project.plan.boards[]` — every other board `{ id, name, board: BoardItem[] }` (the array is called `board` so one
  editor, `editBoard(id, fn)`, serves both kinds). `plan.mainName` renames the default board, `plan.order` sets the order.
- **On disk** every board, page and sub-page is a folder: `boards/<name>/board.json` with the board's pictures, clips and sounds beside
  it, a page in a folder inside the board that holds it (`boards/ideas/shot-list/board.json`, `boards/ideas/shot-list/closeup.png`), and
  `boards/_shared/` for what several boards show. `board.json` is `{ id, name, board, nested?, global?, local?, layout? }` (`server/boardFiles.ts`). The
  editor's `Project` is unchanged: the server cuts the boards out of `phantasma.json` when it is written (that keeps `plan.boards:
  [{ id }]` for the order, `plan.main: {}`, `order`, `flow`, the timeline) and puts them back when it is read.
  - **Pictures** land in `ideas/` first (the inbox: uploads, generation results, chat attachments — the path goes on a card). The next write
    **files** every picture a board shows: into that board's folder when one board shows it, into `boards/_shared/` when cards on several
    boards do (a copy of a card). A picture that something outside the boards names (a clip, the lyrics) stays where it is; one no card shows
    stays in `ideas/`. A *reference* card (`kind: 'ref'`) points at its source card, so it needs no copy.
  - **Renames follow**: a renamed board, or a page whose card was renamed or moved, has its folder renamed, pictures with it; every path that
    moved is rewritten in the cards (and the editor, and its undo steps, follow: the save's answer lists `remap`). The moves are remembered in
    `_phantasma/board-moves.json`, so an old path still finds its file (`/<old path>` is served from where the file is now; the generator
    and footage endpoints resolve it too): a plan version saved before, the AI chat thread.
  - A board that is gone moves its `board.json` to `_backup/boards/deleted/` (its pictures stay in its folder); a file about to change is
    copied to `_backup/boards/` (one per file per minute, 300 kept). A `board.json` nobody lists is a board all the same (added by hand,
    restored from `_backup/boards/deleted/`). A project that still holds its boards inline, or the flat `boards/<name>.json` of an earlier version, is cut
    into folders when it is first opened (the old file is kept as `_backup/project/mv.project.before-board-files.json`).
- **Nested pages**: a card with `page: <board id>` opens that board (its `PlanBoard.nested` is true). The card stays where
  it is on its board, with a counter of the cards on the page; opened, it is the page's heading and the page's own cards
  go below it. Which board a page sits on comes from the card that owns it (`pageOwners`, `pageChain`), so the sidebar
  tree (`boardsOf`: depth + parent) needs no separate list. A page is named after its card (`pageLabel`: the title,
  else the words without #tags); renaming a page sets the card's title. `prunePlan` runs after every plan edit: nested
  pages that nothing reaches from a top-level board are dropped (deleting a card or a page takes its pages along;
  Ctrl+Z restores them). Copies (paste, duplicate card, Alt-copy) are plain cards; moving a card keeps its page; a page
  can't move into itself; duplicating a board copies its pages (`copyCards`). Make / remove a page: `makePages`,
  `unmakePage` (removing moves the page's cards onto the card's board, beside it).
- `BoardItem.title` is optional and shown on the card (bold, above the text); a title is the card's label wherever one
  is needed (page names, links, the AI panel). Editing a card edits its title too; a picture card only its title (its
  text is just the file reference). A new card left with nothing in it is discarded.
- **@names** (`core/planNames.ts`, `namesOf`): a card titled `@something` can be referred to from any card's text as
  `@something`. The same name may be used in several places: it is looked for **from where it is written, bottom up** —
  the card's own frame (its cards, then those of frames inside it), each frame around that one, the whole page, then the
  same on the page above, starting at the frames around the card that opens the page, and so on up; last, the boards and
  pages elsewhere that have **global references** on (`PlanBoard.global`, `plan.mainGlobal`; off by default; set in the
  side panel, the board's right-click menu or the inspector; not inherited by the pages under them). The names of a **local only** board (`PlanBoard.local`, `plan.mainLocal`; never with
  global: `setReach`) are seen on that board alone, not from its pages, nor through a reference card elsewhere. A name that is only
  elsewhere is not seen: it is red like any unknown name, and says where it is. A **reference card** counts as its card
  put where the reference is (`Handle.via`): the name is found from there, its words and files are the card's, a click
  goes to the card, and a card plus references to it in one step is one card, not a clash. The first step with a match decides;
  **two or more cards in that step are ambiguous**: highlighted (hover: where they are), left as written in prompts and reported with the
  references that point nowhere. A prompt box reads from the frame of the selection (`promptPlace`). A used card's names
  read from its own scope unless it was pulled into generation from a frame, timeline block, or page inside that scope.
  In that case they read from the inner scope. Typing `@` lists the current page's names first, then the others that can be seen,
  with their page.
  In the card's text a name is highlighted with a tiny picture of the named card (click: full size).
- **Reference list**: a card whose words name other cards lists them once each at its top (picture, name, page when it
  is on another one, a warning when ambiguous). Click one to go to the card (an ambiguous one: each in turn).
  `@words` that stand for nothing follow, once each, in red (`unresolvedRefs`). Clicking one (`RenameRef.tsx`) offers the
  names that can be seen from the card, or a typed new one (**Rename**), to write in place of every occurrence on that
  card (other cards are not touched). One undo step; code and pictures are left alone.
- **Bad references** (`core/boardCheck.ts`, `checkBoards`): per board, the cards whose references stand for nothing — exactly what
  the cards show in red: unseen or ambiguous `@names`, `[[titles]]` not on the board, a reference or block whose target is gone;
  and names or titles of a rejected card (keys `rejected:…`), unless the card is a result or rejected itself.
  Shown as a row badge in the side panel (`Side.tsx`) and a list on the toolbar (`BadRefs.tsx`), and to agents by
  `plan_validate_board` and a line of `plan_get_board`. A dismissal is kept on the card (`BoardItem.refsOk`: the keys of what was
  bad then), so a new bad reference warns again. Worked out once per `Names` (`plan/check.ts`), so moving cards costs nothing.
- **Spring-loaded drag** (`carry.ts`): cards held for a second over a page card, or over a board in the side panel,
  open it with the cards still in hand; drop them on the canvas or a board, Esc / elsewhere leaves them where they were.
  `moveCards` keeps ids, slots and pages, and references follow.
- `BoardItem` (`core/types.ts`) gained kinds `image | character | location | shot` and fields `w` (card width),
  `image` (path inside `ideas/`), `camera`, `prompt` (shot prompt override) and `slot { start, dur, lane }` (on a
  section card: where it starts on the song clock; `dur` follows from the next section).
- Images live raw in `<project>/ideas/<name>-<sha1/8>.<ext>` — user content, outside `_phantasma/`, commit-worthy.
  `PUT /api/plan/image?name=…&type=…` (raw body) stores one (same bytes → same file); `GET /api/plan/images` lists them.
  No thumbnails are generated: the editor serves the originals (local), `loading="lazy"`.
- Text markup, parsed by `segments()`: `![alt](ideas/x.png)` inline image · `#tag` · `[[Card title]]` mention/link.
  `cardTags(b)` = explicit `tags` ∪ inline `#tags` (hex colours like `#ff8a4d` are not tags); all filtering uses it.

## Editing

- The toolbar (Add, Generate, filter, snap, zoom, **Tidy ▾**, panel toggles) sits in the stage's top row; there is no
  page header and no selection bar, so selecting never moves the canvas. Everything about the selection is in the
  **right-click menu** (`Menu.tsx`): edit, group / ungroup, group layout, combine, link / unlink, add `#tag`, send to
  board (copy / move), AI (presets + *Prompt…*), pin, attach, duplicate, zoom to, delete.
- Canvas (`Canvas.tsx`): pan/zoom, box-select, drag (grid snap, Alt = free), resize from any edge or corner, links
  (select → Link, or `[[title]]`), Tidy / arrange, **Generate…** (text, images and video through a choice of
  gateways, onto waiting cards: [generate.md](generate.md)) + AI on the selection (presets incl. shot list,
  video prompts, character sheets, locations). Keys: Del, arrows, Ctrl+A, **Ctrl+C/X/V/D**, **Ctrl+G / Ctrl+Shift+G**,
  Enter/F2, Esc, **+ / −** (bigger / smaller content of the selected cards; nothing selected: zoom the board).
- **Size**: a card's width is `w`. A card that shows text can also have a height set by hand (`h`; absent = automatic,
  as tall as the content): the text ends in `…` on the last whole line that fits. A resize that asks for as much height
  as the content needs, or more, snaps back to automatic; *Auto height* in the right-click menu toggles it. A corner
  dragged sideways leaves the height alone. Picture cards keep their shape: dragging top or bottom scales the width.
  Resizing one of several selected cards scales the others and the spacing between them.
- **Status** (`BoardItem.status`: `todo` / `done`, unset: none; `Status.tsx`, `statusOf` / `nextStatus` in core/plan.ts): a mark on
  a card, frame or group, separate from the verdict. Ctrl/⌘+T cycles the selected items themselves (`markable`), not what a
  frame holds; a reference shown as its card marks the source. A done one fades (`.st-done`), once: not again inside a done frame.
  Agents read it and set it (`plan_update_cards`: `status`). The Status menu also has the verdict (`BoardItem.verdict`,
  design/generate.md), which frames and groups can have too: a separate field, so an item can have both; *None* clears both
  (`clearMarks`). A rejected frame fades like a done one, and what is in it is not counted as waiting for a verdict (`inRejected`).
- **Text size** (`textSize`, px): + / −, or the slider in the right-click menu. On a picture-only card + / − scales
  the card. A reference has its own height and text size.
- **There are no card kinds in the Plan stage: just cards and tags** (a card is a note under the hood; `media` / `group` are carriers, not kinds). Anything can be linked; a card's prompt is its text + camera + the cards it links to.
- Double-click the canvas for a card there. A card holding only pictures is just the picture. Right-click a picture: make main, move left / right, delete.
- The full-screen viewer (`Lightbox.tsx`) steps through `picsBeside` (core/plan.ts). Its shot by shot view draws the cells of a grid from
  the loaded picture on a canvas; no file is made. The grid is `findGrid`'s (`shotsOf`, imageOps.ts: gutters, else hairlines at full
  size); when none is found, or with Shift+G, the person types rows × columns, kept per picture until the page is reloaded.
  Judging there writes `BoardItem.shots` (`ShotMark`: the box as fractions of the picture, verdict, note; core/shots.ts, `setShot` in
  gen/verdict.ts). A mark is found by its box, not its
  number. Judging a shot of another rows × columns drops the marks of the earlier count (it was counted wrong).
- **Cut cards** (`putPictures`) keep `derived` (card, picture, box, job). `passOn` (core/shots.ts) hands them the shot's verdict, else the
  picture's, and marks it `verdictFrom: 'source'`; a verdict the person gives the cut card itself has no `verdictFrom` and stays. Every place that
  sets a verdict must call it. `derived.job` makes a crop count as generated (`generatedFiles`).
- **Pictures in text** are found by `picLinks` (core/cardMarkdown.ts), never by a pattern of one's own: media folders have spaces and brackets.
- **Markdown** in card text (`core/cardMarkdown.ts`, deliberately small): `**bold**`, `- ` / `1. ` lists (indent to
  nest), `` `code` `` and ``` fenced blocks, which have a copy button. Code is literal: no tags, images or mentions
  inside it. Names and prompts get the words without the marks. While editing, Enter inside an open fence is a new line.
- **Cards** show only the title (if set), the text and the images. `#tags` in the text are parsed and drawn as tags
  (`#word`, `#composed-word`; there is no tag box). A card's images are the ones in its text (plus an image card's own):
  the first is shown big, the rest as thumbnails to switch between. Clicking the picture zooms it only when the card
  was already selected. With one card selected, pasting (or dropping) images adds them to that card.
- **Copying a picture card** (one card that is only pictures, #tags aside, or image footage) puts the image it shows on
  the system clipboard as a full-size PNG (a PNG file goes as it is, other formats are converted without resampling), so
  other apps paste the picture; the card travels in the HTML flavour, so pasting on a board still gives the card. Picture
  menu → *Copy image* copies any one picture alone.
- **Pasting cards** asks (a small popup at the pointer; Enter / C, R, L): **copy** (independent cards), **reference**
  (`kind: 'ref'`, `ref: {board, id}`: a numbered dot — its place among the references to that card — which can be
  shown as the whole card, outlined; edits made through it are written to the source, so every reference updates;
  right-click → Show as; double-click goes to the source) or **link** (only when cards are selected: they get links
  to the copied cards, which must be on this board).
- **Links** are lines while both cards are on screen. When one end is out of view the line folds (animated, CSS `d`
  transition) into a dot beside the card that is still visible, on the side facing the other card; click it to go there.
- **Auto layout** (`core/plan.ts`: `flowsOf`, `flowKids`, `insertCards`; rendered as CSS flex): a board and its frames
  lay out what is directly in them — `h` a row, `v` a column, `wrap` rows wrapping in the width (the board's: `WRAP_W`),
  with a padding (`FLOW_PAD`) round and a gap (`FLOW_GAP`; the board's own: twice that) between. The board's layout is
  `PlanBoard.layout` / `plan.mainLayout` (unset: `h`); a frame's is its `layout` (unset: `across` the one it sits in —
  `v` on a row, `wrap` in a column). `free` lays nothing out: x / y place everything, as before auto layout. A column's cards
  are as wide as it; in a row everything keeps its own height. A `wrap` frame with no `w` is as wide as its rows, up to `WRAP_W`. A column with no `w` is as wide as its widest card (`--cw`, `min-width`;
  cards in it have `contain: inline-size` so their text does not widen it); with `w` its cards follow that width. A frame
  in a flow is always as tall as what it holds (only its sides resize it; resizing a card across a column frame resizes
  the frame). **Order is the data**: a frame's `members`, the board's own top-level cards in the order of its list; x / y
  of what is laid out are ignored (and stale). `abs: true` takes a card out of the layout (absolutely positioned, on top,
  in a `.bf-pane` offset by the frame's own x / y, like a free frame's content). Drawn positions come from measuring the
  DOM (`rects`); `frames.ts: frameSeen` keeps where each frame was drawn, so `scrollIn` turns a drawn point into the x / y
  of something in a frame wherever the layout put that frame. Dragging: the cards in hand are `loose` (out of every layout,
  drawn at x / y on the board); `slotAt` finds the place in the container under the pointer (a line shows it), the drop
  `insertCards` there; Ctrl/⌘ while letting go = absolute. New cards (`put`, `flowPlace`) go in at the point they are made
  and take the width most cards there have (`siblingW`). Shift+arrows move along the order; Tidy reorders. Old projects
  are put in auto layout once on load (`flowBoards`, marked `plan.flow`): each frame's layout from how its cards were spread
  (side by side → `h`, stacked → `v`, both → `wrap`), everything ordered as it was seen.
- **Folding** (`core/boardFold.ts` says what is hidden, pure; `plan/folds.ts` keeps what is open). It is how the person looks at a board: not in the
  project, not in the history. `isFinished`: marked done, or a frame with an approved clip of its own and nothing waiting, unjudged, to do,
  or rejected with no other take. Finished frames fold when the board opens, never while it is looked at (`folds.auto`). What the person
  folded by hand and *all open* are in localStorage, what they opened lasts until the page is loaded again. `foldBoard` gives `shut` (frame →
  its face and a tally), `tucked` (container → replaced takes), `short` (prompts, long texts) and `hidden`. Everything that walks the cards on
  screen must skip `isHidden` (box select, select all, arrow keys), and whatever goes to a card calls `openTo` first. Opening and folding
  keep the clicked frame where it is on screen (`keepStill`).
- **What is new** (`core/boardNews.ts`, pure: `newsAfter`; `plan/news.ts` keeps it; `NewsView.tsx` draws it): fed by the same look at the store as the
  change log (`changeLog.ts`), saved through `/api/plan/news` in `_phantasma/news.json` (board → card → `CardNews`), not in the project, so that
  looking is not an edit. `was` holds the words as the person last saw them; back to those words, the mark goes. A mark goes when its card was
  selected and is left (`look`, `leave`), not at the click, so that the text does not change under the pointer. Changed words: `core/textDiff.ts`;
  over `REWRITE` different, the two texts are shown instead. Without the server part, marks last until the page is loaded again.
- **Outline** (`core/boardOutline.ts`; `Outline.tsx` over the canvas): one tree for the person and for agents (`plan_get_outline`). `arrangeBoard` takes
  such a tree back (`plan_arrange`): cards and frames by id, frames also by label, new ones made, emptied ones removed, what is not named
  left in place after the rest. Agents do not give widths; the layout is the editor's.
- **Groups** (`kind: 'group'`, `members`, `layout: v | h | wrap`, `title` = label, `w` = width for wrap): a dashed
  border around cards, which it lays out itself (CSS flex) — vertical and horizontal size to their cards, wrap uses its
  resizable width. Drag a card out to free it, drop cards on a group to join it (position follows the pointer); a
  group moves with its cards, copies with them, and deleting only the group frees its cards.
- **Frames** (`kind: 'frame'`, `members`, `w`, `h`, `layout`, `title` = optional label; `Frame.tsx`, `frames.ts`): a dotted
  rectangle around cards, groups and other frames, laying them out (see Auto layout). What follows is a **free** frame:
  members keep their own `x` / `y` in board units. Draw one with the toolbar's frame button (drag; a click gives the usual size; what lies wholly inside
  joins), right-click a selection → *Frame selection*, or press Ctrl/⌘+F: a frame around the selection, with nothing
  selected a new one under the pointer (else mid-view). A frame is **selected by a click on its edge** or label (a
  drawn or framed one is selected already). While selected, dragging its label or the empty space inside it **moves**
  it with everything in it (Shift / Ctrl + drag inside box-selects) and its edges **resize** it: only the bounds move
  (loose cards it comes to cover entirely join). While not selected, the space inside it is like the board's own: a drag
  box-selects, a click deselects, right-click gives the board's menu (*New card here* puts the card in the frame). Content that reaches outside is clipped and reached with the frame's scrollbars or
  the wheel; the scroll is a view setting, not saved (a card is drawn at `x`, `y` less the scroll of the frames around
  it). Drop cards on a frame to put them in, drag them off to take them out; new and pasted cards join the
  frame they appear in, generated cards the frame of what they are made from, and results join the frame of what they were made from. Deleting or ungrouping a frame leaves
  its content where it is seen; *Delete with what is in it* takes it along (so does cutting). Enter / F2 or
  double-click on the label renames it. A link to a card scrolled out of sight folds into a dot.
- **Paste**: image on the clipboard → image card at the pointer; image inside a card's text editor → uploaded and
  inserted as `![](ideas/…)` at the caret; plain text → note; cards copied from any board (or project) → pasted with
  links among them kept. Dropping image files does the same. Cards travel between boards by copy/paste, by dragging a
  card onto a board in the side panel (Alt = copy), or *Send to board* in the right-click menu.
- Side panel (`Side.tsx`): the tree of boards with their frames and pages (`planTree`; an icon tells them apart, a
  globe marks global references, a lock local only ones),
  rows with something under them expand / collapse (remembered in the browser; opening a board unfolds the way to it).
  Click a board or page to open it, a frame to show it. **Drag a row to reorder** it among the rows with the same
  parent (top-level boards: `plan.order`; frames and pages: the order of their cards on the board). Double-click renames
  (a frame: its label); global references (boards and pages), duplicate and delete in the row's right-click menu (no hover buttons: the row never shifts under the pointer; all undoable; deleting a frame keeps its content). Cards dropped
  on a row move there, on a frame row into the frame (Alt = copy). Below: the tag filter (all / any).
- Inspector (`Inspector.tsx`): the selected card in full. For **shots**: camera, timing, and the **prompt** composed by
  `composePrompt()` from the shot text + camera + the Character / Location / Style (…) cards it links to, with the
  reference images gathered from the shot and those cards. Editing the prompt keeps your wording (`prompt`);
  *recompose* drops it.
- Timeline (`Timeline.tsx`): the song blocked out into **sections** that tile it with no gaps (first at 0, last to the
  song's end). Sections are cards in `plan.timeline.board`, addressed as the pseudo-board `TIMELINE` (`boardCards`,
  `refTarget` and `editBoard` know it; it is not a board you can open). `slot.start` is the truth; `tileSections` keeps
  order, the first start at 0 and every `dur` in step after each edit (`editSections` in `actions.ts`). Split
  (double-click / S), boundary drag (snaps to the grid and to cues; Alt = free), name (Enter), merge (Delete; the time
  goes to the section before). Cues are `project.cues`, shared with the Edit timeline. Sections dragged onto a board
  (`SECTIONS_MIME`) become `ref` cards shown as cards (`sectionRefs`, stacked vertically); the card shows the section's
  in / out / length, read-only (`CardView` `span`). The selection is the timeline's own (`secSel`), and `pl.goTo`
  shows a section reference's section there. The Edit timeline draws the sections as its **P** layer (`PlanLane`).
  The old per-card blocking (lanes of cards with `slot`s on each board) is gone; old `slot`s on board cards are ignored.

- AI that acts (`tools.ts`, `server/agent.ts`): with **act** on (and no skill running), the Ideas chat sends the Plan's
  tool definitions and a text snapshot of the screen (`planContext`: song grid, analysis sections, timed lyrics,
  sections, cues, boards) with each message. `server/agent.ts` runs a generic tool loop (Claude adaptive thinking, or the
  OpenAI Responses API); each tool call goes to the page on the turn's NDJSON stream (`tool_call`), runs there
  (`runAgentTool`, `editor/agentTools.ts`) as one labelled store edit ("AI · …"), and the result comes back via
  `POST /api/plan/ai/tool`. The thread stays client-held text; earlier actions are summarised into it as
  `[actions taken: …]`. Other screens can offer their own tools the same way. A tool result can carry pictures
  (`images`: project paths) — the server attaches them to the tool result (Claude image blocks / OpenAI input_image),
  which is how `plan_view_images`, `plan_split_image` and `plan_crop_image` let the model see what it cuts. The cutting is in the
  page (`imageOps.ts`, at up to 1600 px: a gutter line is ≥90% the gutters' colour; rows are found first, then columns
  only within them so a header band does not break the vertical gutters; forced rows × cols snap each cut to the
  nearest gutter; border trim; canvas crops saved to `ideas/`). In act mode the selected cards' pictures are attached
  to the message ("this"), and `plan_update_cards` keeps a card's pictures when it replaces its text.
  Files attached to a message (`Msg.files`: pictures as ideas/ paths, text files inline) are part of the thread:
  text files go into the model's copy of the message as `<file name=…>` blocks; pictures go as images (this message's
  and the latest earlier ones, up to 6). Chips and the text reader are `editor/ChatFiles.tsx`, kept generic for the
  other chats.

- **Log of changed cards** (`changeLog.ts`, core/cardChanges.ts, `/api/plan/changes` in server/planApi.ts): the page compares the plan before and
  after edits once they pause (2.5 s, at most 20 s) and appends one line per changed card to `_phantasma/card-log.jsonl` (cut in half above
  4 MB). `changedBy` in store.ts says who: `person`, `agent` or `app` (a result, autosave moving files). A tool that waits for the person must wait
  inside `ctx.idle()`, or their edits are logged as the agent's. `plan_get_changes` reads it.

History: edits are filed under the `plan` scope (labels from `cardsVerb` / `sectionsVerb` in `history/scopes.ts`).

## Open / next

- Image library panel (`GET /api/plan/images`: unused images, reuse), image URL import (needs an explicit fetch).
- Send sections to the *edit* timeline directly (gen layers); a prompt pack per section from what is planned around it.
- Per-model prompt templates (Veo / Runway / Kling / Sora length and syntax), negative prompts, seed/reference slots.
- Consistency checker: shots that mention a character by name without linking its card.
