#!/bin/sh
# Installa l'APK sull'emulatore e fotografa home, editor e un recupero in corso.
set -x
APK="$1"; OUT="$2"
mkdir -p "$OUT"
adb install -r "$APK" || exit 1
adb shell pm grant app.trainone android.permission.POST_NOTIFICATIONS || true
adb logcat -c
shoot() {
  adb shell am force-stop app.trainone
  adb shell am start -W -n app.trainone/.MainActivity --es startPath "'$2'"
  sleep 10
  adb exec-out screencap -p > "$OUT/$1.png"
}
# primo avvio: WebView si inizializza (lento sull'emulatore)
adb shell am start -W -n app.trainone/.MainActivity
sleep 20
shoot 1-home ""
shoot 2-editor "editor/"
shoot 3-player "#demo-player"
adb logcat -d -s TrainOne:* chromium:E AndroidRuntime:E > "$OUT/logcat.txt" || true
cat "$OUT/logcat.txt"
# l'app non deve essere andata in crash
! grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"
