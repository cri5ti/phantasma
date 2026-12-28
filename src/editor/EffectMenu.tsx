// The "add effect" dropdown, opened from the Inspector's Effects section and the timeline's clip menu.
import React from 'react';
import { GRADE_PRESETS } from '../comp/common';
import { EFFECTS, type EffectKind } from '../comp/effects';
import { containerOf } from '../core/timeline';
import type { Layer } from '../core/types';
import { addEffect, applyLook, worksOn } from './effectActions';
import { PickMenu, Popover, type PickItem } from './PickMenu';
import { useShaderGroups } from './shaderFiles';
import { store, useStore } from './store';

const close = () => store.set({ fxMenu: null });

/** mounted once; shows the dropdown while `fxMenu` is set */
export const EffectMenuHost: React.FC = () => {
  const menu = useStore((s) => s.fxMenu);
  const clips = useStore((s) => containerOf(s.project, s.comp).layers.filter((l) => s.fxMenu?.ids.includes(l.id)));
  if (!menu || !clips.length) return null;
  return (
    <Popover anchor={menu.anchor} opener={menu.opener} close={close}>
      <EffectMenu clips={clips} />
    </Popover>
  );
};

const EffectMenu: React.FC<{ clips: Layer[] }> = ({ clips }) => {
  const ids = clips.map((l) => l.id);
  // effects that none of these clips can take
  const off = (kind: EffectKind) => !clips.some((l) => worksOn(l, { kind }));
  const add = (type: string) => { addEffect(ids, type); close(); };
  const builtIn = (...types: string[]): PickItem[] => types.map((type) => {
    const d = EFFECTS.find((x) => x.type === type)!;
    const disabled = off(d.kind);
    const unavailable = d.kind === 'cadence' ? 'choose video footage or enable Precompose on a composition clip' : 'needs the clip\'s pixels: tick Precompose on the composition first';
    return { key: type, label: d.name, disabled, hint: disabled ? unavailable : d.hint, run: () => add(type) };
  });
  const [library, own] = useShaderGroups('effect', 'Stylize', add, { disabled: off('shader') });
  return (
    <PickMenu search={clips.length > 1 ? `Add to ${clips.length} clips…` : 'Add an effect…'} columns={[
      [
        { title: 'Colour', items: builtIn('color', 'tones', 'channels') },
        { title: 'Key & blur', items: builtIn('key', 'edgeblur') },
        { title: 'Detail', items: builtIn('sharpen', 'compression') },
        { title: 'Frame', items: builtIn('bands') },
        { title: 'Motion', items: builtIn('track', 'screen', 'motionblur', 'cadence') },
      ],
      [{ title: 'Looks', hint: 'a starting grade: sets up the Color and Tones effects', items: Object.keys(GRADE_PRESETS).map((k) => ({ key: k, label: k, run: () => { applyLook(ids, k); close(); } })) }],
      [library],
      [own],
    ]} />
  );
};
