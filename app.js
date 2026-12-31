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
// missed punch: a request is allowed until the office end time on the next calendar day (24 hours)
const punchOpen = (day) => { const t = todayStr(), d1 = addDays(day, 1); return t <= day || (t === d1 && nowMin() <= tmin(S.settings.end_time)); };
// a past working day with a check-in but no check-out, no valid Missed punch request, and the 24-hour window closed
const missedPunch = (a, reqs) => !!a && !!a.check_in_at && !a.check_out_at && !punchOpen(a.day) &&
  !reqs.some((q) => q.kind === 'correction' && q.start_date === a.day && ['pending', 'approved'].includes(q.status));
const trialDay0 = (day) => !!(S.settings && S.settings.rules_start) && day < S.settings.rules_start;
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
const joinDay = (p) => (p && p.joined_on ? p.joined_on : p && p.created_at ? new Date(p.created_at).toLocaleDateString('en-CA', { timeZone: TZ }) : null);
const lastDayOf = (uid) => {
  const r = (S.data.resign || []).find((x) => x.user_id === uid && x.status === 'accepted');
  const p = (S.data.people || []).find((x) => x.id === uid);
  const ld = r ? r.final_last_day : null, rm = p && p.removed_on ? p.removed_on : null;
  return ld && rm ? (ld < rm ? ld : rm) : (ld || rm || null);
};
const inr = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const fmtN = (n) => { const v = Math.round((Number(n) || 0) * 10) / 10; return String(v); };
const maskAcc = (a) => (a ? 'XXXX' + String(a).slice(-4) : '—');
const inProbation = (p, day = todayStr()) => !!(p && p.probation_until && day <= p.probation_until);
function addMonths(s, n) { const [y, m, d] = s.split('-').map(Number); const dt = new Date(Date.UTC(y, m - 1 + n, d)); return dt.toISOString().slice(0, 10); }
const JOB_TITLES = ['Video Editor', 'Motion Graphics Designer', '3D Artist', 'Graphic Designer', 'AI Content Creator', 'Social Media Manager', 'Marketing Executive', 'Business Development Executive', 'Project Coordinator', 'Intern'];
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
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>',
  wallet: '<path d="M3 7a2 2 0 0 1 2-2h13v4"/><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M16 13.5h2"/>',
  rupee: '<path d="M6 4h12M6 9h12M14.5 4c3.5 0 3.5 10 0 10H6l8 7"/>',
  idcard: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.2"/><path d="M5.5 16a3.5 3.5 0 0 1 7 0M15 10h3M15 13h3"/>'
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
  CORRECTION_WINDOW: 'A missed punch must be requested within 24 hours (by the office closing time on the next day).',
  OUT_TIME_REQUIRED: 'For a past day, please enter both the check-in and check-out time.',
  NOT_CHECKED_IN: 'There is no check-in for this day. Choose “Both” and enter both times.',
  BAD_TIMES: 'Please check the times. Check-out must be after check-in and not in the future.',
  DUPLICATE_REQUEST: 'You already have a pending request for this day.',
  RULES_NOT_ACCEPTED: 'Please review and accept the Employee Handbook first.',
  RULES_CHANGED: 'The Employee Handbook has been updated. Please review it again.',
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
  NOTICE_EXISTS: 'This employee already has a resignation or notice period. Check Approvals or their Team page.',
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
  MONTH_NOT_CLOSED: 'This month is not complete yet.',
  NOTICE_PERIOD: 'Your last working day must be at least 30 days from today (notice period).',
  EMPLOYMENT_ENDED: 'Your employment has ended. Check-in is no longer available.',
  PHONE_INVALID: 'Please enter a valid 10-digit mobile number.',
  DOB_INVALID: 'Please enter a valid date of birth.',
  JOB_REQUIRED: 'Please enter the job title.',
  JOIN_REQUIRED: 'Please enter the joining date.',
  SALARY_INVALID: 'Please enter a valid monthly salary.',
  BANK_REQUIRED: 'Please enter the account holder name and bank name.',
  ACCOUNT_INVALID: 'Please enter a valid bank account number (digits only).',
  IFSC_INVALID: 'Please enter a valid IFSC code (for example HDFC0001234).',
  UPI_INVALID: 'Please enter your UPI ID (for example name@okhdfc) or the 10-digit mobile number linked to UPI.',
  PROFILE_INVALID: 'Some details are not valid. Please check the form.',
  PROBATION_INVALID: 'Probation cannot end before the joining date.',
  CHANGE_PENDING: 'You already have a change request awaiting approval.',
  NO_CHANGES: 'Nothing has changed.',
  HALF_REQUIRED: 'Please choose first half or second half.',
  ALREADY_PAID: 'Salary for this month is already marked as paid.',
  ADJ_NOTE_REQUIRED: 'Please add a note for the adjustment.',
  LETTER_ISSUED: 'The experience letter has already been issued.',
  BEFORE_LAST_DAY: 'The experience letter can be issued on or after the last working day.',
  HANDOVER_INCOMPLETE: 'Please confirm all handover items first.',
  DATE_REQUIRED: 'Please choose a date.',
  BAD_VALUE: 'Please check the values.',
  BAD_DATES: 'Please check the dates.',
  NOT_FOUND: 'This item could not be found.'
};
function errMsg(e) {
  if (e instanceof UserErr) return e.message;
  const m = String((e && (e.message || e.error_description)) || e || '');
  const out = m.match(/OUT_OF_RANGE:(\d+)/);
  if (out) return `You are ${out[1]} m from the office. Check-in is allowed within ${S.settings.radius_m} m.`;
  for (const k of Object.keys(ERR)) if (m.includes(k)) return ERR[k];
  if (/Invalid login credentials/i.test(m)) return 'Incorrect email or password.';
  if (/session_not_found|Session not found|Auth session missing|JWT expired|refresh_token_not_found/i.test(m)) return 'Your session has ended. Please sign in again.';
  if (/same_password|should be different from the old password/i.test(m)) return 'The new password must be different from the current one.';
  if (/weak_password|Password should/i.test(m)) return 'This password is too weak. Use at least 8 characters with letters and numbers.';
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
  S.watchId = navigator.geolocation.watchPosition((p) => { S.pos = p.coords; updateGpsChip(); awayCheck(); },
    () => { S.pos = null; updateGpsChip(true); }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 });
}
// checked in, not checked out, and clearly away from the office: alert the employee and the manager (once a day)
function awayCheck() {
  if (!S.pos || !S.me || isManager() || !S.settings || !S.data || !S.data.att || S.awayBusy) return;
  const today = todayStr(), a = S.data.att.find((x) => x.day === today);
  if (!a || !a.check_in_at || a.check_out_at) return;
  const d = distM(S.pos.latitude, S.pos.longitude, S.settings.office_lat, S.settings.office_lng);
  if (d - Math.min(S.pos.accuracy || 0, 100) <= (Number(S.settings.away_alert_m) || 50)) return;
  const key = `mls_away_${S.me.id}_${today}`;
  try { if (localStorage.getItem(key)) return; } catch (_) { /* ignore */ }
  S.awayBusy = true;
  sb.rpc('report_away', { p_lat: S.pos.latitude, p_lng: S.pos.longitude, p_acc: S.pos.accuracy || 0 }).then(({ data }) => {
    if (data && data.alerted) {
      try { localStorage.setItem(key, '1'); } catch (_) { /* ignore */ }
      if (!data.again) toast('You are away from the office and have not checked out. Your manager has been notified.', true);
    }
  }).finally(() => { setTimeout(() => { S.awayBusy = false; }, 60000); });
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
        // warm-up: the first run compiles the phone's GPU code and is slow, so do it before the user taps
        try {
          const c = document.createElement('canvas'); c.width = c.height = 160; c.getContext('2d').fillRect(0, 0, 160, 160);
          await fa.detectAllFaces(c, new fa.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 })).withFaceLandmarks();
          await fa.nets.faceRecognitionNet.computeFaceDescriptor(c);
        } catch (_) { /* warm-up is best effort */ }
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
// one tap = up to 3 frames; the first frames after the camera opens are often dark while exposure settles
async function captureFace(video) {
  let last = null;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 450));
    const cv = grab(video);
    const f = await readFace(cv).catch((e) => ({ error: e.message }));
    if (!f.error) return { cv, face: f };
    last = { cv, error: f.error };
    if (!FACE_HINT[f.error]) break; // a real error (e.g. library failed), not a framing problem
  }
  return last;
}
function shutterState(state, text) {
  const b = document.getElementById('snap'), h = document.getElementById('shint');
  if (b) { b.disabled = state !== 'ready'; b.classList.toggle('busy', state === 'busy'); }
  if (h && text != null) h.textContent = text;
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
    if (S.state && !S.state.allowed && pr.data && ['new', 'rejected'].includes(S.state.status)) { S.me = pr.data; return registrationForm(); }
    if (S.state && !S.state.allowed && pr.data && S.state.status === 'pending') { S.me = pr.data; return registrationPending(); }
    if (!S.state || !S.state.allowed || !pr.data) return renderBlocked('Your account is not active. Please contact your manager.');
    if (S.state.exited) { S.me = pr.data; S.settings = st.data; S.holidays = hol.data || []; return exitScreen(); }
    if (S.state.device === 'mismatch') return renderBlocked(isManagerRole(pr.data) ? 'Your account is already active on 2 devices. Sign out on one of them or reset devices in Supabase.' : 'This account is registered on another device. Ask your manager to reset your device, then sign in again.');
    S.me = pr.data; S.settings = st.data; S.holidays = hol.data || [];
    if (tm.data) { const srv = Date.parse(String(tm.data).replace(' ', 'T').slice(0, 19) + '+05:30'); if (!isNaN(srv)) S.offset = srv - Date.now(); }
    S.ym = monthOf(todayStr());
    S.tab = isManager() ? 'today' : 'home'; S.page = null;
    if (!S.visBound) {
      S.visBound = true;
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.me && !$modal.innerHTML && !S.onboarding && !S.touring) refresh(); });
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
  if (S.state && S.state.exited) return exitScreen();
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
  return (views[S.tab] || Object.values(views)[0])();
}
function openPage(renderFn) { S.page = { render: renderFn }; window.scrollTo(0, 0); renderFn(); }
function closePage() { S.page = null; window.scrollTo(0, 0); render(); }
function pageHead(title) { return `<div class="row"><button class="btn ghost icon" id="back" aria-label="Back">${ic('left', 20)}</button><h1 class="title" style="font-size:20px">${esc(title)}</h1></div>`; }
function mountPage(html) { applyFestival(); $app.innerHTML = `<main class="screen plain">${html}</main>`; bind('#back', 'click', closePage); }

function tabs(list) {
  return `<nav class="tabs"><div class="inner" style="grid-template-columns:repeat(${list.length},1fr)">${list.map((t) =>
    `<button data-tab="${t.id}" class="${S.tab === t.id ? 'on' : ''}" aria-label="${t.label}">${ic(t.icon)}${t.label}${t.badge ? `<span class="dot">${t.badge}</span>` : ''}</button>`).join('')}</div></nav>`;
}
function mount(html) {
  applyFestival();
  $app.innerHTML = html;
  bind('[data-tab]', 'click', (e) => { S.tab = e.currentTarget.dataset.tab; render(); window.scrollTo(0, 0); });
  bind('[data-refresh]', 'click', async () => { await refresh(); toast('Updated'); });
}
const refreshBtn = () => `<button class="btn ghost icon" data-refresh aria-label="Refresh">${ic('refresh', 18)}</button>`;

/* ================= login / blocked ================= */
function renderLogin() {
  stopWatch(); clearInterval(S.clock); closeModal(); applyFestival();
  const oauthErr = new URLSearchParams(location.hash.slice(1) || location.search.slice(1)).get('error_description');
  $app.innerHTML = `
  <div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:24px;padding:48px 30px 20px">
    <img class="logo" src="icons/logo-white.png" alt="Mr Lazy Studio logo">
    <div class="col" style="gap:12px">
      <h1 class="wordmark" style="font-size:30px">Mr Lazy<br>Studio</h1>
      <div style="width:48px;height:2px;background:var(--accent)"></div>
    </div>
    <p class="muted">We don’t rush good work.</p>
  </div>
  <div style="padding:8px 24px 36px;display:flex;flex-direction:column;gap:14px">
    <button class="btn google" id="gbtn" type="button">${GOOGLE_G}Continue with Google</button>
    <p class="tiny muted" style="text-align:center">New employees: sign in with your Google account to register.</p>
    <button class="btn ghost small" id="mgrin" type="button" style="align-self:center">Manager sign-in with email</button>
    <form id="lf" style="display:none;flex-direction:column;gap:14px" autocomplete="on">
      <div class="field"><label for="em">Email</label><input id="em" type="email" autocomplete="username" required></div>
      <div class="field"><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" required></div>
      <button class="btn primary" id="lb" type="submit">Sign in</button>
    </form>
  </div>`;
  if (oauthErr) toast(oauthErr.includes('Signups not allowed') ? 'New registrations are closed. Please contact your manager.' : oauthErr, true);
  bind('#gbtn', 'click', async (e) => {
    e.currentTarget.disabled = true;
    const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } });
    if (error) { toast(errMsg(error), true); e.currentTarget.disabled = false; }
  });
  bind('#mgrin', 'click', (e) => { e.currentTarget.style.display = 'none'; document.getElementById('lf').style.display = 'flex'; document.getElementById('em').focus(); });
  document.getElementById('lf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('lb'); btn.disabled = true; btn.textContent = 'Signing in…';
    const { data, error } = await sb.auth.signInWithPassword({ email: val('em').trim(), password: val('pw') });
    if (error) { toast(errMsg(error), true); btn.disabled = false; btn.textContent = 'Sign in'; return; }
    S.session = data.session; await start();
  });
}
const GOOGLE_G = '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

/* ================= registration (new employees) ================= */
function registrationForm() {
  stopWatch(); clearInterval(S.clock); applyFestival();
  const p = S.me, rej = S.state.status === 'rejected', editing = S.state.status === 'pending';
  const v = (k) => esc(p[k] ?? '');
  $app.innerHTML = `<main class="screen plain">
    <div class="row"><img src="icons/logo-white.png" alt="" style="width:40px;height:40px"><div class="col" style="gap:2px"><p class="eyebrow">Mr Lazy Studio</p><h1 class="title" style="font-size:22px">${editing ? 'Edit your details' : 'Employee registration'}</h1></div></div>
    ${rej ? `<div class="card bad"><p class="small"><b>Changes needed:</b> ${esc(S.state.note || 'Please review your details.')}</p></div>` : ''}
    <p class="soft small">Fill in your details. The manager will verify them before your account is activated. Signed in as ${esc(p.email)}.</p>
    <div class="card"><p class="eyebrow">Personal</p>
      <div class="field"><label for="f_name">Full name (as per bank / ID)</label><input id="f_name" autocomplete="name" value="${v('name')}"></div>
      <div class="field"><label for="f_phone">Mobile number</label><input id="f_phone" type="tel" inputmode="numeric" maxlength="10" placeholder="10 digits" value="${v('phone')}"></div>
      <div class="field"><label for="f_dob">Date of birth</label><input id="f_dob" type="date" max="${addDays(todayStr(), -15 * 365)}" value="${v('dob')}"></div></div>
    <div class="card"><p class="eyebrow">Job</p>
      <div class="field"><label for="f_job">Role / job title</label><input id="f_job" list="jobs" placeholder="e.g. Video Editor" value="${v('job_title')}"><datalist id="jobs">${JOB_TITLES.map((j) => `<option value="${j}">`).join('')}</datalist></div>
      <div class="field"><label for="f_join">Joining date</label><input id="f_join" type="date" value="${v('joined_on')}"></div>
      <div class="field"><label for="f_sal">Monthly salary (₹)</label><input id="f_sal" type="number" inputmode="numeric" min="1" step="1" placeholder="e.g. 20000" value="${p.salary ? Math.round(p.salary) : ''}"></div></div>
    <div class="card"><p class="eyebrow">Salary payment</p>
      <div class="field"><label for="f_holder">Account holder name</label><input id="f_holder" value="${v('bank_holder')}"></div>
      <div class="field"><label for="f_bank">Bank name</label><input id="f_bank" placeholder="e.g. HDFC Bank" value="${v('bank_name')}"></div>
      <div class="field"><label for="f_acc">Account number</label><input id="f_acc" inputmode="numeric" autocomplete="off" value="${v('bank_account')}"></div>
      <div class="field"><label for="f_acc2">Confirm account number</label><input id="f_acc2" inputmode="numeric" autocomplete="off" value="${v('bank_account')}"></div>
      <div class="field"><label for="f_ifsc">IFSC code</label><input id="f_ifsc" autocapitalize="characters" maxlength="11" placeholder="e.g. HDFC0001234" value="${v('bank_ifsc')}"></div>
      <div class="field"><label for="f_upi">UPI ID or UPI number</label><input id="f_upi" autocapitalize="none" placeholder="e.g. name@okhdfc or 98XXXXXXXX" value="${v('upi_id')}"></div></div>
    <label class="check"><input type="checkbox" id="f_ok"> I confirm that these details are correct. Salary will be paid to this account.</label>
    <button class="btn primary" id="f_go" disabled>${editing ? 'Save changes' : 'Submit for approval'}</button>
    ${editing ? '<button class="btn ghost" id="f_cancel">Cancel</button>' : ''}
    <button class="btn danger" id="lo">Sign out</button></main>`;
  bind('#f_ok', 'change', (e) => { document.getElementById('f_go').disabled = !e.currentTarget.checked; });
  bind('#lo', 'click', () => sb.auth.signOut({ scope: 'local' }));
  bind('#f_cancel', 'click', registrationPending);
  bind('#f_go', 'click', async (e) => {
    const b = e.currentTarget;
    if (val('f_acc').replace(/\s/g, '') !== val('f_acc2').replace(/\s/g, '')) return toast('Account numbers do not match.', true);
    if (!upiOk(val('f_upi'))) return toast(ERR.UPI_INVALID, true);
    const data = { name: val('f_name').trim(), phone: val('f_phone').trim(), dob: val('f_dob') || null, job_title: val('f_job').trim(), joined_on: val('f_join') || null,
      salary: val('f_sal') || null, bank_holder: val('f_holder').trim(), bank_name: val('f_bank').trim(), bank_account: val('f_acc').trim(), bank_ifsc: val('f_ifsc').trim(), upi_id: val('f_upi').trim() };
    b.disabled = true; b.textContent = 'Submitting…';
    const { error } = await sb.rpc('submit_profile', { p: data });
    if (error) { toast(errMsg(error), true); b.disabled = false; b.textContent = editing ? 'Save changes' : 'Submit for approval'; return; }
    toast(editing ? 'Details updated' : 'Submitted for approval');
    await start();
  });
}
function registrationPending() {
  applyFestival();
  const p = S.me;
  const rows = [['Name', p.name], ['Mobile', p.phone], ['Date of birth', p.dob ? fmtLong(p.dob) : '—'], ['Job title', p.job_title], ['Joining date', p.joined_on ? fmtLong(p.joined_on) : '—'],
    ['Monthly salary', p.salary ? inr(p.salary) : '—'], ['Bank', `${p.bank_name || ''} · ${maskAcc(p.bank_account)}`], ['IFSC', p.bank_ifsc], ['UPI', p.upi_id || '—']];
  $app.innerHTML = `<main class="screen plain">
    <div style="display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center;padding-top:24px">
      <img src="icons/logo-white.png" alt="" style="width:64px;height:64px">
      <h1 class="title" style="font-size:22px">Waiting for approval</h1>
      <p class="soft small">Thank you, ${esc(firstName(p.name))}. Your registration has been sent to the manager. You will receive an email at ${esc(p.email)} once it is approved.</p></div>
    <div class="tablebox"><table class="table"><tbody>${rows.map(([k, x]) => `<tr><td>${k}</td><td><b>${esc(x || '—')}</b></td></tr>`).join('')}</tbody></table></div>
    <button class="btn primary" id="chk">${ic('refresh', 18)}Check status</button>
    <button class="btn ghost" id="edit">Edit details</button>
    <button class="btn danger" id="lo">Sign out</button></main>`;
  bind('#chk', 'click', start);
  bind('#edit', 'click', () => { S.state.status = 'pending'; registrationForm(); });
  bind('#lo', 'click', () => sb.auth.signOut({ scope: 'local' }));
}
function renderBlocked(msg) {
  $app.innerHTML = `<div class="center">${ic('shield', 40)}<h2>Access unavailable</h2><p class="muted">${esc(msg)}</p><button class="btn ghost" id="lo">Sign out</button></div>`;
  bind('#lo', 'click', () => sb.auth.signOut({ scope: 'local' }));
}

/* ================= onboarding ================= */
const onboardKey = () => `mls_onboarded_${S.me.id}_${deviceId()}`;
// the handbook is shown from tracking_start (15 Dec), not during setup on 14 Dec
function rulesDue() {
  if (isManager() || S.state.rules_accepted) return false;
  const ts = S.settings && S.settings.tracking_start;
  return !ts || todayStr() >= ts;
}
function needsOnboarding() {
  if (!localStorage.getItem(onboardKey())) return true;
  if (rulesDue()) return true;
  if (!isManager() && ['none', 'rejected'].includes(S.state.face_status)) return true;
  return false;
}
async function loadRules() {
  const { data, error } = await sb.from('rule_sections').select('*').order('position').order('id');
  if (error) throw error;
  return data || [];
}
// the most important rules, built from the live settings so they always match the app
function keyRulesHtml() {
  const st = S.settings || {};
  const days = (st.working_days || []).length === 6 ? 'Monday to Saturday' : 'working days';
  const groups = [
    ['Timings', 'clock', [
      `Office hours are <b>${fmtT(st.start_time)} – ${fmtT(st.end_time)}</b>, ${days}. Sunday and listed holidays are off.`,
      `Check in by <b>${fmtT(st.late_after)}</b> to be on time. Check-in after that is <b>late</b>.`,
      `Check-in after <b>${fmtT(st.halfday_after)}</b> is recorded as a <b>half day</b>.`,
      `Every <b>${st.lates_per_halfday || 3} late marks</b> in a month count as <b>one half day</b>.`,
      'Leaving early must be informed through the app (Early departure).',
      `Check-out before <b>${fmtT(st.early_full_before || '14:00')}</b> = <b>full-day unpaid leave</b>. Before <b>${fmtT(st.early_half_before || '17:30')}</b> = <b>half-day unpaid leave</b>.`,
      `Leaving early after ${fmtT(st.early_half_before || '17:30')}: <b>2 times a month</b> are allowed. The <b>3rd time</b> counts as <b>one half day</b>.`
    ]],
    ['Check-in', 'pin', [
      `Check in and check out <b>at the office only</b> (within ${st.radius_m || 100} m), with a selfie.`,
      `Always check out before leaving. Forgot? Send a <b>Missed punch</b> request <b>within 24 hours</b> (by ${fmtT(st.end_time)} the next day). Otherwise a day without check-out counts as a <b>half day</b>.`
    ]],
    ['Leave', 'cal', [
      `<b>${st.paid_leaves_per_month || 1} paid leave per month</b>, only if applied at least <b>${st.paid_notice_days || 2} days in advance</b>. Otherwise it is unpaid.`,
      `Leave of more than ${st.long_leave_days || 2} days needs <b>${st.long_leave_notice_wd || 10} working days’ notice</b>.`,
      '<b>No paid leave during probation.</b> Emergency leave is always unpaid.',
      '<b>Sandwich rule:</b> leave or absence on the Saturday before or the Monday after a Sunday makes that Sunday a leave day too.',
      'Unused leave does not carry forward and cannot be encashed.'
    ]],
    ['Salary & exit', 'wallet', [
      `Salary is paid on the <b>${st.salary_day || 10}th</b> of every month. Payslips are in the app.`,
      'Salary review after <b>12 months</b> from joining (interns after <b>6 months</b>). Increments depend on performance and are not automatic.',
      `Deduction per day = monthly salary ÷ <b>${st.salary_divisor || 26}</b>, for absent days, unpaid leave, sandwich Sundays and half days (½ day each).`,
      `Resignation needs at least <b>${st.notice_days || 30} days’ notice</b>. The experience letter is issued after handover.`
    ]]
  ];
  return `<div class="card keyrules"><p class="eyebrow c-accent">Key rules at a glance</p>
    ${groups.map(([t, i, items]) => `<div class="kr-group"><p class="kr-title">${ic(i, 16)}${t}</p><ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul></div>`).join('')}
    <p class="tiny muted">The full handbook is below. If anything differs, the handbook applies.</p></div>`;
}
function rulesHtml(rules) {
  return rules.map((r, i) => `<div class="card rule"><h3>${i + 1}. ${esc(r.title)}</h3><p>${esc(r.body)}</p></div>`).join('');
}

async function onboarding() {
  S.onboarding = true;
  const mgr = isManager();
  const firstTime = !localStorage.getItem(onboardKey());
  const steps = [];
  if (firstTime) steps.push('welcome', 'permissions');
  if (rulesDue()) steps.push('rules');
  if (!mgr && ['none', 'rejected'].includes(S.state.face_status)) steps.push('face');
  if (!steps.length) { S.onboarding = false; return refresh(); }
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
          <p class="soft">${mgr ? 'This device will now be set up. It takes about a minute.' : 'This device will now be set up. You will grant the required permissions and register your face for check-in, followed by a short tour of the app.'}</p>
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
          ${permRow('notify', 'bell', 'Notifications', 'Reminders, approvals, salary and holiday updates.', st.notify, false)}
          ${/iphone|ipad|ipod/i.test(navigator.userAgent) ? '' : '<div class="card tight"><p class="tiny soft"><b>Tip:</b> on Xiaomi, Oppo, Vivo, Realme and some Samsung phones, open Settings → Apps → MLS Attendance → Battery and choose “Unrestricted” so reminders arrive even when the app is closed.</p></div>'}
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
        ['Approvals', 'Approve new employee registrations, leave and time requests, face registrations, detail changes and resignations.'],
        ['Reports & Payroll', 'Monthly attendance for each employee. In More → Payroll, mark salaries as paid to send payslips.'],
        ['Notices & More', 'Post notices, manage the team, holidays, the Employee Handbook and office settings.']
      ] : [
        ['Check in', 'At the office, tap Check In and take a selfie. Your face and location are verified automatically.'],
        ['Check out', 'Tap Check Out when you leave. If you need to leave early, send a request first.'],
        ['Requests', 'Apply for leave, half-day leave, emergency leave, late arrival or early departure. You will be notified when the manager responds.'],
        ['History & salary', 'See your attendance calendar, sign your monthly summary and download your payslips from More.']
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
      const rs = S.settings && S.settings.rules_start;
      $app.innerHTML = `<main class="screen plain">${bar()}
        <h1 class="title">Office rules</h1>
        ${rs ? `<div class="card warn"><p class="eyebrow c-accent">Important</p><p class="small">The following office rules of Mr Lazy Studio take effect from <b>${fmtLong(rs)}</b>. Until then, attendance is recorded on a trial basis without late marks or deductions.</p></div>` : ''}
        <p class="soft small">Please read the Mr Lazy Studio Employee Handbook carefully. Your acceptance is required to continue.</p>
        ${keyRulesHtml()}
        <p class="eyebrow">Full handbook</p>
        ${rulesHtml(rules)}
        <div class="card">
          <label class="check"><input type="checkbox" id="ack"> I have read the Mr Lazy Studio Employee Handbook – 2027 Edition and agree to follow it${rs ? ` from ${fmtLong(rs)}` : ''}. I understand that applicable law and my written employment terms prevail where they provide a greater entitlement.</label>
          <button class="btn primary" id="go" disabled>Accept and continue</button>
        </div></main>`;
      const check = () => { document.getElementById('go').disabled = !document.getElementById('ack').checked; };
      bind('#ack', 'change', check);
      bind('#go', 'click', async (e) => {
        e.currentTarget.disabled = true;
        const { error } = await sb.rpc('accept_rules', { p_version: S.state.rules_version, p_device: deviceId(), p_name: S.me.name || S.me.email });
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
    <div id="cact"><button class="shutter" id="snap" aria-label="Take photo" disabled></button><p class="tiny muted shint" id="shint">Getting the camera ready…</p></div></main>`;
  const setSt = (t) => { const el = document.getElementById('cst'); if (el) el.textContent = t; };
  startCamera(document.getElementById('vid')).then((s) => { stream = s; setSt('Loading face verification…'); shutterState('wait', 'Loading face check… (first time can take a minute)'); return loadFace(); })
    .then(() => { setSt('Ready'); shutterState('ready', 'Tap the button to take your photo'); })
    .catch((e) => { const m = e && e.name === 'NotAllowedError' ? 'Camera permission is required.' : errMsg(e); setSt(m); shutterState('wait', m); });
  bind('#snap', 'click', async () => {
    const v = document.getElementById('vid'); if (!v || !v.videoWidth) return toast('Camera is still starting. Please wait a moment.');
    shutterState('busy', 'Checking your face…'); setSt('Checking your face…');
    const res = await captureFace(v);
    if (res.error) { const m = FACE_HINT[res.error] || errMsg(res.error); setSt(m); toast(m, true); shutterState('ready', 'Tap the button to try again'); return; }
    const cv = res.cv, f = res.face;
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
const LEAVE_KINDS = ['leave', 'half_day_leave', 'emergency_leave'];
// att: all attendance rows available for this person (may include days just outside the month);
// since/until: employment start / last working day.
function computeMonth(ym, att, reqs, since, until) {
  const st = S.settings, today = todayStr(), nm = nowMin();
  const r = { working: 0, present: 0, on_time: 0, late: 0, half: 0, paid: 0, unpaid: 0, absent: 0, earlyNoInfo: 0, sandwich: 0, notEmployed: 0, halfLeave: 0,
    pre: 0, lateRules: 0, earlyRules: 0, trialAbsent: 0, trialHalf: 0, missedPunch: 0, days: {} };
  // trial: days before rules_start are recorded but carry no penalty; days before tracking_start were not tracked in the app
  const rulesStart = st.rules_start || '', trackStart = st.tracking_start || '';
  const trialDay = (s) => !!rulesStart && s < rulesStart;
  r.trial = trialDay(`${ym}-01`);
  const leave = {};
  reqs.filter((q) => LEAVE_KINDS.includes(q.kind) && q.status === 'approved').forEach((q) => {
    if (q.kind === 'half_day_leave') { leave[q.start_date] = { half: q.half, paid: Number(q.paid_days) > 0 }; return; }
    let paidLeft = Number(q.paid_days) || 0;
    for (let s = q.start_date; s <= q.end_date; s = addDays(s, 1)) {
      if (!isWorking(s)) continue;
      const pd = Math.min(1, paidLeft); leave[s] = { full: true, paid: pd }; paidLeft -= pd;
    }
  });
  const am = Object.fromEntries(att.map((a) => [a.day, a]));
  const employed = (s) => (!since || s >= since) && (!until || s <= until);
  const lo = addDays(`${ym}-01`, -1), hi = addDays(`${ym}-${pad(monthDays(ym))}`, 1);
  // a working day the person was away for the whole day (leave or absence)
  const awayAllDay = (s) => {
    if (s > today || !isWorking(s) || !employed(s)) return false;
    if (leave[s] && leave[s].full) return true;
    const a = am[s]; if (a && a.status) return false;
    return s < today && s >= lo && s <= hi;
  };
  for (let d = 1; d <= monthDays(ym); d++) {
    const s = `${ym}-${pad(d)}`;
    if (s > today) { r.days[s] = 'future'; continue; }
    if (!employed(s)) { if (isWorking(s)) r.notEmployed++; r.days[s] = 'off'; continue; }
    if (!isWorking(s)) {
      if (holidayOn(s)) { r.days[s] = 'holiday'; continue; }
      if (!trialDay(s) && (awayAllDay(addDays(s, -1)) || awayAllDay(addDays(s, 1)))) { r.sandwich++; r.days[s] = 'sandwich'; } else r.days[s] = 'off';
      continue;
    }
    r.working++;
    const a = am[s], lv = leave[s];
    if (lv && lv.full) { r.paid += lv.paid; r.unpaid += 1 - lv.paid; r.days[s] = 'leave'; }
    else if (a && a.status) {
      r.present++;
      if (a.status === 'half_day') r[trialDay(s) ? 'trialHalf' : 'half']++; else r[a.status]++;
      if (a.status === 'late' && !trialDay(s)) r.lateRules++;
      if (a.early_leave && !a.informed) r.earlyNoInfo++;
      // early check-out without any leave that day: 2 allowed per month, every 3rd counts as a half day (from rules_start)
      if (a.early_leave && a.check_out_at && !lv && !trialDay(s)) r.earlyRules++;
      // no check-out and no Missed punch request within 24 hours: one half day (from rules_start)
      if (!trialDay(s) && missedPunch(a, reqs)) r.missedPunch++;
      r.days[s] = a.status;
      if (lv && lv.half) { r.halfLeave++; if (lv.paid) r.paid += 0.5; else r.unpaid += 0.5; }
    } else if (trackStart && s < trackStart) { r.present++; r.pre++; r.days[s] = 'pre'; }
    else if (s < today || nm > tmin(st.end_time)) { r[trialDay(s) ? 'trialAbsent' : 'absent']++; r.days[s] = 'absent'; }
    else r.days[s] = 'pending';
  }
  r.latePenalty = Math.floor(r.lateRules / st.lates_per_halfday);
  r.earlyPenalty = Math.floor(r.earlyRules / (Number(st.earlies_per_halfday) || 3));
  r.halfTotal = r.half + r.latePenalty + r.earlyPenalty + r.missedPunch;
  r.cutDays = Math.round((r.absent + r.unpaid + r.sandwich + 0.5 * r.halfTotal) * 10) / 10;
  r.payCutDays = Math.round((r.cutDays + r.notEmployed) * 10) / 10;
  return r;
}
function paidLeftIn(ym, reqs, startDay) {
  if (inProbation(S.me, startDay || `${ym}-01`)) return 0;
  const used = reqs.filter((q) => ['leave', 'half_day_leave'].includes(q.kind) && ['pending', 'approved'].includes(q.status) && monthOf(q.start_date) === ym).reduce((a, q) => a + Number(q.paid_days), 0);
  return Math.max(0, S.settings.paid_leaves_per_month - used);
}
const summaryJson = (m) => ({ working: m.working, present: m.present, on_time: m.on_time, late: m.late, half_days: m.halfTotal, paid_leave: m.paid, unpaid_leave: m.unpaid, absent: m.absent, sandwich_days: m.sandwich, not_employed_days: m.notEmployed, early_not_informed: m.earlyNoInfo, deduction_days: m.cutDays, salary_deduction_days: m.payCutDays, trial: !!m.trial, pre_app_days: m.pre });
function salaryCalc(salary, payCutDays) {
  const div = S.settings.salary_divisor || 26, s = Number(salary) || 0;
  const perDay = Math.round((s / div) * 100) / 100;
  const deduction = Math.min(s, Math.round(perDay * payCutDays));
  return { perDay, deduction, net: Math.max(0, Math.round(s - deduction)) };
}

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
// leave recorded automatically for an early check-out on that day (if any)
const autoLeaveOf = (uid, day) => (S.data.reqs || []).find((q) => q.auto_early && q.user_id === uid && q.start_date === day && q.status === 'approved');
function earlyTxt(a, sep = ' · ') {
  if (!a || !a.check_out_at) return '';
  const q = autoLeaveOf(a.user_id, a.day);
  if (q) return `${sep}early · <span class="c-red">${q.kind === 'half_day_leave' ? 'half-day leave' : 'full-day leave'} (unpaid)</span>`;
  return a.early_leave ? `${sep}early` : '';
}
function attPill(a) {
  const q = a && autoLeaveOf(a.user_id, a.day);
  if (q && q.kind !== 'half_day_leave') return ['Full-day leave', 'red'];
  if (q) return ['Half-day leave', 'orange'];
  return STATUS[a.status] || ['—', ''];
}
const KIND = { leave: 'Leave', half_day_leave: 'Half-day leave', emergency_leave: 'Emergency leave', late_arrival: 'Late arrival', early_leave: 'Early departure', correction: 'Attendance correction' };
const KIND_CHIP = { leave: 'Leave', half_day_leave: 'Half day', emergency_leave: 'Emergency', late_arrival: 'Late arrival', early_leave: 'Early departure', correction: 'Missed punch' };
const PUNCH = { in: 'Check-in', out: 'Check-out', both: 'Both' };
const halfLabel = (h) => (h === 'first' ? `First half (${fmtT(S.settings.start_time)} – ${fmtT(S.settings.half_split)})` : `Second half (${fmtT(S.settings.half_split)} – ${fmtT(S.settings.end_time)})`);
const RSTAT = { pending: ['Pending', 'orange'], approved: ['Approved', 'green'], rejected: ['Declined', 'red'], cancelled: ['Cancelled', ''] };
function reqLine(q) {
  if (q.kind === 'correction') return [fmtDate(q.start_date), q.in_time ? `check-in ${fmtT(q.in_time)}` : '', q.out_time ? `check-out ${fmtT(q.out_time)}` : ''].filter(Boolean).join(' · ');
  if (q.kind === 'half_day_leave') return `${fmtDate(q.start_date)} · ${halfLabel(q.half)} · ${Number(q.paid_days) ? 'paid' : 'unpaid'}`;
  if (q.kind === 'leave' || q.kind === 'emergency_leave') {
    const days = Number(q.days), paid = Number(q.paid_days), unpaid = Math.round((days - paid) * 10) / 10;
    const dates = q.start_date === q.end_date ? fmtDate(q.start_date) : `${fmtDate(q.start_date)} – ${fmtDate(q.end_date)}`;
    const pay = paid && unpaid ? `${fmtN(paid)} paid, ${fmtN(unpaid)} unpaid` : paid ? `${fmtN(paid)} paid` : `${fmtN(days)} unpaid`;
    return `${dates} · ${fmtN(days)} day${days > 1 ? 's' : ''} · ${pay}`;
  }
  return `${fmtDate(q.start_date)} · ${q.kind === 'late_arrival' ? 'arriving by' : 'leaving at'} ${fmtT(q.at_time)}`;
}
function calendarHtml(ym, days) {
  const first = isoDow(`${ym}-01`), today = todayStr();
  let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<div class="h">${d}</div>`).join('');
  for (let i = 1; i < first; i++) cells += '<div></div>';
  for (let d = 1; d <= monthDays(ym); d++) {
    const s = `${ym}-${pad(d)}`, k = days[s] || '';
    const cls = { holiday: 'leave off', off: 'off', future: '', pending: '', sandwich: 'off sandwich' }[k] ?? k;
    cells += `<div class="d ${cls} ${s === today ? 'today' : ''}">${d}</div>`;
  }
  return `<div class="cal">${cells}</div>
  <div class="legend"><span><i style="background:var(--green)"></i>On time</span><span><i style="background:var(--orange)"></i>Late</span><span><i style="border:1px dashed var(--orange)"></i>Half day</span><span><i style="background:var(--blue)"></i>Leave</span><span><i style="background:var(--red)"></i>Absent</span><span><i style="border:1px dashed var(--red)"></i>Sunday counted</span></div>`;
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
    if (error) {
      toast(errMsg(error), true);
      // the session was ended elsewhere: sign out on this device so they can sign in again
      if (/session_not_found|Session not found|Auth session missing/i.test(String(error.message || error.code || ''))) setTimeout(() => sb.auth.signOut({ scope: 'local' }), 1500);
      return;
    }
    toast('Password updated'); closePage();
  });
}
async function rulebookPage() {
  mountPage(`${pageHead('Employee Handbook')}<div class="center"><div class="spinner"></div></div>`);
  let rules = [], acc = null;
  try {
    rules = await loadRules();
    const { data } = await sb.from('rule_acceptances').select('*').eq('user_id', S.me.id).order('accepted_at', { ascending: false }).limit(1);
    acc = data && data[0];
  } catch (e) { toast(errMsg(e), true); }
  if (!S.page) return;
  mountPage(`${pageHead('Employee Handbook')}
    ${acc ? `<p class="small muted">Accepted on ${fmtStamp(acc.accepted_at)} (version ${acc.version}).</p>` : ''}
    ${keyRulesHtml()}
    <p class="eyebrow">Full handbook</p>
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
  const [a, q, n, r, rs, so, ss, ps, pc, me] = await Promise.all([
    sb.from('attendance').select('*').eq('user_id', uid).gte('day', addDays(from, -1)).order('day', { ascending: false }),
    sb.from('requests').select('*').eq('user_id', uid).order('created_at', { ascending: false }).limit(80),
    sb.from('notices').select('*').order('created_at', { ascending: false }).limit(50),
    sb.from('notice_reads').select('*').eq('user_id', uid),
    sb.from('resignations').select('*').eq('user_id', uid).order('submitted_at', { ascending: false }),
    sb.from('month_signoffs').select('*').eq('user_id', uid),
    sb.rpc('session_state', { p_device: deviceId() }),
    sb.from('payslips').select('*').eq('user_id', uid).order('month', { ascending: false }),
    sb.from('profile_changes').select('*').eq('user_id', uid).order('created_at', { ascending: false }).limit(5),
    sb.from('profiles').select('*').eq('id', uid).single()
  ]);
  for (const x of [a, q, n, r, rs, so]) if (x.error) throw x.error;
  S.data.att = a.data; S.data.reqs = q.data; S.data.notices = n.data; S.data.reads = r.data;
  S.data.resign = rs.data; S.data.signoffs = so.data;
  S.data.payslips = ps.data || []; S.data.changes = pc.data || [];
  if (me.data) S.me = me.data;
  if (ss.data) S.state = ss.data;
  if (S.state && S.state.exited) { exitScreen(); throw new Error('BLOCKED'); }
  if (S.state && !S.state.allowed) { start(); throw new Error('BLOCKED'); }
  if (S.state.device === 'mismatch') { renderBlocked('This account is registered on another device. Ask your manager to reset your device, then sign in again.'); throw new Error('BLOCKED'); }
  if (S.onboarding) throw new Error('ONBOARD');
  if (rulesDue() || ['none', 'rejected'].includes(S.state.face_status)) { S.page = null; onboarding(); throw new Error('ONBOARD'); }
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
  const m = computeMonth(ym, S.data.att, S.data.reqs, joinDay(S.me), lastDayOf(S.me.id));
  const paidLeft = paidLeftIn(ym, S.data.reqs, today);
  const faceOk = S.state.face_status === 'approved';
  const resign = (S.data.resign || []).find((r) => r.status === 'accepted');
  const ended = resign && resign.final_last_day < today;
  const halfToday = S.data.reqs.find((q) => q.kind === 'half_day_leave' && q.status === 'approved' && q.start_date === today);

  let pill = '<span class="pill">Not checked in</span>', btn = '', note = '';
  if (hol) {
    btn = `<button class="bigbtn" disabled><strong>Holiday</strong><small>${esc(hol.name)}</small></button>`;
    pill = `<span class="pill blue">${esc(hol.name)}</span>`;
  } else if (!st.working_days.includes(isoDow(today))) {
    btn = `<button class="bigbtn" disabled><strong>Day off</strong></button>`;
  } else if (ended) {
    btn = `<button class="bigbtn" disabled><strong>Employment ended</strong><small>Last day ${fmtDate(resign.final_last_day)}</small></button>`;
  } else if (!att || !att.check_in_at) {
    btn = `<button class="bigbtn" id="cin" ${faceOk ? '' : 'disabled'}>${ic('cam', 34)}<strong>Check in</strong></button>`;
    if (leaveToday) note = `<p class="small c-blue" style="text-align:center">You are on approved leave today.</p>`;
    else if (halfToday) note = `<p class="small c-blue" style="text-align:center">Half-day leave today: ${esc(halfLabel(halfToday.half))}.</p>`;
  } else if (!att.check_out_at) {
    const [l, c] = STATUS[att.status] || ['In', ''];
    pill = `<span class="pill ${c}">${l} · ${fmtTime(att.check_in_at)}</span>`;
    btn = `<button class="bigbtn out" id="cout">${ic('out', 34)}<strong>Check out</strong></button>`;
    if (att.review_status === 'pending') note = `<p class="small c-orange" style="text-align:center">Check-in awaiting manager review.</p>`;
  } else {
    const [l, c] = attPill(att);
    pill = `<span class="pill ${c}">${l}</span>`;
    const aq = autoLeaveOf(att.user_id, att.day);
    if (aq) note = `<p class="small c-red" style="text-align:center">${esc(aq.reason)}</p>`;
    btn = `<button class="bigbtn" disabled>${ic('check', 34)}<strong>Done</strong><small>${fmtTime(att.check_in_at)} – ${fmtTime(att.check_out_at)}</small></button>`;
  }

  const banners = [festBanner(), trialBanner(false)];
  const lastPay = (S.data.payslips || [])[0];
  if (lastPay && daysBetween(lastPay.paid_on, today) <= 7) banners.push(`<button class="item unread" data-go-pay>${ic('wallet')}<span class="grow"><span class="name">Salary credited · ${inr(lastPay.net)}</span><span class="tiny muted">${monthLabel(lastPay.month.slice(0, 7))} · paid on ${fmtDate(lastPay.paid_on)} · tap for payslip</span></span>${ic('right', 18)}</button>`);
  if (isBirthday(S.me.dob, today)) banners.push(`<div class="card warn"><div class="row">${ic('gift')}<p><b>Happy Birthday, ${esc(firstName(S.me.name))}!</b><br><span class="small soft">Wishing you a wonderful year ahead. — Team Mr Lazy Studio</span></p></div></div>`);
  if (hol) banners.push(`<div class="card warn"><p class="eyebrow c-accent">${esc(hol.name)}</p><p>${esc(hol.wish || `Warm wishes on ${hol.name}.`)}</p></div>`);
  else if (tomorrowHol) banners.push(`<div class="card warn"><p class="eyebrow c-accent">Holiday tomorrow</p><p>${esc(tomorrowHol.message || `The office will be closed tomorrow for ${tomorrowHol.name}.`)}</p></div>`);
  { const y = (S.data.att || []).filter((a) => a.day < today && a.check_in_at && !a.check_out_at && punchOpen(a.day) &&
      !S.data.reqs.some((q) => q.kind === 'correction' && q.start_date === a.day && ['pending', 'approved'].includes(q.status))).pop();
    if (y) banners.push(`<button class="item unread" id="mpgo" data-day="${y.day}">${ic('clock')}<span class="grow"><span class="name">No check-out on ${fmtDate(y.day)}</span><span class="tiny muted">Send a Missed punch request by ${fmtT(st.end_time)} today${trialDay0(y.day) ? '' : ', otherwise it counts as a half day'}.</span></span>${ic('right', 18)}</button>`); }
  if (S.state.face_status === 'pending') banners.push(`<div class="card info"><div class="row">${ic('face')}<p class="small">Your face registration is awaiting manager approval. You can check in once it is approved.</p></div></div>`);
  const unread = unreadCount();
  if (unread) banners.push(`<button class="item unread" data-tab="notices">${ic('bell')}<span class="grow"><span class="name">${unread} new notice${unread > 1 ? 's' : ''}</span></span>${ic('right', 18)}</button>`);
  const toSign = lastMonthToSign();
  if (toSign) banners.push(`<button class="item unread" id="sign">${ic('sign')}<span class="grow"><span class="name">${monthLabel(toSign)} summary is ready</span><span class="tiny muted">Review and sign</span></span>${ic('right', 18)}</button>`);
  if (resign && resign.letter_issued_at) banners.push(`<button class="item" data-go-resign>${ic('doc')}<span class="grow"><span class="name">Experience letter issued</span><span class="tiny muted">Tap to download</span></span>${ic('right', 18)}</button>`);
  else if (resign && !ended) banners.push(noticeCard(resign));

  mount(`<main class="screen">
    <div class="between">
      <div class="col" style="gap:4px"><p class="eyebrow">${fmtDate(today)}</p><h1 class="title">${greeting()}, ${esc(firstName(S.me.name))}</h1></div>
      ${refreshBtn()}
    </div>
    ${banners.join('')}
    <div class="card" data-tour="today">
      <div class="between"><p class="eyebrow">Today</p>${pill}</div>
      <p id="clk" style="font-family:'Space Grotesk';font-size:40px;font-weight:700"></p>
      <p class="small soft">${fmtT(st.start_time)} – ${fmtT(st.end_time)} · <span class="c-green">On time until ${fmtT(st.late_after)}</span></p>
    </div>
    ${(!att || !att.check_out_at) && !hol ? '<div id="gps" class="card tight"></div>' : ''}
    ${btn}${note}
    <p class="eyebrow">${monthLabel(ym)}</p>
    <div class="grid3" data-tour="stats">
      <div class="stat"><b>${m.present}</b><span>Present</span></div>
      <div class="stat"><b class="c-orange">${m.late}</b><span>Late</span></div>
      <div class="stat"><b class="c-blue">${inProbation(S.me) ? '—' : fmtN(paidLeft)}</b><span>${inProbation(S.me) ? 'Probation' : 'Paid leave left'}</span></div>
    </div>
    ${inProbation(S.me) ? `<p class="tiny muted">On probation until ${fmtLong(S.me.probation_until)}. Paid leave starts after probation.</p>` : ''}
    ${m.sandwich ? `<p class="small c-orange">${m.sandwich} Sunday${m.sandwich > 1 ? 's' : ''} counted under the sandwich rule this month.</p>` : ''}
    ${m.halfTotal ? `<p class="small c-orange">${m.halfTotal} half day${m.halfTotal > 1 ? 's' : ''} this month${m.latePenalty || m.earlyPenalty || m.missedPunch ? ` (${[m.latePenalty ? `${m.latePenalty} from late arrivals` : '', m.earlyPenalty ? `${m.earlyPenalty} from leaving early` : '', m.missedPunch ? `${m.missedPunch} from missed check-out` : ''].filter(Boolean).join(', ')})` : ''}.</p>` : ''}
  </main>${empTabs()}`);

  const tick = () => { const p = istParts(nowMs()); const el = document.getElementById('clk'); if (el) el.textContent = `${((p.hh + 11) % 12) + 1}:${pad(p.mm)} ${p.hh >= 12 ? 'PM' : 'AM'}`; };
  tick(); S.clock = setInterval(tick, 10000);
  if (document.getElementById('gps')) { updateGpsChip(); startWatch(); }
  if (faceOk && (!att || !att.check_in_at) && !hol) setTimeout(() => loadFace().catch(() => {}), 800);
  bind('#cin', 'click', openCheckIn);
  if (tourDue()) setTimeout(() => { if (tourDue()) startTour(); }, 600);
  bind('#cout', 'click', doCheckOut);
  bind('#sign', 'click', () => openPage(() => summaryPage(toSign)));
  bind('#mpgo', 'click', (e) => { S.req = { kind: 'correction', start: e.currentTarget.dataset.day, end: '', time: '', reason: '', half: '', punch: 'out' }; S.tab = 'requests'; render(); window.scrollTo(0, 0); });
  // the day before rules_start: one-time reminder that all rules apply from tomorrow
  if (st.rules_start && today === addDays(st.rules_start, -1) && !S.rsPopup && !tourDue()) {
    const key = `mls_rules_start_${S.me.id}_${st.rules_start}`;
    let seen = false; try { seen = !!localStorage.getItem(key); } catch (_) { /* ignore */ }
    if (!seen) {
      S.rsPopup = true;
      const m2 = openModal(`<p class="eyebrow c-accent">Important</p><h2 class="h2">All office rules apply from tomorrow</h2>
        <p class="soft">From <b>${fmtLong(st.rules_start)}</b>, every office rule of Mr Lazy Studio applies in full: late marks, half days, early check-outs, missed punch, leave and salary deductions. The trial period ends today.</p>
        <div class="card warn"><p class="small"><b>Please follow the rules carefully.</b> No excuses will be accepted later.</p></div>
        ${keyRulesHtml()}
        <button class="btn primary" id="rsok">I understand</button>`);
      bind('#rsok', 'click', () => { try { localStorage.setItem(key, '1'); } catch (_) { /* ignore */ } closeModal(); }, m2);
    }
  }
  bind('[data-go-pay]', 'click', () => openPage(salaryPage));
  bind('[data-go-resign]', 'click', () => openPage(resignPage));
}

function openCheckIn() {
  let stream = null, attempts = 0, cv = null, face = null;
  stopWatch();
  const posP = getPos(); posP.catch(() => {});
  const stop = () => { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; };
  const m = openModal(`
    <div class="between"><h2 class="h2">Check in</h2><button class="btn ghost small" id="mx">Close</button></div>
    <div class="camera" id="cbox"><video id="vid" playsinline autoplay muted></video><div class="oval"></div><p class="status" id="cst">Starting camera…</p></div>
    <div id="cact"><button class="shutter" id="snap" aria-label="Take selfie" disabled></button><p class="tiny muted shint" id="shint">Getting the camera ready…</p></div>`, stop);
  const setSt = (t) => { const el = document.getElementById('cst'); if (el) el.textContent = t; };
  bind('#mx', 'click', closeModal, m);
  const begin = () => startCamera(document.getElementById('vid')).then((s) => { stream = s; setSt('Loading face verification…'); shutterState('wait', 'Loading face check… (first time can take a minute)'); return loadFace(); })
    .then(() => { setSt('Look at the camera'); shutterState('ready', 'Tap the button to check in'); })
    .catch((e) => { const m = e && e.name === 'NotAllowedError' ? 'Camera permission is required.' : errMsg(e); setSt(m); shutterState('wait', m); });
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
      // handbook not accepted yet: open the handbook screen instead of showing an error
      if ((code === 'RULES_NOT_ACCEPTED' || code === 'RULES_CHANGED') && (S.state.rules_accepted = false, rulesDue())) { closeModal(); S.page = null; return onboarding(); }
      toast(errMsg(e), true); setSt(errMsg(e)); if (manual) { if (b) b.disabled = false; } else shutterState('ready', 'Tap the button to try again');
    }
  };
  const failed = (msg) => {
    attempts++;
    if (attempts < 3) { setSt(`${msg} (${attempts}/3)`); toast(msg, true); shutterState('ready', 'Tap the button to try again'); return; }
    stop();
    document.getElementById('cbox').innerHTML = `<img alt="Your photo" src="${cv.toDataURL('image/jpeg', 0.8)}" style="transform:scaleX(-1)">`;
    document.getElementById('cact').innerHTML = `<div class="card warn"><p class="small">Face could not be verified after 3 attempts. You can send this check-in to the manager for review.</p>
      <div class="field"><label for="mr">Reason</label><input id="mr" placeholder="e.g. Low light at the entrance"></div>
      <button class="btn primary" id="msend">Send for review</button></div>`;
    bind('#msend', 'click', () => { const r = val('mr').trim(); if (r.length < 3) return toast(ERR.REASON_REQUIRED, true); submit(true, r); });
  };
  bind('#snap', 'click', async () => {
    const v = document.getElementById('vid'); if (!v || !v.videoWidth) return toast('Camera is still starting. Please wait a moment.');
    shutterState('busy', 'Checking your face…'); setSt('Checking your face…');
    const res = await captureFace(v);
    cv = res.cv;
    if (res.error) { const msg = FACE_HINT[res.error] || errMsg(res.error); face = null; return failed(msg); }
    face = res.face;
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
  if (!LEAVE_KINDS.includes(r.kind) || !r.start) return '';
  if (r.kind === 'emergency_leave') {
    const end = r.end && r.end >= r.start ? r.end : r.start, days = workingDaysIn(r.start, end);
    if (!days) return '<p class="small c-red">There are no working days in the selected dates.</p>';
    return `<div class="card tight"><p class="small"><b>${days}</b> working day${days > 1 ? 's' : ''} · <b class="c-orange">unpaid</b><br>Emergency leave is always unpaid. Please also inform your manager directly.</p></div>`;
  }
  const half = r.kind === 'half_day_leave';
  const end = half ? r.start : (r.end && r.end >= r.start ? r.end : r.start);
  const days = half ? (isWorking(r.start) ? 0.5 : 0) : workingDaysIn(r.start, end);
  if (!days) return '<p class="small c-red">There are no working days in the selected dates.</p>';
  const notice = daysBetween(today, r.start);
  const prob = inProbation(S.me, r.start);
  const left = paidLeftIn(monthOf(r.start), S.data.reqs, r.start);
  const paid = notice >= st.paid_notice_days && !prob ? Math.min(days, left) : 0;
  const unpaid = Math.round((days - paid) * 10) / 10;
  const lines = [`<b>${half ? 'Half day' : `${days} working day${days > 1 ? 's' : ''}`}</b> · <b class="c-blue">${fmtN(paid)} paid</b>${unpaid ? ` · <b class="c-orange">${fmtN(unpaid)} unpaid</b>` : ''}`];
  if (prob) lines.push(`Paid leave is not available during probation (until ${fmtLong(S.me.probation_until)}).`);
  else if (notice < st.paid_notice_days) lines.push(`Paid leave requires ${st.paid_notice_days} days’ notice.`);
  else if (left === 0) lines.push('This month’s paid leave has already been used.');
  if (!half && days > st.long_leave_days && workingDaysBetween(today, r.start) < st.long_leave_notice_wd)
    lines.push(`<span class="c-orange">Leave longer than ${st.long_leave_days} days requires ${st.long_leave_notice_wd} working days’ notice. This request will be marked as short notice.</span>`);
  const sw = [addDays(r.start, -1), addDays(end, 1)].filter((d) => S.settings.working_days.indexOf(isoDow(d)) < 0 && !holidayOn(d));
  if (!half && sw.length) lines.push(`<span class="c-orange">Sandwich rule: ${sw.map((d) => fmtDate(d)).join(' and ')} will also be counted as unpaid.</span>`);
  return `<div class="card tight"><p class="small">${lines.join('<br>')}</p></div>`;
}
function empRequests() {
  const r = S.req, today = todayStr();
  if (!r.start) r.start = ['leave', 'half_day_leave'].includes(r.kind) ? addDays(today, S.settings.paid_notice_days) : today;
  if (r.kind === 'correction' && !r.punch) r.punch = 'out';
  const range = r.kind === 'leave' || r.kind === 'emergency_leave';
  mount(`<main class="screen">
    <h1 class="title">New request</h1>
    <div class="chips" role="group" aria-label="Request type">${Object.entries(KIND_CHIP).map(([k, l]) => `<button class="chip ${r.kind === k ? 'on' : ''}" data-kind="${k}">${l}</button>`).join('')}</div>
    ${range
      ? `<div class="grid2"><div class="field"><label for="rs">From</label><input type="date" id="rs" min="${today}" value="${esc(r.start)}"></div>
         <div class="field"><label for="re">To</label><input type="date" id="re" min="${esc(r.start || today)}" value="${esc(r.end || r.start)}"></div></div>
         <div id="prev">${leavePreview()}</div>`
      : r.kind === 'correction'
      ? `<p class="tiny muted">Forgot to check in or check out, or the app did not work? Send this request within 24 hours (by ${fmtT(S.settings.end_time)} the next day). The manager will review it. A day without check-out and without a request counts as a half day.</p>
         <div class="field"><label for="rs">Date</label><input type="date" id="rs" min="${punchOpen(addDays(today, -1)) ? addDays(today, -1) : today}" max="${today}" value="${esc(r.start)}"></div>
         <div class="chips" role="group" aria-label="What was missed">${Object.entries(PUNCH).map(([k, l]) => `<button class="chip ${r.punch === k ? 'on' : ''}" data-punch="${k}">${l}</button>`).join('')}</div>
         <div class="grid2">${r.punch !== 'out' ? `<div class="field"><label for="ri">Check-in time</label><input type="time" id="ri" value="${esc(r.tin || '')}"></div>` : ''}
         ${r.punch !== 'in' ? `<div class="field"><label for="ro">Check-out time</label><input type="time" id="ro" value="${esc(r.tout || '')}"></div>` : ''}</div>`
      : r.kind === 'half_day_leave'
      ? `<div class="field"><label for="rs">Date</label><input type="date" id="rs" min="${today}" value="${esc(r.start)}"></div>
         <div class="chips" role="group" aria-label="Which half">${['first', 'second'].map((h) => `<button class="chip ${r.half === h ? 'on' : ''}" data-half="${h}">${halfLabel(h)}</button>`).join('')}</div>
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
  bind('[data-kind]', 'click', (e) => { S.req = { kind: e.currentTarget.dataset.kind, start: '', end: '', time: '', reason: val('rr'), half: '' }; empRequests(); });
  bind('[data-half]', 'click', (e) => { r.half = e.currentTarget.dataset.half; r.reason = val('rr'); r.start = val('rs'); empRequests(); });
  bind('[data-punch]', 'click', (e) => { r.punch = e.currentTarget.dataset.punch; r.reason = val('rr'); r.start = val('rs'); r.tin = val('ri'); r.tout = val('ro'); empRequests(); });
  const sync = () => {
    r.start = val('rs'); r.reason = val('rr');
    const re = document.getElementById('re'); if (re) { if (re.value < r.start) re.value = r.start; re.min = r.start; r.end = re.value; }
    const rt = document.getElementById('rt'); if (rt) r.time = rt.value;
    const ri = document.getElementById('ri'); if (ri) r.tin = ri.value;
    const ro = document.getElementById('ro'); if (ro) r.tout = ro.value;
    const p = document.getElementById('prev'); if (p) p.innerHTML = leavePreview();
  };
  bind('#rs,#re,#rt,#ri,#ro', 'change', sync); bind('#rr', 'input', sync);
  bind('#rsub', 'click', async (e) => {
    sync(); const b = e.currentTarget;
    if (r.kind === 'half_day_leave' && !r.half) return toast(ERR.HALF_REQUIRED, true);
    if (r.kind === 'correction') {
      const tin = r.punch !== 'out' ? (r.tin || null) : null, tout = r.punch !== 'in' ? (r.tout || null) : null;
      if ((r.punch !== 'out' && !tin) || (r.punch !== 'in' && !tout)) return toast(ERR.TIME_REQUIRED, true);
      b.disabled = true;
      const { error } = await sb.rpc('submit_correction', { p_day: r.start || null, p_in: tin, p_out: tout, p_reason: r.reason });
      if (error) {
        const c = errCode(error);
        const msg = { ALREADY_IN: 'A check-in is already recorded for this day. Choose “Check-out”.', ALREADY_OUT: 'A check-out is already recorded for this day.', NOT_WORKING_DAY: 'The office was closed on this day.' }[c];
        toast(msg || errMsg(error), true); b.disabled = false; return;
      }
      toast('Correction sent to the manager');
      S.req = { kind: 'correction', start: '', end: '', time: '', reason: '', half: '', punch: r.punch };
      return refresh();
    }
    b.disabled = true;
    try {
      const { data, error } = await sb.rpc('submit_request', { p_kind: r.kind, p_start: r.start || null, p_end: range ? (r.end || r.start) : null,
        p_time: ['late_arrival', 'early_leave'].includes(r.kind) ? (r.time || null) : null, p_reason: r.reason, p_half: r.kind === 'half_day_leave' ? r.half : null });
      if (error) throw error;
      const paid = Number(data.paid_days), unpaid = Math.round((Number(data.days) - paid) * 10) / 10;
      toast(LEAVE_KINDS.includes(data.kind) ? `Request submitted — ${fmtN(paid)} paid, ${fmtN(unpaid)} unpaid` : 'Request submitted');
      S.req = { kind: r.kind, start: '', end: '', time: '', reason: '', half: '' };
      await refresh();
    } catch (err) { toast(errMsg(err), true); b.disabled = false; }
  });
  bind('[data-cancel]', 'click', async (e) => {
    const { error } = await sb.rpc('cancel_request', { p_id: +e.currentTarget.dataset.cancel });
    if (error) return toast(errMsg(error), true);
    toast('Request cancelled'); await refresh();
  });
}

async function myMonthAtt(ym) {
  if (ym >= shiftMonth(monthOf(todayStr()), -1)) return S.data.att;
  const { data } = await sb.from('attendance').select('*').eq('user_id', S.me.id).gte('day', addDays(`${ym}-01`, -1)).lte('day', addDays(`${ym}-${pad(monthDays(ym))}`, 1));
  return data || [];
}
async function empHistory() {
  const ym = S.ym;
  const all = await myMonthAtt(ym);
  const att = all.filter((a) => monthOf(a.day) === ym);
  const m = computeMonth(ym, all, S.data.reqs, joinDay(S.me), lastDayOf(S.me.id));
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
      const [l, c] = attPill(a);
      return `<div class="item"><div class="grow"><p class="name">${fmtDate(a.day)}</p><p class="tiny muted">In ${fmtTime(a.check_in_at)} · Out ${fmtTime(a.check_out_at)}${earlyTxt(a)}${a.review_status === 'pending' ? ' · under review' : ''}</p></div><span class="pill ${c}">${l}</span></div>`;
    }).join('') || '<p class="small muted">No records for this month.</p>'}</div>
  </main>${empTabs()}`);
  bindMonthNav(empHistory);
}

function empMore() {
  const r = (S.data.resign || []).find((x) => ['pending', 'accepted'].includes(x.status));
  mount(`<main class="screen">
    <h1 class="title">More</h1>
    <div class="card tight"><div class="row">${ic('user')}<div class="col" style="gap:2px"><p style="font-weight:700">${esc(S.me.name)}</p><p class="tiny muted">${esc(S.me.email)}</p></div></div></div>
    ${menu([['profile', 'idcard', 'My Profile', (S.data.changes || []).some((c) => c.status === 'pending') ? 'Change pending' : ''], ['salary', 'wallet', 'Salary & Payslips'],
      ['summary', 'sign', 'Monthly Summary', lastMonthToSign() ? 'To sign' : ''], ['rules', 'book', 'Employee Handbook'], ['tour', 'info', 'App tour']])}
    ${notifyCard()}
    ${themeCard()}
    ${installCard()}
    <p class="eyebrow">Employment</p>
    ${menu([['resign', 'brief', 'Resignation', r ? (r.status === 'pending' ? 'Pending' : r.letter_issued_at ? 'Letter issued' : 'Accepted') : '']])}
    <button class="btn danger" id="lo">Sign out</button>
    <p class="tiny muted" style="text-align:center">MLS Attendance ${esc(C.APP_VERSION || '')}</p>
  </main>${empTabs()}`);
  bindTheme(empMore); bindNotify(empMore);
  bind('#lo', 'click', () => sb.auth.signOut({ scope: 'local' }));
  bind('[data-go]', 'click', (e) => {
    const go = e.currentTarget.dataset.go;
    if (go === 'rules') openPage(rulebookPage);
    if (go === 'summary') openPage(() => summaryListPage());
    if (go === 'profile') openPage(profilePage);
    if (go === 'salary') openPage(salaryPage);
    if (go === 'resign') openPage(resignPage);
    if (go === 'tour') startTour();
  });
}

async function summaryData(ym) {
  return computeMonth(ym, await myMonthAtt(ym), S.data.reqs, joinDay(S.me), lastDayOf(S.me.id));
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
  const rows = [['Working days', m.working], ['Present', m.present], ['On time', m.on_time], ['Late arrivals', m.late], ['Half days', `${m.halfTotal}${m.latePenalty ? ` (incl. ${m.latePenalty} for late arrivals)` : ''}${m.earlyPenalty ? ` (incl. ${m.earlyPenalty} for leaving early)` : ''}${m.missedPunch ? ` (incl. ${m.missedPunch} for missed check-out)` : ''}`],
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
      ${r.status === 'accepted' ? (r.letter_issued_at
        ? `<div class="card good"><p class="eyebrow">Experience letter</p><p class="small">Issued on ${fmtStamp(r.letter_issued_at)} · Ref. ${esc(r.letter_no)}</p><button class="btn primary" id="dlx">${ic('down', 18)}Download experience letter</button></div>`
        : `<div class="card tight"><p class="eyebrow">Before your last day</p><p class="small soft">• Hand over all project files and work status<br>• Return or hand over all passwords and access<br>• Return all studio equipment<br>Your experience letter will be issued here after your last working day, once the manager confirms the handover.</p></div>`) : ''}
      ${r.status === 'pending' ? '<button class="btn ghost" id="wd">Withdraw resignation</button>' : ''}`);
    bind('#dlx', 'click', (e) => withBusy(e.currentTarget, () => experienceLetterPdf(S.me, r)));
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
    <div class="card tight"><p class="small soft">The notice period is ${S.settings.notice_days || 30} days, so your proposed last working day must be at least ${S.settings.notice_days || 30} days from today.</p></div>
    <button class="btn danger" id="startr">Start resignation</button>`);
  bind('#startr', 'click', () => {
    const minDay = addDays(todayStr(), S.settings.notice_days || 30);
    mountPage(`${pageHead('Submit resignation')}
      <div class="field"><label for="ld">Proposed last working day (at least ${S.settings.notice_days || 30} days from today)</label><input type="date" id="ld" min="${minDay}" value="${minDay}"></div>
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

/* ================= employee: profile & salary ================= */
async function withBusy(btn, fn) {
  const t = btn.innerHTML; btn.disabled = true; btn.textContent = 'Please wait…';
  try { await fn(); } catch (e) { toast(errMsg(e), true); } finally { btn.disabled = false; btn.innerHTML = t; }
}
function detailRows(p, showAcc) {
  return [['Email', p.email], ['Mobile', p.phone], ['Date of birth', p.dob ? fmtLong(p.dob) : '—'], ['Job title', p.job_title], ['Joining date', p.joined_on ? fmtLong(p.joined_on) : '—'],
    ['Monthly salary', p.salary ? inr(p.salary) : '—'],
    ['Probation', p.probation_until ? (todayStr() <= p.probation_until ? `Until ${fmtLong(p.probation_until)}` : `Completed on ${fmtLong(p.probation_until)}`) : 'Not applicable'],
    ['Account holder', p.bank_holder], ['Bank', p.bank_name], ['Account number', showAcc ? p.bank_account : maskAcc(p.bank_account)], ['IFSC', p.bank_ifsc], ['UPI ID', p.upi_id || '—']];
}
const rowsTable = (rows) => `<div class="tablebox"><table class="table"><tbody>${rows.map(([k, x]) => `<tr><td>${k}</td><td><b>${esc(x == null || x === '' ? '—' : x)}</b></td></tr>`).join('')}</tbody></table></div>`;
function profilePage() {
  const p = S.me, pend = (S.data.changes || []).find((c) => c.status === 'pending');
  const last = (S.data.changes || []).find((c) => c.status !== 'pending');
  mountPage(`${pageHead('My Profile')}
    ${rowsTable(detailRows(p, false))}
    ${pend ? `<div class="card warn"><p class="small"><b>Change request awaiting approval</b><br>${Object.entries(pend.changes).map(([k, x]) => `${esc(FIELD_LABEL[k] || k)}: ${esc(k === 'bank_account' ? maskAcc(x) : x || '—')}`).join('<br>')}</p></div>` : ''}
    ${!pend && last && daysBetween(last.decided_at.slice(0, 10), todayStr()) <= 14 ? `<div class="card ${last.status === 'approved' ? 'good' : 'bad'}"><p class="small">Your last change request was ${last.status === 'approved' ? 'approved' : 'not approved'}${last.note ? `: ${esc(last.note)}` : '.'}</p></div>` : ''}
    <button class="btn ghost" id="chg" ${pend ? 'disabled' : ''}>Request a change to contact or bank details</button>
    <p class="tiny muted">Name, job title, joining date and salary are set by the manager. Contact the manager if they need to change.</p>`);
  bind('#chg', 'click', () => {
    const m = openModal(`<h2 class="h2">Request a change</h2>
      <div class="field"><label for="c_phone">Mobile number</label><input id="c_phone" type="tel" inputmode="numeric" maxlength="10" value="${esc(p.phone || '')}"></div>
      <div class="field"><label for="c_holder">Account holder name</label><input id="c_holder" value="${esc(p.bank_holder || '')}"></div>
      <div class="field"><label for="c_bank">Bank name</label><input id="c_bank" value="${esc(p.bank_name || '')}"></div>
      <div class="field"><label for="c_acc">Account number</label><input id="c_acc" inputmode="numeric" value="${esc(p.bank_account || '')}"></div>
      <div class="field"><label for="c_ifsc">IFSC code</label><input id="c_ifsc" autocapitalize="characters" maxlength="11" value="${esc(p.bank_ifsc || '')}"></div>
      <div class="field"><label for="c_upi">UPI ID or UPI number</label><input id="c_upi" autocapitalize="none" placeholder="e.g. name@okhdfc or 98XXXXXXXX" value="${esc(p.upi_id || '')}"></div>
      <p class="tiny muted">Changes take effect after the manager approves them.</p>
      <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn primary" id="cs">Send request</button></div>`);
    bind('#mx', 'click', closeModal, m);
    bind('#cs', 'click', async (e) => {
      if (!upiOk(val('c_upi'))) return toast(ERR.UPI_INVALID, true);
      const b = e.currentTarget; b.disabled = true;
      const { error } = await sb.rpc('request_profile_change', { p: { phone: val('c_phone'), bank_holder: val('c_holder'), bank_name: val('c_bank'), bank_account: val('c_acc'), bank_ifsc: val('c_ifsc'), upi_id: val('c_upi') } });
      if (error) { toast(errMsg(error), true); b.disabled = false; return; }
      closeModal(); toast('Change request sent'); await refresh(); openPage(profilePage);
    }, m);
  });
}
// UPI ID (name@bank) or the 10-digit mobile number linked to UPI
const upiOk = (v) => { const t = String(v || '').trim().replace(/\s/g, ''); return /^[A-Za-z0-9.\-_]{2,}@[A-Za-z]{2,}$/.test(t) || /^[6-9][0-9]{9}$/.test(t); };
const FIELD_LABEL = { phone: 'Mobile', upi_id: 'UPI', bank_holder: 'Account holder', bank_name: 'Bank', bank_account: 'Account number', bank_ifsc: 'IFSC' };
function salaryPage() {
  const list = S.data.payslips || [];
  mountPage(`${pageHead('Salary & Payslips')}
    <div class="card tight"><p class="small soft">Salary for each month is paid by the ${S.settings.salary_day || 10}th of the following month. Per-day salary = monthly salary ÷ ${S.settings.salary_divisor || 26}.</p></div>
    <div class="list">${list.map((x) => `<div class="item"><div class="grow"><p class="name">${monthLabel(x.month.slice(0, 7))}</p>
      <p class="tiny muted">${inr(x.net)} · paid on ${fmtDate(x.paid_on)} · ${esc(x.pay_mode)}${Number(x.deduction) ? ` · deduction ${inr(x.deduction)}` : ''}</p></div>
      <button class="btn ghost small" data-slip="${x.id}">${ic('down', 16)}PDF</button></div>`).join('') || '<div class="card tight"><p class="small muted">No payslips yet. Your payslip appears here as soon as your salary is marked as paid.</p></div>'}</div>`);
  bind('[data-slip]', 'click', (e) => { const x = list.find((y) => y.id === +e.currentTarget.dataset.slip); withBusy(e.currentTarget, () => payslipPdf([x], S.me)); });
}

/* ================= notifications card ================= */
function notifyCard() {
  const sup = 'Notification' in window, perm = sup ? Notification.permission : 'unsupported';
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return `<div class="card"><p class="eyebrow">Notifications</p>
    <p class="small">${perm === 'granted' ? '<span class="c-green">On for this device.</span>' : perm === 'denied' ? '<span class="c-red">Blocked.</span> Allow notifications for this app in your phone settings.' : sup ? 'Not enabled yet.' : ios ? 'On iPhone, add the app to your Home Screen first, then open it from there.' : 'Not supported on this browser.'}</p>
    ${!ios ? '<p class="tiny muted">On Xiaomi, Oppo, Vivo, Realme and some Samsung phones, open Settings → Apps → MLS Attendance → Battery and choose “Unrestricted” (or “No restrictions”) so reminders arrive on time.</p>' : ''}
    <div class="grid2">${perm === 'granted' ? '<span></span>' : `<button class="btn ghost small" id="n_on" ${sup && perm !== 'denied' ? '' : 'disabled'}>Turn on</button>`}<button class="btn ghost small" id="n_test" ${perm === 'granted' ? '' : 'disabled'}>Send test</button></div></div>`;
}
function bindNotify(rerender) {
  bind('#n_on', 'click', async () => {
    const r = await Notification.requestPermission();
    if (r === 'granted') { await syncPush(); toast('Notifications turned on'); } else toast('Notifications were not allowed.', true);
    rerender();
  });
  bind('#n_test', 'click', async (e) => {
    e.currentTarget.disabled = true;
    const ok = await syncPush();
    if (!ok) { toast('This device could not be registered for notifications. Check your internet connection and try again.', true); e.currentTarget.disabled = false; return; }
    const { error } = await sb.rpc('send_test_notification', { p_email: false });
    if (error) { toast(errMsg(error), true); e.currentTarget.disabled = false; return; }
    toast('Test sent. It should arrive within a minute — you can close the app to check.');
  });
}


/* ================= notice period and exit ================= */
function finalSalaryDate(last) {
  const [y, m] = last.split('-').map(Number);
  return `${m === 12 ? y + 1 : y}-${pad(m === 12 ? 1 : m + 1)}-${pad(Math.min(28, Number(S.settings && S.settings.salary_day) || 10))}`;
}
function noticeCard(r) {
  const left = daysBetween(todayStr(), r.final_last_day);
  return `<div class="card warn"><p class="eyebrow c-accent">Notice period</p>
    <p><b>Last working day: ${fmtLong(r.final_last_day)}</b><span class="small soft"> · ${left > 0 ? `${left} day${left > 1 ? 's' : ''} left` : 'today'}</span></p>
    <p class="small soft" style="margin-top:8px">What you will receive</p>
    <p class="small">• Final salary on <b>${fmtLong(finalSalaryDate(r.final_last_day))}</b><br>• All your payslips, ready to download in the app<br>• Experience letter within 7 days after your last working day, once the handover is complete<br>• Your offer letter has already been sent to your email</p>
    <p class="tiny muted" style="margin-top:8px">Before your last day, please hand over your project files and work status, passwords and access, and studio equipment.</p></div>`;
}
async function exitScreen() {
  stopWatch(); clearInterval(S.clock); closeModal(); applyFestival(); S.page = null;
  $app.innerHTML = `<div class="center"><div class="spinner"></div></div>`;
  const uid = S.me.id;
  const [rs, ps] = await Promise.all([
    sb.from('resignations').select('*').eq('user_id', uid).eq('status', 'accepted').order('id', { ascending: false }),
    sb.from('payslips').select('*').eq('user_id', uid).order('month', { ascending: false })
  ]);
  const r = (rs.data || [])[0], slips = ps.data || [];
  const last = S.state.last_day || (r && r.final_last_day) || S.me.removed_on;
  const salDay = S.state.salary_date || finalSalaryDate(last);
  const finalSlip = slips.find((x) => x.month.slice(0, 7) === last.slice(0, 7));
  $app.innerHTML = `<main class="screen plain">
    <div class="col" style="gap:10px;padding-top:24px">
      <p class="eyebrow">Mr Lazy Studio</p>
      <h1 class="title">Thank you, ${esc(firstName(S.me.name))} 💐</h1>
      <p class="soft">Your last working day was ${fmtLong(last)}. Thank you for your time, effort and good work with us. We wish you all the very best for what comes next.</p>
    </div>
    <div class="card info"><p class="eyebrow">Final salary</p>
      <p>${finalSlip ? `Paid on <b>${fmtLong(finalSlip.paid_on)}</b> · ${inr(finalSlip.net)}` : `Will be paid on <b>${fmtLong(salDay)}</b>`}</p></div>
    <p class="eyebrow">Your documents</p>
    <div class="list">${slips.map((x) => `<div class="item"><div class="grow"><p class="name">Payslip · ${monthLabel(x.month.slice(0, 7))}</p><p class="tiny muted">${inr(x.net)} · paid ${fmtDate(x.paid_on)}</p></div><button class="btn ghost small" data-slip="${x.id}">${ic('down', 16)}PDF</button></div>`).join('') || '<p class="small muted">No payslips yet.</p>'}</div>
    ${r ? (r.letter_issued_at
      ? `<div class="card good"><p class="eyebrow">Experience letter</p><p class="small">Ref. ${esc(r.letter_no)}</p><button class="btn primary" id="dlx">${ic('down', 18)}Download experience letter</button></div>`
      : `<div class="card tight"><p class="eyebrow">Experience letter</p><p class="small soft">It will be ready within 7 days of your last working day (by ${fmtLong(addDays(last, 7))}), once the handover is confirmed. You will get an email when it is issued.</p></div>`) : ''}
    <div class="card tight"><p class="eyebrow">Offer letter</p><p class="small soft">Your offer letter was sent to your email earlier. Open that email to print it or save it as a PDF.</p></div>
    <p class="tiny muted">About 10 days after your final salary is paid, all these documents will also be emailed to ${esc(S.me.email || 'you')}, and your account will then be removed from the app.</p>
    <button class="btn ghost" id="lo">Sign out</button>
  </main>`;
  bind('[data-slip]', 'click', (e) => { const x = slips.find((y) => y.id === +e.currentTarget.dataset.slip); withBusy(e.currentTarget, () => payslipPdf([x], S.me)); });
  bind('#dlx', 'click', (e) => withBusy(e.currentTarget, () => experienceLetterPdf(S.me, r)));
  bind('#lo', 'click', () => sb.auth.signOut({ scope: 'local' }));
}
function startNotice(p) {
  const days = Number(S.settings.notice_days) || 30;
  const m = openModal(`<h2 class="h2">Start notice period</h2>
    <p class="small soft">${esc(firstName(p.name))} will see the notice period in the app with the last working day and the documents they will receive, and will get an email.</p>
    <div class="field"><label for="nt_d">Last working day</label><input id="nt_d" type="date" min="${todayStr()}" value="${addDays(todayStr(), days)}"></div>
    <div class="field"><label for="nt_n">Note (optional)</label><input id="nt_n" placeholder="e.g. Discussed in person"></div>
    <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn danger" id="nt_go">Start notice</button></div>`);
  bind('#mx', 'click', closeModal, m);
  bind('#nt_go', 'click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    const { error } = await sb.rpc('start_notice', { p_user: p.id, p_last_day: val('nt_d'), p_note: val('nt_n').trim() || null });
    if (error) { toast(errMsg(error), true); b.disabled = false; return; }
    closeModal(); toast(`Notice period started. ${firstName(p.name)} has been notified.`); await refresh(); openPage(() => employeePage(p.id));
  }, m);
}
function cancelNotice(p) {
  const m = openModal(`<h2 class="h2">Cancel notice period?</h2>
    <p class="small soft">${esc(firstName(p.name))} stays in the team and will be notified.</p>
    <div class="grid2"><button class="btn ghost" id="mx">Keep</button><button class="btn primary" id="cn_go">Cancel notice</button></div>`);
  bind('#mx', 'click', closeModal, m);
  bind('#cn_go', 'click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    const { error } = await sb.rpc('cancel_notice', { p_user: p.id });
    if (error) { toast(errMsg(error), true); b.disabled = false; return; }
    closeModal(); toast('Notice period cancelled.'); await refresh(); openPage(() => employeePage(p.id));
  }, m);
}
function exitPlanCard(p, slips) {
  const ld = lastDayOf(p.id), today = todayStr();
  if (!ld) return '';
  const fin = (slips || []).find((x) => x.month.slice(0, 7) === ld.slice(0, 7));
  const when = fin ? `on <b>${fmtLong(addDays(fin.paid_on, 10))}</b> (10 days after the final salary)` : '10 days after the final salary is marked paid';
  return `<div class="card tight"><p class="eyebrow">After the last day</p><p class="small soft">${ld < today ? `${esc(firstName(p.name))} only sees a thank-you screen with their payslips and experience letter.` : `From ${fmtLong(addDays(ld, 1))}, ${esc(firstName(p.name))} will only see a thank-you screen with their payslips and experience letter.`}
    Their documents are emailed to them and their data is removed from the app ${when}. An archive copy (payslips, attendance summary, experience letter) stays under Team → Archived.</p></div>`;
}
async function attendanceSummaryPdf(p, slips, last) {
  const [J, logo] = await Promise.all([loadPdf(), logoUrl()]);
  const doc = new J({ unit: 'mm', format: 'a4' });
  pdfHeader(doc, logo, 'ATTENDANCE SUMMARY', p.name);
  let y = 50;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(60, 60, 60);
  doc.text(`${p.name}${p.job_title ? ' · ' + p.job_title : ''}`, 20, y); y += 6;
  doc.text(`Employed ${p.joined_on || joinDay(p) ? fmtLong(p.joined_on || joinDay(p)) : '-'} to ${last ? fmtLong(last) : 'present'}`, 20, y); y += 12;
  const cols = [['Month', 20], ['Working', 58], ['Present', 78], ['Paid lv', 98], ['Unpaid', 116], ['Absent', 134], ['Half', 152], ['Net pay', 190]];
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(22, 22, 26);
  cols.forEach(([h, x], i) => doc.text(h, x, y, i === cols.length - 1 ? { align: 'right' } : undefined));
  y += 3; doc.setDrawColor(200, 200, 200); doc.line(20, y, 190, y); y += 6;
  doc.setFont('helvetica', 'normal');
  slips.slice().sort((a, b) => a.month.localeCompare(b.month)).forEach((x) => {
    const sm = x.summary || {};
    const v = [monthLabel(x.month.slice(0, 7)), sm.working ?? '-', sm.present ?? '-', sm.paid_leave ?? '-', sm.unpaid_leave ?? '-', sm.absent ?? '-', sm.half_days ?? '-', rsAmt(x.net)];
    cols.forEach(([, cx], i) => doc.text(String(v[i]), cx, y, i === cols.length - 1 ? { align: 'right' } : undefined));
    y += 7; if (y > 270) { doc.addPage(); y = 30; }
  });
  if (!slips.length) { doc.text('No payslips were issued.', 20, y); }
  doc.setDrawColor(220, 220, 220); doc.line(14, 280, 196, 280);
  doc.setFontSize(8.5); doc.setTextColor(120, 120, 120);
  doc.text('Mr Lazy Studio · mrlazystudio.in', 14, 286); doc.text('Archive copy', 196, 286, { align: 'right' });
  return doc.output('blob');
}
async function buildExitArchive(uid) {
  const p = (S.data.people || []).find((x) => x.id === uid); if (!p) return;
  const [sl, rs] = await Promise.all([
    sb.from('payslips').select('*').eq('user_id', uid).order('month'),
    sb.from('resignations').select('*').eq('user_id', uid).eq('status', 'accepted').order('id', { ascending: false })
  ]);
  if (sl.error) throw sl.error;
  const slips = sl.data || [], r = (rs.data || [])[0], safe = p.name.replace(/[^A-Za-z0-9 ]/g, '').trim();
  const files = [];
  const put = async (name, blob, label) => {
    const path = `${uid}/${name}`;
    const up = await sb.storage.from('archive').upload(path, blob, { contentType: 'application/pdf', upsert: true });
    if (up.error) throw up.error;
    files.push({ name, path, label });
  };
  if (slips.length) await put(`Payslips ${safe}.pdf`, await payslipPdf(slips, p, true), 'Payslips');
  await put(`Attendance Summary ${safe}.pdf`, await attendanceSummaryPdf(p, slips, lastDayOf(uid)), 'Attendance summary');
  if (r && r.letter_issued_at) await put(`Experience Letter ${safe}.pdf`, await experienceLetterPdf(p, r, true), 'Experience letter');
  const { error } = await sb.rpc('save_exit_archive', { p_user: uid, p_files: files });
  if (error) throw error;
}
async function syncExitArchives() {
  if (S.archiving) return; S.archiving = true;
  try {
    const ar = await sb.from('exit_archives').select('*').order('last_day', { ascending: false });
    if (!ar.error) S.data.archives = ar.data || [];
    const { data, error } = await sb.rpc('exit_archive_needed');
    if (error) throw error;
    for (const row of data || []) await buildExitArchive(row.user_id);
  } catch (e) { console.warn('archive', e); }
  finally { S.archiving = false; }
}
async function openArchiveFile(path) {
  const { data, error } = await sb.storage.from('archive').createSignedUrl(path, 600);
  if (error) return toast(errMsg(error), true);
  window.open(data.signedUrl, '_blank');
}

/* ================= PDFs (payslip, experience letter) ================= */
/* Tiny built-in PDF writer (A4, mm units, Helvetica, JPEG images) — no external library needed. */
const HELV = {
  n: [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584],
  b: [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584]
};
const WIN = { '·': [0xB7, 278], '–': [0x96, 556], '—': [0x97, 1000], '’': [0x92, 222], '‘': [0x91, 222], '“': [0x93, 333], '”': [0x94, 333], '•': [0x95, 350] };
class MiniPDF {
  constructor() { this.pages = []; this.images = []; this.k = 72 / 25.4; this.addPage(); this.fs = 10; this.bold = false; this.tc = '0 0 0'; }
  addPage() { this.cur = []; this.pages.push(this.cur); return this; }
  c3(r, g, b) { return [r, g, b].map((v) => (v / 255).toFixed(3)).join(' '); }
  setFillColor(r, g, b) { this.cur.push(`${this.c3(r, g, b)} rg`); }
  setDrawColor(r, g, b) { this.cur.push(`${this.c3(r, g, b)} RG`); }
  setTextColor(r, g, b) { this.tc = this.c3(r, g, b); }
  setFont(_f, style) { this.bold = style === 'bold'; }
  setFontSize(n) { this.fs = n; }
  X(mm) { return (mm * this.k).toFixed(2); }
  Y(mm) { return ((297 - mm) * this.k).toFixed(2); }
  rect(x, y, w, h, style) { this.cur.push(`${this.X(x)} ${this.Y(y + h)} ${this.X(w)} ${(h * this.k).toFixed(2)} re ${style === 'F' ? 'f' : 'S'}`); }
  line(x1, y1, x2, y2) { this.cur.push(`0.3 w ${this.X(x1)} ${this.Y(y1)} m ${this.X(x2)} ${this.Y(y2)} l S`); }
  charW(ch) { const w = WIN[ch]; if (w) return w[1]; const c = ch.charCodeAt(0); return c >= 32 && c <= 126 ? (this.bold ? HELV.b : HELV.n)[c - 32] : 556; }
  getTextWidth(t) { let w = 0; for (const ch of String(t)) w += this.charW(ch); return (w / 1000) * this.fs / this.k; }
  esc(t) {
    let o = '';
    for (const ch of String(t)) {
      if (ch === '\\' || ch === '(' || ch === ')') o += '\\' + ch;
      else if (WIN[ch]) o += '\\' + WIN[ch][0].toString(8);
      else { const c = ch.charCodeAt(0); o += c >= 32 && c <= 126 ? ch : '?'; }
    }
    return o;
  }
  splitTextToSize(text, maxW) {
    const out = [];
    String(text).split('\n').forEach((para) => {
      let line = '';
      para.split(' ').forEach((w) => { const t = line ? line + ' ' + w : w; if (this.getTextWidth(t) > maxW && line) { out.push(line); line = w; } else line = t; });
      out.push(line);
    });
    return out;
  }
  text(t, x, y, o = {}) {
    const lines = Array.isArray(t) ? t : [t], lh = (o.lineHeightFactor || 1.15) * this.fs / this.k;
    lines.forEach((ln, i) => {
      const w = this.getTextWidth(ln), xx = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
      this.cur.push(`BT ${this.tc} rg /${this.bold ? 'F2' : 'F1'} ${this.fs} Tf ${this.X(xx)} ${this.Y(y + i * lh)} Td (${this.esc(ln)}) Tj ET`);
    });
  }
  addImage(img, _t, x, y, w, h) {
    const n = this.images.push(img); // img: { bytes:Uint8Array, w, h }
    this.cur.push(`q ${this.X(w)} 0 0 ${(h * this.k).toFixed(2)} ${this.X(x)} ${this.Y(y + h)} cm /Im${n} Do Q`);
  }
  output() {
    const te = new TextEncoder(), parts = [], offs = []; let len = 0;
    const push = (x) => { const b = typeof x === 'string' ? te.encode(x) : x; parts.push(b); len += b.length; };
    const obj = (n, body) => { offs[n] = len; push(`${n} 0 obj\n`); (Array.isArray(body) ? body : [body]).forEach(push); push('\nendobj\n'); };
    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'.replace(/[^\x00-\x7f]/g, '%'));
    const np = this.pages.length, ni = this.images.length;
    const firstPage = 5 + ni; // 1 catalog, 2 pages, 3 F1, 4 F2, 5.. images, then page+content pairs
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Count ${np} /Kids [${this.pages.map((_, i) => `${firstPage + i * 2} 0 R`).join(' ')}] >>`);
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    this.images.forEach((im, i) => obj(5 + i, [`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`, im.bytes, '\nendstream']));
    const xo = this.images.map((_, i) => `/Im${i + 1} ${5 + i} 0 R`).join(' ');
    this.pages.forEach((pg, i) => {
      const content = pg.join('\n'), pn = firstPage + i * 2;
      obj(pn, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${xo} >> >> /Contents ${pn + 1} 0 R >>`);
      obj(pn + 1, `<< /Length ${te.encode(content).length} >>\nstream\n${content}\nendstream`);
    });
    const total = firstPage + np * 2, xref = len;
    push(`xref\n0 ${total}\n0000000000 65535 f \n${offs.slice(1, total).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`);
    push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }
}
let logoData = null;
const loadPdf = async () => MiniPDF;
// logo drawn on the header colour and stored as JPEG (PDF-friendly)
async function logoUrl() {
  if (logoData) return logoData;
  const img = new Image(); img.src = 'icons/logo-white.png';
  await new Promise((r, j) => { img.onload = r; img.onerror = j; });
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const g = cv.getContext('2d'); g.fillStyle = '#0D0D0F'; g.fillRect(0, 0, 256, 256); g.drawImage(img, 0, 0, 256, 256);
  const b64 = cv.toDataURL('image/jpeg', 0.92).split(',')[1];
  logoData = { bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), w: 256, h: 256 };
  return logoData;
}
let logoInkData = null;
// MLS monogram in Ink on Ivory, stored as JPEG (for the brand payslip)
async function logoInk() {
  if (logoInkData) return logoInkData;
  const img = new Image(); img.src = 'icons/logo-white.png';
  await new Promise((r, j) => { img.onload = r; img.onerror = j; });
  const m = document.createElement('canvas'); m.width = m.height = 300;
  const mg = m.getContext('2d'); mg.drawImage(img, 0, 0, 300, 300); mg.globalCompositeOperation = 'source-in'; mg.fillStyle = '#0B1017'; mg.fillRect(0, 0, 300, 300);
  const cv = document.createElement('canvas'); cv.width = cv.height = 300;
  const g = cv.getContext('2d'); g.fillStyle = '#FFFBF4'; g.fillRect(0, 0, 300, 300); g.drawImage(m, 0, 0);
  const b64 = cv.toDataURL('image/jpeg', 0.95).split(',')[1];
  logoInkData = { bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), w: 300, h: 300 };
  return logoInkData;
}
function savePdf(doc, name) {
  const blob = doc.output('blob');
  window.__lastPdf = blob;
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 20000);
  toast('Downloaded ' + name);
}
const rsAmt = (n) => 'Rs. ' + Math.round(Number(n) || 0).toLocaleString('en-IN');
function inWords(num) {
  num = Math.round(Math.abs(Number(num) || 0));
  if (!num) return 'Zero';
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n) => n < 20 ? a[n] : b[Math.floor(n / 10)] + (n % 10 ? ' ' + a[n % 10] : '');
  const three = (n) => (n >= 100 ? a[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' : '') : '') + (n % 100 ? two(n % 100) : '');
  const parts = [];
  const cr = Math.floor(num / 1e7), lk = Math.floor((num % 1e7) / 1e5), th = Math.floor((num % 1e5) / 1e3), rest = num % 1e3;
  if (cr) parts.push(three(cr) + ' Crore'); if (lk) parts.push(two(lk) + ' Lakh'); if (th) parts.push(two(th) + ' Thousand'); if (rest) parts.push(three(rest));
  return parts.join(' ');
}
function pdfHeader(doc, logo, right1, right2) {
  doc.setFillColor(13, 13, 15); doc.rect(0, 0, 210, 34, 'F');
  doc.addImage(logo, 'PNG', 14, 7, 20, 20);
  doc.setTextColor(233, 180, 76); doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.text('MR LAZY STUDIO', 40, 17);
  doc.setTextColor(190, 190, 190); doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text("We don't rush good work.  ·  mrlazystudio.in", 40, 24);
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.text(right1, 196, 16, { align: 'right' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.text(right2, 196, 23, { align: 'right' });
  doc.setTextColor(22, 22, 26);
}
function pdfTable(doc, x, y, w, title, rows, opts = {}) {
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(138, 98, 18); doc.text(title.toUpperCase(), x, y);
  y += 3; doc.setDrawColor(220, 220, 220);
  rows.forEach(([k, v, strong], i) => {
    const h = 8;
    if (strong) { doc.setFillColor(246, 241, 225); doc.rect(x, y, w, h, 'F'); }
    else if (i % 2 === 0 && opts.zebra !== false) { doc.setFillColor(250, 250, 248); doc.rect(x, y, w, h, 'F'); }
    doc.setTextColor(60, 60, 60); doc.setFont('helvetica', strong ? 'bold' : 'normal'); doc.setFontSize(strong ? 11 : 9.5);
    doc.text(String(k), x + 3, y + 5.5);
    doc.setTextColor(22, 22, 26); doc.setFont('helvetica', 'bold');
    doc.text(String(v), x + w - 3, y + 5.5, { align: 'right' });
    y += h; doc.line(x, y, x + w, y);
  });
  return y;
}
// Brand payslip (Ivory / Ink / Signal). Uses MiniPDF primitives plus letter-spacing.
const IVORY = [255, 251, 244], INK = [11, 16, 23], SIGNAL = [228, 52, 52], MUTE = [110, 114, 120], RULE = [214, 208, 198];

function bp(doc) {
  const k = doc.k;
  const tw = (t, cs) => doc.getTextWidth(t) + (cs ? (String(t).length - 1) * cs / k : 0);
  // label-style text: caps, letter-spaced
  const put = (t, x, y, { size = 10, bold = false, color = INK, cs = 0, align = 'left' } = {}) => {
    doc.setFontSize(size); doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setTextColor(...color);
    const w = tw(t, cs), xx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    doc.cur.push(`BT ${cs} Tc ${doc.tc} rg /${doc.bold ? 'F2' : 'F1'} ${doc.fs} Tf ${doc.X(xx)} ${doc.Y(y)} Td (${doc.esc(t)}) Tj 0 Tc ET`);
    return w;
  };
  const cap = (t, x, y, o = {}) => put(String(t).toUpperCase(), x, y, { size: 6.8, bold: true, color: MUTE, cs: 1.6, ...o });
  const hair = (x1, y1, x2, y2, color = RULE, w = 0.5) => { doc.setDrawColor(...color); doc.cur.push(`${w} w ${doc.X(x1)} ${doc.Y(y1)} m ${doc.X(x2)} ${doc.Y(y2)} l S`); };
  const box = (x, y, w, h, color) => { doc.setFillColor(...color); doc.rect(x, y, w, h, 'F'); };
  return { put, cap, hair, box, tw };
}

function payslipPage(doc, logo, x, p) {
  const { put, cap, hair, box } = bp(doc);
  const sm = x.summary || {}, ym = x.month.slice(0, 7);
  const L = 18, R = 192, W = R - L;
  box(0, 0, 210, 297, IVORY);

  // header
  doc.addImage(logo, 'JPEG', L, 16, 15, 15);
  put('MR. LAZY STUDIO', L + 20, 22.5, { size: 9, bold: true, cs: 2.2 });
  put('NEW DELHI  ·  INDIA', L + 20, 28, { size: 6.8, color: MUTE, cs: 1.6 });
  put('PAYSLIP', R, 26, { size: 30, bold: true, align: 'right', cs: -0.5 });
  put(monthLabel(ym).toUpperCase(), R, 32.5, { size: 8, bold: true, color: SIGNAL, cs: 2.2, align: 'right' });
  hair(L, 40, R, 40, INK, 0.8);

  // section heading like the brand manual: red number + ink caps
  const sec = (n, title, y) => { put(n, L, y, { size: 7.5, bold: true, color: SIGNAL, cs: 1.6 }); put(title.toUpperCase(), L + 8, y, { size: 7.5, bold: true, cs: 2 }); };

  // 01 employee
  let y = 52;
  sec('01', 'Employee', y);
  const fields = [
    ['Name', x.employee_name], ['Designation', x.job_title || '—'],
    ['Employee email', (p && p.email) || '—'], ['Date of joining', p && p.joined_on ? fmtLong(p.joined_on) : '—'],
    ['Pay period', monthLabel(ym)], ['Pay date', fmtLong(x.paid_on)]
  ];
  y += 9;
  fields.forEach(([k, v], i) => {
    const cx = i % 2 ? L + W / 2 + 4 : L, cy = y + Math.floor(i / 2) * 12;
    cap(k, cx, cy); put(String(v), cx, cy + 5, { size: 10.5, bold: true });
  });
  y += 36;
  hair(L, y, R, y);

  // 02 attendance
  y += 11;
  sec('02', 'Attendance', y);
  const stats = [
    ['Working days', sm.working ?? '—'], ['Present', sm.present ?? '—'], ['Paid leave', fmtN(sm.paid_leave)],
    ['Unpaid leave', fmtN(sm.unpaid_leave)], ['Absent', sm.absent ?? 0], ['Half days', sm.half_days ?? 0]
  ];
  y += 7;
  const cw = W / stats.length;
  stats.forEach(([k, v], i) => {
    const cx = L + i * cw;
    if (i) hair(cx, y, cx, y + 16);
    put(String(v), cx + (i ? 4 : 0), y + 8.5, { size: 18, bold: true });
    cap(k, cx + (i ? 4 : 0), y + 14, { cs: 1.1 });
  });
  y += 21;
  const extra = [];
  if (Number(sm.sandwich_days)) extra.push(`Sundays under sandwich rule: ${sm.sandwich_days}`);
  if (Number(sm.not_employed_days)) extra.push(`Working days before joining / after leaving: ${sm.not_employed_days}`);
  if (Number(sm.late)) extra.push(`Late arrivals: ${sm.late}`);
  if (extra.length) { put(extra.join('   ·   '), L, y, { size: 8, color: MUTE }); y += 6; }
  hair(L, y, R, y);

  // 03 earnings & deductions
  y += 11;
  sec('03', 'Earnings & deductions', y);
  y += 9;
  const cDays = L + 118, cAmt = R;
  cap('Description', L, y); cap('Days', cDays, y, { align: 'right' }); cap('Amount (Rs.)', cAmt, y, { align: 'right' });
  y += 3; hair(L, y, R, y, INK, 0.6);
  const money = (n) => Math.round(Number(n) || 0).toLocaleString('en-IN');
  const rows = [
    ['Monthly salary', '', money(x.salary), false],
    [`Attendance deduction  @ Rs. ${Number(x.per_day).toLocaleString('en-IN', { minimumFractionDigits: 2 })} / day`, fmtN(x.deduction_days), x.deduction ? '- ' + money(x.deduction) : '0', !!Number(x.deduction)]
  ];
  const adj = Number(x.adjustment) || 0;
  if (adj) rows.push([`Adjustment${x.adjustment_note ? ' — ' + String(x.adjustment_note).slice(0, 40) : ''}`, '', (adj > 0 ? '+ ' : '- ') + money(Math.abs(adj)), adj < 0]);
  rows.forEach(([d, days, amt, neg]) => {
    y += 8.5;
    put(d, L, y, { size: 9.5 });
    put(days, cDays, y, { size: 9.5, color: MUTE, align: 'right' });
    put(amt, cAmt, y, { size: 9.5, bold: true, color: neg ? SIGNAL : INK, align: 'right' });
    y += 3.5; hair(L, y, R, y);
  });

  // net pay block
  y += 8;
  box(L, y, W, 26, INK);
  box(L, y, 2.2, 26, SIGNAL);
  put('NET PAY', L + 8, y + 10, { size: 7.5, bold: true, color: IVORY, cs: 2.4 });
  put(`Rupees ${inWords(x.net)} Only`, L + 8, y + 18.5, { size: 8.5, color: [190, 192, 196] });
  put('Rs. ' + money(x.net), R - 7, y + 16.5, { size: 22, bold: true, color: IVORY, align: 'right' });
  y += 26;

  // 04 payment
  y += 14;
  sec('04', 'Payment', y);
  const bk = x.bank || {};
  const pay = x.pay_mode === 'UPI' && bk.upi
    ? [['Mode', 'UPI'], ['UPI ID', bk.upi], ['Reference', x.reference || '—']]
    : [['Mode', x.pay_mode || 'Bank transfer'], ['Account', `${bk.bank || '—'}  ·  XXXX ${bk.account_last4 || '----'}`], ['IFSC', bk.ifsc || '—'], ['Reference', x.reference || '—']];
  y += 9;
  const pw = W / pay.length;
  pay.forEach(([k, v], i) => { cap(k, L + i * pw, y); put(String(v), L + i * pw, y + 5, { size: 9.5, bold: true }); });

  // footer
  if (sm.trial) put('Trial month: office rules (late marks, half days, sandwich rule, absence) were not applied. Only leave was deducted.', L, 264, { size: 7.5, color: MUTE });
  put('Deduction days = absent + unpaid leave + sandwich Sundays + 0.5 x half days. Per-day rate = monthly salary / ' + x.divisor + '.', L, 270, { size: 7.5, color: MUTE });
  hair(L, 275, R, 275, INK, 0.6);
  put('This is a computer-generated payslip and does not require a signature.', L, 281, { size: 7.5, color: MUTE });
  put('MR. LAZY STUDIO  ·  MRLAZYSTUDIO.IN', R, 281, { size: 6.8, bold: true, cs: 1.6, align: 'right' });
}
async function payslipPdf(list, personOf, asBlob) {
  const [J, logo] = await Promise.all([loadPdf(), logoInk()]);
  const doc = new J({ unit: 'mm', format: 'a4' });
  list.forEach((x, i) => { if (i) doc.addPage(); payslipPage(doc, logo, x, typeof personOf === 'function' ? personOf(x.user_id) : personOf); });
  const one = list.length === 1 ? list[0] : null;
  if (asBlob) return doc.output('blob');
  savePdf(doc, one ? `Payslip ${one.employee_name.replace(/[^A-Za-z0-9 ]/g, '')} ${monthLabel(one.month.slice(0, 7))}.pdf` : `MLS Payslips ${monthLabel(list[0].month.slice(0, 7))}.pdf`);
}
async function experienceLetterPdf(p, r, asBlob) {
  const [J, logo] = await Promise.all([loadPdf(), logoUrl()]);
  const doc = new J({ unit: 'mm', format: 'a4' });
  pdfHeader(doc, logo, 'EXPERIENCE LETTER', r.letter_no || '');
  const issued = new Date(r.letter_issued_at).toLocaleDateString('en-CA', { timeZone: TZ });
  let y = 50;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(60, 60, 60);
  doc.text(`Ref: ${r.letter_no}`, 20, y); doc.text(`Date: ${fmtLong(issued)}`, 190, y, { align: 'right' });
  y += 18;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(22, 22, 26); doc.text('TO WHOM IT MAY CONCERN', 105, y, { align: 'center' });
  y += 14;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(11.5);
  const fn = firstName(p.name);
  const paras = [
    `This is to certify that ${p.name} was employed with Mr Lazy Studio as ${p.job_title || 'a team member'} from ${fmtLong(p.joined_on || joinDay(p))} to ${fmtLong(r.final_last_day)}.`,
    r.initiated_by === 'manager'
      ? `${fn}'s employment with the studio ended on ${fmtLong(r.final_last_day)}, after the notice period. All exit formalities, including the handover of work, access and studio equipment, have been completed.`
      : `${fn} resigned from the studio, and the last working day was ${fmtLong(r.final_last_day)}. All exit formalities, including the handover of work, access and studio equipment, have been completed.`,
    `We thank ${fn} for the contribution made to Mr Lazy Studio and wish ${fn} every success in future endeavours.`
  ];
  paras.forEach((t) => { const lines = doc.splitTextToSize(t, 170); doc.text(lines, 20, y, { lineHeightFactor: 1.6 }); y += lines.length * 7.4 + 6; });
  y += 14;
  doc.setFont('helvetica', 'bold'); doc.text('For Mr Lazy Studio', 20, y);
  y += 28;
  doc.setDrawColor(150, 150, 150); doc.line(20, y, 80, y);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.text('Authorised Signatory', 20, y + 6);
  doc.setDrawColor(220, 220, 220); doc.line(14, 280, 196, 280);
  doc.setFontSize(8.5); doc.setTextColor(120, 120, 120);
  doc.text('Mr Lazy Studio · mrlazystudio.in', 14, 286); doc.text(`Ref. ${r.letter_no}`, 196, 286, { align: 'right' });
  if (asBlob) return doc.output('blob');
  savePdf(doc, `Experience Letter ${p.name.replace(/[^A-Za-z0-9 ]/g, '')}.pdf`);
}

/* ================= festival themes (automatic) ================= */
const FESTS = [
  { key: 'christmas', re: /christmas/i, emoji: '🎄', greet: 'Merry Christmas' },
  { key: 'newyear', re: /new year/i, emoji: '🎆', greet: 'Happy New Year' },
  { key: 'tricolour', re: /republic|independence|gandhi/i, emoji: '🇮🇳', greet: null },
  { key: 'holi', re: /^holi\b/i, emoji: '🎨', greet: 'Happy Holi' },
  { key: 'diwali', re: /diwali|deepavali/i, emoji: '🪔', greet: 'Happy Diwali' },
  { key: 'rakhi', re: /raksha|rakhi/i, emoji: '🧡', greet: 'Happy Raksha Bandhan' },
  { key: 'dussehra', re: /dussehra|vijaya/i, emoji: '🏹', greet: 'Happy Dussehra' }
];
function festivalNow() {
  if (!S.holidays || !S.holidays.length) return null;
  const today = todayStr();
  let best = null;
  for (const h of S.holidays) {
    const f = FESTS.find((x) => x.re.test(h.name)); if (!f) continue;
    const diff = daysBetween(today, h.day);
    if (diff < -1 || diff > 7) continue;
    const rank = diff >= 0 ? diff : 100;
    if (!best || rank < best.rank) best = { f, h, diff, rank };
  }
  return best;
}
function applyFestival() {
  const cur = festivalNow(), key = cur ? cur.f.key : '';
  if ((document.body.dataset.fest || '') === key) return;
  document.querySelectorAll('.fest-fx').forEach((e) => e.remove());
  if (!key) { delete document.body.dataset.fest; return; }
  document.body.dataset.fest = key;
  const fx = document.createElement('div'); fx.className = 'fest-fx'; fx.setAttribute('aria-hidden', 'true');
  fx.innerHTML = '<i class="strip"></i>' + Array.from({ length: 18 }, () => '<b></b>').join('');
  document.body.appendChild(fx);
}
function trialBanner(mgr) {
  const rs = S.settings && S.settings.rules_start, ts = S.settings && S.settings.tracking_start;
  if (!rs || todayStr() >= rs) return '';
  const body = mgr
    ? `Attendance is recorded, but late marks, half days, the sandwich rule and absence deductions start on ${fmtLong(rs)}. Only leave is deducted until then.${ts ? ` Working days before ${fmtLong(ts)} count as present unless leave was recorded.` : ''}`
    : `Attendance is currently recorded on a trial basis. Late marks, half days and all other office rules take effect from ${fmtLong(rs)}.`;
  return `<div class="card tight"><p class="eyebrow c-accent">Trial period</p><p class="small soft">${body}</p></div>`;
}
function festBanner() {
  const cur = festivalNow(); if (!cur || cur.diff < 0) return '';
  const { f, h, diff } = cur;
  const title = diff === 0 ? (h.wish || f.greet || h.name) : diff === 1 ? `${h.name} is tomorrow` : `${h.name} is in ${diff} days`;
  const sub = diff === 0 ? 'Warm wishes from all of us at Mr Lazy Studio.' : `${fmtDate(h.day, { weekday: 'long', day: 'numeric', month: 'long' })}${isWorking(h.day) || !holidayOn(h.day) ? '' : ' · office closed'}`;
  return `<div class="card fest-card"><div class="row"><span class="fest-emoji">${f.emoji}</span><div class="col" style="gap:2px"><p style="font-weight:700">${esc(title)}</p><p class="tiny soft">${esc(sub)}</p></div></div></div>`;
}

/* =================== MANAGER =================== */
async function loadManager() {
  const ym = S.ym, today = todayStr();
  const from = addDays(`${ym}-01` < today ? `${ym}-01` : today, -1);
  const to = addDays(`${ym}-${pad(monthDays(ym))}` > today ? `${ym}-${pad(monthDays(ym))}` : today, 1);
  const [p, a, q, at, f, rs, n, rd, so, pc] = await Promise.all([
    sb.from('profiles').select('*').order('name'),
    sb.from('attendance').select('*').gte('day', from).lte('day', to),
    sb.from('requests').select('*').or(`status.eq.pending,start_date.gte.${addDays(from, -62)}`).order('created_at', { ascending: false }).limit(400),
    sb.from('attendance').select('*').eq('day', today),
    sb.from('face_profiles').select('user_id,selfie_path,status,submitted_at,decided_at,note'),
    sb.from('resignations').select('*').order('submitted_at', { ascending: false }),
    sb.from('notices').select('*').order('created_at', { ascending: false }).limit(50),
    sb.from('notice_reads').select('*'),
    sb.from('month_signoffs').select('*').eq('month', `${ym}-01`),
    sb.from('profile_changes').select('*').eq('status', 'pending').order('created_at')
  ]);
  for (const r of [p, a, q, at, f, rs, n, rd, so, pc]) if (r.error) throw r.error;
  Object.assign(S.data, { people: p.data, att: a.data, reqs: q.data, todayAtt: at.data, faces: f.data, resign: rs.data, notices: n.data, reads: rd.data, signoffs: so.data, changes: pc.data });
  const today2 = todayStr();
  S.data.employees = p.data.filter((x) => x.role === 'employee' && x.status === 'approved');
  // current team: approved, active and not past their last working day
  S.data.team = S.data.employees.filter((x) => x.active && !(lastDayOf(x.id) && lastDayOf(x.id) < today2) && !(x.joined_on && x.joined_on > today2));
  S.data.registrations = p.data.filter((x) => x.role === 'employee' && x.status === 'pending');
  syncExitArchives();
  try { const wr = await sb.rpc('work_today_reports'); S.data.workToday = wr.error ? [] : (wr.data || []); } catch (_) { S.data.workToday = []; }
}
// employees who worked at any point in the month
function monthStaff(ym) {
  const a = `${ym}-01`, b = `${ym}-${pad(monthDays(ym))}`;
  return (S.data.employees || []).filter((x) => (!x.joined_on || x.joined_on <= b) && !(lastDayOf(x.id) && lastDayOf(x.id) < a));
}
function pendingCount() {
  const d = S.data;
  return d.reqs.filter((q) => q.status === 'pending').length + d.faces.filter((f) => f.status === 'pending').length + (d.registrations || []).length + (d.changes || []).length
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
  const lv = S.data.reqs.find((q) => q.user_id === p.id && LEAVE_KINDS.includes(q.kind) && q.status === 'approved' && q.start_date <= today && q.end_date >= today);
  if (a && a.status) { const [l, c] = attPill(a); return { a, key: autoLeaveOf(a.user_id, a.day) && l === 'Full-day leave' ? 'leave' : a.status, label: a.review_status === 'pending' ? 'Review' : l, color: a.review_status === 'pending' ? 'accent' : c }; }
  if (lv) return { key: 'leave', label: lv.kind === 'half_day_leave' ? (lv.half === 'first' ? 'Half day (1st)' : 'Half day (2nd)') : 'On leave', color: 'blue' };
  const late = nowMin() > tmin(S.settings.late_after);
  return { key: 'absent', label: late ? 'Not in' : 'Not yet', color: late ? 'red' : '' };
}
/* ================= app tour (spotlight walk-through on the real screens) ================= */
const tourKey = () => `mls_tour_v1_${S.me.id}`;
function tourDue() { try { return !S.onboarding && !S.touring && !S.page && !localStorage.getItem(tourKey()); } catch (_) { return false; } }
function tourSteps() {
  const rs = S.settings && S.settings.rules_start;
  const trial = rs && todayStr() < rs ? ` Until ${fmtLong(rs)}, attendance is recorded on a trial basis, with no late marks or deductions.` : '';
  if (isManager()) return [
    { title: `Welcome, ${firstName(S.me.name)}`, body: 'This short tour introduces the main features of the manager app. It takes about a minute. Select Next to continue.' + trial },
    { tab: 'today', el: '.grid4', title: 'Today at a glance', body: 'A summary of today’s attendance: employees who are on time, late, on leave or yet to check in. It updates throughout the day.' },
    { tab: 'today', el: '.screen .list', title: 'Your team', body: 'Each employee’s status for today. Select a name to view the check-in selfie, time, distance from the office and full profile.' },
    { tab: 'approvals', el: '[data-tab="approvals"]', title: 'Approvals', body: 'New registrations, leave and time requests, face verification photos, bank and UPI changes, and resignations are listed here for your decision. The badge shows the number pending.' },
    { tab: 'report', el: '.tablebox, .screen .title', title: 'Monthly report', body: 'Monthly attendance for every employee, including late marks, half days, leave and deduction days. The report can be downloaded as an Excel file.' },
    { tab: 'notices', el: '#newn', title: 'Notices', body: 'Publish announcements for the team. Every employee receives an app notification and an email.' },
    { tab: 'more', el: '[data-go="payroll"]', title: 'Payroll', body: 'Once a month has closed, review each salary and select Mark as paid. The employee is notified and can download the payslip.' },
    { tab: 'more', el: '[data-go="leavecal"]', title: 'Leave calendar', body: 'A monthly calendar of approved and pending leave, so you can see who is away before planning deadlines.' },
    { tab: 'more', el: '[data-go="team"]', title: 'Team', body: 'Open an employee record to update the role and salary, set the probation period, record past leave, issue the experience letter or reset the registered device.' },
    { tab: 'more', el: '[data-go="tour"]', title: 'Tour complete', body: 'You can view this tour again at any time from More → App tour.' }
  ];
  return [
    { title: `Welcome, ${firstName(S.me.name)}`, body: 'This short tour shows you where everything is in the app. It takes about a minute. Select Next to continue.' + trial },
    { tab: 'home', el: '[data-tour="today"]', title: 'Today', body: `Office hours and your attendance status for today. Check in by ${fmtT(S.settings.late_after)} to be marked on time. A check-in after ${fmtT(S.settings.halfday_after)} is recorded as a half day.` },
    { tab: 'home', el: '#gps', optional: true, title: 'Office location', body: 'Indicates whether you are within the office premises. Check-in is available only at the office.' },
    { tab: 'home', el: '#cin, #cout', optional: true, title: 'Check in & check out', body: 'On arrival, select Check In, face the camera and press the round button once to take your selfie. Select Check Out when you leave for the day.' },
    { tab: 'home', el: '[data-tour="stats"]', title: 'This month', body: 'Your days present, late marks and remaining paid leave for the current month.' },
    { tab: 'requests', el: '.chips', title: 'Requests', body: 'Apply for leave, half-day leave, emergency leave, late arrival or early departure. Use Missed punch if you forgot to check in or out. Paid leave must be requested at least two days in advance. You will be notified once the manager responds.' },
    { tab: 'history', el: '.cal', title: 'History', body: 'Your attendance calendar: green indicates present, orange late, blue leave and red absent. Use the arrows to view previous months.' },
    { tab: 'notices', el: '.screen .title', title: 'Notices', body: 'Official announcements from the office appear here. You will also receive a notification for each new notice.' },
    { tab: 'more', el: '[data-go="profile"]', title: 'My profile', body: 'Your personal details, bank account and UPI. Any change to your mobile number, bank details or UPI requires the manager’s approval.' },
    { tab: 'more', el: '[data-go="salary"]', title: 'Salary & payslips', body: 'You will be notified when your salary has been paid. Your monthly payslips are available here to download as PDF.' },
    { tab: 'more', el: '[data-go="rules"]', title: 'Employee Handbook', body: 'The complete office policy, covering working hours, leave, late arrivals, salary and conduct. It is available for reference at any time.' },
    { tab: 'more', el: '[data-go="tour"]', title: 'Tour complete', body: 'You can view this tour again at any time from More → App tour. Welcome to Mr Lazy Studio.' }
  ];
}
async function startTour() {
  const steps = tourSteps(); if (!steps.length) return;
  const home = isManager() ? 'today' : 'home';
  let i = 0, target = null;
  S.touring = true;
  document.getElementById('tour')?.remove();
  const ov = document.createElement('div'); ov.id = 'tour'; ov.className = 'tour';
  ov.innerHTML = '<div class="tour-hole"></div><div class="tour-tip" role="dialog" aria-live="polite"></div>';
  document.body.appendChild(ov);
  const hole = ov.querySelector('.tour-hole'), tip = ov.querySelector('.tour-tip');
  const place = () => {
    const vw = window.innerWidth, vh = window.innerHeight;
    if (!target) { hole.style.cssText = `left:${vw / 2}px;top:${vh / 2}px;width:0;height:0`; tip.style.cssText = 'left:16px;right:16px;top:50%;transform:translateY(-50%)'; return; }
    const r = target.getBoundingClientRect(), pad = 6;
    hole.style.cssText = `left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px`;
    const below = vh - r.bottom > r.top;
    tip.style.cssText = below ? `left:16px;right:16px;top:${Math.min(r.bottom + 16, vh - tip.offsetHeight - 12)}px` : `left:16px;right:16px;top:${Math.max(12, r.top - tip.offsetHeight - 16)}px`;
  };
  const end = () => {
    try { localStorage.setItem(tourKey(), '1'); } catch (_) {}
    window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true);
    ov.remove(); S.touring = false; S.page = null; S.tab = home; render(); window.scrollTo(0, 0);
  };
  const show = async (dir = 1) => {
    const st = steps[i];
    if (st.tab && (S.page || S.tab !== st.tab)) { S.page = null; S.tab = st.tab; await render(); await new Promise((r) => setTimeout(r, 250)); }
    target = st.el ? document.querySelector(st.el) : null;
    if (st.el && !target && st.optional) { i += dir; if (i < 0) i = 0; if (i >= steps.length) return end(); return show(dir); }
    if (target) { target.scrollIntoView({ block: 'center', behavior: 'instant' }); await new Promise((r) => setTimeout(r, 60)); }
    const last = i === steps.length - 1;
    tip.innerHTML = `<p class="tiny muted">${i + 1} of ${steps.length}</p><h3>${esc(st.title)}</h3><p class="small soft">${esc(st.body)}</p>
      <div class="tour-btns">${last ? '' : '<button class="btn ghost small" data-t="skip">Skip</button>'}<span class="grow"></span>
      ${i ? '<button class="btn ghost small" data-t="back">Back</button>' : ''}<button class="btn primary small" data-t="next">${last ? 'Finish' : 'Next'}</button></div>`;
    place(); requestAnimationFrame(place);
    tip.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => {
      const t = b.dataset.t;
      if (t === 'skip') return end();
      if (t === 'back') { i = Math.max(0, i - 1); return show(-1); }
      if (last) return end();
      i++; show(1);
    }));
  };
  window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
  show();
}

/* manager: who is on leave when */
async function leaveCalendarPage() {
  const ym = S.lcYm || (S.lcYm = monthOf(todayStr()));
  const a = `${ym}-01`, b = `${ym}-${pad(monthDays(ym))}`, today = todayStr();
  mountPage(`${pageHead('Leave calendar')}<div class="center"><div class="spinner"></div></div>`);
  const { data, error } = await sb.from('requests').select('*').in('kind', LEAVE_KINDS).in('status', ['approved', 'pending'])
    .lte('start_date', b).gte('end_date', a).order('start_date');
  if (!S.page) return;
  if (error) { toast(errMsg(error), true); return; }
  const reqs = data || [];
  const byDay = {};
  reqs.forEach((q) => {
    for (let d = q.start_date < a ? a : q.start_date; d <= q.end_date && d <= b; d = addDays(d, 1)) {
      if (!isWorking(d)) continue;
      (byDay[d] = byDay[d] || []).push(q);
    }
  });
  const initials = (uid) => (nameOf(uid) || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const hol = (d) => (S.holidays || []).find((h) => h.day === d);
  const first = isoDow(a);
  let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<div class="h">${d}</div>`).join('');
  for (let i = 1; i < first; i++) cells += '<div></div>';
  for (let n = 1; n <= monthDays(ym); n++) {
    const d = `${ym}-${pad(n)}`, list = byDay[d] || [], h = hol(d);
    const off = !isWorking(d);
    cells += `<button class="lc ${off ? 'off' : ''} ${h ? 'hol' : ''} ${d === today ? 'today' : ''}" data-lday="${d}" ${list.length || h ? '' : 'tabindex="-1"'}>
      <span class="n">${n}</span>${h ? '<span class="tag">Holiday</span>' : ''}
      <span class="who">${list.slice(0, 3).map((q) => `<i class="${q.status === 'pending' ? 'pend' : ''} ${q.kind === 'half_day_leave' ? 'half' : ''}">${initials(q.user_id)}</i>`).join('')}${list.length > 3 ? `<i>+${list.length - 3}</i>` : ''}</span></button>`;
  }
  const rows = reqs.map((q) => {
    const [l, c] = RSTAT[q.status];
    return `<div class="item"><div class="grow"><p class="name">${esc(nameOf(q.user_id))} · ${KIND[q.kind]}</p><p class="tiny muted">${reqLine(q)}</p></div><span class="pill ${c}">${l}</span></div>`;
  }).join('');
  mountPage(`${pageHead('Leave calendar')}
    <div class="between card tight" style="padding:6px;flex-direction:row">
      <button class="btn ghost icon" id="lcprev" aria-label="Previous month" style="border:none;background:none">${ic('left', 20)}</button>
      <p style="font-weight:700;letter-spacing:.1em;text-transform:uppercase">${monthLabel(ym)}</p>
      <button class="btn ghost icon" id="lcnext" aria-label="Next month" style="border:none;background:none">${ic('right', 20)}</button></div>
    <div class="lcal">${cells}</div>
    <p class="tiny muted">Filled initials are approved leave, outlined are pending requests, and a dashed border is a half day. Tap a date to see who is away.</p>
    <p class="eyebrow">This month</p>
    <div class="list">${rows || '<p class="small muted">No leave this month.</p>'}</div>`);
  bind('#lcprev', 'click', () => { S.lcYm = shiftMonth(ym, -1); leaveCalendarPage(); });
  bind('#lcnext', 'click', () => { S.lcYm = shiftMonth(ym, 1); leaveCalendarPage(); });
  bind('[data-lday]', 'click', (e) => {
    const d = e.currentTarget.dataset.lday, list = byDay[d] || [], h = hol(d);
    if (!list.length && !h) return;
    const m = openModal(`<h2 class="h2">${fmtLong(d)}</h2>
      ${h ? `<p class="small c-accent">${esc(h.name)} — office closed</p>` : ''}
      <div class="list">${list.map((q) => { const [l, c] = RSTAT[q.status]; return `<div class="item"><div class="grow"><p class="name">${esc(nameOf(q.user_id))}</p><p class="tiny muted">${KIND[q.kind]}${q.kind === 'half_day_leave' ? ` · ${halfLabel(q.half)}` : ''} · ${esc(q.reason || '')}</p></div><span class="pill ${c}">${l}</span></div>`; }).join('')}</div>
      <button class="btn ghost" id="mx">Close</button>`);
    bind('#mx', 'click', closeModal, m);
  });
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
    ${festBanner()}
    ${trialBanner(true)}
    ${hol ? `<div class="card warn"><p class="eyebrow c-accent">Holiday</p><p>${esc(hol.name)} — office closed.</p></div>` : ''}
    ${bdays.map((p) => `<div class="card warn"><div class="row">${ic('gift')}<p class="small">Today is <b>${esc(p.name)}</b>’s birthday.</p></div></div>`).join('')}
    <div class="grid4">
      <div class="stat"><b class="c-green">${cnt('on_time')}</b><span>On time</span></div>
      <div class="stat"><b class="c-orange">${cnt('late') + cnt('half_day')}</b><span>Late</span></div>
      <div class="stat"><b class="c-blue">${cnt('leave')}</b><span>On leave</span></div>
      <div class="stat"><b class="c-red">${cnt('absent')}</b><span>Not in</span></div>
    </div>
    ${pend ? `<button class="item unread" data-tab="approvals">${ic('check')}<span class="grow"><span class="name">${pend} item${pend > 1 ? 's' : ''} awaiting approval</span></span>${ic('right', 18)}</button>` : ''}
    ${(S.data.workToday && S.data.workToday.length) ? `
    <p class="eyebrow">Work reports today</p>
    <div class="list">${S.data.workToday.map((r) => { const t = Number(r.total_minutes) || 0; const tstr = t >= 60 ? `${Math.floor(t / 60)}h ${t % 60}m` : `${t}m`; return `
      <button class="item" data-worktoday="1">
        <div class="thumb">${ic('chart', 20)}</div>
        <div class="grow"><p class="name">${esc(r.name)}</p><p class="tiny muted">${esc(r.summary || `${r.task_count || 0} task${(r.task_count || 0) === 1 ? '' : 's'}`)}</p></div>
        <span class="pill">${tstr}</span>
      </button>`; }).join('')}</div>` : ''}
    <p class="eyebrow">Team</p>
    <div class="list">${states.map(({ p, s }) => `
      <button class="item" data-person="${p.id}">
        ${s.a && s.a.in_selfie ? `<img class="thumb" data-selfie="${esc(s.a.in_selfie)}" alt="">` : `<div class="thumb">${ic(s.key === 'leave' ? 'cal' : 'user', 20)}</div>`}
        <div class="grow"><p class="name">${esc(p.name)}</p><p class="tiny muted">${s.a ? `In ${fmtTime(s.a.check_in_at)}${s.a.in_dist_m != null ? ` · ${s.a.in_dist_m} m` : ''}${s.a.face_verified === false ? ' · face not verified' : ''}${s.a.check_out_at ? ` · Out ${fmtTime(s.a.check_out_at)}${earlyTxt(s.a)}` : ''}${s.a.away_alert_at && !s.a.check_out_at ? ` · <span class="c-red">away ${s.a.away_dist_m} m at ${fmtTime(s.a.away_alert_at)}</span>` : ''}` : s.key === 'leave' ? 'Approved leave' : 'Not checked in'}</p></div>
        <span class="pill ${s.color}">${esc(s.label)}</span>
      </button>`).join('') || '<p class="small muted">No employees yet.</p>'}</div>
  </main>${mgrTabs()}`);
  fillSelfies();
  bind('[data-person]', 'click', (e) => openPersonDay(e.currentTarget.dataset.person, today));
  bind('[data-worktoday]', 'click', () => { S.wDay = today; openPage(workPage); });
  if (tourDue()) setTimeout(() => { if (tourDue()) startTour(); }, 600);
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
      <p class="small">Out: ${fmtTime(a.check_out_at)}${a.out_dist_m != null ? ` · ${a.out_dist_m} m` : ''}${earlyTxt(a) || ''}</p>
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
    <div class="field"><label for="fn">Reason (optional)</label><input id="fn"></div>
    <p class="tiny muted">All corrections are recorded in the audit log.</p>
    <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn primary" id="fsave">Save</button></div>`);
  bind('#mx', 'click', closeModal, m);
  bind('#fsave', 'click', async () => {
    const note = val('fn').trim();
    const { error } = await sb.rpc('boss_fix_attendance', { p_user: uid, p_day: day, p_status: val('fs'), p_in: val('fi') || null, p_out: val('fo') || null, p_note: note || null });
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
  const regs = d.registrations || [], changes = d.changes || [];
  const none = !faces.length && !reviews.length && !resigns.length && !reqs.length && !regs.length && !changes.length;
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
    ${regs.length ? `<p class="eyebrow">New registrations</p>${regs.map((p) => `<div class="card">
      <div class="between"><p style="font-weight:600">${esc(p.name)}</p><span class="pill accent">New</span></div>
      <p class="small soft">${esc(p.job_title || '')} · joining ${p.joined_on ? fmtLong(p.joined_on) : '—'} · ${p.salary ? inr(p.salary) + '/month' : ''}</p>
      <p class="tiny muted">${esc(p.email)} · submitted ${p.submitted_at ? fmtStamp(p.submitted_at) : ''}</p>
      <button class="btn primary" data-reg="${p.id}">Review details</button></div>`).join('')}` : ''}
    ${changes.length ? `<p class="eyebrow">Detail changes</p>${changes.map((c) => { const p = S.data.people.find((x) => x.id === c.user_id) || {}; return `<div class="card">
      <p style="font-weight:600">${esc(p.name || 'Unknown')}</p>
      <div class="tablebox"><table class="table"><thead><tr><th>Field</th><th>Current</th><th>New</th></tr></thead><tbody>${Object.entries(c.changes).map(([k, x]) => `<tr><td>${esc(FIELD_LABEL[k] || k)}</td><td>${esc(p[k] || '—')}</td><td><b>${esc(x || '—')}</b></td></tr>`).join('')}</tbody></table></div>
      <p class="tiny muted">Requested ${fmtStamp(c.created_at)}</p>
      <div class="grid2"><button class="btn ghost" data-chg-no="${c.id}">Decline</button><button class="btn primary" data-chg-ok="${c.id}">Approve</button></div></div>`; }).join('')}` : ''}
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
  bind('[data-reg]', 'click', (e) => reviewRegistration(S.data.people.find((x) => x.id === e.currentTarget.dataset.reg)));
  const chg = async (id, ok, note) => {
    const { error } = await sb.rpc('decide_profile_change', { p_id: id, p_approve: ok, p_note: note || null });
    if (error) return toast(errMsg(error), true);
    toast(ok ? 'Change approved' : 'Change declined'); closeModal(); await refresh();
  };
  bind('[data-chg-ok]', 'click', (e) => chg(+e.currentTarget.dataset.chgOk, true));
  bind('[data-chg-no]', 'click', (e) => {
    const id = +e.currentTarget.dataset.chgNo;
    const m = openModal(`<h2 class="h2">Decline change</h2><div class="field"><label for="rn">Reason (shown to employee)</label><input id="rn"></div>
      <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn danger" id="rj">Decline</button></div>`);
    bind('#mx', 'click', closeModal, m);
    bind('#rj', 'click', () => chg(id, false, val('rn').trim()), m);
  });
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

function probationChips(joinId, outId) {
  return `<div class="chips" role="group" aria-label="Probation length">${[[3, '3 months'], [6, '6 months'], [0, 'No probation']].map(([n, l]) => `<button class="chip" type="button" data-prob="${n}" data-join="${joinId}" data-out="${outId}">${l}</button>`).join('')}</div>`;
}
function bindProbationChips(root) {
  bind('[data-prob]', 'click', (e) => {
    const b = e.currentTarget, n = +b.dataset.prob, j = document.getElementById(b.dataset.join).value, out = document.getElementById(b.dataset.out);
    out.value = n && j ? addDays(addMonths(j, n), -1) : '';
  }, root);
}
function reviewRegistration(p) {
  if (!p) return;
  const defProb = p.joined_on ? addDays(addMonths(p.joined_on, S.settings.probation_months || 3), -1) : '';
  const m = openModal(`<div class="between"><h2 class="h2">${esc(p.name)}</h2><button class="btn ghost small" id="mx">Close</button></div>
    <p class="tiny muted">${esc(p.email)} · submitted ${p.submitted_at ? fmtStamp(p.submitted_at) : ''}</p>
    ${rowsTable([['Mobile', p.phone], ['Date of birth', p.dob ? fmtLong(p.dob) : '—'], ['Account holder', p.bank_holder], ['Bank', p.bank_name], ['Account number', p.bank_account], ['IFSC', p.bank_ifsc], ['UPI ID', p.upi_id || '—']])}
    <p class="eyebrow">Confirm job details</p>
    <div class="field"><label for="a_job">Job title</label><input id="a_job" list="jobs2" value="${esc(p.job_title || '')}"><datalist id="jobs2">${JOB_TITLES.map((j) => `<option value="${j}">`).join('')}</datalist></div>
    <div class="grid2"><div class="field"><label for="a_join">Joining date</label><input id="a_join" type="date" value="${esc(p.joined_on || '')}"></div>
    <div class="field"><label for="a_sal">Monthly salary (₹)</label><input id="a_sal" type="number" min="1" step="1" value="${p.salary ? Math.round(p.salary) : ''}"></div></div>
    <div class="field"><label for="a_prob">Probation until</label><input id="a_prob" type="date" value="${defProb}"></div>
    ${probationChips('a_join', 'a_prob')}
    <p class="tiny muted">The employee entered these details. Correct them if needed before approving. No paid leave is given until probation ends.</p>
    <div class="grid2"><button class="btn ghost" id="a_no">Request changes</button><button class="btn primary" id="a_ok">Approve</button></div>`);
  bindProbationChips(m);
  bind('#mx', 'click', closeModal, m);
  bind('#a_ok', 'click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    const { error } = await sb.rpc('approve_employee', { p_user: p.id, p_job_title: val('a_job').trim(), p_joined_on: val('a_join') || null, p_salary: val('a_sal') || null, p_probation_until: val('a_prob') || null });
    if (error) { toast(errMsg(error), true); b.disabled = false; return; }
    closeModal(); toast(`${firstName(p.name)} approved`); await refresh();
  }, m);
  bind('#a_no', 'click', () => {
    const m2 = openModal(`<h2 class="h2">Request changes</h2><p class="small soft">${esc(p.name)} will be asked to correct the details and submit again.</p>
      <div class="field"><label for="rn">What needs to change? (optional)</label><textarea id="rn" rows="3" placeholder="e.g. Please check the IFSC code."></textarea></div>
      <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn danger" id="rj">Send</button></div>`);
    bind('#mx', 'click', closeModal, m2);
    bind('#rj', 'click', async () => {
      const { error } = await sb.rpc('reject_employee', { p_user: p.id, p_note: val('rn').trim() });
      if (error) return toast(errMsg(error), true);
      closeModal(); toast('Sent back for changes'); await refresh();
    }, m2);
  });
}
async function employeePage(uid) {
  const p = S.data.people.find((x) => x.id === uid); if (!p) return closePage();
  const f = S.data.faces.find((x) => x.user_id === uid);
  const r = S.data.resign.find((x) => x.user_id === uid && ['pending', 'accepted'].includes(x.status));
  mountPage(`${pageHead(p.name)}<div class="center"><div class="spinner"></div></div>`);
  const { data: slips } = await sb.from('payslips').select('*').eq('user_id', uid).order('month', { ascending: false });
  if (!S.page) return;
  let show = false;
  const draw = () => {
    const ld = r && r.status === 'accepted' ? r.final_last_day : null, today = todayStr();
    mountPage(`${pageHead(p.name)}
      <div class="row" style="flex-wrap:wrap;gap:6px">${p.job_title ? `<span class="pill">${esc(p.job_title)}</span>` : ''}${inProbation(p) ? `<span class="pill orange">Probation until ${fmtDate(p.probation_until)}</span>` : '<span class="pill green">Confirmed</span>'}${ld ? `<span class="pill red">${ld < today ? 'Left' : 'Leaving'} ${fmtDate(ld)}</span>` : ''}</div>
      ${rowsTable(detailRows(p, show))}
      <div class="grid2"><button class="btn ghost small" id="showacc">${show ? 'Hide' : 'Show'} account number</button><button class="btn ghost small" id="edit">${ic('edit', 16)}Edit job & salary</button></div>
      <button class="btn ghost small" id="recleave">${ic('cal', 16)}Record past leave</button>
      <div class="card tight"><p class="small">Device: ${p.devices && p.devices.length ? 'registered' : 'not registered'} · Face: ${f ? f.status : 'not registered'}</p>
        <div class="grid2">${p.devices && p.devices.length ? `<button class="btn ghost small" id="rdev">Reset device</button>` : '<span></span>'}${f ? `<button class="btn ghost small" id="rface">Reset face</button>` : '<span></span>'}</div></div>
      ${r && r.status === 'accepted' ? exitCard(r) : ''}
      ${!r && !p.removed_on && !(ld && ld < today) ? `<button class="btn ghost small" id="notice">${ic('brief', 16)}Start notice period</button>` : ''}
      ${r && r.status === 'accepted' && !r.letter_issued_at && r.final_last_day >= today ? `<button class="btn ghost small" id="cnotice">Cancel notice period</button>` : ''}
      ${exitPlanCard(p, slips)}
      <p class="eyebrow">Payslips</p>
      <div class="list">${(slips || []).map((x) => `<div class="item"><div class="grow"><p class="name">${monthLabel(x.month.slice(0, 7))}</p><p class="tiny muted">${inr(x.net)} · paid ${fmtDate(x.paid_on)} · ${esc(x.pay_mode)}</p></div><button class="btn ghost small" data-slip="${x.id}">${ic('down', 16)}PDF</button></div>`).join('') || '<p class="small muted">No payslips yet.</p>'}</div>
      ${p.removed_on
        ? `<div class="card bad"><p class="small"><b>Removed from the team.</b> Last working day: ${fmtLong(p.removed_on)}.${p.removed_reason ? ` Reason: ${esc(p.removed_reason)}.` : ''} After this date they only see a thank-you screen with their documents.</p></div>
           <button class="btn ghost" id="restore">Restore to team</button>`
        : `<button class="btn danger" id="remove">Remove from team</button>`}`);
    bind('#back', 'click', () => openPage(teamPage));
    bind('#remove', 'click', () => removeEmployee(p));
    bind('#notice', 'click', () => startNotice(p));
    bind('#cnotice', 'click', () => cancelNotice(p));
    bind('#restore', 'click', async (e) => {
      e.currentTarget.disabled = true;
      const { error } = await sb.rpc('restore_employee', { p_user: uid });
      if (error) { toast(errMsg(error), true); e.currentTarget.disabled = false; return; }
      toast(`${firstName(p.name)} has been restored. They can sign in again.`); await refresh(); openPage(() => employeePage(uid));
    });
    bind('#showacc', 'click', () => { show = !show; draw(); });
    bind('#edit', 'click', () => editEmployee(p));
    bind('#recleave', 'click', () => recordLeave(p));
    bind('#rdev', 'click', async () => {
      const { error } = await sb.rpc('reset_device', { p_user: uid });
      if (error) return toast(errMsg(error), true);
      toast('Device reset. The employee can now sign in on a new device.'); await refresh(); openPage(() => employeePage(uid));
    });
    bind('#rface', 'click', async () => {
      const { error } = await sb.rpc('reset_face', { p_user: uid });
      if (error) return toast(errMsg(error), true);
      toast('Face registration reset. The employee will be asked for a new photo.'); await refresh(); openPage(() => employeePage(uid));
    });
    bind('[data-slip]', 'click', (e) => { const x = slips.find((y) => y.id === +e.currentTarget.dataset.slip); withBusy(e.currentTarget, () => payslipPdf([x], p)); });
    bind('#dlx', 'click', (e) => withBusy(e.currentTarget, () => experienceLetterPdf(p, r)));
    const chk = () => { const b = document.getElementById('rel'); if (b) b.disabled = !['h_files', 'h_access', 'h_equip'].every((id) => document.getElementById(id).checked); };
    bind('#h_files,#h_access,#h_equip', 'change', chk);
    bind('#rel', 'click', async (e) => {
      const b = e.currentTarget; b.disabled = true;
      const { error } = await sb.rpc('release_experience_letter', { p_id: r.id, p_handover: { files: true, access: true, equipment: true } });
      if (error) { toast(errMsg(error), true); b.disabled = false; return; }
      toast('Experience letter issued. The employee has been notified.'); await refresh(); openPage(() => employeePage(uid));
    });
  };
  draw();
}
function exitCard(r) {
  if (r.letter_issued_at) return `<div class="card good"><p class="eyebrow">Experience letter</p><p class="small">Issued ${fmtStamp(r.letter_issued_at)} · Ref. ${esc(r.letter_no)}</p><button class="btn ghost small" id="dlx">${ic('down', 16)}Download</button></div>`;
  const ready = todayStr() >= r.final_last_day;
  return `<div class="card warn"><p class="eyebrow">Exit · last working day ${fmtLong(r.final_last_day)}</p>
    <label class="check"><input type="checkbox" id="h_files"> All project files and work status handed over</label>
    <label class="check"><input type="checkbox" id="h_access"> All passwords and access handed over or removed</label>
    <label class="check"><input type="checkbox" id="h_equip"> All studio equipment returned</label>
    ${ready ? '<button class="btn primary" id="rel" disabled>Release experience letter</button>' : `<p class="tiny muted">The experience letter can be released from ${fmtLong(r.final_last_day)}.</p>`}</div>`;
}
function removeEmployee(p) {
  const m = openModal(`<h2 class="h2">Remove ${esc(p.name)}?</h2>
    <p class="small soft">After the last working day they only see a thank-you screen with their payslips and documents, and they still appear in reports and payroll up to that day. 10 days after their final salary is marked paid, their documents are emailed to them, an archive copy is kept, and the rest of their data is removed from the app. Until then you can restore them.</p>
    <div class="field"><label for="rm_d">Last working day</label><input id="rm_d" type="date" value="${todayStr()}"></div>
    <div class="field"><label for="rm_r">Reason (optional)</label><input id="rm_r" placeholder="e.g. Contract ended"></div>
    <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn danger" id="rm_go">Remove</button></div>`);
  bind('#mx', 'click', closeModal, m);
  bind('#rm_go', 'click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    const { error } = await sb.rpc('remove_employee', { p_user: p.id, p_last_day: val('rm_d') || null, p_reason: val('rm_r').trim() });
    if (error) { toast(errMsg(error), true); b.disabled = false; return; }
    closeModal(); toast(`${firstName(p.name)} has been removed from the team.`); await refresh(); openPage(teamPage);
  }, m);
}
// leave that was approved outside the app (e.g. before the app started)
function recordLeave(p) {
  const m = openModal(`<h2 class="h2">Record past leave</h2><p class="small muted">${esc(p.name)}</p>
    <p class="tiny muted">Use this for leave you approved outside the app. It is saved as approved leave and counts in that month's salary. Sundays inside it count only if the sandwich rule applies for that date.</p>
    <div class="grid2"><div class="field"><label for="rl_a">From</label><input id="rl_a" type="date"></div>
    <div class="field"><label for="rl_b">To (last day of leave)</label><input id="rl_b" type="date"></div></div>
    <p class="small" id="rl_n"></p>
    <div class="field"><label for="rl_p">Paid leave days</label><input id="rl_p" type="number" min="0" step="1" value="0"></div>
    <div class="field"><label for="rl_r">Reason (optional)</label><input id="rl_r" placeholder="e.g. Approved family leave"></div>
    <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn primary" id="rl_s">Save</button></div>`);
  const count = () => {
    const a = val('rl_a'), b = val('rl_b'), el = document.getElementById('rl_n'); if (!el) return;
    if (!a || !b || b < a) { el.textContent = ''; return; }
    let n = 0; for (let d = a; d <= b; d = addDays(d, 1)) if (isWorking(d)) n++;
    el.textContent = `${n} working day${n === 1 ? '' : 's'}. Unpaid days = working days − paid days.`;
  };
  bind('#rl_a,#rl_b', 'change', count, m);
  bind('#mx', 'click', closeModal, m);
  bind('#rl_s', 'click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    const { error } = await sb.rpc('record_leave', { p_user: p.id, p_start: val('rl_a') || null, p_end: val('rl_b') || null, p_paid: Number(val('rl_p') || 0), p_reason: val('rl_r').trim() });
    if (error) { toast(errMsg(error), true); b.disabled = false; return; }
    closeModal(); toast('Leave recorded'); await refresh(); openPage(() => employeePage(p.id));
  }, m);
}
function editEmployee(p) {
  const m = openModal(`<h2 class="h2">Edit job & salary</h2><p class="small muted">${esc(p.name)}</p>
    <div class="field"><label for="e_job">Job title</label><input id="e_job" list="jobs3" value="${esc(p.job_title || '')}"><datalist id="jobs3">${JOB_TITLES.map((j) => `<option value="${j}">`).join('')}</datalist></div>
    <div class="grid2"><div class="field"><label for="e_join">Joining date</label><input id="e_join" type="date" value="${esc(p.joined_on || '')}"></div>
    <div class="field"><label for="e_sal">Monthly salary (₹)</label><input id="e_sal" type="number" min="1" step="1" value="${p.salary ? Math.round(p.salary) : ''}"></div></div>
    <div class="field"><label for="e_prob">Probation until (leave empty for none)</label><input id="e_prob" type="date" value="${esc(p.probation_until || '')}"></div>
    ${probationChips('e_join', 'e_prob')}
    <p class="tiny muted">A new salary applies to payslips not yet marked as paid. All changes are recorded in the audit log.</p>
    <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn primary" id="es">Save</button></div>`);
  bindProbationChips(m);
  bind('#mx', 'click', closeModal, m);
  bind('#es', 'click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    const { error } = await sb.rpc('update_employee', { p_user: p.id, p_job_title: val('e_job').trim(), p_joined_on: val('e_join') || null, p_salary: val('e_sal') || null, p_probation_until: val('e_prob') || null });
    if (error) { toast(errMsg(error), true); b.disabled = false; return; }
    closeModal(); toast('Saved'); await refresh(); openPage(() => employeePage(p.id));
  }, m);
}

/* ---------- payroll ---------- */
async function payrollPage() {
  if (!S.payYm || S.payYm >= monthOf(todayStr())) S.payYm = shiftMonth(monthOf(todayStr()), -1);
  const ym = S.payYm, a = `${ym}-01`, b = `${ym}-${pad(monthDays(ym))}`;
  mountPage(`${pageHead('Payroll')}<div class="center"><div class="spinner"></div></div>`);
  const staff = monthStaff(ym);
  const ids = staff.map((p) => p.id);
  const [att, rq, ps, so] = ids.length ? await Promise.all([
    sb.from('attendance').select('*').in('user_id', ids).gte('day', addDays(a, -1)).lte('day', addDays(b, 1)),
    sb.from('requests').select('*').in('user_id', ids).lte('start_date', addDays(b, 1)).gte('end_date', addDays(a, -1)),
    sb.from('payslips').select('*').eq('month', a),
    sb.from('month_signoffs').select('*').eq('month', a)
  ]) : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }];
  for (const x of [att, rq, ps, so]) if (x.error) { toast(errMsg(x.error), true); return; }
  if (!S.page) return;
  const rows = staff.map((p) => {
    const m = computeMonth(ym, att.data.filter((x) => x.user_id === p.id), rq.data.filter((x) => x.user_id === p.id), joinDay(p), lastDayOf(p.id));
    return { p, m, c: salaryCalc(p.salary, m.payCutDays), slip: ps.data.find((x) => x.user_id === p.id), signed: so.data.some((x) => x.user_id === p.id) };
  });
  const paid = rows.filter((r) => r.slip);
  const total = rows.reduce((t, r) => t + (r.slip ? Number(r.slip.net) : r.c.net), 0);
  mountPage(`${pageHead('Payroll')}
    <div class="between card tight" style="padding:6px;flex-direction:row">
      <button class="btn ghost icon" id="pprev" aria-label="Previous month" style="border:none;background:none">${ic('left', 20)}</button>
      <p style="font-weight:700;letter-spacing:.1em;text-transform:uppercase">${monthLabel(ym)}</p>
      <button class="btn ghost icon" id="pnext" aria-label="Next month" style="border:none;background:none" ${shiftMonth(ym, 1) >= monthOf(todayStr()) ? 'disabled' : ''}>${ic('right', 20)}</button></div>
    <div class="grid3"><div class="stat"><b>${rows.length}</b><span>Employees</span></div><div class="stat"><b class="c-green">${paid.length}</b><span>Paid</span></div><div class="stat"><b style="font-size:18px">${inr(total)}</b><span>Total net</span></div></div>
    <p class="tiny muted">Per day = salary ÷ ${S.settings.salary_divisor || 26}. Deduction days = absent + unpaid leave + Sundays counted (sandwich) + ½ × half days + working days not employed. Salary is due by the ${S.settings.salary_day || 10}th.</p>
    <div class="list">${rows.map(({ p, m, c, slip, signed }) => `<div class="card">
      <div class="between"><p style="font-weight:600">${esc(p.name)}</p>${slip ? '<span class="pill green">Paid</span>' : '<span class="pill orange">Due</span>'}</div>
      <p class="tiny muted">${esc(p.job_title || '')} · salary ${inr(p.salary)} · summary ${signed ? '<span class="c-green">signed ✓</span>' : 'not signed'}</p>
      ${slip ? `<p class="small">Paid <b>${inr(slip.net)}</b> on ${fmtDate(slip.paid_on)} · ${esc(slip.pay_mode)}${slip.reference ? ` · ${esc(slip.reference)}` : ''}</p>
        <div class="grid2"><button class="btn ghost small" data-undo="${slip.id}">Undo</button><button class="btn ghost small" data-pdf="${slip.id}">${ic('down', 16)}Payslip</button></div>`
      : `<p class="small">Deduction days <b>${fmtN(m.payCutDays)}</b> · deduction <b class="c-red">${inr(c.deduction)}</b> · net <b>${inr(c.net)}</b></p>
        <button class="btn primary" data-pay="${p.id}">Mark salary as paid</button>`}</div>`).join('') || '<p class="small muted">No employees for this month.</p>'}</div>
    ${paid.length ? `<button class="btn ghost" id="allpdf">${ic('down', 18)}Download all payslips (PDF)</button>` : ''}
    <button class="btn ghost" id="pcsv">${ic('down', 18)}Download salary sheet (Excel)</button>`);
  bind('#pprev', 'click', () => { S.payYm = shiftMonth(ym, -1); payrollPage(); });
  bind('#pnext', 'click', () => { S.payYm = shiftMonth(ym, 1); payrollPage(); });
  const personOf = (id) => S.data.people.find((x) => x.id === id);
  bind('[data-pdf]', 'click', (e) => { const x = ps.data.find((y) => y.id === +e.currentTarget.dataset.pdf); withBusy(e.currentTarget, () => payslipPdf([x], personOf(x.user_id))); });
  bind('#allpdf', 'click', (e) => withBusy(e.currentTarget, () => payslipPdf(paid.map((r) => r.slip), personOf)));
  bind('#pcsv', 'click', () => {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Name', 'Email', 'Job title', 'Monthly salary', 'Working days', 'Present', 'Paid leave', 'Unpaid leave', 'Absent', 'Half days', 'Sundays counted', 'Days not employed', 'Deduction days', 'Per day', 'Deduction', 'Adjustment', 'Net pay', 'Status', 'Paid on', 'Mode', 'Reference', 'Account holder', 'Bank', 'Account number', 'IFSC', 'UPI'];
    const lines = [head.map(q).join(',')].concat(rows.map(({ p, m, c, slip }) => [p.name, p.email, p.job_title, p.salary, m.working, m.present, fmtN(m.paid), fmtN(m.unpaid), m.absent, m.halfTotal, m.sandwich, m.notEmployed,
      slip ? slip.deduction_days : m.payCutDays, slip ? slip.per_day : c.perDay, slip ? slip.deduction : c.deduction, slip ? slip.adjustment : 0, slip ? slip.net : c.net, slip ? 'Paid' : 'Due',
      slip ? slip.paid_on : '', slip ? slip.pay_mode : '', slip ? slip.reference || '' : '', p.bank_holder, p.bank_name, p.bank_account, p.bank_ifsc, p.upi_id || ''].map(q).join(',')));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const el = document.createElement('a'); el.href = URL.createObjectURL(blob); el.download = `MLS-salary-${ym}.csv`;
    document.body.appendChild(el); el.click(); el.remove(); setTimeout(() => URL.revokeObjectURL(el.href), 5000);
  });
  bind('[data-undo]', 'click', (e) => {
    const id = +e.currentTarget.dataset.undo;
    const m = openModal(`<h2 class="h2">Undo salary payment?</h2><p class="small soft">The payslip will be removed and the salary will show as due again. Use this only to correct a mistake. The employee is not notified.</p>
      <div class="grid2"><button class="btn ghost" id="mx">Cancel</button><button class="btn danger" id="ok">Undo</button></div>`);
    bind('#mx', 'click', closeModal, m);
    bind('#ok', 'click', async () => { const { error } = await sb.rpc('undo_salary_paid', { p_id: id }); if (error) return toast(errMsg(error), true); closeModal(); toast('Payment undone'); payrollPage(); }, m);
  });
  bind('[data-pay]', 'click', (e) => {
    const row = rows.find((r) => r.p.id === e.currentTarget.dataset.pay), { p, m, c } = row;
    const md = openModal(`<div class="between"><h2 class="h2">Mark salary as paid</h2><button class="btn ghost small" id="mx">Close</button></div>
      <p class="small muted">${esc(p.name)} · ${monthLabel(ym)}</p>
      ${rowsTable([['Monthly salary', inr(p.salary)], ['Absent', m.absent], ['Unpaid leave', fmtN(m.unpaid)], ['Half days', m.halfTotal], ['Sundays counted (sandwich)', m.sandwich], ['Working days not employed', m.notEmployed], ['Deduction days', fmtN(m.payCutDays)], [`Deduction (₹${c.perDay}/day)`, inr(c.deduction)]])}
      <div class="grid2"><div class="field"><label for="p_adj">Adjustment (₹, + or −)</label><input id="p_adj" type="number" step="1" value="0"></div>
      <div class="field"><label for="p_note">Adjustment note (optional)</label><input id="p_note" placeholder="e.g. Bonus"></div></div>
      <div class="card tight"><p>Net pay: <b id="p_net">${inr(c.net)}</b></p></div>
      <div class="grid2"><div class="field"><label for="p_on">Paid on</label><input id="p_on" type="date" value="${todayStr()}"></div>
      <div class="field"><label for="p_mode">Mode</label><select id="p_mode">${['Bank transfer', 'UPI', 'Cash', 'Cheque'].map((x) => `<option>${x}</option>`).join('')}</select></div></div>
      <div class="field"><label for="p_ref">Transaction reference / UTR (optional)</label><input id="p_ref" autocomplete="off"></div>
      <p class="tiny muted">Pay to: ${esc(p.bank_holder || '')} · ${esc(p.bank_name || '')} · A/c ${esc(p.bank_account || '')} · ${esc(p.bank_ifsc || '')}${p.upi_id ? ` · UPI ${esc(p.upi_id)}` : ''}</p>
      <p class="tiny muted">The app only records the payment. Send the money from your bank or UPI app first. ${esc(firstName(p.name))} will get a notification, an email and the payslip.</p>
      <button class="btn primary" id="p_go">Confirm — salary paid</button>`);
    bind('#mx', 'click', closeModal, md);
    bind('#p_adj', 'input', () => { const adj = Math.round(Number(val('p_adj')) || 0); document.getElementById('p_net').textContent = inr(Math.max(0, c.net + adj)); }, md);
    bind('#p_go', 'click', async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      const { error } = await sb.rpc('mark_salary_paid', { p_user: p.id, p_month: a, p_summary: summaryJson(m), p_deduction_days: m.payCutDays,
        p_adjustment: Math.round(Number(val('p_adj')) || 0), p_adjustment_note: val('p_note').trim() || null, p_paid_on: val('p_on') || null, p_mode: val('p_mode'), p_reference: val('p_ref').trim() || null });
      if (error) { toast(errMsg(error), true); btn.disabled = false; return; }
      closeModal(); toast(`Salary marked as paid. ${firstName(p.name)} has been notified.`); payrollPage();
    }, md);
  });
}

function reportRows() {
  const ym = S.ym;
  return monthStaff(ym).map((p) => ({
    p, m: computeMonth(ym, S.data.att.filter((a) => a.user_id === p.id), S.data.reqs.filter((q) => q.user_id === p.id), joinDay(p), lastDayOf(p.id)),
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
      <tbody>${rows.map(({ p, m, signed }) => `<tr data-row="${p.id}" style="cursor:pointer"><td><b>${esc(firstName(p.name))}</b></td><td>${m.present}</td><td class="c-orange">${m.late}</td><td class="c-orange">${m.halfTotal}</td><td class="c-blue">${fmtN(m.paid)}</td><td>${fmtN(m.unpaid + m.absent + m.sandwich)}</td><td class="c-red">${m.cutDays}</td><td>${signed ? '<span class="c-green">✓</span>' : '—'}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="tiny muted">½ Day includes arrivals after ${fmtT(S.settings.halfday_after)} and one for every ${S.settings.lates_per_halfday} late arrivals. Unpaid includes unpaid leave, absence without leave and Sundays counted under the sandwich rule. Tap a name for details.</p>
    <button class="btn primary" id="csv">${ic('down', 18)}Download Excel</button>
  </main>${mgrTabs()}`);
  bindMonthNav(async () => { await refresh(); });
  bind('[data-row]', 'click', (e) => openPersonMonth(e.currentTarget.dataset.row));
  bind('#csv', 'click', () => downloadCsv(rows));
}
function downloadCsv(rows) {
  const head = ['Name', 'Email', 'Job title', 'Working days', 'Present', 'On time', 'Late', 'Half day (after cut-off)', 'Half day (late rule)', 'Half day (early rule)', 'Half day (missed punch)', 'Paid leave', 'Unpaid leave', 'Absent without leave', 'Sundays counted (sandwich)', 'Working days not employed', 'Early departures (not informed)', 'Deduction days', 'Monthly salary', 'Salary deduction', 'Net salary', 'Signed by employee'];
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [head.map(q).join(',')].concat(rows.map(({ p, m, signed }) =>
    { const c = salaryCalc(p.salary, m.payCutDays); return [p.name, p.email, p.job_title || '', m.working, m.present, m.on_time, m.late, m.half, m.latePenalty, m.earlyPenalty, m.missedPunch, fmtN(m.paid), fmtN(m.unpaid), m.absent, m.sandwich, m.notEmployed, m.earlyNoInfo, m.payCutDays, p.salary || '', c.deduction, c.net, signed ? 'Yes' : 'No'].map(q).join(','); }));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `MLS-attendance-${S.ym}.csv`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function openPersonMonth(uid) {
  const ym = S.ym, p = S.data.people.find((x) => x.id === uid);
  const all = S.data.att.filter((a) => a.user_id === uid), att = all.filter((a) => monthOf(a.day) === ym);
  const m = computeMonth(ym, all, S.data.reqs.filter((q) => q.user_id === uid), joinDay(p), lastDayOf(uid));
  const days = Object.keys(m.days).filter((s) => !['future', 'off', 'holiday', 'sandwich'].includes(m.days[s])).sort().reverse();
  const md = openModal(`<div class="between"><h2 class="h2">${esc(p.name)}</h2><button class="btn ghost small" id="mx">Close</button></div>
    <p class="eyebrow">${monthLabel(ym)}</p>
    ${calendarHtml(ym, m.days)}
    <div class="list">${days.map((s) => { const a = att.find((x) => x.day === s); const k = m.days[s];
      const lab = { on_time: ['On time', 'green'], late: ['Late', 'orange'], half_day: ['Half day', 'orange'], leave: ['Leave', 'blue'], absent: ['Absent', 'red'], pending: ['Today', ''], pre: ['Before app start', ''] }[k] || [k, ''];
      return `<button class="item" data-day="${s}"><div class="grow"><p class="name">${fmtDate(s)}</p><p class="tiny muted">${a ? `In ${fmtTime(a.check_in_at)} · Out ${fmtTime(a.check_out_at)}${earlyTxt(a)}` : ''}</p></div><span class="pill ${lab[1]}">${lab[0]}</span></button>`; }).join('')}</div>`);
  bind('#mx', 'click', closeModal, md);
  bind('[data-day]', 'click', (e) => openPersonDay(uid, e.currentTarget.dataset.day), md);
}

function mgrMore() {
  mount(`<main class="screen">
    <h1 class="title">More</h1>
    <div class="card tight"><div class="row">${ic('user')}<div class="col" style="gap:2px"><p style="font-weight:700">${esc(S.me.name)}</p><p class="tiny muted">${esc(S.me.email)} · Manager</p></div></div></div>
    ${menu([['team', 'users', 'Team', (S.data.registrations || []).length ? `${S.data.registrations.length} new` : ''], ['work', 'chart', 'Work tracking'], ['payroll', 'wallet', 'Payroll'], ['leavecal', 'cal', 'Leave calendar'], ['holidays', 'cal', 'Holidays'], ['rules', 'book', 'Employee Handbook'], ['office', 'pin', 'Office Settings'], ['password', 'lock', 'Change Password'], ['tour', 'info', 'App tour']])}
    ${notifyCard()}
    ${themeCard()}
    ${installCard()}
    <button class="btn danger" id="lo">Sign out</button>
    <p class="tiny muted" style="text-align:center">MLS Attendance ${esc(C.APP_VERSION || '')}</p>
  </main>${mgrTabs()}`);
  bindTheme(mgrMore); bindNotify(mgrMore);
  bind('#lo', 'click', () => sb.auth.signOut({ scope: 'local' }));
  bind('[data-go]', 'click', (e) => {
    const go = e.currentTarget.dataset.go;
    if (go === 'team') openPage(teamPage);
    if (go === 'work') { S.wDay = todayStr(); openPage(workPage); }
    if (go === 'payroll') openPage(payrollPage);
    if (go === 'leavecal') { S.lcYm = monthOf(todayStr()); openPage(leaveCalendarPage); }
    if (go === 'holidays') openPage(holidaysPage);
    if (go === 'rules') openPage(rulesEditPage);
    if (go === 'office') openPage(officePage);
    if (go === 'password') openPage(passwordPage);
    if (go === 'tour') startTour();
  });
}

function teamPage() {
  const today = todayStr();
  const emps = (S.data.employees || []).slice().sort((x, y) => {
    const lx = lastDayOf(x.id), ly = lastDayOf(y.id);
    return ((lx && lx < today) - (ly && ly < today)) || x.name.localeCompare(y.name);
  });
  const removed = emps.filter((p) => p.removed_on);
  emps.splice(0, emps.length, ...emps.filter((p) => !p.removed_on));
  const regs = S.data.registrations || [];
  const others = S.data.people.filter((p) => p.role === 'employee' && ['new', 'rejected'].includes(p.status));
  const faceOf = (id) => S.data.faces.find((f) => f.user_id === id);
  mountPage(`${pageHead('Team')}
    ${regs.length ? `<p class="eyebrow">Awaiting approval</p><div class="list">${regs.map((p) => `<button class="item unread" data-reg="${p.id}"><div class="grow"><p class="name">${esc(p.name)}</p><p class="tiny muted">${esc(p.job_title || '')} · ${esc(p.email)}</p></div><span class="pill accent">Review</span></button>`).join('')}</div>` : ''}
    <p class="eyebrow">Employees</p>
    <div class="list">${emps.map((p) => { const f = faceOf(p.id), ld = lastDayOf(p.id); const left = ld && ld < today;
      return `<button class="item" data-emp="${p.id}">${f ? `<img class="thumb" data-selfie="${esc(f.selfie_path)}" alt="">` : `<div class="thumb">${ic('user', 20)}</div>`}
        <div class="grow"><p class="name">${esc(p.name)}</p><p class="tiny muted">${esc(p.job_title || '')}${p.joined_on ? ` · since ${fmtDate(p.joined_on, { month: 'short', year: 'numeric' })}` : ''}</p></div>
        ${left ? `<span class="pill">Left</span>` : ld ? `<span class="pill red">Leaving</span>` : inProbation(p) ? '<span class="pill orange">Probation</span>' : ''}</button>`; }).join('') || '<p class="small muted">No employees yet.</p>'}</div>
    ${removed.length ? `<p class="eyebrow">Removed</p><div class="list">${removed.map((p) => `<button class="item" data-emp="${p.id}"><div class="thumb">${ic('user', 20)}</div><div class="grow"><p class="name">${esc(p.name)}</p><p class="tiny muted">${esc(p.job_title || '')} · last day ${fmtDate(p.removed_on)}</p></div><span class="pill">Removed</span></button>`).join('')}</div>` : ''}
    ${(S.data.archives || []).filter((a) => a.purged_at).length ? `<p class="eyebrow">Archived</p><div class="list">${(S.data.archives || []).filter((a) => a.purged_at).map((a) => `<div class="item"><div class="grow"><p class="name">${esc(a.name)}</p><p class="tiny muted">${esc(a.job_title || '')}${a.last_day ? ` · last day ${fmtDate(a.last_day)}` : ''} · data removed ${fmtDate(String(a.purged_at).slice(0, 10))}</p>
      <div class="row" style="flex-wrap:wrap;gap:6px;margin-top:6px">${(a.files || []).map((f) => `<button class="btn ghost small" data-arch="${esc(f.path)}">${ic('down', 14)}${esc(f.label || f.name)}</button>`).join('')}</div></div></div>`).join('')}</div>` : ''}
    ${others.length ? `<p class="eyebrow">Registration not completed</p><div class="list">${others.map((p) => `<div class="item"><div class="grow"><p class="name">${esc(p.name)}</p><p class="tiny muted">${esc(p.email)} · ${p.status === 'rejected' ? 'sent back for changes' : 'has not submitted the form yet'}</p></div></div>`).join('')}</div>` : ''}
    <div class="card tight"><p class="small soft"><b>Adding a new employee:</b> ask them to install the app and tap “Continue with Google”. They fill in their details and appear here for your approval.</p></div>`);
  fillSelfies();
  bind('[data-emp]', 'click', (e) => { const id = e.currentTarget.dataset.emp; openPage(() => employeePage(id)); });
  bind('[data-arch]', 'click', (e) => openArchiveFile(e.currentTarget.dataset.arch));
  bind('[data-reg]', 'click', (e) => reviewRegistration(S.data.people.find((x) => x.id === e.currentTarget.dataset.reg)));
}

/* ================= manager: PC work tracking ================= */
const hmShort = (sec) => { const m = Math.round((Number(sec) || 0) / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`; };
const hm = (sec) => { const m = Math.round((Number(sec) || 0) / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const seenAgo = (iso) => {
  if (!iso) return 'never connected';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 2 ? 'online now' : m < 60 ? `last seen ${m} min ago` : `last seen ${fmtDate(new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ }))}, ${fmtTime(iso)}`;
};
const lines = (t) => esc(t || '').replace(/\n/g, '<br>');
async function workPage() {
  const day = S.wDay || todayStr();
  mountPage(`${pageHead('Work tracking')}<div class="center"><div class="spinner"></div></div>`);
  const [ov, dv, sh] = await Promise.all([
    sb.rpc('work_overview', { p_day: day }),
    sb.from('work_devices').select('*').eq('active', true).order('created_at'),
    sb.from('work_shots').select('id,user_id,taken_at,path,app,status,ai_text,ai_project,ai_category')
      .gte('taken_at', `${day}T00:00:00+05:30`).lt('taken_at', `${addDays(day, 1)}T00:00:00+05:30`).order('taken_at').limit(1000)
  ]);
  if (S.page && S.page.render !== workPage) return;
  const err = ov.error || dv.error || sh.error;
  if (err) { mountPage(`${pageHead('Work tracking')}<div class="card bad"><p class="small">${esc(errMsg(err))}</p></div>`); return; }
  S.wShots = sh.data || [];
  const byUser = Object.fromEntries((ov.data || []).map((x) => [x.user_id, x]));
  const emps = (S.data.employees || []).filter((p) => !p.removed_on && !(lastDayOf(p.id) && lastDayOf(p.id) < day));
  const devs = dv.data || [];
  const nameOf = (id) => (S.data.people.find((p) => p.id === id) || {}).name || 'Employee';

  const card = (p) => {
    const x = byUser[p.id];
    const pcs = devs.filter((d) => d.kind === 'agent' && d.user_id === p.id);
    if (!x) return `<div class="card"><div class="between"><p style="font-weight:700">${esc(p.name)}</p><span class="pill">No data</span></div>
      <p class="small muted">${pcs.length ? 'No PC activity recorded for this day.' : 'MLS Agent is not installed on this employee’s PC yet.'}</p></div>`;
    const rv = x.review, rep = x.report, shots = S.wShots.filter((s) => s.user_id === p.id);
    const maxApp = Math.max(1, ...x.apps.map((a) => a.active_s));
    const hrs = []; for (let h = 9; h <= 20; h++) { const r = x.hours.find((y) => y.h === h) || { active_s: 0, idle_s: 0 }; hrs.push({ h, ...r }); }
    const score = rv && rv.match_score != null ? rv.match_score : null;
    return `<div class="card">
      <div class="between"><div class="col" style="gap:2px"><p style="font-weight:700">${esc(p.name)}</p><p class="tiny muted">${esc(p.job_title || '')}${x.first ? ` · PC ${x.first} – ${x.last}` : ''}</p></div>
        ${score != null ? `<span class="pill ${score >= 75 ? 'green' : score >= 50 ? 'orange' : 'red'}">Report match ${score}%</span>` : rep ? '' : day < todayStr() || nowMin() >= 18 * 60 ? '<span class="pill red">No report</span>' : ''}</div>
      <div class="grid3"><div class="stat"><b class="c-green">${hmShort(x.active_s)}</b><span>Active</span></div>
        <div class="stat"><b class="c-orange">${hmShort(x.idle_s)}</b><span>Idle</span></div>
        <div class="stat"><b>${rep ? hmShort(rep.items.reduce((n, i) => n + i.minutes, 0) * 60) : '—'}</b><span>Reported</span></div></div>
      <p class="eyebrow">Activity by hour</p>
      <div style="display:flex;gap:3px;align-items:flex-end;height:64px">${hrs.map((r) => `<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%" title="${r.h}:00 · active ${hm(r.active_s)}, idle ${hm(r.idle_s)}">
        <div style="height:${Math.round(r.idle_s / 36)}%;background:var(--orange-bg)"></div><div style="height:${Math.round(r.active_s / 36)}%;background:var(--green);border-radius:3px 3px 0 0"></div></div>`).join('')}</div>
      <div style="display:flex;gap:3px">${hrs.map((r) => `<span class="tiny muted" style="flex:1;text-align:center">${r.h > 12 ? r.h - 12 : r.h}</span>`).join('')}</div>
      <p class="eyebrow">Time by app</p>
      ${x.apps.map((a) => `<div class="col" style="gap:3px"><div class="between"><span class="small">${esc(a.app)}</span><span class="tiny muted">${hm(a.active_s)}</span></div>
        <div style="height:6px;border-radius:3px;background:var(--surface2)"><div style="height:6px;border-radius:3px;width:${Math.round(a.active_s / maxApp * 100)}%;background:var(--accent)"></div></div></div>`).join('') || '<p class="small muted">—</p>'}
      ${rv ? `<p class="eyebrow">AI summary</p><p class="small">${lines(rv.summary)}</p>
        <p class="eyebrow">Report vs observed work</p><p class="small">${lines(rv.check_text)}</p>
        <p class="eyebrow">Suggestions</p><p class="small">${lines(rv.tips)}</p>
        <p class="tiny muted">Reviewed by MLS Brain at ${fmtTime(rv.generated_at)}.</p>`
      : `<div class="card tight info"><p class="small">${x.shots_waiting ? `${x.shots_waiting} screenshot${x.shots_waiting > 1 ? 's are' : ' is'} waiting for MLS Brain. ` : ''}The AI review appears after 6:00 PM, once MLS Brain on your PC has processed the day.</p></div>`}
      <p class="eyebrow">Employee’s report${rep ? ` · sent ${fmtTime(rep.submitted_at)}` : ''}</p>
      ${rep ? `<div class="list">${rep.items.map((i) => `<div class="item"><p class="grow small">${esc(i.task)}</p><span class="tiny muted">${hm(i.minutes * 60)}</span></div>`).join('')}</div>
        ${rep.note ? `<p class="small soft">${lines(rep.note)}</p>` : ''}` : '<p class="small muted">Not sent yet.</p>'}
      ${shots.length ? `<button class="btn ghost" data-shots="${p.id}">${ic('cam', 18)}Screenshots (${shots.length})</button>` : ''}
    </div>`;
  };

  mountPage(`${pageHead('Work tracking')}
    <div class="between"><button class="btn ghost icon" id="wprev" aria-label="Previous day">${ic('left', 18)}</button>
      <input type="date" id="wday" value="${day}" max="${todayStr()}" style="max-width:180px">
      <button class="btn ghost icon" id="wnext" aria-label="Next day" ${day >= todayStr() ? 'disabled' : ''} style="transform:scaleX(-1)">${ic('left', 18)}</button></div>
    ${emps.map(card).join('') || '<p class="small muted">No employees.</p>'}
    <p class="eyebrow">PCs and MLS Brain</p>
    <div class="list">${devs.map((d) => `<div class="item"><div class="thumb">${ic(d.kind === 'brain' ? 'chart' : 'brief', 20)}</div><div class="grow"><p class="name">${esc(d.name)}</p>
      <p class="tiny muted">${d.kind === 'brain' ? 'MLS Brain (your PC)' : esc(nameOf(d.user_id))} · ${seenAgo(d.last_seen)}</p></div>
      <button class="btn ghost small" data-rmdev="${d.id}">Remove</button></div>`).join('') || '<p class="small muted">No PCs added yet.</p>'}</div>
    <div class="grid2"><button class="btn ghost" id="addpc">${ic('plus', 18)}Add PC</button><button class="btn ghost" id="addbrain">${ic('plus', 18)}Add MLS Brain</button></div>
    <div class="card tight"><p class="tiny muted">MLS Agent records the app in use, active and idle time, and a screenshot every 5 minutes. Banking, payment, password and private-chat windows are never captured. Only you can see this page. Screenshots stay here for 7 days; the full archive is in your Google Drive.</p></div>`);
  const go = (d) => { S.wDay = d; workPage(); };
  bind('#wprev', 'click', () => go(addDays(day, -1)));
  bind('#wnext', 'click', () => go(addDays(day, 1)));
  bind('#wday', 'change', (e) => { if (e.target.value) go(e.target.value > todayStr() ? todayStr() : e.target.value); });
  bind('[data-shots]', 'click', (e) => workShots(e.currentTarget.dataset.shots));
  bind('#addpc', 'click', () => addWorkDevice('agent', emps));
  bind('#addbrain', 'click', () => addWorkDevice('brain', emps));
  bind('[data-rmdev]', 'click', async (e) => {
    const { error } = await sb.rpc('work_remove_device', { p_id: e.currentTarget.dataset.rmdev });
    if (error) return toast(errMsg(error), true);
    toast('Removed. That PC can no longer send data.'); workPage();
  });
}
function workShots(uid) {
  const list = S.wShots.filter((s) => s.user_id === uid);
  const m = openModal(`<h2 class="h2">Screenshots</h2><p class="tiny muted">Tap a time to view the screenshot (available for 7 days).</p>
    <div class="list">${list.map((s) => `<button class="item" data-shot="${s.id}" ${s.status === 'removed' ? 'disabled' : ''}><div class="grow">
      <p class="name">${fmtTime(s.taken_at)} · ${esc(s.app || '')}${s.ai_category ? ` <span class="pill">${esc(s.ai_category)}</span>` : ''}</p>
      <p class="tiny muted">${esc(s.ai_text || (s.status === 'new' ? 'Waiting for MLS Brain.' : ''))}</p><div id="sh${s.id}"></div></div></button>`).join('')}</div>
    <button class="btn primary" id="mx">Close</button>`);
  bind('#mx', 'click', closeModal, m);
  bind('[data-shot]', 'click', async (e) => {
    const s = list.find((x) => String(x.id) === e.currentTarget.dataset.shot); const box = m.querySelector(`#sh${s.id}`);
    if (box.innerHTML) { box.innerHTML = ''; return; }
    const { data, error } = await sb.storage.from('work-shots').createSignedUrl(s.path, 600);
    if (error || !data) return toast('This screenshot is no longer available here. It is saved in your Google Drive.', true);
    box.innerHTML = `<img src="${data.signedUrl}" alt="Screenshot" style="width:100%;border-radius:8px;margin-top:8px">`;
  }, m);
}
function addWorkDevice(kind, emps) {
  const m = openModal(`<h2 class="h2">${kind === 'brain' ? 'Add MLS Brain' : 'Add PC'}</h2>
    ${kind === 'agent' ? `<div class="field"><label for="wemp">Employee who uses this PC</label><select id="wemp">${emps.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>` : '<p class="small soft">MLS Brain runs on your own PC and reviews the work with the free local AI.</p>'}
    <div class="field"><label for="wname">PC name</label><input id="wname" maxlength="60" placeholder="${kind === 'brain' ? 'Manager PC' : 'Design PC'}"></div>
    <div id="wkey"></div>
    <div class="grid2"><button class="btn ghost" id="mx">Close</button><button class="btn primary" id="wgo">Create key</button></div>`);
  bind('#mx', 'click', () => { closeModal(); workPage(); }, m);
  bind('#wgo', 'click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true;
    const { data, error } = await sb.rpc('work_new_device', { p_kind: kind, p_user: kind === 'agent' ? val('wemp') : null, p_name: val('wname').trim() || (kind === 'brain' ? 'Manager PC' : 'Office PC') });
    if (error) { btn.disabled = false; return toast(errMsg(error), true); }
    btn.remove();
    m.querySelector('#wkey').innerHTML = `<div class="card warn"><p class="small"><b>Key for the installer</b> (shown only once):</p>
      <input id="wk" readonly value="${esc(data)}" style="font-family:monospace;font-size:12px"><button class="btn ghost small" id="wcopy">Copy key</button>
      <p class="tiny muted">Run “Install ${kind === 'brain' ? 'MLS Brain' : 'MLS Agent'}” on that PC and paste this key. Keep it private.</p></div>`;
    bind('#wcopy', 'click', async () => { try { await navigator.clipboard.writeText(data); toast('Key copied'); } catch (_) { document.getElementById('wk').select(); } }, m);
  }, m);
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
  mountPage(`${pageHead('Employee Handbook')}<div class="center"><div class="spinner"></div></div>`);
  let rules = [];
  try { rules = await loadRules(); } catch (e) { toast(errMsg(e), true); }
  if (!S.page) return;
  mountPage(`${pageHead('Employee Handbook')}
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
    const m = openModal(`<h2 class="h2">Publish handbook update?</h2><p class="soft small">All employees will be notified and asked to review and accept the handbook again before their next check-in.</p>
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

// app feel: block pinch-zoom on iPhone (Safari ignores user-scalable=no)
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('touchmove', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });

boot();
})();
