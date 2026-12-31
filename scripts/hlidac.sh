#!/usr/bin/env bash
# Ověří, že web odpovídá, vydává data a má poslední vydanou verzi (viz server/nasazeni/README.md).
set -uo pipefail
WEB=${WEB:-https://courses.fairsome.golf}
REPO=${GITHUB_REPOSITORY:-maciii/golf-courses}
ZPOZDENI=${ZPOZDENI:-1800}   # tolik sekund má server na stažení nové verze
PAUZA=${PAUZA:-60}

kontrola() {
  local cesta sestaveno vydani
  for cesta in / /index.json /presmerovani.json; do
    curl -fsS -m 30 -o /dev/null "$WEB$cesta" || { echo "Neodpovídá $WEB$cesta"; return 1; }
  done
  sestaveno=$(curl -fsS -m 30 "$WEB/meta.json" | jq -re .builtAt) || { echo 'meta.json nejde přečíst'; return 1; }
  # Vydaná verze a její stáří. Kdy vznikla, říká čas nahrání souboru meta.json do vydání.
  vydani=$(curl -fsSL -m 30 "https://github.com/$REPO/releases/download/web/meta.json" | jq -re .builtAt) ||
    { echo 'Vydání na GitHubu nejde přečíst'; return 1; }
  if [ "$sestaveno" != "$vydani" ] && [ $(($(date +%s) - $(date -d "$vydani" +%s))) -gt "$ZPOZDENI" ]; then
    echo "Na webu je verze z $sestaveno, vydaná je z $vydani. Stahování na serveru nejspíš stojí."
    return 1
  fi
  echo "V pořádku, verze z $sestaveno"
}

# Jedno zaváhání sítě není výpadek, hlásí se až třetí neúspěch po sobě.
for pokus in 1 2 3; do
  kontrola && exit 0
  [ "$pokus" = 3 ] || sleep "$PAUZA"
done
echo '::error::Web courses.fairsome.golf není v pořádku, podrobnosti výše.'
exit 1
