"""Optical-flow frame interpolation for a footage clip (RAFT, or Apple's VideoToolbox), so slowed-down clips play smooth
instead of stepping.

Writes an interpolated copy of source seconds [--from, --to) — the part the timeline uses — with `factor`× the frames
and the same timing (30 fps → 120 fps at ×4). A clip using it keeps its speed / loop; the renderer reads the denser
file with the in-point shifted by `from` (layer param `flow`). Without --from/--to: the whole clip.

usage (from the repo root, with the flow venv — setup in analyze/morph.py):
  .venv-flow/bin/python analyze/flow.py "<project dir>" --src stock/clip.mp4 --id clip [--factor 4]
      [--from 3.2 --to 9.5] [--flow-side 640] [--iters 10] [--crf 16] [--force]
      [--model large|small] [--weights SKHT_V2|C_T_V2|SKHT_V1|C_T_V1] [--median 0|3|5] [--sym 0..1] [--occ 1.0]
      [--interp splat|ss] [--beta 20] [--warp bilinear|bicubic]
      [--engine raft|apple] [--apple-quality normal|quality]

out  <project>/derived/optical-flow/<id>-x<factor>-<f0>-<f1>-<params>.mp4        full resolution (final render), source frames f0..f1
     <project>/derived/optical-flow/<id>-x<factor>-<f0>-<f1>-<params>.proxy.mp4  ≤960 px, short GOP (editor)
     (<params> = a short hash of the settings below, so another setting never serves a cached video)
     <project>/derived/optical-flow/index.json   {id: {src, factor, from, to, file, proxy, fps, frames, at}} (one per clip;
                                            a new range replaces the old copy)
     and the item's `flow` field in <project>/media.json (the media scan keeps it from index.json)

Per pair of source frames: RAFT flow both ways at ≤ --flow-side px (one batched pass), upsampled to full size;
in-betweens by backward warping both frames along the intermediate flows and blending with forward/backward-
consistency visibility, so occluded pixels come from the frame that sees them.
--engine apple: Apple's frame-rate conversion (VideoToolbox VTFrameProcessor, macOS 15.4+ on Apple silicon) builds the
in-betweens itself, on the GPU / Neural Engine — ~50 ms per pair of 720p frames at ×4, against seconds for RAFT, and as
good or better on our footage. analyze/vtinterp.m is compiled on first use (xcrun clang) into ~/.cache/mvgen. Only
--apple-quality (normal | quality) and --crf apply; the settings below are RAFT's.
Settings (all stored with the copy, shown in the editor):
  --flow-side  longest side RAFT works at (multiple of 8; bigger = finer detail, slower, much more memory)
  --iters      RAFT refinement iterations (more = finer, slower; ~12–24 is the usual range)
  --model      large (default) | small (faster, rougher)
  --weights    large model's training: SKHT_V2 (fine-tuned on Sintel / KITTI / HD1K / TartanAir; sharp edges, default) ·
               C_T_V2 (Chairs + Things only; more general, softer) · SKHT_V1 / C_T_V1 (older recipes)
  --median     median filter over the flow field (0 off, 3, 5): kills outlier vectors, keeps edges
  --sym        0..1: average each flow with the inverse of the opposite one where both agree (less noise)
  --occ        occlusion tolerance: <1 stricter (more pixels count as hidden), >1 looser
  --interp     splat (default): the in-between's flow is the two flows forward-splatted to time t (softmax, nearer /
               brighter-matching wins), so what a pixel shows is decided where things overlap; holes = what only one
               frame sees, taken from that frame · ss: Super-SloMo's linear approximation (smooth, but smears at edges)
  --beta       splat sharpness: how hard a better brightness match wins an overlap
  --warp       bilinear | bicubic resampling of the frames (bicubic: sharper, slower)
Progress lines on stdout: "@progress flow <done> <total> <src>" (parsed by server/flowApi.ts).
"""
import argparse
import hashlib
import json
import math
import os
import subprocess
import sys
import time

import numpy as np

from mvsettings import cache_dir, device, setting

# python.org builds of Python on macOS ship without a CA bundle, so torch's weight download (urllib) fails with
# CERTIFICATE_VERIFY_FAILED; point it at certifi's or the system bundle unless the user set one
if not os.environ.get("SSL_CERT_FILE"):
    for _ca in ([__import__("certifi").where()] if __import__("importlib.util").util.find_spec("certifi") else []) + ["/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt"]:
        if os.path.exists(_ca):
            os.environ["SSL_CERT_FILE"] = _ca
            break

# where a project keeps these (server/layout.ts): slow to make again, so not with the caches in _phantasma/
FLOW_DIR = "derived/optical-flow"
MEDIA_FILE = "media.json"


def probe(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-count_packets",
                        "-show_entries", "stream=width,height,r_frame_rate,nb_read_packets", "-of", "json", path],
                       capture_output=True, text=True, check=True)
    s = json.loads(r.stdout)["streams"][0]
    n, d = (int(x) for x in s["r_frame_rate"].split("/"))
    return int(s["width"]), int(s["height"]), n / d, s["r_frame_rate"], int(s.get("nb_read_packets") or 0)


def progress(done, total, src):
    print(f"@progress flow {done} {total} {src}", flush=True)


def make_proxy(out, proxy, W, H, N):
    """editor proxy: small, short GOP, same (high) frame rate (size, quality, speed: Settings → Playback & render → Proxies)"""
    side = max(16, int(round(setting("proxy.size", 960))))
    preset = setting("proxy.preset", "veryfast")
    if preset not in ("ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow"):
        preset = "veryfast"
    scale = f"scale={side}:-2" if W >= H else f"scale=-2:{side}"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", out, "-vf", scale, "-an", "-c:v", "libx264", "-preset", preset,
                    "-crf", str(int(round(setting("proxy.crf", 26)))), "-g", str(6 * N), "-pix_fmt", "yuv420p", "-movflags", "+faststart", proxy + ".tmp.mp4"], check=True)
    os.replace(proxy + ".tmp.mp4", proxy)


def vtinterp():
    """the analyze/vtinterp.m helper, compiled once per version of its source into phantasma's cache (cache_dir())"""
    if sys.platform != "darwin":
        sys.exit("the apple engine needs macOS 15.4+ (VideoToolbox frame-rate conversion); use --engine raft")
    srcf = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vtinterp.m")
    with open(srcf, "rb") as f:
        h = hashlib.md5(f.read()).hexdigest()[:8]
    d = cache_dir()
    exe = os.path.join(d, f"vtinterp-{h}")
    if not os.path.exists(exe):
        os.makedirs(d, exist_ok=True)
        print("building the VideoToolbox helper (analyze/vtinterp.m)…", flush=True)
        r = subprocess.run(["xcrun", "clang", "-fobjc-arc", "-O2", srcf, "-framework", "Foundation", "-framework", "VideoToolbox",
                            "-framework", "CoreVideo", "-framework", "CoreMedia", "-o", exe + ".tmp"], capture_output=True, text=True)
        if r.returncode != 0:
            sys.exit("could not build analyze/vtinterp.m (needs the Xcode command line tools: xcode-select --install)\n" + r.stderr[-2000:])
        os.replace(exe + ".tmp", exe)
    return exe


def apple(o, src, out, out_rel, W, H, fps, fps_str, f0, nframes, N):
    """--engine apple: ffmpeg → vtinterp (each frame, then its N−1 in-betweens) → here (progress) → x264"""
    exe = vtinterp()
    print(f"flow ×{N} (apple, {o.apple_quality}): {o.src} {W}×{H} @ {fps:.3f} fps, frames {f0}–{f0 + nframes}", flush=True)
    seek = ["-ss", f"{max(0.0, (f0 - 0.5) / fps):.6f}"] if f0 > 0 else []
    rd = subprocess.Popen(["ffmpeg", "-v", "error", *seek, "-i", src, "-frames:v", str(nframes), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
    vt = subprocess.Popen([exe, str(W), str(H), str(N), o.apple_quality], stdin=rd.stdout, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    rd.stdout.close()  # vtinterp owns the pipe now (ffmpeg sees it close if vtinterp dies)
    num, den = (int(x) for x in fps_str.split("/"))
    wr = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
                           "-r", f"{num * N}/{den}", "-i", "-", "-an", "-c:v", "libx264", "-preset", "medium",
                           "-crf", str(o.crf), "-pix_fmt", "yuv420p", "-movflags", "+faststart", out + ".tmp.mp4"],
                          stdin=subprocess.PIPE)
    fsz = W * H * 3
    total = max(1, nframes - 1)
    t0 = time.time()
    progress(0, total, o.src)
    k = 0
    while True:
        b = vt.stdout.read(fsz)
        if len(b) < fsz:
            break
        wr.stdin.write(b)
        k += 1
        if k % N == 0:
            progress(min(total, k // N), total, o.src)
    wr.stdin.close()
    err = vt.stderr.read().decode(errors="replace").strip()
    if vt.wait() != 0:
        sys.exit(err or "vtinterp failed")
    if wr.wait() != 0 or rd.wait() != 0:
        sys.exit("ffmpeg failed")
    if k != nframes * N:
        sys.exit(f"vtinterp gave {k} frames, expected {nframes * N}")
    os.replace(out + ".tmp.mp4", out)
    print(err, flush=True)
    print(f"wrote {out_rel} in {time.time() - t0:.0f}s", flush=True)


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
    ap.add_argument("--model", choices=["large", "small"], default="large")
    ap.add_argument("--weights", choices=["SKHT_V2", "C_T_V2", "SKHT_V1", "C_T_V1"], default="SKHT_V2")
    ap.add_argument("--median", type=int, choices=[0, 3, 5], default=0)
    ap.add_argument("--sym", type=float, default=0.0)
    ap.add_argument("--occ", type=float, default=1.0)
    ap.add_argument("--interp", choices=["splat", "ss"], default="splat")
    ap.add_argument("--beta", type=float, default=20.0)
    ap.add_argument("--warp", choices=["bilinear", "bicubic"], default="bilinear")
    ap.add_argument("--crf", type=int, default=16)
    ap.add_argument("--engine", choices=["raft", "apple"], default="raft")
    ap.add_argument("--apple-quality", choices=["normal", "quality"], default="normal")
    ap.add_argument("--force", action="store_true")
    o = ap.parse_args()

    proj = os.path.abspath(o.project)
    src = os.path.join(proj, o.src)
    outdir = os.path.join(proj, *FLOW_DIR.split("/"))
    os.makedirs(outdir, exist_ok=True)
    W, H, fps, fps_str, total_frames = probe(src)
    N = max(2, min(16, o.factor))
    # source frames f0 .. f1 (exclusive) cover [from, to)
    f0 = max(0, min(total_frames - 1, int(o.t_from * fps + 1e-6)))
    f1 = total_frames if o.t_to is None else max(f0 + 1, min(total_frames, math.ceil(o.t_to * fps - 1e-6)))
    nframes = f1 - f0
    # everything that changes the picture (not the range / factor, already in the name) → a short tag in the file name
    opts = {"flow_side": o.flow_side, "iters": o.iters, "model": o.model, "weights": o.weights if o.model == "large" else "C_T_V2",
            "median": o.median, "sym": round(o.sym, 3), "occ": round(o.occ, 3), "interp": o.interp, "beta": round(o.beta, 2),
            "warp": o.warp, "crf": o.crf}
    if o.engine == "apple":  # none of RAFT's settings apply (RAFT copies keep their old tags: no engine key for them)
        opts = {"engine": "apple", "quality": o.apple_quality, "crf": o.crf}
    tag = hashlib.md5(json.dumps(opts, sort_keys=True).encode()).hexdigest()[:6]
    base = f"{o.id}-x{N}-{f0}-{f1}-{tag}"
    out_rel = f"{FLOW_DIR}/{base}.mp4"
    proxy_rel = f"{FLOW_DIR}/{base}.proxy.mp4"
    out, proxy = os.path.join(proj, out_rel), os.path.join(proj, proxy_rel)
    if (not (os.path.exists(out) and os.path.exists(proxy)) or o.force) and o.engine == "apple":
        apple(o, src, out, out_rel, W, H, fps, fps_str, f0, nframes, N)
        make_proxy(out, proxy, W, H, N)
    elif not (os.path.exists(out) and os.path.exists(proxy)) or o.force:
        import torch
        import torch.nn.functional as F
        from torchvision.models.optical_flow import Raft_Large_Weights, Raft_Small_Weights, raft_large, raft_small
        dev = device(torch)
        print(f"flow ×{N}: {o.src} {W}×{H} @ {fps:.3f} fps, frames {f0}–{f1} of {total_frames} ({f0 / fps:.2f}–{f1 / fps:.2f}s), on {dev}", flush=True)
        if o.model == "large" and o.weights != "SKHT_V2" or o.model == "small":
            print("(these weights are downloaded the first time they are used)", flush=True)
        if o.model == "small":
            model = raft_small(weights=Raft_Small_Weights.DEFAULT).eval().to(dev)
        else:
            model = raft_large(weights=getattr(Raft_Large_Weights, {"SKHT_V2": "C_T_SKHT_V2", "SKHT_V1": "C_T_SKHT_V1", "C_T_V2": "C_T_V2", "C_T_V1": "C_T_V1"}[o.weights])).eval().to(dev)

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

        bicubic_ok = [o.warp == "bicubic"]

        def warp(img, flow, mode=None):
            """sample img at x + flow (backward warp); flow (1,2,H,W) in px"""
            gx = (xs + flow[0, 0]) / max(1, W - 1) * 2 - 1
            gy = (ys + flow[0, 1]) / max(1, H - 1) * 2 - 1
            g = torch.stack([gx, gy], -1)[None]
            if mode == "bicubic" and bicubic_ok[0]:
                try:
                    return F.grid_sample(img, g, mode="bicubic", padding_mode="border", align_corners=True)
                except Exception:  # not on every backend: bilinear from now on
                    bicubic_ok[0] = False
            return F.grid_sample(img, g, mode="bilinear", padding_mode="border", align_corners=True)

        def median(f):
            """median over a k×k window of each flow component (at flow resolution; on the CPU, where it is certain to exist)"""
            k = o.median
            c = f.cpu()
            u = F.unfold(F.pad(c, (k // 2,) * 4, mode="replicate"), k)  # (B, 2·k², N)
            m = u.view(c.shape[0], 2, k * k, -1).median(dim=2).values
            return m.view_as(c).to(f.device)

        def flows(a, b):
            """RAFT a→b and b→a at flow resolution (one batch), upsampled to full res (px)"""
            sa = F.interpolate(a, (fh, fw), mode="bilinear", align_corners=False) * 2 - 1
            sb = F.interpolate(b, (fh, fw), mode="bilinear", align_corners=False) * 2 - 1
            with torch.no_grad():
                f = model(torch.cat([sa, sb]), torch.cat([sb, sa]), num_flow_updates=o.iters)[-1]
            if o.median:
                f = median(f)
            f = F.interpolate(f, (H, W), mode="bilinear", align_corners=False)
            f[:, 0] *= W / fw
            f[:, 1] *= H / fh
            return f[0:1], f[1:2]

        def visibility(f_ab, f_ba):
            """1 where a pixel of a maps to b and back to itself (forward/backward consistent), → 0 in occlusions"""
            wb = warp(f_ba, f_ab)
            err = (f_ab + wb).norm(dim=1, keepdim=True)
            mag = f_ab.norm(dim=1, keepdim=True) + wb.norm(dim=1, keepdim=True)
            return torch.exp(-(err ** 2) / ((0.01 * mag ** 2 + 0.5) * o.occ + 1e-6) / 2)

        flat = H * W

        def splat(f, s, w):
            """forward-splat the flow `f` (1,2,H,W): every pixel lands at x + s·f (bilinear, weights w (1,1,H,W)) and leaves
            its own vector there. Returns the weighted mean vector (1,2,H,W) and how much landed there (1,1,H,W, ~1 = covered)"""
            px, py = xs + s * f[0, 0], ys + s * f[0, 1]
            x0, y0 = px.floor(), py.floor()
            fx, fy = px - x0, py - y0
            vals = torch.cat([f[0] * w[0], w[0], torch.ones_like(w[0])]).reshape(4, flat)  # w·fx, w·fy, w, 1
            acc = torch.zeros(4, flat, device=f.device)
            for dx, dy, wt in ((0, 0, (1 - fx) * (1 - fy)), (1, 0, fx * (1 - fy)), (0, 1, (1 - fx) * fy), (1, 1, fx * fy)):
                xi, yi = (x0 + dx).long(), (y0 + dy).long()
                ok = ((xi >= 0) & (xi < W) & (yi >= 0) & (yi < H)).float()
                idx = (yi.clamp(0, H - 1) * W + xi.clamp(0, W - 1)).reshape(-1)
                acc.index_add_(1, idx, vals * (wt * ok).reshape(1, flat))
            acc = acc.reshape(4, 1, H, W)
            mean = torch.cat([acc[0], acc[1]], 0)[None] / acc[2][None].clamp_min(1e-12)
            return mean, acc[3][None]

        def refine(f_ab, f_ba, v):
            """--sym: where the two flows agree, move each a step towards the inverse of the other (averages out the noise)"""
            if o.sym <= 0:
                return f_ab
            return f_ab + o.sym * v * (-warp(f_ba, f_ab) - f_ab)

        def inbetween(prev, nxt, f01, f10, v0, v1, t):
            """the picture at time t (0..1) between prev and nxt"""
            # Super-SloMo's approximation of the flow from time t back to each frame
            ft0 = -(1 - t) * t * f01 + t * t * f10
            ft1 = (1 - t) * (1 - t) * f01 - t * (1 - t) * f10
            m0 = m1 = 1.0
            if o.interp == "splat":
                # the flows carried to time t where the pixels really land; the better brightness match wins an overlap;
                # where nothing lands (what only the other frame sees) the approximation above fills in
                e0 = (prev - warp(nxt, f01)).abs().mean(1, keepdim=True)
                e1 = (nxt - warp(prev, f10)).abs().mean(1, keepdim=True)
                s0, c0 = splat(f01, t, torch.exp(-o.beta * e0) * v0.clamp_min(1e-3))
                s1, c1 = splat(f10, 1 - t, torch.exp(-o.beta * e1) * v1.clamp_min(1e-3))
                m0, m1 = (c0 / 0.5).clamp(0, 1), (c1 / 0.5).clamp(0, 1)
                ft0 = torch.where(m0 > 0.2, -t * s0, ft0)
                ft1 = torch.where(m1 > 0.2, -(1 - t) * s1, ft1)
            w0 = (1 - t) * warp(v0, ft0) * m0
            w1 = t * warp(v1, ft1) * m1
            mid = (w0 * warp(prev, ft0, o.warp) + w1 * warp(nxt, ft1, o.warp)) / (w0 + w1 + 1e-6)
            # both sides unsure (rare): plain cross-fade
            both = (w0 + w1) < 1e-3
            if both.any():
                mid = torch.where(both, (1 - t) * prev + t * nxt, mid)
            return mid

        total = max(1, nframes - 1)
        t0 = time.time()
        progress(0, total, o.src)  # the total up front, so the editor shows 0/N instead of 0/?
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
            if o.sym > 0:
                f01, f10 = refine(f01, f10, v0), refine(f10, f01, v1)
            for k in range(1, N):
                write(inbetween(prev, nxt, f01, f10, v0, v1, k / N))
            i += 1
            progress(i, total, o.src)
            prev = nxt
        wr.stdin.close()
        if wr.wait() != 0 or rd.wait() != 0:
            sys.exit("ffmpeg failed")
        os.replace(out + ".tmp.mp4", out)
        print(f"wrote {out_rel} in {time.time() - t0:.0f}s", flush=True)

        make_proxy(out, proxy, W, H, N)
    else:
        print(f"{out_rel} exists (use --force to recompute)", flush=True)

    t_from, t_to = round(f0 / fps, 4), round(f1 / fps, 4)
    entry = {"src": o.src, "factor": N, "from": t_from, "to": t_to, "file": out_rel, "proxy": proxy_rel, "fps": fps * N,
             "frames": nframes * N, "params": opts, "at": time.strftime("%Y-%m-%dT%H:%M:%S")}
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
    mpath = os.path.join(proj, MEDIA_FILE)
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
