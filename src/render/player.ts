// The editor's preview player: shows frames drawn by the engine (or kept in the frame cache) on a canvas, and plays
// them along with the song.
//   paused   a seek asks for one frame; the newest request wins and only whole frames are ever shown
//   playing  the song's clock says which frame is due; frames are made ahead (from the cache, or drawn) and the
//            newest ready one is shown each display refresh. Two ways to keep up (mode):
//              drop    a frame that can't be made in time is skipped, the sound never waits
//              buffer  every frame is shown: while it plays, frames keep being made up to the ahead length in front of
//                      the playhead (from the cache, or drawn), so a timeline that draws about as fast as it plays never
//                      stops; where drawing falls behind and the frame due isn't ready, the song stops while the next
//                      seconds are drawn, then plays on from there
//   idle     the background fill renders upcoming frames into the cache (when switched on)
// It speaks the small part of the old Remotion player API the editor uses (play, pause, toggle, seekTo,
// getCurrentFrame, isPlaying, fullscreen, frameupdate / seeked / play / pause events): window.__player.
import { Engine, type Scene } from './engine';
import type { FrameCache } from './frameCache';
import { SongPlayer } from './song';
import { SETTINGS } from '../core/settings';

export interface PlayerHost {
  /** the cache key of frame f, or null when it can't be cached (a key view, an isolated clip) */
  keyOf(f: number): { key: string; persist: boolean } | null;
  /** the song to play and the song second the composition's 0 is at (a comp plays from its audition point) */
  song(): { url: string; offset: number };
  /** video clips' own sound to play along (song seconds), and how to decode what a stretch plays */
  sounds?(): { segs: import('../core/clipSound').SoundSeg[]; load: (s: import('../core/clipSound').SoundSeg) => Promise<AudioBuffer | null>; /** the tempo effects on audio tracks sync to */ bpm?: number };
  /** the playhead moved */
  onTime(f: number): void;
  onPlaying(p: boolean): void;
  /** a frame couldn't be drawn (shown in the preview's corner) */
  onProblem?(msg: string | null): void;
  /** buffer mode: making the next frames before playing on (null: playing / stopped) */
  onBuffer?(s: { done: number; total: number } | null): void;
}

export interface PlayerTiming {
  fps: number;
  /** frames in the composition */
  total: number;
  /** A/B range: first and last frame played (inclusive) */
  inFrame?: number;
  outFrame?: number;
  loop: boolean;
}

/** shown: another picture is on the canvas (a new frame, or the same one drawn again after an edit) */
type Ev = 'frameupdate' | 'seeked' | 'play' | 'pause' | 'ended' | 'shown';
type Listener = (e: { detail: { frame: number } }) => void;

interface Made { bmp: ImageBitmap; own: boolean; complete: boolean }

/** frames made ahead of the clock while playing */
const AHEAD = 5;

export class Player {
  readonly engine: Engine;
  readonly song = new SongPlayer();
  private view: HTMLCanvasElement | null = null;
  private g: CanvasRenderingContext2D | null = null;
  private timing: PlayerTiming = { fps: 30, total: 1, loop: false };
  /** the frame on screen (and the playhead) */
  frame = 0;
  playing = false;
  private shown = -1;
  private listeners = new Map<Ev, Set<Listener>>();
  // paused: the frame asked for
  private want: number | null = null;
  private pumping = false;
  // playing
  private run = 0;
  private ready = new Map<number, Made>();
  private nextMake = 0;
  private raf = 0;
  private offset = 0;
  /** the frame the clock (re)started at */
  private startFrame = 0;
  /** buffer mode: the song waits while frames from..until are made */
  private stalled: { from: number; until: number } | null = null;
  /** frames that couldn't be drawn this play (buffer mode doesn't wait for them) */
  private failed = new Set<number>();
  // (the editor sets these from Settings → Playback & render → Preview & cache)
  /** how playback keeps up: skip late frames, or wait for them */
  mode: 'drop' | 'buffer' = SETTINGS['play.mode'].def;
  /** buffer mode: seconds made ahead before playing on */
  bufferSecs = SETTINGS['play.bufferSecs'].def;
  // background fill
  private fillJob = 0;
  private filling = false;
  fullscreenEl: HTMLElement | null = null;
  /** frames drawn per second while playing (the preview's speed readout) */
  stats = { made: 0, dropped: 0 };

  constructor(readonly cache: FrameCache | null, readonly host: PlayerHost, engine?: Engine) {
    this.engine = engine ?? new Engine();
  }

  /** the canvas frames are shown on (a stage that borrows the player gives it back with `attach`) */
  get canvas() { return this.view; }

  attach(view: HTMLCanvasElement | null) {
    this.view = view;
    this.g = view?.getContext('2d', { alpha: false }) ?? null;
    this.shown = -1;
    if (view && !this.playing) this.request(this.frame);
  }

  setScene(s: Scene) {
    this.engine.setScene(s);
    this.fillJob++;
    if (this.playing) {
      // what is made ahead is from before the change
      this.dropReady();
      this.nextMake = this.stalled ? this.stalled.from : this.clockFrame();
    } else this.request(this.frame);
  }

  setTiming(t: PlayerTiming) {
    this.timing = t;
    if (this.frame > t.total - 1) this.seekTo(t.total - 1);
  }

  // ---- the Remotion-player-like surface --------------------------------------------------------------------------

  addEventListener(type: Ev, fn: Listener) {
    let s = this.listeners.get(type);
    if (!s) this.listeners.set(type, (s = new Set()));
    s.add(fn);
  }
  removeEventListener(type: Ev, fn: Listener) { this.listeners.get(type)?.delete(fn); }
  private emit(type: Ev) {
    const e = { detail: { frame: this.frame } };
    this.listeners.get(type)?.forEach((f) => f(e));
  }

  /** the frame on the canvas (behind `frame` while it is being drawn) */
  get shownFrame() { return this.shown; }
  /** a frame asked for is still being drawn */
  get busy() { return this.pumping || this.want !== null; }

  getCurrentFrame() { return this.frame; }
  isPlaying() { return this.playing; }
  toggle() { if (this.playing) this.pause(); else this.play(); }

  isFullscreen() { return !!document.fullscreenElement && document.fullscreenElement === this.fullscreenEl; }
  requestFullscreen() { this.fullscreenEl?.requestFullscreen().catch(() => undefined); }
  exitFullscreen() { if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined); }

  private range() {
    const t = this.timing;
    const a = Math.max(0, Math.min(t.total - 1, t.inFrame ?? 0));
    const b = Math.max(a, Math.min(t.total - 1, t.outFrame ?? t.total - 1));
    return { a, b };
  }

  seekTo(f: number) {
    f = Math.max(0, Math.min(this.timing.total - 1, Math.round(f)));
    this.frame = f;
    this.host.onTime(f);
    this.fillJob++;
    if (this.playing) {
      this.startAt(f);
    } else {
      // decoding what an earlier seek asked for is no use now
      if (this.want !== null) this.engine.frames.cancel();
      this.request(f);
    }
    this.emit('seeked');
  }

  play() {
    if (this.playing) return;
    const { a, b } = this.range();
    let f = this.frame;
    if (f >= b || f < a) f = a;
    this.playing = true;
    this.fillJob++;
    this.want = null;
    this.host.onPlaying(true);
    this.startAt(f);
    this.emit('play');
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    this.run++;
    cancelAnimationFrame(this.raf);
    this.song.stop();
    this.dropReady();
    if (this.cache) this.cache.holdWrites = false;
    if (this.stalled) { this.stalled = null; this.host.onBuffer?.(null); }
    this.frame = Math.max(0, this.shown);
    this.host.onPlaying(false);
    this.host.onTime(this.frame);
    this.emit('pause');
  }

  // ---- making frames ---------------------------------------------------------------------------------------------

  /** frame f as a picture: from the cache, or drawn (and then cached) */
  private async make(f: number, keep = true): Promise<Made | null> {
    const k = this.host.keyOf(f);
    if (k && this.cache) {
      const hit = this.cache.get(k.key) ?? (keep && this.cache.has(k.key) ? await this.cache.fetch(k.key) : null);
      if (hit) return { bmp: hit, own: false, complete: true };
      const own = keep ? null : await this.cache.peek(k.key);
      if (own) return { bmp: own, own: true, complete: true };
    }
    let bmp: ImageBitmap, complete: boolean;
    try {
      const r = await this.engine.render(f, (c, ok) => ({ p: createImageBitmap(c), ok }));
      bmp = await r.p;
      complete = r.ok;
      // footage that can't be read at all is worth saying; one that is just late isn't
      const broken = this.engine.missing.filter((m) => !/^no frame at /.test(m));
      this.host.onProblem?.(broken.length ? broken[0] : null);
    } catch (e) {
      this.host.onProblem?.(String((e as Error)?.message ?? e));
      return null;
    }
    // (a frame drawn without something that wasn't loaded in time is shown, never kept)
    if (k && this.cache && complete && keep) {
      this.cache.put(k.key, bmp, k.persist);
      return { bmp, own: false, complete };
    }
    return { bmp, own: true, complete };
  }

  /** any frame of the composition as a picture, without showing it. Draw it at once, then call `done`. `complete` false: footage was missing.
   *  `keep` false: for a look at many frames, which must not push the ones being played out of the cache */
  async picture(f: number, keep = true): Promise<{ bmp: ImageBitmap; complete: boolean; done: () => void } | null> {
    const m = await this.make(Math.max(0, Math.min(this.timing.total - 1, Math.round(f))), keep);
    return m && { bmp: m.bmp, complete: m.complete, done: () => { if (m.own) m.bmp.close(); } };
  }

  private show(m: Made, f: number) {
    const v = this.view, g = this.g;
    if (!v || !g) return;
    try {
      if (v.width !== m.bmp.width || v.height !== m.bmp.height) { v.width = m.bmp.width; v.height = m.bmp.height; }
      g.drawImage(m.bmp, 0, 0);
      this.shown = f;
    } catch { return; /* closed meanwhile (cache eviction): the next frame comes along */ }
    this.emit('shown');
  }

  /** paused: show frame f once it is whole (the newest request wins) */
  private request(f: number) {
    this.want = f;
    if (!this.pumping) void this.pump();
  }

  private retries = { f: -1, n: 0 };
  private async pump() {
    this.pumping = true;
    try {
      while (this.want !== null && !this.playing) {
        const f = this.want;
        this.want = null;
        const m = await this.make(f);
        if (m && !this.playing) this.show(m, f);
        if (m?.own) m.bmp.close();
        // drawn without footage that was still decoding: again once it is there (a few times at most)
        if (m && !m.complete && this.want === null && !this.playing) {
          if (this.retries.f !== f) this.retries = { f, n: 0 };
          if (++this.retries.n <= 3) setTimeout(() => { if (this.want === null && !this.playing && this.frame === f) this.request(f); }, 250);
        }
      }
    } finally {
      this.pumping = false;
    }
    if (!this.playing) this.idle();
  }

  // ---- playing ---------------------------------------------------------------------------------------------------

  private clockFrame() {
    return Math.floor((this.song.time() - this.offset) * this.timing.fps + 1e-6);
  }

  private dropReady() {
    for (const m of this.ready.values()) if (m.own) m.bmp.close();
    this.ready.clear();
  }

  /** (re)start playing at frame f: the song from there, frames made from there */
  private startAt(f: number) {
    this.dropReady();
    this.engine.frames.cancel();
    const s = this.host.song();
    this.offset = s.offset;
    this.song.setSong(s.url);
    const snd = this.host.sounds?.();
    if (snd) this.song.setSounds(snd.segs, snd.load, snd.bpm);
    this.shown = -1;
    this.frame = f;
    this.failed.clear();
    this.go(f, this.mode === 'buffer' && !this.inMemory(f, this.bufferLen(f)));
  }

  /** run the clock and the frame maker from frame f; `buffer`: the next seconds are made first while the song waits */
  private go(f: number, buffer: boolean) {
    this.run++;
    const run = this.run;
    cancelAnimationFrame(this.raf);
    this.nextMake = f;
    this.startFrame = f;
    // (frames wait to be written while the picture plays; buffering or paused, they're written)
    if (this.cache) this.cache.holdWrites = !buffer;
    if (buffer) {
      this.song.stop();
      this.stalled = { from: f, until: f + this.bufferLen(f) - 1 };
      this.host.onBuffer?.({ done: 0, total: this.stalled.until - f + 1 });
    } else {
      if (this.stalled) { this.stalled = null; this.host.onBuffer?.(null); }
      this.song.play(f / this.timing.fps + this.offset);
    }
    void this.produce(run);
    const tick = () => {
      if (run !== this.run || !this.playing) return;
      this.tick();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** buffer mode: frames made ahead (the seconds asked for, as many as fit in half the cache's memory, not past B) */
  private bufferLen(f: number) {
    const fps = this.timing.fps;
    const px = (this.view?.width || 960) * (this.view?.height || 540) * 4;
    const fit = this.cache ? Math.floor((this.cache.budget * 0.5) / px) : 2 * fps;
    const n = Math.max(1, Math.min(Math.round(this.bufferSecs * fps), fit));
    return Math.max(1, Math.min(n, this.range().b - f + 1));
  }

  /** are frames f… f+n-1 all in memory (or made already)? */
  private inMemory(f: number, n: number) {
    for (let i = f; i < f + n; i++) {
      if (this.ready.has(i)) continue;
      const k = this.host.keyOf(i);
      if (!k || !this.cache?.inMemory(k.key)) return false;
    }
    return true;
  }

  private tick() {
    const { a, b } = this.range();
    // (buffering: the clock waits)
    if (this.stalled) return;
    const target = this.clockFrame();
    if (target > b) {
      if (this.timing.loop) { this.startAt(a); return; }
      // the end: the last frame stays
      const last = this.ready.get(b);
      if (last) this.show(last, b);
      this.pause();
      this.frame = b;
      this.host.onTime(b);
      this.emit('ended');
      return;
    }
    if (this.mode === 'buffer') {
      // no frame is skipped: the one after the one on screen not ready when it is due → wait for the next seconds
      let next = this.shown < 0 ? this.startFrame : this.shown + 1;
      while (this.failed.has(next)) next++;
      if (next <= target && !this.ready.has(next)) { this.go(next, true); return; }
    }
    let best = -1;
    for (const f of this.ready.keys()) if (f <= target && f > best) best = f;
    if (best >= 0 && best !== this.shown) {
      this.show(this.ready.get(best)!, best);
      this.frame = best;
      this.host.onTime(best);
      this.emit('frameupdate');
    }
    for (const [f, m] of this.ready) if (f < best) { if (m.own) m.bmp.close(); this.ready.delete(f); }
  }

  private async produce(run: number) {
    const { b } = this.range();
    while (run === this.run && this.playing) {
      const st = this.stalled;
      const buffer = this.mode === 'buffer';
      const target = st ? st.from : this.clockFrame();
      if (!buffer && this.nextMake < target) { this.stats.dropped += target - this.nextMake; this.nextMake = target; }
      const f = this.nextMake;
      // buffered enough: play on
      if (st && (f > st.until || f > b)) { this.go(st.from, false); return; }
      if (f > b) { await sleep(10); continue; }
      if (!st && f - target > (buffer ? this.bufferLen(target) : AHEAD)) { await sleep(Math.max(4, 1000 / this.timing.fps / 2)); continue; }
      if (this.ready.has(f)) { this.nextMake = f + 1; continue; }
      // (buffer mode, playing: frames are drawn ahead too, up to the ahead length; the playhead reaching one that isn't ready
      // stops to draw the next seconds — tick)
      const drawn = buffer && !st && !this.cachedOrNull(f);
      // decoding runs ahead of drawing
      for (let k = 1; k <= 2 && f + k <= b; k++) if (!this.cachedOrNull(f + k)) this.engine.prefetch(f + k);
      const m = await this.make(f);
      if (run !== this.run) { if (m?.own) m.bmp.close(); return; }
      if (m) { this.ready.set(f, m); this.stats.made++; } else this.failed.add(f);
      this.nextMake = f + 1;
      if (st) this.host.onBuffer?.({ done: f - st.from + 1, total: st.until - st.from + 1 });
      // (a frame drawn while playing: the display gets its turn before the next one)
      else if (drawn) await sleep(0);
    }
  }

  private cachedOrNull(f: number) {
    const k = this.host.keyOf(f);
    return !!(k && this.cache?.has(k.key));
  }

  // ---- the background fill -----------------------------------------------------------------------------------------

  /** frames to fill the cache with when idle (in order); called again when it changes */
  fillFrames: (() => number[]) | null = null;
  /** the fill's progress (the view panel's status) */
  onFill: ((s: { done: number; total: number } | null) => void) | null = null;

  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  /** schedule a fill once things are quiet */
  idle(ms = 600) {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { this.idleTimer = null; void this.fill(); }, ms);
  }

  private async fill() {
    if (this.filling || this.playing || this.pumping || !this.cache || !this.fillFrames) return;
    const job = ++this.fillJob;
    const frames = this.fillFrames().filter((f) => { const k = this.host.keyOf(f); return k && !this.cache!.has(k.key); });
    if (!frames.length) { this.onFill?.(null); return; }
    this.filling = true;
    let done = 0;
    try {
      for (const f of frames) {
        if (job !== this.fillJob || this.playing || this.want !== null) break;
        const k = this.host.keyOf(f);
        if (k && !this.cache.has(k.key)) {
          for (let x = 1; x <= 2; x++) this.engine.prefetch(f + x);
          const r = await this.engine.render(f, (c, ok) => (ok ? createImageBitmap(c) : null)).catch(() => null);
          const bmp = await r;
          if (bmp) this.cache.put(k.key, bmp, k.persist);
          if (job !== this.fillJob) break;
        }
        done++;
        this.onFill?.({ done, total: frames.length });
        // (the page stays responsive between frames)
        await sleep(0);
      }
    } finally {
      this.filling = false;
      this.onFill?.(null);
    }
  }

  dispose() {
    this.run++;
    this.fillJob++;
    cancelAnimationFrame(this.raf);
    this.song.dispose();
    this.dropReady();
    this.engine.dispose();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
