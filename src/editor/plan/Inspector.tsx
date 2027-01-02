// Plan inspector: the selected card in full — a roomy text editor (paste images, #tags), links, and for shots the
// prompt for the video model (composed from the shot + the characters, locations and styles it links to) with its
// reference images, timing and a one-click copy.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { cardLabel, outgoing } from '../../core/lyricBoard';
import { BOARD_LAYOUTS, cardImages, isVideoSrc, picAlts, withAlt, withFootage, MAIN, refTarget, boardCards, boardExists, frameMap, FRAME_H, FRAME_MIN_H, FRAME_MIN_W, FRAME_W, isBox, pictureOnly, GROUP_LAYOUTS, GROUP_W, cardTags, composePrompt, fmt, imageUrl, inlineTags, sectionOfRef, TIMELINE, isBlock, blockName } from '../../core/plan';
import type { BoardItem } from '../../core/types';
import { setSetting, useSetting } from '../settingsStore';
import { store, useStore } from '../store';
import { Img, NameScope, TextEditor } from './Card';
import { editBoard, generateImage, genInfo, GLOBAL_HINT, LOCAL_HINT, makePages, setReach, unmakePage, type GenInfo } from './actions';
import { pl, usePlan } from './state';
import { blockStates, makeMain, unmark } from './blocks';

const NO_ITEMS: BoardItem[] = [];

export const PlanInspector: React.FC<{ boardId: string }> = ({ boardId }) => {
  const cards = useStore((s) => boardCards(s.project, boardId) ?? NO_ITEMS);
  const sel = usePlan((s) => s.sel);
  const picked = cards.filter((c) => sel.includes(c.id));
  if (picked.length === 1 && picked[0].kind === 'ref') return <RefPanel b={picked[0]} boardId={boardId} />;
  if (picked.length === 1 && picked[0].kind === 'group') return <GroupPanel b={picked[0]} cards={cards} boardId={boardId} />;
  if (picked.length === 1 && isBlock(picked[0])) return <BlockPanel b={picked[0]} cards={cards} boardId={boardId} />;
  if (picked.length === 1 && picked[0].kind === 'frame') return <FramePanel b={picked[0]} cards={cards} boardId={boardId} />;
  if (picked.length === 1) return <NameScope.Provider value={{ board: boardId, card: picked[0].id }}><CardPanel b={picked[0]} cards={cards} boardId={boardId} /></NameScope.Provider>;
  return <Overview cards={cards} picked={picked} boardId={boardId} />;
};

const Overview: React.FC<{ cards: BoardItem[]; picked: BoardItem[]; boardId: string }> = ({ cards, picked, boardId }) => {
  const global = useStore((s) => !!(boardId === MAIN ? s.project.plan?.mainGlobal : s.project.plan?.boards.find((b) => b.id === boardId)?.global));
  const local = useStore((s) => !!(boardId === MAIN ? s.project.plan?.mainLocal : s.project.plan?.boards.find((b) => b.id === boardId)?.local));
  const real = cards.filter((c) => !isBox(c) && c.kind !== 'ref');
  const tags = useMemo(() => {
    const m = new Map<string, number>();
    real.forEach((c) => cardTags(c).forEach((t) => m.set(t, (m.get(t) ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24);
  }, [cards]);
  return (
    <div className="plan-insp">
      <div className="pi-h"><b>{picked.length > 1 ? `${picked.length} cards selected` : 'Board'}</b></div>
      <div className="pi-body">
        <div>{real.length} card{real.length === 1 ? '' : 's'}</div>
        {picked.length ? null : <label className="chk" title={GLOBAL_HINT}><input type="checkbox" checked={global} onChange={(e) => setReach(boardId, e.target.checked ? 'global' : undefined)} /> global references</label>}
        {picked.length ? null : <label className="chk" title={LOCAL_HINT}><input type="checkbox" checked={local} onChange={(e) => setReach(boardId, e.target.checked ? 'local' : undefined)} /> local only references</label>}
        {tags.length ? <div className="pi-counts">{tags.map(([t, n]) => <span key={t} className={`chip ${pl.get().tags.includes(t) ? 'on' : ''}`} onClick={() => { const f = pl.get().tags; pl.set({ tags: f.includes(t) ? f.filter((x) => x !== t) : [...f, t] }); }}>#{t} <i>{n}</i></span>)}</div> : null}
        <div className="pi-tips dim">
          <p><b>Cards and tags:</b> double-click the canvas for a card, paste text or images, type <code>#tags</code> in the text and filter by them on the left.</p>
          <p><b>Links:</b> link a card to the cards it builds on (right-click → Link, or type <code>[[Name]]</code>) — their text and pictures are folded into its prompt, so a described character or place stays the same in every shot.</p>
          <p><b>Plan along the song:</b> block the song out into sections on the timeline below (double-click splits, drag a boundary to move it, Enter names a section), then drag sections onto a board: each comes as a reference showing its time in, out and length.</p>
          <p><b>Copy / paste:</b> pasting cards asks: a copy, a reference (a numbered dot; right-click → show as card to edit the original from there) or a link (to the selected cards).</p>
          <p><b>Tidy up:</b> right-click cards to group, combine, link, tag or send them to another board.</p>
          <p><b>Frames:</b> draw one with the frame button above the canvas, or press Ctrl/⌘+F (also in the right-click menu: Frame selection). Click it to select it; drag its label to move it with what is in it (a drag inside it selects cards). Enter labels it. <code>@name</code> looks in the card's own frame first, then outwards, then up the pages, then on boards with global references.</p>
          <p><b>Pages:</b> right-click a card → Make it a page. Its cards then live on that page (the counter on the card opens it); pages are listed under their board on the left.</p>
        </div>
      </div>
    </div>
  );
};

const RefPanel: React.FC<{ b: BoardItem; boardId: string }> = ({ b, boardId }) => {
  const t = useStore((s) => refTarget(s.project, b.ref));
  const sec = useStore((s) => sectionOfRef(s.project, b.ref));
  const view = b.refView ?? 'index';
  return (
    <div className="plan-insp">
      <div className="pi-h"><b className="grow">Reference</b></div>
      <div className="pi-body">
        <div>{t ? <>stands for {b.ref?.board === TIMELINE ? 'the section' : ''} “{cardLabel(t.card)}”</> : <span className="warn">the {b.ref?.board === TIMELINE ? 'section' : 'card'} it pointed to is gone</span>}</div>
        {sec ? <div className="pi-row"><label>time</label><span>{fmt(sec.start)} → {fmt(sec.end)} <span className="dim">· {(sec.end - sec.start).toFixed(2)} s · set on the timeline</span></span></div> : null}
        <div className="pi-row"><label>show as</label>
          {(['index', 'card'] as const).map((v) => <button key={v} className={view === v ? 'on' : ''} onClick={() => editBoard(boardId, (d) => { const x = d.board.find((y) => y.id === b.id); if (x) x.refView = v; })}>{v === 'index' ? 'Index' : 'Card'}</button>)}
          {b.ref ? <button onClick={() => pl.goTo(b.ref!)}>{b.ref.board === TIMELINE ? 'show on the timeline' : 'go to the source'}</button> : null}
        </div>
        <div className="dim">A reference shows another card here. As a card it is still editable — what you type goes to the source, so every reference updates.</div>
      </div>
    </div>
  );
};

const GroupPanel: React.FC<{ b: BoardItem; cards: BoardItem[]; boardId: string }> = ({ b, boardId }) => {
  const edit = (fn: (x: BoardItem) => void) => editBoard(boardId, (d) => { const x = d.board.find((y) => y.id === b.id); if (x) fn(x); });
  return (
    <div className="plan-insp">
      <div className="pi-h"><span className="kind">Group</span><b className="grow">{b.title || 'unlabelled'}</b></div>
      <div className="pi-body" key={b.id}>
        <input className="pi-title" placeholder="label (optional)" defaultValue={b.title ?? ''} onBlur={(e) => edit((x) => { x.title = e.target.value.trim() || undefined; })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLElement).blur(); }} />
        <div className="pi-row"><label>layout</label>
          {GROUP_LAYOUTS.map((l) => <button key={l.id} className={(b.layout ?? 'v') === l.id ? 'on' : ''} onClick={() => edit((x) => { x.layout = l.id; if (l.id === 'wrap' && !x.w) x.w = GROUP_W; })}>{l.label}</button>)}
        </div>
        {(b.layout ?? 'v') === 'wrap' ? <div className="pi-row"><label>width</label><input type="number" min={240} step={20} value={b.w ?? GROUP_W} onChange={(e) => edit((x) => { x.w = Math.max(240, Number(e.target.value) || GROUP_W); })} onKeyDown={(e) => e.stopPropagation()} /></div> : null}
        <div className="dim">{b.members?.length ?? 0} card(s). Drag cards in or out; vertical and horizontal groups size themselves to their cards, mosaic packs them into its width, filling the gaps.</div>
      </div>
    </div>
  );
};

const FramePanel: React.FC<{ b: BoardItem; cards: BoardItem[]; boardId: string }> = ({ b, cards, boardId }) => {
  const edit = (fn: (x: BoardItem) => void, merge?: string) => editBoard(boardId, (d) => { const x = d.board.find((y) => y.id === b.id); if (x) fn(x); }, merge);
  const held = frameMap(cards);
  const n = cards.filter((c) => held.get(c.id) === b.id).length;
  const size = (k: 'w' | 'h', def: number, min: number) => <input type="number" min={min} step={20} value={b[k] ?? def} onChange={(e) => edit((x) => { x[k] = Math.max(min, Number(e.target.value) || def); }, `frame-size-${b.id}`)} onKeyDown={(e) => e.stopPropagation()} />;
  return (
    <div className="plan-insp">
      <div className="pi-h"><span className="kind">Frame</span><b className="grow">{b.title || 'unlabelled'}</b></div>
      <div className="pi-body" key={b.id}>
        <input className="pi-title" placeholder="label (optional)" key={b.title ?? ''} defaultValue={b.title ?? ''} onBlur={(e) => { const v = e.target.value.trim(); if (v !== (b.title ?? '')) edit((x) => { x.title = v || undefined; }); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLElement).blur(); }} />
        <div className="pi-row"><label>layout</label>
          <select value={b.layout ?? ''} onChange={(e) => edit((x) => { const v = e.target.value as BoardItem['layout'] | ''; if (v) x.layout = v; else delete x.layout; })} onKeyDown={(e) => e.stopPropagation()}>
            <option value="">auto (across what it is in)</option>
            {BOARD_LAYOUTS.map((l) => <option key={l.id} value={l.id}>{l.label.toLowerCase()} — {l.hint}</option>)}
          </select>
        </div>
        {b.layout === 'free'
          ? <div className="pi-row"><label>size</label>{size('w', FRAME_W, FRAME_MIN_W)}<span className="dim">×</span>{size('h', FRAME_H, FRAME_MIN_H)}</div>
          : <div className="pi-row"><label>width</label>{b.w === undefined ? <button onClick={() => edit((x) => { x.w = FRAME_W; })} title="a fixed width: a column's cards get as wide as it is, rows wrap in it">as wide as what it holds</button> : <>{size('w', FRAME_W, FRAME_MIN_W)}<button onClick={() => edit((x) => { delete x.w; })} title="as wide as what it holds">auto</button></>}</div>}
        <div className="dim">{n} thing{n === 1 ? '' : 's'} directly in it. {b.layout === 'free' ? 'Drag cards in or out; they stay where they are put. While it is selected, drag its label (or the grip above it) to move it with its contents, or an edge to resize its bounds.' : 'It lays them out itself, in order: drag a card to where it should go (the line shows where), Ctrl/⌘ while letting go places it absolutely. It is as tall as what it holds.'} A drag inside it box-selects.</div>
      </div>
    </div>
  );
};

/** a block: its section, and the pictures / clips in it with what of them is on the editor timeline there */
const BlockPanel: React.FC<{ b: BoardItem; cards: BoardItem[]; boardId: string }> = ({ b, cards, boardId }) => {
  const project = useStore((s) => s.project);
  const media = useStore((s) => s.media);
  const st = useMemo(() => blockStates(project, boardId, media).get(b.id), [project, boardId, media, b.id]);
  const sec = st?.sec, name = blockName(project, b);
  const rename = (v: string) => editBoard(TIMELINE, (d) => { const x = d.board.find((y) => y.id === b.ref!.id); if (x) x.title = v || undefined; });
  const label = (id: string) => { const c = cards.find((x) => x.id === id); return c ? cardLabel(c) : id; };
  return (
    <div className="plan-insp">
      <div className="pi-h"><span className="kind">Block</span><b className="grow">{name}</b></div>
      <div className="pi-body" key={b.id}>
        {sec ? <>
          <input className="pi-title" placeholder="section name" key={name} defaultValue={sec.card.title ?? ''} onBlur={(e) => { const v = e.target.value.trim(); if (v !== (sec.card.title ?? '')) rename(v); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLElement).blur(); }} />
          <div className="pi-row"><label>time</label><span>{fmt(sec.start)} → {fmt(sec.end)} <span className="dim">· {(sec.end - sec.start).toFixed(2)} s · set on the plan timeline</span></span></div>
          <div className="pi-row"><button onClick={() => pl.set({ timeline: true, tlFocus: { id: sec.card.id, n: Date.now() } })}><L.LocateFixed /> show on the plan timeline</button></div>
        </> : <div className="warn">the section this block stood for is gone from the plan timeline</div>}
        {st?.total ? (
          <div className="pi-assets">
            <div className="dim">{st.marked} of {st.total} on the editor timeline here</div>
            {[...st.cards].flatMap(([id, c]) => c.assets.map((a) => (
              <div key={`${id}:${a.src}`} className={`pi-asset ${c.on.has(a.src) ? 'on' : ''}`}>
                {a.video ? <L.Film /> : <L.Image />}
                <span className="grow" title={a.src}>{label(id)} · <span className="dim">{a.media ?? a.src.split('/').pop()}</span></span>
                {sec ? <button className={c.on.has(a.src) ? 'on' : ''} onClick={() => (c.on.has(a.src) ? unmark(boardId, b.id, a) : void makeMain(boardId, b.id, a).catch((e) => pl.toast(`not put on the timeline: ${e?.message ?? e}`)))}>
                  {c.on.has(a.src) ? 'on timeline' : 'make main'}
                </button> : null}
              </div>
            )))}
          </div>
        ) : null}
        <div className="dim">A block is a frame for this part of the song. Put cards in it: their pictures and clips are candidates for the editor timeline here. "Make main" puts one there for the section's span (in place of the clip the block put there before); a clip generated in a block with nothing on the timeline goes there by itself. Edit it freely in the editor: it stays marked while a clip of it overlaps the section, and so does anything else of the block's you put there.</div>
      </div>
    </div>
  );
};

/** local image generation for a card: DreamLite Mobile, a few seconds a picture once the model is warm (size and steps: Settings → AI → Generation) */
const GenerateImage: React.FC<{ b: BoardItem; boardId: string; prompt: string }> = ({ b, boardId, prompt }) => {
  const [info, setInfo] = useState<GenInfo | null>(null);
  const size = useSetting('gen.localSize'); // shared with the AI panel
  const [busy, setBusy] = useState(0);
  useEffect(() => { void genInfo().then(setInfo).catch(() => setInfo(null)); }, []);
  if (!info) return null;
  const sz = info.sizes.find((s) => s.id === size) ?? info.sizes.find((s) => s.id === '1024') ?? info.sizes[0];
  const go = (n: number) => {
    setBusy((v) => v + n);
    for (let i = 0; i < n; i++) {
      const t0 = Date.now();
      generateImage(boardId, b.id, prompt, sz).then(() => pl.toast(`image ready · ${((Date.now() - t0) / 1000).toFixed(1)} s`), (e) => pl.toast(`generate failed: ${e instanceof Error ? e.message : e}`)).finally(() => setBusy((v) => v - 1));
    }
  };
  return (
    <>
      <div className="pi-sec">Generate image <span className="dim">local · DreamLite Mobile</span></div>
      {info.ready ? (
        <div className="pi-row">
          <select value={sz.id} onChange={(e) => setSetting('gen.localSize', e.target.value as never)} title="smaller is faster">
            {info.sizes.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <button onClick={() => go(1)} disabled={!prompt.trim()}><L.Sparkles /> Generate{busy ? ` (${busy})` : ''}</button>
          <button onClick={() => go(4)} disabled={!prompt.trim()} title="four variations (random seeds)">×4</button>
          {!info.loaded ? <span className="dim">first one loads the model</span> : null}
        </div>
      ) : <div className="dim">needs the MFLUX env — setup at the top of analyze/imgworker.py</div>}
    </>
  );
};

/** a description per picture (the alt text of its ![…](src)): shown on hover, searched, read by the AI */
const PicDescriptions: React.FC<{ b: BoardItem; edit: (fn: (x: BoardItem) => void) => void }> = ({ b, edit }) => {
  const pics = cardImages(b);
  if (!pics.length) return null;
  const alts = picAlts(b);
  return (
    <>
      <div className="pi-sec">Picture descriptions</div>
      {pics.map((src) => (
        <div key={src} className="pi-row pi-alt">
          {isVideoSrc(src) ? <span className="pi-alt-pic"><L.Film /></span> : <Img className="pi-alt-pic" src={imageUrl(src)} title={src} />}
          <input defaultValue={alts.get(src) ?? ''} key={`${src}:${alts.get(src) ?? ''}`} placeholder="what is in it — subject, framing, light, mood"
            onBlur={(e) => { const v = e.target.value.trim(); if (v !== (alts.get(src) ?? '')) edit((x) => { const w = withAlt(x, src, v); if (w) { x.text = w.text; x.image = w.image; } }); }}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLElement).blur(); }} />
        </div>
      ))}
    </>
  );
};

/** free key → value metadata (mood, shot, lens, status…): edit a value, clear it to remove, add one at the bottom */
const MetaFields: React.FC<{ b: BoardItem; edit: (fn: (x: BoardItem) => void) => void }> = ({ b, edit }) => {
  const [k, setK] = useState('');
  const entries = Object.entries(b.meta ?? {});
  const put = (key: string, v: string) => edit((x) => {
    const m = { ...(x.meta ?? {}) };
    if (v.trim()) m[key] = v.trim(); else delete m[key];
    if (Object.keys(m).length) x.meta = m; else delete x.meta;
  });
  const keyDown = (e: React.KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLElement).blur(); };
  return (
    <>
      <div className="pi-sec">Details</div>
      {entries.map(([key, v]) => (
        <div key={key} className="pi-row">
          <label title={key}>{key}</label>
          <input defaultValue={v} key={`${key}:${v}`} placeholder="(cleared: removed)" onBlur={(e) => { if (e.target.value.trim() !== v) put(key, e.target.value); }} onKeyDown={keyDown} />
        </div>
      ))}
      <div className="pi-row pi-meta-new">
        <input value={k} onChange={(e) => setK(e.target.value)} placeholder="+ field" onKeyDown={keyDown} />
        <input key={entries.length} placeholder="value" disabled={!k.trim()} onBlur={(e) => { const key = k.trim().slice(0, 40); if (key && e.target.value.trim()) { put(key, e.target.value); setK(''); } }} onKeyDown={keyDown} />
      </div>
    </>
  );
};

const CardPanel: React.FC<{ b: BoardItem; cards: BoardItem[]; boardId: string }> = ({ b, cards, boardId }) => {
  const edit = (fn: (x: BoardItem) => void, merge?: string) => editBoard(boardId, (d) => { const x = d.board.find((y) => y.id === b.id); if (x) fn(x); }, merge);
  const pageSize = useStore((s) => (b.page && boardExists(s.project, b.page) ? boardCards(s.project, b.page).length : -1));
  const hasPage = pageSize >= 0;
  const links = outgoing(b, cards).map((id) => cards.find((c) => c.id === id)!).filter(Boolean);
  const usedBy = cards.filter((c) => c.id !== b.id && outgoing(c, cards).includes(b.id));
  const media = useStore((s) => s.media);
  const comp = useMemo(() => { const all = boardCards(withFootage(store.state.project, media), boardId); return composePrompt(all.find((c) => c.id === b.id) ?? b, all); }, [b, cards, media]);
  const allTags = useMemo(() => [...new Set(cards.flatMap(cardTags))], [cards]);
  const explicit = b.links ?? [];
  const prompt = b.prompt ?? comp.prompt;
  const candidates = cards.filter((c) => c.id !== b.id && !explicit.includes(c.id) && !isBox(c));
  const reveal = (id: string) => pl.set({ sel: [id], focus: { id, n: Date.now() } });
  return (
    <div className="plan-insp">
      <div className="pi-h"><b className="grow">{cardLabel(b)}</b></div>
      <div className="pi-body" key={b.id}>
        {b.image ? <Img className="pi-img" src={imageUrl(b.image)} title={b.image} /> : null}
        <div className="pi-row">
          <label>title</label>
          <input className="pi-title" defaultValue={b.title ?? ''} key={`title-${b.title ?? ''}`} placeholder="optional — @name lets other cards refer to it" onBlur={(e) => edit((x) => { x.title = e.target.value.trim() || undefined; })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLElement).blur(); }} />
        </div>
        {pictureOnly(b) ? null : (
          <TextEditor value={b.text ?? ''} tags={allTags} rows={6} className="pi-text"
            placeholder="Write. Paste images, type #tags, @ for named cards, link with [[first words]]."
            onCommit={(v) => edit((x) => { x.text = v; })} />
        )}
        <div className="pi-row">
          <label>tags</label>
          <input defaultValue={b.tags.join(', ')} key={b.tags.join(',')} placeholder="comma separated" onBlur={(e) => edit((x) => { x.tags = e.target.value.split(',').map((t) => t.trim().replace(/^#/, '').toLowerCase()).filter(Boolean); })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLElement).blur(); }} />
        </div>
        {inlineTags(b.text).length ? <div className="pi-row"><label /><div className="pi-chips">{inlineTags(b.text).map((t) => <span key={t} className="chip" title="written in the text">#{t}</span>)}</div></div> : null}
        <PicDescriptions b={b} edit={edit} />
        <MetaFields b={b} edit={edit} />

        {b.kind !== 'group' && b.kind !== 'ref' ? (
          <>
            <div className="pi-sec">Page</div>
            <div className="pi-row">
              {hasPage ? (
                <>
                  <button onClick={() => pl.open(b.page!)} title="open the page: its cards, with this card as its heading"><L.FolderOpen /> open · {pageSize} card{pageSize === 1 ? '' : 's'}</button>
                  <button onClick={() => unmakePage(boardId, b.id)} title="the page goes; its cards move onto this board beside the card"><L.FolderOutput /> remove page</button>
                </>
              ) : <button onClick={() => makePages(boardId, [b.id])} title="this card becomes the heading of a page of its own"><L.FilePlus /> make it a page</button>}
            </div>
          </>
        ) : null}

        <div className="pi-sec">Links</div>
        <div className="pi-chips">
          {links.map((c) => (
            <span key={c.id} className="chip link" onClick={() => reveal(c.id)} title="show on the board">
              {cardLabel(c)}{explicit.includes(c.id) ? <L.X onClick={(e) => { e.stopPropagation(); edit((x) => { x.links = (x.links ?? []).filter((l) => l !== c.id); }); }} /> : null}
            </span>
          ))}
          <select value="" onChange={(e) => { const id = e.target.value; if (id) edit((x) => { x.links = [...new Set([...(x.links ?? []), id])]; }); }}>
            <option value="">+ link to…</option>
            {candidates.slice(0, 200).map((c) => <option key={c.id} value={c.id}>{cardLabel(c)}</option>)}
          </select>
        </div>
        {usedBy.length ? (
          <>
            <div className="pi-sec">Used by</div>
            <div className="pi-chips">{usedBy.map((c) => <span key={c.id} className="chip link" onClick={() => reveal(c.id)}>{cardLabel(c)}</span>)}</div>
          </>
        ) : null}

        {(
          <>
            <div className="pi-sec">Camera &amp; prompt</div>
            <div className="pi-row"><label>camera</label><input defaultValue={b.camera ?? ''} key={b.camera ?? ''} placeholder="lens, movement, framing — e.g. slow dolly in, 35 mm" onBlur={(e) => edit((x) => { x.camera = e.target.value.trim() || undefined; })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLElement).blur(); }} /></div>
            <div className="pi-sec">Prompt <span className="dim">for the video model — the text, camera and linked cards</span></div>
            <TextEditor key={`${b.id}:${b.prompt ?? ''}:${comp.prompt}`} value={prompt} tags={[]} rows={7} className="pi-text" noSkills placeholder="the prompt is composed from this shot and the cards it links to"
              onCommit={(v) => edit((x) => { x.prompt = v.trim() === comp.prompt.trim() || !v.trim() ? undefined : v; })} />
            <div className="pi-row">
              <button onClick={() => void navigator.clipboard.writeText(prompt).then(() => pl.toast('prompt copied'))} disabled={!prompt.trim()}><L.Copy /> Copy prompt</button>
              {b.prompt !== undefined ? <button onClick={() => edit((x) => { delete x.prompt; })} title="forget the edits; compose it again from the shot and its links"><L.RotateCcw /> recompose</button> : <span className="dim">composed · edit to keep your wording</span>}
            </div>
            {comp.used.length ? <div className="dim pi-from">built from: {comp.used.map((c) => cardLabel(c)).join(' · ')}</div> : <div className="dim pi-from">link the cards it builds on (a character, a place, a look) to add their descriptions here.</div>}
            <GenerateImage b={b} boardId={boardId} prompt={prompt} />
            <div className="pi-sec">Reference images <span className="dim">{comp.refs.length}</span></div>
            <div className="pi-refs">
              {comp.refs.length ? comp.refs.map((r) => <a key={r.src} href={imageUrl(r.src)} target="_blank" rel="noreferrer" title={`${r.src} — from ${r.from}`}><Img src={imageUrl(r.src)} loading="lazy" /><span>{r.from}</span></a>) : <span className="dim">paste images into this card or the cards it links to — they gather here, ready to attach to the model.</span>}
            </div>
          </>
        )}
        {b.source ? <div className="dim pi-from">AI · {b.source.model} · {b.source.at.slice(0, 16).replace('T', ' ')}{b.source.prompt ? ` · ${b.source.prompt}` : ''}</div> : null}
      </div>
    </div>
  );
};
