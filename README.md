# Clipline

Something good just happened on your screen? Press a shortcut, and Clipline saves the last few seconds as a video. It keeps the clip on your computer and, if you want, posts it to a Discord channel.

- **Saves what already happened.** While clipping is on, Clipline remembers the last moments: 5 seconds to 10 minutes, you choose. Nothing becomes a file until you press the shortcut. You can also record from start to stop, mark moments as you go, and take screenshots.
- **Your own library.** Search, sort and filter clips, put them in collections, and work on many at once. They are normal video files in a normal folder. Deleting a clip also removes its file, after asking you, and can be undone.
- **A simple editor.** Cut out parts, change the speed, the sound or the shape (for phones, for example), add text, and save the result as a new clip, a GIF or a sound file. The original is never changed.
- **Discord, if you like.** Add the Clipline bot to a server once, and everyone there can post their clips to its clips channel. Send clips yourself, or let Clipline send every new clip. A switch on every page turns that off, or pauses it just for this session.
- **You choose what it shows.** Your whole screen, one window or a scene: pick it from pictures on the **Capture** page, much like sharing your screen in Discord.
- **Light on your PC.** Your graphics card's own video chip makes the clips. The live picture stops while you play, and what is not needed is switched off.
- **More than one picture.** Put your screen, a game, a webcam, images and text together in scenes, with a sound mixer, green screen and noise suppression.
- **As simple or as detailed as you want.** The usual settings are few and explained. Turn on **Advanced settings** for video codecs, quality, sound tracks, file names and more.
- **Your colours.** Glacier is the standard look. Afterglow, Apex, Velvet and Original mint are under **Settings**, **Appearance & app**, with dark, black and light themes.

There is no account, no advertising and no live streaming. Everything stays on your computer unless you post it.

> **Clipline is still being built.** There is no finished release yet. It is being developed on a Mac with Apple Silicon. **The Windows version has only been tried out briefly so far.**

## Install

Installers will be on this project's **Releases** page. Only download Clipline from there.

| Your computer | File |
|---|---|
| Mac with Apple Silicon (M1 or newer), macOS 13 or later | `Clipline-…-mac-arm64.dmg` |
| Mac with an Intel processor, macOS 13 or later | `Clipline-…-mac-x64.dmg` |
| Windows 10 or 11, 64-bit | `Clipline-…-windows-setup.exe` |

Not sure which Mac you have? Open the Apple menu and choose **About This Mac**.

### Why your computer warns you

Developers can pay every year for a certificate that tells Macs and Windows PCs who made an app. Clipline does not have one yet, so your computer cannot tell who made it, and says so. The warning does not mean that something was found. It also does not mean that someone checked it. Continue only if you downloaded the file from this project's Releases page and you trust this project.

**On a Mac**

1. Open the `.dmg` file and drag Clipline to **Applications**.
2. Open Clipline. A message says that Apple could not check it. Click **Done**.
3. Open **System Settings**, then **Privacy & Security**, and scroll down. Next to the line about Clipline, click **Open Anyway** and confirm.

You do this once for each version you install. After an update, macOS also stops counting your earlier permission for **Screen Recording**, although the switch in System Settings still looks on. Turning it off and on does not help. Use the **Open System Settings** button in Clipline instead: it clears the old permission. Then turn the switch on and open Clipline again.

If you use Discord, macOS can also ask after an update whether Clipline may use **Clipline Safe Storage**. That is where the key to your saved sign-in is kept. Enter your Mac password and choose **Always Allow**. The password goes to macOS, not to Clipline.

If macOS says that Clipline is damaged, delete it and download it again.

**On Windows**

1. Open the installer. A blue window says **Windows protected your PC**.
2. Click **More info**, then **Run anyway**.
3. If a message says that a Microsoft component is missing, click **Yes** to get it from Microsoft. Many PCs already have it.
4. Click **Finish**. Clipline opens.

Clipline installs only for you and does not need an administrator. The Microsoft component does. On a few new Windows 11 PCs, a feature called Smart App Control blocks it completely. You would have to turn that feature off for the whole PC to use Clipline, and we do not recommend that.

## Your first clip

Clipline guides you the first time you open it.

1. **Mac only:** allow **Screen Recording** when macOS asks. You may have to close and reopen Clipline. After installing a new version, macOS can ask again.
2. Choose what clips should show. The main display suits most people. You can change it any time on the **Capture** page, under **Source**.
3. Choose how much each clip keeps. 30 seconds is a good start.
4. Press the shortcut: **Control + Command + C** on a Mac, **Ctrl + F10** on Windows. You can change it in Settings.

You hear a sound, and the clip appears in your library. Closing the window does not stop clipping: look for the Clipline icon at the top of the screen on a Mac, or near the clock on Windows, perhaps under the small arrow. To stop completely, click it (on Windows with the right mouse button) and choose **Quit Clipline**.

### If your PC struggles

Most of the work is done by the video chip of your graphics card, so clipping should barely touch your game. If it does:

- Choose **Fits Discord** in **Settings**, **Quality**, and a lower smoothness, such as 30 pictures per second.
- Keep **Pause the live picture while you play** on. It is under **Settings**, **Quality**, together with **Effort**, where **Fastest** takes the least from the graphics card.
- Close the Clipline window. Clipping goes on without it.

In Task Manager, the GPU figure of an app is that of its busiest part, often the video chip that games do not use. To see the whole picture, open **Performance**, then **GPU**.

### Games with anti-cheat

With a screen or a window as its source, Clipline puts nothing into your game. It uses the picture that Windows itself offers for screen capture, and ordinary shortcuts. No clipping app can promise how every anti-cheat behaves, but this is the careful way, and it is the standard.

The one exception is the **Game** layer in **Scenes**. It uses OBS Studio's game capture, which does load a part of OBS into the game. Some games block that. Leave it out if you play games with anti-cheat, and choose the screen instead.

### If something does not work on Windows

- **The shortcut does nothing in one game.** That game may run as administrator, and Windows can keep shortcuts away from it. Start the game without administrator rights. If it insists on them, quit Clipline, right-click it in the Start menu and choose **Run as administrator**.
- **The shortcut does nothing anywhere.** Another app may be using it. Choose a different one in Settings.
- **No notification appears in a game.** Windows holds notifications back while a game is in full screen. The sound tells you that the clip was saved.
- **The recorder does not start.** Install [Microsoft's Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe), restart the PC and open Clipline again.

## Share clips on Discord

Clips are posted by the Clipline bot. Somebody adds it to a server once. After that, everyone in the server can use it.

**Setting up a server** (you need the **Manage Server** permission there; its owner always has it)

1. In Clipline, open **Settings**, then **Discord**, and click **Add Clipline to a server**. Choose the server in Discord and approve.
2. In that server, type `/clipline channel`, choose the clips channel, and press Enter. The bot says hello there.

**Posting your clips** (everyone in the server)

1. In Clipline, open **Settings**, then **Discord**, and click **Sign in with Discord**. Approve it in your browser.
2. Clipline shows your servers that have the bot. If there are several, choose your main one. Automatic uploads go there.

Remember that everything on your screen is in the clip, and everyone in the channel can see it. Your Discord name is under it.

| In Discord | What it does | Who can use it |
|---|---|---|
| Right-click a clip, **Apps**, **Remove clip** | Takes the clip down | Whoever posted it, and moderators |
| `/clipline status` | Says where clips are posted | People who manage the server |
| `/clipline block` and `unblock` | Stops one person from uploading, or lets them again | People who manage the server |
| `/clipline off` | Stops clips in this server | People who manage the server |

### Uploading only when you want

- **Auto-upload** posts every new clip. It is off until you turn it on. The switch is at the top of every page, under the Discord button, and in the menu of the Clipline icon.
- **Pause for this session** stops it until you close Clipline. Clips you save meanwhile are never posted automatically, not even later.
- Any clip can be posted by hand at any time, also to a server that is not your main one.

### Clips that are too big

Discord accepts files up to **20 MB** on a normal server. Servers with paid boosts accept more: choose the boost level of your main server in Settings. Clipline picks the picture quality so that clips usually fit. Longer clips therefore look softer: a minute has to share the same 20 MB as 15 seconds.

If a clip still does not fit, Clipline keeps it, does not post it, and tells you. You can then upload a smaller copy with one click, or trim it. In **Settings** you can also let Clipline make the smaller copy by itself. If you choose **Best picture** in Settings, many clips will be too big.

## Updating and removing

Clipline does not update itself. To update, download the new version and install it over the old one. Your clips and settings stay.

To remove it, drag it from **Applications** to the Bin on a Mac, or use **Settings**, **Apps** on Windows. Your clips and settings are kept. [Privacy](docs/privacy.md) says where they are, and lists everything that leaves your computer.

## Licence

Clipline is free software under the [GNU General Public License](LICENSE), version 3 or later. You may use, share and change it under those terms. It comes without any warranty.

It records with the engine of [OBS Studio](https://obsproject.com), through [obs-studio-node](https://github.com/streamlabs/obs-studio-node) by Streamlabs. Clipline is not made or endorsed by OBS, Streamlabs or Discord. See [third-party notices](THIRD-PARTY-NOTICES.md).

---

## For developers

Clipline is an Electron app in TypeScript and React. You need Node.js 24.

```sh
npm ci
npm run dev:fake       # the whole app with a stand-in recorder, no engine needed (Mac only for now)
npm run engine:fetch   # download the recording engine for this computer (165 MB on a Mac, 294 MB on Windows)
npm run dev            # the whole app with the real engine
npm run typecheck && npm test
```

Start with [how the code fits together](docs/BUILDING-BLOCKS.md). Clips reach Discord through a small online service in [`bot/`](bot/README.md). To run your own, [set up the Discord app and the bot](docs/discord-app-setup.md).

### Building installers

```sh
npm run build
npx electron-builder --config electron-builder.config.mjs --publish never   # result in dist/
```

This makes the installer for the computer you are on. The config stops with an explanation if the engine is missing or something was fetched for another kind of computer. To try the packaging without the engine, set `CLIPLINE_ALLOW_NO_ENGINE=1` and add `--dir`.

**Build installers** under Actions on GitHub does the same for all three, on request or for a tag such as `v0.1.0`. It attaches the installers to the run and does not publish them. Before publishing, go through the [Windows](docs/windows-checklist.md) and [Mac](docs/mac-checklist.md) checklists.

To sign the installers, add these repository secrets. Without them the Mac app gets a local signature only, and the Windows app none.

| Secret | What it is |
|---|---|
| `MAC_CERTIFICATE`, `MAC_CERTIFICATE_PASSWORD` | A "Developer ID Application" certificate (`.p12`, base64) and its password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | For Apple's check of the finished app (notarisation) |
| `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD` | A code signing certificate (`.pfx`, base64) and its password |
