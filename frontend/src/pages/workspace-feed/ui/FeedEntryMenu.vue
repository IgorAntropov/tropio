<script setup lang="ts">
import {
  PhDotsThree,
  PhFlag,
  PhPencilSimple,
  PhTrash,
} from '@phosphor-icons/vue';
import { feedApi } from '@fsd/shared/api';
import type { FeedEntryKind } from '@fsd/shared/api';
import {
  UiButton,
  UiDialog,
  UiTextField,
} from '@fsd/shared/ui/kit';

const props = defineProps<{
  kind: FeedEntryKind;
  entryId: string;
  authorId: string;
  viewerId: string;
  commentId?: string;
  commentAuthor?: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ edit: []; removed: []; reported: [] }>();
const { t } = useI18n();
const own = computed(() => props.authorId === props.viewerId);
const expanded = ref(false);
const root = useTemplateRef<HTMLElement>('root');
const menu = useTemplateRef<HTMLElement>('menu');
const menuId = useId();
const confirmation = ref(false);
const reason = ref('');
const busy = ref(false);
const issue = ref(false);
const reported = ref(false);
const touched = ref(false);
const reasonMissing = computed(() => Boolean(props.commentId) && !reason.value.trim());

function focusTrigger() {
  root.value?.querySelector('button')?.focus({ preventScroll: true });
}

function close(returnFocus = false) {
  expanded.value = false;
  if (returnFocus) {
    focusTrigger();
  }
}

async function toggle(event: MouseEvent) {
  if (expanded.value) {
    close();
    return;
  }
  expanded.value = true;
  if (event.detail === 0) {
    await nextTick();
    menu.value?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }
}

function navigate(event: KeyboardEvent, direction: number) {
  const buttons = Array.from(menu.value?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []);
  if (buttons.length) {
    const current = buttons.indexOf(event.target as HTMLElement);
    buttons[(Math.max(current, 0) + direction + buttons.length) % buttons.length]?.focus();
  }
}

watch(expanded, (open, _previous, cleanup) => {
  if (!open) {
    return;
  }
  const outside = (event: PointerEvent) => {
    if (!event.composedPath().includes(root.value!)) {
      close();
    }
  };
  const keyboard = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    }
  };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', keyboard);
  cleanup(() => {
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', keyboard);
  });
});

function focusMoved(event: FocusEvent) {
  if (event.relatedTarget instanceof HTMLElement && !root.value?.contains(event.relatedTarget)) {
    close();
  }
}

function confirm() {
  close(true);
  reason.value = '';
  touched.value = false;
  issue.value = false;
  confirmation.value = true;
}

async function submit() {
  if (busy.value || reasonMissing.value) {
    return;
  }
  busy.value = true;
  issue.value = false;
  try {
    if (own.value) {
      await feedApi.deletePost(props.entryId);
      emit('removed');
    }
    else {
      const input = { reason: reason.value.trim() };
      if (props.commentId) {
        await feedApi.reportComment(props.kind, props.entryId, props.commentId, input);
      }
      else {
        await feedApi.report(props.kind, props.entryId, input);
      }
      reported.value = true;
      emit('reported');
    }
    confirmation.value = false;
  }
  catch {
    issue.value = true;
  }
  finally {
    busy.value = false;
  }
}
</script>

<template>
  <div ref="root" class="entry-menu" @focusout="focusMoved">
    <UiButton
      :aria-controls="expanded ? menuId : undefined"
      :aria-expanded="expanded"
      aria-haspopup="menu"
      :aria-label="commentId ? t('workspace.feed.comments.actions', { name: commentAuthor }) : t('workspace.feed.actions.label')"
      class="entry-trigger"
      :disabled="disabled"
      icon-only
      variant="ghost"
      @click="toggle"
    ><PhDotsThree aria-hidden="true" weight="bold" /></UiButton>
    <div
      v-if="expanded"
      :id="menuId"
      ref="menu"
      class="entry-options"
      role="menu"
      @keydown.down.prevent="navigate($event, 1)"
      @keydown.up.prevent="navigate($event, -1)"
    >
      <template v-if="own">
        <UiButton role="menuitem" variant="ghost" @click="close(true); emit('edit')">
          <template #leading><PhPencilSimple aria-hidden="true" /></template>
          {{ t('workspace.feed.actions.edit') }}
        </UiButton>
        <UiButton
          class="entry-remove"
          role="menuitem"
          variant="ghost"
          @click="confirm"
        >
          <template #leading><PhTrash aria-hidden="true" /></template>
          {{ t('workspace.feed.actions.delete') }}
        </UiButton>
      </template>
      <UiButton
        v-else
        :disabled="reported"
        role="menuitem"
        variant="ghost"
        @click="confirm"
      >
        <template #leading><PhFlag aria-hidden="true" /></template>
        {{ t(reported ? 'workspace.feed.actions.reported' : 'workspace.feed.actions.report') }}
      </UiButton>
    </div>
    <UiDialog
      v-model="confirmation"
      :layout="own ? 'confirmation' : 'compact'"
      :persistent="busy"
      :title="t(own ? 'workspace.feed.actions.deleteTitle' : commentId ? 'workspace.feed.comments.reportTitle' : 'workspace.feed.actions.reportTitle')"
      @closed="focusTrigger"
    >
      <form class="entry-confirm" novalidate @submit.prevent="submit">
        <p v-if="own">{{ t('workspace.feed.actions.deleteMessage') }}</p>
        <UiTextField
          v-else
          v-model="reason"
          :disabled="busy"
          :error="touched && reasonMissing ? t('workspace.feed.comments.reportReasonRequired') : undefined"
          :label="t('workspace.feed.actions.reason')"
          :maxlength="500"
          :required="Boolean(commentId)"
          :rows="3"
          @blur="touched = true"
        />
        <p v-if="issue" class="tk-field-error" role="alert">{{ t(own ? 'workspace.feed.actions.deleteError' : 'workspace.feed.actions.reportError') }}</p>
        <div class="entry-confirm-buttons">
          <UiButton :disabled="busy" @click="confirmation = false">{{ t('workspace.feed.cancel') }}</UiButton>
          <UiButton
            :disabled="reasonMissing"
            :loading="busy"
            type="submit"
            :variant="own ? 'danger' : 'primary'"
          >
            {{ t(own ? 'workspace.feed.actions.delete' : 'workspace.feed.actions.sendReport') }}
          </UiButton>
        </div>
      </form>
    </UiDialog>
  </div>
</template>

<style scoped>
.entry-menu { position: relative; flex: none; }
.entry-trigger { inline-size: var(--tk-target); }
.entry-options { position: absolute; z-index: 2; inset: calc(100% + var(--tk-space-1)) 0 auto auto; display: grid; min-inline-size: 11rem; padding: var(--tk-space-1); border: 1px solid var(--tk-line); border-radius: var(--tk-radius); background: var(--tk-surface); box-shadow: var(--tk-shadow); }
.entry-options .tk-ui-button { display: flex; justify-content: flex-start; padding-inline: var(--tk-space-2); }
.entry-options .entry-remove { color: var(--tk-danger); }
.entry-confirm { display: grid; gap: var(--tk-space-4); }
.entry-confirm p { margin: 0; }
.entry-confirm :deep(textarea) { resize: none; }
.entry-confirm-buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--tk-space-2); }
.entry-confirm-buttons > .tk-ui-button { inline-size: auto; }
</style>
