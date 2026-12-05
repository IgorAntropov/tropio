<script setup lang="ts">
import {
  PhImage,
  PhX,
} from '@phosphor-icons/vue';
import { feedApi } from '@fsd/shared/api';
import type {
  FeedAudience,
  FeedPost,
} from '@fsd/shared/api';
import { imageFileAccept } from '@fsd/shared/image-file';
import {
  UiButton,
  UiDialog,
  UiSelect,
  UiTextField,
} from '@fsd/shared/ui/kit';

type Attachment = {
  key: string;
  url: string;
  file?: File;
  mediaId?: string;
  x: number;
  y: number;
};

const props = defineProps<{ mode: 'post' | 'story'; draft?: FeedPost; previewRatio: number }>();
const open = defineModel<boolean>({ required: true });
const emit = defineEmits<{ post: [entry: FeedPost, editing: boolean]; stories: [audience: FeedAudience] }>();
const { t } = useI18n();
const isStory = computed(() => props.mode === 'story');
const title = computed(() => t(isStory.value ? 'workspace.feed.stories.createTitle' : props.draft ? 'workspace.feed.compose.editTitle' : 'workspace.feed.compose.title'));
const draftText = ref('');
const audience = ref<readonly string[]>(['friends']);
const audienceOptions = computed(() => [
  { value: 'friends', label: t('workspace.feed.onlyFriends') },
  { value: 'world', label: t('workspace.feed.everyone') },
]);
const attachments = ref<Attachment[]>([]);
const fileInput = useTemplateRef<HTMLInputElement>('fileInput');
const selected = ref(0);
const photoRatio = ref<number>();
const active = computed(() => attachments.value[selected.value]);
const axis = computed(() => {
  if (!photoRatio.value || Math.abs(photoRatio.value - props.previewRatio) < 0.01) {
    return;
  }
  return photoRatio.value > props.previewRatio ? 'x' : 'y';
});
const busy = ref(false);
const touched = ref(false);
const issue = ref('');
const fileIssue = ref('');
const limit = 10;
const valid = computed(() => attachments.value.length > 0 || (!isStory.value && draftText.value.trim().length > 0));
const textError = computed(() => touched.value && !isStory.value && !valid.value ? t('workspace.feed.compose.textRequired') : undefined);
let command: { signature: string; key: string } | undefined;
let upload: AbortController | undefined;

function clearFiles() {
  for (const attachment of attachments.value) {
    if (attachment.file) {
      URL.revokeObjectURL(attachment.url);
    }
  }
  attachments.value = [];
}

watch(open, (active) => {
  if (!active) {
    return;
  }
  clearFiles();
  draftText.value = props.draft?.text ?? '';
  audience.value = [props.draft?.audience ?? 'friends'];
  attachments.value = props.draft?.photos.map(photo => ({
    key: photo.id,
    mediaId: photo.id,
    url: photo.url,
    x: photo.focus_x ?? 50,
    y: photo.focus_y ?? 50,
  })) ?? [];
  selected.value = 0;
  photoRatio.value = undefined;
  issue.value = '';
  fileIssue.value = '';
  touched.value = false;
  command = undefined;
});
watch(() => active.value?.key, () => {
  photoRatio.value = undefined;
});
onBeforeUnmount(() => {
  upload?.abort();
  clearFiles();
});

function chooseFiles(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = '';
  fileIssue.value = '';
  for (const file of files) {
    if (attachments.value.length >= limit) {
      fileIssue.value = 'workspace.feed.compose.limit';
      break;
    }
    if (!imageFileAccept.split(',').includes(file.type) || file.size === 0 || file.size > 8 * 1024 * 1024) {
      fileIssue.value = 'workspace.feed.compose.fileError';
      continue;
    }
    attachments.value.push({
      key: crypto.randomUUID(),
      url: URL.createObjectURL(file),
      file,
      x: 50,
      y: 50,
    });
  }
}

function removePhoto(index: number) {
  const removed = attachments.value[index];
  if (removed?.file) {
    URL.revokeObjectURL(removed.url);
  }
  attachments.value.splice(index, 1);
  if (index < selected.value || selected.value === attachments.value.length) {
    selected.value = Math.max(0, selected.value - 1);
  }
  fileIssue.value = '';
}

function measure(event: Event) {
  const photo = event.currentTarget as HTMLImageElement;
  photoRatio.value = photo.naturalWidth / photo.naturalHeight;
}

function adjust(event: Event) {
  if (active.value && axis.value) {
    active.value[axis.value] = (event.currentTarget as HTMLInputElement).valueAsNumber;
  }
}

async function submit() {
  if (!valid.value || busy.value) {
    return;
  }
  busy.value = true;
  issue.value = '';
  const controller = new AbortController();
  upload = controller;
  try {
    const photos = [];
    for (const attachment of attachments.value) {
      if (!attachment.mediaId && attachment.file) {
        attachment.mediaId = (await feedApi.uploadMedia(attachment.file, controller.signal, attachment.key)).id;
      }
      if (!attachment.mediaId) {
        throw new Error('Missing media ID');
      }
      photos.push({ media_id: attachment.mediaId, focus_x: attachment.x, focus_y: attachment.y });
    }
    controller.signal.throwIfAborted();
    const visibility: FeedAudience = audience.value.includes('world') ? 'world' : 'friends';
    const text = draftText.value.trim();
    const signature = JSON.stringify([visibility, text, photos]);
    if (command?.signature !== signature) {
      command = { signature, key: crypto.randomUUID() };
    }
    if (isStory.value) {
      await feedApi.createStories({
        audience: visibility,
        caption: text,
        media_ids: photos.map(photo => photo.media_id),
      }, command.key);
      emit('stories', visibility);
    }
    else {
      const input = { audience: visibility, text, photos };
      const draft = props.draft;
      const post = draft ? await feedApi.updatePost(draft.id, input) : await feedApi.createPost(input, command.key);
      emit('post', post, !!draft);
    }
    open.value = false;
  }
  catch {
    if (!controller.signal.aborted) {
      issue.value = 'workspace.feed.compose.saveError';
    }
  }
  finally {
    upload = undefined;
    busy.value = false;
  }
}
</script>

<template>
  <UiDialog
    v-model="open"
    class="feed-composer"
    :persistent="busy"
    :title="title"
    @closed="clearFiles"
  >
    <form
      class="compose-form"
      :class="{ 'compose-form-new-post': !isStory && !draft }"
      novalidate
      @submit.prevent="submit"
    >
      <div class="compose-fields">
        <UiTextField
          v-model="draftText"
          :disabled="busy"
          :error="textError"
          :label="t(isStory ? 'workspace.feed.stories.caption' : 'workspace.feed.compose.text')"
          :maxlength="isStory ? 180 : 2000"
          :rows="isStory ? 2 : 4"
          @blur="touched = true"
        />
        <div class="compose-files">
          <div class="compose-file-action">
            <UiButton :disabled="busy || attachments.length >= limit" @click="fileInput?.click()">
              <template #leading><PhImage aria-hidden="true" /></template>
              {{ t('workspace.feed.compose.addPhotos') }}
            </UiButton>
            <span v-if="attachments.length" class="tk-muted">{{ attachments.length }} / {{ limit }}</span>
          </div>
          <input
            ref="fileInput"
            :accept="imageFileAccept"
            hidden
            multiple
            type="file"
            @change="chooseFiles"
          >
          <p v-if="fileIssue" class="tk-field-error" role="alert">{{ t(fileIssue) }}</p>
          <div v-if="attachments.length" class="compose-thumbnails">
            <div v-for="(attachment, index) in attachments" :key="attachment.key" class="compose-thumbnail">
              <img v-if="isStory" alt="" :src="attachment.url">
              <button
                v-else
                :aria-label="t('workspace.feed.compose.selectPhoto', { number: index + 1 })"
                :aria-pressed="index === selected"
                :disabled="busy"
                type="button"
                @click="selected = index"
              ><img alt="" :src="attachment.url"></button>
              <UiButton
                :aria-label="t('workspace.feed.compose.removePhoto', { number: index + 1 })"
                class="compose-remove"
                :disabled="busy"
                :expand-hit-area="false"
                icon-only
                size="2xs"
                @click="removePhoto(index)"
              ><PhX aria-hidden="true" /></UiButton>
            </div>
          </div>
          <p v-if="isStory" class="tk-muted compose-note">{{ t('workspace.feed.stories.expires') }}</p>
          <section v-else-if="active" :aria-label="t('workspace.feed.compose.preview')" class="compose-preview">
            <h3>{{ t('workspace.feed.compose.preview') }}</h3>
            <img
              :key="active.key"
              :alt="t('workspace.feed.compose.preview')"
              :src="active.url"
              :style="{ aspectRatio: previewRatio, objectPosition: active.x + '% ' + active.y + '%' }"
              @load="measure"
            >
            <label v-if="axis">
              {{ t(axis === 'x' ? 'workspace.feed.compose.cropX' : 'workspace.feed.compose.cropY') }}
              <input
                :disabled="busy"
                max="100"
                min="0"
                type="range"
                :value="active[axis]"
                @input="adjust"
              >
            </label>
          </section>
        </div>
        <UiSelect
          v-model="audience"
          :disabled="busy"
          :label="t('workspace.feed.compose.audience')"
          :options="audienceOptions"
        />
        <p v-if="issue" class="tk-field-error" role="alert">{{ t(issue) }}</p>
      </div>
      <footer class="compose-actions">
        <UiButton :disabled="busy" @click="open = false">{{ t('workspace.feed.cancel') }}</UiButton>
        <UiButton
          :disabled="!valid"
          :loading="busy"
          type="submit"
          variant="primary"
        >
          {{ t(draft ? 'workspace.feed.save' : 'workspace.feed.publish') }}
        </UiButton>
      </footer>
    </form>
  </UiDialog>
</template>

<style scoped>
.feed-composer { overflow: hidden; }
.feed-composer :deep(.tk-dialog-inner) { grid-template-rows: auto minmax(0, 1fr); max-block-size: var(--tk-dialog-max-height); }
.compose-form { display: grid; grid-template-rows: minmax(0, 1fr) auto; min-block-size: 0; }
.compose-fields { display: grid; gap: var(--tk-space-4); padding: 2px; margin: -2px; overflow: auto; }
.compose-form-new-post :is(.compose-fields, .compose-files) { align-content: start; }
.compose-form-new-post .compose-fields { margin-block-start: 0; padding-block-start: var(--tk-space-2); }
.compose-fields :deep(textarea) { resize: none; }
.compose-files, .compose-preview { display: grid; gap: var(--tk-space-2); min-inline-size: 0; }
.compose-file-action, .compose-actions { display: flex; align-items: center; gap: var(--tk-space-2); }
.compose-file-action > .tk-ui-button, .compose-actions > .tk-ui-button { inline-size: auto; }
.compose-file-action > span { font-size: var(--tk-text-sm); }
.compose-note { margin: 0; font-size: var(--tk-text-sm); }
.compose-thumbnails { display: flex; flex-wrap: wrap; gap: var(--tk-space-2); }
.compose-thumbnail { position: relative; inline-size: 4.5rem; block-size: 4rem; border-radius: var(--tk-radius); }
.compose-thumbnail img { display: block; inline-size: 100%; block-size: 100%; border-radius: inherit; object-fit: cover; }
.compose-thumbnail > button:first-child { display: block; inline-size: 100%; block-size: 100%; padding: 0; border: 2px solid transparent; border-radius: inherit; background: var(--tk-raised); }
.compose-thumbnail > button:first-child[aria-pressed="true"] { border-color: var(--tk-accent); }
.compose-remove { position: absolute; inset: 2px 2px auto auto; inline-size: var(--tk-button-height-2xs); }
.compose-preview h3 { margin: 0; font-size: var(--tk-text-sm); }
.compose-preview img { display: block; inline-size: 100%; max-block-size: 420px; border-radius: var(--tk-radius); object-fit: cover; background: var(--tk-raised); }
.compose-preview label { display: grid; color: var(--tk-muted); font-size: var(--tk-text-sm); }
.compose-preview input { inline-size: 100%; min-block-size: var(--tk-target); accent-color: var(--tk-accent); }
.compose-actions { justify-content: flex-end; padding-block-start: var(--tk-space-4); }
@media (max-width: 639px) {
  .feed-composer :deep(.tk-dialog-inner) { block-size: 100%; max-block-size: 100%; }
}
</style>
