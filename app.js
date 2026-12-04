// language: JavaScript, file: web/app.js
// Self-contained, no library: talks to Supabase Auth + REST with plain fetch.
// Deterministic login (calls startApp directly on success, with a timeout), so
// a blocked network shows an error instead of hanging on "signing in…".

const SUPABASE_URL = "https://svmthvofrbvjbbahiynr.supabase.co";
const SUPABASE_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN2bXRodm9mcmJ2amJiYWhpeW5yIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5MjE0MDQsImV4cCI6MjExMTQ5NzQwNH0.VlWh_LEsqW2YwgV2w67paWLQBTexAwl4X63zfeYHMDw";

let AUTH = null;
try { AUTH = JSON.parse(localStorage.getItem('auth') || 'null'); } catch (e) { AUTH = null; }
let DATA = { accounts: [], states: [], leads: [], banks: [] };
let UNSEARCHED = [];
let TAB = 'banks', ACTIVE_STATE = null, SEARCH = '', saveTimer = null;
const $ = (s, r = document) => r.querySelector(s);
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const setStatus = (t) => { const s = $('#status'); if (s) s.textContent = t; };
const nrm = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
async function upsertMark(type, key, account, value) {
  setMarkLocal(type, key, account, (value || '').trim());
  LAST_EDIT_AT = Date.now();
  try {
    await call('/rest/v1/used_marks?on_conflict=entity_type,entity_key,account_key',
      { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
        body: { entity_type: type, entity_key: key, account_key: account, value: value || '' } });
  } catch (e) {}
}
function trace(m) {
  const t = document.getElementById('trace');
  if (t) { t.textContent += (t.textContent ? '\n' : '') + new Date().toLocaleTimeString() + '  ' + m; t.scrollTop = t.scrollHeight; }
  console.log('[login]', m);
}

function emailFor(user) {
  const u = (user || '').trim();
  return u.includes('@') ? u.toLowerCase() : u.replace(/\s+/g, '').toLowerCase() + '@oyvey.local';
}
function saveAuth(d) { AUTH = d; try { localStorage.setItem('auth', JSON.stringify(d)); } catch (e) { /* private mode: keep in memory */ } }

async function call(path, { method = 'GET', body, auth = true, timeout = 15000, prefer = '' } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  const headers = { 'apikey': SUPABASE_ANON };
  if (body) headers['Content-Type'] = 'application/json';
  if (prefer) headers['Prefer'] = prefer;
  if (auth && AUTH && AUTH.access_token) headers['Authorization'] = 'Bearer ' + AUTH.access_token;
  try {
    const r = await fetch(SUPABASE_URL + path, {
      method, headers, signal: ctrl.signal,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let data = null; try { data = JSON.parse(text); } catch (e) {}
    return { ok: r.ok, status: r.status, data, text };
  } catch (e) {
    return { ok: false, status: 0, error: e.name === 'AbortError' ? 'timed out (network blocked?)' : (e.message || 'network error') };
  } finally { clearTimeout(t); }
}

// login via XHR: native timeout always fires, form-encoded body avoids CORS
// preflight. Always resolves with a definite result — never a silent hang.
function xhrToken(email, pass) {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open('POST', SUPABASE_URL + '/auth/v1/token?grant_type=password', true);
    x.timeout = 8000;
    x.setRequestHeader('apikey', SUPABASE_ANON);
    x.setRequestHeader('Content-Type', 'application/json');
    x.onload = () => { trace('response http ' + x.status); resolve({ status: x.status, text: x.responseText || '' }); };
    x.onerror = () => { trace('xhr onerror (blocked)'); resolve({ status: 0, error: 'network error — request blocked (VPN / extension / DNS)' }); };
    x.ontimeout = () => { trace('xhr ontimeout after 8s'); resolve({ status: 0, error: 'timed out after 8s — request blocked or hanging' }); };
    x.onabort = () => { trace('xhr onabort'); resolve({ status: 0, error: 'request aborted' }); };
    trace('POST /auth/v1/token …');
    x.send(JSON.stringify({ email, password: pass }));
  });
}
async function login(user, pass) {
  const r = await xhrToken(emailFor(user), pass);
  if (r.error) return { ok: false, msg: r.error };
  let data = null; try { data = JSON.parse(r.text); } catch (e) {}
  if (r.status >= 200 && r.status < 300 && data && data.access_token) {
    saveAuth({ access_token: data.access_token, refresh_token: data.refresh_token, expires_at: Date.now() + (data.expires_in || 3600) * 1000 });
    return { ok: true };
  }
  if (r.status === 400) return { ok: false, msg: 'wrong username or password' };
  const m = (data && (data.error_description || data.msg || data.error)) || (r.text || '').slice(0, 140);
  return { ok: false, msg: 'sign-in failed (http ' + r.status + '): ' + m };
}

async function syncRealtimeAuth() {
  try { if (RT && AUTH && AUTH.access_token) await RT.realtime.setAuth(AUTH.access_token); } catch (e) {}
}

async function refresh() {
  if (!AUTH || !AUTH.refresh_token) return false;
  const r = await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', auth: false, body: { refresh_token: AUTH.refresh_token } });
  if (r.ok && r.data && r.data.access_token) {
    saveAuth({ access_token: r.data.access_token, refresh_token: r.data.refresh_token || AUTH.refresh_token, expires_at: Date.now() + (r.data.expires_in || 3600) * 1000 });
    syncRealtimeAuth();
    return true;
  }
  return false;
}

async function authReady() {
  if (!AUTH || !AUTH.access_token) return false;
  if (AUTH.expires_at && Date.now() > AUTH.expires_at - 60000) return await refresh();
  return true;
}

let LAST_LOAD = 0;
let REMOTE_PENDING = false, RT = null;
let LMARKS = {}, BMARKS = {};      // authoritative overlay, keyed as the DB keys them
let LAST_EDIT_AT = 0;

function marksFor(key, bank) { return (bank ? BMARKS : LMARKS)[key] || {}; }
function setMarkLocal(type, key, account, value) {
  const m = type === 'bank' ? BMARKS : LMARKS;
  m[key] = m[key] || {};
  m[key][account] = value || '';
}

// Two people, one sheet. Marks and row edits arrive over Supabase Realtime so a
// change shows up in the other window the moment it is committed — not on refresh.
function canRenderNow() {
  const ae = document.activeElement;
  return !(ae && (ae.isContentEditable || ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA'));
}
function safeRender() { if (canRenderNow()) render(); else REMOTE_PENDING = true; }

function applyRemoteMark(m) {
  if (!m) return;
  if (window.__rt) window.__rt.marks = (window.__rt.marks || 0) + 1;
  const val = (m.value || '').trim();
  setMarkLocal(m.entity_type, m.entity_key, m.account_key, val);
  if (m.entity_type === 'bank') {
    const b = (DATA.banks || []).find(x => String(x.acc) === String(m.entity_key));
    if (b) { b.used = marksFor(m.entity_key, true); }
  } else {
    const l = (DATA.leads || []).find(x => nrm(x.name) + '|' + nrm(x.addy) === m.entity_key);
    if (l) { l.used = marksFor(m.entity_key, false); }
  }
  // never yank the table out from under someone who is typing
  if (canRenderNow() && Date.now() - LAST_EDIT_AT > 1500) render(); else REMOTE_PENDING = true;
}

function applyRemoteState(next) {
  if (!next || !next.leads) return;
  if (window.__rt) window.__rt.states = (window.__rt.states || 0) + 1;
  // keep any local row the server has not seen yet
  const byId = new Map((next.leads || []).map(l => [l.id, l]));
  (DATA.leads || []).forEach(l => { if (!byId.has(l.id)) next.leads.push(l); });
  DATA = next;
  (DATA.leads || []).forEach(l => {
    l.dob = normDOB(l.dob || '');
    if (!l.id) l.id = uuid();
    l.used = marksFor(nrm(l.name) + '|' + nrm(l.addy), false);   // overlay wins
  });
  (DATA.banks || []).forEach(b => {
    if (!b.id) b.id = uuid();
    b.used = marksFor(b.acc, true);
  });
  recomputeStates(); safeRender();
}

async function initRealtime() {
  if (RT) return;
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    RT = createClient(SUPABASE_URL, SUPABASE_ANON, {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { params: { eventsPerSecond: 20 } },
    });
    await RT.realtime.setAuth(AUTH.access_token);
    RT.channel('sheet-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'used_marks' },
          p => applyRemoteMark(p.new))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'app_state' },
          p => applyRemoteState(p.new && p.new.data))
      .subscribe(st => { if (st === 'SUBSCRIBED') console.log('realtime: live'); });
  } catch (e) { console.warn('realtime unavailable', e); }
}

// Two people can have the sheet open at once. Marks live in their own table so they
// never collide, but a stale tab can still rewrite a row's fields (name/addy/ssn) on
// save. Reloading on focus shrinks that window; it never runs while a cell is focused.
async function refreshIfStale() {
  if (Date.now() - LAST_LOAD < 45000) return;
  const ae = document.activeElement;
  if (ae && (ae.isContentEditable || ae.tagName === 'INPUT')) return;
  if (saveTimer) return;
  await loadData();
  recomputeStates(); render();
}

async function loadData() {
  let r = await call('/rest/v1/app_state?id=eq.1&select=data');
  if (r.status === 401 && await refresh()) r = await call('/rest/v1/app_state?id=eq.1&select=data');
  if (!r.ok || !r.data || !r.data[0]) return { ok: false, msg: r.error || ('load failed (http ' + r.status + ')') };
  DATA = r.data[0].data;
  LAST_LOAD = Date.now();
  // used marks are authoritative in used_marks (append-only); overlay them so a
  // stale document can never hide a mark
  try {
    const um = await call('/rest/v1/used_marks?select=entity_type,entity_key,account_key,value');
    if (um.ok && um.data) {
      const bm = {}, lm = {};
      um.data.forEach(x => {
        if (!(x.value || '').trim()) return;
        if (x.entity_type === 'bank') (bm[x.entity_key] = bm[x.entity_key] || {})[x.account_key] = x.value;
        else (lm[x.entity_key] = lm[x.entity_key] || {})[x.account_key] = x.value;
      });
      BMARKS = bm; LMARKS = lm;
      (DATA.banks || []).forEach(b => { b.used = BMARKS[b.acc] || {}; });
      (DATA.leads || []).forEach(l => { l.used = LMARKS[nrm(l.name) + '|' + nrm(l.addy)] || {}; });
    }
  } catch (e) {}
  try {
    let all = [], from = 0;
    for (;;) {
      const u = await call(`/rest/v1/unsearched_leads?select=name,addy,age,sex,state&order=name&limit=1000&offset=${from}`);
      if (!u.ok || !u.data || u.data.length === 0) break;
      all = all.concat(u.data);
      if (u.data.length < 1000) break;
      from += 1000;
    }
    UNSEARCHED = all;
  } catch (e) {}
  (DATA.leads || []).forEach(l => {
    l.dob = normDOB(l.dob || '');
    if (!l.id) l.id = uuid();
  });
  initRealtime();
  (DATA.banks || []).forEach(b => { if (!b.id) b.id = uuid(); });
  ACTIVE_STATE = DATA.states.length ? DATA.states[0].code : null;
  render(); setStatus('synced');
  // seed a baseline snapshot so the very first revert has somewhere to go
  try {
    const h = await call('/rest/v1/app_state_history?select=id&limit=1');
    if (h.ok && h.data && h.data.length === 0) await snapshot();
  } catch (e) {}
  return { ok: true };
}

async function snapshot() {
  await call('/rest/v1/app_state_history', { method: 'POST', body: { data: DATA } });
  const ids = await call('/rest/v1/app_state_history?select=id&order=id.desc&limit=20');
  if (ids.ok && ids.data && ids.data.length === 20) {
    const min = Math.min(...ids.data.map(x => x.id));
    await call('/rest/v1/app_state_history?id=lt.' + min, { method: 'DELETE' });
  }
}
function scheduleSave() {
  setStatus('saving…'); clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    (DATA.leads || []).forEach(l => {
    l.dob = normDOB(l.dob || '');
    if (!l.id) l.id = uuid();
  });
  initRealtime();
  (DATA.banks || []).forEach(b => { if (!b.id) b.id = uuid(); });
    let r = await call('/rest/v1/rpc/merge_app_state', { method: 'POST', body: { newdata: DATA } });
    if (r.status === 401 && await refresh()) r = await call('/rest/v1/rpc/merge_app_state', { method: 'POST', body: { newdata: DATA } });
    if (r.ok) { try { await snapshot(); } catch (e) {} }
    setStatus(r.ok ? 'saved ✓' : 'SAVE FAILED');
  }, 300);
}
async function revert() {
  const r = await call('/rest/v1/app_state_history?select=id,data&order=id.desc&limit=2');
  if (!r.ok || !r.data || r.data.length < 2) { setStatus('nothing to undo'); return; }
  const prev = r.data[1].data;
  let p = await call('/rest/v1/rpc/merge_app_state', { method: 'POST', body: { newdata: prev } });
  if (p.status === 401 && await refresh()) p = await call('/rest/v1/rpc/merge_app_state', { method: 'POST', body: { newdata: prev } });
  if (p.ok) { await call('/rest/v1/app_state_history?id=eq.' + r.data[0].id, { method: 'DELETE' }); await loadData(); setStatus('reverted ✓'); }
  else setStatus('revert failed');
}

// ---------------- rendering ----------------
function markClass(v) {
  const s = (v || '').toLowerCase().trim();
  if (!s) return 'empty';
  if (s.includes('used')) return 'ok';
  if (s.includes('invalid') || s.includes('not real') || s.includes('shit') || s.includes('fake')) return 'bad';
  return 'warn';
}
function applyMark(td, v) { td.classList.remove('mark-ok', 'mark-bad', 'mark-warn', 'mark-empty'); td.classList.add('mark-' + markClass(v)); }
function editCell(td, get, set, opts = {}) {
  const { kind = 'text', stripDashes = false, confirmClear = false, pad = 0 } = opts;
  td.classList.add('edit'); td.contentEditable = 'true'; td.spellcheck = false;
  const paint = () => { const v = get() ?? ''; td.textContent = v; if (kind === 'used') applyMark(td, v); };
  paint();
  td.addEventListener('focus', () => { const r = document.createRange(); r.selectNodeContents(td); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); });
  td.addEventListener('paste', (e) => { if (!stripDashes) return; e.preventDefault(); const t = (e.clipboardData || window.clipboardData).getData('text') || ''; document.execCommand('insertText', false, t.replace(/-/g, '')); });
  const commit = () => {
    let v = (td.innerText || '').replace(/\u00a0/g, ' ').trim();
    if (stripDashes) v = v.replace(/-/g, '').replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ').trim();
    if (pad) { v = v.replace(/\D/g, ''); if (v && v.length < pad) v = v.padStart(pad, '0'); }
    const old = get() ?? '';
    if (confirmClear && /used/i.test(old) && !v && !confirm(`Clear "${old}"?`)) { paint(); return; }
    set(v); if (kind === 'used') applyMark(td, v); else td.textContent = v;
    LAST_EDIT_AT = Date.now();
    if (opts.sync) opts.sync(v);
    scheduleSave();
    if (REMOTE_PENDING) { REMOTE_PENDING = false; setTimeout(render, 0); }
  };
  td.addEventListener('blur', commit);
  td.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); td.blur(); } else if (e.key === 'Escape') { paint(); td.blur(); } });
  return td;
}
function renderTabs() { document.querySelectorAll('.tab').forEach(b => { b.classList.toggle('active', b.dataset.tab === TAB); b.onclick = () => { TAB = b.dataset.tab; render(); }; }); }

// ---- dynamic account columns ----
function acctTh(a) {
  const th = el('th');
  const span = el('span', 'acct-label', a.label);
  span.title = 'double-click to rename';
  span.ondblclick = () => { const nl = prompt('Rename account', a.label); if (nl != null && nl.trim()) { a.label = nl.trim(); scheduleSave(); render(); } };
  const x = el('button', 'acct-del', '×'); x.title = 'remove account';
  x.onclick = () => { if (confirm(`Remove account "${a.label}" and its used marks?`)) removeAccount(a.key); };
  th.append(span, x);
  return th;
}
function addAccount(first, carrier) {
  const f = (first || '').trim(), c = (carrier || '').trim();
  if (!f || !c) return false;
  const label = f + ' ' + c;
  let base = (f + '_' + c).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'acc';
  let key = base, n = 2;
  while (DATA.accounts.some(a => a.key === key)) key = base + '_' + (n++);
  DATA.accounts.push({ key, label });
  DATA.leads.forEach(l => { l.used = l.used || {}; if (!(key in l.used)) l.used[key] = null; });
  DATA.banks.forEach(b => { b.used = b.used || {}; if (!(key in b.used)) b.used[key] = ''; });
  scheduleSave(); render();
  return true;
}
function removeAccount(key) {
  DATA.accounts = DATA.accounts.filter(a => a.key !== key);
  DATA.leads.forEach(l => { if (l.used) delete l.used[key]; });
  DATA.banks.forEach(b => { if (b.used) delete b.used[key]; });
  scheduleSave(); render();
}

// ---------------- mass import ----------------
function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else {
      if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x.trim() !== '')) rows.push(row); row = []; }
      else cur += c;
    }
  }
  if (cur !== '' || row.length) { row.push(cur); if (row.some(x => x.trim() !== '')) rows.push(row); }
  return rows;
}
const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ssnDigits = s => (s || '').replace(/\D/g, '');
function normDOB(v) {
  v = (v || '').trim(); if (!v) return '';
  if (/^\d{4,5}$/.test(v)) { const n = +v; if (n > 20000 && n < 60000) { const d = new Date(Date.UTC(1899, 11, 30) + n * 86400000); return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`; } }
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[2]}/${m[3]}/${m[1]}`;
  m = v.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) return `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}/${m[3]}`;
  return v;
}
function stateOf(addy) { const m = (addy || '').match(/,\s*([A-Za-z]{2})\s+\d{5}/); return m ? m[1].toUpperCase() : 'UNKNOWN'; }
function leadKey(l) { return norm(l.name) + '|' + norm(l.addy); }
function recomputeStates() {
  const c = {}; DATA.leads.forEach(l => { c[l.state] = (c[l.state] || 0) + 1; });
  const order = ['CA', 'OH', 'VA', 'UNKNOWN']; const out = [];
  order.forEach(s => { if (c[s]) out.push({ code: s, count: c[s] }); });
  Object.keys(c).forEach(s => { if (!order.includes(s)) out.push({ code: s, count: c[s] }); });
  DATA.states = out;
}
function importLeads(text) {
  const rows = parseCSV(text); if (!rows.length) return { added: 0, skipped: 0 };
  const hdr = rows[0].map(x => x.trim().toLowerCase());
  const hasHeader = hdr.some(h => /^(name|addy|address|ssn|dob|full name)$/.test(h));
  const map = {}; hdr.forEach((h, i) => { if (/name/.test(h)) map.name = i; else if (/addy|address|street/.test(h)) map.addy = i; else if (/ssn/.test(h)) map.ssn = i; else if (/dob|birth|date/.test(h)) map.dob = i; });
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const seen = new Set();
  DATA.leads.forEach(l => { seen.add(leadKey(l)); const d = ssnDigits(l.ssn); if (d) seen.add('ssn:' + d); });
  let added = 0, skipped = 0;
  dataRows.forEach(r => {
    const name = (r[map.name] || '').trim(), addy = (r[map.addy] || '').trim();
    const ssn = ssnDigits(r[map.ssn] || ''), dob = normDOB(r[map.dob] || '');
    if (!name && !addy && !ssn) return;
    const k = leadKey({ name, addy }); const sk = ssn ? ('ssn:' + ssn) : null;
    if (seen.has(k) || (sk && seen.has(sk))) { skipped++; return; }
    seen.add(k); if (sk) seen.add(sk);
    DATA.leads.push({ name, addy, ssn, dob, state: stateOf(addy), used: {}, notes: '' });
    added++;
  });
  recomputeStates(); scheduleSave(); render();
  return { added, skipped };
}
function importBanks(text) {
  const rows = parseCSV(text); if (!rows.length) return { added: 0, skipped: 0 };
  const hdr = rows[0].map(x => x.trim().toLowerCase());
  const hasHeader = hdr.some(h => /acc|rou|routing|account/.test(h));
  const map = {}; hdr.forEach((h, i) => { if (/acc|account/.test(h)) map.acc = i; else if (/rou|routing/.test(h)) map.rou = i; });
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const seen = new Set(DATA.banks.map(b => ssnDigits(b.acc)));
  let added = 0, skipped = 0;
  dataRows.forEach(r => {
    const acc = (r[map.acc] || '').trim(), rou = (r[map.rou] || '').trim();
    if (!acc) return;
    const k = ssnDigits(acc);
    if (seen.has(k)) { skipped++; return; }
    seen.add(k);
    DATA.banks.push({ acc, rou, used: {} });
    added++;
  });
  scheduleSave(); render();
  return { added, skipped };
}
let IMPORT_TYPE = 'leads';
function openImport(type) {
  IMPORT_TYPE = type;
  $('#imp-title').textContent = 'Import ' + type;
  $('#imp-hint').textContent = type === 'leads'
    ? 'columns: name, addy, ssn, dob  (header optional). rows already in the sheet are skipped.'
    : 'columns: acc, rou  (header optional). duplicate account numbers are skipped.';
  $('#imp-text').value = ''; $('#imp-result').textContent = ''; $('#imp-file').value = '';
  $('#importmodal').hidden = false;
}
function renderBanks() {
  const wrap = el('div', 'content'); const tb = el('div', 'toolbar');
  const impB = el('button', 'pill-btn', 'import'); impB.onclick = () => openImport('banks');
  const addB = el('button', 'pill-btn', '+ add row');
  addB.onclick = addBankRow;
  tb.append(impB, addB);
  tb.append(el('div', 'count', `${DATA.banks.length} accounts — click any cell to edit`)); wrap.append(tb);
  const t = el('table', 'grid'); const hr = el('tr');
  ['acc', 'rou'].forEach(h => hr.append(el('th', '', h)));
  DATA.accounts.forEach(a => hr.append(acctTh(a)));
  hr.append(el('th', '', ''));
  const thead = el('thead'); thead.append(hr); t.append(thead);
  const tbody = el('tbody');
  DATA.banks.forEach(b => {
    const tr = el('tr');
    tr.append(editCell(el('td', 'num'), () => b.acc, v => b.acc = v));
    tr.append(editCell(el('td', 'num'), () => b.rou, v => b.rou = v, { pad: 9 }));
    DATA.accounts.forEach(a => tr.append(editCell(el('td', 'mark'), () => b.used[a.key] || '', v => b.used[a.key] = v, { kind: 'used', confirmClear: true, sync: v => upsertMark('bank', String(b.acc), a.key, v) })));
    const delTd = el('td', 'del');
    const delBtn = el('button', 'rowdel', '×');
    delBtn.title = 'delete this bank';
    delBtn.onclick = () => deleteBankRow(b);
    delTd.append(delBtn); tr.append(delTd);
    tbody.append(tr);
  });
  t.append(tbody); wrap.append(t); $('#view').replaceChildren(wrap);
}
async function deleteLeadRow(l) {
  if (!l.id) { alert('this row has no id yet — refresh once, then delete'); return; }
  if (!confirm(`Delete ${l.name || 'this lead'} permanently? Marks go with it.`)) return;
  const r = await call('/rest/v1/rpc/delete_lead', { method: 'POST', body: { p_id: l.id } });
  if (!r.ok) { alert('delete failed: ' + (r.error || r.status)); return; }
  DATA.leads = DATA.leads.filter(x => x.id !== l.id);
  setStatus('deleted');
  scheduleSave(); render();
}

async function deleteBankRow(b) {
  if (!b.acc) { DATA.banks = DATA.banks.filter(x => x !== b); render(); return; }
  if (!confirm(`Delete bank ${b.acc} permanently?`)) return;
  const r = await call('/rest/v1/rpc/delete_bank', { method: 'POST', body: { p_acc: String(b.acc) } });
  if (!r.ok) { alert('delete failed: ' + (r.error || r.status)); return; }
  DATA.banks = DATA.banks.filter(x => x !== b);
  setStatus('deleted');
  render();
}

function addBankRow() {
  const bank = { id: uuid(), acc: '', rou: '', used: {} };
  DATA.banks.push(bank);
  scheduleSave(); render();
  const trs = document.querySelectorAll('#view table.grid tbody tr');
  const last = trs[trs.length - 1];
  if (last) { const c = last.querySelector('td.num'); if (c) c.focus(); }
}

function addLeadRow() {
  const lead = { id: uuid(), name: '', addy: '', ssn: '', dob: '', state: ACTIVE_STATE || 'CA', notes: '', used: {} };
  DATA.leads.push(lead);
  recomputeStates(); scheduleSave(); render();
  const trs = document.querySelectorAll('#view table.grid tbody tr');
  const last = trs[trs.length - 1];
  if (last) { const c = last.querySelector('td.name'); if (c) c.focus(); }
}

function renderLeads() {
  const layout = el('div', 'layout'); const side = el('aside', 'sidebar');
  side.append(el('h4', '', 'States'));
  DATA.states.forEach(s => {
    const b = el('button', 'state-btn' + (s.code === ACTIVE_STATE ? ' active' : ''));
    b.append(el('span', '', s.code === 'UNKNOWN' ? 'no address' : s.code)); b.append(el('span', 'cnt', String(s.count)));
    b.onclick = () => { ACTIVE_STATE = s.code; render(); }; side.append(b);
  });
  const content = el('div', 'content'); const tb = el('div', 'toolbar');
  const search = el('input'); search.placeholder = 'filter name / street / ssn…'; search.value = SEARCH; search.oninput = () => { SEARCH = search.value; render(); };
  const rows = DATA.leads.filter(l => l.state === ACTIVE_STATE && (!SEARCH || (l.name + ' ' + l.addy + ' ' + l.ssn + ' ' + l.dob).toLowerCase().includes(SEARCH.toLowerCase())));
  const impL = el('button', 'pill-btn', 'import'); impL.onclick = () => openImport('leads');
  const addBtn = el('button', 'pill-btn', '+ add row');
  addBtn.onclick = addLeadRow;
  tb.append(search, impL, addBtn, el('div', 'count', `${rows.length} lead(s) in ${ACTIVE_STATE} — click any cell to edit`));
  content.append(tb);
  if (!rows.length) content.append(el('div', 'empty-msg', 'no leads in this state'));
  else {
    const t = el('table', 'grid'); const hr = el('tr');
    ['Name', 'Addy', 'SSN', 'DOB'].forEach(h => hr.append(el('th', '', h)));
    DATA.accounts.forEach(a => hr.append(acctTh(a)));
    hr.append(el('th', '', 'Notes')); hr.append(el('th', '', ''));
    const thead = el('thead'); thead.append(hr); t.append(thead);
    const tbody = el('tbody');
    rows.forEach(l => {
      const tr = el('tr');
      tr.append(editCell(el('td', 'name'), () => l.name, v => l.name = v));
      tr.append(editCell(el('td', 'addy'), () => l.addy, v => l.addy = v));
      tr.append(editCell(el('td', 'ssn'), () => l.ssn, v => l.ssn = v, { stripDashes: true }));
      tr.append(editCell(el('td', 'dob'), () => l.dob, v => l.dob = v));
      DATA.accounts.forEach(a => tr.append(editCell(el('td', 'mark'), () => l.used[a.key] || '', v => l.used[a.key] = v, { kind: 'used', confirmClear: true, sync: v => upsertMark('lead', nrm(l.name) + '|' + nrm(l.addy), a.key, v) })));
      tr.append(editCell(el('td', 'muted'), () => l.notes || '', v => l.notes = v));
      const delTd = el('td', 'del');
      const delBtn = el('button', 'rowdel', '×');
      delBtn.title = 'delete this lead';
      delBtn.onclick = () => deleteLeadRow(l);
      delTd.append(delBtn); tr.append(delTd);
      tbody.append(tr);
    });
    t.append(tbody); content.append(t);
  }
  layout.append(side, content); $('#view').replaceChildren(layout);
}
function renderUnsearched() {
  const wrap = el('div', 'content');
  const tb = el('div', 'toolbar');
  const search = el('input'); search.placeholder = 'filter name / address…';
  const count = el('div', 'count');
  tb.append(search, count); wrap.append(tb);
  const t = el('table', 'grid'); const thead = el('thead'); const hr = el('tr');
  ['Name', 'Addy', 'Age', 'Sex', 'State'].forEach(h => hr.append(el('th', '', h)));
  thead.append(hr); t.append(thead);
  const tbody = el('tbody'); t.append(tbody);
  const draw = () => {
    const q = search.value.toLowerCase();
    const rows = UNSEARCHED.filter(r => !q || (r.name + ' ' + r.addy).toLowerCase().includes(q));
    count.textContent = `${rows.length} unsearched · age 60–65`;
    tbody.replaceChildren();
    rows.forEach(r => {
      const tr = el('tr');
      tr.append(el('td', 'name', r.name)); tr.append(el('td', 'addy', r.addy));
      tr.append(el('td', 'num', r.age != null ? String(r.age) : '')); tr.append(el('td', '', r.sex || ''));
      tr.append(el('td', '', r.state || 'CA')); tbody.append(tr);
    });
  };
  search.oninput = draw; draw();
  wrap.append(t); $('#view').replaceChildren(wrap);
}

function render() { renderTabs(); if (TAB === 'banks') renderBanks(); else if (TAB === 'leads') renderLeads(); else renderUnsearched(); }

// ---------------- login / boot ----------------
function showLogin(msg = '') {
  $('#login').hidden = false; $('#app').hidden = true;
  $('#lerr').style.color = ''; $('#lerr').textContent = msg;
}
async function enterApp() {
  $('#login').hidden = true; $('#app').hidden = false;
  setStatus('loading…');
  const res = await loadData();
  if (!res.ok) setStatus(res.msg || 'load failed');
}

// theme
(function () {
  let dark = false; try { dark = localStorage.getItem('theme') === 'dark'; } catch (e) {}
  if (dark) document.body.classList.add('dark');
  const btn = $('#theme');
  const sync = () => btn.textContent = document.body.classList.contains('dark') ? '☀️' : '🌙';
  sync();
  btn.onclick = () => { document.body.classList.toggle('dark'); try { localStorage.setItem('theme', document.body.classList.contains('dark') ? 'dark' : 'light'); } catch (e) {} sync(); };
})();

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#lerr'); err.style.color = 'var(--muted)'; err.textContent = 'signing in…';
  trace('clicked enter');
  let secs = 0; const iv = setInterval(() => { secs++; err.textContent = 'signing in… ' + secs + 's'; }, 1000);
  let res;
  try { res = await login($('#lu').value, $('#lp').value); }
  catch (ex) { res = { ok: false, msg: 'error: ' + (ex.message || ex) }; }
  clearInterval(iv);
  trace('login result ok=' + res.ok + (res.msg ? (' msg=' + res.msg) : ''));
  if (res.ok) {
    try { await enterApp(); } catch (ex) { err.style.color = ''; err.textContent = 'loaded but render error: ' + (ex.message || ex); }
  } else { err.style.color = ''; err.textContent = res.msg; }
});
$('#logout').onclick = () => { localStorage.removeItem('auth'); AUTH = null; showLogin(); };
$('#revert').onclick = () => { revert(); };

// add-account modal
$('#addacct').onclick = () => { $('#acctmodal').hidden = false; $('#acct-err').textContent = ''; $('#acct-first').focus(); };
$('#acct-cancel').onclick = () => { $('#acctmodal').hidden = true; };
$('#acct-add').onclick = () => {
  if (addAccount($('#acct-first').value, $('#acct-carrier').value)) {
    $('#acctmodal').hidden = true; $('#acct-first').value = ''; $('#acct-carrier').value = '';
  } else { $('#acct-err').textContent = 'enter both a first name and a carrier'; }
};
$('#acctmodal').addEventListener('click', (e) => { if (e.target.id === 'acctmodal') $('#acctmodal').hidden = true; });

// import wiring
$('#imp-cancel').onclick = () => { $('#importmodal').hidden = true; };
$('#importmodal').addEventListener('click', (e) => { if (e.target.id === 'importmodal') $('#importmodal').hidden = true; });
$('#imp-file').addEventListener('change', (e) => {
  const f = e.target.files[0]; if (!f) return;
  const rd = new FileReader(); rd.onload = () => { $('#imp-text').value = rd.result; }; rd.readAsText(f);
});
$('#imp-go').onclick = () => {
  const txt = $('#imp-text').value.trim();
  if (!txt) { $('#imp-result').style.color = ''; $('#imp-result').textContent = 'nothing to import'; return; }
  const r = IMPORT_TYPE === 'leads' ? importLeads(txt) : importBanks(txt);
  $('#imp-result').style.color = 'var(--okInk)';
  $('#imp-result').textContent = `${r.added} added, ${r.skipped} skipped (already present)`;
};

// expose for testing/automation
window.__sheet = { get data() { return DATA; }, recomputeStates, scheduleSave, render };

// build tag + live reachability check so failures are visible, not silent
document.getElementById('build').textContent = 'build b27';
(async () => {
  const net = document.getElementById('net');
  const r = await call('/auth/v1/settings', { auth: false, timeout: 8000 });
  if (r.ok) { net.textContent = 'server reachable'; net.style.color = 'var(--muted)'; }
  else { net.textContent = 'server UNREACHABLE — ' + (r.error || ('http ' + r.status)) + ' (VPN / extension / DNS)'; net.style.color = '#ff8f8f'; }
})();
(async () => {
  if (await authReady()) { await enterApp(); }
  else { showLogin(); }
})();
