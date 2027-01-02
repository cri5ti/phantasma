// The + button at the start of the top bar: what can be imported, a place to drop or pick files, and the queue of what was
// taken in with its progress and result (importer.ts does the work). Files dropped anywhere in the editor land here too;
// audio and zips ask what they are first.
import { useSetting } from './settingsStore';
import * as L from 'lucide-react';
import React, { useEffect, useRef } from 'react';
import {
  AUDIO_EXT, PICKER_ACCEPT, VIDEO_EXT, choose, chooseAll, chooseOne, chooseSounds, clearFinished, importDrop, importFiles, importsActive, importsAsking, removeItem, retry,
  setImportOpen, useImports, type ImportItem,
} from './importer';
import { openSongDaw } from './daw/stemMix';
import { store, useStore } from './store';

const bytes = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(1)} GB`);
const ext = (n: string) => (n.split('.').pop() ?? '').toLowerCase();

/** what the panel explains: each kind, the formats, and what happens to it */
const SUPPORTED: { icon: React.ReactNode; title: string; formats: string; text: string }[] = [
  { icon: <L.Image />, title: 'Pictures', formats: 'png jpg webp gif · bmp tiff avif svg', text: 'Footage in the Media (the others are converted to PNG). Dropped on the timeline, they also become clips there.' },
  { icon: <L.Film />, title: 'Videos', formats: VIDEO_EXT.join(' '), text: 'Footage in the Media, with a proxy and thumbnails built for smooth editing.' },
  { icon: <L.Music />, title: 'Song or stem', formats: AUDIO_EXT.join(' '), text: 'You are asked: the main song is analysed (loudness, bands, beats, sections) and sets the project’s length and tempo. A stem becomes a track in the DAW; a sound becomes an audio clip on the timeline (dropped on the timeline, every sound file does). Or just import: one file or many, each a sound in the Media.' },
  { icon: <L.FileArchive />, title: 'Zip of stems', formats: 'zip', text: 'Unpacked: audio into stems/ as DAW tracks, pictures and videos into the Media. You are asked whether their mix is the main song, or the stems become one audio clip on the timeline that opens in the DAW.' },
  { icon: <L.FolderOpen />, title: 'Folder of stems', formats: AUDIO_EXT.join(' '), text: 'A dropped folder with several sound files becomes one stem audio, in a sub-folder of the Media folder you have open: one item there, one clip on the timeline (placed when dropped on it), stems edited in the DAW.' },
];

const icon = (i: ImportItem) => {
  const e = ext(i.name);
  return i.kind === 'audio' ? <L.Music /> : i.kind === 'zip' ? <L.FileArchive /> : i.kind === 'folder' ? <L.FolderOpen /> : i.kind === 'footage' ? (VIDEO_EXT.includes(e) ? <L.Film /> : <L.Image />) : <L.FileQuestion />;
};

const Row: React.FC<{ it: ImportItem }> = ({ it }) => {
  const song = useStore((s) => s.project.audio);
  const mv = useSetting('audio.mainSong');
  const goto = it.goto && it.phase === 'done' ? it.goto : null;
  const busy = it.phase !== 'ask' && it.phase !== 'done' && it.phase !== 'error';
  return (
    <div className={`imp-row ${it.phase}`}>
      <span className="imp-ico">{busy ? <L.Loader2 className="spin" /> : it.phase === 'done' ? <L.Check /> : it.phase === 'error' ? <L.TriangleAlert /> : icon(it)}</span>
      <div className="imp-main">
        <div className="imp-head">
          <span className="imp-name" title={it.name}>{it.name}</span>
          <span className="imp-size dim">{bytes(it.size)}</span>
          {!busy ? <button className="imp-x" onClick={() => removeItem(it.id)} title="remove from the list" aria-label="remove"><L.X /></button> : null}
        </div>
        {it.phase === 'ask' && it.kind === 'audio' ? (
          <div className="imp-ask">
            <span>{mv ? 'Is this the main song?' : 'What is it?'}</span>
            <div className="imp-btns">
              {mv ? <button className={!song ? 'accent' : ''} onClick={() => choose(it.id, 'song')} title={song ? `becomes the project’s song (now ${song}); that file stays in the folder` : 'the song of this project: analysed for beats, sections and loudness'}><L.Disc3 /> Main song{song ? ' (replace)' : ''}</button> : null}
              <button className={song || !mv ? 'accent' : ''} onClick={() => choose(it.id, 'stem')} title="one instrument or part: a track in the DAW, saved in stems/"><L.AudioLines /> A stem</button>
              <button onClick={() => choose(it.id, 'sound')} title="a sound effect, voice, ambience…: an audio clip on the timeline at the playhead, its file in the Media"><L.Volume2 /> A sound</button>
              <button onClick={() => choose(it.id, 'media')} title="only into the Media (the folder you had open, else media/audio/): nothing goes on the timeline or in the DAW"><L.FolderInput /> Just import</button>
            </div>
          </div>
        ) : null}
        {it.phase === 'ask' && it.kind === 'zip' ? (
          <div className="imp-ask">
            <span>{mv ? 'Their mix is the main song?' : 'Import the stems as'}</span>
            <div className="imp-btns">
              {mv ? <button className={!song && !it.placed ? 'accent' : ''} onClick={() => choose(it.id, 'stems+song')} title={`the stems go into the DAW and their mix is bounced and analysed as the video’s song${song ? ` (instead of ${song})` : ''}`}><L.Disc3 /> Yes, mix → song</button> : null}
              <button className={song && !it.placed ? 'accent' : ''} onClick={() => choose(it.id, 'stems')} title="the stems only go into the DAW"><L.AudioLines /> {mv ? 'No, just stems' : 'DAW stems'}</button>
              <button className={it.placed ? 'accent' : ''} onClick={() => choose(it.id, 'one')} title={`the stems stay together as one sound: a folder in the Media and one audio clip on the timeline${it.placed ? ' where you dropped it' : ' at the playhead'}. Double-click the clip to edit the stems in the DAW`}><L.Layers /> One audio clip</button>
            </div>
          </div>
        ) : null}
        {busy ? (
          <>
            <div className={`mp-scan-bar ${it.pct === null ? 'unknown' : ''}`}><span style={{ width: it.pct === null ? undefined : `${it.pct}%` }} /></div>
            <div className="imp-st dim">{it.phase === 'waiting' ? 'waiting for the upload before it…' : it.phase === 'uploading' ? `uploading${it.pct === null ? '' : ` ${it.pct}%`}` : it.detail || it.phase}{it.phase !== 'uploading' && it.pct !== null ? ` · ${it.pct}%` : ''}</div>
          </>
        ) : null}
        {it.phase === 'done' ? (
          <div className="imp-st">
            <span className="ok">{it.result}</span>
            {goto ? <button className="link" onClick={() => { if (goto === 'daw') openSongDaw(); else store.set({ mode: goto }); setImportOpen(false); }}>open {goto === 'daw' ? 'DAW' : goto === 'media' ? 'Media' : 'Edit'} →</button> : null}
          </div>
        ) : null}
        {it.phase === 'error' ? (
          <div className="imp-st">
            <span className="warn" title={it.error}>{it.error}</span>
            {it.kind !== 'unsupported' ? <button className="link" onClick={() => retry(it.id)}><L.RotateCcw /> try again</button> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
};

const Panel: React.FC<{ opener: Element | null; pick: () => void }> = ({ opener, pick }) => {
  const ref = useRef<HTMLDivElement>(null);
  const { items } = useImports();
  const [dragOver, setDragOver] = React.useState(false);
  // closes on Esc or a press outside — not when the window loses focus (the file picker and a drag from the desktop do that)
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !opener?.contains(e.target as Node)) setImportOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setImportOpen(false); } };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true); };
  }, []);
  const asking = items.filter((i) => i.phase === 'ask' && i.kind === 'audio').length;
  const ended = items.some((i) => i.phase === 'done' || (i.phase === 'error' && i.kind === 'unsupported'));
  return (
    <div className="imp-panel" ref={ref} onMouseDown={(e) => e.stopPropagation()}>
      <div
        className={`imp-drop ${dragOver ? 'over' : ''}`}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; setDragOver(true); } }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setDragOver(false); importDrop(e.dataTransfer); }}>
        <L.Upload />
        <div>
          <b>Drop files or folders anywhere in the editor</b>
          <div className="dim">or <button className="link" onClick={pick}>choose files…</button> — the type is detected</div>
        </div>
      </div>
      {items.length ? (
        <div className="imp-list">
          {asking > 1 ? (
            <div className="imp-all">
              <span>{asking} audio files:</span>
              <button onClick={() => chooseSounds()} title="just import them: each a sound of its own in the Media (the folder you had open, else media/audio/), nothing on the timeline or in the DAW"><L.FolderInput /> individual sounds</button>
              <button onClick={() => chooseAll('stem')} title="every one a track in the DAW"><L.AudioLines /> all stems</button>
              <button onClick={() => chooseOne()} title="they stay together as one sound: a folder in the Media and one audio clip on the timeline at the playhead. Double-click the clip to edit them in the DAW"><L.Layers /> one audio clip</button>
            </div>
          ) : null}
          {items.map((it) => <Row key={it.id} it={it} />)}
        </div>
      ) : null}
      <div className="imp-cat">What can be imported</div>
      <div className="imp-kinds">
        {SUPPORTED.map((k) => (
          <div key={k.title} className="imp-kind">
            <span className="imp-ico">{k.icon}</span>
            <div>
              <div><b>{k.title}</b> <span className="dim imp-fmt">{k.formats}</span></div>
              <div className="dim">{k.text}</div>
            </div>
          </div>
        ))}
      </div>
      {ended ? <div className="imp-foot"><button className="link" onClick={clearFinished}>clear finished</button></div> : null}
    </div>
  );
};

/** "Drop to import": while a file drag is over a place that takes nothing else */
const Hint: React.FC = () => (
  <div className="imp-hint" role="status">
    <div><L.Upload /><b>Drop to import</b><span className="dim">pictures · videos · songs · stems · zip</span></div>
  </div>
);

export const ImportButton: React.FC = () => {
  const s = useImports();
  const btn = useRef<HTMLButtonElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const n = importsActive(s), ask = importsAsking(s);
  const failed = s.items.some((i) => i.phase === 'error' && i.kind !== 'unsupported');
  return (
    <span className="imp-wrap">
      <button ref={btn} className={`stage-tab imp-btn ${s.open ? 'on' : ''} ${n ? 'busy' : ''} ${failed ? 'err' : ''}`} onClick={() => setImportOpen(!s.open)}
        title="import: pictures, videos, a song, stems, a zip of stems — or just drop them anywhere" aria-label="import">
        {n ? <L.Loader2 className="spin" /> : <L.Plus />}
        {n || ask ? <span className={`jobs-badge ${ask && !n ? 'ask' : ''}`}>{n || ask}</span> : null}
      </button>
      {/* always mounted: the file picker takes the window's focus, and what it returns must still find this */}
      <input ref={pick} type="file" multiple hidden accept={PICKER_ACCEPT} onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; importFiles(fs); }} />
      {s.open ? <Panel opener={btn.current} pick={() => pick.current?.click()} /> : null}
      {s.over ? <Hint /> : null}
    </span>
  );
};
