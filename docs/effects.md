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

- **Colour**: Color, Tones, Channels (and [Match shot](#match-shot) to set them from another clip).
- **Key & blur**: Green screen, Edge blur.
- **Detail**: Sharpen.
- **Motion**: Motion track, Motion blur, Frame cadence.
- **Looks**: Teal & orange, Warm film, Cool night, Bleach bypass, Faded matte, Neon pop, Mono, Sepia.
- **Stylize**: Chromatic aberration, Cloud text, Film grain, Glitch, Glow, Handheld camera, Kaleidoscope, Pixelate, VHS / CRT,
  VHS rewind, Vignette, Wave, Zoom blur.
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
same calculation runs on the GPU. Reordering changes only the order. The result is identical in the editor, the frame cache
and the final render. A neutral setting has no effect.

## Match shot

Grades a clip to look like another one, like DaVinci's Shot Match: it sets a colour cast, black and white points, midtones
and saturation from a few frames of each clip.

- Select the clip (or several), press **Effects → Match shot**, then click the reference clip on the timeline (**Esc**
  cancels). Or select the clips *and* the reference, right-click the reference and choose **Match … to this shot**.
- **Match at cut** (the second button, or **Match … at the cut** in the right-click menu) judges the clips only by the frames
  where they meet: the last half second of the earlier clip against the first half second of the later one, whichever way
  round they are. The picture then carries on across the cut. The clips must touch (a gap of up to half a second, or an
  overlap); otherwise the clip is skipped. The grade is for the whole clip, so a long clip may drift elsewhere.
- The result lands in the clip's **Channels** effect (gain, lift and gamma per channel) and the saturation of its **Color**
  effect, added where missing. Their other settings are reset, so match first and then fine-tune. Other effects, such as
  Tones, stay as they are. One undo takes the match back. A toast reports how far apart the tones were before and after.
- The reference is taken as it is shown, with its own colour effects, so you can grade one shot by hand and match the rest
  to it. The clip being matched is taken as it comes from its file.
- Five frames spread over what each clip shows are compared (a picture: itself). Black bars and transparent areas are left
  out. Tones are matched by rank, not by position, so the shots do not need the same composition, but they should be of a
  similar scene: a shot of a sky matched to a shot of a room is pulled toward the room's colours.
- Works on footage and picture clips whose media is on disk.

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

## Sharpen

An unsharp mask for footage that is shown larger than it is, such as 720p on a 4K canvas. It is a step of the effect stack
like any other: effects above it work on the footage's own pixels, and at its place the picture is enlarged to the size it is
shown at (with the project's **Scaling**) and sharpened there. Effects below it, such as Film grain or Glow, then run on the
sharpened picture at the frame's resolution. So **Film grain above Sharpen** gets sharpened with the picture, and **Film grain
below Sharpen** stays untouched, with grain as fine as the output's pixels. On a composition clip it needs *Precompose*, like
other pixel effects.

- **Amount**: how much detail is added back. 0.3 is subtle, 0.8 clear, above 1.5 crunchy.
- **Radius**: the size of the detail it works on, in stage pixels. About 1 for fine texture, 2–3 for the edges of 720p footage
  enlarged to 4K.
- **Noise floor**: detail weaker than this is left alone, so grain and compression blocks are not sharpened along with the picture.
- **Halo limit**: 0 lets edges overshoot into bright and dark outlines, 1 never takes a pixel past the range of its
  surroundings, which steepens edges without halos.
- **Luma only**: sharpen brightness only, so no colour fringes appear along edges.

For footage that is enlarged, start with the project's **Scaling** setting (see [Scaling](edit.md#scaling)) and add
Sharpen on top of it.

## Motion blur

A camera shutter for clips that move. The clip's position, scale, rotation and 3D turns are sampled at several moments
while the shutter is open and the picture is averaged over them. Keyframes, audio modulation, **Motion track** effects and
the project camera (Pan, Zoom, Roll) are all in what moves, so a tracked clip gets the blur of the track, and a camera move
blurs every clip that has the effect. A clip that does not move shows no blur and is drawn as without the effect.

- **Shutter angle**: how long the shutter is open, as part of a frame time. 180 (default) is the film look, 360 the whole
  frame time. Keyframe it to push the blur up for a whip pan.
- **Shutter shift**: when it opens. 0 is centred on the frame; negative trails behind, positive leads.
- **Max samples**: most moments sampled. Fewer are used when the motion is small (about 1 sample per px of travel); long
  blurs may need more.
- **Project camera**: also blur the camera's moves. Off, the clip blurs only by its own movement and the camera is held at
  the frame's moment.

Works on footage, images and generators. Only the placement is blurred, not movement inside the picture (a generator that
animates itself, footage with a moving subject), and a generator with Trails is not blurred. A composition is blurred once
it is [precomposed](#precomposed-compositions), which is how to blur a composition that has a morph inside; a morph
transition itself is not blurred: put the effect on the composition around it. The blur is applied after all of the
clip's other effects, wherever it sits in the list. A mask is applied after the blur, so its edge stays sharp.

## Frame cadence

Holds source pictures at a lower frame rate and averages samples of their motion over a virtual shutter. Add it to a video
clip or enable **Precompose** on a composition clip and add it there to sample motion inside the composition. It runs
before the clip's other pixel effects. The project frame rate and audio stay as they are.

- **Target FPS** sets the rate of the held pictures. The default is 24.
- **Shutter angle** sets the exposure length. 180° uses half the target frame interval. Set it to 0° for sharp held pictures.
- **Shutter shift** biases the exposure toward earlier or later moments.
- **Shutter curve** weights the samples uniformly or favours the middle with a triangle or cosine curve.
- **Shutter samples** sets how many times the source is sampled per exposure. Higher values cost more, especially on
  precompositions. Preview reads high-frame-rate footage from the source when its regular proxy would lose frames.
- **Frame blend (%)** eases into the next held picture over that portion of each frame interval. Leave it at 0 for hard
  frame steps.

The default 24 FPS and 180° shutter are a starting point for high-frame-rate footage. Shorten the shutter if fast movement
or a cut inside a precomposition produces visible double images.

## Handheld camera

Library effect (Stylize) that moves footage or a generator as if filmed by hand. The motion depends only on time and the
settings, so the editor and the render match.

- **Shake**: *Amount* scales all travel, *Speed* sets the tempo of the motion, *Seed* selects another take. Clips with the
  same settings and seed move identically, so the motion continues across a cut.
- **Travel**: maximum movement sideways, up and down, in roll, in and out, and in perspective.
- **Character**: amount of each kind of motion: *Sway* (slow drift), *Tremor* (hand jitter), *Jolts* (random knocks), *Walking*
  (footsteps), *Beat kick* (a knock on each beat). Rates are fixed per clip.
- **Lens**: *Shutter angle* (motion blur: how long the shutter is open as part of a frame time; 180 is a film look, 360 the
  whole frame, 0 is off; up to 3600 for a blur of ten frames of shake), *Blur amount* (multiplies how far the picture
  travels while the shutter is open, without changing the shake or its timing: 1 is as filmed, 4 is four times the streak),
  *Shutter shift* (when it opens: negative trails behind the frame's moment, positive leads), *Max samples* (most moments
  averaged, up to 256; fewer are used when the shake is small, and past the limit the blur turns to fine grain instead of
  ghost copies — long or amplified blurs need more, and render slower), *Rolling shutter* (skew and wobble on fast moves).
  A long shutter follows the shake's real path (more poses are sampled as it spans more of the motion). Blur amount above
  about 1 can pull the picture past its edges, which *Edges* then fills; Auto crop does not account for it.
- **Frame**: *Auto crop* zooms in until no edge shows. It follows *Amount*, so a modulated amount also modulates the zoom. For
  a fixed framing, turn it off and set *Extra crop*. *Edges* sets what is drawn when the picture runs out.

## Motion track

Add **Motion track** to the overlay layer and select its **Footage**. On a clear frame, choose **Trace outline**
and click points in order around the target. Click the first point to close the outline and key that frame.

Scrub to another frame and drag individual points onto the edge. Drag inside the outline to move all its points.
Each edit keys the complete outline at the playhead. **Key this frame** pins the displayed outline.
The numbered diamonds jump to the authored frames. The dopesheet shows them under **Outline points**.
Untick **Show outline on player** to hide the outline while you are not editing it (remembered between sessions).

**Refit between keys** follows the colour changes across the drawn edges. Between two keys it fits from both ends.
Before the first key and after the last it follows from the nearest key. **Passes** controls the number of sweeps.
Manual outlines live in the project. Fitted samples live in a separate analysis file. You can keep editing points
during a fit and refit again to incorporate those edits.

**Smooth** averages the fitted track over that many frames either side (nearer frames count more, doubtful ones less),
so a few bad frames are pulled toward their neighbours. 0 follows the fit as measured. Drawn keys stay exactly where you
put them, and too much smoothing rounds off quick moves.

A new follower pins its centre to the outline and follows its scale and turn. **Offset X/Y** and **Scale** adjust
the attached layer. In older projects, **Edit points** converts the saved manual poses to editable point outlines.

## Shader effects

Chromatic aberration, Cloud text, Film grain, Glitch, Glow, Kaleidoscope, Pixelate, VHS / CRT, VHS rewind, Vignette, Wave and Zoom blur
are GLSL files in the library. Project effects are listed under **Project**. See [Shaders](shaders.md).

### VHS rewind

A tape being rewound: tracking-noise bands sweep up the picture, the lines inside them are thrown sideways, and short white
dropouts flash on single lines. Now and then the picture slips up with a black sync bar, the bottom strip is dragged sideways
(head switching) and the colours smear and wash out. Like Glitch it can run all the time or only in bursts on the beat. All
sizes are in stage pixels.

- **Amount**, **Only on beats**: overall strength, and how much of it follows the beat.
- **Bands**: *Noise bands* (how many), *Sweep speed*, *Tear* (how far lines inside a band are thrown), *Static*.
- **Tape**: *Smear* (colour smear), *Dropouts*, *Vertical slip*, *Head switching*, *Washed colour*.

### Cloud text

Turns text into drifting cloud. It is made for the Lyrics generator and other text clips: the letters become soft, billowing
puffs that sway on slow, smooth curves, with fog around them and wisps trailing down the wind. The letters' own shapes stay
readable. All sizes are in stage pixels.

- **Flow**: *Sway* (how far the letters drift), *Curve size* (bigger is smoother and wider), *Ripple* (a slow wave rolling
  along the line), *Flow speed* (how fast the curves change), *Wind* and *Wind direction* (the drift of the puffs and the way
  the wisps trail), *Bass boost* (the bass makes the sway bigger).
- **Cloud**: *Softness* (blur of the letters' body), *Billow* (how much the puffs bulge out of and bite into the letters),
  *Puff size*, *Feather* (softness of the puffs' edges).
- **Fog**: *Fog* and *Fog size* (the haze around the words), *Wisps* and *Wisp length*.
- **Look**: *Light* and *Shadow* colours (lit tops, shadowed undersides, by *Shading*), *Text colour* (0 uses the Light and
  Shadow colours, 1 the text's own), *Crisp core* (a little of the sharp letters, for legibility), *Mix*.

The cloud and fog spread around the letters, so the clip should have room around its text. With the Lyrics generator that is
the whole frame.

## Precomposed compositions

A composition clip is normally put together by the page, so only colour effects and Motion track work on it. Tick
**Precompose** in the clip's Composition properties to draw the composition's clips onto one picture first (the size of the
frame, bottom to top, with each clip's blend mode and opacity), and then run the clip's effects on it like on footage: green
screen, edge blur, motion blur, shader effects. The clip's transform, masks, colour and fade then place that picture.

- Precomposing costs more per frame; leave it off when only colour effects are needed.
- Anything inside is drawn as the page shows it, except the 3D turns of the clips inside, which are drawn flat. Nested
  compositions, morphs, shader transitions and footage all work inside.
- The picture is the size of the parent's frame, so a composition clip scaled well above 100% is a little soft.
- Effects already on the clip start working when the box is ticked.

## Limits

- Composition clips accept colour effects and Motion track only, until they are precomposed.
- During a morph transition, the incoming clip's effects apply to the morphed picture, and each picture keeps the green
  screen of its own clip. An edge blur cannot extend past the morph's pictures, so its fill is disabled for the length of the
  morph.
