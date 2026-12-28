#!/usr/bin/env python3
"""Screen tracking for the Screen pin effect: a flat screen followed through camera footage, as four corners per frame.

CoTracker3 follows a grid of points on the screen's plane (the screen plus a margin of bezel / frame, and optionally the
chin below it, which is the same plane on a monitor). Each frame a robust homography fits the plane, and the screen's
corners come out of it, also when they are off-screen or hidden. The editor's Screen pin effect reads the result.

Setup (once):
  python3.11 -m venv .venv-track
  .venv-track/bin/pip install torch torchvision numpy opencv-python-headless scipy "git+https://github.com/facebookresearch/co-tracker.git"
  (the first run downloads the CoTracker3 weights, ~100 MB)

  .venv-track/bin/python analyze/track_screen.py VIDEO --ref 1.48 --corners "x,y x,y x,y x,y" --out FILE.json
     [--from S --to S] [--margin 0.06] [--below 0] [--width 960]
corners: TL TR BR BL of the screen on the reference frame, in the video's own pixels.
"""
import argparse, json, os, sys
import cv2, numpy as np
from mvsettings import device

os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")


def progress(what, done, total, detail=""):
    print(f"@progress {what} {done} {total} {detail}".rstrip(), flush=True)


def unit_to(corners):
    return cv2.getPerspectiveTransform(np.float32([[0, 0], [1, 0], [1, 1], [0, 1]]), np.float32(corners))


def warp(H, pts):
    return cv2.perspectiveTransform(np.asarray(pts, np.float64).reshape(-1, 1, 2), H).reshape(-1, 2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--ref", type=float, required=True, help="reference time (s): a frame where the whole screen shows")
    ap.add_argument("--corners", required=True)
    ap.add_argument("--from", dest="t_from", type=float, default=0.0)
    ap.add_argument("--to", dest="t_to", type=float, default=1e9)
    ap.add_argument("--margin", type=float, default=0.06, help="frame / bezel around the screen to follow too (fraction of its height)")
    ap.add_argument("--below", type=float, default=0.0, help="extra plane below the screen to follow (a monitor's chin), fraction of its height")
    ap.add_argument("--width", type=int, default=960, help="width the tracker works at")
    ap.add_argument("--thr", type=float, default=2.5, help="homography fit tolerance (px at --width)")
    ap.add_argument("--grid", type=int, default=26, help="points followed across the screen's width")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()

    import torch

    cap = cv2.VideoCapture(a.video)
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    W0, H0 = int(cap.get(3)), int(cap.get(4))
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    ref_f = int(round(a.ref * fps))
    lo = max(0, min(int(a.t_from * fps), ref_f)); hi = min(total - 1, max(int(np.ceil(a.t_to * fps)), ref_f))
    sc = a.width / W0
    Wt, Ht = a.width, int(round(H0 * sc / 2) * 2)
    frames = []
    for i in range(hi + 1):
        if i < lo:
            if not cap.grab(): break
            continue
        ok, f = cap.read()
        if not ok: break
        frames.append(cv2.cvtColor(cv2.resize(f, (Wt, Ht), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB))
        if (i - lo) % 16 == 0: progress("read", i - lo, hi - lo + 1, "reading the footage")
    frames = np.stack(frames)
    T = len(frames)
    ref = ref_f - lo
    if not 0 <= ref < T:
        sys.exit("the reference frame is outside the footage")

    c = np.array([[float(v) for v in p.split(",")] for p in a.corners.split()], np.float64)
    if c.shape != (4, 2): sys.exit("corners: four x,y points")
    Hp = unit_to(c * sc)
    # the area followed, in plane units (the screen is 0..1): the screen, a margin around it, and below it
    wpx = (np.linalg.norm(c[1] - c[0]) + np.linalg.norm(c[2] - c[3])) / 2
    hpx = (np.linalg.norm(c[3] - c[0]) + np.linalg.norm(c[2] - c[1])) / 2
    mv, mu = a.margin, a.margin * hpx / max(wpx, 1)
    u0, u1, v0, v1 = -mu, 1 + mu, -mv, 1 + mv + a.below
    nu = a.grid; nv = max(10, int(round(nu * (v1 - v0) * hpx / max((u1 - u0) * wpx, 1))))
    uu, vv = np.meshgrid(np.linspace(u0, u1, nu), np.linspace(v0, v1, nv))
    plane = np.stack([uu.ravel(), vv.ravel()], 1)
    pts = warp(Hp, plane)
    keep = (pts[:, 0] > 2) & (pts[:, 0] < Wt - 2) & (pts[:, 1] > 2) & (pts[:, 1] < Ht - 2)
    plane, pts = plane[keep], pts[keep]
    if len(pts) < 24: sys.exit("too little of the screen shows on the reference frame")

    dev = device(torch)
    model = torch.hub.load("facebookresearch/co-tracker", "cotracker3_online", trust_repo=True).to(dev)
    done = [0]; need = T

    def run(seg, p0):
        step = model.step
        q = torch.tensor([[0, x, y] for x, y in p0], dtype=torch.float32)[None].to(dev)
        win, first, res, n = [], True, None, len(seg)
        for i in range(n):
            if i % step == 0 and i != 0:
                chunk = torch.from_numpy(np.stack(win[-step * 2:])).permute(0, 3, 1, 2)[None].float().to(dev)
                with torch.no_grad(): res = model(chunk, is_first_step=first, queries=q if first else None)
                first = False
                done[0] += step
                if done[0] % 24 < step: progress("track", min(done[0], need), need, "following the screen")
            win.append(seg[i])
        k = (n - 1) % step
        chunk = torch.from_numpy(np.stack(win if first else win[-(k + step + 1):])).permute(0, 3, 1, 2)[None].float().to(dev)
        with torch.no_grad(): res = model(chunk, is_first_step=first, queries=q if first else None)
        tr, vi = res
        return tr[0].cpu().numpy()[:n], (vi[0].cpu().numpy() > 0.5)[:n]

    progress("track", 0, need, "following the screen")
    f_tr, f_vi = run(frames[ref:], pts)
    if ref > 0:
        b_tr, b_vi = run(frames[ref::-1], pts)
        tracks = np.concatenate([b_tr[:0:-1], f_tr], 0); vis = np.concatenate([b_vi[:0:-1], f_vi], 0)
    else:
        tracks, vis = f_tr, f_vi

    unit = [[0, 0], [1, 0], [1, 1], [0, 1]]
    out = np.zeros((T, 9)); good = np.zeros(T, bool)
    for t in range(T):
        m = vis[t] & (np.abs(tracks[t, :, 0] - Wt / 2) < Wt) & (np.abs(tracks[t, :, 1] - Ht / 2) < Ht)
        if m.sum() < 8: continue
        H, inl = cv2.findHomography(plane[m], tracks[t, m], cv2.RANSAC, a.thr, maxIters=4000, confidence=0.999)
        if H is None: continue
        i = inl.ravel().astype(bool)
        H2, _ = cv2.findHomography(plane[m][i], tracks[t, m][i], 0)
        if H2 is not None: H = H2
        n_in = int(i.sum())
        out[t, :8] = (warp(H, unit) / sc).ravel()
        out[t, 8] = round(min(1.0, n_in / 40) * min(1.0, 0.25 + n_in / max(1, int(m.sum()))), 3)
        good[t] = True
    if not good.any(): sys.exit("the screen could not be followed")
    # frames without a fit take their nearest neighbour's corners (quality 0)
    idx = np.arange(T); gi = idx[good]
    for t in idx[~good]:
        out[t, :8] = out[gi[np.argmin(abs(gi - t))], :8]
    json.dump({"v": 1, "w": W0, "h": H0, "fps": fps, "t0": lo / fps, "dt": 1 / fps, "n": T, "ref": ref_f / fps,
               "quad": [round(float(v), 2) for v in c.ravel()], "data": [round(float(v), 2) if k % 9 != 8 else float(v) for k, v in enumerate(out.ravel())]},
              open(a.out, "w"))
    progress("track", need, need, "done")


if __name__ == "__main__":
    main()
