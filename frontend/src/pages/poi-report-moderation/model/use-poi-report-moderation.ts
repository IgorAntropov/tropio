import {
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { browserSession } from '@fsd/shared/api/session-store';
import {
  caseApi,
  statusOf,
} from './poi-report-case-api';
import type {
  CaseDetail,
  CasePage,
  CaseState,
  Decision,
} from './poi-report-moderation';

type Command = { id: string; key: string; body: Decision };
type Notice = { tone: 'success' | 'warning' | 'danger'; text: string };

export function usePoiReportModeration() {
  const state = ref<CaseState | undefined>('under_review');
  const priority = ref<boolean | undefined>();
  const items = shallowRef<CasePage['items']>([]);
  const queueCursor = ref<string | null>(null);
  const queueLoading = ref(true);
  const queueError = ref('');
  const accessDenied = ref(false);
  const selectedCase = ref<string>();
  const detail = shallowRef<CaseDetail>();
  const detailLoading = ref(false);
  const detailError = ref('');
  const reportsLoading = ref(false);
  const reportsError = ref('');
  const pendingCommand = shallowRef<Command>();
  const submitting = ref(false);
  const notice = shallowRef<Notice>();
  let queueRequest: AbortController | undefined;
  let detailRequest: AbortController | undefined;
  let decisionRequest: AbortController | undefined;
  let accessRequest: AbortController | undefined;

  function closeCase() {
    detailRequest?.abort();
    decisionRequest?.abort();
    accessRequest?.abort();
    selectedCase.value = undefined;
    detail.value = undefined;
    detailError.value = '';
    detailLoading.value = false;
    reportsError.value = '';
    reportsLoading.value = false;
    pendingCommand.value = undefined;
    submitting.value = false;
    notice.value = undefined;
  }

  function suspend() {
    closeCase();
    queueRequest?.abort();
    items.value = [];
    queueCursor.value = null;
    queueLoading.value = true;
    queueError.value = '';
    accessDenied.value = false;
  }

  function clearAccess() {
    suspend();
    queueLoading.value = false;
    accessDenied.value = true;
  }

  watch(() => browserSession?.profile.value?.id, (next, previous) => {
    if (previous && next !== previous) {
      clearAccess();
    }
  }, { flush: 'sync' });

  async function loadQueue(cursor?: string) {
    queueRequest?.abort();
    const request = new AbortController();
    queueRequest = request;
    queueLoading.value = true;
    queueError.value = '';
    if (!cursor) {
      items.value = [];
      queueCursor.value = null;
    }
    try {
      const result = await caseApi.list({ state: state.value, priority: priority.value, cursor }, request.signal);
      request.signal.throwIfAborted();
      const existing = new Set(items.value.map(item => item.case_id));
      items.value = [...items.value, ...result.items.filter(item => !existing.has(item.case_id))];
      queueCursor.value = result.next_cursor;
      accessDenied.value = false;
      return true;
    }
    catch (error) {
      if (!request.signal.aborted) {
        const status = statusOf(error);
        if (status === 401 || status === 403 || status === 404) {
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

  function setFilters(nextState: CaseState | undefined, nextPriority: boolean | undefined) {
    if (submitting.value || (state.value === nextState && priority.value === nextPriority)) {
      return;
    }
    state.value = nextState;
    priority.value = nextPriority;
    closeCase();
    return loadQueue();
  }

  async function readCase(id: string, cursor?: string) {
    detailRequest?.abort();
    const request = new AbortController();
    detailRequest = request;
    const previous = detail.value;
    if (cursor) {
      reportsError.value = '';
      reportsLoading.value = true;
    }
    else {
      detail.value = undefined;
      detailError.value = '';
      detailLoading.value = true;
      reportsError.value = '';
    }
    try {
      const next = await caseApi.detail(id, cursor, request.signal);
      request.signal.throwIfAborted();
      if (cursor && previous && (previous.case_revision_id !== next.case_revision_id || previous.report_revision_id !== next.report_revision_id)) {
        notice.value = { tone: 'warning', text: 'Дело изменилось. Проверь обновлённые сведения.' };
        return await readCase(id);
      }
      if (cursor && previous?.materials && next.materials) {
        const seen = new Set(previous.materials.reports.map(report => report.report_id));
        next.materials.reports = [...previous.materials.reports, ...next.materials.reports.filter(report => !seen.has(report.report_id))];
      }
      detail.value = next;
    }
    catch (error) {
      if (!request.signal.aborted) {
        const status = statusOf(error);
        if (status === 401 || status === 403) {
          clearAccess();
        }
        else if (status === 404) {
          detail.value = undefined;
          detailError.value = 'Дело недоступно.';
          void loadQueue();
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

  function openCase(id: string) {
    if (submitting.value || accessDenied.value) {
      return;
    }
    closeCase();
    selectedCase.value = id;
    return readCase(id);
  }

  function loadMoreReports() {
    const id = selectedCase.value;
    const cursor = detail.value?.materials?.next_reports_cursor;
    if (id && cursor && !submitting.value && !reportsLoading.value) {
      return readCase(id, cursor);
    }
  }

  async function retryDecision() {
    const command = pendingCommand.value;
    if (!command || submitting.value) {
      return;
    }
    const request = new AbortController();
    decisionRequest = request;
    submitting.value = true;
    notice.value = undefined;
    try {
      await caseApi.decide(command.id, command.body, command.key, request.signal);
      request.signal.throwIfAborted();
      notice.value = { tone: 'success', text: 'Решение сохранено.' };
    }
    catch (error) {
      if (request.signal.aborted) {
        return;
      }
      const status = statusOf(error);
      if (status === 401 || status === 403) {
        clearAccess();
        return;
      }
      if (!status || status >= 500) {
        detail.value = undefined;
        notice.value = { tone: 'warning', text: 'Нет подтверждения от сервера. Повтори отправку решения.' };
        return;
      }
      notice.value = status === 409
        ? { tone: 'warning', text: 'Дело изменилось. Проверь обновлённые сведения и выбери решение заново.' }
        : { tone: 'danger', text: 'Решение не сохранено. Проверь доступные материалы.' };
    }
    finally {
      if (!request.signal.aborted) {
        submitting.value = false;
      }
    }

    pendingCommand.value = undefined;
    await Promise.all([readCase(command.id), loadQueue()]);
  }

  function decide(body: Decision) {
    const current = detail.value;
    if (!current || body.case_revision_id !== current.case_revision_id || pendingCommand.value || reportsLoading.value) {
      return;
    }
    pendingCommand.value = { id: current.case_id, body, key: crypto.randomUUID() };
    return retryDecision();
  }

  function refreshEvidence() {
    if (selectedCase.value) {
      notice.value = { tone: 'warning', text: 'Фото недоступно. Проверь обновлённые сведения дела.' };
      void readCase(selectedCase.value);
      void loadQueue();
    }
  }

  async function revalidateAccess() {
    if (accessDenied.value || queueLoading.value || submitting.value) {
      return;
    }
    accessRequest?.abort();
    const request = new AbortController();
    accessRequest = request;
    try {
      await caseApi.list({ limit: 1 }, request.signal);
    }
    catch (error) {
      const status = statusOf(error);
      if (!request.signal.aborted && (status === 401 || status === 403 || status === 404)) {
        clearAccess();
      }
    }
  }

  onScopeDispose(() => {
    closeCase();
    queueRequest?.abort();
  });

  return {
    accessDenied,
    clearAccess,
    closeCase,
    decide,
    detail,
    detailError,
    detailLoading,
    items,
    loadMoreReports,
    loadQueue,
    notice,
    openCase,
    pendingCommand,
    priority,
    queueCursor,
    queueError,
    queueLoading,
    readCase,
    refreshEvidence,
    reportsError,
    reportsLoading,
    revalidateAccess,
    retryDecision,
    selectedCase,
    setFilters,
    state,
    submitting,
    suspend,
  };
}
