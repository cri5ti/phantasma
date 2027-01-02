# HTML animations

[Documentation](README.md) · [Generators](generators.md) · [Script generators](script-generators.md)

An HTML animation is a web page used as a clip: a fake operating-system login, an AWS-style console, a telemetry dashboard, a
terminal, an app UI. You build it with ordinary HTML, CSS and JavaScript, preview it in a browser with its own timeline, and
the renderer takes its pictures at exactly the framing and pixel density the shot needs.

The clip's picture is taken by a headless Chrome on the server (not drawn by the editor), so it is the page as a browser draws
it: CSS filters, `backdrop-filter`, web fonts, SVG, canvas. It needs Google Chrome (or `MV_CHROME` set to a Chromium-based
browser), like the command-line [render](getting-started.md).

## Files

- **Library**: `mvgen/html/`. Every project has these. Listed under **+ Generator → Animations**. It ships empty (only `mv.js`):
  animations tied to one project's story belong in that project.
- **Project**: `<project>/html/`. Listed under **Project animations**, with a box that creates a file from a template.

`mv.js`, the runtime every animation shares, sits beside the animations. The project's `html/mv.js` is a copy of the library's,
kept current by the editor, so a page also opens on its own from the project folder (double click, `file://`).

## Writing one

```html
<meta name="mv" content="width=1920 height=1080 fps=30 duration=12">
<script src="mv.js"></script>
```

The meta tag is the page's design size (the browser window the page is laid out in: `vw`, `vh` and media queries see exactly
this), its frame rate, and its length. Without `duration`, the length is that of the longest CSS animation.

Time is the only input: every frame is the page at second *t*, in any order, so scrubbing, previews and parallel renders agree.

What follows time by itself:

- **CSS animations and transitions that already run**, and **Web Animations** (`element.animate()`): set to *t*.
- **GSAP**, if the page loads it: its global timeline is set to *t*.
- **`requestAnimationFrame` callbacks, `performance.now()`, `Date.now()` and `new Date()`**: a virtual clock that reads *t*.
- **`mv.draw((t) => { … })`**: your own function of *t*, called at every seek. Set text, classes, styles, canvas drawing here. Keep no
  state between calls.

Not virtualised: `setTimeout` / `setInterval`, `<video>` / `<audio>`, network waits. Drive those from `mv.draw`.

## Controls

A page can declare controls, the way a [script generator](script-generators.md) declares `@param`:

```js
mv.param('user', { default: 'Daniel', label: 'User', group: 'Screen' });          // text
mv.param('tFade', { default: 1.5, min: 0, max: 60, step: 0.1, label: 'Fade in (s)', static: true });
mv.config({ duration: (p) => p.tFade + 8 });      // the length may follow them
mv.draw((t) => { /* mv.p.user, mv.p.tFade: the values now */ });
```

`type` is taken from the default (number, text, bool) or given: `color`, or `select` with `options: [...]`. They appear in the clip's
inspector under their `group`, and in the player's bar. Numbers and colours take keyframes unless `static: true` (use it for
durations: a timing that changes along the clip would not mean anything). The values are part of what a picture is of, so a
change redraws exactly the frames it touches.

A clip's length is the timeline's, not the page's: when a control changes the page's duration, trim or extend the clip. The
inspector says how long the page is with the values it was read with, and the player shows the length for its current ones.

Helpers on `mv`: `clamp`, `lerp`, `range(t, a, b)` (0 → 1 between a and b), `ease(name, x)` (`inOutCubic`, `outExpo`, `outBack`,
`outElastic`, …), `rng(seed)` (a seeded random), `typed(text, t, start, charsPerSecond)`, `pick(list, t, start, every)`.
`mv.config({width, height, fps, duration})` does what the meta tag does (and wins over it).

## The player

Open an animation's file in a browser (or the **↗** button of its clip's inspector section): the page runs at its design size
inside a player with play, step, scrub, speed, loop and fit. Space plays, ←/→ steps a frame (⇧ a second), L loops, F fits.

**Frame** (C) is the framing tool: drag a rectangle on the stage and read its `x y w h`, in the page's pixels. They are the numbers
for the clip's **Framing** section. **copy** puts them on the clipboard.

## The clip

An html clip is an ordinary timeline clip: trim, keyframe, blend, mask, effect and nest it like any other.

| Parameter | Meaning |
| --- | --- |
| **X, Y, Width, Height** (page px) | The rectangle of the page that is shown. `0` width: the whole page. Only a width: the height follows the shape of the stage. They take keyframes, so a camera move over the page is four curves. |
| **fit** | How the rectangle sits in the stage when their shapes differ: `contain`, `cover` or `stretch`. |
| **Density** | `0` (default): the output's own: every output pixel is a page pixel, whatever the rectangle. A close-up of a 520 px wide rectangle on a 1920 px stage is rendered at 3.7×, not enlarged. A number renders the page finer than the output (up to 8192 px a side) and reduces it. |
| **Start at, speed, loop** | The animation's second at the clip's start, its seconds per second of clip, and whether it starts over when it ends (else it holds its last moment). |

Preview quality scales with the **Quality** presets like any generator (a Preview render takes the page at a quarter of the
final density). The page is transparent where it draws nothing, so it can be laid over footage.

Frames are cached by the browser and the server, and the page is read again when its file changes. A change to something a page
loads (an image, a stylesheet) is picked up when the page itself is saved, or after **↻** in the inspector.

## Speed

A frame costs a screenshot of the page, so it depends on the page more than on the effects over it: an animation of plain shapes
runs at 30+ fps in a 1080p render, a full-screen photo with `backdrop-filter` blur at about 9 fps. Effects on top cost about
10 ms a frame. To keep it fast:

- Fewer and smaller `backdrop-filter` / `filter: blur` layers, and no large, always-moving blurs.
- A close-up of a small rectangle is cheaper than the whole page: only that rectangle is rendered and encoded.
- Frames are taken by up to 3 pages at once. `MV_HTML_PAGES=n` (environment, before starting the editor) changes that; beyond
  about 4 it does not help, Chrome's compositor is the limit.

## Errors

A page that does not load `mv.js`, a missing file, or an error thrown by the page is shown on the clip and in the inspector's
**HTML animation** section. A final render stops on any of these ([Render](render.md#errors)).

## Command line

```sh
npm run html -- <project> html/os-login.html --info
npm run html -- <project> html/login.html --t 3.2 --crop 700,800,520,70 --dpr 3 --out field.png
```

writes one picture of a page, with the same capture the renderer uses.

## Agents

Library and project animations are listed by `edit_list_edit_options` (what `generators`) as `html:@/<file>.html` and
`html:html/<file>.html`. `edit_add_clips` places one by that id, and `edit_set_params` changes its parameters.
