// The phantasma server (started by `npm start`, scripts/start.mjs): vite serves the editor app, and the phantasma
// middleware (server/app.ts) serves the project manager, every project's editor page, API and files — one process for
// every project under the projects root ($MV_ROOT, default: the folder that contains this repo).
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { loadEnv } from './server/env';
import { projectsRoot } from './server/projects';
import { phantasmaApp } from './server/app';
import { jobs } from './server/jobs';

const ROOT = __dirname;
const BASE = path.resolve(process.env.MV_ROOT ?? path.dirname(ROOT));
loadEnv(ROOT);

function phantasma(): Plugin {
  return {
    name: 'phantasma',
    configureServer(server) {
      const projects = projectsRoot(ROOT, BASE);
      server.middlewares.use(phantasmaApp({ root: ROOT, projects, vite: server }));
      // on exit (scripts/start.mjs): stop the renders and the jobs the projects started. Not on a config reload —
      // the jobs registry outlives that.
      (globalThis as { __mvShutdown?: () => void }).__mvShutdown = () => {
        projects.disposeAll();
        for (const j of jobs.all()) if (j.state === 'running' || j.state === 'queued') jobs.cancel(j.id);
      };
    },
  };
}

export default defineConfig({
  root: path.join(ROOT, 'src', 'editor'),
  base: '/',
  // project files come from server/app.ts (/p/<name>/…), never from vite
  publicDir: false,
  // no html fallback: the pages (manager, project editors) are served by server/app.ts
  appType: 'custom',
  plugins: [react(), phantasma()],
  // every network adapter (LAN, Tailscale…) unless Settings → Server says this computer only (scripts/start.mjs sets
  // MV_LAN): there is no login, so only on networks you trust
  server: { host: process.env.MV_LAN === '0' ? 'localhost' : true, port: Number(process.env.MV_PORT ?? 5170), strictPort: false },
  // the Script stage's editor is loaded when the stage opens: pre-bundled here so that first open does not reload the page
  optimizeDeps: { include: ['react', 'react-dom', 'immer', 'mediabunny', '@codemirror/state', '@codemirror/view', '@codemirror/commands', '@codemirror/language', '@codemirror/autocomplete', '@codemirror/search'] },
});
