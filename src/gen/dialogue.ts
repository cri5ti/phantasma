// Storyboard generators (see design/script.md, "Storyboard").
//   dialogue  one line of the script, on screen while it is spoken: the speaker's name in small capitals above the
//             words, both in the speaker's colour, to the left or the right (alternating by who speaks), narration
//             (voice-over, off screen, no character) in the middle. Lines that overlap stack by `lane`.
//   block     structure of the script on the storyboard's Script track (a scene, an action paragraph): it draws
//             nothing, it only holds a place in time that the script, the storyboard and the timeline share.
import { parseWords, tokensOf } from '../core/storyboardWords';
import { FONTS } from './shapes';
import type { GenDef } from './types';

/** wrap `text` into rows no wider than `max` px with the context's current font */
export function wrapRows(ctx: { measureText(t: string): { width: number } }, text: string, max: number): string[] {
  const rows: string[] = [];
  let row = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const next = row ? `${row} ${w}` : w;
    if (row && ctx.measureText(next).width > max) { rows.push(row); row = w; } else row = next;
  }
  if (row) rows.push(row);
  return rows;
}

export const dialogueGen: GenDef = {
  id: 'dialogue',
  name: 'Dialogue',
  category: 'text',
  hidden: true,
  params: [
    { key: 'text', type: 'text', default: '', group: 'Dialogue', static: true, hint: 'what is said (kept in step with the script)' },
    { key: 'speaker', type: 'text', default: '', group: 'Dialogue', static: true, hint: 'who speaks; empty = narration' },
    { key: 'color', type: 'color', default: '#ffffff', group: 'Dialogue', hint: 'the speaker\'s colour (from the script\'s registry)' },
    { key: 'side', type: 'select', default: 'left', options: ['left', 'right', 'center'], group: 'Dialogue', static: true, hint: 'alternates by who speaks in the scene; narration is centred' },
    { key: 'words', type: 'text', default: '', group: 'Dialogue', static: true, hint: 'each word\'s start-end in seconds from the clip\'s start (edit them in the storyboard timeline)' },
    { key: 'wordMode', label: 'Words', type: 'select', default: 'karaoke', options: ['karaoke', 'reveal', 'line'], group: 'Dialogue', static: true, hint: 'karaoke: every word shown, lit as it is said · reveal: words appear as they are said · line: the whole line at once' },
    { key: 'cont', type: 'bool', default: false, group: 'Dialogue', static: true, hint: 'a later line of the same speech: no name over it' },
    { key: 'ext', type: 'text', default: '', group: 'Dialogue', static: true, hint: 'V.O., O.S. …' },
    { key: 'lyric', type: 'bool', default: false, group: 'Dialogue', static: true, hint: 'a sung line of the script (~ …)' },
    { key: 'estimated', type: 'bool', default: false, group: 'Dialogue', static: true, hint: 'the timing is the script\'s estimate: no one has set it yet' },
    { key: 'lane', type: 'number', default: 0, min: 0, max: 8, step: 1, group: 'Dialogue', static: true, hint: 'lines on screen together stack: 0 is the lowest' },
    { key: 'font', type: 'select', default: 'Inter', options: FONTS, group: 'Text', static: true },
    { key: 'weight', type: 'select', default: '400', options: ['300', '400', '700', '900'], group: 'Text', static: true },
    { key: 'size', type: 'number', default: 56, min: 8, max: 300, step: 1, group: 'Text' },
    { key: 'showName', label: 'Show name', type: 'bool', default: true, group: 'Text', static: true },
    { key: 'shadow', type: 'number', default: 10, min: 0, max: 60, step: 1, group: 'Style' },
  ],
  draw(ctx, p, f) {
    const text = `${p.lyric ? '\u266a ' : ''}${String(p.text ?? '').trim()}`.trim();
    if (!String(p.text ?? '').trim()) return;
    const size = p.size as number;
    const side = p.side as string;
    const margin = f.W * 0.06;
    const maxW = f.W * (side === 'center' ? 0.76 : 0.56);
    ctx.font = `${p.weight} ${size}px "${p.font}"`;
    const rows = wrapRows(ctx, text, maxW);
    const lh = size * 1.22;
    const nameSize = Math.max(10, size * 0.42);
    const name = p.showName && !p.cont && p.speaker ? `${String(p.speaker).toUpperCase()}${p.ext ? ` (${p.ext})` : ''}` : '';
    const toks = text.split(/\s+/).filter(Boolean);
    const blockH = rows.length * lh + (name ? nameSize * 1.5 : 0);
    // lanes stack upwards from the lower third
    const bottom = f.H * 0.9 - (p.lane as number) * (blockH + size * 0.5);
    const top = bottom - blockH;
    const x = side === 'right' ? f.W - margin : side === 'center' ? f.W / 2 : margin;
    ctx.save();
    ctx.textAlign = side === 'right' ? 'right' : side === 'center' ? 'center' : 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = String(p.color);
    ctx.shadowColor = '#000000cc';
    ctx.shadowBlur = p.shadow as number;
    let y = top;
    if (name) {
      ctx.font = `700 ${nameSize}px "${p.font}"`;
      (ctx as any).letterSpacing = `${nameSize * 0.18}px`;
      ctx.globalAlpha *= 0.85;
      ctx.fillText(name, x, y + nameSize);
      ctx.globalAlpha /= 0.85;
      (ctx as any).letterSpacing = '0px';
      y += nameSize * 1.5;
    }
    ctx.font = `${p.weight} ${size}px "${p.font}"`;
    const times = p.wordMode === 'line' ? null : parseWords(p.words);
    const counted = tokensOf(String(p.text ?? '')).length;
    if (!times || times.length !== counted) {
      rows.forEach((r, i) => ctx.fillText(r, x, y + lh * i + size * 0.95));
    } else {
      // word by word: each token carries the timing of the word it belongs to (a lone dash follows the word before it)
      const lyricOffset = p.lyric ? 1 : 0; // the note sign is not a word
      let wi = -1;
      const at = toks.map((tk, ti) => { if (ti >= lyricOffset && /[\p{L}\p{N}]/u.test(tk)) wi++; return Math.max(0, wi); });
      const t = f.layerT;
      const space = ctx.measureText(' ').width;
      let ti = 0;
      ctx.textAlign = 'left';
      const base = ctx.globalAlpha;
      rows.forEach((r, ri) => {
        const rt = r.split(' ');
        const w = ctx.measureText(r).width;
        let px = side === 'right' ? x - w : side === 'center' ? x - w / 2 : x;
        for (const tk of rt) {
          const k = Math.min(at[ti] ?? 0, times.length - 1);
          const [ws, we] = times[k];
          const cur = t >= ws && t < we, done = t >= we;
          const a = p.wordMode === 'reveal' ? (t >= ws ? 1 : 0) : done || cur ? 1 : 0.28;
          if (a > 0) {
            ctx.globalAlpha = base * a;
            ctx.fillStyle = cur ? '#ffffff' : String(p.color);
            if (cur) { ctx.shadowColor = String(p.color); ctx.shadowBlur = (p.shadow as number) + 12; } else { ctx.shadowColor = '#000000cc'; ctx.shadowBlur = p.shadow as number; }
            ctx.fillText(tk, px, y + lh * ri + size * 0.95);
          }
          px += ctx.measureText(tk).width + space;
          ti++;
        }
      });
      ctx.globalAlpha = base;
    }
    ctx.restore();
  },
};

export const blockGen: GenDef = {
  id: 'block',
  name: 'Script block',
  category: 'shape',
  hidden: true,
  params: [
    { key: 'kind', type: 'select', default: 'action', options: ['scene', 'action', 'label'], group: 'Block', static: true },
    { key: 'title', type: 'text', default: '', group: 'Block', static: true },
    { key: 'text', type: 'text', default: '', group: 'Block', static: true, hint: 'the paragraph (or label) as last synced with the script' },
    { key: 'estimated', type: 'bool', default: false, group: 'Block', static: true, hint: 'the timing is the script\'s estimate: no one has set it yet' },
    { key: 'color', type: 'color', default: '#ffffff', group: 'Label', hint: 'a label: the text\'s colour' },
    { key: 'font', type: 'select', default: 'Inter', options: FONTS, group: 'Label', static: true },
    { key: 'weight', type: 'select', default: '600', options: ['300', '400', '600', '700', '900'], group: 'Label', static: true },
    { key: 'size', type: 'number', default: 72, min: 8, max: 400, step: 1, group: 'Label', hint: 'a label: the size of its text' },
    { key: 'shadow', type: 'number', default: 14, min: 0, max: 80, step: 1, group: 'Label' },
  ],
  draw(ctx, p, f) {
    // a scene or an action paragraph is structure only; a label (a centered line of the script, `> he stands up <`) is a
    // visual cue: plain text in the middle of the picture for as long as it lasts
    if (p.kind !== 'label') return;
    const text = String(p.text ?? '').trim();
    if (!text) return;
    const size = p.size as number;
    ctx.save();
    ctx.font = `${p.weight} ${size}px "${p.font}"`;
    const rows = wrapRows(ctx, text, f.W * 0.8);
    const lh = size * 1.2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = String(p.color);
    ctx.shadowColor = '#000000d0';
    ctx.shadowBlur = p.shadow as number;
    const top = f.H / 2 - (rows.length * lh) / 2;
    rows.forEach((r, i) => ctx.fillText(r, f.W / 2, top + lh * i + size * 0.9));
    ctx.restore();
  },
};
