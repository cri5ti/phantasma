// Lyrics that are on screen too briefly to read. A Lyrics clip shows a line from `lead` before its first word until
// `hold` after its last (the next line takes over `lead` before it starts, and the clip's own ends cut it short), the
// same rule the generator uses to draw it. Fast lines, a short hold, or a lyrics clip that begins or ends in the middle
// of a line leave it up for less time than its text needs: a reading speed in characters a second (17 by default, `opts.cps`),
// plus a moment to notice it.
// In "one word at a time" mode the unit is the word.
import { evalParam, type ParamDef } from '../params';
import type { Layer, LyricLine } from '../types';
import { clock, num, type Analyzer, type AnalyzerCtx, type Issue } from './types';

const NOTICE = 0.4;
/** a unit is flagged when it is up for less than this share of the time its text needs */
const SHARE = 0.75;
/** listed findings; the rest are counted */
const CAP = 30;
const LEAD: ParamDef = { key: 'lead', type: 'number', default: 0.15 };
const HOLD: ParamDef = { key: 'hold', type: 'number', default: 0.5 };

interface Unit { text: string; need: number; layer: Layer; wins: { a: number; b: number; by: 'clip' | 'next' | 'hold' }[]; at: number }

export const lyricsBrief: Analyzer = {
  id: 'lyrics-brief',
  name: 'Lyrics on screen too briefly',
  hint: 'lyric lines (or words, in one-word mode) that a Lyrics clip shows for less time than it takes to read them: fast lines, a short Hold after, or a clip that starts or ends in the middle of a line',
  run(ctx: AnalyzerCtx) {
    const { project: p, audio, tempo } = ctx;
    const CPS = Math.max(1, ctx.opts.cps);
    const lines = (p.lyrics?.lines ?? []).filter((l): l is LyricLine => Array.isArray(l?.words) && l.words.length > 0);
    if (!lines.length) return [];
    const hidden = new Set(p.tracks.filter((t) => t.hidden).map((t) => t.id));
    const units = new Map<string, Unit>();
    for (const l of p.layers) {
      if (l.kind !== 'gen' || l.gen !== 'lyrics' || !l.enabled || hidden.has(l.track ?? '')) continue;
      const sec = String(l.params.section ?? '').toLowerCase();
      const mine = lines.filter((x) => !sec || (x.section ?? '').toLowerCase() === sec);
      const word = l.params.mode === 'word';
      mine.forEach((line, i) => {
        const first = line.words[0].t, last = line.words[line.words.length - 1].e;
        const ec = { t: first, audio, tempo, layerStart: l.start, layerEnd: l.end };
        const lead = Math.max(0, num(evalParam(l.params.lead, LEAD, ec), 0.15)), hold = Math.max(0, num(evalParam(l.params.hold, HOLD, ec), 0.5));
        const next = mine[i + 1]?.words[0].t;
        const a0 = first - lead;
        const nextAt = next === undefined ? Infinity : next - lead;
        const b0 = Math.min(last + hold, nextAt);
        const parts = word ? line.words.map((w, k) => ({ key: `${line.id}#${k}`, text: w.w, a: k ? w.t : a0, b: k + 1 < line.words.length ? line.words[k + 1].t : b0, need: 0.2 + 0.03 * w.w.length }))
          : [{ key: line.id, text: line.words.map((w) => w.w).join(' '), a: a0, b: b0, need: NOTICE + line.words.map((w) => w.w).join(' ').length / CPS }];
        for (const x of parts) {
          // what is left of it inside this clip
          const a = Math.max(x.a, l.start), b = Math.min(x.b, l.end);
          if (!(b > a)) continue;
          const by: Unit['wins'][number]['by'] = x.a < l.start || x.b > l.end ? 'clip' : x.b === nextAt ? 'next' : 'hold';
          const u = units.get(x.key) ?? { text: x.text, need: x.need, layer: l, wins: [], at: a };
          u.wins.push({ a, b, by });
          u.at = Math.min(u.at, a);
          units.set(x.key, u);
        }
      });
    }
    const found: (Issue & { short: number })[] = [];
    for (const [key, u] of units) {
      // the time it is up for: its windows, over the clips that show it, without counting overlaps twice
      const w = u.wins.slice().sort((x, y) => x.a - y.a);
      let shown = 0, end = -Infinity;
      for (const x of w) { shown += Math.max(0, x.b - Math.max(x.a, end)); end = Math.max(end, x.b); }
      if (shown >= u.need * SHARE) continue;
      const by = w.reduce((m, x) => (x.b - x.a < m.b - m.a ? x : m)).by;
      const why = by === 'clip' ? 'the Lyrics clip starts or ends in the middle of it' : by === 'next' ? 'the next line takes over right after (it shows early by "Show early")' : 'it is sung quickly (and "Hold after" is short)';
      const text = u.text.length > 40 ? `${u.text.slice(0, 38)}…` : u.text;
      found.push({
        analyzer: 'lyrics-brief', severity: 'warn', comp: null, layer: u.layer.id, key: `lyrics-brief|${key}`,
        title: `“${text}” is up for ${shown.toFixed(2)} s`, short: u.need - shown,
        detail: `${clock(u.at)}: its ${u.text.length} characters need about ${u.need.toFixed(1)} s to read; ${why}`,
        t0: u.at, t1: u.at + shown,
      });
    }
    found.sort((a, b) => a.t0 - b.t0);
    const out: Issue[] = found.slice(0, CAP).map(({ short: _s, ...i }) => i);
    if (found.length > CAP) {
      // the worst of the rest, so the count is something you can act on
      const rest = found.slice(CAP);
      out.push({ ...rest[0], key: `lyrics-brief|more|${rest.length}`, title: `…and ${rest.length} more lines that are up too briefly`, detail: `from ${clock(rest[0].t0)}` });
    }
    return out;
  },
};
