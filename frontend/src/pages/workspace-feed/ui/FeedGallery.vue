<script setup lang="ts">
import {
  PhCaretLeft,
  PhCaretRight,
  PhMagnifyingGlassMinus,
  PhMagnifyingGlassPlus,
  PhX,
} from '@phosphor-icons/vue';
import { UiImage } from '@fsd/shared/ui/kit';

const props = defineProps<{
  images: readonly { id: string; src: string; alt?: string; focus_x?: number; focus_y?: number }[];
  label?: string;
  eager?: boolean;
}>();
const { t } = useI18n();
const index = ref(0);
const dialog = useTemplateRef('dialog');
const trigger = useTemplateRef('trigger');
const surface = useTemplateRef('surface');
const original = useTemplateRef('original');
const closeButton = useTemplateRef('closeButton');
const picture = computed(() => props.images[index.value]);
const label = computed(() => props.label ?? t('feedGallery.photos'));
const viewerOpen = ref(false);
const zoom = ref(1);
const offset = reactive({ x: 0, y: 0 });
const pointers = new Map<number, { x: number; y: number }>();
let swipe: { x: number; y: number } | undefined;
let suppressClickUntil = 0;
let dragging = false;
let pinchDistance = 0;
let pinchZoom = 1;

function resetZoom() {
  zoom.value = 1;
  offset.x = 0;
  offset.y = 0;
}

function step(direction: number) {
  index.value = Math.max(0, Math.min(props.images.length - 1, index.value + direction));
}

watch(picture, resetZoom);
watch(() => props.images.length, (length) => {
  index.value = Math.min(index.value, Math.max(0, length - 1));
  if (!length) {
    dialog.value?.close();
  }
});

function constrain() {
  const image = original.value;
  const stage = surface.value;
  if (!image?.naturalWidth || !stage) {
    offset.x = 0;
    offset.y = 0;
    return;
  }
  const { clientHeight: height, clientWidth: width } = stage;
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
  const x = Math.max(0, (image.naturalWidth * scale * zoom.value - width) / 2);
  const y = Math.max(0, (image.naturalHeight * scale * zoom.value - height) / 2);
  offset.x = Math.max(-x, Math.min(x, offset.x));
  offset.y = Math.max(-y, Math.min(y, offset.y));
}

function setZoom(value: number) {
  zoom.value = Math.max(1, Math.min(5, value));
  constrain();
}

function open() {
  if (performance.now() < suppressClickUntil || !picture.value) {
    return;
  }
  resetZoom();
  dialog.value?.showModal();
  viewerOpen.value = true;
  closeButton.value?.focus();
}

function closed() {
  viewerOpen.value = false;
  resetZoom();
  pointers.clear();
  pinchDistance = 0;
  trigger.value?.focus({ preventScroll: true });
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

function distance() {
  const [a, b] = pointers.values();
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
}

function startPointer(event: PointerEvent) {
  if (event.button !== 0) {
    return;
  }
  const point = { x: event.clientX, y: event.clientY };
  pointers.set(event.pointerId, point);
  surface.value?.setPointerCapture(event.pointerId);
  if (pointers.size === 1) {
    swipe = point;
    dragging = zoom.value > 1;
  }
  else if (pointers.size === 2) {
    pinchDistance = distance();
    pinchZoom = zoom.value;
    swipe = undefined;
  }
}

function movePointer(event: PointerEvent) {
  const previous = pointers.get(event.pointerId);
  if (!previous) {
    return;
  }
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pinchDistance && pointers.size >= 2) {
    setZoom(pinchZoom * distance() / pinchDistance);
  }
  else if (dragging && pointers.size === 1) {
    offset.x += event.clientX - previous.x;
    offset.y += event.clientY - previous.y;
    constrain();
  }
}

function endPointer(event: PointerEvent) {
  if (pointers.size === 1 && swipe && !dragging && event.type === 'pointerup') {
    step(swipeDirection(swipe, event));
  }
  pointers.delete(event.pointerId);
  pinchDistance = 0;
  swipe = undefined;
  dragging = zoom.value > 1 && pointers.size === 1;
}

function navigate(event: KeyboardEvent) {
  const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
  if (direction) {
    event.preventDefault();
    step(direction);
  }
}

function wheel(event: WheelEvent) {
  setZoom(zoom.value * (event.deltaY < 0 ? 1.12 : 1 / 1.12));
}

onMounted(() => window.addEventListener('resize', constrain));
onBeforeUnmount(() => window.removeEventListener('resize', constrain));
</script>

<template>
  <div v-if="picture" class="feed-gallery" @keydown="navigate">
    <button
      ref="trigger"
      :aria-label="t('feedGallery.open', { name: label, position: index + 1, count: images.length })"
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
      :aria-label="t('feedGallery.previous')"
      class="feed-gallery-control feed-gallery-prev"
      type="button"
      @click="step(-1)"
    >
      <PhCaretLeft aria-hidden="true" />
    </button>
    <button
      v-if="index + 1 < images.length"
      :aria-label="t('feedGallery.next')"
      class="feed-gallery-control feed-gallery-next"
      type="button"
      @click="step(1)"
    >
      <PhCaretRight aria-hidden="true" />
    </button>
    <Teleport to="body">
      <dialog
        ref="dialog"
        :aria-label="label"
        class="feed-gallery-dialog"
        @close="closed"
        @keydown="navigate"
      >
        <header class="feed-gallery-tools">
          <span aria-live="polite" role="status">{{ index + 1 }} / {{ images.length }}</span>
          <div>
            <button
              :aria-label="t('feedGallery.zoomOut')"
              :disabled="zoom === 1"
              type="button"
              @click="setZoom(zoom / 1.5)"
            ><PhMagnifyingGlassMinus aria-hidden="true" /></button>
            <button
              :aria-label="t('feedGallery.zoomIn')"
              :disabled="zoom === 5"
              type="button"
              @click="setZoom(zoom * 1.5)"
            ><PhMagnifyingGlassPlus aria-hidden="true" /></button>
            <button
              ref="closeButton"
              :aria-label="t('feedGallery.close')"
              type="button"
              @click="dialog?.close()"
            ><PhX aria-hidden="true" /></button>
          </div>
        </header>
        <div
          ref="surface"
          class="feed-gallery-surface"
          :class="{ 'feed-gallery-zoomed': zoom > 1 }"
          @pointercancel="endPointer"
          @pointerdown="startPointer"
          @pointermove="movePointer"
          @pointerup="endPointer"
          @wheel.prevent="wheel"
        >
          <img
            v-if="viewerOpen"
            :key="picture.id"
            ref="original"
            :alt="picture.alt ?? label"
            draggable="false"
            :src="picture.src"
            :style="{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }"
            @load="constrain"
          >
        </div>
        <button
          v-if="index > 0"
          :aria-label="t('feedGallery.previous')"
          class="feed-gallery-control feed-gallery-prev"
          type="button"
          @click="step(-1)"
        ><PhCaretLeft aria-hidden="true" /></button>
        <button
          v-if="index + 1 < images.length"
          :aria-label="t('feedGallery.next')"
          class="feed-gallery-control feed-gallery-next"
          type="button"
          @click="step(1)"
        ><PhCaretRight aria-hidden="true" /></button>
      </dialog>
    </Teleport>
  </div>
</template>

<style scoped>
.feed-gallery { position: relative; inline-size: 100%; max-block-size: 420px; aspect-ratio: 3 / 2; border-radius: var(--tk-radius); background: var(--tk-raised); }
.feed-gallery-image { display: block; inline-size: 100%; block-size: 100%; padding: 0; overflow: hidden; border: 0; border-radius: inherit; background: none; cursor: zoom-in; touch-action: pan-y; }
.feed-gallery-image :deep(.tk-image) { inline-size: 100%; block-size: 100%; }
.feed-gallery-image :deep(img) { object-fit: cover; object-position: var(--feed-photo-position); }
.feed-gallery-count, .feed-gallery-control { position: absolute; border: 0; color: white; background: rgb(12 38 34 / 82%); }
.feed-gallery-count { inset: .5rem .5rem auto auto; padding: .25rem .5rem; border-radius: .5rem; font-size: var(--tk-text-xs); pointer-events: none; }
.feed-gallery-control, .feed-gallery-tools button { display: grid; place-items: center; inline-size: var(--tk-target); block-size: var(--tk-target); border-radius: var(--tk-radius); font-size: 1.15rem; cursor: pointer; }
.feed-gallery-control { inset-block-start: 50%; translate: 0 -50%; }
.feed-gallery-prev { inset-inline-start: .5rem; }
.feed-gallery-next { inset-inline-end: .5rem; }
.feed-gallery > .feed-gallery-control { opacity: 0; pointer-events: none; }
.feed-gallery:focus-within > .feed-gallery-control { opacity: 1; pointer-events: auto; }
@media (hover: hover) { .feed-gallery:hover > .feed-gallery-control { opacity: 1; pointer-events: auto; } }
@media (hover: none) and (pointer: coarse) {
  .feed-gallery > .feed-gallery-control, .feed-gallery-dialog > .feed-gallery-control { display: none; }
}
.feed-gallery button:focus-visible, .feed-gallery-dialog button:focus-visible { outline: 2px solid var(--tk-focus); outline-offset: -3px; }
.feed-gallery-dialog { position: fixed; inset: 0; inline-size: 100vw; block-size: 100dvh; max-inline-size: none; max-block-size: none; margin: 0; padding: 0; overflow: hidden; border: 0; color: white; background: #101716; }
.feed-gallery-dialog::backdrop { background: #101716; }
.feed-gallery-tools { position: absolute; z-index: 1; inset: 0 0 auto; display: flex; justify-content: space-between; align-items: center; padding: max(.5rem, env(safe-area-inset-top)) max(.5rem, env(safe-area-inset-right)) .5rem max(.5rem, env(safe-area-inset-left)); background: linear-gradient(#101716b8, transparent); }
.feed-gallery-tools div { display: flex; gap: .25rem; }
.feed-gallery-tools button { border: 1px solid #ffffff35; color: inherit; background: #101716bd; }
.feed-gallery-tools button:disabled { opacity: .45; }
.feed-gallery-surface { position: absolute; inset: 0; touch-action: none; }
.feed-gallery-surface img { inline-size: 100%; block-size: 100%; object-fit: contain; user-select: none; pointer-events: none; }
.feed-gallery-zoomed { cursor: grab; }
.feed-gallery-zoomed:active { cursor: grabbing; }
</style>
