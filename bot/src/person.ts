import { asPerson, failure } from './discord'
import { Refusal, type Host } from './host'

export interface Person {
  id: string
  name: string
}

export function accessToken(request: Request): string {
  const [, token] = /^Bearer ([\w.~+/=-]{1,500})$/.exec(request.headers.get('Authorization') ?? '') ?? []
  if (!token) throw new Refusal(401, 'signed_out')
  return token
}

/** The person behind a Discord sign-in. */
export async function whoIs(token: string, host: Host): Promise<Person> {
  const answer = await asPerson(host, '/oauth2/@me', token)
  if (answer.status === 401) throw new Refusal(401, 'signed_out')
  if (!answer.ok) throw failure(answer)
  const { application, user } = answer.body as { application?: { id?: string }; user?: { id?: string; username?: string; global_name?: string | null } }
  // A sign-in that someone gave to a different app must not work here.
  if (application?.id !== host.appId || !user?.id) throw new Refusal(401, 'signed_out')
  return { id: user.id, name: user.global_name || user.username || '' }
}
