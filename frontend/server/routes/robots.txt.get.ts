export default defineEventHandler((event) => {
  const { app, public: { siteMode, siteUrl } } = useRuntimeConfig(event);
  const origin = new URL(siteUrl).origin;
  const paths = siteMode === 'landing'
    ? ['Allow: ' + app.baseURL, 'Disallow: /api/']
    : ['Allow: /catalog', 'Disallow: /api/', 'Disallow: /trips', 'Disallow: /profile'];
  if (siteMode === 'combined') {
    paths.unshift('Allow: ' + app.baseURL + 'welcome');
  }
  setResponseHeader(event, 'content-type', 'text/plain; charset=UTF-8');
  return ['User-agent: *', ...paths, 'Sitemap: ' + origin + '/sitemap.xml', ''].join('\n');
});
