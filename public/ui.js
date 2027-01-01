/* ============================================================
   ui.js — Clans vs Society shared UI helpers
   Include after nav.js. Expects the canonical element IDs below
   to be present on the page (some are optional per-page).

   Toast:          #toast
   Log:             #log-list  (optional #log-placeholder entry)
   Health bar:      #hp-bar #hp-pct #hp-text
   Energy bar:      #en-bar #en-pct #en-text
   XP bar:          #xp-bar #xp-pct #xp-text   (optional; pass levelCap
                     from /api/me so the cap shows "Max level")
   Status banners:  #jail-banner #jail-timer
                     #hospital-banner #hospital-timer
   Modal:           #modal-overlay #modal-icon #modal-title
                     #modal-sub #modal-stats
   ============================================================ */

/* ---------- HTML escaping ---------- */
// Use on any player- or admin-supplied text (names, item names/descriptions,
// activity messages) before it goes into innerHTML, so it shows as text and
// can never run as code. (Pages with their own `esc` keep it; this name
// doesn't clash with theirs.)
function escHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------- Toast ---------- */
function showToast(msg, isLevelUp = false) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.className = 'toast' + (isLevelUp ? ' levelup-toast' : '');
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2800);
}

/* ---------- Activity log ---------- */
// `html` is markup: callers wrap any player/admin-supplied part in escHtml().
function addLog(html) {
  const list = document.getElementById('log-list');
  if (!list) return;
  const placeholder = document.getElementById('log-placeholder');
  if (placeholder) placeholder.closest('.log-entry')?.remove();

  const now = new Date();
  const time = now.getHours().toString().padStart(2, '0') + ':' +
               now.getMinutes().toString().padStart(2, '0');
  const entry = document.createElement('div');
  entry.className = 'log-entry';
  entry.innerHTML = `<span class="log-time">${time}</span><span class="log-text">${html}</span>`;
  list.insertBefore(entry, list.firstChild);
}

/* ---------- Resource bars (HP / Energy / XP) ---------- */
function updateResourceBars(stats, levelCap) {
  const set = (barId, pctId, textId, val, max, textFn) => {
    const bar = document.getElementById(barId);
    const pct = document.getElementById(pctId);
    const text = document.getElementById(textId);
    if (!bar) return;
    const p = Math.max(0, Math.min(100, Math.round((val / max) * 100)));
    bar.style.width = p + '%';
    if (pct) pct.textContent = p + '%';
    if (text) text.textContent = textFn ? textFn() : `${val} / ${max}`;
  };

  set('hp-bar', 'hp-pct', 'hp-text', stats.health, stats.maxHealth);
  set('en-bar', 'en-pct', 'en-text', stats.energy, stats.maxEnergy);

  if (typeof stats.level === 'number') {
    if (typeof levelCap === 'number') _levelCap = levelCap;
    if (_levelCap && stats.level >= _levelCap) {
      // D-034: at the cap there is no next level; XP is banked for when it rises.
      set('xp-bar', 'xp-pct', 'xp-text', 1, 1, () => xpCapText(stats.level, stats.xp));
      const pct = document.getElementById('xp-pct');
      if (pct) pct.textContent = 'Max';
    } else {
      const xpNeeded = stats.level * 100;
      set('xp-bar', 'xp-pct', 'xp-text', stats.xp, xpNeeded,
        () => `Level ${stats.level} — ${stats.xp}/${xpNeeded} XP`);
    }
  }
}

// Level cap from /api/me (levelCap). Remembered so later calls without it
// still show "Max level" correctly.
let _levelCap = null;
function xpCapText(level, xp) {
  return `Level ${level} — max. Banked XP: ${Number(xp || 0).toLocaleString('en-US')}`;
}
// Level-up line for a level-up response (several levels can come at once, D-036):
// "You have reached Level 7! 3 stat points awarded." or
// "+3 levels — you have reached Level 9! 9 stat points awarded."
function levelUpTitle(data) {
  const n = data.levelsGained || 1;
  return n > 1 ? `+${n} levels — you have reached Level ${data.newLevel}!` : `You have reached Level ${data.newLevel}!`;
}
function levelUpText(data) {
  const pts = data.statPointsGained || 3;
  if (window.cvsSetStatPoints && data.statPoints != null) window.cvsSetStatPoints(data.statPoints);
  return `${levelUpTitle(data)} ${pts} stat points awarded.`;
}

/* ---------- Jail / hospital countdown banners ---------- */
let _statusTickInterval = null;
let _jailRemainingMs = 0;
let _hospitalRemainingMs = 0;

function formatMs(ms) {
  if (ms <= 0) return '0s';
  const s = Math.ceil(ms / 1000), m = Math.floor(s / 60), sec = s % 60;
  return m > 0 ? `${m}m ${sec}s` : `${sec}s`;
}

// stats: { inJail, jailUntil, inHospital, hospitalUntil }
// onExpire: called once when either timer reaches 0 (e.g. to refetch status)
function updateStatusBanners(stats, onExpire) {
  const now = Date.now();
  const jailBanner = document.getElementById('jail-banner');
  const hospitalBanner = document.getElementById('hospital-banner');

  _jailRemainingMs = (stats.inJail && stats.jailUntil) ? Math.max(0, new Date(stats.jailUntil).getTime() - now) : 0;
  if (stats.inJail && stats.jailUntil && jailBanner && _jailRemainingMs > 0) {
    jailBanner.classList.add('show');
    document.getElementById('jail-timer').textContent = `Released in ${formatMs(_jailRemainingMs)}`;
  } else {
    jailBanner?.classList.remove('show');
    _jailRemainingMs = 0;
  }

  _hospitalRemainingMs = (stats.inHospital && stats.hospitalUntil) ? Math.max(0, new Date(stats.hospitalUntil).getTime() - now) : 0;
  if (stats.inHospital && stats.hospitalUntil && hospitalBanner && _hospitalRemainingMs > 0) {
    hospitalBanner.classList.add('show');
    document.getElementById('hospital-timer').textContent = `Discharged in ${formatMs(_hospitalRemainingMs)}`;
  } else {
    hospitalBanner?.classList.remove('show');
    _hospitalRemainingMs = 0;
  }

  if (_statusTickInterval) clearInterval(_statusTickInterval);
  _statusTickInterval = setInterval(() => {
    if (_jailRemainingMs > 0) {
      _jailRemainingMs = Math.max(0, _jailRemainingMs - 1000);
      const el = document.getElementById('jail-timer');
      if (el) el.textContent = `Released in ${formatMs(_jailRemainingMs)}`;
      if (_jailRemainingMs === 0) { document.getElementById('jail-banner')?.classList.remove('show'); setTimeout(() => onExpire?.(), 1500); }
    }
    if (_hospitalRemainingMs > 0) {
      _hospitalRemainingMs = Math.max(0, _hospitalRemainingMs - 1000);
      const el = document.getElementById('hospital-timer');
      if (el) el.textContent = `Discharged in ${formatMs(_hospitalRemainingMs)}`;
      if (_hospitalRemainingMs === 0) { document.getElementById('hospital-banner')?.classList.remove('show'); setTimeout(() => onExpire?.(), 1500); }
    }
  }, 1000);
}

/* ---------- Result modal (raid/monster outcome popups) ---------- */
// stats: [{ label, value, cls: 'pos'|'neg'|'' }]
function showModal(icon, title, sub, stats = []) {
  document.getElementById('modal-icon').textContent = icon;
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-sub').textContent = sub;
  document.getElementById('modal-stats').innerHTML = stats.map(s =>
    `<div class="modal-stat"><span class="label">${escHtml(s.label)}</span><span class="value ${escHtml(s.cls || '')}">${escHtml(s.value)}</span></div>`
  ).join('');
  document.getElementById('modal-overlay').classList.add('show');
}

function closeModal() {
  document.getElementById('modal-overlay')?.classList.remove('show');
}

/* ---------- Small fetch helper (consistent error handling) ---------- */
async function apiPost(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { data, status: res.status });
  return data;
}
