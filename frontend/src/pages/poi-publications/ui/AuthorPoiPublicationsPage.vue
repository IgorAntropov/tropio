<script setup lang="ts">
import { PhBookmarkSimple } from '@phosphor-icons/vue';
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
  canRetryRead,
  editorApi,
  isResourceId,
  readFailureStatus,
} from '@fsd/shared/api';
import type {
  Poi,
  Position,
} from '@fsd/shared/api';
import { poiPublicationsApi } from '@fsd/shared/api/poi-publications';
import type { PoiPublication } from '@fsd/shared/api/poi-publications';
import {
  PoiSaveRemovalDialog,
  usePoiSaveRemoval,
} from '@fsd/features/poi-save-removal';
import {
  normalizeMapBounds,
  RouteMap,
} from '@fsd/shared/map';
import type {
  MapFocus,
  MapSelection,
} from '@fsd/shared/map';
import {
  savedPoisLocation,
  workspaceConfirmedKey,
  workspaceMemberKey,
} from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import '@fsd/shared/styles/workspace-page.css';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiBackLink,
  UiButton,
  UiScrollPagination,
  UiSegmented,
  UiSelect,
  UiSkeleton,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';
import '@fsd/shared/ui/kit/kit.css';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import {
  parsePoiPosition,
  publicationStatus,
} from '../model/author-publication';
import {
  parsePoiTripSource,
  readPoiTripSource,
} from '../model/poi-trip-source';
import type { TripSourceStatus } from '../model/poi-trip-source';
import { useOwnPoiViewCounts } from '../model/use-own-poi-view-counts';
import { usePoiCollections } from '../model/use-poi-collections';
import { useSavedPois } from '../model/use-saved-pois';
import AuthorPoiEditor from './AuthorPoiEditor.vue';
import PlaceAuthorSubscriptions from './PlaceAuthorSubscriptions.vue';
import SavedPoiCollectionDialog from './SavedPoiCollectionDialog.vue';

const route = useRoute();
const router = useRouter();
const { public: { routeMapStyle } } = useRuntimeConfig();

const sections = [
  { value: 'mine', label: 'Мои места' },
  { value: 'global', label: 'Общая карта' },
  { value: 'saved', label: 'Сохранённые' },
  { value: 'subscriptions', label: 'Подписки' },
] as const;
const views = [{ value: 'list', label: 'Список' }, { value: 'map', label: 'Карта' }] as const;
const hasTripSource = computed(() => route.query.trip !== undefined || route.query.day !== undefined || route.query.point !== undefined);
const tripSource = computed(() => parsePoiTripSource(route.query));
const tripSourceReturn = computed(() => {
  const source = tripSource.value;
  return source ? `/trips/${source.trip}/days/${source.day}/route` : undefined;
});
const startId = !hasTripSource.value && isResourceId(route.query.edit) ? route.query.edit.toLowerCase() : undefined;
const selectedId = ref<string | undefined>(startId);
const editing = ref(hasTripSource.value || !!startId || route.query.new === '1');
const initialSection = route.query.section;
const layer = ref<typeof sections[number]['value']>(!editing.value && (initialSection === 'saved' || initialSection === 'subscriptions')
  ? initialSection
  : 'mine');
const view = ref(route.query.section === 'saved' && route.query.view === 'map' ? 'map' : 'list');
const position = ref<Position>();
const picking = ref(!hasTripSource.value && route.query.new === '1');
const tripSourceStatus = ref<TripSourceStatus | undefined>(hasTripSource.value ? 'loading' : undefined);
const initialName = ref<string>();
const editorRevision = ref(0);
const latitude = ref('');
const longitude = ref('');
const coordinatesTouched = ref(false);
const draftPosition = computed(() => parsePoiPosition(latitude.value, longitude.value));
const mapFocus = shallowRef<MapFocus>();
const selectedPublic = shallowRef<Poi>();
const sectionTitle = useTemplateRef<HTMLElement>('sectionTitle');
const mapTitle = useTemplateRef<HTMLElement>('mapTitle');
const switches = useTemplateRef<HTMLElement>('switches');
const scrollPanel = useTemplateRef<HTMLElement>('scrollPanel');
const savedList = useTemplateRef<HTMLElement>('savedList');
const collectionFilter = useTemplateRef<HTMLElement>('collectionFilter');
const map = useTemplateRef<InstanceType<typeof RouteMap>>('map');
const announcement = ref('');
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const confirmed = useState<boolean | null>(workspaceConfirmedKey, () => null);
const viewer = computed(() => {
  const profile = browserSession?.profile.value;
  return profile === undefined ? (confirmed.value ? member.value?.id ?? null : null) : profile?.id ?? null;
});
const savedSection = computed(() => layer.value === 'saved' && !editing.value && !hasTripSource.value);
const subscriptionsSection = computed(() => layer.value === 'subscriptions' && !editing.value && !hasTripSource.value);
const collectionId = computed(() => savedSection.value && isResourceId(route.query.collection)
  ? route.query.collection.toLowerCase()
  : undefined);
const collectionMessage = ref('');
const collectionActions = usePoiCollections(() => savedSection.value, () => viewer.value);
const {
  collections, loading: collectionsLoading, issue: collectionsIssue,
  pending: collectionPending, writeIssue: collectionWriteIssue,
} = collectionActions;
const removal = usePoiSaveRemoval();
const { warning: removalWarning } = removal;
const {
  rows: savedRows, cursor: savedCursor, loading: savedLoading, issue: savedIssue,
  collection: savedCollection,
  removing, removalIssue, load: loadSavedRows, reload: reloadSavedRows, remove: removeSaved,
} = useSavedPois(
  () => savedSection.value,
  () => viewer.value,
  () => route.fullPath,
  () => collectionId.value,
);
const shownCollection = computed(() => collections.value.find(item => item.collection_id === collectionId.value)
  ?? (collectionId.value === savedCollection.value?.collection_id ? savedCollection.value : undefined));
const collectionOptions = computed(() => [
  { value: 'all', label: 'Все сохранённые' },
  ...collections.value.map(item => ({ value: item.collection_id, label: item.name })),
  ...(shownCollection.value && !collections.value.some(item => item.collection_id === shownCollection.value?.collection_id)
    ? [{ value: shownCollection.value.collection_id, label: shownCollection.value.name }]
    : []),
]);

const collectionDialogOpen = ref(false);
const collectionDialogAction = ref<'create' | 'rename' | 'add' | 'delete'>('create');
const collectionDialogKey = ref(0);
const collectionDialogTarget = ref<string>();
const checkingDeletedCollection = ref(false);
let collectionDialogTrigger: HTMLElement | null = null;
let removalTrigger: HTMLElement | undefined;
const collectionDialogName = ref('');
const {
  rows: addPlaceRows, cursor: addPlaceCursor, loading: addPlaceLoading, issue: addPlaceIssue, load: loadAddPlaceRows,
} = useSavedPois(
  () => collectionDialogOpen.value && collectionDialogAction.value === 'add' && savedSection.value,
  () => viewer.value,
);
const viewValue = computed({
  get: () => view.value,
  set: (value: string) => {
    view.value = value;
    if (savedSection.value) {
      void chooseCollection(collectionId.value);
    }
  },
});
const collectionSelection = computed({
  get: () => [collectionId.value ?? 'all'],
  set: (values: readonly string[]) => {
    collectionMessage.value = '';
    void chooseCollection(values[0] === 'all' ? undefined : values[0]);
  },
});
const collectionDialogIssue = computed(() => collectionWriteIssue.value === undefined
  ? undefined
  : 'Не удалось сохранить изменения коллекции. Повтори попытку.');
const collectionControlsBusy = computed(() => collectionsLoading.value || collectionPending.value
  || checkingDeletedCollection.value || Boolean(removing.value));

const categories = shallowRef<{ value: string; label: string }[]>([]);
const categoryLabels = computed(() => new Map(categories.value.map(({ value, label }) => [value, label])));
const categoriesPending = ref(true);
const categoriesFailed = ref(false);
const authorRows = shallowRef<PoiPublication[]>([]);
const authorIds = computed(() => authorRows.value.map(item => item.poi_id));
const {
  counts: viewCounts, loading: viewCountsLoading, issue: viewCountsIssue, retry: retryViewCounts,
} = useOwnPoiViewCounts(() => authorIds.value, () => layer.value === 'mine' && !editing.value, () => viewer.value);
const publicRows = shallowRef<Poi[]>([]);
const loading = ref(true);
const failed = ref(false);
const cursor = ref<string | null>(null);
let listRequest: AbortController | undefined;
let categoriesRequest: AbortController | undefined;
let tripSourceRequest: AbortController | undefined;
let focusRequest = 0;

const authorMarkers = computed(() => authorRows.value.map(item => ({
  id: item.poi_id,
  label: item.draft.name,
  position: item.draft.position,
})));
const visiblePublicRows = computed(() => layer.value === 'saved' ? savedRows.value : publicRows.value);
const publicMarkers = computed(() => visiblePublicRows.value.map(item => ({
  id: item.poi_id,
  label: item.name,
  position: item.position,
})));
const markers = computed(() => editing.value ? [] : layer.value === 'mine' ? authorMarkers.value : publicMarkers.value);
const savedMapBounds = computed(() => {
  const first = savedRows.value[0]?.position;
  if (!savedSection.value || !first) {
    return;
  }
  const positions = savedRows.value.map(item => item.position);
  const latitudes = positions.map(point => point.lat);
  const longitudes = positions.map(point => first.lon + ((point.lon - first.lon + 540) % 360) - 180);
  return normalizeMapBounds([Math.min(...longitudes), Math.min(...latitudes), Math.max(...longitudes), Math.max(...latitudes)]);
});
const savedMapStatus = computed(() => !savedRows.value.length || savedIssue.value !== undefined);
const markerPlace = computed(() => {
  const point = picking.value ? draftPosition.value : position.value;
  return editing.value && point ? { position: point, label: 'Точка места' } : undefined;
});
const layerValue = computed({
  get: () => layer.value,
  set: (value: string) => {
    if (value === 'mine' || value === 'global' || value === 'saved' || value === 'subscriptions') {
      const section = value === 'saved' || value === 'subscriptions' ? value : undefined;
      if (section !== route.query.section) {
        void router.replace({ query: {
          ...route.query,
          section,
          collection: undefined,
          view: undefined,
        } });
        if (section) {
          return;
        }
      }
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
  const scope = layer.value;
  if (scope === 'saved' || scope === 'subscriptions') {
    return;
  }
  const request = new AbortController();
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

function retryPlaceStatistics() {
  if (viewCountsIssue.value === 404) {
    void loadRows();
    return;
  }
  retryViewCounts();
}

function syncCoordinates(point?: Position) {
  latitude.value = point ? String(point.lat) : '';
  longitude.value = point ? String(point.lon) : '';
  coordinatesTouched.value = false;
}

function clearTripSource() {
  tripSourceRequest?.abort();
  initialName.value = undefined;
  position.value = undefined;
  mapFocus.value = undefined;
  syncCoordinates();
  editorRevision.value++;
}

async function loadTripSource() {
  tripSourceRequest?.abort();
  const source = tripSource.value;
  if (!source) {
    tripSourceStatus.value = 'unavailable';
    return;
  }
  const request = new AbortController();
  tripSourceRequest = request;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]);
  tripSourceStatus.value = 'loading';
  try {
    const point = await readPoiTripSource(source, signal);
    signal.throwIfAborted();
    if (point) {
      initialName.value = point.name;
      position.value = point.position;
    }
    tripSourceStatus.value = point ? 'ready' : 'unavailable';
  }
  catch (error) {
    if (!request.signal.aborted) {
      tripSourceStatus.value = canRetryRead(readFailureStatus(error)) ? 'failed' : 'unavailable';
    }
  }
}

function createPlace() {
  layerValue.value = 'mine';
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
  const closingTripSource = hasTripSource.value;
  editing.value = false;
  picking.value = false;
  position.value = undefined;
  selectedId.value = undefined;
  view.value = 'list';
  if (route.query.new || route.query.edit || closingTripSource) {
    await router.replace({ path: route.path });
  }
  if (!closingTripSource) {
    void loadRows();
  }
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
  const row = visiblePublicRows.value.find(item => item.poi_id === selection.id);
  if (row) {
    selectedPublic.value = row;
    openAt(row.position);
  }
}

function publicPlaceLink(item: Poi) {
  return {
    path: `/pois/${item.poi_id}`,
    query: savedSection.value ? { returnTo: savedPoisLocation(collectionId.value, view.value === 'map' ? 'map' : 'list') } : {},
  };
}

function chooseCollection(id?: string) {
  return router.replace(savedPoisLocation(id, view.value === 'map' ? 'map' : 'list'));
}

async function showAllSavedPlaces() {
  collectionMessage.value = 'Коллекция недоступна. Показываем все сохранённые места.';
  await chooseCollection();
  collectionDialogOpen.value = false;
}

function showCollectionDialog(action: typeof collectionDialogAction.value, event: Event) {
  collectionActions.clearWriteIssue();
  collectionDialogTrigger = event.currentTarget as HTMLElement;
  collectionDialogAction.value = action;
  collectionDialogTarget.value = collectionId.value;
  collectionDialogName.value = action === 'rename' ? shownCollection.value?.name ?? '' : '';
  collectionDialogKey.value++;
  collectionDialogOpen.value = true;
}

function clearCollectionDraft() {
  collectionDialogTarget.value = undefined;
  collectionDialogName.value = '';
}

function restoreCollectionFocus() {
  clearCollectionDraft();
  const trigger = collectionDialogTrigger;
  collectionDialogTrigger = null;
  if (!savedSection.value) {
    return;
  }
  const target = trigger?.isConnected && !trigger.matches(':disabled')
    ? trigger
    : collectionFilter.value?.querySelector('button');
  target?.focus({ preventScroll: true });
}

async function saveCollectionName(name: string, key: string) {
  const target = collectionDialogTarget.value;
  const created = collectionDialogAction.value === 'create';
  const result = created
    ? await collectionActions.create(name, key)
    : target ? await collectionActions.rename(target, name) : undefined;
  if (!result || !savedSection.value) {
    return;
  }
  announcement.value = created ? 'Коллекция создана.' : 'Коллекция переименована.';
  if (created) {
    await chooseCollection(result.collection_id);
  }
  collectionDialogOpen.value = false;
}

async function deleteCollection() {
  const target = collectionDialogTarget.value;
  if (!target) {
    return;
  }
  const owner = viewer.value;
  const deleted = await collectionActions.remove(target);
  if (!savedSection.value || owner !== viewer.value || target !== collectionId.value) {
    return;
  }
  if (!deleted) {
    const status = collectionWriteIssue.value;
    if (status === undefined || (status !== 404 && !canRetryRead(status))) {
      return;
    }
    checkingDeletedCollection.value = true;
    try {
      await Promise.all([collectionActions.load(), reloadSavedRows()]);
      if (savedSection.value && owner === viewer.value && target === collectionId.value && savedIssue.value !== 404
        && collectionsIssue.value === undefined && !collectionsLoading.value
        && !collections.value.some(item => item.collection_id === target)) {
        await showAllSavedPlaces();
      }
    }
    finally {
      checkingDeletedCollection.value = false;
    }
    return;
  }
  announcement.value = 'Коллекция удалена.';
  await chooseCollection();
  collectionDialogOpen.value = false;
}

async function addToCollection(ids: readonly string[]) {
  const target = collectionDialogTarget.value;
  if (!target) {
    return;
  }
  const updated = await collectionActions.add(target, [...ids]);
  if (savedSection.value && target === collectionId.value) {
    void reloadSavedRows();
  }
  if (!updated || !savedSection.value) {
    return;
  }
  announcement.value = 'Коллекция обновлена.';
  collectionDialogOpen.value = false;
}

function restoreRemovalFocus() {
  const trigger = removalTrigger;
  removalTrigger = undefined;
  if (savedSection.value && trigger?.isConnected && trigger.getClientRects().length) {
    trigger.focus({ preventScroll: true });
  }
}

async function removeSavedPlace(item: Poi, event: MouseEvent, fromMap = false, memberOnly = false) {
  const collection = collectionId.value;
  if (memberOnly && !collection) {
    return;
  }
  const index = savedRows.value.indexOf(item);
  const trigger = event.currentTarget as HTMLElement;
  const restoreFocus = document.activeElement === trigger;
  if (!memberOnly) {
    removalTrigger = trigger;
  }
  const result = await removeSaved(item.poi_id, async (owner, signal) => {
    if (!memberOnly || !collection) {
      return removal.remove(item.poi_id, owner, signal, item.name);
    }
    if (!await collectionActions.removePlace(collection, item.poi_id)) {
      throw new Error('Failed to remove a place from the collection');
    }
    return true;
  });
  if (!savedSection.value || collection !== collectionId.value) {
    return;
  }
  if (!result) {
    if (memberOnly && collectionWriteIssue.value === 404) {
      void reloadSavedRows();
    }
    await nextTick();
    if (restoreFocus && trigger.isConnected && document.activeElement === document.body) {
      trigger.focus({ preventScroll: true });
    }
    return;
  }
  if (selectedPublic.value?.poi_id === item.poi_id) {
    selectedPublic.value = undefined;
    mapFocus.value = undefined;
  }
  removalTrigger = undefined;
  announcement.value = `Место «${item.name}» убрано из ${memberOnly ? 'коллекции' : 'сохранённых'}`;
  await nextTick();
  if (!restoreFocus || (document.activeElement !== document.body && document.activeElement !== trigger)) {
    return;
  }
  if (fromMap) {
    map.value?.focusCanvas();
    return;
  }
  const links = savedList.value?.querySelectorAll<HTMLAnchorElement>('a');
  (links?.[index] ?? links?.[index - 1] ?? collectionFilter.value?.querySelector('button') ?? sectionTitle.value)?.focus();
}

async function showGlobalPlaces() {
  layerValue.value = 'global';
  await nextTick();
  switches.value?.querySelector<HTMLInputElement>('input[value="global"]')?.focus();
}

watch(() => route.query.section, (section) => {
  if (!editing.value) {
    if (section === 'saved' || section === 'subscriptions') {
      layer.value = section;
    }
    else if (layer.value === 'saved' || layer.value === 'subscriptions') {
      layer.value = 'mine';
    }
  }
});

watch(() => route.query.view, (requested) => {
  if (savedSection.value) {
    view.value = requested === 'map' ? 'map' : 'list';
  }
});

watch([savedSection, viewer], ([active]) => {
  collectionDialogOpen.value = false;
  removalTrigger = undefined;
  clearCollectionDraft();
  collectionMessage.value = '';
  if (active) {
    view.value = route.query.view === 'map' ? 'map' : 'list';
  }
});

watch(collectionId, () => {
  collectionDialogOpen.value = false;
  removalTrigger = undefined;
  clearCollectionDraft();
  selectedPublic.value = undefined;
  mapFocus.value = undefined;
});

watch([savedIssue, collectionId], ([issue, id]) => {
  if (savedSection.value && issue === 404 && id) {
    if (!checkingDeletedCollection.value) {
      void collectionActions.load();
    }
    void showAllSavedPlaces();
  }
});

watch(savedRows, (rows) => {
  if (savedSection.value && selectedPublic.value && !rows.some(item => item.poi_id === selectedPublic.value?.poi_id)) {
    selectedPublic.value = undefined;
    mapFocus.value = undefined;
  }
});

watch(layer, () => {
  selectedPublic.value = undefined;
  announcement.value = '';
  mapFocus.value = undefined;
  if (!hasTripSource.value) {
    void loadRows();
  }
});
watch(position, (point) => {
  if (point && editing.value && !picking.value) {
    openAt(point);
  }
});

watch([() => route.query.trip, () => route.query.day, () => route.query.point], () => {
  clearTripSource();
  selectedId.value = undefined;
  editing.value = hasTripSource.value;
  picking.value = false;
  if (hasTripSource.value) {
    layer.value = 'mine';
    void loadTripSource();
  }
  else {
    tripSourceStatus.value = undefined;
    selectedId.value = isResourceId(route.query.edit) ? route.query.edit.toLowerCase() : undefined;
    picking.value = route.query.new === '1';
    editing.value = !!selectedId.value || picking.value;
    if (!editing.value) {
      void loadRows();
    }
  }
});

onMounted(() => {
  watch([savedSection, () => route.query.collection], ([active, requested]) => {
    if (active && requested !== undefined && !isResourceId(requested)) {
      void showAllSavedPlaces();
    }
  }, { immediate: true });
  if (hasTripSource.value) {
    void loadTripSource();
  }
  else {
    void loadRows();
  }
  watch(subscriptionsSection, (active) => {
    if (!active && !categoriesRequest) {
      void loadCategories();
    }
  }, { immediate: true });
  watch(viewer, (viewerId, previous) => {
    if (previous && viewerId !== previous) {
      listRequest?.abort();
      selectedPublic.value = undefined;
      announcement.value = '';
      editing.value = hasTripSource.value;
      picking.value = false;
      clearTripSource();
      tripSourceStatus.value = hasTripSource.value ? 'unavailable' : undefined;
      selectedId.value = undefined;
      authorRows.value = [];
      publicRows.value = [];
      if (viewerId && !hasTripSource.value) {
        void loadRows();
      }
    }
  }, { flush: 'sync' });
});

onBeforeUnmount(() => {
  listRequest?.abort();
  categoriesRequest?.abort();
  tripSourceRequest?.abort();
});
</script>

<template>
  <main class="workspace-page places-author" :data-scroll-pending="savedSection && savedLoading || undefined">
    <div ref="scrollPanel" class="workspace-page-panel places-author__panel" data-scroll-region="manage-pois-panel">
      <div class="workspace-page-body places-author__body" :data-picking="picking || undefined">
        <header class="places-author__header">
          <UiBackLink v-if="tripSourceReturn" class="tk-text-link places-author__back" :to="tripSourceReturn">К редактору маршрута</UiBackLink>
          <UiBackLink v-else class="tk-text-link places-author__back" to="/map">К карте маршрутов</UiBackLink>
          <h1 ref="sectionTitle" class="workspace-page-title" tabindex="-1">Места</h1>
          <UiButton
            v-if="!editing"
            class="places-author__add"
            variant="primary"
            @click="createPlace"
          >Добавить место</UiButton>
        </header>

        <div v-if="!editing" ref="switches" class="places-author__switches">
          <UiSegmented
            v-model="layerValue"
            label="Область мест"
            :options="sections"
            variant="tabs"
          />
          <UiSegmented
            v-if="!savedSection && !subscriptionsSection"
            v-model="viewValue"
            class="places-author__view-switch"
            label="Вид мест"
            :options="views"
          />
        </div>

        <div v-if="savedSection && viewer" class="places-author__collections">
          <div class="places-author__collection-toolbar">
            <div ref="collectionFilter" class="places-author__collection-filter">
              <UiSelect
                v-model="collectionSelection"
                :disabled="collectionPending || Boolean(removing)"
                label="Коллекция"
                :options="collectionOptions"
                :pending="collectionsLoading && !shownCollection"
              />
            </div>
            <UiButton
              :disabled="collectionControlsBusy"
              @click="showCollectionDialog('create', $event)"
            >
              <template #leading><UiIcon name="plus" /></template>
              Создать коллекцию
            </UiButton>
          </div>
          <div v-if="shownCollection" class="places-author__collection-toolbar">
            <UiButton :disabled="collectionControlsBusy" variant="primary" @click="showCollectionDialog('add', $event)">Добавить места</UiButton>
            <UiButton :disabled="collectionControlsBusy" variant="ghost" @click="showCollectionDialog('rename', $event)">Переименовать</UiButton>
            <UiButton :disabled="collectionControlsBusy" variant="ghost" @click="showCollectionDialog('delete', $event)">Удалить коллекцию</UiButton>
          </div>
          <div v-if="collectionsIssue !== undefined" class="places-author__collection-toolbar">
            <p class="tk-field-error" role="alert">Не удалось загрузить список коллекций.</p>
            <UiButton size="sm" @click="collectionActions.load()">Повторить</UiButton>
          </div>
          <p v-if="collectionMessage" class="tk-muted" role="status">{{ collectionMessage }}</p>
          <UiSegmented
            v-model="viewValue"
            class="places-author__collection-view"
            label="Вид мест"
            :options="views"
          />
        </div>

        <PlaceAuthorSubscriptions
          v-if="subscriptionsSection"
          :scroll-root="scrollPanel"
          :viewer="viewer"
        />
        <div
          v-else
          class="places-author__layout"
          :data-editing="editing || undefined"
          :data-map-status="savedMapStatus || undefined"
          :data-picking="picking || undefined"
          :data-saved="savedSection || undefined"
          :data-view="view"
        >
          <section aria-label="Карточки мест" class="places-author__content">
            <AuthorPoiEditor
              v-if="editing"
              :key="selectedId ?? editorRevision"
              v-model:position="position"
              :categories="categories"
              :categories-failed="categoriesFailed"
              :categories-pending="categoriesPending"
              :initial-name="initialName"
              :poi-id="selectedId"
              :return-to-route="Boolean(tripSourceReturn)"
              :trip-source-status="tripSourceStatus"
              :viewer-id="viewer"
              @back="closeEditor"
              @position="choosePosition"
              @retry-categories="loadCategories"
              @retry-source="loadTripSource"
              @saved="saved"
            />

            <template v-else-if="savedSection">
              <div v-if="savedLoading && !savedRows.length" class="places-author__skeletons" role="status">
                <span class="tk-sr-only">Загружаем сохранённые места</span>
                <UiSkeleton v-for="line in 3" :key="line" />
              </div>
              <ul
                v-if="savedRows.length"
                ref="savedList"
                aria-label="Сохранённые места"
                class="places-author__list places-author__saved-list"
              >
                <li v-for="item in savedRows" :key="item.poi_id" :data-scroll-anchor="item.poi_id">
                  <div class="places-author__saved-row">
                    <div class="places-author__saved-identity">
                      <NuxtLink class="places-author__public-link tk-text-link" :to="publicPlaceLink(item)">{{ item.name }}</NuxtLink>
                      <span v-if="categoryLabels.has(item.category_id)" class="tk-muted">{{ categoryLabels.get(item.category_id) }}</span>
                    </div>
                    <div class="places-author__saved-actions">
                      <UiButton
                        v-if="shownCollection"
                        :aria-label="`Убрать из коллекции «${item.name}»`"
                        :disabled="savedLoading || collectionControlsBusy"
                        icon-only
                        :title="`Убрать из коллекции «${item.name}»`"
                        variant="ghost"
                        @click="removeSavedPlace(item, $event, false, true)"
                      ><UiIcon name="close" /></UiButton>
                      <UiButton
                        :aria-label="`Убрать из сохранённых «${item.name}»`"
                        :disabled="savedLoading || collectionPending || Boolean(removing)"
                        icon-only
                        :loading="removing === item.poi_id && !collectionPending"
                        :title="`Убрать из сохранённых «${item.name}»`"
                        variant="ghost"
                        @click="removeSavedPlace(item, $event)"
                      ><PhBookmarkSimple aria-hidden="true" size="20" weight="fill" /></UiButton>
                    </div>
                  </div>
                  <p v-if="removalIssue === item.poi_id" class="tk-field-error" role="alert">Не удалось убрать место. Повтори попытку.</p>
                </li>
              </ul>
              <UiEmptyState
                v-if="!savedLoading && savedIssue === undefined && !savedRows.length && !savedCursor"
                :description="shownCollection ? 'Добавь сюда места из своих закладок.' : 'Сохрани понравившееся место, чтобы вернуться к нему позже.'"
                illustration="records"
                size="compact"
                :title="shownCollection ? 'В коллекции пока нет мест' : 'Пока нет сохранённых мест'"
              >
                <UiButton v-if="!shownCollection" @click="showGlobalPlaces">Открыть общую карту</UiButton>
              </UiEmptyState>
              <SystemErrorState
                v-if="savedIssue !== undefined"
                compact
                :status-code="savedIssue"
                :title="shownCollection ? 'Не удалось загрузить места коллекции' : 'Не удалось загрузить сохранённые места'"
              >
                <UiButton :disabled="Boolean(removing)" @click="loadSavedRows(Boolean(savedCursor))">Повторить</UiButton>
              </SystemErrorState>
              <UiScrollPagination
                v-else-if="savedCursor"
                class="places-author__saved-pagination"
                :cursor="savedCursor"
                :loading="savedLoading"
                :paused="Boolean(removing)"
                :root="scrollPanel"
                @more="loadSavedRows(true)"
              />
            </template>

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
                    <span class="places-author__row-label">
                      <span>{{ item.draft.name }}</span>
                      <span v-if="typeof viewCounts.get(item.poi_id) === 'number'" class="places-author__view-count tk-muted">
                        Просмотры после входа: {{ viewCounts.get(item.poi_id) }}
                      </span>
                      <UiSkeleton
                        v-else-if="item.has_publication && viewCountsLoading && !viewCounts.has(item.poi_id)"
                        class="places-author__view-count-skeleton"
                      />
                    </span>
                    <UiStatus :tone="publicationStatus(item).tone">{{ publicationStatus(item).text }}</UiStatus>
                  </UiButton>
                </li>
              </ul>
              <UiButton
                v-if="layer === 'mine' && authorRows.length && viewCountsIssue !== undefined"
                :disabled="loading"
                size="sm"
                variant="ghost"
                @click="retryPlaceStatistics"
              >Повторить загрузку просмотров</UiButton>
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
                :key="editorRevision"
                ref="map"
                :bounds="savedMapBounds"
                :focus="mapFocus"
                :keep-camera="true"
                kit-zoom
                loading-view="mosaic"
                :mode="picking ? 'poi' : 'view'"
                :place="markerPlace"
                :pois="markers"
                :route-key="savedSection ? (collectionId ?? 'saved-places') : undefined"
                :style-url="routeMapStyle || undefined"
                @coordinate="tapPosition"
                @select="pickMarker"
              />
            </div>

            <div v-if="selectedPublic && !editing" class="places-author__selected">
              <NuxtLink class="tk-text-link" :to="publicPlaceLink(selectedPublic)">{{ selectedPublic.name }}</NuxtLink>
              <div class="places-author__map-actions">
                <UiButton
                  v-if="savedSection && shownCollection"
                  :aria-label="`Убрать из коллекции «${selectedPublic.name}»`"
                  :disabled="savedLoading || collectionControlsBusy"
                  icon-only
                  :title="`Убрать из коллекции «${selectedPublic.name}»`"
                  variant="ghost"
                  @click="removeSavedPlace(selectedPublic, $event, true, true)"
                ><UiIcon name="close" /></UiButton>
                <UiButton
                  v-if="savedSection"
                  :aria-label="`Убрать из сохранённых «${selectedPublic.name}»`"
                  :disabled="savedLoading || collectionPending || Boolean(removing)"
                  icon-only
                  :loading="removing === selectedPublic.poi_id && !collectionPending"
                  :title="`Убрать из сохранённых «${selectedPublic.name}»`"
                  variant="ghost"
                  @click="removeSavedPlace(selectedPublic, $event, true)"
                ><PhBookmarkSimple aria-hidden="true" size="20" weight="fill" /></UiButton>
                <UiButton size="sm" variant="ghost" @click="selectedPublic = undefined">Закрыть</UiButton>
              </div>
              <p v-if="removalIssue === selectedPublic.poi_id" class="tk-field-error" role="alert">Не удалось убрать место. Повтори попытку.</p>
            </div>
            <UiButton
              v-if="savedSection && savedCursor && savedIssue === undefined"
              class="places-author__map-more"
              :disabled="Boolean(removing)"
              :loading="savedLoading"
              @click="loadSavedRows(true)"
            >Загрузить ещё места</UiButton>
          </section>
        </div>
        <p v-if="savedSection" class="tk-sr-only" role="status">{{ announcement }}</p>
      </div>
    </div>
    <SavedPoiCollectionDialog
      :key="collectionDialogKey"
      v-model="collectionDialogOpen"
      :action="collectionDialogAction"
      :has-more="Boolean(addPlaceCursor)"
      :initial-name="collectionDialogName"
      :issue="collectionDialogIssue"
      :pending="collectionPending || checkingDeletedCollection"
      :places="addPlaceRows"
      :places-issue="addPlaceIssue !== undefined"
      :places-loading="addPlaceLoading"
      @add-places="addToCollection"
      @closed="restoreCollectionFocus"
      @more="loadAddPlaceRows(Boolean(addPlaceCursor))"
      @remove-collection="deleteCollection"
      @save-name="saveCollectionName"
    />
    <PoiSaveRemovalDialog
      :warning="removalWarning"
      @cancel="removal.cancel"
      @closed="restoreRemovalFocus"
      @confirm="removal.confirm"
    />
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
.places-author__back {
  display: inline-flex;
  align-items: center;
  grid-column: 1 / -1;
  justify-self: start;
  min-block-size: var(--tk-target);
}
.places-author__add { inline-size: auto; justify-self: end; }
.places-author__switches :deep(.tk-segmented-tabs) { flex-wrap: wrap; inline-size: 100%; }

.places-author__layout { grid-template-columns: minmax(17rem, 26rem) minmax(0, 1fr); align-items: start; }
.places-author__layout[data-saved] { grid-template-columns: minmax(14rem, 1fr) minmax(0, 1.35fr); }
.places-author__layout[data-saved][data-view="map"] { grid-template-columns: minmax(14rem, min(30%, 23rem)) minmax(0, 1fr); }
.places-author__collections { display: grid; gap: var(--tk-space-2); min-inline-size: 0; }
.places-author__collection-toolbar { display: flex; flex-wrap: wrap; align-items: end; gap: var(--tk-space-2); }
.places-author__collection-filter { inline-size: min(100%, 20rem); min-inline-size: 0; }
.places-author__collection-toolbar > .tk-ui-button { inline-size: auto; }
.places-author__collections p { margin: 0; }
.places-author__collection-view { justify-self: start; }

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
.places-author__map-tools p, .places-author__saved-list p, .places-author__selected p { margin: 0; }
.places-author__selected p { flex-basis: 100%; }

.places-author__view-switch, .places-author__map-more { display: none; }
.places-author__skeletons .tk-skeleton { block-size: 3.5rem; }
.places-author__list { display: grid; gap: var(--tk-space-2); margin: 0; padding: 0; list-style: none; }
.places-author__list li { min-inline-size: 0; }
.places-author__row { inline-size: 100%; color: var(--tk-ink); text-align: start; }
.places-author__row :deep(.tk-ui-button-content) { display: grid; inline-size: 100%; grid-template-columns: minmax(0, 1fr) auto; }
.places-author__row :deep(.tk-ui-button-content > span:first-child) { overflow-wrap: anywhere; }
.places-author__row-label { display: grid; min-inline-size: 0; gap: var(--tk-space-1); }
.places-author__view-count { font-size: var(--tk-text-sm); font-weight: 400; }
.places-author__view-count-skeleton { inline-size: min(100%, 10rem); block-size: var(--tk-text-sm); }
.places-author__saved-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
.places-author__saved-identity { display: grid; min-inline-size: 0; align-content: start; }
.places-author__saved-identity > .tk-muted { padding-inline: var(--tk-space-2); font-size: var(--tk-text-sm); }
.places-author__saved-actions { display: flex; }
.places-author__saved-list { gap: 0; border-block-start: 1px solid var(--tk-line); }
.places-author__saved-list li { padding-block: var(--tk-space-2); border-block-end: 1px solid var(--tk-line); }
.places-author__content:has(.places-author__saved-list) { padding: 0; border: 0; background: transparent; }
.places-author__saved-actions > [data-icon-only], .places-author__selected [data-icon-only] {
  flex: none;
  inline-size: var(--tk-target);
  min-block-size: var(--tk-target);
  color: var(--tk-accent);
}
.places-author__public-link { display: flex; align-items: center; min-block-size: var(--tk-target); padding-inline: var(--tk-space-2); }
.places-author .tk-text-link { color: var(--tk-accent); overflow-wrap: anywhere; }

@media (max-width: 760px) {
  .places-author__row :deep(.tk-ui-button-content) { grid-template-columns: minmax(0, 1fr); justify-items: start; }
  .places-author__layout, .places-author__layout[data-saved], .places-author__layout[data-saved][data-view="map"] { grid-template-columns: minmax(0, 1fr); }
  .places-author__collection-filter { inline-size: 100%; }
  .places-author__collection-toolbar > .tk-ui-button { flex: 1 1 auto; }
  .places-author__map { position: static; }
  .places-author__view-switch { display: inline-flex; justify-self: start; }
  .places-author__layout[data-view="list"]:not([data-picking]) .places-author__map,
  .places-author__layout[data-view="map"]:not([data-editing], [data-map-status][data-saved]) .places-author__content,
  .places-author__layout[data-picking] .places-author__content,
  .places-author__layout[data-editing]:not([data-picking]) .places-author__map { display: none; }
  .places-author__layout[data-view="map"][data-saved] .places-author__content { grid-row: 2; }
  .places-author__layout[data-view="map"] :is(.places-author__saved-list, .places-author__saved-pagination) { display: none; }
  .places-author__layout[data-view="map"] .places-author__map-more { display: inline-flex; justify-self: center; }
  .places-author__map-frame { min-block-size: clamp(15rem, 48dvh, 36rem); }
}

@media (max-width: 390px) {
  .places-author__content, .places-author__map-tools { padding: var(--tk-space-3); }
  .places-author__header { column-gap: var(--tk-space-2); }
  .places-author__switches :deep(.tk-segmented-tabs) { gap: var(--tk-space-3); }
}
</style>
