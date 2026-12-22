# Clipline bot

The small online service behind the Clipline bot. It answers the bot's commands in Discord and posts clips for the members of a server.

It holds the bot's token, which is why it exists: a token inside the desktop app could be copied by anyone. Clips pass through it and are not stored.

| Request | What it does |
|---|---|
| `GET /` | Registers the bot's commands with Discord if needed, and says whether the bot is ready |
| `POST /discord` | Commands from Discord. Anything Discord did not sign is refused |
| `GET /v1/servers` | The servers of a signed-in person that have a clips channel |
| `POST /v1/servers/:id/clips` | Posts a clip. The body is the file; its name and message are in the `X-Clip` header, as base64url of JSON |

The app sends the person's Discord sign-in with every request. Before posting, the service checks that this sign-in was made for Clipline, that the person is in the server right now, that they are not blocked, timed out or still waiting to be admitted, and that they posted fewer than 60 clips there in this hour. It writes the last line of the message itself, with the name of whoever posted, and nobody can be pinged.

- Every refusal has a code, in the body and in the `X-Error` header. They are explained in `src/host.ts`.
- `src/cloudflare.ts` is the only file that knows about Cloudflare. Everything else uses web standards, so moving means writing one more file like it.
- `migrations/` is the database. Never change a file that has been applied; add a new one.
- The tests are in `tests/unit/bot-service.test.ts`. They run this code against a pretend Discord.

Setting it up and changing it: [docs/discord-app-setup.md](../docs/discord-app-setup.md).
