// The content key of a rendered frame (frameCache.ts): the frame number plus a hash of everything that frame draws
// from — the composition's settings, every clip on screen at that moment (transitions included) with the footage,
// compositions, lyrics and shader files it uses, the song, and the render settings. An edit changes the key of the
// frames it touches and no other. Frames that draw from things kept only in memory (a morph's mesh being edited) get a
// key for this session and aren't written to disk.
import { effectsOf } from '../core/effects';
import { during } from '../core/frames';
import { clipSpan } from '../core/transitions';
import { prerenderItem } from '../core/precomp';
import { auditionOf, containerOf, isAudioClip, isAudioTrack } from '../core/timeline';
import type { Layer, MediaItem, Project } from '../core/types';
import { isScriptId } from '../gen/scriptGen';
import { isHtmlId } from '../gen/htmlGen';
import { isShaderId } from '../gen/userShaders';
import { outputOf } from '../core/output';

/** bump when the renderer draws anything differently: every cached frame is redrawn */
export const RENDER_VERSION = 2;

export interface HashInputs {
  project: Project;
  comp: string | null;
  media: MediaItem[];
  /** the render settings (scale, proxies, …) as a string */
  settings: string;
  /** what the song and its analysis are (file, DAW mix version, analysis stamp) */
  song: string;
  /** changes when any loaded shader file does (userShaders.shaderStamp) */
  shaders: string;
  /** changes with in-memory edits that aren't in the project (morph meshes): frames using them aren't persisted */
  session: string;
}

const jsonCache = new WeakMap<object, string>();
const js = (o: unknown): string => {
  if (!o || typeof o !== 'object') return JSON.stringify(o) ?? '';
  let s = jsonCache.get(o as object);
  if (s === undefined) jsonCache.set(o as object, (s = JSON.stringify(o)));
  return s;
};

export function fnv(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

/** clips a clip draws from besides itself: Track effects' sources, layer: references (mesh deform …) */
function refsOf(l: Layer): string[] {
  const out: string[] = [];
  const scan = (v: unknown) => {
    if (typeof v === 'string' && v.startsWith('layer:')) out.push(v.slice(6));
    else if (v && typeof v === 'object') for (const x of Object.values(v)) scan(x);
  };
  scan(l.params);
  for (const e of effectsOf(l)) { scan(e.params); if ((e.type === 'track' || e.type === 'screen') && typeof e.params.source === 'string') out.push(e.params.source); }
  for (const m of l.masks) scan(m.params);
  return out;
}

const usesShaders = (l: Layer) => isShaderId(l.gen) || isScriptId(l.gen) || isHtmlId(l.gen) || isShaderId(l.trans?.type) || effectsOf(l).some((e) => isShaderId(e.type)) || l.masks.some((m) => isShaderId(m.gen));

export class FrameHasher {
  private memo: { inp: HashInputs; global: string; spans: { id: string; start: number; end: number }[]; seg: Map<string, { hash: string; persist: boolean }> } | null = null;

  /** the key of frame f, and whether it may go to disk */
  key(inp: HashInputs, f: number): { key: string; persist: boolean } {
    const m = this.memo;
    if (!m || m.inp.project !== inp.project || m.inp.comp !== inp.comp || m.inp.media !== inp.media || m.inp.settings !== inp.settings
      || m.inp.song !== inp.song || m.inp.shaders !== inp.shaders || m.inp.session !== inp.session) {
      const p = inp.project;
      const c = containerOf(p, inp.comp);
      const size = outputOf(p, inp.comp);
      const global = js({
        v: RENDER_VERSION, w: size.width, h: size.height, fps: size.fps,
        // (a composition of another size: the ones placed in it may be drawn at the project's)
        ...(size.width !== p.width || size.height !== p.height ? { pw: p.width, ph: p.height } : {}), comp: inp.comp, bg: inp.comp ? (c as { background?: string }).background : p.background,
        camera: inp.comp ? null : p.camera ?? null, rs: (inp.comp ? (c as { resample?: string }).resample : null) ?? p.resample ?? null, tempo: p.tempo, aud: inp.comp ? auditionOf(p, inp.comp) : 0, tracks: c.tracks.filter((t) => !isAudioTrack(t)),
        settings: inp.settings, song: inp.song,
      });
      // (each clip's span, transitions included, once: the green bar asks for hundreds of frames at a time)
      const spans = c.layers.filter((l) => !isAudioClip(l)).map((l) => { const sp = clipSpan(c.layers, l); return { id: l.id, start: sp.start, end: sp.end }; });
      this.memo = { inp, global, spans, seg: new Map() };
    }
    const memo = this.memo!;
    const p = inp.project;
    const c = containerOf(p, inp.comp);
    const t = f / outputOf(p, inp.comp).fps;
    // clips on screen, transitions included (a clip shows past its ends there; its partner's settings matter too)
    let ids = '';
    for (const sp of memo.spans) if (during(t, sp.start, sp.end)) ids += ids ? `,${sp.id}` : sp.id;
    let seg = memo.seg.get(ids);
    if (!seg) {
      const on = new Set(ids.split(','));
      const active = c.layers.filter((l) => on.has(l.id));
      const parts = [memo.global];
      let persist = true;
      let shaders = false;
      const byId = new Map(c.layers.map((l) => [l.id, l]));
      const seen = new Set<string>();
      const add = (l: Layer) => {
        if (seen.has(l.id)) return;
        seen.add(l.id);
        parts.push(js(l));
        if (effectsOf(l).some((e) => e.type === 'screen')) parts.push('pin 2'); // (how a pin is placed: a new number draws those frames again)
        if (l.media) parts.push(js(inp.media.find((x) => x.id === l.media) ?? null));
        if (l.kind === 'comp') { parts.push(js(p.comps ?? null)); shaders = true; if (l.params?.prerender === true && l.comp) parts.push(js(prerenderItem(p, inp.media, l.comp) ?? null)); }
        if (l.gen === 'lyrics') parts.push(js(p.lyrics ?? null));
        if (usesShaders(l)) shaders = true;
        if (l.trans?.type === 'morph') persist = false;
        for (const r of refsOf(l)) { const x = byId.get(r); if (x) add(x); }
      };
      active.forEach(add);
      // compositions inside: their clips' footage and morphs count too
      if (active.some((l) => l.kind === 'comp')) {
        for (const comp of p.comps ?? []) for (const l of comp.layers) {
          if (l.media) parts.push(js(inp.media.find((x) => x.id === l.media) ?? null));
          if (l.kind === 'comp' && l.params?.prerender === true && l.comp) parts.push(js(prerenderItem(p, inp.media, l.comp) ?? null));
          if (l.trans?.type === 'morph') persist = false;
          if (usesShaders(l)) shaders = true;
        }
        if ((p.comps ?? []).some((cc) => cc.layers.some((l) => l.gen === 'lyrics'))) parts.push(js(p.lyrics ?? null));
      }
      if (shaders) parts.push(inp.shaders);
      if (!persist) parts.push(inp.session);
      seg = { hash: fnv(parts.join('|')), persist };
      memo.seg.set(ids, seg);
    }
    return { key: `f${f}-${seg.hash}`, persist: seg.persist };
  }
}
