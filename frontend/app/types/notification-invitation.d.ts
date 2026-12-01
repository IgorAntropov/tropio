import '#app/nuxt';

declare module '#app/nuxt' {
  interface RuntimeNuxtHooks {
    'notifications:invitation:read': (notificationId: string) => Promise<void> | void;
  }
}
