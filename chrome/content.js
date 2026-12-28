// In a ChatGPT tab: offers phantasma's next picture request in a small popup, pastes it when told to, waits for the person
// to send it, and passes the picture back. It never sends a message itself.
//
// Everything known about ChatGPT's page is in PAGE. When its page changes, that is the part to mend; until then the popup's
// "Use the last picture" still works.
(() => {
  const PAGE = {
    composer: () => document.querySelector('[data-composer-input] [contenteditable="true"]') ?? document.querySelector('form .ProseMirror[contenteditable="true"], #prompt-textarea[contenteditable="true"]'),
    form: () => PAGE.composer()?.closest('form') ?? null,
    fileInput: () => { const f = PAGE.form(); return f?.querySelector('input[type="file"][multiple][accept="image/*"]') ?? f?.querySelector('input[type="file"][multiple]') ?? null; },
    /** the strip in the message box with what is attached (null: not found) */
    attached: () => { const a = PAGE.form()?.querySelector('[data-composer-attachments]'); return a ? a.childElementCount > 0 : null; },
    /** what was asked and its answer, together; ChatGPT takes those far out of view off the page */
    turns: () => [...document.querySelectorAll('[data-turn-key]')],
    keyOf: (turn) => turn.dataset.turnKey,
    asked: (turn) => turn.querySelector('[data-user-message-bubble]')?.textContent ?? '',
    answer: (turn) => [...turn.querySelectorAll('[data-chatgpt-assistant-response] [data-response-body]')].at(-1)?.innerText.trim() ?? '',
    complete: (turn) => !!turn.querySelector('[data-talvt-turn-state="complete"]'),
    /** the pictures ChatGPT made in a turn (of several it shows one large, and all of them small) */
    pictures: (turn) => {
      const found = new Map();
      for (const img of turn.querySelectorAll('[data-testid="generated-image-preview"] img, [aria-label="Generated images"] img')) if (img.src) found.set(img.src, img);
      return [...found.values()];
    },
  };

  const TICK = 1500;

  const KEY = 'phantasma-extension';
  const saved = (() => { try { return JSON.parse(sessionStorage.getItem(KEY)) ?? {}; } catch { return {}; } })();
  const client = saved.client ?? crypto.randomUUID();
  /** the request this tab has: { id, before, turn } — kept over a reload. before: the turns there were; turn: the one it was sent in */
  let mine = saved.mine ?? null;
  const keep = () => sessionStorage.setItem(KEY, JSON.stringify({ client, mine }));
  keep();

  let request = null;     // as the server gave it
  let later = '';         // the id of the offer put aside
  let busy = false;       // pasting, or handing a picture over
  let note = '';          // the last thing that went wrong, or needs a look
  let doneUntil = 0;
  let gesture = 0;        // when the person last pressed Enter in the message box, or one of its buttons
  let ready = { key: '', since: 0 };  // the answer is complete, with these pictures (or none)

  async function ask(m) {
    const r = await chrome.runtime.sendMessage(m);
    if (r?.error) throw Object.assign(new Error(r.error), { code: r.code });
    return r?.value;
  }
  const post = (what, more = {}) => ask({ do: 'post', what, body: { id: mine?.id ?? request?.id, client, ...more } });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const flat = (s) => (s ?? '').replace(/\s+/g, '');
  /** letters and digits only: a sent message is shown with its markdown worked in */
  const plain = (s) => (s ?? '').replace(/[^\p{L}\p{N}]+/gu, '');
  const textOf = (el) => el?.innerText ?? '';

  // ---- pasting --------------------------------------------------------------------------------------------------
  const selectAll = (el) => { el.focus(); getSelection().selectAllChildren(el); };
  async function putText(el, text) {
    // typed in, not pasted: ChatGPT turns a long pasted text into an attached file
    selectAll(el);
    document.execCommand('insertText', false, text);
    await sleep(250);
    if (flat(textOf(el)) === flat(text)) return true;
    selectAll(el);
    const data = new DataTransfer();
    data.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    await sleep(250);
    return flat(textOf(el)) === flat(text);
  }
  async function attach(el) {
    const data = new DataTransfer();
    for (let n = 0; n < request.refs.length; n++) {
      const url = await ask({ do: 'ref', id: request.id, n });
      const type = /^data:([^;]+)/.exec(url)[1], raw = atob(url.slice(url.indexOf(',') + 1));
      data.items.add(new File([Uint8Array.from(raw, (c) => c.charCodeAt(0))], request.refs[n], { type }));
    }
    const input = PAGE.fileInput();
    if (input) {
      input.files = data.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } else el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    for (let i = 0; i < 20 && PAGE.attached() === false; i++) await sleep(250);
    return PAGE.attached() !== false;
  }
  async function paste() {
    const el = PAGE.composer();
    if (!el || !request) return;
    busy = true; note = ''; draw();
    try {
      await post('claim');
      mine = { id: request.id, before: PAGE.turns().map(PAGE.keyOf), turn: '' };
      gesture = 0; ready = { key: '', since: 0 };
      keep();
      if (request.refs.length && !(await attach(el))) note = 'The pictures do not seem to be attached: add them by hand, or put the request back and try again.';
      if (!(await putText(PAGE.composer() ?? el, request.prompt))) note = `${note} The text in the box is not exactly the prompt: check it before you send.`.trim();
    } catch (e) {
      note = e.message;
      if (mine) { await post('release').catch(() => {}); drop(); }
    }
    busy = false; draw();
  }
  function drop() { mine = null; note = ''; keep(); }

  // ---- the person sends it --------------------------------------------------------------------------------------
  addEventListener('click', (e) => { if (e.target instanceof Element && e.target.closest('button') && PAGE.form()?.contains(e.target)) gesture = Date.now(); }, true);
  addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target instanceof Node && PAGE.composer()?.contains(e.target)) gesture = Date.now(); }, true);

  /** the turn the request was sent in: by its words, or (they were edited) the new one that came when the person pressed Send */
  function sentTurn() {
    const fresh = PAGE.turns().filter((t) => !mine.before.includes(PAGE.keyOf(t)));
    const words = plain(request.prompt).slice(0, 120);
    const same = fresh.filter((t) => plain(PAGE.asked(t)).startsWith(words)).at(-1);
    if (same) return same;
    return Date.now() - gesture < 20_000 && !textOf(PAGE.composer()).trim() ? fresh.at(-1) : undefined;
  }

  // ---- the picture ---------------------------------------------------------------------------------------------
  /** an <img>'s file as it came; when its address is spent, what is on screen (its full pixels, as PNG) */
  async function read(img) {
    try {
      const r = await fetch(img.src);
      if (r.ok) {
        const blob = await r.blob();
        return await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = () => no(f.error); f.readAsDataURL(blob); });
      }
    } catch { /* below */ }
    if (/^https:/.test(img.src)) return ask({ do: 'picture', url: img.src });
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    return c.toDataURL('image/png');
  }
  async function handOver(imgs) {
    busy = true; note = ''; draw();
    try {
      const images = [];
      for (const img of imgs) images.push(await read(img));
      await post('result', { images });
      drop(); request = null; doneUntil = Date.now() + 3000;
    } catch (e) { note = `The picture could not be passed on: ${e.message}`; ready.since = Date.now() + 8000; } // (tried again after a while)
    busy = false; draw();
  }
  function lastPicture() {
    const last = PAGE.turns().flatMap(PAGE.pictures).at(-1);
    if (last) void handOver([last]); else { note = 'There is no picture in view in this chat.'; draw(); }
  }
  async function giveUp(error) {
    try { await post('fail', { error }); } catch (e) { note = e.message; }
    drop(); request = null; draw();
  }

  /** the request's turn and those after it: the person may have answered a question, or asked for a change */
  function myTurns() {
    const all = PAGE.turns(), i = all.findIndex((t) => PAGE.keyOf(t) === mine.turn);
    return i < 0 ? [] : all.slice(i);
  }
  async function watch() {
    if (!mine.turn) {
      const t = sentTurn();
      if (!t) return;
      mine.turn = PAGE.keyOf(t); keep();
      await post('sent');
    }
    const last = myTurns().at(-1);
    if (!last || !PAGE.complete(last)) { ready = { key: '', since: 0 }; return; }
    const imgs = PAGE.pictures(last), key = `${PAGE.keyOf(last)} ${imgs.map((i) => i.src).join(' ')}`;
    if (ready.key !== key) { ready = { key, since: Date.now() }; return; } // the same at two looks
    if (imgs.length && Date.now() >= ready.since) await handOver(imgs);
  }

  // ---- the popup -----------------------------------------------------------------------------------------------
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  const css = new CSSStyleSheet();
  css.replaceSync(`
    .box { position: fixed; right: 16px; bottom: 96px; z-index: 2147483647; width: 270px; box-sizing: border-box; padding: 12px; border-radius: 12px;
      background: #17181d; color: #e6e8ee; border: 1px solid #3a3d49; box-shadow: 0 8px 30px #0008; font: 13px/1.4 system-ui, sans-serif; }
    .chip { width: auto; padding: 6px 12px; cursor: pointer; border-radius: 99px; }
    b { font-weight: 600; } .dim { color: #9aa0b0; } .warn { color: #ffc266; margin-top: 6px; }
    .words { margin: 6px 0 0; max-height: 54px; overflow: hidden; color: #b9becb; overflow-wrap: anywhere; }
    .row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
    button { padding: 5px 10px; border: 0; border-radius: 7px; background: #2b2e38; color: inherit; font: inherit; cursor: pointer; }
    button.main { background: #7c5cff; color: #fff; }`);
  root.adoptedStyleSheets = [css];
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const button = (text, run, main) => { const b = el('button', main ? 'main' : '', text); b.onclick = run; return b; };
  let drawn = '';

  function draw() {
    if (!host.isConnected) document.documentElement.append(host);
    const draft = !mine && !!textOf(PAGE.composer()).trim();
    const last = mine?.turn ? myTurns().at(-1) : undefined, away = !!mine?.turn && !last;
    const noPicture = !!last && PAGE.complete(last) && !PAGE.pictures(last).length && ready.since > 0 && Date.now() - ready.since > 4000;
    const state = JSON.stringify([request?.id, mine, later, busy, note, draft, away, noPicture, Date.now() < doneUntil]);
    if (state === drawn) return; // (redrawing would take a button away under the pointer)
    drawn = state;
    if (Date.now() < doneUntil) { const b = el('div', 'box'); b.append(el('b', '', '✓ Picture passed to phantasma')); return root.replaceChildren(b); }
    if (!request) return root.replaceChildren();
    if (!mine && later === request.id) {
      const c = el('div', 'box chip', 'phantasma: 1 waiting');
      c.onclick = () => { later = ''; draw(); };
      return root.replaceChildren(c);
    }
    const box = el('div', 'box'), row = el('div', 'row');
    const n = request.refs.length, pics = `${n} picture${n === 1 ? '' : 's'}`;
    box.append(el('b', '', request.name || 'Picture for phantasma'), el('div', 'dim', `${request.project}${n ? ` · ${pics}` : ''}`));
    if (busy) box.append(el('div', 'words', mine?.turn ? 'Passing the picture on…' : 'Pasting…'));
    else if (!mine) {
      box.append(el('div', 'words', request.prompt.replace(/^Create one image\.[^\n]*\n+/, '').slice(0, 160)));
      if (draft) box.append(el('div', 'warn', 'The message box has text in it: it will be replaced.'));
      row.append(button(draft ? 'Replace and paste' : 'Paste', () => void paste(), true), button('Later', () => { later = request.id; draw(); }), button('Discard', () => void giveUp('discarded in ChatGPT')));
    } else if (!mine.turn) {
      box.append(el('div', 'words', `Pasted. ${n ? `Check that ${pics} ${n === 1 ? 'is' : 'are'} attached, then press` : 'Press'} Send.`));
      row.append(button('Put back', async () => { await post('release').catch(() => {}); later = mine.id; drop(); draw(); }));
    } else {
      const said = noPicture ? PAGE.answer(last).slice(0, 400) : '';
      box.append(el('div', 'words', away ? 'Go back to the message this was sent in (another chat, or further along this one).' : noPicture ? 'No picture yet. If ChatGPT asked something, answer it: the next picture is taken.' : 'Waiting for the picture…'));
      row.append(button('Use the last picture', lastPicture), button('Give up', () => void giveUp(said ? `ChatGPT made no picture: “${said}”` : 'given up in ChatGPT')));
    }
    if (note) box.append(el('div', 'warn', note));
    if (!busy) box.append(row);
    root.replaceChildren(box);
  }

  let ticking = false;
  async function tick() {
    if (ticking || busy) return;
    ticking = true;
    try {
      const j = await ask({ do: 'next', client });
      if (busy) return; // (a button was pressed meanwhile)
      const r = j.request;
      // stopped in phantasma, or lost to another tab
      if (mine && r?.id !== mine.id) drop();
      // the server started again and forgot who has it, or the tab was silent too long
      if (mine && !r.mine) await post(mine.turn ? 'sent' : 'claim');
      // offered only where a message can be written, in the tab being looked at
      request = mine || (r && PAGE.composer() && !document.hidden) ? r : null;
      if (mine) await watch();
    } catch (e) {
      if (!chrome.runtime?.id) { clearInterval(timer); host.remove(); return; } // the extension was reloaded: this copy is dead
      if (mine) note = e.message; else request = null;
    } finally { ticking = false; }
    if (!busy) draw();
  }
  const timer = setInterval(tick, TICK);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void tick(); });
  void tick();
})();
