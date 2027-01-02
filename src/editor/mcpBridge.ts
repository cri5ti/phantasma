// The editor's side of the MCP server (server/mcp.ts): outside agents call the stages' tools, the server hands each call to
// the editor tab used last over an event stream, and the tool runs here, like the Plan chat's (plan/tools.ts): a store
// edit with undo ("Agent · …"), saved by autosave. Pictures go back made small (the agent's context is precious).
import { useSyncExternalStore } from 'react';
import { imageUrl, isVideoSrc } from '../core/plan';
import { runAgentTool } from './agentTools';
import { EDIT_TOOLS_ALL } from './editTools';
import { PLAN_TOOLS_ALL, setActor } from './plan/tools';
import { SCRIPT_TOOLS_ALL } from './script/tools';
import { WAVE_TOOLS_ALL } from './wave/tools';
import { store } from './store';
import { toast } from './toast';

export interface AgentCall { at: number; tool: string; summary: string; ok: boolean }
interface BridgeState { connected: boolean; calls: AgentCall[] }

let st: BridgeState = { connected: false, calls: [] };
const subs = new Set<() => void>();
const set = (p: Partial<BridgeState>) => { st = { ...st, ...p }; subs.forEach((f) => f()); };
export const useBridge = <T,>(sel: (s: BridgeState) => T): T => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => sel(st));

const MAX_SIDE = 1568;
/** a picture as a JPEG whose longest side is at most MAX_SIDE px */
async function small(src: string): Promise<{ mime: string; b64: string; src: string } | null> {
  if (isVideoSrc(src)) return null;
  try {
    const img = new Image();
    img.src = imageUrl(src);
    await img.decode();
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k));
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#fff'; // transparent pictures on white, not black
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    const url = cv.toDataURL('image/jpeg', 0.85);
    return { mime: 'image/jpeg', b64: url.slice(url.indexOf(',') + 1), src };
  } catch { return null; }
}

const TOOLS = [...PLAN_TOOLS_ALL, ...EDIT_TOOLS_ALL, ...WAVE_TOOLS_ALL, ...SCRIPT_TOOLS_ALL];
const READ_ONLY = new Set(TOOLS.filter((t) => t.readOnly).map((t) => t.name));
/** this page load (a duplicated tab is another page) */
const pageId = Math.random().toString(36).slice(2, 12);

/** connect this tab (once; a hot reload replaces the old connection) */
export function startMcpBridge() {
  const w = window as { __mvMcpStop?: () => void };
  w.__mvMcpStop?.();
  const es = new EventSource(`api/mcp/page?${new URLSearchParams({ id: pageId })}`);
  const focus = () => { if (document.visibilityState === 'visible') void fetch('api/mcp/focus', { method: 'POST', body: JSON.stringify({ id: pageId, stage: store.state.mode }) }).catch(() => { /* the server is gone */ }); };
  es.onopen = () => { set({ connected: true }); if (document.hasFocus()) focus(); };
  es.onerror = () => set({ connected: false });
  es.addEventListener('call', (e) => {
    void (async () => {
      const { call, name, input } = JSON.parse((e as MessageEvent).data);
      setActor('Agent');
      store.actor = 'Agent';
      let r: Awaited<ReturnType<typeof runAgentTool>>;
      const progress = (message: string) => void fetch('api/mcp/progress', { method: 'POST', body: JSON.stringify({ call, message }) }).catch(() => { /* the call is gone */ });
      // a call that waits for the person (a generation to send) does nothing itself: what is edited meanwhile is the person's
      const idle = () => { setActor('AI'); store.actor = null; };
      try { r = await runAgentTool(TOOLS, name, input, { progress, idle }); } finally { setActor('AI'); store.actor = null; }
      const imageData = (await Promise.all((r.images ?? []).slice(0, 12).map(small))).filter((x) => !!x);
      set({ calls: [{ at: Date.now(), tool: name, summary: r.summary, ok: !r.error }, ...st.calls].slice(0, 30) });
      if (!READ_ONLY.has(name) || r.error) toast(`${r.error ? '⚠ ' : ''}Agent · ${r.summary}`);
      await fetch('api/mcp/result', { method: 'POST', body: JSON.stringify({ call, content: r.content, error: r.error, images: r.images, imageData }) }).catch(() => { /* the call is gone */ });
    })();
  });
  // the stage shown, for the Settings dialog (without making this the tab in use)
  let mode = store.state.mode;
  const unsub = store.subscribe(() => {
    if (store.state.mode === mode) return;
    mode = store.state.mode;
    void fetch('api/mcp/focus', { method: 'POST', body: JSON.stringify({ id: pageId, stage: mode, quiet: true }) }).catch(() => { /* the server is gone */ });
  });
  window.addEventListener('focus', focus);
  document.addEventListener('visibilitychange', focus);
  w.__mvMcpStop = () => { es.close(); unsub(); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus); set({ connected: false }); };
}
