/**
 * Rendert de nagelbeelden naar src/assets/beelden/*.webp.
 *
 * Gebruik: node tools/beelden.mjs [naam ...]   (zonder namen: alles)
 * Nodig: Playwright met Chromium (npx playwright install chromium).
 */
import { build } from 'esbuild'
import sharp from 'sharp'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'

// zoekt Playwright in het project of, via NODE_PATH, in een globale installatie
const { chromium } = createRequire(import.meta.url)('playwright')

const uit = 'src/assets/beelden'
await mkdir(uit, { recursive: true })
const { outputFiles } = await build({ entryPoints: ['tools/beelden.ts'], bundle: true, format: 'iife', write: false })
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const pagina = await browser.newPage()
pagina.on('pageerror', (f) => { console.error(f.message); process.exitCode = 1 })
await pagina.addScriptTag({ content: outputFiles[0].text })
const alle = await pagina.evaluate(() => window.maak.namen)
const gekozen = process.argv.slice(2)
for (const naam of gekozen.length ? alle.filter((n) => gekozen.some((g) => n.startsWith(g))) : alle) {
  const data = await pagina.evaluate((n) => window.maak.een(n), naam)
  const info = await sharp(Buffer.from(data.split(',')[1], 'base64')).webp({ quality: 86, alphaQuality: 92, effort: 6 }).toFile(`${uit}/${naam}.webp`)
  console.log(naam.padEnd(22), `${info.width}x${info.height}`, `${(info.size / 1024).toFixed(1)} kB`)
}
await browser.close()
