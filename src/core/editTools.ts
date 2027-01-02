// The Edit stage's tools, as an AI sees them: names, descriptions and input schemas. Like planTools.ts: shared by the
// editor (which runs them: src/editor/editTools.ts, every change a store edit with undo) and the server (the MCP
// endpoint lists them even while no editor is open). Keep this file free of browser code.
//
// All of them act on the composition open in the editor (the main timeline, or a composition: edit_composition changes
// it). Times are seconds (or "m:ss.s") on that composition's clock: the song's for the main timeline, a composition's
// own 0…duration for a composition. Edges and keys land on whole frames.
import { FX_DEFS } from './daw';
import type { ToolSpec } from './planTools';

const TIME = { type: ['number', 'string'], description: 'seconds, or "m:ss.s"' };
const IDS = { type: 'array', items: { type: 'string' } };
const CLIP_IDS = { ...IDS, description: 'clip ids (edit_get_timeline lists them)' };
const TRACK = { type: 'string', description: 'a track id or name; "top" / "bottom"' };

/** a list of sound effects, on a clip or on an audio track */
const soundFx = (what: string) => ({
  type: 'array',
  description: `${what}. Types and parameters (name min…max, defaults apply to what you leave out; a preset is a starting point params then change): ${Object.entries(FX_DEFS).map(([type, d]) => `${type} (${d.hint}): ${d.params.map((p) => `${p.key} ${p.choices ? p.choices.map((c) => `${c.v}=${c.label}`).join('/') : `${p.min}…${p.max}`}${p.fixed || p.choices ? ' (one value)' : ''}`).join(', ')}${d.presets ? `; presets: ${d.presets.map((p) => p.name).join(', ')}` : ''}`).join(' · ')}`,
  items: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: Object.keys(FX_DEFS) },
      on: { type: 'boolean' },
      preset: { type: 'string', description: 'reverb, phone' },
      params: { type: 'object', description: 'parameters by key: a number, or keyframes { "keys": [{ "t": seconds on the composition\'s clock, "v": number, "ease": as in edit_set_params }] }, e.g. reverb { "mix": 0.3 } or filter { "freq": { "keys": [{ "t": 10, "v": 300 }, { "t": 14, "v": 8000 }] } }. The ones marked "one value" cannot be keyframed', additionalProperties: { type: ['number', 'object'] } },
    },
    required: ['type'],
  },
});

const THROUGH = { type: 'boolean', description: 'for a clip that uses a template (edit_templates): true changes the template, and so every clip that uses it. Without it, what the template sets is left as it is' };

/** the clip properties that edit_add_clips and edit_set_clips share */
const CLIP_PROPS = {
  name: { type: 'string' },
  enabled: { type: 'boolean', description: 'false: the clip is off (does not render)' },
  solo: { type: 'boolean' },
  locked: { type: 'boolean', description: 'a locked clip cannot be moved, trimmed or deleted' },
  blend: { type: 'string', description: 'blend mode: normal, screen, plus-lighter, multiply, overlay, soft-light, hard-light, color-dodge, color-burn, darken, lighten, difference, exclusion, hue, saturation, color, luminosity' },
  fadeIn: { type: 'number', description: 'seconds of fade in (opacity)' },
  fadeOut: { type: 'number', description: 'seconds of fade out' },
  clipBelow: { type: 'boolean', description: 'only visible where the clip directly below has alpha' },
  tag: { type: ['integer', 'null'], description: 'tag number 1–9 (a colour label; edit_get_timeline lists the tags); null or 0 clears it' },
  color: { type: 'string', description: 'timeline tint (a CSS colour)' },
};

const PARAM_VALUE = {
  description: 'a number, string (select / colour / text) or boolean sets the value; an object { keys: [{ t, v, ease }], mod: [{ src, amount }] } animates it',
  oneOf: [
    { type: ['number', 'string', 'boolean'] },
    {
      type: 'object',
      properties: {
        keys: { type: 'array', items: { type: 'object', properties: { t: TIME, v: { type: ['number', 'string', 'boolean'] }, ease: { type: 'string', description: 'easing to the next key: linear, easeInOut, easeIn, easeOut, expoIn, expoOut, backIn, backOut, bezier, hold, holdNext' } }, required: ['t', 'v'] }, description: 'keyframes (replace the ones there are)' },
        mod: { type: 'array', items: { type: 'object', properties: { src: { type: 'string', description: 'rms, bass, mid, high, onset, centroid, beat, bar, lfo, sectionProgress, layerProgress' }, amount: { type: 'number' }, release: { type: 'number' }, curve: { type: 'number' }, gate: { type: 'number' } }, required: ['src', 'amount'] }, description: 'audio / beat modulation added on top (replaces the ones there are)' },
        clear: { type: 'boolean', description: 'true: drop keys and modulation, keep the value at `at` (or the first key)' },
      },
    },
  ],
};

export const EDIT_TOOL_SPECS: ToolSpec[] = [
  // ---- reading ----------------------------------------------------------------------------------------------------
  {
    name: 'edit_get_timeline',
    description: 'The Edit stage\'s timeline of the open composition as text: the output (size, fps, length), the tracks (top first: that is the compositing order, upper tracks draw over lower ones) and every clip with its id, kind, source, start–end, track, in-point and speed, fades, blend, tag, transition into it, effects and keyed params. Also the playhead, the selection, the compositions and the footage count. Start here. edit_get_clip shows one clip\'s parameters in full; edit_list_media the footage; edit_list_edit_options the generators, effects and transitions.',
    params: {
      track: { ...TRACK, description: 'only this track' },
      from: { ...TIME, description: 'only clips that reach into the window from here' },
      to: { ...TIME, description: '… up to here' },
    },
    readOnly: true,
  },
  {
    name: 'edit_get_clip',
    description: 'One or more clips in full: timing, source, every parameter that is not at its default (value, or its keyframes and modulation), the effects with their parameters, masks, the transition into it, and what could be set (parameter names, ranges, choices). all: true lists every parameter, including those at their defaults.',
    params: { ids: CLIP_IDS, all: { type: 'boolean', description: 'every parameter, not only the changed ones' } },
    required: ['ids'],
    readOnly: true,
  },
  {
    name: 'edit_list_media',
    description: 'The footage (videos and pictures) the project can use, with the id edit_add_clips takes: kind, length, size, fps, and how many clips use it. Also the compositions that can be placed as clips. Footage is added to the project in the Media stage (or by the plan tools): this only lists it.',
    params: {
      search: { type: 'string', description: 'part of the id' },
      kind: { type: 'string', enum: ['video', 'image'] },
      unused: { type: 'boolean', description: 'only footage no clip uses yet' },
      limit: { type: 'integer', description: 'default 60' },
    },
    readOnly: true,
  },
  {
    name: 'edit_list_edit_options',
    description: 'What a clip can be made of or given. what: "generators" (visualizers, shapes, text, fills, particles, shaders, scripts — id, category, parameters), "effects" (the effect stack: colour, key, blur, sharpen… — type and parameters) or "transitions" (the cut between two clips). Without id: a short list; with id: that one in full (every parameter with its range, choices and default). Use the ids in edit_add_clips, edit_add_effect and edit_set_transition.',
    params: {
      what: { type: 'string', enum: ['generators', 'effects', 'transitions'] },
      id: { type: 'string', description: 'one generator id, effect type or transition type, for its parameters' },
    },
    required: ['what'],
    readOnly: true,
  },

  // ---- placing and moving clips -----------------------------------------------------------------------------------
  {
    name: 'edit_add_clips',
    description: 'Put clips on the timeline, as one undo step. Each item is footage (media: id from edit_list_media), a composition (comp: id or name) or a generator (generator: id from edit_list_edit_options). Footage and compositions default to their own length (a picture: to the end of its song section, else 8 s) from the in-point; a generator needs end or duration. Without track the clip goes on the top track when that is free for its span, else on a new track above; with track it goes there exactly (overlapping a clip on the same track makes a transition: the later clip fades in over the earlier one). Without start: the end of the last clip on the track, else the playhead.',
    params: {
      items: {
        type: 'array',
        description: 'the clips, in order',
        items: {
          type: 'object',
          properties: {
            media: { type: 'string', description: 'footage id (edit_list_media)' },
            comp: { type: 'string', description: 'composition id or name' },
            generator: { type: 'string', description: 'generator id (edit_list_edit_options what=generators)' },
            start: TIME,
            end: TIME,
            duration: { type: 'number', description: 'seconds (instead of end)' },
            track: TRACK,
            newTrack: { type: 'boolean', description: 'put it on a new track above the top one (several items with newTrack share that one new track)' },
            in: { type: 'number', description: 'footage / composition in-point: the second of the source the clip starts at (default 0)' },
            speed: { type: 'number', description: 'footage playback speed (default 1; 0 freezes a frame)' },
            params: { type: 'object', description: 'parameters by key as in edit_set_params (plain values only), e.g. { "opacity": 0.8, "scale": 1.2 }', additionalProperties: { type: ['number', 'string', 'boolean'] } },
            ...CLIP_PROPS,
          },
        },
      },
    },
    required: ['items'],
  },
  {
    name: 'edit_list_sounds',
    description: 'The sound files of the project an audio track can play: the sounds in the media folders (any sub-folder), the project folder, the stems, and the sound of videos already extracted. Their paths are what edit_add_audio takes as file. A video\'s own sound does not need a file: edit_split_audio puts it on an audio track.',
    params: { search: { type: 'string', description: 'part of the path' } },
    readOnly: true,
  },
  {
    name: 'edit_add_audio',
    description: 'Put sounds on AUDIO tracks as audio clips (sound effects, voice, ambience, a second music bed…): they are heard besides the song, in the preview and the render, each audio track with its own level, pan and effects (edit_tracks). An audio clip is a stretch of a sound file: it defaults to the whole file, from the in-point at its speed. Without track it goes on a free audio track (a new one when none is free); newTrack: true shares one new audio track among the items. Without start: the end of the track, else the playhead. Trim, move, split and fade it with the same tools as any clip; level, speed, in-point and loop with edit_set_clips; wave_open edits it down to the sample. Audio tracks are below the video ones.',
    params: {
      items: {
        type: 'array',
        description: 'the sounds, in order',
        items: {
          type: 'object',
          properties: {
            file: { type: 'string', description: 'project-relative path of the sound (edit_list_sounds)' },
            start: TIME,
            end: TIME,
            duration: { type: 'number', description: 'seconds (instead of end; longer than the sound = silence after it, unless loop)' },
            track: { ...TRACK, description: 'an audio track (id or name)' },
            newTrack: { type: 'boolean', description: 'a new audio track (several items with newTrack share it)' },
            in: { type: 'number', description: 'in-point: the second of the sound the clip starts at (default 0)' },
            speed: { type: 'number', description: 'playback speed 0.1–4, the pitch follows (default 1)' },
            gain: { type: 'number', description: 'the clip\'s level, dB (−36…12)' },
            loop: { type: 'boolean', description: 'start the sound over when the clip is longer than it' },
            fadeIn: { type: 'number', description: 'seconds' },
            fadeOut: { type: 'number', description: 'seconds' },
            name: { type: 'string' },
          },
          required: ['file'],
        },
      },
    },
    required: ['items'],
  },
  {
    name: 'edit_split_audio',
    description: 'Split the sound off footage clips onto audio tracks: each clip gets an audio clip of the same stretch of its sound (same place, in-point, speed, loop, fades and level) and the video itself goes silent. The video\'s audio is extracted once to a WAV (shared by every clip of that file); the audio clips only point into it, so they can be trimmed longer again, moved, split, given a level / pan / effects (the track) and edited in Wave. Clips with a time remap or frozen (speed 0) have no sound to follow and are skipped.',
    params: { ids: CLIP_IDS },
    required: ['ids'],
  },
  {
    name: 'edit_move_clips',
    description: 'Move clips in time and / or to another track (their keyframes move with them). Give to (the new start of the earliest of them; the others keep their distances) or by (seconds, negative = earlier), and / or track. ripple: true also shifts everything that starts after them on every track, so a gap closes or opens. Locked clips and locked tracks are left alone (the answer says so).',
    params: {
      ids: CLIP_IDS,
      to: { ...TIME, description: 'the earliest clip starts here' },
      by: { type: 'number', description: 'shift by this many seconds' },
      track: { ...TRACK, description: 'move every clip to this track' },
      newTrack: { type: 'boolean', description: 'move them to a new track above the top one' },
      ripple: { type: 'boolean' },
    },
    required: ['ids'],
  },
  {
    name: 'edit_trim_clip',
    description: 'Change where a clip starts and / or ends. Trimming the start of footage or a composition moves its in-point along, so the picture stays where it was on the timeline (what you cut is cut from its head). Footage that does not loop cannot be pulled past its source (the answer says what was clamped). ripple: true closes up (or opens) what follows on every track. A clip keeps at least one frame.',
    params: {
      id: { type: 'string' },
      start: TIME,
      end: TIME,
      duration: { type: 'number', description: 'seconds: moves the end (from the start as it is after this call)' },
      ripple: { type: 'boolean' },
    },
    required: ['id'],
  },
  {
    name: 'edit_split_clip',
    description: 'Cut a clip in two (or more) at times inside it. The pieces play the source without a jump; the new cut is a plain cut (no transition) and the pieces keep the clip\'s groups and tag. Returns the ids of all pieces, in time order.',
    params: { id: { type: 'string' }, at: { type: 'array', items: TIME, description: 'one or more times' } },
    required: ['id', 'at'],
  },
  {
    name: 'edit_duplicate_clips',
    description: 'Copy clips (parameters, keyframes, effects, masks). Without to / by / track the copy goes right after the original when that stretch of the track is free, else onto a new track above it. All the copies move together, keeping their distances.',
    params: {
      ids: CLIP_IDS,
      to: { ...TIME, description: 'the earliest copy starts here' },
      by: { type: 'number', description: 'seconds after the originals' },
      track: { ...TRACK, description: 'put every copy on this track' },
    },
    required: ['ids'],
  },
  {
    name: 'edit_delete_clips',
    description: 'Remove clips from the timeline (undoable in the editor). ripple: true pulls everything after each one back by its length, as Ripple delete does.',
    params: { ids: CLIP_IDS, ripple: { type: 'boolean' } },
    required: ['ids'],
    destructive: true,
  },

  // ---- properties and parameters ----------------------------------------------------------------------------------
  {
    name: 'edit_set_clips',
    description: 'Set properties of clips: name, on / off, solo, lock, blend mode, fade in / out, "clip to below", tag, tint, and sound: a video clip\'s own sound (sound: true plays the video\'s audio with the song, extracted to a WAV the first time; soundGain in dB; or split it onto its own audio track: edit_split_audio) and an audio clip\'s level, speed, in-point and loop (enabled: false mutes it; soundEffects: effects on that sound; wave_open with what: "clip" edits either down to the sample). Only what you give changes. For what the clip shows (opacity, scale, position, rotation, footage speed and in-point, generator settings…) use edit_set_params; to place or trim it, edit_move_clips / edit_trim_clip.',
    params: {
      ids: CLIP_IDS, ...CLIP_PROPS,
      sound: { type: 'boolean', description: 'video clips: play the video\'s own sound (mixed with the song)' },
      soundGain: { type: 'number', description: 'video clips: the sound\'s level, dB; audio clips: the clip\'s level' },
      speed: { type: 'number', description: 'audio clips: playback speed 0.1–4 (the pitch follows)' },
      in: { type: 'number', description: 'audio clips: in-point, the second of the sound the clip starts at' },
      loop: { type: 'boolean', description: 'audio clips: start the sound over when the clip is longer than it' },
      soundEffects: soundFx('audio clips, and video clips playing their sound: the clip\'s own effects, replacing the ones there are (in order, before the track\'s); [] removes them'),
      template: THROUGH,
    },
    required: ['ids'],
  },
  {
    name: 'edit_set_params',
    description: 'Set parameters of clips: the Layer group (opacity, x, y, scale, rotation, pivotX/Y, tilt / turn / depth), Look (blur, brightness, contrast, saturate, hue, invert, tint), Media (fit, focusX/Y, flipX, stretch), Video (offset = in-point, speed, loop, hold, remap, flow), the generator\'s own, or — with effect — an effect\'s. edit_get_clip lists the names, ranges and choices of a clip (names are checked: a wrong one is refused with the valid ones). A plain value sets it for the whole clip (and drops its keyframes, say so with at to key instead); with at (a time) a value becomes a keyframe there; an object { keys: [{t, v, ease}], mod: [{src, amount}] } animates it (keys replace the existing keys; t is on the composition clock, or from the clip start with relative: true). Values are clamped to the parameter\'s range (the answer says when). Several clips and params at once; one undo step.',
    params: {
      ids: CLIP_IDS,
      params: { type: 'object', description: 'parameter key → value (see above)', additionalProperties: PARAM_VALUE },
      effect: { type: 'string', description: 'an effect id (edit_get_clip lists them) or an effect type that the clip has once: the params are that effect\'s' },
      at: { ...TIME, description: 'make plain values keyframes at this time (a key on a parameter that has none starts it at its current value)' },
      relative: { type: 'boolean', description: 'times in keys (and at) count from each clip\'s start' },
      template: THROUGH,
    },
    required: ['ids', 'params'],
  },

  {
    name: 'edit_templates',
    description: 'Clip templates: named settings that several clips share. A template has the look and sound of the clip it was made from: transform and look parameters, blend, fades, masks, effects, level and sound effects, with their keyframes (counted from the clip\'s start) and modulation. It does not have the start, end, in-point, speed, loop or time remap, nor the source. A clip that uses one can\'t be changed in what the template sets; changing the template (edit_set_params, edit_set_clips, edit_add_effect or edit_set_effect with template: true on one of its clips) changes all of them, in every composition. action: list; create (from clip id, with a name; that clip then uses it); use (template on ids: replaces their settings; picture clips take templates made from picture clips, audio clips those from audio clips); detach (ids: they keep the settings they have as their own); rename (template, name); delete (template: its clips keep their settings).',
    params: {
      action: { type: 'string', enum: ['list', 'create', 'use', 'detach', 'rename', 'delete'] },
      template: { type: 'string', description: 'use, rename, delete: the template\'s id or name' },
      id: { type: 'string', description: 'create: the clip to make it from' },
      ids: { ...CLIP_IDS, description: 'use, detach: the clips' },
      name: { type: 'string', description: 'create, rename' },
    },
    required: ['action'],
    destructive: true,
  },

  // ---- effects and transitions ------------------------------------------------------------------------------------
  {
    name: 'edit_add_effect',
    description: 'Add an effect to clips (at the end of their effect stack, or at position). type from edit_list_edit_options what=effects (color (color correction: exposure, balance, contrast, saturation, tones, lift / gamma / gain / offset and log wheels as R G B numbers), recolor (replace one colour by another), key, edgeblur, motionblur, sharpen, compression (JPEG / video artifacts, quality 1-100), bands (cinematic letterbox bars), a shader:<file>). params sets its parameters at once. A composition clip takes colour effects only until it is precomposed. Returns the new effect ids.',
    params: {
      ids: CLIP_IDS,
      type: { type: 'string' },
      params: { type: 'object', description: 'the effect\'s parameters by key (plain values)', additionalProperties: { type: ['number', 'string', 'boolean'] } },
      position: { type: 'integer', description: 'index in the stack (0 = applied first); default: last' },
      template: THROUGH,
    },
    required: ['ids', 'type'],
  },
  {
    name: 'edit_set_effect',
    description: 'Switch an effect on or off, move it in the stack, or remove it. (Its parameters: edit_set_params with effect.)',
    params: {
      id: { type: 'string', description: 'the clip' },
      effect: { type: 'string', description: 'effect id, or its type when the clip has one of it' },
      enabled: { type: 'boolean' },
      position: { type: 'integer', description: 'move to this index (0 = applied first)' },
      remove: { type: 'boolean' },
      template: THROUGH,
    },
    required: ['id', 'effect'],
  },
  {
    name: 'edit_pin_screen',
    description: 'Pin a clip onto a flat screen (a monitor, laptop, phone, TV) that other footage shows while its camera moves: the clip is laid onto the screen\'s four corners with the footage\'s perspective and follows it through every camera move, also when the screen\'s edges leave the frame or are hidden. It adds a Screen pin effect to the clip (or uses the one it has), points it at the footage clip and follows the screen: a background job of a few seconds per second of footage, after which the pin works (edit_get_clip shows the state). A screen of one flat colour (green, blue, white) is followed by its edges, very exactly. Corners you give replace every placing the person made: ask first when there is one. corners: the screen\'s lit area, TL TR BR BL as x, y in the footage\'s own pixels (edit_list_media gives its size), on a frame where the whole screen shows (at). Edges you cannot judge are better placed by the person: Place corners in the clip\'s Screen pin settings, then call this with track: true and no corners. The pinned clip is drawn as it always is (its own scale, fit, effects), and the whole stage rectangle is laid onto the screen: a 16:9 clip fills a 16:9 screen.',
    params: {
      id: { type: 'string', description: 'the clip to pin onto the screen' },
      footage: { type: 'string', description: 'the footage clip (same composition) that shows the screen' },
      corners: { type: 'array', items: { type: 'number' }, description: 'eight numbers: x, y of the top left, top right, bottom right, bottom left corner of the screen on the footage picture (px)' },
      at: { ...TIME, description: 'the moment (the composition\'s clock, on the footage clip) of the frame the corners are given on; default the playhead' },
      margin: { type: 'number', description: 'how much frame / bezel around the screen is followed with it, as a fraction of the screen\'s height (default 0.06)' },
      below: { type: 'number', description: 'more of the same flat surface under the screen to follow, as a fraction of its height: a monitor\'s chin keeps the track alive when the screen\'s edges are out of frame (default 0)' },
      grow: { type: 'number', description: 'grow (+) or shrink (−) the pinned picture about the middle of the screen, e.g. 0.01 (default 0)' },
      track: { type: 'boolean', description: 'false: only set the pin up (default true: follow the screen too)' },
    },
    required: ['id', 'footage'],
  },
  {
    name: 'edit_set_transition',
    description: 'The transition into a clip, from the clip before it on its track (it must touch or overlap it). type: crossfade, morph, smoothcut or shader:<file> (edit_list_edit_options what=transitions); "none" removes it. a / b: seconds before / after the cut (a is taken from the outgoing clip, b from the incoming one: clamped to the room both clips have). params: the type\'s settings. A new transition starts from the last one used.',
    params: {
      id: { type: 'string', description: 'the incoming clip' },
      type: { type: 'string' },
      a: { type: 'number' },
      b: { type: 'number' },
      duration: { type: 'number', description: 'a = b = half of this' },
      params: { type: 'object', additionalProperties: { type: ['number', 'string', 'boolean'] } },
    },
    required: ['id'],
  },

  // ---- tracks, compositions, project ------------------------------------------------------------------------------
  {
    name: 'edit_tracks',
    description: 'Tracks of the open composition (the list is bottom → top = compositing order; edit_get_timeline shows them top first). action: add (name, index 0 = bottom; default: on top; kind "audio" makes an AUDIO track for sound clips — audio tracks are always below the video ones), rename, delete (with its clips!), move (to index), set (hidden = eye off, or mute on an audio track; solo; locked; color; audio tracks also volume, pan and effects), compact (pack the clips onto the fewest video tracks without changing the picture).',
    params: {
      action: { type: 'string', enum: ['add', 'rename', 'delete', 'move', 'set', 'compact'] },
      track: TRACK,
      name: { type: 'string' },
      index: { type: 'integer', description: 'position, 0 = bottom' },
      hidden: { type: 'boolean' },
      solo: { type: 'boolean' },
      locked: { type: 'boolean' },
      color: { type: 'string' },
      kind: { type: 'string', enum: ['video', 'audio'], description: 'add: the kind of track (default video)' },
      volume: { type: 'number', description: 'audio track: the fader, dB (−60…12)' },
      pan: { type: 'number', description: 'audio track: −1 (left) … 1 (right)' },
      effects: soundFx('audio track: the effect list, replacing the one there is (in order)'),
    },
    required: ['action'],
    destructive: true,
  },
  {
    name: 'edit_composition',
    description: 'Compositions: timelines besides the main one. Placed as clips they nest (sub-compositions); one placed nowhere is a timeline of its own (an alternate cut, a teaser) that can be rendered on its own. action: open (make this the one the tools act on and the editor shows: id / name, or "main"), create (name, duration — default 8 s, give the song length for a full alternate timeline; opens nothing), duplicate (a copy of the one named, or of the open one, as a new composition: comp "main" copies the main timeline; name optional; opens nothing), set (rename, duration, background, size and frame rate of the one named, or the open one). width, height and fps give a composition its own output (1080 × 1920 for a vertical short); without them it has the project\'s (edit_set_project). A composition placed in a frame of another shape is fitted by its clip\'s fit, focusX and focusY (edit_set_params): keyframe focusX to keep the subject in a narrower frame.',
    params: {
      action: { type: 'string', enum: ['open', 'create', 'duplicate', 'set'] },
      comp: { type: 'string', description: 'id or name; "main" for the main timeline' },
      name: { type: 'string' },
      duration: { type: 'number', description: 'seconds' },
      background: { type: 'string', description: 'a colour, or "" for none' },
      width: { type: ['integer', 'string'], description: 'its own width in pixels; "project" = the project\'s again' },
      height: { type: ['integer', 'string'], description: 'its own height; "project" = the project\'s again' },
      fps: { type: ['number', 'string'], description: 'its own frame rate; "project" = the project\'s again' },
      audition: { type: ['number', 'string'], description: 'the song second its 0 plays when it is open or rendered on its own (a short cut from the middle of the song), or "m:ss.s"; "auto" = where it is first placed, else the start of the song' },
    },
    required: ['action'],
  },
  {
    name: 'edit_set_project',
    description: 'The project\'s output, which compositions have too unless they set their own (edit_composition): width, height, fps, duration (s), background colour, scaling (bilinear | bicubic | lanczos), and the project camera (camera: { camX, camY, focus, camZoom, camRot } plain values). Only what you give changes. Changing fps or size re-times nothing: edges and keys snap to the new frame grid.',
    params: {
      width: { type: 'integer' }, height: { type: 'integer' }, fps: { type: 'number' }, duration: { type: 'number' },
      background: { type: 'string' },
      resample: { type: 'string', enum: ['bilinear', 'bicubic', 'lanczos'] },
      camera: { type: 'object', additionalProperties: { type: 'number' } },
    },
  },
  {
    name: 'edit_go_to',
    description: 'Show something to the person: move the playhead to a time and / or select clips in the editor (so the inspector shows them).',
    params: { time: TIME, select: { ...CLIP_IDS, description: 'clips to select (empty array: clear the selection)' } },
  },
];
