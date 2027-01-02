// "ChatGPT (Extension)": pictures made in the person's own ChatGPT tab. The request waits in the server's queue
// (server/chatgptExt.ts); the Chrome extension (chrome/) pastes it into ChatGPT once the person says so, they press Send
// (or, with Auto on in that tab, it does both),
// and the picture comes back. ChatGPT's page has no parameters: the shape is asked for in words.
import crypto from 'node:crypto';
import path from 'node:path';
import type { GenSpec, GenWhat, ModelInfo } from '../../src/core/gen';
import { enqueue, extensionConnected, stageOf, type ExtRef } from '../chatgptExt';
import { checkParams, placeRefs, refFile, type Built, type Gateway, type ModelList, type RunCtx, type RunResult } from './types';

const MODEL: ModelInfo = {
  id: 'chatgpt', label: 'ChatGPT', what: 'image', owner: 'OpenAI',
  note: 'Made in your own ChatGPT tab, with the model chosen there: confirm the paste, then press Send, or turn on Auto there. One request at a time. Needs the extension in phantasma’s chrome/ folder.',
  params: [{ key: 'size', label: 'aspect ratio', type: 'size', options: ['auto', '1:1', '16:9', '9:16', '3:2', '2:3', '4:3', '3:4', '21:9'], init: '16:9', main: true, hint: 'asked for in words at the end of the prompt; auto: nothing is said' }],
  slots: [{ role: 'reference', media: 'image', field: 'attachment', list: true, max: 10 }],
};
const TAKES = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

export function chatgptGateway(project: string): Gateway {
  const models = async (what: GenWhat): Promise<ModelList> => ({ models: what === 'image' ? [MODEL] : [], fetchedAt: Date.now() });

  function build(spec: GenSpec, model: ModelInfo): Built {
    const placed = placeRefs(project, spec.refs, model.slots, () => 'attached to the message in ChatGPT');
    const errors = [...checkParams(model, spec.params), ...placed.errors];
    if (!spec.prompt.trim()) errors.push('nothing to generate: the prompt is empty');
    const sent = placed.refs.filter((r) => r.field);
    for (const r of sent) if (!TAKES.includes(path.extname(r.src).toLowerCase())) errors.push(`ChatGPT takes no ${path.extname(r.src)} pictures (${path.basename(r.src)})`);
    const size = String(spec.params.size ?? 'auto');
    const message = [
      `Create one image.${sent.length ? ` Attached, in this order: ${sent.map((_, i) => `@Image${i + 1}`).join(', ')}.` : ''}`,
      spec.prompt.trim(),
      ...(size === 'auto' || !size ? [] : [`Aspect ratio: ${size}.`]),
    ].join('\n\n');
    const warnings = [...placed.warnings, ...(extensionConnected() ? [] : ['the Chrome extension is not connected: the request waits until it is'])];
    return { endpoint: 'chatgpt.com, through the Chrome extension', body: { message, ...(sent.length ? { attachments: sent.map((r) => r.src) } : {}) }, message, refs: placed.refs, warnings, errors };
  }

  async function run(spec: GenSpec, model: ModelInfo, _text: unknown, ctx: RunCtx, resume?: string[]): Promise<RunResult> {
    const built = build(spec, model);
    if (built.errors.length) throw new Error(built.errors.join(' · '));
    // the id is kept with the job: after a restart the request goes back in the queue under it, and a tab still has it
    const id = resume?.[0] ?? crypto.randomBytes(8).toString('hex');
    if (!resume) ctx.remote([id]);
    const refs: ExtRef[] = built.refs.filter((r) => r.field).map((r, i) => ({ file: refFile(project, r.src)!, name: `Image${i + 1}${path.extname(r.src).toLowerCase()}` }));
    const tell = () => ctx.progress(stageOf(id));
    const made = enqueue({ id, project: path.basename(project), name: spec.name, prompt: built.message, refs }, ctx.signal);
    tell();
    const timer = setInterval(tell, 500);
    try {
      return { outputs: (await made).map((r) => ({ kind: 'image' as const, path: ctx.save(r.data, r.ext) })), cost: { note: 'your ChatGPT plan' } };
    } finally { clearInterval(timer); }
  }

  return {
    info: () => ({ id: 'chatgpt', label: 'ChatGPT (Extension)', available: true, why: `your ChatGPT plan · ${extensionConnected() ? 'extension connected' : 'extension not connected (load chrome/ in chrome://extensions)'}`, whats: ['image'], paid: false }),
    models, build, run,
    quote: async () => ({ note: 'your ChatGPT plan: its own limits apply' }),
  };
}
