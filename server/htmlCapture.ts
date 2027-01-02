// HTML animations as picture sources: a headless Chrome loads the animation page (html/mv.js is its runtime), jumps it to a
// second (`mv.seek`) and takes a picture of a rectangle of it at a pixel density the caller picks. Nothing about a frame
// depends on real time, so any frame can be asked for in any order, and a close-up is the page rendered again at a higher
// density (device pixel ratio), not an enlarged picture.
//
// The page is served to the browser by this module (a virtual origin answered from disk: no port, no certificate, no cache), so
// it sees only what the animation's folder holds. Nothing else of the network is blocked: a Google font still loads.
//
//   const cap = new HtmlCapture(root, project);
//   const info = await cap.info('html/os-login.html');                       {width, height, fps, duration, …}
//   const png = await cap.frame('html/os-login.html', { t: 3.2, x: 0, y: 0, w: 960, h: 540, dpr: 2 });   → PNG, 1920×1080 px, transparent where the page is
//
// Files are the project's (`html/<name>.html`) or the library's (`@/<name>.html`, in mvgen/html/). Written with erasable TypeScript
// only, so scripts/html.mjs runs it with node directly.
import fs from 'node:fs';
import path from 'node:path';
import { setting } from './settings';

export interface HtmlInfo {
  width: number;
  height: number;
  fps: number;
  /** seconds */
  duration: number;
  /** the duration was not declared: it is the longest animation of the page */
  inferred: boolean;
  title: string;
  /** the file's version (its date): part of every frame's address, so an edit is a new picture */
  v: string;
  /** the controls the page declares (mv.param) */
  params: unknown[];
  /** what the page logged as errors (the last few) */
  errors: string[];
}

export interface FrameReq {
  /** seconds into the animation */
  t: number;
  /** the rectangle of the page, in CSS pixels */
  x: number;
  y: number;
  w: number;
  h: number;
  /** device pixels per CSS pixel: the picture is w·dpr × h·dpr pixels */
  dpr: number;
  /** values of the page's own controls (mv.param), by key */
  params?: Record<string, string>;
}

/** the largest picture side taken (Settings → Machine → Performance) */
export const maxSide = () => setting('perf.maxSide');
const ORIGIN = 'http://mv.local';
const LIB = '@/';
/** animations kept open at once (more stay open while their frames are being taken) */
const MAX_FILES = 4;
/** pages of one animation working at once (a render asks for a few frames ahead): Settings → Machine → Performance
 *  (else MV_HTML_PAGES in a .env), read when a page is wanted */
const pool = () => setting('perf.htmlPages');
const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json', txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav',
};
export const mimeOf = (file: string) => MIME[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';

/** the .html files under `dir`, any depth, relative to it */
export function listHtml(dir: string, rel = ''): string[] {
  const at = path.join(dir, rel);
  if (!fs.existsSync(at)) return [];
  return fs.readdirSync(at, { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.name.startsWith('.')) return [];
    return e.isDirectory() ? listHtml(dir, r) : /\.html?$/i.test(e.name) ? [r] : [];
  }).sort();
}

/** a program that can run the pages: Settings → Machine → Tools (else MV_CHROME in .env), Chrome where it usually is */
export function findChrome(): string | null {
  const set = setting('tool.chrome').trim();
  const found = [
    set,
    process.platform === 'darwin' && '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    process.platform === 'win32' && path.join(process.env['PROGRAMFILES'] ?? 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe'),
    process.platform === 'win32' && path.join(process.env['LOCALAPPDATA'] ?? '', 'Google/Chrome/Application/chrome.exe'),
    process.platform === 'linux' && '/usr/bin/google-chrome',
    process.platform === 'linux' && '/usr/bin/chromium',
  ].filter((c): c is string => !!c).find((c) => fs.existsSync(c));
  return found ?? null;
}

/**
 * The files a page may read: the project's folder, or the library's html/ for a file named `@/…`. `url` is the path
 * after the site's root (`p/html/a.html`, `lib/a.html`, `lib/mv.js`); null when it leaves the folder.
 */
export function siteFile(root: string, project: string, url: string): string | null {
  const clean = decodeURIComponent(url.replace(/^\/+/, '').split('?')[0].split('#')[0]);
  const [head, ...rest] = clean.split('/');
  const base = head === 'lib' ? path.join(root, 'html') : head === 'p' ? project : null;
  if (!base) return null;
  const file = path.resolve(base, rest.join('/'));
  return file === base || file.startsWith(base + path.sep) ? file : null;
}

/** the path of a file of an animation in the site: `html/a.html` → p/html/a.html, `@/a.html` → lib/a.html */
export const sitePath = (file: string) => (file.startsWith(LIB) ? `lib/${file.slice(LIB.length)}` : `p/${file}`);

/** a file of the project or the library, as a disk path (null: not inside either) */
export function htmlFile(root: string, project: string, file: string): string | null {
  return siteFile(root, project, sitePath(file));
}

/** the current runtime, in the project's html/ next to the animations (a page opened on its own finds it there) */
export function ensureRuntime(root: string, project: string) {
  const src = path.join(root, 'html', 'mv.js');
  if (!fs.existsSync(src)) return;
  const dst = path.join(project, 'html', 'mv.js');
  try {
    const want = fs.readFileSync(src);
    if (fs.existsSync(dst) && fs.readFileSync(dst).equals(want)) return;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, want);
  } catch { /* a read-only folder: the page uses what is there */ }
}

interface Sheet {
  file: string;
  page: any;
  cdp: any;
  info: HtmlInfo;
  stamp: number;
  used: number;
  /** the size and density the page is laid out at now */
  at: { w: number; h: number; dpr: number };
  queue: Promise<unknown>;
  /** frames being taken or waiting */
  busy: number;
  errors: string[];
}

export class HtmlCapture {
  /** one Chrome per page of the pool: the PNG encoding of the pictures is serial inside a browser (4 pages of one Chrome take 11 pictures/s, 4 Chromes 33) */
  private browsers: any[] = [];
  private launching = new Map<number, Promise<any>>();
  /** the pages of each animation (the first answers `info`) */
  private sheets = new Map<string, Sheet[]>();
  private opening = new Map<string, Promise<Sheet>>();
  /** what each file said about itself, by its date: the editor asks every moment or so for every animation of the project, which must
   *  not open pages (a project with more than MAX_FILES of them would close and open one all the time), nor keep the browser up */
  private infos = new Map<string, { stamp: number; info: HtmlInfo }>();
  private tick = 0;
  private idle: ReturnType<typeof setTimeout> | null = null;

  private root: string;
  private project: string;

  constructor(root: string, project: string) {
    this.root = root;
    this.project = project;
  }

  private async chrome(slot: number) {
    const have = this.browsers[slot];
    if (have?.isConnected()) return have;
    if (!this.launching.has(slot)) this.launching.set(slot, (async () => {
      let pw: any;
      try { pw = await import('playwright-core'); } catch { throw new Error('playwright-core is missing: run npm install'); }
      const exe = findChrome();
      if (!exe) throw new Error('no Chrome found: install Google Chrome, or set MV_CHROME to a Chromium-based browser');
      const args = ['--hide-scrollbars', '--force-color-profile=srgb', '--disable-lcd-text', '--font-render-hinting=none', '--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files'];
      if (process.platform === 'darwin') args.push('--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu');
      const b = await (pw.chromium ?? pw.default.chromium).launch({ executablePath: exe, headless: true, args });
      b.on('disconnected', () => { if (this.browsers[slot] === b) void this.close(); });
      this.browsers[slot] = b;
      return b;
    })().finally(() => { this.launching.delete(slot); }));
    return this.launching.get(slot);
  }

  /** the browser is not kept for long when nothing asks for pictures */
  private touch() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.close(), setting('perf.chromeIdleMin') * 60_000); // Settings → Machine → Performance
    this.idle.unref?.();
  }

  async close() {
    const all = this.browsers;
    this.browsers = [];
    this.sheets.clear();
    this.opening.clear();
    await Promise.all(all.map((b) => b?.close().catch(() => undefined)));
  }

  private stampOf(file: string): number {
    const f = htmlFile(this.root, this.project, file);
    try { return f ? fs.statSync(f).mtimeMs : 0; } catch { return 0; }
  }

  /** the size the file declares (its meta tag), to lay the page out right from its first moment */
  private declared(file: string): { w: number; h: number } {
    let w = 1920, h = 1080;
    try {
      const txt = fs.readFileSync(htmlFile(this.root, this.project, file)!, 'utf8');
      const m = txt.match(/<meta\s+name=["']mv["']\s+content=["']([^"']*)["']/i) ?? txt.match(/<meta\s+content=["']([^"']*)["']\s+name=["']mv["']/i);
      for (const tok of (m?.[1] ?? '').split(/[\s,;]+/)) {
        const [k, v] = tok.split('=');
        if (k === 'width' && Number(v) > 0) w = Number(v);
        if (k === 'height' && Number(v) > 0) h = Number(v);
      }
    } catch { /* no such file: open() says so */ }
    return { w, h };
  }

  private async open(file: string, slot: number): Promise<Sheet> {
    const disk = htmlFile(this.root, this.project, file);
    if (!disk || !/\.html?$/i.test(disk) || !fs.existsSync(disk)) throw new Error(`no such animation: ${file}`);
    ensureRuntime(this.root, this.project);
    const stamp = this.stampOf(file);
    const { w, h } = this.declared(file);
    const browser = await this.chrome(slot);
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, serviceWorkers: 'block' });
    const errors: string[] = [];
    // the page's own folder, answered from disk
    await ctx.route(`${ORIGIN}/**`, async (route: any) => {
      const f = siteFile(this.root, this.project, new URL(route.request().url()).pathname);
      if (!f || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return route.fulfill({ status: 404, body: `not found: ${route.request().url()}` });
      return route.fulfill({ status: 200, contentType: mimeOf(f), body: fs.readFileSync(f), headers: { 'cache-control': 'no-store' } });
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e: Error) => { errors.push(String(e.message ?? e).split('\n')[0]); if (errors.length > 12) errors.shift(); });
    page.on('console', (m: any) => { if (m.type() === 'error') { errors.push(m.text().split('\n')[0]); if (errors.length > 12) errors.shift(); } });
    page.on('requestfailed', (r: any) => { errors.push(`could not load ${r.url().slice(0, 120)}`); if (errors.length > 12) errors.shift(); });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    await page.goto(`${ORIGIN}/${sitePath(file)}?mv=frame`, { waitUntil: 'load', timeout: 30_000 });
    await page.waitForFunction('window.__mvReady === true', null, { polling: 100, timeout: 30_000 }).catch(() => { throw new Error(`${file}: the page did not load mv.js (add <script src="mv.js"></script> to its head)`); });
    const raw = await page.evaluate('mv.info()');
    const info: HtmlInfo = { ...raw, params: raw.params ?? [], v: String(Math.round(stamp)), errors };
    const sheet: Sheet = { file, page, cdp, info, stamp, used: ++this.tick, at: { w, h, dpr: 1 }, queue: Promise.resolve(), busy: 0, errors };
    this.infos.set(file, { stamp, info });
    // (a page laid out at another size than its tag says is laid out again at the size it reports)
    if (info.width !== w || info.height !== h) { await this.layout(sheet, info.width, info.height, 1); await page.reload({ waitUntil: 'load' }); await page.waitForFunction('window.__mvReady === true', null, { polling: 100, timeout: 30_000 }); }
    return sheet;
  }

  private async layout(s: Sheet, w: number, h: number, dpr: number) {
    if (s.at.w === w && s.at.h === h && s.at.dpr === dpr) return;
    await s.cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
    s.at = { w, h, dpr };
  }

  /** a page of the animation: the first one, opened if there is none (an edited file starts all of them again) */
  private async sheet(file: string): Promise<Sheet> {
    const have = this.sheets.get(file);
    if (have && have[0].stamp !== this.stampOf(file)) this.drop(file);
    const now = this.sheets.get(file);
    if (now) { now[0].used = ++this.tick; return now[0]; }
    return this.add(file);
  }

  /** the page that can take a frame soonest: an idle one, a new one while there are fewer than the pool's size, else the one with the shortest line. It is taken (busy) at once: requests asked together must not all find the same page idle */
  private async worker(file: string): Promise<Sheet> {
    const first = await this.sheet(file);
    const all = this.sheets.get(file) ?? [first];
    let pick = all.find((s) => s.busy === 0);
    if (!pick && all.length < pool()) {
      // (opened while the others work: the requests that find them all busy wait on the pages that exist, not on the new one)
      void this.add(file).catch(() => undefined);
    }
    pick ??= all.reduce((a, b) => (b.busy < a.busy ? b : a));
    pick.busy++;
    return pick;
  }

  private add(file: string): Promise<Sheet> {
    const slot = this.sheets.get(file)?.length ?? 0;
    const key = `${file}#${slot}`;
    let p = this.opening.get(key);
    if (!p) {
      p = this.open(file, slot).then((n) => {
        const list = this.sheets.get(file) ?? [];
        list.push(n);
        this.sheets.set(file, list);
        // the least recently used animations go when there are too many, but not one that is at work
        const idle = [...this.sheets.entries()].filter(([f, l]) => f !== file && l.every((x) => !x.busy))
          .map(([f, l]) => ({ f, used: Math.max(...l.map((x) => x.used)) })).sort((a, b) => a.used - b.used);
        while (this.sheets.size > MAX_FILES && idle.length) this.drop(idle.shift()!.f);
        return n;
      }).finally(() => this.opening.delete(key));
      this.opening.set(key, p);
    }
    return p;
  }

  /** forget the pages of an animation; each closes once the frames asked of it are taken */
  private drop(file: string) {
    const list = this.sheets.get(file) ?? [];
    this.sheets.delete(file);
    for (const s of list) void (async () => {
      do await new Promise((r) => setTimeout(r, 50)); while (s.busy);
      await s.page.context().close().catch(() => undefined);
    })();
  }

  /** what the animation says it is (size, frame rate, length); throws what is wrong with the file */
  async info(file: string): Promise<HtmlInfo> {
    const known = this.infos.get(file);
    if (known && known.stamp === this.stampOf(file)) return { ...known.info, errors: [...known.info.errors] };
    this.touch();
    const s = await this.sheet(file);
    return { ...s.info, errors: [...s.errors] };
  }

  /** the picture (PNG, transparent where the page is) of a rectangle of the page at second `t` */
  async frame(file: string, r: FrameReq): Promise<Buffer> {
    this.touch();
    const s = await this.worker(file);
    const run = s.queue.then(async () => {
      const { width: W, height: H } = s.info;
      // the part of the page that is asked for (what lies outside it is the caller's to leave empty)
      const x = Math.max(0, r.x), y = Math.max(0, r.y);
      const w = Math.min(W, r.x + r.w) - x, h = Math.min(H, r.y + r.h) - y;
      if (!(w > 0.01 && h > 0.01)) throw new Error('the rectangle is outside the page');
      const dpr = Math.max(0.05, Math.min(16, r.dpr));
      const most = maxSide();
      if (w * dpr > most || h * dpr > most) throw new Error(`${Math.round(w * dpr)}×${Math.round(h * dpr)} px is more than ${most} on a side: lower the density or take a smaller rectangle (Settings → Machine → Performance)`);
      await this.layout(s, W, H, dpr);
      await s.page.evaluate(([t, p]: [number, Record<string, string>]) => (window as any).mv.seek(t, p, true), [r.t, r.params ?? {}] as [number, Record<string, string>]);
      const shot = await s.cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, fromSurface: true, captureBeyondViewport: false, clip: { x, y, width: w, height: h, scale: 1 } });
      return Buffer.from(shot.data, 'base64');
    });
    s.queue = run.catch(() => undefined);
    return run.finally(() => { s.busy--; });
  }
}
