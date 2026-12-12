# TrainOne

App per iPhone per gestire sessioni di allenamento configurate tramite JSON.
Nel repository ci sono due versioni con le stesse funzioni e lo stesso formato JSON:

- **App nativa iOS** (SwiftUI) in [`ios/`](ios/) – da installare con AltStore (gratis)
- **Web app (PWA)** nella radice – alternativa che si installa da Safari

## App nativa: installazione con AltStore (gratis)

Link diretto all'ultima build (file `.ipa` non firmato, generato da GitHub Actions a ogni modifica):

**https://github.com/acidinucleici/trainone/releases/download/ios-latest/TrainOne.ipa**

Una tantum:
1. Sul computer (Windows o Mac) installa **AltServer** da https://altstore.io e, con l'iPhone collegato via cavo,
   installa **AltStore** sull'iPhone accedendo con il tuo Apple ID (gratuito).
2. Sull'iPhone: *Impostazioni → Generali → VPN e gestione dispositivi* → autorizza il tuo Apple ID.
3. Sull'iPhone: *Impostazioni → Privacy e sicurezza → Modalità sviluppatore* → attiva (richiede riavvio).

Installare TrainOne:
1. Apri il link qui sopra in Safari sull'iPhone e scarica `TrainOne.ipa` (finisce in *File → Download*).
2. Apri AltStore → *My Apps* → **+** → scegli `TrainOne.ipa`.

Aggiornamenti automatici (facoltativo): in AltStore → *Sources* → **+** aggiungi
`https://github.com/acidinucleici/trainone/releases/download/ios-latest/altstore-source.json`.

> Con un Apple ID gratuito la firma dura **7 giorni**: AltStore la rinnova da solo quando
> l'iPhone è sulla stessa rete Wi-Fi del computer con AltServer acceso
> (o apri AltStore → *My Apps* → *Refresh All*). Limite Apple: massimo 3 app sideloaded.
> In alternativa ad AltStore puoi usare **Sideloadly** dal computer, con lo stesso `.ipa`.

Funzioni in più rispetto alla web app: notifica a fine recupero anche con schermo bloccato,
bip anche con l'interruttore silenzioso, vibrazione, apertura diretta di file `.json`
("Apri in TrainOne" da File/Mail/WhatsApp) e link `trainone://load?url=https://…/programma.json`.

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
