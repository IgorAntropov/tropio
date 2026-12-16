<script setup lang="ts">
import {
  PhCaretLeft,
  PhCaretRight,
  PhDownloadSimple,
  PhMagnifyingGlassMinus,
  PhMagnifyingGlassPlus,
  PhX,
} from '@phosphor-icons/vue';

const props = withDefaults(defineProps<{
  images: readonly { id: string; src: string; alt?: string; downloadUrl?: string }[];
  label: string;
  active?: boolean;
}>(), { active: true });
const emit = defineEmits<{ closed: [opener: HTMLElement | null] }>();
defineSlots<{ actions?(props: { imageId: string }): unknown }>();
const { t } = useI18n();
const index = defineModel<number>('index', { required: true });
const dialog = useTemplateRef('dialog');
const surface = useTemplateRef('surface');
const original = useTemplateRef('original');
const closeButton = useTemplateRef('closeButton');
const previousButton = useTemplateRef<HTMLButtonElement>('previousButton');
const nextButton = useTemplateRef<HTMLButtonElement>('nextButton');
const picture = computed(() => props.images[index.value]);
const viewerOpen = ref(false);
const failed = ref(false);
const zoom = ref(1);
const offset = reactive({ x: 0, y: 0 });
const pointers = new Map<number, { x: number; y: number }>();
let swipe: { x: number; y: number } | undefined;
let opener: HTMLElement | null = null;
let dragging = false;
let pinchDistance = 0;
let pinchZoom = 1;

function resetZoom() {
  zoom.value = 1;
  offset.x = 0;
  offset.y = 0;
}

function step(direction: number) {
  const last = props.images.length - 1;
  const position = Math.max(0, Math.min(last, index.value + direction));
  const focused = document.activeElement;
  const previousLosesFocus = position === 0 && focused === previousButton.value;
  const nextLosesFocus = position === last && focused === nextButton.value;
  index.value = position;
  if (previousLosesFocus || nextLosesFocus) {
    void nextTick(() => {
      if (dialog.value?.open && !dialog.value.contains(document.activeElement)) {
        const remaining = previousLosesFocus ? nextButton.value : previousButton.value;
        (remaining ?? closeButton.value)?.focus({ preventScroll: true });
      }
    });
  }
}

watch(() => picture.value?.src, () => {
  failed.value = false;
  resetZoom();
});
watch(() => props.images.length, (length) => {
  index.value = Math.min(index.value, Math.max(0, length - 1));
  if (!length) {
    dialog.value?.close();
  }
});
watch(() => props.active, (active) => {
  if (!active && dialog.value?.open) {
    dialog.value.close();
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

function open(trigger: HTMLElement | null, position = index.value) {
  if (!props.active || !props.images[position] || !dialog.value || dialog.value.open) {
    return;
  }
  index.value = position;
  opener = trigger;
  failed.value = false;
  resetZoom();
  dialog.value.showModal();
  viewerOpen.value = true;
  closeButton.value?.focus();
}

function closed() {
  viewerOpen.value = false;
  resetZoom();
  pointers.clear();
  swipe = undefined;
  dragging = false;
  pinchDistance = 0;
  if (props.active) {
    opener?.focus({ preventScroll: true });
  }
  emit('closed', opener);
  opener = null;
}

function close() {
  dialog.value?.close();
}

function swipeDirection(from: { x: number; y: number }, event: PointerEvent) {
  const dx = event.clientX - from.x;
  const dy = Math.abs(event.clientY - from.y);
  return Math.abs(dx) > 42 && Math.abs(dx) > dy * 1.25 ? -Math.sign(dx) : 0;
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
defineExpose({ open, close });
</script>

<template>
  <Teleport to="body">
    <dialog
      v-if="picture"
      ref="dialog"
      :aria-label="label"
      class="photo-viewer-dialog"
      @close="closed"
      @keydown="navigate"
    >
      <header class="photo-viewer-tools">
        <span aria-live="polite" role="status">{{ index + 1 }} / {{ images.length }}</span>
        <div>
          <slot :image-id="picture.id" name="actions" />
          <a
            v-if="picture.downloadUrl"
            :aria-label="t('photoViewer.download')"
            :href="picture.downloadUrl"
            :title="t('photoViewer.download')"
          ><PhDownloadSimple aria-hidden="true" /></a>
          <button
            :aria-label="t('photoViewer.zoomOut')"
            :disabled="zoom === 1"
            type="button"
            @click="setZoom(zoom / 1.5)"
          ><PhMagnifyingGlassMinus aria-hidden="true" /></button>
          <button
            :aria-label="t('photoViewer.zoomIn')"
            :disabled="zoom === 5"
            type="button"
            @click="setZoom(zoom * 1.5)"
          ><PhMagnifyingGlassPlus aria-hidden="true" /></button>
          <button
            ref="closeButton"
            :aria-label="t('photoViewer.close')"
            type="button"
            @click="dialog?.close()"
          ><PhX aria-hidden="true" /></button>
        </div>
      </header>
      <div
        ref="surface"
        class="photo-viewer-surface"
        :class="{ 'photo-viewer-zoomed': zoom > 1 }"
        @pointercancel="endPointer"
        @pointerdown="startPointer"
        @pointermove="movePointer"
        @pointerup="endPointer"
        @wheel.prevent="wheel"
      >
        <img
          v-if="viewerOpen && !failed"
          :key="picture.id"
          ref="original"
          :alt="picture.alt ?? label"
          draggable="false"
          :src="picture.src"
          :style="{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }"
          @error="failed = true"
          @load="constrain"
        >
        <p v-if="failed" class="photo-viewer-error" role="status">{{ t('photoViewer.unavailable') }}</p>
      </div>
      <button
        v-if="index > 0"
        ref="previousButton"
        :aria-label="t('photoViewer.previous')"
        class="photo-viewer-control photo-viewer-prev"
        type="button"
        @click="step(-1)"
      ><PhCaretLeft aria-hidden="true" /></button>
      <button
        v-if="index + 1 < images.length"
        ref="nextButton"
        :aria-label="t('photoViewer.next')"
        class="photo-viewer-control photo-viewer-next"
        type="button"
        @click="step(1)"
      ><PhCaretRight aria-hidden="true" /></button>
    </dialog>
  </Teleport>
</template>

<style scoped>
.photo-viewer-control, .photo-viewer-tools :is(a, button) { display: grid; place-items: center; inline-size: var(--tk-target); block-size: var(--tk-target); border-radius: var(--tk-radius); font-size: 1.15rem; cursor: pointer; }
.photo-viewer-control { position: absolute; border: 0; color: white; background: rgb(12 38 34 / 82%); inset-block-start: 50%; translate: 0 -50%; }
.photo-viewer-prev { inset-inline-start: .5rem; }
.photo-viewer-next { inset-inline-end: .5rem; }
@media (hover: none) and (pointer: coarse) {
  .photo-viewer-control {
    inset-block-start: auto;
    inset-block-end: max(var(--tk-space-4), env(safe-area-inset-bottom));
    translate: 0;
  }
  .photo-viewer-prev { inset-inline-start: var(--tk-space-4); }
  .photo-viewer-next { inset-inline-end: var(--tk-space-4); }
}
.photo-viewer-dialog :is(a, button):focus-visible { outline: 2px solid var(--tk-focus); outline-offset: -3px; }
.photo-viewer-dialog { position: fixed; inset: 0; inline-size: 100vw; block-size: 100dvh; max-inline-size: none; max-block-size: none; margin: 0; padding: 0; overflow: hidden; border: 0; color: white; background: #101716; }
.photo-viewer-dialog::backdrop { background: #101716; }
.photo-viewer-tools { position: absolute; z-index: 1; inset: 0 0 auto; display: flex; justify-content: space-between; align-items: center; padding: max(.5rem, env(safe-area-inset-top)) max(.5rem, env(safe-area-inset-right)) .5rem max(.5rem, env(safe-area-inset-left)); background: linear-gradient(#101716b8, transparent); }
.photo-viewer-tools div { display: flex; gap: .25rem; }
.photo-viewer-tools :is(a, button),
.photo-viewer-tools :slotted(.tk-ui-button) { border: 1px solid #ffffff35; color: inherit; background: #101716bd; }
.photo-viewer-tools button:disabled { opacity: .45; }
.photo-viewer-surface { position: absolute; inset: 0; touch-action: none; }
.photo-viewer-surface img { inline-size: 100%; block-size: 100%; object-fit: contain; user-select: none; pointer-events: none; }
.photo-viewer-error { display: grid; block-size: 100%; margin: 0; place-items: center; }
.photo-viewer-zoomed { cursor: grab; }
.photo-viewer-zoomed:active { cursor: grabbing; }
</style>
