#!/bin/bash
# FairSome Golf Courses: web pro Apache vedle ostatnich webu.
# Prida jeden soubor do sites-available a slozku /srv/fairsome. Ostatni weby nemeni.
# Spusteni: sudo bash apache.sh <adresa> [dalsi adresa ...]    Zruseni: sudo bash apache.sh --zrusit
# Certifikat je spolecny. Dokud ho nova adresa nema, bezi puvodni adresy dal se starym.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo 'Spustte pres sudo.'; exit 1; }
CONF=/etc/apache2/sites-available/fairsome-courses.conf
if [ "${1:-}" = --zrusit ]; then
  a2dissite -q fairsome-courses || true
  rm -f "$CONF"
  apache2ctl configtest && systemctl reload apache2
  echo 'Zruseno. Slozka /srv/fairsome zustala, smaze se: rm -r /srv/fairsome'
  exit 0
fi
HOST=${1:-}
[ -n "$HOST" ] || { echo 'Chybi adresa webu.'; exit 1; }
for h in "$@"; do
  [[ "$h" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || { echo "Neplatna adresa: $h"; exit 1; }
done
id golfcourses >/dev/null
for m in md ssl headers deflate; do
  [ -e "/etc/apache2/mods-enabled/$m.load" ] || { echo "Chybi modul $m, nic jsem nezmenil."; exit 1; }
done
for h in "$@"; do
  if grep -RqiE "^\s*Server(Name|Alias)\s.*\b${h//./\\.}(\s|$)" /etc/apache2/sites-enabled --exclude=fairsome-courses.conf; then
    echo "Adresu $h uz ma jiny web, nic jsem nezmenil."; exit 1
  fi
done
apache2ctl configtest || { echo 'Nastaveni Apache ma chybu uz ted, nic jsem nezmenil.'; exit 1; }
install -d -o golfcourses -g golfcourses -m 755 /srv/fairsome
ZALOHA=
if [ -e "$CONF" ]; then ZALOHA="/root/fairsome-courses.conf.$(date +%s)"; cp "$CONF" "$ZALOHA"; fi
echo "MDomain $*" > "$CONF"
for h in "$@"; do
# Zkusebni adresy se nesmi dostat do vyhledavacu.
NOINDEX='Header always set X-Robots-Tag "noindex"'
[ "$h" != courses.fairsome.golf ] || NOINDEX=
cat >> "$CONF" <<KONEC

<VirtualHost *:80>
  ServerName $h
  RedirectMatch permanent "^/(?!\.well-known/acme-challenge/)(.*)" "https://$h/\$1"
</VirtualHost>

<VirtualHost *:443>
  ServerName $h
  SSLEngine on
  DocumentRoot /srv/fairsome/aktualni/web
  <Directory /srv/fairsome>
    Options FollowSymLinks
    AllowOverride None
    Require all granted
    DirectoryIndex index.html
    FileETag MTime Size
  </Directory>
  <Files "_headers">
    Require all denied
  </Files>
  ErrorDocument 404 /404.html
  AddDefaultCharset utf-8
  AddType application/json .json
  AddType text/javascript .js .mjs
  AddCharset utf-8 .json .js .mjs .css .svg .xml
  AddOutputFilterByType DEFLATE text/html text/css text/javascript application/json image/svg+xml application/xml text/plain
  RequestHeader edit "If-None-Match" '^"(.*)-gzip"$' '"\$1-gzip", "\$1"'
  Header always set Access-Control-Allow-Origin "*"
  # no-transform: Cloudflare nesmi stranky prepisovat (napr. e-maily klubu).
  Header set Cache-Control "max-age=600, no-transform"
  Header always set X-Content-Type-Options "nosniff"
  $NOINDEX
  ErrorLog \${APACHE_LOG_DIR}/fairsome-courses-error.log
  CustomLog \${APACHE_LOG_DIR}/fairsome-courses-access.log combined
</VirtualHost>
KONEC
done
a2ensite -q fairsome-courses
if ! apache2ctl configtest; then
  if [ -n "$ZALOHA" ]; then cp "$ZALOHA" "$CONF"; else a2dissite -q fairsome-courses; rm -f "$CONF"; fi
  echo 'Kontrola neprosla, nastaveni jsem vratil. Apache bezi beze zmeny.'; exit 1
fi
systemctl reload apache2
echo 'Cekam na certifikat (nejvys 3 minuty)...'
for i in $(seq 18); do
  sleep 10
  if [ -s "/etc/apache2/md/staging/$HOST/pubcert.pem" ] || [ -s "/etc/apache2/md/domains/$HOST/pubcert.pem" ]; then
    systemctl reload apache2; echo 'Certifikat je.'; break
  fi
  [ "$i" -lt 18 ] || echo 'Certifikat zatim neni, ostatni weby bezi dal. Napiste Claudovi.'
done
echo 'HOTOVO'
