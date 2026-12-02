'use strict';
/* Dock motion is an exact port of The Insider House (WajeehK/congress-trades).
   Only the element lookup (getElementById('dock')) and the in-app reduce-motion flag (ST.reduceMotion) differ. */
/* ============ dock: floating glass bar with a springy selection blob ============ */
const DK = {el: null, blob: null, links: [], x: 0, v: 0, tx: 0, w: 0, raf: 0, last: 0, nav: 'home', shown: false,
  drag: null, dragEnd: 0, rm: {mq: matchMedia('(prefers-reduced-motion: reduce)'), get matches() { return this.mq.matches || !!(window.ST && ST.reduceMotion); }}};
function dockInit() {
  const d = DK.el = document.getElementById('dock'); if (!d || DK.blob) return;
  DK.blob = document.createElement('span'); DK.blob.className = 'dock-blob'; DK.blob.setAttribute('aria-hidden', 'true');
  d.prepend(DK.blob); DK.links = [...d.querySelectorAll('a')];
  if ('ResizeObserver' in window) new ResizeObserver(dockResize).observe(d);
  addEventListener('resize', dockResize);
  addEventListener('orientationchange', () => setTimeout(dockResize, 120));
  d.addEventListener('pointerdown', e => {
    if (e.button || !DK.w) return;
    DK.drag = {id: e.pointerId, x0: e.clientX, on: false};
    const a = e.target.closest('a'); if (a) a.classList.add('press');
  });
  d.addEventListener('pointermove', e => {
    const g = DK.drag; if (!g || g.id !== e.pointerId) return;
    if (!g.on && Math.abs(e.clientX - g.x0) > 8) {
      g.on = true; d.classList.add('scrub'); DK.links.forEach(a => a.classList.remove('press'));
      try { d.setPointerCapture(e.pointerId); } catch (_) {}
      if (!DK.shown) dockShow(true);
    }
    if (g.on) { dockAim(dockLeftFor(e.clientX)); dockHover(dockIndexAt(e.clientX)); }
  });
  const end = (e, cancel) => {
    const g = DK.drag; if (!g || g.id !== e.pointerId) return;
    DK.drag = null; DK.links.forEach(a => a.classList.remove('press', 'hov')); d.classList.remove('scrub');
    if (!g.on) return;
    DK.dragEnd = Date.now();
    const a = DK.links[dockIndexAt(e.clientX)];
    if (!cancel && a && a.dataset.v !== DK.nav) a.click(); else dockPlace(false);
  };
  d.addEventListener('pointerup', e => end(e, false));
  d.addEventListener('pointercancel', e => end(e, true));
  // a trusted click straight after a scrub would double-navigate; the scrub already chose the tab
  d.addEventListener('click', e => { if (e.isTrusted && Date.now() - DK.dragEnd < 400) { e.preventDefault(); e.stopPropagation(); } }, true);
}
function dockGeom() {
  const d = DK.el, r = d.getBoundingClientRect(), a0 = DK.links[0];
  if (!r.width || !a0) return null;
  const ar = a0.getBoundingClientRect();
  return {left: r.left + d.clientLeft, pad: ar.left - r.left - d.clientLeft, w: ar.width, n: DK.links.length};
}
function dockIndexAt(cx) {
  const g = dockGeom(); if (!g) return 0;
  return Math.max(0, Math.min(g.n - 1, Math.floor((cx - g.left - g.pad) / g.w)));
}
function dockLeftFor(cx) {
  const g = dockGeom(); if (!g) return 0;
  return Math.max(g.pad, Math.min(g.pad + g.w * (g.n - 1), cx - g.left - g.w / 2));
}
function dockHover(i) { DK.links.forEach((a, j) => a.classList.toggle('hov', j === i)); }
function dockShow(on) { DK.shown = on; DK.blob.classList.toggle('off', !on); }
function dockSync(nav) {
  dockInit(); if (!DK.blob) return;
  const was = DK.nav; DK.nav = nav;
  dockPlace(was == null || !DK.shown);
}
function dockResize() {  // only re-place when the geometry really changed (or the tab changed while the bar was hidden)
  const g = dockGeom(); if (!g) return;
  if (Math.abs(g.w - DK.w) > 0.5 || DK.placed !== DK.nav) dockPlace(true);
}
function dockPlace(snap) {
  if (!DK.blob) return;
  const g = dockGeom(); if (!g) return;  // hidden (desktop or politician page): re-placed by the ResizeObserver
  DK.w = g.w; DK.blob.style.width = g.w + 'px'; DK.placed = DK.nav;
  const i = DK.links.findIndex(a => a.dataset.v === DK.nav);
  if (i < 0) { dockShow(false); return; }
  const tx = g.pad + i * g.w;
  if (snap || DK.rm.matches) {
    if (DK.rm.matches && !snap && DK.shown && Math.abs(tx - DK.x) > 1) {  // reduced motion: fade out, move, fade in
      DK.blob.classList.add('off'); setTimeout(() => { DK.x = DK.tx = tx; DK.v = 0; dockPaint(0); DK.blob.classList.remove('off'); }, 140);
      return;
    }
    cancelAnimationFrame(DK.raf); DK.raf = 0; DK.x = DK.tx = tx; DK.v = 0; dockPaint(0); dockShow(true); return;
  }
  dockShow(true); dockAim(tx);
}
function dockAim(tx) {
  DK.tx = tx;
  if (DK.rm.matches) { DK.x = tx; DK.v = 0; dockPaint(0); return; }
  if (!DK.raf) { DK.last = performance.now(); DK.raf = requestAnimationFrame(dockStep); }
}
function dockStep(now) {
  // damped spring (slightly under-damped: a small overshoot, then settle)
  const K = 360, C = 26;
  let dt = Math.min(0.032, (now - DK.last) / 1000); DK.last = now;
  for (let s = 0; s < 4; s++) {  // sub-steps keep it stable on slow frames
    const h = dt / 4, a = K * (DK.tx - DK.x) - C * DK.v;
    DK.v += a * h; DK.x += DK.v * h;
  }
  dockPaint(DK.v);
  if (Math.abs(DK.tx - DK.x) < 0.3 && Math.abs(DK.v) < 8 && !(DK.drag && DK.drag.on)) {
    DK.x = DK.tx; DK.v = 0; dockPaint(0); DK.raf = 0; return;
  }
  DK.raf = requestAnimationFrame(dockStep);
}
function dockPaint(v) {
  // stretch along the direction of travel (liquid feel), squash a touch vertically; lean toward the destination
  const st = Math.min(0.4, Math.abs(v) / 4400), w = DK.w || 1;
  const lean = Math.sign(v) * w * st * 0.22;
  DK.blob.style.transform = `translate3d(${(DK.x + lean).toFixed(2)}px,0,0) scale(${(1 + st).toFixed(4)},${(1 - st * 0.28).toFixed(4)})`;
}


/* page transition / stagger / count-ups */
const off = () => !!(window.ST && ST.reduceMotion);
const EASE = 'cubic-bezier(.2,.9,.3,1)';
function pageIn(el, dir) { /* kept as a no-op-safe helper; render uses cross() */ if (off() || !el?.animate) return; }
/* Crossfade/slide: new pane is already in the DOM (visible underneath). Old pane
   fades/slides out, new slides in. Interruptible — cancel() + onDone. Never blanks. */
function cross(prev, next, dir, onDone) {
  const done = () => { try { onDone && onDone(); } catch (e) {} };
  if (off() || !next?.animate) { if (prev) prev.remove(); done(); return { cancel() {} }; }
  const d = dir || 0, dur = 240, ease = EASE;
  const fromX = d ? d * 22 : 0, toX = d ? -d * 16 : 0;
  next.getAnimations?.().forEach(a => a.cancel());
  prev?.getAnimations?.().forEach(a => a.cancel());
  if (prev) prev.classList.add('is-leaving');
  // Incoming pane stays fully opaque so the old page never uncovers a blank.
  const a2 = next.animate(
    [{ transform: fromX ? `translateX(${fromX}px)` : 'translateY(8px)' }, { transform: 'none' }],
    { duration: dur, easing: ease, fill: 'forwards' });
  const a1 = prev && prev.animate
    ? prev.animate(
      [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${toX}px)` }],
      { duration: dur, easing: ease, fill: 'forwards' })
    : null;
  let finished = false, cancelled = false;
  const finish = () => {
    if (finished) return; finished = true;
    a1?.cancel(); a2.cancel();
    next.style.opacity = ''; next.style.transform = '';
    if (!cancelled) done();
  };
  (a2.finished ? a2.finished : Promise.resolve()).then(finish).catch(finish);
  return { cancel() { cancelled = true; finish(); } };
}
function stagger(root) {
  if (off() || !root.animate) return;
  const els = [...root.querySelectorAll('.card, .pcard, .stat, .sec-h, .tabs, .chip, .viz-hero')].filter(e => !e.closest('#modal-root'));
  els.slice(0, 18).forEach((e, i) => e.animate([{ transform: 'translateY(10px)' }, { transform: 'none' }], { duration: 400, delay: i * 28, easing: EASE, fill: 'none' }));
}
function countUps(root) {
  const els = [...root.querySelectorAll('[data-cu]')];
  if (off() || !els.length) return;
  const t0 = performance.now(), dur = 900;
  const items = els.map(el => ({ el, v: +el.dataset.cu, opt: { sign: el.dataset.cs === '1', full: el.dataset.cf === '1' }, final: el.textContent }));
  const ease = t => t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
  const tick = now => {
    const t = Math.min(1, (now - t0) / dur), k = ease(t);
    items.forEach(it => { if (!it.el.isConnected) return; it.el.textContent = t >= 1 ? it.final : money(it.v * k, it.opt); });
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
const Motion = { sync: dockSync, pageIn, cross, stagger, countUps, nudge: dockResize };
window.Motion = Motion;
