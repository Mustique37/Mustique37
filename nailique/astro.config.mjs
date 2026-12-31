// @ts-check
import { defineConfig } from 'astro/config'
import sitemap from '@astrojs/sitemap'

// Vul SITE_URL in zodra het domein vastligt; op Vercel wordt anders het productie-adres gebruikt.
const adres =
  process.env.SITE_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:4321')

export default defineConfig({
  site: adres,
  trailingSlash: 'always',
  integrations: [
    sitemap({
      i18n: { defaultLocale: 'nl', locales: { nl: 'nl-BE', fr: 'fr-BE', en: 'en' } },
      filter: (pagina) => !pagina.includes('/404'),
    }),
  ],
  build: { inlineStylesheets: 'auto', assets: 'm' },
  devToolbar: { enabled: false },
})
