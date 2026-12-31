#!/usr/bin/env bash
# Stáhne poslední hotový web z GitHubu a přepne na něj. Spouští ho cron uživatele golfcourses.
# Web se sestavuje na GitHubu (úloha balik), server ho jen rozbalí. Potřebuje curl, tar a python3.
set -euo pipefail

ROOT=${FAIRSOME_ROOT:-/srv/fairsome}
URL=${FAIRSOME_URL:-https://github.com/maciii/golf-courses/releases/download/web}

mkdir -p "$ROOT/verze"
exec 9>"$ROOT/stahni.lock"
flock -n 9 || exit 0
konec() { echo "$(date -u +%FT%TZ) $1"; exit 1; }

read -r SHA SOUCET < <(curl -fsSL --retry 2 -m 30 "$URL/verze.txt") || konec 'Ukazatel verze nejde stáhnout'
[[ "$SHA" =~ ^[0-9a-f]{40}$ && "$SOUCET" =~ ^[0-9a-f]{64}$ ]] || konec 'Ukazatel verze má špatný tvar'
[ "$(cat "$ROOT/aktualni/VERZE" 2>/dev/null || true)" = "$SHA" ] && exit 0
# Balík, který neprošel, se nestahuje dokola. Další pokus: smazat soubor `vadny`.
[ "$(cat "$ROOT/vadny" 2>/dev/null || true)" = "$SHA $SOUCET" ] && exit 0

NEW="$ROOT/verze/$(date -u +%Y%m%d%H%M%S)-${SHA:0:7}"
trap 'rm -rf "$NEW.tmp" "$ROOT/balik.tar.gz"' EXIT
rm -rf "$ROOT"/verze/*.tmp
curl -fsSL --retry 2 -m 600 -o "$ROOT/balik.tar.gz" "$URL/web-$SHA.tar.gz" || konec 'Balík nejde stáhnout'
vadny() { echo "$SHA $SOUCET" > "$ROOT/vadny"; konec "$1"; }
echo "$SOUCET  $ROOT/balik.tar.gz" | sha256sum --quiet -c - || vadny 'Balík nemá správný kontrolní součet'
mkdir -p "$NEW.tmp/web"
tar -xzf "$ROOT/balik.tar.gz" -C "$NEW.tmp/web" --no-same-owner --no-same-permissions

for file in index.html index.json meta.json presmerovani.json 404.html; do
  [ -s "$NEW.tmp/web/$file" ] || vadny "V balíku chybí $file"
done
pocet() { python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))))' "$1/index.json"; }
BUDE=$(pocet "$NEW.tmp/web") || vadny 'index.json nejde přečíst'
JE=$(pocet "$ROOT/aktualni/web" 2>/dev/null || echo 0)
# Náhlý úbytek hřišť znamená chybu v sestavení. Úmyslný úbytek: smazat `vadny` a spustit s FAIRSOME_UBYTEK=1.
[ $((BUDE * 10)) -ge $((JE * 9)) ] || [ -n "${FAIRSOME_UBYTEK:-}" ] || vadny "Hřišť by ubylo z $JE na $BUDE"
echo "$SHA" > "$NEW.tmp/VERZE"
chmod -R u=rwX,go=rX "$NEW.tmp"
mv "$NEW.tmp" "$NEW"

# Přepnutí je jeden přejmenovaný odkaz, návštěvník nikdy neuvidí rozpracovaný web.
ln -sfn "$NEW" "$ROOT/aktualni.novy"
mv -T "$ROOT/aktualni.novy" "$ROOT/aktualni"
rm -f "$ROOT/vadny"
echo "$(date -u +%FT%TZ) Vydáno ${SHA:0:7}, hřišť $BUDE"

# Zůstává aktuální a předchozí verze.
find "$ROOT/verze" -mindepth 1 -maxdepth 1 -type d | sort -r | tail -n +3 | xargs -r rm -rf
