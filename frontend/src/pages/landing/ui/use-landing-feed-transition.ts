import type { Ref } from 'vue';
import { landingOfflineMaps } from '../model/landing-offline-map';
import type { LandingMapCamera } from './landing-map-transition';

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

interface MapLayout {
  source: Box;
  slot: Box;
  firstScroll: number;
  lastScroll: number;
  introBottom: number;
  compact: boolean;
}

interface FeedLayout extends MapLayout {
  sceneTop: number;
  sourceBottom: number;
  postTop: number;
  viewportHeight: number;
}

interface ChatLayout extends MapLayout {
  panelTop: number;
}

function ease(value: number) {
  const t = Math.max(0, Math.min(value, 1));
  return t * t * (3 - 2 * t);
}

function mix(start: number, end: number, fraction: number) {
  return start + (end - start) * fraction;
}

function legProgress(layout: MapLayout, scroll: number, reduced: boolean) {
  if (reduced || scroll >= layout.lastScroll - 1) {
    return 1;
  }
  return Math.max(0, (scroll - layout.firstScroll) / Math.max(1, layout.lastScroll - layout.firstScroll));
}

function mapFrame({ source, slot }: MapLayout, sizing: number, horizontal: number, vertical: number) {
  const width = mix(source.width, slot.width, sizing);
  const height = mix(source.height, slot.height, sizing);
  const centerX = mix(source.left + source.width / 2, slot.left + slot.width / 2, horizontal);
  const centerY = mix(source.top + source.height / 2, slot.top + slot.height / 2, vertical);
  return {
    width,
    height,
    left: centerX - width / 2,
    top: centerY - height / 2,
  };
}

function feedScale(slot: Box, day: number) {
  const bounds = landingOfflineMaps[day]!.bounds;
  return Math.min((slot.width - 22) / bounds.width, (slot.height - 16) / bounds.height);
}

function mapCamera(frame: Box, day: number, scale: number, offsetY = 0) {
  const bounds = landingOfflineMaps[day]!.bounds;
  return {
    scale,
    cameraX: frame.width / 2 - scale * (bounds.left + bounds.width / 2),
    cameraY: frame.height / 2 - scale * (bounds.top + bounds.height / 2) + offsetY,
  };
}

function projectFeed(layout: FeedLayout, sourceCamera: LandingMapCamera, day: number, scroll: number, reduced: boolean) {
  const { slot, viewportHeight } = layout;
  const progress = legProgress(layout, scroll, reduced);
  const phase = reduced ? 'still' : progress === 0 ? 'source' : progress === 1 ? 'card' : 'moving';
  const moving = phase === 'moving';
  const travel = ease((progress - 0.12) / 0.68);
  const sizing = ease((progress - 0.055) / 0.52);
  const endScale = feedScale(slot, day);
  const scale = sourceCamera.scale * (endScale / sourceCamera.scale) ** sizing;
  const frame = mapFrame(layout, sizing, travel, travel);
  const shiftX = moving ? frame.left - slot.left + (frame.width - slot.width) / 2 : 0;
  const shiftY = moving ? frame.top - slot.top + (frame.height - slot.height) / 2 : 0;
  const headingGap = layout.postTop + shiftY - layout.introBottom;
  const headingOpacity = moving && layout.compact ? ease((progress - 0.64) / 0.16) * ease((headingGap - 2) / 15) : 1;
  const bottom = layout.sourceBottom - scroll;
  const slotBottom = layout.sceneTop + slot.top + slot.height - scroll;
  return {
    phase,
    progress,
    ...frame,
    ...mapCamera(frame, day, scale),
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

function projectChat(layout: ChatLayout, day: number, scroll: number, reduced: boolean) {
  const progress = legProgress(layout, scroll, reduced);
  const phase = reduced ? 'still' : progress === 0 ? 'source' : progress === 1 ? 'chat' : 'moving';
  const moving = phase === 'moving';
  const { slot, source } = layout;
  const sizing = moving ? ease((progress - 0.14) / 0.30) : 1;
  const travel = moving ? ease((progress - 0.12) / 0.72) : 1;
  const frame = mapFrame(layout, sizing, sizing, travel);
  const bounds = landingOfflineMaps[day]!.bounds;
  const startScale = feedScale(source, day);
  const endScale = Math.min((slot.width - 13) / bounds.width, (slot.height - 24) / bounds.height);
  const scale = startScale * (endScale / startScale) ** sizing;
  const shiftY = moving && progress > 0.32 ? frame.top - slot.top + (frame.height - slot.height) / 2 : 0;
  const gap = layout.panelTop + shiftY - layout.introBottom;
  return {
    ...frame,
    ...mapCamera(frame, day, scale, -5 * sizing),
    phase,
    progress,
    shiftY,
    radius: mix(11, 9, sizing),
    markerScale: mix(0.8, 0.66, sizing),
    coverOpacity: 0.37,
    walkerOpacity: 0,
    creditInCard: true,
    departureOpacity: moving ? 1 - ease((progress - 0.045) / 0.19) : 1,
    panelOpacity: moving ? ease((progress - 0.42) / 0.21) : 1,
    headingOpacity: moving && layout.compact ? ease((progress - 0.62) / 0.20) * ease((gap - 1) / 16) : 1,
  };
}

export type LandingMapThumbnailView = ReturnType<typeof projectFeed> | ReturnType<typeof projectChat>;

export function useLandingFeedTransition(
  story: Ref<HTMLElement | null>,
  camera: Ref<LandingMapCamera | undefined>,
  day: Ref<number>,
  scroll: Ref<number>,
  reduced: Ref<boolean>,
) {
  const layout = shallowRef<FeedLayout>();
  const chatLayout = shallowRef<ChatLayout>();
  onMounted(() => {
    const root = story.value!;
    const scene = root.querySelector<HTMLElement>('.map-scene')!;
    const offline = scene.querySelector<HTMLElement>('#offline')!;
    const departure = offline.querySelector<HTMLElement>('#offline-route-space')!;
    const slot = scene.querySelector<HTMLElement>('#feed-map-slot')!;
    const post = slot.closest<HTMLElement>('.feed-post')!;
    const intro = scene.querySelector<HTMLElement>('.feed-intro')!;
    const feedSection = slot.closest('section')!;
    const chatSection = scene.querySelector<HTMLElement>('#chat')!;
    const destination = chatSection.querySelector<HTMLElement>('#chat-map-slot')!;
    const panel = chatSection.querySelector<HTMLElement>('.chat-panel')!;
    const chatIntro = chatSection.querySelector<HTMLElement>('.chat-intro')!;
    function measure() {
      const origin = scene.getBoundingClientRect();
      const section = offline.getBoundingClientRect();
      const from = departure.getBoundingClientRect();
      const to = slot.getBoundingClientRect();
      const feedBox = feedSection.getBoundingClientRect();
      const chatBox = chatSection.getBoundingClientRect();
      const headerMap = destination.getBoundingClientRect();
      const style = getComputedStyle(post);
      const shiftX = Number.parseFloat(style.getPropertyValue('--feed-shift-x')) || 0;
      const shiftY = Number.parseFloat(style.getPropertyValue('--feed-shift-y')) || 0;
      const panelShift = Number.parseFloat(getComputedStyle(panel).getPropertyValue('--chat-shift-y')) || 0;
      const viewportHeight = document.documentElement.clientHeight;
      const y = window.scrollY;
      if (!to.width || !to.height || !from.width || !from.height || !headerMap.width || !headerMap.height) {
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
        lastScroll: Math.min(feedBox.bottom + y - viewportHeight, to.top - shiftY + y + to.height / 2 - viewportHeight * 0.54),
        sourceBottom: section.bottom + y,
        introBottom: intro.getBoundingClientRect().bottom - origin.top,
        postTop: post.getBoundingClientRect().top - origin.top - shiftY,
        viewportHeight,
        compact: document.documentElement.clientWidth <= 850,
      };
      chatLayout.value = {
        source: layout.value.slot,
        slot: {
          left: headerMap.left - origin.left,
          top: headerMap.top - origin.top - panelShift,
          width: headerMap.width,
          height: headerMap.height,
        },
        firstScroll: feedBox.top + y + Math.max(0, feedBox.height - viewportHeight),
        lastScroll: Math.min(document.documentElement.scrollHeight - viewportHeight, chatBox.top + y),
        panelTop: panel.getBoundingClientRect().top - origin.top - panelShift,
        introBottom: chatIntro.getBoundingClientRect().bottom - origin.top,
        compact: layout.value.compact,
      };
    }
    const observer = new ResizeObserver(measure);
    for (const element of [root, offline, departure, slot, intro, post, feedSection, chatSection, panel, destination, chatIntro]) {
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
  const feed = computed(() => layout.value && camera.value
    ? projectFeed(layout.value, camera.value, day.value, sceneScroll.value, reduced.value)
    : undefined);
  const chatScroll = computed(() => chatLayout.value ? Math.max(chatLayout.value.firstScroll, Math.min(scroll.value, chatLayout.value.lastScroll)) : 0);
  const chat = computed(() => chatLayout.value && projectChat(chatLayout.value, day.value, chatScroll.value, reduced.value));
  return { feed, chat };
}
