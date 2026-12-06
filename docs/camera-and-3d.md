# Camera, 3D and character layers

[Documentation](README.md) · [Edit](edit.md)

## Camera

With no clip selected, the project inspector has a **Camera**: Pan X, Pan Y, Focus depth, Zoom, Roll.

- Every layer shifts by its **Parallax depth** (3D group) relative to the camera's **Focus depth** when Pan X is keyframed.
  Layers at the focus depth stay in place, layers behind it move with the camera and layers in front move against it.
- Full-frame layers should be scaled slightly above 1 so that their edges do not show during the shift.
- Camera keys are not shown in the dopesheet.

## Transform handles

**transform** in the transport bar (or **R**) draws a frame around the selected clip on the player.

![Transform handles on a lantern clip](screenshots/edit-transform.webp)

- Dragging inside the frame changes **Offset X/Y** (**Shift**: one axis; snaps back to 0).
- Dragging a corner changes **Scale**.
- Dragging the round knob changes **Rotation** (**Shift**: 15° steps).
- Dragging the target changes **Center X/Y** (the transform centre) while the picture stays in place. It snaps to the corners,
  edges and middle of the clip and the stage. Double-clicking returns it to the middle.

**Alt** or **⌘** disables snapping. The handles edit the ordinary layer settings. An animated setting is keyed at the
playhead, and auto-key applies. Moving a constant centre shifts the whole offset animation to compensate. When Scale or
Rotation are animated, the picture is unchanged only at the playhead.

The preview keeps its size. A handle whose corner is out of view slides toward the centre (blue). Ctrl/⌘ + wheel zooms out past
fit to show the whole frame of a clip. On generators with their own X and Y (text, shapes, lyrics, visualizers), moving drives
those settings (a small cross marks the position). Shape and radial generators have their own rotation and no rotation knob.

## 3D cards

Every layer can be turned in perspective as a flat card, without bending (*3D* group).

- **Tilt X°**, **Turn Y°**: rotation around the transform centre.
- **Depth Z**: distance toward or away from the camera.
- **Perspective**: camera distance.
- **Transform centre** (*Layer* group, **Center X/Y**; 0 is the left/top edge of the stage and 1 the right/bottom edge) is the
  point that Scale and Rotation hold still. It follows the offset.

Examples: a page hinged on its left edge uses Center X = 0 and Turn Y from 90 to 0. A pop-up hinged at the bottom uses
Center Y = 1 and Tilt X from −90 to 0. The far edge should recede (positive Turn Y for a left hinge, negative for a right
hinge), otherwise it swings behind the camera. Layers do not intersect in depth: each is flattened in stack order.

**Tint** (*Tint* group) is a colour matrix applied before the look filters. Modes: `multiply` (coloured light), `colorize`,
`fill` (flat colour, for haze or silhouettes), `add` (glow or flash). All are keyframeable.

## Skeleton layers

A rig animates a cut-out character. It consists of a sprite atlas and a file `rigs/<name>.rig.json` in the project. The file
holds bones (joint position and parent) and parts (an atlas crop placed in rig space, attached to a bone, in draw order). The
format is documented at the top of [src/gen/rig.ts](../src/gen/rig.ts).

- Added from **+ Generator → Skeletons**.
- The inspector has a *Bone* group for each bone (rotation around the joint, move, scale X/Y; children follow) and **Show
  bones**.
- **Assemble** (0 → 1) brings the parts in one after another (*Scatter*, *Scatter spin*, *Stagger*, optional `assembleOrder`).
- **Groove** bounces the character to the tempo map with the feet planted. *Angle°* (from vertical) and *Bounce* set the
  stretch, *Land squash* the squash on the beat, alternating left and right. *Phase (beats)* shifts the timing, *Every
  (beats)* sets the rate, *Snap* the arc shape and *Hop* lifts the whole body. Keyframing *Groove* (the master amount) starts
  and stops it.
- The rig file reloads when saved. Errors are shown in the inspector and stop a final render.

## Mesh deform

**+ Generator → Deform → Mesh deform** draws an image, or another layer, through a triangle mesh that can be bent and
keyframed. The **Source** is chosen in the *Mesh deform* panel of the inspector.

- **✎ Mesh**: a click adds a point, a drag moves it, Alt+click or right-click deletes it. Points along the part that bends and
  a row of pins along the part that stays. Triangles are rebuilt automatically. **▦ Auto mesh** places a grid over the
  opaque part of the image. Changing the mesh keeps existing animation (offsets are re-interpolated).
- **⤧ Animate**: dragging points keys the deform at the playhead. *Radius* moves neighbours with a soft falloff (0 moves single
  points). Keys appear in the dopesheet as *Mesh deform*. **◇ Rest key** keys the rest pose.
- *Placement* (fit, image scale, offset), *Body* (squash around the anchor, normally the feet) and *Groove* work as on skeleton
  layers.
- **⧉ Precompose → deform on top** adds a second mesh layer that takes this layer as source (`layer:<id>`, in stage space),
  for a deform over a deform. The original layer is switched off, still renders into the precomposition, and passes on its
  opacity, look, 3D, tint, parallax and fades.

The deform is stored as a keyframeable number vector (`vec:dx,dy,…`) that interpolates per component with the key's easing.
Rendering uses WebGL, with no seams between triangles.
