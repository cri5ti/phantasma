// Settings → Version control: the project's git repository from the editor. Commit everything in one go (media to
// git-annex by the rules, never _phantasma/ or .env), see the recent commits (read only), how the space splits between
// the project and .git, what git-annex does for it, and trim what nothing uses. The git work is the server's
// (server/gitApi.ts); this page only shows it and sends the buttons.
import * as L from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { bytesLabel } from '../core/storage';
import type { VcCommit, VcLog, VcSpace, VcStatus } from '../core/versionControl';
import { useSetting } from './settingsStore';
import { store } from './store';

const get = <T,>(u: string): Promise<T> => fetch(u).then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(new Error(j.error ?? r.statusText)))));
const post = <T,>(u: string, body: unknown = {}): Promise<T> =>
  fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(new Error(j.error ?? r.statusText)))));
const ago = (t: number) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)} d ago`;
  return new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** a button that asks for a second click before it does something that can't be undone */
const Confirm: React.FC<{ label: string; confirm: string; onConfirm: () => void; disabled?: boolean; danger?: boolean }> = ({ label, confirm, onConfirm, disabled, danger }) => {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(t); }, [armed]);
  return (
    <button className={`vc-confirm ${armed ? 'armed' : ''} ${danger ? 'danger' : ''}`} disabled={disabled} onClick={() => (armed ? (setArmed(false), onConfirm()) : setArmed(true))}>
      {armed ? confirm : label}
    </button>
  );
};

/** a path: its folder (dim, shortened first when there is no room) and its name */
const Path: React.FC<{ p: string }> = ({ p }) => {
  const i = p.lastIndexOf('/');
  return <span className="vc-path" title={p}>{i >= 0 ? <span className="d">{p.slice(0, i + 1)}</span> : null}<span className="n">{p.slice(i + 1)}</span></span>;
};

const STATE_ICON: Record<string, React.ReactNode> = { new: <L.Plus />, modified: <L.Pencil />, deleted: <L.Minus />, conflict: <L.TriangleAlert /> };
const DEST_TITLE = { annex: 'goes to git-annex: git keeps a small pointer, the content stays out of the history', git: 'goes into plain git: every version stays in the history', '?': 'the annex.largefiles rule uses terms this page can’t evaluate' };

export const VersionControlPage: React.FC = () => {
  const [st, setSt] = useState<VcStatus | null>(null);
  const [space, setSpace] = useState<VcSpace | null>(null);
  const [log, setLog] = useState<VcLog | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const [openCommit, setOpenCommit] = useState<string | null>(null);
  const live = useRef(true);
  const template = useSetting('vc.message'), largerThan = useSetting('vc.largerThan');

  const loadStatus = useCallback(() => get<VcStatus>('api/vc/status').then((j) => { if (live.current) { setSt(j); setErr(''); } }).catch((e) => live.current && setErr(String(e?.message ?? e))), []);
  const loadRest = useCallback(() => {
    void get<VcSpace | null>('api/vc/space').then((j) => live.current && setSpace(j)).catch(() => undefined);
    void get<VcLog>('api/vc/log?n=30').then((j) => live.current && setLog(j)).catch(() => undefined);
  }, []);
  const reload = useCallback(() => { void loadStatus(); loadRest(); }, [loadStatus, loadRest]);
  useEffect(() => {
    live.current = true;
    reload();
    // what the next commit takes changes as you work (the project saves itself): look again now and then
    const t = setInterval(() => { if (document.visibilityState === 'visible') void loadStatus(); }, 8000);
    return () => { live.current = false; clearInterval(t); };
  }, [reload, loadStatus]);

  const act = async (what: string, f: () => Promise<string>) => {
    setBusy(what); setNote(''); setErr('');
    try { const n = await f(); if (live.current) setNote(n); } catch (e: any) { if (live.current) setErr(String(e?.message ?? e)); }
    if (live.current) { setBusy(''); reload(); }
  };
  const commit = () => act('commit', async () => {
    await store.save(); // the author and the message template are read from the project file
    const r = await post<{ hash: string; message: string; moved: number }>('api/vc/commit', { message: msg });
    setMsg('');
    return `Committed ${r.hash} · “${r.message}”${r.moved ? ` · moved ${plural(r.moved, 'file')} from plain git to the annex first` : ''}`;
  });
  const trim = (what: string, label: string) => act(`trim-${what}`, async () => {
    const r = await post<{ freed: number; items: number }>('api/vc/trim', { what });
    return r.items ? `${label}: deleted ${plural(r.items, 'item')}, ${bytesLabel(r.freed)} freed` : `${label}: nothing to delete`;
  });
  const setup = () => act('setup', async () => {
    await store.save(); // the ignore and annex rules are read from the project file
    const r = await post<{ annex: boolean }>('api/vc/setup');
    return r.annex ? 'Version control is on, with git-annex for media. Nothing is committed yet: commit when you are ready.' : 'Version control is on (git-annex is not installed, so everything goes into plain git). Nothing is committed yet.';
  });
  const annexify = () => act('annexify', async () => {
    const r = await post<{ moved: number; bytes: number }>('api/vc/annexify');
    return `${plural(r.moved, 'file')} (${bytesLabel(r.bytes)}) staged as annex files: commit to record it`;
  });

  if (!st) return err ? <p className="warn"><L.TriangleAlert className="inl" /> {err}</p> : <p className="dim">Looking at the project’s repository…</p>;

  const msgBox = (
    <>
      {note ? <p className="vc-note"><L.Check className="inl" /> {note}</p> : null}
      {err ? <p className="warn"><L.TriangleAlert className="inl" /> {err}</p> : null}
    </>
  );

  if (!st.git) return <div className="vc"><p>git is not installed on this computer. On a Mac: <code>xcode-select --install</code>, or <code>brew install git</code>.</p></div>;

  if (!st.repo) {
    return (
      <div className="vc">
        <p className="dim">This project is not under version control yet. Setting it up makes the project folder a git repository:</p>
        <ul className="vc-list dim">
          <li>git ignores <code>_phantasma/</code> (caches phantasma makes again) and what “Never versioned” below lists: by default <code>.env</code> (your API keys), <code>.DS_Store</code> and Blender’s backup files;</li>
          <li>{st.annex.installed ? <>git-annex keeps big media (video, audio, Blender files, anything over {largerThan}: the Files settings below) out of the history: git stores a small pointer, the content stays beside it;</> : <>git-annex is not installed, so media would go into plain git, every version kept forever. Install it first for media projects: <code>brew install git-annex</code>;</>}</li>
          <li>nothing is committed until you press Commit.</li>
        </ul>
        <button className="vc-primary" disabled={!!busy} onClick={setup}><L.GitBranchPlus /> {busy === 'setup' ? 'Setting up…' : 'Set up version control'}</button>
        {msgBox}
      </div>
    );
  }

  const t = st.totals;
  const deletions = st.changes.filter((c) => c.state === 'deleted').length;
  const now = new Date();
  const filled = template.replace(/\{date\}/g, now.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })).replace(/\{time\}/g, now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })).trim();
  const placeholder = `What changed? (empty: “${filled || now.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}”)`;
  return (
    <div className="vc">
      <div className="vc-head">
        <L.GitBranch />
        <b>{st.branch}</b>
        <span className="dim">{st.head ? <>at <code>{st.head}</code> · {plural(st.commits, 'commit')}</> : 'no commits yet'}</span>
        {st.annex.enabled
          ? <span className="set-tag on" title={`git-annex ${st.annex.version}`}>git-annex · {st.annex.mode}</span>
          : <span className="set-tag">{st.annex.installed ? 'git-annex off' : 'no git-annex'}</span>}
        <span className="set-tag" title={st.remotes.join(', ')}>{st.remotes.length ? plural(st.remotes.length, 'remote') : 'no remote'}</span>
        <span className="grow" />
        <button onClick={reload} disabled={!!busy} title="look again"><L.RefreshCw /> Refresh</button>
      </div>
      {st.outer ? <p className="dim small">The repository is the folder <code>{st.outer}</code>: this page shows and commits this project’s folder in it (a commit also takes anything else already staged there).</p> : null}
      {!st.annex.enabled ? (
        <div className="vc-callout">
          <L.Info />
          <div>
            {st.annex.installed
              ? <>git-annex is off: video and audio go into plain git, and every version of them stays in the history (and in every clone) for good. With git-annex git keeps a small pointer and the content beside it, where old versions can be trimmed.</>
              : <>git-annex is not installed: video and audio go into plain git and every version stays in the history for good. Install it with <code>brew install git-annex</code>, then turn it on here.</>}
            {st.annex.installed ? <div><button disabled={!!busy} onClick={setup}>{busy === 'setup' ? 'Turning on…' : 'Turn on git-annex'}</button></div> : null}
          </div>
        </div>
      ) : null}

      <h4>Commit</h4>
      {st.changes.length ? (
        <>
          <div className="vc-sum">
            {plural(t.files, 'change')}
            {t.annexFiles ? <> · <span className="vc-dest annex">annex</span> {plural(t.annexFiles, 'file')}, {bytesLabel(t.annex)}</> : null}
            {t.gitFiles ? <> · <span className="vc-dest git">git</span> {plural(t.gitFiles, 'file')}, {bytesLabel(t.git)}</> : null}
            {deletions ? <> · {plural(deletions, 'deletion')}</> : null}
          </div>
          <div className="vc-changes">
            {st.changes.map((c) => (
              <div key={c.path} className={`vc-change ${c.state}`}>
                <span className="vc-state" title={`${c.state}${c.staged ? ', staged' : ''}`}>{STATE_ICON[c.state]}</span>
                <Path p={c.path} />
                {c.fix ? <span className="set-tag warn" title="staged as plain git, though the rules send it to the annex: the commit moves it">moves to annex</span> : null}
                <span className="st-num dim">{c.state === 'deleted' ? '' : bytesLabel(c.bytes)}</span>
                {c.dest ? <span className={`vc-dest ${c.dest === '?' ? 'unknown' : c.dest}`} title={DEST_TITLE[c.dest]}>{c.dest}</span> : <span className="vc-dest none" />}
              </div>
            ))}
            {st.more ? <div className="vc-change dim small">+ {plural(st.more, 'smaller change')}</div> : null}
          </div>
          <div className="vc-commit">
            <textarea rows={2} value={msg} placeholder={placeholder} onChange={(e) => setMsg(e.target.value)} disabled={!!busy}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void commit(); } }} />
            <button className="vc-primary" disabled={!!busy} onClick={() => void commit()} title="commit all the changes (⌘↵)"><L.GitCommitHorizontal /> {busy === 'commit' ? 'Committing…' : 'Commit all'}</button>
          </div>
          <p className="dim small">Commits every change in the project folder. <code>_phantasma/</code> and <code>.env</code> are never committed.{st.annex.enabled ? ' Files the rules send to the annex go there, even if they were staged as plain git before.' : ''}</p>
        </>
      ) : <p className="dim">Nothing to commit: the project is the same as its last commit.</p>}
      {msgBox}

      {space ? <Space s={space} st={st} busy={busy} trim={trim} annexify={annexify} /> : <p className="dim">Measuring the repository…</p>}

      <h4>Recent commits{log ? ` (${log.total.toLocaleString()})` : ''}</h4>
      {log?.commits.length ? (
        <div className="vc-log">
          {log.commits.map((c) => <Commit key={c.hash} c={c} open={openCommit === c.hash} toggle={() => setOpenCommit(openCommit === c.hash ? null : c.hash)} />)}
        </div>
      ) : <p className="dim">{log ? 'No commits yet.' : '…'}</p>}
    </div>
  );
};

const Commit: React.FC<{ c: VcCommit; open: boolean; toggle: () => void }> = ({ c, open, toggle }) => (
  <div className={`vc-commit-row ${open ? 'on' : ''}`}>
    <button className="vc-cline" onClick={toggle} aria-expanded={open}>
      <L.ChevronRight className="st-chev" />
      <code>{c.short}</code>
      <span className="vc-subject" title={c.subject}>{c.subject}</span>
      {c.annexBytes ? <span className="vc-dest annex" title="added to the annex">+{bytesLabel(c.annexBytes)}</span> : null}
      {c.gitBytes ? <span className="vc-dest git" title="added to plain git">+{bytesLabel(c.gitBytes)}</span> : null}
      <span className="dim small vc-when" title={`${c.author} · ${new Date(c.at).toLocaleString()}`}>{ago(c.at)}</span>
    </button>
    {open ? (
      <div className="vc-files">
        <div className="dim small">{c.author} · {new Date(c.at).toLocaleString()} · {plural(c.files.length + c.more, 'file')}</div>
        {c.files.map((f) => (
          <div key={f.path} className="vc-file">
            <span className={`vc-fstate s-${f.state[0]}`}>{f.state[0]}</span>
            <Path p={f.path} />
            {f.annexed ? <span className="vc-dest annex">annex</span> : null}
            <span className="st-num dim">{f.state === 'D' ? '' : bytesLabel(f.bytes)}</span>
          </div>
        ))}
        {c.more ? <div className="dim small">+ {plural(c.more, 'more file')}</div> : null}
      </div>
    ) : null}
  </div>
);

const COL = { work: '#5b8cff', ignored: '#4b5568', history: '#e0675a', unreachable: '#ff9f6b', annex: '#3ddc97', old: '#2fa88a', orphan: '#a3be5a', other: '#7a8499' };

const Space: React.FC<{ s: VcSpace; st: VcStatus; busy: string; trim: (what: string, label: string) => void; annexify: () => void }> = ({ s, st, busy, trim, annexify }) => {
  const a = s.annex;
  const reachable = Math.max(0, s.git.packs + s.git.loose - s.unreachable.bytes);
  const annexCur = a ? a.current.bytes : s.git.annex;
  const segs = [
    { id: 'work', label: 'Project files', bytes: s.work.bytes - s.work.ignored, color: COL.work },
    { id: 'ignored', label: 'Ignored by git (caches)', bytes: s.work.ignored, color: COL.ignored },
    { id: 'history', label: 'Git history', bytes: reachable, color: COL.history },
    { id: 'unreachable', label: 'Unreachable objects', bytes: s.unreachable.bytes, color: COL.unreachable },
    { id: 'annex', label: 'Annex content', bytes: annexCur, color: COL.annex },
    { id: 'old', label: 'Annex old versions', bytes: a?.history.bytes ?? 0, color: COL.old },
    { id: 'orphan', label: 'Annex unused', bytes: a?.orphan.bytes ?? 0, color: COL.orphan },
    { id: 'other', label: 'Other .git', bytes: s.git.other + s.git.annexOther, color: COL.other },
  ].filter((x) => x.bytes > 0);
  const total = s.work.bytes + s.git.bytes;
  const trims = [
    { what: 'unreachable', label: 'Unreachable git objects', n: s.unreachable.objects, bytes: s.unreachable.bytes, unit: 'object', hint: 'Left by files that were staged and then replaced or unstaged: no commit, branch or staged file uses them.', danger: false },
    ...(a ? [
      { what: 'orphan', label: 'Unused annex content', n: a.orphan.files, bytes: a.orphan.bytes, unit: 'file', hint: 'Annexed but never committed, and no staged file uses it any more.', danger: false },
      { what: 'history', label: 'Old versions of annexed files', n: a.history.files, bytes: a.history.bytes, unit: 'version', hint: 'Only past commits use them. Once deleted, checking out those commits can’t bring these files back (unless another repository has a copy).', danger: true },
    ] : []),
  ];
  return (
    <>
      <h4>Space</h4>
      <div className="vc-big">
        <div><b>{bytesLabel(s.work.bytes)}</b><span className="dim">project files</span></div>
        <div><b>{bytesLabel(s.git.bytes)}</b><span className="dim">.git</span></div>
        <div className="dim small">{bytesLabel(total)} in all · measured in {(s.ms / 1000).toFixed(1)} s</div>
      </div>
      <div className="st-bar" role="img" aria-label="project files and .git">
        {segs.map((x) => <button key={x.id} style={{ flex: `${x.bytes} 1 0`, background: x.color }} title={`${x.label} · ${bytesLabel(x.bytes)}`} aria-label={x.label} />)}
      </div>
      <div className="st-legend">
        {segs.map((x) => <span key={x.id} className="vc-leg"><i className="st-sw" style={{ background: x.color }} />{x.label}<span className="dim">{bytesLabel(x.bytes)}</span></span>)}
      </div>
      <div className="vc-rows">
        <Row label="Project files" value={s.work.bytes} hint={`${plural(s.work.files, 'file')}; ${bytesLabel(s.work.ignored)} of it is ignored by git (caches like _phantasma/)${s.work.linked ? `; ${bytesLabel(s.work.linked)} more is hard-linked with the annex and counted there` : ''}`} />
        <Row label=".git" value={s.git.bytes} hint="the repository: everything needed to bring back any commit" />
        <Row sub label="Plain git history" value={s.git.packs + s.git.loose} hint={`every version of every file in plain git${s.unreachable.bytes ? `, ${bytesLabel(s.unreachable.bytes)} of it unreachable` : ''}`} />
        {st.annex.enabled ? <Row sub label="Annex content" value={s.git.annex} hint={a ? `${bytesLabel(a.current.bytes)} current, ${bytesLabel(a.history.bytes)} old versions, ${bytesLabel(a.orphan.bytes)} unused` : ''} /> : null}
        <Row sub label="Other" value={s.git.other + s.git.annexOther} hint="the index, hooks, git-annex’s databases and logs" />
      </div>

      {a ? (
        <>
          <h4>What git-annex does here</h4>
          <ul className="vc-impact">
            <li><L.FileVideo /> <span><b>{plural(a.current.files, 'file')}</b> ({bytesLabel(a.current.bytes)}) are annexed: git keeps a pointer of about 100 bytes for each, so the history stays small and old versions can be trimmed.</span></li>
            {st.annex.mode === 'unlocked' && a.copies.bytes ? <li><L.Copy /> <span>Unlocked mode keeps every annexed file <b>twice</b>: in the project and in .git/annex (<b>+{bytesLabel(a.copies.bytes)}</b>). macOS doesn’t share the blocks. Thin mode (hard links) or locked files (links into .git/annex) keep one copy, but an app that rewrites a file in place would then change the annexed copy too.</span></li> : null}
            {st.annex.mode === 'thin' ? <li><L.Link /> <span>Thin mode: the project’s files and the annex share one copy on disk ({bytesLabel(a.copies.shared)}).</span></li> : null}
            {a.history.files ? <li><L.History /> <span><b>{plural(a.history.files, 'old version')}</b> ({bytesLabel(a.history.bytes)}) kept for past commits.</span></li> : null}
            {a.onlyHere.files ? <li className="alert"><L.TriangleAlert /> <span><b>{plural(a.onlyHere.files, 'annexed file')}</b> ({bytesLabel(a.onlyHere.bytes)}) exist only on this computer{st.remotes.length ? '' : ', and the history has no remote either'}: a second repository (a clone on another drive, then <code>git annex copy --to</code> it) is the backup.</span></li> : st.annex.enabled ? <li><L.ShieldCheck /> <span>Every annexed file has a copy in another repository ({plural(a.repositories, 'repository', 'repositories')} known).</span></li> : null}
            {st.misplaced.length ? (
              <li className="alert">
                <L.TriangleAlert />
                <span>
                  <b>{plural(st.misplaced.length, 'file')}</b> ({bytesLabel(st.misplaced.reduce((n, m) => n + m.bytes, 0))}) {st.misplaced.length === 1 ? 'is' : 'are'} in plain git though the rules send {st.misplaced.length === 1 ? 'it' : 'them'} to the annex{st.misplaced.length <= 4 ? `: ${st.misplaced.map((m) => m.path).join(', ')}` : ''}. Moving them makes later versions annexed; the copies already in the history stay there.
                  <div><button disabled={!!busy} onClick={annexify}>{busy === 'annexify' ? 'Moving…' : 'Move to the annex'}</button></div>
                </span>
              </li>
            ) : null}
          </ul>
          {st.annex.rules.length ? (
            <details className="vc-rules">
              <summary>Rules: which files go to the annex ({st.annex.rules.length})</summary>
              {st.annex.rules.map((r, i) => <div key={i}><code>{r.rule}</code><span className="dim small"> · {r.from}</span></div>)}
              <p className="dim small">Later lines of .gitattributes win; a git config value wins over them. A file no rule takes goes into plain git.</p>
            </details>
          ) : <p className="warn small"><L.TriangleAlert className="inl" /> No annex.largefiles rules: every file goes into plain git. Add rules to .gitattributes (<code>*.mp4 annex.largefiles=anything</code>).</p>}
        </>
      ) : null}

      <h4>Reclaim space</h4>
      {trims.some((x) => x.n) ? (
        <div className="vc-trims">
          {trims.filter((x) => x.n).map((x) => (
            <div key={x.what} className="vc-trim">
              <div className="vc-trim-t"><b>{x.label}</b><span className="dim small">{x.hint}</span></div>
              <span className="st-num dim">{plural(x.n, x.unit)}</span>
              <span className="st-num">{bytesLabel(x.bytes)}</span>
              <Confirm label="Delete" confirm={`Delete ${bytesLabel(x.bytes)}?`} danger={x.danger} disabled={!!busy} onConfirm={() => trim(x.what, x.label)} />
            </div>
          ))}
        </div>
      ) : <p className="dim">Nothing to reclaim: everything in .git is used by a commit or a staged file.</p>}
    </>
  );
};

const Row: React.FC<{ label: string; value: number; hint?: string; sub?: boolean }> = ({ label, value, hint, sub }) => (
  <div className={`vc-row ${sub ? 'sub' : ''}`}>
    <span className="vc-row-l">{label}</span>
    <span className="dim small vc-row-h">{hint}</span>
    <span className="st-num">{bytesLabel(value)}</span>
  </div>
);
