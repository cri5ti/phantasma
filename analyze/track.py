"""Fit a closed polygon between hand-keyed outlines in source pixels."""
import argparse
import json
import os
from pathlib import Path

import cv2
import numpy as np


def basis(points):
    z = points[:, 0] + 1j * points[:, 1]
    return z - z.mean()


def similarity(reference, points):
    a, b = basis(reference), basis(points)
    return np.vdot(a, b) / max(np.vdot(a, a).real, 1e-8)


def profile(frame, shapes):
    """Sample across each edge, at three positions along it. Each strip belongs to its two vertices."""
    ends = np.roll(shapes, -1, axis=1)
    edges = ends - shapes
    length = np.linalg.norm(edges, axis=-1, keepdims=True)
    normal = np.stack((-edges[:, :, 1], edges[:, :, 0]), axis=-1) / np.maximum(length, 0.01)
    area = (shapes[:, :, 0]*ends[:, :, 1] - shapes[:, :, 1]*ends[:, :, 0]).sum(1)
    normal *= np.sign(area)[:, None, None]
    radius = np.clip(np.sqrt(np.abs(area)/2) * 0.12, 2, 16)
    samples = shapes[:, :, None, :] + edges[:, :, None, :] * np.array([0.2, 0.5, 0.8])[None, None, :, None]
    xy = samples[:, :, :, None, :] + normal[:, :, None, None, :] * radius[:, None, None, None, None] * np.array([-1, -0.4, 0.4, 1, 2])[None, None, None, :, None]
    maps = xy.reshape(len(shapes), -1, 2).astype(np.float32)
    return cv2.remap(frame, maps, None, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).reshape(*xy.shape[:-1], 3).astype(np.float32)


def costs(frame, shapes, reference):
    p = profile(frame, shapes)
    edges = (p[..., 3, :] - p[..., 0, :]) - (reference[..., 3, :] - reference[..., 0, :])
    interior = p[..., 2:, :] - reference[..., 2:, :]
    return 0.55*np.minimum(abs(edges), 50).mean(axis=(2, 3)) + 0.45*np.minimum(abs(interior), 45).mean(axis=(2, 3, 4))


def fit(frame, prior, anchor, reference, radius):
    # Move the complete outline first, then allow the vertices to follow local changes of shape.
    offsets = np.linspace(-radius, radius, 7)
    shifts = np.stack(np.meshgrid(offsets, offsets), axis=-1).reshape(-1, 2)
    shapes = prior + shifts[:, None, :]
    error = costs(frame, shapes, reference).mean(1) + 1.5*np.linalg.norm(shifts, axis=1)/radius
    shape = shapes[np.argmin(error)]
    centre = shape.mean(0)
    scales = np.array([0.95, 1., 1.05])
    candidates = centre + scales[:, None, None]*(shape-centre)
    shape = candidates[np.argmin(costs(frame, candidates, reference).mean(1) + abs(scales-1)*5)]
    tangent = np.roll(shape, -1, axis=0) - np.roll(shape, 1, axis=0)
    normal = np.stack([-tangent[:, 1], tangent[:, 0]], axis=1) / np.maximum(np.linalg.norm(tangent, axis=1, keepdims=True), 0.01)
    displacements = np.linspace(-min(4, radius), min(4, radius), 9)
    candidates = shape + displacements[:, None, None]*normal
    losses = costs(frame, candidates, reference)
    vertex_cost = (losses + np.roll(losses, 1, axis=1))/2 + abs(displacements[:, None])*0.65
    idx = vertex_cost.argmin(axis=0)
    shape = candidates[idx, np.arange(len(shape))]
    # Keep weak or hidden edges coupled to the rigid motion of the other vertices.
    z = basis(anchor) * similarity(anchor, shape)
    rigid = shape.mean(0) + np.stack((z.real, z.imag), axis=1)
    shape = 0.8*shape + 0.2*rigid
    quality = max(0., 1 - costs(frame, shape[None], reference).mean()/32)
    h, w = frame.shape[:2]
    visible = ((shape[:, 0]>=0) & (shape[:, 0]<w) & (shape[:, 1]>=0) & (shape[:, 1]<h)).mean()
    return (shape, quality) if quality > 0.16 and visible >= 0.5 else (prior, 0.)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('video')
    parser.add_argument('--request', required=True)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    spec = json.loads(Path(args.request).read_text())
    cap = cv2.VideoCapture(args.video)
    fps = cap.get(cv2.CAP_PROP_FPS)
    count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    if not fps or not count:
        raise ValueError('Cannot read source footage')
    w, h = (int(cap.get(prop)) for prop in (cv2.CAP_PROP_FRAME_WIDTH, cv2.CAP_PROP_FRAME_HEIGHT))
    first = max(0, min(count-1, round(spec['from']*fps)))
    last = max(first, min(count-1, round(spec['to']*fps)))
    anchors = {}
    for key in spec['keys']:
        i = max(first, min(last, int(np.floor(key['t']*fps+0.5))))
        anchors[i] = np.asarray(key['points'], dtype=float)
    keys = sorted(anchors)
    path = np.empty((last-first+1, *anchors[keys[0]].shape))
    quality = np.zeros(len(path))

    def read():
        ok, frame = cap.read()
        if not ok:
            raise ValueError('Cannot decode source frame')
        return cv2.GaussianBlur(frame, (3, 3), 0.8)

    refs = {}
    for i in keys:
        cap.set(cv2.CAP_PROP_POS_FRAMES, i)
        refs[i] = profile(read(), anchors[i][None])[0]
        path[i-first], quality[i-first] = anchors[i], 1

    passes = spec['passes']
    total = last-first + keys[-1]-keys[0] + (passes-1)*(len(path)-len(keys))
    done = 0

    def tick():
        nonlocal done
        done += 1
        if done % 8 == 0 or done == total:
            print(f'@progress frames {done} {total}', flush=True)

    def walk(start, end):
        pos, velocity = anchors[start], np.zeros(2)
        direction = 1 if end > start else -1
        frames = range(start+direction, end+direction, direction)
        block = max(1, min(24, 48_000_000//(3*w*h)))
        for k in range(0, len(frames), block):
            indices = frames[k:k+block]
            cap.set(cv2.CAP_PROP_POS_FRAMES, min(indices))
            decoded = [read() for _ in indices]
            for i, frame in zip(indices, decoded[::direction]):
                radius = np.clip(np.ptp(pos, axis=0).max()*0.35, 5, 90)
                new, q = fit(frame, pos+velocity, anchors[start], refs[start], radius)
                velocity = 0.55*velocity + 0.45*(new-pos).mean(0) if q else velocity*0.85
                pos = new
                tick()
                yield i, pos, q

    for start, end in [(keys[0], first), (keys[-1], last)]:
        for i, pos, q in walk(start, end):
            path[i-first], quality[i-first] = pos, q
    for a, b in zip(keys, keys[1:]):
        forward = {i: (p, q) for i, p, q in walk(a, b)}
        for i, back, qb in walk(b, a):
            if i == a:
                continue
            front, qf = forward[i]
            t = (i-a)/(b-a)
            wa, wb = (1-t)*qf, t*qb
            if wa+wb:
                path[i-first] = (wa*front + wb*back)/(wa+wb)
            else:
                path[i-first] = (1-t)*anchors[a] + t*anchors[b]
            quality[i-first] = max(qf, qb)
    for iteration in range(1, passes):
        previous = path.copy()
        cap.set(cv2.CAP_PROP_POS_FRAMES, first)
        for j in range(len(path)):
            frame = read()
            i = first+j
            if i in anchors:
                continue
            a = min(keys, key=lambda k: abs(k-i))
            prior = previous[j]
            if 0 < j < len(path)-1:
                prior = 0.5*prior + 0.25*(previous[j-1]+previous[j+1])
            p, q = fit(frame, prior, anchors[a], refs[a], max(1.5, 4/iteration))
            if q and q >= quality[j]-0.01:
                path[j], quality[j] = p, q
            tick()
    cap.release()
    ref = anchors[keys[0]]
    data = []
    for p, q in zip(path, quality):
        z = similarity(ref, p)
        data.extend([*p.mean(0), abs(z), np.degrees(np.angle(z)), q])
    result = dict(v=1, method='polygon', w=w, h=h, n=len(path), fps=fps, dt=1/fps,
                  t0=first/fps, ref=keys[0]/fps, box=[*ref.min(0), *np.ptp(ref, axis=0)],
                  shape='polygon', flags=dict(pos=True, scale=True, rot=True), data=data,
                  vertices=path.tolist())
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix('.tmp')
    tmp.write_text(json.dumps(result, allow_nan=False, separators=(',', ':')))
    os.replace(tmp, out)


if __name__ == '__main__':
    main()
