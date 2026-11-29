"""Mask refinement + inpainting for the layered morph (design/morph.md §3), kept running by the editor's server
(server/morphApi.ts) so the models stay loaded between requests: one JSON request per line on stdin, one JSON reply per
line on stdout ({"id", "ok": true, …} or {"id", "error"}); the log goes to stderr.

  cut      image, mask (the painted mask PNG: red = keep, green = drop), out, method ("sam" | "grabcut" | "matte"), edge (px)
           → out: RGBA PNG, the layer's cut — straight alpha, edge colours cleaned of the background (blur-fusion).
           The rough keep paint decides the object: SAM 2.1 gets its box + points sampled inside it (and in the drop
           paint as negatives) + the paint as a mask prompt, and the candidate mask agreeing best with the paint wins —
           missed painted parts are added as more points and it runs again. GrabCut needs no model; "matte" takes the
           paint as the shape (careful paint / face parsing) and only mattes its edge. Then a band of
           ±edge px around the edge is matted (ViTMatte) for soft hair / lash edges; drop paint always cuts.
  inpaint  image, mask (white = fill), out → out: the image with the masked part filled (LaMa)
  ping     → {"ok": true}

Models (downloaded once into ~/.cache): SAM 2.1 hiera-large (HF facebook/sam2.1-hiera-large, ~0.9 GB, Apache-2.0),
ViTMatte base (hustvl/vitmatte-base-composition-1k, ~0.4 GB, Apache-2.0), LaMa (big-lama.pt torchscript, ~0.2 GB,
Apache-2.0, ~/.cache/mvgen/big-lama.pt).

Setup (once, from mvgen/):
  python3.12 -m venv .venv-seg && .venv-seg/bin/pip install torch torchvision transformers opencv-python-headless pillow numpy scipy safetensors
  curl -L -o ~/.cache/mvgen/big-lama.pt https://github.com/Sanster/models/releases/download/add_big_lama/big-lama.pt
"""
import json
import os
import sys
import time
import traceback

os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

import cv2  # noqa: E402
import numpy as np  # noqa: E402

SAM_ID = "facebook/sam2.1-hiera-large"
MATTE_ID = "hustvl/vitmatte-base-composition-1k"
LAMA = os.path.join(os.path.expanduser("~"), ".cache", "mvgen", "big-lama.pt")

_torch = None
_models = {}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def torch():
    global _torch
    if _torch is None:
        import torch as t
        _torch = t
    return _torch


def device():
    t = torch()
    return "mps" if t.backends.mps.is_available() else ("cuda" if t.cuda.is_available() else "cpu")


def model(name):
    if name in _models:
        return _models[name]
    t0 = time.time()
    if name == "sam":
        from transformers import Sam2Model, Sam2Processor
        m = (Sam2Model.from_pretrained(SAM_ID).eval().to(device()), Sam2Processor.from_pretrained(SAM_ID))
    elif name == "matte":
        from transformers import VitMatteForImageMatting, VitMatteImageProcessor
        m = (VitMatteForImageMatting.from_pretrained(MATTE_ID).eval().to(device()), VitMatteImageProcessor.from_pretrained(MATTE_ID))
    elif name == "lama":
        if not os.path.exists(LAMA):
            raise RuntimeError(f"no LaMa model at {LAMA} (see the setup at the top of analyze/segworker.py)")
        m = torch().jit.load(LAMA, map_location="cpu").eval()
    else:
        raise RuntimeError(name)
    log(f"[segworker] {name} loaded in {time.time() - t0:.1f}s on {device()}")
    _models[name] = m
    return m


def read_rgb(path):
    im = cv2.imread(path, cv2.IMREAD_UNCHANGED)
    if im is None:
        raise RuntimeError(f"can't read {path}")
    if im.dtype != np.uint8:
        im = (im / 257).astype(np.uint8) if im.dtype == np.uint16 else np.clip(im, 0, 255).astype(np.uint8)
    if im.ndim == 2:
        im = cv2.cvtColor(im, cv2.COLOR_GRAY2BGR)
    if im.shape[2] == 4:
        a = im[..., 3:4].astype(np.float32) / 255
        im = (im[..., :3].astype(np.float32) * a).astype(np.uint8)  # transparent parts → black
    return cv2.cvtColor(im[..., :3], cv2.COLOR_BGR2RGB)


def read_mask(path, shape):
    """painted mask → keep, drop (float 0..1) at the picture's size"""
    m = cv2.imread(path, cv2.IMREAD_UNCHANGED)
    if m is None:
        raise RuntimeError(f"can't read {path}")
    m = cv2.resize(m, (shape[1], shape[0]), interpolation=cv2.INTER_LINEAR).astype(np.float32) / 255
    if m.ndim == 2:
        return m, np.zeros_like(m)
    return m[..., 2], m[..., 1]  # BGR(A): red = keep, green = drop


def disk(r):
    r = max(1, int(round(r)))
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))


def bbox(b, pad, shape):
    ys, xs = np.nonzero(b)
    h, w = shape
    return int(max(0, xs.min() - pad)), int(max(0, ys.min() - pad)), int(min(w, xs.max() + 1 + pad)), int(min(h, ys.max() + 1 + pad))


def sample_points(b, k, rng):
    """k spread-out points inside a boolean mask (farthest-point sampling over a subsample), as (x, y)"""
    ys, xs = np.nonzero(b)
    if not len(xs):
        return []
    idx = rng.choice(len(xs), min(len(xs), 4000), replace=False)
    P = np.stack([xs[idx], ys[idx]], 1).astype(np.float32)
    # start at the point deepest inside (distance transform)
    dt = cv2.distanceTransform(b.astype(np.uint8), cv2.DIST_L2, 5)
    out = [P[np.argmax(dt[P[:, 1].astype(int), P[:, 0].astype(int)])]]
    d = np.full(len(P), np.inf, np.float32)
    for _ in range(k - 1):
        d = np.minimum(d, np.hypot(*(P - out[-1]).T))
        if d.max() < 4:
            break
        out.append(P[np.argmax(d)])
    return [[float(x), float(y)] for x, y in out]


# ---- coarse masks ------------------------------------------------------------------------------------------------------

_emb = {}


def sam_mask(path, img, keep, drop):
    t = torch()
    net, proc = model("sam")
    st = os.path.getmtime(path)
    key = (path, st)
    if key not in _emb:
        inp = proc(images=img, return_tensors="pt")
        with t.no_grad():
            emb = net.get_image_embeddings(inp["pixel_values"].to(device()))
        _emb.clear()
        _emb[key] = (emb, inp["original_sizes"])
    emb, sizes = _emb[key]
    h, w = keep.shape
    kb, db = keep > 0.5, drop > 0.5
    rng = np.random.default_rng(0)
    inner = cv2.erode(kb.astype(np.uint8), disk(0.01 * np.hypot(w, h))).astype(bool)
    pos = sample_points(inner if inner.sum() > 50 else kb, 6, rng)
    neg = sample_points(db, 6, rng)
    x0, y0, x1, y1 = bbox(kb, int(0.02 * max(w, h)), (h, w))
    best = None
    for _ in range(3):
        pts, lab = pos + neg, [1] * len(pos) + [0] * len(neg)
        inp = proc(images=img, input_points=[[pts]], input_labels=[[lab]], input_boxes=[[[float(x0), float(y0), float(x1), float(y1)]]], return_tensors="pt")
        with t.no_grad():
            out = net(image_embeddings=emb, input_points=inp["input_points"].to(device()), input_labels=inp["input_labels"].to(device()),
                      input_boxes=inp["input_boxes"].to(device()), multimask_output=True)
        masks = proc.post_process_masks(out.pred_masks.cpu(), sizes)[0][0].numpy().astype(bool)  # (3, h, w)
        ious = out.iou_scores.cpu().numpy().reshape(-1)
        for i, m in enumerate(masks):
            inter = (m & kb).sum()
            agree = inter / max(1, (m | kb).sum())
            bad = (m & db).sum() / max(1, m.sum())
            score = agree - 2 * bad + 0.05 * float(ious[i])
            if best is None or score > best[0]:
                best = (score, m)
        # painted parts it missed: one more point in the biggest of them, then again
        miss = kb & ~best[1] & inner
        if miss.sum() < 0.03 * kb.sum():
            break
        pos = pos + sample_points(miss, 2, rng)
    return best[1]


def grabcut_mask(img, keep, drop):
    h, w = keep.shape
    kb, db = keep > 0.5, drop > 0.5
    diag = np.hypot(w, h)
    x0, y0, x1, y1 = bbox(kb, int(0.08 * diag), (h, w))
    gc = np.full((h, w), cv2.GC_BGD, np.uint8)
    gc[y0:y1, x0:x1] = cv2.GC_PR_BGD
    gc[kb] = cv2.GC_PR_FGD
    gc[cv2.erode(kb.astype(np.uint8), disk(0.02 * diag)).astype(bool)] = cv2.GC_FGD
    gc[db] = cv2.GC_BGD
    sub = gc[y0:y1, x0:x1].copy()
    bg, fg = np.zeros((1, 65), np.float64), np.zeros((1, 65), np.float64)
    cv2.grabCut(cv2.cvtColor(img[y0:y1, x0:x1], cv2.COLOR_RGB2BGR), sub, None, bg, fg, 5, cv2.GC_INIT_WITH_MASK)
    out = np.zeros((h, w), bool)
    out[y0:y1, x0:x1] = (sub == cv2.GC_FGD) | (sub == cv2.GC_PR_FGD)
    return out


def tidy(m, min_frac=0.002):
    """drop specks and fill small holes"""
    h, w = m.shape
    n, lab, stats, _ = cv2.connectedComponentsWithStats(m.astype(np.uint8), 8)
    keep = np.zeros(n, bool)
    keep[1:] = stats[1:, cv2.CC_STAT_AREA] >= min_frac * h * w
    m = keep[lab]
    n, lab, stats, _ = cv2.connectedComponentsWithStats((~m).astype(np.uint8), 8)
    small = np.zeros(n, bool)
    small[1:] = stats[1:, cv2.CC_STAT_AREA] < min_frac * h * w
    return m | small[lab]


# ---- matting -----------------------------------------------------------------------------------------------------------

def vitmatte(img, tri):
    """alpha 0..1 from a trimap (0 / 128 / 255), on the crop around its unknown band"""
    t = torch()
    net, proc = model("matte")
    h, w = tri.shape
    unk = tri == 128
    if not unk.any():
        return (tri > 128).astype(np.float32)
    x0, y0, x1, y1 = bbox(unk, 32, (h, w))
    ci, ct = img[y0:y1, x0:x1], tri[y0:y1, x0:x1]
    ch, cw = ct.shape
    k = min(1.0, 1536 / max(ch, cw))
    if k < 1:
        ci = cv2.resize(ci, (int(cw * k), int(ch * k)), interpolation=cv2.INTER_AREA)
        ct = cv2.resize(ct, (int(cw * k), int(ch * k)), interpolation=cv2.INTER_NEAREST)
    inp = proc(images=ci, trimaps=ct, return_tensors="pt")
    with t.no_grad():
        a = net(pixel_values=inp["pixel_values"].to(device())).alphas[0, 0].cpu().numpy()
    a = a[: ct.shape[0], : ct.shape[1]]
    if k < 1:
        a = cv2.resize(a, (cw, ch), interpolation=cv2.INTER_LINEAR)
    out = (tri > 128).astype(np.float32)
    band = tri[y0:y1, x0:x1] == 128
    out[y0:y1, x0:x1][band] = a[band]
    return np.clip(out, 0, 1)


def blur_fusion(image, alpha, r):
    """foreground colours without the background bleeding into the soft edge (Forte & Pitié 2021, blur-fusion x2)"""
    def step(F, B, r):
        a = alpha[..., None]
        ba = cv2.blur(alpha, (r, r))[..., None]
        bF = cv2.blur(F * a, (r, r)) / (ba + 1e-5)
        bB = cv2.blur(B * (1 - a), (r, r)) / ((1 - ba) + 1e-5)
        F = np.clip(bF + a * (image - a * bF - (1 - a) * bB), 0, 1)
        return F, bB
    F, B = step(image, image, r)
    F, _ = step(F, B, max(3, r // 15))
    return F


def cut(req):
    img = read_rgb(req["image"])
    h, w = img.shape[:2]
    keep, drop = read_mask(req["mask"], (h, w))
    db = drop > 0.5
    if (keep > 0.5).sum() < 16:
        coarse = np.zeros((h, w), bool)
    elif req.get("method") == "grabcut":
        coarse = grabcut_mask(img, keep, drop)
    elif req.get("method") == "matte":
        coarse = keep > 0.5
    else:
        coarse = sam_mask(req["image"], img, keep, drop)
    coarse = tidy(coarse & ~db)
    edge = float(req.get("edge", 6))
    if coarse.any() and edge >= 1:
        k = coarse.astype(np.uint8)
        tri = np.full((h, w), 128, np.uint8)
        tri[~cv2.dilate(k, disk(edge)).astype(bool)] = 0
        tri[cv2.erode(k, disk(edge)).astype(bool)] = 255
        tri[db] = 0
        alpha = vitmatte(img, tri)
    else:
        alpha = coarse.astype(np.float32)
    alpha *= 1 - drop
    f = img.astype(np.float32) / 255
    F = blur_fusion(f, alpha, max(9, int(0.09 * max(w, h)))) if alpha.any() else f
    out = np.dstack([np.round(F * 255), np.round(alpha * 255)]).astype(np.uint8)
    os.makedirs(os.path.dirname(req["out"]), exist_ok=True)
    cv2.imwrite(req["out"] + ".tmp.png", cv2.cvtColor(out, cv2.COLOR_RGBA2BGRA))
    os.replace(req["out"] + ".tmp.png", req["out"])
    return {"area": float(alpha.mean()), "w": w, "h": h}


def inpaint(req):
    t = torch()
    img = read_rgb(req["image"])
    h, w = img.shape[:2]
    m = cv2.imread(req["mask"], cv2.IMREAD_GRAYSCALE)
    m = cv2.resize(m, (w, h), interpolation=cv2.INTER_NEAREST) > 127
    if not m.any():
        cv2.imwrite(req["out"], cv2.cvtColor(img, cv2.COLOR_RGB2BGR))
        return {"filled": 0}
    # the masked part with context around it, at most 1024 px
    ys, xs = np.nonzero(m)
    bw, bh = xs.max() - xs.min() + 1, ys.max() - ys.min() + 1
    pad = int(max(64, 0.6 * max(bw, bh)))
    x0, y0, x1, y1 = bbox(m, pad, (h, w))
    ci, cm = img[y0:y1, x0:x1], m[y0:y1, x0:x1]
    ch, cw = cm.shape
    k = min(1.0, 1024 / max(ch, cw))
    W, H = max(8, int(cw * k) // 8 * 8), max(8, int(ch * k) // 8 * 8)
    ri = cv2.resize(ci, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    rm = cv2.dilate((cv2.resize(cm.astype(np.uint8), (W, H), interpolation=cv2.INTER_NEAREST) > 0).astype(np.uint8), disk(2)).astype(np.float32)
    net = model("lama")
    x = t.from_numpy(ri).permute(2, 0, 1)[None]
    y = t.from_numpy(rm)[None, None]
    res = None
    for dev in ([device(), "cpu"] if device() != "cpu" else ["cpu"]):
        try:
            with t.no_grad():
                res = net.to(dev)(x.to(dev), y.to(dev))[0].permute(1, 2, 0).cpu().numpy()
            break
        except Exception as e:  # some ops of the torchscript model may not run on MPS
            log(f"[segworker] LaMa on {dev} failed ({e}); trying the next device")
            net = net.to("cpu")
    res = np.clip(res, 0, 1)
    if res.max() > 1.5:  # some exports return 0..255
        res = res / 255
    res = cv2.resize(res, (cw, ch), interpolation=cv2.INTER_CUBIC)
    out = img.astype(np.float32) / 255
    feather = cv2.GaussianBlur(cv2.dilate(cm.astype(np.uint8), disk(2)).astype(np.float32), (0, 0), 1.5)[..., None]
    out[y0:y1, x0:x1] = out[y0:y1, x0:x1] * (1 - feather) + res * feather
    cv2.imwrite(req["out"] + ".tmp.png", cv2.cvtColor((out * 255 + 0.5).astype(np.uint8), cv2.COLOR_RGB2BGR))
    os.replace(req["out"] + ".tmp.png", req["out"])
    return {"filled": int(m.sum())}


OPS = {"cut": cut, "inpaint": inpaint, "ping": lambda r: {}}


def main():
    log(f"[segworker] ready (pid {os.getpid()})")
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("id")
            t0 = time.time()
            res = OPS[req["op"]](req)
            print(json.dumps({"id": rid, "ok": True, "ms": int((time.time() - t0) * 1000), **res}), flush=True)
        except Exception as e:
            log(traceback.format_exc())
            print(json.dumps({"id": rid, "error": f"{type(e).__name__}: {e}"}), flush=True)


if __name__ == "__main__":
    main()
