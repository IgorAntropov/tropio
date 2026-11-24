<script setup lang="ts">
import {
  canRetryRead,
  editorApi,
  identityApi,
  readFailureStatus,
} from '@fsd/shared/api';
import type { TripInvitationLink } from '@fsd/shared/api';
import {
  UiButton,
  UiDialog,
  UiSkeleton,
} from '@fsd/shared/ui/kit';

const open = defineModel<boolean>({ required: true });
const props = defineProps<{ tripId: string; viewerId: string; revision: string }>();
const { t } = useI18n();
const router = useRouter();
const state = shallowRef<TripInvitationLink>();
const issue = ref('');
const feedback = ref('');
const saving = ref(false);
const loading = ref(false);
const confirming = ref(false);
const linkInput = useTemplateRef<HTMLInputElement>('linkInput');
const linkLabel = useId();
let request: AbortController | undefined;
let createKey: string | undefined;

const invitationId = computed(() => state.value?.invitation_id);
const shareUrl = computed(() => invitationId.value && state.value?.can_create && import.meta.client
  ? new URL(router.resolve('/invite/' + invitationId.value).href, window.location.origin).href
  : '');

function abort() {
  request?.abort();
  confirming.value = false;
  loading.value = false;
  saving.value = false;
}

function matches(viewerId: string) {
  if (props.viewerId !== viewerId) {
    state.value = undefined;
    open.value = false;
    window.location.reload();
    return false;
  }
  return true;
}

async function read(signal: AbortSignal) {
  const result = await editorApi.getTripInvitationLink(props.tripId, signal);
  signal.throwIfAborted();
  if (matches(result.viewer_id)) {
    state.value = result;
    if (result.invitation_id) {
      createKey = undefined;
    }
  }
}

async function load() {
  abort();
  const { signal } = request = new AbortController();
  state.value = undefined;
  issue.value = '';
  feedback.value = '';
  loading.value = true;
  try {
    await read(signal);
  }
  catch {
    if (!signal.aborted) {
      issue.value = 'tripInvitation.manage.readError';
    }
  }
  finally {
    if (!signal.aborted) {
      loading.value = false;
    }
  }
}

async function update(action: 'create' | 'revoke') {
  const target = invitationId.value;
  if (saving.value || (action === 'revoke' ? !target : target || !state.value?.can_create)) {
    return;
  }

  const { signal } = request = new AbortController();
  const clipboard = action === 'create' ? prepareClipboard() : undefined;
  saving.value = true;
  issue.value = '';
  feedback.value = '';
  confirming.value = false;
  try {
    const profile = await identityApi.me(signal);
    signal.throwIfAborted();
    if (!matches(profile.id)) {
      return;
    }
    const options = { csrf: profile.csrf_token, signal };
    if (action === 'revoke' && target) {
      await editorApi.revokeTripInvitationLink(props.tripId, target, options);
      signal.throwIfAborted();
      feedback.value = 'tripInvitation.manage.revoked';
    }
    else {
      createKey ??= crypto.randomUUID();
      const result = await editorApi.createTripInvitationLink(props.tripId, { ...options, key: createKey });
      signal.throwIfAborted();
      if (!matches(result.viewer_id)) {
        return;
      }
      state.value = result;
      createKey = undefined;
    }
  }
  catch (error) {
    if (!signal.aborted) {
      if (action === 'create' && !canRetryRead(readFailureStatus(error))) {
        createKey = undefined;
      }
      issue.value = `tripInvitation.manage.${action}Error`;
    }
  }
  finally {
    if (!signal.aborted && open.value && (action === 'revoke' || issue.value)) {
      try {
        await read(signal);
        if (!signal.aborted && (action === 'create' ? invitationId.value : invitationId.value !== target)) {
          issue.value = '';
          if (action === 'revoke') {
            feedback.value = 'tripInvitation.manage.revoked';
          }
        }
      }
      catch {
        if (!signal.aborted) {
          state.value = undefined;
          issue.value ||= 'tripInvitation.manage.readError';
        }
      }
    }
    if (!signal.aborted) {
      saving.value = false;
    }
    const url = !signal.aborted && open.value ? shareUrl.value : '';
    clipboard?.finish(url);
    if (action === 'create' && url) {
      await copy(clipboard?.written);
    }
  }
}

function prepareClipboard() {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    return;
  }
  const data = Promise.withResolvers<Blob>();
  void data.promise.catch(() => {});
  let written: Promise<boolean>;
  try {
    written = navigator.clipboard.write([new ClipboardItem({ 'text/plain': data.promise })])
      .then(() => true, () => false);
  }
  catch {
    return;
  }
  return {
    written,
    finish(url: string) {
      if (url) {
        data.resolve(new Blob([url], { type: 'text/plain' }));
      }
      else {
        data.reject(new DOMException('Invitation unavailable', 'AbortError'));
      }
    },
  };
}

async function copy(written?: Promise<boolean>) {
  const url = shareUrl.value;
  const current = request;
  if (!url) {
    return;
  }
  try {
    if (!written || !await written) {
      if (current !== request || current?.signal.aborted || !open.value || url !== shareUrl.value) {
        return;
      }
      await navigator.clipboard.writeText(url);
    }
    if (current === request && !current?.signal.aborted && open.value && url === shareUrl.value) {
      feedback.value = 'tripInvitation.manage.copied';
    }
  }
  catch {
    if (current === request && !current?.signal.aborted && open.value && url === shareUrl.value) {
      feedback.value = 'tripInvitation.manage.copyManually';
      await nextTick();
      linkInput.value?.focus();
      linkInput.value?.select();
    }
  }
}

watch(open, (visible) => {
  if (visible) {
    void load();
  }
  else {
    abort();
    state.value = undefined;
  }
});
watch(() => [props.tripId, props.viewerId], () => {
  createKey = undefined;
  open.value = false;
  abort();
  state.value = undefined;
});
watch(() => props.revision, () => {
  if (open.value) {
    void load();
  }
});
onBeforeUnmount(abort);
</script>

<template>
  <UiDialog v-model="open" :persistent="saving" :title="t('tripInvitation.manage.title')">
    <p class="tk-muted invitation-link-hint">{{ t('tripInvitation.manage.hint') }}</p>
    <div :aria-busy="loading || saving" class="invitation-link-state">
      <UiSkeleton
        v-if="loading"
        :aria-label="t('tripInvitation.loading')"
        class="invitation-link-skeleton"
        role="status"
      />
      <template v-else-if="state">
        <template v-if="invitationId">
          <template v-if="state.can_create">
            <label :for="linkLabel">{{ t('tripInvitation.manage.field') }}</label>
            <div class="invitation-link-actions">
              <input
                :id="linkLabel"
                ref="linkInput"
                class="tk-input invitation-link-url"
                readonly
                :value="shareUrl"
              >
              <UiButton :disabled="saving" variant="primary" @click="copy()">{{ t('tripInvitation.manage.copy') }}</UiButton>
              <UiButton
                class="invitation-link-revoke"
                :disabled="saving"
                variant="danger"
                @click="confirming = true"
              >{{ t('tripInvitation.manage.revoke') }}</UiButton>
            </div>
          </template>
          <template v-else>
            <p class="tk-muted">{{ t('tripInvitation.manage.unavailable') }}</p>
            <UiButton :disabled="saving" variant="danger" @click="confirming = true">{{ t('tripInvitation.manage.revoke') }}</UiButton>
          </template>
        </template>
        <template v-else>
          <UiButton
            v-if="state.can_create"
            :loading="saving"
            variant="primary"
            @click="update('create')"
          >
            {{ t(feedback ? 'tripInvitation.manage.createNew' : 'tripInvitation.manage.create') }}
          </UiButton>
          <p v-else class="tk-muted">{{ t('tripInvitation.manage.closed') }}</p>
        </template>
      </template>
      <p v-if="issue" class="tk-field-error" role="alert">{{ t(issue) }}</p>
      <UiButton v-if="issue && !state && !loading && !saving" @click="load">{{ t('catalog.retry') }}</UiButton>
      <p class="tk-muted invitation-link-feedback" role="status">{{ feedback ? t(feedback) : '' }}</p>
    </div>
  </UiDialog>
  <UiDialog v-model="confirming" layout="confirmation" :title="t('tripInvitation.manage.confirmRevoke')">
    <p>{{ t('tripInvitation.manage.revokeHint') }}</p>
    <div class="invitation-link-confirm">
      <UiButton autofocus @click="confirming = false">{{ t('tripRoster.cancel') }}</UiButton>
      <UiButton :disabled="saving" variant="danger" @click="update('revoke')">{{ t('tripInvitation.manage.revoke') }}</UiButton>
    </div>
  </UiDialog>
</template>

<style scoped>
.invitation-link-hint, .invitation-link-state p { margin: 0; }
.invitation-link-state { display: grid; gap: var(--tk-space-2); min-block-size: 9rem; align-content: start; margin-block-start: var(--tk-space-3); }
.invitation-link-state label { font-size: var(--tk-text-sm); font-weight: 650; }
.invitation-link-skeleton { inline-size: 100%; block-size: var(--tk-target); }
.invitation-link-actions { display: grid; grid-template-columns: minmax(0, 1fr) max-content; gap: var(--tk-space-2); }
.invitation-link-url { min-inline-size: 0; block-size: var(--tk-button-height-md); padding-inline: var(--tk-space-3); color: var(--tk-accent); }
.invitation-link-revoke { grid-column: 2; }
.invitation-link-confirm { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--tk-space-2); }
.invitation-link-feedback { font-size: var(--tk-text-sm); }
@media (max-width: 36rem) {
  .invitation-link-state { min-block-size: 12.5rem; }
  .invitation-link-actions { grid-template-columns: minmax(0, 1fr); }
  .invitation-link-revoke { grid-column: auto; }
}
</style>
