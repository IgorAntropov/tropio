import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { defineNuxtModule } from 'nuxt/kit';

const defaultLocale = 'ru';
const localAdmin = defineNuxtModule({
  async setup(_, nuxt) {
    nuxt.hook('pages:extend', (pages) => {
      pages.push({
        name: 'admin',
        path: '/admin',
        file: fileURLToPath(new URL(nuxt.options.dev
          ? './src/pages/admin/ui/AdminDemoPage.vue'
          : './src/pages/admin/ui/AdminAccessPage.vue', import.meta.url)),
      });
    });
    if (!nuxt.options.dev) {
      return;
    }

    const { localHandbookPrefix, serveLocalHandbook } = await import('./server/utils/local-handbook.ts');
    const base = nuxt.options.app.baseURL.replace(/\/+$/, '');

    nuxt.hook('nitro:config', (config) => {
      config.devHandlers ??= [];
      config.devHandlers.push({
        route: `${base}${localHandbookPrefix.slice(0, -1)}`,
        handler: event => serveLocalHandbook(event.node.req, event.node.res),
      });
    });
  },
});

export default defineNuxtConfig({
  compatibilityDate: '2026-11-18',
  devtools: { enabled: false },
  modules: ['@nuxt/eslint', '@nuxtjs/i18n', localAdmin],
  plugins: [
    fileURLToPath(new URL('./src/app/plugins/offline-navigation.client.ts', import.meta.url)),
    fileURLToPath(new URL('./src/app/plugins/navigation-history.client.ts', import.meta.url)),
  ],
  i18n: {
    defaultLocale,
    locales: [{ code: defaultLocale, language: defaultLocale, file: 'ru.json' }],
    strategy: 'no_prefix',
    detectBrowserLanguage: false,
  },
  css: ['@fsd/shared/styles/main.css'],
  routeRules: {
    '/': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/catalog': { headers: { 'cache-control': 'no-store' } },
    '/catalog/**': { headers: { 'cache-control': 'no-store' } },
    '/chats': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/notifications': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' } },
    '/organizers/**': { headers: { 'cache-control': 'no-store' } },
    '/feed': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/invite/**': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' } },
    '/trip-friend-invitations/**': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' } },
    '/map': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/login': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/register': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/verify-email': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/request-password-reset': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/reset-password': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/admin': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' } },
    '/profile': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/profile/friends': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' } },
    '/trips': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/trips/**': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
  },
  alias: {
    '@fsd': fileURLToPath(new URL('./src', import.meta.url)),
  },
  vite: {
    plugins: [tailwindcss()],
    ssr: { noExternal: ['@phosphor-icons/vue'] },
  },
  hooks: {
    'build:manifest'(manifest) {
      const mapLibreAdapter = Object.values(manifest).find(resource => resource.name === 'maplibre-adapter');
      if (!mapLibreAdapter) {
        return;
      }

      mapLibreAdapter.prefetch = false;
      for (const file of mapLibreAdapter.css ?? []) {
        const stylesheet = manifest[file];
        if (stylesheet) {
          stylesheet.prefetch = false;
        }
      }
    },
    async 'nitro:config'(config) {
      if (!config.dev) {
        return;
      }

      const { localLoginPath, prefillLocalLogin } = await import('./server/utils/local-login-prefill.ts');
      config.devHandlers ??= [];
      config.devHandlers.push({
        route: localLoginPath,
        handler: event => prefillLocalLogin(event.node.req, event.node.res),
      });
    },
  },
  runtimeConfig: {
    bffBaseUrl: 'http://127.0.0.1:3001',
    bffProxySecret: '',
    bffTrustProxy: false,
    public: {
      appUrl: '',
      oauthProviders: '',
      landingUrl: '',
      routeMapStyle: '',
      siteMode: 'combined',
      siteUrl: 'http://127.0.0.1:3000',
    },
  },
  app: {
    head: {
      htmlAttrs: { lang: defaultLocale },
      link: [{ key: 'favicon', rel: 'icon', href: '/favicon.ico?v=trulala' }],
    },
  },
});
