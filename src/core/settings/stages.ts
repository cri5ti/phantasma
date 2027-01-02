// Stages: the defaults each stage starts from (this computer, every project). What a stage remembers by itself
// (zoom, panel sizes, its tool's last values) stays in the stage.
import { page } from './types';

const ed = page('stages-edit', 'app', 'Snapping');
const snapTo = ed.in('Snap to');
const len = ed.in('New clips');
const nudge = ed.in('Arrow keys');

export const stagesEdit = {
  'edit.snapPx': ed.num('Snap distance', 8, { min: 0, max: 60, step: 1, unit: 'px' }),
  'edit.snapEdgePx': ed.num('Snap distance to clip edges', 22, { min: 0, max: 80, step: 1, unit: 'px' }),

  'edit.snapPlayhead': snapTo.bool('Playhead', true),
  'edit.snapSections': snapTo.bool('Sections', true),
  'edit.snapMarkers': snapTo.bool('Markers and cues', true),
  'edit.snapClips': snapTo.bool('Clip edges', true),
  'edit.snapFades': snapTo.bool('Fade points', true),
  'edit.snapBeats': snapTo.bool('Beats', true),

  'edit.stillToSection': len.bool('Pictures and generators last to the end of the section', true),
  'edit.stillSecs': len.num('Otherwise they last', 8, { min: 0.1, max: 600, step: 0.5, unit: 's' }),
  'edit.compSecs': len.num('A new empty composition lasts', 8, { min: 0.1, max: 600, step: 0.5, unit: 's', help: 'With an A/B range set, it is the range.' }),
  'edit.transition': len.select('First transition', 'last', [{ value: 'last', label: 'The last one used' }, { value: 'crossfade', label: 'Crossfade' }]),
  'edit.transitionSecs': len.num('Transition length (each side)', 0.5, { min: 0.02, max: 10, step: 0.05, unit: 's', help: 'Until one was used (with “the last one used”); a type with a length of its own keeps it.' }),

  'edit.nudgeFrames': nudge.num('← → move the playhead by', 1, { min: 1, max: 120, step: 1, unit: 'frames', help: 'Shift: a beat.' }),
  'edit.lyricNudgeMs': nudge.num('A lyric word moves by', 10, { min: 1, max: 500, step: 1, unit: 'ms' }),
  'edit.lyricNudgeShiftMs': nudge.num('With Shift', 50, { min: 1, max: 2000, step: 5, unit: 'ms' }),
};

const pn = page('stages-plan', 'app', 'Boards');

export const stagesPlan = {
  'plan.foldFinished': pn.bool('Fold finished shots when a board opens', true, { help: 'A frame marked done, or with an approved clip and nothing left to judge or make again, shows only its result. A click opens it.' }),
  'plan.tuckTakes': pn.bool('Put replaced takes away', true, { help: 'A rejected result goes behind “earlier takes” once a newer take of it is there.' }),
  'plan.shortTexts': pn.bool('Show long texts in short', true, { help: 'A prompt that was used shows only its title, a text over 180 words its first 12 lines. A button shows the rest.' }),
};

const dw = page('stages-daw', 'app', 'New DAW sessions');
const blocks = dw.in('Blocks');

export const stagesDaw = {
  'daw.bpm': dw.num('Tempo without a song', 120, { min: 30, max: 300, step: 1, unit: 'bpm' }),
  'daw.beatsPerBar': dw.select('Beats per bar', 4, [2, 3, 4, 5, 6, 7].map((n) => ({ value: n, label: `${n}/4` }))),
  'daw.fadeIn': blocks.num('New block fade in', 0, { min: 0, max: 8, step: 0.01, unit: 's', help: 'For the blocks a stem is cut into (never longer than the block).' }),
  'daw.fadeOut': blocks.num('New block fade out', 0, { min: 0, max: 8, step: 0.01, unit: 's' }),
};

const s3 = page('stages-3d', 'app', 'Free camera');
const look = s3.in('Quality');
const thumbs = s3.in('Storyboard pictures');
/** what the 3D stage remembers for this project (src/editor/scene3d/state.ts): not drawn as fields */
const scene3d = page('stages-3d', 'project', 'This project');

export const stages3d = {
  '3d.lens': s3.num('Lens', 35, { min: 8, max: 400, step: 1, unit: 'mm', help: 'Of a free camera in a scene that has no camera of its own.' }),
  '3d.flySpeed': s3.num('Fly speed', 0, { min: 0, max: 50, step: 0.1, unit: 'm/s', help: '0: from the size of the scene. The mouse wheel while flying sets a speed of its own for the project.' }),
  '3d.shadowMap': look.select('Shadows', 2048, [{ value: 1024, label: 'Low' }, { value: 2048, label: 'Normal' }, { value: 4096, label: 'High' }], { help: 'The sun’s shadow map. The 3D stage redraws at once; 3D clips in the editor after a reload.' }),
  '3d.ao': look.select('Ambient occlusion', 'normal', [{ value: 'off', label: 'Off' }, { value: 'low', label: 'Low' }, { value: 'normal', label: 'Normal' }, { value: 'high', label: 'High' }], { help: 'How much of the sky each surface sees (a room lit through its window). High takes more graphics memory.' }),
  '3d.thumbSize': thumbs.num('Size', 256, { min: 64, max: 1024, step: 32, unit: 'px', help: 'The small pictures of 3D clips (storyboard, timeline).' }),
  '3d.thumbQuality': thumbs.num('Quality', 70, { min: 20, max: 100, step: 5, unit: '%' }),
  /** the stage's look switches (only those that differ from shaded + lit) */
  '3d.scene.look': scene3d.json<Record<string, unknown>>('Look', {}),
  '3d.scene.shadows': scene3d.bool('Shadows and sky light', true, { hidden: true }),
  /** the free camera's glide / guides / rigs switches and fly speed (only those that differ from the defaults) */
  '3d.scene.freeopts': scene3d.json<Record<string, unknown>>('Free camera options', {}),
};

const tr = page('stages-tracking', 'app', 'Optical flow (slow motion)');
const scr = tr.in('Screen pinning');
const mo = tr.in('Morph');
const mt = tr.in('Motion tracking');
const fk = tr.in('Faces and keying');

export const stagesTracking = {
  /** the optical-flow defaults of the clip inspector (engine, size, iterations, model, CRF…): was localStorage mv.flow.opts */
  'flow.defaults': tr.json<Record<string, unknown>>('Optical flow', {}),

  'track.screenQuality': scr.select('Tracking', 'balanced', [{ value: 'fast', label: 'Fast' }, { value: 'balanced', label: 'Balanced' }, { value: 'fine', label: 'Fine (slower)' }], { help: 'How finely a pinned screen is followed. Screens tracked before keep their result.' }),
  'track.passes': mt.num('Passes', 3, { min: 1, max: 6, step: 1, help: 'For a Track effect that has not chosen its own.' }),

  'morph.engine': mo.select('Flow engine', 'ufm', [{ value: 'ufm', label: 'UFM' }, { value: 'raft', label: 'RAFT' }]),
  'morph.maxSide': mo.num('Flow size', 1024, { min: 256, max: 4096, step: 64, unit: 'px' }),
  'morph.iters': mo.num('Flow iterations', 24, { min: 4, max: 64, step: 1 }),
  'morph.step': mo.num('Flow grid step', 8, { min: 2, max: 64, step: 1, unit: 'px', help: 'One flow vector kept every so many pixels: smaller is finer and bigger on disk.' }),

  'faces.confidence': fk.num('Face detection confidence', 0.3, { min: 0.05, max: 0.95, step: 0.05, help: 'Lower finds painted and stylised faces. Pictures analysed before keep their result until analysed again.' }),
  'chroma.color': fk.color('Default key colour', '#00d040', { help: 'The screen colour a new Green screen effect starts on.' }),
};

const anz = page('stages-analyzers', 'app', 'Warnings');

export const stagesAnalyzers = {
  'an.cps': anz.num('Reading speed', 17, { min: 5, max: 40, step: 1, unit: 'characters/s', help: 'For subtitles and lyrics on screen; varies by language and audience.' }),
  'an.crossfadeDip': anz.num('Crossfade dip below', 90, { min: 50, max: 100, step: 1, unit: '%' }),
  'an.loopLong': anz.num('Long loop from', 5, { min: 0.5, max: 120, step: 0.5, unit: 's' }),
  'an.loopTail': anz.num('Loop tail up to', 2, { min: 0.1, max: 30, step: 0.1, unit: 's' }),
};

const sv = page('server', 'app', 'Network');
const where = sv.in('Folders');

export const server = {
  'server.port': sv.num('Port', 5170, { min: 1024, max: 65535, step: 1, env: 'MV_PORT', restart: true }),
  'server.https': sv.bool('Also open an https door', true, { restart: true, help: 'Needed for the microphone and clipboard on other devices.' }),
  'server.httpsPort': sv.num('https port', 0, { min: 0, max: 65535, step: 1, env: 'MV_HTTPS_PORT', restart: true, help: '0: the port + 1.' }),
  'server.lan': sv.bool('Reachable from other devices on the network', true, { restart: true, help: 'There is no login: anyone on the network can open the editor and use the MCP tools.' }),
  'server.root': where.path('Projects folder', '', { env: 'MV_ROOT', restart: true, placeholder: 'the folder that holds the phantasma folder' }),
};
