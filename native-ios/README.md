# TrainOne – app nativa iOS

App iPhone che contiene la web app TrainOne (stessa interfaccia, stesso JSON, editor a blocchi incluso)
e aggiunge le funzioni che a una web app mancano:

| | Web app | App nativa |
|---|---|---|
| Bip con l'interruttore silenzioso attivo | no | **sì**, senza fermare la musica |
| Avviso a fine recupero con schermo bloccato | no | **notifica** |
| Schermo sempre acceso durante l'allenamento | dipende da iOS | **sì** |
| Vibrazione su 3-2-1 e fine timer | no | **sì** |
| Esporta / scarica JSON | condivisione web | foglio di condivisione iOS |
| Aprire un file .json da File/Mail/WhatsApp | no | **"Apri in TrainOne"** |

## Installazione con iloader

1. Scarica l'IPA sul computer:
   **https://github.com/acidinucleici/trainone/releases/download/ios-native-latest/TrainOne.ipa**
2. Collega l'iPhone via cavo, apri **iloader** e accedi con il tuo Apple ID.
3. Scegli **Import IPA** e seleziona `TrainOne.ipa`.
4. Sull'iPhone: *Impostazioni → Generali → VPN e gestione dispositivi* → autorizza il tuo Apple ID
   (e attiva *Privacy e sicurezza → Modalità sviluppatore* se richiesto).
5. Al primo allenamento consenti le **notifiche**.

Con un Apple ID gratuito la firma dura **7 giorni**: per rinnovarla ripeti l'installazione con iloader
(i dati dell'app restano, se il bundle id non cambia).

## Dati

L'app nativa ha una memoria sua: la prima volta carica la tua scheda con
**{ } → Apri l'editor visivo → File → Carica la scheda Full Body** e poi **File → Salva nell'app**,
oppure incolla il JSON in **{ }**, oppure apri un file `.json` con "Apri in TrainOne".

## Come è fatta

- `TrainOne/AppSchemeHandler.swift` serve i file della web app dal bundle all'indirizzo `app://trainone/`
- `TrainOne/WebViewController.swift` contiene la WKWebView e il ponte `window.webkit.messageHandlers.trainone`
  (`keepAwake`, `scheduleTimer`, `cancelTimer`, `haptic`, `share`, `copy`, `log`)
- `TrainOne/AppDelegate.swift` imposta la sessione audio (`playback` + `mixWithOthers`)
- `sync-web.sh` copia la web app (radice del repository) in `TrainOne/web` prima della build
- La build (`.github/workflows/native-ios.yml`) genera il progetto con XcodeGen, compila l'IPA non firmato,
  prova l'app sul simulatore (screenshot negli artifact) e pubblica la release `ios-native-latest`.
