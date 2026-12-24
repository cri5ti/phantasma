# Storyboard mode for the Script stage — what to clarify before building

Review of `storyboards1.md`. The idea is strong and most of its pieces already exist somewhere in the codebase, which is
exactly why the open questions are about **how the pieces meet**, not about whether it can be done. Section 1 says what I
understood, section 2 what we already have, section 3 the questions that block the design (each with a recommendation),
section 4 the ones that can wait, section 5 a phasing that follows from the answers I recommend.

Nothing here is decided. Where I recommend, it is so you can say "yes to all of 3.x" and we move on.

---

## 1. What I understood

A **Storyboard** toggle on the Script stage adds a **vertical timeline** beside the text:

- a **time column** (clock per scene, draggable to give a scene more or less time, a small button to type it exactly);
- a **dialogue track**: every line of dialogue is an item, its words spread evenly by a rough estimate, adjustable by hand;
- **action / description paragraphs** are hatched blocks that take no time and only separate the dialogue;
- **picture tracks**: images dragged from the notes board (or pasted), moved and retimed like clips;
- the same mechanics as the Edit timeline, rotated: ripple insert / delete of time, spaces between dialogue draggable;
- a **hidden composition** per storyboard, kept in sync, that can also be opened in the Edit stage;
- a **preview window** using the Edit preview engine: pictures, dialogue as subtitles in a **colour per character**, characters
  alternating **left / right**, so scene timing can be judged while writing;
- later: the storyboard grows into the produced video, and can **reduce itself** to the dialogue and picture tracks.

---

## 2. What the codebase already gives us (and where it stops)

| Need | What exists | Where it stops |
|---|---|---|
| A vertical timeline | `src/editor/lyrics/VTimeline.tsx` (685 lines): time runs down, in **beats**, blocks, lanes, ripple helpers in `core/sheet.ts` | Lyrics-sheet specific (beats, tempo, blocks). Not the Edit timeline. |
| "Same mechanics as the Edit timeline" | `src/editor/Timeline.tsx` (2263 lines), `useZoomPan.ts`, `core/timeline.ts` (tracks, clips, snapping, `packRows`) | Horizontal, tied to the song, to `store.edit`, and not built as a reusable widget. Rotating it is a rewrite of its interaction code, not a flag. |
| Word timing from text | `core/lyricSync.ts`: `retimeWords` (keeps timing of unchanged words across edits, shares time of rewritten ones by word length, `src: 'interp' \| 'manual'`), `core/sheet.ts` (lines, ripple) | Estimates by letters, not by speech. `core/phonetics.ts` (syllables, stress) is **English only**. |
| Dialogue as timed text on screen | `Lyrics { lines: LyricLine { words: {w, t, e} } }` and the Lyrics generator (`src/gen/lyricsText.ts`: line / word / build / focus) | `project.lyrics` is **one global** word-timed list. |
| A composition behind the scenes | `Comp { id, name, duration, tracks, layers }` in `project.comps`; `CompSwitcher`; `auditionOf` | **A nested comp has no lyrics, audio or tempo of its own.** The renderer hands every comp *shifted views of the project's* lyrics / audio / tempo (`shiftLyrics(env.lyrics, dt)` in `render/engine.ts`, `render/frame.ts`). A dialogue track inside a storyboard comp needs a new data source (see Q4). |
| A preview | The Edit preview / `previewCache.getPlayer()` | Built around the main timeline and the song's audio. Previewing a comp with no song needs checking. |
| A colour per character | The Script registry (`Entity.color`, falls back to a hue of the id) | Fine. This is "character lyric color" almost free. |
| Pictures from notes | The notes board is a Plan board; Plan drag is **pointer-based** (`plan/carry.ts`, `offerCanvas`, spring-loaded drops), not HTML drag | Storyboard tracks must register as a drop target in that system. Pictures on cards are `![](ideas/…)` markdown, not media items. |
| Scene identity | Script nodes with stable ids (`sc_…`), registry ids | Dialogue **lines** have no id (see Q5). |

Three facts that shape everything:

1. **"Storyboard" already means something else here.** `project.storyboard`, `core/storyboard.ts`, the `story` mode,
   `StoryPanel`: the older brief + shot list + idea board. Reusing the word invites confusion in code, docs and the AI
   tools. (Q1)
2. **Two stores of truth are on a collision course.** The script lives in files under `script/`; compositions live in
   `mv.project.json`, which the open editor tab autosaves over external writes. "Create and maintain a composition behind
   the scenes" means one is derived from the other, or they are synced both ways. (Q3)
3. **Text height is not time.** The text of one dialogue line is 2 rows; its time may be 6 seconds. A timeline "side by
   side" with the text has to say what happens to that mismatch. This is the central UI decision. (Q2)

---

## 3. Questions that block the design

### Q1. What is it, and what is it called?

- Is the storyboard a **pre-visualisation** (a throwaway to judge timing, per the "preview" paragraph) or the **first draft
  of the real edit** ("could later be converted into the produced video")? The first needs no care about export; the
  second means its comp must survive into Edit as real footage.
- **Name.** Options: keep "Storyboard" in the UI (your word) and use `timing` / `board` in code and data, never `storyboard`
  alone; or call the mode **"Timing"** / **"Animatic"** (the filmmaker's word for exactly this: stills + dialogue + timing).
  Recommendation: UI **Storyboard** toggle as you wrote it, tooltip "animatic"; code namespace `script/animatic*`, data file
  `script/timing.json`; document the difference from `project.storyboard` at the top of `design/script.md`.
- Does it belong to the Script stage only, or also appear as a stage of its own later? (Affects where state lives.)

### Q2. How do the timeline and the text sit side by side?

The idea says "side by side" and "hatched action blocks that take no time but separate the dialogue". That implies the
timeline rows are aligned with the paragraphs. But a time-proportional bar can't also be text-aligned. Options:

| | What it is | For | Against |
|---|---|---|---|
| **A. Aligned to the text** | Each dialogue item sits next to its line; its *height follows the text*, its **duration is a number/label** on it. Action blocks are as tall as the paragraph, hatched. | Reads like the script; no wires; very natural for "move this line later". | The timeline stops being a *time* ruler: you can't judge pace by looking at bar length, drag-to-lengthen is odd. |
| **B. Time-proportional, with leaders** | A real vertical ruler (px per second); items sized by duration; thin leader lines connect each to its text (the notes-board wires already do this). Scroll is synced to the caret / viewport. | A true timeline: pace is visible, resize = retime, same as Edit. | Items and their text drift apart; with long scenes the pane scrolls at a different rate than the text. |
| **C. Text stretched to time** | The editor pads each line (block widgets / spacers) so its height is `seconds × scale`; the timeline sits next to it, aligned **and** proportional. | The only option that is both aligned and honest. | Changes how the script looks and wraps while writing; CodeMirror can do it (block decorations) but the page gets airy; hard to reconcile with zoom and the Screenplay look. |

Recommendation: **B with sticky alignment**: proportional ruler, leaders to the text, the timeline scrolls to keep the
caret's item near the caret's line (a "follow" like the notes board has). C could be a later view mode. A is the cheapest
but gives up the point of the feature (judging time).

Decide also: scroll behaviour (one scroll for both, or independent with follow), and a minimum row height so a 0.4 s
item stays clickable.

### Q3. Who owns the time data: the script, the composition, or both?

"For every storyboard timeline we create and maintain a composition behind the scenes that can also be switched to in Edit."
Options:

1. **Script owns, comp is generated.** Timing lives in `script/timing.json`. The comp is rebuilt from it (dialogue items,
   picture clips). Editing the comp in Edit is allowed for **picture tracks only**; dialogue / action tracks are locked
   (shown as such). One-way, simple, no conflicts. Edit-stage moves of pictures flow back into `timing.json`.
2. **Comp owns, script reads.** All timing in the comp (clips on tracks); the script keeps only anchors (which clip is
   which line). Maximum reuse of Edit, undo, ripple, FCPXML export. But then Edit edits can break the anchors (a user
   deletes the "dialogue" clip) and the script has to cope.
3. **Both, synced two-way.** Ruled out unless you want it badly: highest bug risk, two histories.

Recommendation: **option 1**. Dialogue/action are *derived from the script text plus a small timing sidecar*; pictures are
the only free content and are real comp clips (so Edit, undo, FCPXML work for them). Needs your yes on "dialogue clips in
the hidden comp are read-only".

Sub-questions:
- **One comp per script, or per chapter / scene?** Per script is simplest and matches "the vertical timeline beside the
  script". Per chapter would allow a chapter to be dropped into the main edit as a nested comp. Recommendation: one per
  script; chapters are markers (named ranges) inside it; chapter-sized nesting later via a "make comp from range" action.
- **Undo.** The script has the CodeMirror history; comps have `store.edit` history (`history/scopes.ts`). A timing drag is
  neither text nor a normal project edit. Which undo does ⌘Z run when the pointer is over the timeline? Recommendation:
  timing lives in its own history scope, ⌘Z follows focus (text vs timeline), the History panel lists "Storyboard · move line".
- **Open-tab overwrite.** The editor loads the project once and autosaves over outside writes. The comp is in the project
  file, `timing.json` in the script folder: both written by the editor itself, so fine, but a version of the script
  (restore an old one) must restore timing too, and the hidden comp must be regenerated. Say so explicitly in the spec.

### Q4. Where does dialogue come from at render time?

Because a comp only sees the project's global lyrics, a dialogue track needs one of:

- **a. A new data field on `Comp`** (`comp.lyrics` or `comp.subtitles`) and the renderer passing it instead of the shifted
  project lyrics when present. Touches the project format (`types.ts`), `render/engine.ts`, `render/frame.ts`, FCPXML
  import / export, the Lyrics generator.
- **b. One text clip per dialogue line** in the comp (text generator, no new data field). Renderer untouched; the comp is
  honest, ordinary footage. Cost: hundreds of clips, restyling = editing all; side alignment and character colour have to
  be baked into each clip's params; per-word effects lost.
- **c. A new generator `dialogue`** that reads a compact items list from its own params (`{ speaker, text, t, e, words? }[]`
  plus a cast table for colours and sides). One clip per storyboard, no change to the renderer's data flow.

Recommendation: **c**. It keeps the project format additive (a generator's params), render and FCPXML paths unchanged, and
puts "colour per character, alternate left / right" in one place. (a) is the right thing if you also want *project-level*
subtitles / transcripts later: tell me.

Also: **do dialogue lines need audio?** A silent animatic is fine for timing; but a **voice-over / TTS** track would make
the estimate honest. In or out of scope? (Out recommended for v1; the data model should not prevent it: item `audio?`.)

### Q5. How do dialogue lines keep their timing while the text is edited?

Dialogue lines have no ids, and Fountain files shouldn't carry hidden ids. Writing is exactly when timing must survive: you
fix a word, reorder two lines, split a speech.

Options: (i) `retimeWords`-style reconciliation, matching old and new lines by speaker + words (the Lyrics stage already
does this for words and lines; precedent and tests exist); (ii) quote anchors like the notes links (`exact / prefix /
suffix`) per line; (iii) id comments in the text (`[[#d_3f]]`), rejected: pollutes the writing.

Recommendation: **(i) per node**, keyed to the node id: `timing.json` holds, per scene node, an ordered list of items
`{ speaker, text, t, d, manual?, words? }`; on every text change the node's lines are diffed against it, unchanged lines
keep their timing, changed lines keep their start and get a re-estimated length unless `manual`. Need your answer on:
**what is "manual"**: any item you dragged or typed a time for is pinned (not re-estimated), a rewritten pinned line keeps its
length? Or asks? (Recommendation: keeps start and length, flagged "text changed" until you accept or re-estimate.)

And: **a node merge / split / move** (node ids exist for this) must carry its timing; a moved scene moves its time block?
(Yes recommended: scene order = timeline order, so moving a scene reorders the timeline; manual gaps between scenes stay.)

### Q6. The time model: what takes time, and what does "drag the scene's time" do?

The idea says action paragraphs take **no** time, and also that a scene's total time can be dragged. These need to be
reconciled:

- If action takes no time, **a silent scene has zero length** (a chase, a landscape, a montage: most of a music video).
  And **images attached to an action paragraph have no time to live in**. Recommendation: action blocks default to zero
  (elastic) but **can be given a duration** (drag the hatched block's edge: it turns solid), and a picture can be pinned to
  an action block so it moves with it. Otherwise the feature only works for talky scenes. Confirm?
- **Dragging the scene's time column** (add / remove total time): where does the time go? (a) a trailing pause at the end of
  the scene, floored at the dialogue's length; (b) scale all gaps and dialogue (changes the speaking pace); (c) ripple
  everything after. Recommendation: plain drag = trailing pause (a); Shift = scale pace (b); the ripple tools (insert /
  delete time at a point) are separate and do (c).
- **Gaps between lines**: stored as explicit pauses or as start times? Start times are simpler and are what Edit uses;
  "ripple" then moves everything after. Recommendation: explicit start times, with *auto-follow* (a line placed after another
  moves with it unless pinned).
- **Overlap**: dual dialogue (`NORA ^`), interruptions. One dialogue track with overlap allowed (two lanes while
  overlapping), or one lane per character? Recommendation: auto-lanes on one track (like `packRows`), subtitles left / right
  per character make overlap legible in the preview.
- **Time units and display**: seconds with 0.1 precision? `m:ss.s`, or timecode at the project fps? The type-in dialog needs a
  format (accept `12`, `1:05`, `1:05.5`, `+3`, `-2`?). Recommendation: `m:ss.s`, project fps only in Edit.
- **Duration estimate**: words per second default (≈ 2.5 w/s, 150 wpm), by **syllables** where known (the phonetics module,
  English only), else by letters; pauses for `...`, `—`, a parenthetical (beat), and a minimum per line (1 s). Per
  character pace (a slow speaker)? **Language**: scripts may not be English (your voice-prompt notes mention Romanian
  accents). Recommendation: letters-weighted estimate for all languages (what `retimeWords` already does), syllables
  as an upgrade for English later; pace is a project setting plus an optional per-character multiplier on the registry.
- **Do words need their own timing at all?** Line-level subtitles need only the line. Per-word spacing is needed for
  karaoke-style highlighting, for the lyric-style generator modes, and for aligning to recorded voice later. If none of those
  is in v1, store words lazily (computed when a line is expanded), saving a lot of data and UI.
- **`~` sung lines and `# chapters` in a music-video script**: are they timed with the same speech estimate, or pinned to
  the song? (see Q9: this is the bridge to the song.)

### Q7. Pictures: what are they, where do they live, what are they tied to?

- **Source**: Plan cards (a card with a picture or clip on the notes board or any board), or media items (`footage/`), or both?
  Dropped from the notes pane = a card reference; pasted = a new file under `ideas/` (as Plan does) plus a card? Recommendation:
  picture clips in the comp reference **the file** (a normal image clip, so Edit and render work), and remember the **source
  card** (`board`, `id`) so "show the card" and "regenerate / replace" work later.
- **Videos** as well as stills (generated clips from the Plan generation flow)? Recommendation: yes, same track kind, no
  special cases.
- **Tied to what**: free in time (a clip), or *attached* to a script element (an action paragraph, a dialogue line, a
  scene) so it follows when the element moves? Recommendation: both: a picture is a clip, optionally with an **anchor**
  (node id + line key); an anchored picture moves with its element, an unanchored one stays. Default for a drop: anchored to
  the item it was dropped next to.
- **How many picture tracks** and what does "storyboard track" mean: layers (a background and an inset)? One track per
  scene? Recommendation: any number, auto-packed like Edit (`packRows`), shown in one lane group.
- **Fit and motion**: contain / cover, and is a still just a still, or does it get a slow push-in (animatic habit)? v1: fit
  only, per-clip fit toggle; motion later through the Edit inspector (it is a normal clip).
- **Cards approved vs not** (memory: approve ≠ footage): dropping an unapproved generated card on a storyboard track is
  fine (it's a storyboard), but it must not count as adding to the footage. Confirm this is the rule.

### Q8. The preview

- **Where**: a floating / docked window inside the Script stage? Replacing the notes pane? Above the vertical timeline?
  Recommendation: dock above the timeline, resizable, hideable, with the ruler's playhead; Space plays, click on a line seeks.
- **Engine**: the Edit preview player. Does it play a comp **on its own without a song** today (audio clock, `auditionOf`)?
  Needs a spike. Recommendation: a silent clock-driven playback of the hidden comp; the song is not involved.
- **Subtitle design**: left / right **per character** (first character left, second right, third alternate? centre for
  narration / V.O.? what about three or more characters?), colour from the registry, font and size (project size, safe area),
  how long a line stays after it ends, behaviour of two simultaneous lines (stack), parentheticals and `(V.O.)` shown or
  hidden, speaker's name shown? Recommendation: left / right by order of first appearance in the scene (alternating),
  narration (V.O., or no character) centred, name small above the text in the colour, simultaneous lines stacked, all
  overridable per character in the registry (`side: 'left' | 'right' | 'center'`).
- **Aspect and size**: the project's size, or a storyboard-specific 16:9? (Affects image fit; the comp inherits `project.width/height`.)
- **Playhead ↔ text**: while playing, the caret / highlighted line follows; clicking a line seeks. Yes?

### Q9. The relation to the song (music-video scripts)

The Script stage's own doc has "song binding" (a chapter pinned to a Plan section) as a later phase. A storyboard makes it
urgent, because in a music video **time is the song's**, not the speech estimate's. Decide the scope of v1:

- **Film time only**: the storyboard is its own clock from 0; chapters are not tied to the song. (Recommended for v1.)
- **Song time**: chapters / `~` lines pinned to song sections and lyric lines, so the storyboard *is* the edit plan for the
  song. Much bigger: needs the sheet / sections, tempo, the Plan timeline, and conflicts with "action takes no time".

Also: is the hidden comp ever **placed into the main timeline** (as a nested comp clip) as a rough cut? Recommendation: not
in v1; the "convert to produced video" path (below) is a separate design.

### Q10. "Convert into the produced video" and "reduce itself to dialogue + picture tracks"

Both sentences are about the long term, but they decide whether the hidden comp is shaped like a real edit from day one:

- **Reduce itself** : is it a *view filter* in Edit (hide all tracks except dialogue / pictures), a *mode of the vertical
  timeline* (what is visible beside the script), or an operation that *deletes* the other tracks when the storyboard is
  promoted? Please say which; recommendation: (1) the vertical timeline always shows only dialogue / action / pictures;
  (2) the Edit stage shows all of the comp's tracks including any the user adds there; (3) "Promote to edit" later copies
  the comp's picture clips onto the main timeline (with audio when it exists).
- **What does produced video mean** here: footage replacing pictures one for one (a "reshoot", the project already has
  "replaced clips go to a hidden compare track"), so each picture clip keeps its anchor and the generated clip is swapped
  in? That suggests picture clips should carry the source-card link from day one (Q7).

---

## 4. Smaller things to settle (can wait, but note them)

- **Time column interaction**: precise-input dialog format (Q6), keyboard nudges, snapping to other items, hold-to-lock.
- **Ripple** semantics: insert time at the playhead; delete a range; affects dialogue, action, **and** pictures after the
  point (pinned ones too?).
- **Zoom** of the vertical timeline (px / s), persisted; fit scene; shares the View-menu zoom target mechanism.
- **Empty and huge scripts**: a 90-minute script is 5400 s of items; virtualise the lane from the start (the lyrics
  `VTimeline` imperatively translates content layers; follow that).
- **AI / MCP rule** (every stage drivable by its chat and any agent): tools `storyboard_get_timing`, `…_set_timing`,
  `…_estimate`, `…_place_card`, `…_set_pace`. Specs in `core/*Tools.ts`, run in the page. In v1 or after?
- **Scene numbers and time of day** in the time column (the headings already carry INT / EXT and DAY / NIGHT).
- **Export**: storyboard as PDF contact sheet, as an SRT (dialogue timing for free), or FCPXML (comp export exists). SRT is
  almost free once timing exists; worth it as a first export?
- **Character settings in the registry** (`color`, `side`, `pace`): UI placement in the Cast list.
- **Versions**: do script versions (history/script) include timing and the comp? They must, or restoring makes them disagree.

---

## 5. Phasing that follows from the recommended answers

| Phase | Content | Needs from the questions |
|---|---|---|
| **SB0** | Estimate and show: an **estimated time column** beside the text (read-only), scene and chapter clocks, total length. No persistence. Validates the estimate, the layout (Q2) and the pace setting. | Q2, Q6 (estimate) |
| **SB1** | `script/timing.json`, per-node items, reconciliation on edit, manual pins; the vertical timeline with dragging, gaps, ripple, the type-in dialog; its own history scope. | Q3, Q5, Q6 |
| **SB2** | Pictures: drop from the notes board, paste, anchors, retime. The hidden comp for pictures only. | Q3, Q7 |
| **SB3** | The `dialogue` generator, the comp fully generated (dialogue locked, pictures editable), switch to it from Edit. | Q3, Q4 |
| **SB4** | Preview window: silent comp playback, subtitles per character, side and colour, playhead ↔ text. | Q8 |
| **SB5** | Registry character settings, SRT export, AI tools. | §4 |
| later | Song time (Q9), TTS, promote to produced video (Q10). | Q9, Q10 |

SB0 is deliberately useful on its own (you get timing feedback while writing) and cheap; it also answers Q2 by trying it.

---

## 6. The decisions I need from you, in order

1. **Q1**: pre-visualisation only, or first draft of the real edit? And the name (keep "Storyboard", code under `animatic`).
2. **Q2**: B (proportional ruler with leaders and follow), A, or C?
3. **Q3**: confirm "script owns timing; dialogue and action in the hidden comp are read-only; pictures are real comp clips".
4. **Q6**: confirm "action blocks can be given a duration; plain drag of the scene time adds a trailing pause".
5. **Q4**: `dialogue` generator (c) vs a new comp data field (a).
6. **Q9**: film time only for v1?
7. **Q8**: left / right rule (alternate by first appearance, narration centred) and where the preview docks.
8. Whether voice (TTS / recorded) is ever in scope, which decides if items carry an `audio` slot now.

With 1–7 answered I can write `storyboards1-spec.md` in the same shape as the scripts one (decisions, data model, code map,
phases) and start with SB0.
