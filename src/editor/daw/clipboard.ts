import { uid } from '../../core/project';
import type { DawBlock } from '../../core/types';
import { uploadCardFile } from '../plan/actions';
import { renderBlock } from './mixdown';

const MIME = 'application/x-mv-daw-blocks';
let copied: { token: string; blocks: DawBlock[]; saved?: Promise<string> } | undefined;

export function writeDawBlocks(data: DataTransfer, blocks: DawBlock[]) {
  const token = uid('daw');
  const label = blocks.length === 1 ? 'DAW audio block' : `${blocks.length} DAW audio blocks`;
  copied = { token, blocks };
  data.setData(MIME, token);
  data.setData('text/html', `<span data-mv-daw-blocks="${token}">${label}</span>`);
  data.setData('text/plain', label);
}

/** Materialize a copy only when it is pasted into Plan. Repeated pastes share the saved files. */
export function pasteDawBlocks(data: DataTransfer): Promise<string> | undefined {
  const entry = copied;
  if (!entry) return;
  const token = data.getData(MIME) || /data-mv-daw-blocks="([^"]+)"/.exec(data.getData('text/html'))?.[1];
  if (entry.token !== token) return;
  return entry.saved ??= (async () => {
    const links: string[] = [];
    for (const block of entry.blocks) {
      const label = (block.src.split('/').pop() ?? 'Audio').replace(/\.[^.]+$/, '').replace(/[\[\]\r\n]/g, ' ').trim() || 'Audio';
      const src = await uploadCardFile(await renderBlock(block), label);
      links.push(`![${label}](${src})`);
    }
    return links.join('\n');
  })().catch((err) => { entry.saved = undefined; throw err; });
}
