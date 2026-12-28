const $ = (id) => document.getElementById(id);
async function show() {
  const r = await chrome.runtime.sendMessage({ do: 'status' });
  $('state').textContent = r.error ? r.error : r.value.waiting ? `Connected · ${r.value.waiting} waiting` : 'Connected · nothing waiting';
}
$('open').onclick = async () => {
  // (the address of a tab is readable for the sites the extension works on)
  const [tab] = await chrome.tabs.query({ url: 'https://chatgpt.com/*' });
  if (tab) { await chrome.tabs.update(tab.id, { active: true }); await chrome.windows.update(tab.windowId, { focused: true }); } else await chrome.tabs.create({ url: 'https://chatgpt.com/' });
  window.close();
};
$('form').onsubmit = async (e) => {
  e.preventDefault();
  let u;
  try { u = new URL($('server').value.trim() || 'http://localhost:5170'); } catch { /* said below */ }
  if (u?.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(u.hostname)) { $('state').textContent = 'Use an http://localhost address'; return; }
  await chrome.storage.local.set({ server: u.origin });
  $('server').value = u.origin;
  await show();
};
chrome.storage.local.get('server').then((s) => { $('server').value = s.server || 'http://localhost:5170'; });
void show();
