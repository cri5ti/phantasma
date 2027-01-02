# Agent ideas

What would make it faster and better to build a film together in phantasma: the MCP tools, finding things, the editor, and the
way we work. Written by agents from real snags in real sessions, and by the person.

**How to use this file** (agents: also see [AGENT.md](AGENT.md))

- Read *Next up* at the start of a session.
- Something cost you extra calls, a wrong result, or the person's time? Add it here before the session ends: what happened,
  the idea, where in the code if you know. Met an idea again? Raise its count instead of adding it twice.
- These are suggestions. Build one only when the person asks. When it is built, or the person decides
  against it, move it to *Resolved* with the date and what came of it. Look there before suggesting something again.
- Keep it about the tool. No story, character or project details, and nothing private.

Size: **S** an hour or so of a person's work, **M** a day, **L** more. *Seen*: how often it got in the way.

## Next up

The five that would save the most, in this order: **B1**, **M1**, **S1**, **M3**, **M4**.

## Bugs

| # | What happens | Idea | Size | Seen |
|---|---|---|---|---|
| B1 | A second server on the same project (`npm run render`, `npm run still`, a test script) treats the first one's unfinished generations as its own: it resumes the running one, and marks the ones that wait in the queue as failed. Seen in the log for the first, read in the code for the second. A paid job could be finished and saved twice. | Resume only in the server the editor runs on: a "render only" switch for the others, or a lock file with the process id. `server/generateApi.ts`, "pick up what was running when the editor stopped" | S | 1 |
| B5 | `npm run render` and `npm run still` fail at once with `spawn chrome ENOENT` when started in the repository: the setting for Chrome is the bare name `chrome`, and the check "does this file exist" now finds the `chrome/` folder of the extension. | In `scripts/render.mjs` (`candidates`), accept only a full path or a real file, not a folder. Until then: set `MV_CHROME` to the full path | S | 1 |
| B6 | `npm run html` fails at once with `ERR_MODULE_NOT_FOUND … server/settings`: `scripts/html.mjs` runs `server/htmlCapture.ts` with node directly, and that file now imports `./settings` without an extension (and `settings.ts` imports more the same way). | Bundle it with esbuild first, as `tests/run.mjs` does | S | 1 |
| B7 | A render that fails in the editor leaves no trace on disk, so an agent asked about a crashed render has to guess the error and render the timeline again in pieces. | Write failed renders (composition, range, frame, error) to `_phantasma/jobs-history.jsonl` from `src/editor/RenderScreen.tsx` | S | 1 |
| B8 | A word in single stars (`*like this*`) shows with its stars on a card: cards know bold, lists and code, not italic. Agents write it for quotes and song lines all the time. | Draw it slanted, beside bold, in the card's text (`src/editor/plan/Card.tsx`) | S | many |

## Reviews: the loop we use most

| # | Snag | Idea | Size | Seen |
|---|---|---|---|---|
| R3 | The review note is written into the card's title, so the title is lost and long notes make long titles. | A note field of its own, shown under the picture, sent to agents as "note". **Not agreed, review later**: the person is not sure this is right; when they added their reviews the cards had no title, so none was lost. First look at real reviews: was a title ever overwritten? Shots of a grid have had notes of their own since 2026-12-29 | S | many |

## MCP tools

| # | Snag | Idea | Size | Seen |
|---|---|---|---|---|
| M1 | Agents cannot see the timeline. To check a cut they start a headless browser with a script of their own. | `edit_view_frames`: the open or a named composition at given times, as one labelled sheet. The renderer can already make a still of any composition (`src/render/export.ts`: `comp`, `still`) | M | many |
| M2 | `npm run still` and `npm run render` only do the main timeline. | A `--comp <id or name>` option | S | 3 |
| M3 | An agent cannot take back its own proposal that nobody has sent. Outdated ones are moved to a Rejected page, or get sent by mistake. | `plan_withdraw_proposal`, only for the agent's own unsent ones; and "replaces: card" when proposing a new version | S | 5 |
| M4 | `edit_get_timeline` only reads the open composition, so reading another one changes what the person sees. Each answer also repeats the full list of compositions. | A `comp` parameter that opens nothing; the list of compositions only on request | S | many |
| M5 | `plan_get_board` returns every card with its full text. (`frame` is built: one frame of a board. `plan_get_outline` gives the short form.) | A `titles_only` parameter | S | 2 |
| M6 | The answer to a proposal repeats the full prompt and all reference pictures, also for small changes. | A short form: the references by name, the warnings, and what is different from the last request of that card | S | many |
| M7 | Several tools work on whichever stage or board is open. | Every tool takes its target by id and never moves the person's view unless asked | M | 2 |
| M8 | Agents cannot see inside a clip. To judge a video, or to continue from its last frame, they cut frames out with a script. | `plan_view_images` on a clip: a sheet of frames spread over it, or `at: [0, "last"]`; and *Last frame as a card*, to use it as a reference for the next shot | S | 4 |
| M9 | A new project made from a song file: the length stayed 60 s with a song of 3:31, and the lyrics inside the file became a sheet where every `[singer / style]` note is a block of its own, with guessed times. Agents have to work out the real structure by hand. | Set the length from the song when it is added; read `[...]` lines in the file's lyrics as the heading of the block that follows, not as a block | S | 1 |
| M10 | `plan_split_image` trims the "plain border" of each cell, and on dark film stills it took black parts of the picture for border: 12 of 30 panels lost up to half their width and had to be cut again by hand. | Trim only what is close to the colour of the gutters and the same on every cell of a row or column; or keep all cells of a grid the same size | S | 1 |
| M12 | A card named `@x-sheet` was moved off the board while `@x` stayed. The validation reported every other missing sheet, but not this one: it seems to have been read as `@x` followed by "-sheet", so a request could go out without its reference and with no error. | `plan_validate_board` warns when a name is followed directly by `-word` and no card has the longer name | S | 1 |
| M13 | Finding photos of real places for location cards took scripts outside the app: searching, previews, cutting, then adding each with its source. Parallel searches got blocked by the picture sites. | `plan_find_photos`: search an open photo library by place, show a numbered sheet, add the picked ones with source and licence in `meta` | M | 1 |
| M14 | Turning approved storyboard sheets into stills on the timeline took pixel boxes worked out by hand, one cut per sheet, one footage call per sheet, and a typed list of every clip with its start and end. | `plan_split_image` with the same cell size for all and several sheets at once, and one call that puts a list of cards on a track at given start times, each lasting until the next | M | 1 |
| M15 | Moving cards to another board moves their pictures, but ChatGPT requests still waiting in the queue keep the full file paths from when they were sent. Moving a reference picture would break them, so the tidying had to wait for the queue. | Resolve the path through `movedPath` when the picture is served (`server/chatgptExt.ts`), or have `plan_move_cards` refuse, naming the waiting request | S | 1 |
| M16 | A reference card does not answer to the title of the card it shows: `[[Title]]` in a prompt found nothing although a reference to that card was right beside it. The proposal was made anyway, without the picture, and only a line "UNRESOLVED" in the long answer said so. | Let `[[Title]]` find the source of a reference card on the board (`src/core/planNames.ts`), and make an unresolved name an error when proposing, not a remark | S | 1 |
| M17 | `edit_add_effect` took a shader id that does not exist (`shader:film-grain` for `shader:@/effects/film-grain.frag`) and answered "Added". Nothing was drawn, and only setting a parameter later gave a hint ("it has: "). | Refuse an unknown shader with the closest ids, or accept the short name. `addEffect` in `src/editor/editTools.ts` | S | 1 |
| M18 | Reframing a finished 16:9 cut for five vertical shorts took sheets of frames, centres read off by eye and about 90 tool calls through a script. | `edit_make_short`: a range of a composition and an output size → a new composition, one clip per shot at the cuts, with the song position set; `focusX` from a detected or tracked subject as a first guess | M | 1 |
| M19 | Once a cut is turned into one composition, the section blocks on the boards say 0 clips, because they only look at the main timeline. A clip generated inside a block would also put itself on the main timeline, over the finished film. So shots can't be kept in the block of their section. | `clipsIn` and `autoMain` in `src/editor/plan/blocks.ts`: look inside the composition that covers the section, and put nothing on the main timeline by itself when one does | S | 1 |
| M20 | After `plan_arrange`, marking its new frames done takes a second call with the ids from the answer: it can't set a status, and `plan_update_cards` refuses a frame's label. | `status` on a frame of `plan_arrange`, and labels accepted in `plan_update_cards` | S | 1 |
| M21 | Match areas (the same thing marked in two frames, and the clip corrected to fit) is for the person's hand only. An agent asked to make a colour consistent across shots has to guess wheel values with `edit_set_effect`. | `edit_match_areas`: a clip, a reference clip, and pairs of circles in shares of the frame with their times; answer with how far off each pair was and is. `src/editor/areaMatch.ts` has the parts | S | 1 |

## Storyboard

| # | Snag | Idea | Size | Seen |
|---|---|---|---|---|
| S1 | Putting pictures on a scene means reading every line's times and typing 28 starts and ends. | `storyboard_set_shots`: a list of *script line (or lines) → card*. The tool works out the times, and the pictures follow when a line gets longer | M | 1 |
| S2 | The timing is an estimate until there are voices. | **Table read**: make rough voices for a scene's lines in one go, and time the lines by them | M | 2 |
| S3 | Swapping a shot for another panel of the same grid takes several steps. | Right-click a picture → *Other options*: the panels of the grid it came from (cut cards now know it: `derived`), and earlier takes | M | 1 |
| S4 | It is hard to see what is still missing. | A colour for each shot (no picture, sketch, approved still, clip), and a count per scene | S | 1 |
| S5 | A shot goes from sketch to still to clip in different places. | One shot = one item with its versions; the storyboard and the edit both show the newest approved one | L | 3 |

## Making pictures that match

| # | Snag | Idea | Size | Seen |
|---|---|---|---|---|
| P1 | A reverse angle put a door on the wrong side. Text about left and right is easy to get wrong, for people and models. | **Floor plan card** for a place: walls, doors with their hinges, furniture. Pick a camera spot on it and get the right "what is on the left" text, or a simple 3D picture as a reference. The 3D stage and the POC stage could make that picture | L | 3 |
| P2 | The same rules for a grid (columns, thin lines, numbers, no other text) are typed into every prompt. | Shared cards `@grid-9-choices` and `@grid-4-one-move`, offered on a new board | S | many |
| P3 | A panel cut from a grid is only about 550 pixels wide. | **Make this panel full size**: a new request with the panel as its base, the same references, and its one line of the prompt | M | many |
| P4 | A place or a person is described again on every board. | A project library of approved places, people, looks and props, which every board can name | M | 3 |
| P5 | Things to check are found by eye after the picture is made (headset, screens, door, hands). | A checklist on a shared card; the agent checks each result against it before calling the person | S | 4 |

## Finding things

| # | Snag | Idea | Size | Seen |
|---|---|---|---|---|
| F1 | A new session has to work out where we stopped. | A **status** card per scene, kept by the agent: done, waiting for the person, next. Shown first by `plan_get_overview` | S | many |
| F2 | Decisions are spread over titles, metadata and chat. | A short **Decisions** list per project: date, what, why | S | 3 |
| F3 | From a clip on the timeline there is no quick way to its card, prompt and storyboard. | *Show where this comes from* on clips, for people and agents | M | 2 |
| F4 | Files have random endings (`-0ce4b059`), so names say little. | Crops named after their card: `scene-shot-panel` | S | 3 |

## Working on phantasma itself

| # | Snag | Idea | Size | Seen |
|---|---|---|---|---|
| W1 | Changes are tried in a copy, away from the person's open editor. Copying the folder takes many GB (models, Python environments), and each session writes its own headless check of the editor. | `npm run scratch`: a copy of the files git knows, with `node_modules` linked and a small throwaway project, and a kept headless check to extend. It should also wait until the editor is ready: store loaded, project media there, boot splash gone (clicks before that are lost). And take a free port: two sessions' test servers met on the same one, and the page of the wrong one answered | S | 6 |
| W2 | A new test file that used `test` from `node:test` was skipped without a word: the run said all was well. | `tests/run.mjs` says which test files registered nothing through `it` (`tests/each.ts`), and fails | S | 2 |
| W3 | The pictures in the docs go out of date with every change to the editor, and each refresh is a script written from nothing: open a copy, set the view, wait, crop. | `npm run shots`: one short recipe for each picture (project, stage, selection, time, crop), run on a copy, all or one by name. Goes well with W1 | M | 1 |

## How we work

Habits that already paid off. Move one to AGENT.md when it has proved itself.

- Ask the big question first. Settle the place and the clothes before making shots in them; much was made twice otherwise.
- Make at most three grids at a time, and only when the picks do not depend on each other.
- One line of answer is enough: "place 2, coat 3, keep faces 1 3 4".
- The person says which options are fine. That is the whole answer: the others need no mark, and need not be kept.
- Before a new version, look at the approved pictures of the same place, not only at the text about it.

## Resolved

Built, or decided against. Newest first.

| # | Date | What was asked | What came of it |
|---|---|---|---|
| V1, V2 | 2027-01-02 | Boards where every card has the same weight, with tall empty bars beside long prompts | **Built.** Finished shots fold to their approved clip, replaced takes and long texts too; rows keep each card's own height; Fit goes down to 3%. Boards from before keep the widths agents gave their frames: *Tidy → Frames as wide as what they hold* |
| V3, V4 | 2027-01-02 | See what an agent changed since the last look, and which words | **Built.** Marked until the card was clicked, with the changed words and the agent's `why`. The log keeps texts up to 20,000 characters |
| V5, M11, part of M5 | 2027-01-02 | A short form of a board, and tidying one in a single call | **Built.** `plan_get_outline` (2,100 characters for a board of 137 cards, was 35,000), `plan_arrange`, and `frame` on `plan_get_board` |
| R1 | 2026-12-29 | Find the person's reviews without reading a whole board | **Built.** Changes to cards are logged. `plan_get_changes`: the newest, or since a time, by whom, only reviews |
| R2 | 2026-12-29 | Judge each panel of a grid | **Built.** Approve, reject and note in the *shot by shot* view. Cut cards know their source and take over its verdict |
| B2 | 2026-12-29 | A crop of a generated picture did not count as generated | **Fixed** by the same link. Crops made earlier have none |
| B3 | 2026-12-29 | A picture in a media folder was listed as text | **Fixed.** Paths with spaces and brackets broke the link |
| B4 | 2026-12-29 | `roles` with an unknown path was accepted in silence | **Fixed.** An error that lists the right paths; also for a use the model does not take. Roles by card id: not built |
| R4 | 2026-12-29 | A *Pick this one* tool | **Not needed.** Outcomes differ: sometimes only the idea is liked. The person says which ones are fine, and the others need not be kept |
| R5 | 2026-12-29 | More marks: *redo*, *later* | **Decided against.** No more statuses: they would all only say that more work is needed |
