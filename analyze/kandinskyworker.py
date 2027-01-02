"""Warm upscaling worker (Kandinsky ImageSR 2.0, 4B, bf16): loads the model once, then makes pictures 1x, 2x or 4x their
size with new detail — the server (server/kandinskyApi.ts) keeps it alive between requests and stops it when idle.

Run as: .venv-kandinsky/bin/python analyze/kandinskyworker.py <model dir>
The model dir holds kandinskylab/Kandinsky-ImageSR-2.0 (MIT), which the server downloads on first use. The python packages
(torch, kandinsky-image-sr, ...) are installed into .venv-kandinsky by the server too.

The picture is worked on in overlapping tiles of 1024 output pixels, one model step each. There is no prompt and no seed:
the same picture and settings give the same result.

Protocol: one JSON object per line on stdin
  {"id": 1, "image": "/abs/in.png", "scale": 2, "creativity": 4, "out": "/abs/out.png"}
  {"cancel": 1} drops request 1 (waiting in the queue, or stops it within a second).
and one per line on stdout: {"id": 1, "ok": true, "secs": 60.2} | {"id": 1, "error": "..."} | {"ready": true, "load": 8.1, "device": "mps"}
plus progress while a picture is made: {"id": 1, "tile": 2, "tiles": 6} → {"id": 1, "phase": "save"}.
"""
import json
import os
import queue
import sys
import threading
import time

from mvsettings import device as pick_device


def reply(o):
    sys.__stdout__.write(json.dumps(o) + '\n')
    sys.__stdout__.flush()


class Cancelled(Exception):
    pass


def main():
    sys.stdout = sys.stderr  # whatever the libraries print must not break the protocol
    import torch
    from kandinsky_image_sr import KandinskyImageSRPipeline
    from kandinsky_image_sr.tiling import tile_positions
    from PIL import Image, ImageOps

    device = pick_device(torch)  # Settings → Machine → Python & models
    # the weights run in bf16 only (their modulation is baked in at that precision); fp16 is for NVIDIA cards without it
    dtype = torch.float16 if device == 'cuda' and not torch.cuda.is_bf16_supported(including_emulation=False) else torch.bfloat16
    t = time.time()
    pipe = KandinskyImageSRPipeline.from_pretrained(sys.argv[1], dtype=dtype)
    pipe.to(device)

    inbox = queue.Queue()
    cancelled = set()
    cur = {'id': None, 'tile': 0, 'tiles': 0}

    def reader():  # stdin is read on its own thread, so a cancel can arrive while a picture is being made
        for line in sys.stdin:
            try:
                r = json.loads(line)
            except ValueError:
                continue
            if 'cancel' in r:
                cancelled.add(r['cancel'])
            else:
                inbox.put(r)
        inbox.put(None)

    # macOS stops GPU work that holds up the screen for long ("Impacting Interactivity"), and a whole tile sent at once
    # does: wait for the GPU after every part of the networks, so no piece of work is longer than about half a second.
    # The result is the same and it takes no longer. A cancel is heard there too.
    def breathe(*_):
        if device == 'mps':
            torch.mps.synchronize()
        if cur['id'] in cancelled:
            raise Cancelled()

    parts = {'KandinskyImageSRBakedBlock', 'Kandinsky5Attention', 'ResnetBlock2D', 'Attention', 'Upsample2D', 'Downsample2D'}
    for net in (pipe.transformer, pipe.vae):
        for m in net.modules():
            if type(m).__name__ in parts:
                m.register_forward_hook(breathe)

    # the pipeline has no callback: this is the call it makes for every tile
    infer = pipe._infer_tiles

    def tile(*a, **kw):
        for left in (2, 1, 0):
            try:
                out = infer(*a, **kw)
                breathe()  # the GPU works behind: count a tile when it is really done
                break
            except RuntimeError as e:
                if not left or 'Interactivity' not in str(e):
                    raise
                print(f'tile {cur["tile"] + 1}: macOS stopped the GPU work, trying again', file=sys.stderr)
                time.sleep(2)  # let the screen catch up
        cur['tile'] += 1
        reply({'id': cur['id'], 'tile': cur['tile'], 'tiles': cur['tiles']})
        return out

    pipe._infer_tiles = tile

    def count(w, h, scale):  # as the pipeline lays them out
        side = pipe.config.tile_size // scale
        stride = max(1, int(side * (1 - pipe.config.overlap)))
        return len(tile_positions(max(w, side), side, stride)) * len(tile_positions(max(h, side), side, stride))

    threading.Thread(target=reader, daemon=True).start()
    reply({'ready': True, 'load': round(time.time() - t, 2), 'device': device})
    while True:
        r = inbox.get()
        if r is None:
            break
        if r.get('id') in cancelled:
            reply({'id': r.get('id'), 'error': 'cancelled'})
            continue
        try:
            t = time.time()
            scale = int(r.get('scale', 2))
            with Image.open(r['image']) as im:
                src = ImageOps.exif_transpose(im)
                src.load()
            cur.update(id=r.get('id'), tile=0, tiles=count(src.width, src.height, scale))
            reply({'id': cur['id'], 'tile': 0, 'tiles': cur['tiles']})
            img = pipe(src, upscale_factor=scale, creativity=int(r.get('creativity', 4))).images[0]
            reply({'id': cur['id'], 'phase': 'save'})
            # the model sees colour only: a cut-out keeps its transparency, enlarged the plain way
            if 'A' in src.getbands() or 'transparency' in src.info:
                img.putalpha(src.convert('RGBA').getchannel('A').resize(img.size, Image.LANCZOS))
            tmp = r['out'] + '.tmp.png'
            img.save(tmp, compress_level=4)
            os.replace(tmp, r['out'])
            reply({'id': r.get('id'), 'ok': True, 'secs': round(time.time() - t, 2)})
        except Cancelled:
            reply({'id': r.get('id'), 'error': 'cancelled'})
        except Exception as e:  # keep serving: one bad request must not cost the loaded model
            reply({'id': r.get('id'), 'error': f'{type(e).__name__}: {e}'[:300]})
        finally:
            if device == 'mps':
                torch.mps.empty_cache()


if __name__ == '__main__':
    main()
