// Draws the pictures of the Discord bot in the app's Glacier colours: resources/discord/icon.png and banner.png.
//   npx electron scripts/make-bot-pictures.cjs
// They are uploaded by hand: see docs/discord-app-setup.md.
const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const { COLOURS, mark } = require('./mark.cjs')

const { night: NIGHT, dusk: DUSK, panel: PANEL, ice: ICE, lilac: LILAC, slate: SLATE } = COLOURS

/** Discord cuts icons to a circle, so the middle of the play symbol sits on the middle of the picture. */
function icon() {
  const size = 1024
  return svg(size, size, `
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${DUSK}"/><stop offset="1" stop-color="${NIGHT}"/></linearGradient></defs>
    <rect width="${size}" height="${size}" fill="url(#g)"/>
    ${mark(size / 2, size / 2, 23)}`)
}

/**
 * What the app does, as its sound line: everything that happened, and the last moments cut out and kept.
 * The lower left stays quiet, because Discord puts the icon there.
 */
function banner() {
  const [width, height, step, bar] = [1360, 480, 20, 8]
  const cutAt = (y) => 960 - (y - height / 2) * 0.55
  const loud = (x) => 0.3 + 0.26 * Math.sin(x / 61) + 0.2 * Math.sin(x / 23 + 1) + 0.16 * Math.sin(x / 11 + 2)
  let bars = ''
  for (let x = 6; x < width; x += step) {
    const half = 26 + 150 * Math.max(0.04, Math.min(1, loud(x) * (x > 700 ? 1.25 : 0.8)))
    bars += `<rect x="${x}" y="${height / 2 - half}" width="${bar}" height="${2 * half}" rx="${bar / 2}"/>`
  }
  const side = (gap) => `${cutAt(0) + gap},0 ${cutAt(height) + gap},${height}`
  return svg(width, height, `
    <defs>
      <linearGradient id="kept" x1="860" x2="${width}" y1="0" y2="0" gradientUnits="userSpaceOnUse"><stop stop-color="${LILAC}"/><stop offset="0.7" stop-color="${ICE}"/></linearGradient>
      <linearGradient id="past" x1="0" x2="940" y1="0" y2="0" gradientUnits="userSpaceOnUse"><stop stop-color="${SLATE}" stop-opacity="0"/><stop offset="0.35" stop-color="${SLATE}" stop-opacity="0.5"/><stop offset="1" stop-color="${SLATE}"/></linearGradient>
      <clipPath id="before"><polygon points="0,0 ${side(-16)} 0,${height}"/></clipPath>
      <clipPath id="after"><polygon points="${side(16)} ${width},${height} ${width},0"/></clipPath>
    </defs>
    <rect width="${width}" height="${height}" fill="${NIGHT}"/>
    <polygon points="${side(16)} ${width},${height} ${width},0" fill="${PANEL}"/>
    <g clip-path="url(#before)" fill="url(#past)">${bars}</g>
    <g clip-path="url(#after)" fill="url(#kept)">${bars}</g>`)
}

const svg = (width, height, inside) => ({ width, height, text: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${inside}</svg>` })

app.dock?.hide()
app.whenReady().then(async () => {
  const folder = join(__dirname, '..', 'resources', 'discord')
  mkdirSync(folder, { recursive: true })
  const window = new BrowserWindow({ show: false })
  await window.loadURL('data:text/html,')
  for (const [name, picture] of Object.entries({ icon: icon(), banner: banner() })) {
    const data = await window.webContents.executeJavaScript(`new Promise((done, fail) => {
      const { width, height, text } = ${JSON.stringify(picture)}
      const image = new Image()
      image.onerror = () => fail(new Error('The drawing has a mistake'))
      image.onload = () => {
        const canvas = Object.assign(document.createElement('canvas'), { width, height })
        canvas.getContext('2d').drawImage(image, 0, 0)
        done(canvas.toDataURL('image/png').split(',')[1])
      }
      image.src = 'data:image/svg+xml,' + encodeURIComponent(text)
    })`)
    writeFileSync(join(folder, `${name}.png`), Buffer.from(data, 'base64'))
  }
  app.quit()
}).catch((error) => { console.error(error); app.exit(1) })
