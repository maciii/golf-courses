# Web na vlastním serveru

GitHub web sestaví a vydá jako balík, server si ho sám stáhne. GitHub nemá na server
žádný přístup a server nic nesestavuje, takže nezatěžuje ostatní weby.

1. Každé sloučení do `main` spustí úlohu `balik` ve workflow. Ta uloží sestavený web do
   vydání (release) `web` jako `web-<commit>.tar.gz` a do `verze.txt` zapíše commit a kontrolní součet.
2. Na serveru cron uživatele `golfcourses` spouští `stahni.sh`. Skript porovná verzi,
   stáhne balík, ověří součet, povinné soubory a počet hřišť a přepne odkaz `aktualni`.
   Na disku jsou dvě verze, nezměněné soubory mají společné (hard link). Nové vydání vzniká
   předěláním té starší, zapisuje se jen to, co se změnilo. Změny pozná podle seznamu `OTISKY`.
   Ve `verze/` proto nic ručně neupravovat, změna by se projevila v obou verzích.
   Když by na disku zbylo méně než 2 GB, verze se odmítne a běží dál ta současná.
3. Apache vydává `/srv/fairsome/aktualni/web` jako obyčejné soubory.

## Založení

- Uživatel bez práv správce: `golfcourses`.
- Apache (správce): `sudo bash apache.sh <adresa> [další adresa ...]`. Přidá jeden soubor
  nastavení a certifikát přes `mod_md`, ostatní weby nemění. Zrušení: `sudo bash apache.sh --zrusit`.
  Přidaná adresa dostane certifikát, jakmile na server míří její DNS, a Apache ho použije
  po dalším načtení nastavení (`systemctl reload apache2`).
- Cron uživatele `golfcourses`: `*/5 * * * * $HOME/stahni.sh >> $HOME/stahni.log 2>&1`

## Provoz

- Stav: `cat /srv/fairsome/aktualni/VERZE`, `tail ~/stahni.log`.
- Zpět na předchozí verzi: `ln -sfn /srv/fairsome/verze/<starší> /srv/fairsome/aktualni`
  a vypnout cron, jinak se za chvíli stáhne nejnovější.
- Odmítnutá verze je v `/srv/fairsome/vadny`. Smazáním souboru se zkusí znovu.
- Záloha: GitHub drží dva poslední balíky ve vydání `web`. Web z nich jde rozbalit na
  jakýkoli server. Na GitHub Pages se už nevydává, limit je 1 GB.
