import {
  onScopeDispose,
  reactive,
} from 'vue';
import { landingDays } from './landing-days';

interface Download {
  state: 'idle' | 'preparing' | 'loading' | 'ready' | 'cancelled';
  progress: number;
}

const preparingMs = 530;
const loadingMs = 4400;

export function useLandingDownloads() {
  const downloads = reactive(landingDays.map((): Download => ({ state: 'idle', progress: 0 })));
  const timers = new Map<number, ReturnType<typeof setInterval>>();

  function stop(day: number) {
    clearInterval(timers.get(day));
    timers.delete(day);
  }

  function toggle(day: number) {
    const download = downloads[day]!;
    download.progress = 0;
    if (timers.has(day)) {
      stop(day);
      download.state = 'cancelled';
      return;
    }

    const startsLoadingAt = performance.now() + preparingMs;
    download.state = 'preparing';
    timers.set(day, setInterval(() => {
      const elapsed = performance.now() - startsLoadingAt;
      if (elapsed >= 0) {
        download.progress = Math.min(100, Math.floor(100 * elapsed / loadingMs));
        download.state = download.progress === 100 ? 'ready' : 'loading';
        if (download.state === 'ready') {
          stop(day);
        }
      }
    }, 95));
  }

  onScopeDispose(() => {
    for (const timer of timers.values()) {
      clearInterval(timer);
    }
  });
  return { downloads, toggle };
}
