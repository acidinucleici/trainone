'use strict';

/* ============================================================
   TrainOne – PWA per sessioni di allenamento configurabili via JSON
   ============================================================ */

const LS_CONFIG = 'trainone.config.v1';
const LS_STATE = 'trainone.state.v1';
const EXAMPLE_URL = 'esempio.json';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let rawConfigText = '';   // JSON così come scritto dall'utente
let config = null;        // configurazione normalizzata
let currentSession = null;
let player = null;        // stato del player in corso
let tickHandle = null;
let wakeLock = null;
let updatePending = false;  // aggiornamento da applicare a fine allenamento
const APP_VERSION = '11';
let lastAutoAdvance = 0;   // per non avanzare due volte se si tocca "Salta" mentre il timer scade

function applyConfigText(text) {
  const c = parseConfigText(text); // lancia se non valido
  config = c;
  rawConfigText = text;
  localStorage.setItem(LS_CONFIG, text);
}

async function fetchText(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/** Link al video: URL esplicito ("video") o ricerca YouTube generata dal nome. */
function videoUrl(e) {
  if (/^https?:\/\//i.test(e.video)) return e.video;
  const q = e.videoQuery || [e.name, config.settings.videoSuffix].filter(Boolean).join(' ');
  return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q);
}

function videoLink(e, cls) {
  return `<a class="${cls}" href="${esc(videoUrl(e))}" target="_blank" rel="noopener">▶ Video</a>`;
}

/* ---------------- Navigazione viste ---------------- */

function show(view) {
  if (view === 'home' && updatePending && !player) { location.reload(); return; }
  document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));
  $('#view-' + view).classList.remove('hidden');
  if (view === 'home') renderHome();
}

function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._h);
  toast._h = setTimeout(() => t.classList.add('hidden'), ms);
}

/* ---------------- Home ---------------- */

function renderHome() {
  const list = $('#session-list');
  list.innerHTML = config.sessions.map((s) => {
    const steps = buildSteps(s);
    const nEx = allExercises(s).length;
    const nc = s.exercises.filter((e) => e.type === 'circuit').length;
    return `<button class="card session-card" data-session="${esc(s.id)}">
      <div class="card-main">
        <h3>${esc(s.name)}</h3>
        ${s.description ? `<p>${esc(s.description)}</p>` : ''}
        <div class="chips">
          <span class="chip">${nEx} esercizi</span>
          <span class="chip">~${fmtDuration(estimateSeconds(steps))}</span>
          ${nc ? `<span class="chip circ">${nc === 1 ? 'Circuito' : `${nc} circuiti`}</span>` : ''}
        </div>
      </div>
      <span class="go" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></span>
    </button>`;
  }).join('');

  const saved = loadState();
  const box = $('#resume-box');
  const sess = saved && config.sessions.find((s) => s.id === saved.sessionId);
  if (sess) {
    const tot = buildSteps(sess).length;
    box.innerHTML = `<button class="card resume" id="btn-resume">
      <span class="eyebrow">Allenamento in corso</span>
      <h3>${esc(sess.name)}</h3>
      <div class="mini-progress"><i style="width:${Math.round((saved.index / tot) * 100)}%"></i></div>
      <p>Passo ${saved.index + 1} di ${tot} · tocca per riprendere</p></button>`;
    $('#btn-resume').onclick = () => { unlockAudio(); startPlayer(sess, saved); };
  } else {
    box.innerHTML = '';
  }

  $('#today').textContent = new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  $('#app-version').textContent = `TrainOne v${APP_VERSION}${NATIVE ? ` · app ${IS_ANDROID ? 'Android' : 'iPhone'} ${window.TrainOneNative?.version || ''}` : ''}`;
  const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  $('#install-hint').classList.toggle('hidden', !!standalone || NATIVE);
  if (NATIVE) $('#offline-status').classList.remove('hidden');
}

function openDetail(session) {
  currentSession = session;
  const steps = buildSteps(session);
  const exs = allExercises(session);
  const totalSets = steps.filter((st) => st.kind === 'exercise').length;
  $('#detail-title').textContent = session.name;
  $('#detail-desc').textContent = session.description;
  $('#detail-stats').innerHTML = `
    <div class="stat"><b>${exs.length}</b><span>esercizi</span></div>
    <div class="stat"><b>${totalSets}</b><span>serie</span></div>
    <div class="stat"><b>~${fmtDuration(estimateSeconds(steps))}</b><span>durata</span></div>`;
  const item = (e) => e.type === 'rest'
    ? `<li class="rest-item"><b>⏸ ${esc(e.name)}</b><span>${fmtTime(e.duration)}</span></li>`
    : `<li class="ex-item"><div><b>${esc(e.name)}</b><span>${esc(exSummary(e))}</span></div>${videoLink(e, 'yt-chip')}</li>`;
  $('#detail-list').innerHTML = session.exercises.map((e) => e.type === 'circuit'
    ? `<li class="circuit-item"><div class="circuit-head"><b>🔁 ${esc(e.name)}</b><span>${esc(circuitSummary(e))}</span>
        ${e.description ? `<p>${esc(e.description)}</p>` : ''}</div>
        <ul class="ex-list">${e.exercises.map(item).join('')}</ul></li>`
    : item(e)).join('');
  show('detail');
}

/* ---------------- Audio / feedback ----------------
   Su iPhone:
   - l'AudioContext si sblocca solo dentro un tocco dell'utente;
   - dopo blocco schermo, notifiche o chiamate passa a "interrupted"/"suspended"
     e va riattivato (meglio se dentro un tocco);
   - con l'interruttore silenzioso Web Audio è muto, a meno di impostare
     navigator.audioSession.type = 'playback' (iOS 17+).
*/

const LS_SILENT = 'trainone.soundInSilent';
let audioCtx = null;
let audioOut = null;

const silentModeOn = () => localStorage.getItem(LS_SILENT) === '1';

function applyAudioSession() {
  if (NATIVE) return; // nell'app nativa la sessione audio la gestisce iOS (suona anche in silenzioso)
  try {
    if (navigator.audioSession) navigator.audioSession.type = silentModeOn() ? 'playback' : 'auto';
  } catch (_) { /* non supportato */ }
}

function unlockAudio() {
  try {
    applyAudioSession();
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
      // compressore: suoni più forti e uniformi senza distorcere
      audioOut = audioCtx.createDynamicsCompressor();
      audioOut.connect(audioCtx.destination);
      audioCtx.onstatechange = updateAudioWarning;
    }
    if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
    // un buffer muto completa lo sblocco su iOS
    const src = audioCtx.createBufferSource();
    src.buffer = audioCtx.createBuffer(1, 1, 22050);
    src.connect(audioCtx.destination);
    src.start(0);
  } catch (_) { /* audio non disponibile */ }
  updateAudioWarning();
}

function tone(freq, start, dur, vol) {
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.type = 'square';
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(vol, start + 0.012);
  g.gain.setValueAtTime(vol, start + Math.max(0.02, dur - 0.05));
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g).connect(audioOut);
  o.start(start);
  o.stop(start + dur + 0.03);
}

/** Suona una sequenza [[frequenza, ritardo, durata], …]; riattiva l'audio se serve. */
function playPattern(notes, force = false) {
  if (!force && !config.settings.beeps) return;
  if (!audioCtx) return;
  const requested = Date.now();
  const play = () => {
    if (Date.now() - requested > 1500) return; // troppo in ritardo: meglio non suonare a sproposito
    const t0 = audioCtx.currentTime + 0.04;   // piccolo margine: iOS scarta i suoni "nel passato"
    notes.forEach(([f, off, d]) => tone(f, t0 + off, d, 0.3));
  };
  try {
    if (audioCtx.state === 'running') play();
    else audioCtx.resume().then(() => { if (audioCtx.state === 'running') play(); }).catch(() => {});
  } catch (_) { /* ignora */ }
}

function beepTick() {
  playPattern([[880, 0, 0.16]]);
  nativeCall('haptic', { style: 'light' });
}

function finalBeep() {
  playPattern([[988, 0, 0.18], [988, 0.24, 0.18], [1319, 0.48, 0.5]]);
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  nativeCall('haptic', { style: 'success' });
  flashScreen();
}

/** Lampo a schermo intero: si nota anche se il suono non si sente. */
function flashScreen() {
  const f = $('#flash');
  f.classList.remove('on');
  void f.offsetWidth;
  f.classList.add('on');
}

/** Avviso nel player quando iOS ha messo in pausa l'audio. */
function updateAudioWarning() {
  const el = $('#audio-warn');
  if (!el) return;
  const show = !!player && config.settings.beeps && (!audioCtx || audioCtx.state !== 'running');
  el.classList.toggle('hidden', !show);
}

function testSound() {
  unlockAudio();
  playPattern([[880, 0, 0.16], [880, 0.5, 0.16], [880, 1, 0.16], [988, 1.5, 0.18], [988, 1.74, 0.18], [1319, 1.98, 0.5]], true);
}

function renderSoundBox() {
  if (NATIVE) {
    $('#opt-silent-row').classList.add('hidden');
    $('#sound-note').textContent = IS_ANDROID
      ? 'App Android: i bip seguono il volume multimediale. A schermo bloccato arriva una notifica a fine recupero.'
      : 'App iPhone: i bip suonano anche con l\'interruttore silenzioso, senza fermare la musica. '
        + 'A schermo bloccato arriva una notifica a fine recupero.';
    return;
  }
  const hasSession = !!navigator.audioSession;
  $('#opt-silent-row').classList.toggle('hidden', !hasSession);
  $('#opt-silent').checked = silentModeOn();
  $('#sound-note').textContent = hasSession
    ? (silentModeOn()
      ? 'I bip suonano anche in silenzioso. Può mettere in pausa la musica di altre app.'
      : 'Con l\'interruttore silenzioso attivo i bip non si sentono.')
    : 'Con l\'interruttore silenzioso attivo i bip non si sentono: tienilo spento durante l\'allenamento.';
}

async function requestWakeLock() {
  if (nativeCall('keepAwake', { on: true })) return;
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch (_) { /* non supportato */ }
}
function releaseWakeLock() {
  nativeCall('keepAwake', { on: false });
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}

/* ---------------- Player ---------------- */

function saveState() {
  if (!player) return;
  localStorage.setItem(LS_STATE, JSON.stringify({
    sessionId: player.session.id,
    index: player.index,
    startedAt: player.startedAt,
    timer: player.timer,
  }));
  syncNativeTimer();
}

/** App nativa: programma la notifica di fine timer (arriva anche a schermo bloccato). */
let nativeTimerAt = null;
function syncNativeTimer() {
  if (!NATIVE) return;
  const t = player && player.timer;
  const at = t && t.paused === null && t.endsAt && !t.done ? t.endsAt : null;
  if (at === nativeTimerAt) return;
  nativeTimerAt = at;
  if (!at) { nativeCall('cancelTimer'); return; }
  const step = player.steps[player.index];
  let title = 'Tempo scaduto';
  let body = step.kind === 'exercise' ? step.ex.name : '';
  if (step.kind === 'rest') {
    title = 'Recupero finito';
    const n = nextExerciseStep(player.index);
    if (n) body = `Ora: ${n.ex.name}${stepShort(n) ? ` – ${stepShort(n)}` : ''}`;
  }
  nativeCall('scheduleTimer', { at, title, body });
}
function loadState() {
  try { return JSON.parse(localStorage.getItem(LS_STATE)); } catch (_) { return null; }
}
function clearState() { localStorage.removeItem(LS_STATE); }

function startPlayer(session, resume) {
  const steps = buildSteps(session);
  player = {
    session,
    steps,
    index: 0,
    startedAt: Date.now(),
    timer: null,
  };
  if (resume && resume.index < steps.length) {
    player.index = resume.index;
    player.startedAt = resume.startedAt || Date.now();
    player.timer = resume.timer || null;
    renderStep(0);
    if (!player.timer) enterStep();
  } else {
    enterStep();
    renderStep(0);
  }
  show('player');
  requestWakeLock();
  clearInterval(tickHandle);
  tickHandle = setInterval(tick, 200);
  tick();
}

/** Prepara il timer dello step corrente. */
function enterStep() {
  const step = player.steps[player.index];
  if (step.kind === 'rest') {
    // il recupero parte automaticamente
    player.timer = { total: step.duration, endsAt: Date.now() + step.duration * 1000, paused: null, lastBeep: null, done: false };
  } else if (step.ex.duration) {
    // esercizio a tempo: si avvia col pulsante; nei circuiti parte da solo (tranne il primo esercizio)
    const c = step.circuit;
    const auto = c && c.autoStart && !(c.round === 1 && c.pos === 1);
    player.timer = { total: step.ex.duration, endsAt: auto ? Date.now() + step.ex.duration * 1000 : null,
      paused: auto ? null : step.ex.duration, lastBeep: null, done: false };
  } else {
    player.timer = null;
  }
  saveState();
}

function remaining() {
  const t = player.timer;
  if (!t) return 0;
  if (t.paused !== null) return t.paused;
  return Math.max(0, (t.endsAt - Date.now()) / 1000);
}

function go(delta) {
  if (!player) return;
  const next = player.index + delta;
  if (next < 0) return;
  if (next >= player.steps.length) return finishSession();
  player.index = next;
  enterStep();
  renderStep(delta);
  tick();
}

function finishSession() {
  const elapsed = (Date.now() - player.startedAt) / 1000;
  const sets = player.steps.filter((s) => s.kind === 'exercise').length;
  $('#done-summary').textContent = player.session.name;
  $('#done-stats').innerHTML = `
    <div class="stat"><b>${fmtTime(elapsed)}</b><span>tempo</span></div>
    <div class="stat"><b>${sets}</b><span>serie</span></div>
    <div class="stat"><b>${allExercises(player.session).length}</b><span>esercizi</span></div>`;
  stopPlayer();
  finalBeep();
  show('done');
}

function stopPlayer() {
  clearInterval(tickHandle);
  tickHandle = null;
  player = null;
  clearState();
  releaseWakeLock();
  nativeTimerAt = null;
  nativeCall('cancelTimer');
}

function ringSvg(cls) {
  const r = 90, c = 2 * Math.PI * r;
  return `<div class="ring ${cls}" id="ring">
    <svg viewBox="0 0 200 200"><circle class="bg" cx="100" cy="100" r="${r}"/>
    <circle class="fg" id="ring-fg" cx="100" cy="100" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="0"/></svg>
    <div class="time" id="ring-time"></div></div>`;
}

function nextExerciseStep(from) {
  for (let i = from + 1; i < player.steps.length; i++) {
    if (player.steps[i].kind === 'exercise') return player.steps[i];
  }
  return null;
}

function renderStep(delta) {
  const { steps, index } = player;
  const step = steps[index];
  const stage = $('#stage');

  $('#progress-bar').style.width = `${(index / steps.length) * 100}%`;
  $('#progress-label').textContent = `${index + 1} / ${steps.length}`;
  $('#btn-prev').disabled = index === 0;
  $('#btn-next').textContent = index === steps.length - 1 ? 'Fine ✓' : (step.kind === 'rest' ? 'Salta ›' : 'Avanti ›');

  $('#view-player').dataset.phase = step.kind === 'rest' ? 'rest' : (step.circuit ? 'circ' : 'work');
  if (step.kind === 'rest') {
    stage.className = 'stage rest-stage';
    stage.innerHTML = `
      <span class="tag rest">${esc(step.title)}</span>
      <div class="timer">${ringSvg('rest')}
        <div class="timer-ctrls">
          <button class="btn" data-t="-15">−15s</button>
          <button class="btn" data-t="pause" id="btn-pause">Pausa</button>
          <button class="btn" data-t="+15">+15s</button>
        </div>
      </div>
      ${step.description ? `<div class="ex-desc" style="text-align:center">${esc(step.description)}</div>` : ''}`;
  } else {
    const e = step.ex;
    stage.className = 'stage';
    const target = e.duration
      ? ''
      : (e.reps ? `<div class="ex-target">${esc(e.reps)} <small>ripetizioni</small></div>` : '');
    const extra = [e.weight && `Carico: ${esc(e.weight)}`, e.notes && esc(e.notes)].filter(Boolean).join(' · ');
    stage.innerHTML = `
      ${step.circuit ? `<span class="circuit-name">🔁 ${esc(step.circuit.name)}</span>` : ''}
      <span class="tag${step.circuit ? ' circ' : ''}">${stepLabel(step)}</span>
      <div class="ex-name">${esc(e.name)}</div>
      ${target}
      ${extra ? `<div class="ex-extra">${extra}</div>` : ''}
      ${e.duration ? `<div class="timer">${ringSvg('work')}
        <div class="timer-ctrls">
          <button class="btn" data-t="reset">↺</button>
          <button class="btn primary" data-t="pause" id="btn-pause">Avvia</button>
        </div></div>` : ''}
      ${e.description ? `<div class="ex-desc">${esc(e.description)}</div>` : ''}
      ${e.image ? `<img class="ex-img" src="${esc(e.image)}" alt="" onerror="this.remove()">` : ''}
      <a class="yt-btn" href="${esc(videoUrl(e))}" target="_blank" rel="noopener">▶ Guarda come si fa su YouTube</a>`;
  }

  // anteprima del prossimo
  const nxt = nextExerciseStep(index);
  $('#next-up').innerHTML = nxt
    ? `<span class="next-label">Dopo</span><b>${esc(nxt.ex.name)}</b>${stepShort(nxt) ? `<span>${stepShort(nxt)}</span>` : ''}`
    : (index < steps.length - 1 ? '' : '<span class="next-label">Ultimo passo</span><b>Forza! 💪</b>');

  if (delta) {
    stage.style.setProperty('--dir', delta > 0 ? '24px' : '-24px');
    stage.classList.remove('anim'); void stage.offsetWidth; stage.classList.add('anim');
  }
  stage.scrollTop = 0;
}

function onTimerControl(action) {
  const t = player && player.timer;
  if (!t) return;
  unlockAudio();
  const rem = remaining();
  if (action === 'pause') {
    if (t.done) { // esercizio a tempo concluso: riparte
      t.done = false; t.lastBeep = null; t.paused = null; t.endsAt = Date.now() + t.total * 1000;
    } else if (t.paused !== null) {
      t.endsAt = Date.now() + t.paused * 1000; t.paused = null;
    } else {
      t.paused = rem;
    }
  } else if (action === 'reset') {
    t.paused = t.total; t.endsAt = null; t.done = false; t.lastBeep = null;
  } else {
    const d = Number(action);
    const nr = Math.max(1, rem + d);
    t.total = Math.max(t.total, nr);
    if (t.paused !== null) t.paused = nr; else t.endsAt = Date.now() + nr * 1000;
    t.lastBeep = null;
  }
  saveState();
  tick();
}

function tick() {
  if (!player) return;
  updateAudioWarning();
  $('#elapsed').textContent = fmtTime((Date.now() - player.startedAt) / 1000);
  const t = player.timer;
  if (!t) return;
  const step = player.steps[player.index];
  const rem = remaining();
  const secs = Math.ceil(rem);

  const timeEl = $('#ring-time');
  if (timeEl) {
    timeEl.textContent = fmtTime(rem);
    const fg = $('#ring-fg');
    const c = 2 * Math.PI * 90;
    fg.style.strokeDashoffset = String(c * (1 - rem / t.total));
    $('#ring').classList.toggle('ending', rem > 0 && rem <= 3 && t.paused === null);
    const pb = $('#btn-pause');
    if (pb) pb.textContent = t.done ? 'Ripeti' : (t.paused !== null ? (step.kind === 'exercise' && t.paused === t.total ? 'Avvia' : 'Riprendi') : 'Pausa');
  }

  if (t.paused !== null || t.done) return;

  // bip di countdown 3-2-1
  if (secs >= 1 && secs <= 3 && t.lastBeep !== secs) {
    t.lastBeep = secs;
    beepTick();
  }

  if (rem <= 0) {
    t.done = true;
    finalBeep();
    if (config.settings.autoAdvance) {
      if (step.kind === 'rest') { lastAutoAdvance = Date.now(); go(1); return; }
      if (step.kind === 'exercise') { setTimeout(() => { if (player && player.steps[player.index] === step) { lastAutoAdvance = Date.now(); go(1); } }, 900); }
    }
    saveState();
    tick();
  }
}

/* ---------------- Editor JSON ---------------- */

function openEditor() {
  renderSoundBox();
  renderUpdate();
  $('#json-input').value = rawConfigText;
  $('#json-error').classList.add('hidden');
  show('editor');
}

function showJsonError(msg) {
  const el = $('#json-error');
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}

function saveEditor(text) {
  try {
    applyConfigText(text);
    showJsonError('');
    clearState();
    toast('Configurazione salvata ✓');
    show('home');
  } catch (e) {
    showJsonError(e.message);
  }
}

async function exportConfig() {
  const text = rawConfigText;
  if (nativeCall('share', { text, filename: 'trainone.json' })) return;
  const file = new File([text], 'trainone.json', { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'TrainOne' });
      return;
    }
  } catch (e) {
    if (e.name === 'AbortError') return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = 'trainone.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------------- Eventi ---------------- */

function bindEvents() {
  document.addEventListener('click', (ev) => {
    const go_ = ev.target.closest('[data-go]');
    if (go_) { show(go_.dataset.go); return; }
    const card = ev.target.closest('[data-session]');
    if (card) { openDetail(config.sessions.find((s) => s.id === card.dataset.session)); return; }
    const tc = ev.target.closest('[data-t]');
    if (tc) { onTimerControl(tc.dataset.t); }
  });

  $('#btn-edit').onclick = openEditor;
  $('#btn-start').onclick = () => { unlockAudio(); clearState(); startPlayer(currentSession); };
  $('#btn-prev').onclick = () => { unlockAudio(); go(-1); };
  $('#btn-next').onclick = () => {
    unlockAudio();
    // il timer è appena scaduto e l'app è già passata avanti da sola: questo tocco era per lo step precedente
    if (Date.now() - lastAutoAdvance < 700) return;
    go(1);
  };
  $('#btn-quit').onclick = () => {
    if (confirm('Interrompere l\'allenamento?')) { stopPlayer(); show('home'); }
  };

  // swipe orizzontale sul player
  let sx = 0, sy = 0;
  const stage = $('#stage');
  stage.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) { unlockAudio(); go(dx < 0 ? 1 : -1); }
  }, { passive: true });

  // editor
  $('#btn-save').onclick = () => saveEditor($('#json-input').value);
  $('#btn-format').onclick = () => {
    try {
      $('#json-input').value = JSON.stringify(JSON.parse($('#json-input').value), null, 2);
      showJsonError('');
    } catch (e) { showJsonError('JSON non valido: ' + e.message); }
  };
  $('#file-input').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const text = await f.text();
    $('#json-input').value = text;
    e.target.value = '';
    saveEditor(text);
  };
  $('#btn-url').onclick = async () => {
    const url = prompt('URL del file JSON:');
    if (!url) return;
    try {
      const text = await fetchText(url);
      $('#json-input').value = text;
      saveEditor(text);
    } catch (e) { showJsonError('Impossibile caricare: ' + e.message); }
  };
  $('#btn-export').onclick = exportConfig;
  $('#btn-reset').onclick = async () => {
    if (!confirm('Sostituire la configurazione con l\'esempio?')) return;
    try {
      const text = await fetchText(EXAMPLE_URL);
      $('#json-input').value = text;
      saveEditor(text);
    } catch (e) { showJsonError('Impossibile caricare l\'esempio: ' + e.message); }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !player) checkNativeUpdate(false);
    if (document.visibilityState === 'visible' && player) {
      requestWakeLock();
      if (audioCtx && audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
      tick();
    }
  });

  // ogni tocco riattiva l'audio se iOS l'ha messo in pausa (blocco schermo, notifiche, chiamate)
  const wake = () => { if (!audioCtx || audioCtx.state !== 'running') unlockAudio(); };
  document.addEventListener('touchend', wake, { capture: true, passive: true });
  document.addEventListener('click', wake, { capture: true });

  $('#audio-warn').onclick = () => { unlockAudio(); toast('Audio riattivato'); };
  $('#btn-check-update').onclick = () => checkNativeUpdate(true);
  $('#btn-test-sound').onclick = testSound;
  $('#opt-silent').onchange = (e) => {
    localStorage.setItem(LS_SILENT, e.target.checked ? '1' : '0');
    applyAudioSession();
    renderSoundBox();
  };
}

/* ---------------- Importazione dall'app nativa ----------------
   Chiamata quando si apre un file .json con "Apri in TrainOne"
   o un link trainone://load?url=… */
window.trainoneImport = (text) => {
  try {
    applyConfigText(text);
    clearState();
    if (!player) show('home');
    toast('Configurazione caricata ✓');
  } catch (e) {
    alert('Configurazione non valida:\n' + e.message);
  }
};

window.trainoneImportURL = async (url) => {
  try {
    window.trainoneImport(await fetchText(url));
  } catch (e) {
    alert('Impossibile caricare la configurazione:\n' + e.message);
  }
};

/* ---------------- Aggiornamenti dell'app nativa ----------------
   L'app iPhone/Android chiede a GitHub qual è l'ultima build pubblicata
   (release ios-native-latest / android-latest, titolo "… (build N)")
   e la confronta con la propria. Controllo all'avvio e al ritorno nell'app,
   al massimo ogni 6 ore; "Controlla aggiornamenti" lo forza. */
const UPDATE_API = 'https://api.github.com/repos/acidinucleici/trainone/releases/tags/';
const LS_UPDATE = 'trainone.update.v1';
const UPDATE_EVERY = 6 * 3600 * 1000;

function myBuild() { return Number(window.TrainOneNative?.build || 0); }
function loadUpdate() { try { return JSON.parse(localStorage.getItem(LS_UPDATE)) || {}; } catch (_) { return {}; } }

async function checkNativeUpdate(force) {
  if (!NATIVE || !myBuild()) return;
  const saved = loadUpdate();
  if (!force && saved.checkedAt && Date.now() - saved.checkedAt < UPDATE_EVERY) { renderUpdate(); return; }
  try {
    const tag = IS_ANDROID ? 'android-latest' : 'ios-native-latest';
    const res = await fetch(UPDATE_API + tag, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const rel = await res.json();
    const m = /\(build (\d+)\)/.exec(rel.name || '');
    const asset = (rel.assets || []).find((a) => /\.(apk|ipa)$/i.test(a.name));
    localStorage.setItem(LS_UPDATE, JSON.stringify({
      checkedAt: Date.now(),
      latest: m ? Number(m[1]) : 0,
      url: asset ? asset.browser_download_url : rel.html_url,
      date: rel.published_at || '',
      dismissed: saved.dismissed || 0,
    }));
    if (force) toast(m && Number(m[1]) > myBuild() ? 'Nuova versione disponibile' : 'Hai già l\'ultima versione ✓');
  } catch (e) {
    if (force) toast('Impossibile controllare gli aggiornamenti (serve la rete)');
  }
  renderUpdate();
}

function renderUpdate() {
  if (!NATIVE || !myBuild()) return;
  const u = loadUpdate();
  const me = myBuild();
  const newer = u.latest > me;
  const box = $('#update-box');
  if (box) {
    box.innerHTML = newer && u.dismissed !== u.latest ? `<div class="card update">
      <span class="eyebrow">Aggiornamento disponibile</span>
      <h3>TrainOne build ${u.latest}</h3>
      <p>${IS_ANDROID
        ? `Hai la build ${me}. Scarica il nuovo APK e installalo sopra quello attuale: programmi e dati restano.`
        : `Hai la build ${me}. Scarica TrainOne.ipa e reinstallalo con iloader dal computer: programmi e dati restano.`}</p>
      <div class="update-actions">
        <a class="btn primary" href="${esc(u.url)}" target="_blank" rel="noopener">${IS_ANDROID ? 'Scarica aggiornamento' : 'Scarica TrainOne.ipa'}</a>
        <button class="btn" id="btn-update-later">Più tardi</button>
      </div></div>` : '';
    const later = $('#btn-update-later');
    if (later) later.onclick = () => { localStorage.setItem(LS_UPDATE, JSON.stringify(Object.assign(loadUpdate(), { dismissed: u.latest }))); renderUpdate(); };
  }
  const panel = $('#update-panel');
  if (panel) {
    panel.classList.remove('hidden');
    const when = u.checkedAt ? new Date(u.checkedAt).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'mai';
    $('#update-status').textContent = `Installata: build ${me}` +
      (u.latest ? ` · ultima pubblicata: build ${u.latest}${newer ? ' (da aggiornare)' : ' ✓'}` : '') + ` · ultimo controllo: ${when}`;
  }
}

/* ---------------- Avvio ---------------- */

async function boot() {
  bindEvents();

  const stored = localStorage.getItem(LS_CONFIG);
  if (stored) {
    try { applyConfigText(stored); } catch (_) { /* config salvata corrotta: si ricarica l'esempio */ }
  }

  // ?config=URL carica una configurazione remota
  const params = new URLSearchParams(location.search);
  const remote = params.get('config');
  if (remote) {
    try {
      applyConfigText(await fetchText(remote));
      clearState();
      toast('Configurazione caricata dal link ✓');
    } catch (e) {
      alert('Errore nel caricare la configurazione dal link:\n' + e.message);
    }
    history.replaceState(null, '', location.pathname);
  }

  if (!config) {
    try {
      applyConfigText(await fetchText(EXAMPLE_URL));
    } catch (e) {
      config = { settings: { autoAdvance: true, beeps: true, defaultRest: 60 }, sessions: [] };
      rawConfigText = '{\n  "sessions": []\n}';
    }
  }

  show('home');
  checkNativeUpdate(false);

  // usato dai test automatici dell'app nativa: avvia la prima sessione e va al primo recupero
  if (location.hash === '#demo-player' && config.sessions[0]) {
    history.replaceState(null, '', location.pathname);
    startPlayer(config.sessions[0]);
    go(1);
  }

  const pending = sessionStorage.getItem('trainone.pendingImport');
  if (pending) {
    sessionStorage.removeItem('trainone.pendingImport');
    window.trainoneImport(pending);
  }

  if (!NATIVE && 'serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then((reg) => {
      // su iPhone l'app installata resta sospesa a lungo: controlla gli aggiornamenti a ogni ritorno
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch(() => {});
    navigator.serviceWorker.ready.then(() => $('#offline-status').classList.remove('hidden'));
    // nuova versione installata: ricarica subito (o appena finito l'allenamento)
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      if (!player) location.reload();
      else updatePending = true;
    });
  }
}

boot();
