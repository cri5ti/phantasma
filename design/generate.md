# Plan → Generate

Text, pictures and video from cards, through a choice of gateways. The **Generate…** button of a board (also in the
cards' right-click menu) opens one bar: **Text / Images / Video** · **via** gateway · model, then the prompt, the
references it brings, the model's parameters, the price, **Preview** and **Generate**.

Code: `src/core/gen.ts` (types, prompt expansion), `src/core/genPrice.ts` (list prices), `server/generateApi.ts`
(jobs), `server/gateways/*` (adapters), `src/editor/plan/gen/*` (UI).

## Gateways

| id | text | images | video | needs | notes |
|----|------|--------|-------|-------|-------|
| `openai` | ✓ | ✓ | – | `OPENAI_API_KEY` | OpenAI shut its video API down on 2026-09-24. Image cost is worked out from the reported tokens |
| `anthropic` | ✓ | – | – | `ANTHROPIC_API_KEY` | models and what each takes come from the account's model list |
| `apimart` | ✓ | ✓ | ✓ | `APIMART_API_KEY` | models, parameters, prices and balance come from its API |
| `local` | – | ✓ | – | `.venv-mflux` | DreamLite Mobile, the queue of `server/imageApi.ts` |
| `sdxl` | – | ✓ | – | `.venv-sdxl`, `.models/sdxl-turbo-fp16` | SDXL-Turbo fp16 (diffusers, warm worker `analyze/sdxlworker.py`). `server/sdxlApi.ts` does the first-use setup (uv venv + packages, then a resumable download of the fp16 files from Hugging Face) as one `download` job in the Log (bytes, speed, ETA); the generation that asked for it shows the same progress and waits for it |
| `fake` | ✓ | ✓ | ✓ | `ffmpeg` | a mock of APIMart on this machine; costs nothing |

Nothing chosen yet means **fake**, so a first click spends nothing. The request count (×) is picked from a list and
is back to 1 in every new session.

### The fake gateway

`gateways/fake.ts` is a mock **transport** under the real APIMart adapter, so model schemas, uploads, submission,
polling, downloads, quotes and balance are the code a paid request runs. Pictures and clips are made with ffmpeg:
a gradient with the request written on it, the first / last frame as the background, the other references as
thumbnails, a tone for sound. The `simulate` parameter: `slow`, `fail` (the task fails), `reject` (refused at
submission), `flaky` (polling errors for a while). `fake-writer-broken` is a text model that errors. Its wallet and
tasks are in `_phantasma/gen-cache/fake/`.

It proves the pipeline, not APIMart: the mock follows APIMart's documentation as read on 2026-12-05 and has not been
checked against the live service.

## The prompt

- `@card` — the selected cards (a group brings its cards, a reference its source). With cards selected and the box
  untouched, the prompt **is** `@card`.
- `@name` — a card titled `@name`, the nearest one: from the selection's frame outwards, then up the pages, then the
  boards with global references ([plan.md](plan.md)). `[[Title]]` — a card of this board.
- Cards named inside those cards' words, and cards they link to, are defined once below the prompt (`name: …`).
- A card's pictures and clips become references. Each is given a use the model offers (reference, first frame, last
  frame, mask, video input) or *not sent*. Pictures pasted into the prompt are references too. Cards are taken in the
  order the words come to them.

### Reindex references (on by default)

Files are numbered per kind, in the order sent, and named `@Image1`, `@Video1`, `@Audio1` (Kling V4's syntax;
`kling-v3-omni` and `kling-video-o1` get `<<<image_1>>>`: `ModelInfo.tagStyle`).

- `@name` of a card with pictures becomes its first file's tag: `@char1 meets @char2` → `@Image1 meets @Image2`, and
  below, `@Image1: <char1's words>` (all of its tags when it has several). A card without pictures keeps its name; a
  picture used as a frame has no number and is called `the first frame`.
- A picture-only card named `@ImageN`, `@VideoN`, or `@AudioN` contributes its first file of that kind when
  mentioned by name. Include the whole card with `@card`, a `[[Title]]` link, or a board link to use all its files.
- `@ImageN` written **in a card** names the corresponding card if one exists. Otherwise it means that card's own Nth
  picture, and is renumbered to where that picture ends up.
- `@ImageN` written **in the prompt box** means the Nth file of the request.

Off: names stay names and tags stay as written. Frames and files not sent are never numbered.

### References that point nowhere

An unknown or ambiguous `@name` (several cards of that name in the nearest place that has it), `@card` with nothing selected (or written in a card), `@ImageN` past the card's or the request's
files, a tag for a picture that is not sent, and a `[[Title]]` no card has: **red** on the cards (`noteMarks`; hover
for why), listed in red in the bar, and red in the preview and in a job's details (`promptMarks`, `spec.invalid`). The
words are sent as written; nothing is blocked.

**Preview** shows the message as expanded, the prompt as written, every reference with the request field it goes in,
the parameters (sent, or left to the API's default), size / aspect / length, the exact request body (files as
placeholders) and the quote. `POST /api/generate/preview` builds it with the same function that builds the request.

## Parameters

A model is described by `ModelInfo { params: ParamSpec[], slots: RefSlot[] }`; the controls are built from that.
For APIMart it is converted from `GET /v1/models?expand=parameters` (JSON Schema): fields that take URLs become
reference slots, the rest become controls, and **extra fields** (a JSON object) reaches anything the schema leaves
out. Only what was set is sent. The list is cached a day in `_phantasma/gen-cache/`; ⟳ fetches it again.
OpenAI's parameters are written out in `gateways/openai.ts`; Anthropic's follow each model's capabilities.

**APIMart's live schemas are mostly generic** (seen 2026-12-05: nearly all 64 video models publish the same fields,
`resolution` and `aspect_ratio` as bare strings). `withKnownChoices` fills the choices in from the price list — the
resolutions a model is priced at, its fixed lengths — and offers the usual aspect ratios; all can be typed over.

## The model list

`ModelPicker.tsx` (a list of its own: a `<select>` can hold no buttons): filter, **sort by name / price**, **star** a
model to keep it on top (per gateway, in this browser). Each model shows its **list price in credits** (10 = $1) at
the resolution / length / sound set in the form, else a **720p 5 s** clip (a 1K picture; text: per 1M tokens in / out).
A model that can't do what is set shows its nearest, with that written beside the figure; `std` = a base rate where
the list names only dearer sizes.

Prices are APIMart's **public** list (`GET /api/pricing/model`, no key sent; one request a model, four at a time,
cached a day), normalized by `priceFromApimart` and worked out by `priceAt`. They are for comparing: the figure under
the form is the account's own quote, which discounts and modes can move.

## Cost

APIMart: a quote for the chosen parameters (`/v1/pricing/model`), the balance (`/v1/balance`), and what each task was
actually charged. OpenAI / Anthropic publish no quote: the bar says *billed by tokens*, and for GPT Image 2 / 2.5 /
2.6 the cost is computed afterwards from the usage (rates in `gateways/openai.ts`) and offered as "last one like this".

## Waiting cards and jobs

Generate puts a card with `gen: { job, what, label, at, aspect?, error?, ticket? }` on the board at once. In an auto
layout (design/plan.md) it goes right after the last of the cards it is made from, in their frame (`Placer.after`,
`watch.ts: putCards` → `actions.ts: flowPlace`). On a free board / in a free frame `core/place.ts` finds room: a free
spot around the selected cards (right, below, left, above), several as a block; cards made from a free frame go into it,
inside what it shows if there is room, else past its bounds the way it already scrolls (both ways or neither: its longer
side), and the frame scrolls to them.

**Proposals** (`gen/proposal.ts`): what an outside agent prepares (`plan_prepare_generation(_batch)`, `gen/agent.ts`) is a
card with `proposal: { spec, count, gateway, paid, cost?, aspect?, ticket, at }`, placed the same way (`wish.ts`:
`boardPlacer` needs no canvas; the agent's `in` / `after` / `block` / `frame` / `layout.at` override it), saved with the
project. The review (`BatchDialog.tsx` over `batch.ts`, one tab per proposal card; later proposals on the same board join
the open one) sends (`watch.ts: sendProposal`: the card becomes the first job's waiting card, more jobs' cards follow it),
discards (the card goes) or closes (**Later**: the cards stay). The card itself has Generate / Review / discard, and so
does the selection menu. Each proposal has a ticket (`outcome.ts`) the agent's call waits on; the ticket id is written on
the card (`proposal.ticket` → `gen.ticket` → `source.ticket`), so `restoreTickets` rebuilds them after a reload and
`plan_wait_generations` still works. A proposal card that is gone (deleted, undone) cancels its ticket when looked at. Jobs run **in the
server** and are written to `_phantasma/gen-jobs.json` (the latest 200, and any still in the Jobs panel; older ones
move to `_phantasma/gen-history.jsonl`):

- Closing the tab loses nothing. After a restart, tasks a gateway had already accepted are waited for again; a
  request that was still unanswered is marked as such (it may have been charged).
- Nothing paid is ever retried by itself — not by the SDKs either (`maxRetries: 0`). **Retry** is a click and sends
  the request again; **check again** only asks about the task that exists.
- **Stop** stops waiting. A request already sent may still be charged.
- `gen/watch.ts` writes results onto waiting cards with `store.amend`: into every state of the undo log, adding no
  action. Undo removes the card you asked for; redo brings it back filled.
- Results are files in `<project>/ideas/`; a result whose card was deleted can be put back from its details.
- Every request is an AI log run (`gen-text`, `gen-image`, `gen-video`).

## The Jobs panel and the history

The topbar's Jobs button (`JobsPanel.tsx`) spins and counts what runs; a badge counts generations that ended without
being looked at (red if one failed). The panel lists **Generations** apart from **Other jobs** (flow, analysis, render,
media scan).

- A generation stays listed until **dismissed**: its ✕, **Dismiss all** at the bottom, opening its result (a picture
  seen or a clip played in the viewer; a written card opened for editing), answering the questions it asked, or **retry**
  (the new request takes its place). A running one has stop instead.
- A click goes to its card — waiting, filled or asking, on any board — and counts it as looked at. With no card left, it
  opens the job's details.
- The state is `notice: 'new' | 'seen'` on the job (unset = dismissed), kept by the server: a reload or restart loses
  nothing. Generations from before the panel listed them are only in the history.
- **History** (also the clock button of the Generate bar): every generation in a table — result, type, model, size,
  credits, cost, when — filtered by type, model and outcome, with the total charged (the fake gateway's money is not
  counted). Size is measured from the file (`server/mediaInfo.ts`, ffprobe); ≈ marks what was only asked for or quoted.
  **Other jobs** are on their own tab (`_phantasma/jobs-history.jsonl`, from now on).

## Accept / reject

A generated card with pictures or clips has **Accept** and **Reject** under them (`gen/verdict.ts`).

- **Accept** makes its files footage: `<media folder>/generated/`, a hard link of the file in `ideas/` (a copy where
  the disk can't), then a media scan. The card keeps pointing at `ideas/` and notes what became what in
  `takes: [{ src, media }]`; deleting that footage brings the buttons back. Not undoable (it is a file).
- **Reject** tags the card `#rejected` and fades it; undoable, and the button takes it back. Accepting clears it.
- Right-click: **Add to timeline at playhead** (several selected: back to back), **Place on the timeline…** (opens
  the editor with the clip on the pointer), **Accept**, **Reject**. Adding to the timeline accepts first. The two
  timeline entries take the picture clicked on, else the one the card is showing.

## Open / next

- Try APIMart with a real key: model list and schema conversion, uploads, quote parameters, result shapes.
- APIMart model families with their own endpoints (Midjourney actions, remix / extend on a previous task).
- Send a result straight to the blocking timeline's card that asked for it.
