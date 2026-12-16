<script setup lang="ts">
import { readFailureStatus } from '@fsd/shared/api';
import { poiPublicationsApi } from '@fsd/shared/api/poi-publications';
import type { PoiAuthorShowcasePage } from '@fsd/shared/api/poi-publications';
import {
  historyEntry,
  readListDepth,
  writeListDepth,
} from '@fsd/shared/navigation';
import {
  UiButton,
  UiImage,
  UiSkeleton,
} from '@fsd/shared/ui/kit';

const props = defineProps<{ authorId: string }>();
const emit = defineEmits<{ unavailable: [] }>();
type LoadMode = 'replace' | 'append';

const route = useRoute();
const { locale } = useI18n();
const pageSize = 3;
const headingId = useId();
const section = useTemplateRef<HTMLElement>('section');
const listKey = computed(() => 'organizer-places:' + props.authorId);
const profilePath = computed(() => '/organizers/' + props.authorId);
const number = computed(() => new Intl.NumberFormat(locale.value));
const page = shallowRef<PoiAuthorShowcasePage>();
const loading = ref(true);
const restoring = ref(true);
const failed = ref<LoadMode>();
let active: { controller: AbortController; mode: LoadMode } | undefined;

function remember(event: MouseEvent, id: string) {
  if (event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.defaultPrevented) {
    historyEntry(route.fullPath)?.selections.set(listKey.value, id);
  }
}

async function restoreFocus(path: string, key: string, signal: AbortSignal) {
  const view = historyEntry(path);
  const selected = view?.selections.get(key);
  if (!selected) {
    return;
  }
  await nextTick();
  if (signal.aborted || route.fullPath !== path) {
    return;
  }
  view?.selections.delete(key);
  const target = section.value?.querySelector<HTMLElement>('[data-scroll-anchor="' + CSS.escape(selected) + '"]');
  if (document.activeElement === document.body) {
    target?.focus({ preventScroll: true });
  }
}

async function load(mode: LoadMode = 'replace') {
  const previous = page.value;
  if (mode === 'append' && (active || !previous?.next_cursor)) {
    return;
  }
  active?.controller.abort();
  const request = { controller: new AbortController(), mode };
  active = request;
  const { signal } = request.controller;
  const path = route.fullPath;
  const key = listKey.value;
  const author = props.authorId;
  loading.value = true;
  failed.value = undefined;
  let cursor = mode === 'append' ? previous?.next_cursor ?? null : null;
  let depth = mode === 'append' ? readListDepth(path, key) : 0;
  const targetDepth = mode === 'append' ? depth + 1 : readListDepth(path, key);
  const items = new Map((mode === 'append' ? previous?.items ?? [] : []).map(item => [item.poi_id, item]));
  let count = 0;
  try {
    do {
      const current = await poiPublicationsApi.listByAuthor(author, cursor ?? undefined, signal, pageSize);
      signal.throwIfAborted();
      if (current.next_cursor && current.next_cursor === cursor) {
        throw new Error('Invalid continuation cursor');
      }
      for (const item of current.items) {
        items.set(item.poi_id, item);
      }
      count = current.total;
      cursor = current.next_cursor;
      depth++;
    } while (cursor && depth < targetDepth);
    page.value = { items: [...items.values()], total: count, next_cursor: cursor };
    writeListDepth(path, key, depth);
    section.value?.removeAttribute('hidden');
    if (mode === 'replace') {
      await restoreFocus(path, key, signal);
    }
  }
  catch (error) {
    if (signal.aborted) {
      return;
    }
    const status = readFailureStatus(error);
    if (status === 404 || status === 410) {
      page.value = undefined;
      emit('unavailable');
    }
    else {
      if (mode === 'replace' && depth > 0) {
        page.value = { items: [...items.values()], total: count, next_cursor: cursor };
      }
      failed.value = status === 400 && cursor ? 'replace' : mode;
    }
  }
  finally {
    if (active === request) {
      active = undefined;
      loading.value = false;
      restoring.value = false;
      section.value?.removeAttribute('hidden');
    }
  }
}

function refreshVisible() {
  if (document.visibilityState === 'visible' && active?.mode !== 'replace') {
    void load();
  }
}

function suspend() {
  section.value?.setAttribute('hidden', '');
  active?.controller.abort();
  active = undefined;
  page.value = undefined;
  failed.value = undefined;
  loading.value = false;
  restoring.value = true;
}

function restore(event: PageTransitionEvent) {
  if (event.persisted && active?.mode !== 'replace') {
    void load();
  }
}

onMounted(() => {
  watch(() => props.authorId, () => {
    page.value = undefined;
    restoring.value = true;
    void load();
  }, { immediate: true, flush: 'sync' });

  document.addEventListener('visibilitychange', refreshVisible);
  window.addEventListener('focus', refreshVisible);
  window.addEventListener('pagehide', suspend);
  window.addEventListener('pageshow', restore);
});

onBeforeUnmount(() => {
  active?.controller.abort();
  if (import.meta.client) {
    document.removeEventListener('visibilitychange', refreshVisible);
    window.removeEventListener('focus', refreshVisible);
    window.removeEventListener('pagehide', suspend);
    window.removeEventListener('pageshow', restore);
  }
});
</script>

<template>
  <section
    v-if="page?.items.length || (!page && loading) || failed"
    ref="section"
    :aria-labelledby="headingId"
    class="profile-places"
    :data-scroll-pending="restoring || undefined"
  >
    <h2 :id="headingId" class="tk-section-title">
      Опубликованные места<span v-if="page?.total"> · {{ number.format(page.total) }}</span>
    </h2>
    <div v-if="loading && !page" aria-busy="true" role="status">
      <span class="tk-sr-only">Загружаем места</span>
      <UiSkeleton class="profile-places-skeleton" />
    </div>
    <ul v-if="page?.items.length" class="profile-places-list">
      <li v-for="poi in page.items" :key="poi.poi_id">
        <NuxtLink
          class="profile-place"
          :data-scroll-anchor="poi.poi_id"
          :to="{ path: '/pois/' + poi.poi_id, query: { returnTo: profilePath } }"
          @click.capture="remember($event, poi.poi_id)"
        >
          <UiImage
            v-if="poi.cover"
            alt=""
            class="profile-place-cover"
            loading="lazy"
            :src="poi.cover.href"
          />
          <span class="profile-place-copy">
            <span class="profile-place-name">{{ poi.name }}</span>
            <span class="profile-place-category">{{ poi.category_label }}</span>
          </span>
        </NuxtLink>
      </li>
    </ul>
    <p v-if="failed" class="tk-field-error" role="status">Не удалось загрузить места.</p>
    <UiButton
      v-if="page?.next_cursor || failed"
      :loading="loading"
      @click="load(failed ?? 'append')"
    >{{ failed ? 'Повторить' : 'Показать ещё места' }}</UiButton>
  </section>
</template>

<style scoped>
.profile-places { display: grid; justify-items: start; gap: var(--tk-space-3); min-inline-size: 0; }
.profile-places[hidden] { display: none; }
.profile-places-list { display: grid; inline-size: 100%; gap: var(--tk-space-2); padding: 0; margin: 0; list-style: none; }
.profile-place {
  display: flex;
  align-items: center;
  min-block-size: var(--tk-target);
  min-inline-size: 0;
  gap: var(--tk-space-3);
  padding: var(--tk-space-2);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
  color: var(--tk-ink);
  text-decoration: none;
}
.profile-place:is(:hover, :focus-visible) .profile-place-name { color: var(--tk-accent); text-decoration: underline; }
.profile-place:focus-visible { outline: 2px solid var(--tk-accent); outline-offset: 2px; }
.profile-place-cover { flex: 0 0 4.5rem; block-size: 3.75rem; overflow: hidden; border-radius: var(--tk-radius); background: var(--tk-raised); }
.profile-place-copy { display: grid; gap: var(--tk-space-1); min-inline-size: 0; overflow-wrap: anywhere; }
.profile-place-name { font-weight: 600; }
.profile-place-category { color: var(--tk-muted); font-size: var(--tk-text-sm); }
.profile-places-skeleton { inline-size: min(13rem, 60dvw); block-size: 4.75rem; }
</style>
