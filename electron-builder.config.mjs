// How the app is packed into installers. This file is not found automatically, so always name it:
//   npx electron-builder --config electron-builder.config.mjs --publish never
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Arch } from 'electron-builder'

const ENGINE_MODULE = /^obs_studio_client.*\.node$/
const CPU = { machO: { 0x01000007: 'x64', 0x0100000c: 'arm64' }, pe: { 0x8664: 'x64', 0xaa64: 'arm64' } }

/** Which systems and processors a program or library was built for, read from its first bytes. */
export function binaryTargets(bytes) {
  // One Mac file can hold a copy for each processor. The list at its start is big-endian, 20 bytes per copy.
  if (bytes.length > 8 && bytes.readUInt32BE(0) === 0xcafebabe) {
    const count = Math.min(bytes.readUInt32BE(4), 8)
    return Array.from({ length: count }, (_, index) => `darwin-${CPU.machO[bytes.readUInt32BE(8 + index * 20)]}`)
  }
  return [singleTarget(bytes)]
}

function singleTarget(bytes) {
  if (bytes.length > 8 && bytes.readUInt32LE(0) === 0xfeedfacf) return `darwin-${CPU.machO[bytes.readUInt32LE(4)]}`
  if (bytes.length > 64 && bytes.toString('latin1', 0, 2) === 'MZ') {
    return `win32-${CPU.pe[bytes.readUInt16LE(bytes.readUInt32LE(0x3c) + 4)]}`
  }
  return 'unknown'
}

/**
 * Everything that would make a broken or unlawful installer, in words that say what to do.
 * `forSharing` is false for an unpacked trial build that stays on this computer.
 */
export function findProblems({ root, platform, arch, env, forSharing }) {
  const target = `${platform}-${arch}`
  const problems = []
  const check = (file, name, fix) => {
    const found = existsSync(file) ? binaryTargets(readFileSync(file)) : null
    if (!found) problems.push(`${name} is missing. ${fix}`)
    else if (!found.includes(target)) problems.push(`${name} is for ${found.join(' and ')}, but this build is for ${target}. ${fix}`)
    return Boolean(found?.includes(target))
  }

  if (env.CLIPLINE_ALLOW_NO_ENGINE === '1') return problems
  const folder = join(root, 'vendor', 'engine', target, 'obs-studio-node')
  const fetchIt = `Run "npm run engine:fetch" on a ${target} computer`
  const module = existsSync(folder) ? readdirSync(folder).find((name) => ENGINE_MODULE.test(name)) : undefined
  check(
    join(folder, module ?? 'obs_studio_client.node'),
    'The recording engine',
    `Without it the app cannot record. ${fetchIt}, or set CLIPLINE_ALLOW_NO_ENGINE=1 for a test build.`,
  )
  // The engine brings its own FFmpeg (see src/main/paths.ts).
  const ffmpeg = join(folder, ...(platform === 'darwin' ? ['Frameworks', 'ffmpeg'] : ['ffmpeg.exe']))
  const usable = check(ffmpeg, 'FFmpeg', `${fetchIt}.`)
  if (usable && forSharing && env.CLIPLINE_ALLOW_NONFREE_FFMPEG !== '1' && readFileSync(ffmpeg).includes('--enable-nonfree')) {
    problems.push(
      'This copy of FFmpeg was built with "--enable-nonfree", and FFmpeg itself says such a build may not be given to other people. ' +
        'Use a different build (see THIRD-PARTY-NOTICES.md), or set CLIPLINE_ALLOW_NONFREE_FFMPEG=1 for an installer you will not share.',
    )
  }
  return problems
}

/**
 * Parts of the engine Clipline has no use for: web page layers (a whole Chromium), professional or network video devices,
 * and the list of streaming sites, which the engine would ask a Streamlabs server for at every start.
 */
const UNUSED_MAC_ENGINE = [
  'Frameworks/Chromium Embedded Framework.framework', 'Frameworks/obs64 Helper*.app', 'PlugIns/obs-browser.plugin',
  'PlugIns/decklink.plugin', 'PlugIns/obs-ndi.plugin', 'PlugIns/vlc-video.plugin', 'PlugIns/mac-virtualcam.plugin',
  'PlugIns/mediasoup-connector.plugin', 'PlugIns/rtmp-services.plugin',
]
const WINDOWS_PLUGINS = 'obs-plugins/64bit'
/**
 * The same parts on Windows, and also: sound effects from other companies, and files that only help the engine's own
 * developers. d3dcompiler_47.dll came with Chromium but stays, because the engine draws with it.
 *
 * obs-vulkan*.json stay out as well. OBS uses these two to have its recorder loaded into every game that uses Vulkan, even
 * if only the screen is recorded. Started from its own folder the engine does not find them, but no game should ever notice
 * this app by accident, least of all one with anti-cheat. The "Game" source works without them for DirectX and OpenGL.
 */
const UNUSED_WINDOWS_ENGINE = [
  '**/*.{pdb,lib}', `${WINDOWS_PLUGINS}/*.{pak,dat,bin,json}`, `${WINDOWS_PLUGINS}/locales`,
  `${WINDOWS_PLUGINS}/{libcef,chrome_elf,libEGL,libGLESv2,vk_swiftshader,vulkan-1,dxcompiler,dxil}.dll`, `${WINDOWS_PLUGINS}/obs-browser*`,
  `${WINDOWS_PLUGINS}/{mediasoup-connector,obs-webrtc,obs-ndi,decklink,vlc-video,win-openvr,win-spout,Spout,SpoutDX,SpoutLibrary,obs-vst,rtmp-services}.dll`,
  `${WINDOWS_PLUGINS}/win-streamlabs-vst.exe`, 'datachannel.dll', 'openvr_api.dll', 'data/obs-plugins/win-dshow/obs-virtualcam-module*.dll',
  'data/obs-plugins/win-capture/obs-vulkan*.json',
  'data/obs-plugins/{obs-browser,obs-webrtc,obs-ndi,decklink,vlc-video,win-openvr,win-spout,obs-vst,win-streamlabs-vst,rtmp-services}',
]
const without = (unused) => ['**/*', ...unused.map((path) => `!obs-studio-node/${path}{,/**}`)]

export function createConfig(env) {
  const signMac = Boolean(env.CSC_LINK || env.CSC_NAME)
  const signWindows = Boolean(env.WIN_CSC_LINK || env.CSC_LINK)
  const notarize =
    signMac &&
    Boolean(
      (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID) ||
        (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER) ||
        env.APPLE_KEYCHAIN_PROFILE,
    )

  return {
    // The same values as in src/shared/constants.ts and package.json; tests/unit/packaging.test.ts compares them.
    appId: 'app.clipline.desktop',
    productName: 'Clipline',
    copyright: 'Clipline is free software under the GNU GPL, version 3 or later',
    directories: { output: 'dist', buildResources: 'resources' },

    files: [
      'out/**',
      '!out/**/*.map',
      // Only for previewing the interface in a browser; present on some developers' computers.
      '!out/renderer/mock{.mp4,,/**}',
      // Already built into out/renderer. Their licences are in THIRD-PARTY-NOTICES.md.
      '!node_modules/{react,react-dom,scheduler}/**',
      '!node_modules/{@fontsource-variable,@phosphor-icons}/**',
    ],
    extraResources: [
      { from: 'resources/tray', to: 'tray' },
      { from: 'resources/sounds', to: 'sounds' },
      { from: 'resources/icon.png', to: 'icon.png' },
      { from: 'LICENSE', to: 'LICENSE.txt' },
      { from: 'THIRD-PARTY-NOTICES.md', to: 'THIRD-PARTY-NOTICES.md' },
    ],

    // Nothing to rebuild: node_modules has no native modules, and the engine arrives ready-made for a stable
    // interface (Node-API) that does not change between Electron versions.
    npmRebuild: false,

    // Stop other programs from using the installed app as a general Node.js runtime or attaching a debugger, and only run
    // the code we packed. Consequences: child_process.fork() does not work in the packaged app (use utilityProcess),
    // and Playwright cannot drive it. Not set: the interface is loaded from file://, so it keeps the file protocol fuse.
    electronFuses: {
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    },

    beforePack({ packager, electronPlatformName, arch, targets }) {
      const problems = findProblems({
        root: packager.projectDir,
        platform: electronPlatformName,
        arch: Arch[arch],
        env: process.env,
        forSharing: targets.length > 0,
      })
      if (problems.length) throw new Error(`Cannot build the installer.\n- ${problems.join('\n- ')}`)
    },

    mac: {
      category: 'public.app-category.video',
      icon: 'resources/icon.icns',
      // One processor per run (add --arm64 or --x64), because the engine is fetched only for the computer that builds.
      target: ['dmg'],
      artifactName: '${productName}-${version}-mac-${arch}.${ext}',
      // The engine can only record system sound from macOS 13 on.
      minimumSystemVersion: '13.0',
      extraResources: [
        {
          from: 'vendor/engine/darwin-${arch}',
          to: 'engine',
          filter: without(UNUSED_MAC_ENGINE),
        },
      ],
      // "-" signs the app and every library in it without a certificate. Apple Silicon refuses to run unsigned code.
      identity: signMac ? undefined : '-',
      forceCodeSigning: signMac,
      notarize,
      hardenedRuntime: true,
      entitlements: 'resources/entitlements.mac.plist',
      entitlementsInherit: 'resources/entitlements.mac.plist',
      extendInfo: {
        NSMicrophoneUsageDescription: 'Clipline adds your voice to your clips when you turn the microphone on.',
        NSCameraUsageDescription: 'Clipline shows your webcam in your clips when you add it to a scene.',
      },
    },
    dmg: { title: '${productName} ${version}', writeUpdateInfo: false },

    win: {
      icon: 'resources/icon.ico',
      target: [{ target: 'nsis', arch: ['x64'] }],
      extraResources: [{ from: 'vendor/engine/win32-${arch}', to: 'engine', filter: without(UNUSED_WINDOWS_ENGINE) }],
      forceCodeSigning: signWindows,
      // Leave the engine's game-capture helpers exactly as they came; anti-cheat software may know them by signature.
      signExts: ['.node', '!inject-helper32.exe', '!inject-helper64.exe', '!get-graphics-offsets32.exe', '!get-graphics-offsets64.exe'],
    },
    nsis: {
      // A short wizard that installs only for the current user, so it never needs administrator rights.
      // resources/installer.nsh skips its "for all users?" page.
      oneClick: false,
      perMachine: false,
      allowElevation: false,
      packElevateHelper: false,
      differentialPackage: false,
      include: 'resources/installer.nsh',
      artifactName: '${productName}-${version}-windows-setup.${ext}',
      uninstallDisplayName: '${productName}',
    },

    // Installers are uploaded by hand after testing. Nothing here may publish them.
    publish: null,
  }
}

// A secret that is not set in GitHub arrives as an empty string, which electron-builder would treat as a certificate.
for (const name of ['CSC_LINK', 'CSC_NAME', 'CSC_KEY_PASSWORD', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']) {
  if (process.env[name] === '') delete process.env[name]
}

export default createConfig(process.env)
