import { effectScope } from 'vue';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { useLandingDownloads } from '../src/pages/landing/model/landing-downloads';

it('keeps each demo download independent through cancellation, completion and replay', () => {
  vi.useFakeTimers();
  const scope = effectScope();
  try {
    const { downloads, toggle } = scope.run(useLandingDownloads)!;
    toggle(0);
    expect(downloads[0]!.state).toBe('preparing');
    vi.advanceTimersByTime(2000);
    expect(downloads[0]!.state).toBe('loading');
    expect(downloads[0]!.progress).toBeGreaterThan(0);
    toggle(1);
    toggle(0);
    expect(downloads[0]).toEqual({ state: 'cancelled', progress: 0 });
    vi.advanceTimersByTime(5100);
    expect(downloads[0]!.state).toBe('cancelled');
    expect(downloads[1]).toEqual({ state: 'ready', progress: 100 });
    expect(downloads[2]!.state).toBe('idle');
    toggle(1);
    expect(downloads[1]).toEqual({ state: 'preparing', progress: 0 });
    toggle(1);
    expect(vi.getTimerCount()).toBe(0);
    toggle(2);
    scope.stop();
    expect(vi.getTimerCount()).toBe(0);
  }
  finally {
    scope.stop();
    vi.useRealTimers();
  }
});
