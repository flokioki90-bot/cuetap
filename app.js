// CueTap — app logic
(() => {
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const KEY = 'cuetap.v1';
const C = EXP.colorById;

const FPS_LIST = ['23.976', '24', '25', '29.97', '29.97DF', '30', '50', '59.94', '59.94DF', '60'];
const RES_LIST = ['1920x1080', '3840x2160', '1280x720'];
const MODES = { jam: 'Camera (sync)', tod: 'Ora del giorno', recrun: 'Rec Run' };
const DEFAULT_PRESETS = {
  layout: 4,
  pages: [
    [{ name: 'Highlight', color: 'Green' }, { name: 'Da rivedere', color: 'Yellow' }, { name: 'Errore', color: 'Red' }, { name: 'B-roll', color: 'Blue' },
     { name: 'Citazione', color: 'Purple' }, { name: 'Reazione', color: 'Cyan' }, { name: 'Intervista', color: 'Pink' }, { name: 'Tecnico', color: 'Sand' }],
  ],
};

// ---------- state ----------
function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
let S = load() || {
  v: 1, sessions: [], presets: DEFAULT_PRESETS,
  settings: { fps: '25', resolution: '1920x1080', mode: 'jam', startTC: '01:00:00:00', sound: true },
};
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('⚠️ Memoria piena: esporta un backup'); } }
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch {}

let view = { name: 'home', sid: null, tab: 'rec' };
const cur = () => S.sessions.find((s) => s.id === view.sid);
const nowF = (s) => TC.nowFrames(s.clock, s.fps);
const fmt = (f, s) => TC.framesToTC(f, s.fps);

function newSession(name) {
  const st = S.settings; const t = { id: uid(), name: 'Timeline 1' };
  const s = {
    id: uid(), name, created: Date.now(), fps: st.fps, resolution: st.resolution,
    clock: { mode: st.mode, anchorTC: 0, anchorWall: Date.now(), running: false }, synced: st.mode !== 'jam',
    clips: [], timelines: [t], activeTimelineId: t.id, markers: [], recClipId: null,
  };
  if (st.mode === 'jam') s.clock.anchorTC = TC.nowFrames({ mode: 'tod' }, s.fps); // provisional
  S.sessions.unshift(s); save(); return s;
}

// ---------- feedback ----------
let actx;
function beep(freq = 1320, dur = 0.05) {
  if (!S.settings.sound) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = freq; g.gain.value = 0.08; o.connect(g); g.connect(actx.destination);
    o.start(); g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur); o.stop(actx.currentTime + dur + 0.01);
  } catch {}
}
let toastT;
function toast(html, actions = []) {
  const el = $('#toast');
  el.innerHTML = `<div style="flex:1;min-width:0">${html}</div>` + actions.map((a, i) => `<button data-ti="${i}">${esc(a.label)}</button>`).join('');
  el.querySelectorAll('[data-ti]').forEach((b) => b.onclick = () => { el.classList.remove('show'); actions[+b.dataset.ti].fn(); });
  el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), actions.length ? 4000 : 2200);
}

// wake lock
let wl = null;
async function wakeLock(on) {
  try {
    if (on && 'wakeLock' in navigator && !wl) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => (wl = null)); }
    if (!on && wl) { await wl.release(); wl = null; }
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && view.name === 'session') wakeLock(true); });

// ---------- sheets ----------
let sheetClose = null;
function openSheet(title, html, mount) {
  $('#sh-title').textContent = title; $('#sh-body').innerHTML = html;
  $('#scrim').classList.add('show'); $('#sheet').classList.add('show');
  sheetClose = null; if (mount) sheetClose = mount($('#sh-body')) || null;
}
function closeSheet() { $('#scrim').classList.remove('show'); $('#sheet').classList.remove('show'); if (typeof sheetClose === 'function') sheetClose(); sheetClose = null; }
$('#scrim').onclick = closeSheet;
function askText(title, value, placeholder = '') {
  return new Promise((res) => {
    openSheet(title, `<div class="field"><input id="ask" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off"></div><button class="btn primary" id="ask-ok">Salva</button>`, (b) => {
      const i = $('#ask', b); setTimeout(() => i.focus(), 250);
      const ok = () => { const v = i.value.trim(); closeSheet(); res(v || null); };
      $('#ask-ok', b).onclick = ok; i.onkeydown = (e) => { if (e.key === 'Enter') ok(); };
    });
  });
}
const swatches = (sel) => `<div class="swatches">${EXP.COLORS.map((c) => `<button data-col="${c.id}" class="${c.id === sel ? 'on' : ''}" style="background:${c.hex}" aria-label="${c.it}"></button>`).join('')}</div>`;
function bindSwatches(root, cb) { root.querySelectorAll('[data-col]').forEach((b) => b.onclick = () => { root.querySelectorAll('[data-col]').forEach((x) => x.classList.remove('on')); b.classList.add('on'); cb(b.dataset.col); }); }

// ---------- render ----------
const app = $('#app');
function render() {
  if (view.name === 'home') renderHome(); else renderSession();
}
const LOGO = `<svg class="logo" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#ffb020"/><path d="M20 14h24v36l-12-9-12 9z" fill="#1a1200"/><circle cx="32" cy="28" r="5" fill="#ffb020"/></svg>`;

function renderHome() {
  wakeLock(false); clapOff();
  const list = S.sessions.map((s) => {
    const d = new Date(s.created);
    return `<button class="card row" style="width:100%;text-align:left" data-act="open" data-id="${s.id}">
      <div class="grow" style="flex:1;min-width:0"><div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.name)}</div>
      <div class="muted small">${d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' })} · ${d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}</div>
      <div class="row small" style="margin-top:6px;gap:6px;flex-wrap:wrap"><span class="pill">◆ ${s.markers.length} marker</span><span class="pill">🎞 ${s.clips.length} clip</span><span class="pill">${s.fps} fps</span></div></div>
      <span class="chev">›</span></button>`;
  }).join('');
  app.innerHTML = `<header class="bar">${LOGO}<h1>CueTap</h1><button class="iconbtn" data-act="settings" aria-label="Impostazioni">⚙︎</button></header>
  <main>
    <button class="btn primary" data-act="new">＋ Nuova sessione</button>
    <div class="lbl">Sessioni</div>
    ${list || `<div class="empty">Nessuna sessione.<br>Creane una prima di iniziare a girare.</div>`}
    ${isStandalone() ? '' : `<div class="card small muted" style="margin-top:18px">📲 <b style="color:var(--tx)">Installa su iPhone:</b> in Safari tocca Condividi → <i>Aggiungi alla schermata Home</i>. Così funziona offline, a tutto schermo, e i dati non vengono cancellati da Safari.</div>`}
  </main>`;
}
const isStandalone = () => window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;

function renderSession() {
  const s = cur(); if (!s) { view = { name: 'home' }; return render(); }
  wakeLock(true);
  const tabs = [['rec', '◉', 'Registra'], ['markers', '◆', 'Marker'], ['timelines', '▤', 'Timeline'], ['export', '⇪', 'Esporta']];
  app.innerHTML = `<header class="bar"><button class="iconbtn" data-act="home" aria-label="Indietro">‹</button><h1 data-act="rename">${esc(s.name)}</h1><button class="iconbtn" data-act="slate" aria-label="Slate a tutto schermo">⛶</button><button class="iconbtn" data-act="sync" aria-label="Timecode">⏱</button></header>
  <main id="main" style="${view.tab === 'rec' ? 'padding:0;overflow:hidden' : ''}"></main>
  <nav class="tabs">${tabs.map(([k, i, l]) => `<button data-act="tab" data-tab="${k}" class="${view.tab === k ? 'on' : ''}"><span>${i}</span>${l}</button>`).join('')}</nav>`;
  ({ rec: tabRec, markers: tabMarkers, timelines: tabTimelines, export: tabExport })[view.tab](s, $('#main'));
}

// ----- tab: record -----
function tabRec(s, main) {
  const P = S.presets, per = P.layout;
  const tl = s.timelines.find((t) => t.id === s.activeTimelineId);
  const counts = {}; s.markers.forEach((m) => { const k = m.name + '|' + m.color; counts[k] = (counts[k] || 0) + 1; });
  const rows = per / 2;
  const pages = P.pages.map((pg, pi) => `<div class="page" style="grid-template-rows:repeat(${rows},1fr)">${Array.from({ length: per }, (_, i) => {
    const b = pg[i];
    if (!b) return `<button class="mk empty" data-act="presets">＋ pulsante</button>`;
    const c = C(b.color); const n = counts[b.name + '|' + b.color] || 0;
    return `<button class="mk" data-mk="${pi}:${i}" style="background:${c.hex}">${n ? `<span class="cnt">${n}</span>` : ''}${esc(b.name)}<small>${c.it}</small></button>`;
  }).join('')}</div>`).join('');
  const recOn = !!s.recClipId;
  main.innerHTML = `<div class="rec">
    ${!s.synced ? `<button class="banner" data-act="sync">⚠️ <span style="flex:1;text-align:left">Timecode non sincronizzato con la camera. Tocca per sincronizzare.</span></button>` : ''}
    <div class="tcbox" data-act="sync"><div class="tc mono ${recOn ? 'recording' : ''}" id="tc">--:--:--:--</div>
      <div class="tcmeta"><span class="pill">${s.fps} fps</span><span class="pill">${MODES[s.clock.mode]}</span>${recOn ? `<span class="pill on" id="recdur">● REC</span>` : ''}</div></div>
    <div class="chips"><button class="tlchip" data-act="pick-tl">Timeline: <b>${esc(tl ? tl.name : '—')}</b> ▾</button>
      <button class="clapchip ${clap.want ? (clap.ctl ? 'on' : 'warn') : ''}" id="clapchip" data-act="clap">🎙 Ciack ${clap.want ? (clap.ctl ? 'ON' : '⏸') : 'OFF'}</button><button class="iconbtn" data-act="clap-opts" aria-label="Opzioni ciack" style="width:30px;height:30px;font-size:16px">⋯</button></div>
    <div class="pages" id="pages">${pages}</div>
    ${P.pages.length > 1 ? `<div class="pdots">${P.pages.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}
    <div class="recbar">
      <div class="side"><button data-act="undo" ${s.markers.length ? '' : 'disabled'} aria-label="Annulla ultimo marker">↶</button>Annulla</div>
      <div style="display:flex;flex-direction:column;align-items:center;gap:4px"><button class="recbtn ${recOn ? 'on' : ''}" data-act="rec" aria-label="Registra"><i></i></button><span class="tiny muted">${recOn ? 'Stop clip' : 'Inizia clip'}</span></div>
      <div class="side"><button data-act="note-last" ${s.markers.length ? '' : 'disabled'} aria-label="Nota">✎</button>Nota</div>
    </div></div>`;
  // marker buttons: stamp on pointerdown for precision
  // TC is captured at touch-down (precise), committed on release unless the finger moved (page swipe)
  main.querySelectorAll('[data-mk]').forEach((b) => {
    let down = null;
    b.addEventListener('pointerdown', (e) => { down = { tc: nowF(s), x: e.clientX, y: e.clientY }; b.classList.add('hit'); });
    b.addEventListener('pointerup', (e) => {
      if (!down) return; const d = down; down = null;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) { b.classList.remove('hit'); return; }
      const [pi, i] = b.dataset.mk.split(':').map(Number); const p = S.presets.pages[pi][i];
      addMarker(s, p.name, p.color, b, d.tc);
    });
    b.addEventListener('pointercancel', () => { down = null; b.classList.remove('hit'); });
  });
  const pg = $('#pages', main);
  pg.addEventListener('scroll', () => { const i = Math.round(pg.scrollLeft / pg.clientWidth); main.querySelectorAll('.pdots i').forEach((d, k) => d.classList.toggle('on', k === i)); }, { passive: true });
}

function addMarker(s, name, color, btn, tc = nowF(s)) {
  const m = { id: uid(), tc, name, color, note: '', clipId: s.recClipId, created: Date.now() };
  s.markers.push(m); save(); beep();
  if (btn) {
    btn.classList.remove('hit'); void btn.offsetWidth; btn.classList.add('hit');
    const k = name + '|' + color, n = s.markers.filter((x) => x.name + '|' + x.color === k).length;
    let cnt = btn.querySelector('.cnt'); if (!cnt) { cnt = document.createElement('span'); cnt.className = 'cnt'; btn.prepend(cnt); } cnt.textContent = n;
  }
  document.querySelectorAll('[data-act="undo"],[data-act="note-last"]').forEach((x) => (x.disabled = false));
  const hint = s.clock.mode === 'recrun' && !s.recClipId ? ' <span class="muted">(fuori clip)</span>' : '';
  toast(`<b>${esc(name)}</b> · <span class="mono">${fmt(tc, s)}</span>${hint}`, [{ label: 'Nota', fn: () => editMarker(s, m) }]);
}

function toggleRec(s) {
  const now = Date.now();
  if (!s.recClipId) {
    if (s.clock.mode === 'recrun') { s.clock.anchorWall = now; s.clock.running = true; }
    const c = { id: uid(), n: s.clips.length + 1, in: TC.nowFrames(s.clock, s.fps, now), out: null, timelineId: s.activeTimelineId, start: now };
    s.clips.push(c); s.recClipId = c.id; beep(880, 0.12);
  } else {
    const c = s.clips.find((x) => x.id === s.recClipId);
    const f = TC.nowFrames(s.clock, s.fps, now);
    if (c) c.out = f;
    if (s.clock.mode === 'recrun') { s.clock.anchorTC = f; s.clock.anchorWall = now; s.clock.running = false; }
    s.recClipId = null; beep(660, 0.12);
  }
  save(); renderSession();
}

// live TC
function tick() {
  if (view.name === 'session' && view.tab === 'rec') {
    const s = cur(), el = document.getElementById('tc');
    if (s && el) {
      el.textContent = fmt(nowF(s), s);
      const rd = document.getElementById('recdur');
      if (rd && s.recClipId) { const c = s.clips.find((x) => x.id === s.recClipId); const sec = Math.floor((Date.now() - c.start) / 1000); rd.textContent = `● REC ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; }
    }
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// ----- clap (ciack) detection -----
const clap = { want: false, ctl: null, starting: false, lv: null, last: null };
const clapCfg = () => (S.settings.clap = S.settings.clap || { sens: 'med', comp: 0 });
function clapChip() {
  const c = document.getElementById('clapchip'); if (!c) return;
  c.className = 'clapchip ' + (clap.want ? (clap.ctl ? 'on' : 'warn') : '');
  c.textContent = '🎙 Ciack ' + (clap.want ? (clap.ctl ? 'ON' : '⏸') : 'OFF');
  if (typeof clapSheetUpd === 'function') clapSheetUpd();
}
let clapSheetUpd = null;
async function clapOn() {
  clap.want = true; if (clap.ctl || clap.starting) return clapChip();
  clap.starting = true;
  try {
    clap.ctl = await CLAP.start({
      sens: clapCfg().sens,
      onClap: (wall, info) => {
        const s = cur(); if (!s || view.name !== 'session') return;
        const r = TC.rate(s.fps), fd = 1000 * r.den / r.num;
        const tc = TC.nowFrames(s.clock, s.fps, wall + (clapCfg().comp || 0) * fd);
        clap.last = { tc, fps: s.fps, snr: info.snrDb };
        addMarker(s, 'Ciack', 'Fuchsia', null, tc);
        const c = document.getElementById('clapchip'); if (c) { c.classList.remove('hit'); void c.offsetWidth; c.classList.add('hit'); }
        if (clapSheetUpd) clapSheetUpd();
      },
      onLevel: (m) => { clap.lv = m; if (clapSheetUpd) clapSheetUpd(true); },
      onState: (st) => { if (st === 'ended' || st === 'closed' || st === 'interrupted') { if (clap.ctl) { clap.ctl.stop(); clap.ctl = null; } clapChip(); } },
    });
  } catch (e) {
    clap.want = false;
    toast(e && e.name === 'NotAllowedError' ? 'Microfono non consentito: abilitalo in Impostazioni › Safari › Microfono' : 'Microfono non disponibile');
  }
  clap.starting = false; clapChip();
}
function clapOff(keepWant = false) {
  if (clap.ctl) { clap.ctl.stop(); clap.ctl = null; }
  if (!keepWant) clap.want = false; clapChip();
}
// iOS stops the mic in background: pause and resume when back (if it fails, the chip shows ⏸ → tap to resume)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { if (clap.ctl) clapOff(true); }
  else if (clap.want && view.name === 'session') clapOn();
});
function openClap() {
  const cfg = clapCfg();
  openSheet('Rilevamento ciack', `
    <p class="small muted" style="margin-top:0">Quando il microfono sente il colpo del ciack aggiunge un marker <b>Ciack</b> sull'istante esatto del colpo (precisione al millisecondo, convertita in timecode).</p>
    <button class="btn" id="cton"></button>
    <div class="lbl">Livello microfono</div>
    <div class="clapmeter"><i id="cmlv"></i><b id="cmthr"></b></div>
    <p class="tiny muted" id="cmtx" style="margin:6px 0 0">—</p>
    <div class="lbl">Sensibilità</div>
    <div class="seg" id="csens">${[['low', 'Bassa'], ['med', 'Media'], ['high', 'Alta']].map(([k, l]) => `<button data-s="${k}" class="${cfg.sens === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <p class="tiny muted">Bassa: solo colpi forti e vicini. Alta: anche ciack lontani, più rischio di falsi positivi (porte, oggetti che cadono).</p>
    <div class="lbl">Compensazione</div>
    <div class="row"><button class="btn sm" id="cminus">− ½ f</button><div class="mono" id="ccv" style="flex:1;text-align:center"></div><button class="btn sm" id="cplus">+ ½ f</button></div>
    <p class="tiny muted">Normalmente 0. Se in montaggio il marker risulta spostato rispetto al colpo, correggi qui.</p>
    <p class="small" id="clast" style="margin-top:14px"></p>
    <p class="tiny muted">Funziona con l'app aperta in primo piano. Con il microfono attivo l'audio dell'iPhone (beep) può uscire più basso.</p>`, (b) => {
    const showComp = () => { $('#ccv', b).textContent = `${cfg.comp > 0 ? '+' : ''}${cfg.comp || 0} f`; };
    clapSheetUpd = (levelOnly) => {
      if (!$('#cton', b)) { clapSheetUpd = null; return; } // sheet replaced by another one
      const m = clap.lv, on = !!clap.ctl;
      if (!levelOnly) {
        const t = $('#cton', b); t.className = 'btn ' + (on ? 'danger' : 'primary'); t.textContent = clap.starting ? 'Avvio…' : on ? '⏹ Smetti di ascoltare' : '🎙 Ascolta il ciack';
        $('#clast', b).innerHTML = clap.last ? `Ultimo ciack: <span class="mono">${TC.framesToTC(clap.last.tc, clap.last.fps)}</span> <span class="muted">(${Math.round(clap.last.snr)} dB sopra il fondo)</span>` : '';
      }
      const pc = (d) => Math.max(0, Math.min(100, (d + 70) / 70 * 100));
      $('#cmlv', b).style.width = on && m ? pc(m.lv) + '%' : '0';
      $('#cmthr', b).style.left = on && m ? pc(m.thr) + '%' : '-10px';
      $('#cmtx', b).textContent = on ? (m ? `Fondo ${Math.round(m.bg)} dB · soglia ${Math.round(m.thr)} dB` : 'In ascolto…') : 'Microfono spento';
    };
    $('#cton', b).onclick = () => (clap.ctl ? clapOff() : clapOn());
    b.querySelectorAll('[data-s]').forEach((x) => x.onclick = () => {
      cfg.sens = x.dataset.s; save(); b.querySelectorAll('[data-s]').forEach((y) => y.classList.toggle('on', y === x));
      if (clap.ctl) clap.ctl.setSens(cfg.sens);
    });
    ['cminus', 'cplus'].forEach((k) => $('#' + k, b).onclick = () => { cfg.comp = Math.round(((cfg.comp || 0) + (k === 'cplus' ? 0.5 : -0.5)) * 10) / 10; save(); showComp(); });
    showComp(); clapSheetUpd();
  });
  sheetClose = () => { clapSheetUpd = null; };
}

// ----- sync sheet -----
function openSync(s) {
  const locked = s.markers.length || s.clips.length;
  const html = `
    <div class="field"><label>Modalità timecode</label><div class="seg" id="mode">${Object.entries(MODES).map(([k, v]) => `<button data-m="${k}" class="${s.clock.mode === k ? 'on' : ''}">${v}</button>`).join('')}</div></div>
    <div id="mode-help" class="small muted" style="margin-bottom:14px"></div>
    <div id="jam">
      <button class="btn primary" id="scan" style="height:60px;font-size:17px">📷 Scansiona timecode dalla camera</button>
      <p class="small muted">Inquadra il display della camera con il TC che scorre: CueTap lo legge più volte e si allinea con precisione al di sotto del fotogramma. Riaprilo durante la ripresa per controllare la deriva.</p>
      <div class="lbl">Oppure a mano</div>
      <div class="field"><label>Timecode della camera</label><input id="jtc" class="mono" inputmode="numeric" value="${fmt(nowF(s) + TC.rate(s.fps).base * 10, s)}" style="font-size:24px;text-align:center"></div>
      <button class="btn primary" id="jamgo" style="height:64px;font-size:18px">Sincronizza ADESSO</button>
      <p class="small muted">Imposta un TC qualche secondo avanti rispetto alla camera e tocca il pulsante nell'istante esatto in cui il display della camera lo raggiunge.</p>
      <div class="lbl">Correzione fine (deriva)</div>
      <div class="grid4"><button class="btn sm" data-n="-25">−1 s</button><button class="btn sm" data-n="-1">−1 f</button><button class="btn sm" data-n="1">+1 f</button><button class="btn sm" data-n="25">+1 s</button></div>
    </div>
    <div id="rr"><div class="field"><label>TC di partenza Rec Run</label><input id="rtc" class="mono" inputmode="numeric" value="${fmt(s.clock.mode === 'recrun' ? s.clock.anchorTC : 0, s)}"></div>
      <button class="btn" id="rrset">Imposta TC di partenza</button></div>
    <div class="lbl">Formato</div>
    <div class="grid2"><div class="field"><label>Frame rate</label><select id="fps" ${locked ? 'disabled' : ''}>${FPS_LIST.map((f) => `<option ${f === s.fps ? 'selected' : ''}>${f}</option>`).join('')}</select></div>
    <div class="field"><label>Risoluzione</label><select id="res">${RES_LIST.map((r) => `<option ${r === s.resolution ? 'selected' : ''}>${r}</option>`).join('')}</select></div></div>
    ${locked ? `<p class="tiny muted">Il frame rate è bloccato perché la sessione contiene già marker o clip.</p>` : ''}
    <div class="lbl">Ora</div><div class="tc mono" id="stc" style="font-size:34px;text-align:center"></div>`;
  openSync.mode = s.clock.mode;
  openSheet('Timecode', html, (b) => {
    const help = {
      jam: 'Il telefono segue il timecode della camera (free run / time of day impostato sulla camera). Sincronizza all\'inizio e ricontrolla ogni tanto nelle riprese lunghe.',
      tod: 'Usa l\'orologio del telefono come timecode. Ideale se la camera ha il TC impostato sull\'ora del giorno (free run, preset all\'orario attuale).',
      rec: '',
      recrun: 'Il TC avanza solo mentre la clip è in registrazione nell\'app (come il Rec Run della camera). Avvia/ferma la clip in CueTap insieme alla camera.',
    };
    const upd = () => {
      const m = openSync.mode;
      $('#mode-help', b).textContent = help[m];
      $('#jam', b).style.display = m === 'jam' ? '' : 'none';
      $('#rr', b).style.display = m === 'recrun' ? '' : 'none';
    };
    b.querySelectorAll('[data-m]').forEach((x) => x.onclick = () => {
      if (s.recClipId) return toast('Ferma prima la clip in corso');
      const cur = nowF(s); openSync.mode = x.dataset.m;
      b.querySelectorAll('[data-m]').forEach((y) => y.classList.toggle('on', y === x));
      s.clock = { mode: x.dataset.m, anchorTC: cur, anchorWall: Date.now(), running: false };
      if (x.dataset.m === 'recrun') s.clock.anchorTC = 0;
      s.synced = x.dataset.m !== 'jam'; save(); upd();
    });
    $('#scan', b).onclick = () => {
      if (s.recClipId && !confirm('C\'è una clip in registrazione: risincronizzare ora sposterà il suo punto di uscita. Continuare?')) return;
      SCAN.open({
        session: s, settings: S.settings, save, toast, beep,
        onApply: (a, est) => {
          s.clock = { mode: 'jam', anchorTC: a.anchorTC, anchorWall: a.anchorWall, running: false }; s.synced = true;
          openSync.mode = 'jam'; save(); beep(1000, .1); upd();
          b.querySelectorAll('[data-m]').forEach((y) => y.classList.toggle('on', y.dataset.m === 'jam'));
          toast(`✓ Sincronizzato dalla camera · ${est.n} letture · ±${est.precision.toFixed(2)} f`);
        },
      });
    };
    $('#jamgo', b).addEventListener('pointerdown', () => {
      const now = Date.now(); const f = TC.tcToFrames($('#jtc', b).value, s.fps);
      if (f == null) return toast('Timecode non valido (hh:mm:ss:ff)');
      s.clock = { mode: 'jam', anchorTC: f, anchorWall: now, running: false }; s.synced = true; save(); beep(1000, .1);
      toast('✓ Sincronizzato a <span class="mono">' + fmt(f, s) + '</span>');
    });
    b.querySelectorAll('[data-n]').forEach((x) => x.onclick = () => {
      let n = +x.dataset.n; if (Math.abs(n) === 25) n = Math.sign(n) * TC.rate(s.fps).base;
      s.clock.anchorTC += n; save();
    });
    $('#rrset', b).onclick = () => {
      if (s.recClipId) return toast('Ferma prima la clip in corso');
      const f = TC.tcToFrames($('#rtc', b).value, s.fps); if (f == null) return toast('Timecode non valido');
      s.clock = { mode: 'recrun', anchorTC: f, anchorWall: Date.now(), running: false }; save(); toast('✓ Impostato');
    };
    $('#fps', b).onchange = (e) => {
      const old = nowF(s); const sec = TC.framesToSeconds(old, s.fps);
      s.fps = e.target.value; s.clock.anchorTC = Math.round(sec * TC.rate(s.fps).num / TC.rate(s.fps).den); s.clock.anchorWall = Date.now(); save();
    };
    $('#res', b).onchange = (e) => { s.resolution = e.target.value; save(); };
    upd();
    let alive = true; const loop = () => { if (!alive) return; $('#stc', b).textContent = fmt(nowF(s), s); requestAnimationFrame(loop); }; loop();
    return () => { alive = false; renderSession(); };
  });
}

// ----- marker editor -----
function editMarker(s, m, isNew = false) {
  let color = m.color;
  openSheet(isNew ? 'Nuovo marker' : 'Marker', `
    <div class="field"><label>Nome</label><input id="mn" value="${esc(m.name)}"></div>
    <div class="field"><label>Timecode</label><input id="mt" class="mono" inputmode="numeric" value="${fmt(m.tc, s)}"></div>
    <div class="field"><label>Colore</label>${swatches(m.color)}</div>
    <div class="field"><label>Nota</label><textarea id="mnote" rows="3" placeholder="Aggiungi una nota…">${esc(m.note)}</textarea>
      ${SR ? `<button class="btn sm" id="mdict" style="margin-top:8px">🎤 Detta la nota</button>` : ''}</div>
    <button class="btn primary" id="msave">Salva</button>
    ${isNew ? '' : `<button class="btn danger" id="mdel" style="margin-top:10px">Elimina marker</button>`}`, (b) => {
    bindSwatches(b, (c) => (color = c));
    if (SR) $('#mdict', b).onclick = () => dictate($('#mnote', b), $('#mdict', b));
    else if (!isNew && !m.note) setTimeout(() => $('#mnote', b).focus(), 280);
    $('#msave', b).onclick = () => {
      const f = TC.tcToFrames($('#mt', b).value, s.fps); if (f == null) return toast('Timecode non valido');
      m.name = $('#mn', b).value.trim() || 'Marker'; m.tc = f; m.color = color; m.note = $('#mnote', b).value.trim();
      if (isNew) { const c = s.clips.find((c) => c.out != null && f >= c.in && f < c.out); m.clipId = c ? c.id : null; s.markers.push(m); }
      save(); closeSheet();
    };
    if (!isNew) $('#mdel', b).onclick = () => { s.markers = s.markers.filter((x) => x !== m); save(); closeSheet(); };
    return () => { dictStop(); renderSession(); };
  });
}

// ----- voice dictation (Web Speech API; on iPhone it uses Apple's dictation) -----
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let dict = null;
function dictStop() { if (dict) { try { dict.rec.stop(); } catch {} } }
function dictate(ta, btn) {
  if (dict) return dictStop();
  const resumeClap = !!clap.ctl; if (resumeClap) clapOff(true); // the mic can't be shared on iOS
  const rec = new SR(); rec.lang = 'it-IT'; rec.interimResults = true; rec.continuous = true;
  const before = ta.value.trim(); let finalTxt = '';
  dict = { rec };
  btn.textContent = '⏹ Fine dettatura'; btn.classList.add('danger');
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) finalTxt += t; else interim += t; }
    ta.value = [before, (finalTxt + interim).trim()].filter(Boolean).join(' ');
  };
  rec.onerror = (e) => toast(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'Dettatura non consentita: abilita Microfono e Riconoscimento vocale per Safari' : e.error === 'network' ? 'Dettatura non disponibile offline su questo iPhone: usa il 🎤 della tastiera' : 'Dettatura interrotta');
  rec.onend = () => {
    dict = null; if (btn.isConnected) { btn.textContent = '🎤 Detta la nota'; btn.classList.remove('danger'); }
    if (resumeClap && clap.want) clapOn();
  };
  try { rec.start(); } catch { dict = null; toast('Dettatura non disponibile'); if (resumeClap) clapOn(); }
}

// ----- slate: full-screen timecode for the crew / to film at the head of a take -----
function openSlate(s) {
  const el = document.createElement('div'); el.className = 'slate';
  el.innerHTML = `<button class="iconbtn sl-x" aria-label="Chiudi">✕</button>
    <div class="sl-name">${esc(s.name)}</div>
    <div class="sl-tc mono" id="sltc">--:--:--:--</div>
    <div class="sl-meta"><span>${s.fps} fps</span><span>${MODES[s.clock.mode]}</span><span id="slrec"></span></div>
    <div class="sl-last" id="sllast"></div>
    <div class="sl-bar"><button class="btn" id="slmk">◆ Marker</button><button class="btn primary" id="slflash">⚡ Flash + marker</button></div>
    <div class="sl-hint">Ruota l'iPhone in orizzontale per un timecode più grande. "Flash" fa lampeggiare lo schermo per un fotogramma: inquadrato dalla camera è un punto di sync visivo.</div>
    <div class="sl-white"></div>`;
  document.body.appendChild(el);
  const tcEl = el.querySelector('#sltc'), recEl = el.querySelector('#slrec'), lastEl = el.querySelector('#sllast');
  let raf, open = true;
  const showLast = () => { const m = [...s.markers].sort((a, b) => b.created - a.created)[0]; lastEl.innerHTML = m ? `Ultimo: <b>${esc(m.name)}</b> <span class="mono">${fmt(m.tc, s)}</span>` : ''; };
  const loop = () => { if (!open) return; tcEl.textContent = fmt(nowF(s), s); tcEl.classList.toggle('recording', !!s.recClipId); recEl.textContent = s.recClipId ? '● REC' : ''; raf = requestAnimationFrame(loop); };
  loop(); showLast();
  el.querySelector('.sl-x').onclick = () => { open = false; cancelAnimationFrame(raf); el.remove(); renderSession(); };
  el.querySelector('#slmk').onclick = () => { addMarker(s, 'Marker', 'Blue', null, nowF(s)); showLast(); };
  el.querySelector('#slflash').onclick = () => {
    const w = el.querySelector('.sl-white');
    requestAnimationFrame(() => {
      w.style.display = 'block';
      // the marker is stamped on the frame the white screen is actually displayed
      requestAnimationFrame(() => { const tc = nowF(s); addMarker(s, 'Slate flash', 'Cream', null, tc); setTimeout(() => { w.style.display = 'none'; showLast(); }, Math.max(60, 2000 / TC.rate(s.fps).base)); });
    });
  };
}

// ----- tab: markers -----
function tabMarkers(s, main) {
  const ms = [...s.markers].sort((a, b) => a.tc - b.tc);
  const clipN = (id) => { const c = s.clips.find((x) => x.id === id); return c ? `Clip ${c.n}` : 'fuori clip'; };
  main.innerHTML = `<div class="row" style="margin-bottom:8px"><div class="muted small" style="flex:1">${ms.length} marker</div><button class="btn sm" data-act="add-marker">＋ Aggiungi</button></div>
  <div class="card list" style="padding:0 12px">${ms.map((m) => `<button class="it" style="width:100%;text-align:left" data-act="edit-marker" data-id="${m.id}">
    <span class="dot" style="background:${C(m.color).hex}"></span>
    <div class="grow"><div class="t">${esc(m.name)}</div>${m.note ? `<div class="small muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(m.note)}</div>` : ''}</div>
    <div style="text-align:right"><div class="mono small">${fmt(m.tc, s)}</div><div class="tiny muted">${clipN(m.clipId)}</div></div></button>`).join('') || '<div class="empty">Nessun marker ancora.</div>'}</div>`;
}

// ----- tab: timelines -----
function tabTimelines(s, main) {
  const day = TC.framesPerDay(TC.rate(s.fps));
  const dur = (c) => c.out == null ? 'in corso' : TC.framesToTC((c.out - c.in + day) % day, s.fps);
  main.innerHTML = `<p class="small muted" style="margin-top:0">Ogni clip registrata finisce nella timeline <b>attiva</b>. Negli export puoi scegliere una timeline per costruire una sequenza senza spazi.</p>
  ${s.timelines.map((t) => {
    const cl = s.clips.filter((c) => c.timelineId === t.id); const on = t.id === s.activeTimelineId;
    return `<div class="card"><div class="row"><div style="flex:1;min-width:0"><div style="font-weight:700">${esc(t.name)}</div><div class="small muted">${cl.length} clip · ${s.markers.filter((m) => cl.some((c) => c.id === m.clipId)).length} marker</div></div>
      ${on ? '<span class="pill warn">ATTIVA</span>' : `<button class="btn sm" data-act="activate-tl" data-id="${t.id}">Attiva</button>`}
      <button class="iconbtn" data-act="tl-menu" data-id="${t.id}">⋯</button></div>
      ${cl.length ? `<div class="list small" style="margin-top:8px">${cl.map((c) => `<div class="it" style="padding:8px 2px"><span class="muted">#${c.n}</span><span class="mono grow">${fmt(c.in, s)} → ${c.out == null ? '…' : fmt(c.out, s)}</span><span class="mono muted">${dur(c)}</span></div>`).join('')}</div>` : ''}</div>`;
  }).join('')}
  <button class="btn" data-act="add-tl">＋ Nuova timeline</button>`;
}
function pickTimeline(s) {
  openSheet('Timeline attiva', `<div class="list">${s.timelines.map((t) => `<button class="it" style="width:100%;text-align:left" data-tl="${t.id}"><span class="grow t">${esc(t.name)}</span>${t.id === s.activeTimelineId ? '✓' : ''}</button>`).join('')}</div>
    <button class="btn" id="newtl" style="margin-top:10px">＋ Nuova timeline</button>${s.recClipId ? '<p class="small muted">La clip in corso resta nella timeline in cui è iniziata.</p>' : ''}`, (b) => {
    b.querySelectorAll('[data-tl]').forEach((x) => x.onclick = () => { s.activeTimelineId = x.dataset.tl; save(); closeSheet(); });
    $('#newtl', b).onclick = async () => { const n = await askText('Nuova timeline', `Timeline ${s.timelines.length + 1}`); if (n) { const t = { id: uid(), name: n }; s.timelines.push(t); s.activeTimelineId = t.id; save(); renderSession(); } };
    return () => renderSession();
  });
}

// ----- tab: export -----
const exportOpts = { place: 'gapless', start: null, timelineId: '' };
function tabExport(s, main) {
  if (exportOpts.start == null) exportOpts.start = S.settings.startTC;
  const hasClips = s.clips.some((c) => c.out != null);
  if (!hasClips && exportOpts.place === 'gapless') exportOpts.place = 'relative';
  const places = { gapless: 'Clip in sequenza', relative: 'Relativo all\'inizio', absolute: 'TC camera' };
  const helps = {
    gapless: 'Le clip vengono messe una dopo l\'altra senza spazi da Start TC, come in una timeline montata. I marker fuori dalle clip sono esclusi.',
    relative: 'Il primo evento della sessione cade su Start TC; le distanze reali tra i marker restano uguali.',
    absolute: 'Ogni marker resta al timecode della camera. Usalo se la timeline nel montaggio parte dal TC originale delle clip.',
  };
  main.innerHTML = `
    <div class="field"><label>Posizione dei marker</label><div class="seg" id="pl">${Object.entries(places).map(([k, v]) => `<button data-p="${k}" class="${exportOpts.place === k ? 'on' : ''}" ${k === 'gapless' && !hasClips ? 'disabled style="opacity:.35"' : ''}>${v}</button>`).join('')}</div>
      <p class="small muted">${helps[exportOpts.place]}</p></div>
    <div class="grid2">
      <div class="field"><label>Start TC timeline</label><input id="xs" class="mono" value="${esc(exportOpts.start)}" ${exportOpts.place === 'absolute' ? 'disabled' : ''}></div>
      <div class="field"><label>Timeline</label><select id="xt" ${exportOpts.place !== 'gapless' ? 'disabled' : ''}><option value="">Tutte le clip</option>${s.timelines.map((t) => `<option value="${t.id}" ${exportOpts.timelineId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
    </div>
    <div class="lbl">Esporta per</div>
    <div class="list card" style="padding:0 12px">
      ${[['edl', '🎨', 'DaVinci Resolve', 'EDL marker · Timeline › Importa › Marker da EDL'],
         ['fcpxml', '🎬', 'Final Cut Pro', 'FCPXML · File › Importa › XML'],
         ['xml', '🟪', 'Premiere Pro', 'XML sequenza · File › Importa'],
         ['avid', '🟦', 'Avid Media Composer', 'Elenco marker .txt · Finestra Marker › Importa marker'],
         ['csv', '📊', 'CSV / Excel', 'Elenco marker per fogli di calcolo'],
         ['tsv', '📋', 'TSV', 'Da incollare in Numbers, Excel o Google Fogli'],
         ['srt', '💬', 'Sottotitoli SRT', 'Ogni marker diventa un sottotitolo di 2 s'],
         ['md', '📝', 'Markdown', 'Tabella leggibile per Notion, email, chat'],
         ['yt', '▶️', 'Capitoli YouTube', 'Da incollare nella descrizione'],
         ['json', '💾', 'Backup sessione', 'File .cuetap.json reimportabile']].map(([k, i, t, d]) => `<button class="it" style="width:100%;text-align:left" data-x="${k}"><span style="font-size:22px">${i}</span><div class="grow"><div class="t">${t}</div><div class="small muted">${d}</div></div><span class="chev">›</span></button>`).join('')}
    </div>
    <div id="xres"></div>`;
  main.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => { if (b.disabled) return; exportOpts.place = b.dataset.p; tabExport(s, main); });
  $('#xs', main).onchange = (e) => { if (TC.tcToFrames(e.target.value, s.fps) == null) { toast('Start TC non valido'); e.target.value = exportOpts.start; } else exportOpts.start = e.target.value; };
  $('#xt', main).onchange = (e) => (exportOpts.timelineId = e.target.value);
  main.querySelectorAll('[data-x]').forEach((b) => b.onclick = () => doExport(s, b.dataset.x, main));
}
async function doExport(s, kind, main) {
  if (!s.markers.length && kind !== 'json') return toast('Nessun marker da esportare');
  const o = { place: exportOpts.place, startTC: TC.tcToFrames(exportOpts.start, s.fps) ?? 0, timelineId: exportOpts.timelineId || null };
  const base = s.name.replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '') || 'sessione';
  let r, file, mime = 'text/plain';
  if (kind === 'edl') { r = EXP.edl(s, o); file = base + '_marker.edl'; }
  if (kind === 'fcpxml') { r = EXP.fcpxml(s, o); file = base + '_marker.fcpxml'; mime = 'application/xml'; }
  if (kind === 'xml') { r = EXP.premiereXml(s, o); file = base + '_marker.xml'; mime = 'application/xml'; }
  if (kind === 'csv') { r = EXP.csv(s, o); file = base + '_marker.csv'; mime = 'text/csv'; }
  if (kind === 'avid') { r = EXP.avid(s, o); file = base + '_marker_avid.txt'; }
  if (kind === 'tsv') { r = EXP.tsv(s, o); file = base + '_marker.tsv'; mime = 'text/tab-separated-values'; }
  if (kind === 'srt') { r = EXP.srt(s, o); file = base + '_marker.srt'; }
  if (kind === 'md') { r = EXP.markdown(s, o); file = base + '_marker.md'; mime = 'text/markdown'; }
  if (kind === 'yt') { r = EXP.chapters(s, o); file = base + '_capitoli.txt'; }
  if (kind === 'json') { r = { text: JSON.stringify({ app: 'cuetap', v: 1, session: s }, null, 2), count: s.markers.length, skipped: 0 }; file = base + '.cuetap.json'; mime = 'application/json'; }
  $('#xres', main).innerHTML = `<div class="lbl">Risultato</div><div class="card"><div class="small" style="margin-bottom:8px">✓ ${r.count} marker${r.skipped ? ` · <span style="color:var(--acc)">${r.skipped} esclusi (fuori dalle clip)</span>` : ''}</div>
    <pre class="out">${esc(r.text.replace(/^﻿/, ''))}</pre>
    <div class="grid2" style="margin-top:10px"><button class="btn" id="xcopy">Copia</button><button class="btn primary" id="xsave">Salva / Condividi</button></div></div>`;
  $('#xcopy', main).onclick = async () => { try { await navigator.clipboard.writeText(r.text.replace(/^﻿/, '')); toast('Copiato negli appunti'); } catch { toast('Copia non riuscita'); } };
  $('#xsave', main).onclick = () => deliver(file, r.text, mime);
  $('#xres', main).scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function deliver(name, text, mime) {
  const file = new File([text], name, { type: mime });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}

// ----- presets & settings -----
function openPresets() {
  let page = 0;
  const draw = (b) => {
    const P = S.presets; const pg = P.pages[page] || [];
    b.innerHTML = `
      <div class="field"><label>Pulsanti per pagina</label><div class="seg" id="lay">${[4, 6, 8].map((n) => `<button data-l="${n}" class="${P.layout === n ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <div class="field"><label>Pagine (scorri a destra nella schermata Registra)</label><div class="seg">${P.pages.map((_, i) => `<button data-pg="${i}" class="${i === page ? 'on' : ''}">${i + 1}</button>`).join('')}<button data-act-p="addpage">＋</button></div></div>
      ${Array.from({ length: P.layout }, (_, i) => { const x = pg[i] || { name: '', color: 'Blue' }; return `<div class="card" style="padding:10px"><div class="row" style="margin-bottom:8px"><span class="dot" style="background:${C(x.color).hex}"></span><input data-name="${i}" value="${esc(x.name)}" placeholder="Pulsante ${i + 1} (vuoto)" style="padding:8px 10px"></div><div data-sw="${i}">${swatches(x.color)}</div></div>`; }).join('')}
      ${P.pages.length > 1 ? `<button class="btn danger" data-act-p="delpage">Elimina pagina ${page + 1}</button>` : ''}
      <button class="btn" data-act-p="reset" style="margin-top:10px">Ripristina predefiniti</button>`;
    b.querySelectorAll('[data-l]').forEach((x) => x.onclick = () => { S.presets.layout = +x.dataset.l; save(); draw(b); });
    b.querySelectorAll('[data-pg]').forEach((x) => x.onclick = () => { page = +x.dataset.pg; draw(b); });
    b.querySelectorAll('[data-name]').forEach((inp) => inp.oninput = () => {
      const i = +inp.dataset.name; const arr = S.presets.pages[page];
      if (!inp.value.trim()) { arr[i] = null; } else { arr[i] = { name: inp.value.trim(), color: (arr[i] && arr[i].color) || 'Blue' }; }
      save();
    });
    b.querySelectorAll('[data-sw]').forEach((w) => bindSwatches(w, (c) => {
      const i = +w.dataset.sw; const arr = S.presets.pages[page];
      if (!arr[i]) arr[i] = { name: `Marker ${i + 1}`, color: c }; else arr[i].color = c;
      save(); draw(b);
    }));
    const act = (k) => b.querySelector(`[data-act-p="${k}"]`);
    act('addpage').onclick = () => { S.presets.pages.push([]); page = S.presets.pages.length - 1; save(); draw(b); };
    if (act('delpage')) act('delpage').onclick = () => { S.presets.pages.splice(page, 1); page = 0; save(); draw(b); };
    act('reset').onclick = () => { if (confirm('Ripristinare i pulsanti predefiniti?')) { S.presets = JSON.parse(JSON.stringify(DEFAULT_PRESETS)); page = 0; save(); draw(b); } };
  };
  openSheet('Pulsanti marker', '', (b) => { draw(b); return () => render(); });
}
function openSettings() {
  const st = S.settings;
  openSheet('Impostazioni', `
    <div class="lbl" style="margin-top:0">Nuove sessioni</div>
    <div class="grid2"><div class="field"><label>Frame rate</label><select id="sfps">${FPS_LIST.map((f) => `<option ${f === st.fps ? 'selected' : ''}>${f}</option>`).join('')}</select></div>
    <div class="field"><label>Risoluzione</label><select id="sres">${RES_LIST.map((r) => `<option ${r === st.resolution ? 'selected' : ''}>${r}</option>`).join('')}</select></div></div>
    <div class="field"><label>Modalità timecode</label><select id="smode">${Object.entries(MODES).map(([k, v]) => `<option value="${k}" ${k === st.mode ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    <div class="field"><label>Start TC timeline (export)</label><input id="sstart" class="mono" value="${esc(st.startTC)}"></div>
    <label class="row card" style="padding:12px"><span style="flex:1">Suono alla pressione</span><input type="checkbox" id="ssound" ${st.sound ? 'checked' : ''} style="width:22px;height:22px"></label>
    <div class="lbl">Pulsanti</div><button class="btn" id="spre">Modifica pulsanti marker</button>
    <div class="lbl">Dati</div>
    <div class="grid2"><button class="btn" id="sbak">Backup completo</button><button class="btn" id="simp">Importa…</button></div>
    <input type="file" id="sfile" accept=".json,application/json" hidden>
    <p class="tiny muted" style="margin-top:16px">CueTap salva tutto solo su questo dispositivo. Fai un backup dopo ogni ripresa importante.</p>`, (b) => {
    $('#sfps', b).onchange = (e) => { st.fps = e.target.value; save(); };
    $('#sres', b).onchange = (e) => { st.resolution = e.target.value; save(); };
    $('#smode', b).onchange = (e) => { st.mode = e.target.value; save(); };
    $('#sstart', b).onchange = (e) => { if (TC.tcToFrames(e.target.value, '25') == null) { toast('TC non valido'); e.target.value = st.startTC; } else { st.startTC = e.target.value; exportOpts.start = null; save(); } };
    $('#ssound', b).onchange = (e) => { st.sound = e.target.checked; save(); };
    $('#spre', b).onclick = () => { closeSheet(); setTimeout(openPresets, 260); };
    $('#sbak', b).onclick = () => deliver(`cuetap_backup_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'cuetap', v: 1, all: S }, null, 2), 'application/json');
    $('#simp', b).onclick = () => $('#sfile', b).click();
    $('#sfile', b).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const d = JSON.parse(await f.text()); if (d.app !== 'cuetap') throw 0;
        const incoming = d.session ? [d.session] : d.all.sessions;
        let added = 0, updated = 0;
        incoming.forEach((x) => { const i = S.sessions.findIndex((y) => y.id === x.id); if (i >= 0) { S.sessions[i] = x; updated++; } else { S.sessions.unshift(x); added++; } });
        if (d.all && d.all.presets && confirm('Importare anche i pulsanti marker dal backup?')) S.presets = d.all.presets;
        save(); closeSheet(); render(); toast(`Importate ${added} nuove, ${updated} aggiornate`);
      } catch { toast('File non valido'); }
    };
  });
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const a = t.dataset.act, s = cur();
  switch (a) {
    case 'close-sheet': closeSheet(); break;
    case 'settings': openSettings(); break;
    case 'presets': openPresets(); break;
    case 'new': {
      const d = new Date();
      const n = await askText('Nuova sessione', `Ripresa ${d.toLocaleDateString('it-IT')} ${d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`);
      if (n) { const ns = newSession(n); view = { name: 'session', sid: ns.id, tab: 'rec' }; render(); if (ns.clock.mode === 'jam') setTimeout(() => openSync(ns), 300); }
      break;
    }
    case 'open': view = { name: 'session', sid: t.dataset.id, tab: 'rec' }; render(); break;
    case 'home': view = { name: 'home' }; render(); break;
    case 'tab': view.tab = t.dataset.tab; renderSession(); break;
    case 'rename': {
      const n = await askText('Rinomina sessione', s.name); if (n) { s.name = n; save(); renderSession(); }
      if (n === null) {} break;
    }
    case 'sync': openSync(s); break;
    case 'clap': clap.want && clap.ctl ? clapOff() : clapOn(); break;
    case 'clap-opts': openClap(); break;
    case 'slate': openSlate(s); break;
    case 'rec': toggleRec(s); break;
    case 'undo': {
      const m = [...s.markers].sort((a, b) => b.created - a.created)[0]; if (!m) break;
      s.markers = s.markers.filter((x) => x !== m); save(); renderSession(); toast(`Rimosso <b>${esc(m.name)}</b>`, [{ label: 'Ripristina', fn: () => { s.markers.push(m); save(); renderSession(); } }]);
      break;
    }
    case 'note-last': { const m = [...s.markers].sort((a, b) => b.created - a.created)[0]; if (m) editMarker(s, m); break; }
    case 'pick-tl': pickTimeline(s); break;
    case 'edit-marker': editMarker(s, s.markers.find((m) => m.id === t.dataset.id)); break;
    case 'add-marker': editMarker(s, { id: uid(), tc: nowF(s), name: 'Marker', color: 'Blue', note: '', clipId: null, created: Date.now() }, true); break;
    case 'activate-tl': s.activeTimelineId = t.dataset.id; save(); renderSession(); break;
    case 'add-tl': { const n = await askText('Nuova timeline', `Timeline ${s.timelines.length + 1}`); if (n) { s.timelines.push({ id: uid(), name: n }); save(); renderSession(); } break; }
    case 'tl-menu': {
      const tl = s.timelines.find((x) => x.id === t.dataset.id);
      openSheet(tl.name, `<button class="btn" id="tren">Rinomina</button>${s.timelines.length > 1 ? '<button class="btn danger" id="tdel" style="margin-top:10px">Elimina timeline (le clip passano alla prima)</button>' : ''}`, (b) => {
        $('#tren', b).onclick = async () => { const n = await askText('Rinomina timeline', tl.name); if (n) { tl.name = n; save(); renderSession(); } };
        if ($('#tdel', b)) $('#tdel', b).onclick = () => {
          s.timelines = s.timelines.filter((x) => x !== tl); const f = s.timelines[0].id;
          s.clips.forEach((c) => { if (c.timelineId === tl.id) c.timelineId = f; }); if (s.activeTimelineId === tl.id) s.activeTimelineId = f;
          save(); closeSheet(); renderSession();
        };
      });
      break;
    }
  }
});
// session delete via long-press on home card
let lp;
document.addEventListener('pointerdown', (e) => {
  const c = e.target.closest('[data-act="open"]'); if (!c) return;
  lp = setTimeout(() => {
    const s = S.sessions.find((x) => x.id === c.dataset.id);
    openSheet(s.name, `<button class="btn" id="dup">Duplica (stessi pulsanti, vuota)</button><button class="btn danger" id="del" style="margin-top:10px">Elimina sessione</button>`, (b) => {
      $('#del', b).onclick = () => { if (confirm(`Eliminare "${s.name}" con ${s.markers.length} marker? Non si può annullare.`)) { S.sessions = S.sessions.filter((x) => x !== s); save(); closeSheet(); render(); } };
      $('#dup', b).onclick = () => { const n = newSession(s.name + ' (2)'); n.fps = s.fps; n.resolution = s.resolution; save(); closeSheet(); render(); };
    });
    c.dataset.lp = '1';
  }, 550);
});
['pointerup', 'pointercancel', 'pointermove'].forEach((ev) => document.addEventListener(ev, (e) => { if (ev !== 'pointermove' || Math.abs(e.movementY) > 4) clearTimeout(lp); }));
document.addEventListener('click', (e) => { const c = e.target.closest('[data-lp="1"]'); if (c) { delete c.dataset.lp; e.stopImmediatePropagation(); } }, true);
document.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-act="open"],.mk')) e.preventDefault(); });

if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
render();
})();
