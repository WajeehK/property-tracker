'use strict';
/* Jaidad (جائیداد) — all data lives in this browser (IndexedDB). Nothing is sent anywhere
   except: the AI provider you configure yourself (your own key, kept on this device), area news (Google or Bing News via a public RSS-to-JSON service, cached on this device; optional AI search if a key is set), live FX rates (open.er-api.com), OpenStreetMap tiles and optional place search (Nominatim). */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const todayStr = () => new Date().toLocaleDateString('en-CA');
const fmtDate = d => d ? new Date(d + 'T00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const daysFrom = d => Math.round((new Date(d + 'T00:00') - new Date(todayStr() + 'T00:00')) / 864e5);
const addM = (ds, n) => { const [y, m, d] = ds.split('-').map(Number); const dt = new Date(y, m - 1 + n, 1); const last = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate(); dt.setDate(Math.min(d, last)); return dt.toLocaleDateString('en-CA'); };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

/* ---------- storage ---------- */
const STORES = ['props', 'expenses', 'docs', 'blobs', 'plans', 'kv', 'chats'];
const DATA_STORES = ['props', 'expenses', 'docs', 'blobs', 'plans'];
const DB = {
  db: null,
  open() { return new Promise((res, rej) => { const r = indexedDB.open('property-tracker', 2); r.onupgradeneeded = () => STORES.forEach(n => { if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n, { keyPath: 'id' }); }); r.onsuccess = () => { this.db = r.result; res(); }; r.onerror = () => rej(r.error); }); },
  tx(store, mode, fn) { return new Promise((res, rej) => { const t = this.db.transaction(store, mode); const q = fn(t.objectStore(store)); let out; if (q) q.onsuccess = () => out = q.result; t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(t.error); }); },
  all(s) { return this.tx(s, 'readonly', o => o.getAll()); },
  get(s, id) { return this.tx(s, 'readonly', o => o.get(id)); },
  put(s, v) { return this.tx(s, 'readwrite', o => o.put(v)); },
  del(s, id) { return this.tx(s, 'readwrite', o => o.delete(id)); },
  clear(s) { return this.tx(s, 'readwrite', o => o.clear()); }
};
let S = { props: [], expenses: [], docs: [], plans: [] };
async function loadAll() { for (const k of ['props', 'expenses', 'docs', 'plans']) S[k] = await DB.all(k); }

/* ---------- settings, currency ---------- */
const ST = Object.assign({ reduceMotion: false, cur: 'PKR', override: { GBP: null, USD: null }, pinHash: null, pinSalt: null }, load('pt.settings', {}));
const saveST = () => save('pt.settings', ST);
let RATES = load('pt.rates', null);
const CURS = ['PKR', 'GBP', 'USD'], SYM = { PKR: 'Rs ', GBP: '£', USD: '$' };
const rateOf = c => { if (c === 'PKR') return 1; const o = ST.override[c]; if (o > 0) return 1 / o; return RATES?.rates?.[c] || null; };
const cx = () => rateOf(ST.cur) ? ST.cur : 'PKR';
function fmtNum(n, c, full) {
  const a = Math.abs(n), sym = SYM[c], t = x => String(parseFloat(x.toFixed(2)));
  if (c === 'PKR') {
    if (!full && a >= 1e7) return sym + t(a / 1e7) + ' Cr';
    if (!full && a >= 1e5) return sym + t(a / 1e5) + ' Lac';
    return sym + Math.round(a).toLocaleString('en-PK');
  }
  if (!full && a >= 1e6) return sym + t(a / 1e6) + 'M';
  if (!full && a >= 1e4) return sym + t(a / 1e3) + 'K';
  return sym + (a < 100 ? a.toFixed(2) : Math.round(a).toLocaleString('en-GB'));
}
function money(pkr, o = {}) { const c = o.cur || cx(); const n = (pkr || 0) * rateOf(c); const s = fmtNum(n, c, o.full); return o.sign ? (n < 0 ? '−' : '+') + s : (n < 0 ? '−' + s : s); }
async function refreshRates(force) {
  if (!force && RATES && Date.now() - RATES.t < 6 * 3600e3) return true;
  try {
    const j = await (await fetch('https://open.er-api.com/v6/latest/PKR')).json();
    if (j.result === 'success' && j.rates?.GBP && j.rates?.USD) { RATES = { t: Date.now(), rates: { GBP: j.rates.GBP, USD: j.rates.USD } }; save('pt.rates', RATES); return true; }
  } catch { }
  return false;
}
function parseAmt(s) {
  s = String(s || '').toLowerCase().replace(/,|rs\.?|£|\$|\s+/g, '');
  const m = s.match(/^(\d*\.?\d+)(k|m|mn|lac|lacs|lakh|lakhs|cr|crore|crores)?$/); if (!m) return NaN;
  return parseFloat(m[1]) * ({ k: 1e3, m: 1e6, mn: 1e6, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 }[m[2]] || 1);
}
const amtField = (name, label, val, req = true) => `<label class="fld"><span>${label}</span><div class="amt"><select name="${name}_cur" aria-label="Currency">${CURS.map(c => `<option>${c}</option>`).join('')}</select><input type="text" inputmode="decimal" name="${name}" ${req ? 'required' : ''} placeholder="e.g. 2.5 crore or 25,000,000" value="${val != null ? Math.round(val) : ''}" autocomplete="off"></div></label>`;
function readAmt(fd, name, req = true) {
  const raw = (fd.get(name) || '').trim(); if (!raw) { if (req) throw new Error('Amount required'); return null; }
  const v = parseAmt(raw); if (isNaN(v)) throw new Error('Could not read amount "' + raw + '"');
  const c = fd.get(name + '_cur') || 'PKR', r = rateOf(c); if (!r) throw new Error('No ' + c + ' rate yet — enter in PKR or set a rate in Settings');
  return v / r;
}

/* ---------- domain ---------- */
const TYPES = { house: ['🏠', 'House'], plot: ['🟫', 'Plot'], flat: ['🏢', 'Flat'], shop: ['🏪', 'Shop'], agri: ['🌾', 'Agricultural land'] };
const UNITS = { marla: 272.25, kanal: 5445, 'sq ft': 1, acre: 43560 };
const DOCT = { registry: 'Registry', fard: 'Fard', allotment: 'Allotment letter', transfer: 'Transfer letter', noc: 'NOC', other: 'Other' };
const EXPC = ['Property tax', 'Electricity bill', 'Gas bill', 'Water bill', 'Society / maintenance', 'Repairs', 'Legal & fees', 'Other'];
const byDate = (a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0;
const hist = p => [...p.history].sort(byDate);
const curVal = p => hist(p).at(-1).v;
const hasVal = p => p.history.some(h => !h.init);
const noVal = '<span class="pill warn">no valuation yet</span>';
const valueAt = (p, d) => { let v = null; for (const h of hist(p)) if (h.d <= d) v = h.v; return v; };
const sizeText = p => { if (!p.size) return ''; const sq = p.size * UNITS[p.unit]; let s = `${p.size} ${p.unit}`; if (p.unit === 'marla' || p.unit === 'kanal') s += ` · ${Math.round(sq).toLocaleString()} sq ft`; else if (p.unit === 'sq ft') s += ` · ${parseFloat((sq / 272.25).toFixed(1))} marla`; else s += ` · ${parseFloat((sq / 5445).toFixed(1))} kanal`; return s; };

function plotDims(p) {
  if (p.widthFt > 0 && p.depthFt > 0) return { w: +p.widthFt, d: +p.depthFt, road: p.roadSide || 'S' };
  const area = Math.max(1, (p.size || 10) * (UNITS[p.unit] || UNITS.marla));
  const aspect = 35 / 65; // typical 10-marla street-front ratio (~35×65 ft)
  const depth = Math.sqrt(area / aspect), width = area / depth;
  return { w: +width.toFixed(1), d: +depth.toFixed(1), road: p.roadSide || 'S' };
}
const vizAttrs = p => { const d = plotDims(p); return `data-viz="${esc(p.type)}" data-w="${d.w}" data-d="${d.d}" data-road="${esc(d.road)}" data-area="${esc(p.size ? p.size + ' ' + p.unit : '')}"`; };
const propOf = id => S.props.find(p => p.id === id);
const plansOf = id => S.plans.filter(x => x.propId === id);
const planPaid = pl => pl.items.filter(i => i.paid).reduce((a, i) => a + i.amount, 0);
function totals() { let cost = 0, val = 0; S.props.forEach(p => { cost += p.price; val += curVal(p); }); return { cost, val, gain: val - cost, pct: cost ? (val - cost) / cost * 100 : 0 }; }
const gainCls = n => n > 0 ? 'pos' : n < 0 ? 'neg' : '';
const pctTxt = n => (n >= 0 ? '+' : '−') + Math.abs(n).toFixed(1) + '%';
function portfolioSeries(list) {
  const ds = new Set([todayStr()]); list.forEach(p => hist(p).forEach(h => ds.add(h.d)));
  return [...ds].sort().map(d => { let v = 0, c = 0; list.forEach(p => { if (p.purchaseDate <= d) { v += valueAt(p, d) ?? 0; c += p.price; } }); return { d, v, c }; });
}
function allDue() { const out = []; S.plans.forEach(pl => { const p = propOf(pl.propId); if (!p) return; pl.items.forEach(i => { if (!i.paid) out.push({ ...i, pl, p }); }); }); return out.sort((a, b) => a.date < b.date ? -1 : 1); }

/* ---------- ui helpers ---------- */
const IC = {
  home: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>',
  list: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  map: '<path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  plan: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4M8 15l2.5 2.5L16 13"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', ai: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>', lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'
};
const ico = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;
let toastT; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600); }
function openModal({ title, body, submit = 'Save', onInit, onSubmit, wide, noFooter, danger, cancel = 'Cancel', onClose }) {
  const ov = document.createElement('div'); ov.className = 'ov';
  ov.innerHTML = `<form class="sheet ${wide ? 'wide' : ''}" novalidate><header><h3>${esc(title)}</h3><button type="button" class="icon-btn" data-x aria-label="Close">✕</button></header><div class="body">${body}<div class="err" hidden></div></div>${noFooter ? '' : `<footer><button type="button" class="btn" data-x>${cancel}</button>${onSubmit ? `<button class="btn ${danger ? 'dng' : 'pri'}">${submit}</button>` : ''}</footer>`}</form>`;
  $('#modal-root').appendChild(ov);
  const close = () => { onClose?.(); ov.classList.add('closing'); setTimeout(() => ov.remove(), 220); };
  ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
  $$('[data-x]', ov).forEach(b => b.onclick = close);
  const form = $('form', ov), err = $('.err', ov);
  form.addEventListener('submit', async e => {
    e.preventDefault(); err.hidden = true;
    if (!form.checkValidity()) { form.reportValidity(); return; }
    try { await onSubmit?.(new FormData(form), close, form); } catch (x) { err.textContent = x.message || String(x); err.hidden = false; }
  });
  onInit?.(ov, close);
  return close;
}
const confirmBox = (msg, label = 'Delete') => new Promise(res => { let done = false; openModal({ title: 'Are you sure?', body: `<p>${esc(msg)}</p>`, submit: label, danger: true, onSubmit: (_, close) => { done = true; res(true); close(); }, onClose: () => { if (!done) res(false); } }); });

/* ---------- maps ---------- */
let curMap = null;
const killMap = () => { if (curMap) { curMap.remove(); curMap = null; } };
const PIN = () => L.divIcon({ className: 'pin', iconSize: [30, 38], iconAnchor: [15, 36], popupAnchor: [0, -32], html: '<svg width="30" height="38" viewBox="0 0 30 38"><path d="M15 37S3 25 3 14a12 12 0 0 1 24 0c0 11-12 23-12 23z" fill="#2fe3a0" stroke="#04121a" stroke-width="2"/><circle cx="15" cy="14" r="5" fill="#04121a"/></svg>' });
function mkMap(el, c = [30.3753, 69.3451], z = 5) {
  const m = L.map(el).setView(c, z);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(m);
  return m;
}
const gmaps = p => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;

/* ---------- charts ---------- */
function chartSVG(series, { showCost = true } = {}) {
  if (!series.length) return '';
  const W = 640, H = 220, L_ = 8, R_ = 8, T_ = 14, B_ = 26, cur = cx(), k = rateOf(cur);
  let pts = series.map(s => ({ t: new Date(s.d + 'T00:00').getTime(), v: s.v * k, c: s.c * k, d: s.d }));
  if (pts.length === 1) pts.unshift({ ...pts[0], t: pts[0].t - 864e5 * 30 });
  const t0 = pts[0].t, t1 = pts.at(-1).t || t0 + 1, all = pts.flatMap(p => showCost ? [p.v, p.c] : [p.v]);
  let lo = Math.min(...all), hi = Math.max(...all); if (hi === lo) { hi += 1; lo = Math.max(0, lo - 1); } const pad = (hi - lo) * .12; lo = Math.max(0, lo - pad); hi += pad;
  const X = t => L_ + (t - t0) / ((t1 - t0) || 1) * (W - L_ - R_), Y = v => T_ + (1 - (v - lo) / (hi - lo)) * (H - T_ - B_);
  const line = key => pts.map((p, i) => (i ? 'L' : 'M') + X(p.t).toFixed(1) + ' ' + Y(p[key]).toFixed(1)).join(' ');
  const area = line('v') + ` L${X(t1)} ${H - B_} L${X(t0)} ${H - B_} Z`;
  const gid = 'g' + Math.random().toString(36).slice(2, 7), f = v => fmtNum(v, cur);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" data-chart='${esc(JSON.stringify(pts.map(p => [X(p.t), Y(p.v), p.d, p.v])))}'>
  <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2fe3a0" stop-opacity=".35"/><stop offset="1" stop-color="#2fe3a0" stop-opacity="0"/></linearGradient></defs>
  ${[0, .5, 1].map(q => `<line x1="${L_}" x2="${W - R_}" y1="${T_ + q * (H - T_ - B_)}" y2="${T_ + q * (H - T_ - B_)}" stroke="#232e42" stroke-dasharray="3 5"/>`).join('')}
  <path d="${area}" fill="url(#${gid})"/>
  ${showCost ? `<path d="${line('c')}" fill="none" stroke="#8a97ad" stroke-width="2" stroke-dasharray="5 5"/>` : ''}
  <path d="${line('v')}" fill="none" stroke="#2fe3a0" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
  ${pts.map(p => `<circle cx="${X(p.t)}" cy="${Y(p.v)}" r="3.5" fill="#000000" stroke="#2fe3a0" stroke-width="2"/>`).join('')}
  <text x="${L_}" y="${H - 7}">${fmtDate(pts[0].d)}</text><text x="${W - R_}" y="${H - 7}" text-anchor="end">${fmtDate(pts.at(-1).d)}</text>
  <text x="${L_ + 2}" y="${T_ + 10}">${f(hi)}</text><text x="${L_ + 2}" y="${H - B_ - 4}">${f(lo)}</text>
  <line class="tl" y1="${T_}" y2="${H - B_}" stroke="#2fe3a0" stroke-opacity=".5" style="display:none"/><g class="tip" style="display:none"><rect rx="8" height="40" width="132" fill="#1a2334" stroke="#232e42"/><text class="t1" x="9" y="16" style="fill:#e8edf6;font-weight:700;font-size:13px"></text><text class="t2" x="9" y="32"></text></g></svg>`;
}
function bindCharts(root) {
  $$('svg[data-chart]', root).forEach(svg => {
    const pts = JSON.parse(svg.dataset.chart), tip = $('.tip', svg), tl = $('.tl', svg), W = 640;
    const mv = e => {
      const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * W; let b = pts[0]; pts.forEach(p => { if (Math.abs(p[0] - x) < Math.abs(b[0] - x)) b = p; });
      tip.style.display = tl.style.display = '';
      tl.setAttribute('x1', b[0]); tl.setAttribute('x2', b[0]);
      tip.setAttribute('transform', `translate(${Math.min(Math.max(b[0] - 66, 4), W - 136)},${Math.max(b[1] - 52, 2)})`);
      $('.t1', tip).textContent = fmtNum(b[3], cx()); $('.t2', tip).textContent = fmtDate(b[2]);
    };
    svg.addEventListener('pointermove', mv); svg.addEventListener('pointerdown', mv); svg.addEventListener('pointerleave', () => { tip.style.display = tl.style.display = 'none'; });
  });
}


function areaQuery(p) { return (p.city || '').trim(); }
function zameenUrl(p) {
  const q = [p.size ? `${p.size} ${p.unit}` : '', TYPES[p.type]?.[1] || '', p.city || ''].filter(Boolean).join(' ');
  return 'https://www.zameen.com/search/?q=' + encodeURIComponent(q || 'Pakistan');
}
function graanaUrl(p) {
  const q = [p.city || '', p.size ? `${p.size} ${p.unit}` : ''].filter(Boolean).join(' ');
  return 'https://www.graana.com/?s=' + encodeURIComponent(q || 'Pakistan');
}
function gnewsUrl(q) { return 'https://news.google.com/search?q=' + encodeURIComponent(q) + '&hl=en-PK&gl=PK&ceid=PK:en'; }
const NEWS_TTL = 6 * 3600e3;
const newsKey = q => 'pt.news.' + q.toLowerCase();
function googleRss(q) { return 'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=en-PK&gl=PK&ceid=PK:en'; }
function bingRss(q) { return 'https://www.bing.com/news/search?q=' + encodeURIComponent(q) + '&format=rss'; }
async function fetchJson(url, ms = 10000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error('news ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
function normalizeNews(items) {
  return (items || []).map(it => {
    let title = (it.title || '').trim(), source = (it.source || it.author || '').trim();
    const link = it.link || it.url, date = it.date || it.pubDate || it.publishedAt || it.published;
    const m = title.match(/^(.*)\s[-–—]\s+([^-–—]+)$/);
    if (m) { title = m[1].trim(); source = source || m[2].trim(); }
    return { title, source, date, link, viaAi: !!it.viaAi };
  }).filter(it => it.title && /^https?:\/\//i.test(it.link || ''));
}
async function newsViaRss2json(rss) {
  const j = await fetchJson('https://api.rss2json.com/v1/api.json?rss_url=' + encodeURIComponent(rss));
  if (j.status !== 'ok' || !Array.isArray(j.items)) throw new Error(j.message || 'news unavailable');
  return normalizeNews(j.items);
}
async function newsViaBioflow(rss) {
  const j = await fetchJson('https://getbioflow.com/api/tools/feed?url=' + encodeURIComponent(rss) + '&limit=8', 12000);
  if (!Array.isArray(j.items)) throw new Error('news unavailable');
  return normalizeNews(j.items);
}
async function newsViaAi(q) {
  if (typeof AI === 'undefined' || typeof aiReady !== 'function' || !aiReady()) return null;
  const out = await AI.search(AIS.cfg, 'You retrieve only real, already-published news. You never invent headlines, sources or links. Reply with JSON only.',
    `Find up to 6 recent, real news headlines about “${q}” in Pakistan (property, housing or local area news). Use web search only. Return ONLY a JSON array of {"title","source","date","link"} with real https links you actually found. If you cannot find real results, return []. Never invent or guess headlines or URLs.`, null);
  if (!out.searched) return null; // no grounding — do not invent
  const m = (out.text || '').match(/\[[\s\S]*\]/); if (!m) return null;
  let arr; try { arr = JSON.parse(m[0]); } catch { return null; }
  if (!Array.isArray(arr)) return null;
  return normalizeNews(arr).map(it => Object.assign(it, { viaAi: true }));
}
async function fetchNews(q) {
  const key = newsKey(q), cached = load(key, null);
  if (cached && cached.items?.length && Date.now() - cached.t < NEWS_TTL) return cached;
  const keep = async (items, via, viaAi) => {
    if (!items?.length) throw new Error('empty');
    const out = { t: Date.now(), items: items.slice(0, 6), via, viaAi: !!viaAi };
    save(key, out); return out;
  };
  const tries = [
    () => newsViaRss2json(googleRss(q)).then(i => keep(i, 'Google News via rss2json')),
    () => newsViaBioflow(googleRss(q)).then(i => keep(i, 'Google News via BioFlow')),
    () => newsViaBioflow(bingRss(q)).then(i => keep(i, 'Bing News via BioFlow'))
  ];
  let last;
  for (const t of tries) { try { return await t(); } catch (e) { if (e.name === 'AbortError') throw e; last = e; } }
  try { const items = await newsViaAi(q); if (items?.length) return await keep(items, 'AI search — verify each item', true); } catch (e) { if (e.name === 'AbortError') throw e; last = e; }
  if (cached?.items?.length) return Object.assign({}, cached, { stale: true });
  throw last || new Error('news unavailable');
}
function histRow(x, p) {
  const kind = x.init ? 'Purchase' : x.ai ? 'AI estimate' : 'Manual';
  const del = (p && !x.init) ? `<button class="icon-btn hist-del" data-act="delVal" data-id="${p.id}" data-d="${x.d}" data-v="${x.v}" aria-label="Delete entry">✕</button>` : '';
  const range = x.ai && x.lo && x.hi ? `<span class="xs mut hist-range">range ${money(x.lo)}–${money(x.hi)}</span>` : '';
  const why = (x.ai && x.note) ? `<button type="button" class="hist-why" data-act="expandWhy" aria-expanded="false">${esc(x.note)}</button>` : '';
  return `<div class="hist-row"><div class="hist-top"><span class="mut sm hist-date">${fmtDate(x.d)}</span><span class="pill${x.ai ? ' ai' : ''}">${kind}</span>${range}<b class="hist-amt">${money(x.v)}</b>${del}</div>${why}</div>`;
}
function areaIntel(p) {
  const q = areaQuery(p), histItems = hist(p);
  const ask = q ? `<div class="row wrap" style="margin:8px 0 10px"><button class="btn sm" data-act="marketSummary" data-id="${p.id}">${ico('ai')}Ask AI for market summary</button></div><div id="mkt-sum" hidden></div>` : '';
  const sales = `<div class="lbl" style="margin-top:16px">Sales & listings</div>
    <p class="hint">These open a live search on each site — we don’t invent asking prices.</p>
    <div class="extlinks">
      <a target="_blank" rel="noopener" href="${zameenUrl(p)}">Search Zameen.com<span>${esc([p.size ? p.size + ' ' + p.unit : '', TYPES[p.type][1], p.city].filter(Boolean).join(' · ') || 'Open')}</span></a>
      <a target="_blank" rel="noopener" href="${graanaUrl(p)}">Search Graana<span>${esc(p.city || 'Open')}</span></a>
    </div>
    ${ask}
    <div class="lbl" style="margin-top:10px">Your recorded values</div>
    <div class="hist-list">${histItems.map(x => histRow(x)).join('') || '<p class="mut sm">No values recorded yet.</p>'}</div>`;
  if (!q) return `<section class="card" style="margin-top:14px"><h3 style="font-size:22px">Area intel</h3><p class="hint">Add a society or city to load headlines and listing searches for that area.</p>${sales}</section>`;
  return `<section class="card" style="margin-top:14px"><h3 style="font-size:22px">Area intel</h3>
    <div class="lbl">Latest news</div>
    <p class="hint" id="news-src">Headlines for “${esc(q)}”. We don’t write or edit them.</p>
    <div class="news" id="news-list" data-q="${esc(q)}"><p class="mut sm">Loading headlines…</p></div>
    <a class="sm news-more" target="_blank" rel="noopener" href="${gnewsUrl(q)}">More on Google News</a>
    ${sales}</section>`;
}
function paintNews(box, res, q) {
  const src = $('#news-src');
  if (src) src.textContent = res.stale
    ? `Saved headlines for “${q}” (live sources are down). We don’t write them.`
    : `Headlines for “${q}”${res.via ? ' · ' + res.via : ''}. We don’t write or edit them.`;
  if (!res.items?.length) { box.innerHTML = `<p class="mut sm">No recent headlines came back for “${esc(q)}”.</p>`; return; }
  box.innerHTML = res.items.map(it => {
    const via = (it.viaAi || res.viaAi) ? ' <span class="pill">via AI, verify</span>' : '';
    const when = it.date ? ' · ' + new Date(it.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    return `<a target="_blank" rel="noopener" href="${esc(it.link)}"><b>${esc(it.title)}</b><div class="xs mut">${esc(it.source || 'News')}${when}${via}</div></a>`;
  }).join('') + (res.stale ? '<p class="xs mut">Showing last saved headlines.</p>' : '');
}
async function fillNews() {
  const box = $('#news-list'); if (!box) return;
  const q = box.dataset.q; if (!q) return;
  try { paintNews(box, await fetchNews(q), q); }
  catch (e) { box.innerHTML = `<p class="mut sm">Couldn’t load headlines just now${e.message ? ' (' + esc(e.message) + ')' : ''}.</p>`; }
}

/* ---------- views ---------- */
const NAV = [['#/', 'Home', 'home'], ['#/properties', 'Properties', 'list'], ['#/ai', 'AI', 'ai'], ['#/plans', 'Plans', 'plan'], ['#/settings', 'Settings', 'gear']];
const emptyArt = '<svg viewBox="0 0 120 120"><defs><linearGradient id="eg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2fe3a0"/><stop offset="1" stop-color="#2b8cc4"/></linearGradient></defs><circle cx="60" cy="60" r="54" fill="#131a27" stroke="#232e42"/><path d="M26 62 60 32l34 30v28a3 3 0 0 1-3 3H69V72H51v21H29a3 3 0 0 1-3-3z" fill="url(#eg)"/><circle cx="86" cy="34" r="6" fill="#f2c46d"/></svg>';
const emptyCard = (title, text, cta) => `<div class="card empty">${emptyArt}<h2>${title}</h2><p>${text}</p>${cta}</div>`;
const sampleHero = (kind = 'home') => {
  const title = kind === 'props' ? 'Your properties,<br><em>all in one place.</em>' : 'Your portfolio,<br><em>beautifully tracked.</em>';
  const sub = kind === 'props' ? 'Add a house, plot, flat, shop or land. Everything stays privately on this device.' : 'Plots drawn to scale, values in PKR, GBP and USD, instalments and documents — all kept privately on this device.';
  return `<section class="sample-hero"><div class="viz-hero sample" data-viz="sample" data-sample="1"><span class="viz-tag">Sample visual · not your data</span></div>
  <div class="sh-copy"><div class="sh-in lbl" style="--d:1">Jaidad · جائیداد</div><h1 class="sh-in" style="--d:2">${title}</h1><p class="sh-in" style="--d:4">${sub}</p>
  <div class="row wrap sh-in" style="--d:6"><button class="btn cta" data-act="addProp">Add your first property<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button><button class="btn ghost" data-act="import">Import backup</button></div></div></section>`;
};
const addBtn = '<button class="btn pri" data-act="addProp">' + ico('plus') + 'Add property</button>';

function propCard(p) {
  const v = curVal(p), g = v - p.price, pct = p.price ? g / p.price * 100 : 0, nd = allDue().find(x => x.p.id === p.id);
  const vis = p.photoId ? `<div class="viz-mini photo" data-photo="${p.photoId}"></div>` : `<div class="viz-mini" ${vizAttrs(p)}></div>`;
  return `<a class="card pcard" href="#/property/${p.id}">${vis}<div style="min-width:0"><div class="t">${esc(p.name)}</div><div class="mut sm">${TYPES[p.type][1]}${p.city ? ' · ' + esc(p.city) : ''}</div><div class="mut xs">${esc(sizeText(p))}${p.lat != null ? ' · 📍' : ''}</div>${nd ? `<span class="pill ${daysFrom(nd.date) < 0 ? 'neg' : 'warn'}" style="margin-top:4px">Due ${fmtDate(nd.date)}</span>` : ''}</div><div class="v">${valCard(p)}</div></a>`;
}
function dueCard(x, link = true) {
  const d = daysFrom(x.date), over = d < 0;
  return `<div class="card due ${over ? 'over' : ''}"><div class="lbl" style="color:${over ? 'var(--neg)' : 'var(--gold)'}">${over ? 'Overdue instalment' : 'Next instalment due'}</div><div class="row sp wrap" style="margin-top:6px"><div><b style="font-size:17px">${esc(x.p.name)}</b><div class="mut sm">${esc(x.label)} · ${fmtDate(x.date)}</div></div><div style="text-align:right"><div class="big" style="font-size:26px;margin:0">${money(x.amount)}</div><span class="pill ${over ? 'neg' : 'warn'}">${over ? Math.abs(d) + ' day' + (Math.abs(d) === 1 ? '' : 's') + ' overdue' : d === 0 ? 'Due today' : 'in ' + d + ' day' + (d === 1 ? '' : 's')}</span></div></div>${link ? `<a href="#/property/${x.p.id}/plan" class="btn sm" style="margin-top:10px">Open plan</a>` : ''}</div>`;
}
function vDashboard() {
  if (!S.props.length) return sampleHero();
  const t = totals(), due = allDue(), cur = CURS.filter(c => rateOf(c));
  const exp12 = S.expenses.filter(e => daysFrom(e.date) >= -365).reduce((a, e) => a + e.amount, 0);
  const ser = portfolioSeries(S.props), unv = S.props.filter(p => !hasVal(p));
  return `${unv.length ? `<div class="card notice"><div><b>${unv.length === 1 ? esc(unv[0].name) : unv.length + ' properties'} ${unv.length === 1 ? 'has' : 'have'} no valuation yet</b><div class="mut sm">${typeof aiReady === 'function' && aiReady() ? 'The AI is estimating — or set one yourself.' : 'Add an AI key in Settings and Jaidad estimates values for you, or set one yourself.'}</div></div><a class="btn sm" href="${typeof aiReady === 'function' && aiReady() ? '#/property/' + unv[0].id : '#/settings'}">${typeof aiReady === 'function' && aiReady() ? 'Open' : 'Add AI key'}</a></div>` : ''}<div class="grid g-hero"><section class="card hero"><div class="lbl">Portfolio value · ${S.props.length} propert${S.props.length === 1 ? 'y' : 'ies'}</div><div class="big" data-cu="${t.val}">${money(t.val)}</div>
  <div class="${gainCls(t.gain)}" style="font-weight:700">${money(t.gain, { sign: true })} <span class="pill ${gainCls(t.gain)}">${pctTxt(t.pct)}</span> <span class="mut sm" style="font-weight:500">since purchase</span></div>
  <div class="stats"><div class="stat"><span class="lbl">Total cost</span><b data-cu="${t.cost}">${money(t.cost)}</b></div><div class="stat"><span class="lbl">Gain / loss</span><b class="${gainCls(t.gain)}" data-cu="${t.gain}" data-cs="1">${money(t.gain, { sign: true })}</b></div><div class="stat"><span class="lbl">Expenses 12m</span><b>${money(exp12)}</b></div><div class="stat"><span class="lbl">Instalments left</span><b>${money(S.plans.reduce((a, p) => a + p.total - planPaid(p), 0))}</b></div></div></section>
  <div class="stack">${due.length ? dueCard(due[0]) : ''}<section class="card"><div class="lbl" style="margin-bottom:8px">All currencies</div><table><tr><th></th>${cur.map(c => `<th>${c}</th>`).join('')}</tr>${[['Cost', t.cost], ['Value', t.val], ['Gain', t.gain]].map(([l, v]) => `<tr><td class="mut">${l}</td>${cur.map(c => `<td class="${l === 'Gain' ? gainCls(v) : ''}">${money(v, { cur: c, sign: l === 'Gain' })}</td>`).join('')}</tr>`).join('')}</table><div class="hint">${rateLine()}</div></section></div></div>
  <section class="card" style="margin-top:14px"><div class="row sp"><h2 style="font-size:17px">Value over time</h2><span class="xs mut">tap the chart</span></div>${chartSVG(ser)}<div class="legend"><span><i style="background:var(--acc)"></i>Market value</span><span><i style="background:var(--mut)"></i>Purchase cost</span></div></section>
  ${due.length > 1 ? `<div class="sec-h"><h2>Upcoming instalments</h2><a href="#/plans" class="sm">All plans</a></div><div class="card list">${due.slice(1, 5).map(x => `<a class="row sp" href="#/property/${x.p.id}/plan" style="color:var(--txt)"><div><b>${esc(x.p.name)}</b><div class="mut sm">${esc(x.label)} · ${fmtDate(x.date)}</div></div><div style="text-align:right"><b>${money(x.amount)}</b><div class="xs ${daysFrom(x.date) < 0 ? 'neg' : 'mut'}">${daysFrom(x.date) < 0 ? 'overdue' : 'in ' + daysFrom(x.date) + 'd'}</div></div></a>`).join('')}</div>` : ''}
  <div class="sec-h"><h2>Properties</h2><button class="btn sm" data-act="addProp">${ico('plus')}Add</button></div><div class="grid g2">${S.props.map(propCard).join('')}</div>`;
}
function rateLine() {
  const parts = ['GBP', 'USD'].map(c => { const o = ST.override[c] > 0, r = rateOf(c); return r ? `1 ${c} = Rs ${(1 / r).toFixed(1)}${o ? ' (manual)' : ''}` : ''; }).filter(Boolean);
  return parts.length ? parts.join(' · ') + (RATES && !(ST.override.GBP > 0 && ST.override.USD > 0) ? ' · live rate, updated ' + new Date(RATES.t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '') : 'No exchange rate yet — connect once, or set rates in Settings.';
}
function vProps() {
  return `${S.props.length ? `<div class="sec-h" style="margin-top:4px"><h2>Properties</h2><div class="row"><a class="btn sm" href="#/map">${ico('map')}Map</a><button class="btn sm pri" data-act="addProp">${ico('plus')}Add property</button></div></div>` : ''}` + (S.props.length ? `<div class="grid g2">${S.props.map(propCard).join('')}</div>` : sampleHero('props'));
}
function vMap() {
  const withLoc = S.props.filter(p => p.lat != null);
  if (!withLoc.length) return emptyCard('No locations yet', 'Open a property and set its location on the map. All your pins will show up here.', S.props.length ? '<a class="btn pri" href="#/properties">Choose a property</a>' : addBtn);
  const mapTok = RT.tok;
  setTimeout(() => {
    if (mapTok !== RT.tok || !document.getElementById('map-all')) return;
    killMap(); curMap = mkMap('map-all'); const b = [];
    withLoc.forEach(p => { L.marker([p.lat, p.lng], { icon: PIN() }).addTo(curMap).bindPopup(`<b>${esc(p.name)}</b><br>${esc(p.city || '')}<br>${money(curVal(p))}<br><a href="#/property/${p.id}">Open</a> · <a target="_blank" rel="noopener" href="${gmaps(p)}">Directions</a>`); b.push([p.lat, p.lng]); });
    b.length === 1 ? curMap.setView(b[0], 14) : curMap.fitBounds(b, { padding: [40, 40] });
  }, 0);
  return `<div class="sec-h" style="margin-top:4px"><h2>All locations</h2><span class="mut sm">${withLoc.length} of ${S.props.length} pinned</span></div><div id="map-all" class="map tall"></div>`;
}
function planCard(pl, full) {
  const p = propOf(pl.propId), paid = planPaid(pl), rem = pl.total - paid, n = pl.items.filter(i => !i.paid)[0], pct = pl.total ? paid / pl.total * 100 : 0;
  return `<section class="card"><div class="row sp wrap"><div><h3 style="font-size:17px">${full ? 'Instalment plan' : esc(p.name)}</h3><div class="mut sm">Total ${money(pl.total, { full: true })} · ${pl.freq} · ${pl.items.length} payments</div></div>${full ? `<button class="btn sm dng" data-act="delPlan" data-id="${pl.id}">Delete plan</button>` : `<a class="btn sm" href="#/property/${p.id}/plan">Open</a>`}</div>
  <div class="bar" style="margin:14px 0 8px"><i style="width:${pct.toFixed(1)}%"></i></div>
  <div class="row sp wrap sm"><span><b class="pos">${money(paid)}</b> paid (${pct.toFixed(0)}%)</span><span><b>${money(rem)}</b> remaining</span></div>
  ${n ? `<div class="sm mut" style="margin-top:6px">Next: ${esc(n.label)} · ${fmtDate(n.date)} · <b style="color:var(--txt)">${money(n.amount)}</b></div>` : '<div class="pill pos" style="margin-top:8px">Fully paid 🎉</div>'}
  ${full ? `<div class="sched list" style="margin-top:12px">${[...pl.items].sort((a, b) => a.date < b.date ? -1 : 1).map(i => { const d = daysFrom(i.date); return `<div class="it ${i.paid ? 'paid' : ''}"><input class="chk" type="checkbox" data-act="paid" data-plan="${pl.id}" data-id="${i.id}" ${i.paid ? 'checked' : ''} aria-label="Mark paid"><div style="flex:1;min-width:0"><b>${esc(i.label)}</b>${i.type === 'balloon' ? ' <span class="pill warn">balloon</span>' : ''}<div class="xs mut">${fmtDate(i.date)}${i.paid ? ' · paid ' + fmtDate(i.paidDate) : d < 0 ? ' · <span class="neg">overdue ' + -d + 'd</span>' : ' · in ' + d + 'd'}</div></div><b>${money(i.amount)}</b><button class="icon-btn" style="width:30px;height:30px" data-act="editItem" data-plan="${pl.id}" data-id="${i.id}" aria-label="Edit">✎</button></div>`; }).join('')}</div>` : ''}</section>`;
}
function vPlans() {
  if (!S.plans.length) return emptyCard('No instalment plans', 'Open a plot or property and create a payment plan with a down payment, instalments and balloon payments.', S.props.length ? '<a class="btn pri" href="#/properties">Choose a property</a>' : addBtn);
  const due = allDue(), tot = S.plans.reduce((a, p) => a + p.total, 0), paid = S.plans.reduce((a, p) => a + planPaid(p), 0);
  return `<div class="sec-h" style="margin-top:4px"><h2>Instalment plans</h2></div><div class="grid g2"><div class="card"><div class="lbl">Paid vs remaining</div><div class="big">${money(tot - paid)}</div><div class="mut sm">remaining of ${money(tot)}</div><div class="bar" style="margin-top:10px"><i style="width:${tot ? paid / tot * 100 : 0}%"></i></div></div>${due.length ? dueCard(due[0]) : '<div class="card">All instalments are paid 🎉</div>'}</div><div class="grid g2" style="margin-top:14px">${S.plans.map(pl => planCard(pl, false)).join('')}</div>`;
}
function vProperty(id, tab = 'overview') {
  const p = propOf(id); if (!p) return emptyCard('Property not found', 'It may have been deleted.', '<a class="btn pri" href="#/properties">Back</a>');
  const v = curVal(p), g = v - p.price, pct = p.price ? g / p.price * 100 : 0;
  const tabs = [['overview', 'Overview'], ['expenses', 'Expenses'], ['documents', 'Documents'], ['plan', 'Instalments'], ['location', 'Location']];
  let body = '';
  if (tab === 'overview') {
    const h = hist(p);
    body = `<div class="grid g2"><section class="card"><dl class="kv"><dt>Type</dt><dd>${TYPES[p.type][1]}</dd><dt>Location</dt><dd>${esc(p.city || '—')}</dd><dt>Size</dt><dd>${esc(sizeText(p) || '—')}</dd><dt>Purchased</dt><dd>${fmtDate(p.purchaseDate)}</dd><dt>Purchase price</dt><dd>${money(p.price, { full: true })}</dd><dt>Current value</dt><dd>${money(v, { full: true })}</dd><dt>Gain / loss</dt><dd class="${gainCls(g)}">${money(g, { sign: true, full: true })} (${pctTxt(pct)})</dd></dl>${p.notes ? `<div class="hint" style="margin-top:12px;white-space:pre-wrap">${esc(p.notes)}</div>` : ''}</section>
    <section class="card"><div class="row sp"><h3 style="font-size:16px">Value history</h3><button class="btn sm pri" data-act="updVal" data-id="${p.id}">Update value</button></div><div class="hist-list" style="margin-top:6px">${[...h].reverse().map(x => histRow(x, p)).join('')}</div></section></div>
    <section class="card" style="margin-top:14px"><h3 style="font-size:16px">Value over time</h3>${chartSVG(portfolioSeries([p]))}<div class="legend"><span><i style="background:var(--acc)"></i>Value</span><span><i style="background:var(--mut)"></i>Cost</span></div></section>
    ${areaIntel(p)}`;
  } else if (tab === 'expenses') {
    const ex = S.expenses.filter(e => e.propId === id).sort((a, b) => a.date < b.date ? 1 : -1), tot = ex.reduce((a, e) => a + e.amount, 0), yr = ex.filter(e => e.date.slice(0, 4) === todayStr().slice(0, 4)).reduce((a, e) => a + e.amount, 0);
    const cats = {}; ex.forEach(e => cats[e.category] = (cats[e.category] || 0) + e.amount); const mx = Math.max(1, ...Object.values(cats));
    body = `<div class="row sp wrap"><div class="grid g2" style="flex:1;grid-template-columns:1fr 1fr"><div class="card"><div class="lbl">All time</div><b style="font-size:20px">${money(tot)}</b></div><div class="card"><div class="lbl">This year</div><b style="font-size:20px">${money(yr)}</b></div></div></div>
    <div class="row sp" style="margin:14px 0 8px"><h3 style="font-size:16px">Expenses, tax & bills</h3><button class="btn sm pri" data-act="addExp" data-id="${id}">${ico('plus')}Add</button></div>
    ${ex.length ? `<section class="card">${Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([c, a]) => `<div class="catbar"><span>${esc(c)}</span><div class="bar"><i style="width:${a / mx * 100}%"></i></div><span>${money(a)}</span></div>`).join('')}</section><section class="card list" style="margin-top:14px">${ex.map(e => `<div class="row sp"><div style="min-width:0"><b>${esc(e.title || e.category)}</b>${e.recurring && e.recurring !== 'none' ? ` <span class="pill">↻ ${e.recurring}</span>` : ''}<div class="xs mut">${esc(e.category)} · ${fmtDate(e.date)}</div></div><div class="row"><b>${money(e.amount)}</b><button class="icon-btn" style="width:30px;height:30px" data-act="editExp" data-id="${e.id}" aria-label="Edit">✎</button></div></div>`).join('')}</section>` : emptyCard('No expenses yet', 'Log property tax, utility bills, maintenance and fees.', `<button class="btn pri" data-act="addExp" data-id="${id}">${ico('plus')}Add expense</button>`)}`;
  } else if (tab === 'documents') {
    const ds = S.docs.filter(d => d.propId === id).sort((a, b) => a.added < b.added ? 1 : -1);
    body = `<div class="row sp" style="margin-bottom:10px"><h3 style="font-size:16px">Documents</h3><button class="btn sm pri" data-act="addDoc" data-id="${id}">${ico('plus')}Upload</button></div>` + (ds.length ? `<div class="docgrid">${ds.map(d => `<div class="card doc" data-act="viewDoc" data-id="${d.id}"><div class="th" data-thumb="${d.id}">${d.mime === 'application/pdf' ? '📄' : '🖼️'}</div><div class="in"><b class="sm">${esc(d.title || DOCT[d.type])}</b><div class="xs mut">${DOCT[d.type]} · ${(d.size / 1024).toFixed(0)} KB</div></div></div>`).join('')}</div>` : emptyCard('No documents yet', 'Upload photos or PDFs of the registry, fard, allotment letter, transfer letter and NOC. They are stored privately on this device.', `<button class="btn pri" data-act="addDoc" data-id="${id}">${ico('plus')}Upload document</button>`));
  } else if (tab === 'plan') {
    const pls = plansOf(id);
    body = pls.length ? pls.map(pl => planCard(pl, true)).join('') + `<div style="margin-top:14px"><button class="btn" data-act="addPlan" data-id="${id}">${ico('plus')}Add another plan</button></div>` : emptyCard('No instalment plan', 'Buying a plot on instalments? Set up the down payment, schedule and balloon payments, then tick them off as you pay.', `<button class="btn pri" data-act="addPlan" data-id="${id}">${ico('plus')}Create instalment plan</button>`);
  } else if (tab === 'location') {
    if (p.lat != null) { const mapTok = RT.tok; setTimeout(() => { if (mapTok !== RT.tok || !document.getElementById('map-one')) return; killMap(); curMap = mkMap('map-one', [p.lat, p.lng], 15); L.marker([p.lat, p.lng], { icon: PIN() }).addTo(curMap); }, 0); }
    body = p.lat != null ? `<div id="map-one" class="map"></div><div class="row wrap" style="margin-top:12px"><a class="btn" target="_blank" rel="noopener" href="${gmaps(p)}">Open in Google Maps</a><button class="btn" data-act="editProp" data-id="${p.id}">Change location</button><span class="mut xs">${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}</span></div>` : emptyCard('No location saved', 'Pin this property on the map to find it quickly and see it on the all-properties map.', `<button class="btn pri" data-act="editProp" data-id="${p.id}">Set location</button>`);
  }
  const pd = plotDims(p);
  const vis = p.photoId
    ? `<div class="viz-hero photo" data-photo="${p.photoId}"></div>`
    : `<div class="viz-hero" ${vizAttrs(p)} data-drag="1"><span class="viz-hint">${p.type === 'plot' ? 'To scale · drag to rotate' : 'Drag to rotate'}</span></div>`;
  const plotEd = p.type === 'plot' ? `<div class="two" style="margin-top:12px"><label class="fld"><span>Width (ft, street front)</span><input type="number" step="0.1" min="1" id="pw" value="${pd.w}"></label><label class="fld"><span>Depth (ft)</span><input type="number" step="0.1" min="1" id="pd" value="${pd.d}"></label></div>
    <div class="row wrap"><label class="fld" style="flex:1"><span>Road side</span><select id="pr">${['S', 'N', 'E', 'W'].map(x => `<option ${pd.road === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
    <button class="btn sm" data-act="saveDims" data-id="${p.id}">Update plot</button></div>
    <div class="hint">${pd.w} × ${pd.d} ft = ${Math.round(pd.w * pd.d).toLocaleString()} sq ft · ${(pd.w * pd.d / 272.25).toFixed(2)} marla. Defaults use a 35:65 street-front ratio (a typical 10-marla plot is about 35×65 ft). Area follows your recorded size unless you edit the sides.</div>` : '';
  return `<a href="#/properties" class="mut sm">← Properties</a>
  <section class="card hero" style="margin-top:8px"><div class="row sp wrap"><div><h1 style="font-size:28px">${esc(p.name)}</h1><div class="mut sm">${TYPES[p.type][1]}${p.city ? ' · ' + esc(p.city) : ''}${sizeText(p) ? ' · ' + esc(sizeText(p)) : ''}</div></div><div class="row wrap"><button class="btn sm" data-act="setPhoto" data-id="${p.id}">${p.photoId ? 'Change photo' : 'Use a photo'}</button>${p.photoId ? `<button class="btn sm" data-act="clrPhoto" data-id="${p.id}">Use 3D model</button>` : ''}<button class="btn sm" data-act="editProp" data-id="${p.id}">Edit</button><button class="btn sm dng" data-act="delProp" data-id="${p.id}">Delete</button></div></div>
  ${vis}
  ${valHero(p, g, pct)}
  ${plotEd}</section>
  <nav class="tabs">${tabs.map(([k, l]) => `<a href="#/property/${id}/${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</nav>${body}`;
}
function vSettings() {
  const rowR = c => `<div class="row sp wrap"><div><b>1 ${c} = Rs ${rateOf(c) ? (1 / rateOf(c)).toFixed(2) : '—'}</b><div class="xs mut">${ST.override[c] > 0 ? 'Manual override' : RATES ? 'Live' : 'No live rate'}</div></div><div class="row"><input type="text" inputmode="decimal" id="ov-${c}" placeholder="PKR per 1 ${c}" value="${ST.override[c] || ''}" style="width:130px"><button class="btn sm" data-act="setOv" data-c="${c}">Set</button><button class="btn sm" data-act="clrOv" data-c="${c}">Live</button></div></div>`;
  return `<div class="sec-h" style="margin-top:4px"><h2>Settings</h2></div><div class="stack">
  <section class="card"><h3 style="font-size:16px">Exchange rates</h3><p class="mut sm" style="margin:4px 0 12px">All amounts are stored in PKR and converted for display. Live rates come from open.er-api.com and are cached for 6 hours. Enter a manual rate to override.</p><div class="list">${rowR('GBP')}${rowR('USD')}</div><div class="row" style="margin-top:12px"><button class="btn sm" data-act="refreshRates">Refresh live rates</button><span class="xs mut">${RATES ? 'Updated ' + new Date(RATES.t).toLocaleString('en-GB') : ''}</span></div></section>
  ${typeof aiSettingsCard === 'function' ? aiSettingsCard() : ''}
  <section class="card"><h3 style="font-size:16px">Motion</h3><label class="row sp" style="margin-top:6px"><span class="sm">Reduce motion<div class="xs mut">Turns off the springy tab glide, page slides and count-ups</div></span><input class="chk" type="checkbox" data-act="rm" ${ST.reduceMotion ? 'checked' : ''}></label></section>
  <section class="card"><h3 style="font-size:16px">PIN lock</h3><p class="mut sm" style="margin:4px 0 12px">Asks for a PIN when the app opens or after it has been in the background for a minute. The PIN is stored hashed on this device. It is a privacy screen, not encryption.</p>${ST.pinHash ? '<button class="btn" data-act="setPin">Change PIN</button> <button class="btn dng" data-act="rmPin">Remove PIN</button>' : '<button class="btn" data-act="setPin">Set a PIN</button>'}</section>
  <section class="card"><h3 style="font-size:16px">Backup</h3><p class="mut sm" style="margin:4px 0 12px">Export everything — properties, history, expenses, plans and documents (embedded as base64) — to a JSON file. Keep it somewhere safe: it contains your private data.</p><div class="row wrap"><button class="btn pri" data-act="export">Export backup</button><button class="btn" data-act="import">Import backup</button></div></section>
  <section class="card" id="inst" hidden><h3 style="font-size:16px">Install</h3><p class="mut sm" style="margin:4px 0 12px">Add Property Tracker to your home screen for a full-screen, offline app.</p><button class="btn pri" data-act="install">Install app</button></section>
  <section class="card"><h3 style="font-size:16px">Privacy</h3><p class="mut sm" style="margin:4px 0 0">Your properties, values, documents and PIN live only in this browser's storage on this device. The app's code is public; your data never is. Network use: exchange rates, OpenStreetMap map tiles, optional place search, and area headlines (via a public RSS-to-JSON service, cached on this device; optional AI search if a key is set) when you open Area intel. Clearing browser data erases everything, so export a backup regularly.</p></section>
  <section class="card"><h3 style="font-size:16px;color:var(--neg)">Danger zone</h3><p class="mut sm" style="margin:4px 0 12px">Erase all data from this device.</p><button class="btn dng" data-act="wipe">Erase everything</button></section></div>`;
}

/* ---------- router ---------- */
let thumbURLs = [];
/* ---------- navigation, tab index, swipe ---------- */
function tabIndex() {
  const h = location.hash.replace(/^#\/?/, '').split('/')[0] || '';
  return { '': 0, properties: 1, property: 1, map: 1, ai: 2, plans: 3, settings: 4 }[h] ?? 0;
}
function tabKey() {
  const h = location.hash.replace(/^#\/?/, '').split('/')[0] || '';
  return { '': 'home', properties: 'properties', property: 'properties', map: 'properties', ai: 'ai', plans: 'plans', settings: 'settings' }[h] || 'home';
}
function renderNav() {
  const k = tabKey(), dock = document.getElementById('dock');
  if (!dock) return;
  $$('#dock a').forEach(a => a.classList.toggle('on', a.dataset.v === k));
  if (typeof Motion !== 'undefined') Motion.sync(k);
}
function currentPane() { return $('#stage .pane.is-current') || $('#view'); }
function bindSwipe() {
  if (bindSwipe.on) return; bindSwipe.on = true;
  const root = $('#stage') || $('#col'), HREF = ['#/', '#/properties', '#/ai', '#/plans', '#/settings'];
  let x0 = 0, y0 = 0, t0 = 0, track = false, horiz = false, from = 0, lastX = 0;
  const ignore = ev => ev.target.closest('.map, .leaflet-container, .viz-hero, .viz-mini, canvas, input, textarea, select, .tabs, .sheet, #dock, .seg, .chart, .chat-composer, .md-t, #lock, #modal-root, .drawer');
  const pane = () => currentPane();
  const clearDrag = () => { const v = pane(); if (v) { v.style.transition = ''; v.style.transform = ''; v.style.opacity = ''; } };
  root.addEventListener('pointerdown', ev => { if (ev.pointerType === 'mouse' || ignore(ev) || ev.isPrimary === false) return; x0 = lastX = ev.clientX; y0 = ev.clientY; t0 = Date.now(); track = true; horiz = false; from = tabIndex(); }, { passive: true });
  root.addEventListener('pointermove', ev => {
    if (!track) return; const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!horiz) { if (Math.abs(dx) + Math.abs(dy) < 12) return; if (Math.abs(dx) < Math.abs(dy) * 1.2) { track = false; return; } horiz = true; try { root.setPointerCapture(ev.pointerId); } catch { } }
    lastX = ev.clientX; const rubber = (from === 0 && dx > 0) || (from === 4 && dx < 0) ? .3 : 1;
    const v = pane(); if (!v) return; v.style.transition = 'none'; v.style.transform = `translateX(${dx * rubber}px)`; v.style.opacity = String(1 - Math.min(.35, Math.abs(dx) / 700));
  }, { passive: true });
  const end = ev => {
    if (!track) return; track = false; const dx = (ev.clientX || lastX) - x0, dt = Date.now() - t0;
    const go = horiz && (Math.abs(dx) > 56 || (Math.abs(dx) > 28 && Math.abs(dx) / Math.max(dt, 1) > .45));
    let dest = from; if (go) dest = dx < 0 ? Math.min(from + 1, 4) : Math.max(from - 1, 0);
    if (dest !== from) { location.hash = HREF[dest]; } else { clearDrag(); }
  };
  root.addEventListener('pointerup', end); root.addEventListener('pointercancel', ev => { end(ev); clearDrag(); });
  bindSwipe.clear = clearDrag;
}

let RT = { idx: null, tok: 0, seen: new Set(), pending: null };
function pinDock() {
  const vv = window.visualViewport;
  if (!vv) return;
  const gap = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
  document.documentElement.style.setProperty('--vv-bottom', gap + 'px');
}
function paneHtml(r, h) {
  switch (r) { case 'properties': return vProps(); case 'map': return vMap(); case 'ai': return typeof vAI === 'function' ? vAI() : ''; case 'plans': return vPlans(); case 'settings': return vSettings(); case 'property': return vProperty(h[1], h[2]); default: return vDashboard(); }
}
function paintPane(el, tok) {
  bindCharts(el);
  if (deferredInstall) { const i = $('#inst', el); if (i) i.hidden = false; }
  $$('[data-thumb]', el).forEach(async node => { if (tok !== RT.tok) return; const b = await DB.get('blobs', node.dataset.thumb); const d = S.docs.find(x => x.id === node.dataset.thumb); if (tok !== RT.tok) return; if (b && d?.mime.startsWith('image/')) { const u = URL.createObjectURL(b.blob); thumbURLs.push(u); node.style.backgroundImage = `url(${u})`; node.textContent = ''; } });
  $$('[data-photo]', el).forEach(async node => { if (tok !== RT.tok) return; const b = await DB.get('blobs', node.dataset.photo); if (tok !== RT.tok) return; if (b) { const u = URL.createObjectURL(b.blob); thumbURLs.push(u); node.style.backgroundImage = `url(${u})`; node.classList.add('photo'); } });
}
function retirePane(el) {
  if (!el) return;
  try { if (typeof Viz !== 'undefined' && el.querySelector('.viz-hero canvas, .viz-hero.sample')) Viz.detachAll(); } catch (e) {}
  if (el.querySelector('.map, .leaflet-container')) killMap();
  el.remove();
}
function afterPane(el, r, h, tok) {
  if (tok !== RT.tok) return;
  const stage = $('#stage'); if (stage) stage.scrollTop = 0;
  requestAnimationFrame(() => {
    if (tok !== RT.tok) return;
    if (typeof Viz !== 'undefined') Viz.mount(el);
    if (typeof fillNews === 'function') fillNews();
    if (r === 'ai' && typeof aiAfterRender === 'function') aiAfterRender();
    if (r === 'property' && typeof propOpened === 'function') propOpened(h[1]);
  });
}
function render(anim = false) {
  const tok = ++RT.tok;
  if (RT.pending) { try { RT.pending.cancel(); } catch (e) {} RT.pending = null; }
  if (typeof bindSwipe.clear === 'function') bindSwipe.clear();
  const h = location.hash.replace(/^#\/?/, '').split('/'), r = h[0] || '', key = r || 'home';
  const idx = tabIndex(), dir = RT.idx == null ? 0 : Math.sign(idx - RT.idx); RT.idx = idx;
  renderNav();
  $('#seg').innerHTML = CURS.map(c => `<button data-act="cur" data-c="${c}" class="${cx() === c ? 'on' : ''}" aria-pressed="${cx() === c}">${c}</button>`).join('');
  $('#lockbtn').hidden = !ST.pinHash; $('#lockbtn').innerHTML = ico('lock');
  const html = paneHtml(r, h);
  const stage = $('#stage');
  const prev = currentPane();
  const first = !RT.seen.has(key); RT.seen.add(key);
  const reduce = !anim || (window.ST && ST.reduceMotion) || !prev || !prev.childNodes.length;
  const next = document.createElement('main');
  next.className = 'pane is-current' + (r === 'ai' ? ' chat-view' : '') + (first && anim ? ' is-first' : '');
  next.innerHTML = html;
  // only the current pane keeps #view (legacy selectors)
  if (prev && prev.id === 'view') prev.removeAttribute('id');
  next.id = 'view';
  // drop any leftover mid-transition panes immediately (latest wins)
  if (stage) $$('.pane', stage).forEach(p => { if (p !== prev) { p.getAnimations?.().forEach(a => a.cancel()); retirePane(p); } });
  if (prev) prev.classList.remove('is-current');
  (stage || prev.parentNode).appendChild(next);
  if (stage) stage.scrollTop = 0;
  paintPane(next, tok);
  const finish = () => {
    if (tok !== RT.tok) { retirePane(next); return; }
    retirePane(prev);
    next.style.opacity = ''; next.style.transform = '';
    afterPane(next, r, h, tok);
  };
  if (reduce || !Motion.cross) {
    finish();
    if (anim && first && typeof Motion.stagger === 'function') Motion.stagger(next);
    if (anim && typeof Motion.countUps === 'function') Motion.countUps(next);
    return;
  }
  RT.pending = Motion.cross(prev, next, dir, () => { RT.pending = null; finish(); });
  if (first) Motion.stagger(next);
  Motion.countUps(next);
  // mount 3D after the incoming pane is on screen (avoid tearing down the outgoing hero mid-fade)
  requestAnimationFrame(() => { if (tok === RT.tok && typeof fillNews === 'function') fillNews(); });
}
addEventListener('hashchange', () => { render(true); });
if (window.visualViewport) {
  visualViewport.addEventListener('resize', pinDock);
  visualViewport.addEventListener('scroll', pinDock);
  pinDock();
}

async function refresh(anim = false) { await loadAll(); render(anim); }

/* ---------- forms ---------- */
const opts = (o, sel) => Object.entries(o).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${Array.isArray(v) ? v[1] : v}</option>`).join('');
const unitOpts = sel => Object.keys(UNITS).map(u => `<option ${u === sel ? 'selected' : ''}>${u}</option>`).join('');
const AREAS = ['Park View City Islamabad', 'DHA Islamabad', 'DHA Lahore', 'DHA Karachi', 'Bahria Town Islamabad', 'Bahria Town Rawalpindi', 'Bahria Town Lahore', 'Bahria Town Karachi', 'Gulberg Greens Islamabad', 'B-17 Multi Gardens', 'Capital Smart City'];

function propForm(p) {
  let pm = null; const e = !!p; let pos = e && p.lat != null ? { lat: p.lat, lng: p.lng } : null;
  openModal({
    title: e ? 'Edit property' : 'Add property', wide: true,
    body: `<label class="fld"><span>Name</span><input type="text" name="name" required maxlength="80" placeholder="e.g. Plot 12, Phase 6" value="${esc(p?.name)}"></label>
    <div class="two"><label class="fld"><span>Type</span><select name="type">${opts(TYPES, p?.type || 'plot')}</select></label><label class="fld"><span>City / society</span><input type="text" name="city" list="areas" placeholder="DHA Lahore, Bahria Town…" value="${esc(p?.city)}"><datalist id="areas">${AREAS.map(a => `<option value="${a}">`).join('')}</datalist></label></div>
    <div class="two"><label class="fld"><span>Size</span><input type="number" step="any" min="0" name="size" placeholder="10" value="${p?.size ?? ''}"></label><label class="fld"><span>Unit</span><select name="unit">${unitOpts(p?.unit || 'marla')}</select></label></div>
    <label class="fld"><span>Purchase date</span><input type="date" name="date" required value="${p?.purchaseDate || todayStr()}"></label>
    ${amtField('price', 'Purchase price', p?.price)}
    ${e ? '' : amtField('value', 'Current value (optional — defaults to purchase price)', null, false)}
    <label class="fld"><span>Private notes</span><textarea name="notes" rows="2" placeholder="Plot no., plan reference, contacts… (stays on this device)">${esc(p?.notes)}</textarea></label>
    <div class="fld"><span>Location</span>
      <div class="row wrap" style="margin-bottom:8px"><input type="search" id="q" placeholder="Search a place, e.g. DHA Phase 6 Lahore" style="flex:1;min-width:180px"><button type="button" class="btn sm" id="go">Search</button><button type="button" class="btn sm" id="me">📍 Use my location</button><button type="button" class="btn sm" id="clr">Clear</button></div>
      <div id="pick" class="map" style="height:240px"></div><div class="hint" id="posT"></div></div>`,
    onInit(ov) {
      const m = pm = mkMap('pick', pos ? [pos.lat, pos.lng] : undefined, pos ? 15 : 5); let mk = null;
      const set = (lat, lng, zoom) => { pos = { lat, lng }; mk ? mk.setLatLng([lat, lng]) : (mk = L.marker([lat, lng], { icon: PIN() }).addTo(m)); $('#posT', ov).textContent = `Pinned: ${lat.toFixed(5)}, ${lng.toFixed(5)}`; if (zoom) m.setView([lat, lng], zoom); };
      const clear = () => { pos = null; if (mk) { mk.remove(); mk = null; } $('#posT', ov).textContent = 'Tap the map to drop a pin.'; };
      pos ? set(pos.lat, pos.lng) : clear(); setTimeout(() => m.invalidateSize(), 120);
      m.on('click', ev => set(ev.latlng.lat, ev.latlng.lng));
      $('#clr', ov).onclick = clear;
      $('#me', ov).onclick = () => navigator.geolocation ? navigator.geolocation.getCurrentPosition(g => set(g.coords.latitude, g.coords.longitude, 16), () => toast('Could not get your location'), { enableHighAccuracy: true, timeout: 10000 }) : toast('Location not available');
      const search = async () => { const q = $('#q', ov).value.trim(); if (!q) return; try { const r = await (await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=pk&q=' + encodeURIComponent(q))).json(); r[0] ? set(+r[0].lat, +r[0].lon, 15) : toast('No match found — tap the map instead'); } catch { toast('Search unavailable offline'); } };
      $('#go', ov).onclick = search; $('#q', ov).addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); search(); } });
    },
    onClose: () => pm && pm.remove(),
    async onSubmit(fd, close) {
      const price = readAmt(fd, 'price'), size = parseFloat(fd.get('size')) || 0, date = fd.get('date');
      const o = { id: p?.id || uid(), name: fd.get('name').trim(), type: fd.get('type'), city: fd.get('city').trim(), size, unit: fd.get('unit') || 'marla', purchaseDate: date, price, notes: fd.get('notes').trim(), lat: pos?.lat ?? null, lng: pos?.lng ?? null, history: p?.history || [], photoId: p?.photoId || null, widthFt: p?.widthFt || null, depthFt: p?.depthFt || null, roadSide: p?.roadSide || 'S' };
      if (e) { const i = o.history.find(h => h.init); if (i) { i.d = date; i.v = price; } else o.history.push({ d: date, v: price, init: true }); }
      else { o.history = [{ d: date, v: price, init: true }]; const cv = readAmt(fd, 'value', false); if (cv != null && Math.round(cv) !== Math.round(price)) o.history.push({ d: todayStr() > date ? todayStr() : date, v: cv }); }
      await DB.put('props', o); close(); toast(e ? 'Property updated' : 'Property added'); await refresh(); if (!e) location.hash = '#/property/' + o.id;
    }
  });
}
function valueForm(p) {
  openModal({ title: 'Update current value', body: `<p class="mut sm">${esc(p.name)} · now ${money(curVal(p), { full: true })}</p>${amtField('v', 'New value')}<label class="fld"><span>As of</span><input type="date" name="d" required value="${todayStr()}"></label><label class="fld"><span>Note (optional)</span><input type="text" name="note" maxlength="80" placeholder="e.g. dealer quote, society rate"></label>`, async onSubmit(fd, close) { const v = readAmt(fd, 'v'); p.history = p.history.filter(h => h.init || h.d !== fd.get('d')); p.history.push({ d: fd.get('d'), v, note: fd.get('note').trim() }); await DB.put('props', p); close(); toast('Value updated'); refresh(); } });
}
function expForm(propId, ex) {
  openModal({
    title: ex ? 'Edit expense' : 'Add expense', submit: 'Save',
    body: `<label class="fld"><span>Category</span><select name="category">${EXPC.map(c => `<option ${c === ex?.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label class="fld"><span>Description (optional)</span><input type="text" name="title" maxlength="80" value="${esc(ex?.title)}" placeholder="e.g. FY 2026 property tax"></label>${amtField('amount', 'Amount', ex?.amount)}<div class="two"><label class="fld"><span>Date</span><input type="date" name="date" required value="${ex?.date || todayStr()}"></label><label class="fld"><span>Recurring</span><select name="rec">${['none', 'monthly', 'quarterly', 'yearly'].map(r => `<option ${r === (ex?.recurring || 'none') ? 'selected' : ''}>${r}</option>`).join('')}</select></label></div>${ex ? '<button type="button" class="btn dng sm" id="del">Delete expense</button>' : ''}`,
    onInit(ov, close) { const d = $('#del', ov); if (d) d.onclick = async () => { await DB.del('expenses', ex.id); close(); toast('Deleted'); refresh(); }; },
    async onSubmit(fd, close) { await DB.put('expenses', { id: ex?.id || uid(), propId, category: fd.get('category'), title: fd.get('title').trim(), amount: readAmt(fd, 'amount'), date: fd.get('date'), recurring: fd.get('rec') }); close(); toast('Saved'); refresh(); }
  });
}
function docForm(propId) {
  openModal({
    title: 'Upload document', submit: 'Upload',
    body: `<label class="fld"><span>Type</span><select name="type">${opts(DOCT, 'registry')}</select></label><label class="fld"><span>Title (optional)</span><input type="text" name="title" maxlength="80" placeholder="e.g. Registry — front page"></label><label class="fld"><span>Photo or PDF</span><input type="file" name="file" accept="image/*,application/pdf" required></label><div class="hint">Stored in this device's database. Included in your JSON backup.</div>`,
    async onSubmit(fd, close) { const f = fd.get('file'); if (!f || !f.size) throw new Error('Choose a file'); const id = uid(); await DB.put('blobs', { id, blob: f }); await DB.put('docs', { id, propId, type: fd.get('type'), title: fd.get('title').trim(), name: f.name, mime: f.type || 'application/octet-stream', size: f.size, added: new Date().toISOString() }); close(); toast('Document saved'); refresh(); }
  });
}
async function viewDoc(id) {
  const d = S.docs.find(x => x.id === id), b = await DB.get('blobs', id); if (!d || !b) return toast('File missing');
  const url = URL.createObjectURL(b.blob), img = d.mime.startsWith('image/');
  openModal({
    title: d.title || DOCT[d.type], wide: true, cancel: 'Close', onClose: () => URL.revokeObjectURL(url),
    body: `<div class="mut sm" style="margin-bottom:8px">${DOCT[d.type]} · ${esc(d.name)} · ${(d.size / 1024).toFixed(0)} KB</div>${img ? `<img src="${url}" alt="" style="width:100%;border-radius:12px">` : `<div class="empty" style="padding:24px"><div style="font-size:54px">📄</div><p>PDF documents open in your device's viewer.</p></div>`}<div class="row wrap" style="margin-top:12px"><a class="btn" target="_blank" rel="noopener" href="${url}">Open</a><a class="btn" href="${url}" download="${esc(d.name)}">Download</a><button type="button" class="btn dng" id="del">Delete</button></div>`,
    onInit(ov, close) { $('#del', ov).onclick = async () => { if (await confirmBox('Delete this document from your device?')) { await DB.del('docs', id); await DB.del('blobs', id); close(); refresh(); } }; }
  });
}
function planForm(p) {
  openModal({
    title: 'Instalment plan', wide: true, submit: 'Create plan',
    body: `<p class="mut sm">${esc(p.name)}</p>${amtField('total', 'Total price', p.price)}${amtField('down', 'Down payment', null, false)}
    <div class="two"><label class="fld"><span>Down payment date</span><input type="date" name="ddate" value="${todayStr()}"></label><label class="fld"><span>&nbsp;</span><label class="row" style="padding:11px 0"><input class="chk" type="checkbox" name="dpaid" checked> Already paid</label></label></div>
    <div class="two"><label class="fld"><span>Frequency</span><select name="freq"><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option></select></label><label class="fld"><span>Number of instalments</span><input type="number" name="n" min="1" max="240" value="12" required></label></div>
    <label class="fld"><span>First instalment due</span><input type="date" name="first" required value="${addM(todayStr(), 1)}"></label>
    <div class="row sp" style="margin-top:12px"><span class="lbl">Balloon payments</span><button type="button" class="btn sm" id="addb">${ico('plus')}Add balloon</button></div><div id="bals"></div>
    <div class="card" id="prev" style="margin-top:12px;background:var(--card)"></div>`,
    onInit(ov) {
      const bals = $('#bals', ov), prev = $('#prev', ov), form = $('form', ov);
      const addB = () => { const d = document.createElement('div'); d.className = 'bal'; d.innerHTML = `<input type="date" name="bd" aria-label="Date"><input type="text" name="ba" inputmode="decimal" placeholder="Amount in PKR (e.g. 5 lac)" aria-label="Amount"><button type="button" class="icon-btn" aria-label="Remove">✕</button>`; $('button', d).onclick = () => { d.remove(); calc(); }; bals.appendChild(d); };
      $('#addb', ov).onclick = addB;
      const calc = () => { try { const fd = new FormData(form); const pl = buildPlan(fd, p); prev.innerHTML = `<div class="sm">Each instalment: <b>${money(pl.base, { full: true })}</b> × ${pl.n} ${pl.freq === 'monthly' ? 'months' : 'quarters'}${pl.bal ? ` · balloons ${money(pl.bal)}` : ''}${pl.down ? ` · down ${money(pl.down)}` : ''}</div>`; } catch (x) { prev.innerHTML = `<div class="sm mut">${esc(x.message)}</div>`; } };
      form.addEventListener('input', calc); calc();
    },
    async onSubmit(fd, close) { const pl = buildPlan(fd, p); await DB.put('plans', pl.plan); close(); toast('Plan created'); location.hash = '#/property/' + p.id + '/plan'; refresh(); }
  });
}
function buildPlan(fd, p) {
  const total = readAmt(fd, 'total'), down = readAmt(fd, 'down', false) || 0, n = parseInt(fd.get('n')), freq = fd.get('freq'), first = fd.get('first');
  if (!(n > 0) || !first) throw new Error('Enter the number and first date'); if (down > total) throw new Error('Down payment exceeds total');
  const ds = fd.getAll('bd'), as = fd.getAll('ba'), balloons = []; let bal = 0;
  ds.forEach((d, i) => { const raw = (as[i] || '').trim(); if (!d && !raw) return; const a = parseAmt(raw); if (!d || isNaN(a)) throw new Error('Complete each balloon payment (date and amount)'); balloons.push({ d, a }); bal += a; });
  const rem = total - down - bal; if (rem < 0) throw new Error('Down payment + balloons exceed total');
  const base = Math.floor(rem / n), step = freq === 'monthly' ? 1 : 3, items = [];
  if (down > 0) items.push({ id: uid(), type: 'down', label: 'Down payment', date: fd.get('ddate') || todayStr(), amount: down, paid: !!fd.get('dpaid'), paidDate: fd.get('dpaid') ? (fd.get('ddate') || todayStr()) : null });
  for (let i = 0; i < n; i++) items.push({ id: uid(), type: 'inst', label: `Instalment ${i + 1}/${n}`, date: addM(first, i * step), amount: i === n - 1 ? rem - base * (n - 1) : base, paid: false, paidDate: null });
  balloons.forEach((b, i) => items.push({ id: uid(), type: 'balloon', label: `Balloon payment ${i + 1}`, date: b.d, amount: b.a, paid: false, paidDate: null }));
  return { plan: { id: uid(), propId: p.id, total, freq, items }, base, n, freq, bal, down };
}
function itemForm(pl, it) {
  openModal({ title: 'Edit payment', body: `<label class="fld"><span>Label</span><input type="text" name="label" required value="${esc(it.label)}"></label>${amtField('amt', 'Amount', it.amount)}<label class="fld"><span>Due date</span><input type="date" name="date" required value="${it.date}"></label><label class="row"><input class="chk" type="checkbox" name="paid" ${it.paid ? 'checked' : ''}> Paid</label><div class="hint">Changing an amount adjusts the plan total.</div>`,
    async onSubmit(fd, close) { it.label = fd.get('label').trim(); it.amount = Math.round(readAmt(fd, 'amt')); it.date = fd.get('date'); const pd = !!fd.get('paid'); if (pd && !it.paid) it.paidDate = todayStr(); it.paid = pd; if (!pd) it.paidDate = null; pl.total = pl.items.reduce((a, i) => a + i.amount, 0); await DB.put('plans', pl); close(); refresh(); } });
}

/* ---------- backup ---------- */
const toB64 = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
async function exportAll() {
  const docs = []; for (const d of S.docs) { const b = await DB.get('blobs', d.id); docs.push({ ...d, data: b ? await toB64(b.blob) : null }); }
  const photos = []; for (const pr of S.props) { if (!pr.photoId) continue; const b = await DB.get('blobs', pr.photoId); if (b) photos.push({ id: pr.photoId, data: await toB64(b.blob) }); }
  const out = { app: 'property-tracker', version: 2, exported: new Date().toISOString(), props: S.props, expenses: S.expenses, plans: S.plans, docs, photos, settings: { cur: ST.cur, override: ST.override } };
  const blob = new Blob([JSON.stringify(out)], { type: 'application/json' }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `property-tracker-backup-${todayStr()}.json`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast('Backup downloaded');
}
function importAll() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/json,.json';
  inp.onchange = async () => {
    try {
      const j = JSON.parse(await inp.files[0].text()); if (j.app !== 'property-tracker' || !Array.isArray(j.props)) throw 0;
      if (S.props.length && !await confirmBox('Importing replaces everything currently on this device. Continue?', 'Replace')) return;
      for (const s of DATA_STORES) await DB.clear(s);
      for (const p of j.props) await DB.put('props', p); for (const e of j.expenses || []) await DB.put('expenses', e); for (const p of j.plans || []) await DB.put('plans', p);
      for (const d of j.docs || []) { const { data, ...m } = d; await DB.put('docs', m); if (data) await DB.put('blobs', { id: d.id, blob: await (await fetch(data)).blob() }); }
      for (const ph of j.photos || []) { if (ph.data) await DB.put('blobs', { id: ph.id, blob: await (await fetch(ph.data)).blob() }); }
      if (j.settings) { ST.cur = j.settings.cur || ST.cur; ST.override = j.settings.override || ST.override; saveST(); }
      toast('Backup restored'); await refresh();
    } catch { toast('That file is not a valid backup'); }
  }; inp.click();
}

/* ---------- PIN lock ---------- */
const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
function pad(title, onDone, cancel) {
  const el = $('#lock'); let v = ''; el.hidden = false;
  el.innerHTML = `<div style="font-size:42px">🔒</div><h2>${title}</h2><div class="dots" id="dots">${'<i></i>'.repeat(4)}</div><div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-k="${n}">${n}</button>`).join('')}<button data-k="x" aria-label="Delete">⌫</button><button data-k="0">0</button><button data-k="ok" aria-label="OK">✓</button></div>${cancel ? '<button class="btn" id="pc">Cancel</button>' : ''}`;
  const dots = () => { $('#dots', el).innerHTML = Array.from({ length: Math.max(4, v.length) }, (_, i) => `<i class="${i < v.length ? 'f' : ''}"></i>`).join(''); };
  const go = async () => { if (v.length < 4) return; const ok = await onDone(v); if (ok === false) { v = ''; dots(); $('#dots', el).classList.add('shake'); setTimeout(() => $('#dots', el)?.classList.remove('shake'), 400); } };
  el.onclick = e => { const k = e.target.closest('[data-k]')?.dataset.k; if (e.target.id === 'pc') { el.hidden = true; return; } if (!k) return; if (k === 'x') v = v.slice(0, -1); else if (k === 'ok') return go(); else if (v.length < 6) v += k; dots(); if (v.length === 6) go(); };
  window.onkeydown = e => { if (el.hidden) return; if (/^\d$/.test(e.key) && v.length < 6) { v += e.key; dots(); } else if (e.key === 'Backspace') { v = v.slice(0, -1); dots(); } else if (e.key === 'Enter') go(); };
}
function lockNow() { if (!ST.pinHash) return; pad('Enter PIN', async v => { if (await sha(ST.pinSalt + v) === ST.pinHash) { $('#lock').hidden = true; } else return false; }); }
function setPin() {
  pad('Choose a PIN (4–6 digits)', first => { pad('Confirm PIN', async again => { if (again !== first) return false; ST.pinSalt = uid(); ST.pinHash = await sha(ST.pinSalt + first); saveST(); $('#lock').hidden = true; toast('PIN set'); render(); }, true); }, true);
}
let hiddenAt = 0; document.addEventListener('visibilitychange', () => { if (document.hidden) hiddenAt = Date.now(); else if (ST.pinHash && hiddenAt && Date.now() - hiddenAt > 60000) lockNow(); });

/* ---------- actions ---------- */
let deferredInstall = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; const i = $('#inst'); if (i) i.hidden = false; });
const ACT = {
  addProp: () => propForm(), editProp: d => propForm(propOf(d.id)), updVal: d => valueForm(propOf(d.id)),
  async delProp(d) { const p = propOf(d.id); if (!await confirmBox(`Delete "${p.name}" and all its expenses, documents and plans from this device?`)) return; for (const s of ['expenses', 'docs', 'plans']) for (const x of S[s].filter(x => x.propId === p.id)) { await DB.del(s, x.id); if (s === 'docs') await DB.del('blobs', x.id); } if (p.photoId) await DB.del('blobs', p.photoId); await DB.del('props', p.id); location.hash = '#/properties'; toast('Deleted'); refresh(); },
  async delVal(d) { const p = propOf(d.id); p.history = p.history.filter(h => !(h.d === d.d && String(h.v) === d.v)); await DB.put('props', p); refresh(); },
  addExp: d => expForm(d.id), editExp(d) { const e = S.expenses.find(x => x.id === d.id); expForm(e.propId, e); },
  addDoc: d => docForm(d.id), viewDoc: d => viewDoc(d.id), addPlan: d => planForm(propOf(d.id)),
  async delPlan(d) { if (await confirmBox('Delete this instalment plan?')) { await DB.del('plans', d.id); refresh(); } },
  async paid(d, el) { const pl = S.plans.find(x => x.id === d.plan), it = pl.items.find(x => x.id === d.id); it.paid = el.checked; it.paidDate = el.checked ? todayStr() : null; await DB.put('plans', pl); render(); },
  editItem(d) { const pl = S.plans.find(x => x.id === d.plan); itemForm(pl, pl.items.find(x => x.id === d.id)); },
  cur(d) { if (!rateOf(d.c)) { toast('No ' + d.c + ' rate yet — set one in Settings'); location.hash = '#/settings'; return; } ST.cur = d.c; saveST(); render(); },
  setOv(d) { const v = parseFloat($('#ov-' + d.c).value); if (!(v > 0)) return toast('Enter PKR per 1 ' + d.c); ST.override[d.c] = v; saveST(); render(); toast(d.c + ' rate set'); },
  clrOv(d) { ST.override[d.c] = null; saveST(); render(); },
  async refreshRates() { toast('Refreshing…'); const ok = await refreshRates(true); toast(ok ? 'Rates updated' : 'Could not reach rate service'); render(); },
  async saveDims(d) { const p = propOf(d.id); const w = parseFloat($('#pw')?.value), de = parseFloat($('#pd')?.value); if (!(w > 0 && de > 0)) return toast('Enter width and depth in feet'); p.widthFt = w; p.depthFt = de; p.roadSide = $('#pr')?.value || 'S'; await DB.put('props', p); toast('Plot updated'); refresh(); },
  async setPhoto(d) { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.onchange = async () => { const f = inp.files[0]; if (!f) return; const p = propOf(d.id); if (p.photoId) await DB.del('blobs', p.photoId); const id = uid(); await DB.put('blobs', { id, blob: f }); p.photoId = id; await DB.put('props', p); toast('Photo saved'); refresh(); }; inp.click(); },
  async clrPhoto(d) { const p = propOf(d.id); if (p.photoId) await DB.del('blobs', p.photoId); p.photoId = null; await DB.put('props', p); refresh(); },
  rm(d, el) { ST.reduceMotion = el.checked; saveST(); },
  export: exportAll, import: importAll, setPin,
  async rmPin() { if (await confirmBox('Remove the PIN lock?', 'Remove')) { ST.pinHash = ST.pinSalt = null; saveST(); render(); } },
  async wipe() { if (await confirmBox('This permanently erases all properties, documents and plans on this device. Export a backup first if unsure.', 'Erase everything')) { for (const s of STORES) await DB.clear(s); await refresh(); toast('All data erased'); } },
  async install() { if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; } }
};
Object.assign(ACT, window.EXTRA_ACT || {});
document.addEventListener('click', e => { const a = e.target.closest('[data-act]'); if (!a || a.tagName === 'INPUT') return; e.preventDefault?.(); const f = ACT[a.dataset.act]; f && f(a.dataset, a, e); });
document.addEventListener('change', e => { const a = e.target.closest('input[data-act]'); if (a) ACT[a.dataset.act]?.(a.dataset, a, e); });
$('#lockbtn').onclick = lockNow;

/* ---------- boot ---------- */
(async function () {
  try { await DB.open(); await loadAll(); if (typeof aiLoad === 'function') await aiLoad(); } catch (e) { $('#view').innerHTML = '<div class="card empty"><h2>Storage unavailable</h2><p>This browser blocked local storage, so the app cannot save data. Try a normal (non-private) window.</p></div>'; return; }
  navigator.storage?.persist?.();
  render(true); lockNow(); bindSwipe();
  refreshRates().then(() => render(false));
})();
