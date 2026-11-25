import {
  pwaIcon192,
  pwaScope,
  pwaThemeColor,
} from '#shared/pwa';

export default defineEventHandler((event) => {
  const { app, public: { siteMode } } = useRuntimeConfig(event);
  if (siteMode === 'landing') {
    throw createError({ statusCode: 404 });
  }
  const scope = pwaScope(app.baseURL);
  setResponseHeader(event, 'content-type', 'application/manifest+json; charset=utf-8');
  return {
    id: scope,
    name: 'Тру-ла-ла',
    short_name: 'Тру-ла-ла',
    lang: 'ru',
    start_url: scope,
    scope,
    display: 'standalone',
    theme_color: pwaThemeColor,
    background_color: '#ffffff',
    icons: [
      { src: pwaIcon192, sizes: '192x192', type: 'image/png' },
      { src: 'trulala-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
});
