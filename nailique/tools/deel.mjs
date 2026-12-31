/**
 * Maakt de deelbeelden (public/og/*.jpg) en de icoontjes uit de site zelf.
 * Gebruik: zet `dist` op een lokale server en draai dan
 *   NODE_PATH=$(npm root -g) node tools/deel.mjs http://localhost:4330
 */
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { buildSync } from 'esbuild'
import sharp from 'sharp'

const basis = process.argv[2] ?? 'http://localhost:4321'
const enkel = process.argv[3]
const uit = new URL('../public/', import.meta.url).pathname
mkdirSync(`${uit}og`, { recursive: true })

/* ---------- Icoontjes: drie nagels, zoals in de naam ---------- */
const { omtrek } = await import('data:text/javascript;base64,' + Buffer.from(
  buildSync({ entryPoints: [new URL('../src/lib/vorm.ts', import.meta.url).pathname], bundle: true, format: 'esm', write: false }).outputFiles[0].contents).toString('base64'))
const nagel = (vorm, x, hoog, breed, voet, kleur) =>
  `<path transform="translate(${x} ${(voet - hoog).toFixed(2)})" fill="${kleur}" d="${omtrek(vorm, hoog / (breed / 2), breed / 2, 0.9, 22)}"/>`
const teken = (rond, schaal = 1) => {
  const m = (v) => +(v * schaal + 32 * (1 - schaal)).toFixed(2)
  const b = 14 * schaal
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="${rond}" fill="#6a0f33"/>`
    + nagel('amandel', m(8), 29 * schaal, b, m(53), '#ff5a4e') + nagel('stiletto', m(25), 43 * schaal, b, m(53), '#fbd3dc') + nagel('amandel', m(42), 26 * schaal, b, m(53), '#ff5a4e') + '</svg>'
}
if (!enkel || enkel === 'icoon') {
  writeFileSync(`${uit}favicon.svg`, teken(14))
  const png = (svg, n) => sharp(Buffer.from(svg), { density: 600 }).resize(n, n).png({ compressionLevel: 9 }).toBuffer()
  writeFileSync(`${uit}apple-touch-icon.png`, await png(teken(0, 0.9), 180))
  writeFileSync(`${uit}icoon-192.png`, await png(teken(14), 192))
  writeFileSync(`${uit}icoon-512.png`, await png(teken(14), 512))
  writeFileSync(`${uit}icoon-masker.png`, await png(teken(0, 0.76), 512))
  // een .ico is een klein kopje met daarachter gewoon een png
  const klein = await png(teken(10), 32)
  const kop = Buffer.alloc(22)
  kop.writeUInt16LE(1, 2); kop.writeUInt16LE(1, 4); kop[6] = 32; kop[7] = 32
  kop.writeUInt16LE(1, 10); kop.writeUInt16LE(32, 12); kop.writeUInt32LE(klein.length, 14); kop.writeUInt32LE(22, 18)
  writeFileSync(`${uit}favicon.ico`, Buffer.concat([kop, klein]))
  console.log('icoontjes klaar')
}

/* ---------- Deelbeelden: de tien torens met het woordmerk erboven ---------- */
if (!enkel || enkel === 'og') {
  const pw = createRequire(import.meta.url)('playwright')
  const b = await pw.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
  const p = await b.newPage({ viewport: { width: 1200, height: 630 } })
  await p.addInitScript(() => {
    // de klok loopt sneller, zodat de torens meteen op hun plaats staan
    const echt = window.requestAnimationFrame.bind(window); let t = 1000; window.__n = 0
    echt(function tik() { t += 50; window.__n++; echt(tik) })
    window.requestAnimationFrame = (g) => echt(() => g(t))
  })
  await p.goto(basis + '/', { waitUntil: 'load' })
  await p.evaluate(() => document.fonts.ready)
  await p.evaluate(() => {
    const merk = document.querySelector('.hero__plat').cloneNode(true)
    merk.setAttribute('class', '')
    const doos = Object.assign(document.createElement('div'), { id: 'og' })
    doos.append(merk, document.createElement('p'))
    document.querySelector('.hero__vast').append(doos)
    const stijl = document.createElement('style')
    stijl.textContent = `.nav, .hero__kop, .hero__hint, .uitgehard { display: none !important }
      /* alles een halve centimeter lager, zodat de hoogste toren onder de tekst blijft */
      .hero__vast { background: linear-gradient(var(--grond) calc(100% - var(--water) + 43px), var(--diep) calc(100% - var(--water) + 44px)) !important } .hero__vast > canvas { translate: 0 44px }
      #og { position: absolute; left: 0; right: 0; top: 38px; display: grid; justify-items: center; gap: 14px; color: var(--inkt); --nagel-1: var(--accent); --nagel-3: var(--accent) }
      #og svg { width: 340px; height: auto } #og p { font: 430 34px/1 var(--kop) }`
    document.head.append(stijl)
    scrollTo({ top: 860, behavior: 'instant' })
  })
  const wacht = (n) => p.evaluate((n) => new Promise((k) => { const s = window.__n; const w = () => (window.__n - s >= n ? k() : setTimeout(w, 30)); w() }), n)
  await wacht(46)
  for (const [taal, tekst] of [['nl', 'Nagelstudio in Gent'], ['fr', 'Studio d’ongles à Gand'], ['en', 'Nail studio in Ghent']]) {
    await p.evaluate((s) => { document.querySelector('#og p').textContent = s }, tekst)
    await sharp(await p.screenshot()).jpeg({ quality: 86, mozjpeg: true, chromaSubsampling: '4:4:4' }).toFile(`${uit}og/${taal}.jpg`)
    console.log(taal, 'klaar')
  }
  await b.close()
}
