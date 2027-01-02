// Project-relative paths of the files that cards (and pages) show — pictures, clips, sounds — inside strings, and rewriting them
// when a file moves. Pure: the server (server/boardFiles.ts: it files pictures in their board's folder) and the editor (it
// follows a move at once) read paths the same way. A path is `ideas/<file>` (where uploads and results land first) or
// `boards/<board folders>/<file>` (where they live once a board holds them); in markdown it is `![alt](path)`.
export const ASSET_EXT = 'png|jpe?g|webp|gif|avif|mp4|m4v|mov|webm|mkv|wav|mp3|m4a|flac|ogg';
const ASSET_RE = new RegExp(String.raw`(?<![\p{L}\p{N}_./-])((?:ideas|boards)/(?:[\p{L}\p{N}_.-]+/)*[\p{L}\p{N}_-][\p{L}\p{N}_.-]*\.(?:${ASSET_EXT}))(?![\p{L}\p{N}_-])`, 'giu');

/** every asset path in a string */
export function assetPaths(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(ASSET_RE)) out.push(m[1]);
  return out;
}

/** the string with the paths `to` answers for put in their place (`to` returns undefined: the path stays) */
export function rewriteAssets(s: string, to: (path: string) => string | undefined): string {
  return s.replace(ASSET_RE, (m, p: string) => to(p) ?? m);
}

/** every asset path in any string of a value (an object tree), each once */
export function assetPathsIn(v: unknown, into = new Set<string>()): Set<string> {
  if (typeof v === 'string') { if (v.includes('/')) for (const p of assetPaths(v)) into.add(p); }
  else if (Array.isArray(v)) for (const x of v) assetPathsIn(x, into);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) assetPathsIn(x, into);
  return into;
}

/** the value with its asset paths rewritten; what has none of the paths is the same object (a copy is made only where a string changed) */
export function rewriteAssetsIn<T>(v: T, to: (path: string) => string | undefined, memo?: WeakMap<object, unknown>): T {
  if (typeof v === 'string') return (v.includes('/') ? rewriteAssets(v, to) : v) as T;
  if (!v || typeof v !== 'object') return v;
  const seen = memo?.get(v as object); // `memo`: many versions of one value share most of their parts — each part is walked once
  if (seen !== undefined) return seen as T;
  let res: unknown = v;
  if (Array.isArray(v)) {
    let out: unknown[] | null = null;
    v.forEach((x, i) => { const y = rewriteAssetsIn(x, to, memo); if (y !== x) { out ??= v.slice(); out[i] = y; } });
    res = out ?? v;
  } else {
    let out: Record<string, unknown> | null = null;
    for (const [k, x] of Object.entries(v)) { const y = rewriteAssetsIn(x, to, memo); if (y !== x) { out ??= { ...(v as Record<string, unknown>) }; out[k] = y; } }
    res = out ?? v;
  }
  memo?.set(v as object, res);
  return res as T;
}
