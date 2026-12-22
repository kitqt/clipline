# How the code fits together

Clipline is an Electron app. `src/main` runs the engine, files and Discord. `src/renderer` is the interface. They talk only through the channels in `src/shared/ipc.ts`. `bot/` is a small online service, separate from the app: it holds the bot's token and posts clips for members of a server.

- **Shared shapes:** `src/shared/types.ts` (data), `src/shared/ipc.ts` (calls and events), `src/shared/constants.ts`, `src/shared/bitrate.ts` (size fitting), `src/shared/errors.ts` (`AppError`, for messages people see).
- **Main process:** every module implements an interface from `src/main/contracts.ts` and is created by a factory function that receives what it needs as arguments. Modules never import each other. `src/main/index.ts` connects them.
- **Discord:** `src/main/discord` signs people in (`oauth.ts`, `service.ts`) and sends clips to the bot service (`botClient.ts`, `uploadQueue.ts`). The service checks who may post and writes the message. Its answers and their meaning are in `bot/src/host.ts`.
- **Events:** use `Emitter` from `src/main/emitter.ts`.
- **Frame:** `src/renderer/src/shell` holds the bar at the top (pages, uploads, microphone, screenshot, record, save), the line at the bottom (clipping, scene, quality, disk) and the messages. They are on every page, so pages do not repeat them.
- **Look:** colours, sizes and themes come only from `styles/tokens.css`. Dark, black and light themes, five palettes and five classic colours all have to work. A palette that tints the dark theme also needs its frame colour in `src/main/window.ts`, so never write a raw colour.
- **Icons:** the symbol is in `scripts/mark.cjs`. `make-app-icon.cjs` and `make-bot-pictures.cjs` draw the pictures from it.
- **Shared parts:** `components/ui.tsx` (controls), `components/Menu.tsx` (menus, popovers), `data-tip="..."` on any element (tooltip), `components/useClipActions.tsx` (everything that can be done to clips), `components/useCapture.ts`, `components/ServerList.tsx` and `lib/servers.ts` (Discord servers, and the words about them), `lib/live.ts` (numbers, sound, storage, devices), `lib/preview.ts` (the engine's live picture; it is drawn above the page and steps aside for menus and dialogs).
- **Interface:** pages read app-wide state with `useApp()` from `lib/store.tsx`, call the main process with `call()` from `lib/api.ts`, and use the controls in `components/ui.tsx` and the variables in `styles/tokens.css`.

## Rules

- Messages people see are plain English, sentence case, and say what to do next. No jargon: no "webhook", "OAuth", "buffer", "bitrate" or "codec" in the interface.
- Throw `AppError(code, message)` for anything a person can act on.
- Never log or send to the interface: Discord tokens and authorization codes. The bot's token exists only in Cloudflare: never in the app, this code, a log or a chat.
- No new packages without agreement. Prefer Node and platform features.
- Works on macOS and Windows: use `node:path`, never assume `/`, and never assume a file can be renamed while open.
- Tests are in `tests/unit/<area>.test.ts` (Vitest) and avoid real time and real network. `tests/helpers` has a pretend Discord, and runs the real bot service against it.

## Commands

    npm run typecheck
    npm test
    npm run dev:fake                      # whole app with a stand-in engine
    npm run ui -- --port 5201             # interface only, with mock data
    npm run shot -- "http://127.0.0.1:5201/?page=library" .shots/library.png
