import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue';
import {
  browserSession,
  identityApi,
  IdentityResponseError,
  organizationsApi,
  readFailureStatus,
  useIdentityAction,
} from '@fsd/shared/api';
import type {
  DepartureSeriesConfirmation,
  DepartureSeriesPreview,
  DepartureSeriesResult,
  DepartureSeriesSelection,
  OrganizationDeparture,
} from '@fsd/shared/api';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';

type Attempt = {
  key: string;
  body: DepartureSeriesConfirmation;
  result?: DepartureSeriesResult;
};

const initialDates = 3;
const maxDates = 12;
const attemptPrefix = 'organization-departure-series:';
const accessStatus = (status: number) => [401, 403, 404].includes(status);
const rejectedCsrf = (error: unknown) => error instanceof IdentityResponseError && error.code === 'CSRF_REJECTED';

function attemptScope(viewer: string, source: OrganizationDeparture) {
  return `${attemptPrefix}${viewer}:${source.organization_id}:${source.template_id}:${source.id}`;
}

function storedAttempt(scope: string): Attempt | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(scope) ?? 'null') as Partial<Attempt> | null;
    if (typeof saved?.key === 'string' && typeof saved.body?.preview_token === 'string') {
      return { key: saved.key, body: saved.body };
    }
  }
  catch {
    return undefined;
  }
}

function storeAttempt(scope: string, attempt?: Attempt) {
  try {
    if (attempt) {
      sessionStorage.setItem(scope, JSON.stringify({ key: attempt.key, body: attempt.body }));
    }
    else {
      sessionStorage.removeItem(scope);
    }
  }
  catch {
    return;
  }
}

export function clearStoredAttempts(viewer: string, organization?: string, template?: string) {
  try {
    const userPrefix = attemptPrefix + [viewer, organization, template].filter(Boolean).join(':') + ':';
    for (const key of Object.keys(sessionStorage).filter(key => key.startsWith(userPrefix))) {
      sessionStorage.removeItem(key);
    }
  }
  catch {
    return;
  }
}

export function useDepartureSeries(
  source: () => OrganizationDeparture,
  open: () => boolean,
  accessLost: () => void,
  refresh: () => void,
) {
  const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
  const interval = ref('7');
  const count = ref(initialDates);
  const excluded = ref<number[]>([]);
  const preview = shallowRef<DepartureSeriesPreview>();
  const resolvedSelection = shallowRef<DepartureSeriesSelection>();
  const previewProblem = ref<number>();
  const previewLoading = ref(false);
  const stale = ref(false);
  const attempt = shallowRef<Attempt>();
  const result = computed(() => attempt.value?.result);
  const hasPending = computed(() => result.value?.items.some(item => item.status === 'pending') ?? false);
  const attempts = new Map<string, Attempt>();
  const action = useIdentityAction();
  let previewRequest: AbortController | undefined;
  let previewSession: { viewer: string; csrf: string } | undefined;

  const selection = computed<DepartureSeriesSelection>(() => ({
    interval_days: interval.value === '14' ? 14 : 7,
    count: count.value,
    excluded_offsets: excluded.value,
  }));
  const selectedCount = computed(() => preview.value?.items.filter(item => (
    item.status === 'available' && !excluded.value.includes(item.offset_days)
  )).length ?? 0);
  const canConfirm = computed(() => selectedCount.value > 0 && !previewProblem.value && resolvedSelection.value === selection.value);
  const canAddDate = computed(() => count.value < maxDates && !attempt.value);

  function remember(scope: string, active?: Attempt) {
    if (active) {
      attempts.set(scope, active);
    }
    else {
      attempts.delete(scope);
    }
    storeAttempt(scope, active);
  }

  function onAccessLost() {
    attempts.clear();
    if (member.value?.id) {
      clearStoredAttempts(member.value.id, source().organization_id, source().template_id);
    }
    accessLost();
  }

  function currentViewer(viewer?: string) {
    if (!viewer || viewer !== member.value?.id) {
      throw new IdentityResponseError(401, 'SESSION_REQUIRED');
    }
    return viewer;
  }

  async function session(signal: AbortSignal) {
    const viewer = currentViewer(member.value?.id);
    const profile = await identityApi.me(signal);
    currentViewer(profile.id === viewer ? viewer : undefined);
    return { viewer, csrf: profile.csrf_token };
  }

  async function requestPreview(settings: DepartureSeriesSelection, signal: AbortSignal, refreshSession = false): Promise<DepartureSeriesPreview> {
    const authenticated = !refreshSession && previewSession ? previewSession : await session(signal);
    signal.throwIfAborted();
    previewSession = authenticated;
    try {
      const response = await organizationsApi.previewSeries(source(), settings, { csrf: authenticated.csrf, signal });
      signal.throwIfAborted();
      currentViewer(authenticated.viewer);
      return response;
    }
    catch (error) {
      if (!signal.aborted && !refreshSession && rejectedCsrf(error)) {
        browserSession?.invalidateProfile();
        return requestPreview(settings, signal, true);
      }
      throw error;
    }
  }

  async function loadPreview() {
    previewRequest?.abort();
    if (!open() || attempt.value) {
      return;
    }

    const controller = new AbortController();
    previewRequest = controller;
    const { signal } = controller;
    const settings = selection.value;
    if (resolvedSelection.value?.interval_days !== settings.interval_days) {
      preview.value = undefined;
    }
    previewProblem.value = undefined;
    previewLoading.value = true;
    try {
      const response = await requestPreview(settings, signal);
      preview.value = response;
      resolvedSelection.value = settings;
    }
    catch (error) {
      if (!signal.aborted) {
        const status = readFailureStatus(error);
        if (accessStatus(status) && !rejectedCsrf(error)) {
          onAccessLost();
        }
        else {
          previewProblem.value = status;
          previewSession = undefined;
        }
      }
    }
    finally {
      if (previewRequest === controller) {
        previewLoading.value = false;
      }
    }
  }

  function setInterval(value: string) {
    interval.value = value;
    excluded.value = [];
  }

  function setSelected(offset: number, selected: boolean) {
    excluded.value = selected ? excluded.value.filter(value => value !== offset) : [...excluded.value, offset].sort((a, b) => a - b);
  }

  function addDate() {
    if (canAddDate.value) {
      count.value++;
    }
  }

  function reset() {
    previewSession = undefined;
    preview.value = undefined;
    resolvedSelection.value = undefined;
    previewProblem.value = undefined;
    stale.value = false;
    count.value = initialDates;
    interval.value = '7';
    excluded.value = [];
    action.reset();
    const viewer = member.value?.id;
    const scope = viewer && attemptScope(viewer, source());
    attempt.value = scope ? attempts.get(scope) ?? storedAttempt(scope) : undefined;
  }

  async function send(source: OrganizationDeparture, active: Attempt, signal: AbortSignal) {
    const { viewer, csrf } = await session(signal);
    let received: DepartureSeriesResult;
    try {
      received = await organizationsApi.confirmSeries(source, active.body, { key: active.key, csrf, signal });
    }
    catch (error) {
      signal.throwIfAborted();
      if (readFailureStatus(error) < 500) {
        throw error;
      }
      try {
        received = await organizationsApi.seriesResult(source, active.key, signal);
      }
      catch (readError) {
        if ([401, 403].includes(readFailureStatus(readError))) {
          throw readError;
        }
        throw error;
      }
    }
    currentViewer(viewer);
    return received;
  }

  async function confirm() {
    if (action.pending.value || (result.value && !hasPending.value)) {
      return;
    }
    const currentSource = source();
    const viewer = member.value?.id;
    if (!viewer) {
      onAccessLost();
      return;
    }
    const scope = attemptScope(viewer, currentSource);
    if (!attempt.value) {
      if (!canConfirm.value || !preview.value) {
        return;
      }
      attempt.value = {
        key: crypto.randomUUID(),
        body: { ...selection.value, preview_token: preview.value.preview_token },
      };
      remember(scope, attempt.value);
      stale.value = false;
    }
    const active = attempt.value;
    await action.run(signal => send(currentSource, active, signal), (received) => {
      attempt.value = { ...active, result: received };
      remember(scope, received.items.some(item => item.status === 'pending') ? attempt.value : undefined);
      refresh();
    });
    const problem = action.problem.value;
    if (rejectedCsrf(problem)) {
      browserSession?.invalidateProfile();
    }
    if (problem && accessStatus(problem.status) && !rejectedCsrf(problem)) {
      onAccessLost();
    }
    else if (problem?.code === 'TRIP_REVISION_CONFLICT') {
      attempt.value = undefined;
      remember(scope);
      stale.value = true;
      action.reset();
      refresh();
      void loadPreview();
    }
    else if (problem && problem.status < 500 && ![408, 429].includes(problem.status) && !rejectedCsrf(problem)) {
      attempt.value = undefined;
      remember(scope);
    }
  }

  watch(open, (opening) => {
    if (opening) {
      reset();
    }
    else {
      previewRequest?.abort();
    }
  }, { immediate: true, flush: 'sync' });
  watch([open, selection], () => void loadPreview(), { immediate: true });
  watch(() => member.value?.id, (_, previous) => {
    attempts.clear();
    if (previous) {
      clearStoredAttempts(previous);
    }
    previewRequest?.abort();
    if (open()) {
      accessLost();
    }
  });
  onScopeDispose(() => previewRequest?.abort());

  return {
    interval,
    excluded,
    preview,
    previewProblem,
    previewLoading,
    stale,
    attempt,
    result,
    hasPending,
    message: action.message,
    submitting: action.pending,
    selectedCount,
    canAddDate,
    canConfirm,
    addDate,
    setInterval,
    setSelected,
    loadPreview,
    confirm,
  };
}
