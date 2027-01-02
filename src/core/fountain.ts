// Fountain 1.1 (plain-text screenplay format) classified line by line. Pure: no React, DOM or CodeMirror, so the editor
// (decorations, outline, cast), the server (export) and the AI tools read a script the same way.
// Spec: .ideas/scripts2.md (§3.1, §3.5, §3.7). Supported: chapters (#), scene headings (INT./EXT./EST./I/E or a leading
// "."), action ("!" forces it), character cues (uppercase, or "@" forced; "(V.O.)" extensions; "^" dual), dialogue,
// parentheticals, transitions (… TO: or ">"), synopses (=), lyrics (~), centered (> … <), page breaks (===), boneyard
// (/* … */). Inline notes ([[…]]) are marks inside a line, found with NOTE_RE.

export type Kind =
  | 'blank' | 'chapter' | 'heading' | 'action' | 'character' | 'paren' | 'dialogue'
  | 'transition' | 'synopsis' | 'lyric' | 'centered' | 'pagebreak' | 'boneyard';

export interface Line {
  kind: Kind;
  /** the line as written */
  text: string;
  /** chapter: 1…6 (the number of #) */
  level?: number;
  /** chapter: its title; heading: the whole heading without a scene number */
  title?: string;
  /** character / dialogue / paren: the speaker, upper-cased, without extension */
  speaker?: string;
  /** character: what follows the name in parentheses, e.g. "V.O." */
  ext?: string;
  /** heading */
  ie?: 'INT' | 'EXT' | 'EST' | 'I/E';
  /** heading: the location, as written (without INT. and without the time of day) */
  place?: string;
  /** heading: the separate places of an intercut ("A / B", "INTERCUT - A / B"), each with its offsets in `text`; one for an ordinary heading */
  places?: { name: string; at: [number, number] }[];
  /** heading: it cuts between its places (INTERCUT …, or … - INTERCUT) */
  intercut?: boolean;
  /** heading: the time of day, upper-cased ("NIGHT", "LATER"), when the heading has one */
  tod?: string;
  /** offsets in `text` of the heading's INT./EXT. prefix and its time of day, for the editor's marks */
  prefix?: [number, number];
  todAt?: [number, number];
  /** heading: offsets of the location in `text` */
  placeAt?: [number, number];
  /** character: offsets of the name (and of the extension) in `text` */
  nameAt?: [number, number];
  extAt?: [number, number];
}

export const NOTE_RE = /\[\[[^\]]*\]\]/g;

const HEADING_RE = /^(INT\.?\/EXT\.?|I\/E\.?|INT\.?|EXT\.?|EST\.?)(?=[.\s])\.?\s*/i;
/** INTERCUT - A / B, INTERCUT: A / B, INTERCUT A / B, INTERCUT WITH A / B */
const INTERCUT_RE = /^INTERCUT(?:ting)?(?:\s+(?:WITH|BETWEEN))?(?=[\s:.\-–—]|$)\s*[:.\-–—]?\s*/i;
const SCENE_NUM_RE = /\s+#[\w.-]+#\s*$/;
const TOD_SEP_RE = /\s+[-–—]\s+(?=[^-–—]*$)/;

const upper = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase();
const blank = (s: string | undefined) => s === undefined || s.trim() === '';

/** the scene heading in a line (without the blank-line rule): its parts, or null */
export function parseHeading(text: string): Pick<Line, 'ie' | 'place' | 'places' | 'intercut' | 'tod' | 'title' | 'prefix' | 'todAt' | 'placeAt'> | null {
  const forced = text.startsWith('.') && !text.startsWith('..');
  const body = forced ? text.slice(1) : text;
  const ic = HEADING_RE.test(body) ? null : INTERCUT_RE.exec(body);
  const m = ic ?? HEADING_RE.exec(body);
  if (!m && !forced) return null;
  const off = forced ? 1 : 0;
  let intercut = !!ic;
  let ie: Line['ie'];
  let prefix: [number, number] | undefined;
  if (m && !ic) {
    const w = m[1].toUpperCase().replace(/\./g, '');
    ie = w === 'EXT' ? 'EXT' : w === 'EST' ? 'EST' : w === 'IE' || w.includes('/') ? 'I/E' : 'INT';
    prefix = [off, off + m[1].length];
  }
  let rest = body.slice(m ? m[0].length : 0).replace(SCENE_NUM_RE, '');
  const restAt = off + (m ? m[0].length : 0);
  let place = rest.trim();
  let placeRaw = rest;
  let tod: string | undefined;
  let todAt: [number, number] | undefined;
  const sep = TOD_SEP_RE.exec(rest);
  if (sep) {
    placeRaw = rest.slice(0, sep.index);
    place = placeRaw.trim();
    tod = rest.slice(sep.index + sep[0].length).trim().toUpperCase();
    const from = restAt + sep.index + sep[0].length;
    todAt = [from, from + tod.length];
    if (/^INTERCUT(?:TING)?$/.test(tod)) { intercut = true; tod = undefined; todAt = undefined; } // "… - INTERCUT" is not a time of day
  }
  if (!place && !tod && !m) return null;
  const lead = placeRaw.length - placeRaw.trimStart().length;
  const placeAt: [number, number] | undefined = place ? [restAt + lead, restAt + lead + place.length] : undefined;
  // "A / B" is two places: always in an intercut, with spaces around the slash otherwise ("AC/DC CLUB" stays one)
  const places: { name: string; at: [number, number] }[] = [];
  if (place && placeAt) {
    const cut = intercut ? /\s*\/\s*/g : /\s+\/\s+/g;
    let a = 0;
    const push = (x: number, z: number) => {
      const raw = place.slice(x, z), t = raw.trim();
      if (!t) return;
      const from = placeAt[0] + x + raw.length - raw.trimStart().length;
      places.push({ name: t, at: [from, from + t.length] });
    };
    for (const x of place.matchAll(cut)) { push(a, x.index!); a = x.index! + x[0].length; }
    push(a, place.length);
  }
  return { ie, place, places: places.length ? places : undefined, intercut: intercut || undefined, tod, title: body.replace(SCENE_NUM_RE, '').trim(), prefix, todAt, placeAt };
}

let last: { text: string; lines: Line[] } | undefined;

/** every line of `text` classified (memoised on the last text: the editor asks on every redraw) */
export function classify(text: string): Line[] {
  if (last?.text === text) return last.lines;
  const raw = text.split('\n');
  const out: Line[] = [];
  let bone = false;
  let speaker: string | undefined; // inside a speech: who is speaking
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i];
    const prevBlank = i === 0 || blank(raw[i - 1]) || out[i - 1].kind === 'boneyard';
    const nextBlank = blank(raw[i + 1]);
    const L = (kind: Kind, extra?: Partial<Line>): Line => ({ kind, text: t, ...extra });
    if (bone) { out.push(L('boneyard')); if (t.includes('*/')) bone = false; continue; }
    if (t.trimStart().startsWith('/*') && !t.includes('*/')) { bone = true; out.push(L('boneyard')); speaker = undefined; continue; }
    if (blank(t)) { out.push(L('blank')); speaker = undefined; continue; }
    if (speaker !== undefined) { // a speech goes on until the next blank line
      out.push(/^\(.*\)\s*$/.test(t.trim()) ? L('paren', { speaker }) : L('dialogue', { speaker }));
      continue;
    }
    const ch = /^(#{1,6})\s*(.*)$/.exec(t);
    if (ch) { out.push(L('chapter', { level: ch[1].length, title: ch[2].trim() })); continue; }
    if (/^={3,}\s*$/.test(t)) { out.push(L('pagebreak')); continue; }
    if (t.startsWith('=')) { out.push(L('synopsis', { title: t.slice(1).trim() })); continue; }
    if (t.startsWith('~')) { out.push(L('lyric')); continue; }
    if (t.startsWith('!')) { out.push(L('action')); continue; }
    if (/^>.*<\s*$/.test(t)) { out.push(L('centered')); continue; }
    if (t.startsWith('>')) { out.push(L('transition')); continue; }
    if (prevBlank) {
      const h = parseHeading(t);
      if (h) { out.push(L('heading', h)); continue; }
      if (upper(t.trim()) && /TO:\s*$/.test(t.trim()) && nextBlank) { out.push(L('transition')); continue; }
      const forced = t.startsWith('@');
      const body = forced ? t.slice(1) : t;
      const m = /^([^(^]*?)\s*(\(([^)]*)\))?\s*\^?\s*$/.exec(body);
      const name = (m?.[1] ?? '').trim();
      if (m && !nextBlank && name && (forced || (upper(name) && /\p{L}/u.test(name)))) {
        const at = body.indexOf(name) + (forced ? 1 : 0);
        const ext = m[3];
        const extFrom = ext !== undefined ? t.indexOf('(', at + name.length) : -1;
        speaker = name.toUpperCase();
        out.push(L('character', {
          speaker, ext, nameAt: [at, at + name.length],
          extAt: extFrom >= 0 ? [extFrom, extFrom + ext!.length + 2] : undefined,
        }));
        continue;
      }
    }
    out.push(L('action'));
  }
  last = { text, lines: out };
  return out;
}

/** a line that starts a node of the script: a chapter heading or a scene heading */
export const startsNode = (l: Line) => l.kind === 'chapter' || l.kind === 'heading';

/** a stable hue (0…359) for a name: the same everywhere it is shown, until the registry gives it an own colour */
export function hueOf(name: string): number {
  let h = 2166136261;
  const s = name.toUpperCase();
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 360);
}

export interface Detected { name: string; lines: number }
/** characters (cues) and locations (headings) in a text, in order of first appearance, with how often */
export function detect(text: string): { characters: Detected[]; locations: Detected[] } {
  const chars = new Map<string, number>(), places = new Map<string, number>();
  for (const l of classify(text)) {
    if (l.kind === 'character' && l.speaker) chars.set(l.speaker, (chars.get(l.speaker) ?? 0) + 1);
    else if (l.kind === 'heading') for (const p of new Set((l.places ?? (l.place ? [{ name: l.place }] : [])).map((x) => x.name.toUpperCase()))) places.set(p, (places.get(p) ?? 0) + 1);
  }
  const arr = (m: Map<string, number>) => [...m].map(([name, lines]) => ({ name, lines }));
  return { characters: arr(chars), locations: arr(places) };
}
