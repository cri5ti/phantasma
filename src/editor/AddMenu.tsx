// "＋ Generator" dropdown in the timeline toolbar (footage and compositions come from the Media panel).
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { newGenLayer } from '../core/project';
import type { Layer } from '../core/types';
import { getGen, GENERATORS } from '../gen/registry';
import type { GenCategory } from '../gen/types';
import { loadRig, RIG_PREFIX } from '../gen/rig';
import { anchorOf, PickMenu, Popover, type PickGroup, type PickItem } from './PickMenu';
import { useShaderGroups } from './shaderFiles';
import { useScriptGroups } from './scriptFiles';
import { useHtmlGroups } from './htmlFiles';
import { fmtTime, store, tempoNow } from './store';
import { getSetting } from './settingsStore';
import { placeClip } from './tracks';

/** Default span for a new generator: the tempo section under the playhead (MV-friendly), else a set length (Settings → Stages → Edit). */
function defaultSpan(): [number, number] {
  const t = store.time;
  const dur = store.duration;
  const s = getSetting('edit.stillToSection') ? tempoNow().sections.find((x) => t >= x.start && t < x.end) : undefined;
  return s ? [Math.max(0, s.start), Math.min(dur, s.end)] : [t, Math.min(dur, t + getSetting('edit.stillSecs'))];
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

/** Skeleton rigs in <project>/rigs (*.rig.json) */
function useRigs(pick: (id: string) => void): PickGroup {
  const [files, setFiles] = useState<string[] | null>(null);
  useEffect(() => { fetch('api/rigs').then((r) => r.json()).then((j) => setFiles(j.files ?? [])).catch(() => setFiles([])); }, []);
  return {
    title: 'Skeletons', hint: 'cut-out characters: rig JSON files in the project\'s rigs/ folder (sprite parts on a bone hierarchy) — they reload on save',
    empty: files ? 'no rigs/*.rig.json' : '…',
    items: (files ?? []).map((f) => ({
      key: f, label: f.replace(/^rigs\//, '').replace(/\.rig\.json$/i, ''), hint: f,
      run: async () => { await loadRig(f); pick(RIG_PREFIX + f); }, // (loaded first: the clip gets its name and bone params)
    })),
  };
}

const GeneratorMenu: React.FC<{ span: [number, number]; done: () => void }> = ({ span: [a, b], done }) => {
  const add = (id: string, name?: string, params?: Record<string, unknown>) => {
    const l = newGenLayer(id, a, b, name ?? getGen(id)?.name);
    if (params) l.params = { ...l.params, ...(params as Layer['params']) };
    insert(l);
    done();
  };
  const cat = (title: string, c: GenCategory): PickGroup => ({
    title,
    // generators with presets list them right under (e.g. Particles · Rain)
    items: GENERATORS.filter((g) => g.category === c && !g.hidden).flatMap((g): PickItem[] => [
      { key: g.id, label: g.name, run: () => add(g.id) },
      ...Object.keys(g.presets ?? {}).map((name) => ({ key: `${g.id}:${name}`, label: name, sub: true, run: () => add(g.id, `${g.name} · ${name}`, g.presets![name]) })),
    ]),
  });
  const [library, own] = useShaderGroups('generator', 'Shaders', (id) => add(id));
  const rigs = useRigs((id) => add(id));
  const [scripts, ownScripts] = useScriptGroups((id) => add(id));
  const [pages, ownPages] = useHtmlGroups((id) => add(id));
  return (
    <PickMenu search={`Add a generator at ${fmtTime(a)}–${fmtTime(b)}…`} columns={[
      [cat('Visualizers', 'visualizer')],
      [cat('Particles', 'particles')],
      [cat('Text', 'text'), cat('Shapes', 'shape'), cat('Fills', 'fill')],
      [library, own],
      [cat('Deform', 'deform'), rigs],
      [scripts, ownScripts],
      [pages, ownPages],
    ]} />
  );
};

export const AddMenu: React.FC = () => {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <div className="addmenu">
      <button ref={button} className={open ? 'on' : ''} onClick={() => setOpen(!open)} title="add a generator at the playhead (footage + compositions: drag from the Media panel)"><L.Plus /> Generator <L.ChevronDown /></button>
      {open ? (
        <Popover anchor={anchorOf(button.current!)} opener={button.current} close={() => setOpen(false)}>
          <GeneratorMenu span={defaultSpan()} done={() => setOpen(false)} />
        </Popover>
      ) : null}
    </div>
  );
};
