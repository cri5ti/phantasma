// A two-finger swipe sideways on a trackpad is the browser's back / forward gesture, and it fires easily while panning
// the timeline or a board — losing the page (and unsaved state) with it. `overscroll-behavior: none` on the root stops
// it in Chrome (styles.css); this covers browsers that ignore that (Safari): a sideways wheel that nothing on the page
// can scroll is cancelled. Anything that does scroll sideways (a timeline, a list) and every handler that already
// took the event (pan, zoom) is left alone.

/** can something between `el` and the page scroll sideways in the direction of dx? */
function scrollsSideways(el: Element | null, dx: number): boolean {
  for (; el && el !== document.documentElement; el = el.parentElement) {
    const s = getComputedStyle(el);
    if (!/(auto|scroll)/.test(s.overflowX) || el.scrollWidth <= el.clientWidth + 1) continue;
    if (dx < 0 ? el.scrollLeft > 0 : el.scrollLeft < el.scrollWidth - el.clientWidth - 1) return true;
  }
  return false;
}

export function installNoSwipeNav() {
  window.addEventListener('wheel', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey) return;
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || !e.deltaX) return;
    if (!scrollsSideways(e.target as Element | null, e.deltaX)) e.preventDefault();
  }, { passive: false });
}
