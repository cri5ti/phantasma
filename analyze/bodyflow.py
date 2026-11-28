"""Optical-flow correspondence between every ordered pair of the cut-out faces from analyze/faces.py, for the body (hair, neck,
shoulders) of the facemorph layer — the landmark mesh only knows the face.

usage (from mvgen/, with the flow venv — see analyze/morph.py):
  .venv-flow/bin/python analyze/bodyflow.py "<project dir>" [--name faces1 | --dir footage/faces/faces1] [--step 8] [--up 2] [--iters 24]

out  <set folder>/flows.json  grid size and layout (set folder: footage/faces/<name>, or the older _phantasma/faces/<name>)
     <set folder>/flows.bin   int16 (1/16 px): for ordered pair (a, b) a vector per grid vertex, the
                                                   displacement that takes face a's pixel at that vertex onto face b
The flow is area-averaged onto a coarse grid (one vertex per --step source px); outside the subject it is filled from the
subject's flow, so the silhouette edge doesn't tear.
"""
import argparse
import json
import os
import sys
import time

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from morph import flow_prep  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("project")
    ap.add_argument("--name", default="faces1")
    ap.add_argument("--step", type=int, default=8)
    ap.add_argument("--up", type=float, default=2.0, help="RAFT runs on the images upscaled by this much")
    ap.add_argument("--iters", type=int, default=24)
    ap.add_argument("--dir", default=None, help="the set folder, relative to the project (default: footage/faces/<name>)")
    a = ap.parse_args()
    d = os.path.join(a.project, a.dir) if a.dir else os.path.join(a.project, "footage", "faces", a.name)
    if not a.dir and not os.path.exists(os.path.join(d, "faces.json")):
        d = os.path.join(a.project, "_phantasma", "faces", a.name)  # sets made before they moved into footage/
    meta = json.load(open(os.path.join(d, "faces.json")))
    w, h = meta["w"], meta["h"]
    ims, alphas = [], []
    for f in meta["faces"]:
        im = cv2.cvtColor(cv2.imread(os.path.join(d, f["file"]), cv2.IMREAD_UNCHANGED), cv2.COLOR_BGRA2RGBA)
        rgb = im[..., :3].astype(np.float32) / 255
        al = im[..., 3].astype(np.float32) / 255
        U = (int(round(w * a.up)), int(round(h * a.up)))
        rgb = cv2.resize(rgb * al[..., None], U, interpolation=cv2.INTER_CUBIC)
        al = cv2.resize(al, U, interpolation=cv2.INTER_LINEAR)
        ims.append(flow_prep(np.clip(rgb, 0, 1), al))
        alphas.append(cv2.resize(al, (w, h), interpolation=cv2.INTER_AREA))
    n = len(ims)

    import torch
    from torchvision.models.optical_flow import Raft_Large_Weights, raft_large

    dev = "mps" if torch.backends.mps.is_available() else ("cuda" if torch.cuda.is_available() else "cpu")
    model = raft_large(weights=Raft_Large_Weights.C_T_SKHT_V2).eval().to(dev)
    H2, W2 = ims[0].shape[:2]
    ph, pw = (-H2) % 8, (-W2) % 8
    ten = [(torch.from_numpy(np.pad(x, ((0, ph), (0, pw), (0, 0)), mode="edge")).permute(2, 0, 1)[None] * 2 - 1).float().to(dev) for x in ims]

    gw, gh = int(np.ceil(w / a.step)) + 1, int(np.ceil(h / a.step)) + 1
    out = np.zeros((n, n, gh, gw, 2), np.int16)
    for i in range(n):
        for j in range(n):
            if i == j:
                continue
            t0 = time.time()
            with torch.no_grad():
                f = model(ten[i], ten[j], num_flow_updates=a.iters)[-1][0].permute(1, 2, 0).cpu().numpy()[:H2, :W2]
            f = cv2.resize(f, (w, h), interpolation=cv2.INTER_AREA) / a.up  # source px
            al = alphas[i]
            # area-average onto the grid, weighted by the subject's alpha; fill the rest from what's around it
            gx = cv2.resize(f * al[..., None], (gw, gh), interpolation=cv2.INTER_AREA)
            ga = cv2.resize(al, (gw, gh), interpolation=cv2.INTER_AREA)
            g = gx / np.maximum(ga[..., None], 1e-3)
            known = (ga > 0.2).astype(np.float32)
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
            out[i, j] = np.clip(np.round(filled * 16), -32000, 32000).astype(np.int16)
            print(f"  {i + 1}→{j + 1}: {time.time() - t0:.1f}s, mean |flow| {np.linalg.norm(f[al > 0.5], axis=-1).mean():.1f}px", flush=True)
    out.tofile(os.path.join(d, "flows.bin"))
    json.dump({"n": n, "gw": gw, "gh": gh, "step": a.step, "unit": 16}, open(os.path.join(d, "flows.json"), "w"))
    print(f"wrote {out.nbytes // 1024} KB to {d}")


if __name__ == "__main__":
    main()
