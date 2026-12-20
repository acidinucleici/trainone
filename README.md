# TrainOne

App per iPhone e Android per gestire sessioni di allenamento configurate tramite JSON.

- **Web app (PWA)** nella radice del repository – si installa da Safari: https://acidinucleici.github.io/trainone/
- **App nativa iOS** – contiene la stessa web app e aggiunge notifiche, bip in silenzioso, schermo acceso
  e vibrazione. Si installa con **iloader** (Import IPA). Codice e istruzioni nel branch
  [`claude/ios-native`](https://github.com/acidinucleici/trainone/tree/claude/ios-native/native-ios), file da installare:
  **https://github.com/acidinucleici/trainone/releases/download/ios-native-latest/TrainOne.ipa**
- **App Android** (Android 8-16) – stessa web app con notifiche, schermo acceso e vibrazione.
  Codice e istruzioni in [`android/`](android/README.md), file da installare:
  **https://github.com/acidinucleici/trainone/releases/download/android-latest/TrainOne.apk**

## Funzioni
- Elenco sessioni → dettaglio → player esercizio per esercizio
- Pulsanti **Indietro / Avanti** (o swipe) per muoversi tra esercizi e serie
- Arrivati a un **recupero** parte in automatico un timer con il tempo configurato
  (pausa, ±15 s, salta; bip negli ultimi 3 secondi e passaggio automatico all'esercizio successivo)
- Esercizi **a tempo** (`duration`) con timer da avviare
- Segnali di fine timer più forti, con lampo dello schermo; **🔊 Prova suono** in home;
  avviso "Audio in pausa – tocca per riattivare" se iOS sospende l'audio (blocco schermo, notifiche, chiamate);
  opzione **Suona anche in silenzioso** su iOS 17+
- Pulsante **▶ Video** per ogni esercizio: apre la ricerca YouTube col nome (o un video scelto nel JSON)
- Schermo sempre acceso durante l'allenamento, ripresa della sessione se chiudi l'app
- Funziona **completamente offline** dopo la prima apertura: si apre subito dalla memoria del telefono
  (anche con segnale scarso) e si aggiorna da sola in background quando c'è rete

## Web app: installazione da Safari

L'app è una Progressive Web App: non passa dall'App Store.

1. Apri il link con **Safari**: `https://acidinucleici.github.io/trainone/`
2. Tocca **Condividi** → **Aggiungi a schermata Home**
3. Avviala dall'icona: si apre a schermo intero come un'app nativa

> Il deploy su GitHub Pages avviene in automatico (workflow `.github/workflows/pages.yml`)
> a ogni push su `main`. Se Pages non è ancora attivo: *Settings → Pages → Source: GitHub Actions*.

## Editor visivo a blocchi

Nella cartella [`editor/`](editor/) c'è un editor per creare e modificare la scheda senza scrivere JSON:
**https://acidinucleici.github.io/trainone/editor/** (anche dall'app: **{ } → Apri l'editor visivo**).

- Sessioni ed esercizi come blocchi espandibili: aggiungi, duplica (es. la sessione della settimana dopo),
  sposta su/giù, elimina; pause (`"type": "rest"`) come blocchi blu
- **Circuiti**: blocchi arancioni *Inizia circuito* e *Fine circuito*; gli esercizi in mezzo vengono rientrati
  e fanno parte del circuito. **+ Circuito** li crea già insieme, ＋ sul blocco *Fine circuito* aggiunge un esercizio
  dentro, ⧉ e ✕ sui blocchi del circuito duplicano o eliminano il circuito intero
- Scelta **Ripetizioni / Tempo**, recuperi con il valore ereditato mostrato come suggerimento
- "+ Da esercizio esistente" per riusare un esercizio già definito in un'altra sessione
- Validazione in tempo reale con le stesse regole dell'app, annulla/ripeti (Ctrl+Z), bozza salvata in automatico
- JSON generato sempre visibile (e modificabile); l'ordine delle chiavi segue la scheda di esempio
  e i campi sconosciuti vengono conservati
- **File → Salva nell'app** (stesso browser), **Copia JSON** (da incollare nell'app installata sulla Home), **Scarica .json**

La scheda di esempio *Full Body 8 settimane* è in [`editor/scheda-full-body.json`](editor/scheda-full-body.json).

## Configurazione JSON

Dall'app tocca **{ }** per modificare il JSON, caricarlo da file o da URL, esportarlo.
Puoi anche distribuire una configurazione con un link:

```
https://acidinucleici.github.io/trainone/?config=https://esempio.com/mio-programma.json
```

(il server che ospita il JSON deve consentire CORS, es. GitHub raw / Gist raw).

### Formato

```json
{
  "settings": { "autoAdvance": true, "beeps": true, "defaultRest": 60 },
  "sessions": [
    {
      "id": "upper",
      "name": "Upper body",
      "description": "Testo libero",
      "defaultRest": 60,
      "exercises": [
        { "name": "Push-up", "description": "Come eseguirlo", "sets": 3, "reps": 12, "rest": 60, "restAfter": 90 },
        { "name": "Plank", "sets": 3, "duration": 45, "rest": 30 },
        { "type": "rest", "name": "Pausa", "duration": 120 }
      ]
    }
  ]
}
```

| Campo esercizio | Significato |
|---|---|
| `name` | Nome (obbligatorio) |
| `description` | Descrizione / esecuzione |
| `sets` | Numero di serie (default 1) |
| `reps` | Ripetizioni: numero o testo (`"8-10"`, `"max"`) |
| `duration` | Durata in secondi → esercizio a tempo con timer |
| `weight` | Carico (testo libero) |
| `notes` | Note brevi |
| `image` | URL immagine opzionale |
| `videoQuery` | Testo della ricerca YouTube (default: nome + `videoSuffix`) |
| `video` | Link a un video preciso: sostituisce la ricerca |
| `rest` | Recupero in secondi tra le serie (default: `defaultRest`) |
| `restAfter` | Recupero dopo l'ultima serie (default: `rest`) |
| `type: "rest"` | Elemento di sola pausa, con `duration` |

### Circuiti

Un circuito è tutto ciò che sta tra un blocco `{"type": "circuitStart"}` e il successivo `{"type": "circuitEnd"}`
nella lista `exercises`. Gli esercizi in mezzo si fanno uno dopo l'altro (una volta per giro, `sets` viene ignorato)
e il tutto si ripete per il numero di giri; dentro un circuito si possono mettere anche pause (`"type": "rest"`).

```json
{ "type": "circuitStart", "name": "Circuito total body", "rounds": 3, "rest": 20, "roundRest": 60 },
{ "name": "Squat jump", "duration": 40 },
{ "name": "Push-up", "reps": 12 },
{ "name": "Plank", "duration": 40, "rest": 30 },
{ "type": "circuitEnd", "restAfter": 90 }
```

| Campo | Blocco | |
|---|---|---|
| `name`, `description` | `circuitStart` | Nome e descrizione del circuito (default "Circuito") |
| `rounds` | `circuitStart` | Numero di giri (default 1) |
| `rest` | `circuitStart` | Recupero tra un esercizio e l'altro, in secondi (default 0); un esercizio può avere il suo `rest` |
| `roundRest` | `circuitStart` | Recupero tra un giro e l'altro (default: `defaultRest` della sessione) |
| `autoStart` | `circuitStart` | Gli esercizi a tempo partono da soli, tranne il primo (default `true`) |
| `restAfter` | `circuitEnd` | Recupero dopo il circuito (default: `defaultRest` della sessione) |

Nel player un esercizio del circuito mostra il nome del circuito e "Giro 2 di 3 · 1/4".

| `settings` | |
|---|---|
| `autoAdvance` | A fine recupero passa da solo all'esercizio successivo (default `true`) |
| `beeps` | Segnali acustici (default `true`; su iPhone non suonano con l'interruttore silenzioso attivo) |
| `defaultRest` | Recupero di default in secondi (default `60`) |
| `videoSuffix` | Parole aggiunte al nome nella ricerca YouTube (default `"esercizio esecuzione"`, `""` per nessuna) |

Un esempio completo è in [`esempio.json`](esempio.json).

## Sviluppo locale

```
python3 -m http.server 8000
```
e apri `http://localhost:8000`.
