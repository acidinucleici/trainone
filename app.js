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

/* ---------------- Configurazione ---------------- */

function num(v) {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

function slug(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sessione';
}

function normalizeConfig(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Il JSON deve essere un oggetto.');
  const sessionsRaw = Array.isArray(raw) ? raw : raw.sessions;
  if (!Array.isArray(sessionsRaw) || sessionsRaw.length === 0) {
    throw new Error('Manca l\'array "sessions" (almeno una sessione).');
  }
  const s0 = raw.settings || {};
  const settings = {
    autoAdvance: s0.autoAdvance !== false,
    beeps: s0.beeps !== false,
    defaultRest: num(s0.defaultRest) ?? 60,
    videoSuffix: s0.videoSuffix !== undefined ? String(s0.videoSuffix) : 'esercizio esecuzione',
  };
  if (!(settings.defaultRest >= 0)) throw new Error('settings.defaultRest deve essere un numero ≥ 0.');

  const usedIds = new Set();
  const sessions = sessionsRaw.map((s, i) => {
    const where = `Sessione #${i + 1}`;
    if (!s || typeof s !== 'object') throw new Error(`${where}: deve essere un oggetto.`);
    if (!s.name) throw new Error(`${where}: manca "name".`);
    if (!Array.isArray(s.exercises) || s.exercises.length === 0) {
      throw new Error(`${where} ("${s.name}"): manca l'array "exercises".`);
    }
    const sessionRest = num(s.defaultRest) ?? settings.defaultRest;
    if (!(sessionRest >= 0)) throw new Error(`${where}: "defaultRest" non valido.`);

    const exercises = s.exercises.map((e, j) => {
      const w = `"${s.name}", esercizio #${j + 1}`;
      if (!e || typeof e !== 'object') throw new Error(`${w}: deve essere un oggetto.`);
      if (e.type === 'rest') {
        const d = num(e.duration);
        if (!(d > 0)) throw new Error(`${w}: un recupero deve avere "duration" > 0 (secondi).`);
        return { type: 'rest', name: e.name || 'Recupero', description: e.description || '', duration: d };
      }
      if (!e.name) throw new Error(`${w}: manca "name".`);
      const sets = num(e.sets) ?? 1;
      if (!(Number.isInteger(sets) && sets >= 1)) throw new Error(`${w} ("${e.name}"): "sets" deve essere un intero ≥ 1.`);
      const duration = num(e.duration);
      if (duration !== undefined && !(duration > 0)) throw new Error(`${w} ("${e.name}"): "duration" deve essere > 0.`);
      const rest = num(e.rest) ?? sessionRest;
      if (!(rest >= 0)) throw new Error(`${w} ("${e.name}"): "rest" non valido.`);
      const restAfter = num(e.restAfter) ?? rest;
      if (!(restAfter >= 0)) throw new Error(`${w} ("${e.name}"): "restAfter" non valido.`);
      return {
        type: 'exercise',
        name: String(e.name),
        description: e.description ? String(e.description) : '',
        sets,
        reps: e.reps !== undefined && e.reps !== null && e.reps !== '' ? String(e.reps) : '',
        duration: duration ?? null,
        weight: e.weight !== undefined ? String(e.weight) : '',
        notes: e.notes ? String(e.notes) : '',
        image: e.image ? String(e.image) : '',
        video: e.video ? String(e.video) : '',
        videoQuery: e.videoQuery ? String(e.videoQuery) : '',
        rest,
        restAfter,
      };
    });

    let id = s.id ? String(s.id) : slug(s.name);
    while (usedIds.has(id)) id += '-' + (i + 1);
    usedIds.add(id);
    return { id, name: String(s.name), description: s.description ? String(s.description) : '', exercises };
  });

  return { settings, sessions };
}

function parseConfigText(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error('JSON non valido: ' + e.message);
  }
  return normalizeConfig(raw);
}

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

/* ---------------- Costruzione degli step ---------------- */

function buildSteps(session) {
  const steps = [];
  const ex = session.exercises;
  ex.forEach((e, i) => {
    if (e.type === 'rest') {
      steps.push({ kind: 'rest', duration: e.duration, title: e.name, description: e.description });
      return;
    }
    for (let s = 1; s <= e.sets; s++) {
      steps.push({ kind: 'exercise', ex: e, set: s });
      const lastSet = s === e.sets;
      const lastExercise = i === ex.length - 1;
      const nextIsRest = ex[i + 1] && ex[i + 1].type === 'rest';
      const d = lastSet ? e.restAfter : e.rest;
      if (d > 0 && !(lastSet && (lastExercise || nextIsRest))) {
        steps.push({ kind: 'rest', duration: d, title: 'Recupero', description: '' });
      }
    }
  });
  // nessun recupero in coda
  while (steps.length && steps[steps.length - 1].kind === 'rest') steps.pop();
  return steps;
}

function estimateSeconds(steps) {
  // stima: 40s per serie a ripetizioni, durata per quelle a tempo
  return steps.reduce((t, s) => t + (s.kind === 'rest' ? s.duration : (s.ex.duration || 40)), 0);
}

function fmtTime(sec) {
  sec = Math.max(0, Math.ceil(sec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtDuration(sec) {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

function exSummary(e) {
  const parts = [];
  if (e.sets > 1) parts.push(`${e.sets} serie`);
  if (e.duration) parts.push(`${fmtTime(e.duration)}`);
  else if (e.reps) parts.push(`${e.reps} rip.`);
  if (e.weight) parts.push(e.weight);
  if (e.rest && e.sets > 1) parts.push(`rec. ${e.rest}s`);
  return parts.join(' · ');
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
    const nEx = s.exercises.filter((e) => e.type === 'exercise').length;
    return `<button class="card" data-session="${esc(s.id)}">
      <h3>${esc(s.name)}</h3>
      ${s.description ? `<p>${esc(s.description)}</p>` : ''}
      <div class="meta">${nEx} esercizi · ~${fmtDuration(estimateSeconds(steps))}</div>
    </button>`;
  }).join('');

  const saved = loadState();
  const box = $('#resume-box');
  const sess = saved && config.sessions.find((s) => s.id === saved.sessionId);
  if (sess) {
    box.innerHTML = `<button class="card resume" id="btn-resume">
      <h3>Riprendi: ${esc(sess.name)}</h3>
      <p>Step ${saved.index + 1} · tocca per continuare</p></button>`;
    $('#btn-resume').onclick = () => { unlockAudio(); startPlayer(sess, saved); };
  } else {
    box.innerHTML = '';
  }

  const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  $('#install-hint').classList.toggle('hidden', !!standalone);
}

function openDetail(session) {
  currentSession = session;
  const steps = buildSteps(session);
  const exs = session.exercises.filter((e) => e.type === 'exercise');
  const totalSets = exs.reduce((t, e) => t + e.sets, 0);
  $('#detail-title').textContent = session.name;
  $('#detail-desc').textContent = session.description;
  $('#detail-stats').innerHTML = `
    <div class="stat"><b>${exs.length}</b><span>esercizi</span></div>
    <div class="stat"><b>${totalSets}</b><span>serie</span></div>
    <div class="stat"><b>~${fmtDuration(estimateSeconds(steps))}</b><span>durata</span></div>`;
  $('#detail-list').innerHTML = session.exercises.map((e) => e.type === 'rest'
    ? `<li class="rest-item"><b>⏸ ${esc(e.name)}</b><span>${fmtTime(e.duration)}</span></li>`
    : `<li class="ex-item"><div><b>${esc(e.name)}</b><span>${esc(exSummary(e))}</span></div>${videoLink(e, 'yt-chip')}</li>`).join('');
  show('detail');
}

/* ---------------- Audio / feedback ---------------- */

let audioCtx = null;
function unlockAudio() {
  // iOS: l'AudioContext va creato/sbloccato dentro un gesto dell'utente
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    g.gain.value = 0.0001;
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.01);
  } catch (_) { /* audio non disponibile */ }
}

function beep(freq = 880, dur = 0.15, vol = 0.4) {
  if (!audioCtx || !config.settings.beeps) return;
  try {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(t); o.stop(t + dur + 0.02);
  } catch (_) { /* ignora */ }
}

function finalBeep() {
  beep(988, 0.25); setTimeout(() => beep(1319, 0.5), 260);
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch (_) { /* non supportato */ }
}
function releaseWakeLock() {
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
    // esercizio a tempo: si avvia col pulsante
    player.timer = { total: step.ex.duration, endsAt: null, paused: step.ex.duration, lastBeep: null, done: false };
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
  $('#done-summary').textContent = `${player.session.name} · ${sets} serie · ${fmtTime(elapsed)}`;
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
      <span class="tag">${e.sets > 1 ? `Serie ${step.set} di ${e.sets}` : 'Esercizio'}</span>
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
    ? `Prossimo: <b>${esc(nxt.ex.name)}</b>${nxt.ex.sets > 1 ? ` (serie ${nxt.set}/${nxt.ex.sets})` : ''}`
    : (index < steps.length - 1 ? '' : 'Ultimo step 💪');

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
    beep(660, 0.12);
  }

  if (rem <= 0) {
    t.done = true;
    finalBeep();
    if (config.settings.autoAdvance) {
      if (step.kind === 'rest') { go(1); return; }
      if (step.kind === 'exercise') { setTimeout(() => { if (player && player.steps[player.index] === step) go(1); }, 900); }
    }
    saveState();
    tick();
  }
}

/* ---------------- Editor JSON ---------------- */

function openEditor() {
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
  $('#btn-next').onclick = () => { unlockAudio(); go(1); };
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
    if (document.visibilityState === 'visible' && player) {
      requestWakeLock();
      tick();
    }
  });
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

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    navigator.serviceWorker.ready.then(() => $('#offline-status').classList.remove('hidden'));
  }
}

boot();
