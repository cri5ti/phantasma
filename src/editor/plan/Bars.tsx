// The canvas' toolbars: the selection bar (tag, link, combine, send to another board, AI on the selection),
// the "clean up" menu (arrange / remove) and the "add card" menu.
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { isBlock, isBox, plainText, reading, sectionOfRef } from '../../core/plan';
import { store } from '../store';
import { refKey } from '../../core/storyboard';
import type { BoardItem } from '../../core/types';
import { sb } from '../storyActions';
import { cardImages, cardTags } from '../../core/plan';

export const isTextCard = (b: BoardItem) => !['stock', 'media', 'group', 'ref', 'frame'].includes(b.kind);

/** identity used for duplicate detection */
const dupKey = (b: BoardItem) =>
  isBox(b) ? `g:${b.id}` : b.kind === 'ref' ? `r:${b.ref?.board}:${b.ref?.id}` : b.stock ? `s:${refKey(b.stock)}` : b.kind === 'media' ? `m:${b.media}` : b.image ? `i:${b.image}` : `${cardImages(b).join('|')}${plainText(b.text).toLowerCase().replace(/\s+/g, ' ')}`;

export interface AiPreset { label: string; mode: string; prompt: string; replace: boolean; hint?: string }
export const AI_PRESETS: AiPreset[] = [
  { label: 'Split', mode: 'split', prompt: 'Split these cards into separate, atomic ideas — one concrete visual idea per card. Keep every distinct thought; drop filler.', replace: true },
  { label: 'Merge', mode: 'merge', prompt: 'Merge these cards into one strong, coherent idea (two at most if they really pull in different directions). Keep the best specifics.', replace: true },
  { label: 'Shot list', mode: 'shotlist', replace: false, hint: 'one card per clip', prompt: 'Turn these cards into a shot list for an AI video model. Each card is ONE clip of 3-6 seconds with no cuts inside: the subject, the action (one or two concrete sentences), the setting and light. Put the lens / camera movement at the end as "Camera: …". Keep recurring characters and places described identically every time they appear.' },
  { label: 'Video prompts', mode: 'prompts', replace: false, hint: 'one model-ready prompt per card', prompt: 'For each card write ONE prompt for an AI video model: a single paragraph, present tense, concrete and visual (subject, action, setting, light, colour, lens / camera move, style). No abstractions, no cuts, no lyrics, no quotes. The card text = the prompt.' },
  { label: 'Character sheets', mode: 'characters', replace: false, hint: 'fixed looks to paste into every prompt', prompt: 'For each person or creature in these cards write a character card with a precise, repeatable look: age, build, face, hair, wardrobe, props, distinguishing details — one paragraph that can be pasted into any image or video prompt to keep them consistent. Use the character\'s name as the first words of the text.' },
  { label: 'Locations', mode: 'locations', replace: false, hint: 'places with light and mood', prompt: 'For each place in these cards write a location card for an AI image / video model: architecture, materials, time of day, light direction and colour, weather, props, depth cues — one paragraph. Start with the place\'s name.' },
  { label: 'Make search queries', mode: 'queries', prompt: 'For each card, write a concrete 2-5 word stock footage search query as the card text (subject + action + light/place), tags = the idea\'s motifs.', replace: false },
  { label: 'Bolder variations', mode: 'variations', prompt: 'Give 2 bolder, more surprising variations of each card, still filmable with stock footage or our generators.', replace: false },
  { label: 'Assign to sections', mode: 'sections', prompt: 'Rewrite each card unchanged in substance but tag it with the song section(s) where it fits best (use the section labels), plus mood tags.', replace: true },
];

/** the AI prompt box for the selected cards (opened from the context menu) */
export const AskPanel: React.FC<{
  count: number;
  running: boolean;
  onAI: (p: Pick<AiPreset, 'prompt' | 'mode' | 'replace'>) => void;
  close: () => void;
}> = ({ count, running, onAI, close }) => {
  const [prompt, setPrompt] = useState('');
  const [replace, setReplace] = useState(false);
  const run = () => { onAI({ prompt, mode: 'custom', replace }); close(); };
  return (
    <div className="selbar ask-panel">
      <div className="row"><b><L.Sparkles /> AI on {count} card{count === 1 ? '' : 's'}</b><span className="grow" /><button onClick={close}><L.X /></button></div>
      <textarea rows={3} value={prompt} autoFocus placeholder="What should the AI do with these cards? e.g. “turn these into a chorus sequence of 6 shots”"
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && prompt.trim()) run(); if (e.key === 'Escape') close(); }} />
      <div className="row">
        <select value="" onChange={(e) => { const p = AI_PRESETS.find((x) => x.mode === e.target.value); if (p) { setPrompt(p.prompt); setReplace(p.replace); } }}>
          <option value="">presets…</option>
          {AI_PRESETS.map((p) => <option key={p.mode} value={p.mode}>{p.label}{p.hint ? ` — ${p.hint}` : ''}</option>)}
        </select>
        <label className="chk" title="remove the selected text cards and put the results in their place (clips are kept)"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> replace selection</label>
        <span className="grow" />
        <button className="accent" disabled={running || !prompt.trim()} onClick={run} title="Ctrl+Enter">Run</button>
      </div>
    </div>
  );
};

// ---- clean-up menu (whole board, or the selection when there is one) ---------------------------------------

export const CleanupMenu: React.FC<{
  board: BoardItem[];
  scoped: boolean;
  matches: (b: BoardItem) => boolean;
  filtering: boolean;
  close: () => void;
  arrange: (groups: BoardItem[][], label: string, inPlace: boolean) => void;
  remove: (ids: Set<string>, label: string) => void;
}> = ({ board, scoped, matches, filtering, close, arrange, remove }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, []);

  const seen = new Set<string>();
  const dups = new Set<string>();
  [...board].sort(reading).forEach((b) => { const k = dupKey(b); if (seen.has(k)) dups.add(b.id); else seen.add(k); });
  const empty = new Set(board.filter((b) => isTextCard(b) && !b.gen && !b.ask && !b.text?.trim()).map((b) => b.id));
  const used = new Set(sb().shots.flatMap((s) => s.candidates.map(refKey)));
  const unusedStock = new Set(board.filter((b) => b.kind === 'stock' && b.stock && !used.has(refKey(b.stock))).map((b) => b.id));
  const aiIdeas = new Set(board.filter((b) => !!b.source).map((b) => b.id));
  const hidden = new Set(filtering ? board.filter((b) => !matches(b)).map((b) => b.id) : []);

  const tagGroups = () => {
    const m = new Map<string, BoardItem[]>();
    [...board].sort(reading).forEach((b) => { const t = cardTags(b)[0] ?? '(untagged)'; if (!m.has(t)) m.set(t, []); m.get(t)!.push(b); });
    return [...m.entries()].sort((a, b) => (a[0] === '(untagged)' ? 1 : b[0] === '(untagged)' ? -1 : b[1].length - a[1].length)).map(([, v]) => v);
  };
  // references to the plan timeline's sections, by where the section starts in the song
  const startOf = new Map(board.flatMap((b) => { const x = b.kind === 'ref' || isBlock(b) ? sectionOfRef(store.state.project, b.ref) : undefined; return x ? [[b.id, x.start] as const] : []; }));
  const timeGroups = () => {
    const placed = board.filter((b) => startOf.has(b.id)).sort((a, b) => startOf.get(a.id)! - startOf.get(b.id)!);
    return [placed, board.filter((b) => !startOf.has(b.id)).sort(reading)];
  };

  const item = (label: string, n: number, fn: () => void, hint?: string) => (
    <button disabled={n === 0} title={hint} onClick={() => { fn(); close(); }}>
      <span>{label}</span><i>{n}</i>
    </button>
  );
  return (
    <div className="popover cleanup" ref={ref}>
      <div className="cat">Arrange {scoped ? 'selection' : 'board'}</div>
      {item('Group by first tag', board.length, () => arrange(tagGroups(), 'Grouped by tag', scoped), 'one column group per first tag (#tags in the text count)')}
      {item('In timeline order', startOf.size, () => arrange(timeGroups(), 'Arranged in timeline order', scoped), 'the timeline\'s sections first, in song order; the rest after')}
      {item('Tidy in place (grid)', board.length, () => arrange([[...board].sort(reading)], 'Tidied', scoped), 'keeps reading order, removes overlaps')}
      <div className="cat">Remove from {scoped ? 'selection' : 'board'}</div>
      {item('Duplicates', dups.size, () => remove(dups, 'duplicate(s)'), 'same text, image, stock clip or footage - keeps the first')}
      {item('Empty notes', empty.size, () => remove(empty, 'empty card(s)'))}
      {item('Stock not used by any shot', unusedStock.size, () => remove(unusedStock, 'unused stock card(s)'), 'stock cards whose clip is not a candidate of any shot')}
      {item('AI cards', aiIdeas.size, () => remove(aiIdeas, 'AI idea(s)'), 'cards written by the AI')}
      {item('Cards hidden by the filter', filtering ? hidden.size : 0, () => remove(hidden, 'filtered-out card(s)'), filtering ? 'everything dimmed by the current tag/text filter' : 'set a tag or text filter first')}
    </div>
  );
};
