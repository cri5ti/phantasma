// Lyrics timing jobs. Each one is in the Jobs panel (server/jobs.ts: progress, cancel) and logged as a run in the
// AI log (_phantasma/ai-log).
//   transcribe  OpenAI whisper-1, per-word timestamps (Settings → AI → Models, or MV_TRANSCRIBE_MODEL in .env)
//   separate    local Demucs vocal stem → _phantasma/lyrics/vocals.wav (better transcripts + alignment)
//   refine      local forced alignment of the lyric words (torchaudio MMS_FA) → precise word boundaries
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { getOpenAI } from './ai';
import { feedsVideo, MIX_FILE } from '../src/core/daw';
import type { AiLog, AiRun } from './aiLog';
import { jobs } from './jobs';
import { projectFileIn } from './layout';
import { env } from './env';
import { childEnv, setting, tool } from './settings';

const AUDIO_EXT = ['.wav', '.mp3', '.flac', '.m4a', '.aac', '.ogg'];

export function lyricsApi(root: string, project: string, ai: AiLog) {
  const dir = path.join(project, '_phantasma', 'lyrics');
  const f = (n: string) => path.join(dir, n);
  const songFile = () => {
    let p: any = null;
    try { p = JSON.parse(fs.readFileSync(projectFileIn(project), 'utf8')); } catch { /* fall through */ }
    // the DAW mix is the video's song: the editor's bounce of it, not a file in the project root
    if (Array.isArray(p?.daw?.tracks) && feedsVideo(p)) {
      const mix = path.join(project, MIX_FILE);
      if (!fs.existsSync(mix)) throw new Error('the DAW mix isn’t bounced yet — wait for the mix to finish, then try again');
      return mix;
    }
    if (typeof p?.audio === 'string' && p.audio && fs.existsSync(path.join(project, p.audio))) return path.join(project, p.audio);
    const a = fs.readdirSync(project).find((x) => AUDIO_EXT.includes(path.extname(x).toLowerCase()));
    if (!a) throw new Error('no audio file in the project folder');
    return path.join(project, a);
  };
  /** a DAW stem to work on instead of the song (project-relative, must be an audio file inside the project) */
  const stemFile = (src: unknown): string | null => {
    if (typeof src !== 'string' || !src) return null;
    const abs = path.resolve(project, src);
    if (!abs.startsWith(path.resolve(project) + path.sep) || !AUDIO_EXT.includes(path.extname(abs).toLowerCase()) || !fs.existsSync(abs)) throw new Error(`not an audio file in the project: ${src}`);
    return abs;
  };
  let busy: string | null = null;

  const tools = () => {
    // no shell: on Windows cmd.exe would mangle the inline script's quotes
    const r = spawnSync(tool('python'), ['-c', 'import importlib.util as u;print(",".join(m for m in ["demucs","torchaudio"] if u.find_spec(m)))'], { encoding: 'utf8' });
    const have = new Set((r.stdout ?? '').trim().split(',').filter(Boolean));
    return {
      openai: !!env('OPENAI_API_KEY'),
      transcribeModel: setting('ai.transcribeModel') || 'whisper-1',
      python: r.status === 0,
      demucs: have.has('demucs'),
      torchaudio: have.has('torchaudio'),
      install: 'pip install torchaudio==2.8.0 demucs --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple',
      vocals: fs.existsSync(f('vocals.wav')),
      transcript: fs.existsSync(f('transcript.json')),
      busy,
    };
  };

  /** what a running job reports through */
  interface Ctx { run: AiRun; signal: AbortSignal; say: (msg: string) => void; progress: (done: number, total: number) => void }

  /** spawn a long local job; stdout/stderr lines become (throttled) events */
  const runPy = (c: Ctx, args: string[]) =>
    new Promise<void>((resolve, reject) => {
      const p = spawn(tool('python'), args, { cwd: root, signal: c.signal, env: childEnv() });
      let last = 0;
      const onLine = (d: Buffer) => {
        for (const raw of d.toString().split(/\r|\n/)) {
          const line = raw.replace(/\x1b\[[0-9;]*m/g, '').trim();
          if (!line) continue;
          const now = Date.now();
          const pct = line.match(/(\d{1,3})%\|/); // demucs / model download (tqdm)
          const n = line.match(/^aligned (\d+)\/(\d+) lines/); // align.py
          if (pct) c.progress(Number(pct[1]), 100);
          if (n) c.progress(Number(n[1]), Number(n[2]));
          if (pct && now - last < 2000) continue; // tqdm bars: keep a readable rate
          last = now;
          c.say(pct ? `progress ${pct[1]}%` : line.slice(0, 300));
        }
      };
      p.stdout.on('data', onLine);
      p.stderr.on('data', onLine);
      p.on('error', reject);
      p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`python exited with code ${code}`))));
    });

  /** run a job in the background: listed (and cancellable) in the Jobs panel; the client follows its AI log run */
  const background = (kind: string, title: string, model: string, describe: string, job: (c: Ctx) => Promise<unknown>, provider = 'local') => {
    if (busy) throw new Error(`another lyrics job is running (${busy})`);
    fs.mkdirSync(dir, { recursive: true });
    const run = ai.start(kind, provider, model, '', describe);
    busy = kind;
    const abort = new AbortController();
    const t = jobs.track({ kind: 'lyrics', title, meta: { key: kind, run: run.id }, cancel: () => abort.abort() });
    const c: Ctx = {
      run, signal: abort.signal,
      say: (msg) => { ai.event(run, msg); t.log(msg); t.update({ detail: msg }); },
      progress: (done, total) => t.update({ done, total }),
    };
    job(c)
      .then((r) => { run.text = JSON.stringify(r ?? {}, null, 1).slice(0, 200_000); ai.finish(run); t.finish(); })
      .catch((e) => {
        const err = abort.signal.aborted ? new Error('cancelled') : e;
        ai.finish(run, err);
        t.finish(String(err?.message ?? err));
      })
      .finally(() => { busy = null; });
    return run.id;
  };

  const transcribe = async (c: Ctx, o: { useVocals?: boolean; prompt?: string; language?: string; src?: string }) => {
    const model = setting('ai.transcribeModel') || 'whisper-1';
    const src = stemFile(o.src) ?? (o.useVocals && fs.existsSync(f('vocals.wav')) ? f('vocals.wav') : songFile());
    const mp3 = f('asr-input.mp3');
    c.say(`encoding ${path.basename(src)} → mono 16 kHz mp3 (API upload limit is 25 MB)`);
    await new Promise<void>((res, rej) => {
      const p = spawn(tool('ffmpeg'), ['-y', '-v', 'error', '-i', src, '-ac', '1', '-ar', '16000', '-b:a', '48k', mp3], { signal: c.signal });
      p.on('error', rej);
      p.on('exit', (c) => (c === 0 ? res() : rej(new Error(`ffmpeg exited ${c}`))));
    });
    c.say(`uploading ${(fs.statSync(mp3).size / 1e6).toFixed(1)} MB to ${model} (word + segment timestamps)`);
    const client = getOpenAI(); // this project's key (server/env.ts)
    const r: any = await client.audio.transcriptions.create({
      file: fs.createReadStream(mp3),
      model,
      response_format: 'verbose_json',
      timestamp_granularities: ['word', 'segment'],
      // the lyrics as a spelling hint (whisper reads ~224 tokens of prompt)
      ...(o.prompt ? { prompt: o.prompt.slice(0, 800) } : {}),
      ...(o.language ? { language: o.language } : {}),
    }, { signal: c.signal });
    const out = {
      model, at: new Date().toISOString(), source: path.basename(src), stem: o.src || undefined, language: r.language, duration: r.duration, text: r.text,
      words: (r.words ?? []).map((w: any) => ({ word: w.word, start: w.start, end: w.end })),
      segments: (r.segments ?? []).map((s: any) => ({ start: s.start, end: s.end, text: s.text })),
    };
    fs.writeFileSync(f('transcript.json'), JSON.stringify(out, null, 1));
    c.say(`transcript: ${out.words.length} words, ${out.segments.length} segments, language ${out.language ?? '?'}`);
    c.run.servedBy = model;
    return out;
  };

  return async (req: any, res: any, url: URL, body: () => Promise<any>, send: (res: any, code: number, b: unknown) => void): Promise<boolean> => {
    const p = url.pathname;
    if (p === '/api/lyrics/tools') { send(res, 200, tools()); return true; }
    if (p === '/api/lyrics/transcript') {
      if (!fs.existsSync(f('transcript.json'))) { send(res, 404, { error: 'no transcript yet' }); return true; }
      res.setHeader('content-type', 'application/json');
      res.end(fs.readFileSync(f('transcript.json')));
      return true;
    }
    if (p === '/api/lyrics/transcribe' && req.method === 'POST') {
      const o = await body();
      if (!env('OPENAI_API_KEY')) throw new Error(`set OPENAI_API_KEY in phantasma/.env (transcription uses OpenAI ${setting('ai.transcribeModel') || 'whisper-1'})`);
      stemFile(o.src); // validate before starting
      const what = o.src ? path.basename(o.src) : o.useVocals && fs.existsSync(f('vocals.wav')) ? 'vocal stem' : 'song';
      const id = background('transcribe', `Transcribe · ${what}`, setting('ai.transcribeModel') || 'whisper-1', `transcribe${o.src ? ` ${o.src}` : o.useVocals ? ' (vocal stem)' : ''}${o.prompt ? `

lyrics hint:
${o.prompt.slice(0, 800)}` : ''}`, (c) => transcribe(c, o), 'openai');
      send(res, 200, { runId: id });
      return true;
    }
    if (p === '/api/lyrics/separate' && req.method === 'POST') {
      if (!tools().demucs) throw new Error(`demucs is not installed — ${tools().install}`);
      const song = songFile();
      // the model: Settings → AI → Models → Vocal separation; the device: Settings → Machine (automatic = demucs' own choice)
      const model = setting('ai.separation');
      const device = setting('models.device');
      const id = background('separate-vocals', `Isolate vocals · ${path.basename(song)}`, `demucs ${model}`, `vocal stem of ${path.basename(song)}`, async (c) => {
        const out = f('demucs');
        c.say(`separating vocals${device === 'auto' ? '' : ` on ${device === 'cpu' ? 'the CPU' : device.toUpperCase()}`} (first run downloads the ${model} model; a 4-5 min song takes a few minutes)`);
        await runPy(c, ['-m', 'demucs', '--two-stems', 'vocals', '-n', model, ...(device === 'auto' ? [] : ['-d', device]), '-o', out, song]);
        const stem = path.join(out, model, path.parse(song).name, 'vocals.wav');
        if (!fs.existsSync(stem)) throw new Error(`demucs finished but ${stem} is missing`);
        fs.copyFileSync(stem, f('vocals.wav'));
        return { vocals: '_phantasma/lyrics/vocals.wav' };
      });
      send(res, 200, { runId: id });
      return true;
    }
    if (p === '/api/lyrics/refine' && req.method === 'POST') {
      const { lines, src } = await body(); // [{ words: string[], t0, t1 }], optional DAW stem (times are stem time then)
      if (!tools().torchaudio) throw new Error(`torchaudio is not installed — ${tools().install}`);
      const audio = stemFile(src) ?? (fs.existsSync(f('vocals.wav')) ? f('vocals.wav') : songFile());
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(f('refine-in.json'), JSON.stringify({ audio, lines }));
      const id = background('refine-words', `Refine word timing · ${path.basename(audio)}`, 'torchaudio MMS_FA', `forced alignment of ${lines.length} line(s) on ${path.basename(audio)}`, async (c) => {
        c.say(src ? `using the DAW stem ${src}` : fs.existsSync(f('vocals.wav')) ? 'using the vocal stem' : 'no vocal stem — aligning on the full mix (run “Isolate vocals” first for tighter timing)');
        await runPy(c, [path.join(root, 'analyze', 'align.py'), f('refine-in.json'), f('refine-out.json')]);
        return JSON.parse(fs.readFileSync(f('refine-out.json'), 'utf8'));
      });
      send(res, 200, { runId: id });
      return true;
    }
    if (p === '/api/lyrics/refined') {
      if (!fs.existsSync(f('refine-out.json'))) { send(res, 404, { error: 'no refined timings yet' }); return true; }
      res.setHeader('content-type', 'application/json');
      res.end(fs.readFileSync(f('refine-out.json')));
      return true;
    }
    return false;
  };
}
