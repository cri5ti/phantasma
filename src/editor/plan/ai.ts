// The Plan stage's AI side panel: two conversations ("ideas" on the configured LLM, "images" on the local DreamLite model),
// and the pins shared by both — cards and pictures kept in the conversation for follow-ups. A tiny external store like
// state.ts; the threads and pins are saved to <project>/_phantasma/plan-ai.json (server/ideasChat.ts).
import { useSyncExternalStore } from 'react';
import { boardCards, isBox, cardImages, plainText, isVideoSrc, fmt, refTarget, sectionsOf, TIMELINE, withFootage } from '../../core/plan';
import { answersText, findSkill, invocationOf, noWords, skillContext, type Skill } from '../../core/skills';
import type { BoardItem, SkillAnswer } from '../../core/types';
import { getSetting, setSetting } from '../settingsStore';
import { store } from '../store';
import { rejectedIn } from '../../core/gen';
import { cancelImages, generateFile, isImageFile, uploadImage, type GenStatus } from './actions';
import { refreshSkills, skillsNow } from './skills/state';
import { runAgentTool, toolDefs } from '../agentTools';
import { PLAN_TOOLS, planContext, selectedPictures } from './tools';
import { pl } from './state';

export type Tab = 'ideas' | 'images';
export type Pin = { k: 'card'; board: string; id: string } | { k: 'image'; src: string };
/** a file attached to one message: a picture (saved to ideas/, the model sees it) or a text file (its words go along) */
export type ChatFile = { k: 'image'; src: string; name: string } | { k: 'text'; name: string; text: string; cut?: boolean };
export interface Msg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** assistant, images tab: the pictures made so far, how long each took (seconds, by path), and the ones still coming */
  images?: string[];
  times?: Record<string, number>;
  /** the seed each picture was made with (by path) */
  seeds?: Record<string, number>;
  slots?: Slot[];
  /** what was pinned when the user sent it (labels), shown under their message */
  ctx?: string[];
  /** images tab, user message: the exact request, so it can be redone or edited (prompt as sent, the picture edited, size null = the reference's) */
  req?: { prompt: string; ref?: string; size: { w: number; h: number } | null; n: number; steps?: number };
  /** ideas, user message: the skill in force when it was sent; `invoked`: this is where it was called, `decided`: no questions wanted */
  skill?: string;
  invoked?: boolean;
  decided?: boolean;
  /** …what the model gets in place of `text` (references spelt out), the files it names, and those that go onto cards made from the answer */
  sent?: string;
  attach?: { src: string; from: string }[];
  carry?: string[];
  pending?: boolean;
  /** ideas: another answer to a question that already had one (the old one stays above it) */
  alt?: boolean;
  stopped?: boolean;
  error?: string;
  /** ideas, user message: the files attached to it */
  files?: ChatFile[];
  /** ideas, assistant: what it did with the tools, in order (a line each) */
  acts?: { name: string; summary: string; ok: boolean }[];
}
/** a picture on its way: where it stands (queued / encoding / step 2/4 / decoding), and its request so it can be stopped */
export interface Slot { out?: string; stage: string; frac: number; ahead?: number; done?: boolean }
/** the panel's small options (the ⋮ menu): more can join; saved in this browser */
export interface AIOpts {
  /** images: a new random seed for every request, or keep using `seed` (the last one used, or one you typed) */
  seedMode: 'random' | 'keep';
  seed: number | null;
}
/** images: denoising steps — DreamLite Mobile is distilled for 4; 2 is a fast draft, more than 4 adds little */
export const STEP_CHOICES = [1, 2, 3, 4, 6, 8];
/** the steps are a setting (Settings → AI → Generation → Local pictures), not a remembered option */
export const setSteps = (n: number) => setSetting('gen.localSteps', n);
const loadOpts = (): AIOpts => { try { const j = JSON.parse(localStorage.getItem('mv.plan.aiopts') ?? '{}'); return { seedMode: j.seedMode === 'keep' ? 'keep' : 'random', seed: Number.isFinite(j.seed) ? j.seed : null }; } catch { return { seedMode: 'random', seed: null }; } };
interface AIState {
  opts: AIOpts; tab: Tab; ideas: Msg[]; images: Msg[]; pins: Pin[]; loaded: boolean; board: boolean;
  /** the skill the ideas conversation follows */ skill: string | null;
  /** the ideas chat may change the plan with tools (it sees the screen: song, timeline, boards) */ act: boolean;
  /** files attached to the message being written (ideas) */ files: ChatFile[];
}

let st: AIState = { opts: loadOpts(), tab: localStorage.getItem('mv.plan.aitab') === 'images' ? 'images' : 'ideas', ideas: [], images: [], pins: [], loaded: false, board: localStorage.getItem('mv.plan.aiboard') !== '0', skill: null, act: localStorage.getItem('mv.plan.aiact') !== '0', files: [] };
const subs = new Set<() => void>();
const set = (p: Partial<AIState>, save = true) => { st = { ...st, ...p }; subs.forEach((f) => f()); if (save && st.loaded) saveSoon(); };
export const useAI = <T,>(sel: (s: AIState) => T): T => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => sel(st));
export const aiNow = () => st;
const mid = () => Math.random().toString(36).slice(2, 9);

let saveT: ReturnType<typeof setTimeout> | undefined;
function saveSoon() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    const keep = (l: Msg[]) => l.filter((m) => !m.pending).slice(-200);
    void fetch('api/plan/ai/thread', { method: 'PUT', body: JSON.stringify({ ideas: keep(st.ideas), images: keep(st.images), pins: st.pins, skill: st.skill }) }).catch(() => { /* retried on the next change */ });
  }, 600);
}
export async function loadAI() {
  if (st.loaded) return;
  try {
    const j = await (await fetch('api/plan/ai/thread')).json();
    st = { ...st, ideas: Array.isArray(j.ideas) ? j.ideas : [], images: Array.isArray(j.images) ? j.images : [], pins: Array.isArray(j.pins) ? j.pins : [], skill: typeof j.skill === 'string' ? j.skill : null };
  } catch { /* an empty panel */ }
  st = { ...st, loaded: true };
  subs.forEach((f) => f());
}
export const setOpts = (p: Partial<AIOpts>) => { const opts = { ...st.opts, ...p }; localStorage.setItem('mv.plan.aiopts', JSON.stringify(opts)); set({ opts }, false); };
/** a fresh random seed (kept below 2^31, with room for the ×N variations that count up from it) */
export const randomSeed = () => Math.floor(Math.random() * (2 ** 31 - 64));
export const setTab = (tab: Tab) => { localStorage.setItem('mv.plan.aitab', tab); set({ tab }, false); };
export const setAct = (act: boolean) => { localStorage.setItem('mv.plan.aiact', act ? '1' : '0'); set({ act }, false); };
export const setBoardCtx = (board: boolean) => { localStorage.setItem('mv.plan.aiboard', board ? '1' : '0'); set({ board }, false); };
export function newThread(tab: Tab) { set({ [tab]: [], ...(tab === 'ideas' ? { skill: null } : {}) } as Partial<AIState>); }
/** stop following the skill: the next message is ordinary brainstorming again */
export const dropSkill = () => set({ skill: null });

// ---- files attached to the next message ----------------------------------------------------------------------

/** text files: by type, or by extension when the browser gives none */
const TEXT_EXT = /\.(txt|md|markdown|json|csv|tsv|srt|vtt|lrc|ass|ya?ml|xml|html?|css|js|ts|tsx|py|toml|ini|log|rtf|fountain)$/i;
const TEXT_MAX = 200_000;
export const isTextFile = (f: File) => f.type.startsWith('text/') || /json|xml|yaml|csv/.test(f.type) || TEXT_EXT.test(f.name);

/** attach files to the message being written: pictures are saved to ideas/, text files are read in */
export async function attachFiles(files: File[]) {
  const out: ChatFile[] = [];
  for (const f of files) {
    try {
      if (isImageFile(f) && !f.type.startsWith('video/') && !isVideoSrc(f.name || '')) { out.push({ k: 'image', src: await uploadImage(f, f.name || 'pasted'), name: f.name || 'pasted picture' }); continue; }
      if (isTextFile(f)) {
        const all = await f.text();
        if (all.slice(0, 4000).includes('\u0000')) { pl.toast(`${f.name}: not a text file`); continue; }
        out.push({ k: 'text', name: f.name || 'text', text: all.slice(0, TEXT_MAX), ...(all.length > TEXT_MAX ? { cut: true } : {}) });
        if (all.length > TEXT_MAX) pl.toast(`${f.name}: only the first ${TEXT_MAX / 1000}k characters go along`);
        continue;
      }
      pl.toast(`${f.name || 'that file'}: only pictures and text files can be attached`);
    } catch (e: any) { pl.toast(`${f.name || 'file'} not attached: ${e?.message ?? e}`); }
  }
  if (out.length) set({ files: [...st.files, ...out] }, false);
  return out.length;
}
export const detachFile = (i: number) => set({ files: st.files.filter((_, k) => k !== i) }, false);
export const setFiles = (files: ChatFile[]) => set({ files }, false);

/** what the model reads for a message with files: text files in full, pictures by name and path (the pictures themselves go as images) */
const withFiles = (text: string, files?: ChatFile[]) => {
  if (!files?.length) return text;
  const parts = files.map((f) => (f.k === 'text'
    ? `<file name="${f.name.replace(/"/g, "'")}">\n${f.text}${f.cut ? '\n[… cut here: the file is longer]' : ''}\n</file>`
    : `[picture attached: ${f.name} (${f.src})]`));
  return [text.trim() || 'See the attached file(s).', ...parts].join('\n\n');
};

// ---- pins ----------------------------------------------------------------------------------------------------

const same = (a: Pin, b: Pin) => (a.k === 'card' && b.k === 'card' ? a.board === b.board && a.id === b.id : a.k === 'image' && b.k === 'image' && a.src === b.src);
export const isPinned = (p: Pin) => st.pins.some((x) => same(x, p));
export const pin = (...ps: Pin[]) => set({ pins: [...st.pins, ...ps.filter((p) => !isPinned(p))] });
/** pin in front: pinned pictures are used in order, so this one is the one the next edit works on */
export const pinFirst = (...ps: Pin[]) => set({ pins: [...ps, ...st.pins.filter((x) => !ps.some((q) => same(x, q)))] });
export const unpin = (p: Pin) => set({ pins: st.pins.filter((x) => !same(x, p)) });
export const togglePin = (p: Pin) => (isPinned(p) ? unpin(p) : pin(p));
export const clearPins = () => set({ pins: [] });
/** the pins for these cards of a board: a reference stands for what it points at (a card on another board, or a
 *  timeline section); groups, frames and references whose target is gone are left out. In order, without repeats. */
export function pinsFor(board: string, ids: string[]): Pin[] {
  const p = store.state.project;
  const out: Pin[] = [];
  for (const c of boardCards(p, board).filter((x) => ids.includes(x.id) && !isBox(x))) {
    const t = c.kind === 'ref' ? refTarget(p, c.ref) : { board, card: c };
    if (!t || isBox(t.card)) continue;
    const pn: Pin = { k: 'card', board: t.board, id: t.card.id };
    if (!out.some((x) => same(x, pn))) out.push(pn);
  }
  return out;
}
/** what is selected and could be pinned: cards on the open board (a reference: what it points at), and sections on the plan timeline */
export function selectionPins(): Pin[] {
  const { board, sel, secSel } = pl.get();
  const out = board === TIMELINE ? [] : pinsFor(board, sel);
  for (const pn of pinsFor(TIMELINE, secSel)) if (!out.some((x) => same(x, pn))) out.push(pn);
  return out;
}
/** pin what is selected (see selectionPins); how many */
export function pinSelection() {
  const ps = selectionPins();
  pin(...ps);
  return ps.length;
}
/** a timeline section's name and span, for a pin's label and for the model */
function sectionInfo(id: string): { name: string; span: string } | undefined {
  const x = sectionsOf(store.state.project).find((s) => s.card.id === id);
  return x ? { name: x.card.title?.trim() || `section ${x.i + 1}`, span: `${fmt(x.start)}–${fmt(x.end)}` } : undefined;
}

export interface Resolved { pin: Pin; card?: BoardItem; src?: string; label: string }
export function resolvePins(pins: Pin[]): Resolved[] {
  const out: Resolved[] = [];
  for (const p of pins) {
    if (p.k === 'image') { out.push({ pin: p, src: p.src, label: p.src.split('/').pop() ?? p.src }); continue; }
    const found = boardCards(store.state.project, p.board).find((x) => x.id === p.id);
    // a pin on a reference card (pinned that way before): what it points at
    const t = found?.kind === 'ref' ? refTarget(store.state.project, found.ref) : found ? { board: p.board, card: found } : undefined;
    const c = t?.card;
    const sec = c && t.board === TIMELINE ? sectionInfo(c.id) : undefined;
    if (sec) out.push({ pin: p, card: c, src: cardImages(c!)[0], label: `${sec.name} · ${sec.span}` });
    else if (c) out.push({ pin: p, card: c, src: cardImages(c)[0], label: (c.title?.trim() || plainText(c.text).trim().replace(/\s+/g, ' ').slice(0, 32) || c.kind) });
  }
  return out;
}
/** pictures that can go to a model: pinned pictures, then those on pinned cards */
export const pinnedPictures = (pins: Pin[]): string[] => {
  const r = resolvePins(pins);
  return [...new Set([...r.filter((x) => !x.card && x.src).map((x) => x.src!), ...r.flatMap((x) => (x.card ? cardImages(x.card) : []))])].filter((s) => /\.(png|jpe?g|webp)$/i.test(s));
};
const pinnedCards = (pins: Pin[]) => resolvePins(pins).filter((r) => r.card).map((r) => r.card!);

// ---- the ideas tab: streaming chat on the configured LLM ----------------------------------------------------------

let ctl: AbortController | null = null;
const patch = (tab: Tab, id: string, fn: (m: Msg) => void) => set({ [tab]: st[tab].map((m) => { if (m.id !== id) return m; const n = { ...m }; fn(n); return n; }) } as Partial<AIState>, false);

export const busy = (tab: Tab) => st[tab].some((m) => m.pending);
export function stopIdeas() { ctl?.abort(); void fetch('api/plan/ai/stop', { method: 'POST' }).catch(() => { /* gone */ }); }

/** what the model is told: the thread as it stands, with a run of alternative answers to one question collapsed to the latest */
const apiHistory = (list: Msg[]): Msg[] => {
  const out: Msg[] = [];
  for (const m of list) {
    if ((!m.text.trim() && !m.acts?.length && !m.files?.length) || m.pending) continue;
    if (m.role === 'assistant' && out.length && out[out.length - 1].role === 'assistant') out[out.length - 1] = m;
    else out.push(m);
  }
  return out;
};

/** a message from the conversation. A request takes its answers with it; an answer goes alone. Nothing is deleted from disk (pictures stay in ideas/). */
export function deleteMsg(tab: Tab, id: string) {
  const list = st[tab];
  const i = list.findIndex((m) => m.id === id);
  if (i < 0) return;
  let end = i + 1;
  if (list[i].role === 'user') while (end < list.length && list[end].role === 'assistant') end++;
  if (list.slice(i, end).some((m) => m.pending)) return;
  set({ [tab]: [...list.slice(0, i), ...list.slice(end)] } as Partial<AIState>);
}

/** another answer to the same question: the old one stays, the new one is added right under it */
export function redoIdeas(id: string, llm: { provider: string; model?: string }) {
  const i = st.ideas.findIndex((x) => x.id === id);
  if (i < 0 || st.ideas[i].role !== 'user' || busy('ideas')) return;
  let end = i + 1;
  while (end < st.ideas.length && st.ideas[end].role === 'assistant') end++;
  const ai: Msg = { id: mid(), role: 'assistant', text: '', pending: true, alt: true };
  // it answers with the conversation as it was at that question, not what came after
  const history = apiHistory(st.ideas.slice(0, i + 1));
  set({ ideas: [...st.ideas.slice(0, end), ai, ...st.ideas.slice(end)] }, false);
  void streamIdeas(ai.id, history, llm);
}
/** the message before this reply, so a reply can be redone too */
export const userBefore = (tab: Tab, id: string) => {
  let i = st[tab].findIndex((m) => m.id === id);
  while (i > 0 && st[tab][i].role === 'assistant') i--;
  return i >= 0 && st[tab][i].role === 'user' ? st[tab][i].id : null;
};

const CARD_WORD = /(?<![\p{L}\p{N}_@])@card(?![\p{L}\p{N}_-])/iu;

/** a message as it goes: the skill it calls (or the one in force), and what its @names, [[titles]] and `/` words stand for */
async function userMessage(t: string, o: { answers?: SkillAnswer[]; decided?: boolean }): Promise<Msg> {
  const ctx = resolvePins(st.pins).map((r) => r.label);
  const list = t.includes('/') || st.skill ? await refreshSkills() : skillsNow().list;
  const inv = invocationOf(t, (n) => !!findSkill(list, n));
  const skill = inv ? findSkill(list, inv.name) : undefined;
  if (inv && !skill) throw new Error(`there is no skill ${inv.token}`);
  if (skill?.error) throw new Error(`/${skill.name} can’t run: ${skill.error}`);
  const args = inv ? inv.args : t;
  if (inv && skill?.scope === 'builtin' && noWords(args)) throw new Error(`write what to do after /${skill.name}`);
  const project = withFootage(store.state.project, store.state.media);
  const x = skillContext({
    project, boardId: pl.get().board, args, context: skill?.context,
    sel: CARD_WORD.test(args) ? pl.get().sel : [],
    own: inv ? st.pins.flatMap((p) => (p.k === 'image' ? [p.src] : [])) : [],
    carried: [...st.ideas].reverse().find((m) => m.carry)?.carry,
  });
  const rejected = rejectedIn(project, { refs: x.refs.map((r) => ({ ...r, role: 'reference' as const })), from: { board: pl.get().board, cards: [], used: x.used } });
  if (x.invalid.length || rejected.length) pl.toast(x.invalid[0]?.why ?? rejected[0].why);
  const answers = o.answers?.length ? answersText(o.answers) : '';
  const name = skill?.name ?? st.skill ?? undefined;
  return {
    id: mid(), role: 'user', text: t, ctx: ctx.length ? ctx : undefined,
    ...(name ? { skill: name } : {}), ...(inv ? { invoked: true, ...(o.decided ? { decided: true } : {}) } : {}),
    ...(inv || !x.bare ? { sent: [x.text, answers].filter(Boolean).join('\n\n') } : {}),
    ...(x.refs.length ? { attach: x.refs } : {}), ...(x.carry.length ? { carry: x.carry } : {}),
  };
}

let preparing = false;
/** false: nothing was sent (the words should stay in the box) */
export async function sendIdeas(text: string, llm: { provider: string; model?: string }, o: { answers?: SkillAnswer[]; decided?: boolean } = {}): Promise<boolean> {
  const t = text.trim();
  const files = st.files;
  if ((!t && !files.length) || preparing || busy('ideas')) return false;
  preparing = true;
  let user: Msg;
  try { user = { ...(await userMessage(t, o)), ...(files.length ? { files } : {}) }; }
  catch (e: any) { pl.toast(`not sent: ${e?.message ?? e}`); return false; }
  finally { preparing = false; }
  const ai: Msg = { id: mid(), role: 'assistant', text: '', pending: true };
  const history = apiHistory([...st.ideas, user]);
  set({ ideas: [...st.ideas, user, ai], skill: user.skill ?? null, files: [] }, false);
  void streamIdeas(ai.id, history, llm);
  return true;
}

async function streamIdeas(aiId: string, history: Msg[], llm: { provider: string; model?: string }) {
  const cards = pinnedCards(st.pins);
  const board = st.board ? boardCards(store.state.project, pl.get().board).filter((c) => !isBox(c) && c.kind !== 'ref' && plainText(c.text).trim()) : [];
  const digest = (c: BoardItem) => {
    const sec = sectionInfo(c.id);
    return sec ? { title: `${sec.name} (timeline section ${sec.span})`, text: plainText(c.text) } : { title: c.title, text: plainText(c.text) };
  };
  const abort = (ctl = new AbortController());
  try {
    // the question decides which skill answers it (a redo of an older one uses that one's)
    const asked = [...history].reverse().find((m) => m.role === 'user');
    let skill: Skill | undefined;
    let since = history.length - 1;
    if (asked?.skill) {
      skill = findSkill(await refreshSkills(), asked.skill);
      if (!skill || skill.error) throw new Error(skill ? `/${skill.name} can’t run: ${skill.error}` : `the skill /${asked.skill} is not there any more`);
      for (let i = history.length - 1; i >= 0; i--) if (history[i].invoked && history[i].skill === asked.skill) { since = i; break; }
    }
    // with tools on (and no skill running), the model sees the screen and may act on it, and the selected cards'
    // pictures go along with the message (what "this" is)
    const acting = !skill && st.act;
    // pictures attached to messages: this one's, then the latest earlier ones (the model keeps seeing what it was shown)
    const last = history.length - 1;
    const attached = history.flatMap((m, i) => (m.role === 'user' ? (m.files ?? []).flatMap((f) => (f.k === 'image' ? [{ src: f.src, from: `${f.name} (${f.src}), attached to ${i === last ? 'this message' : 'an earlier message'}`, i }] : [])) : []))
      .sort((a, b) => b.i - a.i).slice(0, 6).map(({ src, from }) => ({ src, from }));
    const attach = [...new Map([...history.slice(since).flatMap((m) => m.attach ?? []), ...attached, ...(acting ? selectedPictures() : [])].map((a) => [a.src, a])).values()].slice(0, 8);
    /** what the model is told it did before: its words, then its actions */
    const said = (m: Msg) => [m.text.trim(), m.acts?.length ? `[actions taken: ${m.acts.map((a) => `${a.summary}${a.ok ? '' : ' (failed)'}`).join('; ')}]` : ''].filter(Boolean).join('\n\n');
    const r = await fetch('api/plan/ai/chat', {
      method: 'POST', signal: abort.signal,
      body: JSON.stringify({
        messages: history.map((m) => ({ role: m.role, text: m.role === 'user' ? withFiles(m.sent ?? m.text, m.files) : said(m) })),
        ...(acting ? { tools: toolDefs(PLAN_TOOLS), context: planContext() } : {}),
        pinned: { cards: cards.map(digest), images: pinnedPictures(st.pins) }, board: board.filter((c) => !cards.includes(c)).slice(0, getSetting('ctx.boardCards')).map(digest), /* Settings → AI → Agents & MCP */ provider: llm.provider, model: llm.model,
        attach, skill: skill ? { name: skill.name, output: skill.output, instructions: skill.instructions, mayAsk: skill.questions && !history[since]?.decided } : undefined,
      }),
    });
    if (!r.ok || !r.body) throw new Error((await r.json().catch(() => ({}))).error ?? r.statusText);
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        const ev = JSON.parse(line);
        if (ev.t === 'text') patch('ideas', aiId, (m) => { m.text += ev.d; });
        else if (ev.t === 'tool_call') {
          // the model acts on the screen: run it here (one undoable step), tell the server how it went
          const r = await runAgentTool(PLAN_TOOLS, ev.name, ev.input);
          patch('ideas', aiId, (m) => { m.acts = [...(m.acts ?? []), { name: ev.name, summary: r.summary, ok: !r.error }]; });
          await fetch('api/plan/ai/tool', { method: 'POST', body: JSON.stringify({ id: ev.id, content: r.content, error: r.error, images: r.images }) }).catch(() => { /* the turn is gone */ });
        }
        else if (ev.t === 'stopped') patch('ideas', aiId, (m) => { m.stopped = true; });
        else if (ev.t === 'error') patch('ideas', aiId, (m) => { m.error = ev.msg; });
      }
    }
  } catch (e: any) {
    if (abort.signal.aborted) patch('ideas', aiId, (m) => { m.stopped = true; });
    else patch('ideas', aiId, (m) => { m.error = String(e?.message ?? e); });
  } finally {
    ctl = null;
    patch('ideas', aiId, (m) => { m.pending = false; });
    saveSoon();
  }
}

// ---- the images tab: the local model ---------------------------------------------------------------------------------

/**
 * Make pictures from what was typed. With a picture pinned, the text is an instruction to EDIT it (DreamLite takes one
 * source image; the result has its size); otherwise it is a prompt, with the pinned cards' text in front of it.
 * Sending never waits: every message goes to the server's queue at once (the model makes one picture at a time, in
 * the order they were sent) and shows each picture as it is done.
 */
export async function sendImages(text: string, size: { w: number; h: number } | null, n: number, again?: Msg['req']) {
  const t = text.trim();
  if (!t) return;
  // a redo repeats the steps it was made with
  const steps = again?.steps ?? getSetting('gen.localSteps');
  const pics = pinnedPictures(st.pins);
  // a redo repeats the request as it was sent (same prompt, same picture), whatever is pinned now
  const ref = again ? again.ref : pics[0];
  const cards = pinnedCards(st.pins).map((c) => plainText(c.text).replace(/\s+/g, ' ').trim()).filter(Boolean);
  const prompt = again ? again.prompt : ref ? t : [...cards, t].join('. ').slice(0, 1200);
  const user: Msg = { id: mid(), role: 'user', text: t, ctx: again ? [...(ref ? [`editing ${ref.split('/').pop()}`] : []), 'again'] : [...resolvePins(st.pins).map((r) => r.label), ...(ref ? [`editing ${ref.split('/').pop()}`] : [])], req: { prompt, ref, size, n, steps } };
  const ai: Msg = { id: mid(), role: 'assistant', text: '', images: [], times: {}, slots: Array.from({ length: n }, () => ({ stage: 'queued', frac: 0 })), seeds: {}, pending: true };
  set({ images: [...st.images, user, ai] }, false);
  // the seed: a new random one, or — if asked to keep it — the last one used; a redo always rolls a new one (the same seed would only give the same picture)
  const seed0 = !again && st.opts.seedMode === 'keep' && st.opts.seed !== null ? st.opts.seed : randomSeed();
  setOpts({ seed: seed0 });
  const slot = (i: number, fn: (s: Slot) => void) => patch('images', ai.id, (m) => { m.slots = (m.slots ?? []).map((x, k) => { if (k !== i) return x; const y = { ...x }; fn(y); return y; }); });
  let failed = '';
  const finish = (i: number) => slot(i, (s) => { s.done = true; });
  await Promise.all(Array.from({ length: n }, async (_, i) => {
    let secs: number | undefined;
    try {
      // size null = keep the reference's size (an edit); a text-only prompt always has one
      const src = await generateFile(prompt, ref ? size : size ?? { w: 1024, h: 1024 }, {
        seed: seed0 + i, steps, ref,
        onStart: (out) => slot(i, (s) => { s.out = out; }),
        onStatus: (s: GenStatus) => slot(i, (x) => { x.stage = s.stage ?? 'queued'; x.ahead = s.ahead; x.frac = s.total ? (s.done ?? 0) / s.total : 0; }),
        onSecs: (v) => { secs = v; },
      });
      patch('images', ai.id, (m) => { m.images = [...(m.images ?? []), src]; m.seeds = { ...m.seeds, [src]: seed0 + i }; if (secs !== undefined) m.times = { ...m.times, [src]: secs }; });
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      if (msg === 'cancelled') patch('images', ai.id, (m) => { m.stopped = true; });
      else failed ||= msg;
    }
    finish(i);
  }));
  patch('images', ai.id, (m) => { m.pending = false; m.slots = []; if (failed) m.error = failed; if (ref && !failed && !m.stopped) m.text = `edited ${ref.split('/').pop()}`; });
  saveSoon();
}

/** repeat an earlier request with fresh seeds, as a new message at the end */
export function redoImages(id: string) {
  const m = st.images.find((x) => x.id === id);
  if (m?.req) void sendImages(m.text, m.req.size, m.req.n, m.req);
}

/** stop every picture of a message that is still queued or being made */
export function stopImages(id: string) {
  const m = st.images.find((x) => x.id === id);
  void cancelImages((m?.slots ?? []).map((s) => s.out).filter((o): o is string => !!o));
}
export const stopSlot = (out?: string) => { if (out) void cancelImages([out]); };
