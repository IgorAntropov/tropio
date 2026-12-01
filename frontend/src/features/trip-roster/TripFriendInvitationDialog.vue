<script setup lang="ts">
import { canRetryRead } from '@fsd/shared/api';
import type { TripFriendInvitationCandidate } from '@fsd/shared/api';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiAvatar,
  UiButton,
  UiDialog,
  UiScrollPagination,
  UiSearchField,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import {
  canSelectForInvitation,
  useFriendInvitationDialog,
} from './use-friend-invitation-dialog';

const open = defineModel<boolean>({ required: true });
const props = defineProps<{ tripId: string; viewerId: string; title: string }>();
const emit = defineEmits<{ sessionMismatch: [] }>();
const { t } = useI18n();
const search = useTemplateRef<InstanceType<typeof UiSearchField>>('search');
const scroll = useTemplateRef<HTMLElement>('scroll');
const sendButton = useTemplateRef<InstanceType<typeof UiButton>>('send');
const revokingId = ref<string>();
const group = useId();
const state = useFriendInvitationDialog(open, props, () => emit('sessionMismatch'));
const { query, items, cursor, selectedId, loading, loadingMore, saving, issue, feedback, readIssue, canWrite, canSend } = state;

watch(open, async (shown) => {
  if (shown && window.matchMedia('(min-width: 640px) and (pointer: fine)').matches) {
    await nextTick();
    search.value?.focus({ preventScroll: true });
  }
});

function nameId(candidate: TripFriendInvitationCandidate) {
  return `${group}-${candidate.user.id}`;
}

async function submit() {
  const id = selectedId.value;
  await state.send();
  await nextTick();
  if (feedback.value === 'sent' && id) {
    document.getElementById(`${group}-revoke-${id}`)?.focus({ preventScroll: true });
  }
  else if (issue.value && canSend.value) {
    sendButton.value?.$el.focus({ preventScroll: true });
  }
}

async function revoke(candidate: TripFriendInvitationCandidate) {
  revokingId.value = candidate.user.id;
  await state.revoke(candidate);
  revokingId.value = undefined;
  await nextTick();
  if (open.value && feedback.value === 'revoked') {
    const control = document.getElementById(`${nameId(candidate)}-choice`) ?? scroll.value;
    control?.focus({ preventScroll: true });
  }
  else if (open.value && issue.value) {
    document.getElementById(`${group}-revoke-${candidate.user.id}`)?.focus({ preventScroll: true });
  }
}
</script>

<template>
  <UiDialog
    v-model="open"
    class="friend-invitation-dialog"
    :persistent="saving"
    :subtitle="title"
    :title="t('tripFriendInvitation.manage.title')"
  >
    <UiSearchField
      ref="search"
      v-model="query"
      :disabled="saving"
      :label="t('tripFriendInvitation.manage.search')"
      :maxlength="100"
      @confirm="state.load()"
    />
    <div ref="scroll" class="friend-invitation-scroll" tabindex="-1">
      <div
        v-if="loading && !items.length"
        :aria-label="t('tripFriendInvitation.manage.loading')"
        class="friend-invitation-loading"
        role="status"
      >
        <div
          v-for="i in 5"
          :key="i"
          aria-hidden="true"
          class="friend-invitation-row"
        >
          <UiSkeleton class="friend-invitation-avatar" />
          <UiSkeleton class="friend-invitation-name-placeholder" />
        </div>
      </div>
      <UiEmptyState
        v-else-if="!items.length && !readIssue"
        :description="t(query.trim() ? 'tripFriendInvitation.manage.noResults' : 'tripFriendInvitation.manage.empty')"
        :illustration="query.trim() ? 'search' : 'people'"
        size="compact"
      />
      <ul v-else-if="items.length" class="friend-invitation-list">
        <li v-for="candidate in items" :key="candidate.user.id">
          <component
            :is="canSelectForInvitation(candidate) ? 'label' : 'div'"
            class="friend-invitation-row"
            :class="{ 'friend-invitation-option': canSelectForInvitation(candidate) }"
          >
            <UiAvatar
              class="friend-invitation-avatar"
              :name="candidate.user.display_name"
              :presence="candidate.user.presence"
              :src="candidate.user.avatar?.url"
            />
            <div class="friend-invitation-details">
              <span :id="nameId(candidate)" class="friend-invitation-name">{{ candidate.user.display_name }}</span>
              <span v-if="candidate.status !== 'available'" :id="`${nameId(candidate)}-status`" class="tk-muted friend-invitation-status">{{ t(`tripFriendInvitation.manage.${candidate.status}`) }}</span>
            </div>
            <input
              v-if="canSelectForInvitation(candidate)"
              :id="`${nameId(candidate)}-choice`"
              :aria-describedby="candidate.status === 'declined' ? `${nameId(candidate)}-status` : undefined"
              :aria-labelledby="nameId(candidate)"
              :checked="selectedId === candidate.user.id"
              :disabled="!canWrite"
              :name="group"
              type="radio"
              @change="state.select(candidate)"
            >
            <UiButton
              v-else-if="candidate.status === 'sent' && candidate.invitation_id"
              :id="`${group}-revoke-${candidate.user.id}`"
              :aria-describedby="nameId(candidate)"
              class="friend-invitation-revoke"
              :disabled="!canWrite"
              :loading="revokingId === candidate.user.id"
              size="sm"
              variant="ghost"
              @click="revoke(candidate)"
            >{{ t('tripFriendInvitation.manage.revoke') }}</UiButton>
          </component>
        </li>
      </ul>
      <SystemErrorState
        v-if="readIssue"
        compact
        :description="t('tripFriendInvitation.manage.readHint')"
        :status-code="readIssue.status"
        :title="t('tripFriendInvitation.manage.readError')"
      >
        <UiButton v-if="canRetryRead(readIssue.status)" @click="state.load(readIssue.mode)">{{ t('catalog.retry') }}</UiButton>
      </SystemErrorState>
      <UiScrollPagination
        v-if="cursor && !readIssue"
        :cursor="cursor"
        :loading="loadingMore"
        :paused="loading || saving"
        :root="scroll"
        @more="state.load('more')"
      />
    </div>
    <div class="friend-invitation-actions">
      <p v-if="issue" class="tk-field-error friend-invitation-feedback" role="alert">{{ t(`tripFriendInvitation.manage.${issue}`) }}</p>
      <p
        v-if="feedback"
        class="tk-muted"
        :class="feedback === 'sent' ? 'tk-sr-only' : 'friend-invitation-feedback'"
        role="status"
      >{{ t(`tripFriendInvitation.manage.${feedback}`) }}</p>
      <UiButton class="friend-invitation-cancel" :disabled="saving" @click="open = false">{{ t('tripRoster.cancel') }}</UiButton>
      <UiButton
        ref="send"
        :disabled="!canSend"
        :loading="saving && !revokingId"
        variant="primary"
        @click="submit"
      >{{ t('tripFriendInvitation.manage.send') }}</UiButton>
    </div>
  </UiDialog>
</template>

<style scoped>
.friend-invitation-dialog { block-size: min(35rem, var(--tk-dialog-max-height)); overflow: hidden; }
.friend-invitation-dialog :deep(.tk-dialog-inner) { block-size: 100%; grid-template-rows: auto auto minmax(0, 1fr) auto; gap: var(--tk-space-3); padding: var(--tk-space-5); }
.friend-invitation-dialog :deep(.tk-dialog-header div) { min-inline-size: 0; overflow-wrap: anywhere; }
.friend-invitation-dialog :deep(.tk-dialog-header p) { margin-block-start: var(--tk-space-1); font-size: var(--tk-text-sm); }
.friend-invitation-dialog :deep(.tk-dialog-header button) { flex-shrink: 0; }
.friend-invitation-scroll { min-inline-size: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
.friend-invitation-list { display: grid; gap: var(--tk-space-1); margin: 0; padding: 0; list-style: none; }
.friend-invitation-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--tk-space-2); min-block-size: 3.625rem; padding: var(--tk-space-2); border: 1px solid transparent; border-radius: var(--tk-radius); }
.friend-invitation-option:has(input:not(:disabled)) { cursor: pointer; }
.friend-invitation-option:has(input:not(:disabled)):hover { background: var(--tk-raised); }
.friend-invitation-option:has(input:checked) { border-color: var(--tk-accent); background: var(--tk-raised); }
.friend-invitation-option:has(input:focus-visible) { outline: 2px solid var(--tk-focus); outline-offset: -2px; }
.friend-invitation-option input { inline-size: 1.125rem; block-size: 1.125rem; margin-inline: var(--tk-space-1); accent-color: var(--tk-accent); }
.friend-invitation-avatar { inline-size: 2.5rem; block-size: 2.5rem; border-radius: 50%; }
.friend-invitation-details { display: grid; gap: 2px; overflow-wrap: anywhere; }
.friend-invitation-name { font-weight: 650; }
.friend-invitation-status { font-size: var(--tk-text-sm); }
.friend-invitation-name-placeholder { inline-size: min(100%, 10rem); block-size: 1em; }
.friend-invitation-actions { display: flex; flex-wrap: wrap; justify-content: end; gap: var(--tk-space-2); padding-block-start: var(--tk-space-3); border-block-start: 1px solid var(--tk-line); }
.friend-invitation-actions > .tk-button { inline-size: auto; }
.friend-invitation-feedback { flex: 0 0 100%; margin: 0; }
@media (max-width: 639px) {
  .friend-invitation-dialog { block-size: 100dvh; }
  .friend-invitation-dialog :deep(.tk-dialog-inner) { padding: max(var(--tk-space-4), env(safe-area-inset-top)) max(var(--tk-space-4), env(safe-area-inset-right)) max(var(--tk-space-4), env(safe-area-inset-bottom)) max(var(--tk-space-4), env(safe-area-inset-left)); }
  .friend-invitation-scroll { scrollbar-gutter: auto; }
  .friend-invitation-actions > .tk-button { inline-size: 100%; }
  .friend-invitation-actions .friend-invitation-cancel { display: none; }
  .friend-invitation-revoke { grid-column: 2 / -1; justify-self: start; }
}
</style>
