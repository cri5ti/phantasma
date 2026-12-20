# Plan

[Documentation](README.md)

Plan is a canvas of cards with a timeline beneath it. Cards hold ideas, references and prompts. The timeline blocks the
song out into sections, and each section can be put on a board to plan around it.

![Plan stage: a board of character and location reference sheets, the boards list on the left and the song as sections on the timeline below](screenshots/plan.webp)

Related pages: [Generation](generate.md), [Skills](skills.md). Design notes: [design/plan.md](../design/plan.md).

## Toolbar

- **+ Card**, **Images**, the frame button, **Generate…** ([Generation](generate.md)), **Footage…** (adds a footage clip as a
  card), a filter box.
- **snap**, zoom percentage, **fit**, **Tidy ▾** (arrange cards).
- Toggles on the right: boards and tags panel, timeline, AI panel, inspector.

## Cards

**Split into cards** (right-click a picture): a picture made of several (a reference grid, a contact sheet) becomes one
new card per picture in it, laid out like the grid next to its card. **Find the grid** finds it from the gutters between
the pictures (a title band above or below the grid is left out, and each picture's plain border is trimmed). Or type
rows × cols (e.g. `3x4`): each cut goes to the nearest gutter, so rows of different heights still split cleanly.

A card holds text and, optionally, pictures. Cards have no type. Meaning comes from the content:

- `#tag` in the text tags the card. The tag list in the side panel filters the canvas.
- `[[Card title]]` links to another card of the board. A link is drawn as a line while both cards are on screen. When one
  end is out of view, the line collapses into a dot beside the visible card; clicking the dot scrolls to the other card.
- `@name`, written on a card titled `@name`, refers to that card from other cards' text. Lookup starts in the nearest frame
  or timeline block, then searches the surrounding frames, the page, and the pages above. When generation pulls in a
  shared card from a surrounding scope, references in its text use the scope that pulled it in. Cards on other boards and pages are searched
  only when they have [global references](#boards-and-pages) enabled. Two cards with the same name at the same level are
  marked ambiguous.
  - A card lists the cards it refers to at its top. Clicking one scrolls to it.
  - Names that match no card are listed in red. Clicking one offers an existing `@name` to replace it, or a new name
    under **Rename**, applied to every occurrence on that card.
  - Names are shown with a thumbnail of the card they refer to.
- Pictures are added by pasting or dropping onto the canvas or into a card's text. They are stored in `ideas/`. A card with
  only pictures displays as the picture. With one card selected, pasted or dropped pictures are added to that card.
- Copy a block in the DAW with **Ctrl+C** or **Cmd+C**, then paste on the Plan board or into a card. Plan saves a
  playable WAV of the trimmed block with its gain and fades. The card shows the waveform and duration. Name it
  `@voice` (or another name) to use its audio from another card or the Generate prompt.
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
- **Block**: a frame for one section of the plan timeline (see *Put sections on a board* below). Its label shows the
  section's name in its colour, its time in, time out and length, and how many of the pictures and clips in it are on
  the Edit timeline (**🎞 1/3**). The ⌖ button at the end of the label zooms the plan timeline to the section and loops it.
  Click it again to go back. Double-click the label (or **F2**) to rename the section. A block grows to hold the cards
  dropped into it.
  - The pictures and clips of the cards in a block are its candidates for that part of the song. Hover a card and press
    **main**: the picture or clip it shows is accepted into the footage and put on the Edit timeline for the section's
    span, on a track called *Plan*. If the block already put another of its candidates there (a clip still spanning
    exactly the section), that clip takes the new source instead, keeping its edits.
  - After that the Edit timeline decides. A candidate stays marked (**on timeline**, a ring in the section's colour) as
    long as some clip of it overlaps the section, however you trim, move or restyle it there. Anything else from the
    block you put on the timeline over the section is marked too. Press **on timeline** to take its clips in the section
    off again (**Ctrl+Z** undoes).
  - A clip generated in a block that has nothing on the timeline yet goes there by itself. Pictures only go there when
    you press **main**.
  - The inspector of a selected block lists every candidate with its state, and **make main** / **on timeline** for each.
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

## Timeline

The strip at the bottom is the whole song, cut into sections. It starts as one section.

- **Split**: double-click a section, or press **S** (at the pointer, else at the playhead). A dashed line shows where.
- **Move a boundary**: drag it. It snaps to bars, beats or seconds and to cues (**Alt**: free). Double-click a boundary
  to remove it.
- **Name** a section: double-click its label, or select it and press **Enter**.
- **Delete** merges the selected sections into the one before (the first section into the next).
- **Cues**: the project's cues, the same as on the Edit timeline: diamonds in the ruler, or ranges (slim bars with
  angle-bracket tips, labelled underneath from their start up to the next cue, with "…" when cut). Right-click the song to add a cue or a range cue; right-click a section for
  **Cue this section** (a range over it). Click a cue for the cue editor (name, point or range, times, colour, play /
  loop, and ✂ to split the sections at it); drag a diamond, a range's tip (that end) or its middle (the whole range) to move it (**Shift** snaps).
  Overlapping cues get a heavier dark outline; the arrow at the right of the ruler expands the cues onto rows so none
  overlap (click again to collapse).
- **Put sections on a board**: select them (Shift/Ctrl+click, arrow keys) and drag them onto the canvas, or press
  **Add to board**. They arrive as blocks (see *Frames, groups and pages*), one under the other. A block's times are set
  on the timeline only. The ⌖ button on its label zooms the timeline to the section (with a little room either side)
  and loops it, ready to play with **Space**. Click it again to go back to the view and loop you had. Scrolling or
  zooming the timeline in between forgets that, so the next click focuses again. Renaming a block renames the section.
  The link count on a section is the number of blocks for it.
- **Playback**: the transport in the timeline bar plays the song from the playhead (**Space** while the timeline has
  focus), jumps to the previous / next section or cue, and loops the selected section, or the one under the playhead
  (**L**; the loop shows on the ruler). Click the ruler to move the playhead. The view follows while it plays, and the
  section being played lights up.
- **On a board**: a section with blocks on boards shows a card icon per block (up to 5; solid for the open
  board, which come first; dimmer for other boards) and a coloured bottom edge. Click an icon to go to that block.
  More than fit show as **+N**: click it for the nearest block (on the open board, closest to the middle of the
  view), again for the next, through every board.
- **Copy its lyrics** (right-click a section): the words sung in it go to the clipboard, a line per lyric line; with
  several sections selected, each comes under its name.
- Background layers: **Wave** (song waveform), **DAW** (stems), **Lyrics** (lines).
- The sections also show on the Edit timeline as the **P** layer (the layer ticks in the ruler header).

![A board with one block per song section: each block has the section's script, candidate pictures and clips](screenshots/plan-sections.webp)

## AI panel

- Chat that receives the board as context. **Ideas** proposes cards. **Images** drives local image generation.
- A model picker selects the provider. A checkbox selects whether the whole board or only the selection is sent.
- Suggestions are applied to the board only when accepted.
- **Pins**: cards and timeline sections kept in the conversation, shown as chips above the box. While cards or
  sections are selected, **pin N selected** pins them. Cards and sections can also be dragged onto the panel. A pinned
  section goes to the AI with its name, time span and notes. Clicking its chip selects it on the timeline.
- Skills are called with `/name` ([Skills](skills.md)).
- **Files in a message** (Ideas): attach pictures or text files with the paperclip, or paste or drop them into the
  panel. They show as chips above the box until you send (× removes one), then stay under your message. Click a chip to
  preview it: a picture opens in the viewer, a text file in a reader. The AI sees the pictures, which are saved to
  `ideas/`, and reads the text files' contents (up to 200k characters each). Editing a sent message brings its files
  back.
- Answers, including errors, can be selected and copied.

### Acting on the plan

With **act** ticked (next to **board**), the Ideas chat can change the plan when you ask it to. It sees the song (bar
times, the audio analysis, the timed lyrics and their section names), the timeline's sections and cues, and the boards.
Examples:

- "Block out the song from the lyrics" or "intro until 0:16, verse to 0:48, chorus to 1:20…": the timeline is cut into
  named sections, on bar starts unless you gave exact times.
- "Add a cue on the first chorus downbeat", "rename Chorus 2 to Drop", "move the bridge to 2:10".
- "Make a board for the choruses: each chorus in a frame with its reference and three shot ideas."
- Reading a board, adding, editing, linking, framing, moving and deleting cards, and creating, renaming, opening and
  deleting boards.
- "This" means the selected cards: their pictures go along with your message, so the AI sees what you point at.
- Pictures: it can look at a card's pictures. "Split this reference grid into cards and describe each one" cuts a
  picture made of several into one card per picture (the grid is found from the gutters, or give rows × cols), then
  titles and describes them (new text never removes a card's picture). "Cut out the character on the left" crops regions into new cards. The source card is
  never changed; new cards go next to it, or below what is already there.

![The Ideas chat with act ticked: a request to build the reference cards, the answer, and the list of what it did](screenshots/plan-ai.webp)

What it did is listed under its answer. Every action is its own undo step (**Ctrl+Z**), labelled "AI · …" in the
history. Untick **act** for brainstorming only; while a skill is running the chat does not act.
