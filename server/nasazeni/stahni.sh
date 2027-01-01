#!/usr/bin/env bash
# Stáhne poslední hotový web z GitHubu a přepne na něj. Spouští ho cron uživatele golfcourses.
# Web se sestavuje na GitHubu (úloha balik), server ho jen rozbalí. Potřebuje curl, tar a python3.
set -euo pipefail
# Apache čte web pod jiným účtem.
umask 022

ROOT=${FAIRSOME_ROOT:-/srv/fairsome}
URL=${FAIRSOME_URL:-https://github.com/maciii/golf-courses/releases/download/web}

# Pod tuhle rezervu se disk nezaplní, sdílí ho i ostatní weby na serveru.
REZERVA_MB=${FAIRSOME_REZERVA_MB:-2000}
ROZBALIT=$(cat <<'PYTHON'
import hashlib, os, sys, tarfile
new, now, reserve = sys.argv[1], sys.argv[2], int(sys.argv[3]) * 1000000

def prints(version):
    try:
        with open(version + '/OTISKY') as file:
            return {path: digest for digest, path in (line.rstrip('\n').split(' ', 1) for line in file)}
    except OSError:
        return {}

def remove(path):
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass

# `have` je předminulé vydání, které se tu předělává, `live` je běžící web. Soubory se
# porovnávají jen podle otisků, čtení z disku by na tomhle serveru trvalo hodinu.
have, live = prints(new), prints(now)
after, made = {}, set()
kept = linked = written = 0
with tarfile.open(fileobj=sys.stdin.buffer, mode='r|') as tar:
    for item in tar:
        tar.members = []
        if item.isdir():
            continue
        path = os.path.normpath(item.name)
        if not item.isfile() or path.startswith(('/', '..')):
            sys.exit('Nečekaná položka v balíku: ' + item.name)
        body = tar.extractfile(item).read()
        digest = after[path] = hashlib.blake2b(body, digest_size=16).hexdigest()
        if have.get(path) == digest:
            kept += 1
            continue
        target = os.path.join(new, 'web', path)
        folder = os.path.dirname(target)
        if folder not in made:
            os.makedirs(folder, exist_ok=True)
            made.add(folder)
        # Nejdřív smazat: soubor může být společný s běžícím webem a přepsat se nesmí.
        if path in have:
            remove(target)
        if live.get(path) == digest:
            try:
                os.link(os.path.join(now, 'web', path), target)
                linked += 1
                continue
            except OSError:
                pass
        if written % 500 == 0:
            disk = os.statvfs(new)
            if disk.f_bavail * disk.f_frsize < reserve:
                sys.exit('Na disku dochází místo')
        with open(target, 'xb') as file:
            file.write(body)
        written += 1
gone = have.keys() - after.keys()
for path in gone:
    target = os.path.join(new, 'web', path)
    remove(target)
    try:
        os.removedirs(os.path.dirname(target))
    except OSError:
        pass
with open(new + '/OTISKY', 'w') as file:
    file.writelines(f'{digest} {path}\n' for path, digest in after.items())
print(f'Souborů ponecháno {kept}, odkázáno {linked}, zapsáno {written}, smazáno {len(gone)}')
PYTHON
)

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
# Na disku jsou nejvýš dvě verze: běžící web a ta před ním. Starší se předělá na novou, takže
# se zapisuje jen to, co se změnilo. Nezměněné soubory mají obě verze společné (hard link).
DNES=$(readlink -f "$ROOT/aktualni" 2>/dev/null || true)
STARA=
while read -r d; do
  [ "$(readlink -f "$d")" != "$DNES" ] || continue
  if [ -z "$STARA" ] && [ -s "$d/OTISKY" ]; then STARA=$d; else rm -rf "$d"; fi
done < <(find "$ROOT/verze" -mindepth 1 -maxdepth 1 -type d | sort -r)
[ -z "$STARA" ] || mv "$STARA" "$NEW.tmp"
mkdir -p "$NEW.tmp/web"
gzip -dc "$ROOT/balik.tar.gz" | python3 -c "$ROZBALIT" "$NEW.tmp" "${DNES:-/nic}" "$REZERVA_MB" || vadny 'Balík nejde rozbalit'

for file in index.html index.json meta.json presmerovani.json 404.html; do
  [ -s "$NEW.tmp/web/$file" ] || vadny "V balíku chybí $file"
done
pocet() { python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))))' "$1/index.json"; }
BUDE=$(pocet "$NEW.tmp/web") || vadny 'index.json nejde přečíst'
JE=$(pocet "$ROOT/aktualni/web" 2>/dev/null || echo 0)
# Náhlý úbytek hřišť znamená chybu v sestavení. Úmyslný úbytek: smazat `vadny` a spustit s FAIRSOME_UBYTEK=1.
[ $((BUDE * 10)) -ge $((JE * 9)) ] || [ -n "${FAIRSOME_UBYTEK:-}" ] || vadny "Hřišť by ubylo z $JE na $BUDE"
echo "$SHA" > "$NEW.tmp/VERZE"
mv "$NEW.tmp" "$NEW"

# Přepnutí je jeden přejmenovaný odkaz, návštěvník nikdy neuvidí rozpracovaný web.
ln -sfn "$NEW" "$ROOT/aktualni.novy"
mv -T "$ROOT/aktualni.novy" "$ROOT/aktualni"
rm -f "$ROOT/vadny"
echo "$(date -u +%FT%TZ) Vydáno ${SHA:0:7}, hřišť $BUDE"
