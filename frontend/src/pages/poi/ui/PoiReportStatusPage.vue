<script setup lang="ts">
import { getPoiReport } from '@fsd/features/report-poi';
import type { PoiReportStatus } from '@fsd/features/report-poi';
import {
  browserSession,
  canRetryRead,
  isResourceId,
  readFailureStatus,
} from '@fsd/shared/api';
import { workspaceConfirmedKey } from '@fsd/shared/session';
import {
  UiButton,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page';

const props = defineProps<{ reportId: string }>();
const authenticated = useState<boolean | null>(workspaceConfirmedKey, () => null);
const viewer = computed(() => browserSession?.profile.value?.id);
const retryCount = ref(0);
const result = shallowRef<PoiReportStatus>();
const problem = ref<number>();
const pending = ref(true);
const visible = ref(true);
const privateContent = useTemplateRef<HTMLElement>('privateContent');
let revalidateSession = false;
const login = computed(() => ({ path: '/login', query: { returnTo: '/poi-reports/' + props.reportId } }));
const states = {
  under_review: { text: 'На рассмотрении', tone: 'muted' },
  correction_requested: { text: 'Запрошено исправление', tone: 'warning' },
  resolved: { text: 'Решение принято', tone: 'success' },
  rejected: { text: 'Жалоба отклонена', tone: 'muted' },
  closed_without_action: { text: 'Жалоба закрыта', tone: 'muted' },
} as const satisfies Record<PoiReportStatus['state'], { text: string; tone: 'muted' | 'success' | 'warning' }>;
const outcomes = {
  corrected: 'Модератор подтвердил исправление.',
  photo_hidden: 'Фото скрыто из публичной карточки.',
  publication_withdrawn: 'Место снято с публикации.',
  not_confirmed: 'Модератор не подтвердил нарушение.',
  already_corrected: 'Сведения уже исправлены.',
  subject_unavailable: 'Материал жалобы больше недоступен.',
} satisfies Record<NonNullable<PoiReportStatus['outcome']>, string>;
const state = computed(() => result.value && states[result.value.state]);
const outcome = computed(() => result.value?.outcome && outcomes[result.value.outcome]);
const place = computed(() => {
  const url = result.value?.poi_href;
  return url && url.startsWith('/pois/') && isResourceId(url.slice('/pois/'.length)) ? url : undefined;
});

function suspend() {
  privateContent.value?.setAttribute('hidden', '');
  visible.value = false;
  revalidateSession = true;
}

function restore(event: PageTransitionEvent) {
  if (event.persisted) {
    visible.value = true;
  }
}

onMounted(() => {
  window.addEventListener('pagehide', suspend);
  window.addEventListener('pageshow', restore);
  watch([() => props.reportId, authenticated, viewer, retryCount, visible], async ([reportId, active, account, , foreground], _, cleanup) => {
    result.value = undefined;
    problem.value = undefined;
    pending.value = false;
    const checkSession = revalidateSession;
    if (!foreground || (!checkSession && (active !== true || !account))) {
      return;
    }
    if (!isResourceId(reportId)) {
      problem.value = 404;
      return;
    }
    const request = new AbortController();
    cleanup(() => request.abort());
    pending.value = true;
    try {
      if (checkSession) {
        await $fetch('/api/v1/me', {
          cache: 'no-store',
          credentials: 'same-origin',
          retry: 0,
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
        });
        request.signal.throwIfAborted();
        revalidateSession = false;
      }
      const row = await getPoiReport(reportId, request.signal);
      if (!request.signal.aborted && row.report_id === reportId) {
        result.value = row;
      }
    }
    catch (error) {
      if (!request.signal.aborted) {
        problem.value = readFailureStatus(error);
      }
    }
    finally {
      if (!request.signal.aborted) {
        pending.value = false;
      }
    }
  }, { immediate: true, flush: 'sync' });
});

onBeforeUnmount(() => {
  window.removeEventListener('pagehide', suspend);
  window.removeEventListener('pageshow', restore);
});
</script>

<template>
  <WorkspacePage>
    <section class="poi-report-status">
      <h1>Статус жалобы на место</h1>
      <div v-if="pending || (authenticated && !viewer && !problem)" role="status">
        <span class="tk-sr-only">Загружаем статус жалобы</span>
        <UiSkeleton class="poi-report-status-skeleton" />
      </div>
      <template v-else-if="problem === 401 || (!authenticated && !state && !problem)">
        <p>Войди в аккаунт, с которого отправлена эта жалоба.</p>
        <NuxtLink class="tk-text-link" :prefetch="false" :to="login">Войти</NuxtLink>
      </template>
      <div
        v-else-if="state"
        ref="privateContent"
        class="poi-report-outcome"
        :hidden="!visible"
      >
        <UiStatus :tone="state.tone">{{ state.text }}</UiStatus>
        <p v-if="outcome">{{ outcome }}</p>
        <p v-else-if="result?.state === 'correction_requested'">Модератор попросил автора исправить сведения о месте.</p>
        <NuxtLink v-if="place" class="tk-text-link" :to="place">К карточке места</NuxtLink>
      </div>
      <SystemErrorState
        v-else
        compact
        :status-code="problem"
        :title="problem === 404 ? 'Жалоба недоступна' : undefined"
      >
        <UiButton v-if="problem && canRetryRead(problem)" @click="retryCount++">Повторить попытку</UiButton>
      </SystemErrorState>
    </section>
  </WorkspacePage>
</template>

<style scoped>
.poi-report-status {
  display: grid;
  align-content: start;
  justify-items: start;
  gap: var(--tk-space-3);
  padding: var(--tk-space-4);
}
.poi-report-status :is(h1, p) { margin: 0; }
.poi-report-status .tk-text-link { color: var(--tk-accent); }
.poi-report-outcome:not([hidden]) { display: grid; justify-items: start; gap: var(--tk-space-3); }
.poi-report-status-skeleton { inline-size: 9rem; }
</style>
