# Green screen

[Documentation](README.md) · [Effects](effects.md)

The **Green screen** effect (Effects → + effect → Key & blur) makes a screen colour transparent.

## Picking the colour

**Pick** shows the clip alone, as it enters the key. Clicking the screen on the player sets the colour. **Esc** cancels.
**Matte** shows the key as black and white.

![Matte view of a keyed lantern](screenshots/edit-matte.webp)

## Settings

- **Tolerance**: how far from the screen colour a pixel can be and still count as screen.
- **Softness**: the range over which the key fades into the subject.
  - Distance is measured in chroma, so shadows on the screen are keyed. A grey, black or white screen colour is keyed by
    brightness.
- **Despill**: removes the screen colour cast from the subject. For what it leaves, such as a reflection in glasses, add
  [Replace colour](effects.md#replace-colour) below it.
- **Edge expand** (positive grows, negative chokes) and **Feather**, in pixels of the original footage. Proxies give the same
  result.
- **Min area**: removes kept regions smaller than about N×N px (noise, tracking marks).
- **Fill holes**: closes small holes inside the subject.

All settings except the colour can be keyframed and audio-modulated. The key runs on the GPU and is identical in the editor,
the frame cache and the final render. Colour effects should be placed after the key.

![Keyed lantern over a workshop, and drifting over a harbour](screenshots/frames-greenscreen.webp)

In the demo project the lantern is a generated picture on a flat green background. The right frame uses tolerance 0.50,
softness 0.14 and despill 1.0.

## In morphs

- Each picture of a morph uses the key of its own clip (the first enabled one), so the key stays editable in the clip's
  inspector.
- The key is part of every layer's matte. Painted *keep* and *drop* regions multiply into it. *Drop* paint alone works as a
  garbage matte for the morph only. *Mesh from matte* builds a mesh around the subject without painting.
- Optical flow skips the keyed-out screen. After the key changes, the flow is marked out of date.
- Keyframed or modulated key settings are sampled once: the outgoing clip's as the transition starts, the incoming clip's as
  it ends.
- A layer can ignore the key (matte bar → *green screen*), for example a layer with its own background.
