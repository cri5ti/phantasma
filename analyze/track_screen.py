#!/usr/bin/env python3
"""Screen tracking for the Screen pin effect: a flat screen followed through camera footage, as four corners per frame.

Two ways, chosen by looking at the placed area:
- edges: the screen shows one flat colour (green, blue, white…) that differs from its frame. Its four edges are measured on
  every frame, to a fraction of a pixel, and the corners are where they cross. There is nothing to follow inside a flat
  colour, so points are only used (on the frame and around it) for edges that are hidden or out of the picture.
- points: anything else. CoTracker3 follows a grid of points on the screen's plane (the screen plus a margin of bezel / frame,
  and optionally the chin below it, which is the same plane on a monitor), and a robust homography fits the plane.
Either way the corners exist when they are off-screen or hidden. The editor's Screen pin effect reads the result.

Setup (once):
  python3.11 -m venv .venv-track
  .venv-track/bin/pip install torch torchvision numpy opencv-python-headless scipy "git+https://github.com/facebookresearch/co-tracker.git"
  (the first run that needs points downloads the CoTracker3 weights, ~100 MB)

  .venv-track/bin/python analyze/track_screen.py VIDEO --ref 1.48 --corners "x,y x,y x,y x,y" --out FILE.json
     [--key "S x,y x,y x,y x,y"]… [--from S --to S] [--margin 0.06] [--below 0] [--width 960] [--mode auto|edges|points]
corners: TL TR BR BL of the screen on the reference frame, in the video's own pixels. key: the same on more frames.
"""
import argparse, json, os, sys
import cv2, numpy as np
from mvsettings import device

os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

UNIT = np.array([[0, 0], [1, 0], [1, 1], [0, 1]], np.float64)
# the screen's edges in its own plane: the first corner, the way along, the way out
EDGES = [((0, 0), (1, 0), (0, -1)), ((1, 0), (0, 1), (1, 0)), ((1, 1), (-1, 0), (0, 1)), ((0, 1), (0, -1), (-1, 0))]


def progress(what, done, total, detail=""):
    print(f"@progress {what} {done} {total} {detail}".rstrip(), flush=True)



def exact(src, dst):
    """the homography through four pairs, in doubles"""
    A = []
    for (x, y), (u, v) in zip(src, dst):
        A += [[x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]]
    A = np.array(A, np.float64)
    return np.append(np.linalg.solve(A[:, :8], A[:, 8]), 1).reshape(3, 3)


def warp(H, pts):
    p = np.asarray(pts, np.float64).reshape(-1, 2)
    q = np.c_[p, np.ones(len(p))] @ H.T
    return q[:, :2] / q[:, 2:]


def size_of(c):
    """a quad's width and height (px)"""
    n = np.linalg.norm
    return (n(c[1] - c[0]) + n(c[2] - c[3])) / 2, (n(c[3] - c[0]) + n(c[2] - c[1])) / 2


def usable(c, like=None):
    """a quad that can be a screen: convex, the right way round, and not much larger or smaller than the last one"""
    a = np.array([np.cross(np.append(c[(i + 1) % 4] - c[i], 0), np.append(c[(i + 2) % 4] - c[(i + 1) % 4], 0))[2] for i in range(4)])
    if not (np.isfinite(c).all() and (np.all(a > 1) or np.all(a < -1))): return False
    return like is None or 0.7 < np.sqrt(cv2.contourArea(np.float32(c)) / max(1, cv2.contourArea(np.float32(like)))) < 1.4


# ---- edges -------------------------------------------------------------------------------------------------------------

def sample(img, pts):
    return cv2.remap(img, np.float32(pts[..., 0]), np.float32(pts[..., 1]), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).astype(np.float32)


def screen_colour(img, quad, inset=0.15):
    """the colour the screen shows, and how much of it does"""
    g = np.linspace(inset, 1 - inset, 40)
    p = warp(exact(UNIT, quad), np.stack(np.meshgrid(g, g), -1).reshape(-1, 2)).reshape(40, 40, 2)
    h, w = img.shape[:2]
    inside = (p[..., 0] > 1) & (p[..., 0] < w - 2) & (p[..., 1] > 1) & (p[..., 1] < h - 2)
    if inside.sum() < 100: return None, 0.0
    px = sample(img, p)[inside]
    c = np.median(px, 0)
    return c, float((np.linalg.norm(px - c, axis=1) < 45).mean())


def edge_points(img, quad, k, colour, inn, out, n=140):
    """where the screen's colour ends along edge k, on rays from inside the screen outward: the points found (px)"""
    h, w = img.shape[:2]
    o, along, away = (np.array(v, np.float64) for v in EDGES[k])
    H = exact(UNIT, quad)
    s = np.linspace(0.04, 0.96, n)[:, None]
    base = o + s * along
    a, b = warp(H, base - inn * away), warp(H, base + out * away)
    m = int(np.clip(np.median(np.linalg.norm(b - a, axis=1)) * 3, 24, 3000))  # (three samples a pixel)
    f = np.linspace(0, 1, m)[None, :, None]
    ray = a[:, None] + (b - a)[:, None] * f
    inside = (ray[..., 0] > 1.5) & (ray[..., 0] < w - 2.5) & (ray[..., 1] > 1.5) & (ray[..., 1] < h - 2.5)
    px = sample(img, ray)
    step = np.linalg.norm(b - a, axis=1) / (m - 1)
    head = max(3, int(m * inn / (inn + out) * 0.35))
    found = []
    for i in range(n):
        own = np.median(px[i, :head], 0)  # (the screen's colour here: it may be darker toward a side)
        if not inside[i, :head].all() or np.linalg.norm(own - colour) > 60: continue
        d = np.linalg.norm(px[i] - own, axis=1)
        d[~inside[i]] = np.nan
        need = max(2, int(2.5 / step[i]))
        over = d > 50
        run = np.convolve(over, np.ones(need), "valid") >= need
        if not run.any(): continue
        j = int(np.argmax(run))
        reach = j + max(need, int(max(5.0, 0.02 * np.linalg.norm(b[i] - a[i])) / step[i]))
        if reach >= m or not inside[i, :reach].all(): continue
        half = 0.5 * (np.median(d[:head]) + d[j:reach].max())
        after = np.nonzero(d[: reach + 1] >= half)[0]
        after = after[after >= max(1, j - need)]
        if not len(after): continue
        q = int(after[0])
        lo, hi = d[q - 1], d[q]
        x = q - 1 + (float((half - lo) / (hi - lo)) if hi > lo else 1.0)
        found.append(a[i] + (b[i] - a[i]) * np.clip(x / (m - 1), 0, 1))
    return np.array(found).reshape(-1, 2)


def fit_line(p, rng, thr=0.8, where=None):
    """the line most points lie on, as (a point, a direction, the points on it). `where`: a line it should be near (a point, its normal,
    a distance): of two lines, a nearer one needs fewer points"""
    if len(p) < 8: return None
    i, j = rng.integers(0, len(p), (2, 300))
    d = p[j] - p[i]
    ln = np.linalg.norm(d, axis=1)
    ok = ln > 0.15 * np.linalg.norm(p.max(0) - p.min(0))
    if not ok.any(): return None
    i, d = i[ok], d[ok] / ln[ok, None]
    off = np.abs((p[None, :, 0] - p[i, 0, None]) * d[:, 1, None] - (p[None, :, 1] - p[i, 1, None]) * d[:, 0, None])
    votes = (off < thr).sum(1).astype(float)
    if where is not None:
        c, nrm, reach = where
        away = np.maximum(np.abs((p[i] - c) @ nrm), np.abs((p[j[ok]] - c) @ nrm))
        votes /= 1 + (away / reach) ** 2
    on = off[np.argmax(votes)] < thr
    for _ in range(4):
        if on.sum() < 8: return None
        c = p[on].mean(0)
        v = np.linalg.svd(p[on] - c)[2][0]
        on = np.abs((p[:, 0] - c[0]) * v[1] - (p[:, 1] - c[1]) * v[0]) < thr
    return c, v, p[on]


def cross(l1, l2):
    (p, d), (q, e) = l1[:2], l2[:2]
    den = d[0] * e[1] - d[1] * e[0]
    if abs(den) < 1e-6: return np.array([np.nan, np.nan])
    return p + d * (((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den)


def find_edges(img, quad, colour, inn, out, gate, rng):
    """the four edges near a quad: a line each, or None for one that does not show well enough"""
    lines = []
    for k in range(4):
        a, b = quad[k], quad[(k + 1) % 4]
        n = np.array([a[1] - b[1], b[0] - a[0]]) / max(1e-6, np.linalg.norm(b - a))
        p = edge_points(img, quad, k, colour, inn, out)
        if len(p) and gate: p = p[np.abs((p - a) @ n) < gate]  # (what stops the colour far from where the edge must be is in front of it)
        l = fit_line(p, rng, where=(a, n, 0.2 * gate) if gate else None)
        if l is not None:
            span = np.ptp(l[2] @ l[1])
            if len(l[2]) < 12 or len(l[2]) < 0.4 * len(p) or span < 0.07 * np.linalg.norm(b - a): l = None
        lines.append(l)
    return lines


def corners_of(lines):
    return np.array([cross(lines[(k + 3) % 4], lines[k]) for k in range(4)])


class Shape:
    """the screen as a thing: a rectangle of some proportion, seen through some lens. Known from the frames where all of it shows, it
    tells where the edge is that does not: three edges are enough to place it"""

    def __init__(self, focal, aspect, centre):
        self.f, self.aspect, self.centre = focal, aspect, np.asarray(centre, np.float64)
        self.solid = np.array([[-aspect, -1, 0], [aspect, -1, 0], [aspect, 1, 0], [-aspect, 1, 0]], np.float64) / 2

    def project(self, pose):
        p = self.solid @ cv2.Rodrigues(np.asarray(pose[:3], np.float64))[0].T + pose[3:]
        return p[:, :2] / np.maximum(p[:, 2:], 1e-3) * self.f + self.centre

    def pose(self, quad):
        """the pose a quad is seen in"""
        from scipy.optimize import least_squares
        K = np.array([[self.f, 0, self.centre[0]], [0, self.f, self.centre[1]], [0, 0, 1]], np.float64)
        ok, r, t = cv2.solvePnP(self.solid, np.float64(quad), K, None, flags=cv2.SOLVEPNP_ITERATIVE)
        x = np.r_[r.ravel(), t.ravel()]
        if not ok or not np.isfinite(x).all() or x[5] <= 0: x = np.array([0, 0, 0, 0, 0, self.f / max(1, size_of(quad)[1])], np.float64)
        return least_squares(lambda x: (self.project(x) - quad).ravel(), x, x_scale="jac", max_nfev=60).x

    @staticmethod
    def of(quads, w, h):
        """the shape that explains the quads best, and how far off it is (px)"""
        from scipy.optimize import least_squares
        quads = [quads[i] for i in np.unique(np.linspace(0, len(quads) - 1, 10).astype(int))]
        f0 = 1.2 * max(w, h); centre = (w / 2 - 0.5, h / 2 - 0.5)
        best = None
        for k in (0.7, 1.0, 1.6):
            wpx, hpx = size_of(quads[len(quads) // 2])
            s = Shape(f0 * k, wpx / max(hpx, 1), centre)
            x0 = np.r_[0.0, 0.0, np.concatenate([s.pose(q) for q in quads])]

            def res(x):
                m = Shape(s.f * np.exp(x[0]), s.aspect * np.exp(x[1]), centre)
                # (a screen seen from the front tells little of the lens: then an ordinary one)
                return np.r_[np.concatenate([(m.project(x[2 + i * 6:8 + i * 6]) - q).ravel() for i, q in enumerate(quads)]), np.log(s.f * np.exp(x[0]) / f0) / 0.5]
            o = least_squares(res, x0, x_scale="jac", loss="soft_l1", max_nfev=80)
            if best is None or o.cost < best[0]:
                best = (o.cost, Shape(s.f * np.exp(o.x[0]), s.aspect * np.exp(o.x[1]), centre), float(np.sqrt(np.mean(o.fun[:-1] ** 2))))
        return best[1], best[2]


def odd_one(lines, pred, fresh, tol):
    """the edge that does not move with the others: something in front of the screen, whose own edge was taken for it. From one frame to the
    next a screen moves, turns and grows as a whole; None when all four do"""
    p = [l[2] for l in lines]
    c = pred.mean(0)

    def off(ks):
        """how far edge by edge the lines are from the screen as it was, moved as the edges `ks` say"""
        A, y = [], []
        for k in range(4):
            a, b = pred[k], pred[(k + 1) % 4]; d = (b - a) / np.linalg.norm(b - a); n = np.array([d[1], -d[0]])
            # two points of the measured line, at the ends of what was seen of it, as distances from where the edge was
            s = (p[k] - a) @ d; e = [s.min(), s.max()]
            fit = np.polyfit(s, (p[k] - a) @ n, 1)
            for x in e:
                q = a + d * x - c
                A.append([n[0], n[1], q @ n, -q[1] * n[0] + q[0] * n[1]]); y.append(np.polyval(fit, x))
        A, y = np.array(A), np.array(y)
        rows = [i for k in ks for i in (2 * k, 2 * k + 1)]
        m = np.linalg.lstsq(A[rows], y[rows], rcond=None)[0]
        r = np.abs(A @ m - y).reshape(4, 2).max(1)
        return r
    if (off(range(4)) <= tol * fresh).all(): return None
    rest = [max(off([j for j in range(4) if j != k])[[j for j in range(4) if j != k]]) for k in range(4)]
    k = int(np.argmin(rest))
    return k if rest[k] <= tol and off([j for j in range(4) if j != k])[k] > tol * fresh[k] else None


def again(img, pred, k, colour, rng):
    """an edge that was lost, looked for further out: a clear one, nearly its whole length and in its direction, and how far it is from where
    it was thought to be (a fraction of the screen's size)"""
    p = edge_points(img, pred, k, colour, 0.3, 0.2)
    l = fit_line(p, rng) if len(p) > 95 else None
    a, b = pred[k], pred[(k + 1) % 4]; d = (b - a) / np.linalg.norm(b - a)
    if l is None or len(l[2]) < 95 or abs(l[1] @ d) < 0.99: return None
    return l, float((l[0] - a) @ np.array([d[1], -d[0]])) / max(size_of(pred))


def solve(lines, pred, plane=None, seen=None, shape=None, last=None, loose=4.0):
    """the quad that fits the edges that show, and points of the plane where they were seen, staying near `pred` where neither tells.
    With a shape it stays that screen, and goes on from `last`, the last quad that was measured whole"""
    from scipy.optimize import least_squares
    ed = [(k, l[2]) for k, l in enumerate(lines) if l is not None]
    if shape is None: x0, quad = pred.ravel(), lambda x: x.reshape(4, 2)
    else:
        rest = last - shape.project(shape.pose(last))  # (what the shape does not explain there)
        x0, quad = shape.pose(pred - rest), lambda x: shape.project(x) + rest

    def res(x):
        c = quad(x); r = [((c - pred) / (loose if shape is None else loose * 3)).ravel()]
        for k, p in ed:
            a, b = c[k], c[(k + 1) % 4]; d = (b - a) / max(1e-6, np.linalg.norm(b - a))
            r.append(((p[:, 0] - a[0]) * d[1] - (p[:, 1] - a[1]) * d[0]) / 0.3)
        if plane is not None and len(plane):
            try: r.append(((warp(exact(UNIT, c), plane) - seen) / 1.2).ravel())
            except np.linalg.LinAlgError: r.append(np.full(len(plane) * 2, 1e3))
        return np.concatenate(r)
    return quad(least_squares(res, x0, loss="soft_l1", x_scale="jac" if shape is not None else 1.0, max_nfev=60).x)


def by_edges(frames, ref, placed, points):
    """every frame's quad from the screen's edges; None when this screen has none to go by. `points()` follows points, if it comes to that"""
    rng = np.random.default_rng(7)
    colour, share = screen_colour(frames[ref], placed)
    if colour is None or share < 0.85: return None
    q0 = placed
    for inn, out in ((0.3, 0.25), (0.15, 0.1), (0.1, 0.06), (0.1, 0.06)):  # (the placing may be rough: the edges are looked for further out first)
        lines = find_edges(frames[ref], q0, colour, inn, out, None, rng)
        if any(l is None for l in lines): return None
        q0 = corners_of(lines)
        if not usable(q0): return None
    # it has to be the screen that was meant
    w, h = size_of(placed)
    if np.abs(q0 - placed).max() > 0.25 * max(w, h): return None

    T = len(frames)

    def run(shape, follow, say, clear=False):
        """`clear`: only as far as all four edges show"""
        quads, shows, n = [None] * T, np.zeros((T, 4), bool), 0
        quads[ref], shows[ref] = q0, True
        for way in (1, -1):
            c0, v, col, lost, whole, gone, back = q0, np.zeros((4, 2)), colour, 0, q0, np.zeros(4), [(0, 0.0)] * 4
            for t in range(ref + way, T if way > 0 else -1, way):
                pred = c0 + v
                size = max(size_of(pred))
                now, part = screen_colour(frames[t], pred)
                if now is not None and part > 0.5 and np.linalg.norm(now - col) < 60: col = now  # (its brightness may change)
                gate = 0.025 * size + 1.5 * np.abs(v).max() + 0.004 * size * min(lost, 8)
                lines = find_edges(frames[t], pred, col, 0.1, 0.06, gate, rng)
                found = False
                if shape is not None:
                    for k in range(4):
                        l = again(frames[t], pred, k, col, rng) if gone[k] and lines[k] is None else None
                        if l is None: back[k] = (0, 0.0); continue
                        # (it is the screen's when it keeps its place on it for some frames: what passes in front does not)
                        back[k] = (back[k][0] + 1 if abs(l[1] - back[k][1]) < 0.004 else 1, l[1])
                        if back[k][0] >= 4: lines[k] = l[0]; found = True
                if all(l is not None for l in lines) and not found:
                    k = odd_one(lines, pred, 1 + 2.0 * gone, max(1.5, 0.004 * size))
                    if k is None and shape is not None:
                        q = corners_of(lines)
                        if np.abs(shape.project(shape.pose(q)) - q).max() > 3 * slack:  # (not the screen's shape: the edge that is furthest from where the others put it)
                            sets = [[None if j == i else l for j, l in enumerate(lines)] for i in range(4)]
                            k = int(np.argmin([np.abs(solve(ls, pred, None, None, shape, whole) - pred).max() for ls in sets]))
                    if k is not None: lines[k] = None
                was = gone
                gone = np.array([0 if l is not None else min(g + 1, 8) for l, g in zip(lines, gone)])
                if all(l is not None for l in lines) and usable(corners_of(lines), c0): 
                    c = corners_of(lines)
                    if lost and shape is not None:
                        # what was thought of the edges that were lost, against where they are: the difference is spread over the gap
                        est = solve([None if g else l for l, g in zip(lines, was)], pred, None, None, shape, whole)
                        if usable(est, c):
                            D = warp(np.linalg.inv(exact(UNIT, est)), c) - UNIT
                            for i in range(1, lost + 1): quads[t - way * i] = warp(exact(UNIT, quads[t - way * i]), UNIT + D * (1 - i / (lost + 1)))
                    whole, lost = c, 0
                elif clear: break
                else:
                    plane = seen = None
                    if follow is not None and sum(l is not None for l in lines) < 3:
                        tr, vis, pl = follow
                        plane, seen = pl[vis[t]], tr[t][vis[t]]
                    c = solve(lines, pred, plane, seen, shape, whole)
                    if not usable(c, c0): c = pred if usable(pred, c0) else c0
                    lost += 1
                shows[t] = [l is not None for l in lines]
                v = c - c0 if not lost else 0.5 * v + 0.5 * (c - c0) if shape is not None and shows[t].sum() > 2 else 0.7 * v
                quads[t] = c0 = c
                n += 1
                if n % 8 == 0: progress("track", n, T, say)
        return np.array([q0 if q is None else q for q in quads]), shows

    say = "measuring the screen's edges"
    slack, shape = 1.0, None
    quads, shows = run(None, None, say, clear=True)
    if not shows.all():
        # an edge is hidden or out of the picture somewhere: the frames up to there tell the screen's shape, that carries the track
        # over the gap, and all the clear frames together tell the shape better
        h, w = frames[ref].shape[:2]
        for _ in range(2):
            shape, off = Shape.of(quads[shows.all(1)], w, h)
            if off > 0.01 * max(size_of(q0)): shape = None  # (a lens that zooms, or not a rectangle)
            slack = max(1.0, off, 0.003 * max(size_of(q0)))
            quads, shows = run(shape, None, say)
            if shape is None: break
        if shape is None or (shows.sum(1) < 3).any():
            got = points(q0)
            if got is not None: quads, shows = run(shape, got, say)
    return q0, quads, 0.25 * shows.sum(1)


# ---- points ------------------------------------------------------------------------------------------------------------

def follow(frames, start, pts):
    """CoTracker3 from frame `start` to the end of `frames` and back to its beginning: every point's place, and whether it shows"""
    import torch
    dev = device(torch)
    model = torch.hub.load("facebookresearch/co-tracker", "cotracker3_online", trust_repo=True).to(dev)
    done = [0]; need = len(frames)

    def run(seg):
        step = model.step
        q = torch.tensor([[0, x, y] for x, y in pts], dtype=torch.float32)[None].to(dev)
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
    f_tr, f_vi = run(frames[start:])
    if start > 0:
        b_tr, b_vi = run(frames[start::-1])
        f_tr, f_vi = np.concatenate([b_tr[:0:-1], f_tr], 0), np.concatenate([b_vi[:0:-1], f_vi], 0)
    h, w = frames.shape[1:3]
    f_vi &= (np.abs(f_tr[..., 0] - w / 2) < w) & (np.abs(f_tr[..., 1] - h / 2) < h)
    return f_tr, f_vi


def plane_grid(img, quad, a, flat=False, least=24):
    """points to follow on the screen's plane, in plane units (the screen is 0..1) and px: the screen, a margin around it, and
    below it. `flat`: the screen shows nothing: only where there is something to see, and more of them on its rim"""
    wpx, hpx = size_of(quad)
    mv, mu = a.margin, a.margin * hpx / max(wpx, 1)
    u0, u1, v0, v1 = -mu, 1 + mu, -mv, 1 + mv + a.below
    nu = a.grid; nv = max(10, int(round(nu * (v1 - v0) * hpx / max((u1 - u0) * wpx, 1))))
    uu, vv = np.meshgrid(np.linspace(u0, u1, nu), np.linspace(v0, v1, nv))
    plane = np.stack([uu.ravel(), vv.ravel()], 1)
    ring = [] if not flat else [(o + s * np.array(al) + r * np.array([mu, mv]) * np.array(aw)) for o, al, aw in ((np.array(e[0], float), e[1], e[2]) for e in EDGES)
            for s in np.linspace(0, 1, nu * 2) for r in (0.0, 0.5)]
    if ring: plane = np.concatenate([plane, ring])
    pts = warp(exact(UNIT, quad), plane)
    h, w = img.shape[:2]
    keep = (pts[:, 0] > 2) & (pts[:, 0] < w - 2) & (pts[:, 1] > 2) & (pts[:, 1] < h - 2)
    plane, pts = plane[keep], pts[keep]
    if len(pts) < least: return None
    if not flat: return plane, pts
    grey = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY).astype(np.float32)
    detail = sample(cv2.cornerMinEigenVal(grey, 9, 3), pts[None])[0]
    rich = detail > max(1e-6, 0.02 * np.percentile(detail, 95))
    if rich.sum() >= 60: plane, pts = plane[rich], pts[rich]
    return plane, pts


def by_points(frames, keys, a):
    """every frame's quad from followed points: from each placed frame to the ones beside it, one fading into the other"""
    T = len(frames)
    total, weight, good = np.zeros((T, 4, 2)), np.zeros(T), np.zeros(T)
    for n, (at, quad) in enumerate(keys):
        lo = keys[n - 1][0] if n else 0
        hi = keys[n + 1][0] if n + 1 < len(keys) else T - 1
        grid = plane_grid(frames[at], quad, a)
        if grid is None: continue
        plane, pts = grid
        tr, vi = follow(frames[lo:hi + 1], at - lo, pts)
        for t in range(lo, hi + 1):
            m = vi[t - lo]
            if m.sum() < 8: continue
            H, inl = cv2.findHomography(plane[m], tr[t - lo][m], cv2.RANSAC, a.thr, maxIters=4000, confidence=0.999)
            if H is None: continue
            i = inl.ravel().astype(bool)
            H2 = cv2.findHomography(plane[m][i], tr[t - lo][m][i], 0)[0] if i.sum() >= 4 else None
            q = warp(H if H2 is None else H2, UNIT)
            if t == at: q = quad
            elif not usable(q): continue
            w = 1.0 if t == at or not (lo < at if t < at else hi > at) or (t < at and n == 0) or (t > at and n + 1 == len(keys)) else 1 - abs(t - at) / (at - lo if t < at else hi - at)
            if w <= 0: continue
            total[t] += w * q; weight[t] += w
            good[t] += w * min(1.0, i.sum() / 40) * min(1.0, 0.25 + i.sum() / max(1, int(m.sum())))
    ok = weight > 0
    if not ok.any(): return None
    total[ok] /= weight[ok, None, None]; good[ok] /= weight[ok]
    return total, good, ok


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--ref", type=float, required=True, help="reference time (s): a frame where the whole screen shows")
    ap.add_argument("--corners", required=True)
    ap.add_argument("--key", action="append", default=[], help="another placed frame: its time (s), then its corners")
    ap.add_argument("--from", dest="t_from", type=float, default=0.0)
    ap.add_argument("--to", dest="t_to", type=float, default=1e9)
    ap.add_argument("--margin", type=float, default=0.06, help="frame / bezel around the screen to follow too (fraction of its height)")
    ap.add_argument("--below", type=float, default=0.0, help="extra plane below the screen to follow (a monitor's chin), fraction of its height")
    ap.add_argument("--width", type=int, default=960, help="width the point tracker works at")
    ap.add_argument("--thr", type=float, default=2.5, help="homography fit tolerance (px at --width)")
    ap.add_argument("--grid", type=int, default=26, help="points followed across the screen's width")
    ap.add_argument("--mode", choices=["auto", "edges", "points"], default="auto")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()

    cap = cv2.VideoCapture(a.video)
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    W0, H0 = int(cap.get(3)), int(cap.get(4))
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

    def quad_of(words):
        c = np.array([[float(v) for v in p.split(",")] for p in words], np.float64)
        if c.shape != (4, 2): sys.exit("corners: four x,y points")
        return c
    frame_of = lambda s: min(total - 1, int(np.floor(s * fps + 0.05)))  # (the frame on screen at that second)
    first = (frame_of(a.ref), quad_of(a.corners.split()))
    keys = {first[0]: first[1]}
    for k in a.key:
        s, *words = k.split()
        keys.setdefault(frame_of(float(s)), quad_of(words))
    ref_f = first[0]
    lo = max(0, min(int(a.t_from * fps), *keys)); hi = min(total - 1, max(int(np.ceil(a.t_to * fps)), *keys))
    # two sizes: the edges are measured on (nearly) the whole picture, points are followed on a small one
    n = hi - lo + 1
    We = int(min(W0, 1920, np.sqrt(1.6e9 / n / 3 * W0 / H0)) // 2 * 2); He = int(round(H0 * We / W0 / 2) * 2)
    Wt = min(a.width, W0); Ht = int(round(H0 * Wt / W0 / 2) * 2)
    big, frames = [], []
    for i in range(hi + 1):
        if i < lo:
            if not cap.grab(): break
            continue
        ok, f = cap.read()
        if not ok: break
        f = cv2.cvtColor(f, cv2.COLOR_BGR2RGB)
        if a.mode != "points": big.append(f if (W0, H0) == (We, He) else cv2.resize(f, (We, He), interpolation=cv2.INTER_AREA))
        frames.append(cv2.resize(f, (Wt, Ht), interpolation=cv2.INTER_AREA))
        if (i - lo) % 16 == 0: progress("read", i - lo, n, "reading the footage")
    T = len(frames)
    if not 0 <= ref_f - lo < T: sys.exit("the reference frame is outside the footage")
    frames = np.stack(frames)
    # (a picture's pixel centres are at .5: what is measured on a smaller picture goes back with that)
    to = lambda c, w, h: (np.asarray(c, np.float64) + 0.5) * [w / W0, h / H0] - 0.5
    back = lambda c, w, h: (np.asarray(c, np.float64) + 0.5) * [W0 / w, H0 / h] - 0.5
    ref = ref_f - lo
    edge = None

    found, base = None, first[1]
    if a.mode != "points":
        def points(q0):
            if a.mode == "edges": return None
            q = to(back(q0, We, He), Wt, Ht)
            grid = plane_grid(frames[ref], q, a, flat=True)
            if grid is None: return None
            tr, vi = follow(frames, ref, grid[1])
            return to(back(tr, Wt, Ht), We, He), vi, grid[0]
        # (the first placed frame on which the whole screen can be measured)
        for f, q in sorted(keys.items(), key=lambda k: k[0] != ref_f):
            ref, base = f - lo, q
            found = by_edges(big, ref, to(q, We, He), points)
            if found is not None: break
    if found is not None:
        q0, quads, quality = found
        # the corners as placed go with the screen: where they were placed they are exactly that
        P = warp(np.linalg.inv(exact(UNIT, q0)), to(base, We, He))
        corners = np.array([back(warp(exact(UNIT, q), P), We, He) for q in quads])
        ok = np.ones(T, bool)
        edge = back(q0, We, He)
    elif a.mode == "edges": sys.exit("the screen has no edges to go by")
    else:
        big, ref, base = None, ref_f - lo, first[1]
        ks = [(f - lo, to(q, Wt, Ht)) for f, q in sorted(keys.items()) if 0 <= f - lo < T]
        got = by_points(frames, ks, a)
        if got is None: sys.exit("the screen could not be followed: too little of it shows on the placed frame")
        corners, quality, ok = got
        corners = back(corners, Wt, Ht)
    # frames without a fit take their nearest neighbour's corners (quality 0)
    idx = np.arange(T); gi = idx[ok]
    for t in idx[~ok]:
        corners[t] = corners[gi[np.argmin(abs(gi - t))]]
    data = []
    for t in range(T):
        data += [round(float(v), 3) for v in corners[t].ravel()] + [round(float(quality[t]), 3) if ok[t] else 0.0]
    json.dump({"v": 1, "w": W0, "h": H0, "fps": fps, "t0": lo / fps, "dt": 1 / fps, "n": T, "ref": (ref + lo) / fps, "by": "edges" if edge is not None else "points",
               "quad": [round(float(v), 2) for v in base.ravel()],
               **({"edge": [round(float(v), 3) for v in edge.ravel()]} if edge is not None else {}), "data": data}, open(a.out, "w"))
    progress("track", T, T, "done")


if __name__ == "__main__":
    main()
