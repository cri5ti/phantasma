# Transitions

[Documentation](README.md) · [Edit](edit.md)

A cut is the point where two clips meet or overlap on a track. Clicking a cut, or **Transition in / out** in a clip's
inspector, opens the transition panel.

![Transition panel for a burn cut](screenshots/edit-transition-panel.webp)

## Types

- **Cross fade**: the default.
- **Smooth cut**: hides a jump cut, a cut inside one continuous shot (a take with a piece removed). Instead of fading,
  it moves the picture: the optical flow between the two frames on screen carries the outgoing picture towards the
  incoming one while the incoming one moves into place, and the two dissolve. Where the pictures already agree it is a
  plain cross fade. Details below.
- **Morph**: warps one picture into the other along matching points ([Morphing](morphing.md)).
- **Shaders ▾**: GLSL transitions. The library contains Blur dissolve, Burn, Flash, Glitch cut, Iris, Pixelate, Push, Wipe
  and Zoom through. Project transitions are added from `shaders/transitions/` ([Shaders](shaders.md)).

A cut that touches a composition clip cross fades, because compositions have no picture of their own to hand to a shader.

## Smooth cut

Works for any two clips that have pictures (footage, images, generators), best when the subject sits in a similar place
on both sides of the cut. The flow is estimated on the graphics card for every frame of the transition, so nothing has
to be analysed beforehand and the preview and the render agree. A browser without float render targets, and cuts that
touch a composition clip, cross fade instead.

![The transition panel for a smooth cut: length, before and after the cut, alignment, easing, warp and smoothness](screenshots/edit-smooth-cut.webp)

- **Length**: short. A new smooth cut starts at 0.3 s (0.15 s each side), 0.2–0.5 s usually hides a jump best. The
  outgoing clip plays on past the cut and the incoming one starts early, so both need that much footage as handles.
- **Warp**: how much of the motion is followed. 0 is a plain cross fade.
- **Smoothness**: higher moves the picture more as one piece and is steadier; lower follows fine detail and may wobble.
  Raise it when edges swim.
- **Quality**: resolution and effort of the motion estimate (fast / normal / best). More is not always better: if the
  result wobbles, raise **Smoothness** instead.
- Large moves (a person who walked across the frame) and things that appear or vanish are beyond a flow: they ghost, as
  in any optical-flow transition.

## Timing

- **Total**: the length of the transition.
- **Before cut**, **After cut**: the length on each side, in seconds or as a share of the clip.
- **Cut at**: the time of the cut.
- **Align**: **ends at cut**, **centred**, **starts at cut**.
- On the timeline the band is dragged to move the cut. Dragging its ends changes each side (**Shift**: both sides,
  **Alt**: no snapping).
- **Apply to all cuts** copies the current transition to every cut.

## Settings

Shader transitions list their own parameters, plus **Easing**, under the duration. The values are fixed for the length of the
cut.

Each clip enters the shader as it looks on its own, with placement, effects, tint, look, opacity, fades and masks applied.
The result uses the blend mode of the incoming clip. 3D turns (tilt, turn, depth) are ignored for the length of the
transition.

## Example

Three cuts of the demo project use shaders (burn at 0:15, flash at 0:40, wipe at 1:12), four are cross fades and one is a
morph.

![Burn, flash and wipe transitions](screenshots/frames-transitions.webp)
