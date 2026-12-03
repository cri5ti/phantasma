// Inspector → Green screen (video / image clips): switch the key on, pick the screen colour on the player, look at the
// matte, and the key's settings (comp/chromaKey.ts).
import * as L from 'lucide-react';
import React, { useEffect } from 'react';
import { KEY_PARAMS, type KeyView } from '../comp/chromaKey';
import type { Layer, ParamValue } from '../core/types';
import { editLayer } from './Inspector';
import { ParamField } from './ParamField';
import { BoolProp, PlainProp, Section } from './Props';
import { store, useStore } from './store';

const SETTINGS = KEY_PARAMS.filter((d) => d.key !== 'kOn' && d.key !== 'kColor');

export const KeyPanel: React.FC<{ layer: Layer }> = ({ layer }) => {
  const view = useStore((s) => (s.keyView?.id === layer.id ? s.keyView.view : null));
  const on = layer.params.kOn === true;
  const color = typeof layer.params.kColor === 'string' ? layer.params.kColor : String(KEY_PARAMS[1].default);
  const set = (key: string) => (v: ParamValue | undefined, merge?: string) =>
    editLayer(layer.id, (l) => {
      if (v === undefined) delete l.params[key];
      else l.params[key] = v as any;
    }, merge);
  const look = (v: KeyView['view']) => store.set({ keyView: view === v ? null : { id: layer.id, view: v } });
  // leaving the clip puts the player back to normal
  useEffect(() => () => { if (store.state.keyView?.id === layer.id) store.set({ keyView: null }); }, [layer.id]);
  return (
    <Section title="Green screen" defaultOpen={on} right={on ? <span className="tag keyed">keyed</span> : undefined}>
      <BoolProp id="p.kOn" label="Key out" search="green screen" value={on} onChange={(v) => { set('kOn')(v || undefined); if (!v) store.set({ keyView: null }); }} />
      <PlainProp id="p.kColor" label="Screen" search="colour color">
        <div className="keybox">
          <input type="color" value={color.slice(0, 7)} title="screen colour" onChange={(e) => set('kColor')(e.target.value, `${layer.id}.kColor`)} />
          <button className={view === 'pick' ? 'on' : ''} onClick={() => look('pick')} title="click the screen on the player to take its colour (Esc cancels)"><L.Pipette /> Pick</button>
          <button className={view === 'matte' ? 'on' : ''} disabled={!on} onClick={() => look('matte')} title="show the matte on the player: white = kept, black = keyed out"><L.Contrast /> Matte</button>
        </div>
      </PlainProp>
      {on ? SETTINGS.map((d) => (
        <ParamField key={d.key} id={`p.${d.key}`} def={d} raw={layer.params[d.key]} onChange={set(d.key)} mergeKey={`${layer.id}.${d.key}`} layerStart={layer.start} layerEnd={layer.end} />
      )) : null}
    </Section>
  );
};
