// Footage shown at an exact source second, whatever the clock does (time remap: speed ramps, holds, reverse). Remotion's
// trim / playbackRate props can't say that: they put the in-point on a whole project frame (losing optical-flow
// in-betweens) and only run forwards at one speed.
//   render   OffthreadVideo frozen on the (fractional) frame that is that second: exactly that source picture
//   preview  a <video> driven from here: playing along at the momentary speed where the browser can (forwards,
//            1/16×–16×), else paused and sought frame by frame (reverse, holds, crawls, scrubbing)
import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { Freeze, getRemotionEnvironment, Internals, OffthreadVideo, useBufferState, useVideoConfig } from 'remotion';

interface Props {
  src: string;
  /** source second to show */
  time: number;
  /** source seconds per second right now (preview playback) */
  rate: number;
  style: React.CSSProperties;
  onVideoFrame?: (frame: CanvasImageSource) => void;
  crossOrigin?: 'anonymous';
}

export const ExactVideo: React.FC<Props> = (p) => (getRemotionEnvironment().isRendering ? <RenderedFrame {...p} /> : <DrivenVideo {...p} />);

const RenderedFrame: React.FC<Props> = ({ src, time, style, onVideoFrame }) => {
  const { fps } = useVideoConfig();
  return (
    <Freeze frame={time * fps}>
      <OffthreadVideo src={src} muted style={style} onVideoFrame={onVideoFrame} />
    </Freeze>
  );
};

/** playback rates a <video> accepts */
const MIN_RATE = 0.0625, MAX_RATE = 16;

const DrivenVideo: React.FC<Props> = ({ src, time, rate, style, onVideoFrame, crossOrigin }) => {
  const ref = useRef<HTMLVideoElement>(null);
  const playing = Internals.usePlaying();
  const buffering = Internals.useBuffering();
  const { playbackRate } = Internals.usePlaybackRate();
  const buffer = useBufferState();
  const want = useRef({ time, rate: 0, playing: false });
  want.current = { time, rate: rate * playbackRate, playing: playing && !buffering };

  /** bring the element to what is wanted now */
  const sync = useCallback(() => {
    const v = ref.current;
    if (!v || v.readyState < 1) return;
    const w = want.current;
    const len = Number.isFinite(v.duration) ? v.duration : Infinity;
    // (a hair past the frame boundary, so a seek doesn't land on the picture before)
    const at = Math.max(0, Math.min(w.time + 0.001, len - 0.001));
    const drift = at - v.currentTime;
    if (w.playing && w.rate >= MIN_RATE && w.rate <= MAX_RATE && at < len - 0.05) {
      if (!v.seeking && Math.abs(drift) > (v.paused ? 0.02 : Math.max(0.15, w.rate * 0.15))) v.currentTime = at;
      // small drift is caught up by running a little faster / slower (the player's frame is on screen for 1/30 s or so:
      // aim for the middle of it)
      const off = drift + w.rate / 60;
      const fix = Math.abs(off) > w.rate * 0.02 ? Math.max(-0.3 * w.rate, Math.min(0.4 * w.rate, off * 2)) : 0;
      const r = Math.max(MIN_RATE, Math.min(MAX_RATE, w.rate + fix));
      if (Math.abs(v.playbackRate - r) > 0.005) v.playbackRate = r;
      if (v.paused) v.play().catch(() => null);
    } else {
      if (!v.paused) v.pause();
      // one seek at a time: the next one (to wherever we are by then) starts when this one lands
      if (!v.seeking && Math.abs(drift) > 0.002) v.currentTime = at;
    }
  }, []);

  useLayoutEffect(() => { sync(); });

  // the player waits for a clip that has nothing to show yet
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    let handle: { unblock: () => void } | null = v.readyState < 2 ? buffer.delayPlayback() : null;
    const done = () => { handle?.unblock(); handle = null; };
    const landed = () => { done(); if (!want.current.playing) sync(); };
    v.addEventListener('loadedmetadata', sync);
    v.addEventListener('loadeddata', done);
    v.addEventListener('seeked', landed);
    v.addEventListener('error', done);
    return () => {
      done();
      v.removeEventListener('loadedmetadata', sync);
      v.removeEventListener('loadeddata', done);
      v.removeEventListener('seeked', landed);
      v.removeEventListener('error', done);
    };
  }, [src]);

  // every new picture to whoever reads the frames (the keyer)
  useEffect(() => {
    const v = ref.current;
    if (!v || !onVideoFrame) return;
    let handle = 0;
    const next = () => { onVideoFrame(v); handle = v.requestVideoFrameCallback(next); };
    onVideoFrame(v);
    handle = v.requestVideoFrameCallback(next);
    return () => v.cancelVideoFrameCallback(handle);
  }, [onVideoFrame, src]);

  return <video ref={ref} src={src} muted playsInline preload="auto" disableRemotePlayback crossOrigin={crossOrigin} style={style} />;
};
