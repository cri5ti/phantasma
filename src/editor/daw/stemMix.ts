// Stem audios in the editor (core/stems.ts): opened in the DAW stage, and their mix.wav kept in step with their session.
// A new one gets its blocks and tempo from its stems first. A mix is bounced about a second after its session changed (an
// edit, an undo, a Wave edit one of its blocks plays), never while the DAW or the Wave stage is open: leaving them does it.
import { estimateTempo } from '../../core/daw';
import { mixOf, mixStale, stemDocs, stemHash, stemsOfSrc } from '../../core/stems';
import type { DawTrack, Layer, Project, StemDoc } from '../../core/types';
import { allClips } from '../clipSoundActions';
import { scanFootage } from '../mediaActions';
import { store } from '../store';
import { toast } from '../toast';
import { engine } from './engine';
import { render, wav } from './mixdown';
import { blocksFrom, detecting, dw, songLength } from './state';

const docOf = (id: string): StemDoc | undefined => store.state.project.stems?.[id];

/** a doc the server made (an import, a folder turned into one): the project has it from now on. Not an edit: undo never takes it away */
export function takeDoc(doc: StemDoc) {
  store.amend((p) => { (p.stems ??= {})[doc.id] ??= doc; });
}

/** decode what the session plays; throws when something can't be read (a bounce without it would lose it silently) */
async function loadSources(tracks: DawTrack[]) {
  const srcs = [...new Set(tracks.flatMap((t) => [t.src, ...t.blocks.map((b) => b.src)]).filter(Boolean))];
  const bufs = await Promise.all(srcs.map((s) => engine.load(s)));
  const bad = srcs.filter((_, i) => !bufs[i]);
  if (bad.length) throw new Error(`could not read ${bad.join(', ')}`);
}

/** cut the blocks of a new one and find its tempo (from the drums) */
async function prepare(id: string) {
  const d = docOf(id);
  if (!d?.fresh) return;
  await loadSources(d.session.tracks);
  const blocks = new Map(d.session.tracks.map((t) => [t.id, blocksFrom(t.src) ?? []]));
  const drums = d.session.tracks.find((t) => /drum/i.test(t.name)) ?? d.session.tracks.find((t) => /perc|beat/i.test(t.name));
  const env = drums && engine.peaks.get(drums.src)?.env;
  const est = env ? estimateTempo(env, d.session.beatsPerBar) : null;
  store.amend((p) => {
    const x = p.stems?.[id];
    if (!x?.fresh) return;
    for (const t of x.session.tracks) if (!t.blocks.length) t.blocks = blocks.get(t.id) ?? [];
    if (est) { x.session.bpm = est.bpm; x.session.offset = est.offset; }
    delete x.fresh;
  });
}

const running = new Map<string, Promise<void>>();
/** sessions whose bounce failed: not tried again until they change */
const failed = new Map<string, string>();

/** its mix.wav made (again) if the session changed since; throws when it can't be */
export function ensureStemMix(id: string): Promise<void> {
  const busy = running.get(id);
  if (busy) return busy.catch(() => undefined).then(() => ensureStemMix(id));
  const d0 = docOf(id);
  if (!d0 || (!d0.fresh && !mixStale(d0, store.state.project.waves))) return Promise.resolve();
  const p = bounce(id).finally(() => running.delete(id));
  running.set(id, p);
  return p;
}

async function bounce(id: string) {
  await prepare(id);
  const d = docOf(id);
  if (!d) return;
  const waves = store.state.project.waves;
  const hash = stemHash(d, waves);
  await loadSources(d.session.tracks);
  const { ch, sr } = await render(d.session, songLength(d.session), d.session.bpm || 120);
  const duration = ch[0].length / sr;
  const r = await fetch(`api/stems/mix?${new URLSearchParams({ id, hash, duration: String(duration) })}`, { method: 'PUT', body: wav(ch, sr).blob });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  // the clips on the timeline: the new mix (its hash is part of what they play), as long as it is now
  store.amend((p) => {
    const x = p.stems?.[id];
    if (!x) return;
    x.mix = { hash, duration };
    const src = mixOf(x as StemDoc), len = +duration.toFixed(4);
    for (const l of allClips(p)) if (l.sound?.src === src && l.sound.len !== len) l.sound.len = len;
  });
  const now = docOf(id);
  if (now) engine.forget(mixOf(now), true); // its waveform
  failed.delete(id);
  rescan();
}

/** its length and thumbnail in the media list (one scan for bounces that end together) */
let scanTimer: ReturnType<typeof setTimeout> | null = null;
function rescan() {
  if (scanTimer) clearTimeout(scanTimer);
  scanTimer = setTimeout(() => { scanTimer = null; void scanFootage(); }, 300);
}

/** every mix the project's clips may play, current (before an export) */
export async function ensureStemMixes(p: Project = store.state.project) {
  const used = new Set(allClips(p).map((l) => stemsOfSrc(p, l.sound?.src)?.id).filter((x): x is string => !!x));
  for (const id of used) await ensureStemMix(id);
}

/** open a stem audio in the DAW stage; `at`: seconds into it */
export function openStems(id: string, at = 0) {
  if (!docOf(id)) { toast('⚠ that stem audio is not in the project any more'); return; }
  engine.stop();
  dw.set({ sel: [], range: null, track: null, loop: null, looping: false, sweep: null, fxOpen: null, scroll: 0, scrollY: 0 });
  startAt = at;
  store.set({ stems: id, mode: 'daw' });
  void prepare(id).catch((e) => toast(`⚠ ${e?.message ?? e}`));
}
/** where the DAW stage starts in the stem audio that was just opened (null: it was not: coming back from the Wave stage) */
let startAt: number | null = null;
export const takeStart = () => { const t = startAt; startAt = null; return t; };

/** the DAW stage on the song's own session */
export function openSongDaw() {
  if (store.state.stems) dw.set({ sel: [], range: null, track: null, loop: null, sweep: null, fxOpen: null, scroll: 0, scrollY: 0 });
  store.set({ stems: null, mode: 'daw' });
}

/** the stem audio an audio clip plays */
export const stemsOfClip = (l: { sound?: { src: string } }) => stemsOfSrc(store.state.project, l.sound?.src);

/** …opened where the playhead is in the clip (else at its in-point) */
export function openStemsClip(l: Layer) {
  const d = stemsOfClip(l);
  if (!d) return;
  const off = typeof l.params.offset === 'number' ? Math.max(0, l.params.offset) : 0;
  const rate = typeof l.params.speed === 'number' && l.params.speed > 0 ? l.params.speed : 1;
  const inside = store.time >= l.start && store.time < l.end;
  openStems(d.id, Math.min(d.mix?.duration ?? Infinity, off + (inside ? (store.time - l.start) * rate : 0)));
}

/** keep the mixes current: at boot, then after every change of a session */
export function startStemWatch() {
  let last: unknown = null, lastWaves: unknown = null, lastMode: unknown = null, timer: ReturnType<typeof setTimeout> | null = null;
  const run = async () => {
    const s = store.state;
    if (s.mode === 'daw' || s.mode === 'wave') return;
    for (const d of stemDocs(s.project)) {
      if ((!d.fresh && !mixStale(d, s.project.waves)) || detecting(d.id)) continue;
      const h = stemHash(d, s.project.waves);
      if (failed.get(d.id) === h) continue;
      try { await ensureStemMix(d.id); } catch (e: any) {
        console.error('stem mix', d.dir, e);
        failed.set(d.id, h);
        toast(`⚠ ‘${d.name}’ could not be mixed (its clips keep the previous mix): ${e?.message ?? e}`);
      }
    }
  };
  const look = () => {
    const s = store.state;
    if (s.project.stems === last && s.project.waves === lastWaves && s.mode === lastMode) return;
    last = s.project.stems; lastWaves = s.project.waves; lastMode = s.mode;
    if (timer) clearTimeout(timer);
    if (last) timer = setTimeout(() => void run(), 900);
  };
  store.subscribe(look);
  look();
}
