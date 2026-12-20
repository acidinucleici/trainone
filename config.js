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

/* Un esercizio normale (anche dentro un circuito). */
function normalizeExercise(e, w, sessionRest, inCircuit) {
  if (!e.name) throw new Error(`${w}: manca "name".`);
  const sets = inCircuit ? 1 : (num(e.sets) ?? 1);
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
}

function normalizeRest(e, w) {
  const d = num(e.duration);
  if (!(d > 0)) throw new Error(`${w}: un recupero deve avere "duration" > 0 (secondi).`);
  return { type: 'rest', name: e.name || 'Recupero', description: e.description || '', duration: d };
}

/* La lista "exercises" di una sessione è piatta: un circuito è tutto ciò che sta tra un blocco
   {"type": "circuitStart"} e il successivo {"type": "circuitEnd"}. Qui diventa un unico elemento
   {type: 'circuit', rounds, exercises: [...]}. */
function normalizeBlocks(s, sessionRest) {
  const out = [];
  let circ = null;
  s.exercises.forEach((e, j) => {
    const w = `"${s.name}", blocco #${j + 1}`;
    if (!e || typeof e !== 'object') throw new Error(`${w}: deve essere un oggetto.`);
    if (e.type === 'circuitStart') {
      if (circ) throw new Error(`${w}: inizia un circuito dentro un altro circuito ("${circ.name}"). Chiudi prima il circuito con un blocco "Fine circuito".`);
      const rounds = num(e.rounds) ?? 1;
      if (!(Number.isInteger(rounds) && rounds >= 1)) throw new Error(`${w} (circuito): "rounds" (giri) deve essere un intero ≥ 1.`);
      const rest = num(e.rest) ?? 0;
      if (!(rest >= 0)) throw new Error(`${w} (circuito): "rest" non valido.`);
      const roundRest = num(e.roundRest) ?? sessionRest;
      if (!(roundRest >= 0)) throw new Error(`${w} (circuito): "roundRest" non valido.`);
      circ = {
        type: 'circuit',
        name: e.name ? String(e.name) : 'Circuito',
        description: e.description ? String(e.description) : '',
        rounds, rest, roundRest,
        restAfter: sessionRest,
        autoStart: e.autoStart !== false,
        exercises: [],
        where: w,
      };
      return;
    }
    if (e.type === 'circuitEnd') {
      if (!circ) throw new Error(`${w}: "Fine circuito" senza un "Inizia circuito" prima.`);
      if (!circ.exercises.some((x) => x.type === 'exercise')) throw new Error(`${circ.where} (circuito "${circ.name}"): il circuito non contiene esercizi.`);
      const ra = num(e.restAfter);
      if (ra !== undefined && !(ra >= 0)) throw new Error(`${w} (fine circuito): "restAfter" non valido.`);
      if (ra !== undefined) circ.restAfter = ra;
      delete circ.where;
      out.push(circ);
      circ = null;
      return;
    }
    let item;
    if (e.type === 'rest') item = normalizeRest(e, w);
    else item = normalizeExercise(e, w, circ ? circ.rest : sessionRest, !!circ);
    (circ ? circ.exercises : out).push(item);
  });
  if (circ) throw new Error(`${circ.where} (circuito "${circ.name}"): manca il blocco "Fine circuito".`);
  return out;
}

/** Tutti gli esercizi di una sessione normalizzata, compresi quelli dentro i circuiti. */
function allExercises(session) {
  const list = [];
  session.exercises.forEach((e) => {
    if (e.type === 'exercise') list.push(e);
    else if (e.type === 'circuit') e.exercises.forEach((x) => { if (x.type === 'exercise') list.push(x); });
  });
  return list;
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

    const exercises = normalizeBlocks(s, sessionRest);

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
  const restStep = (d, title = 'Recupero', description = '') => ({ kind: 'rest', duration: d, title, description });
  ex.forEach((e, i) => {
    const lastItem = i === ex.length - 1;
    const nextIsRest = ex[i + 1] && ex[i + 1].type === 'rest';
    if (e.type === 'rest') {
      steps.push(restStep(e.duration, e.name, e.description));
      return;
    }
    if (e.type === 'circuit') {
      const inner = e.exercises;
      const count = inner.filter((x) => x.type === 'exercise').length;
      for (let r = 1; r <= e.rounds; r++) {
        let pos = 0;
        inner.forEach((x, j) => {
          if (x.type === 'rest') { steps.push(restStep(x.duration, x.name, x.description)); return; }
          pos++;
          steps.push({ kind: 'exercise', ex: x, set: 1,
            circuit: { name: e.name, description: e.description, round: r, rounds: e.rounds, pos, count, autoStart: e.autoStart } });
          const lastInRound = j === inner.length - 1;
          const nextInnerIsRest = inner[j + 1] && inner[j + 1].type === 'rest';
          if (!lastInRound && !nextInnerIsRest && x.rest > 0) steps.push(restStep(x.rest));
        });
        if (r < e.rounds && e.roundRest > 0) {
          steps.push(restStep(e.roundRest, `Fine giro ${r} di ${e.rounds}`, `${e.name}: ora il giro ${r + 1}`));
        }
      }
      if (!lastItem && !nextIsRest && e.restAfter > 0) steps.push(restStep(e.restAfter, 'Recupero', `Fine del circuito "${e.name}"`));
      return;
    }
    for (let s = 1; s <= e.sets; s++) {
      steps.push({ kind: 'exercise', ex: e, set: s });
      const lastSet = s === e.sets;
      const d = lastSet ? e.restAfter : e.rest;
      if (d > 0 && !(lastSet && (lastItem || nextIsRest))) {
        steps.push(restStep(d));
      }
    }
  });
  // nessun recupero in coda
  while (steps.length && steps[steps.length - 1].kind === 'rest') steps.pop();
  return steps;
}

/** Etichetta di uno step esercizio: "Serie 2 di 3", "Giro 1 di 3 · 2/4"… */
function stepLabel(step) {
  const c = step.circuit;
  if (c) return `Giro ${c.round} di ${c.rounds} · ${c.pos}/${c.count}`;
  return step.ex.sets > 1 ? `Serie ${step.set} di ${step.ex.sets}` : 'Esercizio';
}

/** Breve indicazione per "Prossimo: …" e per le notifiche. */
function stepShort(step) {
  const c = step.circuit;
  if (c) return c.rounds > 1 ? `giro ${c.round}/${c.rounds}` : '';
  return step.ex.sets > 1 ? `serie ${step.set}/${step.ex.sets}` : '';
}

/** Riepilogo di un circuito: "3 giri · 4 esercizi · 15s tra esercizi · 60s tra giri" */
function circuitSummary(c) {
  const n = c.exercises.filter((x) => x.type === 'exercise').length;
  const parts = [`${c.rounds} ${c.rounds === 1 ? 'giro' : 'giri'}`, `${n} esercizi`];
  if (c.rest > 0) parts.push(`${c.rest}s tra esercizi`);
  if (c.rounds > 1) parts.push(`${c.roundRest}s tra giri`);
  return parts.join(' · ');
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
