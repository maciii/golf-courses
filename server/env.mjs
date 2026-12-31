/** Z proměnných prostředí složí API, stejně pro Workers i Node. */
import { createApi } from './api.mjs'
import { firebaseAuth } from './auth.mjs'
import { githubPublisher } from './github.mjs'
import { siteCatalogue } from './katalog.mjs'

const list = (text) => (text ?? '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)

export function fromEnv(env, db) {
  const admins = list(env.ADMIN_EMAILS)
  return createApi({
    db,
    verify: firebaseAuth({ projectId: env.FIREBASE_PROJECT_ID }),
    catalogue: siteCatalogue({ url: env.SITE_URL }),
    publisher: env.GITHUB_TOKEN ? githubPublisher({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPO }) : null,
    isAdmin: ({ email }) => email !== '' && admins.includes(email.toLowerCase()),
    origins: list(env.ORIGINS),
    site: env.SITE_URL,
  })
}
