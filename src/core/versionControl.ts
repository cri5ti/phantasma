// Version control of a project folder (Settings → Version control): what server/gitApi.ts reports about its git
// repository and git-annex, and what the page sends back. Paths are relative to the project folder.

export type VcDest = 'annex' | 'git' | '?';

export interface VcChange {
  path: string;
  state: 'new' | 'modified' | 'deleted' | 'conflict';
  /** already in the index (git add was run on it) */
  staged: boolean;
  bytes: number;
  /** where the next commit puts it: the annex, plain git, or a rule the page can't evaluate ('?'); null when deleted */
  dest: VcDest | null;
  /** staged as plain git although the rules send it to the annex: the commit moves it to the annex first */
  fix: boolean;
}

export interface VcStatus {
  git: boolean;
  repo: boolean;
  /** the repository's folder, when it is bigger than the project (the project is a folder inside it) */
  outer: string;
  branch: string;
  head: string;
  commits: number;
  remotes: string[];
  annex: {
    installed: boolean;
    version: string;
    enabled: boolean;
    /** unlocked: real files in the project and a copy in .git/annex; thin: the two are hard links; locked: links into .git/annex */
    mode: 'unlocked' | 'thin' | 'locked';
    /** annex.largefiles: lines of .gitattributes, the git config value, the git-annex config value */
    rules: { from: string; rule: string }[];
  };
  changes: VcChange[];
  /** changes not listed (the list stops at a limit) */
  more: number;
  totals: { files: number; annex: number; git: number; annexFiles: number; gitFiles: number };
  /** files in the index as plain git although the rules send them to the annex */
  misplaced: { path: string; bytes: number; staged: boolean }[];
}

export interface VcBytes { files: number; bytes: number }

export interface VcSpace {
  at: number;
  ms: number;
  /** the project folder without .git; `ignored`: the part git ignores (_phantasma/, …); `linked`: hard links to annex content, counted there */
  work: VcBytes & { ignored: number; linked: number };
  /** the .git folder: packed and loose objects (the history of files in plain git), annex content, the rest */
  git: { bytes: number; packs: number; loose: number; annex: number; annexOther: number; other: number };
  /** loose objects no commit, branch or the index uses (left by files staged and then replaced) */
  unreachable: { objects: number; bytes: number };
  annex: null | {
    /** content of the files as they are now (any branch or the index) */
    current: VcBytes;
    /** content only past commits use: old versions of changed files */
    history: VcBytes;
    /** content no commit and no staged file uses */
    orphan: VcBytes;
    /** unlocked files: the copy in the project (each is on disk twice); `shared`: hard-linked (thin), on disk once */
    copies: VcBytes & { shared: number };
    /** annexed files no other repository has a copy of */
    onlyHere: VcBytes;
    repositories: number;
  };
}

export interface VcCommitFile { path: string; state: string; annexed: boolean; bytes: number }
export interface VcCommit {
  hash: string;
  short: string;
  author: string;
  at: number;
  subject: string;
  files: VcCommitFile[];
  more: number;
  /** bytes it added to plain git / to the annex (new and changed files) */
  gitBytes: number;
  annexBytes: number;
}
export interface VcLog { commits: VcCommit[]; total: number }

/** an extension as typed (".mp4", "*.MP4", "mp4") → "mp4"; junk (spaces, slashes) → '' */
const extOf = (e: string) => { const x = e.trim().replace(/^\*?\./, ''); return /^[\w.+-]+$/.test(x) ? x : ''; };

/**
 * The annex.largefiles rules a new setup writes to .gitattributes (attribute values can't hold spaces: one rule a pattern,
 * later lines win), from Settings → Project → Version control → Files: bigger than `largerThan`, the annex's types, plain git's.
 */
export function largefilesLines(o: { largerThan: string; annexTypes: string[]; gitTypes: string[] }): string[] {
  const size = o.largerThan.trim().replace(/\s+/g, '');
  return [
    '# git-annex: big media goes to the annex, everything else stays in plain git',
    ...(/^\d+(\.\d+)?[kmgt]?i?b?$/i.test(size) ? [`* annex.largefiles=largerthan=${size}`] : []),
    ...o.annexTypes.map(extOf).filter(Boolean).map((e) => `*.${e} annex.largefiles=anything`),
    ...o.gitTypes.map(extOf).filter(Boolean).map((e) => `*.${e} annex.largefiles=nothing`),
  ];
}

/** what a new setup adds to .gitignore: phantasma's caches always, then Settings → Project → Version control → Never versioned */
export const ignoreLines = (extra: string[]): string[] => [...new Set(['_phantasma/', ...extra.map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))])];
