// ElevenLabs: spoken lines and dialogue (Plan → Generate → Audio), through POST /v1/text-to-dialogue. The prompt is one
// turn a line, `NAME: [tag] words` (core/gen.ts `dialogueTurns`); each speaker's voice id comes from the card titled
// with their name. Needs ELEVENLABS_API_KEY.
import { dialogueTurns, type GenSpec, type GenWhat, type ModelInfo, type ParamSpec, type Turn } from '../../src/core/gen';
import { env } from '../env';
import { typedParams, type Built, type Gateway, type ModelList } from './types';

const BASE = 'https://api.elevenlabs.io';
/** the API takes ten voices in one dialogue, and is reliable up to this many characters */
const MAX_VOICES = 10, SOFT_CHARS = 2000;

const COMMON: ParamSpec[] = [
  { key: 'seed', label: 'seed', type: 'int', min: 0, max: 4294967295, hint: 'the same seed and words give about the same take' },
  { key: 'language_code', label: 'language', type: 'string', hint: 'ISO 639-1, e.g. en' },
  { key: 'output_format', label: 'format', type: 'enum', options: ['mp3_44100_128', 'mp3_44100_192'], def: 'mp3_44100_128', hint: '192 kbps needs the Creator plan' },
  { key: 'voice_id', label: 'voice for unnamed lines', type: 'string', hint: 'a voice id, for words with no NAME: before them' },
];
const model = (id: string, label: string, maxChars: number, stability: ParamSpec): ModelInfo & { maxChars: number } => ({
  id, label, what: 'audio', owner: 'ElevenLabs', endpoint: '/v1/text-to-dialogue', slots: [], params: [stability, ...COMMON], maxChars,
  note: undefined, docs: 'https://elevenlabs.io/docs/api-reference/text-to-dialogue/convert',
});
const MODELS = [
  model('eleven_v3', 'Eleven v3', 5000, { key: 'stability', label: 'stability', type: 'enum', options: [0, 0.5, 1], def: 0.5, main: true, hint: '0 creative · 0.5 natural · 1 robust' }),
  model('eleven_v4', 'Eleven v4', 100_000, { key: 'stability', label: 'stability', type: 'number', min: 0, max: 1, step: 0.05, def: 0.5, main: true, hint: 'lower: wider acting · higher: steadier' }),
];

/** what is wrong with the turns of a request, and what to watch out for */
export function checkTurns(turns: Turn[], fallback: string | undefined, maxChars: number) {
  const errors: string[] = [], warnings: string[] = [];
  if (!turns.length) errors.push('nothing to say: write lines as NAME: words');
  const missing = [...new Set(turns.filter((t) => t.speaker && !t.voice).map((t) => t.speaker!))];
  for (const n of missing) errors.push(`no voice for ${n}: add a “voice_id: …” line to a card titled @${n}`);
  if (turns.some((t) => !t.speaker) && !fallback) errors.push('some words have no speaker: start the line with NAME:, or set “voice for unnamed lines”');
  const voices = new Set(turns.map((t) => t.voice ?? fallback).filter(Boolean));
  if (voices.size > MAX_VOICES) errors.push(`${voices.size} voices: one request takes ${MAX_VOICES}`);
  const chars = turns.reduce((n, t) => n + t.text.length, 0);
  if (chars > maxChars) errors.push(`${chars} characters: this model takes ${maxChars}`);
  else if (chars > SOFT_CHARS) warnings.push(`${chars} characters: above ${SOFT_CHARS} a dialogue can come out cut short`);
  return { errors, warnings, chars };
}

export const spoken = (turns: Turn[]) => turns.map((t) => (t.speaker ? `${t.speaker}: ${t.text}` : t.text)).join('\n');

export function elevenlabsGateway(project: string, fetcher: typeof fetch = (...a) => fetch(...a)): Gateway {
  const key = () => env('ELEVENLABS_API_KEY', project);
  const api = async (url: string, init: RequestInit = {}) => {
    const r = await fetcher(`${BASE}${url}`, { ...init, headers: { 'xi-api-key': key() ?? '', ...init.headers } });
    if (r.ok) return r;
    const j: any = await r.json().catch(() => null);
    const d = j?.detail;
    const why = typeof d === 'string' ? d : d?.message ?? (Array.isArray(d) ? d.map((x: any) => x.msg).join('; ') : '');
    throw new Error(`ElevenLabs ${r.status}: ${why || r.statusText}`);
  };

  const models = async (what: GenWhat): Promise<ModelList> => ({ models: what === 'audio' ? MODELS : [], fetchedAt: Date.now() });

  function build(spec: GenSpec, m: ModelInfo): Built {
    const p = typedParams(m, spec.params) as Record<string, any>;
    const turns = dialogueTurns(spec.prompt, spec.voices ?? {});
    const { errors, warnings } = checkTurns(turns, p.voice_id, MODELS.find((x) => x.id === m.id)?.maxChars ?? 5000);
    const body = {
      model_id: m.id,
      inputs: turns.map((t) => ({ voice_id: t.voice ?? p.voice_id, text: t.text })),
      ...(p.stability !== undefined ? { settings: { stability: Number(p.stability) } } : {}),
      ...(p.seed !== undefined ? { seed: p.seed } : {}),
      ...(p.language_code ? { language_code: p.language_code } : {}),
    };
    if (spec.refs.some((r) => r.role !== 'off')) warnings.push('pictures and clips are not sent: ElevenLabs takes words and voices only');
    return { endpoint: `/v1/text-to-dialogue?output_format=${p.output_format ?? 'mp3_44100_128'}`, body, message: spoken(turns), refs: [], warnings, errors };
  }

  return {
    info: () => ({ id: 'elevenlabs', label: 'ElevenLabs', available: !!key(), why: key() ? undefined : 'set ELEVENLABS_API_KEY in phantasma/.env or the project’s .env', whats: ['audio'], paid: true }),
    models,
    build,
    async run(spec, m, _text, ctx) {
      const b = build(spec, m);
      if (b.errors.length) throw new Error(b.errors.join(' · '));
      ctx.progress('speaking');
      const r = await api(b.endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b.body), signal: ctx.signal });
      const data = Buffer.from(await r.arrayBuffer());
      const spent = Number(r.headers.get('character-cost')) || undefined;
      return { outputs: [{ kind: 'audio', path: ctx.save(data, 'mp3') }], cost: spent ? { elevenCredits: spent } : { note: 'from the credit quota' }, ...(spent ? { usage: { characters: spent } } : {}) };
    },
    async quote(spec, m) {
      const n = dialogueTurns(spec.prompt, spec.voices ?? {}).reduce((t, x) => t + x.text.length, 0);
      // v3 and v4 take one credit a character, tags included; the charge itself comes back with the audio
      return { estimated: true, elevenCredits: n };
    },
    async balance() {
      // a key without the user_read permission can speak but not ask what is left: say what to turn on
      const r = await api('/v1/user/subscription').catch((e) => { if (/user_read|permission/i.test(e.message)) return null; throw e; });
      if (!r) return 'credits left: the key lacks the User: Read permission';
      const j: any = await r.json();
      return `${Math.max(0, j.character_limit - j.character_count).toLocaleString('en')} ElevenLabs credits left`;
    },
  };
}
