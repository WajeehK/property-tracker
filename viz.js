'use strict';
/* Isometric low-poly property dioramas (Three.js, bundled locally). One live WebGL context for the hero;
   card thumbnails are rendered once through a shared offscreen renderer and cached as posters. */
const Viz = (() => {
  const ACC = 0x2fe3a0, TXC = {};
  let hero = null, raf = 0, shared = null;
  const ok = () => typeof THREE !== 'undefined';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

  /* ---- procedural textures (cached for the session) ---- */
  function tex(name, size, draw) {
    if (TXC[name]) return TXC[name];
    const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'), size, rng(name.length * 977));
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return TXC[name] = t;
  }
  const T = {
    grass: () => tex('grass', 256, (x, s, r) => {
      x.fillStyle = '#3b7c3b'; x.fillRect(0, 0, s, s);
      for (let i = 0; i < 14; i++) { const g = x.createRadialGradient(r() * s, r() * s, 2, r() * s, r() * s, 60); g.addColorStop(0, 'rgba(120,190,90,.16)'); g.addColorStop(1, 'rgba(120,190,90,0)'); x.fillStyle = g; x.fillRect(0, 0, s, s); }
      const pal = ['#2d6a31', '#3f8a42', '#4c9b4d', '#336f36', '#58a850'];
      for (let i = 0; i < 2600; i++) { const px = r() * s, py = r() * s, l = 3 + r() * 7; x.strokeStyle = pal[(r() * pal.length) | 0]; x.lineWidth = 1; x.beginPath(); x.moveTo(px, py); x.lineTo(px + (r() - .5) * 3, py - l); x.stroke(); }
    }),
    dirt: () => tex('dirt', 128, (x, s, r) => { x.fillStyle = '#6d5744'; x.fillRect(0, 0, s, s); for (let i = 0; i < 900; i++) { x.fillStyle = `rgba(${r() < .5 ? '40,30,20' : '150,125,100'},${.12 + r() * .18})`; x.fillRect(r() * s, r() * s, 1 + r() * 3, 1 + r() * 3); } }),
    asphalt: () => tex('asphalt', 128, (x, s, r) => { x.fillStyle = '#2b2d31'; x.fillRect(0, 0, s, s); for (let i = 0; i < 1200; i++) { x.fillStyle = `rgba(${r() < .5 ? '0,0,0' : '120,125,135'},${.15 + r() * .2})`; x.fillRect(r() * s, r() * s, 1 + r() * 2, 1 + r() * 2); } }),
    plaster: () => tex('plaster', 128, (x, s, r) => { x.fillStyle = '#ece5d6'; x.fillRect(0, 0, s, s); for (let i = 0; i < 700; i++) { x.fillStyle = `rgba(${r() < .5 ? '90,80,60' : '255,255,255'},${.05 + r() * .08})`; x.fillRect(r() * s, r() * s, 1 + r() * 3, 1 + r() * 2); } }),
    paving: () => tex('paving', 128, (x, s) => { x.fillStyle = '#b9b2a4'; x.fillRect(0, 0, s, s); x.strokeStyle = 'rgba(60,55,45,.55)'; x.lineWidth = 2; for (let i = 0; i <= s; i += 32) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, s); x.moveTo(0, i); x.lineTo(s, i); x.stroke(); } }),
    crop: () => tex('crop', 128, (x, s, r) => { x.fillStyle = '#4a3a2a'; x.fillRect(0, 0, s, s); for (let i = 0; i < s; i += 16) { x.fillStyle = '#5aa63f'; x.fillRect(i + 2, 0, 9, s); x.fillStyle = '#7bc454'; for (let j = 0; j < 40; j++) x.fillRect(i + 2 + r() * 8, r() * s, 2, 2); } }),
    soil: () => tex('soil', 128, (x, s, r) => { x.fillStyle = '#6a4a30'; x.fillRect(0, 0, s, s); for (let i = 0; i < s; i += 12) { x.fillStyle = 'rgba(30,18,8,.45)'; x.fillRect(i, 0, 4, s); x.fillStyle = 'rgba(190,150,110,.2)'; x.fillRect(i + 5, 0, 2, s); } }),
    glow: () => tex('glow', 128, (x, s) => { const g = x.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s / 2); g.addColorStop(0, 'rgba(47,227,160,.22)'); g.addColorStop(1, 'rgba(47,227,160,0)'); x.fillStyle = g; x.fillRect(0, 0, s, s); })
  };
  const repeated = (t, rx, ry) => { const c = (typeof t === 'function' ? t() : t).clone(); c.userData.clone = true; c.needsUpdate = true; c.repeat.set(Math.max(1, rx), Math.max(1, ry)); return c; };

  const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: .8, metalness: .02, ...o });
  const tmat = (t, rx, ry, o = {}) => new THREE.MeshStandardMaterial({ map: repeated(t, rx, ry), roughness: .9, metalness: 0, ...o });
  const glass = () => mat(0x8fb3d9, { roughness: .15, metalness: .3, emissive: 0x1b3550, emissiveIntensity: .5 });
  const box = (g, w, h, d, m, x, y0, z, shadow = true) => { const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); mesh.position.set(x, y0 + h / 2, z); mesh.castShadow = shadow; mesh.receiveShadow = true; g.add(mesh); return mesh; };
  const cyl = (g, r, h, m, x, y0, z, seg = 10) => { const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m); mesh.position.set(x, y0 + h / 2, z); mesh.castShadow = mesh.receiveShadow = true; g.add(mesh); return mesh; };
  const tree = (g, x, z, s = 1) => {
    cyl(g, .45 * s, 3 * s, mat(0x5b3d24), x, 0, z, 6);
    [[3.4, 4], [2.6, 3.6], [1.8, 3]].forEach(([r, h], i) => { const c = new THREE.Mesh(new THREE.ConeGeometry(r * s, h * s, 7), mat([0x2c6e36, 0x347d3e, 0x3d8c47][i], { flatShading: true })); c.position.set(x, (2.2 + i * 2.3) * s, z); c.castShadow = true; g.add(c); });
  };
  const car = (g, x, z, rot, color) => {
    const c = new THREE.Group(); box(c, 6.5, 1.6, 3, mat(color, { roughness: .4, metalness: .3 }), 0, 1, 0); box(c, 3.4, 1.4, 2.7, glass(), -.2, 2.6, 0);
    [[-2, 1.6], [2, 1.6], [-2, -1.6], [2, -1.6]].forEach(([wx, wz]) => { const w = cyl(c, .7, .5, mat(0x111111), wx, .1, wz, 10); w.rotation.x = Math.PI / 2; w.position.y = .7; });
    c.position.set(x, 0, z); c.rotation.y = rot; g.add(c);
  };
  function slab(g, w, d, topTex, rx = w / 14, rz = d / 14, cx = 0, cz = 0) {
    const side = mat(0x14161a, { roughness: .6 });
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 1.4, d), [side, side, tmat(topTex, rx, rz), side, side, side]);
    m.position.set(cx, -.7, cz); m.receiveShadow = true; m.castShadow = true; g.add(m); return m;
  }
  function sprite(text, h) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 128; const x = c.getContext('2d');
    x.fillStyle = 'rgba(6,10,9,.82)'; x.beginPath(); if (x.roundRect) x.roundRect(8, 16, 496, 96, 30); else x.rect(8, 16, 496, 96); x.fill();
    x.strokeStyle = 'rgba(47,227,160,.65)'; x.lineWidth = 3; x.stroke();
    x.fillStyle = '#e9fff6'; x.font = '600 56px Outfit, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 256, 66);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthTest: false }));
    s.scale.set(h * 4, h, 1); s.renderOrder = 20; s.userData.own = t; return s;
  }
  const dimLine = (g, x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0), m = new THREE.MeshBasicMaterial({ color: ACC });
    const l = new THREE.Mesh(new THREE.BoxGeometry(len, .22, .22), m); l.position.set((x0 + x1) / 2, .5, (z0 + z1) / 2); l.rotation.y = -Math.atan2(z1 - z0, x1 - x0); g.add(l);
    [[x0, z0], [x1, z1]].forEach(([x, z]) => { const t = new THREE.Mesh(new THREE.BoxGeometry(.22, .22, 2.6), m); t.position.set(x, .5, z); t.rotation.y = -Math.atan2(z1 - z0, x1 - x0); g.add(t); });
  };

  /* ---- models ---- */
  function buildPlot(o) {
    const w = clamp(+o.w || 35, 12, 500), d = clamp(+o.d || 65, 12, 700), g = new THREE.Group();
    const t = .8, wallH = 5.5, margin = clamp(Math.min(w, d) * .22, 8, 22), foot = 5, roadW = clamp(w * .75, 22, 36);
    const sx = w + margin * 2, zMin = -(d / 2 + margin), zMax = d / 2 + t + foot + roadW + 3, sz = zMax - zMin;
    slab(g, sx, sz, T.dirt, sx / 16, sz / 16, 0, (zMin + zMax) / 2);
    box(g, w, .18, d, tmat(T.grass(), w / 10, d / 10), 0, 0, 0, false);
    const wm = () => tmat(T.plaster(), 6, 1), cap = mat(0xf6f0e2);
    const wall = (len, x, z, alongX) => { box(g, alongX ? len : t, wallH, alongX ? t : len, wm(), x, 0, z); box(g, alongX ? len + .3 : t + .5, .5, alongX ? t + .5 : len + .3, cap, x, wallH, z); };
    wall(w + t * 2, 0, -d / 2 - t / 2, true);
    wall(d, -w / 2 - t / 2, 0, false); wall(d, w / 2 + t / 2, 0, false);
    const gate = clamp(w * .4, 9, 16), seg = (w + t * 2 - gate) / 2;
    wall(seg, -(gate / 2 + seg / 2), d / 2 + t / 2, true); wall(seg, gate / 2 + seg / 2, d / 2 + t / 2, true);
    [[-w / 2 - t / 2, -d / 2 - t / 2], [w / 2 + t / 2, -d / 2 - t / 2], [-gate / 2, d / 2 + t / 2], [gate / 2, d / 2 + t / 2], [-w / 2 - t / 2, d / 2 + t / 2], [w / 2 + t / 2, d / 2 + t / 2]].forEach(([x, z]) => { box(g, t * 1.7, wallH + 1, t * 1.7, mat(0xddd5c3), x, 0, z); box(g, t * 2, .5, t * 2, cap, x, wallH + 1, z); });
    const gm = mat(0x23262c, { roughness: .5, metalness: .4 }); box(g, gate / 2 - .3, wallH * .8, .25, gm, -gate / 4, 0, d / 2 + t / 2); box(g, gate / 2 - .3, wallH * .8, .25, gm, gate / 4, 0, d / 2 + t / 2);
    box(g, gate * .62, .24, d * .28, tmat(T.paving(), 3, 6), 0, 0, d / 2 - d * .14, false);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx_, sz_]) => { const px = sx_ * (w / 2 - 1.6), pz = sz_ * (d / 2 - 1.6); cyl(g, .35, 2.2, mat(0xe8e0cf), px, 0, pz, 6); const tip = new THREE.Mesh(new THREE.SphereGeometry(.55, 10, 8), new THREE.MeshBasicMaterial({ color: ACC })); tip.position.set(px, 2.4, pz); g.add(tip); });
    const fz = d / 2 + t + foot / 2; box(g, sx, .4, foot, mat(0x8e9196), 0, 0, fz); box(g, sx, .6, .6, mat(0xb6b9bd), 0, 0, d / 2 + t + foot + .3);
    const rz = d / 2 + t + foot + .6 + roadW / 2; box(g, sx, .25, roadW, tmat(T.asphalt(), sx / 18, roadW / 18), 0, 0, rz, false);
    const line = mat(0xf1e4a8), edge = mat(0xf3f3f3);
    for (let x = -sx / 2 + 3; x < sx / 2 - 3; x += 9) box(g, 4.5, .08, .5, line, x, .25, rz, false);
    box(g, sx, .08, .35, edge, 0, .25, rz - roadW / 2 + 1.2, false); box(g, sx, .08, .35, edge, 0, .25, rz + roadW / 2 - 1.2, false);
    tree(g, -(w / 2 + margin * .55), -d * .25, 1); tree(g, w / 2 + margin * .55, d * .1, .9); tree(g, -(w / 2 + margin * .55), d * .3, .8);
    const off = t + 3, lh = clamp(Math.min(w, d) * .2, 5.5, 11), fmt = n => (Math.round(n * 10) / 10) + ' ft';
    dimLine(g, -w / 2, -d / 2 - off, w / 2, -d / 2 - off); dimLine(g, -w / 2 - off, -d / 2, -w / 2 - off, d / 2);
    const lw = sprite(fmt(w), lh); lw.position.set(0, 3.2, -d / 2 - off); g.add(lw);
    const ld = sprite(fmt(d), lh); ld.position.set(-w / 2 - off, 3.2, 0); g.add(ld);
    const lr = sprite('Road · ' + (o.road || 'S'), lh * .85); lr.position.set(0, 4, rz); g.add(lr);
    if (o.area) { const la = sprite(o.area, lh * .95); la.position.set(0, 4.5, -d * .12); g.add(la); }
    g.userData.road = (o.road || 'S').toUpperCase();
    return g;
  }
  function houseBlocks(g, y = 0) {
    const cream = () => tmat(T.plaster(), 3, 2), dark = mat(0x1d1d20, { roughness: .5 }), wood = mat(0xb9824a, { roughness: .6 });
    const B = (gg, w, h, d, m, x, y0, z, sh) => box(gg, w, h, d, m, x, y0 + y, z, sh);
    B(g, 30, 10, 22, cream(), -3, 0, -6); B(g, 31, .8, 23, dark, -3, 10, -6);
    B(g, 19, 9, 16, cream(), 3, 10.8, -8); const roof = B(g, 21, .9, 18, dark, 3, 19.8, -8); roof.rotation.z = -.08;
    B(g, 4, 10, .5, wood, 7.5, 0, 5.2); B(g, 2.4, 7, .3, mat(0x15151a), 7.5, 0, 5.5);
    B(g, 11, 6.5, .4, glass(), -9, 1.6, 5.1); B(g, 11.4, .4, .5, dark, -9, 8.2, 5.1); B(g, 11.4, .4, .5, dark, -9, 1.4, 5.1);
    B(g, 9, 5, .4, glass(), -2, 12.5, .3); B(g, 5, 4.5, .4, glass(), 12, 12.5, .3);
    B(g, 5, 5, .4, glass(), 13.2, 2.5, 5.1); B(g, 9, .5, 5, mat(0xf6f0e2), 6, 10, 5.4);
  }
  function buildHouse() {
    const g = new THREE.Group(); slab(g, 70, 74, T.grass, 5, 5); houseBlocks(g);
    box(g, 6, .4, 7, tmat(T.paving(), 2, 3), 20, 0, 18, false); box(g, 5, .3, 22, tmat(T.paving(), 2, 6), 7.5, 0, 17, false);
    const h = mat(0x2f6b33, { roughness: 1 }); box(g, 22, 2, 2, h, -12, 0, 12); box(g, 2, 2, 12, h, -23, 0, 18);
    for (let x = -32; x <= 32; x += 8) box(g, 1, 3.4, 1, mat(0xddd5c3), x, 0, 34);
    tree(g, -26, -22, 1.2); tree(g, 26, -24, 1.1); tree(g, -28, 14, .9);
    return g;
  }
  function buildFlat() {
    const g = new THREE.Group(), cream = () => tmat(T.plaster(), 4, 8), band = mat(0xcfc8b8);
    slab(g, 84, 72, T.paving, 6, 5);
    box(g, 34, 44, 22, cream(), 0, 0, -8);
    for (let f = 0; f < 10; f++) {
      const y = 3 + f * 4.1; box(g, 35, .5, 23, band, 0, y + 2.6, -8, false);
      for (let c = -1; c <= 1; c++) { box(g, 6.5, 2.4, .35, glass(), c * 10, y, 3.15); box(g, 6.5, 2.4, .35, glass(), c * 10, y, -19.15); }
      box(g, 28, .35, 3, band, 0, y - .1, 4.8, false); box(g, 28, 1.3, .25, mat(0x2a2d33, { transparent: true, opacity: .55 }), 0, y + .2, 6.2, false);
    }
    box(g, 36, 1.4, 24, mat(0x2a2d33), 0, 44, -8); box(g, 8, 4, 8, mat(0xcfc8b8), -9, 45.4, -8); cyl(g, 3, 5, mat(0x7a8088), 9, 45.4, -10, 14);
    box(g, 9, .5, 6, mat(0x2fe3a0, { emissive: 0x0a6a4a, emissiveIntensity: .6 }), 0, 6.5, 6.5); box(g, 6, 6, .4, glass(), 0, 0, 3.2);
    box(g, 52, .05, 18, tmat(T.asphalt(), 4, 1.5), 0, 0, 25, false);
    [[-14, 22, 0xc23b3b], [-4, 26, 0xe8e8ea], [10, 22, 0x2f5fa8], [20, 26, 0x1d1d20]].forEach(([x, z, c], i) => car(g, x, z, i % 2 ? Math.PI / 2 : -Math.PI / 2, c));
    tree(g, -34, -24, 1.2); tree(g, 34, -26, 1.2); tree(g, -36, 8, 1); tree(g, 36, 10, 1);
    return g;
  }
  function buildShop() {
    const g = new THREE.Group();
    slab(g, 82, 70, T.paving, 6, 5);
    box(g, 38, 24, 24, tmat(T.plaster(), 4, 3), 0, 0, -8); box(g, 39, 1.2, 25, mat(0x2a2d33), 0, 24, -8);
    for (let i = 0; i < 2; i++) { const x = i ? 9.5 : -9.5; box(g, 15, 8, .4, glass(), x, 1.2, 4.2); box(g, 15.6, .5, .6, mat(0x1d1d20), x, 9.2, 4.3); box(g, 3, 8, .4, mat(0x1d1d20), x + (i ? 5.6 : -5.6), 1.2, 4.3);
      for (let s = 0; s < 8; s++) { const a = box(g, 1.9, .3, 6, mat(s % 2 ? 0xf2efe8 : (i ? 0x2a6f5a : 0xa63a3a)), x - 7 + s * 1.95 + .95, 8.6, 6.8); a.rotation.x = -.22; } }
    box(g, 30, 3.2, .5, mat(0x0d1a16, { emissive: 0x0a4a34, emissiveIntensity: .8 }), 0, 12.2, 4.3); box(g, 28.5, .35, .6, new THREE.MeshBasicMaterial({ color: ACC }), 0, 12.4, 4.35);
    for (let c = -2; c <= 2; c++) { box(g, 4.4, 4.2, .35, glass(), c * 7.2, 16.5, 4.2); box(g, 4.4, 4.2, .35, glass(), c * 7.2, 16.5, -20.2); }
    box(g, 50, .05, 20, tmat(T.asphalt(), 4, 1.6), 0, 0, 25, false); for (let x = -22; x < 22; x += 9) box(g, 4.5, .06, .5, mat(0xf1e4a8), x, .08, 25, false);
    car(g, -16, 19, Math.PI / 2, 0xe3b341); car(g, 12, 31, -Math.PI / 2, 0x2f5fa8);
    box(g, 50, .4, 5, mat(0x8e9196), 0, 0, 10, false); tree(g, -34, 8, 1); tree(g, 34, 8, 1); tree(g, 34, -24, 1.1);
    return g;
  }
  function buildAgri() {
    const g = new THREE.Group();
    slab(g, 130, 96, T.dirt, 10, 7);
    box(g, 62, .2, 50, tmat(T.crop(), 8, 6), -30, 0, -14, false); box(g, 52, .2, 40, tmat(T.soil(), 5, 4), 32, 0, -18, false);
    const water = mat(0x3d86c6, { roughness: .1, metalness: .2, transparent: true, opacity: .9, emissive: 0x0e2b4c, emissiveIntensity: .4 });
    box(g, 118, .35, 3.4, water, 0, 0, 14, false); box(g, 118, .5, .8, mat(0x6b5b48), 0, 0, 12, false); box(g, 118, .5, .8, mat(0x6b5b48), 0, 0, 16, false);
    box(g, 18, 9, 14, mat(0xa9552e), 44, 0, 28); const r = new THREE.Mesh(new THREE.ConeGeometry(13.5, 7, 4), mat(0x6b2e1a, { flatShading: true })); r.rotation.y = Math.PI / 4; r.scale.set(1, 1, .8); r.position.set(44, 12.5, 28); r.castShadow = true; g.add(r);
    box(g, 4, 2.4, .3, mat(0x2a1a10), 44, 0, 35.2); box(g, 6, 5, 6, mat(0xcfc8b8), -52, 0, 28); box(g, 7, .6, 7, mat(0x4a4f57), -52, 5, 28); cyl(g, .5, 7, mat(0x7a8088), -48, 0, 28, 8);
    box(g, 118, .1, 7, tmat(T.paving(), 12, 1), 0, 0, 36, false);
    for (let x = -62; x <= 62; x += 8) { box(g, .6, 3, .6, mat(0x6b4b2a), x, 0, -45); box(g, .6, 3, .6, mat(0x6b4b2a), x, 0, 44.5); }
    for (let z = -44; z <= 44; z += 8) { box(g, .6, 3, .6, mat(0x6b4b2a), -62.5, 0, z); box(g, .6, 3, .6, mat(0x6b4b2a), 62.5, 0, z); }
    for (let i = 0; i < 7; i++) tree(g, -56 + i * 9, 24, .9 + (i % 3) * .1);
    tree(g, 58, 4, 1.3); tree(g, 58, -34, 1.2);
    return g;
  }
  function buildSample() {
    const g = new THREE.Group(), base = new THREE.Mesh(new THREE.CylinderGeometry(32, 33, 1.6, 64), mat(0x0b0d10, { roughness: .25, metalness: .6 }));
    base.position.y = -.8; base.receiveShadow = true; base.castShadow = true; g.add(base);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(32.6, .22, 8, 96), new THREE.MeshBasicMaterial({ color: ACC })); ring.rotation.x = Math.PI / 2; ring.position.y = .02; g.add(ring);
    const top = new THREE.Mesh(new THREE.CircleGeometry(32, 64), tmat(T.paving(), 7, 7, { color: 0x6c6f73 })); top.rotation.x = -Math.PI / 2; top.position.y = .03; top.receiveShadow = true; g.add(top);
    const hb = new THREE.Group(); houseBlocks(hb, .04); g.add(hb); hb.position.set(-1, 0, 3);
    tree(g, 22, -14, 1.05); tree(g, -24, 12, .9); tree(g, 25, 8, .8);
    return g;
  }
  const build = (type, o) => type === 'sample' ? buildSample() : type === 'plot' ? buildPlot(o) : type === 'flat' ? buildFlat() : type === 'shop' ? buildShop() : type === 'agri' ? buildAgri() : buildHouse();

  /* ---- scene, camera, lights ---- */
  function lights(scene, R, shadows) {
    scene.add(new THREE.HemisphereLight(0xdfeaff, 0x1c2418, 1.1));
    const sun = new THREE.DirectionalLight(0xfff0d6, 2.1); sun.position.set(R * 1.2, R * 1.7, R * .8); scene.add(sun);
    if (shadows) { sun.castShadow = true; sun.shadow.mapSize.set(1536, 1536); const s = sun.shadow.camera; s.left = s.bottom = -R * 1.15; s.right = s.top = R * 1.15; s.near = R * .2; s.far = R * 5; sun.shadow.bias = -.0006; sun.shadow.radius = 4; }
    const rim = new THREE.DirectionalLight(0x2fe3a0, .5); rim.position.set(-R, R * .6, -R); scene.add(rim);
  }
  function compose(type, o, shadows) {
    const scene = new THREE.Scene(), group = build(type, o);
    const box3 = new THREE.Box3().setFromObject(group), c = box3.getCenter(new THREE.Vector3()), sph = box3.getBoundingSphere(new THREE.Sphere());
    group.position.set(-c.x, 0, -c.z); const R = Math.max(30, sph.radius);
    const pivot = new THREE.Group(); pivot.add(group); scene.add(pivot);
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(R * 3.2, R * 3.2), new THREE.MeshBasicMaterial({ map: T.glow(), transparent: true, depthWrite: false }));
    glow.rotation.x = -Math.PI / 2; glow.position.y = -1.6; scene.add(glow);
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(R * 4, R * 4), new THREE.ShadowMaterial({ opacity: .5 })); sh.rotation.x = -Math.PI / 2; sh.position.y = -1.5; sh.receiveShadow = true; if (shadows) scene.add(sh);
    lights(scene, R, shadows);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, R * 12), az = Math.PI / 4, el = .56, dist = R * 5;
    cam.position.set(dist * Math.cos(el) * Math.sin(az), dist * Math.sin(el), dist * Math.cos(el) * Math.cos(az)); cam.lookAt(0, R * .06, 0);
    return { scene, group, pivot, cam, R };
  }
  function frame(cam, R, aspect) { const h = R * (aspect < 1 ? 1.02 / aspect : 1.02) * .94; cam.left = -h * Math.max(aspect, 1); cam.right = h * Math.max(aspect, 1); cam.top = h; cam.bottom = -h; cam.updateProjectionMatrix(); }
  function disposeScene(scene) {
    scene.traverse(o => {
      o.geometry?.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { m.dispose(); if (m.map && m.map.userData?.clone) m.map.dispose(); });
      o.userData?.own?.dispose?.(); if (o.material?.map && o.userData?.own) o.material.map.dispose();
    });
  }
  const optsOf = el => ({ w: +el.dataset.w || 0, d: +el.dataset.d || 0, road: el.dataset.road || 'S', area: el.dataset.area || '' });

  /* ---- card posters (one shared offscreen renderer) ---- */
  const posters = {};
  function poster(el) {
    const type = el.dataset.viz || 'house', o = optsOf(el), key = [type, o.w, o.d, o.road].join('|');
    if (!posters[key]) {
      try {
        if (!shared) { const c = document.createElement('canvas'); c.width = c.height = 200; shared = new THREE.WebGLRenderer({ canvas: c, antialias: true, alpha: true, powerPreference: 'low-power' }); shared.setSize(200, 200, false); shared.setPixelRatio(1); shared.setClearColor(0, 0); }
        const s = compose(type, { ...o, area: '' }, false); s.pivot.rotation.y = -.25; frame(s.cam, s.R, 1);
        shared.render(s.scene, s.cam); posters[key] = shared.domElement.toDataURL('image/png'); disposeScene(s.scene);
      } catch (e) { posters[key] = ''; }
    }
    if (posters[key]) { el.style.backgroundImage = `url(${posters[key]})`; el.classList.add('posted'); }
  }

  /* ---- hero ---- */
  function loop(now) {
    raf = 0; const h = hero; if (!h || !h.renderer) return;
    if (h.visible && !document.hidden) {
      if (!h.t0) h.t0 = now;
      const p = clamp((now - h.t0) / 1300, 0, 1), e = 1 + 2.4 * Math.pow(p - 1, 3) + 1.4 * Math.pow(p - 1, 2); // easeOutBack
      h.group.position.y = (1 - e) * -16 + (h.el.dataset.sample ? Math.sin(now / 900) * 1.6 + 1.6 : 0); h.pivot.scale.setScalar(.82 + .18 * Math.min(1.04, e));
      if (!h.dragging && now > h.resumeAt && h.spin) h.pivot.rotation.y += h.spin * (p < 1 ? .4 + .6 * p : 1);
      h.renderer.render(h.scene, h.cam);
    }
    raf = requestAnimationFrame(loop);
  }
  const kick = () => { if (!raf && hero) raf = requestAnimationFrame(loop); };
  function fit() {
    const h = hero; if (!h?.renderer) return; const r = h.el.getBoundingClientRect(), w = Math.max(1, r.width), hh = Math.max(1, r.height);
    h.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); h.renderer.setSize(w, hh, false); frame(h.cam, h.R, w / hh);
  }
  async function mountHero(el) {
    if (hero?.el === el || el.classList.contains('photo')) return;
    try { await document.fonts?.load('600 56px Outfit'); } catch { }
    if (!el.isConnected) return;
    let canvas = el.querySelector('canvas'); if (!canvas) { canvas = document.createElement('canvas'); el.prepend(canvas); }
    const type = el.dataset.viz || 'house';
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'default' });
    renderer.setClearColor(0, 0); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    const s = compose(type, optsOf(el), true); s.pivot.rotation.y = -.5;
    hero = { el, canvas, renderer, ...s, visible: false, dragging: false, resumeAt: 0, spin: el.dataset.sample ? .0028 : .0036, t0: 0, lastX: 0 };
    fit(); hero.ro = new ResizeObserver(fit); hero.ro.observe(el);
    hero.io = new IntersectionObserver(es => { es.forEach(en => { if (hero) hero.visible = en.isIntersecting && en.intersectionRatio > .05; }); kick(); }, { threshold: [0, .05, .3] });
    hero.io.observe(el);
    const down = e => { hero.dragging = true; hero.lastX = e.clientX; try { el.setPointerCapture(e.pointerId); } catch { } };
    const move = e => { if (!hero?.dragging) return; hero.pivot.rotation.y += (e.clientX - hero.lastX) * .011; hero.lastX = e.clientX; };
    const up = () => { if (hero) { hero.dragging = false; hero.resumeAt = performance.now() + 2400; } };
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.classList.add('ready'); kick();
  }
  function mount(root = document) {
    if (!ok()) return;
    root.querySelectorAll('.viz-mini[data-viz]:not(.photo)').forEach(poster);
    const h = root.querySelector('.viz-hero[data-viz]:not(.photo)'); if (h) mountHero(h);
  }
  function detachAll() {
    if (raf) cancelAnimationFrame(raf); raf = 0;
    if (hero) { hero.io?.disconnect(); hero.ro?.disconnect(); disposeScene(hero.scene); hero.renderer.dispose(); hero.renderer.forceContextLoss?.(); hero = null; }
  }
  return { mount, detachAll, ok };
})();
window.Viz = Viz;
