// Plan → Generate: what (text / images / video), through which gateway, with which model — then the prompt (`@card` =
// the selected cards, `@name` = a named card), the references it brings, the model's own parameters, the price, a
// preview of the exact request, and Generate, which puts waiting cards on the board.
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { cleanParams, composeRequest, voiceCards, voicesIn, fmtCost, hasPrice, focusCards, promptPlace, GEN_WHATS, mediaName, mediaOf, refName, refNumbersOf, refTag, ROLE_LABEL, rolesFor, shapeOf, timesCost, type GatewayInfo, type GenSpec, type GenWhat, type Preview, type RefRole, type TaskCard } from '../../../core/gen';
import { priceWant, withKnownChoices } from '../../../core/genPrice';
import { GEN_TYPES, cardLabel } from '../../../core/lyricBoard';
import { boardCards, imageUrl, stillOf, withFootage } from '../../../core/plan';
import { findSkill, invocationOf } from '../../../core/skills';
import type { BoardItem } from '../../../core/types';
import { useSetting } from '../../settingsStore';
import { useStore } from '../../store';
import { useLLM } from '../../usePersist';
import { Img, TextEditor, useNames } from '../Card';
import { runFromBar } from '../skills/run';
import { useSkills } from '../skills/state';
import { pl, usePlan } from '../state';
import { fetchBalance, fetchGateways, fetchModels, fetchPreview, fetchPrices, type Models, type Prices } from './api';
import { PreviewDialog, showHistory } from './Dialogs';
import { isRejectedRef, RejectedLines, useRejected } from './Rejected';
import { ModelPicker } from './ModelPicker';
import { blockLength, blockOf } from './block';
import { Params, ShapeBox } from './Params';
import { chooseGateway, gen, pickGateway, useDraft, useSettings, withShape } from './state';
import { generate, useFinished } from './watch';

const TABS: Record<GenWhat, { label: string; icon: React.ReactNode }> = {
  text: { label: 'Text', icon: <L.Type /> },
  image: { label: 'Images', icon: <L.Image /> },
  video: { label: 'Video', icon: <L.Film /> },
  audio: { label: 'Audio', icon: <L.AudioLines /> },
};
const NO_CARDS: never[] = [];
/** counts are picked, not typed: a half-typed number must never become a number of paid requests */
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** where the waiting cards of a request go */
export interface Placer {
  /** the frame that takes them */
  frame?: string;
  /** a block to make first, for them to go in (set by `spots`, with `frame`: wish.ts) */
  newBlock?: BoardItem;
  /** they go in a new frame with this label, drawn round them (wish.ts) */
  wrap?: string;
  /** the frame the new frame of `wrap` goes in (unset: the board itself) */
  wrapIn?: string;
  /** how the new frame of `wrap` lays them out (unset: across what it sits in) */
  wrapLayout?: 'v' | 'h' | 'wrap';
  /** in an auto layout: right after this card (in `frame`, or on the board itself); unset: at the end */
  after?: string;
  /** placed absolutely, where `spots` says (out of the auto layout) */
  abs?: boolean;
  /** a spot for each of `n` cards of a result shaped `aspect` (stored positions, those of the frame) */
  spots: (n: number, aspect: number | undefined) => { x: number; y: number }[];
  /** they are on the board: bring them into view */
  shown: (ids: string[]) => void;
}

export const GenerateBar: React.FC<{ boardId: string; /** `ids`: the cards it is made from (default: the selected ones) */ placer: (ids?: string[]) => Placer; close: () => void }> = ({ boardId, placer, close }) => {
  const s = useSettings();
  const d = useDraft();
  const sel = usePlan((x) => x.sel);
  const plan = useStore((x) => x.project.plan);
  const sheet = useStore((x) => x.project.sheet);
  const songLength = useStore((x) => x.project.duration);
  const media = useStore((x) => x.media);
  const project = useMemo(() => withFootage({ plan }, media), [plan, media]);
  const cards = useMemo(() => boardCards(project, boardId) ?? NO_CARDS, [project, boardId]);
  const [llm] = useLLM('plan'); // with no text model picked here: the card tools' model
  const what = s.what;

  const [gateways, setGateways] = useState<GatewayInfo[] | null>(null);
  const [gwError, setGwError] = useState('');
  useEffect(() => { fetchGateways().then(setGateways, (e) => setGwError(e.message)); }, []);
  const offered = (gateways ?? []).filter((g) => g.whats.includes(what));
  useSetting(`gen.gateway.${what}`); // re-render when it is chosen (here or in Settings)
  const gateway = pickGateway(offered, what);
  // Settings → AI → Generation → Spending
  const maxPerClick = useSetting('gen.maxPerClick');
  const confirmAbove = useSetting('gen.confirmAbove');
  const count = Math.min(s.count, maxPerClick);

  const [list, setList] = useState<{ key: string; data?: Models; error?: string }>({ key: '' });
  const [reload, setReload] = useState(0);
  const refreshing = useRef(false);
  const listKey = gateway ? `${gateway.id}:${what}` : '';
  useEffect(() => {
    if (!gateway) return;
    let alive = true;
    const force = refreshing.current;
    refreshing.current = false;
    setList((l) => ({ key: listKey, data: l.key === listKey ? l.data : undefined }));
    fetchModels(gateway.id, what, force).then((data) => { if (alive) { setList({ key: listKey, data }); if (force) pl.toast(data.warning ?? `${data.models.length} model(s) from ${gateway.label}`); } }, (e) => alive && setList({ key: listKey, error: e.message }));
    return () => { alive = false; };
  }, [listKey, reload]);
  const models = list.key === listKey ? list.data?.models ?? [] : [];
  const preferred = what === 'text' && gateway?.id === (llm.provider === 'claude' ? 'anthropic' : 'openai') ? llm.model : undefined;
  // nothing picked yet: a favourite, else the first. The default holds while the bar is open, so starring doesn't switch.
  const defaulted = useRef<Record<string, string>>({});
  const favourites = (gateway && Array.isArray(s.fav[gateway.id]) ? s.fav[gateway.id] : []);
  const model = models.find((m) => m.id === s.model[listKey]) ?? models.find((m) => m.id === defaulted.current[listKey]) ?? models.find((m) => m.id === preferred) ?? models.find((m) => favourites.includes(m.id)) ?? models[0];
  if (model) defaulted.current[listKey] = model.id;

  const [priceList, setPriceList] = useState<Prices & { key: string }>({ key: '', prices: {}, pending: 0 });
  useEffect(() => {
    if (!gateway?.priced || !models.length) return;
    let alive = true, t: ReturnType<typeof setTimeout>;
    const load = () => fetchPrices(gateway.id, what).then((r) => { if (!alive) return; setPriceList({ key: listKey, ...r }); if (r.pending) t = setTimeout(load, 1200); }, () => { /* no prices: the list goes without */ });
    void load();
    return () => { alive = false; clearTimeout(t); };
  }, [listKey, models.length, list.data?.fetchedAt]);
  const priced: Prices = priceList.key === listKey ? priceList : { prices: {}, pending: gateway?.priced ? models.length : 0 };

  const finished = useFinished();
  const [balance, setBalance] = useState('');
  useEffect(() => { setBalance(''); if (!gateway) return; let alive = true; fetchBalance(gateway.id).then((t) => alive && setBalance(t ?? ''), (e) => alive && setBalance(`balance: ${e.message}`)); return () => { alive = false; }; }, [gateway?.id, finished]);

  // ---- the prompt ------------------------------------------------------------------------------------------------
  const focus = useMemo(() => focusCards(project, boardId, sel), [project, boardId, sel]);
  const follow = focus.length ? '@card' : '';
  useEffect(() => { if (d.pristine && d.template !== follow) gen.write(follow, true); }, [follow, d.pristine, d.template]);
  const typed = (v: string) => { if (v !== gen.get().d.template) gen.draft({ template: v, pristine: false, proposal: undefined }); };
  const insert = (token: string) => gen.write(`${gen.get().d.template.trimEnd()}${gen.get().d.template.trim() ? ' ' : ''}${token} `);
  const names = useNames();
  const place = useMemo(() => promptPlace(project, boardId, sel), [project, boardId, sel]);
  /** the names that point at one card from here, nearest first */
  const handles = useMemo(() => names.from(place).flatMap((f) => (f.hit ? [{ ...f.hit, away: f.here ? undefined : names.pageName(f.hit.board) }] : [])), [names, place]);

  const x = useMemo(() => composeRequest(d.template, { project, boardId, selected: sel, reindex: s.reindex, tagStyle: model?.tagStyle, spoken: what === 'audio' }, model?.slots ?? [], d.roles), [d.template, d.roles, project, boardId, sel, s.reindex, model, what]);
  /** the named cards this request uses (directly or through other cards): the rest would only crowd the bar */
  const usedHandles = useMemo(() => handles.filter((h) => x.usedCards.some((u) => u.board === h.board && u.card === h.card.id)), [handles, x]);
  const pkey = `${listKey}:${model?.id}`;
  // the person's choices, with the default shape (Settings → Project → Generation) where they never chose one
  const aspect = useSetting('gen.aspect');
  const pw = useStore((x) => x.project.width), ph = useStore((x) => x.project.height);
  const values = useMemo(() => (model ? withShape(model.params, s.params[pkey] ?? {}) : s.params[pkey] ?? {}), [model, s.params[pkey], aspect, pw, ph]);
  const params = useMemo(() => (model ? cleanParams(model.params, values) : {}), [model, values]);
  const want = priceWant(what, values, x.refs.some((r) => r.role === 'video'));
  /** the model's controls, with the choices its price list gives away */
  const controls = model ? withKnownChoices(model, priced.prices[model.id]).params : [];

  // made inside a block: as long as its stretch of the song, rounded up to the second. Set once per block and model,
  // so a length picked by hand afterwards stays.
  const block = useMemo(() => blockOf(plan, songLength, cards, sel), [sel, cards, plan, songLength]);
  const fitted = model && what === 'video' ? blockLength(controls, block) : undefined;
  const lengthSet = useRef('');
  useEffect(() => {
    if (!fitted || !block) return;
    const k = `${block.id}:${block.secs}:${pkey}:${JSON.stringify(controls.find((p) => p.key === fitted.key)?.options ?? null)}`;
    if (lengthSet.current === k) return;
    lengthSet.current = k;
    // an agent named the length: it stays (until the selection or the model changes)
    if (gen.get().d.fixedLength) return;
    if (values[fitted.key] !== fitted.value) gen.param(pkey, fitted.key, fitted.value);
  }, [fitted?.key, fitted?.value, block?.id, block?.secs, pkey]);

  const spec: GenSpec | null = useMemo(() => {
    if (!gateway || !model) return null;
    const prompt = x.text;
    const textual = cards.filter((c) => !['group', 'ref', 'media', 'frame'].includes(c.kind) && !c.gen);
    const task = what === 'text' ? {
      mode: s.textMode, types: s.textMode === 'cards' ? s.types : [], perType: s.perType,
      cards: textual.map((c): TaskCard => ({ id: c.id, kind: c.kind, title: c.title, text: c.text, tags: c.tags, links: c.links, pinned: c.pinned })),
      focus: textual.filter((c) => sel.includes(c.id)).map((c) => c.id),
      sheet,
    } : undefined;
    return { what, gateway: gateway.id, model: model.id, prompt, template: d.template, refs: x.refs, params, task, from: { board: boardId, cards: sel, named: x.direct, used: x.usedCards }, invalid: [...new Set(x.invalid.map((i) => i.token))], tagStyle: model.tagStyle, ...(what === 'audio' ? { voices: voicesIn(prompt, voiceCards(project, boardId)) } : {}) };
  }, [gateway?.id, model, what, x, project, params, s.textMode, s.types, s.perType, cards, sel, sheet, d.template]);

  const rejected = useRejected(spec);

  // ---- what would be sent: price and problems, asked for as the request changes ------------------------------------
  const specKey = useMemo(() => (spec ? JSON.stringify({ ...spec, task: spec.task ? { ...spec.task, sheet: undefined } : undefined }) : ''), [spec]);
  const [pv, setPv] = useState<{ key: string; preview?: Preview; error?: string }>({ key: '' });
  useEffect(() => {
    if (!spec) return;
    const ac = new AbortController();
    const t = setTimeout(() => fetchPreview(spec, ac.signal).then((preview) => setPv({ key: specKey, preview }), (e) => { if (!ac.signal.aborted) setPv({ key: specKey, error: e.message }); }), 400);
    return () => { clearTimeout(t); ac.abort(); };
  }, [specKey, reload]);
  const current = pv.key === specKey ? pv : undefined;
  const errors = current?.error ? [current.error] : current?.preview?.errors ?? [];
  const warnings = [...(current?.preview?.warnings ?? []), ...(list.key === listKey && list.data?.warning ? [list.data.warning] : []), ...(model?.note ? [model.note] : [])];
  const asked = what === 'text' ? (s.textMode === 'cards' ? !!s.types.length || !!spec?.prompt.trim() : !!spec?.prompt.trim()) : !!spec?.prompt.trim() || !!spec?.refs.some((r) => r.role !== 'off');

  const [sending, setSending] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  // `/name` in the box: a skill, which writes the prompt first — it runs from a card of its own, not as these words
  const skills = useSkills();
  const call = invocationOf(d.template, (n) => !!findSkill(skills.list, n));
  const called = call ? findSkill(skills.list, call.name) : undefined;
  const ready = !!spec && !!current?.preview && !errors.length && asked && !sending && !called;
  /** over the spending limit: the bar asks first (`sure`: asked, or seen in the preview with its price) */
  const [asking, setAsking] = useState('');
  useEffect(() => setAsking(''), [specKey, count]);
  const go = async (sure = false) => {
    if (called) { void runFromBar(boardId, gen.get().d.template, sel); return; }
    if (!ready || !spec || !gateway) return;
    const usd = timesCost(current?.preview?.cost, count)?.usd;
    if (!sure && gateway.paid && confirmAbove > 0 && usd !== undefined && usd > confirmAbove) { setAsking(fmtCost({ usd })); return; }
    setAsking('');
    setSending(true);
    try {
      const ticket = gen.get().d.ticket;
      const name = what === 'text' ? '' : mediaName(gen.get().d.name);
      await generate(name ? { ...spec, name } : spec, count, gateway.label, boardId, placer(), gen.get().d.wish, ticket);
      gen.draft({ name: undefined, proposal: undefined, fixedLength: false, wish: undefined, ticket: undefined });
      setShowPreview(false);
      // the bar steps aside; the placer has scrolled the new card(s) into view (what the bar covered is free again)
      close();
    } catch (e) { pl.toast(`not sent: ${e instanceof Error ? e.message : e}`); }
    // a moment, so a double click does not buy it twice
    setTimeout(() => setSending(false), 600);
  };

  // a request an agent prepared: its preview opens as soon as it is checked
  useEffect(() => { if (d.look && current?.preview) { setShowPreview(true); gen.draft({ look: false }); } }, [d.look, current?.preview]);

  const [more, setMore] = useState(false);
  const cost = timesCost(current?.preview?.cost, count);
  const price = hasPrice(cost) ? fmtCost(cost) : '';
  const numbers = refNumbersOf(x.refs);
  const key = (e: React.KeyboardEvent) => e.stopPropagation();

  return (
    <div className="selbar gen gb" onKeyDownCapture={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); (e.target as HTMLElement).blur?.(); void go(); } }} onWheel={(e) => e.stopPropagation()}>
      <div className="row gb-top">
        <span className="gb-tabs" role="tablist">
          {GEN_WHATS.map((w) => <button key={w} role="tab" aria-selected={what === w} className={what === w ? 'on' : ''} onClick={() => gen.set({ what: w })}>{TABS[w].icon} {TABS[w].label}</button>)}
        </span>
        <span className="gb-via">
          <small className="dim">via</small>
          <select value={gateway?.id ?? ''} disabled={!offered.length} onChange={(e) => chooseGateway(what, e.target.value)}
            title={[gateway ? (gateway.paid ? `${gateway.label} — calls cost money` : gateway.why ?? `${gateway.label} — free`) : 'no gateway', ...offered.filter((g) => !g.available).map((g) => `${g.label}: ${g.why}`)].join('\n')}>
            {!gateway ? <option value="">{gateways ? '—' : 'loading…'}</option> : null}
            {offered.map((g) => <option key={g.id} value={g.id} disabled={!g.available}>{g.label}{g.available ? (g.paid ? '' : ' — free') : ' — not set up'}</option>)}
          </select>
        </span>
        <span className="gb-models">
          <ModelPicker gateway={gateway?.id ?? ''} models={models} model={model} empty={list.error ? 'no models' : gateway ? 'loading…' : '—'} priced={!!gateway?.priced} prices={priced.prices} pending={priced.pending} want={want} onPick={(id) => gen.set({ model: { ...s.model, [listKey]: id } })} />
          <button onClick={() => { refreshing.current = true; setReload((n) => n + 1); }} disabled={!gateway} title={list.data ? `fetch the models again (this list is from ${new Date(list.data.fetchedAt).toLocaleString()})` : 'fetch the models again'}><L.RefreshCw /></button>
          {model?.docs ? <a className="gb-docs" href={model.docs} target="_blank" rel="noreferrer" title={`the reference for ${model.id} at ${gateway?.label ?? 'the gateway'} — opens in a new tab`}>model reference <L.ExternalLink /></a> : null}
        </span>
        <span className="grow" />
        {balance ? <small className="gb-balance dim" title="what is left at the gateway">{balance}</small> : null}
        <button onClick={showHistory} title="history: every generation, with its result, size and cost"><L.History /></button>
        <button onClick={close} title="close"><L.X /></button>
      </div>
      {gwError ? <div className="gb-err"><L.TriangleAlert /> {gwError}</div> : null}
      {list.key === listKey && list.error ? <div className="gb-err"><L.TriangleAlert /> {list.error}</div> : null}

      {what === 'text' ? (
        <div className="row">
          <span className="gb-seg">
            <button className={s.textMode === 'cards' ? 'on' : ''} onClick={() => gen.set({ textMode: 'cards' })} title="the model writes several cards">idea cards</button>
            <button className={s.textMode === 'reply' ? 'on' : ''} onClick={() => gen.set({ textMode: 'reply' })} title="the prompt as it is; the reply becomes one card">one reply</button>
          </span>
          {s.textMode === 'cards' ? (
            <>
              {GEN_TYPES.map((t) => <button key={t.id} className={s.types.includes(t.id) ? 'on' : ''} onClick={() => gen.set({ types: s.types.includes(t.id) ? s.types.filter((q) => q !== t.id) : [...s.types, t.id] })} title={t.hint}>{t.label}</button>)}
              <label className="chk" title="cards per type">× <select value={s.perType} onChange={(e) => gen.set({ perType: Number(e.target.value) })} onKeyDown={key}>{upTo(12).map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="gb-prompt">
        <TextEditor key={d.v} place={place} value={d.template} tags={[]} rows={2} grow={false} placeholder={what === 'text' && s.textMode === 'cards' ? 'a direction — @card = the selected cards, @name = a named card' : `describe the ${what === 'video' ? 'clip' : what === 'image' ? 'picture' : 'text'} — @card = the selected cards, @name = a named card, paste images`} onChange={typed} onCommit={typed} />
      </div>
      {d.proposal ? <div className="gb-warn"><L.Bot /> {d.proposal} <button onClick={() => gen.draft({ proposal: undefined, wish: undefined })} title="dismiss this note (and the place the agent asked for)"><L.X /></button></div> : null}
      <div className="row gb-mentions">
        <button className="chip" onClick={() => insert('@card')} disabled={!focus.length} title={focus.length ? `@card stands for: ${focus.map((f) => cardLabel(f.card)).join(', ')}` : 'select cards on the board to use them as @card'}>@card{focus.length ? ` · ${focus.length === 1 ? cardLabel(focus[0].card).slice(0, 28) : `${focus.length} cards`}` : ' · nothing selected'}</button>
        {usedHandles.map((h) => { const pic = stillOf(h.card); const no = rejected.some((r) => r.board === h.board && r.card === h.card.id); return <button key={h.name} className={`chip ${no ? 'rejected' : ''}`} onClick={() => insert(`@${h.name}`)} title={`@${h.name} is used in this request${no ? ', but was rejected' : ''}${h.away ? ` — from ${h.away}` : ''}; click to insert it again`}>{pic ? <img src={imageUrl(pic)} alt="" /> : null}@{h.name}{h.away ? <i> {h.away}</i> : null}</button>; })}
        {!d.pristine && d.template !== follow ? <button className="chip" onClick={() => gen.write(follow, true)} title="back to following the selection"><L.RotateCcw /> reset</button> : null}
        <span className="grow" />
        <label className="chk" title={`name cards and their pictures by number: @name becomes ${refTag('image', 3, model?.tagStyle)}, and a card’s own @Image1 gets that picture’s number in this request`}><input type="checkbox" checked={s.reindex} onChange={(e) => gen.set({ reindex: e.target.checked })} /> reindex references</label>
      </div>

      {x.refs.length ? (
        <div className="gb-refs">
          {x.refs.map((r) => {
            const m = mediaOf(r.src);
            const roles = rolesFor(model?.slots ?? [], m);
            return (
              <div key={r.src} className={r.role === 'off' ? 'off' : isRejectedRef(rejected, r.src) ? 'rejected' : ''} title={`${r.src} — from ${r.from}`}>
                {m === 'audio' ? <L.AudioLines /> : <Img src={imageUrl(r.src)} />}
                <small>{refName(r, numbers, model?.tagStyle)} · {r.from}</small>
                <select value={r.role} onChange={(e) => gen.draft({ roles: { ...d.roles, [r.src]: e.target.value as RefRole } })} title={roles.length ? 'what it is used as' : `this model takes no ${m}s`}>
                  {[...roles, 'off' as const].map((o) => <option key={o} value={o}>{ROLE_LABEL[o]}</option>)}
                </select>
              </div>
            );
          })}
        </div>
      ) : null}

      {model ? <Params params={controls} values={values} set={(name, v) => gen.param(pkey, name, v)} open={more} onOpen={setMore} /> : null}
      {model?.manual ? <div className="gb-warn"><L.TriangleAlert /> {model.manual}</div> : null}

      {called ? <div className="gb-warn"><L.WandSparkles /> /{called.name} {called.scope === 'builtin' ? 'asks the AI directly' : 'is a skill'}: running it puts these words on a card and writes the result beside it, with the model of the Text tab.</div> : null}
      {asked && !called ? errors.map((e) => <div key={e} className="gb-err"><L.TriangleAlert /> {e}</div>) : null}
      {called ? null : x.invalid.map((i) => <div key={i.why} className="gb-err gb-invalid"><L.Unlink /> {i.why}</div>)}
      {called ? null : <RejectedLines list={rejected} />}
      {called ? null : warnings.map((e) => <div key={e} className="gb-warn"><L.Info /> {e}</div>)}
      {asking && !called ? (
        <div className="gb-warn gb-ask">
          <L.CircleDollarSign /> This costs about <b>{asking}</b>, more than the {fmtCost({ usd: confirmAbove })} a click you set to be asked about (Settings → AI → Generation).
          <span className="grow" />
          <button className="accent" onClick={() => void go(true)}>Send anyway</button>
          <button onClick={() => setAsking('')}>Cancel</button>
        </div>
      ) : null}
      {called ? (
        <div className="row gb-foot">
          <span className="grow" />
          <button className="accent gb-go" onClick={() => void go()} title="Ctrl/⌘+Enter"><L.Play /> Run /{called.name}</button>
        </div>
      ) : <div className="row gb-foot">
        {what !== 'text' && model ? <ShapeBox shape={current?.preview?.shape ?? shapeOf(params)} /> : null}
        <label className="chk" title="how many requests (each its own card, each paid for)">× <select className="gb-count" value={count} onChange={(e) => gen.set({ count: Number(e.target.value) })} onKeyDown={key}>{upTo(maxPerClick).map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        {what !== 'text' ? <input className="gb-name" value={d.name ?? ''} placeholder="media name" spellCheck={false} onChange={(e) => gen.draft({ name: e.target.value || undefined })} onKeyDown={key} title={`what to call the result's file (optional)${mediaName(d.name) && mediaName(d.name) !== d.name ? `: saved as ${mediaName(d.name)}` : ''}; a name that is taken gets a few extra characters`} /> : null}
        <span className="gb-cost" title={current?.preview?.cost?.note}>
          {!asked || !spec ? '' : !current ? <span className="dim">checking…</span> : price ? <>cost <b>{price}</b></> : <span className="dim">{current.preview?.cost?.note ?? 'no price known'}</span>}
          {gateway && !gateway.paid ? <span className="gb-free">{gateway.id === 'fake' ? 'pretend money' : 'free'}</span> : null}
        </span>
        <span className="grow" />
        <button disabled={!current?.preview} onClick={() => setShowPreview(true)} title="the full request: the expanded prompt, references, parameters, size, price"><L.Eye /> Preview</button>
        <button className="accent gb-go" disabled={!ready} onClick={() => void go()} title="Ctrl/⌘+Enter">
          <L.Sparkles /> {sending ? 'sending…' : `Generate ${what === 'text' ? 'text' : what}${count > 1 ? ` ×${count}` : ''}`}{gateway?.paid && price ? ` · ${cost!.estimated ? '≈ ' : ''}${cost!.usd !== undefined ? `$${cost!.usd.toFixed(cost!.usd < 1 ? 3 : 2)}` : `${cost!.credits} cr`}` : ''}
        </button>
      </div>}
      {showPreview && spec && current?.preview && gateway ? <PreviewDialog spec={d.name && what !== 'text' ? { ...spec, name: d.name } : spec} preview={current.preview} nowhere={x.invalid.map((i) => i.why)} count={count} gateway={gateway.label} busy={!ready} onGo={() => void go(true)} onClose={() => setShowPreview(false)} /> : null}
    </div>
  );
};
