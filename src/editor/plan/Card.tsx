// One card on a Plan board: title, text (#tags, [[mentions]]) and its images (first big, the rest as thumbnails), plus the
// editor that turns a pasted or dropped image into an inline `![](ideas/…)`. Images live in the text, so every card can hold several.
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { maskCode, mdBlocks, mdInline } from '../../core/cardMarkdown';
import { generatedFiles, isApproved, isRejected, noteMarks, unresolvedRefs, verdictOf } from '../../core/gen';
import { hasLabel, labelRejected, type Labels } from '../../core/boardCheck';
import { boardCards, cardFiles, cardImages, cardsAsText, GROUP_W, handleOf, imageUrl, isAudioSrc, isVideoSrc, inlineTags, mentionSplit, packFromHtml, pictureOnly, plainText, segments, showsText, statusOf, stillOf, wOf } from '../../core/plan';
import { namesOf, type Found, type Handle, type Names, type Place } from '../../core/planNames';
import { BUILTIN_HINT, BUILTINS, cardAsk, findSkill, invocationOf, skillWord } from '../../core/skills';
import type { BoardItem, MediaItem, Project } from '../../core/types';
import { pasteDawBlocks } from '../daw/clipboard';
import { store, useStore } from '../store';
import { copyCard, isImageFile, uploadImage } from './actions';
import { CardAudio } from './CardAudio';
import { pl, usePlan } from './state';
import { BadRefChip } from './RenameRef';
import { PendingBody, ProposalBody } from './gen/PendingCard';
import { wordsIn } from '../../core/boardFold';
import type { CardNews } from '../../core/boardNews';
import { NewsFields, NewsStrip, NewsText } from './NewsView';
import { CardMarks, VerdictBar, VerdictMark } from './gen/VerdictBar';
import { useAdding } from './gen/verdict';
import { StatusMark } from './Status';
import type { Asset } from './blocks';
import { AskBody, SkillFooter } from './skills/CardParts';
import { useCompletion, type AtOption } from './skills/complete';
import { callsSkill, TextModelBar } from './skills/ModelBar';
import { useSkills } from './skills/state';

/** an image from ideas/ — the dev server only starts serving a just-created folder a moment after the first file lands, so retry a few times */
type PicProps = React.ImgHTMLAttributes<HTMLImageElement> & { src: string };
/** `at` / `onAt`: only for video clips — the resting frame (0–1) and a way to set it */
export const Img: React.FC<PicProps & { at?: number; onAt?: (f: number) => void }> = ({ at, onAt, ...p }) => (isVideoSrc(p.src) ? <Clip {...p} at={at} onAt={onAt} /> : <Pic {...p} />);

/** a video clip in a picture slot: rests on its chosen frame; moving across it scrubs, and the thin tracker along the bottom sets the resting frame */
const Clip: React.FC<PicProps & { at?: number; onAt?: (f: number) => void }> = ({ src, className, onLoad, onClick, onContextMenu, onError, at = 0, onAt }) => {
  const [n, setN] = useState(0);
  const [frac, setFrac] = useState<number | null>(null);
  const [setting, setSetting] = useState(false);
  const v = useRef<HTMLVideoElement>(null);
  const seek = (f: number) => { const el = v.current; if (el?.duration) el.currentTime = f * Math.max(0, el.duration - 0.05); };
  const fracOf = (e: { clientX: number }, el: HTMLElement) => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))); };
  useEffect(() => { if (frac == null) seek(at); }, [at, frac == null]);
  const move = (e: React.MouseEvent<HTMLElement>) => {
    if (setting) return;
    const f = fracOf(e, e.currentTarget);
    setFrac(f);
    seek(f);
  };
  const track = (e: React.MouseEvent<HTMLElement>) => {
    if (!onAt || e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const bar = e.currentTarget;
    setSetting(true);
    const set = (ev: { clientX: number }) => { const f = fracOf(ev, bar); setFrac(f); seek(f); onAt(f); };
    set(e);
    const up = () => { window.removeEventListener('mousemove', set); window.removeEventListener('mouseup', up); setSetting(false); };
    window.addEventListener('mousemove', set);
    window.addEventListener('mouseup', up);
  };
  return (
    <span className={`bc-clip ${className ?? ''}`} onMouseMove={move} onMouseLeave={() => { if (!setting) setFrac(null); }} onClick={onClick as any} onContextMenu={onContextMenu as any}>
      <video ref={v} src={`${src}${n ? `${src.includes('?') ? '&' : '?'}r=${n}` : ''}#t=0.001`} muted playsInline preload="auto" draggable={false}
        onLoadedMetadata={(e) => { seek(at); onLoad?.(e as any); }} onError={(e) => { if (n < 4) setTimeout(() => setN(n + 1), 600 * (n + 1)); onError?.(e as any); }} />
      <i className="bc-clip-line" style={{ left: `${(frac ?? 0) * 100}%`, opacity: frac == null ? 0 : 1 }} />
      {onAt ? (
        <>
          <span className="bc-clip-track" onMouseDown={track} onClick={(e) => e.stopPropagation()} title="click or drag to set the frame this clip rests on">
            <i style={{ left: `${at * 100}%` }} />
          </span>
        </>
      ) : null}
      <b className="bc-clip-tag">▶</b>
    </span>
  );
};

const Pic: React.FC<React.ImgHTMLAttributes<HTMLImageElement> & { src: string }> = ({ src, onError, ...p }) => {
  const [n, setN] = useState(0);
  return <img {...p} src={n ? `${src}${src.includes('?') ? '&' : '?'}r=${n}` : src} onError={(e) => { if (n < 4) setTimeout(() => setN(n + 1), 600 * (n + 1)); onError?.(e); }} />;
};

/** the same boards as far as a name can tell: moving or resizing a card (which is most of what is done on a board) changes
 *  none of what `@names` depend on, so it must not rebuild them or wake everything that reads them */
const LAYOUT = new Set(['x', 'y', 'w', 'h', 'textSize']);
/** (immer keeps what an edit did not touch, so comparing each field by identity is enough) */
const sameFields = (a: object, b: object, skip?: Set<string>, but?: string): boolean => {
  if (a === b) return true;
  const ka = Object.keys(a).filter((k) => !skip?.has(k)), kb = Object.keys(b).filter((k) => !skip?.has(k));
  return ka.length === kb.length && ka.every((k) => k in b && (k === but || Object.is((a as never)[k], (b as never)[k])));
};
const sameCards = (a: BoardItem[] | undefined, b: BoardItem[] | undefined): boolean =>
  a === b || (!!a && !!b && a.length === b.length && a.every((c, i) => sameFields(c, b[i], LAYOUT)));
const sameBoards = (a: Project['plan'], b: Project['plan']): boolean =>
  a === b || (!!a && !!b && sameFields(a, b, undefined, 'boards') && sameCards(a.timeline?.board, b.timeline?.board) && a.boards.length === b.boards.length
    && a.boards.every((x, i) => x === b.boards[i] || (sameFields(x, b.boards[i], undefined, 'board') && sameCards(x.board, b.boards[i].board))));

let namesCache: { main: unknown; plan: unknown; names: Names } | undefined;
/** the project's named cards (title `@name`), rebuilt when the boards change in a way that matters to them (once, for all that ask) */
export function namesNow(): Names {
  const { plan } = store.state.project;
  const main = plan?.main?.board;
  if (!namesCache || !(sameCards(namesCache.main as BoardItem[] | undefined, main) && sameBoards(namesCache.plan as Project['plan'], plan))) namesCache = { main, plan, names: namesOf(store.state.project) };
  return namesCache.names;
}
export function useNames(): Names {
  return useStore(() => namesNow());
}

/** where the words inside are read from, for their `@names`; unset: the open board */
export const NameScope = React.createContext<Place | null>(null);
function usePlace(own?: Place): Place {
  const around = React.useContext(NameScope);
  const board = usePlan((s) => s.board);
  return useMemo(() => own ?? around ?? { board }, [own, around, board]);
}

/** the names to offer after an `@` at `place`: the current page's first, then the others with their page */
export function atOptions(names: Names, place: Place): AtOption[] {
  return names.from(place).map((f) => { const h = f.hit ?? f.clash![0]; return { name: f.name, card: h.card, clash: !!f.clash, page: f.here ? undefined : names.pageName(h.board) }; });
}
export function useAtOptions(place: Place): AtOption[] {
  const names = useNames();
  return atOptions(names, place);
}

/** open the card a reference stands for */
const goTo = (h: Handle) => { if (h.board !== pl.get().board) pl.open(h.board); pl.set({ focus: { id: h.card.id, n: Date.now() } }); };

const swallow = (e: React.SyntheticEvent) => e.stopPropagation();

/** `@name` in a card's words: highlighted, with a thumbnail of the card of that name. Hover for a bigger look, click the
 *  thumbnail to see it full size. */
const AtRef: React.FC<{ written: string; h: Handle; from?: string; onImage?: (src: string) => void; onLoad?: () => void }> = ({ written, h, from, onImage, onLoad }) => {
  const pic = stillOf(h.card);
  const { peek, rest, hide } = usePeek(pic);
  const rejected = isRejected(h.card);
  return (
    <span className={`bc-at ${rejected ? 'rejected' : ''}`} onMouseEnter={rest} onMouseLeave={hide} title={rejected ? `@${h.name} was rejected` : pic || !from ? undefined : `on ${from}`}>
      {pic ? <Pic className="bc-at-pic" src={imageUrl(pic)} alt="" draggable={false} onLoad={onLoad} onMouseDown={swallow} onDoubleClick={swallow} onClick={(e) => { e.stopPropagation(); hide(); onImage?.(pic); }} /> : cardFiles(h.card).some(isAudioSrc) ? <L.AudioLines /> : null}
      @{written}
      {peek && pic ? <RefPeek at={peek} src={imageUrl(pic)} name={h.name} from={from} /> : null}
    </span>
  );
};

/** hovering a reference with a picture for a moment: a bigger look */
function usePeek(pic: string | undefined) {
  const [peek, setPeek] = useState<DOMRect | null>(null);
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hide = () => { clearTimeout(wait.current); setPeek(null); };
  const rest = (e: React.MouseEvent) => {
    if (!pic || e.buttons) return; // not while something is being dragged
    const el = e.currentTarget;
    clearTimeout(wait.current);
    wait.current = setTimeout(() => setPeek(el.getBoundingClientRect()), 150);
  };
  useEffect(() => () => clearTimeout(wait.current), []);
  // a click, a key or a scroll of the board ends the look (the card may move from under the pointer)
  useEffect(() => {
    if (!peek) return;
    const events = ['wheel', 'mousedown', 'keydown'] as const;
    events.forEach((k) => window.addEventListener(k, hide, { capture: true, passive: true }));
    return () => events.forEach((k) => window.removeEventListener(k, hide, { capture: true }));
  }, [peek]);
  return { peek, rest, hide };
}

/** one entry of a card's reference list */
const RefChip: React.FC<{ f: Found; names: Names; onLoad?: () => void }> = ({ f, names, onLoad }) => {
  const h = f.hit ?? f.clash![0];
  const pic = f.hit ? stillOf(h.card) : undefined;
  const page = f.here ? undefined : names.pageName(h.board);
  const { peek, rest, hide } = usePeek(pic);
  const turn = useRef(0);
  const rejected = !!f.hit && isRejected(h.card);
  return (
    <button className={`bc-refchip ${f.clash ? 'amb' : rejected ? 'rejected' : ''}`} onMouseEnter={rest} onMouseLeave={hide} onMouseDown={swallow} onDoubleClick={swallow}
      title={f.clash ? `${names.why(f)}\nclick to visit them in turn` : `@${f.name}${page ? ` — on ${page}` : ''}${rejected ? ' — was rejected' : ''}\nclick to go to the card`}
      onClick={(e) => { e.stopPropagation(); hide(); goTo(f.clash ? f.clash[turn.current++ % f.clash.length] : h); }}>
      {f.clash ? <L.TriangleAlert /> : pic ? <Pic src={imageUrl(pic)} alt="" draggable={false} onLoad={onLoad} /> : cardFiles(h.card).some(isAudioSrc) ? <L.AudioLines /> : <L.AtSign />}
      <b>{f.name}</b>
      {f.clash ? <i>×{f.clash.length}</i> : page ? <i>{page}</i> : null}
      {rejected ? <L.ThumbsDown className="end" /> : null}
      {peek && pic ? <RefPeek at={peek} src={imageUrl(pic)} name={h.name} from={page} /> : null}
    </button>
  );
};

/** the cards a card's words name, each once, listed at the top of the card; then the @words that stand for nothing */
const RefList: React.FC<{ text: string; pics: string[]; place: Place; onLoad?: () => void }> = ({ text, pics, place, onLoad }) => {
  const names = useNames();
  const skills = useSkills();
  if (!text.includes('@')) return null;
  const refs = new Map<string, Found>();
  for (const m of mentionSplit(maskCode(text), names.visible(place))) {
    const f = m.t === 'at' ? names.find(m.v, place) : undefined;
    if (f && f.hit?.card.id !== place.card) refs.set(f.name.toLowerCase(), f);
  }
  const calls = !!invocationOf(text, (n) => !!findSkill(skills.list, n));
  const bad = new Map<string, string>();
  for (const r of unresolvedRefs(text, pics, names, place)) {
    const k = r.name.toLowerCase();
    if (!bad.has(k) && !skillWord(r.name, calls)) bad.set(k, r.name);
  }
  return refs.size || bad.size ? (
    <div className="bc-refs">
      {[...refs.values()].map((f) => <RefChip key={f.name} f={f} names={names} onLoad={onLoad} />)}
      {[...bad].map(([k, name]) => <BadRefChip key={`?${k}`} name={name} names={names} place={place} />)}
    </div>
  ) : null;
};

/** the bigger look at a referenced picture: drawn on the page itself, so the board's zoom doesn't shrink it, above or below
 *  the reference, wherever there is more room */
const RefPeek: React.FC<{ at: DOMRect; src: string; name: string; from?: string }> = ({ at, src, name, from }) => {
  const above = at.top > window.innerHeight - at.bottom;
  const room = (above ? at.top : window.innerHeight - at.bottom) - 45;
  return createPortal(
    <div className="bc-peek" style={{ left: Math.max(8, Math.min(at.left, window.innerWidth - 380)), ...(above ? { bottom: window.innerHeight - at.top + 8 } : { top: at.bottom + 8 }) }}>
      <img src={src} alt="" style={{ maxHeight: Math.max(80, Math.min(360, room)) }} />
      <b>@{name}{from ? <span className="dim"> · {from}</span> : null}</b>
    </div>,
    document.body,
  );
};

/** what a `[[mention]]` can point at on a board; without it (outside a board) mentions are not checked */
export const CardLabels = React.createContext<Labels | null>(null);

const NO_PICS: string[] = [];
/** a card's text: the basic markdown (headings, bold, lists, code), #tags as chips (click filters the board), @names and [[mentions]]
 *  marked (in red when they point nowhere, or at a rejected card; `@Image1` is the card's own first picture) and, unless hidden, its images */
export const RichText: React.FC<{ text: string; pics?: string[]; onLoad?: () => void; onImage?: (src: string) => void; hideImages?: boolean }> = ({ text, pics = NO_PICS, onLoad, onImage, hideImages }) => {
  const names = useNames();
  const place = usePlace();
  const labels = React.useContext(CardLabels);
  // `/name` where a skill is called. Not checked until the skills have been read; only a slash line makes them be read
  const skills = useSkills();
  const call = invocationOf(text, (n) => !!findSkill(skills.list, n));
  const skill = call ? findSkill(skills.list, call.name) : undefined;
  const own = (v: string) => noteMarks(v, pics, names.missing).map((m, k) => {
    if (m.t === 'bad' && skillWord(m.v.slice(1), !!call)) return <span key={k} className="sk-word">{m.v}</span>;
    if (m.t === 'bad') return <span key={k} className="bc-bad" title={m.why}>{m.v}</span>;
    if (m.t === 'ok' && m.src) return <AtRef key={k} written={m.v.slice(1)} h={{ name: m.v.slice(1), board: '', frames: [], card: { id: '', kind: 'note', tags: [], x: 0, y: 0, image: m.src } }} onImage={onImage} onLoad={onLoad} />;
    return <React.Fragment key={k}>{m.v}</React.Fragment>;
  });
  const named = (v: string) => mentionSplit(v, v.includes('@') ? names.visible(place) : []).map((m, j) => {
    const f = m.t === 'at' ? names.find(m.v, place) : undefined;
    return (
      <React.Fragment key={j}>
        {f?.hit ? <AtRef written={m.v} h={f.hit} from={f.here ? undefined : names.pageName(f.hit.board)} onImage={onImage} onLoad={onLoad} />
          : f ? <span className="bc-amb" title={names.why(f)}>@{m.v}</span> : own(m.v)}
      </React.Fragment>
    );
  });
  /** the first run of the line that calls the skill carries its chip */
  let called = false;
  const slashed = (v: string) => {
    const at = call && !called ? v.indexOf(call.token) : -1;
    if (!call || at < 0 || v.slice(0, at).trim() || (!skill && !skills.loaded)) return named(v);
    called = true;
    return (
      <>
        {v.slice(0, at)}
        {skill && !skill.error ? <span className="sk-call" title={skill.description}>{call.token}</span> : <span className="bc-bad" title={skill?.error ?? `there is no skill ${call.token}`}>{call.token}</span>}
        {named(v.slice(at + call.token.length))}
      </>
    );
  };
  const runs = (v: string) => segments(v).map((s, i) =>
    s.t === 'text' ? <React.Fragment key={i}>{slashed(s.v)}</React.Fragment>
      : s.t === 'img' ? (hideImages ? null : isAudioSrc(s.src) ? <CardAudio key={i} src={s.src} label={s.alt} /> : <Img key={i} className="bc-img" src={imageUrl(s.src)} alt={s.alt} title={s.alt || undefined} loading="lazy" decoding="async" draggable={false} onLoad={onLoad} onClick={() => onImage?.(s.src)} />)
        : s.t === 'tag' ? <span key={i} className={`bc-tag ${pl.get().tags.includes(s.v.toLowerCase()) ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); const t = s.v.toLowerCase(); const cur = pl.get().tags; pl.set({ tags: cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t] }); }}>#{s.v}</span>
          : labels && labelRejected(labels, s.v) ? <span key={i} className="bc-bad" title={`“${s.v}” was rejected`}>{s.v}</span>
          : !labels || hasLabel(labels, s.v) ? <span key={i} className="bc-ref">{s.v}</span> : <span key={i} className="bc-bad" title={`no card on this board is called “${s.v}”`}>[[{s.v}]]</span>);
  const inline = (v: string): React.ReactNode => mdInline(v).map((p, i) =>
    p.t === 'bold' ? <b key={i}>{inline(p.v)}</b> : p.t === 'code' ? <code key={i} className="bc-ic">{p.v}</code> : <React.Fragment key={i}>{runs(p.v)}</React.Fragment>);
  // a line that held only pictures that are shown elsewhere leaves no gap; blank lines at either end go too
  const blocks = mdBlocks(text).filter((b) => !(hideImages && b.t === 'line' && b.v.trim() && segments(b.v).every((s) => s.t === 'img' || (s.t === 'text' && !s.v.trim()))));
  const blank = (b: (typeof blocks)[number]) => b.t === 'line' && !b.v.trim();
  while (blocks.length && blank(blocks[0])) blocks.shift();
  while (blocks.length && blank(blocks[blocks.length - 1])) blocks.pop();
  return (
    <div className="bc-text">
      {blocks.map((b, i) =>
        b.t === 'code' ? <CodeBlock key={i} code={b.code} />
          : b.t === 'h' ? <div key={i} className={`bc-hd bc-hd${Math.min(b.level, 4)}`}>{inline(b.v)}</div>
          : b.t === 'li' ? <div key={i} className="bc-li" style={{ '--depth': b.depth } as React.CSSProperties}><span className="bc-mk">{b.marker}</span>{inline(b.v)}</div>
            : <div key={i} className={blank(b) ? 'blank' : undefined}>{blank(b) ? <br /> : inline(b.v)}</div>)}
    </div>
  );
};

const CodeBlock: React.FC<{ code: string }> = ({ code }) => {
  const [done, setDone] = useState(false);
  const copy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try { await navigator.clipboard.writeText(code); setDone(true); setTimeout(() => setDone(false), 1200); }
    catch (err: any) { pl.toast(`not copied: ${err?.message ?? err}`); }
  };
  return (
    <div className="bc-code">
      <pre>{code || ' '}</pre>
      <button className="bc-copy" title="copy to the clipboard" onClick={copy} onDoubleClick={(e) => e.stopPropagation()}>{done ? <L.Check /> : <L.Copy />}</button>
    </div>
  );
};

// ---- a height set by hand -------------------------------------------------------------------------------------
// A card with a set height scrolls its text, read or written.

const textBox = (card: HTMLElement) => card.querySelector<HTMLElement>(':scope > .bc-fit, :scope > .bc-editing textarea');
const lineHeight = (el: HTMLElement) => parseFloat(getComputedStyle(el).lineHeight) || 16;

/** a press on the text's scrollbar is the scrollbar's: it neither drags the card nor opens the editor */
const onScrollbar = (e: React.MouseEvent<HTMLElement>) => e.target === e.currentTarget && e.nativeEvent.offsetX >= e.currentTarget.clientWidth;
const keepScrollbar = (e: React.MouseEvent<HTMLElement>) => { if (e.button === 0 && onScrollbar(e)) e.stopPropagation(); };

/** how tall a card would be at `width` if its height followed the content, and the least height that still shows a line of text */
export function naturalHeight(card: HTMLElement, width: number): { nat: number; min: number } {
  const { width: w, height: h } = card.style;
  const fixed = card.classList.contains('fixed-h');
  const box = textBox(card);
  const top = box?.scrollTop ?? 0;
  const writing = box instanceof HTMLTextAreaElement;
  card.classList.remove('fixed-h');
  card.style.width = `${width}px`;
  card.style.height = '';
  if (writing) { box.style.height = '0'; box.style.height = `${box.scrollHeight}px`; } // the editor is as tall as its words
  const nat = card.offsetHeight;
  const min = box ? Math.min(nat, Math.ceil(nat - box.offsetHeight + lineHeight(writing ? box : box.firstElementChild as HTMLElement))) : nat;
  card.style.width = w;
  card.style.height = h;
  card.classList.toggle('fixed-h', fixed);
  if (box) box.scrollTop = top;
  return { nat, min };
}

/** which sides a resize handle moves: -1 left / top, 1 right / bottom */
export interface Edge { x: -1 | 0 | 1; y: -1 | 0 | 1 }
const EDGES: Record<string, Edge> = { n: { x: 0, y: -1 }, s: { x: 0, y: 1 }, w: { x: -1, y: 0 }, e: { x: 1, y: 0 }, nw: { x: -1, y: -1 }, ne: { x: 1, y: -1 }, sw: { x: -1, y: 1 }, se: { x: 1, y: 1 } };
export const Handles: React.FC<{ sides: string[]; title: string; onResize: (e: React.MouseEvent, edge: Edge) => void }> = ({ sides, title, onResize }) => (
  <>{sides.map((s) => <div key={s} className={`bc-resize rz-${s}`} title={s === 'se' ? title : undefined} onMouseDown={(e) => onResize(e, EDGES[s])} />)}</>
);

/** Insert `md` at the caret of a textarea (keeps undo working in the box), padding it onto its own line. */
export function insertAtCaret(ta: HTMLTextAreaElement, md: string) {
  const { selectionStart: a, selectionEnd: b, value } = ta;
  const pre = a > 0 && value[a - 1] !== '\n' ? '\n' : '';
  const post = b < value.length && value[b] !== '\n' ? '\n' : '';
  ta.focus();
  ta.setRangeText(pre + md + post, a, b, 'end');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

/** paste / drop of image files into a textarea: upload to ideas/ and write the markdown reference where the caret is */
export function imageHandlers(onBusy?: (b: boolean) => void) {
  const take = async (ta: HTMLTextAreaElement, files: File[]) => {
    onBusy?.(true);
    try {
      for (const f of files) insertAtCaret(ta, `![${(f.name || '').replace(/\.[a-z0-9]+$/i, '')}](${await uploadImage(f)})`);
    } catch (e: any) { pl.toast(`image not saved: ${e?.message ?? e}`); }
    onBusy?.(false);
  };
  return {
    onPaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const audio = pasteDawBlocks(e.clipboardData);
      if (audio) {
        e.preventDefault();
        e.stopPropagation();
        const ta = e.currentTarget;
        onBusy?.(true);
        void audio.then((md) => {
          if (ta.isConnected && document.activeElement === ta) insertAtCaret(ta, md);
          else pl.toast('Audio is ready. Paste again into the card you want to use.');
        }, (err) => pl.toast(`audio not saved: ${err instanceof Error ? err.message : err}`)).finally(() => onBusy?.(false));
        return;
      }
      const own = packFromHtml(e.clipboardData.getData('text/html'));
      if (own) { e.preventDefault(); e.stopPropagation(); insertAtCaret(e.currentTarget, cardsAsText(own.cards)); return; } // a copied picture card: refer to its file, don't upload it again
      const files = [...e.clipboardData.files].filter((f) => isImageFile(f));
      if (!files.length) return; // plain text pastes as usual
      e.preventDefault();
      e.stopPropagation();
      void take(e.currentTarget, files);
    },
    onDrop: (e: React.DragEvent<HTMLTextAreaElement>) => {
      const files = [...e.dataTransfer.files].filter((f) => isImageFile(f));
      if (!files.length) return;
      e.preventDefault();
      e.stopPropagation();
      void take(e.currentTarget, files);
    },
  };
}

/** a popup under a text box. Inside a scrolling frame it would be cut off, so there it is drawn on the page itself */
const Float: React.FC<{ anchor: React.RefObject<HTMLElement | null>; children: React.ReactNode }> = ({ anchor, children }) => {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = anchor.current;
    const r = el?.closest('.bf-view.scroll') ? el.getBoundingClientRect() : undefined;
    setAt((o) => (!r ? null : o && o.left === r.left && o.top === r.bottom ? o : { left: r.left, top: r.bottom }));
  });
  return at ? createPortal(<div className="bc-float" style={at}>{children}</div>, document.body) : <>{children}</>;
};

/** Enter on a list line: the next line starts with the next marker (`- `, `2. `…); on a line with only a marker, the
 *  marker goes and the list ends. False: an ordinary new line (not a list line, a selection, or inside a code block). */
function continueList(ta: HTMLTextAreaElement): boolean {
  const { selectionStart: a, selectionEnd: b, value } = ta;
  if (a !== b) return false;
  if ((value.slice(0, a).match(/^[ \t]*```/gm)?.length ?? 0) % 2 === 1) return false;
  const from = value.lastIndexOf('\n', a - 1) + 1;
  const m = /^([ \t]*)(?:([-*+•])|(\d{1,3})([.)]))([ \t]+)(.*)$/.exec(value.slice(from, a));
  if (!m) return false;
  ta.focus();
  if (!m[6].trim() && value.slice(a, value.indexOf('\n', a) < 0 ? value.length : value.indexOf('\n', a)).trim() === '') {
    ta.setSelectionRange(from, a); // an empty item: end the list (as the native undo step)
    if (!document.execCommand('delete')) { ta.setRangeText('', from, a, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
    return true;
  }
  const next = `\n${m[1]}${m[2] ?? `${Number(m[3]) + 1}${m[4]}`}${m[5]}`;
  if (!document.execCommand('insertText', false, next)) { ta.setRangeText(next, a, a, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
  return true;
}

/** a textarea that takes pasted images, suggests existing #tags while you type one, and pops up the named cards on `@` */
export const TextEditor: React.FC<{
  value: string;
  tags: string[];
  rows?: number;
  autoFocus?: boolean;
  placeholder?: string;
  onCommit: (v: string) => void;
  onChange?: (v: string) => void;
  /** Esc: the words went back to what they were when the box got the focus, and nothing is committed */
  onCancel?: () => void;
  className?: string;
  /** size to the text, no scrollbar (the in-card editor) */
  grow?: boolean;
  /** the words are only words: no `/skill` can be called from this box */
  noSkills?: boolean;
  /** where its `@names` are read from (default: from the surrounding NameScope) */
  place?: Place;
}> = ({ value, tags, rows = 4, autoFocus, placeholder, onCommit, onChange, onCancel, className, grow, noSkills, place: own }) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  /** the words when the box got the focus (Esc goes back to them), and whether this blur is an Esc */
  const start = useRef(value);
  const discard = useRef(false);
  const [busy, setBusy] = useState(false);
  const [partial, setPartial] = useState<string | null>(null);
  /** what has been typed after an `@` at the caret (null: the popup is closed), and the highlighted row */
  const [at, setAt] = useState<string | null>(null);
  const [atRow, setAtRow] = useState(0);
  const names = useNames();
  const place = usePlace(own);
  const img = imageHandlers(setBusy);
  const slash = useCompletion(ref);
  const skills = useSkills();
  const [words, setWords] = useState(value);
  /** the words call a skill: `@lyrics` and its kind mean something in them */
  const calls = !noSkills && !!invocationOf(words);
  const modelBar = !noSkills && (slash.picking || callsSkill(words, skills.list));
  const fit = () => { const ta = ref.current; if (grow && ta) { ta.style.height = '0'; ta.style.height = `${ta.scrollHeight}px`; } };
  useLayoutEffect(fit, []);
  const sync = () => {
    const ta = ref.current;
    if (!ta) return;
    fit();
    onChange?.(ta.value);
    if (!noSkills) slash.sync();
    setWords(ta.value);
    const before = ta.value.slice(0, ta.selectionStart);
    const m = before.match(/(?:^|[\s(\[,;])#([\p{L}\p{N}_/-]*)$/u);
    setPartial(m ? m[1].toLowerCase() : null);
    const a = before.match(/(?<![\p{L}\p{N}_@])@((?:[^\s@#\[\]][^@\n#\[\]]{0,39})?)$/u);
    const next = a ? a[1] : null;
    if (next !== at) setAtRow(0);
    setAt(next);
  };
  const atHits = useMemo((): AtOption[] => {
    if (at === null) return [];
    const q = at.toLowerCase();
    const built: AtOption[] = calls ? BUILTINS.filter((b) => !names.find(b, place)).map((b) => ({ name: b, card: { id: '', kind: 'note', tags: [], x: 0, y: 0, text: BUILTIN_HINT[b] } })) : [];
    return [...atOptions(names, place), ...built].filter((h) => { const n = h.name.toLowerCase(); return n.startsWith(q) || (!/\s/.test(q) && n.includes(q)); }).slice(0, 10);
  }, [at, names, place, calls]);
  const atNone = at !== null && !/\s/.test(at) && !names.visible(place).length && !atHits.length;
  const row = Math.min(atRow, atHits.length - 1);
  const pickAt = (name: string) => {
    const ta = ref.current;
    if (!ta || at === null) return;
    const end = ta.selectionStart;
    ta.setRangeText(`@${name} `, end - at.length - 1, end, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    setAt(null);
  };
  const hits = partial === null ? [] : tags.filter((t) => t.startsWith(partial) && t !== partial).slice(0, 6);
  const pick = (t: string) => {
    const ta = ref.current;
    if (!ta || partial === null) return;
    const end = ta.selectionStart;
    ta.setRangeText(`${t} `, end - partial.length, end, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    setPartial(null);
  };
  return (
    <div className={`bc-edit ${grow ? 'grow' : ''}`}>
      <textarea
        ref={ref}
        className={className}
        autoFocus={autoFocus}
        rows={rows}
        placeholder={placeholder}
        defaultValue={value}
        spellCheck
        onInput={sync}
        onKeyUp={(e) => { if (!['Tab', 'Escape', 'Enter'].includes(e.key)) sync(); }}
        onClick={sync}
        onFocus={(e) => { start.current = e.target.value; }}
        onBlur={(e) => {
          setPartial(null); setAt(null); slash.close();
          if (discard.current) { discard.current = false; onCancel?.(); } else onCommit(e.target.value);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (slash.onKeyDown(e)) return;
          if (atHits.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setAtRow((row + (e.key === 'ArrowDown' ? 1 : atHits.length - 1)) % atHits.length); }
          else if (atHits.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing))) { e.preventDefault(); pickAt(atHits[row].name); }
          else if (e.key === 'Escape' && (atHits.length || atNone)) { e.preventDefault(); setAt(null); }
          else if (e.key === 'Tab' && hits.length) { e.preventDefault(); pick(hits[0]); }
          else if (e.key === 'Escape') { // discard: back to the words it had, nothing committed
            e.preventDefault();
            const ta = e.target as HTMLTextAreaElement;
            if (ta.value !== start.current) { ta.value = start.current; onChange?.(start.current); }
            discard.current = true; ta.blur();
          }
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); (e.target as HTMLElement).blur(); } // done
          else if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing && continueList(e.target as HTMLTextAreaElement)) e.preventDefault();
        }}
        {...img}
      />
      {modelBar ? <TextModelBar /> : null}
      {atHits.length || atNone ? (
        <Float anchor={ref}><div className="bc-pop" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}>
          {atHits.map((h, i) => {
            const pic = h.card && !h.clash ? stillOf(h.card) : undefined;
            return (
              <div key={h.name} className={`bc-pop-it ${i === row ? 'on' : ''}`} onMouseEnter={() => setAtRow(i)} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); pickAt(h.name); }}>
                {pic ? <Pic src={imageUrl(pic)} alt="" draggable={false} /> : h.clash ? <L.TriangleAlert className="amb" /> : <L.StickyNote />}
                <b>@{h.name}</b>
                <i>{h.clash ? 'several cards have this name' : plainText(h.card?.text).replace(/\s+/g, ' ').slice(0, 28)}</i>
                {h.page ? <small title={`on the page “${h.page}”`}><L.FileText />{h.page}</small> : null}
              </div>
            );
          })}
          {atNone ? <div className="bc-pop-none">no named cards to see from here — give a card a title like <b>@maya</b></div> : null}
        </div></Float>
      ) : null}
      {slash.popup ? <Float anchor={ref}>{slash.popup}</Float> : null}
      {busy ? <div className="bc-busy"><span className="spin" /> saving attachment…</div> : null}
      {hits.length ? <div className="bc-suggest">{hits.map((t) => <span key={t} className="chip" onMouseDown={(e) => { e.preventDefault(); pick(t); }}>#{t}</span>)}<i className="dim">Tab</i></div> : null}
    </div>
  );
};

/** a card being written: its title and its words, saved together (one undo step) when the focus leaves both — Ctrl / ⌘ +
 *  Enter, or a click elsewhere — or put back as they were with Esc. Enter is a new line in the words. A picture has no words
 *  to edit (its text is only the file), just a title. */
const CardEditor: React.FC<{ b: BoardItem; allTags: string[]; onPatch: (fn: (b: BoardItem) => void) => void; onEdit: (on: boolean) => void }> = ({ b, allTags, onPatch, onEdit }) => {
  const draft = useRef({ title: b.title ?? '', text: b.text ?? '' });
  const cancelled = useRef(false);
  const pic = pictureOnly(b);
  const end = () => {
    const title = draft.current.title.trim(), text = draft.current.text;
    if (!cancelled.current && (title !== (b.title ?? '') || (!pic && text !== (b.text ?? '')))) onPatch((x) => { x.title = title || undefined; if (!pic) x.text = text; });
    onEdit(false);
  };
  const cancel = () => { cancelled.current = true; };
  return (
    <div className="bc-editing" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) end(); }}>
      <TitleField title={b.title} autoFocus={pic} onChange={(v) => { draft.current.title = v; }} onCancel={cancel} />
      {pic ? null : <TextEditor value={b.text ?? ''} tags={allTags} autoFocus grow rows={1} placeholder="write — #tags, @names, # heading, - list · Ctrl+Enter: done · Esc: discard" onChange={(v) => { draft.current.text = v; }} onCommit={(v) => { draft.current.text = v; }} onCancel={cancel} />}
    </div>
  );
};

/** the title of the card being edited. A title like `@maya` names the card, so others can refer to it. Enter: on to
 *  the words; Ctrl / ⌘ + Enter: done; Esc: discard the edit. */
const TitleField: React.FC<{ title?: string; autoFocus?: boolean; onChange: (v: string) => void; onCancel: () => void }> = ({ title, autoFocus, onChange, onCancel }) => (
  <input className="bc-title-in" autoFocus={autoFocus} defaultValue={title ?? ''} placeholder="title — or @name, to refer to it" spellCheck={false}
    onDoubleClick={swallow}
    onInput={(e) => onChange(e.currentTarget.value)}
    onKeyDown={(e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); const text = e.currentTarget.parentElement?.querySelector('textarea'); if (text) text.focus(); else e.currentTarget.blur(); }
      else if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
      else if (e.key === 'Escape') { e.preventDefault(); onCancel(); e.currentTarget.blur(); }
    }} />
);

/** the little button in a card's corner, there on hover: the card onto the clipboard, as Ctrl+C would put it there */
const CopyCard: React.FC<{ b: BoardItem; at?: { board: string; id: string }; current?: string }> = ({ b, at, current }) => {
  const [done, setDone] = useState(false);
  const copy = (e: React.MouseEvent) => {
    e.stopPropagation();
    const source = (at && boardCards(store.state.project, at.board).find((x) => x.id === at.id)) || b; // a reference copies the card it shows
    copyCard(source, at?.board, current).catch((err) => pl.toast(`not copied: ${err?.message ?? err}`));
    setDone(true);
    setTimeout(() => setDone(false), 1200);
  };
  return (
    <button className="bc-card-copy" title="copy to clipboard" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }} onDoubleClick={swallow} onClick={copy}>
      {done ? <L.Check /> : <L.Copy />}
    </button>
  );
};

export interface CardProps {
  b: BoardItem;
  media?: MediaItem;
  selected: boolean;
  dim: boolean;
  editing: boolean;
  allTags: string[];
  /** laid out by its group (not positioned on the canvas) */
  inGroup?: boolean;
  /** shown through a reference: outlined; edits go to the source */
  isRef?: boolean;
  onDown: (e: React.MouseEvent) => void;
  onEdit: (on: boolean) => void;
  onPatch: (fn: (x: BoardItem) => void) => void;
  onResize: (e: React.MouseEvent, edge: Edge) => void;
  onContext: (e: React.MouseEvent) => void;
  /** right-click on one of the card's pictures */
  onImageMenu: (e: React.MouseEvent, src: string) => void;
  onLoad: () => void;
  onImage: (src: string) => void;
  /** edits that belong to this node itself rather than the card it shows (a reference's own resting video frame) */
  onPatchOwn?: (fn: (x: BoardItem) => void) => void;
  /** a nested page: how many cards are on it, and a way to open it (the counter on the card) */
  page?: { count: number; open: () => void };
  /** the top card of a page, shown where the page starts: it can be edited, not moved, selected or resized here */
  header?: boolean;
  /** where the shown card lives, to accept / reject what was generated on it (unset: no buttons) */
  judge?: { board: string; id: string };
  /** in a block: its pictures / clips, which of them are on the editor timeline there, and the switch for one */
  main?: BlockAssets;
  /** what an AI did to it that the person has not looked at yet (news.ts) */
  news?: CardNews;
  /** its words are shown in short (a used prompt: two lines; a long text: more), or could be and are open */
  short?: 'prompt' | 'long' | 'open';
  /** shows all of the words, or the short of them again */
  onShort?: () => void;
}

export interface BlockAssets { assets: Asset[]; on: Set<string>; color?: string; toggle: (a: Asset) => void }

/** On a card in a block: put the picture / clip it shows on the editor timeline over the block's section, or take it off */
const MainButton: React.FC<{ main: BlockAssets; asset?: Asset }> = ({ main, asset }) => {
  const busy = useAdding(asset?.at.id ?? '');
  if (!asset) return null;
  const on = main.on.has(asset.src);
  const what = asset.video ? 'clip' : 'picture';
  return (
    <button className={`bc-main ${on ? 'on' : ''}`} disabled={busy}
      title={on ? `on the editor timeline in this block's section — click to take it off (its clips there go)`
        : `make this ${what} the block's main asset: it goes on the editor timeline for the section's span${main.on.size ? ' (in place of the clip the block put there)' : ''}`}
      onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); main.toggle(asset); }}>
      {busy ? <span className="spin" /> : on ? <L.Clapperboard /> : <L.Star />}{on ? 'on timeline' : 'main'}
    </button>
  );
};

/** ask a card to show one of its pictures (after "make main") */
export const showImage = (id: string, src: string) => window.dispatchEvent(new CustomEvent('mv-card-pick', { detail: { id, src } }));

/** Footage that is a video, on a card: it plays like any clip there (its light proxy; the file itself while there is none yet) */
const FootageClip: React.FC<{ m: MediaItem; at?: number; onAt: (f: number) => void; onLoad: () => void; onOpen: () => void }> = ({ m, at, onAt, onLoad, onOpen }) => {
  const [bad, setBad] = useState<string>(); // the proxy that did not load
  const src = m.proxy && m.proxy !== bad ? m.proxy : m.src;
  return (
    <div className="bc-foot">
      <Img key={src} className="bc-img main" src={imageUrl(src)} at={at} onAt={onAt} onLoad={onLoad} onClick={onOpen} onError={() => { if (src === m.proxy) setBad(src); }} />
      <span className="bc-foot-name">{m.id}</span>
    </div>
  );
};

/** A card is a title (optional), text and pictures: the first picture big, the rest as thumbnails to switch between. A card with nothing but pictures is just the picture. Everything else is in the right-click menu. */
const CardViewBase: React.FC<CardProps> = ({ b, media, selected, dim, editing, allTags, inGroup, isRef, onDown, onEdit, onPatch, onResize, onContext, onImageMenu, onLoad, onImage, onPatchOwn, page, header, judge, main, news, short, onShort }) => {
  const clip = media?.kind === 'video' ? media : undefined;
  const thumb = !clip && media?.thumb ? media.thumb.split('/').map(encodeURIComponent).join('/') : null;
  const imgs = cardImages(b);
  const files = cardFiles(b);
  const audioLabels = new Map(segments(b.text ?? '').flatMap((s) => s.t === 'img' && isAudioSrc(s.src) ? [[s.src, s.alt] as const] : []));
  const [pickSrc, setPickSrc] = useState<string | undefined>();
  useEffect(() => {
    const f = (e: Event) => { const d = (e as CustomEvent<{ id: string; src: string }>).detail; if (d.id === b.id) setPickSrc(d.src); };
    window.addEventListener('mv-card-pick', f);
    return () => window.removeEventListener('mv-card-pick', f);
  }, [b.id]);
  const cur = pickSrc && imgs.includes(pickSrc) ? pickSrc : imgs[0];
  // a click on the picture zooms it only when the card was already selected before that click
  const wasSel = useRef(false);
  const extraTags = b.tags.filter((t) => !inlineTags(b.text).includes(t.toLowerCase()) && !inlineTags(b.title).includes(t.toLowerCase()));
  const words = plainText(b.text);
  const audio = files.filter(isAudioSrc);
  const imageOnly = !editing && !!cur && !audio.length && !words && !extraTags.length && !thumb && !b.title && !page;
  const asking = !b.gen && !!cardAsk(b);
  const waiting = !!b.gen || !!b.proposal || asking;
  const made = judge ? generatedFiles(b) : [];
  const textual = showsText(b);
  const fixed = textual && typeof b.h === 'number' && b.h > 0;
  const open = usePlan((s) => s.board);
  const wordsWere = news?.was?.text !== undefined && !editing; // (the words are shown as they were changed: all of them matter)
  const brief = !editing && !wordsWere && (short === 'prompt' || short === 'long') ? short : undefined;
  const place = useMemo((): Place => ({ board: judge?.board ?? open, card: judge?.id ?? b.id }), [judge?.board, judge?.id, open, b.id]);
  return (
    <NameScope.Provider value={place}>
    <div
      data-id={b.id}
      data-pic={cur}
      className={`bcard ${b.kind === 'media' ? 'k-media' : ''} ${dim ? 'dim' : ''} ${selected ? 'sel' : ''} ${inGroup ? 'in-group' : ''} ${imageOnly ? 'img-only' : ''} ${isRef ? 'ref-card' : ''} ${fixed ? 'fixed-h' : ''} ${typeof b.textSize === 'number' ? 'sized' : ''} ${page ? 'pg-paged' : ''} ${news ? 'is-new' : ''} ${header ? 'pg-head' : ''} ${isRejected(b) ? 'rejected' : isApproved(b) ? 'approved' : ''} ${statusOf(b) === 'done' ? 'st-done' : ''} ${main?.on.size ? 'main-on' : ''}`}
      style={{ left: inGroup ? undefined : b.x, top: inGroup ? undefined : b.y, width: wOf(b), '--cw': `${wOf(b)}px`, height: fixed ? b.h : undefined, borderTopColor: b.color, '--bc-fs': typeof b.textSize === 'number' ? `${b.textSize}px` : undefined, '--blk': main?.color } as React.CSSProperties}
      onMouseDown={(e) => { wasSel.current = selected; onDown(e); }}
      onContextMenu={onContext}
      onDoubleClick={(e) => { e.stopPropagation(); if (!waiting && !(e.target as HTMLElement).closest('img, button, .bc-tag, .bc-foot')) onEdit(true); }}
    >
      {cur ? <Img at={b.frames?.[cur]} onAt={(f) => (onPatchOwn ?? onPatch)((x) => { (x.frames ??= {})[cur] = f; })} className="bc-img main" src={imageUrl(cur)} alt={b.title ?? ''} loading="lazy" decoding="async" draggable={false} onLoad={onLoad} onClick={() => { if (wasSel.current) onImage(cur); }} onContextMenu={(e) => onImageMenu(e, cur)} /> : null}
      {imgs.length > 1 ? (
        <div className="bc-thumbs">
          {imgs.map((src, i) => <Img key={src + i} className={`${src === cur ? 'on' : ''} ${main?.on.has(src) ? 'tl' : ''}`} src={imageUrl(src)} alt="" loading="lazy" draggable={false} onLoad={onLoad} onClick={() => setPickSrc(src)} onContextMenu={(e) => onImageMenu(e, src)} />)}
        </div>
      ) : null}
      {clip ? <FootageClip m={clip} at={b.frames?.[clip.src]} onAt={(f) => (onPatchOwn ?? onPatch)((x) => { (x.frames ??= {})[clip.src] = f; })} onLoad={onLoad} onOpen={() => { if (wasSel.current) onImage(clip.src); }} /> : null}
      {thumb ? <div className="thumb"><img src={thumb} /><span>{media!.id}</span></div> : null}
      {news && !editing ? <NewsStrip n={news} over={!!cur || !!clip || !!thumb} /> : null}
      {b.title && !editing ? <div className={`bc-title ${handleOf(b.title) ? 'named' : ''}`}>{b.title}</div> : null}
      {!editing ? audio.map((src, i) => <CardAudio key={`${src}-${i}`} src={src} label={audioLabels.get(src)} />) : null}
      {editing ? (
        <CardEditor b={b} allTags={allTags} onPatch={onPatch} onEdit={onEdit} />
      ) : (
        <>
          {news?.was ? <NewsFields n={news} b={b} /> : null}
          {(words || inlineTags(b.text).length) && b.kind !== 'media' && !(brief === 'prompt' && b.title) ? <div className={`bc-fit ${brief ? `brief ${brief}` : ''}`} onMouseDown={keepScrollbar} onDoubleClick={(e) => { if (onScrollbar(e)) e.stopPropagation(); }}>
            {wordsWere ? <NewsText n={news!} b={b}><RichText text={b.text!} pics={files} onLoad={onLoad} onImage={onImage} hideImages /></NewsText> : <RichText text={b.text!} pics={files} onLoad={onLoad} onImage={onImage} hideImages />}
          </div> : null}
          {short && !wordsWere && onShort ? <button className="bc-more" title={brief ? 'show all of the text' : 'show it in short'} onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onShort(); }}>{brief ? <><L.ChevronRight />{brief === 'prompt' ? 'prompt' : 'the rest'} · {wordsIn(b)} words</> : <><L.ChevronDown />in short</>}</button> : null}
          {extraTags.length ? <div className="bc-tags-row">{extraTags.map((t) => <span key={t} className="bc-tag" onClick={(e) => { e.stopPropagation(); const f = pl.get().tags; pl.set({ tags: f.includes(t) ? f.filter((x) => x !== t) : [...f, t] }); }}>#{t}</span>)}</div> : null}
          {b.proposal ? <ProposalBody b={b} /> : b.gen ? <PendingBody b={b} /> : asking ? (judge ? <AskBody b={b} at={judge} /> : <div className="bc-text dim">waiting for answers…</div>) : !b.text && !b.title && !files.length && !thumb && b.kind !== 'media' ? <div className="bc-text dim">double-click to write…</div> : null}
        </>
      )}
      {/* the cards the text refers to, at the foot of the card */}
      {b.text && b.kind !== 'media' && !brief ? <RefList text={b.text} pics={files} place={place} onLoad={onLoad} /> : null}
      {made.length && !editing ? <VerdictBar b={b} at={judge!} files={made} /> : null}
      {judge && !editing ? <SkillFooter b={b} at={judge} /> : null}
      {page ? (
        <button className="pg-badge" title={`open this page — ${page.count} card${page.count === 1 ? '' : 's'} on it`} onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); page.open(); }}>
          <L.Layers /> {page.count}
        </button>
      ) : null}
      {editing ? null : (
        <div className={`bc-corner ${cur || clip ? 'on-pic' : ''}`}>
          <CopyCard b={b} at={judge} current={cur} />
          {judge ? <CardMarks b={b} at={judge} /> : null}
          {judge ? <StatusMark b={b} at={judge} /> : null}
        </div>
      )}
      {main && !editing ? <MainButton main={main} asset={main.assets.find((a) => a.src === cur) ?? (b.kind === 'media' ? main.assets[0] : undefined)} /> : null}
      {header ? null : <Handles sides={Object.keys(EDGES)} title={textual ? 'drag any edge to resize; taller than the text = automatic height' : 'drag any edge to resize'} onResize={onResize} />}
    </div>
    </NameScope.Provider>
  );
};

const sameMain = (a?: BlockAssets, b?: BlockAssets) =>
  a === b || (!!a && !!b && a.color === b.color && a.on.size === b.on.size && [...a.on].every((s) => b.on.has(s))
    && a.assets.length === b.assets.length && a.assets.every((x, i) => x.src === b.assets[i].src && x.media === b.assets[i].media && x.at.id === b.assets[i].at.id && x.at.board === b.assets[i].at.board));

/** A card that none of what it shows has changed in is not drawn again (a board of cards, one of them being dragged, drew every card at every move).
 *  The functions it is handed are not compared: the board hands out ones that stay the same and run the latest. */
export const CardView = React.memo(CardViewBase, (p, n) => {
  const pk = Object.keys(p) as (keyof CardProps)[], nk = Object.keys(n) as (keyof CardProps)[];
  if (pk.length !== nk.length) return false;
  for (const k of nk) {
    const a = p[k], b = n[k];
    if (typeof b === 'function' && typeof a === 'function') continue;
    if (k === 'page') { const x = a as CardProps['page'], y = b as CardProps['page']; if (!!x !== !!y || x?.count !== y?.count) return false; }
    else if (k === 'judge') { const x = a as CardProps['judge'], y = b as CardProps['judge']; if (x?.board !== y?.board || x?.id !== y?.id) return false; }
    else if (k === 'main') { if (!sameMain(a as CardProps['main'], b as CardProps['main'])) return false; }
    else if (!Object.is(a, b)) return false;
  }
  return true;
});

/** A reference shown as a small numbered dot (`?` when the card it stood for is gone). Double-click goes to the source. */
export const RefDot: React.FC<{ b: BoardItem; no: number; missing: boolean; title: string; selected: boolean; inGroup?: boolean; onDown: (e: React.MouseEvent) => void; onContext: (e: React.MouseEvent) => void; onGo: () => void }> = ({ b, no, missing, title, selected, inGroup, onDown, onContext, onGo }) => (
  <div data-id={b.id} className={`bref ${selected ? 'sel' : ''} ${missing ? 'missing' : ''} ${inGroup ? 'in-group' : ''}`} style={{ left: inGroup ? undefined : b.x, top: inGroup ? undefined : b.y }}
    title={missing ? 'the card this pointed to is gone' : `${title} — reference ${no} · double-click to go to it · right-click to show it as the card`}
    onMouseDown={onDown} onContextMenu={onContext} onDoubleClick={(e) => { e.stopPropagation(); onGo(); }}>
    {missing ? '?' : no}
  </div>
);

/** A group: a border (and optional label) around cards that are laid out for you — vertical, horizontal, or a mosaic packed inside its width. */
export const GroupView: React.FC<{
  b: BoardItem;
  /** the board it is on */
  board: string;
  selected: boolean;
  editing: boolean;
  over: boolean;
  children: React.ReactNode;
  onDown: (e: React.MouseEvent) => void;
  onEdit: (on: boolean) => void;
  onPatch: (fn: (x: BoardItem) => void) => void;
  onResize: (e: React.MouseEvent, edge: Edge) => void;
  onContext: (e: React.MouseEvent) => void;
  /** the mosaic moved cards around (so link lines and hit boxes can be re-measured) */
  onLayout?: () => void;
  /** placed by the auto layout of the board or frame it is in (not by its own x / y) */
  placed?: boolean;
}> = ({ b, board, selected, editing, over, children, onDown, onEdit, onPatch, onResize, onContext, onLayout, placed }) => {
  const status = statusOf(b), verdict = verdictOf(b);
  const layout = b.layout === 'h' || b.layout === 'wrap' ? b.layout : 'v';
  const body = useRef<HTMLDivElement>(null);
  const last = useRef('');
  // mosaic: cards keep their own size and are packed into the group's width, each into the highest gap it fits (skyline packing)
  useLayoutEffect(() => {
    const el = body.current;
    if (layout !== 'wrap' || !el) return;
    const kids = () => [...el.children] as HTMLElement[];
    const run = () => {
      const U = 20, G = 20, n = Math.max(1, Math.floor((el.clientWidth + G) / U));
      const sky = new Array<number>(n).fill(0);
      const pos: string[] = [];
      for (const k of kids()) {
        k.style.position = 'absolute';
        const w = Math.min(n, Math.ceil((k.offsetWidth + G) / U)), h = k.offsetHeight;
        let bx = 0, by = Infinity;
        for (let x = 0; x + w <= n; x++) {
          let y = 0;
          for (let i = x; i < x + w; i++) if (sky[i] > y) y = sky[i];
          if (y < by) { by = y; bx = x; }
        }
        if (by === Infinity) { by = Math.max(...sky); bx = 0; }
        for (let i = bx; i < Math.min(n, bx + w); i++) sky[i] = by + h + G;
        const l = bx * U;
        if (k.style.left !== `${l}px`) k.style.left = `${l}px`;
        if (k.style.top !== `${by}px`) k.style.top = `${by}px`;
        pos.push(`${l},${by}`);
      }
      const height = Math.max(0, ...sky) - (kids().length ? G : 0);
      el.style.height = `${height}px`;
      const sig = `${pos.join(';')}|${height}`;
      if (sig !== last.current) { last.current = sig; onLayout?.(); }
    };
    run();
    const ro = new ResizeObserver(run);
    ro.observe(el);
    kids().forEach((k) => ro.observe(k));
    return () => {
      ro.disconnect();
      el.style.height = '';
      kids().forEach((k) => { k.style.position = ''; k.style.left = ''; k.style.top = ''; });
    };
  });
  const own = (e: React.SyntheticEvent) => !(e.target as HTMLElement).closest('.bcard');
  return (
    <div
      data-id={b.id}
      className={`bgroup l-${layout} ${selected ? 'sel' : ''} ${over ? 'over' : ''} ${placed ? 'placed' : ''} ${status === 'done' ? 'st-done' : ''} ${verdict ?? ''}`}
      style={{ left: placed ? undefined : b.x, top: placed ? undefined : b.y, width: layout === 'wrap' ? b.w ?? GROUP_W : undefined }}
      onMouseDown={(e) => { if (own(e)) onDown(e); }}
      onContextMenu={(e) => { if (own(e)) onContext(e); }}
      onDoubleClick={(e) => { if (own(e) && !(e.target as HTMLElement).closest('input')) onEdit(true); }}
    >
      {editing ? (
        <input className="bg-label" autoFocus placeholder="label (optional)" defaultValue={b.title ?? ''}
          onBlur={(e) => { onPatch((x) => { x.title = e.target.value.trim() || undefined; }); onEdit(false); }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLElement).blur(); }} />
      ) : b.title || status || verdict ? <div className="bg-label"><VerdictMark b={b} at={{ board, id: b.id }} /><StatusMark b={b} at={{ board, id: b.id }} />{b.title}</div> : null}
      <div className="bg-body" ref={body}>{children}</div>
      {!React.Children.count(children) ? <div className="bg-empty dim">empty — drag cards in</div> : null}
      {layout === 'wrap' ? <Handles sides={['w', 'e', 'se']} title="drag to change the width" onResize={onResize} /> : null}
    </div>
  );
};

export { cardImages };
