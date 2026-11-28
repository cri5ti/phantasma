"""Optical-flow frame interpolation for a footage clip (RAFT), so slowed-down clips play smooth instead of stepping.

Writes an interpolated copy of source seconds [--from, --to) — the part the timeline uses — with `factor`× the frames
and the same timing (30 fps → 120 fps at ×4). A clip using it keeps its speed / loop; the renderer reads the denser
file with the in-point shifted by `from` (layer param `flow`). Without --from/--to: the whole clip.

usage (from the repo root, with the flow venv — setup in analyze/morph.py):
  .venv-flow/bin/python analyze/flow.py "<project dir>" --src stock/clip.mp4 --id clip [--factor 4]
      [--from 3.2 --to 9.5] [--flow-side 640] [--iters 10] [--crf 16] [--force]

out  <project>/_phantasma/flow/<id>-x<factor>-<f0>-<f1>.mp4        full resolution (final render), source frames f0..f1
     <project>/_phantasma/flow/<id>-x<factor>-<f0>-<f1>.proxy.mp4  ≤960 px, short GOP (editor)
     <project>/_phantasma/flow/index.json   {id: {src, factor, from, to, file, proxy, fps, frames, at}} (one per clip;
                                            a new range replaces the old copy)
     and the item's `flow` field in _phantasma/media.json (the media scan keeps it from index.json)

Per pair of source frames: RAFT flow both ways at ≤ --flow-side px (one batched pass), upsampled to full size;
in-betweens by backward warping both frames along the intermediate flows (Super-SloMo approximation) and blending
with forward/backward-consistency visibility, so occluded pixels come from the frame that sees them.
Progress lines on stdout: "@progress flow <done> <total> <src>" (parsed by server/flowApi.ts).
"""
import argparse
import json
import math
import os
import subprocess
import sys
import time

import numpy as np

WORK = "_phantasma"


def probe(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-count_packets",
                        "-show_entries", "stream=width,height,r_frame_rate,nb_read_packets", "-of", "json", path],
                       capture_output=True, text=True, check=True)
    s = json.loads(r.stdout)["streams"][0]
    n, d = (int(x) for x in s["r_frame_rate"].split("/"))
    return int(s["width"]), int(s["height"]), n / d, s["r_frame_rate"], int(s.get("nb_read_packets") or 0)


def progress(done, total, src):
    print(f"@progress flow {done} {total} {src}", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("project")
    ap.add_argument("--src", required=True, help="clip path relative to the project folder")
    ap.add_argument("--id", required=True, help="media id")
    ap.add_argument("--factor", type=int, default=4, help="frames per source frame (2, 4, 8)")
    ap.add_argument("--from", dest="t_from", type=float, default=0.0, help="first source second to cover")
    ap.add_argument("--to", dest="t_to", type=float, default=None, help="last source second to cover (default: the end)")
    # RAFT dominates the cost (MPS: ~2 s per pair at 960 px / 12 iters, ~0.6 s at 640 / 10); flow is smooth, so it's
    # computed small and upsampled — the frames themselves are warped at full resolution
    ap.add_argument("--flow-side", type=int, default=640, help="flow is computed at most this wide/high")
    ap.add_argument("--iters", type=int, default=10, help="RAFT refinement iterations")
    ap.add_argument("--crf", type=int, default=16)
    ap.add_argument("--force", action="store_true")
    o = ap.parse_args()

    import torch
    import torch.nn.functional as F
    from torchvision.models.optical_flow import Raft_Large_Weights, raft_large

    proj = os.path.abspath(o.project)
    src = os.path.join(proj, o.src)
    outdir = os.path.join(proj, WORK, "flow")
    os.makedirs(outdir, exist_ok=True)
    W, H, fps, fps_str, total_frames = probe(src)
    N = max(2, min(16, o.factor))
    # source frames f0 .. f1 (exclusive) cover [from, to)
    f0 = max(0, min(total_frames - 1, int(o.t_from * fps + 1e-6)))
    f1 = total_frames if o.t_to is None else max(f0 + 1, min(total_frames, math.ceil(o.t_to * fps - 1e-6)))
    nframes = f1 - f0
    base = f"{o.id}-x{N}-{f0}-{f1}"
    out_rel = f"{WORK}/flow/{base}.mp4"
    proxy_rel = f"{WORK}/flow/{base}.proxy.mp4"
    out, proxy = os.path.join(proj, out_rel), os.path.join(proj, proxy_rel)
    if not (os.path.exists(out) and os.path.exists(proxy)) or o.force:
        dev = "mps" if torch.backends.mps.is_available() else ("cuda" if torch.cuda.is_available() else "cpu")
        print(f"flow ×{N}: {o.src} {W}×{H} @ {fps:.3f} fps, frames {f0}–{f1} of {total_frames} ({f0 / fps:.2f}–{f1 / fps:.2f}s), on {dev}", flush=True)
        model = raft_large(weights=Raft_Large_Weights.C_T_SKHT_V2).eval().to(dev)

        # flow resolution: fit flow-side, multiple of 8
        s = min(1.0, o.flow_side / max(W, H))
        fw, fh = max(8, int(round(W * s / 8)) * 8), max(8, int(round(H * s / 8)) * 8)

        # accurate seek: keeps frames from pts ≥ (f0 − ½)/fps, i.e. frame f0 on
        seek = ["-ss", f"{max(0.0, (f0 - 0.5) / fps):.6f}"] if f0 > 0 else []
        rd = subprocess.Popen(["ffmpeg", "-v", "error", *seek, "-i", src, "-frames:v", str(nframes), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
        num, den = (int(x) for x in fps_str.split("/"))
        wr = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
                               "-r", f"{num * N}/{den}", "-i", "-", "-an", "-c:v", "libx264", "-preset", "medium",
                               "-crf", str(o.crf), "-pix_fmt", "yuv420p", "-movflags", "+faststart", out + ".tmp.mp4"],
                              stdin=subprocess.PIPE)
        fsz = W * H * 3

        def read():
            b = rd.stdout.read(fsz)
            if len(b) < fsz:
                return None
            return torch.from_numpy(np.frombuffer(b, np.uint8).reshape(H, W, 3).copy()).to(dev).permute(2, 0, 1)[None].float() / 255

        def write(t):
            wr.stdin.write((t[0].permute(1, 2, 0).clamp(0, 1) * 255 + 0.5).to(torch.uint8).cpu().numpy().tobytes())

        # pixel grid for backward warping (full res), normalised to [-1, 1] by grid_sample
        ys, xs = torch.meshgrid(torch.arange(H, device=dev, dtype=torch.float32), torch.arange(W, device=dev, dtype=torch.float32), indexing="ij")

        def warp(img, flow):
            """sample img at x + flow (backward warp); flow (1,2,H,W) in px"""
            gx = (xs + flow[0, 0]) / max(1, W - 1) * 2 - 1
            gy = (ys + flow[0, 1]) / max(1, H - 1) * 2 - 1
            return F.grid_sample(img, torch.stack([gx, gy], -1)[None], mode="bilinear", padding_mode="border", align_corners=True)

        def flows(a, b):
            """RAFT a→b and b→a at flow resolution (one batch), upsampled to full res (px)"""
            sa = F.interpolate(a, (fh, fw), mode="bilinear", align_corners=False) * 2 - 1
            sb = F.interpolate(b, (fh, fw), mode="bilinear", align_corners=False) * 2 - 1
            with torch.no_grad():
                f = model(torch.cat([sa, sb]), torch.cat([sb, sa]), num_flow_updates=o.iters)[-1]
            f = F.interpolate(f, (H, W), mode="bilinear", align_corners=False)
            f[:, 0] *= W / fw
            f[:, 1] *= H / fh
            return f[0:1], f[1:2]

        def visibility(f_ab, f_ba):
            """1 where a pixel of a maps to b and back to itself (forward/backward consistent), → 0 in occlusions"""
            err = (f_ab + warp(f_ba, f_ab)).norm(dim=1, keepdim=True)
            mag = f_ab.norm(dim=1, keepdim=True) + warp(f_ba, f_ab).norm(dim=1, keepdim=True)
            return torch.exp(-(err ** 2) / (0.01 * mag ** 2 + 0.5 + 1e-6) / 2)

        total = max(1, nframes - 1)
        t0 = time.time()
        prev = read()
        i = 0
        while prev is not None:
            nxt = read()
            write(prev)
            if nxt is None:
                for _ in range(N - 1):  # last frame: hold, so the copy keeps the clip's duration
                    write(prev)
                break
            f01, f10 = flows(prev, nxt)
            v0, v1 = visibility(f01, f10), visibility(f10, f01)
            for k in range(1, N):
                t = k / N
                ft0 = -(1 - t) * t * f01 + t * t * f10
                ft1 = (1 - t) * (1 - t) * f01 - t * (1 - t) * f10
                w0 = (1 - t) * warp(v0, ft0)
                w1 = t * warp(v1, ft1)
                mid = (w0 * warp(prev, ft0) + w1 * warp(nxt, ft1)) / (w0 + w1 + 1e-6)
                # both sides unsure (rare): plain cross-fade
                both = (w0 + w1) < 1e-3
                if both.any():
                    mid = torch.where(both, (1 - t) * prev + t * nxt, mid)
                write(mid)
            i += 1
            if i % 4 == 0 or i == total:
                progress(i, total, o.src)
            prev = nxt
        wr.stdin.close()
        if wr.wait() != 0 or rd.wait() != 0:
            sys.exit("ffmpeg failed")
        os.replace(out + ".tmp.mp4", out)
        print(f"wrote {out_rel} in {time.time() - t0:.0f}s", flush=True)

        # editor proxy: small, short GOP, same (high) frame rate
        scale = "scale=960:-2" if W >= H else "scale=-2:960"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", out, "-vf", scale, "-an", "-c:v", "libx264", "-preset", "veryfast",
                        "-crf", "26", "-g", str(6 * N), "-pix_fmt", "yuv420p", "-movflags", "+faststart", proxy + ".tmp.mp4"], check=True)
        os.replace(proxy + ".tmp.mp4", proxy)
    else:
        print(f"{out_rel} exists (use --force to recompute)", flush=True)

    t_from, t_to = round(f0 / fps, 4), round(f1 / fps, 4)
    entry = {"src": o.src, "factor": N, "from": t_from, "to": t_to, "file": out_rel, "proxy": proxy_rel, "fps": fps * N,
             "frames": nframes * N, "at": time.strftime("%Y-%m-%dT%H:%M:%S")}
    idx_path = os.path.join(outdir, "index.json")
    idx = {}
    if os.path.exists(idx_path):
        with open(idx_path) as f:
            idx = json.load(f)
    # the previous copy of this clip (another range / factor) is replaced
    old = idx.get(o.id)
    if old:
        for k in ("file", "proxy"):
            if old.get(k) and old[k] not in (out_rel, proxy_rel) and os.path.exists(os.path.join(proj, old[k])):
                os.remove(os.path.join(proj, old[k]))
    idx[o.id] = entry
    with open(idx_path + ".tmp", "w") as f:
        json.dump(idx, f, indent=1)
    os.replace(idx_path + ".tmp", idx_path)

    # attach to the media item so the editor sees it without a rescan
    mpath = os.path.join(proj, WORK, "media.json")
    if os.path.exists(mpath):
        with open(mpath) as f:
            m = json.load(f)
        for it in m.get("media", []):
            if it.get("id") == o.id:
                it["flow"] = {"factor": N, "src": out_rel, "proxy": proxy_rel, "from": t_from, "to": t_to}
        with open(mpath + ".tmp", "w") as f:
            json.dump(m, f, indent=2)
        os.replace(mpath + ".tmp", mpath)


if __name__ == "__main__":
    main()
