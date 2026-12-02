'use strict';
/* Motion system ported from the Insider House dock: a damped spring drives a glass "lens" that stretches
   along its direction of travel, plus direction-aware page transitions, staggered entrances and count-ups.
   Everything runs in JS (rAF / Web Animations), so it keeps moving when the OS "remove animations" switch is on. */
const Motion = (() => {
  const DK = { el: null, blob: null, links: [], x: 0, v: 0, tx: 0, w: 0, raf: 0, last: 0, nav: 0, shown: false, drag: null, dragEnd: 0, placed: null };
  const off = () => !!(window.ST && ST.reduceMotion);
  const EASE = 'cubic-bezier(.2,.9,.3,1)';

  function init() {
    const d = DK.el = document.getElementById('nav'); if (!d || DK.blob) return;
    DK.blob = document.createElement('span'); DK.blob.className = 'dock-blob'; DK.blob.setAttribute('aria-hidden', 'true');
    d.prepend(DK.blob); DK.links = [...d.querySelectorAll('a')];
    if ('ResizeObserver' in window) new ResizeObserver(resize).observe(d);
    addEventListener('resize', resize);
    addEventListener('orientationchange', () => setTimeout(resize, 120));
    d.addEventListener('pointerdown', e => {
      if (e.button || !DK.w) return;
      DK.drag = { id: e.pointerId, x0: e.clientX, on: false };
      const a = e.target.closest('a'); if (a) a.classList.add('press');
    });
    d.addEventListener('pointermove', e => {
      const g = DK.drag; if (!g || g.id !== e.pointerId) return;
      if (!g.on && Math.abs(e.clientX - g.x0) > 8) {
        g.on = true; d.classList.add('scrub'); DK.links.forEach(a => a.classList.remove('press'));
        try { d.setPointerCapture(e.pointerId); } catch (_) { }
        if (!DK.shown) show(true);
      }
      if (g.on) { aim(leftFor(e.clientX)); hover(indexAt(e.clientX)); }
    });
    const end = (e, cancel) => {
      const g = DK.drag; if (!g || g.id !== e.pointerId) return;
      DK.drag = null; DK.links.forEach(a => a.classList.remove('press', 'hov')); d.classList.remove('scrub');
      if (!g.on) return;
      DK.dragEnd = Date.now();
      const a = DK.links[indexAt(e.clientX)];
      if (!cancel && a && +a.dataset.i !== DK.nav) a.click(); else place(false);
    };
    d.addEventListener('pointerup', e => end(e, false));
    d.addEventListener('pointercancel', e => end(e, true));
    d.addEventListener('click', e => { if (e.isTrusted && Date.now() - DK.dragEnd < 400) { e.preventDefault(); e.stopPropagation(); } }, true);
  }
  function geom() {
    const d = DK.el, r = d.getBoundingClientRect(), a0 = DK.links[0];
    if (!r.width || !a0) return null;
    const ar = a0.getBoundingClientRect();
    return { left: r.left + d.clientLeft, pad: ar.left - r.left - d.clientLeft, w: ar.width, n: DK.links.length };
  }
  function indexAt(cx) { const g = geom(); if (!g) return 0; return Math.max(0, Math.min(g.n - 1, Math.floor((cx - g.left - g.pad) / g.w))); }
  function leftFor(cx) { const g = geom(); if (!g) return 0; return Math.max(g.pad, Math.min(g.pad + g.w * (g.n - 1), cx - g.left - g.w / 2)); }
  function hover(i) { DK.links.forEach((a, j) => a.classList.toggle('hov', j === i)); }
  function show(on) { DK.shown = on; DK.blob.classList.toggle('off', !on); }
  function sync(i) { // call after the nav DOM is (re)built
    const d = document.getElementById('nav');
    if (DK.el !== d || !d.contains(DK.blob)) { DK.blob = null; DK.el = d; DK.shown = false; DK.placed = null; }
    init(); DK.links = [...d.querySelectorAll('a')]; if (!DK.blob) return;
    const first = DK.placed == null || !DK.shown; DK.nav = i; place(first);
  }
  function resize() { const g = geom(); if (!g || !DK.blob) return; if (Math.abs(g.w - DK.w) > .5 || DK.placed !== DK.nav) place(true); }
  function place(snap) {
    if (!DK.blob) return; const g = geom(); if (!g) return;
    DK.w = g.w; DK.blob.style.width = g.w + 'px'; DK.placed = DK.nav;
    const tx = g.pad + DK.nav * g.w;
    if (snap || off()) { cancelAnimationFrame(DK.raf); DK.raf = 0; DK.x = DK.tx = tx; DK.v = 0; paint(0); show(true); return; }
    show(true); aim(tx);
  }
  function aim(tx) { DK.tx = tx; if (off()) { DK.x = tx; DK.v = 0; paint(0); return; } if (!DK.raf) { DK.last = performance.now(); DK.raf = requestAnimationFrame(step); } }
  function step(now) {
    const K = 360, C = 26; // slightly under-damped: a small overshoot, then settle
    const dt = Math.min(.032, (now - DK.last) / 1000); DK.last = now;
    for (let s = 0; s < 4; s++) { const h = dt / 4, a = K * (DK.tx - DK.x) - C * DK.v; DK.v += a * h; DK.x += DK.v * h; }
    paint(DK.v);
    if (Math.abs(DK.tx - DK.x) < .3 && Math.abs(DK.v) < 8 && !(DK.drag && DK.drag.on)) { DK.x = DK.tx; DK.v = 0; paint(0); DK.raf = 0; return; }
    DK.raf = requestAnimationFrame(step);
  }
  function paint(v) { // stretch along travel, squash a touch vertically, lean toward the destination
    const st = Math.min(.4, Math.abs(v) / 4400), w = DK.w || 1, lean = Math.sign(v) * w * st * .22;
    DK.blob.style.transform = `translate3d(${(DK.x + lean).toFixed(2)}px,0,0) scale(${(1 + st).toFixed(4)},${(1 - st * .28).toFixed(4)})`;
  }

  /* page transition: slide + fade in the direction of travel */
  function pageIn(el, dir) {
    if (off() || !el.animate) return;
    el.getAnimations?.().forEach(a => a.cancel());
    el.animate([{ opacity: 0, transform: dir ? `translateX(${dir * 34}px)` : 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: EASE });
  }
  /* staggered entrances */
  function stagger(root) {
    if (off() || !root.animate) return;
    const els = [...root.querySelectorAll('.card, .pcard, .stat, .sec-h, .tabs, .chip, .viz-hero')].filter(e => !e.closest('#modal-root'));
    els.slice(0, 18).forEach((e, i) => e.animate([{ opacity: 0, transform: 'translateY(16px) scale(.985)' }, { opacity: 1, transform: 'none' }], { duration: 520, delay: 60 + i * 48, easing: EASE, fill: 'backwards' }));
  }
  /* smooth number count-ups for [data-cu] (value in PKR) */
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
  return { sync, pageIn, stagger, countUps, nudge: resize };
})();
