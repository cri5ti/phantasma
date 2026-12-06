// Shader files as the menus offer them: the library's and the project's, of one kind. Looked up again while a menu is
// open, so a file just dropped into a shaders/ folder shows up.
import * as L from 'lucide-react';
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { assetsVersion, onAssets } from '../gen/assets';
import { folderKind, listShaderFiles, loadShader, shaderError, shaderFile, shaderLast, SHADER_PREFIX, watchShaders, type ShaderFiles, type ShaderKind } from '../gen/userShaders';
import type { PickGroup, PickItem } from './PickMenu';

function useShaderFiles() {
  const [list, setList] = useState<ShaderFiles | null>(null);
  useSyncExternalStore(onAssets, assetsVersion);
  useEffect(() => {
    watchShaders();
    let live = true, last = '';
    const look = () => listShaderFiles()
      .then(async (l) => {
        await Promise.all([...l.library, ...l.files].map((f) => loadShader(f))); // loaded ones are kept current by the watcher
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

/**
 * The two groups ("Shaders" from the library, "Project" with a box for a new one) for a menu of one kind; `pick` gets
 * the id of a loaded shader.
 */
export function useShaderGroups(kind: ShaderKind, title: string, pick: (id: string) => void, opts: { disabled?: boolean; current?: string } = {}): [PickGroup, PickGroup] {
  const list = useShaderFiles();
  const items = (files: string[]): PickItem[] => files.flatMap((file) => {
    const id = SHADER_PREFIX + file, s = shaderLast(id), error = shaderError(id);
    // a file too broken to tell its kind is listed where its folder says, or everywhere, so it can be found
    if (s ? !s[kind] : !error || (folderKind(file) ?? kind) !== kind) return [];
    return [{
      key: id,
      label: s?.name ?? file.split('/').pop()!,
      hint: error ? `${file}\n${error}` : s?.desc ?? file,
      broken: !!error,
      disabled: opts.disabled,
      on: !!opts.current && shaderFile(opts.current) === file,
      run: () => pick(id),
    }];
  }).sort((a, b) => a.label.localeCompare(b.label));
  const library = items(list?.library ?? []), own = items(list?.files ?? []);
  return [
    { title, hint: 'the library: GLSL files in mvgen/shaders/ — every project has them', items: library, empty: list ? 'none in mvgen/shaders/' : '…' },
    {
      title: 'Project', hint: 'GLSL files in the project\'s shaders/ folder — edit them in your code editor, they reload on save',
      items: own, empty: list ? 'none yet' : '…', footer: <NewShader kind={kind} disabled={opts.disabled} pick={pick} />,
    },
  ];
}

const NewShader: React.FC<{ kind: ShaderKind; disabled?: boolean; pick: (id: string) => void }> = ({ kind, disabled, pick }) => {
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const create = async () => {
    setErr('');
    const r = await fetch('/api/shaders', { method: 'POST', body: JSON.stringify({ name, kind }) });
    const j = await r.json();
    if (!r.ok) return setErr(j.error ?? 'failed');
    setName('');
    await loadShader(j.file);
    pick(SHADER_PREFIX + j.file);
  };
  return (
    <>
      <div className="new-shader">
        <input placeholder={`new ${kind}`} value={name} disabled={disabled} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && name) void create(); }} />
        <button disabled={!name || disabled} onClick={() => void create()} title={`create shaders/${kind}s/<name>.frag from a template`}><L.Plus /></button>
      </div>
      {err ? <div className="hint err">{err}</div> : null}
    </>
  );
};
