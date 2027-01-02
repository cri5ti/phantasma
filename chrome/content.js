// In a ChatGPT tab: offers phantasma's next picture request in a small popup, pastes it when told to, waits for the person
// to send it, and passes the picture back. With Auto on (in this tab only) it pastes and sends by itself, after a delay in
// which the person can cancel; anything out of the ordinary is left to the person (hold).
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
    /** Send, when it can be pressed. The same button starts a voice chat while the box is empty, and stops a running answer */
    sendButton: () => {
      const f = PAGE.form(), b = f?.querySelector('button[data-testid="send-button"]') ?? f?.querySelector('button[data-composer-primary-action]:not([data-composer-voice-start])');
      if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return null;
      return /stop|voice/i.test(`${b.getAttribute('aria-label')} ${b.dataset.testid}`) ? null : b;
    },
    /** an answer is being written */
    running: () => {
      const last = PAGE.turns().at(-1);
      return (!!last && !PAGE.complete(last)) || !!PAGE.form()?.querySelector('button[data-testid="stop-button"], button[data-composer-primary-action][aria-label*="stop" i]');
    },
    /** a chat whose messages are not on the page yet */
    loading: () => /\/c\//.test(location.pathname) && !PAGE.turns().length,
    /** the × of each attached picture */
    detach: () => PAGE.form()?.querySelectorAll('[data-composer-attachments] button[aria-label^="remove" i]').forEach((b) => b.click()),
    /** the pictures ChatGPT made in a turn (of several it shows one large, and all of them small) */
    pictures: (turn) => {
      const found = new Map();
      for (const img of turn.querySelectorAll('[data-testid="generated-image-preview"] img, [aria-label="Generated images"] img')) if (img.src) found.set(img.src, img);
      return [...found.values()];
    },
  };

  const TICK = 1500;
  /** Auto: how long a pasted message can still be cancelled */
  const DELAY = 5000;
  /** Auto: from the end of one request to sending the next, a random time between these */
  const PAUSE = [15_000, 30_000];

  const KEY = 'phantasma-extension';
  const saved = (() => { try { return JSON.parse(sessionStorage.getItem(KEY)) ?? {}; } catch { return {}; } })();
  const client = saved.client ?? crypto.randomUUID();
  /** the request this tab has: { id, before, turn } — kept over a reload. before: the turns there were; turn: the one it was sent in */
  let mine = saved.mine ?? null;
  /** this tab pastes and sends by itself (kept over a reload, like the rest) */
  let auto = !!saved.auto;
  /** Auto sends nothing before `until` { from, until } */
  let pause = saved.pause ?? null;
  const keep = () => sessionStorage.setItem(KEY, JSON.stringify({ client, mine, auto, pause }));
  keep();

  let request = null;     // as the server gave it
  let later = '';         // the id of the offer put aside
  let busy = false;       // pasting, or handing a picture over
  let note = '';          // the last thing that went wrong, or needs a look
  let doneUntil = 0;
  let gesture = 0;        // when the person last pressed Enter in the message box, or one of its buttons
  let ready = { key: '', since: 0 };  // the answer is complete, with these pictures (or none)
  let held = '';          // Auto: the id of the request left to the person
  let count = null;       // Auto: the message about to be sent { from, until, step: 'count' | 'button' | 'sent' }
  let seen = { key: '', since: Date.now() };  // the turns on the page, and since when they are the same

  async function ask(m) {
    const r = await chrome.runtime.sendMessage(m);
    if (r?.error) throw Object.assign(new Error(r.error), { code: r.code });
    return r?.value;
  }
  const post = (what, more = {}) => ask({ do: 'post', what, body: { id: mine?.id ?? request?.id, client, ...more } });
  const timeout = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Chrome lets a hidden tab's own timers run once a minute at worst; the extension's are on time */
  const sleep = (ms) => (document.hidden ? ask({ do: 'sleep', ms }).catch(() => timeout(ms)) : timeout(ms));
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
    busy = true; note = ''; held = ''; draw();
    try {
      await post('claim');
      mine = { id: request.id, before: PAGE.turns().map(PAGE.keyOf), turn: '' };
      gesture = 0; ready = { key: '', since: 0 };
      keep();
      if (request.refs.length && !(await attach(el))) note = 'The pictures do not seem to be attached: add them by hand, or put the request back and try again.';
      if (!(await putText(PAGE.composer() ?? el, request.prompt))) note = `${note} The text in the box is not exactly the prompt: check it before you send.`.trim();
    } catch (e) {
      held = request?.id ?? ''; // (Auto does not try it again and again)
      if (mine) { await post('release').catch(() => {}); drop(); }
      note = e.message;
    }
    busy = false; draw();
    if (auto && mine) { if (note) hold(note); else void sendSoon(); }
  }
  function drop() {
    if (mine?.turn) pause = { from: Date.now(), until: Date.now() + PAUSE[0] + Math.random() * (PAUSE[1] - PAUSE[0]) };
    mine = null; note = ''; count = null; keep();
  }

  // ---- Auto -----------------------------------------------------------------------------------------------------
  /** leave this request to the person; Auto goes on with the next one */
  function hold(why = '') { held = mine?.id ?? request?.id ?? ''; count = null; note = why; draw(); }
  const secs = (t) => Math.round((t.until - t.from) / 1000);
  /** (pasted a little early: the time to cancel is the end of the pause) */
  const pausing = () => !!pause && Date.now() < pause.until - DELAY - TICK;
  /** why Auto does not paste now: never over what the person has in the box, nor into a running answer */
  function autoWaits() {
    if (textOf(PAGE.composer()).trim()) return 'Auto waits until the message box is empty.';
    if (PAGE.attached()) return 'Auto waits: something is attached to the message box.';
    if (PAGE.loading()) return 'Auto waits for the chat to load.';
    if (PAGE.running()) return 'Auto waits until ChatGPT has finished its answer.';
    if (pausing()) return `Auto sends the next one after a pause of ${secs(pause)} seconds. Paste skips it.`;
    return Date.now() - seen.since < 3000 ? 'Auto pastes it in a moment.' : ''; // (old turns still coming in would pass for new ones)
  }
  const autoTakes = () => auto && !busy && !mine && !!request && later !== request.id && held !== request.id && Date.now() >= doneUntil;
  /** count down, then press Send: once, and only on exactly what was pasted */
  async function sendSoon() {
    const now = Date.now(), c = count = { from: now, until: Math.max(now + DELAY, pause?.until ?? 0), step: 'count' }, id = mine.id;
    const on = () => count === c && mine?.id === id && !mine.turn;
    draw();
    while (on() && Date.now() < c.until) await sleep(Math.max(20, Math.min(200, c.until - Date.now())));
    for (let i = 0; i < 120 && on() && !PAGE.sendButton(); i++) { c.step = 'button'; draw(); await sleep(500); } // off while pictures upload
    if (!on()) return;
    try { await post('claim'); } catch (e) { if (on()) hold(e.message); return; } // still wanted?
    if (!on()) return;
    if (flat(textOf(PAGE.composer())) !== flat(request?.prompt)) return hold('The message is no longer what was pasted: check it, then press Send.');
    if (request.refs.length && PAGE.attached() === false) return hold('The pictures are not attached any more: put the request back and try again.');
    const send = PAGE.sendButton();
    if (!send) return hold('Auto cannot press Send here: press it yourself.');
    c.step = 'sent'; draw();
    send.click();
    for (let i = 0; i < 40 && on(); i++) await sleep(500); // (watch finds the turn)
    if (on()) hold('It does not seem to have been sent: check it, then press Send.');
  }
  function setAuto(on) {
    auto = on; keep();
    if (!on) count = null;
    else {
      held = '';
      if (mine && !mine.turn && !busy && !count && request) void sendSoon();
      void pace();
    }
    draw();
    void tick();
  }
  /** a request stopped in phantasma while its message was in the box: Auto makes room for the next */
  function emptyBox() {
    const el = PAGE.composer();
    if (!el || !request || flat(textOf(el)) !== flat(request.prompt)) return;
    selectAll(el);
    document.execCommand('delete');
    PAGE.detach();
  }
  // typing in the message, or a press on anything around it, takes over from Auto
  const takeOver = (e) => { if (e.isTrusted && count && count.step !== 'sent') hold(); };
  addEventListener('pointerdown', (e) => { if (e.target instanceof Node && PAGE.form()?.contains(e.target)) takeOver(e); }, true);
  addEventListener('keydown', (e) => { if (!['Meta', 'Control', 'Alt', 'Shift', 'CapsLock'].includes(e.key) && e.target instanceof Node && PAGE.composer()?.contains(e.target)) takeOver(e); }, true);

  // ---- the person sends it --------------------------------------------------------------------------------------
  addEventListener('click', (e) => { if (e.target instanceof Element && e.target.closest('button') && PAGE.form()?.contains(e.target)) gesture = Date.now(); }, true);
  addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target instanceof Node && PAGE.composer()?.contains(e.target)) gesture = Date.now(); }, true);

  /** the turn the request was sent in: by its words, or (they were edited) the new one that came when the person pressed Send */
  function sentTurn() {
    const all = PAGE.turns();
    const fresh = all.slice(all.findLastIndex((t) => mine.before.includes(PAGE.keyOf(t))) + 1); // (older ones come back on the page when scrolled to)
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
      mine.turn = PAGE.keyOf(t); note = ''; count = null; keep();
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
    button.main { background: #7c5cff; color: #fff; }
    .head { display: flex; gap: 8px; justify-content: space-between; align-items: flex-start; } .head b { min-width: 0; overflow-wrap: anywhere; }
    label { display: flex; flex: none; gap: 4px; align-items: center; color: #9aa0b0; cursor: pointer; } input { margin: 0; accent-color: #7c5cff; }
    .bar { height: 5px; margin-top: 8px; border-radius: 3px; background: #2b2e38; overflow: hidden; }
    .bar i { display: block; height: 100%; background: #7c5cff; transform-origin: left; animation: left linear both; }
    @keyframes left { from { transform: scaleX(1); } to { transform: scaleX(0); } }`);
  root.adoptedStyleSheets = [css];
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const button = (text, run, main) => { const b = el('button', main ? 'main' : '', text); b.onclick = run; return b; };
  const autoSwitch = () => {
    const l = el('label'), i = el('input');
    l.title = `Paste and send requests by itself in this tab, with ${DELAY / 1000} seconds to cancel each`;
    i.type = 'checkbox'; i.checked = auto; i.onchange = () => setAuto(i.checked);
    l.append(i, 'Auto');
    return l;
  };
  /** what is left of a time { from, until }, running out */
  const bar = (t) => {
    const b = el('div', 'bar'), i = el('i');
    i.style.animationDuration = `${t.until - t.from}ms`; i.style.animationDelay = `${t.from - Date.now()}ms`;
    b.append(i);
    return b;
  };
  let drawn = '';

  function draw() {
    if (!host.isConnected) document.documentElement.append(host);
    const draft = !mine && !!textOf(PAGE.composer()).trim();
    const last = mine?.turn ? myTurns().at(-1) : undefined, away = !!mine?.turn && !last;
    const noPicture = !!last && PAGE.complete(last) && !PAGE.pictures(last).length && ready.since > 0 && Date.now() - ready.since > 4000;
    const waits = autoTakes() ? autoWaits() : '';
    const state = JSON.stringify([request?.id, mine, later, busy, note, draft, away, noPicture, Date.now() < doneUntil, auto, held, count, waits]);
    if (state === drawn) return; // (redrawing would take a button away under the pointer)
    drawn = state;
    if (Date.now() < doneUntil) { const b = el('div', 'box'); b.append(el('b', '', '✓ Picture passed to phantasma')); return root.replaceChildren(b); }
    if (!request) {
      if (!auto) return root.replaceChildren();
      const c = el('div', 'box chip head');
      c.style.cursor = 'default';
      c.append(el('span', '', 'phantasma'), autoSwitch());
      return root.replaceChildren(c);
    }
    if (!mine && later === request.id) {
      const c = el('div', 'box chip', 'phantasma: 1 waiting');
      c.onclick = () => { later = ''; draw(); };
      return root.replaceChildren(c);
    }
    const box = el('div', 'box'), row = el('div', 'row');
    const n = request.refs.length, pics = `${n} picture${n === 1 ? '' : 's'}`;
    const head = el('div', 'head');
    head.append(el('b', '', request.name || 'Picture for phantasma'), autoSwitch());
    box.append(head, el('div', 'dim', `${request.project}${n ? ` · ${pics}` : ''}`));
    if (busy) box.append(el('div', 'words', mine?.turn ? 'Passing the picture on…' : 'Pasting…'));
    else if (!mine) {
      box.append(el('div', 'words', request.prompt.replace(/^Create one image\.[^\n]*\n+/, '').slice(0, 160)));
      if (waits) box.append(el('div', 'dim', waits));
      if (waits && pausing() && !draft) box.append(bar(pause));
      if (draft) box.append(el('div', 'warn', auto ? 'Paste replaces the text in the message box.' : 'The message box has text in it: it will be replaced.'));
      row.append(button(draft ? 'Replace and paste' : 'Paste', () => { pause = null; void paste(); }, true), button('Later', () => { later = request.id; draw(); }), button('Discard', () => void giveUp('discarded in ChatGPT')));
    } else if (!mine.turn && count) {
      box.append(el('div', 'words', count.step === 'count' ? `Sending in ${secs(count)} seconds…` : count.step === 'button' ? 'Waiting for ChatGPT’s Send button (the pictures may still be uploading)…' : 'Sending…'));
      if (count.step === 'count') box.append(bar(count));
      if (count.step !== 'sent') row.append(button('Cancel', () => hold(), true));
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
      const turns = PAGE.turns().map(PAGE.keyOf).join(' ');
      if (turns !== seen.key) seen = { key: turns, since: Date.now() };
      const j = await ask({ do: 'next', client, auto: auto && held !== (mine ?? request)?.id });
      if (busy) return; // (a button was pressed meanwhile)
      const r = j.request;
      // stopped in phantasma, or lost to another tab
      if (mine && r?.id !== mine.id) { if (auto && !mine.turn && count) emptyBox(); drop(); }
      // the server started again and forgot who has it, or the tab was silent too long
      if (mine && !r.mine) await post(mine.turn ? 'sent' : 'claim');
      // offered only where a message can be written, in the tab being looked at (or one that sends by itself)
      request = mine || (r && PAGE.composer() && (auto || !document.hidden)) ? r : null;
      if (mine) await watch();
    } catch (e) {
      if (!chrome.runtime?.id) { clearInterval(timer); auto = false; count = null; host.remove(); return; } // the extension was reloaded: this copy is dead
      if (mine) note = e.message; else request = null;
    } finally { ticking = false; }
    if (autoTakes() && !autoWaits()) void paste();
    else if (!busy) draw();
  }
  /** Auto in a hidden tab: looks as often as in one in view */
  let pacing = false;
  async function pace() {
    if (pacing) return;
    pacing = true;
    while (auto) { await sleep(TICK); if (document.hidden) await tick(); }
    pacing = false;
  }
  const timer = setInterval(tick, TICK);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void tick(); });
  // the toolbar button's popup: Auto in this tab
  chrome.runtime.onMessage.addListener((m, _from, reply) => {
    if (m?.do !== 'auto') return;
    if (typeof m.on === 'boolean' && m.on !== auto) setAuto(m.on);
    reply({ auto });
  });
  if (auto) void pace();
  void tick();
})();
