# Script generators

[Documentation](README.md) · [Generators](generators.md) · [Shaders](shaders.md)

A script generator is a clip drawn by a JavaScript file. It is the generator counterpart of a [shader file](shaders.md): a
header declares the inspector controls, the code draws each frame, and the clip recompiles when the file is saved. Use one
for overlays that follow data: dots, lines, captions, cards, charts, lower thirds.

Two places, same format:

- **Library**: `phantasma/generators/`. Every project has these. Listed under **+ Generator → Scripts**. It ships empty: scripts
  tied to one project's data belong in that project.
- **Project**: `<project>/generators/`. Listed under **Project scripts**, with a box that creates a file from a template.

The script is an ordinary timeline clip: trim it, keyframe its parameters, give it a blend mode, masks and
[effects](effects.md). **Nest** (N) puts it in a [composition](compositions.md), which can then be graded, blurred or
transformed as one picture.

## File format

```js
// @name  Lower third
// @desc  one line, shown as the tooltip in the menus
// @data  notes data/notes.json                 → g.data.notes (the parsed JSON)
// @param font   font   Lora
// @param size   number 41 8 200 1   group=Text
// @param color  color  #F7F0DE      group=Text
// @param show   bool   true

function draw(g) {
  const { ctx, W, H, p, t } = g;
  ctx.font = `400 ${p.size}px "${p.font}"`;
  ctx.fillStyle = g.rgba(p.color, g.window(t, 1, 5, 0.5, 0.5));   // visible from 1 s to 5 s, with fades
  ctx.fillText('Hello', W / 2, H - 120);
}
```

| Header line | Result |
| --- | --- |
| `@name`, `@desc`, `@blend` | name, tooltip, blend mode of a new clip |
| `@param <key> <type> <default> [min max [step]] [options=a,b] [group=…] [label="…"] [hint="…"]` | an inspector control and `g.p.<key>`. Types: `number`, `int`, `color`, `bool`, `select`, `text`, `font`. Numbers, colours and bools take keyframes and audio modulation; `text`, `font` and `select` do not |
| `@data <name> <file>` | `g.data.<name>`: a JSON file of the project. The clip's inspector can point it at another file. The file is read again when it changes |
| `@image <name> <picture>` | `g.images.<name>`: an image (or `null` until it has loaded), with a media picker |
| `@font <family>` | a Google font to load. A `font` param loads its font by itself |
| `@context webgl` | `g.gl` is a WebGL2 context on a canvas of the clip's size, composited after the script returns |

`draw(g)` is called for every frame the clip is on screen. It must be a function of `g` alone: scrubbing, previews and
parallel renders draw frames in any order. Do not keep state between calls; `g.once(key, fn)` caches a value until the
file or its data changes.

`g` has:

- `ctx`: a 2D context in stage units (`W × H`), already placed by the clip's transform. `gl` with `@context webgl`, plus
  `glCanvas`, `w` and `h` (its size in pixels).
- `p`: the parameter values at this frame. `t`: seconds since the clip started. `songT`: seconds on the composition's
  clock. `fps`, `frame`, `px` (device pixels per stage unit).
- `data`, `images`, `audio`, `beat`, `tempo`, `lyrics` (as for the built-in generators), `seed`, `rng()` (the same
  sequence on every frame).
- Helpers: `clamp`, `lerp`, `smooth(a, b, x)`, `ease(name, x)` (the [animation](animation.md) easings), `window(t, a, b,
  fadeIn, fadeOut)` (0 outside `[a, b]`, fades at the ends), `rgba(color, alpha)`, `wrap(text, maxWidth)` (lines for the
  current `ctx.font`) and `once(key, fn)`.

## Errors

- A syntax error, a bad header line or an unreadable data file is drawn on the clip and listed in the inspector's **Script**
  section.
- An error thrown by `draw` is drawn the same way, with the line of the file.
- A final render stops on any of these ([Render](render.md#errors)).

## Agents

Script generators are listed by `edit_list_edit_options` (what `generators`) with their parameters. `edit_add_clips`
places one by its id (`js:generators/<file>.js`, or `js:@/<file>.js` for the library), and `edit_set_params` changes its parameters and
`data_<name>` file.
