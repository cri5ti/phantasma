// "＋ Generator" menu in the timeline toolbar (footage and compositions come from the Media panel).
import * as L from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { newGenLayer } from '../core/project';
import type { Layer } from '../core/types';
import { getGen, GENERATORS } from '../gen/registry';
import { loadScene, SCENE_PREFIX } from '../gen/scene';
import { loadRig, RIG_PREFIX } from '../gen/rig';
import { fmtTime, store, tempoNow } from './store';
import { placeClip } from './tracks';

/** Default span for a new generator: the tempo section under the playhead (MV-friendly), else 8 s. */
function defaultSpan(): [number, number] {
  const t = store.time;
  const dur = store.duration;
  const s = tempoNow().sections.find((x) => t >= x.start && t < x.end);
  return s ? [Math.max(0, s.start), Math.min(dur, s.end)] : [t, Math.min(dur, t + 8)];
}

/** on the targeted / selected clip's track when it has room there, else on a new track above it */
const insert = (l: Layer) => placeClip(l);

export function useClickOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);
  return ref;
}

/** Scene files in <project>/scenes — listed when the generator menu opens. */
const ScenesList: React.FC<{ onPick: (file: string) => void }> = ({ onPick }) => {
  const [files, setFiles] = useState<string[] | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const refresh = () => fetch('/api/scenes').then((r) => r.json()).then((j) => setFiles(j.files ?? []));
  useEffect(() => { refresh(); }, []);
  const create = async () => {
    setErr('');
    const r = await fetch('/api/scenes', { method: 'POST', body: JSON.stringify({ name }) });
    const j = await r.json();
    if (!r.ok) return setErr(j.error ?? 'failed');
    setName('');
    onPick(j.file);
  };
  return (
    <div>
      <div className="cat" title="GLSL scene files in the project's scenes/ folder — edit them in your code editor, they reload on save">Scenes</div>
      {files === null ? <div className="hint">…</div> : files.map((f) => (
        <button key={f} onClick={() => onPick(f)} title={f}>{f.replace(/^scenes\//, '')}</button>
      ))}
      <div className="new-scene">
        <input placeholder="new scene name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name && create()} />
        <button disabled={!name} onClick={create}><L.Plus /></button>
      </div>
      {err ? <div className="hint err">{err}</div> : null}
    </div>
  );
};

/** Skeleton rigs in <project>/rigs (*.rig.json) — listed when the generator menu opens. */
const RigsList: React.FC<{ onPick: (file: string) => void }> = ({ onPick }) => {
  const [files, setFiles] = useState<string[] | null>(null);
  useEffect(() => { fetch('/api/rigs').then((r) => r.json()).then((j) => setFiles(j.files ?? [])).catch(() => setFiles([])); }, []);
  return (
    <div>
      <div className="cat" title="cut-out characters: rig JSON files in the project's rigs/ folder (sprite parts on a bone hierarchy) — they reload on save">Skeletons</div>
      {files === null ? <div className="hint">…</div> : files.length ? files.map((f) => (
        <button key={f} onClick={() => onPick(f)} title={f}>{f.replace(/^rigs\//, '').replace(/\.rig\.json$/i, '')}</button>
      )) : <div className="hint">no rigs/*.rig.json in the project</div>}
    </div>
  );
};

const CATS: [string, string][] = [['deform', 'Deform'], ['visualizer', 'Visualizers'], ['shader', 'Shaders'], ['particles', 'Particles'], ['text', 'Text'], ['shape', 'Shapes'], ['fill', 'Fills']];

export const AddMenu: React.FC = () => {
  const [open, setOpen] = useState<'gen' | null>(null);
  const ref = useClickOutside(!!open, () => setOpen(null));
  const [a, b] = open ? defaultSpan() : [0, 0];
  // keep the popover inside the window: cap its height to the room above and shift it left if it would overflow right
  const popRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pop = popRef.current, host = ref.current;
    if (!pop || !host) return;
    pop.style.left = '0px';
    pop.style.maxHeight = `${Math.max(120, host.getBoundingClientRect().bottom - 30 - 8)}px`;
    const r = pop.getBoundingClientRect();
    const shift = Math.min(0, window.innerWidth - 8 - r.right);
    pop.style.left = `${Math.max(shift, 8 - host.getBoundingClientRect().left)}px`;
  }, [open]);
  return (
    <div className="addmenu" ref={ref}>
      <button onClick={() => setOpen(open === 'gen' ? null : 'gen')} title="add a generator at the playhead (footage + compositions: drag from the Media panel)"><L.Plus /> Generator</button>
      {open ? <span className="dim span">→ {fmtTime(a)}–{fmtTime(b)}</span> : null}
      {open === 'gen' ? (
        <div className="popover gen-list" ref={popRef}>
          <ScenesList onPick={async (file) => {
            await loadScene(file); // so the layer gets the scene's name + param defaults
            const id = SCENE_PREFIX + file;
            insert(newGenLayer(id, a, b, getGen(id)?.name));
            setOpen(null);
          }} />
          <RigsList onPick={async (file) => {
            await loadRig(file); // so the layer gets the rig's name + bone param defaults
            const id = RIG_PREFIX + file;
            insert(newGenLayer(id, a, b, getGen(id)?.name));
            setOpen(null);
          }} />
          {CATS.map(([cat, title]) => (
            <div key={cat}>
              <div className="cat">{title}</div>
              {GENERATORS.filter((g) => g.category === cat).flatMap((g) => [
                <button key={g.id} onClick={() => { insert(newGenLayer(g.id, a, b)); setOpen(null); }}>{g.name}</button>,
                // generators with presets list them right here (e.g. Particles · Rain)
                ...Object.keys(g.presets ?? {}).map((name) => (
                  <button key={`${g.id}:${name}`} className="preset" onClick={() => {
                    const l = newGenLayer(g.id, a, b, `${g.name} · ${name}`);
                    l.params = { ...l.params, ...(g.presets![name] as any) };
                    insert(l);
                    setOpen(null);
                  }}>· {name}</button>
                )),
              ])}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
};
