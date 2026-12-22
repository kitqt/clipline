# Mac checklist

For testing an installer on a Mac with macOS 13 or later. It takes about 30 minutes. Put an `x` in the last column if it works. If not, write down the number and what you saw.

Date: ____________  Mac: ____________  macOS version: ____________

## The basics

| | Do this | This should happen | OK |
|---|---|---|---|
| 1 | Open the `.dmg`, drag Clipline to **Applications**, open it | macOS says it could not check Clipline. It does not say "damaged" | |
| 2 | **System Settings**, **Privacy & Security**, **Open Anyway** | Clipline opens | |
| 3 | Go through the first steps. Allow **Screen Recording** and, if you like, the microphone | macOS shows a clear reason for each. After you reopen Clipline, it knows that you agreed | |
| 4 | Play a video, talk, wait 30 seconds, press **Control + Command + C** | A sound, a notification, and the clip in your library | |
| 5 | Play the clip | Smooth, with the sound of the video and your voice | |
| 6 | Put another app in full screen and save a clip | The clip shows that app | |
| 7 | In **Scenes**, add your webcam and move it to a corner | macOS asks for the camera once. The clip shows the webcam where you put it | |

## Your clips

| | Do this | This should happen | OK |
|---|---|---|---|
| 8 | Delete a clip and click **Undo**. Delete it again and wait 15 seconds | The question says that the file goes too. **Undo** brings it back. The second time it leaves the library, `Movies/Clipline`, and is in the Trash | |
| 9 | Delete another clip and tick **Don’t show this again for 24 hours** | The next clip you delete goes without a question, and **Undo** is still there | |
| 10 | Edit a clip: cut the ends, make it vertical, add text, save it as a new clip. Then save it as a GIF | The new clip shows what you chose, and the GIF moves. The first clip is unchanged | |
| 11 | Drag a video from Finder into the library, and a clip from the library to the desktop | Both are copied | |

## Around macOS

| | Do this | This should happen | OK |
|---|---|---|---|
| 12 | Close the window and save a clip from the menu bar icon | It works | |
| 13 | Let the Mac sleep for a minute, wake it, wait 30 seconds, save a clip | The clip shows what happened after waking up | |
| 14 | Start a recording, quit from the menu bar icon, then look for `obs64` in **Activity Monitor** | It is not there after a few seconds. Open Clipline again: the recording is in your library and plays | |
| 15 | Install the next version over this one | Clips and settings are still there. Clipline says that it cannot see your screen. After **Open System Settings**, the switch, and opening Clipline again, a new clip shows your screen | |

## Discord (optional)

Skip this part if Clipline says **Discord isn’t set up in this copy yet**.

| | Do this | This should happen | OK |
|---|---|---|---|
| 16 | Sign in with Discord, turn on **Upload new clips automatically**, save a clip | The clip appears in the server's clips channel with your name | |
| 17 | Click the Discord button at the top right, **Pause for this session**, save a clip | The clip is only in your library | |
| 18 | In **Settings**, **Quality**, choose the best picture and save 30 seconds with much movement | A notice says it is too big for Discord and offers a smaller copy. It stays in your library | |
| 19 | Accept the smaller copy | The smaller one is posted | |

## Expected limits

- **The message over the game** is off on a Mac, because newer versions of macOS show it in clips of the whole screen. You can turn it on in **Settings**, **Notifications**.

## If something fails

Send the number, what you saw, and the logs. In Finder, choose **Go**, **Go to Folder**, enter `~/Library/Application Support/Clipline`, select the folders **logs** and **engine**, right-click and choose **Compress**.

**Before you send the file:** the logs contain no pictures, sound or passwords. They can contain your user name, the names of files, folders, apps and open windows, and a description of your Mac and its devices. Send them only to the person who helps you. Do not send the other files in that folder. They include your Discord connection and the list of your clips.
