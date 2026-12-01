import { createHash } from 'node:crypto';
import {
  expect,
  it,
  vi,
} from 'vitest';
import {
  createOfflineTripDocument,
  fitsOfflineMap,
} from '../server/utils/offline-trip-document';
import type {
  OfflineMap,
  OfflineTrip,
} from '../server/utils/offline-trip-document';
import type { initializeOfflineTripNavigation } from '../server/utils/offline-trip-navigation';

const map: OfflineMap = {
  bbox: [84.9, 56.427, 84.99, 56.51],
  features: [{
    geometry: { type: 'LineString', coordinates: [[84.92, 56.44], [84.95, 56.45]] },
    properties: { layer: 'transportation', class: 'minor' },
  }],
};
const snapshot: OfflineTrip = {
  title: 'Маршрут </title><script>alert(1)</script>',
  description: 'Вдоль реки',
  total_distance_m: 4500,
  days: [{
    position: 0,
    local_date: null,
    description: 'Берег',
    legs: [],
    lines: [{ type: 'LineString', coordinates: [[84.945, 56.449], [84.94, 56.48]] }],
  }],
  pois: [{ name: 'Лагерный сад', position: { lon: 84.948, lat: 56.448 }, description: '<b>Вид на Томь</b>' }],
};

it('embeds the mapped road, published route and POI in one offline document', () => {
  expect(fitsOfflineMap(map, snapshot)).toBe(true);
  const { html, integrity } = createOfflineTripDocument(snapshot, map, '/tropio/trips/trip');
  expect(html).toContain('class="base-road"');
  expect(html).toContain('class="route-line"');
  expect(html).toContain('href="#poi-1"');
  expect(html).toContain('Лагерный сад');
  expect(html).toContain('href="/tropio/trips/trip"');
  expect(html).toContain('&lt;b&gt;Вид на Томь&lt;/b&gt;');
  expect(html).not.toContain('<script>alert(1)</script>');
  expect(html).not.toMatch(/<(?:script|img)[^>]+src="https?:/);
  expect(integrity).toMatch(/^[a-f0-9]{64}$/);
});

it('rejects revisions whose route or points leave the bundled map', () => {
  expect(fitsOfflineMap(map, { ...snapshot, days: [] })).toBe(false);
  expect(fitsOfflineMap(map, { ...snapshot, pois: [{ name: 'Пермь', position: { lon: 56, lat: 58 } }] })).toBe(false);
});

it('embeds navigation controls and a CSP-verifiable script without executing route names', () => {
  const endName = '</script><script>alert(2)</script>';
  const { html, scriptHash } = createOfflineTripDocument({
    ...snapshot,
    days: [{
      ...snapshot.days[0]!,
      legs: [{
        name: null,
        start_name: null,
        end_name: endName,
        distance_m: 4500,
        transport_mode: 'foot',
      }],
    }],
  }, map, '/trips/trip');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  expect(scripts).toHaveLength(1);
  const script = scripts[0]![1]!;
  expect(html).toContain('Начать навигацию');
  expect(html).toContain('Завершить');
  expect(html).toContain('К позиции');
  expect(html).toContain('data-navigation-completed');
  expect(html).toContain('data-navigation-remaining');
  expect(html).toContain('data-navigation-location');
  expect(script).toContain('watchPosition');
  expect(script).toContain('clearWatch');
  expect(script).toContain('\\u003c/script>');
  expect(html).not.toContain(endName);
  expect(scriptHash).toBe(createHash('sha256').update(script).digest('base64'));
  expect(() => new Function(script)).not.toThrow();
});

it('runs the embedded navigation through live, lost, paused, denied and stopped states', async () => {
  type Browser = Parameters<typeof initializeOfflineTripNavigation>[4];
  type Geolocation = NonNullable<Browser['navigator']['geolocation']>;
  class Element extends EventTarget {
    textContent = '';
    clientWidth = 800;
    clientHeight = 600;
    attributes = new Map<string, string>();
    focus = vi.fn();
    setAttribute = (name: string, value: string) => this.attributes.set(name, value);
    getAttribute = (name: string) => this.attributes.get(name) ?? null;
    toggleAttribute = (name: string, enabled: boolean) => enabled ? this.setAttribute(name, '') : this.attributes.delete(name);
  }
  const { html } = createOfflineTripDocument(snapshot, map, '/trips/trip');
  const elements = new Map<string, Element>();
  function element(selector: string) {
    expect(html).toContain(selector.slice(1, -1));
    if (!elements.has(selector)) {
      elements.set(selector, new Element());
    }
    return elements.get(selector)!;
  }
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible', querySelector: element });
  const watchPosition = vi.fn<Geolocation['watchPosition']>()
    .mockReturnValueOnce(0).mockReturnValueOnce(1).mockReturnValueOnce(2);
  const clearWatch = vi.fn();
  const release = vi.fn().mockResolvedValue(undefined);
  const wakeLock = vi.fn().mockResolvedValue({ released: false, release });
  const window = Object.assign(new EventTarget(), {
    isSecureContext: true,
    navigator: { geolocation: { watchPosition, clearWatch }, wakeLock: { request: wakeLock } },
    setTimeout: (callback: () => void, delay: number) => Number(setTimeout(callback, delay)),
    clearTimeout,
    requestAnimationFrame: (callback: () => void) => callback(),
  });
  const location = element('[data-navigation-location]');
  const status = element('[data-navigation-status-title]');
  const finishDistance = element('[data-navigation-finish-distance]');
  const start = element('[data-navigation-start]');
  const heading = element('[data-navigation-heading]');
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;
  vi.useFakeTimers();
  try {
    new Function('document', 'window', script)(document, window);
    expect(watchPosition).not.toHaveBeenCalled();
    expect(wakeLock).not.toHaveBeenCalled();
    start.dispatchEvent(new Event('click'));
    expect(status.textContent).toBe('Определяем позицию');
    expect(heading.focus).toHaveBeenCalledOnce();
    const fix = {
      timestamp: Date.now(),
      coords: {
        longitude: 84.945,
        latitude: 56.449,
        accuracy: 10,
        heading: 16,
      },
    };
    watchPosition.mock.calls[0]![0](fix);
    expect(location.attributes.has('data-position-visible')).toBe(true);
    expect(location.attributes.has('data-position-old')).toBe(false);
    expect(finishDistance.textContent).toMatch(/км$/);
    expect(element('[data-navigation-arrow]').getAttribute('transform')).toBe('rotate(16)');
    await vi.advanceTimersByTimeAsync(15_001);
    expect(status.textContent).toBe('Позиция недоступна');
    expect(location.attributes.has('data-position-old')).toBe(true);
    expect(finishDistance.textContent).toBe('—');

    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(clearWatch).toHaveBeenLastCalledWith(0);
    expect(release).toHaveBeenCalledTimes(1);
    document.visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(watchPosition).toHaveBeenCalledTimes(2);
    watchPosition.mock.calls[1]![1]({ code: 1 });
    expect(status.textContent).toBe('Доступ к геолокации закрыт');
    expect(clearWatch).toHaveBeenLastCalledWith(1);
    element('[data-navigation-retry]').dispatchEvent(new Event('click'));
    expect(heading.focus).toHaveBeenCalledTimes(2);
    watchPosition.mock.calls[2]![0]({ ...fix, timestamp: Date.now() });
    expect(location.attributes.has('data-position-old')).toBe(false);
    element('[data-navigation-finish]').dispatchEvent(new Event('click'));
    expect(clearWatch).toHaveBeenLastCalledWith(2);
    expect(location.attributes.has('data-position-visible')).toBe(false);
    expect(start.focus).toHaveBeenCalledOnce();
  }
  finally {
    vi.useRealTimers();
  }
});
