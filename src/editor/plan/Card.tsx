// One card on a Plan board: title, text (#tags, [[mentions]]) and its images (first big, the rest as thumbnails), plus the
// editor that turns a pasted or dropped image into an inline `![](ideas/…)`. Images live in the text, so every card can hold several.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cardImages, GROUP_W, imageUrl, isVideoSrc, inlineTags, plainText, segments, wOf } from '../../core/plan';
import type { BoardItem, MediaItem } from '../../core/types';
import { mediaRef } from '../../core/storyboard';
import { RefThumb } from '../stock';
import { isImageFile, uploadImage } from './actions';
import { pl } from './state';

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

/** text with its images shown, #tags as chips (click filters the board) and [[mentions]] marked */
export const RichText: React.FC<{ text: string; onLoad?: () => void; onImage?: (src: string) => void; hideImages?: boolean }> = ({ text, onLoad, onImage, hideImages }) => (
  <div className="bc-text">
    {segments(text).map((s, i) =>
      s.t === 'text' ? <React.Fragment key={i}>{s.v}</React.Fragment>
        : s.t === 'img' ? (hideImages ? null : <Img key={i} className="bc-img" src={imageUrl(s.src)} alt={s.alt} loading="lazy" decoding="async" draggable={false} onLoad={onLoad} onClick={() => onImage?.(s.src)} />)
          : s.t === 'tag' ? <span key={i} className={`bc-tag ${pl.get().tags.includes(s.v.toLowerCase()) ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); const t = s.v.toLowerCase(); const cur = pl.get().tags; pl.set({ tags: cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t] }); }}>#{s.v}</span>
            : <span key={i} className="bc-ref">{s.v}</span>)}
  </div>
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

/** a textarea that takes pasted images and suggests existing #tags while you type one */
export const TextEditor: React.FC<{
  value: string;
  tags: string[];
  rows?: number;
  autoFocus?: boolean;
  placeholder?: string;
  onCommit: (v: string) => void;
  onChange?: (v: string) => void;
  className?: string;
  /** size to the text, no scrollbar (the in-card editor) */
  grow?: boolean;
}> = ({ value, tags, rows = 4, autoFocus, placeholder, onCommit, onChange, className, grow }) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [partial, setPartial] = useState<string | null>(null);
  const img = imageHandlers(setBusy);
  const fit = () => { const ta = ref.current; if (grow && ta) { ta.style.height = '0'; ta.style.height = `${ta.scrollHeight}px`; } };
  useLayoutEffect(fit, []);
  const sync = () => {
    const ta = ref.current;
    if (!ta) return;
    fit();
    onChange?.(ta.value);
    const m = ta.value.slice(0, ta.selectionStart).match(/(?:^|[\s(\[,;])#([\p{L}\p{N}_/-]*)$/u);
    setPartial(m ? m[1].toLowerCase() : null);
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
        onBlur={(e) => { setPartial(null); onCommit(e.target.value); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Tab' && hits.length) { e.preventDefault(); pick(hits[0]); }
          else if (e.key === 'Escape') { e.preventDefault(); (e.target as HTMLElement).blur(); }
          else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); (e.target as HTMLElement).blur(); }
        }}
        {...img}
      />
      {busy ? <div className="bc-busy"><span className="spin" /> saving image…</div> : null}
      {hits.length ? <div className="bc-suggest">{hits.map((t) => <span key={t} className="chip" onMouseDown={(e) => { e.preventDefault(); pick(t); }}>#{t}</span>)}<i className="dim">Tab</i></div> : null}
    </div>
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
  onResize: (e: React.MouseEvent) => void;
  onContext: (e: React.MouseEvent) => void;
  /** right-click on one of the card's pictures */
  onImageMenu: (e: React.MouseEvent, src: string) => void;
  onLoad: () => void;
  onImage: (src: string) => void;
  /** edits that belong to this node itself rather than the card it shows (a reference's own resting video frame) */
  onPatchOwn?: (fn: (x: BoardItem) => void) => void;
}

/** ask a card to show one of its pictures (after "make main") */
export const showImage = (id: string, src: string) => window.dispatchEvent(new CustomEvent('mv-card-pick', { detail: { id, src } }));

/** A card is a title (optional), text and pictures: the first picture big, the rest as thumbnails to switch between. A card with nothing but pictures is just the picture. Everything else is in the right-click menu. */
export const CardView: React.FC<CardProps> = ({ b, media, selected, dim, editing, allTags, inGroup, isRef, onDown, onEdit, onPatch, onResize, onContext, onImageMenu, onLoad, onImage, onPatchOwn }) => {
  const thumb = media?.thumb ? '/' + media.thumb.split('/').map(encodeURIComponent).join('/') : null;
  const imgs = cardImages(b);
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
  const imageOnly = !editing && !!cur && !words && !extraTags.length && !b.stock && !thumb;
  return (
    <div
      data-id={b.id}
      className={`bcard ${b.kind === 'stock' || b.kind === 'media' ? `k-${b.kind}` : ''} ${dim ? 'dim' : ''} ${selected ? 'sel' : ''} ${inGroup ? 'in-group' : ''} ${imageOnly ? 'img-only' : ''} ${isRef ? 'ref-card' : ''}`}
      style={{ left: inGroup ? undefined : b.x, top: inGroup ? undefined : b.y, width: wOf(b), borderTopColor: b.color }}
      onMouseDown={(e) => { wasSel.current = selected; onDown(e); }}
      onContextMenu={onContext}
      onDoubleClick={(e) => { e.stopPropagation(); if (!(e.target as HTMLElement).closest('img, .bc-tag')) onEdit(true); }}
    >
      {cur ? <Img at={b.frames?.[cur]} onAt={(f) => (onPatchOwn ?? onPatch)((x) => { (x.frames ??= {})[cur] = f; })} className="bc-img main" src={imageUrl(cur)} alt={b.title ?? ''} loading="lazy" decoding="async" draggable={false} onLoad={onLoad} onClick={() => { if (wasSel.current) onImage(cur); }} onContextMenu={(e) => onImageMenu(e, cur)} /> : null}
      {imgs.length > 1 ? (
        <div className="bc-thumbs">
          {imgs.map((src, i) => <Img key={src + i} className={src === cur ? 'on' : ''} src={imageUrl(src)} alt="" loading="lazy" draggable={false} onLoad={onLoad} onClick={() => setPickSrc(src)} onContextMenu={(e) => onImageMenu(e, src)} />)}
        </div>
      ) : null}
      {b.stock ? <RefThumb r={b.stock} draggable={false} /> : null}
      {thumb ? <div className="thumb"><img src={thumb} /><span>{media!.id}</span></div> : null}
      {editing ? (
        <>
          <TextEditor value={b.text ?? ''} tags={allTags} autoFocus grow rows={1} placeholder="write — #tags, paste images" onCommit={(v) => { onPatch((x) => { x.text = v; }); onEdit(false); }} />
        </>
      ) : (
        <>
          {(words || inlineTags(b.text).length) && b.kind !== 'media' ? <RichText text={b.text!} onLoad={onLoad} hideImages /> : null}
          {extraTags.length ? <div className="bc-tags-row">{extraTags.map((t) => <span key={t} className="bc-tag" onClick={(e) => { e.stopPropagation(); const f = pl.get().tags; pl.set({ tags: f.includes(t) ? f.filter((x) => x !== t) : [...f, t] }); }}>#{t}</span>)}</div> : null}
          {!b.text && !imgs.length && !b.stock && !thumb && b.kind !== 'media' ? <div className="bc-text dim">double-click to write…</div> : null}
        </>
      )}
      <div className="bc-resize" title="drag to resize" onMouseDown={onResize} />
    </div>
  );
};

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
  selected: boolean;
  editing: boolean;
  over: boolean;
  children: React.ReactNode;
  onDown: (e: React.MouseEvent) => void;
  onEdit: (on: boolean) => void;
  onPatch: (fn: (x: BoardItem) => void) => void;
  onResize: (e: React.MouseEvent) => void;
  onContext: (e: React.MouseEvent) => void;
  /** the mosaic moved cards around (so link lines and hit boxes can be re-measured) */
  onLayout?: () => void;
}> = ({ b, selected, editing, over, children, onDown, onEdit, onPatch, onResize, onContext, onLayout }) => {
  const layout = b.layout ?? 'v';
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
      className={`bgroup l-${layout} ${selected ? 'sel' : ''} ${over ? 'over' : ''}`}
      style={{ left: b.x, top: b.y, width: layout === 'wrap' ? b.w ?? GROUP_W : undefined }}
      onMouseDown={(e) => { if (own(e)) onDown(e); }}
      onContextMenu={(e) => { if (own(e)) onContext(e); }}
      onDoubleClick={(e) => { if (own(e) && !(e.target as HTMLElement).closest('input')) onEdit(true); }}
    >
      {editing ? (
        <input className="bg-label" autoFocus placeholder="label (optional)" defaultValue={b.title ?? ''}
          onBlur={(e) => { onPatch((x) => { x.title = e.target.value.trim() || undefined; }); onEdit(false); }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLElement).blur(); }} />
      ) : b.title ? <div className="bg-label">{b.title}</div> : null}
      <div className="bg-body" ref={body}>{children}</div>
      {!React.Children.count(children) ? <div className="bg-empty dim">empty — drag cards in</div> : null}
      {layout === 'wrap' ? <div className="bc-resize" title="drag to change the width" onMouseDown={onResize} /> : null}
    </div>
  );
};

export { cardImages };
