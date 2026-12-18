// Coherent scrubbing: a double buffer for the preview.
//
// A frame of the composition is many pieces that become ready at different times: every footage clip is a <video> that
// has to seek (each at its own pace), stills and masks decode, shaders / fonts load. Painted straight on the visible
// player, a scrub shows a mix of times: the text is at frame N while one clip is still at N-3 and another at N-1.
//
// So while paused, scrubbing never touches the visible player. A second player (the back buffer) is seeked to the
// frame instead, hidden; once every piece of it has landed, the two swap in one React commit. What is on screen is
// always one whole, finished frame. The back buffer works on one frame at a time (the one asked for when it started);
// the newest request waits for the next round, so the picture keeps advancing during a fast drag instead of starving.
//
// Playing doesn't use it (the front player plays alone, the back buffer is dropped), nor does fullscreen.
import type { PlayerRef } from '@remotion/player';

export type Slot = 0 | 1;

export interface FlipHost {
  player(slot: Slot): PlayerRef | null;
  /** the slot's wrapper element (the back buffer's DOM) */
  root(slot: Slot): HTMLElement | null;
  /** make this slot the visible one — synchronously, in a single commit */
  show(slot: Slot): void;
  /** render the slot (hidden) starting at `frame`; `ready()` follows once its player exists */
  mount(slot: Slot, frame: number): void;
  /** stop rendering the slot (whichever is not the visible one) */
  unmount(slot: Slot): void;
  /** the playhead moved (the timeline follows at once, the picture when it is whole) */
  time(frame: number): void;
}

/** longest a frame waits for its pieces: something that never lands (a dead stream) mustn't freeze the preview */
const PATIENCE = 1500;
/** the back buffer is dropped after this long without a scrub (it is a second copy of every clip) */
const KEEP = 4000;

const delayed = () => ((window as any).remotion_delayRenderHandles as unknown[] | undefined)?.length ?? 0;

/** does this DOM show frame `f` completely? */
function whole(root: HTMLElement, f: number, base: number): boolean {
  const mv = root.querySelector<HTMLElement>('[data-mv-frame]');
  if (!mv || mv.dataset.mvFrame !== String(f)) return false; // React hasn't rendered it yet
  for (const v of root.querySelectorAll('video')) {
    if (v.error || !(v.currentSrc || v.getAttribute('src'))) continue; // never going to show anything
    if (v.seeking || v.readyState < 2) return false;
  }
  for (const i of root.querySelectorAll('img')) if (!i.complete) return false;
  // fonts, shaders, mask pictures, the song's analysis (what was already pending before the scrub doesn't count)
  return delayed() <= base;
}

export class FrameFlip {
  front: Slot = 0;
  /** newest frame asked for that no buffer has started on */
  private want: number | null = null;
  private job: { f: number; slot: Slot; t0: number; base: number } | null = null;
  /** the back buffer is rendered (or being) */
  private backOn = false;
  private mounting = false;
  private base = 0;
  private idle = 0;

  constructor(private host: FlipHost) {}

  private get back(): Slot { return (1 - this.front) as Slot; }
  private frontPlayer() { return this.host.player(this.front); }
  /** playing, or somewhere the second player can't follow: seek the visible one */
  private direct() {
    return !!this.frontPlayer()?.isPlaying() || !!document.fullscreenElement;
  }

  /** the frame on screen (or, while one is on its way, the one asked for last) */
  latest(): number {
    return this.want ?? this.job?.f ?? this.frontPlayer()?.getCurrentFrame() ?? 0;
  }

  /** show frame `f` once it is whole */
  request(f: number) {
    const front = this.frontPlayer();
    if (!front) return;
    if (this.direct()) { this.cancel(); this.dropBack(); front.seekTo(f); return; }
    this.host.time(f);
    if (f === front.getCurrentFrame() && !this.job) { this.want = null; this.keepAlive(); return; }
    if (!this.job && !this.mounting) this.base = delayed();
    this.want = f;
    this.keepAlive();
    this.pump();
  }

  /** the visible player gets the newest frame right now (before playing, or when the buffers are given up) */
  flush() {
    const f = this.want ?? this.job?.f ?? null;
    this.cancel();
    const front = this.frontPlayer();
    if (front && f !== null && f !== front.getCurrentFrame()) front.seekTo(f);
  }

  /** playback started: the front player runs alone */
  playing() {
    this.cancel();
    this.dropBack();
  }

  /** a host calls this when the back buffer's player exists */
  ready() {
    this.mounting = false;
    this.pump();
  }

  dispose() { this.cancel(); clearTimeout(this.idle); }

  private cancel() { this.want = null; this.job = null; }

  private pump() {
    if (this.job || this.want === null) return;
    const front = this.frontPlayer();
    if (!front) return;
    const f = this.want;
    if (f === front.getCurrentFrame()) { this.want = null; return; }
    const slot = this.back;
    const p = this.host.player(slot);
    if (!p) {
      if (!this.mounting) { this.mounting = true; this.backOn = true; this.host.mount(slot, f); }
      return;
    }
    this.want = null;
    const job = (this.job = { f, slot, t0: performance.now(), base: this.base });
    if (p.getCurrentFrame() !== f) p.seekTo(f);
    let steady = 0;
    const tick = () => {
      if (this.job !== job) return; // cancelled
      const root = this.host.root(slot);
      const done = !root || performance.now() - job.t0 > PATIENCE;
      // (two quiet frames after the last piece landed: effects that redraw on 'seeked' have run by then)
      if (!done && root && whole(root, f, job.base)) steady++; else if (!done) steady = 0;
      if (done || steady >= 2) return this.land(job);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  private land(job: NonNullable<FrameFlip['job']>) {
    this.job = null;
    this.front = job.slot;
    this.host.show(job.slot); // synchronous: the old front is the back buffer from here on
    this.base = delayed();
    this.pump();
  }

  private keepAlive() {
    clearTimeout(this.idle);
    this.idle = window.setTimeout(() => { if (!this.job && this.want === null) this.dropBack(); }, KEEP);
  }

  private dropBack() {
    clearTimeout(this.idle);
    if (this.backOn) this.host.unmount(this.back);
    this.backOn = false;
    this.mounting = false;
  }
}
