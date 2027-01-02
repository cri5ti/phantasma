// Talks to the phantasma server on this computer for the ChatGPT tabs: a page of chatgpt.com may not call localhost, the
// extension may. The server's side: server/chatgptExt.ts.
const DEFAULT = 'http://localhost:5170';
const HEADERS = { 'X-Phantasma-Extension': '1' };
const address = async () => (await chrome.storage.local.get('server')).server || DEFAULT;

async function call(path, body) {
  const base = await address();
  let r;
  try {
    r = await fetch(`${base}/api/chatgpt/${path}`, body ? { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { headers: HEADERS });
  } catch { throw new Error(`phantasma does not answer at ${base}`); }
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw Object.assign(new Error(e.error || `phantasma answered ${r.status}`), { code: r.status });
  }
  return r;
}

async function dataUrl(r) {
  const bytes = new Uint8Array(await r.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${r.headers.get('content-type') || 'application/octet-stream'};base64,${btoa(s)}`;
}

async function next(client, tab, auto) {
  try {
    const j = await (await call(`next?client=${encodeURIComponent(client)}${tab ? '&tab=1' : ''}${auto ? '&auto=1' : ''}`)).json();
    void chrome.action.setBadgeText({ text: j.waiting ? String(j.waiting) : '' });
    return j;
  } catch (e) { void chrome.action.setBadgeText({ text: '' }); throw e; }
}

const DO = {
  next: (m) => next(m.client, true, m.auto),
  // a hidden tab's own timers are held back
  sleep: (m) => new Promise((r) => setTimeout(r, Math.min(m.ms, 5000))),
  status: async () => ({ ...(await next('popup', false)), server: await address() }),
  ref: async (m) => dataUrl(await call(`ref?id=${encodeURIComponent(m.id)}&n=${m.n}`)),
  post: async (m) => (await call(m.what, m.body)).json(),
  // a picture on OpenAI's file host, which the page itself may not read
  picture: async (m) => {
    const u = new URL(m.url);
    if (u.protocol !== 'https:' || !(u.host === 'chatgpt.com' || u.host.endsWith('.oaiusercontent.com'))) throw new Error('not a ChatGPT picture');
    const r = await fetch(u, { credentials: 'include' });
    if (!r.ok) throw new Error(`the picture could not be read (${r.status})`);
    return dataUrl(r);
  },
};

chrome.runtime.onMessage.addListener((m, _from, reply) => {
  if (!Object.hasOwn(DO, m?.do)) return;
  DO[m.do](m).then((value) => reply({ value }), (e) => reply({ error: e.message, code: e.code }));
  return true; // answered later
});

// also with no ChatGPT tab open: the badge shows what waits, and phantasma knows the extension is there
chrome.alarms.create('look', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => { next('background', false).catch(() => {}); });
chrome.action.setBadgeBackgroundColor({ color: '#7c5cff' });
