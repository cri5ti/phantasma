// The popups a text box shows while a `/skill` (at the start of a line) or an `@name` is being typed.
import * as L from 'lucide-react';
import React, { useState } from 'react';
import { imageUrl, plainText, stillOf } from '../../../core/plan';
import type { BoardItem } from '../../../core/types';
import { activeSkills, BUILTIN_HINT, BUILTINS, SCOPE_LABEL, slashAt } from '../../../core/skills';
import { openSkills, refreshSkills, useSkills } from './state';

interface Hit { key: string; insert: string; icon: React.ReactNode; name: string; hint: string; tag?: string; /** the tag is a page's name */ paged?: boolean }

/** a name offered after `@`: the card it stands for from here, the page it is on when that is another one, and whether
 *  several cards answer to it */
export interface AtOption { name: string; card?: BoardItem; page?: string; clash?: boolean }

export function useCompletion(ref: React.RefObject<HTMLTextAreaElement | null>, opts: { at?: AtOption[] } = {}) {
  const skills = useSkills();
  const [open, setOpen] = useState<{ k: '/' | '@'; typed: string } | null>(null);
  const [row, setRow] = useState(0);

  const sync = () => {
    const ta = ref.current;
    if (!ta) return;
    const before = ta.value.slice(0, ta.selectionStart);
    const slash = slashAt(before);
    const at = opts.at ? /(?<![\p{L}\p{N}_@])@((?:[^\s@#\[\]][^@\n#\[\]]{0,39})?)$/u.exec(before)?.[1] : undefined;
    const next = slash !== null ? { k: '/' as const, typed: slash } : at !== undefined ? { k: '@' as const, typed: at } : null;
    if (next?.k === '/' && open?.k !== '/') void refreshSkills();
    if (next?.typed !== open?.typed || next?.k !== open?.k) setRow(0);
    setOpen(next);
  };

  const q = open?.typed.toLowerCase() ?? '';
  const match = (name: string) => { const n = name.toLowerCase(); return n.startsWith(q) || (!/\s/.test(q) && n.includes(q)); };
  const hits: Hit[] = !open ? [] : open.k === '/'
    ? activeSkills(skills.list).filter((s) => match(s.name)).sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name)).slice(0, 9)
      .map((s) => ({ key: s.name, insert: `/${s.name} `, icon: s.error ? <L.TriangleAlert /> : s.scope === 'builtin' ? <L.Sparkles /> : <L.WandSparkles />, name: `/${s.name}`, hint: s.error ?? s.description, tag: SCOPE_LABEL[s.scope] }))
    : [
      ...(opts.at ?? []).filter((h) => match(h.name)).map((h): Hit => { const pic = h.card ? stillOf(h.card) : undefined; return { key: h.name, insert: `@${h.name} `, icon: pic ? <img src={imageUrl(pic)} alt="" /> : <L.StickyNote />, name: `@${h.name}`, hint: h.clash ? 'ambiguous: several cards have this name' : plainText(h.card?.text).replace(/\s+/g, ' ').slice(0, 28), tag: h.clash ? '⚠ ambiguous' : h.page, paged: !h.clash }; }),
      ...BUILTINS.filter((b) => match(b) && !(opts.at ?? []).some((h) => h.name.toLowerCase() === b)).map((b): Hit => ({ key: `@${b}`, insert: `@${b} `, icon: <L.Music />, name: `@${b}`, hint: BUILTIN_HINT[b] })),
    ].slice(0, 9);
  const at = Math.min(row, hits.length - 1);
  // a name typed out in full needs no popup: Enter must mean Enter again
  const done = hits.length === 1 && hits[0].name.slice(1).toLowerCase() === q && !!q;

  const pick = (h: Hit) => {
    const ta = ref.current;
    if (!ta || !open) return;
    const end = ta.selectionStart;
    ta.setRangeText(h.insert, end - open.typed.length - 1, end, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    setOpen(null);
  };

  /** true: the key was the popup's */
  const onKeyDown = (e: React.KeyboardEvent): boolean => {
    if (!open || done) return false;
    if (e.key === 'Escape') { e.preventDefault(); setOpen(null); return true; }
    if (!hits.length) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setRow((at + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length); return true; }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.nativeEvent.isComposing)) { e.preventDefault(); pick(hits[at]); return true; }
    return false;
  };

  const popup = open && !done && (hits.length || open.k === '/') ? (
    <div className="bc-pop sk-pop" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      {hits.map((h, i) => (
        <div key={h.key} className={`bc-pop-it ${i === at ? 'on' : ''}`} title={h.hint} onMouseEnter={() => setRow(i)} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); pick(h); }}>
          {h.icon}<b>{h.name}</b><i>{h.hint}</i>{h.tag ? <small className={h.paged ? 'paged' : undefined}>{h.tag}</small> : null}
        </div>
      ))}
      {open.k === '/' ? (
        <>
          {!hits.length ? <div className="bc-pop-none">{skills.error ? `skills not read: ${skills.error}` : `no skill like “${open.typed}”`}</div> : null}
          <div className="bc-pop-it sk-manage" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(null); openSkills(); }}><L.Settings2 /><i>manage skills…</i></div>
        </>
      ) : null}
    </div>
  ) : null;

  /** a skill is being picked: whichever it is, it uses a model */
  const picking = open?.k === '/' && !done && hits.length > 0;

  return { sync, close: () => setOpen(null), onKeyDown, popup, picking };
}
