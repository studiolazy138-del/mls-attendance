/* MLS Attendance — Mr Lazy Studio
   One app, two roles: employee and boss. All attendance rules run on the server (Supabase). */
(() => {
'use strict';

const C = window.MLS_CONFIG || {};
const TZ = 'Asia/Kolkata';
const $app = document.getElementById('app');
const $modal = document.getElementById('modal-root');
let sb = null;

const S = {
  session: null, me: null, settings: null, holidays: [], offset: 0,
  tab: null, pos: null, watchId: null, clock: null,
  ym: null, data: {}, req: { kind: 'leave', start: '', end: '', time: '', reason: '' }
};

/* ---------------- utils ---------------- */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nowMs = () => Date.now() + S.offset;
const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
function istParts(ms) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, hh: (+p.hour) % 24, mm: +p.minute };
}
const todayStr = () => { const p = istParts(nowMs()); return ymd(p.y, p.m, p.d); };
const nowMin = () => { const p = istParts(nowMs()); return p.hh * 60 + p.mm; };
const tmin = (t) => { if (!t) return null; const [h, m] = t.split(':'); return (+h) * 60 + (+m); };
function addDays(s, n) { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
function isoDow(s) { const [y, m, d] = s.split('-').map(Number); const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return w === 0 ? 7 : w; }
function daysBetween(a, b) { const t = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((t(b) - t(a)) / 864e5); }
function fmtDate(s, o = { weekday: 'short', day: 'numeric', month: 'short' }) { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', { ...o, timeZone: 'UTC' }); }
function fmtTime(iso) { return iso ? new Date(iso).toLocaleTimeString('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }) : '—'; }
function fmtT(t) { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`; }
function hhmmIST(iso) { if (!iso) return ''; const p = istParts(new Date(iso).getTime()); return `${pad(p.hh)}:${pad(p.mm)}`; }
const monthOf = (s) => s.slice(0, 7);
function monthDays(ym) { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function monthLabel(ym) { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }); }
function shiftMonth(ym, n) { let [y, m] = ym.split('-').map(Number); m += n; while (m < 1) { m += 12; y--; } while (m > 12) { m -= 12; y++; } return `${y}-${pad(m)}`; }
function distM(lat1, lng1, lat2, lng2) {
  const r = (x) => x * Math.PI / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}
const holidayOn = (s) => S.holidays.find((h) => h.day === s);
const isWorking = (s) => S.settings.working_days.includes(isoDow(s)) && !holidayOn(s);
function workingDaysIn(a, b) { let n = 0; for (let s = a; s <= b; s = addDays(s, 1)) if (isWorking(s)) n++; return n; }
function workingDaysBetween(a, b) { let n = 0; for (let s = addDays(a, 1); s < b; s = addDays(s, 1)) if (isWorking(s)) n++; return n; }
function deviceId() {
  let id = localStorage.getItem('mls_device');
  if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`); localStorage.setItem('mls_device', id); }
  return id;
}
function greeting() { const h = istParts(nowMs()).hh; return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }
const firstName = (n) => String(n || '').split(' ')[0];

const ICON = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M9 14h6M9 18h4"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  pin: '<path d="M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  cam: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="3.5"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  left: '<path d="M15 18l-6-6 6-6"/>', right: '<path d="M9 18l6-6-6-6"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>',
  down: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>'
};
const ic = (n, s = 22) => `<svg class="i" viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true">${ICON[n]}</svg>`;

let toastTimer;
function toast(msg, err = false) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : ''); t.setAttribute('role', 'status'); t.textContent = msg;
  document.body.appendChild(t); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), err ? 5000 : 3000);
}

const ERR = {
  NOT_ALLOWED: 'Aapka account active nahi hai. Boss se baat karo.',
  DEVICE_MISMATCH: 'Ye account doosre phone pe locked hai. Boss se "Reset phone" karwao.',
  NOT_WORKING_DAY: 'Aaj office band hai — chhutti enjoy karo! 🎉',
  ALREADY_IN: 'Aaj ka check-in ho chuka hai.',
  GPS_WEAK: 'GPS signal kamzor hai. Thoda khidki/khuli jagah ke paas jaake dobara try karo.',
  SELFIE_MISSING: 'Selfie upload nahi hui. Internet check karke dobara try karo.',
  NOT_IN: 'Pehle check-in karo.',
  ALREADY_OUT: 'Aaj ka check-out ho chuka hai.',
  REASON_REQUIRED: 'Reason likhna zaroori hai.',
  DATE_PAST: 'Purani date ke liye request nahi bhej sakte.',
  DATE_ORDER: '"To" date "From" date ke baad honi chahiye.',
  TOO_LONG: 'Itni lambi leave app se nahi — boss se seedha baat karo.',
  NO_WORKING_DAYS: 'In dates mein koi working day nahi hai.',
  OVERLAP: 'In dates ki leave pehle se maangi hui hai.',
  TIME_REQUIRED: 'Time select karo.',
  CANNOT_CANCEL: 'Ye request ab cancel nahi ho sakti.',
  BOSS_ONLY: 'Ye sirf boss kar sakte hain.',
  NOT_PENDING: 'Is request pe faisla ho chuka hai.'
};
function errMsg(e) {
  const m = String((e && (e.message || e.error_description)) || e || '');
  const out = m.match(/OUT_OF_RANGE:(\d+)/);
  if (out) return `Aap office se ${out[1]} m door ho. Check-in sirf ${S.settings.radius_m} m ke andar hota hai.`;
  for (const k of Object.keys(ERR)) if (m.includes(k)) return ERR[k];
  if (/Invalid login credentials/i.test(m)) return 'Email ya password galat hai.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Internet nahi chal raha. Connection check karo.';
  return m || 'Kuch gadbad ho gayi. Dobara try karo.';
}

function getPos() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('Is phone mein location nahi hai.'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(p.coords),
      (e) => reject(new Error(e.code === 1 ? 'Location permission do (Settings → Location → Allow).' : 'Location nahi mili. GPS on karke dobara try karo.')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
}
function startWatch() {
  if (S.watchId != null || !('geolocation' in navigator)) return;
  S.watchId = navigator.geolocation.watchPosition((p) => { S.pos = p.coords; updateGpsChip(); },
    () => { S.pos = null; updateGpsChip(true); }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 });
}
function stopWatch() { if (S.watchId != null) { navigator.geolocation.clearWatch(S.watchId); S.watchId = null; } }
function updateGpsChip(failed) {
  const el = document.getElementById('gps'); if (!el || !S.settings) return;
  if (failed && !S.pos) { el.className = 'card tight bad'; el.innerHTML = `<div class="row">${ic('pin', 20)}<p class="small">Location band hai — check-in ke liye Location on karo.</p></div>`; return; }
  if (!S.pos) { el.className = 'card tight'; el.innerHTML = `<div class="row">${ic('pin', 20)}<p class="small muted">Location dhoondh rahe hain…</p></div>`; return; }
  const d = Math.round(distM(S.pos.latitude, S.pos.longitude, S.settings.office_lat, S.settings.office_lng));
  const ok = d <= S.settings.radius_m;
  el.className = 'card tight ' + (ok ? 'good' : 'bad');
  el.innerHTML = `<div class="row">${ic('pin', 20)}<p class="small">${ok ? `Aap office mein ho · ${d} m` : `Aap office se ${d} m door ho (limit ${S.settings.radius_m} m)`}</p></div>`;
}

/* ---------------- modal ---------------- */
let modalCleanup = null;
function openModal(html, onClose) {
  closeModal();
  $modal.innerHTML = `<div class="modal-back" id="mback"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  modalCleanup = onClose || null;
  document.getElementById('mback').addEventListener('click', (e) => { if (e.target.id === 'mback') closeModal(); });
  return $modal.querySelector('.modal');
}
function closeModal() { if (modalCleanup) { try { modalCleanup(); } catch (_) {} modalCleanup = null; } $modal.innerHTML = ''; }
const bind = (sel, ev, fn, root = document) => root.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, fn));

/* ---------------- boot ---------------- */
async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!window.supabase || !C.SUPABASE_URL || C.SUPABASE_URL.includes('YOUR-PROJECT')) {
    $app.innerHTML = `<div class="center"><h1 class="wordmark" style="font-size:24px">Mr Lazy<br>Studio</h1><p class="muted">App abhi setup nahi hua (config.js mein Supabase details bharni hain).</p></div>`;
    return;
  }
  sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  const { data } = await sb.auth.getSession();
  S.session = data.session;
  sb.auth.onAuthStateChange((ev, session) => {
    const had = !!S.session; S.session = session;
    if (ev === 'SIGNED_OUT' || (!session && had)) { S.me = null; renderLogin(); }
  });
  if (!S.session) return renderLogin();
  await start();
}

async function start() {
  $app.innerHTML = `<div class="center"><div class="spinner"></div></div>`;
  try {
    const uid = S.session.user.id;
    const [pr, st, hol, tm] = await Promise.all([
      sb.from('profiles').select('*').eq('id', uid).maybeSingle(),
      sb.from('settings').select('*').eq('id', 1).single(),
      sb.from('holidays').select('*').order('day'),
      sb.rpc('server_time')
    ]);
    if (pr.error) throw pr.error; if (st.error) throw st.error;
    S.me = pr.data; S.settings = st.data; S.holidays = hol.data || [];
    if (tm.data) { // server time (IST, no zone) → offset
      const srv = Date.parse(String(tm.data).replace(' ', 'T').slice(0, 19) + '+05:30');
      if (!isNaN(srv)) S.offset = srv - Date.now();
    }
    if (!S.me || !S.me.active) return renderBlocked('Ye email MLS team list mein nahi hai, ya account band hai. Boss se baat karo.');
    if (S.me.role !== 'boss') {
      const { data: b, error } = await sb.rpc('bind_device', { p_device: deviceId() });
      if (error) throw error;
      if (b === 'mismatch') return renderBlocked('Ye account doosre phone pe locked hai. Naye phone pe use karna hai toh boss se "Reset phone" karwao.');
    }
    S.ym = monthOf(todayStr());
    S.tab = S.me.role === 'boss' ? 'today' : 'home';
    if (!S.visBound) {
      S.visBound = true;
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.me && !$modal.innerHTML) refresh(); });
    }
    await refresh();
  } catch (e) {
    $app.innerHTML = `<div class="center"><p>${esc(errMsg(e))}</p><button class="btn ghost" id="retry">Dobara try karo</button></div>`;
    bind('#retry', 'click', start);
  }
}

async function refresh() {
  try { S.me.role === 'boss' ? await loadBoss() : await loadEmp(); }
  catch (e) { toast(errMsg(e), true); }
  render();
}

function render() {
  stopWatch(); clearInterval(S.clock);
  const views = S.me.role === 'boss'
    ? { today: bossToday, approvals: bossApprovals, report: bossReport, more: bossMore }
    : { home: empHome, requests: empRequests, history: empHistory, profile: empProfile };
  (views[S.tab] || Object.values(views)[0])();
}

function tabs(list) {
  return `<nav class="tabs"><div class="inner" style="grid-template-columns:repeat(${list.length},1fr)">${list.map((t) =>
    `<button data-tab="${t.id}" class="${S.tab === t.id ? 'on' : ''}" aria-label="${t.label}">${ic(t.icon)}${t.label}${t.badge ? `<span class="dot">${t.badge}</span>` : ''}</button>`).join('')}</div></nav>`;
}
function mount(html) {
  $app.innerHTML = html;
  bind('[data-tab]', 'click', (e) => { S.tab = e.currentTarget.dataset.tab; render(); window.scrollTo(0, 0); });
  bind('[data-refresh]', 'click', async () => { await refresh(); toast('Updated'); });
}

/* ---------------- login / blocked ---------------- */
function renderLogin() {
  stopWatch(); clearInterval(S.clock); closeModal();
  $app.innerHTML = `
  <div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:26px;padding:48px 30px 20px">
    <img src="icons/logo-white.png" alt="MLS logo" style="width:64px;height:64px;object-fit:contain">
    <div class="col" style="gap:12px">
      <h1 class="wordmark" style="font-size:30px">Mr Lazy<br>Studio</h1>
      <div style="width:48px;height:2px;background:var(--accent)"></div>
    </div>
    <p class="muted">We don’t rush good work.<br>But we do show up on time.</p>
  </div>
  <form id="lf" style="padding:8px 24px 36px;display:flex;flex-direction:column;gap:14px" autocomplete="on">
    <p class="eyebrow">Attendance · Login</p>
    <div class="field"><label for="em">Email</label><input id="em" type="email" autocomplete="username" required placeholder="you@gmail.com"></div>
    <div class="field"><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" required placeholder="••••••••"></div>
    <button class="btn primary" id="lb" type="submit">Login</button>
    <p class="tiny muted" style="text-align:center">Password bhool gaye? Boss se reset karwao.</p>
  </form>`;
  document.getElementById('lf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('lb'); btn.disabled = true; btn.textContent = 'Login ho raha hai…';
    const { data, error } = await sb.auth.signInWithPassword({ email: document.getElementById('em').value.trim(), password: document.getElementById('pw').value });
    if (error) { toast(errMsg(error), true); btn.disabled = false; btn.textContent = 'Login'; return; }
    S.session = data.session; await start();
  });
}
function renderBlocked(msg) {
  $app.innerHTML = `<div class="center">${ic('shield', 40)}<h2>Access nahi hai</h2><p class="muted">${esc(msg)}</p><button class="btn ghost" id="lo">Logout</button></div>`;
  bind('#lo', 'click', () => sb.auth.signOut());
}

/* ---------------- month maths (same rules as the report) ---------------- */
function computeMonth(ym, att, reqs) {
  const st = S.settings, today = todayStr(), nm = nowMin();
  const r = { working: 0, present: 0, on_time: 0, late: 0, half: 0, paid: 0, unpaid: 0, absent: 0, earlyNoInfo: 0, days: {} };
  const leave = {};
  reqs.filter((q) => q.kind === 'leave' && q.status === 'approved').forEach((q) => {
    let paidLeft = q.paid_days;
    for (let s = q.start_date; s <= q.end_date; s = addDays(s, 1)) {
      if (!isWorking(s)) continue;
      leave[s] = paidLeft > 0 ? 'paid' : 'unpaid'; if (paidLeft > 0) paidLeft--;
    }
  });
  const am = Object.fromEntries(att.map((a) => [a.day, a]));
  const n = monthDays(ym);
  for (let d = 1; d <= n; d++) {
    const s = `${ym}-${pad(d)}`;
    if (s > today) { r.days[s] = 'future'; continue; }
    if (!isWorking(s)) { r.days[s] = holidayOn(s) ? 'holiday' : 'off'; continue; }
    r.working++;
    const a = am[s];
    if (a && a.status) {
      r.present++; r[a.status === 'half_day' ? 'half' : a.status]++;
      if (a.early_leave && !a.informed) r.earlyNoInfo++;
      r.days[s] = a.status;
    } else if (leave[s]) { r[leave[s]]++; r.days[s] = 'leave'; }
    else if (s < today || nm > tmin(st.end_time)) { r.absent++; r.days[s] = 'absent'; }
    else r.days[s] = 'pending';
  }
  r.latePenalty = Math.floor(r.late / st.lates_per_halfday);
  r.halfTotal = r.half + r.latePenalty;
  r.cutDays = r.absent + r.unpaid + 0.5 * r.halfTotal;
  return r;
}
function paidLeftIn(ym, reqs) {
  const used = reqs.filter((q) => q.kind === 'leave' && ['pending', 'approved'].includes(q.status) && monthOf(q.start_date) === ym)
    .reduce((a, q) => a + q.paid_days, 0);
  return Math.max(0, S.settings.paid_leaves_per_month - used);
}

/* =================== EMPLOYEE =================== */
async function loadEmp() {
  const uid = S.me.id, from = `${shiftMonth(monthOf(todayStr()), -1)}-01`;
  const [a, q] = await Promise.all([
    sb.from('attendance').select('*').eq('user_id', uid).gte('day', from > `${S.ym}-01` ? `${S.ym}-01` : from).order('day', { ascending: false }),
    sb.from('requests').select('*').eq('user_id', uid).order('created_at', { ascending: false }).limit(60)
  ]);
  if (a.error) throw a.error; if (q.error) throw q.error;
  S.data.att = a.data; S.data.reqs = q.data;
}
function empTabs() {
  return tabs([{ id: 'home', label: 'Home', icon: 'home' }, { id: 'requests', label: 'Requests', icon: 'doc' },
    { id: 'history', label: 'History', icon: 'cal' }, { id: 'profile', label: 'Profile', icon: 'user' }]);
}
const STATUS = { on_time: ['On time', 'green'], late: ['Late', 'orange'], half_day: ['Half day', 'orange'] };

function empHome() {
  const st = S.settings, today = todayStr(), att = S.data.att.find((a) => a.day === today);
  const hol = holidayOn(today), tomorrowHol = holidayOn(addDays(today, 1));
  const leaveToday = S.data.reqs.find((q) => q.kind === 'leave' && q.status === 'approved' && q.start_date <= today && q.end_date >= today);
  const ym = monthOf(today);
  const m = computeMonth(ym, S.data.att.filter((a) => monthOf(a.day) === ym), S.data.reqs);
  const paidLeft = paidLeftIn(ym, S.data.reqs);
  const nextHol = S.holidays.find((h) => h.day > today);

  let statusPill = '<span class="pill">Not checked in</span>', btn = '', note = '';
  if (hol) {
    btn = `<button class="bigbtn" disabled><strong>Holiday</strong><small>${esc(hol.name)}</small></button>`;
    statusPill = `<span class="pill blue">${esc(hol.name)}</span>`;
  } else if (!st.working_days.includes(isoDow(today))) {
    btn = `<button class="bigbtn" disabled><strong>Day off</strong><small>Sunday</small></button>`;
  } else if (!att || !att.check_in_at) {
    btn = `<button class="bigbtn" id="cin">${ic('cam', 34)}<strong>Check in</strong><small>Selfie + location</small></button>`;
    if (leaveToday) note = `<p class="small c-blue" style="text-align:center">Aaj aapki leave approved hai.</p>`;
  } else if (!att.check_out_at) {
    const [l, c] = STATUS[att.status] || ['In', ''];
    statusPill = `<span class="pill ${c}">${l} · in ${fmtTime(att.check_in_at)}</span>`;
    btn = `<button class="bigbtn out" id="cout">${ic('out', 34)}<strong>Check out</strong><small>Office time till ${fmtT(st.end_time)}</small></button>`;
  } else {
    const [l, c] = STATUS[att.status] || ['Done', ''];
    statusPill = `<span class="pill ${c}">${l}</span>`;
    btn = `<button class="bigbtn" disabled>${ic('check', 34)}<strong>Done</strong><small>${fmtTime(att.check_in_at)} – ${fmtTime(att.check_out_at)}</small></button>`;
    if (att.early_leave && !att.informed) note = `<p class="small c-orange" style="text-align:center">Early leave record hui (bina request ke).</p>`;
  }

  const banner = hol ? `<div class="card warn"><p class="eyebrow c-accent">${esc(hol.name)}</p><p>${esc(hol.wish || `Happy ${hol.name}!`)}</p></div>`
    : tomorrowHol ? `<div class="card warn"><p class="eyebrow c-accent">Kal chhutti</p><p>${esc(tomorrowHol.message || `Kal ${tomorrowHol.name} ki chhutti hai.`)}</p></div>` : '';

  mount(`<main class="screen">
    <div class="between">
      <div class="col" style="gap:4px"><p class="eyebrow">${fmtDate(today)}</p><h1 class="title">${greeting()}, ${esc(firstName(S.me.name))}</h1></div>
      <button class="btn ghost small" data-refresh aria-label="Refresh">${ic('refresh', 18)}</button>
    </div>
    ${banner}
    <div class="card">
      <div class="between"><p class="eyebrow">Today</p>${statusPill}</div>
      <div class="row" style="align-items:baseline"><p id="clk" style="font-family:'Space Grotesk';font-size:40px;font-weight:700"></p><p class="muted small">server time</p></div>
      <p class="small soft">Office ${fmtT(st.start_time)} – ${fmtT(st.end_time)} · <span class="c-green">On time till ${fmtT(st.late_after)}</span></p>
    </div>
    ${(!att || !att.check_out_at) && !hol ? '<div id="gps" class="card tight"></div>' : ''}
    ${btn}${note}
    <p class="eyebrow">${monthLabel(ym)}</p>
    <div class="grid3">
      <div class="stat"><b>${m.present}</b><span>Present</span></div>
      <div class="stat"><b class="c-orange">${m.late}</b><span>Late (${st.lates_per_halfday} = ½ day)</span></div>
      <div class="stat"><b class="c-blue">${paidLeft}</b><span>Paid leave left</span></div>
    </div>
    ${m.halfTotal ? `<p class="small c-orange">Is mahine ${m.halfTotal} half day${m.latePenalty ? ` (${m.latePenalty} late ki wajah se)` : ''}.</p>` : ''}
    ${nextHol ? `<p class="small muted">Next holiday: ${esc(nextHol.name)} · ${fmtDate(nextHol.day)}</p>` : ''}
  </main>${empTabs()}`);

  const tick = () => { const p = istParts(nowMs()); const el = document.getElementById('clk'); if (el) el.textContent = `${((p.hh + 11) % 12) + 1}:${pad(p.mm)} ${p.hh >= 12 ? 'PM' : 'AM'}`; };
  tick(); S.clock = setInterval(tick, 10000);
  if (document.getElementById('gps')) { updateGpsChip(); startWatch(); }
  bind('#cin', 'click', openCheckIn);
  bind('#cout', 'click', doCheckOut);
}

function openCheckIn() {
  let stream = null, blob = null;
  const posP = getPos();
  posP.catch(() => {});
  const stop = () => { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; };
  const m = openModal(`
    <div class="between"><h2 style="font-size:16px;letter-spacing:.18em;text-transform:uppercase">Check-in selfie</h2><button class="btn ghost small" id="mx">Close</button></div>
    <div class="camera" id="cbox"><video id="vid" playsinline autoplay muted></video><div class="oval"></div></div>
    <p class="small muted" id="chint" style="text-align:center">Chehra oval ke andar rakho</p>
    <div id="cact"><button class="shutter" id="snap" aria-label="Take selfie"></button></div>
    <div class="row" style="justify-content:center">${ic('shield', 16)}<p class="tiny muted">Sirf live camera · gallery photo allowed nahi</p></div>`, stop);
  bind('#mx', 'click', closeModal, m);
  navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 960 } }, audio: false })
    .then((s) => { stream = s; const v = document.getElementById('vid'); if (v) v.srcObject = s; else stop(); })
    .catch((e) => { const h = document.getElementById('chint'); if (h) h.textContent = e.name === 'NotAllowedError' ? 'Camera permission do (Settings → Camera → Allow).' : 'Camera nahi khula. App band karke dobara kholo.'; });

  const snap = () => {
    const v = document.getElementById('vid'); if (!v || !v.videoWidth) return toast('Camera abhi ready nahi hai.', true);
    const w = 480, h = Math.round(v.videoHeight * (w / v.videoWidth));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d'); ctx.translate(w, 0); ctx.scale(-1, 1); ctx.drawImage(v, 0, 0, w, h);
    cv.toBlob((b) => {
      blob = b; stop();
      document.getElementById('cbox').innerHTML = `<img alt="Your selfie" src="${URL.createObjectURL(b)}">`;
      document.getElementById('chint').textContent = 'Selfie theek hai?';
      document.getElementById('cact').innerHTML = `<div class="grid2"><button class="btn ghost" id="retake">Retake</button><button class="btn primary" id="confirm">Check in</button></div>`;
      bind('#retake', 'click', () => { closeModal(); openCheckIn(); });
      bind('#confirm', 'click', submit);
    }, 'image/jpeg', 0.7);
  };
  const submit = async () => {
    const b = document.getElementById('confirm'); b.disabled = true; b.textContent = 'Ho raha hai…';
    try {
      const pos = await posP;
      const path = `${S.me.id}/${todayStr()}-${Date.now()}.jpg`;
      const up = await sb.storage.from('selfies').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      if (up.error) throw up.error;
      const { data, error } = await sb.rpc('check_in', { p_lat: pos.latitude, p_lng: pos.longitude, p_acc: pos.accuracy, p_selfie: path, p_device: deviceId() });
      if (error) throw error;
      closeModal();
      toast(data.status === 'on_time' ? 'Check-in ho gaya — on time ✅' : data.status === 'late' ? 'Check-in ho gaya — late record hua' : 'Check-in ho gaya — half day record hua');
      await refresh();
    } catch (e) { toast(errMsg(e), true); b.disabled = false; b.textContent = 'Check in'; }
  };
  bind('#snap', 'click', snap, m);
}

function doCheckOut() {
  const st = S.settings, today = todayStr();
  const early = nowMin() < tmin(st.end_time);
  const informed = S.data.reqs.some((q) => q.kind === 'early_leave' && q.start_date === today && q.status === 'approved');
  const m = openModal(`
    <h2>Check out?</h2>
    ${early && !informed ? `<div class="card warn"><p class="small">Abhi ${fmtT(st.end_time)} se pehle ja rahe ho. Bina approved request ke ye <b>early leave</b> record hoga.</p></div>` : `<p class="muted">Aaj ka din yahin khatam karein?</p>`}
    <div class="grid2">${early && !informed ? '<button class="btn ghost" id="toreq">Pehle request bhejo</button>' : '<button class="btn ghost" id="mx">Nahi</button>'}<button class="btn primary" id="go">Check out</button></div>`);
  bind('#mx', 'click', closeModal, m);
  bind('#toreq', 'click', () => { closeModal(); S.req = { kind: 'early_leave', start: today, end: today, time: '', reason: '' }; S.tab = 'requests'; render(); }, m);
  bind('#go', 'click', async (e) => {
    const b = e.currentTarget; b.disabled = true; b.textContent = 'Location le rahe hain…';
    try {
      const pos = await getPos();
      const { error } = await sb.rpc('check_out', { p_lat: pos.latitude, p_lng: pos.longitude, p_acc: pos.accuracy, p_device: deviceId() });
      if (error) throw error;
      closeModal(); toast('Check-out ho gaya. Kal milte hain 👋'); await refresh();
    } catch (err) { toast(errMsg(err), true); b.disabled = false; b.textContent = 'Check out'; }
  }, m);
}

const KIND = { leave: 'Leave', late_arrival: 'Coming late', early_leave: 'Leaving early' };
const RSTAT = { pending: ['Pending', 'orange'], approved: ['Approved', 'green'], rejected: ['Rejected', 'red'], cancelled: ['Cancelled', ''] };
function reqLine(q) {
  if (q.kind === 'leave') {
    const dates = q.start_date === q.end_date ? fmtDate(q.start_date) : `${fmtDate(q.start_date)} – ${fmtDate(q.end_date)}`;
    const unpaid = q.days - q.paid_days;
    const pay = q.paid_days && unpaid ? `${q.paid_days} paid + ${unpaid} unpaid` : q.paid_days ? `${q.paid_days} paid` : `${q.days} unpaid`;
    return `${dates} · ${q.days} day${q.days > 1 ? 's' : ''} · ${pay}`;
  }
  return `${fmtDate(q.start_date)} · ${q.kind === 'late_arrival' ? 'by' : 'at'} ${fmtT(q.at_time)}`;
}

function leavePreview() {
  const r = S.req, st = S.settings, today = todayStr();
  if (r.kind !== 'leave' || !r.start) return '';
  const end = r.end && r.end >= r.start ? r.end : r.start;
  const days = workingDaysIn(r.start, end);
  if (!days) return '<p class="small c-red">In dates mein koi working day nahi hai.</p>';
  const notice = daysBetween(today, r.start);
  const left = paidLeftIn(monthOf(r.start), S.data.reqs);
  const paid = notice >= st.paid_notice_days ? Math.min(days, left) : 0;
  const lines = [`<b>${days}</b> working day${days > 1 ? 's' : ''} · <b class="c-blue">${paid} paid</b>${days - paid ? ` + <b class="c-orange">${days - paid} unpaid</b>` : ''}`];
  if (notice < st.paid_notice_days) lines.push(`Paid leave ke liye ${st.paid_notice_days} din pehle batana hota hai — isliye unpaid.`);
  else if (left < days && left === 0) lines.push('Is mahine ki paid leave use ho chuki hai.');
  if (days > st.long_leave_days && workingDaysBetween(today, r.start) < st.long_leave_notice_wd)
    lines.push(`<span class="c-orange">${st.long_leave_days} din se lambi leave ke liye ${st.long_leave_notice_wd} working days pehle batana hota hai — "short notice" mark hoga.</span>`);
  return `<div class="card tight"><p class="small">${lines.join('<br>')}</p></div>`;
}

function empRequests() {
  const r = S.req, today = todayStr();
  if (!r.start) r.start = r.kind === 'leave' ? addDays(today, S.settings.paid_notice_days) : today;
  mount(`<main class="screen">
    <h1 class="title">New request</h1>
    <div class="chips" role="group" aria-label="Request type">${Object.entries(KIND).map(([k, l]) => `<button class="chip ${r.kind === k ? 'on' : ''}" data-kind="${k}">${l}</button>`).join('')}</div>
    ${r.kind === 'leave'
      ? `<p class="small c-blue">${S.settings.paid_leaves_per_month} paid leave / month · ${S.settings.paid_notice_days} din pehle maangni hogi · aage carry nahi hoti</p>
         <div class="grid2"><div class="field"><label for="rs">From</label><input type="date" id="rs" min="${today}" value="${esc(r.start)}"></div>
         <div class="field"><label for="re">To</label><input type="date" id="re" min="${esc(r.start || today)}" value="${esc(r.end || r.start)}"></div></div>
         <div id="prev">${leavePreview()}</div>`
      : `<div class="grid2"><div class="field"><label for="rs">Date</label><input type="date" id="rs" min="${today}" value="${esc(r.start)}"></div>
         <div class="field"><label for="rt">${r.kind === 'late_arrival' ? 'Kitne baje tak aaoge' : 'Kitne baje jaoge'}</label><input type="time" id="rt" value="${esc(r.time)}"></div></div>`}
    <div class="field"><label for="rr">Reason</label><textarea id="rr" placeholder="Boss ke liye chhota sa reason">${esc(r.reason)}</textarea></div>
    <button class="btn primary" id="rsub">Send to boss</button>
    <p class="eyebrow" style="margin-top:6px">My requests</p>
    <div class="list">${S.data.reqs.length ? S.data.reqs.map((q) => {
      const [l, c] = RSTAT[q.status];
      return `<div class="item"><div class="grow"><p class="name">${KIND[q.kind]}${q.short_notice ? ' <span class="pill orange">Short notice</span>' : ''}</p>
        <p class="tiny muted">${reqLine(q)}</p><p class="tiny soft">“${esc(q.reason)}”</p>${q.boss_note ? `<p class="tiny c-accent">Boss: ${esc(q.boss_note)}</p>` : ''}</div>
        <div class="col" style="align-items:flex-end"><span class="pill ${c}">${l}</span>${q.status === 'pending' ? `<button class="btn ghost small" data-cancel="${q.id}">Cancel</button>` : ''}</div></div>`;
    }).join('') : '<p class="small muted">Abhi koi request nahi.</p>'}</div>
  </main>${empTabs()}`);

  bind('[data-kind]', 'click', (e) => { const k = e.currentTarget.dataset.kind; S.req = { kind: k, start: '', end: '', time: '', reason: document.getElementById('rr').value }; empRequests(); });
  const sync = () => {
    r.start = document.getElementById('rs').value; r.reason = document.getElementById('rr').value;
    const re = document.getElementById('re'); if (re) { if (re.value < r.start) re.value = r.start; re.min = r.start; r.end = re.value; }
    const rt = document.getElementById('rt'); if (rt) r.time = rt.value;
    const p = document.getElementById('prev'); if (p) p.innerHTML = leavePreview();
  };
  bind('#rs,#re,#rt', 'change', sync); bind('#rr', 'input', sync);
  bind('#rsub', 'click', async (e) => {
    sync(); const b = e.currentTarget; b.disabled = true;
    try {
      const { data, error } = await sb.rpc('submit_request', { p_kind: r.kind, p_start: r.start || null, p_end: r.kind === 'leave' ? (r.end || r.start) : null, p_time: r.kind === 'leave' ? null : (r.time || null), p_reason: r.reason });
      if (error) throw error;
      toast(data.kind === 'leave' ? `Request bhej di — ${data.paid_days} paid, ${data.days - data.paid_days} unpaid` : 'Request boss ko bhej di');
      S.req = { kind: r.kind, start: '', end: '', time: '', reason: '' };
      await refresh();
    } catch (err) { toast(errMsg(err), true); b.disabled = false; }
  });
  bind('[data-cancel]', 'click', async (e) => {
    const { error } = await sb.rpc('cancel_request', { p_id: +e.currentTarget.dataset.cancel });
    if (error) return toast(errMsg(error), true);
    toast('Request cancel ho gayi'); await refresh();
  });
}

function calendarHtml(ym, days) {
  const n = monthDays(ym), first = isoDow(`${ym}-01`), today = todayStr();
  let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<div class="h">${d}</div>`).join('');
  for (let i = 1; i < first; i++) cells += '<div></div>';
  for (let d = 1; d <= n; d++) {
    const s = `${ym}-${pad(d)}`, k = days[s] || '';
    const cls = { holiday: 'leave off', off: 'off', future: '', pending: '' }[k] ?? k;
    cells += `<div class="d ${cls} ${s === today ? 'today' : ''}" title="${esc(k)}">${d}</div>`;
  }
  return `<div class="cal">${cells}</div>
  <div class="legend"><span><i style="background:var(--green)"></i>On time</span><span><i style="background:var(--orange)"></i>Late</span><span><i style="border:1px dashed var(--orange)"></i>Half day</span><span><i style="background:var(--blue)"></i>Leave</span><span><i style="background:var(--red)"></i>Absent</span></div>`;
}
function monthNav() {
  return `<div class="between card tight" style="padding:6px;flex-direction:row">
    <button class="btn ghost small" id="mprev" aria-label="Previous month" style="border:none;background:none">${ic('left', 20)}</button>
    <p style="font-weight:700;letter-spacing:.12em;text-transform:uppercase">${monthLabel(S.ym)}</p>
    <button class="btn ghost small" id="mnext" aria-label="Next month" style="border:none;background:none" ${S.ym >= monthOf(todayStr()) ? 'disabled' : ''}>${ic('right', 20)}</button></div>`;
}
function bindMonthNav(after) {
  bind('#mprev', 'click', async () => { S.ym = shiftMonth(S.ym, -1); await after(); });
  bind('#mnext', 'click', async () => { S.ym = shiftMonth(S.ym, 1); await after(); });
}

async function empHistory() {
  const ym = S.ym;
  let att = S.data.att.filter((a) => monthOf(a.day) === ym);
  if (ym < shiftMonth(monthOf(todayStr()), -1)) { // older months are fetched on demand
    const { data } = await sb.from('attendance').select('*').eq('user_id', S.me.id).gte('day', `${ym}-01`).lte('day', `${ym}-${monthDays(ym)}`);
    att = data || [];
  }
  const m = computeMonth(ym, att, S.data.reqs);
  mount(`<main class="screen">
    <h1 class="title">History</h1>
    ${monthNav()}
    ${calendarHtml(ym, m.days)}
    <div class="grid4">
      <div class="stat"><b>${m.present}</b><span>Present</span></div>
      <div class="stat"><b class="c-orange">${m.late}</b><span>Late</span></div>
      <div class="stat"><b class="c-orange">${m.halfTotal}</b><span>Half day</span></div>
      <div class="stat"><b class="c-red">${m.absent + m.unpaid}</b><span>Unpaid</span></div>
    </div>
    <div class="list">${att.sort((a, b) => b.day.localeCompare(a.day)).map((a) => {
      const [l, c] = STATUS[a.status] || ['—', ''];
      return `<div class="item"><div class="grow"><p class="name">${fmtDate(a.day)}</p><p class="tiny muted">In ${fmtTime(a.check_in_at)} · Out ${fmtTime(a.check_out_at)}${a.early_leave ? ' · early' : ''}${a.note ? ` · ${esc(a.note)}` : ''}</p></div><span class="pill ${c}">${l}</span></div>`;
    }).join('') || '<p class="small muted">Is mahine ka koi record nahi.</p>'}</div>
  </main>${empTabs()}`);
  bindMonthNav(empHistory);
}

function passwordCard() {
  return `<div class="card"><p class="eyebrow">Change password</p>
    <div class="field"><label for="np">New password (kam se kam 8 characters)</label><input id="np" type="password" autocomplete="new-password"></div>
    <button class="btn ghost" id="cp">Update password</button></div>`;
}
function bindPassword() {
  bind('#cp', 'click', async () => {
    const v = document.getElementById('np').value;
    if (v.length < 8) return toast('Password kam se kam 8 characters ka rakho.', true);
    const { error } = await sb.auth.updateUser({ password: v });
    if (error) return toast(errMsg(error), true);
    document.getElementById('np').value = ''; toast('Password update ho gaya');
  });
}
function installCard() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return `<div class="card"><p class="eyebrow">App ki tarah install karo</p><p class="small soft">${ios
    ? 'Safari mein Share button (⬆️) dabao → "Add to Home Screen" → Add.'
    : 'Chrome menu (⋮) → "Add to Home screen" / "Install app". APK mila hai toh woh install karo.'}</p></div>`;
}
function empProfile() {
  mount(`<main class="screen">
    <h1 class="title">Profile</h1>
    <div class="card"><p class="name" style="font-size:18px;font-weight:700">${esc(S.me.name)}</p><p class="small muted">${esc(S.me.email)}</p>${S.me.phone ? `<p class="small muted">${esc(S.me.phone)}</p>` : ''}
      <div class="row">${ic('shield', 16)}<p class="tiny muted">Ye account sirf is phone pe chalega.</p></div></div>
    <div class="card"><p class="eyebrow">Office rules</p><p class="small soft">
      ${fmtT(S.settings.start_time)} – ${fmtT(S.settings.end_time)}, Mon–Sat<br>
      ${fmtT(S.settings.late_after)} ke baad late · ${fmtT(S.settings.halfday_after)} ke baad half day<br>
      Har ${S.settings.lates_per_halfday} late = ½ day<br>
      ${S.settings.paid_leaves_per_month} paid leave/month, ${S.settings.paid_notice_days} din pehle maangni hogi<br>
      ${S.settings.long_leave_days} din se lambi leave: ${S.settings.long_leave_notice_wd} working days pehle batao<br>
      Jaldi jaana ho toh pehle request bhejo</p></div>
    ${passwordCard()}${installCard()}
    <button class="btn danger" id="lo">Logout</button>
    <p class="tiny muted" style="text-align:center">MLS Attendance v${esc(C.APP_VERSION || '1.0.0')} · We don’t rush good work.</p>
  </main>${empTabs()}`);
  bindPassword();
  bind('#lo', 'click', () => sb.auth.signOut());
}

/* =================== BOSS =================== */
async function loadBoss() {
  const ym = S.ym, today = todayStr();
  const from = `${ym}-01` < today ? `${ym}-01` : today;
  const to = `${ym}-${monthDays(ym)}` > today ? `${ym}-${monthDays(ym)}` : today;
  const [p, a, q, at] = await Promise.all([
    sb.from('profiles').select('*').order('name'),
    sb.from('attendance').select('*').gte('day', from).lte('day', to),
    sb.from('requests').select('*').or(`status.eq.pending,start_date.gte.${addDays(from, -62)}`).order('created_at', { ascending: false }).limit(400),
    sb.from('attendance').select('*').eq('day', today)
  ]);
  for (const r of [p, a, q, at]) if (r.error) throw r.error;
  S.data.people = p.data; S.data.att = a.data; S.data.reqs = q.data; S.data.todayAtt = at.data;
  S.data.team = p.data.filter((x) => x.role === 'employee' && x.active);
}
function bossTabs() {
  const pending = S.data.reqs.filter((q) => q.status === 'pending').length;
  return tabs([{ id: 'today', label: 'Today', icon: 'clock' }, { id: 'approvals', label: 'Approvals', icon: 'check', badge: pending || '' },
    { id: 'report', label: 'Reports', icon: 'chart' }, { id: 'more', label: 'More', icon: 'more' }]);
}
const nameOf = (id) => (S.data.people.find((p) => p.id === id) || {}).name || 'Unknown';

async function selfieUrl(path) {
  if (!path) return null;
  const { data } = await sb.storage.from('selfies').createSignedUrl(path, 3600);
  return data && data.signedUrl;
}

function todayState(p) {
  const today = todayStr(), a = S.data.todayAtt.find((x) => x.user_id === p.id);
  const lv = S.data.reqs.find((q) => q.user_id === p.id && q.kind === 'leave' && q.status === 'approved' && q.start_date <= today && q.end_date >= today);
  if (a && a.status) return { a, key: a.status, label: STATUS[a.status][0] + (a.status !== 'on_time' && a.informed ? ' (informed)' : ''), color: STATUS[a.status][1] };
  if (lv) return { key: 'leave', label: 'Leave', color: 'blue' };
  const late = nowMin() > tmin(S.settings.late_after);
  return { key: 'absent', label: late ? 'Not in' : 'Not yet', color: late ? 'red' : '' };
}

function bossToday() {
  const today = todayStr(), hol = holidayOn(today);
  const states = S.data.team.map((p) => ({ p, s: todayState(p) }));
  const cnt = (k) => states.filter((x) => x.s.key === k).length;
  const pending = S.data.reqs.filter((q) => q.status === 'pending');
  mount(`<main class="screen">
    <div class="between">
      <div class="col" style="gap:4px"><p class="eyebrow">${fmtDate(today)} · Boss</p><h1 class="title">Today at MLS</h1></div>
      <button class="btn ghost small" data-refresh aria-label="Refresh">${ic('refresh', 18)}</button>
    </div>
    ${hol ? `<div class="card warn"><p class="eyebrow c-accent">Holiday</p><p>${esc(hol.name)} — office band.</p></div>` : ''}
    <div class="grid4">
      <div class="stat"><b class="c-green">${cnt('on_time')}</b><span>On time</span></div>
      <div class="stat"><b class="c-orange">${cnt('late') + cnt('half_day')}</b><span>Late / ½</span></div>
      <div class="stat"><b class="c-blue">${cnt('leave')}</b><span>Leave</span></div>
      <div class="stat"><b class="c-red">${cnt('absent')}</b><span>Not in</span></div>
    </div>
    <p class="eyebrow">Team</p>
    <div class="list">${states.map(({ p, s }) => `
      <button class="item" data-person="${p.id}">
        ${s.a && s.a.in_selfie ? `<img class="thumb" data-selfie="${esc(s.a.in_selfie)}" alt="${esc(p.name)} selfie">` : `<div class="thumb">${ic(s.key === 'leave' ? 'cal' : 'user', 20)}</div>`}
        <div class="grow"><p class="name">${esc(p.name)}</p><p class="tiny muted">${s.a ? `In ${fmtTime(s.a.check_in_at)}${s.a.in_dist_m != null ? ` · ${s.a.in_dist_m} m` : ''}${s.a.check_out_at ? ` · Out ${fmtTime(s.a.check_out_at)}${s.a.early_leave ? ' (early)' : ''}` : ''}` : s.key === 'leave' ? 'Approved leave' : 'Check-in nahi hua'}</p></div>
        <span class="pill ${s.color}">${esc(s.label)}</span>
      </button>`).join('') || '<p class="small muted">Team list khaali hai.</p>'}</div>
    ${pending.length ? `<div class="card warn"><div class="between"><p class="eyebrow c-accent">Needs approval · ${pending.length}</p><button class="btn ghost small" data-tab="approvals">Open</button></div>
      ${pending.slice(0, 2).map((q) => `<p class="small"><b>${esc(nameOf(q.user_id))}</b> · ${KIND[q.kind]} · ${reqLine(q)}</p>`).join('')}</div>` : ''}
  </main>${bossTabs()}`);
  document.querySelectorAll('[data-selfie]').forEach(async (img) => { const u = await selfieUrl(img.dataset.selfie); if (u) img.src = u; });
  bind('[data-person]', 'click', (e) => openPersonDay(e.currentTarget.dataset.person, today));
}

async function openPersonDay(uid, day) {
  const a = (S.data.todayAtt.concat(S.data.att)).find((x) => x.user_id === uid && x.day === day);
  const m = openModal(`<div class="between"><h2>${esc(nameOf(uid))}</h2><button class="btn ghost small" id="mx">Close</button></div>
    <p class="eyebrow">${fmtDate(day, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
    ${a && a.in_selfie ? '<img class="selfie-big" id="big" alt="Check-in selfie">' : ''}
    ${a ? `<div class="card tight"><p class="small">Status: <b>${STATUS[a.status] ? STATUS[a.status][0] : '—'}</b>${a.informed ? ' · informed' : ''}</p>
      <p class="small">In: ${fmtTime(a.check_in_at)}${a.in_dist_m != null ? ` · ${a.in_dist_m} m from office (GPS ±${a.in_accuracy_m} m)` : ''}</p>
      <p class="small">Out: ${fmtTime(a.check_out_at)}${a.out_dist_m != null ? ` · ${a.out_dist_m} m` : ''}${a.early_leave ? ' · <span class="c-orange">early</span>' : ''}</p>
      ${a.in_lat ? `<a class="small" target="_blank" rel="noopener" href="https://maps.google.com/?q=${a.in_lat},${a.in_lng}">Map pe check-in location dekho</a>` : ''}
      ${a.note ? `<p class="small c-accent">Note: ${esc(a.note)}${a.edited_at ? ' (boss ne edit kiya)' : ''}</p>` : ''}</div>` : '<p class="muted">Is din ka koi record nahi.</p>'}
    <button class="btn ghost" id="fix">Attendance theek karo</button>`);
  bind('#mx', 'click', closeModal, m);
  bind('#fix', 'click', () => openFix(uid, day, a), m);
  if (a && a.in_selfie) { const u = await selfieUrl(a.in_selfie); const im = document.getElementById('big'); if (u && im) im.src = u; }
}

function openFix(uid, day, a) {
  const m = openModal(`<h2>Fix attendance</h2><p class="small muted">${esc(nameOf(uid))} · ${fmtDate(day)}</p>
    <div class="field"><label for="fs">Status</label><select id="fs">
      ${[['on_time', 'On time'], ['late', 'Late'], ['half_day', 'Half day'], ['absent', 'Absent (record hatao)']].map(([v, l]) => `<option value="${v}" ${a && a.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="grid2"><div class="field"><label for="fi">In time</label><input type="time" id="fi" value="${a ? hhmmIST(a.check_in_at) : ''}"></div>
    <div class="field"><label for="fo">Out time</label><input type="time" id="fo" value="${a ? hhmmIST(a.check_out_at) : ''}"></div></div>
    <div class="field"><label for="fn">Note (zaroori)</label><input id="fn" placeholder="jaise: phone kharab tha" value=""></div>
    <p class="tiny muted">Har badlav ka record (audit log) save hota hai.</p>
    <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn primary" id="fsave">Save</button></div>`);
  bind('#mx', 'click', closeModal, m);
  bind('#fsave', 'click', async () => {
    const note = document.getElementById('fn').value.trim();
    if (!note) return toast('Note likho ki kyun badla.', true);
    const { error } = await sb.rpc('boss_fix_attendance', { p_user: uid, p_day: day, p_status: document.getElementById('fs').value,
      p_in: document.getElementById('fi').value || null, p_out: document.getElementById('fo').value || null, p_note: note });
    if (error) return toast(errMsg(error), true);
    closeModal(); toast('Attendance update ho gayi'); await refresh();
  }, m);
}

function bossApprovals() {
  const pending = S.data.reqs.filter((q) => q.status === 'pending');
  const done = S.data.reqs.filter((q) => ['approved', 'rejected'].includes(q.status)).slice(0, 20);
  const card = (q, act) => {
    const [l, c] = RSTAT[q.status];
    return `<div class="card ${act ? 'warn' : 'tight'}">
      <div class="between"><p class="name" style="font-weight:600">${esc(nameOf(q.user_id))} · ${KIND[q.kind]}</p><span class="pill ${c}">${l}</span></div>
      <p class="small soft">${reqLine(q)}</p>
      ${q.short_notice ? `<p class="small c-orange">Short notice — ${S.settings.long_leave_notice_wd} working days pehle nahi bataya.</p>` : ''}
      <p class="small">“${esc(q.reason)}”</p>
      <p class="tiny muted">Bheja: ${new Date(q.created_at).toLocaleString('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</p>
      ${q.boss_note ? `<p class="tiny c-accent">Aapka note: ${esc(q.boss_note)}</p>` : ''}
      ${act ? `<div class="grid2"><button class="btn ghost" data-reject="${q.id}">Reject</button><button class="btn primary" data-approve="${q.id}">Approve</button></div>` : ''}</div>`;
  };
  mount(`<main class="screen">
    <div class="between"><h1 class="title">Approvals</h1><button class="btn ghost small" data-refresh aria-label="Refresh">${ic('refresh', 18)}</button></div>
    ${pending.length ? pending.map((q) => card(q, true)).join('') : '<div class="card tight"><p class="small muted">Koi pending request nahi. 👌</p></div>'}
    ${done.length ? `<p class="eyebrow">Recent</p>${done.map((q) => card(q, false)).join('')}` : ''}
  </main>${bossTabs()}`);
  const decide = async (id, ok, note) => {
    const { error } = await sb.rpc('decide_request', { p_id: id, p_approve: ok, p_note: note || null });
    if (error) return toast(errMsg(error), true);
    toast(ok ? 'Approved ✅' : 'Rejected'); closeModal(); await refresh();
  };
  bind('[data-approve]', 'click', (e) => decide(+e.currentTarget.dataset.approve, true));
  bind('[data-reject]', 'click', (e) => {
    const id = +e.currentTarget.dataset.reject;
    const m = openModal(`<h2>Reject request</h2><div class="field"><label for="rn">Reason (optional)</label><input id="rn" placeholder="Employee ko dikhega"></div>
      <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn danger" id="rj">Reject</button></div>`);
    bind('#mx', 'click', closeModal, m);
    bind('#rj', 'click', () => decide(id, false, document.getElementById('rn').value.trim()), m);
  });
}

function reportRows() {
  const ym = S.ym;
  return S.data.team.map((p) => ({
    p, m: computeMonth(ym, S.data.att.filter((a) => a.user_id === p.id && monthOf(a.day) === ym), S.data.reqs.filter((q) => q.user_id === p.id))
  }));
}
async function bossReport() {
  const rows = reportRows();
  mount(`<main class="screen">
    <div class="between"><h1 class="title">Monthly report</h1><button class="btn ghost small" data-refresh aria-label="Refresh">${ic('refresh', 18)}</button></div>
    ${monthNav()}
    <p class="small muted">${rows[0] ? rows[0].m.working : workingDaysIn(`${S.ym}-01`, `${S.ym}-${monthDays(S.ym)}`)} working days${S.ym === monthOf(todayStr()) ? ' ab tak' : ''} · Sunday & holidays off</p>
    <div class="tablebox"><table class="table">
      <thead><tr><th>Name</th><th>Present</th><th>Late</th><th>½ Day</th><th>Paid L</th><th>Unpaid</th><th>Cut</th></tr></thead>
      <tbody>${rows.map(({ p, m }) => `<tr data-row="${p.id}" style="cursor:pointer"><td><b>${esc(firstName(p.name))}</b></td><td>${m.present}</td><td class="c-orange">${m.late}</td><td class="c-orange">${m.halfTotal}</td><td class="c-blue">${m.paid}</td><td>${m.unpaid + m.absent}</td><td class="c-red">${m.cutDays}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="tiny muted">½ Day = 11 baje ke baad aaye + har ${S.settings.lates_per_halfday} late pe ½ day. Unpaid = unpaid leave + bina bataye absent. Cut = salary se katne wale din. Naam pe tap karo detail ke liye.</p>
    <button class="btn primary" id="csv">${ic('down', 18)}Download Excel</button>
  </main>${bossTabs()}`);
  bindMonthNav(async () => { await refresh(); });
  bind('[data-row]', 'click', (e) => openPersonMonth(e.currentTarget.dataset.row));
  bind('#csv', 'click', () => downloadCsv(rows));
}

function downloadCsv(rows) {
  const head = ['Name', 'Email', 'Working days', 'Present', 'On time', 'Late', 'Half day (after 11)', 'Half day (late penalty)', 'Paid leave', 'Unpaid leave', 'Absent (no leave)', 'Early leave (not informed)', 'Salary cut days'];
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [head.map(q).join(',')].concat(rows.map(({ p, m }) =>
    [p.name, p.email, m.working, m.present, m.on_time, m.late, m.half, m.latePenalty, m.paid, m.unpaid, m.absent, m.earlyNoInfo, m.cutDays].map(q).join(',')));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `MLS-attendance-${S.ym}.csv`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function openPersonMonth(uid) {
  const ym = S.ym, p = S.data.people.find((x) => x.id === uid);
  const att = S.data.att.filter((a) => a.user_id === uid && monthOf(a.day) === ym);
  const m = computeMonth(ym, att, S.data.reqs.filter((q) => q.user_id === uid));
  const lateDays = att.filter((a) => a.status !== 'on_time').sort((a, b) => a.day.localeCompare(b.day));
  const days = Object.keys(m.days).filter((s) => !['future', 'off', 'holiday'].includes(m.days[s])).sort().reverse();
  const md = openModal(`<div class="between"><h2>${esc(p.name)}</h2><button class="btn ghost small" id="mx">Close</button></div>
    <p class="eyebrow">${monthLabel(ym)}</p>
    ${calendarHtml(ym, m.days)}
    ${lateDays.length ? `<div class="card tight"><p class="eyebrow">Late / half days</p><div class="row" style="flex-wrap:wrap;gap:6px">${lateDays.map((a) => `<span class="pill ${a.status === 'late' ? 'orange' : 'red'}">${fmtDate(a.day, { day: 'numeric', month: 'short' })} · ${fmtTime(a.check_in_at)}</span>`).join('')}</div></div>` : ''}
    <p class="eyebrow">Days (tap to view / fix)</p>
    <div class="list">${days.map((s) => { const a = att.find((x) => x.day === s); const k = m.days[s];
      const lab = { on_time: ['On time', 'green'], late: ['Late', 'orange'], half_day: ['Half day', 'orange'], leave: ['Leave', 'blue'], absent: ['Absent', 'red'], pending: ['Today', ''] }[k] || [k, ''];
      return `<button class="item" data-day="${s}"><div class="grow"><p class="name">${fmtDate(s)}</p><p class="tiny muted">${a ? `In ${fmtTime(a.check_in_at)} · Out ${fmtTime(a.check_out_at)}${a.early_leave ? ' · early' : ''}` : ''}</p></div><span class="pill ${lab[1]}">${lab[0]}</span></button>`; }).join('')}</div>`);
  bind('#mx', 'click', closeModal, md);
  bind('[data-day]', 'click', (e) => openPersonDay(uid, e.currentTarget.dataset.day), md);
}

function bossMore() {
  const st = S.settings, today = todayStr();
  const upcoming = S.holidays.filter((h) => h.day >= addDays(today, -31));
  mount(`<main class="screen">
    <h1 class="title">More</h1>

    <div class="card"><p class="eyebrow">Holidays</p>
      <div class="list">${upcoming.map((h) => `<div class="item"><div class="grow"><p class="name">${esc(h.name)}</p><p class="tiny muted">${fmtDate(h.day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</p></div><button class="btn ghost small" data-delhol="${h.day}">Delete</button></div>`).join('') || '<p class="small muted">Koi holiday nahi.</p>'}</div>
      <div class="hr"></div>
      <div class="grid2"><div class="field"><label for="hd">Date</label><input type="date" id="hd" min="${today}"></div><div class="field"><label for="hn">Naam</label><input id="hn" placeholder="Diwali"></div></div>
      <div class="field"><label for="hm">Ek din pehle ka message (optional)</label><input id="hm" placeholder="Kal Diwali ki chhutti hai — office band rahega."></div>
      <div class="field"><label for="hw">Us din ki wish (optional)</label><input id="hw" placeholder="Happy Diwali from Mr Lazy Studio ✨"></div>
      <button class="btn ghost" id="addhol">Add holiday</button></div>

    <div class="card"><p class="eyebrow">Team</p>
      <div class="list">${S.data.people.filter((p) => p.role === 'employee').map((p) => `<div class="item"><div class="grow"><p class="name">${esc(p.name)}${p.active ? '' : ' <span class="pill red">Off</span>'}</p><p class="tiny muted">${esc(p.email)} · ${p.device_id ? 'Phone locked' : 'Phone not set'}</p></div>${p.device_id ? `<button class="btn ghost small" data-reset="${p.id}">Reset phone</button>` : ''}</div>`).join('') || '<p class="small muted">Abhi kisi employee ne login nahi kiya.</p>'}</div>
      <p class="tiny muted">Naya employee: Supabase mein staff list + login banana hota hai (setup guide dekho).</p></div>

    <div class="card"><p class="eyebrow">Office settings</p>
      <div class="grid2"><div class="field"><label for="sla">Latitude</label><input id="sla" inputmode="decimal" value="${st.office_lat}"></div><div class="field"><label for="slo">Longitude</label><input id="slo" inputmode="decimal" value="${st.office_lng}"></div></div>
      <button class="btn ghost small" id="here">${ic('pin', 16)}Abhi ki location use karo</button>
      <div class="grid2"><div class="field"><label for="srad">Radius (m)</label><input id="srad" type="number" min="30" max="1000" value="${st.radius_m}"></div><div class="field"><label for="slph">Late = ½ day after</label><input id="slph" type="number" min="1" max="10" value="${st.lates_per_halfday}"></div></div>
      <div class="grid2"><div class="field"><label for="sst">Start</label><input id="sst" type="time" value="${st.start_time.slice(0, 5)}"></div><div class="field"><label for="sen">End</label><input id="sen" type="time" value="${st.end_time.slice(0, 5)}"></div></div>
      <div class="grid2"><div class="field"><label for="sla2">Late after</label><input id="sla2" type="time" value="${st.late_after.slice(0, 5)}"></div><div class="field"><label for="shd">Half day after</label><input id="shd" type="time" value="${st.halfday_after.slice(0, 5)}"></div></div>
      <button class="btn primary" id="sset">Save settings</button></div>

    ${passwordCard()}${installCard()}
    <button class="btn danger" id="lo">Logout</button>
    <p class="tiny muted" style="text-align:center">MLS Attendance v${esc(C.APP_VERSION || '1.0.0')} · Boss</p>
  </main>${bossTabs()}`);

  bindPassword();
  bind('#lo', 'click', () => sb.auth.signOut());
  bind('#addhol', 'click', async () => {
    const day = document.getElementById('hd').value, name = document.getElementById('hn').value.trim();
    if (!day || !name) return toast('Date aur naam dono bharo.', true);
    const { error } = await sb.from('holidays').upsert({ day, name, message: document.getElementById('hm').value.trim() || null, wish: document.getElementById('hw').value.trim() || null });
    if (error) return toast(errMsg(error), true);
    const h = await sb.from('holidays').select('*').order('day'); S.holidays = h.data || S.holidays;
    toast('Holiday add ho gayi'); bossMore();
  });
  bind('[data-delhol]', 'click', async (e) => {
    const day = e.currentTarget.dataset.delhol;
    const { error } = await sb.from('holidays').delete().eq('day', day);
    if (error) return toast(errMsg(error), true);
    S.holidays = S.holidays.filter((h) => h.day !== day); toast('Holiday hata di'); bossMore();
  });
  bind('[data-reset]', 'click', async (e) => {
    const { error } = await sb.rpc('reset_device', { p_user: e.currentTarget.dataset.reset });
    if (error) return toast(errMsg(error), true);
    toast('Phone reset — ab naye phone pe login kar sakta hai'); await refresh();
  });
  bind('#here', 'click', async () => {
    try { const p = await getPos(); document.getElementById('sla').value = p.latitude.toFixed(7); document.getElementById('slo').value = p.longitude.toFixed(7); toast(`Location mili (±${Math.round(p.accuracy)} m). Save dabao.`); }
    catch (err) { toast(errMsg(err), true); }
  });
  bind('#sset', 'click', async () => {
    const v = (id) => document.getElementById(id).value;
    const upd = { office_lat: parseFloat(v('sla')), office_lng: parseFloat(v('slo')), radius_m: parseInt(v('srad'), 10), lates_per_halfday: parseInt(v('slph'), 10),
      start_time: v('sst'), end_time: v('sen'), late_after: v('sla2'), halfday_after: v('shd') };
    if ([upd.office_lat, upd.office_lng].some(isNaN) || !(upd.radius_m >= 30) || !(upd.lates_per_halfday >= 1)) return toast('Values check karo.', true);
    const { data, error } = await sb.from('settings').update(upd).eq('id', 1).select().single();
    if (error) return toast(errMsg(error), true);
    S.settings = data; toast('Settings save ho gayi');
  });
}

boot();
})();
