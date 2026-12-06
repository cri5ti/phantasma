// The editor's copy of the skills (server/skillsApi.ts reads the files) and which skill dialog is open. A tiny external
// store like ../state.ts. The list is read again whenever it matters: files are edited outside the editor too.
import { useSyncExternalStore } from 'react';
import type { FileSkill, FileScope } from '../../../core/skills';

export interface SkillsState {
  list: FileSkill[];
  dirs: Partial<Record<FileScope, string>>;
  loaded: boolean;
  error?: string;
  /** the Skills dialog, on this skill */
  dialog: null | { name?: string };
  /** what a run of a card's skill would send */
  preview: null | { board: string; card: string; sel: string[] };
}

let st: SkillsState = { list: [], dirs: {}, loaded: false, dialog: null, preview: null };
const subs = new Set<() => void>();
const set = (p: Partial<SkillsState>) => { st = { ...st, ...p }; subs.forEach((f) => f()); };

async function answer(r: Response) {
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j;
}
const keep = (j: { skills: FileSkill[]; dirs: SkillsState['dirs'] }) => {
  // same files, same list: nothing re-renders
  if (st.loaded && !st.error && JSON.stringify(j.skills) === JSON.stringify(st.list)) return;
  set({ list: j.skills, dirs: j.dirs, loaded: true, error: undefined });
};

let pending: Promise<FileSkill[]> | null = null;
export function refreshSkills(): Promise<FileSkill[]> {
  pending ??= fetch('/api/skills').then(answer).then((j) => { keep(j); return st.list; }, (e) => { set({ loaded: true, error: String(e?.message ?? e) }); return st.list; }).finally(() => { pending = null; });
  return pending;
}

let started = false;
const subscribe = (f: () => void) => {
  subs.add(f);
  if (!started) { started = true; void refreshSkills(); window.addEventListener('focus', () => void refreshSkills()); }
  return () => void subs.delete(f);
};
export const useSkills = () => useSyncExternalStore(subscribe, () => st);
export const skillsNow = () => st;

export const openSkills = (name?: string) => { set({ dialog: { name } }); void refreshSkills(); };
export const closeSkills = () => set({ dialog: null });
export const previewSkill = (board: string, card: string, sel: string[] = []) => set({ preview: { board, card, sel } });
export const closePreview = () => set({ preview: null });

export const skillFile = (scope: FileScope, name: string, file: string) => fetch(`/api/skills/file?${new URLSearchParams({ scope, name, file })}`).then(answer).then((j) => String(j.text));
export const skillAction = (action: 'save' | 'create' | 'move' | 'delete', body: Record<string, unknown>) =>
  fetch(`/api/skills/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(answer).then(keep);
