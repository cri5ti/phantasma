// What a setting is (src/core/settings/index.ts lists them all). Browser-free: the server, the editor and the
// Settings dialog read the same definitions.
//
// Two places hold values, never the defaults (an unset key = the default, so a default can change later):
//   app      ~/.phantasma/settings.json → values   (PHANTASMA_HOME): this computer, every project (server/settings.ts)
//   project  phantasma.json → settings              this project only, saved with it (the editor's autosave)

export type Scope = 'app' | 'project';
export type Kind = 'bool' | 'number' | 'text' | 'longtext' | 'select' | 'path' | 'list' | 'color' | 'json';

/** the Settings dialog's pages (src/editor/settings/pages.ts lays them out) */
export type PageId =
  | 'general-interface' | 'general-keyboard' | 'general-new'
  | 'project-audio' | 'project-lyrics' | 'project-generation' | 'project-storage' | 'project-vc'
  | 'ai-keys' | 'ai-models' | 'ai-generation' | 'ai-agents'
  | 'playback-preview' | 'playback-render' | 'playback-audio'
  | 'machine-tools' | 'machine-python' | 'machine-performance'
  | 'stages-edit' | 'stages-plan' | 'stages-daw' | 'stages-3d' | 'stages-tracking' | 'stages-analyzers'
  | 'server' | 'status';

export interface Option { value: string | number; label: string }

export interface SettingDef<T = unknown> {
  scope: Scope;
  page: PageId;
  /** a sub-heading on its page (fields of one group are shown together, in the order they are listed) */
  group?: string;
  label: string;
  /** one line under the field: what it does, why change it */
  help?: string;
  kind: Kind;
  def: T;
  options?: Option[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  placeholder?: string;
  /** read once when phantasma starts: the page says a restart is needed */
  restart?: boolean;
  /** kept, but not drawn as a field (a page draws it its own way, or it is remembered state) */
  hidden?: boolean;
  /** the .env variable this replaces: used (on the server) while the setting is unset */
  env?: string;
}

type Extra = Partial<Pick<SettingDef, 'group' | 'help' | 'min' | 'max' | 'step' | 'unit' | 'placeholder' | 'restart' | 'hidden' | 'env'>>;

/** builders for the settings of one page: `const s = page('general-interface', 'app')`, then `s.bool('Chime', true)` */
export function page(id: PageId, scope: Scope, group?: string) {
  const mk = <T>(kind: Kind, label: string, def: T, o?: Extra & { options?: Option[] }): SettingDef<T> => ({ scope, page: id, group, label, kind, def, ...o });
  return {
    /** a sub-heading for the fields that follow: `const g = s.in('Snapping')` */
    in: (g: string) => page(id, scope, g),
    bool: (label: string, def: boolean, o?: Extra) => mk<boolean>('bool', label, def, o),
    num: (label: string, def: number, o?: Extra) => mk<number>('number', label, def, o),
    text: (label: string, def: string, o?: Extra) => mk<string>('text', label, def, o),
    long: (label: string, def: string, o?: Extra) => mk<string>('longtext', label, def, o),
    path: (label: string, def: string, o?: Extra) => mk<string>('path', label, def, o),
    color: (label: string, def: string, o?: Extra) => mk<string>('color', label, def, o),
    list: (label: string, def: string[], o?: Extra) => mk<string[]>('list', label, def, o),
    // (the value's type is the options' values, not the default alone: getSetting('play.mode') is 'drop' | 'buffer')
    select: <V extends string | number>(label: string, def: NoInfer<V>, options: readonly ({ value: V; label: string } | V)[], o?: Extra) =>
      mk<V>('select', label, def,{ ...o, options: (options as readonly (Option | V)[]).map((x) => (typeof x === 'object' ? x : { value: x, label: String(x) })) }),
    json: <T>(label: string, def: T, o?: Extra) => mk<T>('json', label, def, { hidden: true, ...o }),
  };
}

/**
 * A stored value made safe: the wrong type, an unknown option or junk falls back to the default (an old or hand-edited
 * file must never break anything), numbers are kept inside min…max.
 */
export function clean<T>(d: SettingDef<T>, v: unknown): T {
  if (v === undefined || v === null) return d.def;
  switch (d.kind) {
    case 'bool': return (typeof v === 'boolean' ? v : d.def) as T;
    case 'number': {
      const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
      if (!Number.isFinite(n)) return d.def;
      return Math.min(d.max ?? Infinity, Math.max(d.min ?? -Infinity, n)) as T;
    }
    case 'select': return (d.options?.some((o) => o.value === v) ? v : d.def) as T;
    case 'list': return (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : d.def) as T;
    case 'json': return (typeof v === typeof d.def && (Array.isArray(v) === Array.isArray(d.def)) ? v : d.def) as T;
    default: return (typeof v === 'string' ? v : d.def) as T;
  }
}
