// The Wave stage's tools, as an AI sees them: names, descriptions and input schemas. Like planTools.ts / editTools.ts:
// shared by the editor (which runs them: src/editor/wave/tools.ts, every change a store edit with undo) and the server
// (the MCP endpoint lists them even while no editor is open). Keep this file free of browser code.
//
// They act on the edit open in the Wave stage (wave_open picks it). Times are seconds on the edit's own clock
// (0 … its length), or "m:ss.sss"; they land on whole samples.
import type { ToolSpec } from './planTools';

const TIME = { type: ['number', 'string'], description: 'seconds on the edit\'s clock, or "m:ss.sss"' };

export const WAVE_TOOL_SPECS: ToolSpec[] = [
  {
    name: 'wave_get_edit',
    description: 'The Wave stage (a precise audio editor): the edit that is open (what it was made from, its pieces of source audio, gains, the volume curve), the selection and cursor, a level profile (peak dBFS per stretch, as heard), and the other edits waiting to be baked. blocks: true also lists the DAW\'s tracks and blocks (ids for wave_open). from / to: a finer profile of that stretch. Start here.',
    params: {
      blocks: { type: 'boolean', description: 'also list the DAW tracks and their blocks' },
      from: { ...TIME, description: 'level profile from here' },
      to: { ...TIME, description: '… to here' },
      steps: { type: 'integer', description: 'how many stretches the profile has (default 40, at most 400)' },
    },
    readOnly: true,
  },
  {
    name: 'wave_open',
    description: 'Open audio in the Wave stage (the editor switches to it): a DAW block (block: its id; a block already playing an edit opens that edit), a clip\'s sound (what: "clip", clip: the id of an audio clip, or of a video clip whose own sound is on: edit_set_clips sound: true), the song (what: "song"; from / to select that stretch), or an edit waiting to be baked (edit: its id). Nothing changes until an edit is made: the first change saves the edit in the project, and a block plays its edit from then on.',
    params: {
      what: { type: 'string', enum: ['block', 'clip', 'song', 'edit'] },
      block: { type: 'string', description: 'DAW block id (wave_get_edit with blocks: true lists them)' },
      clip: { type: 'string', description: 'audio clip or video clip id (edit_get_timeline lists them)' },
      edit: { type: 'string', description: 'edit id' },
      from: { ...TIME, description: 'song: select from here' },
      to: { ...TIME, description: 'song: … to here' },
    },
    required: ['what'],
  },
  {
    name: 'wave_edit',
    description: 'Change the open edit; each call is one undo step. Ranges are from / to (default: the selection). cut / delete take the range out (what follows moves up; cut also copies it); copy puts it on the clipboard; paste inserts the clipboard at `at` (default the cursor), or over from / to when given; duplicate puts a copy right after the range; silence keeps its length with no sound; crop keeps only the range; reverse plays it backwards; gain changes its level by db; normalize moves its loudest sample to db dBFS (default -1; no range: all of it); fade_in / fade_out write a fade on the volume curve (soft 0…1: even in dB … even in amplitude, default 0.5); select sets the selection (and cursor) without changing anything.',
    params: {
      action: { type: 'string', enum: ['cut', 'copy', 'paste', 'delete', 'duplicate', 'silence', 'crop', 'reverse', 'gain', 'normalize', 'fade_in', 'fade_out', 'select'] },
      from: TIME,
      to: TIME,
      at: { ...TIME, description: 'paste: where (default the cursor)' },
      db: { type: 'number', description: 'gain: dB to add (negative: quieter); normalize: target peak dBFS' },
      soft: { type: 'number', description: 'fades: 0 … 1' },
      mode: { type: 'string', enum: ['ripple', 'overwrite'], description: 'cut / delete / paste / duplicate: ripple moves what follows (the length changes); overwrite moves nothing (cut and delete leave silence, paste and duplicate write over what is there). Default: the editor\'s setting' },
    },
    required: ['action'],
  },
  {
    name: 'wave_set_curve',
    description: 'The open edit\'s volume curve (dB over the edit\'s time; between points it runs straight in dB, or bent: bend -1 … 1, > 0 moves late, < 0 early; -60 dB or lower is silence; before the first point and after the last it stays level). points replace the curve between from and to (default: all of it; the level just outside is kept); clear: true removes the points in that range (or all).',
    params: {
      points: { type: 'array', items: { type: 'object', properties: { t: TIME, db: { type: 'number' }, bend: { type: 'number' } }, required: ['t', 'db'] } },
      from: TIME,
      to: TIME,
      clear: { type: 'boolean' },
    },
  },
  {
    name: 'wave_bake',
    description: 'Bake an edit (default: the open one) into a WAV and use it: a block edit\'s blocks play the new file; the song\'s edit is saved next to the song, analysed (takes a while) and becomes the project\'s song (its tempo map stays when the length did not change; clips on the video timeline do not move). discard: true drops the edit instead (its blocks play their original audio again). Undoable in the editor.',
    params: { edit: { type: 'string', description: 'edit id (default: the open one)' }, discard: { type: 'boolean' } },
    destructive: true,
  },
];
