import type { InjectionKey } from 'vue';
import type { Point } from '../model/landing-days';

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

function projectTransition(from: LandingMapCamera, to: LandingMapOverview, scroll: number, reduced: boolean) {
  const { targetTop, sourceTop, departure, origin } = to;
  const progress = clamp((scroll - departure) / Math.max(1, targetTop - departure));
  const fraction = reduced ? 1 : ease(progress);
  const scale = from.scale * (to.scale / from.scale) ** fraction;
  const [east, south] = origin;
  const startY = from.y + sourceTop - Math.max(departure, Math.min(scroll, targetTop));
  const targetY = to.y + (reduced ? targetTop - scroll : Math.min(0, targetTop - scroll));
  const x = combine(from.x + from.scale * east, to.x + to.scale * east, fraction) - scale * east;
  const y = combine(startY + from.scale * south, targetY + to.scale * south, fraction) - scale * south;
  const leaving = progress > 0 && !reduced;
  const ratio = scale / from.scale;
  const placeY = y + scroll - sourceTop;
  const groupY = y + scroll - targetTop;
  return {
    progress,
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
    markerOpacity: leaving ? 1 - ease(clamp(progress / 0.47)) : 1,
    approachOpacity: leaving ? 1 - ease(clamp(progress / 0.63)) : 1,
    shadeOpacity: leaving ? 1 - ease(clamp(progress / 0.6)) : 1,
    edgeDepth: Math.min(targetTop - sourceTop, Math.max(0, scroll - departure) * 1.4),
  };
}

const key: InjectionKey<ReturnType<typeof provideLandingMapTransition>> = Symbol('landing-map-transition');

export function provideLandingMapTransition() {
  const closeup = shallowRef<LandingMapCamera>();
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
