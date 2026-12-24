// Versions of the script: a panel to save the working copy under a name, load an older one (the working copy is kept first
// when it changed), rename and delete. Same idea as the lyrics library.
import * as L from 'lucide-react';
import React, { useEffect, useState } from 'react';
import * as doc from './doc';
import { InlineEdit } from './InlineEdit';
import * as vs from './versions';

export const VersionsPanel: React.FC<{ onClose: () => void; say: (m: string) => void }> = ({ onClose, say }) => {
  const [list, setList] = useState<vs.Version[] | null>(null);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState('');
  const [sure, setSure] = useState('');
  const [busy, setBusy] = useState(false);
  const cur = doc.useDoc((s) => s.index.version);
  const refresh = () => vs.list().then((l) => setList([...l].sort((a, b) => b.at.localeCompare(a.at))));
  useEffect(() => { void refresh(); }, []);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); try { await f(); } finally { setBusy(false); await refresh(); } };
  return (
    <>
      <div className="sc-pop-back" onMouseDown={onClose} />
      <div className="sc-pop sc-versions" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <div className="sc-pop-h">Versions <small>{cur ? <>working copy from “{cur.name}”{vs.changed() ? ', changed since' : ''}</> : 'working copy has no version yet'}</small></div>
        <div className="sc-ver-save">
          <input value={name} placeholder="name this version…" spellCheck={false} onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && name.trim() && !busy) void run(async () => { const v = await vs.save(name.trim()); say(v ? `Saved “${v.name}”` : 'Could not save the version'); setName(''); }); }} />
          <button disabled={!name.trim() || busy} onClick={() => run(async () => { const v = await vs.save(name.trim()); say(v ? `Saved “${v.name}”` : 'Could not save the version'); setName(''); })}><L.Save /> Save</button>
        </div>
        <div className="sc-ver-list">
          {list === null ? <div className="sc-empty">loading…</div> : !list.length ? <div className="sc-empty">no versions yet</div> : list.map((v) => (
            <div key={v.id} className={`sc-ver ${cur?.id === v.id ? 'on' : ''} ${v.source === 'auto' ? 'auto' : ''}`}>
              <div className="sc-ver-t">
                {editing === v.id ? <InlineEdit value={v.name} width={190} onCommit={(t) => { setEditing(''); void run(() => vs.rename(v.id, t)); }} onCancel={() => setEditing('')} /> : <b onDoubleClick={() => setEditing(v.id)} title="double-click to rename">{v.name}</b>}
                <small>{new Date(v.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{v.summary ? ` · ${v.summary}` : ''}</small>
              </div>
              <button disabled={busy} title="load this version over the working copy (the working copy is kept as a version first if it changed)" onClick={() => run(async () => { const ok = await vs.load(v.id); say(ok ? `Loaded “${v.name}”` : 'Could not load that version'); if (ok) onClose(); })}>Load</button>
              <button className={sure === v.id ? 'warn' : ''} disabled={busy} title={sure === v.id ? 'click again to delete' : 'delete this version'} onClick={() => { if (sure !== v.id) { setSure(v.id); return; } setSure(''); void run(() => vs.remove(v.id)); }}>{sure === v.id ? 'Sure?' : <L.Trash2 />}</button>
            </div>
          ))}
        </div>
      </div>
    </>
  );
};
