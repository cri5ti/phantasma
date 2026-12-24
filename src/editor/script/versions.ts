// Versions of the script: named snapshots (history/script/<id>.json, server/historyApi.ts: parent-linked, user content),
// like the lyrics library. A version holds the whole script — index (registry, links) and every node's text.
import { hashText, type ScriptData } from '../../core/script';
import * as doc from './doc';

export interface Version { id: string; name: string; at: string; source: string; parent: string | null; summary?: string; starred?: boolean; note?: string }

const url = (id?: string) => `api/history/script${id ? `/${id}` : ''}`;

export async function list(): Promise<Version[]> {
  const r = await fetch(url());
  return r.ok ? ((await r.json()).snapshots as Version[]) : [];
}

const summary = (d: ScriptData) => `${d.nodes.length} nodes · ${(d.nodes.map((n) => n.text).join(' ').match(/\S+/g) ?? []).length} words`;
const textOf = (d: ScriptData) => d.nodes.map((n) => n.text).join('');

/** the working copy has changed since it was loaded from / saved as its version (or has none) */
export function changed(): boolean {
  const v = doc.docUI().index.version;
  return !v || v.hash !== hashText(textOf(doc.toData()));
}

export async function save(name: string, source = 'manual'): Promise<Version | null> {
  await doc.flush();
  const d = doc.toData();
  const parent = doc.docUI().index.version?.id ?? null;
  const r = await fetch(url(), { method: 'POST', body: JSON.stringify({ name, source, parent, summary: summary(d), data: d }) });
  if (!r.ok) return null;
  const v = await r.json();
  doc.edit((i) => ({ ...i, version: { id: v.id, name: v.name, hash: hashText(textOf(d)) } }));
  return { id: v.id, name: v.name, at: v.at, source, parent, summary: summary(d) };
}

/** load a version over the working copy. A working copy that changed since its own version is kept first as an automatic one */
export async function load(id: string): Promise<boolean> {
  const r = await fetch(url(id));
  if (!r.ok) return false;
  const v = await r.json();
  const data = v.data as ScriptData;
  if (!data?.nodes?.length) return false;
  if (changed()) await save(`before loading “${v.name}”`, 'auto');
  await doc.replace(data);
  doc.edit((i) => ({ ...i, version: { id: v.id, name: v.name, hash: hashText(textOf(data)) } }));
  return true;
}

export async function rename(id: string, name: string) { await fetch(url(id), { method: 'PATCH', body: JSON.stringify({ name }) }); }
export async function remove(id: string) { await fetch(url(id), { method: 'DELETE' }); }
