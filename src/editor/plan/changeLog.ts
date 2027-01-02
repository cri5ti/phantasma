// The log of what changed on the Plan's cards and who changed it (the person, an AI, or the editor when a result arrives), so that an agent can
// ask what happened since it last looked (plan_get_changes). It follows the store: two states of the project are compared card by card
// (core/cardChanges.ts), a run of edits to one card is one entry, and the entries go to _phantasma/card-log.jsonl (server/planApi.ts).
// An undo counts as a change like any other. What the server did not take is kept here and sent again with the next.
import { changedCards, changeOf, type CardChange, type ChangedBy } from '../../core/cardChanges';
import type { BoardItem, Project } from '../../core/types';
import { store } from '../store';
import { feedNews, loadNews, sendNewsNow, whyOf } from './news';

/** a card left alone for this long: what was done to it is one entry (ms); one that keeps changing is written this often anyway */
const QUIET = 2500, LONGEST = 20_000;
const MOST = 2000;

interface Pending { board: string; id: string; was?: BoardItem; now?: BoardItem; by: ChangedBy; at: number; from: number; why?: string }
const pending = new Map<string, Pending>();
let unsent: CardChange[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let last: Project;

function close(k: string) {
  const p = pending.get(k);
  pending.delete(k);
  const e = p && changeOf(p, p.by, p.at);
  if (e) unsent = [...unsent, p.why ? { ...e, why: p.why } : e].slice(-MOST);
}

function follow() {
  const now = store.state.project, was = last;
  if (now === was) return;
  last = now;
  if (now.plan === was.plan) return;
  const by = store.changedBy, at = Date.now();
  const list = changedCards(was, now);
  feedNews(list, by, at);
  for (const c of list) {
    const k = `${c.board}/${c.id}`, had = pending.get(k);
    // the editor's own upkeep (a path that moved, a file that became footage) is not news; a result that arrived is
    const own = by === 'app' && !(c.was?.gen && !c.now?.gen?.job) && !c.now?.gen?.error;
    if (own) { if (had) had.now = c.now; continue; }
    if (had && had.by === by && at - had.from < LONGEST) { had.now = c.now; had.at = at; had.why = whyOf(c.board, c.id) ?? had.why; continue; }
    close(k);
    pending.set(k, { ...c, by, at, from: at, why: by === 'agent' ? whyOf(c.board, c.id) : undefined });
  }
  if (!pending.size) return;
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), QUIET);
}

let sending: Promise<void> = Promise.resolve();
/** everything up to now is written; false: the server did not take it (it runs an older version, or is gone) */
export async function flush(): Promise<boolean> {
  clearTimeout(timer);
  for (const k of [...pending.keys()]) close(k);
  sending = sending.then(async () => {
    if (!unsent.length) return;
    const batch = unsent;
    const r = await fetch('api/plan/changes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changes: batch }) }).catch(() => null);
    if (r?.ok) unsent = unsent.filter((e) => !batch.includes(e));
  });
  await sending;
  return !unsent.length;
}

/** the entries after a time (undefined: the newest there are), and when the log begins; `saved` false: only what this page saw could be read */
export async function readChanges(since?: number): Promise<{ changes: CardChange[]; start?: number; saved: boolean }> {
  await flush();
  const r = await fetch(`api/plan/changes${since === undefined ? '' : `?since=${since}`}`).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  const kept = unsent.filter((e) => since === undefined || e.at > since);
  return { changes: [...(Array.isArray(j?.changes) ? j.changes : []), ...kept], start: typeof j?.start === 'number' ? j.start : unsent[0]?.at, saved: !!j };
}

/** follow the project from here on (once; a hot reload replaces the old one) */
export function startChangeLog() {
  const w = window as { __mvChangeLogStop?: () => void };
  w.__mvChangeLogStop?.();
  last = store.state.project;
  const off = store.subscribe(follow);
  void loadNews(() => store.state.project);
  const bye = () => {
    sendNewsNow();
    for (const k of [...pending.keys()]) close(k);
    if (unsent.length && navigator.sendBeacon('api/plan/changes', JSON.stringify({ changes: unsent }))) unsent = [];
  };
  window.addEventListener('pagehide', bye);
  w.__mvChangeLogStop = () => { off(); window.removeEventListener('pagehide', bye); void flush(); };
}
