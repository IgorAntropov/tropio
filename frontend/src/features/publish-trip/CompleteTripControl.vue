<script setup lang="ts">
import {
  editorApi,
  EditorResponseError,
  identityApi,
} from '@fsd/shared/api';
import type { TravelDraft } from '@fsd/shared/api';
import {
  UiButton,
  UiDialog,
} from '@fsd/shared/ui/kit';

const props = defineProps<{ draft: TravelDraft; disabled?: boolean }>();
const emit = defineEmits<{ refresh: [draft: TravelDraft]; denied: [error: unknown]; busy: [busy: boolean] }>();
const { t } = useI18n();
const confirming = ref(false);
const pending = ref(false);
const issue = ref('');
let request: AbortController | undefined;
let command: { revision: string; key: string } | undefined;

async function complete() {
  if (pending.value || props.disabled || props.draft.lifecycle === 'completed') {
    return;
  }
  const { trip_id, trip_revision_id } = props.draft;
  const controller = new AbortController();
  request = controller;
  const { signal } = controller;
  pending.value = true;
  emit('busy', true);
  issue.value = '';
  try {
    const { csrf_token: csrf } = await identityApi.me(signal);
    if (command?.revision !== trip_revision_id) {
      command = { revision: trip_revision_id, key: crypto.randomUUID() };
    }
    const saved = await editorApi.completeTrip(trip_id, { trip_revision_id }, { csrf, key: command.key, signal });
    signal.throwIfAborted();
    confirming.value = false;
    emit('refresh', saved);
  }
  catch (error) {
    if (!signal.aborted) {
      if (error instanceof EditorResponseError && (error.status === 401 || error.status === 404)) {
        emit('denied', error);
      }
      else if (error instanceof EditorResponseError && error.status === 409) {
        const latest = await editorApi.getTrip(trip_id, signal).catch(() => undefined);
        if (latest && !signal.aborted) {
          emit('refresh', latest);
        }
        if (latest?.lifecycle === 'completed') {
          confirming.value = false;
        }
        else {
          issue.value = t('tripCompletion.changed');
        }
      }
      else {
        issue.value = t('tripCompletion.error');
      }
    }
  }
  finally {
    pending.value = false;
    emit('busy', false);
  }
}

onBeforeUnmount(() => request?.abort());
</script>

<template>
  <template v-if="draft.publication_id && draft.visibility === 'public'">
    <div v-if="draft.lifecycle === 'planned' || draft.lifecycle === 'in_progress' || draft.lifecycle === 'completed'" class="trip-completion">
      <p v-if="draft.lifecycle === 'completed'" class="trip-completed" role="status">{{ t('tripCompletion.done') }}</p>
      <UiButton
        v-else
        :disabled="disabled"
        @click="issue = ''; confirming = true"
      >{{ t('tripCompletion.action') }}</UiButton>
    </div>
    <UiDialog
      v-model="confirming"
      layout="confirmation"
      :persistent="pending"
      :title="t('tripCompletion.title')"
    >
      <p>{{ t('tripCompletion.hint') }}</p>
      <p v-if="issue" class="trip-completion-error" role="alert">{{ issue }}</p>
      <div class="trip-completion-actions">
        <UiButton :disabled="pending" @click="confirming = false">{{ t('tripCompletion.cancel') }}</UiButton>
        <UiButton :loading="pending" variant="primary" @click="complete">{{ t('tripCompletion.confirm') }}</UiButton>
      </div>
    </UiDialog>
  </template>
</template>

<style scoped>
.trip-completion { margin-block-start: var(--tk-space-1); padding-block-start: var(--tk-space-2); border-block-start: 1px solid var(--tk-line); }
.trip-completion-actions { display: flex; flex-wrap: wrap; gap: var(--tk-space-2); }
.trip-completion-error { color: var(--tk-danger); }
.trip-completed { color: var(--tk-muted); font-size: var(--tk-text-sm); }
</style>
