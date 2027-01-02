// The three colour effects of before (Color, Tones, Channels) opened as Color correction: the picture must not change.
// `oldSpec` below is the grade as it was, kept to compare with.
import assert from 'node:assert/strict';
import { it as test } from '../each';
import { GRADE_PARAMS, gradeSpec as newSpec } from '../../src/comp/common';
import { convertEffects, convertGrades } from '../../src/core/gradeConvert';
import { gradePixels } from '../../src/core/matchShot';
import { evalParam, evalParams, parseColor, type Values } from '../../src/core/params';
import type { Effect, ParamMap, Project } from '../../src/core/types';

const pixels = new Float32Array(17 ** 3 * 3);
{ let i = 0; for (let r = 0; r < 17; r++) for (let g = 0; g < 17; g++) for (let b = 0; b < 17; b++) { pixels[i++] = r / 16; pixels[i++] = g / 16; pixels[i++] = b / 16; } }
const at = (t: number) => ({ t, audio: null, tempo: { bpm: 120, offset: 0 }, layerStart: 0, layerEnd: 10 }) as never;
const COLS: Record<string, string> = { gShadowCol: '#808080', gMidCol: '#808080', gHighCol: '#808080' };
const before = (list: Effect[], t: number) => gradePixels(pixels, list.filter((e) => e.enabled).flatMap((e) => {
  const v = { ...COLS, ...Object.fromEntries(Object.entries(e.params).map(([k, x]) => [k, evalParam(x, undefined, at(t))])) };
  const s = e.type === 'color' && Object.keys(e.params).some((k) => /Shad|High|Off$/.test(k) && !/gShadow|gHighl/.test(k)) ? newSpec(v) : oldSpec(v);
  return s ? [s] : [];
}));
const after = (list: Effect[], t: number) => gradePixels(pixels, list.filter((e) => e.enabled).flatMap((e) => { const s = newSpec(evalParams(e.params, GRADE_PARAMS, at(t))); return s ? [s] : []; }));
const off = (a: Float32Array, b: Float32Array) => { let worst = 0, sum = 0; a.forEach((v, i) => { const d = Math.abs(v - b[i]); worst = Math.max(worst, d); sum += d; }); return { worst, mean: sum / a.length }; };
const fx = (type: string, params: ParamMap, enabled = true): Effect => ({ id: `${type}-${Object.keys(params).length}`, type, enabled, params });

/** the same picture, in `count` effects */
function same(name: string, list: Effect[], count: number, limit = 0.006, times = [0]) {
  test(name, () => {
    const now = convertEffects(list);
    assert.equal(now.length, count, `effects: ${JSON.stringify(now)}`);
    assert.ok(now.every((e) => e.type === 'color'));
    for (const t of times) { const d = off(before(list, t), after(now, t)); assert.ok(d.worst < limit, `at ${t}: worst ${d.worst}, mean ${d.mean}`); }
  });
}

const channels = { gRGain: 1.18, gGGain: 0.94, gBGain: 1.05, gRLift: -0.05, gGLift: 0.03, gBLift: 0.01, gRGamma: 1.2, gGGamma: 0.9, gBGamma: 1.05 };
const split = { gShadowCol: '#1d6f86', gShadowAmt: 0.55, gHighCol: '#ff9b45', gHighAmt: 0.45, gMidCol: '#c98a5c', gMidAmt: 0.1 };
same('channels: gain, lift and gamma', [fx('channels', channels)], 1);
same('tones: sliders, split toning and balance', [fx('tones', { ...split, gBlacks: 0.04, gShadows: 0.2, gMids: -0.1, gHighlights: -0.3, gWhites: -0.05, gBalance: 0.6 })], 1);
same('tones with the colours left at their defaults', [fx('tones', { gShadowAmt: 0.5, gMidAmt: 0.3, gHighAmt: 0.8 })], 1);
same('a look: color then tones become one', [fx('color', { gContrast: 0.25, gSat: 1.05, gVibrance: 0.2 }), fx('tones', split)], 1);
same('a matched shot with a look on top', [fx('channels', channels), fx('color', { gContrast: 0.2, gSat: 0.8 }), fx('tones', split)], 1, 0.02);
same('exposure before the channels stays apart', [fx('color', { gExposure: 0.5 }), fx('channels', channels)], 2);
same('tones before color stay apart', [fx('tones', split), fx('color', { gContrast: 0.3, gSat: 1.3 })], 2);
same('saturation before the channels stays apart', [fx('color', { gSat: 0.5 }), fx('channels', channels)], 2);
same('a switched-off one stays apart', [fx('color', { gContrast: 0.25 }), fx('tones', split, false)], 2);
same('keys and modulation on the amount', [fx('tones', { ...split, gShadowAmt: { $k: [{ t: 0, v: 0, e: 'easeInOut' }, { t: 2, v: 1 }], $mod: [{ src: 'layerProgress', amount: 0.3 }] } as never })], 1, 0.006, [0, 0.5, 1, 1.7, 3, 9]);
same('a hand-shaped curve on the balance', [fx('tones', { ...split, gBalance: { $k: [{ t: 0, v: -1, e: 'bezier' as never, ho: [0.5, 1] }, { t: 2, v: 1, hi: [-0.5, 0.2] }] } })], 1, 0.006, [0, 0.4, 1, 1.5, 2]);
same('an animated colour holds at its keys', [fx('tones', { gShadowAmt: 0.6, gShadowCol: { $k: [{ t: 0, v: '#1d6f86' }, { t: 2, v: '#ff9b45' }] } })], 1, 0.006, [0, 2, 5]);

test('a list without old ones is returned as it is', () => {
  const list = [fx('color', { gSat: 0 }), fx('color', { gContrast: 0.2 }), fx('key', {})];
  assert.equal(convertEffects(list), list);
  const p = { layers: [{ id: 'a', effects: list }, { id: 'b' }], comps: [{ id: 'c', layers: [] }] } as unknown as Project;
  assert.equal(convertGrades(p), p);
});
test('every composition and template is converted, and odd data does no harm', () => {
  const old = () => [fx('channels', { gRLift: 0.1 })];
  const p = { layers: [{ id: 'a', effects: old() }, { id: 'b', effects: [null, { type: 'tones' }, 5] }], comps: [{ id: 'c', layers: [{ id: 'd', effects: old() }] }], templates: [{ id: 't', effects: old() }] } as unknown as Project;
  const q = convertGrades(p);
  assert.ok(!/"channels"|tones|gRLift/.test(JSON.stringify(q)), JSON.stringify(q));
  for (const e of [q.layers[0], q.comps![0].layers[0], q.templates![0]]) assert.deepEqual(e.effects![0].params, { gROff: 0.1 });
});
test('a neutral grade does nothing, and each part switches on alone', () => {
  assert.equal(newSpec(evalParams({}, GRADE_PARAMS, at(0))), null);
  for (const d of GRADE_PARAMS.filter((x) => x.type === 'number')) {
    const s = newSpec({ [d.key]: (d.default as number) + 0.1 });
    if (/^g(Pivot|LowRange|HighRange|Mix)$/.test(d.key)) assert.equal(s, null, d.key); else assert.ok(s, d.key);
  }
});
test('the amount takes every setting part of the way from neutral', () => {
  const full: Values = { gRGain: 1.4, gROff: -0.1, gGGamma: 0.8, gSat: 0.5, gHue: -10, gContrast: 0.3, gPivot: 0.6, gRShad: 0.1, gLowRange: 0.2, gExposure: 1 };
  assert.equal(newSpec({ ...full, gMix: 0 }), null);
  assert.deepEqual(newSpec({ ...full, gMix: 1 }), newSpec(full));
  assert.deepEqual(newSpec({ ...full, gMix: 0.5 }), newSpec({ gRGain: 1.2, gROff: -0.05, gGGamma: 0.9, gSat: 0.75, gHue: -5, gContrast: 0.15, gPivot: 0.6, gRShad: 0.05, gLowRange: 0.2, gExposure: 0.5 }));
});
test('lift keeps white, gain keeps black, offset moves both', () => {
  const ends = (v: Values) => { const t = newSpec(v)!.tables![0].split(' ').map(Number); return [t[0], t[63]]; };
  assert.deepEqual(ends({ gRLift: 0.1 }), [0.1, 1]);
  assert.deepEqual(ends({ gRGain: 0.8 }), [0, 0.8]);
  assert.deepEqual(ends({ gROff: -0.1, gRGain: 1.1 }).map((v) => +v.toFixed(3)), [0, 1]);
});
test('a log wheel moves its own range only', () => {
  const at3 = (v: Values) => { const t = newSpec(v)!.post![0].split(' ').map(Number); return [0, 32, 63].map((i) => +(t[i] - i / 63).toFixed(2) + 0); };
  assert.deepEqual(at3({ gRShad: 0.1 }), [0.1, 0, 0]);
  assert.deepEqual(at3({ gRHigh: -0.1 }), [0, 0, -0.1]);
  const [lo, mid, hi] = at3({ gRMid: 0.1 }); assert.ok(lo === 0 && hi === 0 && mid > 0.07, `${lo} ${mid} ${hi}`);
});

// ---- the grade as it was before the three became one -----------------------------------------------------------

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** a colour's push per channel: its deviation from its own grey (so a tint moves hue, not brightness) */
function colorPush(c: unknown): [number, number, number] {
  const [r, g, b] = parseColor(String(c ?? '#808080'));
  const v = [r / 255, g / 255, b / 255];
  const m = (v[0] + v[1] + v[2]) / 3;
  return [v[0] - m, v[1] - m, v[2] - m];
}

interface GradeSpec {
  /** feComponentTransfer tableValues per channel (or null: identity) */
  tables: [string, string, string] | null;
  /** feColorMatrix values for hue + saturation (or null) */
  matrix: string | null;
  /** vibrance amount (−1..1), 0 = none */
  vibrance: number;
}

const N_STEPS = 64;

/** the grade as SVG filter parts, or null when the grade is neutral */
function oldSpec(g: Values): GradeSpec | null {
  const n = (k: string, d: number) => (typeof g[k] === 'number' && Number.isFinite(g[k]) ? g[k] as number : d);
  const exp = Math.pow(2, n('gExposure', 0));
  const temp = n('gTemp', 0) / 100, gm = n('gTintGM', 0) / 100;
  const wb = [1 + 0.22 * temp + 0.06 * gm, 1 + 0.02 * temp - 0.16 * gm, 1 - 0.22 * temp + 0.06 * gm];
  const gain = [n('gRGain', 1), n('gGGain', 1), n('gBGain', 1)];
  const lift = [n('gRLift', 0), n('gGLift', 0), n('gBLift', 0)];
  const gam = [n('gRGamma', 1), n('gGGamma', 1), n('gBGamma', 1)];
  const sh = n('gShadows', 0), mid = n('gMids', 0), hi = n('gHighlights', 0);
  const pS = colorPush(g.gShadowCol), pM = colorPush(g.gMidCol), pH = colorPush(g.gHighCol);
  const aS = n('gShadowAmt', 0), aM = n('gMidAmt', 0), aH = n('gHighAmt', 0);
  const bal = n('gBalance', 0) * 0.25;
  const blacks = n('gBlacks', 0), whites = n('gWhites', 0);
  const con = n('gContrast', 0), piv = Math.min(0.95, Math.max(0.05, n('gPivot', 0.45)));
  const k = con >= 0 ? 1 + 2 * con : 1 / (1 - 2 * con); // slope at the pivot

  const curveOn = exp !== 1 || temp || gm || gain.some((v) => v !== 1) || lift.some((v) => v) || gam.some((v) => v !== 1)
    || sh || mid || hi || aS || aM || aH || blacks || whites || con;
  let tables: GradeSpec['tables'] = null;
  if (curveOn) {
    tables = [0, 1, 2].map((ch) => {
      const out: string[] = [];
      for (let i = 0; i < N_STEPS; i++) {
        let x = i / (N_STEPS - 1);
        x *= exp * wb[ch];                                     // exposure + white balance
        x = lift[ch] + x * gain[ch];                           // channel lift / gain
        x = Math.pow(clamp01(x), 1 / Math.max(0.05, gam[ch])); // channel gamma
        // tonal ranges (weights on the channel value; the split moves with the balance)
        const y = clamp01(x - bal);
        const ws = 1 - smooth(0, 0.55, y), wh = smooth(0.45, 1, y), wm = Math.max(0, 1 - ws - wh);
        x += 0.35 * (sh * ws + mid * wm + hi * wh);
        x += 0.6 * (aS * pS[ch] * ws + aM * pM[ch] * wm + aH * pH[ch] * wh);
        x = blacks + clamp01(x) * (1 + whites - blacks);       // black / white points
        x = clamp01(x);
        if (con) x = x < piv ? piv * Math.pow(x / piv, k) : 1 - (1 - piv) * Math.pow((1 - x) / (1 - piv), k); // S-curve
        out.push(clamp01(x).toFixed(4));
      }
      return out.join(' ');
    }) as [string, string, string];
  }

  // hue rotation × saturation (luminance-preserving, Rec.709 weights — the SVG definitions)
  const sat = n('gSat', 1), hue = (n('gHue', 0) * Math.PI) / 180;
  let matrix: string | null = null;
  if (sat !== 1 || hue) {
    const L = [0.2126, 0.7152, 0.0722];
    const S = [0, 1, 2].map((r) => [0, 1, 2].map((c) => (r === c ? sat + (1 - sat) * L[c] : (1 - sat) * L[c])));
    const cs = Math.cos(hue), sn = Math.sin(hue);
    const Hm = [
      [0.213 + cs * 0.787 - sn * 0.213, 0.715 - cs * 0.715 - sn * 0.715, 0.072 - cs * 0.072 + sn * 0.928],
      [0.213 - cs * 0.213 + sn * 0.143, 0.715 + cs * 0.285 + sn * 0.14, 0.072 - cs * 0.072 - sn * 0.283],
      [0.213 - cs * 0.213 - sn * 0.787, 0.715 - cs * 0.715 + sn * 0.715, 0.072 + cs * 0.928 + sn * 0.072],
    ];
    const M = [0, 1, 2].map((r) => [0, 1, 2].map((c) => S[r][0] * Hm[0][c] + S[r][1] * Hm[1][c] + S[r][2] * Hm[2][c]));
    matrix = [...M.map((row) => [...row, 0, 0].map((v) => +v.toFixed(5)).join(' ')), '0 0 0 1 0'].join('  ');
  }
  const vibrance = Math.max(-1, Math.min(1, n('gVibrance', 0)));
  if (!tables && !matrix && !vibrance) return null;
  return { tables, matrix, vibrance };
}
