// What changed between two texts, word by word, for showing a correction where it was made (editor/plan/NewsView.tsx). Pure.

export interface DiffSeg { t: 'same' | 'add' | 'del'; v: string }
export interface TextDiff {
  segs: DiffSeg[];
  /** how much of the words both have, 0–1 */
  alike: number;
}
const MOST = 3_000_000; // cells of the table: about 1,700 words against 1,700
/** under this much in common it reads better as the text before and the text after */
export const REWRITE = 0.45;

/** words with the space after them; a line break is a piece of its own */
const pieces = (s: string) => s.match(/\n|[^\s]+[^\S\n]*|[^\S\n]+/g) ?? [];
const bare = (w: string) => (w === '\n' ? w : w.trimEnd());

export function diffText(a: string, b: string): TextDiff {
  const x = pieces(a), y = pieces(b), kx = x.map(bare), ky = y.map(bare);
  const n = (k: string[]) => k.filter((w) => w && w !== '\n').length, words = n(kx) + n(ky);
  let p = 0, q = 0;
  while (p < x.length && p < y.length && kx[p] === ky[p]) p++;
  while (q < x.length - p && q < y.length - p && kx[x.length - 1 - q] === ky[y.length - 1 - q]) q++;
  const A = kx.slice(p, x.length - q), B = ky.slice(p, y.length - q);
  const mid: { t: DiffSeg['t']; v: string; k: string }[] = [];
  if (A.length * B.length > MOST) { A.forEach((k, i) => mid.push({ t: 'del', v: x[p + i], k })); B.forEach((k, j) => mid.push({ t: 'add', v: y[p + j], k })); } else {
    // the longest run of words in order that both have
    const W = B.length + 1, t = new Uint16Array((A.length + 1) * W);
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) t[i * W + j] = A[i] === B[j] ? t[(i + 1) * W + j + 1] + 1 : Math.max(t[(i + 1) * W + j], t[i * W + j + 1]);
    let i = 0, j = 0;
    while (i < A.length || j < B.length) {
      if (i < A.length && j < B.length && A[i] === B[j]) { mid.push({ t: 'same', v: y[p + j], k: B[j] }); i++; j++; }
      else if (i < A.length && (j >= B.length || t[(i + 1) * W + j] >= t[i * W + j + 1])) { mid.push({ t: 'del', v: x[p + i], k: A[i] }); i++; } else { mid.push({ t: 'add', v: y[p + j], k: B[j] }); j++; }
    }
  }
  const all = [...y.slice(0, p).map((v, i) => ({ t: 'same' as const, v, k: ky[i] })), ...mid, ...y.slice(y.length - q).map((v, i) => ({ t: 'same' as const, v, k: ky[y.length - q + i] }))];
  const common = all.filter((s) => s.t === 'same' && s.k && s.k !== '\n').length;
  // one short word left standing between two changes only makes them harder to read: it goes with them
  const runs: { t: DiffSeg['t']; list: typeof all }[] = [];
  for (const s of all) { const l = runs[runs.length - 1]; if (l && l.t === s.t) l.list.push(s); else runs.push({ t: s.t, list: [s] }); }
  const out: DiffSeg[] = [];
  let del = '', add = '';
  const flush = () => { if (del.trim() || (del && !add)) out.push({ t: 'del', v: del }); if (add) out.push({ t: 'add', v: add }); del = add = ''; };
  runs.forEach((r, i) => {
    const text = r.list.map((s) => s.v).join('');
    if (r.t === 'del') { del += text; return; }
    if (r.t === 'add') { add += text; return; }
    const island = i > 0 && i < runs.length - 1 && !text.includes('\n') && r.list.length <= 2 && text.trim().length <= 6;
    if (island) { del += text; add += text; return; }
    flush();
    out.push({ t: 'same', v: text });
  });
  flush();
  return { segs: out, alike: words ? (common * 2) / words : 1 };
}

/** long stretches that did not change, cut to the words beside the changes */
export function shortDiff(segs: DiffSeg[], keep = 9): DiffSeg[] {
  return segs.map((s, i) => {
    if (s.t !== 'same') return s;
    const w = s.v.match(/\s*[^\s]+\s*/g) ?? [], first = i === 0, last = i === segs.length - 1;
    if (w.length <= keep * (first || last ? 1 : 2) + 6) return s;
    const head = first ? '' : w.slice(0, keep).join('').trimEnd(), tail = last ? '' : w.slice(-keep).join('').trimStart();
    return { t: 'same', v: `${head}${head ? ' ' : ''}…${tail ? ' ' : ''}${tail}` };
  });
}
