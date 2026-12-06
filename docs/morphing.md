# Morphing

[Documentation](README.md) · [Edit](edit.md) · [Transitions](transitions.md)

A morph is a transition between two picture clips. Matching points are placed on both pictures. The pixels move along the mesh
between those positions while the pictures dissolve. With no points the result is a plain dissolve. Design notes:
[design/morph.md](../design/morph.md).

![Five frames of a moon turning into a lantern](screenshots/frames-morph.webp)

## Creating a morph

1. Place two picture clips on a track so that they meet or overlap.
2. Click the cut and select **Morph** in the transition panel.
3. Press **Edit morph…**.

The transition panel keeps the duration, easing and the shared-mesh name.

![Transition panel with Morph selected](screenshots/edit-morph-transition.webp)

## Morph editor

![Morph editor with picture A, picture B and the blended result](screenshots/morph-editor.webp)

- Pictures A and B are shown at the top and the morphed result below. A click places a point, a drag moves it. Holding the
  button on a point shows an 8× view of it in A and B.
- **Seams** join points. A seam can be plain, straight, vertical or horizontal; the straight kinds are kept straight by the
  warp, and vertical and horizontal seams are aligned in both pictures.
- **Outlines** and **holes** cut shapes out of a layer, for example an eye or a mouth.
- The bar under the preview scrubs the morph. Layer opacity, hole opacity and feather have keyframe rows. **F** shows the
  preview full screen.
- Per-triangle texture selection (A only, B only) and painting per layer.
- Each pair of pictures has its own mesh and layers in `morph/<id>.json`, with layer files in `morph/<id>/`. Morphs with the
  same *Shared mesh* name share one mesh.
- Toolbar: Layers, Matte, Flow, Faces; show points, mesh, seams, mask, z-index; views original, layers, solo (**M**); lock
  views; z level; undo, redo, save, close.

## Layers

Layers split a picture into parts that are warped separately, each with its own matte.

![Layered morph on a vase of flowers](screenshots/morph-layers.webp)

- Layers are added blank or duplicated (**⌘J**). A layer can have a **parent**, whose warp its children follow. Each layer has
  a **depth** per picture (**depth A**, **depth B**); the order can change during the morph. **by depth** estimates it.
- **Matte painting**: **Keep** (**K**) over the object, **Drop** (**D**) over everything else. A rough matte can be **refined**
  into a soft matte (AI cut with SAM 2.1 and ViTMatte, or GrabCut or edge only). Refinement rewrites the mask, so painting
  continues on the result.
- A layer with a matte is cut by the matte, not by its outline. **A→B** carries the matte into the other picture through the
  current warp. **Mesh from matte** creates the layer's points. **Layer flow** computes optical flow for the layer.
- **Hidden** paint (**H**) marks where an object continues behind another in one picture. **find** derives it from the layers in
  front. **fill** takes those pixels from the other picture and **inpaint** (LaMa) fills the rest. The blend then uses the
  picture that saw the pixels.
- **faces** enables face tools: face tracking per picture (cached in `_phantasma/analysis/`, once per picture), suggested
  points on features, snapping, texture by visibility for turning heads. **face layers** builds head, eyes, lids, lips, brows
  and hair layers from face parsing.

## Optical flow

- **Compute flow** adds optical flow between the two pictures so the pixels inside each triangle follow it.
- Engines: UFM (dense matching for two different photographs) and RAFT. RAFT is guided by the placed points. **flow ↻**
  appears when the points or the engine changed since the last computation.
- **motion** shows the flow, or the actual warp, over A and B as a colour field (hue = direction) or arrows.

## Tools

- Select **V**, Point **P**, Outline **O**, Hole **C**, Seam **E**, Texture **T**, Z-index **Z**.
- Brush **B**, Clone **S**, Eraser **X**, Keep **K**, Drop **D**, Hidden **H**.

## Requirements

Matte refinement, UFM, RAFT and face tools need local Python environments (`.venv-seg`, `.venv-ufm`, `.venv-flow`,
`.venv-face`). Setup is described in [Getting started](getting-started.md#local-ai-tools). Some model weights are large and
some are licensed for non-commercial use.
