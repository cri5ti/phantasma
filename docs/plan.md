# Plan

[Documentation](README.md)

Plan is a canvas of cards with a timeline beneath it. Cards hold ideas, references and prompts. The timeline blocks the
song out into sections, and each section can be put on a board to plan around it.

![Plan stage: a board with a scene of a music video, its shots folded to their approved clips, the boards list on the left and the song as sections on the timeline below](screenshots/plan.webp)

Related pages: [Generation](generate.md), [Skills](skills.md). Design notes: [design/plan.md](../design/plan.md).

## Toolbar

- **+ Card**, **Images**, the frame button, **Generate…** ([Generation](generate.md)), **Footage…** (adds a footage clip as a
  card; a video plays there like any clip: move across it to scrub, click it when selected for full screen), a filter box.
- **n new** (only when there is something): the next card an AI added or changed, see [What is new](#what-is-new). The
  [outline](#outline) button, and the [fold](#folding) button.
- The eye (zoom, **Fit all in view**, snap), **Tidy ▾** (arrange cards).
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
  - A reference card works as if its card were there: put a reference to `@maya` in a frame and the cards around it can
    use `@maya`, even when the original is on another page.
  - A card lists the cards it refers to at its top. Clicking one scrolls to it.
  - Names that match no card are listed in red. Clicking one offers an existing `@name` to replace it, or a new name
    under **Rename**, applied to every occurrence on that card.
  - A board with bad references shows a red warning badge in the boards list, with the number of cards; clicking it goes to them in
    turn. The warning icon on the board's toolbar lists the cards: click one to go to it, **✕** to dismiss its warning, or
    **Dismiss all**. **x dismissed** at the bottom of the list shows the dismissed ones, each with a button to bring it back. Bad references are names that match no card or several, `[[titles]]` with no card, and reference cards or blocks
    whose original is gone. A dismissed card warns again when another reference on it goes bad.
  - Names and `[[titles]]` of a card you [rejected](generate.md#results) are red too. They count as bad references, unless the card
    naming them is a generated result or was rejected itself.
  - Names are shown with a thumbnail of the card they refer to.
- Pictures are added by pasting or dropping onto the canvas or into a card's text. They are stored in the board's own folder (`boards/<board>/`; a picture that cards on several boards show is in `boards/_shared/`). A card with
  only pictures displays as the picture. With one card selected, pasted or dropped pictures are added to that card.
- Click a selected card's picture to see it full screen. **←** and **→** go to the previous and next picture or clip in the same
  frame or group (or directly on the board), and from the last one back to the first.
- **Shot by shot**: for a picture made of several, such as a storyboard grid, press the grid button at the top right of the full screen
  view, or **G**. Each shot fills the screen: **←** and **→** go through them, **↑** and **↓** go to the other pictures at the same shot,
  to compare versions. The grid is found from the gutters. When there is none to find you are asked for the rows × columns (e.g. `2x3`);
  **Shift+G** asks for them at any time.
  No files or cards are made. To make cards, use **Split into cards**.

  ![The fourth shot of a 3 × 3 storyboard grid on its own, with the shots' numbers, Approve, Reject and the note below](screenshots/plan-shots.webp)

- **Judge a grid shot by shot**: in that view a bar under the picture has the shots' numbers, **Approve** (**Ctrl/⌘ + A**), **Reject**
  (**Ctrl/⌘ + J**) and a **note** (**N**; **Enter** keeps it, **Esc** takes back what you typed). The same button again takes the mark off. The
  card then shows how many shots you approved and rejected (`2 ✓ 1 ✕`), and no longer waits for a verdict of its own.
- **Cards cut from a picture** (**Split into cards**, a crop, or cut by an agent) remember where they were cut from and take over the verdict: that
  of their shot, or else that of the whole picture. It follows when you change your mind, until you judge the cut card itself. Cards
  cut before this was added have no such link.
- Copy a block in the DAW with **Ctrl+C** or **Cmd+C**, then paste on the Plan board or into a card. Plan saves a
  playable WAV of the trimmed block with its gain and fades. The card shows the waveform and duration. Name it
  `@voice` (or another name) to use its audio from another card or the Generate prompt.
- Markdown: `# ` … `#### ` headings (a space after the `#`: `#tag` stays a tag), `**bold**`, lists (`- ` or `1. `),
  `` `code` `` and fenced code blocks (with a copy button).
- **Picture descriptions** (properties panel, one field per picture): what the picture shows. A description is shown when
  hovering the picture, is searched by AI agents and goes along when the AI reads the card. It is stored as the
  picture's alt text in the card's markdown: `![a woman laughing, window light](ideas/x.png)`.
- **Details** (properties panel): free fields of your own, such as mood, lens or status. Type a name under **+ field**
  and a value next to it; clearing a value removes the field. AI agents read and write these too.

Editing:

- Double-click the canvas or press **+ Card** to create a card. **Enter** or **F2** edits the selected card.
  While writing, **Enter** is a new line (on a list line it starts the next item; on an empty item it ends the list),
  **Ctrl/⌘+Enter** or a click elsewhere saves the title and the text, and **Esc** discards the edit.
- Drag any edge to resize. **+** and **−** change the text size (nothing selected: zoom).
- Pasting cards asks whether to paste a copy, a reference (a numbered dot that shows and edits the source card) or a link.
- Copying a card that contains only pictures puts the displayed image on the system clipboard as a PNG.

### Status

Any card, frame or group can be marked **to do** or **done**: **Ctrl/⌘ + T** moves the selected ones on (to do → done → none), or
right-click → **Status**. The icon is in the card's corner, or on the frame's label; clicking it moves that one on. A marked frame whose top
is scrolled out of view keeps its label at the top of the view. What is
done fades (a done frame with everything in it) until the pointer is on it or it is selected.

- **Approved** and **Rejected** are in the same menu, for cards, frames and groups (**Ctrl/⌘ + A** and **Ctrl/⌘ + J**). Reject a whole frame
  to fade it with everything in it; the results in it no longer count as waiting for your verdict. An item can have a verdict and
  a to do / done mark at once. **None** takes both off. See [Results](generate.md#results).
- Several selected together get the same status: the one least far along moves on, and the rest join it.
- Selecting a frame marks the frame, not the cards in it. A reference shown as its card marks the original.
- Chrome keeps **⌘T** (**Ctrl+T** on Windows and Linux) for a new tab in a normal browser window. On a Mac press **Ctrl+T**.
- AI agents see these marks. They can set to do and done, not approved or rejected.

## Auto layout

Boards and frames place what is in them by themselves, so cards never need to be lined up or resized by hand:

- A board is a **row**: its frames and cards side by side, left to right. A frame on it is a **column**. On a board or in a
  frame that is a column, a frame lays out what it holds in **rows that wrap**. Each one can be set otherwise: right-click the board's empty space →
  **Board layout**, or a frame's edge → **Layout**: **Row**, **Column**, **Wrap** (rows that wrap at the frame's
  width, or at 2000 when it has none) or **Free** (no auto layout: everything stays where it is put, as on a canvas). A frame's **Auto** goes across
  what it sits in.
- The layout buttons on the board's toolbar change the layout of what is selected: the selected frame or group, or the
  frame or group the selected cards are in; with nothing selected, the board itself. **Ctrl/⌘ + 1** row, **2** column,
  **3** wrap, **4** free, **0** a frame's auto.
- The cards of a column are as wide as the column. In a row everything keeps its own height. A column is as wide as its widest card until its side is dragged; then its cards follow its width.
  A frame is always as tall as what it holds.
- **Order is what you arrange.** Drag a card, and a line shows where it will go: between two cards, into another frame,
  onto the board itself. **Shift+arrows** move the selection one place earlier or later. New cards go where they are made
  (double-click, paste, drop), as wide as most cards around them.
- **Absolute position**: hold **Ctrl/⌘** while letting go of a drag, or right-click → **Absolute position**, and a card
  leaves the auto layout: it sits on top, where you put it, and can be dragged anywhere. The same menu item puts it back.
- **Tidy** reorders what is laid out (by tag, in timeline order); it moves only what is placed by hand. **Frames as wide as what
  they hold** takes away the widths that frames were given, so rows of shots get the room they need.
- Boards made before auto layout were put in it once, when the project was opened: each frame became a column, a row or
  wrapping rows as its cards were arranged, and everything kept the order it was seen in.

## Folding

A board shows where things stand, and keeps the rest one click away. Nothing is moved, changed or deleted by it.

![A scene with its script card and finished shots: each shows its approved clip and how many stills and prompts are folded away](screenshots/plan-folded.webp)

- **Finished shots.** A frame folds to its result: the approved clips and a line such as **6 more: 1 clip, 3 stills, 2 prompts**. It
  happens when the board opens, for frames marked done, and for frames with an approved clip in which nothing waits, is not
  judged yet, or still has to be made again. A frame does not fold while you are looking at it.
- **Earlier takes.** A rejected result goes behind **n earlier takes** once a newer or an approved take of the same thing is beside it.
- **Long texts.** A prompt that was used shows its title and its number of words. A text over 180 words shows its first lines.
- Click the line, the arrow before a frame's label, or the button on the card to open it, and again to fold it. Any frame can
  be folded by hand, also one that is not finished.
- **F** folds or opens the selected frames. With nothing selected, or with the fold button on the toolbar, it opens all of the
  board, and the next press folds what is finished.
- What is folded opens by itself when you need it: when you filter, go to a card in it from elsewhere, or drop a card on it.
- Each of the three can be turned off in **Settings → Stages → Plan**.

## What is new

What an AI adds or changes is marked until you have looked at it: the chat, a skill or an outside agent, and results that arrive.

![A card marked as changed, with the reason, the words taken out in red and those put in in green](screenshots/plan-news.webp)

- The card gets a violet edge, and says **new**, **changed**, **renamed** or **result**, with the reason when one was given
  (*your note: fixed camera*).
- **Changed words** show in the text: taken out in red, put in in green. When most of a text is different it shows the new one, with a
  button for the text before.
- A card counts as seen once you clicked it and then go elsewhere. Undoing the change takes the mark away too. What you change
  or judge yourself is never marked.
- **n new** on the toolbar, or **N**, goes to the next one: on this board first, then on the others. Folded frames, and boards in the side
  list, show how many they have.
- **Mark n new as seen** is in the right-click menu of a card or frame, of the board's empty space, and of a board in the side list.

The marks are kept with the project, in `_phantasma/news.json`.

## Outline

**O**, or the outline button, shows the board as a list: its sections, scenes and shots in order, how many clips, stills and prompts
each holds, what is finished, what waits for you, and small pictures of the results. Click a row to go there on the board. **O** or **Esc** closes it.

![The outline of a board: two scenes and their shots in order, with what each holds, a tick on the finished ones and small pictures](screenshots/plan-outline.webp)

Agents read the same list (`plan_get_outline`) and can send one back to put a whole board in order in one undoable step (`plan_arrange`).

## Frames, groups and pages

- **Frame**: a dotted rectangle around cards that lays them out (see *Auto layout*). Created with the frame button,
  **Ctrl/⌘+F** on a selection (nothing selected: a new frame under the pointer), or right-click → **Frame selection**: the
  frame takes the place of the first card and lays them out as they were spread out. **F2** sets its label. A frame is
  selected by clicking it (its empty space, edge or label); dragging its label moves it with its content, dragging its side
  sets its width. A drag in the empty space inside it box-selects cards and never moves the frame. A selected frame without
  a label gets a grip above it to move it by. Frames can contain frames. A **Free** frame keeps its own size, and what reaches outside it is reached by scrolling
  inside it.
- **Block**: a frame for one section of the plan timeline (see *Put sections on a board* below). Its label shows the
  section's name in its colour, its time in, time out and length, and how many of the pictures and clips in it are on
  the Edit timeline (**🎞 1/3**). The ⌖ button at the end of the label zooms the plan timeline to the section and loops it.
  Click it again to go back. Double-click the label (or **F2**) to rename the section. A block is as big as the cards
  in it.
  - The pictures and clips of the cards in a block are its candidates for that part of the song. Hover a card and press
    **main**: the picture or clip it shows is added to the footage and put on the Edit timeline for the section's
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

- The side panel is a tree of boards and pages, in layout order. A frame has a row only if you right-click it →
  **Show in the side list** (off by default; the row's menu has **Hide from the side list**); what is in a hidden frame shows under the
  row above. Rows are reordered by dragging (a frame moves in its board's or frame's layout). Drag a board or page onto the
  middle of another board to **nest** it there (it becomes a page, opened by a new card), or onto the top / bottom edge of
  a row to put it next to that row; dropping a page at the top level takes it out of its card. Dropping cards on a row
  moves them there (**Alt** copies). Double-click renames.
- A board or page with the globe icon has **global references**: its `@names` are visible from other boards. The setting is
  off by default.
- A board or page with the lock icon is **local only**: its `@names` work on that board and nowhere else, not even on its own pages or
  through a reference card on another board, and its voice cards are not used elsewhere. Use it for a board of rejects. It replaces global references: a board is one or the
  other, or neither. Both are in the board's right-click menu, the canvas menu and the inspector.
- Right-click a board → **Media folder** sets where its pictures and clips go when they are
  [added to the footage](generate.md#results).
- Below the tree are the filters: cards by [verdict](generate.md#results) (approved, rejected, not judged), and tags, with an all/any switch.

## Menus

![The right-click menu of a card with a generated clip](screenshots/plan-menu.webp)

The right-click menu of a selection contains: Edit, Approve and Reject, Status ▸, Generate…, Run skill ▸, Pin to AI, Group, Frame
selection, Make it a page, add `#tag`, title, Send to board ▸, AI ▸, Pin for the lyrics AI, Absolute position,
Duplicate (**Ctrl+D**), Duplicate as reference (**Ctrl+Shift+D**), Zoom to selection and Delete. A card with text also has its text
size and height. One with a picture or clip has what can be done with that file: add it to the footage or move it there, place it on
the timeline, take a frame out of a clip, and, for a generated one, go back to the card it was made from.

![Canvas menu](screenshots/plan-canvasmenu.webp)

The canvas menu (right-click on empty space) contains: New card here, Add images…, Select all, Fit all in view, Global
references, Local only references and Skills….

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

The chat can also look at the song more closely: the loudness, bass and brightness of each section and its musical key
(estimated from the audio the first time it is asked, about 20 s for a song, then kept in `_phantasma/chroma/`), and
the lyric sheet block by block.

### Outside agents (MCP)

Any AI agent that speaks [MCP](https://modelcontextprotocol.io) (Claude Code, Codex, Cursor, …) can use the same tools as
the Ideas chat, and a few more: read the overview, lyrics and song analysis, search cards on every board, read cards in
full, add pictures from a URL or a file, write picture descriptions and card details, group cards, put them in frames
and blocks, make pages, add references, and choose the picture or clip a block puts on the Edit timeline.
The Edit stage has its own tools too: place, move, trim and split clips, set properties, parameters and keyframes, add
effects and transitions, edit tracks and compositions (see [Edit](edit.md#outside-agents-mcp)).

**Settings** (the gear in the top bar) → **MCP** shows the address and a ready-made command:

```sh
claude mcp add --transport http phantasma http://localhost:5170/mcp
```

- `http://<server>/mcp` acts on the project whose editor tab you used last. With several projects open, each answer
  says which project it came from.
- `http://<server>/p/<project>/mcp` acts on that project only.

The tools run in the open editor tab, as the chat's do: an agent works only while the project is open in the editor,
every change is its own undo step labelled "Agent · …" in the history, and a short note at the bottom of the window
says what it did. Settings lists the recent actions and every tool.

**What changed.** Changes to cards are logged: which card, when, what it was and what it became, and whether you, an AI or an arriving
result did it. `plan_get_changes` reads the log: the newest changes, or those since a time or for the last while (`2h`), for one board, only
yours, or only your reviews (verdicts, shots of a grid with their notes, to do / done). So "I added my reviews" is enough: the agent need
not read the board again. The log is `_phantasma/card-log.jsonl`; deleting it only forgets the past. An agent can say why it changes a text, and
you see the reason and the changed words on the card ([What is new](#what-is-new)).

**Generation.** An agent can read what the gateways and their models can do (`plan_list_generation_models`: which are set up,
which cost money, list prices, the references each takes, every parameter) and what was generated before
(`plan_list_generations`, `plan_get_generation`: prompt, parameters, size, cost, result files). It cannot start a paid or video
generation: `plan_prepare_generation` builds the request exactly as the [Generate bar](generate.md) does and puts it on the
board as a **proposal card** (dashed outline: the model, the price, the prompt and its reference pictures), right after
the cards it is made from, and opens its review (expanded prompt, references and their uses, parameters, cost, warnings,
expected time). Press **Generate** on the card or in the review to send it, or discard it (the bin). Closing the review
(**Later**, or ✕) keeps the card: it stays on the board, also after a reload, until you send or discard it. So an agent can
propose several generations in a row and you send them one at a time, stopping as soon as one goes the wrong way. Sent,
the card waits for the result in the same place and then shows it. Right-click proposal cards to send, review or discard
several at once. A chime plays when a request arrives; Settings → General → Interface turns it off.
The agent's call **waits for the outcome**: it answers once you have sent or discarded the request and the generation has
ended, with `DONE` (the result files and the card), `FAILED` (the error) or `CANCELLED` (you discarded or deleted the card,
or stopped the job). While it waits it sends progress notes (what it waits for, how far along it is, and how long it should
take from the earlier ones like it). After `wait` seconds (default 120, at most 900; 0 answers at once) it answers
`STILL IN PROGRESS` with request ids, and `plan_wait_generations` waits again (also after the editor was reloaded).
An agent can ask for another place with the same arguments as when it adds cards: `in` (a frame), `after` (a card),
`block` (a timeline section's block) and `frame` (a new frame with a label).
`plan_prepare_generation_batch` proposes up to 20 picture and / or video requests the same way (each item says `what`: `image` or `video`): each item takes what `plan_prepare_generation`
takes (prompt, gateway, model, parameters, reference roles, `select`, `count`), with shared defaults at the top level,
and every item is checked before anything is shown. Each gets its card, and the review has a tab for each request; each tab
has its own **Generate this** (and a bin), and **Generate all** at the foot sends the rest one after the other (with the
total price). Proposals made one after another join the review that is open. **Discard** takes the unsent ones off the
board; **Later** keeps them. The one exception is `plan_generate_image`, which makes pictures at once on the free local
model.

Agents never deal with positions: boards and frames lay out what they add (`in`, `after`, `block`, `frame` say where in
that order), new cards take the size of the cards around them, `plan_put_in_frame` moves cards and changes their order,
and `plan_set_layout` changes how a board or frame lays things out. Sizes and points exist only as rare overrides under
`layout`.

The server has no login and answers on every network the computer is on, so anyone who can reach it can use these
tools, as they can use the editor. Pictures from files on disk can be added only by an agent on the same computer.
