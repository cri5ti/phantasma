// The Plan stage: boards (side panel) · canvas · inspector, and the blocking timeline underneath.
// Spec: design/plan.md
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { boardExists, boardsOf, MAIN } from '../../core/plan';
import { Splitter, usePersistedSize } from '../Resizer';
import { useStore } from '../store';
import { AIPanel } from './AIPanel';
import { PlanCanvas } from './Canvas';
import { PlanInspector } from './Inspector';
import { PlanSide } from './Side';
import { pl, usePlan } from './state';
import { PlanTimeline } from './Timeline';

export const PlanScreen: React.FC = () => {
  const board = usePlan((s) => s.board);
  const side = usePlan((s) => s.side);
  const insp = usePlan((s) => s.inspector);
  const ai = usePlan((s) => s.ai);
  const tl = usePlan((s) => s.timeline);
  const toast = usePlan((s) => s.toast);
  const exists = useStore((s) => boardExists(s.project, board));
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [sideW, setSideW] = usePersistedSize('plan.side', () => 210);
  const [inspW, setInspW] = usePersistedSize('plan.insp', () => 310);
  const [aiW, setAiW] = usePersistedSize('plan.ai', () => 340);
  const [tlH, setTlH] = usePersistedSize('plan.tl', () => 250);
  useEffect(() => { if (!exists) pl.open(MAIN); }, [exists]);
  const id = exists ? board : MAIN;

  // the stage owns its keys; undo / redo and history stay global (the canvas and timeline handle their own)
  return (
    <div className="planscreen">
      <div className="plan-head" ref={setSlot} />
      <div className="plan-body">
        {side ? <><div className="plan-col" style={{ width: sideW }}><PlanSide /></div><Splitter dir="x" size={sideW} min={150} max={() => 420} sign={1} onSize={setSideW} /></> : null}
        <div className="plan-main">
          <div className="plan-canvas-wrap"><PlanCanvas key={id} boardId={id} slot={slot} trail={(
            <span className="panel-toggles">
              <button className={side ? 'on' : ''} onClick={() => pl.set({ side: !side })} title="boards and tags"><L.PanelLeft /></button>
              <button className={tl ? 'on' : ''} onClick={() => pl.set({ timeline: !tl })} title="the blocking timeline"><L.CalendarRange /></button>
              <button className={ai ? 'on' : ''} onClick={() => pl.set({ ai: !ai })} title="AI: ideas (your language model) and images (local model)"><L.Sparkles /></button>
              <button className={insp ? 'on' : ''} onClick={() => pl.set({ inspector: !insp })} title="the selected card in full"><L.PanelRight /></button>
            </span>
          )} /></div>
          {tl ? <><Splitter dir="y" size={tlH} min={120} max={() => Math.max(160, window.innerHeight - 260)} sign={-1} onSize={setTlH} /><div className="plan-tl-wrap" style={{ height: tlH }}><PlanTimeline boardId={id} /></div></> : null}
        </div>
        {ai ? <><Splitter dir="x" size={aiW} min={260} max={() => 620} sign={-1} onSize={setAiW} /><div className="plan-col" style={{ width: aiW }}><AIPanel /></div></> : null}
        {insp ? <><Splitter dir="x" size={inspW} min={240} max={() => 560} sign={-1} onSize={setInspW} /><div className="plan-col" style={{ width: inspW }}><PlanInspector boardId={id} /></div></> : null}
      </div>
      {toast ? <div className="plan-toast">{toast}</div> : null}
    </div>
  );
};
