// Sound on the timeline besides the song. A video clip's own sound: switched on (the video's audio is extracted once to
// media/clips/, by the server's ffmpeg), its level, and opening it in the Wave stage — or split off to an
// audio clip on an audio track, which then is edited like any audio. Audio clips: added from sound files, laid out on
// audio tracks. The preview and the export play it all with the song (core/clipSound.ts, render/clipSound.ts).
import type { Draft } from 'immer';
import { newAudioLayer } from '../core/project';
import { isRemapped } from '../core/remap';
import { containerOf, insertIndex, isAudioTrack, newTrack, trackFree, type Container } from '../core/timeline';
import { editLength, isWaveSrc, waveIdOf } from '../core/wave';
import { mixVer, stemsOfSrc } from '../core/stems';
import type { Layer, Project } from '../core/types';
import { decodeFile } from '../render/clipSound';
import { store } from './store';
import { toast } from './toast';

/** every clip of the project (main timeline and compositions), for edits that find clips by id */
export const allClips = (p: Project | Draft<Project>) => [...p.layers, ...(p.comps ?? []).flatMap((c) => c.layers)] as Layer[];

/** the extracted sound of a media file (made once per file version), or an error */
export async function extractSound(mediaId: string): Promise<string> {
  const m = store.state.media.find((x) => x.id === mediaId);
  if (!m) throw new Error('the clip\'s footage is not in the media list');
  const r = await fetch('api/clipaudio', { method: 'POST', body: JSON.stringify({ src: m.src }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j.path as string;
}

/** the sound of each video the clips show that has none extracted yet (a message on the screen meanwhile; failures toast) */
async function extractFor(clips: Layer[]): Promise<Map<string, string>> {
  const src = new Map<string, string>();
  const need = [...new Set(clips.filter((l) => !l.sound?.src && l.media).map((l) => l.media!))];
  if (need.length) store.set({ busy: `Extracting the sound of ${need.length > 1 ? `${need.length} videos` : 'the video'}…` });
  const fails: string[] = [];
  for (const m of need) {
    try { src.set(m, await extractSound(m)); } catch (e: any) { fails.push(String(e?.message ?? e)); }
  }
  store.set({ busy: null });
  if (fails.length) toast(`⚠ ${[...new Set(fails)].join(' · ')}`);
  return src;
}

/** sound on / off for these clips (video clips only); the first time, each video's sound is extracted */
export async function setSound(ids: string[], on: boolean) {
  const p = store.state.project;
  const clips = allClips(p).filter((l) => ids.includes(l.id) && l.kind === 'video');
  if (!clips.length) return;
  const src = on ? await extractFor(clips) : new Map<string, string>();
  const set = new Set(clips.map((l) => l.id));
  let n = 0;
  store.edit((d) => {
    for (const l of allClips(d)) {
      if (!set.has(l.id)) continue;
      const s = l.sound?.src || (l.media ? src.get(l.media) : undefined);
      if (on && !s) continue;
      if (l.sound) { l.sound.on = on; if (on) delete l.sound.split; }
      else if (s) l.sound = { on, src: s };
      n++;
    }
  }, { label: `${on ? 'Sound on' : 'Sound off'}${clips.length > 1 ? ` · ${clips.length} clips` : ''}` });
  return n;
}

export function setSoundGain(id: string, db: number, merge?: string) {
  store.edit((d) => { const l = allClips(d).find((x) => x.id === id); if (l?.sound) l.sound.gain = +db.toFixed(2) || undefined; }, merge ?? `sound-gain-${id}`);
}


// ---- audio clips ----------------------------------------------------------------------------------------------

/** how long a sound lasts (a file, or a Wave edit): decoded once, shared with the preview; 0 when it can't be read */
export async function soundLength(src: string): Promise<number> {
  if (isWaveSrc(src)) { const w = store.state.project.waves?.find((x) => x && x.id === waveIdOf(src)); return w ? editLength(w) : 0; }
  // a stem audio whose mix is not made yet (or not current): bounced first
  const doc = stemsOfSrc(store.state.project, src);
  if (doc) await (await import('./daw/stemMix')).ensureStemMix(doc.id);
  return (await decodeFile(src, mixVer(store.state.project, src)))?.duration ?? 0;
}

/** what a clip of this sound is called: the file's name, a stem audio's folder */
export const soundName = (src: string) => stemsOfSrc(store.state.project, src)?.name ?? src.split('/').pop()!.replace(/\.[^.]+$/, '');

/** the container (main timeline or composition) that holds the clip */
function holder(p: Draft<Project>, id: string): Draft<Container> | undefined {
  return [p as Draft<Container>, ...((p.comps ?? []) as Draft<Container>[])].find((c) => c.layers.some((l) => l.id === id));
}

/** an audio track of `c` that is free over [a, b] (the topmost of them), else a new one on top of the audio ones */
function audioTrackFor(c: Draft<Container>, a: number, b: number, prefer?: string): string {
  const mine = c.tracks.filter(isAudioTrack);
  const ok = (t: { id: string; locked?: boolean }) => !t.locked && trackFree(c as Container, t.id, a, b);
  const free = (prefer ? mine.find((t) => t.id === prefer && ok(t)) : undefined) ?? [...mine].reverse().find(ok);
  if (free) return free.id;
  const t = newTrack(c as Container, undefined, 'audio');
  c.tracks.splice(insertIndex(c as Container, 'audio', mine.length), 0, t);
  return t.id;
}

/**
 * Split the sound off these video clips: each gets an audio clip of the same stretch of its sound (same place, in-point,
 * speed, loop, fades and level) on an audio track, and the video itself goes silent. The video's audio is extracted to
 * a WAV once per file (shared by every clip of it): the audio clips only point into it, so they can be trimmed longer
 * again, split, moved, and edited in the Wave editor. Returns the audio clips made.
 */
export async function splitAudio(ids: string[]): Promise<string[]> {
  const p = store.state.project;
  const all = allClips(p).filter((l) => ids.includes(l.id) && l.kind === 'video' && l.media);
  const clips = all.filter((l) => !isRemapped(l) && !(typeof l.params.speed === 'number' && l.params.speed <= 0));
  if (all.length > clips.length) toast(`⚠ ${all.length - clips.length} clip(s) not split: a time remap or a frozen clip has no sound to follow`);
  if (!clips.length) return [];
  const src = await extractFor(clips);
  const lens = new Map<string, number>();
  for (const l of clips) {
    const s = l.sound?.src || src.get(l.media!);
    if (s && !lens.has(s)) lens.set(s, await soundLength(s));
  }
  const made: string[] = [];
  store.edit((d) => {
    for (const l of clips) {
      const s = l.sound?.src || src.get(l.media!);
      const len = s ? lens.get(s) ?? 0 : 0;
      if (!s || !(len > 0)) continue;
      const v = allClips(d).find((x) => x.id === l.id);
      const c = v && holder(d, v.id);
      if (!v || !c) continue;
      const a = newAudioLayer(`${v.name}`, s, len, v.start, v.end, v.sound?.gain);
      if (typeof v.params.offset === 'number' && v.params.offset) a.params.offset = v.params.offset;
      if (typeof v.params.speed === 'number' && v.params.speed !== 1) a.params.speed = v.params.speed;
      if (v.params.loop !== false) a.params.loop = true;
      a.fadeIn = v.fadeIn; a.fadeOut = v.fadeOut;
      a.track = audioTrackFor(c, v.start, v.end);
      c.layers.push(a as Draft<Layer>);
      v.sound = { ...(v.sound ?? { src: s }), on: false, src: s, split: a.id };
      made.push(a.id);
    }
  }, { label: `Split the audio off ${clips.length > 1 ? `${clips.length} clips` : 'a clip'}` });
  if (made.length) store.set({ sel: { layerId: made[0], layerIds: made.length > 1 ? made : undefined } });
  else toast('⚠ nothing to split: the video has no sound');
  return made;
}

/** put a video's sound back on the picture: the split-off audio clips go, and the clips play it again */
export function mergeAudio(ids: string[]) {
  store.edit((d) => {
    for (const v of allClips(d)) {
      if (!ids.includes(v.id) || !v.sound?.split) continue;
      const a = v.sound.split;
      const c = holder(d, a);
      if (c) c.layers = c.layers.filter((x) => x.id !== a);
      v.sound.on = true;
      delete v.sound.split;
    }
  }, { label: 'Put the audio back on the clip' });
}

/** the audio clip that was split off this video clip, if it is still there */
export const splitOf = (l: Layer, p: Project = store.state.project) => (l.sound?.split ? allClips(p).find((x) => x.id === l.sound!.split) : undefined);

/**
 * Add sound files to the open composition as audio clips, one after the other from `at` (or each on its own track when
 * `stack`): on `track` when it is free, else on a free audio track, else on a new one. Returns the clips made.
 */
export async function addAudioClips(files: string[], o: { at?: number; track?: string; stack?: boolean } = {}): Promise<string[]> {
  if (!files.length) return [];
  store.set({ busy: `Reading ${files.length > 1 ? `${files.length} sounds` : 'the sound'}…` });
  const lens = await Promise.all(files.map((f) => soundLength(f).catch((e) => { console.error('sound', f, e); return 0; })));
  store.set({ busy: null });
  const bad = files.filter((_, i) => !(lens[i] > 0));
  if (bad.length) toast(`⚠ could not read ${bad.map((f) => f.split('/').pop()).join(', ')}`);
  const comp = store.state.comp;
  const made: string[] = [];
  let at = o.at ?? store.time;
  store.edit((p) => {
    const c = containerOf(p, comp) as Draft<Container>;
    files.forEach((f, i) => {
      const len = lens[i];
      if (!(len > 0)) return;
      const name = soundName(f);
      const dur = Math.max(0.05, Math.min(len, Math.max(0.05, c.duration - at)));
      const l = newAudioLayer(name, f, len, +at.toFixed(4), +(at + dur).toFixed(4));
      l.track = audioTrackFor(c, l.start, l.end, o.track);
      c.layers.push(l as Draft<Layer>);
      made.push(l.id);
      if (!o.stack) at += dur;
    });
  }, { label: files.length > 1 ? `Add ${made.length} sounds` : 'Add a sound' });
  if (made.length) store.set({ sel: { layerId: made[0], layerIds: made.length > 1 ? made : undefined } });
  return made;
}

/** a track's strip: level (dB), pan, effects */
export function setStrip(trackId: string, patch: { volume?: number; pan?: number }, merge?: string) {
  store.edit((p) => {
    const t = containerOf(p, store.state.comp).tracks.find((x) => x.id === trackId);
    if (!t) return;
    if (patch.volume !== undefined) t.volume = +patch.volume.toFixed(2) || undefined;
    if (patch.pan !== undefined) t.pan = +patch.pan.toFixed(2) || undefined;
  }, merge ?? `strip-${trackId}`);
}
