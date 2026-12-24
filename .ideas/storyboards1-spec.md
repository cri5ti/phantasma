# Storyboard mode — spec draft (after your answers)

Follows `storyboards1.md` and `storyboards1-refined.md`. Section 1 is what you decided; section 2 is what that changes
about my earlier proposals (your answers to Q3 and Q8 reverse one of my recommendations); sections 3 to 8 are the design;
section 9 is the removal of the old storyboard, with a trap in it; section 10 the phases; section 11 the few things I
still need from you. Nothing is built yet.

---

## 1. Decisions taken

| # | Decision |
|---|---|
| 0 | The **old storyboard is dropped** (AI shot list, brief, stock-pick plumbing). This feature fully replaces it. See §9: part of it is load-bearing. |
| Q1 | It is **timing, a draft, and the real edit**: a guide that starts as a rough timing and can grow into the produced video. Name in the UI: **Storyboard**; code and data say `storyboard` only for the *new* thing once the old one is gone. |
| Q2 | **Proportional vertical ruler** with follow-scrolling. **Action / description paragraphs are resizable blocks** that hold dead space between dialogue so the dialogue stays near its text; the timeline may eat into that space (to storyboard the action itself). |
| Q3 | **The script only seeds the first timing.** After that the timeline is the user's. A **ripple-edit script mode** (on by default) rescales dialogue timing after a text edit, proportionally. |
| Q4 | Dialogue track and a **dialogue generator**: agreed. |
| Q5 | Lines are re-matched after an edit by a **word delta**: words kept, removed, inserted. |
| Q6 | A **scene has a duration** (set / draggable); dialogue items inside it have their own duration and in / out. Editing the *text* of an action paragraph never changes any duration; editing dialogue does (in ripple mode). |
| Q7 | Tracks work like the Edit timeline (resizable, thumbnails of pictures in the item track), and dialogue is drawn **vertically**, down the track. |
| Q9 | **Script time.** The song is not used, even if the project has one. |
| Q10 | The storyboard timeline **is an Edit composition**, viewable and editable from Edit, previewed and **exported to mp4** with the same engine. |

---

## 2. What this changes in my earlier proposals

1. **The composition is the owner of timing, not a derivative** (I had recommended the opposite). The script seeds it once,
   then only *adapts* it through the word delta, and never overwrites a time the user set. Consequences:
   - Dialogue, scene and action blocks are **real, editable clips** in the comp, not locked read-only ones. Edit can move,
     trim and ripple them like anything else.
   - The script keeps **links** to them, not times. There is no `timing.json`.
   - History is the project's (it's a comp in `mv.project.json`), plus the script's own text history. See §7 (undo).
2. **One dialogue clip per line, not one clip holding a list** (I had recommended the list). If Edit must edit them with
   ordinary clip tools, each line has to be a clip. The `dialogue` generator draws one line.
3. **Action blocks do have a duration** (a resizable block). What they don't have is any link between their *text* and
   their duration. This is how I read #5; please confirm in §11.
4. **Export is nearly free.** `Engine` already draws "one of its compositions on its own" (`comp` option) and
   `RenderScreen` / `startRender` already take a `comp`. What is missing is making a comp ignore the song.

---

## 3. The model

### 3.1 One storyboard comp per script

`project.comps[]` gets one composition with `kind: 'storyboard'` (new optional field on `Comp`). Created when the toggle is first
switched on (the seeding in §3.4); the toggle afterwards only shows / hides the pane. It appears in the Edit stage's
composition switcher like any other, with an icon, and is renamed freely.

A storyboard comp is **silent and song-less**: its environment gets no song, tempo grid or lyrics (the renderer hands comps
shifted views of the project's lyrics / audio / tempo today; for this kind it hands empty ones). `audition` is ignored.
Duration = end of its last scene, updated as scenes change.

### 3.2 Tracks (bottom → top)

| Track | Holds | Draws |
|---|---|---|
| **Pictures** (any number, auto-packed like Edit) | image / video clips, anchored or free (§3.5) | the picture |
| **Dialogue** | one `dialogue` clip per line of speech | the subtitle (§5) |
| **Script** (structure) | one **scene** clip per scene, one **action** clip per description paragraph | nothing in the render; in the timeline: scene = a labelled band, action = a hatched block |

The Script track uses a tiny non-rendering generator (`block`, params `{ kind: 'scene' \| 'action', title }`), so scenes and
action blocks are ordinary resizable / movable clips (Edit's mechanics for free) and need no new data shape. They are
skipped by the renderer, and by FCPXML export.

### 3.3 Links from the comp to the script

Additive optional field on `Layer`:

```ts
script?: { node: string; line: number }   // node = script node id (sc_…); line = index among that node's dialogue lines / action paragraphs
```

plus the clip keeps **its own copy of the text it was last synced with** (`params.text`; for a block, a hash). That copy is
what the word delta compares against. Scenes link to their node only (`line` omitted). Node ids already survive renames,
moves and merges (`merged` map), so a moved scene moves its band and everything linked to it.

### 3.4 Seeding (the only time the script decides a time)

When the storyboard is first created, every scene gets laid out in script order:

- **Dialogue**: duration by the estimate (§4), a small pause between lines (0.4 s), a longer one between speakers (0.6 s).
- **Action paragraph**: a block of the reading estimate of its words (about 4 words/s, minimum 2 s), so the text and
  the timeline start out roughly aligned. After this it is just a number the user owns.
- **Scene duration**: the sum of what is inside it. Scenes follow one another.
- **Pictures**: none. (Cards dropped from the notes board land as pictures, §3.5.)

### 3.5 Pictures

- Dropped from the notes pane or pasted onto a picture track. Notes cards are dragged by pointer (`plan/carry.ts`), so
  the vertical timeline registers as a drop target there, like the Plan canvas does.
- The clip references the **file** (an ordinary media clip: Edit, render and FCPXML work) and remembers the **source card**
  (`Layer.card?: { board, id }`) for "show the card" now and "replace with the generated clip" later.
- Optionally **anchored** to a script element (the `script` link above): an anchored picture follows its dialogue line /
  action block / scene when that is moved or rippled; an unanchored one stays at its time. A drop next to an item anchors
  to it by default; a modifier drops free.
- Approved vs not (existing rule): any card can be dropped, none of it counts as *adding to the footage*.

---

## 4. Timing

### 4.1 The estimate (used for seeding and for text you add)

A word is `letters + 2` units of time (what `retimeWords` already uses, so it works in any language, not only English),
scaled by the project's pace: default **2.6 words per second** (≈ 155 wpm, adjustable in the storyboard settings, plus an
optional pace multiplier per character). Plus: 0.25 s after a comma, 0.4 s after `.`, `?`, `!`, 0.5 s for `...` and `—`, a
parenthetical at the start of a line adds 0.4 s, minimum 1 s per line. English syllable counting from `core/phonetics.ts` can
be an upgrade later.

Words inside a dialogue clip get their own times only when something needs them (karaoke-style generator modes,
future voice alignment): derived on demand from the same weights, stored in the clip only if hand-edited.

### 4.2 The word delta (what a text edit does to timing)

Inputs: the clip's last-synced text and the line's new text, both tokenised and normalised (`lyricSync.alignTokens`).

1. **Match**: the longest alignment of old and new words → kept / removed / inserted.
2. **Weights**: each word's weight is `letters + 2`. Old total `Wo`, new total `Wn`.
3. **New duration** `D' = D × Wn / Wo`: the speaking pace of the line is unchanged; kept words keep their share, removed
   words give back theirs, inserted words take what their weight is worth at the line's own pace.
4. **Start** stays; **in / out trims** are scaled with the duration (a trimmed line stays trimmed by the same fraction).
5. The clip's text copy is updated. If the edit is a rewrite with no kept words at all, the duration is *re-estimated*
   instead, and the clip is marked "rewritten" (a small dot) so you notice.

Because it is a ratio, it is **exactly invertible**: undoing the text edit runs the delta back and restores the duration
(see undo, §7).

A line added: a new clip at the end of the previous line (or the line it was added after), estimated duration. A line
deleted: its clip is removed (the gap closes only in ripple mode). A line split in two: the clip splits at the word,
proportionally; two merged: the clips join. A speaker changed: the clip's speaker, colour and side change, timing doesn't.

### 4.3 Ripple edit script mode

A toggle in the storyboard bar, **on by default**.

- **On**: a duration change from the word delta **ripples**: later items *in the same scene* shift by the difference
  (dialogue, action blocks and anchored pictures; free pictures stay). If that pushes past the scene's end it first
  **eats the following dead space** (the next action block shrinks, down to a minimum) and only then grows the scene (and
  ripples the next scenes). A deleted line closes its gap. An inserted line pushes.
- **Off**: text edits only update text and styles; durations never change; new lines are placed at the end of the previous
  one and may overlap what follows (shown with a warning stripe).

The scene boundary is the unit: a time edit never reaches scenes before it.

### 4.4 Scenes and action blocks

- A scene clip has a duration the user sets (drag its end, or the small time button for typing: `12`, `1:05`, `1:05.5`,
  `+3`, `-2`). **Dialogue and pictures inside it are children**: moving the scene moves them; resizing the scene's end
  changes only its trailing space (items stay) down to the end of its last child; Shift-drag scales everything in the
  scene (the whole pace).
- An action block is a resizable block. Text edits never touch it. Dialogue may sit on top of it (overlap is allowed,
  that is "the timeline eating into the space"); pictures dropped on it anchor to it.
- Chapters are labelled ranges over the scenes (not time-bearing themselves).

---

## 5. The dialogue generator

`dialogue` (a normal entry in `gen/registry.ts`), one line per clip. Params: `text`, `speaker`, `color`, `side`
(`left | right | center`), `size`, `font`, `name` (show the speaker's name), plus the usual in / out fade. The clip carries
its resolved colour and side; the **script keeps them in sync** (registry colour change, rename, a speaker's side) by updating
the clips' params, never their times.

Rendering rule (overridable per character in the registry, new `side?` and `pace?` on `Entity`):

- sides alternate by **order of first appearance in the scene**: first speaker left, second right, third left…;
- narration (`(V.O.)`, `(O.S.)` and text with no character) is centred;
- text is in the character's colour, the name small above it;
- two clips overlapping in time **stack** on their side;
- the line shows from its start to its end plus a short tail (0.2 s), nothing in between lines.

In the vertical timeline the clip draws its text **down the item** (a rotated, clipped, wrapped column) with the colour
band; tracks have a resizable width.

---

## 6. The vertical timeline (UI)

- **Beside the text**, right of it (the notes pane stays reachable, tabbed or beside it); a toggle **Storyboard** in the
  stage bar. Hidden = the script stage as it is today.
- **Columns**: time (ruler + the clock per scene, drag to resize the scene, small button for typed time), then the tracks of
  §3.2, each with a resizable width and a visibility toggle; picture clips show **thumbnails**.
- **Proportional**: one scale (px per second), zoom with the same slider / pinch as the text; a "fit scene" action.
- **Follow**: the timeline scrolls to keep the item of the caret's line next to the caret, and the caret follows the
  playhead while playing; clicking a line seeks, clicking an item selects its line.
- **Dead space**: the layout the user asked for. Between two dialogue clips the hatched action block (or just the gap) is
  as long as its time; the editor does *not* pad the text to match (we rejected that); the follow-scroll and a thin leader
  line connect an item to its line.
- **Mechanics** from the Edit timeline, rotated: select / multi-select, move, trim (in / out), split, ripple insert and
  delete at the playhead, snapping (to item edges, scene edges, the playhead), lock, undo. The Edit timeline stays horizontal
  and shows the same comp; the two views never disagree because both edit the comp.
- **Implementation choice (mine, please object):** do **not** turn `Timeline.tsx` (2263 lines) into an axis-agnostic
  widget. Pull the *pure* operations it uses (move, trim, split, ripple, snap, pack) into `core/timeline.ts` if they are
  not already there, and write the vertical view as its own component with its own pointer code, in the manner of
  `lyrics/VTimeline.tsx`. Start with the operations in this section only.
- **Preview window**: toggled from the bar, docked above the timeline: the Edit preview of the storyboard comp
  (pictures, dialogue as subtitles), silent, with transport and the playhead on the ruler. Same engine (`getPlayer()` on a
  comp); needs a check that it plays a comp with no song (§10, SB4 starts with that spike).

---

## 7. Undo, history, persistence, versions

- Comp edits (a drag, a ripple) are normal `store.edit` steps in the project history, labelled "Storyboard · …".
- A text edit that ripples the comp is **two histories**: the CodeMirror text step, and the comp step. To keep ⌘Z sane:
  the ripple is applied as part of the same user action (merged label), and undoing the text re-runs the delta backwards,
  which is exact because it's a ratio (§4.2). If the comp was edited by hand in between, the reverse delta still applies
  to the current durations (proportionally), not a stale snapshot. Edge cases (clamped minimums, a rounded frame) may leave a
  few milliseconds; we accept that and say so in the docs.
- The comp lives in `mv.project.json`; the script lives in files. They are both written by the editor itself, so the
  "tab autosaves over outside writes" rule doesn't bite, but **a script edited from outside** (the files-on-disk banner)
  must run the word delta on reload, the same code path as typing.
- **Script versions** snapshot the script only, as today. Loading an older version triggers the word delta against the
  comp's last-synced texts (a big diff, rewrite markers, durations adapted). Alternatively a version could carry the
  storyboard comp too (§11, R6).

---

## 8. Engine and data changes (all additive)

| Where | Change |
|---|---|
| `core/types.ts` | `Comp.kind?: 'storyboard'`; `Layer.script?`; `Layer.card?`; `Entity.side?`, `Entity.pace?` (script registry) |
| `gen/` | generators `dialogue` (draws subtitles) and `block` (draws nothing) |
| `render/engine.ts`, `render/frame.ts` | a storyboard comp gets no audio, tempo or lyrics; renders silent |
| `RenderScreen` | storyboard comps listed and exportable (mp4); audio track omitted when silent |
| `core/timeline.ts` | the pure ops the vertical timeline needs (shared with the Edit timeline) |
| `core/` | `storyboard.ts` (new, replacing the old file): estimate, word delta, ripple, seeding. Pure, unit-tested like `script.ts` |
| `editor/script/` | `Storyboard.tsx` (the pane), `VTrack.tsx`, preview dock |
| `core/planTools.ts`-style | agent tools: read / set timing, estimate, place a card on a line (the "every stage is drivable by chat and any MCP agent" rule) in a later phase |
| FCPXML export | `block` clips skipped; dialogue clips exported as titles or ignored (decide when we get there) |

---

## 9. Removing the old storyboard

You said drop it all. The footprint (grep): `project.storyboard` with `{ brief, shots, board, log }`, `core/storyboard.ts`
(162 lines), `editor/storyActions.ts` (247), `server/storyApi.ts` (191), the director prompts in `server/ai.ts`, ~20 editor
files that import something from them. The old `story` mode is already out of the stage list (`MODES` has no `story`); what is
left is data and plumbing. Most of it can go, but **four things hang on it and must be moved first**:

1. **The Plan's default board is stored at `project.storyboard.board`** (34 references in 16 files; the history scope `story`
   "Main board" is keyed on `storyboard`). Deleting `storyboard` would delete every project's main Plan board. It has to be
   **migrated** to a new home (for example `project.plan.main`) with a loader that moves old projects on open, before anything else
   is removed. This is the single risky step.
2. **`brief.lyrics`**: the lyrics text saved with the project, used by Lyrics → Whisper alignment when there is no sheet
   (`lyricsActions`, `daw/lyrics.ts`, `DawScreen`), and kept in step with the sheet (`history/scopes.ts`, `lyrics/actions.ts`).
   Keep it as a plain project field (`project.lyricsText`) or drop the no-sheet path?
3. **`brief.prompt` and `brief.style`**: the "director brief and look" fed to the `brief` builtin of skills (`core/skills.ts`)
   and the AI context. Still wanted as project-wide context? If yes it moves (e.g. `project.look`); if no, the builtin goes.
4. **Stock footage.** `refMediaId`, `refKey`, `mediaRef`, `streamedMedia` live in `core/storyboard.ts` but serve the **Media
   stage's stock browser** (Pexels / Pixabay / Mixkit downloads). The shot-list picks (`shots[].candidates`) go; the stock browser
   and its remote stand-ins must stay (`withStreamed` reads shots today: it would read an explicit list of streamed picks
   instead). Confirm stock browsing is staying.

Removal is **its own change, done first (phase SB-R)**, with a project-open migration, so the new work lands on a clean base:

| Step | |
|---|---|
| 1 | Move `board` to its new home + migrate on open (old key read once, written new, old key deleted); update the 16 files; scope `story` → `plan` main |
| 2 | Move the keepers from 2–4 (or drop them) |
| 3 | Delete `shots`, `log`, the shot-list AI (`server/storyApi.ts`, `storyActions.ts`, director prompts in `server/ai.ts`, the `story` route in `server/manager.html`, `matchShot` pieces that belong to it), `buildLayers` and `Shot` |
| 4 | Move the stock helpers to `core/stock.ts`; delete `core/storyboard.ts` |
| 5 | Docs: `design/architecture.md` (the stages table row `story`), `design/plan.md`, `docs/project-manager.md`, memory notes that mention it |
| Test | Open every existing project (copies): the main board identical, lyrics alignment works, stock browser works, typecheck; a project saved by the new code opens in the old one? (No; no backwards compatibility needed, per the standing rule, but unknown data must never crash the editor.) |

---

## 10. Phases

**Status:** SB-R, SB0, SB1, SB2, SB3 and SB4 are built, tested and landed (SB3: Pictures track — paste, OS file drop, notes-card drop, thumbnails, anchors by clip id (`Layer.anchor`), `Layer.card`; `core/storyboardPics.ts`). One dialogue clip per line, with a time per word, also landed (see `design/script.md`). SB1/SB2: the comp (`Comp.kind: 'storyboard'`, tracks Scenes / Action / Dialogue, `dialogue` and `block` generators, `Layer.script` links, sync by word delta in `core/storyboardComp.ts`) and the vertical timeline in the Script stage (`editor/script/Storyboard.tsx`, pure ops in `core/storyboardOps.ts`); see `design/script.md` "Storyboard". Open questions R1–R9 were taken at the recommended defaults. SB4 = the preview dock (no mp4 export: Render does it). Next: SB5 registry side/pace, SRT, agent tools, versions carrying the comp.
SB-R decisions that differ from §9's first draft: the default board is `plan.main` (a `{ board }` like a PlanBoard); the
director brief and look become two note cards on it; stock cards become note cards ("stock clip · by author · tags");
`brief.lyrics` is dropped when the project has a lyric sheet, and becomes the sheet when it has none; the shot list and the
log are dropped (the first save keeps the old file whole as `_phantasma/mv.project.before-storyboard-removal.json`);
downloads already in `stock/` stay media; `server/storyApi.ts` became `server/routes.ts` (`/api/llm/status`, `/api/llm/cards`);
the retired `brief` skill built-in is ignored by skills that still list it. SB0: `core/storyboard.ts` and the time column
(Script stage → **Time**).

| Phase | Content |
|---|---|
| **SB-R** | §9: remove the old storyboard, migrate the main board and the keepers. Nothing new visible. |
| **SB0** | The seeding and estimate, pure and tested (`core/storyboard.ts`: estimate, scene / action / dialogue extraction from a script, word delta, ripple), plus a **read-only** estimated time column beside the text. Validates the estimate and the follow layout on real scripts before any comp exists. |
| **SB1** | The comp: `Comp.kind`, the `block` and `dialogue` generators, seeding into a comp, the script-to-comp sync (text → words delta → clips; speaker / colour changes), the comp visible in Edit. No vertical UI yet: edit timing in Edit. |
| **SB2** | The vertical timeline: tracks, time column, move / trim / split / ripple, scene and action editing, typed time, follow-scroll, resizable tracks. |
| **SB3** | Pictures: drop from notes, paste, thumbnails, anchors, `card` link. |
| **SB4** | Preview dock and mp4 export of a storyboard comp (silent). Starts with the spike "does the player run a comp with no song". |
| **SB5** | Registry `side` / `pace`, SRT export (dialogue timing for free), agent tools, version handling (R6), FCPXML decisions. |

SB-R can be done in parallel to nothing else: it touches the Plan's storage, so it goes first and alone.

---

## 11. What I still need from you

**R1. Action blocks.** Confirm: an action block has a duration (initially seeded from the reading estimate, then yours); text
edits never change it; dialogue may overlap it; the timeline can eat into it. And when a ripple needs room it **first shrinks
the next action block** before growing the scene. Yes?

**R2. Scene as a parent.** Moving a scene moves what is in it (dialogue, action, anchored pictures, free pictures that start
inside it?); dragging its end adds trailing space only. Free pictures: move with the scene or stay at their time?

**R3. Dialogue granularity.** One `dialogue` clip per line (my §2 correction). Per-word times stored only when hand-edited.
Agreed?

**R4. Old storyboard keepers (§9).** (a) `brief.lyrics`: keep as `project.lyricsText`, or drop the no-sheet alignment path?
(b) `brief.prompt` / `brief.style`: keep as project-wide AI context, or drop (and the `brief` skill builtin)? (c) Stock
footage browsing in Media stays? (d) Where should the Plan's main board live? I'd name it `plan.main` unless you prefer
something else.

**R5. Ripple default behaviour.** A deleted dialogue line closes its gap in ripple mode. OK? And a **line the script gains
in the middle of a scene** is estimated and pushes the rest. OK?

**R6. Script versions.** Do saved script versions also carry the storyboard comp (so loading one restores both), or stay
script-only and re-adapt by word delta? Recommendation: carry the comp, since timing is now user data too.

**R7. Standalone mp4.** A silent mp4 for review is fine, or should a storyboard optionally render with something audible
(a click track, or later TTS)? v1 silent.

**R8. Vertical timeline implementation.** I plan a new vertical component sharing pure ops with the Edit timeline, rather than
generalising `Timeline.tsx` (§6). If you'd rather have one timeline component with an axis flag and accept the rewrite risk, say
so now.

**R9. The seeded pause lengths and reading rate** (2.6 w/s speech, 4 w/s action, 0.4 / 0.6 s pauses): fine as defaults?

With R1 to R4 answered I would start with **SB-R** as a separate, reviewable change, then SB0.
