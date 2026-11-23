import { pwaScope } from '#shared/pwa';

export default defineNuxtPlugin(() => {
  const { baseURL, buildId } = useRuntimeConfig().app;
  if (window.isSecureContext && 'serviceWorker' in navigator) {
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
