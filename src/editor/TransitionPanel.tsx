// Inspector for a cut between two clips: add a transition (cross fade / morph), its length — as a total and as the
// share of each clip it takes — alignment around the cut, the type's settings, and applying it to every cut on the track.
import * as L from 'lucide-react';
import React, { useState, useSyncExternalStore } from 'react';
import { FaceAnalyze } from './FaceAnalyze';
import { FaceEditor } from './FaceEditor';
import { MeshEditor } from './MeshEditor';
import { assetsVersion, onAssets } from '../gen/assets';
import { containerOf } from '../core/timeline';
import { nextClip, prevClip, transParams, TRANSITION_TYPES, TRANSITIONS, transWindows } from '../core/transitions';
import type { Layer, Prim, Transition } from '../core/types';
import { facePair } from '../gen/facemorph';
import type { MediaItem } from '../core/types';
import { ParamField } from './ParamField';
import { fmtTime, store, useStore } from './store';
import { editCur } from './tracks';
import { addTransition, editTransition, lastTransition, removeTransition, rollCut, setTransType, transRoom } from './transitionActions';

const r3 = (x: number) => +x.toFixed(3);

/** a number box that only commits finite values */
const Num: React.FC<{ v: number; step?: number; min?: number; max?: number; onSet: (v: number) => void; suffix?: string; title?: string; merge?: string }> = ({ v, step = 0.05, min = 0, max, onSet, suffix, title }) => (
  <span className="tp-num" title={title}>
    <input type="number" step={step} min={min} max={max} value={+v.toFixed(step >= 1 ? 0 : 3)}
      onChange={(e) => { const x = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(x)) onSet(x); }}
      onKeyDown={(e) => e.stopPropagation()} onWheel={(e) => (e.target as HTMLInputElement).blur()} />
    {suffix ? <i>{suffix}</i> : null}
  </span>
);

/** can these two clips morph: two pictures of one face set (null = no, undefined = still checking) */
function morphable(a: Layer, b: Layer, media: MediaItem[]): boolean | undefined {
  if (a.kind !== 'image' || b.kind !== 'image') return false;
  const ma = media.find((m) => m.id === a.media), mb = media.find((m) => m.id === b.media);
  if (!ma || !mb) return false;
  const p = facePair(ma.src, mb.src);
  return p === undefined ? undefined : !!p;
}
/** the face pair of two clips (for the point editor), when they morph */
function pairOf(a: Layer, b: Layer, media: MediaItem[]) {
  const ma = media.find((m) => m.id === a.media), mb = media.find((m) => m.id === b.media);
  return a.kind === 'image' && b.kind === 'image' && ma && mb ? facePair(ma.src, mb.src) ?? null : null;
}
const NO_MORPH = 'Morph needs two pictures of one face set (analyze/faces.py output, in a media folder); these two cross fade.';
/** the "can't morph" hint + a way to run the analysis from here */
const NoMorph: React.FC = () => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="hint warn" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{NO_MORPH}</div>
      <button onClick={() => setOpen(true)} title="cut a grid sheet of green-screen faces into a face set (runs analyze/faces.py)"><L.ScanFace /> Analyze faces…</button>
      {open ? <FaceAnalyze onClose={() => setOpen(false)} /> : null}
    </>
  );
};

export const TransitionPanel: React.FC<{ id: string }> = ({ id }) => {
  const layers = useStore((s) => containerOf(s.project, s.comp).layers);
  const media = useStore((s) => s.media);
  useSyncExternalStore(onAssets, assetsVersion); // face sets load asynchronously
  const [editing, setEditing] = useState(false);
  const to = layers.find((l) => l.id === id);
  const from = to ? prevClip(layers, to) : undefined;
  const lastType = lastTransition().type;
  if (!to) return <div className="inspector"><div className="ih"><b>Transition</b></div><div className="hint">The clip is gone.</div></div>;
  const head = (
    <div className="ih">
      <b className="name">Cut</b>
      <span className="tag">{from ? `${from.name} → ${to.name}` : to.name}</span>
    </div>
  );
  const sel = (l?: Layer) => l && <button className="linkbtn" onClick={() => store.set({ sel: { layerId: l.id } })} title="select the clip">{l.name}</button>;
  if (!from) {
    return (
      <div className="inspector">
        {head}
        <div className="isec-b">
          <div className="hint">No clip touches {sel(to)} from the left on its track, so there is nothing to transition from. Butt a clip against it (or overlap it).</div>
          {to.trans ? <button className="danger" onClick={() => removeTransition(id)}><L.Trash2 /> Remove the stored transition</button> : null}
        </div>
      </div>
    );
  }
  const tr = to.trans;
  const lenA = from.end - from.start, lenB = to.end - to.start;
  if (!tr) {
    return (
      <div className="inspector">
        {head}
        <div className="isec-b">
          <div className="hint">A plain cut at {fmtTime(to.start)} from {sel(from)} to {sel(to)}. Add a transition — it starts from the last one you used ({TRANSITIONS[lastType].name}). Double-clicking a cut on the timeline does the same.</div>
          <div className="tp-types">
            {TRANSITION_TYPES.map((t) => (
              <button key={t} className={t === lastType ? 'primary' : ''} onClick={() => addTransition(id, t)} title={TRANSITIONS[t].hint}>
                <L.Plus /> {TRANSITIONS[t].name}
              </button>
            ))}
          </div>
          {lastType === 'morph' && morphable(from, to, media) === false ? <NoMorph /> : null}
        </div>
      </div>
    );
  }
  const w = transWindows(layers).get(id);
  const room = transRoom(layers, to);
  const tp = transParams(tr);
  const def = TRANSITIONS[tr.type];
  const total = tr.a + tr.b;
  const merge = (k: string) => `trans-${id}-${k}`;
  const setA = (v: number) => editTransition(id, (t) => { t.a = Math.min(room.a, Math.max(0, v)); }, merge('a'));
  const setB = (v: number) => editTransition(id, (t) => { t.b = Math.min(room.b, Math.max(0, v)); }, merge('b'));
  const setTotal = (v: number) => editTransition(id, (t) => {
    const k = total > 1e-6 ? t.a / total : 0.5;
    v = Math.max(0, v);
    let a = v * k, b = v - a;
    // a side that runs out of room hands the rest to the other side
    if (a > room.a) { b += a - room.a; a = room.a; }
    if (b > room.b) { a = Math.min(room.a, a + b - room.b); b = room.b; }
    t.a = a; t.b = b;
  }, merge('total'));
  const align = (mode: 'center' | 'before' | 'after') => editTransition(id, (t) => {
    const T = t.a + t.b;
    if (mode === 'center') { const h = Math.min(T / 2, room.a, room.b); t.a = h; t.b = h; }
    else if (mode === 'before') { t.a = Math.min(T, room.a); t.b = 0; }
    else { t.a = 0; t.b = Math.min(T, room.b); }
  });
  const pair = tr.type === 'morph' ? pairOf(from, to, media) : null;
  const setParam = (k: string) => (v: unknown) => editTransition(id, (t) => { t.params = { ...(t.params ?? {}), [k]: v as Prim }; }, merge(k));
  const clamped = w && (Math.abs(w.a - tr.a) > 1e-3 || Math.abs(w.b - tr.b) > 1e-3);
  const pct = (x: number, len: number) => (len > 0 ? (x / len) * 100 : 0);
  // every cut of this track (a transition into each clip that has a clip right before it)
  const trackCuts = layers.filter((l) => l.track === to.track && prevClip(layers, l));
  const applyAll = () => {
    const src: Transition = JSON.parse(JSON.stringify(tr));
    editCur((d) => {
      for (const l of d.layers) {
        if (l.track !== to.track || !prevClip(layers, layers.find((x) => x.id === l.id)!)) continue;
        l.trans = JSON.parse(JSON.stringify(src));
      }
    });
  };
  const nx = nextClip(layers, to);
  return (
    <div className="inspector">
      {head}
      <div className="isec open">
        <div className="isec-b">
          <div className="tp-types">
            {TRANSITION_TYPES.map((t) => (
              <button key={t} className={t === tr.type ? 'on' : ''} onClick={() => setTransType(id, t)} title={TRANSITIONS[t].hint}>{TRANSITIONS[t].name}</button>
            ))}
          </div>
          <div className="hint">{def.hint}.</div>
          {tr.type === 'morph' && morphable(from, to, media) === false ? <NoMorph /> : null}
          {tr.type === 'morph' && pair ? (
            <button onClick={() => setEditing(true)} title="move the face landmarks of both pictures (bulk tools), paint what's hidden behind the face, preview live">
              <L.ScanFace /> {tp.mesh === 'manual' ? 'Edit morph mesh…' : 'Edit morph points…'}
            </button>
          ) : null}
          {editing && pair && tr.type === 'morph' ? (
            tp.mesh === 'manual' ? (
              <MeshEditor pair={pair} names={[from.name, to.name]} tp={tp} onClose={() => setEditing(false)}
                onParam={(k, v) => editTransition(id, (t) => { t.params = { ...(t.params ?? {}), [k]: v }; })} />
            ) : (
              <FaceEditor pair={pair} names={[from.name, to.name]} tp={tp} onClose={() => setEditing(false)}
                onParam={(k, v) => editTransition(id, (t) => { t.params = { ...(t.params ?? {}), [k]: v }; })} />
            )
          ) : null}
        </div>
      </div>
      <div className="isec open">
        <div className="isec-h"><span><L.Timer /> Duration</span></div>
        <div className="isec-b">
          <div className="tp-grid">
            <label>Total</label>
            <Num v={total} onSet={setTotal} suffix="s" title="the whole transition; the split around the cut keeps its proportion" />
            <span className="dim">{pct(tr.a, lenA).toFixed(0)}% of {from.name} · {pct(tr.b, lenB).toFixed(0)}% of {to.name}</span>

            <label title={`taken from the end of ${from.name}`}>Before cut</label>
            <Num v={tr.a} onSet={setA} suffix="s" max={room.a} title={`seconds of ${from.name} (room: ${room.a.toFixed(2)}s)`} />
            <span><Num v={pct(tr.a, lenA)} step={1} max={100} onSet={(p) => setA((p / 100) * lenA)} suffix={`% of ${from.name}`} title={`${from.name} is ${lenA.toFixed(2)}s long`} /></span>

            <label title={`taken from the start of ${to.name}`}>After cut</label>
            <Num v={tr.b} onSet={setB} suffix="s" max={room.b} title={`seconds of ${to.name} (room: ${room.b.toFixed(2)}s)`} />
            <span><Num v={pct(tr.b, lenB)} step={1} max={100} onSet={(p) => setB((p / 100) * lenB)} suffix={`% of ${to.name}`} title={`${to.name} is ${lenB.toFixed(2)}s long`} /></span>

            <label>Cut at</label>
            <Num v={to.start} step={0.01} onSet={(t) => rollCut(id, t, merge('cut'))} suffix="s" title="moves the cut: the end of the outgoing clip and the start of the incoming one together" />
            <span className="dim">{fmtTime((w?.w0 ?? to.start - tr.a))} → {fmtTime((w?.w1 ?? to.start + tr.b))}</span>
          </div>
          <div className="tp-align">
            <span className="dim">Align</span>
            <button onClick={() => align('before')} title="the whole transition before the cut (ends on the cut)"><L.AlignHorizontalJustifyEnd /> ends at cut</button>
            <button onClick={() => align('center')} title="half before, half after the cut"><L.AlignHorizontalJustifyCenter /> centred</button>
            <button onClick={() => align('after')} title="the whole transition after the cut (starts on the cut)"><L.AlignHorizontalJustifyStart /> starts at cut</button>
          </div>
          {clamped ? <div className="hint warn">The clips are too short for all of it with their other transitions: it plays as {w!.a.toFixed(2)}s + {w!.b.toFixed(2)}s.</div> : null}
          <div className="hint">On the timeline: drag the band to move the cut, drag its ends to change each side (Shift = both sides at once, Alt = no snapping).</div>
        </div>
      </div>
      {def.params.length ? (
        <div className="isec open">
          <div className="isec-h"><span><L.SlidersHorizontal /> {def.name}</span></div>
          <div className="isec-b">
            {def.params.map((d) => (
              <ParamField key={d.key} def={d} raw={tp[d.key] as Prim} onChange={(v) => setParam(d.key)(v)} mergeKey={merge(d.key)} layerStart={to.start} layerEnd={to.end} />
            ))}
          </div>
        </div>
      ) : null}
      <div className="isec open">
        <div className="isec-b tp-actions">
          <button onClick={applyAll} disabled={trackCuts.length < 2} title={`give all ${trackCuts.length} cuts on this track this transition (type, settings and duration)`}><L.CopyCheck /> Apply to all {trackCuts.length} cuts on the track</button>
          <span className="tp-nav">
            <button onClick={() => store.set({ sel: { trans: from.id } })} disabled={!prevClip(layers, from)} title="previous cut on the track"><L.ChevronLeft /></button>
            {sel(from)} → {sel(to)}
            <button onClick={() => nx && store.set({ sel: { trans: nx.id } })} disabled={!nx} title="next cut on the track"><L.ChevronRight /></button>
          </span>
          <button className="danger" onClick={() => { removeTransition(id); }}><L.Trash2 /> Remove transition <i>Del</i></button>
        </div>
      </div>
    </div>
  );
};

/** in the clip inspector: the transitions at the clip's two ends, with a jump to each */
export const TransSummary: React.FC<{ layer: Layer }> = ({ layer }) => {
  const layers = useStore((s) => containerOf(s.project, s.comp).layers);
  const prev = prevClip(layers, layer), next = nextClip(layers, layer);
  if (!prev && !next) return null;
  const row = (label: string, cutOf: Layer) => {
    const t = cutOf.trans;
    return (
      <>
        <label>{label}</label>
        <button className="linkbtn" onClick={() => store.set({ sel: { trans: cutOf.id } })} title="select the cut">
          {t ? `${TRANSITIONS[t.type].name} · ${r3(t.a + t.b)}s` : 'cut — add a transition…'}
        </button>
      </>
    );
  };
  return <div className="grid2 tp-sum">{prev ? row('Transition in', layer) : null}{next ? row('Transition out', next) : null}</div>;
};
