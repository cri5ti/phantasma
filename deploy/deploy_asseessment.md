# Deploying phantasma as a web app: assessment

Date: 2026-12-03. Based on the working tree of branch `lyrics-stage` (including uncommitted changes).
This is an assessment only: nothing was ported, deployed or benchmarked.

## Summary

- Going web is mostly about **replacing the backend**. The editor is already React in a browser.
- **A local folder can stay the store**, and the project format doesn't need to change. What differs between options
  is who gets to read and write the folder.
- The parts that need real compute or special hosting are the **final render**, the **local models**, **ffmpeg** media
  processing, **Python audio analysis** and the **AI / stock API keys**.
- Suggested first step: move the API out of the Vite plugin into a standalone Node server with separate **storage** and
  **worker** interfaces.

## How it runs today

- The "server" is middleware inside the Vite **dev** server ([vite.config.ts](../vite.config.ts) plus
  [server/](../server/), roughly 3,500 lines).
- One process serves one project folder (also used as Vite's public directory). The
  [project manager](../scripts/manage.mjs) starts one editor per project.
- It reads and writes the folder directly and spawns Node (render, media scan), ffmpeg / ffprobe and Python workers.
- Python lives in several virtual environments (`.venv-face`, `.venv-flow`, `.venv-mflux`, `.venv-seg`, `.venv-ufm`),
  about 5.6 GB together on this machine.

## Using a local folder

| Option | How the folder is accessed | What you keep | Rough effort |
|---|---|---|---|
| **A. Your Mac as the server** (reach it over LAN or Tailscale) | The server reads it, as today | Everything | Days: production server and login |
| **B. Pure static web app** | The browser opens it with the File System Access API | Editing, playback, DAW, Plan. No Python or ffmpeg unless ported | Weeks, more for in-browser rendering |
| **C. Hosted UI + local helper app** | A small service on your machine reads it | Everything, but users install the helper and models | 1–3 weeks, plus installer work |
| **D. Full cloud** | No local folder: uploads and cloud storage (or a server-side disk) | Everything, if you host the compute | Months |

Effort figures are guesses, not a scoped plan.

- **Just for yourself:** A.
- **For other people, with files staying on their machines:** C. B can come first as a lighter, editor-only tier.

Notes on B:

- Folder access (`showDirectoryPicker`) works in Chrome and Edge, not Firefox or iOS Safari. Desktop Safari and how
  permissions persist between sessions still need checking.
- Media loading has to be re-routed to the folder, probably through a service worker.
- The server logic has to move into the browser.

Notes on C:

- An HTTPS page calling a service on `localhost` has to deal with CORS and the browser's local network permission
  rules. Not investigated.

## What needs special hosting

### Local models

Roughly 10 GB of weights in total.

| Feature | Model | Size | Licence | Hosting note | Used by |
|---|---|---|---|---|---|
| Image generation (Plan) | DreamLite Mobile via MFLUX | 4.7 GB | CC BY-NC 4.0 | **Apple Silicon only** as built | [imgworker.py](../analyze/imgworker.py) |
| Two-picture flow (morph) | UFM | ~1.4 GB | CC BY-NC-SA 4.0 | GPU | [pairflow.py](../analyze/pairflow.py) |
| Cutouts | SAM 2.1 hiera-large | 0.9 GB | Apache-2.0 | GPU | [segworker.py](../analyze/segworker.py) |
| Soft edges | ViTMatte base | 0.4 GB | Apache-2.0 | GPU | [segworker.py](../analyze/segworker.py) |
| Inpainting | LaMa | 0.2 GB | Apache-2.0 | GPU | [segworker.py](../analyze/segworker.py) |
| Depth | Depth Anything V2 Base | 0.4 GB | CC-BY-NC-4.0 | GPU; could try in-browser | [maps.py](../analyze/maps.py) |
| Face parsing | SegFormer (`jonathandinu/face-parsing`) | 0.34 GB | Research-use data (CelebAMask-HQ) | GPU; could try in-browser | [maps.py](../analyze/maps.py) |
| Face landmarks | MediaPipe face landmarker | 4 MB | Apache-2.0 * | Has a browser version | [faces.py](../analyze/faces.py) |
| Slow motion, morph flow | RAFT (torchvision) | ~21 MB | Permissive * | GPU; slow on CPU | [flow.py](../analyze/flow.py), [morph.py](../analyze/morph.py) |
| Vocal isolation | Demucs `htdemucs` | 80 MB | Check the weights' terms | CPU, takes minutes | [lyrics.ts](../server/lyrics.ts) |
| Word alignment | torchaudio MMS_FA | 1.2 GB | CC BY-NC 4.0 * | CPU | [align.py](../analyze/align.py) |

\* Licence from general knowledge, not recorded in this repo. Verify before relying on it.

The vision scripts already fall back to CUDA, so most could move to a Linux GPU (untested). DreamLite would need a
different runtime or a hosted API. For a hosted version, the jobs are bursty, which suits on-demand GPUs better than an
always-on one.

### Other compute

| Piece | Today | Web choices |
|---|---|---|
| **Final render** | Remotion, up to 8 parallel headless Chrome processes, joined with ffmpeg ([render.mjs](../scripts/render.mjs)) | Keep it local, use a render VM or Remotion Lambda, or render in the browser |
| **Preview cache** | Same pipeline, in the background ([previewCache.ts](../server/previewCache.ts)) | Drop it, or redo it client-side |
| **Proxies, thumbnails** | ffmpeg and ffprobe ([media.mjs](../scripts/media.mjs)) | WebCodecs or ffmpeg.wasm |
| **Slow-motion copies** | RAFT through Python | GPU worker |
| **Song analysis** | Python librosa ([analyze.py](../analyze/analyze.py)) | CPU server, or port to JS (the DAW mix is already analysed in the browser) |

In-browser rendering isn't a drop-in swap. [MV.tsx](../src/comp/MV.tsx) uses `OffthreadVideo`, which Remotion's web
renderer doesn't support (it wants `<Video>` from `@remotion/media`). Keying ([useKeyer.ts](../src/comp/useKeyer.ts))
depends on it too. The web renderer also supports only a subset of HTML, so output fidelity would need testing.

### External services

| Service | Used for | If hosted |
|---|---|---|
| Anthropic / OpenAI | Chat, analysis, planning | Your server holds the keys, or users bring their own |
| OpenAI `whisper-1` | Transcription | Same |
| Pexels / Pixabay | Stock search and download | Shared rate limits; check their terms |
| Google Fonts | Lyric and text fonts | Fine as is |

## Blockers if anyone else can reach it

1. **No login.** The API writes and deletes files and spends your AI credits.
2. **Single user, single project.** Jobs and renders live in server memory, and two open tabs can overwrite each
   other's saves.
3. **Dev server only.** The API doesn't exist in a production build.
4. **Non-commercial models.** Fine for personal use; a public or paid service would need replacements.
5. **Remotion licence.** Free for individuals and companies of up to 3 employees; beyond that a company licence is
   needed. How it treats a hosted app that renders for other users is unconfirmed.
6. **Loose Python setup.** Several virtual environments with manual setup, and [lyrics.ts](../server/lyrics.ts) calls
   whatever `python` is on the PATH.

## Suggested first step

Move the API out of the Vite plugin into a standalone Node server with two clear interfaces:

- **Storage:** everything that touches the project folder.
- **Workers:** render, ffmpeg, models.

A, C and D all build on this, so the choice between them can wait.

## To check before deciding

- Who is it for: only you, a few trusted people, or the public? This decides most of the above.
- Remotion licence terms for a hosted app.
- Licences marked * in the model table, and the Demucs weights.
- Pexels / Pixabay terms for a multi-user service.
- Desktop Safari support for folder access, and permission persistence.
- A test render with Remotion's web renderer, if B is of interest.
- A test of the GPU scripts on Linux, if C or D with hosted models is of interest.

## Sources

- [Remotion pricing](https://www.remotion.dev/docs/license/pricing)
- [Remotion client-side rendering limitations](https://www.remotion.dev/docs/client-side-rendering/limitations)
- [showDirectoryPicker browser support](https://caniuse.com/mdn-api_window_showdirectorypicker)
