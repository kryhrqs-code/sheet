// language: JavaScript, file: web/app.js
// Public, Supabase-backed version. Logs in via Supabase Auth (email/password),
// then reads/writes the app_state document under RLS. No local server needed.
// The anon key below is public by design; RLS keeps it locked out of the data.

const SUPABASE_URL = "https://svmthvofrbvjbbahiynr.supabase.co";
const SUPABASE_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN2bXRodm9mcmJ2amJiYWhpeW5yIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5MjE0MDQsImV4cCI6MjExMTQ5NzQwNH0.VlWh_LEsqW2YwgV2w67paWLQBTexAwl4X63zfeYHMDw"; // replaced below at deploy
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON);

let DATA = { accounts: [], states: [], leads: [], banks: [] };
let TAB = 'banks', ACTIVE_STATE = null, SEARCH = '', saveTimer = null;
const $ = (s, r = document) => r.querySelector(s);
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };

// ---------- auth ----------
function emailFor(user) {
  const u = (user || '').trim();
  if (u.includes('@')) return u.toLowerCase();
  return u.replace(/\s+/g, '').toLowerCase() + '@oyvey.local';
}
function lockState() {
  const until = parseInt(localStorage.getItem('lockUntil') || '0', 10);
  return until > Date.now() ? Math.ceil((until - Date.now()) / 60000) : 0;
}
function bumpFail() {
  const n = (parseInt(localStorage.getItem('fails') || '0', 10)) + 1;
  localStorage.setItem('fails', n);
  if (n >= 3) { localStorage.setItem('lockUntil', String(Date.now() + 15 * 60000)); localStorage.setItem('fails', '0'); }
  return n;
}
function showLogin(msg = '') {
  $('#login').hidden = false; $('#app').hidden = true;
  const lock = lockState();
  $('#lerr').textContent = lock ? `locked — too many tries. try again in ${lock} min.` : msg;
}
async function startApp() {
  $('#login').hidden = true; $('#app').hidden = false;
  await loadData();
}
async function loadData() {
  setStatus('loading…');
  const { data, error } = await sb.from('app_state').select('data').eq('id', 1).single();
  if (error) { setStatus('load failed'); console.error(error); return; }
  DATA = data.data;
  ACTIVE_STATE = DATA.states.length ? DATA.states[0].code : null;
  render(); setStatus('synced');
}

// ---------- save ----------
function setStatus(t) { $('#status').textContent = t; }
function scheduleSave() {
  setStatus('saving…'); clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const { error } = await sb.from('app_state').update({ data: DATA, updated_at: new Date().toISOString() }).eq('id', 1);
    setStatus(error ? 'SAVE FAILED' : 'saved ✓');
    if (error) console.error(error);
  }, 300);
}

// ---------- render (same sheet UI) ----------
function markClass(v) {
  const s = (v || '').toLowerCase().trim();
  if (!s) return 'empty';
  if (s.includes('used')) return 'ok';
  if (s.includes('invalid') || s.includes('not real') || s.includes('shit') || s.includes('fake')) return 'bad';
  return 'warn';
}
function applyMark(td, v) { td.classList.remove('mark-ok', 'mark-bad', 'mark-warn', 'mark-empty'); td.classList.add('mark-' + markClass(v)); }
function editCell(td, get, set, opts = {}) {
  const { kind = 'text', stripDashes = false, confirmClear = false } = opts;
  td.classList.add('edit'); td.contentEditable = 'true'; td.spellcheck = false;
  const paint = () => { const v = get() ?? ''; td.textContent = v; if (kind === 'used') applyMark(td, v); };
  paint();
  td.addEventListener('focus', () => { const r = document.createRange(); r.selectNodeContents(td); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); });
  td.addEventListener('paste', (e) => { if (!stripDashes) return; e.preventDefault(); const t = (e.clipboardData || window.clipboardData).getData('text') || ''; document.execCommand('insertText', false, t.replace(/-/g, '')); });
  const commit = () => {
    let v = (td.innerText || '').replace(/\u00a0/g, ' ').trim();
    if (stripDashes) v = v.replace(/-/g, '').replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ').trim();
    const old = get() ?? '';
    if (confirmClear && /used/i.test(old) && !v && !confirm(`Clear "${old}"?`)) { paint(); return; }
    set(v);
    if (kind === 'used') applyMark(td, v); else td.textContent = v;
    scheduleSave();
  };
  td.addEventListener('blur', commit);
  td.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); td.blur(); } else if (e.key === 'Escape') { paint(); td.blur(); } });
  return td;
}
function renderTabs() { document.querySelectorAll('.tab').forEach(b => { b.classList.toggle('active', b.dataset.tab === TAB); b.onclick = () => { TAB = b.dataset.tab; render(); }; }); }
function renderBanks() {
  const wrap = el('div', 'content'); const tb = el('div', 'toolbar');
  tb.append(el('div', 'count', `${DATA.banks.length} accounts — click any cell to edit`)); wrap.append(tb);
  const t = el('table', 'grid'); const hr = el('tr');
  ['acc', 'rou'].forEach(h => hr.append(el('th', '', h)));
  DATA.accounts.forEach(a => hr.append(el('th', '', a.label)));
  const thead = el('thead'); thead.append(hr); t.append(thead);
  const tbody = el('tbody');
  DATA.banks.forEach(b => {
    const tr = el('tr');
    tr.append(editCell(el('td', 'num'), () => b.acc, v => b.acc = v));
    tr.append(editCell(el('td', 'num'), () => b.rou, v => b.rou = v));
    DATA.accounts.forEach(a => tr.append(editCell(el('td', 'mark'), () => b.used[a.key] || '', v => b.used[a.key] = v, { kind: 'used', confirmClear: true })));
    tbody.append(tr);
  });
  t.append(tbody); wrap.append(t); $('#view').replaceChildren(wrap);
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
  tb.append(search, el('div', 'count', `${rows.length} lead(s) in ${ACTIVE_STATE} — click any cell to edit`)); content.append(tb);
  if (!rows.length) content.append(el('div', 'empty-msg', 'no leads in this state'));
  else {
    const t = el('table', 'grid'); const hr = el('tr');
    ['Name', 'Addy', 'SSN', 'DOB'].forEach(h => hr.append(el('th', '', h)));
    DATA.accounts.forEach(a => hr.append(el('th', '', a.label))); hr.append(el('th', '', 'Notes'));
    const thead = el('thead'); thead.append(hr); t.append(thead);
    const tbody = el('tbody');
    rows.forEach(l => {
      const tr = el('tr');
      tr.append(editCell(el('td', 'name'), () => l.name, v => l.name = v));
      tr.append(editCell(el('td', 'addy'), () => l.addy, v => l.addy = v));
      tr.append(editCell(el('td', 'ssn'), () => l.ssn, v => l.ssn = v, { stripDashes: true }));
      tr.append(editCell(el('td', 'dob'), () => l.dob, v => l.dob = v));
      DATA.accounts.forEach(a => tr.append(editCell(el('td', 'mark'), () => l.used[a.key] || '', v => l.used[a.key] = v, { kind: 'used', confirmClear: true })));
      tr.append(editCell(el('td', 'muted'), () => l.notes || '', v => l.notes = v));
      tbody.append(tr);
    });
    t.append(tbody); content.append(t);
  }
  layout.append(side, content); $('#view').replaceChildren(layout);
}
function render() { renderTabs(); if (TAB === 'banks') renderBanks(); else renderLeads(); }

// ---------- theme ----------
(function initTheme() {
  if (localStorage.getItem('theme') === 'dark') document.body.classList.add('dark');
  const btn = $('#theme');
  const sync = () => btn.textContent = document.body.classList.contains('dark') ? '☀️' : '🌙';
  sync();
  btn.onclick = () => { document.body.classList.toggle('dark'); localStorage.setItem('theme', document.body.classList.contains('dark') ? 'dark' : 'light'); sync(); };
})();

// ---------- boot ----------
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = $('#lerr');
  if (lockState()) return showLogin();
  errEl.style.color = 'var(--muted)'; errEl.textContent = 'signing in…';
  try {
    const { error } = await sb.auth.signInWithPassword({ email: emailFor($('#lu').value), password: $('#lp').value });
    if (error) {
      const n = bumpFail();
      errEl.style.color = '';
      showLogin(lockState() ? '' : `wrong username or password — ${Math.max(1, 3 - n)} left`);
    }
  } catch (ex) {
    errEl.style.color = ''; errEl.textContent = 'error: ' + (ex.message || ex);
  }
});

// if the library failed to load, say so instead of doing nothing
if (!window.supabase) {
  document.getElementById('login').hidden = false;
  document.getElementById('lerr').textContent = 'failed to load — refresh the page';
}
$('#logout').onclick = async () => { await sb.auth.signOut(); showLogin(); };

(async () => {
  const { data: { session } } = await sb.auth.getSession();
  if (session) startApp(); else showLogin();
  sb.auth.onAuthStateChange((_e, s) => { if (s) startApp(); else showLogin(); });
})();
