<script setup lang="ts">
import { PhFlag } from '@phosphor-icons/vue';
import { PoiAuthorSubscriptionAction } from '@fsd/features/poi-author-subscription';
import { PoiRating } from '@fsd/features/rate-poi';
import { PoiReportAction } from '@fsd/features/report-poi';
import {
  PoiDuplicateReportAction,
  usePrimaryPoi,
} from '@fsd/features/report-poi-duplicate';
import {
  browserSession,
  canRetryRead,
  isResourceId,
  readFailureStatus,
} from '@fsd/shared/api';
import type { PublicIdentityProfile } from '@fsd/shared/api';
import { editorApi } from '@fsd/shared/api/editor';
import type { Poi } from '@fsd/shared/api/editor';
import {
  organizerReturnPath,
  savedPoisReturnPath,
  workspaceConfirmedKey,
  workspaceMemberKey,
} from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import {
  UiBackLink,
  UiButton,
  UiPhotoViewer,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page';
import { useRecordPoiView } from '../model/use-record-poi-view';
import PoiDiscussion from './PoiDiscussion.vue';
import PoiSaveAction from './PoiSaveAction.vue';

const props = defineProps<{ poi?: Poi; pending: boolean; status?: number }>();
const emit = defineEmits<{ retry: [] }>();
const refreshed = shallowRef<{ base: Poi; poi: Poi }>();
const { displayed: source, showingPrimary, loading, issue, openPrimary, refreshPrimary, returnToOriginal } = usePrimaryPoi(
  () => refreshed.value?.base === props.poi ? refreshed.value?.poi : props.poi,
  editorApi.getPoi,
);
const unavailableSource = shallowRef<Poi>();
const displayed = computed(() => source.value === unavailableSource.value ? undefined : source.value);
const media = computed(() => displayed.value?.media.map((item, index) => ({
  id: item.media_id,
  src: item.href,
  alt: `Фото ${index + 1}`,
})) ?? []);
const viewer = useTemplateRef<InstanceType<typeof UiPhotoViewer>>('viewer');
const reportAction = useTemplateRef<InstanceType<typeof PoiReportAction>>('reportAction');
const duplicateAction = useTemplateRef<InstanceType<typeof PoiDuplicateReportAction>>('duplicateAction');
const photoReportButton = useTemplateRef<InstanceType<typeof UiButton>>('photoReportButton');
let photoToReport: string | undefined;
let photoReportOrigin: { mediaId: string; opener: HTMLElement | null } | undefined;
const photoIndex = ref(0);
const ready = ref(false);
const route = useRoute();
const router = useRouter();
const profileOrigin = computed(() => organizerReturnPath(route.query.returnTo));
const savedOrigin = computed(() => savedPoisReturnPath(route.query.returnTo));
const previousPath = ref<string>();
const savedBackTarget = computed(() => {
  const origin = savedOrigin.value;
  const previous = previousPath.value;
  return origin && previous && savedPoisReturnPath(previous) === origin ? previous : origin;
});
const commentId = computed(() => !showingPrimary.value && isResourceId(route.query.comment) ? route.query.comment.toLowerCase() : undefined);
const ratingReturnPath = computed(() => showingPrimary.value && displayed.value
  ? router.resolve({ path: '/pois/' + displayed.value.poi_id, query: { returnTo: savedOrigin.value ?? profileOrigin.value } }).fullPath
  : undefined);
const author = shallowRef<PublicIdentityProfile>();
const authorPending = ref(true);
const title = useTemplateRef<HTMLElement>('title');
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const confirmed = useState<boolean | null>(workspaceConfirmedKey, () => null);
const viewerId = computed(() => {
  const profile = browserSession?.profile.value;
  return profile === undefined ? (confirmed.value ? member.value?.id ?? null : null) : profile?.id ?? null;
});

onMounted(() => {
  watch(router.currentRoute, () => {
    const back = router.options.history.state.back;
    previousPath.value = typeof back === 'string' ? back : undefined;
  }, { immediate: true });

  watch(media, (current, previous) => {
    const selected = previous[photoIndex.value]?.id;
    if (selected) {
      const index = current.findIndex(photo => photo.id === selected);
      if (index >= 0) {
        photoIndex.value = index;
      }
      else {
        viewer.value?.close();
      }
    }
  }, { flush: 'sync' });

  watch(() => props.poi, (fresh, previous, cleanup) => {
    if (showingPrimary.value && fresh?.poi_id === previous?.poi_id) {
      const operation = new AbortController();
      cleanup(() => operation.abort());
      void refreshPrimary(operation.signal);
    }
  });
});

useRecordPoiView(() => title.value, () => displayed.value?.poi_id, () => displayed.value?.author_user_id, () => viewerId.value);

function refreshUnavailableDiscussion() {
  if (showingPrimary.value) {
    returnToOriginal();
  }
  emit('retry');
}

function refreshUnavailablePlace() {
  if (!showingPrimary.value) {
    unavailableSource.value = source.value;
  }
  refreshUnavailableDiscussion();
}

function refreshUnavailableCount(poiId: string) {
  if (displayed.value?.poi_id === poiId) {
    refreshUnavailableDiscussion();
  }
}

function reportPhoto(id: string) {
  photoToReport = id;
  viewer.value?.close();
}

function reportAfterViewerCloses(opener: HTMLElement | null) {
  if (photoToReport) {
    photoReportOrigin = { mediaId: photoToReport, opener };
    reportAction.value?.show(photoToReport, opener);
    photoToReport = undefined;
  }
}

function restorePhotoViewer() {
  const origin = photoReportOrigin;
  photoReportOrigin = undefined;
  if (!origin) {
    return;
  }
  const index = media.value.findIndex(photo => photo.id === origin.mediaId);
  if (index >= 0) {
    viewer.value?.open(origin.opener, index);
    void nextTick(() => (photoReportButton.value?.$el as HTMLElement | undefined)?.focus({ preventScroll: true }));
  }
}

async function refreshRatingContext(signal: AbortSignal): Promise<boolean> {
  if (showingPrimary.value) {
    return refreshPrimary(signal);
  }
  const base = props.poi;
  const current = displayed.value;
  if (!base || !current || signal.aborted) {
    return false;
  }
  const isCurrent = () => !signal.aborted && props.poi === base && displayed.value === current;
  try {
    const poi = await editorApi.getPoi(current.poi_id, signal, 'global');
    if (!isCurrent() || poi.poi_id !== current.poi_id) {
      return false;
    }
    refreshed.value = { base, poi };
    return true;
  }
  catch (error) {
    if (isCurrent() && readFailureStatus(error) === 404) {
      refreshUnavailablePlace();
    }
    return false;
  }
}

onMounted(() => {
  ready.value = true;
  watch(() => displayed.value?.author_user_id, async (id, _, cleanup) => {
    author.value = undefined;
    authorPending.value = isResourceId(id);
    if (!isResourceId(id)) {
      return;
    }
    const request = new AbortController();
    cleanup(() => request.abort());
    try {
      const profile = await $fetch<PublicIdentityProfile>('/api/v1/users/' + encodeURIComponent(id), {
        cache: 'no-store',
        credentials: 'omit',
        retry: 0,
        signal: request.signal,
      });
      if (!request.signal.aborted && profile.id === id) {
        author.value = profile;
      }
    }
    catch {
      return;
    }
    finally {
      if (!request.signal.aborted) {
        authorPending.value = false;
      }
    }
  }, { immediate: true, flush: 'sync' });
});
</script>

<template>
  <WorkspacePage class="poi-workspace">
    <div class="poi-page">
      <UiBackLink class="tk-text-link poi-page-return" :to="savedBackTarget ?? profileOrigin ?? '/catalog'">
        {{ savedOrigin ? 'К сохранённым местам' : profileOrigin ? 'К профилю' : 'К каталогу' }}
      </UiBackLink>
      <article v-if="displayed" class="poi-page-card">
        <div class="poi-page-details poi-page-surface">
          <h1 ref="title">{{ displayed.name }}</h1>
          <div v-if="showingPrimary || displayed.primary_poi_id" class="poi-page-primary">
            <UiButton v-if="showingPrimary" variant="ghost" @click="returnToOriginal">К исходному месту</UiButton>
            <UiButton
              v-else
              :disabled="!ready"
              :loading="loading"
              variant="ghost"
              @click="openPrimary"
            >Открыть основное место</UiButton>
            <p v-if="issue" class="tk-field-error" role="alert">
              {{ issue === 'unavailable' ? 'Основное место сейчас недоступно.' : 'Не удалось открыть основное место. Повтори попытку.' }}
            </p>
          </div>
          <p v-if="displayed.description" class="poi-page-description">{{ displayed.description }}</p>
          <p v-if="author" class="poi-page-author">
            <span>Автор места</span>
            <NuxtLink
              class="tk-text-link"
              :to="{ path: '/organizers/' + author.id, query: { returnTo: '/pois/' + displayed.poi_id } }"
            >{{ author.display_name }}</NuxtLink>
          </p>
          <div v-else-if="displayed.author_user_id && authorPending" class="poi-page-author">
            <UiSkeleton class="poi-page-author-skeleton" />
          </div>
          <PoiAuthorSubscriptionAction
            v-if="author"
            :author-id="author.id"
            :return-path="'/pois/' + displayed.poi_id"
          />
          <PoiSaveAction
            :key="displayed.poi_id"
            :place-name="displayed.name"
            :poi-id="displayed.poi_id"
            :return-to-saved="savedOrigin"
            @count-unavailable="refreshUnavailableCount"
            @unavailable="refreshUnavailablePlace"
          />
          <PoiRating
            :key="'rating-' + displayed.poi_id"
            :place-name="displayed.name"
            :poi-id="displayed.poi_id"
            :refresh-context="refreshRatingContext"
            :return-path="ratingReturnPath"
            @unavailable="refreshUnavailablePlace"
          />
          <div v-if="media.length" aria-label="Фотографии места" class="poi-page-media">
            <UiButton
              v-for="(photo, index) in media"
              :key="photo.id"
              :aria-label="`Открыть фото ${index + 1}`"
              variant="ghost"
              @click="viewer?.open($event.currentTarget as HTMLElement, index)"
            ><img :alt="photo.alt" loading="lazy" :src="photo.src"></UiButton>
            <UiPhotoViewer
              :key="displayed.poi_id"
              ref="viewer"
              v-model:index="photoIndex"
              :images="media"
              label="Фотографии места"
              @closed="reportAfterViewerCloses"
            >
              <template #actions="{ imageId }">
                <UiButton
                  v-if="displayed.report_revision_id && confirmed !== null"
                  ref="photoReportButton"
                  aria-label="Пожаловаться на фото"
                  :expand-hit-area="false"
                  icon-only
                  title="Пожаловаться на фото"
                  variant="ghost"
                  @click="reportPhoto(imageId)"
                ><PhFlag aria-hidden="true" /></UiButton>
              </template>
            </UiPhotoViewer>
          </div>
          <div class="poi-page-actions">
            <PoiReportAction
              :key="'report-' + displayed.poi_id"
              ref="reportAction"
              :poi="displayed"
              :refresh-context="refreshRatingContext"
              @dismissed="restorePhotoViewer"
              @duplicate="duplicateAction?.show()"
            />
            <PoiDuplicateReportAction
              :key="displayed.poi_id"
              ref="duplicateAction"
              :hide-trigger="Boolean(displayed.report_revision_id)"
              :poi="displayed"
              public-card
            />
          </div>
        </div>
        <PoiDiscussion
          :key="displayed.poi_id"
          class="poi-page-surface"
          :comment-id="commentId"
          :poi-id="displayed.poi_id"
          @unavailable="refreshUnavailableDiscussion"
        />
      </article>
      <section
        v-else-if="pending"
        class="poi-page-card"
        data-scroll-pending="true"
        role="status"
      >
        <div class="poi-page-details poi-page-surface">
          <h1>Место</h1>
          <span class="tk-sr-only">Загружаем карточку места</span>
          <UiSkeleton class="poi-page-skeleton-title" />
          <UiSkeleton />
          <UiSkeleton />
        </div>
        <div aria-hidden="true" class="poi-page-discussion-skeleton poi-page-surface">
          <UiSkeleton class="poi-page-skeleton-title" />
          <UiSkeleton class="poi-page-skeleton-action" />
          <UiSkeleton class="poi-page-skeleton-comments" />
        </div>
      </section>
      <SystemErrorState
        v-else
        class="poi-page-error"
        compact
        heading="h1"
        :status-code="status"
        :title="status === 404 ? 'Место недоступно' : undefined"
      >
        <UiButton v-if="status && canRetryRead(status)" @click="emit('retry')">Повторить попытку</UiButton>
      </SystemErrorState>
    </div>
  </WorkspacePage>
</template>

<style scoped>
.poi-workspace { container: poi-workspace / inline-size; }
.poi-page {
  display: grid;
  align-content: start;
  justify-items: start;
  gap: var(--tk-space-4);
  padding: var(--tk-space-4);
}
.poi-page-return {
  display: inline-flex;
  align-items: center;
  min-block-size: var(--tk-target);
  color: var(--tk-accent);
}
.poi-page-card {
  display: grid;
  gap: var(--tk-space-3);
  inline-size: min(100%, 42rem);
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
.poi-page-details { display: grid; align-content: start; gap: var(--tk-space-3); min-inline-size: 0; }
.poi-page-discussion-skeleton { display: none; }
.poi-page-card h1,
.poi-page-card p { margin: 0; }
.poi-page-skeleton-title { inline-size: 58%; }
.poi-page-description { white-space: pre-wrap; }
.poi-page-author { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-2); min-block-size: var(--tk-target); color: var(--tk-muted); }
.poi-page-author .tk-text-link { display: inline-flex; align-items: center; min-block-size: var(--tk-target); color: var(--tk-accent); }
.poi-page-author-skeleton { inline-size: min(100%, 14rem); block-size: 1rem; }
.poi-page-primary {
  display: grid;
  justify-items: start;
  gap: var(--tk-space-1);
}
.poi-page-actions {
  display: flex;
  flex-wrap: wrap;
  min-block-size: var(--tk-target);
}
.poi-page-media {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 7rem), 1fr));
  gap: var(--tk-space-2);
}
.poi-page-media :deep(.tk-ui-button) {
  display: block;
  block-size: auto;
  min-block-size: 0;
  padding: 0;
  overflow: hidden;
}
.poi-page-media :deep(.tk-ui-button-content) { display: block; }
.poi-page-media img {
  display: block;
  inline-size: 100%;
  aspect-ratio: 1;
  object-fit: cover;
}
@container poi-workspace (min-width: 56rem) {
  .poi-workspace :deep(.workspace-page-panel) {
    border-color: transparent;
    background: var(--tk-canvas);
    color: var(--tk-ink);
  }
  .poi-page { box-sizing: border-box; max-inline-size: 72rem; margin-inline: auto; padding: var(--tk-space-5); }
  .poi-page-card {
    grid-template-columns: minmax(0, 5fr) minmax(0, 4fr);
    align-items: start;
    gap: var(--tk-space-6);
    inline-size: 100%;
  }
  .poi-page-card > .poi-page-surface {
    padding: var(--tk-space-5);
    border: 1px solid var(--tk-line);
    border-radius: var(--tk-radius-panel);
    background: var(--tk-surface);
  }
  .poi-page-actions > :deep(.tk-ui-button) { inline-size: auto; }
  .poi-page-discussion-skeleton { display: grid; gap: var(--tk-space-4); }
  .poi-page-skeleton-action { inline-size: 45%; block-size: var(--tk-target); }
  .poi-page-skeleton-comments { block-size: calc(2 * var(--tk-target)); }
  .poi-page-error { justify-self: center; }
}
@media (min-width: 56rem) {
  :global(body:has(.poi-workspace):not(:has(.workspace-shell))) { margin: 0; background: var(--tk-canvas); }
}
</style>
