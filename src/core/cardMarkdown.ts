// The little markdown cards understand: `# ` … `###### ` headings, **bold**, `- ` / `1. ` lists, `code` and ``` fenced blocks.
// Pure (no React / DOM). What is inside code is literal: never a #tag, an ![image] or a [[mention]].

/** a closed ``` block (an unclosed fence is ordinary text, so it can't swallow the rest of a card) */
const FENCE = String.raw`^[ \t]*\`\`\`[^\`\n]*\n(?:[^\n]*\n)*?[ \t]*\`\`\`[ \t\r]*$`;
const INLINE = String.raw`(?<!\`)(\`+)(?!\`)[^\n]*?[^\`\n]\1(?!\`)`;
const CODE = new RegExp(`${FENCE}|${INLINE}`, 'gm');
const BOLD = /\*\*(?=[^\s*])([^\n]*?[^\s*])\*\*/g;

/** `![alt](path)`: 1 = the description, 2 = the path. A path may have spaces (a media folder called "scene 2") and brackets in pairs when it ends in a
 *  file extension; anything else ends at the first space or bracket */
export const PIC_LINK = String.raw`!\[([^\]\n]*)\]\((?!\s)((?:[^()\n"]|\([^()\n"]*\))+\.[A-Za-z0-9]{2,5}|[^)\s]+)\)`;
/** a fresh expression for every picture in a text */
export const picLinks = () => new RegExp(PIC_LINK, 'g');

/** the text with every code span blanked out, same length: match on this, slice the original */
export const maskCode = (text: string) => text.replace(CODE, (m) => '\uE000'.repeat(m.length));

/** run a rewrite over the text with code kept out of its way; `put` says what each code span comes back as */
export function shieldCode(text: string, fn: (s: string) => string, put: (code: string) => string = (c) => c): string {
  const kept: string[] = [];
  const s = text.replace(CODE, (m) => `\uE000${kept.push(m) - 1}\uE001`);
  return fn(s).replace(/\uE000(\d+)\uE001/g, (_, i) => put(kept[Number(i)]));
}

const fenceParts = (block: string) => {
  const lines = block.split('\n');
  const indent = /^[ \t]*/.exec(lines[0])![0].length;
  return { lang: lines[0].trim().slice(3).trim(), code: lines.slice(1, -1).map((l) => l.slice(Math.min(indent, /^[ \t]*/.exec(l)![0].length))).join('\n') };
};

/** what a code span says, without its backticks */
export const codeText = (span: string) => (/^[ \t]*```[^`\n]*\n/.test(span) ? fenceParts(span).code : span.replace(/^(`+)([\s\S]*)\1$/, '$2'));

export const stripBold = (s: string) => s.replace(BOLD, '$1');

/** a heading line: `#` … `######`, then a space (`#tag` is a tag, never a heading) */
const HEADING = /^[ \t]*(#{1,6})[ \t]+(.*)$/;
/** heading marks gone, the words kept */
export const stripHeadings = (s: string) => s.replace(/^[ \t]*#{1,6}[ \t]+/gm, '');

/** markup characters gone, words kept: for names and one-line labels */
export const stripMarks = (text: string) => shieldCode(text, (s) => stripBold(stripHeadings(s)), codeText);

export type MdBlock =
  | { t: 'line'; v: string }
  | { t: 'h'; level: number; v: string }
  | { t: 'li'; depth: number; marker: string; v: string }
  | { t: 'code'; lang: string; code: string };

/** a card's text as blocks, one per source line (a fenced block is one) */
export function mdBlocks(text: string): MdBlock[] {
  const out: MdBlock[] = [];
  const lines = (chunk: string) => {
    for (const l of chunk.split('\n')) {
      const h = HEADING.exec(l);
      if (h) { out.push({ t: 'h', level: h[1].length, v: h[2] }); continue; }
      const m = /^([ \t]*)([-*+•]|\d{1,3}[.)])[ \t]+(.*)$/.exec(l);
      if (!m) { out.push({ t: 'line', v: l }); continue; }
      const depth = Math.min(4, Math.floor(m[1].replace(/\t/g, '  ').length / 2));
      out.push({ t: 'li', depth, marker: /\d/.test(m[2]) ? m[2] : depth % 2 ? '◦' : '•', v: m[3] });
    }
  };
  let last = 0;
  for (const m of text.matchAll(new RegExp(FENCE, 'gm'))) {
    if (m.index > last) lines(text.slice(last, m.index - 1)); // -1: the newline before the fence
    out.push({ t: 'code', ...fenceParts(m[0]) });
    last = m.index + m[0].length + 1;
  }
  if (last < text.length) lines(text.slice(last));
  return out;
}

export type MdInline = { t: 'text'; v: string } | { t: 'code'; v: string } | { t: 'bold'; v: string };

/** one line as bold runs (parse their `v` again), code spans and the rest */
export function mdInline(line: string): MdInline[] {
  const split = (s: string, re: RegExp, make: (raw: string) => MdInline, rest: (raw: string) => MdInline[]) => {
    const out: MdInline[] = [];
    let last = 0;
    for (const m of (re === BOLD ? maskCode(s) : s).matchAll(re)) {
      if (m.index > last) out.push(...rest(s.slice(last, m.index)));
      out.push(make(s.slice(m.index, m.index + m[0].length)));
      last = m.index + m[0].length;
    }
    if (last < s.length) out.push(...rest(s.slice(last)));
    return out;
  };
  return split(line, BOLD, (raw) => ({ t: 'bold', v: raw.slice(2, -2) }), (plain) =>
    split(plain, new RegExp(INLINE, 'g'), (raw) => ({ t: 'code', v: codeText(raw) }), (v) => [{ t: 'text', v }]));
}
