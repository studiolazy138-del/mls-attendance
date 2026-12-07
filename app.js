/* MLS Attendance — Mr Lazy Studio
   One app, two roles: Manager and Employee. Attendance rules run on the server (Supabase). */
(() => {
'use strict';

const C = window.MLS_CONFIG || {};
const TZ = 'Asia/Kolkata';
const FACE_LIB = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1/dist/face-api.js';
const FACE_MODELS = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1/model/';
const $app = document.getElementById('app');
const $modal = document.getElementById('modal-root');
let sb = null;

const S = {
  session: null, me: null, settings: null, holidays: [], state: null, offset: 0,
  tab: null, page: null, pos: null, watchId: null, clock: null,
  ym: null, data: {}, req: { kind: 'leave', start: '', end: '', time: '', reason: '' }
};

/* ================= utilities ================= */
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
const fmtLong = (s) => fmtDate(s, { day: 'numeric', month: 'short', year: 'numeric' });
function fmtTime(iso) { return iso ? new Date(iso).toLocaleTimeString('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }) : '—'; }
function fmtStamp(iso) { return new Date(iso).toLocaleString('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); }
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
const isBirthday = (dob, day) => dob && dob.slice(5) === day.slice(5);
const joinDay = (p) => (p && p.created_at ? new Date(p.created_at).toLocaleDateString('en-CA', { timeZone: TZ }) : null);
const isManager = () => S.me && S.me.role === 'manager';

const ICON = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  doc: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M9 14h6M9 18h4"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M1 21a8 8 0 0 1 16 0M17 4a4 4 0 0 1 0 8M23 21a8 8 0 0 0-4-7"/>',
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
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  face: '<circle cx="12" cy="12" r="9"/><path d="M9 10h.01M15 10h.01M8.5 15a4.5 4.5 0 0 0 7 0"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  brief: '<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  mega: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  gift: '<rect x="3" y="8" width="18" height="4"/><path d="M12 8v13M19 12v9H5v-9M12 8H7.5a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8zM12 8h4.5a2.5 2.5 0 0 0 0-5C13 3 12 8 12 8z"/>',
  sign: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>'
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
  NOT_ALLOWED: 'Your account is not active. Please contact your manager.',
  DEVICE_MISMATCH: 'This account is registered on another device. Ask your manager to reset your device.',
  NOT_WORKING_DAY: 'The office is closed today.',
  ALREADY_IN: 'You have already checked in today.',
  GPS_WEAK: 'Location signal is weak. Move closer to a window and try again.',
  SELFIE_MISSING: 'The photo could not be uploaded. Check your internet connection and try again.',
  NOT_IN: 'Please check in first.',
  ALREADY_OUT: 'You have already checked out today.',
  RULES_NOT_ACCEPTED: 'Please review and accept the rule book first.',
  RULES_CHANGED: 'The rule book has been updated. Please review it again.',
  NAME_REQUIRED: 'Please type your full name.',
  FACE_NOT_ENROLLED: 'Face verification is not set up yet.',
  FACE_PENDING: 'Your face verification is awaiting approval.',
  FACE_REJECTED: 'Your reference photo was not approved. Please submit a new one.',
  FACE_NOT_FOUND: 'No face detected. Make sure your face is clearly visible and uncovered.',
  FACE_MISMATCH: 'Face does not match your registered photo. Remove any mask, cap or sunglasses and try again.',
  FACE_INVALID: 'Face could not be read. Please try again in better light.',
  FACE_ALREADY_APPROVED: 'Your face verification is already approved.',
  REASON_REQUIRED: 'Please enter a reason.',
  REASON_SHORT: 'Please give a reason of at least 20 characters.',
  CONFIRM_TEXT: 'Type RESIGN in capital letters to confirm.',
  RESIGNATION_EXISTS: 'You already have an active resignation.',
  CANNOT_WITHDRAW: 'This resignation can no longer be withdrawn.',
  DATE_PAST: 'Please choose a future date.',
  DATE_ORDER: 'The end date must be on or after the start date.',
  TOO_LONG: 'For leave longer than 60 days, please speak to your manager.',
  NO_WORKING_DAYS: 'There are no working days in the selected dates.',
  OVERLAP: 'You have already requested leave for these dates.',
  TIME_REQUIRED: 'Please select a time.',
  CANNOT_CANCEL: 'This request can no longer be cancelled.',
  MANAGER_ONLY: 'Only the manager can do this.',
  NOT_PENDING: 'This item has already been processed.',
  MONTH_NOT_CLOSED: 'This month is not complete yet.'
};
function errMsg(e) {
  if (e instanceof UserErr) return e.message;
  const m = String((e && (e.message || e.error_description)) || e || '');
  const out = m.match(/OUT_OF_RANGE:(\d+)/);
  if (out) return `You are ${out[1]} m from the office. Check-in is allowed within ${S.settings.radius_m} m.`;
  for (const k of Object.keys(ERR)) if (m.includes(k)) return ERR[k];
  if (/Invalid login credentials/i.test(m)) return 'Incorrect email or password.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'No internet connection. Please try again.';
  return 'Something went wrong. Please try again.';
}
class UserErr extends Error {}
const errCode = (e) => { const m = String((e && e.message) || e || ''); return Object.keys(ERR).find((k) => m.includes(k)) || (m.includes('OUT_OF_RANGE') ? 'OUT_OF_RANGE' : ''); };

/* ================= theme ================= */
function themeSetting() { try { return localStorage.getItem('mls_theme') || 'system'; } catch (_) { return 'system'; } }
function applyTheme(t) {
  try { localStorage.setItem('mls_theme', t); } catch (_) {}
  const eff = t === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : t;
  document.documentElement.setAttribute('data-theme', eff);
  const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.setAttribute('content', eff === 'light' ? '#F6F5F1' : '#0D0D0F');
}
function themeCard() {
  const t = themeSetting();
  return `<div class="card"><p class="eyebrow">Appearance</p><div class="seg" role="group" aria-label="Theme">
    ${[['light', 'Light'], ['dark', 'Dark'], ['system', 'Auto']].map(([v, l]) => `<button data-theme-set="${v}" class="${t === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
}
function bindTheme(rerender) { bind('[data-theme-set]', 'click', (e) => { applyTheme(e.currentTarget.dataset.themeSet); rerender(); }); }

/* ================= location ================= */
function getPos() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new UserErr('Location is not available on this device.'));
    navigator.geolocation.getCurrentPosition((p) => resolve(p.coords),
      (e) => reject(new UserErr(e.code === 1 ? 'Location permission is required. Enable it in your phone settings.' : 'Location could not be found. Turn on GPS and try again.')),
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
  if (failed && !S.pos) { el.className = 'card tight bad'; el.innerHTML = `<div class="row">${ic('pin', 20)}<p class="small">Location is off. Turn it on to check in.</p></div>`; return; }
  if (!S.pos) { el.className = 'card tight'; el.innerHTML = `<div class="row">${ic('pin', 20)}<p class="small muted">Finding your location…</p></div>`; return; }
  const d = Math.round(distM(S.pos.latitude, S.pos.longitude, S.settings.office_lat, S.settings.office_lng));
  const ok = d <= S.settings.radius_m;
  el.className = 'card tight ' + (ok ? 'good' : 'bad');
  el.innerHTML = `<div class="row">${ic('pin', 20)}<p class="small">${ok ? `At office · ${d} m` : `${d} m from office · check-in allowed within ${S.settings.radius_m} m`}</p></div>`;
}

/* ================= modal & binding ================= */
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
const val = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };

/* ================= camera & face ================= */
let faceReady = null;
function loadFace() {
  if (faceReady) return faceReady;
  faceReady = new Promise((resolve, reject) => {
    const go = async () => {
      try {
        const fa = window.faceapi;
        await fa.tf.ready();
        await Promise.all([
          fa.nets.tinyFaceDetector.loadFromUri(FACE_MODELS),
          fa.nets.faceLandmark68Net.loadFromUri(FACE_MODELS),
          fa.nets.faceRecognitionNet.loadFromUri(FACE_MODELS)
        ]);
        resolve(fa);
      } catch (e) { faceReady = null; reject(e); }
    };
    if (window.faceapi) return go();
    const s = document.createElement('script'); s.src = FACE_LIB; s.async = true;
    s.onload = go; s.onerror = () => { faceReady = null; reject(new UserErr('Face verification could not load. Check your internet connection.')); };
    document.head.appendChild(s);
  });
  return faceReady;
}
// returns { descriptor:number[] } or { error:'FACE_NOT_FOUND' | 'MULTIPLE' | 'TOO_SMALL' | 'UNCLEAR' }
async function readFace(canvas) {
  const fa = await loadFace();
  const res = await fa.detectAllFaces(canvas, new fa.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 })).withFaceLandmarks().withFaceDescriptors();
  if (!res.length) return { error: 'FACE_NOT_FOUND' };
  if (res.length > 1) return { error: 'MULTIPLE' };
  const f = res[0];
  if (f.detection.box.width < canvas.width * 0.22) return { error: 'TOO_SMALL' };
  if (f.detection.score < 0.7) return { error: 'UNCLEAR' };
  return { descriptor: Array.from(f.descriptor).map((x) => Math.round(x * 1e6) / 1e6) };
}
const FACE_HINT = {
  FACE_NOT_FOUND: 'No face detected. Make sure your face is clearly visible and uncovered.',
  MULTIPLE: 'More than one face detected. Only you should be in the photo.',
  TOO_SMALL: 'Move closer so your face fills the oval.',
  UNCLEAR: 'Face is not clear. Remove any mask, cap or sunglasses and face the light.'
};
async function startCamera(video) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 960 } }, audio: false });
  video.srcObject = stream; await video.play().catch(() => {});
  return stream;
}
function grab(video) {
  const w = 480, h = Math.round(video.videoHeight * (w / video.videoWidth));
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  cv.getContext('2d').drawImage(video, 0, 0, w, h);
  return cv;
}
const toBlob = (cv) => new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.72));
async function uploadSelfie(cv, tag) {
  const blob = await toBlob(cv);
  const path = `${S.me.id}/${tag}-${todayStr()}-${Date.now()}.jpg`;
  const up = await sb.storage.from('selfies').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (up.error) throw up.error;
  return path;
}
async function selfieUrl(path) {
  if (!path) return null;
  const { data } = await sb.storage.from('selfies').createSignedUrl(path, 3600);
  return data && data.signedUrl;
}
function fillSelfies(root = document) {
  root.querySelectorAll('[data-selfie]').forEach(async (img) => { const u = await selfieUrl(img.dataset.selfie); if (u) img.src = u; });
}

/* ================= push notifications ================= */
function b64ToBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
async function syncPush() {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return false;
    if (Notification.permission !== 'granted') return false;
    const { data: key } = await sb.rpc('push_public_key');
    if (!key) return false;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
    const j = sub.toJSON();
    await sb.rpc('save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
    return true;
  } catch (_) { return false; }
}

/* ================= boot ================= */
async function boot() {
  applyTheme(themeSetting());
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!window.supabase || !C.SUPABASE_URL) {
    $app.innerHTML = `<div class="center"><p class="muted">The app is temporarily unavailable. Please try again later.</p></div>`;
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
    const [ss, pr, st, hol, tm] = await Promise.all([
      sb.rpc('session_state', { p_device: deviceId() }),
      sb.from('profiles').select('*').eq('id', uid).maybeSingle(),
      sb.from('settings').select('*').eq('id', 1).single(),
      sb.from('holidays').select('*').order('day'),
      sb.rpc('server_time')
    ]);
    if (ss.error) throw ss.error;
    S.state = ss.data;
    if (!S.state || !S.state.allowed || !pr.data) return renderBlocked('Your account is not active. Please contact your manager.');
    if (S.state.device === 'mismatch') return renderBlocked(isManagerRole(pr.data) ? 'Your account is already active on 2 devices. Sign out on one of them or reset devices in Supabase.' : 'This account is registered on another device. Ask your manager to reset your device, then sign in again.');
    S.me = pr.data; S.settings = st.data; S.holidays = hol.data || [];
    if (tm.data) { const srv = Date.parse(String(tm.data).replace(' ', 'T').slice(0, 19) + '+05:30'); if (!isNaN(srv)) S.offset = srv - Date.now(); }
    S.ym = monthOf(todayStr());
    S.tab = isManager() ? 'today' : 'home'; S.page = null;
    if (!S.visBound) {
      S.visBound = true;
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.me && !$modal.innerHTML && !S.onboarding) refresh(); });
    }
    if (needsOnboarding()) return onboarding();
    syncPush();
    await refresh();
  } catch (e) {
    $app.innerHTML = `<div class="center"><p>${esc(errMsg(e))}</p><button class="btn ghost" id="retry">Try again</button></div>`;
    bind('#retry', 'click', start);
  }
}
const isManagerRole = (p) => p && p.role === 'manager';

async function refresh() {
  try { isManager() ? await loadManager() : await loadEmployee(); }
  catch (e) {
    if (e && (e.message === 'ONBOARD' || e.message === 'BLOCKED')) return;
    toast(errMsg(e), true);
  }
  render();
}

function render() {
  stopWatch(); clearInterval(S.clock);
  if (S.page) return S.page.render();
  const views = isManager()
    ? { today: mgrToday, approvals: mgrApprovals, report: mgrReport, notices: noticesView, more: mgrMore }
    : { home: empHome, requests: empRequests, history: empHistory, notices: noticesView, more: empMore };
  (views[S.tab] || Object.values(views)[0])();
}
function openPage(renderFn) { S.page = { render: renderFn }; window.scrollTo(0, 0); renderFn(); }
function closePage() { S.page = null; window.scrollTo(0, 0); render(); }
function pageHead(title) { return `<div class="row"><button class="btn ghost icon" id="back" aria-label="Back">${ic('left', 20)}</button><h1 class="title" style="font-size:20px">${esc(title)}</h1></div>`; }
function mountPage(html) { $app.innerHTML = `<main class="screen plain">${html}</main>`; bind('#back', 'click', closePage); }

function tabs(list) {
  return `<nav class="tabs"><div class="inner" style="grid-template-columns:repeat(${list.length},1fr)">${list.map((t) =>
    `<button data-tab="${t.id}" class="${S.tab === t.id ? 'on' : ''}" aria-label="${t.label}">${ic(t.icon)}${t.label}${t.badge ? `<span class="dot">${t.badge}</span>` : ''}</button>`).join('')}</div></nav>`;
}
function mount(html) {
  $app.innerHTML = html;
  bind('[data-tab]', 'click', (e) => { S.tab = e.currentTarget.dataset.tab; render(); window.scrollTo(0, 0); });
  bind('[data-refresh]', 'click', async () => { await refresh(); toast('Updated'); });
}
const refreshBtn = () => `<button class="btn ghost icon" data-refresh aria-label="Refresh">${ic('refresh', 18)}</button>`;

/* ================= login / blocked ================= */
function renderLogin() {
  stopWatch(); clearInterval(S.clock); closeModal();
  $app.innerHTML = `
  <div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:24px;padding:48px 30px 20px">
    <img class="logo" src="icons/logo-white.png" alt="Mr Lazy Studio logo">
    <div class="col" style="gap:12px">
      <h1 class="wordmark" style="font-size:30px">Mr Lazy<br>Studio</h1>
      <div style="width:48px;height:2px;background:var(--accent)"></div>
    </div>
    <p class="muted">We don’t rush good work.</p>
  </div>
  <form id="lf" style="padding:8px 24px 36px;display:flex;flex-direction:column;gap:14px" autocomplete="on">
    <div class="field"><label for="em">Email</label><input id="em" type="email" autocomplete="username" required></div>
    <div class="field"><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" required></div>
    <button class="btn primary" id="lb" type="submit">Sign in</button>
    <p class="tiny muted" style="text-align:center">Forgot your password? Contact your manager.</p>
  </form>`;
  document.getElementById('lf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('lb'); btn.disabled = true; btn.textContent = 'Signing in…';
    const { data, error } = await sb.auth.signInWithPassword({ email: val('em').trim(), password: val('pw') });
    if (error) { toast(errMsg(error), true); btn.disabled = false; btn.textContent = 'Sign in'; return; }
    S.session = data.session; await start();
  });
}
function renderBlocked(msg) {
  $app.innerHTML = `<div class="center">${ic('shield', 40)}<h2>Access unavailable</h2><p class="muted">${esc(msg)}</p><button class="btn ghost" id="lo">Sign out</button></div>`;
  bind('#lo', 'click', () => sb.auth.signOut());
}

/* ================= onboarding ================= */
const onboardKey = () => `mls_onboarded_${S.me.id}_${deviceId()}`;
function needsOnboarding() {
  if (!localStorage.getItem(onboardKey())) return true;
  if (!isManager() && !S.state.rules_accepted) return true;
  if (!isManager() && ['none', 'rejected'].includes(S.state.face_status)) return true;
  return false;
}
async function loadRules() {
  const { data, error } = await sb.from('rule_sections').select('*').order('position').order('id');
  if (error) throw error;
  return data || [];
}
function rulesHtml(rules) {
  return rules.map((r, i) => `<div class="card rule"><h3>${i + 1}. ${esc(r.title)}</h3><p>${esc(r.body)}</p></div>`).join('');
}

async function onboarding() {
  S.onboarding = true;
  const mgr = isManager();
  const firstTime = !localStorage.getItem(onboardKey());
  const steps = [];
  if (firstTime) steps.push('welcome', 'permissions', 'tutorial');
  if (!mgr && !S.state.rules_accepted) steps.push('rules');
  if (!mgr && ['none', 'rejected'].includes(S.state.face_status)) steps.push('face');
  let i = 0;
  const bar = () => steps.length > 1 ? `<div class="steps">${steps.map((_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('')}</div>` : '';
  const finish = async () => {
    localStorage.setItem(onboardKey(), '1'); S.onboarding = false;
    syncPush(); await refresh();
  };
  const next = () => { i++; if (i >= steps.length) finish(); else show(); };
  const show = async () => {
    window.scrollTo(0, 0);
    const step = steps[i];
    if (step === 'welcome') {
      $app.innerHTML = `<main class="screen plain">${bar()}
        <div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:18px">
          <img class="logo" src="icons/logo-white.png" alt="">
          <h1 class="title">Welcome, ${esc(firstName(S.me.name))}</h1>
          <p class="soft">${mgr ? 'Let’s set up this device. It only takes a minute.' : 'Let’s set up this device. You will allow a few permissions, see how the app works, read the office rules and register your face for check-in.'}</p>
        </div>
        <button class="btn primary" id="go">Get started</button></main>`;
      bind('#go', 'click', next);
    }
    if (step === 'permissions') {
      const st = { camera: false, location: false, notify: ('Notification' in window) && Notification.permission === 'granted' };
      const draw = () => {
        const need = mgr ? true : (st.camera && st.location);
        $app.innerHTML = `<main class="screen plain">${bar()}
          <h1 class="title">Permissions</h1>
          <p class="soft small">The app needs these permissions to work correctly.</p>
          ${permRow('camera', 'cam', 'Camera', 'Used for check-in selfies and face verification.', st.camera, !mgr)}
          ${permRow('location', 'pin', 'Location', 'Used to confirm you are at the office when you check in.', st.location, !mgr)}
          ${permRow('notify', 'bell', 'Notifications', 'Reminders, approvals, notices and holiday updates.', st.notify, false)}
          <div style="flex:1"></div>
          <button class="btn primary" id="go" ${need ? '' : 'disabled'}>Continue</button>
          ${need ? '' : '<p class="tiny muted" style="text-align:center">Camera and location are required.</p>'}</main>`;
        bind('[data-perm]', 'click', async (e) => {
          const k = e.currentTarget.dataset.perm;
          try {
            if (k === 'camera') { const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } }); s.getTracks().forEach((t) => t.stop()); st.camera = true; }
            if (k === 'location') { await getPos(); st.location = true; }
            if (k === 'notify') {
              if (!('Notification' in window)) { toast('Notifications are not supported here. On iPhone, add the app to your Home Screen first.', true); return; }
              st.notify = (await Notification.requestPermission()) === 'granted';
              if (!st.notify) toast('Notifications were not allowed. You can enable them later in phone settings.', true);
            }
          } catch (err) {
            toast(k === 'camera' ? 'Camera permission is required. Enable it in your phone settings.' : errMsg(err), true);
          }
          draw();
        });
        bind('#go', 'click', next);
      };
      draw();
    }
    if (step === 'tutorial') {
      const items = mgr ? [
        ['Today', 'See who has checked in, with their selfie and distance from the office.'],
        ['Approvals', 'Approve leave and time requests, face registrations, check-in reviews and resignations.'],
        ['Reports', 'Monthly attendance for each employee, with an Excel download.'],
        ['Notices & More', 'Post notices, manage holidays, the rule book, office settings and devices.']
      ] : [
        ['Check in', 'At the office, tap Check In and take a selfie. Your face and location are verified automatically.'],
        ['Check out', 'Tap Check Out when you leave. If you need to leave early, send a request first.'],
        ['Requests', 'Apply for leave, late arrival or early departure. You will be notified when the manager responds.'],
        ['History & summary', 'See your attendance calendar and sign your monthly summary.']
      ];
      $app.innerHTML = `<main class="screen plain">${bar()}
        <h1 class="title">How it works</h1>
        <div class="col" style="gap:16px">${items.map(([t, d], k) => `<div class="tutorial"><span class="n">${k + 1}</span><div class="col" style="gap:2px"><p style="font-weight:600">${t}</p><p class="small soft">${d}</p></div></div>`).join('')}</div>
        <div style="flex:1"></div>
        <button class="btn primary" id="go">Continue</button></main>`;
      bind('#go', 'click', next);
    }
    if (step === 'rules') {
      $app.innerHTML = `<main class="screen plain"><div class="center"><div class="spinner"></div></div></main>`;
      let rules = [];
      try { rules = await loadRules(); } catch (e) { toast(errMsg(e), true); }
      $app.innerHTML = `<main class="screen plain">${bar()}
        <h1 class="title">Rule Book</h1>
        <p class="soft small">Please read the office rules carefully. You need to accept them to use the app.</p>
        ${rulesHtml(rules)}
        <div class="card">
          <label class="check"><input type="checkbox" id="ack"> I have read and understood the rule book and agree to follow it.</label>
          <div class="field"><label for="nm">Type your full name to sign</label><input id="nm" autocomplete="name" placeholder="${esc(S.me.name)}"></div>
          <button class="btn primary" id="go" disabled>Accept and continue</button>
        </div></main>`;
      const check = () => { document.getElementById('go').disabled = !(document.getElementById('ack').checked && val('nm').trim().length >= 3); };
      bind('#ack', 'change', check); bind('#nm', 'input', check);
      bind('#go', 'click', async (e) => {
        e.currentTarget.disabled = true;
        const { error } = await sb.rpc('accept_rules', { p_version: S.state.rules_version, p_device: deviceId(), p_name: val('nm').trim() });
        if (error) { toast(errMsg(error), true); if (errCode(error) === 'RULES_CHANGED') return start(); e.currentTarget.disabled = false; return; }
        S.state.rules_accepted = true; next();
      });
    }
    if (step === 'face') {
      faceEnrol(next, bar());
    }
  };
  show();
}
function permRow(key, icon, title, desc, done, required) {
  return `<div class="perm">${ic(icon)}<div class="grow"><p style="font-weight:600">${title}${required ? '' : ' <span class="tiny muted">(recommended)</span>'}</p><p class="tiny muted">${desc}</p></div>
    ${done ? `<span class="pill green">${ic('check', 14)}Allowed</span>` : `<button class="btn ghost small" data-perm="${key}">Allow</button>`}</div>`;
}

/* face registration (first login, or after a rejection) */
function faceEnrol(done, header = '') {
  let stream = null;
  const stop = () => { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; };
  const rejected = S.state.face_status === 'rejected';
  $app.innerHTML = `<main class="screen plain">${header}
    <h1 class="title">Face registration</h1>
    ${rejected ? `<div class="card bad"><p class="small">Your previous photo was not approved${S.state.face_note ? `: ${esc(S.state.face_note)}` : '.'} Please take a new one.</p></div>` : ''}
    <p class="soft small">This photo is used to verify your face at every check-in. The manager will approve it.</p>
    <div class="card tight"><p class="small soft">• Face the camera directly in good light<br>• Remove mask, cap and sunglasses<br>• Keep your whole face inside the oval</p></div>
    <div class="camera" id="cbox"><video id="vid" playsinline autoplay muted></video><div class="oval"></div><p class="status" id="cst">Starting camera…</p></div>
    <div id="cact"><button class="shutter" id="snap" aria-label="Take photo" disabled></button></div></main>`;
  const setSt = (t) => { const el = document.getElementById('cst'); if (el) el.textContent = t; };
  startCamera(document.getElementById('vid')).then((s) => { stream = s; setSt('Loading face verification…'); return loadFace(); })
    .then(() => { setSt('Ready'); const b = document.getElementById('snap'); if (b) b.disabled = false; })
    .catch((e) => setSt(e && e.name === 'NotAllowedError' ? 'Camera permission is required.' : errMsg(e)));
  bind('#snap', 'click', async () => {
    const v = document.getElementById('vid'); if (!v || !v.videoWidth) return;
    const cv = grab(v); setSt('Checking your face…');
    const f = await readFace(cv).catch((e) => ({ error: e.message }));
    if (f.error) { setSt(FACE_HINT[f.error] || errMsg(f.error)); return; }
    stop();
    document.getElementById('cbox').innerHTML = `<img alt="Your photo" src="${cv.toDataURL('image/jpeg', 0.8)}" style="transform:scaleX(-1)">`;
    document.getElementById('cact').innerHTML = `<div class="grid2"><button class="btn ghost" id="retake">Retake</button><button class="btn primary" id="send">Submit</button></div>`;
    bind('#retake', 'click', () => faceEnrol(done, header));
    bind('#send', 'click', async (e) => {
      e.currentTarget.disabled = true; e.currentTarget.textContent = 'Submitting…';
      try {
        const path = await uploadSelfie(cv, 'face');
        const { error } = await sb.rpc('submit_face', { p_descriptor: f.descriptor, p_selfie: path });
        if (error) throw error;
        S.state.face_status = 'pending';
        toast('Submitted for approval');
        done();
      } catch (err) { toast(errMsg(err), true); e.currentTarget.disabled = false; e.currentTarget.textContent = 'Submit'; }
    });
  });
  return stop;
}

/* ================= month maths ================= */
function computeMonth(ym, att, reqs, since) {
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
  for (let d = 1; d <= monthDays(ym); d++) {
    const s = `${ym}-${pad(d)}`;
    if (s > today) { r.days[s] = 'future'; continue; }
    if (since && s < since && !am[s]) { r.days[s] = 'off'; continue; }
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
  const used = reqs.filter((q) => q.kind === 'leave' && ['pending', 'approved'].includes(q.status) && monthOf(q.start_date) === ym).reduce((a, q) => a + q.paid_days, 0);
  return Math.max(0, S.settings.paid_leaves_per_month - used);
}
const summaryJson = (m) => ({ working: m.working, present: m.present, on_time: m.on_time, late: m.late, half_days: m.halfTotal, paid_leave: m.paid, unpaid_leave: m.unpaid, absent: m.absent, early_not_informed: m.earlyNoInfo, deduction_days: m.cutDays });

/* ================= shared: notices ================= */
function unreadCount() {
  const mine = new Set((S.data.reads || []).filter((r) => r.user_id === S.me.id).map((r) => r.notice_id));
  return (S.data.notices || []).filter((n) => !mine.has(n.id)).length;
}
function noticesView() {
  const mgr = isManager();
  const mine = new Set((S.data.reads || []).filter((r) => r.user_id === S.me.id).map((r) => r.notice_id));
  const team = (S.data.team || []);
  const list = (S.data.notices || []).slice().sort((a, b) => (b.pinned - a.pinned) || b.created_at.localeCompare(a.created_at));
  mount(`<main class="screen">
    <div class="between"><h1 class="title">Notices</h1>${refreshBtn()}</div>
    ${mgr ? `<button class="btn primary" id="newn">${ic('plus', 18)}Post a notice</button>` : ''}
    <div class="list">${list.map((n) => {
      const reads = (S.data.reads || []).filter((r) => r.notice_id === n.id && team.some((t) => t.id === r.user_id)).length;
      const unread = !mgr && !mine.has(n.id);
      return `<button class="item ${unread ? 'unread' : ''}" data-notice="${n.id}"><div class="grow">
        <p class="name">${n.pinned ? '📌 ' : ''}${esc(n.title)}</p><p class="tiny muted">${fmtStamp(n.created_at)}${mgr ? ` · Read by ${reads}/${team.length}` : ''}</p></div>
        ${unread ? '<span class="pill accent">New</span>' : ''}</button>`;
    }).join('') || '<div class="card tight"><p class="small muted">No notices yet.</p></div>'}</div>
  </main>${isManager() ? mgrTabs() : empTabs()}`);
  bind('[data-notice]', 'click', (e) => openNotice(+e.currentTarget.dataset.notice));
  bind('#newn', 'click', () => editNotice());
}
async function openNotice(id) {
  const n = S.data.notices.find((x) => x.id === id); if (!n) return;
  const mgr = isManager();
  const readers = (S.data.reads || []).filter((r) => r.notice_id === id).map((r) => r.user_id);
  const m = openModal(`<p class="eyebrow">${fmtStamp(n.created_at)}</p><h2 class="h2">${esc(n.title)}</h2>
    <p class="soft" style="white-space:pre-line;line-height:1.6">${esc(n.body)}</p>
    ${mgr ? `<div class="card tight"><p class="eyebrow">Read by</p><p class="small">${(S.data.team || []).map((t) => `${readers.includes(t.id) ? '✓' : '○'} ${esc(t.name)}`).join('<br>') || '—'}</p></div>
      <div class="grid2"><button class="btn danger" id="del">Delete</button><button class="btn ghost" id="edit">Edit</button></div>` : ''}
    <button class="btn ${mgr ? 'ghost' : 'primary'}" id="mx">${mgr ? 'Close' : 'Got it'}</button>`);
  bind('#mx', 'click', closeModal, m);
  bind('#edit', 'click', () => editNotice(n), m);
  bind('#del', 'click', async () => {
    const { error } = await sb.from('notices').delete().eq('id', id);
    if (error) return toast(errMsg(error), true);
    closeModal(); toast('Notice deleted'); await refresh();
  }, m);
  if (!mgr && !readers.includes(S.me.id)) {
    const { error } = await sb.from('notice_reads').insert({ notice_id: id, user_id: S.me.id });
    if (!error) { S.data.reads.push({ notice_id: id, user_id: S.me.id }); }
  }
}
function editNotice(n) {
  const m = openModal(`<h2 class="h2">${n ? 'Edit notice' : 'New notice'}</h2>
    <div class="field"><label for="nt">Title</label><input id="nt" maxlength="120" value="${esc(n ? n.title : '')}"></div>
    <div class="field"><label for="nb">Message</label><textarea id="nb" rows="6">${esc(n ? n.body : '')}</textarea></div>
    <label class="check"><input type="checkbox" id="np" ${n && n.pinned ? 'checked' : ''}> Pin to top</label>
    ${n ? '' : '<p class="tiny muted">All employees will receive a notification.</p>'}
    <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn primary" id="ns">${n ? 'Save' : 'Post'}</button></div>`);
  bind('#mx', 'click', closeModal, m);
  bind('#ns', 'click', async () => {
    const row = { title: val('nt').trim(), body: val('nb').trim(), pinned: document.getElementById('np').checked };
    if (!row.title || !row.body) return toast('Please enter a title and a message.', true);
    const q = n ? sb.from('notices').update(row).eq('id', n.id) : sb.from('notices').insert(row);
    const { error } = await q;
    if (error) return toast(errMsg(error), true);
    closeModal(); toast(n ? 'Notice updated' : 'Notice posted'); await refresh();
  }, m);
}

/* ================= shared pieces ================= */
const STATUS = { on_time: ['On time', 'green'], late: ['Late', 'orange'], half_day: ['Half day', 'orange'] };
const KIND = { leave: 'Leave', late_arrival: 'Late arrival', early_leave: 'Early departure' };
const RSTAT = { pending: ['Pending', 'orange'], approved: ['Approved', 'green'], rejected: ['Declined', 'red'], cancelled: ['Cancelled', ''] };
function reqLine(q) {
  if (q.kind === 'leave') {
    const dates = q.start_date === q.end_date ? fmtDate(q.start_date) : `${fmtDate(q.start_date)} – ${fmtDate(q.end_date)}`;
    const unpaid = q.days - q.paid_days;
    const pay = q.paid_days && unpaid ? `${q.paid_days} paid, ${unpaid} unpaid` : q.paid_days ? `${q.paid_days} paid` : `${q.days} unpaid`;
    return `${dates} · ${q.days} day${q.days > 1 ? 's' : ''} · ${pay}`;
  }
  return `${fmtDate(q.start_date)} · ${q.kind === 'late_arrival' ? 'arriving by' : 'leaving at'} ${fmtT(q.at_time)}`;
}
function calendarHtml(ym, days) {
  const first = isoDow(`${ym}-01`), today = todayStr();
  let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<div class="h">${d}</div>`).join('');
  for (let i = 1; i < first; i++) cells += '<div></div>';
  for (let d = 1; d <= monthDays(ym); d++) {
    const s = `${ym}-${pad(d)}`, k = days[s] || '';
    const cls = { holiday: 'leave off', off: 'off', future: '', pending: '' }[k] ?? k;
    cells += `<div class="d ${cls} ${s === today ? 'today' : ''}">${d}</div>`;
  }
  return `<div class="cal">${cells}</div>
  <div class="legend"><span><i style="background:var(--green)"></i>On time</span><span><i style="background:var(--orange)"></i>Late</span><span><i style="border:1px dashed var(--orange)"></i>Half day</span><span><i style="background:var(--blue)"></i>Leave</span><span><i style="background:var(--red)"></i>Absent</span></div>`;
}
function monthNav(maxYm = monthOf(todayStr())) {
  return `<div class="between card tight" style="padding:6px;flex-direction:row">
    <button class="btn ghost icon" id="mprev" aria-label="Previous month" style="border:none;background:none">${ic('left', 20)}</button>
    <p style="font-weight:700;letter-spacing:.1em;text-transform:uppercase">${monthLabel(S.ym)}</p>
    <button class="btn ghost icon" id="mnext" aria-label="Next month" style="border:none;background:none" ${S.ym >= maxYm ? 'disabled' : ''}>${ic('right', 20)}</button></div>`;
}
function bindMonthNav(after) {
  bind('#mprev', 'click', async () => { S.ym = shiftMonth(S.ym, -1); await after(); });
  bind('#mnext', 'click', async () => { S.ym = shiftMonth(S.ym, 1); await after(); });
}
function passwordPage() {
  mountPage(`${pageHead('Change password')}
    <div class="field"><label for="np1">New password</label><input id="np1" type="password" autocomplete="new-password"></div>
    <div class="field"><label for="np2">Confirm new password</label><input id="np2" type="password" autocomplete="new-password"></div>
    <p class="tiny muted">At least 8 characters.</p>
    <button class="btn primary" id="cp">Update password</button>`);
  bind('#cp', 'click', async () => {
    const a = val('np1'), b = val('np2');
    if (a.length < 8) return toast('Password must be at least 8 characters.', true);
    if (a !== b) return toast('Passwords do not match.', true);
    const { error } = await sb.auth.updateUser({ password: a });
    if (error) return toast(errMsg(error), true);
    toast('Password updated'); closePage();
  });
}
async function rulebookPage() {
  mountPage(`${pageHead('Rule Book')}<div class="center"><div class="spinner"></div></div>`);
  let rules = [], acc = null;
  try {
    rules = await loadRules();
    const { data } = await sb.from('rule_acceptances').select('*').eq('user_id', S.me.id).order('accepted_at', { ascending: false }).limit(1);
    acc = data && data[0];
  } catch (e) { toast(errMsg(e), true); }
  if (!S.page) return;
  mountPage(`${pageHead('Rule Book')}
    ${acc ? `<p class="small muted">Accepted by ${esc(acc.typed_name)} on ${fmtStamp(acc.accepted_at)} (version ${acc.version}).</p>` : ''}
    ${rulesHtml(rules)}`);
}
function installCard() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) return '';
  return `<div class="card"><p class="eyebrow">Install the app</p><p class="small soft">${ios
    ? 'In Safari, tap Share, then “Add to Home Screen”.'
    : 'In Chrome, open the menu (⋮) and tap “Install app”.'}</p></div>`;
}
function menu(items) {
  return `<div class="menu">${items.map(([id, icon, label, note]) => `<button data-go="${id}">${ic(icon, 20)}<span class="grow">${label}</span>${note ? `<span class="muted">${note}</span>` : ''}${ic('right', 18)}</button>`).join('')}</div>`;
}

/* =================== EMPLOYEE =================== */
async function loadEmployee() {
  const uid = S.me.id;
  const from = `${shiftMonth(monthOf(todayStr()), -2)}-01`;
  const [a, q, n, r, rs, so, ss] = await Promise.all([
    sb.from('attendance').select('*').eq('user_id', uid).gte('day', from).order('day', { ascending: false }),
    sb.from('requests').select('*').eq('user_id', uid).order('created_at', { ascending: false }).limit(80),
    sb.from('notices').select('*').order('created_at', { ascending: false }).limit(50),
    sb.from('notice_reads').select('*').eq('user_id', uid),
    sb.from('resignations').select('*').eq('user_id', uid).order('submitted_at', { ascending: false }),
    sb.from('month_signoffs').select('*').eq('user_id', uid),
    sb.rpc('session_state', { p_device: deviceId() })
  ]);
  for (const x of [a, q, n, r, rs, so]) if (x.error) throw x.error;
  S.data.att = a.data; S.data.reqs = q.data; S.data.notices = n.data; S.data.reads = r.data;
  S.data.resign = rs.data; S.data.signoffs = so.data;
  if (ss.data) S.state = ss.data;
  if (S.state.device === 'mismatch') { renderBlocked('This account is registered on another device. Ask your manager to reset your device, then sign in again.'); throw new Error('BLOCKED'); }
  if (S.onboarding) throw new Error('ONBOARD');
  if (!S.state.rules_accepted || ['none', 'rejected'].includes(S.state.face_status)) { S.page = null; onboarding(); throw new Error('ONBOARD'); }
}
function empTabs() {
  const u = unreadCount();
  return tabs([{ id: 'home', label: 'Home', icon: 'home' }, { id: 'requests', label: 'Requests', icon: 'doc' },
    { id: 'history', label: 'History', icon: 'cal' }, { id: 'notices', label: 'Notices', icon: 'bell', badge: u || '' }, { id: 'more', label: 'More', icon: 'more' }]);
}
function lastMonthToSign() {
  const lm = shiftMonth(monthOf(todayStr()), -1);
  const joined = S.me.created_at ? monthOf(S.me.created_at.slice(0, 10)) : lm;
  if (lm < joined) return null;
  return (S.data.signoffs || []).some((s) => s.month.slice(0, 7) === lm) ? null : lm;
}

function empHome() {
  if (S.onboarding) return;
  const st = S.settings, today = todayStr(), att = S.data.att.find((a) => a.day === today);
  const hol = holidayOn(today), tomorrowHol = holidayOn(addDays(today, 1));
  const leaveToday = S.data.reqs.find((q) => q.kind === 'leave' && q.status === 'approved' && q.start_date <= today && q.end_date >= today);
  const ym = monthOf(today);
  const m = computeMonth(ym, S.data.att.filter((a) => monthOf(a.day) === ym), S.data.reqs, joinDay(S.me));
  const paidLeft = paidLeftIn(ym, S.data.reqs);
  const faceOk = S.state.face_status === 'approved';
  const resign = (S.data.resign || []).find((r) => r.status === 'accepted');

  let pill = '<span class="pill">Not checked in</span>', btn = '', note = '';
  if (hol) {
    btn = `<button class="bigbtn" disabled><strong>Holiday</strong><small>${esc(hol.name)}</small></button>`;
    pill = `<span class="pill blue">${esc(hol.name)}</span>`;
  } else if (!st.working_days.includes(isoDow(today))) {
    btn = `<button class="bigbtn" disabled><strong>Day off</strong></button>`;
  } else if (!att || !att.check_in_at) {
    btn = `<button class="bigbtn" id="cin" ${faceOk ? '' : 'disabled'}>${ic('cam', 34)}<strong>Check in</strong></button>`;
    if (leaveToday) note = `<p class="small c-blue" style="text-align:center">You are on approved leave today.</p>`;
  } else if (!att.check_out_at) {
    const [l, c] = STATUS[att.status] || ['In', ''];
    pill = `<span class="pill ${c}">${l} · ${fmtTime(att.check_in_at)}</span>`;
    btn = `<button class="bigbtn out" id="cout">${ic('out', 34)}<strong>Check out</strong></button>`;
    if (att.review_status === 'pending') note = `<p class="small c-orange" style="text-align:center">Check-in awaiting manager review.</p>`;
  } else {
    const [l, c] = STATUS[att.status] || ['Done', ''];
    pill = `<span class="pill ${c}">${l}</span>`;
    btn = `<button class="bigbtn" disabled>${ic('check', 34)}<strong>Done</strong><small>${fmtTime(att.check_in_at)} – ${fmtTime(att.check_out_at)}</small></button>`;
  }

  const banners = [];
  if (isBirthday(S.me.dob, today)) banners.push(`<div class="card warn"><div class="row">${ic('gift')}<p><b>Happy Birthday, ${esc(firstName(S.me.name))}!</b><br><span class="small soft">Wishing you a wonderful year ahead. — Team Mr Lazy Studio</span></p></div></div>`);
  if (hol) banners.push(`<div class="card warn"><p class="eyebrow c-accent">${esc(hol.name)}</p><p>${esc(hol.wish || `Warm wishes on ${hol.name}.`)}</p></div>`);
  else if (tomorrowHol) banners.push(`<div class="card warn"><p class="eyebrow c-accent">Holiday tomorrow</p><p>${esc(tomorrowHol.message || `The office will be closed tomorrow for ${tomorrowHol.name}.`)}</p></div>`);
  if (S.state.face_status === 'pending') banners.push(`<div class="card info"><div class="row">${ic('face')}<p class="small">Your face registration is awaiting manager approval. You can check in once it is approved.</p></div></div>`);
  const unread = unreadCount();
  if (unread) banners.push(`<button class="item unread" data-tab="notices">${ic('bell')}<span class="grow"><span class="name">${unread} new notice${unread > 1 ? 's' : ''}</span></span>${ic('right', 18)}</button>`);
  const toSign = lastMonthToSign();
  if (toSign) banners.push(`<button class="item unread" id="sign">${ic('sign')}<span class="grow"><span class="name">${monthLabel(toSign)} summary is ready</span><span class="tiny muted">Review and sign</span></span>${ic('right', 18)}</button>`);
  if (resign) banners.push(`<div class="card tight"><p class="small soft">Your last working day is ${fmtLong(resign.final_last_day)}.</p></div>`);

  mount(`<main class="screen">
    <div class="between">
      <div class="col" style="gap:4px"><p class="eyebrow">${fmtDate(today)}</p><h1 class="title">${greeting()}, ${esc(firstName(S.me.name))}</h1></div>
      ${refreshBtn()}
    </div>
    ${banners.join('')}
    <div class="card">
      <div class="between"><p class="eyebrow">Today</p>${pill}</div>
      <p id="clk" style="font-family:'Space Grotesk';font-size:40px;font-weight:700"></p>
      <p class="small soft">${fmtT(st.start_time)} – ${fmtT(st.end_time)} · <span class="c-green">On time until ${fmtT(st.late_after)}</span></p>
    </div>
    ${(!att || !att.check_out_at) && !hol ? '<div id="gps" class="card tight"></div>' : ''}
    ${btn}${note}
    <p class="eyebrow">${monthLabel(ym)}</p>
    <div class="grid3">
      <div class="stat"><b>${m.present}</b><span>Present</span></div>
      <div class="stat"><b class="c-orange">${m.late}</b><span>Late</span></div>
      <div class="stat"><b class="c-blue">${paidLeft}</b><span>Paid leave left</span></div>
    </div>
    ${m.halfTotal ? `<p class="small c-orange">${m.halfTotal} half day${m.halfTotal > 1 ? 's' : ''} this month${m.latePenalty ? ` (${m.latePenalty} from late arrivals)` : ''}.</p>` : ''}
  </main>${empTabs()}`);

  const tick = () => { const p = istParts(nowMs()); const el = document.getElementById('clk'); if (el) el.textContent = `${((p.hh + 11) % 12) + 1}:${pad(p.mm)} ${p.hh >= 12 ? 'PM' : 'AM'}`; };
  tick(); S.clock = setInterval(tick, 10000);
  if (document.getElementById('gps')) { updateGpsChip(); startWatch(); }
  if (faceOk && (!att || !att.check_in_at) && !hol) setTimeout(() => loadFace().catch(() => {}), 800);
  bind('#cin', 'click', openCheckIn);
  bind('#cout', 'click', doCheckOut);
  bind('#sign', 'click', () => openPage(() => summaryPage(toSign)));
}

function openCheckIn() {
  let stream = null, attempts = 0, cv = null, face = null;
  stopWatch();
  const posP = getPos(); posP.catch(() => {});
  const stop = () => { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; };
  const m = openModal(`
    <div class="between"><h2 class="h2">Check in</h2><button class="btn ghost small" id="mx">Close</button></div>
    <div class="camera" id="cbox"><video id="vid" playsinline autoplay muted></video><div class="oval"></div><p class="status" id="cst">Starting camera…</p></div>
    <div id="cact"><button class="shutter" id="snap" aria-label="Take selfie" disabled></button></div>`, stop);
  const setSt = (t) => { const el = document.getElementById('cst'); if (el) el.textContent = t; };
  bind('#mx', 'click', closeModal, m);
  const begin = () => startCamera(document.getElementById('vid')).then((s) => { stream = s; setSt('Loading face verification…'); return loadFace(); })
    .then(() => { setSt('Look at the camera and tap the button'); const b = document.getElementById('snap'); if (b) b.disabled = false; })
    .catch((e) => setSt(e && e.name === 'NotAllowedError' ? 'Camera permission is required.' : errMsg(e)));
  begin();

  const submit = async (manual, reason) => {
    const b = document.getElementById(manual ? 'msend' : 'snap'); if (b) b.disabled = true;
    setSt(manual ? 'Sending for review…' : 'Verifying…');
    try {
      const pos = await posP.catch(() => getPos());
      const path = await uploadSelfie(cv, 'in');
      const { data, error } = await sb.rpc('check_in', { p_lat: pos.latitude, p_lng: pos.longitude, p_acc: pos.accuracy, p_selfie: path,
        p_device: deviceId(), p_descriptor: face ? face.descriptor : null, p_manual: !!manual, p_reason: reason || null });
      if (error) throw error;
      closeModal();
      toast(manual ? 'Check-in sent to the manager for review' : data.status === 'on_time' ? 'Checked in — on time' : data.status === 'late' ? 'Checked in — marked late' : 'Checked in — marked half day');
      await refresh();
    } catch (e) {
      const code = errCode(e);
      if (!manual && (code === 'FACE_MISMATCH' || code === 'FACE_NOT_FOUND')) return failed(ERR[code]);
      toast(errMsg(e), true); setSt(errMsg(e)); if (b) b.disabled = false;
    }
  };
  const failed = (msg) => {
    attempts++;
    if (attempts < 3) { setSt(`${msg} (${attempts}/3)`); const b = document.getElementById('snap'); if (b) b.disabled = false; return; }
    stop();
    document.getElementById('cbox').innerHTML = `<img alt="Your photo" src="${cv.toDataURL('image/jpeg', 0.8)}" style="transform:scaleX(-1)">`;
    document.getElementById('cact').innerHTML = `<div class="card warn"><p class="small">Face could not be verified after 3 attempts. You can send this check-in to the manager for review.</p>
      <div class="field"><label for="mr">Reason</label><input id="mr" placeholder="e.g. Low light at the entrance"></div>
      <button class="btn primary" id="msend">Send for review</button></div>`;
    bind('#msend', 'click', () => { const r = val('mr').trim(); if (r.length < 3) return toast(ERR.REASON_REQUIRED, true); submit(true, r); });
  };
  bind('#snap', 'click', async () => {
    const v = document.getElementById('vid'); if (!v || !v.videoWidth) return;
    document.getElementById('snap').disabled = true;
    cv = grab(v); setSt('Checking your face…');
    face = await readFace(cv).catch((e) => ({ error: e.message }));
    if (face.error) { const msg = FACE_HINT[face.error] || errMsg(face.error); face = null; return failed(msg); }
    submit(false);
  }, m);
}

function doCheckOut() {
  const st = S.settings, today = todayStr();
  const early = nowMin() < tmin(st.end_time);
  const informed = S.data.reqs.some((q) => q.kind === 'early_leave' && q.start_date === today && q.status === 'approved');
  const m = openModal(`
    <h2 class="h2">Check out?</h2>
    ${early && !informed ? `<div class="card warn"><p class="small">Office hours end at ${fmtT(st.end_time)}. Without an approved request, this will be recorded as an early departure.</p></div>` : ''}
    <div class="grid2">${early && !informed ? '<button class="btn ghost" id="toreq">Send request</button>' : '<button class="btn ghost" id="mx">Cancel</button>'}<button class="btn primary" id="go">Check out</button></div>`);
  bind('#mx', 'click', closeModal, m);
  bind('#toreq', 'click', () => { closeModal(); S.req = { kind: 'early_leave', start: today, end: today, time: '', reason: '' }; S.tab = 'requests'; render(); }, m);
  bind('#go', 'click', async (e) => {
    const b = e.currentTarget; b.disabled = true; b.textContent = 'Checking location…';
    stopWatch();
    try {
      const pos = await getPos();
      const { error } = await sb.rpc('check_out', { p_lat: pos.latitude, p_lng: pos.longitude, p_acc: pos.accuracy, p_device: deviceId() });
      if (error) throw error;
      closeModal(); toast('Checked out'); await refresh();
    } catch (err) { toast(errMsg(err), true); b.disabled = false; b.textContent = 'Check out'; }
  }, m);
}

function leavePreview() {
  const r = S.req, st = S.settings, today = todayStr();
  if (r.kind !== 'leave' || !r.start) return '';
  const end = r.end && r.end >= r.start ? r.end : r.start;
  const days = workingDaysIn(r.start, end);
  if (!days) return '<p class="small c-red">There are no working days in the selected dates.</p>';
  const notice = daysBetween(today, r.start);
  const left = paidLeftIn(monthOf(r.start), S.data.reqs);
  const paid = notice >= st.paid_notice_days ? Math.min(days, left) : 0;
  const lines = [`<b>${days}</b> working day${days > 1 ? 's' : ''} · <b class="c-blue">${paid} paid</b>${days - paid ? ` · <b class="c-orange">${days - paid} unpaid</b>` : ''}`];
  if (notice < st.paid_notice_days) lines.push(`Paid leave requires ${st.paid_notice_days} days’ notice.`);
  else if (left === 0) lines.push('This month’s paid leave has already been used.');
  if (days > st.long_leave_days && workingDaysBetween(today, r.start) < st.long_leave_notice_wd)
    lines.push(`<span class="c-orange">Leave longer than ${st.long_leave_days} days requires ${st.long_leave_notice_wd} working days’ notice. This request will be marked as short notice.</span>`);
  return `<div class="card tight"><p class="small">${lines.join('<br>')}</p></div>`;
}
function empRequests() {
  const r = S.req, today = todayStr();
  if (!r.start) r.start = r.kind === 'leave' ? addDays(today, S.settings.paid_notice_days) : today;
  mount(`<main class="screen">
    <h1 class="title">New request</h1>
    <div class="chips" role="group" aria-label="Request type">${Object.entries(KIND).map(([k, l]) => `<button class="chip ${r.kind === k ? 'on' : ''}" data-kind="${k}">${l}</button>`).join('')}</div>
    ${r.kind === 'leave'
      ? `<div class="grid2"><div class="field"><label for="rs">From</label><input type="date" id="rs" min="${today}" value="${esc(r.start)}"></div>
         <div class="field"><label for="re">To</label><input type="date" id="re" min="${esc(r.start || today)}" value="${esc(r.end || r.start)}"></div></div>
         <div id="prev">${leavePreview()}</div>`
      : `<div class="grid2"><div class="field"><label for="rs">Date</label><input type="date" id="rs" min="${today}" value="${esc(r.start)}"></div>
         <div class="field"><label for="rt">${r.kind === 'late_arrival' ? 'Arriving by' : 'Leaving at'}</label><input type="time" id="rt" value="${esc(r.time)}"></div></div>`}
    <div class="field"><label for="rr">Reason</label><textarea id="rr" rows="3">${esc(r.reason)}</textarea></div>
    <button class="btn primary" id="rsub">Submit request</button>
    <p class="eyebrow" style="margin-top:6px">My requests</p>
    <div class="list">${S.data.reqs.length ? S.data.reqs.map((q) => {
      const [l, c] = RSTAT[q.status];
      return `<div class="item"><div class="grow"><p class="name">${KIND[q.kind]}${q.short_notice ? ' <span class="pill orange">Short notice</span>' : ''}</p>
        <p class="tiny muted">${reqLine(q)}</p><p class="tiny soft">${esc(q.reason)}</p>${q.boss_note ? `<p class="tiny c-accent">Manager: ${esc(q.boss_note)}</p>` : ''}</div>
        <div class="col" style="align-items:flex-end"><span class="pill ${c}">${l}</span>${q.status === 'pending' ? `<button class="btn ghost small" data-cancel="${q.id}">Cancel</button>` : ''}</div></div>`;
    }).join('') : '<p class="small muted">No requests yet.</p>'}</div>
  </main>${empTabs()}`);
  bind('[data-kind]', 'click', (e) => { S.req = { kind: e.currentTarget.dataset.kind, start: '', end: '', time: '', reason: val('rr') }; empRequests(); });
  const sync = () => {
    r.start = val('rs'); r.reason = val('rr');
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
      toast(data.kind === 'leave' ? `Request submitted — ${data.paid_days} paid, ${data.days - data.paid_days} unpaid` : 'Request submitted');
      S.req = { kind: r.kind, start: '', end: '', time: '', reason: '' };
      await refresh();
    } catch (err) { toast(errMsg(err), true); b.disabled = false; }
  });
  bind('[data-cancel]', 'click', async (e) => {
    const { error } = await sb.rpc('cancel_request', { p_id: +e.currentTarget.dataset.cancel });
    if (error) return toast(errMsg(error), true);
    toast('Request cancelled'); await refresh();
  });
}

async function empHistory() {
  const ym = S.ym;
  let att = S.data.att.filter((a) => monthOf(a.day) === ym);
  if (ym < shiftMonth(monthOf(todayStr()), -2)) {
    const { data } = await sb.from('attendance').select('*').eq('user_id', S.me.id).gte('day', `${ym}-01`).lte('day', `${ym}-${monthDays(ym)}`);
    att = data || [];
  }
  const m = computeMonth(ym, att, S.data.reqs, joinDay(S.me));
  mount(`<main class="screen">
    <h1 class="title">History</h1>
    ${monthNav()}
    ${calendarHtml(ym, m.days)}
    <div class="grid4">
      <div class="stat"><b>${m.present}</b><span>Present</span></div>
      <div class="stat"><b class="c-orange">${m.late}</b><span>Late</span></div>
      <div class="stat"><b class="c-orange">${m.halfTotal}</b><span>Half days</span></div>
      <div class="stat"><b class="c-red">${m.absent + m.unpaid}</b><span>Unpaid</span></div>
    </div>
    <div class="list">${att.slice().sort((a, b) => b.day.localeCompare(a.day)).map((a) => {
      const [l, c] = STATUS[a.status] || ['—', ''];
      return `<div class="item"><div class="grow"><p class="name">${fmtDate(a.day)}</p><p class="tiny muted">In ${fmtTime(a.check_in_at)} · Out ${fmtTime(a.check_out_at)}${a.early_leave ? ' · early' : ''}${a.review_status === 'pending' ? ' · under review' : ''}</p></div><span class="pill ${c}">${l}</span></div>`;
    }).join('') || '<p class="small muted">No records for this month.</p>'}</div>
  </main>${empTabs()}`);
  bindMonthNav(empHistory);
}

function empMore() {
  const r = (S.data.resign || []).find((x) => ['pending', 'accepted'].includes(x.status));
  mount(`<main class="screen">
    <h1 class="title">More</h1>
    <div class="card tight"><div class="row">${ic('user')}<div class="col" style="gap:2px"><p style="font-weight:700">${esc(S.me.name)}</p><p class="tiny muted">${esc(S.me.email)}</p></div></div></div>
    ${menu([['rules', 'book', 'Rule Book'], ['summary', 'sign', 'Monthly Summary', lastMonthToSign() ? 'To sign' : ''], ['password', 'lock', 'Change Password']])}
    ${themeCard()}
    ${installCard()}
    <p class="eyebrow">Employment</p>
    ${menu([['resign', 'brief', 'Resignation', r ? (r.status === 'pending' ? 'Pending' : 'Accepted') : '']])}
    <button class="btn danger" id="lo">Sign out</button>
    <p class="tiny muted" style="text-align:center">MLS Attendance ${esc(C.APP_VERSION || '')}</p>
  </main>${empTabs()}`);
  bindTheme(empMore);
  bind('#lo', 'click', () => sb.auth.signOut());
  bind('[data-go]', 'click', (e) => {
    const go = e.currentTarget.dataset.go;
    if (go === 'rules') openPage(rulebookPage);
    if (go === 'summary') openPage(() => summaryListPage());
    if (go === 'password') openPage(passwordPage);
    if (go === 'resign') openPage(resignPage);
  });
}

async function summaryData(ym) {
  let att = S.data.att.filter((a) => monthOf(a.day) === ym);
  if (ym < shiftMonth(monthOf(todayStr()), -2)) {
    const { data } = await sb.from('attendance').select('*').eq('user_id', S.me.id).gte('day', `${ym}-01`).lte('day', `${ym}-${monthDays(ym)}`);
    att = data || [];
  }
  return computeMonth(ym, att, S.data.reqs, joinDay(S.me));
}
function summaryListPage() {
  const cur = monthOf(todayStr());
  const joined = S.me.created_at ? monthOf(S.me.created_at.slice(0, 10)) : shiftMonth(cur, -1);
  const months = []; for (let k = 1; k <= 12; k++) { const ym = shiftMonth(cur, -k); if (ym < joined) break; months.push(ym); }
  const signed = (ym) => (S.data.signoffs || []).find((s) => s.month.slice(0, 7) === ym);
  mountPage(`${pageHead('Monthly Summary')}
    <div class="list">${months.map((ym) => { const s = signed(ym); return `<button class="item" data-ym="${ym}"><div class="grow"><p class="name">${monthLabel(ym)}</p><p class="tiny muted">${s ? `Signed on ${fmtStamp(s.signed_at)}` : 'Not signed yet'}</p></div><span class="pill ${s ? 'green' : 'orange'}">${s ? 'Signed' : 'To sign'}</span></button>`; }).join('') || '<p class="small muted">Your first summary will be available at the end of this month.</p>'}</div>`);
  bind('[data-ym]', 'click', (e) => { const ym = e.currentTarget.dataset.ym; S.page = { render: () => summaryPage(ym, true) }; summaryPage(ym, true); });
}
async function summaryPage(ym, fromList) {
  mountPage(`${pageHead(monthLabel(ym))}<div class="center"><div class="spinner"></div></div>`);
  const m = await summaryData(ym);
  if (!S.page) return;
  const s = (S.data.signoffs || []).find((x) => x.month.slice(0, 7) === ym);
  const rows = [['Working days', m.working], ['Present', m.present], ['On time', m.on_time], ['Late arrivals', m.late], ['Half days', `${m.halfTotal}${m.latePenalty ? ` (incl. ${m.latePenalty} for late arrivals)` : ''}`],
    ['Paid leave', m.paid], ['Unpaid leave', m.unpaid], ['Absent without leave', m.absent], ['Early departures (not informed)', m.earlyNoInfo], ['Deduction days', m.cutDays]];
  mountPage(`${pageHead(monthLabel(ym))}
    <div class="tablebox"><table class="table"><tbody>${rows.map(([k, v]) => `<tr><td>${k}</td><td><b>${v}</b></td></tr>`).join('')}</tbody></table></div>
    ${s ? `<div class="card good"><p class="small">Signed on ${fmtStamp(s.signed_at)}.</p></div>` : `
    <div class="card">
      <label class="check"><input type="checkbox" id="ok"> I confirm that this attendance summary is correct.</label>
      <button class="btn primary" id="sg" disabled>Sign summary</button>
      <p class="tiny muted">If something is wrong, contact your manager before signing.</p>
    </div>`}`);
  if (fromList) bind('#back', 'click', () => openPage(() => summaryListPage()));
  bind('#ok', 'change', (e) => { document.getElementById('sg').disabled = !e.currentTarget.checked; });
  bind('#sg', 'click', async (e) => {
    e.currentTarget.disabled = true;
    const { error } = await sb.rpc('sign_month', { p_month: `${ym}-01`, p_summary: summaryJson(m) });
    if (error) { toast(errMsg(error), true); e.currentTarget.disabled = false; return; }
    S.data.signoffs.push({ month: `${ym}-01`, signed_at: new Date().toISOString(), summary: summaryJson(m) });
    toast('Summary signed'); summaryPage(ym, fromList);
  });
}

function resignPage() {
  const r = (S.data.resign || []).find((x) => ['pending', 'accepted'].includes(x.status));
  if (r) {
    mountPage(`${pageHead('Resignation')}
      <div class="card ${r.status === 'accepted' ? 'info' : 'warn'}">
        <p class="eyebrow">${r.status === 'accepted' ? 'Accepted' : 'Awaiting manager review'}</p>
        <p class="small">Submitted on ${fmtStamp(r.submitted_at)}</p>
        <p class="small">Proposed last working day: <b>${fmtLong(r.last_day)}</b></p>
        ${r.final_last_day ? `<p class="small">Confirmed last working day: <b>${fmtLong(r.final_last_day)}</b></p>` : ''}
        ${r.manager_note ? `<p class="small">Manager’s note: ${esc(r.manager_note)}</p>` : ''}
        <p class="small soft">Reason: ${esc(r.reason)}</p>
      </div>
      ${r.status === 'pending' ? '<button class="btn ghost" id="wd">Withdraw resignation</button>' : ''}`);
    bind('#wd', 'click', async () => {
      const m = openModal(`<h2 class="h2">Withdraw resignation?</h2><p class="soft small">Your resignation will be cancelled and the manager will be notified.</p>
        <div class="grid2"><button class="btn ghost" id="mx">Keep it</button><button class="btn primary" id="ok">Withdraw</button></div>`);
      bind('#mx', 'click', closeModal, m);
      bind('#ok', 'click', async () => {
        const { error } = await sb.rpc('withdraw_resignation');
        if (error) return toast(errMsg(error), true);
        closeModal(); toast('Resignation withdrawn'); await refresh(); openPage(resignPage);
      }, m);
    });
    return;
  }
  mountPage(`${pageHead('Resignation')}
    <p class="soft small">Use this only if you have decided to leave Mr Lazy Studio. Your resignation is sent to the manager, who will confirm your last working day.</p>
    <button class="btn danger" id="startr">Start resignation</button>`);
  bind('#startr', 'click', () => {
    const tomorrow = addDays(todayStr(), 1);
    mountPage(`${pageHead('Submit resignation')}
      <div class="field"><label for="ld">Proposed last working day</label><input type="date" id="ld" min="${tomorrow}" value="${addDays(todayStr(), 30)}"></div>
      <div class="field"><label for="rr">Reason for leaving</label><textarea id="rr" rows="4" placeholder="At least 20 characters"></textarea></div>
      <label class="check"><input type="checkbox" id="ack"> I understand that this is a formal resignation from Mr Lazy Studio.</label>
      <div class="field"><label for="cf">Type RESIGN to confirm</label><input id="cf" autocapitalize="characters" autocomplete="off"></div>
      <button class="btn solid-danger" id="sub" disabled>Submit resignation</button>`);
    bind('#back', 'click', () => openPage(resignPage));
    const chk = () => { document.getElementById('sub').disabled = !(document.getElementById('ack').checked && val('cf') === 'RESIGN' && val('rr').trim().length >= 20 && val('ld')); };
    bind('#ack', 'change', chk); bind('#cf,#rr,#ld', 'input', chk);
    bind('#sub', 'click', async (e) => {
      e.currentTarget.disabled = true;
      const { error } = await sb.rpc('submit_resignation', { p_last_day: val('ld'), p_reason: val('rr').trim(), p_confirm: val('cf') });
      if (error) { toast(errMsg(error), true); e.currentTarget.disabled = false; return; }
      toast('Resignation submitted'); await refresh(); openPage(resignPage);
    });
  });
}

/* =================== MANAGER =================== */
async function loadManager() {
  const ym = S.ym, today = todayStr();
  const from = `${ym}-01` < today ? `${ym}-01` : today;
  const to = `${ym}-${monthDays(ym)}` > today ? `${ym}-${monthDays(ym)}` : today;
  const [p, a, q, at, f, rs, n, rd, so] = await Promise.all([
    sb.from('profiles').select('*').order('name'),
    sb.from('attendance').select('*').gte('day', from).lte('day', to),
    sb.from('requests').select('*').or(`status.eq.pending,start_date.gte.${addDays(from, -62)}`).order('created_at', { ascending: false }).limit(400),
    sb.from('attendance').select('*').eq('day', today),
    sb.from('face_profiles').select('user_id,selfie_path,status,submitted_at,decided_at,note'),
    sb.from('resignations').select('*').order('submitted_at', { ascending: false }),
    sb.from('notices').select('*').order('created_at', { ascending: false }).limit(50),
    sb.from('notice_reads').select('*'),
    sb.from('month_signoffs').select('*').eq('month', `${ym}-01`)
  ]);
  for (const r of [p, a, q, at, f, rs, n, rd, so]) if (r.error) throw r.error;
  Object.assign(S.data, { people: p.data, att: a.data, reqs: q.data, todayAtt: at.data, faces: f.data, resign: rs.data, notices: n.data, reads: rd.data, signoffs: so.data });
  S.data.team = p.data.filter((x) => x.role === 'employee' && x.active);
}
function pendingCount() {
  const d = S.data;
  return d.reqs.filter((q) => q.status === 'pending').length + d.faces.filter((f) => f.status === 'pending').length
    + d.resign.filter((r) => r.status === 'pending').length + d.todayAtt.concat(d.att).filter((a, i, arr) => a.review_status === 'pending' && arr.findIndex((x) => x.id === a.id) === i).length;
}
function mgrTabs() {
  const n = pendingCount();
  return tabs([{ id: 'today', label: 'Today', icon: 'clock' }, { id: 'approvals', label: 'Approvals', icon: 'check', badge: n || '' },
    { id: 'report', label: 'Reports', icon: 'chart' }, { id: 'notices', label: 'Notices', icon: 'bell' }, { id: 'more', label: 'More', icon: 'more' }]);
}
const nameOf = (id) => (S.data.people.find((p) => p.id === id) || {}).name || 'Unknown';

function todayState(p) {
  const today = todayStr(), a = S.data.todayAtt.find((x) => x.user_id === p.id);
  const lv = S.data.reqs.find((q) => q.user_id === p.id && q.kind === 'leave' && q.status === 'approved' && q.start_date <= today && q.end_date >= today);
  if (a && a.status) return { a, key: a.status, label: a.review_status === 'pending' ? 'Review' : STATUS[a.status][0], color: a.review_status === 'pending' ? 'accent' : STATUS[a.status][1] };
  if (lv) return { key: 'leave', label: 'On leave', color: 'blue' };
  const late = nowMin() > tmin(S.settings.late_after);
  return { key: 'absent', label: late ? 'Not in' : 'Not yet', color: late ? 'red' : '' };
}
function mgrToday() {
  const today = todayStr(), hol = holidayOn(today);
  const states = S.data.team.map((p) => ({ p, s: todayState(p) }));
  const cnt = (k) => states.filter((x) => x.s.key === k).length;
  const pend = pendingCount();
  const bdays = S.data.team.filter((p) => isBirthday(p.dob, today));
  mount(`<main class="screen">
    <div class="between">
      <div class="col" style="gap:4px"><p class="eyebrow">${fmtDate(today)}</p><h1 class="title">Today</h1></div>
      ${refreshBtn()}
    </div>
    ${hol ? `<div class="card warn"><p class="eyebrow c-accent">Holiday</p><p>${esc(hol.name)} — office closed.</p></div>` : ''}
    ${bdays.map((p) => `<div class="card warn"><div class="row">${ic('gift')}<p class="small">Today is <b>${esc(p.name)}</b>’s birthday.</p></div></div>`).join('')}
    <div class="grid4">
      <div class="stat"><b class="c-green">${cnt('on_time')}</b><span>On time</span></div>
      <div class="stat"><b class="c-orange">${cnt('late') + cnt('half_day')}</b><span>Late</span></div>
      <div class="stat"><b class="c-blue">${cnt('leave')}</b><span>On leave</span></div>
      <div class="stat"><b class="c-red">${cnt('absent')}</b><span>Not in</span></div>
    </div>
    ${pend ? `<button class="item unread" data-tab="approvals">${ic('check')}<span class="grow"><span class="name">${pend} item${pend > 1 ? 's' : ''} awaiting approval</span></span>${ic('right', 18)}</button>` : ''}
    <p class="eyebrow">Team</p>
    <div class="list">${states.map(({ p, s }) => `
      <button class="item" data-person="${p.id}">
        ${s.a && s.a.in_selfie ? `<img class="thumb" data-selfie="${esc(s.a.in_selfie)}" alt="">` : `<div class="thumb">${ic(s.key === 'leave' ? 'cal' : 'user', 20)}</div>`}
        <div class="grow"><p class="name">${esc(p.name)}</p><p class="tiny muted">${s.a ? `In ${fmtTime(s.a.check_in_at)}${s.a.in_dist_m != null ? ` · ${s.a.in_dist_m} m` : ''}${s.a.face_verified === false ? ' · face not verified' : ''}${s.a.check_out_at ? ` · Out ${fmtTime(s.a.check_out_at)}${s.a.early_leave ? ' (early)' : ''}` : ''}` : s.key === 'leave' ? 'Approved leave' : 'Not checked in'}</p></div>
        <span class="pill ${s.color}">${esc(s.label)}</span>
      </button>`).join('') || '<p class="small muted">No employees yet.</p>'}</div>
  </main>${mgrTabs()}`);
  fillSelfies();
  bind('[data-person]', 'click', (e) => openPersonDay(e.currentTarget.dataset.person, today));
}

async function openPersonDay(uid, day) {
  const a = S.data.todayAtt.concat(S.data.att).find((x) => x.user_id === uid && x.day === day);
  const m = openModal(`<div class="between"><h2 class="h2">${esc(nameOf(uid))}</h2><button class="btn ghost small" id="mx">Close</button></div>
    <p class="eyebrow">${fmtDate(day, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
    ${a && a.in_selfie ? `<img class="selfie-big" data-selfie="${esc(a.in_selfie)}" alt="Check-in selfie">` : ''}
    ${a ? `<div class="card tight">
      <p class="small">Status: <b>${STATUS[a.status] ? STATUS[a.status][0] : '—'}</b>${a.informed ? ' · informed' : ''}${a.review_status ? ` · review ${a.review_status}` : ''}</p>
      <p class="small">Face: ${a.face_verified ? `verified${a.face_distance != null ? ` (score ${(1 - a.face_distance).toFixed(2)})` : ''}` : 'not verified'}</p>
      ${a.review_reason ? `<p class="small">Reason: ${esc(a.review_reason)}</p>` : ''}
      <p class="small">In: ${fmtTime(a.check_in_at)}${a.in_dist_m != null ? ` · ${a.in_dist_m} m from office` : ''}</p>
      <p class="small">Out: ${fmtTime(a.check_out_at)}${a.out_dist_m != null ? ` · ${a.out_dist_m} m` : ''}${a.early_leave ? ' · <span class="c-orange">early</span>' : ''}</p>
      ${a.in_lat ? `<a class="small" target="_blank" rel="noopener" href="https://maps.google.com/?q=${a.in_lat},${a.in_lng}">View check-in location</a>` : ''}
      ${a.note ? `<p class="small c-accent">Note: ${esc(a.note)}</p>` : ''}</div>` : '<p class="muted">No record for this day.</p>'}
    <button class="btn ghost" id="fix">Correct attendance</button>`);
  bind('#mx', 'click', closeModal, m);
  bind('#fix', 'click', () => openFix(uid, day, a), m);
  fillSelfies(m);
}
function openFix(uid, day, a) {
  const m = openModal(`<h2 class="h2">Correct attendance</h2><p class="small muted">${esc(nameOf(uid))} · ${fmtDate(day)}</p>
    <div class="field"><label for="fs">Status</label><select id="fs">
      ${[['on_time', 'On time'], ['late', 'Late'], ['half_day', 'Half day'], ['absent', 'Absent (remove record)']].map(([v, l]) => `<option value="${v}" ${a && a.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="grid2"><div class="field"><label for="fi">In</label><input type="time" id="fi" value="${a ? hhmmIST(a.check_in_at) : ''}"></div>
    <div class="field"><label for="fo">Out</label><input type="time" id="fo" value="${a ? hhmmIST(a.check_out_at) : ''}"></div></div>
    <div class="field"><label for="fn">Reason for correction</label><input id="fn"></div>
    <p class="tiny muted">All corrections are recorded in the audit log.</p>
    <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn primary" id="fsave">Save</button></div>`);
  bind('#mx', 'click', closeModal, m);
  bind('#fsave', 'click', async () => {
    const note = val('fn').trim();
    if (!note) return toast('Please enter a reason for the correction.', true);
    const { error } = await sb.rpc('boss_fix_attendance', { p_user: uid, p_day: day, p_status: val('fs'), p_in: val('fi') || null, p_out: val('fo') || null, p_note: note });
    if (error) return toast(errMsg(error), true);
    closeModal(); toast('Attendance updated'); await refresh();
  }, m);
}

function mgrApprovals() {
  const d = S.data;
  const faces = d.faces.filter((f) => f.status === 'pending');
  const reviews = d.todayAtt.concat(d.att).filter((a, i, arr) => a.review_status === 'pending' && arr.findIndex((x) => x.id === a.id) === i);
  const resigns = d.resign.filter((r) => r.status === 'pending');
  const reqs = d.reqs.filter((q) => q.status === 'pending');
  const done = d.reqs.filter((q) => ['approved', 'rejected'].includes(q.status)).slice(0, 15);
  const none = !faces.length && !reviews.length && !resigns.length && !reqs.length;
  const reqCard = (q, act) => {
    const [l, c] = RSTAT[q.status];
    return `<div class="card ${act ? '' : 'tight'}">
      <div class="between"><p style="font-weight:600">${esc(nameOf(q.user_id))} · ${KIND[q.kind]}</p><span class="pill ${c}">${l}</span></div>
      <p class="small soft">${reqLine(q)}</p>
      ${q.short_notice ? `<p class="small c-orange">Short notice — less than ${S.settings.long_leave_notice_wd} working days.</p>` : ''}
      <p class="small">${esc(q.reason)}</p>
      <p class="tiny muted">Submitted ${fmtStamp(q.created_at)}</p>
      ${q.boss_note ? `<p class="tiny c-accent">Your note: ${esc(q.boss_note)}</p>` : ''}
      ${act ? `<div class="grid2"><button class="btn ghost" data-reject="${q.id}">Decline</button><button class="btn primary" data-approve="${q.id}">Approve</button></div>` : ''}</div>`;
  };
  mount(`<main class="screen">
    <div class="between"><h1 class="title">Approvals</h1>${refreshBtn()}</div>
    ${none ? '<div class="card tight"><p class="small muted">Nothing awaiting approval.</p></div>' : ''}
    ${faces.length ? `<p class="eyebrow">Face registration</p>${faces.map((f) => `<div class="card">
      <div class="row"><img class="thumb" style="width:72px;height:96px" data-selfie="${esc(f.selfie_path)}" alt="Reference photo"><div class="col" style="gap:2px"><p style="font-weight:600">${esc(nameOf(f.user_id))}</p><p class="tiny muted">Submitted ${fmtStamp(f.submitted_at)}</p><p class="tiny soft">Approve only if the face is clear, uncovered and belongs to this employee.</p></div></div>
      <div class="grid2"><button class="btn ghost" data-face-no="${f.user_id}">Decline</button><button class="btn primary" data-face-ok="${f.user_id}">Approve</button></div></div>`).join('')}` : ''}
    ${reviews.length ? `<p class="eyebrow">Check-in review</p>${reviews.map((a) => `<div class="card">
      <div class="row"><img class="thumb" style="width:72px;height:96px" data-selfie="${esc(a.in_selfie)}" alt="Check-in selfie"><div class="col" style="gap:2px"><p style="font-weight:600">${esc(nameOf(a.user_id))}</p><p class="tiny muted">${fmtDate(a.day)} · ${fmtTime(a.check_in_at)} · ${a.in_dist_m} m</p><p class="small">${esc(a.review_reason || '')}</p></div></div>
      <p class="tiny soft">Face could not be verified automatically. Compare with the registered photo before approving.</p>
      <div class="grid2"><button class="btn ghost" data-rev-no="${a.id}">Reject</button><button class="btn primary" data-rev-ok="${a.id}">Approve</button></div></div>`).join('')}` : ''}
    ${resigns.length ? `<p class="eyebrow">Resignation</p>${resigns.map((r) => `<div class="card warn">
      <p style="font-weight:600">${esc(nameOf(r.user_id))}</p>
      <p class="small">Proposed last working day: <b>${fmtLong(r.last_day)}</b></p>
      <p class="small soft">${esc(r.reason)}</p><p class="tiny muted">Submitted ${fmtStamp(r.submitted_at)}</p>
      <button class="btn primary" data-resign="${r.id}">Review</button></div>`).join('')}` : ''}
    ${reqs.length ? `<p class="eyebrow">Requests</p>${reqs.map((q) => reqCard(q, true)).join('')}` : ''}
    ${done.length ? `<p class="eyebrow">Recent decisions</p>${done.map((q) => reqCard(q, false)).join('')}` : ''}
  </main>${mgrTabs()}`);
  fillSelfies();
  const decide = async (id, ok, note) => {
    const { error } = await sb.rpc('decide_request', { p_id: id, p_approve: ok, p_note: note || null });
    if (error) return toast(errMsg(error), true);
    toast(ok ? 'Approved' : 'Declined'); closeModal(); await refresh();
  };
  bind('[data-approve]', 'click', (e) => decide(+e.currentTarget.dataset.approve, true));
  bind('[data-reject]', 'click', (e) => {
    const id = +e.currentTarget.dataset.reject;
    const m = openModal(`<h2 class="h2">Decline request</h2><div class="field"><label for="rn">Note to employee (optional)</label><input id="rn"></div>
      <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn danger" id="rj">Decline</button></div>`);
    bind('#mx', 'click', closeModal, m);
    bind('#rj', 'click', () => decide(id, false, val('rn').trim()), m);
  });
  const face = async (uid, ok, note) => {
    const { error } = await sb.rpc('decide_face', { p_user: uid, p_approve: ok, p_note: note || null });
    if (error) return toast(errMsg(error), true);
    toast(ok ? 'Face registration approved' : 'Face registration declined'); closeModal(); await refresh();
  };
  bind('[data-face-ok]', 'click', (e) => face(e.currentTarget.dataset.faceOk, true));
  bind('[data-face-no]', 'click', (e) => {
    const uid = e.currentTarget.dataset.faceNo;
    const m = openModal(`<h2 class="h2">Decline photo</h2><div class="field"><label for="rn">Reason (shown to employee)</label><input id="rn" placeholder="e.g. Face partly covered"></div>
      <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn danger" id="rj">Decline</button></div>`);
    bind('#mx', 'click', closeModal, m);
    bind('#rj', 'click', () => face(uid, false, val('rn').trim()), m);
  });
  const review = async (id, ok) => {
    const { error } = await sb.rpc('review_checkin', { p_id: id, p_approve: ok });
    if (error) return toast(errMsg(error), true);
    toast(ok ? 'Check-in approved' : 'Check-in rejected'); await refresh();
  };
  bind('[data-rev-ok]', 'click', (e) => review(+e.currentTarget.dataset.revOk, true));
  bind('[data-rev-no]', 'click', (e) => review(+e.currentTarget.dataset.revNo, false));
  bind('[data-resign]', 'click', (e) => {
    const r = d.resign.find((x) => x.id === +e.currentTarget.dataset.resign);
    const m = openModal(`<h2 class="h2">Resignation — ${esc(nameOf(r.user_id))}</h2>
      <p class="small soft">${esc(r.reason)}</p>
      <div class="field"><label for="fd">Confirmed last working day</label><input type="date" id="fd" min="${todayStr()}" value="${r.last_day}"></div>
      <div class="field"><label for="fn">Note to employee (optional)</label><input id="fn"></div>
      <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn primary" id="ok">Accept</button></div>`);
    bind('#mx', 'click', closeModal, m);
    bind('#ok', 'click', async () => {
      const { error } = await sb.rpc('accept_resignation', { p_id: r.id, p_final_day: val('fd'), p_note: val('fn').trim() || null });
      if (error) return toast(errMsg(error), true);
      closeModal(); toast('Resignation accepted'); await refresh();
    }, m);
  });
}

function reportRows() {
  const ym = S.ym;
  return S.data.team.map((p) => ({
    p, m: computeMonth(ym, S.data.att.filter((a) => a.user_id === p.id && monthOf(a.day) === ym), S.data.reqs.filter((q) => q.user_id === p.id), joinDay(p)),
    signed: S.data.signoffs.some((s) => s.user_id === p.id)
  }));
}
function mgrReport() {
  const rows = reportRows();
  mount(`<main class="screen">
    <div class="between"><h1 class="title">Reports</h1>${refreshBtn()}</div>
    ${monthNav()}
    <div class="tablebox"><table class="table">
      <thead><tr><th>Name</th><th>Present</th><th>Late</th><th>½ Day</th><th>Paid</th><th>Unpaid</th><th>Deduct</th><th>Signed</th></tr></thead>
      <tbody>${rows.map(({ p, m, signed }) => `<tr data-row="${p.id}" style="cursor:pointer"><td><b>${esc(firstName(p.name))}</b></td><td>${m.present}</td><td class="c-orange">${m.late}</td><td class="c-orange">${m.halfTotal}</td><td class="c-blue">${m.paid}</td><td>${m.unpaid + m.absent}</td><td class="c-red">${m.cutDays}</td><td>${signed ? '<span class="c-green">✓</span>' : '—'}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="tiny muted">½ Day includes arrivals after ${fmtT(S.settings.halfday_after)} and one for every ${S.settings.lates_per_halfday} late arrivals. Unpaid includes unpaid leave and absence without leave. Tap a name for details.</p>
    <button class="btn primary" id="csv">${ic('down', 18)}Download Excel</button>
  </main>${mgrTabs()}`);
  bindMonthNav(async () => { await refresh(); });
  bind('[data-row]', 'click', (e) => openPersonMonth(e.currentTarget.dataset.row));
  bind('#csv', 'click', () => downloadCsv(rows));
}
function downloadCsv(rows) {
  const head = ['Name', 'Email', 'Working days', 'Present', 'On time', 'Late', 'Half day (after cut-off)', 'Half day (late rule)', 'Paid leave', 'Unpaid leave', 'Absent without leave', 'Early departures (not informed)', 'Deduction days', 'Signed by employee'];
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [head.map(q).join(',')].concat(rows.map(({ p, m, signed }) =>
    [p.name, p.email, m.working, m.present, m.on_time, m.late, m.half, m.latePenalty, m.paid, m.unpaid, m.absent, m.earlyNoInfo, m.cutDays, signed ? 'Yes' : 'No'].map(q).join(',')));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `MLS-attendance-${S.ym}.csv`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function openPersonMonth(uid) {
  const ym = S.ym, p = S.data.people.find((x) => x.id === uid);
  const att = S.data.att.filter((a) => a.user_id === uid && monthOf(a.day) === ym);
  const m = computeMonth(ym, att, S.data.reqs.filter((q) => q.user_id === uid), joinDay(p));
  const days = Object.keys(m.days).filter((s) => !['future', 'off', 'holiday'].includes(m.days[s])).sort().reverse();
  const md = openModal(`<div class="between"><h2 class="h2">${esc(p.name)}</h2><button class="btn ghost small" id="mx">Close</button></div>
    <p class="eyebrow">${monthLabel(ym)}</p>
    ${calendarHtml(ym, m.days)}
    <div class="list">${days.map((s) => { const a = att.find((x) => x.day === s); const k = m.days[s];
      const lab = { on_time: ['On time', 'green'], late: ['Late', 'orange'], half_day: ['Half day', 'orange'], leave: ['Leave', 'blue'], absent: ['Absent', 'red'], pending: ['Today', ''] }[k] || [k, ''];
      return `<button class="item" data-day="${s}"><div class="grow"><p class="name">${fmtDate(s)}</p><p class="tiny muted">${a ? `In ${fmtTime(a.check_in_at)} · Out ${fmtTime(a.check_out_at)}${a.early_leave ? ' · early' : ''}` : ''}</p></div><span class="pill ${lab[1]}">${lab[0]}</span></button>`; }).join('')}</div>`);
  bind('#mx', 'click', closeModal, md);
  bind('[data-day]', 'click', (e) => openPersonDay(uid, e.currentTarget.dataset.day), md);
}

function mgrMore() {
  mount(`<main class="screen">
    <h1 class="title">More</h1>
    <div class="card tight"><div class="row">${ic('user')}<div class="col" style="gap:2px"><p style="font-weight:700">${esc(S.me.name)}</p><p class="tiny muted">${esc(S.me.email)} · Manager</p></div></div></div>
    ${menu([['team', 'users', 'Team'], ['holidays', 'cal', 'Holidays'], ['rules', 'book', 'Rule Book'], ['office', 'pin', 'Office Settings'], ['password', 'lock', 'Change Password']])}
    ${themeCard()}
    ${installCard()}
    <button class="btn danger" id="lo">Sign out</button>
    <p class="tiny muted" style="text-align:center">MLS Attendance ${esc(C.APP_VERSION || '')}</p>
  </main>${mgrTabs()}`);
  bindTheme(mgrMore);
  bind('#lo', 'click', () => sb.auth.signOut());
  bind('[data-go]', 'click', (e) => {
    const go = e.currentTarget.dataset.go;
    if (go === 'team') openPage(teamPage);
    if (go === 'holidays') openPage(holidaysPage);
    if (go === 'rules') openPage(rulesEditPage);
    if (go === 'office') openPage(officePage);
    if (go === 'password') openPage(passwordPage);
  });
}

function teamPage() {
  const emps = S.data.people.filter((p) => p.role === 'employee');
  const faceOf = (id) => S.data.faces.find((f) => f.user_id === id);
  const resOf = (id) => S.data.resign.find((r) => r.user_id === id && ['pending', 'accepted'].includes(r.status));
  mountPage(`${pageHead('Team')}
    <div class="list">${emps.map((p) => { const f = faceOf(p.id), r = resOf(p.id); return `<div class="card tight">
      <div class="row">${f ? `<img class="thumb" data-selfie="${esc(f.selfie_path)}" alt="">` : `<div class="thumb">${ic('user', 20)}</div>`}
        <div class="col" style="gap:2px;flex:1;min-width:0"><p style="font-weight:600">${esc(p.name)}${p.active ? '' : ' <span class="pill red">Inactive</span>'}</p><p class="tiny muted">${esc(p.email)}${p.phone ? ` · ${esc(p.phone)}` : ''}</p>
        <p class="tiny muted">Device: ${p.devices && p.devices.length ? 'registered' : 'not registered'} · Face: ${f ? f.status : 'not registered'}${r ? ` · Resignation ${r.status}${r.final_last_day ? ` (last day ${fmtLong(r.final_last_day)})` : ''}` : ''}</p></div></div>
      <div class="grid2">${p.devices && p.devices.length ? `<button class="btn ghost small" data-reset="${p.id}">Reset device</button>` : '<span></span>'}${f ? `<button class="btn ghost small" data-rface="${p.id}">Reset face</button>` : '<span></span>'}</div></div>`; }).join('') || '<p class="small muted">No employees yet.</p>'}</div>
    <p class="tiny muted">To add an employee, add them to the staff table and create their login in Supabase.</p>`);
  fillSelfies();
  bind('[data-reset]', 'click', async (e) => {
    const { error } = await sb.rpc('reset_device', { p_user: e.currentTarget.dataset.reset });
    if (error) return toast(errMsg(error), true);
    toast('Device reset. The employee can now sign in on a new device.'); await refresh(); openPage(teamPage);
  });
  bind('[data-rface]', 'click', async (e) => {
    const { error } = await sb.rpc('reset_face', { p_user: e.currentTarget.dataset.rface });
    if (error) return toast(errMsg(error), true);
    toast('Face registration reset. The employee will be asked for a new photo.'); await refresh(); openPage(teamPage);
  });
}

function holidaysPage() {
  const today = todayStr();
  const list = S.holidays.filter((h) => h.day >= addDays(today, -31));
  mountPage(`${pageHead('Holidays')}
    <div class="list">${list.map((h) => `<div class="item"><div class="grow"><p class="name">${esc(h.name)}</p><p class="tiny muted">${fmtDate(h.day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</p></div><button class="btn ghost small" data-delhol="${h.day}">Remove</button></div>`).join('') || '<p class="small muted">No holidays added.</p>'}</div>
    <div class="card"><p class="eyebrow">Add holiday</p>
      <div class="grid2"><div class="field"><label for="hd">Date</label><input type="date" id="hd" min="${today}"></div><div class="field"><label for="hn">Name</label><input id="hn" placeholder="Diwali"></div></div>
      <div class="field"><label for="hm">Message the day before (optional)</label><input id="hm" placeholder="The office will be closed tomorrow for Diwali."></div>
      <div class="field"><label for="hw">Greeting on the day (optional)</label><input id="hw" placeholder="Happy Diwali from Mr Lazy Studio"></div>
      <button class="btn primary" id="addhol">Add holiday</button></div>`);
  bind('#addhol', 'click', async () => {
    const day = val('hd'), name = val('hn').trim();
    if (!day || !name) return toast('Please enter a date and a name.', true);
    const { error } = await sb.from('holidays').upsert({ day, name, message: val('hm').trim() || null, wish: val('hw').trim() || null });
    if (error) return toast(errMsg(error), true);
    const h = await sb.from('holidays').select('*').order('day'); S.holidays = h.data || S.holidays;
    toast('Holiday added'); holidaysPage();
  });
  bind('[data-delhol]', 'click', async (e) => {
    const day = e.currentTarget.dataset.delhol;
    const { error } = await sb.from('holidays').delete().eq('day', day);
    if (error) return toast(errMsg(error), true);
    S.holidays = S.holidays.filter((h) => h.day !== day); toast('Holiday removed'); holidaysPage();
  });
}

async function rulesEditPage() {
  mountPage(`${pageHead('Rule Book')}<div class="center"><div class="spinner"></div></div>`);
  let rules = [];
  try { rules = await loadRules(); } catch (e) { toast(errMsg(e), true); }
  if (!S.page) return;
  mountPage(`${pageHead('Rule Book')}
    <p class="small muted">Version ${S.settings.rules_version}. Edits are visible immediately. Tap “Publish update” when employees should review and accept the rules again.</p>
    ${rules.map((r, i) => `<div class="card rule"><div class="between"><h3>${i + 1}. ${esc(r.title)}</h3>
      <div class="row" style="gap:6px"><button class="btn ghost icon" data-up="${r.id}" aria-label="Move up" ${i ? '' : 'disabled'}>↑</button><button class="btn ghost icon" data-edit="${r.id}" aria-label="Edit">${ic('edit', 18)}</button></div></div>
      <p>${esc(r.body)}</p></div>`).join('')}
    <button class="btn ghost" id="add">${ic('plus', 18)}Add section</button>
    <button class="btn primary" id="pub">Publish update</button>`);
  const edit = (r) => {
    const m = openModal(`<h2 class="h2">${r ? 'Edit section' : 'New section'}</h2>
      <div class="field"><label for="rt">Title</label><input id="rt" value="${esc(r ? r.title : '')}"></div>
      <div class="field"><label for="rb">Text</label><textarea id="rb" rows="8">${esc(r ? r.body : '')}</textarea></div>
      <div class="grid2">${r ? '<button class="btn danger" id="del">Delete</button>' : '<button class="btn ghost" id="mx">Cancel</button>'}<button class="btn primary" id="sv">Save</button></div>`);
    bind('#mx', 'click', closeModal, m);
    bind('#del', 'click', async () => {
      const { error } = await sb.from('rule_sections').delete().eq('id', r.id);
      if (error) return toast(errMsg(error), true);
      closeModal(); toast('Section deleted'); rulesEditPage();
    }, m);
    bind('#sv', 'click', async () => {
      const row = { title: val('rt').trim(), body: val('rb').trim(), updated_at: new Date().toISOString() };
      if (!row.title || !row.body) return toast('Please enter a title and text.', true);
      const q = r ? sb.from('rule_sections').update(row).eq('id', r.id) : sb.from('rule_sections').insert({ ...row, position: (rules.length ? Math.max(...rules.map((x) => x.position)) : 0) + 1 });
      const { error } = await q;
      if (error) return toast(errMsg(error), true);
      closeModal(); toast('Saved'); rulesEditPage();
    }, m);
  };
  bind('[data-edit]', 'click', (e) => edit(rules.find((x) => x.id === +e.currentTarget.dataset.edit)));
  bind('#add', 'click', () => edit(null));
  bind('[data-up]', 'click', async (e) => {
    const i = rules.findIndex((x) => x.id === +e.currentTarget.dataset.up); if (i < 1) return;
    const a = rules[i], b = rules[i - 1];
    const r1 = await sb.from('rule_sections').update({ position: b.position }).eq('id', a.id);
    const r2 = await sb.from('rule_sections').update({ position: a.position === b.position ? b.position + 1 : a.position }).eq('id', b.id);
    if (r1.error || r2.error) return toast(errMsg(r1.error || r2.error), true);
    rulesEditPage();
  });
  bind('#pub', 'click', () => {
    const m = openModal(`<h2 class="h2">Publish rule book update?</h2><p class="soft small">All employees will be notified and asked to review and accept the rules again before their next check-in.</p>
      <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn primary" id="ok">Publish</button></div>`);
    bind('#mx', 'click', closeModal, m);
    bind('#ok', 'click', async () => {
      const { data, error } = await sb.rpc('publish_rules');
      if (error) return toast(errMsg(error), true);
      S.settings.rules_version = data; closeModal(); toast(`Version ${data} published`); rulesEditPage();
    }, m);
  });
}

function officePage() {
  const st = S.settings;
  mountPage(`${pageHead('Office Settings')}
    <div class="card"><p class="eyebrow">Location</p>
      <div class="grid2"><div class="field"><label for="sla">Latitude</label><input id="sla" inputmode="decimal" value="${st.office_lat}"></div><div class="field"><label for="slo">Longitude</label><input id="slo" inputmode="decimal" value="${st.office_lng}"></div></div>
      <button class="btn ghost small" id="here">${ic('pin', 16)}Use my current location</button>
      <div class="field"><label for="srad">Check-in radius (metres)</label><input id="srad" type="number" min="30" max="1000" value="${st.radius_m}"></div></div>
    <div class="card"><p class="eyebrow">Hours</p>
      <div class="grid2"><div class="field"><label for="sst">Start</label><input id="sst" type="time" value="${st.start_time.slice(0, 5)}"></div><div class="field"><label for="sen">End</label><input id="sen" type="time" value="${st.end_time.slice(0, 5)}"></div></div>
      <div class="grid2"><div class="field"><label for="sl">Late after</label><input id="sl" type="time" value="${st.late_after.slice(0, 5)}"></div><div class="field"><label for="shd">Half day after</label><input id="shd" type="time" value="${st.halfday_after.slice(0, 5)}"></div></div>
      <div class="field"><label for="slph">Late arrivals that count as ½ day</label><input id="slph" type="number" min="1" max="10" value="${st.lates_per_halfday}"></div></div>
    <div class="card"><p class="eyebrow">Face verification</p>
      <div class="field"><label for="sft">Match strictness</label><select id="sft">
        ${[[0.45, 'Strict'], [0.55, 'Standard (recommended)'], [0.6, 'Relaxed']].map(([v, l]) => `<option value="${v}" ${Math.abs(st.face_threshold - v) < 0.001 ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
    <button class="btn primary" id="sset">Save settings</button>`);
  bind('#here', 'click', async () => {
    try { const p = await getPos(); document.getElementById('sla').value = p.latitude.toFixed(7); document.getElementById('slo').value = p.longitude.toFixed(7); toast(`Location found (±${Math.round(p.accuracy)} m). Tap Save.`); }
    catch (err) { toast(errMsg(err), true); }
  });
  bind('#sset', 'click', async () => {
    const upd = { office_lat: parseFloat(val('sla')), office_lng: parseFloat(val('slo')), radius_m: parseInt(val('srad'), 10), lates_per_halfday: parseInt(val('slph'), 10),
      start_time: val('sst'), end_time: val('sen'), late_after: val('sl'), halfday_after: val('shd'), face_threshold: parseFloat(val('sft')) };
    if ([upd.office_lat, upd.office_lng].some(isNaN) || !(upd.radius_m >= 30) || !(upd.lates_per_halfday >= 1)) return toast('Please check the values.', true);
    const { data, error } = await sb.from('settings').update(upd).eq('id', 1).select().single();
    if (error) return toast(errMsg(error), true);
    S.settings = data; toast('Settings saved');
  });
}

boot();
})();
