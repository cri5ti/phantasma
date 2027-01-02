import React from 'react';
import { createRoot } from 'react-dom/client';
import { loadAnalysis } from '../core/audio';
import { loadLibrary } from '../gen/userShaders';
import { loadScriptLibrary } from '../gen/scriptGen';
import { listHtmlFiles } from '../gen/htmlGen';
import { batchLoadNotices } from '../gen/assets';
import { emptyProject, newGenLayer, tempoFromAnalysis } from '../core/project';
import { newTrack, normalizeProject } from '../core/timeline';
import { migrateLegacy } from '../core/legacy';
import { verdictsFromTags } from '../core/gen';
import { blocksAsFrames, flowBoards } from '../core/plan';
import { sceneStoryboards } from '../core/storyboardScenes';
import type { MediaItem, Project } from '../core/types';
import { App } from './App';
import { initStore } from './store';
import { adoptLocalPrefs, getSetting, loadSettings } from './settingsStore';
import { startGenWatch } from './plan/gen/watch';
import { startMcpBridge } from './mcpBridge';
import { startChangeLog } from './plan/changeLog';
import { startAutoCheckpoint } from './autoCheckpoint';
import { applyView, loadView, startViewSync } from './viewState';
import { installNoSwipeNav } from './noSwipeNav';
import { installNumberCaret } from './numberCaret';
import { importDrop, setImportOver } from './importer';
import { guardFileDrops } from './pasteMedia';
import './styles.css';

installNumberCaret();
installNoSwipeNav(); // a sideways trackpad swipe must not take the browser back / forward
guardFileDrops(importDrop, setImportOver); // files dropped where nothing takes them → the Import panel
batchLoadNotices(60); // a project's pictures and meshes arrive in a burst: redraw for them together

/** what the boot screen (index.html) says */
const bootStep = (text: string) => { const el = document.getElementById('boot-step'); if (el) el.textContent = text; };

/** The boot overlay (index.html) stays until the editor is up AND its animation has run for 2s, unless it is clicked;
 *  then it fades out over 500ms. A click only skips the wait: it never hides the screen before the editor is ready. */
const BOOT_MIN_MS = 2000, BOOT_FADE_MS = 500;
let bootSkipped = false;
document.getElementById('boot')?.addEventListener('click', () => { bootSkipped = true; });
async function endBoot() {
  const el = document.getElementById('boot');
  if (!el) return;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // the editor's first frame is painted underneath
  while (!bootSkipped && performance.now() < BOOT_MIN_MS) await new Promise((r) => setTimeout(r, 50));
  el.classList.add('out');
  setTimeout(() => el.remove(), BOOT_FADE_MS + 50);
}

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/'); // relative: the page is the project's (/p/<name>/)

// ctrl/cmd+wheel (and trackpad pinch) belongs to the timeline/board zoom, never the browser's page zoom.
window.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) e.preventDefault(); }, { passive: false });

async function boot() {
  const root = createRoot(document.getElementById('root')!);
  bootStep('reading the project…');
  await loadSettings(); // app settings (~/.phantasma/settings.json) before anything reads one
  adoptLocalPrefs(); // preferences this browser kept before they were settings, taken over once
  const info = await (await fetch('api/info')).json();
  const media: MediaItem[] = (await (await fetch('api/media')).json()).media;
  const audio = await loadAnalysis((f) => enc(`_phantasma/${f}`)).catch((e) => {
    console.error(e);
    return null;
  });

  await loadLibrary().catch((e) => console.error(e)); // shader generators and transitions, ready for the first frame
  await loadScriptLibrary().catch((e) => console.error(e)); // script generators: their names and params for saved clips and agents
  await listHtmlFiles().catch(() => undefined); // HTML animations: which there are (a page is read when a clip uses it), for agents

  let project: Project;
  let fresh = false;
  const r = await fetch('api/project');
  if (r.ok) {
    project = await r.json();
    // the song arrived after a lyrics-first start: attach it (analysis ran on startup)
    if (!project.audio && info.audio[0] && audio) {
      project.audio = info.audio[0];
      project.duration = Math.floor(audio.duration * 100) / 100;
      project.tempo = tempoFromAnalysis(audio.meta);
      fresh = true;
    }
  } else {
    fresh = true;
    // what a new project starts with: Settings → General → New projects
    const dur = audio ? Math.floor(audio.duration * 100) / 100 : getSetting('new.duration');
    const pic = { width: getSetting('new.width'), height: getSetting('new.height'), fps: getSetting('new.fps'), background: getSetting('new.background') };
    project = emptyProject(info.name, info.audio[0] ?? '', dur, pic);
    if (audio) project.tempo = tempoFromAnalysis(audio.meta);
    for (let n = Math.max(1, Math.round(getSetting('new.tracks'))); project.tracks.length < n;) project.tracks.push(newTrack(project));
    if (getSetting('new.starter')) {
      // the background shader on the bottom track, the spectrum on the one above (when there is one)
      const bg = newGenLayer('shader:@/generators/nebula.frag', 0, dur, 'Background');
      bg.track = project.tracks[0].id;
      project.layers.push(bg);
      if (project.tracks[1]) {
        const sp = newGenLayer('spectrum', 0, dur, 'Spectrum');
        sp.track = project.tracks[1].id;
        project.layers.push(sp);
      }
    }
  }
  // clips onto tracks (older files: one row per layer) and onto whole frames; saved on the next edit
  project = migrateLegacy(project); // the old storyboard, stock picks and brief: their cards, lyrics and notes carried over (core/legacy.ts)
  project = normalizeProject(project);
  project = blocksAsFrames(project); // section references from before blocks were frames
  project = flowBoards(project); // boards from before auto layout: in the order they were seen, once
  project = verdictsFromTags(project); // #approved / #rejected tags from before a verdict was its own field, once
  project = sceneStoryboards(project); // a storyboard of one comp (before scenes had their own): a comp per scene (core/storyboardScenes.ts)
  const store = initStore(project);
  startGenWatch(); // cards waiting for a generation get their results, whatever stage is open
  startChangeLog(); // what changed on the Plan's cards, for agents that ask (plan_get_changes)
  startMcpBridge(); // outside agents (MCP) drive the Plan tools in this tab
  startAutoCheckpoint(); // a git commit every few minutes when Settings → Project → Version control asks for it
  store.set({ media, audio, zoom: Math.max(2, (window.innerWidth - 260) / project.duration) });
  if (fresh) store.save();
  document.title = `${project.name} — phantasma`;
  // last view of this project folder (URL fragment wins over localStorage)
  const view = loadView(info.dir, info.name);
  applyView(view);
  bootStep('opening the editor…');
  root.render(<App />);
  startViewSync();
  void endBoot();
}

boot().catch((e) => {
  document.getElementById('boot')?.remove(); // the overlay would hide the error
  document.getElementById('root')!.innerHTML = `<pre style="color:#f66;padding:20px">${String(e?.stack ?? e)}</pre>`;
});
