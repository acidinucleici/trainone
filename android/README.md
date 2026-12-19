# TrainOne per Android

La stessa web app di TrainOne (radice del repository), dentro un'app Android nativa con:

- **schermo sempre acceso** durante l'allenamento;
- **notifica a fine recupero** anche a schermo bloccato;
- **vibrazione** sul 3-2-1 e a fine timer;
- **"Apri con TrainOne"** per i file `.json` e link `trainone://load?url=https://…`;
- **Esporta** con il foglio di condivisione di Android.

Richiede Android 8 o successivo; compilata per Android 16 (API 36).

## Installazione

1. Sul telefono apri
   https://github.com/acidinucleici/trainone/releases/download/android-latest/TrainOne.apk
   e scarica il file.
2. Apri il file scaricato. La prima volta Android chiede di **consentire l'installazione da
   questa fonte** (browser o app File): attivala e torna indietro.
3. Tocca **Installa**. Se compare Play Protect, scegli **Installa comunque**.
4. Al primo allenamento consenti le **notifiche**.

Gli aggiornamenti si installano allo stesso modo, sopra la versione precedente: i dati restano.

## Build

La build gira su GitHub Actions (`.github/workflows/android.yml`) a ogni push sul branch
`claude/ios-native`: compila l'APK, lo prova sull'emulatore Android 16 e lo pubblica nella
release `android-latest`. In locale: `gradle -p android assembleRelease` (serve l'Android SDK).

La web app viene copiata negli asset a ogni build (task `syncWeb`), servita da
`https://appassets.androidplatform.net/` e collegata al codice nativo con lo stesso ponte
`window.webkit.messageHandlers.trainone` dell'app iOS.

## Firma

L'APK è firmato con la chiave `keystore/trainone-sideload.p12` (password `trainone-sideload`),
salvata nel repository perché ogni build deve usare la stessa chiave, altrimenti Android non
installa gli aggiornamenti. Chi ha accesso al repository può firmare APK "TrainOne" con questa
chiave: va bene per un uso personale, non per una distribuzione pubblica. Per usare una chiave
propria imposta le variabili `TRAINONE_KEYSTORE`, `TRAINONE_KEYSTORE_PASSWORD` e
`TRAINONE_KEY_ALIAS` (ad esempio da secret di GitHub). Cambiare chiave richiede di
disinstallare la versione già presente.
