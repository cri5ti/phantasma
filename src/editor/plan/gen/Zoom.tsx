// The viewer over a dialog: drawn on the page itself, above it.
import React from 'react';
import { createPortal } from 'react-dom';
import { Lightbox } from '../Lightbox';

export const Zoom: React.FC<{ src: string; onClose: () => void }> = (p) => createPortal(<Lightbox {...p} />, document.body);
