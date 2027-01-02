// What can be done with what is selected: the same in the right-click menu (Menu.tsx) and in the side panel. Something that cannot be done now is
// there with the reason, so one learns what it takes.
import * as L from 'lucide-react';
import React from 'react';
import { edgeOpen, openings, setSide, sideOf, tellsWay, unseen, waysOf, type Way } from '../../core/resolve/open';
import { act, addPointOn, addRules, COLORS, cornerPins, deleteSel, dropRules, duplicate, exists, freePoints, fromShape, HUES, joinPoints, lacking, lookThrough, nameOfItems, needing, newAngle, openSide, outIn, paint, pc, point, removeShot, sameRule, sayOut, shapeOfSel, splitPoint, type Item, type NewRule } from './state';
import { copyStill } from './still';
import { missedBy, posOf } from '../../core/resolve/report';
import { sightOf } from '../../core/resolve/pins';
import { cross, dot, isSquare, sub, unit } from '../../core/resolve/solve';
import { edgesOf, facePts, faceName, linesOf, ownPoints, type FaceRef, type PocScene, type Pt, type Shape, type Shot, type V3 } from '../../core/resolve/types';
import { pullEdge, pullFace } from './tools';

export interface Action { id: string; icon: React.ReactNode; name: string; help?: string; key?: string; /** why not now */ off?: string | null; /** it is so already: again takes it back */ on?: boolean; danger?: boolean; run: () => void;
  /** when there is a choice of sides: each of them, shown in the panes while it is pointed at */ picks?: { name: string; edge: Item; on: boolean; off?: string | null; run: () => void }[] }

const list = (n: string[]) => (n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}` : n[0] ?? '');
/** which way a face looks (null: not solved) */
export const looks = (sc: PocScene, ref: FaceRef, pos = posOf(sc)): V3 | null => { const q = facePts(sc, ref)?.map((p) => pos.get(p)); return q?.every(Boolean) ? unit(cross(sub(q[2]!, q[0]!), sub(q[3]!, q[1]!))) : null; };
const faceOfItem = (sc: PocScene, it: Item): FaceRef | null => it.face ?? (sc.shapes.find((s) => s.id === it.id)?.kind === 'plane' ? it.id : null);

/** why a face cannot be pulled out into a cuboid (null: it can) */
function noCuboid(sc: PocScene, s: Shape, ref: FaceRef | null, shot: Shot | null): string | null {
  if (!ref) return 'Pick one of its faces';
  const n = looks(sc, ref);
  if (!n) return 'Not solved yet';
  if (!sightOf(sc, s, shot?.id)) return 'It is not marked on a solved picture';
  if (openings(sc).has(s.id)) return `${s.name} runs on out of view: where it ends is not known. Extrude an object instead`;
  if (s.kind === 'plane' && s.skew) return `${s.name} has no right angles. Extrude an object instead`;
  return Math.abs(n[2]) > 0.985 || Math.abs(n[2]) < 0.05 ? null : 'A cuboid stands upright, and this face is tilted. Extrude an object instead';
}

/** faces that lie in one plane, or corners and sides that lie in that of a face: the first face says which */
function flat(sc: PocScene, items: Item[], pos: Map<string, V3>): Action {
  const faces = items.filter((x) => x.kind === 'shape'), refs = faces.map((x) => faceOfItem(sc, x)), none = faces.filter((_, i) => !refs[i]).map((x) => sc.shapes.find((s) => s.id === x.id)!.name), first = refs[0];
  const ways = refs.map((r) => (r ? looks(sc, r, pos) : null)), base = (first && facePts(sc, first)) || [], s = sc.shapes.find((x) => x.id === faces[0]?.id), rest = items.filter((x) => x.kind !== 'shape').map((x) => ({ x, ps: x.id.split('|') })), out = rest.filter(({ ps }) => !ps.every((p) => base.includes(p)));
  const told: NewRule[] = first && !none.length ? [...refs.slice(1).map((b): NewRule => ({ kind: 'flat', a: first, b: b! })), ...out.map(({ ps }): NewRule => ({ kind: 'flat', a: first, b: ps }))] : [], had = told.map((n) => (sc.rules ?? []).find((r) => sameRule(r, n))), on = told.length > 0 && had.every(Boolean);
  const name = (x: Item) => nameOfItems(sc, [x]), own = out.find(({ ps }) => ps.every((p) => s?.pts.includes(p))), dir = (ps: string[]) => { const [a, b] = ps.map((p) => pos.get(p)); return a && b ? unit(sub(b, a)) : null; };
  const apart = ways.slice(1).map((w) => (ways[0] && w ? (Math.acos(Math.min(1, Math.abs(dot(ways[0], w)))) * 180) / Math.PI : 0)).find((d) => d > 37), across = out.find(({ ps }) => { const d = ps.length > 1 && ways[0] ? dir(ps) : null; return d && Math.abs(dot(d, ways[0]!)) > 0.6; });
  const off = !faces.length ? 'Shift-click a face too: they will lie in its plane' : items.length < 2 ? 'Shift-click another face, a side or a corner too' : none.length ? `Pick a face of ${list(none)}: click it, then Shift-click the others`
    : ways.some((w) => !w) || out.some(({ ps }) => ps.some((p) => !pos.has(p))) ? 'Not solved yet' : apart ? `They face different ways, ${apart.toFixed(0)}° apart` // (that far off, it is another face that was meant)
    : !told.length ? `${rest.length > 1 ? 'They are' : 'It is'} part of that face already` : own ? `${name(own.x)} is of the same shape` : across ? `${name(across.x)} runs through that plane, not along it` : null;
  return {
    id: 'flat', icon: <L.AlignHorizontalJustifyCenter />, name: 'Make coplanar', on, off: on ? null : off,
    help: off && !on ? undefined : faces.length > 1 ? `They lie in one plane: that of ${faceName(sc, first!)}` : `${rest.length > 1 ? 'They lie' : `${name(rest[0].x)} lies`} in the plane of ${faceName(sc, first!)}, on the face or past its edges`,
    run: () => (on ? dropRules(had.map((r) => r!.id)) : addRules('Make coplanar', told)),
  };
}

/** a point on a side, where it was clicked or in its middle */
const newPoint = (sc: PocScene, s: Shape, a: string, b: string, at?: V3, m?: Pt): Action => ({
  id: 'dot', icon: <L.CircleDot />, name: at || m ? 'Add a point here' : 'Add a point on it', help: `It stays on this side: drag it along. Mark it on the other pictures too, and it ties them together${at || m ? '' : '. It starts in the middle'}`,
  off: edgeOpen(openings(sc), s, s.pts.indexOf(a), s.pts.indexOf(b)) ? 'This side is out of view' : null, run: () => addPointOn(a, b, { at, m }),
});
/** points and a side that they are on, or a point that is on several sides: a corner of another shape, or a point that was put somewhere */
function onSide(sc: PocScene, items: Item[]): Action {
  const ps = items.filter((x) => x.kind === 'point'), es = items.filter((x) => x.kind === 'edge'), ends = (x: Item) => x.id.split('|') as [string, string], name = (x: Item) => nameOfItems(sc, [x]), own = ownPoints(sc);
  const pairs = es.flatMap((e) => ps.map((p) => ({ p, e, n: { kind: 'on', a: ends(e), b: p.id } as NewRule }))), had = pairs.map(({ n }) => (sc.rules ?? []).find((r) => sameRule(r, n))), on = had.every(Boolean), open = openings(sc);
  const one = (q: string[]) => sc.shapes.find((s) => q.every((p) => s.pts.includes(p))), end = pairs.find(({ p, e }) => ends(e).includes(p.id)), self = pairs.find(({ p, e }) => one([p.id, ...ends(e)]));
  const other = pairs.map(({ p, e }) => linesOf(sc, p.id).map((l) => (same(l, ends(e)) ? null : one([...l, ...ends(e)]))).find(Boolean)).find(Boolean), gone = es.find((e) => { const s = shapeOfSel(sc, e)!, [a, b] = ends(e); return edgeOpen(open, s, s.pts.indexOf(a), s.pts.indexOf(b)); });
  const off = on ? (ps.some((p) => own.includes(p.id) && linesOf(sc, p.id).length < 2) ? 'It was put on this side: delete the point instead' : null) : es.length > 1 && ps.length > 1 ? 'That takes one side, or one point' : end ? `${name(end.p)} is an end of that side` : self ? `${name(self.p)} is of the same shape` : other ? `It is on another side of ${other.name}` : gone ? `${name(gone)} is out of view` : null;
  return {
    id: 'on', icon: <L.GitCommitHorizontal />, name: 'Make coincident', on, off, help: ps.length > 1 ? `They lie on the line of ${name(es[0])}, on the side or past its ends` : `${name(ps[0])} lies on ${es.length > 1 ? 'the lines of these sides' : `the line of ${name(es[0])}`}, on the side or past its ends`,
    run: () => (on ? dropRules(had.map((r) => r!.id)) : addRules('Make coincident', pairs.map((q) => q.n))),
  };
}

/** the actions for what is selected. `at`, `n`: the place of the click on it, in the scene; `m`: on the open picture */
export function actionsFor(sc: PocScene, shot: Shot | null, all: Item[], at?: V3, n?: V3, m?: Pt): Action[] {
  const items = all.filter((x) => exists(sc, x)), it = items[items.length - 1], many = items.length > 1, kinds = new Set(items.map((x) => x.kind));
  if (!it) return [];
  const out: Action[] = [], pos = posOf(sc);
  if (kinds.size > 1) {
    // a face with corners and sides. Those were picked for what can be said of them: what goes is the whole shapes
    const whole = items.filter((x) => x.kind === 'shape' || x.kind === 'object');
    if (items.every((x) => x.kind === 'point' || x.kind === 'edge')) out.push(onSide(sc, items));
    else if (items.every((x) => x.kind === 'shape' || x.kind === 'point' || x.kind === 'edge')) out.push(flat(sc, items, pos));
    if (whole.length) out.push({ id: 'delete', icon: <L.Trash2 />, name: whole.length > 1 ? `Delete all ${whole.length}` : `Delete ${nameOfItems(sc, [{ ...whole[0], face: undefined }])}`, key: 'Del', danger: true, run: deleteSel });
    return out;
  }
  if (kinds.size === 1 && it.kind === 'point') {
    const ps = items.map((x) => x.id), marked = (h: Shot) => ps.some((p) => h.marks[p]), here = !!shot && marked(shot), away = sc.shots.some((h) => h.id !== shot?.id && marked(h)), put = cornerPins(sc).some((g) => ps.includes(g.p));
    const short = (every: boolean) => { const q = needing(sc, ps, shot?.id, every); return q.length ? `${list(q.map((s) => s.name))} ${q.length > 1 ? 'need' : 'needs'} ${q[0].kind === 'cube' || q[0].skew ? 'four' : 'three'} marked corners` : null; };
    const own = ownPoints(sc).filter((p) => ps.includes(p)), them = many ? 'them' : 'it', free = { icon: <L.LocateOff />, help: `Clears where ${many ? 'they were' : 'it was'} put by hand: the rest of the scene says where ${many ? 'they are' : 'it is'}` };
    if (many) {
      const one = sc.shapes.find((s) => s.pts.filter((p) => ps.includes(p)).length > 1);
      out.push({ id: 'join', icon: <L.Merge />, name: `Join ${ps.length === 2 ? 'them' : `all ${ps.length}`} into one corner`, help: 'Where the last one you picked is, on every picture. Then they move as one', off: one ? `Two of them are corners of ${one.name}` : null, run: () => joinPoints(ps.slice(0, -1), it.id) });
    }
    if (here && !own.length) {
      const h = shot!, mine = ps.filter((p) => h.marks[p]), now = (p: string) => h.out?.[p], ways = new Map(mine.map((p) => [p, waysOf(sc, h, p, mine.filter((q) => q !== p))]));
      const side = (p: string, w: Way, whole = false) => `${whole ? `${w.s.name}, side ` : ''}${w.i + 1}–${w.j + 1}`, wayOf = (p: string) => { const l = ways.get(p)!; return l.find((w) => w.to === now(p)) ?? l[0]; };
      const said = (to: Record<string, string>) => { const q = lacking(sc, (d) => { outIn(d, h.id, to); if (mine.some((p) => to[p] && !tellsWay(d.shots.find((x) => x.id === h.id)!, p, to[p]))) d.shots = []; }); return q.length ? `${list(q.map((s) => s.name))} ${q.length > 1 ? 'need' : 'needs'} at least one side that is seen` : null; };
      const all = (f: (p: string) => string | null) => Object.fromEntries(mine.map((p) => [p, f(p)])), name = many ? 'Points out of view' : 'Point out of view', blind = mine.some((p) => !ways.get(p)!.length), along = mine.every((p) => now(p)), nowhere = mine.every((p) => now(p) === '');
      const l = ways.get(mine[0])!, shapes = new Set(l.map((w) => w.s.id)), to = blind ? null : (all((p) => wayOf(p).to) as Record<string, string>);
      out.push({
        id: 'along', icon: <L.MoveRight />, name: `${name} – along direction`, on: along,
        help: !to ? undefined : many ? `Their marks say which way the sides run, not where they end: ${mine.map((p) => side(p, wayOf(p), true)).join('; ')}` : `Its mark lies on ${side(mine[0], wayOf(mine[0]), true)}: it says which way that side runs, not where it ends`,
        off: along ? null : !to ? `The sides ${many ? 'they' : 'it'} could be along lead to points out of view too` : said(to), run: () => sayOut(along ? all(() => null) : to!),
        picks: !many && l.length > 1 ? l.map((w) => ({ name: side(mine[0], w, shapes.size > 1), edge: { kind: 'edge' as const, id: `${mine[0]}|${w.to}`, of: w.s.id }, on: now(mine[0]) === w.to, off: said({ [mine[0]]: w.to }), run: () => sayOut({ [mine[0]]: now(mine[0]) === w.to ? null : w.to }) })) : undefined,
      });
      out.push({ id: 'nowhere', icon: <L.CircleDashed />, name: `${name} – no direction`, on: nowhere, help: `${many ? 'Their marks say' : 'Its mark says'} nothing: the rest of the scene says where ${many ? 'they are' : 'it is'}`, off: nowhere ? null : said(all(() => '') as Record<string, string>), run: () => sayOut(all(() => (nowhere ? null : ''))) });
    }
    if (here || !away) out.push({ id: 'free', ...free, name: `Let the scene place ${them}${away ? ' here' : ''}`, key: many || own.length ? undefined : 'Del', off: !here && !put ? 'Not marked: the scene places it already' : here ? short(!away) : null, run: () => freePoints(ps, false) });
    if (away) out.push({ id: 'free-all', ...free, name: `Let the scene place ${them} on all pictures`, off: short(true), run: () => freePoints(ps, true) });
    if (here) { const loose = ps.every((p) => shot!.loose?.includes(p) || !shot!.marks[p]); out.push({ id: 'loose', icon: loose ? <L.Eye /> : <L.EyeOff />, name: loose ? `Use ${many ? 'their marks' : 'its mark'} again` : `Ignore ${many ? 'their marks' : 'its mark'} on this picture`, help: 'The mark stays where it is, and does not count', run: () => act(loose ? 'Use a mark again' : 'Ignore a mark', (d) => { const x = d.shots.find((q) => q.id === shot!.id)!; x.loose = loose ? x.loose!.filter((p) => !ps.includes(p)) : [...new Set([...(x.loose ?? []), ...ps.filter((p) => x.marks[p])])]; }, { solve: 'warm' }) }); }
    if (!many) {
      const mine = sc.shapes.filter((s) => s.pts.includes(it.id)), first = shapeOfSel(sc, it);
      if (mine.length > 1) out.push({ id: 'split', icon: <L.Split />, name: `Split apart (${mine.map((s) => s.name).join(' | ')})`, help: `One corner for each: they lie on each other until you move one. The one of ${first?.name} stays selected`, run: () => splitPoint(it.id, first?.id) });
    }
    if (own.length === ps.length) out.push({ id: 'delete', icon: <L.Trash2 />, name: many ? `Delete all ${ps.length}` : 'Delete the point', help: 'On every picture, with what was measured to it', key: 'Del', danger: true, run: deleteSel });
    return out;
  }
  if (kinds.size === 1 && it.kind === 'edge') {
    const ends = (x: Item) => x.id.split('|') as [string, string], of = items.map((x) => shapeOfSel(sc, x)!), way = (x: Item) => { const [a, b] = ends(x).map((p) => pos.get(p)); return a && b ? unit(sub(b, a)) : null; };
    if (!many) {
      const s = of[0], [a, b] = ends(it), k = sideOf(s, a, b), open = unseen(sc, a, b), [i, j] = [s.pts.indexOf(a), s.pts.indexOf(b)];
      out.push({ id: 'plane', icon: <L.SquareArrowUpRight />, name: 'Extrude a plane', help: 'Pull it out with the pointer: a plane that shares this side. Up, down or to a side, whichever way you go', off: !way(it) ? 'Not solved yet' : edgeOpen(openings(sc), s, i, j) ? 'This side is out of view: there is no edge to pull' : !sightOf(sc, s, shot?.id) ? 'It is not marked on a solved picture' : null, run: () => pullEdge({ ...it, of: s.id }, at) });
      out.push(newPoint(sc, s, a, b, at, m));
      if (k >= 0) out.push({ id: 'open', icon: <L.Unplug />, name: 'Open side', help: 'Both its corners are out of view: the plane runs on past it, and it does not count as an edge', on: open, off: !open && lacking(sc, (d) => setSide(d, s, k, true)).length ? 'One side at least has to be seen' : null, run: () => openSide(s.id, k) });
      return out;
    }
    const [x, y] = items, rule = (kind: 'square' | 'along'): Action => {
      const pairs = kind === 'square' ? [[x, y]] : items.slice(1).map((q) => [x, q]), had = pairs.map(([p, q]) => (sc.rules ?? []).find((r) => r.kind === kind && ((same(r.a, ends(p)) && same(r.b, ends(q))) || (same(r.a, ends(q)) && same(r.b, ends(p)))))), on = had.every(Boolean);
      const fixed = pairs.every(([p, q]) => { const s = shapeOfSel(sc, p)!, t = shapeOfSel(sc, q)!, u = way(p), w = way(q), c = u && w ? Math.abs(dot(u, w)) : null, so = c !== null && (kind === 'square' ? c < 0.002 : c > 0.99999); return so && ((isSquare(s) && isSquare(t)) || (s.id === t.id && !(s.kind === 'plane' && s.skew))); });
      // (a rectangle's own sides are what they are)
      const own = pairs.some(([p, q]) => { const s = shapeOfSel(sc, p)!, u = way(p), w = way(q); return s.id === shapeOfSel(sc, q)!.id && !(s.kind === 'plane' && s.skew) && !!u && !!w && Math.abs(dot(u, w)) > 0.5 === (kind === 'square'); });
      return { id: kind, icon: kind === 'square' ? <L.CornerDownRight /> : <L.Equal />, name: kind === 'square' ? 'Make perpendicular' : 'Make parallel', on, off: on ? null : kind === 'square' && items.length > 2 ? 'That takes two sides'  : fixed ? 'They already are' : own ? `They are sides of one shape, ${kind === 'square' ? 'and run alike' : 'at right angles'}` : null, help: kind === 'square' ? 'The two sides are at right angles in the scene' : 'They run the same way in the scene', run: () => (on ? dropRules(had.map((r) => r!.id)) : addRules(kind === 'square' ? 'Make perpendicular' : 'Make parallel', pairs.map(([p, q]): NewRule => ({ kind, a: ends(p), b: ends(q) })))) };
    };
    return [rule('square'), rule('along')];
  }
  if (kinds.size === 1 && it.kind === 'shape') {
    if (!many) {
      const s = sc.shapes.find((q) => q.id === it.id)!, ref = faceOfItem(sc, it), no = noCuboid(sc, s, ref, shot), what = s.kind === 'cube' && ref ? `its ${faceName(sc, ref).split(', ').pop()}` : 'it', f = { ...it, ...(ref ? { face: ref } : {}) };
      out.push({ id: 'cuboid', icon: <L.Box />, name: 'Extrude a cuboid', help: `Pull ${what} out with the pointer: a marked cuboid that shares its four corners`, off: no, run: () => pullFace('cuboid', f, at, n) });
      out.push({ id: 'object', icon: <L.PackagePlus />, name: 'Extrude an object', help: `Pull ${what} out into an object: it stands free, to move, turn and copy`, off: ref ? (looks(sc, ref) ? null : 'Not solved yet') : 'Pick one of its faces', run: () => pullFace('object', f, at, n) });
      out.push({ id: 'make', icon: <L.Package />, name: 'Make an object', key: '⌘D', help: 'It becomes a box (or a slab) of the same size and place', off: looks(sc, ref ?? `${s.id}#0`) ? null : 'Not solved yet', run: () => fromShape(s.id) });
    }
    out.push(flat(sc, items, pos));
  }
  if (kinds.size === 1 && it.kind === 'angle' && !many) {
    const a = sc.angles.find((x) => x.id === it.id)!, through = pc.get().through === it.id;
    out.push({ id: 'through', icon: <L.Eye />, name: 'Look through it', on: through, run: () => lookThrough(through ? null : it.id) }, { id: 'still', icon: <L.ClipboardCopy />, name: 'Copy picture', help: 'What this camera sees, as a picture on the clipboard', run: () => void copyStill(sc, shot, a) });
  }
  if (it.kind === 'measure' && !many) {
    // (it lies over the side it is the length of)
    const l = sc.measures.find((x) => x.id === it.id)!, s = sc.shapes.find((x) => edgesOf(x).some(([i, j]) => same([x.pts[i], x.pts[j]], [l.a, l.b])));
    if (s) out.push(newPoint(sc, s, l.a, l.b, at, m));
  }
  if (it.kind === 'shot') {
    if (many) return [];
    const h = sc.shots.find((x) => x.id === it.id)!, key = `shot:${h.id}`, through = pc.get().through === key, off = h.cam ? null : 'Its camera is not worked out yet';
    return [
      { id: 'through', icon: <L.Eye />, name: 'Look through its camera', on: through, off, run: () => lookThrough(through ? null : key) },
      { id: 'adjust', icon: <L.Move3d />, name: 'Adjust its camera by hand', key: 'C', off, run: () => pc.set({ shot: h.id, sel: null, tool: 'camera', panes: pc.get().panes === 'scene' ? 'both' : pc.get().panes }) },
      { id: 'own', icon: <L.Copy />, name: 'New camera from it', help: 'A camera of your own that starts where this picture was taken from', off, run: () => newAngle(h.cam) },
      { id: 'remove', icon: <L.Trash2 />, name: 'Delete, with its picture', help: 'The picture and its marks leave this scene. The file stays', danger: true, run: () => { pc.set({ sel: null }); removeShot(h.id); } },
    ];
  }
  if (kinds.size === 1 && it.kind === 'object') {
    if (!many) {
      if (at && n) out.push({ id: 'object', icon: <L.PackagePlus />, name: 'Extrude an object', help: 'Pull this face out into an object of its own', run: () => pullFace('object', it, at, n) });
      out.push({ id: 'copy', icon: <L.Copy />, name: 'Copy', key: '⌘D', run: () => duplicate(false) }, { id: 'instance', icon: <L.CopyPlus />, name: 'Instance', key: '⇧⌘D', help: 'Another one of the same shape: changing the shape changes them all', run: () => duplicate(true) });
    }
    const hid = items.every((x) => sc.objects.find((o) => o.id === x.id)?.hidden);
    out.push({ id: 'hide', icon: hid ? <L.Eye /> : <L.EyeOff />, name: hid ? 'Show' : 'Hide', run: () => act(hid ? 'Show' : 'Hide', (d) => { for (const o of d.objects) if (items.some((x) => x.id === o.id)) { if (hid) delete o.hidden; else o.hidden = true; } }) });
  }
  out.push({ id: 'delete', icon: <L.Trash2 />, name: many ? `Delete all ${items.length}` : it.kind === 'bow' ? 'Let the line go' : 'Delete', key: 'Del', danger: true, run: deleteSel });
  return out;
}
const same = (a: readonly string[], b: readonly string[]) => (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);

/** the sides an action can be about, when there is a choice */
export const Picks: React.FC<{ a: Action; done?: () => void }> = ({ a, done }) => (
  <div className="pc-picks">
    <span>along</span>{a.picks!.map((k) => <button key={k.edge.id} className={k.on ? 'on' : ''} aria-pressed={k.on} disabled={!!k.off && !k.on} title={k.off ?? 'the side its mark lies on'} onPointerEnter={() => point(k.edge)} onPointerLeave={() => point(null)} onClick={() => { done?.(); k.run(); }}>{k.name}</button>)}
  </div>
);

/** colours for the shapes and objects among them (null: there are none) */
export const Swatches: React.FC<{ sc: PocScene; items: Item[]; done?: () => void }> = ({ sc, items, done }) => {
  const own = items.filter((x) => x.kind === 'shape' || x.kind === 'object');
  if (!own.length || own.length < items.length) return null;
  const now = new Set(own.map((x) => (x.kind === 'shape' ? sc.shapes.find((s) => s.id === x.id)?.color : sc.objects.find((o) => o.id === x.id)?.color))), one = now.size === 1 ? [...now][0] : undefined;
  return (
    <div className="pc-hues" role="group" aria-label="Colour">
      <button className={now.size === 1 && !one ? 'on none' : 'none'} title="the automatic colour: a different one for each, seen while no picture lies on the surfaces" onClick={() => { paint(own, null); done?.(); }}><L.Ban /></button>
      {(own.some((x) => x.kind === 'shape') ? HUES : COLORS).map((c) => <button key={c} className={one === c ? 'on' : ''} style={{ background: c }} title={c} onClick={() => { paint(own, c); done?.(); }} />)}
      <input type="color" title="another colour" value={one ?? '#8a90a0'} onChange={(e) => paint(own, e.target.value)} />
    </div>
  );
};
