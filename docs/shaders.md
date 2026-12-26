# Writing shaders

[Documentation](README.md) · [Effects](effects.md) · [Transitions](transitions.md) · [Generators](generators.md)

GLSL fragment shaders define generators, effects and transitions. They live in two places, in the same format:

- **Library**: `phantasma/shaders/`. Every project has these. Editing a library file changes every project that uses it.
  Copying it into the project's `shaders/` creates a variation.
- **Project**: `<project>/shaders/`.

## Folders

The sub-folder determines what a file is:

- `generators/`: a clip of its own that needs no source. Picked from **+ Generator → Shaders / Project**.
- `effects/`: an effect on a clip's picture. Picked from **Effects → + effect → Stylize / Project**.
- `transitions/`: the transition at a cut. Picked from the cut's panel → **Shaders ▾**.

A file outside those folders is classified by its `// @kind` line, or by what its code reads. The menus detect new files
while they are open and can create a file from a template.

The editor recompiles a shader on save.

- GLSL errors are drawn on a generator clip and shown for an effect or transition.
- An effect with errors passes the picture through. A transition with errors cross fades.
- A final render stops on a shader error ([Render](render.md#errors)).

## Library contents

- **Generators**: Nebula, Tunnel, Synth Grid, Spectrum Rings.
- **Effects**: Chromatic aberration, Cloud text, Film grain, Glitch, Glow, Handheld camera, Kaleidoscope, Lens blur,
  Material (PBR), Pixelate, Screen glare, VHS / CRT, VHS rewind, Vignette, Wave, Zoom blur.
- **Transitions**: Blur dissolve, Burn, Flash, Glitch cut, Iris, Pixelate, Push, Wipe, Zoom through.

The files in [shaders/](../shaders/) are examples. The templates used by the menus are `src/gen/*-template.frag`.

## Header lines

Header lines create inspector controls and injected uniforms. They are not declared in the code.

```glsl
// @name  Night window
// @desc  one line, shown as the tooltip in the menus
// @kind  effect                                  only needed outside the sub-folders (effect | generator | transition)
// @blend screen                                  blend mode of a new generator clip
// @travel                                        adds speed / drive / driveAmount params; uTravel runs on them
// @mipmaps                                       mipmaps on the input pictures, for textureLod blurs
// @tex   plate  dif1                wrap=clamp|repeat|mirror   → sampler2D t_plate, vec2 t_plate_size (media picker)
// @tex   env    optional=yes       wrap=repeat                → no picture needed: t_env_size is then (0, 0)
// @param speed  int    6  -24 24    group=Streaks hint="…"     → float u_speed   (keyframes + audio modulation work)
// @param tint   color  #ffd9b0                                 → vec4 u_tint
// @param on     bool   true                                    → float u_on (0/1)
// @param way    select left options=left,right,up              → float u_way (the option's index)
```

## Generator

A generator writes `outColor`.

## Effect

An effect reads the clip's picture with `src(uv)` (straight alpha).

```glsl
// @param split number 12 0 80
void main(){
  vec4 c = src(vUv);
  vec2 d = vec2(u_split * uPx, 0.0) / uRes;         // uPx = picture pixels per stage pixel
  outColor = vec4(src(vUv - d).r, c.g, src(vUv + d).b, c.a);
}
```

## Transition

A transition reads both clips with `from(uv)` and `to(uv)`, and the progress `uProgress` (0 → 1). Colours are premultiplied
by alpha, so `mix()` can be used directly. At 0 only `from` is shown, at 1 only `to`.

```glsl
// @param softness number 0.1 0.001 1
void main(){
  float edge = mix(-u_softness, 1.0 + u_softness, uProgress);
  outColor = mix(from(vUv), to(vUv), 1.0 - smoothstep(edge - u_softness, edge + u_softness, vUv.x));
}
```

## Available names

- `uRes`: size of the picture. `uPx`: picture pixels per stage pixel.
- Time and audio: `uTime`, `uTravel`, `uBeat`, `uPulse`, `uBar`, `uBass`, `uMid`, `uHigh`, `uRms`, `uOnset`, `uSpec[]`,
  `spec()`.
- Layer and tempo: `uLayerT`, `uFps`, `uBpm`, `uBeatPhase`, `uBarPhase`.
- Functions: `hash()`, `noise()`, `fbm()`, `luma()`, `screenB()`, `coverUV(uv, texSize)`.
- `vUv` and texture coordinates have their origin at the bottom left.

For seamless loops, all motion should be driven from `fract(uTime / loopSec)` with whole cycles per loop.
