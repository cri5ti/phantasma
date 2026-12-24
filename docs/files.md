# Files and formats

[Documentation](README.md)

## Project folder

- `mv.project.json`: the project: lyrics sheet, word timing, Plan boards, DAW session, tempo map, timeline tracks and clips.
- `script/`: the Script stage: `script.json` (order, characters and places, links to notes) and `n/<id>.fountain`, one text file per chapter or scene ([Script](script.md#files)).
- `stems/*.wav`: DAW tracks, one file each.
- `footage/**` and added media folders: pictures and clips.
- `ideas/`: pictures on Plan boards and raw generation results.
- `morph/<id>.json`, `morph/<id>/`: a morph's mesh and layers, and each layer's picture files.
- `skills/<name>/SKILL.md`: project skills ([design/skills.md](../design/skills.md)).
- `shaders/`, `generators/`, `rigs/`: GLSL files ([Shaders](shaders.md)), JavaScript generators ([Script generators](script-generators.md)) and character rigs ([Camera, 3D and character layers](camera-and-3d.md#skeleton-layers)).
- `history/`, `lyrics/versions/`, `history/script/`: named snapshots ([History](history.md)).
- `_phantasma/`: generated data: analysis, proxies, thumbnails, the DAW mix, optical flow, the frame cache, job history,
  backups.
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
