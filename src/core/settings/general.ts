// General: how the editor behaves for you (this computer, every project), and what a new project starts with.
import { page } from './types';

const ui = page('general-interface', 'app', 'Sounds and messages');
const time = ui.in('Time');
const wheel = ui.in('Mouse and trackpad');
const media = ui.in('Media panel');
const session = ui.in('Between sessions');

export const general = {
  'ui.chime': ui.bool('Chime when a long task finishes', true, { help: 'An export, analysis or generation that took a while.' }),
  'ui.chimeVolume': ui.num('Chime volume', 100, { min: 0, max: 200, step: 10, unit: '%' }),
  'ui.chimeAfter': ui.num('Only for tasks longer than', 5, { min: 0, max: 600, step: 1, unit: 's' }),
  'ui.chimeRequest': ui.bool('Chime when an agent requests a generation', true, { help: 'It waits for you to send or discard it. A different sound, at the same volume.' }),
  'ui.toastSecs': ui.num('Messages stay for', 3.5, { min: 1, max: 30, step: 0.5, unit: 's' }),
  'ui.toastErrorSecs': ui.num('Error messages stay for', 6, { min: 1, max: 60, step: 0.5, unit: 's' }),

  'ui.timeFormat': time.select('Show times as', 'seconds', [
    { value: 'seconds', label: 'm:ss.ss' },
    { value: 'timecode', label: 'Timecode HH:MM:SS:FF' },
    { value: 'frames', label: 'Frames' },
    { value: 'bars', label: 'Bars and beats' },
  ], { help: 'The transport, the timeline ruler and the inspectors. Bars count from each tempo section’s downbeat, as in the DAW.' }),

  'ui.wheelZoomSpeed': wheel.num('Zoom speed', 1, { min: 0.2, max: 5, step: 0.1, unit: '×', help: 'Ctrl / pinch zoom on the timelines, the boards and the player.' }),
  'ui.wheelZoomInvert': wheel.bool('Invert zoom direction', false),

  'ui.mediaHover': media.bool('Preview a clip when hovering it', true),
  'ui.mediaHoverDelay': media.num('Hover preview after', 280, { min: 0, max: 3000, step: 20, unit: 'ms' }),

  'ui.rememberToggles': session.bool('Remember snap, auto-key and loop', false, { help: 'Otherwise they start on, off and off in every session. Kept in this browser.' }),
};

const np = page('general-new', 'app', 'Picture');
const start = np.in('Starting content');
const presets = np.in('Choices in the project inspector');

export const newProject = {
  'new.width': np.num('Width', 1920, { min: 16, max: 16384, step: 2, unit: 'px' }),
  'new.height': np.num('Height', 1080, { min: 16, max: 16384, step: 2, unit: 'px' }),
  'new.fps': np.num('Frame rate', 30, { min: 1, max: 240, step: 1, unit: 'fps' }),
  'new.background': np.color('Background', '#000000'),

  'new.duration': start.num('Length without a song', 60, { min: 1, max: 36000, step: 1, unit: 's' }),
  'new.tracks': start.num('Video tracks', 2, { min: 1, max: 32, step: 1 }),
  'new.starter': start.bool('Add a background shader and a spectrum', true, { help: 'The Nebula “Background” and the “Spectrum” generator, over the whole song (the spectrum needs a second track).' }),

  'new.sizePresets': presets.list('Sizes', ['1920x1080', '3840x2160', '1080x1920', '2160x3840', '1080x1080', '1280x720'], { help: 'width x height, one per line. Add 1080x1350 for 4:5…' }),
  'new.fpsPresets': presets.list('Frame rates', ['24', '25', '30', '50', '60'], { help: 'One per line.' }),
};
