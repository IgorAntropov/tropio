<script setup lang="ts">
import type { Poi } from '@fsd/shared/api/editor';
import { poiPublicationsApi } from '@fsd/shared/api/poi-publications';
import {
  UiButton,
  UiSkeleton,
} from '@fsd/shared/ui/kit';

const props = defineProps<{ authorId: string }>();
const pois = shallowRef<Poi[]>([]);
const cursor = ref<string | null>(null);
const loading = ref(true);
const failed = ref(false);
const headingId = useId();
let active: AbortController | undefined;

async function load(after?: string) {
  active?.abort();
  const request = new AbortController();
  active = request;
  loading.value = true;
  failed.value = false;
  if (!after) {
    pois.value = [];
    cursor.value = null;
  }
  try {
    const page = await poiPublicationsApi.listByAuthor(props.authorId, after, request.signal);
    if (!request.signal.aborted) {
      const known = new Set(pois.value.map(item => item.poi_id));
      pois.value = [...pois.value, ...page.items.filter(item => !known.has(item.poi_id))];
      cursor.value = page.next_cursor;
    }
  }
  catch {
    if (!request.signal.aborted) {
      failed.value = true;
    }
  }
  finally {
    if (!request.signal.aborted) {
      loading.value = false;
    }
  }
}

function refreshVisible() {
  if (document.visibilityState === 'visible') {
    void load();
  }
}

onMounted(() => {
  watch(() => props.authorId, () => void load(), { immediate: true });
  document.addEventListener('visibilitychange', refreshVisible);
});
onBeforeUnmount(() => {
  active?.abort();
  if (import.meta.client) {
    document.removeEventListener('visibilitychange', refreshVisible);
  }
});
</script>

<template>
  <section v-if="pois.length || loading || failed" :aria-labelledby="headingId" class="profile-places">
    <h2 :id="headingId" class="tk-section-title">Опубликованные места</h2>
    <div v-if="loading && !pois.length" aria-busy="true" role="status">
      <span class="tk-sr-only">Загружаем места</span>
      <UiSkeleton class="profile-places-skeleton" />
    </div>
    <ul v-if="pois.length">
      <li v-for="poi in pois" :key="poi.poi_id">
        <NuxtLink
          class="tk-text-link"
          :to="{ path: '/pois/' + poi.poi_id, query: { returnTo: '/organizers/' + authorId } }"
        >{{ poi.name }}</NuxtLink>
      </li>
    </ul>
    <p v-if="failed" class="tk-field-error" role="status">Не удалось загрузить места.</p>
    <UiButton
      v-if="cursor || failed"
      :loading="loading"
      @click="load(cursor ?? undefined)"
    >{{ failed ? 'Повторить' : 'Показать ещё места' }}</UiButton>
  </section>
</template>

<style scoped>
.profile-places { display: grid; justify-items: start; gap: var(--tk-space-2); min-inline-size: 0; }
.profile-places ul { padding: 0; margin: 0; list-style: none; }
.profile-places .tk-text-link { display: inline-flex; align-items: center; min-block-size: var(--tk-target); color: var(--tk-accent); overflow-wrap: anywhere; }
.profile-places-skeleton { inline-size: min(13rem, 60dvw); block-size: 2rem; }
</style>
