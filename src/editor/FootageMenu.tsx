// Right-click on a footage thumbnail: send it to the Plan's default board — as a plain card, under a song section
// (the section heading card is created when missing), with an optional note.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { uid } from '../core/project';
import type { BoardItem } from '../core/types';
import { store, useStore } from './store';

const W = 210, GRID = 20, GAP = 20;
const snap = (v: number) => Math.round(v / GRID) * GRID;
/** rough card heights (cards not rendered yet) */
const estH = (b: BoardItem) => (b.kind === 'media' ? 190 + (b.text ? 18 : 0) : b.kind === 'section' ? 60 : 70 + Math.ceil((b.text ?? '').length / 34) * 15);

function footageCard(media: string, note: string, tags: string[], x: number, y: number): BoardItem {
  return { id: uid('b'), kind: 'media', media, text: note || media, tags, x, y };
}

/** new column to the right of everything on the board */
const nextColumn = (board: BoardItem[]) => (board.length ? snap(Math.max(...board.map((b) => b.x)) + W + GAP) : GRID);

export function addToBoard(media: string, note = '', tags: string[] = []) {
  store.editMain((d) => {
    const board = d.board as BoardItem[];
    d.board.push(footageCard(media, note, tags, nextColumn(board), GRID));
  });
}

/** Put the clip at the bottom of a section's column; the heading card is created when the section has none. */
export function addUnderSection(section: string, media: string, note = '', tags: string[] = []) {
  store.editMain((d) => {
    const board = d.board as BoardItem[];
    let head = board.find((b) => b.kind === 'section' && b.text?.trim().toLowerCase() === section.trim().toLowerCase());
    if (!head) {
      head = { id: uid('b'), kind: 'section', text: section, tags: [section], x: nextColumn(board), y: GRID };
      d.board.push(head);
    }
    const col = board.filter((b) => b !== head && Math.abs(b.x - head!.x) < W / 2 && b.y >= head!.y);
    const bottom = Math.max(head.y + estH(head), ...col.map((b) => b.y + estH(b)));
    // tag with the heading's own spelling so the section filter chip groups them
    d.board.push(footageCard(media, note, [...new Set([head.text ?? section, ...tags])], head.x, snap(bottom + GAP)));
  });
}

const placeOnTimeline = (id: string) => store.set({ mediaSel: id, placing: { kind: 'media', id }, mode: 'edit' });

export const FootageMenu: React.FC = () => {
  const m = useStore((s) => s.footMenu);
  const local = useStore((s) => !!s.footMenu && s.media.some((x) => x.id === s.footMenu!.media));
  const project = useStore((s) => s.project);
  const ref = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState('');
  const [tags, setTags] = useState('');
  const [custom, setCustom] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const close = () => store.set({ footMenu: null });

  useEffect(() => { setNote(''); setTags(''); setCustom(''); setDone(null); }, [m?.media, m?.x, m?.y]);
  useEffect(() => {
    if (!m) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('mousedown', h);
    window.addEventListener('keydown', k);
    return () => { window.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, [!!m]);

  // song sections in order: tempo map, lyric sections, then headings already on the board
  const sections = useMemo(() => {
    const out: string[] = [];
    const add = (s?: string) => { const v = s?.trim(); if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v); };
    project.tempo.forEach((s) => add(s.label));
    project.lyrics?.lines.forEach((l) => add(l.section));
    project.plan?.main?.board.filter((b) => b.kind === 'section').forEach((b) => add(b.text));
    return out;
  }, [project.tempo, project.lyrics, project.plan?.main?.board]);
  const onBoard = new Set(project.plan?.main?.board.filter((b) => b.kind === 'section').map((b) => b.text?.trim().toLowerCase()) ?? []);

  if (!m) return null;
  const r = m.media;
  const tagList = tags.split(',').map((t) => t.trim()).filter(Boolean);
  const ok = (msg: string) => { setDone(msg); setTimeout(close, 700); };
  const left = Math.min(m.x, window.innerWidth - 290), top = Math.max(8, Math.min(m.y, window.innerHeight - 470));

  return (
    <div className="popover ctxmenu footmenu" ref={ref} style={{ left, top, maxHeight: window.innerHeight - top - 8 }} onContextMenu={(e) => e.preventDefault()}>
      <div className="cat">footage {r} → Plan board</div>
      <textarea rows={2} value={note} autoFocus placeholder="note (optional) — e.g. “great light leak for the bridge”" onChange={(e) => setNote(e.target.value)} />
      <input value={tags} placeholder="tags, comma separated" onChange={(e) => setTags(e.target.value)} />
      <button onClick={() => { addToBoard(r, note, tagList); ok('added to the board'); }}><L.Plus /> Add as card</button>
      <div className="cat">Add under section</div>
      <div className="secgrid">
        {sections.map((s) => (
          <button key={s} onClick={() => { addUnderSection(s, r, note, tagList); ok(`added under “${s}”`); }} title={onBoard.has(s.toLowerCase()) ? `below the “${s}” column` : `creates a “${s}” heading on the board`}>
            {s}{onBoard.has(s.toLowerCase()) ? null : <> <L.Plus /></>}
          </button>
        ))}
      </div>
      <div className="row">
        <input value={custom} placeholder="other section…" onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && custom.trim()) { addUnderSection(custom, r, note, tagList); ok(`added under “${custom.trim()}”`); } }} />
        <button disabled={!custom.trim()} onClick={() => { addUnderSection(custom, r, note, tagList); ok(`added under “${custom.trim()}”`); }}>Add</button>
      </div>
      <div className="sep" />
      {local ? <button onClick={() => { close(); placeOnTimeline(r); }}><L.ArrowDownToLine /> Place on the timeline</button> : null}
      {done ? <div className="done"><L.Check /> {done}</div> : null}
    </div>
  );
};
