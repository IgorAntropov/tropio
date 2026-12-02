<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  ref,
  watch,
} from 'vue';
import {
  PhPause,
  PhPlay,
  PhSpeakerHigh,
  PhSpeakerSlash,
} from '@phosphor-icons/vue';
import { UiButton } from '@fsd/shared/ui/kit';
import {
  chatMediaLabel,
  useChatPlayback,
} from '../model/chat-playback';
import {
  type ChatRecordingKind,
  formatRecordingTime,
} from '../model/chat-recording';

const props = withDefaults(defineProps<{
  src: string;
  kind: ChatRecordingKind;
  durationMs: number;
  waveform?: number[];
  listened?: boolean;
  preview?: boolean;
}>(), { waveform: undefined, listened: undefined });
const emit = defineEmits<{ listened: []; ready: [ready: boolean] }>();
const { t } = useI18n();
const playback = useChatPlayback();
const media = ref<HTMLMediaElement>();
const currentTime = ref(0);
const playing = ref(false);
const muted = ref(false);
const rate = ref(1);
const failed = ref(false);
const rates = [1, 1.5, 2];
const duration = computed(() => props.durationMs / 1000);
const progress = computed(() => Math.min(1, currentTime.value / (duration.value || 1)));
const label = computed(() => t(chatMediaLabel(props.kind)));

function pause() {
  media.value?.pause();
}

function onPause() {
  playing.value = false;
  playback.release(pause);
}

function onPlay() {
  playback.claim(pause);
  playing.value = true;
}

async function toggle() {
  const player = media.value;
  if (!player) {
    return;
  }
  if (!player.paused) {
    pause();
    return;
  }
  try {
    if (failed.value) {
      player.load();
    }
    failed.value = false;
    await player.play();
  }
  catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) {
      onError();
    }
  }
}

function onError() {
  onPause();
  failed.value = true;
  emit('ready', false);
}

function onReady() {
  emit('ready', true);
}

function onTime() {
  currentTime.value = media.value?.currentTime ?? 0;
}

function seek(event: Event) {
  const player = media.value;
  const target = event.target as HTMLInputElement;
  if (player) {
    player.currentTime = target.valueAsNumber;
    onTime();
  }
}

function nextRate() {
  rate.value = rates[(rates.indexOf(rate.value) + 1) % rates.length]!;
  if (media.value) {
    media.value.playbackRate = rate.value;
  }
}

function onEnded() {
  onPause();
  if (props.kind === 'voice' && props.listened === false) {
    emit('listened');
  }
}

watch(() => props.src, () => {
  pause();
  onPause();
  currentTime.value = 0;
  failed.value = false;
  emit('ready', false);
});
onBeforeUnmount(() => {
  pause();
  playback.release(pause);
});
</script>

<template>
  <div
    v-if="kind === 'voice'"
    :aria-label="label"
    class="chat-voice-player"
    role="group"
  >
    <audio
      ref="media"
      :preload="preview ? 'auto' : 'none'"
      :src="src"
      @ended="onEnded"
      @error="onError"
      @loadeddata="onReady"
      @pause="onPause"
      @play="onPlay"
      @timeupdate="onTime"
    />
    <UiButton
      :aria-label="t(playing ? 'chats.mediaPause' : 'chats.mediaPlay')"
      icon-only
      size="sm"
      variant="ghost"
      @click="toggle"
    ><PhPause v-if="playing" aria-hidden="true" weight="fill" /><PhPlay v-else aria-hidden="true" weight="fill" /></UiButton>
    <div class="chat-voice-track">
      <div v-if="waveform?.length" aria-hidden="true" class="chat-voice-wave">
        <span
          v-for="(sample, index) in waveform"
          :key="index"
          :class="{ 'chat-voice-wave-played': index / waveform.length < progress }"
          :style="{ blockSize: Math.max(12, Math.min(100, sample)) + '%' }"
        />
      </div>
      <input
        :aria-label="t('chats.mediaSeek')"
        :aria-valuetext="formatRecordingTime(currentTime * 1000)"
        class="chat-voice-seek"
        :max="duration"
        min="0"
        step="0.1"
        type="range"
        :value="currentTime"
        @input="seek"
      >
      <div class="chat-media-time">
        <span>{{ formatRecordingTime(currentTime > 0 ? currentTime * 1000 : durationMs) }}</span>
        <span v-if="listened !== undefined" class="chat-media-listened" :title="t(listened ? 'chats.voiceListened' : 'chats.voiceUnlistened')">
          <span v-if="!listened" aria-hidden="true" class="chat-media-unlistened" />
          <span class="tk-sr-only">{{ t(listened ? 'chats.voiceListened' : 'chats.voiceUnlistened') }}</span>
        </span>
      </div>
    </div>
    <UiButton
      :aria-label="t('chats.mediaSpeed', { rate })"
      class="chat-voice-rate"
      size="sm"
      variant="ghost"
      @click="nextRate"
    >{{ rate }}×</UiButton>
    <p v-if="failed" class="chat-media-error" role="status">{{ t('chats.mediaPlaybackError') }}</p>
  </div>
  <div
    v-else
    :aria-label="label"
    class="chat-video-player"
    role="group"
  >
    <div class="chat-video-circle" :style="{ '--chat-video-progress': progress * 100 + '%' }">
      <video
        ref="media"
        :muted="muted"
        playsinline
        :preload="preview ? 'auto' : 'metadata'"
        :src="src"
        @ended="onEnded"
        @error="onError"
        @loadeddata="onReady"
        @pause="onPause"
        @play="onPlay"
        @timeupdate="onTime"
      />
      <UiButton
        :aria-label="t(playing ? 'chats.mediaPause' : 'chats.mediaPlay')"
        class="chat-video-play"
        icon-only
        variant="secondary"
        @click="toggle"
      ><PhPause v-if="playing" aria-hidden="true" weight="fill" /><PhPlay v-else aria-hidden="true" weight="fill" /></UiButton>
    </div>
    <div class="chat-video-controls">
      <span>{{ formatRecordingTime(currentTime > 0 ? currentTime * 1000 : durationMs) }}</span>
      <UiButton
        :aria-label="t(muted ? 'chats.mediaUnmute' : 'chats.mediaMute')"
        icon-only
        size="sm"
        variant="ghost"
        @click="muted = !muted"
      ><PhSpeakerSlash v-if="muted" aria-hidden="true" /><PhSpeakerHigh v-else aria-hidden="true" /></UiButton>
    </div>
    <p v-if="failed" class="chat-media-error" role="status">{{ t('chats.mediaPlaybackError') }}</p>
  </div>
</template>
