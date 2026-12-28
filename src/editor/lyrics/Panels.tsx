// Lyrics stage panels: word-tag toolbar, library (versions), export, template + song menus.
import { downloadTimed, hasSongAudio, lyricsLang, lyricsStem, lyricsTools, refineTiming, separateVocals, setLyricsLang } from '../lyricsActions';
import { autoLead } from '../daw/lyrics';
import { stemName } from '../../core/daw';
import * as L from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { parseLRC } from '../../core/lyrics';
import { applyRawText, applyTemplate, blocksFromTimed, compileExport, diffLines, lineTimes, lyricWords, sheetToText, sid, structureText, TEMPLATES, exportOptsOf } from '../../core/sheet';
import type { LyricSheet, WordTag } from '../../core/types';
import { store, useStore } from '../store';
import { useSetting } from '../settingsStore';
import { useDismiss } from '../useDismiss';
import { adoptSongTiming, alignSheet, seedFromSong, takeSongTempo, transcript } from './actions';
import { focusChat } from './Chat';
import { askText, openMenu, type MenuItem } from './menus';
import { editSheet, lx, sheet, toast, useLx, useSheet } from './state';

// ---- word tags ----------------------------------------------------------------------------------

export const TagBar: React.FC = () => {
  const ws = useLx((x) => x.wsel);
  const s = useSheet();
  const [note, setNote] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setNote(null), [ws]);
  if (!ws) return null;
  const labels = [...new Set(s.tags.filter((t) => t.label).map((t) => t.label!))].slice(0, 8);
  const tagged = s.tags.filter((t) => ws.lines.some((l) => l.line === t.line && t.from < l.to && t.to > l.from));
  const add = (kind: WordTag['kind'], label?: string, text?: string) => {
    editSheet((d) => {
      for (const l of ws.lines) {
        d.tags = d.tags.filter((t) => !(t.line === l.line && t.kind === kind && t.label === label && t.from < l.to && t.to > l.from));
        d.tags.push({ id: sid('t'), line: l.line, from: l.from, to: l.to, kind, label, note: text });
      }
    });
    lx.set({ wsel: null });
  };
  const untag = () => { editSheet((d) => { d.tags = d.tags.filter((t) => !tagged.some((x) => x.id === t.id)); }); lx.set({ wsel: null }); };
  const submitNote = () => {
    const v = (note ?? '').trim();
    if (!v) return;
    const m = v.match(/^([^:]{1,24}):\s*(.*)$/);
    if (m) add('note', m[1].trim(), m[2].trim() || undefined);
    else if (v.length <= 24 && !/\s{2,}/.test(v)) add('note', v);
    else add('note', undefined, v);
  };
  const x = Math.max(8, Math.min(window.innerWidth - 420, ws.rect.x));
  const y = ws.rect.y > 90 ? ws.rect.y - 40 : ws.rect.y + ws.rect.h + 8;
  return (
    <div className="lx-tagbar" ref={ref} style={{ left: x, top: y }} onMouseDown={(e) => { if ((e.target as HTMLElement).tagName !== 'INPUT') e.preventDefault(); }}>
      {note === null ? (
        <>
          <span className="sel">“{ws.text.length > 28 ? ws.text.slice(0, 28) + '…' : ws.text}”</span>
          <button className="t-replace" onClick={() => add('replace')} title="mark for replacement — the AI should change these words">Replace</button>
          <button className="t-keep" onClick={() => add('keep')} title="keep verbatim — the AI must not change these words">Keep</button>
          <button onClick={() => setNote('')} title="annotate with a custom label (label: note)">Note…</button>
          {labels.map((l) => <button key={l} className="t-note" onClick={() => add('note', l)}>{l}</button>)}
          {tagged.length ? <button onClick={untag} title="remove the tags under the selection">Untag</button> : null}
          <button className="accent" onClick={() => focusChat()} title="ask the AI about the selection (/)">Ask AI</button>
          <button onClick={() => lx.set({ wsel: null })}><L.X /></button>
        </>
      ) : (
        <>
          <input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="label  or  label: note  (e.g. rhyme: should rhyme with fire)"
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') submitNote(); if (e.key === 'Escape') setNote(null); }} />
          <button className="accent" onClick={submitNote}>Tag</button>
        </>
      )}
    </div>
  );
};

/** all tags, click to jump */
export function tagsMenu(x: number, y: number) {
  const s = sheet();
  const lines = new Map(s.blocks.flatMap((b) => b.lines.map((l) => [l.id, { b, l }] as const)));
  if (!s.tags.length) return toast('no tags yet — select words in the lyrics to tag them');
  openMenu(x, y, [
    { head: `${s.tags.length} tag${s.tags.length > 1 ? 's' : ''}` },
    ...s.tags.map((t) => {
      const e = lines.get(t.line);
      return {
        label: `${t.kind === 'note' ? t.label ?? 'note' : t.kind}: “${e?.l.text.slice(t.from, t.to)}”`, hint: e?.b.name,
        color: t.kind === 'replace' ? '#ff6b6b' : t.kind === 'keep' ? '#3ddc97' : '#b48cff',
        on: () => { if (e) lx.set({ focus: { block: e.b.id, line: e.l.id }, driver: null, center: centerOfLine(s, e.b.id, e.l.id) }); },
      };
    }),
  ]);
}

export function centerOfLine(s: LyricSheet, block: string, line: string) {
  const b = s.blocks.find((x) => x.id === block);
  if (!b) return lx.get().center;
  const i = b.lines.findIndex((l) => l.id === line);
  const t = lineTimes(b)[Math.max(0, i)];
  return t ? t.at + t.len / 2 : b.at;
}

// ---- export -------------------------------------------------------------------------------------

async function copy(text: string, what: string) {
  try { await navigator.clipboard.writeText(text); toast(`copied ${what}`); }
  catch { toast('clipboard blocked — select the text and copy it'); }
}

export const ExportPanel: React.FC = () => {
  const s = useSheet();
  // the limits a sheet has not set are the project's (Settings → Project → Lyrics → Lyric sheet)
  const styleLimit = useSetting('sheet.styleLimit'), lyricsLimit = useSetting('sheet.lyricsLimit');
  const out = useMemo(() => compileExport(s, { styleLimit, lyricsLimit }), [s, styleLimit, lyricsLimit]);
  const o = exportOptsOf(s, { styleLimit, lyricsLimit });
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => lx.set({ panel: null }));
  // only what is changed becomes the sheet's own (a limit left alone keeps following the project)
  const setO = (p: Partial<typeof o>) => editSheet((d) => { d.exportOpts = { layers: o.layers, gaps: o.gaps, energy: o.energy, styleLimit: s.exportOpts?.styleLimit, lyricsLimit: s.exportOpts?.lyricsLimit, ...p }; });
  const over = (n: number, lim: number) => (lim && n > lim ? 'over' : '');
  return (
    <div className="lx-modal-bg">
      <div className="lx-modal" ref={ref}>
        <div className="lx-drawer-h"><b>Export for the song generator</b><span className="grow" /><button className="accent" onClick={() => copy(out.all, 'style + lyrics')}>Copy all</button><button onClick={() => lx.set({ panel: null })}><L.X /></button></div>
        <div className="row pad opts">
          <label>layers <select value={o.layers} onChange={(e) => setO({ layers: e.target.value as any })}><option value="header">in the section header</option><option value="line">on their own line</option><option value="off">off</option></select></label>
          <label className="chk"><input type="checkbox" checked={o.gaps} onChange={(e) => setO({ gaps: e.target.checked })} /> pauses as [Instrumental break]</label>
          <label className="chk"><input type="checkbox" checked={o.energy} onChange={(e) => setO({ energy: e.target.checked })} /> energy words</label>
          <label>limits style <input type="number" value={o.styleLimit} onChange={(e) => setO({ styleLimit: Number(e.target.value) })} /> lyrics <input type="number" value={o.lyricsLimit} onChange={(e) => setO({ lyricsLimit: Number(e.target.value) })} /></label>
        </div>
        <div className="lx-exp">
          <div className="lx-exp-h">Style <span className={`cnt ${over(out.style.length, o.styleLimit)}`}>{out.style.length} / {o.styleLimit}</span><span className="grow" /><button onClick={() => copy(out.style, 'style')}>Copy</button></div>
          <textarea readOnly value={out.style || '(no style yet — write one in the Style strip)'} rows={3} />
          <div className="lx-exp-h">Lyrics <span className={`cnt ${over(out.lyrics.length, o.lyricsLimit)}`}>{out.lyrics.length} / {o.lyricsLimit}</span><span className="grow" /><button onClick={() => copy(out.lyrics, 'lyrics')}>Copy</button></div>
          <textarea readOnly value={out.lyrics} className="big" />
        </div>
      </div>
    </div>
  );
};

// ---- menus --------------------------------------------------------------------------------------

export function templatesMenu(x: number, y: number) {
  const empty = !sheet().blocks.some((b) => b.lines.length);
  openMenu(x, y, [
    { head: empty ? 'Lay out a structure' : 'Append a structure' },
    ...TEMPLATES.map((t) => ({ label: t.name, hint: `${t.parts.reduce((a, [, b]) => a + b, 0)} bars`, on: () => editSheet((d) => applyTemplate(d as LyricSheet, t)) })),
  ]);
}

import { energyFromSound } from './sound';
/** a .txt replaces the sheet's text (blocks matched by name); an .lrc also places the blocks at its timestamps */
function loadLyricsFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.txt,.lrc,text/plain';
  input.onchange = () => void input.files?.[0]?.text().then((text) => {
    if (sheet().blocks.some((b) => b.lines.length) && !confirm('Replace the lyric sheet with this file? (Ctrl+Z undoes it)')) return;
    const lrc = parseLRC(text);
    const timed = lrc?.map((l, i) => ({ text: l.text, t: l.t, e: Math.min(lrc[i + 1]?.t ?? l.t + 4, l.t + 8) })).filter((l) => l.text);
    editSheet((d) => {
      const s = d as LyricSheet;
      if (!timed?.length) return applyRawText(s, text);
      s.blocks = blocksFromTimed(s, timed);
      s.tags = [];
      delete s.version;
    });
    toast(timed?.length ? `loaded ${timed.length} timed lines` : 'lyrics loaded');
  });
  input.click();
}

/** how the timed words got their times */
function timingSummary() {
  const words = store.state.project.lyrics?.lines.flatMap((l) => l.words) ?? [];
  if (!words.length) return null;
  const n = (src: string) => words.filter((w) => (w.src ?? 'asr') === src).length;
  return `${words.length} words: ${n('asr')} transcript · ${n('interp')} guessed · ${n('aligned')} refined · ${n('manual')} hand-set`;
}

export const SongMenuButton: React.FC = () => {
  const hasSong = useStore((x) => hasSongAudio(x.project));
  const aligned = useStore((x) => !!x.project.lyrics?.lines.some((l) => l.sheet));
  const hasLyrics = useStore((x) => !!x.project.lyrics?.lines.length);
  const songTempo = useSheet().songTempo;
  const run = (label: string, f: () => Promise<unknown> | void) => async () => {
    toast(`${label}…`);
    try { await f(); } catch (e: any) { toast(`⚠ ${e?.message ?? e}`); }
  };
  const open = async (e: React.MouseEvent) => {
    const x = e.clientX, y = e.clientY;
    const [tr, tools] = await Promise.all([hasSong ? transcript().catch(() => null) : null, lyricsTools().catch(() => null)]);
    const stem = lyricsStem() ?? autoLead()?.src;
    const timing = timingSummary();
    const lang = lyricsLang();
    const files: MenuItem[] = [
      { label: 'Load .txt / .lrc…', hint: 'replace the sheet', on: loadLyricsFile },
      { label: 'Download timed lyrics (.srt)', disabled: !timing, on: () => downloadTimed('srt') },
      { label: 'Download timed lyrics (.lrc)', disabled: !timing, on: () => downloadTimed('lrc') },
    ];
    openMenu(x, y, hasSong ? [
      { head: 'Produced song' },
      { label: 'Transcribe + align', disabled: !!tools && !tools.openai, hint: tools && !tools.openai ? 'needs OPENAI_API_KEY' : stem ? `Whisper on ${stemName(stem)}` : tools?.vocals ? 'Whisper on the vocal stem' : 'Whisper', on: run('Transcribing the song', async () => {
        const { transcribe } = await import('../lyricsActions');
        await transcribe({ useVocals: true }); // the isolated vocal stem when there is one (a DAW stem wins)
        if (sheet().blocks.some((b) => b.lines.some((l) => lyricWords(l.text).length))) await alignSheet();
        else toast('transcribed — the sheet is empty: Song ▸ New lyrics from the transcript fills it');
      }) },
      { label: 'Re-align (stored transcript)', disabled: !tr, on: run('Aligning', () => alignSheet()) },
      { label: `Language: ${lang || 'auto'}…`, hint: 'helps Whisper', on: () => askText(x, y, 'Song language (ISO code, empty = auto)', lang, setLyricsLang, { placeholder: 'en' }) },
      '-',
      { head: 'Word timing' },
      ...(timing ? [{ label: timing, disabled: true } as MenuItem] : []),
      { label: tools?.vocals ? 'Isolate vocals again' : 'Isolate vocals', disabled: !tools?.demucs, hint: tools?.demucs ? 'local Demucs, a few minutes' : 'needs demucs', on: () => void separateVocals() },
      { label: 'Refine word timing', disabled: !tools?.torchaudio || !timing, hint: tools?.torchaudio ? 'local forced alignment' : 'needs torchaudio', on: () => void refineTiming() },
      ...(tools && (!tools.demucs || !tools.torchaudio) ? [{ label: 'Copy the install command', hint: 'for the local tools', on: () => { void navigator.clipboard?.writeText(tools.install); toast(tools.install); } } as MenuItem] : []),
      '-',
      { head: 'Sheet' },
      { label: 'Adopt song timing', hint: 'blocks → where they’re sung', disabled: !aligned, on: () => adoptSongTiming() },
      { label: 'Set energy from the sound', hint: 'loudness → energy curve', on: () => { try { toast(energyFromSound()); } catch (e: any) { toast(`⚠ ${e?.message ?? e}`); } } },
      { label: songTempo ? 'Song tempo (re-apply)' : 'Use song tempo', on: () => takeSongTempo() },
      '-',
      { label: 'New lyrics from the transcript', disabled: !tr, on: run('Seeding', () => seedFromSong('transcript')) },
      { label: 'New main lyrics from the timed lyrics', disabled: !hasLyrics, on: run('Seeding', () => seedFromSong('aligned')) },
      '-',
      ...files,
    ] : [
      { head: 'No song yet' },
      { label: 'Drop the produced song (wav/mp3) into the project folder and reload the page (the song is analysed on opening) — then align the sheet to it here.', disabled: true },
      '-',
      ...files,
    ]);
  };
  return <button onClick={open} title="align the sheet to the produced song, or seed it from the Whisper transcript">Song <L.ChevronDown /></button>;
};

