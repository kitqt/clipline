// Draws the app icon: Clipline's symbol on a night-blue tile.
// Run after changing the drawing or the colours:
//   npx electron scripts/make-app-icon.cjs [output folder]
// Writes icon.png, icon.ico and, on a Mac (needs iconutil), icon.icns.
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
    const render = async (size, platform) => {
      const source = `data:image/svg+xml;base64,${Buffer.from(drawing(size, platform)).toString('base64')}`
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
    mkdirSync(folder, { recursive: true })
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
