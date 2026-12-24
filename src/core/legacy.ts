// Projects saved before the old storyboard was removed: read once when a project is opened, written in the new shape by its
// next save. Pure (no store, no DOM). Nothing the person wrote is thrown away: what has no place any more becomes a card.
//
//   storyboard.board       → plan.main.board (the Plan's default board)
//   storyboard.brief.lyrics → the lyric sheet, when the project has none (Lyrics owns the words)
//   brief.prompt / .style   → a note card each on the main board (the director brief and look are no longer used by anything)
//   storyboard.shots / log  → dropped (an AI shot list with stock picks)
//   stock cards             → note cards ("stock clip", its tags and author)
//   layer.shot              → dropped
import { uid } from './project';
import { emptySheet, replaceAllText } from './sheet';
import type { BoardItem, Comp, LyricSheet, Plan, Project } from './types';

const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);

/** a stock card as a plain note: what it showed, in words */
function stockNote(c: Record<string, any>): BoardItem {
  const s = isObj(c.stock) ? c.stock : {};
  const bits = [c.text, s.kind === 'image' ? 'stock picture' : 'stock clip', s.author ? `by ${s.author}` : '', Array.isArray(s.tags) ? s.tags.slice(0, 6).join(', ') : '']
    .filter((x) => typeof x === 'string' && x.trim());
  const { stock: _s, ...rest } = c;
  return { ...(rest as BoardItem), kind: 'note', text: bits.join(' · ') };
}

/** cards of any board: no stock kind, no stock field */
export function cleanCards(list: unknown): BoardItem[] {
  if (!Array.isArray(list)) return [];
  return list.filter(isObj).map((c) => (c.kind === 'stock' || c.stock ? stockNote(c) : c) as BoardItem);
}

const dropShot = (l: any) => { if (isObj(l) && 'shot' in l) { const { shot: _s, ...rest } = l; return rest; } return l; };

/** true when `raw` still has any of the old shapes (a cheap check so a current project is returned as it is) */
export const isLegacy = (raw: any): boolean =>
  isObj(raw) && (
    'storyboard' in raw
    || [...(raw.layers ?? []), ...(raw.comps ?? []).flatMap((c: any) => c?.layers ?? [])].some((l: any) => isObj(l) && 'shot' in l)
    || [raw.plan?.main?.board, ...(raw.plan?.boards ?? []).map((b: any) => b?.board), raw.plan?.timeline?.board].some((b) => Array.isArray(b) && b.some((c: any) => isObj(c) && (c.kind === 'stock' || 'stock' in c)))
  );

/** the project in the current shape */
export function migrateLegacy(raw: Project): Project {
  if (!isLegacy(raw)) return raw;
  const old = (raw as any).storyboard;
  const { storyboard: _sb, ...rest } = raw as any;
  const p: Project = rest;
  const plan: Plan = { ...(p.plan ?? { boards: [] }), boards: (p.plan?.boards ?? []).map((b) => ({ ...b, board: cleanCards(b.board) })) };
  if (plan.timeline) plan.timeline = { ...plan.timeline, board: cleanCards(plan.timeline.board) };

  // the default board
  let main: BoardItem[] = plan.main ? cleanCards(plan.main.board) : cleanCards(old?.board);
  const brief = isObj(old?.brief) ? old.brief : {};
  for (const [title, key] of [['Director brief', 'prompt'], ['Look and style', 'style']] as const) {
    const t = typeof brief[key] === 'string' ? brief[key].trim() : '';
    if (!t) continue;
    const x = main.length ? Math.min(...main.map((c) => c.x)) : 20;
    const y = main.length ? Math.max(...main.map((c) => c.y)) + 200 : 20;
    main = [...main, { id: uid('b'), kind: 'note', title, text: t, tags: [], x, y }];
  }
  if (main.length || plan.main) plan.main = { board: main };
  p.plan = plan;

  // the lyrics typed into the brief belong to the Lyrics stage: a sheet, when there is none
  const words = typeof brief.lyrics === 'string' ? brief.lyrics.trim() : '';
  if (words && !p.sheet?.blocks?.length) {
    const bpm = p.tempo?.[0]?.bpm;
    const s: LyricSheet = (p.sheet as LyricSheet | undefined) ?? emptySheet(bpm && bpm > 0 ? bpm : 90, p.tempo?.[0]?.beatsPerBar ?? 4);
    const copy = JSON.parse(JSON.stringify(s)) as LyricSheet;
    replaceAllText(copy, words);
    if (copy.blocks.length) p.sheet = copy;
  }

  p.layers = (p.layers ?? []).map(dropShot);
  if (p.comps) p.comps = p.comps.map((c: Comp) => ({ ...c, layers: (c.layers ?? []).map(dropShot) }));
  return p;
}
