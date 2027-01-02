// On a card: what an AI did to it since the person looked (news.ts). A strip says what and why; a correction to its words is shown where it was
// made, words taken out and words put in; a text written anew shows the new one, with the one before a click away.
import * as L from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { metaText, type CardNews } from '../../core/boardNews';
import { diffText, REWRITE, shortDiff } from '../../core/textDiff';
import { plainText } from '../../core/plan';
import type { BoardItem } from '../../core/types';

/** texts of up to this many words show all of themselves around a change */
const WHOLE = 110;
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

/** the strip at the top of the card. Over a picture it is only a small label */
export const NewsStrip: React.FC<{ n: CardNews; over?: boolean }> = ({ n, over }) => {
  const what = n.what === 'added' ? 'new' : n.what === 'result' ? 'new result' : n.was?.text !== undefined ? 'changed' : n.was?.title !== undefined ? 'renamed' : n.pics ? 'new picture' : 'changed';
  return (
    <div className={`bn-strip ${over ? 'over' : ''}`} title={`${n.what === 'changed' ? 'changed' : 'added'} by the AI, ${new Date(n.at).toLocaleString()}${n.why ? `: ${n.why}` : ''} · it counts as seen once you click the card and leave it again (N: the next one)`}>
      <i />{what}{n.why && !over ? <span>{n.why}</span> : null}
    </div>
  );
};

/** the title and the fields of the card that changed */
export const NewsFields: React.FC<{ n: CardNews; b: BoardItem }> = ({ n, b }) => {
  const rows: [string, string | undefined, string | undefined][] = [];
  if (n.was?.title) rows.push(['was called', n.was.title, undefined]);
  if (n.was?.meta !== undefined) {
    const read = (t: string) => new Map(t.split('\n').filter(Boolean).map((l) => { const i = l.indexOf(': '); return [l.slice(0, i), l.slice(i + 2)] as const; }));
    const was = read(n.was.meta), now = read(metaText(b));
    for (const k of new Set([...was.keys(), ...now.keys()])) if (was.get(k) !== now.get(k)) rows.push([k, was.get(k), now.get(k)]);
  }
  if (!rows.length) return null;
  return <div className="bn-fields">{rows.slice(0, 6).map(([k, a, z]) => <div key={k}><b>{k}</b> {a ? <del>{a}</del> : null} {z ? <ins>{z}</ins> : null}</div>)}{rows.length > 6 ? <div>… {rows.length - 6} more</div> : null}</div>;
};

/** the words of a card that were changed; `children`: the words as they are now */
export const NewsText: React.FC<{ n: CardNews; b: BoardItem; children: React.ReactNode }> = ({ n, b, children }) => {
  const was = n.was?.text, now = plainText(b.text).trim();
  const d = useMemo(() => (was ? diffText(was, now) : null), [was, now]);
  const [other, setOther] = useState(false);
  if (!d || was === undefined) return <>{children}</>;
  const anew = d.alike < REWRITE;
  const flip = (label: string) => <button className="bn-flip" onMouseDown={stop} onDoubleClick={stop} onClick={(e) => { stop(e); setOther(!other); }}>{anew ? <L.History /> : <L.WholeWord />}{label}</button>;
  if (anew) return <>{other ? <div className="bc-text bn-was">{was}</div> : children}{flip(other ? 'the new text' : 'written anew: see the text before')}</>;
  if (other) return <>{children}{flip('show the changes')}</>;
  const segs = now.split(/\s+/).length > WHOLE ? shortDiff(d.segs) : d.segs;
  return <><div className="bc-text bn-diff">{segs.map((s, i) => (s.t === 'same' ? <span key={i}>{s.v}</span> : s.t === 'add' ? <ins key={i}>{s.v}</ins> : <del key={i}>{s.v}</del>))}</div>{flip('the whole text')}</>;
};
