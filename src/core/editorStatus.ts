// The editor's status page (Settings → Status, and the project manager's Status tab): what phantasma can use on this
// machine and how it is set up — the AI services and their keys, local models, Python environments, programs, packages,
// settings — and which version of phantasma this is. Made by server/statusApi.ts, shown by src/editor/StatusPage.tsx.
// Never carries a secret: a key is described (set, where from, length, fingerprint), its characters are not sent.

/**
 * ok: there and working · warn: there, but something is off · missing: needed and not there ·
 * optional: not set up (only the features that need it are off) · unused: there, but nothing in phantasma uses it ·
 * info: a setting or a total, nothing to fix
 */
export type StatusState = 'ok' | 'warn' | 'missing' | 'optional' | 'unused' | 'info';

export interface StatusRow { k: string; v: string; mono?: boolean }

export interface StatusItem {
  id: string;
  label: string;
  state: StatusState;
  /** the line under the label: version, model, where it comes from */
  detail?: string;
  /** what phantasma uses it for */
  use?: string;
  /** what is wrong or missing, in words */
  note?: string;
  /** how to set it up or fix it: a command, or a step */
  fix?: string;
  version?: string;
  path?: string;
  /** the space it takes on disk; null: still being measured */
  bytes?: number | null;
  /** last changed: downloaded, installed, edited */
  at?: number;
  tags?: string[];
  /** more, shown when the row is opened */
  rows?: StatusRow[];
  /** "Check online" can test it (GET status/online) */
  online?: boolean;
  /** nothing to see (a setting at its default, a package as asked for): folded under "show more" */
  quiet?: boolean;
}

export interface StatusSection {
  id: string;
  label: string;
  hint?: string;
  items: StatusItem[];
}

export interface EditorStatus {
  at: number;
  /** how long it took to look (ms) */
  ms: number;
  /** sizes are still being measured: ask again shortly */
  measuring: boolean;
  editor: {
    name: string;
    version: string;
    /** this version's date and title, from CHANGELOG.md */
    released?: string;
    title?: string;
    /** the phantasma folder's git checkout */
    commit?: { hash: string; date: number; subject: string; branch: string; changed: number; since: number };
    node: string;
    started: number;
    /** the phantasma folder, the projects folder, and the project this page belongs to */
    root: string;
    projects: string;
    project?: string;
  };
  system: StatusRow[];
  sections: StatusSection[];
}

export interface OnlineCheck { ok: boolean; text: string }
export interface StatusOnline { at: number; checks: Record<string, OnlineCheck> }

/** what each state is called on the page */
export const STATE_LABEL: Record<StatusState, string> = {
  ok: 'ready', warn: 'needs a look', missing: 'missing', optional: 'not set up', unused: 'not used', info: 'setting',
};
