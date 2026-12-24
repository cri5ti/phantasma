// What the Generate bar remembers: the choices (what, gateway, model, parameters) in this browser, and the prompt
// being written for as long as the editor is open. A tiny external store like ../state.ts.
import { useSyncExternalStore } from 'react';
import type { GatewayId, GenJob, GenWhat, RefRole } from '../../../core/gen';
import { store } from '../../store';
import { pl } from '../state';
import { ticketCancel } from './outcome';
import type { PlaceWish } from './wish';

export interface GenSettings {
  what: GenWhat;
  gateway: Partial<Record<GenWhat, GatewayId>>;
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

const KEY = 'mv.gen';
const DEFAULTS: GenSettings = { what: 'image', gateway: {}, model: {}, params: {}, count: 1, textMode: 'cards', types: [], perType: 4, reindex: true, fav: {}, sort: 'name' };
const load = (): GenSettings => {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const within = (v: unknown, max: number, d: number) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max ? (v as number) : d);
    // the number of requests is never remembered across sessions: ×8 left over from yesterday would be paid for
    return { ...DEFAULTS, ...j, count: 1, perType: within(j.perType, 12, 4), what: ['text', 'image', 'video'].includes(j.what) ? j.what : DEFAULTS.what, gateway: { ...j.gateway }, model: { ...j.model }, params: { ...j.params }, types: Array.isArray(j.types) ? j.types : [], fav: { ...j.fav }, sort: j.sort === 'price' ? 'price' : 'name' };
  } catch { return DEFAULTS; }
};

let st: { s: GenSettings; d: GenDraft } = { s: load(), d: { template: '', pristine: true, v: 0, roles: {} } };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };

/** the Generate bar was asked for from outside the Plan stage: the board opens it as it appears */
let barWanted = false;
export function openBar() {
  if (store.state.mode === 'plan') window.dispatchEvent(new CustomEvent('mv-gen-open'));
  else { barWanted = true; store.set({ mode: 'plan' }); }
}
export const takeBarWish = () => { const w = barWanted; barWanted = false; return w; };

export const useSettings = () => useSyncExternalStore(subscribe, () => st.s);
export const useDraft = () => useSyncExternalStore(subscribe, () => st.d);

export const gen = {
  get: () => st,
  set(p: Partial<GenSettings>) {
    st = { ...st, s: { ...st.s, ...p } };
    try { localStorage.setItem(KEY, JSON.stringify(st.s)); } catch { /* ignore */ }
    emit();
  },
  draft(p: Partial<GenDraft>) { st = { ...st, d: { ...st.d, ...p } }; emit(); },
  /** put text in the prompt box from outside it */
  write(template: string, pristine = false) { gen.draft({ template, pristine, v: st.d.v + 1 }); },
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
    gen.set({
      what, gateway: { ...st.s.gateway, [what]: gateway }, model: { ...st.s.model, [`${gateway}:${what}`]: model }, params: { ...st.s.params, [`${gateway}:${what}:${model}`]: params },
      ...(job.spec.task ? { textMode: job.spec.task.mode, types: job.spec.task.types, perType: job.spec.task.perType } : {}),
    });
    ticketCancel(st.d.ticket, 'the person loaded another request into the bar');
    gen.draft({ roles: Object.fromEntries(refs.map((r) => [r.src, r.role])), wish: undefined, ticket: undefined });
    gen.write(template);
    // the same cards selected again, so `@card` means what it meant
    const from = job.spec.from;
    if (from) { pl.open(from.board); pl.set({ sel: from.cards }); }
  },
};
