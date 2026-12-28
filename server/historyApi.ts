// /api/history/<scope>[/<id>] — snapshots of any project scope, on disk, as a parent-linked graph (core/history.ts).
//   <project>/history/<scope>/<id>.json      { id, name, at, source, note?, parent, starred?, summary?, data }
// User content (outside _phantasma/): commit-worthy, not regenerable. A scope can keep another folder / payload field —
// the lyrics sheet keeps its existing lyrics/versions/<id>.json files with the payload under `sheet` (the lyrics chat
// tools read them too). Scope ids are plain words; anything else is refused.
import fs from 'node:fs';
import path from 'node:path';
import { chainLegacy, type SnapshotMeta } from '../src/core/history';
import { keepAutosaves } from './retention';
import { setting } from './settings';

type Send = (res: any, code: number, body: unknown) => void;
type SnapFile = SnapshotMeta & Record<string, any>;

export interface ScopeStore {
  /** folder under the project */
  dir: string;
  /** payload field in the file */
  field: string;
  /** extra numbers for the list (computed from the payload and the file) */
  summarize?: (data: any, file: SnapFile) => Record<string, any>;
  /** add derived fields when a snapshot is created */
  onCreate?: (file: SnapFile) => void;
}

export function historyApi(project: string) {
  const scopes = new Map<string, ScopeStore>();
  const okScope = (s: string) => /^[a-z][\w-]{0,30}$/.test(s);
  const okId = (id: string) => /^[\w-]{1,80}$/.test(id);
  const conf = (scope: string): ScopeStore | null => scopes.get(scope) ?? (okScope(scope) ? { dir: `history/${scope}`, field: 'data' } : null);
  const dirOf = (c: ScopeStore) => path.join(project, c.dir);

  const read = (scope: string, id: string): SnapFile | null => {
    const c = conf(scope);
    if (!c || !okId(id)) return null;
    const f = path.join(dirOf(c), `${id}.json`);
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
  };
  const write = (scope: string, v: SnapFile) => {
    const c = conf(scope)!;
    fs.mkdirSync(dirOf(c), { recursive: true });
    const f = path.join(dirOf(c), `${v.id}.json`);
    fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1));
    fs.renameSync(f + '.tmp', f);
  };

  /** newest first, metadata only (no payloads) */
  const list = (scope: string): SnapshotMeta[] => {
    const c = conf(scope);
    if (!c || !fs.existsSync(dirOf(c))) return [];
    const out = fs.readdirSync(dirOf(c)).filter((f) => f.endsWith('.json')).flatMap((f) => {
      try {
        const v: SnapFile = JSON.parse(fs.readFileSync(path.join(dirOf(c), f), 'utf8'));
        const m: SnapshotMeta = { id: v.id, name: v.name, at: v.at, source: v.source, note: v.note, parent: v.parent, starred: v.starred, summary: v.summary };
        if (c.summarize) m.extra = c.summarize(v[c.field], v);
        return [m];
      } catch { return []; }
    });
    return chainLegacy(out).sort((a, b) => b.at.localeCompare(a.at));
  };

  const create = (scope: string, b: { name?: string; source?: string; note?: string; parent?: string | null; summary?: string; data: unknown }) => {
    const c = conf(scope)!;
    const id = `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${Math.random().toString(36).slice(2, 6)}`;
    const v: SnapFile = {
      id, name: String(b.name || 'untitled').slice(0, 120), at: new Date().toISOString(), source: String(b.source ?? 'manual'),
      note: b.note ? String(b.note).slice(0, 400) : undefined,
      parent: typeof b.parent === 'string' && read(scope, b.parent) ? b.parent : null,
      summary: b.summary ? String(b.summary).slice(0, 200) : undefined,
      [c.field]: b.data,
    };
    c.onCreate?.(v);
    write(scope, v);
    // automatic snapshots beyond Settings → Project → Storage → Keep go, oldest first (never a named or starred one)
    if (v.source === 'auto') { try { keepAutosaves(dirOf(c), setting('keep.autosaves', project)); } catch (e) { console.error('[history] keep', e); } }
    return v;
  };

  const remove = (scope: string, id: string) => {
    // children move up to the deleted snapshot's parent so the graph stays connected
    const up = list(scope).find((x) => x.id === id)?.parent ?? null;
    for (const k of list(scope).filter((x) => x.parent === id)) {
      const kv = read(scope, k.id);
      if (kv) { kv.parent = up; write(scope, kv); }
    }
    fs.unlinkSync(path.join(dirOf(conf(scope)!), `${id}.json`));
  };

  const handler = async (req: any, res: any, url: URL, body: () => Promise<any>, send: Send): Promise<boolean> => {
    const m = url.pathname.match(/^\/api\/history\/([^/]+)(?:\/([^/]+))?$/);
    if (!m) return false;
    const [, scope, id] = m;
    const c = conf(scope);
    if (!c) { send(res, 400, { error: 'bad scope' }); return true; }
    if (!id) {
      if (req.method === 'GET') { send(res, 200, { snapshots: list(scope) }); return true; }
      if (req.method === 'POST') {
        const b = await body();
        if (b.data === undefined) { send(res, 400, { error: 'data required' }); return true; }
        const v = create(scope, b);
        send(res, 200, { id: v.id, name: v.name, at: v.at });
        return true;
      }
    }
    const v = id ? read(scope, id) : null;
    if (!v) { send(res, 404, { error: 'no such snapshot' }); return true; }
    if (req.method === 'GET') { const { [c.field]: data, ...meta } = v; send(res, 200, { ...meta, data }); return true; }
    if (req.method === 'PATCH') {
      const { name, note, starred } = await body();
      if (name) v.name = String(name).slice(0, 120);
      if (note !== undefined) v.note = String(note).slice(0, 400) || undefined;
      if (starred !== undefined) v.starred = !!starred || undefined;
      write(scope, v);
      send(res, 200, { ok: true });
      return true;
    }
    if (req.method === 'DELETE') { remove(scope, v.id); send(res, 200, { ok: true }); return true; }
    send(res, 405, { error: 'method' });
    return true;
  };

  return { register: (scope: string, s: ScopeStore) => scopes.set(scope, s), list, read, create, handler };
}

export type HistoryStore = ReturnType<typeof historyApi>;
