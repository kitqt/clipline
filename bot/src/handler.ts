// Every request to the bot service starts here.
import { answerCommand, prepare } from './commands'
import { Refusal, type Host } from './host'
import { listServers } from './servers'
import { postClip } from './upload'

export async function handle(request: Request, host: Host): Promise<Response> {
  const route = `${request.method} ${new URL(request.url).pathname}`
  try {
    if (route === 'GET /') return await prepare(host).then(() => Response.json({ ready: true }))
    if (route === 'POST /discord') return await answerCommand(request, host)
    if (route === 'GET /v1/servers') return await listServers(request, host)
    const [, serverId] = /^POST \/v1\/servers\/(\d{5,20})\/clips$/.exec(route) ?? []
    if (serverId) return await postClip(request, serverId, host)
    return Response.json({ error: 'not_found' }, { status: 404 })
  } catch (error) {
    if (error instanceof Refusal) {
      const { status, code, detail, retryAfterMs } = error
      const retry: Record<string, string> = retryAfterMs === null ? {} : { 'Retry-After': String(Math.ceil(retryAfterMs / 1000)) }
      // A refusal in the middle of an upload can cut the connection before the body arrives. The headers still get through.
      return Response.json({ error: code, detail, ...(retryAfterMs === null ? {} : { retryAfterMs }) }, { status, headers: { 'X-Error': code, ...retry } })
    }
    // Only the kind of error: its message could repeat something private.
    host.log('failed', { error: error instanceof Error ? error.name : 'unknown' })
    return Response.json({ error: 'failed' }, { status: 500 })
  }
}
