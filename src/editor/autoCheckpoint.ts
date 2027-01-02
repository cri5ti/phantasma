// An automatic checkpoint (a git commit) every few minutes while the editor is open and the project changed:
// Settings → Project → Version control → "Checkpoint by itself every" (0: off). The commit is the Version control page's
// (POST api/vc/commit with no message: the checkpoint message template). Only when the project is under version control,
// git sees changes and no commit of ours is running; any failure is logged and the next turn tries again.
import { getSetting } from './settingsStore';
import { store } from './store';

let started = false;

/** start the timer (once, after initStore: never at module top level) */
export function startAutoCheckpoint() {
  if (started) return;
  started = true;
  let changed = false;
  let last = Date.now();
  let running = false;
  let seen = store.state.project;
  store.subscribe(() => { if (store.state.project !== seen) { seen = store.state.project; changed = true; } });
  const turn = async () => {
    const every = getSetting('vc.autoMinutes');
    if (!(every > 0) || running || !changed || Date.now() - last < every * 60_000) return;
    running = true;
    last = Date.now();
    try {
      await store.save(); // the latest edits in the file before they are committed
      const st = await fetch('api/vc/status').then((r) => (r.ok ? r.json() : null));
      if (!st?.repo || !((st.changes?.length ?? 0) + (st.more ?? 0))) { changed = false; return; }
      const r = await fetch('api/vc/commit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: '' }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? r.statusText);
      changed = false;
      console.info(`auto checkpoint ${j.hash}: ${j.message}`);
    } catch (e) {
      console.warn('auto checkpoint failed (tried again next time)', e);
    } finally { running = false; }
  };
  setInterval(() => void turn(), 30_000);
}
