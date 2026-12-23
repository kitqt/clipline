// Every setting in one list: where it is, what it says and which values it changes. The page, the search and "reset" all read this.
import type { Platform } from '@shared/types'
import { placeNames } from '@/lib/format'
import type { Key } from './values'

export interface About {
  /** Of this app */
  name: string
  platform: Platform
  discordConfigured: boolean
}
type Text = string | ((about: About) => string)

interface Item {
  id: string
  title: Text
  /** One sentence: what changes and what it costs */
  hint?: Text
  /** What professionals call it, shown small next to the title */
  term?: string
  /** What else people may type when they look for it */
  words: string
  /** The values it changes */
  keys?: readonly Key[]
  /** Only shown to people who asked for everything */
  advanced?: true
  /** Only matters while the picture is set by hand */
  custom?: true
  when?: (about: About) => boolean
}
interface Group {
  title: string
  /** Stands in the second column when the window is wide */
  second?: true
  items: readonly Item[]
}
interface Section {
  id: string
  title: string
  groups: readonly Group[]
}

const trash = ({ platform }: About): string => placeNames(platform).trash
const onMac = ({ platform }: About): boolean => platform === 'darwin'
const withDiscord = ({ discordConfigured }: About): boolean => discordConfigured

export const SECTIONS = [
  {
    id: 'clips', title: 'Clips',
    groups: [
      {
        title: 'Length',
        items: [
          {
            id: 'clipLength', title: 'Clip length', keys: ['clipLengthSec'],
            hint: 'Choose how far back the shortcut saves. Longer clips use more storage or lower the quality to fit Discord.',
            words: 'duration seconds minutes how long time last history replay buffer instant',
          },
          {
            id: 'shortClip', title: 'Short clip length', keys: ['shortClipSec'],
            hint: 'Set a second shortcut for shorter moments.',
            words: 'duration seconds quick time replay',
          },
        ],
      },
      {
        title: 'Clipping', second: true,
        items: [
          {
            id: 'clippingOnLaunch', title: ({ name }) => `Start clipping when ${name} opens`, keys: ['clippingOnLaunch'],
            hint: 'With this off, nothing is kept until you turn clipping on yourself.',
            words: 'automatic startup launch begin background replay buffer',
          },
          {
            id: 'freshAfterClip', title: 'Start fresh after each clip', keys: ['freshAfterClip'], advanced: true,
            hint: 'Two clips never show the same moment. The price is that a clip right after another one is short.',
            words: 'overlap empty clear replay buffer duplicate twice',
          },
          {
            id: 'showCursor', title: 'Show the mouse pointer', keys: ['showCursor'], advanced: true,
            hint: 'Useful for showing how something is done. A pointer that a game draws by itself is always visible.',
            words: 'cursor arrow hide capture',
          },
          {
            id: 'sceneTransition', title: 'When the scene changes', keys: ['sceneTransition'], advanced: true,
            hint: 'A cut is instant. A fade blends one scene into the next for a moment.',
            words: 'transition switch cut fade animation',
          },
        ],
      },
    ],
  },
  {
    id: 'quality', title: 'Quality',
    groups: [
      {
        title: 'Picture',
        items: [
          {
            id: 'qualityMode', title: 'What matters most', keys: ['qualityMode'],
            hint: 'Smaller files or a better picture. New clips and recordings follow, and the ones you have stay as they are.',
            words: 'picture video quality size mb megabytes resolution bitrate sharp blurry pixelated 1080p best discord limit preset custom',
          },
          {
            id: 'height', title: 'Picture size', term: 'Resolution', keys: ['video.height'], custom: true,
            hint: '1080p is right for most screens. More shows finer detail on large ones, but files grow and the computer works harder.',
            words: 'resolution 720p 1080p 1440p 2160p 4k uhd hd height width pixels output scale',
          },
          {
            id: 'codec', title: 'Kind of video', term: 'Codec', keys: ['video.codec'], custom: true,
            hint: 'Newer kinds look the same in smaller files, but fewer programs can play them.',
            words: 'codec h264 h.264 avc hevc h265 h.265 av1 compression format encoder compatible',
          },
          {
            id: 'rateControl', title: 'What decides the file size', term: 'Rate control', keys: ['video.rateControl', 'video.kbps', 'video.quality'], custom: true,
            hint: 'Either every clip looks equally good and sizes vary, or sizes are predictable and busy scenes look softer.',
            words: 'bitrate mbps kbps crf cqp cbr vbr constant variable file size quality level',
          },
        ],
      },
      {
        title: 'Smoothness, sound and recordings', second: true,
        items: [
          {
            id: 'fps', title: 'Smoothness', term: 'Frames per second', keys: ['fps'],
            hint: 'More looks smoother in fast games. It works the computer harder and leaves less detail in each picture.',
            words: 'fps frame rate framerate hz 30 60 120 motion stutter lag performance',
          },
          {
            id: 'recordingQuality', title: 'Quality of recordings', keys: ['recordingQuality'],
            hint: 'Recordings do not have to fit on Discord, so they can look better in exchange for larger files.',
            words: 'record long video best same as clips',
          },
          {
            id: 'recordingFormat', title: 'File type of recordings', term: 'Container', keys: ['recordingFormat'], advanced: true,
            hint: 'MP4 plays everywhere. MKV keeps what was recorded even when the computer crashes in the middle, but Discord and some players do not show it.',
            words: 'format container mp4 mkv matroska crash power extension',
          },
          {
            id: 'audioKbps', title: 'Sound quality', term: 'Audio bitrate', keys: ['audioKbps'], advanced: true,
            hint: 'Higher is better for music, and hard to hear for speech. In clips that fit Discord it takes room from the picture.',
            words: 'audio bitrate kbps aac music',
          },
        ],
      },
      {
        title: 'Performance', second: true,
        items: [
          {
            id: 'pausePreview', title: 'Pause the live picture while you play', keys: ['pausePreview'],
            hint: 'It stops while another app is in front, which leaves more of the graphics card to your game. Clips are not affected.',
            words: 'performance gpu vram graphics lag fps preview live background optimize game',
          },
          {
            id: 'encoder', title: 'What compresses the video', term: 'Encoder', keys: ['video.encoder'], advanced: true,
            hint: 'A graphics card leaves the processor free for your game. Automatic picks the best one in this computer.',
            words: 'encoder hardware gpu cpu nvenc amf quicksync videotoolbox x264 graphics card processor performance lag',
          },
          {
            id: 'effort', title: 'Effort', term: 'Encoder preset', keys: ['video.effort'],
            hint: 'Fastest takes the least from your graphics card. Best gets a little more detail into the same size, at the cost of your game.',
            words: 'preset gpu vram optimize speed fast slow performance lag stutter',
          },
        ],
      },
    ],
  },
  {
    id: 'sound', title: 'Sound',
    groups: [
      {
        title: 'Computer',
        items: [
          {
            id: 'system', title: 'Computer sound', keys: ['audio.system.volume', 'audio.system.muted'],
            hint: 'The game, music and your friends’ voices. The volume changes clips only, not what you hear.',
            words: 'audio volume mute loud quiet game desktop speakers headphones level',
          },
          {
            id: 'systemDevice', title: 'Listen to', keys: ['audio.system.deviceId'], when: (about) => !onMac(about),
            hint: 'Clips have what is played on this device. The default follows whatever Windows uses.',
            words: 'audio output device speakers headphones headset default',
          },
          {
            id: 'systemApps', title: 'Only some programs', term: 'App audio', keys: ['audio.system.apps'], advanced: true,
            hint: 'Leaves out everything you do not choose, such as music or a private call.',
            words: 'audio application process exclude include spotify music discord call private',
          },
        ],
      },
      {
        title: 'Microphone', second: true,
        items: [
          {
            id: 'mic', title: 'Microphone', keys: ['audio.mic.volume', 'audio.mic.muted'],
            hint: 'Your voice in clips. The volume changes clips only, not what others hear in a call.',
            words: 'mic audio voice volume mute loud quiet talk speak level permission allow',
          },
          {
            id: 'micDevice', title: 'Use this microphone', keys: ['audio.mic.deviceId'],
            hint: 'The default follows whatever your computer uses.',
            words: 'mic audio input device headset webcam default',
          },
          {
            id: 'noiseSuppression', title: 'Remove background noise', keys: ['audio.mic.noiseSuppression'],
            hint: 'Takes out fans, keyboards and hiss. Turn it off for music, which it damages.',
            words: 'mic noise suppression reduction filter fan keyboard hiss hum clean',
          },
          {
            id: 'leveling', title: 'Even out my voice', keys: ['audio.mic.leveling'],
            hint: 'Lifts quiet words and holds back shouting. Small noises in the room come up a little too.',
            words: 'mic compressor limiter loudness normalize quiet loud shout distort',
          },
          {
            id: 'gain', title: 'Extra loudness', term: 'Gain', keys: ['audio.mic.gainDb'], advanced: true,
            hint: 'For a microphone that is too quiet even at full volume. It makes hiss louder as well.',
            words: 'mic boost amplify db decibel preamp quiet',
          },
          {
            id: 'gate', title: 'Silence between words', term: 'Noise gate', keys: ['audio.mic.gateDb'], advanced: true,
            hint: 'The microphone is heard only while it is louder than a line you set. Set too high, it cuts off quiet words.',
            words: 'mic noise gate threshold db decibel cut breathing open',
          },
          {
            id: 'delay', title: 'Delay my voice', term: 'Sync offset', keys: ['audio.mic.delayMs'], advanced: true,
            hint: 'For when your voice comes before your lips move in the camera picture.',
            words: 'mic sync offset latency lip milliseconds ms early late webcam',
          },
        ],
      },
      {
        title: 'In the file', second: true,
        items: [
          {
            id: 'separateTracks', title: 'Keep computer and microphone apart', term: 'Separate tracks', keys: ['separateTracks'], advanced: true,
            hint: 'You can still change how loud each one is in the editor, later. Files grow a little, or the picture gets softer when it has to fit Discord.',
            words: 'audio multi track tracks mix editor split mic',
          },
        ],
      },
    ],
  },
  {
    id: 'shortcuts', title: 'Shortcuts',
    groups: [
      {
        title: 'Clips and pictures',
        items: [
          { id: 'keySaveClip', title: 'Save a clip', keys: ['hotkeys.saveClip'], hint: 'Everything that was kept.', words: 'hotkey keybind key keyboard bind shortcut replay' },
          { id: 'keySaveShortClip', title: 'Save a short clip', keys: ['hotkeys.saveShortClip'], hint: 'Only the last moments.', words: 'hotkey keybind key keyboard bind shortcut quick' },
          { id: 'keyScreenshot', title: 'Take a screenshot', keys: ['hotkeys.screenshot'], hint: 'A picture of what clips show.', words: 'hotkey keybind key keyboard bind shortcut picture image photo' },
        ],
      },
      {
        title: 'Recording', second: true,
        items: [
          { id: 'keyRecording', title: 'Start or stop recording', keys: ['hotkeys.toggleRecording'], hint: 'For something from beginning to end.', words: 'hotkey keybind key keyboard bind shortcut record video' },
          { id: 'keyMarker', title: 'Mark a moment', keys: ['hotkeys.addMarker'], hint: 'While recording, to find it again later.', words: 'hotkey keybind key keyboard bind shortcut marker bookmark flag highlight' },
        ],
      },
      {
        title: 'Turn on and off', second: true,
        items: [
          { id: 'keyClipping', title: 'Clipping', keys: ['hotkeys.toggleClipping'], hint: 'Saves power when you are not playing.', words: 'hotkey keybind key keyboard bind shortcut replay buffer pause' },
          { id: 'keyMic', title: 'Microphone in clips', keys: ['hotkeys.toggleMic'], hint: 'Friends in a call still hear you.', words: 'hotkey keybind key keyboard bind shortcut mic mute voice' },
          { id: 'keyUploads', title: 'Auto-upload to Discord', keys: ['hotkeys.toggleAutoUpload'], hint: 'Handy before something private is on screen.', words: 'hotkey keybind key keyboard bind shortcut upload post share pause' },
        ],
      },
    ],
  },
  {
    id: 'storage', title: 'Storage',
    groups: [
      {
        title: 'Space',
        items: [{ id: 'space', title: 'Used on this disk', words: 'space disk drive full free used gb size storage' }],
      },
      {
        title: 'Clips folder',
        items: [
          {
            id: 'saveFolder', title: 'Where new clips are saved', keys: ['saveFolder'],
            hint: 'Clips you already have stay where they are.',
            words: 'folder location path directory save drive move where files external',
          },
          {
            id: 'organise', title: 'Sort new clips into folders', keys: ['organise'],
            hint: 'Easier to find in other programs. The library shows them all together either way.',
            words: 'organise organize subfolder month game app sort directory',
          },
          {
            id: 'fileName', title: 'File names', keys: ['fileName'], advanced: true,
            hint: 'What new files are called. The library shows titles, so this is for your folder and for sending files.',
            words: 'name pattern template rename token date time title',
          },
          {
            id: 'rescan', title: 'Look for new files',
            hint: 'Adds videos that you put into the clips folder yourself.',
            words: 'scan refresh missing find import add library rescan',
          },
        ],
      },
      {
        title: 'Making room', second: true,
        items: [
          {
            id: 'storageLimit', title: 'Limit how much space clips use', keys: ['storageLimitGb'],
            hint: 'When it is reached, the oldest go first, recordings before clips. Favourites and clips in a collection are never deleted.',
            words: 'maximum gb size quota disk full automatic delete old clean up cleanup space',
          },
          {
            id: 'deleteAfter', title: 'Delete old clips', keys: ['deleteAfterDays'],
            hint: 'Clips and recordings go after this many days. Favourites and clips in a collection are never deleted.',
            words: 'age days expire automatic remove clean up cleanup trash',
          },
        ],
      },
      {
        title: 'Deleting', second: true,
        items: [
          {
            id: 'deleteForGood', title: 'Deleted clips', keys: ['deleteForGood'],
            hint: (about) => `From the ${trash(about)} you can still get a clip back, but it takes up space until you empty it.`,
            words: 'trash recycle bin permanent remove delete for good forever recover undo',
          },
          {
            id: 'confirmDelete', title: 'Ask before deleting', keys: ['confirmDelete'],
            hint: 'Without the question, a clip you delete can be brought back for ten seconds.',
            words: 'confirm question warning dialog trash 24 hours remove',
          },
        ],
      },
    ],
  },
  {
    id: 'discord', title: 'Discord',
    groups: [
      {
        title: 'Servers',
        items: [{ id: 'connection', title: 'Discord sign-in and servers', words: 'bot clips channel sign out login account connect disconnect link add invite admin' }],
      },
      {
        title: 'Posting', second: true,
        items: [
          {
            id: 'autoUpload', title: 'Upload new clips automatically', keys: ['autoUpload'], when: withDiscord,
            hint: 'New clips go to your main server. Everyone in its clips channel can see them.',
            words: 'automatic auto-upload post share send start stop bot',
          },
          {
            id: 'pause', title: 'Pause for this session', when: withDiscord,
            hint: ({ name }) => `Clips saved during the pause stay local. Auto-upload resumes when you reopen ${name}.`,
            words: 'auto-upload stop temporarily private not now upload',
          },
          {
            id: 'shrinkToFit', title: 'Post a smaller copy when a clip is too big', keys: ['shrinkToFit'], when: withDiscord,
            hint: 'Compress a copy for Discord and keep the original quality on this computer.',
            words: 'compress limit too large size resize 20 mb upload',
          },
          {
            id: 'uploadMessage', title: 'Message with each clip', keys: ['uploadMessage'], when: withDiscord,
            hint: 'What is written above the clip. Leave it empty to post only the clip.',
            words: 'text caption title template post write token name upload',
          },
        ],
      },
      {
        title: 'Main server', second: true,
        items: [
          {
            id: 'discordLimit', title: 'Server boost level', keys: ['discordLimit'],
            hint: 'This is about your main server. Boosted servers take bigger files, so clips can look better. To check, click the server’s name in Discord and choose Server Boost.',
            words: 'limit mb size nitro boosted level upload file 20 50 100',
          },
        ],
      },
    ],
  },
  {
    id: 'notices', title: 'Notifications',
    groups: [
      {
        title: 'On this computer',
        items: [
          {
            id: 'playSound', title: 'Play sounds', keys: ['playSound', 'soundVolume'],
            hint: 'When a clip is saved, a recording starts or stops, or something needs you.',
            words: 'audio volume beep loud quiet mute notification alert',
          },
          {
            id: 'showNotifications', title: 'System notifications', keys: ['showNotifications'],
            hint: ({ platform }) => platform === 'win32' ? 'Windows holds them back while a game fills the screen, so you see them afterwards.' : 'They stay in Notification Center until you look at them.',
            words: 'alert popup pop-up toast banner message windows mac',
          },
        ],
      },
      {
        title: 'Over your game', second: true,
        items: [
          {
            id: 'overlay', title: 'Message over the game', keys: ['overlay'],
            hint: (about) => `A small line for a moment, such as “Clip saved”. ${onMac(about) ? 'On a Mac, this message can appear in clips of your whole screen.' : 'It is never in the clip itself.'}`,
            words: 'overlay popup pop-up in-game notification fullscreen toast',
          },
          {
            id: 'overlayCorner', title: 'Where it appears', keys: ['overlayCorner'],
            hint: 'Choose a corner your game leaves free.',
            words: 'overlay corner position top bottom left right place',
          },
        ],
      },
    ],
  },
  {
    id: 'app', title: 'Appearance & app',
    groups: [
      {
        title: 'Look',
        items: [
          { id: 'theme', title: 'Theme', keys: ['theme'], words: 'dark light black mode appearance colour color oled night system' },
          { id: 'accent', title: 'Colour palette', keys: ['accent'], words: 'color accent glacier afterglow apex velvet original mint blue violet purple green orange pink grey gray highlight appearance' },
          { id: 'previewOnHover', title: 'Play clips when you point at them', keys: ['previewOnHover'], hint: 'In the library, without sound. Turn it off if things feel slow.', words: 'hover preview animation library thumbnail autoplay mouse' },
        ],
      },
      {
        title: 'Starting and closing',
        items: [
          {
            id: 'launchAtLogin', title: ({ name, platform }) => (platform === 'win32' ? `Open ${name} when you sign in to Windows` : `Open ${name} when you log in`), keys: ['launchAtLogin'],
            hint: 'It opens without a window, so clipping is ready before you play.',
            words: 'startup autostart boot start automatic launch background',
          },
          {
            id: 'closeToTray', title: 'Keep running when the window is closed', keys: ['closeToTray'],
            hint: (about) => `Shortcuts go on working, and you find it ${onMac(about) ? 'in the menu bar' : 'near the clock'}. With this off, closing the window ends clipping.`,
            words: 'tray menu bar minimize quit exit close background hide',
          },
        ],
      },
      {
        title: 'Your settings', second: true,
        items: [
          { id: 'backups', title: 'Go back to an earlier copy', hint: 'Settings, scenes and sound are copied automatically while you change things. Clips are not part of it.', words: 'backup restore undo history previous version recover' },
          { id: 'move', title: 'Take your settings to another computer', hint: 'One file with your settings, scenes and sound. It holds no clips and no Discord sign-in.', words: 'export import transfer copy file move sync profile' },
          { id: 'resetAll', title: 'Reset everything', hint: 'Clips, scenes and your Discord sign-in stay.', words: 'default factory restore original clear all' },
          { id: 'setupAgain', title: 'Go through setup again', hint: 'The questions from the first start. Your settings stay as they are until you change them there.', words: 'wizard welcome first start tour begin tutorial' },
        ],
      },
      {
        title: 'Something is wrong', second: true,
        items: [
          { id: 'report', title: 'Save a problem report', hint: 'One text file about this computer and what went wrong lately. It holds nothing secret, and is sent nowhere.', words: 'help support bug crash error debug diagnostics log' },
          { id: 'logs', title: 'Open the log folder', advanced: true, hint: 'What the app wrote down while it was running.', words: 'help support bug crash error debug diagnostics files' },
        ],
      },
    ],
  },
] as const satisfies readonly Section[]

export type SectionId = (typeof SECTIONS)[number]['id']
export type ItemId = (typeof SECTIONS)[number]['groups'][number]['items'][number]['id']
export interface Entry extends Item {
  id: ItemId
  section: SectionId
  group: string
}

export const sectionOf = (id: SectionId): Section & { id: SectionId } => SECTIONS.find((section) => section.id === id)!
export const isSection = (id: string): id is SectionId => SECTIONS.some((section) => section.id === id)
export const ENTRIES: readonly Entry[] = SECTIONS.flatMap((section) =>
  section.groups.flatMap((group) => (group.items as readonly Item[]).map((item) => ({ ...item, id: item.id as ItemId, section: section.id, group: group.title }))),
)
const BY_ID = new Map(ENTRIES.map((entry) => [entry.id, entry]))
export const entryOf = (id: ItemId): Entry => BY_ID.get(id)!
export const entryFor = (key: Key): Entry => ENTRIES.find((entry) => entry.keys?.includes(key))!
export const say = (text: Text, about: About): string => (typeof text === 'string' ? text : text(about))

/* ---------- Search ---------- */

/** Words that say nothing about which setting is meant */
const FILLER = new Set('a an the my your i me to in on of for is it do does how can where what when with and or change set setting settings turn make want'.split(' '))
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’']/g, '').toLowerCase()
const wordsIn = (text: string): string[] => plain(text).split(/[^\p{L}\p{N}.+]+/u).map((word) => word.replace(/^\.+|\.+$/g, '')).filter(Boolean)

/** Settings that fit every word typed, best section first. A word may be the beginning of the one meant. */
export function search(query: string, about: About): { section: SectionId; entries: Entry[] }[] {
  const typed = wordsIn(query)
  const asked = typed.filter((word) => !FILLER.has(word))
  const wanted = asked.length ? asked : typed
  if (!wanted.length) return []
  const found = ENTRIES.filter(({ when }) => !when || when(about)).flatMap((entry) => {
    const places: [string, number][] = [
      [sectionOf(entry.section).title, 5], [say(entry.title, about), 4], [entry.term ?? '', 4], [entry.words, 3], [`${entry.section} ${entry.group}`, 2],
      [entry.hint ? say(entry.hint, about) : '', 1],
    ]
    const marks = wanted.map((word) => Math.max(0, ...places.filter(([text]) => wordsIn(text).some((other) => other.startsWith(word))).map(([, points]) => points)))
    return marks.includes(0) ? [] : [{ entry, points: marks.reduce((sum, mark) => sum + mark, 0) }]
  })
  const best = (id: SectionId): number => Math.max(...found.filter(({ entry }) => entry.section === id).map(({ points }) => points))
  return [...new Set(found.map(({ entry }) => entry.section))]
    .map((section) => ({ section, entries: found.filter(({ entry }) => entry.section === section).map(({ entry }) => entry) }))
    .sort((a, b) => best(b.section) - best(a.section))
}
