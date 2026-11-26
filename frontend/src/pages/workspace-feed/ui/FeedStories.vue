<script setup lang="ts">
import {
  PhCaretLeft,
  PhCaretRight,
  PhPause,
  PhPlus,
  PhTrash,
  PhX,
} from '@phosphor-icons/vue';
import {
  UiAvatar,
  UiButton,
  UiImage,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import type { FeedStoryGroup } from '@fsd/shared/api';
import {
  feedStoryStart,
  storyProgress,
} from '../model/story-playback';

const props = defineProps<{
  groups: readonly FeedStoryGroup[];
  viewerId?: string;
  returnTo: string;
  loading?: boolean;
  failed?: boolean;
  deleting?: boolean;
  deleteFailed?: boolean;
}>();
const emit = defineEmits<{ create: []; seen: [id: string]; remove: [id: string]; retry: []; closed: [] }>();
const { t, locale } = useI18n();
const dialog = useTemplateRef<HTMLDialogElement>('dialog');
const closeButton = useTemplateRef<HTMLButtonElement>('closeButton');
const addButton = useTemplateRef<HTMLButtonElement>('addButton');
const indicator = useTemplateRef<HTMLElement>('indicator');
const available = computed(() => props.groups.flatMap(group => group.frames.map((frame, index) => ({
  frame,
  key: frame.id + ':' + frame.media.url,
  index,
  organizer: group.organizer,
  count: group.frames.length,
}))));
const sequence = shallowRef<string[]>([]);
const frames = computed(() => {
  const byId = new Map(available.value.map(item => [item.frame.id, item]));
  return sequence.value.map(id => byId.get(id));
});
const index = ref(-1);
type FrameSlot = { index: number; key: string };
const shown = shallowRef<FrameSlot>();
const previous = shallowRef<FrameSlot>();
const fading = ref(false);
const states = reactive(new Map<string, 'ready' | 'error'>());
const target = computed(() => frames.value[index.value]);
const current = computed(() => findSlot(shown.value));
const previousFrame = computed(() => findSlot(previous.value));
const active = computed(() => current.value ?? target.value);
const error = computed(() => !!current.value && states.get(current.value.key) === 'error');
const targetState = computed(() => target.value && states.get(target.value.key));
const postedAt = computed(() => active.value && new Intl.DateTimeFormat(locale.value, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(active.value.frame.published_at)));
const hasPrevious = computed(() => frameIndex(-1) !== undefined);
const hasNext = computed(() => frameIndex(1) !== undefined);
const layers = computed(() => {
  const next = current.value && current.value.key === target.value?.key ? frameIndex(1) : undefined;
  const adjacent = next === undefined ? undefined : frames.value[next];
  const distinct = new Map([current.value, previousFrame.value, target.value, adjacent].flatMap(frame => frame ? [[frame.key, frame] as const] : []));
  return [...distinct.values()];
});
const paused = ref(false);
let elapsed = 0;
let started: number | undefined;
let tick = 0;
let fadeTimer: ReturnType<typeof setTimeout> | undefined;
let automaticTarget = false;
let opener: HTMLElement | undefined;
let pointer: { id: number; x: number; y: number } | undefined;
let suppressTap = false;

function findSlot(slot: FrameSlot | undefined) {
  const frame = slot && frames.value[slot.index];
  return frame?.key === slot?.key ? frame : undefined;
}

function stop() {
  cancelAnimationFrame(tick);
  if (started !== undefined) {
    elapsed += performance.now() - started;
    started = undefined;
  }
}

function frameIndex(direction: number) {
  for (let next = index.value + direction; next >= 0 && next < frames.value.length; next += direction) {
    if (frames.value[next]) {
      return next;
    }
  }
  return undefined;
}

function advance(direction: number, automatic = false) {
  const next = frameIndex(direction);
  if (next !== undefined) {
    stop();
    if (!automatic && next === shown.value?.index) {
      elapsed = 0;
      indicator.value?.style.setProperty('--story-progress', '0');
    }
    automaticTarget = automatic;
    index.value = next;
  }
  else if (direction > 0) {
    dialog.value?.close();
  }
}

function animate(now: number) {
  const progress = storyProgress(elapsed, started, now);
  indicator.value?.style.setProperty('--story-progress', String(progress));
  if (progress >= 1) {
    advance(1, true);
  }
  else {
    tick = requestAnimationFrame(animate);
  }
}

function syncClock() {
  if (dialog.value?.open && current.value && current.value.key === target.value?.key && !paused.value && !document.hidden) {
    if (started === undefined) {
      started = performance.now();
      tick = requestAnimationFrame(animate);
    }
  }
  else {
    stop();
  }
}

function present() {
  if (!dialog.value?.open || document.hidden) {
    return;
  }
  const requested = target.value;
  if (!requested) {
    const next = frameIndex(1);
    if (next !== undefined) {
      index.value = next;
    }
    else if (current.value && shown.value && shown.value.index !== index.value) {
      index.value = shown.value.index;
    }
    else {
      dialog.value.close();
    }
    return;
  }
  if (!targetState.value || requested.key === current.value?.key) {
    syncClock();
    return;
  }
  stop();
  elapsed = 0;
  indicator.value?.style.setProperty('--story-progress', '0');
  clearTimeout(fadeTimer);
  fading.value = Boolean(current.value && !error.value && targetState.value === 'ready' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (fading.value) {
    fadeTimer = setTimeout(() => {
      fading.value = false;
    }, 180);
  }
  previous.value = current.value ? shown.value : undefined;
  shown.value = { index: index.value, key: requested.key };
  automaticTarget = false;
  if (targetState.value === 'ready' && !requested.frame.seen) {
    emit('seen', requested.frame.id);
  }
  void nextTick(syncClock);
}

watch([() => target.value?.key, targetState], present, { flush: 'post' });
watch(paused, syncClock);
watch(layers, (retained) => {
  const keys = new Set(retained.map(frame => frame.key));
  for (const key of states.keys()) {
    if (!keys.has(key)) {
      states.delete(key);
    }
  }
}, { flush: 'post' });

async function photoLoaded(event: Event, key: string) {
  const image = event.currentTarget as HTMLImageElement;
  let state: 'ready' | 'error' = 'ready';
  try {
    await image.decode();
  }
  catch {
    state = 'error';
  }
  if (image.isConnected && layers.value.some(frame => frame.key === key)) {
    states.set(key, state);
  }
}

function photoFailed(key: string) {
  if (layers.value.some(frame => frame.key === key)) {
    states.set(key, 'error');
  }
}

function layerState(key: string) {
  if (current.value?.key === key && !error.value) {
    return 'current';
  }
  if (current.value && fading.value && previousFrame.value?.key === key) {
    return 'backdrop';
  }
  return undefined;
}

async function show(organizerId: string, event: MouseEvent) {
  const first = feedStoryStart(props.groups, organizerId);
  if (first < 0) {
    return;
  }
  opener = event.currentTarget as HTMLElement;
  sequence.value = available.value.map(item => item.frame.id);
  index.value = first;
  paused.value = false;
  await nextTick();
  dialog.value?.showModal();
  closeButton.value?.focus({ preventScroll: true });
  present();
}

function closed() {
  stop();
  clearTimeout(fadeTimer);
  shown.value = undefined;
  previous.value = undefined;
  fading.value = false;
  automaticTarget = false;
  states.clear();
  elapsed = 0;
  index.value = -1;
  sequence.value = [];
  pointer = undefined;
  suppressTap = false;
  (opener?.isConnected ? opener : addButton.value)?.focus({ preventScroll: true });
  opener = undefined;
  emit('closed');
}

function startGesture(event: PointerEvent) {
  if (!event.isPrimary || event.pointerType === 'mouse') {
    return;
  }
  suppressTap = false;
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function endGesture(event: PointerEvent) {
  if (pointer?.id !== event.pointerId) {
    return;
  }
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  pointer = undefined;
  if (Math.abs(dx) >= 38 && Math.abs(dx) > Math.abs(dy)) {
    suppressTap = true;
    advance(dx < 0 ? 1 : -1);
  }
}

function tap(event: MouseEvent) {
  if (suppressTap && event.detail > 0) {
    suppressTap = false;
    return;
  }
  paused.value = !paused.value;
  if (paused.value && automaticTarget && current.value && shown.value) {
    automaticTarget = false;
    index.value = shown.value.index;
  }
}

function visibilityChanged() {
  if (document.hidden) {
    stop();
  }
  else {
    present();
  }
}

onMounted(() => document.addEventListener('visibilitychange', visibilityChanged));
onBeforeUnmount(() => {
  stop();
  clearTimeout(fadeTimer);
  document.removeEventListener('visibilitychange', visibilityChanged);
});
</script>

<template>
  <section :aria-label="t('workspace.feed.stories.label')" class="feed-stories">
    <div class="story-strip">
      <button
        ref="addButton"
        class="story-tile story-add"
        type="button"
        @click="emit('create')"
      >
        <span class="story-add-icon"><PhPlus aria-hidden="true" /></span>
        <strong>{{ t('workspace.feed.stories.add') }}</strong>
      </button>
      <template v-if="loading">
        <UiSkeleton
          v-for="number in 3"
          :key="number"
          aria-hidden="true"
          class="story-tile story-skeleton"
        />
      </template>
      <button
        v-for="group in groups"
        v-else
        :key="group.organizer.id"
        :aria-label="t('workspace.feed.stories.open', { name: group.organizer.display_name })"
        class="story-tile story-author"
        :data-unseen="group.frames.some(frame => !frame.seen) || undefined"
        type="button"
        @click="show(group.organizer.id, $event)"
      >
        <UiImage
          v-if="group.frames[0]"
          alt=""
          class="story-thumbnail"
          loading="lazy"
          :src="group.frames[0].media.url"
        />
        <UiAvatar
          aria-hidden="true"
          class="story-avatar"
          :name="group.organizer.display_name"
          :presence="group.organizer.presence"
          :src="group.organizer.avatar?.url"
        />
        <strong>{{ group.organizer.display_name.split(' ')[0] }}</strong>
      </button>
    </div>
    <div v-if="failed" class="story-error" role="status">
      <span>{{ t('workspace.feed.stories.loadError') }}</span>
      <UiButton size="sm" variant="ghost" @click="emit('retry')">{{ t('catalog.retry') }}</UiButton>
    </div>
    <Teleport to="body">
      <dialog
        ref="dialog"
        :aria-label="t('workspace.feed.stories.label')"
        class="story-viewer"
        @close="closed"
        @keydown.left.prevent="advance(-1)"
        @keydown.right.prevent="advance(1)"
      >
        <div v-if="active" class="story-frame">
          <button
            :aria-label="t(paused ? 'workspace.feed.stories.resume' : 'workspace.feed.stories.pause')"
            class="story-media"
            type="button"
            @click="tap"
            @pointercancel="pointer = undefined"
            @pointerdown="startGesture"
            @pointerup="endGesture"
          >
            <img
              v-for="photo in layers"
              :key="photo.key"
              alt=""
              class="story-photo"
              :data-frame-id="photo.frame.id"
              :data-layer="layerState(photo.key)"
              draggable="false"
              :fetchpriority="photo.key === target?.key ? 'high' : 'low'"
              :src="photo.frame.media.url"
              @error="photoFailed(photo.key)"
              @load="photoLoaded($event, photo.key)"
            >
            <span v-if="paused" aria-hidden="true" class="story-paused"><PhPause weight="fill" /></span>
            <span v-if="error" class="story-unavailable">{{ t('workspace.feed.stories.unavailable') }}</span>
          </button>
          <header class="story-viewer-header">
            <div ref="indicator" aria-hidden="true" class="story-progress">
              <span v-for="position in active.count" :key="position" :data-state="position <= active.index ? 'done' : position === active.index + 1 ? 'current' : undefined">
                <span />
              </span>
            </div>
            <div class="story-byline">
              <NuxtLink
                class="story-profile"
                :prefetch="false"
                :to="{ path: active.organizer.id === viewerId ? '/profile' : '/organizers/' + active.organizer.id, query: { returnTo } }"
              >
                <UiAvatar
                  aria-hidden="true"
                  :name="active.organizer.display_name"
                  :presence="active.organizer.presence"
                  :src="active.organizer.avatar?.url"
                />
                <span>
                  <strong>{{ active.organizer.display_name }}</strong>
                  <time :datetime="active.frame.published_at">{{ postedAt }}</time>
                </span>
              </NuxtLink>
              <button
                v-if="active.organizer.id === viewerId"
                :aria-label="t('workspace.feed.stories.remove')"
                class="story-control"
                :disabled="deleting"
                type="button"
                @click="emit('remove', active.frame.id)"
              ><PhTrash aria-hidden="true" /></button>
              <button
                ref="closeButton"
                :aria-label="t('workspace.feed.close')"
                class="story-control"
                type="button"
                @click="dialog?.close()"
              >
                <PhX aria-hidden="true" />
              </button>
            </div>
            <p v-if="deleteFailed" class="story-delete-error" role="alert">{{ t('workspace.feed.stories.deleteError') }}</p>
          </header>
          <button
            v-if="hasPrevious"
            :aria-label="t('workspace.feed.stories.previous')"
            class="story-control story-step story-prev"
            type="button"
            @click="advance(-1)"
          ><PhCaretLeft aria-hidden="true" /></button>
          <button
            v-if="hasNext"
            :aria-label="t('workspace.feed.stories.next')"
            class="story-control story-step story-next"
            type="button"
            @click="advance(1)"
          ><PhCaretRight aria-hidden="true" /></button>
          <p v-if="!error && current?.frame.caption" class="story-caption">{{ current.frame.caption }}</p>
        </div>
      </dialog>
    </Teleport>
  </section>
</template>

<style scoped>
.feed-stories { min-inline-size: 0; padding: var(--tk-space-3) var(--tk-space-4); border: 1px solid var(--tk-line); border-radius: var(--tk-radius-panel); background: var(--tk-surface); }
.story-strip { display: grid; grid-auto-flow: column; grid-auto-columns: clamp(6rem, calc((100% - 2.5rem) / 6), 7.4rem); gap: var(--tk-space-2); overflow-x: auto; padding: var(--tk-space-1); margin-inline: calc(-1 * var(--tk-space-1)); scrollbar-width: thin; scrollbar-color: var(--tk-line) transparent; scroll-snap-type: x proximity; }
.story-tile { position: relative; isolation: isolate; display: flex; flex-direction: column; align-items: flex-start; justify-content: space-between; block-size: 10.25rem; min-inline-size: 0; padding: var(--tk-space-2); overflow: hidden; border-radius: var(--tk-radius); font: inherit; text-align: start; scroll-snap-align: start; }
.story-tile strong { overflow: hidden; max-inline-size: 100%; font-size: var(--tk-text-xs); text-overflow: ellipsis; white-space: nowrap; }
.story-tile:focus-visible { z-index: 1; outline: 2px solid var(--tk-focus); outline-offset: 1px; }
.story-add { justify-content: center; align-items: center; gap: var(--tk-space-2); border: 1px dashed var(--tk-field-line); background: var(--tk-raised); color: var(--tk-accent); text-align: center; }
.story-add strong { white-space: normal; }
.story-add:hover { background: var(--tk-selected); }
.story-add-icon { display: grid; place-items: center; inline-size: 2.25rem; block-size: 2.25rem; border: 1px solid var(--tk-line); border-radius: 50%; background: var(--tk-surface); font-size: 1.125rem; }
.story-author { border: 1px solid var(--tk-line); background: var(--tk-ink); color: white; }
.story-author::after { position: absolute; z-index: -1; inset: 0; background: linear-gradient(180deg, #081e1880, transparent 35%, #081e18d9); content: ""; }
.story-thumbnail { position: absolute; z-index: -2; inset: 0; }
.story-avatar { inline-size: 2rem; block-size: 2rem; border-radius: 50%; outline: 2px solid white; }
.story-author[data-unseen] .story-avatar { outline-color: var(--tk-brand-mint); }
.story-error { display: flex; align-items: center; gap: var(--tk-space-2); color: var(--tk-muted); font-size: var(--tk-text-sm); }
.story-viewer { position: fixed; inset: 0; inline-size: 100%; block-size: 100dvh; max-inline-size: none; max-block-size: none; padding: 0; margin: 0; border: 0; background: #0b1716; color: #fff; }
.story-viewer:not([open]) { display: none; }
.story-frame { position: relative; inline-size: min(100%, 31rem); block-size: 100%; margin: auto; }
.story-media { position: absolute; isolation: isolate; display: grid; place-items: center; inset: 0; inline-size: 100%; block-size: 100%; padding: 0; border: 0; color: inherit; background: transparent; touch-action: none; }
.story-photo { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; opacity: 0; object-fit: cover; pointer-events: none; user-select: none; }
.story-photo[data-layer="current"] { z-index: 2; opacity: 1; transition: opacity .16s ease-out; }
.story-photo[data-layer="backdrop"] { z-index: 1; opacity: 1; }
.story-media:focus-visible { outline: 2px solid #fff; outline-offset: -3px; }
.story-paused, .story-unavailable { position: absolute; z-index: 3; display: grid; place-items: center; min-inline-size: 3rem; min-block-size: 3rem; padding: var(--tk-space-2); border-radius: var(--tk-radius); background: #102722c9; }
.story-viewer-header { position: absolute; inset: 0 0 auto; display: grid; gap: var(--tk-space-2); padding: max(env(safe-area-inset-top), var(--tk-space-3)) var(--tk-space-3) 2rem; background: linear-gradient(#0b1716d9, transparent); pointer-events: none; }
.story-byline, .story-profile { display: flex; align-items: center; gap: var(--tk-space-2); }
.story-profile { min-inline-size: 0; margin-inline-end: auto; color: inherit; text-decoration: none; pointer-events: auto; }
.story-profile .tk-avatar { flex: none; }
.story-profile strong, .story-profile time { display: block; overflow-wrap: anywhere; font-size: var(--tk-text-sm); }
.story-profile time { opacity: .85; font-size: var(--tk-text-xs); }
.story-delete-error { margin: 0; padding: var(--tk-space-2); border-radius: var(--tk-radius); background: #102722e8; }
.story-progress { display: flex; gap: var(--tk-space-1); }
.story-progress > span { display: block; flex: 1; overflow: hidden; block-size: 3px; border-radius: 2px; background: #ffffff60; }
.story-progress > span > span { display: block; block-size: 100%; background: #fff; transform: scaleX(0); transform-origin: left; }
.story-progress [data-state="done"] > span { transform: scaleX(1); }
.story-progress [data-state="current"] > span { transform: scaleX(var(--story-progress, 0)); }
.story-control { display: grid; flex: none; place-items: center; inline-size: var(--tk-target); block-size: var(--tk-target); padding: 0; border: 1px solid #ffffff38; border-radius: var(--tk-radius); background: #102722ad; color: #fff; font-size: 1.125rem; pointer-events: auto; }
.story-control:hover { background: #102722ef; }
.story-control:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.story-step { position: absolute; inset-block-start: 50%; transform: translateY(-50%); }
.story-prev { inset-inline-start: var(--tk-space-2); }
.story-next { inset-inline-end: var(--tk-space-2); }
.story-caption { position: absolute; inset: auto var(--tk-space-3) max(env(safe-area-inset-bottom), var(--tk-space-3)); max-block-size: 25%; padding: var(--tk-space-3); margin: 0; overflow: auto; border-radius: var(--tk-radius); color: #fff; background: #102722e8; overflow-wrap: anywhere; white-space: pre-wrap; }
@media (max-width: 700px) {
  .feed-stories { padding: var(--tk-space-2); }
  .story-strip { grid-auto-columns: 4.75rem; margin-inline: 0; }
  .story-tile { block-size: 6.125rem; padding: var(--tk-space-1); }
  .story-add-icon { inline-size: 1.75rem; block-size: 1.75rem; }
  .story-avatar { inline-size: 1.625rem; block-size: 1.625rem; }
}
@media (hover: none) and (pointer: coarse) {
  .story-step { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .story-photo[data-layer="current"] { transition: none; }
}
</style>
