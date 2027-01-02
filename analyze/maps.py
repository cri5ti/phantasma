"""Per-picture maps for the layered morph (design/morph.md §2.5, §4): relative depth (to suggest which layer is in
front in each picture) and face parsing (the face preset: skin, hair, brows, eyes, lips … as starting masks). Cached
per picture: skipped while the picture is unchanged.

usage (from mvgen/, with the seg venv — see analyze/segworker.py):
  .venv-seg/bin/python analyze/maps.py "<project dir>" [--depth media/a.png …] [--parse media/a.png …] [--force]

out  <project>/_phantasma/analysis/depth/<key>.png   8-bit grey, the picture's size: near = bright (relative, per picture)
     <project>/_phantasma/analysis/parse/<key>.png   8-bit, the picture's size: a CelebAMask-HQ label per pixel
       (0 background, 1 skin, 2 nose, 3 glasses, 4/5 left/right eye, 6/7 brows, 8/9 ears, 10 mouth, 11/12 upper/lower
       lip, 13 hair, 14 hat, 15 earring, 16 necklace, 17 neck, 18 cloth). Where a face is tracked (faces/<key>.json)
       only a box around it is parsed (the model expects a face filling the frame).

Models (~/.cache/huggingface): Depth Anything V2 Base (depth-anything/Depth-Anything-V2-Base-hf, ~0.4 GB, CC-BY-NC-4.0),
face-parsing SegFormer (jonathandinu/face-parsing, ~0.34 GB).
"""
import argparse
import json
import os
import re
import time

os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

import cv2  # noqa: E402
import numpy as np  # noqa: E402

from mvsettings import device, setting  # noqa: E402

# the size: Settings → Machine → Python & models
DEPTH_ID = "depth-anything/Depth-Anything-V2-%s-hf" % {"small": "Small", "large": "Large"}.get(setting("models.depth", "base"), "Base")
PARSE_ID = "jonathandinu/face-parsing"


def asset_key(src):
    return re.sub(r"[^A-Za-z0-9._-]", "_", src.replace("/", "__"))


def read_rgb(path):
    im = cv2.imread(path, cv2.IMREAD_UNCHANGED)
    if im is None:
        raise SystemExit(f"can't read {path}")
    if im.dtype != np.uint8:
        im = (im / 257).astype(np.uint8)
    if im.ndim == 2:
        im = cv2.cvtColor(im, cv2.COLOR_GRAY2BGR)
    if im.shape[2] == 4:
        a = im[..., 3:4].astype(np.float32) / 255
        im = (im[..., :3].astype(np.float32) * a).astype(np.uint8)
    return cv2.cvtColor(im[..., :3], cv2.COLOR_BGR2RGB)


def fresh(out, src):
    return os.path.exists(out) and os.path.getmtime(out) >= os.path.getmtime(src)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("project")
    ap.add_argument("--depth", nargs="*", default=[])
    ap.add_argument("--parse", nargs="*", default=[])
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    import torch
    dev = device(torch)
    root = os.path.join(a.project, "_phantasma", "analysis")

    todo = [(s, os.path.join(root, "depth", asset_key(s) + ".png")) for s in a.depth]
    todo = [(s, o) for s, o in todo if a.force or not fresh(o, os.path.join(a.project, s))]
    if todo:
        from transformers import AutoImageProcessor, AutoModelForDepthEstimation
        proc = AutoImageProcessor.from_pretrained(DEPTH_ID)
        net = AutoModelForDepthEstimation.from_pretrained(DEPTH_ID).eval().to(dev)
        for ti, (s, out) in enumerate(todo):
            print(f"@progress depth {ti} {len(todo)} {s}", flush=True)
            t0 = time.time()
            img = read_rgb(os.path.join(a.project, s))
            h, w = img.shape[:2]
            with torch.no_grad():
                d = net(**{k: v.to(dev) for k, v in proc(images=img, return_tensors="pt").items()}).predicted_depth
            d = torch.nn.functional.interpolate(d[:, None], size=(h, w), mode="bicubic", align_corners=False)[0, 0].cpu().numpy()
            lo, hi = np.percentile(d, 1), np.percentile(d, 99)
            g = np.clip((d - lo) / max(hi - lo, 1e-6), 0, 1)  # relative inverse depth: bigger = nearer
            os.makedirs(os.path.dirname(out), exist_ok=True)
            cv2.imwrite(out, (g * 255 + 0.5).astype(np.uint8))
            print(f"depth {s}: {time.time() - t0:.1f}s", flush=True)
    for s in a.depth:
        if (s, os.path.join(root, "depth", asset_key(s) + ".png")) not in todo:
            print(f"depth {s}: up to date")

    todo = [(s, os.path.join(root, "parse", asset_key(s) + ".png")) for s in a.parse]
    todo = [(s, o) for s, o in todo if a.force or not fresh(o, os.path.join(a.project, s))]
    if todo:
        from transformers import SegformerForSemanticSegmentation, SegformerImageProcessor
        proc = SegformerImageProcessor.from_pretrained(PARSE_ID)
        net = SegformerForSemanticSegmentation.from_pretrained(PARSE_ID).eval().to(dev)
        for ti, (s, out) in enumerate(todo):
            print(f"@progress parse {ti} {len(todo)} {s}", flush=True)
            t0 = time.time()
            img = read_rgb(os.path.join(a.project, s))
            h, w = img.shape[:2]
            x0, y0, x1, y1 = 0, 0, w, h
            fj = os.path.join(root, "faces", asset_key(s) + ".json")
            try:
                f = json.load(open(fj))
                if f.get("face") and f.get("lm"):
                    lm = np.array(f["lm"], np.float32)
                    (ax, ay), (bx, by) = lm.min(0), lm.max(0)
                    c, r = ((ax + bx) / 2, (ay + by) / 2), 0.5 * max(bx - ax, by - ay) * 1.9  # hair + neck too
                    x0, y0, x1, y1 = int(max(0, c[0] - r)), int(max(0, c[1] - r * 1.1)), int(min(w, c[0] + r)), int(min(h, c[1] + r * 1.5))
            except Exception:
                pass
            crop = img[y0:y1, x0:x1]
            with torch.no_grad():
                logits = net(**{k: v.to(dev) for k, v in proc(images=crop, return_tensors="pt").items()}).logits
            up = torch.nn.functional.interpolate(logits, size=crop.shape[:2], mode="bilinear", align_corners=False)
            lab = np.zeros((h, w), np.uint8)
            lab[y0:y1, x0:x1] = up.argmax(1)[0].cpu().numpy().astype(np.uint8)
            os.makedirs(os.path.dirname(out), exist_ok=True)
            cv2.imwrite(out, lab)
            print(f"parse {s}: {time.time() - t0:.1f}s", flush=True)
    for s in a.parse:
        if (s, os.path.join(root, "parse", asset_key(s) + ".png")) not in todo:
            print(f"parse {s}: up to date")


if __name__ == "__main__":
    main()
