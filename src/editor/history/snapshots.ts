// Snapshots of a scope (client side of /api/history/<scope>): save, load, fork, start fresh, autosave, dirty check.
// Saving records the new snapshot as the scope's base ("the working state came from here"), so the next save is its
// child — saving after loading an older one forks the graph. Loading keeps an automatic snapshot of a modified
// working state first. Both are actions in the log (undoable), and the log notes where snapshots were saved.
import { fingerprint, type Snapshot, type SnapshotMeta } from '../../core/history';
import { store } from '../store';
import { scopeById, type Scope, type SnapRef } from './scopes';

async function j<T>(r: Promise<Response>): Promise<T> {
  const res = await r;
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body;
}
const snap = (id: string) => {
  const s = scopeById(id);
  if (!s?.snapshots) throw new Error(`scope ${id} has no snapshots`);
  return s as Scope & { snapshots: NonNullable<Scope['snapshots']> };
};
/** tell open panels to refresh */
const changed = (scope: string) => window.dispatchEvent(new CustomEvent('mv-history', { detail: scope }));
export const onSnapshotsChanged = (f: (scope: string) => void) => {
  const h = (e: Event) => f((e as CustomEvent).detail);
  window.addEventListener('mv-history', h);
  return () => window.removeEventListener('mv-history', h);
};

export const listSnapshots = (scope: string) => j<{ snapshots: SnapshotMeta[] }>(fetch(`/api/history/${scope}`)).then((r) => r.snapshots);
export const getSnapshot = <T = unknown>(scope: string, id: string) => j<Snapshot<T>>(fetch(`/api/history/${scope}/${id}`));
export const patchSnapshot = (scope: string, id: string, p: { name?: string; note?: string; starred?: boolean }) =>
  j(fetch(`/api/history/${scope}/${id}`, { method: 'PATCH', body: JSON.stringify(p) })).then(() => changed(scope));
export async function deleteSnapshot(scope: string, id: string) {
  if (mainOf(scope)?.id === id) throw new Error('this is the main version — make another one main first');
  await j(fetch(`/api/history/${scope}/${id}`, { method: 'DELETE' }));
  changed(scope);
}

// ---- dirty: the working state vs the snapshot it came from ----------------------------------------------

/** fingerprint of each scope's base snapshot (null = no base) */
const baseFp = new Map<string, { id: string | null; fp: string | null }>();
const current = (scope: string) => snap(scope).snapshots.get(store.state.project);
export const baseOf = (scope: string): SnapRef | null => snap(scope).snapshots.base(store.state.project);

/** remember the working state as clean (it equals its base) */
export function markSaved(scope: string) {
  baseFp.set(scope, { id: baseOf(scope)?.id ?? null, fp: fingerprint(current(scope)) });
}

/** after a reload the base's content isn't known yet: fetch it once */
export async function ensureBaseFp(scope: string) {
  const b = baseOf(scope);
  const k = baseFp.get(scope);
  if (k && k.id === (b?.id ?? null)) return;
  if (!b) { baseFp.set(scope, { id: null, fp: null }); return; }
  try {
    const s = await getSnapshot(scope, b.id);
    baseFp.set(scope, { id: b.id, fp: fingerprint(s.data) });
  } catch {
    baseFp.set(scope, { id: b.id, fp: null });
  }
  changed(scope);
}

/** modified since its base (or never saved, and not empty) */
export function isDirty(scope: string): boolean {
  const sc = snap(scope).snapshots;
  const data = current(scope);
  if (sc.empty(data)) return false;
  const k = baseFp.get(scope);
  const b = baseOf(scope);
  if (k && k.id === (b?.id ?? null) && k.fp !== null) return k.fp !== fingerprint(data);
  // unknown base content (until ensureBaseFp lands): only a never-saved working state counts as modified
  return !b;
}

// ---- the main snapshot ----------------------------------------------------------------------------------

export const mainOf = (scope: string): SnapRef | undefined => snap(scope).snapshots.main?.get(store.state.project);
/** is the working state the main one (it came from the main snapshot, or none is tagged yet)? */
export function isOnMain(scope: string) {
  if (!snap(scope).snapshots.main) return false;
  const m = mainOf(scope);
  return !m || baseOf(scope)?.id === m.id;
}

/** before the working state is replaced: if it is the main one, make sure it is saved and tagged */
export async function keepMain(scope: string) {
  const sc = snap(scope).snapshots;
  if (!sc.main || sc.empty(current(scope)) || !isOnMain(scope)) return;
  await ensureBaseFp(scope);
  const base = baseOf(scope);
  const dirty = !base || isDirty(scope);
  if (!dirty && !mainOf(scope)) store.edit((d) => sc.main!.set(d, base!), { label: `Main: ‘${base!.name}’`, scope });
  else if (dirty) await saveSnapshot(scope, await nextSnapshotName(scope));
}

/** tag a snapshot as the main one (and load it); without an id: the working state, saved first */
export async function makeMain(scope: string, id?: string) {
  const sc = snap(scope).snapshots;
  if (!sc.main) return;
  if (!id) {
    const r = await saveSnapshot(scope, await nextSnapshotName(scope), 'manual', undefined, undefined, true);
    store.edit((d) => { sc.main!.set(d, { id: r.id, name: r.name }); sc.main!.follow?.(d); }, { label: `Main: ‘${r.name}’`, scope });
  } else {
    if (mainOf(scope)?.id === id) return;
    await keepMain(scope);
    await ensureBaseFp(scope);
    if (isDirty(scope)) await autoSnapshot(scope, `autosave before switching (from ${baseOf(scope)?.name ?? 'unsaved'})`);
    const v = await getSnapshot(scope, id);
    const ref = { id: v.id, name: v.name };
    store.edit((d) => { sc.apply(d, v.data); sc.setBase(d, ref); sc.main!.set(d, ref); sc.main!.follow?.(d); }, { label: `Main: ‘${v.name}’`, scope });
    markSaved(scope);
  }
  changed(scope);
}

// ---- save / load ----------------------------------------------------------------------------------------

/** save the working state as a child of its base (manual saves become the new base; saving on main moves the tag along, unless `draft`) */
export async function saveSnapshot(scope: string, name: string, source = 'manual', note?: string, parent: string | null = baseOf(scope)?.id ?? null, draft = false) {
  const sc = snap(scope).snapshots;
  const data = current(scope);
  if (data === undefined) throw new Error('nothing to save');
  const r = await j<{ id: string; name: string }>(fetch(`/api/history/${scope}`, {
    method: 'POST', body: JSON.stringify({ name, source, note, parent, summary: sc.summary(data), data }),
  }));
  if (source === 'manual') {
    const moveMain = !draft && isOnMain(scope);
    store.edit((d) => { sc.setBase(d, { id: r.id, name: r.name }); if (moveMain) sc.main!.set(d, { id: r.id, name: r.name }); }, { label: `Snapshot ‘${r.name}’`, scope });
    markSaved(scope);
  }
  store.markSnapshot(scope, r.name);
  changed(scope);
  return r;
}

/** keep the working state before something replaces it (load, AI rewrite, re-detect…) */
export async function autoSnapshot(scope: string, reason: string) {
  if (snap(scope).snapshots.empty(current(scope))) return;
  await saveSnapshot(scope, reason, 'auto').catch((e) => console.warn('snapshot failed', e));
}

/** replace the working state with a snapshot (an action in the log; a modified working state is kept first) */
export async function loadSnapshot(scope: string, id: string) {
  const sc = snap(scope);
  await keepMain(scope);
  await ensureBaseFp(scope);
  // a modified working state — or one that was never snapshotted — is kept first
  if (isDirty(scope) || !baseOf(scope)) await autoSnapshot(scope, `autosave before switching${baseOf(scope) ? ` (from ${baseOf(scope)!.name})` : ''}`);
  const v = await getSnapshot(scope, id);
  store.edit((d) => { sc.snapshots.apply(d, v.data); sc.snapshots.setBase(d, { id: v.id, name: v.name }); }, { label: `Load ‘${v.name}’`, scope });
  markSaved(scope);
  changed(scope);
  return v;
}

/** start a branch from a snapshot: load it and save it right away under a new name (its child) */
export async function forkSnapshot(scope: string, id: string, name: string, note?: string) {
  await loadSnapshot(scope, id);
  return saveSnapshot(scope, name, 'manual', note, id, true);
}

/** forget the base: the next save starts a separate line (a rewrite from scratch) */
export async function startFresh(scope: string) {
  await keepMain(scope);
  store.edit((d) => snap(scope).snapshots.setBase(d, null), { label: 'Detach from the snapshot', scope });
  markSaved(scope);
  changed(scope);
}

export async function nextSnapshotName(scope: string) {
  const vs = await listSnapshots(scope).catch(() => []);
  return `v${vs.filter((v) => v.source === 'manual').length + 1}`;
}
