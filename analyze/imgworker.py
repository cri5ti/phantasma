"""Warm text-to-image worker (DreamLite Mobile via MFLUX): loads the model once, then makes images as fast as the
model runs (4 steps) — the server (server/imageApi.ts) keeps it alive between requests and stops it when idle.

One-time setup (MFLUX with DreamLite is on its main branch, not in a release yet):
  uv venv .venv-mflux --python 3.12
  uv pip install --python .venv-mflux/bin/python "git+https://github.com/mflux-community/mflux"
The first run downloads the weights (carlofkl/DreamLite-mobile, CC BY-NC 4.0) into the Hugging Face cache.

Protocol: one JSON object per line on stdin
  {"id": 1, "prompt": "...", "width": 1024, "height": 576, "steps": 4, "seed": 7, "out": "/abs/path.png"}
  add "ref": "/abs/source.png" to EDIT that image by instruction (DreamLite takes exactly one source image; the result
  has the source's size, or with "match": false the given width x height: cover-cropped to that shape, not stretched). Edit and text-to-image share one set of weights: no second model in memory.
  {"cancel": 1} drops request 1 (waiting in the queue, or stops it between two denoising steps).
and one per line on stdout: {"id": 1, "ok": true, "secs": 1.9} | {"id": 1, "error": "..."} | {"ready": true, "load": 3.2}
plus progress while a picture is made: {"id": 1, "phase": "encode"} → {"id": 1, "step": 2, "steps": 4} → {"id": 1, "phase": "decode"}.
"""
import json
import os
import queue
import sys
import threading
import time

from mvsettings import setting

os.environ.setdefault('HF_HUB_DISABLE_XET', '1')  # the plain downloader is the reliable one here


def reply(o):
    sys.__stdout__.write(json.dumps(o) + '\n')
    sys.__stdout__.flush()


def cover(im, tw, th):
    """scale to cover tw x th, then crop the middle: another shape without stretching anything"""
    from PIL import Image
    k = max(tw / im.width, th / im.height)
    im = im.resize((max(tw, round(im.width * k)), max(th, round(im.height * k))), Image.Resampling.LANCZOS)
    x, y = (im.width - tw) // 2, (im.height - th) // 2
    return im.crop((x, y, x + tw, y + th))


class Cancelled(Exception):
    pass


def main():
    sys.stdout = sys.stderr  # whatever the libraries print must not break the protocol
    from mflux.models.common.config.model_config import ModelConfig
    from mflux.models.dreamlite.variants.edit.dreamlite_edit import DreamLiteEdit
    from mflux.models.dreamlite.variants.txt2img.dreamlite import DreamLite

    t = time.time()
    q = setting('models.mfluxQuantize', 'none')  # Settings → Machine → Python & models: none / 8 / 4 bits
    model = DreamLite(model_config=ModelConfig.from_name('dreamlite-mobile'), quantize=int(q) if q in ('8', '4') else None)
    # the edit variant is the same network: borrow the loaded weights instead of loading a second copy
    edit = DreamLiteEdit.__new__(DreamLiteEdit)
    edit.__dict__.update(model.__dict__)
    dict.update(edit, model)

    inbox = queue.Queue()
    cancelled = set()  # ids to drop (also read from inside the denoising loop)
    cur = {'id': None}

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

    class Progress:  # called after every denoising step
        def call_in_loop(self, t, seed, prompt, latents, config, time_steps):
            if cur['id'] in cancelled:
                raise Cancelled()
            reply({'id': cur['id'], 'step': t + 1, 'steps': config.num_inference_steps})
            if t + 1 == config.num_inference_steps:
                reply({'id': cur['id'], 'phase': 'decode'})

    model.callbacks.register(Progress())  # `edit` shares this registry
    threading.Thread(target=reader, daemon=True).start()
    reply({'ready': True, 'load': round(time.time() - t, 2)})
    while True:
        r = inbox.get()
        if r is None:
            break
        if r.get('id') in cancelled:
            reply({'id': r.get('id'), 'error': 'cancelled'})
            continue
        cur['id'] = r.get('id')
        try:
            reply({'id': cur['id'], 'phase': 'encode'})
            t = time.time()
            # DreamLite wants multiples of 32
            w = max(256, min(1536, int(r.get('width', 1024)) // 32 * 32))
            h = max(256, min(1536, int(r.get('height', 1024)) // 32 * 32))
            if r.get('ref'):
                img = edit.generate_image(seed=int(r.get('seed', 0)), prompt=str(r['prompt']), image_path=r['ref'], num_inference_steps=int(r.get('steps', 4)))
                if r.get('match') is False:
                    img.image = cover(img.image, w, h)
            else:
                img = model.generate_image(seed=int(r.get('seed', 0)), prompt=str(r['prompt']), num_inference_steps=int(r.get('steps', 4)), height=h, width=w)
            tmp = r['out'] + '.tmp.png'
            img.save(path=tmp, overwrite=True)
            os.replace(tmp, r['out'])
            reply({'id': r.get('id'), 'ok': True, 'secs': round(time.time() - t, 2)})
        except Cancelled:
            reply({'id': r.get('id'), 'error': 'cancelled'})
        except Exception as e:  # keep serving: one bad request must not cost the loaded model
            reply({'id': r.get('id'), 'error': f'{type(e).__name__}: {e}'[:300]})


if __name__ == '__main__':
    main()
