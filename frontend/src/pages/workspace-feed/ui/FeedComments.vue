<script setup lang="ts">
import {
  PhCheck,
  PhPaperPlaneTilt,
  PhX,
} from '@phosphor-icons/vue';
import {
  feedApi,
  IdentityResponseError,
} from '@fsd/shared/api';
import type {
  FeedComment,
  FeedEntryKind,
} from '@fsd/shared/api';
import {
  UiButton,
  UiDialog,
  UiSkeleton,
  UiTextField,
} from '@fsd/shared/ui/kit';
import {
  feedCommentThreads,
  removeFeedComment,
} from '../model/comment-threads';
import FeedCommentRow from './FeedCommentRow.vue';

const props = defineProps<{ kind: FeedEntryKind; entryId: string; viewerId: string; returnTo: string }>();
const emit = defineEmits<{ countChange: [delta: number] }>();
const { t } = useI18n();
const draft = ref('');
const items = ref<FeedComment[]>([]);
const cursor = ref<string>();
const listIssue = ref(false);
const actionIssue = ref('');
const loading = ref(true);
const sending = ref(false);
const deleting = ref(false);
const deleteOpen = ref(false);
const deleteIssue = ref(false);
const deleteTarget = ref<FeedComment>();
const likePending = reactive(new Set<string>());
const replyTo = ref<FeedComment>();
const editTarget = ref<FeedComment>();
const editText = ref('');
const value = computed({
  get: () => editTarget.value ? editText.value : draft.value,
  set(text) {
    if (editTarget.value) {
      editText.value = text;
    }
    else {
      draft.value = text;
    }
  },
});
const canSubmit = computed(() => Boolean(value.value.trim()) && (!editTarget.value || value.value.trim() !== editTarget.value.text));
const fieldLabel = computed(() => t(editTarget.value ? 'workspace.feed.comments.editText' : replyTo.value ? 'workspace.feed.comments.writeReply' : 'workspace.feed.comments.write'));
const inactive = computed(() => sending.value || deleting.value);
const composer = useTemplateRef<HTMLFormElement>('composer');
let read: AbortController | undefined;
let command: { signature: string; key: string } | undefined;
let deleted = false;
const threads = computed(() => feedCommentThreads(items.value));
const authors = computed(() => new Map(items.value.map(comment => [comment.id, comment.author.display_name])));

function mention(comment: FeedComment) {
  return comment.reply_to_author?.display_name ?? (comment.reply_to_id ? authors.value.get(comment.reply_to_id) : undefined);
}

async function load(next?: string) {
  read?.abort();
  const controller = new AbortController();
  read = controller;
  loading.value = true;
  listIssue.value = false;
  try {
    const result = await feedApi.listComments(props.kind, props.entryId, next, controller.signal);
    controller.signal.throwIfAborted();
    const merged = new Map(result.items.map(comment => [comment.id, comment]));
    if (next) {
      for (const comment of items.value) {
        merged.delete(comment.id);
      }
    }
    items.value = next ? [...items.value, ...merged.values()] : [...merged.values()];
    cursor.value = result.next_cursor ?? undefined;
  }
  catch {
    if (!controller.signal.aborted) {
      listIssue.value = true;
    }
  }
  finally {
    if (!controller.signal.aborted) {
      loading.value = false;
    }
  }
}

async function like(comment: FeedComment) {
  if (likePending.has(comment.id)) {
    return;
  }
  likePending.add(comment.id);
  actionIssue.value = '';
  try {
    Object.assign(comment, await feedApi.setCommentLike(props.kind, props.entryId, comment.id, !comment.liked));
  }
  catch {
    actionIssue.value = 'workspace.feed.reactionError';
  }
  finally {
    likePending.delete(comment.id);
  }
}

async function focusComposer(preventScroll = false) {
  await nextTick();
  composer.value?.querySelector('input')?.focus({ preventScroll });
}

function reply(comment: FeedComment | undefined) {
  if (!inactive.value) {
    editTarget.value = undefined;
    replyTo.value = comment;
    void focusComposer();
  }
}

function edit(comment: FeedComment | undefined) {
  if (!inactive.value) {
    editTarget.value = comment;
    editText.value = comment?.text ?? '';
    actionIssue.value = '';
    void focusComposer();
  }
}

function askToDelete(comment: FeedComment) {
  deleteTarget.value = comment;
  deleteIssue.value = false;
  deleteOpen.value = true;
}

async function remove() {
  const id = deleteTarget.value?.id;
  if (!id || inactive.value) {
    return;
  }
  deleting.value = true;
  deleteIssue.value = false;
  try {
    await feedApi.deleteComment(props.kind, props.entryId, id);
  }
  catch (error) {
    if (!(error instanceof IdentityResponseError && error.status === 404)) {
      deleteIssue.value = true;
      return;
    }
  }
  finally {
    deleting.value = false;
  }
  read?.abort();
  loading.value = false;
  items.value = removeFeedComment(items.value, id);
  if (replyTo.value?.id === id) {
    replyTo.value = undefined;
  }
  if (editTarget.value?.id === id) {
    editTarget.value = undefined;
  }
  emit('countChange', -1);
  deleted = true;
  deleteOpen.value = false;
}

function closedDelete() {
  if (deleted) {
    deleted = false;
    void focusComposer(true);
  }
}

async function send() {
  if (!canSubmit.value || inactive.value) {
    return;
  }
  const target = editTarget.value?.id;
  const text = value.value.trim();
  const parent = replyTo.value?.id;
  sending.value = true;
  actionIssue.value = '';
  try {
    if (target) {
      const result = await feedApi.updateComment(props.kind, props.entryId, target, { text });
      items.value = items.value.map(comment => comment.id === target ? result : comment);
      editTarget.value = undefined;
    }
    else {
      const signature = JSON.stringify([text, parent]);
      if (command?.signature !== signature) {
        command = { signature, key: crypto.randomUUID() };
      }
      const comment = await feedApi.createComment(props.kind, props.entryId, { text, parent_id: parent }, command.key);
      if (!items.value.some(item => item.id === comment.id)) {
        items.value.push(comment);
        emit('countChange', 1);
      }
      draft.value = '';
      replyTo.value = undefined;
      command = undefined;
    }
  }
  catch {
    actionIssue.value = target ? 'workspace.feed.comments.editError' : 'workspace.feed.comments.sendError';
  }
  finally {
    sending.value = false;
    void focusComposer(true);
  }
}

onMounted(() => void load());
onBeforeUnmount(() => read?.abort());
</script>

<template>
  <section :aria-label="t('workspace.feed.comments.title')" class="feed-comments">
    <ul v-if="threads.length" class="feed-comment-list">
      <li v-for="{ comment, replies } in threads" :key="comment.id">
        <FeedCommentRow
          :comment="comment"
          :entry-id="entryId"
          :inactive="inactive"
          :kind="kind"
          :mention="mention(comment)"
          :pending="likePending.has(comment.id)"
          :return-to="returnTo"
          :viewer-id="viewerId"
          @edit="edit(comment)"
          @like="like(comment)"
          @remove="askToDelete(comment)"
          @reply="reply(comment)"
        />
        <ul v-if="replies.length" class="feed-comment-list feed-comment-replies">
          <li v-for="response in replies" :key="response.id">
            <FeedCommentRow
              :comment="response"
              :entry-id="entryId"
              :inactive="inactive"
              :kind="kind"
              :mention="mention(response)"
              :pending="likePending.has(response.id)"
              :return-to="returnTo"
              :viewer-id="viewerId"
              @edit="edit(response)"
              @like="like(response)"
              @remove="askToDelete(response)"
              @reply="reply(response)"
            />
          </li>
        </ul>
      </li>
    </ul>
    <div v-if="loading && !items.length" class="feed-comments-skeleton" role="status">
      <span class="tk-sr-only">{{ t('workspace.feed.comments.loading') }}</span>
      <UiSkeleton />
      <UiSkeleton />
    </div>
    <div v-if="listIssue" class="feed-comments-notice" role="status">
      <span>{{ t('workspace.feed.comments.loadError') }}</span>
      <UiButton size="sm" variant="ghost" @click="load(cursor)">{{ t('catalog.retry') }}</UiButton>
    </div>
    <UiButton
      v-else-if="cursor"
      class="feed-more-comments"
      :loading="loading"
      size="sm"
      variant="ghost"
      @click="load(cursor)"
    >
      {{ t('workspace.feed.comments.more') }}
    </UiButton>
    <form
      ref="composer"
      class="feed-comment-composer"
      novalidate
      @submit.prevent="send"
    >
      <div v-if="editTarget || replyTo" class="feed-comment-target">
        <span>{{ editTarget ? t('workspace.feed.comments.edit') : t('workspace.feed.comments.replyTo', { name: replyTo?.author.display_name }) }}</span>
        <UiButton
          :aria-label="t(editTarget ? 'workspace.feed.comments.cancelEdit' : 'workspace.feed.comments.cancelReply')"
          :disabled="inactive"
          icon-only
          size="sm"
          variant="ghost"
          @click="editTarget ? edit(undefined) : reply(undefined)"
        ><PhX aria-hidden="true" /></UiButton>
      </div>
      <UiTextField
        v-model="value"
        :disabled="inactive"
        :label="fieldLabel"
        :maxlength="500"
      />
      <UiButton
        :aria-label="t(editTarget ? 'workspace.feed.comments.saveEdit' : 'workspace.feed.comments.send')"
        class="feed-comment-send"
        :disabled="!canSubmit || loading && !items.length"
        icon-only
        :loading="sending"
        type="submit"
        :variant="canSubmit ? 'primary' : 'info'"
      ><component :is="editTarget ? PhCheck : PhPaperPlaneTilt" aria-hidden="true" /></UiButton>
      <p v-if="actionIssue" class="tk-field-error" role="alert">{{ t(actionIssue) }}</p>
    </form>
    <UiDialog
      v-model="deleteOpen"
      layout="confirmation"
      :persistent="deleting"
      :title="t('workspace.feed.comments.deleteTitle')"
      @closed="closedDelete"
    >
      <div class="feed-comment-confirm">
        <p>{{ t('workspace.feed.comments.deleteMessage') }}</p>
        <p v-if="deleteIssue" class="tk-field-error" role="alert">{{ t('workspace.feed.comments.deleteError') }}</p>
        <div class="feed-comment-confirm-actions">
          <UiButton :disabled="deleting" @click="deleteOpen = false">{{ t('workspace.feed.cancel') }}</UiButton>
          <UiButton :loading="deleting" variant="danger" @click="remove">{{ t('workspace.feed.comments.delete') }}</UiButton>
        </div>
      </div>
    </UiDialog>
  </section>
</template>

<style scoped>
.feed-comments { display: grid; gap: var(--tk-space-3); padding-block-start: var(--tk-space-3); border-block-start: 1px solid var(--tk-line); }
.feed-comment-list { display: grid; gap: var(--tk-space-3); margin: 0; padding: 0; list-style: none; }
.feed-comment-replies { padding-inline-start: var(--tk-space-2); margin-block-start: var(--tk-space-2); margin-inline-start: var(--tk-space-4); border-inline-start: 1px solid var(--tk-line); }
.feed-comments-skeleton { display: grid; gap: var(--tk-space-2); inline-size: 60%; }
.feed-comments-skeleton > :last-child { inline-size: 75%; }
.feed-comments-notice { display: flex; align-items: center; gap: var(--tk-space-2); color: var(--tk-muted); font-size: var(--tk-text-sm); }
.feed-more-comments { justify-self: start; }
.feed-comment-composer { display: grid; align-items: start; grid-template-columns: minmax(0, 1fr) auto; gap: var(--tk-space-2); }
.feed-comment-composer > .tk-field-error, .feed-comment-target { grid-column: 1 / -1; }
.feed-comment-target { display: flex; align-items: center; justify-content: space-between; gap: var(--tk-space-2); padding-inline-start: var(--tk-space-2); border-inline-start: 2px solid var(--tk-accent); color: var(--tk-muted); background: var(--tk-raised); font-size: var(--tk-text-sm); overflow-wrap: anywhere; }
.feed-comment-send { inline-size: var(--tk-text-input-height); min-block-size: var(--tk-text-input-height); }
.feed-comment-confirm { display: grid; gap: var(--tk-space-4); }
.feed-comment-confirm p { margin: 0; }
.feed-comment-confirm-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--tk-space-2); }
.feed-comment-confirm-actions > .tk-ui-button { inline-size: auto; }
</style>
