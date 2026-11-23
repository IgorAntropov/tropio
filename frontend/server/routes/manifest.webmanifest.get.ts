import {
  pwaIcon192,
  pwaScope,
  pwaThemeColor,
} from '#shared/pwa';

export default defineEventHandler((event) => {
  const scope = pwaScope(useRuntimeConfig(event).app.baseURL);
  setResponseHeader(event, 'content-type', 'application/manifest+json; charset=utf-8');
  return {
    id: scope,
    name: 'Трулала',
    short_name: 'Трулала',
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
