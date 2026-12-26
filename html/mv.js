/*
 * mv.js — the runtime every Phantasma HTML animation shares.
 *
 * An animation is an ordinary HTML page. Put this near the top of its <head>:
 *
 *     <meta name="mv" content="width=1920 height=1080 fps=30 duration=12">
 *     <script src="mv.js"></script>
 *
 * Two roles, same file:
 *
 *   Opened in a browser (double click, file://, or the editor's "open" link) it shows a PLAYER: the page runs in an
 *   iframe of exactly its design size, scaled to fit, under a timeline (play, scrub, frame step, speed, loop) and a
 *   FRAME tool: drag a rectangle on the stage to read the x y w h that a clip would crop to (close-ups).
 *
 *   Loaded by the renderer (?mv=frame) it exposes `mv.seek(t)`: the page jumps to second t, settled and painted, and
 *   the renderer takes a picture of the rectangle it wants, at the pixel density it wants. Nothing here runs in real time.
 *
 * What follows time automatically:
 *   - CSS animations, CSS transitions that already run, and Web Animations (element.animate)   → their currentTime = t
 *   - GSAP, when the page loads it                                                              → globalTimeline.time(t)
 *   - requestAnimationFrame callbacks, performance.now(), Date.now(), new Date()                → the virtual clock
 *   - whatever you register with mv.draw(fn): called with t (seconds) at every seek — write the page as a function of t
 *
 * Not virtualised: setTimeout / setInterval, video / audio elements, anything waiting on the network. Drive those from mv.draw.
 *
 * API (window.mv):
 *   mv.config({width, height, fps, duration})   the same as the <meta name="mv"> tag (duration omitted: the longest animation;
 *                                               it can be a function, evaluated with the current params)
 *   mv.param(key, {default, type, min, max, step, label, group, hint, options, static})
 *                                               a control of the animation: the clip's inspector shows it (and the player's bar), and
 *                                               mv.p.<key> is its value now. type: number (default), text, bool, color, select (options: [..]).
 *                                               A number can be keyframed in the editor unless static: true.
 *   mv.draw((t, mv) => { … })                   called at every seek, after the CSS animations were set to t
 *   mv.seek(t) → Promise                        jump to t seconds (settled: fonts, images, two frames)
 *   mv.info()                                   {width, height, fps, duration, inferred, title}
 *   mv.t                                        the time of the last seek
 *   helpers: clamp lerp range(t,a,b) ease(name,x) rng(seed) typed(text,t,start,charsPerSecond) pick(list,t,start,every)
 */
(() => {
  if (window.mv) return;
  const VERSION = 1;
  const q = new URLSearchParams(location.search);
  const role = q.get('mv') === 'frame' ? 'frame' : 'shell';
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const realNow = performance.now.bind(performance);

  // ---- config -----------------------------------------------------------------------------------------------------
  const cfg = { width: 1920, height: 1080, fps: 30, duration: 0 };
  let cfgSet = {};
  const readMeta = () => {
    const m = document.querySelector('meta[name="mv"]');
    if (!m) return;
    for (const tok of (m.getAttribute('content') || '').split(/[\s,;]+/)) {
      const [k, v] = tok.split('=');
      if (k in cfg && Number(v) > 0 && !(k in cfgSet)) cfg[k] = Number(v); // (mv.config() wins over the tag)
    }
  };
  readMeta();

  // ---- helpers ----------------------------------------------------------------------------------------------------
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, k) => a + (b - a) * k;
  const range = (t, a, b) => clamp((t - a) / (b - a || 1e-9));
  const EASE = {
    linear: (x) => x,
    inQuad: (x) => x * x, outQuad: (x) => 1 - (1 - x) * (1 - x), inOutQuad: (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2),
    inCubic: (x) => x ** 3, outCubic: (x) => 1 - Math.pow(1 - x, 3), inOutCubic: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - Math.pow(-2 * x + 2, 3) / 2),
    inExpo: (x) => (x === 0 ? 0 : Math.pow(2, 10 * x - 10)), outExpo: (x) => (x === 1 ? 1 : 1 - Math.pow(2, -10 * x)),
    outBack: (x) => 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2),
    outElastic: (x) => (x === 0 || x === 1 ? x : Math.pow(2, -10 * x) * Math.sin(((x * 10 - 0.75) * 2 * Math.PI) / 3) + 1),
    smooth: (x) => x * x * (3 - 2 * x),
  };
  const ease = (name, x) => (EASE[name] || EASE.linear)(clamp(x));
  const rng = (seed = 1) => { let a = seed | 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const typed = (text, t, start = 0, cps = 12) => String(text).slice(0, Math.max(0, Math.floor((t - start) * cps)));
  const pick = (list, t, start = 0, every = 1) => list[Math.max(0, Math.min(list.length - 1, Math.floor((t - start) / every)))];

  if (role === 'frame') frame(); else shell();

  // =====================================================================================================================
  // FRAME: the page itself
  // =====================================================================================================================
  function frame() {
    // ---- the virtual clock
    const EPOCH = Date.now();
    let vms = 0;
    const RealDate = Date;
    performance.now = () => vms;
    window.Date = new Proxy(RealDate, {
      construct: (t, a, nt) => (a.length ? Reflect.construct(t, a, nt) : new t(EPOCH + vms)),
      apply: (t) => new t(EPOCH + vms).toString(),
      get: (t, k) => (k === 'now' ? () => EPOCH + vms : Reflect.get(t, k)),
    });
    let rq = [], rid = 0;
    window.requestAnimationFrame = (cb) => { rq.push([++rid, cb]); return rid; };
    window.cancelAnimationFrame = (id) => { rq = rq.filter((x) => x[0] !== id); };
    const flushRaf = () => { const run = rq; rq = []; for (const [, cb] of run) try { cb(vms); } catch (e) { console.error(e); } };

    const drawers = [];
    const decls = [];
    const P = {};
    const born = new WeakMap(); // animation → the time it started at (0 for what the page made while loading)
    let t = 0, playing = false, rate = 1, loop = true, ready = false;

    const animations = () => (document.getAnimations ? document.getAnimations({ subtree: true }) : []);
    const inferDuration = () => {
      let end = 0;
      for (const a of animations()) {
        const ct = a.effect && a.effect.getComputedTiming();
        if (ct && Number.isFinite(ct.endTime)) end = Math.max(end, (born.get(a) || 0) * 1000 + ct.endTime);
      }
      if (window.gsap && window.gsap.globalTimeline) { const d = window.gsap.globalTimeline.duration(); if (Number.isFinite(d)) end = Math.max(end, d * 1000); }
      return end / 1000;
    };
    const info = () => {
      const dur = typeof cfg.duration === 'function' ? Number(cfg.duration(P)) : cfg.duration;
      const inferred = !(dur > 0);
      return { v: VERSION, width: cfg.width, height: cfg.height, fps: cfg.fps, duration: inferred ? Math.round(inferDuration() * 1000) / 1000 || 5 : dur, inferred, title: document.title || '', params: decls };
    };
    const setAnimations = (sec) => {
      for (const a of animations()) {
        if (!born.has(a)) born.set(a, ready ? sec : 0);
        try { a.pause(); a.currentTime = Math.max(0, (sec - born.get(a)) * 1000); } catch { /* a detached one */ }
      }
      const g = window.gsap;
      if (g && g.globalTimeline) { g.globalTimeline.pause(); g.globalTimeline.time(sec, false); }
    };
    const paint = () => new Promise((res) => { let n = 2; const tick = () => (--n ? nativeRaf(tick) : res()); nativeRaf(tick); setTimeout(res, 400); });

    const coerce = (d, v) => (d.type === 'bool' ? v === true || v === 'true' || v === '1' || v === 1 : d.type === 'number' ? (Number.isFinite(Number(v)) ? Number(v) : d.default) : String(v));
    function setParams(o) { for (const d of decls) if (o && d.key in o) P[d.key] = coerce(d, o[d.key]); }

    // quick: the caller takes a screenshot next, which makes the browser draw a frame by itself — no frames to wait for
    async function seek(sec, params, quick) {
      if (params) setParams(params);
      t = Math.max(0, Number(sec) || 0);
      vms = t * 1000;
      setAnimations(t);
      for (const fn of drawers) try { fn(t, api); } catch (e) { console.error('mv.draw:', e); }
      setAnimations(t); // (what a drawer made)
      flushRaf();
      await Promise.all([...document.images].filter((i) => !i.complete).map((i) => i.decode().catch(() => null)));
      void document.body && document.body.offsetHeight; // layout (starts the fonts the new text needs)
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      if (!quick) await paint();
      return t;
    }

    // ---- playing (the player's, in real time)
    let t0 = 0, last = 0;
    const post = () => parent !== window && parent.postMessage({ mv: 'time', t, playing }, '*');
    const step = () => {
      if (!playing) return;
      const d = info().duration;
      let s = (realNow.call(performance) - t0) / 1000 * rate;
      if (s >= d) { if (loop) { s %= d; t0 = realNow.call(performance) - (s / rate) * 1000; } else { s = d; playing = false; } }
      seek(s).then(post);
      nativeRaf(step);
    };
    const play = () => { if (playing) return; playing = true; if (t >= info().duration - 1e-3) t = 0; t0 = realNow.call(performance) - (t / rate) * 1000; nativeRaf(step); };
    const pause = () => { playing = false; post(); };
    window.addEventListener('message', (e) => {
      const m = e.data;
      if (!m || typeof m !== 'object' || !m.mv) return;
      if (m.mv === 'seek') { if (playing) pause(); seek(m.t).then(post); }
      else if (m.mv === 'play') play();
      else if (m.mv === 'pause') pause();
      else if (m.mv === 'rate') { rate = Number(m.rate) || 1; if (playing) { t0 = realNow.call(performance) - (t / rate) * 1000; } }
      else if (m.mv === 'loop') loop = !!m.on;
      else if (m.mv === 'params') { setParams(m.p); seek(t).then(() => { parent.postMessage({ mv: 'info', ...info() }, '*'); post(); }); }
      else if (m.mv === 'hello') parent.postMessage({ mv: 'info', ...info() }, '*');
    });

    const api = {
      version: VERSION, role, clamp, lerp, range, ease, rng, typed, pick,
      get t() { return t; },
      config(o) { for (const k of Object.keys(cfg)) if (o && (Number(o[k]) > 0 || (k === 'duration' && typeof o[k] === 'function'))) cfg[k] = k === 'duration' && typeof o[k] === 'function' ? o[k] : Number(o[k]); cfgSet = { ...cfgSet, ...o }; },
      param(key, spec = {}) {
        const type = spec.type || (typeof spec.default === 'boolean' ? 'bool' : typeof spec.default === 'string' ? (spec.options ? 'select' : 'text') : 'number');
        const d = { ...spec, key, type, default: spec.default !== undefined ? spec.default : type === 'bool' ? false : type === 'number' ? 0 : '' };
        const i = decls.findIndex((x) => x.key === key);
        if (i >= 0) decls[i] = d; else decls.push(d);
        if (!(key in P)) P[key] = d.default;
        return P[key];
      },
      p: P,
      draw(fn) { drawers.push(fn); },
      info, seek, play, pause, setParams,
      get ready() { return ready; },
    };
    window.mv = api;

    // when the page is loaded: the first seek is 0 (animations that started on their own are "born" at 0)
    const boot = async () => {
      readMeta();
      for (const a of animations()) born.set(a, 0);
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      ready = true;
      await seek(Number(q.get('t')) || 0);
      window.__mvReady = true;
      if (parent !== window) parent.postMessage({ mv: 'info', ...info() }, '*');
      post();
      if (q.get('play') === '1') play();
    };
    if (document.readyState === 'complete') boot(); else window.addEventListener('load', () => nativeRaf(boot));
  }

  // =====================================================================================================================
  // SHELL: the player around the page
  // =====================================================================================================================
  function shell() {
    // (the page's own scripts still run in this document until the player replaces it: they find a quiet mv)
    window.mv = { version: VERSION, role: 'shell', clamp, lerp, range, ease, rng, typed, pick, draw() {}, config() {}, param: (k, d) => (d && d.default !== undefined ? d.default : 0), p: {}, info: () => ({ ...cfg }), seek: async () => 0, play() {}, pause() {}, t: 0, ready: false };
    const title = document.title || location.pathname.split('/').pop();
    const src = location.pathname + '?mv=frame' + (q.get('t') ? `&t=${encodeURIComponent(q.get('t'))}` : '') + (q.get('autoplay') === '0' ? '' : '&play=1');
    const css = `
      html,body{margin:0;height:100%;background:#0f1115;color:#c9cfdb;font:12px/1.4 system-ui,-apple-system,sans-serif;overflow:hidden}
      #app{display:flex;flex-direction:column;height:100%}
      #view{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;background:conic-gradient(#171a21 25%,#13161c 0 50%,#171a21 0 75%,#13161c 0) 0 0/20px 20px;position:relative;overflow:hidden}
      #wrap{position:relative;flex:none;box-shadow:0 8px 40px #000a;outline:1px solid #2c3345}
      #box{position:absolute;left:0;top:0;transform-origin:0 0}
      #box iframe{border:0;display:block;background:transparent;position:absolute;inset:0;width:100%;height:100%}
      #crop{position:absolute;border:1.5px solid #6ab0ff;box-shadow:0 0 0 99999px #0009;display:none;pointer-events:none}
      #grab{position:absolute;inset:0;cursor:crosshair;display:none}
      #bar{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#161920;border-top:1px solid #262b36;flex-wrap:wrap}
      button{background:#222733;color:#c9cfdb;border:1px solid #303747;border-radius:5px;padding:4px 9px;font:inherit;cursor:pointer}
      button:hover{background:#2b3140} button.on{background:#2f4a73;border-color:#4a76b5;color:#fff}
      #scrub{flex:1;min-width:220px;accent-color:#6ab0ff}
      #time{font-variant-numeric:tabular-nums;min-width:150px;text-align:right}
      select,input.n{background:#1c212b;color:#c9cfdb;border:1px solid #303747;border-radius:5px;padding:3px 5px;font:inherit}
      input.n{width:56px} #crops{display:none;gap:6px;align-items:center;width:100%} #crops.on{display:flex}
      .dim{color:#7d8699} #name{margin-left:auto}
      #params{display:none;width:100%;flex-wrap:wrap;gap:6px 14px;align-items:center} #params.on{display:flex} #params label{display:flex;gap:5px;align-items:center;color:#9aa3b6} #params input[type=number]{width:62px} #params input[type=text]{width:110px}
    `;
    const markup = `<head><meta charset="utf-8"><title>${title.replace(/</g, '&lt;')} · mv</title><style>${css}</style></head><body>
      <div id="app"><div id="view"><div id="wrap"><div id="box"><iframe id="f" src="${src}"></iframe><div id="grab"></div><div id="crop"></div></div></div></div>
      <div id="bar">
        <button id="play" title="Space">▶</button><button id="prev" title="←">◀︎│</button><button id="next" title="→">│▶︎</button>
        <input id="scrub" type="range" min="0" max="1000" value="0"><span id="time">0:00.00</span>
        <select id="rate" title="speed"><option>0.25</option><option>0.5</option><option selected>1</option><option>2</option></select>
        <button id="loop" class="on" title="L">loop</button><button id="fit" class="on" title="F">fit</button><button id="frame" title="C">frame</button>
        <span id="name" class="dim"></span>
        <div id="params"></div>
        <div id="crops"><span class="dim">crop (page px)</span> x<input class="n" id="cx"> y<input class="n" id="cy"> w<input class="n" id="cw"> h<input class="n" id="ch">
          <button id="copy">copy</button><button id="all">all</button><span class="dim">drag on the stage to frame a close-up; the clip's x y w h are these numbers</span></div>
      </div></div></body>`;
    const start = () => {
    const $ = (id) => document.getElementById(id);
    const f = $('f'), box = $('box'), wrap = $('wrap'), view = $('view');
    let info = { width: cfg.width, height: cfg.height, fps: cfg.fps, duration: 5 }, t = 0, playing = q.get('autoplay') !== '0', fit = true, zoom = 1, cropOn = false, crop = null;
    const cmd = (name, o = {}) => f.contentWindow && f.contentWindow.postMessage({ ...o, mv: name }, '*');
    const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
    const layout = () => {
      box.style.width = info.width + 'px'; box.style.height = info.height + 'px';
      const k = fit ? Math.min(view.clientWidth / info.width, view.clientHeight / info.height, 8) : 1;
      zoom = k;
      box.style.transform = `scale(${k})`;
      wrap.style.width = info.width * k + 'px'; wrap.style.height = info.height * k + 'px';
      $('name').textContent = `${info.width}×${info.height} · ${info.fps} fps · ${(info.duration).toFixed(2)} s · ${Math.round(k * 100)}%`;
    };
    const show = () => { $('scrub').value = Math.round((t / info.duration) * 1000); $('time').textContent = `${fmt(t)} / ${fmt(info.duration)}  f${Math.round(t * info.fps)}`; $('play').textContent = playing ? '❚❚' : '▶'; };
    window.addEventListener('message', (e) => {
      const m = e.data;
      if (!m || m.mv === undefined || e.source !== f.contentWindow) return;
      if (m.mv === 'info') { info = { ...info, ...m }; layout(); show(); if (!pvals) buildParams(); }
      if (m.mv === 'time') { t = m.t; playing = m.playing; show(); }
    });
    f.addEventListener('load', () => { f.contentWindow.postMessage({ mv: 'hello' }, '*'); });
    const seek = (s) => { t = Math.max(0, Math.min(info.duration, s)); playing = false; cmd('seek', { t }); show(); };
    // the animation's own controls (mv.param)
    let pvals = null;
    const buildParams = () => {
      const ds = info.params || [];
      if (!ds.length) return;
      pvals = {};
      const box = $('params');
      box.classList.add('on');
      for (const d of ds) {
        pvals[d.key] = d.default;
        const l = document.createElement('label');
        l.append((d.label || d.key) + ' ');
        let el;
        if (d.type === 'select') { el = document.createElement('select'); for (const o of d.options || []) el.add(new Option(o, o)); el.value = d.default; }
        else { el = document.createElement('input'); el.type = d.type === 'bool' ? 'checkbox' : d.type === 'color' ? 'color' : d.type === 'text' ? 'text' : 'number'; if (d.type === 'number') { el.step = d.step || 'any'; if (d.min !== undefined) el.min = d.min; if (d.max !== undefined) el.max = d.max; } if (d.type === 'bool') el.checked = !!d.default; else el.value = d.default; }
        el.title = d.hint || '';
        el.onchange = () => { pvals[d.key] = d.type === 'bool' ? el.checked : el.value; cmd('params', { p: pvals }); };
        l.append(el); box.append(l);
      }
    };
    $('play').onclick = () => { playing = !playing; cmd(playing ? 'play' : 'pause'); show(); };
    $('prev').onclick = () => seek(Math.round(t * info.fps - 1) / info.fps);
    $('next').onclick = () => seek(Math.round(t * info.fps + 1) / info.fps);
    $('scrub').oninput = (e) => seek((e.target.value / 1000) * info.duration);
    $('rate').onchange = (e) => cmd('rate', { rate: Number(e.target.value) });
    $('loop').onclick = (e) => { e.target.classList.toggle('on'); cmd('loop', { on: e.target.classList.contains('on') }); };
    $('fit').onclick = (e) => { fit = !fit; e.target.classList.toggle('on', fit); view.style.alignItems = fit ? 'center' : 'flex-start'; view.style.justifyContent = fit ? 'center' : 'flex-start'; view.style.overflow = fit ? 'hidden' : 'auto'; layout(); };
    window.addEventListener('resize', layout);
    // the frame tool
    const cropBox = $('crop'), grab = $('grab');
    const setCrop = (c) => {
      crop = c;
      cropBox.style.display = c ? 'block' : 'none';
      if (!c) return;
      Object.assign(cropBox.style, { left: c.x + 'px', top: c.y + 'px', width: c.w + 'px', height: c.h + 'px' });
      for (const k of ['x', 'y', 'w', 'h']) $('c' + k).value = +c[k].toFixed(2);
    };
    $('frame').onclick = (e) => {
      cropOn = !cropOn; e.target.classList.toggle('on', cropOn); $('crops').classList.toggle('on', cropOn); grab.style.display = cropOn ? 'block' : 'none';
      setCrop(cropOn ? crop || { x: 0, y: 0, w: info.width, h: info.height } : null); if (!cropOn) crop = null;
    };
    $('all').onclick = () => setCrop({ x: 0, y: 0, w: info.width, h: info.height });
    for (const k of ['x', 'y', 'w', 'h']) $('c' + k).onchange = () => setCrop({ x: +$('cx').value, y: +$('cy').value, w: Math.max(1, +$('cw').value), h: Math.max(1, +$('ch').value) });
    $('copy').onclick = () => navigator.clipboard && navigator.clipboard.writeText(`x ${$('cx').value}  y ${$('cy').value}  w ${$('cw').value}  h ${$('ch').value}`);
    let drag = null;
    const at = (e) => { const r = wrap.getBoundingClientRect(); return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom }; };
    grab.onpointerdown = (e) => { drag = at(e); grab.setPointerCapture(e.pointerId); };
    grab.onpointermove = (e) => {
      if (!drag) return;
      const p = at(e), x = Math.min(drag.x, p.x), y = Math.min(drag.y, p.y);
      setCrop({ x: Math.max(0, x), y: Math.max(0, y), w: Math.min(info.width, Math.abs(p.x - drag.x)), h: Math.min(info.height, Math.abs(p.y - drag.y)) });
    };
    grab.onpointerup = () => { drag = null; };
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
      const k = e.key;
      if (k === ' ') { e.preventDefault(); $('play').click(); }
      else if (k === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? seek(t - 1) : $('prev').click(); }
      else if (k === 'ArrowRight') { e.preventDefault(); e.shiftKey ? seek(t + 1) : $('next').click(); }
      else if (k === 'Home') seek(0);
      else if (k === 'End') seek(info.duration);
      else if (k === 'l') $('loop').click();
      else if (k === 'f') $('fit').click();
      else if (k === 'c') $('frame').click();
    });
    layout(); show();
    };
    // (built when the page has been read, replacing all of it: its styles and body go with it, and nothing of it can show through)
    const build = () => { const h = document.documentElement; h.removeAttribute('style'); h.removeAttribute('class'); h.innerHTML = markup; start(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  }
})();
