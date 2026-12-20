// The picture each processed clip last went through its effects with (the editor's colour picker reads it: in pick
// view, the key's input).
const frames = new Map<string, { source: CanvasImageSource; w: number; h: number }>();
export const sourceFrame = (layerId: string) => frames.get(layerId);
export const setSourceFrame = (layerId: string, source: CanvasImageSource, w: number, h: number) => frames.set(layerId, { source, w, h });
export const isRemote = (src: string) => /^https?:\/\//.test(src);
