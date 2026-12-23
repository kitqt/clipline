// Draws the app icon, Clipline's symbol on a night-blue tile, and from it the small ones near the clock (the tray).
// Run after changing the drawing or the colours:
//   npx electron scripts/make-app-icon.cjs [output folder]
// Writes icon.png, icon.ico, the folder tray and, on a Mac (needs iconutil), icon.icns.
const { app, BrowserWindow } = require('electron')
const { execFileSync } = require('node:child_process')
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

const { COLOURS, mark } = require('./mark.cjs')

// macOS icons leave a margin around the tile; Windows icons fill the square.
const TILE = { mac: { from: 100, size: 824, corner: 185, scale: 19 }, windows: { from: 12, size: 1000, corner: 200, scale: 23 } }
/** Below 48 pixels the symbol needs more of the tile to stay readable. */
const SMALL = 1.16

function drawing(size, platform) {
  const { from, size: side, corner, scale } = TILE[platform]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
  <defs><linearGradient id="tile" x2="0" y2="1"><stop stop-color="${COLOURS.dusk}"/><stop offset="1" stop-color="${COLOURS.night}"/></linearGradient></defs>
  <rect x="${from}" y="${from}" width="${side}" height="${side}" rx="${corner}" fill="url(#tile)"/>
  ${mark(512, 512, size < 48 ? scale * SMALL : scale)}
</svg>`
}

/**
 * The icon near the clock is the app icon. While clipping is off it loses its colour, and a recording adds a red dot. On
 * the Mac's menu bar only the symbol is left, because macOS colours it to suit the bar: just its opacity counts.
 */
const TRAY_STATES = ['clipping', 'idle', 'recording']
const RECORD = '#FF5A52'

function trayDrawing(size, platform, state) {
  const mac = platform === 'mac'
  const dot = mac ? { x: 25.4, y: 25.4, radius: 5.2, gap: 2 } : { x: 24.6, y: 24.6, radius: 6.4, gap: 1.8 }
  const symbol = mac ? mark(15.4, 16, 1.06, ['#000', '#000']) : mark(16, 16, size < 32 ? 0.88 : 0.8, state === 'idle' ? ['#8093A3', '#A9BAC7'] : undefined)
  // A line between the two halves: without colours, or at this size, they would run together.
  const cut = mac ? '<path d="M2 27 23 6" stroke="#000" stroke-width="2.2"/>' : ''
  const tile = mac ? '' : '<rect width="32" height="32" rx="6.5" fill="url(#tile)"/><rect x=".5" y=".5" width="31" height="31" rx="6" fill="none" stroke="#fff" stroke-opacity=".16"/>'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">
  <defs>
    <linearGradient id="tile" x2="0" y2="1"><stop stop-color="${COLOURS.dusk}"/><stop offset="1" stop-color="${COLOURS.night}"/></linearGradient>
    <mask id="room"><rect width="32" height="32" fill="#fff"/>${cut}${state === 'recording' ? `<circle cx="${dot.x}" cy="${dot.y}" r="${dot.radius + dot.gap}" fill="#000"/>` : ''}</mask>
  </defs>
  <g mask="url(#room)"${mac && state === 'idle' ? ' opacity=".45"' : ''}>${tile}${symbol}</g>
  ${state === 'recording' ? `<circle cx="${dot.x}" cy="${dot.y}" r="${dot.radius}" fill="${mac ? '#000' : RECORD}"/>` : ''}
</svg>`
}

/** An .ico entry in the classic bitmap form, which every Windows tool reads: rows bottom-up, blue first. */
function bitmapEntry({ size, pixels }) {
  const maskBytes = Math.ceil(size / 32) * 4 * size
  const entry = Buffer.alloc(40 + size * size * 4 + maskBytes)
  entry.writeUInt32LE(40, 0)
  entry.writeInt32LE(size, 4)
  entry.writeInt32LE(size * 2, 8)
  entry.writeUInt16LE(1, 12)
  entry.writeUInt16LE(32, 14)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4
      const to = 40 + ((size - 1 - y) * size + x) * 4
      entry[to] = pixels[from + 2]
      entry[to + 1] = pixels[from + 1]
      entry[to + 2] = pixels[from]
      entry[to + 3] = pixels[from + 3]
    }
  }
  return entry
}

function ico(images) {
  const entries = images.map((image) => (image.size === 256 ? image.png : bitmapEntry(image)))
  const header = Buffer.alloc(6 + images.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ size }, index) => {
    const at = 6 + index * 16
    header[at] = size % 256
    header[at + 1] = size % 256
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(entries[index].length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += entries[index].length
  })
  return Buffer.concat([header, ...entries])
}

function writeIcns(images, file) {
  const work = mkdtempSync(join(tmpdir(), 'clipline-icon-'))
  const set = join(work, 'icon.iconset')
  mkdirSync(set)
  for (const points of [16, 32, 128, 256, 512]) {
    writeFileSync(join(set, `icon_${points}x${points}.png`), images.get(points))
    writeFileSync(join(set, `icon_${points}x${points}@2x.png`), images.get(points * 2))
  }
  execFileSync('iconutil', ['--convert', 'icns', '--output', file, set])
  rmSync(work, { recursive: true })
}

app.setPath('userData', join(app.getPath('temp'), `clipline-icon-${process.pid}`))
app.dock?.hide()
app.whenReady().then(async () => {
  try {
    const folder = resolve(process.argv[2] ?? join(__dirname, '../resources'))
    const window = new BrowserWindow({ show: false })
    await window.loadURL('data:text/html,<title>icon</title>')
    const draw = async (size, svg) => {
      const source = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
      const [png, pixels] = await window.webContents.executeJavaScript(`(async () => {
        const image = new Image()
        image.src = ${JSON.stringify(source)}
        await image.decode()
        const canvas = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} })
        const context = canvas.getContext('2d')
        context.drawImage(image, 0, 0, ${size}, ${size})
        const { data } = context.getImageData(0, 0, ${size}, ${size})
        return [canvas.toDataURL('image/png').split(',')[1], Array.from(data)]
      })()`)
      return { size, png: Buffer.from(png, 'base64'), pixels }
    }
    const render = (size, platform) => draw(size, drawing(size, platform))
    const tray = join(folder, 'tray')
    rmSync(tray, { recursive: true, force: true })
    mkdirSync(tray, { recursive: true })
    for (const state of TRAY_STATES) {
      for (const [size, scale] of [[16, ''], [32, '@2x']]) writeFileSync(join(tray, `${state}Template${scale}.png`), (await draw(size, trayDrawing(size, 'mac', state))).png)
      const sizes = []
      for (const size of [16, 20, 24, 32, 40, 48, 64]) sizes.push(await draw(size, trayDrawing(size, 'windows', state)))
      writeFileSync(join(tray, `${state}.ico`), ico(sizes))
    }
    const mac = new Map()
    for (const size of [16, 32, 64, 128, 256, 512, 1024]) mac.set(size, (await render(size, 'mac')).png)
    writeFileSync(join(folder, 'icon.png'), mac.get(1024))
    if (process.platform === 'darwin') writeIcns(mac, join(folder, 'icon.icns'))
    const windows = []
    for (const size of [16, 24, 32, 48, 64, 128, 256]) windows.push(await render(size, 'windows'))
    writeFileSync(join(folder, 'icon.ico'), ico(windows))
    console.log('Icons written to', folder)
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
