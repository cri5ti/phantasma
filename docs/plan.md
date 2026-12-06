# Plan

[Documentation](README.md)

Plan is a canvas of cards with a blocking timeline beneath it. Cards hold ideas, references and prompts. The timeline
places cards against the song.

![Plan stage with two frames of cards, a moodboard in the side panel and the blocking timeline below](screenshots/plan.webp)

Related pages: [Generation](generate.md), [Skills](skills.md). Design notes: [design/plan.md](../design/plan.md).

## Toolbar

- **+ Card**, **Images**, the frame button, **Generate…** ([Generation](generate.md)), **Footage…** (adds a footage clip as a
  card), a filter box.
- **snap**, zoom percentage, **fit**, **Tidy ▾** (arrange cards).
- Toggles on the right: boards and tags panel, blocking timeline, AI panel, inspector.

## Cards

A card holds text and, optionally, pictures. Cards have no type. Meaning comes from the content:

- `#tag` in the text tags the card. The tag list in the side panel filters the canvas.
- `[[Card title]]` links to another card of the board. A link is drawn as a line while both cards are on screen. When one
  end is out of view, the line collapses into a dot beside the visible card; clicking the dot scrolls to the other card.
- `@name`, written on a card titled `@name`, refers to that card from other cards' text. Lookup order: the frame that
  contains the text, the frames around it, the page, then the pages above. Cards on other boards and pages are searched
  only when they have [global references](#boards-and-pages) enabled. Two cards with the same name at the same level are
  marked ambiguous.
  - A card lists the cards it refers to at its top. Clicking one scrolls to it.
  - Names that match no card are listed in red. Clicking one offers an existing `@name` to replace it, or a new name
    under **Rename**, applied to every occurrence on that card.
  - Names are shown with a thumbnail of the card they refer to.
- Pictures are added by pasting or dropping onto the canvas or into a card's text. They are stored in `ideas/`. A card with
  only pictures displays as the picture. With one card selected, pasted or dropped pictures are added to that card.
- Markdown: `**bold**`, lists, `` `code` `` and fenced code blocks (with a copy button).

Editing:

- Double-click the canvas or press **+ Card** to create a card. **Enter** or **F2** edits the selected card.
- Drag any edge to resize. **+** and **−** change the text size (nothing selected: zoom).
- Pasting cards asks whether to paste a copy, a reference (a numbered dot that shows and edits the source card) or a link.
- Copying a card that contains only pictures puts the displayed image on the system clipboard as a PNG.

## Frames, groups and pages

- **Frame**: a dotted rectangle around cards. Created with the frame button, **Ctrl/⌘+F** on a selection (nothing
  selected: a new frame under the pointer), or right-click → **Frame selection**. **F2** sets its label. A frame is
  selected by clicking its edge. Dragging a selected frame moves it with its content, and dragging an edge resizes it.
  Frames can contain frames. Content outside the visible area is reached by scrolling inside the frame.
- **Group** (**Ctrl+G**): lays its cards out in a column, a row or a wrapping block. Dragging a card out removes it from the
  group.
- **Page**: right-click → **Make it a page** turns a card into a board of its own. Cards held over a page card while
  dragging open it, so they can be dropped inside. **Esc** returns them to where they were.

## Boards and pages

- The side panel is a tree of boards, frames and pages. Rows are reordered by dragging. Dropping cards on a row moves them
  there (**Alt** copies). Double-click renames.
- A board or page with the globe icon has **global references**: its `@names` are visible from other boards. The setting is
  off by default.
- Below the tree is the tag filter, with an all/any switch.

## Menus

![Card context menu](screenshots/plan-menu.webp)

The right-click menu of a selection contains: Edit, Text size, Auto height, Generate…, Run skill ▸, Pin to AI, Group, Frame
selection, Make it a page, add `#tag`, title, Send to board ▸, AI ▸, Pin for the lyrics AI, Search stock footage,
Duplicate (**Ctrl+D**), Duplicate as reference (**Ctrl+Shift+D**), Zoom to selection and Delete.

![Canvas menu](screenshots/plan-canvasmenu.webp)

The canvas menu (right-click on empty space) contains: New card here, Add images…, Select all, Fit all in view, Global
references and Skills….

## Blocking timeline

The strip at the bottom shows the song with the cards that have been placed on it.

- Select cards on the canvas and press **+**, or double-click a lane. A ghost shows the position before it is placed.
- Blocks are moved by dragging and resized by their edges. They snap to bars, beats or seconds (**Alt** disables snapping).
  **Delete** removes the selected blocks from the timeline.
- Background layers: **Wave** (song waveform), **DAW** (stems), **Lyrics** (blocks). Tempo-map sections are drawn as bands.
- **Prompt pack** copies every placed card, with timing, text and reference pictures, as markdown.

## AI panel

- Chat that receives the board as context. **Ideas** proposes cards. **Images** drives local image generation.
- A model picker selects the provider. A checkbox selects whether the whole board or only the selection is sent.
- Suggestions are applied to the board only when accepted.
- Skills are called with `/name` ([Skills](skills.md)).
