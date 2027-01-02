// "Generate a picture here" on the Edit timeline: the Generate popup (plan/gen/popup.tsx), and the picture that comes out
// becomes footage and a clip on the track, at the time that was clicked.
import { boardExists, cardImages } from '../core/plan';
import { openGenerate } from './plan/gen/popup';
import { addToFootage } from './plan/gen/verdict';
import { cardById } from './plan/gen/watch';
import { pl } from './plan/state';
import * as doc from './script/doc';
import { store } from './store';
import { getSetting } from './settingsStore';
import { clipFromSrc, mediaById, placeClips } from './tracks';

/** the board the waiting cards go on (Settings → Project → Pictures and videos): the script's notes when there is a script,
 *  else the Plan stage's main board; or always the main board */
const boardForCards = () => {
  if (getSetting('gen.hereBoard') === 'main') return 'main';
  const notes = doc.docUI().index.notes;
  return notes && boardExists(store.state.project, notes) ? notes : 'main';
};

export function generateOnTrack(track: string, t: number) {
  const comp = store.state.comp;
  openGenerate({
    board: boardForCards(),
    title: `Generate a picture · track at ${t.toFixed(1)} s`,
    land: async (board, id) => {
      const card = cardById(id);
      const src = card ? cardImages(card)[0] : undefined;
      if (!src) return;
      const media = mediaById((await addToFootage({ board, id }, [src])).get(src));
      const clip = media ? clipFromSrc({ kind: 'media', id: media.id }, t) : null;
      if (!clip) { pl.toast('The picture is ready, on its card (it could not be made footage)'); return; }
      placeClips([clip], { track }, comp);
      pl.toast(`Picture placed on the timeline at ${t.toFixed(1)} s`);
    },
  });
}
