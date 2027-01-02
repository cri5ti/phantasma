// The command gateway of the ChatGPT Chrome extension (chrome/): picture requests wait here, one at a time, until the
// extension shows the first one in a ChatGPT tab, the person has it pasted and sends it (or the tab does, with Auto on),
// and the picture comes back.
// One queue for the whole server (every project). The extension asks; nothing is ever pushed to it.
//   GET  /api/chatgpt/next?client=&tab=1   → { waiting, request: ExtRequest | null }   tab=1: asked by a ChatGPT tab;
//                                            auto=1: which will paste and send it by itself
//   GET  /api/chatgpt/ref?id=&n=           → a reference picture's bytes
//   POST /api/chatgpt/claim   {id, client}            the person pressed Paste in that tab (409: another tab has it)
//   POST /api/chatgpt/sent    {id, client}            the message was sent in ChatGPT
//   POST /api/chatgpt/release {id, client}            back to the queue
//   POST /api/chatgpt/result  {id, client, images}    data URLs
//   POST /api/chatgpt/fail    {id, client, error}
// Every call needs the header X-Phantasma-Extension: a web page cannot send it here without a preflight, which vite refuses.
import fs from 'node:fs';
import path from 'node:path';
import { MIME } from './gateways/types';
import { readBody } from './body';
import { send } from './projectApi';

export interface ExtRef { /** absolute */ file: string; /** what ChatGPT is shown it as */ name: string }
export interface ExtResult { data: Buffer; ext: string }

interface Item {
  id: string;
  project: string;
  name?: string;
  prompt: string;
  refs: ExtRef[];
  /** the tab that has it, and when it was last heard of */
  claim?: { client: string; at: number; sent: boolean; auto?: boolean };
  done: (r: ExtResult[]) => void;
  fail: (e: Error) => void;
}

/** kept across vite's re-imports of the server modules (one process) */
const G = globalThis as { __mvChatgpt?: { queue: Item[]; seen: number; tab: number; /** the last tab with Auto on */ auto?: { client: string; at: number } } };
const S = (G.__mvChatgpt ??= { queue: [], seen: 0, tab: 0 });

/** a tab not heard of for this long lost its request (Chrome lets a hidden tab run only once a minute) */
const LEASE = 180_000;
/** the extension's own check runs every 30 s, also with no ChatGPT tab open */
const ALIVE = 75_000;

const expire = () => { for (const i of S.queue) if (i.claim && Date.now() - i.claim.at > LEASE) i.claim = undefined; };

export const extensionConnected = () => Date.now() - S.seen < ALIVE;

/** queue a request; the promise ends when the picture is back, or the request is discarded or stopped */
export function enqueue(r: Pick<Item, 'id' | 'project' | 'name' | 'prompt' | 'refs'>, signal: AbortSignal): Promise<ExtResult[]> {
  return new Promise<ExtResult[]>((ok, no) => {
    const end = () => { S.queue = S.queue.filter((i) => i !== item); signal.removeEventListener('abort', stop); };
    const stop = () => { end(); no(new Error('cancelled')); };
    const item: Item = { ...r, done: (x) => { end(); ok(x); }, fail: (e) => { end(); no(e); } };
    if (signal.aborted) return no(new Error('cancelled'));
    signal.addEventListener('abort', stop, { once: true });
    S.queue.push(item);
  });
}

/** what a request is waiting for, in words for the job */
export function stageOf(id: string): string {
  expire();
  const n = S.queue.findIndex((i) => i.id === id);
  if (n > 0) return `queued · ${n} ahead`;
  const c = S.queue[n]?.claim;
  if (c) return c.sent ? 'ChatGPT is making it' : c.auto ? 'pasted: Auto sends it in a few seconds' : 'pasted: press Send in ChatGPT';
  if (!extensionConnected()) return 'waiting for the Chrome extension';
  if (S.auto && Date.now() - S.auto.at < ALIVE) return 'Auto: ChatGPT takes it next';
  return Date.now() - S.tab < ALIVE ? 'confirm the paste in ChatGPT' : 'open chatgpt.com in Chrome';
}

/** a picture ChatGPT made, by its first bytes */
function picture(dataUrl: unknown): ExtResult {
  const m = /^data:[^,]*;base64,(.+)$/s.exec(String(dataUrl));
  const data = Buffer.from(m?.[1] ?? '', 'base64');
  const ext = data.subarray(0, 4).toString('hex') === '89504e47' ? 'png' : data.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpg'
    : data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP' ? 'webp' : '';
  if (!ext) throw new Error('that is not a PNG, JPEG or WebP picture');
  return { data, ext };
}

export async function chatgptHttp(req: any, res: any, u: URL): Promise<void> {
  if (!req.headers['x-phantasma-extension']) return send(res, 403, { error: 'only for the phantasma Chrome extension' });
  const p = u.pathname.replace('/api/chatgpt/', '');
  S.seen = Date.now();
  expire();
  if (req.method === 'GET' && p === 'next') {
    const client = u.searchParams.get('client') ?? '';
    if (u.searchParams.get('tab')) S.tab = Date.now();
    const auto = !!u.searchParams.get('auto');
    if (auto) S.auto = { client, at: Date.now() };
    else if (S.auto?.client === client) S.auto = undefined;
    const i = S.queue[0], mine = !!i?.claim && i.claim.client === client;
    if (mine) Object.assign(i.claim!, { at: Date.now(), auto });
    return send(res, 200, {
      waiting: S.queue.length,
      request: i && (mine || !i.claim) ? { id: i.id, project: i.project, name: i.name, prompt: i.prompt, refs: i.refs.map((r) => r.name), mine } : null,
    });
  }
  if (req.method === 'GET' && p === 'ref') {
    const r = S.queue.find((i) => i.id === u.searchParams.get('id'))?.refs[Number(u.searchParams.get('n'))];
    if (!r || !fs.existsSync(r.file)) return send(res, 404, { error: 'no such picture' });
    res.setHeader('content-type', MIME[path.extname(r.file).toLowerCase()] ?? 'application/octet-stream');
    return res.end(fs.readFileSync(r.file));
  }
  if (req.method !== 'POST') return send(res, 404, { error: 'unknown endpoint' });
  const b = JSON.parse((await readBody(req)) || '{}');
  const i = S.queue.find((x) => x.id === b.id), client = String(b.client ?? '');
  if (!i || !client) return send(res, 410, { error: 'phantasma no longer waits for this picture' });
  if (i.claim && i.claim.client !== client) return send(res, 409, { error: 'another ChatGPT tab has this request' });
  if (p === 'claim') {
    if (S.queue[0] !== i) return send(res, 409, { error: 'another request is first' });
    i.claim = { client, at: Date.now(), sent: false };
  } else if (p === 'sent') i.claim = { client, at: Date.now(), sent: true };
  else if (p === 'release') i.claim = undefined;
  else if (p === 'result') {
    let made: ExtResult[];
    try {
      made = (Array.isArray(b.images) ? b.images : []).map(picture);
      if (!made.length) throw new Error('no picture');
    } catch (e: any) { return send(res, 400, { error: e.message }); }
    i.done(made);
  } else if (p === 'fail') i.fail(new Error(String(b.error || 'discarded in ChatGPT').slice(0, 600)));
  else return send(res, 404, { error: 'unknown endpoint' });
  send(res, 200, { ok: true });
}
