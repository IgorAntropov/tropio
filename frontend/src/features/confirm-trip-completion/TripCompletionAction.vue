<script setup lang="ts">
import { useAccountSessionRecovery } from '@fsd/entities/traveler';
import {
  editorApi,
  EditorResponseError,
  identityApi,
  isResourceId,
} from '@fsd/shared/api';
import type { TripCompletion } from '@fsd/shared/api';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import {
  UiButton,
  UiDialog,
  UiSkeleton,
} from '@fsd/shared/ui/kit';

const props = defineProps<{ tripId: string }>();
const { t } = useI18n();
const recover = useAccountSessionRecovery();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const state = ref<TripCompletion['state']>();
const open = ref(false);
const reading = ref(false);
const saving = ref(false);
const issue = ref(false);
const confirmed = useTemplateRef<HTMLElement>('confirmed');
let readRequest: AbortController | undefined;
let writeRequest: AbortController | undefined;

async function read() {
  const viewer = member.value?.id;
  if (!viewer || !isResourceId(props.tripId)) {
    return;
  }
  readRequest?.abort();
  const controller = new AbortController();
  readRequest = controller;
  reading.value = true;
  issue.value = false;
  try {
    const result = await editorApi.tripCompletion(props.tripId, controller.signal);
    controller.signal.throwIfAborted();
    if (result.viewer_id !== viewer) {
      recover();
      return;
    }
    state.value = result.state;
  }
  catch (error) {
    if (!controller.signal.aborted) {
      if (error instanceof EditorResponseError && error.status === 401) {
        recover();
      }
      else {
        issue.value = true;
      }
    }
  }
  finally {
    if (readRequest === controller) {
      reading.value = false;
    }
  }
}

async function confirm() {
  const viewer = member.value?.id;
  if (!viewer || saving.value || state.value !== 'ready') {
    return;
  }
  const controller = new AbortController();
  writeRequest = controller;
  const { signal } = controller;
  const tripId = props.tripId;
  saving.value = true;
  issue.value = false;
  try {
    const profile = await identityApi.me(signal);
    signal.throwIfAborted();
    if (profile.id !== viewer) {
      recover();
      return;
    }
    const result = await editorApi.confirmTripCompletion(tripId, { csrf: profile.csrf_token, signal });
    signal.throwIfAborted();
    if (result.viewer_id !== viewer) {
      recover();
      return;
    }
    state.value = result.state;
    open.value = false;
  }
  catch (error) {
    if (!signal.aborted) {
      if (error instanceof EditorResponseError && error.status === 401) {
        recover();
      }
      else if (error instanceof EditorResponseError && error.status === 404) {
        state.value = 'unavailable';
        open.value = false;
        issue.value = true;
      }
      else {
        issue.value = true;
      }
    }
  }
  finally {
    if (writeRequest === controller) {
      saving.value = false;
    }
  }
}

function reset() {
  readRequest?.abort();
  readRequest = undefined;
  writeRequest?.abort();
  writeRequest = undefined;
  reading.value = false;
  saving.value = false;
  open.value = false;
  issue.value = false;
  state.value = undefined;
}

onMounted(() => watch([() => props.tripId, () => member.value?.id], () => {
  reset();
  void read();
}, { immediate: true }));
onBeforeUnmount(() => {
  readRequest?.abort();
  writeRequest?.abort();
});
</script>

<template>
  <div v-if="reading || state === 'ready' || state === 'confirmed' || issue" class="trip-personal-completion">
    <UiSkeleton v-if="reading" class="trip-personal-completion-skeleton" />
    <UiButton v-else-if="state === 'ready'" @click="issue = false; open = true">{{ t('tripCompletion.confirmPersonal') }}</UiButton>
    <p
      v-else-if="state === 'confirmed'"
      ref="confirmed"
      role="status"
      tabindex="-1"
    >{{ t('tripCompletion.personalConfirmed') }}</p>
    <div v-if="issue && !open" role="alert">
      <p>{{ t('tripCompletion.personalError') }}</p>
      <UiButton v-if="state !== 'unavailable'" size="sm" @click="read">{{ t('catalog.retry') }}</UiButton>
    </div>
    <UiDialog
      v-model="open"
      layout="confirmation"
      :persistent="saving"
      :title="t('tripCompletion.personalTitle')"
    >
      <p>{{ t('tripCompletion.personalHint') }}</p>
      <p v-if="issue" class="tk-field-error" role="alert">{{ t('tripCompletion.personalError') }}</p>
      <div class="trip-personal-completion-actions">
        <UiButton :disabled="saving" @click="open = false">{{ t('tripCompletion.cancel') }}</UiButton>
        <UiButton :loading="saving" variant="primary" @click="confirm">{{ t('tripCompletion.confirmPersonal') }}</UiButton>
      </div>
    </UiDialog>
  </div>
</template>

<style scoped>
.trip-personal-completion { display: grid; gap: var(--tk-space-2); min-inline-size: 0; }
.trip-personal-completion p { margin: 0; color: var(--tk-muted); font-size: var(--tk-text-sm); }
.trip-personal-completion > div[role="alert"] { color: var(--tk-danger); }
.trip-personal-completion-skeleton { inline-size: min(15rem, 60vw); block-size: var(--tk-target); }
.trip-personal-completion-actions { display: flex; flex-wrap: wrap; gap: var(--tk-space-2); }
</style>
