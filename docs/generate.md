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
- **Director brief**: a short description of look and tone, sent with text generation and saved with the project.
- Text generation writes either one reply or several idea cards of the kinds that are ticked.
- **Preview** shows the expanded message, the prompt as written, each reference with the request field it fills, the
  parameters (sent or left at default) and the request body.

![Request preview](screenshots/plan-generate-preview.webp)

## Prompt syntax

- `@card`: the selected cards, including cards that a group contains.
- `@name`: the nearest card titled `@name` (see [Plan](plan.md#cards)).
- `[[Title]]`: a card of the same board.
- Pictures and clips on the referenced cards become references. Each is assigned a use offered by the model (reference,
  first frame, last frame, mask, video input) or marked not sent. Pictures pasted into the prompt are references as well.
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

![Generated picture card with Accept and Reject](screenshots/plan-gen-card.webp)

- **Accept** copies the files into `footage/generated/` and adds them to [Media](media.md). The card keeps pointing at
  `ideas/`. Accept cannot be undone.
- **Reject** fades the card and tags it `#rejected`. It can be undone.
- Right-click → **Add to timeline at playhead** (several cards: back to back) and **Place on the timeline…**. Both accept
  first.

## Jobs and history

![Jobs panel](screenshots/plan-jobs.webp)

- The **Jobs** panel in the top bar lists generations separately from other jobs. A generation stays listed until it is
  dismissed (✕, **Dismiss all**), its result is opened, its questions are answered or it is retried. Clicking an entry
  selects its card.
- **History** (in the panel, or the clock button in the Generate bar) lists every generation with type, model, size,
  credits, cost and time. Filters: type, model, outcome. Costs of the fake gateway are not counted in the total.

![Generation history](screenshots/plan-history.webp)
