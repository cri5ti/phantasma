// Settings → Project → Main audio: the project's song (the analysis settings follow it: settings/ProjectPages.tsx).
import React, { useEffect, useState } from 'react';
import { isDawTempo } from '../../core/daw';
import { analyseFile, attachSong } from '../importer';
import { setSetting, useSetting } from '../settingsStore';
import { store, useStore } from '../store';
/** the project's song: one of the audio files in the project's root folder (sounds in other folders are never the song) */
export const MainAudio: React.FC = () => {
  const cur = useStore((s) => s.project.audio);
  const [files, setFiles] = useState<string[] | null>(null);
  const [state, setState] = useState<{ busy?: string; err?: string }>({});
  const has = useSetting('audio.mainSong');
  useEffect(() => { fetch('api/info').then((r) => r.json()).then((j) => setFiles(j.audio ?? [])).catch(() => setFiles([])); }, []);
  /** off: nothing is the song (the file stays in the folder, the DAW session as it is), and the DAW grid's tempo goes with it */
  const setHas = (on: boolean) => {
    setSetting('audio.mainSong', on);
    if (on) return;
    store.edit((p) => { p.audio = ''; if (p.daw) p.daw.toVideo = false; if (isDawTempo(p.tempo)) p.tempo = []; }, { label: 'No main song' });
    store.set({ audio: null });
  };
  const toggle = (
    <label className="chk" title="off for a video that is not a music video: no sound is the song, and nothing asks for one"><input type="checkbox" checked={has} onChange={(e) => setHas(e.target.checked)} /> This video has a main song</label>
  );
  if (!has) return <div>{toggle}<p className="dim">Sounds are audio clips on the timeline. The length of the video is its own.</p></div>;
  const pick = async (f: string) => {
    if (f === cur) return;
    setState({ busy: 'analysing…' });
    try {
      await analyseFile(f, (pct, detail) => setState({ busy: `${detail}${pct !== null ? ` ${pct}%` : ''}` }));
      await attachSong(f, { label: 'Change the main audio' });
      setState({});
    } catch (e: any) { setState({ err: String(e?.message ?? e) }); }
  };
  /** the same song again, with the analysis settings below: a new tempo map and sections (clips stay where they are) */
  const reanalyse = async () => {
    if (!cur) return;
    setState({ busy: 'analysing…' });
    try {
      await store.save(); // the job reads the settings from the project file
      await analyseFile(cur, (pct, detail) => setState({ busy: `${detail}${pct !== null ? ` ${pct}%` : ''}` }));
      await attachSong(cur, { label: 'Re-analyse the song' });
      setState({});
    } catch (e: any) { setState({ err: String(e?.message ?? e) }); }
  };
  return (
    <div>
      {toggle}
      <p className="dim">The song of the video: its length, beats and sections. It is picked from the audio files in the project folder itself (not from sub-folders: those are sounds for the timeline, in the Media).</p>
      {files === null ? <span className="dim">…</span> : !files.length ? <span className="dim">No audio file in the project folder yet.</span> : (
        <select value={files.includes(cur) ? cur : ''} disabled={!!state.busy} onChange={(e) => void pick(e.target.value)}>
          {files.includes(cur) ? null : <option value="" disabled>{cur ? `${cur} (not in the folder)` : 'none'}</option>}
          {files.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
      )}
      {cur && files?.includes(cur) ? (
        <p><button disabled={!!state.busy} onClick={() => void reanalyse()}>Re-analyse the song</button> <span className="dim">with the settings below: a new tempo map and sections (clips stay where they are).</span></p>
      ) : null}
      {files && files.length > 1 ? <p className="dim">{files.length} audio files here. Changing the song re-analyses it and takes its length and tempo (clips stay where they are).</p> : null}
      {state.busy ? <p>{state.busy}</p> : null}
      {state.err ? <p className="warn">{state.err}</p> : null}
    </div>
  );
};
