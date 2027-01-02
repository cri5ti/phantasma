// The index of the story: the Outline's "Story" group opened as a page — every chapter with where it starts and how long it lasts,
// each unfolding into its scenes, with a bar along the whole running time. Only timings: no text. Click a chapter or a scene to
// open it in the script. The times are the storyboard's once there is one, else the estimate at the chosen pace (shown as ≈).
import * as L from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { chapterSpans, clock, type Layout } from '../../core/storyboard';
import { buildTree, type Row } from './Outline';

interface Item { row: Row; kids: Item[] }
interface Timing { start: number; dur: number }

const KEY = 'mv.script.index.open';
const read = (): string[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };

const items = (rows: Row[]): Item[] => {
  const walk = (n: ReturnType<typeof buildTree>[number]): Item => ({ row: n.row, kids: n.kids.map(walk) });
  return buildTree(rows).filter((n) => n.row.kind !== 'preface').map(walk);
};
const scenesIn = (it: Item): number => it.kids.reduce((a, k) => a + (k.row.kind === 'scene' ? 1 : scenesIn(k)), 0);

export const IndexView: React.FC<{
  rows: Row[];
  layout: Layout | null;
  /** the times are the estimate, not a storyboard's */
  estimated: boolean;
  colorOfPlace: (name: string) => string;
  /** open a chapter or a scene in the script */
  open: (id: string) => void;
  onClose: () => void;
}> = ({ rows, layout, estimated, colorOfPlace, open, onClose }) => {
  const [unfolded, setUnfolded] = useState<string[]>(read);
  const save = (n: string[]) => { setUnfolded(n); try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* ignore */ } };
  const tree = useMemo(() => items(rows), [rows]);
  const lay = useMemo(() => {
    const m = new Map<string, Timing>();
    if (!layout) return m;
    const spans = new Map(chapterSpans(layout).map((c) => [c.node, c]));
    for (const s of layout.scenes) {
      const c = spans.get(s.scene.node);
      m.set(s.scene.node, c ? { start: c.start, dur: c.end - c.start } : { start: s.start, dur: s.dur });
    }
    return m;
  }, [layout]);
  const total = Math.max(1, layout?.total ?? 0);
  const nChapters = rows.filter((r) => r.kind === 'chapter').length;
  const nScenes = rows.filter((r) => r.kind === 'scene').length;
  const longest = useMemo(() => Math.max(0, ...rows.filter((r) => r.kind === 'scene').map((r) => lay.get(r.id)?.dur ?? 0)), [rows, lay]);
  const flip = (id: string) => save(unfolded.includes(id) ? unfolded.filter((x) => x !== id) : [...unfolded, id]);
  const mark = estimated ? '≈ ' : '';

  /** one row: a chapter (unfolds into what is under it) or a scene */
  const line = (it: Item, depth: number): React.ReactNode => {
    const r = it.row;
    const t = lay.get(r.id);
    const chapter = r.kind === 'chapter';
    const isOpen = unfolded.includes(r.id);
    return (
      <React.Fragment key={r.id}>
        <div className={`sc-ix-row k-${r.kind}`} style={{ ['--sc' as string]: r.place !== undefined ? colorOfPlace(r.place) : 'var(--accent)' }}>
          <span className="sc-ix-name" style={{ paddingLeft: 8 + depth * 18 }}>
            {it.kids.length
              ? <button className="sc-ix-tw" onClick={() => flip(r.id)} title={isOpen ? 'fold' : 'unfold: its scenes'}>{isOpen ? <L.ChevronDown /> : <L.ChevronRight />}</button>
              : <span className="sc-ix-tw" />}
            <button className="sc-ix-t" onClick={() => open(r.id)} title={chapter ? 'open this chapter in the script' : 'open this scene in the script'}>{r.title || '(untitled)'}</button>
            {chapter ? <small>{scenesIn(it)} {scenesIn(it) === 1 ? 'scene' : 'scenes'}</small> : null}
          </span>
          <span className="sc-ix-at">{t ? `${mark}${clock(t.start)}` : '-'}</span>
          <b className="sc-ix-dur">{t ? `${mark}${clock(t.dur)}` : '-'}</b>
          <span className="sc-ix-pc">{t && layout?.total ? `${Math.round((t.dur / total) * 100)}%` : ''}</span>
          <span className="sc-ix-bar" title={t ? `from ${clock(t.start)} to ${clock(t.start + t.dur)}` : undefined}>
            {t ? <i style={{ left: `${(t.start / total) * 100}%`, width: `max(2px, ${(t.dur / total) * 100}%)` }} /> : null}
          </span>
        </div>
        {isOpen ? it.kids.map((k) => line(k, depth + 1)) : null}
      </React.Fragment>
    );
  };

  const ids = rows.filter((r) => r.kind === 'chapter').map((r) => r.id);
  return (
    <div className="sc-page sc-ix">
      <div className="sc-pg-head">
        <button className="sc-hb" onClick={onClose} title="back to the script"><L.ArrowLeft /> Script</button>
        <L.ListTree className="sc-pg-ic" />
        <span className="sc-pg-kind">Story</span>
        <span className="sc-ix-sum">
          <b>{mark}{clock(layout?.total ?? 0)}</b> · {nChapters} {nChapters === 1 ? 'chapter' : 'chapters'} · {nScenes} {nScenes === 1 ? 'scene' : 'scenes'}
          {longest ? <> · longest scene {mark}{clock(longest)}</> : null}
        </span>
        <span className="sc-grow" />
        <small className="sc-pg-use" title={estimated ? 'no storyboard yet: the times are the script\'s estimate at the pace set in Time' : 'the times are the storyboard\'s'}>{estimated ? 'estimated at the speech pace' : 'the storyboard\'s times'}</small>
        <button className="sc-hb" onClick={() => save(ids)} title="unfold every chapter into its scenes"><L.ChevronsUpDown /> Unfold all</button>
        <button className="sc-hb" onClick={() => save([])} title="fold every chapter"><L.ChevronsDownUp /> Fold all</button>
      </div>
      <div className="sc-ix-body">
        {tree.length ? (
          <div className="sc-ix-list">
            <div className="sc-ix-row sc-ix-h">
              <span className="sc-ix-name">Chapter / scene</span><span className="sc-ix-at">starts</span><span className="sc-ix-dur">lasts</span><span className="sc-ix-pc">of all</span><span className="sc-ix-bar">along the story, 0:00 – {clock(total)}</span>
            </div>
            {tree.map((it) => line(it, 0))}
          </div>
        ) : <div className="sc-o-none">nothing to list yet: write a chapter (# title) or a scene (INT. / EXT.)</div>}
      </div>
    </div>
  );
};
