// The pages of the outline: a character's, a place's, and the free pages of "Notes". Each holds a label (shown beside the
// name), markdown, and a Plan board of its own (made when the page is shown, its id kept in the index, and taken away again
// when the page is left with nothing on it: boards.ts). The markdown is a file of its own (script/characters|locations|other/<name>.md, doc.ts mdOf / setMd); the
// label, the title and the board are in script.json (core/script.ts: Entity.label / board, ScriptIndex.pages).
import { boardExists } from '../../core/plan';
import { nodeId, type Entity, type Page } from '../../core/script';
import type { ScriptFrom } from '../../core/types';
import { store } from '../store';
import { adopt, makeBoard } from './boards';
import * as doc from './doc';

/** what the outline can open */
export type PageRef = { t: 'entity'; id: string } | { t: 'page'; id: string };

export interface PageData { title: string; label: string; md: string; board?: string; kind: 'character' | 'place' | 'note'; entity?: Entity }

/** the page a ref names, from the index as it is now (null: it is gone) */
export function pageData(ref: PageRef): PageData | null {
  const i = doc.docUI().index;
  if (ref.t === 'page') {
    const p = i.pages?.find((x) => x.id === ref.id);
    return p ? { title: p.title, label: p.title, md: doc.mdOf(p.id), board: p.board, kind: 'note' } : null;
  }
  const e = i.registry.find((x) => x.id === ref.id);
  return e ? { title: e.label || e.name, label: e.label ?? '', md: doc.mdOf(e.id), board: e.board, kind: e.kind === 'place' ? 'place' : 'character', entity: e } : null;
}

type Patch = { label?: string; md?: string; title?: string; board?: string };
export function patchPage(ref: PageRef, p: Patch) {
  if (p.md !== undefined) doc.setMd(ref.id, p.md);
  if (p.label === undefined && p.title === undefined && p.board === undefined) return;
  if (ref.t === 'page') doc.edit((i) => ({ ...i, pages: (i.pages ?? []).map((x) => (x.id === ref.id ? { ...x, ...(p.title !== undefined ? { title: p.title } : {}), ...(p.board !== undefined ? { board: p.board } : {}) } : x)) }));
  else doc.edit((i) => ({ ...i, registry: i.registry.map((x) => (x.id === ref.id ? { ...x, ...(p.label !== undefined ? { label: p.label || undefined } : {}), ...(p.board !== undefined ? { board: p.board } : {}) } : x)) }));
}

/** the page's board id; makes the board when there is none (call from a handler or an effect, never while rendering) */
export function ensurePageBoard(ref: PageRef): string | null {
  const d = pageData(ref);
  if (!d) return null;
  const from: ScriptFrom = { t: ref.t, id: ref.id };
  if (d.board && boardExists(store.state.project, d.board)) { adopt(d.board, from); return d.board; }
  const id = makeBoard(d.title || 'page', from);
  patchPage(ref, { board: id });
  return id;
}

/** a new, empty page under Notes */
export function addPage(title = 'New note'): string {
  const id = nodeId('pg');
  const page: Page = { id, title };
  doc.edit((i) => ({ ...i, pages: [...(i.pages ?? []), page] }));
  return id;
}

export function removePage(id: string) {
  doc.edit((i) => ({ ...i, pages: (i.pages ?? []).filter((x) => x.id !== id) }));
}

/** a short line of what a page holds, for the outline's tooltips */
export const gist = (md: string) => md.replace(/[#>*_`\-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
