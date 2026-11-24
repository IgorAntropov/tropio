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
    if (!signal.aborted && open.value) {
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
      if (!signal.aborted) {
        saving.value = false;
      }
    }
  }
}

async function copy() {
  const url = shareUrl.value;
  if (!url) {
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    if (open.value && url === shareUrl.value) {
      feedback.value = 'tripInvitation.manage.copied';
    }
  }
  catch {
    if (open.value && url === shareUrl.value) {
      linkInput.value?.focus();
      linkInput.value?.select();
      feedback.value = 'tripInvitation.manage.copyManually';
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
              <UiButton class="tk-button-primary" :disabled="saving" @click="copy">{{ t('tripInvitation.manage.copy') }}</UiButton>
            </div>
          </template>
          <p v-else class="tk-muted">{{ t('tripInvitation.manage.unavailable') }}</p>
          <div class="invitation-link-footer">
            <p v-if="feedback" class="tk-muted" role="status">{{ t(feedback) }}</p>
            <UiButton class="invitation-link-revoke" :disabled="saving" @click="confirming = true">{{ t('tripInvitation.manage.revoke') }}</UiButton>
          </div>
        </template>
        <template v-else>
          <p v-if="feedback" class="tk-muted" role="status">{{ t(feedback) }}</p>
          <UiButton
            v-if="state.can_create"
            class="tk-button-primary"
            :disabled="saving"
            @click="update('create')"
          >
            {{ t(feedback ? 'tripInvitation.manage.createNew' : 'tripInvitation.manage.create') }}
          </UiButton>
          <p v-else class="tk-muted">{{ t('tripInvitation.manage.closed') }}</p>
        </template>
      </template>
      <p v-if="issue" class="tk-field-error" role="alert">{{ t(issue) }}</p>
      <UiButton v-if="issue && !state && !loading && !saving" @click="load">{{ t('catalog.retry') }}</UiButton>
    </div>
  </UiDialog>
  <UiDialog v-model="confirming" layout="confirmation" :title="t('tripInvitation.manage.confirmRevoke')">
    <p>{{ t('tripInvitation.manage.revokeHint') }}</p>
    <div class="invitation-link-confirm">
      <UiButton autofocus @click="confirming = false">{{ t('tripRoster.cancel') }}</UiButton>
      <UiButton class="invitation-link-revoke" :disabled="saving" @click="update('revoke')">{{ t('tripInvitation.manage.revoke') }}</UiButton>
    </div>
  </UiDialog>
</template>

<style scoped>
.invitation-link-hint, .invitation-link-state p { margin: 0; }
.invitation-link-state { display: grid; gap: var(--tk-space-2); min-block-size: 8rem; align-content: start; justify-items: start; margin-block-start: var(--tk-space-3); }
.invitation-link-state label { font-size: var(--tk-text-sm); font-weight: 650; }
.invitation-link-skeleton { inline-size: 100%; block-size: var(--tk-target); }
.invitation-link-actions, .invitation-link-footer, .invitation-link-confirm { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-2); inline-size: 100%; }
.invitation-link-url { flex: 1 1 12rem; min-inline-size: 0; inline-size: 100%; padding-inline: var(--tk-space-3); color: var(--tk-accent); }
.invitation-link-confirm, .invitation-link-footer { justify-content: flex-end; }
.invitation-link-footer p { margin-inline-end: auto; }
.invitation-link-revoke { color: var(--tk-danger); }
@media (max-width: 36rem) {
  .invitation-link-state { min-block-size: 11.5rem; }
}
</style>
