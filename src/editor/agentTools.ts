// Tools an AI chat can use on a screen (server/agent.ts runs the model; the calls come back here and run in the page,
// so every change goes through the store: undo, history, autosave). A screen offers a list of these plus a snapshot of
// what it shows (text); the Plan stage's are in plan/tools.ts.

export interface AgentResult {
  /** what the model reads back: ids of what was made, what was clamped or skipped */
  content: string;
  /** one short line for the person (shown under the answer) */
  summary?: string;
  /** pictures for the model to look at (project-relative paths) */
  images?: string[];
}

/** what a running tool can do besides answering */
export interface ToolCtx {
  /** a line for the agent while the tool is still working (a long wait: what it waits for, how long it may take) */
  progress?: (message: string) => void;
  /** the tool only waits from here on: what changes meanwhile is not its doing */
  idle?: () => void;
}

export interface AgentTool {
  name: string;
  description: string;
  /** JSON-schema properties of the input object */
  params: Record<string, unknown>;
  required?: string[];
  /** throw to report a mistake to the model (it can try again) */
  run: (input: any, ctx?: ToolCtx) => AgentResult | Promise<AgentResult>;
}

/** what the server forwards to the model */
export const toolDefs = (tools: AgentTool[]) =>
  tools.map((t) => ({ name: t.name, description: t.description, input_schema: { type: 'object', properties: t.params, required: t.required ?? [] } }));

export async function runAgentTool(tools: AgentTool[], name: string, input: unknown, ctx?: ToolCtx): Promise<{ content: string; summary: string; error?: boolean; images?: string[] }> {
  const t = tools.find((x) => x.name === name);
  if (!t) return { content: `there is no tool ${name}`, summary: `${name}: unknown tool`, error: true };
  try {
    const r = await t.run(input && typeof input === 'object' ? input : {}, ctx);
    return { content: r.content, summary: r.summary ?? name.replace(/_/g, ' '), images: r.images };
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    return { content: msg, summary: `${name.replace(/_/g, ' ')}: ${msg.split('\n')[0].slice(0, 90)}`, error: true };
  }
}

// ---- small helpers for tool inputs ----------------------------------------------------------------------------

/** seconds from a number or "m:ss(.s)" / "h:mm:ss" */
export function seconds(v: unknown, what = 'time'): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const s = v.trim().replace(/s$/, '');
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    const m = /^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(s);
    if (m) return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  throw new Error(`${what}: “${String(v)}” is not a time (seconds, or m:ss.s)`);
}

export const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : v === undefined || v === null ? [] : [v as T]);
export const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));
