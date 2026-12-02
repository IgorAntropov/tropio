<script setup lang="ts">
import {
  onMounted,
  onUnmounted,
  shallowRef,
} from 'vue';

const props = defineProps<{ stream: MediaStream; running: boolean }>();
const levels = shallowRef(Array<number>(28).fill(0));
let context: AudioContext | undefined;
let input: MediaStreamAudioSourceNode | undefined;
let timer: ReturnType<typeof setInterval> | undefined;

function stop() {
  clearInterval(timer);
  input?.disconnect();
  void context?.close().catch(() => undefined);
  context = undefined;
}

onMounted(() => {
  if (typeof AudioContext !== 'function') {
    return;
  }
  try {
    context = new AudioContext();
    input = context.createMediaStreamSource(props.stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    input.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    void context.resume().catch(() => undefined);
    timer = setInterval(() => {
      if (!props.running) {
        return;
      }
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) {
        sum += sample * sample;
      }
      const level = Math.min(1, Math.sqrt(sum / samples.length) * 4);
      levels.value = [...levels.value.slice(1), level];
    }, 75);
  }
  catch {
    stop();
  }
});

onUnmounted(stop);
</script>

<template>
  <div aria-hidden="true" class="chat-record-wave">
    <span v-for="(level, index) in levels" :key="index" :style="{ scale: '1 ' + Math.max(.12, level) }" />
  </div>
</template>

<style scoped>
.chat-record-wave {
  display: flex;
  flex: 1 1 5rem;
  align-items: center;
  gap: 2px;
  max-inline-size: 15rem;
  block-size: 24px;
  color: var(--tk-accent);
}
.chat-record-wave > span {
  flex: 1;
  max-inline-size: 4px;
  block-size: 100%;
  border-radius: 2px;
  background: currentColor;
}
@media (max-width: 480px) {
  .chat-record-wave { order: 1; flex-basis: 100%; }
}
</style>
