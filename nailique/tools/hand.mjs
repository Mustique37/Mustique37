/**
 * Rendert de hand uit tools/hand.ts en pakt de vier lichtkaarten samen in één grijze WebP van 2 x 2 tegels:
 * linksboven strijklicht, rechtsboven omgevingsschaduw, linksonder glans, rechtsonder masker.
 * De plaats van de nagels komt in src/config/hand.json.
 *
 * Gebruik: node tools/hand.mjs   (duurt ongeveer een minuut zonder grafische kaart)
 */
import { build } from 'esbuild'
import sharp from 'sharp'
import { createRequire } from 'node:module'
import { writeFile } from 'node:fs/promises'

// zoekt Playwright in het project of, via NODE_PATH, in een globale installatie
const { chromium } = createRequire(import.meta.url)('playwright')

const B = 900
const H = 1200
const { outputFiles } = await build({ entryPoints: ['tools/hand.ts'], bundle: true, format: 'esm', write: false })
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const pagina = await browser.newPage({ viewport: { width: B, height: H } })
pagina.setDefaultTimeout(300_000)
pagina.on('pageerror', (f) => { console.error(f.message); process.exitCode = 1 })
await pagina.route('http://hand.lokaal/**', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><body><script type="module">${outputFiles[0].text}</script>` }))
await pagina.goto('http://hand.lokaal/?raw=1&aa=2', { timeout: 300_000 })
await pagina.waitForFunction(() => document.title === 'klaar')
const [png, ankers] = await pagina.evaluate(() => [window.uit, window.ankers])
await browser.close()

const bron = Buffer.from(png.split(',')[1], 'base64')
const tegel = (i) => sharp(bron).extract({ left: i * B, top: 0, width: B, height: H }).greyscale().toBuffer()
const [licht, schaduw, glans, masker] = await Promise.all([0, 1, 2, 3].map(tegel))
const info = await sharp({ create: { width: B * 2, height: H * 2, channels: 3, background: '#000' } })
  .composite([
    { input: licht, left: 0, top: 0 },
    { input: schaduw, left: B, top: 0 },
    { input: glans, left: 0, top: H },
    { input: masker, left: B, top: H },
  ])
  .webp({ quality: 82, effort: 6, smartSubsample: true })
  .toFile('src/assets/hand.webp')
await writeFile('src/config/hand.json', JSON.stringify(ankers, null, 1) + '\n')
console.log(`hand.webp ${(info.size / 1024).toFixed(1)} kB, ${ankers.length} nagels`)
