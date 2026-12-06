<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo_white.svg">
    <img src="docs/logo_black.svg" alt="phantasma" width="300">
  </picture>
</p>

# phantasma user guide

Everything the editor can do, stage by stage. If you only want an overview, the [README](README.md) is shorter.
How the code is organised is in [design/](design/).

The screenshots come from a small example project, **Paper Lanterns**: a 2:20 song with six stems,
sixteen pictures and clips, a lyric sheet, a plan board and a 23-clip timeline. Wherever this guide says "for example",
it is that project. It is not part of the repository, but every step is something you can do with your own files.

## Contents

- [Getting started](#getting-started)
  - [What you need](#what-you-need)
  - [Install](#install)
  - [Run](#run)
  - [Project folders](#project-folders)
  - [Optional setup](#optional-setup)
  - [Command line](#command-line)
- [A first pass, start to finish](#a-first-pass-start-to-finish)
- [The project manager](#the-project-manager)
- [The window](#the-window)
- [Plan](#plan)
- [Lyrics](#lyrics)
- [DAW](#daw)
- [Media](#media)
- [Edit](#edit)
  - [The screen](#the-screen)
  - [Tracks and clips](#tracks-and-clips)
  - [The inspector](#the-inspector)
  - [Animation](#animation)
  - [Transitions](#transitions)
  - [Effects](#effects)
  - [Generators](#generators)
  - [Morphing](#morphing)
  - [Time remapping and slow motion](#time-remapping-and-slow-motion)
  - [Green screen](#green-screen)
  - [Compositions](#compositions)
  - [Camera, 3D and character layers](#camera-3d-and-character-layers)
  - [Other tools](#other-tools)
- [Render](#render)
- [History](#history)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Reference](#reference)
  - [Writing shaders](#writing-shaders)
  - [Adding a visualizer](#adding-a-visualizer)
  - [Files and formats](#files-and-formats)
  - [Code layout](#code-layout)
- [Credits and licence](#credits-and-licence)

---

## Getting started

### What you need

- [Node.js](https://nodejs.org/) 22 or newer
- [ffmpeg](https://ffmpeg.org/) on your PATH
- Python 3, available as `python`, with `librosa` (`pip install librosa`)

Everything else is optional: editing and rendering work without any account or API key.

### Install

```sh
git clone https://github.com/cri5ti/phantasma.git
cd phantasma
npm install
cp .env.example .env      # then add whichever keys you want
```

### Run

```sh
npm run manage
```

Open <http://localhost:5170>. That is the [project manager](#the-project-manager), and it starts an editor for each
project you open. To work on a single folder without the manager:

```sh
npm run edit -- ../my-video     # opens http://localhost:5190
```

> [!NOTE]
> On Windows use PowerShell. Remotion's compositor can fail to start from Git Bash.

### Project folders

A project is an ordinary folder. You never have to create the files inside it by hand, but you can:

```
my-video/
  song.wav              the track (optional if you start with lyrics)
  stems/                optional, one audio file per instrument
  footage/              pictures and clips, in any sub-folders
    stock/              stock downloads land here
    generated/          accepted AI results land here
  ideas/                pictures used on Plan boards
  shaders/  rigs/  skills/   your own shaders, character rigs and skills (all optional)
  mv.project.json       the whole edit: lyrics, plan, DAW session, timeline (written by the editor)
  _phantasma/           analysis, proxies, thumbnails, backups (generated, safe to delete)
  out/                  your renders
```

Footage is read from `footage/` and from any other folders you add in the [Media](#media) stage; those are saved in the
project. Sharing a project means sharing the folder (leave out `_phantasma/` if you like: it is rebuilt).

The first time a project opens, phantasma analyses the audio (loudness, bands, beats, sections) and builds small proxy
copies of the footage so scrubbing is fast. This can take a few minutes for a lot of 4K footage.

### Optional setup

#### API keys

Keys go in `.env`, either in the phantasma folder or in a project folder. Shell variables win over the file. Keys are
only read locally and sent to the provider they belong to. Never commit your `.env`.

| Key | What it switches on |
|---|---|
| `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` | AI help in Lyrics and Plan: chat, analysis, skills. Either one is enough; if the chosen provider has no key the other is used |
| `OPENAI_API_KEY` | Lyric transcription (`whisper-1`; override with `MV_TRANSCRIBE_MODEL`), and OpenAI image / text models in Generate |
| `APIMART_API_KEY` | APIMart's text, image and video models in Plan → Generate |
| `PEXELS_API_KEY`, `PIXABAY_API_KEY` | Stock footage search in Media → Stock |

#### Local AI tools

Each uses its own Python environment. The setup commands are at the top of the linked file.

| Feature | Setup |
|---|---|
| Optical flow and smooth slow motion | [analyze/morph.py](analyze/morph.py) |
| Better matching for morphs between different photos | [analyze/pairflow.py](analyze/pairflow.py) |
| Matte refinement, filling hidden areas, depth | [analyze/segworker.py](analyze/segworker.py) |
| Face tracking for morphs | [analyze/faces.py](analyze/faces.py) |
| Local image generation | [analyze/imgworker.py](analyze/imgworker.py) |

Vocal isolation (Demucs) and precise word timing (forced alignment) need two more packages:

```sh
pip install torchaudio==2.8.0 demucs --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple
```

> [!WARNING]
> Some of the optional models are licensed for non-commercial or research use only. Check their terms before you use
> their output in commercial work. See [Credits and licence](#credits-and-licence).

### Command line

The editor covers everything, but every long job is also a command. Paths are the project folder.

```sh
npm run manage                                   # project manager, http://localhost:5170  (-- ../videos to pick another root, --port 5180)
npm run edit    -- ../my-video                   # one project, http://localhost:5190
npm run render  -- ../my-video                   # final render, original footage, full resolution
npm run render  -- ../my-video --draft           # fast: proxies and half-resolution generators
npm run render  -- ../my-video --from 60 --to 75 # a range, in seconds
npm run still   -- ../my-video --at 62.5         # one frame
npm run media   -- ../my-video                   # rescan the media folders (--force rebuilds proxies)
npm run analyze -- ../my-video                   # analyse the audio again
```

---

## A first pass, start to finish

You don't have to use every stage, or use them in this order. This is the path Paper Lanterns took, and a good way to
get your bearings. Each step links to the part of this guide that explains it.

| # | Do this | Where |
|---|---|---|
| 1 | In the manager press **New project**, then put your song, or a set of stems, in the folder it makes | [manager](#the-project-manager) |
| 2 | Write the first ideas as cards, tag them `#verse1`, `#chorus`, and pull the reference pictures in | [Plan](#plan) |
| 3 | Lay out intro, verses, chorus and bridge in bars, write the lines, paint the energy curve | [Lyrics](#lyrics) |
| 4 | Drop the stems in `stems/`. Tidy blocks, balance the mix, add reverb to the vocal | [DAW](#daw) |
| 5 | Run **Transcribe + align** (or load an `.lrc`) so every word has a time | [Word timing](#word-timing) |
| 6 | Add footage, split contact sheets, search stock clips | [Media](#media) |
| 7 | Put clips on tracks, cut on the beat, add transitions, a spectrum, particles, lyrics | [Edit](#edit) |
| 8 | Grade, key out the green screen, remap time, morph the moon into a lantern | [Effects](#effects), [Green screen](#green-screen), [Morphing](#morphing) |
| 9 | Render a preview of the range you changed, then a final | [Render](#render) |

![The Paper Lanterns project open in the Edit stage: a lantern keyed over a workshop, lyrics burned in, the green screen settings on the right, the timeline below](docs/screenshots/editor.webp)

---

## The project manager

`npm run manage` lists every project folder next to the phantasma folder, or in the folder you pass:
`npm run manage -- ../my-videos`.

![The project manager: six projects with icons for lyrics, song, timed words, storyboard, timeline and rendered video, their tags, and an Open button](docs/screenshots/manager.webp)

- One row per project, with a column of icons for what it already has: **lyrics, song, word-timed lyrics, storyboard,
  timeline clips, rendered video**. Dimmed means not yet, so a lyrics-only project stands out at a glance.
- The sidebar has quick views (*Lyrics only*, *Song, no video yet*, *Rendered*…), **has / lacks** filters per feature
  (click once to require, twice to exclude) and tag filters, all with live counts.
- **Tags** are free text: `draft`, `in progress`, `produced`, `published`. They are saved in
  `.phantasma-manager.json` in the root folder, not in the projects.
- **New project** makes a folder. **Open** starts that project's editor and opens it in a new tab. **Stop** shuts the
  editor down again.
- Every project is served under the manager's own address, `http://localhost:5170/p/<folder>/`. A link, including the
  `#…` part that remembers the stage and zoom, keeps working after you restart the manager: reloading the page starts
  that project's editor on demand.

---

## The window

Every project opens in the same frame.

- **Stages**, in the middle of the top bar: **Plan · Lyrics · DAW · Media · Edit · Render**. **Tab** switches between
  Plan and Edit.
- **View** (the eye): proxies, preview resolution, the preview cache, and zoom in / out / fit for whatever is on screen.
- **Undo, redo, history**. ⌘Z / ⇧⌘Z (Ctrl on Windows and Linux) walk the same list that **H** opens. See
  [History](#history).
- **AI log**: every request sent to a model, with its prompt and answer, so nothing is hidden.
- **Jobs**: background work (generations, analysis, flow, media scans). A badge counts what has finished.
- **Keyboard shortcuts** for the open page: the keyboard button, or **?**. They are also [listed below](#keyboard-shortcuts).
- **Properties panel** toggle (**F4**) in Plan, Edit and the DAW.

Long actions report in a strip at the bottom of the window. The editor saves as you go; the label beside the project name reads `saved`, `dirty`, `saving` or `error`.

![The View menu: proxies, resolution, preview cache and zoom, over the project inspector with its output, tags and camera](docs/screenshots/view-menu.webp)

---

## Plan

*Where the ideas live before they are shots.* Plan is a free-form canvas of **cards**, with a **blocking timeline**
underneath that lays them out against the song.

![The Plan stage: two frames of cards with portraits, locations and a moon, a moodboard in the side panel, and the blocking timeline with the song's waveform below](docs/screenshots/plan.webp)

### Cards

A card is some text and, optionally, pictures. That is all: there are no card types. What a card *is* comes from what
you write in it.

- **`#tags`** in the text tag the card (`#verse1`, `#location`). The tag list in the side panel filters the canvas.
- **`[[Card title]]`** links to another card on the board. Links are lines while both ends are on screen; when one end
  scrolls out of view the line folds into a dot beside the card that is still visible. Click the dot to go there.
- **`@name`**, on a card titled `@name`, lets you refer to it from other cards: `/video_gen @mara @pier she lets the
  first lantern go`. The nearest card of that name wins, starting from the frame the text is in, then the frames around
  it, then the page, then the pages above. A tiny picture of the card appears beside the name. Two cards of one name in
  the same place show as **ambiguous**. The cards a card refers to are listed at its top (click one to go there), and names
  that point nowhere are listed in red: click one to swap in an existing `@name`, or type a new one under **Rename** to
  change it everywhere that card says it.
- **Pictures**: paste or drop them onto the canvas, or into a card's text. A card of only pictures is just the picture.
  Pictures are stored in `ideas/` in the project.
- **Markdown**: `**bold**`, lists, `` `code` `` and fenced blocks (with a copy button).

Double-click the canvas for a new card, or press **+ Card**. **Enter** or **F2** edits the selected one. Drag any edge
to resize, **+ / −** make the text bigger or smaller.

### Frames, groups and pages

- A **frame** is a dotted rectangle around cards: draw one with the frame button, or select cards and press
  **Ctrl/⌘+F**. Give it a label with **F2**. Drag its edge to select it, then drag to move it with everything in it.
  Frames can hold frames. In the screenshot above, *World* and *Chorus* are frames.
- A **group** (**Ctrl+G**) lays its cards out for you, in a column, a row or a wrapped block.
- A **page** (right-click → *Make it a page*) turns a card into a board of its own. Hold cards over it while dragging
  and it opens, so you can drop them inside.
- The side panel is the tree of boards, frames and pages. Drag rows to reorder, drop cards on a row to move them there
  (**Alt** copies). A board marked with the globe has **global references**: its `@names` can be used from other boards.

### The canvas menu

Almost everything about the selection is in the right-click menu. Right-click on empty space for the canvas menu (new
card, add images, select all, fit view, global references, **Skills…**).

![The right-click menu of a card, listing Edit, Text size, Auto height, Generate, Run skill, Pin to AI, Group, Frame selection, Make it a page, Send to board, Duplicate and Delete](docs/screenshots/plan-menu.webp)

<img align="right" src="docs/screenshots/plan-canvasmenu.webp" alt="The canvas menu: New card here, Add images, Select all, Fit all in view, Global references, Skills" width="220">

The toolbar above the canvas has **+ Card**, **Images**, the frame button, **Generate…**, **Footage…** (picks a clip
from your footage as a card), a filter box, **snap**, zoom, **fit**, and **Tidy ▾** (arrange). On the right, toggles for
the boards panel, the blocking timeline, the AI panel and the inspector.

<br clear="right">

### The blocking timeline

The strip along the bottom is the song, with the cards you have placed on it. It answers the question the canvas can't:
how are the ideas spread across the song?

- Select cards on the canvas and press **+**, or double-click the lane. A ghost shows where they would land. Drag blocks
  to move them, drag their edges to resize. They snap to bars, beats or seconds (hold **Alt** for free placement).
- Choose what is drawn behind: the **Wave** of the song, the **DAW** stems, the **Lyrics** blocks. The sections of the
  tempo map show as bands.
- **Prompt pack** copies every placed card, with its timing, text and reference pictures, as markdown, ready to paste
  into an image or video generator.

### Generate

Select cards and press **Generate…** (also in the right-click menu). One bar opens above the canvas.

![The Generate bar: Text, Images, Video; the gateway and model; the prompt as @card; two reference pictures; size, resolution and quality; a price and a Generate button](docs/screenshots/plan-generate.webp)

1. Choose **Text**, **Images** or **Video**, then **who makes it** and which model.
2. The prompt is `@card`, meaning the words of the selected cards, until you write your own. `@name` brings in another
   card. The pictures on those cards become **references**, and you choose what each is used as: a reference, the first
   frame, the last frame, a mask.
3. The controls below are the model's own parameters. Whatever you leave alone is the service's default.
4. The price shows when the gateway can quote one. **Preview** shows exactly what would be sent. **Ctrl/⌘+Enter**
   generates.

| Gateway | Text | Images | Video | Needs |
|---|:-:|:-:|:-:|---|
| **Fake** (the default) | ✓ | ✓ | ✓ | `ffmpeg` only. Labelled test pictures and clips, for trying the flow at no cost |
| OpenAI | ✓ | ✓ | – | `OPENAI_API_KEY` |
| Anthropic | ✓ | – | – | `ANTHROPIC_API_KEY` |
| APIMart | ✓ | ✓ | ✓ | `APIMART_API_KEY` (many video models, with live prices and balance) |
| This machine | – | ✓ | – | the local image tool in [Optional setup](#optional-setup) |

> [!TIP]
> Start on **Fake**. It exercises everything (references, parameters, waiting cards, accepting results) and spends
> nothing. The mock follows APIMart's documented API but has not been checked against the live service.

The prompt and its references are expanded with a few rules:

- **Reindex references** (on by default) turns `@mara` into the number its picture has in the request, `@Image1`, and
  adds `@Image1: <what mara's card says>` underneath. Switch it off to keep your own names.
- A reference that points nowhere (an unknown `@name`, an ambiguous one, an `@Image3` that does not exist) is shown in
  **red** on the card, in the bar and in the preview. The words are sent as written; nothing is blocked.
- A model's price is shown in **credits** (10 credits = $1), at your current resolution and length. Sort the model list
  by name or price, and star the ones you use.

![Preview of a generation: the expanded message, the prompt as written, two references with the request field each goes into, the parameters and the exact request body](docs/screenshots/plan-generate-preview.webp)

**What happens next.** A *waiting card* appears at once, in a free spot beside the cards it came from, and fills in when
the result arrives. The work runs in the editor's server, so closing the tab loses nothing. A failed one says why, and
**retry** sends it again. Nothing paid is ever retried by itself.

<table>
<tr>
<td width="55%"><img src="docs/screenshots/plan-gen-card.webp" alt="A generated picture with Accept and Reject buttons under it, next to the card it was made from"></td>
<td>

Under a generated picture or clip:

- **Accept** copies it into the footage (`footage/generated/`) so it shows up in Media.
- **Reject** fades the card and tags it `#rejected`. Undoable.
- Right-click → **Add to timeline at playhead**, or **Place on the timeline…** (both accept it first).

</td>
</tr>
</table>

The **Jobs** panel lists generations until you dismiss them or open the result. A click goes to the card. **History**
(there, or the clock in the Generate bar) is a table of every generation with its model, size, credits and cost, which
you can filter by type, model and outcome.

<table>
<tr>
<td><img src="docs/screenshots/plan-jobs.webp" alt="The Jobs panel: two finished generations, an image and a text, with their price and a dismiss button"></td>
<td><img src="docs/screenshots/plan-history.webp" alt="The generation history: a table with item, type, model, size, credits, cost and time"></td>
</tr>
</table>

Text generation can write one reply, or several idea cards of the kinds you tick, guided by the **Director brief**: a
short paragraph about the look and tone you want, saved with the project.

### Skills

A **skill** is your own instruction for writing one kind of prompt: what a character sheet, a location or a video shot
must always cover. Call it with `/name` on a card or in the AI panel:

```
/video_gen @mara @pier she lets the first lantern go
```

- On a card press **▶ Run**, or use **Run skill ▸** in the right-click menu. The result lands on a new card beside it.
  It keeps `@mara` as written, so **Generate video…** on that card attaches her pictures.
- A skill may **ask questions** first. Click an option, type, or press **Skip, you decide**. Afterwards **Run again**
  repeats it with the same answers and **refine…** revises it with a note.
- **`/ai`** is built in: `/ai make @script half as long`.
- Type **/** at the start of a line to pick a skill, **@** to pick a card. `[[Title]]`, pasted pictures, `@card` (the
  selected and linked cards), `@lyrics`, `@brief` and `@sections` work too.
- While you type a `/command` a thin bar under the box says which model will answer; on a card, click it to change. Card
  runs use the gateway and model chosen under **Generate → Text** (the mock until you pick another).
- In the AI panel a skill stays in force for follow-ups until you close its chip. Replies have **Copy** and **Make card**.

<table>
<tr>
<td><img src="docs/screenshots/plan-skill.webp" alt="A card running /video_gen and asking: Camera movement? static, slow dolly in, handheld follow, or type your own, with Skip, you decide"></td>
</tr>
</table>

**Skills…** in the canvas menu opens the list. Skills live in the project (`<project>/skills/`) or for every project
(`~/.phantasma/skills/`), and the switch moves one between the two. Three starters, `character_ref`, `location_sheet`
and `video_gen`, are read-only until you copy them.

![The Skills dialog: the three starters, with the text of character_ref on the right and Copy to project and Copy to global buttons](docs/screenshots/plan-skills.webp)

A skill is a folder with a `SKILL.md`: a short header, then instructions in plain words. You can write one in any
editor. The format is in [design/skills.md](design/skills.md).

### AI panel

The panel on the right is a chat that sees your board. Use it to brainstorm, ask for variations, or run skills. Its
*Ideas* tab suggests cards; its *Images* tab drives local image generation. A model picker at the top chooses the
provider, and a checkbox decides whether the whole board or only the selection is sent. Suggestions never change your
board until you accept them.

---

## Lyrics

*Write the song before it exists, and line it up once it does.* The sheet is measured in bars at a planned tempo, so you
can lay out the structure first and write into it.

![The Lyrics stage: blocks and their lines on the left, a vertical timeline in bars on the right with columns for layers and an energy curve](docs/screenshots/lyrics.webp)

### The sheet

- **Header**: tempo (`bpm`), meter, the estimated length against a target, **Templates** (common song structures),
  **Raw** (edit the whole thing as plain text), **Style**, **Tags**, the **Song** menu, play, zoom, **meter** and
  **sound** toggles, **Analysis**, **Board**, **History**, **Export** and the AI chat.
- **Blocks** are verses, choruses, bridges. Drag one to move it (later blocks follow; **Alt** moves only this one), drag
  its bottom edge to change its length in bars, double-click empty space to make one. Gaps are hatched.
- **Linked repeats**: paste a block with **Ctrl+Shift+V** and the copy shares its lines with the original. Edit one and
  every repeat changes. The chorus above is linked three times; "unlink" lets one vary.
- **Lines**: click to edit. Directions in square brackets, `[building]`, `[felt piano, distant water]`, are recognised
  and coloured by kind. `(adlibs)` too.
- **Meter**: with **meter** on, each line shows its syllable count and a rhyme letter (A B C…), and flags lines that
  are too dense to sing at this tempo.
- **Word tags**: drag across words to mark them **keep** (the AI must not touch them), **replace**, or **note**.
- **Paste** a finished lyric into Raw, with `[Verse 1]` headers, and it is split into blocks.

### The timeline

Time runs down. Next to the blocks are columns you paint:

- **BPM**: tempo changes, with an optional ramp.
- **Layers**: arrangement labels such as `female`, `piano + bass`, `drums + strings`. Choose a label in *paint*, then drag
  down a column. Hold **Alt** to erase.
- **Energy**: a curve from calm (left) to intense (right). The orange line is the playhead.
- **Analysis lanes**: the song's loudness, syllable density, breath (unbroken singing, red when too long), hooks, and an
  AI "emotion" lane to compare with your energy curve.

**Song ▾ → Set energy from the sound** replaces the energy curve with the song's loudness, in one undo step.

![The sound view: rhyme families coloured across the lyrics](docs/screenshots/lyrics-sound.webp)

**Sound view** (**S**) colours words by rhyme family, so a verse's rhyme scheme and near-rhymes become visible.

### Analysis

**Analysis** (**F**) measures the lyrics against the music. Nothing is a grade: the numbers say *more* or *less of* and
the findings flag mismatches, such as a dense verse against a sparse chorus.

![The Profile tab of the analysis: length, hook, density, repetition, a radar chart, recurring phrases, and a table by block with syllables, rhyme, meter and voice](docs/screenshots/lyrics-analysis.webp)

Tabs: **Findings**, **Profile**, **Shape**, **Targets** (set your own goals per section type) and **Song** (plan against
what was sung). The measures run locally and instantly. "Analyse meaning" asks the AI about imagery and narrative, only
when you press it.

### Word timing

Once there is a recording, the **Song ▾** menu makes the words follow it:

| Command | What it does |
|---|---|
| **Transcribe + align** | Transcribes the song (the vocal stem if there is one) with OpenAI `whisper-1`, then aligns **your** text to it word by word. Your words and line breaks win; the transcript only supplies timing, and missed words are interpolated |
| **Re-align** | Does it again from the saved transcript after you fix the text. No API call |
| **Isolate vocals**, **Refine word timing** | Local (Demucs, forced alignment). Needs the [extra packages](#local-ai-tools) |
| **Language**, **Copy install command** | The language to transcribe, and the pip command above |
| **Adopt song timing**, **Use song tempo** | Take the sung timing, or the song's tempo map, as the sheet's own |
| **New lyrics from transcript**, **New main lyrics from timed lyrics** | Seed a sheet from what was sung |
| **Load .txt / .lrc**, **Download .srt / .lrc** | Import and export timed lyrics |

Word timing can be tuned on the Edit timeline afterwards ([Lyrics lane](#tracks-and-clips)). Every run is recorded in the **AI log**.

### AI chat

Press **/** or open the chat on the right. It sees the sheet, the style, your tags and the cards pinned to it. Quick chips
offer *Tighten these lines*, *Give me 3 alternatives*, *Less literal, more imagery*, *Fix the meter to match verse 1*,
*Suggest layers for this block*, *Draft a chorus hook*. It proposes; you accept or reject. **Alt+[ ]** cycles through
alternatives.

![The lyrics chat with proposed rewrites next to the sheet](docs/screenshots/lyrics-ai.webp)

### Export for a song generator

**Export** (**E**) writes the text for services that make songs from a prompt: the style on one side, the lyrics with
their directions on the other.

![The export dialog: a style string and the lyrics with [Verse 1: female, soft, piano, bass, mid energy] section headers and character counters against 1000 and 5000](docs/screenshots/lyrics-export.webp)

Choose whether layers go in the section header, whether pauses become `[Instrumental break]`, and whether energy
becomes words (*low*, *mid*, *high*). The counters track the service's limits (1000 style, 5000 lyrics, editable).

### Versions

**History** (**H**) shows a graph of saved versions of the sheet. **Ctrl+S** saves one; loading an older one and saving
forks a branch. Chat history is kept with the project.

---

## DAW

*The song as stems.* Put one audio file per instrument in `stems/` (the stem export of services like Suno works as it
is). The first time you open the stage, every stem becomes a track, named from the file and coloured by instrument. It is
cut into **blocks** wherever the stem is silent, and the grid's tempo and bar 1 are detected from the drums, or taken from
the song's tempo map.

![The DAW: six tracks with coloured blocks, the drum track selected with a parametric EQ and compressor open on the right, and the whole song as a strip at the bottom](docs/screenshots/daw.webp)

Everything runs locally in your browser (Web Audio) and is saved in the project, undoable.

### Arranging

- Click a lane to move the playhead. Drag across lanes to select a range (it snaps to the grid). Click or Shift-click
  blocks to select them.
- Drag a block to move it, also onto another track (a drop overwrites what it covers). Drag its edges to **trim**, its top
  corners for **fades**, double-click to **split** there. **S** splits the selection at the playhead.
- **Delete** removes blocks, or cuts a selected range out of every track. **⌘C / X / V / D** copy, cut, paste at the
  playhead, duplicate.
- Tools in the header: **select** (V), **split** (C), **sweep** (B). Sweep is ripple for audio: drag right from a point to
  insert time on every track, left to remove it. **Shift** limits it to one track.
- **Loop**: **L**, or draw one on the ruler's top strip; **I / O** set its ends at the playhead. The loop follows a
  selection.
- **Grid**: *auto* follows the zoom, or fix it at 1/1 … 1/32; **G** toggles snapping, **Alt** while dragging ignores it.
  The tempo box, **½× / 2×**, ✨ *detect from the drums*, ⌖ *bar 1 at the playhead* and the ‹ › nudges (10 ms) fix a grid
  that is slightly off.
- **View**: ⌘/Ctrl + wheel zooms, Shift + wheel scrolls, Alt + wheel changes track height, **Shift+Z** fits the song. The
  strip at the bottom is the whole song: drag its box. Alt+Shift + drag scales every waveform (**×1.0** resets).

### Mixing

- Per track: **M**ute, **S**olo (Alt-click: solo only this one), volume, pan, colour, live level meter. A master fader
  at the bottom left.
- Right-click a track head to rename, recolour, reorder, delete, or re-detect its blocks. In the inspector set the
  silence **threshold** (dB) and **min gap** that decide where blocks are cut.
- **Effects**, per track, in order, each with a bypass: parametric **EQ** (six bands, drag the points, wheel = Q, with the
  track's live spectrum behind the curve), **Compressor** (with a gain-reduction meter), **Filter**, **Saturation**,
  tempo-synced **Delay**, **Reverb**.

### From the DAW to the video

- **mix → video** (header checkbox) makes the Edit stage, the audio-reactive layers, the preview cache and the render use
  the DAW mix instead of the song file. About a second after you leave the stage, the editor bounces the mix to
  `_phantasma/daw/mix.wav` and analyses it. A project with no song file takes its length and tempo map from the mix.
- **Lyrics** in a track's inspector: **Follow this track** lets that stem carry the lyrics, so when you move or trim its
  blocks the timed words move too. **Transcribe + align** works on a single stem.

> [!NOTE]
> `npm run render` refuses to start if the DAW mix was never bounced. Open the project in the editor once after the last
> change to the DAW, so the mix is current.

---

## Media

*Everything the project can use.* The library lists the footage in the project's media folders and the compositions you
have made.

![The Media library: sixteen thumbnails of stills and clips with a count of how many times each is used on the timeline](docs/screenshots/media.webp)

- **Add files** by dragging them in from the desktop, or pasting a picture or video (**Ctrl/⌘+V**). They are copied into a
  media folder and scanned. The small badge on each thumbnail is how many times the timeline uses it.
- **Views**: tiles, list, or a details table (size, duration, fps…). The panel at the side shows the folder tree, and a
  button adds more folders (they are saved in the project). **Hide used** is a filter for what you have not placed yet.
- **Preview**: hover for a larger preview (scrub across the thumbnail), or turn on the permanent preview panel.
- Select with the arrows, **Enter** adds the selection at the playhead, **F2** renames the file, **Delete** deletes it.
  Right-click a thumbnail for the same actions, **Split into tiles…** and **Plan board…**.

![The context menu of a picture in the library: Add at the playhead, Split into tiles, Rename, Delete file, Plan board](docs/screenshots/media-menu.webp)

![A selected green-screen lantern in the library, with a permanent preview panel on the right](docs/screenshots/media-preview.webp)

### Split into tiles

Right-click a picture, **Split into tiles…**: a contact sheet or a grid of shots is cut into *columns × rows* new
pictures, written next to it (`<folder>/<name>/<name>-01.png …`) and added as footage. Optionally trim the grid lines,
key out a green background, or cover a label in each tile's corner.

![Split into tiles: a six-shot contact sheet cut into three columns and two rows, with the output path below](docs/screenshots/media-split.webp)

### Stock

The **Stock** tab searches Pexels and Pixabay (with keys in `.env`). Hover a result to play it, select some and press
**Download**: clips land in `footage/stock/`, the attribution is logged in `stock/credits.json`, and proxies are built.
Right-click a result to send it to a Plan board. From Edit, **Shift+F** opens it.

---

## Edit

*The video timeline.* This is the largest stage, so it is split into parts.

### The screen

![The Edit stage: Media on the left, the player in the middle with Properties on its right, and the timeline below with tempo, audio, stems and lyric lanes above the tracks](docs/screenshots/editor.webp)

| Area | What it is |
|---|---|
| **Media panel** (top left) | Compositions and footage. Drag onto a track, or onto the edge between tracks for a new track. **Alt+drop** onto a clip swaps its source. **F2** hides the panel. Three sizes: a rail, docked, or full width |
| **Player** (centre) | The live preview. **Space** plays. Below it: frame counter, beat lamps, tempo label, **transform**, loop, **A / B** range, **auto-key** |
| **Inspector** (right) | The selected clip, transition, tempo section or the project. A search box filters its rows |
| **Timeline** (bottom) | Tracks of clips, with the song's analysis lanes above |
| **Top bar** | Stages, View, history. **Properties** (F4) hides the inspector |

The **View** menu in the top bar sets **preview resolution** (¼, ½, full), whether to use **proxies**, the **preview
cache** (see [below](#other-tools)) and zoom for the player and for the timeline.

### Tracks and clips

The timeline is a stack of **tracks**. Each holds any number of **clips**: footage (video or picture), generators (a
visualizer, particles, text, a shader) or compositions. Tracks composite from the bottom up. On one track, a clip that
starts later draws over an earlier one, so an **overlap is a transition**: the incoming clip fades in over the outgoing
one, and the overlap is hatched.

**Lanes above the tracks.** The buttons **T A D L H** show or hide, in order, the *Tempo map*, the *Audio* waveform, the
*DAW stems*, the *Lyrics* lane (words), and hidden tracks.

**The lyrics lane** shows the lines, and ▸ expands a line into its words. Drag a word to move it, drag its edges to trim,
double-click to retype it (several words split the slot), **Alt+← / →** nudges it 10 ms (**Shift**: 50 ms), **Delete**
removes it. Drag a line to move all of it. Lyric edits are precise by default; hold **Shift** to snap to beats and cues.

**Making clips.**

- Drag footage from the Media panel; drop on a track edge for a new track. Double-click a thumbnail to place it at the
  playhead.
- **+ Generator** adds a generator clip: [see Generators](#generators).
- Drop files from the desktop, or paste with ⌘V: they are copied into a media folder and placed in one go, end to end.
- **S** splits the selected clip at the playhead. **Ctrl+D** or **Alt+drag** duplicates. **Delete** removes.

**Moving them.** Drag a clip to move it, drag its ends to trim, drag the small square on its top edge to set a fade.
Snapping goes to beats, cues, other clips and where the footage ends. **Alt** switches it off.

**Edit modes** (toolbar). **Normal** (**V**): clips move and delete on their own. **Ripple** (**B**): moving, trimming or
deleting a clip shifts everything after it, on every track. Right-click → *Ripple delete* works in either.

**Track heads.** ● hide, **S** solo, lock, ▸ expand keyframe rows. Double-click to rename, drag to reorder. Click a head
to *target* it: new clips go there. **Compact** packs the clips onto the fewest tracks without changing the picture.

**Groups and tags.** **Ctrl+G** groups clips for focusing; select clips and press **1…9** to tag them with a colour
(keeper, redo, needs grade); **0** clears it. Tag names are in the project inspector.

**Isolation.** Double-click a clip to see it alone on the player. **Esc** or *exit isolation* returns. Preview only:
renders are unaffected.

**Frames, not seconds.** Everything sits on the project's frame grid (set the FPS in the project inspector): clip edges,
fades, transitions, keyframes. A clip covers its start up to, not including, its end, so a clip ending on frame 10 hands
over to one starting on frame 10. Tempo, cues and lyrics keep their exact times.

**Markers and cues.** **M** adds a marker, **C** a cue at the playhead; **[ ]** jumps between sections, markers and cues.
Cues are snap targets. Right-click anywhere on the timeline to add one at that exact spot.

#### Tempo

Click the coloured strip in the *Tempo map* lane to edit a section.

<img align="right" src="docs/screenshots/edit-tempo.webp" alt="The tempo section inspector: start, end, BPM with x2 and ÷2 buttons, the downbeat, beats per bar, tap tempo and structure buttons" width="250">

The tempo map (a list of sections, each with a BPM and a downbeat) is seeded from the analysis, or from the DAW grid or
lyrics sheet. Everything musical follows it: snapping, the beat lamps, audio-reactive parameters, the lyric bars.

- **BPM** with **×2**, **÷2**, **×⅔**, **×1.5** for half- and double-time mistakes.
- **Downbeat at**: **= playhead**, ±1 beat, ±10 ms.
- **Tap tempo**: play, press **T** on every beat, first tap on a downbeat.
- **Structure**: split, merge, delete.

<br clear="right">

### The inspector

With nothing selected, the inspector shows the **project**:

<img align="right" src="docs/screenshots/edit-project.webp" alt="The project inspector: output size, FPS, duration and background, then the tag list and the camera" width="250">

- **Output**: size (1920×1080, 4K, vertical 1080×1920, square, 720p), FPS, duration, background colour.
- **Tags**: up to nine, each a number, a colour and a label.
- **Camera**: pan, focus depth, zoom, roll ([below](#camera-3d-and-character-layers)).
- **Markers**.

<br clear="right">

With a clip selected, the sections are:

<img align="right" src="docs/screenshots/edit-clip-inspector.webp" alt="The inspector of a picture clip: timing and blend, transition in and out, effects, media" width="250">

| Section | Holds |
|---|---|
| **Timing & blend** | start and end, fade in and out, **blend mode**, **clip to below** (clips this clip to whatever is under it), enabled, which track |
| **Transition in / out** | the cut at each end of the clip, as a link to the transition panel |
| **Effects** | the stack of effects with **+ effect** |
| **Media** | for video: speed, in-point, loop, hold, optical flow and time remap |
| **Masks** | shape, text, gradient, even visualizers, used as alpha or luminance; combine add, subtract, intersect; feather and invert |
| generator groups | whatever the generator offers: *Shape*, *Motion*, *3D*, *Tint*… |

Every number can be typed, dragged (↑ ↓ while dragging makes it 5× finer), nudged with ← →, or animated. The search box
at the top filters the rows, and the ◇ button next to it shows only rows that have keyframes.

<br clear="right">

### Animation

Almost every setting can be **keyframed** and **audio-modulated**.

- Press the ◇ beside a value to add a key at the playhead. With **auto-key** on (**A**) changing a value keys it.
- **Dopesheet**: ▸ on a track head opens one row per animated setting of its clips. Click a key to select it and seek to
  it, drag to move (snaps; **Alt** frees it), drag on a track to box-select, **Delete** removes. Right-click a key to
  choose its easing. The key's shape shows the easing: square = hold, circle = bezier.
- **Graph**: the curve button on a row (or by a number's name in the inspector) draws it as a curve under the track.
  Drag keys in time and value (**Shift** locks an axis, **Alt** duplicates), drag a key's handles, double-click to add a
  key. Alt + scroll over it changes its height.
- **Easings**: linear, ease in / out, hold, and **bezier** with automatic, aligned, free or flat handles. Automatic
  handles go through a key without a kink and level out at peaks.
- **Modulation**: any number can follow the music instead, or as well. The sources are loudness (`rms`), `bass`, `mid`,
  `high`, `onset`, `centroid`, `beat`, `bar`, an `lfo`, and the progress through a section or the clip. Each has an amount,
  a release (how slowly it falls) and a curve. In the Paper Lanterns spectrum, `opacity` follows `bass`.
- **Copy and paste** keys with ⌘C / ⌘V. Keyframe times are copied relative to the clip's start.

<img src="docs/screenshots/edit-remap.webp" alt="A track expanded into dopesheet rows for Scale and Media Time, with a graph of the time curve underneath showing a forward ramp, a hold, a short reverse and a forward ramp" width="900">

*The street clip's `Time` setting as keys in the dopesheet and as a curve in the graph.* See
[Time remapping](#time-remapping-and-slow-motion).

### Transitions

Where two clips overlap, or meet on a track, there is a **cut**. Click it (on the timeline, or *Transition in / out* in
a clip's inspector) and the inspector shows the transition panel.

<table>
<tr>
<td width="35%"><img src="docs/screenshots/edit-transition-panel.webp" alt="The transition panel for a burn cut: Cross fade, Morph, Burn and Shaders buttons, duration before and after the cut, alignment, and the burn's own settings"></td>
<td>

- **Cross fade** is the default.
- **Morph** warps one picture into another along points you place ([Morphing](#morphing)).
- **Shaders ▾** picks a GLSL transition: **Blur dissolve, Burn, Flash, Glitch cut, Iris, Pixelate, Push, Wipe, Zoom
  through**, or your own ([Writing shaders](#writing-shaders)). Its settings and an **Easing** sit under the duration.
- **Duration**: *Total*, *Before cut* and *After cut* (in seconds or as a share of each clip), and *Cut at*. **Align**
  moves the band: *ends at cut*, *centred*, *starts at cut*.
- On the timeline, drag the band to move the cut, drag its ends to change each side (**Shift** both at once, **Alt** no
  snapping). **Apply to all cuts** copies it everywhere.

Each clip enters the shader as it looks on its own: placement, effects, tint, opacity, fades and masks. Composition
clips have no picture of their own, so a cut that touches one cross fades.

</td>
</tr>
</table>

In the example, three cuts use shaders (a burn at 0:15, a flash at 0:40, a wipe at 1:12), four are cross fades and one is
a morph.

![Three frames: a portrait burning through to the next picture at 0:15, a flash into the workshop at 0:40, and a wipe over a misty river at 1:12](docs/screenshots/frames-transitions.webp)

### Effects

Select clips, then **Effects → + effect** in the inspector, or right-click → **Add effect…**. The dropdown filters as you
type, and **Enter** adds the first match.

![The add effect menu, in columns: Colour (Color, Tones, Channels), Key and blur (Green screen, Edge blur), Looks (Teal & orange, Warm film, Cool night, Bleach bypass, Faded matte, Neon pop, Mono, Sepia), Stylize (Chromatic aberration, Film grain, Glitch, Glow, Handheld camera, Kaleidoscope, Pixelate, VHS / CRT, Vignette, Wave, Zoom blur), Project](docs/screenshots/edit-effects-menu.webp)

- A clip can have any number of effects, the same one twice included. They apply to the clip's own picture **from the top
  of the list down**, before its transform, tint and masks. Reorder with the arrows, switch one off with its tickbox.
- Every setting is keyframeable and can be audio-modulated. Clips with effects show **fx** on the timeline.
- **Copy and paste**: click an effect's header to select it (⌘/Ctrl adds, Shift takes a range), **⌘C**, select other
  clips, **⌘V**. It works as JSON through the system clipboard, so also between projects. **Delete** removes the selected
  effects. Select property names the same way to copy values, keyframes and modulation between clips.

<table>
<tr>
<td><img src="docs/screenshots/edit-effects-panel.webp" alt="The effects section of a clip with the Glow shader effect and its threshold, intensity and radius settings" width="250"></td>
<td>

| Effect | What it does |
|---|---|
| **Color** | exposure (stops), temperature, tint, contrast around a pivot, saturation, vibrance (spares skin and vivid colours), hue |
| **Tones** | blacks, shadows, midtones, highlights, whites; split-toning colour into shadows, midtones and highlights |
| **Channels** | gain, lift and gamma per red, green and blue |
| **Looks…** | a starting Color + Tones pair: teal & orange, warm film, cool night, bleach bypass, faded matte, neon pop, mono, sepia |
| **Green screen** | keys out a screen colour: [below](#green-screen) |
| **Edge blur** | the picture's edges bleed into a large blur: for a portrait video that doesn't fill the frame |
| **Shader effects** | Chromatic aberration, Film grain, Glitch, Glow, Handheld camera, Kaleidoscope, Pixelate, VHS / CRT, Vignette, Wave, Zoom blur, plus your own |

</td>
</tr>
</table>

Colour effects are identical in the editor, the preview cache and the final render. A neutral one does nothing.
Composition clips take only the colour effects; put the others on the clips inside.

**Edge blur** continues the picture past its edges and blurs it. *Blur* is the size, *Edge blend* the width of the ramp,
*Reach* how far the bleed goes, *Continue as* is mirror, stretch or zoom. *Under see-through* also bleeds into
transparency, for a soft halo around a keyed subject.

**Handheld camera** moves footage or a generator as if shot by hand, and the motion depends only on time and settings, so
the editor and render match. *Shake* has *Amount*, *Speed* and *Seed*; *Character* mixes *Sway*, *Tremor*, *Jolts*,
*Walking* and a *Beat kick*; *Lens* adds motion blur and rolling shutter; *Auto crop* zooms in just enough to hide edges.

### Generators

A generator is a clip with no source file: it draws. **+ Generator** has:

<img align="right" src="docs/screenshots/edit-generator-menu.webp" alt="The generator menu in columns: Visualizations, Particles with eleven presets, Text and Lyrics presets, Shapes, Fills, Shaders and Deform" width="480">

| Group | Contents |
|---|---|
| **Visualizers** | Spectrum Bars, Radial Spectrum, Oscilloscope |
| **Particles** | Rain, Snow, Dust, Stars, Smoke, Leaves, **Embers**, Bokeh, Confetti, Fireflies, Beat burst |
| **Text** | Text, and **Lyrics** with presets: Karaoke, Subtitles, Word punch, Build-up, Dreamy, Typewriter |
| **Shapes** and **Fills** | Shape, Gradient, Solid, Image, Face rows, Background fade |
| **Shaders** | Nebula, Spectrum Rings, Synth Grid, Tunnel, and your project's own |
| **Deform** | Mesh deform |
| **Skeletons** | any `rigs/*.rig.json` |

<br clear="right">

**Lyrics** draws the word-timed lyrics. Its **Mode** is `line`, `word`, `build` (a line builds word by word) or `focus`
(karaoke, the sung word lit). There are in and out effects (fade, blur, rise, drop, zoom, pop, slide, typewriter),
continuous motion (float, wave, shake, beat pulse, sway), stroke, glow, shadow and a subtitle box, and an *Only section*
filter. **Show early** and **Hold after** set how far a line leads and lingers.

![The inspector of the Lyrics generator: a preset menu, timing and blend, and the Lyrics group with mode, show early and hold after](docs/screenshots/edit-lyrics-generator.webp)

**Particles** are deterministic, so scrubbing and parallel rendering are exact. Emitters are an area, the edges, a point
or a ring, with a rate plus bursts on beats and bars, gravity, wind, drag, turbulence, sway and spin, ten shapes, colour
over life and twinkle. A preset keeps the layer's transform and look.

**Trails** (any generator, *Trails* group): `echo` redraws N times per frame; `feedback` keeps a history buffer and
transforms it every frame, for streaks and tunnels.

**Image** (Fills) draws any media picture as cover, contain, stretch or tile, with scroll. As a generator it can also be a
mask source, for example a painted luminance matte.

![Two frames from Paper Lanterns: a lantern street with a spectrum under the lyric, and a harbour with the bars at a different height](docs/screenshots/frames-visualizer.webp)

### Morphing

A **morph** is a transition that turns one picture into another. You place **matching points** on both pictures: the eye
here and the eye there, the top of the moon and the top of the lantern. The pixels move between those positions as the
two pictures blend. With no points it is a plain dissolve.

To make one: put two picture clips on a track so that they meet, click the cut, press **Morph**, then **Edit morph…**.
The transition panel keeps the morph's duration, easing and shared-mesh name.

<img src="docs/screenshots/edit-morph-transition.webp" alt="The transition panel for the moon to lantern cut with Morph selected: a two-second morph either side of the cut, the Edit morph button and the easing" width="300">

<table>
<tr>
<td width="55%"><img src="docs/screenshots/morph-editor.webp" alt="The morph editor: the moon picture (A) and the lantern picture (B) side by side with points and triangles on each, and the blended result below"></td>
<td>

- **A** and **B** at the top, the morphed result below. Click to place a point, drag to move one. Press and hold on a point
  to see an 8× view of it in both pictures.
- A **seam** joins points so the line stays straight; plain, straight, vertical or horizontal.
- **Outlines and holes** cut an eye or a mouth out of a layer.
- The bar under the preview scrubs the morph; opacity, hole opacity and feather can be keyframed. **F** puts the preview
  full screen.
- Every pair of pictures keeps its own mesh in `morph/<id>.json`. Morphs given the same *Shared mesh* name share one.

</td>
</tr>
</table>

![Five frames of the moon becoming a lantern, left to right](docs/screenshots/frames-morph.webp)

#### Layers

Complex pictures morph better in parts. **Layers** (the panel at the left of the morph editor) split a picture into
objects that are warped separately, each with its own matte. You can nest them (a layer's **parent** lets its children
follow its warp) and give each a **depth** in each picture, which can differ: an object that passes in front during the
morph.

![The layered morph editor on a vase of flowers: layers for the flowers, the pot and the books, each with a matte, and a live blend below](docs/screenshots/morph-layers.webp)

- **Paint a matte**: **Keep** (**K**) over the object, **Drop** (**D**) over what isn't it. A rough painting can then be
  **refined** into a soft matte by a local model (an AI cut with SAM 2.1 + ViTMatte, or GrabCut or edge-only).
- **A→B** carries a matte into the other picture through the current warp. **Mesh from matte** builds a layer's points.
  **Layer flow** gives a layer its own optical flow.
- **Flow** between two different photos comes from UFM or RAFT, and RAFT is guided by the points you placed.
  *Motion* shows the flow as a colour field or arrows.
- **Hidden** (**H**) paint marks where an object continues but one picture can't see it. **fill** takes those pixels from
  the other picture and **inpaint** (LaMa) invents the rest.
- With **faces** on, *face layers* builds head, eyes, lids, lips, brows and hair from face parsing in one go. Faces are
  tracked and cached.
- Tools: Select **V**, Point **P**, Outline **O**, Hole **C**, Seam **E**, Texture **T**, Z-index **Z**, Brush **B**, Clone
  **S**, Eraser **X**, Keep **K**, Drop **D**, Hidden **H**. **M** cycles original, layers and solo views.

> [!NOTE]
> Each local tool lists its own Python environment, and some model weights are large. See
> [Optional setup](#optional-setup). The deeper design is in [design/morph.md](design/morph.md).

### Time remapping and slow motion

Video and composition clips can change speed over time.

- **Speed**, in the clip's *Media* section, is a constant rate. **Loop** starts the clip over from its in-point;
  with loop off, **Hold last frame** keeps the last picture up.
- **Time remap** (a tickbox in *Media* or *Composition*) adds a keyframed **Time** setting: *the second of the source
  shown at each moment*. Steeper is faster, level is a hold, a falling line plays backwards. Easings shape the ramps.
  The clip gets a speed bar along its bottom edge: `25% · hold · (75%)`, brackets mean backwards.
- **Optical flow**: tick it under *Speed* and press **Compute flow**. RAFT creates in-between frames (×2, ×4, ×8) so
  slowed clips play smoothly instead of stepping. Only the source seconds the timeline uses are computed.

In the example the street clip runs forward, holds on a lantern for a second, rolls back a little and runs on: five keys on
`Time`, shown in the [graph](#animation) above.

> [!NOTE]
> Reverse and very slow speeds (under 1/16×) play by seeking in the editor, so they can look less smooth there than in
> the render.

### Green screen

Add the **Green screen** effect to a clip. Press **Pick** and click the screen on the player (it shows the clip alone, as
it goes into the key; **Esc** cancels). **Matte** shows the key as black and white while you tune it.

<table>
<tr>
<td width="55%"><img src="docs/screenshots/edit-matte.webp" alt="The matte view: the lantern white on black, with its cord and tassel"></td>
<td><img src="docs/screenshots/frames-greenscreen.webp" alt="" width="100%"></td>
</tr>
</table>

- **Tolerance / Softness**: how far from the screen colour still counts as screen, and over what range it fades into the
  subject. The distance is in chroma, so shadows on the screen still key. A grey, black or white screen keys by brightness.
- **Despill** takes the screen's colour cast off the subject.
- **Edge expand** (grow / choke) and **Feather**, in pixels of the original footage.
- **Min area** removes small kept specks (noise, tracking marks); **Fill holes** closes small holes in the subject.

Everything but the colour is keyframeable. The key runs on the GPU, identically in the editor, the preview cache and the
render. Put colour effects after it.

In the example the lantern is a generated picture on a flat green background. The right frame is the lantern drifting over
the harbour with the key at a tolerance of 0.50, softness 0.14, despill 1.0.

In morphs, each picture uses its own clip's key, and a layer's matte multiplies into it. A layer can ignore the key.

### Compositions

A **composition** is a timeline used as media. **Nest** (**N**) turns the selected clips into one; **+ New** in the Media
panel starts an empty one. Double-click a composition clip to edit it (breadcrumb or **Esc** to go back). Inside, time is
local, 0 to its duration.

<img src="docs/screenshots/edit-composition.webp" alt="After nesting the spectrum and embers clips: Comp 1 in the Media panel, and its inspector with Time remap, Comp in and Loop" width="560">

A composition can be placed again and again, has an in-point and an optional loop, and can be [time remapped](#time-remapping-and-slow-motion).
Audio-reactive settings follow the song where each copy plays; a comp edited alone plays the song from its *Audition at*
point. The project camera applies to the main timeline only. **Un-nest** puts the contents back.

**Importing from other editors.** Export a timeline as **FCPXML** from DaVinci Resolve or Final Cut into the project
folder. It shows under *Timelines* in Media; double-click it. Each import makes a new composition with video tracks,
timing, retimes, position / zoom / rotation / opacity with keyframes, flips, cross fades and compound clips. Audio,
titles, effects, crop, blend modes and multicam are skipped, and a message names them.

### Camera, 3D and character layers

**Camera.** With nothing selected, the project inspector has a **Camera**. Keyframe *Pan X* for a slow truck: every layer
slides by its **Parallax depth** (3D group) relative to the camera's *Focus depth*. Layers at the focus stay put, layers
behind slide with the camera, and layers in front slide against it. Scale full-frame layers a little above 1 so the slide
never shows their edges.

**Transform on the player.** The **transform** button (or **R**) frames the selected clip on the player.

<img align="right" src="docs/screenshots/edit-transform.webp" alt="The transform handles on a lantern clip over the harbour: a frame with corner handles, a rotation knob above, and a target at the centre" width="480">

| Drag | Changes |
|---|---|
| inside the frame | **Offset X / Y** (**Shift** one axis) |
| a corner | **Scale** |
| the round knob | **Rotation** (**Shift**: 15° steps) |
| the target | **Center X / Y** (the transform centre); double-click recentres |

**Alt / ⌘** turns snapping off. These are the ordinary layer settings: an animated one is keyed at the playhead, and
auto-key applies.

<br clear="right">

**3D cards.** Each layer can be turned in perspective as a flat card: **Tilt X**, **Turn Y**, **Depth Z** and
**Perspective**, around its transform centre. A page hinged on its left edge is *Center X = 0*, *Turn Y* 90 → 0. Layers
never intersect in depth; each is flattened in stack order, like cut paper. **Tint** is a colour matrix applied before the
look filters: `multiply`, `colorize`, `fill`, `add`.

**Skeleton layers** (cut-out characters). A rig is a sprite atlas and a `rigs/<name>.rig.json`: bones with joints and
parents, and parts hung on bones. Add one from **+ Generator → Skeletons**. The inspector gets a group per bone. *Assemble*
0 → 1 flies the parts in. **Groove** bounces the character on the tempo map, feet planted. The format is documented at
the top of [src/gen/rig.ts](src/gen/rig.ts).

**Mesh deform** (**+ Generator → Deform → Mesh deform**) draws an image through a triangle mesh you can bend and keyframe.
✎ *Mesh* adds and moves points; ⤧ *Animate* keys the deform at the playhead with a soft falloff; ◇ *Rest key* keys the
rest pose. *Precompose → deform on top* stacks a deform over a deform.

### Other tools

- **Preview cache** (View → *cache*, off by default). While paused, the next 5 to 60 seconds, or the A/B range, render in
  the background with the real renderer at draft quality and then play at full speed (a green bar on the ruler). Edits
  invalidate only the frames they touch. Useful for heavy timelines with shaders and trails.
- **A / B range**: **I** and **O** set the in and out points (**Shift** clears), **L** loops them. The Render stage can
  render just this range.
- **Files straight onto the timeline**: drag pictures or videos from the desktop onto a track, onto a track edge for a
  new track, or paste with ⌘V.
- **History** and **tags** work here as in the other stages.

---

## Render

*Exporting.* Press **Render** in the top bar. **Back** (or **Esc** / **Tab**) returns to where you were.

![The Render stage after a six-second preview render: quality choices, range, threads, a finished progress card and the output listed](docs/screenshots/render.webp)

| Setting | Meaning |
|---|---|
| **Preview** | quarter-resolution generators, 960×540 output, proxies: to check timing and look, fast |
| **Draft** | half-resolution generators, full-size output, proxies |
| **Final** | full quality, original footage |
| **CRF override** | the encoder's quality number; blank uses the preset's default (lower is better quality, bigger file) |
| **Range** | the **whole song**, the **A → B** you set in Edit, a **custom** time range, or **from the playhead** |
| **Threads** | each thread renders one slice of the song in its own browser, then the slices are joined. More threads is faster but heavier; short ranges use fewer |
| **CPU priority** | *Below normal* keeps the machine responsive. Set at the start; it can't change while a render runs |

**Render** starts it. **Still at playhead** saves one frame as a picture. Progress shows frames done, the estimated time
left, elapsed time and speed, and the top bar keeps a small progress bar while you work elsewhere.

![The Render stage in progress: 28 of 180 frames at 26 frames a second, with a cancel button](docs/screenshots/render-running.webp)

Finished videos appear under **Outputs** and in `<project>/out/`, named from the project, the quality and the time, for
example `Paper_Lanterns-preview-2026-12-06-02-54.mp4`. Click one to open it in a new tab; the button beside it copies its full path. The
**Log** underneath has the details if something fails.

> [!TIP]
> Preview a range first. Set A and B around the part you changed, render a **Preview**, check it, and only then run a
> **Final** over the whole song.

Problems in a shader or rig stop a final render rather than rendering without it, so you never get a quietly wrong video.
The output matches the editor: the same code draws both.

---

## History

**H** (or the clock button in the top bar) opens the history of the stage you are in: Lyrics, the DAW session, Plan, or
the timeline.

![The history panel: three named snapshots on a line, each with Load, Fork and a menu, above the working state](docs/screenshots/history.webp)

- **Actions** lists every edit of this session, named as it happens ("Volume · Drums", "Move ‘Spectrum’") and grouped in
  time blocks. Click one to go back or forward to it. It is the same list ⌘Z walks.
- **Snapshots** are saves you name when things are in a good place: `rough cut`, `chorus graded`, `slower bridge`. Keep
  going, save again. They form a graph: save after loading an older one and it **forks** a branch. **Load**, **Fork**,
  **Diff** two, star the stable ones, add notes. Loading first keeps your unsaved work as an automatic snapshot.

Snapshots are stored in the project: `history/daw/`, `history/timeline/`, and `lyrics/versions/`.

---

## Keyboard shortcuts

Press **?** on any page for its own list. They are collected here. `⌘` is `Ctrl` on Windows and Linux.

**Everywhere:** ⌘Z / ⇧⌘Z undo and redo · **H** history · **F4** properties panel (Plan, Edit, DAW) · **?** this list.

<details>
<summary><b>Plan</b></summary>

| Keys | Action |
|---|---|
| drag empty space | box-select |
| wheel · middle-drag · Space+drag | pan |
| Ctrl/⌘ + wheel | zoom |
| click / Shift-click | select / toggle |
| drag a selected card | move the selection (**Alt**: free of the grid) |
| Enter / F2 | edit the card |
| arrows | go to the next card |
| Shift + arrows | move cards |
| Alt + arrows | resize cards |
| + / − | bigger / smaller card content (nothing selected: zoom) |
| drag any edge | resize |
| Ctrl+A | select all |
| Ctrl+C / X / V | copy / cut / paste (a picture card copies as its image; an image pastes as a card) |
| Ctrl+D / Ctrl+Shift+D | duplicate / duplicate as a reference |
| Ctrl+G / Ctrl+Shift+G | group / ungroup |
| Ctrl/⌘ + F | frame the selection (nothing selected: a new frame under the pointer) |
| Delete | delete |
| Esc | clear the selection |
| `#tag` | tag the card |
| `@name` | refer to the card titled `@name` |
| drag cards onto a board | move them there (**Alt**: copy) |
| hold dragged cards over a page card or a board | it opens, still dragging (**Esc** puts back) |
| *Blocking timeline* · Delete | take the blocks off the timeline |
| *Blocking timeline* · Alt + drag | place freely |
| *Blocking timeline* · double-click | a new card at that time |
| Tab | to Edit |

</details>

<details>
<summary><b>Lyrics</b></summary>

| Keys | Action |
|---|---|
| Space | play / pause (the song, or the click track before there is one) |
| ↑ ↓ | move the focus line |
| Enter | edit the focused line |
| Esc | finish editing / clear the selection |
| Alt+↑ ↓ | move the focused line (across blocks too) |
| B | split the block at the focused line |
| G / Shift+G | add / remove a bar of pause after the block |
| [ ] | previous / next block |
| Ctrl+C / V | copy / paste block |
| Ctrl+Shift+V | paste linked (shares lines with the original) |
| Ctrl+D / Ctrl+Shift+D | duplicate / duplicate linked |
| Delete | delete the selected block, span or tempo change |
| + − 0 | zoom in / out / fit |
| / | ask the AI |
| Alt+[ ] | cycle the AI's alternatives |
| R | raw text view |
| E | export |
| F | analysis |
| S | sound view (rhyme families) |
| H | history graph (versions, forks) |
| Ctrl+S | save a version |
| drag block | move (later blocks follow) · **Alt**: only this one |
| drag a track | paint the brush label · **Alt**: erase · **Ctrl**: paint over spans |

</details>

<details>
<summary><b>DAW</b></summary>

| Keys | Action |
|---|---|
| Space | play / pause |
| Enter | to the start (or the range start) |
| ← / → | playhead one beat (**Shift**: a bar) |
| L | loop on / off |
| I / O | loop start / end at the playhead |
| G | snap on / off (**Alt** while dragging: free) |
| + / −, ⌘ wheel | zoom |
| Shift+Z | fit the song |
| Alt + wheel | track height |
| Alt+Shift + drag | waveform scale (all tracks) |
| M / Shift+M | mute / solo the focused track |
| ⌘S | save |
| V / C / B | select / split / sweep tool |
| click lane | playhead |
| drag lane | select a range across tracks |
| click / Shift-click block | select |
| drag block | move (also to another track; a drop overwrites) |
| drag block edges | trim |
| drag top corners | fade in / out |
| double-click block | split there |
| S | split the selection / range at the playhead / range edges |
| Delete | delete blocks / cut the range out |
| ⌘C / ⌘X / ⌘V | copy / cut / paste at the playhead (focused track) |
| ⌘D | duplicate after itself |
| ⌘A | select all |
| sweep: drag → / ← | insert time / remove the time before the point, every track (**Shift**: one track) |

</details>

<details>
<summary><b>Media</b></summary>

| Keys | Action |
|---|---|
| arrows | move the selection (**Shift**: extend) |
| Enter | add at the playhead |
| F2 | rename the file |
| Delete | delete |
| Ctrl+A | select all |
| double-click | place on the timeline (compositions: open) |
| Ctrl+V | paste a picture or video as footage |
| Stock: Enter in the search box | search |
| Stock: click | select for download |
| Stock: Esc | close the preview / clear the selection |

</details>

<details>
<summary><b>Edit</b></summary>

| Keys | Action |
|---|---|
| Space | play / pause |
| ← / → | one frame (**Shift**: a beat) |
| Alt+← / → | nudge the selected lyric word 10 ms (**Shift**: 50 ms) |
| Home / End | start / end |
| [ ] | previous / next section, marker or cue |
| I / O | set A / B at the playhead (**Shift**: clear) |
| L | loop on / off |
| F | player full screen |
| R | transform handles on the player |
| M | add a marker |
| C | add a cue |
| T | tap the tempo |
| A | auto-key on / off |
| double-click a clip | isolate it on the player (compositions: open) |
| S | split the selected clip at the playhead |
| V / B | normal / ripple edit mode |
| N | nest the selection into a composition |
| Ctrl+G / Ctrl+Shift+G | group / ungroup |
| Ctrl+A | select all visible clips |
| Ctrl+C / V | copy / paste clips or keyframes (an image or video pastes as footage) |
| Ctrl+D | duplicate |
| Delete | delete clips, keyframes or the selected transition |
| 1 … 9 / 0 | tag the selected clips (again: off) / clear their tag |
| Esc | clear the selection · leave a group or composition · exit isolation |
| Alt + drag | duplicate / no snapping |
| Ctrl+S | save |
| click a property row | make it the current property |
| ⌘/Ctrl-click, Shift-click property names | select several / a range |
| ↑ ↓ | previous / next property |
| ← → | change its value (**Shift**: ×10) |
| ⌘/Ctrl + ← → | its previous / next keyframe |
| Enter / Esc | into its field / let it go |
| Ctrl + wheel | zoom (timeline, or the player) |
| Shift + wheel | scroll the timeline |
| Alt + wheel | track height |
| F2 | show / hide the Media panel |
| Shift+F | find stock footage |
| Tab | to Plan |

</details>

<details>
<summary><b>Morph editor</b></summary>

| Keys | Action |
|---|---|
| V · P · O · C · E | Select · Point · Outline · Hole · Seam |
| T · Z | Texture · Z-index |
| B · S · X | Brush · Clone · Eraser |
| K · D · H | Keep · Drop · Hidden paint |
| M | cycle original, layers and solo views |
| F | full-screen preview |
| ⌘J | duplicate the layer |

</details>

---

## Reference

### Writing shaders

GLSL fragment shaders live in two places, in the same format:

- **The library**, `phantasma/shaders/`: every project has these. Editing a library file changes every project that uses
  it. Copy it into the project's `shaders/` to make a variation.
- **A project's own**, `<project>/shaders/`.

The sub-folder says what a file is:

| Folder | Used as | Picked from |
|---|---|---|
| `generators/` | a clip of its own, no source needed | **+ Generator → Shaders / Project** |
| `effects/` | an effect on a clip's picture | **Effects → + effect → Stylize / Project** |
| `transitions/` | the transition at a cut | the cut's panel → **Shaders ▾** |

A file outside those folders goes by its `// @kind` line, or by what its code reads. The menus notice new files while
they are open and can create one from a template. The editor recompiles on save. GLSL errors are drawn on a generator
clip and shown on an effect or transition; an effect with errors passes the picture through, a transition cross fades,
and a final render stops rather than rendering without it.

**In the library**

- Generators: Nebula, Tunnel, Synth Grid, Spectrum Rings.
- Effects: Chromatic aberration, Film grain, Glitch, Glow, Handheld camera, Kaleidoscope, Pixelate, VHS / CRT, Vignette, Wave, Zoom blur.
- Transitions: Blur dissolve, Burn, Flash, Glitch cut, Iris, Pixelate, Push, Wipe, Zoom through.

**Header lines** become inspector controls and injected uniforms (don't declare them):

```glsl
// @name  Night window
// @desc  one line, shown as the tooltip in the menus
// @kind  effect                                  only needed outside the sub-folders (effect | generator | transition)
// @blend screen                                  blend mode of a new generator clip
// @travel                                        adds speed / drive / driveAmount params; uTravel runs on them
// @mipmaps                                       mipmaps on the input pictures, for textureLod blurs
// @tex   plate  dif1                wrap=clamp|repeat|mirror   → sampler2D t_plate, vec2 t_plate_size (media picker)
// @param speed  int    6  -24 24    group=Streaks hint="…"     → float u_speed   (keyframes + audio modulation work)
// @param tint   color  #ffd9b0                                 → vec4 u_tint
// @param on     bool   true                                    → float u_on (0/1)
// @param way    select left options=left,right,up              → float u_way (the option's index)
```

A **generator** just writes `outColor`. An **effect** reads the clip's picture with `src(uv)` (straight alpha):

```glsl
// @param split number 12 0 80
void main(){
  vec4 c = src(vUv);
  vec2 d = vec2(u_split * uPx, 0.0) / uRes;         // uPx = picture pixels per stage pixel
  outColor = vec4(src(vUv - d).r, c.g, src(vUv + d).b, c.a);
}
```

A **transition** reads both clips with `from(uv)` / `to(uv)` and `uProgress` (0 → 1). Colours are multiplied by alpha
there, so `mix()` just works. At 0 show only `from`, at 1 only `to`:

```glsl
// @param softness number 0.1 0.001 1
void main(){
  float edge = mix(-u_softness, 1.0 + u_softness, uProgress);
  outColor = mix(from(vUv), to(vUv), 1.0 - smoothstep(edge - u_softness, edge + u_softness, vUv.x));
}
```

Available everywhere: `uRes` (the picture's size), `uPx`, `uTime uTravel uBeat uPulse uBar uBass uMid uHigh uRms uOnset
uSpec[] spec() hash() noise() fbm()`, plus `uLayerT uFps uBpm uBeatPhase uBarPhase`, `luma()`, `screenB()` and
`coverUV(uv, texSize)`. `vUv` and texture coordinates both have their origin bottom-left. For seamless loops, drive all
motion from `fract(uTime / loopSec)` with whole cycles per loop.

The library's own files in [shaders/](shaders/) are good examples, and `src/gen/*-template.frag` are the starting
templates the menus use.

### Adding a visualizer

Write a `GenDef` ([src/gen/types.ts](src/gen/types.ts)): `params` (a schema that becomes the inspector UI) and
`draw(ctx, p, f)`, drawing in stage units (`f.W × f.H`) with `f.audio` (`bands`, `bars`, `scalar`, `wave`, `integral`) and
`f.beat`. Register it in [src/gen/registry.ts](src/gen/registry.ts). Keep `draw` a pure function of time so scrubbing and
parallel rendering stay exact. For GLSL no code is needed: drop a file in `shaders/`.

### Files and formats

| Path | What it is |
|---|---|
| `mv.project.json` | the project: lyrics sheet, word timing, plan boards, DAW session, tempo map, timeline tracks and clips |
| `stems/*.wav` | DAW tracks (one file each) |
| `footage/**`, plus added media folders | pictures and clips |
| `ideas/` | pictures on Plan boards, and raw generation results |
| `morph/<id>.json`, `morph/<id>/` | a morph's mesh and layers, and each layer's own picture files |
| `skills/<name>/SKILL.md` | project skills ([design/skills.md](design/skills.md)) |
| `shaders/`, `rigs/` | your GLSL files and character rigs |
| `history/`, `lyrics/versions/` | named snapshots |
| `stock/credits.json` | attribution for stock downloads |
| `_phantasma/` | everything generated: analysis, proxies, thumbnails, the DAW mix, optical flow, the preview cache, job history, backups |
| `out/` | renders |
| `.env` | API keys for this project (also readable from the phantasma folder) |

Settings that can be animated are stored as constants, or as `{ "$k": [{t, v, e, hi?, ho?, br?}], "$mod": [{src, amount,
release, curve, gate}] }`: keyframes in absolute song time, and modulation sources. [design/](design/) describes the
rest.

### Code layout

```
analyze/        audio analysis (60 Hz bands, beats, sections, tempo) and the local AI workers
src/core        schema, keyframes and modulation, audio data, tempo grid, project factories
src/gen         generators: visualizers, shapes, text, fills, particles; the shader loader
shaders/        library shaders: generators/ effects/ transitions/
src/comp        the Remotion composition: layers, blending, masks, effects
src/remotion    Remotion entry
src/editor      the React editor (Vite): player, timeline, inspector, Plan, Lyrics, DAW
server/         the editor's API: AI gateways, stock providers, jobs, skills, media scanning
scripts/        manage / edit / render / media / analyze CLIs
skills/         the starter skills
design/         design notes
```

---

## Credits and licence

The code is released under the [MIT licence](LICENSE). phantasma is built with React, Vite and
[Remotion](https://www.remotion.dev/), which has [its own licence](https://www.remotion.dev/license).

Some optional models (depth estimation, face parsing, image generation) are limited to non-commercial or research use,
so check their terms before commercial work. Stock footage keeps its provider's licence (Pexels, Pixabay); attribution is
recorded in the project's `stock/credits.json`. Check the provider's terms before publishing a video.

The pictures in this guide were generated for it with a local image model, and the song was synthesised for it. They are
there to show the editor, not as assets to reuse.
