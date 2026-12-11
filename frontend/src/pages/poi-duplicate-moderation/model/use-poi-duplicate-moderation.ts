import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
} from 'vue';
import {
  type DecidePoiDuplicateCase,
  type PoiDuplicateCaseDetail,
  type PoiDuplicateCasePage,
  type PoiDuplicateCaseState,
  poiDuplicatesApi,
} from '@fsd/shared/api/poi-duplicates';

type Action = DecidePoiDuplicateCase['action'];
type Command = {
  caseId: string;
  body: DecidePoiDuplicateCase;
  key: string;
};
type Feedback = { tone: 'success' | 'warning' | 'danger'; text: string };

export const caseStates = {
  pending: { label: 'Ожидает решения', filter: 'Ожидают решения', tone: 'pending' },
  needs_review: { label: 'Требует повторной проверки', filter: 'Требуют повторной проверки', tone: 'warning' },
  confirmed: { label: 'Дубль подтверждён', filter: 'Подтверждённые', tone: 'success' },
  rejected: { label: 'Жалоба отклонена', filter: 'Отклонённые', tone: 'muted' },
  withdrawn: { label: 'Решение снято', filter: 'Снятые решения', tone: 'muted' },
} as const satisfies Record<PoiDuplicateCaseState, { label: string; filter: string; tone: string }>;

export function decisionActions(item: PoiDuplicateCaseDetail): Action[] {
  switch (item.state) {
    case 'pending':
      return item.pois.length === 2 ? ['confirm', 'reject'] : ['reject'];
    case 'needs_review':
      return item.pois.length === 2 && item.current_decision?.primary_poi_id
        ? ['reconfirm', 'withdraw']
        : item.current_decision ? ['withdraw'] : [];
    case 'confirmed':
      return item.current_decision ? ['withdraw'] : [];
    default:
      return [];
  }
}

function decisionBody(item: PoiDuplicateCaseDetail, action: Action, reason: string, primaryChoice?: string): DecidePoiDuplicateCase | undefined {
  const cleanReason = reason.trim();
  if (!cleanReason || cleanReason.length > 1000 || !decisionActions(item).includes(action)) {
    return;
  }
  const base = { case_revision_id: item.case_revision_id, reason: cleanReason };
  const revisions = item.pois.map(({ poi_id, poi_revision_id }) => ({ poi_id, poi_revision_id }));
  if (action === 'withdraw' && item.current_decision) {
    return { ...base, action, decision_id: item.current_decision.decision_id };
  }
  if (action === 'reject') {
    return revisions.length === 2 ? { ...base, action, poi_revisions: revisions } : { ...base, action };
  }
  if (action === 'confirm' || action === 'reconfirm') {
    const primary = action === 'reconfirm' ? item.current_decision?.primary_poi_id : primaryChoice;
    if (primary && revisions.some(poi => poi.poi_id === primary)) {
      return {
        ...base,
        action,
        primary_poi_id: primary,
        poi_revisions: revisions,
      };
    }
  }
}

function statusOf(error: unknown) {
  return typeof error === 'object' && error && 'status' in error && typeof error.status === 'number'
    ? error.status
    : undefined;
}

function isAccessProblem(status: number | undefined) {
  return status === 401 || status === 403 || status === 404;
}

function sameReview(current: PoiDuplicateCaseDetail, next: PoiDuplicateCaseDetail) {
  return current.case_revision_id === next.case_revision_id && current.state === next.state
    && current.pois.length === next.pois.length
    && current.pois.every(poi => next.pois.some(other =>
      other.poi_id === poi.poi_id && other.poi_revision_id === poi.poi_revision_id));
}

export function usePoiDuplicateModeration() {
  const state = ref<PoiDuplicateCaseState>('pending');
  const items = shallowRef<PoiDuplicateCasePage['items']>([]);
  const queueCursor = ref<string | null>(null);
  const queueLoading = ref(true);
  const queueError = ref('');
  const selectedCase = ref<string>();
  const detail = shallowRef<PoiDuplicateCaseDetail | null>(null);
  const detailLoading = ref(false);
  const detailError = ref('');
  const reportsLoading = ref(false);
  const reportsError = ref('');
  const accessDenied = ref(false);
  const feedback = shallowRef<Feedback>();
  const submitting = ref(false);
  const savedCommand = shallowRef<Command>();
  const canRetryDecision = computed(() => !!savedCommand.value && !submitting.value);
  let queueRequest: AbortController | undefined;
  let detailRequest: AbortController | undefined;
  let active = true;

  function closeCase() {
    detailRequest?.abort();
    detail.value = null;
    detailError.value = '';
    detailLoading.value = false;
    reportsError.value = '';
    reportsLoading.value = false;
    selectedCase.value = undefined;
    feedback.value = undefined;
    savedCommand.value = undefined;
  }

  function clearAccess() {
    queueRequest?.abort();
    queueLoading.value = false;
    items.value = [];
    queueCursor.value = null;
    queueError.value = '';
    closeCase();
    accessDenied.value = true;
  }

  async function loadQueue(cursor?: string) {
    queueRequest?.abort();
    const request = new AbortController();
    queueRequest = request;
    queueLoading.value = true;
    queueError.value = '';
    if (!cursor) {
      items.value = [];
      queueCursor.value = null;
      accessDenied.value = false;
    }
    try {
      const result = await poiDuplicatesApi.listCases({ state: state.value, cursor }, request.signal);
      if (request.signal.aborted) {
        return;
      }
      const existing = new Set(items.value.map(item => item.case_id));
      items.value = [...items.value, ...result.items.filter(item => !existing.has(item.case_id))];
      queueCursor.value = result.next_cursor;
      accessDenied.value = false;
    }
    catch (error) {
      if (!request.signal.aborted) {
        if (isAccessProblem(statusOf(error))) {
          clearAccess();
        }
        else {
          queueError.value = 'Не удалось загрузить очередь.';
        }
      }
    }
    finally {
      if (!request.signal.aborted) {
        queueLoading.value = false;
      }
    }
  }

  function changeState(next: PoiDuplicateCaseState) {
    if (state.value === next || submitting.value) {
      return;
    }
    state.value = next;
    closeCase();
    return loadQueue();
  }

  async function readDetail(caseId: string, cursor?: string) {
    detailRequest?.abort();
    const request = new AbortController();
    detailRequest = request;
    const previous = detail.value;
    if (cursor) {
      reportsLoading.value = true;
      reportsError.value = '';
    }
    else {
      detail.value = null;
      detailLoading.value = true;
      detailError.value = '';
    }
    try {
      const next = await poiDuplicatesApi.getCase(caseId, cursor ? { reports_cursor: cursor } : undefined, request.signal);
      if (request.signal.aborted) {
        return;
      }
      if (cursor && previous?.reports && next.reports) {
        if (!sameReview(previous, next)) {
          await readDetail(caseId);
          return;
        }
        const seen = new Set(previous.reports.map(report => report.report_id));
        detail.value = { ...next, reports: [...previous.reports, ...next.reports.filter(report => !seen.has(report.report_id))] };
        return;
      }
      detail.value = next;
    }
    catch (error) {
      if (!request.signal.aborted) {
        if (isAccessProblem(statusOf(error))) {
          clearAccess();
        }
        else if (cursor) {
          reportsError.value = 'Не удалось загрузить следующие жалобы.';
        }
        else {
          detailError.value = 'Не удалось загрузить дело.';
        }
      }
    }
    finally {
      if (!request.signal.aborted) {
        detailLoading.value = false;
        reportsLoading.value = false;
      }
    }
  }

  function openCase(caseId: string) {
    if (submitting.value || accessDenied.value) {
      return;
    }
    closeCase();
    selectedCase.value = caseId;
    return readDetail(caseId);
  }

  function loadMoreReports() {
    const cursor = detail.value?.next_reports_cursor;
    if (selectedCase.value && cursor && !submitting.value && !reportsLoading.value) {
      return readDetail(selectedCase.value, cursor);
    }
  }

  async function retryDecision() {
    const command = savedCommand.value;
    if (!command || submitting.value || command.caseId !== selectedCase.value) {
      return;
    }
    submitting.value = true;
    feedback.value = undefined;
    try {
      await poiDuplicatesApi.decideCase(command.caseId, command.body, command.key);
      if (!active || savedCommand.value !== command) {
        return;
      }
      feedback.value = { tone: 'success', text: 'Решение сохранено.' };
    }
    catch (error) {
      if (!active || savedCommand.value !== command) {
        return;
      }
      const status = statusOf(error);
      if (isAccessProblem(status)) {
        clearAccess();
        return;
      }
      if (!status || status >= 500) {
        detail.value = null;
        feedback.value = { tone: 'warning', text: 'Нет подтверждения от сервера. Повтори отправку решения.' };
        return;
      }
      feedback.value = status === 409
        ? { tone: 'warning', text: 'Дело изменилось или решение больше неприменимо. Проверь актуальные материалы.' }
        : { tone: 'danger', text: 'Решение не сохранено. Проверь материалы и попробуй снова.' };
    }
    finally {
      submitting.value = false;
    }

    savedCommand.value = undefined;
    await Promise.all([readDetail(command.caseId), loadQueue()]);
  }

  function submitDecision(action: Action, reason: string, primaryChoice?: string) {
    if (!detail.value || savedCommand.value || reportsLoading.value) {
      return;
    }
    const body = decisionBody(detail.value, action, reason, primaryChoice);
    if (body) {
      savedCommand.value = { caseId: detail.value.case_id, body, key: crypto.randomUUID() };
      return retryDecision();
    }
  }

  onScopeDispose(() => {
    active = false;
    queueRequest?.abort();
    detailRequest?.abort();
  });

  return {
    accessDenied,
    canRetryDecision,
    changeState,
    closeCase,
    detail,
    detailError,
    detailLoading,
    feedback,
    items,
    loadMoreReports,
    loadQueue,
    openCase,
    queueCursor,
    queueError,
    queueLoading,
    reportsError,
    reportsLoading,
    retryDecision,
    selectedCase,
    state,
    submitDecision,
    submitting,
  };
}
