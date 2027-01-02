// Settings → General: Interface, Keyboard (planned), New projects.
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { resetTips, resetViewState } from '../viewReset';
import { Fields, Stub } from './Fields';

export const InterfacePage: React.FC = () => (
  <>
    <Fields page="general-interface" />
    <div className="sf">
      <section>
        <h4>Start over</h4>
        <TipsRow />
        <ViewRow />
      </section>
    </div>
  </>
);

const TipsRow: React.FC = () => {
  const [done, setDone] = useState<number | null>(null);
  return (
    <div className="sf-row">
      <label className="sf-label">Tips</label>
      <div className="sf-ctl">
        <button onClick={() => setDone(resetTips())}><L.Lightbulb /> Show tips again</button>
        {done !== null ? <span className="dim">{done ? 'each shows the next time its tool is used' : 'none were hidden'}</span> : null}
      </div>
      <div className="sf-help dim">The how-to notes that show the first time a tool is used, and go once closed.</div>
    </div>
  );
};

/** two clicks: the first arms it for a few seconds, the second clears (no browser dialog) */
const ViewRow: React.FC = () => {
  const [state, setState] = useState<'idle' | 'armed' | 'done'>('idle');
  useEffect(() => {
    if (state !== 'armed') return;
    const t = setTimeout(() => setState('idle'), 4000);
    return () => clearTimeout(t);
  }, [state]);
  // reload without the URL's view fragment (it would bring the view back)
  const reload = () => location.replace(location.pathname + location.search);
  return (
    <div className="sf-row">
      <label className="sf-label">View state</label>
      <div className="sf-ctl">
        {state === 'done'
          ? <><span className="dim">Cleared. It shows after a reload.</span> <button onClick={reload}><L.RefreshCw /> Reload now</button></>
          : <button className={`vc-confirm ${state === 'armed' ? 'armed' : ''}`} onClick={() => { if (state === 'armed') { resetViewState(); setState('done'); } else setState('armed'); }}>
            <L.LayoutDashboard /> {state === 'armed' ? 'Click again to reset' : 'Reset view state'}
          </button>}
      </div>
      <div className="sf-help dim">Panel sizes, zooms, folded and shown panels, and where each project was left, in every stage (this browser). Your work and choices stay.</div>
    </div>
  );
};

export const KeyboardPage: React.FC = () => (
  <Stub>
    One keymap for every shortcut, changeable here and shown in Help → Shortcuts. Until then the keys are fixed: see the
    shortcuts list (<L.Keyboard className="inl" /> in the top bar).
  </Stub>
);

export const NewProjectPage: React.FC = () => (
  <>
    <p className="dim">What a project starts with when it is made. A project’s own size and frame rate are set in its inspector (the project panel).</p>
    <Fields page="general-new" />
  </>
);
