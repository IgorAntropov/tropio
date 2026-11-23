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
  const scroll = ref(0);
  const reduced = ref(false);
  const view = computed(() => closeup.value && overview.value
    ? projectTransition(closeup.value, overview.value, scroll.value, reduced.value)
    : undefined);
  const transition = {
    closeup,
    overview,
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
