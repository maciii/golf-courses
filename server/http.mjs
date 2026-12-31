/** Převod požadavku z `node:http` na Request a odpovědi zpátky. */
const LIMIT = 2 * 1024 * 1024

export async function serve(api, incoming, outgoing) {
  const chunks = []
  let size = 0
  for await (const chunk of incoming) {
    size += chunk.length
    if (size > LIMIT) {
      outgoing.writeHead(413, { connection: 'close' }).end()
      return
    }
    chunks.push(chunk)
  }
  const plain = incoming.method === 'GET' || incoming.method === 'HEAD'
  const response = await api(new Request(`http://localhost${incoming.url}`, {
    method: incoming.method, headers: new Headers(incoming.headers), body: plain || size === 0 ? undefined : Buffer.concat(chunks),
  }))
  outgoing.writeHead(response.status, Object.fromEntries(response.headers))
  outgoing.end(Buffer.from(await response.arrayBuffer()))
}
