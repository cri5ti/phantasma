# phantasma for ChatGPT

A Chrome extension that makes phantasma's pictures in your own ChatGPT tab. It is the other half of the
**ChatGPT (Extension)** gateway: see [docs/generate.md](../docs/generate.md#chatgpt-extension).

Install: `chrome://extensions` → **Developer mode** → **Load unpacked** → this folder. After an update of phantasma, press
the reload arrow on its tile there, then reload the ChatGPT tab.

- `background.js` talks to the phantasma server on this computer (`server/chatgptExt.ts`). Only `localhost` addresses.
- `content.js` runs in chatgpt.com tabs: the popup, pasting, sending (Auto), and picking up the picture. What it knows of ChatGPT's page is
  all in `PAGE`, at the top: the place to mend when ChatGPT changes.
- `popup.html` is the toolbar button's: connection, how many wait, Auto, phantasma's address.
