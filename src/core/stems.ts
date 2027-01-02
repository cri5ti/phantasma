// Stem audio: a DAW session kept as ONE sound of the media library. On disk it is a folder in a media folder with a
// stems.json in it (that file is what makes the folder a stem audio):
//   media/audio/<name>/stems.json   { v, id, name, session, mix? }: the DAW session, its own files named "./<file>"
//   media/audio/<name>/<stem>.wav   the stems
//   media/audio/<name>/mix.wav      the session bounced: what the clips on the timeline play
// Media lists the folder as one item, the timeline plays its mix.wav like any sound file; only the DAW stage sees the stems.
// In the editor the sessions are `project.stems` (by id), so edits undo and autosave like the rest; the server takes them out of
// phantasma.json when it is written and puts them back when it is read (server/stemFiles.ts). Pure.
import { mixHash, naturalSort, newSession, newTrack } from './daw';
import type { DawSession, DawTrack, Project, StemDoc, TempoSection } from './types';

export const STEMS_FILE = 'stems.json';
export const STEMS_MIX = 'mix.wav';
export const STEMS_VERSION = 1;

type P = Pick<Project, 'stems'>;
export const stemDocs = (p: P): StemDoc[] => Object.values(p.stems ?? {}).filter((d) => d && typeof d.dir === 'string' && Array.isArray(d.session?.tracks));
export const mixOf = (d: Pick<StemDoc, 'dir'>) => `${d.dir}/${STEMS_MIX}`;
/** the stem audio whose mix this sound file is */
export const stemsOfSrc = (p: P, src: string | undefined): StemDoc | undefined => (src?.endsWith(`/${STEMS_MIX}`) ? stemDocs(p).find((d) => mixOf(d) === src) : undefined);
/** the version of a sound file that is a mix ('' for any other file): players decode it again when it changes */
export const mixVer = (p: P, src: string) => stemsOfSrc(p, src)?.mix?.hash ?? '';

/** every DAW track of the project: the song's session and the stem audios' */
export const allTracks = (p: Pick<Project, 'daw' | 'stems'>): DawTrack[] => [...(p.daw?.tracks ?? []), ...stemDocs(p).flatMap((d) => d.session.tracks)];

/** `fn` on every source path of the session (stems, blocks, where a baked block came from) */
export function mapSrcs(s: DawSession, fn: (src: string) => string): DawSession {
  return {
    ...s,
    tracks: s.tracks.map((t) => ({
      ...t, src: t.src && fn(t.src),
      blocks: t.blocks.map((b) => ({ ...b, src: fn(b.src), ...(b.origin ? { origin: b.origin.map((o) => ({ ...o, src: fn(o.src) })) } : {}) })),
    })),
  };
}
/** its own files as "./<file>": the folder can be moved or renamed */
export const toRelative = (s: DawSession, dir: string) => mapSrcs(s, (x) => (x.startsWith(`${dir}/`) ? `./${x.slice(dir.length + 1)}` : x));
export const toProject = (s: DawSession, dir: string) => mapSrcs(s, (x) => (x.startsWith('./') ? `${dir}/${x.slice(2)}` : x));

/** a new session of these files (names in the folder): a track each, blocks cut when the editor first decodes them. It runs on
 *  its own grid (where a clip of it sits on the timeline says nothing about its beats); `tag` keeps its track ids apart from other sessions' */
export function stemSession(dir: string, files: string[], tag: string): DawSession {
  const s = newSession(120, 0, 4);
  s.songTempo = false;
  s.tracks = [...files].sort(naturalSort).map((f, i) => newTrack(`t${tag}${i + 1}`, `${dir}/${f}`, i));
  return s;
}

/** the grid a stem audio runs on */
export const stemSections = (s: DawSession): TempoSection[] => [{ start: -1e4, end: 1e5, bpm: s.bpm, beatOffset: s.offset, beatsPerBar: s.beatsPerBar, label: 'grid' }];
/** what its mix is made from (where the folder is doesn't matter) */
export const stemHash = (d: StemDoc, waves?: Project['waves']) => mixHash(toRelative(d.session, d.dir), stemSections(d.session), waves);
/** does its mix.wav need making again (`fresh`: its blocks are not cut yet, there is nothing to bounce) */
export const mixStale = (d: StemDoc, waves?: Project['waves']) => !d.fresh && d.mix?.hash !== stemHash(d, waves);

/** a path after files or folders moved ([from, to] each): undefined when it did not */
export function movedTo(remap: [string, string][], p: string): string | undefined {
  for (const [a, b] of remap) { if (p === a) return b; if (p.startsWith(`${a}/`)) return b + p.slice(a.length); }
  return undefined;
}
/** the project's sounds after files moved: clips' sounds, the DAW's and the stem audios' sources, Wave edits. The same object when none did */
export function followSounds(p: Project, remap: [string, string][], memo = new WeakMap<object, unknown>()): Project {
  const walk = <T>(v: T, key = ''): T => {
    if (typeof v === 'string') return ((key === 'src' || key === 'dir') ? movedTo(remap, v) ?? v : v) as T;
    if (!v || typeof v !== 'object') return v;
    const seen = memo.get(v);
    if (seen !== undefined) return seen as T;
    let out: any = null;
    for (const [k, x] of Object.entries(v)) { const y = walk(x, Array.isArray(v) ? '' : k); if (y !== x) { out ??= Array.isArray(v) ? v.slice() : { ...v }; out[k] = y; } }
    memo.set(v, out ?? v);
    return out ?? v;
  };
  const clips = <C extends { layers: Project['layers'] }>(c: C): C => {
    let ch = false;
    const layers = c.layers.map((l) => { if (!l.sound) return l; const s = walk(l.sound); if (s === l.sound) return l; ch = true; return { ...l, sound: s }; });
    return ch ? { ...c, layers } : c;
  };
  let q = clips(p);
  if (q.comps) { const comps = q.comps.map(clips); if (comps.some((c, i) => c !== q.comps![i])) q = { ...q, comps }; }
  for (const k of ['daw', 'stems', 'waves'] as const) { const v = walk(q[k]); if (v !== q[k]) q = { ...q, [k]: v }; }
  return q;
}
