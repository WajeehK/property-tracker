'use strict';
/* Bring-your-own-key assistant. The key lives only in this browser's IndexedDB (never in the repo, never in backups).
   Calls go straight from the browser to the provider; streaming + tool calling for OpenAI, xAI, Gemini and Anthropic. */
const AI = (() => {
  const PROVIDERS = {
    openai: { name: 'OpenAI', model: 'gpt-4o-mini', url: 'https://api.openai.com/v1/chat/completions', models: 'https://api.openai.com/v1/models' },
    xai: { name: 'xAI (Grok)', model: 'grok-4', url: 'https://api.x.ai/v1/chat/completions', models: 'https://api.x.ai/v1/models' },
    gemini: { name: 'Google Gemini', model: 'gemini-2.5-flash', url: 'https://generativelanguage.googleapis.com/v1beta/models/', models: 'https://generativelanguage.googleapis.com/v1beta/models' },
    anthropic: { name: 'Anthropic (Claude)', model: 'claude-sonnet-4-5', url: 'https://api.anthropic.com/v1/messages', models: 'https://api.anthropic.com/v1/models' }
  };
  const detect = key => { key = (key || '').trim(); if (/^sk-ant-/i.test(key)) return 'anthropic'; if (/^xai-/i.test(key)) return 'xai'; if (/^AIza/.test(key)) return 'gemini'; if (/^sk-/i.test(key)) return 'openai'; return null; };
  const resolve = cfg => { const prov = cfg.provider && cfg.provider !== 'auto' ? cfg.provider : detect(cfg.key); return prov ? { prov, key: cfg.key.trim(), model: (cfg.model || '').trim() || PROVIDERS[prov].model } : null; };

  /* ---------- wire formats ---------- */
  const jparse = s => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };
  const upType = sc => { if (!sc || typeof sc !== 'object') return sc; const o = { ...sc }; if (o.type) o.type = String(o.type).toUpperCase(); if (o.properties) o.properties = Object.fromEntries(Object.entries(o.properties).map(([k, v]) => [k, upType(v)])); if (o.items) o.items = upType(o.items); return o; };

  function wire(prov, system, hist, tools, model) {
    if (prov === 'openai' || prov === 'xai') {
      const messages = [{ role: 'system', content: system }];
      hist.forEach(m => {
        if (m.role === 'user') messages.push({ role: 'user', content: m.text });
        else if (m.role === 'assistant') { const o = { role: 'assistant', content: m.text || null }; if (m.toolCalls?.length) o.tool_calls = m.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args || {}) } })); messages.push(o); }
        else if (m.role === 'tool') m.results.forEach(r => messages.push({ role: 'tool', tool_call_id: r.id, content: JSON.stringify(r.result) }));
      });
      const body = { model, messages, stream: true };
      if (tools.length) body.tools = tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
      return { url: PROVIDERS[prov].url, body };
    }
    if (prov === 'anthropic') {
      const messages = [];
      hist.forEach(m => {
        if (m.role === 'user') messages.push({ role: 'user', content: m.text });
        else if (m.role === 'assistant') { const c = []; if (m.text) c.push({ type: 'text', text: m.text }); (m.toolCalls || []).forEach(t => c.push({ type: 'tool_use', id: t.id, name: t.name, input: t.args || {} })); if (c.length) messages.push({ role: 'assistant', content: c }); }
        else if (m.role === 'tool') messages.push({ role: 'user', content: m.results.map(r => ({ type: 'tool_result', tool_use_id: r.id, content: JSON.stringify(r.result) })) });
      });
      const body = { model, max_tokens: 2048, system, messages, stream: true };
      if (tools.length) body.tools = tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters }));
      return { url: PROVIDERS.anthropic.url, body };
    }
    // gemini
    const contents = [];
    hist.forEach(m => {
      if (m.role === 'user') contents.push({ role: 'user', parts: [{ text: m.text }] });
      else if (m.role === 'assistant') {
        const parts = m.raw && m.provider === 'gemini' ? m.raw : [...(m.text ? [{ text: m.text }] : []), ...(m.toolCalls || []).map(t => ({ functionCall: { name: t.name, args: t.args || {} } }))];
        if (parts.length) contents.push({ role: 'model', parts });
      } else if (m.role === 'tool') contents.push({ role: 'user', parts: m.results.map(r => ({ functionResponse: { name: r.name, response: { result: r.result } } })) });
    });
    const body = { systemInstruction: { parts: [{ text: system }] }, contents };
    if (tools.length) body.tools = [{ functionDeclarations: tools.map(t => ({ name: t.name, description: t.description, parameters: upType(t.parameters) })) }];
    return { url: PROVIDERS.gemini.url + encodeURIComponent(model.replace(/^models\//, '')) + ':streamGenerateContent?alt=sse', body };
  }
  const headers = (prov, key) => prov === 'anthropic' ? { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
    : prov === 'gemini' ? { 'content-type': 'application/json', 'x-goog-api-key': key } : { 'content-type': 'application/json', authorization: 'Bearer ' + key };

  /* ---------- streaming parsers (SSE) ---------- */
  async function readSSE(res, onData) {
    const rd = res.body.getReader(), dec = new TextDecoder(); let buf = '';
    for (; ;) {
      const { done, value } = await rd.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); if (line.startsWith('data:')) { const d = line.slice(5).trim(); if (d && d !== '[DONE]') { try { onData(JSON.parse(d)); } catch { } } } }
    }
    const tail = buf.trim(); if (tail.startsWith('data:')) { try { onData(JSON.parse(tail.slice(5).trim())); } catch { } }
  }
  async function call(cfg, system, hist, tools, onToken, signal) {
    const r = resolve(cfg); if (!r) throw new Error('Add an API key in Settings first.');
    const { url, body } = wire(r.prov, system, hist, tools, r.model);
    const res = await fetch(url, { method: 'POST', headers: headers(r.prov, r.key), body: JSON.stringify(body), signal });
    if (!res.ok) { let msg = ''; try { const j = await res.json(); msg = j.error?.message || j.error?.type || (typeof j.error === 'string' ? j.error : '') || j.message || ''; } catch { } throw new Error(`${PROVIDERS[r.prov].name} ${res.status}${msg ? ': ' + msg : res.status === 401 || res.status === 403 ? ': key rejected' : ''}`); }
    let text = '', calls = [], raw = null;
    const emit = t => { if (t) { text += t; onToken?.(text); } };
    if (!res.body || !res.body.getReader) { // very old webviews: no streaming
      const j = await res.json(); return { text: j.choices?.[0]?.message?.content || '', toolCalls: [], raw: null, provider: r.prov };
    }
    if (r.prov === 'openai' || r.prov === 'xai') {
      const acc = {};
      await readSSE(res, j => { const d = j.choices?.[0]?.delta; if (!d) return; emit(d.content); (d.tool_calls || []).forEach(tc => { const a = acc[tc.index ?? 0] ||= { id: '', name: '', args: '' }; if (tc.id) a.id = tc.id; if (tc.function?.name) a.name += tc.function.name; if (tc.function?.arguments) a.args += tc.function.arguments; }); });
      calls = Object.keys(acc).sort((a, b) => a - b).map(k => ({ id: acc[k].id || 'call_' + k, name: acc[k].name, args: jparse(acc[k].args) }));
    } else if (r.prov === 'anthropic') {
      const blocks = {};
      await readSSE(res, j => {
        if (j.type === 'content_block_start') blocks[j.index] = { type: j.content_block.type, id: j.content_block.id, name: j.content_block.name, json: '' };
        else if (j.type === 'content_block_delta') { const b = blocks[j.index]; if (j.delta.type === 'text_delta') emit(j.delta.text); else if (j.delta.type === 'input_json_delta' && b) b.json += j.delta.partial_json; }
        else if (j.type === 'error') throw new Error(j.error?.message || 'stream error');
      });
      calls = Object.values(blocks).filter(b => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, args: jparse(b.json) }));
    } else {
      const parts = [];
      await readSSE(res, j => { (j.candidates?.[0]?.content?.parts || []).forEach(p => { parts.push(p); if (p.text && !p.thought) emit(p.text); if (p.functionCall) calls.push({ id: 'g' + calls.length + '_' + Date.now().toString(36), name: p.functionCall.name, args: p.functionCall.args || {} }); }); });
      raw = parts;
    }
    return { text, toolCalls: calls, raw, provider: r.prov };
  }
  /* One-shot request that uses the provider's own web search when it has one (xAI web_search tool via the Responses API,
     Gemini Google Search grounding). OpenAI/Anthropic fall back to a plain call. Never throws for search-only failures. */
  async function search(cfg, system, prompt, signal) {
    const r = resolve(cfg); if (!r) throw new Error('Add an API key in Settings first.');
    const rd = (res) => res.json();
    try {
      if (r.prov === 'xai') {
        const res = await fetch('https://api.x.ai/v1/responses', { method: 'POST', headers: headers('xai', r.key), signal, body: JSON.stringify({ model: r.model, input: [{ role: 'system', content: system }, { role: 'user', content: prompt }], tools: [{ type: 'web_search' }] }) });
        if (!res.ok) throw new Error('search HTTP ' + res.status);
        const j = await rd(res), parts = (j.output || []).flatMap(o => o.content || []).filter(c => c.type === 'output_text');
        const text = j.output_text || parts.map(c => c.text).join('');
        const src = []; parts.forEach(c => (c.annotations || []).forEach(an => { if (an.url && !src.find(x => x.u === an.url)) src.push({ t: an.title || an.url, u: an.url }); }));
        if (!text) throw new Error('empty');
        return { text, sources: src.slice(0, 6), searched: true, provider: 'xai' };
      }
      if (r.prov === 'gemini') {
        const res = await fetch(PROVIDERS.gemini.url + encodeURIComponent(r.model.replace(/^models\//, '')) + ':generateContent', { method: 'POST', headers: headers('gemini', r.key), signal, body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: prompt }] }], tools: [{ google_search: {} }] }) });
        if (!res.ok) throw new Error('search HTTP ' + res.status);
        const j = await rd(res), c = j.candidates?.[0], text = (c?.content?.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join('');
        const src = []; (c?.groundingMetadata?.groundingChunks || []).forEach(g => { if (g.web?.uri && !src.find(x => x.u === g.web.uri)) src.push({ t: g.web.title || g.web.uri, u: g.web.uri }); });
        if (!text) throw new Error('empty');
        return { text, sources: src.slice(0, 6), searched: true, provider: 'gemini' };
      }
    } catch (e) { if (e.name === 'AbortError') throw e; }
    const o = await call(cfg, system, [{ role: 'user', text: prompt }], [], null, signal);
    return { text: o.text, sources: [], searched: false, provider: r.prov };
  }
  async function listModels(cfg) {
    const r = resolve(cfg); if (!r) throw new Error('Add a key first');
    const res = await fetch(PROVIDERS[r.prov].models + (r.prov === 'gemini' ? '?pageSize=200' : ''), { headers: headers(r.prov, r.key) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    const ids = (j.data || j.models || []).map(m => (m.id || m.name || '').replace(/^models\//, '')).filter(Boolean);
    return r.prov === 'gemini' ? ids.filter(i => /gemini/.test(i)) : ids;
  }

  /* ---------- agent loop (reads run silently, writes wait for an inline confirm) ---------- */
  async function agent({ cfg, system, tools, hist, hooks, signal }) {
    for (let step = 0; step < 8; step++) {
      hooks.onStart?.();
      const out = await call(cfg, system, hist, tools, hooks.onText, signal);
      const msg = { role: 'assistant', text: out.text, toolCalls: out.toolCalls, raw: out.raw, provider: out.provider };
      hist.push(msg); hooks.onAssistant?.(msg);
      if (!out.toolCalls.length) return msg;
      const results = [];
      for (const c of out.toolCalls) {
        const tool = tools.find(t => t.name === c.name); let result;
        if (!tool) result = { error: 'Unknown tool ' + c.name };
        else {
          try {
            if (tool.write) { const ok = await hooks.confirm(c, tool); result = ok ? await tool.exec(c.args || {}) : { cancelled: true, note: 'The user declined this change.' }; hooks.onResult?.(c, result); }
            else { hooks.onRead?.(c); result = await tool.exec(c.args || {}); }
          } catch (e) { result = { error: e.message || String(e) }; hooks.onResult?.(c, result); }
        }
        results.push({ id: c.id, name: c.name, result });
      }
      hist.push({ role: 'tool', results }); hooks.onTool?.(results);
    }
    throw new Error('Too many tool steps — try a simpler request.');
  }

  /* ---------- tiny markdown renderer (escaped; lists, tables, bold, code, links) ---------- */
  const E = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function inline(s) {
    const codes = []; s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
    s = E(s).replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/__([^_]+)__/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>').replace(/~~([^~]+)~~/g, '<del>$1</del>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => '<code>' + E(codes[i]) + '</code>');
  }
  function md(src) {
    const lines = String(src || '').replace(/\r/g, '').split('\n'); let out = '', i = 0;
    const isRow = l => /^\s*\|.*\|\s*$/.test(l), isSep = l => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
    const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    while (i < lines.length) {
      const l = lines[i];
      if (/^```/.test(l)) { const buf = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]); i++; out += `<pre><code>${E(buf.join('\n'))}</code></pre>`; continue; }
      if (isRow(l) && i + 1 < lines.length && isSep(lines[i + 1])) {
        const head = cells(l); i += 2; const rows = []; while (i < lines.length && isRow(lines[i])) rows.push(cells(lines[i++]));
        out += `<div class="md-t"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; continue;
      }
      let m;
      if ((m = l.match(/^(#{1,4})\s+(.*)/))) { const n = Math.min(4, m[1].length + 1); out += `<h${n}>${inline(m[2])}</h${n}>`; i++; continue; }
      if (/^\s*([-*_])\1\1+\s*$/.test(l)) { out += '<hr>'; i++; continue; }
      if (/^>\s?/.test(l)) { const buf = []; while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, '')); out += `<blockquote>${inline(buf.join(' '))}</blockquote>`; continue; }
      if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
        const ord = /^\s*\d+[.)]/.test(l), items = [];
        while (i < lines.length && (/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
          if (/^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, '')); else items[items.length - 1] += ' ' + lines[i].trim(); i++;
        }
        out += `<${ord ? 'ol' : 'ul'}>${items.map(t => `<li>${inline(t)}</li>`).join('')}</${ord ? 'ol' : 'ul'}>`; continue;
      }
      if (!l.trim()) { i++; continue; }
      const buf = [l]; i++; while (i < lines.length && lines[i].trim() && !/^(```|#{1,4}\s|>|\s*([-*•]|\d+[.)])\s+)/.test(lines[i]) && !(isRow(lines[i]) && lines[i + 1] && isSep(lines[i + 1]))) buf.push(lines[i++]);
      out += `<p>${inline(buf.join('\n')).replace(/\n/g, '<br>')}</p>`;
    }
    return out;
  }
  return { PROVIDERS, detect, resolve, call, search, agent, listModels, md, wire, headers };
})();
window.AI = AI;
