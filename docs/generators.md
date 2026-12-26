# Generators

[Documentation](README.md) · [Edit](edit.md) · [Script generators](script-generators.md) · [HTML animations](html.md)

A generator is a clip without a source file. **+ Generator** in the timeline toolbar lists them.

![Generator menu](screenshots/edit-generator-menu.webp)

- **Visualizers**: Spectrum Bars, Radial Spectrum, Oscilloscope.
- **Particles**: Particles, with presets Rain, Snow, Dust, Stars, Smoke, Leaves, Embers, Bokeh, Confetti, Fireflies, Beat burst.
- **Text**: Text, and Lyrics with presets Karaoke, Subtitles, Word punch, Build-up, Dreamy, Typewriter.
- **Shapes**: Shape.
- **Fills**: Gradient, Solid, Image, Face rows, Background fade.
- **Shaders**: Nebula, Spectrum Rings, Synth Grid, Tunnel, and the project's own ([Shaders](shaders.md)).
- **Scripts**: JavaScript files of the project's own (and the library's, if any) ([Script generators](script-generators.md)).
- **Animations**: HTML pages of the project's own (and the library's) ([HTML animations](html.md)).
- **Deform**: Mesh deform ([Camera, 3D and character layers](camera-and-3d.md#mesh-deform)).
- **Skeletons**: every `rigs/*.rig.json` of the project ([Camera, 3D and character layers](camera-and-3d.md#skeleton-layers)).

![Spectrum bars under a lyric line, in two scenes](screenshots/frames-visualizer.webp)

## Visualizers

Visualizers draw from the audio analysis: frequency bands, bars, scalars and the waveform. Opacity, height, colours and other
settings can be modulated by the audio ([Animation](animation.md#audio-modulation)).

## Lyrics

Draws the word-timed lyrics ([Lyrics](lyrics.md#word-timing)).

![Inspector of the Lyrics generator](screenshots/edit-lyrics-generator.webp)

- **Mode**: `line`, `word`, `build` (a line builds word by word), `focus` (karaoke: the sung word is highlighted).
- Per-part in and out effects: fade, blur, rise, drop, zoom, pop, slide, typewriter.
- Continuous motion: float, wave, shake, beat pulse, sway.
- Stroke, glow, shadow, subtitle box.
- **Show early** and **Hold after**: how long a line appears before and stays after its time.
- **Only section**: restricts the lyrics to one section.
- **Load preset**: applies one of the presets above and keeps the layer's transform and look.

## Particles

- Deterministic: each particle is computed in closed form from time, so scrubbing and parallel rendering give the same
  frames.
- Emitters: area, edges, point, ring. Emission rate, plus bursts on beats and bars.
- Forces: gravity, wind, drag, turbulence, sway, spin.
- Ten particle shapes, colour over life, twinkle, blend mode.
- A preset replaces the particle settings and keeps the layer's transform and look.

## Trails

Available on every generator (*Trails* group):

- `echo` redraws the generator N times per frame.
- `feedback` keeps a low-resolution history buffer. Each frame it is transformed (FB zoom, rotate, drift, blur, hue),
  faded (FB keep) and the new frame is drawn on top. It costs one draw per frame. Frames rendered out of order (scrubbing,
  parallel render tabs) continue from the stored state or warm up over the last *FB warm-up* frames, so renders are
  consistent.

## Image fill

**Image** draws a media picture as cover, contain, stretch or tile, with scroll (the speed is rounded to loop exactly). As a
generator it can also be a mask source, for example a painted luminance matte.

## Writing a visualizer

1. Write a `GenDef` ([src/gen/types.ts](../src/gen/types.ts)): `params` (a schema that becomes the inspector UI) and
   `draw(ctx, p, f)`.
2. `draw` draws in stage units (`f.W × f.H`) and reads `f.audio` (`bands`, `bars`, `scalar`, `wave`, `integral`) and `f.beat`.
3. Register it in [src/gen/registry.ts](../src/gen/registry.ts).

`draw` must be a pure function of time so that scrubbing and parallel rendering stay exact. A GLSL generator needs no code:
see [Shaders](shaders.md).
