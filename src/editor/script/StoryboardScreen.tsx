// The Storyboard stage: the script's storyboard on its own — the timeline on the left, the preview big on the right.
// It is the same <Storyboard> the Script stage docks beside the text; here there is no text on screen, so the script's text is
// held by an editor that is never shown (the storyboard's edits to a line, a label or a scene go through it, as in Script, so
// ids, links and the text stay in step), and nothing follows a caret or a scroll.
// Spec: design/script.md ("Storyboard")
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { nodeId } from '../../core/script';
import { cleanPace, DEFAULT_PACE, type Pace } from '../../core/storyboard';
import { SB_TRACK } from '../../core/storyboardComp';
import { combine } from '../../core/storyboardScenes';
import { Splitter, usePersistedSize } from '../Resizer';
import { store, useStore } from '../store';
import * as doc from './doc';
import { Drop } from './Drop';
import { TreePick, type TreeItem } from '../TreePick';
import { linkField, links, setPlaced } from './links';
import { nodeField, withNodes } from './nodes';
import { buildTree } from './Outline';
import { around, rowsOfState, sectionOf, type Scope } from './sections';
import * as sb from './sbSync';
import { SB_FOCUS_EVENT, takePending } from './sbFocus';
import { PreviewDock, Storyboard, useStoryboardOpen } from './Storyboard';
import './script.css';

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };


export const StoryboardScreen: React.FC = () => {
  const status = doc.useDoc((s) => s.status);
  const loadError = doc.useDoc((s) => s.error);
  const replaced = doc.useDoc((s) => s.replaced);
  const saveState = doc.useDoc((s) => s.save);
  const sbComp = useStore((s) => combine(s.project.comps));
  const sbId = sbComp?.id;
  const [sbW, setSbW] = usePersistedSize('storyboard.stage.sb', () => 680);
  const [pvSlot, setPvSlot] = useState<HTMLElement | null>(null);
  const [sbSlot, setSbSlot] = useState<HTMLElement | null>(null);
  // what is shown: the whole script, or one chapter / scene — the one that was at the playhead when it was chosen, then the arrows move on
  const [scope, setScopeState] = useState<Scope>(() => { const v = lsGet('mv.storyboard.scope'); return v === 'chapter' || v === 'scene' ? v : 'script'; });
  const [focusId, setFocusId] = useState(() => lsGet('mv.storyboard.focus') ?? '');
  const [rev, setRev] = useState(0);
  const [note, setNote] = useState('');
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = (m: string) => { setNote(m); clearTimeout(noteTimer.current); noteTimer.current = setTimeout(() => setNote(''), 5000); };
  useEffect(() => () => clearTimeout(noteTimer.current), []);

  // load the files; check them against the disk whenever the window gets back the focus
  useEffect(() => {
    void doc.ensure();
    const f = () => void doc.check();
    window.addEventListener('focus', f);
    return () => window.removeEventListener('focus', f);
  }, []);

  // the script's text, in an editor nobody sees: built once the files are loaded, and again when the script was replaced from outside
  const view = useRef<EditorView | null>(null);
  const pushRef = useRef<() => void>(() => {});
  const follow = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (status !== 'ready') return;
    const cur = doc.current();
    let pushT: ReturnType<typeof setTimeout> | undefined;
    const push = () => {
      clearTimeout(pushT);
      const st = v.state, f = st.field(nodeField);
      doc.note(st.doc.toString(), f.nodes, st.field(linkField), f.merged);
    };
    const v = new EditorView({
      state: EditorState.create({
        doc: cur.text,
        extensions: [
          withNodes(cur.marks.length ? cur.marks : [{ id: nodeId(), from: 0 }], cur.merged),
          links,
          EditorView.updateListener.of((u) => { if (u.docChanged) { clearTimeout(pushT); pushT = setTimeout(push, 250); setRev((r) => r + 1); } }),
        ],
      }),
    });
    v.dispatch({ effects: setPlaced.of(cur.placed) });
    view.current = v;
    setRev((r) => r + 1);
    pushRef.current = push;
    const mine = replaced;
    return () => {
      clearTimeout(pushT);
      // leaving the stage (not being rebuilt from a replaced script): hand the text over and save it
      if (doc.docUI().replaced === mine) { push(); void doc.flush(); }
      v.destroy();
      view.current = null;
    };
  }, [status, replaced]);

  // the comp follows the script while the stage is open; the preview plays it
  useEffect(() => (status === 'ready' && sbId ? sb.startSync() : undefined), [status, sbId, replaced]);
  useStoryboardOpen(true, sbId);

  // the sections of the text (the outline's rows, from the hidden editor)
  const rows = useMemo(() => (view.current ? rowsOfState(view.current.state) : []), [rev, status]); // eslint-disable-line react-hooks/exhaustive-deps
  const section = useMemo(() => {
    if (scope === 'script' || !rows.length) return null;
    return sectionOf(rows, focusId, scope) ?? sectionOf(rows, rows[0].id, scope);
  }, [scope, rows, focusId]);
  const near = useMemo(() => (section ? around(rows, section) : { prev: null, next: null }), [section, rows]);
  const setFocus = (id: string) => { setFocusId(id); lsSet('mv.storyboard.focus', id); };
  /** the playhead goes to the first second of a section */
  const seekTo = (ids: string[]) => {
    const set = new Set(ids);
    const starts = sb.storyboard()?.layers.filter((l) => l.track === SB_TRACK.scene && l.script && set.has(l.script.node)).map((l) => l.start) ?? [];
    if (starts.length) store.seek(Math.min(...starts));
  };
  /** the script's outline for the menu: the full script, then every chapter with its scenes (and sub-chapters) under it */
  const outline = useMemo((): TreeItem[] => {
    const item = (n: ReturnType<typeof buildTree>[number]): TreeItem => {
      const r = n.row, chapter = r.kind === 'chapter';
      return {
        id: r.id, label: r.title || r.heading || '(untitled)', keywords: [r.heading, r.place].filter(Boolean).join(' '),
        icon: chapter ? <L.BookOpen /> : <L.Clapperboard />, className: chapter ? 'sbs-ol-ch' : 'sbs-ol-sc', title: chapter ? 'this chapter and everything in it' : 'this scene',
        children: n.kids.length ? n.kids.map(item) : undefined,
      };
    };
    return [{ id: '', label: 'Full script', icon: <L.ScrollText />, className: 'sbs-ol-all', title: 'the whole script, every scene one after another' }, ...buildTree(rows).map(item)];
  }, [rows]);
  /** the outline row marked as shown (the full script: ''; the opening before the first chapter: none) */
  const shown = scope === 'script' || !section ? '' : scope === 'chapter' ? (rows[section.a]?.kind === 'chapter' ? section.first : null) : section.ids[section.ids.length - 1];
  /** choose what the timeline shows: the full script, a chapter, or a scene */
  const pick = (to: { scope: Scope; id: string }) => {
    setScopeState(to.scope); lsSet('mv.storyboard.scope', to.scope);
    if (to.scope === 'script') return;
    setFocus(to.id);
    const sec = sectionOf(rows, to.id, to.scope as 'chapter' | 'scene');
    if (sec) seekTo(sec.ids);
  };
  // "show in the storyboard" (the clapperboard of a storyboard timeline in Edit's switcher): that scene, the playhead at its start
  const pickRef = useRef(pick);
  pickRef.current = pick;
  useEffect(() => {
    if (!rows.length) return;
    const show = (p: { node?: string } | null) => { if (p) pickRef.current(p.node ? { scope: 'scene', id: p.node } : { scope: 'script', id: '' }); };
    show(takePending());
    const f = () => show(takePending());
    window.addEventListener(SB_FOCUS_EVENT, f);
    return () => window.removeEventListener(SB_FOCUS_EVENT, f);
  }, [rows.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  /** to the chapter / scene before or after: the playhead goes to its first second */
  const go = (to: typeof near.prev) => {
    if (!to) return;
    setFocus(to.first);
    seekTo(to.ids);
  };
  const pace: Pace = (() => { try { return cleanPace(JSON.parse(lsGet('mv.script.pace') ?? 'null')); } catch { return DEFAULT_PACE; } })();
  const make = () => {
    if (sb.ensureStoryboard(pace)) say('Storyboard made from the script: the times are its estimate, set them by dragging');
  };

  if (status !== 'ready') {
    return (
      <div className="scriptscreen sbscreen">
        <div className="sc-wait">
          {status === 'error' ? <><L.TriangleAlert /> <span>The script could not be opened: {loadError}</span> <button onClick={() => void doc.reload()}>Try again</button></> : <span>opening the script…</span>}
        </div>
      </div>
    );
  }
  return (
    <div className="scriptscreen sbscreen" onClick={(e) => { const b = (e.target as HTMLElement).closest('button'); if (b) (b as HTMLElement).blur(); }}>
      <div className="sc-head">
        {sbComp ? (
          <>
            <Drop icon={scope === 'script' ? <L.ScrollText /> : scope === 'chapter' ? <L.BookOpen /> : <L.Clapperboard />} label={scope === 'script' || !section ? 'Full script' : section.title}
              title="what the timeline shows: the full script, a chapter or a scene of its outline" className="sbs-outline-panel">{(close) => (
              <TreePick items={outline} value={shown} check storeKey="storyboard-outline" placeholder="Search scenes…" label="the script's outline"
                onPick={(it) => { pick(it.id ? { scope: rows.find((r) => r.id === it.id)?.kind === 'chapter' ? 'chapter' : 'scene', id: it.id } : { scope: 'script', id: '' }); close(); }} />
            )}</Drop>
            {section ? (
              <>
                <button className="sc-hb ico" disabled={!near.prev} onClick={() => go(near.prev)} title={near.prev ? `previous ${section.unit}: ${near.prev.title}` : `this is the first ${section.unit}`} aria-label={`previous ${section.unit}`}><L.ChevronLeft /></button>
                <button className="sc-hb ico" disabled={!near.next} onClick={() => go(near.next)} title={near.next ? `next ${section.unit}: ${near.next.title}` : `this is the last ${section.unit}`} aria-label={`next ${section.unit}`}><L.ChevronRight /></button>
              </>
            ) : null}
          </>
        ) : null}
        <span className="sc-grow" />
        {note ? <span className="sc-note-msg">{note}</span> : null}
        <span className="sc-tools" ref={setPvSlot} />
        <span className="sc-tools" ref={setSbSlot} />
        {saveState === 'error' ? <span className="sc-save s-error" title={loadError ?? 'the script could not be saved'}>not saved</span> : null}
      </div>
      {sbComp ? (
        <div className="sc-body sbs-body">
          <div className="sbs-tl" style={{ width: sbW }}>
            <Storyboard comp={sbComp} view={view} push={() => pushRef.current()} follow={follow} replaced={replaced} pvOn tools={sbSlot} say={say} headless scope={section ? { title: section.title, ids: section.ids } : null} />
          </div>
          <Splitter dir="x" size={sbW} min={320} max={() => Math.max(360, window.innerWidth - 420)} sign={1} onSize={setSbW} />
          <div className="sbs-pv"><PreviewDock tools={pvSlot} /></div>
        </div>
      ) : (
        <div className="sc-wait sbs-none">
          <L.Clapperboard />
          <span>There is no storyboard yet. It lays the script out in time (by the estimate at the usual pace) and follows what you write in Script.</span>
          <button onClick={make} disabled={!doc.toData().nodes.length}>Make the storyboard from the script</button>
        </div>
      )}
    </div>
  );
};
