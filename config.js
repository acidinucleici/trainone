'use strict';

/* ============================================================
   TrainOne – logica condivisa tra app ed editor visivo:
   validazione/normalizzazione del JSON, step del player, formattazione.
   ============================================================ */

/* ---------------- Ponte verso l'app nativa iOS ----------------
   Dentro l'app TrainOne per iPhone esiste window.webkit.messageHandlers.trainone:
   le funzioni native (notifiche, schermo acceso, vibrazione, condivisione) passano da qui.
   Nella web app normale nativeCall() non fa nulla e restituisce false. */
const NATIVE = typeof window !== 'undefined' && !!(window.webkit && window.webkit.messageHandlers
  && window.webkit.messageHandlers.trainone);

const IS_ANDROID = NATIVE && typeof window !== 'undefined' && window.TrainOneNative?.platform === 'android';

function nativeCall(type, data = {}) {
  if (!NATIVE) return false;
  try {
    window.webkit.messageHandlers.trainone.postMessage(Object.assign({ type }, data));
    return true;
  } catch (_) {
    return false;
  }
}

if (NATIVE) {
  window.addEventListener('error', (e) => nativeCall('log', { message: `JS: ${e.message} (${e.filename}:${e.lineno})` }));
  window.addEventListener('unhandledrejection', (e) => nativeCall('log', { message: `JS promise: ${e.reason}` }));
}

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
