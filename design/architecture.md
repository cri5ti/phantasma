# phantasma — system architecture

A music-video generator. A **project** is a folder with a song and footage; one editor app edits it, one Remotion
composition renders it. Everything the app knows about a project is plain JSON on disk.

This document is the map: what the parts are, how they talk, and the rules to follow when changing them.
Feature specs live next to it (`lyrics.md`); user-facing usage is in [`docs/`](../docs/README.md) (the root `README.md` is the overview).

## 1. The stages

The editor has a top-bar **mode** (`Mode` in `src/editor/store.ts`). Each stage is a screen over the same project.

| Mode | Purpose | Main code |
|---|---|---|
| `lyrics` | Write and measure lyrics before (or after) the song exists; block out structure; AI chat | `src/editor/lyrics/*`, `src/core/{sheet,lyricMetrics,phonetics}.ts`, `server/sheetApi.ts` |
| `daw` | The song as stems: tracks cut into blocks at silences, tempo grid, block editing, mixer, per-track effects (Web Audio) | `src/editor/daw/*`, `src/core/daw.ts`, `/api/daw/files` (`server/projectApi.ts`) |
| `plan` | Idea boards (multiple), image paste into `ideas/`, inline `#tags`, references → shot prompts, blocking timeline | `src/editor/plan/*`, `src/core/plan.ts`, `server/planApi.ts`, `design/plan.md` |
| `story` | Storyboard: brief, AI shot list, stock footage search, idea board (the Plan stage's default board) | `src/editor/{StoryPanel,Board,StoryOverlay,storyActions}.ts*`, `src/core/storyboard.ts`, `server/{ai,storyApi,stock}.ts` |
| `edit` | Track timeline + Media panel: clips (footage, generators, compositions), masks, keyframes, audio modulation | `src/editor/{App,Timeline,MediaPanel,Inspector,tracks,dopesheet}.ts*`, `src/core/{timeline,params,tempo}.ts`, `src/comp/*`, `src/gen/*` |
| `find` / `render` | Footage browser, render queue | `FindScreen.tsx`, `RenderScreen.tsx`, `scripts/render.mjs` |

Data flows one way along the stages: **lyrics sheet → storyboard brief → layers → render**. The sheet writes
`storyboard.brief.lyrics` (derived text), so the storyboard planner needs no knowledge of the sheet.

## 2. Process layout

```
npm start -- [projectsRoot]           scripts/start.mjs
  └─ Vite dev server (vite.config.ts) on :5170 — one process for every project under the root
       ├─ serves the React editor app (src/editor) at /
       └─ "phantasma" middleware (server/app.ts)
            ├─ /                      project manager page (server/manager.html)
            ├─ /api/projects…         list · new · rename · tags            (server/projects.ts)
            ├─ /p/<name>/             the editor page; on open: analyse audio + build proxies, if missing (as jobs)
            ├─ /p/<name>/<file>       the project's files (footage, _phantasma/…), ranges, no dotfiles
            └─ /p/<name>/api/*        one server/projectApi.ts per opened project, run in its scope (server/context.ts)
                 ├─ project file read/write, backups, shaders, rigs, DAW files, media, render   (projectApi.ts)
                 ├─ server/jobs.ts      /api/jobs  one registry for the process (shared GPU lane), filtered per project
                 └─ server/storyApi.ts  →  /api/story  /api/stock  /api/ai  /api/media
                 ├─ server/planApi.ts    /api/plan/*    image upload into <project>/ideas/
                 ├─ server/lyrics.ts     /api/lyrics/*  transcribe · separate · refine (jobs)
                 └─ server/sheetApi.ts   /api/sheet/*   versions (parent-linked graph) · idea-board card generation · chat tool loop · meaning analysis · cmudict

npm run render -- <projectDir>        scripts/render.mjs  → Remotion (src/remotion/Root.tsx → src/comp/MV.tsx)
npm run analyze / media               scripts/analyze.mjs, scripts/media.mjs (+ analyze/*.py)
```

The editor page lives at `/p/<name>/` and builds every project URL **relative** to it (`api/project`,
`footage/a.mp4`, `_phantasma/analysis.json` — no leading slash), so the same app serves whichever project the page
belongs to; only the manager's endpoints (`/api/projects…`) are absolute. Switching projects loads the other project's
page. Environment keys come from `phantasma/.env` (a project folder's `.env` only fills what is still unset, process-wide).

There is **no separate backend process**: the API is Vite middleware, so editing `server/*.ts` needs phantasma
restarted; editing `src/**` hot-reloads. Python is used only for audio analysis, forced alignment, optical-flow and
morph segmentation tools (`analyze/`; the morph segmentation worker `analyze/segworker.py` is a long-running child of the editor). Node
22, ffmpeg on PATH.

## 3. Project folder (the source of truth)

```
<project>/
  song.wav | *.mp3 …           the produced song (optional — lyrics-first projects have none)
  stems/                       one audio file per instrument (DAW stage tracks; read-only, blocks only reference them)
  footage/                     media (default media folder; more in project.mediaFolders). Stock downloads land in
                               footage/stock/ (or an existing stock/) with credits.json
  ideas/                       raw images pasted/dropped on Plan boards (user content, commit-worthy)
  morph/<mesh>.json            morph meshes + morph/<mesh>/<layer>/ their layer files: own pixels, painted masks,
                               refined cuts (user content; design/morph.md)
  shaders/{generators,effects,transitions}/   per-project GLSL (the library: mvgen/shaders, same layout)
  mv.project.json             the Project (see §4). Written by the editor, atomic rename, rolling backups
  lyrics/versions/<id>.json    saved sheet versions (user content: commit-worthy, NOT regenerable)
  lyrics/chat.json             lyrics chat thread
  _phantasma/                      generated / regenerable: analysis.json, proxies, thumbs, backups/, ai-log/,
                               lyrics/ (transcript, vocals stem), lyrics-analysis.json (AI meaning cache)
  out/                         renders
  .env                         API keys (never commit; never print)
```

Rule: **user content lives outside `_phantasma/`; anything inside `_phantasma/` must be safe to delete.**

## 4. The Project document

`Project` (`src/core/types.ts`) is serialisable JSON; times are **seconds** except the lyrics sheet (beats).
Main parts: `tempo` (sections with bpm + downbeat anchor), `tracks` (bottom → top) + `layers` (the clips, each on a
track via `layer.track`; `video | image | gen | comp`), `comps` (compositions used as media: their own tracks + clips
on a local timeline), `mediaFolders`,
`params` (constants or `{ $k: keyframes, $mod: modulation }`), masks, `storyboard`, `lyrics` (word-timed lines, after
transcription), `sheet` (the lyric sheet, in beats), `markers`, `cues`.

State handling (`src/editor/store.ts`): one external store; the project is an **immer** document, every change goes
through `store.edit(fn, mergeKey?)` which gives undo/redo (`mergeKey` coalesces drags) and marks it dirty; a debounced
save PUTs the whole file. UI-only state is in the same store or in small modules (`viewState.ts`, `lyrics/state.ts`).
Pure logic that both the editor and renderer need lives in `src/core` and has **no React/DOM/Node imports**.

## 5. Rendering model

- `src/comp/MV.tsx` renders a `Project` at a given frame: the clips of a composition in stacking order
  (`core/timeline.ts`: tracks bottom → top, later start on top within a track) → generators (`src/gen/registry.ts`)
  drawn to canvas or WebGL, footage in Remotion Sequences, composited with blend modes, masks, clip-to-below, filters.
- Compositions nest: a `comp` clip renders the comp's stack on its local clock (t − start + in-point). Audio, tempo
  and lyrics are handed down as *shifted views* (`AudioData.shifted`, `Tempo.shifted`, `shiftLyrics`) so everything
  inside reads local time but reacts to the song where it plays. Nested footage is placed with a frame base
  (`Env.f0`), not nested Sequences. Old projects (no tracks) are normalised on the fly (`normalizeProject`, an
  order-safe packing), in the renderer and on editor load.
- Parameters are evaluated per frame by `src/core/params.ts` from keyframes + modulation sources (audio scalars,
  tempo phase, LFO …). Audio features come from `AudioData` (`src/core/audio.ts`): per-frame scalars `rms bass mid high
  onset centroid` and a spectrum, from `_phantasma/analysis.json` + binary.
- **Determinism is a hard rule.** A frame must depend only on (project, frame number). Particles are closed-form per
  particle; feedback trails warm up from stored state or replay a window. Anything stateful must be scrub- and
  parallel-render-safe. `scripts/render.mjs` renders contiguous chunks in parallel processes for that reason.
- Adding a generator: write a `GenDef` (params + draw) and append it to `src/gen/registry.ts`; the editor UI is
  generated from its param definitions.

## 6. AI layer

- `server/ai.ts` — provider-neutral JSON completion (`jsonCompletion`) for Claude (default) and OpenAI, schema-validated.
  Env: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `MV_CLAUDE_MODEL`, `OPENAI_MODELS` (comma separated, first = default; old `MV_OPENAI_MODEL` still read). Keys come from `.env` (repo, then
  project folder) via `server/env.ts`.
- `server/aiLog.ts` — **every** AI request or job is an `AiRun` (prompts, events, streamed output, usage). Finished runs
  go to `_phantasma/ai-log/`. New AI features must log through it.
- Interactive chat (lyrics) runs a tool loop on the server: read tools resolve against a sheet snapshot posted by the
  client; **write tools never mutate — they return proposals** that the user accepts in the UI (§ lyrics.md).
- Provider differences are hidden in the server layer; the client only picks `'claude' | 'openai'`.
- **Plan → Generate** ([generate.md](generate.md)) is its own path: `server/generateApi.ts` runs jobs through the
  gateways in `server/gateways/` (OpenAI, Anthropic, APIMart, the local image model, a fake that mocks APIMart). It never
  falls back from one provider to another and never retries a request that may be paid for.

## 7. Conventions for coding agents

1. **Read before writing.** Check the stage spec in `design/` and the file headers (each file starts with a comment
   saying what it is). Match the existing patterns.
2. **Layering:** `src/core` (pure, shared) ← `src/editor` (React) and `server/` (Node, may import core). The renderer
   (`src/comp`, `src/gen`) must not import editor code. `server/` must not import React.
3. **All project edits go through `store.edit`** (lyrics: `editSheet`) — each one is an action in the history (design/history.md); give it `{ label }` when the automatic one would be vague. Never mutate store state in place; sheets are
   immutable immer drafts, and analysis is memoised per object identity (`WeakMap`) — in-place mutation returns stale
   results.
4. **CSS is global.** `src/editor/styles.css` defines generic class names (`.mid`, `.head`, `.warn`, `.row > label`,
   `.splitter` …). Lyrics code is scoped under `.lyricsscreen` and prefixes its classes (`lx-`, `vt-`); never reuse a
   bare generic name — it silently inherits layout from the old stylesheet.
5. **Units:** lyrics sheet = beats; project/renderer = seconds. Convert only through `SheetClock` (`clockOf(sheet)`)
   or the project `Tempo`.
6. **Persisted UI sizes / preferences** use `usePersistedSize` or the `PERSIST` list in `lyrics/state.ts`
   (localStorage, always try/catch, UI must work without it).
7. **Server changes** need an editor restart; keep endpoints under the existing prefixes and return JSON via `send`.
8. **Secrets:** never read, print or commit `.env`. Don't send user data (including the user's email) to external
   services other than the configured AI/stock providers.
9. **Downloads and network fetches** (CMUdict, stock footage) happen only via the existing scripts/endpoints and
   only when the user has asked for them.
10. **Tooltips:** write `title="short text (Key) — longer explanation"` (the key part is optional; prose in parentheses stays text), or spread `tip(text, detail, keys)` for anything richer. The app-wide host renders them; don't build per-component tooltip popovers.
11. **Verify:** `npm run typecheck` must pass. Pure `src/core` logic can be exercised with `tsx` scripts; UI changes
    should be checked in the browser (`npm start`, then the project) — typecheck does not prove layout.
12. **Don't commit** unless asked; the working branch is `master`.

## 8. Where to start for common tasks

| Task | Start at |
|---|---|
| New generator / visualizer | `src/gen/registry.ts`, `src/gen/types.ts`, an existing entry in `visualizers.ts` |
| New layer parameter or modulation source | `src/core/params.ts`, `src/core/types.ts` (`ModSource`) |
| New storyboard AI feature | `server/ai.ts`, `server/storyApi.ts`, `src/editor/storyActions.ts` |
| New lyrics metric / finding rule | `src/core/lyricMetrics.ts` (`RULES`), `design/lyrics.md` §6 |
| New lyrics chat tool | `server/sheetApi.ts` (tool table + `SYSTEM` prompt), `src/editor/lyrics/Chat.tsx` |
| New timeline lane in the lyrics stage | `src/editor/lyrics/VTimeline.tsx` (`LANES`), `state.ts` (`Lane`) |
| Project schema change | `src/core/types.ts`; keep old projects loading (default/migrate on read) |
| Timeline model (tracks, stacking, comps) | `src/core/timeline.ts` (pure), `src/editor/tracks.ts` (editing actions), `Timeline.tsx` |
| Optical flow (smooth slow motion) | `analyze/flow.py` (RAFT, bakes `_phantasma/flow/<id>-x<N>.mp4`), `server/flowApi.ts` (jobs), `src/editor/flowActions.ts`, layer param `flow` (`comp/common.ts`), file swap in `MediaLayer` |
| Preview cache (green bar) | `server/previewCache.ts` (background `renderFrames` → `_phantasma/pcache/f<frame>-<hash>.jpg`), `src/editor/previewCache.ts` (per-frame content hash, fill / prefetch, `MV skip`) |
| Clip effects | `src/comp/effects/` (registry + pipeline; add a built-in there), `src/core/effects.ts` (data, tolerant reads), `useEffects.ts` (footage canvas), `src/editor/{EffectsPanel,EffectChoices,effectActions}`; keyframe paths `e.<effectId>.<key>` (`dopesheet.ts`) |
| Colour effects | `GRADE_PARAMS` / `gradeSpec` / `GRADE_PRESETS` in `src/comp/common.ts` (math), `ColorDef` in `MV.tsx` (SVG filter), `comp/effects/grade.ts` (the same on the GPU) |
| Shader files (library + project) | `shaders/`, `src/gen/userShaders.ts` (header format, load + hot reload; library ids `shader:@/…`), templates `src/gen/*-template.frag`, `/api/shaders` (`server/projectApi.ts`) + `/_lib/shaders/` (`server/app.ts`); a render gets the library as the `shaderLib` prop (`server/shaderLib.ts`, `scripts/lib.mjs`) |
| Transitions | `src/core/transitions.ts` (model, windows), `src/comp/transDefs.ts` (names / params), `MV.tsx` `Stack` + `ShaderTransition`, `src/comp/tap.ts` (clips hand their picture to the shader) |
| Add dropdowns | `src/editor/PickMenu.tsx` (+ effect, + Generator, transition picker) |
| DAW mix → video (bounce, analysis, hookup) | `src/editor/daw/mixdown.ts` (watch → chunked offline render → `PUT /api/daw/out` → JS analysis), `src/core/mixAnalysis.ts` (port of `analyze.py`'s features), `songFile` / `analysisDir` / `feedsVideo` in `src/core/daw.ts` (used by `MV.tsx`; mirrored in `scripts/render.mjs`) |
| History (actions, snapshots, scopes) | `design/history.md` — `src/core/history.ts`, `src/editor/history/*`, `store.edit` (the action log), `server/historyApi.ts` |
| Tooltips | `src/editor/Tooltip.tsx`: `TooltipHost` upgrades every `title` (convention: `short text (Key) — detail`); `tip(text, detail, keys)` for explicit ones |
| DAW stage (stems, blocks, mixer, fx) | `src/core/daw.ts` (pure: silence → blocks, tempo estimate, split/carve, grid + snap, fx defaults), `src/editor/daw/engine.ts` (decode, peaks, strips, scheduling), `effects.ts` (Web Audio graphs, any `BaseAudioContext`), `state.ts` (UI state + session edits), `Arrange.tsx` (canvas + hit-testing), `Fx.tsx` |
| Morph transitions (layers, mattes, occlusion) | `design/morph.md` — `src/gen/morph.ts` (model + WebGL render), `morphMask.ts` (masks → baked layer textures), `morphOps.ts` (editor ops), `src/editor/MorphEditor.tsx`, `server/morphApi.ts`, `analyze/{pairflow,segworker,maps,faces}.py` |
| Media panel / media folders | `src/editor/MediaPanel.tsx`, `scripts/lib.mjs` (`mediaFolders`, mirrored in `server/mediaFolders.ts`) |
| Timeline import (FCPXML from DaVinci Resolve / Final Cut) | `src/core/fcpxml.ts` (parser, pure) → `fcpxmlComp.ts` (compositions), `server/timelineApi.ts` (find, read, locate files), `src/editor/timelineImport.ts` |
| Timeline export (FCPXML for DaVinci Resolve / Final Cut) | `src/core/fcpxmlExport.ts` (pure: project → XML, inverse of `fcpxmlComp.ts`), `server/timelineApi.ts` (`/api/timelines/write` → `timelines/`), `src/editor/timelineExport.ts`; entry points in `MediaPanel.tsx` (comp menu) and `RenderScreen.tsx` |
