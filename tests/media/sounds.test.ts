// Sounds are media: a project that keeps them in audio/ is brought to media/audio/ when it is opened (scripts/migrate-layout.mjs), and
// what lists them or takes them in (server/mediaFolders.ts, server/importApi.ts) works in any folder of the media.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { importApi } from '../../server/importApi';
import { insideMedia, soundsDir, soundsOnDisk } from '../../server/mediaFolders';
import { stemFiles } from '../../server/stemFiles';
import { PROJECT_VERSION } from '../../src/core/types';
import { it } from '../each';

type Files = Record<string, unknown>;
/** a project folder of these files (text as it is, anything else as JSON), gone after the test */
async function folder(files: Files, fn: (dir: string, read: (rel: string) => any, has: (rel: string) => boolean) => unknown) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phantasma-sounds-')));
  try {
    for (const [rel, v] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), typeof v === 'string' ? v : JSON.stringify(v));
    }
    await fn(dir, (rel) => { const s = fs.readFileSync(path.join(dir, rel), 'utf8'); return rel.endsWith('.json') ? JSON.parse(s) : s; }, (rel) => fs.existsSync(path.join(dir, rel)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const migrate = (dir: string, ...args: string[]) => execFileSync(process.execPath, [path.resolve('scripts/migrate-layout.mjs'), dir, ...args], { encoding: 'utf8' });
const clip = (src: string) => ({ id: src, kind: 'audio', sound: { on: true, src } });
const srcs = (p: any): string[] => p.layers.map((l: any) => l.sound.src);

it('sounds: audio/ becomes media/audio/, and everything that names a sound follows', () => folder({
  'phantasma.json': { version: 2, name: 't', layers: [clip('audio/a (1).mp3'), clip('audio/fx/b.WAV'), clip('audio/gone.wav'), clip('media/audio/c.wav')], waves: { w: { src: 'audio/fx/b.WAV' } }, note: 'audio/mpeg', mime: ['audio/wav', 'audio/ogg'] },
  'media.json': { media: [] }, 'audio/a (1).mp3': 'a', 'audio/fx/b.WAV': 'b', 'audio/readme.txt': 'r', 'media/audio/c.wav': 'c',
  '_backup/project/project-1.json': { version: 2, layers: [clip('audio/a (1).mp3')] },
}, (dir, read, has) => {
  const was = fs.readFileSync(path.join(dir, 'phantasma.json'), 'utf8');
  migrate(dir, '--dry-run');
  assert.ok(has('audio/a (1).mp3') && fs.readFileSync(path.join(dir, 'phantasma.json'), 'utf8') === was, 'a dry run changes nothing');
  migrate(dir);
  const p = read('phantasma.json');
  assert.equal(p.version, PROJECT_VERSION);
  assert.deepEqual(srcs(p), ['media/audio/a (1).mp3', 'media/audio/fx/b.WAV', 'media/audio/gone.wav', 'media/audio/c.wav']);
  assert.equal(p.waves.w.src, 'media/audio/fx/b.WAV');
  assert.deepEqual([p.note, ...p.mime], ['audio/mpeg', 'audio/wav', 'audio/ogg'], 'a type of file is no path');
  assert.deepEqual(srcs(read('_backup/project/project-1.json')), ['media/audio/a (1).mp3']);
  assert.ok(!has('audio') && has('media/audio/readme.txt') && read('media/audio/fx/b.WAV') === 'b');
  const after = fs.readFileSync(path.join(dir, 'phantasma.json'), 'utf8');
  migrate(dir);
  assert.equal(fs.readFileSync(path.join(dir, 'phantasma.json'), 'utf8'), after, 'again: nothing more to do');
}));

it('sounds: a name that is taken in media/audio/ keeps both files', () => folder({
  'phantasma.json': { version: 2, layers: [clip('audio/a.wav'), clip('media/audio/a.wav'), clip('audio/fx/b.wav'), clip('audio/set/mix.wav'), clip('media/audio/set/mix.wav')] },
  'audio/a.wav': 'old', 'media/audio/a.wav': 'new', 'audio/fx/b.wav': 'old b', 'media/audio/fx/b.wav': 'new b',
  'audio/set/stems.json': { v: 1, id: 's1', session: { tracks: [{ id: 't', src: './x.wav', blocks: [{ src: 'audio/a.wav' }] }] } }, 'audio/set/x.wav': 'x1', 'audio/set/mix.wav': 'm1',
  'media/audio/set/stems.json': { v: 1, id: 's2', session: { tracks: [{ id: 't', src: './x.wav', blocks: [] }] } }, 'media/audio/set/x.wav': 'x2', 'media/audio/set/mix.wav': 'm2',
}, (dir, read) => {
  migrate(dir);
  const at = srcs(read('phantasma.json'));
  assert.deepEqual(at, ['media/audio/a-2.wav', 'media/audio/a.wav', 'media/audio/fx/b-2.wav', 'media/audio/set-2/mix.wav', 'media/audio/set/mix.wav']);
  assert.deepEqual(at.map(read), ['old', 'new', 'old b', 'm1', 'm2']);
  assert.equal(read('media/audio/set-2/x.wav'), 'x1');
  const [t] = read('media/audio/set-2/stems.json').session.tracks;
  assert.deepEqual([t.src, t.blocks[0].src], ['./x.wav', 'media/audio/a-2.wav']);
}));

it('sounds: the media folders after the move', async () => {
  const after = async (mediaFolders: string[] | undefined, more: Files = {}) => {
    let out: unknown;
    await folder({ 'phantasma.json': { version: 2, ...(mediaFolders ? { mediaFolders } : {}), layers: [clip('audio/a.wav')] }, 'audio/a.wav': 'a', ...more }, (dir, read) => {
      migrate(dir);
      const p = read('phantasma.json'), src = srcs(p)[0];
      assert.equal(read(src), 'a');
      assert.deepEqual(soundsOnDisk(dir), [src], 'it is listed');
      out = [p.mediaFolders, src];
    });
    return out;
  };
  assert.deepEqual(await after(undefined), [undefined, 'media/audio/a.wav']);
  assert.deepEqual(await after(['audio']), [['media'], 'media/audio/a.wav']);
  assert.deepEqual(await after(['audio', 'video']), [['video'], 'video/audio/a.wav']);
  assert.deepEqual(await after([]), [['media'], 'media/audio/a.wav']);
  assert.deepEqual(await after(['footage'], { 'footage/p.png': 'p' }), [['media'], 'media/audio/a.wav'], 'both changes of layout at once');
});

it('sounds: links of a locked git-annex file still point to it', () => folder({
  'phantasma.json': { version: 2, layers: [] }, '.git/annex/objects/k1': 'content', 'audio/z.wav': 'z',
}, (dir, read) => {
  if (process.platform === 'win32') return; // (links need rights there)
  fs.symlinkSync('../.git/annex/objects/k1', path.join(dir, 'audio/a.wav'));
  fs.symlinkSync('../.git/annex/objects/elsewhere', path.join(dir, 'audio/not-here.wav')); // (its content is on another computer)
  fs.symlinkSync('z.wav', path.join(dir, 'audio/b.wav'));
  migrate(dir);
  assert.deepEqual([read('media/audio/a.wav'), read('media/audio/b.wav')], ['content', 'z']);
  assert.equal(fs.readlinkSync(path.join(dir, 'media/audio/not-here.wav')), '../../.git/annex/objects/elsewhere');
}));

it('sounds: listed from any sub-folder, imported into the open one', () => folder({
  'phantasma.json': { version: PROJECT_VERSION, mediaFolders: ['media'] }, 'media/a.wav': 'a', 'media/scene 2/deep/er/still/b.mp3': 'b', 'media/audio/baked/c.wav': 'c',
  'media/clips/video-1.wav': 'v', 'media/p.png': 'p', 'media/set/stems.json': {}, 'media/set/x.wav': 'x', 'media/set/mix.wav': 'm', 'stems/drums.wav': 'd',
}, async (dir, _, has) => {
  assert.deepEqual(soundsOnDisk(dir).sort(), ['media/a.wav', 'media/audio/baked/c.wav', 'media/scene 2/deep/er/still/b.mp3']);
  assert.equal(soundsDir(dir), 'media/audio');
  assert.deepEqual(['media/scene 2/', 'media', '../x', 'media/../..', 'stems', '', null].map((d) => insideMedia(dir, d)), ['media/scene 2', 'media', null, null, null, null, null]);
  const handle = importApi('.', dir, stemFiles(dir));
  const put = async (q: Record<string, string>) => {
    let got: any;
    const req = Object.assign(Readable.from([Buffer.from('new')]), { method: 'PUT' });
    await handle(req, null, new URL(`http://x/api/import/audio?${new URLSearchParams(q)}`), async () => ({}), (_r, code, body) => { got = { code, ...(body as object) }; });
    return got.path;
  };
  assert.equal(await put({ name: 'n.wav', as: 'sound' }), 'media/audio/n.wav');
  assert.equal(await put({ name: 'n.wav', as: 'sound' }), 'media/audio/n-2.wav');
  assert.equal(await put({ name: 'n.wav', as: 'sound', dir: 'media/scene 2' }), 'media/scene 2/n.wav');
  assert.equal(await put({ name: 'n.wav', as: 'sound', dir: '../../out' }), 'media/audio/n-3.wav', 'never outside the media');
  assert.equal(await put({ name: 'n.wav', as: 'stem' }), 'stems/n.wav');
  assert.ok(!has('audio'));
}));
