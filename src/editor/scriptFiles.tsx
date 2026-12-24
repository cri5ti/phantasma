// Script generators as the Add menu offers them: the library's and the project's. Looked up again while the menu is
// open, so a file just dropped into a generators/ folder shows up.
import * as L from 'lucide-react';
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { assetsVersion, onAssets } from '../gen/assets';
import { listScriptFiles, loadScript, scriptError, scriptFile, scriptInfo, SCRIPT_PREFIX, watchScripts, type ScriptFiles } from '../gen/scriptGen';
import type { PickGroup, PickItem } from './PickMenu';

function useScriptFiles() {
  const [list, setList] = useState<ScriptFiles | null>(null);
  useSyncExternalStore(onAssets, assetsVersion);
  useEffect(() => {
    watchScripts();
    let live = true, last = '';
    const look = () => listScriptFiles()
      .then(async (l) => {
        await Promise.all([...l.library, ...l.files].map((f) => loadScript(f))); // loaded ones are kept current by the watcher
        const key = JSON.stringify(l);
        if (live && key !== last) { last = key; setList(l); }
      })
      .catch(() => { if (live && !last) setList({ files: [], library: [] }); });
    void look();
    const timer = setInterval(look, 1500);
    return () => { live = false; clearInterval(timer); };
  }, []);
  return list;
}

/** the two groups ("Scripts" from the library, "Project" with a box for a new one); `pick` gets the id of a loaded script */
export function useScriptGroups(pick: (id: string) => void): [PickGroup, PickGroup] {
  const list = useScriptFiles();
  const items = (files: string[]): PickItem[] => files.map((file) => {
    const id = SCRIPT_PREFIX + file, s = scriptInfo(id), error = scriptError(id);
    return {
      key: id,
      label: s?.name ?? file.split('/').pop()!,
      hint: error ? `${file}\n${error}` : s?.desc ?? file,
      broken: !!error,
      run: () => pick(id),
    };
  }).sort((a, b) => a.label.localeCompare(b.label));
  return [
    { title: 'Scripts', hint: 'JavaScript generators in mvgen/generators/ — every project has them', items: items(list?.library ?? []), empty: list ? 'none in mvgen/generators/' : '…' },
    {
      title: 'Project scripts', hint: 'JavaScript generators in the project\'s generators/ folder — edit them in your code editor, they reload on save',
      items: items(list?.files ?? []), empty: list ? 'none yet' : '…', footer: <NewScript pick={pick} />,
    },
  ];
}

const NewScript: React.FC<{ pick: (id: string) => void }> = ({ pick }) => {
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const create = async () => {
    setErr('');
    const r = await fetch('api/generators', { method: 'POST', body: JSON.stringify({ name }) });
    const j = await r.json();
    if (!r.ok) return setErr(j.error ?? 'failed');
    setName('');
    await loadScript(j.file);
    pick(SCRIPT_PREFIX + j.file);
  };
  return (
    <>
      <div className="new-shader">
        <input placeholder="new script generator" value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && name) void create(); }} />
        <button disabled={!name} onClick={() => void create()} title="create generators/<name>.js from a template"><L.Plus /></button>
      </div>
      {err ? <div className="hint err">{err}</div> : null}
    </>
  );
};

export { scriptFile };
