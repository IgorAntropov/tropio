<script setup lang="ts">
import {
  PhCaretLeft,
  PhCaretRight,
} from '@phosphor-icons/vue';
import {
  UiImage,
  UiPhotoViewer,
} from '@fsd/shared/ui/kit';

const props = defineProps<{
  images: readonly { id: string; src: string; alt?: string; focus_x?: number; focus_y?: number }[];
  label?: string;
  eager?: boolean;
}>();
const { t } = useI18n();
const index = ref(0);
const trigger = useTemplateRef('trigger');
const viewer = useTemplateRef('viewer');
const picture = computed(() => props.images[index.value]);
const label = computed(() => props.label ?? t('photoViewer.photos'));
let swipe: { x: number; y: number } | undefined;
let suppressClickUntil = 0;

function step(direction: number) {
  index.value = Math.max(0, Math.min(props.images.length - 1, index.value + direction));
}

watch(() => props.images.length, (length) => {
  index.value = Math.min(index.value, Math.max(0, length - 1));
});

function open() {
  if (performance.now() >= suppressClickUntil) {
    viewer.value?.open(trigger.value);
  }
}

function startSwipe(event: PointerEvent) {
  if (event.pointerType === 'touch') {
    swipe = { x: event.clientX, y: event.clientY };
    trigger.value?.setPointerCapture(event.pointerId);
  }
}

function swipeDirection(from: { x: number; y: number }, event: PointerEvent) {
  const dx = event.clientX - from.x;
  const dy = Math.abs(event.clientY - from.y);
  return Math.abs(dx) > 42 && Math.abs(dx) > dy * 1.25 ? -Math.sign(dx) : 0;
}

function endSwipe(event: PointerEvent) {
  if (swipe) {
    const direction = swipeDirection(swipe, event);
    if (direction) {
      step(direction);
      suppressClickUntil = performance.now() + 400;
    }
    swipe = undefined;
  }
}

function navigate(event: KeyboardEvent) {
  const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
  if (direction) {
    event.preventDefault();
    step(direction);
  }
}
</script>

<template>
  <div v-if="picture" class="feed-gallery" @keydown="navigate">
    <button
      ref="trigger"
      :aria-label="t('photoViewer.open', { name: label, position: index + 1, count: images.length })"
      class="feed-gallery-image"
      type="button"
      @click="open"
      @pointercancel="swipe = undefined"
      @pointerdown="startSwipe"
      @pointerup="endSwipe"
    >
      <UiImage
        :key="picture.id"
        :alt="picture.alt ?? ''"
        :loading="eager ? 'eager' : 'lazy'"
        :src="picture.src"
        :style="{ '--feed-photo-position': `${picture.focus_x ?? 50}% ${picture.focus_y ?? 50}%` }"
      />
    </button>
    <span v-if="images.length > 1" aria-hidden="true" class="feed-gallery-count">{{ index + 1 }} / {{ images.length }}</span>
    <button
      v-if="index > 0"
      :aria-label="t('photoViewer.previous')"
      class="feed-gallery-control feed-gallery-prev"
      type="button"
      @click="step(-1)"
    >
      <PhCaretLeft aria-hidden="true" />
    </button>
    <button
      v-if="index + 1 < images.length"
      :aria-label="t('photoViewer.next')"
      class="feed-gallery-control feed-gallery-next"
      type="button"
      @click="step(1)"
    >
      <PhCaretRight aria-hidden="true" />
    </button>
    <UiPhotoViewer
      ref="viewer"
      v-model:index="index"
      :images="images"
      :label="label"
    />
  </div>
</template>

<style scoped>
.feed-gallery { position: relative; inline-size: 100%; max-block-size: 420px; aspect-ratio: 3 / 2; border-radius: var(--tk-radius); background: var(--tk-raised); }
.feed-gallery-image { display: block; inline-size: 100%; block-size: 100%; padding: 0; overflow: hidden; border: 0; border-radius: inherit; background: none; cursor: zoom-in; touch-action: pan-y; }
.feed-gallery-image :deep(.tk-image) { inline-size: 100%; block-size: 100%; }
.feed-gallery-image :deep(img) { object-fit: cover; object-position: var(--feed-photo-position); }
.feed-gallery-count, .feed-gallery-control { position: absolute; border: 0; color: white; background: rgb(12 38 34 / 82%); }
.feed-gallery-count { inset: .5rem .5rem auto auto; padding: .25rem .5rem; border-radius: .5rem; font-size: var(--tk-text-xs); pointer-events: none; }
.feed-gallery-control { display: grid; place-items: center; inline-size: var(--tk-target); block-size: var(--tk-target); border-radius: var(--tk-radius); font-size: 1.15rem; cursor: pointer; }
.feed-gallery-control { inset-block-start: 50%; translate: 0 -50%; }
.feed-gallery-prev { inset-inline-start: .5rem; }
.feed-gallery-next { inset-inline-end: .5rem; }
.feed-gallery > .feed-gallery-control { opacity: 0; pointer-events: none; }
.feed-gallery:focus-within > .feed-gallery-control { opacity: 1; pointer-events: auto; }
@media (hover: hover) { .feed-gallery:hover > .feed-gallery-control { opacity: 1; pointer-events: auto; } }
@media (hover: none) and (pointer: coarse) {
  .feed-gallery > .feed-gallery-control { display: none; }
}
.feed-gallery button:focus-visible { outline: 2px solid var(--tk-focus); outline-offset: -3px; }
</style>
