# Privacy

Clipline has no account, no advertising and no analytics. Unless you use Discord, nothing leaves your computer.

If you do, your clips go through **Clipline's bot**. It is a small online service, run by the people who make Clipline, on the servers of [Cloudflare](https://www.cloudflare.com/privacypolicy/).

## What leaves your computer

| What | Where it goes | When |
|---|---|---|
| A clip, its file name and the message with it | Clipline's bot, which passes it on to the clips channel of the Discord server you chose | When you upload it yourself, or for every new clip while auto-upload is on and not paused |
| Your sign-in to Discord | Discord, in your own browser | When you click **Sign in with Discord**. Clipline never sees your password |
| Proof of that sign-in | Clipline's bot, which uses it to ask Discord who you are and which servers you are in | With every upload, and when Clipline looks up your servers: at its start, about once a minute at most while you use it, and when you click **Check again** |

A clip shows everything that was on your screen, and everyone in the channel can watch it. Your Discord name is under it. Automatic uploading is off until you say yes, and you can turn it off or pause it at the top of every page. Long recordings are never uploaded automatically.

What you post is then handled by Discord under [its privacy policy](https://discord.com/privacy).

### What Clipline's bot keeps

- **Not your clips.** They pass through while they are sent and are never stored.
- **Not your sign-in, your name or your list of servers.** It uses them for one request and forgets them.
- For each server: which channel was chosen for clips and its name, and the Discord numbers of people that an admin has blocked with `/clipline block`.
- For each person who uploads: their Discord number and how many clips they posted in the current hour, to stop misuse. This is deleted when somebody posts a clip in a later hour.

It writes no log of its requests. Cloudflare handles the connection, including your internet address, under its own privacy policy.

### The recording engine

Clipline records with an engine made by OBS Studio and Streamlabs. On its own, that engine would ask their servers for newer lists at every start, and send them a report after a crash. The installed app switches both off: it leaves out or turns off the parts that ask, and gives the engine an address for crash reports that leads nowhere.

## What is stored on your computer

| What | Mac | Windows |
|---|---|---|
| Your clips | `Movies/Clipline`, or the folder you chose | `Videos\Clipline`, or the folder you chose |
| Settings and copies of them, scenes, the clip list, small preview pictures, logs | `~/Library/Application Support/Clipline` | `%APPDATA%\Clipline` |
| The engine's own settings, if it makes any | `~/Library/Application Support/slobs-client` | `%APPDATA%\slobs-client` |
| The engine's notes after a crash, if there was one | In the Clipline folder | `%APPDATA%\obs-studio-node-server` |
| Your sign-in to Discord, your name there, and your servers that have the bot | In the Clipline folder, encrypted with a key from your Mac's keychain | In the Clipline folder, encrypted for your Windows account |

While clipping is on, only the last moments are held and older ones are thrown away all the time. A video file is written only when you save a clip or make a recording.

While the list of sources is open on the **Capture** page, it shows small pictures of your screens and open windows. They are not saved and never leave the app.

Clipline notes which program was in front when you saved a clip, so that you can sort clips by game. A new clip's title starts with that name, and the title is posted along with the clip when you send it to Discord. If you do not want that, rename the clip first, or change **Message with each clip** in **Settings**, **Discord**. The name can also be in the file name if you choose so in Settings. It goes nowhere else.

If you choose to record the sound of certain programs only, Clipline on a Mac also looks every two seconds at which programs are running, to notice when a chosen one starts to play. It does not keep that list.

The logs help to find problems. They leave out your Discord sign-in and the names of your servers, but they can contain the names of files, folders, programs and windows, and a description of your computer and its devices. Clipline never sends them anywhere.

## Disconnecting and removing

- **Stop uploads for now:** click the Discord button at the top of any page. Turn off the first switch, or pause uploads for this session.
- **Sign out of Discord:** open **Settings**, then **Discord**, and click **Sign out**. Clipline forgets your sign-in and asks Discord to end it. If you were offline, or to be certain, open Discord, then **User Settings**, **Authorized Apps**, and remove Clipline.
- **Delete a clip from Discord:** right-click the message in Discord, then **Apps**, **Remove clip**. This works for clips you posted, and for moderators. Deleting a clip in Clipline does not remove it from Discord.
- **Take the bot out of a server:** type `/clipline off` to stop clips there, or remove Clipline from the server's member list. Both need the **Manage Server** permission. The list of blocked people is kept until they are unblocked.
- **If you connected a channel with a version before 0.4.0:** that connection is deleted when you sign in with the new version. To be certain, open your server in Discord, then **Server Settings**, **Integrations**, **Webhooks**, and delete the one Clipline made.
- **Remove everything:** uninstall Clipline, then delete the folders above. Uninstalling keeps your clips and settings on purpose.
