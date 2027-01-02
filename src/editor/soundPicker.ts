// "Add sounds…" on an audio track: the project's sound files in a menu (the media folders', by folder, the song's folder, stems/), or files from
// the computer (into the media by the importer). Each becomes an audio clip at the playhead.
import { listFiles } from './daw/state';
import { importFiles } from './importer';
import { addAudioClips } from './clipSoundActions';
import { openMenu, type MenuItem } from './lyrics/menus';
import { store } from './store';
import { mixOf, stemDocs } from '../core/stems';

const name = (f: string) => f.split('/').pop()!;

export async function pickSounds(track: string | undefined, x: number, y: number) {
  const f = await listFiles(true);
  const docs = stemDocs(store.state.project);
  const at = +store.time.toFixed(3);
  const add = (src: string) => () => void addAudioClips([src], { at, track });
  const section = (head: string, files: string[], where = true): MenuItem[] => (files.length ? [{ head }, ...files.map((s) => ({ label: name(s), hint: where && s.includes('/') ? s.slice(0, s.lastIndexOf('/')) : undefined, on: add(s) }))] : []);
  const byFolder = new Map<string, string[]>();
  for (const s of f.sounds ?? []) { const d = s.slice(0, s.lastIndexOf('/')); byFolder.set(d, [...(byFolder.get(d) ?? []), s]); }
  const items: MenuItem[] = [
    { label: 'From the computer…', on: () => fromComputer(at, track) },
    ...(docs.length ? [{ head: 'Stem audios' }, ...docs.map((d) => ({ label: d.name, hint: `${d.session.tracks.length} stems`, on: add(mixOf(d)) }))] : []),
    ...[...byFolder].flatMap(([dir, files]) => section(`${dir}/`, files, false)),
    ...section('Project folder', f.audio),
    ...section('Stems', f.stems),
  ];
  openMenu(x, y, items.length > 1 ? items : [...items, { head: 'No sound files in the project yet' }]);
}

function fromComputer(at: number, track?: string) {
  const el = document.createElement('input');
  el.type = 'file';
  el.accept = '.wav,.mp3,.flac,.m4a,.aac,.ogg,audio/*';
  el.multiple = true;
  el.onchange = () => { if (el.files?.length) importFiles([...el.files], { sound: { at, track } }); };
  el.click();
}
