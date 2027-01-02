---
name: phantasma-plan
description: How to build prompts from cards on phantasma's Plan boards and generate pictures, video and dialogue from them with the phantasma MCP tools (plan_*). Use when working on a phantasma project's boards, shots, storyboards, contact-sheet grids, shared look / character / location cards, @name references, or before calling plan_prepare_generation.
---

# Phantasma: prompts made of cards

Generation models remember nothing between requests. On a Plan board, everything a prompt needs lives on cards, and a
prompt is put together by naming them with `@name`. Write each fact once, on one card, and reference it everywhere.

The rules below come from `expandPrompt` in `src/core/gen.ts` and `src/core/planNames.ts`. If something behaves
differently, trust the code and fix this file.

## What `@name` becomes

A card is referable when its **title** is `@something`. What the model receives depends on what the card holds and where
the name is written:

| The card holds | `@name` alone on its line | `@name` inside a sentence |
|---|---|---|
| text only | the whole text, right there | the bare name; the text is added once at the end as `name: text` |
| picture only | `@Image1` | `@Image1` |
| text and picture | `@Image1: text`, right there, when written in the prompt itself; only `@Image1` when written on a card, with the text added at the end | `@Image1`; the text is added at the end as `@Image1: text` |

- Pictures, clips and audio are attached to the request as references and numbered in the order they are first reached
  (`@Image1`, `@Video1`, `@Audio1`; some models use `<<<image_1>>>`).
- "Alone" allows blanks and `. , ; :` around the name. A list dash (`- @look`) does not count as alone.
- It is recursive: names in a card's text are resolved too. Each card's text and each file is sent once.
- A name written **on a card** stands for that card's **first** picture only, though all its pictures are attached. Keep
  one picture per reference card and give each its own name.
- `@card` is the selected cards (`select` in the tools). It works only in the prompt itself, not in a card's text.
- `[[Title]]` names a card of the same board by its title. A drawn link (`plan_link_cards`) also pulls the other card in.
- On a card, `@Image2` is that card's own second picture. In the prompt itself it is the request's second picture.

Not sent: the card's title, its metadata (`meta`), and `#tags` at the end of a line. **Everything else in the text is
sent**, so notes to people belong in `meta`, not in the text.

### Example

| Card | Text |
|---|---|
| `@mug` | `a clean white ceramic mug` |
| `@hero` | *(a picture only)* |
| `@man` | `The man is @hero, in a navy jumper.` |
| `@shot-01` | `85 mm at f/1.4. A hand sets down the @mug.` |
| `@prompt` | see below |

```
One film still.

@man

@shot-01
```

Generating `@prompt` (prompt `@card`, that card selected) sends the picture of `@hero` and:

```
One film still.

The man is @Image1, in a navy jumper.

85 mm at f/1.4. A hand sets down the mug.

mug: a clean white ceramic mug
```

## Which card a name finds

The nearest one, looking outwards from the card the words are on: its frame, the frames around it, the rest of its
page, then the page above, and so on. Last come boards with **Global references** on. Other boards are not seen, and
neither are the pages *below* the board (a card moved onto a sub-page can no longer be named from the parent board).

- Two cards of one name at the same step are ambiguous and neither is used. Keep names unique on a board.
- To use a card from another board, put a reference to it on this one (`plan_add_references`).
- The longest matching name wins: `@room-ref-1` is not read as `@room`.
- A card with a `voice_id` is still an ordinary text card in picture and video prompts. Don't write the speaker's name
  with an `@` there; give the character's looks a card of its own (`@man`, `@char:David`).

## How to lay out a scene's board

1. **Reference pictures**: one picture per card, each named (`@room-ref-1`, `@char:David`).
2. **Shared**: one text card per thing that must stay the same.
   - `@man`, `@room`: say which picture shows what, and what to take from it or ignore.
   - `@look`: light, palette, lens character, framing. `@screens`, `@mug`, `@cube`: single props and rules.
3. **Shots**: one card per shot, in script order, named `@shot-01-over-desk`. The text is only what the camera sees:
   lens and aperture, camera position, framing, subject. Mention props by name (`the @mug`). Put the script line,
   action, sound and use in `meta`.
4. **Final prompt**: one card made almost only of names, each alone on its line. It says what to make, then lists the
   shared cards, then the shots.
5. **Results** next to the prompt that made them. Drafts the person rejected go to a "Rejected" page; don't delete them.

A contact sheet's prompt card:

```
Make one image: a contact sheet of nine film stills, 3 columns by 3 rows, every panel 16:9, thin black lines between
them. No numbers or captions.

@man

@room

@look

Row 1, left panel:
@shot-01-over-desk

Row 1, middle panel:
@shot-03-five-strokes
```

To change the light everywhere, edit `@look` and generate again. To make one shot by itself, write a prompt card with
the same shared cards and that one shot. Don't copy text between cards, and don't write "same as before".

## Generating

1. `plan_get_overview`, then `plan_get_outline`: what is there and how far each shot is. Read cards in full only where you work: `plan_get_board` with
   `frame`, or `plan_get_cards`. What the person changed since you last looked: `plan_get_changes`.
2. `plan_list_generation_models` (with `model` for one model's parameters): what is set up, what it costs, which references
   it takes. Leaving out the gateway can select `fake`, which makes placeholder files.
3. `plan_prepare_generation` with `prompt: "@card"`, `select: ["<prompt card id>"]`, and `in: "<frame id>"` for where the
   result goes. For several requests use `plan_prepare_generation_batch`.
4. **Read "message the model gets" in the answer.** Check that every text card is in it, that the pictures are the ones you
   meant in the order you meant, and that there are no errors about names.
5. The person sends or discards it in the editor; you cannot. `wait: 0` returns at once, and `plan_wait_generations` waits
   for the outcome.
6. Look at the result (`plan_view_images`) before saying that it worked.

- A proposal keeps the request as it was when you made it. If the cards change afterwards, have the person discard it and
  propose again.
- `CANCELLED` means the person discarded it. Don't propose the same thing again unless they ask.
- Only the person approves results. If a request uses a generated card that is not approved (each card says so), the tool refuses: ask, and
  pass `use_unapproved: true` only after a yes. Approving does not add to the footage; `plan_add_to_footage` does,
  into the board's media folder (`plan_set_media_folder`, e.g. "scene 2") unless you name another.
- "I added my reviews": `plan_get_changes` with `reviews: true`, `by: "person"` and `since` (the time your last answer gave). A grid may be
  judged shot by shot: use the approved shots, and read the notes on the others. A picture cut from another has its shot's verdict.
- Give every request a `name` (short and telling: `scene2-shot3-wide`): it is what the file is called everywhere.
- Propose one version (`count: 1`) unless asked for more.

### Video

- `roles` says what each picture is for, by its path as it is now (an unknown path is an error that lists the right ones): `reference`, `first_frame`, `last_frame`, `video`, `audio`, `mask`,
  `off`. A frame has no number: its name becomes "the first frame".
- A first frame fixes light, props and framing. To change those, make a new still first.
- Describe continuous action from the first frame, one main camera path, and what is heard.
- A clip must do what scaling the still cannot. Send the camera through space (an arc, a track past foreground objects, a
  crane over something, following a hand), with near, middle and far layers, a focus pull or a reveal, and an end frame
  composed differently from the first. No plain push-ins, and no shared motion card that says nothing may change.
- A wide still that is sharp all over makes a flat clip as a first frame: use it as a `reference` and describe the opening
  composition in words.
- Never propose a clip from a single picture. A moving camera shows what the first picture does not, and the model invents it.
  First make a storyboard sheet of that shot (2 × 2 stills of the one camera move, start to end, no numbers), have the person
  approve it, then send it as a `reference` with the shot's frame and pictures of the room from the same side.
  `muse-video-2-ext`: reference pictures and a first frame are different modes, so send all as `reference` and say in
  words that the clip opens on the sheet's first panel, is one full-frame take, and never shows the grid.
- Say what each side of a thing looks like when the camera can see both (a monitor's screen, and its back), and which wall
  is on which side of the frame. A shared "screens are green" line painted green on the backs of monitors seen from behind.
- Text cards work the same way, but still-picture shot cards have no action in them: write it in the video's prompt card.

### Dialogue (`what: "audio"`)

- One turn a line on a take card: `@Daniel: [muttering] Give me a break...`. Words in brackets direct the delivery.
- Each speaker needs a card titled `@Daniel` with a line `voice_id: ...`. In audio requests the rest of that card is not sent.

## Moving things around

- Boards and frames lay themselves out. Say where a card goes (`in`, `after`, `frame`), never its position or a width.
- **A frame for each shot**, labelled with its time and a short name (`0:22.2 · fingers touch`), in a frame for its scene. Everything of a shot goes
  in its frame: still, prompt, every take. Once its clip is approved the editor folds the frame to the clip, and rejected takes go
  behind the newer one, so retries need no tidying. Make a scene's board a column (`plan_create_board` does), and leave layouts on auto.
- To put a board in order, send the whole outline once with `plan_arrange` (`into` for one frame). Not one call for each frame.
- When you change a text, give `why` in a few words the person knows (`your note: fixed camera`). They see it on the card with the changed
  words. Change only the words that need it: a text written anew cannot be compared.
- `plan_put_in_frame` reorders or moves on the same board, `plan_move_cards` moves to another board or page.
- `plan_update_cards` with `text` keeps the card's pictures unless `drop_pictures` is set. `meta` is merged.
- Deleting a frame keeps the cards in it. Delete cards only when the person asked for it.
- The board is live: the person may be editing it too. Work through the tools, not the project's files.

More: `docs/plan.md`, `docs/generate.md`. The skills in `skills/` (`/video_gen` and others) are a different thing: prompt
writers that run inside the app.
