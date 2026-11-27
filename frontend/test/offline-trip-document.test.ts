import {
  expect,
  it,
} from 'vitest';
import {
  createOfflineTripDocument,
  fitsOfflineMap,
} from '../server/utils/offline-trip-document';
import type {
  OfflineMap,
  OfflineTrip,
} from '../server/utils/offline-trip-document';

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
