// The Wave stage for an AI: read the open edit, open audio, change it, shape its volume curve, bake. Names,
// descriptions and schemas are in core/waveTools.ts (the MCP endpoint lists them too); what they do is here, in the page,
// so every change is a store edit of its own and Ctrl+Z takes back one tool call at a time.
import { allTracks } from '../../core/stems';
import {
  copyRange, cropTo, curveAt, describeEdit, editLength, fadeRange, FLOOR_DB, gainRange, insertAt, MAX_DB, overwriteAt, removeRange, renderEdit, replaceRange,
  reverseRange, silenceRange, tidyCurve, peakDb, type WaveClip,
} from '../../core/wave';
import type { WavePoint } from '../../core/types';
import { WAVE_TOOL_SPECS } from '../../core/waveTools';
import { list, seconds, str, type AgentResult, type AgentTool } from '../agentTools';
import { engine } from '../daw/engine';
import { store } from '../store';
import { pcmOf } from './source';
import { bake, change, discard, doc, edits, loudest, onSample, openBlock, openClip, openEdit, openSong, wv } from './state';

const num = (v: unknown, what: string) => { const n = Number(v); if (v === undefined || v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(n)) throw new Error(`${what}: “${String(v)}” is not a number`); return n; };
const t3 = (x: number) => x.toFixed(3);

function open() {
  const e = doc();
  if (!e) throw new Error('nothing is open in the Wave stage: wave_open first (wave_get_edit lists the edits; blocks: true the DAW blocks)');
  return e;
}

/** from / to (default: the selection), clamped to the edit, on whole samples */
function rangeOf(x: Record<string, unknown>, need = true): { a: number; b: number } | null {
  const e = open(), len = editLength(e);
  const s = wv.get().sel;
  const a = x.from !== undefined ? seconds(x.from, 'from') : s?.a;
  const b = x.to !== undefined ? seconds(x.to, 'to') : s?.b;
  if (a === undefined || b === undefined) { if (need) throw new Error('give from and to (or select a range first)'); return null; }
  const lo = onSample(Math.max(0, Math.min(len, Math.min(a, b)))), hi = onSample(Math.max(0, Math.min(len, Math.max(a, b))));
  if (hi - lo < 1e-6) { if (need) throw new Error(`the range ${t3(lo)}–${t3(hi)} s is empty (the edit is ${t3(len)} s long)`); return null; }
  return { a: lo, b: hi };
}

/** peak dBFS per stretch of [a, b), as heard */
function profile(a: number, b: number, steps: number): string {
  const e = open();
  const sr = engine.ctx.sampleRate;
  const part = copyRange(e, a, b);
  const ch = renderEdit(part, (s) => pcmOf(engine.buffers.get(s)), sr);
  const n = Math.max(1, Math.min(400, steps));
  const d = (b - a) / n;
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = peakDb(ch, sr, i * d, (i + 1) * d);
    out.push(`${t3(a + i * d)} ${Number.isFinite(p) ? p.toFixed(1) : '-∞'}`);
  }
  return `level profile ${t3(a)}–${t3(b)} s (start of stretch · peak dBFS, every ${d.toFixed(3)} s):\n${out.join(' | ')}`;
}

function getTool(x: Record<string, unknown>): AgentResult {
  const e = doc();
  const lines: string[] = [];
  if (e) {
    const u = wv.get();
    lines.push(describeEdit(e));
    lines.push(`cursor ${t3(u.cursor)} s · selection ${u.sel ? `${t3(u.sel.a)}–${t3(u.sel.b)} s` : 'none'} · sample rate ${engine.ctx.sampleRate} Hz`);
    const missing = e.pieces.some((p) => p.src && !engine.buffers.get(p.src));
    if (missing) lines.push('(its audio is still loading: the level profile will come with the next call)');
    else {
      const len = editLength(e);
      const a = x.from !== undefined ? Math.max(0, seconds(x.from, 'from')) : 0, b = x.to !== undefined ? Math.min(len, seconds(x.to, 'to')) : len;
      if (b > a) lines.push(profile(a, b, x.steps !== undefined ? Math.round(num(x.steps, 'steps')) : 40));
    }
  } else lines.push('Nothing is open in the Wave stage.');
  const others = edits().filter((w) => w.id !== e?.id);
  lines.push(others.length ? `Other edits waiting to be baked:\n${others.map((w) => `- [${w.id}] "${w.name}" · ${w.of} · ${t3(editLength(w))} s`).join('\n')}` : 'No other edits wait to be baked.');
  const p = store.state.project;
  lines.push(p.audio ? `The song: ${p.audio}${p.daw?.toVideo ? ' (the video plays the DAW mix instead: edit DAW blocks)' : ''}` : 'The project has no song file.');
  if (x.blocks) {
    const tracks = allTracks(p);
    lines.push(tracks.length ? `DAW tracks and blocks (timeline time):\n${tracks.map((t) => `- track "${t.name}": ${t.blocks.map((b) => `[${b.id}] ${t3(b.start)}–${t3(b.start + b.dur)}${b.src.startsWith('wave:') ? ' (edit)' : ''}`).join(', ') || 'no blocks'}`).join('\n')}` : 'The DAW has no tracks.');
  }
  return { content: lines.join('\n'), summary: e ? `read the edit “${e.name}”` : 'read the Wave stage' };
}

async function openTool(x: Record<string, unknown>): Promise<AgentResult> {
  const what = str(x.what);
  if (what === 'block') {
    const id = str(x.block).trim();
    if (!allTracks(store.state.project).some((t) => t.blocks.some((b) => b.id === id))) throw new Error(`no DAW block [${id}] (wave_get_edit with blocks: true lists them)`);
    openBlock(id);
  } else if (what === 'clip') {
    await openClip(str(x.clip).trim());
  } else if (what === 'song') {
    const r = x.from !== undefined && x.to !== undefined ? { a: seconds(x.from, 'from'), b: seconds(x.to, 'to') } : undefined;
    await openSong(r);
  } else if (what === 'edit') {
    const id = str(x.edit).trim();
    if (!edits().some((w) => w.id === id)) throw new Error(`no edit [${id}]`);
    openEdit(id);
  } else throw new Error('what: block, clip, song or edit');
  const e = doc();
  if (!e) throw new Error('could not open it');
  await Promise.all(e.pieces.map((p) => (p.src ? engine.load(p.src) : null)));
  return { content: `${describeEdit(e)}\n(open in the Wave stage)`, summary: `opened “${e.name}”` };
}

let clip: WaveClip | null = null;

function editTool(x: Record<string, unknown>): AgentResult {
  const e = open();
  const action = str(x.action);
  const len0 = editLength(e);
  const ow = (x.mode !== undefined ? str(x.mode) : wv.get().editMode) === 'overwrite';
  let note = '';
  const r = () => rangeOf(x)!;
  switch (action) {
    case 'select': { const s = r(); wv.set({ sel: s, cursor: s.a }); return { content: `selected ${t3(s.a)}–${t3(s.b)} s`, summary: 'selected a range' }; }
    case 'copy': { const s = r(); clip = copyRange(e, s.a, s.b); return { content: `copied ${t3(s.a)}–${t3(s.b)} s (${t3(s.b - s.a)} s)`, summary: 'copied' }; }
    case 'cut': { const s = r(); clip = copyRange(e, s.a, s.b); change('Cut', (d) => (ow ? silenceRange(d, s.a, s.b) : removeRange(d, s.a, s.b))); wv.set({ sel: null, cursor: s.a }); note = `cut ${t3(s.a)}–${t3(s.b)} s${ow ? ' (silence left)' : ''}`; break; }
    case 'delete': { const s = r(); change('Delete', (d) => (ow ? silenceRange(d, s.a, s.b) : removeRange(d, s.a, s.b))); wv.set({ sel: null, cursor: s.a }); note = `deleted ${t3(s.a)}–${t3(s.b)} s${ow ? ' (silence left)' : ''}`; break; }
    case 'paste': {
      if (!clip) throw new Error('nothing copied yet (wave_edit copy or cut first)');
      const c = clip, s = rangeOf(x, false);
      const at = s ? s.a : onSample(Math.max(0, Math.min(len0, x.at !== undefined ? seconds(x.at, 'at') : wv.get().cursor)));
      change('Paste', (d) => (ow ? overwriteAt(d, at, c) : s ? replaceRange(d, s.a, s.b, c) : insertAt(d, at, c)));
      wv.set({ sel: { a: at, b: at + c.len }, cursor: at });
      note = `pasted ${t3(c.len)} s at ${t3(at)} s${s ? ` over ${t3(s.a)}–${t3(s.b)}` : ''}`;
      break;
    }
    case 'duplicate': { const s = r(); const c = copyRange(e, s.a, s.b); change('Duplicate', (d) => (ow ? overwriteAt(d, s.b, c) : insertAt(d, s.b, c))); note = `duplicated ${t3(s.a)}–${t3(s.b)} s after itself${ow ? ' (over what follows)' : ''}`; break; }
    case 'silence': { const s = r(); change('Silence', (d) => silenceRange(d, s.a, s.b)); note = `silenced ${t3(s.a)}–${t3(s.b)} s`; break; }
    case 'crop': { const s = r(); change('Crop', (d) => cropTo(d, s.a, s.b)); wv.set({ sel: null, cursor: 0 }); note = `kept ${t3(s.a)}–${t3(s.b)} s`; break; }
    case 'reverse': { const s = r(); change('Reverse', (d) => reverseRange(d, s.a, s.b)); note = `reversed ${t3(s.a)}–${t3(s.b)} s`; break; }
    case 'gain': {
      const s = r(), db = num(x.db, 'db');
      change(`Gain ${db > 0 ? '+' : ''}${db} dB`, (d) => gainRange(d, s.a, s.b, db));
      note = `${db > 0 ? '+' : ''}${db} dB on ${t3(s.a)}–${t3(s.b)} s`;
      break;
    }
    case 'normalize': {
      const s = rangeOf(x, false) ?? { a: 0, b: len0 };
      const target = x.db !== undefined ? Math.min(0, num(x.db, 'db')) : -1;
      const pk = loudest(e, s);
      if (!Number.isFinite(pk)) throw new Error('that stretch is silent');
      const db = +(target - pk).toFixed(2);
      change(`Normalize to ${target} dB`, (d) => gainRange(d, s.a, s.b, db));
      note = `normalized ${t3(s.a)}–${t3(s.b)} s: peak ${pk.toFixed(1)} → ${target} dBFS (${db > 0 ? '+' : ''}${db} dB)`;
      break;
    }
    case 'fade_in': case 'fade_out': {
      const s = r(), soft = x.soft !== undefined ? Math.max(0, Math.min(1, num(x.soft, 'soft'))) : wv.get().soft;
      const dir = action === 'fade_in' ? 'in' : 'out';
      change(dir === 'in' ? 'Fade in' : 'Fade out', (d) => fadeRange(d, s.a, s.b, dir, soft));
      note = `fade ${dir} over ${t3(s.a)}–${t3(s.b)} s`;
      break;
    }
    default: throw new Error('action: cut, copy, paste, delete, duplicate, silence, crop, reverse, gain, normalize, fade_in, fade_out or select');
  }
  const len = editLength(doc()!);
  return { content: `${note}. The edit is now ${t3(len)} s${Math.abs(len - len0) > 1e-6 ? ` (was ${t3(len0)})` : ''}.`, summary: note };
}

function curveTool(x: Record<string, unknown>): AgentResult {
  const e = open(), len = editLength(e);
  const s = rangeOf(x, false);
  const a = s?.a ?? 0, b = s?.b ?? len;
  const pts: WavePoint[] = x.clear ? [] : list<Record<string, unknown>>(x.points).map((p, i) => ({
    t: onSample(Math.max(a, Math.min(b, seconds(p.t, `points[${i}].t`)))),
    db: Math.max(FLOOR_DB, Math.min(MAX_DB, num(p.db, `points[${i}].db`))),
    ...(p.bend !== undefined ? { bend: Math.max(-1, Math.min(1, num(p.bend, `points[${i}].bend`))) || undefined } : {}),
  }));
  if (!x.clear && !pts.length) throw new Error('give points (or clear: true)');
  change(x.clear ? 'Clear the curve' : 'Volume curve', (d) => {
    if (!s) return { pieces: d.pieces, curve: tidyCurve(pts) };
    // a stretch: the levels just outside it stay (edge points in order: left, edge, new points, edge, right)
    const edges = [{ t: a, db: curveAt(d.curve, a) }, { t: b, db: curveAt(d.curve, b) }];
    const left = d.curve.filter((p) => p.t < a - 1e-9), right = d.curve.filter((p) => p.t > b + 1e-9);
    return { pieces: d.pieces, curve: tidyCurve([...left, ...edges.slice(0, 1), ...pts, ...edges.slice(1), ...right]) };
  });
  const c = doc()!.curve;
  return { content: c.length ? `the curve: ${c.map((p) => `${t3(p.t)} s ${p.db <= FLOOR_DB ? '-∞' : p.db.toFixed(1)} dB`).join(', ')}` : 'the curve is flat (0 dB)', summary: x.clear ? 'cleared the curve' : `set ${pts.length} curve points` };
}

async function bakeTool(x: Record<string, unknown>): Promise<AgentResult> {
  const id = x.edit !== undefined ? str(x.edit).trim() : doc()?.id;
  const e = edits().find((w) => w.id === id);
  if (!e) throw new Error(id ? `no edit [${id}] in the project (an edit joins the project with its first change)` : 'no edit given and none open');
  if (x.discard) { discard(e.id); return { content: `discarded “${e.name}”`, summary: `discarded “${e.name}”` }; }
  await bake(e.id);
  const err = store.state.busy?.startsWith('⚠') ? store.state.busy : null;
  if (err) throw new Error(err.slice(2));
  return { content: e.of === 'song' ? `baked “${e.name}”: it is the project's song now (${store.state.project.audio})` : `baked “${e.name}”: its blocks play the new file`, summary: `baked “${e.name}”` };
}

const RUN: Record<string, (x: Record<string, unknown>) => AgentResult | Promise<AgentResult>> = {
  wave_get_edit: getTool,
  wave_open: openTool,
  wave_edit: editTool,
  wave_set_curve: curveTool,
  wave_bake: bakeTool,
};

/** every Wave tool: what outside agents get (over MCP) */
export const WAVE_TOOLS_ALL: (AgentTool & { readOnly?: boolean })[] = WAVE_TOOL_SPECS.map((s) => {
  const run = RUN[s.name];
  if (!run) throw new Error(`wave tool ${s.name} has no implementation`);
  return { ...s, run: run as AgentTool['run'] };
});

