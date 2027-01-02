// Where a project folder keeps what phantasma writes besides the user's own files (design/architecture.md §3).
// Node built-ins only: any server file can import it. scripts/lib.mjs and analyze/flow.py repeat these names — keep them in sync.
import fs from 'node:fs';
import path from 'node:path';

/** the project file. Its `version` is the folder's format (src/core/types.ts PROJECT_VERSION): opening a folder with an
 *  older one runs scripts/migrate-layout.mjs first */
export const PROJECT_FILE = 'phantasma.json';
/** the project file's name before version 2: read when there is no phantasma.json (the next open renames it) */
export const LEGACY_PROJECT_FILE = 'mv.project.json';
/** the project file to read in a folder: phantasma.json, else mv.project.json; phantasma.json when neither is there */
export function projectFileIn(dir: string): string {
  const f = path.join(dir, PROJECT_FILE);
  if (fs.existsSync(f)) return f;
  const old = path.join(dir, LEGACY_PROJECT_FILE);
  return fs.existsSync(old) ? old : f;
}

/** caches: rebuilt when missing, safe to delete, never versioned */
export const WORK_DIR = '_phantasma';
/** automatic backups and deleted files (project/, boards/, scripts/, …/deleted/): not needed to open the project */
export const BACKUP_DIR = '_backup';
/** results that are slow to make again (optical flow), kept apart from the caches */
export const DERIVED_DIR = 'derived';
export const FLOW_DIR = `${DERIVED_DIR}/optical-flow`;
/** the media list (scripts/media.mjs): every media file with the id the clips name it by */
export const MEDIA_FILE = 'media.json';
/** inside the first media folder: a video's own sound as a WAV (made once per file version) */
export const CLIP_AUDIO_SUBDIR = 'clips';
/** inside the first media folder: sounds imported while no folder is open in the Media, and stem audios */
export const AUDIO_SUBDIR = 'audio';
/** inside the first media folder: baked DAW blocks and Wave edits */
export const BAKED_AUDIO_SUBDIR = 'audio/baked';
