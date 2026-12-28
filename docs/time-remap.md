# Time remapping

[Documentation](README.md) · [Edit](edit.md)

Video and composition clips can change speed over time. The settings are in the **Timing** section of the inspector, under Fade out (loop and hold are there too); speed and in-point are in
the **Media** section of a video clip or the **Composition** section of a composition clip.

## Constant speed

- **Speed** sets a constant rate.
- **Clip in** is the in-point in the source.
- **Loop** restarts the clip from its in-point after the end of the footage. With loop off, **Hold last frame** keeps the
  last picture. With both off, the clip cannot be stretched past its footage, and a clip that already runs past it shows
  nothing there.
- Trimming snaps to where the footage starts or ends before it snaps to anything else (**Alt** disables snapping).

## Time remap

The **Time remap** checkbox adds a keyframed **Time** setting: the source second that is shown at each moment.

- Keys are placed on the composition clock and move with the clip.
- The slope of the curve sets the speed: steeper is faster, level is a hold, falling plays backwards. Easings shape the ramps.
- In-point and speed are hidden while time remap is on. Past the end of the source, a looping clip restarts and any other
  clip holds the last frame.
- A speed bar along the clip's lower edge labels each stretch, for example `25% · hold · (75%)`. Brackets mark backward
  playback. The colour follows the easing. A taller track row (Alt + scroll) shows the labels.

![Time rows in the dopesheet and the time curve in the graph](screenshots/edit-remap.webp)

The street clip of the demo project plays forward, holds, plays back briefly and continues. The curve has five keys on
`Time`.

## Optical flow

**Optical flow** in the *Timing* section, under the Time remap rows, then **Compute flow**, creates interpolated frames (×2, ×4, ×8), so slowed clips play
smoothly. Only the source seconds that the timeline uses are computed (the span of every flow-enabled clip of that
footage, ±0.5 s). Trimming outside that span plays the original frames until the flow is computed again (the clip shows ≈?
and the render warns). With time remap, the computed range is what the curve reaches and the factor comes from its slowest
motion.

- **Engine** (in *Settings*):
  - **Apple** (default): macOS's own frame-rate conversion (VideoToolbox, macOS 15.4+), on the GPU and Neural Engine.
    About 0.1 s per source frame at ×4 for 720p, encoding included. On our test footage it rebuilt left-out frames
    better than RAFT at its finest settings. Its only setting is *Mode* (normal or quality). The small helper it runs
    is compiled on first use with the Xcode command line tools.
  - **RAFT**: optical flow plus our own in-between builder, with every setting (flow size, iterations, occlusion…). From
    0.3 s per source frame (Balanced) to several seconds (Max).
- The flow is stored in `derived/optical-flow/`. Both engines need the `.venv-flow` environment ([Getting started](getting-started.md#local-ai-tools)).

> [!NOTE]
> In the editor, reverse playback and speeds under 1/16× play by seeking, so they can look less smooth than in the render.
