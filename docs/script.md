# Script

[Documentation](README.md)

The Script stage is for writing the story of the video: a treatment, a screenplay, a list of scenes. It is plain
[Fountain](https://fountain.io) text (the screenplay markup most writing tools can read and write), shown as one long page.

## Writing

- One text for the whole script. Scroll, search (⌘F) and undo work across scenes.
- Type `/` at the start of a line for a menu: scene heading, character, chapter, beat, note, transition, title, lyrics line.
- A line starting with `#` is a chapter (a song section, an act), `INT.` / `EXT.` starts a scene, a line in capitals
  followed by text is a character speaking, `= ` is a one-line beat, `[[text]]` is a note, `~` is a sung line.
- **Modern**, **Screenplay** and **Prose** change the fonts and layout. Headings, cues, speech and action each have their own
  look; every character and place has a colour, and a character's name is coloured wherever it appears in the text.
- ⌥⇧↑ / ⌥⇧↓ move the scene under the caret up or down.
- **Zoom**: the slider in the eye menu of the script bar (double-click it, or click the percentage, for 100%), the trackpad pinch, or ⌘ / Ctrl + wheel over the text. It scales the type and the width of the page, keeps the text under the pointer in place, and is remembered. The View menu has the same slider.

## The bar

One group of toggles sets what is on screen: **Outline**, **Time**, **Storyboard**, **Notes** (the board of cards tied to words) and
**Preview**. Then two tiny drop-down buttons: the **eye** (the look of the text — Modern, Screenplay, Prose — and the zoom) and the
**cog** (Import and Export). **Versions** sits between them. The script is always being saved, so there is no "saved" label (a failed
save shows **not saved**). **Help** is the question mark at the far left.

**Help** opens a small dialog with the syntax, the shortcuts and four example scenes (a screenplay scene, a music video, a treatment, dialogue conventions). An example can be copied or inserted after the line the caret is on.

## Outline, cast, locations and notes

- The **Outline** is a tree: **Story** (chapters holding their scenes — fold a chapter with its arrow; a folded chapter shows how
  many scenes it hides), **Cast**, **Locations** and **Notes**, each of which folds too. Click a chapter or scene to go there;
  double-click to rename it where it stands. Folds are remembered.
- **Cast** and **Locations** list the characters and places. A name is added when you leave the line it is on. A number is how
  much it is used; a dimmed one is no longer in the text (its ✕ removes it).
- **Click a character, a location or a note and its page opens** over the text (**← Script** goes back). A page has a **label**
  (how you call it, shown in the outline beside the name), a page of **markdown** for whatever structure you need (a character's
  wants, fears and voice; a place's light and sounds) and a **Board**: a Plan board of its own for cards, pictures and
  references, made the first time you open it.
- The page is a real **markdown editor**: it is styled as you write — headings sized, **bold**, *italic*, `code`, quotes, bullets,
  numbered lists, checklists (click a box to tick it), rules, links (⌘-click opens one) — and the marks (`#`, `**`, …)
  show only on the line you are in. The bar above it (and ⌘B, ⌘I, ⌘E, ⌘K, ⌘⌥1–3 for headings, ⌘⇧7 / 8 / 9 for lists and quotes)
  adds them. What is saved is plain markdown, in a file of its own (see *Files*).
- **Tables** are drawn as tables (`| a | b |` lines with a `---` row under the header; `:---:` / `---:` aligns a column). Click a
  cell to edit it: the lines show while the caret is in the table, **Tab** / **Shift-Tab** step through the cells (Tab in the last
  one adds a row). The table button in the bar inserts one; cells copied from a spreadsheet and pasted become a table.
- **Pictures.** **Paste** a picture (⌘V, a screenshot too), **drop** a file on the text, or use the picture button: it is saved in
  the project (`script/img/`) and appears in the text as `![](img/name.png)`, shown as the picture. Click it to see (and edit) the
  line. Pasting a web address over selected words makes them a link.
- **Notes** holds free pages (ideas, research, themes) of the same kind: **+** adds one, its title is at the top of the page.
- **Drag to reorder.** Drag a chapter or scene in the outline to move it: a line shows where it will land, a chapter takes its
  scenes along, and the text moves with it (one undo step; ids, links and the storyboard follow). Cast, locations and notes can be
  dragged into the order you want too.
- Rename a character or place from its page (**Written as**), or put the caret on it in the text and press **F2**. It
  changes everywhere it is written, in one undo step. Naming it like another one merges the two.
- Double-click `INT.` / `EXT.` or the time of day in a heading to change it.

## Estimated time

**Time** (the bar's toggle) shows a column of clocks beside the text: where every chapter, scene and line of dialogue starts,
from the top of the script. A scene or chapter also shows how long it lasts, the Outline shows the same, and the button shows
the total (`≈ 3:42`).

- Until there is a storyboard the clocks are an **estimate**: a line of dialogue is its words at the **speech** pace (2.6 words
  a second, about 155 a minute), plus a little for commas, full stops, dashes and `(parentheticals)`, and never under a
  second. Lines are a short pause apart (longer when the voice changes). Scenes follow one another; a scene with nothing in it
  takes three seconds; a chapter heading takes none. The pace button (next to Time) has a slider for it; it is remembered.
- A scene or chapter shows two lines: `@ 00:06` in green, where it starts, and under it how long it lasts. Dialogue clocks are blue, everything else light grey. Other clocks read `6 s` (`6.5 s`) under a minute and `1:05` from a minute on; a paragraph with no time shows `-`.
- **Click a clock to type a time**: `12`, `6 s`, `1:05`, `1:05.5`, `1m 5s`, `+3`, `-2` (from what it is now), Enter. The first click
  makes the storyboard (see below), and from then on the clocks show *its* times, the ones you set. On a **dialogue line** or a
  paragraph the clock is where it starts; the line moves (and, with ripple on, pushes the lines after it). On a **scene or
  chapter** only the second line, **how long it lasts**, is clickable: where it starts is calculated (what comes before it).
  A scene's end moves and what follows with it; a chapter lasts as long as the scenes under it, so its last scene's end moves.
- A **descriptive paragraph** (action: what happens, not what is said) has **no time**: its clock is a dimmed `-`, and it
  takes no room in the scene. Click it and type a time and it becomes a block in the storyboard's **Action** column, from there
  for as long as it takes to read (4 words a second), inside its scene. Drag the block to move it, its edges (or the length in the
  bar) to change how long it lasts. **Actions are sequential**: they never overlap; a longer one pushes the next, a moved one
  pushes the ones it lands on. They do not push the dialogue.
- A **label** (a centered line, `> he stands up <`) is timed from the start: see *Labels* below.

## Storyboard

**Storyboard** (the bar's toggle) lays the script out in time and keeps it that way. The first time, it makes a *storyboard*: a
composition of the project (listed in Edit's timeline switcher, with a clapperboard) whose clips are the script: a block for
every scene (a chapter heading has no row) and a clip for every line of dialogue, placed by the estimate above (a descriptive paragraph gets a block once you
give it a time). After that the script only *seeds* the time: the times are yours.

The timeline beside the text runs **down** (later is lower): a narrow column of clocks first (each scene's start), then
**Scenes** (a narrow column, the scene's name written downwards), **Action** (the labels, and the paragraphs you gave a time),
**Dialogue** (a clip for every *line* of dialogue as it is written, in the speaker's colour), **Words** (the words of each of
those lines, timed — always there, so lines and words can be adjusted without switching anything) and **Pictures**. Editing the
text of an action block or a label never changes its length. Dashed edges mark times that are still the script's estimate; any change you
make sets them. Every text column writes its text **vertically** when you make it narrower than 40 px (drag the edge of its head).
Its tools sit in the script bar, on the right (icons only, hover for what each does): ripple, follow, open in Edit. Hide the storyboard with its toggle. When you select a clip, a thin row under the preview shows its start, length and end to type.

- **Click** a clip to select its line in the text (double-click to go there). **Drag** to move it (it stays inside its scene);
  drag its top or bottom edge to trim. Clips snap to the edges of the others and to the playhead (a dashed yellow line shows what they caught). Alt turns snapping off.
- **Drag a scene's end** (in the clock column) to make the scene longer or shorter: what follows moves along; it cannot be cut
  into what is inside it, except with **Shift**, which scales everything in the scene. Click a clock or a clip, then click its
  time in the bar to **type** one: `12`, `1:05`, `1:05.5`, `+3`, `-2`.
- **Words.** Every line also has a time per word. They follow the line: a longer or shorter clip, or an edit of the text, adjusts
  them (words you keep keep their own length and the pauses between them; new words get the line's pace). To time them by hand,
  use the **Words** column (double-click a line to zoom the timeline in on it): each word is a block along the
  time axis, the quiet between two blocks is a pause. Drag a word to move it, drag its top or bottom edge to trim it, ↑ / ↓
  nudge the chosen word, right-click for *Pause before this word* (or to shorten one) and *Spread the words again*. With
  ripple on, the words after it go along and the line grows to hold them; off, a word stops at its neighbours. To move the
  whole line, drag it in the Dialogue column.
- **Ripple** (on by default): a clip made longer or shorter moves the clips after it in its scene (and the scenes after, if it
  no longer fits); a clip moved later onto the next one pushes it along; deleting one closes its gap. Off, nothing else moves.
- **Cursors**: a pointing hand on clips, a vertical resize arrow on every edge you can drag (clip and word edges, a scene's end),
  a column resize arrow on the heads, and an open hand on the playhead's handle, where you scrub.
- **Edit the text** and the clips follow the words: words kept, removed and inserted change a line's length by the same share
  (a rewritten line is estimated again), a new line gets a clip, a deleted one loses it; a speaker, colour or side change moves
  nothing. **Follow** scrolls the timeline with the text.
- **Pictures.** The **Pictures** column holds images and videos. **Paste** one (⌘V) while the storyboard is open, **drop**
  a file on it, or **drag a card** from the notes board onto it, and it appears as a bar with its thumbnail: a pasted one at the
  **playhead**, a dropped one where you drop it (otherwise at the line your caret is in), lasting as long as the line it lands on (3 s on a scene). A picture
  *follows* the line or scene it covers: when that moves, or the script is edited and the clips ripple, the picture moves
  with it. Hold **Alt** while pasting or dropping (or right-click → *Make it free*) for one that stays at its time. Drag a
  picture to move it, its edges to trim it, click its time in the bar to type one; pictures that overlap sit side by side
  (and on separate tracks in Edit). Dropped cards keep a link to their card (*Card* in the bar shows it in Plan); dropping a card
  copies its picture into the footage (the same as *add to the footage* in Plan, whatever its verdict).
- **Generate.** Click an empty spot in the Pictures column and choose **Generate**: the Generate popup opens (the same bar as in Plan: gateway, model, prompt, size, price). When the picture is made it is put on the track at the time you clicked, following the line it covers, and its card is on the script's notes board.
- **Right-click** a clip: split here (also `S` over the clip; the script gets a second line, words shared by weight), go to the
  line, lock (`L`), delete (`⌫`; the words leave the script too). ⌘Z / ⇧⌘Z undo the
  timeline's steps. Ctrl + wheel (or a pinch) and `+` / `−` zoom the time axis; the column heads resize and hide columns.

- **Ripple sweep (Alt).** Hold **Alt**, press anywhere on the timeline (any column) and drag: from that time on, everything moves
  down as you drag down, which opens a pause there, and up as you drag up, which takes a pause out (as far as there is empty
  space; nothing crosses what stays behind in its column). The scene holding that time gets longer or shorter by the same, the
  scenes after it move, pictures and labels go along. One undo step.
- **Labels.** A label is a line of plain text shown in the **middle of the picture** for as long as it lasts: a visual cue such as
  `hallway scene` or `he stands up`. In the script it is a centered line, `> he stands up <` (Fountain's centered text; `/action`
  in the slash menu), so it is in the text, editable and found like any line. Make one in the **Action** column: **double-click**
  an empty place (a label of two seconds from there) or **drag** from a time to a time, type the words, Enter (Esc: none). It
  goes into the script after the line it follows, in the scene that holds that time. **Double-click** a label to change its
  words, drag it or its edges to move and trim it (labels lie over the dialogue: moving one never pushes a line), right-click
  or ⌫ to delete it (its line leaves the script). A centered line typed in the text becomes a label after the line before it.
  Labels that overlap stand side by side in their column.
- **Preview** (the bar's toggle, also on its own when the storyboard is hidden) shows the storyboard above the timeline: the pictures, the labels in the middle, and every line as subtitles, word by word (the words said are
  lit), silent whatever the project's song. Click a clip or an empty place in a track to put the red **playhead** there (drag its
  handle in the clock column to scrub), **Space** plays and pauses, **Home** goes to the start, double-click the picture for full
  screen (it shows the time over the corner); drag the bar under the picture to make it taller or shorter (double-click it for the default size). The play, skip and time controls are in the script bar. The timeline follows the playhead while it plays. While it shows, the storyboard is the open timeline of Edit; what was
  open comes back when you hide it or leave the stage. To make a video of it, render the storyboard from **Render** like any
  timeline.

In **Edit** the storyboard is just another timeline (open it from the switcher): the preview shows each line as subtitles, word by word (the words said are lit, so you can check the timing by playing it),
the clips can be nudged there too, and it is silent whatever the project's song.

## Files

The script is saved a moment after every change, as files in the project folder:

- `script/n/<id>.fountain`: one plain text file per chapter or scene. Each has an id that stays when it is renamed or moved.
- `script/characters/<name>.md`, `script/locations/<name>.md`, `script/pages/<title>.md`: the markdown page of each character, place
  and note, named after it (a rename moves the file; a character or place with nothing written has no file yet). A `.md` you add
  to `script/pages/` becomes a note.
- `script/img/`: the pictures pasted or dropped into a page (a page's markdown names them `![](img/name.png)`).
- `script/script.json`: the order, the characters and places (with their labels and boards), the Notes (titles, boards), the links to notes.

You can edit the `.fountain` and `.md` files in another editor: when the window gets the focus again and the files differ, a bar offers
**Load the files** or **Keep mine**. Deleted scenes are kept in `script/.trash/`.

## Versions, import and export

- **Versions** saves the script under a name, loads an older one, renames or deletes. Loading first keeps the current one
  as an automatic version if it changed.
- **Import** (cog menu) replaces the script with a `.fountain` or text file (the old one is kept as a version); the characters and places
  keep their colours. **Export** (cog menu) downloads the script as `script.fountain`.

## Notes

**Notes** opens a Plan board beside the text (named "Script · notes"; it is also a board in the Plan stage).

- Select words (or put the caret in a word) and press **⌥↵**: a card with the quoted words is added to the board, and the words
  are tied to it. A dashed line joins them.
- Choose a card on the board and press **⌥L** (or **Tie**) to tie it to the selected words.
- Click tied words to show their card. **Follow** moves the board to the cards of the words you are reading.
- Tied words follow the text as you write. If you delete them, the link is kept; **Links** in the outline lists them and lets
  you jump, show the card, remove the link, or re-attach it to other words.
