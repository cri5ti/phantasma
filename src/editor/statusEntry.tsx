// The project manager's Status tab (server/manager.html): the same status page as Settings → Status, mounted into the
// manager page the first time its tab opens. The manager is plain HTML; server/app.ts passes it through vite so this
// module (React, with hot reload) loads.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { StatusPage } from './StatusPage';

export function mountStatus(el: HTMLElement) {
  createRoot(el).render(<StatusPage api="/api/status" />);
}
