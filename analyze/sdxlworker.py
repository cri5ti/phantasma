"""Warm text-to-image worker (SDXL-Turbo, fp16, diffusers): loads the model once, then makes pictures as fast as the model
runs (1-4 steps, no guidance) — the server (server/sdxlApi.ts) keeps it alive between requests and stops it when idle.

Run as: .venv-sdxl/bin/python analyze/sdxlworker.py <model dir>
The model dir is the diffusers folder of stabilityai/sdxl-turbo with the fp16 weights, which the server downloads on first
use (server/sdxlApi.ts). The python packages (torch, diffusers, ...) are installed into .venv-sdxl by the server too.
SDXL-Turbo is under the Stability AI community licence (non-commercial research use unless you have a membership).

Protocol: one JSON object per line on stdin
  {"id": 1, "prompt": "...", "width": 768, "height": 448, "steps": 4, "seed": 7, "out": "/abs/path.png"}
  {"cancel": 1} drops request 1 (waiting in the queue, or stops it between two denoising steps).
and one per line on stdout: {"id": 1, "ok": true, "secs": 1.9} | {"id": 1, "error": "..."} | {"ready": true, "load": 3.2, "device": "mps"}
plus progress while a picture is made: {"id": 1, "phase": "encode"} → {"id": 1, "step": 2, "steps": 4} → {"id": 1, "phase": "decode"}.
"""
import json
import os
import queue
import sys
import threading
import time

from mvsettings import device as pick_device, half_ok


def reply(o):
    sys.__stdout__.write(json.dumps(o) + '\n')
    sys.__stdout__.flush()


class Cancelled(Exception):
    pass


def main():
    sys.stdout = sys.stderr  # whatever the libraries print must not break the protocol
    import torch
    # the pipeline itself, not AutoPipeline: that one imports every pipeline of diffusers, some of which break on a new torch
    from diffusers import StableDiffusionXLPipeline

    path = sys.argv[1]
    device = pick_device(torch)  # Settings → Machine → Python & models
    dtype = torch.float16 if half_ok(device) else torch.float32
    t = time.time()
    pipe = StableDiffusionXLPipeline.from_pretrained(path, torch_dtype=dtype, variant='fp16', use_safetensors=True)
    pipe.to(device)
    pipe.set_progress_bar_config(disable=True)
    # a picture is made in 1-4 steps: a decoder that is cheap on memory keeps a large size from running out of it
    pipe.vae.enable_tiling()

    inbox = queue.Queue()
    cancelled = set()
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

    def after_step(p, i, _t, kw):  # called after every denoising step
        if cur['id'] in cancelled:
            raise Cancelled()
        steps = p.num_timesteps if hasattr(p, 'num_timesteps') else 0
        reply({'id': cur['id'], 'step': i + 1, 'steps': steps or i + 1})
        if steps and i + 1 == steps:
            reply({'id': cur['id'], 'phase': 'decode'})
        return kw

    threading.Thread(target=reader, daemon=True).start()
    reply({'ready': True, 'load': round(time.time() - t, 2), 'device': device})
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
            w = max(256, min(1536, int(r.get('width', 512)) // 8 * 8))
            h = max(256, min(1536, int(r.get('height', 512)) // 8 * 8))
            steps = max(1, min(8, int(r.get('steps', 4))))
            # the seed makes the noise on the CPU: the same on every device, so a seed means the same picture
            gen = torch.Generator('cpu').manual_seed(int(r.get('seed', 0)))
            img = pipe(prompt=str(r['prompt']), num_inference_steps=steps, guidance_scale=0.0, width=w, height=h, generator=gen, callback_on_step_end=after_step).images[0]
            tmp = r['out'] + '.tmp.png'
            img.save(tmp)
            os.replace(tmp, r['out'])
            if device == 'mps':
                torch.mps.empty_cache()
            reply({'id': r.get('id'), 'ok': True, 'secs': round(time.time() - t, 2)})
        except Cancelled:
            reply({'id': r.get('id'), 'error': 'cancelled'})
        except Exception as e:  # keep serving: one bad request must not cost the loaded model
            reply({'id': r.get('id'), 'error': f'{type(e).__name__}: {e}'[:300]})


if __name__ == '__main__':
    main()
