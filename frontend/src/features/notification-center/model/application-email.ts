import {
  computed,
  ref,
  watch,
} from 'vue';
import {
  applicationEmailApi,
  browserSession,
} from '@fsd/shared/api';
import type { ApplicationEmailPreferences } from '@fsd/shared/api';

export function useApplicationEmailSetting() {
  const preferences = ref<ApplicationEmailPreferences>();
  const loadError = ref(false);
  const saveError = ref(false);
  const saving = ref(false);
  const session = computed(() => browserSession?.profile.value);
  const status = computed(() => {
    if (loadError.value) {
      return 'loadError';
    }
    if (!preferences.value) {
      return 'loading';
    }
    const { available, application_requests: enabled } = preferences.value;
    if (!available) {
      return enabled ? 'unavailableOn' : 'unavailable';
    }
    return enabled ? 'on' : 'off';
  });
  let request: AbortController | undefined;

  async function loadOrUpdate(enabled?: boolean) {
    const csrf = session.value?.csrf_token;
    if (!csrf || request) {
      return;
    }
    const controller = new AbortController();
    request = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
    saving.value = enabled !== undefined;
    loadError.value = false;
    saveError.value = false;
    try {
      const result = enabled === undefined
        ? await applicationEmailApi.preferences(signal)
        : await applicationEmailApi.update({ application_requests: enabled }, csrf, signal);
      signal.throwIfAborted();
      preferences.value = result;
    }
    catch {
      if (!controller.signal.aborted) {
        loadError.value = enabled === undefined;
        saveError.value = enabled !== undefined;
      }
    }
    finally {
      if (request === controller) {
        request = undefined;
        saving.value = false;
      }
    }
  }

  async function change() {
    if (loadError.value) {
      await loadOrUpdate();
    }
    else if (preferences.value && (preferences.value.available || preferences.value.application_requests)) {
      await loadOrUpdate(!preferences.value.application_requests);
    }
  }

  onMounted(() => {
    watch([() => session.value?.id, () => session.value?.csrf_token], () => {
      request?.abort();
      request = undefined;
      preferences.value = undefined;
      loadError.value = false;
      saveError.value = false;
      saving.value = false;
      void loadOrUpdate();
    }, { immediate: true, flush: 'sync' });
  });
  onBeforeUnmount(() => request?.abort());

  return {
    status,
    saveError,
    saving,
    change,
  };
}
