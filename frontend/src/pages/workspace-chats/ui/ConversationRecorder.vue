<script setup lang="ts">
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from 'vue';
import {
  PhCameraRotate,
  PhLockSimple,
  PhMicrophone,
  PhPause,
  PhPlay,
  PhVideoCamera,
} from '@phosphor-icons/vue';
import { UiIcon } from '@fsd/shared/ui/icon';
import { UiButton } from '@fsd/shared/ui/kit';
import {
  browserRecorderEnvironment,
  createChatRecorder,
  formatRecordingTime,
  recordingGesture,
} from '../model/chat-recording';
import type {
  CapturedChatRecording,
  ChatCamera,
  ChatRecordingKind,
} from '../model/chat-recording';
import ConversationMediaPlayer from './ConversationMediaPlayer.vue';
import ConversationRecordingWaveform from './ConversationRecordingWaveform.vue';

const props = defineProps<{ canSend: boolean; active: boolean }>();
const emit = defineEmits<{ send: [recording: CapturedChatRecording]; busy: [busy: boolean] }>();
const { t } = useI18n();
const modeStorageKey = 'tropio.chat.recording-mode';
const mode = ref<ChatRecordingKind>('voice');
const camera = ref<ChatCamera>('user');
const canFlipCamera = ref(false);
const playable = ref(false);
const trigger = ref<InstanceType<typeof UiButton>>();
const panel = ref<HTMLElement>();
const { phase, issue, durationMs, stream, result, start, release, lock, togglePause, send, clear, interrupt } = createChatRecorder(browserRecorderEnvironment, (capture) => {
  if (!props.canSend || !props.active || document.hidden) {
    return false;
  }
  emit('send', capture);
  return true;
});
const modeLabel = computed(() => t(mode.value === 'voice' ? 'chats.recordVoice' : 'chats.recordVideo'));
const switchLabel = computed(() => t(camera.value === 'user' ? 'chats.recordRearCamera' : 'chats.recordFrontCamera'));
const busy = computed(() => phase.value !== 'idle');
const issueLabel = computed(() => issue.value && t({
  unsupported: 'chats.recordUnsupported',
  permission: 'chats.recordPermission',
  interrupted: 'chats.recordInterrupted',
  limit: 'chats.recordLimit',
  empty: 'chats.recordEmpty',
}[issue.value]));
let pointer: { id: number; x: number; y: number; started: boolean } | undefined;
let hold: ReturnType<typeof setTimeout> | undefined;
let restoreFocus = false;

function switchMode() {
  clear();
  mode.value = mode.value === 'voice' ? 'video' : 'voice';
  try {
    localStorage.setItem(modeStorageKey, mode.value);
  }
  catch {
    return;
  }
}

function clearPointer() {
  clearTimeout(hold);
  pointer = undefined;
}

function vibrate() {
  navigator.vibrate?.(25);
}

function cancel() {
  clearPointer();
  clear();
}

function beginPointer(event: PointerEvent) {
  if (!props.canSend || !props.active || busy.value || pointer || event.button !== 0 || !event.isPrimary) {
    return;
  }
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  pointer = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    started: false,
  };
  hold = setTimeout(() => {
    if (pointer && props.canSend && props.active) {
      pointer.started = true;
      void start(mode.value, camera.value, false);
    }
  }, 350);
}

function movePointer(event: PointerEvent) {
  if (!pointer || pointer.id !== event.pointerId) {
    return;
  }
  const action = recordingGesture(event.clientX - pointer.x, event.clientY - pointer.y);
  if (action === 'cancel') {
    vibrate();
    cancel();
  }
  else if (action === 'lock' && pointer.started && lock()) {
    vibrate();
    clearPointer();
  }
}

function endPointer(event: PointerEvent) {
  if (!pointer || pointer.id !== event.pointerId) {
    return;
  }
  const { started } = pointer;
  clearPointer();
  if (started) {
    release();
  }
  else if (props.canSend && props.active) {
    switchMode();
  }
}

function interruptPointer(event: PointerEvent) {
  if (pointer?.id === event.pointerId) {
    clearPointer();
    interrupt();
  }
}

function startFixed(event: MouseEvent) {
  if (!event.detail && props.canSend && props.active && !busy.value) {
    restoreFocus = true;
    void start(mode.value, camera.value, true);
  }
}

async function checkCameras() {
  const devices = navigator.mediaDevices;
  if (!devices?.getSupportedConstraints().facingMode) {
    return;
  }
  try {
    const cameras = (await devices.enumerateDevices()).filter(device => device.kind === 'videoinput');
    canFlipCamera.value = cameras.length > 1 || (cameras.every(device => !device.label) && window.matchMedia('(pointer: coarse)').matches);
    if (!canFlipCamera.value) {
      camera.value = 'user';
    }
  }
  catch {
    canFlipCamera.value = false;
  }
}

function background() {
  clearPointer();
  interrupt();
}

function visibilityChanged() {
  if (document.hidden) {
    background();
  }
}

function reportPreview(ready: boolean) {
  playable.value = ready;
  if (!ready && result.value) {
    clear();
    issue.value = 'empty';
  }
}

watch(busy, value => emit('busy', value), { flush: 'sync' });
watch(result, () => {
  playable.value = false;
}, { flush: 'sync' });
watch(phase, (value) => {
  if (value === 'holding') {
    vibrate();
  }
  if (stream.value && mode.value === 'video' && (value === 'holding' || value === 'locked')) {
    void checkCameras();
  }
  if (restoreFocus && (value === 'locked' || value === 'preview')) {
    panel.value?.focus({ preventScroll: true });
  }
  if (restoreFocus && value === 'idle') {
    (trigger.value?.$el as HTMLElement | undefined)?.focus({ preventScroll: true });
    restoreFocus = false;
  }
}, { flush: 'post' });
watch(() => props.active && props.canSend, (allowed) => {
  if (!allowed) {
    background();
  }
}, { flush: 'sync' });

onMounted(() => {
  void checkCameras();
  navigator.mediaDevices?.addEventListener('devicechange', checkCameras);
  document.addEventListener('visibilitychange', visibilityChanged);
  window.addEventListener('pagehide', background);
  try {
    if (localStorage.getItem(modeStorageKey) === 'video') {
      mode.value = 'video';
    }
  }
  catch {
    return;
  }
});
onUnmounted(() => {
  navigator.mediaDevices?.removeEventListener('devicechange', checkCameras);
  document.removeEventListener('visibilitychange', visibilityChanged);
  window.removeEventListener('pagehide', background);
  cancel();
});
</script>

<template>
  <div class="chat-record-trigger">
    <UiButton
      v-if="mode === 'video' && !busy && canFlipCamera"
      :aria-label="switchLabel"
      :disabled="!canSend"
      icon-only
      :title="switchLabel"
      variant="ghost"
      @click="camera = camera === 'user' ? 'environment' : 'user'"
    ><PhCameraRotate aria-hidden="true" /></UiButton>
    <UiButton
      ref="trigger"
      aria-keyshortcuts="ArrowUp ArrowDown"
      :aria-label="modeLabel"
      class="chat-record-hold"
      :data-recording="phase === 'holding' || undefined"
      :disabled="!canSend"
      icon-only
      :title="modeLabel + '. ' + t('chats.recordTriggerHelp')"
      variant="primary"
      @click="startFixed"
      @contextmenu.prevent
      @keydown.down.prevent="!busy && switchMode()"
      @keydown.up.prevent="!busy && switchMode()"
      @lostpointercapture="interruptPointer"
      @pointercancel="interruptPointer"
      @pointerdown="beginPointer"
      @pointermove="movePointer"
      @pointerup="endPointer"
    >
      <PhMicrophone v-if="mode === 'voice'" aria-hidden="true" />
      <PhVideoCamera v-else aria-hidden="true" />
    </UiButton>
  </div>
  <aside
    v-if="busy || issueLabel"
    ref="panel"
    :aria-label="modeLabel"
    class="chat-record-panel"
    tabindex="-1"
    @keydown.esc.stop.prevent="cancel"
  >
    <p v-if="issueLabel" class="chat-compose-notice" role="status">{{ issueLabel }}</p>
    <template v-if="busy">
      <video
        v-if="mode === 'video' && stream && !result"
        aria-hidden="true"
        autoplay
        class="chat-record-camera"
        :data-front="camera === 'user' || undefined"
        muted
        playsinline
        :srcObject="stream"
      />
      <ConversationMediaPlayer
        v-if="result"
        :duration-ms="result.durationMs"
        :kind="result.kind"
        preview
        :src="result.url"
        @ready="reportPreview"
      />
      <div v-else class="chat-record-status">
        <time :aria-label="t('chats.recordDuration', { time: formatRecordingTime(durationMs) })" class="chat-record-clock">{{ formatRecordingTime(durationMs) }}</time>
        <span role="status">{{ t(phase === 'requesting' ? 'chats.recordRequesting' : phase === 'finishing' ? 'chats.recordFinishing' : phase === 'paused' ? 'chats.recordPaused' : 'chats.recordOngoing') }}</span>
      </div>
      <ConversationRecordingWaveform
        v-if="mode === 'voice' && stream && !result"
        :running="phase === 'holding' || phase === 'locked'"
        :stream="stream"
      />
      <div v-if="phase === 'holding'" class="chat-record-hints">
        <span>{{ t('chats.recordSwipeCancel') }}</span>
        <span><PhLockSimple aria-hidden="true" />{{ t('chats.recordSwipeLock') }}</span>
      </div>
      <div v-else class="chat-record-actions">
        <UiButton
          :aria-label="t('chats.recordCancel')"
          icon-only
          :title="t('chats.recordCancel')"
          variant="ghost"
          @click="cancel"
        >
          <UiIcon name="close" />
        </UiButton>
        <template v-if="phase === 'locked' || phase === 'paused'">
          <UiButton
            :aria-label="t(phase === 'paused' ? 'chats.recordResume' : 'chats.recordPause')"
            icon-only
            :title="t(phase === 'paused' ? 'chats.recordResume' : 'chats.recordPause')"
            variant="ghost"
            @click="togglePause"
          >
            <PhPlay v-if="phase === 'paused'" aria-hidden="true" />
            <PhPause v-else aria-hidden="true" />
          </UiButton>
        </template>
        <UiButton
          v-if="result || phase === 'locked' || phase === 'paused'"
          :aria-label="t('chats.send')"
          :disabled="!canSend || (Boolean(result) && !playable)"
          icon-only
          :title="t('chats.send')"
          variant="primary"
          @click="send"
        >
          <UiIcon name="paperPlane" />
        </UiButton>
      </div>
    </template>
  </aside>
</template>
