<script setup lang="ts">
import { AccountPanel } from '@fsd/shared/ui/account-panel';

definePageMeta({ layout: false });
const { t } = useI18n();
const { public: { siteMode } } = useRuntimeConfig();
const owner = import.meta.server ? useCookie<string | null>('tropio_owner', { readonly: true }).value : undefined;
if (siteMode === 'landing' || (import.meta.server && (!owner || !/^[\w-]{43}$/.test(owner)))) {
  throw createError({ statusCode: 404, statusMessage: 'Not found' });
}

const request = useRequestFetch();
let status = 503;
await request('/api/v1/admin/access', {
  headers: owner ? { cookie: `tropio_session=${owner}` } : undefined,
  ignoreResponseError: true,
  retry: 0,
  onResponse({ response }) {
    status = response.status;
  },
}).catch(() => undefined);
if (status !== 204) {
  throw createError(status >= 500
    ? { statusCode: 503, statusMessage: 'Service unavailable' }
    : { statusCode: 404, statusMessage: 'Not found' });
}
</script>

<template>
  <AccountPanel :title="t('identity.owner.title')">
    <p class="account-notice">{{ t('identity.owner.confirmed') }}</p>
    <nav :aria-label="t('identity.navigation')" class="account-links">
      <NuxtLink to="/feed">{{ t('identity.owner.back') }}</NuxtLink>
    </nav>
  </AccountPanel>
</template>
