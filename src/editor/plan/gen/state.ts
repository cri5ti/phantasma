// What the Generate bar remembers: the choices (what, model, parameters) in the app setting gen.bar (every project on
// this computer), the gateways in Settings → AI → Generation, and the prompt being written for as long as the editor
// is open. A tiny external store like ../state.ts.
import { useSyncExternalStore } from 'react';
import { ratioOf, type GatewayInfo, type GenJob, type GenWhat, type ParamSpec, type RefRole } from '../../../core/gen';
import { getSetting, onSettings, setSetting } from '../../settingsStore';
import { store } from '../../store';
import { pl } from '../state';
import { ticketCancel } from './outcome';
import type { PlaceWish } from './wish';

export interface GenSettings {
  what: GenWhat;
  /** by `gateway:what` */
  model: Record<string, string>;
  /** by `gateway:what:model` */
  params: Record<string, Record<string, unknown>>;
  count: number;
  textMode: 'cards' | 'reply';
  types: string[];
  perType: number;
  /** `@name` and a card's own `@ImageN` become the numbers the files have in the request */
  reindex: boolean;
  /** favourite models, by gateway: kept at the top of the list */
  fav: Record<string, string[]>;
  /** the model list's order */
  sort: 'name' | 'price';
}

export interface GenDraft {
  template: string;
  /** not touched: it follows the selection (`@card`) */
  pristine: boolean;
  /** bumps when the text is set from outside the box, to reload it */
  v: number;
  /** what to call the result's file (none: named after the prompt); for one Generate */
  name?: string;
  /** what each reference was set to be used as, by path */
  roles: Record<string, RefRole>;
  /** an outside agent prepared this request: shown in the bar until it is edited or sent */
  proposal?: string;
  /** where the agent asked for the waiting cards (wish.ts); until it is sent or the note is dismissed */
  wish?: PlaceWish;
  /** the agent's request this bar holds (outcome.ts): sent with the next Generate, or cancelled when the bar is closed */
  ticket?: string;
  /** the proposal names its own length: the bar does not fit it to the block */
  fixedLength?: boolean;
  /** open the preview as soon as the request is checked (set with a proposal) */
  look?: boolean;
}

const DEFAULTS: GenSettings = { what: 'image', model: {}, params: {}, count: 1, textMode: 'cards', types: [], perType: 4, reindex: true, fav: {}, sort: 'name' };
const rec = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
/** the stored choices made safe (a hand-edited or old value never breaks the bar) */
const fromStored = (j: Record<string, any>, count: number): GenSettings => {
  const within = (v: unknown, max: number, d: number) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max ? (v as number) : d);
  return {
    ...DEFAULTS, count, perType: within(j.perType, 12, 4), what: ['text', 'image', 'video', 'audio'].includes(j.what) ? j.what : DEFAULTS.what,
    model: { ...rec(j.model) }, params: { ...rec(j.params) }, types: Array.isArray(j.types) ? j.types : [], fav: { ...rec(j.fav) },
    textMode: j.textMode === 'reply' ? 'reply' : 'cards', reindex: typeof j.reindex === 'boolean' ? j.reindex : true, sort: j.sort === 'price' ? 'price' : 'name',
  };
};

// the number of requests is never stored: ×8 left over from yesterday would be paid for
let count = 1;
let draft: GenDraft = { template: '', pristine: true, v: 0, roles: {} };
/** read from the setting (not at module load: settings arrive at boot), made again when it or the count changes */
let snap: { raw: unknown; count: number; s: GenSettings } | null = null;
const choices = (): GenSettings => {
  const raw = getSetting('gen.bar');
  if (!snap || snap.raw !== raw || snap.count !== count) snap = { raw, count, s: fromStored(rec(raw) as Record<string, any>, count) };
  return snap.s;
};
const st = { get s() { return choices(); }, get d() { return draft; } };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => {
  subs.add(f);
  const off = onSettings(f); // changed in Settings (reset), or by another tab
  return () => { subs.delete(f); off(); };
};

/**
 * The gateway for a kind of generation: the one chosen in Settings → AI → Generation (the bar's picker sets it) when
 * it is set up, else the free mock (nothing paid is used until the person picks it), else the first one set up.
 */
export function pickGateway(offered: GatewayInfo[], what: GenWhat): GatewayInfo | undefined {
  const chosen = getSetting(`gen.gateway.${what}`);
  const ok = offered.filter((g) => g.available && g.whats.includes(what));
  return ok.find((g) => g.id === chosen) ?? offered.find((g) => g.id === 'fake') ?? ok[0];
}
/** the bar's gateway picker: remembered in Settings → AI → Generation */
export const chooseGateway = (what: GenWhat, id: string) => setSetting(`gen.gateway.${what}`, id);

const SHAPE_KEYS = ['aspect_ratio', 'aspect', 'size'];
const near169 = (r: number) => Math.abs(Math.log(r / (16 / 9))) < Math.log(1.05);
/**
 * A model's parameters with the default shape filled in when the person never chose one for it (Settings → Project →
 * Generation → Default shape): the offered size / aspect nearest it. A model whose own start is about that shape keeps
 * it. "Same as the project" in a 16:9 project changes nothing (each model's own start, as before).
 */
export function withShape(params: ParamSpec[], chosen: Record<string, unknown>): Record<string, unknown> {
  const p = params.find((x) => SHAPE_KEYS.includes(x.key) && x.options?.length);
  if (!p || (chosen[p.key] !== undefined && chosen[p.key] !== '')) return chosen;
  const a = getSetting('gen.aspect');
  const pr = store.state.project;
  const target = a === 'project' ? (pr.width > 0 && pr.height > 0 ? pr.width / pr.height : undefined) : ratioOf(a);
  if (!target || (a === 'project' && near169(target))) return chosen;
  const off = (v: unknown) => { const r = ratioOf(v); return r ? Math.abs(Math.log(r / target)) : Infinity; };
  if (p.init !== undefined && off(p.init) < Math.log(1.05)) return chosen;
  const best = p.options!.filter((o) => ratioOf(o)).sort((x, y) => off(x) - off(y))[0];
  return best === undefined ? chosen : { ...chosen, [p.key]: best };
}

/** the Generate bar was asked for from outside the Plan stage: the board opens it as it appears */
let barWanted = false;
export function openBar() {
  if (store.state.mode === 'plan') window.dispatchEvent(new CustomEvent('mv-gen-open'));
  else { barWanted = true; store.set({ mode: 'plan' }); }
}
export const takeBarWish = () => { const w = barWanted; barWanted = false; return w; };

export const useSettings = () => useSyncExternalStore(subscribe, choices);
export const useDraft = () => useSyncExternalStore(subscribe, () => draft);

export const gen = {
  get: () => st,
  /** change the remembered choices (written to the setting, batched: a slider drag is one save) */
  set(p: Partial<GenSettings>) {
    const { count: n, ...keep } = { ...choices(), ...p };
    count = n;
    setSetting('gen.bar', keep as unknown as Record<string, unknown>);
    emit();
  },
  draft(p: Partial<GenDraft>) { draft = { ...draft, ...p }; emit(); },
  /** put text in the prompt box from outside it */
  write(template: string, pristine = false) { gen.draft({ template, pristine, v: draft.v + 1 }); },
  param(key: string, name: string, value: unknown) {
    const cur = { ...st.s.params[key] };
    if (value === undefined || value === '') delete cur[name]; else cur[name] = value;
    gen.set({ params: { ...st.s.params, [key]: cur } });
  },
  toggleFav(gateway: string, model: string) {
    const cur = Array.isArray(st.s.fav[gateway]) ? st.s.fav[gateway] : [];
    gen.set({ fav: { ...st.s.fav, [gateway]: cur.includes(model) ? cur.filter((m) => m !== model) : [...cur, model] } });
  },
  /** bring back what a generation was made with */
  load(job: GenJob) {
    const { what, gateway, model, params, template, refs } = job.spec;
    chooseGateway(what, gateway);
    gen.set({
      what, model: { ...st.s.model, [`${gateway}:${what}`]: model }, params: { ...st.s.params, [`${gateway}:${what}:${model}`]: params },
      ...(job.spec.task ? { textMode: job.spec.task.mode, types: job.spec.task.types, perType: job.spec.task.perType } : {}),
    });
    ticketCancel(st.d.ticket, 'the person loaded another request into the bar');
    gen.draft({ name: job.spec.name, roles: Object.fromEntries(refs.map((r) => [r.src, r.role])), wish: undefined, ticket: undefined });
    gen.write(template);
    // the same cards selected again, so `@card` means what it meant
    const from = job.spec.from;
    if (from) { pl.open(from.board); pl.set({ sel: from.cards }); }
  },
};
