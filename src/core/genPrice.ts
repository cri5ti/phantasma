// List prices of a gateway's models (APIMart's public price list, normalized by server/gateways/apimart.ts), and what
// a model costs at given settings — so every model in the picker can be compared at the same ones. These are the
// gateway's public prices; the quote under the form is the account's own.
import type { GenWhat, ModelInfo, ParamSpec } from './gen';

/** USD throughout; resolution keys upper case (`720P`, `4K`) */
export interface PriceInfo {
  unit: 'second' | 'item' | 'tokens';
  /** per second / per item, when nothing finer applies */
  base?: number;
  byRes?: Record<string, number>;
  /** per second by mode: `pro`, `sound`, `4k-sound`, or `720P-AUDIO` */
  byTier?: Record<string, number>;
  /** per second by resolution, with and without sound */
  matrix?: Record<string, { audio?: number; video?: number }>;
  /** whole generation by `720P-6S` */
  byResDur?: Record<string, number>;
  /** the only lengths the model makes */
  durations?: number[];
  /** per million tokens */
  rates?: { input?: number; output?: number };
}

export interface PriceWant { what: GenWhat; resolution?: string; duration?: number; n?: number; audio?: boolean; mode?: string; videoRef?: boolean }

export interface PriceAt {
  usd?: number;
  perM?: { input?: number; output?: number };
  /** the settings the figure is for */
  spec: string;
  /** the model can't do what was asked: this is the nearest it does */
  differs: boolean;
  /** to order models by */
  value: number;
}

/** what is compared when nothing is set: a 720p clip of 5 s, a 1K picture */
export const BASELINE = { video: { resolution: '720P', duration: 5 }, image: { resolution: '1K' } };

/** the settings to price every model at: what is set in the form, else the baseline */
export function priceWant(what: GenWhat, values: Record<string, unknown>, videoRef = false): PriceWant {
  const res = typeof values.resolution === 'string' && values.resolution.trim() ? values.resolution.trim().toUpperCase() : what === 'image' || what === 'video' ? BASELINE[what].resolution : undefined;
  const dur = Number(values.duration);
  const n = Number(values.n);
  return {
    what, resolution: res, duration: what === 'video' ? (dur > 0 ? dur : BASELINE.video.duration) : undefined,
    n: n > 0 ? n : 1, audio: values.generate_audio === true || values.audio === true, videoRef,
    mode: String(values.mode ?? values.quality ?? '').toLowerCase() || undefined,
  };
}

/** variants for other kinds of input (a video to edit or follow) are not resolutions of their own */
const VARIANT = /(-INPUT|-REFVIDEO)$|^(EDIT|V2V)-/;
const plain = (keys: string[]) => keys.filter((k) => !VARIANT.test(k));

/** a list that names only dearer sizes beside a cheaper base rate (wan: base and 1080p): the base is for the unnamed ones */
function partial(p: PriceInfo): boolean {
  const listed = plain(Object.keys(p.byRes ?? {})).map((k) => p.byRes![k]);
  return p.base !== undefined && !!listed.length && !p.matrix && listed.every((v) => v > p.base! * 1.01);
}

/** the resolutions a price list names for a model */
export function resolutionsOf(p: PriceInfo): string[] {
  const keys = [
    ...Object.keys(p.byRes ?? {}), ...Object.keys(p.matrix ?? {}),
    ...Object.keys(p.byResDur ?? {}).map((k) => k.replace(/-\d+S$/, '')),
    ...Object.keys(p.byTier ?? {}).filter((k) => /^\d+[PK]-AUDIO$/.test(k)).map((k) => k.replace(/-AUDIO$/, '')),
  ];
  return [...new Set(plain(keys))].sort((a, b) => size(a, 'video') - size(b, 'video'));
}

const NAMED: Record<string, number> = { DRAFT: 480, SD: 480, HD: 720, FHD: 1080 };
function size(res: string, what: GenWhat): number {
  const p = /^(\d+)P$/.exec(res);
  if (p) return Number(p[1]);
  const k = /^(\d+(?:\.\d+)?)K$/.exec(res);
  if (k) return what === 'image' ? Number(k[1]) * 1024 : Number(k[1]) >= 4 ? 2160 : Number(k[1]) * 720;
  return NAMED[res] ?? 99_999;
}
/** the asked resolution if the model has it, else its nearest */
const nearest = (keys: string[], want: string, what: GenWhat) => (keys.includes(want) ? want : [...keys].sort((a, b) => Math.abs(size(a, what) - size(want, what)) - Math.abs(size(b, what) - size(want, what)) || size(a, what) - size(b, what))[0]);
const length = (list: number[], want: number) => (list.includes(want) ? want : [...list].sort((a, b) => a - b).find((d) => d >= want) ?? Math.max(...list));
export const resLabel = (r: string) => (/^\d+P$/.test(r) ? r.toLowerCase() : r);

export function priceAt(p: PriceInfo, w: PriceWant): PriceAt | undefined {
  if (p.unit === 'tokens') {
    const { input, output } = p.rates ?? {};
    if (input === undefined && output === undefined) return undefined;
    // among clips and pictures a token price can't be compared: it is labelled, and sorts after them
    const other = w.what !== 'text';
    return { perM: { input, output }, spec: 'per 1M tokens', differs: other, value: (other ? 1e9 : 0) + (output ?? input!) };
  }
  const want = w.resolution ?? (w.what === 'image' ? '1K' : '720P');
  const made = (usd: number | undefined, res: string | undefined, dur: number | undefined, differs: boolean): PriceAt | undefined => {
    if (usd === undefined || !Number.isFinite(usd)) return undefined;
    const spec = [res ? resLabel(res) : '', dur !== undefined ? `${dur} s` : '', (w.n ?? 1) > 1 && p.unit === 'item' ? `×${w.n}` : ''].filter(Boolean).join(' · ');
    return { usd, spec: spec || 'per generation', differs, value: usd };
  };
  const wantDur = w.duration ?? BASELINE.video.duration;
  if (p.byResDur) {
    const cells = Object.keys(p.byResDur).map((k) => /^(.+)-(\d+)S$/.exec(k)).filter((m): m is RegExpExecArray => !!m);
    if (!cells.length) return undefined;
    const res = nearest([...new Set(cells.map((m) => m[1]))], want, w.what);
    const dur = length(cells.filter((m) => m[1] === res).map((m) => Number(m[2])), wantDur);
    return made(p.byResDur[`${res}-${dur}S`], res, dur, res !== want || dur !== wantDur);
  }
  if (p.unit === 'item') {
    const keys = plain(Object.keys(p.byRes ?? {}));
    // a list that only names the dearer sizes: the base price is for the others
    if (p.byRes?.[want] !== undefined) return made(p.byRes[want] * (w.n ?? 1), want, undefined, false);
    if (p.base !== undefined) return made(p.base * (w.n ?? 1), keys.length ? want : undefined, undefined, false);
    if (!keys.length) return undefined;
    const res = nearest(keys, want, w.what);
    return made(p.byRes![res] * (w.n ?? 1), res, undefined, true);
  }
  const dur = p.durations?.length ? length(p.durations, wantDur) : wantDur;
  const keys = resolutionsOf(p);
  const tiers = p.byTier ?? {};
  if (keys.length) {
    if (partial(p) && p.byRes?.[want] === undefined && keys.every((k) => size(k, w.what) > size(want, w.what))) return made(p.base! * dur, 'std', dur, true);
    const res = nearest(keys, want, w.what);
    let rate = p.matrix?.[res]?.[w.audio ? 'audio' : 'video'] ?? p.byRes?.[res] ?? p.base;
    if (w.videoRef) rate = p.byRes?.[`${res}-INPUT`] ?? p.byRes?.[`${res}-REFVIDEO`] ?? rate;
    if (w.audio || p.byRes?.[res] === undefined) rate = tiers[`${res}-AUDIO`] ?? rate;
    return made(rate === undefined ? undefined : rate * dur, res, dur, res !== want || dur !== wantDur);
  }
  // priced by mode rather than size (Kling): standard, pro (1080p), 4k; with sound or a reference video
  if (Object.keys(tiers).length) {
    let tier = want === '4K' ? '4k' : want === '1080P' || w.mode === 'pro' ? 'pro' : '';
    if (tier === '4k' && tiers['4k'] === undefined) tier = 'pro';
    const extra = w.videoRef ? 'video' : w.audio ? 'sound' : '';
    const rate = tiers[[tier, extra].filter(Boolean).join('-')] ?? (tier ? tiers[tier] : undefined) ?? p.base;
    const res = tier === '4k' ? '4K' : tier === 'pro' ? 'pro' : 'std';
    return made(rate === undefined ? undefined : rate * dur, res, dur, dur !== wantDur || (want === '4K' && tier !== '4k'));
  }
  return made(p.base === undefined ? undefined : p.base * dur, undefined, dur, dur !== wantDur);
}

/** APIMart counts in credits: ten to the dollar */
export const CREDITS_PER_USD = 10;
const num = (v: number) => (v === 0 ? '0' : v < 0.1 ? v.toFixed(3) : v < 10 ? v.toFixed(2).replace(/\.?0+$/, '') : v.toFixed(1).replace(/\.0$/, ''));
export const fmtCredits = (a: PriceAt) => (a.perM ? `${num((a.perM.input ?? 0) * CREDITS_PER_USD)} / ${num((a.perM.output ?? 0) * CREDITS_PER_USD)} cr` : `${num(a.usd! * CREDITS_PER_USD)} cr`);
export const priceTitle = (a: PriceAt) => (a.perM ? `${fmtCredits(a)} in / out per 1M tokens ($${a.perM.input} / $${a.perM.output})` : `${fmtCredits(a)} ($${+a.usd!.toFixed(4)}) for ${a.spec}${a.differs ? ' — the nearest this model does' : ''}`);

/**
 * Many gateways publish a model's fields without the values they take (`resolution` is “a string”): fill the choices in
 * from its price list — the resolutions it is priced at, the lengths it makes — and offer the usual shapes. All can
 * still be typed over.
 */
export function withKnownChoices(m: ModelInfo, price: PriceInfo | null | undefined): ModelInfo {
  // a partial list says too little to offer as the choices
  const res = price && !partial(price) ? resolutionsOf(price).map((r) => (m.what === 'video' ? r.toLowerCase() : r)) : [];
  const params = m.params.map((p): ParamSpec => {
    if (p.options?.length) return p;
    if (p.key === 'resolution' && p.type === 'string' && res.length) return { ...p, type: 'enum', options: res, custom: true, main: true };
    if (p.key === 'aspect_ratio' && p.type === 'string') return { ...p, type: 'size', options: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], custom: true };
    if (p.key === 'duration' && p.type === 'int' && price?.durations?.length) return { ...p, type: 'enum', options: price.durations };
    return p;
  });
  return { ...m, params };
}
