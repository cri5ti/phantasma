// History scopes: the slices of the project that have their own history. Each says which top-level project keys it
// owns (an edit that changes one of them belongs to it), and — when it can be snapshotted — how to read and restore
// its payload, summarise and diff it, and where the "snapshot this came from" pointer lives. `describe` turns an
// edit (state before → after) into a label for the action log. Pure: no store, no React (the store imports this).
// Spec: design/history.md
import type { Draft } from 'immer';
import { changedKeys, entityDiff, type DiffLine } from '../../core/history';
import { feedsVideo } from '../../core/daw';
import { convertGrades } from '../../core/gradeConvert';
import { sheetDuration } from '../../core/sheet';
import { relyric } from '../../core/lyricSync';
import { current, isDraft } from 'immer';
import { templatesOf } from '../../core/templates';
import type { BoardItem, DawSession, DawTrack, Layer, LyricSheet, Project } from '../../core/types';

export interface SnapRef { id: string; name: string }

export interface Scope<T = any> {
  id: string;
  label: string;
  /** top-level project keys this scope owns */
  keys: (keyof Project)[];
  /** can be snapshotted (the rest only label actions) */
  snapshots?: {
    get(p: Project): T | undefined;
    apply(d: Draft<Project>, data: T): void;
    base(p: Project): SnapRef | null;
    setBase(d: Draft<Project>, ref: SnapRef | null): void;
    /** nothing worth saving yet */
    empty(data: T | undefined): boolean;
    summary(data: T): string;
    diff(a: T, b: T): DiffLine[];
    /** one snapshot can be tagged the main one; unset = the working state is main */
    main?: {
      get(p: Project): SnapRef | undefined;
      set(d: Draft<Project>, ref: SnapRef): void;
      /** another snapshot was just made main (its data already applied): bring what depends on it along */
      follow?(d: Draft<Project>): void;
    };
  };
  describe?(a: Project, b: Project, merge?: string): string | null;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const names = (xs: string[]) => (xs.length <= 3 ? xs.join(', ') : `${xs.slice(0, 2).join(', ')} +${xs.length - 2}`);
const q = (s: string) => `‘${s}’`;
const genericBase = (id: string) => ({
  base: (p: Project) => p.bases?.[id] ?? null,
  setBase: (d: Draft<Project>, ref: SnapRef | null) => { if (ref) (d.bases ??= {})[id] = ref; else if (d.bases) delete d.bases[id]; },
});

/** merge-key prefixes → verbs (drags and other coalesced edits say what they were) */
const VERBS: [string, string][] = [
  ['daw-move', 'Move blocks'], ['daw-trim', 'Trim block'], ['daw-fade', 'Fade'], ['daw-sweep', 'Sweep time'], ['daw-import', 'Import stems'],
  ['daw-redetect', 'Re-detect blocks'], ['daw-bpm', 'Tempo'], ['daw-nudge', 'Nudge the grid'], ['daw-master', 'Master volume'],
  ['daw-mix-hookup', 'Hook up the DAW mix'], ['vol-', 'Volume'], ['pan-', 'Pan'], ['eq-', 'EQ'], ['fx-', 'Effect'], ['bgain-', 'Block gain'],
  ['bfi-', 'Fade in'], ['bfo-', 'Fade out'],
];
const verbOf = (merge?: string) => (merge ? VERBS.find(([p]) => merge.startsWith(p))?.[1] : undefined);

// ---- lyrics sheet ---------------------------------------------------------------------------------------

/** what follows the sheet: the length of a project that has no song yet */
export function syncFromSheet(p: Draft<Project>) {
  if (!p.sheet) return;
  // a song file or the DAW mix sets the length otherwise
  if (!p.audio && !feedsVideo(p as Project)) {
    const d = Math.max(30, Math.ceil(sheetDuration(p.sheet as LyricSheet).total + 4));
    if (Math.abs(d - p.duration) > 0.5) p.duration = d;
  }
}

const sheetScope: Scope<LyricSheet> = {
  id: 'sheet', label: 'Lyrics', keys: ['sheet', 'mainSheet'],
  snapshots: {
    get: (p) => (p.sheet ? ({ ...p.sheet, version: undefined } as LyricSheet) : undefined),
    apply: (d, data) => { d.sheet ??= clone(data) as Draft<LyricSheet>; Object.assign(d.sheet, clone(data)); syncFromSheet(d); },
    base: (p) => p.sheet?.version ?? null,
    setBase: (d, ref) => { if (!d.sheet) return; if (ref) d.sheet.version = ref; else delete d.sheet.version; },
    empty: (s) => !s?.blocks.length,
    summary: (s) => `${s.blocks.length} blocks · ${s.blocks.reduce((a, b) => a + b.lines.length, 0)} lines`,
    diff: (a, b) => entityDiff(a.blocks, b.blocks, (x) => x.name, 'block'),
    main: {
      get: (p) => (p.mainSheet?.id ? p.mainSheet : undefined),
      set: (d, ref) => { d.mainSheet = ref; },
      follow: (d) => { const r = relyric(current(d) as Project); if (r) Object.assign(d, r); },
    },
  },
  describe(a, b) {
    const A = a.sheet, B = b.sheet;
    if (a.mainSheet?.id !== b.mainSheet?.id && b.mainSheet) return `Main lyrics: ${q(b.mainSheet.name)}`;
    if (!A || !B) return B ? 'Start the lyrics' : 'Clear the lyrics';
    if (changedKeys(A, B).every((k) => k === 'version')) return B.version ? `Snapshot ${q(B.version.name)}` : 'Detach from the snapshot';
    const ad = B.blocks.filter((x) => !A.blocks.some((y) => y.id === x.id)), rm = A.blocks.filter((x) => !B.blocks.some((y) => y.id === x.id));
    if (ad.length) return `Add ${names(ad.map((x) => q(x.name)))}`;
    if (rm.length) return `Delete ${names(rm.map((x) => q(x.name)))}`;
    const ch = B.blocks.filter((x) => !A.blocks.includes(x));
    if (ch.length) {
      const old = (x: (typeof ch)[number]) => A.blocks.find((y) => y.id === x.id)!;
      const lines = ch.filter((x) => old(x).lines !== x.lines);
      if (lines.length) return `Edit ${names(lines.map((x) => q(x.name)))}`;
      if (ch.every((x) => old(x).at !== x.at || old(x).len !== x.len)) return `Move ${names(ch.map((x) => q(x.name)))}`;
      return `Edit ${names(ch.map((x) => q(x.name)))}`;
    }
    const keys = changedKeys(A, B);
    if (keys.includes('style')) return 'Style';
    if (keys.some((k) => k === 'bpm' || k === 'tempo' || k === 'beatsPerBar')) return 'Tempo';
    if (keys.includes('blocks')) return 'Reorder blocks';
    return null;
  },
};

// ---- timeline -------------------------------------------------------------------------------------------

const TIMELINE_KEYS: (keyof Project)[] = ['tracks', 'layers', 'comps', 'templates', 'groups', 'camera', 'markers', 'cues', 'tempo', 'lyrics'];
type TimelineData = Pick<Project, 'tracks' | 'layers' | 'comps' | 'templates' | 'groups' | 'camera' | 'markers' | 'cues' | 'tempo' | 'lyrics'>;

function layerVerb(o: Layer, n: Layer): string {
  const k = changedKeys(o, n);
  if (k.every((x) => x === 'start' || x === 'end')) return k.length === 2 && Math.abs((n.start - o.start) - (n.end - o.end)) < 1e-6 ? 'Move' : 'Trim';
  if (k.length === 1 && k[0] === 'track') return 'Move';
  if (k.every((x) => x === 'fadeIn' || x === 'fadeOut')) return 'Fade';
  if (k.length === 1 && k[0] === 'enabled') return n.enabled ? 'Show' : 'Hide';
  if (k.length === 1 && k[0] === 'masks') return 'Mask';
  if (k.length === 1 && k[0] === 'effects') return 'Effects on';
  if (k.length === 1 && k[0] === 'name') return 'Rename';
  if (k.length === 1 && k[0] === 'tag') return 'Tag';
  return 'Edit';
}

const timelineScope: Scope<TimelineData> = {
  id: 'timeline', label: 'Timeline', keys: TIMELINE_KEYS,
  snapshots: {
    get: (p) => Object.fromEntries(TIMELINE_KEYS.map((k) => [k, p[k]])) as TimelineData,
    apply: (d, snap) => {
      const data = convertGrades(snap); // (a snapshot from before keeps the colour effects of its day)
      // templates made since are kept: other compositions, or a later snapshot, may use them
      const has = new Set(templatesOf(data).map((t) => t.id)), later = templatesOf(d as Project).filter((t) => !has.has(t.id)).map((t) => (isDraft(t) ? current(t) : t));
      for (const k of TIMELINE_KEYS) { if (data[k as keyof TimelineData] === undefined) delete (d as any)[k]; else (d as any)[k] = clone((data as any)[k]); }
      if (later.length) d.templates = [...(d.templates ?? []), ...later] as Draft<Project>['templates'];
    },
    ...genericBase('timeline'),
    empty: (t) => !t?.layers.length,
    summary: (t) => `${t.layers.length} clips · ${t.tracks.length} tracks${t.comps?.length ? ` · ${t.comps.length} comps` : ''}${t.cues?.length ? ` · ${t.cues.length} cues` : ''}`,
    diff: (a, b) => [
      ...entityDiff(a.layers, b.layers, (x) => x.name, 'clip'),
      ...entityDiff(a.tracks, b.tracks, (x) => x.name, 'track', (x, y) => x.name === y.name),
      ...entityDiff(a.comps ?? [], b.comps ?? [], (x) => x.name, 'comp'),
      ...(JSON.stringify(a.tempo) !== JSON.stringify(b.tempo) ? [{ op: '~' as const, text: 'tempo map' }] : []),
      ...(JSON.stringify(a.cues ?? []) !== JSON.stringify(b.cues ?? []) ? [{ op: '~' as const, text: 'cues' }] : []),
    ],
  },
  describe(a, b) {
    if (a.templates !== b.templates) {
      const A = templatesOf(a), B = templatesOf(b);
      const ad = B.find((t) => !A.some((x) => x.id === t.id)), rm = A.find((t) => !B.some((x) => x.id === t.id));
      const ch = B.find((t) => !A.includes(t));
      return ad ? `New template ${q(ad.name)}` : rm ? `Delete template ${q(rm.name)}` : ch ? `${A.find((t) => t.id === ch.id)?.name !== ch.name ? 'Rename' : 'Edit'} template ${q(ch.name)}` : null;
    }
    if (a.layers !== b.layers) {
      const A = new Map(a.layers.map((l) => [l.id, l]));
      const ad = b.layers.filter((l) => !A.has(l.id)), rm = a.layers.filter((l) => !b.layers.some((x) => x.id === l.id));
      if (ad.length && !rm.length) return ad.length === 1 ? `Add ${q(ad[0].name)}` : `Add ${ad.length} clips`;
      if (rm.length && !ad.length) return rm.length === 1 ? `Delete ${q(rm[0].name)}` : `Delete ${rm.length} clips`;
      if (ad.length || rm.length) return 'Replace clips';
      const ch = b.layers.filter((l) => A.get(l.id) !== l);
      if (ch.length) {
        const verbs = [...new Set(ch.map((l) => layerVerb(A.get(l.id)!, l)))];
        const v = verbs.length === 1 ? verbs[0] : 'Edit';
        return ch.length === 1 ? `${v} ${q(ch[0].name)}` : `${v} ${ch.length} clips`;
      }
      return 'Reorder clips';
    }
    if (a.tracks !== b.tracks) return 'Tracks';
    if (a.comps !== b.comps) return 'Compositions';
    if (a.tempo !== b.tempo) return 'Tempo map';
    if (a.cues !== b.cues || a.markers !== b.markers) return 'Cues';
    if (a.camera !== b.camera) return 'Camera';
    if (a.groups !== b.groups) return 'Groups';
    if (a.lyrics !== b.lyrics) return 'Lyric timing';
    return null;
  },
};

// ---- DAW ------------------------------------------------------------------------------------------------

function trackVerb(o: DawTrack, n: DawTrack): string {
  const k = changedKeys(o, n);
  if (k.length === 1) {
    switch (k[0]) {
      case 'volume': return 'Volume';
      case 'pan': return 'Pan';
      case 'mute': return n.mute ? 'Mute' : 'Unmute';
      case 'solo': return n.solo ? 'Solo' : 'Unsolo';
      case 'name': return 'Rename';
      case 'color': return 'Colour';
      case 'fx': {
        if (n.fx.length > o.fx.length) return `Add ${n.fx[n.fx.length - 1].type === 'eq' ? 'EQ' : n.fx[n.fx.length - 1].type}`;
        if (n.fx.length < o.fx.length) return 'Remove an effect';
        const c = n.fx.find((f, i) => f !== o.fx[i]);
        return c && o.fx.find((f) => f.id === c.id)?.on !== c.on ? (c.on ? 'Enable an effect' : 'Bypass an effect') : 'Effects';
      }
      case 'blocks': {
        const sum = (t: DawTrack) => t.blocks.reduce((a, b) => a + b.dur, 0);
        if (n.blocks.length > o.blocks.length) return Math.abs(sum(n) - sum(o)) < 0.002 ? 'Split' : 'Add blocks';
        if (n.blocks.length < o.blocks.length) return 'Delete blocks';
        return 'Edit blocks';
      }
    }
  }
  return 'Edit';
}

const dawScope: Scope<DawSession> = {
  id: 'daw', label: 'DAW', keys: ['daw'],
  snapshots: {
    get: (p) => p.daw,
    apply: (d, data) => { d.daw = clone(data); },
    ...genericBase('daw'),
    empty: (s) => !s?.tracks.length,
    summary: (s) => `${s.tracks.length} tracks · ${s.tracks.reduce((a, t) => a + t.blocks.length, 0)} blocks · ${s.tracks.reduce((a, t) => a + t.fx.length, 0)} fx · ${s.bpm} bpm`,
    diff: (a, b) => [
      ...entityDiff(a.tracks, b.tracks, (t) => t.name, 'track', (x, y) => JSON.stringify(x) === JSON.stringify(y)).map((l) => {
        if (l.op !== '~') return l;
        const n = b.tracks.find((t) => `track ${t.name}` === l.text.split(' (was')[0]);
        const o = n && a.tracks.find((t) => t.id === n.id);
        return o && n ? { ...l, text: `${l.text}: ${changedKeys(o, n).join(', ')}` } : l;
      }),
      ...(a.bpm !== b.bpm || a.offset !== b.offset ? [{ op: '~' as const, text: `grid ${a.bpm} → ${b.bpm} bpm` }] : []),
      ...(a.master !== b.master ? [{ op: '~' as const, text: `master ${a.master} → ${b.master} dB` }] : []),
    ],
  },
  describe(a, b, merge) {
    const A = a.daw, B = b.daw;
    if (!A || !B) return B ? 'Start the DAW session' : 'Remove the DAW session';
    const verb = verbOf(merge);
    const byId = new Map(A.tracks.map((t) => [t.id, t]));
    const ad = B.tracks.filter((t) => !byId.has(t.id)), rm = A.tracks.filter((t) => !B.tracks.some((x) => x.id === t.id));
    if (ad.length) return verb ?? `Add ${ad.length > 1 ? `${ad.length} tracks` : q(ad[0].name)}`;
    if (rm.length) return `Delete ${names(rm.map((t) => q(t.name)))}`;
    const ch = B.tracks.filter((t) => byId.get(t.id) !== t);
    if (ch.length) {
      const verbs = [...new Set(ch.map((t) => trackVerb(byId.get(t.id)!, t)))];
      const v = verb ?? (verbs.length === 1 ? verbs[0] : 'Edit');
      return `${v} · ${names(ch.map((t) => t.name))}`;
    }
    if (A.tracks !== B.tracks) return 'Reorder tracks';
    if (verb) return verb;
    const k = changedKeys(A, B);
    if (k.includes('toVideo')) return B.toVideo ? 'Mix → video on' : 'Mix → video off';
    if (k.includes('master')) return 'Master volume';
    if (k.some((x) => x === 'bpm' || x === 'offset' || x === 'beatsPerBar' || x === 'songTempo')) return 'Tempo grid';
    return null;
  },
};

/** the stem audios' sessions: labelled like the DAW's, after the audio they are in */
const stemsScope: Scope = {
  id: 'stems', label: 'Stem audio', keys: ['stems'],
  describe(a, b, merge) {
    for (const [id, y] of Object.entries(b.stems ?? {})) {
      const x = a.stems?.[id];
      if (!x || x === y) continue;
      return `${y.name}: ${dawScope.describe!({ daw: x.session } as Project, { daw: y.session } as Project, merge) ?? 'Edit'}`;
    }
    return null;
  },
};

// ---- the rest (labels only) -----------------------------------------------------------------------------

/** what changed between two versions of a board's cards, as an action label */
function cardsVerb(a: BoardItem[], b: BoardItem[]): string | null {
  if (a === b) return null;
  const A = new Map(a.map((c) => [c.id, c])), B = new Map(b.map((c) => [c.id, c]));
  const added = b.filter((c) => !A.has(c.id)), gone = a.filter((c) => !B.has(c.id));
  const n = (k: number, w = 'card') => `${k} ${w}${k === 1 ? '' : 's'}`;
  if (added.length && !gone.length) return `Add ${n(added.length)}`;
  if (gone.length && !added.length) return `Delete ${n(gone.length)}`;
  if (added.length || gone.length) return `Rework ${n(added.length + gone.length)}`;
  const ch = b.filter((c) => A.get(c.id) !== c);
  if (!ch.length) return 'Reorder cards';
  const keys = new Set(ch.flatMap((c) => changedKeys(A.get(c.id)!, c)));
  if ([...keys].every((k) => k === 'x' || k === 'y')) return `Move ${n(ch.length)}`;
  if ((keys.has('w') || keys.has('h')) && [...keys].every((k) => 'xywh'.includes(k))) return 'Resize card';
  if (keys.size === 1 && keys.has('textSize')) return 'Text size';
  if (keys.size === 1 && keys.has('tags')) return `Tag ${n(ch.length)}`;
  if (keys.size === 1 && keys.has('text')) return 'Edit card';
  return `Edit ${n(ch.length)}`;
}

/** what changed among the plan timeline's sections */
function sectionsVerb(a: BoardItem[], b: BoardItem[]): string {
  if (b.length > a.length) return 'Split section';
  if (b.length < a.length) return 'Merge sections';
  const A = new Map(a.map((c) => [c.id, c]));
  const ch = b.filter((c) => A.get(c.id) !== c);
  if (ch.some((c) => A.get(c.id)?.slot?.start !== c.slot?.start)) return 'Move section boundary';
  if (ch.some((c) => A.get(c.id)?.title !== c.title)) return 'Name section';
  return 'Edit section';
}

const planScope: Scope = {
  id: 'plan', label: 'Plan', keys: ['plan'],
  describe(a, b) {
    const A = a.plan?.boards ?? [], B = b.plan?.boards ?? [];
    const ad = B.filter((x) => !A.some((y) => y.id === x.id)), rm = A.filter((x) => !B.some((y) => y.id === x.id));
    if (a.plan?.main?.board !== b.plan?.main?.board && a.plan?.main && b.plan?.main) return cardsVerb(a.plan.main.board, b.plan.main.board);
    if (ad.length) return `New board ${q(ad[0].name)}`;
    if (rm.length) return `Delete board ${q(rm[0].name)}`;
    for (const x of B) { const y = A.find((z) => z.id === x.id); if (y && y.name !== x.name) return `Rename board ${q(x.name)}`; if (y && y.board !== x.board) return cardsVerb(y.board, x.board); }
    if (a.plan?.mainName !== b.plan?.mainName) return 'Rename board';
    if (a.plan?.timeline !== b.plan?.timeline) return sectionsVerb(a.plan?.timeline?.board ?? [], b.plan?.timeline?.board ?? []);
    return 'Reorder boards';
  },
};
const projectScope: Scope = {
  id: 'project', label: 'Project', keys: ['name', 'width', 'height', 'fps', 'duration', 'background', 'audio', 'mediaFolders', 'bases', 'tags'],
  describe: (a, b) => {
    const k = changedKeys(a, b);
    if (k.length === 1 && k[0] === 'duration') return 'Length';
    if (k.length === 1 && k[0] === 'mediaFolders') return 'Media folders';
    if (k.length === 1 && k[0] === 'tags') return 'Tags';
    return 'Project settings';
  },
};

/** the Wave stage's edits (they label themselves: "Wave · …") */
const waveScope: Scope = { id: 'wave', label: 'Wave', keys: ['waves'] };

/** the POC stage's scenes (they label themselves: "POC · …") */
const pocScope: Scope = { id: 'poc', label: 'POC', keys: ['poc'] };

/** in priority order: an edit touching several is labelled by the first */
export const SCOPES: Scope[] = [sheetScope, waveScope, dawScope, stemsScope, timelineScope, planScope, pocScope, projectScope];
export const scopeById = (id: string) => SCOPES.find((s) => s.id === id);

/** which scopes an edit touched and what to call it */
export function attribute(a: Project, b: Project, merge?: string): { scopes: string[]; label: string } {
  const touched = SCOPES.filter((s) => s.keys.some((k) => a[k] !== b[k]));
  const scopes = touched.length ? touched.map((s) => s.id) : ['project'];
  for (const s of touched) {
    const l = s.describe?.(a, b, merge);
    if (l) return { scopes, label: l };
  }
  return { scopes, label: verbOf(merge) ?? `Edit ${(touched[0]?.label ?? 'project').toLowerCase()}` };
}
