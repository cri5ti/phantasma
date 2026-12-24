// The Media stage: the project's media library, full screen.
import React from 'react';
import { MediaPanel, type MediaMode } from './MediaPanel';
import { store } from './store';

export const MediaScreen: React.FC<{ setMediaMode: (m: MediaMode) => void }> = ({ setMediaMode }) => (
  <div className="media-pane media-screen">
    <MediaPanel mode="full" setMode={(m) => { setMediaMode(m); store.set({ mode: 'edit' }); }} overlay />
  </div>
);
