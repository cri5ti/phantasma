// Playback & render: the preview, its caches and proxies, export defaults, sound output (this computer).
import { page } from './types';

const pv = page('playback-preview', 'app', 'Preview');
const play = pv.in('Playback');
const cache = pv.in('Frame cache');
const prox = pv.in('Proxies (made when footage is scanned)');

export const playbackPreview = {
  'preview.scale': pv.select('Resolution of a project opened for the first time', 0.5, [{ value: 1, label: 'Full' }, { value: 0.5, label: '1/2' }, { value: 0.25, label: '1/4' }, { value: 0.125, label: '1/8' }], { help: 'Each project then remembers its own (the eye menu).' }),
  'preview.proxies': pv.bool('Use proxies in a project opened for the first time', true),
  'preview.patience': pv.num('Wait for slow footage', 4, { min: 0.2, max: 60, step: 0.2, unit: 's', help: 'Before a frame is drawn without the pieces still loading (footage on a network drive).' }),

  'play.mode': play.select('When playback can’t keep up', 'drop', [{ value: 'drop', label: 'Drop frames' }, { value: 'buffer', label: 'Pause and buffer' }]),
  'play.bufferSecs': play.num('Buffer ahead', 3, { min: 0.5, max: 60, step: 0.5, unit: 's' }),

  'cache.memGB': cache.num('Memory', 2, { min: 0.25, max: 128, step: 0.25, unit: 'GB' }),
  'cache.diskGB': cache.num('Disk', 4, { min: 0.5, max: 2000, step: 0.5, unit: 'GB', help: 'In the project’s _phantasma/fcache.' }),
  'cache.fill': cache.bool('Render ahead in the background', false),
  'cache.fillSecs': cache.num('Render ahead by', 10, { min: 0, max: 600, step: 1, unit: 's', help: '0: the whole A/B range (where one is set).' }),
  'cache.jpegQuality': cache.num('Disk frame quality', 95, { min: 50, max: 100, step: 1, unit: '%' }),

  'proxy.size': prox.num('Long side', 960, { min: 240, max: 3840, step: 16, unit: 'px' }),
  'proxy.crf': prox.num('Quality (CRF)', 26, { min: 0, max: 51, step: 1, help: 'Lower is sharper and bigger.' }),
  'proxy.preset': prox.select('Encoder speed', 'veryfast', ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow'] as const),
  'proxy.jobs': prox.num('Made at once', 3, { min: 1, max: 32, step: 1 }),
};

const rn = page('playback-render', 'app', 'Defaults');
const enc = rn.in('Encoder');
const pre = rn.in('Quality presets');
const out = rn.in('Files');

export const playbackRender = {
  'render.preset': rn.select('Preset', 'draft', [{ value: 'preview', label: 'Preview' }, { value: 'draft', label: 'Draft' }, { value: 'final', label: 'Final' }]),
  'render.codec': rn.select('Codec', 'avc', [{ value: 'avc', label: 'H.264' }, { value: 'hevc', label: 'H.265' }]),
  'render.mbps': rn.num('Bitrate', 0, { min: 0, max: 500, step: 1, unit: 'Mbit/s', help: '0: chosen from the size, frame rate and preset.' }),

  'render.keyframeSecs': enc.num('Keyframe every', 2, { min: 0.1, max: 30, step: 0.1, unit: 's' }),
  'render.bitrateMode': enc.select('Bitrate', 'variable', [{ value: 'variable', label: 'Variable' }, { value: 'constant', label: 'Constant' }]),
  'render.hardware': enc.select('Encoder', 'no-preference', [{ value: 'no-preference', label: 'Automatic' }, { value: 'prefer-hardware', label: 'Hardware' }, { value: 'prefer-software', label: 'Software' }]),
  'render.fastStart': enc.bool('Web-ready file (fast start)', false, { help: 'Puts the index at the front so a browser can play while downloading. Needs the whole video in memory while writing.' }),
  'render.aacKbps': enc.select('Sound bitrate (AAC)', 320, [128, 192, 256, 320] as const, { unit: 'kbit/s' }),

  'render.presetTable': pre.json('Presets', {
    preview: { scale: 0.5, gen: 0.25, mask: 0.25, proxies: true, bpp: 0.12 },
    draft: { scale: 1, gen: 0.5, mask: 0.35, proxies: true, bpp: 0.2 },
    final: { scale: 1, gen: 1, mask: 0.5, proxies: false, bpp: 0.35 },
  } as Record<'preview' | 'draft' | 'final', { scale: number; gen: number; mask: number; proxies: boolean; bpp: number }>),

  'render.fileName': out.text('File name', '{project}{-comp}{-preset}-{date}', { help: '{project} {comp} {preset} {date} {time}: a part in braces with a dash keeps the dash only when it has a value.' }),
  'render.stillFormat': out.select('Stills', 'png', [{ value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPEG' }]),
  'render.fcpxmlVersion': out.select('FCPXML version', '1.10', ['1.10', '1.9', '1.8'] as const, { help: 'Older DaVinci Resolve and Final Cut versions read 1.8 / 1.9.' }),
};

const au = page('playback-audio', 'app', 'Output');
const bake = au.in('Baking');
const meter = au.in('Meters');

export const playbackAudio = {
  'audio.latency': au.select('Latency', 'interactive', [{ value: 'interactive', label: 'Low (interactive)' }, { value: 'balanced', label: 'Balanced' }, { value: 'playback', label: 'Safe (Bluetooth, USB)' }], { help: 'The preview takes a change at its next play; the DAW and Wave stages when the editor is reloaded.' }),
  'audio.avOffsetMs': au.num('Sound offset', 0, { min: -1000, max: 1000, step: 5, unit: 'ms', help: 'Positive: the sound plays later. For speakers that lag (Bluetooth).' }),
  'audio.device': au.text('Output device', '', { hidden: true }),

  'audio.bakeBits': bake.select('DAW mixes, block and Wave bakes', 16, [{ value: 16, label: '16-bit' }, { value: 24, label: '24-bit' }, { value: 32, label: '32-bit float' }], { help: '16-bit loses headroom with every bake.' }),

  'meter.floorDb': meter.num('Meter floor', -48, { min: -120, max: -12, step: 6, unit: 'dB' }),
  'meter.clipDb': meter.num('Clip light at', -0.3, { min: -12, max: 0, step: 0.1, unit: 'dBFS' }),
};
