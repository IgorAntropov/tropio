<script setup lang="ts">
import {
  onBeforeUnmount,
  ref,
  watch,
} from 'vue';
import { useChatPlayback } from '../model/chat-playback';

const props = defineProps<{ active: boolean; name: string; url: string }>();
const { t } = useI18n();
const player = ref<HTMLVideoElement>();
const failed = ref(false);
const playback = useChatPlayback();

function pause() {
  player.value?.pause();
}

function start() {
  if (props.active) {
    playback.claim(pause);
  }
  else {
    pause();
  }
}

function release() {
  playback.release(pause);
}

watch(() => props.active, (active) => {
  if (!active) {
    pause();
    release();
  }
});
onBeforeUnmount(() => {
  pause();
  release();
});
</script>

<template>
  <video
    ref="player"
    :aria-label="name"
    class="chat-attachment-video"
    controls
    playsinline
    preload="metadata"
    :src="url"
    @ended="release"
    @error="failed = true"
    @loadedmetadata="failed = false"
    @pause="release"
    @play="start"
  />
  <p v-if="failed" class="chat-attachment-invalid" role="status">{{ t('chats.mediaPlaybackError') }}</p>
</template>
