import React from 'react';
import type { Draft } from 'immer';
import type { TempoSection } from '../core/types';
import { EditName, NumProp, PlainProp, Section } from './Props';
import { fmtTime, store, useStore, useTime } from './store';

/** Least-squares fit of tap times → (bpm, phase anchor). */
export function fitTaps(taps: number[]): { bpm: number; offset: number } | null {
  if (taps.length < 4) return null;
  const n = taps.length;
  // assume roughly regular taps; index each tap by rounding to the median interval (tolerates a skipped tap)
  const iv = taps.slice(1).map((t, i) => t - taps[i]).sort((a, b) => a - b)[Math.floor((n - 1) / 2)];
  const idx = taps.map((t) => Math.round((t - taps[0]) / iv));
  const mx = idx.reduce((a, b) => a + b, 0) / n;
  const my = taps.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (idx[i] - mx) * (taps[i] - my);
    sxx += (idx[i] - mx) ** 2;
  }
  const spb = sxy / sxx;
  return { bpm: 60 / spb, offset: my - spb * mx };
}

function editSection(i: number, fn: (s: Draft<TempoSection>) => void, merge?: string) {
  store.edit((p) => fn(p.tempo[i]), merge);
}

export const TempoPanel: React.FC<{ index: number }> = ({ index }) => {
  const s = useStore((st) => st.project.tempo[index]);
  const count = useStore((st) => st.project.tempo.length);
  const audio = useStore((st) => st.audio);
  const taps = useStore((st) => st.taps);
  const t = useTime();
  if (!s) return null;
  const spb = 60 / s.bpm;
  const fit = fitTaps(taps);
  const detected = audio?.meta.sections.find((a) => a.start < s.end && a.end > s.start && Math.abs(a.start - s.start) < 1);
  const setBpm = (bpm: number) => editSection(index, (x) => { x.bpm = +bpm.toFixed(3); });

  return (
    <div className="inspector">
      <div className="ititle">
        <EditName key={index} value={s.label} onChange={(v) => editSection(index, (x) => { x.label = v; }, `sec${index}.label`)} />
        <span className="tag">tempo section {index + 1}/{count}</span>
      </div>
      <Section id="Tempo section" title="Tempo">
        <NumProp id="sec.start" label="Start" value={s.start} step={0.01} disabled={index === 0} onChange={(v) => store.edit((p) => {
          p.tempo[index].start = v;
          if (index > 0) p.tempo[index - 1].end = v;
        }, `sec${index}.start`)} />
        <NumProp id="sec.end" label="End" value={s.end} step={0.01} disabled={index === count - 1} onChange={(v) => store.edit((p) => {
          p.tempo[index].end = v;
          if (index < p.tempo.length - 1) p.tempo[index + 1].start = v;
        }, `sec${index}.end`)} />
        <NumProp id="sec.bpm" label="BPM" value={s.bpm} step={0.01} min={1} onChange={(v) => editSection(index, (x) => { x.bpm = Math.max(1, v); }, `sec${index}.bpm`)} />
        <div className="grid2">
          <label />
          <div className="btns">
            <button onClick={() => setBpm(s.bpm * 2)}>×2</button>
            <button onClick={() => setBpm(s.bpm / 2)}>÷2</button>
            <button onClick={() => setBpm((s.bpm * 2) / 3)}>×⅔</button>
            <button onClick={() => setBpm((s.bpm * 3) / 2)}>×1.5</button>
          </div>
          {detected?.alt?.length ? (
            <>
              <label title="other periodicities the analysis found in this section">Detected</label>
              <div className="btns">
                <button onClick={() => setBpm(detected.bpm)}>{detected.bpm}</button>
                {detected.alt.map((a) => <button key={a} onClick={() => setBpm(a)}>{a}</button>)}
              </div>
            </>
          ) : null}
        </div>
        <NumProp id="sec.off" label="Downbeat at" hint="time of a downbeat — the bar grid is anchored here" value={s.beatOffset} text={String(+s.beatOffset.toFixed(4))} step={0.001}
          onChange={(v) => editSection(index, (x) => { x.beatOffset = v; }, `sec${index}.off`)} />
        <div className="grid2">
          <label />
          <div className="btns">
            <button title="the playhead is on a downbeat" onClick={() => editSection(index, (x) => { x.beatOffset = +t.toFixed(4); })}>= playhead</button>
            <button onClick={() => editSection(index, (x) => { x.beatOffset -= spb; })}>−1 beat</button>
            <button onClick={() => editSection(index, (x) => { x.beatOffset += spb; })}>+1 beat</button>
            <button onClick={() => editSection(index, (x) => { x.beatOffset -= 0.01; }, `sec${index}.nudge`)}>−10ms</button>
            <button onClick={() => editSection(index, (x) => { x.beatOffset += 0.01; }, `sec${index}.nudge`)}>+10ms</button>
          </div>
        </div>
        <NumProp id="sec.bpb" label="Beats / bar" value={s.beatsPerBar} step={1} min={1} max={16} perPx={0.1} onChange={(v) => editSection(index, (x) => { x.beatsPerBar = Math.max(1, Math.round(v)); }, `sec${index}.bpb`)} />
        <PlainProp id="sec.color" label="Color"><input type="color" value={s.color ?? '#5b8cff'} onChange={(e) => editSection(index, (x) => { x.color = e.target.value; }, `sec${index}.color`)} /></PlainProp>
      </Section>

      <Section title="Tap tempo">
        <div className="hint">Play, then press <b>T</b> on every beat (first tap on a downbeat). {taps.length} taps.</div>
        {fit ? (
          <div className="tapfit">
            <span>{fit.bpm.toFixed(2)} bpm · downbeat {fmtTime(fit.offset)}</span>
            <button onClick={() => { editSection(index, (x) => { x.bpm = +fit.bpm.toFixed(3); x.beatOffset = +fit.offset.toFixed(4); }); store.set({ taps: [] }); }}>Apply to section</button>
          </div>
        ) : null}
        <button onClick={() => store.set({ taps: [] })}>Clear taps</button>
      </Section>

      <Section title="Structure">
      <div className="btns">
        <button onClick={() => store.seek(s.start)}>Go to start</button>
        <button disabled={t <= s.start + 0.05 || t >= s.end - 0.05} onClick={() => store.edit((p) => {
          const cur = p.tempo[index];
          const nu = { ...cur, start: +t.toFixed(3), label: `${cur.label}b` };
          cur.end = +t.toFixed(3);
          p.tempo.splice(index + 1, 0, nu);
        })}>Split at playhead</button>
        <button disabled={index >= count - 1} onClick={() => store.edit((p) => {
          p.tempo[index].end = p.tempo[index + 1].end;
          p.tempo.splice(index + 1, 1);
        })}>Merge with next</button>
        <button disabled={count <= 1} onClick={() => {
          store.edit((p) => {
            if (index > 0) p.tempo[index - 1].end = p.tempo[index].end;
            else p.tempo[1].start = p.tempo[0].start;
            p.tempo.splice(index, 1);
          });
          store.set({ sel: {} });
        }}>Delete (merge into neighbour)</button>
      </div>
      </Section>
    </div>
  );
};
