import { createHash } from 'node:crypto';
import type { components } from '../../src/shared/api/openapi';
import {
  offlineMapControls,
  offlineTripStyle,
} from './offline-trip-display';

type Position = [number, number];
type Geometry = { type: 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString'; coordinates: Position[][] }
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] };
type PublicTrip = components['schemas']['PublicTrip'];
export type OfflineTrip = Pick<PublicTrip, 'title' | 'description' | 'days' | 'total_distance_m'> & {
  pois: { name: string; position: { lon: number; lat: number }; description?: string; image?: string }[];
};
export interface OfflineMap {
  bbox: [number, number, number, number];
  features: { geometry: Geometry; properties: { layer: string; class?: string } }[];
}

function routePositions(trip: OfflineTrip) {
  return trip.days.flatMap(day => day.lines.flatMap(line => line.coordinates));
}

function poiPositions(trip: OfflineTrip): Position[] {
  return trip.pois.map(({ position }) => [position.lon, position.lat]);
}

export function fitsOfflineMap(map: OfflineMap, trip: OfflineTrip) {
  const [west, south, east, north] = map.bbox;
  const route = routePositions(trip);
  return route.length > 1 && [...route, ...poiPositions(trip)].every(([lon, lat]) => lon >= west && lon <= east && lat >= south && lat <= north);
}

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\'', '&#39;');
}

function meters(trip: OfflineTrip) {
  return new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }).format(trip.total_distance_m / 1000) + ' км';
}

const width = 800;
const height = 600;

function projectTrip(trip: OfflineTrip) {
  const points = [...routePositions(trip), ...poiPositions(trip)];
  const [lon, lat] = points.reduce(([minLon, minLat], point) => [Math.min(minLon, point[0]), Math.min(minLat, point[1])] as Position);
  const [east, north] = points.reduce(([maxLon, maxLat], point) => [Math.max(maxLon, point[0]), Math.max(maxLat, point[1])] as Position);
  const centerLon = (east + lon) / 2;
  const centerLat = (north + lat) / 2;
  const longitudeScale = Math.cos(centerLat * Math.PI / 180);
  const scale = Math.min(width / Math.max(0.006, (east - lon) * longitudeScale), height / Math.max(0.006, north - lat)) * 0.74;
  return ([x, y]: Position): Position => [Number((width / 2 + (x - centerLon) * scale * longitudeScale).toFixed(1)), Number((height / 2 + (centerLat - y) * scale).toFixed(1))];
}

function mapMarkup(trip: OfflineTrip, map: OfflineMap) {
  const project = projectTrip(trip);
  function line(points: Position[]) {
    return points.length ? 'M' + points.map(project).map(point => point.join(',')).join(' ') : '';
  }
  const classes = ['base-land', 'base-park', 'base-water', 'base-waterway', 'base-road', 'base-main-road'];
  const layers = new Map(classes.map(name => [name, [] as string[]]));
  for (const { properties, geometry } of map.features) {
    const name = properties.layer === 'transportation'
      ? ['motorway', 'trunk', 'primary', 'secondary'].includes(properties.class ?? '') ? 'base-main-road' : 'base-road'
      : ({
          landcover: 'base-land',
          landuse: 'base-land',
          park: 'base-park',
          water: 'base-water',
          waterway: 'base-waterway',
        } as Record<string, string>)[properties.layer];
    const paths = layers.get(name ?? '');
    if (!paths) {
      continue;
    }
    if (geometry.type === 'LineString') {
      paths.push(line(geometry.coordinates));
    }
    else if (geometry.type === 'MultiLineString') {
      paths.push(geometry.coordinates.map(line).join(''));
    }
    else {
      const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
      for (const polygon of polygons) {
        paths.push(polygon.map(ring => line(ring) + 'Z').join(''));
      }
    }
  }
  const base = [...layers].flatMap(([name, paths]) => paths.length ? `<path class="${name}" d="${paths.join('')}"/>` : []).join('');
  const route = trip.days.flatMap(day => day.lines).map(({ coordinates }) => line(coordinates)).join('');
  const markers = trip.pois.map(({ name, position }, index) => {
    const [x, y] = project([position.lon, position.lat]);
    const number = index + 1;
    return `<a class="map-marker" href="#poi-${number}" aria-label="${escape(name)}"><circle cx="${x}" cy="${y}" r="15"/><text x="${x}" y="${y}">${number}</text></a>`;
  }).join('');
  return `<svg aria-label="Карта сохранённого маршрута" data-offline-map viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg"><g aria-hidden="true" data-basemap>${base}</g><g aria-hidden="true"><path class="route-halo" d="${route}"/><path class="route-line" d="${route}"/></g>${markers}</svg>`;
}

function describeDay(day: OfflineTrip['days'][number], index: number, tripDescription: string) {
  const stops = [day.legs[0]?.start_name, ...day.legs.map(leg => leg.end_name)].filter((stop): stop is string => Boolean(stop));
  const date = day.local_date ? `<time datetime="${escape(day.local_date)}">${new Intl.DateTimeFormat('ru', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(day.local_date))}</time>` : '';
  const description = day.description && day.description !== tripDescription ? `<p>${escape(day.description)}</p>` : '';
  return `<li><h3>День ${index + 1}</h3>${date}${description}${stops.length ? `<p>${escape(stops.join(' → '))}</p>` : ''}</li>`;
}

export function createOfflineTripDocument(trip: OfflineTrip, map: OfflineMap, detailsPath: string) {
  const title = escape(trip.title);
  const pois = trip.pois.map(({ name, description, image }, index) =>
    `<li id="poi-${index + 1}" tabindex="-1"><h3>${escape(name)}</h3>${description ? `<p>${escape(description)}</p>` : ''}${image ? `<img alt="" src="${escape(image)}">` : ''}</li>`).join('');
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title} · Тру-ла-ла</title><link rel="icon" href="data:,"><style>${offlineTripStyle}</style></head><body>
<header><div><b>Тру-ла-ла</b><a href="${escape(detailsPath)}">К деталям поездки</a></div></header>
<main><p class="status">Сохранено для офлайна</p><h1>${title}</h1>${trip.description ? `<p class="intro">${escape(trip.description)}</p>` : ''}
<div class="workspace"><figure class="map" aria-label="Карта маршрута"><div class="map-viewport">${mapMarkup(trip, map)}<div class="map-controls" data-map-controls><button type="button" value="out" aria-label="Уменьшить масштаб">−</button><button type="button" value="in" aria-label="Увеличить масштаб">+</button><button type="button" value="reset" aria-label="Показать весь маршрут">↺</button></div></div>
<figcaption><span>Подложка коридора маршрута</span><span><a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a></span></figcaption></figure>
<div><section class="panel"><h2>Маршрут · ${meters(trip)}</h2><ol class="route-days">${trip.days.map((day, index) => describeDay(day, index, trip.description)).join('')}</ol></section><section class="panel"><h2>Места на маршруте</h2>${pois ? `<ol>${pois}</ol>` : '<p>В сохранённой версии нет мест.</p>'}</section></div></div></main><script>${offlineMapControls}</script></body></html>`;
  return { html, integrity: createHash('sha256').update(html).digest('hex'), scriptHash: createHash('sha256').update(offlineMapControls).digest('base64') };
}
