// HTML animations as the Add menu offers them: the library's (mvgen/html) and the project's (html/). Looked up again while the menu
// is open, so a file just dropped into the folder shows up.
import * as L from 'lucide-react';
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { assetsVersion, onAssets } from '../gen/assets';
import { HTML_PREFIX, htmlError, htmlInfo, listHtmlFiles, loadHtml, watchHtml, type HtmlFiles } from '../gen/htmlGen';
import type { PickGroup, PickItem } from './PickMenu';

function useHtmlFiles() {
  const [list, setList] = useState<HtmlFiles | null>(null);
  useSyncExternalStore(onAssets, assetsVersion);
  useEffect(() => {
    watchHtml();
    let live = true, last = '';
    const look = () => listHtmlFiles()
      .then(async (l) => {
        await Promise.all([...l.library, ...l.files].map((f) => loadHtml(f)));
        const key = JSON.stringify(l);
        if (live && key !== last) { last = key; setList(l); }
      })
      .catch(() => { if (live && !last) setList({ files: [], library: [] }); });
    void look();
    const timer = setInterval(look, 2500);
    return () => { live = false; clearInterval(timer); };
  }, []);
  return list;
}

/** the two groups ("Animations" from the library, "Project animations" with a box for a new one); `pick` gets the id of a loaded page */
export function useHtmlGroups(pick: (id: string) => void): [PickGroup, PickGroup] {
  const list = useHtmlFiles();
  const items = (files: string[]): PickItem[] => files.map((file) => {
    const id = HTML_PREFIX + file, info = htmlInfo(id), error = htmlError(id);
    return {
      key: id,
      label: info?.title || file.split('/').pop()!.replace(/\.html?$/i, ''),
      hint: error ? `${file}\n${error}` : `${file}${info ? `\n${info.width}×${info.height} · ${info.duration.toFixed(1)} s` : ''}`,
      broken: !!error,
      run: () => pick(id),
    };
  }).sort((a, b) => a.label.localeCompare(b.label));
  return [
    { title: 'Animations', hint: 'HTML animations in mvgen/html/ — pages that use mv.js; they are shown through a framing rectangle, drawn at the output’s own pixel density', items: items(list?.library ?? []), empty: list ? 'none in mvgen/html/' : '…' },
    {
      title: 'Project animations', hint: 'HTML animations in the project\'s html/ folder — edit them in your code editor; the clip redraws on save',
      items: items(list?.files ?? []), empty: list ? 'none yet' : '…', footer: <NewAnimation pick={pick} />,
    },
  ];
}

const NewAnimation: React.FC<{ pick: (id: string) => void }> = ({ pick }) => {
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const create = async () => {
    setErr('');
    const r = await fetch('api/html/new', { method: 'POST', body: JSON.stringify({ name }) });
    const j = await r.json();
    if (!r.ok) return setErr(j.error ?? 'failed');
    setName('');
    await loadHtml(j.file);
    pick(HTML_PREFIX + j.file);
  };
  return (
    <>
      <div className="new-shader">
        <input placeholder="new HTML animation" value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && name) void create(); }} />
        <button disabled={!name} onClick={() => void create()} title="create html/<name>.html from a template"><L.Plus /></button>
      </div>
      {err ? <div className="hint err">{err}</div> : null}
    </>
  );
};
