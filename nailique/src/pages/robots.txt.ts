import type { APIRoute } from 'astro'

// Zolang de site een voorstel is, vraagt elke pagina zelf (noindex) om niet in zoekmachines te komen.
export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *\nAllow: /\n\nSitemap: ${new URL('/sitemap-index.xml', site).href}\n`)
