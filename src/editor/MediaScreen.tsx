// The Media stage: the project's media library, and the stock browser.
import * as L from 'lucide-react';
import React from 'react';
import { MediaPanel, type MediaMode } from './MediaPanel';
import { StockBrowser } from './StockBrowser';
import { store, useStore } from './store';

export function openStock() { store.set({ mode: 'media', mediaTab: 'stock' }); }

export const MediaScreen: React.FC<{ setMediaMode: (m: MediaMode) => void }> = ({ setMediaMode }) => {
  const tab = useStore((s) => s.mediaTab);
  return (
    <div className="media-pane media-screen">
      <div className="media-tabs">
        <button className={tab === 'library' ? 'on' : ''} onClick={() => store.set({ mediaTab: 'library' })} title="the project's compositions and footage"><L.FolderOpen /> Library</button>
        <button className={tab === 'stock' ? 'on' : ''} onClick={() => store.set({ mediaTab: 'stock' })} title="find stock footage (Shift+F from Edit)"><L.Search /> Stock</button>
      </div>
      {tab === 'stock'
        ? <StockBrowser />
        : <MediaPanel mode="full" setMode={(m) => { setMediaMode(m); store.set({ mode: 'edit' }); }} overlay />}
    </div>
  );
};
