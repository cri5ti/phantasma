// Caret-aware ArrowUp/ArrowDown for every <input type="number"> in the editor.
// The digit left of the caret (or under it, if none) decides the step: caret after the "5" in
// "12.50" steps by 0.1, after the "1" steps by 10. Hold Shift for x10 and Alt for /10.
//
// Arrows apply immediately. Typing, deleting or pasting instead enters edit mode: the app doesn't
// see the draft until Enter (or leaving the field) commits it; Esc restores the current value.
//
// Number inputs hide their caret from script, so while focused they are switched to type="text"
// (restored on blur). Non-numeric typing is filtered in keydown.

const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
const SWAPPED = 'data-num-caret';

function isNum(t: EventTarget | null): t is HTMLInputElement {
  return t instanceof HTMLInputElement && (t.type === 'number' || t.hasAttribute(SWAPPED));
}

function decimals(s: string): number {
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

function stepOnKey(el: HTMLInputElement, dir: 1 | -1, mult: number) {
  const s = el.value;
  const dot = s.indexOf('.') < 0 ? s.length : s.indexOf('.');
  const pend = (el as any)._ncTok ? (el as any)._ncFrom as number : undefined;
  const c = pend !== undefined ? Math.max(0, Math.min(s.length, dot + pend)) : (el.selectionStart ?? s.length);
  const isDigit = (i: number) => i >= 0 && i < s.length && s[i] >= '0' && s[i] <= '9';
  let idx = isDigit(c - 1) ? c - 1 : isDigit(c) ? c : -1;
  let exp: number;
  if (idx >= 0) exp = idx < dot ? dot - 1 - idx : -(idx - dot);
  else {
    const st = Number(el.getAttribute('step'));
    exp = st > 0 ? Math.floor(Math.log10(st)) : 0;
  }
  exp += Math.round(Math.log10(mult));
  const cur = s.trim() === '' || isNaN(Number(s)) ? 0 : Number(s);
  let next = cur + dir * Math.pow(10, exp);
  const min = el.getAttribute('min'), max = el.getAttribute('max');
  if (min !== null && min !== '' && next < Number(min)) next = Number(min);
  if (max !== null && max !== '' && next > Number(max)) next = Number(max);
  const dec = Math.max(decimals(s), -exp, 0);
  let out = next.toFixed(Math.min(dec, 12));
  if (Number(out) === 0) out = out.replace(/^-/, '');

  // caret keeps its distance from the decimal point
  const fromDot = c - dot;
  const place = (v: string) => {
    if (el.type !== 'text') el.type = 'text';
    const d = v.indexOf('.') < 0 ? v.length : v.indexOf('.');
    const p = Math.max(0, Math.min(v.length, d + fromDot));
    el.setSelectionRange(p, p);
  };
  setter.call(el, out);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  // The store re-renders later and React rewrites the value (caret jumps to the end), so keep
  // re-applying the caret for a short while, unless the user moved it or pressed another key.
  const token = (el as any)._ncTok = {};
  (el as any)._ncFrom = fromDot;
  const want = () => {
    const d = el.value.indexOf('.') < 0 ? el.value.length : el.value.indexOf('.');
    return Math.max(0, Math.min(el.value.length, d + fromDot));
  };
  place(el.value);
  let frames = 0;
  const tick = () => {
    if ((el as any)._ncTok !== token || document.activeElement !== el) return;
    if (el.type !== 'text') el.type = 'text'; // React re-asserts type="number" on re-render
    const p = want();
    if (el.selectionStart !== p || el.selectionEnd !== p) el.setSelectionRange(p, p);
    if (++frames < 12) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

const EDITING = 'data-num-edit';
interface Edit { value: string; tracker: PropertyDescriptor | undefined }

const editOf = (el: EventTarget | null): Edit | undefined => (el as any)?._ncEdit;

// While editing, React must neither see the draft nor overwrite it on re-render: writes to
// value are parked (they become what Esc restores) and writes to type are dropped (flipping
// back to "number" would wipe a half-typed draft like "-" or "1.").
function beginEdit(el: HTMLInputElement) {
  const st: Edit = { value: el.value, tracker: Object.getOwnPropertyDescriptor(el, 'value') };
  const get = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.get!;
  Object.defineProperty(el, 'value', { configurable: true, get: () => get.call(el), set: (v) => { st.value = String(v); } });
  Object.defineProperty(el, 'type', { configurable: true, get: () => 'text', set: () => {} });
  (el as any)._ncEdit = st;
  el.setAttribute(EDITING, '1');
}

/** leave edit mode; the field shows the app's current value again. Returns the draft. */
function endEdit(el: HTMLInputElement): string {
  const st = editOf(el)!;
  const draft = el.value;
  delete (el as any)._ncEdit;
  el.removeAttribute(EDITING);
  delete (el as any).type;
  if (st.tracker) Object.defineProperty(el, 'value', st.tracker); // React's own value tracker
  else delete (el as any).value;
  el.value = st.value;
  return draft;
}

/** hand the draft to the app; something that isn't a number reverts instead */
function commitEdit(el: HTMLInputElement) {
  const draft = endEdit(el).trim();
  if (!el.isConnected || (draft !== '' && !Number.isFinite(Number(draft))) || draft === el.value) return;
  setter.call(el, draft); // behind the tracker's back, so React sees a change
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function installEditMode() {
  // window capture, installed before the app mounts: these run ahead of React and the app's shortcuts
  window.addEventListener('beforeinput', (e) => {
    const el = e.target;
    if (e.isTrusted && isNum(el) && el.hasAttribute(SWAPPED) && !editOf(el)) beginEdit(el);
  }, true);
  const hide = (e: Event) => { if (e.isTrusted && editOf(e.target)) e.stopImmediatePropagation(); };
  window.addEventListener('input', hide, true);
  window.addEventListener('change', hide, true);
  window.addEventListener('keydown', (e) => {
    const el = e.target as HTMLInputElement;
    if (!editOf(el) || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Enter') commitEdit(el);
    else endEdit(el);
  }, true);
  // commit before a click elsewhere can change the selection and point this field at something else
  window.addEventListener('pointerdown', (e) => {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement && el !== e.target && editOf(el)) commitEdit(el);
  }, true);
}

export function installNumberCaret() {
  installEditMode();
  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (el instanceof HTMLInputElement && el.type === 'number') {
      el.setAttribute(SWAPPED, '1');
      el.type = 'text';
      el.inputMode = 'decimal';
      // React rewrites type="number" on every re-render; flip it back right away
      const mo = new MutationObserver(() => {
        if (el.hasAttribute(SWAPPED) && el.type !== 'text') {
          el.type = 'text';
          const f = (el as any)._ncFrom as number | undefined;
          if ((el as any)._ncTok && f !== undefined) {
            const d = el.value.indexOf('.') < 0 ? el.value.length : el.value.indexOf('.');
            const q = Math.max(0, Math.min(el.value.length, d + f));
            el.setSelectionRange(q, q);
          }
        }
      });
      mo.observe(el, { attributes: true, attributeFilter: ['type'] });
      (el as any)._ncMo = mo;
      const n = el.value.length;
      el.setSelectionRange(n, n);
    }
  });
  document.addEventListener('focusout', (e) => {
    const el = e.target;
    if (el instanceof HTMLInputElement && el.hasAttribute(SWAPPED)) {
      if (editOf(el)) {
        if (document.activeElement === el) return; // only the window lost focus: keep editing
        commitEdit(el);
      }
      el.removeAttribute(SWAPPED);
      (el as any)._ncMo?.disconnect();
      el.type = 'number';
    }
  });
  const cancel = (e: Event) => { if (e.target instanceof HTMLInputElement) (e.target as any)._ncTok = null; };
  document.addEventListener('mousedown', cancel, true);
  document.addEventListener('keydown', (e) => {
    const el = e.target;
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') cancel(e);
    if (!isNum(el) || !el.hasAttribute(SWAPPED) || e.metaKey || e.ctrlKey) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (editOf(el)) {
        // an arrow steps from the draft and applies at once
        const caret = el.selectionStart ?? el.value.length;
        setter.call(el, endEdit(el));
        el.setSelectionRange(caret, caret);
      }
      stepOnKey(el, e.key === 'ArrowUp' ? 1 : -1, e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
    } else if (e.key.length === 1 && !/[0-9.\-+eE]/.test(e.key)) {
      e.preventDefault();
    }
  }, true);
}
