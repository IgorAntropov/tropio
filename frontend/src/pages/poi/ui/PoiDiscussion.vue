<script setup lang="ts">
import {
  PhChatCircle,
  PhFlag,
  PhHeart,
  PhPencilSimple,
  PhTrash,
} from '@phosphor-icons/vue';
import { browserSession } from '@fsd/shared/api';
import type { PoiDiscussionComment } from '@fsd/shared/api/poi-discussion';
import {
  workspaceConfirmedKey,
  workspaceMemberKey,
} from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiAvatar,
  UiButton,
  UiDialog,
  UiScrollPagination,
  UiSkeleton,
  UiTextField,
} from '@fsd/shared/ui/kit';
import {
  poiCommentIssue,
  poiCommentLimit,
  usePoiDiscussion,
} from '../model/use-poi-discussion';

const props = defineProps<{ poiId: string; commentId?: string }>();
const emit = defineEmits<{ unavailable: [] }>();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const confirmed = useState<boolean | null>(workspaceConfirmedKey, () => null);
const viewerId = computed(() => {
  const profile = browserSession?.profile.value;
  return profile === undefined ? (confirmed.value ? member.value?.id ?? null : null) : profile?.id ?? null;
});
const placePath = computed(() => `/pois/${props.poiId}`);
const returnPath = computed(() => props.commentId
  ? `${placePath.value}?comment=${props.commentId}#poi-discussion`
  : `${placePath.value}#poi-discussion`);
const login = computed(() => ({ path: '/login', query: { returnTo: returnPath.value } }));
const { locale } = useI18n();
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }));
const root = useTemplateRef<HTMLElement>('root');
const heading = useTemplateRef<HTMLElement>('heading');
const composer = useTemplateRef<HTMLFormElement>('composer');
const dialogForm = useTemplateRef<HTMLFormElement>('dialogForm');
const {
  focused, focusIssue, issue, items, loading, loadingMore, page, position, writeIssue, writing,
  load, loadMore, loadFocus, like, create, edit, remove, report,
} = usePoiDiscussion(() => ({ poiId: props.poiId, viewerId: viewerId.value, commentId: props.commentId }), () => emit('unavailable'));

type DialogMode = 'edit' | 'remove' | 'report';
type Attempt = { payload: string; key: string };

const draft = ref('');
const draftTouched = ref(false);
const dialogOpen = ref(false);
const dialog = shallowRef<{ mode: DialogMode; comment: PoiDiscussionComment }>();
const dialogValue = ref('');
const dialogTouched = ref(false);
const reportIds = shallowRef(new Set<string>());
const notice = ref('');
const likePending = ref(false);
let lastCreate: Attempt | undefined;
let lastReport: Attempt | undefined;
let opener: HTMLElement | undefined;

const busy = computed(() => writing.value || loading.value);
const draftIssue = computed(() => poiCommentIssue(draft.value));
const dialogIssue = computed(() => dialog.value?.mode === 'remove' ? undefined : poiCommentIssue(dialogValue.value));
const dialogTitle = computed(() => dialog.value?.mode === 'remove'
  ? 'Удалить комментарий?'
  : dialog.value?.mode === 'report' ? 'Пожаловаться на комментарий' : 'Изменить комментарий');
const writeMessage = computed(() => writeIssue.value === 'changed'
  ? 'Обсуждение изменилось. Проверь актуальные комментарии.'
  : 'Не удалось выполнить действие. Повтори попытку.');

function validation(issue: ReturnType<typeof poiCommentIssue>, reason = false) {
  if (issue === 'empty') {
    return reason ? 'Укажи причину жалобы.' : 'Введи комментарий.';
  }
  if (issue === 'long') {
    return `Умести ${reason ? 'причину' : 'комментарий'} в ${poiCommentLimit} символов.`;
  }
  if (issue === 'invalid') {
    return 'Удали недопустимые символы.';
  }
}

function retryKey(previous: Attempt | undefined, payload: string) {
  return previous?.payload === payload ? previous : { payload, key: crypto.randomUUID() };
}

function keepCommentActionTarget(event: PointerEvent) {
  if (event.button === 0 && !draftTouched.value && draftIssue.value && composer.value?.contains(document.activeElement)
    && event.target instanceof Element && event.target.closest('a, button')) {
    event.preventDefault();
  }
}

watch([() => props.poiId, viewerId, position], () => {
  draft.value = '';
  draftTouched.value = false;
  dialogOpen.value = false;
  dialog.value = undefined;
  dialogValue.value = '';
  dialogTouched.value = false;
  reportIds.value = new Set();
  notice.value = '';
  likePending.value = false;
  lastCreate = undefined;
  lastReport = undefined;
  opener = undefined;
}, { flush: 'sync' });

watch(() => focused.value?.id, (id) => {
  if (id) {
    root.value?.querySelector<HTMLElement>(`[data-scroll-anchor="${id}"]`)?.focus();
  }
}, { flush: 'post' });

async function toggleLike() {
  if (!page.value || busy.value) {
    return;
  }
  const liked = !page.value.metrics.liked;
  notice.value = '';
  likePending.value = true;
  try {
    await like(liked);
  }
  finally {
    likePending.value = false;
  }
}

async function publish() {
  if (draftIssue.value || busy.value) {
    return;
  }
  const text = draft.value.trim();
  notice.value = '';
  lastCreate = retryKey(lastCreate, text);
  if (await create(text, lastCreate.key)) {
    lastCreate = undefined;
    draft.value = '';
    draftTouched.value = false;
    notice.value = 'Комментарий опубликован.';
    await nextTick();
    heading.value?.focus({ preventScroll: true });
  }
}

async function openDialog(mode: DialogMode, comment: PoiDiscussionComment, event: MouseEvent) {
  if (busy.value) {
    return;
  }
  opener = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
  dialog.value = { mode, comment };
  dialogValue.value = mode === 'edit' ? comment.text : '';
  dialogTouched.value = false;
  writeIssue.value = undefined;
  notice.value = '';
  dialogOpen.value = true;
  await nextTick();
  if (dialogOpen.value) {
    dialogForm.value?.querySelector<HTMLElement>(mode === 'remove' ? 'button' : 'textarea')?.focus();
  }
}

function restoreFocus() {
  if (opener?.isConnected) {
    opener.focus({ preventScroll: true });
  }
  else {
    heading.value?.focus({ preventScroll: true });
  }
  opener = undefined;
  dialog.value = undefined;
  dialogValue.value = '';
  dialogTouched.value = false;
}

async function submitDialog() {
  const action = dialog.value;
  if (!action || dialogIssue.value || busy.value) {
    return;
  }
  const text = dialogValue.value.trim();
  const { id } = action.comment;
  let success: boolean;
  if (action.mode === 'report') {
    lastReport = retryKey(lastReport, JSON.stringify([id, text]));
    success = await report(id, text, lastReport.key);
  }
  else {
    success = action.mode === 'edit' ? await edit(id, text) : await remove(id);
  }
  if (!success) {
    return;
  }
  dialogOpen.value = false;
  if (action.mode === 'report') {
    reportIds.value = new Set([...reportIds.value, id]);
    lastReport = undefined;
  }
  notice.value = action.mode === 'edit'
    ? 'Комментарий обновлён.'
    : action.mode === 'remove' ? 'Комментарий удалён.' : 'Жалоба зарегистрирована.';
}
</script>

<template>
  <section
    id="poi-discussion"
    ref="root"
    aria-labelledby="poi-discussion-title"
    class="poi-discussion"
    :data-scroll-pending="loading || undefined"
  >
    <h2
      id="poi-discussion-title"
      ref="heading"
      class="tk-section-title"
      tabindex="-1"
    >Обсуждение</h2>

    <div v-if="loading && (!page || focusIssue === 'unavailable')" aria-busy="true" class="poi-discussion-loading">
      <span class="tk-sr-only" role="status">Загружаем обсуждение</span>
      <UiSkeleton />
      <UiSkeleton />
    </div>
    <p v-else-if="issue === 'unavailable'" class="tk-muted" role="status">Обсуждение недоступно.</p>
    <div v-else-if="!page" class="poi-discussion-feedback">
      <p class="tk-field-error" role="alert">Не удалось загрузить обсуждение.</p>
      <UiButton @click="load">Повторить</UiButton>
    </div>
    <template v-else>
      <div class="poi-discussion-metrics">
        <UiButton
          v-if="viewerId"
          :aria-label="`${page.metrics.liked ? 'Снять лайк' : 'Поставить лайк'}. Всего лайков ${page.metrics.likes}`"
          :aria-pressed="page.metrics.liked"
          :disabled="busy"
          :loading="likePending"
          :variant="page.metrics.liked ? 'info' : 'secondary'"
          @click="toggleLike"
        >
          <template #leading><PhHeart aria-hidden="true" :weight="page.metrics.liked ? 'fill' : 'regular'" /></template>
          Лайки {{ page.metrics.likes }}
        </UiButton>
        <NuxtLink
          v-else
          :aria-label="`Войти, чтобы поставить лайк. Всего лайков ${page.metrics.likes}`"
          class="tk-button poi-discussion-signin-like"
          :to="login"
        >
          <PhHeart aria-hidden="true" />Лайки {{ page.metrics.likes }}
        </NuxtLink>
        <span class="tk-muted"><PhChatCircle aria-hidden="true" />Комментарии {{ page.metrics.comments }}</span>
      </div>

      <form
        v-if="viewerId"
        ref="composer"
        class="poi-discussion-form"
        novalidate
        @submit.prevent="publish"
      >
        <UiTextField
          v-model="draft"
          :disabled="writing"
          :error="draftTouched ? validation(draftIssue) : undefined"
          label="Твой комментарий"
          :maxlength="poiCommentLimit * 2"
          required
          :rows="3"
          @blur="draftTouched = true"
        />
        <UiButton :disabled="!!draftIssue || busy" type="submit" variant="primary">Опубликовать</UiButton>
      </form>
      <NuxtLink v-else class="tk-text-link poi-discussion-signin" :to="login">Войти, чтобы написать комментарий</NuxtLink>

      <p v-if="notice" class="poi-discussion-notice" role="status">{{ notice }}</p>
      <p v-if="writeIssue && !dialogOpen" class="tk-field-error" role="alert">{{ writeMessage }}</p>
      <div v-if="issue === 'initial'" class="poi-discussion-feedback">
        <p class="tk-field-error" role="alert">Не удалось обновить обсуждение.</p>
        <UiButton @click="load">Повторить</UiButton>
      </div>
      <div v-if="focusIssue" class="poi-discussion-feedback">
        <p class="tk-muted" role="status">{{ focusIssue === 'unavailable' ? 'Комментарий недоступен.' : 'Не удалось открыть комментарий по ссылке.' }}</p>
        <UiButton v-if="focusIssue === 'retry'" @click="loadFocus">Повторить</UiButton>
      </div>

      <ul
        v-if="items.length"
        aria-label="Комментарии к месту"
        class="poi-discussion-comments"
        @pointerdown.capture="keepCommentActionTarget"
      >
        <li
          v-for="comment in items"
          :key="comment.id"
          class="poi-discussion-comment"
          :data-highlighted="comment.id === focused?.id || undefined"
          :data-scroll-anchor="comment.id"
          tabindex="-1"
        >
          <UiAvatar
            aria-hidden="true"
            :name="comment.author.display_name"
            :presence="comment.author.presence"
            :src="comment.author.avatar?.url"
          />
          <div class="poi-discussion-comment-body">
            <div class="poi-discussion-byline">
              <NuxtLink
                class="tk-text-link poi-discussion-author"
                :prefetch="false"
                :to="{ path: comment.author.id === viewerId ? '/profile' : `/organizers/${comment.author.id}`, query: { returnTo: `${placePath}?comment=${comment.id}#poi-discussion` } }"
              >{{ comment.author.display_name }}</NuxtLink>
              <NuxtLink
                aria-label="Ссылка на комментарий"
                class="tk-text-link poi-discussion-date"
                :to="{ path: placePath, query: { comment: comment.id }, hash: '#poi-discussion' }"
              ><time :datetime="comment.created_at">{{ dateFormat.format(new Date(comment.created_at)) }}</time></NuxtLink>
            </div>
            <p class="poi-discussion-text">{{ comment.text }}</p>
            <span v-if="comment.edited_at" class="tk-muted poi-discussion-edited">Изменён</span>
          </div>
          <div v-if="viewerId && (comment.can_edit || comment.can_report)" class="poi-discussion-comment-actions">
            <template v-if="comment.can_edit">
              <UiButton
                aria-label="Изменить комментарий"
                :disabled="busy"
                icon-only
                variant="ghost"
                @click="openDialog('edit', comment, $event)"
              ><PhPencilSimple aria-hidden="true" /></UiButton>
              <UiButton
                aria-label="Удалить комментарий"
                :disabled="busy"
                icon-only
                variant="ghost"
                @click="openDialog('remove', comment, $event)"
              ><PhTrash aria-hidden="true" /></UiButton>
            </template>
            <UiButton
              v-else-if="!reportIds.has(comment.id)"
              aria-label="Пожаловаться на комментарий"
              :disabled="busy"
              icon-only
              variant="ghost"
              @click="openDialog('report', comment, $event)"
            ><PhFlag aria-hidden="true" /></UiButton>
          </div>
        </li>
      </ul>
      <UiEmptyState
        v-else
        heading="h3"
        illustration="messages"
        size="compact"
        title="Комментариев пока нет"
      />

      <div v-if="issue === 'more'" class="poi-discussion-feedback">
        <p class="tk-field-error" role="alert">Не удалось загрузить следующие комментарии.</p>
        <UiButton @click="loadMore">Повторить</UiButton>
      </div>
      <UiScrollPagination
        v-else-if="page.next_cursor"
        :key="page.next_cursor"
        :cursor="page.next_cursor"
        :loading="loadingMore"
        :paused="busy"
        @more="loadMore"
      />
    </template>

    <UiDialog
      v-model="dialogOpen"
      :layout="dialog?.mode === 'remove' ? 'confirmation' : 'content'"
      :persistent="writing"
      :title="dialogTitle"
      @closed="restoreFocus"
    >
      <form
        ref="dialogForm"
        class="poi-discussion-dialog"
        novalidate
        @submit.prevent="submitDialog"
      >
        <UiTextField
          v-if="dialog?.mode !== 'remove'"
          v-model="dialogValue"
          :disabled="writing"
          :error="dialogTouched ? validation(dialogIssue, dialog?.mode === 'report') : undefined"
          :label="dialog?.mode === 'report' ? 'Причина жалобы' : 'Текст комментария'"
          :maxlength="poiCommentLimit * 2"
          required
          :rows="3"
          @blur="dialogTouched = true"
        />
        <p v-if="writeIssue" class="tk-field-error" role="alert">{{ writeMessage }}</p>
        <div class="poi-discussion-dialog-actions">
          <UiButton :disabled="writing" variant="secondary" @click="dialogOpen = false">Отмена</UiButton>
          <UiButton
            :disabled="!!dialogIssue || busy"
            :loading="writing"
            type="submit"
            :variant="dialog?.mode === 'remove' ? 'danger' : 'primary'"
          >{{ dialog?.mode === 'remove' ? 'Удалить' : dialog?.mode === 'report' ? 'Отправить жалобу' : 'Сохранить' }}</UiButton>
        </div>
      </form>
    </UiDialog>
  </section>
</template>

<style scoped>
.poi-discussion {
  display: grid;
  gap: var(--tk-space-4);
  min-inline-size: 0;
  padding-block-start: var(--tk-space-4);
  border-block-start: 1px solid var(--tk-line);
  scroll-margin-block-start: var(--tk-space-4);
}
.poi-discussion p { margin: 0; }
.poi-discussion-loading, .poi-discussion-form, .poi-discussion-feedback, .poi-discussion-dialog {
  display: grid;
  justify-items: start;
  gap: var(--tk-space-3);
}
.poi-discussion-form > :deep(.tk-field), .poi-discussion-loading > :deep(.tk-skeleton), .poi-discussion-dialog > :deep(.tk-field) { inline-size: 100%; }
.poi-discussion-loading > :deep(.tk-skeleton) { block-size: var(--tk-target); }
.poi-discussion-metrics, .poi-discussion-metrics > span, .poi-discussion-signin-like, .poi-discussion-dialog-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--tk-space-2);
}
.poi-discussion-metrics { gap: var(--tk-space-3); }
.poi-discussion-metrics > :deep(.tk-ui-button) { inline-size: auto; }
.poi-discussion-signin { justify-self: start; display: inline-flex; align-items: center; min-block-size: var(--tk-target); }
.poi-discussion a:not(.tk-button) { color: var(--tk-accent); }
.poi-discussion-comments { display: grid; margin: 0; padding: 0; list-style: none; }
.poi-discussion-comment {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: var(--tk-space-2);
  align-items: start;
  padding: var(--tk-space-2);
  border-block-start: 1px solid var(--tk-line);
  scroll-margin-block: var(--tk-space-4);
}
.poi-discussion-comment[data-highlighted] { background: var(--tk-raised); border-radius: var(--tk-radius); }
.poi-discussion-comment-body { display: grid; align-content: start; gap: var(--tk-space-1); min-inline-size: 0; }
.poi-discussion-byline, .poi-discussion-comment-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-1) var(--tk-space-2); }
.poi-discussion-comment-actions > :deep(.tk-ui-button) { inline-size: var(--tk-target); }
.poi-discussion-author { font-weight: 650; }
.poi-discussion-date, .poi-discussion-edited { font-size: var(--tk-text-xs); }
.poi-discussion-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.poi-discussion-notice { color: var(--tk-success); }
.poi-discussion-dialog-actions { justify-content: flex-end; justify-self: stretch; }
@media (max-width: 39rem) {
  .poi-discussion-comment { grid-template-columns: auto minmax(0, 1fr); }
  .poi-discussion-comment-actions { grid-column: 2; }
}
</style>
