// Generic history for any slice ("scope") of the project — the lyrics sheet, the timeline, the DAW session, …:
//   snapshots — named states of one scope saved to disk, linked to the snapshot they grew from (a git-like graph)
//   actions   — every edit of the session (the undo log), labelled, attributed to the scopes it touched
//   groups    — runs of actions folded into time blocks ("14 edits · DAW · 2 min") for the history panel
// Pure (no DOM / Node), shared by the editor and the server. Editor side: src/editor/history/*. Spec: design/history.md

export interface SnapshotMeta {
  id: string;
  name: string;
  /** ISO time */
  at: string;
  /** 'manual' (saved by the user), 'auto' (kept before something replaced the working state), or a tool name */
  source: string;
  note?: string;
  /** the snapshot this one grew from (null = a root) */
  parent?: string | null;
  starred?: boolean;
  /** one line describing the content (written by the scope when saving) */
  summary?: string;
  /** scope-specific numbers the server adds (lyrics: blocks, lines, duration, profile) */
  extra?: Record<string, any>;
}
export interface Snapshot<T = unknown> extends SnapshotMeta { data: T }

/** one entry of the action log (the state after it is kept by the store) */
export interface ActionEntry {
  id: number;
  /** ms */
  at: number;
  label: string;
  /** scopes it touched, the primary one first */
  scopes: string[];
  merge?: string;
  /** edits coalesced into it (slider drags) */
  count: number;
  /** snapshots saved while the project was at this point */
  snaps?: { scope: string; name: string }[];
}

// ---- snapshot graph -------------------------------------------------------------------------------------

export interface GNode { id: string; parent?: string | null; at: string; source?: string }
export interface GLaid { id: string; row: number; lane: number; parent: string | null; /** how many children, branch points have > 1 */ kids: number }

/**
 * Lay snapshots out like a git graph: newest on top (row 0), one lane per branch. A node continues its parent's
 * lane when it is the parent's first child; later children start a new lane (a fork). Roots start their own lane.
 * `hide` drops nodes (e.g. autosaves) — their children attach to the nearest shown ancestor.
 */
export function layoutGraph(all: GNode[], hide: (v: GNode) => boolean = () => false): { nodes: GLaid[]; lanes: number } {
  const byId = new Map(all.map((v) => [v.id, v]));
  const shown = all.filter((v) => !hide(v));
  const ok = new Set(shown.map((v) => v.id));
  const effParent = (v: GNode): string | null => {
    let p = v.parent ?? null;
    for (let guard = 0; p && !ok.has(p) && guard < 1000; guard++) p = byId.get(p)?.parent ?? null;
    return p && ok.has(p) ? p : null;
  };
  const asc = [...shown].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  const lane = new Map<string, number>();
  const kids = new Map<string, number>();
  let lanes = 0;
  for (const v of asc) {
    const p = effParent(v);
    const n = p ? kids.get(p) ?? 0 : 0;
    if (p && n === 0 && lane.has(p)) lane.set(v.id, lane.get(p)!);
    else lane.set(v.id, lanes++);
    if (p) kids.set(p, n + 1);
  }
  const nodes = asc.map((v, i) => ({ id: v.id, row: asc.length - 1 - i, lane: lane.get(v.id)!, parent: effParent(v), kids: kids.get(v.id) ?? 0 }));
  return { nodes: nodes.reverse(), lanes: Math.max(1, lanes) };
}

/** snapshots saved before the graph existed have no parent field: chain them by time so old history reads as a line */
export function chainLegacy<T extends { id: string; at: string; parent?: string | null }>(vs: T[]): T[] {
  const asc = [...vs].sort((a, b) => a.at.localeCompare(b.at));
  let prev: string | null = null;
  const fixed = new Map<string, string | null>();
  for (const v of asc) { fixed.set(v.id, v.parent === undefined ? prev : v.parent); prev = v.id; }
  return vs.map((v) => (v.parent === undefined ? { ...v, parent: fixed.get(v.id) ?? null } : v));
}

// ---- action groups --------------------------------------------------------------------------------------

export interface ActionRun { label: string; count: number; first: number; last: number }
export interface ActionGroup {
  /** index range in the log (inclusive) */
  first: number;
  last: number;
  scope: string;
  at0: number;
  at1: number;
  /** edits in it (coalesced drags count once per entry) */
  size: number;
  /** consecutive same-label entries folded: "Move blocks ×4" */
  runs: ActionRun[];
}

/**
 * Fold the log into time blocks: consecutive actions on the same primary scope join a group while each follows the
 * previous within `gap` ms and the group spans at most `span` ms. Entry 0 (the opened state) stays on its own.
 */
export function groupActions(log: ActionEntry[], gap = 120_000, span = 600_000): ActionGroup[] {
  const out: ActionGroup[] = [];
  log.forEach((e, i) => {
    const g = out[out.length - 1];
    const scope = e.scopes[0] ?? 'project';
    if (i > 1 && g && g.scope === scope && e.at - g.at1 <= gap && e.at - g.at0 <= span) {
      g.last = i; g.at1 = e.at; g.size++;
      const r = g.runs[g.runs.length - 1];
      if (r.label === e.label) { r.count++; r.last = i; } else g.runs.push({ label: e.label, count: 1, first: i, last: i });
    } else {
      out.push({ first: i, last: i, scope, at0: e.at, at1: e.at, size: 1, runs: [{ label: e.label, count: 1, first: i, last: i }] });
    }
  });
  return out;
}

/** a group's title: its one label, or "n edits" */
export const groupTitle = (g: ActionGroup) => (g.runs.length === 1 ? (g.size > 1 ? `${g.runs[0].label} ×${g.size}` : g.runs[0].label) : `${g.size} edits`);

// ---- diffs ----------------------------------------------------------------------------------------------

export interface DiffLine { op: '+' | '-' | '~' | '='; text: string }

/**
 * Entity lists keyed by id: what was added / removed / changed, by name. `same` decides "unchanged" (default:
 * equal JSON); `name` labels an entity.
 */
export function entityDiff<T extends { id: string }>(a: T[], b: T[], name: (x: T) => string, what = '', same: (x: T, y: T) => boolean = (x, y) => JSON.stringify(x) === JSON.stringify(y)): DiffLine[] {
  const A = new Map(a.map((x) => [x.id, x])), B = new Map(b.map((x) => [x.id, x]));
  const out: DiffLine[] = [];
  const pre = what ? `${what} ` : '';
  for (const x of b) {
    const o = A.get(x.id);
    if (!o) out.push({ op: '+', text: `${pre}${name(x)}` });
    else if (!same(o, x)) out.push({ op: '~', text: `${pre}${name(x)}${name(o) !== name(x) ? ` (was ${name(o)})` : ''}` });
  }
  for (const x of a) if (!B.has(x.id)) out.push({ op: '-', text: `${pre}${name(x)}` });
  return out;
}

/** which fields of two objects differ (shallow) */
export const changedKeys = <T extends object>(a: T, b: T) => (Object.keys({ ...a, ...b }) as (keyof T)[]).filter((k) => a[k] !== b[k]);

export const fingerprint = (x: unknown) => JSON.stringify(x ?? null);
