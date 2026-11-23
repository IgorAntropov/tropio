export default defineEventHandler((event) => {
  const config = useRuntimeConfig(event);
  const origin = new URL(config.public.siteUrl).origin;
  setResponseHeader(event, 'content-type', 'text/plain; charset=UTF-8');
  return ['User-agent: *', 'Allow: ' + config.app.baseURL + 'welcome', 'Allow: /catalog', 'Disallow: /api/', 'Disallow: /trips', 'Disallow: /profile', 'Sitemap: ' + origin + '/sitemap.xml', ''].join('\n');
});
