// What APIMart's docs say about models whose schema in /v1/models names fields without the values they take (`size` is
// "a string", `resolution` is not there at all). Copied by hand from the page each entry links to, so it can go out of
// date: the editor says so beside the controls. A field the API does publish values for wins over the one here.
import type { ModelInfo, ParamSpec, RefSlot } from '../../src/core/gen';

/** when the pages were last read */
const READ = '2026-12-26';
const DOCS = 'https://docs.apimart.ai/en/api-reference/images/';

interface Manual {
  /** the page, under DOCS */
  page: string;
  /** every parameter the page documents and the editor offers; the schema's others are dropped (extra fields still reach them) */
  params: ParamSpec[];
  slots: RefSlot[];
  /** the very long shapes are made only at 1K */
  longOnly1K?: boolean;
}

const LONG = ['1:4', '4:1', '1:8', '8:1'];
const RATIOS = ['auto', '1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];
const ALL_RATIOS = [...RATIOS, ...LONG];

const size = (options: string[], more: Partial<ParamSpec> = {}): ParamSpec => ({
  key: 'size', label: 'size', type: 'size', options, main: true,
  hint: 'the aspect ratio; auto: the model decides, and an edit follows its reference picture', ...more,
});
const resolution = (options: string[], hint = 'the price depends on it'): ParamSpec => ({ key: 'resolution', label: 'resolution', type: 'enum', options, def: '1K', main: true, hint });
const count = (max: number, hint?: string): ParamSpec => ({ key: 'n', label: 'per request', type: 'int', min: 1, max, def: 1, main: true, hint });
const flag = (key: string, hint: string): ParamSpec => ({ key, label: key.replace(/_/g, ' '), type: 'bool', def: false, hint });
const choice = (key: string, options: string[], def: string | undefined, hint: string): ParamSpec => ({ key, label: key.replace(/_/g, ' '), type: 'enum', options, def, hint });
const fallback = flag('official_fallback', 'use the official channel if this one fails: billed at the official price');
const pictures = (max: number): RefSlot => ({ role: 'reference', media: 'image', field: 'image_urls', list: true, max });

const LONG_HINT = `the price depends on it; ${LONG.join(', ')} are made only at 1K`;
const nb3 = (search: string): ParamSpec[] => [
  choice('thinking_level', ['minimal', 'medium', 'high'], 'medium', 'how much the model reasons first'),
  choice('background', ['auto', 'opaque', 'transparent'], 'auto', 'transparent gives a PNG with alpha'),
  choice('output_format', ['png', 'jpeg'], undefined, 'png for a transparent background'),
  choice('media_resolution', ['low', 'medium', 'high', 'ultra_high'], 'high', 'how closely reference pictures are read'),
  flag('google_search', 'look things up on the web first'),
  flag(search, search === 'image_search' ? 'look for pictures (and on the web) first' : 'look for reference pictures too: needs google search on'),
  { key: 'system_instruction', label: 'system instruction', type: 'string', hint: 'fixed requirements, such as a palette or a style' },
];

const NB1: Manual = { page: 'gemini-2.5-flash/generation', params: [size(RATIOS), count(1)], slots: [pictures(14)] };
const PRO: Manual = { page: 'gemini-3-pro/generation', params: [size(RATIOS), resolution(['1K', '2K', '4K']), count(1)], slots: [pictures(14)] };
const SEARCH = [flag('google_search', 'look things up on the web first'), flag('google_image_search', 'look for reference pictures too: needs google search on')];
const NB2 = { page: 'gemini-3.1-flash/generation', slots: [pictures(14)] };
const LITE: Manual = { page: 'gemini-3.1-flash/generation-lite', params: [size(RATIOS), count(4)], slots: [pictures(14)] };
// (no fixed number of pictures: the page only limits their size)
const NB21 = { page: 'gemini-nano-banana-2.1/generation', slots: [pictures(16)] };
const withFallback = (m: Manual): Manual => ({ ...m, params: [...m.params, fallback] });

const MANUAL: Record<string, Manual> = {
  // Nano Banana
  'gemini-2.5-flash-image-preview': withFallback(NB1),
  'gemini-2.5-flash-image-preview-official': NB1,
  // Nano Banana Pro
  'gemini-3-pro-image-preview': withFallback(PRO),
  'gemini-3-pro-image-preview-official': PRO,
  // Nano Banana 2
  'gemini-3.1-flash-image-preview': { ...NB2, longOnly1K: true, params: [size(ALL_RATIOS), resolution(['0.5K', '1K', '2K', '4K'], LONG_HINT), count(1), ...SEARCH, fallback] },
  'gemini-3.1-flash-image-preview-official': { ...NB2, params: [size(ALL_RATIOS), resolution(['0.5K', '1K', '2K', '4K']), count(1), ...SEARCH] },
  // Nano Banana 2 Lite (1K only)
  'gemini-3.1-flash-lite-image': LITE,
  'gemini-3.1-flash-lite-image-ext': LITE,
  // Nano Banana 2.1
  'gemini-nano-banana-2.1': { ...NB21, params: [size(ALL_RATIOS, { def: 'auto' }), resolution(['1K', '2K', '4K']), count(4)] },
  'gemini-nano-banana-2.1-ext': { ...NB21, longOnly1K: true, params: [size(ALL_RATIOS, { def: 'auto' }), resolution(['1K', '2K', '4K'], LONG_HINT), count(1), fallback] },
  // Nano Banana 3 (the two versions name some fields differently)
  'gemini-nano-banana-3': {
    page: 'gemini-nano-banana-3/generation',
    params: [size(ALL_RATIOS, { def: 'auto' }), resolution(['1K', '2K', '4K', '8K']), count(4, 'only 1 at 8K, with google search or with a reference video'), ...nb3('google_image_search')],
    slots: [pictures(14), { role: 'mask', media: 'image', field: 'mask_url', max: 1 }, { role: 'video', media: 'video', field: 'video_urls', list: true, max: 10 }],
  },
  'nano-banana-3-ext': {
    page: 'gemini-nano-banana-3/generation#nano-banana-3-ext',
    params: [size(ALL_RATIOS, { key: 'aspect_ratio', label: 'aspect ratio', def: 'auto' }), resolution(['1K', '2K', '4K', '8K']), ...nb3('image_search')],
    slots: [pictures(14), { role: 'video', media: 'video', field: 'video_url', list: true, max: 10 }],
  },
};

/** the model with what its page documents, where the API leaves it out (`published`: the parameters read from its schema) */
export function withManual(m: ModelInfo, published: ParamSpec[]): ModelInfo {
  const man = Object.hasOwn(MANUAL, m.id) ? MANUAL[m.id] : undefined;
  if (!man) return m;
  const listed = published.filter((p) => p.options?.length);
  const own = (key: string) => listed.find((p) => p.key === key);
  const extra = m.params.filter((p) => p.key === '_extra');
  return {
    ...m,
    params: [...man.params.map((p) => own(p.key) ?? p), ...listed.filter((p) => !man.params.some((q) => q.key === p.key)), ...extra],
    slots: man.slots,
    docs: DOCS + man.page,
    manual: `The options for this model were entered by hand from APIMart’s docs (${READ}), because its API does not list them. They may be out of date: check the model reference.`,
  };
}

/** what the page rules out that no single parameter's choices can say */
export function manualErrors(id: string, params: Record<string, unknown>): string[] {
  const man = Object.hasOwn(MANUAL, id) ? MANUAL[id] : undefined;
  const res = String(params.resolution ?? '1K');
  return man?.longOnly1K && LONG.includes(String(params.size)) && res.toUpperCase() !== '1K' ? [`${params.size} is made only at 1K by ${id}, not at ${res}`] : [];
}
