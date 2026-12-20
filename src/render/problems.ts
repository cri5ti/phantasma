// Something that went wrong while drawing a frame (an effect, a shader, a transition). The editor logs it and draws
// on without that part; an export collects them and stops, so a final render never comes out silently without it.
type Sink = (msg: string, err: unknown) => void;
let sink: Sink | null = null;

export function reportProblem(msg: string, err?: unknown) {
  if (sink) sink(msg, err);
  else console.error(`[phantasma] ${msg}`, err ?? '');
}

/** run fn with problems collected into `into` (instead of logged) */
export function collecting<T>(into: string[], fn: () => T): T {
  const prev = sink;
  sink = (msg, err) => { into.push(err ? `${msg}: ${(err as Error)?.message ?? err}` : msg); };
  try { return fn(); } finally { sink = prev; }
}
