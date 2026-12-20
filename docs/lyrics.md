# Lyrics

[Documentation](README.md)

The Lyrics stage holds the lyric sheet: song structure in bars at a planned tempo, the lines of each section, arrangement
layers and an energy curve. The sheet can be written before a recording exists and aligned to the recording afterwards.
Design notes: [design/lyrics.md](../design/lyrics.md).

![Lyrics stage with the sheet on the left, a vertical bar timeline with layer columns in the middle and the AI chat on the right](screenshots/lyrics.webp)

## Header

- Tempo (`bpm`), meter, estimated duration against a target duration.
- **Templates**: common song structures. **Raw**: the sheet as plain text. **Style**: the style description. **Tags**: word
  tags.
- **Song ▾**: link with the recording ([Word timing](#word-timing)). Play, zoom, **meter** and **sound** toggles.
- **Analysis**, **Board**, **History**, **Export** and the AI chat.

## Blocks and lines

- A block is a verse, chorus, bridge or other section. Dragging a block moves it and later blocks follow (**Alt** moves only
  that block). The bottom edge sets the length in bars (**Shift**: beats). Double-clicking empty space creates a block. Gaps
  are hatched.
- **Linked repeats**: **Ctrl+Shift+V** pastes a block that shares its lines with the original. An edit to one linked block
  changes all of them. Unlinking makes a block independent.
- Clicking a line edits it. Text in square brackets (`[building]`, `[felt piano, distant water]`) is a direction. Directions
  are classified (section, performance, dynamics, instrument, adlib) and coloured. `(text)` marks an adlib.
- With **meter** on, each line shows its syllable count and a rhyme letter. Lines that are too dense for the tempo are
  flagged.
- Word tags: dragging across words offers **keep** (the AI may not change the word), **replace** and **note**.
- **Raw** accepts pasted lyrics. `[Verse 1]` headers split the text into blocks. **Timing** puts an SRT-like
  `00:11.85 --> 00:14.59` stamp in front of every sung line, taken from the timed lyrics. Editing a stamp moves that
  line in the song, and a stamp typed on a line with no timing yet gives it timed words. This works on the main lyrics
  only.

## Timeline

Time runs downwards. Columns next to the blocks:

- **BPM**: tempo spans, with an optional ramp.
- **Layers**: arrangement labels such as `female`, `piano + bass`, `drums + strings`. A label is chosen under *paint* and
  applied by dragging down a column. **Alt** erases.
- **Energy**: a curve from low to high intensity.
- **Analysis lanes**: song loudness, syllable density, breath (unbroken singing, red when too long), hooks, and an AI
  emotion lane.

**Song ▾ → Set energy from the sound** replaces the energy curve with the song's loudness in one undo step.

## Sound view

**S** colours words by rhyme family.

![Sound view with rhyme families coloured](screenshots/lyrics-sound.webp)

## Analysis

**Analysis** (**F**) measures the lyrics against the tempo and the structure. Measures state amounts. Findings flag
mismatches, for example a dense verse next to a sparse chorus.

![Profile tab of the analysis with length, hook, density, repetition, radar chart, recurring phrases and a per-block table](screenshots/lyrics-analysis.webp)

- Tabs: **Findings**, **Profile**, **Shape**, **Targets** (goals per section type), **Song** (plan compared with the
  recording).
- Measures are computed locally. **Analyse meaning** sends the text to the AI for imagery and narrative, only when pressed.

## Word timing

The **Song ▾** menu aligns the sheet to a recording:

- **Transcribe + align**: transcribes the song (the vocal stem when there is one) with OpenAI `whisper-1`, then aligns the
  sheet's text to the transcript word by word. The sheet's words and line breaks are kept. The transcript supplies timing.
  Missed words are interpolated.
- **Re-align**: repeats the alignment from the saved transcript (`_phantasma/lyrics/transcript.json`). No API call.
- **Isolate vocals** and **Refine word timing**: local Demucs separation and forced alignment
  ([Getting started](getting-started.md#local-ai-tools)).
- **Language**: language for transcription.
- **Adopt song timing**, **Use song tempo**: take the recording's timing or tempo map into the sheet.
- **New lyrics from transcript**, **New main lyrics from timed lyrics**: create a sheet from the transcript or from timed
  lyrics.
- **Load .txt / .lrc**, **Download .srt / .lrc**: import and export.

Word timing is adjusted on the [Edit](edit.md#lyrics-lane) timeline. Every run is listed in the AI log.

## AI chat

**/** opens the chat. It receives the sheet, the style, word tags and the cards pinned for the lyrics AI. Quick prompts:
Tighten these lines, Give me 3 alternatives, Less literal more imagery, Fix the meter to match verse 1, Suggest layers for
this block, Draft a chorus hook. Proposals are applied only when accepted. **Alt+[** and **Alt+]** cycle alternatives.

![Lyrics chat with proposed rewrites](screenshots/lyrics-ai.webp)

## Export

**Export** (**E**) produces text for song-generation services: a style string and lyrics with directions.

![Export dialog with a style string and lyrics with section headers](screenshots/lyrics-export.webp)

- **layers**: where arrangement layers are written (for example in the section header).
- **pauses as [Instrumental break]**, **energy words** (low, mid, high energy).
- **limits**: character limits for style and lyrics (defaults 1000 and 5000) with counters.
- **Copy** per field and **Copy all**.

## Versions

**History** (**H**) shows saved versions of the sheet as a graph. **Ctrl+S** saves a version. Saving after loading an older
version creates a branch. Versions are stored in `lyrics/versions/`. See [History](history.md).

## Shortcuts

See [Keyboard shortcuts](shortcuts.md#lyrics).
