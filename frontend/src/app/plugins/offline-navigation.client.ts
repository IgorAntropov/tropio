import { pwaScope } from '#shared/pwa';

export default defineNuxtPlugin(() => {
  const { app: { baseURL, buildId }, public: { siteMode } } = useRuntimeConfig();
  if (siteMode !== 'landing' && window.isSecureContext && 'serviceWorker' in navigator) {
    onNuxtReady(async () => {
      try {
        await navigator.serviceWorker.register(`${pwaScope(baseURL)}navigation-worker.js?build=${encodeURIComponent(buildId)}`);
      }
      catch {
        return;
      }
    });
  }
});
