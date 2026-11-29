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
| `src/editor/MorphEditor.tsx` | the editor (tools, Matte bar, parent / depth row, face bar) |
| `server/morphApi.ts` | files, analysis jobs, the segmentation worker |
| `analyze/pairflow.py` | RAFT flow per pair / per layer (on its mattes) + confidence grid |
| `analyze/segworker.py` | long-running worker: cut (SAM 2.1 / GrabCut / paint → ViTMatte → blur-fusion), inpaint (LaMa) |
| `analyze/maps.py` | per picture: depth (Depth Anything V2), face parsing (SegFormer) |
| `analyze/faces.py` | face landmarks (existing; lids for the face preset) |

## 1. Files

Hand-made data is user content, kept outside `_phantasma/`:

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
revision bumped on every edit), `cut` (per picture: the mask revision it was made from + a stamp), `refine` (method,
edge px, auto), `lflow`. Points can carry `auto: 1` (made by *mesh from matte*, replaced when it runs again). Unknown
or broken fields load as defaults (`normalize`).

## 2. Layer = paired, non-destructive stack per picture

- **Mask** (painted): *keep* roughly over the object, *drop* over what isn't it (it always cuts), *hidden* where the
  layer continues but this picture can't see it. The brushes are additive per channel (keep clears drop where it goes,
  and the other way round); Shift erases, Alt swaps keep ↔ drop.
- **Cut** (refined from the mask, §4): soft alpha + foreground colours. It goes stale when the mask changes: drop paint
  still cuts at once, new keep paint shows after the next refine.
- **Own pixels**: paint / clone / paste, or reconstruction (fill, inpaint).
- The pictures themselves are never written.

**Bake** (`layerTex`, browser, cached per version, same in editor and render):
- colour = own pixels ?? cut colour ?? the picture;
- matte (what this picture sees) = (cut α ?? keep) × (1 − drop);
- alpha = max(matte, hidden) (× own pixels' alpha);
- validity = 1 − 0.85 · hidden · (1 − seen).

A layer is *matted* once either picture has keep paint or a cut. A matted layer is see-through in a picture without a
matte (the editor warns). An unmasked layer is its colour source as before; hidden paint alone only lowers its validity.

## 3. Compositing

- Layers draw back → front by `drawOrder(P, e)`: each picture's rank (`z`, default the stack index), interpolated by e.
  Ears can go behind the head while it turns. The order is per layer, not per pixel.
- Per layer, A's pass and B's pass go into targets: colour + (coverage, texture-mode bias, validity), with no blending.
  Then they blend. **Alpha by shape**: mix(αA, αB, d). **Colour by trust**: weights (1 − d)·validA·αA vs d·validB·αB.
  What A never saw comes from B for the whole morph instead of fading through garbage. The texture modes (A only / B
  only) remain as manual overrides.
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
| AI cut (`sam`) | SAM 2.1 hiera-large with the keep paint's box + points sampled in it (+ drop as negatives). The candidate agreeing best with the paint wins; missed painted parts are added as points, up to 3 rounds | default, rough paint |
| `grabcut` | OpenCV GrabCut seeded from the paint (no model) | colour-separable objects |
| paint + edge (`matte`) | the keep paint as is | careful paint, face parsing |
| as painted (`paint`) | no refine at all (browser only) | — |

Then a trimap (±edge px around the shape, drop = background) goes through **ViTMatte** for the soft band. Edge colours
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
  whole-frame layer's) into the other picture's mask: keep = the warped matte, drop = clearly outside it. Hidden paint
  stays. It is then refined there.
- **Mesh from matte**: the contour of the matte dilated by margin + edge, from the picture where the matte is biggest.
  It is simplified to ≤ 40 points. One blob → those points are the outline. Several blobs (two eyes) → no outline, the
  mesh spans the frame and the matte cuts. A few interior points are added on a grid. The other picture gets suggested
  points (red), snapped onto its own matte's edge.
- **Layer flow**: `pairflow.py --layer` on the pictures × the layer's mattes (cut, else mask). The rest of the frame
  doesn't pull on it. A layer uses it with *own flow* ticked.
- **Guided flow**: the flow is computed on top of the points placed by hand in both pictures. For the pair's flow these
  are the bottom layer's points; for a layer flow, that layer's. Suggested (red) points don't count: they come from the
  flow itself. The editor sends them (`flowGuide`: points + picture-edge anchors, triangulated like the mesh) in a jobs
  file. `pairflow.py` pulls the other picture onto this one through that mesh (piecewise affine, its displacement
  smoothed σ = 2% of the diagonal), runs RAFT on what's left, and chains the two. The guide's hash is stored with the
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
  head › eyes › lids, lips, brows, hair (method *paint + edge*; hair edge 10 px). Each is refined, and gets a mesh from
  its matte.

## 6. Motion overlay (editor)

*motion* in the layers bar draws over A and B where each spot goes in the other picture (`src/editor/morphMotion.ts`):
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

- **Per-pixel depth**: z-tested compositing with each layer's depth warped along. Order is per layer now, so
  overlapping layers that swap mid-morph pop at the swap.
- **Layer canvas margins**: plates reaching past the frame, for camera moves / parallax. Layer textures are picture-sized.
- **Eyelashes**: no parser class. Paint them (keep, thin brush) on a child of the lids, refine with *paint + edge*.
- The cut's undo is the mask's undo. A refine itself isn't undoable; refine again.
- Refine runs on the whole picture. Very large pictures (> ~2k) may want crop-to-mask for SAM (ViTMatte already crops
  to the band and caps at 1536 px).
