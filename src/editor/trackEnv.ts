// What a clip's Track effects need to know about the open composition, for the editor's overlays (the render passes its Env).
import { containerOf } from '../core/timeline';
import { store } from './store';

export function trackEnv() {
  const { project, comp, media } = store.state;
  return { layers: containerOf(project, comp).layers, media: new Map(media.map((m) => [m.id, m])), W: project.width, H: project.height };
}
