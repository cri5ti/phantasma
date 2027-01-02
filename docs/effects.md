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
- **Copy effects to N selected** copies the stack to other clips. To keep clips the same from then on, use a
  [clip template](edit.md#clip-templates).

![Add effect menu](screenshots/edit-effects-menu.webp)

Menu groups:

- **Colour**: [Color correction](#colour-effects), [Replace colour](#replace-colour) (and [Match shot](#match-shot) to set them from another clip).
- **Key & blur**: Green screen, Edge blur.
- **Detail**: Sharpen, Compression artifacts.
- **Frame**: Cinematic bands.
- **Motion**: Motion track, Screen pin, Motion blur, Frame cadence.
- **Looks**: Teal & orange, Warm film, Cool night, Bleach bypass, Faded matte, Neon pop, Mono, Sepia.
- **Stylize**: Chromatic aberration, Cloud text, Film grain, Glitch, Glow, Handheld camera, Kaleidoscope, Lens blur,
  Material (PBR), Pixelate, Screen glare, VHS / CRT, VHS rewind, Vignette, Wave, Zoom blur.
- **Project**: effect shaders from the project's `shaders/effects/`.

![The inspector of a clip with the Film grain effect](screenshots/edit-effects-panel.webp)

## Copy and paste

This works the same for [sound effects](edit.md#audio-tracks), between clips, audio tracks and the DAW's tracks.

Effects and properties are copied as JSON on the system clipboard, so they can be pasted into other projects or edited in a
text editor.

- Effects: clicking an effect's header selects it (⌘/Ctrl adds, Shift selects a range). **⌘C**, select other clips, **⌘V**.
  Pasted effects are added after the existing ones. **Delete** removes the selected effects. Hand-written JSON such as
  `{"type": "color", "params": {"gExposure": 1}}`, or a list of such objects, can be pasted.
- Properties: ⌘/Ctrl-click property names to select them one at a time, Shift-click for a range, **⌘C**, then **⌘V** on other
  clips. Values, keyframes and modulation are copied. Properties the target clip does not have are skipped, and a missing
  effect is added to hold its settings. A note reports how many properties were applied. The track is not copied.

## Colour effects

**Color correction** is one effect with everything for grading a clip: wheels and a strip of numbers on top, and the same settings
as ordinary rows below, each with its keyframes, modulation and graph. Both change the same values. **Look…** sets a starting
point; it leaves the primary wheels alone, so a match or a correction made with them stays.

![The Color correction effect: numbers, the wheels Lift, Gamma, Gain and Offset with their boxes, and the same settings as rows below](screenshots/edit-color-correction.webp)

**The wheels.** **Primary** has the four that reach over most of the tones, **Log** the ones that stay in their own part of them.

| Wheel | What it changes |
|---|---|
| Lift | the dark end; white stays where it is |
| Gamma | the midtones; black and white stay where they are |
| Gain | the bright end; black stays where it is |
| Offset | the whole picture, dark to bright (on both tabs) |
| Shadow, Midtone, Highlight | only that part of the tones; **Low range** and **High range** say where the shadows end and the highlights begin |

- Drag anywhere on a wheel to push the colour that way. It is relative: a press alone changes nothing, and the same movement does
  less near the centre. **Shift** is 10× slower, **Alt+Shift** 100× slower.
- The strip under the wheel is its master: red, green and blue together. The white arc on the rim shows how far it is turned.
- The boxes are the master, red, green and blue: type, or drag them.
- Click a wheel, then the **arrow keys** push the colour in small steps (Shift ×10). Double-click removes the colour, and on the
  strip the master. ↺ resets the wheel.
- ◇ sets or removes a keyframe for the three channels at once. With **auto-key** on, a change sets one.

**The numbers**: exposure (stops), temperature, tint (green–magenta), contrast and its pivot, colour boost (raises muted colours,
leaves vivid ones and skin), shadows, highlights, saturation, hue. Double-click a name to reset it. Blacks, midtones and whites are
in the rows below, under **Tones**.

**The order** inside the effect is fixed: exposure and white balance, gain and offset, lift, gamma, contrast, then saturation and
hue, colour boost, and last the tones and the log wheels. For another order, add the effect twice.

**Amount** is how much of the whole correction applies, from none (0) to all of it (1): every setting goes part of the way from
neutral. Use it to soften a grade, or keyframe it to bring one in.

To judge a grade, [compare two frames](edit.md#compare-two-frames) and open the [scopes](edit.md#scopes).

Projects from before, with separate Color, Tones and Channels effects, open with Color correction in their place and look the same:
Channels' lift is now Offset, and the colours of Tones (split toning) are the log wheels. Effects that can't be joined without
changing the picture stay two.

Used alone, or after all pixel effects, a colour effect is drawn with the clip. Before a key, edge blur or shader the same
calculation runs there, in its place in the list. The result is the same in the editor, the frame cache and the final render.
A neutral setting has no effect.

## Match shot

Grades a clip to look like another one, like DaVinci's Shot Match: it sets a colour cast, black and white points, midtones
and saturation from a few frames of each clip.

- Select the clip (or several), press **Effects → Match shot**, then click the reference clip on the timeline (**Esc**
  cancels). Or select the clips *and* the reference, right-click the reference and choose **Match … to this shot**.
- **Match at cut** (the second button, or **Match … at the cut** in the right-click menu) judges the clips only by the frames
  where they meet: the last half second of the earlier clip against the first half second of the later one, whichever way
  round they are. The picture then carries on across the cut. The clips must touch (a gap of up to half a second, or an
  overlap); otherwise the clip is skipped. The grade is for the whole clip, so a long clip may drift elsewhere.
- The result lands in the clip's **Color correction** (gain, offset and gamma per channel, and saturation), added when missing.
  Its other primary wheels and balance settings are reset, so match first and then fine-tune. Tones, the log wheels and other
  effects stay as they are. One undo takes the match back. A toast reports how far apart the tones were before and after.
- The reference is taken as it is shown, with its own colour effects, so you can grade one shot by hand and match the rest
  to it. The clip being matched is taken as it comes from its file.
- Five frames spread over what each clip shows are compared (a picture: itself). Black bars and transparent areas are left
  out. Tones are matched by rank, not by position, so the shots do not need the same composition, but they should be of a
  similar scene: a shot of a sky matched to a shot of a room is pulled toward the room's colours.
- Works on footage and picture clips whose media is on disk.

To say yourself what should look the same, for example one jacket in two shots, use [Match areas](edit.md#match-areas).

## Replace colour

Changes one colour into another and keeps the light and shade: green glow that a key leaves on a face or in glasses, or the
colour of an object.

![A row of blue plastic seats, and the same picture with the blue replaced by red: the light and the scratches are as they were](screenshots/frames-recolour.webp)

- **Replace** and **With**: the two colours. **Pick** takes one from the player. Only the hue of the first counts. A grey as the
  second takes the colour out.
- **Selection** shows what is replaced, in white.
- **Amount**, **Keep saturation** (0: as colourful as the new colour, 1: as the pixel was) and **Match brightness** (0: every
  pixel keeps its brightness).
- **Hue range** and **Softness**: how far from the hue still counts, in degrees, and the fade after that.
- **Least colourful** leaves greys alone. **Most colourful** leaves vivid colours alone: lower it to change a faint glow and not
  a strong green in the same picture.
- **Only in an area**: an oval, set in parts of the clip's picture. Its place and size can be keyframed to follow something.

For glow left by a [Green screen](green-screen.md), put it below that effect in the list and lower the key's **Despill** if the
glow has turned from green to yellow. On a composition clip it needs *Precompose*.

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

## Compression artifacts

Makes the picture look heavily compressed, like a low-quality JPEG or a low-bitrate video. It does what the codec does
(8×8 blocks, a DCT, coefficients rounded to the quality's steps, colour at half resolution), so blocks, ringing around
edges, colour smear and banding follow the picture and shimmer as it moves. It works on each frame on its own: there are
no motion-prediction smears between frames.

- **Quality**: 1 to 100, as in JPEG. 100 is nearly untouched, 20 is clearly compressed, under 8 falls apart into blocks.
  Keyframe or audio-modulate it to break the picture up on a hit.
- **Block size**: 1 gives blocks of 8 stage pixels. Raise it for the look of low-resolution video blown up (at 4K, 2 or more
  is needed to see the blocks).
- **Half-res colour**: keeps colour at half resolution, as video does.

The place in the stack matters: grain or glow below it stays clean, above it gets compressed with the picture.

## Cinematic bands

Letterbox bars: the picture is cropped to a wider ratio such as 2.39:1 by bars above and below (or to a narrower one, with
bars at the sides). The bars are drawn over the clip's picture, so nothing is scaled: put the effect on a full-frame clip, or
on a precomposed composition clip to band everything under it. Effects below it in the stack (grain, glow) work on the picture
with its bands.

- **Aspect ratio**: width ÷ height of what stays visible. 2.39 scope, 2.35, 2.2 (70 mm), 2, 1.85 flat, 1.78 (16:9), 1.33 (4:3).
- **Amount**: how far the bands have closed in, 0 to 1. Key it to slide them in or out.
- **Position**: moves the visible window inside the picture; 0 is centred.
- **Colour**, **Opacity**: black and opaque by default; lower the opacity to let the picture show through.
- **Softness**: fades the inner edge of the bands over this many stage pixels.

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

## Screen glare

Library effect (Stylize) that makes a picture look like it is seen through glass: a window and a lamp reflected in the screen,
a veil of room light, smudges and dust. Put it on a clip that is shown on a screen, usually the one with
[Screen pin](#screen-pin). The glare is made in the clip's own picture and the pin places it afterwards, so the reflections
get the screen's perspective. Colours use a *screen* blend: the reflection is plain added light, so it shows on dark parts
and disappears on white ones.

It is a real reflection, not a stripe. Each pixel's view ray bounces off the glass and looks up a small room, so turning
the **Normal** makes the window slide, change shape and fade the way it does on a real screen.

- **Surface**: *Normal X / Y / Z* is the direction the glass faces in the camera's space (x right, y up, z toward the camera;
  any length). (0, 0, 1) faces the camera head-on. *Perspective* is the angle the screen spans from the camera: small is far
  and flat (the reflection is the same everywhere), large is close and wide (it changes across the glass). Key the normal
  while the camera moves or the screen turns.
- **Glass**: *Reflectivity* (0 anti-reflective, 0.5 plain glass: 4 % straight on and much more at a grazing angle),
  *Diffusion* (0 a mirror with sharp bars, 1 a matte coating: a soft glow), *Room brightness* (a window is far brighter than
  a monitor), *Smudges* and *Smudge size* (wipe marks that scatter light, so they show where the reflection falls),
  *Dust* and *Dust size* (specks and scratches that catch the light, with a small star on some), *Twinkle* (how much each
  speck flickers: it follows the clip's time, not the camera).
- **Window**: *Window* brightness, *Direction* and *Height* (where it is, seen from the screen), *Width*, *Height of window*,
  *Panes across* / *high* and *Bar thickness*.
- **Lamp**: a small round light with its *Direction*, *Height*, *Size* and *Lamp colour*.
- **Room**: *Walls and ceiling* (a dim veil, stronger when the glass faces up), *Window colour* (a cool sky or a warm sunset),
  and **Only on the picture** (off also lights transparent parts of the clip, as glass in front of what is behind it).

Smudges and dust stay fixed to the picture, so they move with the screen when it is pinned. The shader does not know where the
camera is: the normal is set by hand or keyframes (reading it from the Screen pin's tracked corners is not wired yet).

## Material (PBR)

Library effect (Stylize), a more general sibling of Screen glare: a physically based surface for any clip. It uses the same
**Normal** (x, y, z) and **Perspective**, and adds the things a material has:

- **Material**: *Base colour* (multiplies the picture, and tints a metal's reflection), *Metallic*, *Roughness*, *Specular*
  (reflectivity straight on, for non-metals), *Anisotropy* and *Grain angle* (a highlight stretched across the grain, as on
  brushed metal or satin). *Lit picture* chooses what the picture is: 0 is a light of its own (a screen; only reflections
  are added), 1 is paint or print lit by the key light and the environment. *Picture drives* lets the picture's brightness
  control roughness, metallic or reflectivity, so bright parts of a print can be glossy and dark ones matte.
- **Coat**: *Clear coat* and *Coat roughness*, a glossy layer on top (varnish, car paint).
- **Bump**: relief *from* the picture's brightness, or a texture: *grain*, *brushed*, *hammered*. *Strength* and *Size*.
- **Light**: one key light (*Direction*, *Height*, *Softness*, *Colour*, brightness) that makes the highlight, and *Ambient*.
- **Environment**: what the surface reflects. Pick a still image in **Environment picture**: *panorama* is a 360° picture
  (2:1, longitude 0 behind the camera); *picture* is an ordinary photo hanging behind the camera, spanning *Picture width*
  degrees; *none* (or no picture) is a soft studio sky with its own three colours. *Turn* and *Tilt* rotate it, *Exposure*
  scales it, *HDR boost* lets the brightest parts of an 8-bit picture (lamps, windows) reflect like real lights, and
  *Mirror left-right* flips it. Roughness blurs the reflection.
- **Output**: *Exposure*, *Amount* (mix with the untouched picture), *View* (final, the added reflection alone, or the
  normal as colour, to see what a bump does) and **Only on the picture**.

The environment picture is a still image (an image file in Media). To use a frame of footage, export it as a picture first.

## Lens blur

Library effect (Stylize): the shallow depth of field of a real lens. The blur is the thin-lens circle of confusion, so
focal length, aperture, sensor size and focus distance behave like the real things, and the blur grows on both sides of the
focus (more in front than behind). Footage has no depth of its own, so the depth comes from one of four sources. Pick it
with **Depth from** and use **Show** to check it: *depth* (white = near), *blur* (orange behind the focus, blue in front,
green sharp) and *focus* (the sharp zone lit green).

- **Lens**: *Focal length*, *Aperture (f/)*, *Sensor width*, *Focus distance* (metres; key it for a rack focus), *Blur
  amount* (multiplies the physics), *Largest blur* (a cap, stage px) and *Sharp tolerance* (a thin slice that stays crisp).
- **Focus**: **Autofocus on a point** reads the depth under *Point X / Y* (averaged over *Point size*) and focuses there.
  Key the point to move focus from one subject to another.
- **Depth**: *Nearest* and *Farthest* (metres) are what depth 0 and 1 stand for; *Spacing* is linear or inverse (1/distance,
  how depth maps are made). *Depth at start* / *end* choose the part of that range the source uses, *Depth curve* bends it,
  *Bright = near* sets which way brightness and maps run.
  - **ramp**: depth runs along a *Direction* (90° = away toward the top, a floor), with its *Middle* and *Length*.
  - **zone**: depth changes with the distance from *Centre X / Y*, out to *Radius* (*Width / height* makes it an oval).
  - **brightness**: the picture's own brightness is the depth, softened by *Brightness softness*. A quick cheat.
  - **map**: a depth picture picked in **Depth map** (white = near, like Depth Anything and MiDaS). It is a still image
    laid over the picture like *cover*, so it does not follow a moving clip.
- **Bokeh**: *Blades* (0 = round) with *Blade roundness* and *Rotate*; *Anamorphic squeeze* (tall ovals); *Bokeh profile*
  (creamy centre ← even → bright rim); *Donut hole* (mirror lens); *Cat's eye* (lemon shapes toward the corners); *Swirl*
  (bokeh stretched along circles or rays, as on Petzval and Helios lenses); *Colour fringing* (purple in front of the focus,
  green behind it).
- **Highlights**: bright points count more when blurred, so lights become bokeh balls. *Highlight threshold* and *gain*;
  *Blur in linear light* averages real light levels instead of gamma. Tiny lights (a few px) are smeared by *Sample
  smoothing* before they are measured: lower the threshold or the smoothing to catch them.
- **Quality**: *Samples* (32 draft, 128 clean), *Noise dither* (grain instead of banding), *Sample smoothing* (hides the gaps
  between taps; 0 is exact but speckled) and *Foreground bleed* (how far a near object's blur spreads over sharp things behind
  it; 0 is cheapest and leaves hard edges).

Without a depth map every source is a guess, so set *Depth from* to match the shot first, then dial the lens. Sharp parts of
the picture cost almost nothing; a large blur at 128+ samples is the expensive case.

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

## Screen pin

Puts a clip onto a flat screen (a monitor, laptop, phone or TV) that other footage shows while its camera moves. The
clip is laid onto the screen's four corners with the footage's perspective and follows every camera move, also when the
screen's edges leave the frame or are hidden by something in front of them. It works for any clip kind: footage, a picture,
a generator, a composition (a login animation, a UI mock-up, an HTML animation).

1. Add **Screen pin** to the overlay clip and choose the **Footage** that shows the screen (a footage clip of the same
   composition).
2. Move the playhead to a frame where the **whole** screen shows and press **Place corners**. Four handles appear on the
   player: drag them onto the corners of the screen's lit area. Soft or dark edges are fine: nudge them until the shape
   fits, you can fine-tune later.
3. Press **Track screen**. It runs in the background (the Jobs panel shows it): a few seconds of work per second of footage,
   only for the part of the footage the clip uses. When it is done the pin works; scrub or play to see it.
4. On a screen of one flat colour (green, blue, white), **Snap to edges** then puts the corners exactly on the screen's
   edges, so a rough placing is enough to start with.
5. If a corner is a little off, press **Place corners** again, on any frame, and drag it onto the real corner.

**What you place on a frame stays there.** Every frame you placed corners on is listed under the buttons (◆ goes to it, × forgets
it), and neither a track nor a change on another frame moves it. What a placing differs from the track by holds in the screen's own
plane, through every camera move; between two placed frames one passes into the other. **Track again** starts from all of them.

The pinned clip is drawn as it always is (its own scale, fit, effects and masks) and the **whole stage rectangle** is then
laid onto the screen: a 16:9 clip on a 16:9 screen fills it exactly. Use the clip's own Scale and Offset to fit a different
shape. Opacity, blend mode, fades and masks work as on any clip, and a Motion blur effect includes the screen's movement.

How it tracks depends on what the screen shows.

A screen of **one flat colour** that stands out from its frame has nothing inside it to follow, so its four edges are measured on
every frame, to a fraction of a pixel, also when they are out of focus. An edge that is hidden (somebody in front of it) or out of
the picture is worked out from the other three and the screen's shape, learned from the frames where all of it shows. With fewer
than three edges, points on the frame around the screen help.

On **any other screen**, a grid of points on its plane (the screen, a **Margin** of bezel or casing around it and, with
**Below**, more of the same flat surface under it) is followed by [CoTracker3](https://github.com/facebookresearch/co-tracker),
and a homography is fitted to the points that agree on each frame. The screen's corners come out of that fit, so they
exist even when they are off-screen. This is why the track holds when the screen is partly out of frame, as long as enough of
the flat surface still shows: on a monitor, raise **Below** to take in the chin, which is on the same plane as the glass.

The pin is on the footage frame that is on screen, also when the footage has another frame rate than the project.

- **Margin / Below**: what is followed with the screen, where points are followed. Used the next time you track. Keep them on the screen's own plane:
  a desk or a keyboard moves differently and would pull the fit away.
- **Smooth**: averages the track over that many frames either side. 0 is as measured.
- **Grow**: grows or shrinks the pinned picture about the middle of the screen (to cover or tuck under a bezel edge).
- If the footage clip is flipped, the pinned clip is not: it still reads the right way round.

Limits: the screen has to be flat. A screen that is out of frame for a long stretch, or covered, can only be followed
through the other flat parts of the same object that still show; with none left the corners drift. Reflections and glare
across most of the glass confuse the points, and the content of the screen itself is not used when it changes. The clip is
not clipped to the screen shape, so a clip larger than the stage spills out of it.

Needs a local Python environment, `.venv-track` (setup at the top of [analyze/track_screen.py](../analyze/track_screen.py)).
The first track that needs points downloads the CoTracker3 weights (about 100 MB). The result is stored in `_phantasma/analysis/screen/`.
Agents use `edit_pin_screen`.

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

A composition clip is normally put together by the page, so only colour effects, Motion track and Screen pin work on it. Tick
**Precompose** in the clip's Composition properties to draw the composition's clips onto one picture first (the size of the
frame, bottom to top, with each clip's blend mode and opacity), and then run the clip's effects on it like on footage: green
screen, edge blur, motion blur, shader effects. The clip's transform, masks, colour and fade then place that picture.

- Precomposing costs more per frame; leave it off when only colour effects are needed.
- Anything inside is drawn as the page shows it, except the 3D turns of the clips inside, which are drawn flat. Nested
  compositions, morphs, shader transitions and footage all work inside.
- The picture is the size of the parent's frame, so a composition clip scaled well above 100% is a little soft.
- Effects already on the clip start working when the box is ticked.

## Limits

- Composition clips accept colour effects, Motion track and Screen pin only, until they are precomposed.
- During a morph transition, the incoming clip's effects apply to the morphed picture, and each picture keeps the green
  screen of its own clip. An edge blur cannot extend past the morph's pictures, so its fill is disabled for the length of the
  morph.
