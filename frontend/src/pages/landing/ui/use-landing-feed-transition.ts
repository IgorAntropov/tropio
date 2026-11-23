import type { Ref } from 'vue';
import { landingOfflineMaps } from '../model/landing-offline-map';
import type { LandingMapCamera } from './landing-map-transition';

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

interface FeedLayout {
  source: Box;
  slot: Box;
  firstScroll: number;
  lastScroll: number;
  sceneTop: number;
  sourceBottom: number;
  introBottom: number;
  postTop: number;
  viewportHeight: number;
  compact: boolean;
}

function ease(value: number) {
  const t = Math.max(0, Math.min(value, 1));
  return t * t * (3 - 2 * t);
}

function mix(start: number, end: number, fraction: number) {
  return start + (end - start) * fraction;
}

function projectFeed(layout: FeedLayout, sourceCamera: LandingMapCamera, day: number, scroll: number, reduced: boolean) {
  const { source, slot, viewportHeight } = layout;
  const progress = reduced || scroll >= layout.lastScroll - 1 ? 1 : Math.max(0, (scroll - layout.firstScroll) / Math.max(1, layout.lastScroll - layout.firstScroll));
  const phase = reduced ? 'still' : progress === 0 ? 'source' : progress === 1 ? 'card' : 'moving';
  const moving = phase === 'moving';
  const travel = ease((progress - 0.12) / 0.68);
  const sizing = ease((progress - 0.055) / 0.52);
  const bounds = landingOfflineMaps[day]!.bounds;
  const endScale = Math.min((slot.width - 22) / bounds.width, (slot.height - 16) / bounds.height);
  const scale = sourceCamera.scale * (endScale / sourceCamera.scale) ** sizing;
  const width = mix(source.width, slot.width, sizing);
  const height = mix(source.height, slot.height, sizing);
  const centerX = mix(source.left + source.width / 2, slot.left + slot.width / 2, travel);
  const centerY = mix(source.top + source.height / 2, slot.top + slot.height / 2, travel);
  const shiftX = moving ? centerX - (slot.left + slot.width / 2) : 0;
  const shiftY = moving ? centerY - (slot.top + slot.height / 2) : 0;
  const headingGap = layout.postTop + shiftY - layout.introBottom;
  const headingOpacity = moving && layout.compact ? ease((progress - 0.64) / 0.16) * ease((headingGap - 2) / 15) : 1;
  const bottom = layout.sourceBottom - scroll;
  const slotBottom = layout.sceneTop + slot.top + slot.height - scroll;
  return {
    phase,
    progress,
    width,
    height,
    scale,
    left: centerX - width / 2,
    top: centerY - height / 2,
    cameraX: width / 2 - scale * (bounds.left + bounds.width / 2),
    cameraY: height / 2 - scale * (bounds.top + bounds.height / 2),
    radius: 12 * ease(progress / 0.32),
    coverOpacity: 1 - 0.63 * travel,
    markerScale: 1 - 0.2 * travel,
    walkerOpacity: reduced ? 0 : 1 - ease(travel / 0.24),
    creditInCard: (phase === 'card' || reduced) && (bottom <= 0 || (slotBottom < viewportHeight && bottom < viewportHeight * 0.14)),
    shiftX,
    shiftY,
    headingOpacity,
    postOpacity: moving ? ease((progress - 0.35) / 0.30) : 1,
    offlineOpacity: reduced ? 1 : 1 - ease((progress - 0.09) / 0.19),
    groundOpacity: reduced ? 1 : 1 - ease((progress - 0.025) / 0.32),
    groundEdge: 100 - 23 * ease(progress / 0.24),
  };
}

export type LandingFeedView = ReturnType<typeof projectFeed>;

export function useLandingFeedTransition(
  story: Ref<HTMLElement | null>,
  camera: Ref<LandingMapCamera | undefined>,
  day: Ref<number>,
  scroll: Ref<number>,
  reduced: Ref<boolean>,
) {
  const layout = shallowRef<FeedLayout>();
  onMounted(() => {
    const root = story.value!;
    const scene = root.querySelector<HTMLElement>('.map-scene')!;
    const offline = scene.querySelector<HTMLElement>('#offline')!;
    const departure = offline.querySelector<HTMLElement>('#offline-route-space')!;
    const slot = scene.querySelector<HTMLElement>('#feed-map-slot')!;
    const post = slot.closest<HTMLElement>('.feed-post')!;
    const intro = scene.querySelector<HTMLElement>('.feed-intro')!;
    function measure() {
      const origin = scene.getBoundingClientRect();
      const section = offline.getBoundingClientRect();
      const from = departure.getBoundingClientRect();
      const to = slot.getBoundingClientRect();
      const style = getComputedStyle(post);
      const shiftX = Number.parseFloat(style.getPropertyValue('--feed-shift-x')) || 0;
      const shiftY = Number.parseFloat(style.getPropertyValue('--feed-shift-y')) || 0;
      const viewportHeight = document.documentElement.clientHeight;
      const y = window.scrollY;
      if (!to.width || !to.height || !from.width || !from.height) {
        return;
      }
      layout.value = {
        source: {
          left: from.left - origin.left,
          top: from.top - origin.top,
          width: from.width,
          height: from.height,
        },
        slot: {
          left: to.left - origin.left - shiftX,
          top: to.top - origin.top - shiftY,
          width: to.width,
          height: to.height,
        },
        sceneTop: origin.top + y,
        firstScroll: section.top + y + Math.max(0, section.height - viewportHeight),
        lastScroll: Math.min(document.documentElement.scrollHeight - viewportHeight, to.top - shiftY + y + to.height / 2 - viewportHeight * 0.54),
        sourceBottom: section.bottom + y,
        introBottom: intro.getBoundingClientRect().bottom - origin.top,
        postTop: post.getBoundingClientRect().top - origin.top - shiftY,
        viewportHeight,
        compact: document.documentElement.clientWidth <= 850,
      };
    }
    const observer = new ResizeObserver(measure);
    for (const element of [root, offline, departure, slot, intro, post]) {
      observer.observe(element);
    }
    const listeners = new AbortController();
    const { signal } = listeners;
    window.addEventListener('resize', measure, { signal });
    window.addEventListener('pageshow', measure, { signal });
    document.fonts.addEventListener('loadingdone', measure, { signal });
    measure();
    onBeforeUnmount(() => {
      listeners.abort();
      observer.disconnect();
    });
  });
  const sceneScroll = computed(() => layout.value ? Math.max(layout.value.firstScroll, Math.min(scroll.value, Math.max(layout.value.sourceBottom, layout.value.lastScroll))) : 0);
  return computed(() => layout.value && camera.value
    ? projectFeed(layout.value, camera.value, day.value, sceneScroll.value, reduced.value)
    : undefined);
}
