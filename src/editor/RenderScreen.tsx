// Render stage: presets (preview / draft / final), range, encoding, live progress with ETA, outputs. The export runs in
// this page with the renderer the preview uses (render/export.ts): what the editor shows is what the file gets.
import { ensureStemMixes } from './daw/stemMix';
import { toast } from './toast';
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { exportTimeline } from './timelineExport';
import { usePersist } from './usePersist';
import { fmtLen, fmtSecs, fmtTime, store, useStore, type Mode } from './store';
import { AUDIO_FORMATS, exportAudio, exportVideo, presetOf, PRESETS as EXPORT_PRESETS, type ExportPreset, type ExportProgress } from '../render/export';
import { setSetting, useSetting } from './settingsStore';
import { mixState } from './daw/mixdown';
import { feedsVideo } from '../core/daw';
import { getPlayer } from './previewCache';
import { chime } from './chime';
import { compTree, containerOf, type CompNode } from '../core/timeline';
import { precompName, PRECOMP_SUBDIR } from '../core/precomp';
import { scanFootage } from './mediaActions';
import { outputOf } from '../core/output';

// ---- shared job state (topbar status + this screen) --------------------------------------------------
interface Job extends Partial<ExportProgress> {
  running: boolean;
  progress?: number;
  opts?: Record<string, any>;
}
let job: Job = { running: false };
let abort: AbortController | null = null;
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());

export function useRenderJob(): Job {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    subs.add(f);
    return () => { subs.delete(f); };
  }, []);
  return job;
}

export const fmtDur = (s: number) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
};

/** seconds remaining while rendering (null until there is a rate to extrapolate from) */
export function etaSeconds(j: Job): number | null {
  if (!j.running || j.phase !== 'rendering' || !j.startedAt || (Date.now() - j.startedAt) < 2000) return null;
  return j.eta ?? null;
}

/** the stem audios' mixes as their sessions are now; false (and why) when one can't be made: no render with an old mix */
async function mixesReady(): Promise<boolean> {
  try { await ensureStemMixes(); return !job.running; } catch (e: any) { toast(`⚠ not rendered: a stem audio could not be mixed: ${e?.message ?? e}`); return false; }
}

// ---- starting a render ---------------------------------------------------------------------------------
export async function startRender(opts: { preset?: ExportPreset; from?: number; to?: number; mbps?: number; codec?: 'avc' | 'hevc'; still?: number; comp?: string | null; name?: string; dest?: 'out' | 'precomps' }) {
  if (job.running) return;
  if (!(await mixesReady())) return;
  await store.save();
  // the preview stops playing (the export wants the machine)
  getPlayer().pause();
  const s = store.state;
  abort = new AbortController();
  job = { running: true, phase: 'loading', opts, startedAt: Date.now() };
  changed();
  const end = await exportVideo({
    project: s.project, media: s.media, ...opts, signal: abort.signal,
    mixVersion: feedsVideo(s.project) ? mixState().hash : undefined,
  }, (p) => {
    job = { ...p, running: p.phase === 'loading' || p.phase === 'rendering' || p.phase === 'finishing', progress: p.total ? p.done / p.total : 0, opts };
    changed();
  });
  job = { ...end, running: false, progress: end.total ? end.done / end.total : 0, opts };
  abort = null;
  changed();
  if (end.phase === 'done') {
    chime(Date.now() - (end.startedAt ?? Date.now()));
    // a prerender is footage: pick it up in Media (a rewritten file gets a fresh thumbnail and proxy)
    if (opts.dest === 'precomps') void scanFootage().catch(() => {});
  }
}
/** the sound alone as a WAV (for a music service), into out/ */
export async function startAudioRender(opts: { from?: number; to?: number; format?: string; limit?: boolean; comp?: string | null }) {
  if (job.running) return;
  if (!(await mixesReady())) return;
  await store.save();
  getPlayer().pause();
  const s = store.state;
  const f = AUDIO_FORMATS.find((x) => x.id === opts.format) ?? AUDIO_FORMATS[0];
  abort = new AbortController();
  const jo = { ...opts, audio: true };
  job = { running: true, phase: 'loading', opts: jo, startedAt: Date.now() };
  changed();
  const end = await exportAudio({
    project: s.project, media: s.media, comp: opts.comp, from: opts.from, to: opts.to, bits: f.bits, rate: f.rate, limit: opts.limit,
    signal: abort.signal, mixVersion: feedsVideo(s.project) ? mixState().hash : undefined,
  }, (p) => {
    job = { ...p, running: p.phase === 'loading' || p.phase === 'rendering' || p.phase === 'finishing', progress: p.total ? p.done / p.total : 0, opts: jo };
    changed();
  });
  job = { ...end, running: false, progress: end.total ? end.done / end.total : 0, opts: jo };
  abort = null;
  changed();
  if (end.phase === 'done') chime(Date.now() - (end.startedAt ?? Date.now()));
}
export const cancelRender = () => abort?.abort();

// leaving the page mid-export loses it: say so
window.addEventListener('beforeunload', (e) => { if (job.running) { e.preventDefault(); e.returnValue = ''; } });

let returnMode: Mode = 'edit';
/** a composition the screen opens on as a prerender (taken by the screen when it shows) */
let wantPre: string | null = null;
/** open the Render stage; `prerender`: a composition to prerender (the screen opens in that mode, on that composition) */
export function openRender(o: { prerender?: string } = {}) {
  const m = store.state.mode;
  if (m !== 'render') returnMode = m;
  wantPre = o.prerender ?? null;
  store.set({ mode: 'render' });
}

/** the prerendered file of a composition (its modification time = when it was done), and its prerender while that runs */
export function usePrerender(compId: string) {
  const j = useRenderJob();
  const name = useStore((s) => precompName(s.project, compId));
  const [list, setList] = useState<{ dir: string; files: { name: string; rel: string; size: number; mtime: number }[] }>({ dir: `media/${PRECOMP_SUBDIR}`, files: [] });
  useEffect(() => { fetch('api/precomps').then((r) => r.json()).then(setList).catch(() => {}); }, [j.running, j.out]);
  const mine = j.running && j.opts?.dest === 'precomps' && j.opts?.comp === compId;
  return { file: list.files.find((f) => f.name === name), name, dir: list.dir, rendering: mine ? j : null };
}
export const closeRender = () => store.set({ mode: returnMode });

// ---- topbar status ----------------------------------------------------------------------------------------
export const RenderStatus: React.FC = () => {
  const j = useRenderJob();
  const eta = etaSeconds(j);
  if (!j.running) return null;
  const label = j.phase === 'rendering' ? `${Math.round((j.progress ?? 0) * 100)}%${eta !== null ? ` · ETA ${fmtDur(eta)}` : ''}` : `${j.phase ?? 'starting'}…`;
  return (
    <button className="renderstat" onClick={() => openRender()} title="rendering - click for details">
      <span className="prog"><span style={{ width: `${(j.progress ?? 0) * 100}%` }} /></span> {label}
    </button>
  );
};

// ---- screen ------------------------------------------------------------------------------------------------
type RangeMode = 'all' | 'ab' | 'custom' | 'playhead';

const PRESETS: { id: ExportPreset; name: string; desc: string }[] = (['preview', 'draft', 'final'] as ExportPreset[]).map((id) => ({ id, name: EXPORT_PRESETS[id].name, desc: EXPORT_PRESETS[id].desc }));

function parseTime(v: string): number | null {
  const s = v.trim();
  if (!s) return null;
  const p = s.split(':').map(Number);
  if (p.some((x) => Number.isNaN(x))) return null;
  return p.reduce((acc, x) => acc * 60 + x, 0);
}

/** the timelines as <option>s, sub-compositions indented under the timeline they play in */
const treeOptions = (ns: CompNode[], path = '', seen = new Set<string>()): React.ReactNode[] => ns.flatMap((n) => {
  const key = n.id ?? 'main', at = `${path}/${key}`, depth = path.split('/').length - 1;
  // a comp placed in several timelines shows under each; only its first entry is pickable (one value per option)
  const dup = seen.has(key);
  seen.add(key);
  return [
    <option key={at} value={key} disabled={dup}>{'\u00a0\u00a0\u00a0'.repeat(depth)}{depth ? '└ ' : ''}{n.name} · {fmtLen(n.duration)}</option>,
    ...treeOptions(n.children, at, seen),
  ];
});

const Stat: React.FC<{ k: string; v: React.ReactNode }> = ({ k, v }) => <div className="rstat"><span className="dim">{k}</span><b>{v}</b></div>;

export const RenderScreen: React.FC = () => {
  const j = useRenderJob();
  const [, tick] = useState(0);
  const project = useStore((s) => s.project);
  const inP = useStore((s) => s.inPoint);
  const outP = useStore((s) => s.outPoint);
  const [kind, setKind] = usePersist<'video' | 'audio'>('mv.render.kind', 'video');
  const [aFormat, setAFormat] = usePersist<string>('mv.render.audioFormat', 'streaming');
  const [aLimit, setALimit] = usePersist<boolean>('mv.render.audioLimit', true);
  // the preset, codec and bitrate are settings (Settings → Playback & render → Render): chosen here, kept there
  const preset0 = useSetting('render.preset');
  const setPreset0 = (v: ExportPreset) => setSetting('render.preset', v);
  const [prePreset, setPrePreset] = usePersist<ExportPreset>('mv.prerender.preset', 'final');
  // prerender: the composition this screen was opened on to be rendered into media/precomps/ (whole, at its own length)
  const [pre, setPre] = useState<string | null>(() => { const w = wantPre; wantPre = null; return w; });
  const preComp = pre ? project.comps?.find((c) => c.id === pre) ?? null : null;
  const audioOnly = kind === 'audio' && !preComp;
  const preset = preComp ? prePreset : preset0;
  const setPreset = preComp ? setPrePreset : setPreset0;
  const [rangeMode0, setRangeMode] = usePersist<RangeMode>('mv.render.range', 'all');
  const codec = useSetting('render.codec');
  const setCodec = (v: 'avc' | 'hevc') => setSetting('render.codec', v);
  // the bitrate box: typed text ('' = automatic, 0 in the setting)
  const mbpsSet = useSetting('render.mbps');
  const [mbps, setMbpsText] = useState(() => (mbpsSet > 0 ? String(mbpsSet) : ''));
  useEffect(() => { if ((Number(mbps) || 0) !== mbpsSet) setMbpsText(mbpsSet > 0 ? String(mbpsSet) : ''); }, [mbpsSet]);
  const setMbps = (t: string) => { setMbpsText(t); setSetting('render.mbps', Number(t) > 0 ? Number(t) : 0); };
  const aacKbps = useSetting('render.aacKbps');
  const [from, setFrom] = useState('0:00');
  const [to, setTo] = useState(fmtSecs(project.duration)); // typed and parsed back: m:ss whatever the time format
  const [pLen, setPLen] = usePersist<number>('mv.render.plen', 10);
  // which timeline: the main one, or a composition on its own (the one open in Edit when there's no pick yet)
  const openComp = useStore((s) => s.comp);
  const [pick, setPick] = useState<string>(() => pre ?? openComp ?? 'main');
  const rangeMode: RangeMode = preComp ? 'all' : rangeMode0;
  const comp = preComp ? preComp.id : pick !== 'main' && project.comps?.some((c) => c.id === pick) ? pick : null;
  const target = containerOf(project, comp);
  const tree = compTree(project);
  // A/B points and the playhead are on the timeline open in Edit
  const sameAsOpen = comp === openComp;
  const openName = openComp ? project.comps?.find((c) => c.id === openComp)?.name ?? '?' : 'Main';
  const [files, setFiles] = useState<{ dir: string; files: { name: string; path: string; size: number; mtime: number }[] }>({ dir: '', files: [] });

  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(id); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && (e.target as HTMLElement).tagName !== 'INPUT' && (e.target as HTMLElement).tagName !== 'SELECT') closeRender(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const running = j.running;
  useEffect(() => { fetch('api/render/files').then((r) => r.json()).then(setFiles).catch(() => {}); }, [running, j.out]);

  // the range this render will cover
  const dur = target.duration;
  useEffect(() => { setTo(fmtSecs(dur)); }, [comp]);
  let range: { from?: number; to?: number } = {};
  let rangeNote = '';
  if ((rangeMode === 'ab' || rangeMode === 'playhead') && !sameAsOpen) {
    rangeNote = `${rangeMode === 'ab' ? 'A/B points' : 'The playhead'} belong to the timeline open in Edit (${openName}) — open this one there, or pick Whole / Custom.`;
  } else if (rangeMode === 'ab') {
    if (inP === null && outP === null) rangeNote = 'No A/B points set - set them in the timeline (I / O keys).';
    else range = { from: inP ?? 0, to: outP ?? dur };
  } else if (rangeMode === 'custom') {
    const a = parseTime(from), b = parseTime(to);
    if (a === null || b === null || b <= a) rangeNote = 'Enter a valid from/to (seconds or m:ss).';
    else range = { from: a, to: Math.min(dur, b) };
  } else if (rangeMode === 'playhead') {
    range = { from: store.time, to: Math.min(dur, store.time + pLen) };
  }
  const a0 = range.from ?? 0, b0 = range.to ?? dur;
  const out = outputOf(project, comp);
  const frames = Math.max(0, Math.round((b0 - a0) * out.fps));
  const invalid = !!rangeNote;
  useSetting('render.presetTable'); // (re-render when the table changes)
  const pr = presetOf(preset);
  const outW = Math.round(out.width * pr.scale / 2) * 2, outH = Math.round(out.height * pr.scale / 2) * 2;
  const autoMbps = (outW * outH * out.fps * pr.bpp) / 1e6;

  const goAudio = () => startAudioRender({ format: aFormat, limit: aLimit, comp, ...range });
  const go = () => startRender({ preset, codec, mbps: Number(mbps) > 0 ? Number(mbps) : undefined, comp, ...range, ...(preComp ? { dest: 'precomps' as const, name: precompName(project, preComp.id) } : {}) });
  const pc = usePrerender(preComp?.id ?? '');

  const eta = etaSeconds(j);
  const elapsed = j.startedAt ? ((j.running ? Date.now() : j.finishedAt ?? Date.now()) - j.startedAt) / 1000 : 0;
  const audioJob = !!j.opts?.audio;
  const phaseLabel: Record<string, string> = { loading: audioJob ? 'Loading the song and sounds…' : 'Loading footage, fonts and shaders…', rendering: audioJob ? 'Mixing the sound…' : 'Rendering frames', finishing: audioJob ? 'Writing the file…' : 'Finishing the file…', done: 'Finished', failed: 'Failed', cancelled: 'Cancelled' };

  return (
    <div className="renderscreen">
      <div className="find-head">
        <button onClick={closeRender} title="back (Esc)"><L.ArrowLeft /> Back</button>
        <b>Render</b>
        <span className="dim">{project.name}{comp ? ` · ${target.name}` : ''} · {out.width}×{out.height} @ {out.fps} fps · {fmtLen(dur)}</span>
      </div>

      <div className="render-body">
        <div className="render-col">
          {preComp ? (
            <div className="prerender-banner">
              <b><L.Layers /> Prerender · {preComp.name}</b>
              <span>The whole composition, rendered to <code>{pc.dir}/{pc.name}</code> and added to the footage; the next prerender replaces that file.</span>
              <button disabled={running} onClick={() => { setPre(null); setPick(preComp.id); }}>Render normally instead</button>
            </div>
          ) : null}
          {!preComp ? (
            <>
              <div className="isec-h static">Output</div>
              <div className="seg">
                <button className={!audioOnly ? 'on' : ''} disabled={running} onClick={() => setKind('video')}><L.Film /> Video</button>
                <button className={audioOnly ? 'on' : ''} disabled={running} onClick={() => setKind('audio')} title="just the sound, as a WAV file: for Spotify and other music services"><L.AudioLines /> Audio only</button>
              </div>
            </>
          ) : null}
          <div className="isec-h static">Timeline</div>
          <div className="row">
            <select value={comp ?? 'main'} disabled={running || !!preComp} onChange={(e) => setPick(e.target.value)} title="what to render: the main timeline, or any composition on its own (its own length; the song plays from where it lines up — its Audition point)">
              {treeOptions(tree)}
            </select>
          </div>

          {audioOnly ? null : (
            <>
              <div className="isec-h static">Quality</div>
              <div className="presets">
                {PRESETS.map((p) => (
                  <button key={p.id} className={`preset ${preset === p.id ? 'on' : ''}`} disabled={running} onClick={() => setPreset(p.id)}>
                    <b>{p.name}</b><span>{p.desc}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="isec-h static">Range</div>
          <div className="seg">
            {([['all', comp ? 'Whole' : 'Whole song'], ['ab', 'A → B'], ['custom', 'Custom'], ['playhead', 'From playhead']] as [RangeMode, string][]).map(([id, name]) => (
              <button key={id} className={rangeMode === id ? 'on' : ''} disabled={running || !!preComp} onClick={() => setRangeMode(id)}>{name}</button>
            ))}
          </div>
          {rangeMode === 'custom' ? (
            <div className="row">
              <label>from</label><input style={{ width: 70 }} value={from} disabled={running} onChange={(e) => setFrom(e.target.value)} />
              <label>to</label><input style={{ width: 70 }} value={to} disabled={running} onChange={(e) => setTo(e.target.value)} />
            </div>
          ) : null}
          {rangeMode === 'playhead' ? (
            <div className="row">
              <span className="dim">{fmtTime(store.time)} for</span>
              <input type="number" min={1} style={{ width: 60 }} value={pLen} disabled={running} onChange={(e) => setPLen(Math.max(1, Number(e.target.value) || 10))} /> <span className="dim">seconds</span>
            </div>
          ) : null}
          <div className="hint">{rangeNote || `${fmtTime(a0)} → ${fmtTime(b0)} · ${(b0 - a0).toFixed(1)} s · ${frames} frames`}</div>

          {audioOnly ? (
            <>
              <div className="isec-h static">Audio format</div>
              <div className="presets">
                {AUDIO_FORMATS.map((f) => (
                  <button key={f.id} className={`preset ${aFormat === f.id ? 'on' : ''}`} disabled={running} onClick={() => setAFormat(f.id)}>
                    <b>WAV {f.name}</b><span>{f.desc}</span>
                  </button>
                ))}
              </div>
              <div className="row">
                <label><input type="checkbox" checked={aLimit} disabled={running} onChange={(e) => setALimit(e.target.checked)} /> Keep peaks under −1 dBFS</label>
              </div>
              <div className="hint">Stereo, uncompressed. The song (or the DAW mix) with the clips' own sound and the audio tracks, mixed offline at the file's own sample rate — what the video carries as sound. Services convert it themselves; upload the WAV, not an MP3. With the box ticked the whole mix is only ever lowered, and only when it is louder than −1 dBFS, so the service's conversion doesn't clip. Written into <code>out/</code>.</div>
            </>
          ) : null}
          {audioOnly ? null : (
            <>
            <div className="isec-h static">Encoding</div>
            <div className="row">
              <label className="wide">Codec</label>
              <select value={codec} disabled={running} onChange={(e) => setCodec(e.target.value as 'avc' | 'hevc')}>
                <option value="avc">H.264</option>
                <option value="hevc">HEVC (H.265)</option>
              </select>
              <span className="dim">{outW}×{outH} · AAC {aacKbps} kbit/s</span>
            </div>
            <div className="row">
              <label className="wide">Bitrate</label>
              <input style={{ width: 60 }} value={mbps} disabled={running} placeholder={autoMbps.toFixed(0)} onChange={(e) => setMbps(e.target.value.replace(/[^\d.]/g, ''))} title="video bitrate in Mbit/s: higher = bigger and better. Blank = the preset's value for this size" />
              <span className="dim">Mbit/s · blank = {autoMbps.toFixed(1)}</span>
            </div>
            <div className="hint">Encoded on the GPU (WebCodecs) as the frames are drawn, the song muxed in, written into <code>{preComp ? `${pc.dir}/` : 'out/'}</code> as it goes. Keep this tab open until it finishes.</div>
            </>
          )}

          <div className="render-go">
            {running
              ? <button className="accent" onClick={cancelRender}><L.X /> Cancel render</button>
              : audioOnly
                ? <button className="accent" disabled={invalid || !(b0 > a0)} onClick={goAudio}><L.AudioLines /> Render audio{rangeMode === 'all' ? '' : ' (range)'}</button>
                : <button className="accent" disabled={invalid || !frames} onClick={go}>{preComp ? <L.Layers /> : <L.Play />} {preComp ? 'Prerender' : 'Render'} {preset}{rangeMode === 'all' ? '' : ' (range)'}</button>}
            <button hidden={!!preComp || audioOnly} disabled={running || !sameAsOpen} onClick={() => startRender({ preset: 'final', still: store.time, comp })} title={sameAsOpen ? 'PNG of the frame under the playhead, full quality' : `the playhead is on ${openName}: open this timeline in Edit for a still of it`}>Still at playhead</button>
          </div>

          <div className="isec-h static">Editing app</div>
          <div className="render-go">
            <button onClick={() => exportTimeline(comp)} title="the timeline picked above as FCPXML in timelines/ — video tracks, timing, retimes, transforms, opacity, cross fades, compositions as compound clips, the song"><L.Upload /> Export timeline for DaVinci Resolve</button>
          </div>
          <div className="hint">Writes the timeline picked above into <code>timelines/</code> as FCPXML; in Resolve: File ▸ Import ▸ Timeline.</div>
        </div>

        <div className="render-col">
          <div className="isec-h static">Progress</div>
          <div className={`rjob ${j.phase ?? 'idle'}`}>
            <div className="rphase">{j.phase ? phaseLabel[j.phase] ?? j.phase : 'Idle - nothing rendered yet this session'}</div>
            {j.running || j.phase === 'done' ? (
              <div className="rbar"><span style={{ width: `${(j.phase === 'done' ? 1 : j.progress ?? 0) * 100}%` }} /></div>
            ) : null}
            {j.running || j.phase === 'done' || j.phase === 'failed' || j.phase === 'cancelled' ? (
              <div className="rstats">
                {j.total && !audioJob ? <Stat k="frames" v={`${j.done ?? 0} / ${j.total}`} /> : null}
                {j.running && j.phase === 'rendering' && !audioJob ? <Stat k="ETA" v={eta !== null ? `${fmtDur(eta)} (≈ ${new Date(Date.now() + eta * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})` : 'estimating…'} /> : null}
                <Stat k="elapsed" v={fmtDur(elapsed)} />
                {j.fps && !audioJob ? <Stat k="speed" v={`${j.fps.toFixed(1)} fps (${(j.fps / outputOf(project, j.opts?.comp).fps).toFixed(2)}× real time)`} /> : null}
              </div>
            ) : null}
            {j.summary ? <div className="hint">{j.summary}</div> : null}
            {j.error ? <div className="err">{j.error}</div> : null}
            {j.out && !j.running ? <div className="hint"><L.CornerDownRight /> <code>{j.out}</code></div> : null}
          </div>

          {preComp ? (
            <>
              <div className="isec-h static">Prerender <span className="dim">{pc.dir}</span></div>
              <div className="rfiles">
                {pc.file ? (
                  <div className="rfile">
                    <a href={pc.file.rel.split('/').map(encodeURIComponent).join('/')} target="_blank" rel="noreferrer" title="open in a new tab">{pc.file.name}</a>
                    <span className="dim">{(pc.file.size / 1048576).toFixed(1)} MB · {new Date(pc.file.mtime).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                  </div>
                ) : <div className="hint">Not prerendered yet.</div>}
              </div>
            </>
          ) : null}
          <div className="isec-h static">Outputs <span className="dim">{files.dir}</span></div>
          <div className="rfiles">
            {files.files.map((f) => (
              <div className="rfile" key={f.name}>
                <a href={`out/${encodeURIComponent(f.name)}`} target="_blank" rel="noreferrer" title="open in a new tab">{f.name}</a>
                <span className="dim">{(f.size / 1048576).toFixed(1)} MB · {new Date(f.mtime).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                <button onClick={() => navigator.clipboard?.writeText(f.path)} title="copy full path"><L.Copy /></button>
              </div>
            ))}
            {!files.files.length ? <div className="hint">No renders in out/ yet.</div> : null}
          </div>
        </div>
      </div>
    </div>
  );
};
