# Files and formats

[Documentation](README.md)

## Project folder

- `phantasma.json`: the project: lyrics sheet, word timing, DAW session, tempo map, timeline tracks and clips, the Plan's order and timeline, and the
  project's [settings](settings.md) (`settings`: only those changed from the default).
  Older projects named it `mv.project.json` and kept other folders elsewhere: phantasma updates such a folder when it opens it
  (the page says "Updating the project folder"). Close any editor tab left open on it from before the update first: it would
  save the old paths back.
- `boards/`: the Plan's boards, a folder each (`ideas/board.json`, `script-john/board.json`) with the board's own pictures, clips and sounds beside
  it. A page sits in a folder inside the board it is on (`ideas/shot-list/`). Pictures several boards show are in `boards/_shared/`. Renaming a
  board renames its folder; a removed board's `board.json` moves to `_backup/boards/deleted/`.
- `script/`: the Script stage: `script.json` (order, characters and places, links to notes) and `fountain/`, one text file per chapter or scene (a folder per chapter); a character's, place's or note's page keeps its pictures in a folder beside it (`characters/john.md`, `characters/john/`) ([Script](script.md#files)).
- `stems/*.wav`: DAW tracks, one file each.
- `media/**` and added media folders: pictures, clips and sounds. phantasma puts its own into the first media folder:
  `generated/` (accepted generations), `precomps/` (prerendered compositions), `clips/` (a video's own sound, extracted
  as a WAV), `audio/` (imported sounds, when no other folder was open in the Media) and `audio/baked/` (baked DAW blocks and
  Wave edits). Sounds can be in any sub-folder. Projects that kept them in an `audio/` folder beside `media/` get them moved to
  `media/audio/` when they are opened.
- `media/audio/<name>/` with a `stems.json`: a [stem audio](daw.md#stem-audios). Its stems, its DAW session (`stems.json`) and its mix
  (`mix.wav`, made again when the session changes). It can be in any folder of the media.
- `media.json`: the media list, with the id each file is known by (clips name their media by it).
- `derived/optical-flow/`: optical-flow copies of clips ([Time remap](time-remap.md)). Slow to make again, so kept apart from the caches.
- `ideas/`: the inbox for pictures pasted, dropped or generated for cards; the project files each one in its board's folder (`boards/`) as soon as a card shows it.
- `morph/<id>.json`, `morph/<id>/`: a morph's mesh and layers, and each layer's picture files.
- `skills/<name>/SKILL.md`: project skills ([design/skills.md](../design/skills.md)).
- `shaders/`, `generators/`, `rigs/`: GLSL files ([Shaders](shaders.md)), JavaScript generators ([Script generators](script-generators.md)) and character rigs ([Camera, 3D and character layers](camera-and-3d.md#skeleton-layers)).
- `html/`: HTML animations and their runtime `mv.js` ([HTML animations](html.md)).
- `history/`, `lyrics/versions/`, `history/script/`: named snapshots ([History](history.md)).
- `*.blend`: Blender scenes anywhere in the project, shown by the [3D](3d.md) stage (read in place, never changed).
- `_backup/`: automatic backups and deleted files: `project/` (recent copies of `phantasma.json`), `boards/` and
  `scripts/` (the last versions of board and script files), and `boards/deleted/`, `scripts/deleted/` (removed boards and
  script scenes and pages). Not needed to open the project: version it or leave it out.
- `_phantasma/`: caches, rebuilt when missing: analysis, proxies, thumbnails, the DAW mix, the frame cache, the Blender scenes
  as read (`blender/`), the Plan AI chat, job history, the log of changed cards and the AI log. Safe to delete; never version it.
- `out/`: renders ([Render](render.md)).
- `.env`: API keys for this project. Keys are also read from the phantasma folder ([Getting started](getting-started.md#api-keys)).

## Parameters

Settings that can be animated are stored either as a constant or as an object:

```
{ "$k": [{t, v, e, hi?, ho?, br?}], "$mod": [{src, amount, release, curve, gate}] }
```

- `$k`: keyframes in absolute song time (`t`), with value (`v`), easing (`e`) and optional Bezier handle (`hi`, `ho`) and
  break (`br`) fields.
- `$mod`: modulation sources ([Animation](animation.md#audio-modulation)).

More detail: [design/](../design/).

## Code layout

- `analyze/`: audio analysis (60 Hz bands, beats, sections, tempo) and the local AI workers.
- `src/core/`: schema, keyframes and modulation, audio data, tempo grid, project factories.
- `src/gen/`: generators (visualizers, shapes, text, fills, particles) and the shader loader.
- `shaders/`: library shaders (`generators/`, `effects/`, `transitions/`).
- `src/render/`: the renderer the preview and exports share: WebGL compositor, decoding / encoding workers, the player,
  the frame cache, export.
- `src/comp/`: what clips are made of: transform and look params, masks, generator drawing, effects.
- `src/editor/`: the React editor (Vite): player, timeline, inspector, Plan, Lyrics, DAW.
- `server/`: the editor's API: AI gateways, jobs, skills, media scanning.
- `scripts/`: `manage`, `edit`, `render`, `media`, `analyze` command line tools.
- `skills/`: the starter skills.
- `design/`: design notes.
