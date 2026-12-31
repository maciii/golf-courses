/** Schválenou změnu předá do katalogu jako pull request. Do hlavní větve sám nezapisuje. */
const toBase64 = (bytes) => {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}
const fromBase64 = (text) => new TextDecoder().decode(Uint8Array.from(atob(text.replace(/\s/g, '')), (c) => c.charCodeAt(0)))

export function githubPublisher({ token, repo, fetch = globalThis.fetch }) {
  async function call(method, path, body) {
    const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`, accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28', 'user-agent': 'fairsome-golf-courses',
      },
      body: body && JSON.stringify(body),
    })
    if (response.status === 404 && method === 'GET') return null
    if (!response.ok) throw new Error(`GitHub ${method} ${path}: ${response.status}`)
    return response.json()
  }

  return {
    async read(path) {
      const file = await call('GET', `contents/${path}?ref=main`)
      return file && fromBase64(file.content)
    },
    async propose({ branch, title, body, files }) {
      const main = await call('GET', 'git/ref/heads/main')
      const base = await call('GET', `git/commits/${main.object.sha}`)
      const tree = []
      for (const { path, content } of files) {
        const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content
        const blob = await call('POST', 'git/blobs', { content: toBase64(bytes), encoding: 'base64' })
        tree.push({ path, mode: '100644', type: 'blob', sha: blob.sha })
      }
      const next = await call('POST', 'git/trees', { base_tree: base.tree.sha, tree })
      const commit = await call('POST', 'git/commits', { message: title, tree: next.sha, parents: [main.object.sha] })
      await call('POST', 'git/refs', { ref: `refs/heads/${branch}`, sha: commit.sha })
      const pull = await call('POST', 'pulls', { title, body, head: branch, base: 'main' })
      return pull.html_url
    },
  }
}
