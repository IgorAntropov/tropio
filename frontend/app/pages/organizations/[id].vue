<script setup lang="ts">
import { OrganizationProfilePage } from '@fsd/pages/organization-profile';
import {
  CatalogFrame,
  usePublicResource,
} from '@fsd/pages/public-catalog';
import { isResourceId } from '@fsd/shared/api';
import type { OrganizationPublicProfile } from '@fsd/shared/api';
import { workspaceConfirmedKey } from '@fsd/shared/session';

definePageMeta({
  key: route => route.path,
  layout: 'workspace',
  middleware: ['workspace'],
  publicWorkspace: true,
});

const route = useRoute();
const { t } = useI18n();
const id = String(route.params.id).toLowerCase();
const sessionConfirmed = useState<boolean | null>(workspaceConfirmedKey, () => null);
const profile = usePublicResource('public-organization-' + id, async (signal) => {
  if (!isResourceId(id)) {
    throw createError({ statusCode: 404 });
  }
  const result = await $fetch<OrganizationPublicProfile>(`/api/v1/organizations/${id}/profile`, {
    cache: 'no-store',
    credentials: 'omit',
    retry: 0,
    signal,
    timeout: 10000,
  });
  if (result?.id !== id) {
    throw createError({ statusCode: 503 });
  }
  return result;
});

const canonical = new URL('/organizations/' + encodeURIComponent(id), useRuntimeConfig().public.siteUrl).href;
useSeoMeta({
  title: () => t('pageTitle', { title: profile.value.value?.name ?? t('organizationProfile.title') }),
  robots: () => profile.value.value ? 'index,follow' : 'noindex,nofollow',
  ogTitle: () => profile.value.value?.name,
  ogUrl: () => profile.value.value ? canonical : undefined,
});
useHead(() => ({ link: profile.value.value ? [{ rel: 'canonical', href: canonical }] : [] }));

if (import.meta.server) {
  await profile.ready;
  const status = profile.status.value;
  if (status && status !== 200 && !(status === 404 && sessionConfirmed.value && isResourceId(id))) {
    setResponseStatus(status);
  }
}
</script>

<template>
  <CatalogFrame :session-confirmed="sessionConfirmed">
    <div class="organization-profile-scroll" data-scroll-region="organization-profile">
      <OrganizationProfilePage
        :id="id"
        :profile="profile.value.value ?? undefined"
        :public-pending="profile.pending.value"
        :public-status="profile.status.value"
        :session-confirmed="sessionConfirmed"
        @retry-public="profile.refresh"
      />
    </div>
  </CatalogFrame>
</template>

<style scoped>
.organization-profile-scroll { min-inline-size: 0; }
.catalog-workspace-content .organization-profile-scroll { min-block-size: 0; overflow: auto; }
</style>
