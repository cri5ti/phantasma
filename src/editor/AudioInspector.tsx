// The inspector of sound on the timeline: an audio clip (its level, speed, in-point, fades, the Wave editor) and the audio
// track it sits on, which is a mixer strip — level, pan and the DAW's effects (daw/Fx).
import * as L from 'lucide-react';
import React from 'react';
import type { Draft } from 'immer';
import { LEVEL_DEF } from '../core/clipSound';
import type { ParamValue } from '../core/types';
import { containerOf, trimLimits, type Container } from '../core/timeline';
import { soundLen } from '../core/wave';
import type { DawEffect, Layer, Project, Track } from '../core/types';
import { setSoundGain, setStrip } from './clipSoundActions';
import { AddFx, FxRack } from './daw/Fx';
import { copySoundEffects } from './soundFxActions';
import { insp } from './insp';
import './daw/daw.css';
import { ParamField } from './ParamField';
import { BoolProp, EditName, NumProp, PlainProp, Section, useLocked } from './Props';
import { TemplateBar, TemplateButton, TemplateLock } from './Templates';
import { store, useStore, outNow, viewNow } from './store';
import { openClip } from './wave/state';
import { stemsOfSrc } from '../core/stems';
import { openStemsClip } from './daw/stemMix';

const fps = () => outNow().fps;

function editClip(id: string, fn: (l: Draft<Layer>) => void, merge?: string) {
  store.edit((p) => {
    const l = (containerOf(p, store.state.comp) as Draft<Container>).layers.find((x) => x.id === id);
    if (l) fn(l);
  }, merge);
}

/** A clip's level automation: keyframeable dB on top of its level (the diamond keys it at the playhead, the graph shapes it). */
export const LevelAuto: React.FC<{ layer: Layer }> = ({ layer }) => (
  <ParamField id="p.level" def={LEVEL_DEF} raw={layer.params.level} mergeKey={`${layer.id}.level`} layerStart={layer.start} layerEnd={layer.end}
    onChange={(v: ParamValue | undefined, merge?: string) => editClip(layer.id, (l) => { if (v === undefined) delete l.params.level; else l.params.level = v as any; }, merge)} />
);

const trackColor = (id: string | undefined) => (s: { project: Project; comp: string | null }) => containerOf(s.project, s.comp).tracks.find((t) => t.id === id)?.color ?? '#3ddc97';

/** A clip's own effects (an audio clip, or a video clip playing its sound), before its track's strip. */
export const ClipFx: React.FC<{ layer: Layer }> = ({ layer }) => {
  const color = useStore(trackColor(layer.track));
  // the other selected clips that have sound: an added effect goes on all of them
  const others = useStore((s) => (s.sel.layerIds?.includes(layer.id) ? containerOf(s.project, s.comp).layers.filter((l) => l.id !== layer.id && l.sound && s.sel.layerIds!.includes(l.id)).map((l) => l.id).join() : ''));
  const ids = others ? others.split(',') : [];
  const locked = useLocked('sfx.');
  const fx = Array.isArray(layer.sound?.fx) ? layer.sound.fx.filter(isFx) : [];
  return (
    <Section id="SoundEffects" title={fx.length ? `Sound effects (${fx.length})` : 'Sound effects'}
      right={<AddFx to={[layer.id, ...ids].map((id) => ({ scope: 'sfx', id }))} disabled={locked} onAdd={() => insp.setOpen('SoundEffects', true)} />}>
      {fx.length ? null : <div className="hint">EQ, compressor, reverb, a phone line… on this clip's sound, from the top down, before its track's effects.</div>}
      <FxRack host={{ scope: 'sfx', id: layer.id, color, fx }} />
      {fx.length && ids.length ? <div className="btns"><button onClick={() => copySoundEffects(layer, ids)} title="replace the sound effects of the other selected clips with these (settings and keyframes)">Copy effects to {ids.length} selected</button></div> : null}
    </Section>
  );
};

/** an effect the rack can show, known to this version or not */
const isFx = (f: DawEffect) => !!f && typeof f === 'object' && typeof f.id === 'string' && typeof f.type === 'string';

/** an audio track's strip: level, pan, effects */
export const TrackStrip: React.FC<{ track: Track }> = ({ track }) => (
  <>
    <NumProp id={`t.volume.${track.id}`} label="Level (dB)" hint="the track's fader: everything on it, after its effects" value={track.volume ?? 0} step={0.1} min={-60} max={12} slider
      onChange={(v) => setStrip(track.id, { volume: v })} />
    <NumProp id={`t.pan.${track.id}`} label="Pan" hint="-1 all left … 1 all right" value={track.pan ?? 0} step={0.01} min={-1} max={1} slider
      onChange={(v) => setStrip(track.id, { pan: v })} />
  </>
);

export const TrackFx: React.FC<{ track: Track }> = ({ track }) => {
  const fx = Array.isArray(track.fx) ? track.fx.filter(isFx) : [];
  return (
    <Section id="TrackEffects" title={fx.length ? `Track effects (${fx.length})` : 'Track effects'}
      right={<AddFx to={[{ scope: 'tfx', id: track.id }]} onAdd={() => insp.setOpen('TrackEffects', true)} />}>
      {fx.length ? null : <div className="hint">They work on everything on the track, from the top down, before its level.</div>}
      <FxRack host={{ scope: 'tfx', id: track.id, color: track.color ?? '#3ddc97', fx }} />
    </Section>
  );
};

export const AudioTrackInspector: React.FC<{ id: string }> = ({ id }) => {
  const track = useStore((s) => containerOf(s.project, s.comp).tracks.find((t) => t.id === id));
  const n = useStore((s) => containerOf(s.project, s.comp).layers.filter((l) => l.track === id).length);
  if (!track) return null;
  return (
    <div className="inspector">
      <div className="ititle">
        <EditName key={track.id} value={track.name} onChange={(v) => store.edit((p) => { const t = containerOf(p, store.state.comp).tracks.find((x) => x.id === id); if (t && v.trim()) t.name = v.trim(); }, `track-name-${id}`)} />
        <span className="tag">audio track</span>
      </div>
      <Section title="Mixer strip">
        <BoolProp id="t.mute" label="Muted" hint="nothing on the track is heard" value={!!track.hidden}
          onChange={(v) => store.edit((p) => { const t = containerOf(p, store.state.comp).tracks.find((x) => x.id === id); if (t) t.hidden = v || undefined; })} />
        <BoolProp id="t.solo" label="Solo" hint="only the soloed audio tracks are heard (the video's own sound too is left out)" value={!!track.solo}
          onChange={(v) => store.edit((p) => { const t = containerOf(p, store.state.comp).tracks.find((x) => x.id === id); if (t) t.solo = v || undefined; })} />
        <TrackStrip track={track} />
        <div className="dim">{n} clip{n === 1 ? '' : 's'} on this track. Several clips of the track share the strip; the master is the preview's volume.</div>
      </Section>
      <TrackFx track={track} />
    </div>
  );
};

export const AudioClipInspector: React.FC<{ layer: Layer }> = ({ layer }) => {
  const project = useStore((s) => s.project);
  const track = useStore((s) => containerOf(s.project, s.comp).tracks.find((t) => t.id === layer.track));
  const s = layer.sound;
  const frame = 1 / fps();
  const len = soundLen(project, layer);
  const speed = typeof layer.params.speed === 'number' ? layer.params.speed : 1;
  const off = typeof layer.params.offset === 'number' ? layer.params.offset : 0;
  const doc = stemsOfSrc(project, s?.src);
  const edited = !!s?.src?.startsWith('wave:');
  const { minStart, maxEnd } = trimLimits(layer, viewNow(), store.state.media);
  const timing = (key: 'start' | 'end' | 'fadeIn' | 'fadeOut', label: string) => {
    const lo = key === 'end' ? layer.start + frame : key === 'start' ? Math.max(0, minStart) : 0;
    const hi = key === 'start' ? layer.end - frame : key === 'end' && maxEnd < Infinity ? maxEnd : undefined;
    return <NumProp id={`a.${key}`} label={label} value={layer[key]} step={frame} min={lo} max={hi}
      onChange={(v) => editClip(layer.id, (l) => { l[key] = Math.max(0, key === 'start' || key === 'end' ? Math.min(hi ?? Infinity, Math.max(lo, v)) : v); }, `${layer.id}.${key}`)} />;
  };
  const param = (key: 'speed' | 'offset', v: number | undefined) => editClip(layer.id, (l) => { if (v === undefined) delete l.params[key]; else l.params[key] = +v.toFixed(4); }, `${layer.id}.${key}`);
  return (
    <div className="inspector">
      <div className="ititle">
        <EditName key={layer.id} value={layer.name} onChange={(v) => editClip(layer.id, (l) => { l.name = v; }, `${layer.id}.name`)} />
        <TemplateButton layer={layer} />
        <span className="tag">audio</span>
      </div>
      <TemplateBar layer={layer} />
      <TemplateLock layer={layer}>
      <Section title="Sound">
        <NumProp id="a.gain" label="Level (dB)" hint="this clip's level, on top of its fades and its track's fader" value={s?.gain ?? 0} step={0.1} min={-36} max={12} slider
          onChange={(v) => setSoundGain(layer.id, v)} />
        <LevelAuto layer={layer} />
        <NumProp id="a.speed" label="Speed" hint="plays faster or slower, the pitch follows (like tape)" value={speed} step={0.01} min={0.1} max={4}
          onChange={(v) => param('speed', v === 1 ? undefined : v)} />
        <NumProp id="a.offset" label="In-point (s)" hint="where in the sound the clip starts (trimming its head moves it)" value={off} step={0.01} min={0} max={Math.max(0, len - 0.05)}
          onChange={(v) => param('offset', v || undefined)} />
        <BoolProp id="a.loop" label="Loop" hint="start the sound over when the clip is longer than it" value={layer.params.loop === true}
          onChange={(v) => editClip(layer.id, (l) => { if (v) l.params.loop = true; else delete l.params.loop; })} />
        <div className="row">
          {doc ? <button className="accent" onClick={() => openStemsClip(layer)} title="its tracks, blocks, mixer and effects; the clip plays the new mix a moment after you leave the DAW"><L.AudioWaveform /> Open the stems in the DAW</button> : null}
          <button onClick={() => void openClip(layer.id)} title="cuts, copy / paste, levels on a curve, down to the sample — the clip plays the edit until you bake it"><L.AudioLines /> Edit in Wave{edited ? ' (edited)' : ''}</button>
        </div>
        <PlainProp id="a.src" label="Sound"><span className="mono dim" title={s?.src}>{s?.src?.startsWith('wave:') ? 'a Wave edit (not baked)' : doc ? `${doc.dir}/ · ${doc.session.tracks.length} stems` : s?.src ?? '—'}</span></PlainProp>
        {len ? <div className="dim">The sound lasts {len.toFixed(2)} s{speed !== 1 ? ` · ${(len / speed).toFixed(2)} s at ${speed}×` : ''}.</div> : null}
      </Section>
      <ClipFx layer={layer} />
      <Section title="Timing">
        {timing('start', 'Start')}
        {timing('end', 'End')}
        {timing('fadeIn', 'Fade in')}
        {timing('fadeOut', 'Fade out')}
        <BoolProp id="a.enabled" label="Heard" hint="off = muted (the track's speaker mutes the whole track)" value={layer.enabled}
          onChange={(v) => editClip(layer.id, (l) => { l.enabled = v; })} />
      </Section>
      </TemplateLock>
      {track ? (
        <Section title={`Track “${track.name}”`}>
          <TrackStrip track={track} />
        </Section>
      ) : null}
      {track ? <TrackFx track={track} /> : null}
    </div>
  );
};
