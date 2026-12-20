// Which project a piece of server work belongs to. The server is one process for every project: each request under
// /p/<name>/ runs inside `projectScope.run({ name, dir }, …)` (server/app.ts), and everything it starts (child
// processes, timers, promises) inherits that scope — so the shared registries (jobs.ts) can tell projects apart
// without every caller passing the project along.
import { AsyncLocalStorage } from 'node:async_hooks';

export interface ProjectRef {
  /** the folder name under the projects root (what the URL carries) */
  name: string;
  /** absolute path of the project folder */
  dir: string;
}

// one instance for the process, also when vite re-reads its config (the modules are loaded again)
const G = globalThis as { __mvScope?: AsyncLocalStorage<ProjectRef> };
export const projectScope: AsyncLocalStorage<ProjectRef> = (G.__mvScope ??= new AsyncLocalStorage<ProjectRef>());

/** the project the current request / job belongs to (undefined outside a project's scope) */
export const currentProject = (): ProjectRef | undefined => projectScope.getStore();
