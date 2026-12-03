# Plan stage

The place to shape ideas before (and while) they become shots: free-form **boards** of cards, images pasted straight
into text, tags written inline, references and prompts prepared per shot, and a **blocking timeline** to lay the
cards out against the song. It grew out of the storyboard's idea board and overlaps it on purpose: the storyboard tab
and the lyrics drawer still show the default board; over time the Plan stage replaces them.

Code: `src/editor/plan/*` (UI), `src/core/plan.ts` (pure), `server/planApi.ts` (images). Mode `plan` in the top bar.

## Data

- `Project.storyboard.board` — the **default board** ("Ideas", id `main`). Unchanged, so the lyrics stage (attached
  cards, version marks, chat context) and the storyboard keep working with no migration.
- `Project.plan.boards[]` — every other board `{ id, name, board: BoardItem[] }` (the array is called `board` so one
  editor, `editBoard(id, fn)`, serves both kinds). `plan.mainName` renames the default board, `plan.order` sets the order.
- `BoardItem` (`core/types.ts`) gained kinds `image | character | location | shot` and fields `w` (card width),
  `image` (path inside `ideas/`), `camera`, `prompt` (shot prompt override) and `slot { start, dur, lane }` (the
  card's block on the timeline; seconds on the song clock).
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
- Canvas (`Canvas.tsx`): pan/zoom, box-select, drag (grid snap, Alt = free), resize handle (card width), links
  (select → Link, or `[[title]]`), Tidy / arrange, AI Generate + AI on the selection (presets incl. shot list,
  video prompts, character sheets, locations). Keys: Del, arrows, Ctrl+A, **Ctrl+C/X/V/D**, **Ctrl+G / Ctrl+Shift+G**,
  Enter/F2, Esc.
- **There are no card kinds in the Plan stage: just cards and tags** (a card is a note under the hood; `stock` / `media` / `group` are carriers, not kinds). Anything can be linked, blocked on the timeline or turned into a storyboard shot; a card's prompt is its text + camera + the cards it links to.
- Double-click the canvas for a card there. A card holding only pictures is just the picture. Right-click a picture: make main, move left / right, delete.
- **Cards** show only the title (if set), the text and the images. `#tags` in the text are parsed and drawn as tags
  (`#word`, `#composed-word`; there is no tag box). A card's images are the ones in its text (plus an image card's own):
  the first is shown big, the rest as thumbnails to switch between. Clicking the picture zooms it only when the card
  was already selected. With one card selected, pasting (or dropping) images adds them to that card.
- **Pasting cards** asks (a small popup at the pointer; Enter / C, R, L): **copy** (independent cards), **reference**
  (`kind: 'ref'`, `ref: {board, id}`: a numbered dot — its place among the references to that card — which can be
  shown as the whole card, outlined; edits made through it are written to the source, so every reference updates;
  right-click → Show as; double-click goes to the source) or **link** (only when cards are selected: they get links
  to the copied cards, which must be on this board).
- **Links** are lines while both cards are on screen. When one end is out of view the line folds (animated, CSS `d`
  transition) into a dot beside the card that is still visible, on the side facing the other card; click it to go there.
- **Groups** (`kind: 'group'`, `members`, `layout: v | h | wrap`, `title` = label, `w` = width for wrap): a dashed
  border around cards, which it lays out itself (CSS flex) — vertical and horizontal size to their cards, wrap uses its
  resizable width. Drag a card out to free it, drop cards on a group to join it (position follows the pointer); a
  group moves with its cards, copies with them, and deleting only the group frees its cards.
- **Paste**: image on the clipboard → image card at the pointer; image inside a card's text editor → uploaded and
  inserted as `![](ideas/…)` at the caret; plain text → note; cards copied from any board (or project) → pasted with
  links among them kept. Dropping image files does the same. Cards travel between boards by copy/paste, by dragging a
  card onto a board in the side panel (Alt = copy), or *Send to board* in the right-click menu.
- Side panel (`Side.tsx`): boards (new, rename, reorder, duplicate, delete; all undoable) and the tag filter (all / any).
- Inspector (`Inspector.tsx`): the selected card in full. For **shots**: camera, timing, and the **prompt** composed by
  `composePrompt()` from the shot text + camera + the Character / Location / Style (…) cards it links to, with the
  reference images gathered from the shot and those cards. Editing the prompt keeps your wording (`prompt`);
  *recompose* drops it. *Prompt pack* copies every shot's prompt, timing and references as markdown.
- Blocking timeline (`Timeline.tsx`): select cards on the canvas — a **+** button appears in the timeline bar and
  hovering the lanes shows a snapped ghost of where they would go; click to place (the button appends after the last
  block). Move/resize blocks; snap to bars,
  beats, seconds (Alt = free); sections of the tempo map shown as bands. **→ Storyboard** replaces the storyboard's
  shots in the blocked range with the blocked shot cards (`slotsToShots`; footage is still picked there).

History: edits are filed under the `plan` scope (labels from `cardsVerb` in `history/scopes.ts`).

## Open / next

- Migrate the default board into `plan.boards` and drop the storyboard's tab once the Storyboard stage is retired.
- Image library panel (`GET /api/plan/images`: unused images, reuse), image URL import (needs an explicit fetch).
- Playhead + audio waveform in the blocking timeline; send blocks to the *edit* timeline directly (gen layers).
- Per-model prompt templates (Veo / Runway / Kling / Sora length and syntax), negative prompts, seed/reference slots.
- Consistency checker: shots that mention a character by name without linking its card.
