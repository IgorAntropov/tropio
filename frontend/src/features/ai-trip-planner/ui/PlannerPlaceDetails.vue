<script setup lang="ts">
import { editorApi } from '@fsd/shared/api';
import type {
  AiTripPlaceFacts,
  LonLat,
  Poi,
} from '@fsd/shared/api';
import { measurePath } from '@fsd/shared/map';
import {
  UiButton,
  UiDialog,
  UiPhotoViewer,
  UiScrollArea,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import PlannerPlaceFacts from './PlannerPlaceFacts.vue';

const props = defineProps<{
  name: string;
  category: string;
  position: LonLat;
  facts?: AiTripPlaceFacts;
  osmSource?: string;
  requestState: 'idle' | 'pending' | 'error';
}>();
const emit = defineEmits<{ close: [] }>();
const { locale, t } = useI18n({
  useScope: 'local',
  messages: {
    ru: {
      photos: 'Фотографии места',
      photo: '{name}, фото {number}',
      unavailable: 'Описание и фото пока недоступны.',
      failed: 'Не удалось загрузить сведения о месте.',
      checked: 'Данные получены {date}',
      overtureFound: 'Найдено в Overture Maps',
      overtureRelease: 'Срез от {date}',
      overtureStatus: {
        permanently_closed: 'По данным Overture Maps, место закрыто.',
        temporarily_closed: 'По данным Overture Maps, место временно закрыто.',
      },
    },
  },
});

const open = ref(true);
const catalogPlace = shallowRef<Poi>();
const catalogPending = ref(false);
const photoIndex = ref(0);
const viewer = useTemplateRef('viewer');

const publicPoiRadiusM = 60;

function normalizedName(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

function matchesPublicPlace(place: Poi) {
  const { lat, lon } = props.position;
  return normalizedName(place.name) === normalizedName(props.name)
    && measurePath([[lon, lat], [place.position.lon, place.position.lat]]).total <= publicPoiRadiusM;
}

watch(() => props.facts?.poi_id, async (id, _, onCleanup) => {
  catalogPlace.value = undefined;
  catalogPending.value = Boolean(id);
  if (!id) {
    return;
  }
  const request = new AbortController();
  onCleanup(() => request.abort());
  try {
    const place = await editorApi.getPoi(id, request.signal, 'global');
    if (!request.signal.aborted && place.poi_id === id && matchesPublicPlace(place)
      && (place.visibility === undefined || (place.visibility === 'global' && place.moderation_status === 'approved'))) {
      catalogPlace.value = place;
    }
  }
  catch {
    return;
  }
  finally {
    if (!request.signal.aborted) {
      catalogPending.value = false;
    }
  }
}, { immediate: true });

const description = computed(() => catalogPlace.value?.description || props.facts?.description);
const osmSource = computed(() => trustedUrl(props.facts?.source_url ?? props.osmSource, ['www.openstreetmap.org'], /^\/(?:node|way|relation)\/\d+$/u));
const descriptionSource = computed(() => !catalogPlace.value?.description && description.value
  ? trustedUrl(props.facts?.description_source_url, ['www.wikidata.org'], /^\/wiki\/Q[1-9]\d*$/u)
  : undefined);
const overtureReleaseDate = computed(() => {
  const release = props.facts?.overture_match?.release;
  const date = release && /^(\d{4}-\d{2}-\d{2})\.\d+$/u.exec(release)?.[1];
  const publishedAt = date ? Date.parse(date) : NaN;
  return Number.isFinite(publishedAt)
    ? new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeZone: 'UTC' }).format(publishedAt)
    : undefined;
});
const checkedOn = computed(() => {
  const checkedAt = Date.parse(props.facts?.checked_at ?? '');
  return Number.isFinite(checkedAt) ? new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(checkedAt) : '';
});
const externalPhotos = computed(() => (props.facts?.photos ?? []).flatMap((photo) => {
  const src = trustedUrl(photo.url, ['upload.wikimedia.org'], /^\/wikipedia\/commons\//u);
  const creditUrl = trustedUrl(photo.source_url, ['commons.wikimedia.org'], /^\/wiki\/File:/u);
  return src && creditUrl && photo.credit
    ? [{
        id: src,
        src,
        creditUrl,
        credit: photo.credit,
      }]
    : [];
}));
const pictures = computed(() => {
  const internal = (catalogPlace.value?.media ?? []).filter(({ href }) => /^\/api\/v1\/pois\/[\da-f-]+\/media\/[\da-f-]+$/iu.test(href));
  return [
    ...internal.map(({ media_id, href }) => ({ id: media_id, src: `${href}?scope=global` })),
    ...externalPhotos.value,
  ].map((photo, index) => ({ ...photo, alt: t('photo', { name: props.name, number: index + 1 }) }));
});
const loading = computed(() => props.requestState === 'pending' || catalogPending.value);

function trustedUrl(value: string | undefined, hosts: readonly string[], path: RegExp) {
  if (!value || !URL.canParse(value)) {
    return undefined;
  }
  const url = new URL(value);
  return url.protocol === 'https:' && !url.port && !url.username && !url.password
    && hosts.includes(url.hostname) && path.test(url.pathname)
    ? url.href
    : undefined;
}

function showPhoto(event: MouseEvent, index: number) {
  viewer.value?.open(event.currentTarget instanceof HTMLElement ? event.currentTarget : null, index);
}
</script>

<template>
  <UiDialog
    v-model="open"
    class="planner-place-dialog"
    layout="content"
    :subtitle="category"
    :title="name"
    @closed="emit('close')"
  >
    <UiScrollArea :aria-busy="loading" class="planner-place-content">
      <PlannerPlaceFacts :facts="facts" />
      <p v-if="description" class="planner-place-description">{{ description }}</p>
      <ul v-if="pictures.length" :aria-label="t('photos')" class="planner-place-photos">
        <li v-for="(photo, index) in pictures" :key="photo.id">
          <UiButton
            :aria-label="photo.alt"
            class="planner-place-photo"
            variant="ghost"
            @click="showPhoto($event, index)"
          >
            <img
              alt=""
              decoding="async"
              loading="lazy"
              referrerpolicy="no-referrer"
              :src="photo.src"
            >
          </UiButton>
        </li>
      </ul>
      <UiSkeleton v-if="loading && !description && !pictures.length" class="planner-place-skeleton" />
      <p v-else-if="!loading && !description && !pictures.length" class="tk-muted">
        {{ t(requestState === 'error' ? 'failed' : 'unavailable') }}
      </p>
      <footer v-if="osmSource || descriptionSource || overtureReleaseDate || externalPhotos.length || checkedOn" class="planner-place-sources tk-muted">
        <div class="planner-place-source-links">
          <a
            v-if="osmSource"
            class="tk-text-link"
            :href="osmSource"
            rel="noreferrer"
            target="_blank"
          >OpenStreetMap</a>
          <a
            v-if="descriptionSource"
            class="tk-text-link"
            :href="descriptionSource"
            rel="noreferrer"
            target="_blank"
          >Wikidata</a>
          <span v-if="checkedOn">{{ t('checked', { date: checkedOn }) }}</span>
        </div>
        <div v-if="overtureReleaseDate" class="planner-place-source-links">
          <a
            class="tk-text-link"
            href="https://docs.overturemaps.org/attribution/#places"
            rel="noreferrer"
            target="_blank"
          >{{ t('overtureFound') }}</a>
          <span>{{ t('overtureRelease', { date: overtureReleaseDate }) }}</span>
        </div>
        <p v-if="overtureReleaseDate && facts?.overture_match?.status" class="planner-place-status">
          {{ t('overtureStatus.' + facts.overture_match.status) }}
        </p>
        <a
          v-for="photo in externalPhotos"
          :key="photo.id"
          class="tk-text-link"
          :href="photo.creditUrl"
          rel="noreferrer"
          target="_blank"
        >{{ photo.credit }}</a>
      </footer>
    </UiScrollArea>
    <UiPhotoViewer
      v-if="pictures.length"
      ref="viewer"
      v-model:index="photoIndex"
      :active="open"
      :images="pictures"
      :label="t('photos')"
    />
  </UiDialog>
</template>

<style scoped>
.planner-place-dialog :deep(.tk-dialog-inner) {
  grid-template-rows: auto minmax(0, 1fr);
  block-size: 100%;
  box-sizing: border-box;
}

.planner-place-content {
  display: grid;
  align-content: start;
  gap: var(--tk-space-4);
  overflow-wrap: anywhere;
}

.planner-place-content p {
  margin: 0;
}

.planner-place-description {
  white-space: pre-wrap;
}

.planner-place-photos {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 8rem), 1fr));
  gap: var(--tk-space-2);
  margin: 0;
  padding: 2px;
  list-style: none;
}

.planner-place-photo.tk-ui-button {
  width: 100%;
  padding: 0;
  overflow: clip;
  border: 0;
}

.planner-place-photo :deep(.tk-ui-button-content) {
  inline-size: 100%;
}

.planner-place-photo img {
  display: block;
  inline-size: 100%;
  aspect-ratio: 4 / 3;
  object-fit: cover;
}

.planner-place-skeleton.tk-skeleton {
  min-block-size: 7rem;
}

.planner-place-sources {
  display: grid;
  gap: var(--tk-space-1);
  font-size: var(--tk-text-xs);
}

.planner-place-source-links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--tk-space-1) var(--tk-space-3);
}

.planner-place-sources .tk-text-link {
  color: var(--tk-accent);
}

.planner-place-status {
  color: var(--tk-ink);
}

@media (min-width: 640px) {
  .planner-place-dialog {
    block-size: min(75dvh, 37rem);
  }
}
</style>
