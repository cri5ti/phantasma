// The Script stage: one CodeMirror 6 text over Fountain; every chapter and scene a node with a stable id (nodes.ts), saved as
// files under <project>/script/ (doc.ts ↔ server/scriptApi.ts), a registry of characters and places that colours and renames
// them (core/script.ts), versions, and a notes board — a Plan board shown beside the text, its cards tied to words (links.ts).
// Spec: design/script.md · .ideas/scripts2.md
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { search, searchKeymap } from '@codemirror/search';
import { EditorState, Prec, type StateEffect } from '@codemirror/state';
import { drawSelection, EditorView, keymap } from '@codemirror/view';
import * as L from 'lucide-react';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { classify, detect, parseHeading } from '../../core/fountain';
import { uid } from '../../core/project';
import { clock, shortClock, DEFAULT_PACE, PACE_LIMITS, type Layout, type Mark, type Pace } from '../../core/storyboard';
import { layoutFromComp } from '../../core/storyboardComp';
import { combine } from '../../core/storyboardScenes';
import { clearItemTime, parseTime, setDurationAt, setItemDuration } from '../../core/storyboardOps';
import {
  dataFromText, entityColor, entityNamed, moveBefore, nodeId, quoteOf, register, renameEdits, renameEntity, usage, entityAt,
  type Entity, type EntityKind, type ScriptLink,
} from '../../core/script';
import { pl } from '../plan/state';
import { Splitter, usePersistedSize } from '../Resizer';
import { useDismiss } from '../useDismiss';
import { useZoomTarget } from '../viewZoom';
import * as doc from './doc';
import { ChipMenu, InlineEdit, TimeInput } from './InlineEdit';
import { addPlaced, dropPlaced, linkField, links, movePlaced, setPlaced } from './links';
import { nameColor, placeColor, scriptLook, setColors, type Colors } from './look';
import { setLive } from './live';
import { moveBlock, moveNode, nodeAt, nodeField, spans, withNodes } from './nodes';
import { chapterFocus, edgeBars, focusField, setFocus, visibleRange, type Focus } from './focus';
import { IndexView } from './IndexView';
import { Drop } from './Drop';
import { around, rowsOfState, SCOPES, sectionOf, type Scope, type Section, type Unit } from './sections';
import { addNote, ensureBoard } from './notes';
import { dropIfEmpty, hold, release, sweep } from './boards';
import { takeWanted } from './goto';
import { HelpDialog } from './HelpDialog';
import { LinksList, NotesPane } from './NotesPane';
import { slashMenu } from './slash';
import { estimateOf, showLayout, timeColumn } from './time';
import * as sb from './sbSync';
import { PreviewDock, Storyboard, useStoryboardOpen } from './Storyboard';
import { Outline, type Row } from './Outline';
import { PageView } from './PageView';
import { addPage, pageData, removePage, type PageRef } from './pages';
import { store, useStore } from '../store';
import { useSetting } from '../settingsStore';
import { VersionsPanel } from './VersionsPanel';
import * as vs from './versions';
import './script.css';

type Look = 'modern' | 'screenplay' | 'prose';
const LOOKS: { id: Look; label: string; tip: string }[] = [
  { id: 'modern', label: 'Modern', tip: 'display and sans headings, serif text, a colour per character and place' },
  { id: 'screenplay', label: 'Screenplay', tip: 'monospaced, the page layout screenwriters know' },
  { id: 'prose', label: 'Prose', tip: 'a treatment or a story: serif text, calm headings' },
];

interface Info { rows: Row[]; active: string; merged: number; words: number; text: string }
const NO_INFO: Info = { rows: [], active: '', merged: 0, words: 0, text: '' };

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

function infoOf(state: EditorState): Info {
  const head = state.selection.main.head;
  const text = state.doc.toString();
  return { rows: rowsOfState(state), active: nodeAt(state, head)?.id ?? '', merged: Object.keys(state.field(nodeField).merged).length, words: (text.match(/\S+/g) ?? []).length, text };
}

/** the registry's colours by written name (aliases included) */
function colorsOf(reg: Entity[]): Colors {
  const c: Colors = { chars: new Map(), places: new Map() };
  for (const e of reg) for (const n of [e.name, ...e.aliases]) (e.kind === 'character' ? c.chars : c.places).set(n.toUpperCase(), entityColor(e));
  return c;
}

/** what the editor is told to show for a section: its first node and the one after it, and the titles on the bars at its edges */
function focusOf(rows: Row[], s: Section): Focus {
  const n = around(rows, s);
  return { from: s.first, until: s.until, prev: n.prev?.title, next: n.next?.title };
}
const sameFocus = (a: Focus | null, b: Focus | null) => (a === b) || (!!a && !!b && a.from === b.from && a.until === b.until && a.prev === b.prev && a.next === b.next);

/** the edits that come letter by letter */
const TYPED = ['input.type', 'delete', 'undo', 'redo'];

interface Wire { id: string; d: string }

/** where you were when the stage was left (another stage opened, not a script replaced under the editor): the caret, how far down
 *  the screen the line it is on sat, the index of the story or the character / place page that was open — put back on return */
let left: { head: number; anchor: number; off: number; indexOn: boolean; page: PageRef | null } | null = null;

const Z_MIN = 0.6, Z_MAX = 2.6;
const clampZ = (z: number) => Math.max(Z_MIN, Math.min(Z_MAX, z));

export const ScriptScreen: React.FC = () => {
  const status = doc.useDoc((s) => s.status);
  const loadError = doc.useDoc((s) => s.error);
  const replaced = doc.useDoc((s) => s.replaced);
  const saveState = doc.useDoc((s) => s.save);
  const disk = doc.useDoc((s) => s.disk);
  const index = doc.useDoc((s) => s.index);
  const registry = index.registry;

  const host = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const notesHost = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [look, setLookState] = useState<Look>(() => (['modern', 'screenplay', 'prose'].includes(lsGet('mv.script.look') ?? '') ? (lsGet('mv.script.look') as Look) : 'modern'));
  const setLook = (l: Look) => { setLookState(l); lsSet('mv.script.look', l); };
  const [info, setInfo] = useState<Info>(NO_INFO);
  const [outW, setOutW] = usePersistedSize('script.outline', () => 250);
  const [notesW, setNotesW] = usePersistedSize('script.notes', () => 400);
  const [showNotes, setShowNotesState] = useState(() => lsGet('mv.script.notes') === '1');
  const setShowNotes = (v: boolean) => { setShowNotesState(v); lsSet('mv.script.notes', v ? '1' : '0'); };
  const [follow, setFollowState] = useState(() => lsGet('mv.script.follow') !== '0');
  const setFollow = (v: boolean) => { setFollowState(v); lsSet('mv.script.follow', v ? '1' : '0'); };
  const followRef = useRef(follow);
  followRef.current = follow;
  /** the text's zoom: scales the type and the width of the page (a log slider, ctrl / ⌘ + wheel and the trackpad pinch) */
  const [zoom, setZoomState] = useState(() => { const n = Number(lsGet('mv.script.zoom')); return n >= Z_MIN && n <= Z_MAX ? n : 1; });
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  /** the text under this screen height keeps its place while the zoom changes */
  const zoomAnchor = useRef<{ pos: number; off: number } | null>(null);
  const setZoom = (z: number, clientY?: number) => {
    z = clampZ(z);
    if (Math.abs(z - zoomRef.current) < 1e-4) return;
    const v = view.current;
    if (v) {
      const r = v.scrollDOM.getBoundingClientRect();
      const y = Math.max(r.top + 1, Math.min(r.bottom - 1, clientY ?? r.top + r.height / 3));
      const pos = v.posAtCoords({ x: r.left + r.width / 2, y }, false);
      const c = v.coordsAtPos(pos);
      zoomAnchor.current = c ? { pos, off: c.top - r.top } : null;
    }
    zoomRef.current = z;
    setZoomState(z);
    lsSet('mv.script.zoom', String(z));
  };
  useLayoutEffect(() => {
    const v = view.current, a = zoomAnchor.current;
    zoomAnchor.current = null;
    if (!v) return;
    v.requestMeasure(); // the type changed size: CodeMirror measures the lines again
    if (a) requestAnimationFrame(() => { if (view.current === v) v.dispatch({ effects: EditorView.scrollIntoView(Math.min(a.pos, v.state.doc.length), { y: 'start', yMargin: a.off }) }); });
  }, [zoom]);
  useZoomTarget(status === 'ready', { label: 'script', value: zoom, min: Z_MIN, max: Z_MAX, set: (z) => setZoom(z), fit: () => setZoom(1) });
  const [panel, setPanel] = useState<'' | 'versions' | 'links' | 'help'>('');
  // how much is laid out in the text and drawn in the storyboard: the full script, the current chapter or the current scene (focus.ts, sections.ts)
  const [scope, setScopeState] = useState<Scope>(() => { const v = lsGet('mv.script.scope'); return v === 'script' || v === 'chapter' || v === 'scene' ? v : lsGet('mv.script.one') === '0' ? 'script' : 'chapter'; });
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [chapterId, setChapterIdState] = useState(() => lsGet('mv.script.chapter') ?? '');
  const setChapterId = (id: string) => { setChapterIdState(id); lsSet('mv.script.chapter', id); };
  /** the index of the story (every chapter and scene with its timing) covers the text */
  const [indexOn, setIndexOn] = useState(() => !!left?.indexOn);
  // the estimated time column (read only): where each scene, line and paragraph would start at this pace (core/storyboard.ts)
  const [timeOn, setTimeOnState] = useState(() => lsGet('mv.script.time') === '1');
  const setTimeOn = (v: boolean) => { setTimeOnState(v); lsSet('mv.script.time', v ? '1' : '0'); };
  // the project's pace and timing (Settings → Project → Lyrics; the pace button below writes them)
  const paceKeys = [useSetting('script.paceSpeech'), useSetting('script.paceReading'), useSetting('script.gapSame'), useSetting('script.gapOther'), useSetting('script.gapLine'), useSetting('script.minLine'), useSetting('script.minAction'), useSetting('script.emptyScene')];
  const pace = useMemo<Pace>(() => sb.scriptPace(), paceKeys); // eslint-disable-line react-hooks/exhaustive-deps
  const setPace = sb.setScriptPace;
  const [paceOpen, setPaceOpen] = useState(false);
  // the storyboard: a comp of the project that follows the script (core/storyboardComp.ts)
  const sbComp = useStore((s) => combine(s.project.comps));
  const sbId = sbComp?.id;
  const [sbOn, setSbOnState] = useState(() => lsGet('mv.script.sb') === '1');
  const setSbOn = (v: boolean) => { setSbOnState(v); lsSet('mv.script.sb', v ? '1' : '0'); };
  const [sbW, setSbW] = usePersistedSize('script.sb', () => 640);
  const [pvH, setPvH] = usePersistedSize('script.sb.pv', () => 240);
  /** where the preview's transport and the storyboard's tools go: the toolbar above */
  const [pvSlot, setPvSlot] = useState<HTMLElement | null>(null);
  const [sbSlot, setSbSlot] = useState<HTMLElement | null>(null);
  const [outlineOn, setOutlineOnState] = useState(() => lsGet('mv.script.outline') !== '0');
  const setOutlineOn = (v: boolean) => { setOutlineOnState(v); lsSet('mv.script.outline', v ? '1' : '0'); };
  // the preview of the storyboard (the Edit player, silent): its own toggle, docked above the storyboard timeline (or alone)
  const [pvOn, setPvOnState] = useState(() => lsGet('mv.script.sb.pv') === '1');
  const setPvOn = (v: boolean) => { setPvOnState(v); lsSet('mv.script.sb.pv', v ? '1' : '0'); };
  /** a character's, a place's or a note's page, open over the text */
  const [openPage, setOpenPageState] = useState<PageRef | null>(() => (left?.page && pageData(left.page) ? left.page : null));
  const here = useRef({ indexOn: false, page: null as PageRef | null });
  here.current = { indexOn, page: openPage };
  const setOpenPage = (r: PageRef | null) => { if (r) (document.activeElement as HTMLElement | null)?.blur?.(); setOpenPageState(r); if (!r) requestAnimationFrame(() => view.current?.requestMeasure()); };
  const pushRef = useRef<() => void>(() => {});
  const pushNow = useCallback(() => pushRef.current(), []);
  /** the storyboard follows the text now, not when the typing rests (Enter, the text left, the storyboard touched) */
  const settle = useCallback(() => {
    const v = view.current;
    if (!v) return;
    if (doc.current().text !== v.state.doc.toString()) pushRef.current();
    sb.syncPending();
  }, []);
  /** a click on a time of the Time column: the input over it (Time column, `time.ts`) */
  const [timeEdit, setTimeEdit] = useState<{ m: Mark; box: DOMRect } | null>(null);
  const pickTime = useRef<(m: Mark, box: DOMRect) => void>(() => {});
  pickTime.current = (m, box) => setTimeEdit({ m, box });
  const sbFollow = useRef<(() => void) | undefined>(undefined);
  /** the caret was put outside the chapter in view (an undo, a link): show the chapter it is in */
  const strayCaret = useRef<(v: EditorView) => void>(() => {});
  useEffect(() => (status === 'ready' && sbId ? sb.startSync(sb.TYPING_REST) : undefined), [status, sbId, replaced]);
  // the preview plays the open composition: while it shows, the storyboard is the open one (and what was open comes back after)
  useStoryboardOpen(pvOn, sbId);
  const [times, setTimes] = useState<Layout | null>(null);
  const timeRef = useRef<{ on: boolean; pace: Pace }>({ on: timeOn, pace });
  timeRef.current = { on: timeOn, pace };
  const timeT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshTimes = (soon = false) => {
    clearTimeout(timeT.current);
    const go = () => {
      const v = view.current;
      if (!v) return;
      if (!timeRef.current.on) { setTimes(showLayout(v, null)); return; }
      // once the storyboard exists the times are its own (what the person set); before that, the estimate at the chosen pace
      // (the nodes carry the script's ids: a click on a time says which node and line it is)
      const c = sb.storyboard();
      if (doc.current().text !== v.state.doc.toString()) pushRef.current();
      const nodes = doc.toData().nodes;
      setTimes(showLayout(v, c ? layoutFromComp(c, nodes) : estimateOf(nodes, timeRef.current.pace)));
    };
    if (soon) timeT.current = setTimeout(go, 250); else go();
  };
  /** a label being renamed where it stands: 'e:ID' (a character or a place), 'n:ID' (a chapter or scene) */
  const [editing, setEditing] = useState<string | null>(null);
  /** F2 on a name in the text */
  const [rename, setRename] = useState<{ kind: EntityKind; name: string; count: number; x: number; y: number } | null>(null);
  /** a double-clicked INT / EXT or time-of-day chip */
  const [chip, setChip] = useState<{ kind: 'ie' | 'tod'; from: number; to: number; x: number; y: number; current: string } | null>(null);
  const [note, setNote] = useState('');
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = useCallback((m: string) => { setNote(m); clearTimeout(noteTimer.current); noteTimer.current = setTimeout(() => setNote(''), 5000); }, []);
  const [wires, setWires] = useState<Wire[]>([]);
  const [orphans, setOrphans] = useState<Set<string>>(new Set());
  const [notesBoard, setNotesBoard] = useState('');
  const fileIn = useRef<HTMLInputElement>(null);

  // load the files; check them against the disk whenever the window gets back the focus
  useEffect(() => {
    void doc.ensure();
    const f = () => void doc.check();
    window.addEventListener('focus', f);
    return () => window.removeEventListener('focus', f);
  }, []);

  /** the registry, now: a handler reads it fresh (the editor outlives renders) */
  const reg = () => doc.docUI().index.registry;

  /** names the text has that the registry does not: new entities. `settled`: the line the caret is on is left out (a name half typed) */
  const autoRegister = (settled: boolean) => {
    const v = view.current;
    if (!v) return;
    let text = v.state.doc.toString();
    if (settled) {
      const ln = v.state.doc.lineAt(v.state.selection.main.head);
      text = text.slice(0, ln.from) + text.slice(ln.to);
    }
    const r = register(reg(), detect(text));
    if (r.added.length) doc.edit((i) => ({ ...i, registry: register(i.registry, detect(text)).registry }));
  };

  // the editor: built once the files are loaded, and again whenever the script was replaced from outside it (a version, an import)
  useEffect(() => {
    if (status !== 'ready' || !host.current) return;
    const cur = doc.current();
    let pushT: ReturnType<typeof setTimeout> | undefined;
    let regT: ReturnType<typeof setTimeout> | undefined;
    let settleT: ReturnType<typeof setTimeout> | undefined;
    const settleSoon = () => { clearTimeout(settleT); settleT = setTimeout(settle, 30); };
    const push = () => {
      clearTimeout(pushT);
      const st = v.state, f = st.field(nodeField);
      doc.note(st.doc.toString(), f.nodes, st.field(linkField), f.merged);
    };
    const moveSel = (dir: -1 | 1) => (ev: EditorView) => {
      const n = nodeAt(ev.state, ev.state.selection.main.head);
      const tr = n && moveNode(ev.state, n.id, dir);
      if (!tr) return true;
      ev.dispatch({ ...tr, scrollIntoView: true });
      return true;
    };
    const openRename = (ev: EditorView) => {
      const head = ev.state.selection.main.head;
      const text = ev.state.doc.toString();
      const e = entityAt(text, head);
      if (!e) return false;
      const c = ev.coordsAtPos(head);
      setRename({ ...e, count: renameEdits(text, e.kind, e.name, `${e.name}~`).length, x: c?.left ?? 320, y: (c?.bottom ?? 300) + 6 });
      return true;
    };
    // with the caret scrolled out of sight the first ↑ / ↓ brings it back into view instead of moving from where it is not
    // seen (CodeMirror would otherwise move it from the estimated position and land lines away)
    const reveal = (ev: EditorView) => {
      const head = ev.state.selection.main.head;
      const c = ev.coordsAtPos(head), r = ev.scrollDOM.getBoundingClientRect();
      if (c && c.bottom > r.top && c.top < r.bottom) return false;
      ev.dispatch({ effects: EditorView.scrollIntoView(head, { y: 'center' }) });
      return true;
    };
    const openChip = (e: MouseEvent, ev: EditorView) => {
      const t = (e.target as HTMLElement | null)?.closest?.('.sc-ie, .sc-tod') as HTMLElement | null;
      if (!t) return false;
      const line = ev.state.doc.lineAt(ev.posAtDOM(t));
      const l = classify(ev.state.doc.toString())[line.number - 1];
      const kind = t.classList.contains('sc-ie') ? 'ie' : 'tod';
      const r = l.kind === 'heading' ? (kind === 'ie' ? l.prefix : l.todAt) : undefined;
      if (!r) return false;
      const box = t.getBoundingClientRect();
      setChip({ kind, from: line.from + r[0], to: line.from + r[1], x: box.left, y: box.bottom + 4, current: ev.state.sliceDoc(line.from + r[0], line.from + r[1]) });
      e.preventDefault();
      return true;
    };
    const clickLink = (e: MouseEvent) => {
      const t = (e.target as HTMLElement | null)?.closest?.('[data-link]') as HTMLElement | null;
      const l = t && doc.docUI().index.links.find((x) => x.id === t.dataset.link);
      if (l) showCard(l);
      return false;
    };
    const dropCard = (e: DragEvent, ev: EditorView) => {
      const raw = e.dataTransfer?.getData('application/x-mv-plan-cards');
      if (!raw) return false;
      const pos = ev.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos == null) return false;
      try {
        const j = JSON.parse(raw) as { board: string; ids: string[] };
        const w = ev.state.wordAt(pos);
        if (!w || !j.ids?.length) return false;
        e.preventDefault();
        ev.dispatch({ selection: { anchor: w.from, head: w.to } });
        for (const id of j.ids) tie(j.board, id);
        return true;
      } catch { return false; }
    };
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: cur.text,
        extensions: [
          withNodes(cur.marks.length ? cur.marks : [{ id: nodeId(), from: 0 }], cur.merged),
          chapterFocus, links, history(), drawSelection(), EditorView.lineWrapping, search({ top: true }), slashMenu, scriptLook, timeColumn((m, box) => pickTime.current(m, box)),
          Prec.high(keymap.of([
            { key: 'Alt-Shift-ArrowUp', run: moveSel(-1) }, { key: 'Alt-Shift-ArrowDown', run: moveSel(1) }, { key: 'F2', run: openRename },
            { key: 'ArrowUp', run: reveal }, { key: 'ArrowDown', run: reveal },
            { key: 'Alt-Enter', run: () => { newNote(); return true; } }, { key: 'Alt-l', run: () => { tieSelected(); return true; } },
          ])),
          EditorView.domEventHandlers({ blur: () => { settleSoon(); }, dblclick: openChip, click: (e) => clickLink(e), drop: dropCard }),
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
          EditorView.contentAttributes.of({ spellcheck: 'true', autocapitalize: 'off' }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged || u.selectionSet) { setInfo(infoOf(u.state)); sbFollow.current?.(); strayCaret.current(u.view); }
            if (u.docChanged) {
              clearTimeout(pushT); pushT = setTimeout(push, 250);
              // the estimate follows the typing; a storyboard's times come with its sync (`onSync`)
              if (timeRef.current.on && !sb.storyboard()) refreshTimes(true);
              // letters wait for the typing to rest; anything else (Enter, a paste, a rename, a move) is a finished change
              if (!u.transactions.every((t) => !t.docChanged || TYPED.some((e) => t.isUserEvent(e)))) settleSoon();
            }
            // a name is registered when the caret has left its line (a moment after: a line crossed on the way is not "left")
            if (u.docChanged || u.selectionSet) { clearTimeout(regT); regT = setTimeout(() => autoRegister(true), 500); }
          }),
        ],
      }),
    });
    view.current = v;
    pushRef.current = push;
    setLive({ view: v, push, replaced });
    (window as any).__scriptView = v; // for the headless checks
    v.dispatch({ effects: [setPlaced.of(cur.placed), setColors.of(colorsOf(cur.index.registry))] });
    setInfo(infoOf(v.state));
    autoRegister(false);
    refreshTimes();
    // coming back to the stage: the caret where it was, the line it is on at the same height of the screen
    const back = left;
    left = null; // once: a script replaced under the editor opens at the top as before
    if (back) {
      const n = v.state.doc.length;
      const anchor = Math.min(back.anchor, n), head = Math.min(back.head, n);
      v.dispatch({ selection: { anchor, head } });
      // the chapter in view is applied by the effects below: scroll once it is, and again when the layout has settled
      const place = () => { if (view.current === v) v.dispatch({ effects: EditorView.scrollIntoView(head, { y: 'start', yMargin: back.off }) }); };
      requestAnimationFrame(() => { place(); requestAnimationFrame(place); });
    }
    const mine = replaced;
    return () => {
      clearTimeout(pushT); clearTimeout(regT); clearTimeout(settleT); clearTimeout(timeT.current);
      // leaving the stage (not being rebuilt from a replaced script): hand the text over and save it, and note where we were
      if (doc.docUI().replaced === mine) {
        push(); void doc.flush();
        const sel = v.state.selection.main, c = v.coordsAtPos(sel.head), r = v.scrollDOM.getBoundingClientRect();
        left = { head: sel.head, anchor: sel.anchor, off: c && r.height ? Math.max(0, Math.min(r.height - 40, c.top - r.top)) : 120, indexOn: here.current.indexOn, page: here.current.page };
      }
      v.destroy();
      view.current = null;
      setLive(null);
      if ((window as any).__scriptView === v) delete (window as any).__scriptView;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, replaced]);

  // the time column on / off, at another pace, or the storyboard's times changed (a drag there, a time typed, the sync)
  useEffect(() => { if (status === 'ready') refreshTimes(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeOn, pace, status, sbComp]);

  // …and after a sync that changed no time: the lines may stand elsewhere
  useEffect(() => sb.onSync(() => { if (timeRef.current.on) refreshTimes(); }), []); // eslint-disable-line react-hooks/exhaustive-deps

  // the registry's colours reach the text
  useEffect(() => { view.current?.dispatch({ effects: setColors.of(colorsOf(registry)) }); }, [registry, replaced, status]);

  // the trackpad pinch arrives as ctrl + wheel with small deltas (a mouse wheel with ctrl sends big ones: clamped, so a notch is no jump)
  useEffect(() => {
    const el = host.current;
    if (status !== 'ready' || !el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const d = Math.max(-50, Math.min(50, e.deltaY * unit));
      setZoom(zoomRef.current * Math.exp(-d * 0.012), e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  // ---- the notes board ---------------------------------------------------------------------------------------------
  useEffect(() => {
    if (!showNotes || status !== 'ready') return;
    const b = ensureBoard();
    setNotesBoard(b);
    hold(b);
    const prev = pl.get().board;
    pl.open(b);
    return () => { pl.open(prev); release(b); dropIfEmpty(b); }; // no note on it: no board
  }, [showNotes, status]);

  // boards of items that were left empty (a crash, an editor closed with a page open) go; and a click in the Plan on the
  // script icon of a board opens that item here
  useEffect(() => {
    if (status !== 'ready') return;
    sweep();
    const w = takeWanted();
    if (w && w.t !== 'notes' && pageData(w)) setOpenPage(w);
    else if (w?.t === 'notes') setShowNotes(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  /** the words to tie: the selection (cut at the end of its node), else the word at the caret */
  const wordsNow = () => {
    const v = view.current;
    if (!v) return null;
    const st = v.state, sel = st.selection.main;
    let from = sel.from, to = sel.to;
    if (from === to) { const w = st.wordAt(from); if (!w) return null; from = w.from; to = w.to; }
    const n = nodeAt(st, from);
    if (!n) return null;
    to = Math.min(to, n.to);
    return to > from ? { from, to, n } : null;
  };

  /** tie the words to a card (a new link, or — `reuse` — the words of an existing one) */
  const tie = (board: string, card: string, reuse?: string) => {
    const v = view.current, w = wordsNow();
    if (!v || !w) { say('Select some words (or put the caret in a word) first'); return false; }
    const text = v.state.doc.toString();
    const id = reuse ?? uid('l');
    const base = { node: w.n.id, from: w.from - w.n.from, to: w.to - w.n.from, ...quoteOf(text, w.from, w.to) };
    const all = doc.docUI().index.links;
    const link: ScriptLink = reuse ? { ...all.find((l) => l.id === reuse)!, ...base, orphan: undefined } : { id, ...base, target: { t: 'card', board, id: card } };
    v.dispatch({ effects: reuse ? movePlaced.of({ id, from: w.from, to: w.to }) : addPlaced.of({ id, from: w.from, to: w.to }) });
    doc.setLinks(reuse ? all.map((l) => (l.id === reuse ? link : l)) : [...all, link], v.state.field(linkField));
    return true;
  };
  /** a new card for the words, tied to them */
  const newNote = () => {
    const w = wordsNow();
    const v = view.current;
    if (!w || !v) { say('Select some words (or put the caret in a word) for the note'); return; }
    if (!showNotes) setShowNotes(true);
    const b = ensureBoard();
    setNotesBoard(b);
    const quote = v.state.sliceDoc(w.from, w.to);
    const card = addNote(b, quote);
    if (tie(b, card)) { pl.set({ sel: [card], focus: { id: card, n: Date.now(), edit: true } }); }
  };
  /** the card chosen on the board, tied to the words */
  const tieSelected = () => {
    const b = doc.docUI().index.notes;
    const sel = pl.get().sel;
    if (!b || pl.get().board !== b || !sel.length) { say('Choose a card on the notes board first'); return; }
    for (const c of sel) tie(b, c);
    say(`Tied ${sel.length === 1 ? 'the card' : `${sel.length} cards`} to the words`);
  };
  const showCard = (l: ScriptLink) => {
    if (l.target.board !== doc.docUI().index.notes && l.target.board !== pl.get().board) return;
    if (!showNotes) setShowNotes(true);
    pl.set({ sel: [l.target.id], focus: { id: l.target.id, n: Date.now() } });
  };
  const jumpTo = (l: ScriptLink) => {
    const v = view.current;
    const p = v?.state.field(linkField).find((x) => x.id === l.id);
    if (!v || !p || p.orphan) return;
    v.dispatch({ selection: { anchor: p.from, head: p.to }, effects: EditorView.scrollIntoView(p.from, { y: 'center' }) });
    v.focus();
    setPanel('');
  };
  const unlink = (id: string) => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ effects: dropPlaced.of(id) });
    doc.setLinks(doc.docUI().index.links.filter((l) => l.id !== id), v.state.field(linkField));
  };
  const reattach = (id: string) => {
    const l = doc.docUI().index.links.find((x) => x.id === id);
    if (l && tie(l.target.board, l.target.id, id)) { setPanel(''); say('Tied to the selected words'); }
  };

  // wires between the words and their cards, and "follow": the board shows the cards of the words in view
  useEffect(() => {
    if (!showNotes || status !== 'ready') { setWires([]); return; }
    let raf = 0, last = '', lastFollow = '';
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const v = view.current, body = bodyRef.current, hostEl = notesHost.current;
      if (!v || !body || !hostEl) return;
      const br = body.getBoundingClientRect(), sr = v.scrollDOM.getBoundingClientRect(), hr = hostEl.getBoundingClientRect();
      const ls = doc.docUI().index.links;
      const out: Wire[] = [], visible: string[] = [], orph = new Set<string>();
      for (const p of v.state.field(linkField)) {
        if (p.orphan) { orph.add(p.id); continue; }
        const l = ls.find((x) => x.id === p.id);
        const c = l && v.coordsAtPos(p.to, -1);
        if (!l || !c || c.bottom < sr.top || c.top > sr.bottom) continue;
        visible.push(l.target.id);
        const el = hostEl.querySelector(`.bcard[data-id="${CSS.escape(l.target.id)}"]`);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.bottom < hr.top || r.top > hr.bottom || r.right < hr.left || r.left > hr.right) continue;
        const x1 = c.right - br.left, y1 = (c.top + c.bottom) / 2 - br.top;
        const x2 = Math.max(r.left, hr.left) - br.left, y2 = Math.min(Math.max((r.top + r.bottom) / 2, hr.top), hr.bottom) - br.top;
        const mx = (x1 + x2) / 2;
        out.push({ id: p.id, d: `M${x1.toFixed(1)},${y1.toFixed(1)} C${mx.toFixed(1)},${y1.toFixed(1)} ${mx.toFixed(1)},${y2.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}` });
      }
      const key = out.map((o) => o.id + o.d).join('|');
      if (key !== last) { last = key; setWires(out); }
      const ok = [...orph].sort().join();
      setOrphans((o) => ([...o].sort().join() === ok ? o : orph));
      const fk = visible.join();
      if (fk !== lastFollow) {
        lastFollow = fk;
        if (followRef.current && visible.length && !hostEl.contains(document.activeElement)) pl.set({ focus: { id: visible[0], n: Date.now() } });
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [showNotes, status, notesBoard]);

  // ---- the registry, the outline -------------------------------------------------------------------------------------
  const use = useMemo(() => usage(registry, info.text), [registry, info.text]);
  const cast = registry.filter((e) => e.kind === 'character');
  const places = registry.filter((e) => e.kind === 'place');
  const colorOfPlace = (n: string) => { const e = entityNamed(registry, 'place', n); return e ? entityColor(e) : placeColor(n); };

  /** the effects that bring the chapter holding `pos` into view (none when it is in view already, or all of the script shows) */
  const reveal = (v: EditorView, pos: number): StateEffect<unknown>[] => {
    if (scopeRef.current === 'script') return [];
    const r = visibleRange(v.state);
    if (r && pos >= r.from && pos <= r.to) return [];
    const rows = infoOf(v.state).rows;
    const id = nodeAt(v.state, pos)?.id;
    const sec = id ? sectionOf(rows, id, scopeRef.current as Unit) : null;
    if (!sec) return [];
    setChapterId(sec.first);
    return [setFocus.of(focusOf(rows, sec))];
  };
  const go = (from: number) => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ selection: { anchor: from }, effects: [...reveal(v, from), EditorView.scrollIntoView(from, { y: 'start', yMargin: 60 })] });
    v.focus();
  };
  strayCaret.current = (v) => {
    if (scopeRef.current === 'script') return;
    const r = visibleRange(v.state), head = v.state.selection.main.head;
    if (!r || (head >= r.from && head <= r.to)) return;
    setTimeout(() => {
      const w = view.current;
      if (w && w === v) w.dispatch({ effects: [...reveal(w, w.state.selection.main.head), EditorView.scrollIntoView(w.state.selection.main.head, { y: 'center' })] });
    }, 0);
  };
  const setScope = (sc: Scope) => {
    setScopeState(sc);
    scopeRef.current = sc;
    lsSet('mv.script.scope', sc);
    const v = view.current;
    const id = v && nodeAt(v.state, v.state.selection.main.head)?.id;
    const sec = sc !== 'script' && v && id ? sectionOf(infoOf(v.state).rows, id, sc) : null;
    if (sec) setChapterId(sec.first); // the one the caret is in
  };
  const startOf = (id: string) => view.current ? spans(view.current.state).find((s) => s.id === id)?.from ?? 0 : 0;
  /** dropped in the outline: a chapter with its scenes (or a scene) moves before another; the text, ids and links go along as one undo step */
  const reorderNodes = (ids: string[], before: string | null) => {
    const v = view.current;
    const tr = v && moveBlock(v.state, ids, before);
    if (v && tr) v.dispatch({ ...tr, scrollIntoView: true });
  };
  const reorderEntity = (id: string, before: string | null) => doc.edit((i) => {
    const kind = i.registry.find((e) => e.id === id)?.kind;
    return { ...i, registry: moveBefore(i.registry, id, before, (e) => e.kind === kind) };
  });
  const reorderPage = (id: string, before: string | null) => doc.edit((i) => ({ ...i, pages: moveBefore(i.pages ?? [], id, before) }));
  const total = Math.max(1, info.rows.reduce((a, r) => a + r.len, 0));
  // ---- the outline's own scope: the script, or one chapter (its first row's id) -------------------------------------------
  const [outScope, setOutScopeState] = useState(() => lsGet('mv.script.outscope') ?? '');
  const setOutScope = (id: string) => { setOutScopeState(id); lsSet('mv.script.outscope', id); };
  const outOptions = useMemo(() => {
    const rows = info.rows;
    const o: { id: string; title: string; level: number }[] = [];
    if (rows[0] && rows[0].kind !== 'chapter' && rows.some((r) => r.kind === 'chapter')) o.push({ id: rows[0].id, title: 'Opening', level: 0 });
    const base = Math.min(...rows.filter((r) => r.kind === 'chapter').map((r) => r.level));
    for (const r of rows) if (r.kind === 'chapter') o.push({ id: r.id, title: r.title || r.heading || '(chapter)', level: Math.max(0, r.level - base) });
    return o;
  }, [info.rows]);
  const outSec = useMemo(() => (outScope ? sectionOf(info.rows, outScope) : null), [outScope, info.rows]);
  const outUse = useMemo(() => {
    if (!outSec) return null;
    let from = 0;
    for (let i = 0; i < outSec.a; i++) from += info.rows[i].len;
    let to = from;
    for (let i = outSec.a; i < outSec.b; i++) to += info.rows[i].len;
    return usage(registry, info.text.slice(from, to));
  }, [outSec, registry, info.text, info.rows]);
  // the outline follows the caret into another chapter
  useEffect(() => {
    if (!outSec || outSec.ids.includes(info.active)) return;
    const to = sectionOf(info.rows, info.active);
    if (to) setOutScope(to.first);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.active]);
  const refocus = () => view.current?.focus();

  // ---- how much is shown -------------------------------------------------------------------------------------------
  /** the chapter or scene in view: the one remembered, else the one the caret is in, else the first (null: all shows — the full script, or no chapters) */
  const section = useMemo(() => {
    if (scope === 'script') return null;
    const rows = info.rows;
    return sectionOf(rows, chapterId, scope) ?? sectionOf(rows, info.active, scope) ?? (rows[0] ? sectionOf(rows, rows[0].id, scope) : null);
  }, [scope, info.rows, info.active, chapterId]);
  // the same object while the section is the same (the rows are new at every key): Storyboard is memoised
  const sbKey = section ? JSON.stringify([section.title, section.ids]) : '';
  const sbScope = useMemo(() => (section ? { title: section.title, ids: section.ids } : null), [sbKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const wanted = useMemo(() => (section ? focusOf(info.rows, section) : null), [section, info.rows]);
  // the editor is told which chapter to show (and the caret goes there when it is outside)
  useEffect(() => {
    const v = view.current;
    if (status !== 'ready' || !v || (!wanted && !v.state.field(focusField))) return;
    if (!sameFocus(v.state.field(focusField), wanted)) v.dispatch({ effects: setFocus.of(wanted) });
    const r = visibleRange(v.state), head = v.state.selection.main.head;
    if (r && (head < r.from || head > r.to)) v.dispatch({ selection: { anchor: r.from }, effects: EditorView.scrollIntoView(r.from, { y: 'start' }) });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted?.from, wanted?.until, wanted?.prev, wanted?.next, status, replaced]);
  // the bars at the edges of the chapter go to its neighbours
  useEffect(() => {
    edgeBars.go = (dir) => {
      const v = view.current, f = v?.state.field(focusField);
      const cur = v && f ? sectionOf(infoOf(v.state).rows, f.from, scopeRef.current as Unit) : null;
      const to = v && cur ? around(infoOf(v.state).rows, cur)[dir] : null;
      if (to) go(startOf(to.first));
    };
    return () => { edgeBars.go = () => {}; };
  });

  // ---- the index of the story: the timings of every chapter and scene (the storyboard's, else the estimate)
  const [ixRev, setIxRev] = useState(0);
  useEffect(() => {
    if (!indexOn) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = doc.onChange(() => { clearTimeout(t); t = setTimeout(() => setIxRev((r) => r + 1), 200); });
    return () => { off(); clearTimeout(t); };
  }, [indexOn]);
  const ixTimes = useMemo(() => {
    if (!indexOn) return null;
    const c = sb.storyboard();
    const nodes = doc.toData().nodes;
    return { layout: c ? layoutFromComp(c, nodes) : estimateOf(nodes, pace), estimated: !c };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indexOn, ixRev, info.rows, pace, sbComp]);
  /** leave the index (it covers the text) and then do `fn`: the text is laid out again first */
  const leaveIndex = (fn?: () => void) => {
    if (!indexOn) { fn?.(); return; }
    setIndexOn(false);
    requestAnimationFrame(() => { view.current?.requestMeasure(); fn?.(); });
  };
  const openIndex = () => { pushRef.current(); setOpenPage(null); setIndexOn(true); };

  /** rename a character or a place everywhere it is written: the registry and the words, one undo step (a name that is already used merges the two) */
  const renameById = (id: string, to: string) => {
    const v = view.current;
    if (!v) return;
    const r = renameEntity(reg(), v.state.doc.toString(), id, to);
    if (!r) return;
    const e = reg().find((x) => x.id === id)!;
    v.dispatch({ changes: r.edits, userEvent: 'input.rename' });
    doc.edit((i) => ({ ...i, registry: r.registry }));
    say(`${e.name} → ${(r.mergedInto?.name ?? to).toUpperCase()}: ${r.edits.length} ${r.edits.length === 1 ? 'place' : 'places'}${r.mergedInto ? ' (merged into the existing one)' : ''}`);
  };
  /** F2: by the name written in the text (it is registered first when the caret has only just left it) */
  const renameByName = (kind: EntityKind, name: string, to: string) => {
    const v = view.current;
    if (!v) return;
    autoRegister(false);
    const e = entityNamed(reg(), kind, name);
    if (e) renameById(e.id, to);
  };
  const removeEntity = (id: string) => doc.edit((i) => ({ ...i, registry: i.registry.filter((e) => e.id !== id) }));
  /** a chapter or scene renamed from the outline: its heading line is rewritten, the node keeps its id */
  const renameNode = (id: string, text: string) => {
    const v = view.current;
    const sp = v && spans(v.state).find((x) => x.id === id);
    if (!v || !sp) return;
    const line = v.state.doc.lineAt(sp.from);
    const l = sp.line;
    let ins: string;
    if (l.kind === 'chapter') ins = `${'#'.repeat(l.level ?? 1)} ${text}`;
    else { ins = parseHeading(text) ? text : `.${text}`; ins += /\s+#[\w.-]+#\s*$/.exec(l.text)?.[0] ?? ''; }
    v.dispatch({ changes: { from: line.from, to: line.to, insert: ins }, userEvent: 'input.rename' });
  };
  const done = () => { setEditing(null); refocus(); };
  /** an example from the help, after the line the caret is on (a blank line between) */
  const insertText = (t: string) => {
    const v = view.current;
    if (!v) return;
    const ln = v.state.doc.lineAt(v.state.selection.main.head);
    const lead = ln.text.trim() ? '\n\n' : ln.number === 1 || !v.state.doc.line(ln.number - 1).text.trim() ? '' : '\n';
    const ins = `${lead}${t}\n`;
    v.dispatch({ changes: { from: ln.to, insert: ins }, selection: { anchor: ln.to + ins.length }, scrollIntoView: true, userEvent: 'input.paste' });
    v.focus();
  };

  // ---- files in and out -----------------------------------------------------------------------------------------------
  const importFile = async (f: File) => {
    const text = await f.text();
    const d = dataFromText(text);
    if (vs.changed()) await vs.save(`before importing ${f.name}`, 'auto');
    else await doc.flush();
    await doc.replace(d, { registry: true });
    say(`Imported ${f.name}: ${d.nodes.length} ${d.nodes.length === 1 ? 'node' : 'nodes'} (the old script is in Versions)`);
  };
  const exportFile = () => {
    const v = view.current;
    if (!v) return;
    const url = URL.createObjectURL(new Blob([v.state.doc.toString()], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'script.fountain';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const ver = index.version;
  /** the storyboard comp, made from the script on first use; false when the script is not there yet */
  const needStoryboard = () => {
    if (sbComp) return true;
    if (!sb.ensureStoryboard(pace)) return false;
    say('Storyboard made from the script: the times are its estimate, set them by dragging');
    return true;
  };
  /** a time typed in the Time column: the storyboard is made if there is none (its times are the estimate until now), then the time is set */
  const applyTime = (m: Mark, text: string) => {
    setTimeEdit(null);
    const v = view.current;
    if (!v) return;
    if (!sbComp && !sb.ensureStoryboard(pace)) return;
    pushRef.current();
    const c = sb.storyboard();
    if (!c) return;
    const span = m.kind === 'scene' || m.kind === 'chapter'; // what is typed anywhere in the column is how long it lasts
    // nothing, 0 or a dash takes the time off a paragraph: its block leaves the storyboard
    const clear = !span && /^\s*(-|—|0(\.0*)?\s*s?)?\s*$/i.test(text);
    const t = clear ? 0 : parseTime(text, m.set ? m.dur : 0);
    if (t === null) { say('A length like 6 s, 1:05 or 1:05.5 (+3 / -2 from now)'); return; }
    const nodes = doc.toData().nodes;
    const r = clear ? clearItemTime(c, { node: m.node, index: m.index }, sb.sbOpts()) : span ? setDurationAt(c, nodes, m.node, Math.max(0, t), sb.sbOpts()) : setItemDuration(c, nodes, { node: m.node, index: m.index }, Math.max(0, t), { on: c.storyboard?.ripple !== false }, sb.sbOpts());
    if (r.say) say(r.say);
    if (r.comp !== c) sb.commitSb(r.comp, 'Storyboard · time');
    refreshTimes();
    requestAnimationFrame(() => v.focus());
  };
  const closePageOf = (id: string) => setOpenPageState((o) => (o?.id === id ? null : o));

  if (status !== 'ready') {
    return (
      <div className={`scriptscreen sc-look-${look}`}>
        <div className="sc-wait">
          {status === 'error' ? <><L.TriangleAlert /> <span>The script could not be opened: {loadError}</span> <button onClick={() => void doc.reload()}>Try again</button></> : <span>opening the script…</span>}
        </div>
      </div>
    );
  }

  const seg = (on: boolean, set: (v: boolean) => void, icon: React.ReactNode, label: string, tip: string, extra?: React.ReactNode) => (
    <button className={on ? 'on' : ''} onClick={() => set(!on)} title={tip}>{icon}<span>{label}</span>{extra}</button>
  );

  return (
    <div className={`scriptscreen sc-look-${look} ${timeOn ? 'sc-time-on' : ''}`} style={{ ['--z' as string]: zoom }} onClick={(e) => { const b = (e.target as HTMLElement).closest('button'); if (b) (b as HTMLElement).blur(); }}>
      <div className="sc-head">
        <button className={`sc-tiny ${panel === 'help' ? 'on' : ''}`} onClick={() => setPanel(panel === 'help' ? '' : 'help')} title="help: the syntax, the shortcuts, and example scenes" aria-label="help"><L.CircleHelp /></button>
        <span className="sc-seg sc-views">
          {seg(outlineOn, setOutlineOn, <L.ListTree />, 'Outline', 'the outline: chapters and scenes, the cast, the locations and your notes')}
          {seg(timeOn, setTimeOn, <L.Timer />, 'Time', 'show the time beside the text: where each scene and line starts (the estimate at the chosen pace until a storyboard exists, then its own times). Click a time to type another. A descriptive paragraph has no time (-) until you give it one: then it is a block in the storyboard', timeOn && times ? <small className="sc-vname">≈ {clock(times.total)}</small> : null)}
          <button className={sbComp && sbOn ? 'on' : ''} title={sbComp ? 'the storyboard timeline beside the text: the script\'s time, vertical. It is a comp in Edit too, and follows what you write' : 'make a storyboard: the script laid out in time (by the estimate), a timeline beside the text and a comp in Edit that follows what you write'}
            onClick={() => { if (sbComp && sbOn) setSbOn(false); else if (needStoryboard()) setSbOn(true); }}><L.Clapperboard /><span>Storyboard</span></button>
          {seg(showNotes, setShowNotes, <L.StickyNote />, 'Notes', 'the notes board: cards tied to words of the script (⌥↵ makes a note for the selected words)')}
          <button className={sbComp && pvOn ? 'on' : ''} title="preview the storyboard: the pictures and the lines as subtitles, word by word, silent. Click a clip or the timeline to put the playhead there; Space plays."
            onClick={() => { if (sbComp && pvOn) setPvOn(false); else if (needStoryboard()) setPvOn(true); }}><L.MonitorPlay /><span>Preview</span></button>
        </span>
        <Drop icon={scope === 'script' ? <L.ScrollText /> : scope === 'chapter' ? <L.BookOpen /> : <L.Clapperboard />} label={SCOPES.find((x) => x.id === scope)!.label} title="how much to show in the text and the storyboard: the full script, the current chapter, or the current scene" className="sc-scope-panel">{(close) => (
          <>
            {SCOPES.map((x) => <button key={x.id} className={`sc-drop-i ${scope === x.id ? 'on' : ''}`} onClick={() => { setScope(x.id); close(); }} title={x.tip}><L.Check className="sc-chk" />{x.label}</button>)}
          </>
        )}</Drop>
        {timeOn ? (
          <span className="sc-pace-wrap">
            <button className={`sc-hb ${paceOpen ? 'on' : ''}`} onClick={() => setPaceOpen(!paceOpen)} title="the pace the estimate is made at"><L.Gauge /> {pace.speech.toFixed(1)} w/s</button>
            {paceOpen ? (
              <div className="sc-pace" onMouseLeave={() => setPaceOpen(false)}>
                <label title="dialogue: words a second (an average word). 2.6 is about 155 words a minute">Speech
                  <input type="range" min={PACE_LIMITS.speech[0] * 10} max={PACE_LIMITS.speech[1] * 10} value={Math.round(pace.speech * 10)} onChange={(e) => setPace({ speech: Number(e.target.value) / 10 })} />
                  <b>{pace.speech.toFixed(1)} w/s</b><small>{Math.round(pace.speech * 60)} wpm</small>
                </label>
                <label title="action: words a second a reader takes in">Reading
                  <input type="range" min={PACE_LIMITS.reading[0] * 10} max={PACE_LIMITS.reading[1] * 10} value={Math.round(pace.reading * 10)} onChange={(e) => setPace({ reading: Number(e.target.value) / 10 })} />
                  <b>{pace.reading.toFixed(1)} w/s</b><small>{Math.round(pace.reading * 60)} wpm</small>
                </label>
                <button onClick={() => setPace(DEFAULT_PACE)}>Reset</button>
              </div>
            ) : null}
          </span>
        ) : null}
        <Drop icon={<L.Eye />} title="view: the look of the text, and its zoom" className="sc-view-panel">{() => (
          <>
            <div className="sc-drop-h">Look</div>
            {LOOKS.map((l) => <button key={l.id} className={`sc-drop-i ${look === l.id ? 'on' : ''}`} onClick={() => setLook(l.id)} title={l.tip}><L.Check className="sc-chk" />{l.label}</button>)}
            <div className="sc-drop-h">Zoom</div>
            <span className="sc-zoom" title="zoom the text: drag, or pinch / ctrl + wheel over it · double-click to reset">
              <L.ZoomOut />
              <input type="range" min={0} max={1000} value={Math.round((Math.log(zoom / Z_MIN) / Math.log(Z_MAX / Z_MIN)) * 1000)} onDoubleClick={() => setZoom(1)}
                onChange={(e) => setZoom(Z_MIN * Math.pow(Z_MAX / Z_MIN, Number(e.target.value) / 1000))} />
              <L.ZoomIn />
              <button onClick={() => setZoom(1)} title="back to 100%">{Math.round(zoom * 100)}%</button>
            </span>
          </>
        )}</Drop>
        <button className={`sc-hb ${panel === 'versions' ? 'on' : ''}`} onClick={() => setPanel(panel === 'versions' ? '' : 'versions')} title="save the script under a name, or load an older version"><L.History /> {ver ? <span className="sc-vname">{ver.name}{vs.changed() ? ' *' : ''}</span> : 'Versions'}</button>
        <Drop icon={<L.Settings />} title="more: import and export the script" className="sc-cog-panel">{(close) => (
          <>
            <button className="sc-drop-i" onClick={() => { close(); fileIn.current?.click(); }} title="replace the script with a .fountain (or plain text) file — the old one is kept as a version"><L.Upload /> Import…</button>
            <button className="sc-drop-i" onClick={() => { close(); exportFile(); }} title="download the script as a .fountain file"><L.Download /> Export .fountain</button>
          </>
        )}</Drop>
        <input ref={fileIn} type="file" accept=".fountain,.txt,.md,text/plain" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f); }} />
        <span className="sc-grow" />
        {note ? <span className="sc-note-msg">{note}</span> : null}
        <span className="sc-tools" ref={setPvSlot} />
        <span className="sc-tools" ref={setSbSlot} />
        {saveState === 'error' ? <span className="sc-save s-error" title={loadError ?? 'the script could not be saved'}>not saved</span> : null}
      </div>
      {disk || saveState === 'conflict' ? (
        <div className="sc-banner">
          <L.TriangleAlert />
          <span>{saveState === 'conflict' ? 'The script files changed on disk while you were writing, so saving stopped.' : 'The script files changed on disk.'}</span>
          <button onClick={() => void doc.reload()}>Load the files</button>
          <button onClick={() => void doc.keepMine()} title="overwrite the files with what is on this page">Keep mine</button>
        </div>
      ) : null}
      <div className="sc-body" ref={bodyRef}>
        {outlineOn ? (
          <>
            <aside className="sc-outline" style={{ width: outW }}>
              <Outline rows={info.rows} active={info.active} total={total} timeOn={timeOn} times={times} registry={registry} use={use} pages={index.pages ?? []}
                open={openPage} openPage={(r) => { setIndexOn(false); setOpenPage(r); }} addPage={() => { setIndexOn(false); setOpenPage({ t: 'page', id: addPage() }); }} colorOfPlace={colorOfPlace}
                editing={editing} setEditing={setEditing} done={done} renameNode={renameNode} go={(from) => { setOpenPage(null); leaveIndex(() => go(from)); }} startOf={startOf}
                indexOn={indexOn && !openPage} openIndex={openIndex} shown={section?.ids ?? []}
                scope={{ value: outSec ? outScope : '', options: outOptions, ids: outSec?.ids ?? null, use: outUse,
                  set: (id) => { setOutScope(id); if (id) { setOpenPage(null); leaveIndex(() => go(startOf(id))); } } }}
                removeEntity={(id) => { closePageOf(id); removeEntity(id); }} reorderNodes={reorderNodes} reorderEntity={reorderEntity} reorderPage={reorderPage} linksCount={index.links.length} onLinks={() => setPanel(panel === 'links' ? '' : 'links')} />
            </aside>
            <Splitter dir="x" size={outW} min={170} max={() => 420} sign={1} onSize={setOutW} />
          </>
        ) : null}
        <div className="sc-work" style={openPage || indexOn ? { display: 'none' } : undefined}>
          <div className="sc-canvas" ref={host} />
          {sbComp && (sbOn || pvOn) ? (
            <>
              <Splitter dir="x" size={sbW} min={300} max={() => Math.max(340, window.innerWidth - 600)} sign={-1} onSize={setSbW} />
              <div className="sc-sb-wrap" style={{ width: sbW }} onPointerDownCapture={() => flushSync(settle)}>
                {pvOn ? <PreviewDock tools={pvSlot} height={sbOn ? pvH : undefined} /> : null}
                {pvOn && sbOn ? <Splitter dir="y" size={pvH} min={90} max={() => Math.max(120, window.innerHeight - 320)} sign={1} onSize={setPvH} /> : null}
                {sbOn ? <Storyboard comp={sbComp} view={view} push={pushNow} follow={sbFollow} replaced={replaced} pvOn={pvOn} tools={sbSlot} say={say} scope={sbScope} /> : null}
              </div>
            </>
          ) : null}
          {showNotes && notesBoard ? (
            <>
              <Splitter dir="x" size={notesW} min={260} max={() => Math.max(300, window.innerWidth - 700)} sign={-1} onSize={setNotesW} />
              <div className="sc-notes-wrap" style={{ width: notesW }}>
                <NotesPane ref={notesHost} board={notesBoard} head={<>
                  <b>Notes</b>
                  <button className={follow ? 'on' : ''} onClick={() => setFollow(!follow)} title="follow: the board scrolls to the notes of the words you are reading"><L.Crosshair /> Follow</button>
                  <button onClick={newNote} title="a new card for the selected words (⌥↵)"><L.Plus /> Note</button>
                  <button onClick={tieSelected} title="tie the card chosen on the board to the selected words (⌥L)"><L.Link2 /> Tie</button>
                  <button onClick={() => setShowNotes(false)} title="hide the notes board"><L.X /></button>
                </>} />
              </div>
            </>
          ) : null}
        </div>
        {indexOn && !openPage && ixTimes ? (
          <IndexView rows={info.rows} layout={ixTimes.layout} estimated={ixTimes.estimated} colorOfPlace={colorOfPlace} onClose={() => leaveIndex()}
            open={(id) => leaveIndex(() => go(startOf(id)))} />
        ) : null}
        {openPage ? (
          <PageView key={`${openPage.t}:${openPage.id}`} pageRef={openPage} onClose={() => setOpenPage(null)} rename={renameById} used={openPage.t === 'entity' ? use.get(openPage.id) ?? 0 : 0}
            onDelete={openPage.t === 'page' ? () => { const id = openPage.id; setOpenPage(null); removePage(id); } : undefined} />
        ) : null}
        <svg className="sc-wires" aria-hidden>
          {wires.map((w) => <path key={w.id} d={w.d} />)}
        </svg>
      </div>
      {timeEdit ? (
        <TimeInput box={timeEdit.box} value={timeEdit.m.set ? shortClock(timeEdit.m.dur) : ''} hint={timeEdit.m.set ? (timeEdit.m.kind === 'action' ? '0, - or nothing: take the time off' : undefined) : 'a paragraph with a length becomes a block in the storyboard'}
          onCommit={(t) => applyTime(timeEdit.m, t)} onCancel={() => { setTimeEdit(null); view.current?.focus(); }} />
      ) : null}
      {panel === 'help' ? <HelpDialog onClose={() => { setPanel(''); refocus(); }} onInsert={insertText} /> : null}
      {panel === 'versions' ? <VersionsPanel onClose={() => setPanel('')} say={say} /> : null}
      {panel === 'links' ? <LinksList links={index.links} orphans={orphans} onClose={() => setPanel('')} jump={jumpTo} show={(l) => { setPanel(''); showCard(l); }} unlink={unlink} reattach={reattach} /> : null}
      {rename ? (
        <div className="sc-rename" style={{ left: Math.max(8, Math.min(rename.x, window.innerWidth - 300)), top: Math.min(rename.y, window.innerHeight - 90) }}>
          <div className="sc-rename-h">Rename {rename.kind === 'place' ? 'this place' : 'this character'} everywhere <small>{rename.count} {rename.count === 1 ? 'place' : 'places'}</small></div>
          <InlineEdit value={rename.name} width={260} onCommit={(t) => { renameByName(rename.kind, rename.name, t); setRename(null); refocus(); }} onCancel={() => { setRename(null); refocus(); }} />
        </div>
      ) : null}
      {chip ? (
        <ChipMenu
          x={chip.x} y={chip.y} current={chip.current}
          title={chip.kind === 'ie' ? 'inside or outside' : 'time of day'}
          options={chip.kind === 'ie' ? ['INT.', 'EXT.', 'INT./EXT.', 'EST.'] : ['DAY', 'NIGHT', 'DAWN', 'DUSK', 'MORNING', 'AFTERNOON', 'EVENING', 'CONTINUOUS', 'LATER', 'MOMENTS LATER']}
          onClose={() => { setChip(null); refocus(); }}
          onPick={(o) => { view.current?.dispatch({ changes: { from: chip.from, to: chip.to, insert: o }, userEvent: 'input.chip' }); setChip(null); refocus(); }}
        />
      ) : null}
    </div>
  );
};
