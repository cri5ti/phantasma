// Project: settings of this project only, saved in its phantasma.json (→ settings). Each project starts from the
// defaults; nothing here leaks into another project.
import { page } from './types';

const an = page('project-audio', 'project', 'Analysis');
const snd = an.in('Sound');

export const projectAudio = {
  // (drawn by Settings → Project → Main audio, which also clears the song when it goes off)
  'audio.mainSong': an.bool('This video has a main song', true, { hidden: true }),
  'audio.bpmMin': an.num('Tempo at least', 100, { min: 30, max: 300, step: 1, unit: 'bpm', help: 'Tempos are doubled or halved into this range. Lower it for slow songs (an 85 bpm song otherwise reads as 170). Once set, the DAW’s tempo detection keeps to it too. The analysis settings apply when the song is analysed again.' }),
  'audio.bpmMax': an.num('Tempo at most', 190, { min: 30, max: 400, step: 1, unit: 'bpm' }),
  'audio.beatsPerBar': an.select('Beats per bar', 4, [2, 3, 4, 5, 6, 7, 8] as const, { help: 'Where the bars start: 3 for a waltz, 6 for 6/8.' }),
  'audio.sectionSensitivity': an.select('Section changes', 'normal', [
    { value: 'low', label: 'Fewer, longer sections' },
    { value: 'normal', label: 'Normal' },
    { value: 'high', label: 'More, shorter sections' },
  ]),
  'audio.maxSections': an.num('At most', 15, { min: 2, max: 60, step: 1, unit: 'sections', help: 'Sections never start within 4 s of the song’s ends.' }),

  'audio.sampleRate': snd.select('Sample rate', 48000, [{ value: 44100, label: '44.1 kHz' }, { value: 48000, label: '48 kHz' }], { help: 'Clip sound, exports, DAW bounces and Wave bakes all use it (before, bakes followed the sound card). The DAW and Wave stages take a change when the editor is reloaded.' }),
};

const ly = page('project-lyrics', 'project', 'Lyrics');
const sc = ly.in('Script pace');
const gaps = ly.in('Script timing');
const sheet = ly.in('Lyric sheet');

export const projectLyrics = {
  'lyrics.language': ly.text('Language of the lyrics', '', { placeholder: 'detect', help: 'A language code (en, ro, fr…) for transcription. Empty: detected.' }),

  'script.paceSpeech': sc.num('Dialogue', 2.6, { min: 1, max: 6, step: 0.1, unit: 'words/s', help: 'The estimate the script’s time column and a new storyboard start from (also in the Script’s pace button).' }),
  'script.paceReading': sc.num('Action and description', 4, { min: 1.5, max: 10, step: 0.1, unit: 'words/s' }),

  'script.gapSame': gaps.num('Pause, same speaker', 0.4, { min: 0, max: 5, step: 0.05, unit: 's' }),
  'script.gapOther': gaps.num('Pause, another speaker', 0.6, { min: 0, max: 5, step: 0.05, unit: 's' }),
  'script.gapLine': gaps.num('Pause between lines', 0.2, { min: 0, max: 5, step: 0.05, unit: 's' }),
  'script.minLine': gaps.num('Shortest line', 1, { min: 0.1, max: 10, step: 0.1, unit: 's' }),
  'script.minAction': gaps.num('Shortest action', 2, { min: 0.1, max: 20, step: 0.1, unit: 's' }),
  'script.emptyScene': gaps.num('An empty scene lasts', 3, { min: 0.1, max: 60, step: 0.5, unit: 's' }),

  'sheet.styleLimit': sheet.num('Style text limit', 1000, { min: 50, max: 20000, step: 50, unit: 'characters', help: 'For the export to a music model.' }),
  'sheet.lyricsLimit': sheet.num('Lyrics text limit', 5000, { min: 100, max: 50000, step: 100, unit: 'characters' }),
};

const gen = page('project-generation', 'project', 'Pictures and videos');
const style = gen.in('House style');
const made = gen.in('Generated media');

export const projectGeneration = {
  'gen.aspect': gen.select('Default shape', 'project', [
    { value: 'project', label: 'Same as the project' },
    { value: '16:9', label: '16:9' },
    { value: '9:16', label: '9:16' },
    { value: '1:1', label: '1:1' },
    { value: '4:5', label: '4:5' },
    { value: '21:9', label: '21:9' },
  ], { help: 'For a model whose size or aspect you never picked: the nearest it offers. In a 16:9 project, “Same as the project” keeps each model’s own start.' }),

  'gen.houseStyle': style.long('Extra instructions for every AI', '', { placeholder: 'e.g. Everything is shot on 16 mm film, cold colours, no text in pictures.', help: 'Added to what the chats, the Plan agent and the card tools are told. Skills keep their own instructions.' }),

  'gen.hereBoard': made.select('“Generate a picture here” goes to', 'notes', [
    { value: 'notes', label: 'The script’s notes board (else the main board)' },
    { value: 'main', label: 'The main board' },
  ]),
  'gen.htmlFromProject': made.bool('New HTML animations take the project’s size and frame rate', false, { help: 'Off: they start at 1920×1080, 30 fps (the template’s), whatever the project is.' }),
};

const keep = page('project-storage', 'project', 'Keep');

export const projectStorage = {
  'keep.projectBackups': keep.num('Project backups', 40, { min: 1, max: 10000, step: 1, help: 'In _backup/project/: one a minute at most, while you edit.' }),
  'keep.boardBackups': keep.num('Board backups', 300, { min: 1, max: 10000, step: 10, help: 'In _backup/boards/, all boards together: one a minute at most for each board.' }),
  'keep.scriptBackups': keep.num('Script backups', 300, { min: 1, max: 10000, step: 10, help: 'In _backup/scripts/, all script files together.' }),
  'keep.autosaves': keep.num('Automatic snapshots', 0, { min: 0, max: 10000, step: 10, help: 'Of each history (lyric sheet, …), the newest. Named and starred snapshots, and those another was made from, always stay. 0: all.' }),
  'keep.deletedDays': keep.num('Deleted boards and scripts', 0, { min: 0, max: 3650, step: 1, unit: 'days', help: 'In _backup/*/deleted/. 0: forever.' }),
  'keep.aiLogDays': keep.num('AI log', 0, { min: 0, max: 3650, step: 1, unit: 'days', help: 'The prompts and answers of every AI run (_phantasma/ai-log/). 0: forever.' }),
  'keep.historyDays': keep.num('Job and generation history', 0, { min: 0, max: 3650, step: 1, unit: 'days', help: 'The lists of jobs and generations that ended. 0: forever.' }),
};

const vc = page('project-vc', 'project', 'Commits');
const files = vc.in('Files');

export const projectVc = {
  'vc.authorName': vc.text('Author name', '', { placeholder: 'your git name', help: 'Empty: your global git identity.' }),
  'vc.authorEmail': vc.text('Author email', '', { placeholder: 'your git email' }),
  'vc.message': vc.text('Checkpoint message', 'Checkpoint {date}', { help: '{date} and {time} are filled in.' }),
  'vc.autoMinutes': vc.num('Checkpoint by itself every', 0, { min: 0, max: 1440, step: 5, unit: 'min', help: 'While the editor is open and something changed. 0: off.' }),

  'vc.largerThan': files.text('Files bigger than this go to the annex', '5mb', { help: 'git-annex size, e.g. 5mb, 500kb. Written to .gitattributes when version control is set up.' }),
  'vc.annexTypes': files.list('Always in the annex', ['mp4', 'mov', 'mkv', 'webm', 'm4v', 'wav', 'mp3', 'flac', 'aif', 'aiff', 'm4a', 'blend', 'exr'], { help: 'File extensions, one per line.' }),
  'vc.gitTypes': files.list('Always in plain git', ['json', 'md', 'fountain', 'txt', 'glsl', 'frag', 'js', 'html', 'css'], { help: 'File extensions, one per line.' }),
  'vc.ignore': files.list('Never versioned', ['_backup/', '.env', '.env.*', '.DS_Store', '*.blend1', '*.blend@'], { help: '.gitignore lines, one per line. _phantasma/ (the caches) is always left out.' }),
};
