// Screenshot an interface page without opening a browser window.
//   npm run ui -- --port 5201            (in the background, once)
//   npm run shot -- "http://127.0.0.1:5201/?page=library" .shots/library.png [--size 1180x760] [--js "code to run first"] [--wait 400]
const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { dirname, resolve } = require('node:path')

const args = process.argv.slice(2).filter((arg) => !arg.startsWith('scripts/'))
const option = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback)
const [url, output] = args
const [width, height] = option('size', '1180x760').split('x').map(Number)
const pause = (ms) => new Promise((done) => setTimeout(done, ms))

app.setPath('userData', `${app.getPath('temp')}/clipline-shot-${process.pid}`)
app.dock?.hide()
app.whenReady().then(async () => {
  const window = new BrowserWindow({ width, height, show: false, frame: false, webPreferences: { offscreen: true } })
  window.webContents.on('console-message', (event) => event.level === 'error' && console.error('[page]', event.message))
  try {
    await window.loadURL(url)
    await pause(700)
    if (option('js')) await window.webContents.executeJavaScript(`(async () => { ${option('js')} })()`)
    await pause(Number(option('wait', 400)))
    await window.webContents.executeJavaScript('document.fonts.ready.then(() => 1)')
    const image = await window.webContents.capturePage()
    mkdirSync(dirname(resolve(output)), { recursive: true })
    writeFileSync(output, image.toPNG())
    console.log('saved', output, image.getSize())
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
