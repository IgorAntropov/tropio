import tailwindcss from '@tailwindcss/vite';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { defineNuxtModule } from 'nuxt/kit';

const defaultLocale = 'ru';
const checkoutBuild = process.env.TROPIO_CHECKOUT_NUXT_BUILD === '1';
const localConversationSocket = defineNuxtModule({
  async setup(_, nuxt) {
    if (!nuxt.options.dev) {
      return;
    }

    const { conversationSocketPath, proxyConversationUpgrade } = await import('./server/utils/local-conversation-socket.ts');
    nuxt.hook('listen', () => {
      const server = nuxt.server;
      if (!server || !('upgrade' in server)) {
        return;
      }

      const upgrade = server.upgrade;
      const bffBaseUrl = process.env.NUXT_BFF_BASE_URL ?? nuxt.options.runtimeConfig.bffBaseUrl;
      // Nitro's devProxy also matches HTTP and URL prefixes. Only intercept this upgrade.
      server.upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
        if (request.url === conversationSocketPath && request.headers.upgrade?.toLowerCase() === 'websocket') {
          return proxyConversationUpgrade(bffBaseUrl, request, socket, head);
        }

        return upgrade(request, socket, head);
      };
    });
  },
});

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
  buildDir: checkoutBuild ? fileURLToPath(new URL('../.local/checkout/nuxt', import.meta.url)) : undefined,
  devtools: { enabled: false },
  modules: ['@nuxt/eslint', '@nuxtjs/i18n', localAdmin, localConversationSocket],
  plugins: [
    fileURLToPath(new URL('./src/app/plugins/offline-navigation.client.ts', import.meta.url)),
    fileURLToPath(new URL('./src/app/plugins/navigation-history.client.ts', import.meta.url)),
  ],
  i18n: {
    defaultLocale,
    locales: [{ code: defaultLocale, language: defaultLocale, files: ['ru.json', 'relief.ru.json'] }],
    strategy: 'no_prefix',
    detectBrowserLanguage: false,
  },
  css: ['@fsd/shared/styles/main.css'],
  routeRules: {
    '/': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/catalog': { headers: { 'cache-control': 'no-store' } },
    '/catalog/**': { headers: { 'cache-control': 'no-store' } },
    '/chats': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/chats/**': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/notifications': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' } },
    '/organizers/**': { headers: { 'cache-control': 'no-store' } },
    '/organizations/**': { headers: { 'cache-control': 'no-store' } },
    '/feed': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/invite/**': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' } },
    '/trip-friend-invitations/**': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' } },
    '/map': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/pois/**': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/pois/manage': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' } },
    '/poi-duplicate-reports/**': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' } },
    '/poi-reports/**': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' } },
    '/moderation/**': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' } },
    '/login': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/register': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/verify-email': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/request-password-reset': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/reset-password': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/account-deletion': { headers: { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' } },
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
    cacheDir: checkoutBuild ? fileURLToPath(new URL('../.local/checkout/vite', import.meta.url)) : undefined,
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
      const { serveLocalTerrain } = await import('./server/utils/local-terrain.ts');
      const { terrainPilotPath } = await import('./shared/utils/terrain-pilot-files.ts');
      config.devHandlers ??= [];
      config.devHandlers.push({
        route: localLoginPath,
        handler: event => prefillLocalLogin(event.node.req, event.node.res),
      });
      config.devHandlers.push({
        route: `${(config.baseURL ?? '/').replace(/\/+$/, '')}${terrainPilotPath.slice(0, -1)}`,
        handler: event => serveLocalTerrain(event.node.req, event.node.res),
      });
    },
  },
  runtimeConfig: {
    bffBaseUrl: 'http://127.0.0.1:3001',
    bffProxySecret: '',
    bffTrustProxy: false,
    public: {
      aiTripPlannerEnabled: process.env.TROPIO_AI_PREVIEW_ENABLED === '1',
      appUrl: '',
      oauthProviders: '',
      registrationDocumentsRequired: false,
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
