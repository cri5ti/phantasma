// The fake gateway: APIMart's endpoints mocked on this machine, so the real adapter (apimart.ts) — model schemas,
// uploads, submission, polling, downloads, prices, balance — runs end to end without a key or a cent. Results are made
// with ffmpeg: a gradient with the request written on it, the references laid over it, video of the asked length with
// a tone for its sound. The `simulate` parameter makes a task slow, fail, be refused or lose the connection.
// Its tasks and its pretend wallet live in <project>/_phantasma/gen-cache/fake/.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dialogueTurns, shapeOf, type ModelInfo } from '../../src/core/gen';
import { checkTurns, spoken } from './elevenlabs';
import { createApimart } from './apimart';
import { MIME, sleep, type Gateway } from './types';
import { tool } from '../settings';

const START_USD = 25;

interface Task { id: string; kind: 'image' | 'video'; body: any; at: number; secs: number; price: number; polls: number; state: 'live' | 'completed' | 'failed'; files?: string[]; lastFrame?: string; error?: string }

const simulate = { type: 'string', enum: ['ok', 'slow', 'fail', 'reject', 'flaky'], default: 'ok', description: 'fake gateway only: how the request should go' };
const refs = (max: number) => ({ type: 'array', items: { type: 'string' }, maxItems: max });

const schema = (id: string, properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: true, required: ['model'], properties: { model: { type: 'string', const: id }, prompt: { type: 'string' }, ...properties } });
const media = (id: string, category: 'image' | 'video', tags: string[], properties: Record<string, unknown>) => ({
  id, object: 'model', owned_by: 'fake', category, capability_tags: tags,
  parameters: { operation: `${category}_generation`, method: 'POST', endpoint: `/v1/${category}s/generations`, input_schema: schema(id, properties) },
});

const MODELS: Record<string, any[]> = {
  chat: [
    { id: 'fake-writer', object: 'model', owned_by: 'fake', category: 'chat', capability_tags: ['Text', 'Vision'] },
    { id: 'fake-writer-broken', object: 'model', owned_by: 'fake', category: 'chat', capability_tags: ['Text'] },
  ],
  image: [
    media('fake-image', 'image', ['Text to Image', 'Image to Image'], {
      size: { type: 'string', enum: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], default: '16:9' },
      resolution: { type: 'string', enum: ['1K', '2K'], default: '1K' },
      quality: { type: 'string', enum: ['low', 'medium', 'high'], default: 'medium' },
      n: { type: 'integer', minimum: 1, maximum: 4, default: 1, description: 'pictures per request (they land on one card)' },
      seed: { type: 'integer', minimum: 0 },
      negative_prompt: { type: 'string' },
      image_urls: refs(4),
      mask_url: { type: 'string' },
      simulate,
    }),
  ],
  video: [
    media('fake-video', 'video', ['Text to Video', 'Image to Video', 'Video to Video'], {
      duration: { type: 'integer', minimum: 2, maximum: 15, default: 5 },
      resolution: { type: 'string', enum: ['480p', '720p', '1080p'], default: '720p' },
      aspect_ratio: { type: 'string', enum: ['16:9', '9:16', '1:1', '4:3', '21:9'], default: '16:9' },
      generate_audio: { type: 'boolean', default: true },
      return_last_frame: { type: 'boolean', default: false },
      seed: { type: 'integer', minimum: 0 },
      negative_prompt: { type: 'string' },
      image_urls: refs(9),
      first_frame_image: { type: 'string' },
      last_frame_image: { type: 'string' },
      video_urls: refs(1),
      audio_urls: refs(1),
      simulate,
    }),
    media('fake-video-frames', 'video', ['Image to Video'], {
      duration: { type: 'integer', enum: [8], default: 8 },
      aspect_ratio: { type: 'string', enum: ['16:9', '9:16'], default: '16:9' },
      image_with_roles: { type: 'array', maxItems: 2, items: { type: 'object', properties: { url: { type: 'string' }, role: { type: 'string', enum: ['first_frame', 'last_frame'] } } } },
      simulate,
    }),
    // published the way APIMart publishes most of its video models: fields without their values
    media('fake-zippy-video', 'video', ['Text to Video'], { duration: { type: 'integer', minimum: 1 }, resolution: { type: 'string' }, aspect_ratio: { type: 'string' }, simulate }),
  ],
};

/** the public price list, in the shapes of /api/pricing/model */
const PRICES: Record<string, Record<string, unknown>> = {
  'fake-writer': { billing_type: 'tiered_token', pricing: { effective_rates: { input: 0.1, output: 0.4 } } },
  'fake-image': { billing_type: '', paid_price: 0.02, resolution_paid_prices: { '1K': 0.02, '2K': 0.04 } },
  'fake-video': { billing_type: 'per_second', paid_price: 0.12, resolution_paid_prices: { '480P': 0.06, '720P': 0.12, '1080P': 0.3 } },
  'fake-video-frames': { billing_type: 'per_second', paid_price: 0.12, duration_options: [8], resolution_paid_prices: { '720P': 0.12 } },
  'fake-zippy-video': { billing_type: 'per_second', resolution_paid_prices: { '480P': 0.02, '720P': 0.035 } },
};

function price(kind: 'image' | 'video', b: any): number {
  if (kind === 'image') return +(0.02 * (Number(b.n) || 1) * (b.resolution === '2K' ? 2 : 1) * ({ low: 0.5, medium: 1, high: 2.5 }[b.quality as string] ?? 1)).toFixed(4);
  const per = b.model === 'fake-zippy-video' ? (b.resolution === '480p' ? 0.02 : 0.035)
    : ({ '480p': 0.05, '720p': 0.1, '1080p': 0.25 }[b.resolution as string] ?? 0.1) * (b.generate_audio === false ? 1 : 1.2);
  return +(per * (Number(b.duration) || 5)).toFixed(4);
}

function ffmpeg(args: string[], cwd: string): Promise<void> {
  return new Promise((ok, fail) => {
    const p = spawn(tool('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-1500); });
    p.on('error', (e) => fail(new Error(`fake gateway: ffmpeg is needed (${e.message})`)));
    p.on('exit', (code) => (code ? fail(new Error(`fake gateway: ffmpeg failed: ${err.trim()}`)) : ok()));
  });
}

const wrap = (s: string, n: number, max: number) => {
  const out: string[] = [];
  for (const para of s.split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/)) {
      if (line && line.length + w.length >= n) { out.push(line); line = ''; }
      line += (line ? ' ' : '') + w.slice(0, n);
    }
    out.push(line);
  }
  return out.length > max ? [...out.slice(0, max - 1), '…'] : out;
};

export function fakeTransport(project: string, speed = 1): typeof fetch {
  const dir = path.join(project, '_phantasma', 'gen-cache', 'fake');
  const read = <T,>(f: string, d: T): T => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as T; } catch { return d; } };
  const write = (f: string, v: unknown) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, f), JSON.stringify(v)); };
  const tasks = () => read<Record<string, Task>>('tasks.json', {});
  const saveTask = (t: Task) => { const all = tasks(); all[t.id] = t; const ids = Object.keys(all); for (const old of ids.slice(0, Math.max(0, ids.length - 100))) delete all[old]; write('tasks.json', all); };
  const wallet = () => read('wallet.json', { remain: START_USD, used: 0, log: {} as Record<string, number> });
  const spend = (id: string, usd: number) => { const w = wallet(); w.remain = +(w.remain - usd).toFixed(4); w.used = +(w.used + usd).toFixed(4); w.log[id] = usd; if (w.remain < 1) w.remain = START_USD; write('wallet.json', w); };
  const rendering = new Map<string, Promise<void>>();
  const uploaded = (url: string) => path.join(dir, 'uploads', path.basename(url));

  async function render(t: Task) {
    const b = t.body;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'phantasma-fake-'));
    try {
      const shape = shapeOf({ resolution: t.kind === 'video' ? '720p' : '1K', aspect_ratio: '16:9', ...b });
      const even = (n: number) => Math.max(64, Math.round(n / 2) * 2);
      const W = even(shape.width ?? 1280), H = even(shape.height ?? 720);
      const seed = crypto.createHash('sha1').update(JSON.stringify([b.prompt, b.seed ?? t.id])).digest('hex');
      const colour = (i: number) => `0x${[0, 2, 4].map((k) => (40 + (parseInt(seed.slice(i + k, i + k + 2), 16) % 130)).toString(16).padStart(2, '0')).join('')}`;
      const dur = t.kind === 'video' ? Number(b.duration) || 5 : 1;
      const roles: { url: string; role: string }[] = b.image_with_roles ?? [];
      const first: string | undefined = b.first_frame_image ?? roles.find((r) => r.role === 'first_frame')?.url;
      const last: string | undefined = b.last_frame_image ?? roles.find((r) => r.role === 'last_frame')?.url;
      const others: string[] = [...(b.image_urls ?? []), ...(b.video_urls ?? []), ...(b.mask_url ? [b.mask_url] : [])];
      const files: string[] = [];
      const labels = [`${b.model}  ${W}x${H}${t.kind === 'video' ? `  ${dur}s` : ''}`, `refs ${others.length}${first ? ' + first frame' : ''}${last ? ' + last frame' : ''}${b.audio_urls?.length ? ` + ${b.audio_urls.length} audio` : ''}`, '', ...wrap(String(b.prompt ?? '(no prompt)'), Math.max(24, Math.round((W / (H / 28)) * 1.5)), 12)];
      for (let k = 0; k < (t.kind === 'image' ? Number(b.n) || 1 : 1); k++) {
        const inputs: string[] = [];
        let n = 0;
        const add = (...args: string[]) => { inputs.push(...args); return n++; };
        const still = (f: string) => (/\.(mp4|m4v|mov|webm|mkv)$/i.test(f) ? ['-i', f] : ['-loop', '1', '-t', String(dur), '-i', f]);
        const fit = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=24,format=yuv420p`;
        const graph: string[] = [];
        add('-f', 'lavfi', '-i', `gradients=s=${W}x${H}:c0=${colour(k * 3)}:c1=${colour(9 + k * 3)}:x0=0:y0=0:x1=${W}:y1=${H}:speed=${t.kind === 'video' ? 0.03 : 0.00001}:r=24:d=${dur}`);
        graph.push(`[0:v]${fit}[base]`);
        let cur = 'base';
        if (first) {
          const a = add(...still(uploaded(first)));
          graph.push(`[${a}:v]${fit}[ff]`, `[base][ff]overlay=eof_action=repeat:alpha=1:enable='lt(t,${last ? dur / 2 : dur})'[withff]`);
          cur = 'withff';
        }
        if (last) {
          const a = add(...still(uploaded(last)));
          graph.push(`[${a}:v]${fit}[lf]`, `[${cur}][lf]overlay=eof_action=repeat:enable='gte(t,${t.kind === 'video' ? dur / 2 : 0})'[withlf]`);
          cur = 'withlf';
        }
        const th = even(H / 4);
        let x = 12;
        others.slice(0, 6).forEach((u, i) => {
          if (!fs.existsSync(uploaded(u))) return;
          const a = add(...still(uploaded(u)));
          const tw = even(Math.min(th * 1.4, (W - 24) / Math.min(6, others.length) - 8));
          graph.push(`[${a}:v]scale=${tw}:${th}:force_original_aspect_ratio=decrease,pad=${tw}:${th}:(ow-iw)/2:(oh-ih)/2:black,setsar=1[r${i}]`, `[${cur}][r${i}]overlay=${x}:${H - th - 12}:eof_action=repeat[o${i}]`);
          cur = `o${i}`;
          x += tw + 8;
        });
        const fs0 = Math.max(12, Math.round(H / 28));
        fs.writeFileSync(path.join(tmp, 'label.txt'), [`FAKE ${t.kind}${k ? ` #${k + 1}` : ''}`, ...labels].join('\n'));
        const text = `drawtext=textfile=label.txt:expansion=none:fontcolor=white:fontsize=${fs0}:line_spacing=4:x=${fs0}:y=${fs0}:box=1:boxcolor=black@0.45:boxborderw=10`;
        const clock = t.kind === 'video' ? `,drawtext=text='%{pts\\:hms}':fontcolor=white:fontsize=${Math.round(fs0 * 1.6)}:x=w-tw-20:y=h-th-20:box=1:boxcolor=black@0.45:boxborderw=8` : '';
        const name = `${t.id}_${k}.${t.kind === 'video' ? 'mp4' : 'png'}`;
        const audio = t.kind === 'video' && b.generate_audio !== false;
        const tone = audio ? add('-f', 'lavfi', '-i', `sine=frequency=${160 + (parseInt(seed.slice(0, 2), 16) % 200)}:duration=${dur}`) : -1;
        const out = path.join(dir, 'files', name);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        const tail = t.kind === 'video'
          ? ['-t', String(dur), ...(audio ? ['-map', `${tone}:a`, '-af', 'volume=0.12', '-c:a', 'aac'] : []), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]
          : ['-frames:v', '1', '-update', '1', out];
        const make = (withText: boolean) => ffmpeg([...inputs, '-filter_complex', [...graph, `[${cur}]${withText ? text + clock : 'null'}[v]`].join(';'), '-map', '[v]', ...tail], tmp);
        // an ffmpeg without libfreetype (or without a font) still makes the picture, only unlabelled
        await make(true).catch(() => make(false));
        files.push(name);
      }
      t.files = files;
      if (t.kind === 'video' && b.return_last_frame) {
        t.lastFrame = `${t.id}_last.png`;
        await ffmpeg(['-sseof', '-0.1', '-i', path.join(dir, 'files', files[0]), '-frames:v', '1', '-update', '1', path.join(dir, 'files', t.lastFrame)], tmp);
      }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const fail = (status: number, message: string) => json({ error: { code: status, message, type: 'fake_error' } }, status);

  function chat(body: any) {
    const sys = String(body.messages?.[0]?.content ?? '');
    const content = body.messages?.[1]?.content;
    const user = typeof content === 'string' ? content : content?.map((c: any) => c.text ?? '').join(' ') ?? '';
    const pics = Array.isArray(content) ? content.filter((c: any) => c.type === 'image_url').length : 0;
    const direction = /(?:Request|Direction): ([\s\S]*?)(?:\nBuild on|\nMake the cards|$)/.exec(user)?.[1]?.trim() || user.trim();
    const words = direction.replace(/\s+/g, ' ').slice(0, 140);
    // a skill run (core/skills.ts): it asks when the request says “ask me”, else it writes a card that keeps the tokens
    const may = body.response_format?.json_schema?.schema?.properties?.status?.enum;
    if (may) {
      const name = /running the skill “\/([^”]+)”/.exec(sys)?.[1] ?? 'skill';
      const request = /Request:\n([\s\S]*?)(?:\n\n|$)/.exec(user)?.[1]?.trim() ?? '';
      if (may.includes('questions') && /ask me/i.test(request) && !/Answers already given[\s\S]*Fake question/.test(user)) {
        return JSON.stringify({ status: 'questions', cards: [], questions: [
          { id: 'where', question: 'Fake question: where is this?', options: ['a rooftop', 'a street', 'a bedroom'], multi: false },
          { id: 'mood', question: 'Fake question: which moods?', options: ['tense', 'tender', 'strange'], multi: true },
        ] });
      }
      const given = [...user.matchAll(/^- .+ → (.+)$/gm)].map((m) => m[1]).join(', ');
      const revised = /Revise it: (.+)/.exec(user)?.[1];
      return JSON.stringify({ status: 'done', questions: [], cards: [{
        title: `Fake /${name}`,
        text: [`${request.replace(/\s+/g, ' ')}.`, given ? `(${given})` : '', revised ? `Revised: ${revised}.` : '', pics ? `Shown ${pics} picture${pics === 1 ? '' : 's'}.` : '', 'Camera: slow dolly in.'].filter(Boolean).join(' '),
        tags: ['fake'],
      }] });
    }
    if (!body.response_format) return `Fake reply${pics ? ` (I was shown ${pics} picture${pics === 1 ? '' : 's'})` : ''}.\n\nYou asked: ${words}\n\n- a first made-up thought\n- a second one, bolder`;
    const kinds = [...user.matchAll(/- kind "([\w-]+)"/g)].map((m) => m[1]);
    const per = Number(/about (\d+) cards/.exec(user)?.[1] ?? 3);
    const angles = ['wide and slow', 'close, handheld', 'seen from above', 'at golden hour', 'in hard neon', 'through rain', 'in silhouette', 'as a single take'];
    return JSON.stringify({
      cards: (kinds.length ? kinds : ['idea']).flatMap((kind) => Array.from({ length: Math.min(12, per) }, (_, i) => ({
        kind, title: `Fake ${kind} ${i + 1}`, text: `${words || sys.slice(0, 60)} — ${angles[i % angles.length]}.`, tags: ['fake', kind], links: [],
      }))),
    });
  }

  return (async (input: any, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const p = url.pathname;
    const signal = init.signal ?? undefined;
    if (url.protocol === 'fake:' && url.hostname === 'files') {
      const f = path.join(dir, 'files', path.basename(p));
      return fs.existsSync(f) ? new Response(new Uint8Array(fs.readFileSync(f)), { headers: { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' } }) : fail(404, 'no such file');
    }
    await sleep(60 * speed, signal);
    if (p === '/v1/models') return json({ success: true, object: 'list', data: MODELS[url.searchParams.get('category') ?? 'image'] ?? [] });
    if (p === '/api/pricing/model') {
      const data = PRICES[url.searchParams.get('model') ?? ''];
      return data ? json({ success: true, data }) : json({ success: false, code: 'no_valid_pricing', message: 'The model has no valid pricing configured.' });
    }
    if (p === '/v1/balance') { const w = wallet(); return json({ success: true, remain_balance: w.remain, remain_credits: w.remain * 10, used_balance: w.used, used_credits: w.used * 10, unlimited_quota: false }); }
    if (p === '/v1/pricing/model') {
      const q = Object.fromEntries(url.searchParams);
      if (q.model.startsWith('fake-writer')) return json({ model: q.model, unit: 'per_million_tokens', unit_prices: { input: 0.1, output: 0.4 }, estimated: true });
      const kind = q.model.startsWith('fake-video') ? 'video' : 'image';
      const total = price(kind, { ...q, duration: q.duration ?? (kind === 'video' ? 5 : undefined) });
      return json({ model: q.model, unit: kind === 'video' ? 'per_second' : 'per_image', total_usd: total, unit_price_usd: total, credits: { total: +(total * 10).toFixed(3) }, estimated: false });
    }
    const log = /^\/v1\/logs\/requests\/(.+)$/.exec(p);
    if (log) { const usd = wallet().log[log[1]]; return usd === undefined ? fail(404, 'log_not_found') : json({ data: [{ id: log[1], type: 'consume', cost_usd: usd, cost_credits: usd * 10 }] }); }
    const up = /^\/v1\/uploads\/(images|videos|audios)$/.exec(p);
    if (up) {
      const form = await new Response(init.body, { headers: init.headers }).formData();
      const file = form.get('file') as File;
      const bytes = Buffer.from(await file.arrayBuffer());
      const name = `${crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 16)}${path.extname(file.name).toLowerCase()}`;
      fs.mkdirSync(path.join(dir, 'uploads'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'uploads', name), bytes);
      return json({ url: `fake://uploads/${name}`, filename: file.name, bytes: bytes.length, expires_at: Math.floor(Date.now() / 1000) + 3 * 86400 });
    }
    if (p === '/v1/chat/completions') {
      const body = JSON.parse(String(init.body));
      await sleep(1800 * speed, signal);
      if (body.model === 'fake-writer-broken') return fail(500, 'simulated server error from the fake writer');
      const text = chat(body);
      const rid = `fake-req-${crypto.randomBytes(5).toString('hex')}`;
      spend(rid, 0.0004);
      return json({ id: rid, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: Math.round(String(init.body).length / 4), completion_tokens: Math.round(text.length / 4) } }, 200, { 'x-oneapi-request-id': rid });
    }
    const gen = /^\/v1\/(image|video)s\/generations$/.exec(p);
    if (gen) {
      const kind = gen[1] as 'image' | 'video';
      const body = JSON.parse(String(init.body));
      if (!MODELS[kind].some((m) => m.id === body.model)) return fail(400, `unknown ${kind} model ${body.model}`);
      if (body.simulate === 'reject') return fail(400, 'simulated refusal: the request was rejected before a task was made (nothing charged)');
      const cost = price(kind, body);
      if (cost > wallet().remain) return fail(402, 'Insufficient balance. Please top up your account');
      const secs = (kind === 'image' ? 4 : 7 + (Number(body.duration) || 5) * 0.6) * (body.simulate === 'slow' ? 6 : 1) * speed;
      const t: Task = { id: `task_FAKE${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`, kind, body, at: Date.now(), secs, price: cost, polls: 0, state: 'live' };
      saveTask(t);
      return json({ code: 200, data: [{ status: 'submitted', task_id: t.id }] });
    }
    const poll = /^\/v1\/tasks\/(.+)$/.exec(p);
    if (poll) {
      const t = tasks()[poll[1]];
      if (!t) return fail(404, 'Invalid task ID');
      t.polls++;
      saveTask(t);
      if (t.body.simulate === 'flaky' && t.polls >= 2 && t.polls <= 4) return fail(502, 'simulated bad gateway');
      const age = (Date.now() - t.at) / 1000;
      const view = (status: string, progress: number, more: Record<string, unknown> = {}) => json({ code: 200, data: { id: t.id, status, progress, created: Math.floor(t.at / 1000), estimated_time: Math.round(t.secs), ...more } });
      if (t.state === 'live' && age < t.secs * 0.2) return view('pending', 0);
      if (t.state === 'live' && t.body.simulate === 'fail' && age > t.secs * 0.6) { t.state = 'failed'; t.error = 'simulated failure: the content filter refused the result (nothing charged)'; saveTask(t); }
      if (t.state === 'failed') return view('failed', 60, { error: { code: 500, message: t.error, type: 'fake_error' } });
      if (t.state === 'live' && age < t.secs) return view('processing', Math.round((age / t.secs) * 95));
      if (t.state === 'live') {
        let job = rendering.get(t.id);
        if (!job) {
          job = render(t).then(() => { t.state = 'completed'; spend(t.id, t.price); saveTask(t); }, (e) => { t.state = 'failed'; t.error = e.message; saveTask(t); }).finally(() => rendering.delete(t.id));
          rendering.set(t.id, job);
        }
        return view('processing', 97);
      }
      const url = (n: string) => `fake://files/${n}`;
      const files = (t.files ?? []).map((f) => ({ url: [url(f)] }));
      return view('completed', 100, { cost: t.price, credits_cost: +(t.price * 10).toFixed(3), actual_time: Math.round(t.secs), result: { [`${t.kind}s`]: files, ...(t.lastFrame ? { last_frame_url: url(t.lastFrame) } : {}) } });
    }
    return fail(404, `the fake gateway has no ${p}`);
  }) as typeof fetch;
}

const VOICES_MODEL: ModelInfo = {
  id: 'fake-voices', label: 'Fake voices', what: 'audio', owner: 'fake', slots: [],
  params: [{ key: 'voice_id', label: 'voice for unnamed lines', type: 'string' }],
  note: 'a tone for each turn, not speech',
};

/** audio: a tone a turn, pitched by its voice, as long as the words would take (APIMart makes no speech to mock) */
function toneTurns(turns: { voice?: string; text: string }[], out: string, signal: AbortSignal) {
  const args = turns.flatMap((t) => {
    const hz = 200 + (crypto.createHash('sha1').update(t.voice ?? '').digest()[0] % 12) * 40;
    return ['-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${Math.max(0.6, t.text.split(/\s+/).length * 0.35).toFixed(2)}`];
  });
  return new Promise<void>((ok, bad) => {
    const p = spawn(tool('ffmpeg'), ['-v', 'error', '-y', ...args, '-filter_complex', `${turns.map((_, i) => `[${i}:a]apad=pad_dur=0.3[a${i}]`).join(';')};${turns.map((_, i) => `[a${i}]`).join('')}concat=n=${turns.length}:v=0:a=1,volume=0.25[a]`, '-map', '[a]', out], { signal });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', bad);
    p.on('close', (code) => (code ? bad(new Error(`ffmpeg: ${err.slice(-300)}`)) : ok()));
  });
}

export function fakeGateway(project: string, speed = 1): Gateway {
  const mock = createApimart({
    id: 'fake', label: 'Fake', project, base: 'fake://api', key: () => 'fake', fetch: fakeTransport(project, speed), paid: false,
    why: 'a mock of the APIMart API, made on this machine: costs nothing', pollMs: () => 700 * speed, modelTtlMs: 0,
  });
  return {
    ...mock,
    info: () => ({ ...mock.info(), whats: [...mock.info().whats, 'audio'] }),
    models: async (what, refresh) => (what === 'audio' ? { models: [VOICES_MODEL], fetchedAt: Date.now() } : mock.models(what, refresh)),
    build(spec, m, text) {
      if (spec.what !== 'audio') return mock.build(spec, m, text);
      const turns = dialogueTurns(spec.prompt, spec.voices ?? {});
      const fallback = spec.params.voice_id as string | undefined;
      const { errors, warnings } = checkTurns(turns, fallback, 100_000);
      return { endpoint: 'fake://voices', body: { model_id: m.id, inputs: turns.map((t) => ({ voice_id: t.voice ?? fallback, text: t.text })) }, message: spoken(turns), refs: [], warnings, errors };
    },
    async run(spec, m, text, ctx, resume) {
      if (spec.what !== 'audio') return mock.run(spec, m, text, ctx, resume);
      ctx.progress('speaking');
      const tmp = path.join(os.tmpdir(), `fake-voices-${crypto.randomBytes(6).toString('hex')}.mp3`);
      try {
        await toneTurns(dialogueTurns(spec.prompt, spec.voices ?? {}), tmp, ctx.signal);
        return { outputs: [{ kind: 'audio', path: ctx.save(fs.readFileSync(tmp), 'mp3') }], cost: { note: 'free' } };
      } finally { fs.rmSync(tmp, { force: true }); }
    },
    quote: async (spec) => (spec.what === 'audio' ? { note: 'free' } : mock.quote?.(spec, (await mock.models(spec.what, false)).models.find((x) => x.id === spec.model)!)),
  };
}
