import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue';
import {
  identityApi,
  IdentityResponseError,
} from '../../../shared/api/identity';
import type {
  IdentityDeletionPreview,
  IdentityProfile,
} from '../../../shared/api/identity';
import { poiPublicationsApi } from '../../../shared/api/poi-publications';
import {
  discardDeletionReceipt,
  readDeletionReceipt,
  storeDeletionReceipt,
  updateDeletionReceiptPhase,
} from '../../../shared/session/account-deletion-receipt';

type DeletionStep = 'closed' | 'loading' | 'confirm' | 'places' | 'refresh' | 'support' | 'error' | 'in-progress';
type PlaceSummary = { id: string; name: string; type: string };

export function useAccountDeletion(options: {
  profile: () => IdentityProfile | undefined;
  showReceipt: () => Promise<unknown> | unknown;
}) {
  const step = ref<DeletionStep>('closed');
  const preview = shallowRef<IdentityDeletionPreview>();
  const count = computed(() => preview.value?.published_place_count ?? 0);
  const busy = ref(false);
  const issue = ref<string>();
  const password = ref('');
  const validPassword = computed(() => password.value.length > 0 && [...password.value].length <= 128);
  const passwordTouched = ref(false);
  const passwordRejected = ref(false);
  const passwordError = computed(() => {
    if (passwordRejected.value) {
      return 'Пароль не подошёл. Проверь его и попробуй ещё раз.';
    }
    if (passwordTouched.value && !validPassword.value && !busy.value) {
      return password.value ? 'Пароль должен содержать не больше 128 символов.' : 'Введи текущий пароль.';
    }
  });
  const places = shallowRef<PlaceSummary[]>([]);
  const placesLoading = ref(false);
  const placesError = ref<string>();
  const placesCursor = ref<string | null>();
  const morePlaces = computed(() => Boolean(placesCursor.value));
  let previewRequest: AbortController | undefined;
  let placesRequest: AbortController | undefined;
  let disposed = false;

  watch(password, () => {
    passwordRejected.value = false;
  }, { flush: 'sync' });

  function resetPassword() {
    password.value = '';
    passwordTouched.value = false;
    passwordRejected.value = false;
  }

  function touchPassword() {
    passwordTouched.value = true;
  }

  function resetPlaces() {
    placesRequest?.abort();
    places.value = [];
    placesCursor.value = undefined;
    placesError.value = undefined;
    placesLoading.value = false;
  }

  function close() {
    if (!busy.value) {
      previewRequest?.abort();
      resetPlaces();
      resetPassword();
      step.value = 'closed';
    }
  }

  function inProgress() {
    issue.value = 'Удаление уже выполняется. Статус можно проверить на вкладке, где был отправлен запрос.';
    step.value = 'in-progress';
  }

  async function showReceipt() {
    resetPassword();
    try {
      await options.showReceipt();
      step.value = 'closed';
    }
    catch {
      inProgress();
    }
  }

  async function start() {
    const profile = options.profile();
    if (!profile || busy.value) {
      return;
    }
    previewRequest?.abort();
    resetPlaces();
    resetPassword();
    preview.value = undefined;
    issue.value = undefined;
    const saved = readDeletionReceipt();
    if (saved?.ownerId === profile.id) {
      if (saved.phase !== 'submitted') {
        await showReceipt();
        return;
      }
      preview.value = saved.preview;
      step.value = 'confirm';
      return;
    }

    const controller = new AbortController();
    previewRequest = controller;
    step.value = 'loading';
    try {
      const current = await identityApi.deletionPreview(profile.csrf_token, AbortSignal.any([
        controller.signal, AbortSignal.timeout(10_000),
      ]));
      if (!controller.signal.aborted && options.profile()?.id === profile.id) {
        preview.value = current;
        step.value = 'confirm';
      }
    }
    catch (error) {
      if (!controller.signal.aborted && options.profile()?.id === profile.id) {
        if (error instanceof IdentityResponseError && error.code === 'ACCOUNT_DELETION_SUPPORT_REQUIRED') {
          step.value = 'support';
        }
        else if (error instanceof IdentityResponseError && error.code === 'ACCOUNT_DELETION_IN_PROGRESS') {
          inProgress();
        }
        else {
          issue.value = error instanceof IdentityResponseError && error.status === 429
            ? 'Слишком много попыток. Попробуй чуть позже.'
            : 'Не удалось получить список публикаций. Попробуй ещё раз.';
          step.value = 'error';
        }
      }
    }
  }

  function refreshRequired(operationId: string, message: string) {
    discardDeletionReceipt(operationId);
    resetPassword();
    issue.value = message;
    step.value = 'refresh';
  }

  async function confirm() {
    const current = preview.value;
    const profile = options.profile();
    if (!current || !profile || step.value !== 'confirm' || !validPassword.value || passwordError.value || busy.value) {
      return;
    }
    const operationId = current.operation_id;
    const saved = readDeletionReceipt();
    const previousAttempt = saved?.ownerId === profile.id && saved.preview.operation_id === operationId ? saved : undefined;
    const key = previousAttempt?.key ?? crypto.randomUUID();
    storeDeletionReceipt({
      ownerId: profile.id,
      key,
      preview: current,
      phase: 'submitted',
    });
    issue.value = undefined;
    busy.value = true;
    try {
      const result = await identityApi.confirmDeletion({
        operation_id: operationId,
        password: password.value,
      }, profile.csrf_token, key, AbortSignal.timeout(15_000));
      if (result.operation_id === operationId) {
        updateDeletionReceiptPhase(operationId, result.state);
      }
      if (!disposed && options.profile()?.id === profile.id) {
        await showReceipt();
      }
    }
    catch (error) {
      if (disposed || options.profile()?.id !== profile.id) {
        return;
      }
      const code = error instanceof IdentityResponseError ? error.code : undefined;
      switch (code) {
        case 'INVALID_CREDENTIALS':
          if (!previousAttempt) {
            discardDeletionReceipt(operationId);
          }
          passwordRejected.value = true;
          break;
        case 'ACCOUNT_DELETION_PREVIEW_STALE':
        case 'IDEMPOTENCY_KEY_REUSED':
        case 'NOT_FOUND':
          refreshRequired(operationId, 'Истёк срок подтверждения или изменился состав публикаций. Обнови список и подтверди удаление ещё раз.');
          break;
        case 'ACCOUNT_DELETION_SUPPORT_REQUIRED':
          discardDeletionReceipt(operationId);
          resetPassword();
          step.value = 'support';
          break;
        case 'ACCOUNT_DELETION_IN_PROGRESS':
          discardDeletionReceipt(operationId);
          resetPassword();
          inProgress();
          break;
        case 'RATE_LIMITED':
          if (!previousAttempt) {
            discardDeletionReceipt(operationId);
          }
          issue.value = 'Слишком много попыток. Попробуй чуть позже.';
          break;
        case 'INVALID_REQUEST':
        case 'CSRF_REJECTED':
          if (previousAttempt) {
            await showReceipt();
          }
          else {
            refreshRequired(operationId, 'Не удалось подтвердить удаление. Обнови список и попробуй ещё раз.');
          }
          break;
        default:
          await showReceipt();
      }
    }
    finally {
      busy.value = false;
    }
  }

  async function loadMorePlaces() {
    const profile = options.profile();
    if (!profile || step.value !== 'places' || placesLoading.value || placesCursor.value === null) {
      return;
    }
    const controller = new AbortController();
    placesRequest = controller;
    placesLoading.value = true;
    placesError.value = undefined;
    try {
      const page = await poiPublicationsApi.listByAuthor(profile.id, placesCursor.value, AbortSignal.any([
        controller.signal, AbortSignal.timeout(10_000),
      ]));
      if (!controller.signal.aborted && options.profile()?.id === profile.id) {
        const shown = new Set(places.value.map(({ id }) => id));
        places.value = places.value.concat(page.items
          .filter(row => row.author_user_id === profile.id && !shown.has(row.poi_id))
          .map(row => ({ id: row.poi_id, name: row.name, type: row.category_label })));
        placesCursor.value = page.next_cursor;
      }
    }
    catch {
      if (!controller.signal.aborted && options.profile()?.id === profile.id) {
        placesError.value = 'Не удалось загрузить места. Попробуй ещё раз.';
      }
    }
    finally {
      if (placesRequest === controller) {
        placesLoading.value = false;
      }
    }
  }

  function showPlaces() {
    if (!busy.value) {
      step.value = 'places';
      if (placesCursor.value === undefined) {
        void loadMorePlaces();
      }
    }
  }

  function backToConfirmation() {
    step.value = 'confirm';
  }

  onScopeDispose(() => {
    disposed = true;
    previewRequest?.abort();
    placesRequest?.abort();
    resetPassword();
  });

  return {
    step,
    count,
    busy,
    password,
    passwordError,
    validPassword,
    issue,
    places,
    placesLoading,
    placesError,
    morePlaces,
    start,
    close,
    confirm,
    touchPassword,
    showPlaces,
    backToConfirmation,
    loadMorePlaces,
  };
}
