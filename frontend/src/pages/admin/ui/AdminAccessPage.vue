<script setup lang="ts">
import {
  adminAccessProblem,
  ownerSessionHeaders,
} from '#shared/utils/admin-access';
import AdminPage from './AdminPage.vue';

definePageMeta({ layout: false });
const { public: { siteMode } } = useRuntimeConfig();
const headers = import.meta.server
  ? ownerSessionHeaders(useCookie('tropio_owner', { readonly: true }).value)
  : undefined;
if (siteMode === 'landing' || (import.meta.server && !headers)) {
  throw createError(adminAccessProblem(404));
}

const request = useRequestFetch();
let status = 503;
await request('/api/v1/admin/access', {
  headers,
  ignoreResponseError: true,
  retry: 0,
  onResponse({ response }) {
    status = response.status;
  },
}).catch(() => undefined);
if (status !== 204) {
  throw createError(adminAccessProblem(status));
}
</script>

<template>
  <AdminPage live />
</template>
