"""Optical flow between two pictures, for a Morph transition (engine: UFM — dense matching made for two different photos,
with covisibility — or RAFT, video optical flow): inside each mesh triangle the pixels follow it
(corrected so the corners land on the placed points), and new points get a suggested spot in the other picture from
it. Any two pictures, any sizes; cached per pair (skipped while both pictures are unchanged).

Setup of the UFM engine (once, from mvgen/; weights infinity1096/UFM-Base-DINOv2L-init, ~1.4 GB, CC BY-NC-SA 4.0):
  git clone --recursive https://github.com/UniFlowMatch/UFM.git ~/.cache/mvgen/src/UFM
  python3.12 -m venv .venv-ufm && .venv-ufm/bin/pip install torch torchvision opencv-python-headless numpy scipy
  .venv-ufm/bin/pip install -e ~/.cache/mvgen/src/UFM/UniCeption -e ~/.cache/mvgen/src/UFM
  git clone --depth 1 https://github.com/facebookresearch/dinov2.git ~/.cache/mvgen/src/dinov2   (code only: no DINOv2 weights needed)

usage (from mvgen/, with the flow venv — see analyze/morph.py — or .venv-ufm with --engine ufm):
  .venv-flow/bin/python analyze/pairflow.py "<project dir>" --pair footage/a.png footage/b.png [--pair …] [--step 8]
      [--layer A B MASK_A MASK_B TAG …] [--jobs jobs.json] [--max 1024] [--iters 24] [--force]

  Guided (the editor sends the points placed by hand in both pictures, --jobs): the other picture is first pulled onto
  this one through those points (a thin-plate spline), the engine finds only what's left, and the two are chained —
  big motions (a turning head) come from the points, the detail from the flow. The guide's hash is kept, so the editor
  can tell when the points changed since.

  --layer   one layer's own flow (a morph layer, design/morph.md §2.4): only its matte counts — MASK_A / MASK_B are its
            masks (project paths; their red channel is the layer's alpha; "-" = none), so the
            motion around it doesn't pull on it. TAG names it (<rig>.<layer>).

out  <project>/_phantasma/analysis/flow/<keyA>--<keyB>[.<TAG>].json + .bin   (keys as in faces.py; A = the smaller key)
       json  a / b: src, w, h, gw, gh, mtime; step; unit (16 = 1/16 px); conf: true; masks (mtimes); keys (the green
             screen key mattes' ids, a / b, "" = not keyed); guide (hash | null)
       bin   int16: A's grid (gh × gw × 2), then B's — per grid vertex the vector from that spot of the picture to
             where it lands in the other picture (in the other picture's px); then uint8: A's confidence grid
             (gh × gw), then B's — 255 where going there and back (A → B → A) returns to the start, 0 where it doesn't
             (folds, occlusions, things only one picture shows)
"""
import argparse
import json
import os
import re
import sys
import time

import cv2
import numpy as np

# python.org builds of Python on macOS ship without a CA bundle, so torch's weight download (urllib) fails with
# CERTIFICATE_VERIFY_FAILED; point it at certifi's or the system bundle unless the user set one
if not os.environ.get("SSL_CERT_FILE"):
    for _ca in ([__import__("certifi").where()] if __import__("importlib.util").util.find_spec("certifi") else []) + ["/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt"]:
        if os.path.exists(_ca):
            os.environ["SSL_CERT_FILE"] = _ca
            break

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

UFM_ID = "infinity1096/UFM-Base-DINOv2L-init"


class Raft:
    """RAFT (torchvision): video optical flow — small motions between frames of one scene (.venv-flow)"""
    name = "raft"

    def __init__(self, iters, maxside):
        import torch
        from torchvision.models.optical_flow import Raft_Large_Weights, raft_large
        from morph import flow_prep
        self.torch, self.prep_fn, self.iters, self.maxside = torch, flow_prep, iters, maxside
        self.dev = "mps" if torch.backends.mps.is_available() else ("cuda" if torch.cuda.is_available() else "cpu")
        self.model = raft_large(weights=Raft_Large_Weights.C_T_SKHT_V2).eval().to(self.dev)

    def __call__(self, src, sal, dst, dal):
        """flow src → dst (same size), in px; no confidence of its own"""
        hs, ws = sal.shape
        k = min(2.0, self.maxside / max(ws, hs))
        W, H = int(round(ws * k)) // 8 * 8 or 8, int(round(hs * k)) // 8 * 8 or 8
        prep = lambda rgb, al: self.prep_fn(np.clip(cv2.resize(rgb, (W, H), interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC), 0, 1),
                                            cv2.resize(al, (W, H), interpolation=cv2.INTER_LINEAR))
        ten = lambda x: (self.torch.from_numpy(x).permute(2, 0, 1)[None] * 2 - 1).float().to(self.dev)
        with self.torch.no_grad():
            f = self.model(ten(prep(src * sal[..., None], sal)), ten(prep(dst, dal)), num_flow_updates=self.iters)[-1][0].permute(1, 2, 0).cpu().numpy()
        f = cv2.resize(f, (ws, hs), interpolation=cv2.INTER_AREA)
        return f[..., 0] * (ws / W), f[..., 1] * (hs / H), None


class Ufm:
    """UFM (UniFlowMatch, CMU 2025): dense correspondence between two different photos — wide baseline, other light /
    pose / expression — plus where they see the same thing (covisibility). Base model, DINOv2-L init (.venv-ufm)"""
    name = "ufm"

    def __init__(self):
        import torch
        from uniflowmatch.models.ufm import UniFlowMatchConfidence
        self.torch = torch
        # UFM's DINOv2 encoder is built through torch.hub, which would fetch DINOv2's code from GitHub *and* its own
        # pretrained weights (~1.2 GB) that UFM's checkpoint then replaces: build it from a local copy of the code
        # (~/.cache/mvgen/src/dinov2, git clone --depth 1 https://github.com/facebookresearch/dinov2) without weights
        hub_dir = os.path.join(os.path.expanduser("~"), ".cache", "mvgen", "src", "dinov2")
        if os.path.isdir(hub_dir) and not getattr(torch.hub, "_mvgen_local", False):
            orig = torch.hub.load

            def load(repo, model, *args, **kw):
                if repo == "facebookresearch/dinov2":
                    return orig(hub_dir, model, source="local", pretrained=False)
                return orig(repo, model, *args, **kw)
            torch.hub.load, torch.hub._mvgen_local = load, True
        self.dev = "mps" if torch.backends.mps.is_available() else ("cuda" if torch.cuda.is_available() else "cpu")
        # a local copy (~/.cache/mvgen/ufm-base-dinov2l: config.json + model.safetensors) when there is one, else the hub
        local = os.path.join(os.path.expanduser("~"), ".cache", "mvgen", "ufm-base-dinov2l")
        src = local if os.path.exists(os.path.join(local, "model.safetensors")) else UFM_ID
        self.model = UniFlowMatchConfidence.from_pretrained(src).eval().to(self.dev)

    def __call__(self, src, sal, dst, dal):
        """flow src → dst (same size), in px, + covisibility 0..1"""
        u8 = lambda im, al: self.torch.from_numpy(np.clip(im * al[..., None] * 255 + 0.5, 0, 255).astype(np.uint8))
        with self.torch.no_grad():
            r = self.model.predict_correspondences_batched(source_image=u8(src, sal).to(self.dev), target_image=u8(dst, dal).to(self.dev))
        f = r.flow.flow_output[0].float().cpu().numpy()
        cov = r.covisibility.mask[0].float().cpu().numpy() if r.covisibility is not None else None
        return f[0], f[1], cov


def engine_of(name, iters, maxside):
    if name == "ufm":
        return Ufm()
    return Raft(iters, maxside)


def asset_key(src):
    return re.sub(r"[^A-Za-z0-9._-]", "_", src.replace("/", "__"))


def load(path):
    im = cv2.imread(path, cv2.IMREAD_UNCHANGED)
    if im is None:
        raise SystemExit(f"can't read {path}")
    if im.dtype != np.uint8:
        im = (im / 257).astype(np.uint8) if im.dtype == np.uint16 else np.clip(im, 0, 255).astype(np.uint8)
    if im.ndim == 2:
        im = cv2.cvtColor(im, cv2.COLOR_GRAY2BGRA)
    elif im.shape[2] == 3:
        im = cv2.cvtColor(im, cv2.COLOR_BGR2BGRA)
    im = cv2.cvtColor(im, cv2.COLOR_BGRA2RGBA).astype(np.float32) / 255
    return im[..., :3], im[..., 3]


def grid_of(d, al, step):
    """a dense vector field (source px) → the coarse grid: area-averaged where the subject is, filled from around it elsewhere"""
    h, w = al.shape
    gw, gh = int(np.ceil(w / step)) + 1, int(np.ceil(h / step)) + 1
    gx = cv2.resize(d * al[..., None], (gw, gh), interpolation=cv2.INTER_AREA)
    ga = cv2.resize(al, (gw, gh), interpolation=cv2.INTER_AREA)
    g = gx / np.maximum(ga[..., None], 1e-3)
    known = (ga > 0.2).astype(np.float32)
    if known.all():
        return g, gw, gh
    gk = g * known[..., None]
    filled = g.copy()
    for sig in (2, 5, 12, 40):
        bl = cv2.GaussianBlur(gk, (0, 0), sig)
        bk = cv2.GaussianBlur(known, (0, 0), sig)
        est = bl / np.maximum(bk[..., None], 1e-4)
        use = (known < 0.5) & (bk > 1e-3)
        filled[use] = est[use]
        gk = np.where((known[..., None] > 0.5) | use[..., None], filled, 0)
        known = np.maximum(known, use.astype(np.float32))
    return filled, gw, gh


def matte(project, rel, shape):
    """a layer's matte as alpha 0..1 at the picture's size (the red channel of its mask)"""
    h, w = shape
    if not rel or rel == "-" or not os.path.exists(os.path.join(project, rel)):
        return np.ones((h, w), np.float32)
    im = cv2.imread(os.path.join(project, rel), cv2.IMREAD_UNCHANGED)
    if im is None:
        return np.ones((h, w), np.float32)
    im = cv2.resize(im, (w, h), interpolation=cv2.INTER_LINEAR).astype(np.float32) / 255
    a = im[..., 2] if im.ndim == 3 else im  # BGR(A)
    # a little beyond the edge, so the flow there is still the layer's
    r = max(2, int(0.01 * np.hypot(w, h)))
    return np.clip(cv2.dilate(a, np.ones((r, r), np.uint8)), 0, 1)


def confidence(tx, ty, ux_b, uy_b, wd, hd):
    """round trip: a spot → the other picture (tx, ty) → back (the other flow, sampled there): 1 where it returns"""
    hs, ws = tx.shape
    X, Y = np.meshgrid(np.arange(ws, dtype=np.float32), np.arange(hs, dtype=np.float32))
    mx, my = X + tx, Y + ty
    bx = cv2.remap(ux_b, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    by = cv2.remap(uy_b, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    err = np.hypot(tx + bx, ty + by)
    tau = max(2.0, 0.01 * np.hypot(ws, hs))
    c = np.clip(1 - (err - tau) / (2 * tau), 0, 1)
    out = (mx < 0) | (my < 0) | (mx > wd - 1) | (my > hd - 1)
    c[out] = 0
    return c


def conf_grid(c, al, gw, gh):
    ga = cv2.resize(al, (gw, gh), interpolation=cv2.INTER_AREA)
    g = cv2.resize(c * al, (gw, gh), interpolation=cv2.INTER_AREA) / np.maximum(ga, 1e-3)
    g[ga < 0.2] = 1  # outside the subject: no say
    return np.clip(np.round(g * 255), 0, 255).astype(np.uint8)


def mesh_map(ps, pd, tris, src_shape, dst_shape):
    """per pixel of the source picture: its spot in the other picture through the guide mesh (piecewise affine between
    the placed points, smoothed), else the same spot of the frame (proportionally) — float32 (h, w, 2), other picture's px"""
    hs, ws = src_shape
    hd, wd = dst_shape
    X, Y = np.meshgrid(np.arange(ws, dtype=np.float32), np.arange(hs, dtype=np.float32))
    M = np.dstack([X * (wd / ws), Y * (hd / hs)]).astype(np.float32)
    if ps is None or not len(tris):
        return M
    for t in tris:
        S, Dd = ps[t].astype(np.float32), pd[t].astype(np.float32)
        area = lambda T: abs((T[1, 0] - T[0, 0]) * (T[2, 1] - T[0, 1]) - (T[1, 1] - T[0, 1]) * (T[2, 0] - T[0, 0]))
        if area(S) < 1 or area(Dd) < 0.25:
            continue
        x0, y0 = np.floor(S.min(0)).astype(int)
        x1, y1 = np.ceil(S.max(0)).astype(int) + 1
        x0, y0, x1, y1 = max(0, x0), max(0, y0), min(ws, x1), min(hs, y1)
        if x1 <= x0 or y1 <= y0:
            continue
        m = np.zeros((y1 - y0, x1 - x0), np.uint8)
        cv2.fillConvexPoly(m, np.round((S - [x0, y0]) * 16).astype(np.int32), 1, lineType=cv2.LINE_8, shift=4)
        sel = m.astype(bool)
        A = cv2.getAffineTransform(S[:3], Dd[:3])
        xs, ys = X[y0:y1, x0:x1][sel], Y[y0:y1, x0:x1][sel]
        sub = M[y0:y1, x0:x1]
        sub[sel] = np.stack([A[0, 0] * xs + A[0, 1] * ys + A[0, 2], A[1, 0] * xs + A[1, 1] * ys + A[1, 2]], 1)
    # smoothed (σ ≈ 2% of the diagonal): the mesh's kinks at triangle edges would otherwise show in the pulled picture
    # and RAFT follows them — measured on real pairs, the smoothed guide is the one that never does worse than none
    sig = 0.02 * np.hypot(ws, hs)
    d = cv2.GaussianBlur(np.dstack([M[..., 0] - X, M[..., 1] - Y]), (0, 0), sig)
    return np.dstack([X + d[..., 0], Y + d[..., 1]]).astype(np.float32)


def tps_map(ps, pd, src_shape, dst_shape, smooth=1e-3):
    """per pixel of the source picture: its spot in the other picture by a thin-plate spline through the guide points
    (smooth everywhere, no triangles to flip when a head rolls) — float32 (h, w, 2), other picture's px"""
    hs, ws = src_shape
    hd, wd = dst_shape
    X, Y = np.meshgrid(np.arange(ws, dtype=np.float32), np.arange(hs, dtype=np.float32))
    base = np.dstack([X * (wd / ws), Y * (hd / hs)]).astype(np.float32)
    if ps is None or len(ps) < 3:
        return base
    sc = float(np.hypot(ws, hs))
    S = ps.astype(np.float64) / sc
    D = (pd.astype(np.float64) - ps.astype(np.float64) * [wd / ws, hd / hs]) / sc  # beyond the frame's own scaling
    n = len(S)
    U = lambda r2: np.where(r2 > 0, r2 * np.log(np.maximum(r2, 1e-20)), 0)
    K = U(((S[:, None, :] - S[None, :, :]) ** 2).sum(-1)) + smooth * np.eye(n)
    Pm = np.hstack([np.ones((n, 1)), S])
    A = np.zeros((n + 3, n + 3))
    A[:n, :n], A[:n, n:], A[n:, :n] = K, Pm, Pm.T
    W = np.linalg.solve(A, np.vstack([D, np.zeros((3, 2))]))
    G = np.stack([X.ravel(), Y.ravel()], 1).astype(np.float64) / sc
    out = np.empty((len(G), 2))
    for i in range(0, len(G), 65536):
        g = G[i:i + 65536]
        out[i:i + 65536] = U(((g[:, None, :] - S[None, :, :]) ** 2).sum(-1)) @ W[:n] + np.hstack([np.ones((len(g), 1)), g]) @ W[n:]
    return (base + (out * sc).reshape(hs, ws, 2)).astype(np.float32)


def dense(engine, src, sal, dst, dal, M):
    """the flow out of `src` into `dst` (per src px: where it lands in dst, minus where it is) + its covisibility (or
    None). `dst` is first pulled into src's frame through M (the guide mesh, or plain proportional), the engine finds
    what's left, and the two are chained: big motions come from the placed points, the detail from the flow."""
    hs, ws = sal.shape
    X, Y = np.meshgrid(np.arange(ws, dtype=np.float32), np.arange(hs, dtype=np.float32))
    pulled = cv2.remap(dst * dal[..., None], M[..., 0], M[..., 1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    pal = cv2.remap(dal, M[..., 0], M[..., 1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    fx, fy, cov = engine(src, sal, pulled, pal)
    qx, qy = X + fx, Y + fy
    # through M; past the frame's edge, carried on at the frame's scale (flow may point out of the picture)
    cx, cy = np.clip(qx, 0, ws - 1), np.clip(qy, 0, hs - 1)
    hd, wd = dal.shape
    tx = cv2.remap(M[..., 0], cx, cy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) + (qx - cx) * (wd / ws) - X
    ty = cv2.remap(M[..., 1], cx, cy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) + (qy - cy) * (hd / hs) - Y
    return tx, ty, cov


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("project")
    ap.add_argument("--pair", nargs=2, action="append", default=[], metavar=("A", "B"))
    ap.add_argument("--layer", nargs=5, action="append", default=[], metavar=("A", "B", "MASK_A", "MASK_B", "TAG"))
    ap.add_argument("--jobs", help="a JSON list of {a, b, ma?, mb?, tag?, guide?} (the editor's way: guides are too big for args)")
    ap.add_argument("--step", type=int, default=8)
    ap.add_argument("--max", type=int, default=1024, help="RAFT works at most at this size (longer side)")
    ap.add_argument("--iters", type=int, default=24)
    ap.add_argument("--engine", choices=["ufm", "raft"], default="raft", help="ufm: dense matching of two photos (.venv-ufm); raft: video flow (.venv-flow)")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    out_dir = os.path.join(a.project, "_phantasma", "analysis", "flow")
    os.makedirs(out_dir, exist_ok=True)
    engine = None
    jobs = [dict(a=pa, b=pb) for pa, pb in a.pair] + [dict(a=x[0], b=x[1], ma=x[2], mb=x[3], tag=x[4]) for x in a.layer]
    if a.jobs:
        jobs += json.load(open(a.jobs))
    if not jobs:
        raise SystemExit("nothing to do: --pair, --layer or --jobs")
    mt = lambda rel: os.path.getmtime(os.path.join(a.project, rel)) if rel and rel != "-" and os.path.exists(os.path.join(a.project, rel)) else 0
    for ji, job in enumerate(jobs):
        print(f"@progress pairs {ji} {len(jobs)}", flush=True)
        pa, pb, xa, xb, tag, guide = job["a"], job["b"], job.get("ma"), job.get("mb"), job.get("tag"), job.get("guide")
        # the guide: placed points of A and B (px) + triangles over them, as the editor's mesh has them
        gp = None
        if guide and len(guide.get("tris", [])) >= 3:
            gp = (np.array(guide["pa"], np.float32).reshape(-1, 2), np.array(guide["pb"], np.float32).reshape(-1, 2), np.array(guide["tris"], np.int64).reshape(-1, 3))
            if guide.get("a") == pb:  # given the other way round
                gp = (gp[1], gp[0], gp[2])
        ghash = guide.get("hash") if gp is not None else None
        # green screen key mattes (A, B; "-" = not keyed) + their ids: the screen doesn't count
        ka, kb = job.get("ka"), job.get("kb")
        kids = list(job.get("keys") or ["", ""])
        if asset_key(pb) < asset_key(pa):
            pa, pb, xa, xb = pb, pa, xb, xa
            ka, kb, kids = kb, ka, kids[::-1]
            if gp is not None:
                gp = (gp[1], gp[0], gp[2])
        base = os.path.join(out_dir, f"{asset_key(pa)}--{asset_key(pb)}" + (f".{tag}" if tag else ""))
        ma, mb = os.path.getmtime(os.path.join(a.project, pa)), os.path.getmtime(os.path.join(a.project, pb))
        masks = [mt(xa), mt(xb)]
        name = f"{pa} ↔ {pb}" + (f" [{tag}]" if tag else "") + (f" guided by {len(gp[0])} points" if gp is not None else "") + f" ({a.engine})"
        if not a.force and os.path.exists(base + ".json") and os.path.exists(base + ".bin"):
            try:
                j = json.load(open(base + ".json"))
                if j["a"]["mtime"] == ma and j["b"]["mtime"] == mb and j.get("masks", [0, 0]) == masks and j.get("conf") and j.get("guide") == ghash and j.get("engine", "raft") == a.engine and j.get("keys", ["", ""]) == kids:
                    print(f"{name}: up to date")
                    continue
            except Exception:
                pass
        (ra, aa), (rb, ab) = load(os.path.join(a.project, pa)), load(os.path.join(a.project, pb))
        if tag:
            aa = aa * matte(a.project, xa, aa.shape)
            ab = ab * matte(a.project, xb, ab.shape)
        aa = aa * matte(a.project, ka, aa.shape)
        ab = ab * matte(a.project, kb, ab.shape)
        (hA, wA), (hB, wB) = aa.shape, ab.shape
        if engine is None:
            t1 = time.time()
            engine = engine_of(a.engine, a.iters, a.max)
            print(f"{engine.name} loaded in {time.time() - t1:.1f}s", flush=True)
        t0 = time.time()
        # the guide: a thin-plate spline through the placed points (the mesh_map triangles flip when a head rolls)
        Mab = tps_map(gp[0] if gp else None, gp[1] if gp else None, (hA, wA), (hB, wB))
        Mba = tps_map(gp[1] if gp else None, gp[0] if gp else None, (hB, wB), (hA, wA))
        dense_ = {"a": dense(engine, ra, aa, rb, ab, Mab), "b": dense(engine, rb, ab, ra, aa, Mba)}
        vec, conf, meta = [], [], {}
        for side, al, (ws, hs), (wd, hd), o in (("a", aa, (wA, hA), (wB, hB), "b"), ("b", ab, (wB, hB), (wA, hA), "a")):
            tx, ty, cov = dense_[side]
            g, gw, gh = grid_of(np.dstack([tx, ty]), al, a.step)
            vec.append(np.clip(np.round(g * 16), -32000, 32000).astype(np.int16))
            # trust: the round trip A → B → A, and (UFM) whether both pictures see the spot at all
            c = confidence(tx, ty, dense_[o][0], dense_[o][1], wd, hd)
            if cov is not None:
                c = np.minimum(c, np.clip(cov, 0, 1))
            conf.append(conf_grid(c, al, gw, gh))
            meta[side] = {"src": pa if side == "a" else pb, "w": ws, "h": hs, "gw": gw, "gh": gh, "mtime": ma if side == "a" else mb}
        with open(base + ".bin.tmp", "wb") as fh:
            fh.write(np.concatenate([v.ravel() for v in vec]).tobytes())
            fh.write(np.concatenate([c.ravel() for c in conf]).tobytes())
        os.replace(base + ".bin.tmp", base + ".bin")
        json.dump({**meta, "step": a.step, "unit": 16, "conf": True, "masks": masks, "keys": kids, "guide": ghash, "engine": a.engine}, open(base + ".json.tmp", "w"))
        os.replace(base + ".json.tmp", base + ".json")
        print(f"{name}: {time.time() - t0:.1f}s", flush=True)
    print(f"@progress pairs {len(jobs)} {len(jobs)}", flush=True)


if __name__ == "__main__":
    main()
