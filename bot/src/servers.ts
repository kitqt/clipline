import { asPerson, failure } from './discord'
import { Refusal, type Host } from './host'
import { accessToken, whoIs } from './person'

/** The servers that the person is in and that have a clips channel. Their other servers are not mentioned or kept anywhere. */
export async function listServers(request: Request, host: Host): Promise<Response> {
  const token = accessToken(request)
  const [person, answer] = await Promise.all([whoIs(token, host), asPerson(host, '/users/@me/guilds', token)])
  // They took back the permission to see their servers.
  if (answer.status === 401 || (answer.status === 403 && !answer.addressBlocked)) throw new Refusal(401, 'signed_out')
  if (!answer.ok) throw failure(answer)
  const names = new Map((answer.body as unknown as { id: string; name: string }[]).map(({ id, name }) => [id, name]))
  const servers = await host.store.servers([...names.keys()], person.id)
  return Response.json({
    // Names are not unique. With the ID, the app can tell whether somebody else signed in.
    id: person.id,
    name: person.name,
    servers: servers.map(({ id, channelId, channel, isBlocked }) => ({ id, name: names.get(id), channelId, channel, blocked: isBlocked })),
  })
}
