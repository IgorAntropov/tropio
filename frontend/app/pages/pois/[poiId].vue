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
let backgroundRequest: AbortController | undefined;
let lastBackgroundRead = -Infinity;

async function revalidate() {
  const current = data.value;
  if (document.visibilityState !== 'visible' || !current || status.value !== 'success'
    || backgroundRequest || performance.now() - lastBackgroundRead < 300) {
    return;
  }
  const operation = new AbortController();
  backgroundRequest = operation;
  const isCurrent = () => !operation.signal.aborted && data.value === current && status.value === 'success';
  try {
    const fresh = await editorApi.getPoi(poiId, AbortSignal.any([operation.signal, AbortSignal.timeout(12_000)]), 'global');
    if (isCurrent()) {
      data.value = fresh;
    }
  }
  catch (failure) {
    if (isCurrent() && readFailureStatus(failure) === 404) {
      data.value = undefined;
      error.value = createError({ statusCode: 404 });
    }
  }
  finally {
    lastBackgroundRead = performance.now();
    backgroundRequest = undefined;
  }
}

function restore(event: PageTransitionEvent) {
  if (event.persisted) {
    void revalidate();
  }
}

onMounted(() => {
  window.addEventListener('focus', revalidate);
  window.addEventListener('pageshow', restore);
  document.addEventListener('visibilitychange', revalidate);
});

onBeforeUnmount(() => {
  backgroundRequest?.abort();
  window.removeEventListener('focus', revalidate);
  window.removeEventListener('pageshow', restore);
  document.removeEventListener('visibilitychange', revalidate);
});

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
