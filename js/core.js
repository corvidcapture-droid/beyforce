/* Beyforce — core: database client, auth, router, small UI helpers. */
'use strict';

const CFG = window.BF_CONFIG || {};
const sb = window.supabase.createClient(CFG.url || location.origin, CFG.key || 'local', {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'beyforce-auth' },
  realtime: { params: { eventsPerSecond: 5 } }
});

/* ---------- helpers ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = d => d ? new Date(d + (String(d).length === 10 ? 'T12:00:00' : '')).toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '';
const minsBetween = (a, b) => { const m = t => { const [h, mm] = String(t || '0:0').split(':').map(Number); return h * 60 + mm; }; return m(b) - m(a); };
const addMins = (hm, mins) => { const [h, m] = String(hm || '0:0').split(':').map(Number); const t = (h * 60 + m + Math.round(mins)) % 1440; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
const fmtMins = m => { m = Math.max(0, Math.round(m)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? (m % 60) + ' min' : ''}`.trim() : `${m} min`; };
const fmtTime = d => d ? new Date(d).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }) : '';
const minsSince = d => d ? Math.floor((Date.now() - new Date(d).getTime()) / 60000) : 0;
const ageOn = (dob, day) => { const a = new Date(dob + 'T12:00:00'), b = new Date((day || new Date().toISOString().slice(0, 10)) + 'T12:00:00'); let y = b.getFullYear() - a.getFullYear(); if (b.getMonth() < a.getMonth() || (b.getMonth() === a.getMonth() && b.getDate() < a.getDate())) y--; return y; };
const uid = () => Math.random().toString(36).slice(2, 10);
const REGIONS = ['Pretoria', 'Johannesburg', 'Cape Town'];
const VENUES = ['Nexus Hub'];
const FIN = { spin: { label: 'Spin', pts: 1 }, over: { label: 'Over', pts: 2 }, burst: { label: 'Burst', pts: 2 }, extreme: { label: 'Extreme', pts: 3 }, misc: { label: 'Misc', pts: 1 } };
const MISC_REASONS = ['False launch', 'Late launch', 'Launch obstruction', 'Penalty', 'Other ruling'];

function toast(msg, kind) {
  const t = document.createElement('div');
  t.className = 'toast' + (kind ? ' ' + kind : ''); t.setAttribute('role', 'status'); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), kind === 'bad' ? 5200 : 2600);
}
function errMsg(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e);
  return m.replace(/^Deck problem: /, 'Deck problem: ');
}

/* ---------- data access ---------- */
async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message || 'Something went wrong');
  return data;
}
async function rpc(name, args) {
  const data = await q(sb.rpc(name, args || {}));
  if (data && typeof data === 'object' && !Array.isArray(data) && data.error) throw new Error(data.error);
  return data;
}

/* ---------- auth state ---------- */
const S = { user: null, account: null, players: [], judge: null, route: [], cache: {} };
async function loadAccount() {
  const { data } = await sb.auth.getSession();
  S.user = data.session ? data.session.user : null;
  if (S.user) {
    S.account = (await q(sb.from('accounts').select('*').eq('id', S.user.id).maybeSingle())) || { id: S.user.id, email: S.user.email, is_organiser: false };
    S.players = await q(sb.from('players').select('id, first_name, last_name, nickname, show_nickname, dob, judge_level, hidden').eq('account_id', S.user.id).order('created_at'));
  } else { S.account = null; S.players = []; }
}
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') { S.user = null; S.account = null; S.players = []; } });

// Judge session: player ID + PIN kept on this device only.
const JUDGE_KEY = 'beyforce-judge';
function judgeCreds() { try { return JSON.parse(localStorage.getItem(JUDGE_KEY) || 'null'); } catch { return null; } }
function setJudge(c) { if (c) localStorage.setItem(JUDGE_KEY, JSON.stringify(c)); else localStorage.removeItem(JUDGE_KEY); }

/* ---------- live updates: realtime when available, polling otherwise ---------- */
const Live = {
  timer: null, channel: null, fn: null, every: 20000,
  watch(fn, tables, fast) {
    this.stop(); this.fn = fn;
    let rt = false;
    try {
      if (CFG.url && tables && tables.length) {
        let ch = sb.channel('bf-' + uid());
        for (const t of tables) ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => this.kick());
        this.channel = ch.subscribe(status => { rt = status === 'SUBSCRIBED'; });
      }
    } catch { /* realtime unavailable */ }
    const tick = () => { this.timer = setTimeout(async () => { if (!document.hidden) await this.run(); tick(); }, rt ? this.every : (fast || 3000)); };
    tick();
  },
  kickTimer: null,
  kick() { clearTimeout(this.kickTimer); this.kickTimer = setTimeout(() => this.run(), 250); },
  busy: false,
  async run() { if (!this.fn || this.busy) return; this.busy = true; try { await this.fn(); } catch (e) { console.warn(e); } finally { this.busy = false; } },
  stop() { clearTimeout(this.timer); this.timer = null; this.fn = null; if (this.channel) { sb.removeChannel(this.channel); this.channel = null; } }
};

/* ---------- router ---------- */
const PAGES = {};
function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
async function render() {
  Live.stop();
  const parts = (location.hash.replace(/^#\/?/, '') || 'home').split('/').map(decodeURIComponent);
  S.route = parts;
  const page = PAGES[parts[0]] || PAGES.home;
  const main = $('#main');
  document.body.dataset.page = parts[0];
  $$('.nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href').replace('#/', '') === parts[0]));
  try { await page(main, parts.slice(1)); }
  catch (e) { console.error(e); main.innerHTML = `<section class="wrap"><div class="note bad"><p>${esc(errMsg(e))}</p></div></section>`; }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', render);

/* ---------- UI bits ---------- */
function field(id, label, input, hint) { return `<div class="field"><label for="${id}">${label}</label>${input}${hint ? `<small>${hint}</small>` : ''}</div>`; }
function playerName(p) { return p ? `${p.first_name} ${p.last_name}` : ''; }
const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'en', { sensitivity: 'base', numeric: true });
function shownName(p) { return p && p.show_nickname && p.nickname ? p.nickname : playerName(p); }
function tierChip(t) { return `<span class="chip tier-${esc(t)}">${esc(t)}</span>`; }
function statusChip(s) { const L = { draft: 'Draft', open: 'Registration open', running: 'Running', finished: 'Finished' }; return `<span class="chip st-${esc(s)}">${L[s] || esc(s)}</span>`; }

// QR (qrcode-generator) as an SVG string
function qrSvg(text, size) {
  const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(), cell = (size || 200) / (n + 8);
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${(c + 4) * cell} ${(r + 4) * cell}h${cell}v${cell}h-${cell}z`;
  return `<svg viewBox="0 0 ${size || 200} ${size || 200}" width="${size || 200}" height="${size || 200}" role="img" aria-label="QR code"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
const siteUrl = path => location.origin + location.pathname + '#/' + path;

// Camera QR scan using the browser's BarcodeDetector where available; returns text or null.
async function scanQR() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices) { toast('Scanning isn\'t supported on this browser. Type the player ID instead.', 'bad'); return null; }
  const det = new window.BarcodeDetector({ formats: ['qr_code'] });
  const ov = document.createElement('div'); ov.className = 'scan';
  ov.innerHTML = '<video playsinline muted></video><p>Point the camera at the QR code</p><button class="btn" type="button">Cancel</button>';
  document.body.appendChild(ov);
  const video = $('video', ov); let stream, done = false;
  const stop = () => { done = true; if (stream) stream.getTracks().forEach(t => t.stop()); ov.remove(); };
  return new Promise(async resolve => {
    $('button', ov).onclick = () => { stop(); resolve(null); };
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); video.srcObject = stream; await video.play(); }
    catch { stop(); toast('Camera unavailable', 'bad'); return resolve(null); }
    const loop = async () => {
      if (done) return;
      try { const codes = await det.detect(video); if (codes.length) { const v = codes[0].rawValue; stop(); return resolve(v); } } catch { }
      requestAnimationFrame(loop);
    };
    loop();
  });
}
// Accepts a raw player ID or a Beyforce QR link and returns the player ID.
const pickPlayerId = text => { const m = String(text || '').toUpperCase().match(/BF-\d{4,}/); return m ? m[0] : ''; };

/* Player search: type a name, nickname or player ID and pick from the list.
   source(text) returns [{id, name, sub}] (may be async). onPick({id, name}) runs when a player is chosen.
   A pasted or scanned ID / QR link is picked straight away. */
const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const matchesText = (t, ...fields) => { const n = norm(t); return !n || fields.some(f => norm(f).includes(n)); };
function playerSearch(input, source, onPick, opts = {}) {
  const box = document.createElement('div'); box.className = 'ac-list'; box.hidden = true; box.setAttribute('role', 'listbox');
  const wrap = document.createElement('div'); wrap.className = 'ac'; input.parentNode.insertBefore(wrap, input); wrap.append(input, box);
  input.setAttribute('autocomplete', 'off'); input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list');
  let items = [], active = 0, seq = 0;
  const pick = it => { box.hidden = true; input.value = opts.keep ? it.name : ''; onPick(it); };
  const draw = () => {
    box.hidden = !items.length;
    box.innerHTML = items.map((it, i) => `<button type="button" role="option" class="${i === active ? 'on' : ''}" data-i="${i}"><b>${esc(it.name)}</b>${it.sub ? ` <small>${esc(it.sub)}</small>` : ''}</button>`).join('');
    $$('button', box).forEach(b => b.onmousedown = e => { e.preventDefault(); pick(items[+b.dataset.i]); });
  };
  const run = async () => {
    const t = input.value, my = ++seq;
    if (norm(t).length < (opts.min ?? 1)) { items = []; return draw(); }
    const r = await source(t); if (my !== seq) return;
    items = (r || []).slice(0, 8); active = 0; draw();
  };
  let timer; input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 150); });
  input.addEventListener('focus', () => { if (opts.min === 0) run(); });
  input.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 150));
  input.addEventListener('keydown', async e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { active = (active + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length; draw(); } }
    else if (e.key === 'Escape') box.hidden = true;
    else if (e.key === 'Enter') {
      e.preventDefault(); clearTimeout(timer);
      const id = pickPlayerId(input.value);
      if (!items.length || seq === 0 || id) await run();
      const exact = id && items.find(it => it.id === id);
      if (exact || items.length) pick(exact || items[active]);
      else if (id) pick({ id, name: id });
      else toast('No player found with that name', 'bad');
    }
  });
  return { set: v => { input.value = v; }, focus: () => input.focus() };
}
// Search sources
const searchList = list => t => { const id = pickPlayerId(t); return list.filter(x => (id && x.id === id) || matchesText(t, x.name, x.alt, x.id)); };
const searchCards = (filter) => async t => {
  const id = pickPlayerId(t), w = String(t).replace(/[%,()*]/g, ' ').trim();
  let qy = sb.from('player_cards').select('id, name, judge_level');
  qy = id ? qy.eq('id', id) : qy.or(`name.ilike.%${w}%,id.ilike.%${w}%`);
  if (filter === 'judges') qy = qy.neq('judge_level', '');
  const r = await q(qy.order('name').limit(8));
  return r.map(c => ({ id: c.id, name: c.name, sub: c.id, judge: !!c.judge_level }));
};
