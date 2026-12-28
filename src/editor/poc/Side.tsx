// The side of the POC stage: what is selected with its numbers, what does not fit and what would help, and lists of everything there.
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { DEG } from '../../core/freeCam';
import { bowsOf, BULGE, bulgeOf, missOf, sameEdge } from '../../core/resolve/bulge';
import { roomOf } from '../../core/resolve/pins';
import { isOut, openings, softOf, spans, unseen } from '../../core/resolve/open';
import { homeOf, madeOf, seenOf } from '../../core/resolve/moved';
import { canSlide, OBJ, standsOn } from '../../core/resolve/place';
import { cutOff, edgeName, fitOf, fixOf, gapsOf, missedBy, posOf, ruleName, sizeIn, turnOf, type Hint } from '../../core/resolve/report';
import { edgesOf, linesOf, faceName, facesOf, FLOOR, type Obj, type PocScene, type Rule, type Shape, type Shot, type Solid, type V3 } from '../../core/resolve/types';
import { actionsFor, Picks, Swatches } from './actions';
import { hintsAway } from './solver';
import { copyStill, saveStill } from './still';
import { tip } from '../Tooltip';
import { colorOf } from '../../core/resolve/tones';
import { act, awayOf, backHome, backToShape, choose, cornerPins, deleteSel, dropRules, duplicate, editObject, editSolid, freeCorner, freeShape, fromShape, isPinned, lengthBetween, measured, moveCam, marksOf, nameOfItems, nameOfShot, openMenu, openSide, ownSolid, paint, patchShape, pc, point, reportOf, rulesOf, setBulge, setHold, setLength, setObjOn, setOn, shapeOfSel, putAway, shotOf, startMarking, tipCuboid, useChosen, useHue, usePc, useScene, type Item } from './state';

/** a number to type or to scrub by its name (Shift: ten times, Alt: a tenth); `held`: set by hand, with a way to free it */
export const Num: React.FC<{ label: string; value: number | null; step?: number; digits?: number; unit?: string; min?: number; held?: boolean; onSet: (v: number) => void; onFree?: () => void; help?: string }> = ({ label, value, step = 0.01, digits = 2, unit, min, held, onSet, onFree, help }) => {
  const [text, setText] = useState<string | null>(null);
  const scrub = useRef<{ x: number; v: number } | null>(null);
  const put = (n: number) => { if (Number.isFinite(n)) onSet(min === undefined ? n : Math.max(min, n)); };
  const commit = () => { const t = text?.trim().replace(',', '.'); if (t && t !== (value ?? 0).toFixed(digits)) put(Number(t)); setText(null); };
  const mod = (e: { shiftKey: boolean; altKey: boolean }) => (e.altKey ? 0.1 : e.shiftKey ? 10 : 1);
  return (
    <label className={`pc-num ${held ? 'held' : ''}`} title={help}>
      <span onPointerDown={(e) => { if (value === null) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); scrub.current = { x: e.clientX, v: value }; pc.set({ busy: true }); }}
        onPointerMove={(e) => { const s = scrub.current; if (s && Math.abs(e.clientX - s.x) > 2) put(+(s.v + ((e.clientX - s.x) / 3) * step * mod(e)).toFixed(5)); }}
        onPointerUp={() => { scrub.current = null; pc.set({ busy: false }); }}>{label}</span>
      <input value={text ?? (value === null ? '' : value.toFixed(digits))} placeholder="—" onFocus={(e) => { setText(value === null ? '' : value.toFixed(digits)); const t = e.currentTarget; requestAnimationFrame(() => t.select()); }} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { commit(); e.currentTarget.blur(); } else if (e.key === 'Escape') { setText(null); requestAnimationFrame(() => (document.activeElement as HTMLElement)?.blur()); } }} />
      {unit ? <i>{unit}</i> : null}
      {onFree ? <button className={held ? 'on' : ''} disabled={!held} title={held ? 'set by you: click to let the solver find it' : 'found by the solver: type a value to set it'} onClick={(e) => { e.preventDefault(); onFree(); }}>{held ? <L.Lock /> : <L.LockOpen />}</button> : null}
    </label>
  );
};
const Name: React.FC<{ value: string; onSet: (v: string) => void }> = ({ value, onSet }) => {
  const [t, setT] = useState<string | null>(null);
  return <input className="pc-name" value={t ?? value} onChange={(e) => setT(e.target.value)} onBlur={() => { if (t?.trim()) onSet(t.trim()); setT(null); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setT(null); requestAnimationFrame(() => (document.activeElement as HTMLElement)?.blur()); } }} />;
};
const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

// ---- what goes for any selection ----------------------------------------------------------------------------------------------------------

/** the same things to do as in the right-click menu */
const Actions: React.FC<{ sc: PocScene; shot: Shot | null; items: Item[]; only?: string[]; not?: string[]; children?: React.ReactNode }> = ({ sc, shot, items, only, not, children }) => (
  <div className="pc-btns">
    {actionsFor(sc, shot, items).filter((a) => (only ? only.includes(a.id) : !not?.includes(a.id))).map((a) => <React.Fragment key={a.id}><button className={a.on ? 'on' : ''} aria-pressed={a.on} disabled={!!a.off} title={a.off ?? a.help} onClick={a.run}>{a.icon}{a.danger && !a.off && items.length < 2 ? null : <> {a.name}</>}</button>{a.picks ? <Picks a={a} /> : null}</React.Fragment>)}
    {children}
  </div>
);
/** what was said of these, and how far the scene is from it */
const Rules: React.FC<{ sc: PocScene; rules: Rule[] }> = ({ sc, rules }) => (rules.length ? (
  <>
    <h5>You said</h5>
    {rules.map((r) => { const m = missedBy(sc, r), off = !!m && (m.deg > 1 || m.m > 0.01); return <div key={r.id} className="pc-said"><button className="pc-link" onClick={() => showRule(r, sc)}>{ruleName(sc, r)}</button>{off ? <i className="fit fair">{m!.deg > 1 ? `${m!.deg.toFixed(1)}° off` : `${(100 * m!.m).toFixed(1)} cm off`}</i> : null}<button title="no longer" onClick={() => dropRules([r.id])}><L.X /></button></div>; })}
  </>
) : null);
/** select the two things a rule is about */
function showRule(r: Rule, sc: PocScene) {
  // (of the shapes that have such a corner or side, not the one whose plane it lies in)
  const of = (e: string[]) => { const l = sc.shapes.filter((s) => e.every((p) => s.pts.includes(p))); return (l.find((s) => typeof r.a !== 'string' || s.id !== r.a.split('#')[0]) ?? l[0])?.id; };
  if (r.kind === 'on') { const s = of([r.b]); pc.set({ more: [{ kind: 'edge', id: r.a.join('|'), of: sc.shapes.find((x) => r.a.every((p) => x.pts.includes(p)))?.id }], sel: { kind: 'point', id: r.b, ...(s ? { of: s } : {}) } }); return; }
  const it = (e: string | string[]): Item => (typeof e === 'string' ? { kind: 'shape', id: e.split('#')[0], face: e } : { kind: e.length > 1 ? 'edge' : 'point', id: e.join('|'), of: of(e) });
  pc.set({ more: [it(r.a)], sel: it(r.b) });
}
const ManyPanel: React.FC<{ sc: PocScene; items: Item[]; shot: Shot | null }> = ({ sc, items, shot }) => (
  <section>
    <h4><L.Group /> {nameOfItems(sc, items)}</h4>
    <div className="pc-many">{items.map((it) => <span key={`${it.kind} ${it.id}`}><button className="pc-link" onPointerEnter={() => point(it)} onPointerLeave={() => point(null)} onClick={() => choose(it)}>{nameOfItems(sc, [it])}</button><button title="not this one" onClick={() => choose(it, true)}><L.X /></button></span>)}</div>
    <Actions sc={sc} shot={shot} items={items} />
    <Swatches sc={sc} items={items} />
    <Rules sc={sc} rules={(sc.rules ?? []).filter((r) => items.filter((it) => rulesOf(sc, it).includes(r)).length > 1)} />
    <p className="dim">Shift-click adds to these, or takes one out. Shift-drag takes all corners inside a rectangle.</p>
  </section>
);
const EdgePanel: React.FC<{ sc: PocScene; it: Item; s: Shape; shot: Shot | null }> = ({ sc, it, s, shot }) => {
  const [a, b] = it.id.split('|'), m = lengthBetween(sc, a, b), open = unseen(sc, a, b), runs = !spans(openings(sc), s, s.pts.indexOf(a), s.pts.indexOf(b)), bow = shot ? bowsOf(shot).find((w) => sameEdge(w, a, b)) : null;
  return (
    <section>
      <h4><L.Slash /> {nameOfItems(sc, [it])}</h4>
      <p className="dim">of <button className="pc-link" onClick={() => choose({ kind: 'shape', id: s.id })}>{s.name}</button></p>
      {open ? <p className="dim">Not seen: a corner of it is out of view, so the marks do not say which way it runs.</p> : null}
      {runs ? <p className="dim">It runs on out of view: how long it is, is not known.</p> : <div className="pc-nums"><Num label="Length" unit="m" min={0.001} value={m?.len ?? measured(sc, a, b)} held={!!m?.len} onSet={(v) => setLength(a, b, v)} onFree={() => setLength(a, b, null)} help="Type the real length to set it; the scene is solved to it" /></div>}
      {bow ? <p className="dim"><button className="pc-link" onClick={() => pc.set({ sel: { kind: 'bow', id: it.id, of: s.id } })}>Pulled onto its edge</button> on this picture: that says how the lens bends.</p> : null}
      <Actions sc={sc} shot={shot} items={[it]} />
      <Rules sc={sc} rules={rulesOf(sc, it)} />
      <p className="dim">Shift-click another side to make the two perpendicular or parallel, a corner or a point to put that on this side, or a face to put it in the plane of that.</p>
    </section>
  );
};

// ---- a solved shape ---------------------------------------------------------------------------------------------------------------

const SIDES = { plane: [['Side 1–2', 0, 1], ['Side 2–3', 1, 2]], cube: [['Side 1–2', 0, 1], ['Side 1–4', 0, 3], ['Height', 0, 4]] } as const;

const ShapePanel: React.FC<{ sc: PocScene; s: Shape; shot: Shot | null; it: Item }> = ({ sc, s, shot, it }) => {
  const hue = useHue(), info = reportOf(sc).shapes.get(s.id)!, pos = posOf(sc), turn = turnOf(s, pos);
  const shots = sc.shots.filter((h) => s.pts.some((p) => h.marks[p]));
  const all = marksOf(sc, s), here = shot ? all.filter((p) => shot.marks[p]).length : 0;
  const others = sc.shapes.filter((x) => x.id !== s.id && x.on?.split('#')[0] !== s.id);
  const bases = others.flatMap((x) => (x.kind === 'plane' ? [{ ref: x.id, ok: s.kind !== 'cube' || x.lie === 'level' }] : facesOf(x).map((f, i) => ({ ref: f.ref, ok: s.kind === 'cube' ? i === 0 : i !== 1 })))).filter((x) => x.ok);
  const away = awayOf(sc, s, shot?.id), room = away && canSlide(sc, s.id) ? roomOf(sc, s.id) : 'none';
  const width = info.size ? Math.max(0.0001, ...info.size) : 1, open = openings(sc);
  return (
    <section>
      <h4>{s.kind === 'cube' ? <L.Box /> : <L.Square />}<Name value={s.name} onSet={(v) => patchShape(s.id, 'Rename', (x) => { x.name = v; })} /><input type="color" title="its colour, in every view" value={hue(s) ?? '#7fa4ff'} onChange={(e) => paint([it], e.target.value)} /></h4>
      <div className="pc-nums">
        {SIDES[s.kind].map(([label, a, b]) => { if (!spans(open, s, a, b)) return <p key={label} className="dim pc-runs"><span>{label}</span> runs on, out of view</p>; const pa = s.pts[a], pb = s.pts[b], m = lengthBetween(sc, pa, pb); return <Num key={label} label={label} unit="m" min={0.001} value={m?.len ?? measured(sc, pa, pb)} held={!!m?.len} onSet={(v) => setLength(pa, pb, v)} onFree={() => setLength(pa, pb, null)} help="Type the real length to set it; the scene is solved to it" />; })}
        {away && room !== 'none' ? <Num label="From the camera" unit="m" min={0.01} value={away.d} held={isPinned(sc, s.id)} onSet={(v) => putAway(s.id, shot?.id, v)} onFree={() => freeShape(s.id)} help={`How far away its middle is. ${room === 'whole' ? 'Everything marked grows with it' : 'It moves along its line of sight and grows with it'}, so the picture looks the same. Also: drag it in a side view`} /> : null}
      </div>
      {s.moved ? <div className="pc-row"><span className="k">Moved by hand</span><span>{(100 * Math.hypot(...s.moved)).toFixed(1)} cm</span><button onClick={() => backHome(s.id)} title="back to where the marks have it, with what stands on it"><L.Undo2 /> Back</button></div> : null}
      {s.kind === 'plane' ? (
        <div className="pc-row"><span className="k">It is</span><span className="pc-seg">{([['level', 'Level', 'a floor, a table top, a ceiling'], ['upright', 'Upright', 'a wall, a window, a screen'], ['any', 'Tilted', 'neither: found from its corners alone']] as const).map(([k, n, h]) => <button key={k} title={h} className={s.lie === k ? 'on' : ''} onClick={() => patchShape(s.id, `${s.name}: ${n.toLowerCase()}`, (x) => { if (x.kind === 'plane') x.lie = k; })}>{n}</button>)}</span></div>
      ) : null}
      {s.kind === 'plane' ? (
        <div className="pc-row"><span className="k" title="Where the plane runs on out of view: its corners there are out of view, and it does not count as an edge">Open sides</span><span className="pc-seg">{edgesOf(s).map(([a, b], k) => { const off = unseen(sc, s.pts[a], s.pts[b]); return <button key={k} className={off ? 'on' : ''} aria-pressed={off} title={off ? 'open: the plane runs on past it' : 'a real edge. Click: the plane runs on past it, out of view'} onPointerEnter={() => point({ kind: 'edge', id: `${s.pts[a]}|${s.pts[b]}`, of: s.id })} onPointerLeave={() => point(null)} onClick={() => openSide(s.id, k)}>{a + 1}–{b + 1}</button>; })}</span></div>
      ) : null}
      <div className="pc-row"><span className="k">{s.kind === 'cube' ? 'Stands on' : 'Lies in'}</span>
        <select value={s.on ?? ''} onChange={(e) => setOn(s.id, e.target.value || null)} title="What it touches: that ties its distance to the rest of the scene">
          <option value="">nothing marked</option><option value={FLOOR}>{s.kind === 'cube' ? 'the floor' : 'stands on the floor'}</option>{bases.map((b) => <option key={b.ref} value={b.ref}>{faceName(sc, b.ref)}</option>)}
        </select></div>
      {s.kind === 'cube' || s.lie !== 'any' ? <label className="pc-chk"><input type="checkbox" checked={!s.turned} onChange={(e) => { const on = e.target.checked; patchShape(s.id, on ? 'Square to the room' : 'Turned', (x) => { if (on) delete x.turned; else x.turned = true; }); }} /> Square to the room{s.turned && turn !== null ? <i className="dim"> · turned {turn.toFixed(0)}°</i> : null}</label> : null}
      {s.kind === 'plane' ? <label className="pc-chk"><input type="checkbox" checked={!s.skew} onChange={(e) => { const on = e.target.checked; patchShape(s.id, on ? 'Right angles' : 'Any four corners', (x) => { if (x.kind === 'plane') { if (on) delete x.skew; else x.skew = true; } }); }} /> Right angles</label> : null}
      <Rules sc={sc} rules={rulesOf(sc, it)} />
      {shots.length ? (
        <>
          <h5>In the pictures</h5>
          <table className="pc-tab"><tbody>
            {shots.map((h) => {
              const g = info.fit.get(h.id), alone = shots.length > 1 ? sizeIn(homeOf(sc), s, h) : null, loose = s.pts.some((p) => h.marks[p]) && s.pts.filter((p) => h.marks[p]).every((p) => h.loose?.includes(p));
              return (
                <tr key={h.id} className={shot?.id === h.id ? 'on' : ''} onClick={() => pc.set({ shot: h.id })}>
                  <td>{nameOfShot(sc, h)}</td>
                  <td className={`fit ${g === undefined ? 'none' : fitOf(g)}`} title="how far its corners are from where the scene puts them, in % of the picture’s width">{loose ? 'ignored' : g === undefined ? '—' : `${g.toFixed(1)} %`}</td>
                  <td title="the size it would have by this picture alone">{alone ? alone.map((v, i) => <span key={i} className={info.size && Math.abs(v / info.size[i] - 1) > 0.08 && Math.abs(v - info.size[i]) > 0.03 * width ? 'off' : ''}>{i ? ' × ' : ''}{v.toFixed(2)}</span>) : ''}</td>
                  <td><button title={loose ? 'use its corners on this picture again' : 'ignore its corners on this picture'} onClick={(e) => { e.stopPropagation(); act(loose ? 'Use marks again' : 'Ignore marks', (d) => { const x = d.shots.find((q) => q.id === h.id)!, mine = s.pts.filter((p) => x.marks[p]); x.loose = loose ? (x.loose ?? []).filter((p) => !mine.includes(p)) : [...new Set([...(x.loose ?? []), ...mine])]; }, { solve: 'warm' }); }}>{loose ? <L.EyeOff /> : <L.Eye />}</button></td>
                </tr>
              );
            })}
          </tbody></table>
        </>
      ) : null}
      <div className="pc-btns">
        {shot && here < all.length ? <button className={here ? '' : 'accent'} onClick={() => startMarking(s.id)}><L.Crosshair /> {here ? (s.pts.every((p) => shot.marks[p]) ? 'Mark its points here' : 'Mark its other corners here') : 'Mark it on this picture'}</button> : null}
        {s.kind === 'cube' ? <button onClick={() => tipCuboid(s.id)} {...tip('Stand it another way', 'The 3D view shows it lying on its side: the next of its sides becomes its top')}><L.Rotate3d /></button> : null}
        <button disabled={!info.size} onClick={() => fromShape(s.id)} {...tip('Make an object of it', 'It becomes a box (or a slab) of the same size and place, to turn, scale, copy and change. Its marks go on helping to find the camera', '⌘D')}><L.PackagePlus /> Make an object</button>
        <button onClick={deleteSel} title="delete"><L.Trash2 /></button>
      </div>
      <Actions sc={sc} shot={shot} items={[it]} only={['cuboid', 'object']} />
    </section>
  );
};

const PointPanel: React.FC<{ sc: PocScene; it: Item; shot: Shot | null }> = ({ sc, it, shot }) => {
  const id = it.id, at = posOf(sc).get(id), shapes = sc.shapes.filter((s) => s.pts.includes(id)), g = shot ? gapsOf(homeOf(sc), shot).find((x) => x.point === id) : null, loose = shot?.loose?.includes(id), end = !!shot && isOut(shot, id), runs = softOf(sc).has(id);
  return (
    <section>
      <h4><L.CircleDot /> {shapes.length ? 'Corner' : 'Point'}</h4>
      <p className="dim">{shapes.length ? shapes.map((s) => <button key={s.id} className="pc-link" onClick={() => choose({ kind: 'shape', id: s.id })}>{s.name}, corner {s.pts.indexOf(id) + 1}</button>) : linesOf(sc, id).length ? linesOf(sc, id).map((l) => <button key={l.join()} className="pc-link" onClick={() => choose({ kind: 'edge', id: l.join('|'), of: sc.shapes.find((s) => l.every((p) => s.pts.includes(p)))?.id })}>on {edgeName(sc, ...l)}</button>) : 'on a surface'}</p>
      {at ? <p className="dim">At {at.map((v) => v.toFixed(2)).join(', ')} m</p> : null}
      {end ? <p className="dim">Out of view: {shot!.out![id] ? `its mark only says which way ${edgeName(sc, id, shot!.out![id])} runs` : 'its mark says nothing'}.{runs ? ' How far it goes on is not known: it is drawn about as far as you marked it.' : ' The rest of the scene says where it is.'}</p> : null}
      {g && !(end && g.role === 'none') ? <p className={`fit ${loose ? 'none' : fitOf(g.gap)}`}>{loose ? 'Ignored. ' : ''}{g.gap.toFixed(2)} % of the picture’s width from where the scene puts it</p> : null}
      {cornerPins(sc).some((x) => x.p === id) ? <><p className="dim">Put by hand in a side view: the shape and the camera are solved to it.</p><div className="pc-btns"><button onClick={() => freeCorner(id)}><L.LockOpen /> Let it go</button></div></> : null}
      <Actions sc={sc} shot={shot} items={[it]}>
        {shot?.marks[id] && g?.at && !end ? <button title="puts the mark where the scene has it" onClick={() => act('Mark where the scene has it', (d) => { d.shots.find((q) => q.id === shot.id)!.marks[id] = g.at!; }, { solve: 'warm' })}><L.Magnet /> To the scene’s place</button> : null}
      </Actions>
      <Rules sc={sc} rules={rulesOf(sc, it)} />
      <p className="dim">{shapes.length ? '' : linesOf(sc, id).length ? 'It stays on its side: drag it along, on a picture or in a side view. ' : ''}Shift-click other corners to join them with this one, a side to put it on that, or a face to put it in the plane of that. Shift-drag selects several.</p>
    </section>
  );
};

/** the shape and side a pulled line is, as its panel names them */
const lineName = (sc: PocScene, a: string, b: string) => { const s = sc.shapes.find((x) => x.pts.includes(a) && x.pts.includes(b)); return s ? `${s.name}, side ${s.pts.indexOf(a) + 1}–${s.pts.indexOf(b) + 1}` : 'a line'; };
const BowPanel: React.FC<{ sc: PocScene; id: string; shot: Shot }> = ({ sc, id, shot }) => {
  const [a, b] = id.split('|'), w = bowsOf(shot).find((x) => sameEdge(x, a, b))!, miss = missOf(shot, w);
  return (
    <section>
      <h4><L.Spline /> Pulled line</h4>
      <p className="dim">{lineName(sc, a, b)}. The edge is straight in the scene, so where it lies here says how the lens bends: by {(100 * bulgeOf(shot)).toFixed(1)} % at the picture’s corners, for every line of this picture.</p>
      {miss > 0.1 ? <p className={`fit ${fitOf(miss)}`}>It passes {miss.toFixed(2)} % of the picture’s width from where you pulled it: {shot.bulge !== undefined ? 'the bulge is typed' : 'the pulled lines do not quite agree'}.</p> : null}
      <div className="pc-btns"><button onClick={deleteSel} title="the line no longer says anything about the lens"><L.Trash2 /> Let it go</button></div>
    </section>
  );
};

const MeasurePanel: React.FC<{ sc: PocScene; id: string }> = ({ sc, id }) => {
  const m = sc.measures.find((x) => x.id === id)!, now = measured(sc, m.a, m.b);
  const off = m.len && now ? now / m.len - 1 : 0;
  return (
    <section>
      <h4><L.Ruler /> Length</h4>
      <Num label="Length" unit="m" min={0.001} value={m.len ?? now} held={!!m.len} onSet={(v) => setLength(m.a, m.b, v)} onFree={() => setLength(m.a, m.b, null)} />
      <p className="dim">{m.len ? (Math.abs(off) > 0.01 ? <span className="fit poor">The marks make it {now!.toFixed(2)} m ({off > 0 ? '+' : ''}{(off * 100).toFixed(0)} %): another length or the marks say otherwise.</span> : 'Set by you: the scene is solved to it.') : 'As solved. Type its real length to set it.'}</p>
      <div className="pc-btns"><button onClick={deleteSel}><L.Trash2 /> Delete</button></div>
    </section>
  );
};

// ---- an object -------------------------------------------------------------------------------------------------------------------------

const ObjectPanel: React.FC<{ sc: PocScene; o: Obj }> = ({ sc, o }) => {
  const s = sc.solids.find((x) => x.id === o.solid)!, n = sc.objects.filter((x) => x.solid === o.solid).length, gizmo = usePc((u) => u.gizmo);
  const set = (label: string, fn: (x: Obj) => void, key = label) => editObject(label, o.id, fn, `poc-op-${o.id}-${key}`);
  const solid = (fn: (x: Solid) => void) => editSolid(o.solid, fn);
  const on = standsOn(sc, o), onName = (r: string) => (r.startsWith(OBJ) ? sc.objects.find((x) => `${OBJ}${x.id}` === r)?.name ?? '—' : faceName(sc, r)), made = o.from ? sc.shapes.find((x) => x.id === o.from) : null;
  const V = (k: 'pos' | 'rot' | 'scale', f: number, unit: string, step: number, digits: number) => (['X', 'Y', 'Z'] as const).map((a, i) => <Num key={a} label={a} unit={unit} step={step} digits={digits} value={k === 'rot' ? wrap180(o[k][i] * f) : o[k][i] * f} onSet={(v) => set(k === 'pos' ? 'Move an object' : k === 'rot' ? 'Turn an object' : 'Scale an object', (x) => { const q: V3 = [...x[k]]; q[i] = k === 'scale' && Math.abs(v) < 0.01 ? 0.01 : v / f; x[k] = q; }, `${k}${i}`)} />);
  return (
    <section>
      <h4>{s.kind === 'box' ? <L.Package /> : <L.Pentagon />}<Name value={o.name} onSet={(v) => set('Rename', (x) => { x.name = v; })} /><input type="color" value={colorOf(o)} onChange={(e) => { const c = e.target.value; set('Colour', (x) => { x.color = c; }); }} /></h4>
      <span className="pc-seg wide">{([['move', <L.Move3d />, 'Move', 'G'], ['turn', <L.Rotate3d />, 'Turn', 'R'], ['size', <L.Scale3d />, 'Scale', 'S']] as const).map(([k, i, t, key]) => <button key={k} className={gizmo === k ? 'on' : ''} onClick={() => pc.set({ gizmo: k, tool: 'select' })} {...tip(t, 'With the handles on it, in either view (Shift: in steps)', key)}>{i} {t}</button>)}</span>
      <div className="pc-row"><span className="k">Stands on</span>
        <select value={o.on ?? ''} onChange={(e) => setObjOn(o.id, e.target.value || null)} title="It is put down there, and goes along when that is moved">
          <option value="">nothing: it stands free</option>{[...on, ...(o.on && !on.includes(o.on) ? [o.on] : [])].map((r) => <option key={r} value={r}>{onName(r)}</option>)}
        </select></div>
      <h5>Place</h5><div className="pc-nums three">{V('pos', 1, 'm', 0.01, 2)}</div>
      <h5>Turn</h5><div className="pc-nums three">{V('rot', 1 / DEG, '°', 1, 1)}</div>
      <h5>Scale</h5><div className="pc-nums three">{V('scale', 1, '×', 0.01, 2)}</div>
      <h5>Shape{n > 1 ? ` · shared by ${n} instances` : ''}</h5>
      <div className="pc-nums three">
        {s.kind === 'box' ? (['Width', 'Depth', 'Height'] as const).map((l, i) => <Num key={l} label={l} unit="m" min={0.001} value={s.size[i]} onSet={(v) => solid((x) => { if (x.kind === 'box') x.size[i] = v; })} />) : <Num label="Height" unit="m" min={0.001} value={s.h} onSet={(v) => solid((x) => { if (x.kind === 'poly') x.h = v; })} />}
      </div>
      <label className="pc-chk" title="Off: it is something new. The pictures are not thrown onto it, and it does not hide what they saw behind it"><input type="checkbox" checked={!o.added} onChange={(e) => { const on = e.target.checked; set('In the pictures', (x) => { if (on) delete x.added; else x.added = true; }); }} /> It is in the pictures</label>
      {made ? <p className="dim">Made of a {made.kind === 'cube' ? 'cuboid' : 'plane'} marked on the pictures. Those marks still help to find the camera. <button className="pc-link" onClick={() => backToShape(o.id)}>Make it a {made.kind === 'cube' ? 'cuboid' : 'plane'} again</button></p> : null}
      <div className="pc-btns">
        <button onClick={() => duplicate(false)} {...tip('Copy', 'A new object with a shape of its own', '⌘D')}><L.Copy /> Copy</button>
        <button onClick={() => duplicate(true)} {...tip('Instance', 'Another one of the same shape: changing the shape changes them all', '⇧⌘D')}><L.CopyPlus /> Instance</button>
        {n > 1 ? <button onClick={() => ownSolid(o.id)} {...tip('Its own shape', 'No longer an instance: its shape changes alone')}><L.Unlink /></button> : null}
        <button onClick={() => set('Hide', (x) => { x.hidden = !x.hidden; })} title={o.hidden ? 'show' : 'hide'}>{o.hidden ? <L.EyeOff /> : <L.Eye />}</button>
        <button onClick={deleteSel} title="delete"><L.Trash2 /></button>
      </div>
    </section>
  );
};

// ---- cameras ---------------------------------------------------------------------------------------------------------------------------------

const CamNumbers: React.FC<{ target: string; cam: NonNullable<Shot['cam']> }> = ({ target, cam }) => (
  <>
    <div className="pc-nums three">{(['X', 'Y', 'Z'] as const).map((a, i) => <Num key={a} label={a} unit="m" value={cam.pos[i]} onSet={(v) => moveCam(target, (c) => { const p: V3 = [...c.pos]; p[i] = v; return { ...c, pos: p }; })} />)}</div>
    <div className="pc-nums three">{(['pan', 'tilt', 'roll'] as const).map((a) => <Num key={a} label={a[0].toUpperCase() + a.slice(1)} unit="°" step={0.2} digits={1} value={wrap180(cam[a] / DEG)} onSet={(v) => moveCam(target, (c) => ({ ...c, [a]: v * DEG }))} />)}</div>
  </>
);
const BulgeRow: React.FC<{ sc: PocScene; s: Shot }> = ({ sc, s }) => {
  const bows = bowsOf(s), b = bulgeOf(s);
  return (
    <>
      <div className="pc-nums"><Num label="Bulge" unit="%" step={0.1} digits={1} value={100 * b} held={s.bulge !== undefined} onSet={(v) => setBulge(s.id, Math.max(BULGE.min, Math.min(BULGE.max, v / 100)))} onFree={() => setBulge(s.id, null)} help="How far the lens draws the picture's corners in: straight edges bow outwards. Below 0 they bow inwards. Type it, or pull a line onto its edge" /></div>
      {bows.length ? <p className="dim">{s.bulge !== undefined ? 'Typed. Open the lock to go by ' : 'From '}{bows.map((w, i) => <React.Fragment key={i}>{i ? ' ' : ''}<button className="pc-link" onClick={() => pc.set({ sel: { kind: 'bow', id: `${w.a}|${w.b}` } })}>{lineName(sc, w.a, w.b)}</button></React.Fragment>)}</p> : s.bulge === undefined ? <p className="dim">Does a long edge curve away from its line? Select the shape and drag the line onto the edge.</p> : null}
    </>
  );
};
const ShotPanel: React.FC<{ sc: PocScene; s: Shot }> = ({ sc, s }) => {
  const r = reportOf(sc).shots.get(s.id)!;
  const set = (label: string, fn: (x: Shot) => void, solve: 'warm' | 'full' | false = 'warm') => act(label, (d) => fn(d.shots.find((x) => x.id === s.id)! as Shot), { solve });
  return (
    <section>
      <h4><L.Image /><Name value={nameOfShot(sc, s)} onSet={(v) => set('Rename', (x) => { x.name = v; }, false)} /></h4>
      {s.cam ? (
        <>
          <div className="pc-nums"><Num label="Lens" unit="mm" step={0.5} digits={1} min={8} value={s.cam.lens} held={!!s.hold} onSet={(v) => set('Set the lens', (x) => { x.cam = { ...x.cam!, lens: v }; if (x.hold !== 'camera') x.hold = 'lens'; }, s.hold === 'camera' ? false : 'warm')} onFree={() => setHold(s.id, null)} help="On a 36 mm sensor. Type one to set it" /></div>
          <BulgeRow sc={sc} s={s} />
          {!s.hold && r.lensSlack && r.lensSlack > 0.12 * s.cam.lens ? <p className="fit fair">The marks leave the lens open by ± {Math.min(99, r.lensSlack).toFixed(0)} mm. Another plane in another direction, or one seen more from the side, pins it down.</p> : null}
          <CamNumbers target={`shot:${s.id}`} cam={s.cam} />
          <div className="pc-btns">
            {s.hold === 'camera' ? <button className="accent" onClick={() => setHold(s.id, null)} {...tip('Give it back to the solver', 'The camera was put by hand and is held there')}><L.LockOpen /> Release the camera</button> : <button onClick={() => pc.set({ tool: 'camera', shot: s.id })} {...tip('Adjust by hand', 'Move the camera over the picture until the scene lies on it', 'C')}><L.Move /> Adjust by hand</button>}
            {s.hold === 'camera' ? <button onClick={() => act('Solve around the camera', () => {}, { solve: 'full' })} {...tip('Solve around it', 'The shapes are solved again for the camera as you put it')}><L.RefreshCw /> Solve around it</button> : <button onClick={() => setHold(s.id, 'camera')} title="the solver leaves this camera as it is"><L.Lock /> Hold</button>}
          </div>
        </>
      ) : <><p className="fit fair">{r.missing}</p>{r.marks ? <BulgeRow sc={sc} s={s} /> : null}</>}
      <div className="pc-row"><span className="k">Its marks</span>
        <select value={s.off ? 'off' : String(s.trust ?? 1)} onChange={(e) => { const v = e.target.value; set('How much a picture counts', (x) => { delete x.off; delete x.trust; if (v === 'off') x.off = true; else if (v !== '1') x.trust = Number(v); }); }}>
          <option value="4">lead: the others follow it</option><option value="1">count as any other</option><option value="0.2">count less</option><option value="off">are left out</option>
        </select></div>
    </section>
  );
};
const AnglePanel: React.FC<{ sc: PocScene; id: string }> = ({ sc, id }) => {
  const a = sc.angles.find((x) => x.id === id)!, through = usePc((s) => s.through), shotId = usePc((s) => s.shot);
  return (
    <section>
      <h4><L.Video /><Name value={a.name} onSet={(v) => act('Rename', (d) => { d.angles.find((x) => x.id === id)!.name = v; })} /></h4>
      <div className="pc-nums"><Num label="Lens" unit="mm" step={0.5} digits={1} min={8} value={a.cam.lens} onSet={(v) => moveCam(id, (c) => ({ ...c, lens: Math.min(400, v) }))} /></div>
      <CamNumbers target={id} cam={a.cam} />
      <div className="pc-btns">
        <button className={through === id ? 'on' : ''} onClick={() => pc.set({ through: through === id ? null : id })}><L.Eye /> {through === id ? 'Leave it' : 'Look through it'}</button>
        <button onClick={() => void copyStill(sc, shotOf(sc, shotId), a)} {...tip('Copy the picture', 'What this camera sees, as a picture on the clipboard: paste it on a Plan board as the reference for a new angle')}><L.ClipboardCopy /> Copy picture</button>
        <button onClick={() => void saveStill(sc, shotOf(sc, shotId), a)} {...tip('Save the picture', 'Into the project’s pictures (ideas/): it shows in the Plan’s')}><L.ImageDown /></button>
        <button onClick={deleteSel}><L.Trash2 /></button>
      </div>
    </section>
  );
};

// ---- what does not fit ---------------------------------------------------------------------------------------------------------------------------

/** changes worth trying are worked out when nothing has moved for a moment */
function useHints(sc: PocScene): { list: Hint[]; at: number | null } {
  const busy = usePc((s) => s.busy || !!s.work);
  const [h, set] = useState<{ sc: PocScene; list: Hint[] } | null>(null);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    if (busy) return;
    let q: ReturnType<typeof hintsAway> | null = null, live = true;
    const t = setTimeout(() => {
      q = hintsAway(sc, (n) => { if (live) setAt(n); });
      void q.done.then((list) => { if (live) { q = null; setAt(null); set({ sc, list }); } });
    }, 350);
    return () => { live = false; clearTimeout(t); q?.stop(); setAt(null); };
  }, [sc, busy]);
  return { list: h?.sc.id === sc.id ? h.list : [], at };
}
const Todo: React.FC<{ sc: PocScene; shot: Shot | null }> = ({ sc, shot }) => {
  const rep = reportOf(sc), { list, at } = useHints(sc), home = homeOf(sc), made = madeOf(sc);
  const rows: React.ReactNode[] = [];
  const top = sc.shapes.filter((s) => !made.has(s.id) && !s.moved && (rep.shapes.get(s.id)!.slack > 0.1 && rep.shapes.get(s.id)!.size && !isPinned(sc, s.id)));
  // what disagrees first: it bends the rest; then what is only not known yet
  for (const m of sc.measures) { const n = m.len ? measured(home, m.a, m.b) : null; if (m.len && n && Math.abs(n / m.len - 1) > 0.02) rows.push(<div key={`m${m.id}`} className="pc-todo bad"><L.Ruler /><div><b>{m.len.toFixed(2)} m comes out as {n.toFixed(2)} m</b><span>It does not agree with the other lengths or the marks.</span><div className="pc-btns"><button onClick={() => pc.set({ sel: { kind: 'measure', id: m.id } })}>Show it</button><button onClick={() => setLength(m.a, m.b, null)}>Let the solver find it</button></div></div></div>); }
  for (const r of sc.rules ?? []) { const m = missedBy(home, r); if (m && (m.deg > 1 || m.m > 0.01) && !list.some((h) => h.id === `rule:${r.id}`)) rows.push(<div key={`r${r.id}`} className="pc-todo bad"><L.TriangleAlert /><div><b>Not quite: {ruleName(sc, r)}</b><span>{m.deg > 1 ? `${m.deg.toFixed(1)}° off` : `${(100 * m.m).toFixed(1)} cm off`}. Something else you set, or the marks, say otherwise.</span><div className="pc-btns"><button onClick={() => showRule(r, sc)}>Show it</button><button onClick={() => dropRules([r.id])}>Drop that</button></div></div></div>); }
  for (const h of list) rows.push(<div key={h.id} className="pc-todo bad"><L.TriangleAlert /><div><b>{h.text}</b><span>{h.detail}. The marks would fit {Math.round(h.gain * 100)} % better.</span><div className="pc-btns"><button onClick={() => act(h.action, (d) => fixOf(h.id)(d as PocScene), { solve: 'full' })}>{h.action}</button><button onClick={() => { const [k, a, b] = h.id.split(':'); if (k === 'mark') pc.set({ shot: a, sel: { kind: 'point', id: b } }); else if (k === 'pin') pc.set({ sel: { kind: 'point', id: a } }); else if (k === 'pins') { const all = (sc.pins ?? []).filter((g) => g.corner).map((g) => ({ kind: 'point' as const, id: g.p })); pc.set({ sel: all[all.length - 1] ?? null, more: all.slice(0, -1) }); } else if (k === 'free') pc.set({ shot: a, sel: null }); else if (k === 'rule') { const r = sc.rules?.find((x) => x.id === a); if (r) showRule(r, sc); } else if (k === 'cut') { const c = cutOff(sc)[0]; if (c) pc.set({ shot: c.shot.id, sel: { kind: 'shape', id: c.shape.id } }); } else pc.set({ sel: { kind: 'shape', id: a }, ...(b ? { shot: b } : {}) }); }}>Show it</button></div></div></div>);
  if (rep.solved && !rep.scaled) rows.push(<div key="scale" className="pc-todo"><L.Ruler /><div><b>The size is a guess</b><span>Nothing says how big things are. Select something whose size you know and type one of its sides.</span></div></div>);
  for (const s of top) {
    // a level surface it could stand on or, for a plane, an upright one it could lie in
    const near = sc.shapes.filter((x) => x.id !== s.id && !made.has(x.id) && !top.includes(x) && x.on?.split('#')[0] !== s.id).flatMap((x) => (x.kind === 'cube' ? [{ ref: `${x.id}#0`, t: `On ${x.name}` }] : x.lie === 'upright' && s.kind === 'plane' && s.lie === 'upright' ? [{ ref: x.id, t: `In ${x.name}` }] : x.lie === 'level' ? [{ ref: x.id, t: `On ${x.name}` }] : [])).slice(0, 3);
    rows.push(<div key={`t${s.id}`} className="pc-todo"><L.Unplug /><div><b>{s.name}: its distance is a guess</b><span>Nothing ties it to the rest. What does it touch? Or type one of its sides, mark it on another picture, or drag it to where it is from above.</span><div className="pc-btns"><button onClick={() => pc.set({ panes: 'three', side: 'top', tool: 'select', sel: { kind: 'shape', id: s.id } })}><L.LayoutPanelLeft /> Drag it from above</button><button onClick={() => setOn(s.id, FLOOR)}>Stands on the floor</button>{near.map((n) => <button key={n.ref} onClick={() => setOn(s.id, n.ref)}>{n.t}</button>)}</div></div></div>);
  }
  for (const s of sc.shots) { const r = rep.shots.get(s.id)!; if (!s.cam && !s.off && r.marks && r.missing) rows.push(<div key={`s${s.id}`} className="pc-todo"><L.VideoOff /><div><b>{nameOfShot(sc, s)} has no camera yet</b><span>{r.missing}.</span></div></div>); }
  for (const s of sc.shapes) if (!made.has(s.id) && !rep.shapes.get(s.id)!.size && rep.solved) rows.push(<div key={`u${s.id}`} className="pc-todo"><L.CircleHelp /><div><b>{s.name} is not solved</b><span>Mark more of its corners{shot ? '' : ' on a picture'}.</span></div></div>);
  const looking = at !== null ? <span className="pc-looking dim">looking for what would help… {Math.round(at * 100)} %</span> : null;
  if (!rows.length && looking) return <section className="pc-todos">{looking}</section>;
  if (!rows.length) return rep.solved ? <section className="pc-todos"><p className="fit good pc-ok"><L.Check /> Everything fits{rep.worst > 0 ? `: no mark is more than ${rep.worst.toFixed(1)} % off` : ''}.</p></section> : null;
  return <section className="pc-todos"><h5>To look at {looking}</h5>{rows}</section>;
};

export const Side: React.FC = () => {
  const sc = useScene()!, view = seenOf(sc), hue = useHue(), { items, last: sel, shape: of, ids } = useChosen(view), shot = shotOf(sc, usePc((s) => s.shot));
  const rep = reportOf(sc);
  /** a row of the lists: Shift or ⌘ adds it to what is selected, the right button opens its menu */
  const row = (kind: 'shape' | 'object' | 'measure', id: string) => ({ onPointerEnter: () => { if (kind !== 'measure') point({ kind, id }); }, onPointerLeave: () => point(null), onClick: (e: React.MouseEvent) => choose({ kind, id }, kind !== 'measure' && (e.shiftKey || e.metaKey || e.ctrlKey)), onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); openMenu({ kind, id }, e.clientX, e.clientY); } });
  const shape = sel?.kind === 'shape' ? sc.shapes.find((s) => s.id === sel.id) : null, obj = sel?.kind === 'object' ? sc.objects.find((o) => o.id === sel.id) : null;
  return (
    <div className="dw-side pc-side">
      {items.length > 1 ? <ManyPanel sc={sc} items={items} shot={shot} /> : shape ? <ShapePanel key={shape.id} sc={sc} s={shape} shot={shot} it={sel!} /> : sel?.kind === 'edge' && of ? <EdgePanel key={sel.id} sc={sc} it={sel} s={of} shot={shot} /> : obj ? <ObjectPanel key={obj.id} sc={sc} o={obj} /> : sel?.kind === 'point' ? <PointPanel sc={sc} it={sel} shot={shot} /> : sel?.kind === 'bow' && shot && bowsOf(shot).some((w) => sameEdge(w, sel.id.split('|')[0], sel.id.split('|')[1])) ? <BowPanel sc={sc} id={sel.id} shot={shot} /> : sel?.kind === 'measure' && sc.measures.some((m) => m.id === sel.id) ? <MeasurePanel key={sel.id} sc={sc} id={sel.id} /> : sel?.kind === 'angle' && sc.angles.some((a) => a.id === sel.id) ? <AnglePanel key={sel.id} sc={sc} id={sel.id} /> : shot ? <ShotPanel key={shot.id} sc={sc} s={shot} /> : null}
      <Todo sc={sc} shot={shot} />
      {view.shapes.length ? <section><h5>Marked</h5><div className="pc-list">{view.shapes.map((s) => { const i = rep.shapes.get(s.id)!, g = i.fit.size ? Math.max(...i.fit.values()) : null; return <button key={s.id} className={ids.has(s.id) ? 'on' : items.length < 2 && of?.id === s.id ? 'of' : ''} {...row('shape', s.id)}>{s.kind === 'cube' ? <L.Box style={{ color: hue(s) }} /> : <L.Square style={{ color: hue(s) }} />}<span>{s.name}</span><i>{i.size?.map((v) => v.toFixed(2)).join(' × ') ?? 'not solved'}</i><em className={`fit ${g === null ? 'none' : fitOf(g)}`} /></button>; })}</div></section> : null}
      {sc.measures.length ? <section><h5>Lengths</h5><div className="pc-list">{sc.measures.map((m) => { const s = sc.shapes.find((x) => x.pts.includes(m.a) && x.pts.includes(m.b)); return <button key={m.id} className={sel?.id === m.id ? 'on' : ''} {...row('measure', m.id)}><L.Ruler /><span>{s ? s.name : 'Between points'}</span><i>{(m.len ?? measured(sc, m.a, m.b))?.toFixed(2) ?? '?'} m</i>{m.len ? <L.Lock /> : null}</button>; })}</div></section> : null}
      {sc.objects.length ? <section><h5>Blocking</h5><div className="pc-list">{sc.objects.map((o) => <button key={o.id} className={`${ids.has(o.id) ? 'on' : ''} ${o.hidden ? 'off' : ''}`} {...row('object', o.id)}><b style={{ background: colorOf(o) }} /><span>{o.name}</span>{sc.objects.filter((x) => x.solid === o.solid).length > 1 ? <L.CopyPlus /> : null}</button>)}</div></section> : null}
    </div>
  );
};
