'use strict';

/* ============================================================
   TrainOne – Editor visivo a blocchi
   Lavora direttamente sull'oggetto JSON della scheda: ogni campo
   sconosciuto viene conservato e l'ordine delle chiavi in uscita
   segue quello della scheda di esempio.
   Usa normalizeConfig() di ../config.js (la stessa validazione dell'app).
   ============================================================ */

const APP_KEY = 'trainone.config.v1';
const APP_STATE_KEY = 'trainone.state.v1';
const DRAFT_KEY = 'trainone.editor.draft.v1';
const SAMPLE_URL = 'scheda-full-body.json';

const ORDER = {
  root: ['settings', 'sessions'],
  settings: ['autoAdvance', 'beeps', 'defaultRest', 'videoSuffix'],
  session: ['id', 'name', 'description', 'defaultRest', 'exercises'],
  exercise: ['type', 'name', 'description', 'rounds', 'sets', 'reps', 'duration', 'weight',
    'rest', 'roundRest', 'restAfter', 'autoStart', 'notes', 'image', 'videoQuery', 'video'],
};

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = (o) => JSON.parse(JSON.stringify(o));

let data = null;              // la scheda (oggetto JSON grezzo)
let openKeys = new Set();     // blocchi espansi: "s0", "s0e3"
const memo = new WeakMap();   // valori ricordati quando si cambia ripetizioni <-> tempo
let normalized = null;        // risultato della validazione (o null)
let normError = '';
let history = [];
let future = [];
let lastSnap = '';
let snapTimer = null;
let jsonDirty = false;

/* ---------------- Serializzazione ---------------- */

function isEmpty(v) {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

function ordered(obj, keys, map) {
  const out = {};
  for (const k of keys) if (k in obj && !isEmpty(obj[k])) out[k] = map ? map(k, obj[k]) : obj[k];
  for (const k of Object.keys(obj)) if (!keys.includes(k) && !isEmpty(obj[k])) out[k] = obj[k];
  return out;
}

function toPlain(d) {
  return ordered(d, ORDER.root, (k, v) => {
    if (k === 'settings' && v && typeof v === 'object') return ordered(v, ORDER.settings);
    if (k === 'sessions' && Array.isArray(v)) {
      return v.map((s) => ordered(s, ORDER.session, (k2, v2) =>
        k2 === 'exercises' && Array.isArray(v2) ? v2.map((e) => ordered(e, ORDER.exercise)) : v2));
    }
    return v;
  });
}

const jsonText = () => JSON.stringify(toPlain(data), null, 2);

/** Rende utilizzabile dall'editor qualunque JSON con la struttura della scheda. */
function adopt(obj) {
  if (Array.isArray(obj)) obj = { sessions: obj };
  if (!obj || typeof obj !== 'object') throw new Error('Il JSON deve essere un oggetto.');
  if (!obj.settings || typeof obj.settings !== 'object') obj.settings = { autoAdvance: true, beeps: true, defaultRest: 60 };
  if (!Array.isArray(obj.sessions)) obj.sessions = [];
  obj.sessions.forEach((s, i) => {
    if (!s || typeof s !== 'object') obj.sessions[i] = s = { name: 'Sessione' };
    if (!Array.isArray(s.exercises)) s.exercises = [];
    s.exercises.forEach((e, j) => { if (!e || typeof e !== 'object') s.exercises[j] = { name: String(e ?? '') }; });
  });
  return obj;
}

/* ---------------- Utility di dominio ---------------- */

const settingsRest = () => (typeof data.settings.defaultRest === 'number' ? data.settings.defaultRest : 60);
const sessionRest = (s) => (typeof s.defaultRest === 'number' ? s.defaultRest : settingsRest());

function uniqueId(base) {
  const used = new Set(data.sessions.map((s) => s.id));
  let id = base || 'sessione';
  let n = 2;
  while (used.has(id)) id = `${base}-${n++}`;
  return id;
}

const isStart = (e) => e.type === 'circuitStart';
const isEnd = (e) => e.type === 'circuitEnd';
const isMarker = (e) => isStart(e) || isEnd(e);

/** Per ogni blocco della sessione: in quale circuito si trova (indice del blocco "Inizia"). */
function circuitInfo(s) {
  const info = [];
  let open = -1;
  s.exercises.forEach((e, i) => {
    if (isStart(e)) { info[i] = { role: 'start', start: i, end: -1 }; open = i; return; }
    if (isEnd(e)) {
      info[i] = { role: 'end', start: open, end: i };
      if (open >= 0) info[open].end = i;
      open = -1;
      return;
    }
    info[i] = open >= 0 ? { role: 'in', start: open } : { role: null };
  });
  return info;
}

function blockName(e) {
  if (e.type === 'rest') return '⏸ ' + (e.name || 'Recupero');
  if (isStart(e)) return '🔁 Inizia circuito' + (isEmpty(e.name) ? '' : ': ' + e.name);
  if (isEnd(e)) return '🔁 Fine circuito';
  return e.name || '(senza nome)';
}

function blockSummary(e, s, ctx) {
  if (e.type === 'rest') return `Pausa · ${isFinite(e.duration) ? fmtTime(Number(e.duration)) : '?'}`;
  if (isStart(e)) {
    const r = e.rounds ?? 1;
    const parts = [`${r} ${Number(r) === 1 ? 'giro' : 'giri'}`];
    if (Number(e.rest) > 0) parts.push(`${e.rest}s tra esercizi`);
    if (Number(r) > 1) parts.push(`${e.roundRest ?? sessionRest(s)}s tra giri`);
    return parts.join(' · ');
  }
  if (isEnd(e)) return `poi recupero ${e.restAfter ?? sessionRest(s)}s`;
  if (ctx) {
    const parts = [e.duration !== undefined ? (isFinite(e.duration) ? fmtTime(Number(e.duration)) : '?') : `${e.reps ?? '?'} rip.`];
    if (!isEmpty(e.weight)) parts.push(e.weight);
    const r = e.rest ?? ctx.rest ?? 0;
    if (Number(r) > 0) parts.push(`poi ${r}s`);
    return parts.join(' · ');
  }
  const parts = [];
  const sets = e.sets ?? 1;
  if (e.duration !== undefined) parts.push(`${sets} × ${isFinite(e.duration) ? fmtTime(Number(e.duration)) : '?'}`);
  else parts.push(`${sets} × ${e.reps ?? '?'}`);
  if (!isEmpty(e.weight)) parts.push(e.weight);
  const rest = e.rest ?? sessionRest(s);
  if (Number(sets) > 1) parts.push(`rec. ${rest}s`);
  if (e.restAfter !== undefined) parts.push(`dopo ${e.restAfter}s`);
  return parts.join(' · ');
}

function sessionSummary(i) {
  const n = normalized && normalized.sessions[i];
  const s = data.sessions[i];
  if (!n) return `${s.exercises.length} blocchi`;
  const steps = buildSteps(n);
  const sets = steps.filter((st) => st.kind === 'exercise').length;
  const nc = n.exercises.filter((e) => e.type === 'circuit').length;
  return `${allExercises(n).length} esercizi${nc ? ` · ${nc} ${nc === 1 ? 'circuito' : 'circuiti'}` : ''} · ${sets} serie · ~${fmtDuration(estimateSeconds(steps))}`;
}

function library() {
  const map = new Map();
  data.sessions.forEach((s) => s.exercises.forEach((e) => {
    if (e.type !== 'rest' && !isMarker(e) && !isEmpty(e.name)) map.set(e.name, e);
  }));
  return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'it'));
}

/* ---------------- Rendering ---------------- */

function field(obj, k, label, kind, opt = {}) {
  const v = obj[k];
  const val = v === undefined || v === null ? '' : String(v);
  const cls = 'f' + (opt.full ? ' full' : opt.half ? ' half' : '');
  const ph = opt.ph ? ` placeholder="${esc(opt.ph)}"` : '';
  const bad = opt.req && isEmpty(v) ? ' class="bad"' : '';
  const hint = opt.hint !== undefined ? ` <em data-hint="${k}">${esc(opt.hint)}</em>` : '';
  if (kind === 'bool') {
    return `<label class="f chk"><input type="checkbox" data-k="${k}" data-kind="bool" ${v !== false ? 'checked' : ''}> ${label}</label>`;
  }
  if (kind === 'textarea') {
    return `<label class="${cls}"><span>${label}</span><textarea data-k="${k}" data-kind="text" rows="${opt.rows || 3}"${ph}${bad}>${esc(val)}</textarea></label>`;
  }
  const im = kind === 'int' || kind === 'num' ? ' inputmode="decimal"' : '';
  return `<label class="${cls}"><span>${label}${hint}</span><input data-k="${k}" data-kind="${kind}" value="${esc(val)}"${ph}${im}${bad}></label>`;
}

function durHint(v) {
  return isFinite(v) && Number(v) > 0 ? `= ${fmtTime(Number(v))}` : '';
}

function renderSettings() {
  const st = data.settings;
  $('#settings').innerHTML = `
    <h2>Impostazioni generali</h2>
    <div class="grid">
      ${field(st, 'autoAdvance', 'Avanza da solo a fine recupero', 'bool')}
      ${field(st, 'beeps', 'Bip di fine timer', 'bool')}
      ${field(st, 'defaultRest', 'Recupero di default (s)', 'num', { ph: '60' })}
      ${field(st, 'videoSuffix', 'Parole aggiunte alla ricerca YouTube', 'text', { full: true, ph: 'esercizio esecuzione' })}
    </div>`;
}

function exerciseBody(e, s, ctx) {
  if (isStart(e)) {
    return `<div class="grid">
      ${field(e, 'name', 'Nome del circuito', 'text', { half: true, ph: 'Circuito' })}
      ${field(e, 'rounds', 'Giri', 'int', { half: true, ph: '1', req: true })}
      ${field(e, 'description', 'Descrizione', 'textarea', { full: true, rows: 2 })}
      ${field(e, 'rest', 'Recupero tra esercizi (s)', 'num', { ph: '0' })}
      ${field(e, 'roundRest', 'Recupero tra i giri (s)', 'num', { ph: `${sessionRest(s)} (default)` })}
      ${field(e, 'autoStart', 'Gli esercizi a tempo partono da soli', 'bool')}
      <p class="f full small muted">Gli esercizi tra questo blocco e “Fine circuito” si fanno uno dopo l'altro,
        una volta per giro, e il tutto si ripete per il numero di giri.</p>
    </div>`;
  }
  if (isEnd(e)) {
    return `<div class="grid">
      ${field(e, 'restAfter', 'Recupero dopo il circuito (s)', 'num', { ph: `${sessionRest(s)} (default)` })}
    </div>`;
  }
  if (e.type === 'rest') {
    return `<div class="grid">
      ${field(e, 'name', 'Nome', 'text', { half: true, ph: 'Recupero' })}
      ${field(e, 'duration', 'Durata (s)', 'num', { half: true, req: true, hint: durHint(e.duration) })}
      ${field(e, 'description', 'Descrizione', 'textarea', { full: true, rows: 2 })}
    </div>`;
  }
  const timed = e.duration !== undefined;
  const sr = sessionRest(s);
  const restVal = typeof e.rest === 'number' ? e.rest : sr;
  const circRest = ctx ? (typeof ctx.rest === 'number' ? ctx.rest : 0) : 0;
  return `<div class="grid">
    ${field(e, 'name', 'Nome', 'text', { full: true, req: true })}
    ${field(e, 'description', 'Descrizione', 'textarea', { full: true })}
    ${ctx ? '' : field(e, 'sets', 'Serie', 'int', { ph: '1' })}
    <div class="f"><span>Tipo</span>
      <div class="seg">
        <button data-act="mode-reps" class="${timed ? '' : 'on'}">Ripetizioni</button>
        <button data-act="mode-time" class="${timed ? 'on' : ''}">Tempo</button>
      </div>
    </div>
    ${timed
    ? field(e, 'duration', 'Durata (s)', 'num', { req: true, hint: durHint(e.duration) })
    : field(e, 'reps', 'Ripetizioni', 'reps', { ph: 'es. 12 o "10 per lato"' })}
    ${field(e, 'weight', 'Carico', 'text', { ph: 'es. 10 kg' })}
    ${ctx
    ? field(e, 'rest', 'Recupero dopo (s)', 'num', { ph: `${circRest} (circuito)` })
    : `${field(e, 'rest', 'Recupero tra serie (s)', 'num', { ph: `${sr} (default)` })}
    ${field(e, 'restAfter', 'Recupero dopo (s)', 'num', { ph: `${restVal} (= recupero)` })}`}
    ${field(e, 'notes', 'Note', 'textarea', { full: true, rows: 2 })}
    <details class="adv"${e.videoQuery || e.video || e.image ? ' open' : ''}>
      <summary>Video e immagine</summary>
      <div class="grid">
        ${field(e, 'videoQuery', 'Ricerca YouTube', 'text', { half: true, ph: `${e.name || ''} ${data.settings.videoSuffix ?? 'esercizio esecuzione'}`.trim() })}
        ${field(e, 'video', 'Link video preciso', 'text', { half: true, ph: 'https://youtu.be/…' })}
        ${field(e, 'image', 'URL immagine', 'text', { full: true, ph: 'https://…' })}
      </div>
    </details>
  </div>`;
}

function exerciseHtml(e, s, si, ei, info) {
  const key = `s${si}e${ei}`;
  const open = openKeys.has(key);
  const isRest = e.type === 'rest';
  const ci = info[ei];
  const ctx = ci.role === 'in' ? s.exercises[ci.start] : null;
  const kind = isStart(e) ? 'circ circ-start' : isEnd(e) ? 'circ circ-end' : isRest ? 'rest' : 'ex';
  const unmatched = (ci.role === 'start' && ci.end < 0) || (ci.role === 'end' && ci.start < 0);
  return `<div class="blk ${kind}${ci.role === 'in' ? ' in-circ' : ''}${unmatched ? ' bad-blk' : ''}${open ? ' open' : ''}" data-s="${si}" data-e="${ei}">
    <div class="blk-head" data-act="toggle">
      <span class="chev">▸</span>
      <span class="num">${ei + 1}</span>
      <div class="grow">
        <div class="blk-name" data-name>${esc(blockName(e))}</div>
        <div class="sum" data-sum>${esc(blockSummary(e, s, ctx))}</div>
      </div>
      <div class="acts">
        ${isEnd(e) ? '<button data-act="add-in" title="Aggiungi un esercizio nel circuito">＋</button>' : ''}
        <button data-act="dup" title="${isMarker(e) ? 'Duplica il circuito intero' : 'Duplica'}">⧉</button>
        <button data-act="up" title="Sposta su"${ei === 0 ? ' disabled' : ''}>↑</button>
        <button data-act="down" title="Sposta giù"${ei === s.exercises.length - 1 ? ' disabled' : ''}>↓</button>
        <button data-act="del" class="danger" title="Elimina">✕</button>
      </div>
    </div>
    ${open ? `<div class="blk-body">${exerciseBody(e, s, ctx)}</div>` : ''}
  </div>`;
}

function sessionHtml(s, si) {
  const key = `s${si}`;
  const open = openKeys.has(key);
  const lib = library();
  return `<section class="sess${open ? ' open' : ''}" data-s="${si}">
    <div class="sess-head" data-act="toggle">
      <span class="chev">▸</span>
      <div class="grow">
        <div class="sess-name" data-name>${esc(s.name || '(sessione senza nome)')}</div>
        <div class="sum" data-ssum>${esc(sessionSummary(si))}</div>
      </div>
      <div class="acts">
        <button data-act="dup" title="Duplica sessione (es. per la settimana successiva)">⧉</button>
        <button data-act="up" title="Sposta su"${si === 0 ? ' disabled' : ''}>↑</button>
        <button data-act="down" title="Sposta giù"${si === data.sessions.length - 1 ? ' disabled' : ''}>↓</button>
        <button data-act="del" class="danger" title="Elimina sessione">✕</button>
      </div>
    </div>
    ${open ? `<div class="sess-body">
      <div class="grid">
        ${field(s, 'name', 'Nome sessione', 'text', { half: true, req: true })}
        <label class="f half"><span>Id (usato per riprendere la sessione)</span>
          <div class="id-row"><input data-k="id" data-kind="text" value="${esc(s.id ?? '')}" placeholder="${esc(slug(s.name || ''))}">
          <button data-act="id-from-name" title="Genera dal nome">↻</button></div></label>
        ${field(s, 'description', 'Descrizione', 'textarea', { full: true, rows: 2 })}
        ${field(s, 'defaultRest', 'Recupero di default (s)', 'num', { ph: `${settingsRest()} (impostazioni)` })}
      </div>
      <div class="ex-list">${(() => { const info = circuitInfo(s); return s.exercises.map((e, ei) => exerciseHtml(e, s, si, ei, info)).join(''); })()}</div>
      <div class="add-row">
        <button data-act="add-ex">+ Esercizio</button>
        <button data-act="add-rest" class="add-rest">+ Pausa</button>
        <button data-act="add-circuit" class="add-circ">+ Circuito</button>
        <button data-act="add-cstart" class="add-circ">+ Inizia circuito</button>
        <button data-act="add-cend" class="add-circ">+ Fine circuito</button>
        <select class="lib" data-act="add-lib">
          <option value="">+ Da esercizio esistente…</option>
          ${lib.map(([n]) => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}
        </select>
      </div>
    </div>` : ''}
  </section>`;
}

function render() {
  renderSettings();
  $('#sessions').innerHTML = data.sessions.map(sessionHtml).join('')
    || '<p class="muted" style="text-align:center">Nessuna sessione: aggiungine una qui sotto.</p>';
  refresh();
}

/** Aggiorna JSON, validazione, riepiloghi e bozza senza ridisegnare i campi. */
function refresh() {
  const text = jsonText();
  try {
    normalized = normalizeConfig(JSON.parse(text));
    normError = '';
  } catch (e) {
    normalized = null;
    normError = e.message;
  }

  const st = $('#status');
  if (normalized) {
    const nEx = normalized.sessions.reduce((t, s) => t + allExercises(s).length, 0);
    st.className = 'status ok';
    st.innerHTML = `✓ JSON valido · ${normalized.sessions.length} sessioni · ${nEx} esercizi`;
  } else {
    st.className = 'status err';
    st.innerHTML = `⚠ ${esc(normError)}`;
  }

  // riepiloghi nelle intestazioni
  $$('.sess').forEach((el) => {
    const si = Number(el.dataset.s);
    const s = data.sessions[si];
    el.querySelector('[data-ssum]').textContent = sessionSummary(si);
    el.querySelector('.sess-head [data-name]').textContent = s.name || '(sessione senza nome)';
  });
  const infos = new Map();
  $$('.blk').forEach((el) => {
    const si = Number(el.dataset.s);
    const s = data.sessions[si];
    if (!infos.has(si)) infos.set(si, circuitInfo(s));
    const ei = Number(el.dataset.e);
    const e = s.exercises[ei];
    const ci = infos.get(si)[ei];
    el.querySelector('[data-sum]').textContent = blockSummary(e, s, ci.role === 'in' ? s.exercises[ci.start] : null);
    el.querySelector('[data-name]').textContent = blockName(e);
  });

  if (!jsonDirty && document.activeElement !== $('#json')) $('#json').value = text;
  localStorage.setItem(DRAFT_KEY, text);
  scheduleSnapshot();
  updateUndoButtons();
}

/* ---------------- Storico (annulla / ripeti) ---------------- */

function snapshot() {
  clearTimeout(snapTimer);
  const text = jsonText();
  if (text === lastSnap) return;
  if (lastSnap) history.push(lastSnap);
  if (history.length > 200) history.shift();
  future = [];
  lastSnap = text;
  updateUndoButtons();
}

function scheduleSnapshot() {
  clearTimeout(snapTimer);
  snapTimer = setTimeout(snapshot, 700);
}

function restore(text) {
  data = adopt(JSON.parse(text));
  lastSnap = text;
  jsonDirty = false;
  render();
}

function undo() {
  snapshot();
  if (!history.length) return;
  future.push(lastSnap);
  restore(history.pop());
}

function redo() {
  if (!future.length) return;
  history.push(lastSnap);
  restore(future.pop());
}

function updateUndoButtons() {
  $('#btn-undo').disabled = !history.length && jsonText() === lastSnap;
  $('#btn-redo').disabled = !future.length;
}

/* ---------------- Modifica dei campi ---------------- */

function targetOf(el) {
  if (el.closest('[data-scope="settings"]')) return data.settings;
  const sEl = el.closest('[data-s]');
  if (!sEl) return null;
  const s = data.sessions[Number(sEl.dataset.s)];
  const eEl = el.closest('[data-e]');
  return eEl ? s.exercises[Number(eEl.dataset.e)] : s;
}

function parseValue(kind, raw) {
  if (kind === 'bool') return raw;
  const t = String(raw).trim();
  if (t === '') return undefined;
  if (kind === 'int' || kind === 'num') {
    const n = Number(t.replace(',', '.'));
    return Number.isFinite(n) ? n : t; // un testo non numerico verrà segnalato dalla validazione
  }
  if (kind === 'reps') return /^\d+$/.test(t) ? Number(t) : raw;
  return raw;
}

function onInput(ev) {
  const el = ev.target;
  const k = el.dataset.k;
  if (!k) return;
  const obj = targetOf(el);
  if (!obj) return;
  const v = parseValue(el.dataset.kind, el.type === 'checkbox' ? el.checked : el.value);
  if (v === undefined) delete obj[k]; else obj[k] = v;

  if (el.dataset.kind !== 'bool') {
    const required = (k === 'name' && !obj.type) || (k === 'duration') || (k === 'rounds');
    el.classList.toggle('bad', required && v === undefined);
  }
  if (k === 'duration') {
    const h = el.closest('.f').querySelector('[data-hint]');
    if (h) h.textContent = durHint(v);
  }
  refresh();
}

/* ---------------- Azioni sui blocchi ---------------- */

function newExercise() { return { name: 'Nuovo esercizio', description: '', sets: 3, reps: 10 }; }
function newPause() { return { type: 'rest', name: 'Pausa', duration: 60 }; }
function newCircuitStart() { return { type: 'circuitStart', name: 'Circuito', rounds: 3, rest: 15, roundRest: 60 }; }
function newCircuitEnd() { return { type: 'circuitEnd' }; }
function newCircuitExercise() { return { name: 'Nuovo esercizio', duration: 30 }; }

/** Chiude tutti i blocchi aperti di una sessione (dopo operazioni su più blocchi). */
function closeBlocks(si) {
  openKeys.forEach((k) => { if (k.startsWith(`s${si}e`)) openKeys.delete(k); });
}

function shiftOpenKeys(si, fromE, delta) {
  // aggiorna le chiavi dei blocchi aperti dopo inserimenti/eliminazioni
  const next = new Set();
  openKeys.forEach((k) => {
    const m = /^s(\d+)e(\d+)$/.exec(k);
    if (m && Number(m[1]) === si && Number(m[2]) >= fromE) {
      next.add(`s${si}e${Number(m[2]) + delta}`);
    } else next.add(k);
  });
  openKeys = next;
}

function remapSessions(mapFn) {
  const next = new Set();
  openKeys.forEach((k) => {
    const m = /^s(\d+)(.*)$/.exec(k);
    const ns = mapFn(Number(m[1]));
    if (ns !== null) next.add(`s${ns}${m[2]}`);
  });
  openKeys = next;
}

function swapKeys(a, b) {
  const next = new Set();
  openKeys.forEach((k) => {
    if (k === a || k.startsWith(a + 'e')) next.add(b + k.slice(a.length));
    else if (k === b || k.startsWith(b + 'e')) next.add(a + k.slice(b.length));
    else next.add(k);
  });
  openKeys = next;
}

function exerciseAction(act, si, ei) {
  const s = data.sessions[si];
  const list = s.exercises;
  const e = list[ei];
  const key = `s${si}e${ei}`;
  if (isMarker(e) && (act === 'dup' || act === 'del' || act === 'add-in')) {
    const ci = circuitInfo(s)[ei];
    const a = ci.role === 'start' ? ei : ci.start;
    const b = ci.role === 'end' ? ei : ci.end;
    if (act === 'add-in' && a >= 0 && b >= 0) {
      list.splice(b, 0, newCircuitExercise());
      shiftOpenKeys(si, b, 1);
      openKeys.add(`s${si}e${b}`);
      render();
      return;
    }
    if (act === 'dup' && a >= 0 && b >= 0) {
      list.splice(b + 1, 0, ...clone(list.slice(a, b + 1)));
      closeBlocks(si);
      openKeys.add(`s${si}e${b + 1}`);
      toast('Circuito duplicato');
      render();
      return;
    }
    if (act === 'del' && a >= 0 && b >= 0) {
      const n = b - a - 1;
      const choice = n > 0 ? confirm(`Eliminare anche i ${n} blocchi dentro il circuito?\n\nOK = elimina tutto il circuito\nAnnulla = elimina solo Inizia/Fine circuito (gli esercizi restano)`) : true;
      if (choice) list.splice(a, b - a + 1);
      else { list.splice(b, 1); list.splice(a, 1); }
      closeBlocks(si);
      snapshot();
      toast(choice ? 'Circuito eliminato' : 'Circuito sciolto: gli esercizi restano', true);
      render();
      return;
    }
  }
  switch (act) {
    case 'toggle':
      openKeys.has(key) ? openKeys.delete(key) : openKeys.add(key);
      break;
    case 'dup':
      list.splice(ei + 1, 0, clone(e));
      shiftOpenKeys(si, ei + 1, 1);
      openKeys.add(`s${si}e${ei + 1}`);
      break;
    case 'up':
    case 'down': {
      const j = act === 'up' ? ei - 1 : ei + 1;
      if (j < 0 || j >= list.length) return;
      [list[ei], list[j]] = [list[j], list[ei]];
      swapKeys(key, `s${si}e${j}`);
      break;
    }
    case 'del':
      list.splice(ei, 1);
      openKeys.delete(key);
      shiftOpenKeys(si, ei + 1, -1);
      snapshot();
      toast(`“${e.name || 'Blocco'}” eliminato`, true);
      break;
    case 'mode-reps':
    case 'mode-time': {
      const m = memo.get(e) || {};
      if (act === 'mode-time' && e.duration === undefined) {
        m.reps = e.reps; delete e.reps; e.duration = m.duration ?? 30;
      } else if (act === 'mode-reps' && e.duration !== undefined) {
        m.duration = e.duration; delete e.duration; e.reps = m.reps ?? 10;
      }
      memo.set(e, m);
      break;
    }
    default: return;
  }
  render();
}

function sessionAction(act, si) {
  const s = data.sessions[si];
  const key = `s${si}`;
  switch (act) {
    case 'toggle':
      openKeys.has(key) ? openKeys.delete(key) : openKeys.add(key);
      break;
    case 'dup': {
      const c = clone(s);
      c.name = (s.name || 'Sessione') + ' (copia)';
      c.id = uniqueId((s.id || slug(s.name || '')) + '-copia');
      data.sessions.splice(si + 1, 0, c);
      remapSessions((i) => (i > si ? i + 1 : i));
      openKeys.add(`s${si + 1}`);
      toast('Sessione duplicata: modifica nome, carichi e ripetizioni');
      break;
    }
    case 'up':
    case 'down': {
      const j = act === 'up' ? si - 1 : si + 1;
      if (j < 0 || j >= data.sessions.length) return;
      [data.sessions[si], data.sessions[j]] = [data.sessions[j], data.sessions[si]];
      swapKeys(key, `s${j}`);
      break;
    }
    case 'del':
      if (!confirm(`Eliminare la sessione “${s.name || ''}” con tutti i suoi esercizi?`)) return;
      data.sessions.splice(si, 1);
      remapSessions((i) => (i === si ? null : i > si ? i - 1 : i));
      snapshot();
      toast('Sessione eliminata', true);
      break;
    case 'id-from-name':
      s.id = uniqueId(slug(s.name || ''));
      if (data.sessions.filter((x) => x.id === s.id).length > 1) s.id = uniqueId(s.id);
      break;
    case 'add-ex':
    case 'add-rest':
    case 'add-cstart':
    case 'add-cend':
      s.exercises.push({ 'add-ex': newExercise, 'add-rest': newPause, 'add-cstart': newCircuitStart, 'add-cend': newCircuitEnd }[act]());
      if (act !== 'add-cend') openKeys.add(`s${si}e${s.exercises.length - 1}`);
      break;
    case 'add-circuit': {
      const at = s.exercises.length;
      s.exercises.push(newCircuitStart(), newCircuitExercise(), newCircuitEnd());
      openKeys.add(`s${si}e${at}`);
      openKeys.add(`s${si}e${at + 1}`);
      break;
    }
    default: return;
  }
  render();
}

function addSession() {
  const name = `Sessione ${data.sessions.length + 1}`;
  data.sessions.push({ id: uniqueId(slug(name)), name, description: '', defaultRest: settingsRest(), exercises: [newExercise()] });
  const si = data.sessions.length - 1;
  openKeys.add(`s${si}`);
  openKeys.add(`s${si}e0`);
  render();
  document.querySelector(`.sess[data-s="${si}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------------- File, app, appunti ---------------- */

function setData(obj, msg) {
  snapshot();
  data = adopt(obj);
  openKeys = new Set();
  jsonDirty = false;
  $('#btn-apply').classList.add('hidden');
  render();
  snapshot();
  if (msg) toast(msg);
}

function parseText(text) {
  try { return JSON.parse(text); } catch (e) { throw new Error('JSON non valido: ' + e.message); }
}

async function loadSample() {
  const res = await fetch(SAMPLE_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function requireValid() {
  if (normalized) return true;
  alert('La scheda contiene un errore e l\'app non la accetterebbe:\n\n' + normError);
  return false;
}

async function copyJson() {
  const text = jsonText();
  if (nativeCall('copy', { text })) { toast('JSON copiato'); return; }
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    const ta = $('#json');
    ta.value = text; ta.select(); document.execCommand('copy');
  }
  toast('JSON copiato: incollalo nell\'app ({ } → Incolla)');
}

function download() {
  if (nativeCall('share', { text: jsonText() + '\n', filename: 'trainone-scheda.json' })) return;
  const blob = new Blob([jsonText() + '\n'], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'trainone-scheda.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function menuAction(act) {
  $('#menu').classList.add('hidden');
  try {
    switch (act) {
      case 'save-app':
        if (!requireValid()) return;
        localStorage.setItem(APP_KEY, jsonText());
        localStorage.removeItem(APP_STATE_KEY);
        toastHtml('Salvata nell\'app di questo browser · <a href="../">Apri app</a>');
        break;
      case 'load-app': {
        const t = localStorage.getItem(APP_KEY);
        if (!t) { toast('Nessuna scheda salvata nell\'app in questo browser'); return; }
        setData(parseText(t), 'Caricata la scheda dell\'app');
        break;
      }
      case 'download': if (requireValid()) download(); break;
      case 'copy': await copyJson(); break;
      case 'paste': switchTab('json'); $('#json').focus(); break;
      case 'sample':
        if (!confirm('Sostituire la scheda corrente con l\'esempio Full Body? (puoi annullare con ↶)')) return;
        setData(await loadSample(), 'Esempio caricato');
        break;
      case 'new':
        if (!confirm('Iniziare una scheda vuota? (puoi annullare con ↶)')) return;
        setData({ settings: { autoAdvance: true, beeps: true, defaultRest: 60 }, sessions: [] });
        addSession();
        break;
      case 'expand-all':
        openKeys = new Set();
        data.sessions.forEach((s, si) => { openKeys.add(`s${si}`); });
        render();
        break;
      case 'collapse-all':
        openKeys = new Set();
        render();
        break;
      default:
    }
  } catch (e) {
    alert(e.message);
  }
}

/* ---------------- UI varia ---------------- */

function toast(msg, withUndo = false) {
  toastHtml(esc(msg) + (withUndo ? ' <button data-act="undo">Annulla</button>' : ''));
}

function toastHtml(html) {
  const t = $('#toast');
  t.innerHTML = html;
  t.classList.remove('hidden');
  clearTimeout(toastHtml.h);
  toastHtml.h = setTimeout(() => t.classList.add('hidden'), 4000);
}

function switchTab(tab) {
  document.body.dataset.tab = tab;
  $$('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
}

function applyJson() {
  try {
    setData(parseText($('#json').value), 'Modifiche applicate ai blocchi');
  } catch (e) {
    alert(e.message);
  }
}

/* ---------------- Eventi ---------------- */

function bind() {
  document.addEventListener('input', (ev) => {
    if (ev.target.id === 'json') {
      jsonDirty = ev.target.value !== jsonText();
      $('#btn-apply').classList.toggle('hidden', !jsonDirty);
      return;
    }
    if (ev.target.dataset.k) onInput(ev);
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.dataset.act === 'add-lib' && el.value) {
      const src = library().find(([n]) => n === el.value);
      const si = Number(el.closest('[data-s]').dataset.s);
      const list = data.sessions[si].exercises;
      list.push(clone(src[1]));
      openKeys.add(`s${si}e${list.length - 1}`);
      render();
      return;
    }
    if (el.id === 'file' && el.files[0]) {
      el.files[0].text().then((t) => setData(parseText(t), 'File importato')).catch((e) => alert(e.message));
      el.value = '';
      $('#menu').classList.add('hidden');
      return;
    }
    if (el.dataset.k) snapshot();
  });

  document.addEventListener('click', (ev) => {
    const tabBtn = ev.target.closest('.tabs button');
    if (tabBtn) { switchTab(tabBtn.dataset.tab); return; }

    const menu = $('#menu');
    if (!menu.classList.contains('hidden') && !ev.target.closest('#menu') && !ev.target.closest('#btn-menu')) {
      menu.classList.add('hidden');
    }

    const actEl = ev.target.closest('[data-act]');
    if (!actEl || actEl.tagName === 'SELECT') return;
    const act = actEl.dataset.act;
    // un click dentro i campi di un blocco aperto non deve chiuderlo
    if (act === 'toggle' && ev.target.closest('input, textarea, select, .acts')) return;

    if (act === 'undo') { undo(); $('#toast').classList.add('hidden'); return; }
    if (act === 'redo') { redo(); return; }
    if (act === 'menu') { menu.classList.toggle('hidden'); return; }
    if (act === 'add-s') { addSession(); return; }
    if (act === 'apply-json') { applyJson(); return; }
    if (actEl.closest('#menu') || act === 'copy') { menuAction(act); return; }

    const sEl = actEl.closest('[data-s]');
    if (!sEl) return;
    const si = Number(sEl.dataset.s);
    const eEl = actEl.closest('[data-e]');
    if (eEl) exerciseAction(act, si, Number(eEl.dataset.e));
    else sessionAction(act, si);
  });

  document.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && ev.target.id !== 'json') {
      ev.preventDefault();
      ev.shiftKey ? redo() : undo();
    }
  });
}

/* ---------------- Avvio ---------------- */

async function boot() {
  bind();
  let obj = null;
  let msg = '';
  for (const [src, label] of [[localStorage.getItem(DRAFT_KEY), ''], [localStorage.getItem(APP_KEY), 'Caricata la scheda dell\'app']]) {
    if (!src) continue;
    try { obj = JSON.parse(src); msg = label; break; } catch (_) { /* prova la successiva */ }
  }
  if (!obj) {
    try { obj = await loadSample(); } catch (_) { obj = { sessions: [] }; }
  }
  data = adopt(obj);
  render();
  snapshot();
  if (msg) toast(msg);

  if (!NATIVE && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});
  }
}

boot();
