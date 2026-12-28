// Plan stage AI side panel. Two tabs on the same chat: "ideas" talks to the configured LLM (Claude / OpenAI), "images"
// makes pictures with the local DreamLite model (and edits a pinned picture by instruction). Pictures and text can be
// dragged onto the canvas (new cards, or onto a card to add the picture to it); cards and pictures can be pinned to
// stay in the conversation for follow-ups. State and chat logic: ai.ts.
import * as L from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { mdBlocks } from '../../core/cardMarkdown';
import { promptPlace } from '../../core/gen';
import { imageUrl, SECTIONS_MIME, TIMELINE } from '../../core/plan';
import { findSkill, invocationOf, openInputs } from '../../core/skills';
import type { SkillAnswer, SkillQuestion } from '../../core/types';
import { setSetting, useSetting } from '../settingsStore';
import { useLLM } from '../usePersist';
import { store, useStore } from '../store';
import { genInfo, imageSize, pinImageCard, pinTextCards, uploadImage, isImageFile, type GenInfo } from './actions';
import { STEP_CHOICES, setSteps, attachFiles, detachFile, setFiles, isTextFile, type ChatFile, setAct, aiNow, clearPins, dropSkill, pinFirst, randomSeed, setOpts, deleteMsg, redoIdeas, redoImages, stopImages, userBefore, stopSlot, loadAI, newThread, pin, pinnedPictures, pinSelection, resolvePins, selectionPins, pinsFor, isPinned, sendIdeas, sendImages, setBoardCtx, setTab, stopIdeas, togglePin, unpin, useAI, type Msg, type Tab } from './ai';
import { useAtOptions } from './Card';
import { Lightbox } from './Lightbox';
import { FileChips, TextPreview } from '../ChatFiles';
import { AskForm } from './skills/AskForm';
import { useCompletion } from './skills/complete';
import { callsSkill, ModelBar } from './skills/ModelBar';
import { openSkills, refreshSkills, useSkills } from './skills/state';
import { pl, usePlan } from './state';

type Provider = 'claude' | 'openai';
const clean = (s: string) => s.replace(/\*\*|__|`/g, '').trim();
interface Part { bullet: boolean; text: string; /** a fenced block: a prompt, kept to the letter */ code?: boolean }
/** an answer as blocks: bullets are separate ideas (each draggable, each one click from a card), fenced blocks are prompts */
const blocks = (t: string): Part[] => mdBlocks(t).map((b): Part => (b.t === 'code' ? { bullet: false, code: true, text: b.code.trim() } : { bullet: b.t === 'li', text: clean(b.v) })).filter((b) => b.text);
const NUMBERED = /@(image|video|audio)_?[1-9]/i;

const dragText = (e: React.DragEvent, text: string) => { e.dataTransfer.setData('text/plain', text); e.dataTransfer.setData('application/x-mv-ai-text', text); e.dataTransfer.effectAllowed = 'copy'; };
const dragImage = (e: React.DragEvent, src: string) => { e.dataTransfer.setData('application/x-mv-chat-image', JSON.stringify({ src })); e.dataTransfer.effectAllowed = 'copy'; };

export const AIPanel: React.FC = () => {
  const tab = useAI((s) => s.tab);
  const list = useAI((s) => s[s.tab]);
  const pins = useAI((s) => s.pins);
  const skill = useAI((s) => s.skill);
  const boardCtx = useAI((s) => s.board);
  const act = useAI((s) => s.act);
  const files = useAI((s) => s.files);
  const fileIn = useRef<HTMLInputElement>(null);
  /** a text file being read (an attached one, or one in a sent message) */
  const [reading, setReading] = useState<{ name: string; text: string; cut?: boolean } | null>(null);
  /** open an attached file: a picture in the viewer (stepping through the pictures it came with), a text file in the reader */
  const openFile = (f: ChatFile, among: ChatFile[]) => {
    if (f.k === 'text') { setReading(f); return; }
    const srcs = among.flatMap((x) => (x.k === 'image' ? [x.src] : []));
    setZoom({ src: f.src, list: srcs });
  };
  const opts = useAI((s) => s.opts);
  const [menu, setMenu] = useState(false);
  const sel = usePlan((s) => s.sel);
  usePlan((s) => s.secSel); // re-render as sections are selected on the plan timeline (counted in selCount)
  const board = usePlan((s) => s.board);
  const project = useStore((s) => s.project);
  const [llm, setLLM] = useLLM('ideas'); // this chat's model, acting or not: its picker sets it (Settings → AI → Models)
  const [svc, setSvc] = useState<Record<Provider, { available: boolean; model: string; models?: string[]; why?: string }> | null>(null);
  const [info, setInfo] = useState<GenInfo | null>(null);
  // the picture size and steps: Settings → AI → Generation → Local pictures (the pickers here set them)
  const size = useSetting('gen.localSize');
  const setSize = (v: string) => setSetting('gen.localSize', v as never);
  const steps = useSetting('gen.localSteps');
  const [count, setCount] = useState(() => Number(localStorage.getItem('mv.imgcount')) || 1);
  const [text, setText] = useState('');
  const [over, setOver] = useState(false);
  const [zoom, setZoom] = useState<{ src: string; list: string[] } | null>(null);
  const [edSize, setEdSize] = useState(() => localStorage.getItem('mv.imgsize.edit') ?? 'match');
  /** an earlier ideas message being reworded: it is sent as a new message, the old one stays */
  const [editing, setEditing] = useState<string | null>(null);
  const [refDims, setRefDims] = useState<{ w: number; h: number } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inRef = useRef<HTMLTextAreaElement>(null);
  const complete = useCompletion(inRef, { at: useAtOptions(promptPlace(project, board, sel)) });
  const skills = useSkills();
  const builtIn = !!skill && findSkill(skills.list, skill)?.scope === 'builtin';
  /** a skill's own questions, to answer before the message goes */
  const [asking, setAsking] = useState<{ text: string; skill: string; questions: SkillQuestion[] } | null>(null);
  // every picture of this conversation, oldest first: what the viewer's arrow keys step through
  const allPics = list.flatMap((m) => m.images ?? []);
  const isBusy = list.some((m) => m.pending);

  useEffect(() => { void loadAI(); fetch('api/llm/status').then((r) => r.json()).then((j) => setSvc(j.llm)).catch(() => { /* no status */ }); void genInfo().then(setInfo).catch(() => { /* none */ }); }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [list, tab]);
  useEffect(() => {
    const f = (e: Event) => { const d = (e as CustomEvent<{ tab: Tab; text?: string }>).detail; if (d.tab) setTab(d.tab); if (d.text !== undefined) setText(d.text); setTimeout(() => inRef.current?.focus(), 30); };
    window.addEventListener('mv-ai-open', f);
    return () => window.removeEventListener('mv-ai-open', f);
  }, []);

  const provider: Provider = svc && !svc[llm.provider]?.available && svc[llm.provider === 'claude' ? 'openai' : 'claude']?.available ? (llm.provider === 'claude' ? 'openai' : 'claude') : llm.provider;
  const llmOk = !svc || svc[provider].available;
  const resolved = resolvePins(pins);
  const pics = pinnedPictures(pins);
  const ref0 = pics[0];
  useEffect(() => { setRefDims(null); if (ref0) void imageSize(ref0).then(setRefDims); }, [ref0]);
  const sz = info?.sizes.find((s) => s.id === size) ?? info?.sizes.find((q) => q.id === '16:9') ?? { w: 1024, h: 576, id: '16:9', label: '' };
  // what is selected and not pinned yet: cards on the canvas, sections on the plan timeline
  const selCount = selectionPins().filter((p) => !isPinned(p)).length;
  const imagesOff = tab === 'images' && info && !info.ready;

  const llmChoice = { provider, model: llm.model && svc?.[provider]?.models?.includes(llm.model) ? llm.model : undefined };
  /** while a `/command` is in the box: the model it goes to */
  const modelBar = tab === 'ideas' && (complete.picking || callsSkill(text, skills.list));
  const send = (t: string, o?: { answers?: SkillAnswer[]; decided?: boolean }) => {
    setText(''); setEditing(null); complete.close();
    void sendIdeas(t, llmChoice, o).then((sent) => { if (!sent) setText((now) => now || t); });
  };
  const go = async () => {
    const t = text;
    if (!t.trim() && !(tab === 'ideas' && files.length)) return;
    if (tab === 'images') {
      setText(''); setEditing(null);
      void sendImages(t, pics.length && edSize === 'match' ? null : pics.length ? (info?.sizes.find((q) => q.id === edSize) ?? sz) : sz, count);
      return;
    }
    if (isBusy) return;
    if (t.includes('/')) {
      const list = await refreshSkills();
      const inv = invocationOf(t, (n) => !!findSkill(list, n));
      const called = inv ? findSkill(list, inv.name) : undefined;
      const questions = called && !called.error ? openInputs(called, []) : [];
      if (questions.length) { setAsking({ text: t, skill: called!.name, questions }); setText(''); setEditing(null); complete.close(); return; }
    }
    send(t);
  };
  const onEdit = (m: Msg) => {
    setText(m.text);
    if (tab === 'ideas') { setEditing(m.id); setFiles(m.files ?? []); }
    else if (m.req) {
      // bring back what the message was made with: the picture it edited, and its size
      if (m.req.ref) pinFirst({ k: 'image', src: m.req.ref });
      const hit = m.req.size && info?.sizes.find((q) => q.w === m.req!.size!.w && q.h === m.req!.size!.h);
      if (m.req.ref) setEdSize(hit ? hit.id : 'match'); else if (hit) setSize(hit.id);
      setCount(m.req.n);
      if (m.req.steps) setSteps(m.req.steps);
    }
    setTimeout(() => { inRef.current?.focus(); inRef.current?.setSelectionRange(m.text.length, m.text.length); }, 30);
  };
  const onRedo = (id: string) => { if (tab === 'ideas') redoIdeas(id, llmChoice); else redoImages(id); };

  // drops on the panel: cards dragged from the canvas, sections from the plan timeline, or picture files, are pinned
  const onDrop = (e: React.DragEvent) => {
    setOver(false);
    const raw = e.dataTransfer.getData('application/x-mv-plan-cards');
    const secs = e.dataTransfer.getData(SECTIONS_MIME);
    const files = [...e.dataTransfer.files].filter((f) => isImageFile(f));
    if (secs) {
      e.preventDefault();
      const j = JSON.parse(secs) as { ids: string[] };
      const ps = pinsFor(TIMELINE, j.ids);
      pin(...ps);
      pl.toast(`pinned ${ps.length} section(s) to the conversation`);
    } else if (raw) {
      e.preventDefault();
      const j = JSON.parse(raw) as { board: string; ids: string[] };
      const ps = pinsFor(j.board, j.ids);
      pin(...ps);
      pl.toast(`pinned ${ps.length} to the conversation`);
    } else if (tab === 'ideas' && [...e.dataTransfer.files].length) {
      // files dropped while writing to the AI go with the next message (pictures and text files)
      e.preventDefault();
      void attachFiles([...e.dataTransfer.files]);
    } else if (files.length) {
      e.preventDefault();
      void Promise.all(files.map((f) => uploadImage(f))).then((paths) => { pin(...paths.map((src) => ({ k: 'image' as const, src }))); pl.toast(`pinned ${paths.length} picture(s)`); }, (err) => pl.toast(`picture not saved: ${err?.message ?? err}`));
    }
  };
  const canDrop = (e: React.DragEvent) => e.dataTransfer.types.includes('application/x-mv-plan-cards') || e.dataTransfer.types.includes(SECTIONS_MIME) || e.dataTransfer.types.includes('Files');

  return (
    <div className={`ai-panel ${over ? 'drop' : ''}`}
      // a text selection dragged out of a message has no marker of its own: add it, so the canvas knows where it came from
      onDragStart={(e) => { if (!e.dataTransfer.types.includes('application/x-mv-ai-text') && !e.dataTransfer.types.includes('application/x-mv-chat-image')) { const t = window.getSelection()?.toString() ?? ''; if (t.trim()) e.dataTransfer.setData('application/x-mv-ai-text', t); } }}
      onDragOver={(e) => { if (canDrop(e)) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={onDrop}>
      <div className="ai-h">
        <button className={tab === 'ideas' ? 'on' : ''} onClick={() => setTab('ideas')}><L.Lightbulb /> Ideas</button>
        <button className={tab === 'images' ? 'on' : ''} onClick={() => setTab('images')}><L.Image /> Images</button>
        <span className="grow" />
        <button onClick={() => { newThread(tab); if (tab === 'ideas') setAsking(null); }} disabled={isBusy || !list.length} title="clear this conversation (pins stay)"><L.Eraser /></button>
        <button onClick={() => pl.set({ ai: false })} title="hide the panel"><L.X /></button>
      </div>
      {tab === 'ideas' ? (
        <div className="ai-sub">
          <select value={provider} onChange={(e) => setLLM({ ...llm, provider: e.target.value as Provider, model: undefined })} title="the language model of this chat (Settings → AI → Models)">
            {(['claude', 'openai'] as Provider[]).map((p) => <option key={p} value={p} disabled={!!svc && !svc[p]?.available}>{p === 'claude' ? 'Claude' : 'OpenAI'}{svc ? ` · ${svc[p]?.available ? svc[p].model : 'no key'}` : ''}</option>)}
          </select>
          {svc?.[provider]?.models && svc[provider].models!.length > 1 ? (
            <select value={llm.model && svc[provider].models!.includes(llm.model) ? llm.model : svc[provider].model} onChange={(e) => setLLM({ ...llm, provider, model: e.target.value })}>
              {svc[provider].models!.map((m) => <option key={m}>{m}</option>)}
            </select>
          ) : null}
          <label className="ai-chk" title="send the text of this board's cards along, so ideas fit what is already there"><input type="checkbox" checked={boardCtx} onChange={(e) => setBoardCtx(e.target.checked)} /> board</label>
          <label className="ai-chk" title="let the AI change the plan when you ask: block out the song, name sections, cues, boards and cards. It sees the song (bars, analysis, lyrics), the timeline and the boards. Every change is one undo step (Ctrl+Z)."><input type="checkbox" checked={act} onChange={(e) => setAct(e.target.checked)} /> act</label>
        </div>
      ) : (
        <div className="ai-sub dim">local · DreamLite Mobile{info?.loaded ? ' · model warm' : ''}</div>
      )}
      {tab === 'ideas' && !llmOk ? <div className="ai-note err">No AI provider is configured — {svc?.[provider]?.why}, then restart phantasma (npm start).</div> : null}
      {imagesOff ? <div className="ai-note err">The local image model is not set up — see the top of analyze/imgworker.py (the .venv-mflux env).</div> : null}

      <div className="ai-msgs">
        {!list.length ? (
          <div className="ai-hint dim">
            {tab === 'ideas'
              ? <>Brainstorm with the AI. Pin cards (drag them here, or right-click → Pin to AI) and it builds on them. Drag an idea, or any selected text, onto the canvas to make a card. Attach pictures or text files with <L.Paperclip size={11} /> (or paste / drop them).</>
              : <>Describe a picture and it is made on this machine. Pin a picture (or a card with one) and your next message becomes an <b>edit</b> of it. Drag results onto the canvas, or onto a card to add them to it.</>}
          </div>
        ) : null}
        {list.map((m) => <Message key={m.id} m={m} tab={tab} locked={tab === 'ideas' && isBusy} onEdit={onEdit} onRedo={onRedo} onZoom={(src) => setZoom({ src, list: allPics })} onFile={openFile} />)}
        <div ref={endRef} />
      </div>

      <div className="ai-in">
        <div className="ai-pins">
          {resolved.map((r) => (
            <span key={r.pin.k === 'card' ? `${r.pin.board}/${r.pin.id}` : r.pin.src} className={`ai-pin ${tab === 'images' && r.src && r.src === pics[0] ? 'ref' : ''}`} title={r.pin.k === 'image' ? 'a pinned picture — click to view it' : r.src ? 'a pinned card — click the picture to view it, the name to find the card' : 'a pinned card: its text goes with every message (click to find it)'}
              onClick={() => {
                if (r.pin.k === 'image' && r.src) { setZoom({ src: r.src, list: pics.length ? pics : [r.src] }); return; }
                if (r.pin.k === 'card' && r.pin.board === TIMELINE) { pl.goTo({ board: TIMELINE, id: r.pin.id }); return; }
                if (r.pin.k === 'card') { if (r.pin.board !== pl.get().board) pl.open(r.pin.board); pl.set({ sel: [r.pin.id], focus: { id: r.pin.id, n: Date.now() } }); }
              }}>
              {r.src ? <img src={imageUrl(r.src)} alt="" title="click to view full screen" onClick={(e) => { e.stopPropagation(); setZoom({ src: r.src!, list: pics.includes(r.src!) ? pics : [r.src!] }); }} /> : <L.StickyNote />}
              <span>{r.label}</span>
              <L.X onClick={(e) => { e.stopPropagation(); unpin(r.pin); }} />
            </span>
          ))}
          {selCount ? <button className="ai-pinsel" onClick={() => pl.toast(`pinned ${pinSelection()} selected`)} title="keep the selected cards and timeline sections in the conversation"><L.Pin /> pin {selCount} selected</button> : null}
          {resolved.length > 1 ? <button className="ai-pinsel" onClick={clearPins} title="unpin everything">clear</button> : null}
        </div>
        {tab === 'images' ? (
          <div className="ai-opts">
            {pics.length ? (
              <select value={info?.sizes.some((q) => q.id === edSize) ? edSize : 'match'} onChange={(e) => { setEdSize(e.target.value); localStorage.setItem('mv.imgsize.edit', e.target.value); }} title={`editing ${pics[0].split('/').pop()} — DreamLite edits one source picture at a time${pics.length > 1 ? `; ${pics.length - 1} other pinned picture(s) are not used` : ''}. Another size is cropped from the edit, not stretched.`}>
                <option value="match">Match reference{refDims && refDims.w > 1 ? ` (${refDims.w}×${refDims.h})` : ''}</option>
                {(info?.sizes ?? []).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            ) : (
              <select value={sz.id} onChange={(e) => setSize(e.target.value)} title="smaller is faster">
                {(info?.sizes ?? []).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            )}
            {pics.length ? <span className="dim ed" title="the first pinned picture is the one edited">editing <b>{pics[0].split('/').pop()}</b>{pics.length > 1 ? ` (+${pics.length - 1} unused)` : ''}</span> : null}
            <select value={count} onChange={(e) => { setCount(Number(e.target.value)); localStorage.setItem('mv.imgcount', e.target.value); }} title="how many pictures per message (consecutive seeds)">
              {[1, 2, 4].map((n) => <option key={n} value={n}>×{n}</option>)}
            </select>
            <span className="ai-kebab">
              <button className={menu || opts.seedMode === 'keep' || steps !== 4 ? 'on' : ''} onClick={() => setMenu((v) => !v)} title="more options"><L.EllipsisVertical /></button>
              {menu ? <OptionsMenu onClose={() => setMenu(false)} /> : null}
            </span>
          </div>
        ) : null}
        {tab === 'ideas' && asking ? (
          <div className="ai-ask">
            <div className="sk-head"><L.MessageCircleQuestion /> <b>/{asking.skill}</b> <span className="dim">asks first</span></div>
            <AskForm key={asking.text} questions={asking.questions} onAnswer={(a, skip) => { setAsking(null); send(asking.text, { answers: a, decided: skip }); }}>
              <span className="grow" />
              <button onClick={() => { setText(asking.text); setAsking(null); }} title="back to the message"><L.X /> Cancel</button>
            </AskForm>
          </div>
        ) : null}
        {tab === 'ideas' && skill ? (
          <div className="ai-skill">
            <button className="name" onClick={() => { if (!builtIn) openSkills(skill); }} title={builtIn ? 'built in: what you write is the instruction' : 'this conversation follows the skill — click to see it'}>{builtIn ? <L.Sparkles /> : <L.WandSparkles />} /{skill}</button>
            <span className="dim">{builtIn ? 'follow-ups stay direct' : 'follow-ups keep its rules'}</span>
            <button className="x" onClick={dropSkill} title="stop following it: back to ordinary brainstorming"><L.X /></button>
          </div>
        ) : null}
        {editing ? <div className="ai-editing"><L.Pencil /> reworking an earlier message — it is sent as a new one, the old one stays <button onClick={() => { setEditing(null); setText(''); setFiles([]); }} title="cancel the edit"><L.X /></button></div> : null}
        {tab === 'ideas' ? <FileChips files={files} onOpen={(f) => openFile(f as ChatFile, files)} onRemove={detachFile} /> : null}
        <div className="sk-in">
        {tab === 'ideas' ? complete.popup : null}
        <textarea ref={inRef} value={text} rows={3} disabled={!!imagesOff}
          placeholder={tab === 'ideas' ? (skill ? `Reply to /${skill}… (Enter sends)` : 'Ask for ideas… (Enter sends · /ai or a skill, @ for cards · paste or attach pictures and text files)') : pics.length ? 'What should change in the pinned picture? (Enter sends)' : 'Describe a picture… (Enter sends · paste a picture to edit it)'}
          onChange={(e) => { setText(e.target.value); if (tab === 'ideas') complete.sync(); }}
          onClick={() => { if (tab === 'ideas') complete.sync(); }}
          onKeyUp={(e) => { if (tab === 'ideas' && !['Tab', 'Escape', 'Enter'].includes(e.key)) complete.sync(); }}
          onBlur={complete.close}
          // a pasted picture is pinned in front: in the images tab the next message edits it, in the ideas tab the AI sees it
          onPaste={(e) => {
            if (tab === 'ideas') {
              const got = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/') || isTextFile(f));
              if (got.length) { e.preventDefault(); void attachFiles(got); }
              return;
            }
            const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
            if (!files.length) return;
            e.preventDefault();
            void Promise.all(files.map((f) => uploadImage(f, 'pasted'))).then((paths) => { pinFirst(...paths.map((src) => ({ k: 'image' as const, src }))); pl.toast(tab === 'images' ? 'pasted — your next message edits it' : 'pasted — the AI can see it'); }, (err) => pl.toast(`picture not saved: ${err?.message ?? err}`));
          }}
          onKeyDown={(e) => { e.stopPropagation(); if (tab === 'ideas' && complete.onKeyDown(e)) return; if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void go(); } if (e.key === 'Escape') { if (isBusy && tab === 'ideas') stopIdeas(); else (e.target as HTMLElement).blur(); } }} />
        {modelBar ? <ModelBar model={`${provider === 'claude' ? 'Claude' : 'OpenAI'} · ${llmChoice.model ?? svc?.[provider]?.model ?? '…'}`} note={llmOk ? undefined : 'no key'} test={!llmOk} title="the model this command will use: the AI panel’s own, chosen at the top of the panel" /> : null}
        </div>
        <div className="ai-send">
          {tab === 'ideas' ? (
            <>
              <button className="ai-clip" onClick={() => fileIn.current?.click()} title="attach files to this message: pictures (the AI sees them) or text files (their words go along). You can also paste or drop them here."><L.Paperclip /></button>
              <input ref={fileIn} type="file" multiple hidden accept="image/*,text/*,.txt,.md,.markdown,.json,.csv,.tsv,.srt,.vtt,.lrc,.ass,.yaml,.yml,.xml,.html,.fountain,.rtf,.log"
                onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; if (l.length) void attachFiles(l).then(() => inRef.current?.focus()); }} />
            </>
          ) : null}
          <span className="grow" />
          {isBusy && tab === 'ideas' ? <button className="accent stop" onClick={stopIdeas}><L.Square size={12} /> Stop</button>
            : <button className="accent" disabled={(!text.trim() && !(tab === 'ideas' && files.length)) || (tab === 'ideas' && isBusy) || (tab === 'ideas' ? !llmOk : !!imagesOff)} onClick={() => void go()}>{tab === 'images' && pics.length ? 'Edit' : tab === 'images' ? 'Generate' : 'Send'}</button>}
        </div>
      </div>
      {reading ? <TextPreview file={reading} onClose={() => setReading(null)} /> : null}
      {zoom ? <Lightbox src={zoom.src} onClose={() => setZoom(null)} list={zoom.list} onNav={(src) => setZoom({ ...zoom, src })} /> : null}
    </div>
  );
};

/** the ⋮ menu: a floating panel of small options (images: the seed). Closes on an outside click or Esc. */
const OptionsMenu: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const opts = useAI((s) => s.opts);
  const steps = useSetting('gen.localSteps');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('.ai-kebab > button')) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true); };
  }, []);
  return (
    <div className="ai-menu" ref={ref}>
      <div className="ai-menu-h">Image options</div>
      <div className="ai-menu-sec">Steps <span className="dim">{steps === 4 ? 'default' : steps < 4 ? 'faster, rougher' : 'slower'}</span></div>
      <div className="ai-steps" title="denoising steps: time grows with them. The model is distilled for 4; 2 is a decent draft, more than 4 adds little.">
        {STEP_CHOICES.map((n) => <button key={n} className={steps === n ? 'on' : ''} onClick={() => setSteps(n)}>{n}</button>)}
      </div>
      <div className="ai-menu-sec">Seed</div>
      <label><input type="radio" checked={opts.seedMode === 'random'} onChange={() => setOpts({ seedMode: 'random' })} /> random each time</label>
      <label><input type="radio" checked={opts.seedMode === 'keep'} onChange={() => setOpts({ seedMode: 'keep', seed: opts.seed ?? randomSeed() })} /> keep the last seed</label>
      <div className="ai-menu-row">
        <input type="number" min={0} value={opts.seed ?? ''} placeholder="none yet" disabled={opts.seedMode !== 'keep'}
          onChange={(e) => setOpts({ seed: e.target.value === '' ? null : Math.max(0, Math.floor(Number(e.target.value)) || 0) })} onKeyDown={(e) => e.stopPropagation()} title="the seed the next request starts from (×N counts up from it)" />
        <button disabled={opts.seedMode !== 'keep'} onClick={() => setOpts({ seed: randomSeed() })} title="a new random seed to keep from now on"><L.Dices /> new random</button>
      </div>
      <div className="dim">The same seed with a changed prompt keeps the composition, so you can refine one picture. Hover a picture to see its seed — click it to keep that one.</div>
    </div>
  );
};

const Message: React.FC<{ m: Msg; tab: Tab; locked: boolean; onEdit: (m: Msg) => void; onRedo: (id: string) => void; onZoom: (src: string) => void; onFile: (f: ChatFile, among: ChatFile[]) => void }> = ({ m, tab, locked, onEdit, onRedo, onZoom, onFile }) => {
  const pins = useAI((s) => s.pins);
  if (m.role === 'user') return (
    <div className="ai-msg user">
      {m.text ? <div className="txt">{m.text}</div> : null}
      {m.files?.length ? <FileChips files={m.files} onOpen={(f) => onFile(f as ChatFile, m.files!)} /> : null}
      {m.ctx?.length ? <div className="ctx">{m.ctx.map((c, i) => <span key={i}>{c}</span>)}</div> : null}
      <div className="hov">
        <button disabled={locked} onClick={() => onEdit(m)} title="load this back into the box to reword it — it is sent as a new message, this one stays"><L.Pencil /></button>
        <button disabled={locked || (tab === 'images' && !m.req)} onClick={() => onRedo(m.id)} title={tab === 'ideas' ? 'another answer — added under the old one' : 'make it again with new seeds'}><L.RotateCw /></button>
        <button className="bin" disabled={locked} onClick={() => deleteMsg(tab, m.id)} title="remove this request and its answers from the chat (pictures stay in ideas/)"><L.Trash2 /></button>
      </div>
    </div>
  );
  const parts = tab === 'ideas' ? blocks(m.text) : [];
  const ideas = parts.filter((b) => b.bullet).map((b) => b.text);
  const prompts = parts.filter((b) => b.code).map((b) => b.text);
  // files the question brought that the answer can only call `@Image1`: they go onto the cards made from it
  const question = tab === 'ideas' ? aiNow().ideas.find((x) => x.id === userBefore('ideas', m.id)) : undefined;
  const carried = (t: string, prompt = false) => {
    const files = question?.carry ?? [];
    return files.length && ((prompt && question?.skill) || NUMBERED.test(t)) ? [t, ...files.map((src) => `![](${src})`)].join('\n') : t;
  };
  return (
    <div className="ai-msg ai">
      {!m.pending ? <div className="hov"><button className="bin" onClick={() => deleteMsg(tab, m.id)} title="remove this answer from the chat (pictures stay in ideas/)"><L.Trash2 /></button></div> : null}
      {m.alt ? <div className="alt-tag"><L.RotateCw /> another answer</div> : null}
      {tab === 'ideas' ? parts.map((b, i) => b.code ? (
        <div key={i} className="ai-prompt">
          <pre className="txt">{b.text}</pre>
          <div>
            <span className="grip" draggable onDragStart={(e) => dragText(e, carried(b.text, true))} title="drag onto the canvas for a card"><L.GripVertical /></span>
            <span className="grow" />
            <button onClick={() => { void navigator.clipboard.writeText(b.text).then(() => pl.toast('copied'), (e) => pl.toast(`not copied: ${e?.message ?? e}`)); }}><L.Copy /> Copy</button>
            <button disabled={m.pending} onClick={() => { pinTextCards([carried(b.text, true)]); }}><L.StickyNote /> Make card</button>
          </div>
        </div>
      ) : b.bullet ? (
        <div key={i} className="idea">
          <span className="grip" draggable onDragStart={(e) => dragText(e, carried(b.text))} title="drag onto the canvas for a card"><L.GripVertical /></span>
          <span className="txt">{b.text}</span>
          <button onClick={() => { pinTextCards([carried(b.text)]); }} title="a card from this idea"><L.Plus /></button>
        </div>
      ) : <div key={i} className="txt para">{b.text}</div>) : null}
      {tab === 'images' ? (
        <>
          {m.text ? <div className="txt dim">{m.text}</div> : null}
          <div className="ai-grid">
            {(m.images ?? []).map((src) => <Pic key={src} src={src} secs={m.times?.[src]} seed={m.seeds?.[src]} pinned={pins.some((p) => p.k === 'image' && p.src === src)} onZoom={onZoom} />)}
            {(m.slots ?? []).map((s, i) => s.done ? null : (
              <div key={`c${i}`} className="ai-pic wait" title={s.stage === 'queued' ? 'waiting for the model — pictures are made one at a time, in the order sent' : s.stage}>
                <L.Loader className="spin" />
                <span className="stage">{s.stage === 'queued' ? (s.ahead ? `queued · ${s.ahead} ahead` : 'queued') : s.stage}</span>
                {s.stage !== 'queued' ? <i className="bar"><b style={{ width: `${Math.round(s.frac * 100)}%` }} /></i> : null}
                {s.out ? <button className="x" onClick={() => stopSlot(s.out)} title="stop this one"><L.X /></button> : null}
              </div>
            ))}
          </div>
        </>
      ) : null}
      {m.acts?.length ? (
        <div className="ai-did">
          {m.acts.map((a, i) => <div key={i} className={a.ok ? '' : 'bad'} title={a.name}>{a.ok ? <L.Check /> : <L.TriangleAlert />} {a.summary}</div>)}
        </div>
      ) : null}
      {m.pending && !m.text && !m.acts?.length && tab === 'ideas' ? <div className="dim">…</div> : null}
      {m.stopped ? <div className="dim"><L.Square size={11} /> stopped</div> : null}
      {tab === 'images' && m.pending && (m.slots ?? []).filter((x) => !x.done).length > 1 ? <div className="ai-acts"><button onClick={() => stopImages(m.id)} title="stop the ones still queued or being made"><L.Square /> stop all</button></div> : null}
      {m.error ? <div className="err"><L.TriangleAlert /> {m.error}</div> : null}
      {tab === 'ideas' && m.text && !m.pending ? (
        <div className="ai-acts">
          <button onClick={() => { void navigator.clipboard.writeText(m.text); pl.toast('copied'); }} title="copy the reply"><L.Copy /></button>
          {userBefore('ideas', m.id) ? <button disabled={locked} onClick={() => onRedo(userBefore('ideas', m.id)!)} title="another answer"><L.RotateCw /> redo</button> : null}
          <button onClick={() => pinTextCards([carried(parts.map((b) => (b.code ? `\`\`\`\n${b.text}\n\`\`\`` : (b.bullet ? '• ' : '') + b.text)).join('\n'))])} title="the whole reply as one card"><L.StickyNote /> card</button>
          {ideas.length > 1 ? <button onClick={() => { pinTextCards(ideas.map((t) => carried(t))); pl.toast(`${ideas.length} cards made`); }} title="one card per idea"><L.LayoutGrid /> {ideas.length} cards</button> : null}
          {prompts.length > 1 ? <button onClick={() => { pinTextCards(prompts.map((t) => carried(t, true))); pl.toast(`${prompts.length} cards made`); }} title="one card per prompt"><L.LayoutGrid /> {prompts.length} prompts</button> : null}
          <button onClick={() => window.dispatchEvent(new CustomEvent('mv-ai-open', { detail: { tab: 'images', text: (prompts[0] ?? ideas[0] ?? parts[0]?.text ?? '').slice(0, 400) } }))} title="make a picture from this (the first idea)"><L.Image /> image</button>
        </div>
      ) : null}
    </div>
  );
};

/** a generated picture: drag it onto the canvas (new card, or onto a card), pin it for follow-ups, or put it on the board */
const Pic: React.FC<{ src: string; secs?: number; seed?: number; pinned: boolean; onZoom: (src: string) => void }> = ({ src, secs, seed, pinned, onZoom }) => (
  <div className={`ai-pic ${pinned ? 'pinned' : ''}`} draggable onDragStart={(e) => dragImage(e, src)}>
    <img src={imageUrl(src)} alt="" draggable={false} onClick={() => onZoom(src)} title="click to view full screen" />
    {secs !== undefined || seed !== undefined ? <span className="secs" title="time the model took · the seed it was made with (click to keep using it)" onClick={seed !== undefined ? () => { setOpts({ seedMode: 'keep', seed }); pl.toast(`keeping seed ${seed}`); } : undefined}>{[secs !== undefined ? `${secs.toFixed(1)} s` : '', seed !== undefined ? `seed ${seed}` : ''].filter(Boolean).join(' · ')}</span> : null}
    <div className="pa">
      <button className={pinned ? 'on' : ''} onClick={() => togglePin({ k: 'image', src })} title={pinned ? 'unpin' : 'pin it to the conversation — the next message edits it'}><L.Pin /></button>
      <button onClick={() => { pinImageCard(src); }} title="put it on the board as a card"><L.ImagePlus /></button>
    </div>
  </div>
);

export const openAI = (tab?: Tab, text?: string) => { pl.set({ ai: true }); setTimeout(() => window.dispatchEvent(new CustomEvent('mv-ai-open', { detail: { tab, text } })), 30); };
