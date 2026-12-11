<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue';
import {
  browserSession,
  editorApi,
  isResourceId,
} from '@fsd/shared/api';
import type {
  Poi,
  Position,
} from '@fsd/shared/api';
import { poiPublicationsApi } from '@fsd/shared/api/poi-publications';
import type { PoiPublication } from '@fsd/shared/api/poi-publications';
import { RouteMap } from '@fsd/shared/map';
import type {
  MapFocus,
  MapSelection,
} from '@fsd/shared/map';
import '@fsd/shared/styles/workspace-page.css';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiBackLink,
  UiButton,
  UiSegmented,
  UiSkeleton,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';
import '@fsd/shared/ui/kit/kit.css';
import {
  parsePoiPosition,
  publicationStatus,
} from '../model/author-publication';
import AuthorPoiEditor from './AuthorPoiEditor.vue';

const route = useRoute();
const router = useRouter();
const { public: { routeMapStyle } } = useRuntimeConfig();

const sections = [{ value: 'mine', label: 'Мои места' }, { value: 'global', label: 'Общая карта' }] as const;
const views = [{ value: 'list', label: 'Список' }, { value: 'map', label: 'Карта' }] as const;
const startId = isResourceId(route.query.edit) ? route.query.edit.toLowerCase() : undefined;
const selectedId = ref<string | undefined>(startId);
const editing = ref(!!startId || route.query.new === '1');
const layer = ref<'mine' | 'global'>('mine');
const view = ref('list');
const position = ref<Position>();
const picking = ref(route.query.new === '1');
const latitude = ref('');
const longitude = ref('');
const coordinatesTouched = ref(false);
const draftPosition = computed(() => parsePoiPosition(latitude.value, longitude.value));
const mapFocus = shallowRef<MapFocus>();
const selectedPublic = shallowRef<Poi>();
const sectionTitle = useTemplateRef<HTMLElement>('sectionTitle');
const mapTitle = useTemplateRef<HTMLElement>('mapTitle');

const categories = shallowRef<{ value: string; label: string }[]>([]);
const categoriesPending = ref(true);
const categoriesFailed = ref(false);
const authorRows = shallowRef<PoiPublication[]>([]);
const publicRows = shallowRef<Poi[]>([]);
const loading = ref(true);
const failed = ref(false);
const cursor = ref<string | null>(null);
let listRequest: AbortController | undefined;
let categoriesRequest: AbortController | undefined;
let focusRequest = 0;

const authorMarkers = computed(() => authorRows.value.map(item => ({
  id: item.poi_id,
  label: item.draft.name,
  position: item.draft.position,
})));
const publicMarkers = computed(() => publicRows.value.map(item => ({
  id: item.poi_id,
  label: item.name,
  position: item.position,
})));
const markers = computed(() => editing.value ? [] : layer.value === 'mine' ? authorMarkers.value : publicMarkers.value);
const markerPlace = computed(() => {
  const point = picking.value ? draftPosition.value : position.value;
  return editing.value && point ? { position: point, label: 'Точка места' } : undefined;
});
const layerValue = computed({
  get: () => layer.value,
  set: (value: string) => {
    if (value === 'mine' || value === 'global') {
      layer.value = value;
    }
  },
});

function openAt(point: Position) {
  mapFocus.value = {
    kind: 'place',
    id: 'author-poi-position',
    position: point,
    request: ++focusRequest,
  };
}

async function loadCategories() {
  categoriesRequest?.abort();
  const request = new AbortController();
  categoriesRequest = request;
  categoriesPending.value = true;
  categoriesFailed.value = false;
  try {
    const { items } = await editorApi.listPoiCategories(request.signal);
    request.signal.throwIfAborted();
    categories.value = items.map(category => ({ value: category.category_id, label: category.label }));
  }
  catch {
    if (!request.signal.aborted) {
      categoriesFailed.value = true;
    }
  }
  finally {
    if (!request.signal.aborted) {
      categoriesPending.value = false;
    }
  }
}

async function loadRows(append = false) {
  listRequest?.abort();
  const request = new AbortController();
  const scope = layer.value;
  listRequest = request;
  loading.value = true;
  failed.value = false;
  if (!append) {
    cursor.value = null;
    authorRows.value = [];
    publicRows.value = [];
  }
  try {
    if (scope === 'mine') {
      const result = await poiPublicationsApi.list('mine', append ? cursor.value ?? undefined : undefined, request.signal);
      request.signal.throwIfAborted();
      authorRows.value = [...authorRows.value, ...result.items];
      cursor.value = result.next_cursor;
    }
    else {
      const result = await editorApi.listPois({ scope: 'global', limit: 30, cursor: append ? cursor.value ?? undefined : undefined }, request.signal);
      request.signal.throwIfAborted();
      publicRows.value = [...publicRows.value, ...result.items];
      cursor.value = result.next_cursor;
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

function syncCoordinates(point?: Position) {
  latitude.value = point ? String(point.lat) : '';
  longitude.value = point ? String(point.lon) : '';
  coordinatesTouched.value = false;
}

function createPlace() {
  layer.value = 'mine';
  selectedId.value = undefined;
  position.value = undefined;
  editing.value = true;
  choosePosition();
}

async function editPlace(item: PoiPublication) {
  selectedId.value = item.poi_id;
  position.value = { ...item.draft.position };
  editing.value = true;
  picking.value = false;
  await nextTick();
  sectionTitle.value?.focus();
}

async function closeEditor() {
  editing.value = false;
  picking.value = false;
  position.value = undefined;
  selectedId.value = undefined;
  view.value = 'list';
  if (route.query.new || route.query.edit) {
    await router.replace({ path: route.path });
  }
  void loadRows();
  await nextTick();
  sectionTitle.value?.focus();
}

function saved(item: PoiPublication) {
  if (layer.value === 'mine') {
    authorRows.value = authorRows.value.some(row => row.poi_id === item.poi_id)
      ? authorRows.value.map(row => row.poi_id === item.poi_id ? item : row)
      : [item, ...authorRows.value];
  }
}

async function choosePosition() {
  syncCoordinates(position.value);
  if (position.value) {
    openAt(position.value);
  }
  picking.value = true;
  await nextTick();
  mapTitle.value?.focus();
}

function tapPosition(point: Position) {
  if (picking.value) {
    const longitude = point.lon >= -180 && point.lon <= 180 ? point.lon : (((point.lon + 180) % 360 + 360) % 360) - 180;
    syncCoordinates({ lat: Number(point.lat.toFixed(7)), lon: Number(longitude.toFixed(7)) });
  }
}

async function finishPosition(confirmed: boolean) {
  if (confirmed && draftPosition.value) {
    position.value = draftPosition.value;
  }
  picking.value = false;
  await nextTick();
  sectionTitle.value?.focus();
}

function pickMarker(selection: MapSelection) {
  if (editing.value || selection.kind !== 'poi') {
    return;
  }
  if (layer.value === 'mine') {
    const row = authorRows.value.find(item => item.poi_id === selection.id);
    if (row) {
      void editPlace(row);
    }
    return;
  }
  const row = publicRows.value.find(item => item.poi_id === selection.id);
  if (row) {
    selectedPublic.value = row;
    openAt(row.position);
  }
}

watch(layer, () => {
  selectedPublic.value = undefined;
  void loadRows();
});
watch(position, (point) => {
  if (point && editing.value && !picking.value) {
    openAt(point);
  }
});

onMounted(() => {
  void loadRows();
  void loadCategories();
  watch(() => browserSession?.profile.value?.id, (viewer, previous) => {
    if (previous && viewer !== previous) {
      listRequest?.abort();
      selectedPublic.value = undefined;
      editing.value = false;
      picking.value = false;
      position.value = undefined;
      selectedId.value = undefined;
      authorRows.value = [];
      publicRows.value = [];
      if (viewer) {
        void loadRows();
      }
    }
  }, { flush: 'sync' });
});

onBeforeUnmount(() => {
  listRequest?.abort();
  categoriesRequest?.abort();
});
</script>

<template>
  <main class="workspace-page places-author">
    <div class="workspace-page-panel places-author__panel">
      <div class="workspace-page-body places-author__body" :data-picking="picking || undefined">
        <header class="places-author__header">
          <UiBackLink to="/map">К карте маршрутов</UiBackLink>
          <h1 ref="sectionTitle" class="workspace-page-title" tabindex="-1">Места</h1>
          <UiButton v-if="!editing" variant="primary" @click="createPlace">Добавить место</UiButton>
        </header>

        <div v-if="!editing" class="places-author__switches">
          <UiSegmented
            v-model="layerValue"
            label="Область мест"
            :options="sections"
            variant="tabs"
          />
          <UiSegmented
            v-model="view"
            class="places-author__view-switch"
            label="Вид мест"
            :options="views"
          />
        </div>

        <div
          class="places-author__layout"
          :data-editing="editing || undefined"
          :data-picking="picking || undefined"
          :data-view="view"
        >
          <section aria-label="Карточки мест" class="places-author__content">
            <AuthorPoiEditor
              v-if="editing"
              :key="selectedId ?? 'new'"
              v-model:position="position"
              :categories="categories"
              :categories-failed="categoriesFailed"
              :categories-pending="categoriesPending"
              :poi-id="selectedId"
              @back="closeEditor"
              @position="choosePosition"
              @retry-categories="loadCategories"
              @saved="saved"
            />

            <template v-else>
              <div v-if="loading && !authorRows.length && !publicRows.length" class="places-author__skeletons" role="status">
                <span class="tk-sr-only">Загружаем места</span>
                <UiSkeleton v-for="line in 3" :key="line" />
              </div>

              <ul
                v-if="layer === 'mine' && authorRows.length"
                aria-label="Мои места"
                class="places-author__list"
              >
                <li v-for="item in authorRows" :key="item.poi_id">
                  <UiButton class="places-author__row" variant="ghost" @click="editPlace(item)">
                    <span>{{ item.draft.name }}</span>
                    <UiStatus :tone="publicationStatus(item).tone">{{ publicationStatus(item).text }}</UiStatus>
                  </UiButton>
                </li>
              </ul>
              <ul
                v-if="layer === 'global' && publicRows.length"
                aria-label="Опубликованные места"
                class="places-author__list"
              >
                <li v-for="item in publicRows" :key="item.poi_id">
                  <NuxtLink class="places-author__public-link tk-text-link" :to="`/pois/${item.poi_id}`">{{ item.name }}</NuxtLink>
                </li>
              </ul>

              <UiEmptyState
                v-if="!loading && !failed && !authorRows.length && !publicRows.length"
                illustration="records"
                size="compact"
                :title="layer === 'mine' ? 'Пока нет своих мест' : 'Пока нет опубликованных мест'"
              />

              <p v-if="failed" class="tk-field-error" role="alert">Не удалось загрузить места.</p>
              <UiButton v-if="cursor" :loading="loading" @click="loadRows(true)">
                {{ failed ? 'Повторить' : 'Загрузить ещё' }}
              </UiButton>
              <UiButton v-else-if="failed" :loading="loading" @click="loadRows()">Повторить</UiButton>
            </template>
          </section>

          <section :aria-label="picking ? 'Выбор точки места' : 'Карта мест'" class="places-author__map">
            <div v-if="picking" class="places-author__map-tools">
              <h2 ref="mapTitle" class="tk-section-title" tabindex="-1">Точка на карте</h2>
              <div class="places-author__map-coordinates">
                <UiTextField
                  v-model="latitude"
                  label="Широта"
                  :maxlength="24"
                  @blur="coordinatesTouched = true"
                />
                <UiTextField
                  v-model="longitude"
                  label="Долгота"
                  :maxlength="24"
                  @blur="coordinatesTouched = true"
                />
              </div>
              <p v-if="coordinatesTouched && !draftPosition" class="tk-field-error" role="alert">Проверь широту и долготу.</p>
              <div class="places-author__map-actions">
                <UiButton @click="finishPosition(false)">Отмена</UiButton>
                <UiButton :disabled="!draftPosition" variant="primary" @click="finishPosition(true)">Подтвердить точку</UiButton>
              </div>
            </div>

            <div class="places-author__map-frame">
              <RouteMap
                :focus="mapFocus"
                :keep-camera="true"
                kit-zoom
                loading-view="mosaic"
                :mode="picking ? 'poi' : 'view'"
                :place="markerPlace"
                :pois="markers"
                :style-url="routeMapStyle || undefined"
                @coordinate="tapPosition"
                @select="pickMarker"
              />
            </div>

            <div v-if="selectedPublic && !editing" class="places-author__selected">
              <NuxtLink class="tk-text-link" :to="`/pois/${selectedPublic.poi_id}`">{{ selectedPublic.name }}</NuxtLink>
              <UiButton size="sm" variant="ghost" @click="selectedPublic = undefined">Закрыть</UiButton>
            </div>
          </section>
        </div>
      </div>
    </div>
  </main>
</template>

<style scoped>
.places-author__body, .places-author__header, .places-author__switches,
.places-author__layout, .places-author__content, .places-author__map,
.places-author__map-tools, .places-author__skeletons {
  display: grid;
  min-inline-size: 0;
  align-content: start;
  gap: var(--tk-space-4);
}

.places-author__header {
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
}
.places-author__header :deep(.tk-back-link) { grid-column: 1 / -1; justify-self: start; }

.places-author__layout { grid-template-columns: minmax(17rem, 26rem) minmax(0, 1fr); align-items: start; }

.places-author__content, .places-author__map-tools, .places-author__selected {
  padding: var(--tk-space-4);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
}

.places-author__map { position: sticky; inset-block-start: 0; }
.places-author__map-frame {
  position: relative;
  min-block-size: clamp(24rem, 62dvh, 58rem);
  overflow: hidden;
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
}

.places-author__map-frame > * { position: absolute; inset: 0; }
.places-author__map-coordinates { display: grid; gap: var(--tk-space-2); grid-template-columns: repeat(2, minmax(0, 1fr)); }
.places-author__map-actions, .places-author__selected { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--tk-space-2); }
.places-author__map-tools p { margin: 0; }

.places-author__view-switch { display: none; }
.places-author__skeletons .tk-skeleton { block-size: 3.5rem; }
.places-author__list { display: grid; gap: var(--tk-space-2); margin: 0; padding: 0; list-style: none; }
.places-author__list li { min-inline-size: 0; }
.places-author__row { inline-size: 100%; color: var(--tk-ink); text-align: start; }
.places-author__row :deep(.tk-ui-button-content) { display: flex; inline-size: 100%; flex-wrap: wrap; justify-content: space-between; }
.places-author__row :deep(.tk-ui-button-content > span:first-child) { overflow-wrap: anywhere; }
.places-author__public-link { display: flex; align-items: center; min-block-size: var(--tk-target); padding-inline: var(--tk-space-2); }
.places-author .tk-text-link { color: var(--tk-accent); overflow-wrap: anywhere; }

@media (max-width: 760px) {
  .places-author__layout { grid-template-columns: minmax(0, 1fr); }
  .places-author__map { position: static; }
  .places-author__view-switch { display: block; }
  .places-author__layout[data-view="list"]:not([data-picking]) .places-author__map,
  .places-author__layout[data-view="map"]:not([data-editing]) .places-author__content,
  .places-author__layout[data-picking] .places-author__content,
  .places-author__layout[data-editing]:not([data-picking]) .places-author__map { display: none; }
  .places-author__map-frame { min-block-size: clamp(15rem, 48dvh, 36rem); }
}

@media (max-width: 390px) {
  .places-author__content, .places-author__map-tools { padding: var(--tk-space-3); }
  .places-author__header { column-gap: var(--tk-space-2); }
}
</style>
