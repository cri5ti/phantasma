# Animation

[Documentation](README.md) · [Edit](edit.md)

Most clip, effect and generator settings can be keyframed and modulated by the audio.

## Keyframes

- The ◇ button next to a value adds a key at the playhead.
- With **auto-key** on (**A**), changing a value creates a key at the playhead.
- Keys use absolute song time. Copy and paste (**⌘C**, **⌘V**) uses times relative to the clip start.
- Interpolation is set per key by its easing.

## Dopesheet

The ▸ button on a track head expands one row per animated setting of the clips on that track, including masks. The diamond menu in the
timeline toolbar picks what is shown: diamonds on the **Selected clips** (normal), **All keyframes** on every clip, the
**Selected property** (the row last clicked in Properties, on every clip that has it) or **Expand all rows**.

- Clicking a key selects it and moves the playhead to it. Shift-click and Ctrl-click add keys to the selection, across
  clips and tracks, in the rows and on the clips' own diamonds. With **All keyframes** or **Selected property**, drag
  across the lower half of the clips to box-select their diamonds (the upper half still moves a clip). Dragging on
  a track box-selects. A box dragged over the clip lanes selects the clips it touches and the keys of any open key rows it
  touches, so keys from several rows can be moved, eased or deleted together.
- Dragging a key moves the whole selection. It snaps to the other keyframes on screen (then to clip edges, beats and the
  rest), with a thin line where it does; **Alt** disables snapping. The playhead stays where it is. **Delete** removes keys.
- Clicking a track name selects all its keys.
- Right-click opens the easing menu. The key shape shows the easing: square for hold, circle for bezier.

## Graph view

The curve button in the timeline toolbar swaps the track rows for one graph. The list on the left has every keyframed
property, by track; each one's curve button puts it in the graph or takes it out.
The graph view keeps its own choice, apart from the graphs under the tracks.

**Auto fit** (the toolbar button next to it, on by default) makes the values in view fill the height, so panning and zooming
in time may rescale them. Curves of the same property share a scale; different properties each fill the height (right-click →
**One value axis for all**). **Alt** + drag on empty space, or Alt + scroll, stretches the values by hand and turns it off;
plain scroll then moves them up and down.

## Graph

The curve button on a keyframe row, or next to a number's name in the inspector, draws the setting as a curve under the
track.

![Time curve in the graph under the dopesheet rows of a track](screenshots/edit-remap.webp)

- Dragging a key changes time and value (**Shift** locks one axis, **Alt** duplicates).
- Dragging a handle of a selected key changes its tangent (**Alt**: that side only, **Shift**: level).
- Double-click adds a key. Dragging on empty space box-selects. Right-click opens easings and handles.
- Alt + scroll over the graph changes its height. Each curve fills the height, or all curves share one value axis (ruler
  button).
- Audio and beat modulation is not drawn.

## Easings

- Linear, Ease in-out, Ease in, Ease out, Expo in, Expo out, Back in, Back out.
- **Hold** keeps the value of the key until the next key. **Hold next** jumps to the next key's value immediately.
- **Bezier**: a smooth curve through the keys. Handles can be automatic, aligned, free or flat (right-click keys →
  **Curve through the keys**). Automatic handles pass through a key without a kink, level out at peaks and troughs without
  overshoot, and continue at the speed of a neighbouring segment that uses another easing.
- Colours and mesh deforms follow the automatic curve per component.

## Audio modulation

A numeric setting can follow the music instead of, or in addition to, keyframes. Each modulation has:

- a source: `rms` (loudness), `bass`, `mid`, `high`, `onset`, `centroid`, `beat`, `bar`, `lfo`, `sectionProgress`,
  `layerProgress`;
- an amount;
- a release (how slowly the value falls);
- a curve and an optional gate.

In the demo project the spectrum clip's `opacity` follows `bass`.

The parameter encoding is described in [Files and formats](files.md#parameters).
