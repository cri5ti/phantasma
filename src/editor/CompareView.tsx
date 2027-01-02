// The left half of the player while two frames are compared: the marker's frame, next to the playhead's. It moves and zooms
// with the player, and is drawn again when an edit changes it.
import * as L from 'lucide-react';
import React, { useEffect, useRef } from 'react';
import { compareAt, compareFrame, setCompare, shot, shotDrawn, swapCompare } from './compare';
import { frameKey, getPlayer, sceneProject, subscribeCache } from './previewCache';
import { fmtTime, outNow, store, useStore, useTime } from './store';
import { startDrag } from './Resizer';
import { AreaButton, AreaCircles, AreaStrip } from './AreaOverlay';
import { areasOn } from './areaMatch';

const Now: React.FC = () => <span className="cmp-tag now" title="the frame at the playhead">{fmtTime(useTime())}</span>;

export const CompareView: React.FC<{ zoomRef: React.RefObject<HTMLDivElement | null>; zoom: number }> = ({ zoomRef, zoom }) => {
  const t = useStore(compareAt), areas = useStore(areasOn);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const p = getPlayer();
    let done: unknown = null, wanted: unknown = null, working = false, gone = false, late = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // what the frame is made of: its cache key, or the project itself where frames aren't cached (an isolated clip)
    const look = () => {
      const s = store.state, f = compareFrame(s);
      if (f === null) return null;
      const k = frameKey(s, f);
      return { f, id: k ? k.key : sceneProject(s.project), at: k ? '' : `${f} ${s.isolate} ${!!s.keyView}` };
    };
    const same = (a: any, b: any) => !!a && !!b && a.id === b.id && a.at === b.at;
    const work = async () => {
      if (working) return;
      working = true;
      try {
        for (;;) {
          const want = look();
          if (gone || !want || same(want, done)) break;
          const m = await p.picture(want.f);
          const cv = canvas.current;
          if (gone || !cv) { m?.done(); break; }
          if (!m) { done = want; break; }
          let ok = m.complete;
          try {
            if (cv.width !== m.bmp.width || cv.height !== m.bmp.height) { cv.width = m.bmp.width; cv.height = m.bmp.height; }
            cv.getContext('2d', { alpha: false })!.drawImage(m.bmp, 0, 0);
          } catch { ok = false; } // let go of by the cache meanwhile
          m.done();
          shotDrawn();
          // drawn while its footage was still coming (or a seek stopped it): again in a moment, a few times at most
          if (!ok && late++ < 6) { timer = setTimeout(() => void work(), 250); break; }
          late = 0;
          done = want;
        }
      } finally { working = false; }
    };
    const check = () => {
      const now = look();
      if (same(now, wanted) || same(now, done)) return;
      wanted = now; late = 0;
      void work();
    };
    shot.canvas = canvas.current;
    void work();
    const off = [store.subscribe(check), subscribeCache(check)];
    return () => { gone = true; clearTimeout(timer); off.forEach((f) => f()); shot.canvas = null; shotDrawn(); };
  }, []);
  return (
    <>
      <div className="pv-ref">
        <div className="pv-zoom" ref={zoomRef}><canvas ref={canvas} className="pv-canvas ref" /><AreaCircles side="ref" zoom={zoom} /></div>
        <span className="cmp-tag" title="the frame at the blue marker on the timeline">{fmtTime(t ?? 0)}</span>
      </div>
      <div className="cmp-btns">
        <AreaButton />
        <button onClick={swapCompare} title="swap the playhead and the marker (Shift+X)"><L.ArrowLeftRight /></button>
        <button onClick={() => setCompare(null)} title="close the comparison (X)"><L.X /></button>
      </div>
      <Now />
      {areas ? <AreaStrip /> : null}
    </>
  );
};

/** the marker on the timeline; `grip`: its flag in the ruler, which drags it */
export const CompareMark: React.FC<{ zoom: number; scroll: number; height: number | string; grip?: boolean; snap?: (t: number, alt: boolean) => number }> = ({ zoom, scroll, height, grip, snap }) => {
  const t = useStore(compareAt);
  if (t === null) return null;
  const x = (t - scroll) * zoom;
  if (x < -12) return null;
  const drag = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    startDrag(e, 'x', (d) => {
      const to = Math.max(0, t + d / zoom), fps = outNow().fps;
      setCompare(Math.round((snap ? snap(to, false) : to) * fps) / fps);
    }, () => undefined);
  };
  return (
    <div className="cmp-mark" style={{ height, transform: `translateX(${x}px)` }}>
      {grip ? <i onMouseDown={drag} onDoubleClick={(e) => { e.stopPropagation(); swapCompare(); }} title={`the frame to compare with · ${fmtTime(t)}\ndrag: another frame · double-click: swap with the playhead (Shift+X)`} /> : null}
    </div>
  );
};
