'use strict';
/* Assistant (chat + tools + history), value estimates and the add-property wizard.
   Loaded before app.js; everything here only touches app.js globals at call time. */
const AIS = { cfg: { provider: 'auto', key: '', model: '' }, loaded: false, chats: [], cur: null, busy: false, ctl: null, pending: null, live: null };
const AI_SUGGEST = ["What's my portfolio worth?", 'Which instalment is due next?', 'Summarise my expenses this year', 'Add an expense to one of my properties'];
async function aiLoad() {
  if (AIS.loaded) return;
  try { const c = await DB.get('kv', 'ai'); if (c) Object.assign(AIS.cfg, { provider: c.provider || 'auto', key: c.key || '', model: c.model || '' }); AIS.chats = (await DB.all('chats')).sort((a, b) => b.updated - a.updated); } catch { }
  AIS.loaded = true;
}
const aiSaveCfg = () => DB.put('kv', { id: 'ai', ...AIS.cfg });
const aiReady = () => !!(AIS.cfg.key && AI.resolve(AIS.cfg));
const aiLabel = () => { const r = AI.resolve(AIS.cfg); return r ? `${AI.PROVIDERS[r.prov].name} · ${r.model}` : ''; };

/* ---------- tools the assistant may call ---------- */
const fnum = (v, name, req = true) => { if (v == null || v === '') { if (req) throw new Error(name + ' is required'); return null; } const n = typeof v === 'number' ? v : parseAmt(String(v)); if (!isFinite(n) || n < 0) throw new Error(name + ' must be a positive number in PKR'); return Math.round(n); };
const fdate = (v, req = false) => { if (!v) { if (req) throw new Error('date is required'); return todayStr(); } if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('dates must be YYYY-MM-DD'); return v; };
function findProp(ref) {
  if (!ref) throw new Error('property is required (name or id)');
  const r = String(ref).trim().toLowerCase();
  let m = S.props.filter(p => p.id === ref || p.name.toLowerCase() === r);
  if (!m.length) m = S.props.filter(p => p.name.toLowerCase().includes(r) || (r.length > 2 && r.includes(p.name.toLowerCase())));
  if (m.length > 1) throw new Error('Ambiguous property "' + ref + '": ' + m.map(p => p.name).join(', '));
  if (!m.length) throw new Error('No property matches "' + ref + '". Existing: ' + (S.props.map(p => p.name).join(', ') || 'none'));
  return m[0];
}
const histOut = p => hist(p).map(h => ({ date: h.d, value_pkr: h.v, purchase: !!h.init, ai_estimate: !!h.ai, note: h.note || undefined }));
const planOut = pl => ({ id: pl.id, property: propOf(pl.propId)?.name, total_pkr: pl.total, paid_pkr: planPaid(pl), remaining_pkr: pl.total - planPaid(pl), frequency: pl.freq, items: [...pl.items].sort((a, b) => a.date < b.date ? -1 : 1).map((i, n) => ({ number: n + 1, label: i.label, type: i.type, due: i.date, amount_pkr: i.amount, paid: i.paid, paid_date: i.paidDate })) });
const expOut = e => ({ id: e.id, property: propOf(e.propId)?.name, category: e.category, description: e.title || undefined, amount_pkr: e.amount, date: e.date, recurring: e.recurring || 'none' });
const docOut = d => ({ property: propOf(d.propId)?.name, type: DOCT[d.type], title: d.title || undefined, file: d.name, kb: Math.round(d.size / 1024), added: d.added?.slice(0, 10) });
function propOut(p) {
  const v = curVal(p), ex = S.expenses.filter(e => e.propId === p.id);
  return { id: p.id, name: p.name, type: TYPES[p.type][1], society_or_city: p.city || undefined, size: p.size ? `${p.size} ${p.unit}` : undefined, size_sq_ft: p.size ? Math.round(p.size * UNITS[p.unit]) : undefined, purchase_date: p.purchaseDate, purchase_price_pkr: p.price, current_value_pkr: v, has_valuation: hasVal(p), valuation_note: hasVal(p) ? undefined : 'no valuation recorded; current_value_pkr is the purchase price', gain_pkr: hasVal(p) ? v - p.price : undefined, gain_pct: hasVal(p) && p.price ? +((v - p.price) / p.price * 100).toFixed(1) : undefined, pinned_location: p.lat != null, notes: p.notes || undefined, value_history: histOut(p), expenses_total_pkr: ex.reduce((a, e) => a + e.amount, 0), instalment_plans: plansOf(p.id).length, documents: S.docs.filter(d => d.propId === p.id).length };
}
const reload = async () => { await loadAll(); if (!location.hash.startsWith('#/ai')) render(false); };
const M = (n) => money(n, { full: true });
const objSchema = (props, required = []) => ({ type: 'object', properties: props, required });
const sP = { type: 'string', description: 'Property name (or id)' };
const buildTools = () => [
  { name: 'get_portfolio_summary', description: 'Totals for the whole portfolio: cost, current value, gain, expenses, instalments outstanding, next due payment, exchange rates.', parameters: objSchema({}), exec: () => { const t = totals(), nd = allDue()[0]; return { properties: S.props.length, total_cost_pkr: t.cost, total_current_value_pkr: t.val, gain_pkr: t.gain, gain_pct: +t.pct.toFixed(1), properties_without_valuation: S.props.filter(p => !hasVal(p)).map(p => p.name), expenses_total_pkr: S.expenses.reduce((a, e) => a + e.amount, 0), instalments_remaining_pkr: S.plans.reduce((a, p) => a + p.total - planPaid(p), 0), next_instalment: nd ? { property: nd.p.name, label: nd.label, due: nd.date, amount_pkr: nd.amount, overdue: daysFrom(nd.date) < 0 } : null, display_currency: cx(), pkr_per_gbp: rateOf('GBP') ? +(1 / rateOf('GBP')).toFixed(2) : null, pkr_per_usd: rateOf('USD') ? +(1 / rateOf('USD')).toFixed(2) : null, today: todayStr() }; } },
  { name: 'list_properties', description: 'List every property with values, gains, value history and counts. Amounts are PKR.', parameters: objSchema({}), exec: () => S.props.map(propOut) },
  { name: 'get_property', description: 'Full detail for one property: facts, value history, expenses, instalment plans and the documents list (names only; file contents are never available).', parameters: objSchema({ property: sP }, ['property']), exec: a => { const p = findProp(a.property); return { ...propOut(p), expenses: S.expenses.filter(e => e.propId === p.id).map(expOut), plans: plansOf(p.id).map(planOut), documents_list: S.docs.filter(d => d.propId === p.id).map(docOut) }; } },
  { name: 'list_expenses', description: 'Expenses, property tax and bills (PKR). Optionally for one property.', parameters: objSchema({ property: sP }), exec: a => { const p = a.property ? findProp(a.property) : null; return S.expenses.filter(e => !p || e.propId === p.id).sort((x, y) => x.date < y.date ? 1 : -1).map(expOut); } },
  { name: 'list_instalment_plans', description: 'Instalment plans with every scheduled payment, paid state and remaining amount.', parameters: objSchema({ property: sP }), exec: a => { const p = a.property ? findProp(a.property) : null; return S.plans.filter(x => !p || x.propId === p.id).map(planOut); } },
  { name: 'list_documents', description: 'Names and types of stored documents (registry, fard, allotment, transfer letter, NOC). Contents are not readable.', parameters: objSchema({ property: sP }), exec: a => { const p = a.property ? findProp(a.property) : null; return S.docs.filter(d => !p || d.propId === p.id).map(docOut); } },

  { name: 'add_property', write: true, description: 'Add a new property. All money in PKR (1 crore = 10,000,000; 1 lac = 100,000).', parameters: objSchema({ name: { type: 'string' }, type: { type: 'string', enum: Object.keys(TYPES) }, city: { type: 'string', description: 'Society and/or city, e.g. DHA Lahore' }, size: { type: 'number' }, unit: { type: 'string', enum: Object.keys(UNITS) }, purchase_date: { type: 'string', description: 'YYYY-MM-DD' }, purchase_price_pkr: { type: 'number' }, current_value_pkr: { type: 'number', description: 'Only if the user states one' }, notes: { type: 'string' } }, ['name', 'type', 'purchase_date', 'purchase_price_pkr']),
    describe: a => `Add ${TYPES[a.type]?.[1] || a.type} “${a.name}”${a.city ? ' in ' + a.city : ''}${a.size ? ', ' + a.size + ' ' + (a.unit || 'marla') : ''} — bought ${a.purchase_date} for ${M(+a.purchase_price_pkr)}${a.current_value_pkr ? ', valued ' + M(+a.current_value_pkr) : ''}`,
    async exec(a) { if (!TYPES[a.type]) throw new Error('type must be one of ' + Object.keys(TYPES).join(', ')); const price = fnum(a.purchase_price_pkr, 'purchase_price_pkr'), date = fdate(a.purchase_date, true), cv = fnum(a.current_value_pkr, 'current_value_pkr', false); const o = { id: uid(), name: String(a.name || '').trim() || 'Untitled', type: a.type, city: (a.city || '').trim(), size: +a.size || 0, unit: UNITS[a.unit] ? a.unit : 'marla', purchaseDate: date, price, notes: (a.notes || '').trim(), lat: null, lng: null, history: [{ d: date, v: price, init: true }], photoId: null, widthFt: null, depthFt: null, roadSide: 'S' }; if (cv != null && cv !== price) o.history.push({ d: todayStr() > date ? todayStr() : date, v: cv }); await DB.put('props', o); await reload(); if (cv == null) autoEstimate(propOf(o.id), { force: true }); return { ok: true, id: o.id, name: o.name, note: cv == null ? 'The app will now estimate its current value automatically.' : undefined }; } },
  { name: 'update_property', write: true, description: 'Change facts of an existing property (not its value; use add_value for that).', parameters: objSchema({ property: sP, name: { type: 'string' }, type: { type: 'string', enum: Object.keys(TYPES) }, city: { type: 'string' }, size: { type: 'number' }, unit: { type: 'string', enum: Object.keys(UNITS) }, purchase_date: { type: 'string' }, purchase_price_pkr: { type: 'number' }, notes: { type: 'string' } }, ['property']),
    describe: a => { const f = []; ['name', 'type', 'city', 'size', 'unit', 'purchase_date', 'notes'].forEach(k => a[k] != null && f.push(`${k.replace('_', ' ')} → ${a[k]}`)); if (a.purchase_price_pkr != null) f.push('purchase price → ' + M(+a.purchase_price_pkr)); return `Update “${a.property}”: ${f.join(', ') || 'no changes'}`; },
    async exec(a) { const p = findProp(a.property); if (a.type) { if (!TYPES[a.type]) throw new Error('bad type'); p.type = a.type; } if (a.name) p.name = String(a.name).trim(); if (a.city != null) p.city = String(a.city).trim(); if (a.size != null) p.size = +a.size || 0; if (a.unit && UNITS[a.unit]) p.unit = a.unit; if (a.notes != null) p.notes = String(a.notes); const init = p.history.find(h => h.init); if (a.purchase_date) { p.purchaseDate = fdate(a.purchase_date); if (init) init.d = p.purchaseDate; } if (a.purchase_price_pkr != null) { p.price = fnum(a.purchase_price_pkr, 'purchase_price_pkr'); if (init) init.v = p.price; } await DB.put('props', p); await reload(); return { ok: true, property: p.name }; } },
  { name: 'add_value', write: true, description: 'Record a new current value (valuation) for a property in PKR.', parameters: objSchema({ property: sP, value_pkr: { type: 'number' }, date: { type: 'string', description: 'YYYY-MM-DD, default today' }, note: { type: 'string' } }, ['property', 'value_pkr']),
    describe: a => `Set value of “${a.property}” to ${M(+a.value_pkr)} as of ${a.date || todayStr()}${a.note ? ' (' + a.note + ')' : ''}`,
    async exec(a) { const p = findProp(a.property), v = fnum(a.value_pkr, 'value_pkr'), d = fdate(a.date); p.history = p.history.filter(h => h.init || h.d !== d); p.history.push({ d, v, note: (a.note || '').trim() || undefined }); await DB.put('props', p); await reload(); return { ok: true, property: p.name, value_pkr: v, date: d }; } },
  { name: 'add_expense', write: true, description: 'Log an expense, property tax or bill against a property (PKR).', parameters: objSchema({ property: sP, category: { type: 'string', enum: EXPC }, amount_pkr: { type: 'number' }, date: { type: 'string' }, description: { type: 'string' }, recurring: { type: 'string', enum: ['none', 'monthly', 'quarterly', 'yearly'] } }, ['property', 'category', 'amount_pkr']),
    describe: a => `Add expense to “${a.property}”: ${a.category} ${M(+a.amount_pkr)} on ${a.date || todayStr()}${a.recurring && a.recurring !== 'none' ? ' (' + a.recurring + ')' : ''}${a.description ? ' — ' + a.description : ''}`,
    async exec(a) { const p = findProp(a.property); const e = { id: uid(), propId: p.id, category: EXPC.includes(a.category) ? a.category : 'Other', title: (a.description || '').trim(), amount: fnum(a.amount_pkr, 'amount_pkr'), date: fdate(a.date), recurring: ['monthly', 'quarterly', 'yearly'].includes(a.recurring) ? a.recurring : 'none' }; await DB.put('expenses', e); await reload(); return { ok: true, id: e.id }; } },
  { name: 'update_expense', write: true, description: 'Edit an existing expense by its id (from list_expenses).', parameters: objSchema({ expense_id: { type: 'string' }, category: { type: 'string', enum: EXPC }, amount_pkr: { type: 'number' }, date: { type: 'string' }, description: { type: 'string' }, recurring: { type: 'string', enum: ['none', 'monthly', 'quarterly', 'yearly'] } }, ['expense_id']),
    describe: a => { const e = S.expenses.find(x => x.id === a.expense_id); return `Edit expense ${e ? '“' + (e.title || e.category) + '” (' + M(e.amount) + ')' : a.expense_id}: ` + ['category', 'date', 'description', 'recurring'].filter(k => a[k] != null).map(k => `${k} → ${a[k]}`).concat(a.amount_pkr != null ? ['amount → ' + M(+a.amount_pkr)] : []).join(', '); },
    async exec(a) { const e = S.expenses.find(x => x.id === a.expense_id); if (!e) throw new Error('Unknown expense_id'); if (a.category) e.category = EXPC.includes(a.category) ? a.category : 'Other'; if (a.amount_pkr != null) e.amount = fnum(a.amount_pkr, 'amount_pkr'); if (a.date) e.date = fdate(a.date); if (a.description != null) e.title = String(a.description); if (a.recurring) e.recurring = a.recurring; await DB.put('expenses', e); await reload(); return { ok: true }; } },
  { name: 'add_instalment_plan', write: true, description: 'Create an instalment plan: optional down payment, equal monthly or quarterly instalments and optional balloon payments (PKR).', parameters: objSchema({ property: sP, total_pkr: { type: 'number' }, down_payment_pkr: { type: 'number' }, down_payment_paid: { type: 'boolean' }, down_payment_date: { type: 'string' }, frequency: { type: 'string', enum: ['monthly', 'quarterly'] }, count: { type: 'integer', description: 'Number of regular instalments' }, first_due_date: { type: 'string' }, balloons: { type: 'array', items: { type: 'object', properties: { date: { type: 'string' }, amount_pkr: { type: 'number' } } } } }, ['property', 'total_pkr', 'frequency', 'count', 'first_due_date']),
    describe: a => `Create ${a.frequency} instalment plan for “${a.property}”: total ${M(+a.total_pkr)}${a.down_payment_pkr ? ', down ' + M(+a.down_payment_pkr) : ''}, ${a.count} instalments from ${a.first_due_date}${a.balloons?.length ? ', ' + a.balloons.length + ' balloon(s)' : ''}`,
    async exec(a) { const p = findProp(a.property), fd = new FormData(); fd.set('total', String(fnum(a.total_pkr, 'total_pkr'))); fd.set('total_cur', 'PKR'); if (a.down_payment_pkr) { fd.set('down', String(fnum(a.down_payment_pkr, 'down_payment_pkr'))); fd.set('down_cur', 'PKR'); } fd.set('ddate', fdate(a.down_payment_date)); if (a.down_payment_paid !== false) fd.set('dpaid', 'on'); fd.set('freq', a.frequency === 'quarterly' ? 'quarterly' : 'monthly'); fd.set('n', String(parseInt(a.count))); fd.set('first', fdate(a.first_due_date, true)); (a.balloons || []).forEach(b => { fd.append('bd', fdate(b.date, true)); fd.append('ba', String(fnum(b.amount_pkr, 'balloon amount'))); }); const pl = buildPlan(fd, p); await DB.put('plans', pl.plan); await reload(); return { ok: true, plan_id: pl.plan.id, instalment_pkr: pl.base, payments: pl.plan.items.length }; } },
  { name: 'mark_instalment_paid', write: true, description: 'Mark one scheduled payment as paid (or unpaid). Identify it by 1-based number or label as returned by list_instalment_plans.', parameters: objSchema({ property: sP, instalment: { type: 'string', description: 'Number (1-based, by due date) or label like "Instalment 3/12"' }, paid: { type: 'boolean' }, date: { type: 'string' } }, ['property', 'instalment']),
    describe: a => `Mark “${a.instalment}” of ${a.property} as ${a.paid === false ? 'unpaid' : 'paid'}${a.date ? ' on ' + a.date : ''}`,
    async exec(a) { const p = findProp(a.property); let hit = null; for (const pl of plansOf(p.id)) { const items = [...pl.items].sort((x, y) => x.date < y.date ? -1 : 1); const k = parseInt(a.instalment); const it = (String(k) === String(a.instalment).trim() ? items[k - 1] : null) || items.find(i => i.label.toLowerCase() === String(a.instalment).toLowerCase()) || items.find(i => i.label.toLowerCase().includes(String(a.instalment).toLowerCase())); if (it) { hit = { pl, it }; break; } } if (!hit) throw new Error('No matching instalment'); hit.it.paid = a.paid !== false; hit.it.paidDate = hit.it.paid ? fdate(a.date) : null; await DB.put('plans', hit.pl); await reload(); return { ok: true, label: hit.it.label, paid: hit.it.paid }; } }
];
let _TL; const toolList = () => _TL ||= buildTools();
const aiSystem = () => `You are the built-in assistant of Jaidad, a private tracker for property holdings in Pakistan. Today is ${todayStr()}. The user's display currency is ${cx()}, but every stored amount is in PKR (1 lac = 100,000 PKR; 1 crore = 10,000,000 PKR; convert phrases like "2.5 crore" yourself).
Use the tools to read the user's data before answering questions about it — never guess or invent properties, values, expenses or news. To change data call the matching write tool; the app shows the user a confirmation card and only applies the change if they approve, so briefly say what you are about to do and then call the tool. Resolve properties by name. A property with has_valuation=false has no recorded valuation (its current value is just the purchase price) — say so. You cannot browse the web and cannot read document contents (only the list of documents). Be concise; use short markdown (bold, lists, tables) and state currencies explicitly (format large PKR as crore/lac).`;

/* ---------- chat state + persistence ---------- */
const newChat = () => ({ id: uid(), title: 'New chat', created: Date.now(), updated: Date.now(), messages: [], fresh: true });
const saveChat = async () => { const c = AIS.cur; if (!c || !c.messages.length) return; c.updated = Date.now(); delete c.fresh; await DB.put('chats', { id: c.id, title: c.title, created: c.created, updated: c.updated, messages: c.messages }); if (!AIS.chats.find(x => x.id === c.id)) AIS.chats.unshift(c); AIS.chats.sort((a, b) => b.updated - a.updated); };
const mkTitle = t => { t = t.replace(/\s+/g, ' ').trim(); return t.length > 44 ? t.slice(0, 42).trimEnd() + '…' : t || 'New chat'; };
const relTime = ts => { const d = (Date.now() - ts) / 6e4; return d < 1 ? 'just now' : d < 60 ? Math.round(d) + ' min ago' : d < 1440 ? Math.round(d / 60) + ' h ago' : new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };

/* ---------- chat rendering ---------- */
const SEND_IC = '<svg viewBox="0 0 24 24"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/></svg>', STOP_IC = '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2.5" fill="currentColor" stroke="none"/></svg>';
function msgHtml(m, i, msgs) {
  if (m.role === 'user') return `<div class="msg user"><div class="bub">${esc(m.text).replace(/\n/g, '<br>')}</div></div>`;
  if (m.role === 'note') return `<div class="msg note">${esc(m.text)}</div>`;
  if (m.role !== 'assistant') return '';
  const res = {}; msgs.slice(i + 1).forEach(x => x.role === 'tool' && x.results.forEach(r => res[r.id] = r.result));
  const calls = (m.toolCalls || []).map(c => {
    const t = toolList().find(x => x.name === c.name);
    if (!t) return '';
    if (!t.write) return `<div class="toolchip"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>Looked up ${esc(c.name.replace(/^(get|list)_/, '').replace(/_/g, ' '))}${c.args?.property ? ' · ' + esc(c.args.property) : ''}</div>`;
    const r = res[c.id], pend = AIS.pending?.id === c.id;
    let state = pend ? 'pending' : !r ? 'stale' : r.cancelled ? 'declined' : r.error ? 'failed' : 'done';
    let desc = ''; try { desc = t.describe(c.args || {}); } catch { desc = c.name; }
    const foot = pend ? `<div class="row" style="margin-top:10px"><button class="btn sm pri" data-act="aiOk">Confirm</button><button class="btn sm" data-act="aiNo">Decline</button></div>` : `<div class="ac-state ${state}">${state === 'done' ? '✓ Saved' : state === 'declined' ? 'Declined' : state === 'failed' ? '✕ ' + esc(r.error) : 'Not applied'}</div>`;
    return `<div class="actcard ${state}"><div class="lbl">${pend ? 'Confirm change' : 'Change'}</div><div class="ac-d">${esc(desc)}</div>${foot}</div>`;
  }).join('');
  return `<div class="msg asst">${m.text ? `<div class="md">${AI.md(m.text)}</div>` : ''}${calls}</div>`;
}
const liveHtml = () => AIS.live ? `<div class="msg asst live"><div class="md" id="live-md">${AIS.live.text ? AI.md(AIS.live.text) : ''}</div><div class="typing" ${AIS.live.text ? 'hidden' : ''}><i></i><i></i><i></i></div></div>` : '';
function threadHtml() {
  const c = AIS.cur;
  if (!c || !c.messages.length) {
    if (!aiReady()) return `<div class="chat-empty"><div class="spark">${ico('ai')}</div><h2>Ask anything about your properties</h2><p>Connect your own AI key once — it stays in this device's private storage, never in the code.</p><a class="btn cta" href="#/settings">Add API key</a></div>`;
    return `<div class="chat-empty"><div class="spark">${ico('ai')}</div><h2>How can I help?</h2><p>I can read your whole portfolio and add or update properties, values, expenses and instalments — always asking you first.</p><div class="chips">${AI_SUGGEST.map(q => `<button class="chip" data-act="aiSuggest" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div><div class="xs mut" style="margin-top:14px">${esc(aiLabel())}</div></div>`;
  }
  return c.messages.map((m, i, a) => msgHtml(m, i, a)).join('') + liveHtml();
}
function vAI() {
  const title = AIS.cur?.messages.length ? esc(AIS.cur.title) : 'Assistant';
  return `<div class="chat-head"><div class="ch-t"><span class="spark sm">${ico('ai')}</span><b>${title}</b></div><div class="row"><button class="btn sm" data-act="aiHistory">${AIS.chats.length ? 'History' : 'History'}</button><button class="btn sm pri" data-act="aiNew">New chat</button></div></div>
  <div id="thread" class="thread">${threadHtml()}</div>
  <form class="chat-composer" id="composer" autocomplete="off"><textarea id="ci" rows="1" placeholder="${aiReady() ? 'Message your assistant…' : 'Add an API key in Settings to chat'}" ${aiReady() ? '' : 'disabled'} enterkeyhint="send"></textarea><button class="send" id="sendbtn" aria-label="Send">${AIS.busy ? STOP_IC : SEND_IC}</button></form>`;
}
function aiScroll(force) { const near = innerHeight + scrollY > document.body.scrollHeight - 220; if (force || near) scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }); }
function renderThread(force) { const t = $('#thread'); if (!t) return; t.innerHTML = threadHtml(); const sb = $('#sendbtn'); if (sb) sb.innerHTML = AIS.busy ? STOP_IC : SEND_IC; aiScroll(force); }
function aiAfterRender() {
  const ci = $('#ci'), f = $('#composer'); if (!ci) return;
  const grow = () => { ci.style.height = 'auto'; ci.style.height = Math.min(ci.scrollHeight, 150) + 'px'; };
  ci.addEventListener('input', grow);
  ci.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer:coarse)').matches) { e.preventDefault(); f.requestSubmit(); } });
  f.addEventListener('submit', e => { e.preventDefault(); if (AIS.busy) return aiStop(); const t = ci.value.trim(); if (!t) return; ci.value = ''; grow(); aiSend(t); });
  if (AIS.cur?.messages.length) scrollTo(0, document.body.scrollHeight);
}
function aiStop() { AIS.ctl?.abort(); if (AIS.pending) { AIS.pending.resolve(false); AIS.pending = null; } }
async function aiSend(text) {
  if (!aiReady()) { toast('Add an API key in Settings first'); location.hash = '#/settings'; return; }
  if (AIS.busy) return;
  if (!AIS.cur) AIS.cur = newChat();
  const c = AIS.cur; if (!c.messages.length) c.title = mkTitle(text);
  c.messages.push({ role: 'user', text }); await saveChat();
  AIS.busy = true; AIS.ctl = new AbortController(); AIS.live = { text: '' }; renderThread(true);
  const head = $('.chat-head .ch-t b'); if (head) head.textContent = c.title;
  let raf = 0;
  const hooks = {
    onStart() { AIS.live = { text: '' }; renderThread(); },
    onText(t) { AIS.live.text = t; if (!raf) raf = requestAnimationFrame(() => { raf = 0; const m = $('#live-md'); if (m) { m.innerHTML = AI.md(AIS.live?.text || ''); const ty = $('.live .typing'); if (ty) ty.hidden = true; aiScroll(); } }); },
    onAssistant() { AIS.live = null; renderThread(); },
    onRead() { },
    confirm(call) { return new Promise(res => { AIS.pending = { id: call.id, resolve: res }; renderThread(true); }); },
    onResult() { AIS.pending = null; saveChat(); renderThread(); },
    onTool() { saveChat(); AIS.live = { text: '' }; renderThread(); }
  };
  try { await AI.agent({ cfg: AIS.cfg, system: aiSystem(), tools: toolList(), hist: c.messages, hooks, signal: AIS.ctl.signal }); }
  catch (e) { if (e.name !== 'AbortError') c.messages.push({ role: 'note', text: String(e.message || e) }); }
  AIS.busy = false; AIS.live = null; AIS.pending = null; AIS.ctl = null; await saveChat(); if (AIS.cur === c) renderThread(true);
}
function aiHistory() {
  const root = $('#modal-root'), ov = document.createElement('div'); ov.className = 'ov drawer-ov';
  const draw = () => {
    ov.innerHTML = `<aside class="drawer"><header><h3>Conversations</h3><button class="icon-btn" data-x aria-label="Close">✕</button></header><button class="btn pri" data-n style="margin:0 16px 8px">New chat</button><div class="dlist">${AIS.chats.length ? AIS.chats.map(c => `<div class="dc ${AIS.cur?.id === c.id ? 'on' : ''}" data-id="${c.id}"><div class="dc-t"><b>${esc(c.title)}</b><span class="xs mut">${relTime(c.updated)} · ${c.messages.filter(m => m.role === 'user').length} message${c.messages.filter(m => m.role === 'user').length === 1 ? '' : 's'}</span></div><button class="icon-btn" data-ren="${c.id}" aria-label="Rename">✎</button><button class="icon-btn" data-del="${c.id}" aria-label="Delete">🗑</button></div>`).join('') : '<p class="mut sm" style="padding:16px">No saved conversations yet. They appear here as you chat.</p>'}</div></aside>`;
  };
  draw(); root.appendChild(ov);
  const close = () => { ov.classList.add('closing'); setTimeout(() => ov.remove(), 220); };
  ov.addEventListener('click', async e => {
    if (e.target === ov || e.target.closest('[data-x]')) return close();
    if (e.target.closest('[data-n]')) { close(); return ACT.aiNew(); }
    const ren = e.target.closest('[data-ren]'), del = e.target.closest('[data-del]'), row = e.target.closest('.dc');
    if (ren) { const c = AIS.chats.find(x => x.id === ren.dataset.ren); openModal({ title: 'Rename chat', body: `<label class="fld"><span>Title</span><input type="text" name="t" required maxlength="80" value="${esc(c.title)}"></label>`, async onSubmit(fd, cl) { c.title = fd.get('t').trim() || c.title; await DB.put('chats', { id: c.id, title: c.title, created: c.created, updated: c.updated, messages: c.messages }); cl(); draw(); if (location.hash === '#/ai') render(false); } }); return; }
    if (del) { const c = AIS.chats.find(x => x.id === del.dataset.del); if (await confirmBox(`Delete “${c.title}”? This can't be undone.`)) { await DB.del('chats', c.id); AIS.chats = AIS.chats.filter(x => x.id !== c.id); if (AIS.cur?.id === c.id) AIS.cur = null; draw(); if (location.hash === '#/ai') render(false); } return; }
    if (row) { const c = AIS.chats.find(x => x.id === row.dataset.id); if (AIS.busy) { toast('Wait for the current reply to finish'); return; } AIS.cur = c; close(); location.hash === '#/ai' ? render(false) : (location.hash = '#/ai'); }
  });
}

/* ---------- Settings card ---------- */
function aiSettingsCard() {
  const c = AIS.cfg, det = AI.detect(c.key), r = AI.resolve(c);
  return `<section class="card"><h3 style="font-size:16px">AI assistant</h3><p class="mut sm" style="margin:4px 0 12px">Paste your own API key (OpenAI, xAI Grok, Google Gemini or Anthropic). It is stored only in this browser's private database on this device — never in the app's code or in backups — and requests go straight from your device to the provider.</p>
  <label class="fld"><span>Provider</span><select id="ai-prov"><option value="auto" ${c.provider === 'auto' ? 'selected' : ''}>Auto-detect from key</option>${Object.entries(AI.PROVIDERS).map(([k, v]) => `<option value="${k}" ${c.provider === k ? 'selected' : ''}>${v.name}</option>`).join('')}</select></label>
  <label class="fld"><span>API key ${c.key ? '<b class="pos" style="text-transform:none;letter-spacing:0">· saved</b>' : ''}</span><div class="row"><input type="password" id="ai-key" placeholder="${c.key ? '••••••••' + esc(c.key.slice(-4)) + ' (leave blank to keep)' : 'sk-…  xai-…  AIza…  AQ.…  sk-ant-…'}" autocomplete="off" spellcheck="false" style="flex:1"><button class="btn sm" data-act="aiShowKey" type="button">Show</button></div><div class="hint" id="ai-det">${r ? 'Using ' + esc(AI.PROVIDERS[r.prov].name) + (c.provider === 'auto' ? ' (detected from key)' : '') : det ? '' : c.key ? 'Key format not recognised — pick a provider above.' : 'Key prefix tells us the provider: sk-ant- Anthropic · xai- Grok · AIza or AQ. Gemini · sk- OpenAI.'}</div></label>
  <label class="fld"><span>Model</span><div class="row"><input type="text" id="ai-model" list="ai-models" placeholder="${esc(r ? AI.PROVIDERS[r.prov].model : 'default per provider')}" value="${esc(c.model)}" style="flex:1"><button class="btn sm" data-act="aiModels" type="button">Load list</button></div><datalist id="ai-models"></datalist></label>
  <div class="row wrap"><button class="btn pri" data-act="aiSaveKey">Save</button><button class="btn" data-act="aiTest">Test</button>${c.key ? '<button class="btn dng" data-act="aiRemoveKey">Remove key</button>' : ''}</div><div class="hint" id="ai-msg"></div></section>`;
}
function aiFormCfg() { const key = ($('#ai-key')?.value || '').trim() || AIS.cfg.key; return { provider: $('#ai-prov')?.value || 'auto', key, model: ($('#ai-model')?.value || '').trim() }; }
const aiMsg = (t, bad) => { const m = $('#ai-msg'); if (m) { m.textContent = t; m.style.color = bad ? 'var(--neg)' : 'var(--mut)'; } };

/* ---------- automatic value estimates (always labelled as an AI estimate, never a fact) ---------- */
const EST = { run: {}, err: {}, tried: {} }, EST_DAYS = 7;
const estAge = h => (Date.now() - (h.at || new Date(h.d + 'T12:00').getTime())) / 864e5;
function estStale(p) {
  const hs = hist(p), ai = [...hs].reverse().find(h => h.ai), man = [...hs].reverse().find(h => !h.init && !h.ai);
  if (man && estAge(man) < EST_DAYS && (!ai || man.d >= ai.d)) return false; // a recent manual value beats re-asking
  return !ai || estAge(ai) > EST_DAYS;
}
const lastAi = p => { const h = hist(p).at(-1); return h && h.ai ? h : null; };
function estRepaint() {
  const h = location.hash;
  if (h.startsWith('#/ai') || h.startsWith('#/settings') || $('#modal-root .ov')) return;
  if (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
  render(false);
}
async function autoEstimate(p, { force = false } = {}) {
  if (!p || EST.run[p.id] || !aiReady()) return;
  if (!force) { if (!estStale(p)) return; if (EST.tried[p.id] && Date.now() - EST.tried[p.id] < 10 * 6e4) return; }
  EST.tried[p.id] = Date.now(); EST.run[p.id] = true; EST.err[p.id] = ''; estRepaint();
  try {
    let heads = []; try { const n = p.city ? await fetchNews(p.city) : null; heads = (n?.items || []).slice(0, 6); } catch { }
    const sq = p.size ? Math.round(p.size * UNITS[p.unit]) : null, pd = p.type === 'plot' ? plotDims(p) : null;
    const facts = { type: TYPES[p.type][1], society_or_city: p.city || 'unknown', size: p.size ? `${p.size} ${p.unit} (${sq} sq ft)` : 'unknown', plot_dimensions_ft: pd ? `${pd.w} x ${pd.d}` : undefined, purchase_date: p.purchaseDate, purchase_price_pkr: p.price, recorded_value_history: histOut(p).map(h => `${h.date}: ${h.value_pkr}${h.ai_estimate ? ' (earlier AI estimate)' : h.purchase ? ' (purchase)' : ' (owner-entered)'}`), today: todayStr() };
    const prompt = `Estimate the current market value of this Pakistani property.\nFACTS: ${JSON.stringify(facts)}\nRECENT AREA HEADLINES (Google News, may be irrelevant): ${heads.length ? JSON.stringify(heads.map(h => `${h.title} — ${h.source || ''} ${h.date || ''}`)) : 'none available'}\nIf you can search the web, look for recent asking/sold prices for this society, size and type. Otherwise rely on general market knowledge, the facts and the headlines, and be honest about uncertainty. Reply with ONLY a JSON object: {"low_pkr":number,"high_pkr":number,"mid_pkr":number,"confidence":"low"|"medium"|"high","rationale":"1-2 short sentences"}. Whole PKR numbers; low<=mid<=high.`;
    const out = await AI.search(AIS.cfg, 'You are a cautious real-estate analyst for Pakistan. You never present estimates as facts and you output strict JSON only.', prompt, null);
    const m = out.text.match(/\{[\s\S]*\}/); if (!m) throw new Error('The AI did not return an estimate');
    const j = JSON.parse(m[0]), lo = Math.round(+j.low_pkr), hi = Math.round(+j.high_pkr), mid = Math.round(+j.mid_pkr);
    if (![lo, hi, mid].every(x => isFinite(x) && x > 0) || lo > mid || mid > hi) throw new Error('The AI returned an inconsistent range');
    const q = propOf(p.id) || p, d = todayStr();
    q.history = q.history.filter(h => h.init || !(h.ai && h.d === d));
    q.history.push({ d, at: Date.now(), v: mid, lo, hi, ai: true, src: 'AI estimate', conf: ['low', 'medium', 'high'].includes(j.confidence) ? j.confidence : 'low', note: String(j.rationale || j.reasoning || '').slice(0, 280), searched: !!out.searched, model: aiLabel(), srcs: out.sources.length ? out.sources : heads.slice(0, 4).map(h => ({ t: h.title, u: h.link })) });
    await DB.put('props', q); await loadAll();
    toast('AI estimate saved for ' + q.name);
  } catch (e) { if (e.name !== 'AbortError') EST.err[p.id] = e.message || String(e); }
  EST.run[p.id] = false; estRepaint();
}
const estBusy = p => `<span class="pill ai"><span class="typing mini"><i></i><i></i><i></i></span>Estimating value…</span>`;
const NOKEY = p => `<a href="#/settings" class="nokey">Add AI key in Settings to get an estimate</a>`;
/* compact value block for cards */
function valCard(p) {
  const v = curVal(p), h = lastAi(p);
  if (hasVal(p)) return `<b data-cu="${v}">${money(v)}</b>${h ? `<span class="pill ai">AI est.</span>` : `<span class="pill ${gainCls(v - p.price)}">${pctTxt(p.price ? (v - p.price) / p.price * 100 : 0)}</span>`}`;
  if (EST.run[p.id]) return `<b class="mut">—</b>${estBusy(p)}`;
  if (!aiReady()) return `<span class="xs mut" style="text-align:right;max-width:150px">Add AI key in Settings to get an estimate</span>`;
  return `<b data-cu="${v}">${money(v)}</b>${noVal}`;
}
/* large value block on the property page */
function valHero(p, g, pct) {
  const v = curVal(p), h = lastAi(p);
  const acts = `<div class="row wrap" style="margin-top:12px"><button class="btn sm" data-act="estimate" data-id="${p.id}" ${EST.run[p.id] ? 'disabled' : ''}>${ico('ai')}Re-estimate</button><button class="btn sm ghost" data-act="updVal" data-id="${p.id}">Set value manually</button><a class="btn sm" href="#/property/${p.id}/location">${ico('map')}Map</a></div>`;
  if (!hasVal(p)) {
    if (EST.run[p.id]) return `<div class="big mut">—</div><div class="row wrap">${estBusy(p)}<span class="mut sm">Reading area news and market data…</span></div>${acts}`;
    if (!aiReady()) return `<div class="est-empty"><div class="big" style="font-size:22px;margin:0">${NOKEY(p)}</div><div class="mut sm" style="margin-top:4px">Jaidad estimates the current value automatically once an AI key is set. Purchase price: ${money(p.price, { full: true })}.</div></div>${acts}`;
    return `<div class="big" data-cu="${v}">${money(v)}</div><div class="row wrap">${noVal}<span class="mut sm">showing purchase price${EST.err[p.id] ? ' · estimate failed: ' + esc(EST.err[p.id]) : ''}</span></div>${acts}`;
  }
  const gain = `<div class="${gainCls(g)}" style="font-weight:700">${money(g, { sign: true })} <span class="pill ${gainCls(g)}">${pctTxt(pct)}</span> <span class="mut sm" style="font-weight:500">vs cost ${money(p.price)}</span></div>`;
  if (!h) { const m = hist(p).at(-1); return `<div class="big" data-cu="${v}">${money(v)}</div>${gain}<div class="xs mut" style="margin-top:4px">Value set manually · ${fmtDate(m.d)}${EST.run[p.id] ? '' : ''}</div>${EST.run[p.id] ? `<div style="margin-top:6px">${estBusy(p)}</div>` : ''}${acts}`; }
  return `<div class="big" data-cu="${v}">${money(v)}</div><div class="row wrap"><span class="pill ai">${ico('ai')}AI estimate · ${fmtDate(h.d)}</span>${h.lo && h.hi ? `<span class="sm mut">range ${money(h.lo)} – ${money(h.hi)}</span>` : ''}${h.conf ? `<span class="pill ${h.conf === 'high' ? 'pos' : h.conf === 'medium' ? 'warn' : ''}">${h.conf} confidence</span>` : ''}${EST.run[p.id] ? estBusy(p) : ''}</div>${gain}
    ${h.note ? `<p class="sm est-why">${esc(h.note)}</p>` : ''}<div class="xs mut">AI estimate, not a fact or formal valuation${h.searched ? ' · used web search' : ' · based on area headlines and the model’s knowledge'}${h.srcs?.length ? ' · ' + h.srcs.slice(0, 3).map(s => `<a target="_blank" rel="noopener" href="${esc(s.u)}">${esc((s.t || '').slice(0, 28))}</a>`).join(', ') : ''}${EST.err[p.id] ? ' · refresh failed: ' + esc(EST.err[p.id]) : ''}</div>${acts}`;
}
/* called by app.js after the property page renders */
function propOpened(id) { const p = propOf(id); if (p) autoEstimate(p); }
function estimateValue(p) {
  if (!aiReady()) { toast('Add an AI key in Settings first'); location.hash = '#/settings'; return; }
  autoEstimate(p, { force: true });
}

/* ---------- add-property wizard ---------- */
const TYPE_IC = { house: '<path d="M4 12l8-7 8 7v8H4zM10 20v-5h4v5"/>', plot: '<path d="M4 4h16v16H4z" stroke-dasharray="3 3"/><path d="M12 8l4 4-4 4-4-4z"/>', flat: '<path d="M6 20V5h8v15M14 10h4v10M9 8h2M9 11h2M9 14h2M4 20h16"/>', shop: '<path d="M4 9l1.5-4h13L20 9v1a2 2 0 0 1-4 0 2 2 0 0 1-4 0 2 2 0 0 1-4 0 2 2 0 0 1-4 0zM5 12v8h14v-8M10 20v-4h4v4"/>', agri: '<path d="M12 21V11M12 12c-3.5 0-5.5-2-5.5-5.5 3.5 0 5.5 2 5.5 5.5zM12 15c3.5 0 5.5-2 5.5-5.5-3.5 0-5.5 2-5.5 5.5zM5 21h14"/>' };
const PRICE_CHIPS = ['25 Lac', '50 Lac', '75 Lac', '1 Cr', '2 Cr', '5 Cr', '10 Cr'];
function openWizard() {
  const W = { step: 0, type: 'plot', name: '', city: '', size: '', unit: 'marla', date: todayStr(), price: '', pcur: 'PKR', pos: null, notes: '' };
  const STEPS = ['Type', 'Details', 'Price', 'Location', 'Review'];
  const root = $('#modal-root'), ov = document.createElement('div'); ov.className = 'ov wiz-ov';
  ov.innerHTML = `<div class="sheet wide wiz"><header><div><div class="lbl" id="w-k"></div><h3 id="w-t"></h3></div><button type="button" class="icon-btn" data-x aria-label="Close">✕</button></header><div class="w-prog"><i></i></div><div class="body" id="w-b"></div><footer><button type="button" class="btn" id="w-back">Back</button><button type="button" class="btn pri" id="w-next">Continue</button></footer></div>`;
  root.appendChild(ov); let pm = null;
  const close = () => { pm?.remove(); pm = null; ov.classList.add('closing'); setTimeout(() => ov.remove(), 230); };
  ov.addEventListener('mousedown', e => { if (e.target === ov) close(); }); $('[data-x]', ov).onclick = close;
  const amt = (v, cur) => { const n = parseAmt(v); if (!isFinite(n)) return NaN; const r = rateOf(cur); return r ? n / r : NaN; };
  const bodyEl = $('#w-b', ov);
  const titles = ['What are you adding?', 'Where is it, and how big?', 'What did you pay?', 'Pin it on the map', 'Review & save'];
  function conv() { const s = parseFloat(W.size); if (!(s > 0)) return '<span class="mut">Enter a size to see the conversion</span>'; const sq = s * UNITS[W.unit]; let t = `${s} ${W.unit} = <b>${Math.round(sq).toLocaleString()} sq ft</b> · ${Math.round(sq * .092903).toLocaleString()} m²`; if (W.unit !== 'marla') t += ` · ${(sq / 272.25).toFixed(1)} marla`; if (W.type === 'plot') { const d = plotDims({ type: 'plot', size: s, unit: W.unit }); t += `<br>≈ ${d.w} × ${d.d} ft plot (you can edit the sides later)`; } return t; }
  function previewPrice(v, cur) { const pk = amt(v, cur); if (!isFinite(pk)) return ''; return `<b>${money(pk, { cur: 'PKR', full: true })}</b>` + CURS.filter(c => c !== 'PKR' && rateOf(c)).map(c => ` · ≈ ${money(pk, { cur: c })}`).join(''); }
  const curSel = (id, sel) => `<select id="${id}" aria-label="Currency" style="width:84px;flex:none">${CURS.map(c => `<option ${c === sel ? 'selected' : ''}>${c}</option>`).join('')}</select>`;
  function validate() {
    if (W.step === 1 && !W.name.trim()) return 'Give the property a name';
    if (W.step === 2) { if (!W.price.trim()) return 'Enter the purchase price'; if (!isFinite(amt(W.price, W.pcur))) return 'Couldn’t read the purchase price' + (rateOf(W.pcur) ? '' : ' — no ' + W.pcur + ' rate yet'); if (!W.date) return 'Pick the purchase date'; }
    return '';
  }
  function draw(dir = 0) {
    pm?.remove(); pm = null; const k = W.step;
    $('#w-k', ov).textContent = `Step ${k + 1} of ${STEPS.length} · ${STEPS[k]}`; $('#w-t', ov).textContent = titles[k]; $('.w-prog i', ov).style.width = ((k + 1) / STEPS.length * 100) + '%';
    $('#w-back', ov).style.visibility = k ? 'visible' : 'hidden'; $('#w-next', ov).textContent = k === 4 ? 'Add property' : k === 3 ? (W.pos ? 'Continue' : 'Skip for now') : 'Continue';
    let h = '';
    if (k === 0) h = `<div class="typegrid">${Object.entries(TYPES).map(([t, [, l]]) => `<button type="button" class="typecard ${W.type === t ? 'on' : ''}" data-t="${t}"><svg viewBox="0 0 24 24">${TYPE_IC[t]}</svg><span>${l}</span></button>`).join('')}</div><p class="hint" style="margin-top:12px">Plots are drawn to scale in 3D from their size.</p>`;
    if (k === 1) h = `<label class="fld"><span>Name</span><input type="text" id="w-name" maxlength="80" placeholder="e.g. Plot 12, Phase 6" value="${esc(W.name)}" autocomplete="off"></label>
      <label class="fld" style="position:relative"><span>Society / city</span><input type="text" id="w-city" placeholder="Search or type any society or city" value="${esc(W.city)}" autocomplete="off"><div class="sugg" id="w-sugg" hidden></div></label>
      <div class="chiprow">${AREAS.slice(0, 6).map(a => `<button type="button" class="chip" data-a="${esc(a)}">${esc(a)}</button>`).join('')}</div>
      <div class="two" style="margin-top:6px"><label class="fld"><span>Size</span><input type="number" step="any" min="0" id="w-size" inputmode="decimal" placeholder="10" value="${esc(W.size)}"></label><div class="fld"><span>Unit</span><div class="segx" id="w-unit">${Object.keys(UNITS).map(u => `<button type="button" data-u="${u}" class="${W.unit === u ? 'on' : ''}">${u}</button>`).join('')}</div></div></div><div class="liveconv" id="w-conv">${conv()}</div>`;
    if (k === 2) h = `<label class="fld"><span>Purchase date</span><input type="date" id="w-date" value="${W.date}"></label>
      <div class="fld"><span>Purchase price</span><div class="amt"><input type="text" id="w-price" inputmode="decimal" placeholder="e.g. 1.2 crore or 12,000,000" value="${esc(W.price)}" autocomplete="off" style="flex:1">${curSel('w-pc', W.pcur)}</div></div>
      <div class="chiprow">${PRICE_CHIPS.map(c => `<button type="button" class="chip" data-p="${c}">${c}</button>`).join('')}</div><div class="liveconv" id="w-pp">${previewPrice(W.price, W.pcur)}</div>
      <div class="ai-note">${ico('ai')}<div><b>No need to enter today's value</b><div class="xs mut">${aiReady() ? 'After saving, the AI estimates the current value from the society, size, type, price and area news.' : 'Add an AI key in Settings and Jaidad will estimate the current value for you.'}</div></div></div>`;
    if (k === 3) h = `<div class="row wrap" style="margin-bottom:8px"><input type="search" id="w-q" placeholder="Search a place, e.g. DHA Phase 6 Lahore" style="flex:1;min-width:180px"><button type="button" class="btn sm" id="w-go">Search</button><button type="button" class="btn sm" id="w-me">📍 Use my location</button></div><div id="w-map" class="map" style="height:280px"></div><div class="hint" id="w-pos"></div>`;
    if (k === 4) { const pr = amt(W.price, W.pcur), fake = { type: W.type, size: parseFloat(W.size) || 0, unit: W.unit };
      h = `<div class="card review"><div class="viz-mini big" ${vizAttrs(fake)}></div><div style="min-width:0"><h3 style="font-size:24px">${esc(W.name)}</h3><div class="mut sm">${TYPES[W.type][1]}${W.city ? ' · ' + esc(W.city) : ''}</div></div></div><dl class="kv" style="margin-top:12px"><dt>Size</dt><dd>${W.size ? esc(W.size + ' ' + W.unit) : '—'}</dd><dt>Purchased</dt><dd>${fmtDate(W.date)}</dd><dt>Purchase price</dt><dd>${money(pr, { full: true })}${CURS.filter(c => c !== 'PKR' && rateOf(c)).map(c => `<div class="xs mut">≈ ${money(pr, { cur: c })}</div>`).join('')}</dd><dt>Current value</dt><dd>${aiReady() ? '<span class="pill ai">AI will estimate after saving</span>' : '<span class="xs mut">Add AI key in Settings to get an estimate</span>'}</dd><dt>Location</dt><dd>${W.pos ? 'Pinned ✓' : 'Not pinned'}</dd></dl><label class="fld" style="margin-top:10px"><span>Private notes (optional)</span><textarea id="w-notes" rows="2" placeholder="Plot no., plan reference, contacts…">${esc(W.notes)}</textarea></label><div class="err" id="w-err" hidden></div>`; }
    bodyEl.innerHTML = h + (k !== 4 ? '<div class="err" id="w-err" hidden></div>' : '');
    if (bodyEl.animate) bodyEl.animate([{ opacity: 0, transform: `translateX(${dir * 28}px)` }, { opacity: 1, transform: 'none' }], { duration: 340, easing: 'cubic-bezier(.2,.9,.3,1)' });
    wire(k);
  }
  function wire(k) {
    const g = id => $('#' + id, ov);
    if (k === 0) $$('.typecard', ov).forEach(b => b.onclick = () => { W.type = b.dataset.t; $$('.typecard', ov).forEach(x => x.classList.toggle('on', x === b)); });
    if (k === 1) {
      g('w-name').oninput = e => W.name = e.target.value; g('w-size').oninput = e => { W.size = e.target.value; g('w-conv').innerHTML = conv(); };
      const city = g('w-city'), sg = g('w-sugg'), pool = () => [...new Set([...AREAS, ...S.props.map(p => p.city).filter(Boolean)])];
      const show = () => { const q = city.value.trim().toLowerCase(), m = pool().filter(a => !q || a.toLowerCase().includes(q)).slice(0, 6); sg.innerHTML = m.map(a => `<button type="button" data-s="${esc(a)}">${esc(a)}</button>`).join(''); sg.hidden = !m.length || (m.length === 1 && m[0].toLowerCase() === q); };
      city.oninput = () => { W.city = city.value; show(); }; city.onfocus = show; city.onblur = () => setTimeout(() => sg.hidden = true, 150);
      sg.onmousedown = e => { const b = e.target.closest('[data-s]'); if (b) { e.preventDefault(); W.city = city.value = b.dataset.s; sg.hidden = true; } };
      $$('[data-a]', ov).forEach(b => b.onclick = () => { W.city = city.value = b.dataset.a; });
      $$('#w-unit button', ov).forEach(b => b.onclick = () => { W.unit = b.dataset.u; $$('#w-unit button', ov).forEach(x => x.classList.toggle('on', x === b)); g('w-conv').innerHTML = conv(); });
    }
    if (k === 2) {
      const upd = () => g('w-pp').innerHTML = previewPrice(W.price, W.pcur);
      g('w-date').onchange = e => W.date = e.target.value; g('w-price').oninput = e => { W.price = e.target.value; upd(); };
      g('w-pc').onchange = e => { W.pcur = e.target.value; upd(); };
      $$('[data-p]', ov).forEach(b => b.onclick = () => { W.price = g('w-price').value = b.dataset.p; W.pcur = g('w-pc').value = 'PKR'; upd(); });
    }
    if (k === 3) {
      const m = pm = mkMap('w-map', W.pos ? [W.pos.lat, W.pos.lng] : undefined, W.pos ? 15 : 5); let mk = null;
      const set = (lat, lng, z) => { W.pos = { lat, lng }; mk ? mk.setLatLng([lat, lng]) : (mk = L.marker([lat, lng], { icon: PIN() }).addTo(m)); g('w-pos').textContent = `Pinned ${lat.toFixed(5)}, ${lng.toFixed(5)} — tap elsewhere to move it`; $('#w-next', ov).textContent = 'Continue'; if (z) m.setView([lat, lng], z); };
      g('w-pos').textContent = 'Tap the map to drop a pin, or skip this step.'; if (W.pos) set(W.pos.lat, W.pos.lng); setTimeout(() => m.invalidateSize(), 150);
      m.on('click', e => set(e.latlng.lat, e.latlng.lng));
      g('w-me').onclick = () => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => set(p.coords.latitude, p.coords.longitude, 16), () => toast('Could not get your location'), { enableHighAccuracy: true, timeout: 10000 }) : toast('Location not available');
      const go = async () => { const q = g('w-q').value.trim(); if (!q) return; try { const r = await (await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=pk&q=' + encodeURIComponent(q))).json(); r[0] ? set(+r[0].lat, +r[0].lon, 15) : toast('No match — tap the map instead'); } catch { toast('Search unavailable offline'); } };
      g('w-go').onclick = go; g('w-q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    }
    if (k === 4) { g('w-notes').oninput = e => W.notes = e.target.value; if (typeof Viz !== 'undefined') Viz.mount(ov); }
  }
  $('#w-back', ov).onclick = () => { if (W.step) { W.step--; draw(-1); } };
  $('#w-next', ov).onclick = async () => {
    const bad = validate(); const er = $('#w-err', ov);
    if (bad) { er.textContent = bad; er.hidden = false; bodyEl.animate?.([{ transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'none' }], { duration: 220 }); return; }
    if (W.step < 4) { W.step++; draw(1); return; }
    const price = Math.round(amt(W.price, W.pcur));
    const o = { id: uid(), name: W.name.trim(), type: W.type, city: W.city.trim(), size: parseFloat(W.size) || 0, unit: W.unit, purchaseDate: W.date, price, notes: W.notes.trim(), lat: W.pos?.lat ?? null, lng: W.pos?.lng ?? null, history: [{ d: W.date, v: price, init: true }], photoId: null, widthFt: null, depthFt: null, roadSide: 'S' };
    await DB.put('props', o); close(); toast('Property added'); await loadAll(); location.hash = '#/property/' + o.id; if (location.hash === '#/property/' + o.id) render(true); autoEstimate(propOf(o.id), { force: true });
  };
  draw(0);
}

/* ---------- actions wired into app.js's ACT ---------- */
const EXTRA_ACT = {
  addProp: () => openWizard(),
  estimate: d => estimateValue(propOf(d.id)),
  aiNew() { if (AIS.busy) return toast('Wait for the current reply to finish'); AIS.cur = null; location.hash === '#/ai' ? render(false) : (location.hash = '#/ai'); setTimeout(() => $('#ci')?.focus(), 80); },
  aiHistory, aiOk() { AIS.pending?.resolve(true); }, aiNo() { AIS.pending?.resolve(false); },
  aiSuggest(d) { aiSend(d.q); },
  aiShowKey(d, el) { const i = $('#ai-key'); i.type = i.type === 'password' ? 'text' : 'password'; el.textContent = i.type === 'password' ? 'Show' : 'Hide'; },
  async aiSaveKey() { const c = aiFormCfg(); if (c.key && !AI.resolve(c)) return aiMsg('Key format not recognised — choose a provider.', true); Object.assign(AIS.cfg, c); await aiSaveCfg(); aiMsg('Saved on this device.'); toast('AI key saved'); const k = $('#ai-key'); if (k) k.value = ''; render(false); },
  async aiRemoveKey() { if (!await confirmBox('Remove the saved API key from this device?', 'Remove')) return; AIS.cfg.key = ''; await aiSaveCfg(); render(false); toast('Key removed'); },
  async aiModels() { try { const ids = await AI.listModels(aiFormCfg()); $('#ai-models').innerHTML = ids.slice(0, 200).map(i => `<option value="${esc(i)}">`).join(''); aiMsg(ids.length + ' models loaded — pick one in the Model box.'); } catch (e) { aiMsg('Couldn’t load models: ' + e.message, true); } },
  async aiTest() { const c = aiFormCfg(); if (!AI.resolve(c)) return aiMsg('Enter a key first.', true); aiMsg('Testing…'); try { const o = await AI.call(c, 'Reply with the single word OK.', [{ role: 'user', text: 'ping' }], []); aiMsg('Works ✓ — ' + AI.PROVIDERS[AI.resolve(c).prov].name + ' replied “' + (o.text || '').slice(0, 30).trim() + '”'); } catch (e) { aiMsg(e.message, true); } },
  expandWhy(d, el) { const on = el.classList.toggle('open'); el.setAttribute('aria-expanded', on ? 'true' : 'false'); },
  async marketSummary(d) {
    const p = propOf(d.id); if (!p) return;
    if (!aiReady()) { toast('Add an AI key in Settings first'); location.hash = '#/settings'; return; }
    const box = $('#mkt-sum'); if (!box) return;
    box.hidden = false;
    box.innerHTML = `<p class="mut sm"><span class="pill ai">AI estimate</span> Looking up asking-price ranges…</p>`;
    try {
      const facts = { society_or_city: p.city || 'unknown', type: TYPES[p.type][1], size: p.size ? `${p.size} ${p.unit}` : 'unknown' };
      const out = await AI.search(AIS.cfg, 'You are a cautious real-estate analyst for Pakistan. You never present estimates as facts.',
        `Summarise recent asking-price ranges (PKR) for this kind of property in this Pakistani society, in 3–5 short sentences. FACTS: ${JSON.stringify(facts)}. If you can search the web, look for current listings. Do not invent specific listings or exact sold prices you did not find. Be clear this is an informal AI estimate, not a valuation.`, null);
      const text = (out.text || '').trim(); if (!text) throw new Error('No summary returned');
      box.innerHTML = `<div class="mkt-sum"><span class="pill ai">AI estimate</span><div class="md">${AI.md(text)}</div><div class="xs mut">AI estimate, not a fact or formal valuation${out.searched ? ' · used web search' : ' · based on the model’s knowledge'}</div></div>`;
    } catch (e) { if (e.name === 'AbortError') return; box.innerHTML = `<p class="mut sm">Couldn’t get a market summary — ${esc(e.message || e)}</p>`; }
  }
};
window.EXTRA_ACT = EXTRA_ACT;
