import '#app/nuxt';

declare module '#app/nuxt' {
  interface RuntimeNuxtHooks {
    'catalog:participation:refresh': (tripId: string) => Promise<void> | void;
  }
}
