# Generation

[Documentation](README.md) · [Plan](plan.md)

Plan generates text, pictures, video and audio (spoken dialogue) from selected cards. **Generate…** (toolbar or right-click menu) opens a bar above
the canvas. Design notes: [design/generate.md](../design/generate.md).

![Generate bar with Text, Images and Video, model, prompt, two references, parameters and price](screenshots/plan-generate.webp)

## Gateways

| Gateway | Text | Images | Video | Audio | Requirement |
|---|:-:|:-:|:-:|:-:|---|
| Fake (default) | ✓ | ✓ | ✓ | ✓ | `ffmpeg`. Produces labelled test pictures and clips on this machine at no cost |
| OpenAI | ✓ | ✓ | – | – | `OPENAI_API_KEY` |
| Anthropic | ✓ | – | – | – | `ANTHROPIC_API_KEY` |
| APIMart | ✓ | ✓ | ✓ | – | `APIMART_API_KEY`; model list, parameters, prices and balance come from its API |
| ElevenLabs | – | – | – | ✓ | `ELEVENLABS_API_KEY`; spends the account's character quota (see [Dialogue](#dialogue)) |
| ChatGPT (Extension) | – | ✓ | – | – | the Chrome extension in `chrome/`, and a ChatGPT account signed in; uses your ChatGPT plan (see [ChatGPT extension](#chatgpt-extension)) |
| This machine | – | ✓ | – | – | local image tool ([Getting started](getting-started.md#local-ai-tools)) |
| SDXL-Turbo (Local) | – | ✓ | – | – | free, on this machine, text to picture in 1–4 steps. Nothing to set up by hand: the first picture installs its Python packages (needs [uv](https://docs.astral.sh/uv/)) and downloads the fp16 weights (≈ 6.9 GB, resumable) into `.models/`. The download has its own progress bar in the **Log** (bytes, speed, time left), and the picture that asked for it follows it. Weights: `stabilityai/sdxl-turbo`, Stability AI community licence (non-commercial research use) |
| Kandinsky ImageSR 2.0 (Local) | – | ✓ | – | – | free, on this machine. Upscales a reference picture (see [Upscaling](#upscaling)). Set up by the first picture, like SDXL-Turbo: needs [uv](https://docs.astral.sh/uv/), downloads ≈ 8.1 GB. Weights: `kandinskylab/Kandinsky-ImageSR-2.0`, MIT |

The fake gateway runs the APIMart request path (schemas, uploads, polling, downloads, quotes) against a mock transport. The
mock follows APIMart's published documentation and has not been checked against the live service.

A gateway without a key cannot be selected.

## Request form

1. Select **Text**, **Images**, **Video** or **Audio**, then the gateway (**via**) and the model.
2. Enter the prompt. The default prompt is `@card`, the words of the selected cards.
3. Choose how each reference picture is used.
4. Set parameters.
5. **Generate** or **Ctrl/⌘+Enter**.

Details:

- The model list filters while typing. It shows the list price in credits (10 credits = $1) at the current resolution and
  length. It can be sorted by name or price, and models can be starred to keep them at the top.
- The parameters are those of the model. Parameters left unchanged use the service's default. **extra fields** (a JSON
  object) reach parameters the schema does not list.
- APIMart's API does not publish the values the Nano Banana models take. Theirs are entered by hand from APIMart's docs; a
  warning under the parameters says so, and **model reference** beside the model opens the docs page in a new tab.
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

## ChatGPT extension

**ChatGPT (Extension)** makes pictures in your own ChatGPT tab. Requests queue up, across all projects, and are handed over one
at a time.

Set up once: open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose phantasma's `chrome`
folder. If phantasma does not run on port 5170, click the extension's toolbar button and enter its `http://localhost` address.

1. Generate a picture via **ChatGPT (Extension)**. Up to 10 reference pictures are attached; the aspect ratio is asked for in words.
2. In a ChatGPT chat, a small popup shows the request. **Paste** puts the prompt and pictures in the message box, **Later**
   folds the popup away, **Discard** ends the request.
3. Check the message, change it if you like, and press **Send** yourself.
4. When the answer is complete its picture goes to the card, and the next request is offered. An answer with several pictures
   brings them all.

**Auto**, a switch in the popup and under the extension's toolbar button, does steps 2 and 3 for you, in that ChatGPT tab only:
each request is pasted, a bar runs for 5 seconds, and it is sent. **Cancel**, or typing in the message, stops it: that request is
then yours to send or put back, and Auto goes on with the one after it. Between the end of one request and sending the next there is a
random pause of 15 to 30 seconds; **Paste** skips it. Auto waits while the message box has something in it or
ChatGPT is still answering, and leaves the sending to you when the prompt or pictures did not go in properly. If an answer brings no
picture, the queue waits for you. Auto also works while its tab is out of view, where you do not see the bar: stop the generation in
phantasma instead.

If ChatGPT answers with a question, reply in the chat: the next picture is taken. **Use the last picture** takes the newest one in
the chat by hand, and **Give up** ends the request with ChatGPT's words as the reason. Stopping the generation in phantasma takes
it out of the queue; **check again** puts it back. Without Auto, keep the ChatGPT tab in view: Chrome slows down
hidden tabs, so a picture can arrive up to a minute later.

## Dialogue

**Audio** speaks lines through ElevenLabs (Eleven v3 or v4, up to 10 voices in one request).

1. Write a take on a card, one turn a line: `@Daniel: [muttering] Give me a break...`. Words in square brackets direct
   the delivery and are not spoken. Headings and lines of #tags are skipped.
2. For each speaker, add a card titled `@Daniel` with a line `voice_id: …` (the voice's id at ElevenLabs). The rest of
   the card (a description, notes) is not sent.
3. Select the take, then **Generate…** → **Audio**. The result is an MP3 on a card. **To footage** puts it in Media.

`DANIEL:` without the @ works too. A speaker with no voice stops the request. Words with no
`NAME:` use the parameter **voice for unnamed lines**. Above 2,000 characters a dialogue can come out cut short.

Before sending, the cost shows as ElevenLabs credits (one a character, delivery tags included); afterwards it is what
ElevenLabs charged. The credits left show beside it when the API key has the **User: Read** permission. The fake
gateway makes a tone for each turn, so a layout can be tried for free. Agents use `what: "audio"` over MCP.

## Upscaling

1. Select a card with a picture and open **Generate…** → **Images**, via **Kandinsky ImageSR 2.0 (Local)**.
2. Choose the **scale**: 2 or 4 times the size, or 1 to clean the picture up at its own size.
3. Choose the **creativity**, 0 to 8. Low levels stay close to the picture (better for text and faces); high ones invent
   more detail.
4. **Generate**. The result is a new card; the original is not changed.

One picture per request: with several, the first is upscaled and the others are marked *not sent* (choose another one
with the menu under its thumbnail). The words of the prompt are not used, and there is no seed: the same picture and
settings give the same result. The line under the form shows the size before and after, and the number of tiles. A result larger than **Settings →
Machine → Performance → Largest picture side** is refused. Transparent pictures stay transparent.

The picture is worked on in tiles of 1024 × 1024 result pixels, and the card shows which tile it is on. The time grows with
the size of the result: on an M2 Pro about 23 s a tile, so 1024 × 576 takes about 2½ minutes at ×2 (6 tiles) and 6 minutes at ×4
(15 tiles).

## Prompt syntax

- `@card`: the selected cards, including cards that a group contains.
- `@name`: the nearest card titled `@name` (see [Plan](plan.md#cards)).
- `[[Title]]`: a card of the same board.
- Images, video clips, and audio on the referenced cards become references, and so does the file of a footage card. Each is assigned a use offered by the model
  (reference, first frame, last frame, mask, video input, or audio input) or marked not sent. Attachments pasted into the
  prompt are references as well.
- **Reindex references** (on by default) replaces `@name` with the tag of its picture in the request (`@Image1`,
  `@Video1`, `@Audio1`; some models use `<<<image_1>>>`) and appends `@Image1: <text of the card>` below the prompt.
  Pictures used as frames are called "the first frame" and "the last frame". When the option is off, names and tags are
  sent as written.
- References that match nothing (unknown or ambiguous `@name`, `@Image3` beyond the available files, a `[[Title]]` without a
  card) are shown in red on the cards, in the bar and in the preview. The text is sent as written.
- A request that uses a card you rejected says so in red: in the bar, in the preview, and on an agent's proposal and its review. That
  covers cards named or selected, cards those bring in, files a rejected card made, and rejected voices. The request can still be sent.

## Results

- A waiting card appears immediately in free space next to the source cards. Inside a frame it stays within the visible
  area when there is room, otherwise the frame scrolls to it.
- Jobs run in the editor's server and are recorded in `_phantasma/gen-jobs.json`. Closing the editor does not cancel them.
  After a restart, tasks that a gateway had accepted are awaited again.
- A failed card shows the reason. **retry** sends the request again, **check again** queries an existing task. Requests that
  may be charged are never retried automatically. **Stop** stops waiting; a request that was already sent can still be
  charged.
- Results are stored in `ideas/`. **Media name** in the Generate bar (optional) says what the file is called; a name that is
  already taken gets a few random characters. Agents are asked to name every request.
- The sparkle icon in a result's corner goes to the card it was generated from (its prompt card). If that card is gone, it
  shows the generation's details.

![Generated picture card with Approve, Reject and To footage](screenshots/plan-gen-card.webp)

- **Approve** marks the card as liked (a thin green outline). **Reject** fades it. Both are only marks: nothing becomes
  footage, and both can be undone. Once judged, the buttons go and an icon in the corner shows the verdict; click it to take
  the verdict back.
- **Ctrl/⌘+A** approves and **Ctrl/⌘+J** rejects the selected cards, frames and groups, not only generated results. Pressing it again
  takes the mark off; with several selected, only once all of them have it. A selected frame or group gets the mark itself, and a
  rejected one fades with everything in it. With nothing selected, Ctrl/⌘+A selects all.
- The shots of a grid can be judged **one by one**, each with a note, and cards cut from a picture take over its verdict: see
  [Shot by shot](plan.md#cards).
- **Verdict** in the side panel filters the board: approved, rejected, not judged (generated cards still waiting for one).
- **To footage** is a separate step: a small popup asks for the folder and the name, then the file is added to
  [Media](media.md). The card keeps its own file. It cannot be undone.
- Once added, the card says **in footage**: click it to go to the item in Media. Right-click → **Move to Media folder…** moves it
  to another folder, or renames it, with the same popup. Clips and cards that use it follow. It cannot be undone.
- The popup starts at the board's **media folder**: right-click a board (or its background) → **Media folder**, or tick
  **always, for "…"** in the popup. A board called "scene 2" can then always put its footage in `media/scene 2/`. Pages use
  their board's folder unless they have their own. Without one, footage goes to `media/generated/`.
- Right-click → **Status** has **Approved** and **Rejected** for anything selected; results also have **Approve** and **Reject** in
  the menu itself, and **Add to footage**. In the side panel,
  right-click a board or frame → **Approve N results** / **Reject N results** judges everything there nobody has judged.
- Right-click → **Add to timeline at playhead** (several cards: back to back) and **Place on the timeline…**. Both add
  to the footage first, in the board's media folder.
- Agents over MCP ask before they use a generated card that is not approved as a reference or add it to the footage.
  A card cut from a
  generated picture counts as generated too. They cannot approve for you.

## Jobs and history

![Jobs panel](screenshots/plan-jobs.webp)

- The **Jobs** panel in the top bar lists generations separately from other jobs. A generation stays listed until it is
  dismissed (✕, **Dismiss all**), its result is opened, its questions are answered or it is retried. Clicking an entry
  selects its card.
- **History** (in the panel, or the clock button in the Generate bar) lists every generation with type, model, size,
  credits, cost and time. Filters: type, model, outcome. Costs of the fake gateway are not counted in the total.

![Generation history](screenshots/plan-history.webp)
