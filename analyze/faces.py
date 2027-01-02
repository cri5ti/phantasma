"""Face landmarks of single pictures, for the optional face tools of a Morph transition (suggested points, tracking
guides, which side of a turning head each picture sees). Cached per picture: a picture that is already analysed (and
hasn't changed since) is skipped, so a face used by several morphs is analysed once.

usage (from mvgen/, with the face venv — see below):
  .venv-face/bin/python analyze/faces.py "<project dir>" media/faces/face-01.png media/faces/face-02.png … [--force]

out  <project>/_phantasma/analysis/faces/<key>.json  per picture (key = its project path, '/' → '__'):
       w, h, src, mtime, face (false = no face found), and when there is one:
       lm      478 MediaPipe landmarks (source px)
       z       their depth (px, same scale as x; smaller = nearer)
       vis     how visible each landmark is, 0..1 (a z-buffer of the face mesh: the far side of a turned head is hidden)
       regions landmark groups (oval, lips, eyes, brows, irises, nose) and edges: their outlines as landmark pairs

Setup (once, from mvgen/):
  python3.12 -m venv .venv-face && .venv-face/bin/pip install mediapipe numpy opencv-python-headless
  curl -L -o ~/.cache/mvgen/face_landmarker.task \
    https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
"""
import argparse
import json
import os
import re

import cv2
import numpy as np

import mediapipe as mp
from mediapipe.tasks.python import BaseOptions, vision
from mvsettings import cache_dir, setting

MODEL = os.path.join(cache_dir(), "face_landmarker.task")


def asset_key(src):
    """file name for a picture's analysis (mirrors assetKey in src/gen/analysis.ts)"""
    return re.sub(r"[^A-Za-z0-9._-]", "_", src.replace("/", "__"))


def load_rgb(path):
    """the picture as 8-bit RGB; transparency is laid over mid grey (the detector wants an opaque picture)"""
    im = cv2.imread(path, cv2.IMREAD_UNCHANGED)
    if im is None:
        return None
    if im.dtype != np.uint8:
        im = (im / 257).astype(np.uint8) if im.dtype == np.uint16 else np.clip(im, 0, 255).astype(np.uint8)
    if im.ndim == 2:
        im = cv2.cvtColor(im, cv2.COLOR_GRAY2BGR)
    if im.shape[2] == 4:
        a = im[..., 3:4].astype(np.float32) / 255
        im = (im[..., :3].astype(np.float32) * a + 128 * (1 - a)).astype(np.uint8)
    return cv2.cvtColor(im, cv2.COLOR_BGR2RGB)


def area(P, t):
    a, b, c = P[t[0]], P[t[1]], P[t[2]]
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def face_tris(P2, P3):
    """MediaPipe's tessellation as triangles (the 3-cliques of its edge graph that are real faces), wound so that a
    triangle facing the camera has positive area in the picture. Faces are told apart from other 3-cliques in a frontal
    layout of this face: its 3D points seen along the face's own normal (no folds where the head turns away)."""
    c = P3 - P3.mean(0)
    _, _, vt = np.linalg.svd(c, full_matrices=False)
    L = c @ vt[:2].T
    adj = {}
    for e in vision.FaceLandmarksConnections.FACE_LANDMARKS_TESSELATION:
        adj.setdefault(e.start, set()).add(e.end)
        adj.setdefault(e.end, set()).add(e.start)
    tris = [list(t) for t in {tuple(sorted((u, v, x))) for u in adj for v in adj[u] if v > u for x in adj[u] & adj[v] if x > v}]

    def has_inside(t):
        a, b, cc = L[t[0]], L[t[1]], L[t[2]]
        den = (b[1] - cc[1]) * (a[0] - cc[0]) + (cc[0] - b[0]) * (a[1] - cc[1])
        if abs(den) < 1e-9:
            return True
        l1 = ((b[1] - cc[1]) * (L[:, 0] - cc[0]) + (cc[0] - b[0]) * (L[:, 1] - cc[1])) / den
        l2 = ((cc[1] - a[1]) * (L[:, 0] - cc[0]) + (a[0] - cc[0]) * (L[:, 1] - cc[1])) / den
        inside = (l1 > 1e-6) & (l2 > 1e-6) & (1 - l1 - l2 > 1e-6)
        inside[list(t)] = False
        return bool(inside.any())

    tris = [t for t in tris if not has_inside(t)]
    # edges used by more than two triangles: drop the biggest triangle on them until the mesh is manifold
    for _ in range(50):
        ec = {}
        for k, t in enumerate(tris):
            for u, v in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
                ec.setdefault((min(u, v), max(u, v)), []).append(k)
        bad = {k for ks in ec.values() if len(ks) > 2 for k in sorted(ks, key=lambda k: -abs(area(L, tris[k])))[:len(ks) - 2]}
        if not bad:
            break
        tris = [t for k, t in enumerate(tris) if k not in bad]
    # one winding for all (positive in the frontal layout), then the layout's handedness matched to the picture's
    tris = [t if area(L, t) > 0 else [t[0], t[2], t[1]] for t in tris]
    if sum(1 for t in tris if area(P2, t) > 0) < len(tris) / 2:
        tris = [[t[0], t[2], t[1]] for t in tris]
    return tris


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
        front = area(P, t) > 0
        cx_, cy_ = P[t].mean(0) * s
        ix, iy = min(max(int(cx_), 0), W2 - 1), min(max(int(cy_), 0), H2 - 1)
        seen.append(1.0 if front and Z[t].mean() <= zb[iy, ix] + tol else 0.0)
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


def regions():
    C = vision.FaceLandmarksConnections
    reg, edges = {}, {}
    for key, conns in [("oval", C.FACE_LANDMARKS_FACE_OVAL), ("lips", C.FACE_LANDMARKS_LIPS), ("left eye", C.FACE_LANDMARKS_LEFT_EYE),
                       ("right eye", C.FACE_LANDMARKS_RIGHT_EYE), ("left brow", C.FACE_LANDMARKS_LEFT_EYEBROW),
                       ("right brow", C.FACE_LANDMARKS_RIGHT_EYEBROW), ("left iris", C.FACE_LANDMARKS_LEFT_IRIS),
                       ("right iris", C.FACE_LANDMARKS_RIGHT_IRIS), ("nose", C.FACE_LANDMARKS_NOSE)]:
        reg[key] = sorted({v for e in conns for v in (e.start, e.end)})
        edges[key] = [[e.start, e.end] for e in conns]
    return reg, edges


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("project")
    ap.add_argument("pictures", nargs="+", help="project-relative paths")
    ap.add_argument("--force", action="store_true", help="analyse again even when the cached result is up to date")
    a = ap.parse_args()
    out_dir = os.path.join(a.project, "_phantasma", "analysis", "faces")
    os.makedirs(out_dir, exist_ok=True)
    reg, edges = regions()
    det = None
    for si, src in enumerate(a.pictures):
        print(f"@progress faces {si} {len(a.pictures)} {src}", flush=True)
        path = os.path.join(a.project, src)
        out = os.path.join(out_dir, asset_key(src) + ".json")
        mtime = os.path.getmtime(path)
        if not a.force and os.path.exists(out):
            try:
                if json.load(open(out)).get("mtime") == mtime:
                    print(f"{src}: up to date")
                    continue
            except Exception:
                pass
        rgb = load_rgb(path)
        if rgb is None:
            print(f"{src}: can't read it")
            continue
        h, w = rgb.shape[:2]
        if det is None:
            det = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
                base_options=BaseOptions(model_asset_path=MODEL), num_faces=1,
                # lower finds painted and stylised faces (Settings → Stages → Tracking)
                min_face_detection_confidence=float(setting("faces.confidence", 0.3))))
        res = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb)))
        rec = {"src": src, "w": w, "h": h, "mtime": mtime, "face": bool(res.face_landmarks)}
        if res.face_landmarks:
            lm = np.array([[p.x * w, p.y * h] for p in res.face_landmarks[0]], np.float64)
            z = np.array([p.z * w for p in res.face_landmarks[0]], np.float64)  # same scale as x
            tris = face_tris(lm, np.column_stack([lm, z]))
            vis = visibility(lm, z, tris, w, h, tol=0.02 * np.ptp(lm, axis=0).max())
            rec.update(lm=np.round(lm, 2).tolist(), z=np.round(z, 2).tolist(), vis=np.round(vis, 3).tolist(), regions=reg, edges=edges)
            print(f"{src}: {len(lm)} landmarks, {np.mean(vis < 0.5) * 100:.0f}% hidden")
        else:
            print(f"{src}: no face found")
        json.dump(rec, open(out + ".tmp", "w"), separators=(",", ":"))
        os.replace(out + ".tmp", out)


if __name__ == "__main__":
    main()
