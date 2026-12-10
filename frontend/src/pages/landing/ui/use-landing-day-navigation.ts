import type { RouterScrollBehavior } from 'vue-router';
import { landingDays } from '../model/landing-days';

function scrollToSelectedDay(days: HTMLElement) {
  const start = window.scrollY;
  const distance = days.getBoundingClientRect().top;
  const duration = Math.min(960, 520 + Math.abs(distance) * 0.36);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const controls = new AbortController();
  const started = performance.now();
  let frame = 0;

  function stop() {
    cancelAnimationFrame(frame);
    controls.abort();
  }

  function step(time: number) {
    const progress = Math.min(1, Math.max(0, (time - started) / duration));
    if (progress === 1 || motion.matches || Math.abs(distance) <= 1) {
      stop();
      days.scrollIntoView({ block: 'start', behavior: 'instant' });
      days.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
      return;
    }
    const eased = (1 - Math.cos(Math.PI * progress)) / 2;
    window.scrollTo({ top: start + distance * eased, behavior: 'instant' });
    frame = requestAnimationFrame(step);
  }

  for (const name of ['wheel', 'touchstart', 'pointerdown', 'keydown', 'popstate', 'pagehide']) {
    window.addEventListener(name, stop, { capture: true, passive: true, signal: controls.signal });
  }
  step(started);
  return stop;
}

export function useLandingDayNavigation() {
  const router = useRouter();
  const route = useRoute();
  const dayInUrl = computed(() => Math.max(0, landingDays.findIndex((_, index) => String(index + 1) === route.query.day)));
  const selectedDay = ref(dayInUrl.value);
  watch(dayInUrl, (day) => {
    selectedDay.value = day;
  });
  function locationFor(day: number, hash: string) {
    const { path, query } = route;
    const nextQuery = { ...query };
    if (day > 0 || query.day === '1') {
      nextQuery.day = String(day + 1);
    }
    else if (query.day !== undefined) {
      delete nextQuery.day;
      nextQuery.story = 'tomsk';
    }
    return { path, query: nextQuery, hash };
  }
  const dayHref = computed(() => router.resolve(locationFor(selectedDay.value, '#days')).href);
  let restoreBehavior: (() => void) | undefined;
  let stopScroll: (() => void) | undefined;
  let target: HTMLElement | undefined;

  function install(path: string) {
    const original = router.options.scrollBehavior;
    const behavior: RouterScrollBehavior = (to, from, saved) => {
      stopScroll?.();
      if (to.path === path && from.path === path) {
        if (target && to.hash === '#days' && !saved) {
          stopScroll = scrollToSelectedDay(target);
          target = undefined;
          return false;
        }
        if (saved) {
          return saved;
        }
        if (to.hash === from.hash && to.query.day !== from.query.day) {
          return false;
        }
      }
      target = undefined;
      return original?.(to, from, saved);
    };
    router.options.scrollBehavior = behavior;
    restoreBehavior = () => {
      if (router.options.scrollBehavior === behavior) {
        router.options.scrollBehavior = original;
      }
    };
  }

  onBeforeUnmount(() => {
    stopScroll?.();
    restoreBehavior?.();
  });

  function selectDay(day: number) {
    if (selectedDay.value === day) {
      return;
    }
    selectedDay.value = day;
    if (!restoreBehavior) {
      install(route.path);
    }
    return router.replace(locationFor(day, route.hash));
  }

  async function returnToDay(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    const days = document.getElementById('days');
    if (!days) {
      return;
    }
    event.preventDefault();
    if (!restoreBehavior) {
      install(route.path);
    }
    target = days;
    if (await router.push({
      ...locationFor(selectedDay.value, '#days'),
      force: true,
    })) {
      target = undefined;
    }
  }

  return {
    selectedDay,
    selectDay,
    dayHref,
    returnToDay,
  };
}
