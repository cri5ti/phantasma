# Transitions

[Documentation](README.md) · [Edit](edit.md)

A cut is the point where two clips meet or overlap on a track. Clicking a cut, or **Transition in / out** in a clip's
inspector, opens the transition panel.

![Transition panel for a burn cut](screenshots/edit-transition-panel.webp)

## Types

- **Cross fade**: the default.
- **Morph**: warps one picture into the other along matching points ([Morphing](morphing.md)).
- **Shaders ▾**: GLSL transitions. The library contains Blur dissolve, Burn, Flash, Glitch cut, Iris, Pixelate, Push, Wipe
  and Zoom through. Project transitions are added from `shaders/transitions/` ([Shaders](shaders.md)).

A cut that touches a composition clip cross fades, because compositions have no picture of their own to hand to a shader.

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
