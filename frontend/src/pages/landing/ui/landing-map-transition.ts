import type { InjectionKey } from 'vue';
import type { Point } from '../model/landing-days';
import { landingRoutePath } from '../model/landing-map-layout';
import {
  landingApproachScreens,
  type measureLandingLeg,
} from '../model/landing-walk';

export interface LandingMapCamera {
  x: number;
  y: number;
  scale: number;
}

export interface LandingMapOverview extends LandingMapCamera {
  origin: Point;
  sourceTop: number;
  targetTop: number;
  departure: number;
}

interface LandingMapCloseup extends LandingMapCamera {
  approachPoint: Point;
  groupLeg: ReturnType<typeof measureLandingLeg>;
  viewportWidth: number;
  viewportHeight: number;
}

export interface LandingPreparationCamera extends LandingMapCamera {
  leg: ReturnType<typeof measureLandingLeg>;
  sectionTop: number;
  introBottom: number;
  sheetTop: number;
}

interface LandingOfflineCamera extends LandingMapCamera {
  sectionTop: number;
  introTop: number;
  introBottom: number;
}

function clamp(t: number) {
  return Math.min(1, Math.max(0, t));
}

function ease(t: number) {
  return t * t * (3 - 2 * t);
}

function combine(from: number, to: number, fraction: number) {
  return from + (to - from) * fraction;
}

function transform(scale: number, x: number, y: number) {
  return `matrix(${scale} 0 0 ${scale} ${x} ${y})`;
}

function projectPreparation(from: LandingMapOverview, to: LandingPreparationCamera, viewport: LandingMapCloseup, scroll: number, reduced: boolean) {
  const progress = clamp((scroll - from.targetTop) / Math.max(1, to.sectionTop - from.targetTop));
  const crossing = progress > 0 && !reduced;
  const fraction = reduced ? 1 : ease(progress);
  const walked = reduced ? 1 : ease(clamp((progress - 0.035) / 0.895));
  const { point, next } = to.leg.sample(to.leg.length * walked);
  const [east, south] = to.leg.points[0]!;
  const scale = from.scale * (to.scale / from.scale) ** fraction;
  let x = combine(from.x + from.scale * east, to.x + to.scale * east, fraction) - scale * east;
  let y = combine(from.y + from.scale * south, to.y + to.scale * south, fraction) - scale * south;
  const compact = viewport.viewportWidth <= 850;
  if (crossing && progress < 1) {
    const walkerX = x + scale * point[0];
    const walkerY = y + scale * point[1];
    const left = compact ? 22 : viewport.viewportWidth * 0.48;
    const right = viewport.viewportWidth - (compact ? 22 : 47);
    const weight = ease(clamp(progress / 0.11)) * ease(clamp((1 - progress) / 0.12));
    x += weight * (Math.max(left, Math.min(right, walkerX)) - walkerX);
    y += weight * (Math.max(62, Math.min(viewport.viewportHeight - 52, walkerY)) - walkerY);
  }
  const sectionY = to.sectionTop - scroll;
  y += reduced ? sectionY : Math.min(0, sectionY);
  const ratio = scale / from.scale;
  const meetingY = y + scroll - from.targetTop;
  const walkerY = y + scale * point[1];
  const badgeHeight = viewport.viewportWidth <= 590 ? 37.8 * 0.86 : 37.8;
  const introGap = walkerY - badgeHeight - sectionY - to.introBottom;
  const walker: Point | undefined = crossing ? [x + scale * point[0], walkerY + scroll - from.sourceTop] : undefined;
  return {
    progress,
    walked,
    crossing,
    walker,
    inkPath: landingRoutePath([[...to.leg.points.slice(0, next), point]]),
    guideOpacity: reduced ? 0 : 0.68 * ease(clamp(progress / 0.15)) * (1 - ease(clamp((progress - 0.81) / 0.16))),
    inkOpacity: reduced ? 1 : ease(clamp(progress / 0.05)),
    previousInkOpacity: reduced ? 1 : 1 - ease(clamp(progress / 0.29)),
    departureOpacity: reduced ? 1 : 1 - ease(clamp((progress - 0.055) / 0.20)),
    contentOpacity: reduced ? 1 : ease(clamp((progress - 0.70) / 0.25)),
    introOpacity: compact && crossing && progress < 1 ? ease(clamp((introGap - 3) / 18)) : 1,
    originOpacity: reduced ? 1 : ease(clamp((progress - 0.13) / 0.15)),
    stationOpacity: reduced ? 1 : ease(clamp((progress - 0.82) / 0.14)),
    meetingOpacity: crossing ? 1 - ease(clamp(progress / 0.19)) : 1,
    overlayOpacity: crossing ? ease(clamp(progress / 0.12)) : 0,
    camera: { scale, x, y: y - sectionY },
    preparationTransform: transform(scale, x, y - sectionY),
    togetherTransform: transform(scale, x, meetingY),
    stopsTransform: crossing ? transform(ratio, x - from.x * ratio, meetingY - from.y * ratio) : undefined,
    stopsOffset: to.sectionTop - from.targetTop,
  };
}

function projectOffline(from: LandingPreparationCamera, to: LandingOfflineCamera, overview: LandingMapOverview, viewport: LandingMapCloseup, scroll: number, reduced: boolean) {
  const progress = clamp((scroll - from.sectionTop) / Math.max(1, to.sectionTop - from.sectionTop));
  const crossing = progress > 0 && !reduced;
  const fraction = reduced ? 1 : ease(progress);
  const scale = from.scale * (to.scale / from.scale) ** fraction;
  const [east, south] = from.leg.points.at(-1)!;
  const tipX = combine(from.x + from.scale * east, to.x + to.scale * east, fraction);
  const sectionY = to.sectionTop - scroll;
  const tipY = combine(from.y + from.scale * south, to.y + to.scale * south, fraction) + (reduced ? sectionY : Math.min(0, sectionY));
  const x = tipX - scale * east;
  const y = tipY - scale * south;
  const preparationY = y + scroll - from.sectionTop;
  let departureOpacity = reduced ? 1 : 1 - ease(clamp((progress - 0.04) / 0.23));
  let contentOpacity = reduced ? 1 : ease(clamp((progress - 0.66) / 0.27));
  if (crossing && progress < 1 && viewport.viewportWidth <= 850) {
    const sheetTop = from.sectionTop - scroll + from.sheetTop;
    departureOpacity *= ease(clamp((sheetTop - tipY - 5) / 24));
    if (tipY >= sectionY + to.introTop - 3) {
      const badgeHeight = viewport.viewportWidth <= 590 ? 33 : 39;
      contentOpacity *= ease(clamp((tipY - badgeHeight - sectionY - to.introBottom - 5) / 16));
    }
  }
  const left = (-x - 2) / scale;
  const top = (-y - 2) / scale;
  const right = (viewport.viewportWidth - x + 2) / scale;
  const bottom = (viewport.viewportHeight - y + 2) / scale;
  const walker: Point | undefined = crossing ? [tipX, tipY + scroll - overview.sourceTop] : undefined;
  return {
    progress,
    crossing,
    walker,
    contentOpacity,
    departureOpacity,
    overlayOpacity: reduced ? 1 : ease(clamp((progress - 0.12) / 0.58)),
    routeOpacity: reduced ? 1 : ease(clamp((progress - 0.13) / 0.55)),
    stopsOpacity: reduced ? 1 : ease(clamp((progress - 0.36) / 0.4)),
    oldStopsOpacity: 1 - ease(clamp(progress / 0.19)),
    camera: { x, y: y - sectionY, scale },
    preparationCamera: { x, y: preparationY, scale },
    offlineTransform: transform(scale, x, y - sectionY),
    preparationTransform: transform(scale, x, preparationY),
    stopsOffset: to.sectionTop - from.sectionTop,
    viewportPath: `M${left} ${top} H${right} V${bottom} H${left} Z`,
  };
}

function projectTransition(from: LandingMapCloseup, to: LandingMapOverview, scroll: number, reduced: boolean) {
  const { targetTop, sourceTop, departure, origin } = to;
  const progress = clamp((scroll - departure) / Math.max(1, targetTop - departure));
  const fraction = reduced ? 1 : ease(progress);
  const scale = from.scale * (to.scale / from.scale) ** fraction;
  const [east, south] = origin;
  const startY = from.y + sourceTop - Math.max(departure, Math.min(scroll, targetTop));
  const targetY = to.y + (reduced ? targetTop - scroll : Math.min(0, targetTop - scroll));
  let x = combine(from.x + from.scale * east, to.x + to.scale * east, fraction) - scale * east;
  let y = combine(startY + from.scale * south, targetY + to.scale * south, fraction) - scale * south;
  const walked = reduced ? 1 : ease(clamp((progress - 0.065) / 0.855));
  const { point, next } = from.groupLeg.sample(from.groupLeg.length * walked);
  if (progress > 0 && progress < 1 && !reduced) {
    const wide = from.viewportWidth > 850;
    const left = wide ? Math.max(40, from.viewportWidth * 0.46) : 25;
    const right = from.viewportWidth - (wide ? 55 : 25);
    const top = wide ? 65 : 70;
    const bottom = from.viewportHeight - 62;
    const weight = ease(clamp(progress / 0.09)) * ease(clamp((1 - progress) / 0.1));
    const pinX = x + scale * point[0];
    const pinY = y + scale * point[1];
    x += weight * (Math.max(left, Math.min(right, pinX)) - pinX);
    y += weight * (Math.max(top, Math.min(bottom, pinY)) - pinY);
  }
  const leaving = progress > 0 && !reduced;
  const ratio = scale / from.scale;
  const placeY = y + scroll - sourceTop;
  const groupY = y + scroll - targetTop;
  const walker: Point = progress === 0 && !reduced
    ? from.approachPoint
    : [x + scale * point[0], placeY + scale * point[1]];
  return {
    progress,
    walker,
    walkerVisible: !reduced && scroll >= sourceTop - from.viewportHeight * landingApproachScreens / 2,
    walked,
    inkPath: walked > 0 ? landingRoutePath([[...from.groupLeg.points.slice(0, next), point]]) : undefined,
    stationOpacity: reduced ? 1 : ease(clamp((progress - 0.82) / 0.12)),
    leaving,
    scale,
    x,
    y: groupY,
    togetherTransform: transform(ratio, x - from.x * ratio, groupY - from.y * ratio),
    placesTransform: leaving ? transform(ratio, x - from.x * ratio, placeY - from.y * ratio) : undefined,
    stopsOffset: targetTop - sourceTop,
    stopOpacity: reduced ? 1 : ease(clamp((progress - 0.29) / 0.5)),
    markerX: leaving ? x - from.x + (scale - from.scale) * east : 0,
    markerY: leaving ? placeY - from.y + (scale - from.scale) * south : 0,
    markerOpacity: leaving ? 1 - ease(clamp(progress / 0.18)) : 1,
    approachOpacity: leaving ? 1 - ease(clamp(progress / 0.63)) : 1,
    shadeOpacity: leaving ? 1 - ease(clamp(progress / 0.6)) : 1,
    edgeDepth: Math.min(targetTop - sourceTop, Math.max(0, scroll - departure) * 1.4),
  };
}

const key: InjectionKey<ReturnType<typeof provideLandingMapTransition>> = Symbol.for('trulala.landing.map-transition');

export function provideLandingMapTransition() {
  const closeup = shallowRef<LandingMapCloseup>();
  const overview = shallowRef<LandingMapOverview>();
  const preparation = shallowRef<LandingPreparationCamera>();
  const offline = shallowRef<LandingOfflineCamera>();
  const scroll = ref(0);
  const reduced = ref(false);
  const view = computed(() => closeup.value && overview.value
    ? projectTransition(closeup.value, overview.value, scroll.value, reduced.value)
    : undefined);
  const preparationView = computed(() => preparation.value && overview.value && closeup.value
    ? projectPreparation(overview.value, preparation.value, closeup.value, scroll.value, reduced.value)
    : undefined);
  const offlineView = computed(() => preparation.value && offline.value && overview.value && closeup.value
    ? projectOffline(preparation.value, offline.value, overview.value, closeup.value, scroll.value, reduced.value)
    : undefined);
  const transition = {
    offline,
    offlineView,
    closeup,
    overview,
    preparation,
    preparationView,
    scroll,
    reduced,
    view,
  };
  provide(key, transition);
  return transition;
}

export function useLandingMapTransition() {
  return inject(key)!;
}
