import {
  computed,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { browserSession } from '@fsd/shared/api';

type NotificationPreferenceApi<Preference> = {
  preferences: (signal: AbortSignal) => Promise<Preference>;
  update: (enabled: boolean, csrf: string, signal: AbortSignal) => Promise<Preference>;
};

export function useNotificationSetting<Preference>(
  api: NotificationPreferenceApi<Preference>,
  isEnabled: (preferences: Preference) => boolean,
  isAvailable: (preferences: Preference) => boolean = () => true,
) {
  const preferences = shallowRef<Preference>();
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
    const enabled = isEnabled(preferences.value);
    if (!isAvailable(preferences.value)) {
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
        ? await api.preferences(signal)
        : await api.update(enabled, csrf, signal);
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
    else if (preferences.value) {
      const enabled = isEnabled(preferences.value);
      if (isAvailable(preferences.value) || enabled) {
        await loadOrUpdate(!enabled);
      }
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
