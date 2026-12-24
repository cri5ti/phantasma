# Script stage — refined idea

Refines [scripts.md](scripts.md) against how phantasma already works and against industry practice. It is a proposal,
not a spec: once decided it moves to `design/script.md` (one spec per stage, `design/README.md`).

Revision 2: **a script is a folder of files, one per scene**, with an index; **everything has a stable id** (scenes,
chapters, characters, locations, links) so renames are cheap; a typographic look per element; and **script references
can be pasted onto Plan boards** and used in generation.

## 0. What changed from the rough idea

| Rough idea | Here |
|---|---|
| "proper text editor, Monaco / Atom / …" | **CodeMirror 6.** Monaco is a code editor (5 MB+, workers, no prose typography). Atom is archived. ProseMirror/Tiptap is the real alternative; §3.1 says why CM6 wins here. |
| `/location`, `/character`, `/scene`, `/plot` commands | `/plot` is dropped for now. The rest are kept, but they insert **Fountain elements** (the industry plain-text screenplay format), and the same `/` menu also lists the user's **skills** (`/video_gen`, …) that already exist. |
| Characters and locations sections | A **registry of entities with stable ids**, detected from the text, each optionally linked to a **Plan card** (`@mara`) holding the description and reference pictures. Rename = change the registry, the text follows. |
| Chapter sidebar | An **outline** of chapters and scenes (stable ids, one file per scene). In a music video a chapter is usually a **song section**, so a node can be bound to a Plan timeline section and shows its time range. |
| Planner board on the right, notes linked to words, in sync | A real **Plan board** (`PlanCanvas`) beside the text; each link is an **anchor** inside one scene that survives edits (§3.4). Same cards, tags, `@names` and generation as the Plan stage. |
| cmd+k jump menu | New, app-wide (none exists yet): scenes, characters, locations, notes, boards, stages. |
| (not in the rough idea) | **Script references on Plan boards**: copy a scene or a passage, paste it as a live reference card, use it in prompts (§5). |

Industry term mapping, so the UI uses the words writers expect:

| Term | Meaning | Here |
|---|---|---|
| **Scene heading / slugline** | `INT. KITCHEN - NIGHT` | starts a scene node; its location feeds the registry |
| **Action** | description of what we see | plain paragraphs (a prose treatment is just action) |
| **Character cue**, **dialogue**, **parenthetical**, **extension** (V.O., O.S.) | speech | `/character`; cues feed the registry |
| **Transition**, **super / title**, **montage** | `CUT TO:`, on-screen text | Fountain `>` lines |
| **Act / sequence / chapter** | outline level above scenes | chapter nodes (Fountain `#`, `##`) |
| **Synopsis / beat** | one line summarising a scene or chapter | Fountain `=` lines, shown on outline hover |
| **Note** | writer's remark | Fountain `[[note]]` inline (stays in the text) |
| **Scene number** | `12`, locked on a shooting script | shown from order; stored only when the script is locked (later) |
| **Treatment** | prose pitch of the video | a script with chapters and action only |
| **Two-column A/V script** | video left, audio right; the music-video / ad format | export view (§7), not the editing format |
| **Shot list / storyboard** | per-shot breakdown | the Plan stage (§5) |
| **Story bible** | characters, locations, rules | the bible board (§3.5) |

## 1. Purpose and place in the pipeline

Today the order is lyrics → plan → edit. Narrative ideas (who, where, what happens) live scattered across Plan cards.
The Script stage is **where the story is written as text**, tied to the song's clock, and from where shots are drawn:

```
Lyrics sheet ─┐
Song / cues  ─┼─► Script (prose + screenplay text, bound to song sections) ─► Plan (shots, prompts, @cards) ─► Edit
Plan cards  ──┘          ▲ notes, characters, locations are Plan cards, linked to the words
```

`Mode = 'script'` goes after `lyrics` in `MODES` (`src/editor/store.ts`), the two writing stages side by side;
a `STAGES` entry in `TopBar.tsx` and a `{mode==='script' ? <ScriptScreen/> : null}` in `App.tsx` (add it to the
"stage owns its keys" checks at `App.tsx:204,420,522`, as `lyrics`/`wave` are).

## 2. Screen

```
┌ header: script ▾, words · pages · est. screen time, look ▾, versions, AI, history ──────────────────────────────┐
├ outline ┬──────────────── text canvas (centre) ─────────────────┬─ ruler ─┬──────── notes board ───────────────┤
│ chapters│  VERSE 2                              0:48 – 1:12     │ 0:48    │  Plan canvas, board "Script notes"  │
│ ticks   │  Mara finds the letter                                │ ▎lyric  │  cards, frames, @names, generate    │
│ (hover: │ ▌INT. KITCHEN · NIGHT                 ☾               │ ▎lines  │  ╌╌ link lines to the anchored words │
│ detail) │  Mara stands at the sink…                [note card]──┼─────────┼─►                                   │
│ ─────── │         M A R A  (whispering)                         │         │                                     │
│ Cast    │       │ He never said that.                           │         │                                     │
│ Places  │                                                       │         │                                     │
└─────────┴───────────────────────────────────────────────────────┴─────────┴─────────────────────────────────────┘
```

- **Outline** (left, collapsible): one tick per chapter or scene, tick length ∝ text length (like the Claude document
  outline in the rough idea). Hover shows title + synopsis (`=` line) + time range if bound. Under it **Cast**
  (characters) and **Places** (locations), plus any other entity kinds the user added (§3.5). Click = jump; drag a
  tick = move that scene or chapter (ids are kept); drag one onto a Plan board = reference (§5).
- **Text canvas** (centre): one continuous column. Every scene is a separate file on disk, but the editor shows them
  as one document (§3.1). Typography per element (§3.7). Everything is typed; there is no toolbar beyond the header.
- **Ruler** (thin gutter): when chapters are bound to the song, the song's **lyric lines and cues** for the visible
  time range sit beside the text (read-only, from `project.lyrics` / the sheet). Absent when nothing is bound.
- **Notes board** (right, resizable, hideable; the rough idea's "planner surface"): a normal Plan board embedded with
  `PlanCanvas` (§3.3). Anchored cards draw a connector to their words; out of view it folds into a dot like Plan links
  already do. A **Follow** toggle keeps the cards anchored to the visible text in view as you scroll the document.
- **cmd/ctrl+K** (§6): jump anywhere.
- Layout follows the lyrics stage: `usePersistedSize('script-outline' | 'script-notes')`, splitters, localStorage state in
  `script/state.ts`; CSS scoped under `.scriptscreen`, classes prefixed `sc-` (architecture rule 4).

## 3. Decisions

### 3.1 Editor engine: CodeMirror 6, over plain Fountain text

The text stays **strings** (Fountain 1.1 superset). The editor decorates it.

| | CodeMirror 6 | ProseMirror / Tiptap | Monaco |
|---|---|---|---|
| Document model | plain text | typed node tree (JSON) | plain text |
| Position mapping for anchors | `ChangeSet.mapPos`, built in | `Mapping`, built in | decorations only |
| Inline widgets, slash menu, undo, find | yes (`WidgetType`, `autocompletion`, `history`, `search`) | yes | yes, code-oriented |
| Size | ~150–250 KB, modular | ~200 KB + Tiptap | 5 MB+, web workers |
| Prose / screenplay look | line decorations + CSS | native, easiest WYSIWYG | poor |
| Fit with phantasma | text round-trips as files, an AI addresses it by id and range, diffs and versions are string diffs | JSON ↔ text conversion everywhere | — |

Why CM6: everything else in the project is plain data an AI tool can read and write (`planTools`, `sheetToText`); a
string is the cheapest thing to snapshot, diff, export, hand to a model and `git diff`. Screenplay layout is CSS on
per-line classes, no node schema needed. If real pagination ever matters it is a read-only **page view** for printing
(§7), not the editing view. Cost: the first third-party UI dependency beyond React — add
`@codemirror/{state,view,commands,language,autocomplete,search}` and a hand-written Fountain `StreamLanguage`.
Check vite bundling in `npm start` early (phase 0).

**One editor document, many files.** The editor opens all scenes as **one** CM6 document so selection, find, undo and
scrolling cross scene boundaries. Each node's start is tracked by a state field of mapped markers (id → position,
exactly the machinery anchors use, §3.4):

- typing a new scene heading inside a scene **splits** it: the earlier part keeps its id, the new part gets a new one;
- deleting a heading **merges** the scene into the one before; the lost id is remembered as merged, so links and Plan
  references to it keep resolving (to the surviving scene, at the same words);
- moving a whole scene is done in the outline (or Alt+Shift+↑/↓), which keeps the id; cut and paste of a scene's text
  carries the ids on a custom clipboard flavour, like Plan cards do, so the id survives; text pasted from elsewhere
  gets new ids.

Elements are recognised by a small pure parser, `core/fountain.ts` (no DOM), used by the editor (decorations, outline,
registry), the server (export) and the AI tools alike: `parseNode(text) → { elements[], title, synopsis, cues, location,
timeOfDay, mentions }`, memoised per node text (architecture rule 3: analysis is memoised per identity).

### 3.2 Storage: a folder of files, one per scene

The script is **not** in `mv.project.json`. It is user content, so it lives outside `_phantasma/`, commit-worthy:

```
<project>/script/                 ONE current script per project; versions are snapshots of it (§8), as in the lyrics library
  script.json              the index: structure, registry, links, bindings — small, no prose (see below)
  n/<node-id>.fountain     the text of one chapter or scene (heading line included)
  .trash/                  files of deleted nodes (nothing is ever removed by the app)
```

- A **node** is a chapter (`# Title`, plus the prose before its first scene) or a scene (`INT. …` heading to the next
  heading). The index lists nodes **flat, in order**, each with `{ id, kind, level }` — hierarchy is derived from levels
  as in Fountain (`#`, `##`; scenes belong to the chapter above), so moving a chapter with its scenes is moving a slice.
- **Identity and structure are stored; everything derived is parsed.** The index keeps ids, order, level, bindings
  (song section / time), the entity registry and the links. Titles, synopses, cast per scene, location, word counts
  are parsed from the files and memoised, so an edited or git-merged file can never leave a stale index
  (`script/` is safe to hand-edit; the app re-derives).
- **Why per scene** (the reason for this change):
  - typing writes one small file, not the whole project (the project file is rewritten whole every 700 ms today);
  - moving, splitting, versioning and AI-editing are per scene: ids as file names make reordering an index change;
  - **paging**: a model reads and rewrites one scene (hash-checked), never the whole manuscript, and the person
    typing in scene 3 doesn't conflict with an agent editing scene 7;
  - diffs, `git log` and "restore this scene" are per scene.
- **ids**: short, prefixed, random, never reused: `ch_k3f9a2x1`, `sc_…`, `chr_…`, `loc_…`, `ent_…`, `ln_…` (`uid`
  from `core/project.ts`). A merged or deleted id stays in the index (`merged: { old → new }`, `.trash/`), so references
  never point at nothing silently.
- **Server**: `server/scriptApi.ts`, mounted in `projectApi.ts` next to `morphApi`:
  `GET /api/script` (index + all node texts in one round trip; lazy per node if a
  manuscript gets huge) · `PUT …/script.json` · `PUT …/n/<node>` · `DELETE …/n/<node>` (→ `.trash/`). Writes are atomic
  renames, carry `If-Match` (content hash), and keep rolling backups under `_phantasma/backups/script/` (changed nodes,
  at most one per minute, 40 kept) — the same policy as the project file.
- **Conflicts** are detected, not overwritten: the page checks the revision on window focus; a node changed on disk
  (git checkout, an external editor, a second tab) asks *reload / keep mine / keep both*. This is the improvement over
  the project JSON, where an open tab silently overwrites outside edits.
- **No pointer in the project file.** The script is whatever is in `script/`. What crosses over is by id: the notes
  board (`plan.boards[]`, id kept in the index) and Plan reference cards (§5) name script ids; either side can dangle
  and degrades gracefully ("scene not found").
- **Import / export**: `.fountain` (assembled from the nodes; import splits at scene headings and assigns ids) is the
  interchange format Highland, Fade In, WriterDuet, Arc Studio and Betterwrite read. Markdown for prose; FDX and PDF
  are export-only, later.

**Undo and history without `store.edit`.** The project is an immer document with one action log; the script is a
second document, as the Morph editor already is (its own undo, files under `morph/`). Therefore:

- text undo is CM6's `history()`, inside the stage, fine-grained across scenes;
- structure edits (reorder, bind, rename, merge, registry, links) go through `ScriptDoc.edit(fn, { label, merge })` in
  `src/editor/script/doc.ts`: an immer document with its own action log, debounced saves (700 ms) of only the changed
  files, and `Ctrl+Z` routed to it while the Script stage is open (the stage already owns its keys);
- the History panel gets a `script` scope whose actions come from that log. This needs one small extension of
  `design/history.md`: a scope may take its action list from an **external log** (`Scope.external: { actions, jump }`)
  instead of project keys; snapshots need nothing (they are already files, `history/script/<id>.json`, the whole
  script: index + texts);
- an operation that also changes the project (making a bible card, sending shots to Plan, renaming the card of an entity)
  is **two steps**, one in each log, both labelled ("Rename ‘Mara’ → ‘Maya’" / "Rename card @mara"). Undoing one side
  leaves the other consistent because they refer to each other by id.

### 3.3 The notes board is a Plan board

Creating the script also creates `plan.boards[{ id: 'script-notes', name: 'Script · notes' }]` and records its id in the
index. It is an ordinary board: it appears in the Plan stage's side tree, supports frames, pages, `#tags`, `@names`,
pictures, links, generation, skills and the plan AI. No second card system. Embedding is `<PlanCanvas boardId slot trail />`
as in `PlanScreen.tsx`, plus a script layer that draws the anchor connectors from `script.json → links`.

Making a note from the text: select words → `Alt+Enter` (or `/note`, or right-click → *Note card*) creates a card on the
notes board with the selection quoted in its first line and a link anchored to it. Existing cards are anchored by
dragging a card onto text or *Link to selection…* in the card's right-click menu.

### 3.4 Anchors that stay in sync

A link is a range **inside one node's text** with a target:

```ts
interface ScriptLink {
  id: string;
  node: string;                          // the scene / chapter holding the words
  from: number; to: number;              // offsets within that node's text — truth while the editor is open
  exact: string; prefix: string; suffix: string;   // 24-char context: the W3C Web Annotation "TextQuoteSelector"
  target:
    | { t: 'card'; board: string; id: string }     // a note card
    | { t: 'quote' }                               // a Plan reference card quotes this passage (§5)
    | { t: 'cue'; id: string }
    | { t: 'time'; start: number; end: number };
  orphan?: boolean;
}
```

- **While editing**: every CM6 transaction maps `from`/`to` through its `ChangeSet` (`mapPos`, right association so
  typing at an edge neither swallows nor drops the anchor). Exact, free, no diffing.
- **Persisted** with quote and context. **On load, and when a node changes from outside the editor** (an AI tool, a
  loaded version, a git merge): check `text.slice(from,to) === exact`; else search that node for `exact` using
  `prefix`/`suffix`; else mark `orphan` — the card stays, its connector turns dashed, the card menu offers
  *Re-attach to selection*. A note is never deleted because a sentence changed (lyrics tags are dropped when their text is
  gone, `rebaseTag`; notes are worth more). Because offsets are per node, re-resolving only searches one scene.
- A link points **from** the script **to** cards, not the reverse: `BoardItem` is untouched, copying a card to another
  board doesn't break anchors, and deleting a card just drops its link.
- Unknown or malformed `links` in a file are skipped, never thrown on (memory: unknown project data must not crash the editor).

### 3.5 The registry: characters, locations and the rest, with stable ids

```ts
interface Entity {
  id: string;                  // chr_… / loc_… / ent_… — what everything else refers to
  kind: string;                // 'character' | 'location' | user kinds: prop, vehicle, costume, …
  name: string;                // as displayed and written (CAPS where Fountain wants them)
  aliases: string[];           // MARA (V.O.) → extension handled by the parser; YOUNG MARA, MAYA's mother …
  color?: string;              // else derived from the id: stable, shared by text, outline, cards
  card?: { board: string; id: string };   // the Plan card that describes it and carries reference pictures
}
```

- **Detected, not typed into a form.** `parseNode` yields character cues (uppercase line before dialogue, `@Name` forced
  cue, minus extensions) and locations from headings (`INT./EXT./EST./I/E`, `LOCATION - TIME`). Other kinds are
  recognised by whole-word match of their name/aliases in action text. Names not in the registry are **registered
  automatically when the line is left** (decided: no prompt while writing) (a new entity with a new id, "new" dot in the list); a typo is fixed by **merge** (A into B:
  A's name becomes an alias, A's id goes to `merged`, so anything that pointed at A still resolves).
- **Text refers by name, the registry by id, and the parser joins them.** The cue `MARA` in a scene file is plain
  Fountain (so the files stay readable and portable); the entity `chr_ab12` is what links, cards, colours, counts and
  Plan references use. Putting ids *in* the text (`{chr_ab12}`) would make renames trivial but ruin the `.fountain`
  interchange and hand editing — rejected; renaming rewrites the text instead, mechanically (next point).
- **Rename = one operation.** `renameEntity(id, name)`: updates the registry, rewrites every cue and heading that matches
  the old name or an alias (a parsed element, so it is exact), shows a **preview list of prose mentions** ("MARA" in
  17 action lines — checkboxes, default on for whole-word case-matching), and offers to rename the linked Plan card.
  It is one `ScriptDoc` step touching many files; renaming a chapter or scene is editing its heading from the outline.
  Links and Plan references are unaffected because they are by id and by range.
- **Bound to a card.** *Make card* puts a card titled `@mara` (tag `#character` / `#location`) in a frame on a **bible
  board** — a plain Plan board with `global: true` (`PlanBoard.global`) so `@mara` resolves from every board and prompt.
  The repo's rule is that gen models have no memory: recurring people and places go in shared `@cards` with reference
  pictures, never "same as before" (memory: prompts use @cards). The script is where the cast is *defined*; the Plan
  stage is where it is *generated and used*. The Plan UI has "cards and tags only, no kinds": `#character` / `#location` are
  just how the sidebar finds them, and `BoardItem.kind` values `character | location | shot` stay unused.
- Per-scene facts the lists show (parsed, not stored): lines of dialogue, scenes it is in, first appearance.

### 3.6 Syntax collisions to settle (the real trap)

Fountain and the Plan card markup use the same characters:

| Char | Fountain | Plan (`cardMarkdown`, `planNames`) | Decision |
|---|---|---|---|
| `#` | chapter heading at line start | `#tag` | In the **script files** only Fountain applies. Cards keep tags. |
| `@` | forced character cue at line start | `@name` references a card | Script text does not resolve `@`; names resolve through the registry. On export `@` stays Fountain's. |
| `[[ ]]` | inline note | `[[Card title]]` link | Script `[[…]]` is a note in text (margin chip, kept in the export). Links to cards are `ScriptLink`s, not text. |
| `/` at line start | — | `/skill` | One shared `/` menu in the script editor: built-ins first, then skills (reuse `complete.tsx` / `core/skills.ts: slashAt`). |
| `~` | lyrics line | — | Use it: `/lyrics` inserts the bound chapter's lyrics as `~` lines. |

Each separation is by *where the text lives* (script file vs card), so neither parser changes.

### 3.7 How it looks: a typographic style per element

Per-element line classes and marks from `parseNode`, as CM6 `Decoration.line` / `.mark` / `WidgetType`s, styled by CSS
variables (`.scriptscreen`, `sc-` classes). Colours per entity come from its id (or `color`), the same in text, outline,
Cast list and cards.

| Element | Look |
|---|---|
| **Chapter heading** (`#`) | large display type, small caps, hairline rule, a **time chip** (`0:48 – 1:12`) when bound; synopsis under it |
| **Scene heading** | bold caps, wide tracking, a left **location-coloured bar** for the whole scene, an `INT` / `EXT` badge, a time-of-day glyph (☀ ☾ dawn / dusk), a faint wash tinted by time of day on the heading line only |
| **Action** | the reading font, full measure |
| **Character cue** | letter-spaced caps in the character's colour, centred or indented per look; extension `(V.O.)` small and dim; an **unregistered** name has a dotted amber underline with *Add* / *Merge into…* |
| **Dialogue** | proportional font, narrower measure, a thin left rule in the speaker's colour; parenthetical italic and dim |
| **Entity mentions in action** | underline in the entity's colour; hover = its card's tiny picture and description (same hover as `@names` on cards) |
| **Transition / super** | right-aligned small caps / centred display |
| **Synopsis `=`, notes `[[…]]`** | dim italic small; notes as a highlighter-yellow chip (a note with a note card shows a link glyph) |
| **Lyrics `~`** | italic, a ♪ in the gutter, a cool tint — the song's words must not be mistaken for dialogue |
| **Orphaned link** | dashed underline on the old place, if it still exists |

Looks (header → *look ▾*, persisted per browser): **Screenplay** (monospaced Courier-style, authentic 12 pt rhythm, for
people who think in pages), **Modern** (display + sans headings, serif dialogue, the colours above; default),
**Prose** (a treatment or story: serif body, calm headings, no cue indentation). Fonts are **system stacks by default**
(no network fetches, architecture rule 9); if the defaults aren't good enough, ship a small set of OFL fonts under
`src/editor/fonts/` (licence file alongside) — decide in phase 0 after seeing it.

## 4. Slash commands (the rough idea's `/command`)

Typed at a line start; each is an editor action (one undo step), not a mode. A menu shows them with the element's own
preview; Tab/Enter accepts. Built-ins (small on purpose):

| Command | Inserts / does |
|---|---|
| `/scene` | scene heading skeleton `INT. ` with autocomplete from known locations and times |
| `/character` | cue with autocomplete from the registry; Enter continues to dialogue, then back to action (Final Draft / Highland cycle) |
| `/location` | opens the Places list; inserts the chosen heading |
| `/chapter` | `# TITLE`, with *bind to a song section…* from the Plan timeline |
| `/beat` | `= one-line synopsis` |
| `/note` | `[[…]]`, or a note card anchored to the selection |
| `/transition`, `/title` | `CUT TO:`, a super |
| `/lyrics` | `~` lines of the lyrics in the bound chapter (from `project.lyrics` or the sheet) |
| `/` + a skill name | runs the skill on the selection (or the scene): `/video_gen` etc. Output lands as proposed text or cards (§7) |

## 5. Links to the rest of phantasma

### 5.1 Script references on Plan boards (copy / paste for generation)

A Plan card can **stand for part of the script**, the same way a pasted card already stands for another card
(`kind: 'ref'`, `ref: { board, id }`; sections dragged from the plan timeline already do it through the pseudo-board
`TIMELINE`, `SECTIONS_MIME`, `refTarget`, `sectionRefs`). Script refs add the pseudo-board **`script`**:

| What is copied | How | Reference target | The card shows |
|---|---|---|---|
| A **scene** or **chapter** | drag its outline tick onto a board (`SCRIPT_MIME`, like `SECTIONS_MIME`); or right-click → *Copy as reference*, then paste on a board | `ref: { board: 'script', id: <node id> }` | heading, synopsis, the action text (clamped, `h` as usual), cast and location chips, time range if bound. Live and read-only; double-click goes to the scene |
| A **passage** | select words in the script, Cmd/Ctrl+C (the clipboard carries the plain text and a `x-mv-script-ref` flavour); paste on a board | a `ScriptLink` with `target: { t: 'quote' }`, the card's `ref.id` is the link id | the quoted words; follows the text as it moves, orphaned (shown as such) if the words are gone |
| A **character / location** | drag from Cast / Places | a reference to the entity's **card** (made on the bible board if none yet) — the existing card mechanism, no new type | the card, with its pictures |

- **Paste asks, as it does now** (copy / reference / link, `Canvas.tsx` paste popup): **copy** pastes the words as an
  ordinary card with no tie to the script; **reference** keeps the tie. *Show as text snapshot* on a reference freezes it.
- **In prompts.** A script reference contributes to a shot's prompt (`composePrompt`, `plan_prepare_generation`, skills):
  its text **without the Fountain marks** (as `plainText` already strips markdown), with each mentioned entity that has
  a card written as its `@handle` so the existing `@name` resolution gathers that card's reference pictures — a scene
  that names Mara gives the model Mara's face. The reference can be titled (`@opening`) and then used as `@opening`.
- **Provenance and staleness.** The generation stores the prompt it was sent (`source.prompt`) and the node's text hash
  seen; the reference card shows a small *script changed since* mark when the hash differs. The script is never altered by
  a generation.
- **Touch points**: `core/plan.ts` (`refTarget`, a `scriptRef` sibling to `sectionRefs`, `SCRIPT_MIME`), `Canvas.tsx`
  (paste popup, drop handler), `CardView` (read-only `span`-style render), `core/planTools.ts` (`CARD_SPEC` gets
  `scene` / `quote` sources like `section`; `plan_get_board` prints a script ref with its text), `composePrompt`.
  `core/` stays pure: functions take the loaded script as an argument; the editor keeps it in
  `src/editor/script/registry.ts` (`useScript()`), loaded when the project opens (index + texts in one GET), so
  reference cards work with the Script stage closed.

### 5.2 The rest

- **Plan timeline.** A chapter bound to a plan section shows its time range in the outline and ruler. Gap list: song
  sections without script text, chapters without a song section. Binding is by section id, so renaming or moving the
  section keeps it.
- **Script → shots.** *Send to Plan* on a chapter or scene creates the **block** frame for that section on a board
  (`plan_add_cards` with `block`) and one card per action/dialogue beat in it, each mentioning `@mara`, `@kitchen`, each
  a passage reference (§5.1) so the shot stays tied to its words. It runs a `shot_list` starter skill with
  `context: [brief, lyrics, sections, script]`.
- **Skills.** `design/skills.md` gains `context: [script]` (the selection / scene and its cast); the same skills work on
  cards and in the script.
- **Lyrics stage.** `/lyrics` pulls lines; `~` lines are read-only copies (the sheet stays the source). The ruler reads
  `project.lyrics` / the sheet through `SheetClock`.
- **Edit stage.** Nothing direct: script → plan → footage as today. Reuses `project.cues`.
- **Generate.** Character/location cards are generated from the notes or bible board with the existing gateways and the
  usual price dialog. The script stage adds no generation path.

## 6. Navigation: cmd+K

New module `src/editor/palette/`, mounted once in `App.tsx`, not script-only: sources register per stage
(`registerPaletteSource(id, () => items)`). Script contributes chapters, scenes, characters, locations, other entities,
notes (cards on the notes board), plus *go to stage / board*. Fuzzy match on title and body, a line preview, Enter jumps
and focuses; prefix filters (`#` chapters, `@` characters, `!` locations — hint in the footer). Cmd/Ctrl+K is unused
today; add it to `Shortcuts.tsx` and `docs/shortcuts.md`.

## 7. AI (rule: every stage is drivable by its chat and any MCP agent)

Tool specs in `src/core/scriptTools.ts` (same shape as `waveTools.ts` / `planTools.ts`, pure, listed by `server/mcp.ts`
even with no editor open), run in the page by `src/editor/script/tools.ts`, registered in `mcpBridge.ts` (`TOOLS`) and
the in-editor chat (`agentTools`). **Everything is addressed by id**, so a call never depends on a line number:

- Read: `script_get_overview` (scripts, outline with ids, registry, bindings, the notes board id), `script_get_node`
  (one scene or chapter's text **and its hash**; long scripts are read scene by scene), `script_find` (text or element),
  `script_get_links`.
- Write (each one undo step, "Agent · …"): `script_edit_node` (replace a range or the whole node — **refused when
  `base_hash` is not the node's current hash**, so a stale edit never clobbers what the person just typed; per-node
  hashes mean edits to different scenes never conflict), `script_move_node`, `script_set_binding`, `script_add_link`,
  `script_rename_entity`, `script_merge_entities`, `script_make_cards`, `script_open` (show the person a place).
- **Propose, don't overwrite** for large rewrites: like lyrics (`propose_lines`), long AI text lands as a **proposal
  overlay** (diff in the editor, Accept / Reject), not directly in the document. Small structured edits (`/beat`, bind,
  note, rename) apply at once and are undoable. Nothing is sent to a generation without the person
  (`plan_prepare_generation` rules unchanged, approved-only references).
- Chat: a tab like Plan's `AIPanel` with the selection and the current scene as context; the loop is the generic one in
  `server/agent.ts`; a `/api/script/ai/*` sibling of `ideasChat.ts` only if the system prompt differs enough (it does:
  screenplay craft, "never invent a character not in the registry without saying so"). Logged via `AiLog`.
- `INSTRUCTIONS` in `server/mcp.ts` gets a short Script paragraph.

## 8. History, versions, persistence

- Action log and undo: §3.2 (`ScriptDoc`, own log, `script` scope in the History panel via an external log).
- **Snapshots** (versions): `history/script/<id>.json` = the index + all node texts; save, fork, compare (a per-scene text
  diff, the same engine as the lyrics library). Auto-snapshot "before AI: …" at the first accepted AI change after a turn.
  Because snapshots hold per-node text, *restore this scene from version X* is possible later without loading the rest.
- Open tab vs files: the page owns the script while it is open; outside tools use MCP, not the files — but a file changed
  on disk is detected and offered (§3.2), which the project JSON can't do.
- Stage UI preferences (outline open, notes width, look, follow, active script) via `usePersistedSize` and a `PERSIST`
  list in `script/state.ts`, always in try/catch.

## 9. Code map

| New | Role |
|---|---|
| `src/core/fountain.ts` | pure parser: elements, title, synopsis, cues, location, time of day, mentions; page / time estimate |
| `src/core/script.ts` | types (`ScriptIndex`, `Node`, `Entity`, `ScriptLink`), ids, tree slices, split / merge, `renameEntity`, merge, link remap / re-resolve, assemble / split for the editor, `.fountain` import / export, `resolveRef` |
| `src/core/scriptTools.ts` | tool specs (shared with the server) |
| `server/scriptApi.ts` | list / read / write index and nodes, `If-Match`, backups, `.trash/` |
| `src/editor/script/doc.ts`, `registry.ts` | `ScriptDoc` (load, `edit`, undo log, saves, conflicts); loaded scripts for the whole editor (`useScript`) |
| `src/editor/script/ScriptScreen.tsx` | layout, splitters |
| `src/editor/script/Editor.tsx` | CM6 view; `fountainLang.ts`, `decorations.ts` (the look, §3.7), `slash.ts`, `anchors.ts` (markers + links), `nodes.ts` (split / merge tracking) |
| `src/editor/script/Outline.tsx`, `Cast.tsx`, `Rename.tsx` | sidebar, registry lists, rename preview |
| `src/editor/script/Notes.tsx` | embeds `PlanCanvas`, connector layer, Follow |
| `src/editor/script/state.ts`, `tools.ts`, `script.css` | UI state, agent tools, scoped CSS (`sc-` prefix) |
| `src/editor/palette/*` | cmd+K |
| Touch | `core/types.ts` (**no** `Project.scripts`; `BoardItem.ref` already generic), `store.ts` (`Mode`), `TopBar.tsx`, `App.tsx`, `history/scopes.ts` + `core/history.ts` (external log), `core/plan.ts`, `plan/Canvas.tsx`, `core/planTools.ts`, `mcpBridge.ts`, `server/{projectApi,mcp}.ts`, `core/skills.ts`, docs: `docs/script.md`, `docs/README.md`, `docs/files.md` (project folder), `docs/shortcuts.md`, `design/script.md`, `design/architecture.md` §1 and §3 (project folder: add `script/`) |

## 10. Phases

0. **Spike — done** (§12): CM6 on Fountain with the §3.7 look, the `/` menu, node tracking over several nodes, bundling and
   key handling checked headlessly. Text is kept in memory only.
1. **Files + writing:** `scriptApi`, `ScriptDoc`, `core/fountain.ts`, outline, registry with rename / merge, `.fountain`
   import / export, History scope + snapshots, docs. Usable as a writer's tool alone.
2. **Notes board + anchors:** embedded `PlanCanvas`, note cards, `ScriptLink` mapping / orphans, connectors, Follow.
3. **Plan references + song binding:** script refs (scene, passage, cast), prompt composition with `@handles`, staleness
   mark; bind chapters to the plan timeline, ruler, `/lyrics`, *Send to Plan*, `shot_list`, `script` skill context.
4. **AI + MCP:** tool specs, proposal overlay, chat tab, MCP instructions, cmd+K sources.
5. Later: A/V two-column export, PDF, FDX, per-scene status, revision colours (white → blue → pink), locked scene
   numbers (A-scenes — stable ids are what make this possible), restore a single scene from a version.

## 11. Decisions taken, risks and open questions

Decided: `/plot` is dropped for now; **one current script per project**, with versions (snapshots) like the lyrics
library; characters, locations and other entities are **registered automatically when the line is left**, typos are
fixed with *merge*.

- **First big dependency**: CM6 adds ~200 KB and its own CSS; style it with the app's variables, test undo / focus
  with the global key handlers.
- **Id continuity in free text editing** is the subtle part of "one editor, many files": splitting, merging and pasting
  scenes must keep ids sensible (§3.1). Cut-and-paste across scripts or from other apps gets new ids by design.
- **Two undo stacks** (CM6 text, `ScriptDoc` structure) plus the project's. Same compromise as the lyrics textarea and
  Morph; the History panel shows the structural actions, text edits appear as "Edit scene 4".
- **Extending history** with an external log (§3.2) touches `design/history.md` — the one place this stage changes an
  existing mechanism. Fallback: a stage-local history popover (what Morph does).
- **Many small files**: a 150-scene script is 150 files; fine for the filesystem and git, but copying a project must
  bring `script/` with it (add to `docs/files.md`, the project manager's copy, and any `.gitignore` guidance).
- **Pagination / page count** are estimates (no layout engine); label them so.
- Should the A/V two-column view be editable (a table over the same nodes) or export-only? Export-only is cheap.
- Cue detection relies on uppercase; non-Latin scripts need the explicit `@` forced cue and aliases (same trap as the
  English-only lyrics metrics).
- Which of **Highland / Arc Studio / WriterDuet** habits to follow when they differ (Tab cycles elements; Shift+Enter in
  dialogue)? Final Draft behaviour is the default proposed here.

## 12. Phase 0 result

Built (new files; wired into the editor as the **Script** stage, after Lyrics, lazy-loaded):

| File | What it is |
|---|---|
| `src/core/fountain.ts` | pure Fountain classifier (`classify`, `parseHeading`, `detect`, `hueOf`) |
| `src/core/script.ts` | `splitNodes` / `assemble` (spike subset of §9) |
| `src/editor/script/nodes.ts` | the node field: ids follow their text through typing, splitting, merging, moving; ghosts hand an id back when a heading is retyped |
| `src/editor/script/look.ts`, `script.css` | the per-element look (§3.7): three looks (Modern, Screenplay, Prose), colour per place and per character, time-of-day marks, note chips, mentions |
| `src/editor/script/slash.ts` | the `/` menu: scene, character, chapter, beat, note, transition, title, lyrics |
| `src/editor/script/ScriptScreen.tsx`, `sample.ts` | the screen: outline with stable ids and move buttons, Cast and Places detected from the text, a sample treatment |
| Touched | `store.ts` (`Mode`), `TopBar.tsx`, `styles.css`, `Shortcuts.tsx`, `App.tsx` (lazy import, key ownership, `?` no longer fires while typing in an editable element), `vite.config.ts` (CodeMirror pre-bundled), `package.json` (six `@codemirror/*` packages) |

Verified:
- **Pure** (esbuild-bundled node run): the classifier, split / assemble identity, and the node tracking — edit inside a
  heading, a blank line above a heading, typing a scene heading character by character (exactly one new id), deleting a
  heading (merges into the node before; `merged` records it), retyping it (the id comes back), deleting a whole scene
  (the next keeps its id), a preface node with no heading, moving scenes (also the last, with and without a trailing
  newline), pasting a copy of a scene (new id).
- **Headless Chrome** on a scratch server and a scratch copy of a project (never the live editor): the stage mounts,
  `?` and `h` are typed into the text (no shortcuts or history popup), the `/` menu opens and `/scene` inserts a
  heading with the placeholder selected, deleting and retyping a heading with the keyboard restores the same ids,
  Alt+Shift+↓ moves a scene with its id, an emptied script still works, Cmd+F finds, leaving the stage and coming back
  keeps text and ids, no page errors.

Findings that change the plan:
- **CM6 fits.** The stage is a lazy chunk, so the editor's boot is unchanged; the six packages are pre-bundled through
  `optimizeDeps.include`. The app's global key handling needed small changes (the Touched row).
- **Ids are tracked by position, not stored in the text.** A node starts at its heading line; the rules in `nodes.ts` hold
  under typing. Known limit: cut and paste of scene text gets new ids (the clipboard flavour that carries ids is not
  built); moves by the outline or Alt+Shift+↑/↓ keep them.
- A scene heading in Fountain needs a blank line above it. Moving the last scene had to keep that blank line (`moveNode`
  does); the file writer in phase 1 must keep it too.
- Global Ctrl+Z and the `h` history key are not routed to the Script stage yet (its undo is CM6's); that is the history
  extension of §3.2, phase 1.
- Not looked at yet: performance on a dense script (the decorations rebuild on every change — fine at a few hundred
  lines, measure at 100+ pages), IME / spellcheck behaviour, and a light theme (the app is dark).

### Phase 0, second round (after first use)

Reported: arrow keys jumped around, labels could not be renamed where they stand, no vertical scroll. Reproduced headlessly
before fixing:
- **No scroll, jumping arrows — one cause.** CodeMirror sets `position: relative !important` on `.cm-editor`, so the
  `position: absolute; inset: 0` I gave it lost: the editor grew to its content height (2331 px in an 848 px pane) and
  nothing scrolled. Vertical `margin` on `.cm-line`s (chapters) also breaks its cursor movement (the gap belongs to no
  line). Fixed with `position: absolute !important` and padding instead of margins; checked: 70 presses of ↓ and ↑ move
  one line each (a wrapped line takes two).
- With the caret scrolled out of sight the first ↑ / ↓ now only scrolls it back into view (CodeMirror would otherwise move
  it from an estimated position and land lines away).
- **Rename where it stands** (`InlineEdit.tsx`, `core/script.ts: renameEdits / entityAt`): double-click a character in
  Cast, a place in Places, or a chapter / scene in the outline → a field in place (Enter applies, Esc keeps); **F2** with
  the caret on a cue name, a heading's location, or a character named in action → the same, at the caret, with the number
  of places it will change. A character rename rewrites its cues and its name in action, speech, lyrics and synopses (case
  kept: MARA / Mara / mara; notes untouched); a place rename rewrites its scene headings; a new name that already exists
  **merges** the two; one undo step; node ids are untouched. A scene renamed in the outline without INT / EXT becomes a
  forced heading (`.Name`) so it stays a node. Double-click the **INT / EXT** or **time-of-day** chip in a heading for a
  menu of choices.
- Until the registry has ids (phase 1) a name is the identity, so a rename also changes that character's colour (it comes
  from a hash of the name); the registry will pin colour to the id (§3.5).
- A forced heading's leading `.` is shown dim.

## Phases 1 and 2 — built

Spec of what exists now: `design/script.md`; user guide: `docs/script.md`.

- **Files (phase 1):** `script/script.json` + `script/n/<id>.fountain` through `server/scriptApi.ts` (revisions, 409 on a stale
  write, atomic writes, backups, `.trash/`). A new project gets a starter text. A damaged index is repaired on read (an
  unknown node file is appended, CRLF / BOM normalised). Leaving the stage saves at once.
- **Registry:** characters and places get ids when the caret leaves their line; lists show usage, dim the unused ones (✕
  removes); rename (list, outline, F2) changes registry and text in one undo step, a name that exists merges; colours come
  from the entity so a rename keeps them.
- **Versions:** the lyrics-style library (`history/script/`), "before loading / importing …" automatic snapshots.
  **Import / Export** `.fountain`.
- **Disk changes:** window focus compares revisions; a bar offers *Load the files* / *Keep mine*.
- **Notes board (phase 2):** the `Script · notes` Plan board embedded beside the text; ⌥↵ makes a card for the selected
  words and ties them; ⌥L ties the chosen card; dashed wires; click tied words → card; **Follow**; Links list (jump, show card,
  unlink, re-attach orphans).
- **Decisions taken while building:** a card drag between canvases is pointer-driven in Plan (no HTML5 drag), so the way to tie
  an existing card is *choose it, press ⌥L*; dropping a card dragged from the Plan side tree onto a word also ties it.
  Notes are off until the Notes button is pressed, so opening the stage never creates a board by itself.
- **Not done (phase 3+):** references on Plan boards, binding to the song, `/lyrics`, agent tools, ⌘K, history panel log.
- **Checked:** pure tests of the core, `curl` of every endpoint (incl. 409, bad id), headless Chrome on a scratch copy of a
  project: starter seed, registration, rename keeps the id, reload, versions (save / load / auto snapshot), outside edit
  banner, notes board, link follows typing, orphan, links list, import, damaged folder, leaving the stage mid-typing, F2.
  Not checked: very long scripts, light theme, IME, two tabs writing at once beyond the 409 path.
