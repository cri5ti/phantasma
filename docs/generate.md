# Generation

[Documentation](README.md) · [Plan](plan.md)

Plan generates text, pictures and video from selected cards. **Generate…** (toolbar or right-click menu) opens a bar above
the canvas. Design notes: [design/generate.md](../design/generate.md).

![Generate bar with Text, Images and Video, model, prompt, two references, parameters and price](screenshots/plan-generate.webp)

## Gateways

| Gateway | Text | Images | Video | Requirement |
|---|:-:|:-:|:-:|---|
| Fake (default) | ✓ | ✓ | ✓ | `ffmpeg`. Produces labelled test pictures and clips on this machine at no cost |
| OpenAI | ✓ | ✓ | – | `OPENAI_API_KEY` |
| Anthropic | ✓ | – | – | `ANTHROPIC_API_KEY` |
| APIMart | ✓ | ✓ | ✓ | `APIMART_API_KEY`; model list, parameters, prices and balance come from its API |
| This machine | – | ✓ | – | local image tool ([Getting started](getting-started.md#local-ai-tools)) |
| SDXL-Turbo (Local) | – | ✓ | – | free, on this machine, text to picture in 1–4 steps. Nothing to set up by hand: the first picture installs its Python packages (needs [uv](https://docs.astral.sh/uv/)) and downloads the fp16 weights (≈ 6.9 GB, resumable) into `.models/`. The download has its own progress bar in the **Log** (bytes, speed, time left), and the picture that asked for it follows it. Weights: `stabilityai/sdxl-turbo`, Stability AI community licence (non-commercial research use) |

The fake gateway runs the APIMart request path (schemas, uploads, polling, downloads, quotes) against a mock transport. The
mock follows APIMart's published documentation and has not been checked against the live service.

A gateway without a key cannot be selected.

## Request form

1. Select **Text**, **Images** or **Video**, then the gateway (**via**) and the model.
2. Enter the prompt. The default prompt is `@card`, the words of the selected cards.
3. Choose how each reference picture is used.
4. Set parameters.
5. **Generate** or **Ctrl/⌘+Enter**.

Details:

- The model list filters while typing. It shows the list price in credits (10 credits = $1) at the current resolution and
  length. It can be sorted by name or price, and models can be starred to keep them at the top.
- The parameters are those of the model. Parameters left unchanged use the service's default. **extra fields** (a JSON
  object) reach parameters the schema does not list.
- The price under the form is the quote from the gateway where one exists. OpenAI and Anthropic publish no quote; the bar
  shows "billed by tokens" and, for OpenAI image models, the cost is computed after the request from the reported usage.
- Text generation writes either one reply or several idea cards of the kinds that are ticked.
- **Preview** shows the expanded message, the prompt as written, each reference with the request field it fills, the
  parameters (sent or left at default) and the request body.

![Request preview](screenshots/plan-generate-preview.webp)

**Proposals.** An outside agent ([Plan](plan.md#outside-agents-mcp)) can propose pictures and / or videos, one at a time
(`plan_prepare_generation`) or several at once (`plan_prepare_generation_batch`). Each becomes a **proposal card** on the
board, right after the cards it is made from, and they open in one review with a tab for each request, each showing the
same preview as above, with its own cost, **Generate this** and a bin. **Generate all** sends every tab that can be sent
(a tab with an error cannot). Nothing is sent until you press one of them, there or on a card. **Later** closes the review
and keeps the cards, to send or discard from the card (also after a reload); **Discard** takes the unsent ones off the
board. The agent that proposed them waits and is told how each ended: done, failed, or cancelled (discarded).

## Prompt syntax

- `@card`: the selected cards, including cards that a group contains.
- `@name`: the nearest card titled `@name` (see [Plan](plan.md#cards)).
- `[[Title]]`: a card of the same board.
- Images, video clips, and audio on the referenced cards become references. Each is assigned a use offered by the model
  (reference, first frame, last frame, mask, video input, or audio input) or marked not sent. Attachments pasted into the
  prompt are references as well.
- **Reindex references** (on by default) replaces `@name` with the tag of its picture in the request (`@Image1`,
  `@Video1`, `@Audio1`; some models use `<<<image_1>>>`) and appends `@Image1: <text of the card>` below the prompt.
  Pictures used as frames are called "the first frame" and "the last frame". When the option is off, names and tags are
  sent as written.
- References that match nothing (unknown or ambiguous `@name`, `@Image3` beyond the available files, a `[[Title]]` without a
  card) are shown in red on the cards, in the bar and in the preview. The text is sent as written.

## Results

- A waiting card appears immediately in free space next to the source cards. Inside a frame it stays within the visible
  area when there is room, otherwise the frame scrolls to it.
- Jobs run in the editor's server and are recorded in `_phantasma/gen-jobs.json`. Closing the editor does not cancel them.
  After a restart, tasks that a gateway had accepted are awaited again.
- A failed card shows the reason. **retry** sends the request again, **check again** queries an existing task. Requests that
  may be charged are never retried automatically. **Stop** stops waiting; a request that was already sent can still be
  charged.
- Results are stored in `ideas/`.

![Generated picture card with Approve, Reject and To footage](screenshots/plan-gen-card.webp)

- **Approve** marks the card as liked (tag `#approved`, a thin green outline). **Reject** fades it and tags it
  `#rejected`. Both are only marks: nothing becomes footage, both can be undone, and clicking the active one clears it.
- **To footage** is a separate step: it copies the files into `footage/generated/` and adds them to [Media](media.md).
  The card keeps pointing at `ideas/`. It cannot be undone.
- Right-click → **Approve**, **Reject** and **Add to footage** work on every selected result at once. In the side panel,
  right-click a board or frame → **Approve N results** / **Reject N results** judges everything there nobody has judged.
- Right-click → **Add to timeline at playhead** (several cards: back to back) and **Place on the timeline…**. Both add
  to the footage first.
- Agents over MCP ask before they use a generated card that is not approved as a reference or add it to the footage.
  They cannot approve for you.

## Jobs and history

![Jobs panel](screenshots/plan-jobs.webp)

- The **Jobs** panel in the top bar lists generations separately from other jobs. A generation stays listed until it is
  dismissed (✕, **Dismiss all**), its result is opened, its questions are answered or it is retried. Clicking an entry
  selects its card.
- **History** (in the panel, or the clock button in the Generate bar) lists every generation with type, model, size,
  credits, cost and time. Filters: type, model, outcome. Costs of the fake gateway are not counted in the total.

![Generation history](screenshots/plan-history.webp)
