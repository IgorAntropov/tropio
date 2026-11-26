<script setup lang="ts">
import { UiButton } from '@fsd/shared/ui/kit';

const props = defineProps<{ text: string }>();
const { t } = useI18n();
const contentId = useId();
const root = useTemplateRef<HTMLElement>('root');
const region = useTemplateRef<HTMLElement>('region');
const copy = useTemplateRef<HTMLElement>('copy');
const lineLimit = 7;
const overflow = ref(false);
const expanded = ref(false);
const unclamped = ref(false);
let observer: ResizeObserver | undefined;
let scheduled = 0;
let animation: Animation | undefined;
let measured: { full: number; closed: number } | undefined;

function measureText() {
  const element = copy.value;
  if (element?.clientWidth) {
    return {
      full: element.scrollHeight,
      closed: parseFloat(getComputedStyle(element).lineHeight) * lineLimit,
    };
  }
  return undefined;
}

function control() {
  return root.value?.querySelector<HTMLButtonElement>('.feed-post-toggle');
}

function finish(current: Animation | undefined) {
  unclamped.value = expanded.value;
  if (current) {
    void nextTick(() => current.cancel());
  }
}

function measure() {
  const size = measureText();
  if (!size) {
    return;
  }
  const changed = measured && (size.full !== measured.full || size.closed !== measured.closed);
  measured = size;
  const hasOverflow = size.full - size.closed > 1;
  if (!hasOverflow && overflow.value) {
    if (document.activeElement === control()) {
      region.value?.focus({ preventScroll: true });
    }
    expanded.value = false;
  }
  overflow.value = hasOverflow;
  if (changed || !hasOverflow) {
    const current = animation;
    animation = undefined;
    finish(current);
  }
}

function scheduleMeasure() {
  if (!scheduled) {
    scheduled = requestAnimationFrame(() => {
      scheduled = 0;
      measure();
    });
  }
}

async function toggle() {
  const element = region.value;
  const size = measureText();
  if (!element || !size || !overflow.value) {
    return;
  }
  const from = element.getBoundingClientRect().height;
  animation?.cancel();
  animation = undefined;
  expanded.value = !expanded.value;
  const target = expanded.value ? size.full : size.closed;
  if (!element.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(target - from) <= 1) {
    finish(undefined);
  }
  else {
    unclamped.value = true;
    const current = element.animate([{ height: from + 'px' }, { height: target + 'px' }], {
      duration: 220,
      easing: 'ease-in-out',
      fill: 'both',
    });
    animation = current;
    try {
      await current.finished;
    }
    catch {
      return;
    }
    if (animation !== current) {
      return;
    }
    animation = undefined;
    finish(current);
  }
  if (!expanded.value) {
    await nextTick();
    control()?.scrollIntoView({ block: 'nearest' });
  }
}

onMounted(() => {
  measure();
  if (copy.value && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(scheduleMeasure);
    observer.observe(copy.value);
  }
  document.fonts?.addEventListener('loadingdone', measure);
  void document.fonts?.ready.then(measure);
});
watch(() => props.text, measure, { flush: 'post' });
onBeforeUnmount(() => {
  animation?.cancel();
  observer?.disconnect();
  cancelAnimationFrame(scheduled);
  document.fonts?.removeEventListener('loadingdone', measure);
});
</script>

<template>
  <div ref="root" class="feed-post-text">
    <div
      :id="contentId"
      ref="region"
      class="feed-post-region"
      tabindex="-1"
    >
      <p
        ref="copy"
        class="feed-post-copy"
        :data-open="unclamped || undefined"
        :style="{ '--feed-post-lines': lineLimit }"
      >{{ text }}</p>
    </div>
    <UiButton
      v-if="overflow"
      :aria-controls="contentId"
      :aria-expanded="expanded"
      class="feed-post-toggle"
      variant="ghost"
      @click="toggle"
    >{{ t(expanded ? 'workspace.feed.postText.collapse' : 'workspace.feed.postText.expand') }}</UiButton>
  </div>
</template>

<style scoped>
.feed-post-text { display: grid; gap: var(--tk-space-1); min-inline-size: 0; }
.feed-post-region { overflow: hidden; }
.feed-post-copy { margin: 0; color: var(--tk-ink); line-height: 1.5; overflow-wrap: anywhere; white-space: pre-wrap; }
.feed-post-copy:not([data-open]) { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: var(--feed-post-lines); }
.feed-post-toggle { justify-self: start; inline-size: auto; padding-inline: var(--tk-space-2); margin-inline-start: calc(-1 * var(--tk-space-2)); font-size: var(--tk-text-sm); overflow-anchor: none; }
</style>
