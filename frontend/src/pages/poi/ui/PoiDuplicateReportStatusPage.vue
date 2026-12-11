<script setup lang="ts">
import {
  browserSession,
  canRetryRead,
  isResourceId,
  readFailureStatus,
} from '@fsd/shared/api';
import { poiDuplicatesApi } from '@fsd/shared/api/poi-duplicates';
import type { PoiDuplicateReportStatus } from '@fsd/shared/api/poi-duplicates';
import { workspaceConfirmedKey } from '@fsd/shared/session';
import {
  UiButton,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page';

const props = defineProps<{ reportId: string }>();
const route = useRoute();
const authenticated = useState<boolean | null>(workspaceConfirmedKey, () => null);
const labels = {
  pending: { text: 'На рассмотрении', tone: 'muted' },
  confirmed: { text: 'Дубль подтверждён', tone: 'success' },
  rejected: { text: 'Жалоба отклонена', tone: 'muted' },
  needs_review: { text: 'На повторной проверке', tone: 'warning' },
  withdrawn: { text: 'Отметка о дубле снята', tone: 'muted' },
  unavailable: { text: 'Статус недоступен', tone: 'muted' },
} as const satisfies Record<PoiDuplicateReportStatus['state'], { text: string; tone: 'muted' | 'success' | 'warning' }>;
const retryCount = ref(0);
const result = shallowRef<PoiDuplicateReportStatus>();
const problem = ref<number>();
const pending = ref(true);
const status = computed(() => result.value && labels[result.value.state]);
const viewer = computed(() => browserSession?.profile.value?.id);
const login = computed(() => ({ path: '/login', query: { returnTo: route.path } }));

onMounted(() => {
  watch([() => props.reportId, authenticated, viewer, retryCount], async ([reportId, active], _, cleanup) => {
    result.value = undefined;
    problem.value = undefined;
    pending.value = false;
    if (active !== true || !viewer.value) {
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
      const row = await poiDuplicatesApi.getReport(reportId, request.signal);
      if (!request.signal.aborted) {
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
</script>

<template>
  <WorkspacePage>
    <section class="poi-report-status">
      <h1>Статус жалобы на дубль</h1>
      <div v-if="pending || (authenticated && !viewer && !problem)" role="status">
        <span class="tk-sr-only">Загружаем статус жалобы</span>
        <UiSkeleton class="poi-report-status-skeleton" />
      </div>
      <template v-else-if="problem === 401 || !authenticated">
        <p>Чтобы проверить статус этой жалобы, войди в аккаунт, с которого она отправлена.</p>
        <NuxtLink class="tk-text-link" :prefetch="false" :to="login">Войти</NuxtLink>
      </template>
      <UiStatus v-else-if="status" :tone="status.tone">{{ status.text }}</UiStatus>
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
.poi-report-status-skeleton { inline-size: 9rem; }
</style>
