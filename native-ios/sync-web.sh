#!/bin/sh
# Copia la web app (radice del repository) dentro l'app nativa.
# Lo esegue la build su GitHub Actions; in locale lancialo prima di aprire Xcode.
set -e
cd "$(dirname "$0")"
rm -rf TrainOne/web
mkdir -p TrainOne/web
cp -R ../index.html ../app.js ../config.js ../style.css ../esempio.json ../manifest.webmanifest \
      ../icons ../editor TrainOne/web/
echo "Web app copiata in native-ios/TrainOne/web"
