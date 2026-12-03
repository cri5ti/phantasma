# Morph: layered 2.5D morphing

The Morph transition between two pictures: a mesh of points placed in both, pixels pulled along it and the optical
flow, blended A → B. On top of that sits a layer engine. Each layer has a matte per picture, painted roughly and
refined by local models. Layers composite with real alpha, and where a picture can't see part of a layer, the other
picture supplies it instead of crossfading.

Status: **built** (2026-11-29); open items are at the bottom.

| Code | What |
|---|---|
| `src/gen/morph.ts` | the model (rig, layers, points, hierarchy, depth), meshes, WebGL render, `warpInto` |
| `src/gen/morphMask.ts` | masks per layer and picture → the baked layer texture + validity the render samples |
| `src/gen/morphOps.ts` | editor operations: mask brushes, refine, A ↔ B, mesh from matte, hidden / fill / inpaint, depth order, face preset |
| `src/editor/MorphEditor.tsx` | the editor (tool rail, layer panel, matte / flow / face / z-index bars) |
| `src/editor/zRamp.ts` | the z-index colours |
| `server/morphApi.ts` | files, analysis jobs, the segmentation worker |
| `analyze/pairflow.py` | RAFT flow per pair / per layer (on its mattes) + confidence grid |
| `analyze/segworker.py` | long-running worker: cut (SAM 2.1 / GrabCut / paint → ViTMatte → blur-fusion), inpaint (LaMa) |
| `analyze/maps.py` | per picture: depth (Depth Anything V2), face parsing (SegFormer) |
| `analyze/faces.py` | face landmarks (existing; lids for the face preset) |

## 1. Files

Every pair of pictures has its own mesh (`pairRigId`, either direction): layers, points and keyframes don't carry from
one morph to another. A transition's *Shared mesh* name overrides that. Hand-made data is user content, kept outside
`_phantasma/`:

```
morph/<mesh>.json                          the rig: layers, points, texture modes
morph/<mesh>/<layer>/<key>.png             a layer's own pixels in one picture (painted / reconstructed)
morph/<mesh>/<layer>/<key>.mask.png        its painted mask: R keep · G drop · B hidden (opaque RGB)
morph/<mesh>/<layer>/<key>.cut.png         its refined cut: RGBA, edge-cleaned colour + alpha (regenerable from the mask)
_phantasma/analysis/flow/<A>--<B>[.<mesh>.<layer>].{json,bin}   flow + confidence (pair / one layer)
_phantasma/analysis/{depth,parse}/<key>.png                     per-picture maps
_phantasma/morph-tmp/                      worker scratch (inpaint in / out)
```

`<key>` = the picture's project path with `/` → `__` (`assetKey`). The vite middleware serves `morph/`,
`_phantasma/morph-tmp/` and `_phantasma/analysis/` straight from disk, because vite's public-file list learns about new
files late. Rig fields (`RigLayer`): `parent`, `z` (rank per picture), `mask` + `mrev` (pictures with a mask, and a
revision bumped on every edit), `faces` (z-index: triangles by their vertex ids, a level per picture, §3), `cut` (per picture: a stamp of the last refine result), `refine` (method,
edge px), `lflow`. Points can carry `auto: 1` (made by *mesh from matte*, replaced when it runs again). Unknown
or broken fields load as defaults (`normalize`).

## 2. Layer = paired, non-destructive stack per picture

- **Mask**: one alpha map, the layer's matte there, plus *hidden* paint (where the layer continues but this picture
  can't see it). *Keep* paints the alpha to 1, *drop* to 0 (Shift or Alt swaps them; Shift on hidden erases it). *Drop*
  on a layer without a matte starts from its present shape (outline, else the whole frame) in both pictures.
- **Refine** (§4) rewrites that same alpha from what it holds. Paint afterwards stays; another refine decides it all
  again (undo takes a refine back). Its result is kept next to the mask (`.cut.png`) for the edge-cleaned colours,
  used only where the mask still has the alpha they were made for.
- **Layer panel**: a matted layer has a *matte* row with its alpha in A and B (an empty slot where a picture has none).
  Right-click the layer, the row or one of the two: copy (to the clipboard as a grey picture), paste (the clipboard
  picture's transparency when it has any, else its brightness; scaled to the picture size), delete (hidden paint stays).
- **Own pixels**: paint / clone / paste, or reconstruction (fill, inpaint).
- The pictures themselves are never written.

**Bake** (`layerTex`, browser, cached per version, same in editor and render):
- colour = own pixels ?? the picture, blended to the cut colour where mask α ≈ cut α;
- matte (what this picture sees) = mask α;
- alpha = max(matte, hidden) (× own pixels' alpha);
- validity = 1 − 0.85 · hidden · (1 − seen).

A layer is *matted* once either picture has alpha in its mask. A matted layer is see-through in a picture without one
(the editor warns). An unmasked layer is its colour source as before; hidden paint alone only lowers its validity.

**Green screen** (`gen/keyedPicture.ts`): a picture clip's key travels with the pair (`Pic.key`; the outgoing clip's
settings at the window start, the incoming one's at its end). The picture keeps its path as its identity; only its
pixels change, baked in memory per picture + settings. Colour = own pixels ?? despilled cut ?? despilled picture; the
key matte multiplies into what the picture sees (without a mask it *is* the matte, and drop paint cuts from it); hidden
areas are exempt. An unpainted keyed layer keeps a hand-drawn outline as its bound, but not one made by *mesh from
matte*. `RigLayer.noKey` opts a layer out. For optical flow the editor uploads the key mattes (red = keep) to
`_phantasma/morph-tmp/key.*.png`; the flow json records their ids (`keys`), so a changed key shows the flow as out of
date. AI cut, depth and face tracking read the original picture.

## 3. Compositing

- Layers are ordered by `drawOrder(P, e)`: each picture's rank (`z`, default the stack index), interpolated by e.
  Ears can go behind the head while it turns.
- **Z-index** (`RigLayer.faces`): a level per triangle and picture, −5 … +5, default 0. It belongs to the face, not to
  its points (points are shared by neighbours that sit on different levels). Over the morph a triangle's level goes from
  its A level to its B level and is rounded. The render draws **slices** (one layer's triangles on one level) back →
  front by level, then layer order: a part of a lower layer can cover an upper one, and one part of a mesh folds over
  another. Equal levels in A and B = fixed; 0 → +1 switches mid-morph. Edges where the level changes are straight to the
  flow (like holes), so both pictures' passes meet exactly there.
  Stored faces are the three vertex ids, so they move with the points. Their edges are forced into the mesh (moving
  points can't re-cut them). A triangle that isn't a stored face takes the level of the smallest one its centre lies in:
  a face split by a new point keeps its level on the pieces (`paintFaces` writes the pieces out when one is edited).
  Deleting a point drops the faces that used it.
- **Crossing edges**: outline, hole and seam edges may cross. The mesh is triangulated in whichever of the halfway
  shape, A or B has the fewest crossings, then loses the fewest seams and z-index faces, then has the fewest triangles
  turned inside out in A / B (halfway on a tie), so what folds over in one picture is just an overlap there. Edges that still cross in that shape are joined at a vertex
  made there (`planarize`, ids ≤ −100). Outline / hole insides use the non-zero rule, and an unmatted outlined layer is clipped to the union of its triangles.
- Per slice, A's pass and B's pass go into targets: colour + (coverage, texture-mode bias, validity), with no blending.
  Then they blend. **Alpha by shape**: mix(αA, αB, d). **Colour by trust**: weights (1 − d)·validA·αA vs d·validB·αB.
  What A never saw comes from B for the whole morph instead of fading through garbage. The texture modes (A only / B
  only) remain as manual overrides.
- **Holes** (`RigLayer.holes`, loops of point ids): the opposite of the outline, e.g. an eye or a mouth cut out. Their
  edges are forced into the mesh and the triangles inside are left out of it, so (at full hole opacity, no feather) the
  layer isn't drawn there, matted or not, and what's behind shows through. Like the outline, their edges stay straight
  under flow.
- **Keyframes**: a layer's opacity (`RigLayer.op`), each hole's opacity (`RigHole.op`, how much it cuts: 1 = right
  through) and its feather (`RigHole.feather`, width of the soft edge in picture A px) are a number or keyframes over the
  morph's linear progress, with the app's easings. They're kept per directed pair (`animKey`, "srcA>srcB"), so every
  morph sharing the mesh has its own.
- **Flip A ⇄ B** (transition panel, `flipMorph`): the two clips trade their picture, name, settings, masks and clip
  keyframes (shifted with the slot); slots, timing and transitions stay. The mesh is kept per picture, so only the
  directed values need work (`reverseKeyed`): A>B is written to B>A with the keys mirrored (t → 1 − t, easings
  reversed: easeIn ⇄ easeOut, expoIn ⇄ expoOut, backIn ⇄ backOut, hold ⇄ holdNext) and feathers converted to the new
  picture A's px. A>B stays, so undoing the swap is complete; B>A isn't written over when another transition uses it. A
  guided (RAFT) flow made for the other direction still counts as current.
- **Cutting holes**: the triangles inside them are held apart (`LayerMesh.holeTris`). The render draws them too and
  cuts per pixel: the loops where they are on screen go into a canvas mask (`cutHoles`, a Gaussian with σ = feather / 4,
  centred on the loop), which scales the layer's output. The editor's panes cut the same way. The editor shows the
  mesh inside holes too and sets texture modes there (`LayerMesh.all`: what a hole that isn't fully open shows).
  Carrying mattes and suggestions still treat a hole as outside the mesh, with its hard edge.
- A matted layer isn't stencil-clipped by its outline: its alpha is the edge. The mesh only has to cover it, and *mesh
  from matte* puts the outline a few px (+ the edge band) outside.
- **Straight lines**: a seam can be *straight*: along it the flow fades out like at the mesh's boundary (`LayerMesh.fade`,
  `flowWeight`, shared by the render and the suggestions), so spots on it move on the straight line between its two
  points. *Vertical* / *horizontal* ones also keep their two points aligned in every picture: moving one moves its
  partner's x / y (`alignLines`, along chains too); `layerMesh` aligns any left over (an anchor leads, else the lower
  id). Stored as `RigLayer.lines` ("a,b" point ids → kind). On a test seam, a plain one bent up to 3.3 px off its line;
  a straight one stays on it (0 px).
- Flow inside triangles fades out where the flow's round trip fails (confidence grid). The dissolving triangles are also
  drawn plainly under their flow version, so a flow fold can't leave a hole.

## 4. Refining a mask (`analyze/segworker.py`)

One process, started on first use by the server, models kept loaded, requests as JSON lines. Cold start ≈ 6 s per
model; after that, on the 714 × 352 test pair: SAM cut ≈ 0.15 s (embedding cached per picture), + matting ≈ 0.5 s,
LaMa ≈ 2.5 s.

| Method | Coarse shape | Use |
|---|---|---|
| AI cut (`sam`) | SAM 2.1 hiera-large with the mask's box + points sampled in it. The candidate agreeing best with the mask wins; missed parts are added as points, up to 3 rounds | default, rough paint |
| `grabcut` | OpenCV GrabCut seeded from the mask (no model) | colour-separable objects |
| edge only (`matte`) | the mask's shape as is | careful paint, face parsing, a touched-up cut |

Then a trimap (±edge px around the shape) goes through **ViTMatte** for the soft band. Edge colours
come from **blur-fusion** foreground estimation (Forte & Pitié), so hair doesn't carry its background along. Text-prompt
segmentation is deliberately not used: the paint decides the object.

Models (all local, in ~/.cache; all fine for this personal project, some are non-commercial):

| Model | Size | Licence |
|---|---|---|
| SAM 2.1 hiera-large (`facebook/sam2.1-hiera-large`) | 0.9 GB | Apache-2.0 |
| ViTMatte base (`hustvl/vitmatte-base-composition-1k`) | 0.39 GB | Apache-2.0 |
| LaMa (`big-lama.pt`, IOPaint's torchscript) | 0.2 GB | Apache-2.0 |
| Depth Anything V2 Base | 0.39 GB | CC-BY-NC-4.0 |
| face-parsing SegFormer (`jonathandinu/face-parsing`) | 0.34 GB | CelebAMask-HQ classes, research use |

## 5. Pairing, occlusion, hierarchy, depth (`morphOps.ts`)

- **A→B / B→A**: the matte is carried through `warpLayer` (the layer's mesh + flow, else its parents', else a
  whole-frame layer's) into the other picture's mask, replacing its alpha. Hidden paint stays. It is then refined there.
- **Mesh from matte**: the contour of the matte dilated by margin + edge, from the picture where the matte is biggest.
  It is simplified to ≤ 40 points. One blob → those points are the outline. Several blobs (two eyes) → no outline, the
  mesh spans the frame and the matte cuts. A few interior points are added on a grid. The other picture gets suggested
  points (red), snapped onto its own matte's edge.
- **Layer flow**: `pairflow.py --layer` on the pictures × the layer's masks. The rest of the frame
  doesn't pull on it. A layer uses it with *own flow* ticked.
- **Flow engine**: **UFM** (UniFlowMatch, CMU 2025, `UFM-Base-DINOv2L-init`, `.venv-ufm`) — dense correspondence made for
  two different photos, plus a covisibility map that goes into the confidence grid — or **RAFT** (video optical flow,
  `.venv-flow`). Chosen in the editor next to the flow button; a flow made by the other engine shows as stale.
  Bake-off on 4 pairs of the face set (median / p90 px error at ~400 held-out tracked landmarks):

  | pair | RAFT | RAFT + guide | UFM | UFM + guide |
  |---|---|---|---|---|
  | 01→02 | 4.3 / 13 | 4.2 / 12 | 4.3 / 11 | 4.5 / 11 |
  | 03→16 tilt, mouth opens | 3.8 / 12 | 3.3 / 11 | 4.3 / 15 | 3.4 / 13 |
  | 07→11 head roll, eyes close | 6.7 / 17 | 6.6 / 17 | 5.1 / 15 | 6.1 / 18 |
  | 13→17 shoulder over the face, big tilt | 103 / 135 | 65 / 94 | 4.1 / 17 | 4.7 / 19 |

  UFM is the default. Pre-warping by the points helps RAFT but slightly hurts UFM (it handles big motion itself), so
  only RAFT flows are sent guides; with UFM the placed points still pin the result where the morph is drawn. UFM's
  DINOv2 encoder is built from a local copy of DINOv2's code without its own weights (`Ufm.__init__`), so nothing but
  UFM's checkpoint (`~/.cache/mvgen/ufm-base-dinov2l/`, sha256-checked) is needed. ~10 s to load, ~2 s per pair.
- **Guided flow** (RAFT): the flow is computed on top of the points placed by hand in both pictures. For the pair's flow these
  are the bottom layer's points; for a layer flow, that layer's. Suggested (red) points don't count: they come from the
  flow itself. The editor sends them (`flowGuide`: points + picture-edge anchors, triangulated like the mesh) in a jobs
  file. `pairflow.py` pulls the other picture onto this one through a thin-plate spline through those points (+ the
  frame's anchors), runs the engine on what's left, and chains the two. (A piecewise-affine mesh warp was tried first:
  its triangles flip when a head rolls — 07→11 went from 6.7 to 37.5 px error — the spline doesn't.) The guide's hash is stored with the
  flow, so the button turns to **flow ↻** when the points change. Measured:
  - on a known warp of one picture (35° turn, ×1.3, 90 px shift), 8 points halve the error (1.15 → 0.52 px; 20°: 0.36
    → 0.20 px);
  - on the real test pair with 20 landmarks guiding, held-out landmark error is ≤ unguided on every split (median
    4.29 → 3.83 px at best). Unsmoothed, the mesh's kinks made it slightly worse.
- **Find hidden**: occlusion by the layers in front in that picture (their mattes / outlines). For a matted layer it is
  limited to where the other picture's matte, carried over, shows it and this one doesn't. It adds to the hidden paint.
- **Fill**: the other picture's layer texture, carried over and weighted by *its* validity, goes into the own pixels.
  **Inpaint**: what's still unseen by both is sent through LaMa; only that region is composited back (feathered).
- **Hierarchy**: `parent`. Suggestions go through the parent chain's warp first. Moving a parent's points re-suggests the
  children's still-suggested points (`followChildren`). Hiding a parent hides its children. Deleting a parent re-parents
  its children to the grandparent.
- **Depth**: ↑ / ↓ per picture (`moveDepth`); *by depth* ranks each layer by its median depth over its matte (Depth
  Anything). Whole-frame layers stay at the back, and a child always stays in front of its ancestors.
- **Face layers** (face bar): face parsing (+ landmarks for the upper lids) gives keep masks in both pictures for
  head › eyes › lids, lips, brows, hair (method *edge only*; hair edge 10 px). Each is refined, and gets a mesh from
  its matte.

## 6. Motion overlay (editor)

*motion* in the flow bar draws over A and B where each spot goes in the other picture (`src/editor/morphMotion.ts`).
The preview shows it too, like every overlay (the pictures' own ones are carried there with `warpOver`):
- **flow**: the flow as computed (the active layer's own when ticked, else the pair's); dark / dashed where its
  confidence is low;
- **warp**: what the morph really does with the active layer (mesh + flow corrected onto the points, else the parents' /
  frame's warp).

Each comes as a **colour** field or as **arrows**. The colour is the usual flow wheel: hue = direction, brightness =
distance, full at the legend's "edge" (95th percentile). Arrows run at true length, spaced on screen. The shift is
relative to the frame, so different picture sizes don't read as motion.

## 7. Verified

Headless (scratch vite + playwright) on two face pictures:
- bake, all three passes and the warp, propagation, mesh from matte (single and multi blob);
- find hidden → fill → inpaint, layer flow, depth swap mid-morph, the face preset end to end with 12 refines;
- the editor UI: painting keep with the mouse and refining from the Matte bar.

Python steps were run directly as well. `npm run typecheck` passes.

## 8. Open

- **Per-pixel depth**: z-index levels are per triangle and rounded, so things that swap mid-morph pop at the swap. A
  continuous depth (from the depth maps, or ramped across a triangle) would let them pass through each other.
- **Layer canvas margins**: plates reaching past the frame, for camera moves / parallax. Layer textures are picture-sized.
- **Eyelashes**: no parser class. Paint them (keep, thin brush) on a child of the lids, refine with *edge only*.
- Refine runs on the whole picture. Very large pictures (> ~2k) may want crop-to-mask for SAM (ViTMatte already crops
  to the band and caps at 1536 px).
