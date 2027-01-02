// The template button next to a clip's name in the properties panel, and the bar under it on a clip that uses one.
import * as L from 'lucide-react';
import React from 'react';
import type { Layer } from '../core/types';
import { fitsTemplate, templateOf } from '../core/templates';
import { askText, openMenu, type MenuItem } from './lyrics/menus';
import { containerOf } from '../core/timeline';
import { LockCtx } from './Props';
import { store, useStore } from './store';
import { applyTemplate, createTemplate, deleteTemplate, detachTemplate, doneEditing, editTemplate, renameTemplate, rowLocked, templatesFor, useCount } from './templateActions';
import { toast } from './toast';

const count = (n: number) => `${n} clip${n === 1 ? '' : 's'}`;

/** the selected clips the menu is about: all of them, when this one is among them */
function targets(l: Layer): string[] {
  const s = store.state, sel = s.sel.layerIds;
  if (!sel?.includes(l.id)) return [l.id];
  return containerOf(s.project, s.comp).layers.filter((x) => sel.includes(x.id) && (x.kind === 'audio') === (l.kind === 'audio')).map((x) => x.id);
}

export const TemplateButton: React.FC<{ layer: Layer }> = ({ layer }) => {
  const used = useStore((s) => templateOf(s.project, layer));
  const editing = useStore((s) => !!used && s.tplEdit?.tpl === used.id);
  const open = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect(), x = r.left, y = r.bottom + 3;
    const ids = targets(layer), list = templatesFor(layer);
    const create = () => askText(x, y, 'New template from this clip', layer.name, (name) => {
      if (createTemplate(layer.id, name)) toast(`Template “${name.trim()}” made; this clip uses it`);
    }, { placeholder: 'template name' });
    const items: MenuItem[] = [];
    if (used) {
      items.push({ head: `Template “${used.name}” · ${count(useCount(used.id))}` },
        editing ? { label: 'Done editing', on: doneEditing } : { label: 'Edit template', on: () => editTemplate(layer.id) },
        { label: 'Rename…', on: () => askText(x, y, 'Rename the template', used.name, (n) => renameTemplate(used.id, n)) },
        { label: ids.length > 1 ? `Detach ${count(ids.length)}` : 'Detach this clip', on: () => detachTemplate(ids) }, '-');
    }
    items.push({ label: 'Create template…', on: create }, '-', { head: ids.length > 1 ? `Use template on ${count(ids.length)}` : 'Use template' });
    if (list.length) items.push(...list.map((t) => ({ label: t.name, hint: count(useCount(t.id)), checked: t.id === used?.id, on: () => { applyTemplate(ids, t.id); } })));
    else items.push({ label: `None yet for ${layer.kind === 'audio' ? 'sounds' : 'pictures'}`, disabled: true });
    if (list.length) {
      items.push('-', { label: 'Delete a template…', on: () => openMenu(x, y, [
        { head: 'Delete a template (its clips keep their settings)' },
        ...list.map((t) => ({ label: t.name, hint: count(useCount(t.id)), on: () => { deleteTemplate(t.id); toast(`Template “${t.name}” deleted`); } })),
      ]) });
    }
    openMenu(x, y, items);
  };
  return (
    <button className={`tpl-btn ${used ? 'on' : ''}`} onClick={open} aria-label="Template" title={used ? `uses the template “${used.name}”` : 'template: make one of this clip’s settings, or use one'}>
      <L.LayoutTemplate /><L.ChevronDown />
    </button>
  );
};

/** which template sets the clip, and the way to change it */
export const TemplateBar: React.FC<{ layer: Layer }> = ({ layer }) => {
  const used = useStore((s) => templateOf(s.project, layer));
  const editing = useStore((s) => !!used && s.tplEdit?.tpl === used.id);
  useStore((s) => s.project); // the count
  if (!used || !fitsTemplate(used, layer)) return null;
  const n = useCount(used.id);
  return (
    <div className={`tpl-bar ${editing ? 'editing' : ''}`}>
      {editing ? <L.Pencil /> : <L.Lock />}
      <span className="tpl-what" title={used.name}>{editing
        ? <>Editing <b>{used.name}</b>: changes go to {n === 1 ? 'every clip that uses it' : `all ${n} clips`}</>
        : <>Set by <b>{used.name}</b> · {count(n)}</>}</span>
      {editing ? <button className="accent" onClick={doneEditing}>Done</button> : <button onClick={() => editTemplate(layer.id)} title="change it here, for every clip that uses it">Edit template</button>}
    </div>
  );
};

/** the rows and cards inside are read-only where the clip's template sets them */
export const TemplateLock: React.FC<{ layer: Layer; children: React.ReactNode }> = ({ layer, children }) => {
  const used = useStore((s) => templateOf(s.project, layer));
  const editing = useStore((s) => !!used && s.tplEdit?.tpl === used.id);
  const lock = React.useMemo(() => (used && !editing ? (id: string) => rowLocked(used, layer, id) : undefined), [used, editing, layer]);
  return <LockCtx.Provider value={lock}>{children}</LockCtx.Provider>;
};
