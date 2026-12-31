# Serverová část webu

Účet, známky hráčů, odehraná hřiště, návrhy oprav a jejich schvalování. Katalog
zůstává v gitu: server do něj nepíše, schválený návrh jen předá jako pull request.

| Soubor | K čemu je |
| --- | --- |
| `api.mjs`, `navrhy.mjs` | adresy, práva, pravidla návrhů |
| `auth.mjs` | ověření přihlášení (Firebase) |
| `sqlite.mjs`, `d1.mjs`, `schema.sql` | databáze v souboru, nebo Cloudflare D1 |
| `github.mjs` | založení pull requestu |
| `worker.mjs`, `node.mjs` | spuštění v Cloudflare Workers, nebo na vlastním serveru |

## Pravidla

- Bez přihlášení jde číst jen `GET /api/ratings`: `{ "achensee": { "average": 4.4, "count": 18 } }`.
- Známky i návrhy se zveřejní až po schválení ve správě na `/sprava/`.
- Správce je ten, jehož ověřený e-mail je v `ADMIN_EMAILS`. E-maily se neukládají.
- Nové hřiště a kartu, kterou katalog nezná, je po schválení potřeba doplnit ručně.
- Jeden člověk může mít nejvýš deset nevyřízených návrhů, příloha nejvýš 1,5 MB.

## Zapnutí v Cloudflare

1. Ve Firebase přidat `courses.fairsome.golf` do Authentication > Settings > Authorized domains.
2. Na GitHubu vytvořit fine-grained token jen pro tento repozitář s právem zápisu
   Contents a Pull requests.
3. Ve složce `server/`:

   ```bash
   npx wrangler login
   npx wrangler d1 create fairsome-courses --jurisdiction=eu   # vypsané database_id patří do wrangler.toml
   npx wrangler d1 execute DB --remote --file schema.sql
   npx wrangler deploy
   npx wrangler secret put ADMIN_EMAILS
   npx wrangler secret put GITHUB_TOKEN
   ```

   Uložení dat v EU jde zvolit jen při založení databáze. Nasazení patří do účtu Cloudflare, který spravuje doménu `fairsome.golf`: samo
   založí adresu `courses-api.fairsome.golf`. Záznamu `courses` se to nedotkne.

4. Do `web/config.json` doplnit `ucet`. Nastavení Firebase pro web není tajné:

   ```json
   "ucet": {
     "api": "https://courses-api.fairsome.golf/api",
     "sdk": "12.17.0",
     "firebase": { "apiKey": "…", "authDomain": "fairsome-d087b.firebaseapp.com", "projectId": "fairsome-d087b" }
   }
   ```

## Vlastní server

`node node.mjs` (Node 22.13 a novější) se stejnými proměnnými jako ve `wrangler.toml`, k tomu `DB_PATH`
a `PORT`. Poslouchá jen na 127.0.0.1, ven ho pustí nginx nebo Caddy. Data se z D1 převedou přes
`wrangler d1 export`. Databázi zálohovat mimo server, například Litestreamem.
