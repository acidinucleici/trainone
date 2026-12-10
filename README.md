# TrainOne

App per iPhone (PWA) per gestire sessioni di allenamento configurate tramite JSON.

- Elenco sessioni → dettaglio → player esercizio per esercizio
- Pulsanti **Indietro / Avanti** (o swipe) per muoversi tra esercizi e serie
- Arrivati a un **recupero** parte in automatico un timer con il tempo configurato
  (pausa, ±15 s, salta; bip negli ultimi 3 secondi e passaggio automatico all'esercizio successivo)
- Esercizi **a tempo** (`duration`) con timer da avviare
- Schermo sempre acceso durante l'allenamento, ripresa della sessione se chiudi l'app
- Funziona offline dopo la prima apertura

## Installazione su iPhone (link diretto)

L'app è una Progressive Web App: non passa dall'App Store.

1. Apri il link con **Safari**: `https://acidinucleici.github.io/trainone/`
2. Tocca **Condividi** → **Aggiungi a schermata Home**
3. Avviala dall'icona: si apre a schermo intero come un'app nativa

> Il deploy su GitHub Pages avviene in automatico (workflow `.github/workflows/pages.yml`)
> a ogni push su `main`. Se Pages non è ancora attivo: *Settings → Pages → Source: GitHub Actions*.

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
| `rest` | Recupero in secondi tra le serie (default: `defaultRest`) |
| `restAfter` | Recupero dopo l'ultima serie (default: `rest`) |
| `type: "rest"` | Elemento di sola pausa, con `duration` |

| `settings` | |
|---|---|
| `autoAdvance` | A fine recupero passa da solo all'esercizio successivo (default `true`) |
| `beeps` | Segnali acustici (default `true`; su iPhone non suonano con l'interruttore silenzioso attivo) |
| `defaultRest` | Recupero di default in secondi (default `60`) |

Un esempio completo è in [`esempio.json`](esempio.json).

## Sviluppo locale

```
python3 -m http.server 8000
```
e apri `http://localhost:8000`.
