// DAW ↔ lyrics: the words live on a vocal stem (daw.lyrics, stem time) and the timeline lyrics are their projection
// through the stem's blocks (core/dawLyrics.ts; kept in step by the store's rule). Follow a track (keeps lyrics
// you already have), transcribe it (Whisper on the stem, aligned to the lyric sheet), or detach.
import { feedsVideo } from '../../core/daw';
import { adoptLyrics } from '../../core/dawLyrics';
import type { DawTrack } from '../../core/types';
import { lyricsStem, transcribe } from '../lyricsActions';
import { store } from '../store';
import { editDaw, session } from './state';

/** the lead vocal, by name: “Lead Vocals”, else a vocal track that isn't backing / choir */
export function leadVocal(): DawTrack | undefined {
  const ts = session().tracks.filter((t) => t.blocks.length);
  return ts.find((t) => /lead/i.test(t.name) && /voc|vox/i.test(t.name)) ?? ts.find((t) => /voc|vox|sing/i.test(t.name) && !/back|bgv|choir|harmon/i.test(t.name));
}

/** the track that most likely carries the words */
export function vocalTrack(): DawTrack | undefined {
  const ts = session().tracks;
  return ts.find((t) => t.src && t.src === lyricsStem()) ?? leadVocal() ?? ts.find((t) => /voc|vox/i.test(t.name));
}

/** the DAW is the song and the lyrics don't follow a stem yet: the lead vocal a song transcription goes to */
export const autoLead = () => (!lyricsStem() && feedsVideo(store.state.project) ? leadVocal() : undefined);

/** the lyrics follow this track's stem from now on (lyrics already timed on the timeline are carried over) */
export function followLyrics(t: DawTrack) {
  const cur = store.state.project.lyrics;
  editDaw((d) => {
    const base = { ...session(), lyrics: undefined };
    d.lyrics = cur?.lines.length ? adoptLyrics(base, t.src, cur, store.state.project.waves) : { src: t.src, lines: [] };
  }, { label: `Lyrics follow ‘${t.name}’` });
}

/** stop following: the timeline keeps the lyrics as they are now */
export const detachLyrics = () => editDaw((d) => { delete d.lyrics; }, { label: 'Lyrics no longer follow the DAW' });

/** Whisper on the stem, aligned to the lyric sheet (or the transcript's own words) — replaces the stem's words */
export async function transcribeTrack(t: DawTrack, language?: string) {
  if (lyricsStem() !== t.src) followLyrics(t);
  await transcribe({ useVocals: false, language });
}

/** how much of the stem's sung words the arrangement plays */
export function lyricCoverage(): { lines: number; words: number; played: number } | null {
  const L = store.state.project.daw?.lyrics;
  if (!L) return null;
  const words = L.lines.reduce((a, l) => a + l.words.length, 0);
  const played = store.state.project.lyrics?.lines.reduce((a, l) => a + l.words.length, 0) ?? 0;
  return { lines: L.lines.length, words, played };
}
