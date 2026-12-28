// Settings → Machine (src/editor/settings/MachinePages.tsx): the programs phantasma runs, its Python environments and
// the models they use, as this machine has them now.
//   GET …/api/settings/tools          each program: its setting, what phantasma would run, its version
//                                     (?tool=<id>: just that one, asked for its version again: the Test button)
//   GET …/api/settings/python         each Python environment (set up?, where, how to make it), the models (downloaded?,
//                                     their sizes; measuring: true while sizes are being measured, ask again) and the caches
// Mounted on the server (/api/settings/…) and on each project (/p/<name>/api/settings/…), beside /api/settings.
// The finding and the version asking are Settings → Status's (server/statusApi.ts).
import { TOOLS } from '../src/core/settings';
import { modelReport, toolReport, venvReport } from './statusApi';

type Send = (res: any, code: number, body: unknown) => void;

/** answers …/api/settings/tools and …/api/settings/python; false for any other path */
export async function toolsHttp(req: any, res: any, u: URL, root: string, send: Send): Promise<boolean> {
  const m = /\/api\/settings\/(tools|python)$/.exec(u.pathname);
  if (!m) return false;
  if (req.method !== 'GET') { send(res, 405, { error: 'GET only' }); return true; }
  if (m[1] === 'tools') {
    const only = u.searchParams.get('tool') || undefined;
    if (only && !(TOOLS as readonly string[]).includes(only)) { send(res, 400, { error: `no program ${only}` }); return true; }
    send(res, 200, { tools: await toolReport(only) });
  } else {
    send(res, 200, { venvs: venvReport(root), ...modelReport(root) });
  }
  return true;
}
