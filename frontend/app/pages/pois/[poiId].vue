<script setup lang="ts">
import { PoiDetailsPage } from '@fsd/pages/poi';
import {
  isResourceId,
  readFailureStatus,
} from '@fsd/shared/api';
import { editorApi } from '@fsd/shared/api/editor';
import type { Poi } from '@fsd/shared/api/editor';

definePageMeta({
  key: route => route.path,
  layout: 'workspace',
  middleware: 'workspace',
  publicWorkspace: true,
});

const route = useRoute();
const poiId = String(route.params.poiId).toLowerCase();
const request = useLazyAsyncData(`public-poi-${poiId}`, async (_app, { signal }) => {
  if (!isResourceId(poiId)) {
    throw createError({ statusCode: 404 });
  }
  if (import.meta.client) {
    return editorApi.getPoi(poiId, signal, 'global');
  }
  return $fetch<Poi>(`/api/v1/pois/${poiId}`, {
    cache: 'no-store',
    credentials: 'omit',
    query: { scope: 'global' },
    retry: 0,
    signal,
  });
});
const { data, error, status, refresh } = request;
const problem = computed(() => error.value ? readFailureStatus(error.value) : undefined);

useSeoMeta({ title: () => data.value?.name ?? 'Место', robots: 'noindex' });

if (import.meta.server) {
  await request;
  if (problem.value) {
    setResponseStatus(problem.value);
  }
}
</script>

<template>
  <PoiDetailsPage
    :pending="status === 'pending' || status === 'idle'"
    :poi="data ?? undefined"
    :status="problem"
    @retry="refresh()"
  />
</template>
