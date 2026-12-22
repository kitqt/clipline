# Set up the Discord app and the bot

People who use Clipline never have to do any of this. The owner of Clipline does it once. It is free.

**Already done for this copy of the code** (22 December 2026). These steps are only needed again for a different Discord app or a different host.

You need a Discord account with a confirmed email address, and a free [Cloudflare](https://dash.cloudflare.com/sign-up) account.

## 1. Create the Discord app

1. Open <https://discord.com/developers/applications>, sign in, and create an application called `Clipline`. People see this name. Give it the icon `resources/discord/icon.png`, a short description and a few tags. The description is shown in the bot's profile.
2. **OAuth2**, **Redirects**: add these three addresses exactly as they are. After signing in, Discord sends people back to Clipline on their own computer. There are three because another program may already be using one.

   ```
   http://127.0.0.1:53682/discord/callback
   http://127.0.0.1:53683/discord/callback
   http://127.0.0.1:53684/discord/callback
   ```

3. On the same page, turn on **Public Client**: Clipline runs on people's own computers and cannot keep a secret.
4. **Installation**: switch **User Install** off and leave **Guild Install** on. Under **Default Install Settings**, add `bot`, and the permissions **View Channels**, **Send Messages** and **Attach Files**.
5. **Bot**: add the banner `resources/discord/banner.png`. Leave **Public Bot** on and the three **Privileged Gateway Intents** off.
6. Copy the **Client ID** from **OAuth2** into `DISCORD_CLIENT_ID` in `src/shared/constants.ts`, and into `DISCORD_APP_ID` in `bot/wrangler.jsonc`. It is public.

**Never copy, share or add the Client Secret.** Clipline does not need it.

## 2. Put the bot online

In the folder `bot`:

```sh
npm ci
npx wrangler login
npx wrangler d1 create clipline                       # put the ID it shows into wrangler.jsonc
npx wrangler d1 migrations apply clipline --remote
npx wrangler deploy                                   # shows the bot's address
```

Put that address into `BOT_SERVICE` in `src/shared/constants.ts`. Others can see it, so give your Cloudflare subdomain a neutral name.

## 3. Give the bot its token

The token is a password: whoever has it can act as the bot in every server. It belongs in Cloudflare and nowhere else. Never put it in a file, a message or a chat.

1. In Discord's portal, on **Bot**, press **Reset Token** and copy the new one.
2. In Cloudflare, open **Workers & Pages**, `clipline-bot`, **Settings**, **Add variable**. Name it `DISCORD_BOT_TOKEN`, tick **Secret**, paste the token and deploy.
3. Open the bot's address in a browser. It should answer `{"ready":true}`. It has now also registered its commands.

If the token ever gets out, press **Reset Token** again and repeat this step. The old one stops working at once.

## 4. Tell Discord where the bot is

In Discord's portal, on **General Information**, put the bot's address followed by `/discord` into **Interactions Endpoint URL**, and save. Discord checks it right away and refuses to save if the bot does not answer properly.

## 5. Check that it works

1. In Clipline, open **Settings**, then **Discord**. Click **Add Clipline to a server**, and choose one.
2. In that server, type `/clipline channel` and choose a channel. The bot says hello there.
3. In Clipline, sign in with Discord and upload a clip.

| What you see | What to do |
|---|---|
| "Invalid OAuth2 redirect_uri" | An address from step 1 is missing or has a typing mistake. |
| "Unknown Application" | The Client ID is wrong. Copy it again. |
| The bot's address answers `not_ready` | The reason is next to it, for example a missing or wrong token. After fixing it, wait half a minute and open it again. |
| `/clipline` does not appear | Open the bot's address once, then restart Discord. The bot has to be in the server. |

## Changing the bot later

Run `npx wrangler d1 migrations apply clipline --remote` if there is a new file in `bot/migrations`, then `npx wrangler deploy`. Wait a minute, then open the bot's address until it answers `{"ready":true}` several times in a row: for a moment, the old and the new version both run and register their own commands. The token stays.
