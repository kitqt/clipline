# Windows checklist

For testing Clipline on a Windows PC. It takes about 40 minutes, and the most important things come first, so you can stop after any part. Put an `x` in the last column if it works. If not, write down the number and what you saw instead, take a photo, and go on. [If something fails](#if-something-fails) says what to send back.

**You need:** the installer, Windows 10 or 11, speakers or headphones, and a game. A microphone, a second display and the Mac app next to you are useful but not necessary.

Date: ____________  Windows version (press **Windows + R**, enter `winver`): ____________  Graphics card: ____________

## 1. The basics (10 minutes)

| | Do this | This should happen | OK |
|---|---|---|---|
| 1 | **Install.** Open the installer. At the blue warning: **More info**, **Run anyway**. Click **Yes** if it asks for a Microsoft component | It installs without asking for an administrator, except for the Microsoft component. Clipline opens when you click **Finish** | |
| 2 | **First steps.** Go through them. Choose your main display, turn the microphone on, keep 30 seconds. Continue without Discord | Every step is clear. The last one says that clipping is on | |
| 3 | **First clip.** Play a video in your browser, talk, wait 30 seconds and press **Ctrl + F10** while the browser is in front | You hear a short sound, and a small message says **Clip saved** | |
| 4 | **Watch it.** Open **Library** and play the clip | About 30 seconds, smooth, with the video's sound and your voice | |
| 5 | **Looks.** Open every page: Capture, Library, Scenes, Settings. Make the window small, then as large as the screen. In **Settings**, **Appearance & app**, try each colour palette, then quit Clipline and open it again | It looks like the Mac app: same colours, same places. The buttons at the top right fit the colour. Text is sharp, and nothing is cut off or overlaps. Your palette is still chosen | |
| 6 | **Source.** Open **Capture** and click the name next to **Source**. Choose one window, save a clip, then choose **Whole screen** again | The list shows pictures of your screens, your open windows and your scenes, with one marked. The clip shows only that window. Afterwards your scenes are unchanged | |
| 7 | **Live picture.** Open **Capture**, then **Scenes**, and make the window larger and smaller. Open the menus at the top | Your screen shows inside the frame, not black, and stays in place. Menus are not hidden behind it | |

## 2. Your clips (10 minutes)

| | Do this | This should happen | OK |
|---|---|---|---|
| 8 | **Delete.** Delete a clip and click **Undo** in the message. Delete it again and wait 15 seconds | The question says that the file goes too. **Undo** brings the clip back. The second time it leaves your library, `Videos\Clipline`, and is in the Recycle Bin | |
| 9 | **Stop asking.** Delete another clip and tick **Don’t show this again for 24 hours** | The next clip you delete goes without a question, and **Undo** is still there | |
| 10 | **Edit.** Open a clip and edit it: cut the ends, make it vertical, add some text, save it as a new clip | The new clip shows what you chose. The first one is unchanged | |
| 11 | **Export.** Save the same clip as a GIF on the desktop | It asks where to save. The GIF opens and moves | |
| 12 | **Tidy.** Make a collection, put two clips in it. Search for a clip. Drag a clip from Clipline to the desktop | Each one works, and the desktop has a copy | |
| 13 | **Import.** Drag any video from a folder into the library | It appears in the library and plays. The original is still in its folder | |

## 3. In a game (10 minutes)

| | Do this | This should happen | OK |
|---|---|---|---|
| 14 | **Borderless game.** Play for a minute, then press **Ctrl + F10** | You hear the sound, and a small message lies over the game for a moment. The clip shows the game, smooth, with its sound, and without that message. Its name has the name of the game | |
| 15 | **Full-screen game**, one without anti-cheat. In **Scenes**, add a **Game** layer. Play for a minute in full screen, then save a clip | The clip shows the game, not a black picture. The game does not flicker or minimise | |
| 16 | **Graphics card.** While playing, open Task Manager, **Performance**, **GPU**. Compare with clipping on and off, and look at Clipline under **Processes** | The **Video Encode** graph is above 0 % and **3D** hardly changes. The game feels the same. Write down Clipline's GPU and memory figures: ______ | |
| 17 | **Out of the way.** Leave the Clipline window open and play for ten seconds. Look at it on a second display, or right after switching back | The live picture says that it is paused, and comes back when you click the window | |
| 18 | **Recording.** Press **Ctrl + F9**, play for a minute, press it again | The recording is in the library and plays from beginning to end | |
| 19 | **Shortcuts.** In **Settings**, **Shortcuts**, choose keys for a screenshot and for marking a moment. Use both while recording a game | The screenshot is in the library. The mark shows on the timeline of the recording | |
| 20 | **Only the game's sound.** In **Settings**, **Sound**, choose only some programs and pick the game. Play music as well, save a clip | The clip has the sound of the game and not the music | |

## 4. Around Windows (10 minutes)

| | Do this | This should happen | OK |
|---|---|---|---|
| 21 | **Close the window**, then find the Clipline icon near the clock, perhaps under the small arrow. It looks like the app's own icon. Click it, then right-click it and try each item except **Quit** | A notification says that Clipline is still running (only this first time). A click opens the window, and each item does what it says | |
| 22 | **Open it twice.** Close the window and open Clipline from the Start menu | The same window comes back. There is still one icon near the clock | |
| 23 | **Advanced settings.** In **Settings**, turn on **Advanced settings**. Under **Quality**, look at what compresses the video, choose another one that is offered, save a clip | It lists your graphics card. The clip plays | |
| 24 | **Sleep.** Let the PC sleep for a minute, wake it, wait 30 seconds, save a clip | The clip shows what happened after waking up | |
| 25 | **Second display**, if you have one. Choose it in **Scenes**, save a clip, then unplug it | The clip shows that display. Clipline keeps running after you unplug it | |
| 26 | **Quit.** Right-click the icon, **Quit Clipline**. Look for `Clipline.exe` and `obs64.exe` in Task Manager, **Details** | The icon and both programs are gone after a few seconds | |
| 27 | **Restart.** In **Settings**, **Appearance & app**, let Clipline open when you sign in to Windows. Start a recording and restart the PC | Before restarting, Windows may show Clipline for a moment and then goes on by itself. Afterwards the icon is there, without a window. Your clips and settings are there, and the recording plays | |
| 28 | **Install again** while Clipline is running | It asks to close Clipline, installs and opens it. Your clips and settings are still there | |
| 29 | **Remove.** Windows **Settings**, **Apps**, **Clipline**, **Uninstall** | It is gone from the Start menu. `Videos\Clipline` still has your clips | |

## 5. Discord (optional)

Skip this part if Clipline says **Discord isn’t set up in this copy yet**. Such a test version cannot connect.

| | Do this | This should happen | OK |
|---|---|---|---|
| 30 | In **Settings**, **Discord**, click **Sign in with Discord** and approve in your browser. Turn on **Upload new clips automatically**, save a clip | Your server and its clips channel are shown. The clip appears in that channel with your name, and plays there | |
| 31 | Click the Discord button at the top right, **Pause for this session**, save a clip | The clip is in your library and is not posted. After you quit and open Clipline again, clips are posted again | |
| 32 | Turn **Upload new clips automatically** off, save a clip, then upload that clip yourself from the library | Nothing is posted until you do it yourself | |
| 33 | In **Settings**, **Quality**, choose the best picture, then save 30 seconds of a fast game | A notice says it is too big for Discord and offers a smaller copy. It is in your library and is not posted | |

## Expected limits

- **The message over the game.** Windows 10 before version 2004 shows a black box in the clip where the message was. It cannot appear at all over games that insist on their own full screen. Turn it off in **Settings**, **Notifications**.
- **Notifications during games.** Windows holds them back while a game is in full screen and keeps them behind the clock. The sound still plays.
- **Games that run as administrator.** Windows can keep shortcuts and the **Game** layer away from them. Start the game without administrator rights. If it insists on them, quit Clipline, right-click it in the Start menu and choose **Run as administrator**.
- **Black games.** Games that use Vulkan, some from the Microsoft Store and some with anti-cheat software may stay black in a **Game** layer. Use a **Screen** layer for those.

## If something fails

Send the number, what you saw, your photo, and the logs. The logs are there even if Clipline did not open:

1. Press **Windows + R**, enter `%APPDATA%\Clipline` and press **Enter**. A folder opens.
2. Hold **Ctrl** and click the folders **logs** and **engine**. If one of them is missing, take the other.
3. Right-click one of them. On Windows 11 choose **Compress to**, **ZIP file**. On Windows 10 choose **Send to**, **Compressed (zipped) folder**.
4. Send the new ZIP file.

**Before you send it:** the logs contain no pictures, sound or passwords. They can contain your Windows user name, the names of files, folders, programs and open windows, and a description of your PC and its devices. Send them only to the person who helps you, and do not post them in public. Do not send the other files in that folder. They include your Discord connection and the list of your clips.

## Engine test

Only for people who have the project folder. It checks the recorder without the rest of the app. Install Node.js 24 from <https://nodejs.org>. Right-click in the project folder, choose **Open in Terminal**, and enter these lines one at a time:

```
npm ci
npm run engine:fetch
npm run engine:test
```

It should end without an error, and the video it made should show your screen.
