# phantasma — system architecture

A music-video generator. A **project** is a folder with a song and footage; one editor app edits it, one renderer
(`src/render/`: WebGL + WebCodecs, in the browser) draws it for the preview and the export alike. Everything the app
knows about a project is plain JSON on disk.

This document is the map: what the parts are, how they talk, and the rules to follow when changing them.
Feature specs live next to it (`lyrics.md`); user-facing usage is in [`docs/`](../docs/README.md) (the root `README.md` is the overview).

## 1. The stages

The editor has a top-bar **mode** (`Mode` in `src/editor/store.ts`). Each stage is a screen over the same project.

| Mode | Purpose | Main code |
|---|---|---|
| `lyrics` | Write and measure lyrics before (or after) the song exists; block out structure; AI chat | `src/editor/lyrics/*`, `src/core/{sheet,lyricMetrics,phonetics}.ts`, `server/sheetApi.ts` |
| `script` | Write the story: Fountain text in CodeMirror 6, scenes with stable ids, files per scene, registry of characters and places, versions, a Plan board of notes tied to words | `src/editor/script/*`, `src/core/{script,fountain}.ts`, `server/scriptApi.ts`, `design/script.md` |
| `daw` | The song as stems: tracks cut into blocks at silences, tempo grid, block editing, mixer, per-track effects (Web Audio) | `src/editor/daw/*`, `src/core/daw.ts`, `/api/daw/files` (`server/projectApi.ts`) |
| `plan` | Idea boards (multiple), image paste into `ideas/`, inline `#tags`, references → shot prompts, blocking timeline | `src/editor/plan/*`, `src/core/plan.ts`, `server/planApi.ts`, `design/plan.md` |
| `3d` | A Blender scene from the project seen through one of its cameras, with a timeline to scrub or play, and a range of frames that is copied as JSON for a storyboard picture (a viewer: nothing is written back to the `.blend`). Blender, headless, reads the `.blend` into a compact scene (`_phantasma/blender/`); the page draws it with its own WebGL2 renderer | `src/editor/scene3d/*`, `src/core/blenderScene.ts` (format + camera maths, pure), `src/render/scene3d.ts` (loader + renderer), `src/render/sceneFiles.ts` (`readBlend`), `src/core/scene3dPic.ts` (the range's JSON, `scene3d` clip params), `src/gen/scene3d.ts` (the `scene3d` generator), `server/blenderApi.ts`, `analyze/blendscene.py` |
| `poc` | An experiment, off until ticked in the ▾: a 3D scene worked out from reference pictures. Planes, cuboids and lengths marked on them give the cameras and the points (`src/core/resolve/`: `solve.ts` finds a start from vanishing geometry and refines it with `lm.ts`; `cuboid.ts` makes a cuboid of any one face and a corner pulled out of it; `bulge.ts` is the lens's distortion, taken out of the marks before the solver sees them and put back on all that is drawn over a picture; `open.ts` says which marks count for what where corners are out of view (`Shot.out`, per picture: along the side to another corner, or nowhere); a plane's side or a cuboid's face that nothing shows the place of is open, which is worked out, not kept; `report.ts` says what does not fit and what would help; `objects.ts` is the blocking), drawn by `src/render/blockout.ts`, edited in `src/editor/poc/`. Kept in the project file as `poc`. Z up, metres, `FreeCam` cameras. |
| `edit` | Track timeline + Media panel: clips (footage, generators, compositions), masks, keyframes, audio modulation | `src/editor/{App,Timeline,MediaPanel,Inspector,tracks,dopesheet}.ts*`, `src/core/{timeline,params,tempo}.ts`, `src/comp/*`, `src/gen/*` |
| `find` / `render` | Footage browser, export | `FindScreen.tsx`, `RenderScreen.tsx`, `src/render/export.ts`, `scripts/render.mjs` |

Data flows one way along the stages: **lyrics sheet → Plan → layers → render**. The Plan reads the sheet's
text when it needs the words (`sheetToText`); nothing keeps a second copy of it.

## 2. Process layout

```
npm start -- [projectsRoot]           scripts/start.mjs
  └─ Vite dev server (vite.config.ts) on :5170 — one process for every project under the root
       ├─ serves the React editor app (src/editor) at /
       └─ "phantasma" middleware (server/app.ts)
            ├─ /                      project manager page (server/manager.html)
            ├─ /api/projects…         list · new · rename · tags            (server/projects.ts)
            ├─ /p/<name>/             the editor page; on open: analyse audio + build proxies, if missing (as jobs)
            ├─ /p/<name>/render       the render page: the renderer without the editor (headless renders, scripts/render.mjs)
            ├─ /p/<name>/<file>       the project's files (footage, _phantasma/…), ranges, no dotfiles
            └─ /p/<name>/api/*        one server/projectApi.ts per opened project, run in its scope (server/context.ts)
                 ├─ project file read/write, backups, shaders, rigs, DAW files, media, outputs   (projectApi.ts)
                 ├─ server/exportApi.ts     /api/export/*  an export streamed into out/ as the page encodes it
                 ├─ server/frameCacheApi.ts /api/fcache/*  the preview's frame cache on disk (_phantasma/fcache/)
                 ├─ server/jobs.ts      /api/jobs  one registry for the process (shared GPU lane), filtered per project
                 └─ server/routes.ts    →  /api/llm  /api/ai  /api/media  (the router that mounts the rest)
                 ├─ server/planApi.ts    /api/plan/*    image upload into <project>/ideas/
                 ├─ server/lyrics.ts     /api/lyrics/*  transcribe · separate · refine (jobs)
                 └─ server/sheetApi.ts   /api/sheet/*   versions (parent-linked graph) · idea-board card generation · chat tool loop · meaning analysis · cmudict

npm run render -- <projectDir>        scripts/render.mjs  → this server + headless Chrome on /p/<name>/render (src/render/export.ts)
npm run analyze / media               scripts/analyze.mjs, scripts/media.mjs (+ analyze/*.py)
```

The editor page lives at `/p/<name>/` and builds every project URL **relative** to it (`api/project`,
`media/a.mp4`, `_phantasma/analysis.json` — no leading slash), so the same app serves whichever project the page
belongs to; only the manager's endpoints (`/api/projects…`) are absolute. Switching projects loads the other project's
page. Environment keys come from `.env` files read by `server/env.ts`: `env(name)` answers for the project of the
current request (`server/context.ts`): the shell, else the project's `.env`, else `phantasma/.env`. A project's `.env`
never goes into `process.env`, so it never reaches another project; the files are read again when they change.
Settings (§ 4a) are the other configuration: values with a UI, not secrets.

There is **no separate backend process**: the API is Vite middleware, so editing `server/*.ts` needs phantasma
restarted; editing `src/**` hot-reloads. Python is used only for audio analysis, forced alignment, optical-flow and
morph segmentation tools (`analyze/`; the morph segmentation worker `analyze/segworker.py` is a long-running child of the editor). Node
22, ffmpeg on PATH.

## 3. Project folder (the source of truth)

```
<project>/
  song.wav | *.mp3 …           the produced song (optional — lyrics-first projects have none)
  stems/                       one audio file per instrument (DAW stage tracks; read-only, blocks only reference them)
  media/                       media (default media folder; more in project.mediaFolders). A stock/ folder of an older project
                               stays media while it exists. phantasma's own media go into the first media folder: generated/
                               (accepted generations), precomps/ (prerendered compositions), clips/ (a video's own sound as a
                               WAV, server/layout.ts), audio/ (sounds imported while no folder is open in the Media; before version 3 they
                               were in <project>/audio/), audio/baked/ (baked DAW blocks and Wave edits: the only copy of that audio)
  media/audio/<name>/          a stem audio when it holds a stems.json (src/core/stems.ts): the stems, stems.json (its DAW session, own files
                               named ./<file>) and mix.wav (the bounce its clips play). One media item. In the editor the sessions are
                               project.stems; server/stemFiles.ts cuts them out of phantasma.json on save and joins them on read
  media.json                   the media list: every media file with the id the clips name it by (scripts/media.mjs; its
                               thumbnails and proxies are in _phantasma/). Versioned with the project: a rebuilt list can give
                               two files of the same name each other's ids
  derived/optical-flow/        optical-flow copies of clips (analyze/flow.py) + index.json: rebuilt only on request, slowly
  boards/<name>/board.json     the Plan's boards: a folder per board with its pictures beside it, a page (a board a card opens) in a folder inside
                               its board, boards/_shared/ for pictures several boards show (user content, commit-worthy; server/boardFiles.ts)
  ideas/                       the inbox of pictures pasted/dropped/generated for cards; filed into boards/<board>/ once a board shows them
  morph/<mesh>.json            morph meshes + morph/<mesh>/<layer>/ their layer files: own pixels, painted masks,
                               refined cuts (user content; design/morph.md)
  shaders/{generators,effects,transitions}/   per-project GLSL (the library: mvgen/shaders, same layout)
  phantasma.json              the Project (see §4). Written by the editor, atomic rename, rolling backups. Its `version` is the
                               folder's format (PROJECT_VERSION); before version 2 the file was mv.project.json (still read)
  lyrics/versions/<id>.json    saved sheet versions (user content: commit-worthy, NOT regenerable)
  script/script.json           the script's index: node order, merged ids, registry (characters, places), links, notes board id
  script/fountain/<chapter>/<scene>.fountain  one text file per chapter or scene (user content, plain text; deleted ones go to _backup/)
  history/script/<id>.json     saved script versions (index + every node's text)
  lyrics/chat.json             lyrics chat thread
  *.blend                      Blender scenes the 3D stage shows (anywhere in the project; read in place, never written)
  _backup/                     automatic backups and deleted files, not needed to open the project (version it or not):
                               project/ (rolling phantasma.json copies, 40 kept, and the copies kept whole before a change of
                               format), boards/ and scripts/ (a file about to be overwritten, 300 kept each), boards/deleted/
                               and scripts/deleted/ (removed boards, script nodes and pages)
  _phantasma/                  caches, regenerable: analysis.json, proxies, thumbs, ai-log/, daw/ (the DAW mix bounce),
                               lyrics/ (transcript, vocals stem), lyrics-analysis.json (AI meaning cache), plan-ai.json (the Plan
                               AI chat), board-moves.json, card-log.jsonl (changed cards),
                               analysis/ (faces, tracks, screen pins…), gen-jobs.json and job history,
                               fcache/ (the preview's rendered frames), blender/<file>-<key>/ (a .blend as Blender read it: scene.json + scene.bin + tex/)
  out/                         renders (exports)
  .env                         API keys (never commit; never print)
```

Rule: **anything inside `_phantasma/` must be safe to delete**: the editor rebuilds it, or it is a log or a cache that
costs only time or money to make again. Nothing in the project's files may point into it — what the project plays goes in
a media folder (`clips/`, `audio/baked/`), what is slow to make in `derived/`, backups in `_backup/`. Never version
`_phantasma/`; the names live in `server/layout.ts` (and `scripts/lib.mjs`, `analyze/flow.py`).

**Format version.** The project file's `version` says which layout the folder is in (`PROJECT_VERSION`, `src/core/types.ts`
and `scripts/lib.mjs`). Opening a folder of an older version (or one still holding `mv.project.json`) runs
`scripts/migrate-layout.mjs` as the first prepare step (`server/projectApi.ts`), before the editor page is served, so no
page can save old paths back. The script is idempotent and can be run by hand (`--dry-run` to see what it would do). The
server owns `version`: a save keeps the one on disk, whatever the page sends. Changing the layout means bumping
`PROJECT_VERSION` in both places and teaching the script the move.

## 4. The Project document

`Project` (`src/core/types.ts`) is serialisable JSON; times are **seconds** except the lyrics sheet (beats).
Main parts: `tempo` (sections with bpm + downbeat anchor), `tracks` (bottom → top) + `layers` (the clips, each on a
track via `layer.track`; `video | image | gen | comp`), `comps` (compositions used as media: their own tracks + clips
on a local timeline), `mediaFolders`,
`params` (constants or `{ $k: keyframes, $mod: modulation }`), masks, `plan` (boards of cards; `plan.main` is the default board; on disk the boards are the files of `boards/`, the editor holds them in the Project), `lyrics` (word-timed lines, after
transcription), `sheet` (the lyric sheet, in beats), `markers`, `cues`.

State handling (`src/editor/store.ts`): one external store; the project is an **immer** document, every change goes
through `store.edit(fn, mergeKey?)` which gives undo/redo (`mergeKey` coalesces drags) and marks it dirty; a debounced
save PUTs the whole file. UI-only state is in the same store or in small modules (`viewState.ts`, `lyrics/state.ts`).
Pure logic that both the editor and renderer need lives in `src/core` and has **no React/DOM/Node imports**.

## 4a. Settings

Every setting is defined once in `src/core/settings/` (browser-free: key, scope, page, label, kind, default, limits),
one file per area of the Settings dialog. Only values that differ from the default are stored:

- **app** scope (this computer, every project): `$PHANTASMA_HOME/settings.json` (default `~/.phantasma`), written by
  `PUT /api/settings` (`server/settings.ts`).
- **project** scope: the project's `phantasma.json` → `settings`, written by the editor's autosave (`store.amend`: not an
  undo step).

Reading: server `setting(key)` (the current request's project), editor `getSetting` / `useSetting`
(`src/editor/settingsStore.ts`, app values fetched before the store is made), node scripts `scripts/settings.mjs`,
Python `analyze/mvsettings.py`. Spawned processes get every resolved value as JSON in `MV_SETTINGS`, plus `MV_DEVICE`,
`MV_PRECISION`, `MVGEN_CACHE` and the model-cache variables (`childEnv()`); programs and Python environments come from
`tool()` / `venvPython()`. A few settings fall back to an old `.env` variable while unset (`env` in the definition).
The dialog draws a page from the definitions (`src/editor/settings/Fields.tsx`); a page with more (status, buttons)
lives in `src/editor/settings/`. Adding a setting: an entry in its area's file, then read it where the constant was.

## 5. Rendering model

One renderer, `src/render/`, draws every picture: the editor's preview, its frame cache, exports and command-line
renders. What the preview shows is what the file gets.

- `engine.ts` (`Engine`) draws a `Project` (or one composition) at a frame onto a canvas. Before drawing it loads
  everything the frame shows — the song's analysis, fonts, shaders, skeletons, morphs, pictures and the decoded footage
  frame of every clip at that moment — then draws in one go: a frame is always one whole moment. `strict` (exports):
  anything missing or failing stops the render instead of drawing without it (`problems.ts`).
- `frame.ts` is the drawing: the clips of a composition in stacking order (`core/timeline.ts`: tracks bottom → top,
  later start on top within a track). Each clip becomes a picture — a decoded footage frame, a still, a generator's
  canvas (`src/gen/registry.ts`, trails, effects and masks drawn in), the output of its pixel effects (`comp/effects`),
  a nested composition's buffer — gets its look (colour effects, tint, the look filters: `look.ts`) and is placed and
  blended onto the frame by the compositor.
- `gl.ts` (`Compositor`): one WebGL2 context, premultiplied RGBA in 16-bit float buffers. A clip is composited in one
  full-screen pass: each output pixel finds its source through the inverse of the clip's placement (a 3 × 3 homography
  from `core/xform.ts`, so 3D turns are perspective-correct), takes opacity and mask (masks live before the camera) and
  is blended with the W3C formulas (the same maths as CSS `mix-blend-mode`, so projects look as they did).
- Footage: `video/decode.worker.ts` demuxes (mediabunny) and decodes (WebCodecs) off the main thread, one forward
  cursor per file, so playback and exports decode each packet once; `video/frames.ts` hands frames out and keeps the
  last few per file. Which source second a clip shows is `core/remap.ts` `sourceTime` (in-point, speed, loop, hold,
  time remap) — the same for every clip, with optical-flow copies and proxies swapped in by `videoAt`.
- Colour: video goes through the browser's own colour conversion (texture upload of the VideoFrame) and comes back
  out through its encoder's inverse, so an export decodes to what the preview showed.
- Compositions nest: a `comp` clip draws the comp's stack on its local clock (t − start + in-point) into a buffer.
  Audio, tempo and lyrics are handed down as *shifted views* (`AudioData.shifted`, `Tempo.shifted`, `shiftLyrics`) so
  everything inside reads local time but reacts to the song where it plays. Old projects (no tracks) are normalised
  on the fly (`normalizeProject`), in the renderer and on editor load.
- Size and frame rate belong to a timeline, not to the project: read them with `outputOf(project, comp)` (`core/output.ts`), in the
  editor `outNow()` / `outOf(state)`; `viewNow()` is the project with the open timeline's output, for functions that take a
  `Project`. `project.width`, `.height` and `.fps` are only the defaults. A nested comp is drawn at its own size and fitted by its clip.
- Audio clips and tracks: an audio clip is a `Layer` with `kind: 'audio'` and `layer.sound` (`src`, `gain`, `len`), on a
  `Track` with `kind: 'audio'` (plus `volume` dB, `pan`, `fx: DawEffect[]` = the mixer strip). Audio tracks are always
  first in `tracks` (`insertIndex` / `normalizeContainer` keep that), so they are drawn below the picture. Picture code never
  sees them: `stackOrder` filters them out, `showing()` of the analyzers too, and `frameHash` ignores them.
  `core/clipSound.ts` `soundSegs` turns video-clip sounds and audio clips into `SoundSeg`s (with the clip's `strip`);
  `render/clipSound.ts` `scheduleSegs` plays them — per-track fx chain → fader → pan — for both the preview (`SongPlayer`)
  and the export's offline mix. Audio is extracted from a video once per file (`/api/clipaudio`); `splitAudio` makes the
  clip, sets the video's `sound.split` and mutes it. The song / DAW mix is separate and is what the audio analysis reads.
- Parameters are evaluated per frame by `src/core/params.ts` from keyframes + modulation sources (audio scalars,
  tempo phase, LFO …). Audio features come from `AudioData` (`src/core/audio.ts`): per-frame scalars `rms bass mid high
  onset centroid` and a spectrum, from `_phantasma/analysis.json` + binary.
- **Determinism is a hard rule.** A frame must depend only on (project, frame number). Particles are closed-form per
  particle; feedback trails warm up from stored state or replay a window. Anything stateful must be scrub-safe: the
  preview jumps around and caches frames by content.
- The preview (`player.ts`, wired up in `src/editor/previewCache.ts`): paused, a seek draws one frame (newest request
  wins); playing, frames are made a few ahead on the song's clock (`song.ts`, Web Audio) and the newest ready one is
  shown each refresh — late frames are skipped, the sound never waits. Resolution full / ½ / ¼ / ⅛ draws the whole picture
  at that size. Every frame drawn is kept in the frame cache (`frameCache.ts`: memory + WebP files in
  `_phantasma/fcache/`, encoded by `video/cache.worker.ts`) under a content key (`frameHash.ts`): an edit only redraws
  the frames it touches. The background fill draws the next seconds into the cache while idle.
- Export (`export.ts`): its own `Engine` at the preset's quality, frames handed to `video/encode.worker.ts` (WebCodecs
  H.264 / HEVC + AAC, muxed by mediabunny) and streamed into `out/` through `/api/export/*` as the file grows. The
  render page (`src/editor/render.tsx`, `/p/<name>/render`) runs the same export for `scripts/render.mjs`.
- Adding a generator: write a `GenDef` (params + draw) and append it to `src/gen/registry.ts`; the editor UI is
  generated from its param definitions.

## 6. AI layer

- `server/ai.ts` — provider-neutral JSON completion (`jsonCompletion`) for Claude (default) and OpenAI, schema-validated.
  Keys: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` from `.env` via `server/env.ts` (per project: a project's `.env` can hold its
  own); the SDK clients are made per set of credentials (`getAnthropic` / `getOpenAI`). Models, effort and limits are
  settings (Settings → AI); `MV_CLAUDE_MODEL` / `OPENAI_MODELS` still apply while those are unset.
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
6. **Preferences and defaults are settings** (§ 4a), never new localStorage keys or hardcoded constants a person may
   want to change: app scope for this computer, project scope for what belongs to the project. localStorage is only for
   view state (panel sizes, zoom, what was open): `usePersistedSize` or the `PERSIST` list in `lyrics/state.ts`
   (always try/catch, UI must work without it).
7. **Server changes** need an editor restart; keep endpoints under the existing prefixes and return JSON via `send`.
8. **Secrets:** never read, print or commit `.env`. Don't send user data (including the user's email) to external
   services other than the configured AI providers.
9. **Downloads and network fetches** (CMUdict) happen only via the existing scripts/endpoints and
   only when the user has asked for them.
10. **Tooltips:** write `title="short text (Key) — longer explanation"` (the key part is optional; prose in parentheses stays text), or spread `tip(text, detail, keys)` for anything richer. The app-wide host renders them; don't build per-component tooltip popovers.
11. **Verify:** `npm run typecheck` must pass, and `npm test` after a change to `src/core/resolve/` (it takes about a minute; `npm test -- plan`, a second, after a change to how `@names` are found or boards checked; see
    [Tests](#tests)). Pure `src/core` logic can be exercised with `tsx` scripts; UI changes
    should be checked in the browser (`npm start`, then the project) — typecheck does not prove layout.
12. **Don't commit** unless asked; the working branch is `master`.
13. **Every PR is a release.** Its version is in `package.json` and the two root entries of `package-lock.json` (patch for fixes and
    docs, minor for features), with a dated section at the top of `CHANGELOG.md` (what was added, changed and removed), so the PR
    carries its own release notes. Never write an "Unreleased" section: the first change after a release (`package.json` still has the
    version of `master`) raises the number and starts the section for it, and later ones are added there. Set the date again when the PR
    is raised, and raise a patch to a minor when a feature joins it.

### Tests

`npm test` runs `tests/**/*.test.ts` with node's own test runner (`tests/run.mjs` bundles them with the esbuild that comes with vite, and several
processes take them from one list: about a minute). They cover the Plan's boards (`plan/`, small ones written out by hand: `@names`, checks, folding, news, outline, verdicts, shots), the Edit stage (`edit/`: colour and the match of areas,
templates, output sizes, scopes, screen pin), sound effects (`audio/`), sounds in the media (`media/`), what the server reads (`server/`), and the POC's solver (`resolve/`). The solver's scenes are made up, so the true corners and cameras are known:
a picture is "marked" by projecting them, with a slip of the hand, hidden corners and corners beyond the picture as a person would have them.

- `resolve/1-parts` the parts, against answers worked out by hand · `2-single` one cuboid or plane · `3-rooms` · `4-said` lengths, *stands on*, rules, held
  cameras · `5-pictures` several pictures, also ones that disagree · `6-editing` the same scene built and changed step by step as the editor does; what must make
  no difference (order, first corner, file size, mirrored) · `7-trouble` wrong marks, wrong statements, nonsense: named by a hint, and nothing breaks
  · `8-lines` points on the sides of things.
- A **family** (`family.ts`) is many random scenes of one kind. Each is also solved starting from the truth. When that fits the marks better, the solver missed the
  best scene, which is a bug; when it fits no better, the marks do not say more, and only the family's limits count.
- The table at the end gives how far each family is from the truth. **σ** is the lens error beside what the slip of the hand must lead to: near 1 nothing
  better can be made of the marks, well above 1 is a bug.
- `npm test -- rooms` runs the files with that in their name, `npm test -- --cases 10` ten times as many scenes (other ones than usual), and
  `npm test -- --case "rooms/a desk#13"` one scene, corner by corner beside the truth.

A bug in the solver becomes a family or a test here first, made of a made-up scene; then it is fixed.

## 8. Where to start for common tasks

| Task | Start at |
|---|---|
| New generator / visualizer | `src/gen/registry.ts`, `src/gen/types.ts`, an existing entry in `visualizers.ts` |
| New layer parameter or modulation source | `src/core/params.ts`, `src/core/types.ts` (`ModSource`) |
| New AI feature on cards | `server/ai.ts`, `server/routes.ts`, `src/editor/mediaActions.ts` |
| New lyrics metric / finding rule | `src/core/lyricMetrics.ts` (`RULES`), `design/lyrics.md` §6 |
| New lyrics chat tool | `server/sheetApi.ts` (tool table + `SYSTEM` prompt), `src/editor/lyrics/Chat.tsx` |
| New timeline lane in the lyrics stage | `src/editor/lyrics/VTimeline.tsx` (`LANES`), `state.ts` (`Lane`) |
| Project schema change | `src/core/types.ts`; keep old projects loading (default/migrate on read) |
| Project folder layout change (files move) | bump `PROJECT_VERSION` (`src/core/types.ts`, `scripts/lib.mjs`), `server/layout.ts`, a step in `scripts/migrate-layout.mjs` (runs on open) |
| Timeline model (tracks, stacking, comps) | `src/core/timeline.ts` (pure), `src/editor/tracks.ts` (editing actions), `Timeline.tsx` |
| Optical flow (smooth slow motion) | `analyze/flow.py` (RAFT, bakes `derived/optical-flow/<id>-x<N>.mp4`), `server/flowApi.ts` (jobs), `src/editor/flowActions.ts`, layer param `flow` (`comp/common.ts`), file swap in `videoAt` (`render/frame.ts`) |
| Renderer (preview + export) | `src/render/` — `engine.ts` (loading + one frame), `frame.ts` (the stack, clips, transitions, comps), `gl.ts` (compositor: blend modes, placement, look passes, blur), `look.ts`, `video/` (decode / encode / cache workers), `export.ts`, `player.ts`, `song.ts`; render page `src/editor/render.tsx` |
| Preview + frame cache (green bar) | `src/editor/previewCache.ts` (the player, scene + timing from the store, fill window), `src/render/{frameCache,frameHash}.ts` (memory + disk, content keys: bump `RENDER_VERSION` when the renderer draws differently), `server/frameCacheApi.ts` |
| Compare + scopes | `src/editor/compare.ts` (the marker: `store.compare`, view state), `CompareView.tsx` (its frame, its mark on the timeline), `Scopes.tsx` + `src/core/scope.ts` (waveforms; over time: the timeline's stretch from `store.scroll / zoom / viewW`, columns on a fixed grid `timeGrid`, moved at once and filled in when the view rests); frames from `Player.picture`, redraws on its `shown` event |
| Match areas (circles on two compared frames) | `src/core/areaMatch.ts` (the fit: wheels, saturation and hue from pairs of colours; what is kept in the effect's `areas`), `src/editor/areaMatch.ts` (picking, reading the frames — the clip without its correction from an `Engine` of its own — and writing the effect), `AreaOverlay.tsx` (circles and strip); view state `store.areas`; **Amount** is `gMix` in `gradeSpec` |
| Clip effects | `src/comp/effects/` (registry + pipeline; add a built-in there), `src/core/effects.ts` (data, tolerant reads), `src/render/frame.ts` (where clips run them), `src/editor/{EffectsPanel,EffectChoices,effectActions}`; keyframe paths `e.<effectId>.<key>` (`dopesheet.ts`) |
| Colour effects | `GRADE_PARAMS` / `gradeSpec` / `GRADE_PRESETS` in `src/comp/common.ts` (math: a curve, a matrix, vibrance, a second curve), `src/core/wheels.ts` + `src/editor/ColorWheels.tsx` (the wheels: three params as a point and a master), `src/core/gradeConvert.ts` (the old Color / Tones / Channels effects, converted in `normalizeProject`, snapshots and pastes), `src/render/look.ts` + `gl.ts` LOOK (the compositor's pass), `comp/effects/grade.ts` (the same on the GPU, before a pixel effect) |
| Script generators (JavaScript, library + project) | `src/gen/scriptGen.ts` (header format, load + hot reload, data files; ids `js:@/…` and `js:generators/…`), template `src/gen/script-template.js`, `src/editor/scriptFiles.tsx` (Add menu), `/api/generators` (`server/projectApi.ts`) + `/_lib/generators/` (`server/app.ts`), docs `docs/script-generators.md` |
| Shader files (library + project) | `shaders/`, `src/gen/userShaders.ts` (header format, load + hot reload; library ids `shader:@/…`), templates `src/gen/*-template.frag`, `/api/shaders` (`server/projectApi.ts`) + `/_lib/shaders/` (`server/app.ts`); the render page fetches them like the editor |
| Transitions | `src/core/transitions.ts` (model, windows), `src/comp/transDefs.ts` (names / params), `src/render/frame.ts` `drawStack` + `drawShaderTransition` (both clips drawn on their own, then the shader) |
| Add dropdowns | `src/editor/PickMenu.tsx` (+ effect, + Generator, transition picker) |
| DAW mix → video (bounce, analysis, hookup) | `src/editor/daw/mixdown.ts` (watch → chunked offline render → `PUT /api/daw/out` → JS analysis), `src/core/mixAnalysis.ts` (port of `analyze.py`'s features), `songFile` / `analysisDir` / `feedsVideo` in `src/core/daw.ts` (used by `src/render/engine.ts` and `export.ts`) |
| History (actions, snapshots, scopes) | `design/history.md` — `src/core/history.ts`, `src/editor/history/*`, `store.edit` (the action log), `server/historyApi.ts` |
| Tooltips | `src/editor/Tooltip.tsx`: `TooltipHost` upgrades every `title` (convention: `short text (Key) — detail`); `tip(text, detail, keys)` for explicit ones |
| DAW stage (stems, blocks, mixer, fx) | `src/core/daw.ts` (pure: silence → blocks, tempo estimate, split/carve, grid + snap, fx defaults), `src/editor/daw/engine.ts` (decode, peaks, strips, scheduling), `effects.ts` (Web Audio graphs, any `BaseAudioContext`), `state.ts` (UI state + session edits), `Arrange.tsx` (canvas + hit-testing), `Fx.tsx`, `stemMix.ts` (stem audios: opened in the stage, their mix.wav bounced after an edit; the stage works on `store.state.stems`, null = the song) |
| Morph transitions (layers, mattes, occlusion) | `design/morph.md` — `src/gen/morph.ts` (model + WebGL render), `morphMask.ts` (masks → baked layer textures), `morphOps.ts` (editor ops), `src/editor/MorphEditor.tsx`, `server/morphApi.ts`, `analyze/{pairflow,segworker,maps,faces}.py` |
| 3D stage (Blender scene viewer) | `analyze/blendscene.py` (run by Blender: world-baked transforms per frame, triangles, per-frame vertices of deforming meshes, instances as objects, materials, cameras, lights, markers → `scene.json` + float32 `scene.bin`; bump `READER` in `server/blenderApi.ts` when its output changes), `server/blenderApi.ts` (`/api/blender/files`, `/api/blender/read`; cache key = path + size + date), `src/core/blenderScene.ts` (the format, frame / camera / projection maths), `src/render/scene3d.ts` (WebGL2: forward shading in Blender's light units, sun shadow map + 16 sky-visibility depth maps, per-frame deformed meshes, AgX), `src/editor/scene3d/` (state, screen, timeline) |
| POC stage (scene from pictures) | `src/core/resolve/` (types, solver, report, blocking; `pins.ts`: distances put by hand in a side view, kept as proportions seen from a picture's camera; `moved.ts`: how far a shape was put from its solved place (`Shape.moved`), which the solver never sees, and shapes made into objects (`Obj.from`), hidden in every view but still solved with; `place.ts`: what goes along with a drag, what an object stands on (`Obj.on`), making a shape an object; `tones.ts`: the automatic colour of each shape and object, a number that stays with it; `ties.ts`: what holds together, so that no distance in it is open; `look.ts`: which ways the camera may look, read off the edges in the picture; `lie.ts`: whether a drawn plane lies or stands; tested by `tests/resolve/`, see [Tests](#tests); `rules`: faces, or a face and a corner or side, said to be coplanar, sides said to be square or parallel, points said to be on a side's line (`on`; such a point can be a shape's corner or one of its own, see `ownPoints`), stiff like a shape's own geometry; `lines.ts`: the marks of those points are kept on the side as it is drawn, after every edit), `src/render/blockout.ts` (WebGL2: the scene, a picture thrown onto it from its camera), `src/editor/poc/` (`state.ts` edits, `PicturePane.tsx`, `ScenePane.tsx`, `OrthoPane.tsx` (the side views), `Side.tsx`, `tools.tsx` (drawing and extruding), `pick.tsx` (what is under the pointer, in every view: `targetAt` is both what lights up and what a click selects; the rectangle; `PocUI.take` is the kind that can be selected, and every view asks `takes()` before it lights up, picks, drags or bands something), `Where.tsx` (the small view of another picture while marking), `actions.tsx` (what can be done with the selection: the one list behind `Menu.tsx`, the right-click menu, and the side panel), `still.ts`; the pointer and the keys of every view, and of the 3D stage's free camera, are in `src/editor/hands.ts`: a view's `plan` says what a press or a held key would do at a place, and both the pointer shown and what then happens come from it; `solver.ts` + `solver.worker.ts` run long solves and the hints off the page's thread). An edit that needs a long solve is shown as `pending` and reaches the project once, solved, as one undo step. No server part. |
| Media panel / media folders | `src/editor/MediaPanel.tsx`, `scripts/lib.mjs` (`mediaFolders`, mirrored in `server/mediaFolders.ts`) |
| Timeline import (FCPXML from DaVinci Resolve / Final Cut) | `src/core/fcpxml.ts` (parser, pure) → `fcpxmlComp.ts` (compositions), `server/timelineApi.ts` (find, read, locate files), `src/editor/timelineImport.ts` |
| Timeline export (FCPXML for DaVinci Resolve / Final Cut) | `src/core/fcpxmlExport.ts` (pure: project → XML, inverse of `fcpxmlComp.ts`), `server/timelineApi.ts` (`/api/timelines/write` → `timelines/`), `src/editor/timelineExport.ts`; entry points in `MediaPanel.tsx` (comp menu) and `RenderScreen.tsx` |
