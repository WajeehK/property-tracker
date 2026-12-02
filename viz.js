'use strict';
/* Low-poly property models. One WebGL context per visible canvas, capped, disposed on leave. */
const Viz = (() => {
  const live = new Map();
  let raf = 0, ok = () => typeof THREE !== 'undefined';

  const C = {
    grass: 0x2f6b38, grass2: 0x3d8a46, dirt: 0x6b5340, wall: 0xe8e0d4, wallTop: 0xd4cbb8,
    road: 0x2a2a2a, roadLine: 0xcfc7a1, gate: 0x1c1c1c,
    house: 0xf0e6d4, roof: 0x7a3a32, trim: 0x3a2a22, window: 0x1a2e33, glow: 0xd4e8a8,
    flat: 0xd8d4cc, flatBand: 0xc4bfb4, glass: 0x1b2c32, rail: 0xc9a44a,
    shop: 0xf3ead8, awning: 0x9b2e2e, sign: 0x153028, frame: 0x2b2118,
    agri: 0x4a8a3a, agriDark: 0x2f5c28, soil: 0x6a4a30, barn: 0xa6532d, tree: 0x1f4d28, trunk: 0x5a3a22,
    acc: 0x2fe3a0
  };

  const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: .72, metalness: .04, flatShading: true, ...extra });
  const addBox = (p, w, h, d, color, x, y, z, extra) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, extra));
    m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; p.add(m); return m;
  };

  function sprite(text, scale = 8) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 128;
    const x = c.getContext('2d');
    x.clearRect(0, 0, 512, 128);
    x.fillStyle = 'rgba(0,0,0,.62)';
    x.beginPath(); if (x.roundRect) x.roundRect(16, 20, 480, 88, 20); else x.rect(16, 20, 480, 88); x.fill();
    x.strokeStyle = 'rgba(47,227,160,.45)'; x.lineWidth = 3; x.stroke();
    x.fillStyle = '#2fe3a0'; x.font = '700 52px Outfit, system-ui, sans-serif';
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 256, 66);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace || THREE.sRGBEncoding;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, sizeAttenuation: true }));
    const aspect = 4; s.scale.set(scale * aspect * 0.25, scale * 0.25, 1); s.userData.tex = tex; return s;
  }

  function buildPlot(dims) {
    const w = Math.max(8, +dims.w || 35), d = Math.max(8, +dims.d || 65);
    const road = (dims.road || 'S').toUpperCase();
    const g = new THREE.Group();
    const wallH = Math.min(7, Math.max(4.5, Math.min(w, d) * 0.08));
    const t = Math.max(0.45, Math.min(w, d) * 0.018);
    addBox(g, w + t * 2, 0.35, d + t * 2, C.dirt, 0, 0.1, 0);
    addBox(g, w - t, 0.38, d - t, C.grass, 0, 0.28, 0);
    // faint grass strips
    const strips = Math.max(3, Math.round(d / 12));
    for (let i = 0; i < strips; i++) {
      const z = -d / 2 + (i + 0.5) * (d / strips);
      addBox(g, w - t * 2, 0.05, d / strips * 0.45, i % 2 ? C.grass2 : C.grass, 0, 0.48, z);
    }
    const gateW = Math.min(12, Math.max(8, Math.min(w, d) * 0.22));
    const sides = {
      N: { ax: 'z', dir: -1, len: w, across: d },
      S: { ax: 'z', dir: 1, len: w, across: d },
      E: { ax: 'x', dir: 1, len: d, across: w },
      W: { ax: 'x', dir: -1, len: d, across: w }
    };
    const placeWall = (side, hasGate) => {
      const s = sides[side], thick = t, h = wallH, y = h / 2 + 0.2;
      const along = s.ax === 'z' ? 'x' : 'z';
      const pos = (xAlong, zAlong) => {
        const o = { x: 0, z: 0 }; o[along] = xAlong; o[s.ax] = s.dir * (s.across / 2 + t / 2); return o;
      };
      if (!hasGate) {
        const o = pos(0); addBox(g, s.ax === 'z' ? s.len + t * 2 : thick, h, s.ax === 'z' ? thick : s.len + t * 2, C.wall, o.x, y, o.z);
        return;
      }
      const remain = (s.len - gateW) / 2;
      const o1 = pos(-(gateW / 2 + remain / 2)), o2 = pos(gateW / 2 + remain / 2);
      if (s.ax === 'z') { addBox(g, remain, h, thick, C.wall, o1.x, y, o1.z); addBox(g, remain, h, thick, C.wall, o2.x, y, o2.z); }
      else { addBox(g, thick, h, remain, C.wall, o1.x, y, o1.z); addBox(g, thick, h, remain, C.wall, o2.x, y, o2.z); }
      // posts + gate
      const pL = pos(-gateW / 2), pR = pos(gateW / 2);
      addBox(g, t * 1.3, h + 0.6, t * 1.3, C.gate, pL.x, y + 0.3, pL.z);
      addBox(g, t * 1.3, h + 0.6, t * 1.3, C.gate, pR.x, y + 0.3, pR.z);
      const mid = pos(0);
      if (s.ax === 'z') addBox(g, gateW - t, h * 0.45, t * 0.4, C.gate, mid.x, h * 0.35, mid.z + s.dir * t * 0.2);
      else addBox(g, t * 0.4, h * 0.45, gateW - t, C.gate, mid.x + s.dir * t * 0.2, h * 0.35, mid.z);
    };
    ['N', 'S', 'E', 'W'].forEach(s => placeWall(s, s === road));

    // road strip outside the gated side
    const rs = sides[road] || sides.S;
    const roadW = 14, roadLen = rs.len + 16;
    const roadPos = { x: 0, z: 0 }; roadPos[rs.ax] = rs.dir * (rs.across / 2 + t + roadW / 2 + 0.6);
    if (rs.ax === 'z') {
      addBox(g, roadLen, 0.2, roadW, C.road, roadPos.x, 0.05, roadPos.z);
      addBox(g, roadLen * 0.9, 0.05, 0.35, C.roadLine, roadPos.x, 0.18, roadPos.z);
    } else {
      addBox(g, roadW, 0.2, roadLen, C.road, roadPos.x, 0.05, roadPos.z);
      addBox(g, 0.35, 0.05, roadLen * 0.9, C.roadLine, roadPos.x, 0.18, roadPos.z);
    }
    const ft = n => (Math.round(n * 10) / 10) + ' ft';
    const lw = sprite(ft(w), Math.max(22, w * 0.42));
    lw.position.set(0, wallH + 5, -d / 2 - t - 3); g.add(lw);
    const ld = sprite(ft(d), Math.max(22, d * 0.38));
    ld.position.set(-w / 2 - t - 3, wallH + 5, 0); g.add(ld);
    const lr = sprite('Road', Math.max(18, Math.min(w, d) * 0.32));
    const lp = { x: 0, y: 3, z: 0 }; lp[rs.ax] = rs.dir * (rs.across / 2 + t + roadW / 2); lr.position.set(lp.x, 4.5, lp.z); g.add(lr);
    g.userData.extent = Math.max(w, d) + roadW + 10;
    return g;
  }

  function buildHouse() {
    const g = new THREE.Group();
    addBox(g, 12, 0.4, 10, C.grass, 0, 0.2, 0);
    addBox(g, 7.2, 5.2, 6.2, C.house, 0, 3, 0);
    // roof
    const roof = new THREE.Mesh(new THREE.ConeGeometry(5.8, 3.2, 4), mat(C.roof));
    roof.rotation.y = Math.PI / 4; roof.position.set(0, 7.2, 0); g.add(roof);
    addBox(g, 1.4, 2.6, 0.3, C.trim, 0, 1.5, 3.2); // door
    addBox(g, 1.3, 1.2, 0.15, C.window, -2, 3.6, 3.15);
    addBox(g, 1.3, 1.2, 0.15, C.window, 2, 3.6, 3.15);
    addBox(g, 0.8, 1.8, 0.8, C.roof, 2.2, 7.6, -1.2); // chimney
    addBox(g, 3, 0.15, 1.6, 0x6a8f4e, 4.2, 0.48, 2.2); // hedge
    g.userData.extent = 16; return g;
  }
  function buildFlat() {
    const g = new THREE.Group();
    addBox(g, 12, 0.3, 10, C.dirt, 0, 0.15, 0);
    addBox(g, 8, 14, 6, C.flat, 0, 7.15, 0);
    for (let f = 0; f < 6; f++) {
      const y = 1.4 + f * 2.2;
      addBox(g, 8.2, 0.18, 6.2, C.flatBand, 0, y + 0.9, 0);
      for (let c = -1; c <= 1; c++) {
        addBox(g, 1.4, 1.1, 0.12, C.glass, c * 2.2, y, 3.06);
        addBox(g, 1.4, 1.1, 0.12, C.glass, c * 2.2, y, -3.06);
      }
      addBox(g, 5.8, 0.08, 1.1, C.rail, 0, y - 0.2, 3.55);
    }
    addBox(g, 1.6, 2.2, 0.2, C.trim, 0, 1.2, 3.1);
    g.userData.extent = 18; return g;
  }
  function buildShop() {
    const g = new THREE.Group();
    addBox(g, 12, 0.3, 9, C.dirt, 0, 0.15, 0);
    addBox(g, 9, 5, 6, C.shop, 0, 2.65, 0);
    addBox(g, 9.4, 0.25, 3, C.awning, 0, 4.3, 2.6);
    // awning slope
    const aw = addBox(g, 9.4, 0.18, 3.2, 0x7a2020, 0, 3.9, 3.1); aw.rotation.x = -0.35;
    addBox(g, 6.4, 1.2, 0.15, C.sign, 0, 5.5, 3.05);
    addBox(g, 3.2, 2.2, 0.12, C.window, -2, 2.1, 3.05);
    addBox(g, 3.2, 2.2, 0.12, C.window, 2, 2.1, 3.05);
    addBox(g, 1.3, 2.4, 0.15, C.frame, 0, 1.4, 3.05);
    g.userData.extent = 16; return g;
  }
  function tree(p, x, z, s = 1) {
    addBox(p, 0.4 * s, 1.6 * s, 0.4 * s, C.trunk, x, 0.8 * s, z);
    const leaves = new THREE.Mesh(new THREE.ConeGeometry(1.4 * s, 2.6 * s, 5), mat(C.tree));
    leaves.position.set(x, 2.4 * s, z); p.add(leaves);
  }
  function buildAgri() {
    const g = new THREE.Group();
    addBox(g, 16, 0.35, 12, C.soil, 0, 0.15, 0);
    for (let i = -4; i <= 4; i++) addBox(g, 14, 0.25, 0.7, i % 2 ? C.agri : C.agriDark, 0, 0.4, i * 1.15);
    addBox(g, 3.2, 2.4, 2.6, C.barn, -5.5, 1.4, -4.2);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(2.4, 1.4, 4), mat(0x6b2e1a));
    roof.rotation.y = Math.PI / 4; roof.position.set(-5.5, 3.2, -4.2); g.add(roof);
    tree(g, 5.4, -4, 1.1); tree(g, 6.6, -3.1, 0.8); tree(g, 4.6, 4.4, 0.9);
    g.userData.extent = 20; return g;
  }

  function build(type, dims) {
    if (type === 'plot') return buildPlot(dims || {});
    if (type === 'flat') return buildFlat();
    if (type === 'shop') return buildShop();
    if (type === 'agri') return buildAgri();
    return buildHouse();
  }

  function lights(scene) {
    scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x2a241c, 1.05));
    const sun = new THREE.DirectionalLight(0xfff3d6, 1.15);
    sun.position.set(18, 28, 14); scene.add(sun);
    const fill = new THREE.DirectionalLight(0x2fe3a0, 0.18);
    fill.position.set(-12, 8, -10); scene.add(fill);
  }

  function disposeInst(inst) {
    inst.io?.disconnect();
    inst.ro?.disconnect();
    inst.scene?.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        ms.forEach(m => { m.map?.dispose(); m.dispose(); });
      }
      if (o.userData?.tex) o.userData.tex.dispose();
    });
    inst.renderer?.dispose();
    inst.renderer?.forceContextLoss?.();
    inst.canvas = inst.scene = inst.renderer = null;
  }

  function loop() {
    raf = 0;
    let any = false;
    live.forEach(inst => {
      if (!inst.visible || !inst.renderer) return;
      any = true;
      if (!inst.dragging) inst.pivot.rotation.y += inst.speed;
      inst.renderer.render(inst.scene, inst.camera);
    });
    if (any) raf = requestAnimationFrame(loop);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };

  function fit(inst) {
    const rec = inst.el.getBoundingClientRect(), w = Math.max(1, rec.width), h = Math.max(1, rec.height);
    inst.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    inst.renderer.setSize(w, h, false);
    const ext = inst.group.userData.extent || 16;
    const aspect = w / h;
    inst.camera.left = -ext * aspect * 0.55; inst.camera.right = ext * aspect * 0.55;
    inst.camera.top = ext * 0.55; inst.camera.bottom = -ext * 0.55;
    inst.camera.updateProjectionMatrix();
  }

  function mountOne(el) {
    if (live.has(el) || !ok()) return;
    if (el.classList.contains('photo')) return;
    if (live.size >= 5) {
      const oldest = live.keys().next().value;
      const inst = live.get(oldest); disposeInst(inst); live.delete(oldest);
    }
    let canvas = el.querySelector('canvas');
    if (!canvas) { canvas = document.createElement('canvas'); el.prepend(canvas); }
    const type = el.dataset.viz || 'house';
    const dims = { w: +el.dataset.w || 0, d: +el.dataset.d || 0, road: el.dataset.road || 'S' };
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    renderer.setClearColor(0x000000, 0); renderer.outputColorSpace = THREE.SRGBColorSpace || undefined;
    const scene = new THREE.Scene(); lights(scene);
    const group = build(type, dims);
    const pivot = new THREE.Group(); pivot.add(group); scene.add(pivot);
    group.position.y = -(type === 'plot' ? 0 : 0);
    const ext = group.userData.extent || 16;
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, ext * 8);
    camera.position.set(ext * 0.85, ext * 0.7, ext * 0.85); camera.lookAt(0, type === 'plot' ? 1 : 2, 0);
    const inst = { el, canvas, renderer, scene, group, pivot, camera, visible: false, dragging: false, speed: el.dataset.spin === '0' ? 0 : (el.classList.contains('viz-hero') ? 0.0045 : 0.006), lastX: 0 };
    live.set(el, inst);
    fit(inst);
    inst.ro = new ResizeObserver(() => fit(inst)); inst.ro.observe(el);
    inst.io = new IntersectionObserver(ents => {
      ents.forEach(en => { const i = live.get(en.target); if (!i) return; i.visible = en.isIntersecting && en.intersectionRatio > 0.05; });
      kick();
    }, { threshold: [0, 0.05, 0.2] });
    inst.io.observe(el);
    if (el.classList.contains('viz-hero') || el.dataset.drag === '1') {
      const down = e => { inst.dragging = true; inst.lastX = e.clientX ?? e.touches?.[0]?.clientX; el.setPointerCapture?.(e.pointerId); };
      const move = e => { if (!inst.dragging) return; const x = e.clientX ?? e.touches?.[0]?.clientX; inst.pivot.rotation.y += (x - inst.lastX) * 0.01; inst.lastX = x; kick(); };
      const up = () => { inst.dragging = false; };
      el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
      inst._off = () => { el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    }
  }

  function mount(root = document) {
    if (!ok()) return;
    root.querySelectorAll(".viz-hero, .viz-mini").forEach(mountOne);
    kick();
  }
  function detachAll() {
    live.forEach(disposeInst); live.clear();
    if (raf) cancelAnimationFrame(raf); raf = 0;
  }
  return { mount, detachAll, ok };
})();
window.Viz = Viz;
