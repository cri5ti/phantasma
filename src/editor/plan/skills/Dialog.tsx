// The Skills dialog: what there is (project, yours, the starters), the files of each, and what can be done with them —
// new from the template, edit, project ⇄ global, duplicate, delete. Also the preview of what a card's run would send.
import * as L from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import type { GenSpec, Invalid, Preview } from '../../../core/gen';
import { SCOPE_LABEL, SKILL_NAME, type FileScope, type FileSkill } from '../../../core/skills';
import { fetchPreview } from '../gen/api';
import { Modal, PreviewDialog } from '../gen/Dialogs';
import { previewRun } from './run';
import { closePreview, closeSkills, refreshSkills, skillAction, skillFile, useSkills } from './state';
import './skills.css';

const MAIN = 'SKILL.md';
const SCOPES: FileScope[] = ['project', 'global', 'starter'];
const HEADING: Record<FileScope, string> = { project: 'This project', global: 'Global — every project', starter: 'Starters — copy one to change it' };
const keyOf = (s: Pick<FileSkill, 'scope' | 'name'>) => `${s.scope}/${s.name}`;
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** `name`, `name_copy`, `name_copy2`… whichever is free */
const freeName = (list: FileSkill[], base: string, scope: FileScope) => {
  const taken = new Set(list.filter((s) => s.scope === scope).map((s) => s.name.toLowerCase()));
  for (let i = 0; ; i++) { const n = (i ? `${base.slice(0, 40)}_copy${i > 1 ? i : ''}` : base); if (!taken.has(n.toLowerCase())) return n; }
};

const SkillsDialog: React.FC<{ name?: string }> = ({ name }) => {
  const { list, dirs, loaded, error } = useSkills();
  const [sel, setSel] = useState<string>();
  const [file, setFile] = useState(MAIN);
  const [text, setText] = useState('');
  const [saved, setSaved] = useState<{ key: string; text: string }>({ key: '', text: '' });
  const [fail, setFail] = useState('');
  const [fresh, setFresh] = useState('');
  const [where, setWhere] = useState<FileScope>('project');
  const [adding, setAdding] = useState(false);
  /** something that would lose unsaved words, waiting for an answer */
  const [leave, setLeave] = useState<null | (() => void)>(null);
  const [sure, setSure] = useState(false);

  const skill = list.find((s) => keyOf(s) === sel) ?? (loaded ? list.find((s) => !s.hidden && s.name.toLowerCase() === name?.toLowerCase()) ?? list[0] : undefined);
  const at = skill ? skill.files.includes(file) ? file : MAIN : MAIN;
  const key = skill ? `${keyOf(skill)}/${at}` : '';
  const loadedText = saved.key === key;
  const dirty = loadedText && text !== saved.text;
  const readOnly = skill?.scope === 'starter';

  useEffect(() => { if (!sel && skill) setSel(keyOf(skill)); }, [sel, skill && keyOf(skill)]);
  useEffect(() => {
    if (!skill) return;
    let alive = true;
    setSure(false);
    skillFile(skill.scope, skill.name, at).then((t) => { if (alive) { setSaved({ key, text: t }); setText(t); } }, (e) => alive && setFail(why(e)));
    return () => { alive = false; };
  }, [key]);

  const guard = (fn: () => void) => { if (dirty) setLeave(() => fn); else fn(); };
  const close = useCallback(() => { if (dirty) setLeave(() => closeSkills); else closeSkills(); }, [dirty]);
  const run = async (fn: () => Promise<unknown>) => { setFail(''); try { await fn(); return true; } catch (e) { setFail(why(e)); return false; } };
  const save = () => run(async () => {
    if (!skill || !dirty) return;
    const t = text;
    await skillAction('save', { scope: skill.scope, name: skill.name, file: at, text: t });
    setSaved({ key, text: t });
  });
  const go = (s: Pick<FileSkill, 'scope' | 'name'>, f = MAIN) => { setFail(''); setSel(keyOf(s)); setFile(f); };

  const create = (from?: FileSkill, scope: FileScope = where) => guard(() => void run(async () => {
    const n = from ? freeName(list, from.name, scope) : fresh.trim().replace(/^\//, '');
    await skillAction('create', { scope, name: n, ...(from ? { from: { scope: from.scope, name: from.name } } : {}) });
    if (!from) setFresh('');
    go({ scope, name: n });
  }));
  const move = (to: FileScope) => guard(() => void run(async () => {
    if (!skill || skill.scope === to) return;
    await skillAction('move', { scope: skill.scope, name: skill.name, to });
    go({ scope: to, name: skill.name }, at);
  }));
  const remove = () => {
    if (!skill) return;
    if (!sure) { setSure(true); return; }
    void run(async () => { await skillAction('delete', { scope: skill.scope, name: skill.name }); setSaved({ key: '', text: '' }); setSel(undefined); setSure(false); });
  };
  const addFile = (v: string) => {
    const f = /\.md$/i.test(v) ? v : `${v}.md`;
    setAdding(false);
    if (!skill || !v.trim() || skill.files.includes(f)) return;
    guard(() => void run(async () => { await skillAction('save', { scope: skill.scope, name: skill.name, file: f, text: `<!-- add “include: [${f}]” to the header of SKILL.md to send this along -->\n` }); setFile(f); }));
  };

  const badName = !!fresh.trim() && !SKILL_NAME.test(fresh.trim().replace(/^\//, ''));
  return (
    <Modal title={<><L.WandSparkles /> Skills <span className="dim">call one with /name on a card or in the AI chat</span></>} onClose={close}
      foot={<>
        {skill ? <span className="dim sk-path" title={`${skill.path}/${at}`}>{skill.path}/{at}</span> : <span />}
        <span className="grow" />
        {skill && !readOnly ? <button className="accent" disabled={!dirty} onClick={() => void save()} title="save (⌘S)"><L.Save /> {dirty ? 'Save' : 'Saved'}</button> : null}
      </>}>
      <div className="sk-dlg">
        <div className="sk-side">
          <div className="sk-list">
            {SCOPES.map((scope) => {
              const mine = list.filter((s) => s.scope === scope);
              return (
                <React.Fragment key={scope}>
                  <div className="sk-group" title={dirs[scope]}>{HEADING[scope]}</div>
                  {mine.map((s) => (
                    <button key={s.name} className={`sk-item ${skill && keyOf(s) === keyOf(skill) ? 'on' : ''} ${s.hidden ? 'hidden' : ''}`} onClick={() => guard(() => go(s))}>
                      <span><b>/{s.name}</b>{s.error ? <em className="bad" title={s.error}><L.TriangleAlert /> broken</em> : null}{s.hidden ? <em title="a skill of the same name nearer to this project is used instead">not used</em> : null}</span>
                      <small>{s.description}</small>
                    </button>
                  ))}
                  {!mine.length ? <div className="sk-none">none yet</div> : null}
                </React.Fragment>
              );
            })}
          </div>
          <div className="sk-new">
            <input value={fresh} placeholder="new skill name…" spellCheck={false} onChange={(e) => setFresh(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && fresh.trim() && !badName) create(); }} />
            <div className="sk-seg">{(['project', 'global'] as const).map((s) => <button key={s} className={where === s ? 'on' : ''} onClick={() => setWhere(s)}>{SCOPE_LABEL[s]}</button>)}</div>
            <button disabled={!fresh.trim() || badName} onClick={() => create()} title={badName ? 'letters, digits, “_” and “-”' : 'a new skill from the template'}><L.Plus /> New</button>
          </div>
        </div>
        <div className="sk-main">
          {error ? <div className="gb-err"><L.TriangleAlert /> skills not read: {error}</div> : null}
          {!skill ? <div className="dim">{loaded ? 'no skills yet — name one and press New' : 'reading…'}</div> : (
            <>
              <div className="sk-bar">
                <b>/{skill.name}</b>
                {readOnly ? (
                  <>
                    <span className="dim">starter, read-only</span>
                    <span className="grow" />
                    <button onClick={() => create(skill, 'project')}><L.Copy /> Copy to project</button>
                    <button onClick={() => create(skill, 'global')}><L.Copy /> Copy to global</button>
                  </>
                ) : (
                  <>
                    <div className="sk-seg" title="where it lives: switching moves the folder">{(['project', 'global'] as const).map((s) => <button key={s} className={skill.scope === s ? 'on' : ''} onClick={() => move(s)}>{SCOPE_LABEL[s]}</button>)}</div>
                    <span className="grow" />
                    <button onClick={() => create(skill, skill.scope)}><L.CopyPlus /> Duplicate</button>
                    <button className={sure ? 'danger' : ''} onClick={remove} onMouseLeave={() => setSure(false)} title="the folder moves to .trash beside the skills"><L.Trash2 /> {sure ? 'Delete it?' : 'Delete'}</button>
                  </>
                )}
              </div>
              <div className="sk-files">
                {skill.files.map((f) => <button key={f} className={f === at ? 'on' : ''} onClick={() => { if (f !== at) guard(() => setFile(f)); }}>{f}</button>)}
                {readOnly ? null : adding ? <input autoFocus placeholder="notes.md" spellCheck={false} onBlur={() => setAdding(false)} onKeyDown={(e) => { if (e.key === 'Enter') addFile(e.currentTarget.value.trim()); else if (e.key === 'Escape') { e.stopPropagation(); setAdding(false); } }} /> : <button onClick={() => setAdding(true)} title="another .md file in this skill (name it under include: to send it)"><L.Plus /> file</button>}
              </div>
              {skill.error ? <div className="gb-err"><L.TriangleAlert /> {skill.error}</div> : null}
              {fail ? <div className="gb-err"><L.TriangleAlert /> {fail}</div> : null}
              {leave ? (
                <div className="sk-leave">
                  <span>{at} has unsaved changes</span>
                  <span className="grow" />
                  <button className="accent" onClick={() => void save().then((ok) => { if (ok) { const f = leave; setLeave(null); f(); } })}>Save</button>
                  <button onClick={() => { const f = leave; setLeave(null); setText(saved.text); f(); }}>Discard</button>
                  <button onClick={() => setLeave(null)}>Keep editing</button>
                </div>
              ) : null}
              <textarea className="sk-text" value={loadedText ? text : ''} readOnly={readOnly || !loadedText} spellCheck={false} onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { e.stopPropagation(); if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); } }} />
              <details className="sk-help">
                <summary>how a skill is written</summary>
                <pre>{`---
description: one line, shown in the / list
output: prompt        # prompt · cards · reply
for: video            # image · video · text: what the prompt is for
context: [brief]      # always sent: brief, lyrics, sections
questions: auto       # auto: the model may ask · never
inputs:               # asked in a form before anything is sent
  - id: camera
    ask: Camera movement?
    options: [static, dolly in]
    multi: false
include: [camera.md]  # more .md files, sent after the instructions
---
Instructions, in plain markdown. Nothing in a skill is executed.`}</pre>
              </details>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
};

const RunPreview: React.FC<{ board: string; card: string; sel: string[] }> = (p) => {
  const [v, setV] = useState<{ spec: GenSpec; preview: Preview; invalid: Invalid[]; gateway: string; go: () => void } | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    const ac = new AbortController();
    previewRun(p.board, p.card, p.sel).then(async (r) => { const preview = await fetchPreview(r.spec, ac.signal); if (!ac.signal.aborted) setV({ ...r, preview }); }).catch((e) => { if (!ac.signal.aborted) setErr(why(e)); });
    return () => ac.abort();
  }, []);
  if (!v) return <Modal title="What would be sent" onClose={closePreview}>{err ? <div className="gb-err"><L.TriangleAlert /> {err}</div> : <div className="dim">building…</div>}</Modal>;
  return <PreviewDialog spec={v.spec} preview={v.preview} nowhere={v.invalid.map((i) => i.why)} count={1} gateway={v.gateway} busy={false} onGo={() => { closePreview(); v.go(); }} onClose={closePreview} />;
};

export const SkillDialogs: React.FC = () => {
  const { dialog, preview } = useSkills();
  useEffect(() => { if (dialog) void refreshSkills(); }, [!!dialog]);
  return (
    <>
      {dialog ? <SkillsDialog name={dialog.name} /> : null}
      {preview ? <RunPreview key={`${preview.board}/${preview.card}`} {...preview} /> : null}
    </>
  );
};
