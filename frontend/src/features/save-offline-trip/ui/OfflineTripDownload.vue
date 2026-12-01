<script setup lang="ts">
import { offlineTripMaxBytes } from '#shared/offline-trip';
import { pwaScope } from '#shared/pwa';
import {
  PhDownloadSimple,
  PhMapTrifold,
} from '@phosphor-icons/vue';
import { UiButton } from '@fsd/shared/ui/kit';
import {
  downloadOfflineTrip,
  offlineTripResource,
  OfflineTripResponseError,
  readOfflineTrip,
  readOfflineTripMetadata,
  waitForOfflineWorker,
} from '../model/offline-trip-cache';
import type {
  OfflineTripMetadata,
  OfflineTripProgress,
  SavedOfflineTrip,
} from '../model/offline-trip-cache';

const props = defineProps<{ tripId: string; publicationId: string }>();
const responseIssues = {
  404: 'removed',
  409: 'changed',
  412: 'packageChanged',
  413: 'sizeError',
  422: 'coverageError',
} as const;
type DownloadIssue = typeof responseIssues[keyof typeof responseIssues] | 'quota' | 'error';
const { t, locale } = useI18n({
  useScope: 'local',
  messages: {
    ru: {
      heading: 'Офлайн-пакет',
      contents: 'Маршрут, карта и места',
      size: 'Размер пакета {size}',
      measuring: 'Уточняем размер',
      sizeUnavailable: 'Размер недоступен',
      download: 'Скачать для офлайна',
      open: 'Открыть офлайн',
      update: 'Обновить пакет',
      retry: 'Повторить загрузку',
      cancel: 'Отменить',
      cancelled: 'Загрузка отменена',
      loading: 'Загружаем пакет',
      loaded: 'Загружено {size}',
      saving: 'Сохраняем на устройстве',
      available: 'Пакет готов',
      outdated: 'Доступна новая версия',
      savedAt: 'Скачано {date}',
      version: 'Версия {version}',
      error: 'Не удалось скачать пакет. Проверь соединение и повтори загрузку.',
      removed: 'Поездка больше недоступна для скачивания.',
      changed: 'Поездка обновилась. Обнови страницу и попробуй снова.',
      packageChanged: 'Пакет изменился. Проверь его размер и повтори загрузку.',
      sizeError: 'Пакет слишком большой для скачивания.',
      coverageError: 'Часть маршрута выходит за пределы офлайн-карты.',
      quota: 'Для пакета не хватило места. Освободи место и повтори загрузку.',
      unavailable: 'Скачивание для офлайна недоступно в этом браузере.',
    },
  },
});
const id = useId();
const { app: { baseURL, buildId } } = useRuntimeConfig();
const resource = offlineTripResource(pwaScope(baseURL), props.tripId, offlineTripMaxBytes);
const supported = ref(true);
const saved = shallowRef<SavedOfflineTrip>();
const progress = shallowRef<OfflineTripProgress>();
const expected = shallowRef<OfflineTripMetadata>();
const serverFormatVersion = ref(1);
const measuring = ref(true);
const actions = ref<HTMLElement>();
const issue = ref<DownloadIssue>();
const cancelled = ref(false);
const outdated = computed(() => !!saved.value
  && (saved.value.publicationId !== props.publicationId || saved.value.formatVersion < serverFormatVersion.value));
const currentBytes = computed(() => progress.value?.total ?? (outdated.value ? undefined : saved.value?.bytes) ?? expected.value?.bytes);
const measuringRequest = new AbortController();
let request: AbortController | undefined;
let mounted = false;

function formatSize(bytes: number) {
  const [unit, divisor]: [string, number] = bytes >= 1_000_000 ? ['megabyte', 1_000_000] : bytes >= 1000 ? ['kilobyte', 1000] : ['byte', 1];
  return new Intl.NumberFormat(locale.value, {
    style: 'unit',
    unit,
    maximumFractionDigits: 1,
  }).format(bytes / divisor);
}

async function measureSize() {
  measuring.value = true;
  try {
    const metadata = await readOfflineTripMetadata(resource, props.publicationId, measuringRequest.signal);
    expected.value = metadata;
    serverFormatVersion.value = metadata.formatVersion;
  }
  catch {
    expected.value = undefined;
  }
  finally {
    measuring.value = false;
  }
}

onMounted(async () => {
  mounted = true;
  supported.value = window.isSecureContext && 'serviceWorker' in navigator && 'caches' in window && !!crypto.subtle;
  if (supported.value) {
    void measureSize();
    try {
      const entry = await readOfflineTrip(resource);
      if (mounted && !saved.value) {
        saved.value = entry;
      }
    }
    catch {
      if (mounted && !request) {
        supported.value = false;
      }
    }
  }
});

async function focusAction(selector: string) {
  await nextTick();
  const active = document.activeElement;
  if (mounted && (active === document.body || actions.value?.contains(active))) {
    actions.value?.querySelector<HTMLElement>(selector)?.focus();
  }
}

function downloadIssue(error: unknown): DownloadIssue {
  if (error instanceof OfflineTripResponseError && error.status in responseIssues) {
    return responseIssues[error.status as keyof typeof responseIssues];
  }
  return error instanceof DOMException && error.name === 'QuotaExceededError' ? 'quota' : 'error';
}

async function download(event: MouseEvent) {
  if (!supported.value || request) {
    return;
  }
  const controller = new AbortController();
  request = controller;
  issue.value = undefined;
  cancelled.value = false;
  progress.value = { loaded: 0, saving: false };
  const keyboard = event.detail === 0;
  if (keyboard) {
    void focusAction('button:not(:disabled)');
  }
  try {
    await waitForOfflineWorker(resource, buildId, controller.signal);
    controller.signal.throwIfAborted();
    const entry = await downloadOfflineTrip(resource, props.publicationId, controller.signal, (value) => {
      if (mounted) {
        progress.value = value;
      }
    }, expected.value?.integrity);
    if (mounted) {
      saved.value = entry;
    }
  }
  catch (error) {
    if (mounted) {
      cancelled.value = controller.signal.aborted;
      issue.value = cancelled.value ? undefined : downloadIssue(error);
      if (issue.value === 'packageChanged') {
        expected.value = undefined;
        void measureSize().then(() => {
          if (keyboard) {
            void focusAction('button:not(:disabled)');
          }
        });
      }
    }
  }
  finally {
    request = undefined;
    if (mounted) {
      progress.value = undefined;
      if (keyboard) {
        void focusAction(issue.value || cancelled.value ? 'button:not(:disabled)' : 'a[href]');
      }
    }
  }
}

function cancel() {
  request?.abort();
}

onBeforeUnmount(() => {
  mounted = false;
  measuringRequest.abort();
  cancel();
});
</script>

<template>
  <section :aria-labelledby="id" class="offline-trip-download">
    <div class="offline-trip-header">
      <span aria-hidden="true" class="offline-trip-icon"><PhMapTrifold :size="20" /></span>
      <div class="offline-trip-copy">
        <h2 :id="id">{{ t('heading') }}</h2>
        <p>{{ t('contents') }}</p>
      </div>
    </div>
    <p v-if="supported" class="offline-trip-size" role="status">
      <template v-if="currentBytes">
        <span aria-hidden="true">{{ formatSize(currentBytes) }}</span>
        <span class="tk-sr-only">{{ t('size', { size: formatSize(currentBytes) }) }}</span>
      </template>
      <span v-else>{{ t(measuring ? 'measuring' : 'sizeUnavailable') }}</span>
    </p>
    <div v-if="supported" ref="actions" class="offline-trip-actions">
      <a
        v-if="saved"
        class="tk-button"
        :class="{ 'tk-button-primary': !outdated }"
        :href="resource.href"
      >{{ t('open') }}</a>
      <UiButton v-if="progress" :disabled="progress.saving" @click="cancel">{{ t('cancel') }}</UiButton>
      <UiButton
        v-else-if="!saved || outdated"
        :disabled="measuring && !currentBytes"
        variant="primary"
        @click="download"
      >
        <template #leading><PhDownloadSimple aria-hidden="true" :size="18" /></template>
        {{ t(issue ? 'retry' : outdated ? 'update' : 'download') }}
      </UiButton>
    </div>
    <div v-if="progress" class="offline-trip-status">
      <progress
        v-if="!progress.saving"
        :aria-label="t('loading')"
        :max="progress.total"
        :value="progress.total ? progress.loaded : undefined"
      />
      <p role="status">{{ progress.saving ? t('saving') : progress.loaded ? t('loaded', { size: formatSize(progress.loaded) }) : t('loading') }}</p>
    </div>
    <p v-else-if="saved" class="offline-trip-status" role="status">
      {{ t(outdated ? 'outdated' : 'available') }} · {{ t('savedAt', { date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(saved.savedAt) }) }} ·
      <span :title="saved.publicationId">{{ t('version', { version: saved.publicationId.slice(0, 8) }) }}</span>
    </p>
    <p v-if="issue" class="offline-trip-status tk-field-error" role="alert">{{ t(issue) }}</p>
    <p v-if="cancelled" class="offline-trip-status" role="status">{{ t('cancelled') }}</p>
    <p v-if="!supported" class="offline-trip-status" role="status">{{ t('unavailable') }}</p>
  </section>
</template>

<style scoped>
.offline-trip-download {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: var(--tk-space-2) var(--tk-space-3);
  padding: var(--tk-space-2) var(--tk-space-3);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
}

.offline-trip-header,
.offline-trip-actions {
  display: flex;
  align-items: center;
  gap: var(--tk-space-2);
}

.offline-trip-copy h2,
.offline-trip-copy p,
.offline-trip-size,
.offline-trip-status,
.offline-trip-status p {
  margin: 0;
}

.offline-trip-copy {
  min-inline-size: 0;
}

.offline-trip-copy h2 {
  font-size: var(--tk-text-md);
  line-height: 1.25;
}

.offline-trip-copy p {
  margin-block-start: 2px;
}

.offline-trip-icon {
  display: grid;
  flex: none;
  inline-size: var(--tk-button-height-sm);
  block-size: var(--tk-button-height-sm);
  place-items: center;
  border-radius: var(--tk-radius);
  color: var(--tk-accent);
  background: var(--tk-raised);
}

.offline-trip-copy p,
.offline-trip-size,
.offline-trip-status:not(.tk-field-error) {
  color: var(--tk-muted);
  font-size: var(--tk-text-sm);
}

.offline-trip-size {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.offline-trip-status {
  grid-column: 1 / -1;
}

.offline-trip-status progress {
  display: block;
  inline-size: 100%;
  margin-block-end: var(--tk-space-2);
  accent-color: var(--tk-accent);
}

.offline-trip-actions {
  flex-wrap: wrap;
  justify-content: flex-end;
}

@media (width < 48rem) {
  .offline-trip-download {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .offline-trip-actions {
    grid-column: 1 / -1;
  }

  .offline-trip-actions > * {
    inline-size: 100%;
  }
}
</style>
