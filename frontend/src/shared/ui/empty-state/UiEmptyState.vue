<script setup lang="ts">
import UiImage from '../kit/UiImage.vue';

type Illustration = 'achievements' | 'catalog' | 'chats' | 'feed' | 'gear' | 'messages' | 'people' | 'records' | 'route' | 'search' | 'trips';

const props = withDefaults(defineProps<{
  illustration: Illustration;
  size?: 'page' | 'compact' | 'inline';
  title?: string;
  description?: string;
  heading?: 'h2' | 'h3';
}>(), {
  size: 'page',
  heading: 'h2',
  title: undefined,
  description: undefined,
});

const { baseURL } = useRuntimeConfig().app;
const art = computed(() => baseURL + (props.illustration === 'achievements'
  ? 'achievement-album.webp'
  : `empty-states/${props.illustration}.webp`));
</script>

<template>
  <div class="tk-empty-state" :data-illustration="illustration" :data-size="size">
    <UiImage
      alt=""
      aria-hidden="true"
      class="tk-empty-state-art"
      fit="contain"
      :src="art"
    />
    <div class="tk-empty-state-copy">
      <component :is="heading" v-if="title" class="tk-empty-state-title">{{ title }}</component>
      <p v-if="description" class="tk-empty-state-description">{{ description }}</p>
    </div>
    <div v-if="$slots.default" class="tk-empty-state-actions"><slot /></div>
  </div>
</template>

<style scoped>
.tk-empty-state {
  display: grid;
  min-inline-size: 0;
  place-content: center;
  justify-items: center;
  gap: var(--tk-space-3);
  padding: var(--tk-space-4);
  text-align: center;
}

.tk-empty-state-art { inline-size: min(100%, clamp(10rem, 25vw, 15rem), 44dvh); aspect-ratio: 3 / 2; border-radius: var(--tk-radius); }
.tk-empty-state-copy { display: grid; gap: var(--tk-space-2); max-inline-size: 32rem; }
.tk-empty-state-title { margin: 0; color: var(--tk-ink); font-size: clamp(1.125rem, 2.5vw, 1.5rem); font-weight: 650; line-height: 1.25; text-wrap: balance; }
.tk-empty-state-description { margin: 0; color: var(--tk-muted); text-wrap: pretty; }
.tk-empty-state-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--tk-space-2); }
.tk-empty-state[data-size="compact"] { gap: var(--tk-space-2); padding: var(--tk-space-3); font-size: var(--tk-text-sm); }
.tk-empty-state[data-size="compact"] .tk-empty-state-art { inline-size: min(100%, 8.5rem); }
.tk-empty-state[data-size="compact"] .tk-empty-state-title { font-size: var(--tk-text-base); }
.tk-empty-state[data-size="inline"] {
  grid-template-columns: minmax(0, 2.75rem) minmax(0, auto);
  align-items: center;
  justify-items: start;
  gap: var(--tk-space-2);
  padding: var(--tk-space-1) var(--tk-space-2);
  font-size: var(--tk-text-sm);
  text-align: start;
}
.tk-empty-state[data-size="inline"] .tk-empty-state-art { inline-size: 100%; }
.tk-empty-state[data-size="inline"] .tk-empty-state-title { font-size: inherit; }
.tk-empty-state[data-size="inline"] .tk-empty-state-actions { grid-column: 1 / -1; justify-self: center; }
</style>
