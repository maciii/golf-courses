/** Spuštění v Cloudflare Workers. Nastavení je ve `wrangler.toml` a v tajných proměnných. */
import { openD1 } from './d1.mjs'
import { fromEnv } from './env.mjs'

let api
export default {
  fetch(request, env) {
    api ??= fromEnv(env, openD1(env.DB))
    return api(request)
  },
}
