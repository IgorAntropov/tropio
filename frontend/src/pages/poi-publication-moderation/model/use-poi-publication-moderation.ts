import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
} from 'vue';
import {
  canRetryRead,
  readFailureStatus,
} from '@fsd/shared/api/read-failure';
import { poiPublicationsApi } from '@fsd/shared/api/poi-publications';
import type {
  DecidePoiPublication,
  PoiPublication,
} from '@fsd/shared/api/poi-publications';

type Decision = 'approved' | 'rejected';
type Command = {
  poiId: string;
  body: DecidePoiPublication;
  key: string;
};
type Feedback = { tone: 'success' | 'warning' | 'danger'; text: string };

function accessProblem(status: number) {
  return status === 401 || status === 403 || status === 404;
}

export function usePoiPublicationModeration() {
  const items = shallowRef<PoiPublication[]>([]);
  const cursor = ref<string | null>(null);
  const loadingQueue = ref(true);
  const queueError = ref(false);
  const accessDenied = ref(false);
  const selected = ref<string>();
  const detail = shallowRef<PoiPublication>();
  const loadingDetail = ref(false);
  const detailError = ref(false);
  const feedback = shallowRef<Feedback>();
  const submitting = ref(false);
  const pending = shallowRef<Command>();
  const canRetry = computed(() => Boolean(pending.value) && !submitting.value);
  let queueRequest: AbortController | undefined;
  let detailRequest: AbortController | undefined;
  let commandRequest: AbortController | undefined;

  function close() {
    detailRequest?.abort();
    commandRequest?.abort();
    selected.value = undefined;
    detail.value = undefined;
    loadingDetail.value = false;
    detailError.value = false;
    pending.value = undefined;
    submitting.value = false;
    feedback.value = undefined;
  }

  function deny() {
    queueRequest?.abort();
    loadingQueue.value = false;
    queueError.value = false;
    items.value = [];
    cursor.value = null;
    close();
    accessDenied.value = true;
  }

  function suspend() {
    queueRequest?.abort();
    items.value = [];
    cursor.value = null;
    loadingQueue.value = true;
    accessDenied.value = false;
    close();
  }

  async function loadQueue(after?: string) {
    queueRequest?.abort();
    const request = new AbortController();
    queueRequest = request;
    loadingQueue.value = true;
    queueError.value = false;
    if (!after) {
      items.value = [];
      cursor.value = null;
    }
    try {
      const page = await poiPublicationsApi.list('moderation', after, request.signal);
      if (!request.signal.aborted) {
        const known = new Set(items.value.map(item => item.poi_id));
        items.value = [...items.value, ...page.items.filter(item => !known.has(item.poi_id))];
        cursor.value = page.next_cursor;
        accessDenied.value = false;
      }
    }
    catch (error) {
      if (!request.signal.aborted) {
        if (accessProblem(readFailureStatus(error))) {
          deny();
        }
        else {
          queueError.value = true;
        }
      }
    }
    finally {
      if (!request.signal.aborted) {
        loadingQueue.value = false;
      }
    }
  }

  async function gone() {
    close();
    await loadQueue();
    if (!selected.value && !accessDenied.value) {
      feedback.value = { tone: 'warning', text: 'Заявка больше недоступна для проверки.' };
    }
  }

  async function readDetail(id: string) {
    detailRequest?.abort();
    const request = new AbortController();
    detailRequest = request;
    loadingDetail.value = true;
    detailError.value = false;
    detail.value = undefined;
    try {
      const current = await poiPublicationsApi.get(id, 'moderation', request.signal);
      if (!request.signal.aborted) {
        if (current.state === 'pending') {
          detail.value = current;
        }
        else {
          await gone();
        }
      }
    }
    catch (error) {
      if (!request.signal.aborted) {
        if (accessProblem(readFailureStatus(error))) {
          await gone();
        }
        else {
          detailError.value = true;
        }
      }
    }
    finally {
      if (!request.signal.aborted) {
        loadingDetail.value = false;
      }
    }
  }

  function open(id: string) {
    if (submitting.value || accessDenied.value) {
      return;
    }
    close();
    selected.value = id;
    return readDetail(id);
  }

  async function retryDecision() {
    const command = pending.value;
    if (!command || submitting.value) {
      return;
    }
    const request = new AbortController();
    commandRequest = request;
    submitting.value = true;
    feedback.value = undefined;
    try {
      await poiPublicationsApi.decide(command.poiId, command.body, command.key, request.signal);
      if (request.signal.aborted) {
        return;
      }
      close();
      feedback.value = {
        tone: 'success',
        text: command.body.decision === 'approved' ? 'Место опубликовано' : 'Заявка отклонена',
      };
      await loadQueue();
    }
    catch (error) {
      if (request.signal.aborted) {
        return;
      }
      const status = readFailureStatus(error);
      if (accessProblem(status)) {
        await gone();
      }
      else if (canRetryRead(status)) {
        feedback.value = { tone: 'warning', text: 'Ответ не получен. Повтори отправку решения.' };
      }
      else {
        pending.value = undefined;
        feedback.value = status === 409
          ? { tone: 'warning', text: 'Заявка изменилась. Проверь актуальные данные.' }
          : { tone: 'danger', text: 'Не удалось сохранить решение. Повтори проверку заявки.' };
        await readDetail(command.poiId);
      }
    }
    finally {
      if (!request.signal.aborted) {
        submitting.value = false;
      }
    }
  }

  function decide(decision: Decision, input = '', corrected: readonly string[] = []) {
    const revision = detail.value?.workflow_revision_id;
    const id = selected.value;
    const reason = input.trim();
    if (!revision || !id || pending.value || (decision === 'rejected' && (!reason || [...reason].length > 1000))) {
      return;
    }
    const resolve = decision === 'approved' && corrected.length
      ? (detail.value?.report_corrections ?? []).filter(item => corrected.includes(item.case_id))
          .map(({ case_id, case_revision_id }) => ({ case_id, case_revision_id }))
      : [];
    if (decision === 'approved' && (resolve.length !== corrected.length || resolve.length > 20)) {
      return;
    }
    pending.value = {
      poiId: id,
      body: {
        workflow_revision_id: revision,
        decision,
        ...(decision === 'rejected' ? { reason } : {}),
        ...(resolve.length ? { resolve_report_cases: resolve } : {}),
      },
      key: crypto.randomUUID(),
    };
    return retryDecision();
  }

  onScopeDispose(() => {
    queueRequest?.abort();
    detailRequest?.abort();
    commandRequest?.abort();
  });

  return {
    accessDenied,
    canRetry,
    close,
    cursor,
    decide,
    detail,
    detailError,
    feedback,
    items,
    loadingDetail,
    loadingQueue,
    loadQueue,
    open,
    queueError,
    retryDecision,
    selected,
    submitting,
    suspend,
  };
}
