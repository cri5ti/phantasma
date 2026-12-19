// Split a picture into tiles (media panel → right-click a picture): a sheet / contact sheet / grid of shots cut into
// cols × rows new pictures, written next to it (<folder>/<name>/<name>-01.png …) and picked up as footage. Optional:
// trim each tile's edges (grid lines), key out a green screen, cover a tag in the top-left corner of each tile.
// Done in the browser; the server only writes the files (inside a media folder).
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MediaItem } from '../core/types';
import { lsGet, lsSet } from './feViews';
import { scanFootage } from './storyActions';

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)
interface Opts { cols: number; rows: number; inset: number; key: boolean; tagW: number; tagH: number }
const DEF: Opts = { cols: 2, rows: 3, inset: 0, key: false, tagW: 0, tagH: 0 };

/** green screen → transparency (spill removed): alpha from how much greener than red / blue a pixel is */
function keyGreen(d: ImageData) {
  const p = d.data, w = d.width, h = d.height;
  const a = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = p[i * 4], g = p[i * 4 + 1], b = p[i * 4 + 2], m = Math.max(r, b);
    a[i] = 1 - Math.min(1, Math.max(0, (g - m - 25) / 55));
    p[i * 4 + 1] = Math.min(g, m + 4); // despill
  }
  // a touch of softening on the matte edge (1-2-1 both ways)
  const t = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; t[i] = 0.25 * a[i - (x > 0 ? 1 : 0)] + 0.5 * a[i] + 0.25 * a[i + (x < w - 1 ? 1 : 0)]; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; a[i] = 0.25 * t[i - (y > 0 ? w : 0)] + 0.5 * t[i] + 0.25 * t[i + (y < h - 1 ? w : 0)]; }
  for (let i = 0; i < w * h; i++) p[i * 4 + 3] = Math.round(p[i * 4 + 3] * a[i]);
}

/** the median colour of a tile's border (its background), for covering a tag */
function borderColour(d: ImageData): [number, number, number] {
  const p = d.data, w = d.width, h = d.height, cs: number[][] = [[], [], []];
  const take = (x: number, y: number) => { const i = (y * w + x) * 4; for (let c = 0; c < 3; c++) cs[c].push(p[i + c]); };
  for (let x = 0; x < w; x += 2) { take(x, 1); take(x, h - 2); }
  for (let y = 0; y < h; y += 2) { take(1, y); take(w - 2, y); }
  return cs.map((a) => a.sort((x, y) => x - y)[a.length >> 1] ?? 0) as [number, number, number];
}

export const TileSplit: React.FC<{ m: MediaItem; onClose: () => void }> = ({ m, onClose }) => {
  const [o, setO] = useState<Opts>(() => { try { return { ...DEF, ...JSON.parse(lsGet('mv.tiles') ?? '{}') }; } catch { return DEF; } });
  useEffect(() => { lsSet('mv.tiles', JSON.stringify(o)); }, [o]);
  const set = (k: keyof Opts) => (v: number | boolean) => setO((x) => ({ ...x, [k]: v }));
  const base = m.src.replace(/^.*\//, '').replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-');
  const dir = m.src.includes('/') ? m.src.slice(0, m.src.lastIndexOf('/')) : '';
  const [name, setName] = useState(`${base}-tiles`);
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const out = `${dir ? `${dir}/` : ''}${name}`;
  const n = o.cols * o.rows;
  const tw = Math.floor(m.width / o.cols) - 2 * o.inset, th = Math.floor(m.height / o.rows) - 2 * o.inset;
  const okName = /^[\w-]+$/.test(name);
  const num = (k: keyof Opts, min: number, max: number, w = 50) => (
    <input type="number" min={min} max={max} value={o[k] as number} style={{ width: w }} onKeyDown={(e) => e.stopPropagation()}
      onChange={(e) => { const v = Math.round(Number(e.target.value)); if (v >= min && v <= max) set(k)(v); }} />
  );
  const grid = useMemo(() => ({
    backgroundImage: 'linear-gradient(to right, rgba(255,210,63,.9) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,210,63,.9) 1px, transparent 1px)',
    backgroundSize: `${100 / o.cols}% ${100 / o.rows}%`,
  }), [o.cols, o.rows]);

  const run = async () => {
    setBusy(true); setMsg('');
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = enc(m.src);
      await img.decode();
      const W = img.naturalWidth, H = img.naturalHeight;
      const cw = Math.floor(W / o.cols), ch = Math.floor(H / o.rows);
      const w = cw - 2 * o.inset, h = ch - 2 * o.inset;
      if (w < 4 || h < 4) throw new Error('the tiles would be too small');
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const g = cv.getContext('2d', { willReadFrequently: true })!;
      let k = 0;
      for (let r = 0; r < o.rows; r++)
        for (let c = 0; c < o.cols; c++) {
          k++;
          g.clearRect(0, 0, w, h);
          g.drawImage(img, c * cw + o.inset, r * ch + o.inset, w, h, 0, 0, w, h);
          if (o.key || o.tagW > 0) {
            const d = g.getImageData(0, 0, w, h);
            if (o.tagW > 0 && o.tagH > 0) {
              // the tag: covered with the tile's background colour (before keying, so it keys out with it)
              const [cr, cg, cb] = borderColour(d);
              for (let y = 0; y < Math.min(h, o.tagH); y++) for (let x = 0; x < Math.min(w, o.tagW); x++) { const i = (y * w + x) * 4; d.data[i] = cr; d.data[i + 1] = cg; d.data[i + 2] = cb; }
            }
            if (o.key) keyGreen(d);
            g.putImageData(d, 0, 0);
          }
          const blob = await new Promise<Blob>((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('png'))), 'image/png'));
          const path = `${out}/${name}-${String(k).padStart(2, '0')}.png`;
          const res = await fetch(`api/media/file?path=${encodeURIComponent(path)}${overwrite ? '&overwrite=1' : ''}`, { method: 'PUT', body: blob });
          if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `writing ${path} failed`);
          setMsg(`${k} / ${n}…`);
        }
      setMsg(`${n} pictures → ${out}/ — scanning the media…`);
      await scanFootage();
      setMsg(`${n} pictures in ${out}/ (in the media panel now)`);
    } catch (err) { setMsg(String((err as Error).message ?? err)); }
    setBusy(false);
  };

  return createPortal(
    <div className="fe-modal" onContextMenu={(e) => e.stopPropagation()}>
      <div className="fe-bar">
        <b>Split into tiles</b>
        <span className="dim">{m.src} · {m.width}×{m.height}</span>
        <span className="grow" />
        <button onClick={onClose} title="close"><L.X /> close</button>
      </div>
      <div style={{ padding: 14, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 1000 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {num('cols', 1, 40)} <span className="dim">columns ×</span> {num('rows', 1, 40)} <span className="dim">rows</span>
          <span style={{ marginLeft: 12 }} title="px trimmed from every tile edge (grid lines between the tiles)">trim</span> {num('inset', 0, 200)} <span className="dim">px</span>
          <label title="key out a green screen behind the subject (transparent PNGs)"><input type="checkbox" checked={o.key} onChange={(e) => set('key')(e.target.checked)} /> key out green screen</label>
          <span style={{ marginLeft: 12 }} title="cover a label / tag in the top-left corner of every tile with the tile's background colour (0 = off)">cover top-left tag</span>
          {num('tagW', 0, 2000, 60)} <span className="dim">×</span> {num('tagH', 0, 2000, 60)} <span className="dim">px</span>
        </div>
        <div style={{ position: 'relative', alignSelf: 'flex-start', background: 'repeating-conic-gradient(#2a2a2a 0 25%, #1c1c1c 0 50%) 0 0 / 12px 12px' }}>
          <img src={enc(m.src)} style={{ maxHeight: 360, maxWidth: 780, display: 'block' }} draggable={false} />
          <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', ...grid }} />
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} style={{ width: 200 }} />
          <label title="replace pictures of an earlier split with the same name"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> overwrite</label>
          <span className="dim">→ {out}/{name}-01.png … ({n} pictures, {tw}×{th})</span>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <button className="on" disabled={busy || !okName || m.remote || tw < 4 || th < 4} onClick={() => void run()}>
            {busy ? <><L.Loader className="spin" /> splitting…</> : <><L.Grid3x3 /> split</>}
          </button>
          {!okName ? <span className="warn">the name can have letters, digits, - and _</span> : null}
          {m.remote ? <span className="warn">download the picture first (it's streamed from the stock site)</span> : null}
          {msg ? <span>{msg}</span> : null}
        </div>
      </div>
    </div>,
    document.body,
  );
};
