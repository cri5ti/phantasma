"""Split a grid sheet of green-screen faces into cut-outs and find dense face landmarks for each (for Morph transitions
between face clips, and the older facemorph layer).

usage (from mvgen/, with the face venv — see below):
  .venv-face/bin/python analyze/faces.py "<project dir>" assets/faces1.png [--cols 2 --rows 3] [--name faces1]

out  <project>/footage/faces/<name>/<name>-01.png …  RGBA cut-outs (green keyed out, label tags removed) — in a media folder,
                                                  so they are ordinary footage: drop them on a track, morph between them
     <project>/footage/faces/<name>/faces.json      size, per-face points (478 MediaPipe landmarks + an outer ring of
                                                  anchors placed in each face's own frame) and the shared triangulation;
                                                  per face also the landmarks as detected (raw, folded where the head
                                                  turns away), their depth z (px, smaller = nearer) and visibility 0..1 —
                                                  the morph draws the face with a depth test from these
     <project>/_phantasma/faces/<name>-debug.png    landmarks drawn on every face
     (--out puts the set elsewhere, relative to the project; keep it inside a media folder and rescan the media)

Setup (once, from mvgen/):
  python3.12 -m venv .venv-face && .venv-face/bin/pip install mediapipe numpy pillow scipy opencv-python-headless
  curl -L -o ~/.cache/mvgen/face_landmarker.task \
    https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
"""
import argparse
import json
import os

import cv2
import numpy as np
from scipy.spatial import Delaunay

import mediapipe as mp
from mediapipe.tasks.python import BaseOptions, vision

MODEL = os.path.expanduser("~/.cache/mvgen/face_landmarker.task")
RAYS = 36  # silhouette rays


def key_green(rgb):
    """RGB uint8 (green screen) -> RGBA uint8 with the green keyed out and spill removed."""
    f = rgb.astype(np.float32)
    r, g, b = f[..., 0], f[..., 1], f[..., 2]
    spill = g - np.maximum(r, b)  # ~100+ on the screen, ~0 on a grey face
    a = 1 - np.clip((spill - 25) / 55, 0, 1)
    a = cv2.GaussianBlur(a, (0, 0), 0.7)
    g2 = np.minimum(g, np.maximum(r, b) + 4)  # despill
    out = np.dstack([r, g2, b, a * 255]).clip(0, 255).astype(np.uint8)
    return out


def procrustes(src, dst):
    """Similarity transform (scale s, rotation R, translation t) with dst ≈ s·R·src + t."""
    mu_s, mu_d = src.mean(0), dst.mean(0)
    a, b = src - mu_s, dst - mu_d
    u, sv, vt = np.linalg.svd(b.T @ a)
    d = np.diag([1, np.sign(np.linalg.det(u @ vt))])
    R = u @ d @ vt
    s = (sv * np.diag(d)).sum() / (a ** 2).sum()
    return s, R, mu_d - s * R @ mu_s


def visibility(P, Z, tris, w, h, tol):
    """Per landmark 0..1: how much of the face around it the camera sees (a z-buffer of the face mesh: a triangle is
    visible when it faces the camera and nothing nearer covers its centre; a landmark = the share of its triangles)."""
    s = 0.5
    W2, H2 = int(w * s) + 2, int(h * s) + 2
    zb = np.full((H2, W2), np.inf)
    for t in tris:
        q = P[t] * s
        zz = Z[t]
        x0, y0 = np.maximum(np.floor(q.min(0)).astype(int), 0)
        x1, y1 = np.minimum(np.ceil(q.max(0)).astype(int), [W2 - 1, H2 - 1])
        if x1 < x0 or y1 < y0:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        (ax, ay), (bx, by), (cx, cy) = q
        den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(den) < 1e-9:
            continue
        l1 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / den
        l2 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / den
        l3 = 1 - l1 - l2
        inside = (l1 >= -1e-6) & (l2 >= -1e-6) & (l3 >= -1e-6)
        zi = l1 * zz[0] + l2 * zz[1] + l3 * zz[2]
        sub = zb[y0:y1 + 1, x0:x1 + 1]
        np.minimum(sub, np.where(inside, zi, np.inf), out=sub)
    seen = []
    for t in tris:
        a_, b_, c_ = P[t[0]], P[t[1]], P[t[2]]
        front = (b_[0] - a_[0]) * (c_[1] - a_[1]) - (b_[1] - a_[1]) * (c_[0] - a_[0]) > 0
        cx_, cy_ = P[t].mean(0) * s
        zc = Z[t].mean()
        ix, iy = min(max(int(cx_), 0), W2 - 1), min(max(int(cy_), 0), H2 - 1)
        seen.append(1.0 if front and zc <= zb[iy, ix] + tol else 0.0)
    n = len(P)
    acc, cnt = np.zeros(n), np.zeros(n)
    for t, v in zip(tris, seen):
        acc[t] += v
        cnt[t] += 1
    vis = np.where(cnt > 0, acc / np.maximum(cnt, 1), 1.0)
    # one smoothing step over the mesh, so visible / hidden blend over a triangle instead of snapping
    nb = [[] for _ in range(n)]
    for t in tris:
        for u in t:
            nb[u].extend(v for v in t if v != u)
    return np.array([0.5 * vis[v] + 0.5 * (np.mean(vis[nb[v]]) if nb[v] else vis[v]) for v in range(n)])


def apply(T, p):
    s, R, t = T
    return s * p @ R.T + t


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("project")
    ap.add_argument("sheet", nargs="+", help="one or more grid sheets; their faces are numbered in order")
    ap.add_argument("--cols", type=int, default=2)
    ap.add_argument("--rows", type=int, default=3)
    ap.add_argument("--name", default=None)
    ap.add_argument("--inset", type=int, default=5, help="px trimmed from every cell edge (grid lines)")
    ap.add_argument("--plain", action="store_true", help="the pictures are single faces, not label-tagged sheets: no grid, no inset, no label painting; "
                    "a picture with its own transparency keeps it, others are keyed as green screen; sizes are fitted to the first picture")
    ap.add_argument("--out", default=None, help="folder for the set, relative to the project (default footage/faces/<name>)")
    a = ap.parse_args()
    name = a.name or (os.path.splitext(os.path.basename(a.sheet[0]))[0] if len(a.sheet) == 1 else "faces")
    out = os.path.join(a.project, a.out or os.path.join("footage", "faces", name))
    os.makedirs(out, exist_ok=True)
    os.makedirs(os.path.join(a.project, "_phantasma", "faces"), exist_ok=True)

    ins = 0 if a.plain else a.inset
    cells = []
    own_alpha = []  # per cell: the picture's own transparency (plain mode), else None
    for sp in a.sheet:
        raw = cv2.imread(os.path.join(a.project, sp), cv2.IMREAD_UNCHANGED if a.plain else cv2.IMREAD_COLOR)
        if raw is None:
            raise SystemExit(f"can't read {sp}")
        if raw.ndim == 2:
            raw = cv2.cvtColor(raw, cv2.COLOR_GRAY2BGR)
        al = raw[..., 3].copy() if raw.shape[2] == 4 else None
        sheet = cv2.cvtColor(raw[..., :3], cv2.COLOR_BGR2RGB)
        if al is not None and al.min() > 250:
            al = None
        H, W = sheet.shape[:2]
        cw, ch = W // a.cols, H // a.rows
        for r in range(a.rows):
            for c in range(a.cols):
                box = (slice(r * ch + ins, (r + 1) * ch - ins), slice(c * cw + ins, (c + 1) * cw - ins))
                cells.append(sheet[box].copy())
                own_alpha.append(None if al is None else al[box].copy())
    h, w = cells[0].shape[:2]
    # every face lives in one frame (the first picture's size): fit the others into it, edge-padded, aspect kept
    for i, cell in enumerate(cells):
        if cell.shape[:2] == (h, w):
            continue
        ch_, cw_ = cell.shape[:2]
        k = min(w / cw_, h / ch_)
        nw, nh = max(1, round(cw_ * k)), max(1, round(ch_ * k))
        rs = lambda im, mode: cv2.resize(im, (nw, nh), interpolation=mode)
        px, py = (w - nw) // 2, (h - nh) // 2
        pad = dict(top=py, bottom=h - nh - py, left=px, right=w - nw - px)
        cells[i] = cv2.copyMakeBorder(rs(cell, cv2.INTER_AREA), borderType=cv2.BORDER_REPLICATE, **pad)
        if own_alpha[i] is not None:
            own_alpha[i] = cv2.copyMakeBorder(rs(own_alpha[i], cv2.INTER_AREA), borderType=cv2.BORDER_CONSTANT, value=0, **pad)
        print(f"picture {i + 1} resized {cw_}x{ch_} -> {nw}x{nh} to fit {w}x{h}")

    det = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=MODEL), num_faces=1, min_face_detection_confidence=0.3))

    lm = []
    zs = []
    for i, cell in enumerate(cells):
        # the label tag (top-left): paint it with the screen colour so it doesn't key as a subject
        if not a.plain:
          cell[8:50, 8:80] = np.median(cell[100:140, 4:40].reshape(-1, 3), axis=0).astype(np.uint8)
        res = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cell))
        if not res.face_landmarks:
            raise SystemExit(f"no face found in cell {i + 1}")
        lm.append(np.array([[p.x * w, p.y * h] for p in res.face_landmarks[0]], np.float64))
        zs.append(np.array([p.z * w for p in res.face_landmarks[0]], np.float64))  # same scale as x

    # shared canonical shape: the mean after aligning every face to the first, twice
    mean = lm[0].copy()
    for _ in range(3):
        mean = np.mean([apply(procrustes(p, mean), p) for p in lm], 0)
    ctr = mean.mean(0)

    # Silhouette anchors: rays from the face centre, in each face's own frame (rotation + scale of its landmarks), out to the
    # hair / shoulder edge of the cut-out. Matching them by ray makes the outline morph instead of cross-dissolving.
    rgba = [key_green(c) for c in cells]
    for i, al in enumerate(own_alpha):
        if al is not None:
            rgba[i] = np.dstack([cells[i], al])
    Ts = [procrustes(mean, p) for p in lm]
    angs = [2 * np.pi * k / RAYS for k in range(RAYS)]
    per_face = []
    for i, p in enumerate(lm):
        s_i, R_i, _ = Ts[i]
        c_i = apply(Ts[i], ctr[None])[0]
        alpha = rgba[i][..., 3] > 128
        pts = []
        hullp = cv2.convexHull(p.astype(np.float32)).reshape(-1, 2).astype(np.float64)
        for th in angs:
            d = R_i @ np.array([np.cos(th), np.sin(th)])
            # silhouette radius: last opaque pixel along the ray (before leaving the image)
            r_sil = 0.0
            r = 0.0
            while True:
                q = c_i + d * r
                if not (0 <= q[0] < w - 1 and 0 <= q[1] < h - 1):
                    r_sil = max(r_sil, r - 1)  # ran off the picture: the picture edge is the "silhouette" there
                    break
                if alpha[int(q[1]), int(q[0])]:
                    r_sil = r
                r += 1.0
            # hull radius along this ray
            r_hull = 0.0
            for j in range(len(hullp)):
                p0, p1 = hullp[j] - c_i, hullp[(j + 1) % len(hullp)] - c_i
                M = np.array([d, p0 - p1]).T
                if abs(np.linalg.det(M)) < 1e-9:
                    continue
                tt, uu = np.linalg.solve(M, p0)
                if tt > 0 and -1e-9 <= uu <= 1 + 1e-9:
                    r_hull = max(r_hull, tt)
            r_sil = max(r_sil, r_hull * 1.15)
            pts.append((r_hull, r_sil, d))
        ring = []
        for r_hull, r_sil, d in pts:
            ring.append(c_i + d * (r_hull * 1.12))
        for r_hull, r_sil, d in pts:
            ring.append(c_i + d * (0.5 * (r_hull + r_sil)))
        for r_hull, r_sil, d in pts:
            ring.append(c_i + d * r_sil)
        for r_hull, r_sil, d in pts:
            ring.append(c_i + d * (r_sil + 0.2 * s_i * 300))
        per_face.append(np.array(ring))
    allpts = np.array([np.vstack([p, per_face[i]]) for i, p in enumerate(lm)])

    # topology: MediaPipe's tessellation for the face (3-cliques of its edge graph), Delaunay of the averaged layout for the rest
    n = len(mean)
    canon = np.mean([np.array([np.linalg.inv(Ts[i][0] * Ts[i][1]) @ (q - Ts[i][2]) for q in allpts[i]]) for i in range(len(lm))], 0)
    adj = {}
    for e in vision.FaceLandmarksConnections.FACE_LANDMARKS_TESSELATION:
        adj.setdefault(e.start, set()).add(e.end)
        adj.setdefault(e.end, set()).add(e.start)
    tess = {tuple(sorted((u, v, x))) for u in adj for v in adj[u] if v > u for x in adj[u] & adj[v] if x > v}
    tess = [list(t) for t in tess]

    def area(t, P):
        a_, b_, c_ = P[t[0]], P[t[1]], P[t[2]]
        return (b_[0] - a_[0]) * (c_[1] - a_[1]) - (b_[1] - a_[1]) * (c_[0] - a_[0])

    def inside_any(pt, tl, P):
        for t in tl:
            a_, b_, c_ = P[t[0]], P[t[1]], P[t[2]]
            d1 = (pt[0] - b_[0]) * (a_[1] - b_[1]) - (a_[0] - b_[0]) * (pt[1] - b_[1])
            d2 = (pt[0] - c_[0]) * (b_[1] - c_[1]) - (b_[0] - c_[0]) * (pt[1] - c_[1])
            d3 = (pt[0] - a_[0]) * (c_[1] - a_[1]) - (c_[0] - a_[0]) * (pt[1] - a_[1])
            if not ((d1 < 0 or d2 < 0 or d3 < 0) and (d1 > 0 or d2 > 0 or d3 > 0)):
                return True
        return False

    # a real face triangle has no landmark inside it; 3-cliques that aren't faces do
    def has_vertex_inside(t):
        a_, b_, c_ = canon[t[0]], canon[t[1]], canon[t[2]]
        for v in range(n):
            if v in t:
                continue
            q = canon[v]
            d1 = (q[0] - b_[0]) * (a_[1] - b_[1]) - (a_[0] - b_[0]) * (q[1] - b_[1])
            d2 = (q[0] - c_[0]) * (b_[1] - c_[1]) - (b_[0] - c_[0]) * (q[1] - c_[1])
            d3 = (q[0] - a_[0]) * (c_[1] - a_[1]) - (c_[0] - a_[0]) * (q[1] - a_[1])
            if not ((d1 < 0 or d2 < 0 or d3 < 0) and (d1 > 0 or d2 > 0 or d3 > 0)):
                return True
        return False
    tess = [t for t in tess if not has_vertex_inside(t)]
    # edges used by more than two triangles: drop the biggest triangle on them until the mesh is manifold
    for _ in range(50):
        ec = {}
        for k, t in enumerate(tess):
            for u, v in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
                ec.setdefault((min(u, v), max(u, v)), []).append(k)
        bad = {k for ks in ec.values() if len(ks) > 2 for k in sorted(ks, key=lambda k: -abs(area(tess[k], canon)))[:len(ks) - 2]}
        if not bad:
            break
        tess = [t for k, t in enumerate(tess) if k not in bad]

    rest = []
    for t in Delaunay(canon).simplices:
        cen = canon[t].mean(0)
        if not inside_any(cen, tess, canon):
            rest.append(list(t))
    tri = [[int(v) for v in (t if area(t, canon) > 0 else [t[0], t[2], t[1]])] for t in tess + rest]
    # untangle: where a face's own landmarks fold the layout (far side of a turned head, …) relax the offending vertices
    # towards their neighbours' average until the triangles are right-way-round again
    nbr = {}
    for t in tri:
        for u in t:
            nbr.setdefault(u, set()).update(v for v in t if v != u)
    for i in range(len(lm)):
        P = allpts[i]
        before = sum(1 for t in tri if area(t, P) <= 0)
        for it in range(400):
            bad = {v for t in tri if area(t, P) <= 0.5 for v in t if v < n}
            if not bad:
                break
            grow = set(bad)
            if it > 20:
                for v in list(bad):
                    grow |= {u for u in nbr[v] if u < n}
            for v in grow:
                P[v] = 0.6 * P[v] + 0.4 * np.mean([P[u] for u in nbr[v]], 0)
        after = sum(1 for t in tri if area(t, P) <= 0)
        print(f"  face {i + 1}: {before} -> {after} / {len(tri)} triangles flipped")
    # fallback layer: the full Delaunay of the layout, drawn after the above so it only fills gaps between them
    fill = [[int(v) for v in (t if area(t, canon) > 0 else [t[0], t[2], t[1]])] for t in Delaunay(canon).simplices]
    ring = allpts[0][n:]
    # face-layer weight per landmark: 1 inside, fading to 0 over the last few tessellation hops towards the face oval
    # (the body layer — optical flow — takes over outside it)
    ovl = {v for e in vision.FaceLandmarksConnections.FACE_LANDMARKS_FACE_OVAL for v in (e.start, e.end)}
    hop = {v: 0 for v in ovl}
    frontier = list(ovl)
    while frontier:
        nxt = []
        for v in frontier:
            for u in nbr.get(v, ()):
                if u < n and u not in hop:
                    hop[u] = hop[v] + 1
                    nxt.append(u)
        frontier = nxt
    ramp = [0.0, 0.3, 0.7, 0.9]
    w_face = [ramp[min(hop.get(v, 9), len(ramp) - 1)] if hop.get(v, 9) < len(ramp) else 1.0 for v in range(n)]
    faces = []
    otess = tri[:len(tess)]  # the face tessellation, right-way-round in the shared layout
    for i, cell in enumerate(cells):
        # named after the set, so faces of different sets get different media ids
        cv2.imwrite(os.path.join(out, f"{name}-{i + 1:02d}.png"), cv2.cvtColor(rgba[i], cv2.COLOR_RGBA2BGRA))
        span = np.ptp(lm[i], axis=0).max()
        vis = visibility(lm[i], zs[i], otess, w, h, tol=0.02 * span)
        print(f"  face {i + 1}: {np.mean(vis < 0.5) * 100:.0f}% of the landmarks hidden")
        faces.append({"file": f"{name}-{i + 1:02d}.png", "pts": np.round(allpts[i], 2).tolist(),
                      "raw": np.round(lm[i], 2).tolist(), "z": np.round(zs[i], 2).tolist(), "vis": np.round(vis, 3).tolist()})
    # landmark groups for the point editor's region selection
    C = vision.FaceLandmarksConnections
    regions, edges = {}, {}
    for key, conns in [("oval", C.FACE_LANDMARKS_FACE_OVAL), ("lips", C.FACE_LANDMARKS_LIPS), ("left eye", C.FACE_LANDMARKS_LEFT_EYE),
                       ("right eye", C.FACE_LANDMARKS_RIGHT_EYE), ("left brow", C.FACE_LANDMARKS_LEFT_EYEBROW),
                       ("right brow", C.FACE_LANDMARKS_RIGHT_EYEBROW), ("left iris", C.FACE_LANDMARKS_LEFT_IRIS),
                       ("right iris", C.FACE_LANDMARKS_RIGHT_IRIS), ("nose", C.FACE_LANDMARKS_NOSE)]:
        regions[key] = sorted({v for e in conns for v in (e.start, e.end)})
        edges[key] = [[e.start, e.end] for e in conns]  # outlines, drawn by the point editor
    json.dump({"w": w, "h": h, "nLandmarks": n, "tris": tri, "nTess": len(tess), "fill": fill, "wFace": w_face, "regions": regions, "edges": edges, "faces": faces},
              open(os.path.join(out, "faces.json"), "w"), separators=(",", ":"))

    # debug sheet
    dbg = []
    for i, cell in enumerate(cells):
        im = cv2.cvtColor(cell, cv2.COLOR_RGB2BGR).copy()
        for x, y in allpts[i][:len(mean)]:
            cv2.circle(im, (int(x), int(y)), 1, (0, 0, 255), -1)
        for x, y in allpts[i][len(mean):]:
            cv2.circle(im, (int(x), int(y)), 3, (255, 128, 0), -1)
        dbg.append(im)
    rows = [np.hstack(dbg[r * a.cols:(r + 1) * a.cols]) for r in range(len(dbg) // a.cols)]
    # outside the set folder: it isn't footage
    cv2.imwrite(os.path.join(a.project, "_phantasma", "faces", f"{name}-debug.png"), np.vstack(rows))
    print(f"{len(cells)} faces {w}x{h}, {len(mean)} landmarks + {len(ring)} anchors, {len(tri)} triangles -> {out}")


if __name__ == "__main__":
    main()
