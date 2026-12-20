// Lyrics stage actions: library (versions), AI proposals, block clipboard, song alignment, read-along click track.
import { alignLyrics, type AsrWord } from '../../core/lyrics';
import {
  addBlock, applyRawText, blocksFromTimed, insertCopy, kindOf, lyricWords, normalize, paintEnergy, paintSpans, pruneTags,
  rebaseTag, removeBlock, reorderBlock, ripple, sheetToText, sid, singText, sorted, syncLinks,
  tempoFromSections, LABEL_COLORS, SheetClock, type LineStamp,
} from '../../core/sheet';
import type { BlockKind, LyricSheet, SheetBlock } from '../../core/types';
import { adoptTiming, isMainSheet, retimeLines, sungTimes } from '../../core/lyricSync';
import { projectLyrics } from '../../core/dawLyrics';
import { syncFromSheet } from '../history/scopes';
import type { ProfileSummary } from '../../core/lyricMetrics';
import { uid } from '../../core/project';
import { store } from '../store';
import type { SnapshotMeta } from '../../core/history';
import * as H from '../history/snapshots';
import { placeTimed, type Transcript as LTranscript } from '../lyricsActions';
import { clockOf, editSheet, lx, sheet, toast } from './state';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

// ---- library ------------------------------------------------------------------------------------

export interface VersionInfo { id: string; name: string; at: string; source: string; note?: string; parent?: string | null; starred?: boolean; blocks: number; lines: number; duration: number; profile?: ProfileSummary }

// the library is the generic history store's 'sheet' scope (history/snapshots.ts); these keep the lyrics names
const toInfo = (m: SnapshotMeta): VersionInfo => ({ ...m, blocks: m.extra?.blocks ?? 0, lines: m.extra?.lines ?? 0, duration: m.extra?.duration ?? 0, profile: m.extra?.profile });
export const listVersions = () => H.listSnapshots('sheet').then((vs) => vs.map(toInfo));
export const getVersion = (id: string) => H.getSnapshot<LyricSheet>('sheet', id).then((v) => ({ id: v.id, name: v.name, sheet: v.data, profile: (v as unknown as { profile?: ProfileSummary }).profile }));
export const patchVersion = (id: string, p: { name?: string; note?: string; starred?: boolean }) => H.patchSnapshot('sheet', id, p);
export const renameVersion = (id: string, name: string) => patchVersion(id, { name });
export const deleteVersion = (id: string) => H.deleteSnapshot('sheet', id);
export const isDirtySinceVersion = () => H.isDirty('sheet');
export const markSaved = () => H.markSaved('sheet');

/** save the working copy as a child of the version it came from (so saving after loading an older one forks the history) */
export const saveVersion = (name: string, source = 'manual', note?: string, parent?: string | null) => H.saveSnapshot('sheet', name, source, note, parent === undefined ? sheet().version?.id ?? null : parent);

/** keep the working copy before something replaces it (switch version, seed, align) */
export const snapshot = (reason: string) => H.autoSnapshot('sheet', reason);

export async function loadVersion(id: string) {
  const v = await H.loadSnapshot('sheet', id);
  lx.set({ editing: null, wsel: null, focus: null, selBlock: null });
  toast(`loaded “${v.name}”`);
}

/** start a draft branch from a version: load it, then save it right away under a new name (parent = that version) */
export async function forkVersion(id: string, name: string, note?: string) {
  const r = await H.forkSnapshot('sheet', id, name, note);
  lx.set({ editing: null, wsel: null, focus: null, selBlock: null });
  return r;
}

/** detach the working copy from the history: the next save starts a new root (a rewrite from scratch) */
export async function startFresh() {
  await H.startFresh('sheet');
  toast('detached — the next save starts a new line of history');
}

export const nextVersionName = () => H.nextSnapshotName('sheet');

// ---- idea-board cards ↔ lyrics ------------------------------------------------------------------

/** attach a board card to a block: the AI reads it whenever that block is in focus */
export function attachCard(blockId: string, cardId: string) {
  const b = sheet().blocks.find((x) => x.id === blockId);
  if (!b || b.refs?.includes(cardId)) return toast(b ? 'already attached' : 'select a block first');
  editSheet((d) => { const x = d.blocks.find((y) => y.id === blockId); if (x) x.refs = [...(x.refs ?? []), cardId]; });
  toast(`attached to ${b.name}`);
}
export const detachCard = (blockId: string, cardId: string) =>
  editSheet((d) => { const x = d.blocks.find((y) => y.id === blockId); if (x) x.refs = (x.refs ?? []).filter((r) => r !== cardId); });

/** mark a card as being about a library version (shown as a badge in the history graph) */
export function markCardVersion(cardId: string, versionId: string) {
  store.editSB((d) => { const c = d.board.find((x) => x.id === cardId); if (c) c.versions = c.versions?.includes(versionId) ? c.versions.filter((v) => v !== versionId) : [...(c.versions ?? []), versionId]; });
}

/** add cards the AI wrote through its add_card tool (placed under the existing ones) */
export function addAiCards(cards: { kind: string; title: string; text: string; tags: string[]; links: string[] }[], model: string) {
  store.editSB((d) => {
    const at = new Date().toISOString();
    const bottom = d.board.reduce((m, b) => Math.max(m, b.y), 0);
    cards.forEach((c, i) => d.board.push({ id: uid('b'), kind: c.kind as any, title: c.title, text: c.text, tags: c.tags, links: c.links, x: 20 + (i % 4) * 230, y: bottom + 200 + Math.floor(i / 4) * 200, source: { model, at } }));
  });
}

/** one-time import of the notes the first lyrics board kept on disk (lyrics/board.json) into the shared idea board */
export async function importLegacyNotes() {
  try {
    const { notes } = await (await fetch('api/sheet/board/legacy')).json() as { notes: any[] };
    if (!notes?.length) return;
    const ids = new Map<string, string>(notes.map((n) => [n.id, uid('b')]));
    store.editSB((d) => {
      const bottom = d.board.reduce((m, b) => Math.max(m, b.y), 0);
      notes.forEach((n, i) => d.board.push({
        id: ids.get(n.id)!, kind: n.kind ?? 'note', title: n.title, text: n.body, tags: n.tags ?? [], pinned: n.pinned || undefined,
        links: [...(n.links ?? []), ...(n.from ? [n.from] : [])].map((l: string) => ids.get(l)).filter(Boolean) as string[],
        versions: n.versions?.length ? n.versions : undefined, x: 20 + (i % 4) * 230, y: bottom + 200 + Math.floor(i / 4) * 200,
        source: n.by === 'ai' ? { model: n.model ?? 'AI', at: n.at } : undefined,
      }));
    });
    await fetch('api/sheet/board/legacy', { method: 'POST' });
    toast(`moved ${notes.length} board note(s) to the idea board`);
  } catch { /* ignore */ }
}

// ---- block clipboard ----------------------------------------------------------------------------

let clip: SheetBlock | null = null;
export function copyBlock(id: string) {
  const b = sheet().blocks.find((x) => x.id === id);
  if (!b) return;
  clip = clone(b);
  try { navigator.clipboard?.writeText([`[${b.name}]`, ...b.lines.map((l) => l.text)].join('\n')); } catch { /* ignore */ }
  toast(`copied ${b.name} — Ctrl+V pastes, Ctrl+Shift+V pastes linked`);
}
export function pasteBlock(afterId: string | null, linked: boolean) {
  if (!clip) return toast('nothing copied');
  const src = clip;
  let made: SheetBlock | null = null;
  editSheet((d) => {
    const orig = d.blocks.find((x) => x.id === src.id);
    if (linked && !orig) { made = insertCopy(d as LyricSheet, src, afterId, false); return; }
    made = insertCopy(d as LyricSheet, orig ? clone(orig) : src, afterId, linked);
  });
  if (made) lx.set({ selBlock: (made as SheetBlock).id });
  if (linked && !sheet().blocks.some((x) => x.id === src.id)) toast('original is gone — pasted unlinked');
}
export function duplicateBlock(id: string, linked: boolean) {
  const b = sheet().blocks.find((x) => x.id === id);
  if (!b) return;
  let made: SheetBlock | null = null;
  editSheet((d) => { made = insertCopy(d as LyricSheet, clone(b), id, linked); });
  if (made) lx.set({ selBlock: (made as SheetBlock).id });
}

export function newBlockAt(beat: number, kind: BlockKind = 'verse', bars = 8) {
  let id = '';
  editSheet((d) => { id = addBlock(d as LyricSheet, beat, kind, bars).id; });
  lx.set({ selBlock: id });
  return id;
}

export function deleteBlock(id: string) {
  editSheet((d) => removeBlock(d as LyricSheet, id, true));
  lx.set({ selBlock: null, editing: null });
}

/** insert (bars > 0) or remove (bars < 0) pause after block `id` */
export function gapAfter(id: string, bars: number) {
  editSheet((d) => {
    const b = d.blocks.find((x) => x.id === id);
    if (!b) return;
    const end = b.at + b.len;
    const next = sorted(d as LyricSheet).find((x) => x.at >= end - 1e-6 && x.id !== id);
    const delta = bars * d.beatsPerBar;
    const room = next ? next.at - end : 0;
    ripple(d as LyricSheet, end, delta < 0 ? -Math.min(room, -delta) : delta, id);
  });
}

// ---- AI proposals -------------------------------------------------------------------------------

export interface Proposal { id: string; tool: string; input: any; before?: any; checks?: any; supersedes?: string }

const findLine = (s: LyricSheet, lineId: string) => {
  for (const b of sorted(s)) { const i = b.lines.findIndex((l) => l.id === lineId); if (i >= 0) return { b, i }; }
  return null;
};

/** line edits (replace / insert_after / delete); `only` restricts to some edit indices */
export function applyLineEdits(edits: { op: string; line_id: string; text?: string }[]) {
  editSheet((d) => {
    const s = d as LyricSheet;
    const touched = new Set<SheetBlock>();
    for (const e of edits) {
      const f = findLine(s, e.line_id);
      if (!f) continue;
      const { b, i } = f;
      if (e.op === 'replace' && e.text !== undefined) {
        const old = b.lines[i].text;
        b.lines[i].text = e.text.trim();
        s.tags = s.tags.flatMap((t) => (t.line === e.line_id ? (rebaseTag(t, old, b.lines[i].text) ?? []) : [t]));
      } else if (e.op === 'insert_after' && e.text !== undefined) {
        b.lines.splice(i + 1, 0, { id: sid('l'), text: e.text.trim() });
      } else if (e.op === 'delete') b.lines.splice(i, 1);
      touched.add(b);
    }
    for (const b of touched) if (b.link) syncLinks(s, b.id);
    pruneTags(s);
  });
}

/** replace consecutive lines with one alternative (several lines separated by \n); `merge` lets Alt+[ ] cycle */
export function applyAlternative(lineIds: string[], option: string, merge?: string) {
  editSheet((d) => {
    const s = d as LyricSheet;
    // the block of any of the ids (an earlier option may have removed some of them)
    let f: ReturnType<typeof findLine> = null;
    for (const id of lineIds) { f = findLine(s, id); if (f) break; }
    if (!f) return;
    const { b } = f;
    const idx = b.lines.map((l, i) => (lineIds.includes(l.id) ? i : -1)).filter((i) => i >= 0);
    const i0 = Math.min(...idx), i1 = Math.max(...idx);
    const sub = b.lines.slice(i0, i1 + 1);
    const texts = option.split('\n').map((t) => t.trim()).filter(Boolean);
    // ids stay with their position, so cycling options keeps tags and references stable
    const fresh = texts.map((t, k) => (k < sub.length ? { ...sub[k], text: t } : { id: sid('l'), text: t }));
    const old = new Map(sub.map((l) => [l.id, l.text]));
    s.tags = s.tags.flatMap((t) => {
      const ot = old.get(t.line);
      if (ot === undefined) return [t];
      const nl = fresh.find((l) => l.id === t.line);
      return nl ? (rebaseTag(t, ot, nl.text) ?? []) : [];
    });
    b.lines.splice(i0, sub.length, ...fresh);
    if (b.link) syncLinks(s, b.id);
    pruneTags(s);
  }, merge);
}

export function applyBlockOps(ops: any[]) {
  editSheet((d) => {
    const s = d as LyricSheet;
    const bpb = s.beatsPerBar;
    for (const o of ops) {
      const b = o.block_id ? s.blocks.find((x) => x.id === o.block_id) : undefined;
      if (o.op === 'add') {
        const after = o.after_block_id ? s.blocks.find((x) => x.id === o.after_block_id) : sorted(s)[s.blocks.length - 1];
        const at = after ? after.at + after.len : 0;
        const len = Math.max(1, Math.round(o.bars)) * bpb;
        ripple(s, at, len);
        const kind: BlockKind = o.kind ?? kindOf(o.name);
        s.blocks.push({ id: sid('b'), kind, name: o.name, at, len, lines: (o.lines ?? []).map((t: string) => ({ id: sid('l'), text: t })) });
      } else if (!b) continue;
      else if (o.op === 'remove') removeBlock(s, b.id, true);
      else if (o.op === 'rename') { b.name = o.name; b.kind = o.kind ?? kindOf(o.name); }
      else if (o.op === 'resize') { const nl = Math.max(1, Math.round(o.bars * bpb)); ripple(s, b.at + b.len, nl - b.len, b.id); b.len = nl; }
      else if (o.op === 'move') {
        const order = sorted(s).filter((x) => x.id !== b.id);
        const ai = o.after_block_id ? order.findIndex((x) => x.id === o.after_block_id) : -1;
        reorderBlock(s, b.id, ai + 1);
      } else if (o.op === 'gap') {
        const prev = sorted(s).filter((x) => x.at < b.at).pop();
        const prevEnd = prev ? prev.at + prev.len : 0;
        ripple(s, b.at, prevEnd + o.bars * bpb - b.at);
      }
    }
    normalize(s);
    pruneTags(s);
  });
}

function labelId(s: LyricSheet, name: string) {
  const n = name.trim().toLowerCase();
  let l = s.labels.find((x) => x.name.toLowerCase() === n);
  if (!l) { l = { id: sid('lb'), name: name.trim(), color: LABEL_COLORS[s.labels.length % LABEL_COLORS.length] }; s.labels.push(l); }
  return l.id;
}

export function applyLayerOps(ops: any[]) {
  editSheet((d) => {
    const s = d as LyricSheet;
    const bpb = s.beatsPerBar;
    for (const o of ops) {
      const a = (o.from_bar - 1) * bpb, b = (o.to_bar - 1) * bpb;
      if (o.op === 'energy') {
        let t = s.tracks.find((x) => x.kind === 'energy');
        if (!t) { t = { id: sid('tr'), name: 'Energy', kind: 'energy', spans: [], points: [] }; s.tracks.push(t); }
        t.points = paintEnergy(t.points ?? [], a, o.from, b, o.to);
        continue;
      }
      const lid = labelId(s, o.label);
      let t = s.tracks.find((x) => x.name.toLowerCase() === String(o.track).toLowerCase() && x.kind !== 'energy');
      if (!t) { t = { id: sid('tr'), name: o.track, kind: 'mixed', spans: [] }; s.tracks.push(t); }
      if (t.kind === 'channel' && t.label !== lid) {
        // a channel track only carries its own label: put the others on a mixed track next to it
        let m = s.tracks.find((x) => x.kind === 'mixed' && x.name.toLowerCase() === `${t!.name} mix`.toLowerCase());
        if (!m) { m = { id: sid('tr'), name: `${t.name} mix`, kind: 'mixed', spans: [] }; s.tracks.splice(s.tracks.indexOf(t) + 1, 0, m); }
        t = m;
      }
      t.spans = paintSpans(t.spans, a, b, lid, o.op === 'add');
    }
  });
}

export function applyTagOps(ops: any[]) {
  editSheet((d) => {
    const s = d as LyricSheet;
    for (const o of ops) {
      const f = findLine(s, o.line_id);
      if (!f) continue;
      const text = f.b.lines[f.i].text;
      const from = text.indexOf(o.words);
      if (from < 0) continue;
      const to = from + o.words.length;
      if (o.op === 'remove') s.tags = s.tags.filter((t) => !(t.line === o.line_id && t.from < to && t.to > from));
      else s.tags.push({ id: sid('t'), line: o.line_id, from, to, kind: o.kind ?? 'note', note: o.note });
    }
  });
}

export const applyStyle = (style: string) => editSheet((d) => { d.style = style; });

/** apply a whole proposal (alternatives: option index) */
export function applyProposal(p: Proposal, opt?: { edits?: number[]; option?: number; merge?: string }) {
  const x = p.input;
  if (p.tool === 'propose_lines') applyLineEdits(opt?.edits ? x.edits.filter((_: any, i: number) => opt.edits!.includes(i)) : x.edits);
  else if (p.tool === 'propose_alternatives') applyAlternative(x.line_ids, x.options[opt?.option ?? 0], opt?.merge);
  else if (p.tool === 'propose_blocks') applyBlockOps(x.ops);
  else if (p.tool === 'propose_layers') applyLayerOps(x.ops);
  else if (p.tool === 'propose_tags') applyTagOps(x.ops);
  else if (p.tool === 'propose_style') applyStyle(x.style);
}

// ---- raw text ------------------------------------------------------------------------------------

/** when each sheet line is sung, by `block/line` (the timeline's lyrics) */
export const sungLineTimes = () => sungTimes(store.state.project.lyrics?.lines ?? []);

/**
 * Raw view text → the sheet. "start --> end" stamps that differ from when the line is sung move its timed words there
 * (lines not in the timed lyrics yet get them), and the sheet adopts the new timing; main lyrics only. One undo step.
 */
export function applyRaw(text: string) {
  const before = sungLineTimes();
  const key = `raw-${Date.now()}`;
  let stamps: LineStamp[] = [];
  editSheet((d) => { stamps = applyRawText(d as LyricSheet, text); }, key);
  const p = store.state.project;
  const s = p.sheet as LyricSheet | undefined;
  const typed = stamps.flatMap((m) => {
    const b = before.get(`${m.block}/${m.line}`);
    if (b && Math.abs(b.t - m.t) <= 0.006 && Math.abs(b.e - m.e) <= 0.006) return [];
    const blk = s?.blocks.find((x) => x.id === m.block);
    const words = lyricWords(blk?.lines.find((x) => x.id === m.line)?.text ?? '');
    return blk && words.length ? [{ ...m, section: blk.name, words }] : [];
  });
  if (!typed.length) return;
  if (!isMainSheet(p)) { toast('times not applied: only the main lyrics set when lines are sung'); return; }
  const next = retimeLines(p.lyrics, typed, p.duration);
  if (!next) return;
  store.edit((d) => { d.lyrics = next; }, key);
  // a DAW stem's words are re-projected by the edit: adopt from the timeline lyrics as they are now
  const blocks = new Set(typed.map((x) => x.block));
  store.edit((d) => { if (d.sheet) adoptTiming(d.sheet as LyricSheet, store.state.project.lyrics, blocks); }, key);
  toast(`${typed.length} line${typed.length === 1 ? '' : 's'} moved to the typed times`);
}

// ---- song link ----------------------------------------------------------------------------------

export async function transcript(): Promise<LTranscript | null> {
  const r = await fetch('api/lyrics/transcript');
  return r.ok ? r.json() : null;
}

/** sheet tempo ← song tempo map (beats keep their bars; blocks are re-timed by alignment afterwards) */
export function useSongTempo(d: LyricSheet) {
  const t = tempoFromSections(store.state.project.tempo, d.beatsPerBar);
  if (!t) return false;
  Object.assign(d, t, { songTempo: true });
  return true;
}

/** Align the sheet's sung lines to the stored transcript → project.lyrics (with sheet back-refs) + adopt timing. */
export async function alignSheet(opts: { adopt: boolean } = { adopt: true }) {
  const tr = await transcript();
  if (!tr) throw new Error('no transcript yet — run “Transcribe + align” (needs OPENAI_API_KEY)');
  const s = sheet();
  const parsed: { section?: string; words: string[] }[] = [];
  const refs: { block: string; line: string }[] = [];
  for (const b of sorted(s)) for (const l of b.lines) {
    const ws = lyricWords(l.text);
    if (!ws.length) continue;
    parsed.push({ section: b.name, words: ws });
    refs.push({ block: b.id, line: l.id });
  }
  if (!parsed.length) throw new Error('the sheet has no sung lines to align');
  await snapshot('before aligning to the song');
  // a DAW stem transcript is in stem time: align within the stem's length
  const aligned = alignLyrics(parsed, tr.words, tr.stem ? tr.duration ?? store.state.project.duration : store.state.project.duration);
  aligned.lines.forEach((l, i) => { l.sheet = refs[i]; });
  const key = `align-sheet-${Date.now()}`;
  store.edit((p) => {
    placeTimed(p, aligned, tr);
    p.sheet ??= clone(s);
    if (!p.sheet.songTempo) useSongTempo(p.sheet as LyricSheet);
    if (p.storyboard) p.storyboard.brief.lyrics = sheetToText(p.sheet as LyricSheet);
  }, { merge: key, label: 'Align the lyric sheet to the song' });
  // the timeline lyrics are only final after the edit (a DAW stem's words get projected): adopt from those
  if (opts.adopt) store.edit((p) => { if (p.sheet) adoptTiming(p.sheet as LyricSheet, store.state.project.lyrics); }, key);
  const m = aligned.source?.matched ?? 0, n = aligned.source?.total ?? 0;
  toast(`aligned ${m}/${n} words to the song`);
}

export const adoptSongTiming = () => editSheet((d) => adoptTiming(d as LyricSheet, store.state.project.lyrics));
export const takeSongTempo = () => editSheet((d) => { if (!useSongTempo(d as LyricSheet)) toast('the song has no tempo map yet'); });

/** New sheet lyrics from the transcript (or the timed lyrics) — the current sheet is kept in the library. */
export async function seedFromSong(from: 'transcript' | 'aligned') {
  if (from === 'aligned') return seedFromTimed();
  const tr = await transcript();
  if (!tr) throw new Error('no transcript yet — transcribe the song first');
  const { fromTranscript } = await import('../../core/lyrics');
  const lines = fromTranscript(tr.words, tr.segments).lines.map((l) => ({ text: l.words.map((w) => w.w).join(' '), t: l.words[0].t, e: l.words[l.words.length - 1].e }));
  if (!lines.length) throw new Error('nothing to seed from');
  await H.keepMain('sheet');
  await snapshot('before seeding from the song');
  editSheet((d) => {
    const s = d as LyricSheet;
    useSongTempo(s);
    s.blocks = blocksFromTimed(s, lines);
    s.tags = [];
    delete s.version;
  });
  toast(`seeded ${lines.length} lines from the transcript`);
}

/**
 * The sheet written out from the timed lyrics, each timed line linked to its sheet line, and saved as the main
 * version: from then on the two stay in step.
 */
export async function seedFromTimed() {
  // lyrics on a DAW stem: project them afresh (the stored projection only changes with an edit)
  const daw = store.state.project.daw;
  const timed = (daw?.lyrics ? projectLyrics(daw).lyrics : store.state.project.lyrics)?.lines.filter((l) => l.words.length) ?? [];
  if (!timed.length) throw new Error('no timed lyrics yet — transcribe the song first');
  await H.keepMain('sheet');
  await snapshot('before seeding from the song');
  store.edit((p) => {
    p.sheet ??= clone(sheet());
    const s = p.sheet as LyricSheet;
    useSongTempo(s);
    s.blocks = blocksFromTimed(s, timed.map((l) => ({ text: l.words.map((w) => w.w).join(' '), t: l.words[0].t, e: l.words[l.words.length - 1].e })));
    s.tags = [];
    delete s.version;
    // blocks keep the lines in song order: link them back one to one
    const refs = sorted(s).flatMap((b) => b.lines.map((l) => ({ block: b.id, line: l.id })));
    const stem = p.daw?.lyrics;
    const done = new Set<string>();
    timed.forEach((l, i) => {
      const id = stem ? l.id.split('@')[0] : l.id;
      const to = (stem ?? p.lyrics!).lines.find((x) => x.id === id);
      if (to && !done.has(id)) { to.sheet = refs[i]; done.add(id); }
    });
    syncFromSheet(p);
  }, { label: 'Lyrics from the song' });
  const r = await H.saveSnapshot('sheet', await nextVersionName(), 'manual', 'from the transcribed song');
  await H.makeMain('sheet', r.id);
  toast(`${timed.length} lines from the song — saved as the main lyrics`);
}

// ---- read-along click track ---------------------------------------------------------------------

let ctx: AudioContext | null = null;
let clickTimer: any = null;
export function stopClick() {
  clearInterval(clickTimer);
  clickTimer = null;
  lx.set({ click: null });
}
export function startClick(fromBeat: number) {
  stopClick();
  ctx ??= new AudioContext();
  const ac = ctx;
  void ac.resume();
  const s = sheet();
  const c = clockOf(s);
  const t0 = ac.currentTime + 0.08;
  const s0 = c.sec(fromBeat);
  let next = Math.ceil(fromBeat - 1e-6);
  const tick = () => {
    const now = ac.currentTime;
    const beat = c.beat(s0 + (now - t0));
    // schedule clicks ~150 ms ahead
    while (t0 + (c.sec(next) - s0) < now + 0.15) {
      const when = t0 + (c.sec(next) - s0);
      if (when >= now - 0.01) {
        const o = ac.createOscillator(), g = ac.createGain();
        const down = ((next % s.beatsPerBar) + s.beatsPerBar) % s.beatsPerBar === 0;
        o.frequency.value = down ? 1500 : 1000;
        g.gain.setValueAtTime(down ? 0.35 : 0.18, when);
        g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
        o.connect(g).connect(ac.destination);
        o.start(when); o.stop(when + 0.06);
      }
      next++;
    }
    lx.set({ click: { playing: true, beat }, center: beat, driver: 'play' });
  };
  tick();
  clickTimer = setInterval(tick, 30);
}

export { singText };
