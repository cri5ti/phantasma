// Inspector for a cut between two clips: add a transition (cross fade, morph or a transition shader), its length — as a total and as the
// share of each clip it takes — alignment around the cut, the type's settings, and applying it to every cut on the track.
import * as L from 'lucide-react';
import React, { useRef, useState, useSyncExternalStore } from 'react';
import { MorphEditor } from './MorphEditor';
import { assetsVersion, onAssets } from '../gen/assets';
import { morphKeys } from '../gen/keyedPicture';
import { morphPair, rigIdOf } from '../gen/morph';
import { containerOf } from '../core/timeline';
import { isShaderTrans, knownTrans, nextClip, prevClip, readsPictures, transParams, TRANSITION_TYPES, TRANSITIONS, transWindows } from '../core/transitions';
import { transDef, transName } from '../comp/transDefs';
import { ShaderStatus } from './EffectsPanel';
import { anchorOf, PickMenu, Popover } from './PickMenu';
import { useShaderGroups } from './shaderFiles';
import type { Layer, MediaItem, Prim, Transition, TransitionType } from '../core/types';
import { ParamField } from './ParamField';
import { Prop, Section, stepped } from './Props';
import { NumBox } from './Slider';
import { fmtTime, store, useStore, useTempo, outOf } from './store';
import { editCur } from './tracks';
import { addTransition, editTransition, flipMorph, lastTransition, removeTransition, rollCut, setTransType, transRoom } from './transitionActions';
import { getSetting } from './settingsStore';

const r3 = (x: number) => +x.toFixed(3);

/** a draggable number with its unit */
const Num: React.FC<{ v: number; step?: number; min?: number; max?: number; onSet: (v: number) => void; suffix?: string; title?: string }> = ({ v, step = 0.05, min = 0, max, onSet, suffix, title }) => (
  <span className="tp-num" title={title}>
    <NumBox value={v} text={String(+v.toFixed(step >= 1 ? 0 : 3))} step={step} min={min} max={max} onChange={onSet} />
    {suffix ? <i>{suffix}</i> : null}
  </span>
);

/** the pictures of two clips, when both are picture clips (a morph needs two pictures; anything else cross fades) */
function pictures(a: Layer, b: Layer, media: MediaItem[]): [string, string] | null {
  if (a.kind !== 'image' || b.kind !== 'image') return null;
  const ma = media.find((m) => m.id === a.media), mb = media.find((m) => m.id === b.media);
  return ma && mb ? [ma.src, mb.src] : null;
}
const NO_MORPH = 'Morph needs two picture clips; these two cross fade.';
const NO_SHADER = 'This transition needs the pictures of both clips; a composition has none of its own, so these cross fade.';

/** every kind of transition: the built-ins and the transition shaders */
const TypeMenu: React.FC<{ current?: string; pick: (t: TransitionType) => void }> = ({ current, pick }) => {
  const [library, own] = useShaderGroups('transition', 'Shaders', (id) => pick(id as TransitionType), { current });
  return (
    <PickMenu search="Pick a transition…" columns={[
      [{ title: 'Built in', items: TRANSITION_TYPES.map((t) => ({ key: t, label: TRANSITIONS[t].name, hint: TRANSITIONS[t].hint, on: t === current, run: () => pick(t) })) }],
      [library],
      [own],
    ]} />
  );
};

/** the type switch: the built-ins as buttons, shaders behind a dropdown */
const TypeRow: React.FC<{ current?: string; last?: string; pick: (t: TransitionType) => void; add?: boolean }> = ({ current, last, pick, add }) => {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const shader = [current, last].find((t) => t && isShaderTrans(t));
  const cls = (on: boolean) => (on ? (add ? 'primary' : 'on') : '');
  return (
    <div className="tp-types">
      {TRANSITION_TYPES.map((t) => (
        <button key={t} className={cls(t === (current ?? last))} onClick={() => pick(t)} title={TRANSITIONS[t].hint}>{add ? <L.Plus /> : null} {TRANSITIONS[t].name}</button>
      ))}
      {shader ? <button className={cls(shader === (current ?? last))} onClick={() => pick(shader as TransitionType)} title={transDef(shader)?.hint}>{add ? <L.Plus /> : null} {transName(shader)}</button> : null}
      <button ref={button} onClick={() => setOpen(!open)} title="transition shaders: the library's and the project's">Shaders <L.ChevronDown /></button>
      {open ? (
        <Popover anchor={anchorOf(button.current!)} opener={button.current} close={() => setOpen(false)}>
          <TypeMenu current={current} pick={(t) => { pick(t); setOpen(false); }} />
        </Popover>
      ) : null}
    </div>
  );
};

export const TransitionPanel: React.FC<{ id: string }> = ({ id }) => {
  const layers = useStore((s) => containerOf(s.project, s.comp).layers);
  const media = useStore((s) => s.media);
  const tracks = useStore((s) => containerOf(s.project, s.comp).tracks);
  useSyncExternalStore(onAssets, assetsVersion); // pictures / meshes load asynchronously
  const [editing, setEditing] = useState(false);
  const audio = useStore((s) => s.audio);
  const tempo = useTempo();
  const fps = useStore((s) => outOf(s).fps);
  const to = layers.find((l) => l.id === id);
  const from = to ? prevClip(layers, to) : undefined;
  const lastType = lastTransition().type;
  if (!to) return <div className="inspector"><div className="ititle"><b>Transition</b></div><div className="hint">The clip is gone.</div></div>;
  const head = (
    <div className="ititle">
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
  const tr = to.trans && knownTrans(to.trans.type) ? to.trans : undefined;
  if (to.trans && !tr) {
    return (
      <div className="inspector">
        {head}
        <div className="isec-b">
          <div className="hint warn">This cut has a transition of a kind this version doesn't know (“{String(to.trans.type)}”); it plays as a plain cut.</div>
          <button className="danger" onClick={() => removeTransition(id)}><L.Trash2 /> Remove it</button>
        </div>
      </div>
    );
  }
  const lenA = from.end - from.start, lenB = to.end - to.start;
  if (!tr) {
    return (
      <div className="inspector">
        {head}
        <div className="isec-b">
          <div className="hint">A plain cut at {fmtTime(to.start)} from {sel(from)} to {sel(to)}. Add a transition — it starts {getSetting('edit.transition') === 'last' ? <>from the last one you used ({transName(lastType)})</> : <>as a {transName(lastType)}</>}. Double-clicking a cut on the timeline does the same.</div>
          <TypeRow add last={lastType} pick={(t) => addTransition(id, t)} />
          {lastType === 'morph' && !pictures(from, to, media) ? <div className="hint warn">{NO_MORPH}</div> : null}
        </div>
      </div>
    );
  }
  const w = transWindows(layers).get(id);
  const room = transRoom(layers, to);
  const tp = transParams(tr);
  const def = transDef(tr.type)!;
  const shader = isShaderTrans(tr.type);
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
  const pics = tr.type === 'morph' ? pictures(from, to, media) : null;
  // the clips' green screen keys, as the morph takes them
  const keys = pics && w ? morphKeys(from, to, w.w0, w.w1, { audio, tempo }) : undefined;
  const P = pics ? morphPair(rigIdOf(tp, pics[0], pics[1]), pics[0], pics[1], keys) : null;
  const setParam = (k: string) => (v: unknown) => editTransition(id, (t) => { t.params = { ...(t.params ?? {}), [k]: v as Prim }; }, merge(k));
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
  const locked = [from, to].some((l) => l.locked || tracks.find((t) => t.id === l.track)?.locked);
  // morphs at the other cuts of the two clips: a flip gives them another picture, so another mesh
  const before = prevClip(layers, from);
  const beside = [before && from.trans?.type === 'morph' ? `${before.name} → ${from.name}` : '', nx?.trans?.type === 'morph' ? `${to.name} → ${nx.name}` : ''].filter(Boolean);
  return (
    <div className="inspector">
      {head}
      <div className="isec open">
        <div className="isec-b">
          <TypeRow current={tr.type} pick={(t) => setTransType(id, t)} />
          <div className="hint">{def.hint}.</div>
          {shader ? <ShaderStatus id={tr.type} /> : null}
          {readsPictures(tr.type) && [from, to].some((l) => l.kind === 'comp') ? <div className="hint warn">{NO_SHADER}</div> : null}
          {tr.type === 'morph' && !pics ? <div className="hint warn">{NO_MORPH}</div> : null}
          {tr.type === 'morph' && pics ? (
            <div className="tp-types">
              <button onClick={() => setEditing(true)} title="place the morph's points in both pictures, layers, textures, painting — with a live preview">
                <L.Spline /> Edit morph…{editing && !P ? ' (loading)' : ''}
              </button>
              <button onClick={() => P && flipMorph(id, P)} disabled={!P || locked}
                title={locked ? 'a clip or the track is locked' : `swap the two pictures: ${to.name} morphs into ${from.name}. The clips trade places (with their settings and keyframes); points, mattes, holes and seams go with their picture; the morph's keyframes are mirrored`}>
                <L.ArrowLeftRight /> Flip A ⇄ B
              </button>
            </div>
          ) : null}
          {tr.type === 'morph' && pics && beside.length ? <div className="hint">Flipping also changes a picture of {beside.join(' and ')}: {beside.length > 1 ? 'those morphs then use' : 'that morph then uses'} the mesh of the new pair.</div> : null}
          {editing && P ? (
            <MorphEditor key={`${P.D.id}|${pics![0]}|${pics![1]}`} P={P} names={[from.name, to.name]} tp={tp} onClose={() => setEditing(false)}
              onParam={(k, v) => editTransition(id, (t) => { t.params = { ...(t.params ?? {}), [k]: v }; })} />
          ) : null}
        </div>
      </div>
      <Section id="Cut duration" title="Duration" icon={<L.Timer />}>
        <Prop id="cut.total" label="Total" wide nudge={(dir, m) => setTotal(stepped(total, (dir * m) / fps, 0))}
          extra={<span className="dim ip-note">{pct(tr.a, lenA).toFixed(0)}% of {from.name} · {pct(tr.b, lenB).toFixed(0)}% of {to.name}</span>}>
          <Num v={total} onSet={setTotal} suffix="s" title="the whole transition; the split around the cut keeps its proportion" />
        </Prop>
        <Prop id="cut.a" label="Before cut" hint={`taken from the end of ${from.name}`} wide nudge={(dir, m) => setA(stepped(tr.a, (dir * m) / fps, 0, room.a))}>
          <span className="tp-pair">
            <Num v={tr.a} onSet={setA} suffix="s" max={room.a} title={`seconds of ${from.name} (room: ${room.a.toFixed(2)}s)`} />
            <Num v={pct(tr.a, lenA)} step={1} max={100} onSet={(p) => setA((p / 100) * lenA)} suffix="%" title={`share of ${from.name} (${lenA.toFixed(2)}s long)`} />
          </span>
        </Prop>
        <Prop id="cut.b" label="After cut" hint={`taken from the start of ${to.name}`} wide nudge={(dir, m) => setB(stepped(tr.b, (dir * m) / fps, 0, room.b))}>
          <span className="tp-pair">
            <Num v={tr.b} onSet={setB} suffix="s" max={room.b} title={`seconds of ${to.name} (room: ${room.b.toFixed(2)}s)`} />
            <Num v={pct(tr.b, lenB)} step={1} max={100} onSet={(p) => setB((p / 100) * lenB)} suffix="%" title={`share of ${to.name} (${lenB.toFixed(2)}s long)`} />
          </span>
        </Prop>
        <Prop id="cut.at" label="Cut at" wide nudge={(dir, m) => rollCut(id, stepped(to.start, (dir * m) / fps, 0), merge('cut'))}
          extra={<span className="dim ip-note">{fmtTime((w?.w0 ?? to.start - tr.a))} → {fmtTime((w?.w1 ?? to.start + tr.b))}</span>}>
          <Num v={to.start} step={1 / fps} onSet={(t) => rollCut(id, t, merge('cut'))} suffix="s" title="moves the cut: the end of the outgoing clip and the start of the incoming one together" />
        </Prop>
        <div className="tp-align">
          <span className="dim">Align</span>
          <button onClick={() => align('before')} title="the whole transition before the cut (ends on the cut)"><L.AlignHorizontalJustifyEnd /> ends at cut</button>
          <button onClick={() => align('center')} title="half before, half after the cut"><L.AlignHorizontalJustifyCenter /> centred</button>
          <button onClick={() => align('after')} title="the whole transition after the cut (starts on the cut)"><L.AlignHorizontalJustifyStart /> starts at cut</button>
        </div>
        <div className="hint">On the timeline: drag the band to move the cut, drag its ends to change each side (Shift = both sides at once, Alt = no snapping).</div>
      </Section>
      {def.params.length ? (
        <Section id="Cut settings" title={def.name} icon={<L.SlidersHorizontal />}>
          {def.params.map((d) => (
            <ParamField key={d.key} id={`cut.p.${d.key}`} def={d} raw={tp[d.key] as Prim} onChange={(v) => setParam(d.key)(v)} mergeKey={merge(d.key)} layerStart={to.start} layerEnd={to.end} />
          ))}
        </Section>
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
          {t ? `${transName(t.type)} · ${r3(t.a + t.b)}s` : 'cut — add a transition…'}
        </button>
      </>
    );
  };
  return <div className="grid2 tp-sum">{prev ? row('Transition in', layer) : null}{next ? row('Transition out', next) : null}</div>;
};
