# Effects

[Documentation](README.md) · [Edit](edit.md)

Effects change the picture of a clip.

## Adding and ordering

- Inspector → **Effects → + effect**, or right-click a clip → **Add effect…** (several clips selected: added to all). The menu
  filters while typing and **Enter** adds the first match.
- A clip can have any number of effects, including the same effect more than once.
- Effects apply to the clip's own picture from the top of the list down, before the clip's transform, tint, look and masks.
- Arrows reorder. The tickbox switches an effect off. Clips with effects show **fx** on the timeline.
- Every setting can be keyframed and audio-modulated, with its own dopesheet and graph rows.
- **Copy effects to N selected** copies the stack to other clips.

![Add effect menu](screenshots/edit-effects-menu.webp)

Menu groups:

- **Colour**: Color, Tones, Channels.
- **Key & blur**: Green screen, Edge blur.
- **Looks**: Teal & orange, Warm film, Cool night, Bleach bypass, Faded matte, Neon pop, Mono, Sepia.
- **Stylize**: Chromatic aberration, Film grain, Glitch, Glow, Handheld camera, Kaleidoscope, Pixelate, VHS / CRT, Vignette,
  Wave, Zoom blur.
- **Project**: effect shaders from the project's `shaders/effects/`.

![Effects section of a clip with the Glow effect](screenshots/edit-effects-panel.webp)

## Copy and paste

Effects and properties are copied as JSON on the system clipboard, so they can be pasted into other projects or edited in a
text editor.

- Effects: clicking an effect's header selects it (⌘/Ctrl adds, Shift selects a range). **⌘C**, select other clips, **⌘V**.
  Pasted effects are added after the existing ones. **Delete** removes the selected effects. Hand-written JSON such as
  `{"type": "color", "params": {"gExposure": 1}}`, or a list of such objects, can be pasted.
- Properties: ⌘/Ctrl-click property names to select them one at a time, Shift-click for a range, **⌘C**, then **⌘V** on other
  clips. Values, keyframes and modulation are copied. Properties the target clip does not have are skipped, and a missing
  effect is added to hold its settings. A note reports how many properties were applied. The track is not copied.

## Colour effects

All three are keyframeable and audio-modulatable. **Look…** adds a Color and Tones pair as a starting point.

- **Color**: exposure (stops), temperature, tint (green–magenta), contrast (S-curve around a pivot), saturation, vibrance
  (raises muted colours, leaves vivid colours and skin), hue rotation.
- **Tones**: blacks, shadows, midtones, highlights, whites. A colour and amount can be pushed into shadows, midtones and
  highlights (split toning). A balance control moves the shadow/highlight split.
- **Channels**: gain, lift and gamma for red, green and blue.

Used alone, or after all pixel effects, colour effects run as an SVG filter on the clip. Before a key, edge blur or shader the
same calculation runs on the GPU. Reordering changes only the order. The result is identical in the editor, the preview cache
and the final render. A neutral setting has no effect.

## Edge blur

Continues the picture past its edges and blurs it, ramping from sharp inside to fully blurred outside. On a clip that does
not fill the frame (a portrait video with fit *contain*, or a scaled or moved clip) the continuation fills the remaining area.

- **Blur**: size of the blur.
- **Edge blend**: width of the ramp on each side of the edge. 0 is a hard edge.
- **Reach**: distance past the picture before the continuation fades out. The maximum value fills the frame.
- **Continue as**: *mirror* (default), *stretch* (edge pixels extended) or *zoom* (enlarged copy behind).
- **Bleed brightness**, **Bleed saturation**.
- **Under see-through**: also continues into transparent areas, for example as a halo around a keyed subject. The effect goes
  after the key in the stack.

Sizes are in stage pixels. On generator clips the picture already fills the stage, so the effect softens the frame edges and
fills transparent areas.

## Handheld camera

Library effect (Stylize) that moves footage or a generator as if filmed by hand. The motion depends only on time and the
settings, so the editor and the render match.

- **Shake**: *Amount* scales all travel, *Speed* sets the tempo of the motion, *Seed* selects another take. Clips with the
  same settings and seed move identically, so the motion continues across a cut.
- **Travel**: maximum movement sideways, up and down, in roll, in and out, and in perspective.
- **Character**: amount of each kind of motion: *Sway* (slow drift), *Tremor* (hand jitter), *Jolts* (random knocks), *Walking*
  (footsteps), *Beat kick* (a knock on each beat). Rates are fixed per clip.
- **Lens**: *Shutter angle* (motion blur; 180 is a film look, 0 is off), *Rolling shutter* (skew and wobble on fast moves).
- **Frame**: *Auto crop* zooms in until no edge shows. It follows *Amount*, so a modulated amount also modulates the zoom. For
  a fixed framing, turn it off and set *Extra crop*. *Edges* sets what is drawn when the picture runs out.

## Shader effects

Chromatic aberration, Film grain, Glitch, Glow, Kaleidoscope, Pixelate, VHS / CRT, Vignette, Wave and Zoom blur are GLSL
files in the library. Project effects are listed under **Project**. See [Shaders](shaders.md).

## Limits

- Composition clips accept colour effects only. Other effects go on the clips inside the composition.
- During a morph transition, the incoming clip's effects apply to the morphed picture, and each picture keeps the green
  screen of its own clip. An edge blur cannot extend past the morph's pictures, so its fill is disabled for the length of the
  morph.
